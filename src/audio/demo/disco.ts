/* "Mirrorball Avenue": disco in A minor, 118 BPM, 64 bars.
   Four on the floor, octave bass, open hats on the off-beat, a scratchy rhythm guitar
   and a string line over the top.
   Intro 0-7, verse 8-15, chorus 16-31, breakdown 32-39, big chorus 40-55, outro 56-63. */
import { between, line, note, notes, steps, type Line, type Patch, type Song } from './engine';

interface Change { root: number; tones: number[] }
const ch = (root: string, tones: string): Change => ({ root: note(root), tones: notes(tones) });

const FORM: Change[] = [
  ch('A1', 'A3 C4 E4 G4'), ch('A1', 'A3 C4 E4 G4'), ch('D2', 'A3 C4 D4 F4'), ch('D2', 'A3 C4 D4 F4'),
  ch('G1', 'G3 B3 D4 F4'), ch('G1', 'G3 B3 D4 F4'), ch('C2', 'G3 B3 C4 E4'), ch('E1', 'G#3 B3 D4 E4'),
  ch('F1', 'A3 C4 E4 F4'), ch('F1', 'A3 C4 E4 F4'), ch('E1', 'G3 B3 D4 E4'), ch('E1', 'G3 B3 D4 E4'),
  ch('D2', 'A3 C4 D4 F4'), ch('D2', 'A3 C4 D4 F4'), ch('E1', 'A3 B3 D4 E4'), ch('E1', 'G#3 B3 D4 E4'),
];

const HOOK: Line[] = [
  [[0, 1, 'E5'], [1, 0.5, 'G5'], [1.5, 1.5, 'A5'], [3, 0.5, 'G5'], [3.5, 0.5, 'E5']],
  [[0, 1.5, 'G5'], [1.5, 0.5, 'E5'], [2, 0.5, 'D5'], [2.5, 1.5, 'C5']],
  [[0, 1, 'D5'], [1, 0.5, 'F5'], [1.5, 1.5, 'A5'], [3, 0.5, 'F5'], [3.5, 0.5, 'D5']],
  [[0, 1.5, 'F5'], [1.5, 0.5, 'E5'], [2, 2, 'D5']],
  [[0, 1, 'B4'], [1, 0.5, 'D5'], [1.5, 1.5, 'G5'], [3, 0.5, 'F5'], [3.5, 0.5, 'D5']],
  [[0, 1.5, 'F5'], [1.5, 0.5, 'D5'], [2, 2, 'B4']],
  [[0, 1, 'E5'], [1, 0.5, 'G5'], [1.5, 1.5, 'B5'], [3, 1, 'G5']],
  [[0, 1.5, 'G#5'], [1.5, 0.5, 'B5'], [2, 2, 'E5']],
  [[0, 1.5, 'A5'], [1.5, 0.5, 'G5'], [2, 1, 'F5'], [3, 1, 'E5']],
  [[0, 2, 'C5'], [2.5, 0.5, 'E5'], [3, 1, 'F5']],
  [[0, 1.5, 'G5'], [1.5, 0.5, 'E5'], [2, 1, 'D5'], [3, 1, 'B4']],
  [[0, 3, 'B4']],
  [[0, 1.5, 'F5'], [1.5, 0.5, 'E5'], [2, 1, 'D5'], [3, 1, 'C5']],
  [[0, 2, 'A4'], [2, 1, 'C5'], [3, 1, 'D5']],
  [[0, 3, 'E5'], [3, 1, 'D5']],
  [[0, 2, 'E5'], [2, 2, 'G#5']],
];

const BASS: Patch = { wave: 'sawtooth', bus: 'bass', gain: 0.42, a: 0.004, d: 0.18, s: 0.55, r: 0.05, cutoff: 380, env: 1100, fd: 0.14, q: 3, sub: 0.4 };
const GUITAR: Patch = { wave: 'sawtooth', bus: 'music', gain: 0.1, a: 0.002, d: 0.07, s: 0, r: 0.03, cutoff: 2100, filter: 'bandpass', q: 2.2, hp: 400, rev: 0.08 };
const STRINGS: Patch = { wave: 'sawtooth', bus: 'music', gain: 0.075, a: 0.22, d: 0.8, s: 0.8, r: 0.5, cutoff: 3600, hp: 320, unison: 3, detune: 13, rev: 0.3 };
const KEYS: Patch = { wave: 'sine', bus: 'music', gain: 0.13, a: 0.004, d: 0.9, s: 0.2, r: 0.25, cutoff: 5000, fm: { ratio: 1, index: 1.4, decay: 0.35 }, rev: 0.15 };
const LEAD: Patch = { wave: 'sawtooth', bus: 'lead', gain: 0.2, a: 0.035, d: 0.4, s: 0.75, r: 0.18, cutoff: 3000, env: 1500, fa: 0.05, fd: 0.5, hp: 350, unison: 3, detune: 9, vib: { rate: 5.6, depth: 14, delay: 0.25 }, rev: 0.28, dly: 0.16 };
const BELL: Patch = { wave: 'sine', bus: 'lead', gain: 0.09, a: 0.002, d: 0.7, s: 0, r: 0.3, cutoff: 9000, fm: { ratio: 3.01, index: 1.1, decay: 0.25 }, rev: 0.3, dly: 0.2 };

export const disco: Song = {
  style: 'disco', title: 'Mirrorball Avenue', bpm: 118, bars: 64, swing: 0, delayBeats: 0.75,
  pump: (bar) => (between(bar, 32, 38) ? 0 : 0.28),

  bar(b, m) {
    const form = b % 16, c = FORM[form], next = FORM[(form + 1) % 16];
    const breakdown = between(b, 32, 38);
    const chorus = between(b, 16, 32) || between(b, 40, 56);
    const big = between(b, 40, 56);

    // Drums
    if (!breakdown) for (let beat = 0; beat < 4; beat++) m.kick(beat, 0.85, { f: 52, decay: 0.26 });
    if (b >= 8 && !breakdown) {
      for (const beat of [1, 3]) { m.snare(beat, 0.8, { tone: 200, rev: 0.12 }); m.clap(beat, 0.5); }
    } else if (breakdown) {
      for (const beat of [1, 3]) m.clap(beat, 0.45, 0.25);
    }
    steps('o-.-o-.-o-.-o-.-', (beat, vel) => m.hat(beat, vel * 0.55));
    if (b >= 4) for (let beat = 0.5; beat < 4; beat++) m.hat(beat, 0.5, true, { decay: 0.16 });
    if (big || breakdown) steps('--o---o---o---o-', (beat, vel) => m.hat(beat, vel * 0.55, false, { hp: 9500, decay: 0.07, pan: -0.4 }));
    if (b >= 32) {
      steps(b % 2 ? '..o-..x...o-..xo' : '..o-..x...o-..x.', (beat, vel, step) => m.conga(beat, vel * 0.7, step % 4 === 2 ? 62 : 57, step % 4 === 2 ? -0.4 : 0.35));
    }
    if (b % 8 === 7 && b >= 8) steps('............-oxX', (beat, vel) => m.snare(beat, vel * 0.7, { tone: 210 }));
    if (b === 0 || b === 16 || b === 40) m.crash(0, 1);
    if (b === 38) m.riser(0, 8, 1);

    // Bass: low root on the beat, octave on the off-beat, a walk into each new chord
    if (b >= 4 && !breakdown) {
      for (let i = 0; i < 8; i++) {
        let pitch = c.root + (i % 2 ? 12 : 0);
        if (next.root !== c.root && i === 6) pitch = c.root + 7;
        if (next.root !== c.root && i === 7) pitch = next.root + 11;
        m.play(BASS, i / 2, 0.36, pitch, i % 2 ? 0.8 : 1);
      }
    }

    // Rhythm guitar: muted 16ths. It opens up through the intro.
    if (!between(b, 60, 64)) {
      const open = b < 8 ? 700 + b * 200 : 2100;
      steps('x.ox.xo.x.ox.xox', (beat, vel, step) => m.stab(GUITAR, beat, 0.12, c.tones.slice(1), vel, { cutoff: open + (step % 4) * 180, pan: step % 2 ? 0.5 : 0.3 }));
    }

    // Strings hold the harmony an octave up
    if (b >= 4) m.chord(STRINGS, 0, 3.9, c.tones.slice(1).map((n) => n + 12), breakdown ? 1.15 : chorus ? 1 : 0.8, 0.8);

    // Electric piano answers in the breakdown and the big chorus
    if (b >= 32 && !between(b, 56, 64)) {
      for (const [beat, length] of [[0, 1.2], [1.5, 0.4], [2.5, 1.2]]) m.stab(KEYS, beat, length, c.tones, 0.9, { pan: -0.4 });
    }

    // The tune
    if (chorus) {
      line(m, LEAD, HOOK[form], 1);
      if (big) line(m, BELL, HOOK[form], 1, 12);
    } else if (between(b, 34, 40)) {
      line(m, BELL, HOOK[form], 0.9);
    }
  },
};
