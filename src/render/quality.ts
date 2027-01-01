/* Adaptive quality. 'auto' watches the measured frame time and trades resolution first,
   then whole detail levels (planar reflection, reflection count, venue detail). */
import type { ShowState } from '../core/state';

export type QualityLevel = 'low' | 'medium' | 'high';

export interface QualitySettings {
  /** Upper limit for the renderer pixel ratio at this level. */
  maxPixelRatio: number;
  /** Resolution of the floor's planar reflection relative to the canvas; 0 = no reflection pass. */
  reflection: number;
  /** Share of the requested ball reflections that are drawn. */
  spots: number;
  /** Cables, ducts, rails and other small venue dressing. */
  detail: boolean;
}

export const QUALITY: Record<QualityLevel, QualitySettings> = {
  low: { maxPixelRatio: 1, reflection: 0, spots: 0.3, detail: false },
  medium: { maxPixelRatio: 1.5, reflection: 0.33, spots: 0.6, detail: true },
  high: { maxPixelRatio: 2, reflection: 0.5, spots: 1, detail: true },
};

const ORDER: QualityLevel[] = ['low', 'medium', 'high'];
const SLOW_MS = 21;        // slower than about 48 fps: spend less
const FAST_MS = 17.5;      // holding 60 fps: there may be headroom
const MIN_SCALE = 0.6;
const SCALE_STEP = 0.1;
const WARMUP_S = 2;        // shader compilation makes the first frames meaningless
const STALL_MS = 250;      // a hidden tab or a debugger pause is not a slow frame

export class QualityController {
  level: QualityLevel = 'medium';
  /** Dynamic resolution scale applied on top of the level's pixel ratio. */
  scale = 1;

  private avgMs = 16.7;
  private stalls = 0;
  private age = 0;
  private sinceCheck = 0;
  private fastChecks = 0;
  private sinceRaise = Infinity;
  private backoff = 4;       // seconds of good frames needed before trying a higher setting

  /** Feed one measured frame interval. Returns true when level or scale changed. */
  step(frameMs: number, quality: ShowState['quality']): boolean {
    const forced: QualityLevel | null = quality.lowPower ? 'low' : quality.level === 'auto' ? null : quality.level;
    if (forced) {
      const changed = this.level !== forced || this.scale !== 1;
      this.level = forced;
      this.scale = 1;
      this.fastChecks = 0;
      return changed;
    }
    // One very long frame is a stall. Several in a row mean the device really is that slow,
    // and that is exactly when the picture has to get cheaper.
    if (frameMs > STALL_MS) {
      this.stalls += 1;
      if (this.stalls < 3) return false;
      frameMs = STALL_MS;
    } else this.stalls = 0;
    const seconds = frameMs / 1000;
    this.age += seconds;
    if (this.age < WARMUP_S) return false;
    this.avgMs += (frameMs - this.avgMs) * 0.1;
    this.sinceCheck += seconds;
    this.sinceRaise += seconds;
    if (this.sinceCheck < 1) return false;
    this.sinceCheck = 0;

    if (this.avgMs > SLOW_MS) {
      this.fastChecks = 0;
      // A drop straight after a raise means that raise was too much: wait longer before retrying.
      if (this.sinceRaise < 6) this.backoff = Math.min(60, this.backoff * 2);
      return this.lower();
    }
    if (this.avgMs < FAST_MS) {
      this.fastChecks++;
      if (this.fastChecks >= this.backoff) {
        this.fastChecks = 0;
        return this.raise();
      }
    } else {
      this.fastChecks = 0;
    }
    return false;
  }

  private lower(): boolean {
    if (this.scale > MIN_SCALE + 1e-6) {
      this.scale = Math.max(MIN_SCALE, this.scale - SCALE_STEP);
      return true;
    }
    const i = ORDER.indexOf(this.level);
    if (i === 0) return false;
    this.level = ORDER[i - 1];
    this.scale = 1;
    return true;
  }

  private raise(): boolean {
    if (this.scale < 1 - 1e-6) {
      this.scale = Math.min(1, this.scale + SCALE_STEP);
      this.sinceRaise = 0;
      return true;
    }
    const i = ORDER.indexOf(this.level);
    if (i === ORDER.length - 1) return false;
    this.level = ORDER[i + 1];
    this.sinceRaise = 0;
    return true;
  }
}
