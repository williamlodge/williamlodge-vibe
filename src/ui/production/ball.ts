/* MIRROR BALL: everything in state.ball. */
import type { AppContext } from '../../core/contracts';
import { BALL } from '../../core/layout';
import { lerp } from '../../core/util';
import { bay, choice, colorPick, encoder, h, toggle } from '../kit';
import type { Page, View } from './common';

const metres = (lo: number, hi: number) => (v: number): string => `${lerp(lo, hi, v).toFixed(1)}m`;

export function ballPage(_ctx: AppContext, view: View): Page {
  const store = view.store;
  const el = h('div', {},
    bay('Rotation', 'MOTOR',
      h('div', { class: 'pr-cluster' },
        encoder(store, 'ball.speed', { label: 'Speed', color: 'var(--go)', format: (v) => `${(v * 12).toFixed(1)}rpm`, title: 'Turning speed, up to 12 turns a minute' }),
        h('div', { class: 'pr-col' },
          h('div', { class: 'field' }, h('span', { class: 'lbl', text: 'Direction' }),
            choice(store, 'ball.direction', [{ value: 1, label: 'Clockwise' }, { value: -1, label: 'Counter' }], { label: 'Direction' })),
          toggle(store, 'ball.paused', { label: 'Pause', color: 'var(--cue)', title: 'Stop the motor without losing the speed setting' })))),
    bay('Ball', 'RIGGING',
      h('div', { class: 'encs' },
        encoder(store, 'ball.size', { label: 'Size', format: metres(BALL.minDiameter, BALL.maxDiameter), title: 'Diameter' }),
        encoder(store, 'ball.height', { label: 'Height', format: metres(BALL.minY, BALL.maxY), title: 'Height above the floor' }),
        encoder(store, 'ball.facet', { label: 'Facet size', title: 'Mirror size: small mirrors throw more, finer dots' }))),
    bay('Reflections', 'THROWN LIGHT',
      h('div', { class: 'encs' },
        encoder(store, 'ball.reflectivity', { label: 'Reflect', color: 'var(--fx)', title: 'How bright the reflections are' }),
        encoder(store, 'ball.density', { label: 'Density', color: 'var(--fx)', title: 'How many reflections reach the room' }),
        encoder(store, 'ball.softness', { label: 'Softness', color: 'var(--fx)', title: 'Crisp dots to soft blobs' }),
        encoder(store, 'ball.sparkle', { label: 'Sparkle', color: 'var(--fx)' })),
      colorPick(store, 'ball.color', 'Reflected colour'),
      h('p', { class: 'pr-note', text: 'White takes the colour of each pinspot.' })));
  return { el };
}
