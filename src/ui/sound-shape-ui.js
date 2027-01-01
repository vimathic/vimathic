/**
 * VIMATHIC — Mathematical Music Visualizer
 * Copyright (c) 2026 S. Melentyev
 * Licensed under the MIT License — see LICENSE.txt
 * https://github.com/vimathic/vimathic
 */

// sound-shape-ui.js — the Formulas / Cymatics switch and its settings.

import { SOUND_DEFAULTS, SOUND_LOOKS, SOUND_RANGES, randomLook } from '../sound-settings.js';

const $ = id => document.getElementById(id);

/** Everything in the panel that only the formula engine reads. */
function tagFormulaRows() {
  const row = el => el?.closest('.cg, .mode-btns');
  for (const el of [row($('mode-surface')), row($('surface-material-sel')), $('particle-style-wrap'), $('wire-style-wrap')]) {
    el?.classList.add('fm-only');
  }
  // From the DEFORM MODE heading down to the FPS row.
  let el = row($('deform-surface'))?.previousElementSibling;
  while (el && !el.classList.contains('eq-fps-row')) {
    el.classList.add('fm-only');
    el = el.nextElementSibling;
  }
}

export function bindSoundShapeUI(ui, sound) {
  tagFormulaRows();
  ui.soundShape = sound;

  const paint = () => {
    const S = sound.settings;
    document.body.classList.toggle('sound-on', S.on);
    $('engine-sound').checked = S.on;
    $('engine-name').textContent = S.on ? 'Cymatics' : 'Formulas';
    const lit = {
      'snd-low': S.low, 'snd-mid': S.mid, 'snd-high': S.high, 'snd-mix': S.mix,
      'snd-stereo': S.stereo,
      'snd-line': S.style === 'line', 'snd-tube': S.style === 'tube', 'snd-dots': S.style === 'dots',
      'snd-nested': S.layout === 'nested', 'snd-row': S.layout === 'row',
    };
    for (const [id, on] of Object.entries(lit)) {
      $(id).classList.toggle('active', on);
      $(id).setAttribute('aria-pressed', String(on));
    }
    for (const k of ['fx', 'material', 'colour']) $(`snd-${k}`).value = S[k];
    // As in VISUAL STYLE: each way of drawing shows the choice it has.
    $('snd-fx-wrap').style.display = S.style === 'line' ? '' : 'none';
    $('snd-material-wrap').style.display = S.style === 'tube' ? '' : 'none';
    for (const k of Object.keys(SOUND_RANGES)) {
      $(`snd-${k}`).value = S[k];
      $(`snd-${k}-v`).textContent = S[k].toFixed(2);
    }
  };

  /** The one way in: panel, hotkey, presets, the clip player and RESET ALL. */
  ui.setSoundShape = patch => {
    const was = sound.on;
    sound.set(patch);
    if (sound.on && !was && !ui.audio.isPlaying) ui._showToast?.('∿ Press PLAY: the sound draws the figure');
  };

  $('engine-sound').addEventListener('change', e => ui.setSoundShape({ on: e.target.checked }));
  // A checkbox keeps focus after a click, and Space would then flip the switch
  // instead of pausing the music. Reached by Tab it keeps focus, as it should.
  const engineRow = $('engine-sound').closest('.engine-row');
  let byPointer = false;
  engineRow.addEventListener('pointerdown', () => { byPointer = true; });
  engineRow.addEventListener('keydown', () => { byPointer = false; });
  $('engine-sound').addEventListener('change', () => {
    if (byPointer) setTimeout(() => $('engine-sound').blur(), 0);
  });
  for (const k of ['low', 'mid', 'high', 'mix']) {
    $(`snd-${k}`).addEventListener('click', () => {
      const next = { ...sound.settings, [k]: !sound.settings[k] };
      // The last one stays lit: an empty screen reads as a fault.
      if (next.low || next.mid || next.high || next.mix) ui.setSoundShape({ [k]: next[k] });
    });
  }
  // MIDI and the drag keys write settings a hundred times a second; the panel
  // needs the last one of each frame.
  let queued = 0;
  sound.onChange = () => {
    if (!queued) queued = requestAnimationFrame(() => { queued = 0; paint(); });
  };
  /** D: the next ready look. R: a random one. */
  let look = 0;
  ui.nextSoundLook = () => {
    look = (look + 1) % SOUND_LOOKS.length;
    const { name, ...patch } = SOUND_LOOKS[look];
    ui.setSoundShape(patch);
    ui._showToast?.(`∿ ${name}`);
  };
  ui.randomSoundLook = () => ui.setSoundShape(randomLook());

  for (const v of ['line', 'tube', 'dots']) $(`snd-${v}`).addEventListener('click', () => ui.setSoundShape({ style: v }));
  for (const k of ['fx', 'material', 'colour']) $(`snd-${k}`).addEventListener('change', e => ui.setSoundShape({ [k]: e.target.value }));
  $('snd-stereo').addEventListener('click', () => ui.setSoundShape({ stereo: !sound.settings.stereo }));
  for (const v of ['nested', 'row']) $(`snd-${v}`).addEventListener('click', () => ui.setSoundShape({ layout: v }));
  for (const k of Object.keys(SOUND_RANGES)) {
    $(`snd-${k}`).addEventListener('input', e => ui.setSoundShape({ [k]: +e.target.value }));
  }
  $('snd-reset').addEventListener('click', () => ui.setSoundShape({ ...SOUND_DEFAULTS, on: true }));
  paint();
}
