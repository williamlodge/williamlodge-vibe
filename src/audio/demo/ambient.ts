/* "Slow Tide": ambient in D major, 80 BPM, 32 bars.
   Long pads that change every two bars, a soft sub, glassy bells with long echoes, a slow
   sine melody, breath-like noise swells and a heartbeat kick that comes and goes.
   Drift 0-7, melody 8-15, fuller 16-27, ebb 28-31. */
import { between, line, note, notes, steps, type Line, type Patch, type Song } from './engine';

interface Change { root: number; tones: number[] }
const ch = (root: string, tones: string): Change => ({ root: note(root), tones: notes(tones) });
const A_SUS = ch('A1', 'A3 D4 E4 A4'), A_MAJ = ch('A1', 'A3 C#4 E4 A4');
// One entry per bar; most chords last two bars.
const FORM: Change[] = [
  ch('D2', 'A3 C#4 E4 F#4'), ch('B1', 'A3 C#4 D4 F#4'), ch('G1', 'B3 C#4 D4 F#4'), ch('A1', 'B3 C#4 E4 F#4'),
  ch('F#1', 'A3 C#4 E4 A4'), ch('G1', 'A3 B3 D4 F#4'), ch('E2', 'G3 B3 D4 F#4'),
].flatMap((c) => [c, c]).concat([A_SUS, A_MAJ]);

const TUNE: Line[] = [
  [[0, 3, 'F#5'], [3, 1, 'E5']], [[0, 4, 'A5']],
  [[0, 2, 'F#5'], [2, 2, 'D5']], [[0, 4, 'C#5']],
  [[0, 2, 'B4'], [2, 1, 'D5'], [3, 1, 'F#5']], [[0, 4, 'E5']],
  [[0, 2, 'C#5'], [2, 2, 'E5']], [[0, 4, 'B4']],
  [[0, 3, 'A5'], [3, 1, 'F#5']], [[0, 4, 'E5']],
  [[0, 2, 'D5'], [2, 2, 'F#5']], [[0, 4, 'A5']],
  [[0, 3, 'G5'], [3, 1, 'F#5']], [[0, 4, 'D5']],
  [[0, 4, 'E5']], [[0, 4, 'C#5']],
];

const PAD: Patch = { wave: 'sawtooth', bus: 'music', gain: 0.085, a: 1.3, d: 2, s: 0.85, r: 1.8, cutoff: 1700, hp: 150, unison: 3, detune: 11, rev: 0.45 };
const SUB: Patch = { wave: 'sine', bus: 'bass', gain: 0.2, a: 0.4, d: 1, s: 0.9, r: 0.8, cutoff: 400 };
const BELL: Patch = { wave: 'sine', bus: 'lead', gain: 0.15, a: 0.003, d: 2.2, s: 0, r: 1.2, cutoff: 8000, fm: { ratio: 3.5, index: 1.1, decay: 0.5 }, rev: 0.5, dly: 0.45 };
const VOICE: Patch = { wave: 'triangle', bus: 'lead', gain: 0.2, a: 0.25, d: 1, s: 0.8, r: 0.9, cutoff: 2200, vib: { rate: 4.6, depth: 12, delay: 0.5 }, rev: 0.5, dly: 0.25 };
const HARP: Patch = { wave: 'triangle', bus: 'music', gain: 0.13, a: 0.004, d: 0.6, s: 0, r: 0.4, cutoff: 1800, env: 1500, fd: 0.2, rev: 0.4, dly: 0.3 };

export const ambient: Song = {
  style: 'ambient', title: 'Slow Tide', bpm: 80, bars: 32, swing: 0, delayBeats: 1.5,
  pump: () => 0,

  bar(b, m) {
    const form = b % 16, c = FORM[form];
    const starts = FORM[(form + 15) % 16] !== c;
    const length = (FORM[(form + 1) % 16] === c ? 8 : 4) - 0.2;

    if (starts) {
      m.chord(PAD, 0, length, [c.tones[0] - 12, ...c.tones], 1, 0.9);
      m.play(SUB, 0, length, c.root, 1);
    }

    // Breath: a noise swell into every fourth bar
    if (b % 4 === 2) m.riser(0, 8, 0.22);

    // Bells pick notes from the chord in an order that shifts from bar to bar
    if (b >= 4) {
      [0.5, 2, 3.25].forEach((beat, i) => {
        if ((b + i) % 3 === 0 && b < 28) return;   // leave gaps, except in the last bars where the bells carry the loop
        m.play(BELL, beat, 1, c.tones[(b * 3 + i * 2) % c.tones.length] + 24, 0.6 + 0.15 * ((b + i) % 3), { pan: i % 2 ? 0.5 : -0.5 });
      });
    }

    if (between(b, 8, 28)) {
      line(m, VOICE, TUNE[form], 1);
      m.kick(0, 0.4, { f: 46, decay: 0.45, click: 0, punch: 2.2 });
      m.kick(2.5, 0.28, { f: 46, decay: 0.45, click: 0, punch: 2.2 });
    }

    if (between(b, 16, 28)) {
      steps('..o...o...o...o-', (beat, vel) => m.shaker(beat, vel * 0.3));
      m.rim(3, 0.35, 0.4);
      for (let i = 0; i < 8; i++) m.play(HARP, i / 2, 0.5, c.tones[i % c.tones.length] + 12, i % 2 ? 0.6 : 0.8, { pan: i % 2 ? -0.4 : 0.4 });
    }
  },
};
