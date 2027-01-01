/* The little synthesiser the demo tracks are written for.
   A Song describes its music one bar at a time by calling the voices on a Music object,
   which schedules native Web Audio nodes inside an OfflineAudioContext. */
import type { DemoStyle } from '../../core/contracts';

export type BusName = 'drums' | 'bass' | 'music' | 'lead';

export interface Song {
  style: DemoStyle;
  title: string;
  bpm: number;
  bars: number;
  /** How late the second 16th of each pair lands: 0 = straight, 0.08 = clearly swung. */
  swing: number;
  /** Echo time of the delay send, in beats. */
  delayBeats: number;
  /** Sidechain depth for a bar, 0..1: how far the music ducks under each beat. */
  pump(bar: number): number;
  /** Schedule everything that starts in this bar. */
  bar(bar: number, m: Music): void;
}

/** One synth sound. Times are seconds, levels linear. */
export interface Patch {
  wave: OscillatorType;
  bus: BusName;
  gain: number;
  a: number; d: number; s: number; r: number;      // amplitude envelope
  cutoff: number;                                   // filter frequency at rest, Hz
  filter?: BiquadFilterType;                        // default lowpass
  q?: number;                                       // dB for low/high-pass, plain Q for band-pass
  env?: number; fa?: number; fd?: number;           // filter envelope: Hz added at the peak, attack, decay
  hp?: number;                                      // extra high-pass, Hz, to keep pads out of the bass
  octave?: number;
  unison?: number; detune?: number;                 // detuned copies, spread in cents either side
  sub?: number;                                     // level of a sine one octave down
  fm?: { ratio: number; index: number; decay: number; hold?: number };
  vib?: { rate: number; depth: number; delay: number };  // depth in cents
  glide?: number;                                   // seconds to slide from the `from` note
  rev?: number; dly?: number;                       // send levels
}

export interface NoteOpts { pan?: number; cutoff?: number; from?: number }

export const mtof = (midi: number): number => 440 * 2 ** ((midi - 69) / 12);

/** Small seeded generator so every render of a song is sample-for-sample the same. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const NOISE_SECONDS = 2;
let sharedNoise: { rate: number; data: Float32Array } | null = null;

/** The noise is the same for every piece of every song, so make it once. */
function noiseData(rate: number): Float32Array {
  if (sharedNoise?.rate !== rate) {
    const rand = mulberry32(0x5eed);
    const data = new Float32Array(Math.floor(NOISE_SECONDS * rate));
    for (let i = 0; i < data.length; i++) data[i] = rand() * 2 - 1;
    sharedNoise = { rate, data };
  }
  return sharedNoise.data;
}

interface HitOpts {
  type: BiquadFilterType; freq: number; q?: number;
  a?: number; hold?: number; d: number;
  vel: number; pan?: number; rev?: number;
}
/** A built voice: its last node, and the context time after which it is silent. */
interface Voice { node: AudioNode; end: number }
interface PingOpts { wave?: OscillatorType; from: number; to: number; sweep: number; d: number; vel: number; pan?: number; rev?: number }

export class Music {
  /** The bar being written. The renderer sets it before each call to `song.bar`. */
  bar = 0;
  readonly ctx: OfflineAudioContext;
  readonly spb: number;
  private readonly song: Song;
  private readonly origin: number;
  private readonly noiseBuffer: AudioBuffer;
  private readonly buses: Record<BusName, GainNode>;
  /** Everything sent here ends up on the reverb-send outputs. */
  private readonly reverb: AudioNode;
  private readonly delay: AudioNode;
  private readonly strips = new Map<string, AudioNode>();
  /** Voices waiting to be built, and voices that are sounding. See `flush`. */
  private pending: { t: number; build: () => Voice }[] = [];
  private live: Voice[] = [];
  private sorted = true;

  /** `origin` is the song time, in seconds, at which this context starts. */
  constructor(ctx: OfflineAudioContext, song: Song, spb: number, origin: number, firstBar: number, barCount: number) {
    this.ctx = ctx;
    this.song = song;
    this.spb = spb;
    this.origin = origin;
    const data = noiseData(ctx.sampleRate);
    this.noiseBuffer = ctx.createBuffer(1, data.length, ctx.sampleRate);
    this.noiseBuffer.copyToChannel(data as Float32Array<ArrayBuffer>, 0);

    // The context has four outputs: the dry mix on 1-2 and the reverb send on 3-4.
    // The reverb itself is added afterwards, once, over the whole loop (see reverb.ts).
    const merger = ctx.createChannelMerger(4);
    merger.connect(ctx.destination);
    const stereoOut = (firstChannel: number): GainNode => {
      const g = ctx.createGain();
      g.channelCount = 2;
      g.channelCountMode = 'explicit';
      const split = ctx.createChannelSplitter(2);
      g.connect(split);
      split.connect(merger, 0, firstChannel);
      split.connect(merger, 1, firstChannel + 1);
      return g;
    };
    const dry = stereoOut(0);
    this.reverb = stereoOut(2);
    const bus = () => { const g = ctx.createGain(); g.connect(dry); return g; };
    this.buses = { drums: bus(), bass: bus(), music: bus(), lead: bus() };

    // Ping-pong delay: each echo crosses to the other side and loses some top end.
    const input = ctx.createGain();
    const time = song.delayBeats * spb;
    const left = ctx.createDelay(2), right = ctx.createDelay(2);
    left.delayTime.value = time;
    right.delayTime.value = time;
    const tone = ctx.createBiquadFilter();
    tone.type = 'lowpass';
    tone.frequency.value = 3800;
    const thin = ctx.createBiquadFilter();
    thin.type = 'highpass';
    thin.frequency.value = 260;
    const toRight = ctx.createGain(), toLeft = ctx.createGain();
    toRight.gain.value = 0.55;
    toLeft.gain.value = 0.55;
    const panLeft = ctx.createStereoPanner(), panRight = ctx.createStereoPanner();
    panLeft.pan.value = -0.65;
    panRight.pan.value = 0.65;
    input.connect(thin).connect(tone).connect(left);
    left.connect(toRight).connect(right);
    right.connect(toLeft).connect(left);
    left.connect(panLeft).connect(dry);
    right.connect(panRight).connect(dry);
    this.delay = input;

    // Sidechain: the buses duck on every beat and swell back, as if keyed from the kick.
    // It is written for the tail bars too, so a pad ringing into the next bars still breathes.
    const ducked: [BusName, number][] = [['music', 1], ['bass', 0.8], ['lead', 0.35]];
    for (let b = firstBar; b < firstBar + barCount; b++) {
      const depth = song.pump(b % song.bars);
      if (depth <= 0) continue;
      for (let beat = 0; beat < 4; beat++) {
        const at = Math.max(0, (b * 4 + beat) * spb - origin);
        for (const [name, amount] of ducked) {
          const gain = this.buses[name].gain;
          gain.setTargetAtTime(1 - depth * amount, at, 0.006);
          gain.setTargetAtTime(1, at + 0.03, spb * 0.16);
        }
      }
    }
  }

  /** Context time of a position in the current bar, in beats (0..4), with swing applied. */
  t(beat: number): number {
    const pair = Math.floor(beat * 2), frac = beat * 2 - pair;
    const split = 0.5 + this.song.swing;
    const warped = frac < 0.5 ? frac * 2 * split : split + (frac - 0.5) * 2 * (1 - split);
    return (this.bar * 4 + (pair + warped) / 2) * this.spb - this.origin;
  }

  private defer(t: number, build: () => Voice): void {
    this.pending.push({ t, build });
    this.sorted = false;
  }

  /** Build the voices that start before `until` and unplug the ones that finished before `now`.
      In an offline render every node in the graph costs time on every block, whether or not
      it is sounding, so voices are made just before they start and removed once they are done. */
  flush(now: number, until: number): void {
    this.live = this.live.filter((voice) => {
      if (voice.end >= now) return true;
      voice.node.disconnect();
      return false;
    });
    if (!this.sorted) {
      this.pending.sort((a, b) => b.t - a.t);   // soonest last, so they can be popped
      this.sorted = true;
    }
    while (this.pending.length && this.pending[this.pending.length - 1].t <= until) this.live.push(this.pending.pop()!.build());
  }

  /** Where a voice plugs in: a bus, at a pan position, with its reverb and delay sends.
      `tone` and `hp` add filters that every voice on the strip shares. */
  private out(bus: BusName, pan = 0, rev = 0, dly = 0, hp = 0, tone?: { type: BiquadFilterType; freq: number; q: number }): AudioNode {
    const key = `${bus}|${pan}|${rev}|${dly}|${hp}|${tone ? `${tone.type}${tone.freq}/${tone.q}` : ''}`;
    let strip = this.strips.get(key);
    if (!strip) {
      const ctx = this.ctx;
      const panner = ctx.createStereoPanner();
      panner.pan.value = pan;
      panner.connect(this.buses[bus]);
      const send = (target: AudioNode, level: number) => {
        const g = ctx.createGain();
        g.gain.value = level;
        panner.connect(g).connect(target);
      };
      if (rev > 0) send(this.reverb, rev);
      if (dly > 0) send(this.delay, dly);
      strip = panner;
      const filterBefore = (type: BiquadFilterType, freq: number, q: number): void => {
        const filter = ctx.createBiquadFilter();
        filter.type = type;
        filter.frequency.value = freq;
        filter.Q.value = q;
        filter.connect(strip!);
        strip = filter;
      };
      if (hp > 0) filterBefore('highpass', hp, 0.7);
      if (tone) filterBefore(tone.type, tone.freq, tone.q);
      this.strips.set(key, strip);
    }
    return strip;
  }

  /** A looping noise source starting at a place in the noise that depends only on song time,
      so a hit sounds the same whichever segment renders it. */
  private noise(t: number, length: number): AudioBufferSourceNode {
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;
    src.start(t, ((t + this.origin) * 0.7371) % (NOISE_SECONDS - 0.1));
    src.stop(t + length);
    return src;
  }

  /** Filtered noise burst: the raw material of snares, claps, hats and shakers. */
  private hit(t: number, o: HitOpts): void {
    this.defer(t, () => {
      const ctx = this.ctx, a = o.a ?? 0.001, hold = o.hold ?? 0, length = a + hold + o.d * 2.2;
      const src = this.noise(t, length);
      const filter = ctx.createBiquadFilter();
      filter.type = o.type;
      filter.frequency.value = o.freq;
      filter.Q.value = o.q ?? 0.7;
      const amp = ctx.createGain();
      amp.gain.setValueAtTime(0, t);
      amp.gain.linearRampToValueAtTime(o.vel, t + a);
      amp.gain.setTargetAtTime(0, t + a + hold, o.d / 4);
      src.connect(filter).connect(amp).connect(this.out('drums', o.pan, o.rev));
      return { node: amp, end: t + length };
    });
  }

  /** Oscillator with a falling pitch: kick bodies, toms, congas, rim clicks. */
  private ping(t: number, o: PingOpts): void {
    this.defer(t, () => {
      const ctx = this.ctx, end = t + 0.02 + o.d * 2.2;
      const osc = ctx.createOscillator();
      osc.type = o.wave ?? 'sine';
      osc.frequency.setValueAtTime(o.from, t);
      osc.frequency.exponentialRampToValueAtTime(o.to, t + o.sweep);
      const amp = ctx.createGain();
      amp.gain.setValueAtTime(0, t);
      amp.gain.linearRampToValueAtTime(o.vel, t + 0.002);
      amp.gain.setTargetAtTime(0, t + 0.02, o.d / 4);
      osc.connect(amp).connect(this.out('drums', o.pan, o.rev));
      osc.start(t);
      osc.stop(end);
      return { node: amp, end };
    });
  }

  /* ----- drums ----- */

  kick(beat: number, vel = 1, o: { f?: number; punch?: number; decay?: number; click?: number } = {}): void {
    const t = this.t(beat), f = o.f ?? 50;
    this.ping(t, { from: f * (o.punch ?? 3.2), to: f, sweep: 0.07, d: o.decay ?? 0.3, vel });
    const click = o.click ?? 0.5;
    if (click > 0) this.hit(t, { type: 'highpass', freq: 2500, d: 0.012, vel: vel * click * 0.3 });
  }

  /** `gate` holds the noise open and then shuts it, for the big gated snare of the eighties. */
  snare(beat: number, vel = 1, o: { tone?: number; hp?: number; decay?: number; gate?: number; rev?: number; pan?: number } = {}): void {
    const t = this.t(beat), tone = o.tone ?? 190;
    this.ping(t, { wave: 'triangle', from: tone * 1.6, to: tone, sweep: 0.04, d: 0.11, vel: vel * 0.5, pan: o.pan, rev: o.rev });
    this.hit(t, { type: 'highpass', freq: o.hp ?? 1400, hold: o.gate, d: o.gate ? 0.03 : o.decay ?? 0.17, vel: vel * 0.45, pan: o.pan, rev: o.rev });
  }

  clap(beat: number, vel = 1, rev = 0.12): void {
    const t = this.t(beat);
    this.defer(t, () => {
      const ctx = this.ctx;
      const src = this.noise(t, 0.4);
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = 1150;
      filter.Q.value = 1.1;
      const amp = ctx.createGain();
      const level = vel * 0.9;
      amp.gain.setValueAtTime(0, t);
      // Three quick slaps, then the tail: several hands never land together.
      for (let i = 0; i < 3; i++) {
        amp.gain.setValueAtTime(level, t + i * 0.011);
        amp.gain.linearRampToValueAtTime(level * 0.2, t + i * 0.011 + 0.009);
      }
      amp.gain.setValueAtTime(level, t + 0.033);
      amp.gain.setTargetAtTime(0, t + 0.035, 0.045);
      src.connect(filter).connect(amp).connect(this.out('drums', 0, rev));
      return { node: amp, end: t + 0.4 };
    });
  }

  hat(beat: number, vel = 1, open = false, o: { hp?: number; decay?: number; pan?: number } = {}): void {
    this.hit(this.t(beat), { type: 'highpass', freq: o.hp ?? 7500, d: o.decay ?? (open ? 0.26 : 0.045), vel: vel * 0.5, pan: o.pan ?? 0.15 });
  }

  shaker(beat: number, vel = 1, pan = -0.3): void {
    this.hit(this.t(beat), { type: 'bandpass', freq: 6200, q: 1.2, a: 0.012, d: 0.05, vel: vel * 0.7, pan });
  }

  rim(beat: number, vel = 1, pan = 0.2): void {
    const t = this.t(beat);
    this.ping(t, { wave: 'triangle', from: 1750, to: 1650, sweep: 0.01, d: 0.035, vel: vel * 0.5, pan, rev: 0.1 });
    this.hit(t, { type: 'bandpass', freq: 2600, q: 2, d: 0.02, vel: vel * 0.5, pan, rev: 0.1 });
  }

  conga(beat: number, vel = 1, midi = 60, pan = -0.35): void {
    const f = mtof(midi);
    this.ping(this.t(beat), { from: f * 1.35, to: f, sweep: 0.025, d: 0.16, vel: vel * 0.6, pan, rev: 0.08 });
  }

  tom(beat: number, vel = 1, midi = 45, pan = 0): void {
    const t = this.t(beat), f = mtof(midi);
    this.ping(t, { from: f * 1.7, to: f, sweep: 0.09, d: 0.34, vel: vel * 0.8, pan, rev: 0.2 });
    this.hit(t, { type: 'bandpass', freq: f * 6, q: 0.8, d: 0.05, vel: vel * 0.2, pan, rev: 0.2 });
  }

  cowbell(beat: number, vel = 1, pan = 0.3): void {
    const t = this.t(beat);
    this.defer(t, () => {
      const ctx = this.ctx;
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = 1100;
      filter.Q.value = 1.5;
      const amp = ctx.createGain();
      amp.gain.setValueAtTime(vel * 0.35, t);
      amp.gain.setTargetAtTime(vel * 0.12, t + 0.004, 0.012);
      amp.gain.setTargetAtTime(0, t + 0.05, 0.05);
      for (const f of [545, 815]) {
        const osc = ctx.createOscillator();
        osc.type = 'square';
        osc.frequency.value = f;
        osc.connect(filter);
        osc.start(t);
        osc.stop(t + 0.4);
      }
      filter.connect(amp).connect(this.out('drums', pan, 0.06));
      return { node: amp, end: t + 0.4 };
    });
  }

  crash(beat: number, vel = 1): void {
    this.hit(this.t(beat), { type: 'highpass', freq: 4200, d: 1.5, vel: vel * 0.32, pan: -0.2, rev: 0.3 });
  }

  /** Rising noise sweep that ends on the beat `beat + length`. */
  riser(beat: number, length: number, vel = 1): void {
    const t = this.t(beat), seconds = length * this.spb;
    this.defer(t, () => {
      const ctx = this.ctx;
      const src = this.noise(t, seconds + 0.2);
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.Q.value = 1.4;
      filter.frequency.automationRate = 'k-rate';
      filter.frequency.setValueAtTime(350, t);
      filter.frequency.exponentialRampToValueAtTime(9000, t + seconds);
      const amp = ctx.createGain();
      amp.gain.setValueAtTime(0, t);
      amp.gain.linearRampToValueAtTime(vel * 0.4, t + seconds);
      amp.gain.setTargetAtTime(0, t + seconds, 0.03);
      src.connect(filter).connect(amp).connect(this.out('drums', 0, 0.35));
      return { node: amp, end: t + seconds + 0.2 };
    });
  }

  /* ----- pitched voices ----- */

  /** One note. `beat` and `length` are in beats; `midi` may be fractional. */
  play(p: Patch, beat: number, length: number, midi: number, vel = 1, o: NoteOpts = {}): void {
    this.stab(p, beat, length, [midi], vel, o);
  }

  /** Several notes sharing one filter and envelope: right for short chords, and much cheaper
      to render than a voice per note. */
  stab(p: Patch, beat: number, length: number, pitches: number[], vel = 1, o: NoteOpts = {}): void {
    const t = this.t(beat);
    this.defer(t, () => this.voice(p, t, length * this.spb, pitches, vel, o));
  }

  /** Several notes as separate voices, fanned across the stereo field by `width` (0..1). */
  chord(p: Patch, beat: number, length: number, pitches: number[], vel = 1, width = 0.5, o: NoteOpts = {}): void {
    pitches.forEach((midi, i) => {
      // Alternate sides so neighbouring chord tones sit apart.
      const side = pitches.length > 1 ? (i % 2 ? 1 : -1) * ((i + 1) / pitches.length) : 0;
      this.play(p, beat, length, midi, vel, { ...o, pan: Math.round(side * width * 10) / 10 });
    });
  }

  private voice(p: Patch, t: number, seconds: number, pitches: number[], vel: number, o: NoteOpts): Voice {
    const ctx = this.ctx;
    // By 2.3 release times the note is 60 dB down, and every node still alive costs render time.
    const end = t + seconds, stop = end + p.r * 2.3 + 0.01;
    const copies = p.unison ?? 1;

    const amp = ctx.createGain();
    const peak = (p.gain * vel) / Math.sqrt(copies), sustain = peak * p.s;
    const attack = Math.min(p.a, seconds);
    const top = peak * (attack / p.a);
    amp.gain.setValueAtTime(0, t);
    amp.gain.linearRampToValueAtTime(top, t + attack);
    amp.gain.setTargetAtTime(sustain, t + attack, p.d / 3);
    // Web Audio cannot hold a curve part-way in every browser, so work out where the envelope
    // has got to at note-off and release from exactly there.
    const held = sustain + (top - sustain) * Math.exp(-(seconds - attack) / (p.d / 3));
    amp.gain.setValueAtTime(held, end);
    amp.gain.setTargetAtTime(0, end, p.r / 3);

    // A voice whose filter never moves does not need one of its own: it shares the strip's.
    const type = p.filter ?? 'lowpass', q = p.q ?? 0.5;
    const rest = Math.min(o.cutoff ?? p.cutoff, 18000);
    let source: AudioNode = amp;
    if (p.env || o.cutoff !== undefined) {
      const filter = ctx.createBiquadFilter();
      filter.type = type;
      filter.Q.value = q;
      // Per-block steps are plenty for a filter sweep and far cheaper than per-sample ones.
      filter.frequency.automationRate = 'k-rate';
      filter.frequency.value = rest;
      if (p.env) {
        const fa = p.fa ?? 0.003;
        filter.frequency.setValueAtTime(rest, t);
        filter.frequency.linearRampToValueAtTime(Math.min(rest + p.env * (0.5 + 0.5 * vel), 19000), t + fa);
        filter.frequency.setTargetAtTime(rest, t + fa, (p.fd ?? 0.2) / 3);
      }
      filter.connect(amp).connect(this.out(p.bus, o.pan, p.rev, p.dly, p.hp));
      source = filter;
    } else {
      amp.connect(this.out(p.bus, o.pan, p.rev, p.dly, p.hp, { type, freq: rest, q }));
    }

    const oscs: OscillatorNode[] = [];
    const start = (osc: OscillatorNode): OscillatorNode => { osc.start(t); osc.stop(stop); return osc; };
    for (const midi of pitches) {
      const freq = mtof(midi + 12 * (p.octave ?? 0));
      const group: OscillatorNode[] = [];
      for (let i = 0; i < copies; i++) {
        const osc = start(ctx.createOscillator());
        osc.type = p.wave;
        if (o.from !== undefined && p.glide) {
          osc.frequency.setValueAtTime(mtof(o.from + 12 * (p.octave ?? 0)), t);
          osc.frequency.exponentialRampToValueAtTime(freq, t + p.glide);
        } else {
          osc.frequency.value = freq;
        }
        if (copies > 1) osc.detune.value = ((i / (copies - 1)) * 2 - 1) * (p.detune ?? 10);
        osc.connect(source);
        group.push(osc);
      }
      oscs.push(...group);

      if (p.fm) {
        // A modulator bending the carrier's frequency gives the bell and tine sounds.
        const mod = start(ctx.createOscillator());
        mod.frequency.value = freq * p.fm.ratio;
        const depth = ctx.createGain();
        const swing = p.fm.index * freq * (0.6 + 0.4 * vel);
        depth.gain.setValueAtTime(swing, t);
        depth.gain.setTargetAtTime(swing * (p.fm.hold ?? 0.15), t, p.fm.decay / 3);
        mod.connect(depth);
        for (const osc of group) depth.connect(osc.frequency);
      }

      if (p.sub) {
        const osc = start(ctx.createOscillator());
        osc.frequency.value = freq / 2;
        const level = ctx.createGain();
        level.gain.value = p.sub * Math.sqrt(copies);
        osc.connect(level).connect(amp);
      }
    }

    if (p.vib) {
      const lfo = start(ctx.createOscillator());
      lfo.frequency.value = p.vib.rate;
      const depth = ctx.createGain();
      depth.gain.setValueAtTime(0, t);
      depth.gain.setTargetAtTime(p.vib.depth, t + p.vib.delay, 0.15);
      lfo.connect(depth);
      for (const osc of oscs) depth.connect(osc.detune);
    }
    return { node: amp, end: stop };
  }
}

/* ----- writing helpers shared by the songs ----- */

const NOTE_INDEX: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** 'A3' -> 57, 'Db4' -> 61, 'F#2' -> 42. */
export function note(name: string): number {
  const m = /^([A-G])([#b]?)(-?\d)$/.exec(name);
  if (!m) throw new Error(`Bad note name: ${name}`);
  return NOTE_INDEX[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0) + 12 * (Number(m[3]) + 1);
}
export const notes = (names: string): number[] => names.split(' ').map(note);

const STEP_LEVEL: Record<string, number> = { X: 1.15, x: 1, o: 0.65, '-': 0.32 };

/** Walk a 16-step pattern such as 'x...x...x.o.x...': x = hit, X = accent, o = soft, - = ghost. */
export function steps(pattern: string, fn: (beat: number, vel: number, step: number) => void): void {
  for (let i = 0; i < pattern.length; i++) {
    const vel = STEP_LEVEL[pattern[i]];
    if (vel) fn(i / 4, vel, i);
  }
}

/** A melody line: [beat, length, note name] triples, played on one patch. */
export type Line = [number, number, string][];
export function line(m: Music, p: Patch, phrase: Line, vel = 1, transpose = 0): void {
  let previous: number | undefined;
  for (const [beat, length, name] of phrase) {
    const midi = note(name) + transpose;
    m.play(p, beat, length, midi, vel, { from: previous });
    previous = midi;
  }
}

export const between = (bar: number, from: number, to: number): boolean => bar >= from && bar < to;
