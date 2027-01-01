/* Master bus for the demo tracks: gentle glue compression, a common loudness, and a soft
   ceiling. Done in plain arithmetic rather than with a DynamicsCompressorNode because that
   node delays the signal by a few milliseconds, which would shift the beat grid, and because
   here the compressor can be warmed up on the end of the loop so the seam stays clean. */
import type { Mix } from './render';

/** Every track is brought to this RMS level so the styles sit at a similar loudness. */
const TARGET_RMS_DB = -15.5;
const CEILING = 0.891;           // -1 dBFS
const KNEE = 0.62;               // the soft clipper is transparent below this
const THRESHOLD_DB = -9;         // relative to the normalised mix
const RATIO = 2.2;
const ATTACK = 0.012, RELEASE = 0.16;
const CHUNK = 1 << 19;

const pause = (): Promise<void> => new Promise((resolve) => setTimeout(resolve));

function rms(mix: Mix): number {
  let sum = 0;
  for (let i = 0; i < mix.left.length; i++) sum += mix.left[i] * mix.left[i] + mix.right[i] * mix.right[i];
  return Math.sqrt(sum / (2 * mix.left.length));
}

function scale(mix: Mix, gain: number): void {
  for (let i = 0; i < mix.left.length; i++) { mix.left[i] *= gain; mix.right[i] *= gain; }
}

/** Processes the mix in place. Yields between chunks so the page keeps drawing. */
export async function master(mix: Mix): Promise<void> {
  const { left, right, sampleRate } = mix, n = left.length;
  scale(mix, 10 ** ((TARGET_RMS_DB - 3) / 20) / rms(mix));
  await pause();

  // Feed-forward compressor, both channels sharing one gain so the image does not wander.
  const attack = 1 - Math.exp(-1 / (ATTACK * sampleRate)), release = 1 - Math.exp(-1 / (RELEASE * sampleRate));
  const threshold = 10 ** (THRESHOLD_DB / 20), slope = 1 / RATIO - 1;
  let env = 0;
  const detect = (i: number): void => {
    const level = Math.max(Math.abs(left[i]), Math.abs(right[i]));
    env += (level > env ? attack : release) * (level - env);
  };
  // Run the detector over the last second first, so its state at sample 0 is the state it
  // will be in when the loop comes round again.
  for (let i = Math.max(0, n - sampleRate); i < n; i++) detect(i);
  for (let from = 0; from < n; from += CHUNK) {
    const to = Math.min(n, from + CHUNK);
    for (let i = from; i < to; i++) {
      detect(i);
      if (env > threshold) {
        const gain = (env / threshold) ** slope;
        left[i] *= gain;
        right[i] *= gain;
      }
    }
    await pause();
  }

  scale(mix, 10 ** (TARGET_RMS_DB / 20) / rms(mix));
  await pause();

  // Soft ceiling: peaks above the knee are rounded off and can never pass -1 dBFS.
  const room = CEILING - KNEE;
  const clip = (x: number): number => {
    const mag = Math.abs(x);
    return mag <= KNEE ? x : Math.sign(x) * (KNEE + room * Math.tanh((mag - KNEE) / room));
  };
  for (let i = 0; i < n; i++) { left[i] = clip(left[i]); right[i] = clip(right[i]); }
}
