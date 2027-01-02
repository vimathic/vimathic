// The skins move the panel's own controls about and rename a few by the words in
// index.html. A word or an id changed there must not leave a skin half dressed.
// That going back is exact is checked in a browser: tests/e2e/panel-skin.spec.js.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { PANEL_SKINS, DEFAULT_SKIN } from '../src/ui/panel-skin.js';

const read = p => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const html = read('index.html'), src = read('src/ui/panel-skin.js');
const table = name => new RegExp(`const ${name} = \\{([\\s\\S]*?)\\n\\};`).exec(src)[1];

describe('panel skins', () => {
  test('the list offers each skin, Original first, and shows the one the app opens with', () => {
    const list = /<select id="panel-skin-sel"[\s\S]*?<\/select>/.exec(html)[0];
    assert.deepEqual([...list.matchAll(/value="(\w+)"/g)].map(m => m[1]), PANEL_SKINS);
    assert.deepEqual([...list.matchAll(/value="(\w+)" selected/g)].map(m => m[1]), [DEFAULT_SKIN]);
    assert.equal(DEFAULT_SKIN, 'glass');
  });
  test('every control and heading a skin renames is in the panel', () => {
    const ids = [...table('NAMES').matchAll(/'([\w-]+)':/g)].map(m => m[1]);
    assert.ok(ids.length > 10);
    for (const id of ids) assert.ok(html.includes(`id="${id}"`), id);
    const titles = [...table('TITLES').matchAll(/'([^']+)':/g)].map(m => m[1].replace('&', '&amp;'));
    for (const t of titles) assert.ok(html.includes(`▸ ${t}<`) || html.includes(`<summary>${t}<`), t);
    for (const [, t] of src.matchAll(/(?:group|sec)\('([A-Z ]+)'\)/g)) assert.ok(html.includes(`▸ ${t}<`), t);
  });
  test('the other skins\' rules do not reach Original', () => {
    const css = html.slice(html.indexOf('Panel skins: Golden'), html.indexOf('</style>', html.indexOf('Panel skins: Golden')))
      .replace(/\/\*[\s\S]*?\*\//g, '');
    for (const [, sel] of css.slice(css.indexOf('#')).matchAll(/([^{}]+)\{[^{}]*\}/g))
      for (const one of sel.replace(/@media\([^)]*\)/, '').split(/,(?![^(]*\))/)) if (one.trim())
        assert.match(one, /#controls-panel\.(sk|glass)/, one.trim());
  });
  test('the panel is not seen before it has its skin, and is not lost if the app never starts', () => {
    assert.match(html, /#controls-panel:not\(\[data-skin\]\)\{animation:panel-wait \d+s\}/);
    assert.match(html, /@keyframes panel-wait\{from,to\{visibility:hidden\}\}/);
    assert.match(src, /wear\(saved\(\)\);[\s\S]*dataset\.skin = 'shown';\s*void panel\.offsetWidth;\s*panel\.dataset\.skin = 'on';/);
  });
  test('nothing here stops an app whose storage is blocked, or a browser without :has()', () => {
    assert.doesNotMatch(src, /=\s*globalThis\.localStorage\b/, 'reading it throws, and outside a try that ended the boot');
    assert.doesNotMatch(src + html.slice(html.indexOf('Panel skins: Golden')), /:has\(/);
  });
  test('the skin is the browser\'s own: presets do not carry it', () => {
    assert.doesNotMatch(read('src/ui/presets.js'), /panel[-_]skin/i);
  });
});
