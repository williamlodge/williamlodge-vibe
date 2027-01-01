/* "Four Floors Up": deep house in F minor, 124 BPM, 64 bars.
   Kick on every beat, clap on two and four, off-beat hats and bass, syncopated chord stabs
   that open up through the intro, and a plucked hook.
   Intro 0-7, build 8-15, groove 16-31, breakdown 32-39, full 40-55, outro 56-63. */
import { between, line, note, notes, steps, type Line, type Patch, type Song } from './engine';

interface Change { root: number; tones: number[] }
const ch = (root: string, tones: string): Change => ({ root: note(root), tones: notes(tones) });

const FORM: Change[] = [
  ch('F1', 'Ab3 C4 Eb4 G4'), ch('F1', 'Ab3 C4 Eb4 G4'), ch('Db2', 'Ab3 C4 Db4 F4'), ch('Db2', 'Ab3 C4 Db4 F4'),
  ch('Eb2', 'G3 Bb3 Eb4 F4'), ch('Eb2', 'G3 Bb3 Eb4 F4'), ch('C2', 'G3 Bb3 C4 Eb4'), ch('C2', 'G3 Bb3 C4 Eb4'),
  ch('Bb1', 'Ab3 C4 Db4 F4'), ch('Bb1', 'Ab3 C4 Db4 F4'), ch('F1', 'Ab3 C4 Eb4 G4'), ch('F1', 'Ab3 C4 Eb4 G4'),
  ch('Db2', 'Ab3 C4 Db4 F4'), ch('Db2', 'Ab3 C4 Db4 F4'), ch('Eb2', 'Ab3 Bb3 Eb4 F4'), ch('C2', 'G3 Bb3 C4 E4'),
];

const HOOK: Line[] = [
  [[0, 0.5, 'C5'], [0.75, 0.5, 'Eb5'], [1.5, 0.75, 'F5'], [2.5, 0.5, 'Eb5'], [3.25, 0.5, 'C5']],
  [[0, 0.5, 'Ab4'], [0.75, 0.5, 'C5'], [1.5, 1.5, 'Bb4']],
  [[0, 0.5, 'C5'], [0.75, 0.5, 'Db5'], [1.5, 0.75, 'F5'], [2.5, 0.5, 'Db5'], [3.25, 0.5, 'C5']],
  [[0, 0.5, 'Ab4'], [0.75, 0.5, 'C5'], [1.5, 1.5, 'Ab4']],
  [[0, 0.5, 'Bb4'], [0.75, 0.5, 'Eb5'], [1.5, 0.75, 'G5'], [2.5, 0.5, 'F5'], [3.25, 0.5, 'Eb5']],
  [[0, 0.5, 'Bb4'], [0.75, 0.5, 'Eb5'], [1.5, 1.5, 'F5']],
  [[0, 0.5, 'G5'], [0.75, 0.5, 'Eb5'], [1.5, 0.75, 'C5'], [2.5, 0.5, 'Bb4'], [3.25, 0.5, 'G4']],
  [[0, 0.5, 'Bb4'], [0.75, 0.5, 'C5'], [1.5, 1.5, 'Eb5']],
  [[0, 0.5, 'F5'], [0.75, 0.5, 'Db5'], [1.5, 0.75, 'Bb4'], [2.5, 0.5, 'Db5'], [3.25, 0.5, 'F5']],
  [[0, 0.5, 'Ab5'], [0.75, 0.5, 'F5'], [1.5, 1.5, 'Db5']],
  [[0, 0.5, 'C5'], [0.75, 0.5, 'Eb5'], [1.5, 0.75, 'F5'], [2.5, 0.5, 'Ab5'], [3.25, 0.5, 'G5']],
  [[0, 0.5, 'Eb5'], [0.75, 0.5, 'C5'], [1.5, 1.5, 'F5']],
  [[0, 0.5, 'F5'], [0.75, 0.5, 'Db5'], [1.5, 0.75, 'Ab4'], [2.5, 0.5, 'C5'], [3.25, 0.5, 'Db5']],
  [[0, 0.5, 'F5'], [0.75, 0.5, 'Ab5'], [1.5, 1.5, 'F5']],
  [[0, 0.5, 'Eb5'], [0.75, 0.5, 'F5'], [1.5, 0.75, 'Bb5'], [2.5, 0.5, 'Ab5'], [3.25, 0.5, 'F5']],
  [[0, 0.5, 'G5'], [0.75, 0.5, 'E5'], [1.5, 1.5, 'C5']],
];

/** The nearest note of F minor under a root: the bass steps up into each new chord from it. */
const F_MINOR = [5, 7, 8, 10, 0, 1, 3];
const below = (root: number): number => (F_MINOR.includes((root - 1) % 12) ? root - 1 : root - 2);

const BASS: Patch = { wave: 'triangle', bus: 'bass', gain: 0.36, a: 0.005, d: 0.2, s: 0.6, r: 0.06, cutoff: 500, env: 500, fd: 0.12, sub: 0.45 };
const STAB: Patch = { wave: 'sawtooth', bus: 'music', gain: 0.11, a: 0.003, d: 0.22, s: 0.12, r: 0.12, cutoff: 2000, env: 2200, fd: 0.16, q: 3, hp: 180, unison: 2, detune: 9, rev: 0.18, dly: 0.14 };
const PAD: Patch = { wave: 'sawtooth', bus: 'music', gain: 0.055, a: 0.5, d: 1, s: 0.85, r: 0.8, cutoff: 1500, hp: 260, unison: 3, detune: 12, rev: 0.35 };
const PLUCK: Patch = { wave: 'triangle', bus: 'lead', gain: 0.26, a: 0.003, d: 0.28, s: 0.1, r: 0.18, cutoff: 3200, env: 2500, fd: 0.12, fm: { ratio: 2, index: 0.8, decay: 0.12 }, rev: 0.25, dly: 0.3 };

export const house: Song = {
  style: 'house', title: 'Four Floors Up', bpm: 124, bars: 64, swing: 0.03, delayBeats: 0.75,
  pump: (bar) => (between(bar, 32, 40) ? 0.15 : 0.5),

  bar(b, m) {
    const form = b % 16, c = FORM[form], next = FORM[(form + 1) % 16];
    const breakdown = between(b, 32, 40);
    const groove = between(b, 16, 32) || between(b, 40, 56);
    const full = between(b, 40, 56);

    // Drums
    if (!breakdown) for (let beat = 0; beat < 4; beat++) m.kick(beat, 0.8, { f: 48, decay: 0.28, click: 0.5 });
    if (between(b, 8, 32) || b >= 40) for (const beat of [1, 3]) m.clap(beat, 0.55);
    if (b >= 4 && !breakdown) for (let beat = 0.5; beat < 4; beat++) m.hat(beat, 0.75, true, { decay: 0.11 });
    if (b >= 8) steps('-o--o-o--o--o-o-', (beat, vel) => m.shaker(beat, vel * (breakdown ? 0.45 : 0.7)));
    if (groove) steps('...o......o..o..', (beat, vel) => m.rim(beat, vel * 0.8));
    if (full) steps('x-x-x-x-x-x-x-x-', (beat, vel) => m.hat(beat, vel * 0.42, false, { pan: -0.3 }));
    if (b === 38 || b === 39) steps(b === 38 ? 'o...o...o...o...' : 'o.o.o.o.oooooooo', (beat, vel, step) => m.snare(beat, vel * (0.4 + step / 30), { tone: 215, rev: 0.2 }));
    if (b === 36) m.riser(0, 16, 1);
    if (b === 16 || b === 40) m.crash(0, 1);
    if (b % 8 === 7 && !breakdown && b >= 8) m.hat(3.75, 0.5, true, { decay: 0.2 });

    // Bass sits on the off-beats, with a push into the next bar
    if (between(b, 8, 32) || between(b, 40, 60)) {
      for (const beat of [0.5, 1.5, 2.5]) m.play(BASS, beat, 0.4, c.root + 12, 1);
      m.play(BASS, 3.5, 0.2, c.root + 12, 0.9);
      m.play(BASS, 3.75, 0.2, (next.root === c.root ? c.root + 7 : below(next.root)) + 12, 0.8);
    }

    // Chord stabs: closed and dark at the ends of the track, bright in the middle
    const sweepIn = b < 8 ? 400 + b * 220 : 2000;
    const sweepOut = b >= 56 ? 2000 - (b - 56) * 200 : 2000;
    steps('x..x..x...x..x..', (beat, vel, step) => m.stab(STAB, beat, step === 6 ? 0.45 : 0.2, c.tones, vel, { cutoff: Math.min(sweepIn, sweepOut), pan: step % 2 ? 0.3 : -0.3 }));
    if (full) steps('......x......x..', (beat) => m.stab(STAB, beat, 0.2, c.tones.map((n) => n + 12), 0.55, { pan: 0.6 }));

    // Pad
    if (b >= 16 && b < 60) m.chord(PAD, 0, 3.9, c.tones.map((n) => n + 12), breakdown ? 1.5 : 1, 0.9);

    // Hook
    if (between(b, 24, 32) || between(b, 34, 56)) line(m, PLUCK, HOOK[form], breakdown ? 0.8 : 1);
  },
};
