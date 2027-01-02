// tests/plate-mind.test.js — the plate worked out in a worker, and without one.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Plate, SIDE } from '../src/chladni.js';
import { PlateMind } from '../src/plate-mind.js';

/** The real src/math-worker.js behind a fake port: messages wait for flush(). */
const port = {};
globalThis.self = { postMessage: (data, moved) => port.to?.onmessage({ data: structuredClone(data, { transfer: moved }) }) };
await import('../src/math-worker.js');
function worker() {
  const w = { queue: [], ended: false, postMessage(d, moved) { this.queue.push(structuredClone(d, { transfer: moved })); }, terminate() { this.ended = true; } };
  w.flush = () => { port.to = w; for (const data of w.queue.splice(0)) self.onmessage({ data }); };
  return w;
}
const NOTES = [{ f: 400, a: 1 }, { f: 910, a: 0.6 }], AT = { x: 0.4, y: -0.3 };
const far = (a, b) => a.reduce((m, v, i) => Math.max(m, Math.abs(v - b[i])), 0);

describe('the plate in a worker', () => {
  test('gives the same field as the plate asked directly', () => {
    const w = worker(), m = new PlateMind({ start: () => w }), p = new Plate();
    assert.equal(m.ready, false); assert.deepEqual(m.range(1.5), [Infinity, 0]);
    w.flush();
    assert.ok(m.ready); assert.deepEqual(m.range(1.5), p.range(1.5));
    while (!m.full) { m.ask([], 1.5, AT, [], true); w.flush(); }
    while (!p.grow());
    const tip = [{ x: -0.5, y: 0.5, hold: 1, up: false }];
    m.ask(NOTES, 1.5, AT, tip); w.flush();
    assert.equal(p.respond(NOTES, 1.5, AT, tip), true);
    assert.equal(m.ask(NOTES, 1.5, AT, tip), true);
    assert.equal(far(m.amp, p.amp), 0);
    assert.equal(m.amp.length, SIDE * SIDE);
  });
  test('the picture never waits: one question at a time, silence asks nothing', () => {
    const w = worker(), m = new PlateMind({ start: () => w }); w.flush();
    m.ask([]); assert.equal(w.queue.length, 0);
    m.ask(NOTES); m.ask(NOTES); assert.equal(w.queue.length, 1); assert.ok(m.busy);
    const before = m.amp; w.flush();
    assert.notEqual(m.amp, before); assert.equal(m.busy, false);
    assert.equal(m.ask([]), false);
  });
  test('a file that did not load is replaced by the copy in the page, then by this thread', () => {
    const a = worker(), b = worker(), m = new PlateMind({ start: () => a, inline: () => b });
    a.onerror({}); b.flush(); assert.ok(m.ready);
    b.onerror({}); assert.ok(b.ended);
    const p = new Plate(); p.respond(NOTES);
    assert.equal(m.ask(NOTES), true); assert.equal(far(m.amp, p.amp), 0);
    const none = new PlateMind({ start: () => { throw new Error('no workers'); } });
    assert.equal(none.ask(NOTES), true); assert.equal(far(none.amp, p.amp), 0);
  });
});

test('the field is the plain sum of the modes at every sample', () => {
  const p = new Plate(); while (!p.grow());
  const at = { x: 0.37, y: 0.61 }, f = 700, size = 1.5, w2 = p.toOmega(f, size) ** 2;
  p.respond([{ f, a: 1 }], size, at);
  const pts = []; for (let i = 0; i < 40; i++) pts.push([(i * 37) % SIDE, (i * 53) % SIDE]);
  const s = p._at(at.x, at.y), got = [], want = [];
  for (const [i, j] of pts) {
    const v = p._at(i / 64 - 1, j / 64 - 1); let r = 0, q = 0;
    p.modes.forEach((m, k) => { const x = m.o2 - w2, y = 0.02 * (m.o2 || w2), d = x * x + y * y; r += s[k] * v[k] * x / d; q -= s[k] * v[k] * y / d; });
    want.push(Math.hypot(r, q)); got.push(p.amp[j * SIDE + i]);
  }
  const k = got.reduce((a, b) => a + b) / want.reduce((a, b) => a + b);
  // _at reads the last row a ten-thousandth short of the edge, hence not 1e-6.
  assert.ok(far(got, want.map(v => v * k)) < 2e-3, `${far(got, want.map(v => v * k))}`);
});

test('the plate view keeps per-frame work off the processor, and a film waits for the answer', () => {
  const src = f => fs.readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8');
  assert.doesNotMatch(src('plate-view.js'), /new Plate\(/);
  assert.match(src('film.js'), /sound\.plate\?\.plate\.busy/);
});

test('a worker that falls silent is let go, and the plate goes on without it', () => {
  const w = worker(), m = new PlateMind({ start: () => w }); w.flush();
  for (let i = 0; i < 302; i++) m.ask(NOTES);
  assert.ok(w.ended); assert.equal(m.ask(NOTES), true);
});
