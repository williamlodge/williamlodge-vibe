/* The pooled particle system. Every effect owns one ParticleLayer: fixed typed arrays,
   live particles packed at the front, drawn as one instanced quad mesh with a custom shader.
   Nothing here allocates after construction. */
import * as THREE from 'three';
import { STAGE } from '../core/layout';
import { BOUNDS, VENUE_LIGHT_GLSL, flow, groundAt, insideStage, sampleFlow, type Frame, type SharedUniforms } from './air';

/** How a layer's particles are drawn.
    puff: soft cloud sprite eroded by noise.  mote: small soft dot.
    confetti: flat rectangle tumbling in 3D.  bubble: rim-lit sphere. */
export type Style = 'puff' | 'mote' | 'confetti' | 'bubble';

export interface LayerOptions {
  capacity: number;
  style: Style;
  additive: boolean;
  /** Height of the sprite relative to its width (low fog is wide and flat). */
  aspect?: number;
  /** Metres above the floor over which a sprite fades out, so it never shows a hard edge where it meets the ground. */
  floorFade?: number;
  /** Brightness with no light on it at all. Additive layers use 0 so a blackout is black. */
  ambient?: number;
}

const VERTEX = /* glsl */ `
  attribute vec4 aPos;    // xyz centre, w size in metres
  attribute vec4 aColor;  // rgb, a opacity
  attribute vec4 aMisc;   // x seed, y and z per-style, w rotation (radians)
  uniform float uSizeScale, uAspect, uAmbient, uTime;
  uniform vec3 uLight;
  varying vec2 vUv;
  varying vec4 vColor;
  varying float vHeight, vSeed, vAux;
  ${VENUE_LIGHT_GLSL}

  void main() {
    float size = aPos.w * uSizeScale;
    vec3 lit = uAmbient + uLight * venueLight(aPos.xyz);
    vUv = position.xy;
    vSeed = aMisc.x;
    vAux = aMisc.y;
    vec3 world;
    #ifdef STYLE_CONFETTI
      // A rectangle lying flat, tumbled about two of its own axes, then turned to its heading.
      // aMisc.z is 1 once it has landed, which lays it flat again.
      float tumble = aMisc.y * (1.0 - aMisc.z);
      vec2 c = position.xy * vec2(1.0, 0.6) * size;
      vec3 p = vec3(c.x, 0.0, c.y);
      vec3 n = vec3(0.0, 1.0, 0.0);
      float ca = cos(tumble), sa = sin(tumble);
      p = vec3(p.x, -p.z * sa, p.z * ca);
      n = vec3(0.0, ca, sa);
      float cb = cos(tumble * 0.63), sb = sin(tumble * 0.63);
      p = vec3(p.x * cb - p.y * sb, p.x * sb + p.y * cb, p.z);
      n = vec3(-n.y * sb, n.y * cb, n.z);
      float cy = cos(aMisc.w), sy = sin(aMisc.w);
      p = vec3(p.x * cy + p.z * sy, p.y, -p.x * sy + p.z * cy);
      n = vec3(n.x * cy + n.z * sy, n.y, -n.x * sy + n.z * cy);
      world = aPos.xyz + p;
      // Paper flashes as it turns its face to the light.
      lit *= 0.4 + 0.6 * abs(dot(n, normalize(vec3(0.25, 1.0, 0.45))));
    #else
      // A billboard: the quad is spun in its own plane, then laid out along the camera's axes.
      float cr = cos(aMisc.w), sr = sin(aMisc.w);
      vec2 c = position.xy * vec2(1.0, uAspect);
      vec2 offset = vec2(c.x * cr - c.y * sr, c.x * sr + c.y * cr) * size;
      vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
      vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
      world = aPos.xyz + right * offset.x + up * offset.y;
    #endif
    vHeight = world.y - groundAt(aPos.xyz);
    vec4 view = viewMatrix * vec4(world, 1.0);
    gl_Position = projectionMatrix * view;

    float alpha = aColor.a;
    #ifdef STYLE_PUFF
      // A cloud the camera is inside would fill the screen with one flat sprite: fade it out instead.
      alpha *= smoothstep(0.2, 0.2 + size * 0.5, -view.z);
    #endif
    #ifdef STYLE_MOTE
      // Motes only show where there is light to catch, and glint as they turn.
      lit *= venueLight(aPos.xyz) * (0.55 + 0.45 * sin(uTime * (1.5 + aMisc.x * 4.0) + aMisc.x * 50.0));
    #endif
    vColor = vec4(aColor.rgb * lit, alpha);
  }
`;

const FRAGMENT = /* glsl */ `
  uniform sampler2D uNoise;
  uniform float uTime, uFloorFade;
  varying vec2 vUv;
  varying vec4 vColor;
  varying float vHeight, vSeed, vAux;

  void main() {
    vec3 color = vColor.rgb;
    float alpha = vColor.a;
    float d = length(vUv) * 2.0;   // 0 at the centre, 1 at the edge of the quad
    #ifdef STYLE_PUFF
      float body = smoothstep(1.0, 0.0, d);
      vec2 uv = vUv * 0.42 + vSeed * vec2(7.31, 3.17);
      float n = texture2D(uNoise, uv).r * 0.65 + texture2D(uNoise, uv * 2.7 + uTime * 0.008).r * 0.35;
      n = smoothstep(0.28, 0.72, n);
      // The noise thins the whole puff and cuts deepest at the edge, which gives wisps instead of a disc.
      alpha *= smoothstep(0.08, 0.75, body * (0.3 + 1.15 * n));
      color *= 0.7 + 0.6 * n;
    #endif
    #ifdef STYLE_MOTE
      float core = smoothstep(1.0, 0.0, d);
      alpha *= core * core;
    #endif
    #ifdef STYLE_BUBBLE
      // Thin bright rim with soap-film colours, a faint body, and two window highlights.
      float rim = smoothstep(0.62, 0.93, d) * smoothstep(1.0, 0.95, d);
      vec3 film = 0.6 + 0.4 * cos(6.2832 * (d * 1.4 + vSeed + vec3(0.0, 0.33, 0.67)));
      float hi = smoothstep(0.2, 0.0, length(vUv - vec2(-0.17, 0.2))) + 0.45 * smoothstep(0.13, 0.0, length(vUv - vec2(0.19, -0.21)));
      float body = 0.06 * smoothstep(1.0, 0.9, d);
      // vAux runs 0..1 as the bubble pops: the film breaks up into a ring of droplets.
      float burst = mix(1.0, step(0.5, fract(atan(vUv.y, vUv.x) * 2.2 + vSeed * 9.0)), vAux);
      color = color * (film * rim * burst + body) + vec3(hi) * (1.0 - vAux) * (0.35 + 0.65 * color);
      alpha *= step(d, 1.0);
    #endif
    alpha *= smoothstep(0.0, uFloorFade, vHeight);
    if (alpha < 0.002) discard;
    gl_FragColor = vec4(color, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const STRIDE = 4;

export class ParticleLayer {
  readonly capacity: number;
  /** Live particles occupy indices 0..count-1. */
  count = 0;
  /** Particles allowed right now; lowered from `capacity` on lower quality settings. */
  limit: number;
  /** x, y, z, size (metres) per particle. Uploaded to the GPU as is. */
  readonly pos: Float32Array;
  /** r, g, b, opacity per particle. */
  readonly col: Float32Array;
  /** seed, two per-style values, rotation per particle. */
  readonly misc: Float32Array;
  readonly vel: Float32Array;
  readonly age: Float32Array;
  readonly life: Float32Array;
  readonly mesh: THREE.Mesh;

  private readonly geometry = new THREE.InstancedBufferGeometry();
  private readonly material: THREE.ShaderMaterial;
  private readonly attributes: THREE.InstancedBufferAttribute[];
  private readonly range = { start: 0, count: 0 };

  constructor(options: LayerOptions, shared: SharedUniforms) {
    const n = (this.capacity = this.limit = options.capacity);
    this.pos = new Float32Array(n * STRIDE);
    this.col = new Float32Array(n * STRIDE);
    this.misc = new Float32Array(n * STRIDE);
    this.vel = new Float32Array(n * 3);
    this.age = new Float32Array(n);
    this.life = new Float32Array(n);

    const g = this.geometry;
    g.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    this.attributes = [this.pos, this.col, this.misc].map((array) => new THREE.InstancedBufferAttribute(array, STRIDE).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aPos', this.attributes[0]);
    g.setAttribute('aColor', this.attributes[1]);
    g.setAttribute('aMisc', this.attributes[2]);
    g.instanceCount = 0;

    this.material = new THREE.ShaderMaterial({
      uniforms: {
        ...shared,
        uSizeScale: { value: 1 },
        uAspect: { value: options.aspect ?? 1 },
        uFloorFade: { value: options.floorFade ?? 0.05 },
        uAmbient: { value: options.ambient ?? 0 },
      },
      defines: { [`STYLE_${options.style.toUpperCase()}`]: '' },
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: options.additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.mesh = new THREE.Mesh(g, this.material);
    this.mesh.frustumCulled = false;   // particles move every frame; a fixed bounding sphere would be wrong
    this.mesh.renderOrder = 20;
    this.mesh.visible = false;
  }

  /** Multiplier on every particle's size (the PARTICLE SIZE control). */
  set sizeScale(v: number) { this.material.uniforms.uSizeScale.value = v; }

  /** Start a particle. Returns its index, or -1 when the pool is full. The caller fills in colour and misc. */
  spawn(x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, size: number): number {
    if (this.count >= this.limit) return -1;
    const i = this.count++;
    const p = i * STRIDE, v = i * 3;
    this.pos[p] = x; this.pos[p + 1] = y; this.pos[p + 2] = z; this.pos[p + 3] = size;
    this.vel[v] = vx; this.vel[v + 1] = vy; this.vel[v + 2] = vz;
    this.age[i] = 0;
    this.life[i] = life;
    return i;
  }

  /** Recycle particle i by moving the last live particle into its slot.
      Loops that kill must therefore visit index i again (iterate backwards). */
  kill(i: number): void {
    const last = --this.count;
    if (i === last) return;
    const a = i * STRIDE, b = last * STRIDE;
    for (let k = 0; k < STRIDE; k++) {
      this.pos[a + k] = this.pos[b + k];
      this.col[a + k] = this.col[b + k];
      this.misc[a + k] = this.misc[b + k];
    }
    for (let k = 0; k < 3; k++) this.vel[i * 3 + k] = this.vel[last * 3 + k];
    this.age[i] = this.age[last];
    this.life[i] = this.life[last];
  }

  /** Move particle i through the air for one step. Its velocity relaxes towards the local air
      velocity (wind plus turbulence) at `drag` per second, which is what air resistance does;
      `gravity` is the net vertical acceleration (negative sinks, positive floats).
      The particle is kept inside the room and above the surface under it by `clearance`. */
  step(i: number, f: Frame, drag: number, gravity: number, wind: number, turbulence: number, clearance: number): void {
    const p = i * STRIDE, v = i * 3;
    const pos = this.pos, vel = this.vel;
    const x0 = pos[p], z0 = pos[p + 2];
    sampleFlow(x0, pos[p + 1], z0, f.time);
    const t = turbulence * f.turbulence;
    const k = 1 - Math.exp(-drag * f.dt);
    vel[v] += (f.windX * wind + flow[0] * t - vel[v]) * k;
    vel[v + 1] += (flow[1] * t * 0.5 - vel[v + 1]) * k + gravity * f.dt;
    vel[v + 2] += (f.windZ * wind + flow[2] * t - vel[v + 2]) * k;

    let x = x0 + vel[v] * f.dt;
    let y = pos[p + 1] + vel[v + 1] * f.dt;
    let z = z0 + vel[v + 2] * f.dt;
    if (x > BOUNDS.x || x < -BOUNDS.x) { x = Math.max(-BOUNDS.x, Math.min(BOUNDS.x, x)); vel[v] = 0; }
    if (z > BOUNDS.z || z < -BOUNDS.z) { z = Math.max(-BOUNDS.z, Math.min(BOUNDS.z, z)); vel[v + 2] = 0; }
    if (y > BOUNDS.y) { y = BOUNDS.y; vel[v + 1] = 0; }
    // The stage is a solid box: something below deck height cannot drift into it from the floor.
    if (y < STAGE.height && insideStage(x, z) && !insideStage(x0, z0)) {
      x = x0; z = z0; vel[v] = 0; vel[v + 2] = 0;
    }
    const floor = groundAt(x, z) + clearance;
    if (y < floor) { y = floor; if (vel[v + 1] < 0) vel[v + 1] = 0; }
    pos[p] = x; pos[p + 1] = y; pos[p + 2] = z;
  }

  /** Send this frame's live particles to the GPU. */
  commit(): void {
    this.geometry.instanceCount = this.count;
    this.mesh.visible = this.count > 0;
    if (this.count === 0) return;
    // three.js empties `updateRanges` after each upload, so the same range object is queued again every frame.
    this.range.count = this.count * STRIDE;
    for (let k = 0; k < this.attributes.length; k++) {
      this.attributes[k].updateRanges.push(this.range);
      this.attributes[k].needsUpdate = true;
    }
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.geometry.dispose();
    this.material.dispose();
  }
}
