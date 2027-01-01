/* Theatrical atmosphere: hazer, smoke machine, low fog, CO2 jets, dust, confetti and bubbles.
   Reads `state.atmos` every frame, draws the air, and publishes how thick it is as `ctx.env`
   so the lighting module can make beams visible. */
import type { AppContext, AtmosAPI } from '../core/contracts';
import { outputLevel } from '../core/state';
import * as THREE from 'three';
import { hexToRgb, lerp } from '../core/util';
import { REDUCED_TIME_SCALE, makeNoiseTexture, makeSharedUniforms, newFrame, unit } from './air';
import { Bubbles, Confetti, Dust } from './motes';
import { Sheets } from './sheets';
import { Co2, LowFog, Smoke } from './smoke';

const MAX_WIND = 1.4;          // m/s at full AIRFLOW
const MAX_TURBULENCE = 0.55;   // m/s at full TURBULENCE
const HAZE_FILL_SECONDS = 10;  // a hazer takes a while to fill a room this size
const LOW_FOG_FILL_SECONDS = 4;
const SMOKE_TO_HAZE_SECONDS = 3;
/** How much of the wash colour the air takes on; the rest is white. */
const LIGHT_TINT = 0.35;
const QUALITY_SCALE = { low: 0.35, medium: 0.6, high: 1 };

/** Move `value` towards `target` with the given time constant (seconds to cover about two thirds of the gap). */
const approach = (value: number, target: number, seconds: number, dt: number): number =>
  value + (target - value) * (1 - Math.exp(-dt / seconds));

export function createAtmos(ctx: AppContext): AtmosAPI {
  const noise = makeNoiseTexture();
  const shared = makeSharedUniforms(noise);
  const frame = newFrame();

  const sheets = new Sheets(shared);
  const smoke = new Smoke(shared);
  const lowFog = new LowFog(shared);
  const co2 = new Co2(shared);
  const dust = new Dust(shared);
  const confetti = new Confetti(shared);
  const bubbles = new Bubbles(shared);
  const layers = [smoke.layer, lowFog.layer, co2.layer, dust.layer, confetti.layer, bubbles.layer];
  ctx.stage.scene.add(sheets.haze, sheets.low, ...layers.map((l) => l.mesh));

  // The room opens already hazed to the starting look, as a venue is before doors;
  // after that the air only changes at the speed a real hazer can change it.
  let hazeInAir = unit(ctx.store.state.atmos.haze);
  let smokeInAir = 0;     // haze left behind by smoke that has spread out
  let lowFogInAir = 0;
  let fogHeld = false;
  let clock = 0;
  // The wash colour in linear light, re-read only when the colour string changes.
  const washColor = new THREE.Color(1, 1, 1);
  let washHex = '';
  ctx.env.haze = hazeInAir;

  /** Share of the full particle budget to spend, from the renderer's quality level and the low-power switch. */
  const qualityScale = (): number => QUALITY_SCALE[ctx.stage.stats.quality] * (ctx.store.state.quality.lowPower ? 0.5 : 1);

  return {
    fog(on: boolean): void { fogHeld = on; },

    co2(): void {
      const s = ctx.store.state;
      if (s.master.fxOff) return;
      const sparse = s.quality.lowPower || ctx.stage.stats.quality === 'low';
      co2.fire(lerp(0.5, 6, unit(s.atmos.burst)), sparse ? 2 : 4, s.quality.reducedMotion);
    },

    confettiBurst(): void {
      const s = ctx.store.state;
      if (!s.master.fxOff) confetti.burst(qualityScale(), s.quality.reducedMotion);
    },

    get particleCount(): number {
      let total = 0;
      for (const layer of layers) total += layer.count;
      return total;
    },

    update(dt: number): void {
      const s = ctx.store.state;
      const a = s.atmos;
      const dissipation = unit(a.dissipation);
      const reduced = s.quality.reducedMotion;
      const scale = qualityScale();

      frame.realDt = dt;
      frame.dt = reduced ? dt * REDUCED_TIME_SCALE : dt;
      frame.time = clock += frame.dt;
      const heading = unit(a.drift) * Math.PI * 2;
      const wind = unit(a.airflow) * MAX_WIND;
      frame.windX = Math.cos(heading) * wind;
      frame.windZ = Math.sin(heading) * wind;
      frame.turbulence = unit(a.turbulence) * MAX_TURBULENCE;
      frame.ageRate = lerp(0.6, 1.8, dissipation);
      frame.emit = !s.master.fxOff;
      frame.rate = scale;
      frame.reduced = reduced;

      const sizeScale = 0.5 + unit(a.particleSize);
      for (let k = 0; k < layers.length; k++) {
        layers[k].limit = Math.floor(layers[k].capacity * scale);
        layers[k].sizeScale = sizeScale;
      }

      smoke.update(frame, fogHeld ? 1 : unit(a.smoke));
      lowFog.update(frame, unit(a.lowFog));
      co2.update(frame);
      dust.update(frame, unit(a.dust));
      confetti.update(frame, unit(a.confetti));
      bubbles.update(frame, unit(a.bubbles));

      // The air itself. With effects off the machines stop and what is in the room clears on its own.
      const clearSeconds = lerp(50, 6, dissipation);
      const hazeTarget = frame.emit ? unit(a.haze) : 0;
      hazeInAir = approach(hazeInAir, hazeTarget, hazeTarget > hazeInAir ? HAZE_FILL_SECONDS : clearSeconds, dt);
      const smokeTarget = Math.min(1, smoke.spread);
      smokeInAir = approach(smokeInAir, smokeTarget, smokeTarget > smokeInAir ? SMOKE_TO_HAZE_SECONDS : clearSeconds, dt);
      const lowTarget = frame.emit ? unit(a.lowFog) : 0;
      lowFogInAir = approach(lowFogInAir, lowTarget, lowTarget > lowFogInAir ? LOW_FOG_FILL_SECONDS : clearSeconds * 0.5, dt);
      ctx.env.haze = Math.min(1, hazeInAir + smokeInAir);
      ctx.env.lowFog = lowFogInAir;

      // What the air can catch: the wash colour, mostly whitened, at the master level.
      if (s.groups.washes.color !== washHex) {
        washHex = s.groups.washes.color;
        const [r, g, b] = hexToRgb(washHex);
        washColor.setRGB(r, g, b, THREE.SRGBColorSpace);
      }
      const level = outputLevel(s);
      shared.uLight.value.setRGB(lerp(1, washColor.r, LIGHT_TINT) * level, lerp(1, washColor.g, LIGHT_TINT) * level, lerp(1, washColor.b, LIGHT_TINT) * level);
      shared.uTime.value = clock;
      sheets.update(frame, ctx.env.haze, lowFogInAir);
    },

    dispose(): void {
      sheets.dispose();
      for (const layer of layers) layer.dispose();
      noise.dispose();
    },
  };
}
