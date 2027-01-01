/* REACT: how the music drives the rig, with live input meters, plus the automatic director. */
import type { AppContext } from '../../core/contracts';
import { REACT_TARGETS } from '../../core/state';
import { bay, choice, encoder, h, select, toggle, well } from '../kit';
import { levelBar, options, throttle, type Page, type View } from './common';

const BANDS = ['bass', 'mid', 'high', 'level'] as const;
const LAMP_MS = 110; // how long the beat lamp stays lit after a beat

export function reactPage(ctx: AppContext, view: View): Page {
  const store = view.store;
  const enc = (path: string, label: string, title: string) => encoder(store, `react.${path}`, { label, title });

  const bars = BANDS.map((band) => levelBar(band));
  const lamp = h('i', { class: 'pr-lamp' });
  const bpm = h('span', { class: 'val', text: '--- BPM' });
  let lampUntil = 0, lampOn = false, lastBpm = -1;

  const el = h('div', {},
    bay('Analysis', 'AUDIO IN',
      h('div', { class: 'pr-col' },
        h('div', { class: 'pr-pair' },
          toggle(store, 'react.enabled', { label: 'React on', title: 'Let the music drive the lights' }),
          h('div', { class: 'field' }, h('span', { class: 'lbl', text: 'Act on beat' }),
            choice(store, 'react.beatDivision', [1, 2, 4, 8].map((value) => ({ value, label: value === 1 ? 'Every' : value === 2 ? '2nd' : `${value}th`, title: value === 1 ? 'Act on every beat' : `Act on every ${value === 2 ? '2nd' : `${value}th`} beat` })), { label: 'Beat division', color: 'var(--data)', class: 'pr-even' }))),
        h('div', { class: 'encs' },
          enc('sensitivity', 'Sens', 'How strongly the lights respond'),
          enc('smoothing', 'Smooth', 'Evens out fast changes'),
          enc('attack', 'Attack', 'How fast a response rises'),
          enc('release', 'Release', 'How slowly a response falls away'),
          enc('crossover', 'Crossover', 'Moves the split between bass, mid and high')))),
    bay('Mapping', 'BAND TO TARGET',
      h('div', { class: 'pr-map' },
        ...(['bass', 'mid', 'high', 'level', 'beat'] as const).map((band) => select(store, `react.map.${band}`, options(REACT_TARGETS), band)))),
    bay('Input', 'LIVE',
      well('pr-levels', ...bars.map((b) => b.el),
        h('div', { class: 'pr-levelrow' }, h('span', { class: 'lbl', text: 'Beat' }), h('span', { class: 'pr-beat' }, lamp, bpm)))),
    bay('Director', 'AUTOMATIC',
      h('div', { class: 'pr-col' },
        toggle(store, 'director.on', { label: 'Director on', color: 'var(--cue)', title: 'Let the director run the lights to the music' }),
        h('div', { class: 'field' }, h('span', { class: 'lbl', text: 'Level' }),
          choice(store, 'director.level', options(['relaxed', 'balanced', 'energetic', 'festival']), { label: 'Director level', color: 'var(--cue)' })),
        h('p', { class: 'pr-note', text: 'The director changes looks on its own. Your cues and presets still work.' }))));

  const meters = throttle(8, () => {
    const frame = ctx.audio?.frame;
    for (let i = 0; i < BANDS.length; i++) bars[i].set(frame ? frame[BANDS[i]] : 0);
    const now = frame ? Math.round(frame.bpm) : 0;
    if (now !== lastBpm) { lastBpm = now; bpm.textContent = now > 0 ? `${now} BPM` : '--- BPM'; }
  });

  return {
    el,
    update(now) {
      // A beat lasts one frame, so the lamp is checked every frame; the bars are not.
      if (ctx.audio?.frame?.beat) lampUntil = now + LAMP_MS;
      const on = now < lampUntil;
      if (on !== lampOn) { lampOn = on; lamp.classList.toggle('on', on); }
      meters(now);
    },
  };
}
