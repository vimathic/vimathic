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

import fs from 'fs';
import path from 'path';

/** The id src/math-visualizer.js looks for. */
export const WORKER_SOURCE_ID = 'math-worker-source';

export function inlineWorker(html, source) {
  if (html.includes(`id="${WORKER_SOURCE_ID}"`)) return html;
  // Either would end or derail the element the text sits in. Neither occurs in
  // the chunk; if one ever does, a build that stops beats a page that breaks.
  if (/<\/script|<!--/i.test(source)) throw new Error('[vimathic-inline-worker] the worker contains "</script" or "<!--"');
  const at = html.lastIndexOf('</body>');
  if (at < 0) throw new Error('[vimathic-inline-worker] no </body> in index.html');
  return `${html.slice(0, at)}<script type="text/plain" id="${WORKER_SOURCE_ID}">${source}</script>\n${html.slice(at)}`;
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
      fs.writeFileSync(index, inlineWorker(html, source), 'utf8');
      console.log(`[vimathic-inline-worker] ${file} (${Math.round(source.length / 1024)} KB) → index.html`);
    },
  };
}
