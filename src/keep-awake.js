/**
 * VIMATHIC — Mathematical Music Visualizer
 * Copyright (c) 2026 S. Melentyev
 * Licensed under the MIT License — see LICENSE.txt
 * https://github.com/vimathic/vimathic
 */

// keep-awake.js — the screen stays on while there is something to watch.
//
// Nobody touches the screen during a track, and after half a minute a phone
// takes that for leaving: it dims, locks, and a film being made dies with it.
// The browser drops the lock itself whenever the page is hidden, so it is asked
// for again on the way back. Where there is no such API nothing changes.

/**
 * @param {() => boolean} wanted whether music plays or something is being made
 * @returns {() => void} look again now
 */
export function keepAwake(wanted, { nav = navigator, doc = document, every = 2000 } = {}) {
  if (!nav.wakeLock?.request) return () => {};
  let lock = null, asking = false;
  const look = async () => {
    const want = wanted() && doc.visibilityState === 'visible';
    if (!want) { const l = lock; lock = null; l?.release().catch(() => {}); return; }
    if (lock && !lock.released || asking) return;
    asking = true;
    // Refused on a low battery, for one. The next look asks again.
    try { lock = await nav.wakeLock.request('screen'); } catch { lock = null; }
    asking = false;
    if (lock && !wanted()) look();
  };
  doc.addEventListener('visibilitychange', look);
  setInterval(look, every);
  return look;
}
