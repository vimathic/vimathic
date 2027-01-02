// tests/e2e/plate.spec.js — the Chladni plate in a real browser: its shaders
// compile, and its physics runs beside the picture.
import { test, expect } from '@playwright/test';

test('the plate draws without a complaint and thinks in a worker of its own', async ({ page }) => {
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  await page.goto('/');
  await page.waitForTimeout(2500);
  await page.keyboard.press('Escape');
  const before = page.workers().length, press = id => page.evaluate(i => document.getElementById(i).click(), id);
  await press('engine-sound');
  await page.waitForTimeout(1000);
  await press('snd-plate-view');
  await expect.poll(() => page.workers().length).toBe(before + 1);
  await press('snd-touch');
  await page.waitForTimeout(3000);
  expect(errors).toEqual([]);
});
