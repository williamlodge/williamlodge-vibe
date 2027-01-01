/* The three small-object effects: floating dust, confetti and bubbles. */
import { STAGE, TRUSS } from '../core/layout';
import { BOUNDS, groundAt, rand, type Frame, type SharedUniforms } from './air';
import { ParticleLayer } from './particles';

const HALF = STAGE.width / 2;

/* ---------- dust ---------- */

const DUST_LIFE = 16;            // average seconds a mote is visible before another takes its place
const DUST_SPAWN_PER_FRAME = 60; // cap, so raising the fader fills the room over a second rather than in one frame

export class Dust {
  readonly layer: ParticleLayer;

  constructor(shared: SharedUniforms) {
    this.layer = new ParticleLayer({ capacity: 2600, style: 'mote', additive: true, floorFade: 0.05 }, shared);
  }

  update(f: Frame, level: number): void {
    const L = this.layer;
    // Dust is always in the room; the control sets how much of it there is. Motes are replaced as they fade.
    const target = f.emit ? Math.floor(level * L.limit) : 0;
    for (let n = 0; n < DUST_SPAWN_PER_FRAME && L.count < target; n++) {
      const i = L.spawn(rand(-BOUNDS.x, BOUNDS.x), rand(0.2, BOUNDS.y), rand(-BOUNDS.z, BOUNDS.z), 0, 0, 0, DUST_LIFE * rand(0.6, 1.4), rand(0.025, 0.06));
      if (i < 0) break;
      const c = i * 4;
      L.col[c] = 1; L.col[c + 1] = 0.96; L.col[c + 2] = 0.9;
      L.col[c + 3] = 0;
      L.misc[c] = Math.random();
      L.misc[c + 3] = 0;
    }
    for (let i = L.count - 1; i >= 0; i--) {
      const age = (L.age[i] += f.dt * f.ageRate);
      const t = age / L.life[i];
      if (t >= 1) { L.kill(i); continue; }
      // Almost weightless: it goes wherever the air goes and sinks very slowly.
      L.step(i, f, 2.5, -0.02, 0.6, 0.45, 0.05);
      L.col[i * 4 + 3] = 0.9 * Math.sin(Math.PI * t);
    }
    L.commit();
  }
}

/* ---------- confetti ---------- */

const PAPER: [number, number, number][] = [
  [1, 0.25, 0.4], [1, 0.8, 0.2], [0.3, 0.9, 1], [0.75, 0.5, 1], [0.6, 1, 0.35], [1, 1, 1],
];
const CONFETTI_PER_SECOND = 140;
const BURST_PIECES = 320;        // per cannon
const LANDED_SECONDS = 7;        // how long paper lies on the floor before it is gone
const FADE_SECONDS = 2.5;
/** Cannons at the downstage corners, firing up and out over the dance floor. */
const CANNONS = [-1, 1].map((side) => ({ x: side * (HALF - 0.6), y: STAGE.height + 0.3, z: STAGE.front - 0.3, side }));

export class Confetti {
  readonly layer: ParticleLayer;
  private carry = 0;

  constructor(shared: SharedUniforms) {
    this.layer = new ParticleLayer({ capacity: 1800, style: 'confetti', additive: false, floorFade: 0.004, ambient: 0.12 }, shared);
  }

  private dress(i: number): void {
    const L = this.layer, c = i * 4;
    const paper = PAPER[(Math.random() * PAPER.length) | 0];
    L.col[c] = paper[0]; L.col[c + 1] = paper[1]; L.col[c + 2] = paper[2];
    L.col[c + 3] = 1;
    L.misc[c] = Math.random();
    L.misc[c + 1] = rand(0, 6.283);   // tumble angle
    L.misc[c + 2] = 0;                // 1 once landed
    L.misc[c + 3] = rand(0, 6.283);   // heading
  }

  /** Fire both cannons. `rate` is the quality multiplier on the number of pieces. */
  burst(rate: number, reduced: boolean): void {
    const pieces = Math.round(BURST_PIECES * rate);
    // Reduced motion: a gentle toss instead of a cannon shot.
    const power = reduced ? 0.45 : 1;
    for (const cannon of CANNONS) {
      for (let n = 0; n < pieces; n++) {
        const i = this.layer.spawn(cannon.x, cannon.y, cannon.z, (-cannon.side * rand(0.5, 5.5)) * power, rand(8, 19) * power, rand(0.5, 8) * power, 40, rand(0.07, 0.11));
        if (i < 0) return;
        this.dress(i);
      }
    }
  }

  update(f: Frame, level: number): void {
    const L = this.layer;
    if (f.emit && level > 0) {
      this.carry += level * CONFETTI_PER_SECOND * f.rate * f.dt;
      while (this.carry >= 1) {
        this.carry -= 1;
        // Continuous confetti falls from drop boxes at truss height, over the front of the stage and the dance floor.
        const i = L.spawn(rand(-8, 8), TRUSS.front.y + rand(0, 0.8), rand(STAGE.front - 2, 5), rand(-0.4, 0.4), rand(-0.5, 0), rand(-0.4, 0.4), 40, rand(0.07, 0.11));
        if (i < 0) { this.carry = 0; break; }
        this.dress(i);
      }
    } else {
      this.carry = 0;
    }

    for (let i = L.count - 1; i >= 0; i--) {
      const age = (L.age[i] += f.dt);
      const left = L.life[i] - age;
      if (left <= 0) { L.kill(i); continue; }
      const p = i * 4;
      L.col[p + 3] = Math.min(1, left / FADE_SECONDS);
      if (L.misc[p + 2] > 0) continue;   // lying on the floor
      const seed = L.misc[p];
      // Paper has a lot of drag for its weight (it falls at about 1.5 m/s) and slips sideways as it flutters.
      L.vel[i * 3] += Math.sin(age * (3 + seed * 4) + seed * 40) * 1.6 * f.dt;
      L.vel[i * 3 + 2] += Math.cos(age * (2.5 + seed * 4) + seed * 23) * 1.6 * f.dt;
      L.step(i, f, 1.9, -2.9, 1, 1.3, 0.012);
      L.misc[p + 1] += (5 + seed * 7) * f.dt;
      if (L.pos[p + 1] <= groundAt(L.pos[p], L.pos[p + 2]) + 0.0125) {
        L.misc[p + 2] = 1;
        // Dissipation clears the floor sooner.
        L.life[i] = age + LANDED_SECONDS / f.ageRate;
      }
    }
    L.commit();
  }
}

/* ---------- bubbles ---------- */

const BUBBLES_PER_SECOND = 36;
const POP_SECONDS = 0.14;
/** Bubble machines on the deck at the downstage corners, blowing out over the dance floor. */
const BLOWERS = [-1, 1].map((side) => ({ x: side * (HALF - 0.5), y: STAGE.height + 0.6, z: STAGE.front - 0.2, side }));

export class Bubbles {
  readonly layer: ParticleLayer;
  private carry = 0;

  constructor(shared: SharedUniforms) {
    this.layer = new ParticleLayer({ capacity: 600, style: 'bubble', additive: true, floorFade: 0.02 }, shared);
  }

  update(f: Frame, level: number): void {
    const L = this.layer;
    if (f.emit && level > 0) {
      this.carry += level * BUBBLES_PER_SECOND * f.rate * f.dt;
      while (this.carry >= 1) {
        this.carry -= 1;
        const blower = BLOWERS[L.count & 1];
        const i = L.spawn(blower.x + rand(-0.2, 0.2), blower.y + rand(-0.1, 0.1), blower.z, -blower.side * rand(0, 1.6), rand(0.2, 1.1), rand(1.2, 3.4), rand(6, 13), rand(0.09, 0.22));
        if (i < 0) { this.carry = 0; break; }
        const c = i * 4;
        L.col[c] = L.col[c + 1] = L.col[c + 2] = 1;
        L.col[c + 3] = 0;
        L.misc[c] = Math.random();
        L.misc[c + 1] = 0;   // pop progress
        L.misc[c + 3] = 0;
      }
    } else {
      this.carry = 0;
    }

    for (let i = L.count - 1; i >= 0; i--) {
      const age = (L.age[i] += f.dt * f.ageRate);
      const left = L.life[i] - age;
      if (left <= 0) { L.kill(i); continue; }
      const p = i * 4, v = i * 3;
      const seed = L.misc[p];
      if (left < POP_SECONDS) {
        // Popping: the film snaps outward and breaks up.
        const pop = 1 - left / POP_SECONDS;
        L.misc[p + 1] = pop;
        L.pos[p + 3] *= 1 + 0.45 * f.dt / POP_SECONDS;
        L.col[p + 3] = 1 - pop;
        continue;
      }
      // A bubble is nearly neutral: it rides the air, bobs, and lifts a little on the room's warmth.
      L.vel[v] += Math.sin(age * (1.3 + seed * 1.5) + seed * 30) * 0.5 * f.dt;
      L.vel[v + 1] += Math.cos(age * (1.7 + seed * 1.2) + seed * 17) * 0.35 * f.dt;
      L.step(i, f, 0.9, 0.16, 1, 0.9, 0.05);
      L.col[p + 3] = Math.min(1, age * 4);
      // Touching the floor or the ceiling bursts it.
      const y = L.pos[p + 1];
      if (y >= BOUNDS.y - 0.01 || (y <= groundAt(L.pos[p], L.pos[p + 2]) + 0.06 && L.vel[v + 1] <= 0)) L.life[i] = age + POP_SECONDS;
    }
    L.commit();
  }
}
