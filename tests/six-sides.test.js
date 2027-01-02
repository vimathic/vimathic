// tests/six-sides.test.js — DEFORM: 6 SIDES, one formula read from six directions.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from 'three';
import { sideDirections, thinAxes, generateSidesField, sideChart, sidePush, SIDE_EDGE } from '../src/six-sides.js';
import { getFormula, applySidesField, generateSurfaceFromFormula } from '../src/math-collections.js';
import { buildBandMap } from '../src/band-map.js';
import { MathVisualizer } from '../src/math-visualizer.js';

const P = { amp: 0.7, freq: 1, comp: 0.5 };
const wave = getFormula('trigonometry', 'sinCos').f;
// A formula no symmetry of which could hide a side read the wrong way round.
const skew = (u, v) => 0.1 * u + 0.03 * v * v + 0.2;

/** The first vertex at the same point, for each. */
const points = b => { const m = new Map(); return Int32Array.from({ length: b.length / 3 }, (_, i) => {
  const k = [0, 1, 2].map(c => Math.round(b[i * 3 + c] * 1e5)).join(); if (!m.has(k)) m.set(k, i); return m.get(k); }); };
function body(geo) {
  const base = geo.attributes.position.array, rep = points(base);
  return { geo, base, rep, n: base.length / 3, thin: thinAxes(base),
    dirs: sideDirections(base, geo.attributes.normal.array, rep, geo.index?.array ?? null) };
}
const plane = () => body(new THREE.PlaneGeometry(7, 7, 40, 40).rotateX(-Math.PI / 2));
const cube = () => body(new THREE.BoxGeometry(5, 5, 5, 40, 40, 40));
const near = (a, b, e = 1e-5) => Math.abs(a - b) < e;

describe('6 SIDES', () => {
  test('on a plane it is SURFACE: every point goes up by f(x, z)', () => {
    const { base, dirs, thin, n } = plane(), d = generateSidesField(skew, P, base, dirs, thin);
    for (let i = 0; i < n; i++) {
      assert.ok(near(d[i * 3 + 1], skew(base[i * 3], base[i * 3 + 2])), `vertex ${i}`);
      assert.ok(Math.abs(d[i * 3]) + Math.abs(d[i * 3 + 2]) < 1e-9);
    }
  });

  test('on a cube each face is pushed straight out, by the formula drawn on that face', () => {
    const { base, dirs, thin, n } = cube(), d = generateSidesField(skew, P, base, dirs, thin), seen = new Set();
    for (let i = 0; i < n; i++) {
      const p = [0, 1, 2].map(c => base[i * 3 + c]), c = p.findIndex(v => near(Math.abs(v), 2.5));
      if (p.some((v, k) => k !== c && Math.abs(v) > 1.2)) continue;      // the middle of a face
      const [x, y, z] = p, s = Math.sign(p[c]);
      const want = [() => skew(z * s, y), () => skew(x, z * s), () => skew(x, y * s)][c]();
      assert.ok(near(d[i * 3 + c], s * want, 1e-4), `face ${c}${s}: ${d[i * 3 + c]} for ${want}`);
      assert.ok([0, 1, 2].every(k => k === c || Math.abs(d[i * 3 + k]) < 1e-3));
      seen.add(`${c}${s}`);
    }
    assert.equal(seen.size, 6, 'all six faces were looked at');
  });

  test('the body stays whole: vertices at one point go together, neighbours go nearly so', () => {
    const { base, dirs, thin, rep, n, geo } = cube(), d = generateSidesField(wave, P, base, dirs, thin);
    for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) assert.ok(d[i * 3 + c] === d[rep[i] * 3 + c]);
    const ix = geo.index.array; let worst = 0;
    for (let i = 0; i < ix.length; i += 3) worst = Math.max(worst, Math.hypot(...[0, 1, 2].map(c => d[ix[i] * 3 + c] - d[ix[i + 1] * 3 + c])));
    // Without the rounding of the edges this is 0.45: a wall's whole height in one triangle.
    assert.ok(worst < 0.3, `${worst}`);
  });

  test('the strip top, front, bottom, back is one field, for any formula', () => {
    const f = (...a) => generateSidesField(skew, P, Float32Array.from(a[0]), Float32Array.from(a[1]))[a[2]] * Math.sign(a[1][a[2]]);
    for (const [y, z] of [[2, 2], [-2, 2], [2, -2], [-2, -2]]) {
      const p = [0.7, y, z], lid = f(p, [0, Math.sign(y), 0], 1), wall = f(p, [0, 0, Math.sign(z)], 2);
      assert.ok(near(lid, wall), `edge y ${y} z ${z}: ${lid} and ${wall}`);
    }
  });

  test('a plate keeps its thickness: both faces go the same way', () => {
    const { base, dirs, thin, n } = body(new THREE.BoxGeometry(6, 0.1, 6, 30, 1, 30));
    assert.deepEqual(thin, [0, 1, 0]);
    const d = generateSidesField(wave, P, base, dirs, thin), at = new Map();
    for (let i = 0; i < n; i++) {
      const x = base[i * 3], z = base[i * 3 + 2]; if (Math.max(Math.abs(x), Math.abs(z)) > 1.5) continue;
      const k = `${x.toFixed(3)},${z.toFixed(3)}`; if (at.has(k)) assert.ok(near(at.get(k), d[i * 3 + 1])); else at.set(k, d[i * 3 + 1]);
    }
    assert.ok(at.size > 50);
  });

  test('a side goes in no deeper than the body allows, and out as far as the formula says', () => {
    assert.equal(sidePush(5, 1), 5);
    assert.ok(sidePush(-50, 1) >= -1); assert.ok(near(sidePush(-0.01, 1), -0.01, 1e-5));
    assert.equal(sidePush(-50, 1e9), -50);
  });

  test('where the faces at a point look opposite ways the body holds still, and nothing is NaN', () => {
    const base = new Float32Array([0, 0, 0, 0, 0, 0, 1, 0, 0]), nrm = new Float32Array([0, 1, 0, 0, -1, 0, 0, 1, 0]);
    const d = generateSidesField(() => 1, P, base, sideDirections(base, nrm, points(base)));
    assert.ok(Math.abs(d[1]) < 0.01); assert.ok(near(d[7], 1));
    const bad = generateSidesField(() => NaN, P, base, sideDirections(base, nrm, points(base)));
    assert.ok(bad.every(v => v === 0));
  });

  test('the colour follows how far a vertex went out, on every side', () => {
    const { geo, base, dirs, thin, n } = cube();
    const field = new THREE.BufferAttribute(new Float32Array(n), 1); geo.setAttribute('aField', field);
    const rest = Float32Array.from(base), d = generateSidesField(() => 0.5, P, rest, dirs, thin);
    applySidesField(geo, d, rest, { dirs, thin }, false, 1, null, false);
    for (let i = 0; i < n; i++) assert.ok(field.array[i] > 0.45 && field.array[i] < 0.55, `${field.array[i]}`);
    const x = Math.max(...Array.from({ length: n }, (_, i) => geo.attributes.position.getX(i)));
    assert.ok(near(x, 3, 1e-3));
  });

  test('a vertex takes its band from where its own side reads the formula', () => {
    const { reads: [X, Y, Z] } = sideChart(new Float32Array([2.5, 1, -2, 1, -2.5, 2]), new Float32Array([1, 0, 0, 0, -1, 0]));
    assert.deepEqual([X.ax[0], X.az[0], Y.ax[1], Y.az[1]], [-2, 1, 1, -2]);
    assert.deepEqual([...X.w, ...Y.w, ...Z.w], [1, 0, 0, 1, 0, 0]);
  });

  test('the rings do not tear where two sides meet', () => {
    const geo = new THREE.SphereGeometry(2, 80, 60), { base, dirs, thin, n } = body(geo), ix = geo.index.array, step = [[], []];
    const at = c => Float32Array.from({ length: n }, (_, i) => base[i * 3 + c]), dom = i => { const a = [0, 1, 2].map(c => Math.abs(dirs[i * 3 + c])); return a.indexOf(Math.max(...a)); };
    for (const [c, k] of [['trigonometry', 'sinCos'], ['differentialEqs', 'pendulumNonLinear']]) {
      const field = generateSurfaceFromFormula(getFormula(c, k).f, { amp: 1, freq: 1, comp: 0.5 }, 65, 3.5, 1);
      const { u } = buildBandMap(field, 65, 3.5, { x: at(0), z: at(2), R: 3.5, ...sideChart(base, dirs, thin) });
      for (let i = 0; i < ix.length; i += 3) step[+(dom(ix[i]) !== dom(ix[i + 1]))].push(Math.abs(u[ix[i]] - u[ix[i + 1]]) * 23);
    }
    const p95 = a => a.sort((x, y) => x - y)[Math.floor(a.length * 0.95)], [inside, seam] = step.map(p95);
    // Taking only the side it faces most, a vertex was up to 15 to 20 bands of 24 away from the next one.
    assert.ok(seam < 7 && seam < inside * 2.5, `${seam} at a seam, ${inside} elsewhere`);
  });

  test('on a plate the wave goes down as far as it goes up', () => {
    // The disc: 0.08 thick, so the limit inward is 0.03, and it cut off the lower half of every wave.
    const d = generateSidesField(() => -0.5, P, new Float32Array([1, 0.04, 1, 1, -0.04, 1]), new Float32Array([0, 1, 0, 0, -1, 0]), [0, 1, 0], 0.03);
    assert.ok(near(d[1], -0.5) && near(d[4], -0.5), `${d}`);
  });
});

describe('6 SIDES in the app', () => {
  const stage = () => {
    const geo = new THREE.BoxGeometry(5, 5, 5, 20, 20, 20), n = geo.attributes.position.count;
    for (const a of ['aField', 'aBand', 'aBandU']) geo.setAttribute(a, new THREE.BufferAttribute(new Float32Array(n), 1));
    const U = { uMathMode: { value: 0 }, uMorphProgress: { value: 1 }, uVHField: { value: 0 }, uBandR: { value: 3.5 },
      uSides: { value: 0 }, uSideThin: { value: new THREE.Vector3() }, uSideCap: { value: 1e9 }, uMirror: { value: new THREE.Vector3() } };
    const render = { U, gpuMesh: { geometry: geo }, modelMeshes: [], vizMode: 'surface', formulaDetail: 0.5, formulaPhase: 0, shareLateAttributes() { this.shared = (this.shared ?? 0) + 1; } };
    const mv = new MathVisualizer(render, { amp: 0.7, waveInt: 1, bass: 0, mid: 0, treble: 0, beatInt: 0 });
    mv._throttle = 1;
    mv.onShapeChange();
    return { mv, render, geo, U, width: () => { geo.computeBoundingBox(); return geo.boundingBox.max.x; } };
  };

  test('a formula moves the walls, and leaving the mode gives the body back', () => {
    const { mv, geo, U, width } = stage(), rest = Float32Array.from(geo.attributes.position.array);
    mv.setFormula('trigonometry', 'sinCos'); mv.tick(0); assert.ok(near(width(), 2.5), 'SURFACE leaves the walls where they are');
    mv.setMode('sides'); mv.tick(0.1);
    assert.ok(width() > 2.6, `${width()}`); assert.equal(U.uSides.value, 1); assert.equal(U.uVHField.value, 2);
    mv.setMode('surface'); assert.equal(U.uSides.value, 0);
    assert.deepEqual(Float32Array.from(geo.attributes.position.array), rest);
  });

  test('the shader modes get the directions while no formula is active, and a new body gets its own', () => {
    const { mv, render, geo, U } = stage();
    mv.setMode('sides');
    assert.equal(mv.active, false); assert.equal(geo.attributes.aSideN.count, geo.attributes.position.count);
    assert.equal(U.uSides.value, 1); assert.ok(U.uSideCap.value > 0.5 && U.uSideCap.value < 2.5); assert.ok(render.shared >= 1);
    render.gpuMesh.geometry = new THREE.SphereGeometry(3, 24, 16); mv.onShapeChange();
    assert.equal(render.gpuMesh.geometry.attributes.aSideN.count, render.gpuMesh.geometry.attributes.position.count);
  });

  test('going to VOLUME lets go of the shader modes too, and a mode nobody knows is SURFACE', () => {
    const { mv, render, U } = stage();
    for (const go of [() => mv.setVolumeFormula('twist'), () => mv.setVolumeFn(() => ({ dx: 0, dy: 0, dz: 0 })), () => mv.setMode('volume')]) {
      mv.setMode('surface'); mv.setMode('kaleido'); assert.equal(U.uSides.value, 2);
      go(); assert.equal(U.uSides.value, 0); assert.equal(render.bodyReading, null);
    }
    mv.setMode('constructor'); assert.equal(mv._mode, 'surface');
  });

  test('a formula after a shader mode starts at once: no frame of a bare body in the last field\'s colours', () => {
    const { mv, width } = stage();
    mv._worker = { postMessage() {} }; mv._workerReady = true; mv._workerAnswered = true;   // one that is slow to answer
    mv.setMode('sides'); mv.setFormula('trigonometry', 'sinCos'); mv.tick(0.1); const w = width(); assert.ok(w > 2.6);
    mv.deactivate(); assert.ok(near(width(), 2.5));
    mv.setFormula('trigonometry', 'sinCos'); mv.tick(0.1); assert.ok(near(width(), w, 1e-3), `${width()}`);
  });

  test('the vertex program and six-sides.js say the same', () => {
    const vs = fs.readFileSync(new URL('../src/shaders.js', import.meta.url), 'utf8');
    const fn = vs.slice(vs.indexOf('vec3 sidesField('), vs.indexOf('void main(){')).replace(/\s+/g, ' ');
    assert.ok(fn.includes(`max(abs(n) - ${String(SIDE_EDGE).replace('0.', '.')}, 0.)`));
    // x side, y side, z side: where each reads the formula.
    assert.ok(fn.includes('i == 0 ? vec2(p.z * s.x, p.y) : i == 1 ? vec2(p.x, p.z * s.y) : vec2(p.x, p.y * s.z)'));
    assert.ok(fn.includes('float deep = h < 0. && uSideCap < 1e6 ? -uSideCap * tanh(-h / uSideCap) : h;'));
    assert.ok(fn.includes('return mix(dir * deep, abs(dir) * h, uSideThin);'));
    assert.ok(fn.includes('h = (i == 0 ? uSideThin.x : i == 1 ? uSideThin.y : uSideThin.z) > .5 ? h : deep;'));
    assert.ok(fn.includes('min(1., l) / (w.x + w.y + w.z)'));
  });
});
