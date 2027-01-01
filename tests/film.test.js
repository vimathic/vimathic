// tests/film.test.js — FILM: time that waits, sound without a clock, the form.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { FilmClock } from '../src/film-clock.js';
import { FilmAnalyser, FilmBiquad, FilmContext, FilmFeed } from '../src/film-audio.js';
import { pickCodecs, filmSizeMb, parseTime, FILM_SIZES } from '../src/film-format.js';

function fakeWindow() {
  const w = { t: 1000, real: [], cleared: [], performance: { now() { return w.t; } }, Date: { now: () => 5_000_000 + w.t } };
  for (const k of ['setTimeout', 'setInterval', 'requestAnimationFrame']) w[k] = (fn, ms) => w.real.push([k, fn, ms]);
  for (const k of ['clearTimeout', 'clearInterval', 'cancelAnimationFrame']) w[k] = id => w.cleared.push(id);
  return w;
}

describe('the film clock', () => {
  test('time stands still between frames and moves by exactly what it is told', () => {
    const w = fakeWindow(), c = new FilmClock(w);
    c.install();
    w.t += 5000;                       // real time runs on
    assert.equal(w.performance.now(), 1000);
    c.advance(40);
    assert.equal(w.performance.now(), 1040);
  });
  test('timers fire in order, at their own time, and can set others', () => {
    const w = fakeWindow(), c = new FilmClock(w), log = [];
    c.install();
    const note = n => log.push([n, w.performance.now() - 1000]);
    w.setTimeout(note, 30, 'b'); w.setTimeout(() => { note('a'); w.setTimeout(note, 5, 'a2'); }, 10);
    const iv = w.setInterval(note, 20, 'i'); const dead = w.setTimeout(note, 1, 'x'); w.clearTimeout(dead);
    c.advance(45); w.clearInterval(iv); c.advance(100);
    assert.deepEqual(log, [['a', 10], ['a2', 15], ['i', 20], ['b', 30], ['i', 40]]);
  });
  test('a frame draws once, not what it asks for next', () => {
    const w = fakeWindow(), c = new FilmClock(w); let n = 0;
    c.install();
    const loop = () => { n++; w.requestAnimationFrame(loop); };
    loop(); c.frame(); c.frame();
    assert.equal(n, 3);
  });
  test('a callback that throws does not stop the film', () => {
    const w = fakeWindow(), c = new FilmClock(w), err = console.error; let ok = false;
    console.error = () => {};
    try { c.install(); w.setTimeout(() => { throw new Error('x'); }, 1); w.setTimeout(() => { ok = true; }, 2); c.advance(5); } finally { console.error = err; }
    assert.ok(ok);
  });
  test('handing back: time never goes backwards, and old ids still clear', () => {
    const w = fakeWindow(), c = new FilmClock(w), orig = w.setTimeout;
    c.install();
    const id = w.setTimeout(() => {}, 90_000);
    c.advance(60_000);
    c.restore();
    assert.ok(w.performance.now() >= 61_000);
    w.t += 10; assert.equal(w.performance.now(), 61_010);
    assert.equal(w.setTimeout, orig);
    assert.equal(w.real[0][2], 30_000, 'what was left of the wait');
    w.clearTimeout(id);
    assert.equal(w.cleared.at(-1), 1, 'the app holds the film id; the browser timer is what has to go');
    const again = new FilmClock(w); again.install(); again.advance(10); again.restore();
    assert.ok(w.performance.now() >= 61_020, 'a second film took the first one\'s time back');
  });
});

describe('sound without a clock', () => {
  const SR = 48000, tone = (f, n, a = 0.5) => Float32Array.from({ length: n }, (_, i) => a * Math.sin(2 * Math.PI * f * i / SR));
  test('a tone peaks in its own bin', () => {
    const a = new FilmAnalyser(new FilmContext(SR, 60));
    a.fftSize = 1024; a.smoothingTimeConstant = 0; a.maxDecibels = 0;
    const x = tone(SR / 1024 * 40, 4096); a.push(x, x);
    const out = new Uint8Array(512); a.getByteFrequencyData(out);
    assert.equal(out.indexOf(Math.max(...out)), 40);
  });
  test('the smoothing lasts as long at 30 frames a second as at 60', () => {
    const fall = fps => {
      const a = new FilmAnalyser(new FilmContext(SR, fps));
      a.fftSize = 256; a.minDecibels = -100; a.maxDecibels = 0;
      const out = new Uint8Array(128), x = tone(3000, 4096), q = new Float32Array(4096);
      a.push(x, x); for (let i = 0; i < 200; i++) a.getByteFrequencyData(out);
      a.push(q, q); for (let i = 0; i < fps / 5; i++) a.getByteFrequencyData(out);
      return out[16];
    };
    assert.ok(Math.abs(fall(30) - fall(60)) <= 1, `${fall(30)} ${fall(60)}`);
  });
  test('filters pass what they should, across block edges', () => {
    const level = (type, f) => {
      const b = new FilmBiquad(SR); b.type = type; b.frequency.value = 1000; b.Q.value = -3;
      let peak = 0; b.connect({ push: L => { peak = 0; for (const v of L) peak = Math.max(peak, Math.abs(v)); } });
      const x = tone(f, 48000, 1);
      for (let i = 0; i < x.length; i += 800) b.push(x.subarray(i, i + 800), x.subarray(i, i + 800));
      return peak;
    };
    assert.ok(level('lowpass', 100) > 0.98 && level('lowpass', 8000) < 0.03);
    assert.ok(level('highpass', 7900) > 0.98 && level('highpass', 100) < 0.03);
  });
  test('the feed gives silence outside the track and every sample once inside', () => {
    const data = Float32Array.from({ length: 100 }, (_, i) => i + 1), got = [], ctx = { currentTime: 0 };
    const f = new FilmFeed({ sampleRate: 10, numberOfChannels: 1, getChannelData: () => data }, ctx, { push: L => got.push(...L) }, -0.5);
    for (let t = 0; t <= 11; t += 0.37) f.to(t); f.to(11);
    assert.deepEqual(got, [...Array(5).fill(0), ...data, ...Array(10).fill(0)]);
    assert.ok(Math.abs(ctx.currentTime - 11.5) < 1e-9);
  });
});

describe('what the browser can write', () => {
  const win = (v, a) => ({ VideoEncoder: { isConfigSupported: async c => ({ supported: v.some(x => c.codec.startsWith(x)) }) },
    AudioEncoder: a && { isConfigSupported: async c => ({ supported: a.some(x => c.codec.startsWith(x)) }) } });
  const ask = { w: 1920, h: 1080, fps: 30, bitrate: 1e7, music: true };
  const pick = async (v, a, music = true) => { const c = await pickCodecs({ ...ask, music }, win(v, a)); return c && [c.box, c.audio?.codec ?? null]; };
  test('MP4 with AAC first, WebM with Opus when AAC is missing', async () => {
    assert.deepEqual(await pick(['avc1', 'vp09'], ['mp4a', 'opus']), ['mp4', 'mp4a.40.2']);
    assert.deepEqual(await pick(['avc1', 'vp09'], ['opus']), ['webm', 'opus']);
    assert.deepEqual(await pick(['avc1', 'vp09'], ['opus'], false), ['mp4', null]);
    assert.deepEqual(await pick(['avc1'], null), ['mp4', null]);
    assert.equal(await pick([], ['opus']), null);
    assert.equal(await pickCodecs(ask, {}), null);
  });
  test('sizes are even, as H.264 needs', () => {
    for (const { w, h } of Object.values(FILM_SIZES)) assert.ok(w % 2 === 0 && h % 2 === 0);
    assert.ok(Math.abs(filmSizeMb('1080p', 30, 60, false) - 90) < 1e-9);
  });
});

test('a start is written the way the player shows it', () => {
  assert.deepEqual(['1:17', '77', '0:07.5', '1:02:03', ' 2:00 '].map(parseTime), [77, 77, 7.5, 3723, 120]);
  for (const bad of ['', 'abc', '1:', '-3', '1:2:3:4']) assert.ok(Number.isNaN(parseTime(bad)), bad);
});
