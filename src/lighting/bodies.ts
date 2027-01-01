/* The metal: bases, yokes, heads, cans, bars and the lens faces. One InstancedMesh per
   part shape, so the whole rig is five draw calls. */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Unit } from './unit';

const X = new THREE.Vector3(), Y = new THREE.Vector3(), Z = new THREE.Vector3();
const P = new THREE.Vector3(), S = new THREE.Vector3();
const M = new THREE.Matrix4();
const C = new THREE.Color();

/** Arms either side of the head and a crossbar at the base end. Local Y points at the base;
    X spans the arms at +-1 so an instance's X scale is the head's half-width. */
function yokeGeometry(): THREE.BufferGeometry {
  const armL = new THREE.BoxGeometry(0.22, 1.25, 0.5).translate(-1.11, 0.375, 0);
  const armR = new THREE.BoxGeometry(0.22, 1.25, 0.5).translate(1.11, 0.375, 0);
  const bar = new THREE.BoxGeometry(2.44, 0.16, 0.6).translate(0, 1.0, 0);
  const merged = mergeGeometries([armL, armR, bar]);
  armL.dispose(); armR.dispose(); bar.dispose();
  return merged;
}

export class Bodies {
  readonly group = new THREE.Group();
  private readonly metal = new THREE.MeshStandardMaterial({ color: 0x15161a, roughness: 0.55, metalness: 0.5 });
  private readonly glass = new THREE.MeshBasicMaterial({ color: 0xffffff });
  private readonly boxes: THREE.InstancedMesh;
  private readonly yokes: THREE.InstancedMesh;
  private readonly barrels: THREE.InstancedMesh;
  private readonly discs: THREE.InstancedMesh;
  private readonly rects: THREE.InstancedMesh;
  /** The parts that change after construction. Bases, bars and brackets never move. */
  private readonly moving: THREE.InstancedMesh[];

  constructor(units: Unit[]) {
    // Hand out instance slots, then build meshes of exactly that size.
    let boxes = 0, yokes = 0, barrels = 0, discs = 0, rects = 0;
    for (const u of units) {
      const type = u.fx.type;
      if (u.spec.mover) { u.yoke = yokes++; u.barrel = barrels++; u.disc = discs++; u.discs = 1; boxes += type === 'follow' ? 2 : 1; }
      else if (type === 'par' || type === 'pinspot') { u.barrel = barrels++; u.disc = discs++; u.discs = 1; boxes++; }
      else if (type === 'blinder') { u.disc = discs; u.discs = 2; discs += 2; boxes++; }
      else { u.rect = rects++; boxes++; }   // uplight bars and cove strips
    }
    // A barrel is a slightly tapered can along +Z with the lens at the wide end.
    this.boxes = this.part(new THREE.BoxGeometry(1, 1, 1), this.metal, boxes);
    this.yokes = this.part(yokeGeometry(), this.metal, yokes);
    this.barrels = this.part(new THREE.CylinderGeometry(1, 0.8, 1, 20).rotateX(Math.PI / 2), this.metal, barrels);
    this.discs = this.part(new THREE.CircleGeometry(1, 24), this.glass, discs);
    this.rects = this.part(new THREE.PlaneGeometry(1, 1), this.glass, rects);
    this.moving = [this.yokes, this.barrels, this.discs, this.rects];

    let box = 0;
    const place = (x: number, y: number, z: number, sx: number, sy: number, sz: number) => {
      P.set(x, y, z);
      this.set(this.boxes, box++, sx, sy, sz);
    };
    for (const u of units) {
      const [px, py, pz] = u.fx.pos;
      const type = u.fx.type;
      const { headR, headLen } = u.spec;
      if (u.spec.mover) {
        // The base sits beyond the yoke, on the side the fixture is mounted from.
        X.set(1, 0, 0); Y.set(0, 1, 0); Z.set(0, 0, 1);
        const reach = armLength(u) + 0.1;
        place(px, py - u.mount * reach, pz, headR * 2.7, 0.2, headR * 2.7);
        if (type === 'follow') place(px, py - reach - 0.9, pz, 0.09, 1.6, 0.09);   // its stand
      } else {
        this.frame(u);
        if (type === 'par' || type === 'pinspot') { X.set(1, 0, 0); Y.set(0, 1, 0); Z.set(0, 0, 1); place(px, py + headR + 0.09, pz, headR * 2.4, 0.04, 0.05); }
        else if (type === 'blinder') place(px, py, pz, 0.52, 0.27, headLen);
        else if (type === 'uplight') place(px, py, pz, 0.17, 0.8, headLen);
        else place(px, py, pz, 0.13, 2.6, headLen);
        this.poseStatic(u);
      }
    }
    for (const mesh of [this.discs, this.rects]) for (let i = 0; i < mesh.count; i++) mesh.setColorAt(i, C.setRGB(0.003, 0.003, 0.003));
    this.flush();
  }

  private part(geometry: THREE.BufferGeometry, material: THREE.Material, count: number): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(geometry, material, count);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;   // instances span the whole room
    this.group.add(mesh);
    return mesh;
  }

  /** Write instance `i` from the scratch frame X, Y, Z at position P. */
  private set(mesh: THREE.InstancedMesh, i: number, sx: number, sy: number, sz: number): void {
    M.makeBasis(X, Y, Z).scale(S.set(sx, sy, sz)).setPosition(P);
    mesh.setMatrixAt(i, M);
  }

  /** Load the unit's optical frame into X, Y, Z. */
  private frame(u: Unit): void {
    X.set(u.xx, u.xy, u.xz); Y.set(u.yx, u.yy, u.yz); Z.set(u.dx, u.dy, u.dz);
  }

  /** Lens faces of a fixture that does not move. Also used each frame for pinspots, which re-aim. */
  poseStatic(u: Unit): void {
    const [px, py, pz] = u.fx.pos;
    const { headR, headLen, lensR } = u.spec;
    const front = headLen / 2 + 0.004;
    this.frame(u);
    if (u.barrel >= 0) {
      P.set(px, py, pz);
      this.set(this.barrels, u.barrel, headR, headR, headLen);
      P.set(px + u.dx * front, py + u.dy * front, pz + u.dz * front);
      this.set(this.discs, u.disc, lensR, lensR, 1);
    } else if (u.discs === 2) {
      for (let cell = 0; cell < 2; cell++) {
        const side = cell ? 0.125 : -0.125;
        P.set(px + u.dx * front + u.xx * side, py + u.dy * front + u.xy * side, pz + u.dz * front + u.xz * side);
        this.set(this.discs, u.disc + cell, 0.105, 0.105, 1);
      }
    } else {
      P.set(px + u.dx * front, py + u.dy * front, pz + u.dz * front);
      this.set(this.rects, u.rect, u.fx.type === 'uplight' ? 0.11 : 0.08, u.fx.type === 'uplight' ? 0.72 : 2.5, 1);
    }
  }

  /** Yoke, head and lens of a moving head from its current pan and tilt. */
  poseMover(u: Unit): void {
    const [px, py, pz] = u.fx.pos;
    const { headR, headLen, lensR } = u.spec;
    // The yoke turns with pan only: X is the tilt axle, Y runs up the arms to the base.
    X.set(u.xx, u.xy, u.xz); Y.set(0, -u.mount, 0); Z.crossVectors(X, Y);
    P.set(px, py, pz);
    this.set(this.yokes, u.yoke, headR, armLength(u), headR * 0.9);
    this.frame(u);
    this.set(this.barrels, u.barrel, headR, headR, headLen);
    P.set(u.lx, u.ly, u.lz);
    this.set(this.discs, u.disc, lensR, lensR, 1);
  }

  /** Colour of the unit's lens faces. Unlit glass is near black. */
  tint(u: Unit, r: number, g: number, b: number): void {
    C.setRGB(r, g, b);
    for (let i = 0; i < u.discs; i++) this.discs.setColorAt(u.disc + i, C);
    if (u.rect >= 0) this.rects.setColorAt(u.rect, C);
  }

  flush(): void {
    for (let i = 0; i < this.moving.length; i++) {
      const mesh = this.moving[i];
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  }

  dispose(): void {
    for (const mesh of [this.boxes, this.yokes, this.barrels, this.discs, this.rects]) {
      mesh.geometry.dispose();
      mesh.dispose();
    }
    this.metal.dispose();
    this.glass.dispose();
    this.group.removeFromParent();
  }
}

/** Long enough for the head to swing right through the yoke. */
export function armLength(u: Unit): number {
  const half = u.spec.headLen / 2, r = u.spec.headR;
  return Math.sqrt(half * half + r * r) + 0.04;
}
