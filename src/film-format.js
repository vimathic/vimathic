/**
 * VIMATHIC — Mathematical Music Visualizer
 * Copyright (c) 2026 S. Melentyev
 * Licensed under the MIT License — see LICENSE.txt
 * https://github.com/vimathic/vimathic
 */

// film-format.js — the sizes a film comes in, and what this browser can write.

export const FILM_SIZES = Object.freeze({
  '1080p':    { w: 1920, h: 1080, mbps: 12 },
  '720p':     { w: 1280, h: 720,  mbps: 7 },
  'vertical': { w: 1080, h: 1920, mbps: 12 },
  'square':   { w: 1080, h: 1080, mbps: 9 },
});
export const AUDIO_RATE = 48000, AUDIO_BPS = 192000;

/** Megabytes, for the panel: the encoder aims at the rate and may land below. */
export function filmSizeMb(size, fps, seconds, music) {
  const mbps = FILM_SIZES[size].mbps * (fps > 30 ? 1.5 : 1);
  return (mbps * 1e6 + (music ? AUDIO_BPS : 0)) * seconds / 8 / 1e6;
}

/** What this browser can write. MP4 first: it opens everywhere. */
export async function pickCodecs({ w, h, fps, bitrate, music }, win = globalThis) {
  if (!win.VideoEncoder) return null;
  const can = async (Enc, cfg) => { try { return !!(await Enc?.isConfigSupported(cfg))?.supported; } catch { return false; } };
  const sound = c => ({ codec: c, sampleRate: AUDIO_RATE, numberOfChannels: 2, bitrate: AUDIO_BPS });
  const aac = music && await can(win.AudioEncoder, sound('mp4a.40.2'));
  const opus = music && await can(win.AudioEncoder, sound('opus'));
  const list = [
    ['mp4', 'avc', 'avc1.64002a'], ['mp4', 'avc', 'avc1.4d002a'], ['mp4', 'avc', 'avc1.42002a'],
    ['webm', 'V_VP9', 'vp09.00.41.08'], ['webm', 'V_VP8', 'vp8'],
  ];
  for (const [box, name, codec] of list) {
    const video = { codec, width: w, height: h, framerate: fps, bitrate, latencyMode: 'quality' };
    if (name === 'avc') video.avc = { format: 'avc' };
    if (!await can(win.VideoEncoder, video)) continue;
    // Opus inside MP4 is legal and many players stay silent on it. Better a
    // WebM with sound than an MP4 that seems to have none.
    if (music && box === 'mp4' && !aac && opus) continue;
    const audio = !music ? null : box === 'mp4' ? (aac ? sound('mp4a.40.2') : null) : (opus ? sound('opus') : null);
    return { box, name, video, audio };
  }
  return null;
}

/** "1:17", "77" or "1:02:03" → seconds; NaN for anything else. */
export function parseTime(s) {
  const parts = String(s).trim().split(':');
  if (!parts.length || parts.length > 3 || parts.some(p => !/^\d+(\.\d+)?$/.test(p))) return NaN;
  return parts.reduce((t, p) => t * 60 + +p, 0);
}
