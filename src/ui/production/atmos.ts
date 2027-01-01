/* ATMOSPHERE: everything in state.atmos plus the momentary effects. */
import type { AppContext } from '../../core/contracts';
import { lerp } from '../../core/util';
import { bay, encoder, fader, h, key, lcd, well } from '../kit';
import { degrees, seconds, type Page, type View } from './common';

export function atmosPage(ctx: AppContext, view: View): Page {
  const store = view.store;
  const level = (path: string, label: string) => fader(store, `atmos.${path}`, { label, color: 'var(--fx)' });
  const air = (path: string, label: string, title: string, format?: (v: number) => string) =>
    encoder(store, `atmos.${path}`, { label, title, format, color: 'var(--fx)' });

  // The count is formatted only when it changes, so the readout costs nothing on a quiet frame.
  let counted = -1, countText = '';
  const particleCount = (): string => {
    const n = ctx.atmos?.particleCount ?? 0;
    if (n !== counted) { counted = n; countText = String(n).padStart(6, '0'); }
    return countText;
  };

  const el = h('div', {},
    bay('Levels', 'CONTINUOUS',
      well('faders', level('haze', 'Haze'), level('smoke', 'Smoke'), level('lowFog', 'Low fog'), level('dust', 'Dust'), level('confetti', 'Confetti'), level('bubbles', 'Bubbles'))),
    bay('Air', 'MOVEMENT',
      h('div', { class: 'encs' },
        air('dissipation', 'Dissipate', 'How quickly the air clears'),
        air('drift', 'Drift dir', 'Direction the air moves in', degrees),
        air('airflow', 'Airflow', 'How strongly the air moves'),
        air('turbulence', 'Turbulence', 'How much the air swirls'),
        air('particleSize', 'Particle', 'Particle size'),
        air('burst', 'Burst', 'Length of a fog, CO2 or confetti burst', (v) => seconds(lerp(0.5, 6, v))))),
    bay('Effects', 'MOMENTARY',
      h('div', { class: 'pr-fxkeys' },
        key({ label: 'Fog', color: 'var(--fx)', title: 'Hold for fog', momentary: (down) => ctx.atmos?.fog?.(down) }),
        key({ label: 'CO2', color: 'var(--data)', title: 'Fire one CO2 jet', onPress: () => ctx.atmos?.co2?.() }),
        key({ label: 'Confetti burst', color: 'var(--cue)', class: 'wide', onPress: () => ctx.atmos?.confettiBurst?.() })),
      h('div', { class: 'field' }, h('span', { class: 'lbl', text: 'Particles in the air' }),
        lcd(particleCount, 'pr-count'))));
  return { el };
}
