// tests/audit-shaders.test.js — the second half of the audit: shaders, imported
// models, and what the drawing modes leave on the card.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from 'three';
globalThis.requestAnimationFrame ??= () => 0;
const { RenderEngine } = await import('../src/render.js');
const { bakeModel, VS, FS } = await import('../src/shaders.js');
const read = f => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');

describe('an imported model is drawn in the stage\'s own units', () => {
  const slab = k => new THREE.Mesh(new THREE.BoxGeometry(2 * k, k / 10, 2 * k, 3, 1, 3));
  /** What ModelLoader does: fit to the stage, then bake. */
  const fit = m => { const g = new THREE.Group(); g.add(m); g.scale.setScalar(6 / new THREE.Box3().setFromObject(g).getSize(new THREE.Vector3()).x); return bakeModel(g); };
  const points = g => g.children[0].geometry.attributes.position.array;
  test('metres, centimetres and microns come out as the same vertices', () => {
    const want = points(fit(slab(1)));
    for (const k of [100, 1e-3]) points(fit(slab(k))).forEach((v, i) => assert.ok(Math.abs(v - want[i]) < 1e-5));
    assert.ok(Math.abs(Math.max(...want) - 3) < 1e-6);
  });
  test('a part turned by its node stands up in its own vertices, normals and all', () => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(6, 6)); m.rotation.x = -Math.PI / 2;
    const g = bakeModel(new THREE.Group().add(m)).children[0];
    assert.ok(Array.from(g.geometry.attributes.position.array).every((v, i) => i % 3 !== 1 || Math.abs(v) < 1e-6), 'flat on the ground');
    assert.ok(Math.abs(g.geometry.attributes.normal.getY(0) - 1) < 1e-6);
    assert.ok(g.matrix.equals(new THREE.Matrix4()));
  });
  test('packed integer coordinates are read, not clamped; a file with no surface is null', () => {
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(new Int16Array([0, 0, 0, 32767, 0, 0, 0, 0, 32767]), 3, true));
    const m = new THREE.Mesh(geo); m.scale.setScalar(5);
    assert.ok(Math.abs(bakeModel(new THREE.Group().add(m)).children[0].geometry.attributes.position.getX(1) - 5) < 1e-5);
    assert.equal(bakeModel(new THREE.Group()), null);
  });
  test('a file of many parts becomes one body, every triangle where it was', () => {
    const a = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1)), b = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1).toNonIndexed());
    b.position.x = 4; b.geometry.deleteAttribute('normal');
    const g = bakeModel(new THREE.Group().add(a, b)), geo = g.children[0].geometry;
    assert.equal(g.children.length, 1); assert.equal(geo.index.count, 72);
    geo.computeBoundingBox(); assert.deepEqual(geo.boundingBox.max.toArray(), [4.5, 0.5, 0.5]);
    assert.ok(Array.from(geo.index.array).slice(36).every(i => geo.attributes.position.getX(i) > 3));
  });
});

describe('a proxy gives back what it borrowed', () => {
  const body = () => { const g = new THREE.SphereGeometry(1, 6, 4); return g; };
  const stage = src => Object.assign(Object.create(RenderEngine.prototype), { gpuMesh: { geometry: src }, _ptsGeo: null, _wireLinesGeo: null });
  test('another body frees the last one\'s buffers, the same body does not', () => {
    const a = body(), b = body(), r = stage(a), g = r._pointsGeometry(a); let freed = null;
    g.addEventListener('dispose', () => { freed = g.attributes.position; });
    r._pointsGeometry(a); assert.equal(freed, null);
    r._pointsGeometry(b); assert.equal(freed, a.attributes.position, 'freed while it still held the old ones');
    assert.equal(g.attributes.position, b.attributes.position);
  });
  test('the band map reaches the points, and leaves with the body it was made for', () => {
    const a = body(), r = stage(a), g = r._pointsGeometry(a), map = new THREE.BufferAttribute(new Float32Array(a.attributes.position.count * 2), 2);
    a.setAttribute('aBandG', map); r.shareLateAttributes(); assert.equal(g.attributes.aBandG, map);
    a.deleteAttribute('aBandG'); r.shareLateAttributes(); assert.equal(g.attributes.aBandG, undefined);
    r.gpuMesh.geometry = body(); r.gpuMesh.geometry.setAttribute('aBandG', map); r.shareLateAttributes();
    assert.equal(g.attributes.aBandG, undefined, 'a proxy still wearing another body keeps out of it');
  });
});

test('the second mode and the second palette are worked out only during a change', () => {
  assert.match(VS, /uModeBlend > 0\. \? computeMode\(uModeNext, [^;]*\) : y;/);
  assert.match(FS, /uCMBlend > 0\. \? getColor\(uCMNext, t\) : c;/);
});
test('sound stopped by a call is started again, by PLAY and by coming back', () => {
  assert.match(read('src/audio.js'), /state !== 'running' && this\.audioCtx\.state !== 'closed'\) await this\.audioCtx\.resume/);
  assert.match(read('src/main.js'), /visibilitychange[\s\S]{0,200}ctx\.resume/);
});

describe('the planets keep the clock\'s time', () => {
  const sky = () => ({ currentShape: 'solar', solarGroup: {}, solarBelt: { rotation: { y: 0 } }, solarBeltRate: 0.01,
    solarPlanets: [{ a: 3, ecc: 0.2, theta: 0, peri: 0, n: 0.01, spin: 0.1, pivot: { rotation: {} }, holder: { position: {} }, tilt: { rotation: {} }, mesh: { rotation: { y: 0 } } }] });
  const after = hz => { const s = sky(); for (let i = 0; i < hz * 5; i++) RenderEngine.prototype.updateSolarSystem.call(s, 0.3, 1 / hz); return s; };
  test('five seconds are five seconds at 30, 120 and 144 Hz, and 60 Hz is as it was', () => {
    const was = sky(); for (let i = 0; i < 300; i++) RenderEngine.prototype.updateSolarSystem.call(was, 0.3);
    for (const hz of [30, 60, 120, 144]) {
      assert.ok(Math.abs(after(hz).solarPlanets[0].theta - was.solarPlanets[0].theta) < 0.01, `${hz}`);
      assert.ok(Math.abs(after(hz).solarBelt.rotation.y - was.solarBelt.rotation.y) < 1e-9);
    }
  });
});
