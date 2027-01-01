/**
 * VIMATHIC — Mathematical Music Visualizer
 * Copyright (c) 2026 S. Melentyev
 * Licensed under the MIT License — see LICENSE.txt
 * https://github.com/vimathic/vimathic
 */

// film.js — FILM: a video made frame by frame instead of recorded live.
//
// The recorders in recorder.js film the screen: what the machine could not draw
// in time is missing. Here time waits. For each frame the clock goes on by one
// frame, the track by the same amount, the app draws as it always does, and the
// picture goes to the browser's own encoder (WebCodecs). A slow machine takes
// longer and gives the same film.

import * as Mp4 from 'mp4-muxer';
import * as Webm from 'webm-muxer';
import { FilmClock } from './film-clock.js';
import { FilmContext, FilmFeed } from './film-audio.js';
import { AUDIO_RATE, FILM_SIZES, pickCodecs } from './film-format.js';
import { makeScratchCanvas, drawWatermark } from './recorder.js';

/** The track is played into the analysers this long before the first frame. */
const PREROLL = 2;
const FADE_OUT = 1;

export class FilmError extends Error {}

/** The stretch of the track under the film, at the encoder's rate, faded out. */
async function cutMusic(buffer, start, seconds) {
  const ctx = new OfflineAudioContext(2, Math.ceil(seconds * AUDIO_RATE), AUDIO_RATE);
  const src = ctx.createBufferSource(), gain = ctx.createGain();
  src.buffer = buffer;
  src.connect(gain); gain.connect(ctx.destination);
  if (start > 0) { gain.gain.setValueAtTime(0, 0); gain.gain.linearRampToValueAtTime(1, 0.05); }
  const fade = Math.min(FADE_OUT, seconds / 4);
  gain.gain.setValueAtTime(1, seconds - fade);
  gain.gain.linearRampToValueAtTime(0, seconds);
  src.start(0, start, seconds);
  return ctx.startRendering();
}

export class FilmMaker {
  /** @param {{audio, render, mathViz, ui, clip, sound}} app */
  constructor(app) {
    this.app = app;
    this.running = false;
    this._cancel = false;
  }

  cancel() { this._cancel = true; }

  /** Let the decoded track go: five minutes of it are a hundred megabytes. */
  forget() { if (!this.running) this._track = this._trackOf = null; }

  /** The track in the playlist, decoded. Throws FilmError in words for the panel. */
  async track() {
    const a = this.app.audio;
    if (!a.curFile) throw new FilmError('Load a track first: a film needs music to follow.');
    if (this._trackOf === a.curFile) return this._track;
    let buf;
    if (a.audioBuffer && a.isPlaying && !a.liveMode) buf = a.audioBuffer;
    else {
      try { buf = await new OfflineAudioContext(2, 1, 44100).decodeAudioData(await a.curFile.arrayBuffer()); }
      catch { throw new FilmError('This track could not be decoded.'); }
    }
    this._trackOf = a.curFile;
    return (this._track = buf);
  }

  /**
   * @param {object} o
   * @param {string}  o.size      key of FILM_SIZES
   * @param {number}  o.fps
   * @param {number}  o.start     where in the track, seconds
   * @param {number}  o.seconds
   * @param {boolean} o.music     put the track into the file
   * @param {boolean} o.clip      run the Clip Player; otherwise film the look on screen
   * @param {(done:number, total:number, canvas:HTMLCanvasElement)=>void} [o.onFrame]
   * @returns {Promise<?{blob:Blob, ext:string, music:boolean, seconds:number}>} null if cancelled
   */
  async make(o) {
    if (this.running) throw new FilmError('A film is already being made.');
    this.running = true;
    this._cancel = false;
    const { audio, render, ui, clip } = this.app;
    const clock = new FilmClock(), undo = [];   // undone last to first
    let out = null;
    try {
      const buffer = await this.track();
      const { w, h, mbps } = FILM_SIZES[o.size];
      const left = buffer.duration - o.start;
      let seconds = Math.min(o.seconds, left);
      if (!(seconds > 0.5)) throw new FilmError('The track ends before this film would start.');
      const bitrate = mbps * 1e6 * (o.fps > 30 ? 1.5 : 1);
      const codecs = await pickCodecs({ w, h, fps: o.fps, bitrate, music: o.music });
      if (!codecs) throw new FilmError('This browser cannot encode video. Try Chrome or Edge.');
      out = this._openFile(codecs, { w, h, fps: o.fps });

      // ── Take the app off its own clock, sound and window ──
      if (audio.liveMode) audio.stopLiveCapture();
      audio.stopAudio();
      const look = ui.captureState();
      clip.stop();
      // First in, so last out: put back by the live clock, at the live size.
      undo.push(() => ui.applyState(look));
      clock.install();
      undo.push(() => clock.restore());
      // One turn of the real clock: the render loop's own pending frame comes
      // in, and asks the film's clock for the next.
      await clock.realDelay(60);
      await this._swapAudio(buffer, o.fps, undo);
      this._resize(w, h, undo);

      const feed = new FilmFeed(buffer, audio.audioCtx, audio.analyser, o.start - PREROLL);
      audio.trackStart = 0;
      audio.trackOfs = o.start - PREROLL;
      const step = 1000 / o.fps;
      // The detectors need a past. Bars need more of it: a tempo to count in.
      if (o.clip && clip.barsMode) {
        this._findTempo(buffer, o.start, clock);
        // Planned by the tempo known before the music was heard.
        if (o.once) seconds = Math.min(clip.lengthMs() / 1000, left);
      }
      const lead = o.clip ? clip._morphMs() / 1000 : 0;
      const skip = render.isMobile ? 2 : 1;
      const comp = makeScratchCanvas(w, h), g = comp.getContext('2d', { alpha: false });
      const total = Math.round(seconds * o.fps), before = Math.round(PREROLL * o.fps);
      const clipAt = -Math.round(lead * o.fps);

      for (let i = -before; i < total; i++) {
        if (this._cancel) return null;
        // The first step starts one morph early, so the film opens on it.
        if (o.clip && i === clipAt) clip.play(0, performance.now() + lead * 1000);
        clock.advance(step);
        feed.to(o.start + (i + 1) / o.fps);
        for (let k = 0; k < skip; k++) clock.frame();
        await this._worker(clock);
        if (i >= 0) {
          // Same task as the draw: the WebGL buffer is gone after it.
          g.drawImage(render.renderer.domElement, 0, 0, w, h);
          drawWatermark(g, w, h);
          out.frame(comp, i);
          if (i % 8 === 0 || i === total - 1) o.onFrame?.(i + 1, total, comp);
          await out.room(clock);
        } else if (i % 8 === 0) await clock.realDelay(0);
        if (out.error) throw out.error;
      }
      if (codecs.audio) await out.sound(await cutMusic(buffer, o.start, seconds), clock);
      const blob = await out.close();
      return { blob, ext: codecs.box, music: !!codecs.audio, seconds };
    } finally {
      try { clip.stop(); } catch (_) {}
      out?.drop();
      for (const f of undo.reverse()) { try { f(); } catch (e) { console.error('[film] restore', e); } }
      this.running = false;
    }
  }

  /** Muxer and encoders behind four calls. */
  _openFile(c, { w, h, fps }) {
    const M = c.box === 'mp4' ? Mp4 : Webm;
    const target = new M.ArrayBufferTarget();
    const muxer = new M.Muxer({
      target,
      video: { codec: c.name, width: w, height: h, frameRate: fps },
      ...(c.audio ? { audio: { codec: c.box === 'mp4' ? 'aac' : 'A_OPUS', numberOfChannels: 2, sampleRate: AUDIO_RATE } } : {}),
      ...(c.box === 'mp4' ? { fastStart: 'in-memory' } : {}),
    });
    const out = { error: null };
    const fail = e => { out.error ??= new FilmError(`The encoder stopped: ${e.message || e.name}`); };
    const video = new VideoEncoder({ output: (chunk, meta) => muxer.addVideoChunk(chunk, meta), error: fail });
    video.configure(c.video);
    out.frame = (canvas, i) => {
      const f = new VideoFrame(canvas, { timestamp: Math.round(i * 1e6 / fps), duration: Math.round(1e6 / fps) });
      video.encode(f, { keyFrame: i % (fps * 2) === 0 });
      f.close();
    };
    // Lets the page breathe, and waits while the encoder is behind: each frame
    // in its queue is eight megabytes.
    out.room = async clock => {
      await clock.realDelay(0);
      while (video.encodeQueueSize > 6 && !out.error) await clock.realDelay(4);
    };
    out.sound = async (buf, clock) => {
      const enc = new AudioEncoder({ output: (chunk, meta) => muxer.addAudioChunk(chunk, meta), error: fail });
      enc.configure(c.audio);
      const n = 4800, L = buf.getChannelData(0), R = buf.getChannelData(1);
      for (let p = 0; p < L.length && !out.error; p += n) {
        const k = Math.min(n, L.length - p), data = new Float32Array(k * 2);
        data.set(L.subarray(p, p + k)); data.set(R.subarray(p, p + k), k);
        const d = new AudioData({ format: 'f32-planar', sampleRate: AUDIO_RATE, numberOfFrames: k, numberOfChannels: 2,
          timestamp: Math.round(p * 1e6 / AUDIO_RATE), data });
        enc.encode(d); d.close();
        while (enc.encodeQueueSize > 50 && !out.error) await clock.realDelay(4);
      }
      await enc.flush(); enc.close();
    };
    out.close = async () => {
      await video.flush(); video.close();
      if (out.error) throw out.error;
      muxer.finalize();
      return new Blob([target.buffer], { type: `video/${c.box}` });
    };
    out.drop = () => { try { if (video.state !== 'closed') video.close(); } catch (_) {} };
    return out;
  }

  /** The engine builds its own graph, out of the film's nodes. */
  async _swapAudio(buffer, fps, undo) {
    const { audio, sound } = this.app;
    const was = { ...audio };
    undo.push(() => {
      const keep = { ...audio };
      Object.assign(audio, was);
      // Settings belong to the look, which is put back on its own.
      for (const k of ['amp', 'waveInt', 'bassSens', 'trebleSens', 'colorIdx', 'bandDepth', 'bandCharacter']) {
        if (k in keep) audio[k] = keep[k];
      }
      sound?._dropTaps();
      audio.cb.onSeek(0, '0:00');
    });
    const Real = globalThis.AudioContext;
    globalThis.AudioContext = class { constructor() { return new FilmContext(buffer.sampleRate, fps); } };
    try { audio.audioCtx = null; await audio.ensureCtx(); } finally { globalThis.AudioContext = Real; }
    if (!audio.analyser) throw new FilmError('The sound could not be prepared.');
    audio.audioBuffer = buffer;
    audio.isPlaying = true;
  }

  _resize(w, h, undo) {
    const r = this.app.render, onResize = r.onResize;
    r.onResize = () => {};   // the window may change; the film's frame may not
    undo.push(() => { r.onResize = onResize; r.onResize(); });
    r.camera.aspect = w / h;
    r.camera.updateProjectionMatrix();
    r.renderer.setPixelRatio(1);
    r.renderer.setSize(w, h, false);
    r.composer.setPixelRatio(1);
    r.composer.setSize(w, h);
  }

  /** Listen to fifteen seconds without drawing, so BARS has a tempo. */
  _findTempo(buffer, start, clock) {
    const { audio } = this.app;
    const from = Math.max(0, Math.min(start, buffer.duration - 15));
    const feed = new FilmFeed(buffer, { currentTime: 0 }, audio.analyser, from);
    const { trackStart, trackOfs } = audio;
    for (let t = 1 / 60; t < 15; t += 1 / 60) {
      clock._t += 1000 / 60;      // the detector's clock only: no timer may fire
      feed.to(from + t);
      audio.update(0);
    }
    Object.assign(audio, { trackStart, trackOfs });
  }

  /** CPU formulas and the Chladni plate are computed in workers, in real time. Wait for this frame's. */
  async _worker(clock) {
    const m = this.app.mathViz, sound = this.app.sound, t = clock.realNow();
    const busy = () => (m?.active && m._workerBusy) || (sound?.active && sound.settings.view === 'plate' && sound.plate?.plate.busy);
    while (busy() && clock.realNow() - t < 3000) await clock.realDelay(0);
  }
}
