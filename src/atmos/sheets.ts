/* Large, soft, slowly drifting noise sheets. A few fixed planes through the room give the haze
   gentle structure; a stack of thin horizontal slices just above the deck and the floor gives
   low fog its body (the low-fog particles add the rolling edge and the spill off the stage). */
import * as THREE from 'three';
import { ROOM, STAGE } from '../core/layout';
import { VENUE_LIGHT_GLSL, type Frame, type SharedUniforms } from './air';

const VERTEX = /* glsl */ `
  attribute vec3 aNormal;
  attribute float aWeight;
  varying vec3 vWorld;
  varying vec3 vNormal;
  varying float vWeight;
  void main() {
    vWorld = position;
    vNormal = aNormal;
    vWeight = aWeight;
    gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
  }
`;

const FRAGMENT = /* glsl */ `
  uniform sampler2D uNoise;
  uniform vec3 uLight;
  uniform vec2 uScroll;
  uniform float uDensity, uLevel, uAmbient;
  varying vec3 vWorld;
  varying vec3 vNormal;
  varying float vWeight;
  ${VENUE_LIGHT_GLSL}

  void main() {
    // Noise coordinates are the two world axes the sheet lies in, shifted per sheet so no two match.
    vec2 uv = mix(vWorld.xz, vWorld.xy, abs(vNormal.z));
    float shift = dot(vWorld, vNormal) * 0.137;
    float n = texture2D(uNoise, uv * 0.04 + uScroll + shift).r * 0.6
            + texture2D(uNoise, uv * 0.11 - uScroll * 1.6 + shift * 2.0).r * 0.4;
    vec3 toCamera = cameraPosition - vWorld;
    float dist = length(toCamera);
    float alpha = uDensity * vWeight;
    #ifdef LOW_FOG
      // Thick rolling banks with clear gaps. The fog front advances across the floor from
      // the stage as the level builds; on the deck itself it is everywhere.
      float onFloor = step(vWorld.y, uStage.z);
      float fromStage = max(vWorld.z - uStage.y, 0.0) + max(abs(vWorld.x) - uStage.x, 0.0);
      float reach = 1.0 + uLevel * 13.0;
      float front = smoothstep(reach, reach * 0.35, fromStage) * smoothstep(12.0, 10.0, abs(vWorld.x)) * smoothstep(8.0, 6.0, abs(vWorld.z));
      // On the deck the slices stop short of the edge; the low-fog particles carry the fog over it.
      float deck = smoothstep(0.0, 1.0, uStage.x - abs(vWorld.x)) * smoothstep(0.0, 1.0, uStage.y - vWorld.z);
      alpha *= mix(deck, front, onFloor);
      alpha *= smoothstep(0.34, 0.62, n);
      // Seen edge-on a slice is a line, so it fades out and leaves that view to the particles.
      alpha *= smoothstep(0.02, 0.16, abs(toCamera.y) / dist);
      vec3 color = vec3(0.55) * (0.75 + 0.5 * n) * (uAmbient + uLight * venueLight(vWorld));
    #else
      // Haze only shows where light passes through it. A sheet seen edge-on would be a line, so it fades out.
      alpha *= 0.3 + 0.7 * smoothstep(0.32, 0.75, n);
      alpha *= smoothstep(0.08, 0.45, abs(dot(toCamera / dist, vNormal)));
      vec3 color = uLight * venueLight(vWorld);
      // Thin out towards every surface so a sheet never draws a line where it meets one.
      alpha *= smoothstep(uStage.z, uStage.z + 1.4, vWorld.y) * smoothstep(8.0, 6.6, vWorld.y)
             * smoothstep(12.0, 9.5, abs(vWorld.x)) * smoothstep(8.0, 6.5, abs(vWorld.z));
    #endif
    // Depth fade: nothing pops as the camera moves through a sheet.
    alpha *= smoothstep(0.4, 3.0, dist);
    gl_FragColor = vec4(color, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

interface Quad { center: [number, number, number]; normal: [number, number, number]; width: number; height: number; weight: number }

/** One mesh holding every quad. A quad with normal +Z stands upright across the room; +Y lies flat. */
function buildGeometry(quads: Quad[]): THREE.BufferGeometry {
  const position: number[] = [], normal: number[] = [], weight: number[] = [], index: number[] = [];
  quads.forEach((q, n) => {
    const [cx, cy, cz] = q.center;
    const hw = q.width / 2, hh = q.height / 2;
    for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      if (q.normal[2] !== 0) position.push(cx + sx * hw, cy + sy * hh, cz);
      else position.push(cx + sx * hw, cy, cz + sy * hh);
      normal.push(...q.normal);
      weight.push(q.weight);
    }
    index.push(n * 4, n * 4 + 1, n * 4 + 2, n * 4, n * 4 + 2, n * 4 + 3);
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute('aNormal', new THREE.Float32BufferAttribute(normal, 3));
  g.setAttribute('aWeight', new THREE.Float32BufferAttribute(weight, 1));
  g.setIndex(index);
  return g;
}

const HAZE_QUADS: Quad[] = [
  ...[-6.2, -3.4, -0.6, 2.2, 5].map((z): Quad => ({ center: [0, ROOM.height / 2, z], normal: [0, 0, 1], width: ROOM.width, height: ROOM.height, weight: 1 })),
  ...[2.4, 4.9].map((y): Quad => ({ center: [0, y, 0], normal: [0, 1, 0], width: ROOM.width, height: ROOM.depth, weight: 1 })),
];

/** Slice heights above the surface, densest at the bottom, all under 0.6 m. */
const LOW_SLICES = [{ y: 0.07, weight: 1 }, { y: 0.19, weight: 0.8 }, { y: 0.32, weight: 0.55 }, { y: 0.46, weight: 0.3 }];
const LOW_QUADS: Quad[] = LOW_SLICES.flatMap((s): Quad[] => [
  { center: [0, s.y, 0], normal: [0, 1, 0], width: ROOM.width, height: ROOM.depth, weight: s.weight },
  { center: [0, STAGE.height + s.y, (STAGE.front + STAGE.back) / 2], normal: [0, 1, 0], width: STAGE.width, height: STAGE.depth, weight: s.weight },
]);

const HAZE_ALPHA = 0.085;   // per sheet at full haze: several overlap, so the air stays subtle
const LOW_ALPHA = 0.32;     // per slice at full low fog

export class Sheets {
  readonly haze: THREE.Mesh;
  readonly low: THREE.Mesh;
  private readonly scroll = new THREE.Vector2();

  constructor(shared: SharedUniforms) {
    const material = (lowFog: boolean) => new THREE.ShaderMaterial({
      uniforms: { ...shared, uScroll: { value: this.scroll }, uDensity: { value: 0 }, uLevel: { value: 0 }, uAmbient: { value: 0.08 } },
      defines: lowFog ? { LOW_FOG: '' } : {},
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: lowFog ? THREE.NormalBlending : THREE.AdditiveBlending,
    });
    this.haze = new THREE.Mesh(buildGeometry(HAZE_QUADS), material(false));
    this.low = new THREE.Mesh(buildGeometry(LOW_QUADS), material(true));
    for (const mesh of [this.haze, this.low]) {
      mesh.frustumCulled = false;
      mesh.renderOrder = 20;
    }
  }

  /** `haze` and `lowFog` are the amounts in the air right now, 0..1. */
  update(f: Frame, haze: number, lowFog: number): void {
    // The sheets drift with the airflow, plus a slow creep so still air is never frozen.
    this.scroll.x -= (f.windX * 0.03 + 0.004) * f.dt;
    this.scroll.y -= (f.windZ * 0.03 + 0.0025) * f.dt;
    (this.haze.material as THREE.ShaderMaterial).uniforms.uDensity.value = haze * HAZE_ALPHA;
    const low = (this.low.material as THREE.ShaderMaterial).uniforms;
    low.uDensity.value = lowFog * LOW_ALPHA;
    low.uLevel.value = lowFog;
    this.haze.visible = haze > 0.002;
    this.low.visible = lowFog > 0.002;
  }

  dispose(): void {
    for (const mesh of [this.haze, this.low]) {
      mesh.removeFromParent();
      mesh.geometry.dispose();
      (mesh.material as THREE.ShaderMaterial).dispose();
    }
  }
}
