/* "Voltage Garden": driving electronic in D minor, 128 BPM, 64 bars.
   Rolling 16th bass that ducks hard under the kick, a delayed arpeggio whose filter opens
   through the build, wide pads and a detuned saw lead, with snare rolls and noise risers.
   Intro 0-7, build 8-15, drop 16-31, breakdown 32-39, second drop 40-55, outro 56-63. */
import { between, line, note, notes, steps, type Line, type Patch, type Song } from './engine';

interface Change { root: number; tones: number[] }
const ch = (root: string, tones: string): Change => ({ root: note(root), tones: notes(tones) });
const Dm = ch('D2', 'D4 F4 A4'), Bb = ch('Bb1', 'D4 F4 Bb4'), F = ch('F2', 'C4 F4 A4'), C = ch('C2', 'C4 E4 G4');
const Gm = ch('G1', 'D4 G4 Bb4'), A = ch('A1', 'C#4 E4 A4');
const FORM: Change[] = [Dm, Dm, Bb, Bb, F, F, C, C, Gm, Gm, Dm, Dm, Bb, Bb, C, A];

const HOOK: Line[] = [
  [[0, 1.5, 'A4'], [1.5, 1.5, 'D5'], [3, 1, 'F5']],
  [[0, 1.5, 'E5'], [1.5, 1.5, 'D5'], [3, 1, 'A4']],
  [[0, 1.5, 'Bb4'], [1.5, 1.5, 'D5'], [3, 1, 'F5']],
  [[0, 1.5, 'G5'], [1.5, 1.5, 'F5'], [3, 1, 'D5']],
  [[0, 1.5, 'C5'], [1.5, 1.5, 'F5'], [3, 1, 'A5']],
  [[0, 1.5, 'G5'], [1.5, 1.5, 'F5'], [3, 1, 'C5']],
  [[0, 1.5, 'E5'], [1.5, 1.5, 'G5'], [3, 1, 'C6']],
  [[0, 1.5, 'G5'], [1.5, 1.5, 'E5'], [3, 1, 'D5']],
  [[0, 1.5, 'Bb4'], [1.5, 1.5, 'D5'], [3, 1, 'G5']],
  [[0, 1.5, 'F5'], [1.5, 1.5, 'D5'], [3, 1, 'Bb4']],
  [[0, 1.5, 'A4'], [1.5, 1.5, 'D5'], [3, 1, 'F5']],
  [[0, 2, 'E5'], [2, 2, 'D5']],
  [[0, 1.5, 'F5'], [1.5, 1.5, 'D5'], [3, 1, 'Bb4']],
  [[0, 1.5, 'D5'], [1.5, 1.5, 'F5'], [3, 1, 'Bb5']],
  [[0, 1.5, 'G5'], [1.5, 1.5, 'E5'], [3, 1, 'C5']],
  [[0, 2, 'E5'], [2, 1, 'C#5'], [3, 1, 'E5']],
];

// Which chord tone each 16th of the arpeggio plays; 3..5 are the same tones an octave up.
const ARP = [0, 1, 2, 3, 4, 3, 2, 1, 0, 2, 1, 3, 2, 4, 3, 5];

const BASS: Patch = { wave: 'sawtooth', bus: 'bass', gain: 0.36, a: 0.003, d: 0.1, s: 0.35, r: 0.03, cutoff: 260, env: 1300, fd: 0.09, q: 6, sub: 0.6 };
const PLUCK: Patch = { wave: 'sawtooth', bus: 'music', gain: 0.16, a: 0.002, d: 0.14, s: 0, r: 0.08, cutoff: 2600, env: 2400, fd: 0.1, q: 4, hp: 250, rev: 0.15, dly: 0.28 };
const PAD: Patch = { wave: 'sawtooth', bus: 'music', gain: 0.075, a: 0.35, d: 1.2, s: 0.8, r: 0.7, cutoff: 2200, hp: 220, unison: 3, detune: 15, rev: 0.3 };
const LEAD: Patch = { wave: 'sawtooth', bus: 'lead', gain: 0.24, a: 0.012, d: 0.5, s: 0.7, r: 0.22, cutoff: 3400, env: 2000, fa: 0.02, fd: 0.5, q: 2, hp: 300, unison: 5, detune: 17, rev: 0.25, dly: 0.22 };

export const electronic: Song = {
  style: 'electronic', title: 'Voltage Garden', bpm: 128, bars: 64, swing: 0, delayBeats: 0.75,
  pump: (bar) => (between(bar, 32, 40) ? 0.2 : 0.62),

  bar(b, m) {
    const form = b % 16, c = FORM[form];
    const breakdown = between(b, 32, 40);
    const drop = between(b, 16, 32) || between(b, 40, 56);
    const second = between(b, 40, 56);

    // Drums
    if (!breakdown) for (let beat = 0; beat < 4; beat++) m.kick(beat, 0.9, { f: 50, decay: 0.28, click: 0.6 });
    if (b >= 8 && !breakdown) for (const beat of [1, 3]) { m.clap(beat, 0.5, 0.2); m.snare(beat, 0.45, { tone: 200, hp: 1600 }); }
    if (b >= 4 && !breakdown) for (let beat = 0.5; beat < 4; beat++) m.hat(beat, 0.6, true, { decay: 0.1 });
    if (drop) steps('-o.--o.--o.--o.-', (beat, vel) => m.hat(beat, vel * 0.5));
    if (second) steps('..o..o....o..o.o', (beat, vel) => m.rim(beat, vel * 0.7, -0.3));
    if (b === 12 || b === 36) m.riser(0, 16, b === 36 ? 1 : 0.55);
    // Snare rolls double in speed towards each drop
    if (b === 14 || b === 38) steps('o...o...o.o.o.o.', (beat, vel, step) => m.snare(beat, vel * (0.35 + step / 40), { tone: 220, rev: 0.2 }));
    if (b === 15 || b === 39) {
      steps('oooooooooooooooo', (beat, vel, step) => m.snare(beat, vel * (0.45 + step / 28), { tone: 220 + step * 4, rev: 0.2 }));
      for (let i = 0; i < 8; i++) m.snare(3 + i / 8, 0.75, { tone: 260, decay: 0.08 });
    }
    if (b === 0 || b === 16 || b === 40) m.crash(0, 1);

    // Bass: three 16ths after every kick, so the two never collide
    if (between(b, 8, 32) || between(b, 40, 60)) {
      const open = b < 16 ? 160 + (b - 8) * 14 : 260;
      for (let beat = 0; beat < 4; beat++) {
        m.play(BASS, beat + 0.25, 0.2, c.root, 0.85, { cutoff: open });
        m.play(BASS, beat + 0.5, 0.2, c.root + 12, 1, { cutoff: open });
        m.play(BASS, beat + 0.75, 0.2, c.root, 0.85, { cutoff: open });
      }
    }

    // Arpeggio
    const arpOpen = b < 16 ? 450 + b * 140 : b >= 56 ? 2600 - (b - 56) * 260 : 2600;
    const arpTones = [...c.tones, ...c.tones.map((n) => n + 12)];
    ARP.forEach((tone, step) => m.play(PLUCK, step / 4, 0.2, arpTones[tone], step % 4 === 0 ? 1 : 0.75, { cutoff: arpOpen, pan: step % 2 ? 0.35 : -0.35 }));

    // Pads: one long chord per change
    const held = FORM[(form + 15) % 16] === c;
    if (b >= 16 && b < 60 && !held) {
      const bars = FORM[(form + 1) % 16] === c ? 2 : 1;
      m.chord(PAD, 0, bars * 4 - 0.1, [c.tones[0] - 12, ...c.tones, c.tones[0] + 12], breakdown ? 1.4 : 1, 0.9);
    }

    // Lead
    if (drop) {
      line(m, LEAD, HOOK[form], 1);
      if (second) line(m, LEAD, HOOK[form], 0.45, 12);
    } else if (breakdown) {
      line(m, LEAD, HOOK[form], 0.6, -12);
    }
  },
};
