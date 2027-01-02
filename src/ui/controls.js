// ── Controls bindings ──────────────────────────────────────────────────────
// Panel controls: shape/gpu/color/mode/deform selects, audio sliders, camera
// buttons, fullscreen, keyboard-drag, track overlay,
// preset-name input, ctrl-collapse, touch swipe, model import, transport,
// playlist, beat ring, escape-close-modals, hotkey hint.
//
// Called once from UIController.bindAll().

import { SOUND_DEFAULTS } from '../sound-settings.js';
import { DOM, elementOwnsKey } from '../dom.js';
import { bindParamSliders, resetParamsToDefault, PARAMS, applyParam,
         NIGHT_SCHEME_FIRST, NIGHT_SCHEMES, ALL_SCHEMES, dragRange } from '../params.js';
import { bindAboutModal, closeAbout } from './about-modal.js';
import { bindOverlayFocus, isAnyOverlayOpen } from './overlay-focus.js';
import { AutoCycler } from './auto-cycle.js';

export function bindControls(ui) {
  const a   = ui.audio;
  const r   = ui.render;
  const cam = ui.camera;
  const se  = ui.shaderEditor;
  const ml  = ui.modelLoader;
  const ctx = { audio: a, render: r, camera: cam };

  // ── Beat ring flash — no reflow, uses Web Animations API ────────────────
  const _beatRing = DOM.beatRing;
  const _flashRing = () => {
    _beatRing.classList.remove('flash');
    _beatRing.getAnimations?.().forEach(anim => anim.cancel());
    _beatRing.classList.add('flash');
  };
  a.cb.onBeat = _flashRing;

  // ── Transport ─────────────────────────────────────────────────────────────
  document.getElementById('play-btn').addEventListener('click',  () => a.togglePlay());
  document.getElementById('prev-btn').addEventListener('click',  () => a.prevTrack());
  document.getElementById('next-btn').addEventListener('click',  () => a.nextTrack());
  document.getElementById('pl-clear').addEventListener('click',  () => { a.clearPlaylist(); ui.renderPL(); });
  document.getElementById('pl-drop') .addEventListener('click',  () => document.getElementById('audio-file').click());
  document.getElementById('audio-file').addEventListener('change', e => {
    if (e.target.files.length) a.addFiles(Array.from(e.target.files));
    // Or the same file, picked again after CLEAR, would fire no 'change' at all.
    e.target.value = '';
  });
  document.body.addEventListener('dragover', e => e.preventDefault());
  document.body.addEventListener('drop',     e => { e.preventDefault(); if (e.dataTransfer.files.length) a.addFiles(e.dataTransfer.files); });

  // ── Seek ──────────────────────────────────────────────────────────────────
  document.getElementById('seek-track').addEventListener('click', e => {
    const pct = (e.clientX - e.currentTarget.getBoundingClientRect().left) / e.currentTarget.offsetWidth;
    a.seek(pct);
  });

  // ── Shape / mode selects ──────────────────────────────────────────────────
  document.getElementById('shape-sel').addEventListener('change', e => r.setShapeAnimated(e.target.value));

  // ── Surface material (studio-env reflections) ─────────────────────────────
  // Global visual-style control — applies in every DEFORM mode (surface/
  // volume/collapse). But it's only meaningful on filled surfaces: in
  // WIRE / PTS viz modes the reconstructed normal is degenerate and
  // reflections look broken, so there the material is forced to Matte and
  // the whole dropdown is hidden. The previously-selected material is
  // remembered and restored when the user returns to SURF viz mode.
  const _matSel  = document.getElementById('surface-material-sel');
  const _matDesc = document.getElementById('surface-material-desc');
  const _matWrap = _matSel ? _matSel.closest('.cg') : null;  // the label+select container
  const _matDescriptions = {
    matte:  'Flat shaded — original look, no reflections',
    glossy: 'Soft lacquer sheen with gentle highlights',
    metal:  'Brushed metal with moving studio reflections',
    mirror: 'Sharp chrome — full environment reflection',
    velvet: 'Matte fabric with soft fresnel rim, no glints',
    glass:  'Translucent edge-reflective, clear at center',
  };
  // Material the user picked while in SURF — restored when they come back
  // from WIRE/PTS. Defaults to whatever the dropdown shows at boot.
  let _savedMaterial = _matSel ? _matSel.value : 'matte';

  // durationMs: undefined → the engine's default material fade; 0 → instant.
  // Boot and the WIRE/PTS force-to-Matte pass 0 (nothing to fade from, and a
  // fade in WIRE would show 700 ms of reflections off a degenerate normal);
  // every human-triggered change takes the fade.
  const _applyMat = (durationMs) => {
    if (!_matSel) return;
    const key = _matSel.value;
    if (_matDesc) _matDesc.textContent = _matDescriptions[key] ?? '';
    r.setSurfaceMaterialAnimated(key, { duration: durationMs });
  };
  if (_matSel) {
    // Wrapped rather than passed straight in: a listener is called with the
    // Event, which would land in `durationMs`. The AUTO countdown restarts on
    // the same beat — a hand-picked material earns a full period on screen
    // instead of being replaced by whatever was already half-counted.
    // FIX(r4): remember the pick HERE, not only on the way out to WIRE/PTS.
    // The stash below refuses Matte, because a WIRE→PTS switch would otherwise
    // overwrite the real pick with the Matte those modes force — so a Matte the
    // operator chose deliberately in SURF was never recorded, and
    // ui.getPresetMaterial (which hands _savedMaterial to every preset saved
    // outside SURF) named the finish from before it. The dropdown is only
    // reachable in SURF, so anything arriving here is a genuine pick.
    _matSel.addEventListener('change', () => {
      _savedMaterial = _matSel.value;
      _applyMat();
      ui.autoMaterial?.defer();
    });
    _applyMat(0); // pick up the default (matte) on boot
  }

  // Called by the viz-mode buttons and by ui.syncVizModeUI (preset load).
  // SURF → restore saved material + show dropdown. WIRE/PTS → remember
  // current, force Matte, hide dropdown.
  //
  // FIX(#15, r2): `presetMaterial` is the snapshot's material and becomes the
  // REMEMBERED pick, not necessarily the active one. Writing it to the dropdown
  // after this call instead strands a mirror material in a hidden-dropdown WIRE
  // session and leaves _savedMaterial on the pre-preset pick. null = plain user
  // switch (stash whatever the dropdown shows).
  const _syncMaterialForVizMode = (vizMode, presetMaterial = null) => {
    if (!_matSel) return;

    // Decide what "the remembered material" is before touching the dropdown.
    // A snapshot may name a material this build doesn't ship; assigning an
    // unknown value to a <select> silently blanks it (the same trap
    // syncDeformUI guards for the volume formula), so an unknown key is
    // ignored and we fall back to the normal stash-the-current-pick rule.
    if (presetMaterial && Array.from(_matSel.options).some(o => o.value === presetMaterial)) {
      _savedMaterial = presetMaterial;
    } else if (vizMode !== 'surface' && _matSel.value !== 'matte') {
      // Entering WIRE / PTS by hand — stash the current pick (unless it's
      // already Matte from a previous WIRE/PTS visit).
      //
      // This clause cannot tell a forced Matte from a chosen one, which is why
      // a deliberate Matte is stashed where it is PICKED instead — see the
      // change listener and cycleMaterial above.
      _savedMaterial = _matSel.value;
    }

    if (vizMode === 'surface') {
      if (_matWrap) _matWrap.style.display = '';
      // Restore the material the user (or the preset) had before switching away.
      _matSel.value = _savedMaterial;
      // FIX: only when it actually changes. Every clip step calls through here,
      // and re-applying the finish already in force restarts the fade at its
      // default duration — cutting short the cadence-scaled crossfade AUTO
      // MATERIAL asked for, on every step. Clicking the already-active ◄ SURF
      // button took the same path.
      if (r.currentMaterial !== _savedMaterial) _applyMat();
    } else {
      // WIRE / PTS — force Matte and hide the dropdown. Instant: the material
      // is being taken away because it cannot be drawn correctly here, and a
      // fade would spend its whole length showing exactly that.
      _matSel.value = 'matte';
      _applyMat(0);
      if (_matWrap) _matWrap.style.display = 'none';
    }
  };

  // ── AUTO MATERIAL ─────────────────────────────────────────────────────────
  // The ⟳ AUTO toggle beside the material dropdown. Lives on `ui` so the two
  // other systems that need to know about it can ask: ClipPlayer (which stops
  // applying each preset's material while this is on) and RESET ALL.
  ui.autoMaterial = new AutoCycler({
    pool:      _matSel ? Array.from(_matSel.options).map(o => o.value) : [],
    current:   () => _matSel?.value,
    isPlaying: () => !!a.isPlaying,
    bpm:       () => a.estimatedBpm,
    // Material is forced to Matte and its dropdown hidden in WIRE/PTS, where
    // the reconstructed normal makes reflections nonsense. AUTO holds its
    // breath there and picks up again on the way back to SURF, rather than
    // switching itself off behind the user's back.
    //
    // FIX: this used to ask `_matSel.offsetParent !== null`, i.e. "is the row
    // on screen". offsetParent is null under any display:none ancestor, and
    // collapsing the panel — or just the ▸ VISUAL STYLE section — is one, so an
    // armed AUTO MATERIAL froze for as long as the panel stayed shut while AUTO
    // COLOUR kept running and nothing reported the stall. Clearing the view
    // mid-set is ordinary. The question is about the viz mode, so it is asked
    // of the engine.
    canFire:   () => !!_matSel && r.vizMode === 'surface',
    // Same rule as a hand pick (canFire keeps this to SURF): what AUTO put on
    // screen is what a return from WIRE/PTS should restore, Matte included.
    apply:     (key, ms) => { _matSel.value = key; _savedMaterial = key; _applyMat(ms); },
    // Twice the colour period. A finish change rewrites how the whole surface
    // reads, and on the colour cadence the two together strobe.
    bars: 16, idleMs: 20000,
    onToggle:  on => DOM.surfaceMaterialAuto?.classList.toggle('active', on),
  });
  DOM.surfaceMaterialAuto?.addEventListener('click', () => ui.autoMaterial.toggle());

  /**
   * Step to the next surface finish — the T hotkey.
   *
   * FIX: this lived in main.js's keydown switch, where no test could reach it
   * (importing main.js boots the app), and it decided whether materials are
   * available by asking whether the dropdown was on screen — so T went dead
   * whenever the panel was merely collapsed. Same substitution as AUTO
   * MATERIAL's veto above: the viz mode is the engine's to answer. Deferring
   * the AUTO countdown is now deliberate too; the old version got it only as a
   * side effect of dispatching a change event.
   */
  ui.cycleMaterial = () => {
    if (!_matSel || r.vizMode !== 'surface') return;
    const opts = Array.from(_matSel.options).map(o => o.value);
    if (!opts.length) return;
    _matSel.value = opts[(opts.indexOf(_matSel.value) + 1) % opts.length];
    _savedMaterial = _matSel.value;   // a pick, like any other — see the change listener
    _applyMat();
    ui.autoMaterial?.defer();
  };

  // ── Particle style (PTS viz mode) ─────────────────────────────────────────
  // The PTS counterpart of Surface Material, and the same rule in mirror image:
  // a point sprite only exists while POINTS is the mode, so the row is shown
  // there and hidden everywhere else. Unlike the material there is nothing to
  // force — outside PTS the style is simply not drawn, so the pick is kept as
  // it is and comes back with the mode (render.currentParticleStyle).
  const _ptsSel  = DOM.particleStyleSel;
  const _ptsDesc = DOM.particleStyleDesc;
  const _ptsWrap = DOM.particleStyleWrap;
  const _ptsDescriptions = {
    squares: 'Flat square sprites — the original look',
    dots:    'Small round particles with a soft edge',
    smoke:   'Small particles trailing a decaying smoke wake',
  };

  const _applyParticle = () => {
    if (!_ptsSel) return;
    const key = _ptsSel.value;
    if (_ptsDesc) _ptsDesc.textContent = _ptsDescriptions[key] ?? '';
    r.setParticleStyle?.(key);
  };
  if (_ptsSel) _ptsSel.addEventListener('change', _applyParticle);

  // Called by the viz-mode buttons and by ui.syncVizModeUI (preset load).
  // `presetStyle` is a snapshot's style; an unknown key is ignored rather than
  // assigned, because writing an unknown value to a <select> silently blanks it
  // — the same trap _syncMaterialForVizMode guards against.
  const _syncParticleForVizMode = (vizMode, presetStyle = null) => {
    if (!_ptsSel) return;
    if (presetStyle && Array.from(_ptsSel.options).some(o => o.value === presetStyle)) {
      _ptsSel.value = presetStyle;
    }
    if (_ptsWrap) _ptsWrap.style.display = vizMode === 'points' ? '' : 'none';
    // Always applied, not only in PTS: outside it the engine just files the
    // choice away (setParticleStyle returns early), which is what makes the
    // style survive a trip through SURF and come back with the mode.
    _applyParticle();
  };

  // ── Wire style (WIRE viz mode) ────────────────────────────────────────────
  // The WIRE counterpart of Particle Style, under the same rule: the row is
  // shown while WIRE is the mode and hidden everywhere else, and the pick is
  // kept while it is hidden and comes back with WIRE (render.currentWireStyle).
  // Nothing to force on the way out — setVizModeGPU takes every part of the
  // style off the moment another mode is drawn.
  const _wireSel  = DOM.wireStyleSel;
  const _wireDesc = DOM.wireStyleDesc;
  const _wireWrap = DOM.wireStyleWrap;
  const _wireDescriptions = {
    classic:  'Thin lines on every edge — the original look',
    neon:     'Glowing lines that add up where they cross',
    hidden:   'Lines behind the body are hidden, so it reads as a solid',
    trails:   'Every line drags a fading trail as the surface moves',
    depth:    'Far lines fade into the dark, near ones stay bright',
    scan:     'A ring of light runs outward across the mesh',
    hologram: 'A see-through glowing body under the lines',
    rows:     'One direction of the grid, the rest of the body hidden',
    grid:     'The grid without its triangle diagonals',
    contour:  'Lines of equal height, like a relief map',
    lattice:  'The body drifts through a lattice of light',
    electric: 'Knots of energy crawl over glowing lines',
    aurora:   'The palette flows over the wire in slow curtains',
    paint:    'Glowing lines that leave long light trails',
    glass:    'Glowing edges on a dark glass body',
  };

  const _applyWire = () => {
    if (!_wireSel) return;
    const key = _wireSel.value;
    if (_wireDesc) _wireDesc.textContent = _wireDescriptions[key] ?? '';
    r.setWireStyle?.(key);
  };
  if (_wireSel) _wireSel.addEventListener('change', _applyWire);

  // The particle row's twin, guard for guard: a snapshot's unknown key is
  // ignored rather than assigned (an unknown value blanks a <select>), and the
  // apply runs in every mode so the engine files the choice away outside WIRE.
  const _syncWireForVizMode = (vizMode, presetStyle = null) => {
    if (!_wireSel) return;
    if (presetStyle && Array.from(_wireSel.options).some(o => o.value === presetStyle)) {
      _wireSel.value = presetStyle;
    }
    if (_wireWrap) _wireWrap.style.display = vizMode === 'wireframe' ? '' : 'none';
    _applyWire();
  };

  // The viz-mode button row. Declared here so the boot sync just below and
  // _setVizModeBtns further down share one list.
  const _vizBtns = ['surface','wireframe','points'];

  // Boot-time sync: the HTML default viz mode is wireframe (mode-wireframe
  // carries class="active"). Without this, the dropdown would show at boot
  // even though we're in WIRE. Read the active mode button and sync.
  //
  // FIX(#15, r3): ask the #mode-* buttons by id — `.mode-btns` wraps the deform
  // row too, so `.mode-btns .mbtn.active` picked by document order and would
  // read `deform-surface` as the viz mode if the sections were ever reordered.
  {
    const bootMode = _vizBtns.find(
      m => document.getElementById('mode-' + m)?.classList.contains('active')
    ) || 'wireframe';
    _syncMaterialForVizMode(bootMode);
    _syncParticleForVizMode(bootMode);
    _syncWireForVizMode(bootMode);
  }

  // ── Deform mode (Surface / Volume / Collapse) ─────────────────────────────
  //
  // Defined BEFORE the gpu-sel handler below so that handler can call
  // _setDeformMode('collapse') as part of the volume→collapse auto-switch
  // when a user picks an `m:` formula while in volume mode. See the
  // gpu-sel handler for the motivation. Without this ordering the call
  // would hit a temporal dead zone.
  // The live formula/shader selection. Every path writes it — the dropdown by
  // definition, the R/F hotkeys through main.js, and applyState — so it is what
  // work queued for a flat frame asks when it finally runs.
  const _gpuSel        = () => document.getElementById('gpu-sel');
  // (_cpuOwnsSurface — "can the CPU deformation own pos.y right now?" — is
  // defined below the formula slot, whose memory it asks since FIX(review K2).)

  /**
   * Put the bank of hands that speaks to the engine on screen into the formula
   * slot: Formula Detail / Formula Phase for a CPU formula, the four Shader
   * Knobs for a numbered GPU shader.
   *
   * REVERSED (shader knobs): this used to DIM the pair under a numbered shader
   * and show a NO EFFECT line under it. That was FIX(r6) — two live-looking
   * sliders that moved nothing, readouts counting, presets storing, not a pixel
   * changing; the boundary was right and the silence was not. The owner asked
   * for the slot to swap instead: the pair does nothing at all on a numbered
   * entry, while the Shader Knobs, which DO act there, sat three clicks deep in
   * ADVANCED → SHADER EDITOR. #fk-note and the .fk-inert rule are gone.
   *
   * Two rules, one predicate — _slotBanks, just below, which the hold-and-drag
   * keys ask as well (FIX(knob keys)) — and `cpu` is _cpuOwnsSurface's rule:
   * an `m:` value, or none — '' is what a <select> reports when it holds
   * nothing; applyState now reads a snapshot's '' the same way, as no
   * selection, and does not hand it here — see FIX(knobs-K1) in presets.js:
   *   • #formula-knobs-wrap shows iff `cpu`. VOLUME cannot be entered while a
   *     shader owns the surface — _setDeformMode refuses it out loud — so all
   *     three deform modes are live under an `m:` formula and inert under a
   *     numbered one.
   *   • #shader-knobs-wrap shows iff `!cpu`, OR the operator's own shader is
   *     applied — se.customVS / customFS, the test RESET ALL uses below to
   *     decide there is a shader to clear. A custom fragment body colours CPU
   *     formulas too and the shipped default body reads uK1, which is the
   *     workflow documents/shader-editor.md promises, so hiding the sliders
   *     there would hide live controls. Both banks show in that case.
   *   Known and left alone (a render change, not a panel one): the BUILT-IN
   *   fragment program applies Knob 4's palette shift with no uMathMode gate
   *   (shaders.js, `t + uK3 * .47`), so it still acts on a plain CPU formula
   *   while its slider is hidden. MIDI, presets and RESET ALL reach it, and
   *   syncParamUI keeps a hidden slider's value current.
   *
   * It takes the value because applyFormulaValue calls it BEFORE either of its
   * branches writes #gpu-sel — R and F hand in the formula picker's draw, a
   * value the select does not hold yet. (This used to say applyMathFormula
   * writes the dropdown on the flat frame of a morph; it writes it at call
   * time.) applyState passes the snapshot's own value for a second reason: a
   * value this build does not ship blanks a <select>, and the engine was told
   * the snapshot's number, not ''.
   *
   * FIX(knobs-K1): calls with no value — the editor's announcement — used to
   * read #gpu-sel, and that undid the reason above inside the same applyState.
   * A snapshot from a build with more shaders ('41') blanks the select, the
   * engine draws shader 41, applyState's own call put the knobs up — and the
   * next APPLY, editor RESET, or the snapshot's own shader restore re-read the
   * blank select as a CPU formula and put the pair back over a GPU shader.
   * So the slot remembers the last selection it was told (`_slotSel`); every
   * caller that writes #gpu-sel tells it (applyFormulaValue, applyState
   * through ui.syncFormulaKnobsUI, RESET ALL), and a call with no value reuses
   * that rather than asking a select that cannot hold the answer. Only the
   * bind-time call, before anyone has told it anything, reads #gpu-sel.
   *
   * Every road that changes the selection or the live program reaches it:
   *   • ui.applyFormulaValue — the dropdown, and R / F through the picker;
   *   • ui.syncFormulaKnobsUI, which applyState calls right after it writes
   *     #gpu-sel — a preset click, an import, a clip step, the boot restore;
   *   • RESET ALL, after its #gpu-sel write and its shader reset;
   *   • se.cb.onProgramChange, the shader editor saying customVS / customFS
   *     changed — APPLY, the editor's RESET, a preset compiling its shader or
   *     reverting a live one. applyState writes #gpu-sel BEFORE it restores
   *     the shader, so for a snapshot that carries one it is this hook, not
   *     applyState's own call, that settles the slot;
   *   • the bind-time call below.
   */
  const _customShaderLive = () => !!(se?.customVS || se?.customFS);
  let _slotSel = null;   // the last selection the slot was told; null until bind time
  /**
   * The two rules above as one answer: which banks the slot shows for a
   * selection — `pair` (Formula Detail / Phase) and `knobs` (the four Shader
   * Knobs). _syncFormulaKnobs paints it.
   *
   * FIX(knob keys): pulled out of _syncFormulaKnobs so the hold-and-drag keys
   * can ask the same question — B / N reach the pair and Y U H J the knobs
   * only while that bank is on the panel (_keyReaches, by _fsParams below).
   * It reads the slot's LOGICAL state, the same inputs the paint uses (the
   * selection the slot was last told, and whether the operator's own shader is
   * live), never the wrappers' style.display read back: full screen hides the
   * whole panel (fs-hidden) and so does collapsing it, and the keys must keep
   * working in both.
   */
  const _slotBanks = (value = _slotSel ?? _gpuSel()?.value) => {
    const v = value == null ? '' : String(value);
    const cpu = !v || v.startsWith('m:');
    return { pair: cpu, knobs: !cpu || _customShaderLive() };
  };
  const _syncFormulaKnobs = (value = _slotSel ?? _gpuSel()?.value) => {
    _slotSel = value == null ? '' : String(value);
    const show = _slotBanks(_slotSel);
    DOM.formulaKnobsWrap.style.display = show.pair  ? '' : 'none';
    DOM.shaderKnobsWrap.style.display  = show.knobs ? '' : 'none';
  };

  /**
   * Can the CPU deformation own pos.y right now?
   *
   * A GPU shader owns it unless the selection is a CPU formula (`m:…`) or
   * there is no selection at all — the same rule applyState's deformTarget
   * expression states in writing (presets.js) and enforces when it decides
   * whether a snapshot's volume mode can be restored. setVolumeFormula sets
   * uMathMode = 1 and the `if(uMathMode==0)` branch of the vertex program in
   * shaders.js gates the shader's ENTIRE displacement, so the two cannot both
   * be on: one of them draws nothing.
   *
   * FIX(review K2): asked of the formula slot's memory — `_slotBanks().pair`,
   * the very answer the pair bank is painted by and the B / N keys arm by —
   * instead of reading #gpu-sel back. The select cannot hold every selection:
   * a snapshot from a build with more shaders ('41') blanks it while the
   * engine draws shader 41, and a blank select read as "a CPU formula", so
   * VOLUME was accepted over that shader, set uMathMode = 1 and switched its
   * displacement off, while the slot kept the knobs up. One memory answers
   * the slot, the keys, both VOLUME refusals and applyState's no-selection
   * case now. It is only as good as its writers, and every writer of #gpu-sel
   * tells the slot: applyFormulaValue (the dropdown, R and F), applyMathFormula
   * itself, applyState through ui.syncFormulaKnobsUI, RESET ALL, and the
   * bind-time call that reads the shipped value.
   */
  const _cpuOwnsSurface = () => _slotBanks().pair;
  // For applyState: a snapshot that names no selection leaves this one in
  // effect, and its deformMode is judged against it (presets.js, cpuPath).
  ui.formulaOwnsSurface = _cpuOwnsSurface;
  // Which bank each of the slot's params sits in: #formula-knobs-wrap holds the
  // pair's sliders and #shader-knobs-wrap the knobs' (index.html). The drag gate
  // looks a held key's param up here; a param outside the slot (amp, bloom, …)
  // is always on the panel.
  const _SLOT_BANK = { detail: 'pair', phase: 'pair', k0: 'knobs', k1: 'knobs', k2: 'knobs', k3: 'knobs' };
  // UI-only adapter for applyState — the same contract as ui.syncDeformUI and
  // ui.syncVizModeUI: it paints the panel and touches no engine state.
  ui.syncFormulaKnobsUI = _syncFormulaKnobs;
  // The editor announces a change of program; the slot repaints for the
  // selection it was last told (see FIX(knobs-K1) above — not #gpu-sel read
  // back). Guarded because some test hosts hand bindControls an editor with no
  // callback table.
  if (se?.cb) se.cb.onProgramChange = () => _syncFormulaKnobs();
  // Boot: index.html ships the pair shown and the knobs hidden, which is right
  // for the shipped selection (an `m:` formula); this call says it once rather
  // than trusting the markup. FIX(shader knobs): it used to claim to cover "a
  // session restored onto a shader" as well. It never could — bootPersist runs
  // AFTER bindControls (main.js) — and that restore reaches the slot through
  // ui.syncFormulaKnobsUI and the program-change hook instead. Being the first
  // call, it is also the one that reads #gpu-sel and gives `_slotSel` its value.
  _syncFormulaKnobs();

  const _deformBtns    = ['surface','volume','collapse','sides','kaleido'];
  // The number of mirrors is asked for where there are mirrors.
  const _syncMirrorRow = mode => {
    const row = document.getElementById('mirrors-row');
    if (row) row.style.display = mode === 'kaleido' ? '' : 'none';
  };
  const _volWrap       = document.getElementById('volume-formula-wrap');
  const _volSel        = document.getElementById('volume-formula-sel');
  const _volDesc       = document.getElementById('volume-formula-desc');

  // Verbatim copies of VOLUME_FORMULAS[key].description (math-collections.js),
  // and the only text a user ever reads: getVolumeFormulaKeys, the accessor on
  // MathVisualizer, has no caller. So the two tables have to be kept in
  // step by hand — when a description over there is corrected, copy it here in
  // the same commit, or the panel goes on describing the formula that was
  // measured wrong. That is exactly how `breathe`, `lorenzField`,
  // `magneticDipole` and `fluidVortex` ended up stale here after the FIX notes
  // in math-collections.js replaced all four.
  const _volDescriptions = {
    breathe:       'Wave travelling outward along the radius from the centre',
    lorenzField:   'Lorenz field σ=10, ρ=28, β=8/3 — the vector field itself, one displacement per vertex',
    twist:         'Rotation around Y axis proportional to height',
    rippleVolume:  'Spherical wavefronts emanating from origin',
    magneticDipole:'B-field of a magnetic dipole at the origin, regularised at r→0',
    fluidVortex:   'Incompressible vortex flow — ∇·v = 0 exactly',
  };

  // Set deform mode and update UI. `runFormula` (optional) is called inside
  // the same triggerMorphTransition that handles the mode switch, so an
  // auto-switch + formula change happens in one morph animation rather than
  // two competing ones. Without this, the gpu-sel handler doing setMode and
  // setFormula in separate morphs would fire deflate→inflate twice.
  const _setDeformMode = (mode, runFormula) => {
    // FIX(r4): refuse out loud instead of lighting up and doing nothing.
    // The defect was that this button LIED: with a GPU shader selected it went
    // active and opened the formula row while the engine never entered volume
    // mode. Making the engine follow instead would be worse — it would switch
    // off the displacement of a shader #gpu-sel still names, and produce a
    // state applyState explicitly refuses to restore (see deformTarget in
    // presets.js), so the operator could reach a view they cannot save. The
    // shader wins, and the panel says so, in the same voice as the
    // volume→collapse refusal below.
    // No caller pairs 'volume' with runFormula today; if one ever does, its
    // work still happens — a refused mode is not a reason to drop it.
    if (mode === 'volume' && !_cpuOwnsSurface()) {
      ui._showToast?.('⬡ VOLUME needs a CPU formula · a GPU shader owns the surface');
      if (runFormula) r.triggerMorphTransition(runFormula);
      return;
    }
    _deformBtns.forEach(m => {
      const btn = document.getElementById('deform-'+m);
      if (btn) btn.classList.toggle('active', m === mode);
    });
    _syncMirrorRow(mode);
    if (mode === 'volume') {
      _volWrap.style.display = '';
      const key = _volSel.value;
      _volDesc.textContent = _volDescriptions[key] ?? '';
      // The selection this click was made against. Read back at the flat frame
      // for the same reason applyMathFormula reads its own back:
      // setVolumeFormula sets uMathMode = 1, and a shader picked inside the
      // morph window would then draw nothing.
      //
      // The refusal at the top of this function has already established that a
      // CPU formula owns the surface; this guard is the other half — a shader
      // claiming #gpu-sel INSIDE the morph window, after the click was allowed.
      const want = _gpuSel()?.value;
      // Morph transition into volume mode
      r.triggerMorphTransition(() => {
        if (_gpuSel()?.value === want && ui.mathViz) ui.mathViz.setVolumeFormula(key);
        if (runFormula) runFormula();
      });
    } else {
      _volWrap.style.display = 'none';
      // Morph transition into surface/collapse mode
      r.triggerMorphTransition(() => {
        if (ui.mathViz) ui.mathViz.setMode(mode);
        if (runFormula) runFormula();
      });
    }
  };

  /**
   * The finish a preset should record.
   *
   * FIX: captureState read render.currentMaterial, and WIRE/PTS force Matte for
   * as long as they are on screen — so a preset saved in either mode recorded
   * Matte and handed it back on the way out, losing the operator's pick. The
   * pick itself lived only as a closure variable in this file with no reader.
   * In SURF the live finish is the answer; anywhere else it is what a return to
   * SURF would restore.
   */
  ui.getPresetMaterial = () => (r.vizMode === 'surface' ? r.currentMaterial : _savedMaterial) ?? 'matte';

  /**
   * Apply a CPU (`m:`) formula, moving the deform panel with the engine.
   *
   * MathVisualizer.setFormula auto-exits volume mode — the 192 scalar formulas
   * have nothing to apply there — and the panel has to follow, or it describes
   * a mode the engine has left.
   *
   * FIX: this used to live inside the dropdown's change handler only, while the
   * R and F hotkeys called setFormula through their own path in main.js. So a
   * hotkey press in DEFORM: VOLUME moved the engine to Collapse and left
   * VOLUME highlighted with its formula row open — one click away from writing
   * a volume formula that no longer applies. Exposed on `ui` so the hotkeys use
   * the same one, which is what their own JSDoc already claims.
   *
   * @param {string}     colId  — collection id
   * @param {string}     key    — formula key
   * @param {function}   [onFlat] — extra work for the same flat frame (R's
   *                                shape swap: two morphs would cancel out)
   */
  ui.applyMathFormula = (colId, key, onFlat) => {
    const want = `m:${colId}:${key}`;
    // Written here rather than assumed: the guard below reads this value back
    // at the flat frame, so the claim "this formula is the selection" has to be
    // made by the same function that later checks it. Both callers write it
    // too — the dropdown because the value came from it, main.js explicitly —
    // and a third caller that forgot would otherwise get a formula that
    // silently never arms.
    _gpuSel().value = want;
    // FIX(review K2): and a writer of #gpu-sel tells the slot, which
    // _cpuOwnsSurface and the keys ask in its place. applyFormulaValue, the
    // one caller today, has told it already; this is for the next caller, so
    // it cannot leave VOLUME judged against the selection before it.
    _syncFormulaKnobs(want);
    const runFormula = () => {
      if (onFlat) onFlat();
      // FIX(r2): ask what is selected NOW. The flat frame is up to 400 ms
      // away, and by then a GPU shader — from this dropdown, from R/F, or from
      // an applied preset — may own the surface. Arming the formula then sets
      // uMathMode = 1, and the shader's displacement is gated on
      // uMathMode == 0, so it draws nothing at all.
      //
      // This replaces render.cancelPendingMorph(), which was both too blunt
      // and wired to only two of the three entry points: it dropped the whole
      // queued closure, and applyState bundles the shape swap into that same
      // closure. #gpu-sel is the one value every path writes, so asking it
      // covers all three and leaves the rest of the queue alone.
      if (_gpuSel().value !== want) return;
      if (ui.mathViz) ui.mathViz.setFormula(colId, key);
    };
    const isVolumeActive = document.getElementById('deform-volume')?.classList.contains('active');
    if (isVolumeActive) {
      // Combined: switch mode AND apply formula inside one morph.
      _setDeformMode('collapse', runFormula);
      ui._showToast?.('Volume → Collapse · scalar formulas need a surface mode');
    } else {
      r.triggerMorphTransition(runFormula);
    }
  };

  /**
   * Apply a #gpu-sel value — a CPU formula or a GPU shader — for whoever asked:
   * this dropdown or the R and F hotkeys. (A preset does not come through here:
   * applyState writes #gpu-sel and drives the engine itself.)
   *
   * The CPU branch carries the volume→collapse auto-switch (the 192
   * m:-formulas are scalar fields, Z = f(x,y), and only fit Surface and
   * Collapse; Volume uses a separate registry of vector fields, so without the
   * switch the formula change appeared to do nothing — setFormula updates
   * _formulaFn while _tickVolume only reads _volumeFn).
   *
   * FIX: main.js kept its own copy of this branch, and the doc block over it
   * claimed "the three entry points cannot drift apart" while being the drift.
   * Its copy could not be tested either — reaching it means importing main.js,
   * which boots the whole app. One function now, in the layer that owns the
   * panel, and main.js calls it.
   *
   * @param {string}   value    — 'm:collection:key' or a numeric shader index
   * @param {function} [onFlat] — extra work for the flat frame. R passes its
   *   shape swap: for a CPU formula both must land inside ONE morph (two would
   *   cancel each other), while a GPU shader has no geometry morph of its own —
   *   uMode crossfades — so the shape gets a morph to itself.
   */
  ui.applyFormulaValue = (value, onFlat) => {
    const val = String(value);
    // The dropdown, R and F end here, so this call swaps the slot for all of
    // them. FIX(shader knobs): this said applyState did too; it writes #gpu-sel
    // itself and calls ui.syncFormulaKnobsUI.
    _syncFormulaKnobs(val);
    if (val.startsWith('m:')) {
      const [, colId, key] = val.split(':');
      ui.applyMathFormula(colId, key, onFlat);
      return;
    }
    // GPU shader — deactivate math and switch uMode with crossfade. A formula
    // still queued for a flat frame disarms itself when it gets there and finds
    // this value in #gpu-sel — see applyMathFormula.
    _gpuSel().value = val;
    if (ui.mathViz) ui.mathViz.deactivate();
    // FIX: the third door out of VOLUME. Two were already guarded — picking an
    // `m:` formula in VOLUME moves the panel with the engine (applyMathFormula
    // above), and clicking VOLUME while a shader owns the surface is refused
    // out loud (_setDeformMode) — but a shader picked WHILE volume was lit went
    // through neither. deactivate() clears `active` and uMathMode and leaves
    // `_mode` where it was, so the engine left volume mode and nothing told the
    // panel: VOLUME stayed highlighted with its formula row open, describing a
    // mode nothing was in, and a second click on the lit button was refused by
    // the guard above. Worse, captureState reads mathViz._mode, so the snapshot
    // carried deformMode:'volume' beside a numeric gpuSelVal — the one pair
    // applyState's deformTarget refuses to restore, which means the preset came
    // back as SURFACE rather than as the screen it was saved from.
    //
    // 'surface' rather than 'collapse' for the same reason applyState picks it:
    // with the CPU deformation off, an undeformed surface under the shader is
    // what the viewer is actually looking at. COLLAPSE is deliberately left
    // alone — it never touches uMathMode, so it round-trips over a shader and
    // applyState honours it.
    if (document.getElementById('deform-volume')?.classList.contains('active')) {
      ui.mathViz?.setMode('surface');
      ui.syncDeformUI('surface');
      ui._showToast?.('Volume → Surface · a GPU shader owns the surface');
    }
    r.setGPUModeAnimated(+val);
    if (onFlat) r.triggerMorphTransition(onFlat);
  };

  document.getElementById('gpu-sel').addEventListener('change', e => ui.applyFormulaValue(e.target.value));

  // ── Viz mode buttons ──────────────────────────────────────────────────────
  //
  // FIX(#15, r2): `.mbtn` is shared by three unrelated rows — viz mode
  // (#mode-*), deform (#deform-*) and the clip time base (#clip-mode-*). Toggle
  // only inside our own group: a blanket `.active` clear un-lights rows nobody
  // down the call path lights back up. (_vizBtns lives up by the boot sync.)
  const _setVizModeBtns = (mode) => {
    _vizBtns.forEach(m => {
      const btn = document.getElementById('mode-' + m);
      if (btn) btn.classList.toggle('active', m === mode);
    });
  };

  _vizBtns.forEach(mode => {
    document.getElementById('mode-'+mode).addEventListener('click', () => {
      _setVizModeBtns(mode);
      r.setVizModeGPU(mode);
      // Material is only meaningful on filled surfaces — force Matte and
      // hide the dropdown in WIRE/PTS, restore the saved material in SURF.
      _syncMaterialForVizMode(mode);
      // Mirror image for particles: their row belongs to PTS and nowhere else.
      _syncParticleForVizMode(mode);
      // And the wire style's row to WIRE.
      _syncWireForVizMode(mode);
    });
  });

  // ── Deform mode buttons ───────────────────────────────────────────────────
  _deformBtns.forEach(mode => {
    const btn = document.getElementById('deform-'+mode);
    if (btn) btn.addEventListener('click', () => _setDeformMode(mode));
  });

  // ── UI-sync adapters for applyState ───────────────────────────────────────
  //
  // FIX(#15): the mode helpers above are closures inside bindControls and so
  // invisible to presets.js applyState — hence two thin adapters on `ui`,
  // rather than widening those closures into module scope.
  //
  // Contract: UI ONLY. The caller has already applied the mode to the engine;
  // these must not re-drive it, or preset apply would stack a second morph
  // transition on the one already running. Both are null-safe so a stripped
  // HTML variant can't turn a preset load into a TypeError.

  /**
   * Mirror a deform mode into the panel: #deform-* active state,
   * #volume-formula-wrap visibility, #volume-formula-sel selection.
   * Does NOT call mathViz.setMode / setVolumeFormula.
   *
   * @param {'surface'|'volume'|'collapse'|'sides'|'kaleido'} mode
   * @param {string|null} volumeKey Volume formula id; only meaningful when
   *                                mode === 'volume'. Ignored otherwise.
   */
  ui.syncDeformUI = (mode, volumeKey = null) => {
    _deformBtns.forEach(m => {
      const btn = document.getElementById('deform-' + m);
      if (btn) btn.classList.toggle('active', m === mode);
    });
    _syncMirrorRow(mode);
    if (mode !== 'volume') {
      if (_volWrap) _volWrap.style.display = 'none';
      return;
    }
    if (_volSel && volumeKey) {
      // Guard against a preset carrying a formula id this build doesn't ship:
      // assigning an unknown value to a <select> silently blanks it, which
      // would leave the picker empty and the description stale.
      const known = Array.from(_volSel.options).some(o => o.value === volumeKey);
      if (known) _volSel.value = volumeKey;
    }
    // Read back from the <select> so the description always describes what
    // the user can actually see selected.
    const key = _volSel ? _volSel.value : volumeKey;
    if (_volDesc) _volDesc.textContent = _volDescriptions[key] ?? '';
    if (_volWrap) _volWrap.style.display = '';
  };

  /**
   * Mirror a viz mode into the panel: the #mode-* active state plus the same
   * material show/hide/restore logic the mode buttons run.
   * Does NOT call r.setVizModeGPU.
   *
   * FIX(#15, r2): touches only the #mode-* row (via _setVizModeBtns) — the
   * deform and clip time-base rows share `.mbtn` and must keep their highlight.
   *
   * @param {'surface'|'wireframe'|'points'} mode
   * @param {string|null} material  Material key from the snapshot being applied.
   *   It becomes the remembered pick: shown immediately in SURF, restored on
   *   the way back from WIRE/PTS (where Matte stays forced). Omit for a plain
   *   UI refresh that must leave the material choice alone.
   * @param {string|null} particleStyle  Particle style from the same snapshot,
   *   for the PTS row. Same contract: omit to leave the current choice alone,
   *   and an unknown key is ignored rather than blanking the dropdown.
   * @param {string|null} wireStyle  Wire style from the same snapshot, for the
   *   WIRE row — the same contract once more.
   */
  ui.syncVizModeUI = (mode, material = null, particleStyle = null, wireStyle = null) => {
    _setVizModeBtns(mode);
    // all three no-op when their select is absent
    _syncMaterialForVizMode(mode, material);
    _syncParticleForVizMode(mode, particleStyle);
    _syncWireForVizMode(mode, wireStyle);
  };

  if (_volSel) {
    _volSel.addEventListener('change', () => {
      const key = _volSel.value;
      _volDesc.textContent = _volDescriptions[key] ?? '';
      // The other door into volume mode, and a rule enforced on one of two
      // adjacent doors is not a rule — this row stays visible if a shader is
      // picked after volume mode was entered, and a nudge here would then set
      // uMathMode = 1 behind the shader's back.
      if (!_cpuOwnsSurface()) {
        ui._showToast?.('⬡ VOLUME needs a CPU formula · a GPU shader owns the surface');
        return;
      }
      // And the same declare-and-re-read for a shader that claims #gpu-sel
      // inside the morph window, after this change was allowed.
      const want = _gpuSel()?.value;
      // Morph on volume formula change too
      r.triggerMorphTransition(() => {
        if (_gpuSel()?.value === want && ui.mathViz) ui.mathViz.setVolumeFormula(key);
      });
    });
  }

  // ── Audio sliders ─────────────────────────────────────────────────────────
  // Slider id, value display id, range and engine-write target all live in
  // params.js. bindParamSliders wires the <input> events for every entry
  // that declares a slider key.
  bindParamSliders(ctx);

  DOM.colorSel.addEventListener('change', e => {
    a.colorIdx = +e.target.value;
    r.setColorSchemeAnimated(+e.target.value);
    ui.autoColor?.defer();
  });

  // ── AUTO COLOUR ───────────────────────────────────────────────────────────
  // Same shape as AUTO MATERIAL above, over the palette pool. The write path
  // deliberately mirrors the Q/E/R hotkeys (audio.colorIdx + engine crossfade +
  // dropdown) rather than going through applyParam: applyParam would re-enter
  // PARAMS.colorIdx.set, which starts the crossfade again at its own default
  // duration and would undo the longer, cadence-scaled fade asked for here.
  ui.autoColor = new AutoCycler({
    pool:      ALL_SCHEMES,
    current:   () => a.colorIdx,
    isPlaying: () => !!a.isPlaying,
    bpm:       () => a.estimatedBpm,
    apply:     (idx, ms) => {
      a.colorIdx = idx;
      r.setColorSchemeAnimated(idx, { duration: ms });
      if (DOM.colorSel) DOM.colorSel.value = String(idx);
    },
    onToggle:  on => DOM.colorAuto?.classList.toggle('active', on),
  });
  DOM.colorAuto?.addEventListener('click', () => ui.autoColor.toggle());

  // ── NIGHT ─────────────────────────────────────────────────────────────────
  // One switch for a dark room. It writes no bloom setting. Through
  // r.setNightly it writes one shader uniform — uGlare, the lamp multiplier,
  // 0.65 → 0.45 — and, when it is switched on over a scheme below
  // NIGHT_SCHEME_FIRST, one palette number; over a NIGHT palette it leaves the
  // choice alone. Both writes are guarded on the mode being ON, so switching it
  // off restores uGlare and touches nothing else — the palette it moved you to
  // stays, because a palette is a choice and the mode does not take choices
  // back.
  //
  // What it does NOT do, deliberately: it moves no bloom setting, so the dark
  // can still be lifted with it. The specular keeps its colour and its treble
  // keying — the 28.08 decision (owner: "leave it, we'll take it out if it
  // looks bad") — but since 01.09 NIGHT scales it, along with the studio
  // soft-boxes and the material highlight, through uGlare. The mode's darkness
  // comes from the NIGHT palettes clearing the bloom threshold on peaks and
  // sitting under it at rest, and from that lamp multiplier, together.
  //
  // @param {boolean} on
  // @param {{keepPalette?: boolean}} [opts] — keepPalette leaves the current
  //        scheme alone. Preset restore passes it: the snapshot carries the
  //        palette it wants and applies it separately, and switching here
  //        first would either be overwritten a moment later or, if the order
  //        ever flipped, quietly overwrite the snapshot.
  ui.setNightly = (on, opts = {}) => {
    on = !!on;
    // FIX(night): a mode that is already where it is asked to be does nothing.
    // Not an optimisation — the two lines below build brand-new ShuffleBags,
    // and a new bag is a new deck, so re-asserting the mode silently reset the
    // no-repeat guarantee both pools advertise. That is not a rare path:
    // captureState writes `nightly` unconditionally, so applyState re-asserts
    // it on every preset click, every import, every boot restore and every
    // ClipPlayer step — and a clip stepping every 5 s under an 8-bar cadence
    // meant every automatic draw came from a virgin deck. Read r.nightly here,
    // before r.setNightly(on) overwrites the answer.
    if (r.nightly === on) return;
    r.setNightly(on);
    document.body.classList.toggle('nightly', on);
    DOM.nightBtn?.classList.toggle('active', on);

    // Both unattended pickers, together: AUTO COLOUR lives here, the R/Q bag
    // lives in main.js and registers itself. Narrowing one and not the other
    // would leave a bright palette one keypress away from a mode whose whole
    // claim is that it does not do that.
    ui.autoColor?.setPool(on ? NIGHT_SCHEMES : ALL_SCHEMES);
    ui.onColorPoolChange?.(on);

    // Switching on while a bright palette is up would leave the mode looking
    // broken — grid dimmed, picture still glaring. (FIX(stars): this used to
    // say "stars gone" as well; NIGHT stopped hiding the starfield in r6, and
    // taking it out is the STARS button's job now.)
    //
    // FIX(night): asking a.colorIdx alone was asking the wrong question. What
    // is on screen is mix(getColor(uCM), getColor(uCMNext), uCMBlend), and
    // a.colorIdx names only the DESTINATION — AUTO COLOUR writes it at fire
    // time, before the fade has moved a pixel. That gap used to be at most 3 s
    // of a 16 s period; then the fade grew to fill the whole period
    // (auto-cycle.js, fadeRatio 1) and the destination stopped describing the
    // picture at all. Two different wrongs, so two answers.
    if (on && !opts.keepPalette) {
      const showing = r.U?.uCM?.value ?? a.colorIdx;
      if (a.colorIdx < NIGHT_SCHEME_FIRST) {
        // Heading somewhere bright: move it. Through the same write path AUTO
        // COLOUR uses, so the dropdown and the engine stay in step, and to a
        // fixed scheme rather than a draw — a mode you turn on should look the
        // same each time you turn it on.
        const idx = NIGHT_SCHEMES[0];
        a.colorIdx = idx;
        r.setColorSchemeAnimated(idx);
        if (DOM.colorSel) DOM.colorSel.value = String(idx);
        ui.autoColor?.defer();
      } else if (showing < NIGHT_SCHEME_FIRST) {
        // Already bound for a NIGHT palette — AUTO COLOUR drew one, or the
        // operator picked one — but still showing the bright scheme it is
        // crawling away from, for up to a minute of an idle-cadence fade.
        // Keep the destination and shorten the journey to a hand-pick's
        // length; overwriting it with scheme 44 would throw away a choice that
        // already satisfies the mode.
        r.setColorSchemeAnimated(a.colorIdx);
        ui.autoColor?.defer();
      }
      // defer() on both, because this is a hand on a button and every other
      // manual colour write defers: the dropdown above, Q/E/R through
      // main.js's _pickColorScheme, the MIDI knob. Assigning DOM.colorSel.value
      // from script fires no change event, so nothing else would — and without
      // it AUTO COLOUR could crossfade the mode's own opening palette away a
      // fraction of a second later.
    }
    // Leaving NIGHT keeps whatever is on screen. The palettes are ordinary
    // members of the catalogue and a good look should not evaporate because
    // the furniture came back.
  };
  DOM.nightBtn?.addEventListener('click', () => ui.setNightly(!r.nightly));

  // ── STARS ─────────────────────────────────────────────────────────────────
  // The starfield behind the body, and only that: the grid has its own button,
  // background colour and fog are TRANSPARENT BG's output settings, and the
  // solar orbits, Spectrum Rings and an imported model are the subject.
  //
  // One painter, modelled on ui.setNightly rather than on the grid. The grid's
  // look is written in three places (main.js's click, presets.js's apply and
  // RESET ALL below) and the G hotkey writes none of them, which is how its
  // button can go stale. Here the click, every applyState (preset, import,
  // clip step, boot restore) and RESET ALL all come through this one function,
  // so the button cannot disagree with the engine.
  //
  // The button paints the WISH (r.starsOn), not stars.visible: while
  // TRANSPARENT BG is on the stars are hidden either way, and the button keeps
  // saying what will come back when it is switched off. Bound here rather than
  // in main.js so tests/controls-wiring.test.js can drive it.
  ui.setStars = on => {
    r.setStarsOn(!!on);
    DOM.btnToggleStars.style.opacity = r.starsOn ? '1' : '0.45';
  };
  DOM.btnToggleStars.addEventListener('click', () => ui.setStars(!r.starsOn));

  // ── Camera reset / auto-rot ───────────────────────────────────────────────
  DOM.btnReset.addEventListener('click', () => {
    r.camera.position.set(5.5, 4.2, 6.8);
    r.orbit.target.set(0, .1, 0);
    r.orbit.update();
  });

  // ── Reset ALL — hard reset to startup state ──────────────────────────────
  // Restores: shape (Pyramid Smooth), formula (Nonlinear Pendulum Phase),
  // viz mode (Wireframe) + material (Matte), color scheme (Amber, idx 16),
  // grid (OFF), stars (ON), camera (looking up at object's bottom), all
  // sliders to defaults, deform mode (surface), freeze-frame (off), custom
  // shader (cleared), formula slot (Detail / Phase shown, Shader Knobs hidden).
  //
  // FIX(#2/#28): the Amber line above only holds while PARAMS.colorIdx.default
  // is 16 — resetParamsToDefault() runs last and stomps the explicit write
  // below. Keep params.js, main.js and index.html's `selected` in agreement.
  DOM.btnResetAll.addEventListener('click', () => {
    // ── AUTO COLOUR / AUTO MATERIAL off ───────────────────────────────────
    // They are modes, not values, and this button means "back to the startup
    // state". Left armed, they would undo the reset a few seconds later — from
    // a control the user had forgotten was on.
    ui.autoColor?.disable();
    ui.autoMaterial?.disable();
    ui.autoLook?.disable();
    // FIX(night): and NIGHT, which is a mode by the same test. Nothing undoes
    // it transitively: resetParamsToDefault sweeps only registered PARAMS and
    // AutoCycler.disable() leaves a pool alone. Left on, "back to the startup
    // state" landed on bright Amber with the grid still dimmed and both
    // unattended pickers still locked to the NIGHT ten — verbatim the picture
    // setNightly's own comment calls broken — and the capture-phase autosave in
    // presets.js then wrote it back, so it survived the reload too.
    // FIX(stars): this used to add "under a starless sky" and say "the
    // starfield has no other writer". Neither holds: NIGHT has not touched the
    // stars since r6, and the starfield's own switch is STARS, reset below.
    ui.setNightly?.(false);
    ui.setSoundShape?.(SOUND_DEFAULTS);

    // ── Visual mode + shape + formula ─────────────────────────────────────
    // FIX(#15, r3): route the viz-mode reset through the same engine call + UI
    // adapter as every other mode switch. A blanket `.mbtn` clear here left the
    // clip time-base row dark, and setVizModeGPU alone left a mirror material
    // live in WIRE with its dropdown hidden. 'matte' also resets the remembered
    // SURF pick, which would otherwise outlive the reset — and 'squares' does
    // the same for the remembered PTS particle style, and 'classic' for the
    // wire style, which unlike those two is on screen the moment this lands.
    r.setVizModeGPU('wireframe');
    ui.syncVizModeUI('wireframe', 'matte', 'squares', 'classic');

    r.setShapeAnimated('pyramid-smooth');
    DOM.shapeSel.value = 'pyramid-smooth';

    // CPU formula via morph transition (deflate → swap → inflate).
    // Shape swap and formula switch are combined in one morph callback so
    // they both apply at the flat frame.
    const bootSel = 'm:differentialEqs:pendulumNonLinear';
    DOM.gpuSel.value = bootSel;
    r.triggerMorphTransition(() => {
      r.setShape('pyramid-smooth');
      if (ui.mathViz) ui.mathViz.setFormula('differentialEqs', 'pendulumNonLinear');
    });

    // Color scheme — Amber (option 16).
    // FIX(#2): duplicates what resetParamsToDefault() does below via
    // PARAMS.colorIdx.set — kept for the immediate visual response, before the
    // full param sweep. Source of truth is PARAMS.colorIdx.default; changing
    // the number only here would be silently undone by the sweep.
    a.colorIdx = 16;
    r.setColorSchemeAnimated(16);
    DOM.colorSel.value = '16';

    // Deform mode — surface. FIX(#15, r3): same split, engine call plus the
    // shared adapter, so this row can't drift from what _setDeformMode paints.
    if (ui.mathViz) ui.mathViz.setMode('surface');
    ui.syncDeformUI('surface');

    // Grid OFF.
    if (r.grid) r.grid.visible = false;
    DOM.btnToggleGrid.style.opacity = '0.45';
    ui.setStars(true);  // Stars ON — the shipped sky; the button repaints with it

    // All registered params (amp, wave-int, bandDepth, bass/treble-sens, bloom,
    // colorIdx, rotSpeed) reset to their factory defaults declared in params.js.
    resetParamsToDefault(ctx);

    // ── Camera — bottom-up view of the object ─────────────────────────────
    // Position directly below origin, slight z-offset to avoid gimbal lock,
    // looking up at the object center.
    r.camera.position.set(0, -7, 0.001);
    r.orbit.target.set(0, 0, 0);
    r.camera.fov = 45;
    r.camera.updateProjectionMatrix();
    r.camera.up.set(0, 1, 0);
    r.orbit.update();

    // Physics preset back to the factory one. Auto-rotate is cleared AFTER
    // the script reset below, not here — see the note there.
    cam.setCamPhysics('dark_matter');

    // Reset camera programmer.
    // FIX(#24, r4): through resetScript(), which also puts the default template
    // back in the editor and drops cpSource. Clearing only cpActive/cpFn left
    // the script text sitting in #ce-code, and this button's own autosave —
    // it is inside .controls-panel, and it moves the camera — wrote that text
    // straight back to the persisted snapshot ~1.5 s later. That used to be
    // laundered by the boot-time blanking; now that a reload restores the
    // script (as it should), RESET ALL has to actually reset it.
    // FIX(r11): "does not touch autoRot" — which is what this comment used to
    // claim — was false. resetScript() ends with setCamPhysics('dark_matter'),
    // and that setter's own last two lines are `this.autoRot = true` and
    // `onAutoRotChanged(true)`. So the button labelled RESET ALL, whose stated
    // contract is "Auto-rotate starts OFF — the user opts in", switched
    // auto-rotate ON and repainted the button to say so, twelve lines after
    // clearing it. The carefully placed bottom-up view above lasted less than a
    // frame with the physics orbit running. Clearing it after the script reset
    // is the whole fix; the ordering is the contract now, and a test holds it.
    cam.resetScript();
    cam.autoRot = false;
    cam.cb.onAutoRotChanged(false);
    cam.cpKeyframes = [];
    cam.cpKfHeld = false;
    cam.cpSelectedKf = null;
    cam.buildTimeline();

    // Custom shader cleared.
    if (se && (se.customVS || se.customFS)) {
      se.reset?.();
    }

    // The formula slot, after BOTH writes that decide it: the #gpu-sel one
    // above and the shader reset just here. The boot formula is a CPU one, so
    // Detail / Phase come back and the Shader Knobs go. FIX(shader knobs):
    // this handler wrote #gpu-sel and never told the slot, so a reset from a
    // numbered shader left it describing the shader — a dimmed pair and a NO
    // EFFECT line over a live formula before the swap, the knobs in place of
    // the pair after it. se.reset() announces through onProgramChange as well;
    // this call does not lean on that, because with no custom shader live
    // there is nothing to reset and nothing is announced. And when it does
    // announce, the slot still remembers the selection from before the reset
    // (FIX(knobs-K1): the announcement reuses it), so it is this explicit call
    // that tells the slot bootSel — in the same task, before any frame.
    _syncFormulaKnobs(bootSel);

    // Freeze-frame off — the freeze flag lives in main.js, so click through.
    if (DOM.btnFreezeFrame.textContent.includes('RESUME')) DOM.btnFreezeFrame.click();

    // Stop clip player if running.
    if (ui._clip?.playing) ui._clip.stop();

    // Clear auto-persisted state — without this, the next reload would
    // restore whatever was here before the reset.
    ui._clearPersisted?.();

    ui._showToast('⟳ Reset to defaults');
  });

  // ── Auto-rotate button — controls only the camera orbit ───────────────
  // Volume-formula time is paused by the STOP MOTION button (#btn-freeze-frame),
  // not here, so 'twist' and friends keep evolving while the camera is parked.
  const _syncAutoRot = () => {
    DOM.btnAr.textContent =
      cam.autoRot ? '↺ AUTO-ROTATE: ON' : '⏹ AUTO-ROTATE: OFF';
  };

  DOM.btnAr.addEventListener('click', () => {
    cam.autoRot = !cam.autoRot;
    _syncAutoRot();
    // Switching auto-rotate on by hand outranks the clip player's camera:
    // from here on its steps change the look but not the viewpoint, so a
    // Camera Programmer armed mid-clip keeps running past the next preset.
    // Switching it off hands the camera back. Both are no-ops when no clip
    // is playing (see ClipPlayer.claimCamera).
    if (cam.autoRot) ui._clip?.claimCamera(); else ui._clip?.releaseCamera();
  });
  // Orbit user interaction
  let autoRotTimer = null;
  r.orbit.addEventListener('start', () => {
    cam.userInt = true;
    if (cam.autoRot) {
      clearTimeout(autoRotTimer);
      // Dragging the view kills auto-rotate — same end state as the button,
      // so the clip player takes its camera back here too.
      autoRotTimer = setTimeout(() => {
        cam.autoRot = false;
        _syncAutoRot();
        ui._clip?.releaseCamera();
      }, 500);
    }
  });
  r.orbit.addEventListener('end', () => {
    cam.userInt = false;
    clearTimeout(autoRotTimer);
  });

  // ── Controls panel collapse → floating button ────────────────────────────
  // Note: declared early so _enterFS / _exitFS can capture `panel` via closure.
  const panel       = document.querySelector('.controls-panel');
  const collapseBtn = document.getElementById('ctrl-collapse');

  // FIX: the class is the state. This kept a module-local boolean while the
  // inline script in index.html toggled the class directly — two owners of one
  // fact, on the same element and the same header. A mobile swipe writes the
  // class without the boolean knowing, so the next header tap set the boolean
  // to a value the class already had and the panel did not move. The duplicate
  // listener in index.html went with this change; the swipe handlers there stay,
  // because they already write the same class.
  DOM.ctrlHeader.addEventListener('click', () => {
    const collapsed = panel.classList.toggle('collapsed');
    collapseBtn.style.display = collapsed ? 'none' : '';
    if (collapseBtn) collapseBtn.textContent = collapsed ? '▲' : '▼';
  });

  // ── Enhanced fullscreen mode ──────────────────────────────────────────────
  let _fsActive = false;

  // FIX: hide the panel only once the browser has actually gone fullscreen.
  // This used to fire the request, swallow any failure and hide the panel
  // regardless — and `fs-hidden` is `opacity:0;pointer-events:none`, with
  // #btn-fullscreen (the control that would undo it) living inside that very
  // panel. So where the request cannot succeed — no requestFullscreen at all,
  // which is the case the optional chaining was there for, or a promise
  // rejected by an iframe without allow="fullscreen" — no `fullscreenchange`
  // ever arrives either, and the entire panel stayed invisible and unclickable
  // for the rest of the session. Nothing else could bring it back.
  const _enterFS = async () => {
    const req = document.documentElement.requestFullscreen;
    if (!req) {
      ui._showToast?.('⚠ Fullscreen is not available in this browser');
      return;
    }
    try {
      await req.call(document.documentElement);
    } catch (_) {
      // Refused by policy (embedded without allow="fullscreen") or by the user.
      ui._showToast?.('⚠ Fullscreen was refused by the browser');
      return;
    }
    panel.classList.add('fs-hidden');
    document.body.style.cursor = 'none';
    _fsActive = true;
    DOM.btnFullscreen.textContent = '✕ EXIT FULLSCREEN';
  };

  const _exitFS = () => {
    if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
    panel.classList.remove('fs-hidden');
    document.body.style.cursor = '';
    _fsActive = false;
    DOM.btnFullscreen.textContent = '🖵 FULLSCREEN';
  };

  DOM.btnFullscreen.addEventListener('click', () => {
    _fsActive ? _exitFS() : _enterFS();
  });

  document.addEventListener('fullscreenchange', () => {
    if (!document.fullscreenElement && _fsActive) _exitFS();
  });

  // ── Keyboard-drag slider control (works in fullscreen AND normal mode) ──
  // Hold key + drag mouse/touchpad horizontally to adjust the mapped param.
  //
  // Each entry maps a key to a PARAMS id, and the span one 600 px sweep covers
  // is dragRange(PARAMS[id]) in params.js. For the audio and bloom keys that is
  // DRAG_FLOOR up to extendedMax, a comfortable reach rather than a ceiling, so
  // the drag can push the value beyond the slider's visible HTML max; for the
  // formula slot's six (dragBounded) it is exactly [min..max], with no floor,
  // and the drag stops at both ends. dragRange's docblock says why each.
  // applyParam handles engine write + slider grow + display sync uniformly, so
  // the slider remains a usable fine-tuner after an extension instead of
  // clamping back.
  //
  // FIX(knob keys), 08.10.2026: this used to say "two key letters per param —
  // original L/K/J/N/B (right side of the keyboard) plus aliases Z/X/V/C/A
  // (left side)". The owner asked for every knob in the formula slot to have a
  // key — B Formula Detail, N Formula Phase, Y U H J Shader Knobs 1-4 — and B,
  // N and J left Bloom, Wave Intensity and Amplitude to do it. Those three
  // answer to their left-hand letters alone now (A, C, V), so only Bass and
  // Treble Sensitivity keep a letter in each cluster (L/X, K/Z). The six take
  // no alias: none was asked for, and the left-hand cluster has no free letter.
  // Every entry still names a PARAMS id, so two letters on one param share one
  // state, and adding a letter is a one-line change here.
  //
  // Y and H had tap-actions — the glitch punch and the hint overlay. They moved
  // to P and I in main.js rather than being dropped, for the reason S's did on
  // 01.09: a letter cannot hold both. Arming a drag calls preventDefault, and
  // the tap would fire on every arm. tests/hotkey-map.test.js holds that rule
  // against both files.
  //
  // The six reach only the bank of the formula slot that is on the panel — see
  // _keyReaches below.
  const _fsParams = {
    // Audio and bloom. L / K are the original right-hand letters; X Z V C A
    // the left-hand cluster, where the fingers are while the right hand is on
    // the mouse.
    'l': 'bassSens',
    'k': 'trebleSens',
    'x': 'bassSens',
    'z': 'trebleSens',
    'v': 'amp',
    'c': 'waveInt',
    'a': 'bloom',
    // Spectrum Rings, added 01.09. It has no alias in the
    // other cluster because the letter next to it is taken; S sits by the left
    // cluster, where the fingers already are.
    //
    // S had a tap-action before this — glitch + bloom punch + beat-ring flash —
    // and that moved to Y rather than being dropped (and on to P on 08.10, when
    // Y became Shader Knob 1). A letter cannot hold both: arming a drag calls
    // preventDefault, and the tap-action would fire on every arm.
    's': 'bandDepth',
    // The formula slot, in the owner's order: the pair on a CPU formula, the
    // four Shader Knobs on a numbered SHADER MODE entry or a custom shader.
    'b': 'detail',
    'n': 'phase',
    'y': 'k0',
    'u': 'k1',
    'h': 'k2',
    'j': 'k3',
  };
  // The same hand under CYMATICS, where the letters above move nothing on
  // screen. Neighbours keep their sense: V is still how big, C how it is wound.
  const _sndParams = {
    'c': 'sndDelay', 's': 'sndTrail', 'v': 'sndSize', 'x': 'sndWidth',
    'b': 'sndSpin', 'n': 'sndLight', 'a': 'bloom',
    // Bass and treble here too, as the level of their own voices.
    'l': 'sndLow', 'k': 'sndHigh', 'z': 'sndHigh',
  };
  // On the plate the two that shape a thread shape the plate.
  const _plateParams = { ..._sndParams, 'c': 'sndPlate', 's': 'sndShake', 'u': 'sndWave' };
  const _dragParam = letter => {
    const snd = ui.soundShape;
    return (!snd?.on ? _fsParams : snd.settings.view === 'plate' ? _plateParams : _sndParams)[letter];
  };
  /**
   * The drag keys being held, oldest first: physical key → the map letter it
   * went down as.
   *
   * FIX(review K4/K5): this was one `_dragKey`, matched by e.key on keyup.
   * Two things went wrong with that.
   *   • One slot. Y U H J sit side by side and are played as a cluster, and
   *     rolling from Y to U and letting go of U cleared the slot while Y was
   *     still down. Windows resumes no auto-repeat for the earlier key, so
   *     nothing re-armed it: Y held, and dead. A set of held keys, with the
   *     drag going to the most recent one still down that reaches its param
   *     (_dragTarget), hands the drag back to Y.
   *   • Matched by character. A keyup reports e.key for the modifiers at
   *     release, so L released with AltGr down arrives as 'ł' (N as 'ń', and
   *     on macOS Option+Y as '¥'), never matched, and left Bass armed for every
   *     mouse move with no key held. A key is tracked by e.code — which key it
   *     physically is — captured when it went down (the lowercased e.key when
   *     an event carries no code), so its own keyup clears it whatever it
   *     spells. macOS delivers no letter keyup at all while Cmd is down, so a
   *     Cmd keyup clears the lot.
   * The MAP is still looked up by e.key at keydown: whether hotkeys should
   * follow the physical key instead (a Cyrillic layout reports 'н' for Y, so
   * none fire) is the owner's decision, pending.
   */
  const _held = new Map();

  /**
   * May a held key move its param right now?
   *
   * FIX(knob keys): a key whose bank of the formula slot is not on the panel
   * does nothing — B / N only while Formula Detail / Phase are shown (a CPU
   * formula), Y U H J only while the Shader Knobs are (a numbered shader, or
   * the operator's own shader applied). Under a numbered shader nothing reads
   * Detail / Phase, and under a CPU formula the knob sliders are hidden, so a
   * hidden value moving under a held key is a change the operator cannot see —
   * and B, N, J, Y and H all had other jobs until 08.10.2026, so muscle memory
   * will press them. MIDI is not gated: it still reaches either bank, as
   * documented since the slot swap.
   *
   * Asked through _slotBanks, the slot's logical state, not the wrappers'
   * display: full screen, a collapsed panel and a folded FORMULA section hide
   * both banks, and the keys work there ("Works in both normal mode and
   * full-screen mode", documents/hotkeys.md).
   *
   * Known and not changed: the built-in program applies Knob 4's palette shift
   * on CPU formulas while its slider is hidden (see _syncFormulaKnobs). Under
   * this rule J does not reach it there; MIDI, presets and RESET ALL do.
   */
  const _keyReaches = id => {
    if (ui.soundShape?.on) return true;   // _sndParams names only what is shown
    const bank = _SLOT_BANK[id];
    return !bank || _slotBanks()[bank];
  };
  /**
   * The param the held keys drag at this delta, or null: the most recently
   * pressed key still held whose param reaches (_keyReaches). Asked at EVERY
   * mouse and wheel delta, not only when a key went down: the bank can leave
   * while the key is held — a clip step, a preset, R or F, the editor's RESET
   * — and from then on that key's deltas move nothing, and the wheel is left
   * to the page, exactly as for a key that never armed. The key stays held,
   * so a bank that comes back mid-hold is driven again; and a held key whose
   * bank is hidden is passed over, so the key held before it keeps the drag.
   *
   * FIX(review S6): this listed "the editor's APPLY or RESET" among what takes
   * a bank away. APPLY cannot: it only ever makes the operator's shader live,
   * which can only ADD the knobs (knobs = !cpu || _customShaderLive()), and
   * the pair depends on the selection alone. The editor's RESET — or a preset
   * that reverts the shader — is what takes the knobs away.
   */
  const _dragTarget = () => {
    const letters = [..._held.values()];
    for (let i = letters.length - 1; i >= 0; i--) {
      const id = _dragParam(letters[i]);
      if (id && _keyReaches(id)) return id;
    }
    return null;
  };

  document.addEventListener('keydown', e => {
    // The twin of main.js's stand-down, and it drifted the same way. Every key
    // in _fsParams is a letter, so no focused control is losing an activation
    // here today — but the two listeners spelled the same rule twice, and this
    // is the copy that would be missed when someone adds Space or Enter to the
    // drag map. One rule, one place: elementOwnsKey in dom.js.
    if (elementOwnsKey(document.activeElement, e.key)) return;
    // FIX: and not through a dialog. One is aria-modal and modal for the
    // pointer, but nothing told the keyboard — so a key pressed while reading
    // the docs armed a hold-and-drag on a parameter behind the overlay. A
    // brand-new profile is in exactly that state, since About auto-opens on
    // first run. Escape is a separate listener and deliberately not guarded,
    // or the dialog could not be closed by key.
    //
    // FIX(r6): all five overlays, not only About — the same widening as the
    // sibling listener in main.js, and for the same reason. This is the copy the
    // note above predicted would be missed.
    if (isAnyOverlayOpen()) return;
    // FIX(knob keys): and not with a modifier — main.js's FIX(r6) rule, "a
    // modified key belongs to the browser or the OS, never to a hotkey here",
    // which this listener never had. So every drag letter armed with Ctrl, Cmd
    // or Alt held, and the preventDefault below swallowed the browser's own
    // shortcut on that letter wherever the browser lets a page cancel it —
    // Ctrl+L, Ctrl+K, Ctrl+A, Ctrl+C and Ctrl+S among them. (FIX(review S6):
    // this used to name only Ctrl+L and Ctrl+K, and to say Ctrl+Y, Ctrl+U and
    // Ctrl+H worked "only because main.js guards them". Ctrl+Y and Ctrl+H did —
    // Y and H were main.js's tap keys — but U was bound to nothing, so Ctrl+U
    // worked because no listener wanted U.) Moving Y, U and H into the drag
    // map would have taken all three. The same three flags, for every key.
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    // `?? ''`: Chrome dispatches key events with no `key` when an autofill
    // suggestion is accepted, and `undefined.toLowerCase()` threw (FIX(review
    // K7)).
    const key = (e.key ?? '').toLowerCase();
    if (!_fsParams[key]) return;
    const id  = _dragParam(key);
    // Held from here, moved to the newest end of the set, whether or not its
    // bank is on the panel: a held key that does not reach its param is passed
    // over at every delta (_dragTarget), so the key held before it keeps the
    // drag, and the moment its bank comes back it takes over. A key whose bank
    // is not on the panel does not ARM: no preventDefault. See _keyReaches.
    const slot = e.code || key;
    _held.delete(slot);
    _held.set(slot, key);
    if (id && _keyReaches(id)) e.preventDefault();
  });
  document.addEventListener('keyup', e => {
    // macOS delivers no keyup for a letter released while Cmd is down, so a
    // key let go under Cmd would stay held: Cmd's own keyup ends every hold.
    if (e.key === 'Meta') { _held.clear(); return; }
    // By the physical key it went down as — its own keyup, whatever it spells
    // now (see _held). An event with no code is matched by letter, the way it
    // was recorded.
    if (e.code) { _held.delete(e.code); return; }
    const letter = (e.key ?? '').toLowerCase();
    for (const [slot, l] of _held) if (l === letter) _held.delete(slot);
  });
  // FIX(r11): keyup was the ONLY place that cleared it. Hold a drag key and let
  // the focus leave the document — Alt+Tab, Ctrl+T, a system dialog — and the
  // keyup lands in the other window: the key stays armed for the rest of the
  // session. After that every mouse move drags a parameter and the wheel
  // handler swallows the page's scroll, with no key held and nothing on screen
  // to say why. A window that has lost focus cannot be holding a key, and a
  // hidden document cannot either. (FIX(knob keys): this named the drag keys
  // as "L, K, J, N, B, X, Z, V, C or A". FIX(review T3): and then said three
  // of those mean something else now and six more joined, which counted
  // params, not letters. J, N and B mean something else now, S was missing,
  // and Y, U and H joined — so it names the map instead.)
  window.addEventListener('blur', () => { _held.clear(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) _held.clear(); });
  // ── NOTE on touchpad freezing while a drag key is held ────────────────
  // All three desktop OSes ship "disable touchpad while typing" enabled
  // by default. JavaScript cannot override this — it happens before the
  // input event ever reaches the browser. Affected users have OS-level
  // remedies; external USB mouse / wheel handler below are unaffected.
  //
  //   Windows  — Touchpad PalmCheck (Synaptics/ELAN/Precision drivers).
  //              Settings → Bluetooth & devices → Touchpad → Taps →
  //              "Touchpad sensitivity" → Most sensitive.
  //              Or vendor driver panel → Palm Check / Tracking → Off.
  //
  //   Linux    — libinput "Disable While Typing" (DWT).
  //              GNOME:  Settings → Mouse & Touchpad → Disable while typing → OFF
  //              CLI:    gsettings set org.gnome.desktop.peripherals.touchpad \
  //                          disable-while-typing false
  //              KDE:    Settings → Input Devices → Touchpad
  //              Hypr/Sway: input { disable_while_typing = false }
  //              libinput ≥1.31 also exposes an adjustable DWT timeout
  //              (100ms..5s) for users who want a shorter block window
  //              rather than a full disable.
  //
  //   macOS    — Built-in palm rejection, NO user-facing toggle since
  //              Mavericks. The old "Ignore accidental trackpad input"
  //              setting was removed when it became always-on. There is
  //              no clean fix; use an external mouse or external Magic
  //              Trackpad (smart-pairing exempts external pointing
  //              devices from the typing-induced block).
  // ── Delta dispatch — shared by mouse and touchpad inputs ──────────────
  // Pulled out of the mousemove listener so wheel/touchpad events can
  // drive the same speed-scaling math without duplication.
  //
  // Drag speed adapts to the live value but with log-bounded growth, NOT
  // strict proportionality. Strict proportionality (spd = |cur|/600) is
  // a self-reinforcing loop: each pixel of drag scales with current
  // value, which grows, which scales the next pixel, which grows... a
  // fast sustained drag can hit 1e+20 in a second.
  //
  // Two-regime sensitivity, matching MIDI relative dispatch:
  //   • Normal range (|cur| ≤ hi): 600 px = full sweep of [lo..hi], the span
  //     dragRange gives. Standard slider feel for routine use.
  //   • Extended range (|cur| > hi): speed grows with log₂(|cur| / hi + 1).
  //     Reaching 1e+27 by drag is mathematically infeasible — multiplier
  //     grows logarithmically while value grows linearly with the drag.
  //
  // FIX(knob keys): the span comes from dragRange, which the documented table
  // is checked against too (it was computed here, and re-typed in the test).
  // For the audio and bloom keys it is the same [max(min, DRAG_FLOOR)..
  // extendedMax] as before and the arithmetic below is unchanged, bit for bit
  // — tests/controls-wiring.test.js replays the old expression against it. For
  // a `bounded` param (the formula slot's six) it is [min..max], and the drag
  // stops at both ends: never below min, and never pushed above max. A value
  // already above max — typed into the badge, or from a preset — is not
  // snapped down: moving up leaves it where it is, moving down lowers it from
  // where it is (on the extended-range speed, the same rule as everywhere).
  const _applyDragDelta = (id, pixels) => {
    const p = PARAMS[id];
    if (!p) return;
    const { lo, hi, bounded } = dragRange(p);
    const cur       = p.get(ctx);
    const spdBase   = (hi - lo) / 600;
    const absVal    = Math.abs(cur);
    const overshoot = absVal > hi ? absVal / hi : 1;
    const mult      = overshoot > 1 ? Math.log2(overshoot + 1) : 1;
    const spd       = spdBase * mult;
    let v = cur + pixels * spd;
    if (bounded) v = Math.min(v, Math.max(hi, cur));
    applyParam(ctx, id, Math.max(lo, v));
  };

  document.addEventListener('mousemove', e => {
    const id = _dragTarget();
    if (id) _applyDragDelta(id, e.movementX);
  });

  // ── Touchpad / wheel support ──────────────────────────────────────────
  // Two-finger swipe on a touchpad and mouse-wheel both fire `wheel`
  // events. We map them to the same drag system so users without a
  // physical mouse can still operate hold-and-drag parameters.
  //
  // Axis pick: deltaX is the natural choice (horizontal swipe = horizontal
  // drag intent). When deltaX is zero — e.g. a traditional vertical mouse
  // wheel without horizontal capability — we fall back to deltaY so the
  // user gets *some* control. Sign of deltaY is inverted: scrolling UP
  // increases value (matches the convention of right-drag = up).
  //
  // Step normalisation: wheel `deltaMode` can be PIXEL (0), LINE (1) or
  // PAGE (2). Most touchpads send pixels; some mice send lines. We
  // convert lines (~16px) and pages (~400px) to pixels so the
  // _applyDragDelta math stays consistent across input devices.
  //
  // preventDefault on the wheel event stops the page from scrolling
  // while the user is holding a drag key — otherwise the panel scrolls
  // around as a side effect of trying to adjust amplitude. FIX(knob keys):
  // only while the held key actually reaches its param (_dragTarget); a key
  // whose bank is not on the panel leaves the wheel to the page.
  //
  // FIX(review K6/S4): preventDefault stopped the scroll and not the camera.
  // OrbitControls listens for the wheel on the canvas itself (render.js
  // attaches it to renderer.domElement) and zooms on every event it sees, and
  // this listener sat on document in the bubble phase — so over the picture
  // the canvas handled each notch first and dollied the camera, and then the
  // knob turned as well: one notch, two changes, about 1% of zoom apiece. Held
  // on window in the CAPTURE phase it runs before any element sees the event,
  // and while a held key reaches its param it stops the propagation too, so
  // the wheel turns the knob and nothing else. While no held key reaches, it
  // does nothing at all: the camera zooms and the panel scrolls as before.
  window.addEventListener('wheel', e => {
    const id = _dragTarget();
    if (!id) return;
    e.preventDefault();
    e.stopPropagation();
    const unit = e.deltaMode === 1 ? 16   // lines → ~one text row in px
              : e.deltaMode === 2 ? 400  // pages → ~one screen height
              : 1;                       // pixels (default for touchpads)
    // Prefer horizontal axis when present; otherwise use vertical (inverted
    // so up = positive, matching right-drag convention).
    const dx = e.deltaX !== 0 ? e.deltaX * unit : -e.deltaY * unit;
    _applyDragDelta(id, dx);
  }, { capture: true, passive: false }); // passive:false required to call preventDefault

  // ── Track name overlay ────────────────────────────────────────────────────
  // ── Rings follow the formula ───────────────────────────────────────────
  // The band layout switch. Unchecked is the original rule (concentric rings
  // from the axis, the same under every figure); checked builds the layout from
  // the formula's own local texture — see src/band-map.js. Kept next to the
  // depth slider because the two are one control in the user's head.
  const _bandChar = document.getElementById('band-character');
  if (_bandChar) {
    _bandChar.checked = ui.audio.bandCharacter !== false;
    _bandChar.addEventListener('change', () => {
      ui.audio.bandCharacter = _bandChar.checked;
      // The map itself is not rebuilt here — it is rebuilt lazily, and the
      // layer reads the flag every frame, so the switch is felt immediately.
    });
  }

  const _overlayChk  = document.getElementById('show-track-name');
  const _overlayEl   = document.getElementById('track-overlay');
  const _overlayName = document.getElementById('track-overlay-name');
  let   _overlayTimer = null;

  const _showOverlay = name => {
    if (!_overlayChk?.checked || !name) return;
    if (_overlayName) _overlayName.textContent = name;
    if (_overlayEl) {
      _overlayEl.style.opacity = '0';
      _overlayEl.style.display = 'flex';
      // Force reflow then fade in
      requestAnimationFrame(() => {
        requestAnimationFrame(() => { _overlayEl.style.opacity = '1'; });
      });
      clearTimeout(_overlayTimer);
      _overlayTimer = setTimeout(() => {
        if (_overlayEl) _overlayEl.style.opacity = '0';
      }, 4000);
    }
  };

  a.cb.onTrackChange = name => _showOverlay(name);
  if (_overlayChk) {
    _overlayChk.addEventListener('change', () => {
      if (!_overlayChk.checked && _overlayEl) {
        _overlayEl.style.opacity = '0';
      }
    });
  }

  // ── Import/Export & Preset save ───────────────────────────────────────────
  DOM.btnExport.addEventListener('click', () => ui.exportSettings());
  document.getElementById('btn-import').addEventListener('click', () => document.getElementById('state-file').click());
  document.getElementById('state-file').addEventListener('change', e => {
    if (e.target.files[0]) { ui.importSettings(e.target.files[0]); e.target.value = ''; }
  });
  const presetNameInput = document.getElementById('preset-name');
  document.getElementById('btn-preset-save').addEventListener('click', () => {
    const name = presetNameInput?.value.trim();
    if (!name) { ui._showToast('⚠ Enter a preset name', true); return; }
    // FIX: the write can fail — quota, private mode, storage blocked for the
    // origin — and this used to clear the field and say nothing, so the list
    // simply redrew without the preset and the typed name was gone too.
    if (ui.savePreset(name) === false) {
      ui._showToast('⚠ Could not save — storage is full or blocked', true);
      return;
    }
    if (presetNameInput) presetNameInput.value = '';
  });
  if (presetNameInput) {
    presetNameInput.addEventListener('keydown', e => {
      if (e.key === 'Enter') { document.getElementById('btn-preset-save').click(); }
    });
  }
  // One factory preset on a browser that has never had any — the only shipped
  // demonstration that a custom shader is a look you can play rather than an
  // experiment. Gated on the key never having been written, so deleting it
  // means deleted. See _seedFactoryPresets for the three rules it follows.
  // Optional-chained for the same reason the rest of this file is: bindControls
  // runs against partial UI stubs in the unit tests, which carry _renderPresets
  // and not the whole PresetMixin. The wiring itself is pinned end-to-end in
  // tests/e2e/shader-oracle.spec.js, on a profile that has never been here.
  ui._seedFactoryPresets?.();
  ui._renderPresets();

  // ── Model import ──────────────────────────────────────────────────────────
  const mdz = document.getElementById('model-drop-zone');
  const mfi = document.getElementById('model-file');
  mdz.addEventListener('click',  () => mfi.click());
  mfi.addEventListener('change', e => {
    if (e.target.files[0]) ml.load(e.target.files[0], (v,p,m)=>ui.setLoading(v,p,m), ()=>({ vs:se.customVS, fs:se.customFS }));
    // So that a model exported again under the same name can be picked again.
    e.target.value = '';
  });
  // FIX: ✕ CLEAR MODEL was revealed by every import and bound by nobody — an
  // imported model could not be removed for the rest of the session (clear()
  // was reached only from beforeunload). Clearing the file input too: without
  // it, picking the same file again fires no 'change' event, so the one way
  // back to the model would be dead as well.
  const bcm = document.getElementById('btn-clear-model');
  bcm.addEventListener('click', () => {
    // cancel(), not clear(): the button is the user saying "no model", and an
    // import still in flight has to hear that too. clear() alone left it
    // un-superseded, so it finished a moment later and put the model the user
    // had just removed back on the stage.
    ml.cancel();
    document.getElementById('model-info').textContent = '';
    mfi.value = '';
    bcm.style.display = 'none';
  });
  mdz.addEventListener('dragover',  e => { e.preventDefault(); e.stopPropagation(); mdz.classList.add('drag-over'); });
  mdz.addEventListener('dragleave', () => mdz.classList.remove('drag-over'));
  mdz.addEventListener('drop',      e => { e.preventDefault(); e.stopPropagation(); mdz.classList.remove('drag-over'); if(e.dataTransfer.files[0]) ml.load(e.dataTransfer.files[0], (v,p,m)=>ui.setLoading(v,p,m), ()=>({ vs:se.customVS, fs:se.customFS })); });

  // ── Close any open modal on Escape ────────────────────────────────────────
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    ['shader-editor-overlay','cam-editor-overlay','audio-src-overlay','output-overlay','film-overlay'].forEach(id => {
      // Escape must not hide a film that goes on being made behind the panel.
      if (id === 'film-overlay' && ui.film?.running) return;
      document.getElementById(id)?.classList.remove('open');
    });
    // About has more to put away than the .open class — see closeAbout.
    closeAbout();
    // FIX: and out of fullscreen mode. The button that says "✕ EXIT
    // FULLSCREEN" is inside the panel fullscreen hides, so it can neither be
    // seen nor clicked — leaving the browser's own Escape as the only way back,
    // and that only restores the panel by way of `fullscreenchange`. This makes
    // the app's own state follow the same key, whether or not the event
    // arrives.
    if (_fsActive) _exitFS();
  });

  // ── Keyboard containment for every dialog ────────────────────────────────
  // The Escape loop above closes them; this holds the focus while they are up.
  // Bound once for all five — see the note in overlay-focus.js on why it
  // watches the `.open` class instead of being called at each open site.
  bindOverlayFocus();

  // ── About / documentation modal ──────────────────────────────────────────
  // Self-contained: own button, own overlay, own Escape entry above.
  // Content comes from `documents/*.md` via the vimathic-docs Vite plugin.
  bindAboutModal();

  // ── First-launch: auto-open About so the user discovers the docs ─────────
  // Flag lives in localStorage and is independent of the auto-persist state,
  // so RESET ALL doesn't reset this — once the user has seen the modal, the
  // intro tour is done for good.
  try {
    if (!localStorage.getItem('vimathic_about_seen')) {
      localStorage.setItem('vimathic_about_seen', '1');
      // A first launch: bootPersist opens it in the startup state when there
      // is no saved session to restore.
      ui._firstLaunch = true;
      // Defer one frame so layout settles before the modal animates in.
      requestAnimationFrame(() => document.getElementById('btn-about')?.click());
    }
  } catch (_) {
    // localStorage unavailable (private mode, sandbox): skip the tour.
  }

  // ── Show hotkey hint briefly on load ──────────────────────────────────────
  // FIX(review L2): the operator's I wins over this flash. Its two timers
  // were anonymous, and nothing cancelled them, so an I pressed before the
  // flash showed the hint and the 4 s timer then took it away unasked (and an
  // I pressed to hide it during the flash, then again to show it, lost the
  // same way). main.js's I case calls ui.cancelHintFlash before it toggles, so
  // once a hand has touched the hint no timer does. And through DOM.hotkeyHint,
  // the house rule — this was the one lookup of #hotkey-hint by hand.
  const _hintFlash = [];
  ui.cancelHintFlash = () => { _hintFlash.forEach(clearTimeout); _hintFlash.length = 0; };
  // Keys, for whoever has them: on a phone this covered half the panel.
  if (!globalThis.matchMedia?.('(hover: none) and (pointer: coarse)').matches) _hintFlash.push(setTimeout(() => {
    DOM.hotkeyHint.classList.add('visible');
    _hintFlash.push(setTimeout(() => DOM.hotkeyHint.classList.remove('visible'), 3000));
  }, 1000));
}
