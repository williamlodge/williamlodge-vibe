/* The mirror ball and the light it throws round the room.
   The facets are one InstancedMesh on a unit sphere. Each frame every facet is shaded on the
   CPU from the four pinspots (a few thousand dot products), and a subset of the facets is
   ray-traced against the room box to place the reflected spots, so what you see on the ball
   and what sweeps across the walls come from the same mirrors. */
import * as THREE from 'three';
import { BALL, FIXTURES, ROOM, STAGE } from '../core/layout';
import { outputLevel, type ShowState } from '../core/state';
import type { Modulation } from '../core/contracts';
import { clamp, hexToRgb, lerp } from '../core/util';
import type { QualitySettings } from './quality';

const PINSPOTS = FIXTURES.filter((f) => f.type === 'pinspot');
const MAX_RPM = 12;
const REDUCED_MOTION_RPM = 3;
const MAX_SPOTS_PER_PIN = 420;
const MAX_SPOTS = MAX_SPOTS_PER_PIN * PINSPOTS.length;
const SURFACE_OFFSET = 0.012;   // lift spots off the surface so they never z-fight with it
const LINK_PITCH = 0.05;
const MAX_LINKS = Math.ceil((BALL.ceilingY - BALL.minY) / LINK_PITCH);

/** Small deterministic generator so the ball is tiled the same way on every load. */
function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Rings of mirrors: `facet` 0 gives many small tiles, 1 a few large ones. */
const ringsFor = (facet: number): number => Math.round(lerp(46, 14, clamp(facet)));

interface Facets {
  count: number;
  /** Unit normals in the ball's own frame, slightly off true so reflections are not a perfect grid. */
  normals: Float32Array;
  /** Per-facet random 0..1, for tarnish and twinkle. */
  seeds: Float32Array;
  /** Facet indices in shuffled order: the first N are the ones that throw reflections. */
  order: Uint32Array;
}

const spotVertex = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vColor;
  void main() {
    vUv = uv;
    vColor = instanceColor;
    gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
  }`;

const spotFragment = /* glsl */ `
  uniform float softness;
  varying vec2 vUv;
  varying vec3 vColor;
  void main() {
    vec2 p = abs(vUv * 2.0 - 1.0);
    // Crisp reflections keep the square outline of the mirror; soft ones round off into blobs.
    float d = mix(max(p.x, p.y), length(p), 0.3 + 0.7 * softness);
    // The quad is twice the size of the spot itself: the core fills the middle, a faint halo the rest.
    float core = 1.0 - smoothstep(mix(0.26, 0.0, softness), 0.5 + 0.5 * softness, d);
    float halo = 1.0 - smoothstep(0.0, 1.0, length(p));
    gl_FragColor = vec4(vColor * (core * core + 0.2 * halo * halo), 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

export interface MirrorBall {
  readonly object: THREE.Group;
  /** Centre and radius in metres, refreshed every frame. */
  readonly info: { x: number; y: number; z: number; radius: number };
  update(dt: number, time: number, state: ShowState, mod: Modulation, camera: THREE.Camera, roomTint: THREE.Color): void;
  configure(settings: QualitySettings): void;
  dispose(): void;
}

export function createMirrorBall(): MirrorBall {
  const object = new THREE.Group();
  object.name = 'mirror-ball';
  const info = { x: BALL.x, y: lerp(BALL.minY, BALL.maxY, 0.5), z: BALL.z, radius: 0.5 };

  /* ---- the ball ---- */
  const spinner = new THREE.Group();            // scaled to the radius and turned about Y
  object.add(spinner);
  const coreGeo = new THREE.SphereGeometry(0.985, 32, 20);
  const coreMat = new THREE.MeshStandardMaterial({ color: 0x08080a, roughness: 0.6 });
  spinner.add(new THREE.Mesh(coreGeo, coreMat));
  const facetGeo = new THREE.PlaneGeometry(1, 1);
  const facetMat = new THREE.MeshBasicMaterial();   // colour comes per facet, already lit
  let facetMesh: THREE.InstancedMesh | null = null;
  let facets: Facets = { count: 0, normals: new Float32Array(0), seeds: new Float32Array(0), order: new Uint32Array(0) };
  let builtRings = 0;

  function buildFacets(rings: number): void {
    if (facetMesh) { spinner.remove(facetMesh); facetMesh.dispose(); }
    const random = mulberry32(rings * 7919);
    const perRing: number[] = [];
    let count = 0;
    for (let j = 0; j < rings; j++) {
      const n = Math.max(3, Math.round(2 * rings * Math.sin(((j + 0.5) * Math.PI) / rings)));
      perRing.push(n);
      count += n;
    }
    const normals = new Float32Array(count * 3);
    const seeds = new Float32Array(count);
    const mesh = new THREE.InstancedMesh(facetGeo, facetMat, count);
    mesh.instanceMatrix.setUsage(THREE.StaticDrawUsage);
    const matrix = new THREE.Matrix4(), position = new THREE.Vector3(), normal = new THREE.Vector3();
    const quaternion = new THREE.Quaternion(), scale = new THREE.Vector3(), forward = new THREE.Vector3(0, 0, 1);
    const twist = new THREE.Quaternion();
    const jitter = 0.022;                       // about 1.3 degrees of mounting error per mirror
    const height = (Math.PI / rings) * 0.92;    // leave a dark grout line between mirrors
    let i = 0;
    for (let j = 0; j < rings; j++) {
      const polar = ((j + 0.5) * Math.PI) / rings;
      const n = perRing[j];
      const offset = random() * Math.PI * 2;    // rings do not line up vertically on a real ball
      for (let k = 0; k < n; k++, i++) {
        const az = offset + (k / n) * Math.PI * 2;
        position.set(Math.sin(polar) * Math.cos(az), Math.cos(polar), Math.sin(polar) * Math.sin(az));
        normal.set(position.x + (random() - 0.5) * 2 * jitter, position.y + (random() - 0.5) * 2 * jitter, position.z + (random() - 0.5) * 2 * jitter).normalize();
        // Face the mirror outwards, then spin it about its normal so its edges follow the ring.
        quaternion.setFromUnitVectors(forward, normal);
        const east = new THREE.Vector3(-Math.sin(az), 0, Math.cos(az));
        const right = new THREE.Vector3(1, 0, 0).applyQuaternion(quaternion);
        const up = new THREE.Vector3(0, 1, 0).applyQuaternion(quaternion);
        twist.setFromAxisAngle(normal, Math.atan2(east.dot(up), east.dot(right)));
        quaternion.premultiply(twist);
        scale.set(((2 * Math.PI * Math.sin(polar)) / n) * 0.92, height, 1);
        mesh.setMatrixAt(i, matrix.compose(position, quaternion, scale));
        normals.set([normal.x, normal.y, normal.z], i * 3);
        seeds[i] = random();
      }
    }
    const order = new Uint32Array(count);
    for (let k = 0; k < count; k++) order[k] = k;
    for (let k = count - 1; k > 0; k--) {
      const swap = Math.floor(random() * (k + 1));
      const held = order[k]; order[k] = order[swap]; order[swap] = held;
    }
    mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3);
    mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    mesh.name = 'facets';
    spinner.add(mesh);
    facetMesh = mesh;
    facets = { count, normals, seeds, order };
    builtRings = rings;
  }

  /* ---- suspension: motor on the ceiling beam, chain down to a cap on the ball ---- */
  const metal = new THREE.MeshStandardMaterial({ color: 0x4a4d54, roughness: 0.45, metalness: 0.6 });
  const motorGeo = new THREE.CylinderGeometry(0.1, 0.1, 0.16, 16);
  const motor = new THREE.Mesh(motorGeo, metal);
  motor.position.set(BALL.x, BALL.ceilingY + 0.02, BALL.z);
  const bracketGeo = new THREE.BoxGeometry(0.28, 0.12, 0.2);
  const bracket = new THREE.Mesh(bracketGeo, metal);
  bracket.position.set(BALL.x, BALL.ceilingY + 0.16, BALL.z);
  const capGeo = new THREE.CylinderGeometry(0.035, 0.06, 0.06, 12);
  const cap = new THREE.Mesh(capGeo, metal);
  const linkGeo = new THREE.TorusGeometry(0.02, 0.005, 5, 10);
  linkGeo.scale(1, 1.6, 1);                     // oval links
  const chain = new THREE.InstancedMesh(linkGeo, metal, MAX_LINKS);
  chain.frustumCulled = false;
  chain.name = 'chain';
  object.add(motor, bracket, cap, chain);
  let chainBottom = NaN;

  function layChain(bottom: number): void {
    const links = Math.min(MAX_LINKS, Math.max(1, Math.ceil((BALL.ceilingY - 0.06 - bottom) / LINK_PITCH)));
    const matrix = new THREE.Matrix4(), turn = new THREE.Quaternion(), one = new THREE.Vector3(1, 1, 1), at = new THREE.Vector3();
    for (let i = 0; i < links; i++) {
      // Alternate links sit at right angles to each other.
      turn.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, i % 2 ? Math.PI / 2 : 0);
      chain.setMatrixAt(i, matrix.compose(at.set(BALL.x, bottom + (i + 0.5) * LINK_PITCH, BALL.z), turn, one));
    }
    chain.count = links;
    chain.instanceMatrix.needsUpdate = true;
    chainBottom = bottom;
  }

  /* ---- reflections ---- */
  const spotGeo = new THREE.PlaneGeometry(2, 2);
  const spotMat = new THREE.ShaderMaterial({
    uniforms: { softness: { value: 0.25 } },
    vertexShader: spotVertex, fragmentShader: spotFragment,
    blending: THREE.AdditiveBlending, transparent: true, depthWrite: false,
  });
  const spots = new THREE.InstancedMesh(spotGeo, spotMat, MAX_SPOTS);
  spots.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  spots.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX_SPOTS * 3), 3);
  spots.instanceColor.setUsage(THREE.DynamicDrawUsage);
  spots.frustumCulled = false;
  spots.renderOrder = 30;
  spots.count = 0;
  spots.name = 'ball-reflections';
  object.add(spots);

  /* ---- running state (never references into ShowState) ---- */
  let angle = 0;
  let spin = 0;                                   // radians per second, eased so speed changes have inertia
  let spotShare = 1;
  const pinLevel = new Float32Array(PINSPOTS.length);   // eased lamp output, so on/off fades like a lamp
  const pinColor = new Float32Array(PINSPOTS.length * 3);
  const pinDir = new Float32Array(PINSPOTS.length * 3); // unit vector from the ball to each pinspot
  const tint = new THREE.Color();
  const eye = new THREE.Vector3();
  const hx = ROOM.width / 2, hz = ROOM.depth / 2;

  function updatePinspots(dt: number, state: ShowState, cx: number, cy: number, cz: number): void {
    const out = outputLevel(state);
    const fade = 1 - Math.exp(-dt / 0.12);
    const ballTint = state.ball.color.toLowerCase() === '#ffffff' ? null : state.ball.color;
    for (let k = 0; k < PINSPOTS.length; k++) {
      const pin = state.pinspots[k];
      const target = pin && pin.on ? pin.intensity * out : 0;
      pinLevel[k] += (target - pinLevel[k]) * fade;
      if (pinLevel[k] < 0.002 && target === 0) pinLevel[k] = 0;
      const [r, g, b] = hexToRgb(ballTint ?? pin?.color ?? '#ffffff');
      tint.setRGB(r, g, b, THREE.SRGBColorSpace);
      pinColor.set([tint.r, tint.g, tint.b], k * 3);
      const [px, py, pz] = PINSPOTS[k].pos;
      const dx = px - cx, dy = py - cy, dz = pz - cz;
      const inv = 1 / Math.hypot(dx, dy, dz);
      pinDir.set([dx * inv, dy * inv, dz * inv], k * 3);
    }
  }

  function shadeFacets(state: ShowState, mod: Modulation, camera: THREE.Camera, roomTint: THREE.Color, cx: number, cy: number, cz: number, radius: number): void {
    const colors = facetMesh!.instanceColor!.array as Float32Array;
    const { normals, seeds, count } = facets;
    const cos = Math.cos(angle), sin = Math.sin(angle);
    const shine = state.ball.reflectivity;
    const glint = 0.5 + state.ball.sparkle * mod.sparkle;
    eye.setFromMatrixPosition(camera.matrixWorld);
    for (let i = 0; i < count; i++) {
      // Facet normal in the room: the stored normal turned by the ball's rotation about Y.
      const lx = normals[i * 3], ny = normals[i * 3 + 1], lz = normals[i * 3 + 2];
      const nx = lx * cos + lz * sin, nz = -lx * sin + lz * cos;
      let vx = eye.x - (cx + nx * radius), vy = eye.y - (cy + ny * radius), vz = eye.z - (cz + nz * radius);
      const vInv = 1 / Math.hypot(vx, vy, vz);
      vx *= vInv; vy *= vInv; vz *= vInv;
      // A mirror shows whatever lies along the reflected view ray: mostly the dim room,
      // a little brighter looking down at the lit floor than up at the ceiling.
      const facing = nx * vx + ny * vy + nz * vz;
      const lookY = 2 * facing * ny - vy;
      const room = (0.35 + 0.65 * seeds[i]) * (0.7 - 0.3 * lookY) * shine;
      let r = 0.004 + roomTint.r * room, g = 0.004 + roomTint.g * room, b = 0.004 + roomTint.b * room;
      for (let k = 0; k < PINSPOTS.length; k++) {
        const level = pinLevel[k];
        if (level <= 0) continue;
        const dx = pinDir[k * 3], dy = pinDir[k * 3 + 1], dz = pinDir[k * 3 + 2];
        const lit = nx * dx + ny * dy + nz * dz;
        if (lit <= 0) continue;
        // Half-vector test: the mirror flashes when it bounces this lamp straight at the eye.
        let hx2 = dx + vx, hy2 = dy + vy, hz2 = dz + vz;
        const hInv = 1 / Math.hypot(hx2, hy2, hz2);
        hx2 *= hInv; hy2 *= hInv; hz2 *= hInv;
        const nh = Math.max(0, nx * hx2 + ny * hy2 + nz * hz2);
        const flash = Math.pow(nh, 900) * 16 * glint + Math.pow(nh, 60) * 1.2 + Math.pow(nh, 8) * 0.18;
        const amount = level * shine * (0.4 + 0.6 * seeds[i]) * (flash + lit * 0.06);
        r += pinColor[k * 3] * amount; g += pinColor[k * 3 + 1] * amount; b += pinColor[k * 3 + 2] * amount;
      }
      colors[i * 3] = r; colors[i * 3 + 1] = g; colors[i * 3 + 2] = b;
    }
    facetMesh!.instanceColor!.needsUpdate = true;
  }

  function throwSpots(time: number, state: ShowState, mod: Modulation, cx: number, cy: number, cz: number, radius: number): void {
    const matrices = spots.instanceMatrix.array as Float32Array;
    const colors = spots.instanceColor!.array as Float32Array;
    const { normals, seeds, order, count } = facets;
    const cos = Math.cos(angle), sin = Math.sin(angle);
    const ball = state.ball;
    const sparkle = clamp(ball.sparkle * mod.sparkle, 0, 2);
    const twinkle = state.quality.reducedMotion ? 0 : 0.35 * Math.min(1, sparkle);
    const gain = ball.reflectivity * (0.35 + 0.65 * sparkle) * 3.6;
    // Bigger mirrors and a softer focus both make bigger spots.
    const focus = lerp(0.8, 2.6, clamp(ball.softness));
    const mirrorHalf = (radius * Math.PI) / builtRings / 2;
    // About half the candidates face away from any one lamp, so test twice as many as wanted.
    const wanted = Math.round(lerp(30, MAX_SPOTS_PER_PIN, clamp(ball.density)) * spotShare);
    const candidates = Math.min(count, wanted * 2);
    const stageHalf = STAGE.width / 2;
    let n = 0;

    for (let k = 0; k < PINSPOTS.length; k++) {
      const level = pinLevel[k];
      if (level <= 0) continue;
      // Light travels from the lamp to the ball: direction d = -pinDir.
      const lx = pinDir[k * 3], ly = pinDir[k * 3 + 1], lz = pinDir[k * 3 + 2];
      const cr = pinColor[k * 3] * level * gain, cg = pinColor[k * 3 + 1] * level * gain, cb = pinColor[k * 3 + 2] * level * gain;
      for (let c = 0; c < candidates && n < MAX_SPOTS; c++) {
        const i = order[c];
        const ax = normals[i * 3], ny = normals[i * 3 + 1], az = normals[i * 3 + 2];
        const nx = ax * cos + az * sin, nz = -ax * sin + az * cos;
        const cosIn = nx * lx + ny * ly + nz * lz;
        if (cosIn <= 0.04) continue;                    // in the ball's own shadow
        // Mirror reflection r = d - 2(d.n)n with d = -l.
        const rx = 2 * cosIn * nx - lx, ry = 2 * cosIn * ny - ly, rz = 2 * cosIn * nz - lz;
        const ox = cx + nx * radius, oy = cy + ny * radius, oz = cz + nz * radius;

        // Nearest exit through the room box, from the inside.
        const tx = rx > 0 ? (hx - ox) / rx : rx < 0 ? (-hx - ox) / rx : Infinity;
        const ty = ry > 0 ? (ROOM.height - oy) / ry : ry < 0 ? -oy / ry : Infinity;
        const tz = rz > 0 ? (hz - oz) / rz : rz < 0 ? (-hz - oz) / rz : Infinity;
        let t = Math.min(tx, ty, tz);
        let sx = 0, sy = 0, sz = 0;                     // surface normal, pointing into the room
        if (t === tx) sx = rx > 0 ? -1 : 1; else if (t === ty) sy = ry > 0 ? -1 : 1; else sz = rz > 0 ? -1 : 1;
        // The stage deck stands in front of part of the floor and back wall.
        if (ry < 0) {
          const tTop = (STAGE.height - oy) / ry;
          const topX = ox + rx * tTop, topZ = oz + rz * tTop;
          if (tTop < t && Math.abs(topX) < stageHalf && topZ < STAGE.front) {
            t = tTop; sx = 0; sy = 1; sz = 0;
          } else if (rz < 0) {
            const tFront = (STAGE.front - oz) / rz;
            const frontY = oy + ry * tFront;
            if (tFront < t && frontY < STAGE.height && Math.abs(ox + rx * tFront) < stageHalf) {
              t = tFront; sx = 0; sy = 0; sz = 1;
            }
          }
        }

        const px = ox + rx * t + sx * SURFACE_OFFSET, py = oy + ry * t + sy * SURFACE_OFFSET, pz = oz + rz * t + sz * SURFACE_OFFSET;
        // Build the quad's axes on the surface: u along the ray's travel, v across it.
        const along = rx * sx + ry * sy + rz * sz;      // negative: the ray runs into the surface
        let ux = rx - along * sx, uy = ry - along * sy, uz = rz - along * sz;
        const uLen = Math.hypot(ux, uy, uz);
        if (uLen < 1e-4) { ux = sy !== 0 ? 1 : 0; uy = 0; uz = sy !== 0 ? 0 : 1; }
        else { ux /= uLen; uy /= uLen; uz /= uLen; }
        const wx = sy * uz - sz * uy, wy = sz * ux - sx * uz, wz = sx * uy - sy * ux;   // v = normal x u
        // A beam that lands at a shallow angle smears into a long streak.
        const stretch = 1 / Math.max(0.28, -along);
        // The patch starts the size of the mirror and widens with the throw, because the lamp is not a point.
        const size = (mirrorHalf * 0.8 + 0.008 + t * 0.005) * focus * 2;
        const o = n * 16;
        matrices[o] = ux * size * stretch; matrices[o + 1] = uy * size * stretch; matrices[o + 2] = uz * size * stretch; matrices[o + 3] = 0;
        matrices[o + 4] = wx * size; matrices[o + 5] = wy * size; matrices[o + 6] = wz * size; matrices[o + 7] = 0;
        matrices[o + 8] = sx; matrices[o + 9] = sy; matrices[o + 10] = sz; matrices[o + 11] = 0;
        matrices[o + 12] = px; matrices[o + 13] = py; matrices[o + 14] = pz; matrices[o + 15] = 1;

        // The mirror catches less light edge-on, the patch spreads with distance and with the smear,
        // and each mirror shimmers slowly at its own rate (well under three changes a second).
        const shimmer = 1 + twinkle * Math.sin(time * (2 + seeds[i] * 5) + seeds[i] * 40);
        const power = Math.sqrt(cosIn) * shimmer / ((1 + t * t * 0.012) * Math.sqrt(stretch));
        colors[n * 3] = cr * power; colors[n * 3 + 1] = cg * power; colors[n * 3 + 2] = cb * power;
        n++;
      }
    }
    spots.count = n;
    spots.instanceMatrix.needsUpdate = true;
    spots.instanceColor!.needsUpdate = true;
  }

  return {
    object,
    info,
    update(dt, time, state, mod, camera, roomTint) {
      const ball = state.ball;
      const rings = ringsFor(ball.facet);
      if (rings !== builtRings) buildFacets(rings);

      const radius = lerp(BALL.minDiameter, BALL.maxDiameter, clamp(ball.size)) / 2;
      const y = lerp(BALL.minY, BALL.maxY, clamp(ball.height));
      info.x = BALL.x; info.y = y; info.z = BALL.z; info.radius = radius;

      const rpm = Math.min(clamp(ball.speed) * MAX_RPM, state.quality.reducedMotion ? REDUCED_MOTION_RPM : MAX_RPM);
      const targetSpin = ball.paused ? 0 : ball.direction * rpm * (Math.PI * 2 / 60);
      spin += (targetSpin - spin) * (1 - Math.exp(-dt / 0.6));
      angle = (angle + spin * dt) % (Math.PI * 2);

      spinner.position.set(BALL.x, y, BALL.z);
      spinner.scale.setScalar(radius);
      spinner.rotation.y = angle;
      cap.position.set(BALL.x, y + radius + 0.02, BALL.z);
      const bottom = y + radius + 0.05;
      if (Math.abs(bottom - chainBottom) > 1e-4 || Number.isNaN(chainBottom)) layChain(bottom);

      updatePinspots(dt, state, BALL.x, y, BALL.z);
      shadeFacets(state, mod, camera, roomTint, BALL.x, y, BALL.z, radius);
      spotMat.uniforms.softness.value = clamp(ball.softness);
      throwSpots(time, state, mod, BALL.x, y, BALL.z, radius);
    },
    configure(settings) {
      spotShare = settings.spots;
    },
    dispose() {
      facetMesh?.dispose();
      chain.dispose();
      spots.dispose();
      for (const item of [coreGeo, coreMat, facetGeo, facetMat, metal, motorGeo, bracketGeo, capGeo, linkGeo, spotGeo, spotMat]) item.dispose();
    },
  };
}
