/* The desk around the stage: rail, layout, mode switching, touch drawers, keyboard shortcuts
   and the hint bar. Panels are plain `Panel` objects; DJ and Production load on first use. */
import './app.css';
import type { AppContext, Engine, Panel } from '../core/contracts';
import type { ShowState } from '../core/state';
import { clamp } from '../core/util';
import { h, key, toggle } from './kit';
import { buildQuick } from './quick';
import { CAMERA_LABELS, fog, nextCamera, toggleBlackout, toggleMusic } from './shell/actions';
import { createOverlays } from './shell/overlays';

type Mode = ShowState['ui']['mode'];
type Layout = 'desk' | 'portrait' | 'landscape';

const MODES: { id: Mode; label: string; short: string; title: string }[] = [
  { id: 'quick', label: 'Quick Play', short: 'Quick', title: 'Quick Play: the simple controls (1)' },
  { id: 'dj', label: 'DJ', short: 'DJ', title: 'DJ: two decks and a mixer (2)' },
  { id: 'production', label: 'Production', short: 'Desk', title: 'Production: the full lighting desk and cue stack (3)' },
];

/* Only the files that exist end up in this map, so a missing panel is a readable message
   instead of a broken build. Each one becomes its own chunk. */
const lazyPanels = import.meta.glob<Record<string, unknown>>(['./dj.ts', './production.ts']);
const LAZY: Record<Exclude<Mode, 'quick'>, { file: string; factory: string }> = {
  dj: { file: './dj.ts', factory: 'buildDj' },
  production: { file: './production.ts', factory: 'buildProduction' },
};

const DEFAULT_TIP = 'Point at a control to see what it does. Press ? for help.';
const MORE = 'MORE';

export function mountShell(ctx: AppContext, root: HTMLElement): Engine {
  const { store } = ctx;
  const rail = root.querySelector<HTMLElement>('#rail')!;
  const deck = root.querySelector<HTMLElement>('#deck')!;
  const stageHost = root.querySelector<HTMLElement>('#stageHost')!;
  const stageOverlay = root.querySelector<HTMLElement>('#stageOverlay')!;
  const desk = root.querySelector<HTMLElement>('#desk')!;
  const overlayHost = root.querySelector<HTMLElement>('#overlays')!;
  const nav = h('nav', { id: 'mnav', 'aria-label': 'Control drawers' });
  root.append(nav);

  const listeners = new AbortController();
  const on = { signal: listeners.signal };
  let disposed = false;

  const overlays = createOverlays(ctx, overlayHost, [rail, deck, nav]);

  /* ---------- rail ---------- */
  const readout = (name: string, title: string) => {
    const value = h('b', { text: '--' });
    return { value, el: h('span', { class: 'ro', title }, `${name} `, value) };
  };
  const roFps = readout('FPS', 'Frames drawn per second');
  const roFix = readout('FIX', 'Fixtures that are lit right now');
  const roBpm = readout('BPM', 'Tempo of the music');
  const roAudio = readout('AUDIO', 'Audio engine status');
  roBpm.el.classList.add('ro-keep');

  const blackoutKey = () => key({
    label: 'Blackout', class: 'rk blackout', color: 'var(--stop)', shortcut: 'B',
    title: 'Blackout: every light off at once. Press again to bring the look back (B)',
    onPress: () => toggleBlackout(ctx), active: () => store.state.master.blackout,
  });
  const fxOffKey = () => toggle(store, 'master.fxOff', {
    label: 'FX off', class: 'rk fxoff', color: 'var(--cue)',
    title: 'FX off: stop all light effects and leave the room dark and still (X)',
  });
  const presentKey = key({ label: 'Full', class: 'rk', title: 'Presentation mode: show only the stage (F)', onPress: () => setPresent(true) });
  // Production mode asks for the board with this event; claiming it stops its own fallback.
  const onBoardRequest = (e: Event) => { e.preventDefault(); overlays.openBoard(); };
  window.addEventListener('vibe:ledboard', onBoardRequest);
  const boardKey = () => key({ label: 'LED', class: 'rk', title: 'Open the LED wall as a full-screen board', onPress: () => overlays.openBoard() });
  const helpKey = key({ label: 'Help', class: 'rk', title: 'Keyboard shortcuts and a guide to each mode (?)', onPress: () => overlays.toggleHelp() });

  const modeSwitch = (cls: string) => {
    const row = h('div', { class: cls, role: 'group', 'aria-label': 'Mode' });
    for (const m of MODES) {
      const b = h('button', { type: 'button', class: 'mode', title: m.title, 'aria-pressed': 'false', 'data-mode': m.id, onclick: () => store.set('ui.mode', m.id) }, m.label);
      row.append(b);
    }
    return row;
  };
  const railModes = modeSwitch('modes');

  rail.append(
    h('h1', { class: 'brand' },
      h('span', { class: 'wordmark', 'aria-hidden': 'true' }, 'V', h('i', { class: 'wm-fader' }), 'BE'),
      h('span', { class: 'sr', text: 'VIBE' }),
      h('span', { class: 'lbl by', text: 'by William Lodge' }),
    ),
    h('div', { class: 'readouts', role: 'group', 'aria-label': 'Live readouts' }, roFps.el, roFix.el, roBpm.el, roAudio.el),
    h('div', { class: 'safety', role: 'group', 'aria-label': 'Safety' }, blackoutKey(), fxOffKey()),
    h('div', { class: 'tools', role: 'group', 'aria-label': 'View' }, presentKey, boardKey(), helpKey),
    railModes,
  );

  /* ---------- stage overlay: readouts on the picture, and the presentation controls ---------- */
  const hudLeft = h('div', { class: 'hud hud-l', 'aria-hidden': 'true' });
  const hudRight = h('div', { class: 'hud hud-r', 'aria-hidden': 'true' });
  const exitKey = key({ label: 'Exit', class: 'rk', title: 'Leave presentation mode (Esc)', onPress: () => setPresent(false) });
  const presentBar = h('div', { class: 'present-bar', role: 'group', 'aria-label': 'Presentation controls' }, blackoutKey(), fxOffKey(), exitKey);
  stageOverlay.append(hudLeft, hudRight, presentBar);

  /* ---------- divider: drag or use the arrow keys to trade stage height for desk height ---------- */
  const divider = h('div', {
    class: 'divider', role: 'separator', tabindex: 0, 'aria-orientation': 'horizontal', 'aria-label': 'Resize the desk',
    title: 'Drag, or use the up and down arrows, to give the stage or the desk more room. Double-click to reset',
  });
  stageHost.after(divider);
  const setDeskHeight = (px: number | null) => {
    if (px === null) { root.style.removeProperty('--desk-h'); return; }
    // Keep a usable strip of both the stage and the desk.
    root.style.setProperty('--desk-h', `${Math.round(clamp(px, 96, Math.max(96, deck.clientHeight - 170)))}px`);
  };
  let dragFrom = 0, dragHeight = 0;
  divider.addEventListener('pointerdown', (e) => { divider.setPointerCapture(e.pointerId); dragFrom = e.clientY; dragHeight = desk.offsetHeight; e.preventDefault(); divider.focus(); });
  divider.addEventListener('pointermove', (e) => { if (divider.hasPointerCapture(e.pointerId)) setDeskHeight(dragHeight + dragFrom - e.clientY); });
  divider.addEventListener('dblclick', () => setDeskHeight(null));
  divider.addEventListener('keydown', (e) => {
    const step = ({ ArrowUp: 32, ArrowDown: -32 } as Record<string, number>)[e.key];
    if (step) { e.preventDefault(); setDeskHeight(desk.offsetHeight + step); }
    else if (e.key === 'Home') { e.preventDefault(); setDeskHeight(null); }
  });

  /* ---------- desk: one slot per mode, a message area, the touch-only MORE section, the hint bar ---------- */
  const panels = h('div', { class: 'panels' });
  const message = h('div', { class: 'desk-msg wellbox', role: 'status', hidden: true });
  panels.append(message);
  const link = (href: string, text: string) => h('a', { href, rel: 'noopener', text });
  const more = h('section', { class: 'more bay', 'aria-label': 'More' },
    h('header', {}, h('span', { class: 'lbl', text: 'Mode' })),
    modeSwitch('modes modes-more'),
    h('header', {}, h('span', { class: 'lbl', text: 'View' })),
    h('div', { class: 'keys' },
      key({ label: 'Full stage', title: 'Presentation mode: show only the stage', onPress: () => setPresent(true) }),
      boardKey(),
      key({ label: 'Help', title: 'Shortcuts and a guide to each mode', onPress: () => overlays.toggleHelp() }),
      toggle(store, 'ui.diagnostics', { label: 'Stats', color: 'var(--data)', title: 'Diagnostics: measured frame rate, resolution and quality settings' }),
    ),
    h('p', { class: 'links' }, link('https://williamlodge.com', 'williamlodge.com'), link('https://williamlodge.com/contact.html', 'Ask about an interactive experience')),
  );
  const scroll = h('div', { class: 'desk-scroll' }, panels, more);
  const tipText = h('span', { class: 'tip', role: 'status', 'aria-live': 'off', text: DEFAULT_TIP });
  const tipbar = h('footer', { class: 'tipbar' },
    tipText,
    toggle(store, 'ui.tips', { label: 'Tips', class: 'rk', title: 'Show a one-line hint for the control you point at' }),
    toggle(store, 'ui.diagnostics', { label: 'Stats', class: 'rk', color: 'var(--data)', title: 'Diagnostics: measured frame rate, resolution and quality settings (D)' }),
    h('span', { class: 'links' }, link('https://williamlodge.com', 'williamlodge.com'), link('https://williamlodge.com/contact.html', 'Ask about an interactive experience')),
  );
  desk.append(scroll, tipbar);

  /* ---------- modes and lazy panels ---------- */
  const slots: Partial<Record<Mode, { panel: Panel; el: HTMLElement }>> = {};
  const pending: Partial<Record<Mode, Promise<void>>> = {};
  let shown: Mode | null = null;

  /* Panels stay in the page once built and are hidden rather than removed: kit controls
     drop their frame jobs and store subscriptions when they leave the document. */
  const addSlot = (mode: Mode, panel: Panel) => {
    const el = h('div', { class: 'slot', 'data-mode': mode, hidden: shown !== mode }, panel.el);
    panels.append(el);
    slots[mode] = { panel, el };
  };

  async function loadPanel(mode: Exclude<Mode, 'quick'>): Promise<void> {
    const { file, factory } = LAZY[mode];
    const load = lazyPanels[file];
    if (!load) throw new Error(`${file} is not part of this build`);
    const build = (await load())[factory];
    if (typeof build !== 'function') throw new Error(`${file} does not export ${factory}`);
    const panel = (build as (c: AppContext) => Panel)(ctx);
    if (disposed) { panel.dispose?.(); return; }
    addSlot(mode, panel);
  }

  function showMessage(text: string, retry?: Mode): void {
    message.replaceChildren(h('p', { text }));
    if (retry) {
      message.append(h('div', { class: 'keys' },
        key({ label: 'Try again', title: 'Try loading this desk again', onPress: () => showMode(retry, true) }),
        key({ label: 'Quick Play', title: 'Go back to Quick Play', onPress: () => store.set('ui.mode', 'quick') }),
      ));
    }
    message.hidden = false;
  }

  function showMode(mode: Mode, force = false): void {
    if (mode === shown && !force) return;
    shown = mode;
    root.dataset.mode = mode;
    for (const m of MODES) { const slot = slots[m.id]; if (slot) slot.el.hidden = m.id !== mode; }
    for (const b of root.querySelectorAll<HTMLElement>('.mode')) b.setAttribute('aria-pressed', String(b.dataset.mode === mode));
    message.hidden = true;
    scroll.scrollTop = 0;
    if (!slots[mode] && mode !== 'quick') {
      const label = MODES.find((m) => m.id === mode)!.label;
      showMessage(`LOADING ${label.toUpperCase()}`);
      pending[mode] ??= loadPanel(mode).then(
        () => { if (shown === mode) { message.hidden = true; syncDrawers(); } },
        (error) => {
          console.warn(`VIBE: the ${label} desk did not load.`, error);
          if (shown === mode) showMessage(`The ${label} desk could not be loaded. Check your connection and try again, or carry on in Quick Play.`, mode);
        },
      ).finally(() => { delete pending[mode]; });
    }
    syncDrawers();
  }

  /* ---------- touch drawers: one group of bays on screen at a time ---------- */
  const mqPortrait = matchMedia('(max-width: 760px)');
  const mqLandscape = matchMedia('(max-height: 520px) and (orientation: landscape)');
  let layout: Layout = 'desk';
  let drawers: { name: string; els: HTMLElement[] }[] = [];
  let navSignature = '';
  const activeDrawer: Partial<Record<Mode, string>> = {};
  const collapseKey = h('button', { type: 'button', class: 'navkey nav-collapse', onclick: () => setCollapsed(root.dataset.collapsed === undefined) });

  function setCollapsed(value: boolean): void {
    if (value) root.dataset.collapsed = ''; else delete root.dataset.collapsed;
    collapseKey.textContent = value ? 'Show' : 'Hide';
    collapseKey.title = value ? 'Show the controls again' : 'Hide the controls and give the stage the whole screen';
    collapseKey.setAttribute('aria-expanded', String(!value));
  }

  /** A panel's bays grouped by their `data-drawer` name. Panels opt in by setting that attribute. */
  function findDrawers(): { name: string; els: HTMLElement[] }[] {
    const slot = shown ? slots[shown] : undefined;
    const bays = slot ? [...slot.el.querySelectorAll<HTMLElement>('[data-drawer]')] : [];
    const found: { name: string; els: HTMLElement[] }[] = [];
    const add = (name: string, el: HTMLElement) => {
      const group = found.find((d) => d.name === name);
      if (group) group.els.push(el); else found.push({ name, els: [el] });
    };
    // A panel that names no drawers (or is still loading) is one drawer and lays itself out.
    if (!bays.length) add(MODES.find((m) => m.id === shown)?.short.toUpperCase() ?? 'DESK', panels);
    for (const bay of bays) add(bay.dataset.drawer!.trim().toUpperCase(), bay);
    add(MORE, more);
    // MORE always sits last so it is in the same place in every mode.
    found.push(...found.splice(found.findIndex((d) => d.name === MORE), 1));
    return found;
  }

  function syncDrawers(): void {
    if (!shown) return;
    for (const d of drawers) for (const el of d.els) el.classList.remove('drawer-off');
    drawers = findDrawers();
    const touch = layout !== 'desk';
    const current = drawers.find((d) => d.name === activeDrawer[shown!]) ?? drawers[0];
    if (touch) for (const d of drawers) for (const el of d.els) el.classList.toggle('drawer-off', d !== current);
    const signature = `${shown}:${drawers.map((d) => d.name).join('|')}`;
    if (signature !== navSignature) {
      navSignature = signature;
      nav.replaceChildren(...drawers.map((d) => h('button', {
        type: 'button', class: 'navkey', 'data-drawer': d.name, title: `Show the ${d.name} controls`,
        onclick: () => {
          // Pressing the open drawer's key again folds it away.
          const same = activeDrawer[shown!] === d.name || (!activeDrawer[shown!] && d === drawers[0]);
          setCollapsed(same && root.dataset.collapsed === undefined);
          activeDrawer[shown!] = d.name;
          scroll.scrollTop = 0;
          syncDrawers();
        },
      }, d.name)), collapseKey);
    }
    for (const b of nav.querySelectorAll<HTMLElement>('[data-drawer]')) b.setAttribute('aria-pressed', String(b.dataset.drawer === current.name));
  }

  function syncLayout(): void {
    layout = mqLandscape.matches ? 'landscape' : mqPortrait.matches ? 'portrait' : 'desk';
    root.dataset.layout = layout;
    syncDrawers();
  }
  mqPortrait.addEventListener('change', syncLayout, on);
  mqLandscape.addEventListener('change', syncLayout, on);

  /* ---------- presentation mode ---------- */
  let presenting = false;
  function setPresent(value: boolean): void {
    if (value === presenting) return;
    presenting = value;
    if (value) {
      root.dataset.present = '';
      // Real fullscreen where the browser allows it; the layout works without it.
      document.documentElement.requestFullscreen?.().catch(() => undefined);
      exitKey.focus();
    } else {
      delete root.dataset.present;
      if (document.fullscreenElement) void document.exitFullscreen?.().catch(() => undefined);
      (layout === 'desk' ? presentKey : nav.querySelector<HTMLElement>('button'))?.focus();
    }
  }
  // The browser's own Escape leaves fullscreen without a key event reaching the page.
  document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement) setPresent(false); }, on);

  /* ---------- keyboard shortcuts ---------- */
  const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
  const isControl = (t: EventTarget | null) => t instanceof HTMLElement && !!t.closest('button,a,[role="slider"],[role="separator"],summary');
  let fogHeld = false;
  const releaseFog = () => { if (fogHeld) { fogHeld = false; fog(ctx, false); } };

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (overlays.closeTop()) return;
      if (presenting) setPresent(false);
      else if (store.state.ui.diagnostics) store.set('ui.diagnostics', false);
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey || typing(e.target)) return;
    if (overlays.modalOpen) {
      if (e.key === '?' && overlays.topId === 'help') overlays.toggleHelp();
      // BLACKOUT and FX OFF work over Help and the LED board too. Not over the start screen:
      // nothing is running yet, and a stray key there should not black the room out.
      else if (!e.repeat && overlays.topId !== 'gate') {
        const safety = e.key.toLowerCase();
        if (safety === 'b') toggleBlackout(ctx);
        else if (safety === 'x') store.set('master.fxOff', !store.state.master.fxOff);
      }
      return;
    }
    const k = e.key.toLowerCase();
    if (k === ' ') {
      // On a focused control Space belongs to that control.
      if (isControl(e.target)) return;
      e.preventDefault();
      ctx.show?.go?.();
    } else if (k === 'g') {
      if (!e.repeat && !fogHeld) { fogHeld = true; fog(ctx, true); }
    } else if (e.repeat) {
      return;
    } else if (k === 'b') toggleBlackout(ctx);
    else if (k === 'x') store.set('master.fxOff', !store.state.master.fxOff);
    else if (k === 'f') setPresent(!presenting);
    else if (k === '1' || k === '2' || k === '3') store.set('ui.mode', MODES[Number(k) - 1].id);
    else if (k === 'c') nextCamera(ctx);
    else if (k === 'm') toggleMusic(ctx);
    else if (k === 'd') store.set('ui.diagnostics', !store.state.ui.diagnostics);
    else if (k === '?') overlays.toggleHelp();
  }, on);
  window.addEventListener('keyup', (e) => { if (e.key.toLowerCase() === 'g') releaseFog(); }, on);
  window.addEventListener('blur', releaseFog, on);

  /* ---------- hint bar: describe the control under the pointer or focus ---------- */
  const describe = (target: EventTarget | null) => {
    const el = target instanceof Element ? target.closest<HTMLElement>('[title],[data-tip],[aria-label][role="slider"]') : null;
    const text = el ? el.title || el.dataset.tip || el.getAttribute('aria-label') || '' : '';
    tipText.textContent = store.state.ui.tips ? text || DEFAULT_TIP : '';
  };
  root.addEventListener('pointerover', (e) => describe(e.target), on);
  root.addEventListener('focusin', (e) => describe(e.target), on);

  /* ---------- haptics: a short tick on key presses, where the device has a motor ---------- */
  root.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'touch' || store.state.quality.reducedMotion) return;
    if (e.target instanceof Element && e.target.closest('button')) navigator.vibrate?.(8);
  }, on);

  /* ---------- store ---------- */
  const unsubscribe = store.subscribe((state, path) => {
    if (path === '*' || path === 'ui.mode') showMode(state.ui.mode);
    if (path === '*' || path === 'ui.diagnostics') overlays.refresh();
    if (path === '*' || path === 'ui.tips') { root.toggleAttribute('data-tips', state.ui.tips); describe(null); }
  });

  /* ---------- readouts, refreshed about five times a second ---------- */
  const write = (node: HTMLElement, text: string) => { if (node.textContent !== text) node.textContent = text; };
  const AUDIO_WORD: Record<string, string> = { idle: 'OFF', running: 'LIVE', suspended: 'PAUSED', unsupported: 'NONE' };
  function refresh(): void {
    const stats = ctx.stage?.stats;
    const bpm = ctx.audio?.frame?.bpm ?? 0;
    write(roFps.value, stats ? String(Math.round(stats.fps)) : '--');
    write(roFix.value, ctx.lighting ? String(ctx.lighting.activeFixtures) : '--');
    write(roBpm.value, bpm > 0 ? bpm.toFixed(1) : '--');
    write(roAudio.value, AUDIO_WORD[ctx.audio?.status ?? 'unsupported'] ?? 'NONE');
    const s = store.state;
    const preset = ctx.show?.presets?.find((p) => p.id === ctx.show.activePreset)?.name;
    write(hudLeft, `CAM · ${CAMERA_LABELS[s.camera.view].toUpperCase()}\nPRESET · ${(preset ?? 'CUSTOM').toUpperCase()}`);
    const cue = ctx.show && ctx.show.current >= 0 ? `Q ${ctx.show.cues[ctx.show.current]?.number ?? ctx.show.current + 1} · ${ctx.show.status.toUpperCase()}` : 'NO CUE';
    write(hudRight, `${s.master.blackout ? 'BLACKOUT' : s.master.fxOff ? 'FX OFF' : cue}\nHAZE ${Math.round((ctx.env?.haze ?? s.atmos.haze) * 100)}%`);
    overlays.refresh();
    // A panel may add or rename drawers after it is built; keep the drawer keys in step.
    if (layout !== 'desk') syncDrawers();
  }

  /* ---------- go ---------- */
  addSlot('quick', buildQuick(ctx));
  root.toggleAttribute('data-tips', store.state.ui.tips);
  setCollapsed(false);
  syncLayout();
  showMode(store.state.ui.mode);
  overlays.openGate();

  let sinceRefresh = 1;
  return {
    update(dt) {
      sinceRefresh += dt;
      if (sinceRefresh >= 0.2) { sinceRefresh = 0; refresh(); }
      if (shown) slots[shown]?.panel.update?.();
    },
    dispose() {
      disposed = true;
      listeners.abort();
      unsubscribe();
      releaseFog();
      window.removeEventListener('vibe:ledboard', onBoardRequest);
      overlays.dispose();
      for (const slot of Object.values(slots)) slot.panel.dispose?.();
      rail.replaceChildren();
      stageOverlay.replaceChildren();
      desk.replaceChildren();
      divider.remove();
      nav.remove();
      for (const name of ['layout', 'mode', 'present', 'collapsed', 'tips']) delete root.dataset[name];
      root.style.removeProperty('--desk-h');
    },
  };
}
