/* Everything made of light rather than metal: the beams in the air, the pools where they
   land and the glow at each lens. Three instanced draws, all additive, none writing depth. */
import * as THREE from 'three';
import { ROOM } from '../core/layout';
import type { Surface } from './surfaces';

/** One beam's optics, filled in by the rig and copied into the instance buffers. */
export interface BeamDraw {
  ox: number; oy: number; oz: number;                 // lens centre
  qx: number; qy: number; qz: number; qw: number;     // orientation: local +Z is the beam axis
  r0: number; k: number;                              // radius at the lens, and growth per metre
  focus: number; gobo: number; angle: number;         // edge softness, gobo slot, gobo rotation in radians
  r: number; g: number; b: number; level: number;     // linear colour and output
}

/* GLSL shared by the beam and pool shaders. Gobo coordinates are in beam radii: the open
   aperture is the unit disc. The five patterns are drawn as distance fields so they stay
   sharp at any size. */
const COMMON = /* glsl */ `
vec3 qrot(vec4 q, vec3 v) { return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }

// Brightness across the beam: x is the distance from the axis in beam radii.
// Hard focus gives a flat disc with a crisp rim; soft focus a hot centre that feathers out.
float edgeProfile(float x, float focus) {
  float s = mix(0.04, 0.9, focus);
  float rim = 1.0 - smoothstep(1.0 - s, 1.0 + 0.35 * s, x);
  return rim * mix(1.0, 0.2 + 1.5 * exp(-2.2 * x * x), focus * 0.8);
}

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float noise2(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x), mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x), f.y);
}

float goboMask(float id, vec2 p, float s) {
  float r = length(p), a = atan(p.y, p.x);
  if (id < 1.5) {                       // 1 dots: six round holes about a centre hole
    float sector = 6.2831853 / 6.0;
    float local = mod(a + sector * 0.5, sector) - sector * 0.5;
    float d = min(length(r * vec2(cos(local), sin(local)) - vec2(0.62, 0.0)), r);
    return 1.0 - smoothstep(0.17 - s, 0.17 + s, d);
  }
  if (id < 2.5) {                       // 2 bars: parallel slots
    return 1.0 - smoothstep(0.2 - s, 0.2 + s, abs(fract(p.y * 2.4 + 0.5) - 0.5));
  }
  if (id < 3.5) {                       // 3 star: five points
    float point = 0.5 + 0.5 * cos(5.0 * a);
    return 1.0 - smoothstep(-s, s, r - mix(0.3, 0.9, point * point * point));
  }
  if (id < 4.5) {                       // 4 breakup: irregular foliage
    float n = 0.65 * noise2(p * 3.1 + 11.7) + 0.35 * noise2(p * 7.3 + 3.1);
    return smoothstep(0.5 - s, 0.5 + s, n);
  }
  // 5 ring: an annulus broken into three arcs, so its rotation reads
  float band = 1.0 - smoothstep(0.13 - s, 0.13 + s, abs(r - 0.66));
  return band * smoothstep(0.1, 0.1 + 2.0 * s, abs(sin(1.5 * a)));
}
`;

/* How far past its nominal radius a beam is drawn, so a soft edge has room to feather. */
const MARGIN = '1.35';

const BEAM_VERT = /* glsl */ `
attribute vec4 aOrigin;   // xyz lens centre, w drawn length
attribute vec4 aQuat;
attribute vec4 aShape;    // r0, k, focus, gobo
attribute vec4 aColor;    // rgb, a output level
attribute vec4 aClip;     // plane the beam stops at: lit side is dot(p, xyz) + w > 0
attribute float aAngle;   // gobo rotation
varying vec3 vWorld;
flat varying vec3 vO;
flat varying vec3 vD;
flat varying vec3 vX;
flat varying vec3 vY;
flat varying vec4 vShape;
flat varying vec4 vColor;
flat varying vec4 vClip;
flat varying vec3 vExtra; // drawn length, cos and sin of the gobo rotation
flat varying float vInside;
${COMMON}
void main() {
  float len = aOrigin.w;
  vO = aOrigin.xyz;
  vD = qrot(aQuat, vec3(0.0, 0.0, 1.0));
  vX = qrot(aQuat, vec3(1.0, 0.0, 0.0));
  vY = qrot(aQuat, vec3(0.0, 1.0, 0.0));
  vShape = aShape; vColor = aColor; vClip = aClip;
  vExtra = vec3(len, cos(aAngle), sin(aAngle));

  // The unit cylinder (axis Y, -0.5..0.5) becomes a cone along the beam axis.
  float t = (position.y + 0.5) * len;
  float radius = (aShape.x + aShape.y * t) * ${MARGIN} + 0.01;
  vWorld = vO + qrot(aQuat, vec3(position.x * radius, -position.z * radius, t));

  // From outside we shade the near faces; with the camera inside the cone those are behind
  // the eye, so the far faces carry the beam instead.
  vec3 eye = cameraPosition - vO;
  float along = dot(eye, vD);
  float off = length(eye - vD * along);
  vInside = (along > -0.5 && along < len + 0.5 && off < (aShape.x + aShape.y * max(along, 0.0)) * ${MARGIN} + 0.5) ? 1.0 : 0.0;

  gl_Position = aColor.a > 0.0 ? projectionMatrix * viewMatrix * vec4(vWorld, 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
}
`;

/* The beam is not a textured surface. For every pixel the shader finds where the view ray
   enters and leaves the cone, then adds up the light scattered by haze along that stretch.
   That is what makes a beam brighter through its middle, soft at its silhouette and
   blinding when it points at you. */
const BEAM_FRAG = /* glsl */ `
uniform float uTime;
uniform float uHaze;
uniform int uSteps;
uniform vec3 uRoom;       // half width, height, half depth
varying vec3 vWorld;
flat varying vec3 vO;
flat varying vec3 vD;
flat varying vec3 vX;
flat varying vec3 vY;
flat varying vec4 vShape;
flat varying vec4 vColor;
flat varying vec4 vClip;
flat varying vec3 vExtra;
flat varying float vInside;
${COMMON}
float hash31(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float noise3(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(hash31(i), hash31(i + vec3(1, 0, 0)), f.x), mix(hash31(i + vec3(0, 1, 0)), hash31(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(hash31(i + vec3(0, 0, 1)), hash31(i + vec3(1, 0, 1)), f.x), mix(hash31(i + vec3(0, 1, 1)), hash31(i + vec3(1, 1, 1)), f.x), f.y),
    f.z);
}

void main() {
  if (gl_FrontFacing == (vInside > 0.5)) discard;

  vec3 V = normalize(vWorld - cameraPosition);
  vec3 w = cameraPosition - vO;
  float b = dot(V, vD), d = dot(V, w), e = dot(vD, w);
  float len = vExtra.x;

  // Ray against the (margin-widened) cone: a quadratic in the distance s along the ray.
  float r0 = vShape.x * ${MARGIN}, k = vShape.y * ${MARGIN};
  float q = r0 + k * e;
  float A = 1.0 - b * b - k * k * b * b;
  if (abs(A) < 1e-5) A = 1e-5;
  float B = d - e * b - q * k * b;
  float C = dot(w, w) - e * e - q * q;
  float disc = B * B - A * C;
  if (disc <= 0.0) discard;
  float root = sqrt(disc);
  float sA = (-B - root) / A, sB = (-B + root) / A;

  // Keep the part between the lens plane and the far end of the drawn cone.
  float lo = -1e6, hi = 1e6;
  if (abs(b) > 1e-4) {
    float t0 = -e / b, t1 = (len - e) / b;
    lo = min(t0, t1); hi = max(t0, t1);
  } else if (e < 0.0 || e > len) discard;
  lo = max(lo, 0.0);

  float s0, s1;
  if (A > 0.0) { s0 = max(sA, lo); s1 = min(sB, hi); }
  else {
    // A ray steeper than the cone's side enters once and never leaves. Of the two half-lines
    // one lies in the mirror-image cone behind the lens, which the length limits remove.
    s0 = lo; s1 = min(sB, hi);
    if (s1 <= s0) { s0 = max(sA, lo); s1 = hi; }
  }
  if (s1 <= s0) discard;

  // Jitter the sample positions per pixel so a few steps do not show as bands.
  float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  float ds = (s1 - s0) / float(uSteps);
  float sum = 0.0;
  for (int i = 0; i < uSteps; i++) {
    float s = s0 + (float(i) + jitter) * ds;
    vec3 rel = w + V * s;
    vec3 p = rel + vO;
    if (dot(p, vClip.xyz) + vClip.w < 0.0) continue;                               // past the surface it lands on
    if (abs(p.x) > uRoom.x || p.y < 0.0 || p.y > uRoom.y || abs(p.z) > uRoom.z) continue; // outside the room
    float t = e + b * s;
    float radius = vShape.x + vShape.y * t;
    vec3 across = rel - vD * t;
    vec2 uv = vec2(dot(across, vX), dot(across, vY)) / radius;
    float light = edgeProfile(length(uv), vShape.z);
    if (vShape.w > 0.5) {
      // A gobo blocks most of the aperture, which shows in haze as separate shafts.
      vec2 g = vec2(uv.x * vExtra.y - uv.y * vExtra.z, uv.x * vExtra.z + uv.y * vExtra.y);
      light *= 0.12 + 1.5 * goboMask(vShape.w, g, 0.12);
    }
    // The same light spread over a wider cross-section is dimmer per metre of air;
    // haze also absorbs a little along the throw.
    sum += light * exp(-0.045 * t) / (radius * (radius + 0.15));
  }
  sum *= ds;

  // Haze is never perfectly even: slow drifting density makes the beam breathe.
  vec3 mid = cameraPosition + V * (0.5 * (s0 + s1));
  vec3 drift = vec3(uTime * 0.11, -uTime * 0.05, uTime * 0.07);
  float density = 0.65 * noise3(mid * 0.55 + drift) + 0.35 * noise3(mid * 1.7 - drift * 1.6);
  float air = (0.035 + 0.965 * pow(uHaze, 0.8)) * mix(1.0, 0.45 + 1.1 * density, 0.75 * uHaze);

  gl_FragColor = vec4(vColor.rgb * (vColor.a * 0.11 * air * min(sum, 40.0)), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

const POOL_VERT = /* glsl */ `
attribute vec4 aRect;     // extent on the surface's two in-plane axes: u0, v0, u1, v1
attribute vec3 aPlane;    // axis index, coordinate on that axis, side the lit face points
attribute vec3 aOrigin;
attribute vec4 aQuat;
attribute vec4 aShape;
attribute vec4 aColor;
attribute float aAngle;
varying vec3 vWorld;
flat varying vec3 vO;
flat varying vec3 vD;
flat varying vec3 vX;
flat varying vec3 vY;
flat varying vec3 vN;
flat varying vec4 vShape;
flat varying vec4 vColor;
flat varying vec2 vSpin;
${COMMON}
void main() {
  vO = aOrigin;
  vD = qrot(aQuat, vec3(0.0, 0.0, 1.0));
  vX = qrot(aQuat, vec3(1.0, 0.0, 0.0));
  vY = qrot(aQuat, vec3(0.0, 1.0, 0.0));
  vShape = aShape; vColor = aColor;
  vSpin = vec2(cos(aAngle), sin(aAngle));

  vec2 uv = mix(aRect.xy, aRect.zw, position.xy + 0.5);
  float c = aPlane.y + aPlane.z * 0.012;                // lifted off the surface so it does not z-fight
  if (aPlane.x < 0.5) { vWorld = vec3(c, uv.x, uv.y); vN = vec3(aPlane.z, 0.0, 0.0); }
  else if (aPlane.x < 1.5) { vWorld = vec3(uv.x, c, uv.y); vN = vec3(0.0, aPlane.z, 0.0); }
  else { vWorld = vec3(uv.x, uv.y, c); vN = vec3(0.0, 0.0, aPlane.z); }

  gl_Position = aColor.a > 0.0 ? projectionMatrix * viewMatrix * vec4(vWorld, 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
}
`;

/* The pool is the cone projected onto the surface, worked out per pixel: every point on the
   floor asks where it sits in the beam's cross-section. That gives the right ellipse at any
   angle, a wall scallop for a grazing light, and the gobo in focus. */
const POOL_FRAG = /* glsl */ `
varying vec3 vWorld;
flat varying vec3 vO;
flat varying vec3 vD;
flat varying vec3 vX;
flat varying vec3 vY;
flat varying vec3 vN;
flat varying vec4 vShape;
flat varying vec4 vColor;
flat varying vec2 vSpin;
${COMMON}
void main() {
  vec3 rel = vWorld - vO;
  float t = dot(rel, vD);
  if (t < 0.05) discard;
  float radius = vShape.x + vShape.y * t;
  vec3 across = rel - vD * t;
  vec2 uv = vec2(dot(across, vX), dot(across, vY)) / radius;
  float light = edgeProfile(length(uv), vShape.z);
  if (light < 0.001) discard;
  if (vShape.w > 0.5) {
    vec2 g = vec2(uv.x * vSpin.x - uv.y * vSpin.y, uv.x * vSpin.y + uv.y * vSpin.x);
    light *= 1.6 * goboMask(vShape.w, g, mix(0.015, 0.16, vShape.z));
  }
  float facing = max(dot(vN, -rel) / length(rel), 0.0);
  float lux = facing * exp(-0.03 * t) / (radius * (radius + 0.35));
  gl_FragColor = vec4(vColor.rgb * (vColor.a * light * min(0.5 * lux, 1.3)), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

const GLOW_VERT = /* glsl */ `
attribute vec4 aCentre;   // xyz, w size in metres
attribute vec3 aDir;      // which way the lens faces
attribute vec4 aColor;
varying vec2 vUv;
flat varying vec3 vColor;
void main() {
  vUv = position.xy * 2.0;
  // A lens is brightest looked straight into and only a faint rim from the side.
  float facing = max(dot(aDir, normalize(cameraPosition - aCentre.xyz)), 0.0);
  vColor = aColor.rgb * aColor.a * (0.12 + 1.9 * facing * facing * facing);
  vec4 view = viewMatrix * vec4(aCentre.xyz, 1.0);
  view.xy += position.xy * aCentre.w * (0.6 + 0.4 * facing);
  gl_Position = aColor.a > 0.0 ? projectionMatrix * view : vec4(2.0, 2.0, 2.0, 1.0);
}
`;

const GLOW_FRAG = /* glsl */ `
varying vec2 vUv;
flat varying vec3 vColor;
void main() {
  float r = length(vUv);
  if (r >= 1.0) discard;
  float fall = 1.0 - r;
  float glow = 1.4 * exp(-r * r * 30.0) + 0.35 * fall * fall * fall;
  gl_FragColor = vec4(vColor * glow, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

const POOLS_PER_BEAM = 2;

function additive(vertexShader: string, fragmentShader: string, uniforms: Record<string, THREE.IUniform> = {}): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader, fragmentShader, uniforms,
    blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, side: THREE.DoubleSide,
  });
}

/** Add a per-instance attribute and return its array. `list` collects them so one loop can mark them all for upload. */
function instanced(list: THREE.InstancedBufferAttribute[], geometry: THREE.InstancedBufferGeometry, name: string, count: number, size: number): Float32Array {
  const attribute = new THREE.InstancedBufferAttribute(new Float32Array(count * size), size);
  attribute.setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute(name, attribute);
  list.push(attribute);
  return attribute.array as Float32Array;
}

/** Copy a source geometry's vertices into an instanced geometry with room for `count` instances. */
function instancedFrom(source: THREE.BufferGeometry, count: number): THREE.InstancedBufferGeometry {
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setIndex(source.getIndex());
  geometry.setAttribute('position', source.getAttribute('position'));
  geometry.instanceCount = count;
  return geometry;
}

export class Optics {
  readonly group = new THREE.Group();
  private readonly beams: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private readonly pools: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private readonly glows: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;

  private readonly bOrigin: Float32Array; private readonly bQuat: Float32Array; private readonly bShape: Float32Array;
  private readonly bColor: Float32Array; private readonly bClip: Float32Array; private readonly bAngle: Float32Array;
  private readonly pRect: Float32Array; private readonly pPlane: Float32Array; private readonly pOrigin: Float32Array;
  private readonly pQuat: Float32Array; private readonly pShape: Float32Array; private readonly pColor: Float32Array;
  private readonly pAngle: Float32Array;
  private readonly dynamic: THREE.InstancedBufferAttribute[] = [];
  private readonly gCentre: Float32Array; private readonly gDir: Float32Array; private readonly gColor: Float32Array;

  constructor(beamCount: number, glowCount: number) {
    const cone = instancedFrom(new THREE.CylinderGeometry(1, 1, 1, 28, 1, false), beamCount);
    this.bOrigin = instanced(this.dynamic, cone, 'aOrigin', beamCount, 4);
    this.bQuat = instanced(this.dynamic, cone, 'aQuat', beamCount, 4);
    this.bShape = instanced(this.dynamic, cone, 'aShape', beamCount, 4);
    this.bColor = instanced(this.dynamic, cone, 'aColor', beamCount, 4);
    this.bClip = instanced(this.dynamic, cone, 'aClip', beamCount, 4);
    this.bAngle = instanced(this.dynamic, cone, 'aAngle', beamCount, 1);
    this.beams = new THREE.Mesh(cone, additive(BEAM_VERT, BEAM_FRAG, {
      uTime: { value: 0 }, uHaze: { value: 0 }, uSteps: { value: 12 },
      uRoom: { value: new THREE.Vector3(ROOM.width / 2, ROOM.height, ROOM.depth / 2) },
    }));

    const poolCount = beamCount * POOLS_PER_BEAM;
    const quad = instancedFrom(new THREE.PlaneGeometry(1, 1), poolCount);
    this.pRect = instanced(this.dynamic, quad, 'aRect', poolCount, 4);
    this.pPlane = instanced(this.dynamic, quad, 'aPlane', poolCount, 3);
    this.pOrigin = instanced(this.dynamic, quad, 'aOrigin', poolCount, 3);
    this.pQuat = instanced(this.dynamic, quad, 'aQuat', poolCount, 4);
    this.pShape = instanced(this.dynamic, quad, 'aShape', poolCount, 4);
    this.pColor = instanced(this.dynamic, quad, 'aColor', poolCount, 4);
    this.pAngle = instanced(this.dynamic, quad, 'aAngle', poolCount, 1);
    this.pools = new THREE.Mesh(quad, additive(POOL_VERT, POOL_FRAG));

    const sprite = instancedFrom(new THREE.PlaneGeometry(1, 1), glowCount);
    this.gCentre = instanced(this.dynamic, sprite, 'aCentre', glowCount, 4);
    this.gDir = instanced(this.dynamic, sprite, 'aDir', glowCount, 3);
    this.gColor = instanced(this.dynamic, sprite, 'aColor', glowCount, 4);
    this.glows = new THREE.Mesh(sprite, additive(GLOW_VERT, GLOW_FRAG));

    for (const mesh of [this.pools, this.beams, this.glows]) {
      mesh.frustumCulled = false;   // the vertex shaders place every instance, so the bounds mean nothing
      mesh.renderOrder = 10;
      this.group.add(mesh);
    }
  }

  /** `length` is how far the cone is drawn; the plane (nx,ny,nz,nd) is where its light stops. */
  setBeam(i: number, b: BeamDraw, gain: number, length: number, nx: number, ny: number, nz: number, nd: number): void {
    const j = i * 4;
    this.bOrigin[j] = b.ox; this.bOrigin[j + 1] = b.oy; this.bOrigin[j + 2] = b.oz; this.bOrigin[j + 3] = length;
    this.bQuat[j] = b.qx; this.bQuat[j + 1] = b.qy; this.bQuat[j + 2] = b.qz; this.bQuat[j + 3] = b.qw;
    this.bShape[j] = b.r0; this.bShape[j + 1] = b.k; this.bShape[j + 2] = b.focus; this.bShape[j + 3] = b.gobo;
    this.bColor[j] = b.r; this.bColor[j + 1] = b.g; this.bColor[j + 2] = b.b; this.bColor[j + 3] = b.level * gain;
    this.bClip[j] = nx; this.bClip[j + 1] = ny; this.bClip[j + 2] = nz; this.bClip[j + 3] = nd;
    this.bAngle[i] = b.angle;
  }

  /** Switch a beam and both of its pools off. */
  hideBeam(i: number): void {
    this.bColor[i * 4 + 3] = 0;
    for (let n = 0; n < POOLS_PER_BEAM; n++) this.hidePool(i, n);
  }

  /** Pool `n` (0 or 1) of beam `i`, covering `rect` on a surface. */
  setPool(i: number, n: number, b: BeamDraw, gain: number, surface: Surface, rect: Float32Array): void {
    const p = i * POOLS_PER_BEAM + n, j = p * 4, t = p * 3;
    this.pRect[j] = rect[0]; this.pRect[j + 1] = rect[1]; this.pRect[j + 2] = rect[2]; this.pRect[j + 3] = rect[3];
    this.pPlane[t] = surface.axis; this.pPlane[t + 1] = surface.coord; this.pPlane[t + 2] = surface.sign;
    this.pOrigin[t] = b.ox; this.pOrigin[t + 1] = b.oy; this.pOrigin[t + 2] = b.oz;
    this.pQuat[j] = b.qx; this.pQuat[j + 1] = b.qy; this.pQuat[j + 2] = b.qz; this.pQuat[j + 3] = b.qw;
    this.pShape[j] = b.r0; this.pShape[j + 1] = b.k; this.pShape[j + 2] = b.focus; this.pShape[j + 3] = b.gobo;
    this.pColor[j] = b.r; this.pColor[j + 1] = b.g; this.pColor[j + 2] = b.b; this.pColor[j + 3] = b.level * gain;
    this.pAngle[p] = b.angle;
  }

  hidePool(i: number, n: number): void {
    this.pColor[(i * POOLS_PER_BEAM + n) * 4 + 3] = 0;
  }

  setGlow(i: number, x: number, y: number, z: number, size: number, dx: number, dy: number, dz: number, r: number, g: number, b: number, level: number): void {
    const j = i * 4, t = i * 3;
    this.gCentre[j] = x; this.gCentre[j + 1] = y; this.gCentre[j + 2] = z; this.gCentre[j + 3] = size;
    this.gDir[t] = dx; this.gDir[t + 1] = dy; this.gDir[t + 2] = dz;
    this.gColor[j] = r; this.gColor[j + 1] = g; this.gColor[j + 2] = b; this.gColor[j + 3] = level;
  }

  /** Upload this frame's instance data. `steps` is the number of samples taken through each beam. */
  commit(time: number, haze: number, steps: number): void {
    const uniforms = this.beams.material.uniforms;
    uniforms.uTime.value = time;
    uniforms.uHaze.value = haze;
    uniforms.uSteps.value = steps;
    for (let i = 0; i < this.dynamic.length; i++) this.dynamic[i].needsUpdate = true;
  }

  dispose(): void {
    for (const mesh of [this.beams, this.pools, this.glows]) {
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
    this.group.removeFromParent();
  }
}
