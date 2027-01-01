/* The dance floor: glossy black tiles in front of the stage.
   High/medium quality add a real planar reflection (a mirrored render of the scene, drawn as an
   additive layer on top of the lit floor so the tiles still respond to lights).
   Low quality skips the extra render and fakes the gloss with a shinier material. */
import * as THREE from 'three';
import { Reflector } from 'three/addons/objects/Reflector.js';
import { STAGE } from '../core/layout';
import type { QualitySettings } from './quality';

/** Footprint of the dance floor in metres. */
export const DANCE_FLOOR = { halfWidth: 6.5, back: STAGE.front, front: 6 };
const TILE = 1; // metres per tile

/** Replaces the Reflector's opaque mirror shader: a Fresnel-weighted, slightly blurred
    reflection broken up by tile seams and a small per-tile tilt, output for additive blending. */
const GlossShader = {
  name: 'DanceFloorGloss',
  uniforms: {
    color: { value: null },
    tDiffuse: { value: null },
    textureMatrix: { value: null },
    strength: { value: 0.9 },
    blur: { value: 0.004 },
    tile: { value: TILE },
  },
  vertexShader: /* glsl */ `
    uniform mat4 textureMatrix;
    varying vec4 vUv;
    varying vec3 vWorld;
    void main() {
      vUv = textureMatrix * vec4(position, 1.0);
      vec4 world = modelMatrix * vec4(position, 1.0);
      vWorld = world.xyz;
      gl_Position = projectionMatrix * viewMatrix * world;
    }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform vec3 color;
    uniform float strength;
    uniform float blur;
    uniform float tile;
    varying vec4 vUv;
    varying vec3 vWorld;

    vec2 hash2(vec2 p) {
      vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
      q += dot(q, q.yzx + 33.33);
      return fract((q.xx + q.yz) * q.zy);
    }

    void main() {
      vec2 cell = vWorld.xz / tile;
      vec2 id = floor(cell);
      vec2 f = fract(cell);
      // Thin dark seams between tiles.
      float seam = smoothstep(0.0, 0.012, f.x) * smoothstep(0.0, 0.012, 1.0 - f.x)
                 * smoothstep(0.0, 0.012, f.y) * smoothstep(0.0, 0.012, 1.0 - f.y);
      // No two tiles lie perfectly flat: shift each tile's reflection a little.
      vec2 tilt = (hash2(id) - 0.5) * 0.008;

      vec2 uv = vUv.xy / vUv.w + tilt;
      vec3 refl = texture2D(tDiffuse, uv).rgb * 0.4;
      refl += texture2D(tDiffuse, uv + vec2(blur, 0.0)).rgb * 0.15;
      refl += texture2D(tDiffuse, uv - vec2(blur, 0.0)).rgb * 0.15;
      refl += texture2D(tDiffuse, uv + vec2(0.0, blur * 2.0)).rgb * 0.15;
      refl += texture2D(tDiffuse, uv - vec2(0.0, blur * 2.0)).rgb * 0.15;

      // Schlick Fresnel: a polished floor mirrors most at grazing angles.
      vec3 view = normalize(cameraPosition - vWorld);
      float fresnel = 0.07 + 0.93 * pow(1.0 - clamp(view.y, 0.0, 1.0), 4.0);

      gl_FragColor = vec4(refl * color * (strength * fresnel * seam), 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
};

function tileTexture(): THREE.CanvasTexture {
  const size = 256;
  const cells = 4;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const g = canvas.getContext('2d')!;
  const step = size / cells;
  for (let y = 0; y < cells; y++) {
    for (let x = 0; x < cells; x++) {
      // Deterministic per-tile shade so the pattern is the same on every load.
      const shade = 150 + ((x * 7 + y * 13 + x * y * 5) % 6) * 18;
      g.fillStyle = `rgb(${shade},${shade},${shade + 6})`;
      g.fillRect(x * step, y * step, step, step);
    }
  }
  g.strokeStyle = 'rgb(40,40,44)';
  g.lineWidth = 2;
  for (let i = 0; i <= cells; i++) {
    g.beginPath(); g.moveTo(i * step, 0); g.lineTo(i * step, size); g.stroke();
    g.beginPath(); g.moveTo(0, i * step); g.lineTo(size, i * step); g.stroke();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

export interface DanceFloor {
  readonly object: THREE.Group;
  /** Apply a quality level; width and height are the drawing-buffer size in pixels. */
  configure(settings: QualitySettings, width: number, height: number): void;
  dispose(): void;
}

export function createDanceFloor(): DanceFloor {
  const width = DANCE_FLOOR.halfWidth * 2;
  const depth = DANCE_FLOOR.front - DANCE_FLOOR.back;
  const centreZ = (DANCE_FLOOR.front + DANCE_FLOOR.back) / 2;

  const object = new THREE.Group();
  object.name = 'dance-floor';

  const map = tileTexture();
  map.repeat.set(width / (TILE * 4), depth / (TILE * 4));
  const material = new THREE.MeshStandardMaterial({ color: 0x1b1c20, map, roughness: 0.5, metalness: 0.1 });
  const geometry = new THREE.PlaneGeometry(width, depth);
  const tiles = new THREE.Mesh(geometry, material);
  tiles.rotation.x = -Math.PI / 2;
  tiles.position.set(0, 0.002, centreZ);
  object.add(tiles);

  const gloss = new Reflector(geometry, { textureWidth: 256, textureHeight: 256, clipBias: 0.003, shader: GlossShader, multisample: 0, color: 0xffffff });
  const glossMaterial = gloss.material as THREE.ShaderMaterial;
  glossMaterial.transparent = true;
  glossMaterial.blending = THREE.AdditiveBlending;
  glossMaterial.depthWrite = false;
  gloss.rotation.x = -Math.PI / 2;
  gloss.position.set(0, 0.004, centreZ);
  gloss.renderOrder = 1; // after the opaque venue, before beams (10) and particles (20)
  object.add(gloss);

  return {
    object,
    configure(settings, bufferWidth, bufferHeight) {
      gloss.visible = settings.reflection > 0;
      if (gloss.visible) {
        const w = Math.max(64, Math.round(bufferWidth * settings.reflection));
        const h = Math.max(64, Math.round(bufferHeight * settings.reflection));
        gloss.getRenderTarget().setSize(w, h);
        // Keep the blur about the same width on screen whatever the target resolution.
        glossMaterial.uniforms.blur.value = 1.5 / w;
      }
      // Without the mirrored render, a smoother surface lets the venue lights leave sharper
      // highlights on the tiles, which reads as gloss for almost no cost.
      material.roughness = gloss.visible ? 0.5 : 0.22;
      material.metalness = gloss.visible ? 0.1 : 0.45;
    },
    dispose() {
      gloss.dispose();
      geometry.dispose();
      material.dispose();
      map.dispose();
    },
  };
}
