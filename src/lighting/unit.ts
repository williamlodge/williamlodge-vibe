/* One Unit per fixture: everything about it that lasts between frames. Built once;
   the frame loop only changes numbers in place. */
import { FIXTURES, type Fixture } from '../core/layout';
import type { GroupId } from '../core/state';
import { SPECS, type TypeSpec } from './spec';
import type { PatternSlot } from './motion';

export interface Unit {
  fx: Fixture;
  spec: TypeSpec;
  /** Null for pinspots, which are driven by state.pinspots rather than a group. */
  group: GroupId | null;
  slot: PatternSlot;

  // Yoke geometry for moving heads. `mount` is +1 standing on its base, -1 hanging from truss.
  mount: number;
  /** Heading and lean of the head when pan and tilt are centred, radians. */
  homePan: number; homeTilt: number;
  /** Where the motors are now, as an angle away from home, and how fast they are turning. */
  pan: number; tilt: number; panVel: number; tiltVel: number;

  // Where the light leaves the fixture and the frame it leaves in (Z is the beam axis).
  lx: number; ly: number; lz: number;
  dx: number; dy: number; dz: number;
  xx: number; xy: number; xz: number;
  yx: number; yy: number; yz: number;
  qx: number; qy: number; qz: number; qw: number;

  // Dimmer and colour as they are right now, after cross-fading. Colour is linear light.
  level: number; r: number; g: number; b: number; white: number;
  zoom: number; focus: number; iris: number;
  /** Final output after master, modulation and the flash limiter. */
  out: number;
  swing: number;        // direction the output last moved: -1, 0 or 1
  swingAt: number;      // when it last changed direction, seconds

  // The last colour strings parsed, so a hex string is only decoded when it changes.
  hex: string; hr: number; hg: number; hb: number;
  cct: number; wr: number; wg: number; wb: number;

  // Instance slots. -1 where the fixture has no such part.
  beam: number; beams: number;
  glow: number;
  yoke: number; barrel: number; disc: number; discs: number; rect: number;
}

const hash = (n: number): number => {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};

export function buildUnits(): Unit[] {
  let beam = 0;
  return FIXTURES.map((fx, index) => {
    const spec = SPECS[fx.type];
    const mates = FIXTURES.filter((f) => f.group === fx.group);
    const order = mates.indexOf(fx);
    const beams = spec.prism ? 3 : 1;
    const unit: Unit = {
      fx, spec,
      group: fx.group === 'pinspots' ? null : fx.group,
      slot: {
        order, count: mates.length,
        spread: mates.length > 1 ? -1 + (2 * order) / (mates.length - 1) : 0,
        side: fx.pos[0] < 0 ? -1 : fx.pos[0] > 0 ? 1 : order % 2 ? 1 : -1,
        seed: hash(index + 1),
      },
      // Anything rigged high hangs from its base; anything low stands on it.
      mount: fx.pos[1] > 3 && fx.type !== 'follow' ? -1 : 1,
      homePan: 0, homeTilt: 0, pan: 0, tilt: 0, panVel: 0, tiltVel: 0,
      lx: 0, ly: 0, lz: 0, dx: 0, dy: 0, dz: 1, xx: 1, xy: 0, xz: 0, yx: 0, yy: 1, yz: 0, qx: 0, qy: 0, qz: 0, qw: 1,
      level: 0, r: 1, g: 1, b: 1, white: 0, zoom: 0.5, focus: 0.5, iris: 1,
      out: 0, swing: 0, swingAt: -1,
      hex: '', hr: 1, hg: 1, hb: 1, cct: -1, wr: 1, wg: 1, wb: 1,
      beam, beams, glow: index,
      yoke: -1, barrel: -1, disc: -1, discs: 0, rect: -1,
    };
    beam += beams;
    return unit;
  });
}

export const beamSlots = (units: Unit[]): number => units.reduce((n, u) => n + u.beams, 0);
