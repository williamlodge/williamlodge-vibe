/* Music-reactive modulation: turns the audio analysis into the multipliers in ctx.mod.
   Each band runs through an envelope follower, a smoother and a sensitivity gain, lands on
   whatever the visitor mapped it to, and leaves through a limiter that keeps it photosensitive-safe. */
import type { AppContext } from '../core/contracts';
import { GROUP_IDS, type GroupId, type ReactTarget } from '../core/state';
import { clamp, lerp } from '../core/util';

const BANDS = ['bass', 'mid', 'high', 'level'] as const;

/** Which fixture groups each target drives. 'sparkle', 'led' and 'color' drive other outputs. */
const TARGET_GROUPS: Record<ReactTarget, readonly GroupId[]> = {
  none: [], sparkle: [], color: [], led: [],
  floor: ['uplights', 'pars', 'arch'],
  movers: ['spots', 'washes'],
  beams: ['beams'],
  all: GROUP_IDS,
};

const MULT_MIN = 0.45;
const MULT_MAX = 1.6;
const REDUCED_SPAN = 0.1;          // reduced motion keeps every multiplier within 1 ± this
const EASE_SECONDS = 0.5;          // time to fade the modulation in or out
const SILENCE_SECONDS = 1;         // this long without sound counts as silence
const SILENCE_LEVEL = 0.02;
const HUE_STEP = 1 / 6;            // one beat-driven colour change
const HUE_GLIDE = 0.15;            // seconds to glide one step
const HUE_GLIDE_REDUCED = 2;
const HUE_SWING = 1 / 12;          // how far a band mapped to 'color' can push the hue
const BEAT_BUMP = 0.25;            // intensity added on a beat mapped to an intensity target
/* Three bright-dark swings a second is the limit, so one direction must last at least a sixth
   of a second. The extra margin covers frame-time jitter. */
const MIN_HALF_PERIOD = 0.17;
const MIN_PULSE_GAP = 1 / 3;
const HUE_SWING_SMOOTH = 0.35;   // seconds
const TURN_HYSTERESIS = 0.015;     // reversals smaller than this are noise, not swings

/** Envelope follower with separate attack and release, followed by a one-pole smoother. */
class Follower {
  private env = 0;
  value = 0;

  step(input: number, dt: number, attack: number, release: number, smooth: number): number {
    this.env += (input - this.env) * (1 - Math.exp(-dt / (input > this.env ? attack : release)));
    this.value += (this.env - this.value) * (smooth > 0 ? 1 - Math.exp(-dt / smooth) : 1);
    return this.value;
  }
}

/** Follows its target but refuses to change direction more often than every MIN_HALF_PERIOD.
    While it waits it holds the last value, so the output frequency is capped instead of the
    amplitude: a 10 Hz input comes out as a slow swing, not as a dimmer 10 Hz flicker. */
class SwingLimiter {
  value = 1;
  private direction = 0;
  private sinceTurn = Infinity;

  step(target: number, dt: number, limit: boolean): number {
    this.sinceTurn += dt;
    const delta = target - this.value;
    const want = Math.sign(delta);
    if (want === 0) return this.value;
    if (want !== this.direction && this.direction !== 0) {
      if (Math.abs(delta) < TURN_HYSTERESIS) return this.value;
      if (limit && this.sinceTurn < MIN_HALF_PERIOD) return this.value;
    }
    if (want !== this.direction) { this.direction = want; this.sinceTurn = 0; }
    this.value = target;
    return this.value;
  }

  reset(): void { this.value = 1; this.direction = 0; }
}

export interface Reactive { update(dt: number): void }

export function createReactive(ctx: AppContext): Reactive {
  const followers = { bass: new Follower(), mid: new Follower(), high: new Follower(), level: new Follower() };
  const motionFollower = new Follower();
  const groupLimiters = Object.fromEntries(GROUP_IDS.map((id) => [id, new SwingLimiter()])) as Record<GroupId, SwingLimiter>;
  const sparkleLimiter = new SwingLimiter();
  const ledLimiter = new SwingLimiter();
  const deviation = { none: 0, floor: 0, movers: 0, sparkle: 0, color: 0, led: 0, beams: 0, all: 0 } satisfies Record<ReactTarget, number>;

  let gate = 0;                 // 0 = neutral, 1 = fully reactive
  let silentFor = SILENCE_SECONDS;
  let lastBeatCount = -1;
  let pulse = 0;
  let sincePulse = Infinity;
  let hueSwingOut = 0;
  let hueBase = 0;              // where the stepped hue is now
  let hueTarget = 0;            // where the beats have asked it to go

  function update(dt: number): void {
    const state = ctx.store.state;
    const { react, quality } = state;
    const frame = ctx.audio?.frame;
    const mod = ctx.mod;
    const reduced = quality.reducedMotion;

    const playing = !!frame && frame.playing;
    const level = playing ? clamp(frame.level) : 0;
    silentFor = level > SILENCE_LEVEL ? 0 : silentFor + dt;
    const live = react.enabled && !state.master.fxOff && playing && silentFor < SILENCE_SECONDS;
    gate = clamp(gate + (live ? dt : -dt) / EASE_SECONDS);

    const attack = lerp(0.005, 0.25, clamp(react.attack));
    const release = lerp(0.05, 1.5, clamp(react.release));
    const smooth = clamp(react.smoothing) * 0.3;
    const gain = lerp(0.5, 1.5, clamp(react.sensitivity));
    const depth = reduced ? REDUCED_SPAN / (MULT_MAX - 1) : 1;

    // Beats: every Nth one fires the pulse and, when mapped to colour, a hue step.
    sincePulse += dt;
    if (frame && frame.beatCount !== lastBeatCount) {
      lastBeatCount = frame.beatCount;
      const division = Math.max(1, Math.round(react.beatDivision));
      const spaced = !quality.flashLimit || sincePulse >= MIN_PULSE_GAP;
      if (live && frame.beatCount % division === 0 && spaced) {
        pulse = 1;
        sincePulse = 0;
        // With reduced motion a new step waits until the previous glide has finished.
        const gliding = hueTarget - hueBase > 1e-6;
        if (react.map.beat === 'color' && !(reduced && gliding)) hueTarget += HUE_STEP;
      }
    }
    pulse *= Math.exp(-dt / release);
    hueBase = Math.min(hueTarget, hueBase + (HUE_STEP * dt) / (reduced ? HUE_GLIDE_REDUCED : HUE_GLIDE));
    if (hueBase >= 1) { hueBase -= 1; hueTarget -= 1; }

    // Bands: gather how far each target is pushed away from 1.
    for (const target of Object.keys(deviation) as ReactTarget[]) deviation[target] = 0;
    let hueSwing = 0;
    for (const band of BANDS) {
      const input = playing ? clamp(frame[band]) : 0;
      const centred = (clamp(followers[band].step(input, dt, attack, release, smooth) * gain) - 0.5) * 2;
      const target = react.map[band];
      if (target === 'color') hueSwing += Math.max(0, centred) * HUE_SWING;
      else deviation[target] += centred * (centred > 0 ? MULT_MAX - 1 : 1 - MULT_MIN);
    }
    if (react.map.beat !== 'color') deviation[react.map.beat] += pulse * BEAT_BUMP * gain;

    const shape = (dev: number): number => {
      const value = clamp(1 + dev * depth * gate, MULT_MIN, MULT_MAX);
      return reduced ? clamp(value, 1 - REDUCED_SPAN, 1 + REDUCED_SPAN) : value;
    };
    const limited = (limiter: SwingLimiter, target: number): number => {
      // Fully faded out means exactly neutral, whatever the limiter was holding.
      if (gate === 0) { limiter.reset(); return 1; }
      return limiter.step(target, dt, quality.flashLimit);
    };

    for (const id of GROUP_IDS) {
      let dev = deviation.all;
      for (const target of ['floor', 'movers', 'beams'] as const) {
        if (TARGET_GROUPS[target].includes(id)) dev += deviation[target];
      }
      const value = limited(groupLimiters[id], shape(dev));
      // Blinders are a deliberate effect: the music may dim them but never push them up.
      mod.groups[id] = id === 'blinders' ? Math.min(1, value) : value;
    }
    mod.sparkle = limited(sparkleLimiter, shape(deviation.sparkle));
    mod.led = limited(ledLimiter, shape(deviation.led));
    mod.pulse = pulse * gate * (reduced ? 0.25 : 1);
    // Colour counts as a flash too: with the limiter on, the swing is smoothed so it cannot
    // reverse faster than the three-a-second cap.
    hueSwingOut = quality.flashLimit ? hueSwingOut + (hueSwing - hueSwingOut) * (1 - Math.exp(-dt / HUE_SWING_SMOOTH)) : hueSwing;
    mod.hueShift = (hueBase + (reduced ? 0 : hueSwingOut * gate)) % 1;

    const energy = clamp(motionFollower.step(level, dt, 0.4, 0.8, 0) * gain);
    mod.motion = reduced ? 1 : lerp(1, lerp(0.8, 1.3, energy), gate);
  }

  return { update };
}
