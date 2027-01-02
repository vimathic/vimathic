/**
 * VIMATHIC — Mathematical Music Visualizer
 * Copyright (c) 2026 S. Melentyev
 * Licensed under the MIT License — see LICENSE.txt
 * https://github.com/vimathic/vimathic
 */

// six-sides.js — DEFORM: 6 SIDES. One formula, read from six directions.
//
// SURFACE reads a formula as f(x, z): a slide projected on the body from above.
// Every point of a wall that stands in one column gets one value, so a cube has
// a relief on its lid and stripes down its sides. Here the same slide is shown
// from above, from below and from the four sides, each side takes the one it
// faces, and is pushed straight out of the body: along X, Y or Z. Where a wall
// turns from one side to the next the two are mixed, so the body stays whole.
//
// The top is SURFACE's own picture. The slides are turned so that they meet: the
// strip top, front, bottom, back is one continuous field for any formula, and so
// are the seams of both ends with the front; the rest meet through the mixing.
//
// The shader modes do the same in the vertex program (shaders.js, uSides). The
// laws below are written twice, here and there, and tests/six-sides.test.js
// holds the two together.

/** Facing less than this (a cosine) toward a side, a point takes nothing from it. */
export const SIDE_EDGE = 0.3;

/** How wide, in world units, a hard edge is rounded before the sides are shared
 *  out. Without it a cube's two walls meet within one triangle. */
const EDGE_WIDTH = 0.22;

/** Below this extent an axis has one side and not two: a plate's faces go
 *  together, as they do in SURFACE, or the thin body would turn inside out. */
export const THIN_SIDE = 1.0;

/**
 * Which way each vertex faces, for sharing it out between the sides: the normals,
 * one per POINT, with hard edges rounded. The length is how much the vertex may
 * move: 1 almost everywhere, and next to nothing where the faces at a point look
 * in opposite directions (the seam of a Möbius strip), which holds it together.
 *
 * @param {Float32Array} base     positions, undisplaced
 * @param {Float32Array} normals
 * @param {Int32Array}   rep      vertex → the first vertex at the same point
 * @param {?ArrayLike<number>} index
 */
export function sideDirections(base, normals, rep, index = null) {
  const n = base.length / 3, m = index ? index.length : n;
  // Points, not vertices: a cube's edge is two vertices at one place.
  const id = new Int32Array(n); let g = 0;
  for (let i = 0; i < n; i++) id[i] = rep[i] === i ? g++ : id[rep[i]];
  let X = new Float32Array(g), Y = new Float32Array(g), Z = new Float32Array(g);
  const count = new Float32Array(g);
  for (let i = 0; i < n; i++) { const p = id[i]; X[p] += normals[i * 3] || 0; Y[p] += normals[i * 3 + 1] || 0; Z[p] += normals[i * 3 + 2] || 0; count[p]++; }
  let hard = false;
  for (let p = 0; p < g; p++) {
    X[p] /= count[p]; Y[p] /= count[p]; Z[p] /= count[p];
    // The mean of unit normals is shorter than one exactly where they disagree.
    if (X[p] * X[p] + Y[p] * Y[p] + Z[p] * Z[p] < 0.95) hard = true;
  }
  const unit = () => {
    for (let p = 0; p < g; p++) {
      const l = Math.sqrt(X[p] * X[p] + Y[p] * Y[p] + Z[p] * Z[p]), k = l > 1e-6 ? 1 / Math.max(l, 0.35) : 0;
      X[p] *= k; Y[p] *= k; Z[p] *= k;
    }
  };
  unit();

  if (hard) {
    // The rounding is a number of steps along the mesh, so it follows how fine it
    // is: a body of a dozen corners is not rounded at all.
    let len = 0, k = 0;
    for (let i = 0, step = 3 * Math.max(1, Math.floor(m / 6000)); i + 2 < m; i += step) {
      const a = (index ? index[i] : i) * 3, b = (index ? index[i + 1] : i + 1) * 3;
      len += Math.hypot(base[a] - base[b], base[a + 1] - base[b + 1], base[a + 2] - base[b + 2]); k++;
    }
    const rounds = len > 0 ? Math.min(16, Math.round(1.5 * (EDGE_WIDTH * k / len) ** 2)) : 0;
    const tri = new Int32Array(m - m % 3), w = new Float32Array(g).fill(1);
    let t = 0;
    if (rounds) for (let i = 0; i + 2 < m; i += 3) {
      const a = id[index ? index[i] : i], b = id[index ? index[i + 1] : i + 1], c = id[index ? index[i + 2] : i + 2];
      if (a === b || b === c || c === a) continue;
      tri[t++] = a; tri[t++] = b; tri[t++] = c; w[a] += 2; w[b] += 2; w[c] += 2;
    }
    for (let p = 0; p < g; p++) w[p] = 1 / w[p];
    let U = new Float32Array(g), V = new Float32Array(g), W = new Float32Array(g);
    for (let r = 0; r < rounds; r++) {
      U.set(X); V.set(Y); W.set(Z);
      for (let i = 0; i < t; i += 3) {
        const a = tri[i], b = tri[i + 1], c = tri[i + 2];
        const x = X[a] + X[b] + X[c], y = Y[a] + Y[b] + Y[c], z = Z[a] + Z[b] + Z[c];
        U[a] += x - X[a]; U[b] += x - X[b]; U[c] += x - X[c];
        V[a] += y - Y[a]; V[b] += y - Y[b]; V[c] += y - Y[c];
        W[a] += z - Z[a]; W[b] += z - Z[b]; W[c] += z - Z[c];
      }
      for (let p = 0; p < g; p++) { U[p] *= w[p]; V[p] *= w[p]; W[p] *= w[p]; }
      [X, U] = [U, X]; [Y, V] = [V, Y]; [Z, W] = [W, Z];
      unit();
    }
  }
  const out = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const p = id[i];
    // Never quite zero: zero is what a body without directions reads as.
    if (X[p] * X[p] + Y[p] * Y[p] + Z[p] * Z[p] < 1e-6) { out[i * 3 + 1] = 1e-3; continue; }
    out[i * 3] = X[p]; out[i * 3 + 1] = Y[p]; out[i * 3 + 2] = Z[p];
  }
  return out;
}

/** [x, y, z]: 1 where the body is a plate along that axis. */
export function thinAxes(base) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < base.length; i++) { const c = i % 3; if (base[i] < lo[c]) lo[c] = base[i]; if (base[i] > hi[c]) hi[c] = base[i]; }
  return lo.map((v, c) => (hi[c] - v < THIN_SIDE ? 1 : 0));
}

/** The share of one side, before the three are made to add up to one. */
const share = c => { const a = Math.abs(c) - SIDE_EDGE; return a > 0 ? a * a : 0; };

/** Outward a side goes as far as the formula says; inward no further than `cap`,
 *  where it would come out of the other side of the body. Not for a thin axis:
 *  there both faces go the same way, and a plate would lose half the wave. */
export const sidePush = (h, cap) => (h < 0 && cap < 1e6 ? -cap * Math.tanh(-h / cap) : h);

/**
 * @param {Function} fn        f(u, v, time, params) → number, a catalogue formula
 * @param {Float32Array} base
 * @param {Float32Array} dirs  sideDirections()
 * @param {number[]} thin      thinAxes()
 * @param {number} cap         how deep a side may go in
 * @returns {Float32Array}     the push, three numbers per vertex
 */
export function generateSidesField(fn, params = {}, base, dirs, thin = [0, 0, 0], cap = Infinity, time = 0) {
  const { amp = 1, freq = 1, comp = 0.5 } = params, P = { amp, freq, comp };
  const n = base.length / 3, out = new Float32Array(n * 3);
  const at = (u, v, flat) => { let s = 0; try { s = fn(u, v, time, P); } catch (_) {} return !isFinite(s) ? 0 : flat ? s : sidePush(s, cap); };
  for (let i = 0; i < n; i++) {
    const x = base[i * 3], y = base[i * 3 + 1], z = base[i * 3 + 2];
    let nx = dirs[i * 3], ny = dirs[i * 3 + 1], nz = dirs[i * 3 + 2];
    const l = Math.sqrt(nx * nx + ny * ny + nz * nz);
    if (l < 1e-4) continue;
    nx /= l; ny /= l; nz /= l;
    const a = share(nx), b = share(ny), c = share(nz), q = Math.min(1, l) / (a + b + c);
    const sx = nx < 0 && !thin[0] ? -1 : 1, sy = ny < 0 && !thin[1] ? -1 : 1, sz = nz < 0 && !thin[2] ? -1 : 1;
    if (a) out[i * 3]     = sx * a * q * at(z * sx, y, thin[0]);
    if (b) out[i * 3 + 1] = sy * b * q * at(x, z * sy, thin[1]);
    if (c) out[i * 3 + 2] = sz * c * q * at(x, y * sz, thin[2]);
  }
  return out;
}

/** Where on the formula each vertex reads, for the band map: a place for each of the
 *  three axes and its share. A vertex between two sides belongs to both. */
export function sideChart(base, dirs, thin = [0, 0, 0]) {
  const n = base.length / 3, reads = [0, 1, 2].map(() => ({ ax: new Float32Array(n), az: new Float32Array(n), w: new Float32Array(n) }));
  for (let i = 0; i < n; i++) {
    const x = base[i * 3], y = base[i * 3 + 1], z = base[i * 3 + 2];
    const nx = dirs[i * 3], ny = dirs[i * 3 + 1], nz = dirs[i * 3 + 2], l = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
    const a = share(nx / l), b = share(ny / l), c = share(nz / l), q = 1 / (a + b + c || 1), [X, Y, Z] = reads;
    X.ax[i] = nx < 0 && !thin[0] ? -z : z; X.az[i] = y; X.w[i] = a * q;
    Y.ax[i] = x; Y.az[i] = ny < 0 && !thin[1] ? -z : z; Y.w[i] = b * q;
    Z.ax[i] = x; Z.az[i] = nz < 0 && !thin[2] ? -y : y; Z.w[i] = c * q;
  }
  return { reads };
}
