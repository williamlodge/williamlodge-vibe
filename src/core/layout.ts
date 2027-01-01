/* Where everything is. One shared map so the venue, the fixtures, the LED wall and the
   cameras agree. Units are metres, Y is up, the stage is at negative Z and the audience
   looks from positive Z towards it. */
import type { GroupId } from './state';

export type Vec3 = [number, number, number];

export const ROOM = { width: 24, depth: 16, height: 8 };                    // x -12..12, z -8..8
export const STAGE = { width: 12, depth: 5, height: 0.6, front: -3, back: -8 }; // deck top at y = 0.6
export const TRUSS = { front: { y: 6.5, z: -2.5, halfWidth: 7 }, rear: { y: 6.5, z: -6.5, halfWidth: 7 } };
export const BALL = { x: 0, z: 0.5, minY: 3.2, maxY: 6.0, minDiameter: 0.5, maxDiameter: 1.6, ceilingY: 7.6 };
export const BOOTH = { x: 0, y: STAGE.height, z: -4.6, width: 2.6, depth: 0.9, height: 1.05 };
export const SPEAKERS: Vec3[] = [[-7.6, 0, -3.2], [7.6, 0, -3.2]];          // floor position of each stack
export const LED_WALL = { z: -7.6, centerY: 3.4, width: 10, height: 4 };    // the full-width backdrop
export const FOH: Vec3 = [0, 1.7, 6.5];                                     // front-of-house mix position

export type FixtureType = 'spot' | 'wash' | 'beam' | 'par' | 'uplight' | 'blinder' | 'follow' | 'arch' | 'pinspot';
export interface Fixture {
  id: string; group: GroupId | 'pinspots'; type: FixtureType; label: string;
  pos: Vec3;
  /** Where the fixture points with pan and tilt at 0.5. */
  aim: Vec3;
  universe: number; address: number; channels: number;
}

const CHANNELS: Record<FixtureType, number> = { spot: 16, wash: 14, beam: 12, par: 7, uplight: 7, blinder: 2, follow: 8, arch: 5, pinspot: 5 };
const spread = (n: number, half: number): number[] => Array.from({ length: n }, (_, i) => (n === 1 ? 0 : -half + (2 * half * i) / (n - 1)));

function build(): Fixture[] {
  const list: Omit<Fixture, 'universe' | 'address' | 'channels'>[] = [];
  const add = (group: Fixture['group'], type: FixtureType, label: string, pos: Vec3, aim: Vec3) =>
    list.push({ id: `${type}${list.filter((f) => f.type === type).length + 1}`, group, type, label, pos, aim });

  spread(6, 6).forEach((x, i) => add('spots', 'spot', `Spot ${i + 1}`, [x, TRUSS.front.y - 0.35, TRUSS.front.z], [x * 0.5, 0, 1.5]));
  spread(6, 6).forEach((x, i) => add('washes', 'wash', `Wash ${i + 1}`, [x, TRUSS.rear.y - 0.35, TRUSS.rear.z], [x * 0.7, STAGE.height, -4]));
  spread(4, 4.5).forEach((x, i) => add('beams', 'beam', `Beam ${i + 1}`, [x, STAGE.height + 0.3, -7], [x * 1.4, 7, 2]));
  spread(8, 6.6).forEach((x, i) => add('pars', 'par', `PAR ${i + 1}`, [x, TRUSS.front.y - 0.3, TRUSS.front.z + 0.25], [x * 0.8, STAGE.height, -5]));
  [-11.6, 11.6].forEach((x) => spread(4, 5).forEach((z) => add('uplights', 'uplight', `Uplight ${list.filter((f) => f.type === 'uplight').length + 1}`, [x, 0.15, z], [x, ROOM.height, z])));
  [-3, 3].forEach((x, i) => add('blinders', 'blinder', `Blinder ${i + 1}`, [x, TRUSS.rear.y - 0.3, TRUSS.rear.z + 0.3], [x, 1.5, 7]));
  add('follow', 'follow', 'Follow spot', [0, 5.2, 7.6], [0, STAGE.height + 1.2, -4.6]);
  ([[-12, -4], [-12, 4], [12, -4], [12, 4]] as [number, number][]).forEach(([x, z], i) => add('arch', 'arch', `Cove ${i + 1}`, [x * 0.98, ROOM.height - 0.4, z], [x * 0.98, 0, z]));
  ([[-5, TRUSS.front.z], [5, TRUSS.front.z], [-5, TRUSS.rear.z], [5, TRUSS.rear.z]] as [number, number][]).forEach(([x, z], i) =>
    add('pinspots', 'pinspot', `Pinspot ${i + 1}`, [x, TRUSS.front.y - 0.3, z], [BALL.x, 4.6, BALL.z]));

  let address = 1;
  return list.map((f) => {
    const channels = CHANNELS[f.type];
    const fixture: Fixture = { ...f, universe: 1, address, channels };
    address += channels;
    return fixture;
  });
}

/** Every fixture in the rig, in patch order. Pinspot N maps to state.pinspots[N - 1]. */
export const FIXTURES: Fixture[] = build();
