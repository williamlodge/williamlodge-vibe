/* Turns the mix into the numbers the lights follow: band levels, spectrum, waveform and beats.
   Everything works in decibels, because that is how loudness is heard, and nothing here
   allocates after construction. */
import type { AudioFrame } from '../core/contracts';
import { clamp } from '../core/util';

export const FFT_SIZE = 2048;
const BINS = FFT_SIZE / 2;
const BANDS = 64, WAVE_POINTS = 256;
const SPECTRUM_LOW_HZ = 40, SPECTRUM_HIGH_HZ = 16000;
const FLOOR_DB = -100;

/** Loudness of the mix, as this analyser measures it, with one demo track playing and the
    mixer at its defaults. The automatic gain steers whatever is playing towards it. */
const REFERENCE_DB = -31;
const GAIN_RANGE_DB = 12;
/** Where the middle of each 0..1 range sits relative to the loudness, and how many dB the
    range covers. Measured on the demo tracks so that each value hovers around the middle:
    the top end of music carries far less energy than the bass, and swings far more. */
const RANGE = {
  level: { centre: -4, span: 30 },
  bass: { centre: -7, span: 32 },
  mid: { centre: -9, span: 28 },
  high: { centre: -22, span: 36 },
};
const SPECTRUM_FLOOR_DB = -66, SPECTRUM_SPAN_DB = 48;
/** Tilt applied across the spectrum display so the top end is as visible as the bass. */
const TILT_DB_PER_OCTAVE = 4.5, TILT_PIVOT_HZ = 100;

const toDb = (power: number): number => (power > 1e-10 ? 10 * Math.log10(power) : FLOOR_DB);

/** Keeps the beat. When the playing deck has a beat grid the beats come straight from the
    playhead, which is exact. Otherwise they are found by ear: sudden rises in bass energy,
    with a clock that free-runs at the tempo between them. */
class BeatClock {
  beat = false;
  count = 0;
  phase = 0;
  bpm = 0;
  private readonly recent = new Float32Array(48);   // recent onset strengths, for the threshold
  private recentAt = 0;
  private readonly gaps = new Float32Array(9);      // recent times between onsets
  private readonly sorted = new Float32Array(9);
  private gapCount = 0;
  private sinceOnset = 10;
  private lastBass = FLOOR_DB;
  private lastRest = FLOOR_DB;
  private wasPlaying = false;
  /** Onset energy that has landed near the beat and near the half-beat, to catch a clock
      that has locked onto the off-beat. */
  private onBeat = 0;
  private offBeat = 0;

  /** @param gridPhase position within the beat from the deck's beat grid, or -1 if there is none */
  update(dt: number, bassDb: number, restDb: number, playing: boolean, knownBpm: number, gridPhase: number): void {
    this.beat = false;
    // Onset strength: how many dB the bass (and, less so, everything else) rose this frame.
    const rise = Math.max(0, bassDb - this.lastBass) + 0.4 * Math.max(0, restDb - this.lastRest);
    this.lastBass = bassDb;
    this.lastRest = restDb;
    if (!playing) {
      this.wasPlaying = false;
      this.phase = 0;
      this.bpm = 0;
      return;
    }
    if (!this.wasPlaying) {
      this.wasPlaying = true;
      this.count = 0;
      this.phase = gridPhase >= 0 ? gridPhase : 0;
      this.gapCount = 0;
      this.sinceOnset = 10;
      this.onBeat = this.offBeat = 0;
    }

    if (gridPhase >= 0) {
      // A beat has passed when the position within the beat wraps round.
      this.beat = gridPhase < this.phase - 0.5;
      this.phase = gridPhase;
      this.bpm = knownBpm;
    } else {
      this.listen(dt, rise, bassDb);
    }
    if (this.beat) this.count++;
  }

  private listen(dt: number, rise: number, bassDb: number): void {
    this.sinceOnset += dt;
    let mean = 0, square = 0;
    for (const v of this.recent) { mean += v; square += v * v; }
    mean /= this.recent.length;
    const spread = Math.sqrt(Math.max(0, square / this.recent.length - mean * mean));
    this.recent[this.recentAt] = rise;
    this.recentAt = (this.recentAt + 1) % this.recent.length;
    // A hit has to stand well clear of what has just been happening, and cannot follow another
    // within a quarter of a second (faster than that is a roll, not a beat).
    const onset = rise > Math.max(3, mean + 1.6 * spread) && this.sinceOnset > 0.25 && bassDb > -80;
    if (onset) {
      if (this.sinceOnset < 1.5) {
        this.gaps[this.gapCount % this.gaps.length] = this.sinceOnset;
        this.gapCount++;
      }
      this.sinceOnset = 0;
    }

    this.bpm = this.estimate();
    if (this.bpm <= 0) {
      // No tempo yet: every hit is a beat.
      this.phase = Math.min(0.999, this.phase + dt * 2);
      if (onset) { this.phase = 0; this.beat = true; }
      return;
    }
    // Free-run at the tempo, and let real hits pull the clock into line.
    this.phase += (dt * this.bpm) / 60;
    if (onset) {
      if (this.phase > 0.7) {
        this.phase = 0;              // the hit came just before the clock: it is the beat
        this.beat = true;
      } else if (this.phase < 0.3) {
        this.phase *= 0.5;           // the clock had just called it: ease back
      }                              // anything in between is syncopation, not the beat
    }
    if (this.phase >= 1) {
      this.phase -= Math.floor(this.phase);
      this.beat = true;
    }
    // If more is happening half-way between our beats than on them, we are on the off-beat.
    const decay = Math.exp(-dt / 4);
    const fromBeat = Math.min(this.phase, 1 - this.phase);
    this.onBeat = this.onBeat * decay + (fromBeat < 0.15 ? rise : 0);
    this.offBeat = this.offBeat * decay + (fromBeat > 0.35 ? rise : 0);
    if (this.offBeat > 1.5 * this.onBeat && this.offBeat > 60) {
      this.phase = (this.phase + 0.5) % 1;
      [this.onBeat, this.offBeat] = [this.offBeat, this.onBeat];
    }
  }

  /** Tempo from the median gap between recent onsets, folded into 70..180 BPM. */
  private estimate(): number {
    const n = Math.min(this.gapCount, this.gaps.length);
    if (n < 5) return 0;
    this.sorted.set(this.gaps);
    const gaps = this.sorted.subarray(0, n).sort();
    let bpm = 60 / gaps[n >> 1];
    while (bpm < 70) bpm *= 2;
    while (bpm > 180) bpm /= 2;
    return Math.round(bpm);
  }
}

export class Analysis {
  readonly frame: AudioFrame = {
    bass: 0, mid: 0, high: 0, level: 0, beat: false, beatCount: 0, beatPhase: 0, bpm: 0,
    spectrum: new Uint8Array(BANDS), waveform: new Uint8Array(WAVE_POINTS).fill(128), playing: false,
  };
  private readonly decibels = new Float32Array(BINS);
  private readonly power = new Float32Array(BINS);
  private readonly samples = new Float32Array(FFT_SIZE);
  private readonly clock = new BeatClock();
  /** Slow-moving measure of how loud the mix is, for the automatic gain. */
  private loudness = REFERENCE_DB;

  /** Sum of bin powers between two frequencies. */
  private sum(fromHz: number, toHz: number, hzPerBin: number): number {
    const from = Math.max(1, Math.round(fromHz / hzPerBin)), to = Math.min(BINS - 1, Math.round(toHz / hzPerBin));
    let total = 0;
    for (let i = from; i <= to; i++) total += this.power[i];
    return total;
  }

  /**
   * @param crossover `react.crossover`: 0.5 leaves the band edges at 150 Hz and 2.5 kHz,
   *                  lower or higher moves both by up to an octave.
   * @param knownBpm  tempo of the deck that is playing, or 0
   * @param gridPhase where that deck is within its beat (0..1), or -1 without a beat grid
   */
  update(dt: number, node: AnalyserNode, sampleRate: number, playing: boolean, knownBpm: number, gridPhase: number, crossover: number): void {
    const frame = this.frame, { decibels, power, samples } = this;
    const hzPerBin = sampleRate / FFT_SIZE;
    node.getFloatFrequencyData(decibels);
    node.getFloatTimeDomainData(samples);
    for (let i = 0; i < BINS; i++) power[i] = decibels[i] > FLOOR_DB ? 10 ** (decibels[i] / 10) : 0;

    const shift = 2 ** ((clamp(crossover) - 0.5) * 2);
    const lowEdge = 150 * shift, highEdge = 2500 * shift;
    const bass = this.sum(30, lowEdge, hzPerBin), mid = this.sum(lowEdge, highEdge, hzPerBin), high = this.sum(highEdge, 16000, hzPerBin);
    const bassDb = toDb(bass), totalDb = toDb(bass + mid + high);

    // Automatic gain: follow the loudness quickly upwards and slowly downwards, and only
    // while there is something to hear, so silence is not turned up into noise.
    if (totalDb > -75) this.loudness += (totalDb - this.loudness) * (1 - Math.exp(-dt / (totalDb > this.loudness ? 0.6 : 5)));
    const gain = clamp(REFERENCE_DB - this.loudness, -GAIN_RANGE_DB, GAIN_RANGE_DB);
    const scale = (db: number, range: { centre: number; span: number }): number =>
      clamp(0.5 + (db + gain - REFERENCE_DB - range.centre) / range.span);
    frame.bass = scale(bassDb, RANGE.bass);
    frame.mid = scale(toDb(mid), RANGE.mid);
    frame.high = scale(toDb(high), RANGE.high);
    frame.level = scale(totalDb, RANGE.level);

    // Spectrum: 64 bands, evenly spaced in pitch. Each shows its strongest bin; in the bass,
    // where a band is narrower than a bin, it reads between the two nearest bins instead.
    // Bars jump up at once and fall back steadily, like a hardware analyser.
    const fall = 255 * dt * 1.6;
    for (let b = 0; b < BANDS; b++) {
      const from = (SPECTRUM_LOW_HZ * (SPECTRUM_HIGH_HZ / SPECTRUM_LOW_HZ) ** (b / BANDS)) / hzPerBin;
      const to = (SPECTRUM_LOW_HZ * (SPECTRUM_HIGH_HZ / SPECTRUM_LOW_HZ) ** ((b + 1) / BANDS)) / hzPerBin;
      let db: number;
      if (to - from < 1) {
        const centre = Math.min(BINS - 2, (from + to) / 2), i = Math.floor(centre);
        db = Math.max(FLOOR_DB, decibels[i]) + (Math.max(FLOOR_DB, decibels[i + 1]) - Math.max(FLOOR_DB, decibels[i])) * (centre - i);
      } else {
        db = FLOOR_DB;
        for (let i = Math.ceil(from), end = Math.min(BINS - 1, Math.floor(to)); i <= end; i++) if (decibels[i] > db) db = decibels[i];
      }
      const tilt = TILT_DB_PER_OCTAVE * Math.log2((from * hzPerBin) / TILT_PIVOT_HZ);
      const value = 255 * clamp((db + gain + tilt - SPECTRUM_FLOOR_DB) / SPECTRUM_SPAN_DB);
      frame.spectrum[b] = Math.max(value, frame.spectrum[b] - fall);
    }

    // Waveform: the most recent 256 x 4 samples, so one full cycle of the deepest bass fits.
    const step = 4, start = FFT_SIZE - WAVE_POINTS * step;
    const boost = 10 ** (gain / 20) * 2;
    for (let i = 0; i < WAVE_POINTS; i++) frame.waveform[i] = 128 + 127 * clamp(samples[start + i * step] * boost, -1, 1);

    this.clock.update(dt, bassDb, toDb(mid + high), playing, knownBpm, gridPhase);
    frame.beat = this.clock.beat;
    frame.beatCount = this.clock.count;
    frame.beatPhase = this.clock.phase;
    frame.bpm = this.clock.bpm;
    frame.playing = playing;
  }
}
