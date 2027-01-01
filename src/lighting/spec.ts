/* What each fixture type is: its optics, its body size and its DMX channel list. */
import type { FixtureType } from '../core/layout';

const DEG = Math.PI / 180;

export interface TypeSpec {
  /** Has a yoke: pans and tilts, and runs movement patterns. */
  mover: boolean;
  /** Has a prism wheel (three beam slots are reserved). */
  prism: boolean;
  /** Beam half-angle in radians at zoom 0 and zoom 1. */
  halfMin: number; halfMax: number;
  /** Radius of the light-emitting face, metres. */
  lensR: number;
  /** Head or can radius and length, metres. */
  headR: number; headLen: number;
  /** How strongly the beam shows in haze, how bright its pool is, and how much the lens dazzles. */
  air: number; pool: number; flare: number;
  /** DMX channel names, in order. */
  channels: string[];
}

export const SPECS: Record<FixtureType, TypeSpec> = {
  spot: {
    mover: true, prism: true, halfMin: 3.5 * DEG, halfMax: 22 * DEG, lensR: 0.11, headR: 0.17, headLen: 0.5, air: 1, pool: 0.8, flare: 1,
    channels: ['Dimmer', 'Pan', 'Pan fine', 'Tilt', 'Tilt fine', 'Red', 'Green', 'Blue', 'White', 'Zoom', 'Focus', 'Iris', 'Gobo', 'Gobo rot', 'Prism', 'Speed'],
  },
  wash: {
    mover: true, prism: false, halfMin: 6 * DEG, halfMax: 30 * DEG, lensR: 0.15, headR: 0.2, headLen: 0.32, air: 1.1, pool: 1.3, flare: 1,
    channels: ['Dimmer', 'Pan', 'Pan fine', 'Tilt', 'Tilt fine', 'Red', 'Green', 'Blue', 'White', 'CCT', 'Zoom', 'Focus', 'Iris', 'Speed'],
  },
  beam: {
    mover: true, prism: true, halfMin: 0.9 * DEG, halfMax: 4.5 * DEG, lensR: 0.09, headR: 0.14, headLen: 0.46, air: 0.8, pool: 0.5, flare: 1,
    channels: ['Dimmer', 'Pan', 'Pan fine', 'Tilt', 'Tilt fine', 'Red', 'Green', 'Blue', 'Gobo', 'Gobo rot', 'Prism', 'Speed'],
  },
  par: {
    mover: false, prism: false, halfMin: 8 * DEG, halfMax: 26 * DEG, lensR: 0.09, headR: 0.11, headLen: 0.26, air: 0.8, pool: 1.2, flare: 1,
    channels: ['Dimmer', 'Red', 'Green', 'Blue', 'White', 'CCT', 'Zoom'],
  },
  uplight: {
    mover: false, prism: false, halfMin: 12 * DEG, halfMax: 36 * DEG, lensR: 0.12, headR: 0.08, headLen: 0.1, air: 0.5, pool: 1.1, flare: 1,
    channels: ['Dimmer', 'Red', 'Green', 'Blue', 'White', 'CCT', 'Zoom'],
  },
  blinder: {
    mover: false, prism: false, halfMin: 26 * DEG, halfMax: 42 * DEG, lensR: 0.2, headR: 0.1, headLen: 0.14, air: 1.2, pool: 2.2, flare: 3,
    channels: ['Cell 1', 'Cell 2'],
  },
  follow: {
    mover: true, prism: false, halfMin: 1.5 * DEG, halfMax: 8 * DEG, lensR: 0.1, headR: 0.15, headLen: 0.9, air: 1, pool: 1.6, flare: 1,
    channels: ['Dimmer', 'Pan', 'Tilt', 'Red', 'Green', 'Blue', 'Zoom', 'Iris'],
  },
  // A cove strip has no zoom: it grazes the wall below it with one fixed, very wide spread.
  arch: {
    mover: false, prism: false, halfMin: 50 * DEG, halfMax: 50 * DEG, lensR: 0.1, headR: 0.06, headLen: 0.08, air: 0.25, pool: 1.4, flare: 1,
    channels: ['Dimmer', 'Red', 'Green', 'Blue', 'White'],
  },
  // Pinspot optics are fixed; the beam is sized to the ball in index.ts.
  pinspot: {
    mover: false, prism: false, halfMin: 2 * DEG, halfMax: 2 * DEG, lensR: 0.045, headR: 0.06, headLen: 0.2, air: 0.4, pool: 0, flare: 1,
    channels: ['Dimmer', 'Red', 'Green', 'Blue', 'White'],
  },
};

/** Real moving heads turn 540 degrees of pan and 270 of tilt across the full channel range. */
export const PAN_RANGE = 540 * DEG;
export const TILT_RANGE = 270 * DEG;
