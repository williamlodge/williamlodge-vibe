/* "Pocket Change": funk on an E9 vamp, 104 BPM, 48 bars, lightly swung 16ths.
   Syncopated kick, ghosted snare, a bass riff that lands hard on the one, wah guitar,
   clavinet answers and horn stabs.
   Intro 0-7, groove 8-15, horns 16-31, breakdown 32-35, build 36-39, horns out 40-47. */
import { between, note, notes, steps, type Music, type Patch, type Song } from './engine';

interface Change { root: number; tones: number[] }
const E9: Change = { root: note('E1'), tones: notes('D4 F#4 G#4 B4') };
const A9: Change = { root: note('A1'), tones: notes('C#4 E4 G4 B4') };
const C9: Change = { root: note('C2'), tones: notes('E4 G4 Bb4 D5') };
const B7: Change = { root: note('B1'), tones: notes('D#4 A4 D5') };
const FORM: Change[] = [E9, E9, E9, E9, A9, A9, E9, E9, C9, B7, E9, E9, A9, B7, E9, B7];

// [step, length in steps, semitones above the root, velocity]
type Riff = [number, number, number, number][];
const RIFF_A: Riff = [[0, 3, 0, 1], [3, 1, 12, 0.7], [6, 1, 10, 0.8], [7, 1, 12, 0.7], [10, 2, 0, 1], [13, 1, 3, 0.7], [14, 2, 5, 0.8]];
const RIFF_B: Riff = [[0, 3, 0, 1], [3, 1, 12, 0.7], [6, 1, 10, 0.8], [7, 1, 12, 0.7], [10, 1, 0, 0.9], [12, 1, 5, 0.8], [13, 1, 6, 0.8], [14, 1, 7, 0.9], [15, 1, 10, 0.8]];
const CLAV_A: [number, number][] = [[4, 7], [5, 10], [7, 12], [11, 10], [12, 12], [14, 7]];
const CLAV_B: [number, number][] = [[4, 7], [5, 10], [7, 12], [10, 15], [11, 12], [13, 10], [14, 7]];

const BASS: Patch = { wave: 'square', bus: 'bass', gain: 0.36, a: 0.003, d: 0.16, s: 0.45, r: 0.04, cutoff: 300, env: 1500, fd: 0.1, q: 5, sub: 0.7 };
const GUITAR: Patch = { wave: 'sawtooth', bus: 'music', gain: 0.12, a: 0.002, d: 0.08, s: 0, r: 0.03, cutoff: 1500, filter: 'bandpass', q: 3, hp: 350, rev: 0.06 };
const CLAV: Patch = { wave: 'square', bus: 'music', gain: 0.13, a: 0.002, d: 0.16, s: 0, r: 0.04, cutoff: 900, env: 3200, fd: 0.09, q: 7, hp: 200, dly: 0.08 };
const HORNS: Patch = { wave: 'sawtooth', bus: 'lead', gain: 0.15, a: 0.018, d: 0.2, s: 0.75, r: 0.07, cutoff: 1000, env: 2800, fa: 0.035, fd: 0.3, q: 2, hp: 250, unison: 2, detune: 7, rev: 0.16 };
const ORGAN: Patch = { wave: 'triangle', bus: 'music', gain: 0.1, a: 0.02, d: 0.3, s: 0.85, r: 0.12, cutoff: 2400, hp: 200, unison: 2, detune: 5, vib: { rate: 6.2, depth: 9, delay: 0.05 }, rev: 0.12 };

function horns(m: Music, c: Change, form: number): void {
  const top = [...c.tones.slice(-3)];
  // The one-bar chords get a long held stab; the vamp gets a two-bar call and response.
  if (c === C9 || c === B7) {
    m.stab(HORNS, 0, 2.2, top, 1, { pan: 0.25 });
    m.stab(HORNS, 3, 0.3, top, 0.9, { pan: 0.25 });
    m.stab(HORNS, 3.5, 0.4, top.map((n) => n + 2), 1, { pan: 0.25 });
  } else if (form % 2 === 0) {
    m.stab(HORNS, 0, 0.3, top, 1, { pan: 0.25 });
    m.stab(HORNS, 0.75, 0.3, top, 0.85, { pan: 0.25 });
    m.stab(HORNS, 1.5, 1.3, top.map((n) => n + 3), 1, { pan: 0.25 });
  } else {
    m.stab(HORNS, 2.5, 0.3, top, 0.9, { pan: 0.25 });
    m.stab(HORNS, 3, 0.3, top.map((n) => n + 3), 0.9, { pan: 0.25 });
    m.stab(HORNS, 3.5, 0.45, top, 1, { pan: 0.25 });
  }
}

export const funk: Song = {
  style: 'funk', title: 'Pocket Change', bpm: 104, bars: 48, swing: 0.055, delayBeats: 0.75,
  pump: () => 0,

  bar(b, m) {
    const form = b % 16, c = FORM[form];
    const breakdown = between(b, 32, 36);
    const full = between(b, 16, 32) || b >= 40;

    // Drums
    if (!breakdown) {
      steps('x.....x.x..x....', (beat, vel) => m.kick(beat, vel, { f: 58, decay: 0.2, click: 0.7 }));
      steps('....x..-.-..x..-', (beat, vel) => m.snare(beat, vel * 0.85, { tone: 220, hp: 1800, decay: 0.13, rev: 0.08 }));
    } else {
      steps('x.........x.....', (beat, vel) => m.kick(beat, vel * 0.8, { f: 58, decay: 0.2 }));
      steps('....x.......x...', (beat, vel) => m.rim(beat, vel));
    }
    steps(b % 2 ? 'xoxoxoxoxoxox.xo' : 'xoxoxoxoxoxoxoxo', (beat, vel) => m.hat(beat, vel * 0.5, false, { decay: 0.035 }));
    if (b % 2) m.hat(3.25, 0.55, true, { decay: 0.12 });
    if (full || breakdown) steps('x...o...x...o.o.', (beat, vel) => m.cowbell(beat, vel * 0.5));
    if (full) steps('....x.......x...', (beat, vel) => m.hat(beat, vel * 0.5, false, { hp: 9500, decay: 0.09, pan: -0.4 }));
    if (b % 8 === 7) steps('........-.o-xoxX', (beat, vel) => m.snare(beat, vel * 0.75, { tone: 230, hp: 1800, decay: 0.12 }));
    if (b === 16 || b === 40) m.crash(0, 0.8);

    // Bass
    for (const [step, length, semis, vel] of b % 2 ? RIFF_B : RIFF_A) m.play(BASS, step / 4, (length / 4) * 0.8, c.root + 12 + semis, vel);

    // Wah guitar: the band-pass moves with the bar, like a foot on the pedal
    if (b >= 4) {
      steps('..x.-.x...x.x.-x', (beat, vel, step) => m.stab(GUITAR, beat, 0.1, c.tones, vel, { cutoff: 1300 + 700 * Math.sin(step * 0.8 + b), pan: -0.5 }));
    }

    // Clavinet answers the bass
    if (b >= 8 && !between(b, 36, 40)) {
      for (const [step, semis] of b % 2 ? CLAV_B : CLAV_A) m.play(CLAV, step / 4, 0.2, c.root + 36 + semis, step % 2 ? 0.75 : 1, { pan: 0.3 });
    }

    // Organ pad under the breakdown and the build
    if (between(b, 32, 40)) m.chord(ORGAN, 0, 3.8, c.tones, b >= 36 ? 1.1 : 0.9, 0.7);

    if (full) horns(m, c, form);
  },
};
