/**
 * VIMATHIC — Mathematical Music Visualizer
 * Copyright (c) 2026 S. Melentyev
 * Licensed under the MIT License — see LICENSE.txt
 * https://github.com/vimathic/vimathic
 */

// chladni.js — the physics of a Chladni plate. No drawing here, and no picture:
// the nodal lines are nowhere in this file, they come out of it.
//
// The plate is a thin square of aluminium, free at its edges and shaken at one
// point: the centre, as on a lecture bench, or wherever the shaker is moved to.
// A fingertip can hold other points still, which is how Chladni chose between
// the figures of one plate. Kirchhoff's plate equation has no formula for
// that plate's modes (Ritz needed a numerical method for it in 1909), so they
// are computed the way he did: minimise the bending energy over polynomials.
// tests/chladni.test.js holds them to the published frequencies (Leissa, 1973).

/** Aluminium, 1 mm, 30 cm a side. Poisson's ratio as in Leissa's tables. */
export const PLATE = Object.freeze({ side: 0.30, thickness: 0.001, E: 69e9, rho: 2700, nu: 0.3 });

/** √(D/ρh), m²/s: how fast bending travels, all the material there is. */
const BEND = PLATE.thickness * Math.sqrt(PLATE.E / (12 * PLATE.rho * (1 - PLATE.nu ** 2)));

/** Legendre polynomials of each parity per axis, to degree 35: 15 half-waves and more. */
const DEG = 18;
/** Modes above this are where the polynomials start to run out. */
export const OMEGA_MAX = 2600;

/** P, P′, P″ of degrees 0…max at x, by the three-term recurrences. */
function legendre(x, max) {
  const p = [1, x], d = [0, 1], s = [0, 0];
  for (let n = 1; n < max; n++) {
    p[n + 1] = ((2 * n + 1) * x * p[n] - n * p[n - 1]) / (n + 1);
    d[n + 1] = d[n - 1] + (2 * n + 1) * p[n];
    s[n + 1] = s[n - 1] + (2 * n + 1) * d[n];
  }
  return { p, d, s };
}

/** Gauss–Legendre nodes and weights on [−1, 1]. */
function gauss(n) {
  const out = [];
  for (let i = 0; i < n; i++) {
    let x = Math.cos(Math.PI * (i + 0.75) / (n + 0.5)), dp = 1;
    for (let k = 0; k < 50; k++) {
      const { p, d } = legendre(x, n);
      dp = d[n];
      const dx = p[n] / dp;
      x -= dx;
      if (Math.abs(dx) < 1e-15) break;
    }
    out.push([x, 2 / ((1 - x * x) * dp * dp)]);
  }
  return out;
}

/**
 * Eigenvalues and vectors of a symmetric matrix (flat, n×n; overwritten):
 * Householder's tridiagonal form, then QL with implicit shifts (EISPACK's tred2
 * and tql2). Eigenvectors are the columns of `vectors`.
 */
function eigenSymmetric(V, n) {
  const d = new Float64Array(n), e = new Float64Array(n);
  for (let j = 0; j < n; j++) d[j] = V[(n - 1) * n + j];
  for (let i = n - 1; i > 0; i--) {
    let scale = 0, h = 0;
    for (let k = 0; k < i; k++) scale += Math.abs(d[k]);
    if (scale === 0) {
      e[i] = d[i - 1];
      for (let j = 0; j < i; j++) { d[j] = V[(i - 1) * n + j]; V[i * n + j] = 0; V[j * n + i] = 0; }
    } else {
      for (let k = 0; k < i; k++) { d[k] /= scale; h += d[k] * d[k]; }
      let f = d[i - 1], g = f > 0 ? -Math.sqrt(h) : Math.sqrt(h);
      e[i] = scale * g; h -= f * g; d[i - 1] = f - g;
      for (let j = 0; j < i; j++) e[j] = 0;
      for (let j = 0; j < i; j++) {
        f = d[j]; V[j * n + i] = f; g = e[j] + V[j * n + j] * f;
        for (let k = j + 1; k < i; k++) { g += V[k * n + j] * d[k]; e[k] += V[k * n + j] * f; }
        e[j] = g;
      }
      f = 0;
      for (let j = 0; j < i; j++) { e[j] /= h; f += e[j] * d[j]; }
      const hh = f / (h + h);
      for (let j = 0; j < i; j++) e[j] -= hh * d[j];
      for (let j = 0; j < i; j++) {
        f = d[j]; g = e[j];
        for (let k = j; k < i; k++) V[k * n + j] -= f * e[k] + g * d[k];
        d[j] = V[(i - 1) * n + j]; V[i * n + j] = 0;
      }
    }
    d[i] = h;
  }
  for (let i = 0; i < n - 1; i++) {
    V[(n - 1) * n + i] = V[i * n + i]; V[i * n + i] = 1;
    const h = d[i + 1];
    if (h !== 0) {
      for (let k = 0; k <= i; k++) d[k] = V[k * n + i + 1] / h;
      for (let j = 0; j <= i; j++) {
        let g = 0;
        for (let k = 0; k <= i; k++) g += V[k * n + i + 1] * V[k * n + j];
        for (let k = 0; k <= i; k++) V[k * n + j] -= g * d[k];
      }
    }
    for (let k = 0; k <= i; k++) V[k * n + i + 1] = 0;
  }
  for (let j = 0; j < n; j++) { d[j] = V[(n - 1) * n + j]; V[(n - 1) * n + j] = 0; }
  V[n * n - 1] = 1;
  for (let i = 1; i < n; i++) e[i - 1] = e[i];
  e[n - 1] = 0;
  let f = 0, big = 0;
  for (let l = 0; l < n; l++) {
    big = Math.max(big, Math.abs(d[l]) + Math.abs(e[l]));
    let m = l;
    while (m < n - 1 && Math.abs(e[m]) > 2.3e-16 * big) m++;
    for (let iter = 0; m > l && iter < 60; iter++) {
      let g = d[l], p = (d[l + 1] - g) / (2 * e[l]), r = Math.hypot(p, 1);
      if (p < 0) r = -r;
      d[l] = e[l] / (p + r); d[l + 1] = e[l] * (p + r);
      const dl1 = d[l + 1], h = g - d[l];
      for (let i = l + 2; i < n; i++) d[i] -= h;
      f += h; p = d[m];
      let c = 1, c2 = 1, c3 = 1, s = 0, s2 = 0;
      const el1 = e[l + 1];
      for (let i = m - 1; i >= l; i--) {
        c3 = c2; c2 = c; s2 = s;
        g = c * e[i]; const q = c * p;
        r = Math.hypot(p, e[i]); e[i + 1] = s * r; s = e[i] / r; c = p / r;
        p = c * d[i] - s * g; d[i + 1] = q + s * (c * g + s * d[i]);
        for (let k = 0; k < n; k++) { const a = k * n + i, t = V[a + 1]; V[a + 1] = s * V[a] + c * t; V[a] = c * V[a] - s * t; }
      }
      p = -s * s2 * c3 * el1 * e[l] / dl1;
      e[l] = s * p; d[l] = c * p;
      if (Math.abs(e[l]) <= 2.3e-16 * big) break;
    }
    d[l] += f; e[l] = 0;
  }
  return { values: d, vectors: V };
}

/**
 * The families of modes, by symmetry: odd or even in x and in y, and, where both
 * are alike, unchanged or reversed when x and y change places. The first is all
 * that a shaker at the centre can excite; the rest have a node there. The modes
 * of OE stand for twice as many: turn the plate a quarter and there they are again.
 */
export const FAMILIES = Object.freeze([
  { id: 'centre', ox: 0, oy: 0, swap: 1 },
  { id: 'EE−', ox: 0, oy: 0, swap: -1 },
  { id: 'OO+', ox: 1, oy: 1, swap: 1 },
  { id: 'OO−', ox: 1, oy: 1, swap: -1 },
  { id: 'OE', ox: 1, oy: 0, swap: 0 },
]);

const MAXDEG = 2 * DEG - 1;
const scaled = (i, o) => Math.sqrt((4 * i + 2 * o + 1) / 2);   // P of degree 2i+o, to unit norm
const tables = {};
/** ∫P″P″, ∫P″P, ∫P′P′ over one parity; ∫PP is the identity. */
function integrals(o) {
  if (tables[o]) return tables[o];
  const N = DEG, mk = () => Array.from({ length: N }, () => new Float64Array(N)), B = mk(), C = mk(), D = mk();
  for (const [x, w] of gauss(MAXDEG + 2)) {
    const { p, d, s } = legendre(x, MAXDEG);
    for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
      const k = w * scaled(i, o) * scaled(j, o), a = 2 * i + o, b = 2 * j + o;
      B[i][j] += k * s[a] * s[b]; C[i][j] += k * s[a] * p[b]; D[i][j] += k * d[a] * d[b];
    }
  }
  return (tables[o] = { B, C, D });
}

/**
 * The modes of one family.
 *
 * @returns {{omega: number[], coef: Float64Array[]}} omega is the usual
 *   dimensionless ω·a²·√(ρh/D), 0 where the plate moves without bending; coef
 *   the DEG×DEG weights of the polynomials, x by y.
 */
export function plateModes(nu = PLATE.nu, { ox, oy, swap } = FAMILIES[0]) {
  const N = DEG, X = integrals(ox), Y = integrals(oy), pairs = [];
  for (let i = 0; i < N; i++) for (let j = swap ? i + (swap < 0) : 0; j < N; j++) pairs.push([i, j]);
  const n = pairs.length, K = new Float64Array(n * n);
  // Bending energy between two products of polynomials.
  const e = (i, j, k, l) => (j === l ? X.B[i][k] : 0) + (i === k ? Y.B[j][l] : 0)
    + nu * (X.C[i][k] * Y.C[l][j] + X.C[k][i] * Y.C[j][l]) + 2 * (1 - nu) * X.D[i][k] * Y.D[j][l];
  const norm = ([i, j]) => (swap && i !== j ? Math.SQRT1_2 : swap ? 0.5 : 1);
  for (let r = 0; r < n; r++) for (let c = r; c < n; c++) {
    const [i, j] = pairs[r], [k, l] = pairs[c];
    const v = swap ? e(i, j, k, l) + e(j, i, l, k) + swap * (e(j, i, k, l) + e(i, j, l, k)) : e(i, j, k, l);
    K[r * n + c] = K[c * n + r] = norm(pairs[r]) * norm(pairs[c]) * v;
  }
  const { values, vectors } = eigenSymmetric(K, n);
  const order = [...values.keys()].sort((a, b) => values[a] - values[b]);
  const omega = [], coef = [];
  for (const m of order) {
    // The polynomials live on a plate two units wide: a² is 4.
    const o = 4 * Math.sqrt(Math.max(0, values[m]));
    if (o > OMEGA_MAX) break;
    const c = new Float64Array(N * N);
    pairs.forEach(([i, j], q) => {
      const v = vectors[q * n + m] * norm(pairs[q]);
      c[i * N + j] += v;
      if (swap) c[j * N + i] += swap * v;
    });
    omega.push(o < 0.1 ? 0 : o);
    coef.push(c);
  }
  return { omega, coef };
}

// ── What a note does to the plate ───────────────────────────────────────────

/** Damping, as a share of each mode's stiffness. A bare sheet rings longer. */
const LOSS = 0.02;
/** Samples along half a side of a mode: the rest of it is mirror images. */
const HALF = 65;
/** Samples along the whole side of what the plate does. */
export const SIDE = 2 * HALF - 1;
/** No closer than this, half-sides, can a fingertip come to the shaker. */
export const REACH_MIN = 0.1;

/** Solve A·x = b for a few complex unknowns; A by rows, [re, im] pairs. */
function solveComplex(A, b) {
  const n = b.length;
  for (let p = 0; p < n; p++) {
    let best = p;
    for (let r = p + 1; r < n; r++) if (Math.hypot(...A[r][p]) > Math.hypot(...A[best][p])) best = r;
    [A[p], A[best]] = [A[best], A[p]]; [b[p], b[best]] = [b[best], b[p]];
    const [u, v] = A[p][p], m = u * u + v * v || 1e-300;
    for (let r = 0; r < n; r++) {
      if (r === p) continue;
      const [s, t] = A[r][p], fr = (s * u + t * v) / m, fi = (t * u - s * v) / m;
      for (let c = p; c < n; c++) { const [x, y] = A[p][c]; A[r][c] = [A[r][c][0] - fr * x + fi * y, A[r][c][1] - fr * y - fi * x]; }
      b[r] = [b[r][0] - fr * b[p][0] + fi * b[p][1], b[r][1] - fr * b[p][1] - fi * b[p][0]];
    }
  }
  return b.map(([x, y], p) => { const [u, v] = A[p][p], m = u * u + v * v || 1e-300; return [(x * u + y * v) / m, (y * u - x * v) / m]; });
}

export class Plate {
  constructor(nu = PLATE.nu) {
    this.nu = nu;
    /** { omega, o2, c, ox, oy, turned }: ω, ω² and the weights of its polynomials. */
    this.modes = [];
    this._known = 0;
    // The polynomials of each parity at each sample of half a side, row by row.
    this._rows = [0, 1].map(o => {
      const r = new Float64Array(HALF * DEG);
      for (let i = 0; i < HALF; i++) {
        const { p } = legendre(i / (HALF - 1), MAXDEG);
        for (let k = 0; k < DEG; k++) r[i * DEG + k] = p[2 * k + o] * scaled(k, o);
      }
      return r;
    });
    this.grow();
    this.lowest = this.modes[1].omega;
    this.highest = this.modes[this.modes.length - 1].omega;
    this._q = Array.from({ length: 8 }, () => new Float32Array(HALF * HALF));
    this._c = Array.from({ length: 8 }, () => new Float64Array(DEG * DEG));
    this._seen = null;
    this._re = new Float32Array(SIDE * SIDE); this._im = new Float32Array(SIDE * SIDE);
    /** rms motion at each point, 1 on average; and one frozen instant of it. */
    this.amp = new Float32Array(SIDE * SIDE);
    this.wave = new Float32Array(SIDE * SIDE);
  }

  /** Every family is known, so the shaker may leave the centre. */
  get full() { return this._known >= FAMILIES.length; }

  /** Work out one more family of modes. They cost a moment each, so the first is
   * all a plate shaken at its centre ever asks for. True when none is left. */
  grow() {
    if (this.full) return true;
    const fam = FAMILIES[this._known++], { omega, coef } = plateModes(this.nu, fam);
    omega.forEach((o, k) => {
      const c = coef[k];
      this.modes.push({ omega: o, o2: o * o, c, ox: fam.ox, oy: fam.oy, turned: false });
      // The same mode with x and y changed over: the same numbers, read across.
      if (!fam.swap) this.modes.push({ omega: o, o2: o * o, c, ox: fam.oy, oy: fam.ox, turned: true });
    });
    return this.full;
  }

  /** How far every mode moves at a point, read between samples as the picture is. */
  _at(x, y) {
    const M = HALF - 1, N = DEG, row = (v, o) => {
      const f = Math.min(M - 1e-4, Math.abs(v) * M), i = f | 0, u = f - i, r = this._rows[o], out = new Float64Array(N);
      const sign = o && v < 0 ? -1 : 1;
      for (let k = 0; k < N; k++) out[k] = sign * (r[i * N + k] * (1 - u) + r[(i + 1) * N + k] * u);
      return out;
    };
    const X = [row(x, 0), row(x, 1)], Y = [row(y, 0), row(y, 1)];
    return Float64Array.from(this.modes, ({ c, ox, oy, turned }) => {
      const A = turned ? Y[oy] : X[ox], B = turned ? X[ox] : Y[oy];
      let s = 0;
      for (let i = 0; i < N; i++) { let h = 0; for (let j = 0; j < N; j++) h += c[i * N + j] * B[j]; s += A[i] * h; }
      return s;
    });
  }

  /** Sums of polynomials → their samples on the quarter plate, one axis at a
   * time; the real and the imaginary part together. */
  _sample(R, I, X, Y, re, im) {
    const N = DEG, hr = (this._hr ??= new Float64Array(DEG)), hi = (this._hi ??= new Float64Array(DEG));
    for (let x = 0; x < HALF; x++) {
      for (let j = 0; j < N; j++) {
        let p = 0, q = 0;
        for (let i = 0, at = j; i < N; i++, at += N) { const a = X[x * N + i]; p += a * R[at]; q += a * I[at]; }
        hr[j] = p; hi[j] = q;
      }
      for (let y = 0, r = 0, o = x; y < HALF; y++, o += HALF) {
        let p = 0, q = 0;
        for (let j = 0; j < N; j++, r++) { const b = Y[r]; p += hr[j] * b; q += hi[j] * b; }
        re[o] = p; im[o] = q;
      }
    }
  }

  /** Hz → the plate's own units. A plate twice as wide is four times lower. */
  toOmega(hz, size = 1) { return 2 * Math.PI * hz * (PLATE.side * size) ** 2 / BEND; }
  /** The notes this plate is given: from its first mode to the last computed. Off
   * the centre it could go lower, but then moving the shaker would also change
   * which note is heard, and nobody could tell what made the new figure. */
  range(size = 1) {
    const hz = o => o * BEND / (2 * Math.PI * (PLATE.side * size) ** 2);
    return [hz(this.lowest * 0.9), hz(this.highest)];
  }

  /**
   * The plate under several notes at once.
   *
   * Each note is the forced answer to the shaker: every mode takes part, by how
   * near it is to the note and how much it moves where the shaker holds it. A
   * fingertip pushes back with exactly the force that keeps its point still, so
   * it is solved for, not drawn. Sand cannot tell phase from phase, so notes add
   * as powers. Each is scaled to shake the plate equally hard before its own
   * weight: otherwise a note that happens to hit a resonance would silence all
   * the others.
   *
   * @param {{f:number, a:number}[]} notes
   * @param {{x:number, y:number}} [at]  the shaker, −1…1 from side to side
   * @param {{x:number, y:number, hold:number}[]} [fingers]  hold: 0 off, 1 firm
   */
  respond(notes, size = 1, at = null, fingers = []) {
    const { amp, wave, _re: re, _im: im, _q: Q, _c: C8, modes } = this, n = HALF, W = SIDE, N = W * W, K = modes.length;
    const dx = at?.x ?? 0, dy = at?.y ?? 0;
    const held = fingers.filter(t => t.hold > 0.01 && Math.hypot(t.x - dx, t.y - dy) >= REACH_MIN);
    // The shaker mostly stays where it is.
    if (this._seen?.x !== dx || this._seen.y !== dy || this._seen.v.length !== K) this._seen = { x: dx, y: dy, v: this._at(dx, dy) };
    const atShaker = this._seen.v, atFinger = held.map(t => this._at(t.x, t.y));
    const cr = new Float64Array(K), ci = new Float64Array(K);
    amp.fill(0);
    let total = 0;
    const loudest = notes.reduce((m, q) => (m && m.a >= q.a ? m : q), null);
    for (const note of notes) {
      const { f, a } = note;
      if (!(a > 1e-4)) continue;
      const w2 = this.toOmega(f, size) ** 2;
      // 1 / (stiffness − inertia + i·loss), mode by mode.
      for (let k = 0; k < K; k++) { const o2 = modes[k].o2, x = o2 - w2, y = LOSS * (o2 || w2), d = 1 / (x * x + y * y); cr[k] = x * d; ci[k] = -y * d; }
      const between = (p, q) => { let r = 0, i = 0; for (let k = 0; k < K; k++) { const v = p[k] * q[k]; r += v * cr[k]; i += v * ci[k]; } return [r, i]; };
      let push = [];
      if (held.length) {
        const A = atFinger.map((p, i) => atFinger.map((q, j) => {
          const g = between(p, q), soft = i === j ? 1 / held[i].hold : 1;   // a light touch gives way
          return [g[0] * soft, g[1] * soft];
        }));
        push = solveComplex(A, atFinger.map(p => between(p, atShaker).map(v => -v)));
      }
      for (let k = 0; k < K; k++) {
        let fr = atShaker[k], fi = 0;
        for (let j = 0; j < push.length; j++) { fr += push[j][0] * atFinger[j][k]; fi += push[j][1] * atFinger[j][k]; }
        const x = cr[k] * fr - ci[k] * fi; ci[k] = cr[k] * fi + ci[k] * fr; cr[k] = x;
      }
      // The modes are added up as polynomials, 324 numbers each, and only their
      // sum is drawn out on the plate: the four parities apart, on a quarter of
      // it; then unfolded.
      const used = [0, 0, 0, 0];
      for (const c of C8) c.fill(0);
      for (let k = 0; k < K; k++) {
        const x = cr[k], y = ci[k], { c, ox, oy, turned } = modes[k];
        // Turned modes are gathered as they are stored: odd in x, even in y.
        const s = turned ? 3 : ox && oy ? 1 : ox ? 2 : 0, R = C8[s * 2], I = C8[s * 2 + 1];
        if (!x && !y) continue;
        used[s] = 1;
        for (let i = 0; i < c.length; i++) { const p = c[i]; R[i] += x * p; I[i] += y * p; }
      }
      for (let s = 0; s < 4; s++) {
        if (!used[s]) { Q[s * 2].fill(0); Q[s * 2 + 1].fill(0); continue; }
        const X = this._rows[s ? 1 : 0], Y = this._rows[s === 1 ? 1 : 0];
        this._sample(C8[s * 2], C8[s * 2 + 1], X, Y, Q[s * 2], Q[s * 2 + 1]);
      }
      const M = n - 1;
      for (let p = 0, o = re; p < 2; p++, o = im) {
        const ee = Q[p], oo = Q[2 + p], oe = Q[4 + p], eo = Q[6 + p], plain = used[0] && !used[1] && !used[2] && !used[3];
        for (let y = 0; y < n; y++) {
          const up = (M + y) * W + M, down = (M - y) * W + M, r = y * n;
          // Shaken at the centre, the four quarters are one.
          if (plain) { for (let x = 0; x < n; x++) o[up + x] = o[up - x] = o[down + x] = o[down - x] = ee[r + x]; continue; }
          for (let x = 0; x < n; x++) {
            const A = ee[r + x], B = oo[r + x], C = oe[r + x], D = eo[x * n + y];
            const s = A + B, d = A - B, e = C + D, f = C - D;
            o[up + x] = s + e; o[up - x] = d - f; o[down + x] = d + f; o[down - x] = s - e;
          }
        }
      }
      let sum = 0;
      for (let i = 0; i < N; i++) { const x = re[i], y = im[i]; sum += x * x + y * y; }
      const g = a * a * N / Math.max(sum, 1e-30);
      for (let i = 0; i < N; i++) { const x = re[i], y = im[i]; amp[i] += g * (x * x + y * y); }
      total += a * a;
      if (note === loudest) {
        // The instant of the swing when the plate is bent the most, and the same
        // side of it as last time, or the slow wave would jump over.
        let c2 = 0, s2 = 0, same = 0;
        for (let i = 0; i < N; i++) { const x = re[i], y = im[i]; c2 += x * x - y * y; s2 += 2 * x * y; }
        const turn = Math.atan2(s2, c2) / 2, c = Math.cos(turn), s = Math.sin(turn);
        for (let i = 0; i < N; i++) same += wave[i] * (re[i] * c + im[i] * s);
        const scale = Math.sqrt(g) / a * (same < 0 ? -1 : 1);
        for (let i = 0; i < N; i++) wave[i] = (re[i] * c + im[i] * s) * scale;
      }
    }
    if (total > 0) for (let i = 0; i < N; i++) amp[i] = Math.sqrt(amp[i] / total);
    else wave.fill(0);
    return total > 0;
  }
}

/** A field on the plate, read at (x, y) in [−1, 1]². */
export function readPlate(field, x, y) {
  const m = SIDE - 1, fx = Math.max(0, Math.min(m - 1e-4, (x + 1) * 0.5 * m)), fy = Math.max(0, Math.min(m - 1e-4, (y + 1) * 0.5 * m));
  const i = fx | 0, j = fy | 0, u = fx - i, v = fy - j, at = j * SIDE + i;
  return (field[at] * (1 - u) + field[at + 1] * u) * (1 - v) + (field[at + SIDE] * (1 - u) + field[at + SIDE + 1] * u) * v;
}

/**
 * A shake weaker than this barely lifts a grain. Soft, not a threshold: with a
 * hard one the sand stops at both banks of a quiet strip and draws it double.
 */
const REST = 0.3;

/**
 * Sand. A grain knows one thing: how hard the plate kicks where it lies. It
 * hops that far in a random direction. Nothing leads it to the quiet places; it
 * stays there because nothing throws it out.
 */
export class Sand {
  constructor(count, rand = Math.random) {
    this.rand = rand;
    this.xy = new Float32Array(count * 2);
    /** How hard each grain is being thrown, for the picture. */
    this.kick = new Float32Array(count);
    this.scatter();
  }
  /** A fresh, even sprinkling. */
  scatter() {
    for (let i = 0; i < this.xy.length; i++) this.xy[i] = this.rand() * 2 - 1;
    this.kick.fill(0);
  }
  step(amp, drive, dt, count = this.kick.length) {
    const { xy, kick, rand } = this, s = 0.042 * Math.sqrt(Math.min(dt, 0.1) * 60);
    for (let i = 0; i < count; i++) {
      const a = i * 2, v = drive > 0 ? readPlate(amp, xy[a], xy[a + 1]) * drive : 0, k = v * v / (v + REST);
      kick[i] = k;
      if (k < 1e-4) continue;
      const r = s * k * Math.sqrt(-2 * Math.log(1 - rand())), t = 2 * Math.PI * rand();
      // The edge turns a grain back. On a bench it would fall off; sprinkling a
      // new one instead heaps sand up in the middle with no sound to blame.
      const back = v => (v > 1 ? 2 - v : v < -1 ? -2 - v : v);
      xy[a] = Math.min(1, Math.max(-1, back(xy[a] + r * Math.cos(t))));
      xy[a + 1] = Math.min(1, Math.max(-1, back(xy[a + 1] + r * Math.sin(t))));
    }
  }
}

// ── Which notes ─────────────────────────────────────────────────────────────

/**
 * The strongest notes in a spectrum, strongest first.
 *
 * Music falls by about 3 dB an octave, so the spectrum is tilted back by that
 * much; without it the bass drum would play the plate alone.
 *
 * @param {Float32Array} db      decibels per bin
 * @param {number} binHz
 * @param {(hz:number)=>number} weight  decibels to add, −Infinity to leave out
 */
export function strongestNotes(db, binHz, count, weight) {
  const found = [];
  for (let i = 2; i < db.length - 2; i++) {
    const v = db[i];
    if (!(v > -80) || v < db[i - 1] || v <= db[i + 1] || v < db[i - 2] || v < db[i + 2]) continue;
    // The top of the parabola through three bins is finer than a bin.
    const l = db[i - 1], r = db[i + 1], f = (i + 0.5 * (l - r) / (l - 2 * v + r || -1)) * binHz;
    const s = v + 3 * Math.log2(f / 440) + weight(f);
    if (s > -Infinity) found.push({ f, s });
  }
  found.sort((a, b) => b.s - a.s);
  const out = [];
  for (const n of found) {
    if (out.length >= count || n.s < found[0].s - 24) break;
    if (out.every(m => Math.abs(Math.log2(n.f / m.f)) > 1 / 12)) out.push(n);
  }
  return out;
}

const NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
/** 441 → "A4 441 Hz". */
export function noteName(hz) {
  const m = Math.round(69 + 12 * Math.log2(hz / 440));
  return `${NAMES[((m % 12) + 12) % 12]}${Math.floor(m / 12) - 1} ${Math.round(hz)} Hz`;
}
