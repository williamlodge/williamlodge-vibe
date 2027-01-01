/* Shared pieces for the production pages: the page shape, a scoped view of the store
   that kit controls can bind to, and the few controls the kit does not have. */
import type { AppContext } from '../../core/contracts';
import type { ShowState } from '../../core/state';
import type { Store } from '../../core/store';
import { h, key, type KeyOpts } from '../kit';

/** One page of the production panel. `update` runs every frame while the page is showing. */
export interface Page { el: HTMLElement; update?(now: number): void; dispose?(): void }
export type PageFactory = (ctx: AppContext, view: View) => Page;

type Listener = (state: ShowState, path: string) => void;

/** A family of paths that do not exist in the store as written, for example
    '@group.intensity' for "the selected group's intensity". */
export interface Virtual {
  get(sub: string): unknown;
  set(sub: string, value: unknown): void;
  /** The sub-paths that changed when the real store reported `changed`. */
  affected(changed: string): readonly string[];
}

const NONE: readonly string[] = [];

/** What kit controls see instead of the real store. It adds two things:
    virtual paths (so one set of controls can follow a selection), and a single
    real subscription that `dispose` removes, so nothing outlives the panel. */
export class View {
  private listeners = new Set<Listener>();
  private virtuals = new Map<string, Virtual>();
  private off: () => void;

  constructor(readonly real: Store) {
    this.off = real.subscribe((_, changed) => {
      this.emit(changed);
      for (const [name, v] of this.virtuals) for (const sub of v.affected(changed)) this.emit(`${name}.${sub}`);
    });
  }

  /** The kit types its controls against the Store class; this view has the same public face. */
  get store(): Store { return this as unknown as Store; }
  get state(): ShowState { return this.real.state; }

  get<T = unknown>(path: string): T {
    if (path.charCodeAt(0) === 64 /* @ */) {
      const dot = path.indexOf('.');
      return this.virtuals.get(path.slice(0, dot))?.get(path.slice(dot + 1)) as T;
    }
    return this.real.get<T>(path);
  }

  set(path: string, value: unknown): void {
    if (path.charCodeAt(0) === 64) {
      const dot = path.indexOf('.');
      this.virtuals.get(path.slice(0, dot))?.set(path.slice(dot + 1), value);
    } else this.real.set(path, value);
  }

  patch(sections: Partial<ShowState>): void { this.real.patch(sections); }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  virtual(name: string, v: Virtual): void { this.virtuals.set(name, v); }

  /** `name.x` reads and writes `<prefix()>.x`. Call `refresh` after the prefix changes. */
  alias(name: string, prefix: () => string): void {
    const one = [''];
    this.virtual(name, {
      get: (sub) => this.real.get(`${prefix()}.${sub}`),
      set: (sub, value) => this.real.set(`${prefix()}.${sub}`, value),
      affected: (changed) => {
        const p = prefix();
        if (changed.length <= p.length + 1 || !changed.startsWith(p) || changed[p.length] !== '.') return NONE;
        one[0] = changed.slice(p.length + 1);
        return one;
      },
    });
  }

  /** Make every bound control read its value again (after a selection change). */
  refresh(): void { this.emit('*'); }

  dispose(): void { this.off(); this.listeners.clear(); this.virtuals.clear(); }

  private emit(path: string): void { for (const fn of this.listeners) fn(this.real.state, path); }
}

/** Runs `fn` at most `perSecond` times a second when called every frame with the clock. */
export function throttle(perSecond: number, fn: () => void): (now: number) => void {
  let next = 0;
  return (now) => { if (now < next) return; next = now + 1000 / perSecond; fn(); };
}

/** One line of plain status text. `say` shows a message; `bad` colours it as an error. */
export function statusLine(initial = ''): { el: HTMLElement; say(text: string, bad?: boolean): void } {
  const el = h('p', { class: 'pr-status', role: 'status', text: initial });
  return { el, say: (text, bad = false) => { el.textContent = text; el.classList.toggle('bad', bad); } };
}

/** Labelled single-line text input. */
export function textField(labelText: string, o: { value?: string; max?: number; placeholder?: string; onInput?: (v: string) => void; onEnter?: () => void } = {}): { el: HTMLElement; input: HTMLInputElement } {
  const input = h('input', { class: 'txt', type: 'text', maxlength: o.max ?? 200, placeholder: o.placeholder, autocomplete: 'off', spellcheck: 'false' });
  input.value = o.value ?? '';
  if (o.onInput) { const fn = o.onInput; input.addEventListener('input', () => fn(input.value)); }
  if (o.onEnter) { const fn = o.onEnter; input.addEventListener('keydown', (e) => { if (e.key === 'Enter') fn(); }); }
  return { el: h('label', { class: 'field' }, h('span', { class: 'lbl', text: labelText }), input), input };
}

/** A key that opens a file picker. The file never leaves the browser. */
export function fileKey(o: KeyOpts & { accept: string; onFile: (file: File) => void }): HTMLElement {
  const input = h('input', { type: 'file', accept: o.accept, hidden: true, tabindex: -1, 'aria-hidden': 'true' });
  input.addEventListener('change', () => {
    const file = input.files?.[0];
    input.value = ''; // so choosing the same file again still fires
    if (file) o.onFile(file);
  });
  return h('span', { class: 'pr-file' }, key({ ...o, onPress: () => input.click() }), input);
}

/** A key that must be pressed twice within three seconds before it acts. */
export function confirmKey(o: { label: string; title?: string; class?: string; onConfirm: () => void }): { el: HTMLButtonElement; dispose(): void } {
  let armed = false;
  let timer = 0;
  const disarm = () => { armed = false; clearTimeout(timer); text.textContent = o.label; };
  const el = key({
    label: o.label, title: o.title ?? `${o.label}: press twice to confirm`, class: o.class, color: 'var(--stop)',
    active: () => armed,
    onPress: () => {
      if (armed) { disarm(); o.onConfirm(); return; }
      armed = true;
      text.textContent = 'CONFIRM';
      timer = window.setTimeout(disarm, 3000);
    },
  });
  const text = el.firstElementChild as HTMLElement;
  return { el, dispose: disarm };
}

/** Horizontal level bar for live readings. `set` touches the DOM only when the lit count changes. */
export function levelBar(labelText: string, segments = 24): { el: HTMLElement; set(v: number): void } {
  const bar = h('div', { class: 'pr-level', 'aria-hidden': 'true' });
  const cells: HTMLElement[] = [];
  for (let i = 0; i < segments; i++) cells.push(bar.appendChild(h('i')));
  let lit = 0;
  return {
    el: h('div', { class: 'pr-levelrow' }, h('span', { class: 'lbl', text: labelText }), bar),
    set(v) {
      const n = Math.round(Math.min(1, Math.max(0, v || 0)) * segments);
      if (n === lit) return;
      for (let i = Math.min(n, lit); i < Math.max(n, lit); i++) cells[i].classList.toggle('on', i < n);
      lit = n;
    },
  };
}

/* Readout formats shared by several pages. */
export const seconds = (v: number): string => `${v.toFixed(1)}s`;
export const degrees = (v: number): string => `${Math.round(v * 360)}°`;
export const labelOf = (id: string): string => id.toUpperCase();
export const options = <T extends string>(ids: readonly T[]): { value: T; label: string }[] => ids.map((value) => ({ value, label: labelOf(value) }));
