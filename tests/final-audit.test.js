// tests/final-audit.test.js — what the last audit found, held in place.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const walk = d => fs.readdirSync(path.join(root, d), { withFileTypes: true })
  .flatMap(e => (e.isDirectory() ? walk(`${d}/${e.name}`) : [`${d}/${e.name}`]));

test('no source holds a raw control byte: grep takes the file for a binary one', () => {
  // src/ui/presets.js did, two of them, and searches of the sources skipped it in silence.
  for (const f of [...walk('src'), ...walk('plugins'), ...walk('tests'), ...walk('documents'), 'index.html', 'second-screen.html', 'README.md']) {
    if (!/\.(js|mjs|md|html|css|json)$/.test(f)) continue;
    const at = fs.readFileSync(path.join(root, f)).findIndex(c => c < 32 && c !== 9 && c !== 10 && c !== 13);
    assert.equal(at, -1, `${f}, byte ${at}`);
  }
});

test('README names every module of src/', () => {
  const md = fs.readFileSync(path.join(root, 'README.md'), 'utf8');
  for (const f of walk('src').filter(f => f.endsWith('.js'))) assert.ok(md.includes(path.basename(f)), f);
  for (const f of fs.readdirSync(path.join(root, 'plugins'))) assert.ok(md.includes(f), f);
  for (const f of fs.readdirSync(path.join(root, 'documents')).filter(f => f.endsWith('.md'))) assert.ok(md.includes(f), f);
});

test('SECURITY.md counts the runtime dependencies there are', () => {
  const deps = Object.keys(JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).dependencies);
  const md = fs.readFileSync(path.join(root, 'SECURITY.md'), 'utf8');
  assert.match(md, new RegExp(`has ${['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight'][deps.length]} runtime dependencies`));
  for (const d of deps) assert.ok(md.toLowerCase().includes(d === 'three' ? 'three.js' : d), d);
});

test('a keyframe is compiled once, not sixty times a second', async () => {
  const src = fs.readFileSync(path.join(root, 'src/camera.js'), 'utf8');
  const body = src.slice(src.indexOf('  runScript('), src.indexOf('this.cpFn(ctx);'));
  assert.match(body, /if \(kfCode !== this\._kfSource\)[\s\S]*new Function/);
});
