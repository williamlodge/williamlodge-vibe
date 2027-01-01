/* The DJ surface: DECK A | MIXER | DECK B. On narrower desks one deck shows at a time,
   chosen from a rail that also carries PLAY and CUE for both decks; in phone landscape
   the mixer gets the full width. */
import './dj.css';
import type { AppContext, AudioAPI, Panel } from '../core/contracts';
import { h, key } from './kit';
import { setLit } from './dj/controls';
import { deckUi } from './dj/deck';
import { mixerUi } from './dj/mixer';

type Layout = 'wide' | 'mid' | 'land' | 'narrow';

export function buildDj(ctx: AppContext): Panel {
  const decks = [deckUi(ctx, 0), deckUi(ctx, 1)] as const;
  const mixer = mixerUi(ctx);

  /* ---- deck rail: which deck (or the mixer) is showing, plus transport for both ---- */
  let layout: Layout = 'wide';
  let deckShown: 0 | 1 = 0;
  let mixerShown = true; // only consulted in phone landscape, where the mixer is a view of its own
  const tab = (label: string, title: string, pick: () => void) => {
    const btn = key({ label, title, class: 'dj-tab', onPress: () => { pick(); applyView(); } });
    btn.setAttribute('aria-pressed', 'false');
    return btn;
  };
  const tabs = [
    tab('Deck A', 'Show deck A', () => { deckShown = 0; mixerShown = false; }),
    tab('Deck B', 'Show deck B', () => { deckShown = 1; mixerShown = false; }),
  ];
  const mixerTab = tab('Mixer', 'Show the mixer', () => { mixerShown = true; });
  const mini = (index: 0 | 1) => {
    const name = index === 0 ? 'A' : 'B';
    const play = key({ label: 'Play', shortcut: index === 0 ? 'Q' : 'P', onPress: decks[index].toggle });
    const cue = key({ label: 'Cue', color: 'var(--cue)', shortcut: index === 0 ? 'W' : 'O', onPress: decks[index].cue });
    play.setAttribute('aria-label', `Play or pause deck ${name}`);
    play.setAttribute('aria-pressed', 'false');
    cue.setAttribute('aria-label', `Cue deck ${name}`);
    return { play, cue };
  };
  const minis = [mini(0), mini(1)] as const;
  const rail = h('nav', { class: 'dj-rail', 'aria-label': 'Decks' },
    h('div', { class: 'dj-railgroup' }, tabs[0], minis[0].play, minis[0].cue),
    mixerTab,
    h('div', { class: 'dj-railgroup' }, tabs[1], minis[1].play, minis[1].cue),
  );

  const unavailable = h('p', { class: 'dj-off', role: 'status', text: 'Audio is not available in this browser, so the decks are switched off.' });
  const el = h('div', { class: 'dj', 'data-layout': layout, 'data-audio': 'on' },
    rail,
    h('div', { class: 'dj-main' }, decks[0].el, mixer.el, decks[1].el),
    h('footer', { class: 'dj-foot' },
      h('span', { text: 'Your files stay in this browser. Nothing is uploaded.' }),
      h('span', { class: 'dj-keyshelp', text: 'Q play A · W cue A · P play B · O cue B · Alt + arrows crossfade' }),
    ),
    unavailable,
  );

  /* ---- layout follows the panel's own width, since the shell decides how big the desk is ---- */
  let sizeGen = 0; // bumped whenever a canvas may have changed size; the displays refit when they see it move
  function applyView(): void {
    const deckVisible = layout !== 'land' || !mixerShown;
    el.dataset.deck = deckShown === 0 ? 'a' : 'b';
    el.dataset.view = deckVisible ? 'deck' : 'mixer';
    setLit(tabs[0], deckVisible && deckShown === 0);
    setLit(tabs[1], deckVisible && deckShown === 1);
    setLit(mixerTab, !deckVisible);
    sizeGen++;
  }
  function applyLayout(): void {
    const width = el.clientWidth;
    if (width === 0) return; // not on screen yet
    const next: Layout = width >= 1240 ? 'wide' : window.innerHeight <= 520 && width >= 560 ? 'land' : width >= 1000 ? 'mid' : 'narrow';
    if (next !== layout) { layout = next; el.dataset.layout = next; applyView(); }
  }
  const watcher = new ResizeObserver(() => { applyLayout(); sizeGen++; });
  watcher.observe(el);
  for (const canvas of el.querySelectorAll('canvas')) watcher.observe(canvas);
  applyView();

  /* ---- keyboard ---- */
  const listeners = new AbortController();
  const typing = (target: EventTarget | null): boolean =>
    target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));
  window.addEventListener('keydown', (e) => {
    // Only while the panel is actually on screen, and never while someone is typing.
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || el.offsetParent === null || el.dataset.audio === 'off' || typing(e.target)) return;
    if (e.altKey) {
      const by = e.key === 'ArrowLeft' ? -0.05 : e.key === 'ArrowRight' ? 0.05 : 0;
      if (by === 0) return;
      // Alt with an arrow is also browser back and forward, and the focused control's own step.
      e.preventDefault();
      e.stopPropagation();
      mixer.nudgeCrossfader(by);
      return;
    }
    if (e.shiftKey || e.repeat) return;
    const k = e.key.toLowerCase();
    if (k === 'q') decks[0].toggle();
    else if (k === 'w') decks[0].cue();
    else if (k === 'p') decks[1].toggle();
    else if (k === 'o') decks[1].cue();
    else return;
    e.preventDefault();
  }, { capture: true, signal: listeners.signal });
  // The pixel ratio can change without the panel resizing (zoom, or a move to another screen).
  window.addEventListener('resize', () => { applyLayout(); sizeGen++; }, { signal: listeners.signal });
  // A file dropped beside a deck must not make the browser open it and leave the app.
  const swallow = (e: DragEvent) => { if (e.dataTransfer && Array.prototype.includes.call(e.dataTransfer.types, 'Files')) e.preventDefault(); };
  el.addEventListener('dragover', swallow);
  el.addEventListener('drop', swallow);

  let audioOk = true;
  return {
    el,
    update() {
      const audio = ctx.audio as AudioAPI | undefined;
      const ok = !!audio && audio.status !== 'unsupported';
      if (ok !== audioOk) { audioOk = ok; el.dataset.audio = ok ? 'on' : 'off'; sizeGen++; }
      if (!audio || !ok) return;

      const now = performance.now();
      const lessMotion = ctx.store.state.quality.reducedMotion;
      const deckVisible = layout !== 'land' || !mixerShown;
      for (let i = 0; i < 2; i++) {
        if (deckVisible && (layout === 'wide' || deckShown === i)) decks[i].update(now, sizeGen, lessMotion);
        setLit(minis[i].play, audio.decks[i].info.playing);
      }
      mixer.update(now);
    },
    dispose() {
      watcher.disconnect();
      listeners.abort();
      decks[0].dispose();
      decks[1].dispose();
    },
  };
}
