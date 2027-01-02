// Found in the fourth audit: eight solutions jumped back to their beginning in one
// frame, and buttons built in code were as wide as the panel.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from 'three';
import { MathVisualizer } from '../src/math-visualizer.js';
import { MATH_COLLECTIONS } from '../src/math-collections.js';

const read = p => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const entries = Object.entries(MATH_COLLECTIONS).flatMap(([c, v]) => Object.entries(v.formulas ?? v).map(([k, f]) => [c, k, f])).filter(e => typeof e[2]?.f === 'function');
const replaying = entries.filter(e => e[2].replay);

describe('a solution that plays again does not jump to its beginning', () => {
  test('every entry that folds its time says how often, and the same number', () => {
    // From the source: some entries are wrapped, and their f no longer shows it.
    const said = [], folds = []; let period = null;
    for (const line of read('src/math-collections.js').split('\n')) {
      if (/^    \w+: \{/.test(line)) period = null;
      const r = /^      replay: (\d+),/.exec(line), m = /replayTime\(t, (\d+)\)/.exec(line);
      if (r) said.push(period = +r[1]);
      if (m) { folds.push(+m[1]); assert.equal(period, +m[1], line.trim()); }
    }
    assert.equal(said.length, folds.length);
    assert.equal(replaying.length, 8);
  });

  const worst = (c, k, f, mode, seamed) => {
    const real = performance.now; let now = 0; performance.now = () => now;
    try {
      const mesh = new THREE.Mesh(new THREE.SphereGeometry(3, 24, 24));
      const viz = new MathVisualizer({ U: { uMathMode: { value: 0 }, uMorphProgress: { value: 1 } }, gpuMesh: mesh, modelMeshes: [], vizMode: 'surface' },
        { bass: 0, mid: 0, treble: 0, amp: 1, waveInt: 1, beatInt: 0 });
      viz.onShapeChange(); viz.setFormula(c, k); viz.setMode(mode); viz._blendActive = false;
      if (!seamed) viz._replay = 0;
      const p = mesh.geometry.attributes.position.array; let was = null, top = 0;
      // Two seconds of frames around the seam, on the app's own clock of 0.48 a second.
      for (let i = -60; i < 60; i++) {
        now += 1000 / 60; viz.tick(f.replay + i * 0.008);
        if (was) for (let j = 0; j < p.length; j++) top = Math.max(top, Math.abs(p[j] - was[j]));
        was = Float32Array.from(p);
      }
      return top;
    } finally { performance.now = real; }
  };
  for (const mode of ['surface', 'collapse']) for (const [c, k, f] of replaying)
    test(`${k}, ${mode}`, () => {
      const jump = worst(c, k, f, mode, false), now = worst(c, k, f, mode, true);
      assert.ok(now < jump * 0.35 || now < 0.02, `${jump.toFixed(3)} a frame before, ${now.toFixed(3)} now`);
    });
});

describe('the panel fits its contents', () => {
  test('a button in a row that will not shrink says how wide it is', () => {
    for (const p of ['src/ui/presets.js', 'src/ui/modals.js'])
      for (const m of read(p).matchAll(/(\w+[Bb]tn)\.style\.cssText\s*=\s*([\s\S]*?);\s*\n/g))
        if (/flex-shrink:0|flex:0 0/.test(m[2])) assert.match(m[2], /[;' ]width:/, `${p}: ${m[1]} is 100% wide by the rule for every button`);
  });
  test('no window is taller than the screen', () => {
    const html = read('index.html');
    const rule = /([^}\n]*)\{ max-height:96%; \}/.exec(html)[1];
    for (const id of html.matchAll(/<div id="([\w-]+-box)"/g)) assert.ok(rule.includes('#' + id[1]), id[1]);
  });
});
