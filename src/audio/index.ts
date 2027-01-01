/* The sound of VIBE: two decks, a mixer, effects, seven demo tracks and the analysis that
   drives the lights. No audio context exists until unlock() is called from a click or key. */
import type { AppContext, AudioAPI, DemoStyle } from '../core/contracts';
import { clamp } from '../core/util';
import { Analysis, FFT_SIZE } from './analysis';
import { DeckImpl, type DeckHost } from './deck';
import { demoTrack } from './demo';
import { Mixer } from './mixer';

/** The bottom of the meters, in dB below full scale. */
const METER_RANGE_DB = 48;
/** Meter fall rate, as a fraction of the whole scale per second. */
const METER_FALL = 0.45;
const CLIP_HOLD_SECONDS = 1;

/** Peak level as a meter position: 1 is full scale, 0 is 48 dB below it or quieter. */
const meterPosition = (peak: number): number => (peak > 0 ? clamp(1 + (20 * Math.log10(peak)) / METER_RANGE_DB) : 0);

export function createAudio(app: AppContext): AudioAPI {
  const Context: typeof AudioContext | undefined = window.AudioContext ?? (window as any).webkitAudioContext;
  let graph: { ctx: AudioContext; mixer: Mixer } | null = null;
  const analysis = new Analysis();
  const scratch = new Float32Array(FFT_SIZE);
  const meters = { left: 0, right: 0, a: 0, b: 0, clip: false };
  let clipHold = 0;

  const host: DeckHost = {
    unlock: () => api.unlock(),
    line: (index) => (graph ? { ctx: graph.ctx, input: graph.mixer.strips[index].input } : null),
    other: (index) => decks[1 - index],
    demo: (style) => {
      if (!graph) throw new Error('Audio has not been started yet.');
      return demoTrack(style, graph.ctx);
    },
  };
  const decks: [DeckImpl, DeckImpl] = [new DeckImpl(host, 0), new DeckImpl(host, 1)];

  const peak = (node: AnalyserNode): number => {
    node.getFloatTimeDomainData(scratch);
    let top = 0;
    for (let i = 0; i < scratch.length; i++) {
      const v = Math.abs(scratch[i]);
      if (v > top) top = v;
    }
    return top;
  };
  const ballistic = (now: number, was: number, dt: number): number => Math.max(meterPosition(now), was - METER_FALL * dt);

  const api: AudioAPI = {
    decks,
    frame: analysis.frame,
    meters,

    get status() {
      if (!Context) return 'unsupported';
      if (!graph) return 'idle';
      return graph.ctx.state === 'running' ? 'running' : 'suspended';
    },

    async unlock() {
      if (!Context) return;
      // Creating the context happens before the first await, so it is still inside the
      // click or key press that called us.
      if (!graph) {
        const ctx = new Context({ latencyHint: 'interactive' });
        const mixer = new Mixer(ctx);
        mixer.analyser.fftSize = FFT_SIZE;
        mixer.analyser.smoothingTimeConstant = 0;
        graph = { ctx, mixer };
      }
      if (graph.ctx.state !== 'running') {
        try { await graph.ctx.resume(); } catch { /* the browser will allow it on a later gesture */ }
      }
    },

    async quickPlay(style: DemoStyle) {
      await api.unlock();
      if (!graph) return;
      // One press has to make sound. If the crossfader was left over on an idle deck B,
      // bring it back to the centre.
      if (!decks[1].info.playing && app.store.state.mixer.crossfader > 0.5) app.store.set('mixer.crossfader', 0.5);
      await decks[0].loadDemo(style);
      decks[0].play();
    },

    stopAll() {
      for (const deck of decks) deck.pause();
    },

    update(dt) {
      for (const deck of decks) deck.update();
      if (!graph) return;
      const { ctx, mixer } = graph, state = app.store.state;
      mixer.apply(state, analysis.frame.bpm);

      const left = peak(mixer.meterLeft), right = peak(mixer.meterRight);
      meters.left = ballistic(left, meters.left, dt);
      meters.right = ballistic(right, meters.right, dt);
      meters.a = ballistic(peak(mixer.strips[0].meter), meters.a, dt);
      meters.b = ballistic(peak(mixer.strips[1].meter), meters.b, dt);
      clipHold = left > 1 || right > 1 ? CLIP_HOLD_SECONDS : clipHold - dt;
      meters.clip = clipHold > 0;

      // Tempo and beat grid come from whichever playing deck is loudest in the mix and has
      // a grid. The grid is read where the listener is, which is the playhead less the time
      // the sound takes to leave the speakers.
      let tempo = 0, gridPhase = -1, loudest = -1;
      const latency = ctx.outputLatency || ctx.baseLatency || 0;
      decks.forEach((deck, i) => {
        const info = deck.info, level = mixer.strips[i].level;
        if (info.playing && info.bpm > 0 && level > loudest) {
          loudest = level;
          tempo = info.bpm * info.rate;
          const beats = ((info.position - latency * info.rate - info.beatOffset) * info.bpm) / 60;
          gridPhase = beats - Math.floor(beats);
        }
      });
      const playing = decks[0].info.playing || decks[1].info.playing;
      analysis.update(dt, mixer.analyser, ctx.sampleRate, playing, tempo, gridPhase, state.react?.crossover ?? 0.5);
    },

    dispose() {
      for (const deck of decks) deck.eject();
      void graph?.ctx.close();
      graph = null;
    },
  };
  return api;
}
