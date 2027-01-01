/* The hardware kit: every control on the desk is built from these. Controls bind to a
   store path, so a panel is just a list of kit calls. Text always goes in through
   textContent, never innerHTML. */
import type { Store } from '../core/store';
import { clamp } from '../core/util';

type Kid = Node | string | null | undefined | false;
type Props = Record<string, string | number | boolean | ((e: any) => void) | undefined>;

/** Create an element. `class`, `text`, `on*` handlers and plain attributes are supported. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...kids: Kid[]): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === false) continue;
    if (key === 'class') node.className = String(value);
    else if (key === 'text') node.textContent = String(value);
    else if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2).toLowerCase(), value as EventListener);
    else node.setAttribute(key, value === true ? '' : String(value));
  }
  for (const kid of kids) if (kid) node.append(kid);
  return node;
}

/* Things that repaint every frame (meters, readouts, lit keys). main.ts calls tickKit(). */
const frameJobs = new Set<() => void>();
export function onFrame(fn: () => void, owner?: Node): void {
  const job = () => { if (owner && !owner.isConnected) { if ((job as any).seen) frameJobs.delete(job); return; } (job as any).seen = true; fn(); };
  frameJobs.add(job);
}
export function tickKit(): void { for (const job of frameJobs) job(); }

/** Repaint `el` when `path` changes. The subscription ends once the element has been on the page and then left it. */
function watch(store: Store, el: Node, path: string, show: () => void): void {
  let seen = false;
  const off = store.subscribe((_, changed) => {
    if (!el.isConnected) { if (seen) off(); return; }
    seen = true;
    if (changed === '*' || changed === path) show();
  });
  show();
}

export interface RangeOpts {
  label: string; color?: string; min?: number; max?: number; step?: number; title?: string;
  /** Turn the stored value into the text shown in the readout. Default: 000..100. */
  format?: (v: number) => string;
  /** Value restored by a double-click. */
  reset?: number;
}
const pct = (v: number) => String(Math.round(v * 100)).padStart(3, '0');

/** Shared behaviour for faders and encoders: drag, wheel, keys, double-click reset, ARIA. */
function bindRange(el: HTMLElement, store: Store, path: string, o: RangeOpts, paint: (t: number, v: number) => void, axis: 'y' | 'x' = 'y'): void {
  const min = o.min ?? 0, max = o.max ?? 1;
  const initial = store.get<number>(path);
  const write = (v: number) => {
    v = clamp(v, min, max);
    if (o.step) v = Math.round(v / o.step) * o.step;
    store.set(path, v);
  };
  const show = () => {
    const v = store.get<number>(path) ?? min;
    el.setAttribute('aria-valuenow', String(Math.round(v * 1000) / 1000));
    el.setAttribute('aria-valuetext', (o.format ?? pct)(v));
    paint((v - min) / (max - min), v);
  };
  el.tabIndex = 0;
  el.setAttribute('role', 'slider');
  el.setAttribute('aria-label', o.label);
  el.setAttribute('aria-valuemin', String(min));
  el.setAttribute('aria-valuemax', String(max));
  if (o.title) el.title = o.title;
  let start = 0, from = 0;
  el.addEventListener('pointerdown', (e) => { el.setPointerCapture(e.pointerId); start = axis === 'y' ? e.clientY : e.clientX; from = store.get<number>(path); e.preventDefault(); el.focus(); });
  el.addEventListener('pointermove', (e) => {
    if (!el.hasPointerCapture(e.pointerId)) return;
    const moved = axis === 'y' ? start - e.clientY : e.clientX - start;
    write(from + (moved / (e.shiftKey ? 600 : 150)) * (max - min));
  });
  el.addEventListener('wheel', (e) => { if (document.activeElement !== el) return; e.preventDefault(); write(store.get<number>(path) - Math.sign(e.deltaY) * (max - min) * 0.02); }, { passive: false });
  el.addEventListener('dblclick', () => write(o.reset ?? initial));
  el.addEventListener('keydown', (e) => {
    const big = (max - min) * 0.1, small = o.step ?? (max - min) * 0.01;
    const d = ({ ArrowUp: small, ArrowRight: small, ArrowDown: -small, ArrowLeft: -small, PageUp: big, PageDown: -big } as Record<string, number>)[e.key];
    if (d !== undefined) { e.preventDefault(); write(store.get<number>(path) + d); }
    else if (e.key === 'Home') { e.preventDefault(); write(min); }
    else if (e.key === 'End') { e.preventDefault(); write(max); }
  });
  watch(store, el, path, show);
}

/** Vertical motorised-style fader with a readout above and a legend below. */
export function fader(store: Store, path: string, o: RangeOpts): HTMLElement {
  const cap = h('div', { class: 'cap' });
  const track = h('div', { class: 'fader' }, cap);
  const val = h('span', { class: 'val' });
  if (o.color) cap.style.setProperty('--c', o.color);
  bindRange(track, store, path, o, (t, v) => { cap.style.top = `${(1 - t) * 100}%`; val.textContent = (o.format ?? pct)(v); });
  return h('div', { class: 'strip' }, val, track, h('span', { class: 'lbl', text: o.label }));
}

/** Rotary encoder with an LED ring. */
export function encoder(store: Store, path: string, o: RangeOpts): HTMLElement {
  const knob = h('div', { class: 'enc' });
  const val = h('span', { class: 'val' });
  if (o.color) knob.style.setProperty('--c', o.color);
  bindRange(knob, store, path, o, (t, v) => { knob.style.setProperty('--v', String(t)); val.textContent = (o.format ?? pct)(v); });
  return h('div', { class: 'encw' }, knob, h('span', { class: 'lbl', text: o.label }), val);
}

/** Horizontal fader for tight spaces and touch drawers. */
export function slider(store: Store, path: string, o: RangeOpts): HTMLElement {
  const fill = h('i');
  const bar = h('div', { class: 'hbar' }, fill);
  const val = h('span', { class: 'val' });
  if (o.color) bar.style.setProperty('--c', o.color);
  bindRange(bar, store, path, o, (t, v) => { fill.style.width = `${t * 100}%`; val.textContent = (o.format ?? pct)(v); }, 'x');
  return h('div', { class: 'hrow' }, h('span', { class: 'lbl', text: o.label }), bar, val);
}

export interface KeyOpts {
  label: string; color?: string; title?: string; class?: string; shortcut?: string;
  onPress?: () => void;
  /** Press-and-hold control: called with true on press and false on release. */
  momentary?: (down: boolean) => void;
  /** Lights the key's LED while this returns true. Checked every frame. */
  active?: () => boolean;
}

/** Illuminated hardware key. */
export function key(o: KeyOpts): HTMLButtonElement {
  const btn = h('button', { class: `key ${o.class ?? ''}`.trim(), type: 'button', title: o.title ?? (o.shortcut ? `${o.label} (${o.shortcut})` : undefined) }, h('span', { text: o.label }));
  if (o.color) btn.style.setProperty('--c', o.color);
  if (o.onPress) btn.addEventListener('click', o.onPress);
  if (o.momentary) {
    const hold = o.momentary;
    let down = false;
    const set = (v: boolean) => { if (v === down) return; down = v; btn.classList.toggle('down', v); hold(v); };
    btn.addEventListener('pointerdown', (e) => { btn.setPointerCapture(e.pointerId); set(true); });
    for (const name of ['pointerup', 'pointercancel', 'lostpointercapture', 'blur']) btn.addEventListener(name, () => set(false));
    btn.addEventListener('keydown', (e) => { if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) { e.preventDefault(); set(true); } });
    btn.addEventListener('keyup', (e) => { if (e.key === ' ' || e.key === 'Enter') set(false); });
    btn.addEventListener('contextmenu', (e) => e.preventDefault());
  }
  if (o.active) {
    const lit = o.active;
    btn.setAttribute('aria-pressed', 'false');
    onFrame(() => { const on = lit(); if (btn.classList.contains('lit') !== on) { btn.classList.toggle('lit', on); btn.setAttribute('aria-pressed', String(on)); } }, btn);
  }
  return btn;
}

/** Key that flips a boolean in the store. */
export function toggle(store: Store, path: string, o: Omit<KeyOpts, 'onPress' | 'active' | 'momentary'>): HTMLButtonElement {
  return key({ ...o, onPress: () => store.set(path, !store.get<boolean>(path)), active: () => !!store.get<boolean>(path) });
}

/** A row of keys where one is selected: writes `value` to the path. */
export function choice<T extends string | number>(store: Store, path: string, options: { value: T; label: string; title?: string }[], o: { label: string; color?: string; class?: string } = { label: '' }): HTMLElement {
  const row = h('div', { class: `choice ${o.class ?? ''}`.trim(), role: 'group', 'aria-label': o.label });
  for (const opt of options) row.append(key({ label: opt.label, title: opt.title, color: o.color, onPress: () => store.set(path, opt.value), active: () => store.get<T>(path) === opt.value }));
  return row;
}

/** Native select, styled as a display. Best for long lists. */
export function select<T extends string | number>(store: Store, path: string, options: { value: T; label: string }[], label: string): HTMLElement {
  const box = h('select', { class: 'sel', 'aria-label': label });
  for (const opt of options) box.append(h('option', { value: String(opt.value), text: opt.label }));
  const numeric = typeof options[0]?.value === 'number';
  box.addEventListener('change', () => store.set(path, numeric ? Number(box.value) : box.value));
  const show = () => { box.value = String(store.get(path)); };
  watch(store, box, path, show);
  return h('label', { class: 'field' }, h('span', { class: 'lbl', text: label }), box);
}

/** Colour swatches plus a free colour picker. */
export function colorPick(store: Store, path: string, label: string, swatches: string[] = ['#d8ff65', '#78e7ff', '#a88cff', '#ffb23e', '#ff4b43', '#ff7ac8', '#fff4e0', '#ffffff']): HTMLElement {
  const row = h('div', { class: 'chips', role: 'group', 'aria-label': label });
  const buttons = swatches.map((c) => {
    const b = h('button', { type: 'button', 'aria-label': `${label} ${c}`, onclick: () => store.set(path, c) });
    b.style.background = c;
    row.append(b);
    return b;
  });
  const free = h('input', { type: 'color', 'aria-label': `${label}, custom colour`, oninput: () => store.set(path, free.value) });
  row.append(free);
  const show = () => { const v = String(store.get(path) ?? '').toLowerCase(); buttons.forEach((b, i) => b.classList.toggle('sel', swatches[i].toLowerCase() === v)); if (/^#[0-9a-f]{6}$/.test(v)) free.value = v; };
  watch(store, row, path, show);
  return h('div', { class: 'field' }, h('span', { class: 'lbl', text: label }), row);
}

/** Small monochrome display. `read` returns lines of plain text; it runs every frame. */
export function lcd(read: () => string, cls = ''): HTMLElement {
  const box = h('div', { class: `wellbox lcd ${cls}`.trim(), role: 'status', 'aria-live': 'off' });
  let last = '';
  onFrame(() => { const text = read(); if (text !== last) { last = text; box.textContent = text; } }, box);
  return box;
}

/** Segmented LED level meter. `read` returns 0..1. */
export function meter(read: () => number, segments = 14): HTMLElement {
  const bar = h('div', { class: 'meter', 'aria-hidden': 'true' });
  const cells = Array.from({ length: segments }, () => bar.appendChild(h('i')));
  let lastN = -1;
  onFrame(() => { const n = Math.round(clamp(read()) * segments); if (n === lastN) return; lastN = n; cells.forEach((c, i) => c.classList.toggle('on', i < n)); }, bar);
  return bar;
}

/** A labelled section of the desk. */
export function bay(title: string, note: string, ...kids: Kid[]): HTMLElement {
  return h('section', { class: 'bay' }, h('header', {}, h('span', { class: 'lbl', text: title }), h('span', { class: 'n', text: note })), ...kids);
}
export const well = (cls: string, ...kids: Kid[]): HTMLElement => h('div', { class: `wellbox ${cls}`.trim() }, ...kids);
export const label = (text: string): HTMLElement => h('span', { class: 'lbl', text });
