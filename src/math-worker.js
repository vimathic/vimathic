// math-worker.js — off-main-thread surface generation for the CPU formula path.
//
// Runs generateSurfaceFromFormula() inside a Web Worker so the heavy
// per-vertex evaluation of formulas like Mandelbrot or the Lorenz attractor
// does not stall the render loop. The result is shipped back to the main
// thread as a Transferable Float32Array — ownership of the underlying
// ArrayBuffer moves rather than being copied, so a 256×256 grid (≈256 KiB)
// crosses the boundary in microseconds and produces no GC pressure on
// either side. The main thread copies the contents into its own persistent
// receive buffer (see MathVisualizer._hfBuffer) before the next tick, which
// lets the worker reuse its buffer too.
//
// ── Message contract ──────────────────────────────────────────────────────
//   IN  { type: 'setFormula', collectionId, formulaKey }
//         Resolve a formula from MATH_COLLECTIONS and arm it for future
//         ticks. Unknown ids respond with an error message and clear the
//         active formula — the main thread treats that as "fall back to
//         sync mode" in its onmessage handler.
//
//   IN  { type: 'tick', time, gridSize, extent, audioParams }
//         Evaluate the active formula over a gridSize×gridSize grid spanning
//         [-extent, extent]² with the given audio params. Silently ignored
//         when no formula is armed — a stray tick during a formula switch
//         is normal and not an error.
//
//         With mode: 'collapse', 'volume', 'sides' or 'kaleido' the field is evaluated at the
//         vertices of the last body instead of on a grid: one scalar per vertex from
//         the active formula, one vector per vertex from VOLUME_FORMULAS[volumeKey],
//         or one vector per vertex from the active formula (six-sides.js,
//         kaleidoscope.js; the second needs the number of `mirrors`).
//
//   IN  { type: 'body', base: Float32Array, sides?: { dirs, thin, cap, frame } }
//         The undisplaced positions those modes evaluate at, and for the last two
//         which way each vertex faces. Sent when the body changes, not every tick. No
//         response.
//
//   IN  { type: 'deactivate' }
//         Drop the active formula. No response — the main thread doesn't
//         wait for an ack and re-arms with setFormula when needed.
//
//   OUT { type: 'result', hf: Float32Array, mode }   — buffer transferred, not copied
//   OUT { type: 'error',  message: string }    — diagnostic; never thrown.
//         FIX(#4): every failure this module can name travels here, because
//         this message carries the formula name and worker.onerror does not.
//         FIX(#7, r4): what it does NOT buy is a cheaper failure, and the
//         wording here used to say it did. Since FIX(#4, r3) the message
//         channel is the harsher of the two: one error message retires the
//         worker for the session (math-visualizer.js routes `data.type ===
//         'error'` straight into _disableWorker, and _workerReady is never set
//         back), while a post-startup worker.onerror is forgiven up to
//         WORKER_ERROR_TOLERANCE hits. That asymmetry is deliberate on the
//         peer's side — this module only reports once it has disarmed and has
//         nothing left to serve — so read this channel as "say exactly what
//         died", never as "die more cheaply".

import { Plate } from './chladni.js';
import { generateSidesField } from './six-sides.js';
import { generateMirrorField } from './kaleidoscope.js';
import {
  getFormula, catalogueEntry, VOLUME_FORMULAS, collapseChart,
  generateSurfaceFromFormula, generateCollapseScalarField, generateVolumeFromFormula,
} from './math-collections.js';

// Armed formula state. formulaKey is retained alongside formulaFn purely
// to label future diagnostic messages — the evaluator only needs the fn.
let formulaFn   = null;
let formulaKey  = null;
let body = null, chart = null, sides = null;

let plate = null;

// FIX(#4, r3): the whole handler runs under try/catch — that is what makes the
// "never thrown" promise above true. Any of the 192 catalogue formulas can
// throw on a hostile audio param, and an exception that reaches worker.onerror
// arrives on the main thread indistinguishable from "this Worker never loaded":
// a diagnostic with no formula name anywhere in it.
//
// FIX(#7, r4): the sentence used to end "costing the off-thread channel for the
// rest of the session", which stopped being the reason the moment the peer
// learned to tolerate WORKER_ERROR_TOLERANCE onerror hits — reporting costs the
// channel immediately, throwing no longer does. The catch stays because a named
// cause beats an anonymous one, and because it also disarms: a formula that
// threw once throws again on every following tick.
self.onmessage = ({ data }) => {
  try {
    switch (data.type) {

      case 'setFormula': {
        const f = getFormula(data.collectionId, data.formulaKey);
        if (!f) {
          // Unknown id: report and disarm. Leaving a stale formulaFn armed
          // would silently keep producing output the caller no longer wants.
          self.postMessage({ type: 'error', message: `Formula not found: ${data.collectionId}/${data.formulaKey}` });
          formulaFn = null;
          return;
        }
        formulaFn  = f.f;
        formulaKey = data.formulaKey;
        break;
      }

      case 'tick': {
        const { time, gridSize, extent = 3.5, audioParams, gen, mode = 'surface' } = data;
        const volume = mode === 'volume' ? catalogueEntry(VOLUME_FORMULAS, data.volumeKey) : null;
        if (mode === 'volume' ? !volume || !body : !formulaFn || (mode === 'collapse' && !body) || ((mode === 'sides' || mode === 'kaleido') && !sides)) return;
        const hf = volume ? generateVolumeFromFormula(volume.f, audioParams, gridSize, extent, time, body)
          : mode === 'sides' ? generateSidesField(formulaFn, audioParams, body, sides.dirs, sides.thin, sides.cap, time)
          : mode === 'kaleido' ? generateMirrorField(formulaFn, audioParams, body, sides.dirs, sides.thin, sides.cap, sides.frame, data.mirrors, time)
          : mode === 'collapse' ? generateCollapseScalarField(formulaFn, audioParams, body, time, chart ??= collapseChart(body))
          : generateSurfaceFromFormula(formulaFn, audioParams, gridSize, extent, time);
        // Echo the generation token back unchanged. The main thread uses it
        // to discard results that were superseded by a setFormula/setMode
        // call that happened while this tick was being computed.
        // Second argument is the transfer list — moves ownership of the
        // ArrayBuffer to the main thread instead of structured-cloning it.
        self.postMessage({ type: 'result', hf, gen, mode }, [hf.buffer]);
        break;
      }

      case 'body': {
        body  = data.base;
        chart = null;
        sides = data.sides ?? null;
        break;
      }

      case 'deactivate': {
        formulaFn  = null;
        formulaKey = null;
        break;
      }

      // The Chladni plate (src/plate-mind.js). It has a worker of its own, made
      // from this same file, and keeps its modes between messages.
      case 'plate': {
        plate ??= new Plate();
        if (data.grow) plate.grow();
        const sounding = plate.respond(data.notes, data.size, data.at, data.fingers);
        // The plate keeps its own fields; the picture gets copies, in the memory
        // it has just finished with.
        const [amp, wave] = [plate.amp, plate.wave].map((f, i) => {
          const out = data.spare[i] ? new Float32Array(data.spare[i]) : new Float32Array(f.length);
          out.set(f);
          return out;
        });
        self.postMessage({ type: 'plate', amp, wave, sounding, full: plate.full, lowest: plate.lowest, highest: plate.highest },
          [amp.buffer, wave.buffer]);
        break;
      }

      default:
        // Defensive: protocol-level errors should be loud, not silent. If a
        // future caller sends a new message type, this surface makes the
        // mismatch obvious instead of producing zero frames.
        self.postMessage({ type: 'error', message: `Unknown message type: ${data.type}` });
    }
  } catch (e) {
    const where = `${(data && data.type) || 'message'}${formulaKey ? ` (${formulaKey})` : ''}`;
    formulaFn  = null;
    formulaKey = null;
    self.postMessage({ type: 'error', message: `${where} threw: ${(e && e.message) || e}` });
  }
};
