/**
 * VIMATHIC — Mathematical Music Visualizer
 * Copyright (c) 2026 S. Melentyev
 * Licensed under the MIT License — see LICENSE.txt
 * https://github.com/vimathic/vimathic
 */

// kaleidoscope.js — DEFORM: KALEIDOSCOPE. One formula between mirrors.
//
// The mirrors stand along the body's axis and cut it into equal wedges; every
// second wedge is the reflection of the one beside it. All of them show the same
// wedge of the formula, so any formula at all comes out as a rosette. Like the
// scraps of glass in the tube, the formula turns slowly behind the mirrors, and
// the rosette keeps changing even where the formula itself stands still.
//
// The rosette starts at the top, runs over the edge and down the walls to the
// middle of the body, and the lower half mirrors the upper one. Distance along
// that way is what the formula takes for its radius, so on a cube and a cylinder
// nothing is stretched.
//
// The push goes along the surface, as rounded by sideDirections(), and so stays
// whole across a mirror: both sides of it have the same height. The shader modes
// do the same in the vertex program (shaders.js, uSides 2); the two are held
// together by tests/kaleidoscope.test.js.

import { sidePush } from './six-sides.js';

/** How far from its own centre the rosette reaches on the formula: no further than
 *  the corners of the square SURFACE draws on a plane, or some formulas run away. */
const REACH = 3.2;
/** How far that centre lies from the formula's own, always square to the first mirror.
 *  Many formulas are round, and a round thing in the middle of the tube gives rings
 *  and no rosette; nor may the turning carry the two into line. */
const OFF = 1.75;
/** Turns of the formula behind the mirrors, radians per second of its clock. */
export const TURN = 0.08;
/** 1 would be a mirror with a crease along it, which a mesh draws as teeth. */
export const SOFT = 0.985;
/** The same for the seam around the middle, in world units. */
const WAIST = 0.2;

const soft = y => Math.sqrt(y * y + WAIST * WAIST);

/** The body's measures: [middle, half height, scale], all that a vertex needs. */
export function mirrorFrame(base) {
  let lo = Infinity, hi = -Infinity;
  for (let i = 1; i < base.length; i += 3) { if (base[i] < lo) lo = base[i]; if (base[i] > hi) hi = base[i]; }
  const mid = (lo + hi) / 2, half = soft((hi - lo) / 2);
  let far = 0;
  for (let i = 0; i < base.length; i += 3) far = Math.max(far, Math.hypot(base[i], base[i + 2]) + half - soft(base[i + 1] - mid));
  return [mid, half, far > REACH ? REACH / far : 1];
}

/** Where on the formula a point of the body reads. */
export function mirrorPoint(x, y, z, [mid, half, scale], mirrors, turn, out = [0, 0]) {
  const r = Math.sqrt(x * x + z * z);
  const a = Math.acos(SOFT * Math.cos(mirrors * (r > 1e-6 ? Math.atan2(z, x) : 0))) / mirrors;
  const m = Math.max(0, r + half - soft(y - mid)) * scale;
  const u = m * Math.cos(a), v = OFF + m * Math.sin(a), c = Math.cos(turn), s = Math.sin(turn);
  out[0] = c * u - s * v; out[1] = s * u + c * v;
  return out;
}

/** Three numbers per vertex, as generateSidesField() gives. */
export function generateMirrorField(fn, params = {}, base, dirs, thin, cap, frame, mirrors = 6, time = 0) {
  const { amp = 1, freq = 1, comp = 0.5 } = params, P = { amp, freq, comp };
  const n = base.length / 3, out = new Float32Array(n * 3), q = [0, 0], turn = TURN * time;
  for (let i = 0; i < n; i++) {
    mirrorPoint(base[i * 3], base[i * 3 + 1], base[i * 3 + 2], frame, mirrors, turn, q);
    let s = 0;
    try { s = fn(q[0], q[1], time, P); } catch (_) {}
    if (!isFinite(s)) continue;
    s = sidePush(s, cap);
    for (let c = 0; c < 3; c++) out[i * 3 + c] = (thin[c] ? Math.abs(dirs[i * 3 + c]) : dirs[i * 3 + c]) * s;
  }
  return out;
}

/** The same places with the formula at rest, for the band map. */
export function mirrorChart(base, frame, mirrors) {
  const n = base.length / 3, ax = new Float32Array(n), az = new Float32Array(n), q = [0, 0];
  for (let i = 0; i < n; i++) { mirrorPoint(base[i * 3], base[i * 3 + 1], base[i * 3 + 2], frame, mirrors, 0, q); ax[i] = q[0]; az[i] = q[1]; }
  return { ax, az };
}
