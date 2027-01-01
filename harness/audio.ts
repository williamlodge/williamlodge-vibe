/* Harness for src/audio: a real Store, both decks, the mixer controls that matter for a quick
   check, and live readouts of the frame, the meters and each deck. `window.harness` exposes
   the engine and the analysis helpers to automated checks. */
import '../src/ui/kit.css';
import { Store } from '../src/core/store';
import { DEMO_STYLES, neutralModulation, type AppContext, type Deck } from '../src/core/contracts';
import { formatTime } from '../src/core/util';
import { createAudio } from '../src/audio';
import { buildPeaks, detectTempo } from '../src/audio/bpm';
import { demoTrack, SONGS } from '../src/audio/demo';

const store = new Store();
const ctx = { store, mod: neutralModulation(), env: { haze: 0, lowFog: 0 } } as AppContext;
const audio = createAudio(ctx);
ctx.audio = audio;

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
function button(host: HTMLElement, label: string, run: () => unknown): void {
  const b = document.createElement('button');
  b.textContent = label;
  b.addEventListener('click', () => { Promise.resolve(run()).catch((error) => { $('status').textContent = String(error); }); });
  host.append(b);
}

/* ---------- controls ---------- */
button($('engine'), 'Unlock', () => audio.unlock());
button($('engine'), 'Stop all', () => audio.stopAll());
for (const style of DEMO_STYLES) button($('engine'), `Quick ${style}`, () => audio.quickPlay(style));

function deckControls(host: HTMLElement, deck: Deck): void {
  for (const style of DEMO_STYLES) button(host, style, () => deck.loadDemo(style));
  button(host, 'Play / pause', () => deck.toggle());
  button(host, 'Cue', () => deck.cue());
  button(host, 'Sync', () => deck.sync());
  button(host, 'Loop 4', () => deck.setLoop(4));
  button(host, 'Loop off', () => deck.setLoop(null));
  button(host, 'Hot cue 1', () => deck.hotCue(0));
  button(host, 'Jog -', () => deck.jog(-0.05));
  button(host, 'Jog +', () => deck.jog(0.05));
  button(host, 'Rate -', () => deck.setRate(deck.info.rate - 0.01));
  button(host, 'Rate +', () => deck.setRate(deck.info.rate + 0.01));
  button(host, 'Eject', () => deck.eject());
  const file = document.createElement('input');
  file.type = 'file';
  file.accept = 'audio/*';
  file.addEventListener('change', () => { if (file.files?.[0]) deck.loadFile(file.files[0]).catch(() => {}); });
  host.append(file);
}
deckControls($('deckA'), audio.decks[0]);
deckControls($('deckB'), audio.decks[1]);

function slider(label: string, path: string): void {
  const row = document.createElement('label');
  row.className = 'row';
  const input = document.createElement('input');
  input.type = 'range';
  input.min = '0'; input.max = '1'; input.step = '0.01';
  input.value = String(store.get<number>(path));
  const out = document.createElement('output');
  out.textContent = Number(input.value).toFixed(2);
  input.addEventListener('input', () => { store.set(path, Number(input.value)); out.textContent = Number(input.value).toFixed(2); });
  row.append(label, input, out);
  $('mixer').append(row);
}
slider('Crossfader', 'mixer.crossfader');
slider('Master', 'mixer.master');
for (const [i, name] of [[0, 'A'], [1, 'B']] as const) {
  slider(`${name} volume`, `mixer.channels.${i}.volume`);
  slider(`${name} trim`, `mixer.channels.${i}.gain`);
  slider(`${name} low`, `mixer.channels.${i}.lo`);
  slider(`${name} mid`, `mixer.channels.${i}.mid`);
  slider(`${name} high`, `mixer.channels.${i}.hi`);
  slider(`${name} filter`, `mixer.channels.${i}.filter`);
}
slider('Echo', 'mixer.fx.echo');
slider('Reverb', 'mixer.fx.reverb');
slider('Delay', 'mixer.fx.delay');

/* ---------- readouts ---------- */
function drawPeaks(canvas: HTMLCanvasElement, deck: Deck): void {
  const g = canvas.getContext('2d')!, { width, height } = canvas, info = deck.info;
  g.clearRect(0, 0, width, height);
  if (!info.peaks) return;
  g.fillStyle = '#78e7ff';
  for (let x = 0; x < width; x++) {
    const v = info.peaks[Math.floor((x / width) * info.peaks.length)] * height;
    g.fillRect(x, (height - v) / 2, 1, Math.max(1, v));
  }
  if (info.loop) {
    g.fillStyle = 'rgba(216,255,101,.25)';
    g.fillRect((info.loop.start / info.duration) * width, 0, ((info.loop.end - info.loop.start) / info.duration) * width, height);
  }
  g.fillStyle = '#ffb23e';
  for (const cue of info.hotCues) if (cue !== null) g.fillRect((cue / info.duration) * width, 0, 2, height);
  g.fillStyle = '#ffffff';
  g.fillRect((info.position / info.duration) * width, 0, 2, height);
}

function drawBars(canvas: HTMLCanvasElement, data: Uint8Array, centred: boolean): void {
  const g = canvas.getContext('2d')!, { width, height } = canvas, w = width / data.length;
  g.clearRect(0, 0, width, height);
  g.fillStyle = '#d8ff65';
  for (let i = 0; i < data.length; i++) {
    if (centred) g.fillRect(i * w, (data[i] / 255) * height, Math.max(1, w), 2);
    else g.fillRect(i * w, height - (data[i] / 255) * height, Math.max(1, w - 1), (data[i] / 255) * height);
  }
}

const describe = (deck: Deck): string => {
  const i = deck.info;
  if (i.loading) return 'rendering or decoding...';
  if (!i.loaded) return i.error || 'empty';
  return `${i.name}\n${formatTime(i.position)} / ${formatTime(i.duration)}  ${i.playing ? 'PLAYING' : 'stopped'}\n` +
    `bpm ${i.bpm} x ${i.rate.toFixed(3)} = ${(i.bpm * i.rate).toFixed(2)}  first beat ${i.beatOffset.toFixed(3)} s\n` +
    `cue ${i.cuePoint.toFixed(2)}  loop ${i.loop ? `${i.loop.start.toFixed(2)}..${i.loop.end.toFixed(2)}` : 'off'}  hot ${i.hotCues.map((c) => (c === null ? '-' : c.toFixed(1))).join(' ')}` +
    (i.error ? `\n${i.error}` : '');
};

let last = performance.now();
let beatFlash = 0;
function loop(now: number): void {
  requestAnimationFrame(loop);
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  audio.update(dt, now / 1000);
  const f = audio.frame, m = audio.meters;
  beatFlash = f.beat ? 1 : Math.max(0, beatFlash - dt * 6);
  $('status').textContent = `status ${audio.status}`;
  $('frame').textContent =
    `bass ${f.bass.toFixed(2)}  mid ${f.mid.toFixed(2)}  high ${f.high.toFixed(2)}  level ${f.level.toFixed(2)}\n` +
    `bpm ${f.bpm.toFixed(1)}  beats ${f.beatCount}  phase ${f.beatPhase.toFixed(2)}  ${beatFlash > 0 ? 'BEAT' : ''}\n` +
    `meters  L ${m.left.toFixed(2)}  R ${m.right.toFixed(2)}  A ${m.a.toFixed(2)}  B ${m.b.toFixed(2)}  ${m.clip ? 'CLIP' : ''}`;
  $('infoA').textContent = describe(audio.decks[0]);
  $('infoB').textContent = describe(audio.decks[1]);
  drawPeaks($<HTMLCanvasElement>('peaksA'), audio.decks[0]);
  drawPeaks($<HTMLCanvasElement>('peaksB'), audio.decks[1]);
  drawBars($<HTMLCanvasElement>('spectrum'), f.spectrum, false);
  drawBars($<HTMLCanvasElement>('wave'), f.waveform, true);
}
requestAnimationFrame(loop);

(window as any).harness = { audio, store, demoTrack, detectTempo, buildPeaks, SONGS };
