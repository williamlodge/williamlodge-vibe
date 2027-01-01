/* The homepage mini console links here with the visitor's look in the URL hash:
   #tint=violet&bright=1.3&speed=2.2&reflect=1&haze=0.7
   Read it once, apply it, and clear the hash. Every value is range-checked. */
import type { Store } from './store';
import { clamp } from './util';

// A Map, so a name like "constructor" in the URL finds nothing.
const TINTS = new Map([['lime', '#d8ff65'], ['cyan', '#78e7ff'], ['violet', '#a88cff'], ['amber', '#ffb23e'], ['white', '#f8f5ee']]);

export function applyHandoff(store: Store): boolean {
  if (!location.hash.includes('=')) return false;
  const q = new URLSearchParams(location.hash.slice(1));
  const num = (name: string, lo: number, hi: number): number | null => {
    const raw = q.get(name);
    const v = raw === null ? NaN : Number(raw);
    return Number.isFinite(v) ? clamp(v, lo, hi) : null;
  };
  let used = false;
  const tint = TINTS.get(q.get('tint') ?? '');
  if (tint) {
    used = true;
    for (const id of ['spots', 'washes', 'beams', 'pars', 'uplights'] as const) store.set(`groups.${id}.color`, tint);
    for (let i = 1; i < 4; i += 1) store.set(`pinspots.${i}.color`, tint);
  }
  const bright = num('bright', 0.2, 1.6);
  if (bright !== null) { used = true; store.set('master.intensity', clamp(bright / 1.6 + 0.2)); }
  const speed = num('speed', 0, 3);
  if (speed !== null) { used = true; store.set('ball.speed', speed / 3); }
  const reflect = num('reflect', 0, 2);
  if (reflect !== null) { used = true; store.set('ball.density', reflect / 2); }
  const haze = num('haze', 0, 1);
  if (haze !== null) { used = true; store.set('atmos.haze', haze); }
  if (used) history.replaceState(null, '', location.pathname + location.search);
  return used;
}
