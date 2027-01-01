/* One deck: plays an AudioBuffer and always knows exactly where in it the playhead is. */
import type { Deck, DeckInfo, DemoStyle } from '../core/contracts';
import { clamp } from '../core/util';
import { buildPeaks, detectTempo } from './bpm';
import type { DemoTrack } from './demo';

export const MIN_RATE = 0.92, MAX_RATE = 1.08;
const MAX_FILE_BYTES = 200 * 1024 * 1024;
/** Fade applied whenever a source starts or stops, so jumps do not click. */
const FADE = 0.004;
/** Loop length per beat when the tempo is unknown. */
const FALLBACK_BEAT = 0.5;

/** What a deck needs from the engine that owns it. */
export interface DeckHost {
  unlock(): Promise<void>;
  /** The audio context and this deck's input on the mixer, or null before unlock. */
  line(index: number): { ctx: AudioContext; input: AudioNode } | null;
  other(index: number): DeckImpl;
  demo(style: DemoStyle): Promise<DemoTrack>;
}

const emptyInfo = (): DeckInfo => ({
  loaded: false, name: '', duration: 0, position: 0, playing: false, bpm: 0, rate: 1, beatOffset: 0,
  cuePoint: 0, loop: null, hotCues: [null, null, null, null], peaks: null, loading: false, error: '',
});

function decode(ctx: AudioContext, data: ArrayBuffer): Promise<AudioBuffer> {
  // The callback form works in every browser; older Safari has no promise form. Where the
  // call also returns a promise, its failure is the one already reported through `reject`.
  return new Promise((resolve, reject) => {
    const result = ctx.decodeAudioData(data, resolve, reject) as Promise<AudioBuffer> | undefined;
    result?.catch(() => {});
  });
}

export class DeckImpl implements Deck {
  readonly info: DeckInfo = emptyInfo();
  private readonly host: DeckHost;
  private readonly index: number;
  private buffer: AudioBuffer | null = null;
  private source: AudioBufferSourceNode | null = null;
  private sourceGain: GainNode | null = null;
  private grain: AudioBufferSourceNode | null = null;
  /** The playhead was at `anchorPosition` (track seconds) at context time `anchorTime`. */
  private anchorPosition = 0;
  private anchorTime = 0;
  /** Demo tracks are written to loop end to end. */
  private endless = false;
  /** Counts loads and ejects, so a slow decode cannot overwrite a newer choice. */
  private generation = 0;

  constructor(host: DeckHost, index: number) {
    this.host = host;
    this.index = index;
  }

  /* ----- position ----- */

  /** The region the source is looping over, if any. */
  private region(): { start: number; end: number } | null {
    return this.info.loop ?? (this.endless ? { start: 0, end: this.info.duration } : null);
  }

  /** Playhead in track seconds, right now. */
  private position(): number {
    const line = this.host.line(this.index);
    if (!this.source || !line) return this.anchorPosition;
    let at = this.anchorPosition + (line.ctx.currentTime - this.anchorTime) * this.info.rate;
    const loop = this.region();
    // The source jumps back by one loop length each time it reaches the loop end.
    if (loop && at >= loop.end) at = loop.start + ((at - loop.start) % (loop.end - loop.start));
    return Math.min(at, this.info.duration);
  }

  /** Fix the position as of now, before changing anything that alters how it advances. */
  private reanchor(): void {
    const line = this.host.line(this.index);
    this.anchorPosition = this.position();
    if (line) this.anchorTime = line.ctx.currentTime;
  }

  private applyLoop(): void {
    if (!this.source) return;
    const loop = this.region();
    this.source.loop = loop !== null;
    this.source.loopStart = loop?.start ?? 0;
    this.source.loopEnd = loop?.end ?? 0;
  }

  private start(position: number): void {
    const line = this.host.line(this.index);
    if (!line || !this.buffer) return;
    const { ctx } = line, now = ctx.currentTime;
    const source = ctx.createBufferSource();
    source.buffer = this.buffer;
    source.playbackRate.value = this.info.rate;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(1, now + FADE);
    source.connect(gain).connect(line.input);
    source.onended = () => {
      if (this.source !== source) return;
      // Only reached when the track runs out without a loop.
      this.release();
      this.anchorPosition = this.info.duration;
      this.info.playing = false;
    };
    this.source = source;
    this.sourceGain = gain;
    this.applyLoop();
    source.start(now, position);
    this.anchorPosition = position;
    this.anchorTime = now;
    this.info.playing = true;
  }

  /** Fade out and let go of the current source. */
  private release(): void {
    const line = this.host.line(this.index);
    if (this.source && this.sourceGain && line) {
      const now = line.ctx.currentTime;
      this.source.onended = null;
      this.sourceGain.gain.setTargetAtTime(0, now, FADE / 3);
      this.source.stop(now + FADE * 4);
    }
    this.source = null;
    this.sourceGain = null;
  }

  /** Called every frame by the engine. */
  update(): void {
    this.info.position = this.position();
  }

  /* ----- loading ----- */

  private install(buffer: AudioBuffer, name: string, bpm: number, beatOffset: number, endless: boolean): void {
    this.release();
    this.buffer = buffer;
    this.endless = endless;
    this.anchorPosition = 0;
    const channels = Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c));
    Object.assign(this.info, emptyInfo(), {
      loaded: true, name, duration: buffer.duration, bpm, beatOffset, rate: this.info.rate, peaks: buildPeaks(channels),
    });
  }

  /** Shared start and failure handling for both kinds of load. `fresh` turns false if the
      visitor has loaded something else or ejected in the meantime. */
  private async load(work: (ctx: AudioContext, fresh: () => boolean) => Promise<void>): Promise<void> {
    const generation = ++this.generation;
    const fresh = () => generation === this.generation;
    this.info.error = '';
    try {
      await this.host.unlock();
      const line = this.host.line(this.index);
      if (!line) throw new Error('This browser cannot play audio here, so the deck is unavailable.');
      this.info.loading = true;
      await work(line.ctx, fresh);
    } catch (error) {
      if (fresh()) {
        this.info.loading = false;
        this.info.error = error instanceof Error ? error.message : 'The track could not be loaded.';
      }
      throw error;
    }
  }

  loadFile(file: File): Promise<void> {
    if (file.size > MAX_FILE_BYTES) {
      const error = new Error(`"${file.name}" is larger than 200 MB, which is the most a deck will load. Try a shorter or more compressed file.`);
      this.info.error = error.message;
      return Promise.reject(error);
    }
    return this.load(async (ctx, fresh) => {
      let buffer: AudioBuffer;
      try {
        buffer = await decode(ctx, await file.arrayBuffer());
      } catch {
        throw new Error(`"${file.name}" could not be read as audio. Try an MP3, WAV, M4A, OGG or FLAC file.`);
      }
      if (!fresh()) return;
      const channels = Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c));
      const tempo = detectTempo(channels, buffer.sampleRate);
      this.install(buffer, file.name.replace(/\.[^.]+$/, ''), tempo.bpm, tempo.beatOffset, false);
    });
  }

  loadDemo(style: DemoStyle): Promise<void> {
    return this.load(async (_ctx, fresh) => {
      const track = await this.host.demo(style);
      // Demo tracks start on a beat and their tempo is known, so nothing is estimated.
      if (fresh()) this.install(track.buffer, track.name, track.bpm, 0, true);
    });
  }

  eject(): void {
    this.generation++;
    this.release();
    this.buffer = null;
    this.endless = false;
    this.anchorPosition = 0;
    Object.assign(this.info, emptyInfo(), { rate: this.info.rate });
  }

  /* ----- transport ----- */

  play(): void {
    if (!this.buffer || this.info.playing) return;
    void this.host.unlock();
    // Pressing play at the very end starts the track again.
    const from = this.anchorPosition >= this.info.duration - 0.01 ? 0 : this.anchorPosition;
    this.start(from);
  }

  pause(): void {
    if (!this.info.playing) return;
    this.reanchor();
    this.release();
    this.info.playing = false;
  }

  toggle(): void {
    if (this.info.playing) this.pause(); else this.play();
  }

  cue(): void {
    if (!this.buffer) return;
    if (this.info.playing) {
      this.pause();
      this.seek(this.info.cuePoint);
    } else {
      this.info.cuePoint = this.position();
    }
  }

  seek(seconds: number): void {
    if (!this.buffer || !Number.isFinite(seconds)) return;
    const duration = this.info.duration;
    const target = this.endless ? ((seconds % duration) + duration) % duration : clamp(seconds, 0, duration);
    const loop = this.info.loop;
    if (loop && (target < loop.start || target >= loop.end)) this.info.loop = null;
    if (this.info.playing) {
      this.release();
      this.start(target);
    } else {
      this.anchorPosition = target;
    }
  }

  jog(seconds: number): void {
    if (!this.buffer || !Number.isFinite(seconds)) return;
    this.seek(this.position() + seconds);
    if (!this.info.playing) this.scratch();
  }

  /** A short burst of sound from the new position, so dragging a stopped deck can be heard. */
  private scratch(): void {
    const line = this.host.line(this.index);
    if (!line || !this.buffer) return;
    const { ctx } = line, now = ctx.currentTime, length = 0.07;
    this.grain?.stop();
    const grain = ctx.createBufferSource();
    grain.buffer = this.buffer;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(1, now + FADE);
    gain.gain.setTargetAtTime(0, now + length - FADE * 4, FADE);
    grain.connect(gain).connect(line.input);
    grain.start(now, Math.max(0, Math.min(this.anchorPosition, this.info.duration - length)), length);
    grain.onended = () => { if (this.grain === grain) this.grain = null; };
    this.grain = grain;
  }

  setRate(rate: number): void {
    if (!Number.isFinite(rate)) return;
    this.reanchor();
    this.info.rate = clamp(rate, MIN_RATE, MAX_RATE);
    const line = this.host.line(this.index);
    if (this.source && line) this.source.playbackRate.setValueAtTime(this.info.rate, line.ctx.currentTime);
  }

  /** Seconds per beat on this track, at normal speed. */
  private beatLength(): number {
    return this.info.bpm > 0 ? 60 / this.info.bpm : FALLBACK_BEAT;
  }

  setLoop(beats: number | null): void {
    if (!this.buffer) return;
    this.reanchor();
    if (beats === null || !(beats > 0)) {
      this.info.loop = null;
    } else {
      // Changing the length of a running loop keeps its start. A new loop starts on the
      // nearest beat when the beat grid is known.
      const beat = this.beatLength(), here = this.anchorPosition;
      const snapped = this.info.bpm > 0 ? this.info.beatOffset + Math.round((here - this.info.beatOffset) / beat) * beat : here;
      const start = this.info.loop?.start ?? clamp(snapped, 0, this.info.duration);
      const end = Math.min(start + beats * beat, this.info.duration);
      if (end - start < 0.02) return;
      this.info.loop = { start, end };
    }
    this.applyLoop();
  }

  hotCue(slot: number): void {
    if (!this.buffer || !(slot in this.info.hotCues)) return;
    const saved = this.info.hotCues[slot];
    if (saved === null) this.info.hotCues[slot] = this.position();
    else this.seek(saved);
  }

  clearHotCue(slot: number): void {
    if (slot in this.info.hotCues) this.info.hotCues[slot] = null;
  }

  sync(): boolean {
    const other = this.host.other(this.index).info, mine = this.info;
    if (!(mine.bpm > 0) || !(other.bpm > 0)) return false;
    const target = other.bpm * other.rate;
    // If the tempos are an octave apart, lock to half or double time rather than give up.
    const ratios = [1, 2, 0.5].map((octave) => (target * octave) / mine.bpm);
    const ratio = ratios.reduce((best, r) => (Math.abs(Math.log(r)) < Math.abs(Math.log(best)) ? r : best));
    // Out of reach of the pitch fader: leave the deck alone and let the desk say so.
    if (ratio < MIN_RATE || ratio > MAX_RATE) return false;
    this.setRate(ratio);

    // Line the beats up: how far through a beat the other deck is, and so where we should be.
    const otherBeats = (this.host.other(this.index).position() - other.beatOffset) * (other.bpm / 60);
    const perOtherBeat = (mine.bpm * mine.rate) / target;   // 1, or 2 / 0.5 when locked an octave apart
    const wanted = otherBeats * perOtherBeat;
    const here = this.position();
    const myBeats = (here - mine.beatOffset) * (mine.bpm / 60);
    let shift = (wanted - myBeats) % 1;
    if (shift > 0.5) shift -= 1;
    if (shift < -0.5) shift += 1;
    let to = here + shift * this.beatLength();
    if (to < 0) to += this.beatLength();
    this.seek(to);
    return true;
  }
}
