/* Harness for src/show: a real Store, a stand-in for the audio analysis, and plain
   controls for every part of the show API. Open /harness/show.html.
   Query switches: ?handoff=1 (arrive as if from the homepage), ?noaudio=1 (no audio module),
   ?noidb=1 (IndexedDB unavailable), ?manual=1 (frames are stepped by hand through window.harness). */
import { Store } from '../src/core/store';
import { neutralModulation, type AppContext, type AudioAPI, type Cue } from '../src/core/contracts';
import { createShow } from '../src/show';
import { checkPresets } from '../src/show/presets.check';

const query = new URLSearchParams(location.search);
const $ = <T extends HTMLElement>(id: string): T => document.querySelector<T>(`#${id}`)!;
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, text = ''): HTMLElementTagNameMap[K] => {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
};

if (query.has('noidb')) Object.defineProperty(window, 'indexedDB', { value: undefined, configurable: true });

const store = new Store();
// What the homepage hand-off does: a tinted, brighter, hazier room before show control starts.
if (query.has('handoff')) {
  store.set('groups.spots.color', '#ffb23e');
  store.set('master.intensity', 0.42);
  store.set('ball.speed', 0.9);
  store.set('atmos.haze', 0.77);
}

/** Only the part of the audio module show control reads: the beat. */
const beat = { beat: false, beatCount: 0, playing: false };
const ctx = { store, mod: neutralModulation(), env: { haze: 0, lowFog: 0 } } as AppContext;
if (!query.has('noaudio')) ctx.audio = { frame: beat } as unknown as AudioAPI;

const show = createShow(ctx, { keepHandoff: query.has('handoff') });
ctx.show = show;

/* ---------- controls ---------- */

const message = (text: string): void => { $('message').textContent = text; };

for (const preset of show.presets) {
  const button = el('button', preset.name);
  button.title = preset.blurb;
  button.dataset.preset = preset.id;
  button.onclick = () => show.applyPreset(preset.id, Number($<HTMLInputElement>('presetFade').value));
  $('presets').append(button);
}
const problems = checkPresets();
$('presetCheck').textContent = problems.length ? `Preset check FAILED: ${problems.join('; ')}` : 'Preset check passed.';

const actions: [string, () => void][] = [
  ['RECORD', () => { show.record(); }], ['UPDATE', () => show.updateCue()],
  ['GO', () => show.go()], ['BACK', () => show.back()], ['HOLD', () => show.hold()], ['STOP', () => show.stop()],
  ['REPLAY', () => show.replay()], ['CLEAR', () => show.clear()],
  ['BLACKOUT', () => show.blackout(!store.state.master.blackout)], ['RESTORE', () => show.restore()],
];
for (const [label, run] of actions) {
  const button = el('button', label);
  button.dataset.action = label.toLowerCase();
  button.onclick = run;
  $('transport').append(button);
}
$<HTMLInputElement>('includeAudio').onchange = (event) => show.setIncludeAudio((event.target as HTMLInputElement).checked);

function cueRow(cue: Cue, index: number): HTMLTableRowElement {
  const row = el('tr');
  row.classList.toggle('live', index === show.current);
  const cell = (child: HTMLElement) => { const td = el('td'); td.append(child); row.append(td); };
  const field = (key: 'number' | 'name' | 'fadeIn' | 'fadeOut' | 'delay' | 'hold') => {
    const input = el('input');
    input.type = key === 'name' ? 'text' : 'number';
    if (key !== 'name') input.step = 'any';
    input.value = String(cue[key]);
    input.setAttribute('aria-label', `${key} of cue ${cue.number}`);
    input.onchange = () => { show.edit(index, { [key]: key === 'name' ? input.value : Number(input.value) }); renderList(true); };
    cell(input);
  };
  (['number', 'name', 'fadeIn', 'fadeOut', 'delay', 'hold'] as const).forEach(field);
  const trigger = el('select');
  trigger.setAttribute('aria-label', `How the cue after ${cue.number} starts`);
  for (const value of ['manual', 'follow', 'audio'] as const) {
    const option = el('option', value);
    option.selected = cue.trigger === value;
    trigger.append(option);
  }
  trigger.onchange = () => { show.edit(index, { trigger: trigger.value as Cue['trigger'] }); renderList(true); };
  cell(trigger);
  const keys = el('span');
  const key = (label: string, run: () => void) => { const b = el('button', label); b.onclick = run; keys.append(b); };
  key('GO TO', () => show.goTo(index));
  key('UP', () => show.reorder(index, index - 1));
  key('DOWN', () => show.reorder(index, index + 1));
  key('COPY', () => show.duplicate(index));
  key('DELETE', () => show.remove(index));
  cell(keys);
  return row;
}

async function refreshShows(): Promise<void> {
  const names = await show.listShows();
  $('shows').textContent = names.length ? `Saved: ${names.join(', ')}` : 'No saved shows.';
}

function renderList(force = false): void {
  // Do not rebuild the rows under somebody who is typing in one; committing the edit redraws them.
  if (force || !$('cues').contains(document.activeElement) || document.activeElement?.tagName === 'BUTTON') {
    $('cues').replaceChildren(...show.cues.map(cueRow));
  }
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-preset]')) {
    button.setAttribute('aria-pressed', String(button.dataset.preset === show.activePreset));
  }
}
show.onChange(() => renderList());
renderList();
void refreshShows();

const showName = (): string => $<HTMLInputElement>('showName').value;
$('save').onclick = async () => { await show.saveShow(showName()); message('Saved.'); void refreshShows(); };
$('load').onclick = async () => { message((await show.loadShow(showName())) ? 'Loaded.' : 'There is no saved show with that name.'); };
$('delete').onclick = async () => { await show.deleteShow(showName()); message('Deleted.'); void refreshShows(); };
$('export').onclick = () => { $<HTMLTextAreaElement>('exportText').value = show.exportJSON(); };
$('import').onclick = () => {
  const result = show.importJSON($<HTMLTextAreaElement>('importText').value);
  message(result.ok ? 'Imported.' : `Not imported. ${result.error}`);
};

/* ---------- frame loop ---------- */

function draw(): void {
  const s = store.state;
  $('statusLine').textContent = `Status ${show.status} | live cue ${show.current} | progress ${show.progress.toFixed(2)} | `
    + `preset ${show.activePreset || 'none'} | unrecorded changes ${show.recordArmed ? 'yes' : 'no'}`;
  $('bar').querySelector('i')!.style.width = `${show.progress * 100}%`;
  $('dump').textContent = JSON.stringify({
    master: s.master, ball: s.ball, pinspots: s.pinspots,
    groups: Object.fromEntries(Object.entries(s.groups).map(([id, g]) => [id, `${g.color} ${g.intensity.toFixed(3)} ${g.pattern} gobo ${g.gobo}`])),
    fixtures: s.fixtures, atmos: s.atmos,
    led: { mode: s.led.mode, layout: s.led.layout, brightness: s.led.brightness, shader: s.led.shader, messages: s.led.messages, text: s.led.text },
    react: s.react, camera: s.camera,
    mixer: { master: s.mixer.master, crossfader: s.mixer.crossfader }, quality: s.quality, ui: s.ui,
  }, null, 1);
}

let manual = query.has('manual');
let last = performance.now();
const loop = (now: number): void => {
  requestAnimationFrame(loop);
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (!manual) show.update(dt, now / 1000);
  draw();
};
requestAnimationFrame(loop);

/** For the automated checks and the console. */
(window as any).harness = {
  store, show, ctx, beat, checkPresets,
  setManual(on: boolean) { manual = on; },
  /** Advance show control by `seconds` in frames of `frame` seconds. */
  step(seconds: number, frame = 1 / 60) {
    for (let t = 0; t < seconds - 1e-9; t += frame) show.update(Math.min(frame, seconds - t), 0);
  },
};
