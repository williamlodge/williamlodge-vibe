/* SETTINGS: quality and comfort. These stay with the visitor and are not stored in cues. */
import type { AppContext } from '../../core/contracts';
import { bay, choice, h, toggle } from '../kit';
import { options, type Page, type View } from './common';

export function settingsPage(_ctx: AppContext, view: View): Page {
  const store = view.store;
  const row = (path: string, label: string, help: string, color?: string) =>
    h('div', { class: 'pr-setting' }, toggle(store, path, { label, color, title: help }), h('p', { class: 'pr-note', text: help }));
  const el = h('div', {},
    bay('Quality', 'RENDERING',
      h('div', { class: 'pr-col' },
        h('div', { class: 'field' }, h('span', { class: 'lbl', text: 'Level' }),
          choice(store, 'quality.level', options(['auto', 'low', 'medium', 'high']), { label: 'Quality level', color: 'var(--data)' })),
        h('p', { class: 'pr-note', text: 'AUTO lowers the detail when the picture stops being smooth.' }),
        row('quality.lowPower', 'Low power', 'Fewer particles and a lower resolution, to save battery.'))),
    bay('Comfort', 'MOTION AND FLASHING',
      h('div', { class: 'pr-col' },
        row('quality.reducedMotion', 'Reduced motion', 'No fast movement and no flashing.', 'var(--cue)'),
        row('quality.flashLimit', 'Flash limiter', 'Limits any light to three flashes a second. On by default.', 'var(--cue)'))),
    bay('Desk', 'INTERFACE',
      h('div', { class: 'pr-col' },
        row('ui.tips', 'Tips', 'Show a one-line hint for the control you point at.'),
        row('ui.diagnostics', 'Diagnostics', 'Show frame rate and renderer figures.', 'var(--data)'))));
  return { el };
}
