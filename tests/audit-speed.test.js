// tests/audit-speed.test.js — what the speed audit changed, held to what it must
// not change: the picture. And the defects it turned up on the way.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from 'three';
globalThis.requestAnimationFrame ??= () => 0;
const { MATH_COLLECTIONS, getFormula, generateSurfaceFromFormula, generateCollapseScalarField, collapseChart, vertexNormals } = await import('../src/math-collections.js');
const { inlineWorker, inlineScreen, WORKER_SOURCE_ID, SCREEN_SOURCE_ID } = await import('../plugins/vimathic-inline-worker.js');
const read = f => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');

describe('a remembered number is the number', () => {
  const P = { amp: 0.8, freq: 1.3, comp: 0.62 };
  test('all 192: the order vertices are asked in, and what was asked before, change nothing', () => {
    for (const [c, { formulas }] of Object.entries(MATH_COLLECTIONS)) for (const k of Object.keys(formulas)) {
      const { f } = getFormula(c, k), at = [];
      for (let i = 0; i < 40; i++) at.push([Math.sin(i * 7.1) * 3.5, Math.cos(i * 3.3) * 3.5]);
      // Two frames at one clock: the heavy entries rebuild on the clock by design.
      const first = at.map(([x, z]) => f(x, z, 4.2, P));
      const back = at.slice().reverse().map(([x, z]) => f(x, z, 4.2, P)).reverse();
      assert.deepEqual(back, first, `${c}/${k}`);
    }
  });
  test('each of t, freq and comp still reaches the columns that read it', () => {
    const g = (k, p, t) => generateSurfaceFromFormula(MATH_COLLECTIONS.fourierSeries.formulas[k].f, { ...P, ...p }, 21, 3.5, t);
    const differ = (a, b) => a.some((v, i) => Math.abs(v - b[i]) > 1e-4);
    assert.ok(differ(g('squareWave', {}, 1), g('squareWave', {}, 2)));
    assert.ok(differ(g('squareWave', {}, 1), g('squareWave', { freq: 2 }, 1)));
    assert.ok(differ(g('squareWave', { comp: 0.9 }, 1), g('squareWave', { comp: 0.1 }, 1)));
  });
  test('the wavelet is still the 64-node sum it was', () => {
    const f = MATH_COLLECTIONS.integralTransforms.formulas.continuousWavelet.f;
    for (const [x, z, t] of [[1.1, -2, 0], [-3.2, 0.4, 5], [0.7, 3.5, 31]]) {
      const b = x * P.freq, a = 0.1 + (z + 3.5) / 7 * 2, h = 10 / 64;
      let v = 0;
      for (let i = 0; i < 64; i++) { const xi = -5 + (i + 0.5) * h; v += Math.sin((b + a * xi) * (2 + P.comp) * 2 + t) * Math.exp(-xi * xi / 2) * Math.cos(5 * xi) * h; }
      assert.ok(Math.abs(f(x, z, t, P) - v * Math.sqrt(a) * P.amp * 0.15) < 1e-12);
    }
  });
  test('the winding number does not blink at the contour as the clock turns', () => {
    const f = MATH_COLLECTIONS.complexNumbers.formulas.windingNumber.f, seen = new Set();
    for (let t = 0; t < 20; t += 0.37) seen.add(f(0.998 * 2, 0, t, { amp: 1, freq: 1, comp: 0.5 }));
    assert.equal(seen.size, 1); assert.ok([...seen][0] > 0.1);
  });
  test('a chart handed in is the chart worked out', () => {
    const base = Float32Array.from({ length: 300 }, (_, i) => Math.sin(i * 1.7) * 2), f = getFormula('fractals', 'mandelbrot').f;
    assert.deepEqual(generateCollapseScalarField(f, P, base, 1, collapseChart(base)), generateCollapseScalarField(f, P, base, 1));
  });
  test('normals: three.js to the bit, with an index and without', () => {
    for (const g of [new THREE.SphereGeometry(2, 20, 14), new THREE.BoxGeometry(2, 3, 1, 5, 4, 3), new THREE.TorusKnotGeometry(1, 0.3, 40, 8).toNonIndexed()]) {
      const p = g.attributes.position; for (let i = 0; i < p.count; i++) p.setY(i, p.getY(i) + Math.sin(i) * 0.1);
      const want = g.clone(); want.computeVertexNormals(); vertexNormals(g);
      assert.deepEqual(g.attributes.normal.array, want.attributes.normal.array);
    }
  });
});

describe('the worker serves every mode, from wherever the page was opened', () => {
  const wait = [];
  globalThis.self ??= globalThis; globalThis.postMessage = m => wait.push(m);
  test('collapse and volume come back as the main thread would have made them', async () => {
    await import('../src/math-worker.js');
    const say = data => self.onmessage({ data });
    const base = Float32Array.from({ length: 300 }, (_, i) => Math.cos(i * 2.3) * 2), audioParams = { amp: 0.7, freq: 1.2, comp: 0.6 };
    say({ type: 'setFormula', collectionId: 'fractals', formulaKey: 'mandelbrot' });
    say({ type: 'tick', mode: 'collapse', time: 1, audioParams, gen: 1 });
    assert.equal(wait.length, 0, 'no body yet, nothing to answer with');
    say({ type: 'body', base });
    say({ type: 'tick', mode: 'collapse', time: 1, audioParams, gen: 7 });
    assert.deepEqual(wait[0].hf, generateCollapseScalarField(getFormula('fractals', 'mandelbrot').f, audioParams, base, 1));
    assert.equal(wait[0].gen, 7); assert.equal(wait[0].mode, 'collapse');
    say({ type: 'tick', mode: 'volume', volumeKey: 'twist', time: 1, audioParams, gen: 8 });
    assert.equal(wait[1].hf.length, 300); assert.ok(wait[1].hf.some(v => v !== 0));
    say({ type: 'tick', mode: 'volume', volumeKey: 'constructor', time: 1, audioParams, gen: 9 });
    assert.equal(wait.length, 2, 'not a formula of the catalogue');
  });
  test('the page carries the worker once, inside the body, and a hostile one stops the build', () => {
    const page = '<html><body><p></p></body></html>\n<!-- notices -->', out = inlineWorker(page, 'self.onmessage=()=>{}');
    assert.match(out, new RegExp(`<script type="text/plain" id="${WORKER_SOURCE_ID}">self\\.onmessage=\\(\\)=>\\{\\}</script>\\n</body>`));
    assert.equal(inlineWorker(out, 'x'), out);
    assert.throws(() => inlineWorker(page, 'a="</script>"')); assert.throws(() => inlineWorker('<p>', 'x'));
    assert.ok(read('src/math-visualizer.js').includes(`'${WORKER_SOURCE_ID}'`));
  });
});

test('the second screen travels inside the page and comes out the page it was', () => {
  const page = read('second-screen.html'), out = inlineScreen('<html><body></body></html>', page);
  const text = out.slice(out.indexOf('>', out.indexOf(`id="${SCREEN_SOURCE_ID}"`)) + 1, out.indexOf('</script>'));
  assert.equal(text.replaceAll('<\\/', '</'), page.replace(/<!--[\s\S]*?-->/g, ''));
  assert.ok(read('src/outputs.js').includes(`'${SCREEN_SOURCE_ID}'`));
});

describe('found on the way', () => {
  test('every drawn frame gets its own clock', () => {
    const main = read('src/main.js'), at = main.indexOf('render.updateUniforms(time, audio);');
    assert.ok(at > 0); assert.match(main.slice(main.lastIndexOf('\n', at), at), /^\n  $/, 'it is behind a condition again');
  });
  test('screen audio is asked for with a picture, and teardown waits for the page to go', () => {
    assert.doesNotMatch(read('src/audio.js'), /getDisplayMedia\(\{\s*video: false/);
    assert.match(read('src/main.js'), /addEventListener\('pagehide', e => \{\s*if \(e\.persisted\) return;\s*audio\.dispose/);
  });
  test('a flac the system has no type for is taken; a text file without one is not', async () => {
    const { AudioEngine } = await import('../src/audio.js');
    const e = Object.assign(Object.create(AudioEngine.prototype), { playlist: [], trackIdx: 0, cb: { onPlaylistChange() {} } });
    e.addFiles([{ name: 'a.flac', type: '' }, { name: 'b.txt', type: '' }, { name: 'c.mp3', type: 'audio/mpeg' }]);
    assert.deepEqual(e.playlist.map(t => t.name), ['a', 'c']);
  });
});
