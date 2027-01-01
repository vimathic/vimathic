/**
 * VIMATHIC — Mathematical Music Visualizer
 * Copyright (c) 2026 S. Melentyev
 * Licensed under the MIT License — see LICENSE.txt
 * https://github.com/vimathic/vimathic
 */

// plate-view.js — CYMATICS, the Chladni plate on screen.
//
// chladni.js knows the physics; this file shows a sheet of metal and the grains
// on it. It never draws a nodal line, and nothing here knows where one is.

import * as THREE from 'three';
import { PALETTE_GLSL, STUDIO_GLSL } from './shaders.js';
import { Sand, SIDE, readPlate, strongestNotes, noteName } from './chladni.js';
import { PlateMind } from './plate-mind.js';

const GRAINS = 24000, GRAINS_MOBILE = 9000;
/** Half a side of the sheet on screen, in world units, at Size 1. */
const REACH = 3.0;
const SEG = 72;
export const NOTE_FFT = 8192;
/** As many fingertips as a hand has to spare. */
const FINGERS = 4;

const PALETTE_U = 'uniform int uCM, uCMNext; uniform float uCMBlend, uGlare;\n';

// The slow wave is a texture, one texel per sample of chladni.js, read the way
// readPlate reads it. The sheet and every grain on it bend on the GPU.
const WAVE_GLSL = `uniform highp sampler2D uWave; uniform float uBend;
float wave(vec2 p){
  vec2 f = clamp((p + 1.) * .5 * ${(SIDE - 1).toFixed(1)}, 0., ${(SIDE - 1).toFixed(1)} - 1e-4); ivec2 i = ivec2(f); vec2 w = f - vec2(i);
  return mix(mix(texelFetch(uWave, i, 0).r, texelFetch(uWave, i + ivec2(1, 0), 0).r, w.x),
    mix(texelFetch(uWave, i + ivec2(0, 1), 0).r, texelFetch(uWave, i + ivec2(1, 1), 0).r, w.x), w.y);
}
`;
const GRAIN_VERT = `precision highp float;
attribute float aKick; attribute vec3 aFrom;
uniform float uPx, uSize, uHop, uMix, uTone, uLight; uniform vec4 uFlow; varying vec3 vC;
${PALETTE_U}${PALETTE_GLSL}
${WAVE_GLSL}
void main(){
  float n = float(gl_VertexID);
  vec3 p = vec3(position.x, 0., position.y) * ${REACH.toFixed(1)};
  p.y = .012 + (uBend != 0. ? wave(position.xy) * uBend : 0.);
  // Each grain hops in its own time, as high as it is kicked.
  if (aKick > .01) { float h = sin(uHop + mod(n * 2.399, 3.14159265)); p.y += .13 * min(aKick, 1.6) * h * h; }
  if (uMix < 1.) {
    float k = clamp(uMix * 1.5 - .5 * fract(n * .618034), 0., 1.);
    vec3 f = aFrom;
    // From a hand it falls; off a body it flows. uFlow: that body is not on the
    // plate's turntable, cos and sin of the turn and the plate's size undo it.
    if (uFlow.w > .5) { k = k * k * (3. - 2. * k); f = vec3(f.x * uFlow.x + f.z * uFlow.y, f.y, f.z * uFlow.x - f.x * uFlow.y) / uFlow.z; }
    else k *= k;
    p = mix(f, p, k);
  }
  vec4 e = modelViewMatrix * vec4(p, 1.); gl_Position = projectionMatrix * e;
  gl_PointSize = clamp(uSize / max(-e.z, .01) / uPx, 1.3, 40.);
  // A grain has one colour, so it is worked out once, here.
  // The palette reads the note: low at one end, high at the other. A grain in
  // the air is a shade further along than one at rest.
  float t = clamp(uTone + .16 * min(aKick, 1.), .05, .97);
  vec3 c = mix(getColor(uCM, t), getColor(uCMNext, t), uCMBlend);
  // Where a palette is nearly black, sand borrows its bright end: no light, no sand.
  vec3 hi = mix(getColor(uCM, .92), getColor(uCMNext, .92), uCMBlend);
  float m = max(c.r, max(c.g, c.b)); c = mix(hi, c, smoothstep(.03, .22, m));
  m = max(c.r, max(c.g, c.b)); c *= max(1., .6 / max(m, .02));
  // Flying grains are dimmer: the eye should find where the sand has settled.
  vC = c * uLight * mix(1., .2, smoothstep(.02, .5, aKick));
}`;
const GRAIN_FRAG = `precision highp float;
varying vec3 vC;
void main(){
  vec2 q = gl_PointCoord * 2. - 1.; float r2 = dot(q, q);
  if (r2 > 1.) discard;
  float lit = .55 + .6 * max(0., dot(vec3(q.x, -q.y, sqrt(1. - r2)), normalize(vec3(.35, .8, .5))));
  gl_FragColor = vec4(vC * lit, 1.);
}`;
const SHEET_VERT = `precision highp float;
varying vec3 vPos, vN, vC; varying vec2 vUv; uniform float uTone;
${PALETTE_U}${PALETTE_GLSL}
${WAVE_GLSL}
void main(){
  vUv = uv; vec3 q = position, n = vec3(0., 1., 0.);
  if (uBend != 0.) {
    vec2 c = q.xz / ${REACH.toFixed(1)}, a = max(c - ${(2 / SEG).toFixed(8)}, -1.), b = min(c + ${(2 / SEG).toFixed(8)}, 1.), d = (b - a) * ${REACH.toFixed(1)};
    q.y = wave(c) * uBend;
    n = normalize(vec3(-(wave(vec2(b.x, c.y)) - wave(vec2(a.x, c.y))) * uBend / d.x, 1., -(wave(vec2(c.x, b.y)) - wave(vec2(c.x, a.y))) * uBend / d.y));
  }
  vec4 p = modelViewMatrix * vec4(q, 1.); vPos = p.xyz; vN = normalMatrix * n; gl_Position = projectionMatrix * p;
  vC = mix(getColor(uCM, uTone), getColor(uCMNext, uTone), uCMBlend);   // one for the whole sheet
}`;
const SHEET_FRAG = `precision highp float;
${PALETTE_U}uniform float uLight; varying vec3 vPos, vN, vC; varying vec2 vUv;
${STUDIO_GLSL}
void main(){
  vec3 V = normalize(-vPos), N = normalize(vN);
  // From below the metal is glass: a camera that goes under the plate, as the
  // startup one does for half of every minute, would see no sand at all.
  float under = smoothstep(.02, -.12, dot(N, V));
  if (dot(N, V) < 0.) N = -N;
  // Brushed: the grain of the metal spreads the reflection along one axis.
  float brush = fract(sin(floor(vUv.y * 900.) * 78.233) * 43758.5453) - .5;
  N = normalize(N + vec3(0., 0., brush * .05));
  mat3 w = transpose(mat3(viewMatrix));
  vec3 env = studioEnv(reflect(w * -V, w * N));
  vec3 c = vC;
  float rim = pow(1. - clamp(dot(N, V), 0., 1.), 3.);
  vec2 e = min(vUv, 1. - vUv); float edge = 1. - smoothstep(0., .006, min(e.x, e.y));
  vec3 col = env * vec3(.075, .08, .095) + c * (.012 + .05 * rim) + edge * (c * .4 + .05);
  gl_FragColor = vec4(col * uLight, mix(.82, .14, under));
}`;

export class PlateView {
  constructor(render, isMobile) {
    const U = render.U;
    this.plate = new PlateMind();
    const n = isMobile ? GRAINS_MOBILE : GRAINS;
    this.sand = new Sand(n);
    this.group = new THREE.Group();
    this._wave = new THREE.DataTexture(new Float32Array(SIDE * SIDE), SIDE, SIDE, THREE.RedFormat, THREE.FloatType);
    this._wave.needsUpdate = true;
    this._bendU = { value: 0 };
    const common = () => ({ uCM: U.uCM, uCMNext: U.uCMNext, uCMBlend: U.uCMBlend, uGlare: U.uGlare,
      uTone: { value: 0.6 }, uLight: { value: 1 }, uWave: { value: this._wave }, uBend: this._bendU });

    // A grain goes to the GPU as chladni.js keeps it: where it lies and its kick.
    this._pos = new THREE.BufferAttribute(this.sand.xy, 2).setUsage(THREE.DynamicDrawUsage);
    this._kick = new THREE.BufferAttribute(this.sand.kick, 1).setUsage(THREE.DynamicDrawUsage);
    this._from = new THREE.BufferAttribute(new Float32Array(n * 3), 3);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', this._pos); g.setAttribute('aKick', this._kick); g.setAttribute('aFrom', this._from);
    this.grains = new THREE.Points(g, new THREE.ShaderMaterial({ vertexShader: GRAIN_VERT, fragmentShader: GRAIN_FRAG,
      uniforms: { ...common(), uPx: { value: 0.001 }, uSize: { value: 0.03 }, uHop: { value: 0 }, uMix: { value: 1 },
        uFlow: { value: new THREE.Vector4(1, 0, 1, 0) } } }));
    this.grains.frustumCulled = false;
    // Two numbers a grain, so the library cannot measure the heap for itself.
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 2 * REACH);

    const s = new THREE.PlaneGeometry(2 * REACH, 2 * REACH, SEG, SEG);
    s.rotateX(-Math.PI / 2);
    this.sheet = new THREE.Mesh(s, new THREE.ShaderMaterial({ vertexShader: SHEET_VERT, fragmentShader: SHEET_FRAG,
      uniforms: common(), side: THREE.DoubleSide, transparent: true }));
    this.sheet.frustumCulled = false;
    // The shaker's rod, where the plate is held.
    this.rod = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.07, 1.1, 20), new THREE.MeshBasicMaterial({ color: 0x0c0d14 }));
    this.rod.position.y = -0.56;
    // Where the hand can take hold: a ring on the shaker, a ring per fingertip.
    const ring = (r, w, color) => {
      const m = new THREE.Mesh(new THREE.RingGeometry(r - w, r, 40).rotateX(-Math.PI / 2),
        new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0, side: THREE.DoubleSide, depthTest: false }));
      m.renderOrder = 2; m.visible = false;
      return m;
    };
    this.grip = ring(0.17, 0.03, 0xc8d4e8);
    this.tips = Array.from({ length: FINGERS }, () => ring(0.2, 0.025, 0xffffff));
    this.group.add(this.sheet, this.rod, this.grains, this.grip, ...this.tips);

    this.at = { x: 0, y: 0 };   // the shaker, on its way to where it was put
    this.fingers = [];          // { x, y, hold, up }
    this._pour = 1;

    this.notes = [];      // { f, a }: what shakes the plate now, each with its own fade
    this.label = '';
    this._tone = 0.6; this._level = 0; this._peak = 0; this._t = 0; this._bend = 0;
    this._db = new Float32Array(NOTE_FFT / 2);
  }

  /** Where the grains come from: the formula's body, or a hand above the plate. */
  arriveFrom(points) {
    const n = this.sand.kick.length, f = this._from.array;
    for (let i = 0; i < n; i++) {
      const j = i * 3;
      if (points) { const k = ((Math.random() * points.length / 3) | 0) * 3; f[j] = points[k]; f[j + 1] = points[k + 1]; f[j + 2] = points[k + 2]; }
      else { f[j] = this.sand.xy[i * 2] * REACH * 0.7; f[j + 1] = 3.5 + Math.random() * 3; f[j + 2] = this.sand.xy[i * 2 + 1] * REACH * 0.7; }
    }
    this._from.needsUpdate = true;
    this._fromBody = !!points;
  }

  /** Fresh sand: swept off and sprinkled again, evenly. */
  pour() {
    this.sand.scatter();
    this.arriveFrom(null);
    this._pour = 0;
  }

  /** The point of the plate under a point of the screen, or null beside it. */
  pick(ndc, camera) {
    this.group.updateWorldMatrix(true, false);
    const inv = (this._inv ??= new THREE.Matrix4()).copy(this.group.matrixWorld).invert();
    const a = (this._a ??= new THREE.Vector3()).setFromMatrixPosition(camera.matrixWorld).applyMatrix4(inv);
    const b = (this._b ??= new THREE.Vector3()).set(ndc.x, ndc.y, 0.5).unproject(camera).applyMatrix4(inv).sub(a);
    const t = -a.y / b.y;
    if (!(t > 0) || !Number.isFinite(t)) return null;
    const x = (a.x + b.x * t) / REACH, y = (a.z + b.z * t) / REACH;
    return Math.abs(x) <= 1 && Math.abs(y) <= 1 ? { x, y } : null;
  }

  /** A fingertip comes down; the caller moves it and sets `up`. */
  press({ x, y }) {
    if (this.fingers.length >= FINGERS) return null;
    const f = { x, y, hold: 0, up: false };
    this.fingers.push(f);
    return f;
  }

  /** The shaker and the fingertips, this frame. */
  _hands(dt, S, hand) {
    // Off the centre the plate needs modes it has not worked out yet, and the
    // shaker waits for them where it is.
    const away = S.driveX || S.driveY;
    this._grow = !!(away || hand || this.fingers.length) && !this.plate.full;
    if (this.plate.full || !away) {
      const k = 1 - Math.exp(-dt / 0.08);
      for (const [c, want] of [['x', S.driveX], ['y', S.driveY]]) {
        this.at[c] += (want - this.at[c]) * k;
        if (Math.abs(want - this.at[c]) < 1e-3) this.at[c] = want;
      }
    }
    for (const f of this.fingers) {
      const want = !f.up && this.plate.full ? 1 : 0;
      f.hold += (want - f.hold) * (1 - Math.exp(-dt / 0.05));
    }
    this.fingers = this.fingers.filter(f => !f.up || f.hold > 0.02);
  }

  /** Rings where the hand is, riding on the plate. */
  _showHands(dt, hand, bend) {
    const put = (m, x, y, a) => {
      m.visible = a > 0.01; m.material.opacity = a;
      m.position.set(x * REACH, 0.03 + (bend ? readPlate(this.plate.wave, x, y) * bend : 0), y * REACH);
    };
    this._grip = (this._grip ?? 0) + ((hand ? 0.85 : 0) - (this._grip ?? 0)) * (1 - Math.exp(-dt / 0.15));
    put(this.grip, this.at.x, this.at.y, this._grip);
    this.tips.forEach((m, i) => { const f = this.fingers[i]; f ? put(m, f.x, f.y, 0.9 * f.hold) : (m.visible = false); });
    this.rod.position.x = this.at.x * REACH; this.rod.position.z = this.at.y * REACH;
  }

  /** Which notes, and how hard. Notes fade in and out; the sand does the rest. */
  _listen(an, S, sampleRate, dt) {
    an.getFloatFrequencyData(this._db);
    const [lo, hi] = this.plate.range(S.plate);
    const weight = f => {
      if (f < lo || f > hi) return -Infinity;
      const band = f < 200 ? 'low' : f < 2000 ? 'mid' : 'high';
      if (!S[band]) return -Infinity;
      // A note that is sounding keeps its place against a slightly louder one:
      // sand needs about half a second to find the figure.
      const held = this.notes.some(n => n.on && Math.abs(Math.log2(n.f / f)) < 0.04);
      return 20 * Math.log10(S[`${band}Level`]) + (held ? 7 : 0);
    };
    const found = strongestNotes(this._db, sampleRate / NOTE_FFT, S.notes, weight);
    for (const n of this.notes) n.on = false;
    for (const { f, s } of found) {
      const a = Math.pow(10, (s - found[0].s) / 40);   // half the decibels: quiet notes still count
      const same = this.notes.find(n => !n.on && Math.abs(Math.log2(n.f / f)) < 0.04);
      if (same) { same.f += (f - same.f) * Math.min(1, dt * 8); same.want = a; same.on = true; }
      else this.notes.push({ f, a: 0, want: a, on: true });
    }
    for (const n of this.notes) {
      const want = n.on ? n.want : 0;
      n.a += (want - n.a) * (1 - Math.exp(-dt / (want > n.a ? 0.10 : 0.22)));
    }
    this.notes = this.notes.filter(n => n.on || n.a > 0.02);
    return found.length ? found[0] : null;
  }

  /**
   * @param {object} o  settings, the note analyser or null while nothing plays,
   *   the level of the sound now, and `mix`: 0 the sand is elsewhere, 1 it is here
   */
  update(dt, { S, an, sampleRate, level, mix, angle, aspect, px, bloom, hand }) {
    this._t += dt;
    const size = S.size * Math.min(1, aspect * 1.05);
    this.group.rotation.y = angle;
    this.group.scale.setScalar(size);
    this._hands(dt, S, hand);
    if (an) {
      const top = this._listen(an, S, sampleRate, dt);
      this._peak += (level - this._peak) * (1 - Math.exp(-dt / (level > this._peak ? 0.1 : 5)));
      const want = top ? Math.min(1.25, level / Math.max(this._peak, 0.003)) : 0;
      this._level += (want - this._level) * (1 - Math.exp(-dt / 0.09));
      if (top) {
        const tone = 0.3 + 0.62 * Math.min(1, Math.max(0, Math.log2(top.f / 80) / 6));
        this._tone += (tone - this._tone) * (1 - Math.exp(-dt / 0.35));
      }
      this.label = this.notes.filter(n => n.on).map(n => noteName(n.f)).join(' · ');
    } else { this._level *= Math.exp(-dt / 0.12); }

    const ringing = this.plate.ask(this._level > 0.02 ? this.notes : [], S.plate, this.at, this.fingers, this._grow);
    const drive = ringing ? this._level * S.shake : 0;
    const count = Math.round(this.sand.kick.length * S.sand);
    // Sand in the air is not on the plate yet.
    this._pour = Math.min(1, this._pour + dt / 0.8);
    const landed = Math.min(mix, this._pour);
    this.sand.step(this.plate.amp, landed >= 1 ? drive : 0, dt, count);

    // The wave in slow motion: the true shape of the strongest note, at an
    // amplitude the eye can see. The real one is thinner than a hair.
    const swing = S.wave * 0.16 * REACH * Math.min(1, drive) * Math.sin(this._t * 2 * Math.PI * 0.7);
    this._bend += (swing - this._bend) * Math.min(1, dt * 20);
    const bend = Math.abs(this._bend) > 1e-4 ? this._bend : 0;
    this._bendU.value = bend;
    if (bend && this._shown !== this.plate.turn) {
      this._shown = this.plate.turn;
      this._wave.image.data.set(this.plate.wave); this._wave.needsUpdate = true;
    }
    this._pos.needsUpdate = this._kick.needsUpdate = true;
    this.grains.geometry.setDrawRange(0, count);
    this._showHands(dt, hand, bend);

    for (const m of [this.grains, this.sheet]) { m.material.uniforms.uTone.value = this._tone; }
    const u = this.grains.material.uniforms;
    u.uLight.value = 1.3 * S.light / (0.5 + 1.1 * bloom);
    u.uHop.value = (this._t * 19) % Math.PI; u.uMix.value = landed;
    u.uFlow.value.set(Math.cos(-angle), Math.sin(-angle), size, this._fromBody ? 1 : 0);
    u.uPx.value = px; u.uSize.value = 0.021 * S.width * size;
    this.sheet.material.uniforms.uLight.value = Math.min(1, mix * 1.3) * Math.min(1.5, S.light);
    this.sheet.visible = this.rod.visible = mix > 0.02;
  }
}
