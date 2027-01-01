/* The lighting rig: every fixture in layout.ts, driven from the show state each frame.
   Order of work per fixture: read the desk, cross-fade dimmer and colour, move the head,
   apply master and modulation, guard against flashing, then draw and report as DMX. */
import * as THREE from 'three';
import type { AppContext, DmxFixtureView, LightingAPI } from '../core/contracts';
import { GROUP_IDS, outputLevel, type GroupId, type ShowState } from '../core/state';
import { clamp, cctToRgb, lerp } from '../core/util';
import { Bodies } from './bodies';
import { buildPatch, writeDmx } from './dmx';
import { approach, axis, evalPattern, moveAxis, pattern } from './motion';
import { Optics, type BeamDraw } from './optics';
import { PAN_RANGE, TILT_RANGE } from './spec';
import { SURFACES, U_AXIS, V_AXIS, clipRect, hit, trace } from './surfaces';
import { beamSlots, buildUnits, type Unit } from './unit';

const TAU = Math.PI * 2;
/** Seconds the master takes to move, so blackout is a fast dim rather than a click. */
const MASTER_FADE = 0.12;
/** Zoom, focus and iris are motors too. */
const OPTICS_FADE = 0.3;
/** Shortest time between an output turning round and turning round again: 3 flashes a second. */
const MIN_SWING = 1 / 6;
/** Below this a dimmer is off. */
const DARK = 0.002;
/** A head cannot tilt far enough to look into its own base. */
const TILT_LIMIT = TILT_RANGE / 2;
/** Pinspots are simple cans on a dimmer: one fixed fade. */
const PINSPOT_FADE = 0.3;
/** Halogen blinder filaments take this long to heat and cool, which is also why they cannot strobe. */
const FILAMENT_FADE = 0.6;
/** A blinder may change direction at most twice a second: a slow bump, never a strobe. */
const BLINDER_SWING = 0.5;

const X = new THREE.Vector3(), Y = new THREE.Vector3(), Z = new THREE.Vector3();
const M = new THREE.Matrix4();
const Q = new THREE.Quaternion();
const draw: BeamDraw = { ox: 0, oy: 0, oz: 0, qx: 0, qy: 0, qz: 0, qw: 1, r0: 0, k: 0, focus: 0, gobo: 0, angle: 0, r: 0, g: 0, b: 0, level: 0 };
const rect = new Float32Array(4);
const point = new Float64Array(3);
/** Linear colour of the RGB emitters after the hue shift, set by `load`. */
const lit = { r: 0, g: 0, b: 0 };

const toLinear = (c: number): number => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));

/** One hex digit from a character code, or -1. */
function digit(code: number): number {
  if (code >= 48 && code <= 57) return code - 48;
  const lower = code | 32;
  return lower >= 97 && lower <= 102 ? lower - 87 : -1;
}

/** Decode '#rrggbb' into the unit's cached linear colour without allocating. Unreadable means white. */
function readColor(u: Unit, hex: string): void {
  if (hex === u.hex) return;
  u.hex = hex;
  u.hr = u.hg = u.hb = 1;
  if (typeof hex !== 'string' || hex.length !== 7) return;
  let value = 0;
  for (let i = 1; i < 7; i++) {
    const d = digit(hex.charCodeAt(i));
    if (d < 0) return;
    value = value * 16 + d;
  }
  u.hr = toLinear(((value >> 16) & 255) / 255);
  u.hg = toLinear(((value >> 8) & 255) / 255);
  u.hb = toLinear((value & 255) / 255);
}

function readWhite(u: Unit, cct: number): void {
  if (cct === u.cct) return;
  u.cct = cct;
  const w = cctToRgb(cct);
  u.wr = toLinear(w[0]); u.wg = toLinear(w[1]); u.wb = toLinear(w[2]);
}

/** Point a fixed fixture along (dx,dy,dz) and derive its frame, orientation and lens position. */
function aim(u: Unit, dx: number, dy: number, dz: number): void {
  Z.set(dx, dy, dz).normalize();
  // X is kept level; for a fixture aimed straight up or down the bar runs along the room instead.
  if (Math.abs(Z.y) > 0.95) X.set(0, 0, 1).cross(Z).normalize();
  else X.set(0, 1, 0).cross(Z).normalize();
  Y.crossVectors(Z, X);
  store(u);
}

/** Pose a moving head from its motor angles. */
function aimMover(u: Unit): void {
  const heading = u.homePan - u.pan, lean = u.homeTilt + u.tilt;
  const sin = Math.sin(lean);
  Z.set(sin * Math.cos(heading), u.mount * Math.cos(lean), sin * Math.sin(heading));
  X.set(-Math.sin(heading), 0, Math.cos(heading));    // the tilt axle
  Y.crossVectors(Z, X);
  store(u);
}

/** Save the scratch frame X, Y, Z into the unit. */
function store(u: Unit): void {
  Q.setFromRotationMatrix(M.makeBasis(X, Y, Z));
  u.dx = Z.x; u.dy = Z.y; u.dz = Z.z;
  u.xx = X.x; u.xy = X.y; u.xz = X.z;
  u.yx = Y.x; u.yy = Y.y; u.yz = Y.z;
  u.qx = Q.x; u.qy = Q.y; u.qz = Q.z; u.qw = Q.w;
  const front = u.spec.headLen / 2 + 0.004;
  u.lx = u.fx.pos[0] + Z.x * front; u.ly = u.fx.pos[1] + Z.y * front; u.lz = u.fx.pos[2] + Z.z * front;
}

class Lighting implements LightingAPI {
  readonly universe = new Uint8Array(512);
  readonly patch: DmxFixtureView[];
  activeFixtures = 0;

  private readonly units = buildUnits();
  private readonly bodies: Bodies;
  private readonly optics: Optics;
  private readonly root = new THREE.Group();
  /** Pattern clock and gobo rotation, per group, in radians. */
  private readonly phase = {} as Record<GroupId, number>;
  private readonly spin = {} as Record<GroupId, number>;
  private prismSpin = 0;
  private master = 0;
  private started = false;
  // Hue shift as a rotation about the grey axis.
  private hueA = 1; private hueB = 0; private hueC = 0;

  constructor(private readonly ctx: AppContext) {
    for (const id of GROUP_IDS) { this.phase[id] = 0; this.spin[id] = 0; }
    for (const u of this.units) {
      const [px, py, pz] = u.fx.pos;
      let dx = u.fx.aim[0] - px, dy = u.fx.aim[1] - py, dz = u.fx.aim[2] - pz;
      const length = Math.hypot(dx, dy, dz) || 1;
      dx /= length; dy /= length; dz /= length;
      if (u.spec.mover) {
        u.homeTilt = Math.acos(clamp(dy * u.mount, -1, 1));
        u.homePan = Math.hypot(dx, dz) > 1e-4 ? Math.atan2(dz, dx) : Math.PI / 2;
        aimMover(u);
      } else if (u.fx.type === 'arch') {
        // A cove is angled a little towards its wall so the light grazes down it.
        aim(u, dx + Math.sign(px) * 0.12, dy, dz);
      } else aim(u, dx, dy, dz);
    }
    this.patch = buildPatch(this.units);
    this.bodies = new Bodies(this.units);
    this.optics = new Optics(beamSlots(this.units), this.units.length);
    this.root.name = 'lighting';
    this.root.add(this.bodies.group, this.optics.group);
    ctx.stage.scene.add(this.root);
  }

  update(dt: number, time: number): void {
    const state = this.ctx.store.state;
    const mod = this.ctx.mod;
    const reduced = state.quality.reducedMotion;
    const snap = !this.started;   // first frame: start in the look, do not fade up into it
    this.started = true;

    this.master = snap ? outputLevel(state) : approach(this.master, outputLevel(state), dt, MASTER_FADE);

    const angle = mod.hueShift * TAU, c = Math.cos(angle), s = Math.sin(angle) / Math.sqrt(3);
    this.hueA = c + (1 - c) / 3; this.hueB = (1 - c) / 3 - s; this.hueC = (1 - c) / 3 + s;

    for (const id of GROUP_IDS) {
      const gs = state.groups[id];
      const hz = clamp(gs.patternSpeed) * Math.max(0, mod.motion) * 0.5;
      this.phase[id] += TAU * (reduced ? Math.min(hz, 0.04) : hz) * dt;
      const turn = (clamp(gs.goboRot) - 0.5) * 2;
      if (Math.abs(turn) > 0.04) this.spin[id] = (this.spin[id] + turn * (reduced ? 0.5 : 4) * dt) % TAU;
    }
    this.prismSpin = (this.prismSpin + (reduced ? 0.08 : 0.4) * dt) % TAU;

    let active = 0;
    for (const u of this.units) {
      if (u.group) this.runFixture(u, state, u.group, dt, time, snap);
      else this.runPinspot(u, state, dt, time, snap);
      if (u.out > 0) active++;
    }
    this.activeFixtures = active;

    this.bodies.flush();
    const saving = state.quality.lowPower || state.quality.level === 'low';
    this.optics.commit(time, clamp(this.ctx.env.haze), saving ? 6 : 12);
  }

  private runFixture(u: Unit, state: ShowState, group: GroupId, dt: number, time: number, snap: boolean): void {
    const gs = state.groups[group];
    const over = state.fixtures[u.fx.id];
    const reduced = state.quality.reducedMotion;
    const blinder = u.fx.type === 'blinder';
    const { spec } = u;

    evalPattern(gs.pattern, this.phase[group], clamp(gs.patternSize) * (reduced ? 0.5 : 1), u.slot, this.ctx.audio?.frame);

    // Dimmer and colour cross-fade over the group's fade time.
    let fade = snap ? 0 : clamp(gs.fade, 0, 5);
    if (!snap && reduced) fade = Math.max(fade, 0.5);
    if (!snap && blinder) fade = Math.max(fade, FILAMENT_FADE);
    readColor(u, over?.color ?? gs.color);
    readWhite(u, gs.cct);
    // Audio modulation normally bypasses the fade so it stays punchy. A blinder's filament cannot
    // follow it, so there the modulation goes through the fade as well and fast pulses average out.
    const boost = Math.max(0, this.ctx.mod.groups[group]);
    u.level = approach(u.level, clamp(over?.intensity ?? gs.intensity) * (blinder ? boost : 1), dt, fade);
    u.r = approach(u.r, u.hr, dt, fade);
    u.g = approach(u.g, u.hg, dt, fade);
    u.b = approach(u.b, u.hb, dt, fade);
    u.white = approach(u.white, clamp(gs.white), dt, fade);

    const optics = snap ? 0 : OPTICS_FADE;
    u.zoom = approach(u.zoom, clamp(gs.zoom + (spec.mover ? pattern.zoom : 0)), dt, optics);
    u.focus = approach(u.focus, clamp(gs.focus), dt, optics);
    u.iris = approach(u.iris, clamp(gs.iris), dt, optics);

    if (spec.mover) {
      const panTarget = (clamp(over?.pan ?? gs.pan) - 0.5) * PAN_RANGE + pattern.pan;
      const tiltTarget = clamp((clamp(over?.tilt ?? gs.tilt) - 0.5) * TILT_RANGE + pattern.tilt, -TILT_LIMIT - u.homeTilt, TILT_LIMIT - u.homeTilt);
      if (snap) { u.pan = panTarget; u.tilt = tiltTarget; }
      else {
        // Pan turns the whole yoke, so it is the slower axis to get going; tilt only swings the head.
        moveAxis(u.pan, u.panVel, panTarget, reduced ? 1.2 : 0.24, reduced ? 0.35 : 4.2, dt);
        u.pan = axis.value; u.panVel = axis.velocity;
        moveAxis(u.tilt, u.tiltVel, tiltTarget, reduced ? 1.2 : 0.18, reduced ? 0.35 : 3.2, dt);
        u.tilt = axis.value; u.tiltVel = axis.velocity;
      }
      aimMover(u);
      this.bodies.poseMover(u);
    }

    // Blinders ignore the chase: it is the one pattern that pulses a dimmer.
    const chase = blinder ? 1 : pattern.dim;
    this.drive(u, u.level * this.master * (blinder ? 1 : boost) * chase, time, blinder ? BLINDER_SWING : state.quality.flashLimit || reduced ? MIN_SWING : 0);

    const half = lerp(spec.halfMin, spec.halfMax, u.zoom) * lerp(0.2, 1, u.iris);
    const gobo = Math.round(clamp(gs.gobo, 0, 5));
    this.emit(u, Math.tan(half), u.focus, gobo, this.spin[group], gs.prism && spec.prism, blinder);
    writeDmx(this.universe, u, gs, lit.r, lit.g, lit.b);
  }

  private runPinspot(u: Unit, state: ShowState, dt: number, time: number, snap: boolean): void {
    const pin = state.pinspots[u.slot.order];
    const ball = this.ctx.stage.ball;
    const fade = snap ? 0 : PINSPOT_FADE;
    readColor(u, pin ? pin.color : '#ffffff');
    u.level = approach(u.level, pin && pin.on ? clamp(pin.intensity) : 0, dt, fade);
    u.r = approach(u.r, u.hr, dt, fade);
    u.g = approach(u.g, u.hg, dt, fade);
    u.b = approach(u.b, u.hb, dt, fade);
    this.drive(u, u.level * this.master, time, state.quality.flashLimit || state.quality.reducedMotion ? MIN_SWING : 0);

    // Re-aim every frame: the ball's centre moves with its height.
    const [px, py, pz] = u.fx.pos;
    aim(u, ball.x - px, ball.y - py, ball.z - pz);
    this.bodies.poseStatic(u);

    // The beam runs from the lens to the ball's surface and is just narrower than the ball there.
    const bx = ball.x - u.lx, by = ball.y - u.ly, bz = ball.z - u.lz;
    const reach = Math.max(0.5, Math.sqrt(bx * bx + by * by + bz * bz) - ball.radius);
    const spot = clamp(ball.radius * 0.8, 0.12, 0.6);
    this.load(u, (spot - u.spec.lensR) / reach, 0.25, 0, 0, false);
    if (u.out > 0) {
      draw.level = u.out;
      const end = (u.lx + u.dx * reach) * u.dx + (u.ly + u.dy * reach) * u.dy + (u.lz + u.dz * reach) * u.dz;
      this.optics.setBeam(u.beam, draw, u.spec.air, reach, -u.dx, -u.dy, -u.dz, end);
    } else this.optics.hideBeam(u.beam);
    this.glow(u);
    writeDmx(this.universe, u, null, lit.r, lit.g, lit.b);
  }

  /** Set the output. With `gap` above zero it is held rather than allowed to change direction
      again within `gap` seconds of the last time it did. */
  private drive(u: Unit, target: number, time: number, gap: number): void {
    if (target < DARK) target = 0;
    if (gap > 0 && target !== u.out) {
      const direction = target > u.out ? 1 : -1;
      if (direction !== u.swing) {
        if (u.swing !== 0 && time - u.swingAt < gap) return;
        u.swing = direction;
        u.swingAt = time;
      }
    }
    u.out = target;
  }

  /** Fill the shared beam record with this unit's colour and optics. */
  private load(u: Unit, spread: number, focus: number, gobo: number, angle: number, tungsten: boolean): void {
    // The hue shift turns the colour emitters; the white emitter stays white.
    lit.r = Math.max(0, u.r * this.hueA + u.g * this.hueB + u.b * this.hueC);
    lit.g = Math.max(0, u.r * this.hueC + u.g * this.hueA + u.b * this.hueB);
    lit.b = Math.max(0, u.r * this.hueB + u.g * this.hueC + u.b * this.hueA);
    draw.r = lit.r + u.white * u.wr; draw.g = lit.g + u.white * u.wg; draw.b = lit.b + u.white * u.wb;
    if (tungsten) {
      // A filament run below full goes amber, then red.
      const heat = Math.min(1, u.out);
      draw.g *= 0.72 + 0.28 * heat;
      draw.b *= 0.4 + 0.6 * heat;
    }
    draw.ox = u.lx; draw.oy = u.ly; draw.oz = u.lz;
    draw.qx = u.qx; draw.qy = u.qy; draw.qz = u.qz; draw.qw = u.qw;
    draw.r0 = u.spec.lensR; draw.k = spread;
    draw.focus = focus; draw.gobo = gobo; draw.angle = angle;
  }

  private glow(u: Unit): void {
    const shine = u.out > 0 ? 0.2 + 1.4 * u.out : 0;
    this.bodies.tint(u, 0.003 + draw.r * shine, 0.003 + draw.g * shine, 0.003 + draw.b * shine);
    // Haze scatters light round the lens, so the halo grows with it.
    const size = u.spec.lensR * (7 + 9 * clamp(this.ctx.env.haze)) * Math.sqrt(u.spec.flare);
    this.optics.setGlow(u.glow, u.lx + u.dx * 0.03, u.ly + u.dy * 0.03, u.lz + u.dz * 0.03, size, u.dx, u.dy, u.dz, draw.r, draw.g, draw.b, u.out * u.spec.flare);
  }

  /** Draw a group fixture's beam or beams, and the pools where they land. */
  private emit(u: Unit, spread: number, focus: number, gobo: number, angle: number, prism: boolean, tungsten: boolean): void {
    this.load(u, spread, focus, gobo, angle, tungsten);
    this.glow(u);
    if (u.out <= 0) {
      for (let i = 0; i < u.beams; i++) this.optics.hideBeam(u.beam + i);
      return;
    }
    if (!prism) {
      draw.level = u.out;
      this.cast(u, u.beam, u.dx, u.dy, u.dz);
      for (let i = 1; i < u.beams; i++) this.optics.hideBeam(u.beam + i);
      return;
    }
    // A three-facet prism throws three copies of the beam round the original axis, turning slowly.
    const lean = spread * 1.7 + 0.04;
    draw.level = u.out * 0.45;
    for (let i = 0; i < 3; i++) {
      const around = this.prismSpin + (i * TAU) / 3;
      const a = Math.cos(around) * lean, b = Math.sin(around) * lean;
      Z.set(u.dx + u.xx * a + u.yx * b, u.dy + u.xy * a + u.yy * b, u.dz + u.xz * a + u.yz * b).normalize();
      X.set(u.xx, u.xy, u.xz).addScaledVector(Z, -(u.xx * Z.x + u.xy * Z.y + u.xz * Z.z)).normalize();
      Y.crossVectors(Z, X);
      Q.setFromRotationMatrix(M.makeBasis(X, Y, Z));
      draw.qx = Q.x; draw.qy = Q.y; draw.qz = Q.z; draw.qw = Q.w;
      this.cast(u, u.beam + i, Z.x, Z.y, Z.z);
    }
  }

  /** Send the loaded beam out along (dx,dy,dz): find what it hits, then write the cone and its pools. */
  private cast(u: Unit, slot: number, dx: number, dy: number, dz: number): void {
    const { optics } = this;
    const { air, pool } = u.spec;
    trace(draw.ox, draw.oy, draw.oz, dx, dy, dz, draw.r0, draw.k);
    if (hit.surface < 0) {
      optics.setBeam(slot, draw, air, hit.dist, 0, 0, 0, 1);
      optics.hidePool(slot, 0);
      optics.hidePool(slot, 1);
      return;
    }
    const surface = SURFACES[hit.surface];
    point[0] = dx; point[1] = dy; point[2] = dz;
    const cos = Math.max(0.1, Math.abs(point[surface.axis]));
    const radius = (draw.r0 + draw.k * hit.dist) * 1.45;
    // The cone is drawn past the axis hit, as far as its trailing edge reaches; the plane trims it to the surface.
    const overrun = Math.min(8, (radius * Math.sqrt(1 - cos * cos)) / cos);
    optics.setBeam(slot, draw, air, hit.dist + overrun,
      surface.axis === 0 ? surface.sign : 0, surface.axis === 1 ? surface.sign : 0, surface.axis === 2 ? surface.sign : 0, -surface.sign * surface.coord);

    point[0] = draw.ox + dx * hit.dist; point[1] = draw.oy + dy * hit.dist; point[2] = draw.oz + dz * hit.dist;
    if (pool > 0 && clipRect(surface, point[U_AXIS[surface.axis]], point[V_AXIS[surface.axis]], Math.min(18, radius / cos) + 0.05, rect)) {
      optics.setPool(slot, 0, draw, pool, surface, rect);
    } else optics.hidePool(slot, 0);

    if (pool > 0 && hit.second >= 0) {
      // Spill onto a neighbouring surface can run the whole length of the throw (a wall grazed from the floor).
      const other = SURFACES[hit.second];
      point[0] = draw.ox + dx * hit.dist * 0.5; point[1] = draw.oy + dy * hit.dist * 0.5; point[2] = draw.oz + dz * hit.dist * 0.5;
      if (clipRect(other, point[U_AXIS[other.axis]], point[V_AXIS[other.axis]], hit.dist * 0.5 + radius, rect)) {
        optics.setPool(slot, 1, draw, pool, other, rect);
        return;
      }
    }
    optics.hidePool(slot, 1);
  }

  dispose(): void {
    this.bodies.dispose();
    this.optics.dispose();
    this.root.removeFromParent();
  }
}

export function createLighting(ctx: AppContext): LightingAPI {
  return new Lighting(ctx);
}
