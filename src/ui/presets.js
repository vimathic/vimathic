// ── Preset / state management mixin ───────────────────────────────────────
// Methods that operate on a UIController instance — applied via Object.assign
// to UIController.prototype so they appear as instance methods.
//
// ClipPlayer calls ui.applyState() and ui._loadPresetList(), so these must
// live on the instance. Keeping them in a separate file keeps the controller
// from becoming a 1500-line monolith.

import { DOM } from '../dom.js';
import { downloadBlob } from '../download.js';
import { PARAMS, applyParam } from '../params.js';
import { clampFov } from '../camera.js';
import { selectShape } from '../shapes.js';
import { normalizeVizMode, DEFAULT_VIZ_MODE } from '../viz-mode.js';
// The editor's example gallery — read by _seedFactoryPresets so the factory
// preset's GLSL has one home and not two. currentShippedBody maps a body an
// earlier build shipped to today's wording (see the shader branch of
// _applyStateFields).
import { SE_PRESETS, currentShippedBody } from '../shaders.js';
import { startupState } from './startup-state.js';

// Fields captured from PARAMS and restored via applyParam. Listed explicitly
// so adding a new param to params.js doesn't silently start writing into
// preset JSON until we've thought about migration.
// The four shader knobs are here because a knob position IS part of a look:
// a preset carries the shader that reads uK0, so it has to carry where uK0 was.
// No migration step, and that is the deliberate difference from bandDepth's:
// bandDepth needed one because its DEFAULT changed under presets that predated
// it. These default to 0 and always have, applyState skips a null, and no
// preset written before this commit can contain a shader mentioning uK — the
// uniforms did not exist to be mentioned.
// FIX(r6): `detail` and `phase` join for the same reason the four knobs did —
// where a hand left a formula IS part of the look. No migration: a preset
// written before them carries neither, applyState skips a field that is not
// present, and both rest at values that reproduce the arithmetic those presets
// were captured under.
// `mirrors` likewise: nothing but KALEIDOSCOPE reads it, and it came with it.
const PARAM_FIELDS = ['bassSens', 'trebleSens', 'amp', 'waveInt', 'bloom', 'colorIdx', 'bandDepth',
                      'k0', 'k1', 'k2', 'k3', 'detail', 'phase', 'mirrors'];

// FIX(#18, r2): the non-param fields applyState() reads. With PARAM_FIELDS this
// defines "looks like a preset" for migratePreset(), so keep it in step with
// applyState or valid presets get turned away. Deliberately not captureState()'s
// list: gpuMode is written but never read back (the mode is restored from
// gpuSelVal), so a file carrying only gpuMode tells us nothing we can apply.
const STATE_FIELDS = [
  'shape', 'vizMode', 'material', 'particleStyle', 'wireStyle', 'gpuSelVal', 'deformMode',
  'volumeKey', 'gridVisible', 'starsOn', 'nightly', 'camera', 'camScript', 'shader',
  // Where the bands land is part of what a preset looks like: the same depth
  // with the rings layout and with the formula's own layout are two different
  // pictures. Without this a preset inherited whichever way the checkbox
  // happened to be left, so it rendered differently depending on session
  // history — the same defect bandDepth had before v3.
  'bandCharacter',
  // CYMATICS and its settings. A file without it is a formula preset.
  'soundShape',
];

/**
 * Coerce a snapshot's keyframe list into something the camera and the timeline
 * renderer can consume. Exported for tests; applyState is the only caller.
 *
 * FIX(#18, r3): keyframes arrive from JSON we didn't write and land in
 * onTimelineRender (modals.js), which does kf.code.split('\n') and kf.t * 100
 * with no guards of its own. Unusable entries are dropped rather than repaired:
 * a keyframe with no code is a no-op, and inventing a `t` would silently retime
 * the script. Empty-string code is kept — it round-trips from an empty editor
 * and renders fine. t is clamped exactly as addKeyframeAtPlayhead clamps it.
 */
export function sanitizeKeyframes(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const kf of list) {
    if (!kf || typeof kf !== 'object') continue;
    if (typeof kf.code !== 'string' || !Number.isFinite(kf.t)) continue;
    out.push({ t: Math.max(0, Math.min(1, kf.t)), code: kf.code });
  }
  return out;
}

/**
 * Reduce a snapshot's camera block to what tweenCameraTo can actually move to.
 *
 * FIX(#18, r3): the block is JSON we didn't write — hand-edited, truncated, or
 * stringly typed by whatever produced it — and applyState handed x/y/z, tx/ty/tz
 * and fov straight to the tween. tweenCameraTo lerps `from + (to - from) * p`,
 * so an undefined or 'far' coordinate is NaN from the first frame and _commit
 * writes it through to camera.position / orbit.target: the scene disappears and
 * no preset gets it back, because every later tween reads the poisoned position
 * as its own `from`. An fov of 99999 locks the projection matrix the same way.
 *
 * Dropped, not repaired, and per FIELD GROUP rather than per field:
 *   • a coordinate triple is all-or-nothing — substituting the live camera's y
 *     for a missing one invents a position the snapshot never described, and
 *     lands the camera somewhere neither the file nor the user asked for;
 *   • an omitted `pos` / `target` / `fov` is already the tween's own word for
 *     "leave this alone" (render.js reads them with `??`), so dropping is a
 *     move to nowhere rather than a move to nothing.
 * fov is clamped rather than dropped with camera.js's clampFov — the same
 * bounds the programmer-script commit applies, for the same reason.
 *
 * Only the tween's three fields are filtered. physics and autoRot are not
 * coordinates, carry no NaN hazard, and are restored by the caller.
 *
 * @param {object} c  snapshot camera block
 * @returns {{pos?:{x,y,z}, target?:{x,y,z}, fov?:number}}
 */
function cameraTweenTarget(c) {
  // Number.isFinite and not `typeof === 'number'`: it is camera.js's own test
  // for "usable coordinate" (see keep() in runScript's commit), and it turns
  // away NaN and Infinity as well as the string '0'.
  const triple = (x, y, z) =>
    (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) ? { x, y, z } : undefined;
  return {
    pos:    triple(c.x,  c.y,  c.z),
    target: triple(c.tx, c.ty, c.tz),
    fov:    Number.isFinite(c.fov) ? clampFov(c.fov) : undefined,
  };
}

// ── Preset format version ─────────────────────────────────────────────────
// Bump whenever captureState() changes the snapshot shape in a way older code
// (or older JSON) wouldn't read correctly: renaming or removing a field,
// changing what a value means (seconds → ms), moving one between nested
// objects. Adding an optional field needs no bump — applyState's `?? default`
// guards already read it as undefined. On a bump, add the matching
// `if (v < N)` block to migratePreset(); blocks run in sequence, so a v1 file
// picks up every step up to CURRENT.
export const CURRENT_PRESET_VERSION = 4;

/**
 * Normalize an incoming snapshot to the current schema version.
 *
 * Contract (what callers may rely on):
 *   • The result ALWAYS has `_version === CURRENT_PRESET_VERSION` — stamped
 *     unconditionally at the end, so no path hands back a half-migrated
 *     snapshot that merely looks current.
 *   • The input is never mutated; every step copies, so a caller holding the
 *     parsed record (the preset captured in _renderPresets' closure) sees what
 *     it passed in. Nested objects (camera, camScript, shader) are shared, not
 *     deep-cloned — applyState only reads them.
 *   • A missing / non-numeric / below-1 `_version` reads as v1: the stamp only
 *     started being written at v1, so anything without it is from that era or
 *     hand-written, and applyState's per-field guards make junk a no-op.
 *   • Input that isn't a preset is rejected with null. "Is a preset" is decided
 *     by content, not by the version stamp — see the check below.
 *   • A snapshot from a NEWER build loads best-effort with a warning: we can't
 *     transform forward, but the same guards plus getColor()'s safe default in
 *     shaders.js make unknown fields harmless. Only our in-memory copy is
 *     stamped down, so the stored file still opens in the newer build.
 *
 * Pure object transform — never touches the renderer / audio engine / DOM,
 * which is what keeps it testable with fixtures (tests/preset-migrations.test.js).
 *
 * @param {object} s  raw snapshot, typically JSON.parse(fileText)
 * @returns {object|null}  a copy whose _version === CURRENT_PRESET_VERSION,
 *                         or null if the input isn't a recognisable snapshot
 */
export function migratePreset(s) {
  if (!s || typeof s !== 'object') return null;

  // FIX(#18, r2): recognise a snapshot by what applyState can consume, not by
  // its version stamp. Without this, dropping the `v < 1` rejection leaves no
  // rejection path but non-objects, and a stranger's config or a package.json
  // comes back stamped as a current preset — reported to the user as loaded.
  // Content-based means unversioned/hand-written presets (the point of #18)
  // still pass. Arrays are called out explicitly: `typeof [] === 'object'`
  // slips past the guard above.
  if (Array.isArray(s)) return null;
  const looksLikePreset = PARAM_FIELDS.some(f => s[f] != null)
                       || STATE_FIELDS.some(f => s[f] != null);
  if (!looksLikePreset) return null;

  // FIX(#18): absent / NaN / 0 all mean "written before we versioned
  // snapshots" → read as v1 and run the chain, instead of rejecting the file.
  const rawV = s._version;
  const v    = (Number.isFinite(rawV) && rawV >= 1) ? rawV : 1;

  // Forward compatibility: a file written by a newer build. We can't safely
  // transform forward (we don't know what changed), so we read it best-effort
  // and warn — see the contract note above for why that's survivable.
  if (v > CURRENT_PRESET_VERSION) {
    console.warn(
      `[preset] snapshot from newer build (v${v} > current v${CURRENT_PRESET_VERSION}). ` +
      `Loading as-is — some fields may be ignored.`,
    );
  }

  // Migration chain. Add `if (v < N) out = {...transform...};` blocks as the
  // format evolves; each produces the next-version shape, so older inputs
  // compose (v1 → v2 → v3 → ...). Example:
  //   if (v < 3) { out = { ...out, gpuModeIdx: out.gpuMode }; delete out.gpuSelVal; }
  // FIX(#18): blocks must copy, not mutate — `s` belongs to the caller.
  let out = s;

  // v2 → v3: `bandDepth` (Spectrum Rings) joined PARAM_FIELDS. Writing it into
  // older snapshots is not decoration — applyState only applies a field that is
  // PRESENT, so without this a v2 preset loaded while the rings were up would
  // leave them up, and the preset would render as something it never was. Zero
  // is what every v2 snapshot was captured under, the layer not existing yet.
  if (v < 3) out = { ...out, bandDepth: out.bandDepth ?? 0 };

  // v3 → v4: `bandCharacter` joined the snapshot. Older files predate the
  // formula-driven layout entirely, and every one of them was captured under
  // the radius rule — so that is what they get, rather than the current default.
  if (v < 4) out = { ...out, bandCharacter: out.bandCharacter ?? false };

  // FIX(#18): unconditional stamp — what makes the @returns promise true even
  // while the chain above is empty; the spread is also the no-mutation guarantee.
  return { ...out, _version: CURRENT_PRESET_VERSION };
}

export const PresetMixin = {

  // The settle callback of the camera apply whose tween is still in flight —
  // null whenever no apply is waiting on one. See FIX(#29, r4) below: it is how
  // an apply that gets pre-empted still hands the camera back.
  _camTweenHandover: null,

  // ── State snapshot / restore ────────────────────────────────────────────
  /** Capture the complete visual + audio state as a plain serialisable object */
  captureState() {
    const r   = this.render;
    const cam = this.camera;
    const mv  = this.mathViz;
    const se  = this.shaderEditor;
    const ctx = { audio: this.audio, render: r, camera: cam };

    // FIX(#17): bindCameraParams() seeds #ce-code with cam.getDefaultCode() on
    // boot, so untouched default text would be baked into every preset and
    // autosave. Store '' instead — applyState skips falsy code, so restoring
    // such a preset leaves the editor alone rather than stomping it. Not
    // blanked while cpActive: a running script is state worth saving.
    // FIX: while a script is RUNNING, its source is cam.cpSource — set by
    // loadScript alongside cpFn. #ce-code is only the editor buffer, and the
    // camera preset gallery (modals.js) and selectKeyframe both overwrite it
    // without loading anything, so a snapshot built from it recorded whatever
    // script the user happened to be reading. Restoring such a preset runs
    // that one, because applyState calls loadScript on the carried code.
    // With no script running the buffer IS the state worth saving, and
    // FIX(#17) below still applies to it.
    const camCodeRaw = DOM.ceCode?.value ?? '';
    const camCode    = cam.cpActive
      ? (cam.cpSource ?? camCodeRaw)
      : (camCodeRaw === cam.getDefaultCode?.() ? '' : camCodeRaw);

    const state = {
      // Version stamp — read by migratePreset() on load. Sourced from
      // CURRENT_PRESET_VERSION so the writer can never drift from the reader.
      _version: CURRENT_PRESET_VERSION,

      // ── Visual ──────────────────────────────────────────────────────────
      shape:       r.currentShape,
      vizMode:     r.vizMode,
      // FIX: ask the panel, which knows the difference between "the finish on
      // screen" and "the finish chosen". WIRE and PTS force Matte for as long
      // as they are on screen, so a preset saved in either mode recorded Matte
      // and handed it back on the way out, losing the operator's pick.
      material:    this.getPresetMaterial?.() ?? r.currentMaterial ?? 'matte',
      // 'squares' covers both a build without particle styles and a snapshot
      // taken before the field existed — the two are the same look.
      particleStyle: r.currentParticleStyle ?? 'squares',
      // Same reasoning, same kind of default: 'classic' is the wire as it
      // shipped before styles, so an old snapshot and a missing field agree.
      wireStyle:   r.currentWireStyle ?? 'classic',
      gpuSelVal:   DOM.gpuSel.value || String(r.U.uMode.value),  // e.g. "3" or "m:waves:standingWave"
      gpuMode:     r.U.uMode.value,                              // GPU integer mode (when not CPU)
      deformMode:  mv?._mode      ?? 'surface',
      volumeKey:   mv?._volumeKey ?? null,
      gridVisible: r.grid?.visible ?? true,
      // STARS — the operator's wish (r.starsOn), never stars.visible.
      // TRANSPARENT BG forces `visible` off for an alpha capture, so reading it
      // would record "no stars" for every preset and every autosave taken in
      // transparent mode — a choice nobody made. (gridVisible just above reads
      // the live `visible` and has exactly that flaw; it is left alone here.)
      // `?? true` only for a host with no engine field, where the shipped sky
      // is the honest answer.
      starsOn:     r.starsOn ?? true,
      // NIGHT is part of the look, not a session preference: a snapshot taken
      // at 3 a.m. that comes back with the panel glowing and the surface's
      // glare at full strength is not the snapshot that was taken.
      // (FIX(stars): this used to say "with the starfield on"; NIGHT has not
      // touched the stars since r6 — they are `starsOn`'s business, the field
      // above.)
      //
      // FIX(night): this used to promise that older files "have no such key
      // and read as false, which is what they were". They do not. The apply
      // side is guarded by `s.nightly != null` (_applyStateFields), so a file
      // written before this key existed leaves the mode exactly as it found
      // it — load one while NIGHT is on and its bright colorIdx arrives inside
      // the mode. That is the same "no opinion, no change" policy the
      // s.shader branch keeps a few lines further down, and it is the one
      // corrected here rather than the code: a preset that never recorded the
      // mode has nothing to say about it, and guessing false for it would be
      // an opinion the file does not hold. `starsOn` above follows the same
      // policy, for the same reason: a file from before STARS existed leaves
      // the starfield as the operator has it.
      nightly:     r.nightly ?? false,
      bandCharacter: this.audio?.bandCharacter !== false,
      ...(this.soundShape?.on ? { soundShape: { ...this.soundShape.settings } } : {}),

      // ── Camera ──────────────────────────────────────────────────────────
      camera: {
        x:       r.camera.position.x,
        y:       r.camera.position.y,
        z:       r.camera.position.z,
        tx:      r.orbit.target.x,
        ty:      r.orbit.target.y,
        tz:      r.orbit.target.z,
        fov:     r.camera.fov,
        physics: cam.camPhysics,
        autoRot: cam.autoRot,
      },

      // ── Camera programmer ───────────────────────────────────────────────
      camScript: {
        active:    cam.cpActive,
        code:      camCode,           // see FIX(#17) above
        params:    { ...cam.cpParams },
        keyframes: cam.cpKeyframes.map(kf => ({ t: kf.t, code: kf.code })),
        // Imported and not applied yet: saving the look does not start them.
        ...(cam.cpKfHeld ? { held: true } : {}),
      },

      // ── Custom shader ───────────────────────────────────────────────────
      // FIX: hasCustom describes the LIVE program (se.customVS is set only on a
      // successful compile), so the bodies beside it have to describe the same
      // program. se._vert/_frag are draft buffers — the gallery writes them
      // without compiling, switchTab writes them, and compileAndApply writes
      // them before its own trial compile, so a failed APPLY leaves broken
      // source there. Pairing the live flag with the draft text meant a preset
      // could carry a shader that was only being read, and applying it
      // compiled that one. _appliedVert/_appliedFrag are the bodies that last
      // compiled; with nothing custom live the draft is the right thing to keep.
      shader: {
        hasCustom: !!se.customVS,
        vert:      se.customVS ? (se._appliedVert ?? se._vert) : se._vert,
        frag:      se.customFS ? (se._appliedFrag ?? se._frag) : se._frag,
      },
    };

    // Audio + bloom + color params are flat top-level fields for
    // backward compatibility with v1 preset JSON.
    for (const id of PARAM_FIELDS) state[id] = PARAMS[id].get(ctx);

    return state;
  },

  /**
   * Apply a state object (from captureState or loaded JSON).
   *
   * @param {object} s     — state snapshot
   * @param {object} [opts]
   * @param {number} [opts.cameraTransitionMs]
   *   Duration in ms for the camera position/target/fov tween.
   *   Default: r._tDurCamera (≈1000ms desktop, 600ms mobile).
   *   Pass 0 for an instant snap.
   *   Used by ClipPlayer to make scene-to-scene camera moves smooth.
   * @param {boolean} [opts.preserveCamera]
   *   Apply the LOOK only — leave the live camera exactly as it is. Skips the
   *   position/target/fov tween, camPhysics, the auto-rotate wish and the whole
   *   camera-programmer block. Set by ClipPlayer while the user drives the
   *   camera by hand (ClipPlayer.camOverride); a preset saved with
   *   `autoRot: false` would otherwise switch their running script off at the
   *   very next step.
   * @param {boolean} [opts.preserveColor]
   *   Leave the live colour scheme alone — apply everything else the snapshot
   *   carries. Set by ClipPlayer while AUTO COLOUR is cycling the palette on
   *   its own, so a clip does not drag it back to each preset's saved colour.
   * @param {boolean} [opts.preserveMaterial]
   *   Same for the surface material, driven by AUTO MATERIAL. The viz-mode rule
   *   still applies underneath it: WIRE/PTS force Matte whatever is preserved,
   *   because reflections cannot be drawn there at all.
   * @returns {boolean} false when the snapshot was refused — migratePreset()
   *   didn't recognise it (nothing applied), or a field threw mid-apply
   *   (state may be partly applied). True once the state has been pushed.
   */
  applyState(s, opts = {}) {
    // Normalise via migratePreset first — an unrecognised snapshot LAYOUT,
    // version skew, and future migration steps; null means "not a snapshot".
    // It does not look at s.shape (measured: no reference to it in the
    // function) — the shape value is resolved where it is consumed, by
    // selectShape in _applyStateFields.
    // FIX(#18, r2): report that refusal to the caller instead of returning
    // silently — importSettings() used to announce "✔ State loaded" for a file
    // migratePreset had just rejected.
    s = migratePreset(s);
    if (!s) return false;

    // FIX(#18, r3): snapshots no longer have to be machine-written to get this
    // far, so a malformed field can throw mid-apply. Out of importSettings such
    // a throw escaped reader.onload — no toast, no clue, half the state applied.
    // Folding it into the boolean gives every call-site one contract to check.
    // What a hand-written file is KNOWN to get wrong is normalised before it
    // reaches the engine (sanitizeKeyframes); this is the net for the rest.
    // Deferred work (onFlat, tween onDone) runs after we return, outside it.
    try {
      this._applyStateFields(s, opts);
      return true;
    } catch (err) {
      console.error('[preset] snapshot rejected mid-apply', err);
      return false;
    }
  },

  /**
   * Field-by-field apply. Private: applyState owns migration and the
   * boolean/error contract, and every caller (import, preset list, ClipPlayer,
   * boot restore) goes through it.
   */
  _applyStateFields(s, opts = {}) {
    const r   = this.render;
    const cam = this.camera;
    const mv  = this.mathViz;
    const se  = this.shaderEditor;
    const ctx = { audio: this.audio, render: r, camera: cam };

    // ── Param fields ────────────────────────────────────────────────────────
    // All seven of PARAM_FIELDS: audio sensitivities, amp, wave-int, bloom,
    // colorIdx and bandDepth (Spectrum Rings). applyParam keeps the slider +
    // display in sync as a side effect. colorIdx is skipped while AUTO COLOUR
    // owns the palette (opts.preserveColor — set per step by ClipPlayer); the
    // other six are unaffected by it.
    for (const id of PARAM_FIELDS) {
      if (opts.preserveColor && id === 'colorIdx') continue;
      if (s[id] != null) applyParam(ctx, id, s[id]);
    }

    // ── Other visual state ──────────────────────────────────────────────────
    if (s.gridVisible != null && r.grid) {
      r.grid.visible = s.gridVisible;
      DOM.btnToggleGrid.style.opacity = s.gridVisible ? '1' : '0.45';
    }
    // Through the panel's one painter (controls.js ui.setStars), so the button
    // follows the engine. No opinion, no change, as with nightly below: an
    // optional field, so no version bump (see CURRENT_PRESET_VERSION).
    if (s.starsOn != null) this.setStars?.(!!s.starsOn);
    // A snapshot that draws something decides which engine draws it. Only the
    // mode goes off for a formula preset: the settings wait for the next time.
    if (s.soundShape) this.setSoundShape?.(s.soundShape);
    else if (s.shape || s.gpuSelVal != null) this.setSoundShape?.({ on: false });
    // keepPalette: the snapshot's own colorIdx was applied above, through
    // PARAM_FIELDS. Without it NIGHT would drag a bright-palette snapshot to
    // scheme 44 on restore — the switch-on nudge is for a hand on the button,
    // not for a file that already says which palette it wants.
    if (s.nightly != null) this.setNightly?.(s.nightly, { keepPalette: true });
    if (s.bandCharacter != null && this.audio) {
      this.audio.bandCharacter = !!s.bandCharacter;
      const box = document.getElementById('band-character');
      if (box) box.checked = !!s.bandCharacter;
    }
    // ── Viz mode + surface material ────────────────────────────────────────
    // FIX(#15, r2): ONE decision, not two. WIRE/PTS force Matte and hide the
    // material dropdown (reconstructed normals are degenerate there), so a
    // snapshot's material can only be *remembered* in those modes, never shown.
    // Applying mode and material as independent steps left the snapshot's
    // mirror/metal live in a WIRE session with the dropdown hidden — unfixable
    // by the user. Passing matKey INTO syncVizModeUI keeps the rule in one
    // place. Both apply outside the morph block (uniform push, no geometry
    // rebuild); 'matte' covers presets saved before the field existed.
    // AUTO MATERIAL owns the finish while it runs, so the snapshot's material is
    // replaced by the live one and the viz-mode rule below still gets the final
    // say on whether it can be shown at all. Read from r.currentMaterial rather
    // than the dropdown so it stays right mid-fade — setSurfaceMaterialAnimated
    // names its destination the moment it starts.
    const matKey = opts.preserveMaterial
      ? (r.currentMaterial ?? 'matte')
      : (s.material ?? 'matte');
    const matSel = document.getElementById('surface-material-sel');
    // Same story one row down, minus the forcing: a particle style is simply
    // not drawn outside PTS, so it needs no mode rule of its own. 'squares' is
    // the pre-field default.
    const ptsKey = s.particleStyle ?? 'squares';
    // And the wire style, the same way: no mode rule of its own, and 'classic'
    // is the pre-field look. Unlike the particle style it is usually ON SCREEN
    // when this runs (WIRE is the boot mode), so the default is not academic: a
    // snapshot from before the field resolves to the plain wire it was saved
    // under, not to whatever style the operator happens to have up.
    const wireKey = s.wireStyle ?? 'classic';
    // The viz mode that will be in effect once this snapshot is applied: the
    // snapshot's own, or — when it carries none — whatever the engine already
    // shows. The material rule keys off the mode the user will be looking at,
    // not off whether the snapshot happened to name one.
    //
    // FIX(#51): resolved through the whitelist, the same way s.shape goes
    // through selectShape above. setVizModeGPU normalizes its own argument, so
    // the ENGINE was never going to hold a foreign value once it did — but the
    // UI half below (syncVizModeUI, the material rule) read the raw snapshot
    // string, and a value from another build would light no button and pick
    // the material for a mode this build cannot show. One resolved string
    // feeds both halves; `s.vizMode` decides only whether the engine is told.
    const vizMode = normalizeVizMode(s.vizMode ?? r.vizMode ?? DEFAULT_VIZ_MODE);

    if (s.vizMode) r.setVizModeGPU(vizMode);

    let matHandled = false;
    // The engine is switched above; the UI half goes through the same helper a
    // click on #mode-* uses — button highlight plus the material rule. Optional
    // call: a build without the helper still gets the engine change, and the
    // fallback below still applies the material.
    if (this.syncVizModeUI) {
      this.syncVizModeUI(vizMode, matKey, ptsKey, wireKey);
      // The helper's material half is a no-op when the dropdown is absent.
      matHandled = !!matSel;
    } else {
      // No helper: the particle style has no fallback path through a dropdown
      // event, so push it straight at the engine. Harmless in any mode — the
      // engine files it away and applies it when PTS next draws.
      r.setParticleStyle?.(ptsKey);
      // The wire style likewise — applied at once in WIRE, filed away elsewhere.
      r.setWireStyle?.(wireKey);
    }

    if (!matHandled) {
      // No helper (stripped build) or no dropdown in this HTML variant. Apply
      // directly, honouring the same rule the helper enforces: outside SURF the
      // only safe material is Matte.
      const effective = vizMode === 'surface' ? matKey : 'matte';
      if (matSel) {
        // Setting .value + dispatching change runs controls.js's _applyMat,
        // which calls render.setSurfaceMaterial and updates the descriptor.
        // Single source of truth for the apply path.
        matSel.value = effective;
        matSel.dispatchEvent(new Event('change', { bubbles: true }));
      } else {
        r.setSurfaceMaterial?.(effective);
      }
    }

    // ── Shape + Formula + Deform: single coordinated morph ──────────────────
    // All geometry/formula/mode changes are scheduled inside one onFlat
    // callback so they apply together at the flat frame of a single morph
    // animation. Scheduling them as separate calls would have each one
    // cancel the previous via transitions.start('morph-deflate', 0).
    const onFlatActions = [];

    if (s.shape) {
      // Every door that carries a shape value this build did not write comes
      // through here: preset apply, importSettings, a clip step, an AUTO cycle
      // step, and bootPersist's restore of vimathic_persisted_state. setShape
      // resolves its own argument, so the SCENE was always a shape this build
      // can draw; `DOM.shapeSel.value = s.shape` was the raw value, so the
      // control could disagree with it. Measured on the built app in Chromium
      // with an unknown shape seeded into localStorage before any app script:
      // scene pyramid-smooth, one [shape] warning, combobox placeholder
      // "— select —".
      //
      // selectShape writes the picker and returns what it wrote, so `shape` is
      // the only string left to hand the engine — the two cannot drift apart
      // without deleting the variable. `s.shape` is deliberately not mentioned
      // again below.
      const shape = selectShape(DOM.shapeSel, s.shape);
      onFlatActions.push(() => r.setShape(shape));
    }

    // FIX(knobs-K1): '' is no selection, the same as a missing field. It used
    // to pass `!= null`, so a hand-edited `gpuSelVal: ''` blanked the select,
    // took the GPU branch below and ran setGPUModeAnimated(+'' = 0) — shader 1
    // drew — while the formula slot, which reads '' as a CPU formula, showed
    // Formula Detail / Phase and hid the knobs that were live. One of the two
    // rules had to give. A blank value carries no information: captureState
    // never writes one (it falls back to uMode), the select ships no ''
    // option, and nothing — no test, document or comment — asked for '' to
    // mean shader 1. So '' is skipped here, and the select and the slot stay
    // where they were.
    //
    // FIX(review R1/R2/R3): that comment ended "…and counts as no selection in
    // cpuPath too: the select, the slot and the engine stay where they were,
    // and all three still agree". Three inputs broke the last clause:
    //   • a non-string value — a hand-edited `"gpuSelVal": 5` — wrote the
    //     select and told the slot, and only then threw on `.startsWith`, so
    //     applyState returned false over a half-moved panel. The value is
    //     normalised first now, before anything is touched: a string is the
    //     selection, an integer number is that number as a string (5 means
    //     shader 5), and anything else is no selection;
    //   • an `m:` value this build does not ship (a newer build's formula, a
    //     renamed key) blanked the select and put the pair up while nothing
    //     moved the engine — the flat-frame guard below compares the blank
    //     select with the value and never arms the formula — so the previous
    //     shader drew under a slot describing a formula, and the keys followed
    //     the slot. The select is asked whether the value took; if not, it
    //     gets its previous value back and the snapshot counts as carrying no
    //     selection, so the engine, the select and the slot stay put together.
    //     An unshipped NUMBERED value is a different case and keeps its
    //     b11cb4e handling: the engine is told the number and draws it, and the
    //     slot is told the value although the select blanks;
    //   • no selection read as "CPU" in cpuPath, so '' or a missing field
    //     beside deformMode 'volume' armed VOLUME over a numbered shader that
    //     kept drawing (setVolumeFormula sets uMathMode = 1, which switches the
    //     shader's displacement off). With no selection, cpuPath now describes
    //     the selection already in effect — see below.
    //
    // FIX(review, fixer note on acc6a4c): a string was taken as a selection
    // whatever it said, so 'abc' (or '3.5', or ' 7') went down the GPU branch
    // as setGPUModeAnimated(+'abc' = NaN) and the slot was told 'abc' — a
    // shader number the engine cannot draw and a slot rule fed a value no
    // option has. #gpu-sel holds two shapes of value and nothing else: `m:…`
    // for a formula, and a shader's number in decimal digits. A string of
    // neither shape now counts as no selection, like '' — and so does a
    // negative number, which names no shader. A whole number the build does
    // not ship ('41') still has the right shape and keeps its b11cb4e
    // handling above.
    const rawSel = s.gpuSelVal;
    const asText = typeof rawSel === 'string' ? rawSel
                 : Number.isInteger(rawSel)   ? String(rawSel)
                 : '';
    const sel = (asText.startsWith('m:') || /^\d+$/.test(asText)) ? asText : '';
    let hasSel = sel !== '';
    if (hasSel) {
      const prevSel = DOM.gpuSel.value;
      DOM.gpuSel.value = sel;
      if (sel.startsWith('m:') && DOM.gpuSel.value !== sel) {
        DOM.gpuSel.value = prevSel;
        hasSel = false;
      }
    }
    if (hasSel) {
      // The formula slot follows the selection: Formula Detail / Phase for an
      // `m:` value, the Shader Knobs for a numbered one (controls.js,
      // _syncFormulaKnobs) — through the panel's adapter, the same contract as
      // syncDeformUI below. The snapshot's own value (`sel`, normalised above)
      // rather than the select read back, because that is what the engine
      // branch below keys on, and an unshipped number blanks the select while
      // the engine draws it (an unshipped `m:` value no longer gets this far —
      // see FIX(review R1/R2/R3) above). FIX(shader knobs): nothing here
      // told the slot, so a preset, an import, a clip step or the boot restore
      // onto a shader left it describing the previous engine. A snapshot that
      // also carries a custom shader restores it at the end of this method,
      // AFTER this line; the editor's onProgramChange re-syncs the slot then,
      // and that is what settles it — for the value handed over here, which
      // the slot remembers, not for a blanked select read back (FIX(knobs-K1)
      // in controls.js).
      this.syncFormulaKnobsUI?.(sel);

      if (sel.startsWith('m:')) {
        const [, colId, key] = sel.split(':');
        // FIX(r2): same live check as ui.applyMathFormula. The flat frame is up
        // to 400 ms away, and a shader picked in that window — by hand or by
        // the next clip step — owns the surface; arming this formula then sets
        // uMathMode = 1 and the shader draws nothing at all.
        onFlatActions.push(() => {
          if (mv && DOM.gpuSel.value === sel) mv.setFormula(colId, key);
        });
      } else {
        // GPU shader mode — has its own crossfade (uModeBlend), doesn't need
        // to be inside the morph. Schedule it but NOT inside onFlat.
        if (mv) mv.deactivate();
        r.setGPUModeAnimated(+sel);
      }
    }

    // A numeric gpuSelVal means a GPU shader owns pos.y, and the shader's whole
    // displacement is gated on uMathMode==0 (shaders.js). MathVisualizer
    // .deactivate() leaves _mode/_volumeKey as they were, so a snapshot taken
    // after switching from DEFORM: VOLUME to a GPU shader still carries
    // deformMode:'volume' — honouring it re-armed the CPU deformation, set
    // uMathMode to 1, and the restored GPU shader then drew nothing at all.
    //
    // Restore what the user was actually looking at: the shader, over an
    // undeformed surface. Not "skip the deform block" — the mode still has to
    // be written, or mathViz._mode stays stuck at 'volume' and the next 'm:'
    // formula the user picks auto-exits into COLLAPSE while the panel reads
    // SURFACE. 'collapse' needs no special case: unlike setVolumeFormula it
    // never touches uMathMode, so it round-trips over a GPU shader untouched.
    //
    // FIX(review R2): a snapshot with no selection ('' or a missing field, or
    // an `m:` value the select refused above) used to count as cpuPath
    // outright, so its deformMode 'volume' was restored over whatever numbered
    // shader was drawing. With no selection of its own it leaves the
    // selection in effect, so cpuPath describes THAT one, asked of the
    // formula slot's memory through the panel's adapter (controls.js,
    // ui.formulaOwnsSurface — the rule the VOLUME button refuses by and the
    // pair bank is shown by). The slot remembers a value the select cannot
    // hold ('41'), which reading the select back here would lose. A host
    // without the adapter falls back to the select's own rule: an `m:` value,
    // or none.
    const liveIsCpu = () => {
      if (this.formulaOwnsSurface) return !!this.formulaOwnsSurface();
      const v = DOM.gpuSel.value;
      return !v || v.startsWith('m:');
    };
    const cpuPath = hasSel ? sel.startsWith('m:') : liveIsCpu();
    const deformTarget = (!cpuPath && s.deformMode === 'volume') ? 'surface' : s.deformMode;

    // What #gpu-sel holds now that this snapshot has written its own value into
    // it (or, for a snapshot carrying none, whatever was already selected).
    // FIX(r4): the volume branch below got no live check while the setFormula
    // branch above it did, and both land in the SAME onFlatActions array — so
    // for any snapshot pairing a CPU formula with deformMode:'volume' the guard
    // above was cancelled out by the line beside it: setVolumeFormula sets
    // uMathMode = 1 and the shader picked inside the 400 ms window drew nothing.
    const selAtApply = DOM.gpuSel.value;

    if (deformTarget === 'volume' && s.volumeKey) {
      onFlatActions.push(() => {
        if (mv && DOM.gpuSel.value === selAtApply) mv.setVolumeFormula(s.volumeKey);
      });
    } else if (deformTarget && deformTarget !== 'surface') {
      onFlatActions.push(() => { if (mv) mv.setMode(deformTarget); });
    } else if (deformTarget === 'surface') {
      // Explicit surface mode — schedule restoration if mv was in volume/collapse.
      onFlatActions.push(() => { if (mv) mv.setMode('surface'); });
    }

    // FIX(#15): the branches above schedule only the ENGINE switch (inside the
    // morph). The deform buttons and #volume-formula-wrap are pure UI, synced
    // here and now — the helper touches no engine state, which is why calling
    // it outside onFlat can't duplicate the scheduled mv.setMode /
    // mv.setVolumeFormula. Optional call: a build without the helper is
    // unaffected.
    // FIX(#15, r2): run for EVERY snapshot. One without deformMode leaves the
    // engine mode alone (no branch above fires), so the row has to be re-lit
    // from mathViz._mode — the field captureState() records.
    // deformTarget, not s.deformMode: the row must show the mode that was
    // actually scheduled above, or it lights ⬡ VOLUME over a GPU shader that
    // carries no volume deformation.
    const deformMode = deformTarget ?? mv?._mode ?? null;
    if (deformMode) {
      const volKey = deformTarget === 'volume' ? (s.volumeKey ?? mv?._volumeKey ?? null) : null;
      this.syncDeformUI?.(deformMode, volKey);
    }

    if (onFlatActions.length > 0) {
      r.triggerMorphTransition(() => { for (const fn of onFlatActions) fn(); });
    }

    // ── Camera ──────────────────────────────────────────────────────────────
    // Anything that drives the camera every frame (physics, programmer script)
    // must start AFTER our tween finishes, otherwise it overwrites
    // camera.position on the next animate() tick and the tween is invisible.
    const postTweenCameraActions = [];

    // opts.preserveCamera: the caller (ClipPlayer, while the user drives the
    // camera manually) asked for a look-only apply. Both camera halves below
    // are gated on it — the tween/physics/auto-rotate block AND the programmer
    // block — because either one alone would still take the camera away: the
    // first by turning auto-rotate off, the second by re-arming the preset's
    // script over the user's. Everything above this line has already run:
    // shape, colour, formula, shader and params are what a clip step is for.
    const camOwned = !opts.preserveCamera;
    let startCameraTween = null;

    if (s.camera && camOwned) {
      const c = s.camera;
      // FIX(#29, r4): settle the previous camera apply before taking the camera
      // off it. Everything an apply defers lives in the tween's onDone, and a
      // tween that is pre-empted never reaches it: TransitionManager.start
      // cancels the slot and runs onCancel, which in tweenCameraTo only hands
      // OrbitControls' damping back. A clip whose camera transition outlives
      // its step — "Cinematic (3s)" against a 1 s hold — pre-empts every step
      // with the next one, so no step's physics mode, auto-rotate wish or
      // camera script was ever applied and cam.tweenHold stayed held for the
      // whole run: exactly the standing hold the release below is named for.
      // Running the outgoing apply's own callback (rather than a second, looser
      // copy of it) is what keeps the ownership re-check inside it honest.
      this._camTweenHandover?.();

      // Hold the camera for the tween's duration so the physics loop and any
      // live programmer script don't fight our position writes.
      //
      // FIX: this used to write cam.autoRot = false and restore it afterwards.
      // autoRot is the AUTO-ROTATE button's own state, and nothing told the
      // button — so for the whole tween (about 30% of a clip step on the
      // default camera setting) the label read ON while the flag read OFF, and
      // the click handler builds both the new value and its claim/release
      // decision out of that flag. A click in that window did the opposite of
      // the label: rotation on, camera claimed from the clip player. Holding
      // through a flag of the tween's own leaves the user's setting alone.
      cam.tweenHold = true;

      // Defer setCamPhysics — it sets autoRot=true internally, which makes
      // main.js call camera.updatePhysics() each frame and overwrite our
      // tweened position.
      if (c.physics) {
        postTweenCameraActions.push(() => cam.setCamPhysics(c.physics));
      }

      // Defer autoRot wish to AFTER setCamPhysics.
      if (c.autoRot != null) {
        postTweenCameraActions.push(() => {
          cam.autoRot = c.autoRot;
          cam.cb.onAutoRotChanged(c.autoRot);
        });
      }
      // Nothing to restore when there is no wish: the hold above is released in
      // onDone and the user's setting was never disturbed.

      // Built here, fired after the camera-programmer block below — with a
      // zero/negative duration tweenCameraTo commits synchronously and runs
      // onDone before this function returns, so starting it here meant the
      // "Snap (instant, old)" clip mode drained a queue that did not yet hold
      // the preset's camera script. The script was then never loaded and the
      // clip replayed with the generic auto-orbit instead.
      // What this apply owes the camera once its tween is over — by completing
      // or by being pre-empted, which for a borrower amounts to the same thing.
      const settleCameraApply = () => {
        // Cleared first: this apply has now settled, so the next one must not
        // settle it a second time (and a re-entrant call would loop).
        this._camTweenHandover = null;
        // Released first, and before the re-check below can return: a hold
        // left standing would keep the physics loop and the programmer
        // script switched off for the rest of the session.
        cam.tweenHold = false;
        // Ownership can flip DURING the tween: the user hits AUTO-ROTATE
        // or applies a script in the first few hundred ms of a clip step.
        // The actions below were queued while the player still owned the
        // camera, so firing them now would switch the user's own rotation
        // straight back off. Re-check at fire time, and only for the clip
        // player's applies (it is the one that passes preserveCamera) —
        // clicking a preset by hand is an explicit request for ITS camera.
        if (opts.preserveCamera === false && this._clip?.camOverride) return;
        // Physics first, then autoRot toggles, then programmer script.
        for (const fn of postTweenCameraActions) fn();
      };
      this._camTweenHandover = settleCameraApply;

      startCameraTween = () => r.tweenCameraTo(
        cameraTweenTarget(c),
        {
          duration: opts.cameraTransitionMs,
          onDone: settleCameraApply,
        }
      );
    }

    // ── Camera programmer ───────────────────────────────────────────────────
    // Static parts (code text, params, keyframe list) apply immediately —
    // they don't drive camera position. But cam.loadScript() sets cpActive=true
    // which makes main.js call camera.runScript() each frame; that DOES drive
    // position. So we defer loadScript to the same post-tween bucket.
    if (s.camScript && camOwned) {
      const cs = s.camScript;
      // FIX(#18, r3): type the fields before they reach the editor, cpParams
      // and `new Function` — a hand-written camScript is a valid preset now,
      // and nothing downstream re-checks. Keyframes especially: buildTimeline()
      // hands them straight to a renderer that assumes kf.code is a string.
      const code = typeof cs.code === 'string' ? cs.code : '';
      if (code) cam.cb.onSetCode(code);
      if (cs.params && typeof cs.params === 'object') {
        Object.assign(cam.cpParams, cs.params);
        // The sliders show cpParams; they have to be told when a snapshot
        // rewrites it, or the next drag starts from the previous value.
        cam.cb.onParamsChanged?.();
      }
      cam.cpKeyframes = sanitizeKeyframes(cs.keyframes);
      cam.cpKfHeld = !!cs.held && cam.cpKeyframes.length > 0;
      cam.cpSelectedKf = null;
      cam.buildTimeline();
      if (cs.active && code) {
        // FIX: loadScript reports a parse failure into the camera programmer's
        // status line, and that overlay is closed on every path that gets here.
        // The script silently did not arm while the apply reported success, so
        // the camera just sat where the tween left it with nothing saying why.
        const arm = () => {
          const held = cam.cpKfHeld;
          if (cam.loadScript(code) === false) {
            this._showToast('⚠ Preset camera script did not parse — not running', true);
          }
          cam.cpKfHeld = held;   // only APPLY in the editor lets imported keyframes go
        };
        if (s.camera) {
          // Camera tween in flight — defer script activation to onDone.
          postTweenCameraActions.push(arm);
        } else {
          // No camera tween — start script immediately.
          arm();
        }
      }
    }

    // The queue is complete now — physics, auto-rotate wish, programmer script
    // — so the tween may run, instant path included.
    startCameraTween?.();

    // ── Custom shader ───────────────────────────────────────────────────────
    if (s.shader?.hasCustom) {
      // FIX(r11): this ran unconditionally, so applying the same preset twice —
      // or a clip stepping through one every few seconds — rewrote se._vert,
      // se._frag and #se-code each time, throwing away whatever the user had
      // typed and not yet applied. The rule against exactly that is written out
      // fifteen lines below, for the branch that reverts to the built-in look;
      // this branch simply did not follow it. A preset whose shader is already
      // the live program has nothing to apply, and now does nothing.
      // Against the APPLIED BODIES, not against customVS/customFS: those hold
      // the assembled programs, while a snapshot stores the bodies —
      // captureState writes `se._appliedVert ?? se._vert`. Comparing the wrong
      // pair would make this guard one that can never fire, which is worse than
      // no guard, because it reads as a fix.
      //
      // FIX(shader knobs): a body an earlier build shipped under different
      // wording comes back as today's text (shaders.js, currentShippedBody —
      // the default vertex body and the 🎛 Knobs example used to name
      // "ADVANCED > SHADER KNOBS", where the sliders no longer are). Mapped
      // BEFORE the comparison, so a live program applied from today's default
      // still counts as the one this snapshot carries.
      const vert = currentShippedBody(s.shader.vert);
      const frag = currentShippedBody(s.shader.frag);
      const live = !!se?.customVS;
      const alreadyLive = live
        && (se._appliedVert ?? se._vert) === vert
        && (se._appliedFrag ?? se._frag) === frag;
      if (!alreadyLive) {
        se._vert = vert;
        se._frag = frag;
        // Re-apply the custom shader via the compileAndApply path.
        if (DOM.seCode) DOM.seCode.value = se._tab === 'vert' ? se._vert : se._frag;
        // FIX: compileAndApply writes the driver's message into #se-error —
        // inside the shader editor overlay, which is closed on every path that
        // reaches this line. A preset carrying a shader that does not compile
        // therefore left the previous program bound, reported "✔ State loaded",
        // and — because the two lines above have already run — overwrote the
        // editor buffer with the source that failed, destroying whatever draft
        // the operator had there. The toast is the channel they can actually
        // see. `=== false` and not `!ok`: only an explicit failure warns.
        if (se.compileAndApply() === false) {
          this._showToast('⚠ Preset shader did not compile — previous shader still live', true);
        }
      }
    } else if (s.shader && (se?.customVS || se?.customFS)) {
      // A snapshot that carries a shader record with hasCustom:false describes
      // the built-in look, so it has to be able to UNDO a live custom program —
      // otherwise the first clip step that carries a shader locks it in for the
      // whole set and no preset in the list can get the stock look back.
      //
      // Gated twice, and both gates matter. `s.shader` existing keeps a
      // pre-schema or hand-written preset with no shader field on today's
      // leave-it-alone behaviour. A custom program actually being live keeps a
      // plain apply a no-op — every preset this build saves carries a shader
      // record, so without that gate this branch would run on every preset
      // click and every clip step.
      //
      // Only the live program is touched, never se._vert / se._frag / #se-code:
      // those hold the user's own source, including keystrokes they have not
      // applied yet, and a clip step arriving every few seconds must not
      // overwrite what they are typing. revertToBuiltIn() for the same reason —
      // reset() would stomp the editor text back to the default snippets and
      // re-fire onOpen mid-clip. It does announce the change of program
      // (onProgramChange), and that is what takes the Shader Knobs back off
      // the formula slot when this snapshot is a CPU formula — the slot was
      // synced above while the custom program was still live.
      se.revertToBuiltIn();
    }
  },

  // ── Auto-persist: keep the full state in localStorage across page reloads ─
  // Key contract:
  //   PERSIST_KEY holds a JSON snapshot of captureState(). It uses the same
  //   schema as Export/Import, so migratePreset() handles version drift here
  //   too. Writes are debounced (DEBOUNCE_MS) to avoid hammering localStorage
  //   on every slider tick, with a final flush on beforeunload to catch the
  //   change the user just made before closing the tab.
  // Security:
  //   Same as Import — the snapshot may contain camScript.code. boot-time
  //   restore routes through _scrubImportedState() so auto-execution stays
  //   off. We do NOT prompt for the script-confirm modal on auto-restore
  //   because the user wrote that code themselves in this browser; the
  //   threat model is foreign JSON, not state they produced and saved.

  _persistKey: 'vimathic_persisted_state',

  /** Synchronous write of the current state. Called from debounce + beforeunload. */
  _persistNow() {
    try {
      const snapshot = this.captureState();
      localStorage.setItem(this._persistKey, JSON.stringify(snapshot));
    } catch (_) {
      // Quota exceeded, private-mode storage disabled, etc. — silent: the
      // app keeps working, the user just doesn't get auto-restore.
    }
  },

  /** Drop the persisted snapshot. Called from RESET ALL. */
  _clearPersisted() {
    try { localStorage.removeItem(this._persistKey); } catch (_) {}
  },

  /**
   * Apply src/ui/startup-state.js. It ships with the app, so it is not
   * scrubbed: its camera script — the gallery's Top Flip — keeps running,
   * where an imported or restored snapshot always comes back with its script
   * off. Refused, it leaves the defaults standing, as a refused restore does.
   */
  _applyStartupState() {
    if (!this.applyState(startupState())) {
      console.warn('[preset] startup state refused — starting from defaults');
    }
  },

  /**
   * Boot-time entry point. Call exactly once after bindAll() and after the
   * initial defaults (audio.colorIdx, mathViz.setFormula) have been applied
   * in main.js — so a stored snapshot overrides the defaults rather than
   * the other way around.
   *
   * Wires three things:
   *   1. Restore: read PERSIST_KEY, scrub, applyState. An unusable snapshot is
   *      dropped and boot continues from defaults — no toast (see below).
   *   2. Debounced auto-save: any user gesture that mutates state will fire
   *      one of the existing setters/handlers; we hook the events that
   *      already exist (input/change on the panel, model swap, etc.) by
   *      installing a delegated listener on the controls panel root, plus
   *      a fallback rAF tick so off-panel changes (hotkeys, MIDI) also
   *      eventually persist.
   *   3. beforeunload: synchronous final flush.
   */
  bootPersist() {
    // ── 1. Restore ────────────────────────────────────────────────────────
    let raw;
    let restored = false;
    try { raw = localStorage.getItem(this._persistKey); } catch (_) { raw = null; }
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        const scrubbed = this._scrubImportedState(parsed);
        // FIX(#24, r4): auto-restore keeps the script and never prompts. It
        // used to blank camScript.code here, and the next autosave — the 1 s
        // fingerprint tick always schedules on its first run — wrote that
        // blank back over the snapshot ~2.5 s later, with the tab merely open.
        // One reload destroyed the only copy. The comment that stood here
        // offered "re-enable it via the editor" as the way back, and there was
        // none: applyState skips a falsy code, so the editor kept the boot
        // template. Nothing is gained by the blanking either — _scrubImportedState
        // has already forced active=false, and that is what stops execution.
        // The security note above says why keeping is right: this is state the
        // user produced and saved in this browser, not foreign JSON.
        // FIX(#18, r3): the one call-site that ignored applyState's result.
        // Boot has no user gesture to answer and no reason to interrupt with a
        // toast, so a refused snapshot means "start from defaults" — but drop
        // the blob too, or every reload re-reads the same corpse and the next
        // autosave is the only thing that can clear it.
        if (!this.applyState(scrubbed.state)) {
          console.warn('[preset] persisted snapshot unusable — starting from defaults');
          this._clearPersisted();
        } else {
          restored = true;
        }
      } catch (_) {
        // Corrupt snapshot — drop it so next save starts clean.
        this._clearPersisted();
      }
    }
    // A first launch with nothing to restore opens in the shipped startup
    // state instead of the bare defaults. _firstLaunch is set by bindControls,
    // which runs before this, at the same moment it marks the About tour seen.
    if (!restored && this._firstLaunch) this._applyStartupState();

    // ── 2. Debounced auto-save ────────────────────────────────────────────
    const DEBOUNCE_MS = 1500;
    // FIX(r11): a debounce with no ceiling starves itself. The periodic tick
    // below runs every 1000 ms and calls schedule(), and 1000 < 1500 — so any
    // state that keeps changing faster than once a second re-armed the timer
    // before it could ever fire, and NOTHING was written. A running camera
    // script moves the camera every frame, which moved the fingerprint every
    // tick, which re-armed the debounce every tick: the snapshot a reload
    // restores was whatever beforeunload managed to catch, and nothing else.
    // A maximum wait is the standard half of a debounce and the half that was
    // missing: however often the input arrives, the write happens at least
    // every MAX_WAIT_MS.
    const MAX_WAIT_MS = 4000;
    let timer = null, pendingSince = 0;
    const persist = () => { pendingSince = 0; timer = null; this._persistNow(); };
    const schedule = () => {
      const now = Date.now();
      if (!pendingSince) pendingSince = now;
      if (now - pendingSince >= MAX_WAIT_MS) { if (timer) clearTimeout(timer); persist(); return; }
      if (timer) clearTimeout(timer);
      timer = setTimeout(persist, DEBOUNCE_MS);
    };
    // Delegated capture-phase listener picks up every input/change inside
    // the controls panel — sliders, selects, checkboxes, text inputs.
    const panel = document.querySelector('.controls-panel');
    if (panel) {
      panel.addEventListener('input',  schedule, { capture: true });
      panel.addEventListener('change', schedule, { capture: true });
      panel.addEventListener('click',  schedule, { capture: true });
    }
    // FIX: both editor overlays are SIBLINGS of .controls-panel in index.html
    // (#shader-editor-overlay and #cam-editor-overlay sit at the top level, the
    // panel is elsewhere), so no event inside either one reached the delegated
    // listeners above in any phase. Write a shader, press APPLY, close the
    // editor, change nothing else: nothing was ever scheduled. The 1 s
    // fingerprint below did not cover them either, which left beforeunload as
    // the only writer — and that does not run on a GPU-process crash, an OOM
    // during a WebM take, or a background-tab discard. The snapshot still on
    // disk then said hasCustom:false and the next boot reverted to the built-in
    // shader as if the work had never happened.
    //
    // The draft text counts, not just an APPLY: captureState stores se._vert /
    // se._frag whenever no custom program is live, so what is in the buffer IS
    // the state worth saving. schedule() is debounced, so a keystroke here
    // costs no more than a slider drag does.
    for (const sel of ['#shader-editor-overlay', '#cam-editor-overlay']) {
      const overlay = document.querySelector(sel);
      if (!overlay) continue;
      overlay.addEventListener('input',  schedule, { capture: true });
      overlay.addEventListener('change', schedule, { capture: true });
      overlay.addEventListener('click',  schedule, { capture: true });
    }
    // Hotkeys + MIDI + drag-orbit fire outside the panel — catch them via
    // a periodic low-cost tick, comparing a fingerprint to decide whether to
    // schedule a real save.
    //
    // FIX(r11): the fingerprint was colour, formula and camera position — six
    // values against the thirteen top-level keys captureState() writes. So the
    // D, T and G hotkeys (deform mode, viz mode, grid), a hold-and-drag on any
    // slider, a MIDI CC on anything but colour, a shape change from R — none of
    // them moved it, and none of them scheduled a save. They were only ever
    // written if something else happened to schedule one within the same
    // session. The camera stays rounded to 2 dp so that orbit jitter alone does
    // not keep the timer armed.
    //
    // FIX: that round's closing claim — "It covers what the snapshot covers
    // now" — was not true when it was written, and the two fields it missed
    // were the shader source and the camera script: the only two a user spends
    // real time on. It is true now, and tests/autosave-coverage.test.js checks
    // it against captureState's own output rather than against this sentence.
    let _lastFp = '';
    const fingerprint = () => {
      try {
        const a = this.audio, r = this.render, mv = this.mathViz;
        const se = this.shaderEditor, cam = this.camera;
        const cp = r.camera.position, ct = r.orbit?.target;
        const ctx = { audio: a, render: r, camera: this.camera };
        // Per field, not per fingerprint: one getter reading something that is
        // not built yet used to blank the WHOLE string through the catch below,
        // and a blank fingerprint schedules nothing — auto-save would switch
        // itself off with no symptom. Widening what is watched widened that
        // risk, so each reader now fails alone.
        const safe = fn => { try { const v = fn(); return typeof v === 'number' ? v.toFixed(4) : String(v); } catch (_) { return '?'; } };
        const params = PARAM_FIELDS.map(k => safe(() => PARAMS[k]?.get?.(ctx)));
        return [
          // FIX(#14): MathVisualizer's fields are _collId / _formulaKey. The
          // old names were always undefined, so a hotkey formula swap never
          // moved the fingerprint and never scheduled a save.
          safe(() => a.colorIdx), safe(() => mv?._collId), safe(() => mv?._formulaKey),
          safe(() => mv?._mode), safe(() => mv?._volumeKey),
          safe(() => r.currentShape), safe(() => r.vizMode),
          safe(() => r.currentMaterial), safe(() => r.currentParticleStyle),
          safe(() => r.currentWireStyle),
          safe(() => DOM.gpuSel?.value), safe(() => r.grid?.visible),
          // The STARS wish, which is what captureState writes — not
          // stars.visible. A click on the button already schedules a save
          // through the panel listener; this covers any path from outside it.
          safe(() => r.starsOn), safe(() => r.nightly), safe(() => a.bandCharacter),
          // Cymatics, which MIDI, the drag keys and the plate change outside the panel.
          safe(() => JSON.stringify(this.soundShape?.settings ?? {})),
          safe(() => cp.x.toFixed(2)), safe(() => cp.y.toFixed(2)), safe(() => cp.z.toFixed(2)),
          safe(() => ct ? `${ct.x.toFixed(2)},${ct.y.toFixed(2)},${ct.z.toFixed(2)}` : ''),
          // FIX: the comment below claims "It covers what the snapshot covers
          // now", and the two most expensive fields in that snapshot were the
          // two it did not read. The shader source and the camera script are
          // the things a user spends an hour on; every other field here can be
          // rebuilt from a slider in seconds. Read exactly what captureState
          // writes, so the claim is true rather than aspirational:
          //   shader    → hasCustom, and the bodies that pair with it
          //   camScript → active, code, params, keyframes
          // The strings are compared whole rather than hashed. At 1 Hz over a
          // few KB that is not worth a hash function nobody would trust to be
          // collision-free on exactly the edit that matters.
          safe(() => (se?.customVS ? 1 : 0)),
          safe(() => se?._appliedVert ?? se?._vert),
          safe(() => se?._appliedFrag ?? se?._frag),
          safe(() => cam?.cpActive),
          safe(() => cam?.cpSource ?? DOM.ceCode?.value),
          safe(() => JSON.stringify(cam?.cpParams ?? {})),
          safe(() => (cam?.cpKeyframes ?? []).map(k => `${k.t}\x00${k.code}`).join('\x01')),
          ...params,
        ].join('|');
      } catch (_) { return ''; }
    };
    setInterval(() => {
      const fp = fingerprint();
      if (fp && fp !== _lastFp) { _lastFp = fp; schedule(); }
    }, 1000);

    // ── 3. Final flush on tab close ───────────────────────────────────────
    // beforeunload runs synchronously, so localStorage.setItem must complete
    // here — no chance for a debounced write to land afterward.
    window.addEventListener('beforeunload', () => this._persistNow());
    // A phone closes a tab without 'beforeunload'; it does say 'pagehide'.
    window.addEventListener('pagehide', () => this._persistNow());
  },

  // ── Export: download JSON ─────────────────────────────────────────────────
  exportSettings() {
    const state = this.captureState();
    const blob  = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
    downloadBlob(blob, `vimathic_state_${Date.now()}.json`);
  },

  // ── Import: load JSON file → applyState ─────────────────────────────────
  // SECURITY (v6): imported state may contain camScript.code which is JS that
  // gets executed via `new Function(...)` inside camera.js. A malicious preset
  // could exfiltrate localStorage, run fetch() to a remote server, or modify
  // the DOM. Two layers of defence:
  //   1. _scrubImportedState() unconditionally sets camScript.active = false
  //      so the script doesn't auto-execute on apply.
  //   2. If JS code is present, _confirmScriptImport() shows a modal preview
  //      and asks the user before keeping the code at all. If they decline,
  //      the code is dropped from the state — only non-script settings apply.
  // "JS code" means camScript.code AND every camScript.keyframes[i].code:
  // camera.js compiles both with the same `new Function`, so both are gated,
  // both are shown in the preview, and a decline drops both.
  // GLSL shader strings (s.shader.vert/frag) are NOT prompted because GLSL
  // executes in WebGL sandbox and has no JS API access.
  importSettings(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = e => {
      let state;
      try { state = JSON.parse(e.target.result); }
      catch (_) { this._showToast('⚠ Invalid state file', true); return; }

      const scrubbed = this._scrubImportedState(state);

      // FIX(#18, r2): report what applyState actually did — announcing
      // "✔ State loaded" for JSON it turned away is the silence the rejection
      // was reinstated to break.
      // FIX(#18, r3): worded so it also fits a snapshot that threw mid-apply,
      // where "nothing applied" would be a lie.
      const REJECTED = '⚠ Preset rejected — unrecognised or malformed';

      if (scrubbed._hasScript) {
        // Ask user before retaining JS code
        this._confirmScriptImport(scrubbed.scriptCode, (allow) => {
          if (!allow && scrubbed.state.camScript) {
            // User declined — strip the code entirely.
            // FIX(#25, r4): both halves. Dropping only cs.code left the
            // keyframe bodies in place, so DISCARD CODE installed executable
            // JS under a toast that read "script discarded". A keyframe is a
            // time and a body and nothing else, so discarding the body is
            // discarding the keyframe.
            scrubbed.state.camScript.code = '';
            scrubbed.state.camScript.keyframes = [];
          }
          const ok = this.applyState(scrubbed.state);
          if (!ok) { this._showToast(REJECTED, true); return; }
          this._showToast(allow ? '✔ State loaded (script kept, not auto-running)'
                                : '✔ State loaded (script discarded)');
        });
      } else {
        const ok = this.applyState(scrubbed.state);
        this._showToast(ok ? '✔ State loaded' : REJECTED, !ok);
      }
    };
    reader.readAsText(file);
  },

  /**
   * Defang an imported state object before applyState consumes it.
   * Sets camScript.active=false unconditionally so loadScript() is never
   * auto-invoked on apply. Returns { state, _hasScript, scriptCode }.
   *
   * FIX(#25, r4): a keyframe body is script. camScript.keyframes[i].code is
   * handed to the same `new Function('ctx', ...)` preamble as the main script
   * (camera.js:428, which calls it the keyframe pre-script), so a gate that
   * reads only cs.code lets a preset carry its payload one field over and
   * raise nothing. scriptCode now carries both halves because it is what the
   * modal shows: consent to code the user was never shown is not consent.
   */
  _scrubImportedState(state) {
    if (!state || typeof state !== 'object') return { state: state || {}, _hasScript: false, scriptCode: '' };
    const cs = state.camScript;
    let hasScript = false;
    let scriptCode = '';
    if (cs && typeof cs === 'object') {
      const parts = [];
      if (typeof cs.code === 'string' && cs.code.trim().length > 0) parts.push(cs.code);
      if (Array.isArray(cs.keyframes)) {
        for (const kf of cs.keyframes) {
          if (kf && typeof kf.code === 'string' && kf.code.trim().length > 0) {
            parts.push(`// keyframe @ t=${Number.isFinite(kf.t) ? kf.t : '?'}\n${kf.code}`);
          }
        }
      }
      hasScript  = parts.length > 0;
      // The preview pane scrolls (max-height:280px), so a padded main script
      // could push a keyframe body below the fold and buy consent for code the
      // user never saw. The count goes first, where it cannot be scrolled off.
      if (parts.length > 1) {
        parts.unshift(`// this preset carries ${parts.length} scripts — scroll to read all of them`);
      }
      scriptCode = parts.join('\n\n');
      // Always disable auto-run — user must manually open Camera Programmer
      // and click Apply to actually execute. This prevents drive-by execution.
      // The keyframes are held the same way: a resolved keyframe runs whenever
      // any main script is driving, and since the app opens with one (Top Flip)
      // an imported keyframe used to start the moment it was kept.
      cs.active = false;
      cs.held = true;
    }
    return { state, _hasScript: hasScript, scriptCode };
  },

  /**
   * Show a modal asking the user whether to keep the imported JS code.
   * Code is displayed verbatim in a <pre> so the user can review.
   * Calls onDecide(true) to keep, onDecide(false) to drop.
   */
  _confirmScriptImport(code, onDecide) {
    // Build modal once, reuse — avoids stacking if user imports multiple files
    let overlay = document.getElementById('_vimathic_script_confirm');
    if (!overlay) {
      overlay = document.createElement('div');
      overlay.id = '_vimathic_script_confirm';
      overlay.style.cssText = 'position:fixed;inset:0;z-index:9999;background:rgba(0,0,0,.85);' +
        'display:flex;align-items:center;justify-content:center;font-family:var(--mono);' +
        'opacity:0;transition:opacity .2s;pointer-events:none';
      overlay.innerHTML = `
        <div style="background:#0a0a1a;border:2px solid var(--accent);border-radius:8px;
          padding:20px 22px;max-width:580px;width:92%;max-height:80vh;display:flex;flex-direction:column;
          box-shadow:0 0 30px rgba(255,58,122,.4)">
          <h3 style="margin:0 0 8px 0;color:var(--accent);font-size:13px;letter-spacing:1.5px;
            font-family:var(--display)">⚠ IMPORTED PRESET CONTAINS SCRIPT</h3>
          <p style="margin:0 0 10px 0;color:#bbc;font-size:11px;line-height:1.55">
            This preset includes JavaScript code for the Camera Programmer.
            Running untrusted code can read your data and contact remote servers.<br>
            <strong style="color:var(--green)">If you keep the code, the MAIN script will NOT
            auto-run</strong> — you'd still have to open Camera Programmer and click Apply.<br>
            <strong style="color:var(--accent)">Keyframe code is different.</strong> It lands on the
            timeline and fires as soon as ANY script is driving the camera — including the built-in
            default template already sitting in the editor. Discard if you have not read it.<br>
            Review below:
          </p>
          <pre id="_vsc_code" style="background:#050510;border:1px solid #223;border-radius:5px;
            padding:10px;color:#a0c8f0;font-size:10px;font-family:var(--mono);line-height:1.5;
            max-height:280px;overflow:auto;margin:0 0 12px 0;white-space:pre-wrap;word-break:break-all"></pre>
          <div style="display:flex;gap:10px;justify-content:flex-end">
            <button id="_vsc_drop" style="background:rgba(255,58,122,.10);border:1px solid var(--accent);
              color:var(--accent);padding:8px 18px;border-radius:5px;cursor:pointer;font-family:var(--mono);
              font-size:11px;letter-spacing:1px">DISCARD CODE</button>
            <button id="_vsc_keep" style="background:rgba(0,255,170,.10);border:1px solid var(--green);
              color:var(--green);padding:8px 18px;border-radius:5px;cursor:pointer;font-family:var(--mono);
              font-size:11px;letter-spacing:1px">KEEP CODE</button>
          </div>
        </div>
      `;
      document.body.appendChild(overlay);
    }
    document.getElementById('_vsc_code').textContent = code;
    overlay.style.pointerEvents = 'auto';
    // FIX(r6): opacity and pointer-events hide a dialog from the eye and from
    // the mouse, and from nothing else. Closed this way its two buttons — DROP
    // THE SCRIPT and KEEP CODE — stayed in the tab order for the rest of the
    // session, invisible, and Tab still walked into a decision the operator had
    // already made. `inert` is what takes an element out of the tab order and
    // out of the accessibility tree without touching its transition, so the
    // fade below still runs.
    overlay.inert = false;
    requestAnimationFrame(() => { overlay.style.opacity = '1'; });

    const close = () => {
      overlay.style.opacity = '0';
      overlay.style.pointerEvents = 'none';
      overlay.inert = true;
    };
    document.getElementById('_vsc_drop').onclick = () => { close(); onDecide(false); };
    document.getElementById('_vsc_keep').onclick = () => { close(); onDecide(true);  };
  },

  // ── Named presets (localStorage) ─────────────────────────────────────────
  /** Save current state as a named preset */
  savePreset(name) {
    if (!name?.trim()) return;
    const presets = this._loadPresetList();
    const idx = presets.findIndex(p => p.name === name.trim());
    const entry = { name: name.trim(), state: this.captureState(), savedAt: Date.now() };
    // FIX(#16): re-saving under an existing name must not drop per-record
    // fields captureState() knows nothing about — holdMs lives on the record
    // (written by the inline editor in _renderPresets, read by
    // ClipPlayer.buildFromPresets), not inside `state`. Spread the old record
    // first so it survives; entry's own keys win.
    if (idx >= 0) presets[idx] = { ...presets[idx], ...entry }; else presets.push(entry);
    const ok = this._writePresetList(presets);
    this._renderPresets();
    return ok;
  },

  /**
   * Write the preset list, reporting whether it landed.
   *
   * FIX: all three writers swallowed the failure — `catch (_) {}` — and the
   * SAVE handler cleared the name field regardless, so a refused write (quota
   * exceeded, private mode, storage blocked for the origin) redrew the list
   * without the preset AND threw away the typed name, with nothing on screen
   * to say why.
   *
   * @returns {boolean} true when the list was stored
   */
  _writePresetList(list) {
    try {
      localStorage.setItem('vimathic_presets', JSON.stringify(list));
      return true;
    } catch (_) {
      return false;
    }
  },

  deletePreset(name) {
    const presets = this._loadPresetList().filter(p => p.name !== name);
    const ok = this._writePresetList(presets);
    this._renderPresets();
    return ok;
  },

  _loadPresetList() {
    try {
      const list = JSON.parse(localStorage.getItem('vimathic_presets') || '[]');
      return Array.isArray(list) ? list.filter(p => p && typeof p.name === 'string') : [];
    } catch (_) { return []; }
  },

  /**
   * Put ONE preset in the list on a browser that has never had one.
   *
   * FIX(r6): why this exists at all. 2493a98 gave a hand-written shader four
   * knobs — sliders, MIDI CCs, preset capture, the lot — and that is the whole
   * difference between a shader you write and a shader you play. It then
   * shipped no demonstration: not a gallery entry, not a default body, not a
   * preset. The preset list seeds from '[]', so a new user's first sight of
   * VIMATHIC is "No saved presets", and every shipped example of a custom
   * shader lives three clicks deep inside a modal most operators never open.
   *
   * A capability nobody can find is not distinguishable from one that does not
   * work, and this repository has no telemetry by design — so "nobody uses the
   * shader editor" was never a measurement, it was the absence of a door. This
   * is the door, and it costs one row.
   *
   * ── The three rules it obeys ──────────────────────────────────────────────
   *
   * 1. Once, ever. The gate is `getItem(...) === null` — the key having never
   *    been written — and NOT an empty list. A user who deletes it has said
   *    what they think of it; `[]` is a decision and must not be overwritten on
   *    the next reload. That distinction is the whole reason this reads the raw
   *    key instead of calling _loadPresetList().
   * 2. It carries a NUMBERED GPU mode. Without one the app sits in a CPU
   *    formula — 192 of the ~230 SHADER MODE entries do, and boot is one of
   *    them — where the vertex template discards the body's `y` and the preset
   *    would load to no visible change. That is the trap the APPLY warning
   *    exists for, and a shipped example must not walk into it.
   * 3. It carries every field that would otherwise be DEFAULTED, and omits only
   *    the ones that are genuinely skipped when absent. That distinction is not
   *    cosmetic and the first version of this got it wrong: `material`,
   *    `particleStyle` and `wireStyle` are read as `s.material ?? 'matte'`,
   *    `s.particleStyle ?? 'squares'` and `s.wireStyle ?? 'classic'`
   *    (_applyStateFields), so leaving them out does not mean "leave the
   *    operator's finish alone" — it means "silently set it to Matte, squares
   *    and the plain wire". `deformMode` is worse: with a numeric
   *    gpuSelVal and no deform field, no branch writes the mode, and the note
   *    above that code says what follows — mathViz._mode stays stuck at 'volume'
   *    while the panel and the engine disagree.
   *
   *    So the row states them. What it still omits is the set that really is
   *    skipped when missing: camera, camScript, shape, vizMode, and every
   *    PARAM_FIELDS entry except the four knobs. Clicking it changes the shader,
   *    the GPU mode, the four knobs, the finish and the deform mode; it does not
   *    move the camera, change the body or touch the audio settings.
   *
   * The GLSL is not written here. It is read out of SE_PRESETS by id, so the
   * bodies exist once — in src/shaders.js, where the tidy guard already reads
   * every one of them.
   *
   * @returns {boolean} true when a preset was written
   */
  _seedFactoryPresets() {
    let raw = null;
    try { raw = localStorage.getItem('vimathic_presets'); } catch (_) { return false; }
    if (raw !== null) return false;

    const vert = SE_PRESETS.find(p => p.id === 'knobs-vert');
    const frag = SE_PRESETS.find(p => p.id === 'knobs-frag');
    // No silent half-seed: if the gallery entries were renamed away, ship
    // nothing rather than a preset carrying an empty body that fails to
    // compile on the operator's first click.
    if (!vert || !frag) return false;

    return this._writePresetList([{
      name: '🎛 Knobs (example)',
      savedAt: 0,          // not Date.now(): this was authored, not captured
      factory: true,
      state: {
        _version: CURRENT_PRESET_VERSION,
        // "2. Damped Radial Rings" — any numbered entry would do; what matters
        // is that it is not a formula, so uMathMode is 0 and `y` survives.
        gpuSelVal: '1',
        gpuMode: 1,
        // Stated rather than defaulted — see rule 3. Matte, squares and the
        // classic wire are what an absent field resolves to anyway; writing
        // them down is what makes
        // the row's effect something a test can read and a reader can predict.
        material: 'matte',
        particleStyle: 'squares',
        wireStyle: 'classic',
        // The body this shader displaces is a plain surface. Without this the
        // deform block writes no mode at all and mathViz can be left in
        // 'volume' under a GPU shader that carries none.
        deformMode: 'surface',
        volumeKey: null,
        shader: { hasCustom: true, vert: vert.code, frag: frag.code },
        // Off-centre so the first move of any of them is visibly a move, and
        // k3 left at 0 because neither body reads it — a knob that does
        // nothing is better left where it started than parked somewhere that
        // implies it does.
        k0: 0.35, k1: 0.5, k2: 0.15, k3: 0,
      },
    }]);
  },

  _renderPresets() {
    const wrap = document.getElementById('preset-list');
    if (!wrap) return;
    const presets  = this._loadPresetList();
    const holdSecs = +(document.getElementById('clip-hold')?.value || 5);

    if (!presets.length) {
      wrap.innerHTML = '<span style="color:#334;font-size:10px">No saved presets</span>';
      return;
    }
    wrap.innerHTML = '';
    presets.forEach((p, i) => {
      const holdMs = p.holdMs ?? (holdSecs * 1000);
      const row = document.createElement('div');
      row.style.cssText = 'display:flex;gap:4px;align-items:center;padding:2px 0;border-bottom:1px solid #0d0d20';

      // Index number
      const num = document.createElement('span');
      num.style.cssText = 'color:#334;font-size:9px;min-width:14px;text-align:right;flex-shrink:0';
      num.textContent = i + 1;

      // Load button
      const loadBtn = document.createElement('button');
      loadBtn.className = 'preset-load-btn';
      loadBtn.style.cssText = 'flex:1;margin:0;text-align:left;background:rgba(0,255,200,.06);' +
        'border:1px solid rgba(0,255,200,.2);border-radius:4px;color:#0fc;font-size:10px;' +
        'font-family:var(--mono);padding:4px 6px;cursor:pointer;overflow:hidden;' +
        'white-space:nowrap;text-overflow:ellipsis;min-width:0';
      loadBtn.title  = `Load '${p.name}'`;
      loadBtn.textContent = p.name;
      // FIX(#18, r2): same honesty as Import — a record whose `state` applyState
      // refused (hand-edited localStorage, a half-written entry) must not flash
      // the success toast.
      loadBtn.onclick = () => {
        if (this.applyState(p.state)) this._showToast(`✔ ${p.name}`);
        else this._showToast(`⚠ '${p.name}' — unusable snapshot`, true);
      };

      // Hold time inline editor. Visual styling comes from the global
      // input[type=number] rule in index.html — same visual as clip-hold,
      // including a width that fits three-digit values like 600.
      // flex-shrink:0 stays inline because flex-row shrinking would hide
      // the native spinner arrows on narrow panel widths.
      const holdEl = document.createElement('input');
      holdEl.type  = 'number'; holdEl.min = '1'; holdEl.max = '600';
      holdEl.value = Math.round(holdMs / 1000);
      holdEl.title = 'Hold (seconds) for this step in clip';
      holdEl.style.flexShrink = '0';
      holdEl.addEventListener('change', () => {
        p.holdMs = Math.max(500, +holdEl.value * 1000);
        const stored = this._writePresetList(this._loadPresetList().map(
          x => x.name === p.name ? { ...x, holdMs: p.holdMs } : x
        ));
        if (!stored) this._showToast?.('⚠ Could not save the hold — storage is full or blocked', true);
      });

      // Delete button — compact (×8px, no padding around the cross)
      const delBtn = document.createElement('button');
      // width:auto — every button is 100% wide unless it says otherwise, and this one
      // took the whole row: the name beside it was left one letter of space.
      delBtn.style.cssText = 'background:none;border:none;color:#777;cursor:pointer;' +
        'width:auto;margin:0;font-size:11px;line-height:1;padding:7px 8px;flex-shrink:0;opacity:0.6;' +
        'transition:opacity .15s,color .15s';
      delBtn.title = 'Delete';
      delBtn.textContent = '✕';
      delBtn.onmouseenter = () => { delBtn.style.opacity = '1'; delBtn.style.color = '#f44'; };
      delBtn.onmouseleave = () => { delBtn.style.opacity = '0.6'; delBtn.style.color = '#777'; };
      // FIX(r4): read the answer. deletePreset returns false when the write was
      // refused (quota, private mode, storage blocked) — the list is then
      // redrawn from storage, so the row simply reappears. The two other
      // writers say so; this one dropped the value and stayed silent.
      delBtn.onclick = () => {
        if (this.deletePreset(p.name) === false) {
          this._showToast?.('⚠ Could not delete — storage is full or blocked', true);
        }
      };

      row.append(num, loadBtn, holdEl, delBtn);
      wrap.appendChild(row);
    });
  },
};
