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
import { Plate, Sand, readPlate, strongestNotes, noteName } from './chladni.js';

const GRAINS = 24000, GRAINS_MOBILE = 9000;
/** Half a side of the sheet on screen, in world units, at Size 1. */
const REACH = 3.0;
const SEG = 72;
export const NOTE_FFT = 8192;
/** As many fingertips as a hand has to spare. */
const FINGERS = 4;

const PALETTE_U = 'uniform int uCM, uCMNext; uniform float uCMBlend, uGlare;\n';

const GRAIN_VERT = `attribute float aKick; uniform float uPx, uSize; varying float vKick;
void main(){ vKick = aKick; vec4 p = modelViewMatrix * vec4(position, 1.); gl_Position = projectionMatrix * p;
gl_PointSize = clamp(uSize / max(-p.z, .01) / uPx, 1.3, 40.); }`;
const GRAIN_FRAG = `precision highp float;
${PALETTE_U}uniform float uTone, uLight; varying float vKick;
${PALETTE_GLSL}
void main(){
  vec2 q = gl_PointCoord * 2. - 1.; float r2 = dot(q, q);
  if (r2 > 1.) discard;
  // The palette reads the note: low at one end, high at the other. A grain in
  // the air is a shade further along than one at rest.
  float t = clamp(uTone + .16 * min(vKick, 1.), .05, .97);
  vec3 c = mix(getColor(uCM, t), getColor(uCMNext, t), uCMBlend);
  // Where a palette is nearly black, sand borrows its bright end: no light, no sand.
  vec3 hi = mix(getColor(uCM, .92), getColor(uCMNext, .92), uCMBlend);
  float m = max(c.r, max(c.g, c.b)); c = mix(hi, c, smoothstep(.03, .22, m));
  m = max(c.r, max(c.g, c.b)); c *= max(1., .6 / max(m, .02));
  float lit = .55 + .6 * max(0., dot(vec3(q.x, -q.y, sqrt(1. - r2)), normalize(vec3(.35, .8, .5))));
  // Flying grains are dimmer: the eye should find where the sand has settled.
  gl_FragColor = vec4(c * lit * uLight * mix(1., .2, smoothstep(.02, .5, vKick)), 1.);
}`;
const SHEET_VERT = `varying vec3 vPos, vN; varying vec2 vUv; attribute vec3 aN;
void main(){ vUv = uv; vec4 p = modelViewMatrix * vec4(position, 1.); vPos = p.xyz; vN = normalMatrix * aN; gl_Position = projectionMatrix * p; }`;
const SHEET_FRAG = `precision highp float;
${PALETTE_U}uniform float uTone, uLight; varying vec3 vPos, vN; varying vec2 vUv;
${PALETTE_GLSL}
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
  vec3 c = mix(getColor(uCM, uTone), getColor(uCMNext, uTone), uCMBlend);
  float rim = pow(1. - clamp(dot(N, V), 0., 1.), 3.);
  vec2 e = min(vUv, 1. - vUv); float edge = 1. - smoothstep(0., .006, min(e.x, e.y));
  vec3 col = env * vec3(.075, .08, .095) + c * (.012 + .05 * rim) + edge * (c * .4 + .05);
  gl_FragColor = vec4(col * uLight, mix(.82, .14, under));
}`;

export class PlateView {
  constructor(render, isMobile) {
    const U = render.U;
    this.plate = new Plate();
    const n = isMobile ? GRAINS_MOBILE : GRAINS;
    this.sand = new Sand(n);
    this.group = new THREE.Group();
    const common = () => ({ uCM: U.uCM, uCMNext: U.uCMNext, uCMBlend: U.uCMBlend, uGlare: U.uGlare,
      uTone: { value: 0.6 }, uLight: { value: 1 } });

    this._pos = new THREE.BufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this._kick = new THREE.BufferAttribute(this.sand.kick, 1).setUsage(THREE.DynamicDrawUsage);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', this._pos); g.setAttribute('aKick', this._kick);
    this.grains = new THREE.Points(g, new THREE.ShaderMaterial({ vertexShader: GRAIN_VERT, fragmentShader: GRAIN_FRAG,
      uniforms: { ...common(), uPx: { value: 0.001 }, uSize: { value: 0.03 } } }));
    this.grains.frustumCulled = false;

    const s = new THREE.PlaneGeometry(2 * REACH, 2 * REACH, SEG, SEG);
    s.rotateX(-Math.PI / 2);
    this._sheetPos = s.attributes.position.setUsage(THREE.DynamicDrawUsage);
    this._sheetN = new THREE.BufferAttribute(new Float32Array(this._sheetPos.count * 3), 3).setUsage(THREE.DynamicDrawUsage);
    s.setAttribute('aN', this._sheetN);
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
    this._from = null;
  }

  /** Where the grains come from: the formula's body, or a hand above the plate. */
  arriveFrom(points) {
    const n = this.sand.kick.length, f = (this._from ??= new Float32Array(n * 3));
    for (let i = 0; i < n; i++) {
      const j = i * 3;
      if (points) { const k = ((Math.random() * points.length / 3) | 0) * 3; f[j] = points[k]; f[j + 1] = points[k + 1]; f[j + 2] = points[k + 2]; }
      else { f[j] = this.sand.xy[i * 2] * REACH * 0.7; f[j + 1] = 3.5 + Math.random() * 3; f[j + 2] = this.sand.xy[i * 2 + 1] * REACH * 0.7; }
    }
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
    // Off the centre the plate needs modes it has not worked out yet: one family
    // a frame, and the shaker waits for them where it is.
    const away = S.driveX || S.driveY;
    if ((away || hand || this.fingers.length) && !this.plate.full) this.plate.grow();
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

    const ringing = this._level > 0.02 && this.plate.respond(this.notes, S.plate, this.at, this.fingers);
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
    this._place(count, drive, bend, landed, size);
    this._shapeSheet(bend);
    this._showHands(dt, hand, bend);

    for (const m of [this.grains, this.sheet]) { m.material.uniforms.uTone.value = this._tone; }
    const u = this.grains.material.uniforms;
    u.uLight.value = 1.3 * S.light / (0.5 + 1.1 * bloom);
    u.uPx.value = px; u.uSize.value = 0.021 * S.width * size;
    this.sheet.material.uniforms.uLight.value = Math.min(1, mix * 1.3) * Math.min(1.5, S.light);
    this.sheet.visible = this.rod.visible = mix > 0.02;
  }

  _place(count, drive, bend, mix, size) {
    const { xy, kick } = this.sand, p = this._pos.array, wave = this.plate.wave, t = this._t * 19;
    for (let i = 0; i < count; i++) {
      const x = xy[i * 2], z = xy[i * 2 + 1], j = i * 3;
      p[j] = x * REACH; p[j + 2] = z * REACH;
      let y = 0.012;
      if (bend) y += readPlate(wave, x, z) * bend;
      // Each grain hops in its own time, as high as it is kicked.
      if (kick[i] > 0.01) { const h = Math.sin(t + i * 2.399); y += 0.13 * Math.min(kick[i], 1.6) * h * h; }
      p[j + 1] = y;
    }
    if (mix < 1 && this._from) {
      const f = this._from, c = Math.cos(-this.group.rotation.y), s = Math.sin(-this.group.rotation.y);
      for (let i = 0; i < count; i++) {
        let k = Math.min(1, Math.max(0, mix * 1.5 - 0.5 * ((i * 0.618034) % 1)));
        // From a hand it falls; off a body it flows.
        k = this._fromBody ? k * k * (3 - 2 * k) : k * k;
        const j = i * 3;
        let x = f[j], y = f[j + 1], z = f[j + 2];
        if (this._fromBody) { const a = x * c + z * s, b = -x * s + z * c; x = a / size; z = b / size; y /= size; }
        p[j] = x + (p[j] - x) * k; p[j + 1] = y + (p[j + 1] - y) * k; p[j + 2] = z + (p[j + 2] - z) * k;
      }
    }
    this._pos.needsUpdate = this._kick.needsUpdate = true;
    this.grains.geometry.setDrawRange(0, count);
  }

  _shapeSheet(bend) {
    const p = this._sheetPos.array, n = this._sheetN.array, w = this.plate.wave, m = SEG + 1, h = 2 * REACH / SEG;
    if (!bend && this._flat) return;
    this._flat = !bend;
    for (let i = 0; i < m * m; i++) p[i * 3 + 1] = bend ? readPlate(w, p[i * 3] / REACH, p[i * 3 + 2] / REACH) * bend : 0;
    for (let r = 0; r < m; r++) for (let c = 0; c < m; c++) {
      const i = r * m + c, y = k => p[k * 3 + 1];
      const dx = (y(c < SEG ? i + 1 : i) - y(c ? i - 1 : i)) / (h * (c && c < SEG ? 2 : 1));
      const dz = (y(r < SEG ? i + m : i) - y(r ? i - m : i)) / (h * (r && r < SEG ? 2 : 1));
      const l = 1 / Math.hypot(dx, 1, dz);
      n[i * 3] = -dx * l; n[i * 3 + 1] = l; n[i * 3 + 2] = -dz * l;
    }
    this._sheetPos.needsUpdate = this._sheetN.needsUpdate = true;
  }
}
