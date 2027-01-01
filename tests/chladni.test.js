// tests/chladni.test.js — the plate against published numbers, and the sand
// against the one claim the mode makes: nobody draws the figure.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { plateModes, Plate, Sand, readPlate, strongestNotes, noteName, HALF } from '../src/chladni.js';
import fs from 'node:fs';

describe('the modes are those of a real plate', () => {
  test('square plate, free edges, against R. Porter (Bristol, 2017), table 1', () => {
    // ρhω²a⁴/D with a half the side and ν = 0.225, class SS, N = 48. The table's
    // 25.990 and 876.747 change sign when x and y change places, have a node at
    // the centre, and are rightly missing here.
    const got = plateModes(0.225).omega.slice(1, 3).map(o => (o / 4) ** 2);
    for (const [i, want] of [35.6495, 269.437].entries()) {
      assert.ok(Math.abs(got[i] / want - 1) < 0.001, `${got[i]} against ${want}`);
    }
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
    const even = new Float32Array(HALF * HALF).fill(1), s = new Sand(4000, seeded());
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
    assert.doesNotMatch(src, /plate\.amp(?!, mix)/, 'the view reads the strength field for something besides moving the sand');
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
