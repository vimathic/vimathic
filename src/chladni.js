/**
 * VIMATHIC — Mathematical Music Visualizer
 * Copyright (c) 2026 S. Melentyev
 * Licensed under the MIT License — see LICENSE.txt
 * https://github.com/vimathic/vimathic
 */

// chladni.js — the physics of a Chladni plate. No drawing here, and no picture:
// the nodal lines are nowhere in this file, they come out of it.
//
// The plate is a thin square of aluminium, free at its edges and shaken at its
// centre, as on a lecture bench. Kirchhoff's plate equation has no formula for
// that plate's modes (Ritz needed a numerical method for it in 1909), so they
// are computed the way he did: minimise the bending energy over polynomials.
// tests/chladni.test.js holds them to the published frequencies (Leissa, 1973).

/** Aluminium, 1 mm, 30 cm a side. Poisson's ratio as in Leissa's tables. */
export const PLATE = Object.freeze({ side: 0.30, thickness: 0.001, E: 69e9, rho: 2700, nu: 0.3 });

/** √(D/ρh), m²/s: how fast bending travels, all the material there is. */
const BEND = PLATE.thickness * Math.sqrt(PLATE.E / (12 * PLATE.rho * (1 - PLATE.nu ** 2)));

/** Even Legendre polynomials per axis, to degree 34: 15 half-waves and more. */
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

/** Eigenvalues and vectors of a symmetric matrix (flat, n×n), cyclic Jacobi. */
function eigenSymmetric(a, n) {
  const v = new Float64Array(n * n);
  for (let i = 0; i < n; i++) v[i * n + i] = 1;
  for (let sweep = 0; sweep < 30; sweep++) {
    let off = 0, diag = 0;
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { const q = a[i * n + j] ** 2; if (i === j) diag += q; else off += q; }
    if (off <= 1e-26 * diag) break;
    for (let p = 0; p < n - 1; p++) for (let q = p + 1; q < n; q++) {
      const apq = a[p * n + q];
      if (Math.abs(apq) < 1e-300) continue;
      const th = (a[q * n + q] - a[p * n + p]) / (2 * apq);
      const t = Math.sign(th || 1) / (Math.abs(th) + Math.sqrt(th * th + 1)), c = 1 / Math.sqrt(t * t + 1), s = t * c;
      for (let k = 0; k < n; k++) { const x = a[k * n + p], y = a[k * n + q]; a[k * n + p] = c * x - s * y; a[k * n + q] = s * x + c * y; }
      for (let k = 0; k < n; k++) { const x = a[p * n + k], y = a[q * n + k]; a[p * n + k] = c * x - s * y; a[q * n + k] = s * x + c * y; }
      // v by rows: one eigenvector per row.
      for (let k = 0; k < n; k++) { const x = v[p * n + k], y = v[q * n + k]; v[p * n + k] = c * x - s * y; v[q * n + k] = s * x + c * y; }
    }
  }
  return { values: Float64Array.from({ length: n }, (_, i) => a[i * n + i]), vectors: v };
}

/**
 * The modes a shaker at the centre can excite: even in x and in y, and the same
 * when x and y change places. Every other mode has a node at the centre.
 *
 * @returns {{omega: number[], coef: Float64Array[], pairs: number[][]}}
 *   omega is the usual dimensionless ω·a²·√(ρh/D). The first is 0: the plate
 *   moving up and down as a whole.
 */
export function plateModes(nu = PLATE.nu) {
  const N = DEG, max = 2 * (N - 1), nodes = gauss(max + 2);
  const mk = () => Array.from({ length: N }, () => new Float64Array(N));
  const I = mk(), B = mk(), C = mk(), D = mk();   // ∫PP, ∫P″P″, ∫P″P, ∫P′P′
  for (const [x, w] of nodes) {
    const { p, d, s } = legendre(x, max);
    for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
      // Scaled to unit norm, which makes the mass matrix the identity.
      const k = w * Math.sqrt((4 * i + 1) * (4 * j + 1)) / 2, a = 2 * i, b = 2 * j;
      I[i][j] += k * p[a] * p[b]; B[i][j] += k * s[a] * s[b];
      C[i][j] += k * s[a] * p[b]; D[i][j] += k * d[a] * d[b];
    }
  }
  const pairs = [];
  for (let i = 0; i < N; i++) for (let j = i; j < N; j++) pairs.push([i, j]);
  const n = pairs.length, K = new Float64Array(n * n);
  // Bending energy between two products of polynomials.
  const e = (i, j, k, l) => B[i][k] * I[j][l] + I[i][k] * B[j][l]
    + nu * (C[i][k] * C[l][j] + C[k][i] * C[j][l]) + 2 * (1 - nu) * D[i][k] * D[j][l];
  const norm = ([i, j]) => (i === j ? 0.5 : Math.SQRT1_2);
  for (let r = 0; r < n; r++) for (let c = r; c < n; c++) {
    const [i, j] = pairs[r], [k, l] = pairs[c];
    K[r * n + c] = K[c * n + r] = norm(pairs[r]) * norm(pairs[c]) * (e(i, j, k, l) + e(j, i, k, l) + e(i, j, l, k) + e(j, i, l, k));
  }
  const { values, vectors } = eigenSymmetric(K, n);
  const order = [...values.keys()].sort((a, b) => values[a] - values[b]);
  const omega = [], coef = [];
  for (const m of order) {
    // The polynomials live on a plate two units wide: a² is 4.
    const o = 4 * Math.sqrt(Math.max(0, values[m]));
    if (o > OMEGA_MAX) break;
    omega.push(o < 1e-3 ? 0 : o);
    coef.push(vectors.slice(m * n, m * n + n));
  }
  return { omega, coef, pairs };
}

// ── What a note does to the plate ───────────────────────────────────────────

/** Damping, as a share of each mode's stiffness. A bare sheet rings longer. */
const LOSS = 0.02;
/** Samples along half a side; the other three quarters are mirror images. */
export const HALF = 65;

export class Plate {
  constructor(nu) {
    const { omega, coef, pairs } = plateModes(nu);
    this.omega = omega;
    const n = HALF, K = omega.length;
    const rows = Array.from({ length: n }, (_, i) => {
      const { p } = legendre(i / (n - 1), 2 * (DEG - 1));
      return Float64Array.from({ length: DEG }, (_, k) => p[2 * k] * Math.sqrt((4 * k + 1) / 2));
    });
    /** Mode shapes on the quarter plate, one after another. */
    this.phi = new Float32Array(K * n * n);
    for (let k = 0; k < K; k++) {
      const c = new Float64Array(DEG * DEG);
      pairs.forEach(([i, j], q) => {
        const v = coef[k][q] * (i === j ? 0.5 : Math.SQRT1_2);
        c[i * DEG + j] += v; c[j * DEG + i] += v;
      });
      for (let x = 0; x < n; x++) {
        const half = new Float64Array(DEG);
        for (let j = 0; j < DEG; j++) for (let i = 0; i < DEG; i++) half[j] += rows[x][i] * c[i * DEG + j];
        for (let y = 0; y < n; y++) {
          let s = 0;
          for (let j = 0; j < DEG; j++) s += half[j] * rows[y][j];
          this.phi[(k * n + y) * n + x] = s;
        }
      }
    }
    this.centre = Float32Array.from({ length: K }, (_, k) => this.phi[k * n * n]);
    this._re = new Float32Array(n * n); this._im = new Float32Array(n * n);
    /** rms motion at each point, 1 on average; and one frozen instant of it. */
    this.amp = new Float32Array(n * n);
    this.wave = new Float32Array(n * n);
  }

  /** Hz → the plate's own units. A plate twice as wide is four times lower. */
  toOmega(hz, size = 1) { return 2 * Math.PI * hz * (PLATE.side * size) ** 2 / BEND; }
  /** The notes this plate can answer: from its first mode to the last computed. */
  range(size = 1) {
    const hz = o => o * BEND / (2 * Math.PI * (PLATE.side * size) ** 2);
    return [hz(this.omega[1] * 0.9), hz(this.omega[this.omega.length - 1])];
  }

  /**
   * The plate under several notes at once.
   *
   * Each note is the forced answer to a shaker at the centre: every mode takes
   * part, by how near it is to the note and how much it moves at the centre.
   * Sand cannot tell phase from phase, so notes add as powers. Each is scaled
   * to shake the plate equally hard before its own weight: otherwise a note that
   * happens to hit a resonance would silence all the others.
   *
   * @param {{f:number, a:number}[]} notes
   */
  respond(notes, size = 1) {
    const n = HALF, N = n * n, { amp, wave, _re: re, _im: im } = this;
    amp.fill(0); wave.fill(0);
    let total = 0, best = 0;
    for (const { f, a } of notes) {
      if (!(a > 1e-4)) continue;
      const w2 = this.toOmega(f, size) ** 2;
      re.fill(0); im.fill(0);
      for (let k = 0; k < this.omega.length; k++) {
        const o2 = this.omega[k] ** 2, x = o2 - w2, y = LOSS * (o2 || w2), d = this.centre[k] / (x * x + y * y);
        const cr = x * d, ci = -y * d, at = k * N;
        for (let i = 0; i < N; i++) { const p = this.phi[at + i]; re[i] += cr * p; im[i] += ci * p; }
      }
      let sum = 0;
      for (let i = 0; i < N; i++) sum += re[i] * re[i] + im[i] * im[i];
      const g = a * a * N / Math.max(sum, 1e-30);
      for (let i = 0; i < N; i++) amp[i] += g * (re[i] * re[i] + im[i] * im[i]);
      total += a * a;
      if (a > best) { best = a; const s = Math.sqrt(g) / a; for (let i = 0; i < N; i++) wave[i] = re[i] * s; }
    }
    if (total > 0) for (let i = 0; i < N; i++) amp[i] = Math.sqrt(amp[i] / total);
    return total > 0;
  }
}

/** A field on the quarter plate, read at (x, y) in [−1, 1]². */
export function readPlate(field, x, y) {
  const m = HALF - 1, fx = Math.min(m - 1e-4, Math.abs(x) * m), fy = Math.min(m - 1e-4, Math.abs(y) * m);
  const i = fx | 0, j = fy | 0, u = fx - i, v = fy - j, at = j * HALF + i;
  return (field[at] * (1 - u) + field[at + 1] * u) * (1 - v) + (field[at + HALF] * (1 - u) + field[at + HALF + 1] * u) * v;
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
    for (let i = 0; i < count * 2; i++) this.xy[i] = rand() * 2 - 1;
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
