// The formulas the processor works out (192 of them, and VOLUME and COLLAPSE)
// used to write into the shape hidden behind an imported model: the model took
// the colour and stood still.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { MathVisualizer } from '../src/math-visualizer.js';
import { RenderEngine } from '../src/render.js';
import { bakeModel } from '../src/shaders.js';

const audio = { bass: 0, mid: 0, treble: 0, amp: 1, waveInt: 1, beatInt: 0 };
const copy = g => Float32Array.from(g.attributes.position.array);
const moved = (g, was) => { let d = 0; g.attributes.position.array.forEach((v, i) => { d = Math.max(d, Math.abs(v - was[i])); }); return d; };
const model = geo => bakeModel(new THREE.Group().add(new THREE.Mesh(geo))).children;
const ball = () => model(new THREE.SphereGeometry(3, 24, 16));

function stage() {
  const gpuMat = new THREE.MeshBasicMaterial();
  const r = { U: { uMathMode: { value: 0 }, uVHField: { value: 0 }, uMorphProgress: { value: 1 } }, vizMode: 'surface',
    gpuMat, gpuMesh: new THREE.Mesh(new THREE.SphereGeometry(3.5, 20, 20), gpuMat), gpuPtsProxy: null, modelMeshes: [], setVizModeGPU() {}, cb: {} };
  const viz = new MathVisualizer(r, audio);
  r.cb.onShapeChange = () => viz.onShapeChange();
  viz.onShapeChange();
  const put = m => RenderEngine.prototype.setExternalModel.call(r, m);
  const run = () => { viz._blendActive = false; for (let i = 1; i <= 4; i++) viz.tick(i * 0.1); };
  return { r, viz, put, run };
}
const arm = viz => viz.setFormula('integralTransforms', 'radonTransform');

describe('formulas worked out by the processor move an imported model', () => {
  for (const mode of ['surface', 'collapse', 'volume']) test(mode, () => {
    const { r, viz, put, run } = stage(), m = ball(), was = copy(m[0].geometry), shape = copy(r.gpuMesh.geometry);
    put(m); arm(viz); viz.setMode(mode); run();
    assert.ok(moved(m[0].geometry, was) > 0.01, 'the model stood still');
    assert.equal(moved(r.gpuMesh.geometry, shape), 0, 'the shape behind it was written to');
    assert.ok(m[0].geometry.attributes.position.array.every(Number.isFinite));
  });

  test('the colour reads the field itself', () => {
    const { r, viz, put, run } = stage(), m = ball();
    put(m); arm(viz); run();
    assert.equal(r.U.uVHField.value, 2);
    assert.ok(m[0].geometry.attributes.aField.array.some(v => v !== 0));
  });

  test('back to a shader formula: the model is as it came, normals too', () => {
    const { viz, put, run } = stage(), m = ball(), g = m[0].geometry, was = copy(g), n = Float32Array.from(g.attributes.normal.array);
    put(m); arm(viz); viz.setMode('collapse'); run(); viz.deactivate();
    assert.equal(moved(g, was), 0);
    assert.deepEqual(g.attributes.normal.array, n);
  });

  test('a shape under a field comes back as it was built', () => {
    const { r, viz, put, run } = stage(), shape = copy(r.gpuMesh.geometry);
    arm(viz); viz.setMode('collapse'); run();
    assert.ok(moved(r.gpuMesh.geometry, shape) > 0.01, 'CONTROL: the field is on the shape');
    put(ball());
    assert.equal(moved(r.gpuMesh.geometry, shape), 0);
    run(); put(null); viz.deactivate();
    assert.equal(moved(r.gpuMesh.geometry, shape), 0);
  });

  test('a shape changed behind the model does not freeze the field into it', () => {
    const { r, viz, put, run } = stage(), m = ball(), was = copy(m[0].geometry);
    put(m); arm(viz); viz.setMode('volume'); run();
    r.gpuMesh.geometry = new THREE.SphereGeometry(2, 9, 9); viz.onShapeChange();
    viz.deactivate();
    assert.equal(moved(m[0].geometry, was), 0);
  });

  test('COLLAPSE leaves no gap at a hard edge', () => {
    const { viz, put, run } = stage(), m = model(new THREE.BoxGeometry(4, 4, 4, 8, 8, 8)), g = m[0].geometry, was = copy(g);
    put(m); arm(viz); viz.setMode('collapse'); run();
    const at = new Map(), now = g.attributes.position.array;
    for (let i = 0; i < was.length; i += 3) {
      const k = was.slice(i, i + 3).join(), p = [...now.slice(i, i + 3)];
      if (!at.has(k)) at.set(k, p); else at.get(k).forEach((v, c) => assert.ok(Math.abs(v - p[c]) < 1e-5, k));
    }
    assert.ok(moved(g, was) > 0.01);
  });

  test('a rough model still sees the whole formula, a huge one does not cost a huge lattice', () => {
    const { viz, put } = stage();
    put(model(new THREE.BoxGeometry(4, 4, 4))); assert.equal(viz._gridSize, 96);
    assert.equal(viz._latticeFor(1e6), 200);
    put(null); assert.equal(viz._latticeFor(25921), 161, 'a shape keeps its own');
  });

  test('a file with three vertices a triangle is drawn with one a point', () => {
    const smooth = new THREE.SphereGeometry(3, 24, 16), soup = smooth.toNonIndexed(), a = model(soup)[0].geometry, tri = soup.attributes.position;
    assert.ok(a.attributes.position.count <= smooth.attributes.position.count);
    for (let i = 0; i < tri.count; i++) for (const c of ['getX', 'getY', 'getZ']) assert.ok(Math.abs(a.attributes.position[c](a.index.getX(i)) - tri[c](i)) < 1e-6, `${i}`);
  });
});
