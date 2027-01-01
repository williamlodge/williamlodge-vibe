/* CUES: show control. Hardware keys, the cue stack with inline editing, and a timeline. */
import type { AppContext, Cue } from '../../core/contracts';
import { bay, h, key, well } from '../kit';
import { confirmKey, type Page, type View } from './common';

const TRIGGERS: Cue['trigger'][] = ['manual', 'follow', 'audio'];
const TIMES = ['fadeIn', 'fadeOut', 'delay', 'hold'] as const;
const MAX_SECONDS = 600;
const MIN_BLOCK = 0.5; // a cue with no fade or hold still gets a sliver of timeline
const secs = (v: number): string => (Number.isFinite(v) ? v : 0).toFixed(1);

export function cuesPage(ctx: AppContext, view: View): Page {
  const show = () => ctx.show;
  let selectedId = '';
  let dirty = false;        // the list needs drawing again; done on the next frame
  let signature = '';
  let lastCurrent = -2, lastCount = -1, lastStatus = '', lastProgress = -1, lastHead = -1;
  // Timeline geometry in seconds, rebuilt with the list.
  let starts = new Float32Array(0), fades = new Float32Array(0), total = 1;

  const indexOfSelected = (): number => (show()?.cues ?? []).findIndex((c) => c.id === selectedId);
  const onSelected = (fn: (index: number) => void) => () => { const i = indexOfSelected(); if (i >= 0) fn(i); };

  /* ---- hardware keys ---- */
  const clear = confirmKey({ label: 'Clear', title: 'Clear the whole cue stack: press twice', onConfirm: () => show()?.clear?.() });
  const keys = h('div', { class: 'pr-cuekeys' },
    key({ label: 'GO', class: 'go', title: 'Run the next cue', onPress: () => show()?.go?.() }),
    key({ label: 'Back', title: 'Return to the previous cue', onPress: () => show()?.back?.() }),
    key({ label: 'Hold', color: 'var(--cue)', title: 'Pause the running fade', onPress: () => show()?.hold?.(), active: () => show()?.status === 'paused' }),
    key({ label: 'Stop', color: 'var(--stop)', title: 'Stop the running cue where it is', onPress: () => show()?.stop?.() }),
    key({ label: 'Blackout', color: 'var(--stop)', title: 'All light off', onPress: () => show()?.blackout?.(!view.state.master.blackout), active: () => view.state.master.blackout }),
    key({ label: 'Restore', title: 'Leave blackout and return to the last look', onPress: () => show()?.restore?.() }),
    key({ label: 'Record', color: 'var(--stop)', title: 'Store the current look as a new cue', onPress: () => { const cue = show()?.record?.(); if (cue) selectedId = cue.id; dirty = true; }, active: () => !!show()?.recordArmed }),
    key({ label: 'Update', title: 'Store the current look into the live cue', onPress: () => show()?.updateCue?.() }),
    clear.el,
    key({ label: 'Replay show', color: 'var(--go)', title: 'Run the whole stack from the first cue', onPress: () => show()?.replay?.() }));

  /* ---- status and progress ---- */
  const statusText = h('span', { class: 'val pr-cuestatus', role: 'status' });
  const progressFill = h('i');
  const progress = h('div', { class: 'pr-progress', role: 'progressbar', 'aria-label': 'Fade progress', 'aria-valuemin': 0, 'aria-valuemax': 100 }, progressFill);

  /* ---- cue stack ---- */
  const body = h('tbody');
  const table = h('table', { class: 'pr-table pr-stack' },
    h('thead', {}, h('tr', {}, ...['No', 'Name', 'In', 'Out', 'Delay', 'Hold', 'Next'].map((text) => h('th', { scope: 'col', text })))), body);
  const empty = h('p', { class: 'pr-note pr-empty', text: 'No cues yet. Set a look, then press RECORD.' });
  const count = h('span', { class: 'n' });

  const actions = [
    key({ label: 'Go to', color: 'var(--go)', title: 'Run the selected cue now', onPress: onSelected((i) => show()?.goTo?.(i)) }),
    key({ label: 'Duplicate', title: 'Copy the selected cue', onPress: onSelected((i) => show()?.duplicate?.(i)) }),
    key({ label: 'Move up', title: 'Move the selected cue earlier', onPress: onSelected((i) => { if (i > 0) show()?.reorder?.(i, i - 1); }) }),
    key({ label: 'Move down', title: 'Move the selected cue later', onPress: onSelected((i) => { if (i < (show()?.cues.length ?? 0) - 1) show()?.reorder?.(i, i + 1); }) }),
    key({ label: 'Delete', color: 'var(--stop)', title: 'Delete the selected cue', onPress: onSelected((i) => {
      const cues = show()?.cues ?? [];
      selectedId = (cues[i + 1] ?? cues[i - 1])?.id ?? '';
      show()?.remove?.(i);
      dirty = true;
    }) }),
  ];

  /* ---- timeline ---- */
  const blocks = h('div', { class: 'pr-blocks' });
  const head = h('i', { class: 'pr-playhead' });
  const timeline = well('pr-timeline', blocks, head);
  timeline.setAttribute('role', 'img');
  timeline.setAttribute('aria-label', 'Timeline of the cue stack');

  const stackBay = bay('Cue stack', '', h('div', { class: 'pr-cuebar' }, statusText, progress), well('pr-scroll pr-stackwell', table, empty),
    h('div', { class: 'pr-cueactions' }, ...actions), timeline);
  stackBay.querySelector('header .n')!.replaceWith(count);

  const el = h('div', {}, bay('Show control', 'PLAYBACK', keys), stackBay);

  function select(id: string): void {
    if (id === selectedId) return;
    selectedId = id;
    dirty = true;
  }

  function editRow(index: number, cue: Cue): HTMLElement[] {
    const commit = (changes: Partial<Omit<Cue, 'id' | 'scene'>>) => show()?.edit?.(index, changes);
    const number = (field: 'number' | (typeof TIMES)[number], label: string, max: number, step: number) => {
      const input = h('input', { class: 'txt', type: 'number', min: 0, max, step, inputmode: 'decimal', 'aria-label': label, 'data-field': field });
      input.value = field === 'number' ? String(cue.number) : secs(cue[field]);
      input.addEventListener('change', () => {
        const v = Math.min(max, Math.max(0, Number(input.value)));
        // An empty or unreadable entry puts the old value back instead of storing zero.
        if (input.value.trim() !== '' && Number.isFinite(v)) commit({ [field]: v });
        else input.value = field === 'number' ? String(cue.number) : secs(cue[field]);
      });
      return h('td', {}, input);
    };
    const name = h('input', { class: 'txt', type: 'text', maxlength: 60, autocomplete: 'off', spellcheck: 'false', 'aria-label': 'Cue name', 'data-field': 'name' });
    name.value = cue.name;
    name.addEventListener('change', () => commit({ name: name.value.slice(0, 60) }));
    const trigger = h('select', { class: 'sel', 'aria-label': 'How the next cue starts', 'data-field': 'trigger' },
      ...TRIGGERS.map((value) => h('option', { value, text: value.toUpperCase() })));
    trigger.value = cue.trigger;
    trigger.addEventListener('change', () => commit({ trigger: trigger.value as Cue['trigger'] }));
    return [number('number', 'Cue number', 9999, 0.1), h('td', {}, name),
      number('fadeIn', 'Fade in, seconds', MAX_SECONDS, 0.1), number('fadeOut', 'Fade out, seconds', MAX_SECONDS, 0.1),
      number('delay', 'Delay, seconds', MAX_SECONDS, 0.1), number('hold', 'Hold, seconds', MAX_SECONDS, 0.1), h('td', {}, trigger)];
  }

  function readRow(cue: Cue): HTMLElement[] {
    return [
      h('td', {}, h('button', { class: 'pr-rowkey', type: 'button', 'aria-pressed': 'false', title: 'Select this cue to edit it', text: String(cue.number), onclick: () => select(cue.id) })),
      h('td', { class: 'pr-cuename', text: cue.name }),
      ...TIMES.map((field) => h('td', { text: secs(cue[field]) })),
      h('td', { text: cue.trigger.toUpperCase() }),
    ];
  }

  /* Draw the list again only if something in it changed; the live and next marks are
     cheap and always refreshed. Names are set with textContent or .value only. */
  function render(): void {
    const cues = show()?.cues ?? [];
    if (selectedId && !cues.some((c) => c.id === selectedId)) selectedId = '';
    const next = `${selectedId}|${cues.map((c) => `${c.id},${c.number},${c.name},${c.fadeIn},${c.fadeOut},${c.delay},${c.hold},${c.trigger}`).join(';')}`;
    if (next !== signature) {
      signature = next;
      // Keep the caret in the field being edited when the row is drawn again.
      const focused = body.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.field : undefined;
      body.replaceChildren(...cues.map((cue, i) => {
        const chosen = cue.id === selectedId;
        return h('tr', { class: chosen ? 'sel' : '', onclick: (e: Event) => { if (!(e.target as HTMLElement).closest('input,select,button')) select(cue.id); } },
          ...(chosen ? editRow(i, cue) : readRow(cue)));
      }));
      if (focused) {
        const field = body.querySelector<HTMLElement>(`[data-field="${focused}"]`);
        field?.focus();
        if (field instanceof HTMLInputElement) field.select(); // as a Tab into the field would
      }
      empty.hidden = cues.length > 0;
      table.hidden = cues.length === 0;
      count.textContent = `${cues.length} CUE${cues.length === 1 ? '' : 'S'}`;
      for (const action of actions) action.disabled = !selectedId;

      starts = new Float32Array(cues.length);
      fades = new Float32Array(cues.length);
      total = 0;
      cues.forEach((cue, i) => { starts[i] = total; fades[i] = Math.max(0, cue.fadeIn); total += Math.max(MIN_BLOCK, fades[i] + Math.max(0, cue.hold)); });
      blocks.replaceChildren(...cues.map((cue, i) => {
        const length = Math.max(MIN_BLOCK, fades[i] + Math.max(0, cue.hold));
        const fade = h('i');
        fade.style.width = `${(fades[i] / length) * 100}%`;
        const block = h('div', { class: 'pr-block' }, fade, h('span', { text: String(cue.number) }));
        block.style.flexGrow = String(length);
        return block;
      }));
      lastHead = -1;
    }
    const current = show()?.current ?? -1;
    Array.from(body.children).forEach((row, i) => { row.classList.toggle('live', i === current); row.classList.toggle('next', i === current + 1); });
    Array.from(blocks.children).forEach((block, i) => { block.classList.toggle('live', i === current); block.classList.toggle('next', i === current + 1); });
    lastCurrent = current;
    lastCount = cues.length;
  }

  function paintStatus(current: number, status: string): void {
    const cue = show()?.cues[current];
    statusText.textContent = !show() ? 'NO SHOW ENGINE' : cue ? `${status.toUpperCase()} / CUE ${cue.number} ${cue.name}` : `${status.toUpperCase()} / NO CUE LIVE`;
    lastStatus = status;
  }

  const off = show()?.onChange?.(() => { dirty = true; });
  render();
  paintStatus(show()?.current ?? -1, show()?.status ?? 'idle');

  return {
    el,
    update() {
      const s = show();
      const current = s?.current ?? -1;
      const status = s?.status ?? 'idle';
      if (dirty || current !== lastCurrent || (s?.cues.length ?? 0) !== lastCount) {
        dirty = false;
        render();
        lastStatus = '';
      }
      if (status !== lastStatus) paintStatus(current, status);

      // Progress: the running fade, or a full bar once a cue has landed.
      const p = status === 'idle' || status === 'holding' ? (current >= 0 ? 1 : 0) : Math.min(1, Math.max(0, s?.progress ?? 0));
      if (Math.abs(p - lastProgress) > 0.002) {
        lastProgress = p;
        progressFill.style.width = `${p * 100}%`;
        progress.setAttribute('aria-valuenow', String(Math.round(p * 100)));
      }
      const at = current >= 0 && current < starts.length ? (starts[current] + fades[current] * (status === 'delay' ? 0 : p)) / total : 0;
      if (Math.abs(at - lastHead) > 0.0005) {
        lastHead = at;
        head.style.left = `${at * 100}%`;
        head.hidden = current < 0;
      }
    },
    dispose() { off?.(); clear.dispose(); },
  };
}
