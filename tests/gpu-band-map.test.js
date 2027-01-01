// tests/gpu-band-map.test.js
// The shader modes' character map, and equalisation by surface area.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { buildBandMap, buildVertexAreas, ANALYSIS_GRID } from '../src/band-map.js';
import { MODE_GLSL, GpuBandMap } from '../src/gpu-band-map.js';
import { VS } from '../src/shaders.js';

describe('surface area per vertex', () => {
  test('sums to the area of the surface, indexed or not', () => {
    const quad = new Float32Array([0,0,0, 2,0,0, 2,0,3, 0,0,3]);
    const sum = a => a.reduce((x, y) => x + y, 0);
    assert.ok(Math.abs(sum(buildVertexAreas(quad, [0,1,2, 0,2,3])) - 6) < 1e-5);
    assert.ok(Math.abs(sum(buildVertexAreas(quad.slice(0, 9), null)) - 3) < 1e-5);
  });
  test('no surface is null, not zeros', () => {
    assert.equal(buildVertexAreas(new Float32Array(9), null), null);
  });
  test('bands share the weight; the vertex count alone does not', () => {
    // Vertices crowd toward x = -3.5, as they do at a pole.
    const n = 4000, x = new Float32Array(n), z = new Float32Array(n), w = new Float32Array(n);
    for (let i = 0; i < n; i++) { const t = (i + .5) / n; x[i] = -3.5 + 7 * t * t; w[i] = t; }
    const g = ANALYSIS_GRID, f = new Float32Array(g * g);
    for (let j = 0; j < g; j++) for (let i = 0; i < g; i++) { const q = i / (g - 1); f[j * g + i] = Math.sin(40 * q * q); }
    const W = w.reduce((a, b) => a + b, 0);
    const off = u => { const h = new Float64Array(8); u.forEach((v, i) => { h[Math.min(7, Math.floor(v * 8))] += w[i] / W; });
      return h.reduce((a, c) => a + Math.abs(c - 1 / 8), 0) / 2; };
    const counted = buildBandMap(f, g, 3.5, { x, z, R: 3.5 }), weighted = buildBandMap(f, g, 3.5, { x, z, R: 3.5, w });
    assert.ok(off(weighted.u) < off(counted.u) / 2, `${off(weighted.u)} vs ${off(counted.u)}`);
  });
});

describe('the shader modes use the shared law', () => {
  test('the ladder is taken whole from the shipped program', () => {
    assert.ok(VS.includes(MODE_GLSL));
    assert.match(MODE_GLSL, /float computeMode\(/);
    assert.match(MODE_GLSL, /mode==36/);
  });
  test('without float targets the in-shader layout stays', () => {
    const warn = console.warn; console.warn = () => {};
    try {
      const m = new GpuBandMap({ getRenderTarget: () => null, setRenderTarget() {}, render() {}, readRenderTargetPixels() {} });
      const p = new Float32Array([0,0,0, 1,0,0, 0,0,1]);
      const geo = { uuid: 'a', index: null, attributes: { position: { count: 3, array: p, getX: i => p[i*3], getZ: i => p[i*3+2] } },
        setAttribute() { assert.fail('wrote a map it does not have'); }, deleteAttribute() {} };
      m.sync(geo, 0, 0, 3.5);
      assert.equal(m._failed, true);
    } finally { console.warn = warn; }
  });
});
