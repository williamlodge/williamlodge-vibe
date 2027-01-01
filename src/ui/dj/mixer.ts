/* The mixer between the decks: two channel strips, the master section, the crossfader
   and the strip that shows what the lights are hearing. Everything here is a setting,
   so it is built from kit controls bound to the store. */
import type { AppContext, AudioAPI } from '../../core/contracts';
import { h, encoder, fader, toggle, slider, meter } from '../kit';
import { rangeCtl } from './controls';

/** How long the CLIP lamp stays on after the engine reports a clip. */
const CLIP_HOLD_MS = 1000;
/** How long the BEAT lamp stays on after a beat. */
const BEAT_HOLD_MS = 110;

export interface MixerUi {
  el: HTMLElement;
  /** Move the crossfader by this much (negative = towards deck A). */
  nudgeCrossfader(by: number): void;
  update(now: number): void;
}

export function mixerUi(ctx: AppContext): MixerUi {
  const { store } = ctx;
  const audio = (): AudioAPI | undefined => ctx.audio;

  /** Kit controls take their visible legend as the accessible name; give each a full one. */
  const named = <T extends HTMLElement>(control: T, label: string): T => {
    (control.matches('button') ? control : control.querySelector('[role=slider]'))?.setAttribute('aria-label', label);
    return control;
  };
  const pressable = (btn: HTMLButtonElement, path: string, label: string): HTMLButtonElement => {
    // The kit writes aria-pressed only when the state changes, so give it the starting value.
    btn.setAttribute('aria-pressed', String(!!store.get<boolean>(path)));
    return named(btn, label);
  };

  function channel(index: 0 | 1): HTMLElement {
    const name = index === 0 ? 'A' : 'B', path = `mixer.channels.${index}`;
    const knob = (field: string, label: string, title: string, color?: string) =>
      named(encoder(store, `${path}.${field}`, { label, reset: 0.5, title: `${title} Double-click to centre.`, color }), `Channel ${name} ${label.toLowerCase()}`);
    return h('div', { class: 'dj-ch', 'data-ch': name.toLowerCase(), role: 'group', 'aria-label': `Channel ${name}` },
      h('div', { class: 'dj-encs' },
        knob('gain', 'Gain', 'Input level.'),
        knob('hi', 'Hi', 'Treble.'),
        knob('mid', 'Mid', 'Midrange.'),
        knob('lo', 'Low', 'Bass.'),
        knob('filter', 'Filter', 'Left cuts highs, right cuts lows.', 'var(--fx)'),
        pressable(toggle(store, `${path}.mute`, { label: 'Mute', color: 'var(--stop)', class: 'dj-cellkey' }), `${path}.mute`, `Mute channel ${name}`),
      ),
      named(fader(store, `${path}.volume`, { label: `Ch ${name}`, title: `Channel ${name} volume` }), `Channel ${name} volume`),
      h('div', { class: 'dj-meters' }, meter(() => { const m = audio()?.meters; return m ? (index === 0 ? m.a : m.b) : 0; })),
    );
  }

  const clip = h('div', { class: 'dj-lamp dj-clip', role: 'status', 'aria-label': 'Master level is not clipping', text: 'Clip' });
  const send = (field: string, label: string) =>
    named(encoder(store, `mixer.fx.${field}`, { label, color: 'var(--fx)', reset: 0, title: `${label} send. Double-click for none.` }), `${label} send`);
  const centre = h('div', { class: 'dj-centre', role: 'group', 'aria-label': 'Master' },
    h('div', { class: 'dj-encs' },
      send('echo', 'Echo'), send('reverb', 'Reverb'), send('delay', 'Delay'),
      pressable(toggle(store, 'mixer.limiter', { label: 'Limit', class: 'dj-cellkey', title: 'Limiter: holds the master below clipping' }), 'mixer.limiter', 'Limiter'),
      clip,
    ),
    named(fader(store, 'mixer.master', { label: 'Master', color: 'var(--ink)', title: 'Master volume' }), 'Master volume'),
    h('div', { class: 'dj-meters dj-stereo' }, meter(() => audio()?.meters.left ?? 0), meter(() => audio()?.meters.right ?? 0)),
  );

  const cross = rangeCtl({
    label: 'Crossfader', axis: 'x', min: 0, max: 1, step: 0.02, detent: 0.5, snap: 0.025, class: 'dj-crossfader',
    text: (v) => (v === 0.5 ? 'Centre' : v < 0.5 ? `${Math.round((1 - v * 2) * 100)} percent towards A` : `${Math.round((v * 2 - 1) * 100)} percent towards B`),
    get: () => store.state.mixer.crossfader,
    set: (v) => store.set('mixer.crossfader', v),
  });
  cross.el.title = 'Crossfader. Double-click to centre. Alt with left or right arrow from anywhere.';

  const beat = h('div', { class: 'dj-lamp dj-beat', 'aria-hidden': 'true', text: 'Beat' });
  const band = (label: string, read: () => number) => h('div', { class: 'dj-band' }, meter(read, 8), h('span', { class: 'lbl', text: label }));
  const hears = h('div', { class: 'dj-hears', role: 'img', 'aria-label': 'What the lights hear: bass, mid, high and beat' },
    band('Bass', () => audio()?.frame.bass ?? 0), band('Mid', () => audio()?.frame.mid ?? 0), band('High', () => audio()?.frame.high ?? 0), beat);
  const react = h('div', { class: 'dj-react', role: 'group', 'aria-label': 'Lighting sync' },
    pressable(toggle(store, 'react.enabled', { label: 'React', title: 'Lights follow the music' }), 'react.enabled', 'Lights react to the music'),
    named(slider(store, 'react.sensitivity', { label: 'Sens', title: 'How strongly the lights respond' }), 'Lighting sensitivity'),
    hears,
  );

  const el = h('section', { class: 'bay dj-mixer', 'aria-label': 'Mixer' },
    channel(0), centre, channel(1),
    h('div', { class: 'dj-xf' }, h('span', { class: 'lbl', text: 'A' }), cross.el, h('span', { class: 'lbl', text: 'B' })),
    react,
  );

  let clipUntil = 0, beatUntil = 0, clipOn = false, beatOn = false, reactOn = true;
  return {
    el,
    nudgeCrossfader(by) { store.set('mixer.crossfader', Math.min(1, Math.max(0, Math.round((store.state.mixer.crossfader + by) * 100) / 100))); },
    update(now) {
      const state = store.state;
      cross.show(state.mixer.crossfader);
      const engine = audio();
      if (!engine) return;
      if (engine.meters.clip) clipUntil = now + CLIP_HOLD_MS;
      if (now < clipUntil !== clipOn) {
        clipOn = !clipOn;
        clip.classList.toggle('on', clipOn);
        clip.setAttribute('aria-label', clipOn ? 'Master level is clipping' : 'Master level is not clipping');
      }
      // With reduced motion the lamp shows that a beat is being followed instead of flashing on each one.
      if (state.quality.reducedMotion) beatUntil = engine.frame.playing && engine.frame.bpm > 0 ? now + 1 : 0;
      else if (engine.frame.beat) beatUntil = now + BEAT_HOLD_MS;
      if (now < beatUntil !== beatOn) { beatOn = !beatOn; beat.classList.toggle('on', beatOn); }
      if (state.react.enabled !== reactOn) { reactOn = state.react.enabled; hears.classList.toggle('off', !reactOn); }
    },
  };
}
