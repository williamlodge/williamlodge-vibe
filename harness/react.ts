/* Harness for src/react: a real Store, a scriptable fake audio source, live bars for every
   ctx.mod value and a log of what the director decides. `window.harness` exposes the same
   pieces to automated checks, including `run()` which steps simulated time synchronously. */
import '../src/ui/kit.css';
import { Store } from '../src/core/store';
import { neutralModulation, type AppContext, type AudioFrame } from '../src/core/contracts';
import { GROUP_IDS, REACT_TARGETS } from '../src/core/state';
import { createReact, getDirectorStatus } from '../src/react';

type PresetId = 'manual' | 'silence' | 'steady house' | 'build then drop' | 'breakdown' | 'square 10 Hz';
interface Bands { bass: number; mid: number; high: number; level: number }

const store = new Store();
store.state.quality.reducedMotion = false;   // start the same way whatever the OS prefers

/* ---------- fake audio ---------- */
const frame: AudioFrame = {
  bass: 0, mid: 0, high: 0, level: 0, beat: false, beatCount: 0, beatPhase: 0, bpm: 0,
  spectrum: new Uint8Array(64), waveform: new Uint8Array(256).fill(128), playing: false,
};
const source = {
  preset: 'silence' as PresetId,
  manual: { bass: 0.5, mid: 0.5, high: 0.5, level: 0.5 } as Bands,
  bpm: 124,
  time: 0,        // seconds since the preset started
  beats: 0,       // fractional beats since the preset started
};

const kick = (phase: number): number => Math.exp(-phase * 5);
/** What each preset sounds like at a given time and beat position. */
const SCRIPTS: Record<Exclude<PresetId, 'manual' | 'silence'>, (time: number, beats: number) => Bands> = {
  'steady house': (_, beats) => {
    const phase = beats % 1;
    return { bass: 0.25 + 0.65 * kick(phase), mid: 0.45, high: 0.3 + 0.3 * kick((phase + 0.5) % 1), level: 0.55 + 0.15 * kick(phase) };
  },
  // 8 s quiet, 8 s rising with the kick taken out, 16 s at full power, then round again.
  'build then drop': (time, beats) => {
    const at = time % 32;
    if (at < 8) return { bass: 0.05, mid: 0.3, high: 0.2, level: 0.25 };
    if (at < 16) { const rise = (at - 8) / 8; return { bass: 0.1, mid: 0.35 + 0.3 * rise, high: 0.3 + 0.5 * rise, level: 0.3 + 0.3 * rise }; }
    return { bass: 0.45 + 0.5 * kick(beats % 1), mid: 0.7, high: 0.6, level: 0.9 };
  },
  breakdown: () => ({ bass: 0.05, mid: 0.3, high: 0.15, level: 0.18 }),
  'square 10 Hz': (time) => {
    const v = Math.floor(time * 20) % 2 ? 0.95 : 0.05;
    return { bass: v, mid: v, high: v, level: v };
  },
};

function advanceSource(dt: number): void {
  source.time += dt;
  frame.playing = source.preset !== 'silence';
  frame.bpm = frame.playing ? source.bpm : 0;
  const before = Math.floor(source.beats);
  if (frame.playing) source.beats += (dt * source.bpm) / 60;
  frame.beatCount = Math.floor(source.beats);
  frame.beat = frame.beatCount !== before;
  frame.beatPhase = source.beats % 1;
  const bands = source.preset === 'manual' ? source.manual
    : source.preset === 'silence' ? { bass: 0, mid: 0, high: 0, level: 0 }
    : SCRIPTS[source.preset](source.time, source.beats);
  Object.assign(frame, bands);
}

function setPreset(preset: PresetId): void {
  source.preset = preset;
  source.time = 0;
  source.beats = 0;
  log(`audio: ${preset}`);
  for (const button of presetButtons) button.setAttribute('aria-pressed', String(button.textContent === preset));
}

/* ---------- context ---------- */
const atmosCalls = { fogOn: 0, fogOff: 0, co2: 0, fogHeld: false };
const ctx = {
  store, mod: neutralModulation(), env: { haze: 0, lowFog: 0 },
  audio: { frame },
  atmos: {
    fog(on: boolean) { atmosCalls[on ? 'fogOn' : 'fogOff']++; atmosCalls.fogHeld = on; log(`atmos: fog ${on ? 'on' : 'off'}`); },
    co2() { atmosCalls.co2++; log('atmos: CO2'); },
  },
} as unknown as AppContext;
const engine = createReact(ctx);

/* ---------- director log ---------- */
let simTime = 0;
const entries: { time: number; text: string }[] = [];
const logList = document.querySelector<HTMLUListElement>('#log')!;
function log(text: string): void {
  entries.push({ time: simTime, text });
  const item = document.createElement('li');
  item.textContent = `${simTime.toFixed(1).padStart(7)}s  ${text}`;
  logList.prepend(item);
  while (logList.childElementCount > 200) logList.lastElementChild!.remove();
}

/** Every store path written, so the checks can see what the director touched. */
const writes: string[] = [];
store.subscribe((_, path) => {
  writes.push(path);
  if (path === 'camera.view') log(`camera: ${store.state.camera.view}`);
  if (path === 'led.mode') log(`led: ${store.state.led.mode}`);
});

let lastLook = '';
let lastManual = '';
function watchDirector(): void {
  const status = getDirectorStatus();
  if (status.look !== lastLook) { lastLook = status.look; if (status.look) log(`look: ${status.look} (energy ${status.energy.toFixed(2)})`); }
  const manual = status.manual.join(', ');
  if (manual !== lastManual) { lastManual = manual; log(manual ? `manual: ${manual}` : 'manual: none, director has everything'); }
}

/* ---------- stepping ---------- */
function step(dt: number): void {
  simTime += dt;
  advanceSource(dt);
  engine.update(dt, simTime);
  watchDirector();
}

const snapshot = () => ({
  time: simTime, ...ctx.mod.groups, sparkle: ctx.mod.sparkle, led: ctx.mod.led,
  hueShift: ctx.mod.hueShift, motion: ctx.mod.motion, pulse: ctx.mod.pulse,
});

/** Run simulated time synchronously and return one sample of ctx.mod per frame. */
function run(seconds: number, fps = 60): ReturnType<typeof snapshot>[] {
  const samples = [];
  for (let i = 0, n = Math.round(seconds * fps); i < n; i++) { step(1 / fps); samples.push(snapshot()); }
  return samples;
}

const harness = { ctx, store, source, frame, atmosCalls, entries, writes, setPreset, run, getDirectorStatus, live: true, timeScale: 1 };
(window as unknown as { harness: typeof harness }).harness = harness;

/* ---------- controls ---------- */
function el<K extends keyof HTMLElementTagNameMap>(tag: K, parent: Element, text = ''): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.textContent = text;
  parent.append(node);
  return node;
}

function rangeRow(parent: Element, label: string, min: number, max: number, stepSize: number, read: () => number, write: (v: number) => void): void {
  const row = el('label', parent);
  row.className = 'row';
  el('span', row, label);
  const input = el('input', row);
  Object.assign(input, { type: 'range', min: String(min), max: String(max), step: String(stepSize), value: String(read()) });
  const out = el('output', row, String(read()));
  input.addEventListener('input', () => { write(Number(input.value)); out.textContent = input.value; });
}

function checkBox(parent: Element, label: string, path: string): void {
  const wrap = el('label', parent);
  const input = el('input', wrap);
  input.type = 'checkbox';
  input.checked = store.get<boolean>(path);
  wrap.append(` ${label}`);
  input.addEventListener('change', () => store.set(path, input.checked));
  store.subscribe(() => { input.checked = store.get<boolean>(path); });
}

function selectRow(parent: Element, label: string, options: readonly (string | number)[], path: string): void {
  const row = el('label', parent);
  row.className = 'row';
  el('span', row, label);
  const select = el('select', row);
  for (const option of options) el('option', select, String(option));
  select.value = String(store.get(path));
  select.addEventListener('change', () => store.set(path, typeof options[0] === 'number' ? Number(select.value) : select.value));
}

const presetBox = document.querySelector('#presets')!;
const presetButtons = (['silence', 'steady house', 'build then drop', 'breakdown', 'manual', 'square 10 Hz'] as PresetId[]).map((preset) => {
  const button = el('button', presetBox, preset);
  button.addEventListener('click', () => setPreset(preset));
  return button;
});

const sourceBox = document.querySelector('#source')!;
for (const band of ['bass', 'mid', 'high', 'level'] as const) {
  rangeRow(sourceBox, `${band} (manual)`, 0, 1, 0.01, () => source.manual[band], (v) => { source.manual[band] = v; });
}
rangeRow(sourceBox, 'bpm', 60, 180, 1, () => source.bpm, (v) => { source.bpm = v; });
rangeRow(sourceBox, 'time scale', 1, 20, 1, () => harness.timeScale, (v) => { harness.timeScale = v; });

const settingsBox = document.querySelector('#settings')!;
for (const key of ['sensitivity', 'smoothing', 'attack', 'release'] as const) {
  rangeRow(settingsBox, key, 0, 1, 0.01, () => store.state.react[key], (v) => store.set(`react.${key}`, v));
}
selectRow(settingsBox, 'beat division', [1, 2, 4, 8], 'react.beatDivision');

const switchBox = document.querySelector('#switches')!;
checkBox(switchBox, 'reactive on', 'react.enabled');
checkBox(switchBox, 'flash limit', 'quality.flashLimit');
checkBox(switchBox, 'reduced motion', 'quality.reducedMotion');
checkBox(switchBox, 'effects off', 'master.fxOff');

const mapBox = document.querySelector('#map')!;
for (const band of ['bass', 'mid', 'high', 'level', 'beat'] as const) selectRow(mapBox, band, REACT_TARGETS, `react.map.${band}`);

const directorBox = document.querySelector('#director')!;
checkBox(directorBox, 'director on', 'director.on');
selectRow(directorBox, 'level', ['relaxed', 'balanced', 'energetic', 'festival'], 'director.level');
const touch = el('button', directorBox, 'Touch a group by hand');
touch.addEventListener('click', () => store.set('groups.spots.intensity', Math.random()));

/* ---------- bars ---------- */
const barBox = document.querySelector('#bars')!;
const bars: { max: number; read: () => number; fill: HTMLElement; out: HTMLElement }[] = [];
function bar(label: string, max: number, neutral: number, read: () => number): void {
  const row = el('div', barBox);
  row.className = 'row';
  el('span', row, label);
  const track = el('div', row);
  track.className = 'bar';
  const fill = el('i', track);
  el('b', track).style.left = `${(neutral / max) * 100}%`;
  const out = el('span', row);
  out.className = 'num';
  bars.push({ max, read, fill, out });
}
for (const id of GROUP_IDS) bar(id, 1.6, 1, () => ctx.mod.groups[id]);
bar('sparkle', 1.6, 1, () => ctx.mod.sparkle);
bar('led', 1.6, 1, () => ctx.mod.led);
bar('motion', 1.6, 1, () => ctx.mod.motion);
bar('hueShift', 1, 0, () => ctx.mod.hueShift);
bar('pulse', 1, 0, () => ctx.mod.pulse);

const statusBox = document.querySelector<HTMLElement>('#status')!;
function paint(): void {
  for (const b of bars) {
    const value = b.read();
    b.fill.style.width = `${Math.min(100, (value / b.max) * 100)}%`;
    b.out.textContent = value.toFixed(2);
  }
  const status = getDirectorStatus();
  statusBox.textContent = status.active
    ? `look ${status.look}\nenergy ${status.energy.toFixed(2)}   manual ${status.manual.join(', ') || 'none'}\nbeat ${frame.beatCount}  bar ${Math.floor(frame.beatCount / 4)}`
    : 'director off';
}

/* ---------- live loop ---------- */
setPreset('silence');
let last = performance.now();
function loop(now: number): void {
  requestAnimationFrame(loop);
  const elapsed = Math.min(0.1, (now - last) / 1000) * harness.timeScale;
  last = now;
  if (harness.live) {
    // Sped-up time is cut into frame-sized steps so the engine sees what it would in real time.
    const steps = Math.max(1, Math.ceil(elapsed * 60));
    for (let i = 0; i < steps; i++) step(elapsed / steps);
  }
  paint();
}
requestAnimationFrame(loop);
