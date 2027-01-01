/* Movement patterns and the mechanics of a head that has mass. */
import type { AudioFrame } from '../core/contracts';
import type { PatternId } from '../core/state';

const TAU = Math.PI * 2;

/** Output of the last `evalPattern`: angle offsets in radians, a dimmer multiplier and a zoom offset. */
export const pattern = { pan: 0, tilt: 0, dim: 1, zoom: 0 };

export interface PatternSlot {
  order: number;    // index in the group
  count: number;    // fixtures in the group
  spread: number;   // -1..1 across the group
  side: number;     // -1 left of centre, 1 right
  seed: number;     // 0..1, fixed per fixture
}

/** `phase` is in radians and runs at the pattern speed; `size` is 0..1. Position offsets are
    only meaningful for moving heads, `dim` applies to any fixture. */
export function evalPattern(id: PatternId, phase: number, size: number, slot: PatternSlot, audio: AudioFrame | undefined): void {
  const pan = size * 1.1;     // up to about 63 degrees either way
  const tilt = size * 0.6;    // up to about 34 degrees
  const lag = slot.count > 1 ? (slot.order / slot.count) * TAU : 0;
  pattern.pan = 0; pattern.tilt = 0; pattern.dim = 1; pattern.zoom = 0;

  switch (id) {
    case 'static':
      break;
    case 'circle':
      pattern.pan = pan * 0.7 * Math.cos(phase + lag);
      pattern.tilt = tilt * Math.sin(phase + lag);
      break;
    case 'figure8':
      pattern.pan = pan * Math.sin(phase + lag * 0.5);
      pattern.tilt = tilt * 0.7 * Math.sin(2 * (phase + lag * 0.5));
      break;
    case 'fan':
      // The row opens out from the centre and closes again.
      pattern.pan = slot.spread * pan * (0.5 - 0.5 * Math.cos(phase));
      break;
    case 'sweep':
      pattern.pan = pan * Math.sin(phase);
      break;
    case 'wave':
      pattern.tilt = tilt * Math.sin(phase - lag);
      break;
    case 'chase': {
      // One lit window travels along the row; its neighbours overlap so it reads as a roll, not a strobe.
      if (slot.count < 2) { pattern.dim = 0.55 + 0.45 * Math.cos(phase); break; }
      const head = ((phase / TAU) % 1) * slot.count;
      let gap = Math.abs(slot.order - head);
      gap = Math.min(gap, slot.count - gap);
      const lit = Math.max(0, 1 - gap / 1.4);
      pattern.dim = 0.06 + 0.94 * lit * lit * (3 - 2 * lit);
      break;
    }
    case 'random': {
      // Sums of sines at unrelated rates, offset per fixture: smooth, never repeating in step.
      const a = slot.seed * 40, b = slot.seed * 91;
      pattern.pan = pan * (0.6 * Math.sin(phase * 0.71 + a) + 0.4 * Math.sin(phase * 1.37 + b));
      pattern.tilt = tilt * (0.6 * Math.sin(phase * 0.83 + b) + 0.4 * Math.sin(phase * 1.19 + a));
      break;
    }
    case 'mirror':
      pattern.pan = slot.side * pan * Math.sin(phase);
      pattern.tilt = tilt * 0.6 * Math.cos(phase);
      break;
    case 'music': {
      const bass = audio ? audio.bass : 0, mid = audio ? audio.mid : 0;
      pattern.pan = slot.spread * pan * (0.25 + 0.75 * bass);
      pattern.tilt = tilt * (mid - 0.35);
      pattern.zoom = size * 0.35 * bass;
      break;
    }
  }
}

/** Result of the last `moveAxis`. */
export const axis = { value: 0, velocity: 0 };

/** Drive one motor axis towards a target: critically damped, with a top speed, so the head
    accelerates, cruises and settles instead of snapping. */
export function moveAxis(value: number, velocity: number, target: number, smoothTime: number, maxSpeed: number, dt: number): void {
  const omega = 2 / smoothTime;
  const x = omega * dt;
  const decay = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
  const reach = maxSpeed * smoothTime;
  const error = Math.min(reach, Math.max(-reach, value - target));
  const goal = value - error;
  const temp = (velocity + omega * error) * dt;
  axis.velocity = (velocity - omega * temp) * decay;
  axis.value = goal + (error + temp) * decay;
  // Never overshoot the target.
  if ((target - value > 0) === (axis.value > target)) { axis.value = target; axis.velocity = 0; }
}

/** Ease `value` towards `target` so that 99% of the change has happened after `seconds`. */
export function approach(value: number, target: number, dt: number, seconds: number): number {
  if (seconds <= 0.001) return target;
  const next = value + (target - value) * (1 - Math.exp((-4.6 * dt) / seconds));
  return Math.abs(target - next) < 0.0005 ? target : next;
}
