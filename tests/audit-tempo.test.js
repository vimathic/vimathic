// The tempo, and what is timed by it. The track that ships with the app is a
// steady 122; the old estimate, a mean distance between bass hits, read 190-290.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { TempoTracker } from '../src/tempo.js';
import { AudioEngine } from '../src/audio.js';
import { ClipPlayer } from '../src/ui/clip-player.js';
import { tidyGlsl } from '../src/glsl-tidy.js';
import { PresetMixin } from '../src/ui/presets.js';
import { keepAwake } from '../src/keep-awake.js';

// Sixteen parts: the spectrum jumps where a pattern has a hit and falls after it.
const BASS = [0, 20], MID = [60, 200], HIGH = [300, 500];
function play(t, bpm, rows, { seconds = 20, hz = 60, from = 0 } = {}) {
  const step = 60 / bpm / 4, bytes = new Uint8Array(512), heard = [];
  for (let i = 0; i < seconds * hz; i++) {
    const s = i / hz, n = Math.floor(s / step), age = s - n * step;
    bytes.fill(40);
    for (const [[lo, hi], p, loud] of rows) if (p[n % 16] === 'x')
      for (let k = lo; k < hi; k++) bytes[k] += loud * Math.exp(-age / 0.06);
    t.push(bytes, from + s * 1000);
    heard.push(t.bpm);
  }
  return heard;
}
const HOUSE = [[BASS, 'x...x...x...x...', 150], [MID, '....x.......x...', 90], [HIGH, '..x...x...x...x.', 60]];
// A bass line between the kicks: what the old estimate counted as beats.
const BUSY = [[BASS, 'x.xxx.xxx.xxx.xx', 120], [MID, '....x.......x...', 90], [HIGH, 'x.x.x.x.x.x.x.x.', 50]];

describe('the tempo is the period the music repeats with', () => {
  for (const [bpm, rows, name] of [[128, HOUSE, 'house'], [110, HOUSE, 'house'], [122, BUSY, 'busy bass'], [140, BUSY, 'busy bass']])
    for (const hz of [30, 60, 144]) test(`${name}, ${bpm}, at ${hz} frames a second`, () => {
      const t = new TempoTracker(); play(t, bpm, rows, { hz });
      assert.ok(Math.abs(t.bpm / bpm - 1) < 0.01, `heard ${t.bpm.toFixed(1)}`);
    });

  test('the answer comes within seven seconds', () => {
    const heard = play(new TempoTracker(), 122, BUSY, { seconds: 7 });
    assert.ok(Math.abs(heard.at(-1) - 122) < 2, `${heard.at(-1)}`);
  });

  test('a steady sound has none', () => {
    const t = new TempoTracker(), b = new Uint8Array(512).fill(90);
    for (let i = 0; i < 1200; i++) t.push(b, i * 1000 / 60);
    assert.equal(t.bpm, 0);
  });

  test('a faster track is followed, a hidden tab does not lose it', () => {
    const t = new TempoTracker(); play(t, 110, HOUSE);
    play(t, 110, HOUSE, { from: 60000, seconds: 1 });
    assert.ok(Math.abs(t.bpm - 110) < 1.2);
    play(t, 128, HOUSE, { from: 61000, seconds: 25 });
    assert.ok(Math.abs(t.bpm - 128) < 1.3, `${t.bpm}`);
  });

  test('the engine feeds it, and another track starts it again', () => {
    const e = new AudioEngine();
    e.audioBuffer = {}; e.fftData = new Uint8Array(512);
    const own = e.tempo.push.bind(e.tempo); let n = 0;
    e.tempo.push = (...a) => { n++; own(...a); };
    e._trackTempo(0); e.tempo.bpm = 97; e._trackTempo(16);
    assert.equal(e.estimatedBpm, 97);
    e.audioBuffer = {}; e._trackTempo(32);
    assert.equal(e.tempo.bpm, 0); assert.equal(e.estimatedBpm, 97, 'the old value stands until there is a new one'); assert.equal(n, 3);
  });
});

describe('eight bars are eight bars', () => {
  function clip(bars) {
    globalThis.document ??= { addEventListener() {}, visibilityState: 'visible' };
    const c = new ClipPlayer({ audio: { estimatedBpm: 120 }, render: { _tDurShape: 400 }, _loadPresetList: () => [{ name: 'a', state: {} }], applyState: () => true });
    c.barsMode = bars; c.barsCount = 8; c.setSteps([{ name: 'a', holdMs: 5000 }]);
    return c;
  }
  function firstTimers(c, late) {
    const real = [globalThis.setTimeout, performance.now], out = []; let now = 1000, due = null;
    performance.now = () => now; globalThis.setTimeout = (fn, ms) => { due = fn; out.push(ms); return 0; };
    try { c.play(); now += out[0] + late; due(); } finally { [globalThis.setTimeout, performance.now] = real; c.stop(); }
    return out;
  }
  test('with the morph inside, and a late timer made up for', () => assert.deepEqual(firstTimers(clip(true), 30), [16000, 15970]));
  test('a computer that slept does not race through the steps', () => assert.deepEqual(firstTimers(clip(true), 60000), [16000, 16000]));
  test('a round of steps is as long as it will take: bars alone, seconds with their morph', () => {
    const c = clip(true); c.setSteps([{ name: 'a' }, { name: 'a' }]);
    assert.equal(c.lengthMs(), 32000);
    const s = clip(false); s.setSteps([{ name: 'a', holdMs: 5000 }, { name: 'a', holdMs: 3000 }]);
    assert.equal(s.lengthMs(), 9600);
  });
  test('a film may start the first morph early: its bars still begin on the film\'s first frame', () => {
    const real = [globalThis.setTimeout, performance.now]; let wait = null;
    performance.now = () => 1000; globalThis.setTimeout = (fn, ms) => { wait = ms; return 0; };
    const c = clip(true);
    try { c.play(0, 1800); } finally { [globalThis.setTimeout, performance.now] = real; c.stop(); }
    assert.equal(wait, 16800);
  });
  test('control: seconds are still counted after the morph', () => assert.deepEqual(firstTimers(clip(false), 30), [5800, 5800]));
});

describe('a GIF lasts as long as what it shows', () => {
  // The part of the recorder that decides it, without a canvas.
  const run = async (gaps, { beats = false } = {}) => {
    globalThis.self ??= globalThis;
    const { GifRecorder } = await import('../src/recorder.js');
    const r = Object.create(GifRecorder.prototype), real = performance.now; let now = 0;
    Object.assign(r, { _frameDelay: 70, _slotZero: 0, _slot: 0, _frameBudget: 1000, _gif: { frames: [] } });
    performance.now = () => now;
    try { for (const g of gaps) { r._holdLastFrame(); r._gif.frames.push({ delay: 70 }); now += g; } r._holdLastFrame(); }
    finally { performance.now = real; }
    return { total: r._gif.frames.reduce((a, f) => a + f.delay, 0), now, delays: r._gif.frames.map(f => f.delay), left: r._frameBudget };
  };
  test('an even take keeps even delays', async () => {
    assert.deepEqual(new Set((await run([71, 69, 73, 67, 70, 72])).delays), new Set([70]));
  });
  test('missed slots are held, and come off the budget', async () => {
    const { total, now, left } = await run([140, 150, 145, 300, 70, 139]);
    assert.ok(Math.abs(total - now) <= 70, `${total} ms of GIF for ${now} ms of music`);
    assert.equal(1000 - left + 6, total / 70);
  });
});

describe('smaller finds of the third audit', () => {
  test('a damaged preset list is an empty one', () => {
    const had = globalThis.localStorage;
    try {
      for (const [raw, n] of [['null', 0], ['{}', 0], ['[null,{"name":"a"},3]', 1], ['oops', 0]]) {
        Object.defineProperty(globalThis, 'localStorage', { value: { getItem: () => raw }, configurable: true, writable: true });
        assert.equal(PresetMixin._loadPresetList().length, n, raw);
      }
    } finally { Object.defineProperty(globalThis, 'localStorage', { value: had, configurable: true, writable: true }); }
  });

  test('TIDY leaves case labels and unsigned numbers whole', () => {
    assert.equal(tidyGlsl('case 1: y = 2; break;').text, 'case 1: y = 2.0; break;');
    assert.equal(tidyGlsl('uint m = 4; y = 4;').text, 'uint m = 4; y = 4.0;');
  });

  test('the screen is held while music plays, and let go after', async () => {
    const timer = globalThis.setInterval; globalThis.setInterval = () => 0;
    try {
    let playing = true, held = 0;
    const doc = { visibilityState: 'visible', addEventListener() {} };
    const nav = { wakeLock: { request: async () => { held++; return { released: false, release: async () => { held--; } }; } } };
    const look = keepAwake(() => playing, { nav, doc, every: 1e6 });
    await look(); await look(); assert.equal(held, 1);
    playing = false; await look(); assert.equal(held, 0);
    playing = true; doc.visibilityState = 'hidden'; await look(); assert.equal(held, 0);
    assert.doesNotThrow(keepAwake(() => true, { nav: {}, doc }));
    } finally { globalThis.setInterval = timer; }
  });
});
