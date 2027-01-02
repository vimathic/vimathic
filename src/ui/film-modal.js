/**
 * VIMATHIC — Mathematical Music Visualizer
 * Copyright (c) 2026 S. Melentyev
 * Licensed under the MIT License — see LICENSE.txt
 * https://github.com/vimathic/vimathic
 */

// film-modal.js — the 🎬 FILM dialog: what to film, how long, and the progress.

import { FilmError } from '../film.js';
import { filmSizeMb, parseTime, pickCodecs, FILM_SIZES } from '../film-format.js';
import { downloadBlob } from '../recorder.js';
import { fmt } from '../utils.js';

const $ = id => document.getElementById(id);

export function bindFilmModal(ui, film, { release }) {
  ui.film = film;
  const overlay = $('film-overlay');
  let track = null, steps = 0;

  const say = (text, kind = '') => { $('film-msg').textContent = text; $('film-msg').className = kind; };

  /** What the form asks for, in seconds of the track. */
  const plan = () => {
    const clip = $('film-what').value === 'clip';
    const start = parseTime($('film-start').value);
    const left = track ? track.duration - start : 0;
    const len = $('film-length').value;
    let seconds = len === 'track' ? left : +len;
    if (len === 'steps') {
      seconds = ui._clip.lengthMs() / 1000;
    }
    return { clip, once: len === 'steps', start, seconds: Math.min(seconds, left), size: $('film-size').value,
      fps: +$('film-fps').value, music: $('film-music').checked };
  };

  const paint = () => {
    const clip = $('film-what').value === 'clip';
    const once = $('film-length').querySelector('[value=steps]');
    once.disabled = !clip;
    if (!clip && $('film-length').value === 'steps') $('film-length').value = '60';
    $('film-rights').hidden = !$('film-music').checked;
    // The bundled track has terms of its own — see NOTICE.md.
    $('film-rights').textContent = ui.audio.curFile?.name === 'Stilicium.mp3'
      ? 'Stilicium, the built-in track, is © S. Melentyev. Sharing a film with it needs the author\'s written permission.'
      : 'With the music in it, the film is also a copy of the track. Share it only if you have the right to that track.';
    const p = plan();
    const bad = !track || !Number.isFinite(p.start) || !(p.seconds > 0.5);
    $('film-go').disabled = bad;
    if (!track) return;
    $('film-note').textContent = !Number.isFinite(p.start) ? 'Write the start as minutes and seconds, like 1:17.'
      : bad ? `The track is ${fmt(track.duration)} long. Choose an earlier start.`
      : `From ${fmt(p.start)} to ${fmt(p.start + p.seconds)}, up to ${Math.max(1, Math.round(filmSizeMb(p.size, p.fps, p.seconds, p.music)))} MB. `
        + 'The picture is made frame by frame, so it stays smooth on any computer; a slower one takes longer.';
  };

  const open = async () => {
    overlay.classList.add('open');
    $('film-form').hidden = false; $('film-work').hidden = true;
    say(''); track = null;
    steps = ui.prepareClip?.() ?? 0;
    const clipOpt = $('film-what').querySelector('[value=clip]');
    clipOpt.disabled = !steps;
    clipOpt.textContent = steps ? `Clip Player steps (${steps})` : 'Clip Player steps (save presets first)';
    if (!steps) $('film-what').value = 'look';
    paint();
    $('film-note').textContent = 'Reading the track…';
    try {
      track = await film.track();
      if (overlay.classList.contains('open')) paint(); else { film.forget(); track = null; }
    }
    catch (e) { $('film-note').textContent = ''; say(e.message, 'err'); }
  };

  const close = () => { if (!film.running) overlay.classList.remove('open'); };
  // Closed by ✕, by Escape or by a click beside it: the track is let go.
  new MutationObserver(() => { if (!overlay.classList.contains('open')) { film.forget(); track = null; } })
    .observe(overlay, { attributes: true, attributeFilter: ['class'] });

  const make = async () => {
    const why = release();
    if (why) { say(why, 'err'); return; }
    const p = plan();
    $('film-go').disabled = true;   // a second press while the codecs are asked
    if (p.music) {
      const { w, h, mbps } = FILM_SIZES[p.size];
      const c = await pickCodecs({ w, h, fps: p.fps, bitrate: mbps * 1e6, music: true });
      if (c && !c.audio) { say('This browser cannot put sound into a video. Use Chrome or Edge, or film without the music.', 'err'); paint(); return; }
    }
    const view = $('film-preview'), g = view.getContext('2d'), { w, h } = FILM_SIZES[p.size];
    view.width = Math.round(w / 3); view.height = Math.round(h / 3);
    $('film-form').hidden = true; $('film-work').hidden = false;
    $('film-bar').firstElementChild.style.width = '0%';
    $('film-eta').textContent = 'Getting ready…';
    say('Keep this tab open until the film is done.');
    let t0 = 0;
    try {
      const got = await film.make({ ...p, onFrame(done, total, canvas) {
        g.drawImage(canvas, 0, 0, view.width, view.height);
        $('film-bar').firstElementChild.style.width = `${100 * done / total}%`;
        // new Date() is the one clock the film does not hold.
        const now = +new Date();
        if (!t0) { t0 = now - 1; return; }
        const left = (now - t0) / done * (total - done) / 1000;
        $('film-eta').textContent = done >= total ? 'Writing the file…'
          : `${fmt(done / p.fps)} of ${fmt(total / p.fps)} · about ${left < 60 ? `${Math.ceil(left / 5) * 5} s` : `${Math.ceil(left / 60)} min`} left`;
      } });
      $('film-form').hidden = false; $('film-work').hidden = true;
      paint();
      if (!got) { say('Cancelled.'); return; }
      downloadBlob(got.blob, `vimathic-film-${Date.now()}.${got.ext}`);
      say(`✓ ${fmt(got.seconds)} of film, ${(got.blob.size / 1e6).toFixed(0)} MB, ${got.ext.toUpperCase()}${got.music ? ' with music' : ', no sound'}.`, 'ok');
    } catch (e) {
      $('film-form').hidden = false; $('film-work').hidden = true;
      paint();
      if (!(e instanceof FilmError)) console.error('[film]', e);
      say(e instanceof FilmError ? e.message : 'The film stopped on an error. The console has the details.', 'err');
    }
  };

  $('btn-film').addEventListener('click', open);
  $('film-close').addEventListener('click', close);
  overlay.addEventListener('click', e => { if (e.target === overlay) close(); });
  $('film-go').addEventListener('click', make);
  $('film-cancel').addEventListener('click', () => film.cancel());
  for (const id of ['film-what', 'film-size', 'film-fps', 'film-length', 'film-music']) $(id).addEventListener('change', paint);
  $('film-start').addEventListener('input', paint);
  window.addEventListener('beforeunload', e => { if (film.running) e.preventDefault(); });
}
