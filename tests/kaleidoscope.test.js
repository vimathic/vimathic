// tests/kaleidoscope.test.js — DEFORM: KALEIDOSCOPE, one formula between mirrors.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from 'three';
import { mirrorFrame, mirrorPoint, generateMirrorField, mirrorChart, mirrorReading, TURN, SOFT } from '../src/kaleidoscope.js';
import { sideDirections, thinAxes } from '../src/six-sides.js';
import { getAllFormulasList, getFormula } from '../src/math-collections.js';
import { PARAMS } from '../src/params.js';

const P = { amp: 0.7, freq: 1, comp: 0.5 };
const near = (a, b, e = 1e-9) => Math.abs(a - b) < e;
const cube = () => {
  const geo = new THREE.BoxGeometry(5, 5, 5, 24, 24, 24), base = geo.attributes.position.array, m = new Map();
  const rep = Int32Array.from({ length: base.length / 3 }, (_, i) => { const k = [0, 1, 2].map(c => Math.round(base[i * 3 + c] * 1e5)).join(); if (!m.has(k)) m.set(k, i); return m.get(k); });
  return { base, rep, n: base.length / 3, sides: { thin: thinAxes(base), dirs: sideDirections(base, geo.attributes.normal.array, rep, geo.index.array), frame: mirrorFrame(base), cap: 2 } };
};

describe('KALEIDOSCOPE', () => {
  test('turning the body by a wedge, or looking at it in a mirror, changes nothing', () => {
    const frame = [0, 2.5, 0.6];
    for (const mirrors of [2, 3, 6, 7, 12]) for (let k = 0; k < 40; k++) {
      const r = 0.1 + k * 0.08, a = k * 0.71 - 3, y = Math.sin(k) * 2.4, at = t => mirrorPoint(r * Math.cos(t), y, r * Math.sin(t), frame, mirrors);
      const [u, v] = at(a);
      for (const t of [a + 2 * Math.PI / mirrors, -a, 2 * Math.PI / mirrors - a]) { const [p, q] = at(t); assert.ok(near(u, p, 1e-6) && near(v, q, 1e-6), `${mirrors} mirrors, ${a} and ${t}`); }
    }
  });

  test('and the lower half mirrors the upper one', () => {
    const f = [1, 2.5, 1];
    const a = mirrorPoint(1, 1 + 1.3, 2, f, 6), b = mirrorPoint(1, 1 - 1.3, 2, f, 6);
    assert.ok(near(a[0], b[0]) && near(a[1], b[1]));
  });

  test('any formula becomes a rosette: a round one too', () => {
    const ring = [];   // turning does not change these distances
    for (let k = 0; k < 24; k++) { const a = k * Math.PI / 12; ring.push(Math.hypot(...mirrorPoint(1.5 * Math.cos(a), 0, 1.5 * Math.sin(a), [0, 0.2, 1], 6))); }
    assert.ok(Math.max(...ring) - Math.min(...ring) > 0.3, 'a plain circle');
  });

  test('the formula turns behind the mirrors: one that stands still does not stand still here', () => {
    const { base, sides } = cube(), still = getFormula('trigonometry', 'sinCos').f;
    const at = t => generateMirrorField(still, P, base, sides, 6, t), a = at(0), b = at(5);
    assert.ok(a.some((v, i) => Math.abs(v - b[i]) > 0.1));
    assert.ok(TURN * 60 < 2 * Math.PI, 'slower than a turn a minute');
  });

  test('it never reads further out than SURFACE does on a plane, and the field stays as tame', () => {
    const { base, sides, n } = cube(), { u, v } = mirrorChart(base, sides, 6);
    let far = 0; for (let i = 0; i < n; i++) far = Math.max(far, Math.hypot(u[i], v[i]));
    assert.ok(far <= 3.5 * Math.SQRT2 + 1e-6, `${far}`);
    const few = base.subarray(0, 900), part = { ...sides, chart: null };
    for (const { collectionId, key } of getAllFormulasList()) {
      const d = generateMirrorField(getFormula(collectionId, key).f, P, few, part, 6, 1);
      assert.ok(d.every(Number.isFinite), `${collectionId}/${key}`);
    }
  });

  test('the body stays whole', () => {
    const { base, sides, rep, n } = cube(), d = generateMirrorField((u, v) => Math.sin(3 * u) * v, P, base, sides, 5, 1);
    for (let i = 0; i < n * 3; i++) assert.ok(d[i] === d[rep[(i / 3) | 0] * 3 + i % 3]);
  });

  test('the number of mirrors can change while it plays', () => {
    const { base, sides } = cube(), f = (u, v) => Math.sin(u) * v, six = generateMirrorField(f, P, base, sides, 6);
    const four = generateMirrorField(f, P, base, sides, 4);
    assert.deepEqual(generateMirrorField(f, P, base, { ...sides, chart: null }, 4), four);
    assert.ok(four.some((v, i) => Math.abs(v - six[i]) > 0.1));
    assert.deepEqual(generateMirrorField(f, P, base, sides, 6), six);
  });

  test('a plate standing on its edge has the rosette on its face', () => {
    // The ring and the star stand so. About the vertical, left mirrored right and that was all.
    const at = (k, r = 2) => [r * Math.cos(k * Math.PI / 3 + 0.2), r * Math.sin(k * Math.PI / 3 + 0.2), 0.05];
    const base = new Float32Array([...[0, 1, 2, 3, 4, 5].flatMap(k => at(k)), 3, 0, -0.05, -3, 0, 0.05, 0, 3, 0, 0, -3, 0]), thin = thinAxes(base);
    assert.deepEqual(thin, [0, 0, 1]);
    const { u, v } = mirrorChart(base, { thin, frame: mirrorFrame(base, thin) }, 6);
    for (let k = 1; k < 6; k++) assert.ok(near(u[k], u[0], 1e-5) && near(v[k], v[0], 1e-5), `petal ${k}`);
  });

  test('on a plate the wave goes down as far as it goes up', () => {
    const base = new Float32Array([1, 0.04, 1, -2, -0.04, 1, 3, 0.04, -3, -3, -0.04, 3]), thin = thinAxes(base);
    const sides = { thin, dirs: new Float32Array([0, 1, 0, 0, -1, 0, 0, 1, 0, 0, -1, 0]), cap: 0.03, frame: mirrorFrame(base, thin) };
    const d = generateMirrorField(() => -0.5, P, base, sides, 6);
    for (let i = 0; i < 4; i++) assert.ok(near(d[i * 3 + 1], -0.5, 1e-6), `${d[i * 3 + 1]}`);
  });

  test('the band map sees every place the rosette reads, however few the mirrors', () => {
    const { base, sides } = cube();
    for (let m = 2; m <= 12; m++) {
      const { shift, reads: [{ ax, az }] } = mirrorReading(base, sides, m);
      for (let i = 0; i < ax.length; i++) assert.ok(Math.abs(ax[i]) < 3.51 && Math.abs(az[i]) < 3.51, `${m} mirrors: ${ax[i]}, ${az[i]}`);
      if (m >= 6) assert.equal(shift, 0, 'and with six or more it is the usual square');
    }
  });

  test('the vertex program reads the same places', () => {
    const vs = fs.readFileSync(new URL('../src/shaders.js', import.meta.url), 'utf8').replace(/\s+/g, ' ');
    const body = /vec2 mirrorPoint\(vec3 p, float turn\)\{(.*?)\n?\} \/\//.exec(vs)[1];
    assert.ok(body.includes('if (uSideThin.y < .5) p = uSideThin.z > .5 ? p.xzy : uSideThin.x > .5 ? p.yxz : p;'));
    const js = new Function('p', 'uMirror', 'uMirrors', 'turn', 'uSideThin', `const {sqrt, cos, sin, acos, max} = Math, atan = Math.atan2, length = ([x, z]) => Math.hypot(x, z);` +
      'if (uSideThin.y < .5) p = uSideThin.z > .5 ? { x: p.x, y: p.z, z: p.y } : uSideThin.x > .5 ? { x: p.y, y: p.x, z: p.z } : p;' +
      body.replace('if (uSideThin.y < .5) p = uSideThin.z > .5 ? p.xzy : uSideThin.x > .5 ? p.yxz : p;', '').replace('p.xz', '[p.x, p.z]').replace(/float /g, 'let ')
        .replace(/vec2 q = vec2\(0\., (.*?)\) \+ (.*?) \* vec2\(cos\(a\), sin\(a\)\);/, 'let q = { x: $2 * cos(a), y: $1 + $2 * sin(a) };')
        .replace(/return vec2\((.*?)\);/, 'return [$1];'));
    for (let k = 0; k < 50; k++) {
      const [x, y, z] = [Math.sin(k) * 3, Math.cos(k * 1.7) * 2.5, Math.sin(k * 2.3) * 3], frame = [0.1, 2.5, 0.7];
      for (const thin of [[0, 0, 0], [0, 1, 0], [0, 0, 1], [1, 0, 0], [0, 1, 1], [1, 0, 1]]) {
        const got = js({ x, y, z }, { x: frame[0], y: frame[1], z: frame[2] }, 7, TURN * 5, { x: thin[0], y: thin[1], z: thin[2] });
        // What the formula is asked for, through the field itself.
        let want; generateMirrorField((u, v) => (want = [u, v], 0), P, new Float64Array([x, y, z]), { thin, frame, dirs: [0, 1, 0], cap: 1 }, 7, 5);
        assert.ok(near(got[0], want[0], 1e-9) && near(got[1], want[1], 1e-9), `${thin}: ${got} and ${want}`);
      }
    }
    assert.ok(vs.includes(`mirrorPoint(p, ${String(TURN).replace('0.', '.')} * T)`)); assert.ok(SOFT < 1);
  });

  test('the slider: whole mirrors, from two to a dozen', () => {
    const { min, max, integer, default: d } = PARAMS.mirrors;
    assert.deepEqual([min, max, integer, d], [2, 12, true, 6]);
    const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
    assert.match(html, /<input type="range" id="mirrors" min="2" max="12" step="1" value="6">/);
  });
});
