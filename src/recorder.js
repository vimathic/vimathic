// recorder.js — video capture for the WebGL canvas.
//
// Two recorder classes share a callback-shaped interface:
//
//   GifRecorder   — animated GIF via gif.js (worker-based LZW encoder).
//                   Higher peak memory; ubiquitous compatibility; loops
//                   natively on Twitter, Discord, Slack previews.
//   WebmRecorder  — WebM via MediaRecorder + canvas.captureStream. Lower
//                   memory, much better quality, larger output. Right
//                   choice for archives, YouTube uploads, post-edit work.
//
// ── Source canvas requirement ─────────────────────────────────────────────
// Both classes read pixels from render.renderer.domElement. That canvas is
// created with preserveDrawingBuffer:true in render.js — without it the
// browser destroys the GPU back-buffer at composite time and drawImage()
// from a WebGL canvas returns a black frame. Do not flip that flag without
// reading this comment.
//
// ── Public surface ────────────────────────────────────────────────────────
// Both classes expose:
//   start(opts)   — begin capture; cb.onStart fires once accepted.
//   stop()        — finish gracefully; cb.onDone receives the Blob.
//   abort()       — bail out without producing a file; cb.onAbort fires.
//   recording     — true while frames are being captured.
//   .cb           — bag of callbacks for progress / completion / errors.
//
// GIF also supports beat-sync: pass { stopOnBeats: N, audioEngine } to
// auto-stop after N detected beats — useful for music-aligned loops.
// FIX(#9): still bounded by LIMITS.maxDurationMs — a paused track stops
// emitting beats, and an unbounded capture eats memory until the tab dies.
//
// ── Memory awareness ──────────────────────────────────────────────────────
// GIF rasterises every captured frame into a 2D canvas before queueing it
// to the encoder worker. At 720p × 15fps × 30s ≈ 450 frames × ~3.5MB
// intermediate ≈ 1.5 GB peak — well into "tab crash" territory on a 4 GB
// MacBook Air. The LIMITS table below and the per-call memMb check
// surface a clean error instead of letting the user faceplant.
//
// FIX(#9, r2): that check is two-tier, because a start-time refusal is only
// honest when the clip length is known at start time:
//   1. Pre-flight — reject before capture when the EXPECTED clip (timed
//      duration, or beats ÷ BPM in beat mode) already blows the ceiling.
//   2. Runtime watchdog — stop cleanly if the real frame queue reaches the
//      ceiling anyway (tempo slower than the estimate); the user gets a
//      shorter GIF plus a reason.
// Size tier 1 off the 60 s wall-clock cap instead and it refuses 69 of the
// UI's 80 aspect × size × fps presets — every landscape and portrait preset
// from 20 fps up, with no smaller size left to fall back to. The hard
// ceilings (LIMITS.maxDurationMs, _frameBudget) still bound every run.

import GIF from 'gif.js';
export { downloadBlob } from './download.js';
import gifWorkerSource from 'gif.js/dist/gif.worker.js?raw';

// ── Inline gif.js worker as a Blob URL ───────────────────────────────────
// gif.js takes `workerScript: <URL>` and does `new Worker(URL)` internally.
// In production we ship a single-file bundle (vite-plugin-singlefile), so a
// real .js URL would force a second asset out of the bundle. Loading the
// worker source as `?raw`, then minting a Blob URL on first use, keeps the
// single-file invariant intact. The URL is cached so repeat starts don't
// leak fresh Blobs into the URL store.
let _workerBlobUrl = null;
function getWorkerUrl() {
  if (!_workerBlobUrl) {
    const blob = new Blob([gifWorkerSource], { type: 'application/javascript' });
    _workerBlobUrl = URL.createObjectURL(blob);
  }
  return _workerBlobUrl;
}

// Allocate a sized 2D canvas for downscaling WebGL frames into. Kept as a
// helper because both recorders need the same shape, just at different
// dimensions and refresh patterns.
/**
 * Frame schedule for a GIF of `capMs` at `fps`.
 *
 * A GIF stores its per-frame delay in CENTIseconds, so the only periods the
 * file can express are multiples of 10 ms. Capturing at 1000/fps and letting
 * the encoder round produced files of the wrong length — at the default 15 fps
 * a "10 seconds" GIF became a 10.50 s file, at 30 fps a 9.00 s one, and a
 * beat-synced loop drifted out of the bar it was cut to. Quantise once, then
 * derive both clocks (the capture interval and the frame budget) from the same
 * number so `frames × frameDelay ≈ capMs` holds in the written file.
 *
 * Exported for tests/recorder-gif-timing.test.js — the invariant is arithmetic,
 * and the encoder path around it needs a browser.
 */
export function gifFramePlan(fps, capMs) {
  // Round the PERIOD UP, i.e. the rate down. Rounding to the nearest 10 ms
  // shortens the period for two of the five rates the panel offers (24 → 40 ms
  // = 25 fps, 30 → 30 ms = 33.3 fps), and a shorter period means MORE frames
  // than the requested rate implies. Two things break on that: the capture runs
  // above LIMITS.maxFps, which clampOptions enforces one screen earlier, and
  // the memory pre-flight — which prices the run at this same frame count —
  // starts refusing combinations that used to record (30 fps × 30 s at the
  // panel's default 480p landscape crossed the 1500 MB limit by 4%). Rounding
  // up can only ever ask for fewer frames than the old arithmetic did, so no
  // run that fitted before can stop fitting now. The cost is fidelity, not
  // correctness: 24 fps records at 20 and 30 fps at 25, and the file plays back
  // at exactly the rate it was captured at, which is the whole point.
  const frameDelay = Math.max(10, Math.ceil(1000 / fps / 10) * 10);
  return { frameDelay, frames: Math.max(1, Math.round(capMs / frameDelay)) };
}

export function makeScratchCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

// ── Aspect-aware cover crop ────────────────────────────────────────────────
/**
 * Compute the source rectangle to sample from a (srcW × srcH) canvas so it
 * fills a (dstW × dstH) destination with "cover" semantics: scaled to cover
 * the whole destination, overflow cropped, centered, aspect preserved.
 *
 * The renderer canvas is usually landscape (window-shaped). Exporting
 * portrait 9:16 by drawing the whole landscape canvas into a tall scratch
 * canvas stretches it vertically — everything looks squashed. Cover-crop
 * instead samples the central vertical slice, so a portrait clip shows an
 * undistorted, zoomed-in view.
 *
 * @returns {{sx,sy,sw,sh}} source rect for drawImage's 9-arg form.
 */
function coverRect(srcW, srcH, dstW, dstH) {
  const srcAspect = srcW / srcH;
  const dstAspect = dstW / dstH;
  let sw, sh;
  if (srcAspect > dstAspect) {
    sh = srcH;                 // source wider — crop sides, full height
    sw = srcH * dstAspect;
  } else {
    sw = srcW;                 // source taller — crop top/bottom, full width
    sh = srcW / dstAspect;
  }
  const sx = (srcW - sw) * 0.5;
  const sy = (srcH - sh) * 0.5;
  return { sx, sy, sw, sh };
}

// ── Watermark ────────────────────────────────────────────────────────────
/**
 * Paint a "VIMATHIC" watermark in the bottom-RIGHT corner, styled to match
 * the brand name in the control-panel header: accent pink (#ff3a7a), the
 * Eurostile/Bahnschrift display family, 2px letter-spacing, and a slight
 * vertical squash (scaleY 0.85). Half the previous footprint so it reads as
 * a discreet signature rather than a banner. A faint dark outline keeps it
 * legible on bright scenes without the old heavy glow.
 *
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} canvasWidth   — drives horizontal (right-edge) position
 * @param {number} canvasHeight  — drives font size + vertical position
 */
export function drawWatermark(ctx, canvasWidth, canvasHeight) {
  // Half the old footprint: ~2.25% of height (was 4.5%). Clamped at 9px so
  // it doesn't vanish on small/extreme aspect ratios.
  const fontSize = Math.max(9, Math.round(canvasHeight * 0.0225));
  const margin   = Math.round(canvasHeight * 0.025);

  ctx.save();

  // Reset composite state that could leak from prior drawImage calls.
  ctx.globalAlpha              = 1;
  ctx.globalCompositeOperation = 'source-over';

  // Match the panel header: --display family, semi-bold, 2px tracking.
  ctx.font = `600 ${fontSize}px "Eurostile", "Bahnschrift", "Helvetica Neue", Arial, sans-serif`;
  // letterSpacing is supported in Chrome/Edge/Firefox; harmless if ignored.
  try { ctx.letterSpacing = '2px'; } catch (_) {}
  ctx.textBaseline = 'bottom';
  ctx.textAlign    = 'right';

  // Bottom-right anchor. scaleY(0.85) mirrors the header's transform; we
  // scale the context around the baseline so the squash doesn't drift the
  // text off the corner.
  const x = canvasWidth - margin;
  const y = canvasHeight - margin;
  ctx.translate(0, y);
  ctx.scale(1, 0.85);
  ctx.translate(0, -y);

  // Subtle dark outline for legibility on bright scenes (no big glow — the
  // panel brand has none; this is a quiet signature).
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.40)';
  ctx.lineWidth   = Math.max(1, fontSize * 0.10);
  ctx.lineJoin    = 'round';
  ctx.strokeText('VIMATHIC', x, y);

  // Main fill: accent pink (#ff3a7a), matching the control-panel name.
  ctx.fillStyle = 'rgba(255, 58, 122, 0.92)';
  ctx.fillText('VIMATHIC', x, y);

  ctx.restore();
}

// ── Hard limits ──────────────────────────────────────────────────────────
// These are not preferences; they're the boundary between "the recording
// works" and "the tab crashes". 1280×720 / 30 fps / 60 s sits inside the
// crash budget on a 4 GB machine, which is what most live VJ rigs run.
// Bumping any of these requires a fresh look at the memMb check below.
const LIMITS = {
  maxDurationMs: 60_000,
  // Both dimensions share a 1920 ceiling so every orientation fits:
  //   landscape 16:9  → 1920×1080
  //   portrait  9:16  → 1080×1920  (TikTok / Reels / Shorts)
  //   square    1:1   → 1080×1080  (Instagram feed)
  // Previously these were 1280×720, which silently clamped any portrait
  // request's height back to 720 — making vertical output impossible.
  // 1920 is the practical ceiling for browser-side GIF/WebM encoding on
  // mid-range laptops; beyond it the memory pre-flight (memMb) trips.
  maxWidth:      1920,
  maxHeight:     1920,
  maxFps:        30,    // GIFs above 30 fps look bad and weigh too much
  minFps:        5,
  // FIX(#9, r2): peak RGBA bytes gif.js may hold in queued-but-unencoded
  // frames, in MB. Named because both memory tiers read it — change it here
  // and the pre-flight and the runtime watchdog stay in agreement.
  maxFrameMemMb: 1500,
};

// ── Default output box for GifRecorder ───────────────────────────────────
// FIX(#23, r2): "native" for GIF is the canvas ASPECT at a GIF-sane pixel
// budget, not the canvas's raw pixel count — GIF holds every frame as
// uncompressed RGBA, so a 1920-wide canvas costs 8.3+ MB/frame and trips the
// memory pre-flight at the default 10 s / 15 fps. Raise this box and the
// out-of-the-box GIF stops recording at all. Only the native fallback is
// boxed; explicit width/height goes straight to LIMITS.
const GIF_DEFAULT_MAX = { width: 1280, height: 720 };

// ── Beat-mode length estimate ────────────────────────────────────────────
// Beat mode stops after N beats, so its length is (N ÷ BPM) minutes — known
// closely enough up front to size the memory pre-flight honestly. The BPM
// comes from the audio engine's sliding average (audio.js `estimatedBpm`),
// clamped: a cold estimator reports its 120 default, and a noisy one can
// briefly read absurdly low, which would inflate the estimate back into
// "refuse everything" territory. The headroom factor absorbs ordinary tempo
// drift so the runtime watchdog stays a rare backstop rather than the norm.
const BEAT_BPM_MIN  = 60;
const BEAT_BPM_MAX  = 300;
const BEAT_HEADROOM = 1.25;

function estimateBeatDurationMs(beats, audioEngine) {
  const raw = audioEngine?.estimatedBpm;
  const bpm = (Number.isFinite(raw) && raw > 0)
    ? Math.min(BEAT_BPM_MAX, Math.max(BEAT_BPM_MIN, raw))
    : 120;
  const n = (Number.isFinite(beats) && beats > 0) ? beats : 1;
  return (n / bpm) * 60_000 * BEAT_HEADROOM;
}

// ── Aspect-preserving fit ────────────────────────────────────────────────
/**
 * FIX(#22): shrink (w × h) under a (maxW × maxH) ceiling by ONE shared
 * factor, so the aspect ratio survives. Clamping each axis on its own
 * re-shapes the output: a 2880×1620 canvas (1080p window at DPR 1.5) becomes
 * 1920×1620 — ≈1.19:1 instead of the 16:9 on screen — where one factor gives
 * 1920×1080: smaller, same picture.
 *
 * Non-positive / non-finite inputs pass through untouched — the caller (or
 * the encoder) reports those far more usefully than a NaN would.
 */
function fitWithin(w, h, maxW, maxH) {
  if (!(w > 0) || !(h > 0)) return { width: w, height: h };
  const k = Math.min(1, maxW / w, maxH / h);
  if (k === 1) return { width: Math.round(w), height: Math.round(h) };
  return {
    width:  Math.max(1, Math.round(w * k)),
    height: Math.max(1, Math.round(h * k)),
  };
}

// FIX(#23, r2): LIMITS is one box among several — GifRecorder's native
// default fits into GIF_DEFAULT_MAX first. Same single-factor maths either
// way, so aspect survives both.
function fitWithinLimits(w, h) {
  return fitWithin(w, h, LIMITS.maxWidth, LIMITS.maxHeight);
}

function clampOptions(opts) {
  const out = { ...opts };
  if (out.duration > LIMITS.maxDurationMs) out.duration = LIMITS.maxDurationMs;
  // FIX(#22): scale width/height together instead of clamping each axis
  // independently, which changed the aspect ratio behind the user's back.
  const fit  = fitWithinLimits(out.width, out.height);
  out.width  = fit.width;
  out.height = fit.height;
  if (out.fps    > LIMITS.maxFps)    out.fps    = LIMITS.maxFps;
  if (out.fps    < LIMITS.minFps)    out.fps    = LIMITS.minFps;
  return out;
}

// ═════════════════════════════════════════════════════════════════════════════
// GifRecorder
// ═════════════════════════════════════════════════════════════════════════════
/**
 * Animated-GIF recorder for the WebGL canvas.
 *
 * Two run modes, picked by the options passed to start():
 *
 *   Time-based  — capture for `duration` ms, then encode.
 *   Beat-sync   — pass { stopOnBeats: N, audioEngine }; capture begins on the
 *                 FIRST detected beat and stops after exactly N beats.
 *                 Gives a music-aligned loop suitable for "perfect" GIFs
 *                 that line up with the bar.
 *
 * Lifecycle example:
 *   const rec = new GifRecorder(renderer);
 *   rec.cb.onProgress = pct => updateUiBar(pct);   // capture 0–1
 *   rec.cb.onEncoding = pct => updateUiBar(pct);   // post-capture 0–1
 *   rec.cb.onNotice   = msg => showToast(msg);     // cut short, file still coming
 *   rec.cb.onDone     = (blob, meta) => downloadBlob(blob, 'clip.gif');
 *   rec.cb.onError    = msg => showToast(msg, true);
 *
 *   rec.start({
 *     duration: 10_000, fps: 15, width: 720, height: 405,
 *     quality: 10, stopOnBeats: null, audioEngine: null,
 *   });
 */
export class GifRecorder {
  constructor(renderer) {
    this._renderer = renderer;
    this._canvas   = renderer.domElement;

    // Per-run state. All initialised here so the abort path can safely
    // reference any of them even before start() has run.
    this._scratch  = null;
    this._gif      = null;
    this._captureTimer = null;
    this._stopTimer    = null;
    this._beatHandlerOriginal = null;
    this._beatsSeen    = 0;
    this._waitingForFirstBeat = false;
    this._frameDelay   = 0;
    this._lastFrameTime = 0;
    this._totalFrames   = 0;
    this._frameBudget   = 0;
    // FIX(#9): counted, not derived from (_totalFrames - _frameBudget) —
    // beat mode has no _totalFrames, so that derivation went negative.
    this._framesCaptured = 0;
    // FIX(#9, r2): runtime watchdog state — RGBA cost of one queued frame,
    // and whether the watchdog (not the beat target / timer) ended the run.
    this._frameBytes   = 0;
    this._memStopped   = false;
    // FIX(#9, r2): levers the user can actually turn in this run; see start().
    this._knobs        = 'duration/size/fps';
    this.recording = false;
    this.encoding  = false;

    this.cb = {
      onStart:    ()           => {},
      onProgress: (_capturePct)=> {},
      onEncoding: (_encodePct) => {},
      // FIX(#9, r2): non-fatal in-run notice. onError means "no file is
      // coming" and the UI tears the recording state down on it, so the
      // watchdog's soft stop — which still yields a GIF — needs its own
      // channel. Default no-op keeps callers that don't wire it working.
      onNotice:   (_msg)       => {},
      onDone:     (_blob, _meta)=> {},
      onError:    (_msg)       => {},
      onAbort:    ()           => {},
    };
  }

  /**
   * Begin capturing. Returns synchronously; results arrive via callbacks.
   *
   * @param {object} opts
   * @param {number} opts.duration     — ms to record (ignored if stopOnBeats set)
   * @param {number} opts.fps          — capture frames per second
   * @param {number} opts.width        — output width in pixels
   * @param {number} opts.height       — output height in pixels
   * @param {number} [opts.quality=10] — gif.js quality (1=best/slow, 30=fast/blocky)
   * @param {boolean}[opts.dither=false] — Floyd-Steinberg dithering for smoother gradients
   * @param {number} [opts.workers=2]  — parallel encoder workers
   * @param {number} [opts.stopOnBeats] — when set, ignore duration and stop after N beats
   * @param {object} [opts.audioEngine] — required when stopOnBeats is set
   */
  start(opts = {}) {
    if (this.recording || this.encoding) {
      this.cb.onError('Already recording');
      return;
    }

    // FIX(#23): "Native" = no width/height from the caller = the live canvas
    // ASPECT, scaled into GIF_DEFAULT_MAX (see there for why the raw canvas
    // size is unusable here). Both recorders read the same signal, so the UI
    // must omit the dimensions for Native rather than resolve them itself —
    // passing the canvas size through makes this default unreachable.
    const nativeSize = opts.width == null && opts.height == null;
    const nativeFit = fitWithin(this._canvas.width, this._canvas.height,
                                GIF_DEFAULT_MAX.width, GIF_DEFAULT_MAX.height);

    const o = clampOptions({
      duration: 10_000,
      fps:      15,
      width:    nativeFit.width,
      height:   nativeFit.height,
      quality:  10,
      dither:   false,
      workers:  2,
      stopOnBeats: null,
      audioEngine: null,
      ...opts,
    });

    if (o.stopOnBeats != null && !o.audioEngine) {
      this.cb.onError('Beat-sync requires audioEngine reference');
      return;
    }

    // ── Wall-clock ceiling ───────────────────────────────────────────────
    // FIX(#9): beat mode has no `duration`, but it is not open-ended either —
    // a paused track stops producing beats while the capture interval keeps
    // pushing RGBA frames. So both modes get a real cap, enforced twice: the
    // stop timer below in time, _frameBudget in frames.
    const capMs     = o.stopOnBeats != null ? LIMITS.maxDurationMs : o.duration;

    // ── Frame period ─────────────────────────────────────────────────────
    // Both clocks come from one quantised period — see gifFramePlan().
    const { frameDelay, frames: capFrames } = gifFramePlan(o.fps, capMs);

    // ── Memory pre-flight ────────────────────────────────────────────────
    // 4 bytes/pixel is the worst-case intermediate before gif.js compresses
    // to indexed colour. Above LIMITS.maxFrameMemMb we bail with a useful
    // error instead of letting the tab OOM mid-capture.
    //
    // FIX(#9, r2): budget against the EXPECTED clip, not the wall-clock cap.
    // Beat mode almost never runs the full 60 s — 8 beats at 120 BPM is 4 s —
    // so pricing it at 60 s inflates the estimate ~15× and refuses 69 of the
    // UI's 80 aspect × size × fps presets, every landscape and portrait one
    // from 20 fps up with no smaller size to fall back to. A run that DOES
    // outlast its estimate is caught by the runtime watchdog in the capture
    // loop, which stops cleanly rather than refusing to start.
    const estMs = o.stopOnBeats != null
      ? Math.min(capMs, estimateBeatDurationMs(o.stopOnBeats, o.audioEngine))
      : o.duration;
    const frameBytes = o.width * o.height * 4;
    const estFrames  = Math.ceil(estMs / frameDelay);
    const memMb      = (frameBytes * estFrames) / (1024 * 1024);
    // FIX(#23, r3): name only the levers this run actually has. Beat mode has
    // no duration knob, and a native-size run has no size knob either — the
    // UI's SIZE selector is inert once the aspect is Native, so advertising
    // it sends the user to a control that changes nothing.
    const knobs = [
      o.stopOnBeats != null ? 'beats' : 'duration',
      nativeSize ? null : 'size',
      'fps',
    ].filter(Boolean).join('/');
    if (memMb > LIMITS.maxFrameMemMb) {
      this.cb.onError(
        `Estimated ${Math.round(memMb)}MB of frames (limit ${LIMITS.maxFrameMemMb}MB) — reduce ${knobs}`);
      return;
    }

    this._scratch    = makeScratchCanvas(o.width, o.height);
    this._frameDelay = frameDelay;
    this._totalFrames = capFrames;
    this._frameBudget = capFrames;
    this._framesCaptured = 0;   // FIX(#9)
    this._frameBytes  = frameBytes;   // FIX(#9, r2)
    this._memStopped  = false;        // FIX(#9, r2)
    this._knobs       = knobs;        // FIX(#23, r3)
    this._lastFrameTime = 0;
    this._beatsSeen = 0;
    this.recording = true;
    this.encoding  = false;

    this._gif = new GIF({
      workerScript: getWorkerUrl(),
      workers:      o.workers,
      quality:      o.quality,
      width:        o.width,
      height:       o.height,
      dither:       o.dither,
      repeat:       0,        // 0 = loop forever (the whole point of a GIF)
      transparent:  null,
      background:   '#000',
    });

    this._gif.on('progress', p => this.cb.onEncoding(p));
    this._gif.on('finished', blob => {
      this.encoding = false;
      const meta = {
        width:  o.width,
        height: o.height,
        // The rate the FILE actually plays at, which is the quantised one —
        // reporting the requested rate would describe a file that does not
        // exist. See gifFramePlan().
        fps:    Math.round((1000 / this._frameDelay) * 100) / 100,
        fpsRequested: o.fps,
        frames: this._framesCaptured,   // FIX(#9)
        sizeMb: blob.size / (1024 * 1024),
        // FIX(#9, r2): the runtime watchdog cut this capture short. The file
        // is real and complete-as-encoded, just shorter than asked for — the
        // UI needs the flag to avoid implying a clean full take.
        truncated: this._memStopped,
      };
      // FIX(#10): the UI gets its file FIRST — releasing before onDone (or by
      // aborting the encoder to do it) would hand the user an empty download,
      // which is why the control test exists — and only then does the run give
      // the encoder back. abort() was taught this; the 'finished' path, which
      // every completed recording takes, was not, so a finished take kept every
      // frame's RGBA (≈500 MB at the panel default) plus its worker threads
      // reachable from the module-level recorder for the rest of the session.
      try {
        this.cb.onDone(blob, meta);
      } finally {
        this._releaseRun();
      }
    });
    this._gif.on('abort', () => {
      // FIX(#10): bookkeeping only — gif.js emits 'abort' from inside our own
      // abort(), so raising cb.onAbort here too delivers it twice. abort()
      // owns the callback.
      this.encoding = false;
    });

    // ── Beat-sync mode ────────────────────────────────────────────────────
    // The audio engine's onBeat callback already drives the visual beat
    // ring and bloom flash. We monkey-patch it to also count beats here,
    // taking care to call the original handler so the rest of the app
    // keeps working. The original is restored in stop() and abort().
    //
    // _totalFrames stays 0 in this mode: the clip length isn't known up
    // front, so the progress bar has no denominator (the UI shows an
    // indeterminate "stop after N beats" label instead).
    // FIX(#9): _frameBudget holds capFrames rather than Infinity, so the
    // guard in the capture loop can fire; the safety timer below enforces the
    // same ceiling in wall-clock terms. Whichever trips first ends the run
    // once the beats dry up (track paused / ended).
    if (o.stopOnBeats != null) {
      this._waitingForFirstBeat = true;
      this._totalFrames = 0;
      this._beatsTarget = o.stopOnBeats;
      this._audioEngine = o.audioEngine;

      this._beatHandlerOriginal = o.audioEngine.cb.onBeat;
      o.audioEngine.cb.onBeat = () => {
        try { this._beatHandlerOriginal?.(); } catch (_) {}
        this._onBeatTick();
      };
      this.cb.onStart();
      // Capture loop is started by the FIRST onBeat (in _onBeatTick),
      // not here — so the first frame lands on a downbeat.
      // FIX(#9): the safety stop is armed NOW rather than on the first beat.
      // If no beat ever arrives the run ends with a clean "No frames
      // captured" instead of leaving the UI stuck in "recording" forever.
      this._stopTimer = setTimeout(() => this.stop(), capMs);
      return;
    }

    // ── Time-based mode ───────────────────────────────────────────────────
    // The safety stop is armed BEFORE the loop: the loop takes its first frame
    // synchronously, and a one-frame run would otherwise stop() before this
    // line and leave the timer behind it, live and unclearable.
    this.cb.onStart();
    this._stopTimer = setTimeout(() => this.stop(), capMs);   // FIX(#9): == o.duration here
    this._startCaptureLoop();
  }

  /** Stop capturing and kick off encoding. Idempotent; safe to call twice. */
  stop() {
    if (!this.recording) return;
    this.recording = false;
    clearTimeout(this._stopTimer);
    clearInterval(this._captureTimer);
    this._stopTimer = null;
    this._captureTimer = null;

    this._holdLastFrame();

    // Un-hijack the audio engine's beat handler if we patched it.
    if (this._audioEngine && this._beatHandlerOriginal !== null) {
      this._audioEngine.cb.onBeat = this._beatHandlerOriginal;
      this._beatHandlerOriginal = null;
      this._audioEngine = null;
    }

    // Beat-sync can stop before any frame was queued (e.g. user hit cancel
    // before the first beat). Skip the encode step in that case so the
    // user sees a clear error instead of an empty-file download.
    if (!this._gif || this._gif.frames.length === 0) {
      this.encoding = false;
      this.cb.onError('No frames captured');
      return;
    }

    this.encoding = true;
    this._gif.render();
  }

  /** Cancel mid-record or mid-encode without producing a file. */
  abort() {
    this._teardown();
    this.cb.onAbort();
  }

  // ── Internals ─────────────────────────────────────────────────────────────

  /**
   * FIX(#10): hand back what the run borrowed — the encoder, its idle worker
   * threads and the scratch canvas. Called on BOTH endings, once the file (if
   * any) has been delivered.
   *
   * gif.js keeps its pool alive after it finishes rendering and after its own
   * abort(): freeWorkers are never terminated, and this.frames still holds one
   * Uint8ClampedArray per captured frame. Dropping _gif alone is not enough —
   * a Worker is a GC root, so the threads accumulate two per run until the tab
   * closes.
   *
   * Deliberately NOT calling gif.abort() here: on the finished path that would
   * kill an encoder that has already produced the blob for no reason.
   */
  _releaseRun() {
    if (this._gif) {
      try { this._gif.freeWorkers.forEach(w => w.terminate()); } catch (_) {}
      try { this._gif.frames.length = 0; } catch (_) {}
      this._gif = null;
    }
    this._scratch = null;
  }

  /**
   * Stop everything this run owns without saying anything to the UI.
   *
   * FIX(#14): the caller owns the announcement. abort() adds cb.onAbort; the
   * capture loop's error path does NOT, because it has already reported the
   * real fault through cb.onError and both messages land on the same two lines
   * of the panel within one task — the diagnostic never survived to a repaint.
   */
  _teardown() {
    this.recording = false;
    clearTimeout(this._stopTimer);
    clearInterval(this._captureTimer);
    this._stopTimer = null;
    this._captureTimer = null;

    if (this._audioEngine && this._beatHandlerOriginal !== null) {
      this._audioEngine.cb.onBeat = this._beatHandlerOriginal;
      this._beatHandlerOriginal = null;
      this._audioEngine = null;
    }

    // gif.js's abort() kills the mid-frame workers and emits 'abort' — our
    // handler for that is bookkeeping-only (FIX #10), so the cancellation
    // reaches the UI exactly once, from abort().
    if (this._gif) { try { this._gif.abort(); } catch (_) {} }
    this._releaseRun();
    this.encoding = false;
  }

  /** Beat counter for stopOnBeats mode. Stops capture when target hit. */
  _onBeatTick() {
    if (!this.recording) return;
    // First beat opens the capture window — earlier beats (during click-
    // to-first-beat latency) shouldn't count toward _beatsTarget, or a
    // user clicking mid-bar would lose half a bar of their N-beat clip.
    if (this._waitingForFirstBeat) {
      this._waitingForFirstBeat = false;
      // With the tempo known, N beats is a length. Counting hits is not: a bass
      // line hits between the beats, and the loop closed in the middle of one.
      const bpm = this._audioEngine?.tempo?.bpm;
      if (bpm) {
        const ms = Math.min(LIMITS.maxDurationMs, this._beatsTarget * 60_000 / bpm);
        this._totalFrames = this._frameBudget = Math.max(1, Math.round(ms / this._frameDelay));
        this._beatsTarget = Infinity;
        clearTimeout(this._stopTimer);
        this._stopTimer = setTimeout(() => this.stop(), ms);
      }
      this._startCaptureLoop();
      return;
    }
    this._beatsSeen++;
    if (this._beatsSeen >= this._beatsTarget) {
      this.stop();
    }
  }

  /**
   * The frame before this moment stays up until this moment. A phone busy drawing
   * misses capture slots, and with the same delay on every frame the GIF played
   * as many times faster as slots were missed. Counted in whole slots from the
   * start, so an even take keeps its even delays.
   */
  _holdLastFrame() {
    const last = this._gif?.frames?.at?.(-1);
    if (!last || this._slotZero == null) return;
    const slot = Math.round((performance.now() - this._slotZero) / this._frameDelay);
    const held = Math.max(1, slot - this._slot);
    last.delay = held * this._frameDelay;
    this._slot += held;
    this._frameBudget -= held - 1;
  }

  /**
   * Frame-capture loop. Each tick:
   *   0. Clear the scratch canvas — see FIX(#12) below.
   *   1. drawImage the WebGL canvas into the smaller scratch 2D canvas
   *      (downscales in one step using high-quality bilinear).
   *   2. Paint the watermark on top of the scaled frame.
   *   3. Hand the 2D canvas to gif.js, which copies pixels and queues
   *      them to a worker — non-blocking from our side.
   *
   * Why setInterval, not requestAnimationFrame:
   *   We want a STEADY capture rate independent of the render loop.
   *   The render loop runs at 60 fps but we capture at 15 fps; rAF
   *   would require manual frame-skipping arithmetic and drift over
   *   long captures. setInterval gives uniform spacing the encoder
   *   can rely on for per-frame delay values.
   */
  _startCaptureLoop() {
    const sctx = this._scratch.getContext('2d');
    sctx.imageSmoothingEnabled = true;
    sctx.imageSmoothingQuality = 'high';
    const w = this._scratch.width;
    const h = this._scratch.height;

    this._slotZero = performance.now(); this._slot = 0;

    const capture = () => {
      if (!this.recording) return;
      try {
        // FIX(#20): cover-crop source rect: sample the central region of the
        // (usually landscape) WebGL canvas matching the output aspect, so
        // portrait / square exports aren't stretched. Recomputed EVERY frame,
        // like the WebM loop below: main.js binds window resize to
        // render.onResize() → setSize, so this._canvas changes size mid-take,
        // and a source rect that then overruns the source is clipped by
        // drawImage — which clips the destination in the same proportion, so
        // part of the scratch canvas keeps showing the last pre-resize frame.
        const src = coverRect(this._canvas.width, this._canvas.height, w, h);
        // FIX(#12): replace, don't composite. The default source-over is only
        // equivalent to a replace while the source is opaque, and TRANSPARENT
        // BG keeps the canvas alpha through to the output — without this every
        // frame is painted on top of the last one and the clip thickens into a
        // smear of the whole take. Before the frame, never between the frame
        // and its watermark.
        sctx.clearRect(0, 0, w, h);
        // drawImage from a WebGL canvas only works because the canvas was
        // created with preserveDrawingBuffer:true in render.js. Without
        // that flag the GPU back-buffer is destroyed at composite time
        // and we'd get a black frame here.
        sctx.drawImage(this._canvas, src.sx, src.sy, src.sw, src.sh, 0, 0, w, h);
        // Watermark goes AFTER the frame copy so it overlays the scene,
        // not the other way round.
        drawWatermark(sctx, w, h);
        this._holdLastFrame();
        this._gif.addFrame(this._scratch, { delay: this._frameDelay, copy: true });

        this._frameBudget--;
        // FIX(#9): count what was really captured — beat mode has no
        // _totalFrames to subtract the budget from.
        this._framesCaptured++;
        if (this._totalFrames > 0) {
          this.cb.onProgress(1 - Math.max(0, this._frameBudget) / this._totalFrames);
        }

        if (this._frameBudget <= 0) {
          this.stop();
          return;
        }

        // FIX(#9, r2): second tier of the memory guard. The pre-flight sized
        // beat mode off the EXPECTED clip, so a track dragging slower than
        // its estimated BPM can still out-run the budget; stopping here gives
        // a shorter GIF with an explanation instead of a dead tab. Time mode
        // never reaches this — the pre-flight already proved a full
        // _frameBudget fits, and _framesCaptured never exceeds it.
        if (this._framesCaptured * this._frameBytes > LIMITS.maxFrameMemMb * 1024 * 1024) {
          this._memStopped = true;
          this.cb.onNotice(
            `Memory limit (${LIMITS.maxFrameMemMb}MB) reached after ${this._framesCaptured} ` +
            // FIX(#23, r3): same lever list the pre-flight uses, so neither
            // message points at a control that is inert in this mode.
            `frames — stopping early; reduce ${this._knobs} for the full clip`);
          this.stop();
          return;
        }
      } catch (e) {
        // FIX(#14): report the real fault and tear the run down SILENTLY.
        // abort() ends in cb.onAbort, which the panel writes to the same two
        // lines as cb.onError, in grey, as "Recording cancelled" — and both
        // fired inside this one task, so the red "⚠ Capture error: …" never
        // reached a repaint. A lost context looked exactly like the user
        // pressing STOP. Only this internal ending stays quiet; an abort() the
        // user asks for still announces itself.
        this.cb.onError('Capture error: ' + e.message);
        this._teardown();
      }
    };

    this._captureTimer = setInterval(capture, this._frameDelay);
    // First frame NOW, not one period from now. setInterval alone puts the
    // first frame at t = frameDelay and the last one at t = frames×frameDelay,
    // i.e. exactly when the wall-clock stop timer above is due — so the timer
    // won the race and every timed capture came out one frame short of the
    // plan gifFramePlan() sized (and the file one period shorter than asked
    // for). Capturing at t = 0 makes the run span [0, frames×frameDelay) and
    // also honours what beat mode already promises: the first frame lands ON
    // the downbeat that started the loop, not a frame after it.
    capture();
  }
}

// ═════════════════════════════════════════════════════════════════════════════
// WebmRecorder
// ═════════════════════════════════════════════════════════════════════════════
/**
 * WebM-via-MediaRecorder alternative for archival-quality output.
 *
 * Trade-offs vs GIF:
 *   + Far lower peak memory (the encoder is native, streams chunks out
 *     every 250 ms instead of holding every frame in JS memory).
 *   + Much better quality at any given file size.
 *   + Supports 60 fps and large resolutions without crashing tabs.
 *   − Doesn't auto-loop in chat previews — Twitter/Discord still want GIFs.
 *   − File is .webm, not universally playable in older video editors.
 *
 * Codec selection picks the best available WebM variant. VP9 first for
 * efficiency (smaller files at the same visual quality), VP8 as the
 * universal fallback, then plain "video/webm" for browsers that won't
 * tell us their codec list.
 */
export class WebmRecorder {
  constructor(renderer) {
    this._renderer = renderer;
    this._canvas   = renderer.domElement;
    this._stream   = null;
    this._mr       = null;
    this._chunks   = [];
    this._stopTimer = null;
    this.recording = false;

    this.cb = {
      onStart:    ()       => {},
      onProgress: (_pct)   => {},
      onDone:     (_blob, _meta) => {},
      onError:    (_msg)   => {},
      onAbort:    ()       => {},
    };
  }

  /** @param {{duration:number, fps:number, bitrateMbps:number, width:number, height:number}} opts */
  start(opts = {}) {
    if (this.recording) { this.cb.onError('Already recording'); return; }
    const o = {
      duration:    10_000,
      fps:         60,
      bitrateMbps: 8,
      // Output dimensions. Same "Native" signal GifRecorder reads: absent
      // width/height means the live canvas, boxed to what this encoder can
      // afford — LIMITS here, since MediaRecorder streams instead of holding
      // frames. An explicit width/height drives a fixed aspect with
      // cover-crop.
      width:       this._canvas.width,
      height:      this._canvas.height,
      ...opts,
    };
    // FIX(#22): scale both axes by one shared factor. Clamping them
    // independently turned a 2880×1620 native canvas (1080p window at DPR
    // 1.5) into 1920×1620 — ≈1.19:1 instead of the 16:9 on screen.
    const fit = fitWithinLimits(o.width, o.height);
    o.width  = fit.width;
    o.height = fit.height;
    // 5-minute ceiling. The encoder itself can run longer, but a single
    // WebM file past this point is more than most archive workflows want.
    if (o.duration > 5 * 60_000) o.duration = 5 * 60_000;

    if (typeof MediaRecorder === 'undefined') {
      this.cb.onError('MediaRecorder not supported in this browser');
      return;
    }
    if (!this._canvas.captureStream) {
      this.cb.onError('captureStream not supported — use Chrome/Edge/Firefox');
      return;
    }

    const candidates = [
      'video/webm;codecs=vp9',
      'video/webm;codecs=vp8',
      'video/webm',
      // Safari records nothing else.
      'video/mp4',
    ];
    const mimeType = candidates.find(t => MediaRecorder.isTypeSupported(t));
    if (!mimeType) { this.cb.onError('No supported video codec'); return; }

    try {
      // ── Composite canvas ────────────────────────────────────────────
      // We can't captureStream() directly from the WebGL canvas because
      // we need the watermark overlay AND aspect control. Instead: create a
      // 2D canvas at the OUTPUT size (o.width × o.height, not the native
      // canvas size), redraw it every rAF tick (WebGL → cover-crop → 2D +
      // watermark), and captureStream THAT. The browser snapshots the
      // composite at its own pace; we just keep it fresh.
      this._compCanvas = makeScratchCanvas(o.width, o.height);
      this._compCtx    = this._compCanvas.getContext('2d');
      this._compCtx.imageSmoothingEnabled = true;
      this._compCtx.imageSmoothingQuality = 'high';

      this._stream = this._compCanvas.captureStream(o.fps);
      this._mr = new MediaRecorder(this._stream, {
        mimeType,
        videoBitsPerSecond: o.bitrateMbps * 1_000_000,
      });
      this._chunks = [];

      this._mr.ondataavailable = e => {
        if (e.data && e.data.size) this._chunks.push(e.data);
      };
      this._mr.onstop = () => {
        this.recording = false;
        const blob = new Blob(this._chunks, { type: mimeType });
        this._chunks = [];
        if (this._stream) {
          this._stream.getTracks().forEach(t => t.stop());
          this._stream = null;
        }
        this._compCanvas = null;
        this._compCtx    = null;
        const meta = {
          mimeType, fps: o.fps, sizeMb: blob.size / (1024 * 1024),
        };
        this.cb.onDone(blob, meta);
      };
      this._mr.onerror = e => {
        // FIX(#14): same as the GIF capture loop — abort() ends in cb.onAbort,
        // which overwrites this diagnostic with "Recording cancelled" inside
        // the same task. Tear down without announcing it a second time.
        this.cb.onError(`MediaRecorder error: ${e.error?.name || 'unknown'}`);
        this._teardown();
      };

      this.recording = true;
      // start(250) asks the encoder to emit a chunk every 250 ms. That
      // drives ondataavailable steadily so chunks aren't all held until
      // stop() — both keeps memory flat and lets us recover partial
      // output if the tab is forcibly closed mid-record.
      this._mr.start(250);
      this.cb.onStart();

      // ── Composite refresh loop ──────────────────────────────────────
      // rAF (not setInterval) because captureStream emits a new video
      // frame WHEN THE 2D CANVAS IS DRAWN, not on a fixed clock. Driving
      // the redraw from rAF matches the browser's render cadence, gives
      // smooth motion, and lets the captureStream fps act as a ceiling
      // rather than a target.
      const w = this._compCanvas.width;
      const h = this._compCanvas.height;
      const renderLoop = () => {
        if (!this.recording) return;
        try {
          // Cover-crop the (usually landscape) WebGL canvas into the output
          // aspect. Recomputed each frame: a WebM record can run minutes and
          // the window may resize mid-capture, changing this._canvas
          // dimensions. A per-frame rect stays correct.
          const src = coverRect(this._canvas.width, this._canvas.height, w, h);
          // FIX(#12): the composite canvas persists across frames, so with
          // TRANSPARENT BG source-over accumulates every earlier frame into
          // the one being captured. Replace it.
          this._compCtx.clearRect(0, 0, w, h);
          this._compCtx.drawImage(this._canvas, src.sx, src.sy, src.sw, src.sh, 0, 0, w, h);
          drawWatermark(this._compCtx, w, h);
        } catch (_) {
          // WebGL canvas can be resized between draws (window resize, DPI
          // change). drawImage throws; we swallow it and try again next
          // frame, by which time the canvas has stabilised.
        }
        requestAnimationFrame(renderLoop);
      };
      requestAnimationFrame(renderLoop);

      // Progress tracker — purely time-based, decoupled from the encoder
      // because the encoder reports chunks, not progress.
      const startMs = performance.now();
      const tick = () => {
        if (!this.recording) return;
        const pct = Math.min(1, (performance.now() - startMs) / o.duration);
        this.cb.onProgress(pct);
        if (pct < 1) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);

      this._stopTimer = setTimeout(() => this.stop(), o.duration);
    } catch (e) {
      this.cb.onError('Failed to start: ' + e.message);
      this.recording = false;
    }
  }

  /** Stop the encoder. ondataavailable + onstop fire the Blob into onDone. */
  stop() {
    if (!this.recording) return;
    clearTimeout(this._stopTimer); this._stopTimer = null;
    try { this._mr?.stop(); } catch (_) {}
  }

  /** Abandon the recording without producing a file. */
  abort() {
    this._teardown();
    this.cb.onAbort();
  }

  /**
   * Stop the encoder and release the run WITHOUT delivering a file and without
   * saying anything — the caller owns the announcement (abort() adds
   * cb.onAbort; the onerror path has already reported the real fault).
   */
  _teardown() {
    this.recording = false;
    clearTimeout(this._stopTimer); this._stopTimer = null;
    if (this._mr) {
      // FIX(#11): detach the handlers BEFORE stopping. MediaRecorder.stop()
      // queues a task that fires ondataavailable and then onstop, and onstop is
      // what builds the Blob and calls cb.onDone — so an abort, which promises
      // "bail out without producing a file", still handed the UI a Blob built
      // from the chunk list this method had just emptied: a headerless .webm,
      // downloaded and reported in green right under "Recording cancelled".
      this._mr.ondataavailable = null;
      this._mr.onstop          = null;
      this._mr.onerror         = null;
      try { this._mr.stop(); } catch (_) {}
      this._mr = null;
    }
    if (this._stream) {
      this._stream.getTracks().forEach(t => t.stop());
      this._stream = null;
    }
    this._compCanvas = null;
    this._compCtx    = null;
    this._chunks = [];
  }
}
