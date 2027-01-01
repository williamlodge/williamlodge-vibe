/* Production mode: the deep desk. A tab strip of console pages, one showing at a time.
   Each page lives in src/ui/production/ and is built the first time it is opened. */
import './production.css';
import type { AppContext, Panel } from '../core/contracts';
import { h } from './kit';
import { View, type Page, type PageFactory } from './production/common';
import { fixturesPage } from './production/fixtures';
import { dmxPage } from './production/dmx';
import { ballPage } from './production/ball';
import { atmosPage } from './production/atmos';
import { ledPage } from './production/led';
import { reactPage } from './production/react';
import { cuesPage } from './production/cues';
import { filesPage } from './production/files';
import { cameraPage } from './production/camera';
import { settingsPage } from './production/settings';

const PAGES: { id: string; label: string; build: PageFactory }[] = [
  { id: 'fixtures', label: 'Fixtures', build: fixturesPage },
  { id: 'dmx', label: 'DMX', build: dmxPage },
  { id: 'ball', label: 'Mirror ball', build: ballPage },
  { id: 'atmos', label: 'Atmosphere', build: atmosPage },
  { id: 'led', label: 'LED', build: ledPage },
  { id: 'react', label: 'React', build: reactPage },
  { id: 'cues', label: 'Cues', build: cuesPage },
  { id: 'files', label: 'Show files', build: filesPage },
  { id: 'camera', label: 'Camera', build: cameraPage },
  { id: 'settings', label: 'Settings', build: settingsPage },
];

/** The page to reopen when the panel is built again (the shell rebuilds it on a mode change). */
let lastPage = 0;

export function buildProduction(ctx: AppContext): Panel {
  const view = new View(ctx.store);
  const built: (Page | null)[] = PAGES.map(() => null);
  let active = -1;

  const tabs = PAGES.map((p, i) => h('button', {
    class: 'pr-tab', type: 'button', role: 'tab', id: `pr-tab-${p.id}`, 'aria-controls': `pr-page-${p.id}`, 'aria-selected': 'false', tabindex: -1,
    onclick: () => show(i),
  }, h('span', { text: p.label })));
  const strip = h('div', { class: 'pr-tabs', role: 'tablist', 'aria-label': 'Production pages', 'aria-orientation': 'vertical' }, ...tabs);
  const body = h('div', { class: 'pr-body' });
  const el = h('div', { class: 'prod' }, strip, body);

  function show(i: number, focus = false): void {
    if (i !== active) {
      if (active >= 0) {
        built[active]!.el.hidden = true;
        tabs[active].setAttribute('aria-selected', 'false');
        tabs[active].tabIndex = -1;
      }
      active = lastPage = i;
      /* Pages stay in the document once built (only hidden), because kit controls stop
         listening to the store when they find themselves detached. */
      if (!built[i]) {
        const page = PAGES[i].build(ctx, view);
        page.el.classList.add('pr-page', `pr-${PAGES[i].id}`);
        page.el.id = `pr-page-${PAGES[i].id}`;
        page.el.setAttribute('role', 'tabpanel');
        page.el.setAttribute('aria-labelledby', tabs[i].id);
        built[i] = page;
        body.append(page.el);
      }
      built[i]!.el.hidden = false;
      tabs[i].setAttribute('aria-selected', 'true');
      tabs[i].tabIndex = 0;
      body.scrollTop = 0;
      // On a phone the strip scrolls sideways: keep the open page's tab in view.
      if (el.classList.contains('pr-narrow')) strip.scrollLeft = tabs[i].offsetLeft - (strip.clientWidth - tabs[i].offsetWidth) / 2;
    }
    if (focus) tabs[i].focus();
  }

  // Arrow keys move along the strip and open the page they land on.
  strip.addEventListener('keydown', (e) => {
    const n = PAGES.length;
    const to = ({ ArrowDown: active + 1, ArrowRight: active + 1, ArrowUp: active - 1, ArrowLeft: active - 1, Home: 0, End: n - 1 } as Record<string, number>)[e.key];
    if (to === undefined) return;
    e.preventDefault();
    show((to + n) % n, true);
  });

  /* The layout follows the panel's own width, not the window's: under about 760px the
     strip runs along the top and each page becomes one column; a little wider than that
     (a 1280px laptop) the densest pages tighten up. */
  const sizer = new ResizeObserver(() => {
    const narrow = el.clientWidth < 760;
    el.classList.toggle('pr-narrow', narrow);
    el.classList.toggle('pr-tight', !narrow && el.clientWidth < 1360);
    strip.setAttribute('aria-orientation', narrow ? 'horizontal' : 'vertical');
  });
  sizer.observe(el);

  show(Math.min(lastPage, PAGES.length - 1));

  return {
    el,
    update() { built[active]?.update?.(performance.now()); },
    dispose() {
      sizer.disconnect();
      for (const page of built) page?.dispose?.();
      view.dispose();
      el.remove();
    },
  };
}
