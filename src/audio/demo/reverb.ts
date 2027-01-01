/* Reverb for the demo tracks, added to the finished loop rather than inside the render.
   A convolution reverb in every offline context cost more than all the instruments together.
   This is the classic Schroeder/Moorer design (eight damped comb filters in parallel, then
   four all-pass filters, per side) run once over the reverb-send signal. Because the send is
   a loop, the reverb is first run over the end of it, so the tail of the last bar is already
   ringing when bar 1 starts and the seam stays clean. */
import type { Mix } from './render';

// Delay lengths in samples at 44.1 kHz: mutually prime, so the echoes never pile up.
const COMBS = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617];
const ALLPASSES = [556, 441, 341, 225];
const STEREO_SPREAD = 23;        // the right side is slightly longer, which is what gives width
const FEEDBACK = 0.9;            // about two seconds of decay
const DAMPING = 0.3;             // how quickly the top end of the tail dies
const PRE_DELAY = 0.012;
const WARM_UP_SECONDS = 5;
/** Sets the return level: with this, steady noise comes back about 8 dB down. */
const RETURN_GAIN = 0.018;
const CHUNK = 1 << 16;

const pause = (): Promise<void> => new Promise((resolve) => setTimeout(resolve));

class Tank {
  private readonly combs: Float32Array[];
  private readonly combAt: number[];
  private readonly combLow: number[];
  private readonly passes: Float32Array[];
  private readonly passAt: number[];

  constructor(sampleRate: number, extra: number) {
    const size = (samples: number) => new Float32Array(Math.round(((samples + extra) * sampleRate) / 44100));
    this.combs = COMBS.map(size);
    this.passes = ALLPASSES.map(size);
    this.combAt = COMBS.map(() => 0);
    this.combLow = COMBS.map(() => 0);
    this.passAt = ALLPASSES.map(() => 0);
  }

  /** Reverberate `count` samples of `input` into `output`. One filter at a time over the
      whole block, which is several times faster than one sample at a time through them all. */
  process(input: Float32Array, output: Float32Array, count: number): void {
    output.fill(0, 0, count);
    this.combs.forEach((line, c) => {
      let at = this.combAt[c], low = this.combLow[c];
      for (let i = 0; i < count; i++) {
        const echo = line[at];
        // A one-pole low-pass in the loop: each trip round loses a little more treble.
        low = echo * (1 - DAMPING) + low * DAMPING;
        line[at] = input[i] + low * FEEDBACK;
        if (++at === line.length) at = 0;
        output[i] += echo;
      }
      this.combAt[c] = at;
      this.combLow[c] = low;
    });
    this.passes.forEach((line, p) => {
      let at = this.passAt[p];
      for (let i = 0; i < count; i++) {
        const echo = line[at], dry = output[i];
        line[at] = dry + echo * 0.5;
        if (++at === line.length) at = 0;
        output[i] = echo - dry;
      }
      this.passAt[p] = at;
    });
  }
}

/** Adds the reverb of `mix.sendLeft/sendRight` to `mix.left/right`. Yields between chunks.
    The tank runs at half the sample rate: a reverb tail has nothing up there to lose, and it
    halves the work, which matters because this runs on the page's own thread. */
export async function addReverb(mix: Mix): Promise<void> {
  const { left, right, sendLeft, sendRight, sampleRate } = mix, n = left.length;
  const half = n >> 1, rate = sampleRate / 2;
  const tanks = [new Tank(rate, 0), new Tank(rate, STEREO_SPREAD)];
  const delay = Math.round(PRE_DELAY * rate);
  // Keep the rumble out of the tank: a reverberating kick drum is mud.
  const cut = 1 - Math.exp((-2 * Math.PI * 200) / rate);
  let lowLeft = 0, lowRight = 0, lastLeft = 0, lastRight = 0;
  const inLeft = new Float32Array(CHUNK), inRight = new Float32Array(CHUNK);
  const outLeft = new Float32Array(CHUNK), outRight = new Float32Array(CHUNK);

  // Positions below are in half-rate samples; j maps to the full-rate pair 2j, 2j + 1.
  const warmUp = Math.min(half, Math.round(WARM_UP_SECONDS * rate));
  for (let from = -warmUp; from < half; from += CHUNK) {
    const count = Math.min(half, from + CHUNK) - from;
    let read = (((from - delay) % half) + half) % half;
    for (let i = 0; i < count; i++) {
      const l = 0.5 * (sendLeft[2 * read] + sendLeft[2 * read + 1]), r = 0.5 * (sendRight[2 * read] + sendRight[2 * read + 1]);
      if (++read === half) read = 0;
      lowLeft += cut * (l - lowLeft);
      lowRight += cut * (r - lowRight);
      // Each side hears mostly its own send and a little of the other.
      inLeft[i] = (l - lowLeft) * 0.7 + (r - lowRight) * 0.3;
      inRight[i] = (r - lowRight) * 0.7 + (l - lowLeft) * 0.3;
    }
    tanks[0].process(inLeft, outLeft, count);
    tanks[1].process(inRight, outRight, count);
    for (let i = 0; i < count; i++) {
      const j = from + i, wetLeft = outLeft[i] * RETURN_GAIN, wetRight = outRight[i] * RETURN_GAIN;
      if (j >= 0) {
        // Back to full rate: each value, and the midpoint between it and the one before.
        const between = j === 0 ? n - 1 : 2 * j - 1;
        left[between] += 0.5 * (lastLeft + wetLeft);
        right[between] += 0.5 * (lastRight + wetRight);
        if (j === 0 && n % 2) {   // an odd-length loop has one more sample before the seam
          left[n - 2] += lastLeft;
          right[n - 2] += lastRight;
        }
        left[2 * j] += wetLeft;
        right[2 * j] += wetRight;
      }
      lastLeft = wetLeft;
      lastRight = wetRight;
    }
    await pause();
  }
}
