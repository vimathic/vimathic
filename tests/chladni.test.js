// tests/chladni.test.js — the plate against published numbers, and the sand
// against the one claim the mode makes: nobody draws the figure.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { plateModes, Plate, Sand, readPlate, strongestNotes, noteName, FAMILIES, SIDE } from '../src/chladni.js';
import fs from 'node:fs';

describe('the modes are those of a real plate', () => {
  test('square plate, free edges, against R. Porter (Bristol, 2017), table 1', () => {
    // ρhω²a⁴/D with a half the side and ν = 0.225, N = 48. His SS is our first
    // two families together, his AA the next two, his SA = AS our last.
    const [c, e, op, om, oe] = FAMILIES.map(f => plateModes(0.225, f).omega.filter(o => o).map(o => (o / 4) ** 2));
    const join = (a, b) => [...a, ...b].sort((x, y) => x - y);
    for (const [got, want] of [
      [join(c, e), [25.9900, 35.6495, 269.437, 876.747]],
      [join(op, om), [12.4552, 320.969, 375.420, 1526.65, 2687.15]],
      [oe, [80.9341, 235.500, 730.513, 1104.26]],
    ]) want.forEach((w, i) => assert.ok(Math.abs(got[i] / w - 1) < 0.0015, `${got[i]} against ${w}`));
  });
  test('and against Y. Narita (Hokkaido, 2022), table 17: five figures, ν = 0.3', () => {
    const all = FAMILIES.flatMap(f => plateModes(0.3, f).omega.flatMap(o => (f.swap ? [o] : [o, o]))).filter(o => o).sort((a, b) => a - b);
    assert.deepEqual(all.slice(0, 6).map(o => +o.toFixed(3)), [13.468, 19.596, 24.270, 34.801, 34.801, 61.093]);
  });
  test('the plate can also move as a whole, and only once', () => {
    const { omega } = plateModes();
    assert.equal(omega[0], 0);
    assert.ok(omega[1] > 20);
    for (let i = 1; i < omega.length; i++) assert.ok(omega[i] > omega[i - 1]);
  });
});

const P = new Plate();
describe('the answer to a note', () => {
  test('a plate twice as wide answers two octaves lower', () => {
    const a = P.range(1), b = P.range(2);
    assert.ok(Math.abs(a[0] / b[0] - 4) < 1e-9 && Math.abs(a[1] / b[1] - 4) < 1e-9);
  });
  test('the average shake is the same for every note, on a resonance or off it', () => {
    for (const f of [172, 250, 331, 900, 3000]) {
      assert.ok(P.respond([{ f, a: 0.3 }]));
      const rms = Math.sqrt(P.amp.reduce((s, v) => s + v * v, 0) / P.amp.length);
      assert.ok(Math.abs(rms - 1) < 1e-3, `${f}: ${rms}`);
    }
  });
  test('silence does not move it', () => assert.equal(P.respond([]), false));
});

describe('the shaker and the fingertip', () => {
  const F = new Plate(); while (!F.grow());
  const field = (f, at, fingers) => { F.respond([{ f, a: 1 }], 1, at, fingers); return Float32Array.from(F.amp); };
  const apart = (a, b) => Math.sqrt(a.reduce((s, v, i) => s + (v - b[i]) ** 2, 0) / a.length);
  const far = (f, map) => { let m = 0; for (let y = 0; y < SIDE; y++) for (let x = 0; x < SIDE; x++) { const [u, v] = map(x, y); m = Math.max(m, Math.abs(f[y * SIDE + x] - f[v * SIDE + u])); } return m; };
  const E = SIDE - 1;
  test('at the centre the modes learnt later change nothing', () => {
    for (const f of [331, 811, 1900]) { P.respond([{ f, a: 1 }]); assert.ok(apart(P.amp, field(f)) < 1e-3, `${f}`); }
  });
  test('at the centre the figure has every symmetry of a square, off it none', () => {
    const c = field(811), o = field(811, { x: 0.5, y: 0.2 });
    for (const map of [(x, y) => [E - x, y], (x, y) => [x, E - y], (x, y) => [y, x]]) {
      assert.ok(far(c, map) < 1e-3); assert.ok(far(o, map) > 0.5);
    }
  });
  test('move the shaker to its mirror image, and the figure is the mirror image', () => {
    const a = field(811, { x: 0.5, y: 0.2 }), b = field(811, { x: -0.2, y: 0.5 });
    let m = 0; for (let y = 0; y < SIDE; y++) for (let x = 0; x < SIDE; x++) m = Math.max(m, Math.abs(a[y * SIDE + x] - b[x * SIDE + (E - y)]));
    assert.ok(m < 1e-2, `${m}`);
  });
  test('the plate stands still under every finger, and the figure is another one', () => {
    const at = { x: 0.5, y: 0.25 }, tips = [{ x: -0.5, y: 0.5, hold: 1 }, { x: 0.25, y: -0.75, hold: 1 }], free = field(811, at);
    for (const n of [1, 2]) {
      const a = field(811, at, tips.slice(0, n));
      for (const t of tips.slice(0, n)) assert.ok(readPlate(a, t.x, t.y) < 0.01, `${readPlate(a, t.x, t.y)}`);
      assert.ok(apart(a, free) > 0.1);
    }
  });
  test('control — no touch at all is no finger, and one on the shaker is refused', () => {
    const at = { x: 0.5, y: 0.25 }, free = field(811, at);
    assert.equal(apart(free, field(811, at, [{ x: -0.5, y: 0.5, hold: 0 }])), 0);
    assert.equal(apart(free, field(811, at, [{ x: 0.5, y: 0.27, hold: 1 }])), 0);
  });
});

describe('the sand', () => {
  const seeded = (x = 11) => () => (x = x * 16807 % 2147483647) / 2147483647;
  const mean = (s, f) => { let m = 0; for (let i = 0; i < s.kick.length; i++) m += f(s.xy[i * 2], s.xy[i * 2 + 1]); return m / s.kick.length; };
  test('it finds the quiet places by being thrown about, for every note tried', () => {
    for (const f of [331, 811, 1265, 2600]) {
      P.respond([{ f, a: 1 }]);
      const s = new Sand(3000, seeded()), quiet = (x, y) => readPlate(P.amp, x, y);
      const before = mean(s, quiet);
      for (let i = 0; i < 300; i++) s.step(P.amp, 1, 1 / 60);
      assert.ok(mean(s, quiet) < before * 0.4, `${f} Hz: ${before.toFixed(2)} → ${mean(s, quiet).toFixed(2)}`);
    }
  });
  test('control — on a plate that shakes evenly no figure appears', () => {
    const even = new Float32Array(SIDE * SIDE).fill(1), s = new Sand(4000, seeded());
    for (let i = 0; i < 300; i++) s.step(even, 1, 1 / 60);
    const q = [0, 0, 0, 0]; for (let i = 0; i < 4000; i++) q[(Math.abs(s.xy[i * 2]) > 0.5) * 2 + (Math.abs(s.xy[i * 2 + 1]) > 0.5)]++;
    assert.ok(Math.max(...q) / Math.min(...q) < 1.2, q.join(' '));
  });
  test('no shaking, no movement; and no grain leaves the plate', () => {
    const s = new Sand(500, seeded()), was = Float32Array.from(s.xy);
    s.step(P.amp, 0, 1 / 60); assert.deepEqual(s.xy, was);
    for (let i = 0; i < 100; i++) s.step(P.amp, 3, 1 / 10);
    assert.ok(s.xy.every(v => Math.abs(v) <= 1));
  });
  test('neither file that draws it says where a line is', () => {
    const src = fs.readFileSync(new URL('../src/plate-view.js', import.meta.url), 'utf8');
    assert.doesNotMatch(src, /plate\.amp(?!, landed)/, 'the view reads the strength field for something besides moving the sand');
  });
});

describe('which notes', () => {
  const spectrum = peaks => { const d = new Float32Array(4096).fill(-100); for (const [b, v] of peaks) { d[b] = v; d[b - 1] = d[b + 1] = v - 6; d[b - 2] = d[b + 2] = v - 20; } return d; };
  test('strongest first, finer than a bin, no more than asked', () => {
    const d = spectrum([[100, -20], [200, -24], [300, -60]]);
    const got = strongestNotes(d, 5, 2, () => 0);
    assert.deepEqual(got.map(n => Math.round(n.f)), [500, 1000]);
    d[101] = -21; assert.ok(strongestNotes(d, 5, 3, () => 0).some(n => n.f > 500 && n.f < 505));
  });
  test('a range left out is left out, and a whisper beside a shout is not a note', () => {
    const d = spectrum([[100, -20], [200, -60]]);
    assert.equal(strongestNotes(d, 5, 6, () => 0).length, 1);
    assert.equal(strongestNotes(d, 5, 6, f => (f < 600 ? -Infinity : 0))[0].f, 1000);
    assert.deepEqual(strongestNotes(new Float32Array(4096).fill(-Infinity), 5, 6, () => 0), []);
  });
  test('names', () => assert.deepEqual([440, 261.6, 27.5, 466.2].map(noteName), ['A4 440 Hz', 'C4 262 Hz', 'A0 28 Hz', 'A♯4 466 Hz']));
});
