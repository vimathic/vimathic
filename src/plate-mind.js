/**
 * VIMATHIC — Mathematical Music Visualizer
 * Copyright (c) 2026 S. Melentyev
 * Licensed under the MIT License — see LICENSE.txt
 * https://github.com/vimathic/vimathic
 */

// plate-mind.js — the plate's physics, worked out beside the picture.
//
// On a phone the answer of the plate to three notes takes longer than a frame,
// and its modes take a good part of a second. So chladni.js runs in a worker (the
// math worker's file, a second copy of it) and the picture always shows the last
// answer, a frame or two old: the sand needs half a second to follow anyway.
// Without a worker the same physics runs here, as it used to.

import { Plate } from './chladni.js';
import { startMathWorker, inlineMathWorker } from './math-visualizer.js';

/** Frames without an answer after which the worker is taken for lost: ten seconds
 * of a phone's. Frames and not a clock, so a tab in the background proves nothing. */
const PATIENCE = 300;

export class PlateMind {
  constructor({ start = startMathWorker, inline = inlineMathWorker } = {}) {
    this.amp = new Float32Array(0); this.wave = new Float32Array(0);
    /** Every family of modes is known: the shaker may leave the centre. */
    this.full = false;
    /** One more with each answer, so the picture knows when to read it. */
    this.turn = 0;
    this.busy = false; this._waited = 0;
    this._sounding = false;
    this.lowest = Infinity; this.highest = 0;
    this._inline = inline; this._answered = false;
    this._spare = [];
    try { this._hire(start()); } catch (_) { this._alone(); }
    this.ask([]);                      // the first modes, while the sand is falling
  }

  get ready() { return this.turn > 0; }

  _hire(w) {
    if (!w) throw new Error('no worker');
    this._worker = w;
    w.onmessage = ({ data }) => {
      if (w !== this._worker) return;
      if (data.type !== 'plate') { this._alone(); return; }
      this._answered = true; this.busy = false;
      if (this.ready) this._spare = [this.amp.buffer, this.wave.buffer];
      this._take(data);
    };
    w.onerror = e => {
      e?.preventDefault?.();
      if (w !== this._worker) return;
      // The file did not load. The page carries a copy of it.
      let copy = null;
      if (!this._answered && this._inline) { try { copy = this._inline(); } catch (_) {} this._inline = null; }
      if (copy) { this.busy = false; this._hire(copy); this.ask([]); } else this._alone();
    };
    w.onmessageerror = () => this._alone();
  }

  /** No worker: the same physics on this thread. */
  _alone() {
    this._worker?.terminate?.();
    this._worker = null; this.busy = false;
    this._plate = new Plate();
    this._take({ amp: this._plate.amp, wave: this._plate.wave, sounding: false, full: false, lowest: this._plate.lowest, highest: this._plate.highest });
  }

  _take({ amp, wave, sounding, full, lowest, highest }) {
    Object.assign(this, { amp, wave, full, lowest, highest });
    this._sounding = sounding;
    this.turn++;
  }

  range(size) { return this.ready ? Plate.prototype.range.call(this, size) : [Infinity, 0]; }

  /**
   * Ask how the plate answers these notes. While it is thinking nothing is
   * queued: the next frame asks about what sounds then.
   *
   * @param {boolean} [grow]  work out one more family of modes first
   * @returns {boolean} the fields describe a plate that sounds
   */
  ask(notes, size = 1, at = { x: 0, y: 0 }, fingers = [], grow = false) {
    const heard = notes.some(n => n.a > 1e-4);
    if (this._plate) {
      if (grow) this._plate.grow();
      if (heard) { this._sounding = this._plate.respond(notes, size, at, fingers); this.turn++; }
      this.full = this._plate.full;
    } else if (this.busy) {
      if (++this._waited > PATIENCE) this._alone();
    } else if (heard || grow || !this.ready) {
      this.busy = true; this._waited = 0;
      this._worker.postMessage({ type: 'plate', size, grow, spare: this._spare,
        notes: notes.map(({ f, a }) => ({ f, a })), at: { x: at.x, y: at.y },
        fingers: fingers.map(({ x, y, hold }) => ({ x, y, hold })) }, this._spare);
      this._spare = [];
    }
    return heard && this._sounding;
  }

  /** The page is going away. */
  dispose() { this._worker?.terminate?.(); this._worker = null; }
}
