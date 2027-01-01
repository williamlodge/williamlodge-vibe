/* The three cloud effects: the smoke machine (FOG key and continuous level), low-lying fog,
   and the CO2 jets. All draw soft noise-eroded puffs; they differ in how the puffs move. */
import { STAGE } from '../core/layout';
import { rand, type Frame, type SharedUniforms } from './air';
import { ParticleLayer } from './particles';

const smooth = (lo: number, hi: number, v: number): number => {
  const t = Math.min(1, Math.max(0, (v - lo) / (hi - lo)));
  return t * t * (3 - 2 * t);
};

/* ---------- smoke machine ---------- */

const HALF = STAGE.width / 2;
/** Two machines on the deck near the upstage corners, each aimed across the stage towards centre. */
const NOZZLES = [-1, 1].map((side) => {
  const x = side * (HALF - 0.8), y = STAGE.height + 0.2, z = STAGE.back + 0.7;
  const dx = -side * 0.62, dy = 0.22, dz = 0.75;
  const len = Math.hypot(dx, dy, dz);
  return { x, y, z, dx: dx / len, dy: dy / len, dz: dz / len };
});
const SMOKE_PER_SECOND = 56;   // both nozzles together at full output
/** Spread-out puffs it takes to fill the room's air completely. */
const PUFFS_FOR_FULL_HAZE = 420;

export class Smoke {
  readonly layer: ParticleLayer;
  /** How much spread-out smoke is in the room, 0..1+. The haze model turns this into thicker air. */
  spread = 0;
  private carry = 0;

  constructor(shared: SharedUniforms) {
    this.layer = new ParticleLayer({ capacity: 1400, style: 'puff', additive: false, floorFade: 0.45, ambient: 0.07 }, shared);
  }

  /** `output` 0..1: 1 while the FOG key is held, otherwise the continuous SMOKE level. */
  update(f: Frame, output: number): void {
    const L = this.layer;
    if (f.emit && output > 0) {
      this.carry += output * SMOKE_PER_SECOND * f.rate * f.dt;
      while (this.carry >= 1) {
        this.carry -= 1;
        const nozzle = NOZZLES[L.count & 1];
        const speed = rand(1.8, 7);
        const i = L.spawn(
          nozzle.x, nozzle.y, nozzle.z,
          nozzle.dx * speed + rand(-1.1, 1.1), nozzle.dy * speed + rand(-0.3, 0.8), nozzle.dz * speed + rand(-1.1, 1.1),
          rand(16, 28), 0.3,
        );
        if (i < 0) { this.carry = 0; break; }
        const shade = rand(0.4, 0.56);
        const c = i * 4;
        L.col[c] = L.col[c + 1] = L.col[c + 2] = shade;
        L.col[c + 3] = 0;
        L.misc[c] = Math.random();
        L.misc[c + 3] = rand(0, 6.283);
      }
    } else {
      this.carry = 0;
    }

    let spread = 0;
    for (let i = L.count - 1; i >= 0; i--) {
      const age = (L.age[i] += f.dt * f.ageRate);
      const t = age / L.life[i];
      if (t >= 1) { L.kill(i); continue; }
      // Warm fog leaves the nozzle fast, stalls against the air within a couple of metres, then drifts and slowly lifts.
      L.step(i, f, 0.85, 0.1, 1, 1.6, 0.25);
      const p = i * 4;
      // Fast early billow, then slow diffusion.
      const size = 0.3 + 3.4 * (1 - Math.exp(-age * 0.32)) + 0.07 * age;
      L.pos[p + 3] = size;
      // The same smoke spread over a bigger puff is thinner, and it thins to nothing by the end of its life.
      const fade = smooth(1, 0.35, t);
      L.col[p + 3] = (0.6 * smooth(0, 0.25, age) * fade) / (1 + 0.22 * size * size);
      L.misc[p + 3] += (L.misc[p] - 0.5) * 0.25 * f.dt;
      spread += smooth(1, 7, age) * fade;
    }
    this.spread = spread / PUFFS_FOR_FULL_HAZE;
    L.commit();
  }
}

/* ---------- low-lying fog ---------- */

const LOW_PER_SECOND = 48;
/** Chilled fog is heavier than air: it sinks, and it rolls downstage off the deck on its own momentum. */
const LOW_SINK = -1.6;
const LOW_ROLL = 0.32;

export class LowFog {
  readonly layer: ParticleLayer;
  private carry = 0;

  constructor(shared: SharedUniforms) {
    // Wide, flat puffs a fifth as tall as they are wide: even fully grown they stay under 0.6 m.
    this.layer = new ParticleLayer({ capacity: 1000, style: 'puff', additive: false, aspect: 0.2, floorFade: 0.14, ambient: 0.08 }, shared);
  }

  update(f: Frame, level: number): void {
    const L = this.layer;
    if (f.emit && level > 0) {
      this.carry += level * LOW_PER_SECOND * f.rate * f.dt;
      while (this.carry >= 1) {
        this.carry -= 1;
        // The machine feeds a duct along the upstage edge of the deck.
        const i = L.spawn(rand(-HALF + 0.6, HALF - 0.6), STAGE.height + 0.2, STAGE.back + rand(0.5, 1.1), rand(-0.5, 0.5), 0, rand(0.5, 1.2), rand(14, 24), 1.6);
        if (i < 0) { this.carry = 0; break; }
        const shade = rand(0.5, 0.62);
        const c = i * 4;
        L.col[c] = L.col[c + 1] = L.col[c + 2] = shade;
        L.col[c + 3] = 0;
        L.misc[c] = Math.random();
        L.misc[c + 3] = 0;
      }
    } else {
      this.carry = 0;
    }

    for (let i = L.count - 1; i >= 0; i--) {
      const age = (L.age[i] += f.dt * f.ageRate);
      const t = age / L.life[i];
      if (t >= 1) { L.kill(i); continue; }
      const p = i * 4, v = i * 3;
      // Keep rolling away from the back wall, fanning out to the sides once off the deck.
      L.vel[v + 2] += LOW_ROLL * f.dt;
      L.vel[v] += Math.sign(L.pos[p]) * LOW_ROLL * 0.35 * f.dt;
      L.step(i, f, 0.3, LOW_SINK, 0.35, 0.3, 0.2);
      L.pos[p + 3] = 1.6 + 1.5 * (1 - Math.exp(-age * 0.25));
      L.col[p + 3] = 0.24 * smooth(0, 1.2, age) * smooth(1, 0.6, t);
    }
    L.commit();
  }
}

/* ---------- CO2 jets ---------- */

const JET_X = [-4.5, -1.5, 1.5, 4.5];
const JET_Z = STAGE.front - 0.35;
const JET_PER_SECOND = 85;    // per jet
const JET_HEIGHT = 5.5;       // metres the plume climbs
const JET_DRAG = 2.2;
const STILL_PUFFS = 26;       // per jet, for the reduced-motion column

export class Co2 {
  readonly layer: ParticleLayer;
  private remaining = 0;   // seconds left of the current burst
  private blast = 0;       // seconds left of gas actually leaving the nozzles
  private jets = JET_X.length;
  private carry = 0;

  constructor(shared: SharedUniforms) {
    this.layer = new ParticleLayer({ capacity: 900, style: 'puff', additive: false, floorFade: 0.1, ambient: 0.3 }, shared);
  }

  /** Start a burst that is gone within `seconds`. `jets` is 2 or 4. */
  fire(seconds: number, jets: number, reduced: boolean): void {
    this.remaining = seconds;
    this.jets = jets;
    if (!reduced) {
      // The valve is open for the first third; the rest of the time is the plume hanging and vanishing.
      this.blast = Math.max(0.2, seconds * 0.35);
      return;
    }
    // Reduced motion: no fast movement. A still column of cloud fades in and out over the same time.
    this.blast = 0;
    for (let j = 0; j < jets; j++) {
      for (let k = 0; k < STILL_PUFFS; k++) {
        const h = (k + Math.random()) / STILL_PUFFS;
        const i = this.layer.spawn(this.jetX(j) + rand(-0.15, 0.15) * (1 + 2 * h), STAGE.height + 0.2 + h * JET_HEIGHT, JET_Z + rand(-0.15, 0.15), 0, 0, 0, seconds, 0.5 + 1.1 * h);
        if (i < 0) return;
        this.dress(i, 1);
      }
    }
  }

  /** x of jet j: all four, or the outer pair when only two fire. */
  private jetX(j: number): number {
    return this.jets >= JET_X.length ? JET_X[j] : JET_X[j === 0 ? 0 : JET_X.length - 1];
  }

  /** Colour and flags for a new puff. misc.y = 1 marks a still (reduced-motion) puff. */
  private dress(i: number, still: number): void {
    const L = this.layer, c = i * 4;
    L.col[c] = L.col[c + 1] = L.col[c + 2] = 0.9;
    L.col[c + 3] = 0;
    L.misc[c] = Math.random();
    L.misc[c + 1] = still;
    L.misc[c + 3] = rand(0, 6.283);
  }

  update(f: Frame): void {
    const L = this.layer;
    // Real time, not slowed time: the burst length is a promise about the clock.
    const dt = f.realDt;
    this.remaining = Math.max(0, this.remaining - dt);
    if (this.blast > 0) {
      this.blast -= dt;
      this.carry += JET_PER_SECOND * this.jets * f.rate * dt;
      while (this.carry >= 1) {
        this.carry -= 1;
        const speed = rand(0.8, 1.1) * JET_HEIGHT * JET_DRAG;
        // Each puff lives no longer than what is left of the burst, so the plume is gone on time.
        const i = L.spawn(this.jetX(L.count % this.jets) + rand(-0.05, 0.05), STAGE.height + 0.1, JET_Z, rand(-0.5, 0.5), speed, rand(-0.5, 0.5), this.remaining * rand(0.55, 1), 0.2);
        if (i < 0) { this.carry = 0; break; }
        this.dress(i, 0);
      }
    } else {
      this.carry = 0;
    }

    for (let i = L.count - 1; i >= 0; i--) {
      // Dissipation is deliberately ignored: BURST alone sets how long a jet lasts.
      const age = (L.age[i] += dt);
      const t = age / L.life[i];
      if (t >= 1) { L.kill(i); continue; }
      const p = i * 4;
      if (L.misc[p + 1] > 0) {
        L.col[p + 3] = 0.42 * Math.sin(Math.PI * t);
        continue;
      }
      L.step(i, f, JET_DRAG, -0.5, 0.5, 0.6, 0.1);
      L.pos[p + 3] = 0.2 + 1.5 * (1 - Math.exp(-age * 2.2)) + 0.25 * age;
      L.col[p + 3] = 0.75 * smooth(0, 0.06, age) * (1 - t) * (1 - t);
    }
    L.commit();
  }
}
