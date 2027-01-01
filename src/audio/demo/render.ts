/* Turns a Song into a seamlessly looping stereo buffer.
   The song is rendered eight bars at a time, each piece in its own OfflineAudioContext that runs on
   for some bars past its last note to catch the release and echo tails. The pieces are then added together,
   and whatever rings past the end of the song is added back onto its start. That wrap is what
   makes the loop seamless: bar 1 already carries the tail of the last bar. */
import { Music, type Song } from './engine';

/** How often the render pauses to build voices, and how far past the next pause it builds. */
const STEP = 1, MARGIN = 0.02;
const PIECE_BARS = 8;
/** Long enough for the longest note, its release and its echoes to die away. */
const TAIL_BARS = 4;

/** The dry stereo mix, and the stereo signal that is to be sent through the reverb. */
export interface Mix { left: Float32Array; right: Float32Array; sendLeft: Float32Array; sendRight: Float32Array; sampleRate: number }

export async function renderSong(song: Song, sampleRate: number): Promise<Mix> {
  // A whole number of samples per loop. The beat length is derived from it, so the beat grid
  // is exact and the tempo is the nominal one to within a millionth.
  const length = Math.round(((song.bars * 4 * 60) / song.bpm) * sampleRate);
  const spb = length / sampleRate / (song.bars * 4);
  const tracks = [0, 1, 2, 3].map(() => new Float32Array(length));

  const segment = async (firstBar: number, bars: number): Promise<void> => {
    // Rounded down, so nothing in the segment is ever scheduled before its context starts.
    const start = Math.floor(firstBar * 4 * spb * sampleRate);
    const frames = Math.ceil((bars + TAIL_BARS) * 4 * spb * sampleRate);
    const ctx = new OfflineAudioContext(4, frames, sampleRate);
    const m = new Music(ctx, song, spb, start / sampleRate, firstBar, bars + TAIL_BARS);
    for (let b = firstBar; b < firstBar + bars; b++) {
      m.bar = b;
      song.bar(b, m);
    }
    if (typeof ctx.suspend === 'function') {
      // Pause the render once a second to build the voices for the next second. Each pause needs a
      // turn on the main thread, which is busy drawing, so fewer pauses means a faster start.
      m.flush(0, STEP + MARGIN);
      for (let at = STEP; at < frames / sampleRate - STEP; at += STEP) {
        void ctx.suspend(at).then(() => { m.flush(at, at + STEP + MARGIN); void ctx.resume(); });
      }
    } else {
      m.flush(0, Infinity);   // a browser that cannot pause an offline render gets everything up front
    }
    const out = await ctx.startRendering();
    tracks.forEach((track, channel) => {
      const data = out.getChannelData(channel);
      for (let i = 0, at = start; i < frames; i++, at++) {
        if (at >= length) at -= length;
        track[at] += data[i];
      }
    });
  };

  // Rendering happens off the main thread, so a few pieces can run side by side. Short
  // pieces keep the workers evenly loaded: a chorus takes far longer than an intro.
  const queue: number[] = [];
  for (let b = 0; b < song.bars; b += PIECE_BARS) queue.push(b);
  const workers = Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 1));
  await Promise.all(Array.from({ length: workers }, async () => {
    for (let next = queue.shift(); next !== undefined; next = queue.shift()) await segment(next, Math.min(PIECE_BARS, song.bars - next));
  }));
  return { left: tracks[0], right: tracks[1], sendLeft: tracks[2], sendRight: tracks[3], sampleRate };
}
