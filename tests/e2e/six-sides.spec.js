// tests/e2e/six-sides.spec.js — 6 SIDES in a real browser. A cube seen from the
// front: SURFACE leaves its walls where they are, 6 SIDES moves them outward,
// for a formula worked out in the worker and for a shader mode alike.
import { test, expect } from '@playwright/test';

const LOOK = { _version: 4, shape: 'box', vizMode: 'surface', gridVisible: false, starsOn: false, bandDepth: 0, bloom: 0, amp: 1,
  camScript: { active: false }, camera: { x: 0, y: 0, z: 14, tx: 0, ty: 0, tz: 0, fov: 45, physics: 'cosmos', autoRot: false } };

/** How wide the lit part of the picture is, as a share of its height. */
async function width(page) {
  const png = (await page.screenshot()).toString('base64');
  return page.evaluate(async b64 => {
    const im = await createImageBitmap(await (await fetch('data:image/png;base64,' + b64)).blob());
    const c = new OffscreenCanvas(im.width, im.height).getContext('2d'); c.drawImage(im, 0, 0);
    const d = c.getImageData(0, 0, im.width, im.height).data, n = new Uint32Array(im.width);
    for (let y = 0; y < im.height; y++) for (let x = 0; x < im.width; x++) { const i = (y * im.width + x) * 4; if (d[i] + d[i + 1] + d[i + 2] > 90) n[x]++; }
    const on = [...n.keys()].filter(x => n[x] > 3);
    return (on.at(-1) - on[0]) / im.height;
  }, png);
}

for (const [name, value] of [['a formula', 'm:trigonometry:sinCos'], ['a shader mode', '37']]) {
  test(`6 SIDES moves the walls of a cube under ${name}`, async ({ page }) => {
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
    await page.addInitScript(() => localStorage.setItem('vimathic_about_seen', '1'));
    await page.goto('/');
    await expect(page.locator('body > canvas')).toBeVisible();
    await page.setInputFiles('#state-file', { name: 'l.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ ...LOOK, gpuSelVal: value })) });
    await page.waitForTimeout(3000);
    await page.addStyleTag({ content: 'body > :not(canvas){visibility:hidden!important} body > :not(canvas) *{visibility:hidden!important}' });
    const flat = await width(page);
    await page.evaluate(() => document.getElementById('deform-sides').click());
    await expect.poll(() => width(page)).toBeGreaterThan(flat * 1.04);
    await page.evaluate(() => document.getElementById('deform-surface').click());
    await expect.poll(() => width(page)).toBeLessThan(flat * 1.02);
    expect(errors).toEqual([]);
  });
}

test('KALEIDOSCOPE draws under both engines, and its slider is there only with it', async ({ page }) => {
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  await page.addInitScript(() => localStorage.setItem('vimathic_about_seen', '1'));
  await page.goto('/');
  await expect(page.locator('body > canvas')).toBeVisible();
  const press = id => page.evaluate(i => document.getElementById(i).click(), id);
  const mirrors = page.locator('#mirrors');
  await expect(mirrors).toBeHidden();
  await press('deform-kaleido');
  await expect(mirrors).toBeVisible();
  await mirrors.fill('9');
  await expect(page.locator('#mirv')).toHaveText('9');
  await page.waitForTimeout(2000);
  await page.evaluate(() => { const s = document.getElementById('gpu-sel'); s.value = '12'; s.dispatchEvent(new Event('change', { bubbles: true })); });
  await page.waitForTimeout(2000);
  await page.reload();
  await expect(page.locator('#deform-kaleido')).toHaveClass(/active/);
  await expect(mirrors).toBeVisible();
  await expect(mirrors).toHaveValue('9');
  await press('deform-surface');
  await expect(mirrors).toBeHidden();
  expect(errors).toEqual([]);
});
