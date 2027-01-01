/**
 * VIMATHIC — Mathematical Music Visualizer
 * Copyright (c) 2026 S. Melentyev
 * Licensed under the MIT License — see LICENSE.txt
 * https://github.com/vimathic/vimathic
 */

// film-audio.js — the Web Audio nodes this app reads from, without the clock.
//
// An AudioContext runs in real time and cannot be asked "what did the analyser
// show at 1:07.233". A film needs exactly that, for every frame, however long
// the frame takes to draw. So while a film is made, the engine builds its usual
// graph out of these classes, and the film pushes sound through it one frame at
// a time. Same calls, same numbers: the analyser follows the Web Audio spec
// (Blackman window, smoothing over time, the decibel window), and the filters
// use its biquad formulas.

/** In-place radix-2 FFT. */
function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const a = -2 * Math.PI / len, half = len >> 1;
    for (let k = 0; k < half; k++) {
      const c = Math.cos(a * k), s = Math.sin(a * k);
      for (let i = k; i < n; i += len) {
        const j = i + half, x = re[j] * c - im[j] * s, y = re[j] * s + im[j] * c;
        re[j] = re[i] - x; im[j] = im[i] - y; re[i] += x; im[i] += y;
      }
    }
  }
}

/** A node passes stereo blocks on to whatever it is connected to. */
class FilmNode {
  constructor() { this.outs = []; }
  connect(node, output = 0) { this.outs.push({ node, output }); return node; }
  disconnect(node) { this.outs = node ? this.outs.filter(o => o.node !== node) : []; }
  push(L, R) { this.emit(L, R); }
  emit(L, R) { for (const o of this.outs) o.node.push(L, R); }
}

class FilmGain extends FilmNode { constructor() { super(); this.gain = { value: 1 }; } }

class FilmSplitter extends FilmNode {
  push(L, R) { for (const o of this.outs) { const c = o.output ? R : L; o.node.push(c, c); } }
}

export class FilmBiquad extends FilmNode {
  constructor(sampleRate) {
    super();
    this._sr = sampleRate;
    this.type = 'lowpass';
    this.frequency = { value: 350 };
    this.Q = { value: 1 };
    this._z = [[0, 0], [0, 0]];
    this._key = '';
  }
  _coeffs() {
    const key = `${this.type}|${this.frequency.value}|${this.Q.value}`;
    if (key === this._key) return;
    this._key = key;
    const w = 2 * Math.PI * this.frequency.value / this._sr, c = Math.cos(w);
    // For low- and high-pass the spec reads Q in decibels.
    const alpha = Math.sin(w) / (2 * Math.pow(10, this.Q.value / 20)), a0 = 1 + alpha;
    const k = this.type === 'highpass' ? (1 + c) / 2 : (1 - c) / 2;
    this._c = [k / a0, (this.type === 'highpass' ? -2 : 2) * k / a0, k / a0, -2 * c / a0, (1 - alpha) / a0];
  }
  push(L, R) {
    this._coeffs();
    const [b0, b1, b2, a1, a2] = this._c;
    const run = (x, z) => {
      const y = new Float32Array(x.length);
      let [s, t] = z;
      for (let i = 0; i < x.length; i++) {
        const v = b0 * x[i] + s;
        s = b1 * x[i] - a1 * v + t;
        t = b2 * x[i] - a2 * v;
        y[i] = v;
      }
      // Denormals would slow a silent passage to a crawl.
      z[0] = Math.abs(s) < 1e-25 ? 0 : s; z[1] = Math.abs(t) < 1e-25 ? 0 : t;
      return y;
    };
    const l = run(L, this._z[0]);
    this.emit(l, L === R ? (this._z[1] = [...this._z[0]], l) : run(R, this._z[1]));
  }
}

export class FilmAnalyser extends FilmNode {
  constructor(ctx) {
    super();
    this._ctx = ctx;
    this._size = 2048;
    this.minDecibels = -100; this.maxDecibels = -30;
    this.smoothingTimeConstant = 0.8;
    this._ring = new Float32Array(32768);
    this._at = 0;
  }
  get fftSize() { return this._size; }
  set fftSize(n) { this._size = n; this._mag = null; }
  get frequencyBinCount() { return this._size / 2; }

  push(L, R) {
    const m = this._ring.length - 1;
    for (let i = 0; i < L.length; i++) { this._ring[this._at] = (L[i] + R[i]) / 2; this._at = (this._at + 1) & m; }
    this.emit(L, R);
  }
  getFloatTimeDomainData(out) {
    const m = this._ring.length - 1, n = Math.min(out.length, this._size);
    for (let i = 0; i < n; i++) out[i] = this._ring[(this._at - this._size + i) & m];
  }
  getByteFrequencyData(out) {
    const scale = 255 / (this.maxDecibels - this.minDecibels);
    this._read(out, db => Math.max(0, Math.min(255, Math.floor((db - this.minDecibels) * scale))));
  }
  getFloatFrequencyData(out) { this._read(out, db => db); }

  _read(out, write) {
    const n = this._size;
    if (!this._mag) {
      this._mag = new Float32Array(n / 2);
      this._re = new Float32Array(n); this._im = new Float32Array(n);
      this._win = Float32Array.from({ length: n }, (_, i) =>
        0.42 - 0.5 * Math.cos(2 * Math.PI * i / n) + 0.08 * Math.cos(4 * Math.PI * i / n));
    }
    this.getFloatTimeDomainData(this._re);
    for (let i = 0; i < n; i++) this._re[i] *= this._win[i];
    this._im.fill(0);
    fft(this._re, this._im);
    // The smoothing is per READ, and the app reads 60 times a second. At 30
    // frames a second the same constant would smear twice as long.
    const tau = Math.pow(this.smoothingTimeConstant, 60 / this._ctx.readsPerSecond);
    for (let i = 0; i < out.length && i < n / 2; i++) {
      const v = Math.hypot(this._re[i], this._im[i]) / n;
      this._mag[i] = tau * this._mag[i] + (1 - tau) * v;
      out[i] = write(this._mag[i] > 0 ? 20 * Math.log10(this._mag[i]) : -1000);
    }
  }
}

/** Stands in for AudioContext while AudioEngine.ensureCtx builds its graph. */
export class FilmContext {
  constructor(sampleRate, readsPerSecond) {
    this.sampleRate = sampleRate;
    this.readsPerSecond = readsPerSecond;
    this.state = 'running';
    this.currentTime = 0;
    this.destination = new FilmNode();
    this.destination.push = () => {};
  }
  createAnalyser()        { return new FilmAnalyser(this); }
  createGain()            { return new FilmGain(); }
  createBiquadFilter()    { return new FilmBiquad(this.sampleRate); }
  createChannelSplitter() { return new FilmSplitter(); }
  resume() { return Promise.resolve(); }
  close()  { return Promise.resolve(); }
}

/**
 * Feeds a decoded track into a node up to a given moment, in step with the
 * film. Before the track's start, and after its end, there is silence.
 */
export class FilmFeed {
  constructor(buffer, ctx, node, from) {
    this._L = buffer.getChannelData(0);
    this._R = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : this._L;
    this._ctx = ctx; this._node = node;
    this._pos = Math.round(from * buffer.sampleRate);
    this._sr = buffer.sampleRate;
  }
  to(seconds) {
    const end = Math.round(seconds * this._sr), n = end - this._pos;
    if (n <= 0) return;
    const cut = a => {
      if (this._pos >= 0 && end <= a.length) return a.subarray(this._pos, end);
      const out = new Float32Array(n);
      for (let i = Math.max(0, -this._pos); i < n && this._pos + i < a.length; i++) out[i] = a[this._pos + i];
      return out;
    };
    const L = cut(this._L);
    this._node.push(L, this._R === this._L ? L : cut(this._R));
    this._pos = end;
    this._ctx.currentTime += n / this._sr;
  }
}
