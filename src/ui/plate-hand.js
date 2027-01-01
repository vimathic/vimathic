/**
 * VIMATHIC — Mathematical Music Visualizer
 * Copyright (c) 2026 S. Melentyev
 * Licensed under the MIT License — see LICENSE.txt
 * https://github.com/vimathic/vimathic
 */

// plate-hand.js — playing the Chladni plate by hand. With TOUCH on, a finger or
// the mouse on the plate holds it still at that point, and the shaker can be
// taken and put elsewhere. Anywhere off the plate the camera answers as usual.

/** How near the shaker, in half-sides, a press takes hold of it. */
const GRAB = { mouse: 0.1, touch: 0.17 };
/** Let go this near the middle, the shaker sits in the middle. */
const SNAP = 0.06;

export function bindPlateHand(canvas, sound, setSoundShape) {
  const down = new Map();   // pointerId → 'shaker', or the fingertip it is
  const plateAt = e => {
    const r = canvas.getBoundingClientRect();
    return sound.plate.pick({ x: (e.clientX - r.left) / r.width * 2 - 1, y: 1 - (e.clientY - r.top) / r.height * 2 }, sound.render.camera);
  };
  const live = () => sound.hand && sound.on && sound.settings.view === 'plate' && sound.plate;
  const keep = v => Math.round(Math.max(-1, Math.min(1, v)) * 100) / 100;

  // On the window and before it reaches the canvas: OrbitControls listens there
  // and would turn the camera with the same drag.
  addEventListener('pointerdown', e => {
    if (e.target !== canvas || e.button > 0 || !live()) return;
    const at = plateAt(e);
    if (!at && !down.size) return;
    e.stopPropagation();
    if (!at) return;
    const S = sound.settings, near = Math.hypot(at.x - S.driveX, at.y - S.driveY);
    const taken = [...down.values()].includes('shaker');
    if (!taken && near < (e.pointerType === 'mouse' ? GRAB.mouse : GRAB.touch)) down.set(e.pointerId, 'shaker');
    else { const f = sound.plate.press(at); if (f) down.set(e.pointerId, f); }
  }, { capture: true });

  addEventListener('pointermove', e => {
    const what = down.get(e.pointerId);
    if (!what || !sound.plate) return;
    const at = plateAt(e);
    if (!at) return;   // off the plate it stays at the edge it left by
    if (what === 'shaker') setSoundShape({ driveX: keep(at.x), driveY: keep(at.y) });
    else Object.assign(what, at);
  });

  const up = e => {
    const what = down.get(e.pointerId);
    if (!what) return;
    down.delete(e.pointerId);
    if (what !== 'shaker') { what.up = true; return; }
    const S = sound.settings;
    if (Math.hypot(S.driveX, S.driveY) < SNAP) setSoundShape({ driveX: 0, driveY: 0 });
  };
  addEventListener('pointerup', up);
  addEventListener('pointercancel', up);
  // A window that loses focus mid-press never hears the release.
  addEventListener('blur', () => { for (const id of [...down.keys()]) up({ pointerId: id }); });
}
