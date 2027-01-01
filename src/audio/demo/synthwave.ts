/* "Neon Causeway": synthwave in A minor, 100 BPM, 48 bars.
   Steady 8th-note bass, a big gated snare, tom fills, a wide saw pad, a square arpeggio
   through the echo, and a gliding lead with vibrato.
   Intro 0-7, drums in 8-15, lead 16-31, breakdown 32-39, finale 40-47. */
import { between, line, note, notes, steps, type Line, type Patch, type Song } from './engine';

interface Change { root: number; tones: number[] }
const ch = (root: string, tones: string): Change => ({ root: note(root), tones: notes(tones) });
const FORM: Change[] = [
  ch('A1', 'A3 C4 E4'), ch('F1', 'A3 C4 F4'), ch('C2', 'G3 C4 E4'), ch('G1', 'G3 B3 D4'),
  ch('D2', 'A3 D4 F4'), ch('F1', 'A3 C4 F4'), ch('A1', 'A3 C4 E4'), ch('E1', 'G#3 B3 E4'),
].flatMap((c) => [c, c]);

const TUNE: Line[] = [
  [[0, 2, 'E5'], [2, 1.5, 'A5'], [3.5, 0.5, 'G5']], [[0, 3, 'E5'], [3, 0.5, 'C5'], [3.5, 0.5, 'D5']],
  [[0, 2, 'C5'], [2, 1.5, 'F5'], [3.5, 0.5, 'E5']], [[0, 3, 'C5'], [3, 1, 'A4']],
  [[0, 2, 'E5'], [2, 1.5, 'G5'], [3.5, 0.5, 'E5']], [[0, 1, 'D5'], [1, 2, 'C5'], [3, 1, 'E5']],
  [[0, 2, 'D5'], [2, 1.5, 'G5'], [3.5, 0.5, 'D5']], [[0, 3, 'B4'], [3, 1, 'D5']],
  [[0, 2, 'F5'], [2, 1.5, 'A5'], [3.5, 0.5, 'G5']], [[0, 3, 'F5'], [3, 1, 'D5']],
  [[0, 2, 'A5'], [2, 1.5, 'C6'], [3.5, 0.5, 'A5']], [[0, 1, 'G5'], [1, 3, 'F5']],
  [[0, 2, 'E5'], [2, 1.5, 'A5'], [3.5, 0.5, 'B5']], [[0, 3, 'C6'], [3, 1, 'B5']],
  [[0, 2, 'B5'], [2, 2, 'G#5']], [[0, 4, 'E5']],
];

// Which chord tone each 16th of the arpeggio plays; 3..5 are the same tones an octave up.
const ARP = [0, 2, 1, 3, 2, 4, 3, 5, 4, 3, 2, 4, 1, 3, 0, 2];
const TOMS = [57, 57, 52, 52, 48, 48, 43, 43];

const BASS: Patch = { wave: 'sawtooth', bus: 'bass', gain: 0.45, a: 0.004, d: 0.2, s: 0.5, r: 0.05, cutoff: 420, env: 700, fd: 0.16, q: 4, sub: 0.5 };
const PAD: Patch = { wave: 'sawtooth', bus: 'music', gain: 0.085, a: 0.3, d: 1.5, s: 0.85, r: 0.8, cutoff: 2600, hp: 200, unison: 3, detune: 16, rev: 0.35 };
const ARP_PATCH: Patch = { wave: 'square', bus: 'music', gain: 0.1, a: 0.002, d: 0.16, s: 0, r: 0.08, cutoff: 2200, env: 1800, fd: 0.1, q: 3, hp: 250, rev: 0.15, dly: 0.3 };
const LEAD: Patch = { wave: 'sawtooth', bus: 'lead', gain: 0.24, a: 0.02, d: 0.6, s: 0.75, r: 0.25, cutoff: 2800, env: 1800, fa: 0.03, fd: 0.6, q: 3, hp: 300, unison: 2, detune: 8, glide: 0.06, vib: { rate: 5.4, depth: 18, delay: 0.3 }, rev: 0.3, dly: 0.28 };

export const synthwave: Song = {
  style: 'synthwave', title: 'Neon Causeway', bpm: 100, bars: 48, swing: 0, delayBeats: 0.75,
  pump: (bar) => (bar < 4 || between(bar, 32, 40) ? 0 : 0.3),

  bar(b, m) {
    const form = b % 16, c = FORM[form];
    const breakdown = between(b, 32, 40);
    const finale = b >= 40;
    const fill = b === 15 || b === 31 || b === 39 || b === 47;

    // Drums
    if (b >= 4 && !breakdown) {
      m.kick(0, 1, { f: 54, decay: 0.3 });
      m.kick(2, 1, { f: 54, decay: 0.3 });
      if (b % 2) m.kick(2.5, 0.8, { f: 54, decay: 0.3 });
      steps(finale ? 'x-o-x-o-x-o-x-o-' : 'x.o.x.o.x.o.x.o.', (beat, vel) => m.hat(beat, vel * 0.5));
    }
    if (b >= 8 && !breakdown) for (const beat of [1, 3]) m.snare(beat, 1, { tone: 175, hp: 900, gate: 0.16, rev: 0.4 });
    if (fill) TOMS.forEach((midi, i) => { if (i !== 1) m.tom(2 + i / 4, 0.7 + i * 0.04, midi, -0.6 + i * 0.17); });
    if (b === 8 || b === 16 || b === 40) m.crash(0, 1);
    if (b === 38) m.riser(0, 8, 0.8);

    // Bass: straight 8ths, with an octave jump to turn each phrase round
    if (b >= 4 && !between(b, 32, 36)) {
      for (let i = 0; i < 8; i++) m.play(BASS, i / 2, 0.4, c.root + 12 + (b % 2 && i === 7 ? 12 : 0), i % 2 ? 0.8 : 1);
    }

    // Pad: one long chord per change, darker at the very start
    if (form % 2 === 0) m.chord(PAD, 0, 7.8, [c.tones[0] - 12, ...c.tones, c.tones[0] + 12], breakdown ? 1.3 : 1, 0.9, { cutoff: b < 8 ? 900 + b * 200 : 2600 });

    // Arpeggio
    const arpTones = [...c.tones, ...c.tones.map((n) => n + 12)];
    ARP.forEach((tone, step) => m.play(ARP_PATCH, step / 4, 0.2, arpTones[tone] + 12, step % 4 === 0 ? 1 : 0.7, { pan: step % 2 ? 0.4 : -0.4 }));

    // Lead
    if (b >= 16) {
      line(m, LEAD, TUNE[form], breakdown ? 0.8 : 1);
      if (finale) line(m, LEAD, TUNE[form], 0.4, 12);
    }
  },
};
