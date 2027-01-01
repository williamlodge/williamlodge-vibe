/* The mixer: two channel strips, crossfader, send effects, master and limiter.

   Gain staging. Channel trim at 0.5, a flat EQ, a channel fader at the top and the master at
   its default of 0.8 are all unity. The crossfader is equal-power, so at the centre each deck
   is at -3 dB, and the mix bus takes a little over 3 dB more as headroom. Two full-scale decks
   at the centre therefore add up to just under full scale. Pushing the trim, the EQ or the
   master beyond unity can exceed it: the CLIP light says so and the limiter catches it. */
import type { ChannelState, ShowState } from '../core/state';
import { clamp } from '../core/util';

const RAMP = 0.015;                 // seconds; short enough to feel instant, long enough not to click
/** A shade under -3 dB: the spare third of a dB covers the small peak overshoot that the
    EQ and filter stages add to an already full-scale track even when they are set flat. */
const HEADROOM = 0.68;
/** The browser's compressor adds make-up gain (0.85 dB at these settings). This takes it off
    again, so switching the limiter in does not change the level of anything below it. */
const LIMITER_TRIM = 0.9;
const MASTER_UNITY = 0.8;           // the default master setting
const EQ_KILL_DB = -30, EQ_BOOST_DB = 6;
const FILTER_DEAD_ZONE = 0.02;
const METER_SIZE = 2048;
const DEFAULT_CHANNEL: ChannelState = { gain: 0.5, hi: 0.5, mid: 0.5, lo: 0.5, volume: 0.8, filter: 0.5, mute: false };

const unit = (v: unknown, fallback: number): number => (typeof v === 'number' && Number.isFinite(v) ? clamp(v) : fallback);

/** Trim knob: silent at 0, unity at 0.5, +6 dB at 1. */
const trimGain = (v: number): number => (v <= 0.5 ? (2 * v) ** 2 : 10 ** ((EQ_BOOST_DB * (v - 0.5) * 2) / 20));
/** EQ knob to dB: 0.5 flat, 0 a near kill, 1 a modest boost. */
const eqDb = (v: number): number => (v < 0.5 ? EQ_KILL_DB * (1 - 2 * v) ** 1.5 : EQ_BOOST_DB * (2 * v - 1));
/** Fader taper: gentle near the top, quick to silence at the bottom. */
const faderGain = (v: number): number => v ** 1.5;

/** Sets an AudioParam only when its target changes, with a short glide. */
class Smooth {
  private last = NaN;
  private readonly param: AudioParam;
  private readonly ctx: AudioContext;
  constructor(ctx: AudioContext, param: AudioParam) { this.ctx = ctx; this.param = param; }
  set(value: number, ramp = RAMP): void {
    if (value === this.last) return;
    this.last = value;
    this.param.setTargetAtTime(value, this.ctx.currentTime, ramp);
  }
}

class Strip {
  readonly input: GainNode;
  /** The channel as it reaches the mix: after the fader and the crossfader. */
  readonly meter: AnalyserNode;
  /** Fader gain times crossfader gain: how much of this deck reaches the mix. */
  level = 0;
  private readonly trim: Smooth;
  private readonly low: Smooth; private readonly mid: Smooth; private readonly high: Smooth;
  private readonly lowPass: Smooth; private readonly lowPassQ: Smooth;
  private readonly highPass: Smooth; private readonly highPassQ: Smooth;
  private readonly fader: Smooth; private readonly cross: Smooth;
  private readonly topHz: number;

  constructor(ctx: AudioContext, bus: AudioNode) {
    const biquad = (type: BiquadFilterType, frequency: number): BiquadFilterNode => {
      const f = ctx.createBiquadFilter();
      f.type = type;
      f.frequency.value = frequency;
      return f;
    };
    this.topHz = Math.min(20000, ctx.sampleRate * 0.45);
    this.input = ctx.createGain();
    const low = biquad('lowshelf', 120), mid = biquad('peaking', 1000), high = biquad('highshelf', 8000);
    mid.Q.value = 0.7;
    const lowPass = biquad('lowpass', this.topHz), highPass = biquad('highpass', 10);
    const fader = ctx.createGain(), cross = ctx.createGain();
    this.meter = ctx.createAnalyser();
    this.meter.fftSize = METER_SIZE;
    this.input.connect(low).connect(mid).connect(high).connect(lowPass).connect(highPass).connect(fader);
    fader.connect(cross).connect(bus);
    cross.connect(this.meter);

    const smooth = (p: AudioParam) => new Smooth(ctx, p);
    this.trim = smooth(this.input.gain);
    this.low = smooth(low.gain); this.mid = smooth(mid.gain); this.high = smooth(high.gain);
    this.lowPass = smooth(lowPass.frequency); this.lowPassQ = smooth(lowPass.Q);
    this.highPass = smooth(highPass.frequency); this.highPassQ = smooth(highPass.Q);
    this.fader = smooth(fader.gain); this.cross = smooth(cross.gain);
  }

  apply(raw: ChannelState | undefined, crossGain: number): void {
    const c = raw ?? DEFAULT_CHANNEL;
    this.trim.set(trimGain(unit(c.gain, 0.5)));
    this.low.set(eqDb(unit(c.lo, 0.5)));
    this.mid.set(eqDb(unit(c.mid, 0.5)));
    this.high.set(eqDb(unit(c.hi, 0.5)));

    // One knob, two filters: left of centre a low-pass closes down, right of centre a
    // high-pass opens up. Both sweep exponentially, as pitch is heard, and gain a little
    // resonance while they are in use.
    const knob = unit(c.filter, 0.5) - 0.5;
    const amount = clamp((Math.abs(knob) - FILTER_DEAD_ZONE) / (0.5 - FILTER_DEAD_ZONE));
    const lowCut = knob < 0 ? amount : 0, highCut = knob > 0 ? amount : 0;
    this.lowPass.set(this.topHz * (80 / this.topHz) ** lowCut, 0.03);
    this.lowPassQ.set(lowCut > 0 ? 3 : 0);
    this.highPass.set(10 * (8000 / 10) ** highCut, 0.03);
    this.highPassQ.set(highCut > 0 ? 3 : 0);

    const fader = c.mute === true ? 0 : faderGain(unit(c.volume, 0.8));
    this.fader.set(fader);
    this.cross.set(crossGain);
    this.level = fader * crossGain;
  }
}

export class Mixer {
  readonly strips: [Strip, Strip];
  /** Left and right of the master before the limiter, for the meters and the clip light. */
  readonly meterLeft: AnalyserNode;
  readonly meterRight: AnalyserNode;
  /** The mix before the master volume, so the lights keep reacting when the room is turned down. */
  readonly analyser: AnalyserNode;
  private readonly master: Smooth;
  private readonly limited: Smooth; private readonly direct: Smooth;
  private readonly sends: { echo: Smooth; reverb: Smooth; delay: Smooth };
  private readonly echoTime: Smooth; private readonly delayTimes: Smooth[];

  constructor(ctx: AudioContext) {
    const gain = (value = 1): GainNode => { const g = ctx.createGain(); g.gain.value = value; return g; };
    const smooth = (p: AudioParam) => new Smooth(ctx, p);

    const bus = gain(HEADROOM);        // both decks, after the crossfader
    const sum = gain();                // dry mix plus effect returns
    this.strips = [new Strip(ctx, bus), new Strip(ctx, bus)];
    bus.connect(sum);

    // Echo: one repeating tap that gets darker each time round, in the centre.
    const echoSend = gain(0), echo = ctx.createDelay(2), echoBack = gain(0.5);
    const echoTone = ctx.createBiquadFilter();
    echoTone.type = 'lowpass';
    echoTone.frequency.value = 2600;
    bus.connect(echoSend).connect(echo).connect(echoTone).connect(echoBack).connect(echo);
    echoTone.connect(sum);

    // Delay: brighter repeats that bounce from side to side.
    const delaySend = gain(0), left = ctx.createDelay(2), right = ctx.createDelay(2);
    const toRight = gain(0.5), toLeft = gain(0.5);
    const panLeft = ctx.createStereoPanner(), panRight = ctx.createStereoPanner();
    panLeft.pan.value = -0.8;
    panRight.pan.value = 0.8;
    bus.connect(delaySend).connect(left).connect(toRight).connect(right).connect(toLeft).connect(left);
    left.connect(panLeft).connect(sum);
    right.connect(panRight).connect(sum);

    // Reverb: convolution with a generated room.
    const reverbSend = gain(0), reverb = ctx.createConvolver(), reverbReturn = gain(1);
    reverb.buffer = impulse(ctx);
    bus.connect(reverbSend).connect(reverb).connect(reverbReturn).connect(sum);

    this.analyser = ctx.createAnalyser();
    sum.connect(this.analyser);

    const master = gain(0);
    sum.connect(master);
    const split = ctx.createChannelSplitter(2);
    this.meterLeft = ctx.createAnalyser();
    this.meterRight = ctx.createAnalyser();
    this.meterLeft.fftSize = this.meterRight.fftSize = METER_SIZE;
    master.connect(split);
    split.connect(this.meterLeft, 0);
    split.connect(this.meterRight, 1);

    // Limiter: a compressor set as hard as the node allows. It can be switched out, in which
    // case the signal takes the direct path and anything over full scale clips at the output.
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -1.5;
    limiter.knee.value = 0;
    limiter.ratio.value = 20;
    limiter.attack.value = 0.002;
    limiter.release.value = 0.12;
    const limited = gain(0), direct = gain(0);
    master.connect(limiter).connect(limited).connect(ctx.destination);
    master.connect(direct).connect(ctx.destination);

    this.master = smooth(master.gain);
    this.limited = smooth(limited.gain);
    this.direct = smooth(direct.gain);
    this.sends = { echo: smooth(echoSend.gain), reverb: smooth(reverbSend.gain), delay: smooth(delaySend.gain) };
    this.echoTime = smooth(echo.delayTime);
    this.delayTimes = [smooth(left.delayTime), smooth(right.delayTime)];
  }

  /** Read the mixer settings and move every parameter towards them. `bpm` times the echoes. */
  apply(state: ShowState, bpm: number): void {
    const mixer = state.mixer;
    const x = unit(mixer?.crossfader, 0.5) * Math.PI * 0.5;
    this.strips[0].apply(mixer?.channels?.[0], Math.cos(x));
    this.strips[1].apply(mixer?.channels?.[1], Math.sin(x));

    this.master.set((unit(mixer?.master, MASTER_UNITY) / MASTER_UNITY) ** 2);
    const limit = mixer?.limiter !== false;
    this.limited.set(limit ? LIMITER_TRIM : 0);
    this.direct.set(limit ? 0 : 1);

    this.sends.echo.set(unit(mixer?.fx?.echo, 0) ** 1.5);
    this.sends.reverb.set(unit(mixer?.fx?.reverb, 0) ** 1.5);
    this.sends.delay.set(unit(mixer?.fx?.delay, 0) ** 1.5);
    // Echoes fall on the beat when the tempo is known. A slow glide avoids zipper noise
    // when the tempo reading changes.
    const beat = 60 / (bpm > 0 ? bpm : 120);
    this.echoTime.set(beat * 0.75, 0.2);
    for (const time of this.delayTimes) time.set(beat * 0.5, 0.2);
  }
}

/** Two seconds of decaying noise, darker towards the end: a plausible medium room. */
function impulse(ctx: AudioContext): AudioBuffer {
  const length = Math.floor(ctx.sampleRate * 2.2);
  const buffer = ctx.createBuffer(2, length, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const data = buffer.getChannelData(c);
    let low = 0;
    for (let i = 0; i < length; i++) {
      const t = i / ctx.sampleRate;
      low += (0.7 * Math.exp(-t * 1.8) + 0.05) * (Math.random() * 2 - 1 - low);
      data[i] = low * Math.exp(-t / 0.34);
    }
  }
  return buffer;
}
