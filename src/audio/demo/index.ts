/* The seven demo tracks. Each is rendered the first time it is asked for and then kept. */
import type { DemoStyle } from '../../core/contracts';
import type { Song } from './engine';
import { renderSong } from './render';
import { master } from './master';
import { addReverb } from './reverb';
import { disco } from './disco';
import { funk } from './funk';
import { house } from './house';
import { electronic } from './electronic';
import { ambient } from './ambient';
import { lounge } from './lounge';
import { synthwave } from './synthwave';

export const SONGS: Record<DemoStyle, Song> = { disco, funk, house, electronic, ambient, lounge, synthwave };

export interface DemoTrack { buffer: AudioBuffer; name: string; bpm: number }

/** A rendered track is tens of megabytes, so only the most recently used few are kept.
    A track that has been dropped is simply rendered again. */
const KEEP = 4;
const cache = new Map<DemoStyle, Promise<DemoTrack>>();
let cacheRate = 0;

async function build(style: DemoStyle, ctx: BaseAudioContext): Promise<DemoTrack> {
  const song = SONGS[style];
  const mix = await renderSong(song, ctx.sampleRate);
  await addReverb(mix);
  await master(mix);
  const buffer = ctx.createBuffer(2, mix.left.length, ctx.sampleRate);
  buffer.copyToChannel(mix.left as Float32Array<ArrayBuffer>, 0);
  buffer.copyToChannel(mix.right as Float32Array<ArrayBuffer>, 1);
  const label = style[0].toUpperCase() + style.slice(1);
  return { buffer, name: `${song.title} (${label} demo)`, bpm: song.bpm };
}

/** The finished track for a style, at the sample rate of `ctx`. */
export function demoTrack(style: DemoStyle, ctx: BaseAudioContext): Promise<DemoTrack> {
  if (ctx.sampleRate !== cacheRate) cache.clear();
  cacheRate = ctx.sampleRate;
  let track = cache.get(style);
  cache.delete(style);
  if (!track) {
    track = build(style, ctx);
    track.catch(() => cache.delete(style));
  }
  cache.set(style, track);   // most recently used goes to the back
  if (cache.size > KEEP) cache.delete(cache.keys().next().value!);
  return track;
}
