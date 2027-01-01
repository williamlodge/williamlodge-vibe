/* Harness for the LED wall: a real Store, a bare stage to hang the wall in, and a fake audio
   engine, so the module can be driven and looked at on its own. Open /harness/led.html. */
import * as THREE from 'three';
import { Store } from '../src/core/store';
import { neutralModulation, type AppContext, type AudioAPI, type Deck, type DeckInfo, type StageAPI } from '../src/core/contracts';
import { BOOTH, FOH, LED_WALL, ROOM, STAGE } from '../src/core/layout';
import { LED_LAYOUTS, LED_MODES } from '../src/core/state';
import { createLed } from '../src/led';

const canvas = document.querySelector<HTMLCanvasElement>('#stage')!;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.toneMapping = THREE.ACESFilmicToneMapping;
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x050506);
const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 100);
camera.position.set(FOH[0], FOH[1] + 1, FOH[2]);
const target = new THREE.Vector3(0, LED_WALL.centerY - 0.4, LED_WALL.z);

// Just enough venue to judge the wall against: floor, stage deck, back wall and the booth.
const grey = new THREE.MeshStandardMaterial({ color: 0x2a2c30, roughness: 0.9 });
const block = (w: number, h: number, d: number, x: number, y: number, z: number): void => {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), grey);
  mesh.position.set(x, y, z);
  scene.add(mesh);
};
block(ROOM.width, 0.1, ROOM.depth, 0, -0.05, 0);
block(STAGE.width, STAGE.height, STAGE.depth, 0, STAGE.height / 2, (STAGE.front + STAGE.back) / 2);
block(ROOM.width, ROOM.height, 0.1, 0, ROOM.height / 2, -ROOM.depth / 2 - 0.05);
block(BOOTH.width, BOOTH.height, BOOTH.depth, BOOTH.x, BOOTH.y + BOOTH.height / 2, BOOTH.z);
scene.add(new THREE.HemisphereLight(0x8890a0, 0x202020, 1.2));

const stage = {
  scene, camera, renderer,
  stats: { fps: 0, frameMs: 0, width: 0, height: 0, pixelRatio: 1, drawCalls: 0, triangles: 0, quality: 'high' },
  ball: { x: 0, y: 4.5, z: 0.5, radius: 0.4 },
  render: () => renderer.render(scene, camera),
  setView: () => {}, update: () => {}, dispose: () => {},
} as StageAPI;

/* ---------- fake audio ---------- */
const deckInfo = (name: string): DeckInfo => ({
  loaded: false, name, duration: 245, position: 0, playing: false, bpm: 124, rate: 1, beatOffset: 0, cuePoint: 0,
  loop: null, hotCues: [null, null, null, null], peaks: null, loading: false, error: '',
});
const infos = [deckInfo('Midnight at the Kingdom (Extended Mix)'), deckInfo('Mirror Ball Theory')];
const frame = {
  bass: 0, mid: 0, high: 0, level: 0, beat: false, beatCount: 0, beatPhase: 0, bpm: 0,
  spectrum: new Uint8Array(64), waveform: new Uint8Array(256).fill(128), playing: false,
};
const audio = { decks: infos.map((info) => ({ info }) as Deck), frame } as unknown as AudioAPI;
let music = false;

function fakeAudio(time: number): void {
  frame.playing = music;
  infos.forEach((info, i) => {
    info.loaded = music; info.playing = music && i === 0;
    if (info.playing) info.position = (time * 1) % info.duration;
  });
  if (!music) { frame.spectrum.fill(0); frame.waveform.fill(128); return; }
  const beat = (time * 124 / 60) % 1;
  const kick = Math.exp(-beat * 6);
  for (let i = 0; i < 64; i++) {
    const shape = Math.exp(-i / 22) * (0.5 + 0.5 * kick) + 0.25 * Math.abs(Math.sin(i * 0.7 + time * 3)) * Math.exp(-i / 60);
    frame.spectrum[i] = Math.min(255, 255 * shape * (0.7 + 0.3 * Math.sin(time * 5 + i)));
  }
  for (let i = 0; i < 256; i++) {
    frame.waveform[i] = 128 + 60 * kick * Math.sin(i * 0.12 + time * 20) + 25 * Math.sin(i * 0.55 + time * 31);
  }
}

/* ---------- context and module ---------- */
const store = new Store();
const ctx = { store, stage, audio, mod: neutralModulation(), env: { haze: 0.35, lowFog: 0 } } as AppContext;
const led = createLed(ctx);
ctx.led = led;

/* ---------- controls ---------- */
const desk = document.querySelector<HTMLElement>('#desk')!;
const row = (legend: string, control: HTMLElement): void => {
  const label = document.createElement('label');
  label.append(legend, control);
  desk.append(label);
};
function pick(legend: string, path: string, options: readonly string[]): void {
  const select = document.createElement('select');
  for (const option of options) select.add(new Option(option, option));
  select.value = String(store.get(path));
  select.onchange = () => store.set(path, select.value);
  store.subscribe(() => { select.value = String(store.get(path)); });
  row(legend, select);
}
function range(legend: string, path: string, max = 1, step = 0.01): void {
  const input = document.createElement('input');
  input.type = 'range'; input.min = '0'; input.max = String(max); input.step = String(step);
  input.value = String(store.get(path));
  input.oninput = () => store.set(path, Number(input.value));
  row(legend, input);
}
function button(legend: string, action: () => void): void {
  const b = document.createElement('button');
  b.type = 'button'; b.textContent = legend; b.onclick = action;
  desk.append(b);
}
function file(legend: string, load: (f: File) => Promise<void>): void {
  const input = document.createElement('input');
  input.type = 'file';
  input.onchange = () => { if (input.files?.[0]) load(input.files[0]).then(() => say(`${legend}: ${led.media.name}`), (e: Error) => say(e.message)); };
  row(legend, input);
}
const readout = document.createElement('div');
readout.id = 'readout';
const say = (text: string): void => { readout.textContent = text; };

pick('MODE', 'led.mode', LED_MODES);
pick('LAYOUT', 'led.layout', LED_LAYOUTS);
pick('FONT', 'led.text.font', ['matrix5x7', 'matrix8x8', 'bold', 'thin']);
pick('DIRECTION', 'led.text.direction', ['left', 'right', 'up', 'down']);
pick('TRANSITION', 'led.text.transition', ['cut', 'fade', 'wipe', 'slide']);
pick('ALIGN', 'led.text.align', ['left', 'center', 'right']);
range('PITCH', 'led.pitch');
range('SIZE', 'led.text.size');
range('SPEED', 'led.text.speed');
range('ASPECT', 'led.aspect');
range('BRIGHT', 'led.brightness');
range('GLOW', 'led.glow');
range('SHADER', 'led.shader', 6, 1);
file('IMAGE', (f) => led.setImage(f));
file('VIDEO', (f) => led.setVideo(f));
button('NEXT MSG', () => led.nextMessage());
button('COUNTDOWN', () => led.startCountdown());
button('SEAMS', () => store.set('led.seams', !store.state.led.seams));
button('MUSIC', () => { music = !music; });
button('BLACKOUT', () => store.set('master.blackout', !store.state.master.blackout));
button('LOW POWER', () => store.set('quality.lowPower', !store.state.quality.lowPower));
button('CLEAR MEDIA', () => led.clearMedia());
const boardHost = document.querySelector<HTMLElement>('#board')!;
let unmount: (() => void) | null = null;
const board = (on: boolean): void => {
  if (on === !!unmount) return;
  boardHost.classList.toggle('on', on);
  if (on) unmount = led.mountBoard(boardHost);
  else { unmount?.(); unmount = null; }
};
button('LED BOARD', () => board(true));
document.querySelector<HTMLElement>('#close')!.onclick = () => board(false);
desk.append(readout);

/* ---------- frame loop ---------- */
function fit(): void {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', fit);
fit();

let last = performance.now();
function loop(now: number): void {
  requestAnimationFrame(loop);
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  fakeAudio(now / 1000);
  camera.lookAt(target);
  led.update(dt, now / 1000);
  stage.render();
}
requestAnimationFrame(loop);

// For driving the harness from a test script.
Object.assign(window, { harness: { store, led, camera, target, board, setMusic: (on: boolean) => { music = on; } } });
