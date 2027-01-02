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
// THE RULE OF THIS FILE: settings may change how the path is LIT, never where
// it GOES. What is ours and not the sound's: the split into bands, the delay
// (the first zero of each band's autocorrelation, where a tone is roundest),
// the overall size, and the second or so in which the thread leaves the body
// of the formula. Everything else is material, width and light.

import * as THREE from 'three';
import { PALETTE_GLSL, STUDIO_GLSL } from './shaders.js';
import { PlateView, NOTE_FFT } from './plate-view.js';
import { SOUND_CHOICES, SOUND_DEFAULTS, cleanSoundSettings } from './sound-settings.js';

/**
 * One entry per figure. `win` is the stretch of sound on screen, in seconds.
 * It is many frames long on purpose: a window one frame long would be replaced
 * whole on every frame, which is flicker. `w` is the tube's radius in world
 * units; the highs are beads, not a tube, because a cymbal has no line to follow.
 */
export const LAYERS = Object.freeze([
  { id: 'low',  lo: 30,   hi: 200,   win: 0.42, n: 4096, fft: 32768, maxLag: 0.012,  r: 2.9, hue: 0.42, w: 0.040 },
  { id: 'mid',  lo: 200,  hi: 2000,  win: 0.06, n: 6144, fft: 16384, maxLag: 0.003,  r: 1.7, hue: 0.62, w: 0.016 },
  { id: 'high', lo: 2000, hi: 10000, win: 0.11, n: 4096, fft: 8192,  maxLag: 0.0005, r: 3.4, hue: 0.88, w: 0.020, beads: true },
  { id: 'mix',  lo: 0,    hi: 0,     win: 0.14, n: 8192, fft: 16384, maxLag: 0.012,  r: 2.6, hue: 0.75, w: 0.016 },
]);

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

/** Length of a path and its rms distance from the axis origin. */
export function measurePath(p) {
  let len = 0, sq = 0;
  const n = p.length / 3;
  for (let i = 0; i < n; i++) {
    const j = i * 3;
    sq += p[j] * p[j] + p[j + 1] * p[j + 1] + p[j + 2] * p[j + 2];
    if (i) len += Math.hypot(p[j] - p[j - 3], p[j + 1] - p[j - 2], p[j + 2] - p[j - 1]);
  }
  return { len, rms: Math.sqrt(sq / n) };
}

/**
 * Wind a thread around a body: its vertices in rings, each ring by angle, every
 * other ring backwards so the thread never jumps across. This is where the
 * figure starts from when the formula hands over to the sound.
 *
 * @param {ArrayLike<number>} v xyz per vertex
 * @returns {?Float32Array} n points, null for a body with nothing to wind
 */
export function windThread(v, n) {
  const V = Math.floor(v.length / 3);
  if (V < 3) return null;
  let y0 = Infinity, y1 = -Infinity, rMax = 0;
  for (let i = 0; i < V; i++) {
    const y = v[i * 3 + 1], r = Math.hypot(v[i * 3], v[i * 3 + 2]);
    if (!Number.isFinite(y) || !Number.isFinite(r)) return null;
    if (y < y0) y0 = y; if (y > y1) y1 = y; if (r > rMax) rMax = r;
  }
  // A flat body is wound from the middle outwards, a tall one from the floor up.
  const flat = y1 - y0 < rMax * 0.7, span = flat ? rMax : y1 - y0;
  if (!(span > 1e-6)) return null;
  const rings = 28, order = new Float64Array(V);
  for (let i = 0; i < V; i++) {
    const h = flat ? Math.hypot(v[i * 3], v[i * 3 + 2]) : v[i * 3 + 1] - y0;
    const ring = Math.min(rings - 1, Math.floor(h / span * rings));
    const a = (Math.atan2(v[i * 3 + 2], v[i * 3]) / (2 * Math.PI) + 1) % 1;
    order[i] = (ring + Math.min(0.999999, ring & 1 ? 1 - a : a)) * 1e6 + i / V;
  }
  const idx = Uint32Array.from({ length: V }, (_, i) => i).sort((a, b) => order[a] - order[b]);
  const out = new Float32Array(n * 3);
  for (let k = 0; k < n; k++) {
    const t = k / (n - 1) * (V - 1), i = Math.floor(t), f = t - i;
    const a = idx[i] * 3, b = idx[Math.min(V - 1, i + 1)] * 3;
    for (let c = 0; c < 3; c++) out[k * 3 + c] = v[a + c] * (1 - f) + v[b + c] * f;
  }
  return out;
}

// ── The thread ──────────────────────────────────────────────────────────────
// WebGL draws lines one pixel wide, so the thread is a strip that always faces
// the eye: one instance per segment, reading four consecutive points from one
// buffer. The fragment program rounds it. A tube is the same strip with the
// normal of a cylinder across it, and a bead the same quad with the normal of a
// sphere: round to the light, at two triangles apiece.

const VERT = `
attribute vec3 iA, iB, iC, iD;
uniform float uN, uPx, uLinePx, uTubeW, uSeg, uTime;
uniform int uForm, uFx;   // uForm: 0 line, 1 tube, 2 dots, 3 beads
varying float vAge, vRad, vMove, vThin;
varying vec2 vUv;
varying vec3 vSide, vPos;
void main(){
  float t = position.x, side = position.y;
  float inst = float(gl_InstanceID);
  vAge = (inst + 1. + (uForm >= 2 ? 0. : t)) / (uN - 1.);
  vec3 L = (uForm >= 2 || t < .5) ? iB : iC;
  vRad = length(L);
  // How fast the sound moves here, 1 at the figure's own average.
  float len = length(iC - iB);
  float lenN = t < .5 ? .5 * (len + length(iB - iA)) : .5 * (len + length(iD - iC));
  vMove = lenN / max(uSeg, 1e-6);
  vec3 a = (modelViewMatrix * vec4(iA, 1.)).xyz, b = (modelViewMatrix * vec4(iB, 1.)).xyz;
  vec3 c = (modelViewMatrix * vec4(iC, 1.)).xyz, d = (modelViewMatrix * vec4(iD, 1.)).xyz;
  vec3 p = (uForm >= 2 || t < .5) ? b : c;
  float px = max(-p.z, .01) * uPx;      // one pixel, in world units, at this depth
  // Both ends taper: no blunt cut where the window of sound begins and ends.
  float ends = smoothstep(0., .1, vAge) * smoothstep(1., .985, vAge);
  float w;
  if (uForm == 1) w = uTubeW * ends;
  // A loud spark is a big bead.
  else if (uForm == 3) w = uTubeW * (.35 + 1.5 * smoothstep(.1, 1., vRad)) * smoothstep(0., .1, vAge);
  else if (uForm == 2) w = uLinePx * px * (1.3 + 1.1 * vAge);
  else {
    w = uLinePx * px;
    if (uFx == 2) w *= 5.;
    // A pen leaves more ink where it goes slowly.
    if (uFx == 3) w *= clamp(1.6 / (.25 + vMove), .5, 4.5);
  }
  // Never thinner than a pixel: it would shimmer. The light pays for it instead.
  float want = max(w, 1e-6);
  w = max(w, .75 * px);
  vThin = min(1., want / w);
  if (uForm == 1 && ends <= 0.) w = 0.;
  if (uForm >= 2) {
    vUv = vec2(t * 2. - 1., side);
    vSide = vec3(1., 0., 0.);
    p += vec3(vUv * w, 0.);
  } else {
    vec3 T = t < .5 ? c - a : d - b;
    vec3 S = cross(T, -p);
    float l = length(S);
    S = l > 1e-9 ? S / l : vec3(1., 0., 0.);
    vUv = vec2(0., side);
    vSide = S;
    p += S * side * w;
  }
  vPos = p;
  gl_Position = projectionMatrix * vec4(p, 1.);
}`;

const FRAG = `precision highp float;
uniform int uCM, uCMNext, uForm, uFx, uColour, uGlass;
uniform float uCMBlend, uHue, uAlpha, uTime, uMidZ, uSpan, uGlare;
uniform float uMetalness, uRoughness, uReflect, uFresnelP;
varying float vAge, vRad, vMove, vThin;
varying vec2 vUv;
varying vec3 vSide, vPos;
${PALETTE_GLSL}
${STUDIO_GLSL}
void main(){
  float r2 = dot(vUv, vUv);
  if (uForm >= 2 && r2 > 1.) discard;

  // ── Colour: which property of the sound the palette reads ──
  float t = uHue + (vAge - .5) * .22;
  if (uColour == 1) t = .12 + .85 * smoothstep(.05, 1.15, vRad) + (uHue - .6) * .25;
  if (uColour == 2) t = .5 + .22 * log2(clamp(vMove, .08, 8.)) + (uHue - .6) * .25;
  if (uFx == 6 && uForm == 0) t += .32 * sin(vAge * 14. - uTime * 1.1);
  t = clamp(t, .03, .97);
  vec3 col = mix(getColor(uCM, t), getColor(uCMNext, t), uCMBlend);
  // A dark palette would vanish on a thin line: lift to a floor, keep the hue.
  float m = max(col.r, max(col.g, col.b));
  col *= max(1., .55 / max(m, .05));

  float a = 1.;
  if (uForm == 1 || uForm == 3) {
    // ── Solid: the lighting of SURF, with an exact normal ──
    float s = clamp(uForm == 1 ? vUv.y * vUv.y : r2, 0., 1.);
    vec3 V = normalize(-vPos);
    vec3 N = uForm == 1 ? normalize(vSide * vUv.y + V * sqrt(1. - s))
                        : normalize(vec3(vUv, sqrt(1. - s)));
    mat3 toWorld = transpose(mat3(viewMatrix));
    vec3 Nw = toWorld * N, Vw = toWorld * V;
    vec3 Lw = normalize(vec3(sin(uTime * .35), .75, cos(uTime * .35)));
    float nv = clamp(dot(N, V), 0., 1.);
    float diff = dot(Nw, Lw) * .5 + .5;
    vec3 H = Lw + Vw;
    float spec = dot(H, H) > 1e-9 ? pow(max(dot(Nw, normalize(H)), 0.), 28.) * .6 : 0.;
    vec3 body = col * (.30 + diff * .85) + col * pow(1. - nv, 2.5) * .7 + vec3(spec) * uGlare;
    if (uReflect > 0.) {
      vec3 env = studioEnv(reflect(-Vw, Nw));
      env = mix(env, env * .4 + vec3(.04), uRoughness * .7);
      // A wire is a few pixels wide, so a finish has to read from contrast: dark
      // floor, lit ceiling, and lamps that stay white. A rough metal wears the
      // palette; a mirror mostly shows the room.
      float lum = dot(env, vec3(.33));
      vec3 tint = mix(vec3(1.), col * 1.25, uMetalness * smoothstep(0., .25, uRoughness) * .75 + uMetalness * .25);
      vec3 refl = env * tint * mix(.45, 1.9, smoothstep(.08, .5, lum)) * mix(.5, 1., smoothstep(0., .25, uRoughness))
                + vec3(max(lum - .6, 0.)) * .35;
      float fm = pow(1. - nv, uFresnelP);
      body = mix(body, refl, clamp(uReflect * (uMetalness * .85 + fm * .7 + .15), 0., 1.));
      body += vec3(pow(nv, mix(8., 180., 1. - uRoughness))) * (1. - uRoughness) * uReflect * .15 * uGlare;
    }
    if (uGlass == 1) { a = .22 + .78 * pow(1. - nv, 1.6); body *= 1.7; }
    // Edges darken, as they do where wire lies on wire: the turns stay apart.
    else body *= mix(.22, 1., smoothstep(0., .75, nv)) * (uReflect > 0. ? 1. : .7);
    // The far side of the figure falls into shade, or a tangle has no depth.
    float far = clamp((-vPos.z - uMidZ) / max(uSpan, .01), -1., 1.);
    col = body * (.8 - .42 * (far * .5 + .5)) * min(uAlpha, 2.);
    a *= vThin;
    if (!(dot(col, col) >= 0.)) col = vec3(0.);
    gl_FragColor = vec4(clamp(col, 0., 16.), a);
    return;
  }

  // ── Light: additive ──
  a = smoothstep(0., .3, vAge);
  if (uForm == 2) a *= smoothstep(1., .25, r2);
  else if (uFx == 2) { float s = abs(vUv.y); a *= 1.5 * smoothstep(.28, .08, s) + .22 * pow(1. - s, 2.); }
  else a *= smoothstep(1., .35, abs(vUv.y));
  // The quiet middle is crossed on every swing and the loud edge once. Light
  // that follows the loudness keeps the middle open instead of burning it out.
  a *= uForm == 2 ? .06 + 1.5 * smoothstep(.12, .95, vRad) : .3 + .95 * smoothstep(.05, .75, vRad);
  // A cathode ray: the beam lingers where the signal is slow, and burns brighter.
  if (uFx == 1 && uForm == 0) a *= clamp(1.25 / (.12 + vMove * vMove), .05, 5.);
  if (uFx == 4) a *= mix(1.5, .06, smoothstep(-.9, .9, (-vPos.z - uMidZ) / max(uSpan, .01)));
  // A light that runs along the recording, from what was to what is.
  if (uFx == 5) { float d = vAge - fract(uTime * .45) * 1.3 + .15; a *= .45 + 9. * exp(-d * d * 320.) + 2.2 * smoothstep(-.34, 0., d) * step(d, 0.); }
  a *= uAlpha * vThin;
  if (!(a >= 0. && a <= 64.)) a = 0.;
  gl_FragColor = vec4(col, a);
}`;

export class SoundShape {
  constructor(render, audio) {
    this.render = render;
    this.audio = audio;
    this.settings = { ...SOUND_DEFAULTS };
    this.active = false;    // the sound's scene is on screen; outlives `on` while leaving
    this.onChange = null;   // the panel's painter
    this._taps = null;      // filters + analysers, alive only while the mode is on
    this._tapRoot = null;
    this.plate = null;
    this.hand = false;      // TOUCH: the plate answers to a finger, not the camera
    this._noteTap = null;
    this._savedTrail = null;
    this._mix = 0;          // 0 the thread on the body, 1 the sound
    this._angle = 0;
    this._time = 0;
  }

  get on() { return this.settings.on; }

  /** Merge settings; entering and leaving the mode happens here and only here. */
  set(patch) {
    const was = this.settings.on, view = this.settings.view;
    this.settings = cleanSoundSettings({ ...this.settings, ...patch });
    if (this.settings.on !== was) this.settings.on ? this._enter() : this._beginLeave();
    else if (this.active && this.settings.view !== view) this._changeView();
    this.onChange?.();
    return this.settings;
  }

  _build() {
    const U = this.render.U;
    this.scene = new THREE.Scene();
    this.group = new THREE.Group();
    this.scene.add(this.group);
    this._quad = new THREE.BufferAttribute(new Float32Array([0, -1, 0, 1, -1, 0, 0, 1, 0, 1, 1, 0]), 3);
    this._shared = { uTime: { value: 0 }, uPx: { value: 0.001 }, uMidZ: { value: 8 } };
    this.layers = LAYERS.map(def => {
      const g = new THREE.Group();
      this.group.add(g);
      // Three voices per figure: the mono one, and left and right.
      const voices = [0, -1, 1].map(ch => {
        const buf = new THREE.InstancedInterleavedBuffer(new Float32Array(def.n * 3), 3, 1);
        buf.setUsage(THREE.DynamicDrawUsage);
        const geo = new THREE.InstancedBufferGeometry();
        geo.setAttribute('position', this._quad);
        geo.setIndex([0, 1, 2, 2, 1, 3]);
        // The same buffer read four times, one point further each time.
        ['iA', 'iB', 'iC', 'iD'].forEach((name, k) =>
          geo.setAttribute(name, new THREE.InterleavedBufferAttribute(buf, 3, k * 3)));
        geo.instanceCount = def.n - 3;
        const mat = new THREE.ShaderMaterial({
          vertexShader: VERT, fragmentShader: FRAG, side: THREE.DoubleSide, transparent: true,
          // The palette uniforms are the renderer's own objects, so AUTO COLOUR,
          // NIGHT and every crossfade reach this figure with nothing to sync.
          uniforms: {
            ...this._shared,
            uCM: U.uCM, uCMNext: U.uCMNext, uCMBlend: U.uCMBlend, uGlare: U.uGlare,
            uN: { value: def.n }, uSeg: { value: 0.01 }, uLinePx: { value: 1 }, uTubeW: { value: def.w },
            uSpan: { value: 3 }, uForm: { value: 0 }, uFx: { value: 0 }, uColour: { value: 0 }, uGlass: { value: 0 },
            uHue: { value: def.hue + ch * 0.13 }, uAlpha: { value: 0.3 },
            uMetalness: { value: 1 }, uRoughness: { value: 0.3 }, uReflect: { value: 0.85 }, uFresnelP: { value: 4 },
          },
        });
        const mesh = new THREE.Mesh(geo, mat);
        mesh.frustumCulled = false;
        mesh.visible = false;
        g.add(mesh);
        return { ch, buf, mesh, u: mat.uniforms, path: { len: 1, rms: 1 } };
      });
      return { def, g, voices, lag: 0, target: 0, peak: 0, nextLag: 0, x: 0, scale: 1, from: null, drawn: false };
    });
  }

  /** Made the first time it is wanted: its modes take a moment to compute. */
  _needPlate() {
    if (this.plate || this.settings.view !== 'plate') return;
    this.plate = new PlateView(this.render, this.render.isMobile);
    this.scene.add(this.plate.group);
  }

  /** From one view to the other: sand falls in, or the thread grows from a point. */
  _changeView() {
    this._mix = 0;
    this._needPlate();
    if (this.settings.view === 'plate') this.plate.arriveFrom(null);
    else for (const L of this.layers) L.from = null;
  }

  // ── Entering and leaving ──────────────────────────────────────────────────

  _enter() {
    if (!this.scene) this._build();
    if (this.active) return;             // back before the thread had wound up
    const r = this.render;
    this.active = true;
    this._mix = 0;
    for (const L of this.layers) { L.drawn = false; L.peak = 0; L.lag = 0; L.target = 0; L.nextLag = 0; }
    this._windOnBody();
    r.renderPass.scene = this.scene;
    // The sky and the grid come along, so STARS and G keep working.
    if (r.stars) this.scene.add(r.stars);
    if (r.grid) this.scene.add(r.grid);
  }

  _beginLeave() {
    if (!this.active) return;
    // Where the thread has to go back to may have changed since it left.
    this._windOnBody();
  }

  _finishLeave() {
    const r = this.render;
    this.active = false;
    r.renderPass.scene = r.scene;
    if (r.stars) r.scene.add(r.stars);
    if (r.grid) r.scene.add(r.grid);
    this._trail(false);
    this._dropTaps();
  }

  /** STOP MOTION holds the picture, so a switch under it has to be a cut. */
  snap() {
    if (!this.active) return;
    if (!this.on) { this._finishLeave(); return; }
    this._mix = 1;
    this.update(0);
  }

  /** The formula's body as one thread per figure, in world space. */
  _windOnBody() {
    for (const L of this.layers) L.from = null;
    const mesh = this.render.gpuMesh, pos = mesh?.geometry?.attributes?.position;
    this._needPlate();
    if (!pos || this.render.modelMeshes?.length) { this.plate?.arriveFrom(null); return; }
    mesh.updateWorldMatrix?.(true, false);
    const v = new Float32Array(pos.count * 3), p = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) p.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld).toArray(v, i * 3);
    if (this.settings.view === 'plate') this.plate.arriveFrom(v);
    else for (const L of this.layers) L.from = windThread(v, L.def.n);
  }

  /**
   * The afterglow pass has two owners: the PTS and WIRE styles of the formula,
   * and the Trails style here. This one borrows it and gives it back.
   */
  _trail(mine) {
    const r = this.render, pass = r.afterimagePass;
    if (this.active) {
      if (this._savedTrail === null) this._savedTrail = pass?.enabled ? pass.uniforms.damp.value : 0;
      if (mine) { if (!pass?.enabled) r.setAfterglow?.(true, 0.9); }
      else if (pass?.enabled) r.setAfterglow?.(false);
    } else {
      if (this._savedTrail > 0) r.setAfterglow?.(true, this._savedTrail);
      else if (this._savedTrail === 0 && pass?.enabled) r.setAfterglow?.(false);
      this._savedTrail = null;
    }
  }

  // ── The sound ─────────────────────────────────────────────────────────────

  _dropTaps() {
    if (!this._taps) return;
    for (const t of this._taps) {
      try { this._tapRoot.disconnect(t.head); } catch (_) {}
      for (const node of t.nodes) { try { node.disconnect(); } catch (_) {} }
    }
    if (this._noteTap) try { this._tapRoot.disconnect(this._noteTap); } catch (_) {}
    this._noteTap = null;
    this._taps = this._tapRoot = null;
  }

  /** What the view on screen listens through, and nothing for the other one: the
   * portrait's filters cost a phone's audio thread as much as all the rest.
   * Two cascaded second-order sections per edge: 24 dB per octave. */
  _ensureTaps() {
    const root = this.audio.analyser, ctx = this.audio.audioCtx;
    if (!root || !ctx || ctx.state === 'closed') return false;
    const plate = this.settings.view === 'plate';
    if (this._taps && this._tapRoot === root && !!this._noteTap === plate) return true;
    this._dropTaps();
    this._tapRoot = root;
    if (plate) {
      this._taps = [];
      this._noteTap = ctx.createAnalyser();
      this._noteTap.fftSize = NOTE_FFT;
      this._noteTap.smoothingTimeConstant = 0.5;
      root.connect(this._noteTap);
      return true;
    }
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
      else nodes.push(ctx.createGain());
      const scope = () => { const a = ctx.createAnalyser(); a.fftSize = def.fft; return a; };
      for (let i = 1; i < nodes.length; i++) nodes[i - 1].connect(nodes[i]);
      const last = nodes[nodes.length - 1], mono = scope(), left = scope(), right = scope();
      const split = ctx.createChannelSplitter(2);
      last.connect(mono);
      last.connect(split);
      split.connect(left, 0);
      split.connect(right, 1);
      nodes.push(mono, split, left, right);
      root.connect(nodes[0]);
      const buf = () => new Float32Array(def.fft);
      return { head: nodes[0], nodes, an: [mono, left, right], buf: [buf(), buf(), buf()] };
    });
    return true;
  }

  _readLag(L, buf, sr, now) {
    if (now < L.nextLag) return;
    L.nextLag = now + 250;
    // Decimated so the lag search costs the same for a bass as for a cymbal.
    const maxLag = L.def.maxLag * sr;
    const dec = Math.max(1, Math.floor(maxLag / 40));
    const n = Math.min(1024, Math.floor(buf.length / dec));
    const s = (this._dec ??= new Float32Array(1024)).subarray(0, n);
    for (let i = 0; i < n; i++) s[i] = buf[buf.length - 1 - (n - 1 - i) * dec];
    const lag = firstZeroLag(s, Math.floor(maxLag / dec)) * dec;
    if (lag > 0) L.target = lag;
  }

  /** Read the sound and write the figure. False while there is nothing yet. */
  _draw(L, tap, dt, now) {
    const S = this.settings, sr = this.audio.audioCtx.sampleRate;
    tap.an[0].getFloatTimeDomainData(tap.buf[0]);
    const mono = tap.buf[0];
    this._readLag(L, mono, sr, now);
    if (!L.target) return false;
    // The delay glides: a jump would be a cut between two figures.
    L.lag = L.lag ? L.lag * Math.pow(L.target / L.lag, 1 - Math.exp(-dt / 0.4)) : L.target;

    const win = L.def.win * S.trail * sr;
    let peak = 0, sq = 0, cnt = 0;
    for (let j = Math.max(0, Math.floor(mono.length - win)); j < mono.length; j++) {
      const v = Math.abs(mono[j]);
      if (v > peak) peak = v;
      sq += v * v; cnt++;
    }
    // Sized by the body of the sound. By the peak alone, one click would
    // shrink everything around it to a knot.
    peak = Math.max(0.6 * peak, 2.2 * Math.sqrt(sq / Math.max(1, cnt)));
    // Up in 80 ms, down over seconds: a loud hit is big, a quiet bar is
    // small, and a quiet track still fills the frame.
    L.peak += (peak - L.peak) * (1 - Math.exp(-dt / (peak > L.peak ? 0.08 : 4)));
    const gain = 0.95 / Math.max(L.peak, 0.004);
    const d = Math.min(L.lag * S.delay, Math.max(1, (mono.length - win) / 2 - 4));
    // Left and right share the delay and the gain, so what differs on screen is
    // what differs between the speakers.
    for (let k = 0; k < 3; k++) {
      if ((k > 0) !== S.stereo) continue;
      if (k) tap.an[k].getFloatTimeDomainData(tap.buf[k]);
      embed(tap.buf[k], win, d, gain, L.voices[k].buf.array);
    }
    return true;
  }

  /** Between the thread on the body and the sound. Old sound lets go first. */
  _blend(L, arr, m) {
    if (!L.from) { const k = m * m * (3 - 2 * m); for (let i = 0; i < arr.length; i++) arr[i] *= k; return; }
    L.g.updateWorldMatrix(true, false);
    const e = (this._inv ??= new THREE.Matrix4()).copy(L.g.matrixWorld).invert().elements;
    const n = arr.length / 3, f = L.from;
    for (let i = 0; i < n; i++) {
      let k = Math.min(1, Math.max(0, m * 1.6 - 0.6 * i / n));
      k = k * k * (3 - 2 * k);
      const j = i * 3, x = f[j], y = f[j + 1], z = f[j + 2];
      arr[j]     = (e[0] * x + e[4] * y + e[8] * z + e[12]) * (1 - k) + arr[j] * k;
      arr[j + 1] = (e[1] * x + e[5] * y + e[9] * z + e[13]) * (1 - k) + arr[j + 1] * k;
      arr[j + 2] = (e[2] * x + e[6] * y + e[10] * z + e[14]) * (1 - k) + arr[j + 2] * k;
    }
  }

  // ── The frame ─────────────────────────────────────────────────────────────

  update(dt, now = performance.now()) {
    const r = this.render, S = this.settings, cam = r.camera;
    this._time += dt;
    this.scene.background = r.scene.background;
    this._trail(S.style === 'line' && S.fx === 'trails');
    // Nobody can play a plate that turns away under the finger.
    if (!(S.view === 'plate' && this.hand)) this._angle = (this._angle + dt * S.spin) % (2 * Math.PI);
    const row = S.layout === 'row';
    this.group.rotation.y = row ? 0 : this._angle;

    const live = this.audio.isPlaying && this._ensureTaps();
    const ease = 1 - Math.exp(-dt / 0.25);
    const bufH = r.renderer.getDrawingBufferSize(this._v2 ??= new THREE.Vector2()).y;
    const tan = Math.tan(cam.fov * Math.PI / 360);
    const dist = Math.max(0.1, cam.position.distanceTo(r.orbit.target));
    const right = (this._right ??= new THREE.Vector3()).setFromMatrixColumn(cam.matrixWorld, 0);
    const view = 2 * dist * tan * cam.aspect;
    this._shared.uTime.value = this._time;
    this._shared.uPx.value = 2 * tan / Math.max(1, bufH);
    const dpr = r.renderer.getPixelRatio();
    const mat = r.constructor.SURFACE_MATERIALS?.[S.material];
    const bloom = r.bloomPass?.strength ?? 0.55;

    // Nothing plays yet: the thread waits on the body, and lets go at the first
    // sound. Leaving, it winds back.
    const plate = S.view === 'plate';
    const goal = this.on ? (plate || live || this.layers.some(L => L.drawn) ? 1 : 0) : 0;
    const step = dt / (goal ? 1.5 : 0.8);
    this._mix = goal > this._mix ? Math.min(goal, this._mix + step) : Math.max(goal, this._mix - step);
    if (!this.on && this._mix <= 0) { this._finishLeave(); return; }

    this.group.visible = !plate;
    if (this.plate) this.plate.group.visible = plate;
    if (plate) {
      let level = 0;
      if (live) {
        const b = (this._lvl ??= new Float32Array(2048));
        this._noteTap.getFloatTimeDomainData(b);
        for (const v of b) level += v * v;
        level = Math.sqrt(level / b.length);
      }
      this.plate.update(dt, { S, an: live ? this._noteTap : null, sampleRate: this.audio.audioCtx?.sampleRate, level,
        mix: this._mix, angle: this._angle, aspect: cam.aspect, px: this._shared.uPx.value, bloom, hand: this.hand });
      return;
    }

    const shown = this.layers.filter(L => S[L.def.id]);
    this.layers.forEach((L, i) => {
      L.g.visible = S[L.def.id];
      if (!L.g.visible) return;
      const k = shown.indexOf(L), wide = view * 0.8 / Math.max(3, shown.length);
      const wantX = row ? (k - (shown.length - 1) / 2) * wide : 0;
      const wantR = (row ? wide * 0.42 : L.def.r * Math.min(1, cam.aspect)) * S.size * (S[`${L.def.id}Level`] ?? 1);
      L.x += (wantX - L.x) * ease;
      L.scale += (wantR - L.scale) * (L.drawn ? ease : 1);
      // The row lies across the view, whichever way the camera has gone, and
      // each figure turns on its own axis.
      L.g.position.copy(right).multiplyScalar(L.x);
      L.g.rotation.y = row ? this._angle : 0;
      L.g.scale.setScalar(L.scale);

      // Paused, the last figure stays and keeps turning. During the change-over
      // it is drawn again from the last sound, or the blend would eat itself.
      const moving = this._mix < 1;
      const heard = live && this._draw(L, this._taps[i], dt, now);
      if (heard) L.drawn = true;
      for (const v of L.voices) {
        v.mesh.visible = (v.ch !== 0) === S.stereo;
        if (!v.mesh.visible) continue;
        const arr = v.buf.array;
        const held = v.kept;
        if (held && !heard) arr.set(held);
        if (moving) {
          if (!held) v.kept = Float32Array.from(arr);
          else if (heard) held.set(arr);
          this._blend(L, arr, this._mix);
        } else v.kept = null;
        if (heard || moving || held) {
          v.buf.needsUpdate = true;
          v.path = measurePath(arr);
        }
        this._light(L, v, { S, mat, dpr, bloom, dist, bufH, tan });
      }
    });
  }

  /** Material, width and brightness of one voice. */
  _light(L, v, { S, mat, dpr, bloom, dist, bufH, tan }) {
    const u = v.u, m = v.mesh.material, beads = !!L.def.beads;
    const form = S.style === 'tube' ? (beads ? 3 : 1) : (S.style === 'dots' || beads ? 2 : 0);
    const solid = form === 1 || form === 3;
    u.uForm.value = form;
    u.uFx.value = S.style === 'line' ? SOUND_CHOICES.fx.indexOf(S.fx) : 0;
    u.uColour.value = SOUND_CHOICES.colour.indexOf(S.colour);
    u.uLinePx.value = 0.95 * dpr * S.width;
    u.uTubeW.value = L.def.w * S.width * Math.min(1, L.scale / L.def.r + 0.25);
    u.uSeg.value = v.path.len / L.def.n;
    u.uSpan.value = Math.max(0.1, v.path.rms * L.scale * 1.3);
    // Depth is measured from the figure's own middle, wherever it stands.
    const c = (this._c ??= new THREE.Vector3()).setFromMatrixPosition(L.g.matrixWorld);
    this._shared.uMidZ.value = Math.max(0.1, -c.applyMatrix4(this.render.camera.matrixWorldInverse).z);
    if (solid && mat) {
      u.uMetalness.value = mat.metalness; u.uRoughness.value = mat.roughness;
      u.uReflect.value = mat.on ? mat.reflect : 0; u.uFresnelP.value = mat.fresnelP;
      u.uGlass.value = S.material === 'glass' ? 1 : 0;
      // Bloom starts at a low threshold, and a solid is lit all over.
      u.uAlpha.value = S.light / (0.4 + 1.1 * bloom);
    } else {
      // The exposure. A line that crosses itself a hundred times adds its light
      // up a hundred times, so each pass gets less as the ink covers more of
      // the figure: a knot and a single loop end up equally bright.
      const world = 2 * dist * tan / Math.max(1, bufH);
      const wpx = u.uLinePx.value * (u.uFx.value === 2 ? 3 : 1.3);
      const ink = form === 2 ? L.def.n * Math.PI * (1.8 * wpx / 1.3) ** 2 * 0.4
                             : v.path.len * L.scale / world * wpx;
      const area = Math.PI * (1.25 * Math.max(0.02, v.path.rms) * L.scale / world) ** 2;
      const cover = ink / Math.max(1, area);
      const open = 1.15 / Math.pow(1 + cover / 0.42, 1.1) / (0.6 + 0.7 * bloom);
      v.expo = v.expo ? v.expo + (open - v.expo) * 0.15 : open;
      // Dimmer while it is wound on a body: a cone's tip gathers the whole thread.
      u.uAlpha.value = v.expo * S.light * (S.stereo ? 0.6 : 1) * (0.3 + 0.7 * this._mix)
        // A voice that has gone quiet fades as it shrinks, instead of ending as a
        // bright dot with all its light in one place.
        * Math.min(1, (v.path.rms / 0.22) ** 2)
        // A voice's level is its size and its light: turned down, it steps back.
        * Math.min(1.5, S[`${L.def.id}Level`] ?? 1);
    }
    const blending = solid ? THREE.NormalBlending : THREE.AdditiveBlending;
    if (m.blending !== blending) { m.blending = blending; m.needsUpdate = true; }
    m.depthWrite = m.depthTest = solid;
  }
}
