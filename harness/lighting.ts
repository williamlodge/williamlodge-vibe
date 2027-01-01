/* Harness for the lighting module on its own: a real Store, a stub stage (dark room, the
   stage deck, a plain sphere where the mirror ball hangs) and temporary buttons.
   Open /harness/lighting.html. `window.harness` exposes the context for scripted checks. */
import * as THREE from 'three';
import { Store } from '../src/core/store';
import { neutralModulation, type AppContext, type AudioAPI, type AudioFrame, type StageAPI } from '../src/core/contracts';
import { BALL, FOH, ROOM, STAGE } from '../src/core/layout';
import { GROUP_IDS, PATTERN_IDS, type GroupId } from '../src/core/state';
import { lerp } from '../src/core/util';
import { createLighting } from '../src/lighting';

const canvas = document.querySelector<HTMLCanvasElement>('#stage')!;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.setPixelRatio(1);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x010102);
const camera = new THREE.PerspectiveCamera(55, 1, 0.1, 100);

const VIEWS: Record<string, [number, number, number, number, number, number]> = {
  foh: [FOH[0], FOH[1], FOH[2], 0, 3, -3.5],
  wide: [0, 2.2, 7.8, 0, 3.4, -3],
  side: [-10.5, 2.4, 4, 2, 3, -3],
  top: [0, 7.6, 7, 0, 0, -2],
  rig: [2.5, 5.2, 0.5, 0, 6.2, -2.5],
  stage: [0, 2, -6.5, 0, 3, 4],
};
function setView(name: string): void {
  const v = VIEWS[name] ?? VIEWS.foh;
  camera.position.set(v[0], v[1], v[2]);
  camera.lookAt(v[3], v[4], v[5]);
}
setView(new URLSearchParams(location.search).get('view') ?? 'foh');

/* ----- stub venue: an inward-facing room box, the deck and a ball ----- */
const matte = (color: number, side: THREE.Side = THREE.FrontSide) => new THREE.MeshStandardMaterial({ color, roughness: 0.9, side });
const room = new THREE.Mesh(new THREE.BoxGeometry(ROOM.width, ROOM.height, ROOM.depth), matte(0x131417, THREE.BackSide));
room.position.y = ROOM.height / 2;
const deck = new THREE.Mesh(new THREE.BoxGeometry(STAGE.width, STAGE.height, STAGE.depth), matte(0x1d1f23));
deck.position.set(0, STAGE.height / 2, (STAGE.front + STAGE.back) / 2);
const ballMesh = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16), new THREE.MeshStandardMaterial({ color: 0x9a9da6, roughness: 0.3, metalness: 0.9 }));
const ambient = new THREE.HemisphereLight(0x8890a8, 0x202028, 0.5);
scene.add(room, deck, ballMesh, ambient);

const store = new Store();
const ball = { x: BALL.x, y: 4.6, z: BALL.z, radius: 0.5 };
const stage = {
  scene, camera, renderer, ball,
  stats: { fps: 60, frameMs: 16, width: 0, height: 0, pixelRatio: 1, drawCalls: 0, triangles: 0, quality: 'high' },
  render: () => renderer.render(scene, camera),
} as unknown as StageAPI;
const ctx = { store, stage, mod: neutralModulation(), env: { haze: 0.4, lowFog: 0 } } as AppContext;
ctx.lighting = createLighting(ctx);

/* A stand-in for the audio analysis, so the 'music' pattern has something to follow. */
const fakeFrame = { bass: 0, mid: 0, high: 0, level: 0, beat: false, beatCount: 0, beatPhase: 0, bpm: 120, playing: true } as AudioFrame;
let fakeAudio = false;

/* ----- temporary controls ----- */
const bar = document.querySelector<HTMLElement>('#bar')!;
function label(text: string): void {
  const span = document.createElement('span');
  span.textContent = text;
  bar.append(span);
}
function button(text: string, press: () => void): void {
  const b = document.createElement('button');
  b.textContent = text;
  b.addEventListener('click', press);
  bar.append(b);
}
let target: GroupId | 'all' = 'all';
const each = (fn: (id: GroupId) => void) => (target === 'all' ? GROUP_IDS : [target]).forEach(fn);
const setAll = (key: string, value: unknown) => each((id) => store.set(`groups.${id}.${key}`, value));

label('group');
for (const id of ['all', ...GROUP_IDS] as const) button(id, () => { target = id; });
label('pattern');
for (const id of PATTERN_IDS) button(id, () => setAll('pattern', id));
label('colour');
for (const [name, hex] of [['white', '#ffffff'], ['red', '#ff2a1a'], ['amber', '#ffb23e'], ['lime', '#d8ff65'], ['cyan', '#78e7ff'], ['violet', '#a88cff'], ['magenta', '#ff3fd0']]) button(name, () => setAll('color', hex));
label('level');
for (const v of [0, 0.5, 1]) button(String(v), () => setAll('intensity', v));
label('gobo');
for (const v of [0, 1, 2, 3, 4, 5]) button(String(v), () => setAll('gobo', v));
button('spin', () => setAll('goboRot', 0.8));
button('prism', () => each((id) => store.set(`groups.${id}.prism`, !store.state.groups[id].prism)));
label('zoom');
for (const v of [0, 0.5, 1]) button(String(v), () => setAll('zoom', v));
label('focus');
for (const v of [0, 1]) button(String(v), () => setAll('focus', v));
label('haze');
for (const v of [0, 0.15, 0.4, 0.7, 1]) button(String(v), () => { ctx.env.haze = v; });
label('master');
button('blackout', () => store.set('master.blackout', !store.state.master.blackout));
button('reduced motion', () => store.set('quality.reducedMotion', !store.state.quality.reducedMotion));
button('fake audio', () => { fakeAudio = !fakeAudio; ctx.audio = (fakeAudio ? { frame: fakeFrame } : undefined) as unknown as AudioAPI; });
button('ball height', () => store.set('ball.height', store.state.ball.height > 0.5 ? 0.1 : 0.9));
button('work light', () => { ambient.intensity = ambient.intensity > 1 ? 0.5 : 6; });
label('view');
for (const name of Object.keys(VIEWS)) button(name, () => setView(name));

const stats = document.querySelector<HTMLElement>('#stats')!;
function resize(): void {
  renderer.setSize(innerWidth, innerHeight, false);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);
resize();

let last = performance.now();
function loop(now: number): void {
  requestAnimationFrame(loop);
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  const time = now / 1000;
  // The stub ball follows the same state the real one will.
  ball.y = lerp(BALL.minY, BALL.maxY, store.state.ball.height);
  ball.radius = lerp(BALL.minDiameter, BALL.maxDiameter, store.state.ball.size) / 2;
  ballMesh.position.set(ball.x, ball.y, ball.z);
  ballMesh.scale.setScalar(ball.radius);
  fakeFrame.bass = Math.pow(0.5 + 0.5 * Math.sin(time * 4 * Math.PI), 4);
  fakeFrame.mid = 0.5 + 0.4 * Math.sin(time * 1.3);
  ctx.lighting.update(dt, time);
  stage.render();
  stats.textContent = `active ${ctx.lighting.activeFixtures}/${ctx.lighting.patch.length}  haze ${ctx.env.haze}  calls ${renderer.info.render.calls}  ${(dt * 1000).toFixed(0)} ms`;
}
requestAnimationFrame(loop);

(window as any).harness = { ctx, store, renderer, ambient, camera };
