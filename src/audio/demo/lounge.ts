/* "Velvet Hour": bossa-flavoured lounge in C, 92 BPM, 48 bars.
   Electric piano comping through jazz changes, a soft two-feel bass, cross-stick clave,
   shaker, and a vibraphone tune, with nylon-style plucks and strings joining later.
   Intro 0-7, tune 8-31, breakdown 32-39, last chorus 40-47. */
import { between, line, note, notes, steps, type Line, type Patch, type Song } from './engine';

interface Change { root: number; tones: number[]; fifth: number }
const ch = (root: string, tones: string, fifth = 7): Change => ({ root: note(root), tones: notes(tones), fifth });
const Dm9 = ch('D2', 'F3 A3 C4 E4'), G13 = ch('G1', 'F3 A3 B3 E4'), Cmaj9 = ch('C2', 'E3 G3 B3 D4');
const A7alt = ch('A1', 'G3 B3 C#4 F4', 8), Em7 = ch('E2', 'G3 B3 D4 E4'), A7 = ch('A1', 'G3 B3 C#4 E4');
const Fmaj7 = ch('F2', 'A3 C4 E4 G4'), Fm6 = ch('F2', 'Ab3 C4 D4 F4'), Db7 = ch('Db2', 'F3 G3 B3 Eb4');
const FORM: Change[] = [Dm9, G13, Cmaj9, A7alt, Dm9, G13, Em7, A7, Fmaj7, Fm6, Em7, A7, Dm9, Db7, Cmaj9, A7alt];

const TUNE: Line[] = [
  [[0, 1.5, 'A4'], [1.5, 0.5, 'C5'], [2, 2, 'E5']],
  [[0, 1, 'D5'], [1, 1, 'B4'], [2, 2, 'A4']],
  [[0, 1.5, 'G4'], [1.5, 0.5, 'B4'], [2, 2, 'D5']],
  [[0, 1, 'C#5'], [1, 1, 'F5'], [2, 2, 'E5']],
  [[0, 1.5, 'F5'], [1.5, 0.5, 'E5'], [2, 1, 'D5'], [3, 1, 'C5']],
  [[0, 2, 'B4'], [2, 2, 'E5']],
  [[0, 1.5, 'D5'], [1.5, 0.5, 'B4'], [2, 2, 'G4']],
  [[0, 1, 'A4'], [1, 1, 'C#5'], [2, 1, 'E5'], [3, 1, 'G5']],
  [[0, 2, 'A5'], [2, 1, 'G5'], [3, 1, 'E5']],
  [[0, 2, 'Ab5'], [2, 1, 'F5'], [3, 1, 'D5']],
  [[0, 1.5, 'G5'], [1.5, 0.5, 'E5'], [2, 2, 'D5']],
  [[0, 2, 'C#5'], [2, 1, 'E5'], [3, 1, 'G5']],
  [[0, 1.5, 'F5'], [1.5, 0.5, 'E5'], [2, 2, 'D5']],
  [[0, 2, 'Eb5'], [2, 2, 'B4']],
  [[0, 1, 'D5'], [1, 3, 'E5']],
  [[2, 1, 'E5'], [3, 1, 'F5']],
];

const BASS: Patch = { wave: 'triangle', bus: 'bass', gain: 0.4, a: 0.012, d: 0.5, s: 0.35, r: 0.12, cutoff: 700, env: 500, fd: 0.15, sub: 0.3 };
const KEYS: Patch = { wave: 'sine', bus: 'music', gain: 0.13, a: 0.004, d: 1.2, s: 0.2, r: 0.3, cutoff: 5000, fm: { ratio: 1, index: 1.3, decay: 0.45 }, rev: 0.22 };
const VIBES: Patch = { wave: 'sine', bus: 'lead', gain: 0.24, a: 0.003, d: 1.6, s: 0.05, r: 0.5, cutoff: 7000, fm: { ratio: 4, index: 0.55, decay: 0.12, hold: 0.05 }, vib: { rate: 5.2, depth: 6, delay: 0.1 }, rev: 0.35, dly: 0.12 };
const NYLON: Patch = { wave: 'triangle', bus: 'music', gain: 0.14, a: 0.003, d: 0.45, s: 0, r: 0.2, cutoff: 1500, env: 2200, fd: 0.08, rev: 0.2 };
const STRINGS: Patch = { wave: 'sawtooth', bus: 'music', gain: 0.045, a: 0.5, d: 1, s: 0.85, r: 0.7, cutoff: 2400, hp: 400, unison: 3, detune: 10, rev: 0.4 };

export const lounge: Song = {
  style: 'lounge', title: 'Velvet Hour', bpm: 92, bars: 48, swing: 0.035, delayBeats: 1,
  pump: () => 0,

  bar(b, m) {
    const form = b % 16, c = FORM[form], next = FORM[(form + 1) % 16];
    const breakdown = between(b, 32, 40);
    const late = b >= 16;

    // Drums: kept small and dry
    if (!breakdown) {
      steps('x.....o.x.....o.', (beat, vel) => m.kick(beat, vel * 0.5, { f: 55, decay: 0.2, click: 0.2, punch: 2.4 }));
      steps(b % 2 ? '....x.....x.....' : 'x.....x.....x...', (beat, vel) => m.rim(beat, vel * 0.8));
    }
    steps('o.x.o.x.o.x.o.x.', (beat, vel) => m.shaker(beat, vel * 0.42));
    if (late && !breakdown) {
      steps('x...x.o.x...x.o.', (beat, vel) => m.hat(beat, vel * 0.32, true, { hp: 6000, decay: 0.3, pan: 0.35 }));
      steps('....o.....o-....', (beat, vel, step) => m.conga(beat, vel * 0.6, step === 4 ? 60 : 56));
    }

    // Bass: root, fifth, fifth, then a step into the next chord
    m.play(BASS, 0, 1.3, c.root, 1);
    m.play(BASS, 1.5, 0.45, c.root + c.fifth, 0.8);
    m.play(BASS, 2, 1.3, c.root + c.fifth, 0.9);
    m.play(BASS, 3.5, 0.45, next.root + (next.root > c.root ? -1 : 1), 0.8);

    // Electric piano: a two-bar comping rhythm
    const comp = b % 2 ? [[0.5, 1], [2, 0.4], [3, 0.9]] : [[0, 1.25], [1.5, 0.4], [2.5, 1.2]];
    for (const [beat, length] of comp) m.stab(KEYS, beat, length, c.tones, 0.9, { pan: 0.25 });

    if (late) [0.5, 1.5, 2.5, 3.5].forEach((beat, i) => m.play(NYLON, beat, 0.5, c.tones[(i + b) % 4] + 12, 0.8, { pan: -0.45 }));
    if (between(b, 24, 32) || b >= 40) m.chord(STRINGS, 0, 3.9, c.tones.slice(1).map((n) => n + 12), 1, 0.9);

    if (between(b, 8, 32) || b >= 40) line(m, VIBES, TUNE[form], 1);
    else if (breakdown && form % 2 === 0) line(m, VIBES, TUNE[form], 0.7, -12);
  },
};
