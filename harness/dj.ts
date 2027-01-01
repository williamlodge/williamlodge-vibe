/* Harness for the DJ surface: a real Store, and a stand-in audio engine that behaves
   like the real one as far as the panel can tell (no sound).
   Query switches: ?real=1 uses src/audio if it is there, ?audio=none leaves ctx.audio
   unset, ?audio=unsupported reports an unsupported browser, ?reduced=1 turns on reduced motion. */
import '@fontsource/barlow-condensed/500.css';
import '@fontsource/barlow-condensed/600.css';
import '@fontsource/barlow-condensed/700.css';
import '@fontsource/dm-mono/400.css';
import '@fontsource/dm-mono/500.css';
import '@fontsource/manrope/400.css';
import '@fontsource/manrope/600.css';
import '../src/ui/kit.css';
import { Store } from '../src/core/store';
import { neutralModulation, type AppContext, type AudioAPI, type AudioFrame, type Deck, type DeckInfo, type DemoStyle } from '../src/core/contracts';
import { clamp } from '../src/core/util';
import { tickKit } from '../src/ui/kit';
import { buildDj } from '../src/ui/dj';

const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/** Plausible overview peaks: quiet intro and outro, a breakdown, a kick on every beat. */
function fakePeaks(seed: number, duration: number, bpm: number): Float32Array {
  const peaks = new Float32Array(1000);
  let n = seed;
  const random = () => ((n = (n * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  for (let i = 0; i < peaks.length; i++) {
    const at = i / peaks.length, beats = (at * duration * bpm) / 60;
    const section = at < 0.08 ? 0.35 + at * 5 : at > 0.92 ? (1 - at) * 9 : at > 0.48 && at < 0.58 ? 0.4 : 0.85;
    const kick = 1 - (beats % 1) * 0.5;
    peaks[i] = clamp(section * kick * (0.7 + random() * 0.3));
  }
  return peaks;
}

class StubDeck implements Deck {
  info: DeckInfo = {
    loaded: false, name: '', duration: 0, position: 0, playing: false, bpm: 0, rate: 1, beatOffset: 0,
    cuePoint: 0, loop: null, hotCues: [null, null, null, null], peaks: null, loading: false, error: '',
  };
  other!: StubDeck;
  constructor(private demoBpm: number) {}

  private async finish(name: string, bpm: number, duration: number): Promise<void> {
    this.eject();
    this.info.loading = true;
    await wait(600);
    Object.assign(this.info, { loading: false, loaded: true, name, bpm, duration, beatOffset: 0.12, peaks: fakePeaks(name.length * 7919 + bpm, duration, bpm || 120) });
  }
  async loadFile(file: File): Promise<void> {
    if (!file.type.startsWith('audio/') || file.size < 16) {
      this.eject();
      this.info.error = 'This file could not be read as audio.';
      throw new Error(this.info.error);
    }
    await this.finish(file.name.replace(/\.[^.]+$/, ''), this.demoBpm, 214);
  }
  loadDemo(style: DemoStyle): Promise<void> {
    return this.finish(`VIBE demo: ${style}`, style === 'ambient' ? 0 : this.demoBpm, 198);
  }
  play(): void { if (this.info.loaded) this.info.playing = true; }
  pause(): void { this.info.playing = false; }
  toggle(): void { if (this.info.playing) this.pause(); else this.play(); }
  cue(): void {
    if (this.info.playing) { this.info.position = this.info.cuePoint; this.info.playing = false; }
    else this.info.cuePoint = this.info.position;
  }
  seek(seconds: number): void { if (this.info.loaded) this.info.position = clamp(seconds, 0, this.info.duration); }
  jog(seconds: number): void { this.seek(this.info.position + seconds); }
  setRate(rate: number): void { this.info.rate = clamp(rate, 0.92, 1.08); }
  setLoop(beats: number | null): void {
    if (beats === null || !this.info.loaded) { this.info.loop = null; return; }
    const beat = this.info.bpm > 0 ? 60 / this.info.bpm : 0.5;
    this.info.loop = { start: this.info.position, end: Math.min(this.info.duration, this.info.position + beats * beat) };
  }
  hotCue(slot: number): void {
    const at = this.info.hotCues[slot];
    if (at == null) this.info.hotCues[slot] = this.info.position; else this.info.position = at;
  }
  clearHotCue(slot: number): void { this.info.hotCues[slot] = null; }
  sync(): boolean {
    const mine = this.info.bpm, theirs = this.other.info.bpm * this.other.info.rate;
    if (!(mine > 0) || !(theirs > 0)) return false;
    this.setRate(theirs / mine);
    return true;
  }
  eject(): void {
    Object.assign(this.info, { loaded: false, name: '', duration: 0, position: 0, playing: false, bpm: 0, beatOffset: 0, cuePoint: 0, loop: null, hotCues: [null, null, null, null], peaks: null, loading: false, error: '' });
  }
  tick(dt: number): void {
    const info = this.info;
    if (!info.playing) return;
    info.position += dt * info.rate;
    if (info.loop && info.position >= info.loop.end) info.position = info.loop.start + ((info.position - info.loop.end) % Math.max(0.01, info.loop.end - info.loop.start));
    if (info.position >= info.duration) { info.position = info.duration; info.playing = false; }
  }
  /** 0..1 pulse that peaks on each beat, standing in for the kick drum. */
  pulse(): number {
    const info = this.info;
    if (!info.playing) return 0;
    const beat = info.bpm > 0 ? 60 / info.bpm : 0.5;
    return 1 - ((((info.position - info.beatOffset) / beat) % 1) + 1) % 1;
  }
}

function stubAudio(store: Store, unsupported: boolean): AudioAPI {
  const a = new StubDeck(120), b = new StubDeck(124);
  a.other = b;
  b.other = a;
  const frame: AudioFrame = {
    bass: 0, mid: 0, high: 0, level: 0, beat: false, beatCount: 0, beatPhase: 0, bpm: 0,
    spectrum: new Uint8Array(64), waveform: new Uint8Array(256).fill(128), playing: false,
  };
  const meters = { left: 0, right: 0, a: 0, b: 0, clip: false };
  let status: AudioAPI['status'] = unsupported ? 'unsupported' : 'idle';
  let lastPulse = 0;
  const level = (deck: StubDeck, index: number): number => {
    const ch = store.state.mixer.channels[index], x = store.state.mixer.crossfader;
    const side = index === 0 ? Math.min(1, (1 - x) * 2) : Math.min(1, x * 2);
    return deck.info.playing && !ch.mute ? (0.45 + 0.4 * deck.pulse() + Math.random() * 0.08) * ch.gain * 2 * ch.volume * side : 0;
  };
  return {
    decks: [a, b], frame, meters,
    get status() { return status; },
    async unlock() { if (!unsupported) status = 'running'; },
    async quickPlay(style) { await a.loadDemo(style); a.play(); },
    stopAll() { a.pause(); b.pause(); },
    update(dt) {
      a.tick(dt);
      b.tick(dt);
      meters.a = clamp(level(a, 0));
      meters.b = clamp(level(b, 1));
      const sum = (level(a, 0) + level(b, 1)) * store.state.mixer.master * 1.1;
      meters.left = clamp(sum * 0.98);
      meters.right = clamp(sum * (0.9 + Math.random() * 0.1));
      meters.clip = sum > 1.02 && !store.state.mixer.limiter;
      const lead = meters.b > meters.a ? b : a, pulse = lead.pulse();
      frame.playing = a.info.playing || b.info.playing;
      frame.beat = frame.playing && pulse > lastPulse + 0.5;
      if (frame.beat) frame.beatCount++;
      lastPulse = pulse;
      frame.beatPhase = 1 - pulse;
      frame.bpm = frame.playing ? lead.info.bpm * lead.info.rate : 0;
      frame.bass = frame.playing ? pulse * pulse : 0;
      frame.mid = frame.playing ? 0.35 + Math.random() * 0.25 : 0;
      frame.high = frame.playing ? (frame.beatPhase > 0.45 && frame.beatPhase < 0.6 ? 0.8 : 0.2 + Math.random() * 0.15) : 0;
      frame.level = sum;
    },
    dispose() {},
  };
}

async function start(): Promise<void> {
  const query = new URLSearchParams(location.search);
  const store = new Store();
  store.state.ui.mode = 'dj';
  if (query.has('reduced')) store.state.quality.reducedMotion = true;
  const ctx = { store, mod: neutralModulation(), env: { haze: 0, lowFog: 0 } } as AppContext;

  const mode = query.get('audio');
  if (mode !== 'none') {
    // The real engine is another module's work; use it only if it is there and asked for.
    const real = import.meta.glob<{ createAudio(ctx: AppContext): AudioAPI }>('../src/audio/index.ts');
    const load = query.has('real') ? Object.values(real)[0] : undefined;
    ctx.audio = load ? (await load()).createAudio(ctx) : stubAudio(store, mode === 'unsupported');
  }

  const panel = buildDj(ctx);
  document.querySelector('#desk')!.append(panel.el);
  (window as any).vibe = ctx;
  (window as any).panel = panel;

  let last = performance.now();
  const loop = (now: number) => {
    requestAnimationFrame(loop);
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    ctx.audio?.update(dt, now / 1000);
    panel.update?.();
    tickKit();
  };
  requestAnimationFrame(loop);
}
void start();
