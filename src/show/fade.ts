/* Cross-fade engine. A scene is plain data, so a fade is a walk over two scenes that
   produces a third and writes it to the store, one whole section at a time.

   Rules of the walk:
   - numbers glide; '#rrggbb' colours glide in linear light so a red-to-cyan fade does not
     dip through muddy grey the way a fade of the raw sRGB values does;
   - anything that cannot sensibly be "half way" (booleans, names, gobo slots, the list of
     LED messages) jumps to its new value on the first frame of the fade;
   - a level that is going DOWN may run on its own clock (the cue's fade-out time) while
     everything else runs on the fade-in time, the way a theatre desk splits a cue;
   - a value the visitor grabs during the fade is theirs: the fade lets go of it. */
import { SCENE_KEYS, type SceneData, type ShowState } from '../core/state';
import type { Store } from '../core/store';
import { hexToRgb, isHexColor, rgbToHex } from '../core/util';

export type SceneKey = (typeof SCENE_KEYS)[number];

/** Numbers that name a choice rather than measure an amount. */
const SNAP_NUMBERS = new Set(['gobo', 'shader', 'beatDivision', 'messageIndex', 'direction', 'countdownSeconds']);
/** Levels: when one of these falls it follows the fade-out clock. */
const LEVEL_KEYS = new Set(['intensity', 'brightness']);
/** The master switches belong to the blackout and effects-off keys, never to a scene. */
const SWITCHES = ['master.blackout', 'master.fxOff'];

/** Sixty frames of 1/60 s do not add up to exactly one second. Anything this close to the
    end of a fade or a timer counts as the end, so timings do not slip a frame. */
export const EPSILON = 1e-9;

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const ease = (t: number): number => t * t * (3 - 2 * t);

const toLinear = (c: number): number => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toSrgb = (c: number): number => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);

/** Mix two '#rrggbb' colours in linear light. */
export function mixColor(a: string, b: string, t: number): string {
  const x = hexToRgb(a);
  const y = hexToRgb(b);
  const ch = (i: number) => toSrgb(toLinear(x[i]) + (toLinear(y[i]) - toLinear(x[i])) * t);
  return rgbToHex(ch(0), ch(1), ch(2));
}

/** Deep copy of the named sections exactly as they are in the state. */
export function snapshot(state: ShowState, keys: readonly SceneKey[]): SceneData {
  const out: Record<string, unknown> = {};
  for (const key of keys) out[key] = structuredClone(state[key]);
  return out as SceneData;
}

/** The current look as a scene. The mixer is left out unless asked for, so a lighting cue
    cannot move the DJ's faders; the master switches are stored in their resting position. */
export function captureLook(state: ShowState, includeMixer: boolean): SceneData {
  const scene = snapshot(state, SCENE_KEYS.filter((key) => includeMixer || key !== 'mixer'));
  if (scene.master) { scene.master.blackout = false; scene.master.fxOff = false; }
  return scene;
}

export function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((item, i) => sameValue(item, b[i]));
  if (isObject(a) && isObject(b)) {
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every((key) => key in b && sameValue(a[key], b[key]));
  }
  return false;
}

/** Dotted paths of every leaf that differs between two values. */
function diffPaths(a: unknown, b: unknown, path: string, out: string[]): void {
  if (Array.isArray(a) && Array.isArray(b) && a.length === b.length) {
    a.forEach((item, i) => diffPaths(item, b[i], `${path}.${i}`, out));
  } else if (isObject(a) && isObject(b)) {
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) diffPaths(a[key], b[key], `${path}.${key}`, out);
  } else if (a !== b) {
    out.push(path);
  }
}

/** Does any level fall between the two scenes? Only then does the fade-out time matter. */
function anyLevelFalls(a: unknown, b: unknown, key: string): boolean {
  if (Array.isArray(a) && Array.isArray(b)) return b.some((item, i) => anyLevelFalls(a[i], item, key));
  if (isObject(a) && isObject(b)) return Object.keys(b).some((k) => anyLevelFalls(a[k], b[k], k));
  return LEVEL_KEYS.has(key) && typeof a === 'number' && typeof b === 'number' && b < a;
}

interface Mix {
  up: number;      // eased 0..1 position of the fade-in clock
  down: number;    // eased 0..1 position of the fade-out clock
  /** Paths the fade must not write, because the visitor moved them or they are master switches. */
  released: string[];
}

/** True when the path itself, or something that contains it, has been released. */
const isReleased = (m: Mix, path: string): boolean => m.released.some((p) => path === p || path.startsWith(p + '.'));
/** True when something inside the path has been released. */
const hasReleasedChild = (m: Mix, path: string): boolean => m.released.some((p) => p.startsWith(path + '.'));

/** One value of the in-between look. `cur` is what the store holds now, used for released paths. */
function blend(a: unknown, b: unknown, cur: unknown, path: string, key: string, m: Mix): unknown {
  if (cur !== undefined && isReleased(m, path)) return cur;
  if (Array.isArray(b)) {
    // The message list is one choice, not a row of faders. So is any list with nothing to fade from.
    if (key === 'messages' || !Array.isArray(a)) return cur !== undefined && hasReleasedChild(m, path) ? cur : b;
    const from = a;
    const now = Array.isArray(cur) ? cur : [];
    return b.map((item, i) => blend(from[i], item, now[i], `${path}.${i}`, String(i), m));
  }
  if (isObject(b)) {
    const from = isObject(a) ? a : {};
    const now = isObject(cur) ? cur : {};
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(b)) out[k] = blend(from[k], b[k], now[k], `${path}.${k}`, k, m);
    // Fixture overrides are an open map: an override missing from the target is removed,
    // unless the visitor has just set it.
    if (path === 'fixtures' || path.startsWith('fixtures.')) {
      for (const k of Object.keys(now)) {
        const child = `${path}.${k}`;
        if (!(k in out) && (isReleased(m, child) || hasReleasedChild(m, child))) out[k] = now[k];
      }
    }
    return out;
  }
  if (typeof a === 'number' && typeof b === 'number' && !SNAP_NUMBERS.has(key)) {
    const t = LEVEL_KEYS.has(key) && b < a ? m.down : m.up;
    return t >= 1 ? b : a + (b - a) * t;
  }
  if (isHexColor(a) && isHexColor(b)) return m.up >= 1 ? b : m.up <= 0 ? a : mixColor(a, b, m.up);
  return b;
}

/** Runs one cross-fade at a time against the store. */
export class Crossfade {
  private from: SceneData = {};
  private to: SceneData = {};
  private up = 0;
  private down = 0;
  private total = 0;
  private elapsed = 0;
  private running = false;
  private ratio = 0;
  private released: string[] = [...SWITCHES];
  /** What this fade last put in the store, to work out what somebody else changed. */
  private written: SceneData = {};
  private writing = false;
  private readonly unsubscribe: () => void;

  /** `onForeign` is told about every store change that did not come through this object. */
  constructor(private readonly store: Store, onForeign: (path: string) => void) {
    this.unsubscribe = store.subscribe((state, path) => {
      if (this.writing) return;
      if (this.running) this.release(state, path);
      onForeign(path);
    });
  }

  get active(): boolean { return this.running; }
  /** 0..1 through the current fade; stays at 1 once it has finished. */
  get progress(): number { return this.ratio; }

  /** Make store writes that must not count as the visitor's (they neither release a fading
      value nor reach `onForeign`). */
  write(fn: () => void): void {
    const outer = this.writing;
    this.writing = true;
    try { fn(); } finally { this.writing = outer; }
  }

  /** Begin fading the store towards `to`. `up` and `down` are seconds; `down` applies to
      levels that fall.
      Values that snap are written at once; a zero-length fade is complete when this returns. */
  start(to: SceneData, up: number, down = up): void {
    const keys = SCENE_KEYS.filter((key) => to[key] !== undefined);
    this.to = to;
    this.from = snapshot(this.store.state, keys);
    this.up = up;
    this.down = down;
    this.total = Math.max(up, keys.some((key) => anyLevelFalls(this.from[key], to[key], key)) ? down : 0);
    this.elapsed = 0;
    this.released = [...SWITCHES];
    this.written = snapshot(this.store.state, keys);
    this.running = true;
    this.step(0);
  }

  /** Advance by `dt` seconds and write the result. Returns true once the fade has finished. */
  step(dt: number): boolean {
    if (!this.running) return true;
    this.elapsed += dt;
    const clock = (seconds: number) => (this.elapsed >= seconds - EPSILON ? 1 : ease(this.elapsed / seconds));
    const mix: Mix = { up: clock(this.up), down: clock(this.down), released: this.released };
    const state = this.store.state;
    const changed: Record<string, unknown> = {};
    for (const key of SCENE_KEYS) {
      if (this.to[key] === undefined) continue;
      const next = blend(this.from[key], this.to[key], state[key], key, key, mix);
      (this.written as Record<string, unknown>)[key] = next;
      if (!sameValue(next, state[key])) changed[key] = next;
    }
    if (Object.keys(changed).length) this.write(() => this.store.patch(changed as Partial<ShowState>));
    this.ratio = this.total <= 0 ? 1 : Math.min(1, this.elapsed / this.total);
    if (this.elapsed >= this.total - EPSILON) this.running = false;
    return !this.running;
  }

  /** Stop where we are. The look on stage stays as it is. */
  cancel(): void { this.running = false; }

  dispose(): void {
    this.running = false;
    this.unsubscribe();
  }

  /** Somebody else wrote to the store mid-fade: let go of whatever they changed. */
  private release(state: ShowState, path: string): void {
    const paths: string[] = [];
    if (path === '*') {
      for (const key of SCENE_KEYS) {
        if (this.to[key] !== undefined) diffPaths(this.written[key], state[key], key, paths);
      }
    } else {
      paths.push(path);
    }
    for (const p of paths) if (!this.released.includes(p)) this.released.push(p);
  }
}
