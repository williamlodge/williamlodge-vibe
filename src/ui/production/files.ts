/* SHOW FILES: save and load shows in this browser, export and import them as JSON files. */
import type { AppContext } from '../../core/contracts';
import { bay, h, key, well } from '../kit';
import { confirmKey, fileKey, statusLine, textField, type Page, type View } from './common';

const MAX_IMPORT_BYTES = 2 * 1024 * 1024;
const MAX_NAME = 60;
const reason = (error: unknown, fallback: string): string => (error instanceof Error && error.message ? error.message : fallback);

export function filesPage(ctx: AppContext, _view: View): Page {
  const status = statusLine();
  const name = textField('Show name', { value: 'My show', max: MAX_NAME, onEnter: () => void save() });
  const list = h('ul', { class: 'pr-shows' });
  const none = h('p', { class: 'pr-note', text: 'No saved shows yet.' });
  const count = h('span', { class: 'n' });
  let confirms: { dispose(): void }[] = [];
  let pendingUrl = '';
  let revokeTimer = 0;
  let gone = false; // set by dispose so late promises do not touch the page

  const cleanName = (): string => name.input.value.trim().slice(0, MAX_NAME);

  async function refresh(): Promise<void> {
    let names: string[] = [];
    try { names = (await ctx.show?.listShows?.()) ?? []; } catch (error) { status.say(reason(error, 'The saved shows could not be read.'), true); }
    if (gone) return;
    for (const c of confirms) c.dispose();
    confirms = [];
    list.replaceChildren(...names.map((show) => {
      const del = confirmKey({ label: 'Delete', title: `Delete ${show}: press twice`, onConfirm: () => void remove(show) });
      confirms.push(del);
      return h('li', {}, h('span', { class: 'pr-showname', text: show }),
        key({ label: 'Load', color: 'var(--go)', title: `Load ${show}`, onPress: () => void load(show) }), del.el);
    }));
    none.hidden = names.length > 0;
    count.textContent = `${names.length} SAVED`;
  }

  async function save(): Promise<void> {
    const show = cleanName();
    if (!show) { status.say('Give the show a name first.', true); return; }
    if (!ctx.show?.saveShow) { status.say('Show control is not available.', true); return; }
    try { await ctx.show.saveShow(show); status.say(`Saved "${show}".`); } catch (error) { status.say(reason(error, 'The show could not be saved.'), true); }
    await refresh();
  }

  async function load(show: string): Promise<void> {
    try {
      const ok = await ctx.show?.loadShow?.(show);
      if (ok) { name.input.value = show; status.say(`Loaded "${show}".`); } else status.say(`"${show}" could not be loaded.`, true);
    } catch (error) { status.say(reason(error, 'The show could not be loaded.'), true); }
  }

  async function remove(show: string): Promise<void> {
    try { await ctx.show?.deleteShow?.(show); status.say(`Deleted "${show}".`); } catch (error) { status.say(reason(error, 'The show could not be deleted.'), true); }
    await refresh();
  }

  function releaseUrl(): void {
    clearTimeout(revokeTimer);
    if (pendingUrl) URL.revokeObjectURL(pendingUrl);
    pendingUrl = '';
  }

  function exportShow(): void {
    const json = ctx.show?.exportJSON?.();
    if (!json) { status.say('There is nothing to export.', true); return; }
    releaseUrl();
    pendingUrl = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
    const file = `${cleanName().replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase() || 'vibe-show'}.json`;
    const link = h('a', { href: pendingUrl, download: file, hidden: true });
    document.body.append(link);
    link.click();
    link.remove();
    // The browser needs the URL for a moment to start the download; then it is released.
    revokeTimer = window.setTimeout(releaseUrl, 2000);
    status.say(`Exported ${file}.`);
  }

  async function importShow(file: File): Promise<void> {
    if (file.size > MAX_IMPORT_BYTES) { status.say('That file is larger than 2 MB, so it was not read.', true); return; }
    if (!ctx.show?.importJSON) { status.say('Show control is not available.', true); return; }
    try {
      const result = ctx.show.importJSON(await file.text());
      if (gone) return;
      if (result.ok) status.say(`Imported ${file.name}.`); else status.say(result.error || 'That file is not a VIBE show.', true);
    } catch (error) { status.say(reason(error, 'That file could not be read.'), true); }
  }

  const saved = bay('Saved shows', '', well('pr-scroll', list, none));
  saved.querySelector('header .n')!.replaceWith(count);

  const el = h('div', {},
    bay('This show', 'IN THIS BROWSER',
      h('div', { class: 'pr-col' },
        name.el,
        h('div', { class: 'pr-pair' }, key({ label: 'Save', color: 'var(--go)', title: 'Save this show in the browser', onPress: () => void save() })),
        status.el,
        h('p', { class: 'pr-note', text: 'Shows are saved in this browser only. Export a file to keep a copy or move it to another device.' }))),
    saved,
    bay('Files', 'JSON',
      h('div', { class: 'pr-col' },
        h('div', { class: 'pr-pair' },
          key({ label: 'Export', title: 'Download this show as a file', onPress: exportShow }),
          fileKey({ label: 'Import', accept: '.json,application/json', title: 'Load a show file, 2 MB at most', onFile: (file) => void importShow(file) })),
        h('p', { class: 'pr-note', text: 'Import replaces the current cue stack. Files are read here and never uploaded.' }))));

  void refresh();
  return { el, dispose() { gone = true; releaseUrl(); for (const c of confirms) c.dispose(); } };
}
