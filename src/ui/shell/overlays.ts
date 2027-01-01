/* Everything that sits above the desk: the start gate, help, the diagnostics panel and the
   standalone LED board. Modal overlays trap focus and hand it back when they close. */
import type { AppContext } from '../../core/contracts';
import { choice, h, key, toggle } from '../kit';
import { startMusic } from './actions';

const FOCUSABLE = 'button:not([disabled]),a[href],input:not([disabled]),select:not([disabled]),[tabindex]:not([tabindex="-1"])';

interface Modal { el: HTMLElement; id: string; close(): void }

export interface Overlays {
  openGate(): void;
  toggleHelp(): void;
  openBoard(): void;
  /** Close the topmost modal. Returns false when none was open. */
  closeTop(): boolean;
  readonly modalOpen: boolean;
  /** Which modal is on top: 'gate', 'help' or 'board'. */
  readonly topId: string | null;
  /** Refresh the diagnostics readout. Called a few times a second. */
  refresh(): void;
  dispose(): void;
}

const SHORTCUTS: [string, string][] = [
  ['Space', 'GO: run the next cue'],
  ['B', 'Blackout on and off'],
  ['X', 'Effects off and on'],
  ['F', 'Presentation mode: stage only'],
  ['1 2 3', 'Quick Play, DJ, Production'],
  ['C', 'Next camera view'],
  ['G', 'Hold for fog'],
  ['M', 'Start or stop the music'],
  ['D', 'Diagnostics'],
  ['?', 'This help'],
  ['Esc', 'Close whatever is open'],
];

const GUIDE: [string, string][] = [
  ['Quick Play', 'The fast way in. Choose a vibe to set the whole room, start the music, pick a colour and hold FOG. The mirror ball, LED wall and camera each have a few simple controls, and AUTO lets the director run the lights to the music for you.'],
  ['DJ', 'Two decks and a mixer. Load your own tracks or the demo tracks, set cue points and loops, match tempo with SYNC and blend with the crossfader. Your files stay in this browser and are never uploaded.'],
  ['Production', 'The full desk. Set every fixture group, the mirror ball, atmosphere and LED wall in detail, then record looks as cues and play them back with GO. Shows can be saved, exported and imported.'],
];

/**
 * @param host        the #overlays element
 * @param background  the parts of the page that go inert while a modal is open
 */
export function createOverlays(ctx: AppContext, host: HTMLElement, background: HTMLElement[]): Overlays {
  const { store } = ctx;
  const stack: Modal[] = [];

  function openModal(id: string, label: string, content: HTMLElement, onClose?: () => void): Modal {
    const returnTo = document.activeElement as HTMLElement | null;
    const el = h('div', { class: `modal modal-${id}`, role: 'dialog', 'aria-modal': 'true', 'aria-label': label }, content);
    const modal: Modal = {
      el, id,
      close() {
        const at = stack.indexOf(modal);
        if (at < 0) return;
        stack.splice(at, 1);
        el.remove();
        onClose?.();
        if (!stack.length) for (const part of background) part.inert = false;
        // Hand focus back to where it was, or to the first control on the page if that has gone.
        const usable = returnTo && returnTo !== document.body && returnTo.isConnected && !returnTo.closest('[hidden]');
        const target = usable ? returnTo : document.querySelector<HTMLElement>('#desk button') ?? document.querySelector<HTMLElement>('#rail .mode');
        target?.focus();
      },
    };
    // Tab cycles inside the dialog. `inert` on the page behind covers pointer and screen readers.
    el.addEventListener('keydown', (e) => {
      if (e.key !== 'Tab') return;
      const items = [...el.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((n) => n.offsetParent !== null);
      if (!items.length) { e.preventDefault(); return; }
      const first = items[0], last = items[items.length - 1];
      const active = document.activeElement;
      if (e.shiftKey && (active === first || !el.contains(active))) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && (active === last || !el.contains(active))) { e.preventDefault(); first.focus(); }
    });
    for (const part of background) part.inert = true;
    host.append(el);
    stack.push(modal);
    (el.querySelector<HTMLElement>('[data-autofocus]') ?? el.querySelector<HTMLElement>(FOCUSABLE))?.focus();
    return modal;
  }

  /* ---------- start gate ---------- */
  function openGate(): void {
    const reduced = store.state.quality.reducedMotion;
    let modal: Modal | null = null;
    const start = key({
      label: 'Start the show', class: 'go gate-go', title: 'Start the music and open the room',
      onPress: () => { void startMusic(ctx, 'disco'); modal?.close(); },
    });
    start.dataset.autofocus = '';
    const quiet = key({ label: 'Enter without music', class: 'gate-quiet', title: 'Open the room in silence. You can start music later', onPress: () => modal?.close() });
    const card = h('div', { class: 'gate bay' },
      h('p', { class: 'gate-brand' }, h('span', { class: 'wordmark', 'aria-hidden': 'true' }, 'V', h('i', { class: 'wm-fader' }), 'BE'), h('span', { class: 'sr', text: 'VIBE' }), h('span', { class: 'lbl', text: 'by William Lodge' })),
      h('h2', { class: 'gate-tag' }, 'You Control ', h('br'), 'the ', h('span', { text: 'Room.' })),
      h('p', { class: 'gate-sub', text: 'Built from decades of live production experience.' }),
      h('div', { class: 'gate-keys' }, start, quiet),
      h('p', { class: 'gate-note', text: `Light effects are gentle by default and flashing is limited. BLACKOUT and FX OFF are always at the top of the screen.${reduced ? ' Motion is reduced, following your device setting.' : ''}` }),
    );
    modal = openModal('gate', 'Welcome to VIBE', card);
  }

  /* ---------- help ---------- */
  let help: Modal | null = null;
  function toggleHelp(): void {
    if (help) { help.close(); return; }
    const keys = h('dl', { class: 'help-keys' });
    for (const [combo, what] of SHORTCUTS) keys.append(h('dt', {}, h('kbd', { text: combo })), h('dd', { text: what }));
    const guide = h('div', { class: 'help-guide' });
    for (const [mode, text] of GUIDE) guide.append(h('h3', { class: 'lbl', text: mode }), h('p', { text }));
    const close = key({ label: 'Close', title: 'Close help (Esc)', onPress: () => help?.close() });
    close.dataset.autofocus = '';
    const card = h('div', { class: 'help bay' },
      h('header', {}, h('h2', { class: 'lbl', text: 'Help' }), close),
      h('div', { class: 'help-body' },
        h('section', {}, h('h3', { class: 'lbl', text: 'Keyboard' }), keys),
        h('section', {}, guide,
          h('div', { class: 'help-opts' }, toggle(store, 'ui.tips', { label: 'Tips', title: 'Show a one-line hint for the control you point at' })),
        ),
      ),
    );
    help = openModal('help', 'Help', card, () => { help = null; });
    help.el.addEventListener('click', (e) => { if (e.target === help?.el) help.close(); });
  }

  /* ---------- standalone LED board ---------- */
  function openBoard(): void {
    if (stack.some((m) => m.id === 'board')) return;
    const surface = h('div', { class: 'board-surface' });
    let modal: Modal | null = null;
    const close = key({ label: 'Close', class: 'board-close', title: 'Close the LED board (Esc)', onPress: () => modal?.close() });
    let cleanup: (() => void) | undefined;
    modal = openModal('board', 'LED board', h('div', { class: 'board' }, surface, close), () => cleanup?.());
    // Mounted after the element is in the page so the board can measure its host.
    try { cleanup = ctx.led?.mountBoard?.(surface); } catch (error) { console.error(error); }
    if (!cleanup) surface.append(h('p', { class: 'board-msg', text: 'The LED board is not available right now.' }));
  }

  /* ---------- diagnostics (not modal: the show stays usable beside it) ---------- */
  const rows: [string, () => string][] = [
    ['FPS', () => num(ctx.stage?.stats?.fps, 0)],
    ['Frame', () => `${num(ctx.stage?.stats?.frameMs, 1)} ms`],
    ['Resolution', () => { const s = ctx.stage?.stats; return s ? `${Math.round(s.width)} x ${Math.round(s.height)}` : '--'; }],
    ['Pixel ratio', () => num(ctx.stage?.stats?.pixelRatio, 2)],
    ['Draw calls', () => num(ctx.stage?.stats?.drawCalls, 0)],
    ['Triangles', () => num(ctx.stage?.stats?.triangles, 0)],
    ['Particles', () => num(ctx.atmos?.particleCount, 0)],
    ['Fixtures on', () => num(ctx.lighting?.activeFixtures, 0)],
    ['Audio', () => ctx.audio?.status ?? 'none'],
    ['Rendering', () => ctx.stage?.stats?.quality ?? '--'],
  ];
  const cells = rows.map(([name]) => ({ name, dd: h('dd', { text: '--' }) }));
  const list = h('dl', { class: 'diag-list wellbox' });
  for (const cell of cells) list.append(h('dt', { text: cell.name }), cell.dd);
  const diag = h('aside', { class: 'diag bay', 'aria-label': 'Diagnostics', hidden: true },
    h('header', {}, h('h2', { class: 'lbl', text: 'Diagnostics' }), key({ label: 'Close', title: 'Close diagnostics (D)', onPress: () => store.set('ui.diagnostics', false) })),
    list,
    h('span', { class: 'lbl', text: 'Quality' }),
    choice(store, 'quality.level', [
      { value: 'auto', label: 'Auto', title: 'Let VIBE pick the detail level from the measured frame rate' },
      { value: 'low', label: 'Low', title: 'Least detail, fastest' },
      { value: 'medium', label: 'Medium', title: 'Balanced detail' },
      { value: 'high', label: 'High', title: 'Most detail' },
    ], { label: 'Rendering quality', color: 'var(--data)' }),
    h('div', { class: 'diag-toggles' },
      toggle(store, 'quality.lowPower', { label: 'Low power', title: 'Fewer particles and a lower resolution, to save battery' }),
      toggle(store, 'quality.reducedMotion', { label: 'Less motion', title: 'Reduced motion: no fast movement and no flashing' }),
      toggle(store, 'quality.flashLimit', { label: 'Flash limit', title: 'Cap light changes to three flashes a second' }),
    ),
  );
  host.append(diag);

  function refresh(): void {
    const show = store.state.ui.diagnostics;
    if (diag.hidden === show) diag.hidden = !show;
    if (!show) return;
    rows.forEach(([, read], i) => { const text = read(); if (cells[i].dd.textContent !== text) cells[i].dd.textContent = text; });
  }

  return {
    openGate, toggleHelp, openBoard, refresh,
    closeTop() { const top = stack[stack.length - 1]; top?.close(); return !!top; },
    get modalOpen() { return stack.length > 0; },
    get topId() { return stack[stack.length - 1]?.id ?? null; },
    dispose() { while (stack.length) stack[stack.length - 1].close(); diag.remove(); },
  };
}

/** A measured number for a readout, or '--' when the engine has not reported one. */
function num(value: number | undefined, digits: number): string {
  return typeof value === 'number' && Number.isFinite(value) ? value.toLocaleString('en-GB', { minimumFractionDigits: digits, maximumFractionDigits: digits }) : '--';
}
