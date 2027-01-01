// tests/e2e/panel-skin.spec.js
//
// The skins in a real browser: the controls are moved, not copied, so going back
// has to put every node, label and inline style where index.html had it.
import { test, expect } from '@playwright/test';

/** The panel's markup without what the running app keeps rewriting. */
const markup = page => page.evaluate(() => {
  const c = document.getElementById('controls-panel').cloneNode(true);
  c.querySelectorAll('#fps, #gpu-mem, #seek-cur, .seek-fill, #clip-status').forEach(e => e.remove());
  c.querySelectorAll('[style]').forEach(e =>
    e.setAttribute('style', [...e.style].map(k => `${k}:${e.style.getPropertyValue(k)}`).sort().join(';')));
  c.querySelectorAll('[class=""]').forEach(e => e.removeAttribute('class'));
  return c.innerHTML.replace(/<!--[\s\S]*?-->/g, '').replace(/\s+/g, ' ');
});
const wear = (page, skin) => page.evaluate(s => {
  const e = document.getElementById('panel-skin-sel'); e.value = s; e.dispatchEvent(new Event('change', { bubbles: true }));
}, skin);

test('Original comes back exactly, and the choice survives a reload', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('vimathic_about_seen', '1'));
  await page.goto('/');
  const panel = page.locator('#controls-panel');
  await expect(page.locator('#color-sel').locator('xpath=..')).toHaveClass(/srch-wrap/);
  await page.waitForTimeout(1500);
  const before = await markup(page);
  for (const skin of ['golden', 'glass']) {
    await wear(page, skin);
    await expect(panel).toHaveClass(new RegExp(skin));
    for (const id of ['play-btn', 'night-btn', 'btn-toggle-grid', 'gpu-sel', 'bloom', 'btn-reset-all'])
      expect(await page.locator(`#${id}`).count(), id).toBe(1);
  }
  await wear(page, 'original');
  expect(await markup(page)).toBe(before);
  await wear(page, 'glass');
  await page.reload();
  await expect(panel).toHaveClass(/glass/);
});

test('the app starts with site data blocked', async ({ page }) => {
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  // What Chrome does with "block all cookies": the mention itself throws.
  await page.addInitScript(() => Object.defineProperty(window, 'localStorage', {
    get() { throw new DOMException('denied', 'SecurityError'); } }));
  await page.goto('/');
  await expect(page.locator('#color-sel').locator('xpath=..')).toHaveClass(/srch-wrap/);
  await page.waitForTimeout(1500);
  await wear(page, 'golden');
  await expect(page.locator('#controls-panel')).toHaveClass(/golden/);
  expect(errors).toEqual([]);
});
