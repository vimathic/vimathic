// tests/camera-clock.test.js — a camera preset moves at one speed on every screen.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { CameraSystem, CP_PRESETS } from '../src/camera.js';

const make = code => {
  const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 800); camera.position.set(0, 3, 7);
  const cam = new CameraSystem(camera, { target: new THREE.Vector3(), update() {} }, { autoRotRadius: 7 });
  cam.setCamPhysics('moon');
  if (code) cam.loadScript(code);
  return cam;
};
/** Where the camera is after `sec` seconds at `hz`, and how far each frame moved it. */
const run = (hz, sec, code, jitter = 0) => {
  const cam = make(code), moves = []; let was = cam.camera.position.clone();
  for (let i = 1; i <= hz * sec; i++) {
    const t = i / hz * 0.48, j = jitter * (i % 2 ? 1 : -1);
    cam.advance(1 / hz + j, () => (code ? cam.runScript(t, 0.3, 0.2, 0.1, 0) : cam.updatePhysics(t, 0.3)));
    moves.push(cam.camera.position.distanceTo(was)); was = cam.camera.position.clone();
  }
  return { cam, moves, at: cam.camera.position };
};
const ROLLER = CP_PRESETS.find(p => /Roller/.test(p.name)).code;

describe('the camera keeps its own time', () => {
  test('a script and the built-in physics end up in one place at 30, 60, 75, 120, 144 and 240 Hz', () => {
    for (const code of [ROLLER, null]) {
      const want = run(60, 10, code).at;
      for (const hz of [30, 75, 120, 144, 240]) assert.ok(run(hz, 10, code).at.distanceTo(want) < 0.02, `${hz} Hz: ${run(hz, 10, code).at.distanceTo(want)}`);
    }
  });
  test('control — one call per frame, as it was, does not', () => {
    const cam = make(ROLLER); for (let i = 0; i < 1200; i++) cam.runScript(i / 120 * 0.48, 0.3, 0.2, 0.1, 0);
    assert.ok(cam.camera.position.distanceTo(run(60, 10, ROLLER).at) > 1);
  });
  test('on a 60 Hz screen it is one call per frame and no blending, jitter included', () => {
    const cam = make(ROLLER); for (let i = 1; i <= 600; i++) cam.runScript(i / 60 * 0.48, 0.3, 0.2, 0.1, 0);
    for (const j of [0, 0.0012]) assert.deepEqual(run(60, 10, ROLLER, j).at.toArray(), cam.camera.position.toArray());
  });
  test('faster screens glide: no frame stands still while the next one jumps', () => {
    for (const hz of [75, 120, 144, 240]) {
      const m = run(hz, 4, ROLLER).moves.slice(10);
      for (let i = 1; i < m.length; i++) assert.ok(Math.abs(m[i] - m[i - 1]) < 0.15 * m[i], `${hz} Hz, frame ${i}: ${m[i - 1]} → ${m[i]}`);
    }
  });
  test('a flip between two steps is kept, and letting go starts afresh', () => {
    const cam = make('ctx.cam.x += 0.01;');
    for (let i = 0; i < 9; i++) cam.advance(1 / 120, () => cam.runScript(0, 0, 0, 0, 0));
    cam.camera.position.z = -50;
    for (let i = 0; i < 9; i++) cam.advance(1 / 120, () => cam.runScript(0, 0, 0, 0, 0));
    assert.ok(Math.abs(cam.camera.position.z + 50) < 1e-9);
    assert.ok(Math.abs(cam.camera.position.x - 0.09) < 1e-9, `${cam.camera.position.x}`);
    cam.rest(); cam.camera.position.set(1, 2, 3); cam.advance(1 / 60, () => {});
    assert.deepEqual(cam.camera.position.toArray(), [1, 2, 3]);
  });
});
