/* DMX: the patch and a live view of the simulated universe. Display only. */
import type { AppContext, DmxFixtureView } from '../../core/contracts';
import { bay, h, well } from '../kit';
import { throttle, type Page, type View } from './common';

const COLS = 32, ROWS = 16;             // 512 cells
const pad3 = (n: number): string => String(n).padStart(3, '0');

export function dmxPage(ctx: AppContext, _view: View): Page {
  let selected = -1;                    // index into the patch
  let patchCount = -1;

  /* ---- patch table ---- */
  const rows = h('tbody');
  const table = h('table', { class: 'pr-table pr-patch' },
    h('thead', {}, h('tr', {}, ...['Fixture', 'Uni', 'Address', 'Ch'].map((text) => h('th', { scope: 'col', text })))), rows);
  const patchNote = h('span', { class: 'n' });
  const patchBay = bay('Patch', '', well('pr-scroll', table));
  patchBay.querySelector('header .n')!.replaceWith(patchNote);

  /* ---- universe grid ---- */
  const canvas = h('canvas', { class: 'pr-universe', role: 'img', 'aria-label': 'Live levels of all 512 DMX channels' });
  const g = canvas.getContext('2d');
  const gridBay = bay('Universe 1', '512 CHANNELS', well('pr-gridwell', canvas),
    h('p', { class: 'pr-note', text: 'Simulation only. Nothing is sent to DMX hardware.' }));

  /* ---- selected fixture channels ---- */
  const channelList = h('div', { class: 'pr-channels' });
  const channelNote = h('span', { class: 'n' });
  const channelBay = bay('Channels', '', well('pr-scroll', channelList));
  channelBay.querySelector('header .n')!.replaceWith(channelNote);
  let bars: HTMLElement[] = [];
  let values: HTMLElement[] = [];
  const shown = new Int16Array(512);    // last value painted per channel row, -1 = not yet

  const el = h('div', {}, patchBay, gridBay, channelBay);

  function buildPatch(patch: DmxFixtureView[]): void {
    patchCount = patch.length;
    patchNote.textContent = `${patch.length} FIXTURES`;
    rows.replaceChildren(...patch.map((f, i) => {
      const pick = h('button', { class: 'pr-rowkey', type: 'button', 'aria-pressed': 'false', text: f.label, onclick: () => select(i) });
      return h('tr', { onclick: (e: Event) => { if (e.target !== pick) select(i); } },
        h('td', {}, pick), h('td', { text: String(f.universe) }),
        h('td', { text: `${pad3(f.address)}-${pad3(f.address + f.channels - 1)}` }), h('td', { text: String(f.channels) }));
    }));
    select(Math.min(Math.max(selected, 0), patch.length - 1));
  }

  function select(i: number): void {
    selected = i;
    const f = ctx.lighting?.patch?.[i];
    Array.from(rows.children).forEach((row, n) => {
      row.classList.toggle('sel', n === i);
      row.querySelector('button')?.setAttribute('aria-pressed', String(n === i));
    });
    bars = [];
    values = [];
    shown.fill(-1);
    channelList.replaceChildren();
    channelNote.textContent = f ? `${f.label.toUpperCase()} @ ${pad3(f.address)}` : 'NO FIXTURE';
    if (!f) return;
    for (let c = 0; c < f.channels; c++) {
      const bar = h('i');
      const value = h('span', { class: 'val', text: '000' });
      bars.push(bar);
      values.push(value);
      channelList.append(h('div', { class: 'pr-ch' },
        h('span', { class: 'pr-chn', text: pad3(f.address + c) }), h('span', { class: 'lbl', text: f.names[c] ?? `Ch ${c + 1}` }),
        h('span', { class: 'pr-chbar' }, bar), value));
    }
  }

  // Match the canvas bitmap to its box so cells stay crisp on any display.
  const resize = new ResizeObserver(() => {
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.round(canvas.clientWidth * ratio));
    canvas.height = Math.max(1, Math.round(canvas.clientHeight * ratio));
  });
  resize.observe(canvas);

  function drawGrid(universe: Uint8Array, f: DmxFixtureView | undefined): void {
    if (!g || canvas.width < 2) return;
    const cw = canvas.width / COLS, ch = canvas.height / ROWS;
    const first = f ? f.address - 1 : -1, last = f ? first + f.channels : -1;
    g.fillStyle = '#0a0b0d';
    g.fillRect(0, 0, canvas.width, canvas.height);
    for (let i = 0; i < 512; i++) {
      const x = (i % COLS) * cw, y = Math.floor(i / COLS) * ch;
      const inFixture = i >= first && i < last;
      g.fillStyle = inFixture ? '#2b2414' : '#15171a';
      g.fillRect(x + 1, y + 1, cw - 2, ch - 2);
      const level = universe[i] / 255;
      if (level > 0) {
        // Each cell is a small bar meter: height shows the level.
        g.fillStyle = inFixture ? '#ffb23e' : '#78e7ff';
        const bar = Math.max(1, (ch - 2) * level);
        g.fillRect(x + 1, y + ch - 1 - bar, cw - 2, bar);
      }
    }
  }

  const refresh = throttle(8, () => {
    const lighting = ctx.lighting;
    const patch = lighting?.patch;
    const universe = lighting?.universe;
    if (!patch || !universe) { patchNote.textContent = 'NO LIGHTING ENGINE'; return; }
    if (patch.length !== patchCount) buildPatch(patch);
    const f = patch[selected];
    drawGrid(universe, f);
    if (!f) return;
    for (let c = 0; c < bars.length; c++) {
      const v = universe[f.address - 1 + c] ?? 0;
      if (v === shown[c]) continue;
      shown[c] = v;
      bars[c].style.width = `${(v / 255) * 100}%`;
      values[c].textContent = pad3(v);
    }
  });

  return { el, update: refresh, dispose: () => resize.disconnect() };
}
