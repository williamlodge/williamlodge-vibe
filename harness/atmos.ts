/* Harness for the atmosphere module on its own: a real Store, a stub stage (dark floor, the
   stage deck, a few additive light cones in the wash colour) and temporary controls.
   Open /harness/atmos.html. Add ?view=side or ?view=top for other camera positions. */
import * as THREE from 'three';
import { Store } from '../src/core/store';
import { neutralModulation, type AppContext, type StageAPI } from '../src/core/contracts';
import { FOH, ROOM, STAGE, TRUSS } from '../src/core/layout';
import { createAtmos } from '../src/atmos';

const canvas = document.querySelector<HTMLCanvasElement>('#stage')!;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.setPixelRatio(1);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x020203);
const camera = new THREE.PerspectiveCamera(55, 1, 0.1, 100);
const view = new URLSearchParams(location.search).get('view');
if (view === 'side') camera.position.set(-10.5, 2.4, 3);
else if (view === 'top') camera.position.set(0, 7.4, 6.5);
else camera.position.set(FOH[0], FOH[1], FOH[2]);
camera.lookAt(0, view === 'top' ? 0 : 2.2, -3.5);

/* ----- stub venue ----- */
const matte = (color: number) => new THREE.MeshStandardMaterial({ color, roughness: 0.9 });
const floor = new THREE.Mesh(new THREE.PlaneGeometry(ROOM.width, ROOM.depth), matte(0x16171a));
floor.rotation.x = -Math.PI / 2;
const deck = new THREE.Mesh(new THREE.BoxGeometry(STAGE.width, STAGE.height, STAGE.depth), matte(0x24262a));
deck.position.set(0, STAGE.height / 2, (STAGE.front + STAGE.back) / 2);
const backWall = new THREE.Mesh(new THREE.PlaneGeometry(ROOM.width, ROOM.height), matte(0x101114));
backWall.position.set(0, ROOM.height / 2, -ROOM.depth / 2);
scene.add(floor, deck, backWall, new THREE.HemisphereLight(0x8890a8, 0x202028, 0.6));

const store = new Store();
// Additive cones standing in for the lighting module's beams, so the air has light to sit in.
const coneMaterial = new THREE.MeshBasicMaterial({ color: store.state.groups.washes.color, transparent: true, opacity: 0.05, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
for (const x of [-4.5, -1.5, 1.5, 4.5]) {
  const height = TRUSS.rear.y - STAGE.height;
  const cone = new THREE.Mesh(new THREE.ConeGeometry(1.5, height, 32, 1, true), coneMaterial);
  cone.position.set(x, STAGE.height + height / 2, -5);
  cone.renderOrder = 10;
  const pool = new THREE.SpotLight(store.state.groups.washes.color, 60, 0, 0.3, 0.6);
  pool.position.set(x, TRUSS.rear.y, -5);
  pool.target.position.set(x, 0, -5);
  scene.add(cone, pool, pool.target);
}

const stage = {
  scene, camera, renderer,
  stats: { fps: 60, frameMs: 16, width: 0, height: 0, pixelRatio: 1, drawCalls: 0, triangles: 0, quality: 'high' },
  render: () => renderer.render(scene, camera),
} as unknown as StageAPI;
const ctx = { store, stage, mod: neutralModulation(), env: { haze: 0, lowFog: 0 } } as AppContext;
ctx.atmos = createAtmos(ctx);

/* ----- temporary controls ----- */
const desk = document.querySelector<HTMLElement>('#desk')!;
function button(label: string, down: () => void, up?: () => void): void {
  const b = document.createElement('button');
  b.textContent = label;
  b.addEventListener('pointerdown', down);
  if (up) for (const type of ['pointerup', 'pointerleave', 'pointercancel']) b.addEventListener(type, up);
  desk.append(b);
}
function slider(label: string, path: string): void {
  const row = document.createElement('label');
  const input = document.createElement('input');
  input.type = 'range'; input.min = '0'; input.max = '1'; input.step = '0.01';
  input.value = String(store.get<number>(path));
  input.addEventListener('input', () => store.set(path, Number(input.value)));
  row.append(label, input);
  desk.append(row);
}
button('HOLD FOG', () => ctx.atmos.fog(true), () => ctx.atmos.fog(false));
button('CO2', () => ctx.atmos.co2());
button('CONFETTI', () => ctx.atmos.confettiBurst());
for (const key of ['haze', 'smoke', 'lowFog', 'dust', 'confetti', 'bubbles', 'drift', 'airflow', 'turbulence', 'dissipation', 'particleSize', 'burst']) {
  slider(key.toUpperCase(), `atmos.${key}`);
}
const readout = document.createElement('div');
readout.id = 'readout';
desk.append(readout);

function resize(): void {
  renderer.setSize(innerWidth, innerHeight, false);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);
resize();

let running = true;
let last = performance.now();
let clock = 0;
function step(dt: number): void {
  clock += dt;
  ctx.atmos.update(dt, clock);
}
function draw(): void {
  stage.render();
  readout.textContent = `haze    ${ctx.env.haze.toFixed(3)}\nlow fog ${ctx.env.lowFog.toFixed(3)}\nlive    ${ctx.atmos.particleCount}`;
}
function loop(now: number): void {
  requestAnimationFrame(loop);
  if (!running) return;
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  step(dt);
  draw();
}
requestAnimationFrame(loop);

/* For automated checks: stop the live loop and step the simulation by hand, which gives the
   same result on a slow software renderer as on a fast machine. */
(window as any).harness = {
  ctx,
  pause(): void { running = false; },
  advance(seconds: number, dt = 1 / 30): void {
    for (let t = 0; t < seconds - 1e-9; t += dt) step(dt);
    draw();
  },
};
