/**
 * VIMATHIC — Mathematical Music Visualizer
 * Copyright (c) 2026 S. Melentyev
 * Licensed under the MIT License — see LICENSE.txt
 * https://github.com/vimathic/vimathic
 */

// tempo.js — how fast the music goes, from the way it repeats.
//
// The tempo used to be the mean distance between detected bass hits. A bass line
// hits between the beats too, so the track that ships with the app, a steady 122,
// read anywhere from 190 to 290. What a listener taps to is not the hits but the
// period they come back with. So: add up how much louder each part of the
// spectrum got since the last frame, keep twelve seconds of that, and look for
// the distance at which the curve looks most like itself (autocorrelation), at one
// beat, two, three, a bar and two bars together.

const RATE = 60;                 // samples of the curve a second, whatever the screen does
const SPAN = 12, FIRST = 5;      // seconds kept, and seconds before the first answer
const LO = 60, HI = 200;         // beats a minute
const N = SPAN * RATE, LAGS = Math.ceil(4 * 60 / LO * RATE) + 2;
// Half and double fit almost as well as the beat itself. People settle near 120,
// and a broad preference for it is how every tempo tracker breaks the tie.
const TASTE = b => Math.exp(-0.5 * (Math.log2(b / 120) / 0.7) ** 2);
// How much each distance counts, in beats. A bar says more than a beat: a bass
// line in dotted notes repeats at 4/3 of the tempo too, but never with the bar.
const BEATS = [[1, 1], [2, 1], [3, 0.5], [4, 1.5], [8, 1]];
const CLEAR = 1.1;               // the sum below which nothing repeats

export class TempoTracker {
  constructor() { this.reset(); }

  /** Another track: what came before says nothing about it. */
  reset() {
    this._curve = new Float32Array(N);
    this._n = 0;                 // samples written, ever
    this._prev = null;
    this._t = null;
    this._nextAt = FIRST * RATE;
    this._rise = 0; this._over = 0;
    this._other = 0; this._votes = 0;
    /** Beats a minute, or 0 while nothing has been heard to repeat. */
    this.bpm = 0;
  }

  /**
   * One frame of sound.
   * @param {Uint8Array} spectrum the analyser's bytes (decibels)
   * @param {number} now milliseconds
   */
  push(spectrum, now) {
    const dt = this._t === null ? 0 : (now - this._t) / 1000, prev = this._prev;
    // A hidden tab or a pause: there is a hole in the curve, so start it again.
    if (!prev || prev.length !== spectrum.length || !(dt >= 0) || dt > 0.5) {
      const bpm = this.bpm;
      this.reset();
      this.bpm = bpm;
      this._prev = Uint8Array.from(spectrum);
      this._t = now; this._start = now;
      return;
    }
    if (dt === 0) return;
    let rise = 0;
    for (let i = 0; i < spectrum.length; i++) { const d = spectrum[i] - prev[i]; if (d > 0) rise += d; }
    prev.set(spectrum);
    this._t = now;
    // The rise belongs to the whole frame, so each sample inside it gets its rate.
    // A fast screen draws frames with no sample inside: they wait for the next.
    this._rise += rise; this._over += dt;
    const upTo = Math.floor((now - this._start) / 1000 * RATE);
    if (upTo <= this._n) return;
    for (; this._n < upTo; this._n++) this._curve[this._n % N] = this._rise / this._over;
    this._rise = this._over = 0;
    if (this._n >= this._nextAt) { this._nextAt = this._n + RATE; this._weigh(); }
  }

  _weigh() {
    const n = Math.min(this._n, N), x = new Float64Array(n), from = this._n - n;
    // Against its own half-second surroundings: a loud chorus is not a beat.
    const half = RATE >> 2, at = i => this._curve[(from + i) % N];
    let sum = 0, a = 0, b = 0;
    for (let i = 0; i < n; i++) {
      while (b < Math.min(n, i + half + 1)) sum += at(b++);
      while (a < i - half) sum -= at(a++);
      x[i] = Math.max(0, at(i) - sum / (b - a));
    }
    let mean = 0; for (const v of x) mean += v; mean /= n;
    for (let i = 0; i < n; i++) x[i] -= mean;
    const lags = Math.min(LAGS, n - RATE), ac = new Float64Array(lags);
    for (let l = 0; l < lags; l++) { let s = 0; for (let i = l; i < n; i++) s += x[i] * x[i - l]; ac[l] = s / (n - l); }
    if (!(ac[0] > 0)) return;
    const alike = lag => { const i = Math.floor(lag); return i + 1 < lags ? (ac[i] + (ac[i + 1] - ac[i]) * (lag - i)) / ac[0] : 0; };
    const fit = bpm => { let s = 0; for (const [k, w] of BEATS) s += w * alike(k * 60 / bpm * RATE); return s; };
    let best = 0, score = 0;
    for (let bpm = LO; bpm <= HI; bpm += 0.5) { const s = fit(bpm) * TASTE(bpm); if (s > score) { score = s; best = bpm; } }
    if (!best || fit(best) < CLEAR) return;
    // The further on, the larger a small error in the period has grown.
    const far = Math.max(4, Math.floor((lags - 2) / RATE * best / 60));
    let fine = best, top = -Infinity;
    for (let bpm = best * 0.985; bpm <= best * 1.015; bpm += 0.05) { let s = 0; for (let k = 1; k <= far; k++) s += alike(k * 60 / bpm * RATE); if (s > top) { top = s; fine = bpm; } }
    this._settle(fine);
  }

  /** The same tempo is refined at once; a different one has to say so three times. */
  _settle(bpm) {
    const near = (p, q) => Math.abs(p / q - 1) < 0.03;
    if (!this.bpm) { this.bpm = bpm; return; }
    if (near(bpm, this.bpm)) { this.bpm += (bpm - this.bpm) * 0.4; this._votes = 0; return; }
    this._votes = this._other && near(bpm, this._other) ? this._votes + 1 : 1;
    this._other = bpm;
    if (this._votes >= 3) { this.bpm = bpm; this._votes = 0; }
  }
}
