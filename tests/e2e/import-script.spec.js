// tests/e2e/import-script.spec.js — KEEP CODE keeps it; only APPLY runs it.
// The app opens with a camera script driving, and the keyframes of an imported
// preset used to run under that one the moment they were kept.
import { test, expect } from '@playwright/test';

test('kept keyframes of an imported preset wait for APPLY', async ({ page }) => {
  await page.goto('/');
  await page.waitForTimeout(2500);
  await page.keyboard.press('Escape');
  const press = id => page.evaluate(i => document.getElementById(i).click(), id);
  const code = 'window.__ran = (window.__ran || 0) + 1;';
  await page.setInputFiles('#state-file', { name: 'p.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ _version: 4, colorIdx: 3, camScript: { active: true, code: 'orbit(8, .01, 2)', keyframes: [{ t: 0, code }], params: {} } })) });
  await page.locator('#_vsc_keep').click();
  await page.waitForTimeout(2500);
  expect(await page.evaluate(() => window.__ran || 0)).toBe(0);
  await press('btn-open-cam-editor');
  await press('ce-btn-apply');
  await expect.poll(() => page.evaluate(() => window.__ran || 0)).toBeGreaterThan(5);
});
