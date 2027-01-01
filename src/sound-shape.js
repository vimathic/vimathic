/**
 * VIMATHIC — Mathematical Music Visualizer
 * Copyright (c) 2026 S. Melentyev
 * Licensed under the MIT License — see LICENSE.txt
 * https://github.com/vimathic/vimathic
 */

// sound-shape.js — CYMATICS: the sound draws its own figure.
//
// No formula and no body. A delay embedding of the waveform itself: the point
// at time t is (s(t), s(t − d), s(t − 2d)). A steady tone closes into an
// ellipse, a consonance into a knot that repeats, noise into a cloud. In the
// strict sense this is phase-space reconstruction (Takens, 1981); cymatics is
// the family name for sound that makes its form visible.
//
// What is ours and not the sound's: the split into bands, the delay (the first
// zero of each band's autocorrelation, where a tone is roundest), the smoothing
// of the overall size, and the colour. The path itself is never altered.

import * as THREE from 'three';
import { PALETTE_GLSL } from './shaders.js';

export const SOUND_DEFAULTS = Object.freeze({
  on: false, low: true, mid: true, high: true, mix: false,
  style: 'line', layout: 'nested',
  delay: 1, trail: 1, size: 1, spin: 0.3, light: 1,
});
/** [min, max] of every numeric setting. */
export const SOUND_RANGES = Object.freeze({
  delay: [0.2, 3], trail: [0.25, 1.6], size: [0.4, 2], spin: [0, 1.5], light: [0.2, 2],
});

/**
 * One entry per figure. `win` is the stretch of sound on screen, in seconds.
 * It is many frames long on purpose: a window one frame long would be replaced
 * whole on every frame, which is flicker. `a` is the light of one pass of the
 * line: a figure that crosses itself a hundred times needs less of it.
 */
export const LAYERS = Object.freeze([
  { id: 'low',  lo: 30,   hi: 200,   win: 0.42, n: 4096, fft: 32768, maxLag: 0.012,  r: 2.9,  hue: 0.42, a: 0.26 },
  { id: 'mid',  lo: 200,  hi: 2000,  win: 0.07, n: 6144, fft: 16384, maxLag: 0.003,  r: 1.7,  hue: 0.62, a: 0.075 },
  { id: 'high', lo: 2000, hi: 10000, win: 0.11, n: 4096, fft: 8192,  maxLag: 0.0005, r: 3.4,  hue: 0.88, a: 0.16, dots: true },
  { id: 'mix',  lo: 0,    hi: 0,     win: 0.14, n: 8192, fft: 16384, maxLag: 0.012,  r: 2.6,  hue: 0.75, a: 0.09 },
]);

/** A settings object from anything: a preset, a file, a hand-edited JSON. */
export function cleanSoundSettings(s) {
  const out = { ...SOUND_DEFAULTS };
  if (!s || typeof s !== 'object') return out;
  for (const k of ['on', 'low', 'mid', 'high', 'mix']) if (typeof s[k] === 'boolean') out[k] = s[k];
  if (s.style === 'dots') out.style = 'dots';
  if (s.layout === 'row') out.layout = 'row';
  for (const [k, [a, b]] of Object.entries(SOUND_RANGES)) {
    if (Number.isFinite(s[k])) out[k] = Math.min(b, Math.max(a, s[k]));
  }
  return out;
}

/**
 * Lag, in samples, where the autocorrelation first crosses zero. For a tone it
 * is a quarter of the period, and there the figure is round rather than flat.
 * 0 when there is nothing to measure.
 */
export function firstZeroLag(s, maxLag) {
  const n = s.length - maxLag;
  if (n < 8) return 0;
  let prev = 0;
  for (let i = 0; i < n; i++) prev += s[i] * s[i];
  if (!(prev > 1e-9)) return 0;
  for (let k = 1; k <= maxLag; k++) {
    let c = 0;
    for (let i = 0; i < n; i++) c += s[i] * s[i + k];
    if (c <= 0) return k - 1 + prev / (prev - c);
    prev = c;
  }
  return maxLag;
}

/** Cubic read between samples, clamped at the ends. */
function at(s, x) {
  const i = Math.floor(x), f = x - i, m = s.length - 1;
  const a = s[i < 1 ? 0 : i - 1], b = s[i < 0 ? 0 : i], c = s[i + 1 > m ? m : i + 1], d = s[i + 2 > m ? m : i + 2];
  return b + 0.5 * f * (c - a + f * (2 * a - 5 * b + 4 * c - d + f * (3 * (b - c) + d - a)));
}

const R2 = Math.SQRT1_2, R3 = 1 / Math.sqrt(3), R6 = 1 / Math.sqrt(6);

/**
 * Write the embedding of the last `win` samples of s. The axes are turned so
 * the diagonal, where s(t) = s(t − d), points up. A rotation, so the figure
 * keeps its form.
 */
export function embed(s, win, d, gain, out) {
  const n = out.length / 3, end = s.length - 1;
  win = Math.min(win, end - 2 * d - 2);
  for (let i = 0; i < n; i++) {
    const t = end - win * (1 - i / (n - 1));
    const x = at(s, t) * gain, y = at(s, t - d) * gain, z = at(s, t - 2 * d) * gain;
    out[i * 3]     = (x - z) * R2;
    out[i * 3 + 1] = (x + y + z) * R3;
    out[i * 3 + 2] = (x - 2 * y + z) * R6;
  }
  return out;
}

const VERT = `attribute float aAge; uniform float uPx; uniform float uBoost; varying float vAge;
void main(){ vAge=aAge; vec4 p=modelViewMatrix*vec4(position,1.); gl_Position=projectionMatrix*p;
gl_PointSize=clamp(uPx*(.5+uBoost*aAge)/max(-p.z,.1),1.,9.); }`;
const FRAG = `precision highp float;
uniform int uCM,uCMNext; uniform float uCMBlend,uHue,uAlpha,uDots; varying float vAge;
${PALETTE_GLSL}
void main(){
  float a=smoothstep(0.,.35,vAge)*(1.-smoothstep(.985,1.,vAge)*.5);
  if(uDots>.5){ float r=length(gl_PointCoord-.5); a*=smoothstep(.5,.15,r); }
  float t=clamp(uHue+(vAge-.5)*.22,.03,.97);
  vec3 c=mix(getColor(uCM,t),getColor(uCMNext,t),uCMBlend);
  // Dark palettes would vanish as a thin line: lift to a floor, keep the hue.
  float m=max(c.r,max(c.g,c.b)); c*=max(1.,.55/max(m,.05));
  gl_FragColor=vec4(c,a*uAlpha);
}`;

export class SoundShape {
  constructor(render, audio) {
    this.render = render;
    this.audio = audio;
    this.settings = { ...SOUND_DEFAULTS };
    this._taps = null;      // filters + analysers, alive only while the mode is on
    this._tapRoot = null;
    this._savedTrail = false;
  }

  get on() { return this.settings.on; }

  /** Merge settings; entering and leaving the mode happens here and only here. */
  set(patch) {
    const was = this.settings.on;
    this.settings = cleanSoundSettings({ ...this.settings, ...patch });
    if (this.settings.on !== was) this.settings.on ? this._enter() : this._leave();
    return this.settings;
  }

  _build() {
    const U = this.render.U;
    this.scene = new THREE.Scene();
    this.group = new THREE.Group();
    this.scene.add(this.group);
    this.layers = LAYERS.map(def => {
      const geo = new THREE.BufferGeometry();
      const pos = new THREE.BufferAttribute(new Float32Array(def.n * 3), 3);
      pos.setUsage(THREE.DynamicDrawUsage);
      const age = new Float32Array(def.n);
      for (let i = 0; i < def.n; i++) age[i] = i / (def.n - 1);
      geo.setAttribute('position', pos);
      geo.setAttribute('aAge', new THREE.BufferAttribute(age, 1));
      const mat = () => new THREE.ShaderMaterial({
        vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, depthTest: false,
        blending: THREE.AdditiveBlending,
        // The palette uniforms are the renderer's own objects, so AUTO COLOUR,
        // NIGHT and every crossfade reach this figure with nothing to sync.
        uniforms: { uCM: U.uCM, uCMNext: U.uCMNext, uCMBlend: U.uCMBlend, uHue: { value: def.hue },
                    uAlpha: { value: 0.3 }, uDots: { value: 0 }, uPx: { value: 30 }, uBoost: { value: 1 } },
      });
      const line = new THREE.Line(geo, mat()), dots = new THREE.Points(geo, mat());
      dots.material.uniforms.uDots.value = 1;
      const g = new THREE.Group();
      g.add(line, dots);
      line.frustumCulled = dots.frustumCulled = false;
      this.group.add(g);
      return { def, pos, line, dots, g, lag: 0, peak: 0, nextLag: 0, x: 0, scale: 1 };
    });
  }

  _enter() {
    if (!this.scene) this._build();
    const r = this.render;
    r.renderPass.scene = this.scene;
    // The sky and the grid come along, so STARS and G keep working.
    if (r.stars) this.scene.add(r.stars);
    if (r.grid) this.scene.add(r.grid);
  }

  _leave() {
    const r = this.render;
    r.renderPass.scene = r.scene;
    if (r.stars) r.scene.add(r.stars);
    if (r.grid) r.scene.add(r.grid);
    if (this._savedTrail && r.afterimagePass) r.afterimagePass.enabled = true;
    this._savedTrail = false;
    this._dropTaps();
  }

  _dropTaps() {
    if (!this._taps) return;
    for (const t of this._taps) {
      try { this._tapRoot.disconnect(t.head); } catch (_) {}
      for (const node of t.nodes) { try { node.disconnect(); } catch (_) {} }
    }
    this._taps = this._tapRoot = null;
  }

  /** Two cascaded second-order sections per edge: 24 dB per octave. */
  _ensureTaps() {
    const root = this.audio.analyser, ctx = this.audio.audioCtx;
    if (!root || !ctx || ctx.state === 'closed') return false;
    if (this._taps && this._tapRoot === root) return true;
    this._dropTaps();
    this._taps = LAYERS.map(def => {
      const nodes = [];
      const add = (type, f) => {
        for (const q of [0.5412, 1.3066]) {
          const b = ctx.createBiquadFilter();
          b.type = type; b.frequency.value = Math.min(f, ctx.sampleRate * 0.45);
          // Low/high-pass Q is in dB in Web Audio.
          b.Q.value = 20 * Math.log10(q);
          nodes.push(b);
        }
      };
      if (def.hi) { add('highpass', def.lo); add('lowpass', def.hi); }
      const an = ctx.createAnalyser();
      an.fftSize = def.fft;
      nodes.push(an);
      for (let i = 1; i < nodes.length; i++) nodes[i - 1].connect(nodes[i]);
      root.connect(nodes[0]);
      return { head: nodes[0], nodes, an, buf: new Float32Array(def.fft) };
    });
    this._tapRoot = root;
    return true;
  }

  _readLag(L, buf, sr, now) {
    if (now < L.nextLag) return;
    L.nextLag = now + 250;
    // Decimated so the lag search costs the same for a bass as for a cymbal.
    const maxLag = L.def.maxLag * sr;
    const dec = Math.max(1, Math.floor(maxLag / 40));
    const n = Math.min(1024, Math.floor(buf.length / dec));
    const s = new Float32Array(n);
    for (let i = 0; i < n; i++) s[i] = buf[buf.length - 1 - (n - 1 - i) * dec];
    const lag = firstZeroLag(s, Math.floor(maxLag / dec)) * dec;
    if (lag > 0) L.target = lag;
  }

  update(dt, now = performance.now()) {
    const r = this.render, S = this.settings;
    this.scene.background = r.scene.background;
    // Afterglow belongs to the PTS and WIRE styles behind this mode. Over a
    // figure that is all light it only builds up to white.
    if (r.afterimagePass?.enabled) { this._savedTrail = true; r.afterimagePass.enabled = false; }
    this._angle = ((this._angle ?? 0) + dt * S.spin) % (2 * Math.PI);
    this.group.rotation.y = S.layout === 'row' ? 0 : this._angle;

    const shown = this.layers.filter(L => S[L.def.id]);
    const live = this.audio.isPlaying && this._ensureTaps();
    const ease = 1 - Math.exp(-dt / 0.25);
    const px = r.renderer.getDrawingBufferSize(this._v2 ??= new THREE.Vector2()).y * 0.028;

    const cam = r.camera;
    const right = (this._right ??= new THREE.Vector3()).setFromMatrixColumn(cam.matrixWorld, 0);
    const view = 2 * cam.position.distanceTo(r.orbit.target) * Math.tan(cam.fov * Math.PI / 360) * cam.aspect;

    this.layers.forEach((L, i) => {
      L.g.visible = S[L.def.id];
      if (!L.g.visible) return;
      const row = S.layout === 'row', k = shown.indexOf(L), wide = view * 0.8 / Math.max(3, shown.length);
      const wantX = row ? (k - (shown.length - 1) / 2) * wide : 0;
      const wantR = (row ? wide * 0.42 : L.def.r * Math.min(1, cam.aspect)) * S.size;
      L.x += (wantX - L.x) * ease;
      L.scale += (wantR - L.scale) * ease;
      // In a row each figure turns on its own axis, so the row stays a row.
      // The row lies across the view, whichever way the camera has gone.
      L.g.position.copy(right).multiplyScalar(L.x);
      L.g.rotation.y = row ? this._angle : 0;
      L.g.scale.setScalar(L.scale);

      const dots = S.style === 'dots' || L.def.dots;
      L.line.visible = !dots;
      L.dots.visible = dots;
      const u = (dots ? L.dots : L.line).material.uniforms;
      u.uAlpha.value = L.def.a * (dots && !L.def.dots ? 3 : 1) * S.light * Math.min(1, cam.aspect);
      u.uPx.value = px * (L.def.dots ? 0.8 : 1);

      // Paused: the last figure stays and keeps turning.
      if (!live) return;
      const tap = this._taps[i], sr = this.audio.audioCtx.sampleRate;
      tap.an.getFloatTimeDomainData(tap.buf);
      this._readLag(L, tap.buf, sr, now);
      if (!L.target) return;
      // The delay glides: a jump would be a cut between two figures.
      L.lag = L.lag ? L.lag * Math.pow(L.target / L.lag, 1 - Math.exp(-dt / 0.4)) : L.target;

      const win = L.def.win * S.trail * sr;
      let peak = 0, sq = 0, cnt = 0;
      for (let j = Math.max(0, Math.floor(tap.buf.length - win)); j < tap.buf.length; j++) {
        const v = Math.abs(tap.buf[j]);
        if (v > peak) peak = v;
        sq += v * v; cnt++;
      }
      // Sized by the body of the sound. By the peak alone, one click would
      // shrink everything around it to a knot.
      peak = Math.max(0.6 * peak, 2.2 * Math.sqrt(sq / Math.max(1, cnt)));
      // Up in 80 ms, down over seconds: a loud hit is big, a quiet bar is
      // small, and a quiet track still fills the frame.
      L.peak += (peak - L.peak) * (1 - Math.exp(-dt / (peak > L.peak ? 0.08 : 4)));
      const gain = 0.8 / Math.max(L.peak, 0.004);
      const maxLag = (tap.buf.length - win) / 2 - 4;
      embed(tap.buf, win, Math.min(L.lag * S.delay, Math.max(1, maxLag)), gain, L.pos.array);
      L.pos.needsUpdate = true;
    });
  }
}
