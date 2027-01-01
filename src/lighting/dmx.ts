/* A DMX-style view of the rig: what a desk would be sending if these were real fixtures.
   Display only. Nothing here talks to hardware. */
import type { DmxFixtureView } from '../core/contracts';
import type { GroupState } from '../core/state';
import { PAN_RANGE, TILT_RANGE } from './spec';
import type { Unit } from './unit';

export function buildPatch(units: Unit[]): DmxFixtureView[] {
  return units.map(({ fx, spec }) => ({
    id: fx.id, label: fx.label, universe: fx.universe, address: fx.address, channels: fx.channels,
    names: Array.from({ length: fx.channels }, (_, i) => spec.channels[i] ?? `Channel ${i + 1}`),
  }));
}

const byte = (v: number): number => (v <= 0 ? 0 : v >= 1 ? 255 : Math.round(v * 255));
/** Linear light back to the 0..1 value a colour picker shows. */
const encode = (v: number): number => (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(Math.min(v, 1), 1 / 2.4) - 0.055);

/** Write one fixture's current values. (r, g, b) is the linear colour it is emitting, without the white emitter. */
export function writeDmx(universe: Uint8Array, u: Unit, gs: GroupState | null, r: number, g: number, b: number): void {
  const names = u.spec.channels;
  const base = u.fx.address - 1;
  const hasWhite = names.includes('White');
  // Fixtures without a white emitter mix their white from RGB.
  const fold = hasWhite ? 0 : u.white;
  const pan = Math.min(65535, Math.max(0, Math.round((u.pan / PAN_RANGE + 0.5) * 65535)));
  const tilt = Math.min(65535, Math.max(0, Math.round((u.tilt / TILT_RANGE + 0.5) * 65535)));

  for (let ch = 0; ch < u.fx.channels && ch < names.length; ch++) {
    let value = 0;
    switch (names[ch]) {
      case 'Dimmer': case 'Cell 1': case 'Cell 2': value = byte(u.out); break;
      case 'Pan': value = pan >> 8; break;
      case 'Pan fine': value = pan & 255; break;
      case 'Tilt': value = tilt >> 8; break;
      case 'Tilt fine': value = tilt & 255; break;
      case 'Red': value = byte(encode(r + fold * u.wr)); break;
      case 'Green': value = byte(encode(g + fold * u.wg)); break;
      case 'Blue': value = byte(encode(b + fold * u.wb)); break;
      case 'White': value = byte(u.white); break;
      case 'CCT': value = gs ? byte(gs.cct) : 0; break;
      case 'Zoom': value = byte(u.zoom); break;
      case 'Focus': value = byte(u.focus); break;
      case 'Iris': value = byte(u.iris); break;
      case 'Gobo': value = gs ? Math.round(gs.gobo) * 40 : 0; break;      // six slots spread over the channel
      case 'Gobo rot': value = gs ? byte(gs.goboRot) : 128; break;
      case 'Prism': value = gs && gs.prism ? 255 : 0; break;
      case 'Speed': value = gs ? byte(gs.patternSpeed) : 0; break;
    }
    universe[base + ch] = value;
  }
}
