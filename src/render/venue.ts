/* The room and everything bolted to it: shell, stage deck, truss, DJ booth, speaker stacks,
   rigging and cable dressing, plus the few cheap lights that stop the room being black.
   Repeated parts are instanced: every matte box is one draw call and every rod, chord,
   chain and cable is another. */
import * as THREE from 'three';
import { ROOM, STAGE, TRUSS, BOOTH, SPEAKERS, BALL, type Vec3 } from '../core/layout';
import { outputLevel, type GroupState, type ShowState } from '../core/state';
import type { Modulation } from '../core/contracts';
import { cctToRgb, hexToRgb } from '../core/util';
import { createDanceFloor, DANCE_FLOOR } from './floor';
import type { QualitySettings } from './quality';

const UP = new THREE.Vector3(0, 1, 0);

/** Collects instance transforms and colours, then turns them into one InstancedMesh. */
class Batch {
  private readonly matrices: THREE.Matrix4[] = [];
  private readonly colors: THREE.Color[] = [];

  add(matrix: THREE.Matrix4, color: THREE.ColorRepresentation): void {
    this.matrices.push(matrix);
    this.colors.push(new THREE.Color(color));
  }

  /** A box by centre and size, optionally rotated and placed inside a parent transform. */
  box(centre: Vec3, size: Vec3, color: THREE.ColorRepresentation, rotation: Vec3 = [0, 0, 0], parent?: THREE.Matrix4): void {
    const matrix = new THREE.Matrix4().compose(
      new THREE.Vector3(...centre),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(...rotation)),
      new THREE.Vector3(...size),
    );
    this.add(parent ? matrix.premultiply(parent) : matrix, color);
  }

  /** A round member between two points (unit cylinder along Y stretched into place). */
  strut(a: Vec3, b: Vec3, radius: number, color: THREE.ColorRepresentation, parent?: THREE.Matrix4): void {
    const from = new THREE.Vector3(...a);
    const to = new THREE.Vector3(...b);
    const axis = to.clone().sub(from);
    const length = axis.length();
    const matrix = new THREE.Matrix4().compose(
      from.add(to).multiplyScalar(0.5),
      new THREE.Quaternion().setFromUnitVectors(UP, axis.divideScalar(length)),
      new THREE.Vector3(radius, length, radius),
    );
    this.add(parent ? matrix.premultiply(parent) : matrix, color);
  }

  /** A cable or pipe run through several points. */
  run(points: Vec3[], radius: number, color: THREE.ColorRepresentation): void {
    for (let i = 1; i < points.length; i++) this.strut(points[i - 1], points[i], radius, color);
  }

  build(geometry: THREE.BufferGeometry, material: THREE.Material, name: string): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(geometry, material, this.matrices.length);
    mesh.name = name;
    this.matrices.forEach((m, i) => mesh.setMatrixAt(i, m));
    this.colors.forEach((c, i) => mesh.setColorAt(i, c));
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
    return mesh;
  }
}

/* Palette: everything is a dark neutral so coloured light decides the look. */
const C = {
  wall: 0x25272d, pilaster: 0x30333a, panel: 0x3a3e47, ledge: 0x1f2126, ceiling: 0x141519, beam: 0x1c1d22,
  floor: 0x1a1b1f, deck: 0x1d1e22, trim: 0x6a6e76, cabinet: 0x101013, booth: 0x18191d, boothTop: 0x18191c,
  gear: 0x1b1c20, alu: 0x8d9299, steel: 0x50545c, cable: 0x08080a, duct: 0x3a3d44, door: 0x2a2d34,
};

/** One box truss along X: four chords with zig-zag lacing on every face. */
function truss(rods: Batch, y: number, z: number, halfWidth: number): void {
  const half = 0.15;                      // 300 mm box section
  const corners: [number, number][] = [[-half, -half], [half, -half], [half, half], [-half, half]]; // [dy, dz]
  for (const [dy, dz] of corners) rods.strut([-halfWidth, y + dy, z + dz], [halfWidth, y + dy, z + dz], 0.025, C.alu);
  const bays = Math.round((halfWidth * 2) / 0.5);
  const bay = (halfWidth * 2) / bays;
  for (let i = 0; i < bays; i++) {
    const x0 = -halfWidth + i * bay;
    const x1 = x0 + bay;
    for (let face = 0; face < 4; face++) {
      const a = corners[face];
      const b = corners[(face + 1) % 4];
      // Alternate the diagonal's direction bay by bay so the lacing zig-zags.
      const [p, q] = i % 2 === 0 ? [a, b] : [b, a];
      rods.strut([x0, y + p[0], z + p[1]], [x1, y + q[0], z + q[1]], 0.011, C.alu);
    }
  }
  // End frames.
  for (const x of [-halfWidth, halfWidth]) {
    for (let face = 0; face < 4; face++) {
      const a = corners[face];
      const b = corners[(face + 1) % 4];
      rods.strut([x, y + a[0], z + a[1]], [x, y + b[0], z + b[1]], 0.02, C.alu);
    }
  }
}

function buildStatic(boxes: Batch, rods: Batch, discs: Batch, glow: Batch, detailBoxes: Batch, detailRods: Batch): void {
  const hw = ROOM.width / 2;
  const hd = ROOM.depth / 2;

  /* ---- walls: pilasters, fabric panels, cove ledges ---- */
  for (const side of [-1, 1]) {
    for (let z = -hd; z <= hd + 1e-6; z += 2) boxes.box([side * (hw - 0.1), 3.6, z], [0.2, 7.2, 0.36], C.pilaster);
    for (let z = -hd + 1; z < hd; z += 2) detailBoxes.box([side * (hw - 0.04), 2.9, z], [0.08, 3.4, 1.44], C.panel);
    boxes.box([side * (hw - 0.3), 7.2, 0], [0.6, 0.12, ROOM.depth], C.ledge);        // hides the cove lights
    detailBoxes.box([side * (hw - 0.03), 0.1, 0], [0.06, 0.2, ROOM.depth], C.ledge); // skirting
  }
  for (const x of [-11.9, -9, -6.2, 6.2, 9, 11.9]) boxes.box([x, 3.6, -hd + 0.1], [0.36, 7.2, 0.2], C.pilaster);
  for (const x of [-11.9, -8, -4, 4, 8, 11.9]) boxes.box([x, 3.6, hd - 0.1], [0.36, 7.2, 0.2], C.pilaster);

  /* ---- ceiling: structural beams the truss and the ball hang from ---- */
  for (const z of [TRUSS.rear.z, TRUSS.front.z, BALL.z, 3.5, 6.5]) boxes.box([0, ROOM.height - 0.15, z], [ROOM.width, 0.3, 0.26], C.beam);
  for (const x of [-8.6, 8.6]) detailRods.strut([x, 7.3, -hd + 0.4], [x, 7.3, hd - 0.4], 0.24, C.duct); // air ducts
  for (const x of [-8.6, 8.6]) for (let z = -6; z <= 6; z += 3) detailBoxes.box([x, 7.58, z], [0.06, 0.24, 0.06], C.steel); // duct hangers

  /* ---- rear wall: follow-spot gallery, door, exit sign ---- */
  boxes.box([0, 4.4, hd - 0.6], [5, 0.16, 1.2], C.ledge);
  boxes.box([0, 4.1, hd - 1.15], [5, 0.5, 0.08], C.pilaster);
  for (let x = -2.5; x <= 2.5 + 1e-6; x += 0.5) detailRods.strut([x, 4.48, hd - 1.16], [x, 5.35, hd - 1.16], 0.014, C.steel);
  detailRods.strut([-2.5, 5.35, hd - 1.16], [2.5, 5.35, hd - 1.16], 0.02, C.steel);
  detailRods.strut([-2.5, 4.9, hd - 1.16], [2.5, 4.9, hd - 1.16], 0.012, C.steel);
  boxes.box([8.4, 1.15, hd - 0.03], [1.8, 2.3, 0.06], C.door);
  detailBoxes.box([8.4, 1.15, hd - 0.07], [0.03, 2.3, 0.03], C.ledge);                // door split
  glow.box([8.4, 2.62, hd - 0.05], [0.5, 0.18, 0.04], 0x0e6b3a);                      // exit sign

  /* ---- stage deck ---- */
  const stageZ = (STAGE.front + STAGE.back) / 2;
  boxes.box([0, STAGE.height / 2, stageZ], [STAGE.width, STAGE.height, STAGE.depth], C.deck);
  boxes.box([0, STAGE.height - 0.025, STAGE.front + 0.02], [STAGE.width + 0.04, 0.05, 0.05], C.trim);   // nosing
  for (const side of [-1, 1]) {
    const x = side * STAGE.width / 2;
    detailBoxes.box([x + side * 0.25, STAGE.height / 3, -5.2], [0.5, STAGE.height * 2 / 3, 1.2], C.deck); // treads
    detailBoxes.box([x + side * 0.75, STAGE.height / 6, -5.2], [0.5, STAGE.height / 3, 1.2], C.deck);
  }
  // Dance-floor edging.
  const df = DANCE_FLOOR;
  detailBoxes.box([0, 0.006, df.front + 0.03], [df.halfWidth * 2 + 0.12, 0.012, 0.06], C.trim);
  for (const side of [-1, 1]) detailBoxes.box([side * (df.halfWidth + 0.03), 0.006, (df.front + df.back) / 2], [0.06, 0.012, df.front - df.back], C.trim);

  /* ---- truss, hoists ---- */
  for (const t of [TRUSS.front, TRUSS.rear]) {
    truss(rods, t.y, t.z, t.halfWidth);
    for (const x of [-6, -2.2, 2.2, 6]) {
      rods.strut([x, t.y + 0.15, t.z], [x, ROOM.height - 0.55, t.z], 0.012, C.steel);       // chain
      boxes.box([x, ROOM.height - 0.42, t.z], [0.22, 0.26, 0.22], C.gear);                   // hoist motor
    }
    // Cable loom lying in the truss, leaving up a hoist chain and running to the wall along the beam.
    detailRods.run([[-t.halfWidth + 0.2, t.y - 0.1, t.z], [5.95, t.y - 0.1, t.z], [5.95, ROOM.height - 0.34, t.z + 0.16],
      [hw - 0.26, ROOM.height - 0.34, t.z + 0.16], [hw - 0.26, 0.05, t.z + 0.16]], 0.03, C.cable);
  }

  /* ---- DJ booth ---- */
  const top = BOOTH.y + BOOTH.height;
  boxes.box([BOOTH.x, BOOTH.y + (BOOTH.height - 0.05) / 2, BOOTH.z], [BOOTH.width - 0.1, BOOTH.height - 0.05, BOOTH.depth - 0.1], C.booth);
  boxes.box([BOOTH.x, top - 0.025, BOOTH.z], [BOOTH.width, 0.05, BOOTH.depth], C.boothTop);
  boxes.box([BOOTH.x, BOOTH.y + 0.56, BOOTH.z + BOOTH.depth / 2 + 0.02], [BOOTH.width + 0.1, 1.12, 0.04], C.booth); // facade
  for (const side of [-1, 1]) {
    const x = BOOTH.x + side * 0.72;
    boxes.box([x, top + 0.04, BOOTH.z], [0.5, 0.08, 0.56], C.gear);                          // deck body
    discs.add(new THREE.Matrix4().compose(new THREE.Vector3(x, top + 0.09, BOOTH.z + 0.06), new THREE.Quaternion(), new THREE.Vector3(0.18, 0.02, 0.18)), 0x16171a); // platter
    discs.add(new THREE.Matrix4().compose(new THREE.Vector3(x, top + 0.105, BOOTH.z + 0.06), new THREE.Quaternion(), new THREE.Vector3(0.07, 0.012, 0.07)), 0x3a3c42); // spindle plate
    glow.box([x, top + 0.082, BOOTH.z - 0.2], [0.2, 0.006, 0.1], 0x123a4f);                  // deck display
    detailBoxes.box([x + side * 0.21, top + 0.085, BOOTH.z + 0.05], [0.03, 0.012, 0.22], 0x0c0c0e); // pitch fader slot
  }
  boxes.box([BOOTH.x, top + 0.045, BOOTH.z], [0.4, 0.09, 0.56], C.gear);                     // mixer
  for (let row = 0; row < 4; row++) for (let col = 0; col < 4; col++) {
    detailRods.strut([BOOTH.x - 0.135 + col * 0.09, top + 0.09, BOOTH.z - 0.2 + row * 0.07],
      [BOOTH.x - 0.135 + col * 0.09, top + 0.115, BOOTH.z - 0.2 + row * 0.07], 0.014, row === 0 ? 0x6a6d74 : 0x2c2e33); // knobs
  }
  for (let col = 0; col < 4; col++) detailBoxes.box([BOOTH.x - 0.135 + col * 0.09, top + 0.094, BOOTH.z + 0.17], [0.02, 0.012, 0.14], 0x0c0c0e); // fader slots
  glow.box([BOOTH.x, top + 0.092, BOOTH.z + 0.06], [0.05, 0.006, 0.1], 0x164a26);             // level meters

  /* ---- speaker stacks: two subs under a short, curved array ---- */
  for (const [sx, sy, sz] of SPEAKERS) {
    // Toe each stack in towards the middle of the dance floor.
    const stack = new THREE.Matrix4().makeRotationY(-Math.sign(sx) * 0.3).setPosition(sx, sy, sz);
    for (let i = 0; i < 2; i++) {
      const y = 0.32 + i * 0.64;
      boxes.box([0, y, 0], [1.15, 0.62, 0.95], C.cabinet, [0, 0, 0], stack);
      for (const dx of [-0.28, 0.28]) {
        discs.add(new THREE.Matrix4().compose(new THREE.Vector3(dx, y, 0.48), new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI / 2, 0, 0)), new THREE.Vector3(0.23, 0.03, 0.23)).premultiply(stack), 0x060607);
      }
    }
    for (let i = 0; i < 3; i++) {
      const tilt = 0.06 + i * 0.09;         // each box aims a little lower than the one above
      const y = 2.3 - i * 0.37;
      const z = 0.1 - i * 0.035;
      boxes.box([0, y, z], [0.95, 0.35, 0.6], C.cabinet, [tilt, 0, 0], stack);
      const face = new THREE.Matrix4().compose(new THREE.Vector3(0, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(tilt, 0, 0)), new THREE.Vector3(1, 1, 1)).premultiply(stack);
      for (const dx of [-0.3, 0.3]) {
        discs.add(new THREE.Matrix4().compose(new THREE.Vector3(dx, 0, 0.3), new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI / 2, 0, 0)), new THREE.Vector3(0.13, 0.02, 0.13)).premultiply(face), 0x060607);
      }
      boxes.box([0, 0, 0.3], [0.2, 0.24, 0.02], 0x060607, [0, 0, 0], face);                  // horn
    }
    boxes.box([0, 1.5, 0.05], [0.12, 0.5, 0.12], C.gear, [0, 0, 0], stack);                  // pole between subs and array
    boxes.box([0, 2.55, 0.05], [0.8, 0.06, 0.5], C.steel, [0, 0, 0], stack);                 // fly frame

    // Speaker multicore: off the back of the booth, across the deck, down to the stack.
    const s = Math.sign(sx);
    detailRods.run([
      [s * 1.1, STAGE.height + 0.02, BOOTH.z - 0.6], [s * 3.2, STAGE.height + 0.02, BOOTH.z - 0.9], [s * 5.5, STAGE.height + 0.02, BOOTH.z - 0.3],
      [s * (STAGE.width / 2 + 0.03), STAGE.height + 0.02, -3.9], [s * (STAGE.width / 2 + 0.06), 0.02, -3.8], [sx - s * 0.1, 0.02, sz - 0.6],
    ], 0.018, C.cable);
  }
}

/** A group's colour as linear RGB: its colour plus the W channel at its colour temperature. */
function groupColor(g: GroupState, out: THREE.Color): THREE.Color {
  const [r, gr, b] = hexToRgb(g.color);
  const [wr, wg, wb] = cctToRgb(g.cct);
  return out.setRGB(Math.min(1, r + wr * g.white), Math.min(1, gr + wg * g.white), Math.min(1, b + wb * g.white), THREE.SRGBColorSpace);
}

export interface Venue {
  readonly object: THREE.Group;
  /** Rough colour and level of the light in the room right now; the mirror ball picks it up. */
  readonly roomTint: THREE.Color;
  update(state: ShowState, mod: Modulation): void;
  configure(settings: QualitySettings, width: number, height: number): void;
  dispose(): void;
}

export function createVenue(): Venue {
  const object = new THREE.Group();
  object.name = 'venue';
  const disposables: { dispose(): void }[] = [];
  const keep = <T extends { dispose(): void }>(item: T): T => { disposables.push(item); return item; };

  /* ---- shell ---- */
  const wallMat = keep(new THREE.MeshStandardMaterial({ color: C.wall, roughness: 0.92 }));
  const ceilingMat = keep(new THREE.MeshStandardMaterial({ color: C.ceiling, roughness: 0.95 }));
  const floorMat = keep(new THREE.MeshStandardMaterial({ color: C.floor, roughness: 0.55, metalness: 0.1 }));
  const plane = (w: number, h: number, mat: THREE.Material, pos: Vec3, rot: Vec3): void => {
    const mesh = new THREE.Mesh(keep(new THREE.PlaneGeometry(w, h)), mat);
    mesh.position.set(...pos);
    mesh.rotation.set(...rot);
    object.add(mesh);
  };
  const hw = ROOM.width / 2;
  const hd = ROOM.depth / 2;
  plane(ROOM.width, ROOM.depth, floorMat, [0, 0, 0], [-Math.PI / 2, 0, 0]);
  plane(ROOM.width, ROOM.depth, ceilingMat, [0, ROOM.height, 0], [Math.PI / 2, 0, 0]);
  plane(ROOM.width, ROOM.height, wallMat, [0, ROOM.height / 2, -hd], [0, 0, 0]);
  plane(ROOM.width, ROOM.height, wallMat, [0, ROOM.height / 2, hd], [0, Math.PI, 0]);
  plane(ROOM.depth, ROOM.height, wallMat, [-hw, ROOM.height / 2, 0], [0, Math.PI / 2, 0]);
  plane(ROOM.depth, ROOM.height, wallMat, [hw, ROOM.height / 2, 0], [0, -Math.PI / 2, 0]);

  const floor = createDanceFloor();
  object.add(floor.object);

  /* ---- instanced dressing ---- */
  const boxes = new Batch(), rods = new Batch(), discs = new Batch(), glow = new Batch();
  const detailBoxes = new Batch(), detailRods = new Batch();
  buildStatic(boxes, rods, discs, glow, detailBoxes, detailRods);

  const boxGeo = keep(new THREE.BoxGeometry(1, 1, 1));
  const rodGeo = keep(new THREE.CylinderGeometry(1, 1, 1, 8, 1));
  const discGeo = keep(new THREE.CylinderGeometry(1, 1, 1, 24, 1));
  // White base colours: the per-instance colour is the surface colour.
  const matte = keep(new THREE.MeshStandardMaterial({ roughness: 0.82, metalness: 0.05 }));
  const metal = keep(new THREE.MeshStandardMaterial({ roughness: 0.42, metalness: 0.55 }));
  const satin = keep(new THREE.MeshStandardMaterial({ roughness: 0.3, metalness: 0.3 }));
  // Equipment displays and the exit sign are self-lit and stay on in a blackout, as they would.
  const lit = keep(new THREE.MeshBasicMaterial());

  object.add(boxes.build(boxGeo, matte, 'boxes'), rods.build(rodGeo, metal, 'rods'), discs.build(discGeo, satin, 'discs'), glow.build(boxGeo, lit, 'displays'));
  const detail = new THREE.Group();
  detail.name = 'detail';
  detail.add(detailBoxes.build(boxGeo, matte, 'detail-boxes'), detailRods.build(rodGeo, metal, 'detail-rods'));
  object.add(detail);

  /* ---- lights: a base glow plus three state-driven sources. The lighting module draws the
     fixtures and beams; these only stand in for the light those fixtures bounce into the room. */
  const fill = new THREE.HemisphereLight(0xffffff, 0xffffff, 1);
  const wash = new THREE.PointLight(0xffffff, 0, 0, 1.6);
  wash.position.set(0, TRUSS.front.y - 0.6, TRUSS.front.z + 0.5);
  const uplightL = new THREE.PointLight(0xffffff, 0, 14, 1.4);
  const uplightR = new THREE.PointLight(0xffffff, 0, 14, 1.4);
  uplightL.position.set(-hw + 1.3, 3.2, 0);
  uplightR.position.set(hw - 1.3, 3.2, 0);
  object.add(fill, wash, uplightL, uplightR);

  const roomTint = new THREE.Color();
  const washColor = new THREE.Color(), upColor = new THREE.Color(), archColor = new THREE.Color();
  const BASE = 0.2; // work-light leak: just enough to read the room's outline when every group is out

  return {
    object,
    roomTint,
    update(state, mod) {
      const out = outputLevel(state);
      const g = state.groups;
      const washLevel = g.washes.intensity * mod.groups.washes * out;
      const upLevel = g.uplights.intensity * mod.groups.uplights * out;
      const archLevel = g.arch.intensity * mod.groups.arch * out;
      groupColor(g.washes, washColor);
      groupColor(g.uplights, upColor);
      groupColor(g.arch, archColor);

      // Cove lights wash down from the ceiling line, uplights bounce off the ceiling and walls.
      fill.color.copy(archColor).multiplyScalar(archLevel * 3).addScalar(BASE);
      fill.groundColor.copy(upColor).multiplyScalar(upLevel * 1.6).addScalar(BASE * 0.6);
      wash.color.copy(washColor);
      wash.intensity = washLevel * 200;
      uplightL.color.copy(upColor);
      uplightR.color.copy(upColor);
      uplightL.intensity = uplightR.intensity = upLevel * 45;

      roomTint.setScalar(BASE * 0.1);
      const tint = (c: THREE.Color, k: number): void => { roomTint.r += c.r * k; roomTint.g += c.g * k; roomTint.b += c.b * k; };
      tint(washColor, washLevel * 0.5);
      tint(upColor, upLevel * 0.3);
      tint(archColor, archLevel * 0.4);
    },
    configure(settings, width, height) {
      detail.visible = settings.detail;
      floor.configure(settings, width, height);
    },
    dispose() {
      floor.dispose();
      object.traverse((o) => { if (o instanceof THREE.InstancedMesh) o.dispose(); });
      for (const item of disposables) item.dispose();
      fill.dispose(); wash.dispose(); uplightL.dispose(); uplightR.dispose();
    },
  };
}
