// tests/e2e/smoke.spec.js
//
// Bootstrap smoke tests for VIMATHIC.
//
// Goal: catch regressions in the audio.cb wiring, hotkey handlers, and
// DOM-id contract between HTML and bind*() calls. Anything that throws
// or leaves a critical DOM id orphaned breaks the whole UI silently in
// production — these tests fail loud at PR time instead.
//
// What we DON'T test here:
//   - Audio playback (requires user gesture + a real file)
//   - WebGL rendering correctness (visual-regression tooling, separate)
//   - MIDI device interactions (requires real hardware)
//   - Second-screen popup (popup blockers + cross-window stream)

import { test, expect } from '@playwright/test';

// Source of truth for required HTML ids lives in src/dom.js. Importing it
// here means the DOM-contract assertion below covers every id that boot
// actually needs, automatically. Previously this file kept its own hand-
// curated subset (~43 ids) that drifted behind dom.js (~128 ids) every
// time someone added a panel without updating the test.
//
// NOTE: adjust the relative path if your repo layout puts dom.js elsewhere.
// dom.js has a Node guard so `document` access is skipped on this side —
// only REQUIRED_IDS / OPTIONAL_IDS arrays are evaluated at import time.
import { REQUIRED_IDS } from '../../src/dom.js';
import { revealControl, openInSkin } from './helpers.js';

// ── Suppress first-launch About modal in all tests ──────────────────────────
// The About modal opens automatically on first visit until 'vimathic_about_seen'
// is set in localStorage. Playwright starts with clean state every time, so the
// modal would always block clicks on the UI underneath. Set the flag before any
// navigation to skip the first-launch tour and make all UI interactive.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    try { localStorage.setItem('vimathic_about_seen', '1'); } catch (_) {}
  });
});

// revealControl — expands the collapsed ADVANCED panel around a control.
// Lives in helpers.js since clip-camera.spec.js needs it too; the reasoning
// behind the <summary> click is documented there.

// ── 1. Smoke: page loads, no JS errors, no missing DOM ids ────────────────────
test.describe('Bootstrap', () => {
  test('boots without console errors, with every id dom.js requires in the page', async ({ page }) => {
    const errors = [];
    page.on('pageerror',  e => errors.push(`pageerror: ${e.message}`));
    page.on('console',    msg => {
      if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
    });

    await page.goto('/');
    // First paint should produce a canvas — Three.js inserts it into <body>
    await expect(page.locator('body > canvas')).toBeVisible();

    // Every id dom.js considers required must exist in the rendered HTML.
    // dom.js already throws on boot if any are missing — this assertion
    // confirms that behaviour in a real browser, and also gives a clean
    // diff-able failure (the list of missing ids) instead of just the
    // pageerror from resolveGroup().
    const missing = await page.evaluate(
      ids => ids.filter(id => !document.getElementById(id)),
      REQUIRED_IDS,
    );
    expect(missing, `Missing DOM ids referenced by JS: ${missing.join(', ')}`).toEqual([]);

    expect(errors, `Console errors during boot: ${errors.join(' | ')}`).toEqual([]);
  });

  test('FPS counter is driven by a live render loop', async ({ page }) => {
    await page.goto('/');
    await page.locator('body > canvas').waitFor();

    // index.html hardcodes `<span id="fps">60</span>`, so a `not.toBe('0')`
    // assertion passes before a single frame is drawn — on a dead renderer.
    //
    // Real liveness check: stamp a sentinel the app can never write, then wait
    // for animate()'s once-per-second `DOM.fps.textContent = frames` to replace
    // it. Twice, so it proves the loop is still running, not that it ticked once.
    //
    // Deliberately no threshold on the number: CI here runs on SwiftShader at
    // 3-8 FPS, so any "must be ≥ N" assertion would be a flake generator. The
    // only claim made is "the counter is being written, with a frame count > 0".
    const SENTINEL = 'stale';
    for (let round = 1; round <= 2; round++) {
      await page.locator('#fps').evaluate((el, s) => { el.textContent = s; }, SENTINEL);

      // The counter is rewritten at most ~1s after the stamp (the `now - lastT
      // >= 1000` branch), but a software-rendered rAF can be coarse — 6s of
      // headroom keeps this honest without being slow in the happy path.
      await expect.poll(
        () => page.locator('#fps').textContent(),
        { timeout: 6_000, intervals: [250, 250, 500] },
      ).toMatch(/^\d+$/);

      // `frames` is incremented before the once-per-second check, so a live
      // loop can only ever publish a positive integer. Zero would mean the
      // counter was written by something other than animate().
      const fps = Number(await page.locator('#fps').textContent());
      expect(fps, `round ${round}: FPS counter published a non-positive value`)
        .toBeGreaterThan(0);
    }
  });
});

// ── 2. Hotkeys don't throw ────────────────────────────────────────────────────
test.describe('Hotkeys', () => {
  test('all main.js hotkeys execute without throwing', async ({ page }) => {
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));

    await page.goto('/');
    await page.locator('body > canvas').waitFor();

    // Every tap-action in main.js's keydown switch, in source order. 'd'
    // (next shape), 't' (surface-material cycle) and 'g' (grid fade) are the
    // ones that can actually throw — they reach into the DOM
    // (`#surface-material-sel`) and into render.grid.material — so none of
    // the three may be dropped from this list.
    //
    // Excluded on purpose: every letter of _fsParams in src/ui/controls.js is
    // a hold-and-drag key with no tap case — L K X Z V C A S for the audio and
    // bloom, B N Y U H J for the formula slot — so pressing one here asserts
    // nothing about main.js. That is why the glitch is 'p' and the hint 'i':
    // the glitch answered to 's' until 01.09 and to 'y' until 08.10.2026, the
    // hint to 'h', and both letters went to drag keys (knob-keys.spec.js in
    // this folder presses them to show they no longer tap). ' ' (togglePlay)
    // needs a user-gesture'd AudioContext plus a loaded track; ArrowLeft /
    // ArrowRight need a playlist.
    const keys = ['d', 't', 'f', 'r', 'q', 'e', 'w', 'g', 'i', 'p'];
    for (const k of keys) {
      await page.keyboard.press(k);
      // D / R / F each kick off a morph transition and G runs a rAF fade;
      // 120ms lets one settle before the next starts, so a throw inside a
      // transition callback is attributed to the key that caused it.
      await page.waitForTimeout(120);
    }
    // 'i' left the hotkey-hint overlay open — harmless, nothing runs after it.
    expect(errors).toEqual([]);
  });

  // ── The randomiser must reach BOTH families in #gpu-sel ──────────────────
  // 38 GPU shaders (numeric values) and 192 CPU formulas (`m:collection:key`)
  // share that dropdown. The pool behind R and F was built from the CPU
  // catalogue alone, so a GPU shader could not come up at all — the shape of
  // bug that only an end-to-end press can catch, because the unit test for the
  // pool (tests/formula-picker.test.js) cannot see how main.js fills it.
  //
  // 16 presses with an early exit: the two families are drawn by a coin flip,
  // so seeing only one of them 16 times running is a 3-in-100 000 event, and
  // the loop stops as soon as both have appeared — usually within four.
  const bothFamilies = async (page, key, tries = 16) => {
    const sel  = page.locator('#gpu-sel');
    const seen = new Set();
    for (let i = 0; i < tries && seen.size < 2; i++) {
      await page.keyboard.press(key);
      await page.waitForTimeout(120);
      seen.add((await sel.inputValue()).startsWith('m:') ? 'cpu' : 'gpu');
    }
    return [...seen].sort();
  };

  test('F lands on GPU shaders as well as CPU formulas', async ({ page }) => {
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto('/');
    await page.locator('body > canvas').waitFor();

    expect(await bothFamilies(page, 'f')).toEqual(['cpu', 'gpu']);
    expect(errors).toEqual([]);
  });

  test('R does too, and still randomises the shape with it', async ({ page }) => {
    // R applies the same pick plus a shape swap, and the two families take
    // different routes to get there: a CPU formula rides inside the shape's
    // morph, a GPU shader crossfades while the shape morphs separately.
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto('/');
    await page.locator('body > canvas').waitFor();

    const shapeBefore = await page.locator('#shape-sel').inputValue();
    expect(await bothFamilies(page, 'r')).toEqual(['cpu', 'gpu']);
    await expect(page.locator('#shape-sel')).not.toHaveValue(shapeBefore);
    expect(errors).toEqual([]);
  });
});

// ── 4. RESET ALL produces a known-good state ──────────────────────────────────
test.describe('Reset', () => {
  test('btn-reset-all returns key controls to documented defaults', async ({ page }) => {
    await page.goto('/');
    await page.locator('body > canvas').waitFor();

    // #bass-sens lives inside the collapsed ADVANCED block; expand it so the
    // "mess up" fill below goes through the same path a user would take.
    await revealControl(page, '#bass-sens');

    // Mess up state first
    await page.locator('#shape-sel').selectOption('torus', { force: true });
    await page.locator('#color-sel').selectOption('5', { force: true });
    await page.locator('#amplitude').fill('1.5', { force: true });
    await page.locator('#bass-sens').fill('0.4');
    await page.waitForTimeout(900);

    await page.locator('#btn-reset-all').click();
    await page.waitForTimeout(900);

    // Documented defaults from controls.js btn-reset-all handler.
    // Every number here is PARAMS.<id>.default in src/params.js — that
    // registry is what resetParamsToDefault() sweeps, so it is the only
    // source of truth. The direct writes in the handler run first and are
    // then overwritten by the sweep.
    await expect(page.locator('#shape-sel')).toHaveValue('pyramid-smooth');
    // Regression guard for defect #2: PARAMS.colorIdx.default used to be 0,
    // so RESET ALL wrote 16 (Amber) and resetParamsToDefault() immediately
    // clobbered it back to 0 (Teal Orange). 16 is startup state — main.js
    // sets audio.colorIdx = 16 and index.html marks that <option> selected.
    await expect(page.locator('#color-sel')).toHaveValue('16');
    await expect(page.locator('#amplitude')).toHaveValue('0.7');
    await expect(page.locator('#wave-int')).toHaveValue('1');
    // Regression guard for defect #19: PARAMS.bassSens.default was 1.0 while
    // audio.js boots at 1.2 and the slider ships value="1.2" — RESET ALL
    // silently dropped bass sensitivity below the startup value.
    await expect(page.locator('#bass-sens')).toHaveValue('1.2');
    // Spectrum Rings ships ON at 0.30 and no longer needs revealControl — it
    // moved out of ADVANCED to sit beside Wave Intensity. Both halves of that
    // change are checked here through the real DOM: a slider that came back to
    // 0 after RESET ALL, or one that could not be reached without expanding a
    // panel, would both be the feature quietly switching itself off again.
    await expect(page.locator('#band-depth')).toBeVisible();
    await expect(page.locator('#band-depth')).toHaveValue('0.3');
    await expect(page.locator('#bloom')).toHaveValue('0.55');
    await expect(page.locator('#gpu-sel')).toHaveValue('m:differentialEqs:pendulumNonLinear');
  });
});

// ── 5. Modal open/close lifecycle ─────────────────────────────────────────────
test.describe('Modals', () => {
  for (const [openBtn, overlay, closeBtn] of [
    ['btn-open-output',     'output-overlay',     'out-close'],
    ['btn-open-cam-editor', 'cam-editor-overlay', 'ce-close'],
  ]) {
    test(`${overlay} opens and closes via button + Escape`, async ({ page }) => {
      await page.goto('/');
      await page.locator('body > canvas').waitFor();

      // Both open-buttons sit two <details> deep: ADVANCED → VIDEO OUTPUT &
      // AUDIO IN for #btn-open-output, ADVANCED → CAMERA PROGRAMMER for
      // #btn-open-cam-editor. Expand once — nothing below re-collapses them,
      // so the re-open leg further down needs no second call.
      await revealControl(page, `#${openBtn}`);

      const overlayEl = page.locator(`#${overlay}`);
      await page.locator(`#${openBtn}`).click();
      await expect(overlayEl).toHaveClass(/open/);

      // Close via X button
      await page.locator(`#${closeBtn}`).click();
      await expect(overlayEl).not.toHaveClass(/open/);

      // Re-open and close via Escape
      await page.locator(`#${openBtn}`).click();
      await expect(overlayEl).toHaveClass(/open/);
      await page.keyboard.press('Escape');
      await expect(overlayEl).not.toHaveClass(/open/);
    });
  }
});

// ── 6. Preset save/load roundtrip via localStorage ────────────────────────────
test.describe('Presets', () => {
  test('save → list → load → state matches', async ({ page }) => {
    await page.goto('/');
    await page.locator('body > canvas').waitFor();

    // #preset-name / #btn-preset-save / #preset-list are all inside the
    // collapsed ADVANCED block (one level — no adv-sub around them).
    await revealControl(page, '#preset-name');

    // Set a distinctive state
    await page.locator('#shape-sel').selectOption('icosahedron', { force: true });
    await page.locator('#color-sel').selectOption('13', { force: true }); // lava
    await page.locator('#amplitude').fill('1.2', { force: true });
    await page.waitForTimeout(900);

    // Save under a name
    await page.locator('#preset-name').fill('e2e-test-1');
    await page.locator('#btn-preset-save').click();

    // Should appear in #preset-list
    const listText = await page.locator('#preset-list').innerText();
    expect(listText).toContain('e2e-test-1');

    // Reset
    await page.locator('#btn-reset-all').click();
    await page.waitForTimeout(900);
    await expect(page.locator('#shape-sel')).toHaveValue('pyramid-smooth');

    // Load preset by clicking its button
    await page.locator('#preset-list .preset-load-btn:has-text("e2e-test-1")').click();
    await page.waitForTimeout(900);

    await expect(page.locator('#shape-sel')).toHaveValue('icosahedron');
    await expect(page.locator('#color-sel')).toHaveValue('13');
    await expect(page.locator('#amplitude')).toHaveValue('1.2');

    // Cleanup — delete the test preset
    await page.evaluate(() => {
      const list = JSON.parse(localStorage.getItem('vimathic_presets') || '[]')
        .filter(p => p.name !== 'e2e-test-1');
      localStorage.setItem('vimathic_presets', JSON.stringify(list));
    });
  });
});

// ── 7. Math worker is loaded (regression guard) ──
test.describe('Math worker', () => {
  test('window._vimathic_worker_active is true after CPU formula activates', async ({ page }) => {
    await page.goto('/');
    await page.locator('body > canvas').waitFor();

    // The default RESET ALL state already activates a CPU formula
    // (differentialEqs/pendulumNonLinear), so the flag should already be set.
    const flag = await page.evaluate(() => window._vimathic_worker_active);
    expect(flag).toBe(true);
  });
});

// ── 8. The intro track waits for a gesture (regression guard) ──
//
// It is guarding a race, not a preference. The track is 8.9 MB fetched at
// priority High; the worker module is requested at VeryLow over the same
// connection, so a track started during load can starve it past the 15s
// cold-start watchdog in math-visualizer.js and push every surface frame onto
// the main thread. Asserting "not before the gesture" is what keeps the two
// off the wire at the same time; asserting "after it" is what keeps the guard
// from passing on an intro that simply stopped loading at all.
test.describe('Intro track', () => {
  test('is not fetched before the first gesture, and is after one', async ({ page }) => {
    const intro = [];
    page.on('request', r => {
      if (r.url().includes('vimathic-intro.mp3')) intro.push(r.url());
    });

    await page.goto('/');
    await page.locator('body > canvas').waitFor();
    // Well past the point where the old code had the fetch in flight: it was
    // issued from module scope, before RenderEngine even existed.
    await page.waitForTimeout(2000);
    expect(intro).toEqual([]);

    // Shift is the gesture: it is a real keydown, and main.js's hotkey switch
    // has no case for it, so nothing else in the app moves in response.
    await page.keyboard.press('Shift');
    await expect.poll(() => intro.length, { timeout: 10_000 }).toBeGreaterThan(0);
  });
});

// ── 9. The formula slot shows the hands of the engine that is drawing ──
//
// Formula Detail and Formula Phase reach CPU formulas only; under a numbered
// GPU shader the vertex program owns the surface and the pair does nothing.
// The four Shader Knobs are the other way round: a numbered shader reads them
// (scale · depth · phase · palette), and so does any custom shader the
// operator applies — over a formula too, since a custom fragment body colours
// every mode. So the two banks share one slot under Wave Intensity and the
// engine decides which is up: the knobs take the pair's place on a numbered
// entry, and stand beside it over a formula while a custom shader is applied.
//
// REVERSED (shader knobs): this test used to check r6's answer — the pair
// dimmed under a shader with a NO EFFECT note, the knobs three clicks deep in
// ADVANCED → SHADER EDITOR. The swap replaced both.
//
// A unit test cannot carry what the operator SEES: tests/controls-wiring.test.js
// drives every road through the real closure, and these drive the real page —
// the boot restore, RESET ALL and the editor included.
test.describe('Formula knobs', () => {
  // #gpu-sel cannot be driven with selectOption: makeDropdown() in index.html
  // hides the native select behind a searchable widget (`sel.style.display =
  // 'none'`), so Playwright waits 90 s for an element that will never be
  // visible. These two lines are the ones the widget itself runs when an
  // option is picked, verbatim — same value, same bubbling change event, same
  // listener at the other end.
  const pick = (page, v) => page.$eval('#gpu-sel', (sel, value) => {
    sel.value = value;
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  }, v);

  const banks = page => ({
    detail:  page.locator('#formula-detail'),
    phase:   page.locator('#formula-phase'),
    k0:      page.locator('#shader-k0'),
    k3:      page.locator('#shader-k3'),
    // The heading div is the block's first child and the only .xp in it that
    // is not a slider row.
    heading: page.locator('#shader-knobs-wrap > div.xp:not(.cg)'),
  });

  for (const skin of ['glass', 'original']) {
    test('the knobs take the pair\'s place on a numbered shader, and give it back on a formula, in ' + skin, async ({ page }) => {
      await openInSkin(page, skin);
      const errors = [];
      page.on('pageerror', e => errors.push(`pageerror: ${e.message}`));
      await page.goto('/');
      await expect(page.locator('body > canvas')).toBeVisible();
      const b = banks(page);

      // Boot is differentialEqs/pendulumNonLinear — a CPU formula, so the pair
      // is up and the knobs are not. This half is also the control: a slot that
      // always showed the knobs would pass the half below.
      await expect(b.detail).toBeVisible();
      await expect(b.phase).toBeVisible();
      await expect(b.k0).toBeHidden();
      await expect(b.heading).toBeHidden();

      await pick(page, '0');                                     // 1. Bass Reactive Waves
      // No revealControl anywhere in this test: the point of the move is that
      // they are reachable with ADVANCED shut.
      await expect(b.k0).toBeVisible();
      await expect(b.k3).toBeVisible();
      if (skin === 'original') {
        await expect(b.heading).toBeVisible();
        await expect(b.heading).toContainText('SHADER KNOBS');
      } else {
        // Glass names each row instead of heading the four.
        await expect(page.locator('#shader-knobs-wrap .cg', { has: b.k0 })).toContainText('Knob 1');
      }
      await expect(b.detail).toBeHidden();
      await expect(b.phase).toBeHidden();
      await expect(page.locator('details.adv-section')).toHaveJSProperty('open', false);

      await pick(page, 'm:differentialEqs:pendulumNonLinear');
      await expect(b.detail).toBeVisible();
      await expect(b.k0).toBeHidden();
      await expect(b.heading).toBeHidden();

      expect(errors, errors.join(' | ')).toEqual([]);
    });
  }

  test('a session saved on a numbered shader boots with the knobs up', async ({ page }) => {
    await openInSkin(page, 'original');   // the heading is its
    // bootPersist runs AFTER bindControls, so the bind-time sync cannot be what
    // gets this right: it is applyState's call. Seeded before any app script,
    // with nothing but the selection, so nothing else can be the reason.
    await page.addInitScript(() => {
      try {
        localStorage.setItem('vimathic_persisted_state', JSON.stringify({ _version: 4, gpuSelVal: '5' }));
      } catch (_) {}
    });
    await page.goto('/');
    await expect(page.locator('body > canvas')).toBeVisible();
    const b = banks(page);

    await expect(page.locator('#gpu-sel')).toHaveValue('5');
    await expect(b.k0).toBeVisible();
    await expect(b.heading).toBeVisible();
    await expect(b.detail).toBeHidden();
  });

  test('RESET ALL from a numbered shader brings the pair back and hides the knobs', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('body > canvas')).toBeVisible();
    const b = banks(page);

    await pick(page, '3');
    await expect(b.k0).toBeVisible();                          // precondition

    await revealControl(page, '#btn-reset-all');
    await page.locator('#btn-reset-all').click();

    await expect(page.locator('#gpu-sel')).toHaveValue('m:differentialEqs:pendulumNonLinear');
    await expect(b.detail).toBeVisible();
    await expect(b.k0).toBeHidden();
  });

  test('over a formula, APPLYing your own shader puts the knobs beside the pair; the editor\'s RESET takes them away', async ({ page }) => {
    await openInSkin(page, 'original');   // the heading is its
    await page.goto('/');
    await expect(page.locator('body > canvas')).toBeVisible();
    const b = banks(page);
    await expect(b.k0).toBeHidden();                           // precondition: a formula, built-in program

    // A fragment body that reads a knob: on a CPU formula it colours the body,
    // so its knob is a live control there.
    await revealControl(page, '#btn-open-editor');
    await page.locator('#btn-open-editor').click();
    await expect(page.locator('#shader-editor-overlay')).toHaveClass(/open/);
    await page.locator('.se-tab[data-tab="frag"]').click();
    await page.locator('#se-code').fill('c = paletteAt(t) * (0.8 + uK1);');
    await page.locator('#se-btn-apply').click();
    await page.locator('#se-close').click();
    await expect(page.locator('#shader-editor-overlay')).not.toHaveClass(/open/);

    await expect(b.k0).toBeVisible();
    await expect(b.heading).toBeVisible();
    await expect(b.detail).toBeVisible();                      // the formula still draws; the pair stays

    await page.locator('#btn-open-editor').click();
    await expect(page.locator('#shader-editor-overlay')).toHaveClass(/open/);
    await page.locator('#se-btn-reset').click();
    await page.locator('#se-close').click();

    await expect(b.k0).toBeHidden();
    await expect(b.detail).toBeVisible();
  });
});
