// tests/sound-shape.test.js — CYMATICS: the embedding, its delay, its settings.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { embed, firstZeroLag, windThread, measurePath, SoundShape } from '../src/sound-shape.js';
import { cleanSoundSettings, randomLook, SOUND_DEFAULTS, SOUND_LOOKS, SOUND_CHOICES } from '../src/sound-settings.js';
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
  test('every ready look and every random one is a real setting', () => {
    for (const { name, ...look } of SOUND_LOOKS) {
      const got = cleanSoundSettings(look);
      for (const k of Object.keys(look)) assert.equal(got[k], look[k], `${name}: ${k}`);
    }
    let x = 3; const rand = () => (x = x * 16807 % 2147483647) / 2147483647;
    for (let i = 0; i < 200; i++) {
      const look = randomLook(rand), got = cleanSoundSettings(look);
      for (const k of Object.keys(look)) assert.equal(got[k], look[k], k);
      assert.ok(!('low' in look || 'size' in look || 'light' in look), 'R took something that is the operator\'s');
    }
  });
  test('the last voice cannot be switched off', () => {
    assert.equal(cleanSoundSettings({ low: false, mid: false, high: false }).low, true);
  });
  test('a switch under STOP MOTION is a cut, and gives the sky and the trail back', () => {
    const mk = () => ({ kids: new Set(), add(o) { this.kids.add(o); } });
    const scene = mk(), stars = {}, glow = [];
    const r = { scene, stars, renderPass: { scene }, afterimagePass: { enabled: true, uniforms: { damp: { value: 0.93 } } },
      setAfterglow(on, d) { glow.push([on, d]); this.afterimagePass.enabled = on; } };
    const m = new SoundShape(r, {});
    m.scene = mk(); m.layers = [];
    m.set({ on: true });
    assert.equal(r.renderPass.scene, m.scene); assert.ok(m.scene.kids.has(stars));
    m._trail(false); assert.equal(r.afterimagePass.enabled, false);
    m.set({ on: false });
    assert.equal(r.renderPass.scene, m.scene, 'the thread is still winding back');
    m.snap();
    assert.equal(r.renderPass.scene, scene); assert.ok(scene.kids.has(stars));
    assert.deepEqual(glow.at(-1), [true, 0.93], 'the smoke of PTS lost its trail');
  });
  test('presets carry the mode, and a formula preset leaves it', () => {
    const src = fs.readFileSync(new URL('../src/ui/presets.js', import.meta.url), 'utf8');
    assert.match(src, /soundShape: \{ \.\.\.this\.soundShape\.settings \}/);
    assert.match(src, /setSoundShape\?\.\(\{ on: false \}\)/);
  });
});

describe('the thread on the body', () => {
  const ball = () => { const v = []; for (let i = 0; i < 40; i++) for (let j = 0; j < 40; j++) {
    const a = Math.PI * i / 39, b = 2 * Math.PI * j / 40; v.push(2 * Math.sin(a) * Math.cos(b), 2 * Math.cos(a), 2 * Math.sin(a) * Math.sin(b)); } return v; };
  test('it lies on the body and does not jump across it', () => {
    const p = windThread(ball(), 2000);
    let far = 0;
    for (let i = 1; i < 2000; i++) far = Math.max(far, Math.hypot(p[i*3]-p[i*3-3], p[i*3+1]-p[i*3-2], p[i*3+2]-p[i*3-1]));
    assert.ok(radii(p).every(r => r < 2.001 && r > 1.6));
    assert.ok(far < 1.2, `a jump of ${far} on a body 4 wide`);
  });
  test('nothing to wind is null', () => {
    assert.equal(windThread([0, 0, 0], 10), null);
    assert.equal(windThread([NaN, 0, 0, 1, 1, 1, 2, 2, 2], 10), null);
    assert.equal(windThread(new Float32Array(30), 10), null);
  });
  test('a path is measured as it is drawn', () => {
    assert.deepEqual(measurePath([0, 0, 0, 3, 4, 0]), { len: 5, rms: Math.sqrt(12.5) });
  });
});

describe('the hand on the plate', () => {
  const src = f => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
  test('T and F are on the buttons, in main.js and in both documents', () => {
    assert.match(src('index.html'), /id="snd-touch"[^>]*\(T\)/); assert.match(src('index.html'), /id="snd-fresh"[^>]*\(F\)/);
    assert.match(src('src/main.js'), /key === 'f'\) \{ ui\.freshSand/); assert.match(src('src/main.js'), /key === 't'\) \{ ui\.toggleTouch/);
    for (const d of ['documents/cymatics.md', 'documents/hotkeys.md']) { assert.match(src(d), /<kbd>T<\/kbd>[^|\n]*touch/i); assert.match(src(d), /<kbd>F<\/kbd>[^|\n]*sand/i); }
  });
  test('every ready look of the plate says where the shaker is, or the last one would linger', () => {
    for (const l of SOUND_LOOKS.filter(l => l.view === 'plate')) assert.ok('driveX' in l && 'driveY' in l, l.name);
  });
});

describe('the panel, the page and the code name the same things', () => {
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const doc = fs.readFileSync(new URL('../documents/cymatics.md', import.meta.url), 'utf8');
  for (const k of ['fx', 'material', 'colour']) test(`#snd-${k} offers exactly the choices there are`, () => {
    const block = html.slice(html.indexOf(`<select id="snd-${k}"`)).split('</select>')[0];
    assert.deepEqual([...block.matchAll(/value="([^"]+)"/g)].map(m => m[1]).sort(), [...SOUND_CHOICES[k]].sort());
  });
  test('the drag keys in cymatics.md are the ones in controls.js', () => {
    const src = fs.readFileSync(new URL('../src/ui/controls.js', import.meta.url), 'utf8');
    const map = src.slice(src.indexOf('const _sndParams'), src.indexOf('const _dragParam'));
    const ids = { Thickness: 'sndWidth', 'Grain Size': 'sndWidth', 'Plate Size': 'sndPlate', 'Slow Wave': 'sndWave' };
    for (const [, name, key] of doc.matchAll(/^\| ([\w ]+) \| <kbd>(\w)<\/kbd> \|/gm)) {
      const id = ids[name] ?? `snd${name}`;
      assert.ok(map.includes(`'${key.toLowerCase()}': '${id}'`), `${name} on ${key}`);
    }
  });
});
