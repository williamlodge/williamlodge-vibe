/* The flat surfaces a beam can land on: the room box and the stage deck. Everything is
   axis-aligned, so a surface is an axis, a side and a rectangle, and the hit is analytic. */
import { ROOM, STAGE } from '../core/layout';

export interface Surface {
  axis: 0 | 1 | 2;      // which world axis the surface is perpendicular to
  sign: 1 | -1;         // which way its lit face points along that axis
  coord: number;        // where it sits on that axis
  /** Extent on the two other axes, in ascending axis order (x before y before z). */
  u0: number; v0: number; u1: number; v1: number;
}

/** The two in-plane axes for a surface perpendicular to `axis`. */
export const U_AXIS = [1, 0, 0] as const;
export const V_AXIS = [2, 2, 1] as const;

const hw = ROOM.width / 2, hd = ROOM.depth / 2, sw = STAGE.width / 2;
export const SURFACES: Surface[] = [
  { axis: 1, sign: 1, coord: 0, u0: -hw, v0: -hd, u1: hw, v1: hd },                                   // floor
  { axis: 1, sign: -1, coord: ROOM.height, u0: -hw, v0: -hd, u1: hw, v1: hd },                        // ceiling
  { axis: 0, sign: 1, coord: -hw, u0: 0, v0: -hd, u1: ROOM.height, v1: hd },                          // left wall
  { axis: 0, sign: -1, coord: hw, u0: 0, v0: -hd, u1: ROOM.height, v1: hd },                          // right wall
  { axis: 2, sign: 1, coord: -hd, u0: -hw, v0: 0, u1: hw, v1: ROOM.height },                          // back wall
  { axis: 2, sign: -1, coord: hd, u0: -hw, v0: 0, u1: hw, v1: ROOM.height },                          // audience wall
  { axis: 1, sign: 1, coord: STAGE.height, u0: -sw, v0: STAGE.back, u1: sw, v1: STAGE.front },        // stage deck
  { axis: 2, sign: 1, coord: STAGE.front, u0: -sw, v0: 0, u1: sw, v1: STAGE.height },                 // stage front
  { axis: 0, sign: -1, coord: -sw, u0: 0, v0: STAGE.back, u1: STAGE.height, v1: STAGE.front },        // stage left side
  { axis: 0, sign: 1, coord: sw, u0: 0, v0: STAGE.back, u1: STAGE.height, v1: STAGE.front },          // stage right side
];

/** Result of the last `trace`. `surface` is -1 if the ray left the room without hitting anything. */
export const hit = { surface: -1, dist: 0, second: -1 };

const o = new Float64Array(3);
const d = new Float64Array(3);
const MAX_THROW = 40;

/** Where a beam from (ox,oy,oz) along the unit vector (dx,dy,dz) lands, and which other
    surface its cone (radius r0 + k * distance) also spills onto, if any. */
export function trace(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, r0: number, k: number): void {
  o[0] = ox; o[1] = oy; o[2] = oz;
  d[0] = dx; d[1] = dy; d[2] = dz;

  let best = MAX_THROW, found = -1;
  for (let i = 0; i < SURFACES.length; i++) {
    const s = SURFACES[i];
    const da = d[s.axis];
    if (da * s.sign >= 0) continue;                      // travelling away from the lit face
    const t = (s.coord - o[s.axis]) / da;
    if (t <= 0.02 || t >= best) continue;
    const u = o[U_AXIS[s.axis]] + d[U_AXIS[s.axis]] * t;
    const v = o[V_AXIS[s.axis]] + d[V_AXIS[s.axis]] * t;
    if (u < s.u0 || u > s.u1 || v < s.v0 || v > s.v1) continue;
    best = t; found = i;
  }
  hit.surface = found;
  hit.dist = best;

  // Spill: walk down the axis and keep the surface the cone cuts into most deeply.
  let second = -1, deepest = 0;
  for (let i = 0; i < SURFACES.length; i++) {
    if (i === found) continue;
    const s = SURFACES[i];
    if ((o[s.axis] - s.coord) * s.sign <= 0) continue;   // the fixture is behind this face
    for (let step = 1; step <= 4; step++) {
      const t = best * step * 0.25;
      const radius = (r0 + k * t) * 1.2;
      const gap = (o[s.axis] + d[s.axis] * t - s.coord) * s.sign;
      if (gap >= radius) continue;
      const u = o[U_AXIS[s.axis]] + d[U_AXIS[s.axis]] * t;
      const v = o[V_AXIS[s.axis]] + d[V_AXIS[s.axis]] * t;
      if (u < s.u0 - radius || u > s.u1 + radius || v < s.v0 - radius || v > s.v1 + radius) continue;
      if (radius - gap > deepest) { deepest = radius - gap; second = i; }
    }
  }
  hit.second = second;
}

/** Clip a square of half-size `half` centred on (cu, cv) to a surface. Returns false if nothing is left. */
export function clipRect(s: Surface, cu: number, cv: number, half: number, out: Float32Array): boolean {
  out[0] = Math.max(s.u0, cu - half); out[1] = Math.max(s.v0, cv - half);
  out[2] = Math.min(s.u1, cu + half); out[3] = Math.min(s.v1, cv + half);
  return out[2] > out[0] && out[3] > out[1];
}
