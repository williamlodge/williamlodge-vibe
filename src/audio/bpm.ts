/* Offline analysis of a loaded track: overview peaks, tempo and the position of the first beat.
   Pure arithmetic on sample arrays, no Web Audio. */

export interface Tempo { bpm: number; beatOffset: number; confidence: number }

const ENVELOPE_RATE = 400;        // onset envelope frames per second
const ANALYSE_SECONDS = 100;
const MIN_BPM = 70, MAX_BPM = 180;
/** Below this the track has no steady pulse we would stake a beat grid on. */
const MIN_CONFIDENCE = 0.3;
/** RMS of the onset envelope (natural-log units of energy rise per frame) below which there are no real hits. */
const MIN_ONSET_STRENGTH = 0.1;

/** Largest absolute sample in each of `points` equal slices, 0..1. */
export function buildPeaks(channels: Float32Array[], points = 1000): Float32Array {
  const peaks = new Float32Array(points);
  const length = channels[0]?.length ?? 0;
  const slice = length / points;
  // Looking at every sample of a long track is wasted work for a 1000-point overview.
  const stride = Math.max(1, Math.floor(slice / 256));
  for (let p = 0; p < points; p++) {
    const from = Math.floor(p * slice), to = Math.min(length, Math.floor((p + 1) * slice));
    let peak = 0;
    for (const data of channels) {
      for (let i = from; i < to; i += stride) {
        const v = Math.abs(data[i]);
        if (v > peak) peak = v;
      }
    }
    peaks[p] = Math.min(1, peak);
  }
  return peaks;
}

/** Autocorrelation of `x` at one lag. */
function correlate(x: Float32Array, lag: number): number {
  let sum = 0;
  for (let i = 0, n = x.length - lag; i < n; i++) sum += x[i] * x[i + lag];
  return sum;
}

/** Position of the true maximum near index `i`, from the parabola through its neighbours. */
function parabolic(before: number, at: number, after: number): number {
  const curve = before - 2 * at + after;
  return curve < 0 ? (0.5 * (before - after)) / curve : 0;
}

/** Rising energy on a log scale: large where a note or drum starts. The energy is first
    averaged over 20 ms, or a held bass note would register as a stream of tiny onsets
    (its own waveform beating against the frame rate). */
function onsets(energy: Float32Array): Float32Array {
  const width = Math.round(0.02 * ENVELOPE_RATE);
  let mean = 0;
  for (const e of energy) mean += e;
  mean = mean / energy.length || 1;
  const out = new Float32Array(energy.length);
  let window = 0, previous = 0;
  for (let i = 0; i < energy.length; i++) {
    window += energy[i] - (i >= width ? energy[i - width] : 0);
    const now = Math.log(1 + (100 * window) / (width * mean));
    if (i > 0) out[i] = Math.max(0, now - previous);
    previous = now;
  }
  return out;
}

export function detectTempo(channels: Float32Array[], sampleRate: number): Tempo {
  const unknown: Tempo = { bpm: 0, beatOffset: 0, confidence: 0 };
  const total = channels[0]?.length ?? 0;
  const hop = Math.round(sampleRate / ENVELOPE_RATE);
  const rate = sampleRate / hop;
  // Skip the intro of a long track: the middle has the steadiest beat.
  const span = Math.min(total, Math.floor(ANALYSE_SECONDS * sampleRate));
  const first = Math.min(Math.floor(total * 0.2), total - span);
  const frames = Math.floor(span / hop);
  if (frames < rate * 8) return unknown;

  // Energy per frame in three bands: the bass (where the kick lives), the top (hats and
  // shakers, which carry the pulse in quieter music) and everything together.
  const low = new Float32Array(frames), high = new Float32Array(frames), full = new Float32Array(frames);
  const kLow = 1 - Math.exp((-2 * Math.PI * 180) / sampleRate), kHigh = 1 - Math.exp((-2 * Math.PI * 4000) / sampleRate);
  const a = channels[0], b = channels[1] ?? channels[0];
  let lp1 = 0, lp2 = 0, body = 0;
  for (let f = 0, i = first; f < frames; f++) {
    let eLow = 0, eHigh = 0, eFull = 0;
    for (let j = 0; j < hop; j++, i++) {
      const x = 0.5 * (a[i] + b[i]);
      lp1 += kLow * (x - lp1);
      lp2 += kLow * (lp1 - lp2);
      body += kHigh * (x - body);
      eLow += lp2 * lp2;
      eHigh += (x - body) * (x - body);
      eFull += x * x;
    }
    low[f] = eLow;
    high[f] = eHigh;
    full[f] = eFull;
  }
  const lowOnsets = onsets(low), highOnsets = onsets(high), fullOnsets = onsets(full);
  const env = new Float32Array(frames);
  let mean = 0;
  for (let i = 0; i < frames; i++) { env[i] = lowOnsets[i] + 0.5 * highOnsets[i] + 0.5 * fullOnsets[i]; mean += env[i]; }
  mean /= frames;
  for (let i = 0; i < frames; i++) env[i] -= mean;
  const power = correlate(env, 0);
  // Real onsets are jumps in level. A drone or a slow swell has none to speak of, however
  // regular it is.
  if (Math.sqrt(power / frames) < MIN_ONSET_STRENGTH) return unknown;

  // Coarse search at half the frame rate. Each beat length is scored by how well the
  // envelope repeats after one, two, four and eight beats: the true beat of music in 4/4
  // does well at all of them, where an echo time or a dotted rhythm only does at some.
  const coarse = new Float32Array(frames >> 1);
  for (let i = 0; i < coarse.length; i++) coarse[i] = env[2 * i] + env[2 * i + 1];
  const coarseRate = rate / 2, coarsePower = correlate(coarse, 0) / coarse.length;
  const minLag = Math.floor((coarseRate * 60) / MAX_BPM), maxLag = Math.ceil((coarseRate * 60) / MIN_BPM);
  const acf = new Float32Array(Math.min(maxLag * 8 + 1, coarse.length >> 1));
  for (let lag = minLag; lag < acf.length; lag++) acf[lag] = correlate(coarse, lag) / (coarse.length - lag) / coarsePower;
  // A whole-frame lag is a rounded beat length, and the rounding error grows with every
  // multiple, so look for the peak a few frames either side of each one.
  const peakNear = (lag: number, reach: number): number => {
    let top = 0;
    for (let i = Math.max(minLag, lag - reach); i <= Math.min(acf.length - 1, lag + reach); i++) if (acf[i] > top) top = acf[i];
    return top;
  };
  const score = (lag: number): number => acf[lag] + peakNear(lag * 2, 1) + peakNear(lag * 4, 2) + 0.5 * peakNear(lag * 8, 4);
  let best = minLag;
  for (let lag = minLag; lag <= maxLag; lag++) if (score(lag) > score(best)) best = lag;

  // Half and double time score almost alike. Prefer the reading between 90 and 150 BPM
  // when there is one and it is nearly as good.
  const inRange = (lag: number): boolean => { const t = (coarseRate * 60) / lag; return t >= 90 && t <= 150; };
  if (!inRange(best)) {
    for (const other of [best * 2, Math.round(best / 2)]) {
      if (other >= minLag && other <= maxLag && inRange(other) && score(other) > 0.6 * score(best)) { best = other; break; }
    }
  }
  const confidence = score(best) / 3.5;
  if (confidence < MIN_CONFIDENCE) return { ...unknown, confidence };

  // Refine the beat length at the full frame rate by following the correlation peak out
  // to many beats: an error too small to see after one beat is obvious after sixty-four.
  let period = best * 2;
  for (let beats = 1; beats * period < frames / 3 && beats <= 64; beats *= 2) {
    // The first steps look further afield, because the starting estimate is the roughest.
    const reach = beats <= 2 ? 6 : 4;
    const centre = Math.round(beats * period);
    let top = centre, topValue = -Infinity;
    const near: number[] = [];
    for (let lag = centre - reach; lag <= centre + reach; lag++) {
      const value = correlate(env, lag);
      near.push(value);
      if (value > topValue) { topValue = value; top = lag; }
    }
    const at = top - centre + reach;
    if (at === 0 || at === 2 * reach) break;   // the peak wandered off: keep what we have
    period = (top + parabolic(near[at - 1], near[at], near[at + 1])) / beats;
  }
  let bpm = (rate * 60) / period;
  // Nearly all produced music is at a whole-number tempo.
  bpm = Math.abs(bpm - Math.round(bpm)) < 0.06 ? Math.round(bpm) : Math.round(bpm * 100) / 100;
  period = (rate * 60) / bpm;

  // Phase, in two steps. First find where in the beat the bass energy sits: kick drums
  // land on the beat far more often than off it, whereas onsets alone are easily fooled by
  // a busy off-beat. Then, close to that, find the exact frame where the onsets line up.
  const comb = (data: Float32Array, phase: number, width: number): number => {
    let sum = 0;
    for (let at = phase; at < frames - width; at += period) {
      const i = Math.round(at);
      for (let w = 0; w < width; w++) sum += data[i + w];
    }
    return sum;
  };
  const slots = Math.ceil(period);
  const window = Math.round(0.04 * rate);
  let rough = 0, roughValue = -Infinity;
  for (let phase = 0; phase < slots; phase++) {
    const value = comb(low, phase, window);
    if (value > roughValue) { roughValue = value; rough = phase; }
  }
  const reach = Math.round(0.035 * rate);
  const fit = (offset: number): number => comb(env, (((rough + offset) % period) + period) % period, 1);
  let fine = -reach;
  for (let offset = -reach; offset <= Math.round(0.01 * rate); offset++) if (fit(offset) > fit(fine)) fine = offset;
  const exact = rough + fine + parabolic(fit(fine - 1), fit(fine), fit(fine + 1));
  const beatLength = 60 / bpm;
  const seconds = first / sampleRate + (exact * hop) / sampleRate;
  const beatOffset = ((seconds % beatLength) + beatLength) % beatLength;
  return { bpm, beatOffset, confidence };
}
