/* The air every effect shares: the per-frame conditions (wind, turbulence, dissipation),
   the turbulence field, the ground under a point, and the noise texture the shaders sample. */
import * as THREE from 'three';
import { ROOM, STAGE } from '../core/layout';
import { clamp } from '../core/util';

/** Conditions for one simulation step. One object, refilled every frame. */
export interface Frame {
  dt: number;          // seconds to simulate (already slowed for reduced motion)
  realDt: number;      // seconds of wall-clock time
  time: number;        // simulation clock, seconds
  windX: number;       // steady airflow, m/s
  windZ: number;
  turbulence: number;  // amplitude of the wandering flow, m/s
  ageRate: number;     // how fast particles age: above 1 when dissipation is high
  emit: boolean;       // false while effects are switched off
  rate: number;        // emission multiplier from the quality setting
  reduced: boolean;    // reduced motion
}

export const newFrame = (): Frame => ({ dt: 0, realDt: 0, time: 0, windX: 0, windZ: 0, turbulence: 0, ageRate: 1, emit: true, rate: 1, reduced: false });

/** Reduced motion runs the simulation at this fraction of real time. */
export const REDUCED_TIME_SCALE = 0.35;

export const rand = (lo: number, hi: number): number => lo + Math.random() * (hi - lo);

/** A 0..1 control value that may have come from an imported file: anything unreadable counts as 0. */
export const unit = (v: number): number => (Number.isFinite(v) ? clamp(v) : 0);

const HALF_STAGE = STAGE.width / 2;
export const insideStage = (x: number, z: number): boolean => Math.abs(x) < HALF_STAGE && z < STAGE.front;
/** Height of the surface under a point: the stage deck or the floor. */
export const groundAt = (x: number, z: number): number => (insideStage(x, z) ? STAGE.height : 0);

/** Particles stay this far inside the walls and ceiling. */
export const BOUNDS = { x: ROOM.width / 2 - 0.3, z: ROOM.depth / 2 - 0.3, y: ROOM.height - 0.3 };

/** Result of `sampleFlow`, reused so sampling allocates nothing. */
export const flow = new Float32Array(3);

/** Wandering air at a point, each component about -1.5..1.5. This is an ABC flow at two
    scales: each component ignores its own axis, so the field has no divergence and particles
    swirl (curl-like) instead of bunching up or thinning out. */
export function sampleFlow(x: number, y: number, z: number, t: number): void {
  const a = 0.42, b = 1.13;
  const t1 = t * 0.23, t2 = t * 0.41;
  flow[0] = Math.sin(a * z + t1) + Math.cos(a * y - t1) + 0.5 * (Math.sin(b * z - t2) + Math.cos(b * y + t2));
  flow[1] = Math.sin(a * x - t1) + Math.cos(a * z + t1) + 0.5 * (Math.sin(b * x + t2) + Math.cos(b * z - t2));
  flow[2] = Math.sin(a * y + t1) + Math.cos(a * x - t1) + 0.5 * (Math.sin(b * y - t2) + Math.cos(b * x + t2));
}

/** Small deterministic random generator so the noise texture is the same on every visit. */
function mulberry(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Tileable cloud noise (four octaves of value noise) in the red channel. Sampling a texture
    is far cheaper than computing noise per fragment under heavy smoke overdraw. */
export function makeNoiseTexture(size = 128): THREE.DataTexture {
  const random = mulberry(1979);
  const sum = new Float32Array(size * size);
  let weight = 0.5;
  for (let cells = 4; cells <= 32; cells *= 2, weight *= 0.5) {
    const lattice = new Float32Array(cells * cells);
    for (let i = 0; i < lattice.length; i++) lattice[i] = random();
    const at = (cx: number, cy: number) => lattice[(cy % cells) * cells + (cx % cells)];
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const gx = (x / size) * cells, gy = (y / size) * cells;
        const x0 = Math.floor(gx), y0 = Math.floor(gy);
        const fx = gx - x0, fy = gy - y0;
        const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
        const top = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * sx;
        const bottom = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * sx;
        sum[y * size + x] += (top + (bottom - top) * sy) * weight;
      }
    }
  }
  // Four octaves with weights 0.5 .. 0.0625 sum to 0.9375.
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < sum.length; i++) {
    const v = Math.round(clamp(sum[i] / 0.9375) * 255);
    data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = v;
    data[i * 4 + 3] = 255;
  }
  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

/** Uniforms every atmosphere material shares, so one write per frame updates them all. */
export interface SharedUniforms {
  [name: string]: THREE.IUniform;
  uTime: { value: number };
  uNoise: { value: THREE.Texture };
  /** Colour and level of the light the air can catch: the wash colour, softened, times the master. */
  uLight: { value: THREE.Color };
  /** x = half width, y = front edge z, z = deck height. */
  uStage: { value: THREE.Vector3 };
}

export const makeSharedUniforms = (noise: THREE.Texture): SharedUniforms => ({
  uTime: { value: 0 },
  uNoise: { value: noise },
  uLight: { value: new THREE.Color(1, 1, 1) },
  uStage: { value: new THREE.Vector3(HALF_STAGE, STAGE.front, STAGE.height) },
});

/** GLSL shared by the particle and sheet shaders. The atmosphere cannot see the real fixtures,
    so it assumes what is true of this rig: the air is brightest over the stage and under the truss. */
export const VENUE_LIGHT_GLSL = /* glsl */ `
  uniform vec3 uStage;
  float venueLight(vec3 p) {
    float towardStage = smoothstep(7.0, -5.0, p.z);
    float underTruss = exp(-pow((p.z + 4.5) / 3.5, 2.0)) * smoothstep(9.0, 3.0, abs(p.x));
    return 0.18 + 0.5 * towardStage + 0.55 * underTruss;
  }
  float groundAt(vec3 p) {
    return (abs(p.x) < uStage.x && p.z < uStage.y) ? uStage.z : 0.0;
  }
`;
