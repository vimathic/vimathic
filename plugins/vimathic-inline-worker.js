// plugins/vimathic-inline-worker.js — the math worker inside the single file.
//
// Vite emits the worker as a file of its own beside index.html, and a page opened
// from disk may not load it: its origin is `null`. So the one deploy this project
// is proudest of, one HTML file on a USB stick, was the one that worked every
// formula out on the main thread. The same chunk is now also carried in the page
// as inert text, and src/math-visualizer.js starts a worker from that text when
// the file cannot be had: from disk, or when it was not uploaded.
//
// 70 KB. The file stays in dist/ and is still what a served page uses.
//
// The second screen travels the same way, for the same reason: two files on a disk
// are strangers to each other, so second-screen.html opened from there could not
// reach the picture and stayed black.

import fs from 'fs';
import path from 'path';

/** The id src/math-visualizer.js looks for. */
export const WORKER_SOURCE_ID = 'math-worker-source';

/** The id src/outputs.js looks for. */
export const SCREEN_SOURCE_ID = 'second-screen-source';

const before = (html, tag) => { const at = html.lastIndexOf('</body>'); return `${html.slice(0, at)}${tag}\n${html.slice(at)}`; };

/** A page inside a page: its own closing tags are written <\/ and read back. */
export function inlineScreen(html, page) {
  if (html.includes(`id="${SCREEN_SOURCE_ID}"`)) return html;
  const text = page.replace(/<!--[\s\S]*?-->/g, '').replaceAll('</', '<\\/');
  return before(html, `<script type="text/plain" id="${SCREEN_SOURCE_ID}">${text}</script>`);
}

export function inlineWorker(html, source) {
  if (html.includes(`id="${WORKER_SOURCE_ID}"`)) return html;
  // Either would end or derail the element the text sits in. Neither occurs in
  // the chunk; if one ever does, a build that stops beats a page that breaks.
  if (/<\/script|<!--/i.test(source)) throw new Error('[vimathic-inline-worker] the worker contains "</script" or "<!--"');
  if (!html.includes('</body>')) throw new Error('[vimathic-inline-worker] no </body> in index.html');
  return before(html, `<script type="text/plain" id="${WORKER_SOURCE_ID}">${source}</script>`);
}

export function vimathicInlineWorker({ outDir } = {}) {
  return {
    name: 'vimathic-inline-worker',
    apply: 'build',
    closeBundle() {
      const dist = outDir ?? path.resolve(process.cwd(), 'dist'), index = path.join(dist, 'index.html');
      if (!fs.existsSync(index)) return;
      const html = fs.readFileSync(index, 'utf8');
      // The chunk this page names, not any other left in the folder.
      const file = fs.readdirSync(dist).find(f => /^math-worker-[\w-]+\.js$/.test(f) && html.includes(f));
      if (!file) throw new Error('[vimathic-inline-worker] index.html names no math-worker chunk in dist/');
      const source = fs.readFileSync(path.join(dist, file), 'utf8');
      const screen = path.resolve(process.cwd(), 'second-screen.html');
      let out = inlineWorker(html, source);
      if (fs.existsSync(screen)) out = inlineScreen(out, fs.readFileSync(screen, 'utf8'));
      fs.writeFileSync(index, out, 'utf8');
      console.log(`[vimathic-inline-worker] ${file} (${Math.round(source.length / 1024)} KB) → index.html`);
    },
  };
}
