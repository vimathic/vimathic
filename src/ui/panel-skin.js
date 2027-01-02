/**
 * VIMATHIC — Mathematical Music Visualizer
 * Copyright (c) 2026 S. Melentyev
 * Licensed under the MIT License — see LICENSE.txt
 * https://github.com/vimathic/vimathic
 */

// panel-skin.js — what the control panel looks like.
//
// Original is index.html as it is written. The other skins put the same controls
// in another order under the other stylesheet rules (.sk in index.html): nothing
// is built twice, every button is the one the app has already bound, and going
// back undoes each step. The choice belongs to the browser and not to a preset:
// loading somebody's look must not rearrange the panel under the cursor.

export const PANEL_SKINS = ['original', 'golden', 'glass'];
/** What a browser that has not chosen yet opens with. */
export const DEFAULT_SKIN = 'glass';
const KEY = 'vimathic_panel_skin';

// By the control they stand beside. The rows are narrower there.
const NAMES = {
  'shape-sel': 'Shape', 'gpu-sel': 'Formula', 'color-sel': 'Color', 'surface-material-sel': 'Material',
  'particle-style-sel': 'Particles', 'wire-style-sel': 'Wire', 'wave-int': 'Wave', 'formula-detail': 'Detail',
  'formula-phase': 'Phase', 'band-depth': 'Rings', 'bass-sens': 'Bass', 'treble-sens': 'Treble',
  'shader-k0': 'Knob 1, scale', 'shader-k1': 'Knob 2, depth', 'shader-k2': 'Knob 3, phase', 'shader-k3': 'Knob 4, palette',
};
const TITLES = {
  'PLAYLIST': 'Playlist', 'VISUAL STYLE': 'Visual style', 'CYMATICS': 'Figure', 'FORMULA': 'Figure',
  'AUDIO SENSITIVITY': 'Sensitivity', 'STATE & PRESETS': 'Presets', 'CLIP PLAYER': 'Clip player', 'ADVANCED': 'Advanced',
  'MODEL IMPORT': 'Model import', 'SHADER EDITOR': 'Shader editor', 'CAMERA PROGRAMMER': 'Camera programmer',
  'VIDEO OUTPUT & AUDIO IN': 'Video output and audio in', 'MIDI MAPPING': 'MIDI mapping',
};
// Looks written into the tags, which would win over any stylesheet.
const COSMETIC = ['background', 'border', 'border-color', 'border-left-color', 'border-radius', 'color', 'font-size',
  'font-family', 'letter-spacing', 'white-space', 'padding', 'margin', 'margin-top', 'margin-bottom'];
// Here the colour is a state that code writes: on or off.
const STATEFUL = new Set(['btn-transp-bg', 'btn-audio-src']);

const $ = id => document.getElementById(id);
const textOf = el => [...el.childNodes].filter(n => n.nodeType === 3 && n.data.trim()).at(-1);

export function bindPanelSkin(panel = $('controls-panel'), store = () => globalThis.localStorage) {
  const select = $('panel-skin-sel');
  let undo = [];

  const move = (el, put) => {
    if (!el) return;
    const mark = document.createComment('');
    el.replaceWith(mark);
    put(el);
    undo.push(() => mark.replaceWith(el));
  };
  const write = (node, text) => {
    if (!node) return;
    const was = node.data;
    node.data = text;
    undo.push(() => { node.data = was; });
  };
  const mark = (el, cls) => {
    if (!el || el.classList.contains(cls)) return;
    el.classList.add(cls);
    undo.push(() => el.classList.remove(cls));
  };
  const plain = el => {
    for (const p of COSMETIC) {
      const was = el.style.getPropertyValue(p);
      if (!was || (STATEFUL.has(el.id) && /color$/.test(p))) continue;
      el.style.removeProperty(p);
      // Written again since by whoever owns it: theirs stands.
      undo.push(() => { if (!el.style.getPropertyValue(p)) el.style.setProperty(p, was); });
    }
  };

  /** Which rows each heading folds, for the order they are in now. */
  const regroup = () => {
    for (const sec of panel.querySelectorAll('.sec')) {
      const rows = [];
      for (let el = sec.nextElementSibling; el && !el.matches('.sec, .eq-fps-row, .adv-section'); el = el.nextElementSibling) {
        if (!el.matches('.engine-row')) rows.push(el);
      }
      sec._collapsibleSiblings = rows;
    }
  };
  const unfold = () => {
    for (const el of panel.querySelectorAll('.sec-collapsed')) el.classList.remove('sec-collapsed');
    for (const el of panel.querySelectorAll('.sec')) el.classList.add('expanded');
  };

  const scene = document.createElement('div');
  scene.className = 'sec expanded';
  scene.innerHTML = '<span class="sec-arrow">▸</span> Scene';
  scene.addEventListener('click', () => {
    const open = scene.classList.toggle('expanded');
    for (const el of scene._collapsibleSiblings) el.classList.toggle('sec-collapsed', !open);
  });
  const chips = document.createElement('div');
  chips.className = 'chips';

  function rearrange() {
    const body = $('ctrl-body'), row = id => $(id).closest('.cg, .mode-btns');
    const secs = [...panel.querySelectorAll('.sec')];
    const sec = t => secs.find(s => textOf(s)?.data.trim() === t);
    const group = t => [sec(t), ...sec(t)._collapsibleSiblings];

    const bar = $('clip-progress');
    for (const el of panel.querySelectorAll('[style]')) {
      if (!el.closest('#preset-list, #midi-mapping-list, .srch-drop, .srch-arrow') && el !== bar && el !== bar.parentElement) plain(el);
    }

    // Sound, what draws, the figure, its look, the scene.
    const foot = panel.querySelector('.eq-fps-row'), resets = $('btn-reset').parentElement;
    const look = group('VISUAL STYLE'), cymatics = group('CYMATICS'), formula = group('FORMULA');
    const figure = [formula[0], row('shape-sel'), formula[1], ...group('DEFORM MODE').slice(1), ...formula.slice(2)];
    const attic = document.createDocumentFragment();
    for (const t of ['DEFORM MODE', 'RENDER']) move(sec(t), el => attic.append(el));
    const anchor = foot;
    for (const el of [...cymatics, ...figure, ...look]) move(el, e => anchor.before(e));
    anchor.before(scene, chips);
    undo.push(() => { scene.remove(); chips.remove(); });
    for (const id of ['btn-freeze-frame', 'btn-toggle-stars', 'btn-toggle-grid', 'night-btn']) move($(id), e => chips.append(e));
    move(resets, e => anchor.before(e));
    mark(resets, 'golden');
    move($('panel-skin-row'), e => anchor.before(e));
    move($('gpu-mem'), e => foot.insertBefore(e, $('btn-about')));
    move(foot, e => body.append(e));

    // ADVANCED: the presets first, then the files and the small print.
    const files = $('btn-export').parentElement;
    for (const el of [$('preset-name').parentElement, $('preset-list-wrap')]) move(el, e => files.before(e));
    mark($('clip-mode-sec').parentElement, 'mode-btns');
    for (const el of [$('clip-hold').parentElement, $('clip-bars').parentElement, $('clip-cam-mode').parentElement]) mark(el, 'lab');
    for (const level of panel.querySelectorAll('.cg > input[type=range]')) mark(level.parentElement, 'level');
    for (const box of panel.querySelectorAll('label > input.neon')) mark(box.parentElement, 'check');

    for (const [id, name] of Object.entries(NAMES)) write(textOf($(id).closest('.cg').querySelector('label')), name + ' ');
    for (const el of [...secs, ...panel.querySelectorAll('summary')]) {
      const t = textOf(el), name = TITLES[t?.data.trim()];
      if (name) write(t, ' ' + name);
    }
  }

  function wear(name) {
    const skin = PANEL_SKINS.includes(name) ? name : DEFAULT_SKIN;
    unfold();
    while (undo.length) undo.pop()();
    panel.classList.remove('sk', ...PANEL_SKINS);
    regroup();
    if (skin !== 'original') {
      rearrange();
      panel.classList.add('sk', skin);
      regroup();
    }
    select.value = skin;
    return skin;
  }

  // With site data blocked the mere mention of localStorage throws, so it is asked
  // for inside the try: a skin is not worth an app that does not start.
  const saved = () => { try { return store().getItem(KEY); } catch { return null; } };
  select.addEventListener('change', () => {
    const skin = wear(select.value);
    try { store().setItem(KEY, skin); } catch { /* private mode: for this visit only */ }
    // The list keeps its place under the finger, and the hotkeys their focus.
    select.scrollIntoView({ block: 'nearest' });
    select.blur();
  });
  wear(saved());
  // Dressed and shown while its transitions are off, or it would fade from
  // Original and its buttons come up after it; the transitions are for later.
  panel.dataset.skin = 'shown';
  void panel.offsetWidth;
  panel.dataset.skin = 'on';
  return wear;
}
