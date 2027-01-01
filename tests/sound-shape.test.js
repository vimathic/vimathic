// tests/sound-shape.test.js — CYMATICS: the embedding, its delay, its settings.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { embed, firstZeroLag, cleanSoundSettings, SOUND_DEFAULTS, SoundShape } from '../src/sound-shape.js';
import fs from 'node:fs';

const SR = 44100;
const tone = (f, n = 8192) => Float32Array.from({ length: n }, (_, i) => Math.sin(2 * Math.PI * f * i / SR));
const radii = p => { const r = []; for (let i = 0; i < p.length; i += 3) r.push(Math.hypot(p[i], p[i + 1], p[i + 2])); return r; };

describe('the figure is the sound', () => {
  test('the measured delay is a quarter of the period', () => {
    const d = firstZeroLag(tone(440).slice(0, 2048), 120);
    assert.ok(Math.abs(d - SR / 440 / 4) < 1.5, `${d}`);
  });
  test('a tone repeats its own path; noise does not', () => {
    const f = 441, per = SR / f, n = 401;
    const turn = s => { // the same place one period later
      const a = embed(s, per * 2, 25, 1, new Float32Array(n * 3));
      let e = 0; const half = (n - 1) / 2;
      for (let i = 0; i < half; i++) e += Math.hypot(...[0, 1, 2].map(k => a[i * 3 + k] - a[(i + half) * 3 + k]));
      return e / half;
    };
    let x = 7; const noise = Float32Array.from({ length: 8192 }, () => (x = x * 16807 % 2147483647) / 1073741823.5 - 1);
    assert.ok(turn(tone(f)) < 0.01, `${turn(tone(f))}`);
    assert.ok(turn(noise) > 0.3);
  });
  test('turning the axes keeps every distance', () => {
    const s = tone(300), d = 20, n = 64, p = embed(s, 500, d, 1, new Float32Array(n * 3)), r = radii(p), end = s.length - 1;
    for (let i = 0; i < n; i += 9) {
      const t = end - 500 * (1 - i / (n - 1)), w = q => Math.sin(2 * Math.PI * 300 * q / SR);
      assert.ok(Math.abs(r[i] - Math.hypot(w(t), w(t - d), w(t - 2 * d))) < 1e-3);
    }
  });
  test('silence has no delay and no NaN', () => {
    assert.equal(firstZeroLag(new Float32Array(1024), 40), 0);
    assert.ok(embed(new Float32Array(1024), 400, 9, 1, new Float32Array(30)).every(Number.isFinite));
  });
});

describe('settings', () => {
  test('anything becomes a usable object', () => {
    assert.deepEqual(cleanSoundSettings(null), { ...SOUND_DEFAULTS });
    const s = cleanSoundSettings({ on: true, delay: 99, trail: 'x', size: NaN, style: '<b>', layout: 'row' });
    assert.deepEqual([s.on, s.delay, s.trail, s.size, s.style, s.layout], [true, 3, 1, 1, 'line', 'row']);
  });
  test('leaving gives the sky and the grid back to the formula scene', () => {
    const scene = { kids: new Set(), add(o) { this.kids.add(o); } }, stars = { isObject3D: true }, r = { scene, stars, renderPass: { scene } };
    const m = new SoundShape(r, {});
    m.scene = { kids: new Set(), add(o) { this.kids.add(o); } };
    m.set({ on: true }); assert.equal(r.renderPass.scene, m.scene); assert.ok(m.scene.kids.has(stars));
    m.set({ on: false }); assert.equal(r.renderPass.scene, scene); assert.ok(scene.kids.has(stars));
  });
  test('presets carry the mode, and a formula preset leaves it', () => {
    const src = fs.readFileSync(new URL('../src/ui/presets.js', import.meta.url), 'utf8');
    assert.match(src, /soundShape: \{ \.\.\.this\.soundShape\.settings \}/);
    assert.match(src, /setSoundShape\?\.\(\{ on: false \}\)/);
  });
});
