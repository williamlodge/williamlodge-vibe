/* The LED screens in the venue. Every layout is built from square cabinets; a screen is one
   quad whose shader draws each LED as a round dot and marks the cabinet joins, so a wall of
   160 cabinets still costs one draw call. Behind each face sits a dark housing, and a soft
   additive halo, a floor spill and one low light carry the wall's average colour into the room. */
import * as THREE from 'three';
import { BOOTH, LED_WALL, STAGE } from '../core/layout';
import type { LedLayout } from '../core/state';
import { clamp, lerp } from '../core/util';

/** LED counts of the pixel source for the active layout. */
export interface Grid { cols: number; rows: number; perCabinet: number }

interface Plan {
  /** Cabinet edge in metres and how many LEDs it holds at the finest and coarsest pitch. */
  cabinet: number; fine: number; coarse: number;
  cabsX: number; cabsY: number;
  /** Screen centres. Two entries for the side screens. */
  at: [number, number, number][];
  /** Turn towards the centre line, radians, mirrored for the second screen. */
  yaw: number;
  /** Length of the glow thrown on the floor in front, metres. 0 for screens that hang clear of it. */
  spill: number;
}

const DECK = STAGE.height;
const PLANS: Record<LedLayout, Plan> = {
  backdrop: { cabinet: 0.5, fine: 12, coarse: 3.2, cabsX: Math.round(LED_WALL.width / 0.5), cabsY: Math.round(LED_WALL.height / 0.5),
    at: [[0, LED_WALL.centerY, LED_WALL.z]], yaw: 0, spill: 3.2 },
  // Resized from `led.aspect` in configure().
  center: { cabinet: 0.5, fine: 12, coarse: 3.2, cabsX: 16, cabsY: 8, at: [[0, LED_WALL.centerY, LED_WALL.z]], yaw: 0, spill: 3.2 },
  sides: { cabinet: 0.5, fine: 16, coarse: 6, cabsX: 5, cabsY: 9,
    at: [[-(STAGE.width / 2 - 1.3), DECK + 0.45 + 2.25, LED_WALL.z + 0.25], [STAGE.width / 2 - 1.3, DECK + 0.45 + 2.25, LED_WALL.z + 0.25]], yaw: 0.28, spill: 2.6 },
  booth: { cabinet: 0.3, fine: 20, coarse: 8, cabsX: 8, cabsY: 2,
    at: [[BOOTH.x, BOOTH.y + 0.1 + 0.3, BOOTH.z + BOOTH.depth / 2 + 0.1]], yaw: 0, spill: 1.1 },
  marquee: { cabinet: 0.75, fine: 32, coarse: 12, cabsX: 16, cabsY: 1,
    at: [[0, LED_WALL.centerY + LED_WALL.height / 2 + 0.1 + 0.375, LED_WALL.z]], yaw: 0, spill: 0 },
};
const LAYOUTS = Object.keys(PLANS) as LedLayout[];
const HALO_REACH = 1.2;   // metres the halo extends beyond the screen edge

const FACE_VERTEX = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vNormal;
  varying vec3 vView;
  void main() {
    vUv = uv;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vNormal = normalize(normalMatrix * normal);
    vView = -mv.xyz;
    gl_Position = projectionMatrix * mv;
  }`;

const FACE_FRAGMENT = /* glsl */ `
  uniform sampler2D uMap;
  uniform vec2 uRes;        // LEDs across and down
  uniform float uCabinet;   // LEDs along one cabinet edge
  uniform float uLevel;
  uniform float uGlow;
  uniform float uSeams;
  varying vec2 vUv;
  varying vec3 vNormal;
  varying vec3 vView;

  vec3 led(vec2 cell) { return texture2D(uMap, (clamp(cell, vec2(0.0), uRes - 1.0) + 0.5) / uRes).rgb; }
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }

  void main() {
    vec2 p = vUv * uRes;
    vec2 f = fract(p) - 0.5;
    float d = length(f);
    // How many LEDs one screen pixel covers. Small = close up, large = far away.
    float footprint = max(fwidth(p.x), fwidth(p.y));

    // Close up: a round emitter with a soft edge and a halo spilling into the gap.
    float edge = clamp(footprint * 0.75, 0.02, 0.3);
    float emitter = 1.0 - smoothstep(0.34 - edge, 0.34 + edge, d);
    float halo = uGlow * 0.45 * exp(-d * d * 7.0);
    vec3 near = led(floor(p)) * (emitter * 1.5 + halo);

    // Far away the dots are smaller than a screen pixel and would shimmer, so blend to the
    // plain picture at the same average brightness, filtered across neighbouring LEDs.
    vec2 q = p - 0.5;
    vec2 c = floor(q);
    vec2 w = q - c;
    vec3 far = mix(mix(led(c), led(c + vec2(1.0, 0.0)), w.x), mix(led(c + vec2(0.0, 1.0)), led(c + vec2(1.0, 1.0)), w.x), w.y)
      * (0.54 + 0.19 * uGlow);
    float distant = smoothstep(0.3, 0.67, footprint);
    vec3 color = mix(near, far, distant);

    // Cabinet joins: a dark line, plus the slight mismatch in output between neighbouring cabinets.
    vec2 cab = p / uCabinet;
    vec2 toJoin = min(fract(cab), 1.0 - fract(cab)) * uCabinet;
    float lineWidth = max(0.1, footprint * 0.6);
    float seam = uSeams * (1.0 - smoothstep(lineWidth * 0.5, lineWidth, min(toJoin.x, toJoin.y)));
    color *= (1.0 + uSeams * (hash(floor(cab)) - 0.5) * 0.08) * (1.0 - seam * mix(0.9, 0.3, distant));

    // LEDs are brightest head-on.
    float facing = abs(dot(normalize(vNormal), normalize(vView)));
    color *= mix(0.5, 1.0, pow(facing, 0.7)) * uLevel;

    vec3 substrate = vec3(0.0055, 0.0055, 0.0065) * (1.0 - seam * 0.8);
    gl_FragColor = vec4(substrate + color, 1.0);
    #include <colorspace_fragment>
  }`;

const GLOW_VERTEX = /* glsl */ `
  varying vec2 vUv;
  varying vec2 vMetres;
  varying vec2 vSize;
  void main() {
    vUv = uv;
    // The quad is a unit square scaled by the mesh, so the scale is its size in metres.
    vSize = vec2(length(modelMatrix[0].xyz), length(modelMatrix[1].xyz));
    vMetres = position.xy * vSize;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }`;

const HALO_FRAGMENT = /* glsl */ `
  uniform vec3 uColor;
  uniform float uStrength;
  varying vec2 vMetres;
  varying vec2 vSize;
  void main() {
    vec2 q = abs(vMetres) - (vSize * 0.5 - ${HALO_REACH.toFixed(2)});
    float outside = length(max(q, 0.0));
    float onScreen = step(max(q.x, q.y), 0.0);
    float a = exp(-outside * 3.2) * mix(1.0, 0.15, onScreen) * (1.0 - smoothstep(${(HALO_REACH * 0.5).toFixed(2)}, ${HALO_REACH.toFixed(2)}, outside));
    gl_FragColor = vec4(uColor * a * uStrength, 1.0);
    #include <colorspace_fragment>
  }`;

const SPILL_FRAGMENT = /* glsl */ `
  uniform vec3 uColor;
  uniform float uStrength;
  varying vec2 vUv;
  void main() {
    // v = 1 at the foot of the screen, 0 at the far end of the spill.
    float a = exp(-(1.0 - vUv.y) * 3.5) * smoothstep(0.0, 0.2, vUv.x) * smoothstep(1.0, 0.8, vUv.x) * smoothstep(0.0, 0.25, vUv.y);
    gl_FragColor = vec4(uColor * a * uStrength, 1.0);
    #include <colorspace_fragment>
  }`;

/** One physical screen: face, housing, halo and floor spill. */
interface Screen { group: THREE.Group; face: THREE.Mesh; housing: THREE.Mesh; halo: THREE.Mesh; spill: THREE.Mesh }

export class Wall {
  readonly grid: Grid = { cols: 0, rows: 0, perCabinet: 0 };
  private root = new THREE.Group();
  private plane = new THREE.PlaneGeometry(1, 1);
  private box = new THREE.BoxGeometry(1, 1, 1);
  private faceMaterial: THREE.ShaderMaterial;
  private haloMaterial: THREE.ShaderMaterial;
  private spillMaterial: THREE.ShaderMaterial;
  private housingMaterial = new THREE.MeshStandardMaterial({ color: 0x0b0b0d, roughness: 0.85, metalness: 0.2 });
  private screens = new Map<LedLayout, Screen[]>();
  private light = new THREE.PointLight(0xffffff, 0, 14, 2);
  private color = new THREE.Color(0, 0, 0);     // smoothed average of the picture, linear
  private target = new THREE.Color(0, 0, 0);
  private layout: LedLayout | '' = '';
  private aspect = -1;
  private centerAspect = -1;     // the aspect the centre screen was last sized for
  private pitch = -1;

  constructor(private scene: THREE.Scene, texture: THREE.Texture) {
    this.faceMaterial = new THREE.ShaderMaterial({
      vertexShader: FACE_VERTEX, fragmentShader: FACE_FRAGMENT,
      uniforms: {
        uMap: { value: texture }, uRes: { value: new THREE.Vector2(1, 1) }, uCabinet: { value: 1 },
        uLevel: { value: 0 }, uGlow: { value: 0 }, uSeams: { value: 0 },
      },
    });
    const additive = { transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false } as const;
    this.haloMaterial = new THREE.ShaderMaterial({
      vertexShader: GLOW_VERTEX, fragmentShader: HALO_FRAGMENT, ...additive,
      uniforms: { uColor: { value: this.color }, uStrength: { value: 0 } },
    });
    this.spillMaterial = new THREE.ShaderMaterial({
      vertexShader: GLOW_VERTEX, fragmentShader: SPILL_FRAGMENT, ...additive,
      // The spill lies on the deck; the offset keeps it from fighting the deck surface for depth.
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
      uniforms: { uColor: { value: this.color }, uStrength: { value: 0 } },
    });

    for (const layout of LAYOUTS) {
      const list = PLANS[layout].at.map(() => {
        const group = new THREE.Group();
        const face = new THREE.Mesh(this.plane, this.faceMaterial);
        const housing = new THREE.Mesh(this.box, this.housingMaterial);
        const halo = new THREE.Mesh(this.plane, this.haloMaterial);
        halo.renderOrder = 10;
        const spill = new THREE.Mesh(this.plane, this.spillMaterial);
        spill.renderOrder = 10;
        spill.rotation.x = -Math.PI / 2;
        group.add(housing, face, halo);
        group.visible = false;
        spill.visible = false;
        this.root.add(group, spill);
        return { group, face, housing, halo, spill };
      });
      this.screens.set(layout, list);
      this.place(layout);
    }
    this.root.name = 'led-wall';
    this.root.add(this.light);
    scene.add(this.root);
  }

  /** Size and position one layout's meshes from its plan. */
  private place(layout: LedLayout): void {
    const plan = PLANS[layout];
    const w = plan.cabsX * plan.cabinet, h = plan.cabsY * plan.cabinet;
    this.screens.get(layout)!.forEach((screen, i) => {
      const [x, y, z] = plan.at[i];
      screen.group.position.set(x, y, z);
      screen.group.rotation.y = x < 0 ? plan.yaw : -plan.yaw;
      screen.face.scale.set(w, h, 1);
      screen.housing.scale.set(w + 0.06, h + 0.06, 0.12);
      screen.housing.position.z = -0.065;
      screen.halo.scale.set(w + HALO_REACH * 2, h + HALO_REACH * 2, 1);
      screen.halo.position.z = 0.03;
      screen.spill.scale.set(w + 1.6, plan.spill, 1);
      screen.spill.position.set(x, DECK + 0.02, z + 0.06 + plan.spill / 2);
    });
  }

  /** Apply the layout, centre-screen aspect and pixel pitch. Returns true when the LED grid changed size. */
  configure(layout: LedLayout, aspect: number, pitch: number): boolean {
    if (layout === this.layout && aspect === this.aspect && pitch === this.pitch) return false;
    const plan = PLANS[layout] ?? PLANS.backdrop;
    const active = PLANS[layout] ? layout : 'backdrop';
    if (active === 'center' && aspect !== this.centerAspect) {
      this.centerAspect = aspect;
      // 1:1 up to 32:9, fitted inside the backdrop's outline in whole cabinets.
      const ratio = lerp(1, 32 / 9, clamp(aspect));
      const maxX = PLANS.backdrop.cabsX, maxY = PLANS.backdrop.cabsY;
      if (ratio <= maxX / maxY) { plan.cabsY = maxY; plan.cabsX = clamp(Math.round(maxY * ratio), maxY, maxX); }
      else { plan.cabsX = maxX; plan.cabsY = clamp(Math.round(maxX / ratio), 4, maxY); }
      this.place('center');
    }
    this.layout = layout; this.aspect = aspect; this.pitch = pitch;
    for (const id of LAYOUTS) {
      for (const screen of this.screens.get(id)!) {
        screen.group.visible = id === active;
        screen.spill.visible = id === active && PLANS[id].spill > 0;
      }
    }
    // The light sits in front of the screen, or between the pair.
    const at = plan.at;
    this.light.position.set(at.length > 1 ? 0 : at[0][0], at[0][1], at[0][2] + 1.5);

    const perCabinet = Math.max(2, Math.round(lerp(plan.fine, plan.coarse, clamp(pitch))));
    const cols = plan.cabsX * perCabinet, rows = plan.cabsY * perCabinet;
    const grid = this.grid;
    const resized = cols !== grid.cols || rows !== grid.rows;
    grid.cols = cols; grid.rows = rows; grid.perCabinet = perCabinet;
    const uniforms = this.faceMaterial.uniforms;
    (uniforms.uRes.value as THREE.Vector2).set(cols, rows);
    uniforms.uCabinet.value = perCabinet;
    return resized;
  }

  /** Per-frame: output level, look, and the average picture colour (0..255 sRGB) that feeds the glow. */
  update(level: number, glow: number, seams: boolean, average: Float32Array, haze: number, dt: number): void {
    const uniforms = this.faceMaterial.uniforms;
    uniforms.uLevel.value = level;
    uniforms.uGlow.value = clamp(glow);
    uniforms.uSeams.value = seams ? 1 : 0;
    this.target.setRGB(average[0] / 255, average[1] / 255, average[2] / 255, THREE.SRGBColorSpace);
    this.color.lerp(this.target, Math.min(1, dt * 8));        // ease, so cuts in the picture do not flash the room
    const spread = level * (0.35 + 0.65 * clamp(glow));
    this.haloMaterial.uniforms.uStrength.value = spread * (0.2 + 0.6 * clamp(haze));
    this.spillMaterial.uniforms.uStrength.value = spread * 0.8;
    this.light.color.copy(this.color);
    this.light.intensity = spread * 14;
  }

  dispose(): void {
    this.scene.remove(this.root);
    this.plane.dispose(); this.box.dispose();
    this.faceMaterial.dispose(); this.haloMaterial.dispose(); this.spillMaterial.dispose(); this.housingMaterial.dispose();
    this.light.dispose();
  }
}
