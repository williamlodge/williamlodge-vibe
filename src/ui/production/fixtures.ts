/* FIXTURES: the programmer. One set of controls follows the selected group through the
   '@group' alias; a second follows the selected fixture's override through '@fx'. */
import type { AppContext } from '../../core/contracts';
import { FIXTURES } from '../../core/layout';
import { GROUP_IDS, GROUP_LABELS, PATTERN_IDS, type GroupId } from '../../core/state';
import { hexToRgb, rgbToHex } from '../../core/util';
import { bay, choice, colorPick, encoder, fader, h, key, select, slider, toggle, well } from '../kit';
import { options, seconds, type Page, type View } from './common';

// Slot order matches the lighting engine's gobo wheel.
const GOBOS = ['Open', 'Dots', 'Bars', 'Star', 'Break', 'Ring'];
const OVERRIDE_KEYS = ['intensity', 'color', 'pan', 'tilt'] as const;
const RGB = ['r', 'g', 'b'] as const;
const NONE: readonly string[] = [];
const kelvin = (v: number): string => `${Math.round((2700 + v * 3800) / 100) * 100}K`;
/** Gobo rotation reads as a signed speed: 0.5 is stopped. */
const spin = (v: number): string => { const n = Math.round((v - 0.5) * 200); return n === 0 ? 'STOP' : `${n > 0 ? '+' : ''}${n}`; };

export function fixturesPage(ctx: AppContext, view: View): Page {
  const store = view.store;
  let group: GroupId = GROUP_IDS[0];
  let fixtureId = '';

  view.alias('@group', () => `groups.${group}`);

  // The group colour as three 0..1 channels, for the R, G and B sliders.
  view.virtual('@rgb', {
    get: (sub) => hexToRgb(view.state.groups[group].color)[RGB.indexOf(sub as 'r')],
    set: (sub, value) => {
      const rgb = hexToRgb(view.state.groups[group].color);
      rgb[RGB.indexOf(sub as 'r')] = Number(value);
      view.real.set(`groups.${group}.color`, rgbToHex(rgb[0], rgb[1], rgb[2]));
    },
    affected: (changed) => (changed === `groups.${group}.color` ? RGB : NONE),
  });

  /* The selected fixture's override. Until a value is overridden the control shows the
     group's value; the first write creates the entry in state.fixtures. */
  const oneKey = [''];
  view.virtual('@fx', {
    get: (sub) => {
      const own = (view.state.fixtures[fixtureId] as Record<string, unknown> | undefined)?.[sub];
      return own ?? (view.state.groups[group] as unknown as Record<string, unknown>)[sub];
    },
    set: (sub, value) => {
      if (!fixtureId) return;
      if (!view.state.fixtures[fixtureId]) view.real.set(`fixtures.${fixtureId}`, {});
      view.real.set(`fixtures.${fixtureId}.${sub}`, value);
    },
    affected: (changed) => {
      if (!fixtureId) return NONE;
      const own = `fixtures.${fixtureId}`;
      if (changed === own || changed === 'fixtures') return OVERRIDE_KEYS;
      const prefix = changed.startsWith(`${own}.`) ? own : changed.startsWith(`groups.${group}.`) ? `groups.${group}` : '';
      if (!prefix) return NONE;
      oneKey[0] = changed.slice(prefix.length + 1);
      return oneKey;
    },
  });

  /* ---- group selector ---- */
  const groupKeys = h('div', { class: 'pr-groupkeys', role: 'group', 'aria-label': 'Fixture group' },
    ...GROUP_IDS.map((id) => key({ label: GROUP_LABELS[id], onPress: () => pickGroup(id), active: () => group === id })));
  const groupBay = bay('Group', '', groupKeys, toggle(store, 'ui.pro', { label: 'Pro', color: 'var(--data)', title: 'Show the full programmer', class: 'pr-pro' }));

  /* ---- programmer ---- */
  const enc = (path: string, label: string, format?: (v: number) => string, extra: { max?: number; title?: string } = {}) =>
    encoder(store, `@group.${path}`, { label, format, ...extra });
  const programmer = bay('Programmer', '',
    h('div', { class: 'pr-prog' },
      well('faders pr-int', fader(store, '@group.intensity', { label: 'Intens' })),
      h('div', { class: 'pr-col pr-colour' },
        colorPick(store, '@group.color', 'Colour'),
        h('div', { class: 'pro-only pr-rgb' },
          slider(store, '@rgb.r', { label: 'Red', color: 'var(--stop)' }),
          slider(store, '@rgb.g', { label: 'Green', color: 'var(--go)' }),
          slider(store, '@rgb.b', { label: 'Blue', color: 'var(--data)' })),
        h('div', { class: 'pro-only field' }, h('span', { class: 'lbl', text: 'Gobo' }),
          choice(store, '@group.gobo', GOBOS.map((label, value) => ({ value, label })), { label: 'Gobo', color: 'var(--cue)', class: 'pr-gobo' })),
        h('div', { class: 'pro-only pr-pair' },
          select(store, '@group.pattern', options(PATTERN_IDS), 'Movement'),
          toggle(store, '@group.prism', { label: 'Prism', color: 'var(--fx)' })),
        h('div', { class: 'basic-only field' }, h('span', { class: 'lbl', text: 'Pattern' }), choice(store, '@group.pattern', options(PATTERN_IDS), { label: 'Pattern', color: 'var(--data)' })),
        h('div', { class: 'basic-only' }, slider(store, '@group.patternSpeed', { label: 'Speed' }))),
      h('div', { class: 'pro-only encs pr-encs' },
        enc('white', 'White'), enc('cct', 'CCT', kelvin, { title: 'Colour temperature of the white' }),
        enc('pan', 'Pan'), enc('tilt', 'Tilt'), enc('zoom', 'Zoom'), enc('focus', 'Focus'), enc('iris', 'Iris'),
        enc('goboRot', 'Gobo rot', spin, { title: 'Gobo rotation: centre is stopped' }),
        enc('patternSpeed', 'Speed'), enc('patternSize', 'Size'),
        enc('fade', 'Fade', seconds, { max: 5, title: 'Time to reach a new colour or level' }))));
  const programmerNote = programmer.querySelector('header .n') as HTMLElement;

  /* ---- individual fixtures ---- */
  const list = h('div', { class: 'pr-fxlist', role: 'group', 'aria-label': 'Fixtures in this group' });
  const listButtons = new Map<string, HTMLButtonElement>();
  const hint = h('p', { class: 'pr-note', text: 'Select a fixture to set it apart from its group.' });
  const overrideState = h('span', { class: 'val pr-ovrstate' });
  const override = h('div', { class: 'pr-col pr-override', hidden: true },
    slider(store, '@fx.intensity', { label: 'Intens', color: 'var(--cue)' }),
    slider(store, '@fx.pan', { label: 'Pan', color: 'var(--cue)' }),
    slider(store, '@fx.tilt', { label: 'Tilt', color: 'var(--cue)' }),
    colorPick(store, '@fx.color', 'Override colour', ['#d8ff65', '#78e7ff', '#a88cff', '#ffb23e', '#ff4b43']),
    h('div', { class: 'pr-pair' }, key({ label: 'Clear override', color: 'var(--stop)', onPress: clearOverride }), overrideState));
  const fixtureBay = bay('Fixtures', 'OVERRIDES', well('pr-fxwell', list), hint, override);

  /* ---- pinspots ---- */
  const pinspots = bay('Pinspots', 'ON THE BALL', h('div', { class: 'pr-pins' },
    ...[0, 1, 2, 3].map((i) => h('div', { class: 'pr-pin' },
      toggle(store, `pinspots.${i}.on`, { label: `Pin ${i + 1}`, title: `Pinspot ${i + 1} on or off` }),
      slider(store, `pinspots.${i}.intensity`, { label: 'Intens' }),
      colorPick(store, `pinspots.${i}.color`, `Pinspot ${i + 1} colour`, ['#fffaf0', '#d8ff65', '#78e7ff', '#a88cff'])))));

  const el = h('div', {}, groupBay, programmer, fixtureBay, pinspots);

  function hasOverride(id: string): boolean {
    const entry = view.state.fixtures[id];
    return !!entry && Object.keys(entry).length > 0;
  }

  function paintOverrides(): void {
    for (const [id, button] of listButtons) button.classList.toggle('ovr', hasOverride(id));
    overrideState.textContent = fixtureId && hasOverride(fixtureId) ? 'OVERRIDDEN' : 'FOLLOWS GROUP';
  }

  function pickFixture(id: string): void {
    fixtureId = fixtureId === id ? '' : id; // a second press lets go of the fixture
    for (const [other, button] of listButtons) button.setAttribute('aria-pressed', String(other === fixtureId));
    override.hidden = !fixtureId;
    hint.hidden = !!fixtureId;
    paintOverrides();
    view.refresh();
  }

  function pickGroup(id: GroupId): void {
    group = id;
    fixtureId = '';
    const members = FIXTURES.filter((f) => f.group === id);
    programmerNote.textContent = `${GROUP_LABELS[id].toUpperCase()} / ${members.length} FIXTURE${members.length === 1 ? '' : 'S'}`;
    listButtons.clear();
    list.replaceChildren(...members.map((f) => {
      const button = h('button', { class: 'pr-fx', type: 'button', 'aria-pressed': 'false', onclick: () => pickFixture(f.id) },
        h('span', { text: f.label }), h('span', { class: 'pr-fxaddr', text: String(f.address).padStart(3, '0') }));
      listButtons.set(f.id, button);
      return button;
    }));
    override.hidden = true;
    hint.hidden = false;
    paintOverrides();
    view.refresh();
  }

  function clearOverride(): void {
    if (!fixtureId || !view.state.fixtures[fixtureId]) return;
    const next = { ...view.state.fixtures };
    delete next[fixtureId];
    ctx.store.patch({ fixtures: next });
  }

  const paintPro = () => el.classList.toggle('pro-on', !!view.state.ui.pro);
  const off = view.subscribe((_, changed) => {
    if (changed === '*' || changed === 'ui.pro') paintPro();
    if (changed === '*' || changed.startsWith('fixtures')) paintOverrides();
  });

  paintPro();
  pickGroup(group);
  return { el, dispose: off };
}
