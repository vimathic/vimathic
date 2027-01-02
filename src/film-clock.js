/**
 * VIMATHIC — Mathematical Music Visualizer
 * Copyright (c) 2026 S. Melentyev
 * Licensed under the MIT License — see LICENSE.txt
 * https://github.com/vimathic/vimathic
 */

// film-clock.js — time that waits for the picture.
//
// Everything that moves in this app reads one of five globals: performance.now,
// Date.now, setTimeout, setInterval, requestAnimationFrame. While a film is
// made they answer with the film's time, which goes forward by exactly one frame
// per frame drawn. The render loop, the morphs, the camera and the clip player
// run as they are, with nothing about films written into them.

const FIRST_ID = 1e9;   // above any id the browser hands out, so the two never mix

export class FilmClock {
  /** @param {object} [win] the global object; a stand-in in tests */
  constructor(win = globalThis) {
    this._win = win;
    this._on = false;
  }

  install() {
    const w = this._win;
    this._real = {
      now: w.performance.now.bind(w.performance), date: w.Date.now.bind(w.Date),
      setTimeout: w.setTimeout.bind(w), clearTimeout: w.clearTimeout.bind(w),
      setInterval: w.setInterval.bind(w), clearInterval: w.clearInterval.bind(w),
      raf: w.requestAnimationFrame.bind(w), caf: w.cancelAnimationFrame.bind(w),
    };
    this._saved = { setTimeout: w.setTimeout, clearTimeout: w.clearTimeout, setInterval: w.setInterval,
      clearInterval: w.clearInterval, requestAnimationFrame: w.requestAnimationFrame, cancelAnimationFrame: w.cancelAnimationFrame };
    this._t = this._real.now();
    this._dateOffset = this._real.date() - this._t;
    this._id = FIRST_ID;
    this._timers = new Map();
    this._frames = new Map();
    const add = (fn, ms, args, every) => {
      const id = ++this._id, wait = Math.max(every ? 1 : 0, +ms || 0);
      this._timers.set(id, { at: this._t + wait, fn, args, every: every ? wait : 0, id });
      return id;
    };
    const drop = real => id => { if (!this._timers.delete(id)) real(id); };
    w.performance.now = () => this._t;
    w.Date.now = () => Math.round(this._t + this._dateOffset);
    w.setTimeout = (fn, ms, ...a) => add(fn, ms, a, false);
    w.setInterval = (fn, ms, ...a) => add(fn, ms, a, true);
    w.clearTimeout = drop(this._real.clearTimeout);
    w.clearInterval = drop(this._real.clearInterval);
    w.requestAnimationFrame = fn => { const id = ++this._id; this._frames.set(id, fn); return id; };
    w.cancelAnimationFrame = id => { if (!this._frames.delete(id)) this._real.caf(id); };
    this._on = true;
  }

  /** The browser's own timer, for waiting on real work during a film. */
  realDelay(ms) { return new Promise(r => this._real.setTimeout(r, ms)); }
  realNow() { return this._real.now(); }

  /** Move time on, firing every timer that falls due, in order. */
  advance(ms) {
    const end = this._t + ms;
    for (let guard = 0; guard < 10000; guard++) {
      let next = null;
      for (const t of this._timers.values()) if (t.at <= end && (!next || t.at < next.at)) next = t;
      if (!next) break;
      this._t = Math.max(this._t, next.at);
      if (next.every) next.at += next.every; else this._timers.delete(next.id);
      this._call(next.fn, next.args);
    }
    this._t = end;
  }

  /** One animation frame: what is registered now, not what it registers. */
  frame() {
    const due = [...this._frames.values()];
    this._frames.clear();
    for (const fn of due) this._call(fn, [this._t]);
  }

  // A browser reports a callback that throws and goes on to the next one.
  _call(fn, args) { try { fn(...args); } catch (e) { console.error(e); } }

  /** Hand the globals back, and every pending callback with them. */
  restore() {
    if (!this._on) return;
    this._on = false;
    const w = this._win, real = this._real, end = this._t;
    Object.assign(w, this._saved);
    w.Date.now = real.date;
    // A fast machine films ahead of real time. The clock may not go back: a
    // morph that started "in the future" would never end.
    const ahead = Math.max(0, end - real.now());
    w.performance.now = () => real.now() + ahead;
    // The app still holds the film's ids, and may clear a timer by one of them.
    const given = new Map();
    for (const t of this._timers.values()) {
      given.set(t.id, t.every ? w.setInterval(t.fn, t.every, ...t.args)
                              : w.setTimeout(t.fn, Math.max(0, t.at - end), ...t.args));
    }
    if (given.size) {
      w.clearTimeout = id => real.clearTimeout(given.get(id) ?? id);
      w.clearInterval = id => real.clearInterval(given.get(id) ?? id);
    }
    for (const fn of this._frames.values()) w.requestAnimationFrame(fn);
    this._timers.clear(); this._frames.clear();
  }
}
