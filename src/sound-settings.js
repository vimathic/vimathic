/**
 * VIMATHIC — Mathematical Music Visualizer
 * Copyright (c) 2026 S. Melentyev
 * Licensed under the MIT License — see LICENSE.txt
 * https://github.com/vimathic/vimathic
 */

// sound-settings.js — what CYMATICS can be told. Plain data with no imports, so
// the parameter registry can read it without pulling in the renderer.

export const SOUND_DEFAULTS = Object.freeze({
  on: false, low: true, mid: true, high: true, mix: false, stereo: false,
  style: 'line', fx: 'classic', material: 'metal', colour: 'time', layout: 'nested',
  delay: 1, trail: 1, size: 1, width: 1, spin: 0.3, light: 1,
  lowLevel: 1, midLevel: 1, highLevel: 1,
  // The plate: how many notes shake it, its size, how hard, the slow wave, sand.
  view: 'portrait', notes: 1, plate: 1.5, shake: 1, wave: 0.25, sand: 0.9,
  // Where the shaker holds the plate, −1…1 from side to side; 0, 0 is the centre.
  driveX: 0, driveY: 0,
});
/** [min, max] of every numeric setting. */
export const SOUND_RANGES = Object.freeze({
  delay: [0.2, 3], trail: [0.25, 1.6], size: [0.4, 2], width: [0.4, 4], spin: [0, 1.5], light: [0.2, 2],
  lowLevel: [0.2, 2], midLevel: [0.2, 2], highLevel: [0.2, 2],
  notes: [1, 6], plate: [0.5, 2.5], shake: [0.2, 2], wave: [0, 1], sand: [0.1, 1],
  driveX: [-1, 1], driveY: [-1, 1],
});
/** Every named choice; the first of each is what an unknown name becomes. */
export const SOUND_CHOICES = Object.freeze({
  style:    ['line', 'tube', 'dots'],
  fx:       ['classic', 'scope', 'neon', 'pen', 'depth', 'scan', 'aurora', 'trails'],
  material: ['metal', 'matte', 'glossy', 'mirror', 'velvet', 'glass'],
  colour:   ['time', 'loud', 'motion'],
  layout:   ['nested', 'row'],
  view:     ['portrait', 'plate'],
});

/** What D steps through: whole looks, each naming only what it changes. */
export const SOUND_LOOKS = Object.freeze([
  { name: 'Thread',       view: 'portrait', style: 'line', fx: 'classic', colour: 'time',   layout: 'nested' },
  { name: 'Oscilloscope', view: 'portrait', style: 'line', fx: 'scope',   colour: 'loud',   layout: 'nested' },
  { name: 'Metal wire',   view: 'portrait', style: 'tube', material: 'metal',  colour: 'time', layout: 'nested' },
  { name: 'Neon',         view: 'portrait', style: 'line', fx: 'neon',    colour: 'motion', layout: 'nested' },
  { name: 'Glass',        view: 'portrait', style: 'tube', material: 'glass',  colour: 'loud', layout: 'nested' },
  { name: 'Light pen',    view: 'portrait', style: 'line', fx: 'pen',     colour: 'loud',   layout: 'nested' },
  { name: 'Mirror',       view: 'portrait', style: 'tube', material: 'mirror', colour: 'motion', layout: 'nested' },
  { name: 'Stardust',     view: 'portrait', style: 'dots', fx: 'classic', colour: 'loud',   layout: 'nested' },
  { name: 'Chladni plate', view: 'plate', notes: 1, driveX: 0, driveY: 0 },
  { name: 'Plate, off centre', view: 'plate', notes: 1, driveX: 0.55, driveY: 0.3 },
  { name: 'Three voices', view: 'portrait', style: 'line', fx: 'scope',   colour: 'time',   layout: 'row' },
]);

/** A settings object from anything: a preset, a file, a hand-edited JSON. */
export function cleanSoundSettings(s) {
  const out = { ...SOUND_DEFAULTS };
  if (!s || typeof s !== 'object') return out;
  for (const k of ['on', 'low', 'mid', 'high', 'mix', 'stereo']) if (typeof s[k] === 'boolean') out[k] = s[k];
  for (const [k, names] of Object.entries(SOUND_CHOICES)) if (names.includes(s[k])) out[k] = s[k];
  for (const [k, [a, b]] of Object.entries(SOUND_RANGES)) {
    if (Number.isFinite(s[k])) out[k] = Math.min(b, Math.max(a, s[k]));
  }
  out.notes = Math.round(out.notes);
  // An empty screen reads as a fault.
  if (!(out.low || out.mid || out.high || out.mix)) out.low = true;
  return out;
}

/** R: a new look. The voices, the size and the light stay the operator's. */
export function randomLook(rand = Math.random, view = 'portrait') {
  const pick = a => a[Math.floor(rand() * a.length)], near = (a, b) => Math.round((a + rand() * (b - a)) * 20) / 20;
  if (view === 'plate') {
    const centre = rand() < 0.4;   // the centre gives the classic figures, so it comes up often
    return { notes: pick([1, 1, 1, 2, 3]), plate: near(0.9, 2.3), wave: near(0, 0.6),
      driveX: centre ? 0 : near(-0.95, 0.95), driveY: centre ? 0 : near(-0.95, 0.95) };
  }
  return {
    style: pick(['line', 'line', 'tube', 'tube', 'dots']),
    fx: pick(SOUND_CHOICES.fx), material: pick(SOUND_CHOICES.material), colour: pick(SOUND_CHOICES.colour),
    layout: rand() < 0.15 ? 'row' : 'nested', stereo: rand() < 0.25,
    delay: Math.round((0.6 + rand() * 0.9) * 20) / 20, width: Math.round((0.7 + rand() * 1.3) * 20) / 20,
  };
}
