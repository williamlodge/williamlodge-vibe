/* One deck of the DJ surface: display, waveforms, jog wheel, transport, hot cues,
   loops, pitch and track loading. It reads `deck.info` every frame and never keeps it. */
import { DEMO_STYLES, type AppContext, type AudioAPI, type Deck, type DemoStyle } from '../../core/contracts';
import { formatTime } from '../../core/util';
import { h, key } from '../kit';
import { rangeCtl, setLit } from './controls';
import { waveView } from './wave';
import { jogWheel } from './jog';

const LOOP_BEATS = [1, 2, 4, 8];
/** How long a hot cue pad has to be held before it clears. */
const HOLD_MS = 550;
const AUDIO_FILE = /\.(mp3|wav|ogg|oga|m4a|aac|flac|opus|weba)$/i;

export interface DeckUi {
  el: HTMLElement;
  /** Transport actions, also used by the keyboard shortcuts and the deck rail. */
  toggle(): void;
  cue(): void;
  update(now: number, sizeGen: number, lessMotion: boolean): void;
  dispose(): void;
}

export function deckUi(ctx: AppContext, index: 0 | 1): DeckUi {
  const name = index === 0 ? 'A' : 'B';

  /** The audio engine, or null when there is none to drive. Looked up each time: it may arrive after the panel is built. */
  const engine = (): AudioAPI | null => {
    const audio = ctx.audio as AudioAPI | undefined;
    return audio && audio.status !== 'unsupported' ? audio : null;
  };
  /** For click and key handlers: wake the audio context inside the gesture, then hand back this deck. */
  const gesture = (): Deck | null => {
    const audio = engine();
    if (!audio) return null;
    if (audio.status !== 'running') void audio.unlock().catch(() => {});
    return audio.decks[index];
  };

  /* ---- display ---- */
  const nameEl = h('div', { class: 'dj-name', role: 'status', 'aria-live': 'polite' });
  const cells = h('div', { class: 'dj-cells' });
  const cell = (legend: string): HTMLElement => {
    const value = h('span', { class: 'val' });
    cells.append(h('div', { class: 'dj-cell' }, h('span', { class: 'lbl', text: legend }), value));
    return value;
  };
  const elapsedEl = cell('Elapsed'), remainEl = cell('Remain'), bpmEl = cell('BPM'), rateEl = cell('Pitch'), loopEl = cell('Loop');
  const display = h('div', { class: 'wellbox dj-disp' }, h('span', { class: 'dj-badge', text: name, 'aria-hidden': 'true' }), nameEl, cells);

  // A short message that takes over the name line, then gives it back.
  let noteText = '', noteUntil = 0;
  const note = (text: string, ms = 2200) => { noteText = text; noteUntil = performance.now() + ms; };

  /* ---- loading ---- */
  async function load(job: (deck: Deck) => Promise<void>): Promise<void> {
    const audio = engine();
    if (!audio) return;
    const deck = audio.decks[index];
    try {
      await audio.unlock();
      await job(deck);
    } catch (error) {
      // The engine normally reports through info.error; this covers a rejection that did not.
      if (!deck.info.error) note(error instanceof Error && error.message ? error.message : 'That track could not be loaded.', 5000);
    }
  }
  function take(file: File | undefined): void {
    if (!file) return;
    const audio = file.type ? file.type.startsWith('audio/') : AUDIO_FILE.test(file.name);
    if (!audio) { note('That is not an audio file.', 4000); return; }
    void load((deck) => deck.loadFile(file));
  }
  const picker = h('input', { type: 'file', accept: 'audio/*', class: 'sr', tabindex: -1, 'aria-hidden': 'true' });
  picker.addEventListener('change', () => { take(picker.files?.[0]); picker.value = ''; });

  const demo = h('select', { class: 'sel dj-demo', 'aria-label': `Load a demo track on deck ${name}`, title: 'Load a built-in demo track' }, h('option', { value: '', text: 'Demo' }));
  for (const style of DEMO_STYLES) demo.append(h('option', { value: style, text: style[0].toUpperCase() + style.slice(1) }));
  demo.addEventListener('change', () => {
    const style = demo.value as DemoStyle | '';
    demo.value = '';
    if (style) void load((deck) => deck.loadDemo(style));
  });

  /* ---- keys ---- */
  const named = (btn: HTMLButtonElement, label: string, pressable = false): HTMLButtonElement => {
    btn.setAttribute('aria-label', label);
    if (pressable) btn.setAttribute('aria-pressed', 'false');
    return btn;
  };
  const toggle = () => { const deck = gesture(); if (deck?.info.loaded) deck.toggle(); };
  const cue = () => { const deck = gesture(); if (deck?.info.loaded) deck.cue(); };

  const playKey = named(key({ label: 'Play', class: 'dj-big', shortcut: index === 0 ? 'Q' : 'P', onPress: toggle }), `Play or pause deck ${name}`, true);
  const cueKey = named(key({ label: 'Cue', class: 'dj-big', color: 'var(--cue)', shortcut: index === 0 ? 'W' : 'O', onPress: cue }), `Cue deck ${name}`, true);
  const syncKey = named(key({
    label: 'Sync', class: 'dj-big', color: 'var(--data)', title: 'Match tempo and beat to the other deck',
    onPress: () => { const deck = gesture(); if (deck?.info.loaded && !deck.sync()) note('No tempo to sync'); },
  }), `Sync deck ${name} to the other deck`);

  const padTimers = [0, 0, 0, 0];
  const pads = [0, 1, 2, 3].map((slot) => {
    const btn = named(key({ label: String(slot + 1), color: 'var(--data)', title: 'Set this point, or jump to it. Shift-click or hold to clear.' }), `Deck ${name} hot cue ${slot + 1}`, true);
    let cleared = false; // the hold already cleared the slot, so the click that follows must do nothing
    const release = () => clearTimeout(padTimers[slot]);
    btn.addEventListener('pointerdown', () => {
      cleared = false;
      release();
      padTimers[slot] = window.setTimeout(() => { cleared = true; engine()?.decks[index].clearHotCue(slot); }, HOLD_MS);
    });
    for (const type of ['pointerup', 'pointercancel', 'pointerleave']) btn.addEventListener(type, release);
    btn.addEventListener('click', (e) => {
      if (cleared) { cleared = false; return; }
      const deck = gesture();
      if (!deck?.info.loaded) return;
      if (e.shiftKey) deck.clearHotCue(slot); else deck.hotCue(slot);
    });
    btn.addEventListener('keydown', (e) => { if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); engine()?.decks[index].clearHotCue(slot); } });
    btn.addEventListener('contextmenu', (e) => e.preventDefault()); // a long press on touch must not open a menu
    return btn;
  });

  const loops = LOOP_BEATS.map((beats) => named(key({
    label: String(beats), title: `Loop ${beats} ${beats === 1 ? 'beat' : 'beats'} from here`,
    onPress: () => { const deck = gesture(); if (deck?.info.loaded) deck.setLoop(beats); },
  }), `Deck ${name} loop ${beats} ${beats === 1 ? 'beat' : 'beats'}`, true));
  const exitKey = named(key({ label: 'Exit', color: 'var(--cue)', title: 'Leave the loop', onPress: () => gesture()?.setLoop(null) }), `Deck ${name} exit loop`);

  const loadKey = named(key({
    label: 'Load', title: 'Choose an audio file from this device',
    onPress: () => { gesture(); picker.click(); },
  }), `Load an audio file on deck ${name}`);
  const ejectKey = named(key({ label: 'Eject', color: 'var(--stop)', title: 'Unload the track', onPress: () => engine()?.decks[index].eject() }), `Eject deck ${name}`);

  // Keys that do nothing without a track are switched off until one is loaded.
  const needTrack = [playKey, cueKey, syncKey, ...pads, ...loops, exitKey, ejectKey];
  for (const btn of needTrack) btn.disabled = true;

  /* ---- waveforms, jog, pitch ---- */
  const waves = waveView(name, (seconds) => gesture()?.seek(seconds));
  const jog = jogWheel(name, (seconds) => { const deck = gesture(); if (deck?.info.loaded) deck.jog(seconds); });
  const pitch = rangeCtl({
    label: `Deck ${name} pitch`, axis: 'y', min: 0.92, max: 1.08, step: 0.001, detent: 1, snap: 0.003, class: 'dj-pitchfader',
    text: (v) => `${v >= 1 ? '+' : '-'}${Math.abs((v - 1) * 100).toFixed(1)} percent`,
    get: () => engine()?.decks[index].info.rate ?? 1,
    set: (v) => engine()?.decks[index].setRate(v),
  });
  pitch.el.title = 'Pitch, plus or minus 8 percent. Double-click for normal speed.';

  const group = (legend: string, cls: string, ...kids: Node[]) =>
    h('div', { class: `dj-group ${cls}`, role: 'group', 'aria-label': `Deck ${name} ${legend.toLowerCase()}` }, h('span', { class: 'lbl', text: legend }), h('div', { class: 'dj-row' }, ...kids));

  const el = h('section', { class: 'bay dj-deck', 'data-deck': name.toLowerCase(), 'aria-label': `Deck ${name}` },
    display,
    h('div', { class: 'wellbox dj-waves' }, waves.overview, waves.zoom),
    h('div', { class: 'dj-lower' },
      h('div', { class: 'dj-jogw' }, jog.el),
      h('div', { class: 'dj-keys' },
        h('div', { class: 'dj-row dj-transport', role: 'group', 'aria-label': `Deck ${name} transport` }, cueKey, playKey, syncKey),
        group('Hot cue', 'dj-pads', ...pads),
        group('Loop', 'dj-loops', ...loops, exitKey),
        h('div', { class: 'dj-row dj-source', role: 'group', 'aria-label': `Deck ${name} track` }, loadKey, demo, ejectKey),
      ),
      h('div', { class: 'dj-pitch' }, h('span', { class: 'lbl', text: '+8' }), pitch.el, h('span', { class: 'lbl', text: '-8' }), h('span', { class: 'lbl', text: 'Pitch' })),
    ),
    h('div', { class: 'dj-dropmsg', 'aria-hidden': 'true', text: `Drop to load on deck ${name}` }),
    picker,
  );

  /* ---- drag and drop ---- */
  const carriesFiles = (e: DragEvent): boolean => !!e.dataTransfer && Array.prototype.includes.call(e.dataTransfer.types, 'Files');
  let depth = 0; // dragenter and dragleave fire for every child, so count them
  el.addEventListener('dragenter', (e) => {
    if (!carriesFiles(e) || !engine()) return;
    e.preventDefault();
    depth++;
    el.classList.add('drop');
  });
  el.addEventListener('dragover', (e) => {
    if (!carriesFiles(e) || !engine()) return;
    e.preventDefault();
    e.dataTransfer!.dropEffect = 'copy';
  });
  el.addEventListener('dragleave', () => { if (depth > 0 && --depth === 0) el.classList.remove('drop'); });
  el.addEventListener('drop', (e) => {
    if (!carriesFiles(e)) return;
    e.preventDefault();
    depth = 0;
    el.classList.remove('drop');
    const files = e.dataTransfer!.files;
    take(Array.prototype.find.call(files, (f: File) => f.type.startsWith('audio/')) ?? files[0]);
  });

  /* ---- what is on screen now, so update() only touches the DOM on a change ---- */
  let shownText = '', shownKind = '', shownLoaded = false;
  let shownElapsed = -1, shownRemain = -1, shownBpm = -1, shownRate = NaN, shownLoop = NaN;

  return {
    el, toggle, cue,
    update(now, sizeGen, lessMotion) {
      const audio = engine();
      if (!audio) return;
      const info = audio.decks[index].info;

      let text: string, kind: string;
      if (now < noteUntil) { text = noteText; kind = 'note'; }
      else if (info.loading) { text = 'Loading'; kind = 'note'; }
      else if (info.error) { text = info.error; kind = 'error'; }
      else if (info.loaded) { text = info.name || 'Untitled'; kind = 'track'; }
      else { text = 'No track loaded'; kind = 'idle'; }
      if (text !== shownText) { shownText = text; nameEl.textContent = text; }
      if (kind !== shownKind) { shownKind = kind; nameEl.dataset.kind = kind; }

      if (info.loaded !== shownLoaded) {
        shownLoaded = info.loaded;
        for (const btn of needTrack) btn.disabled = !info.loaded;
      }

      const elapsed = Math.floor(info.position), remain = Math.floor(Math.max(0, info.duration - info.position));
      if (elapsed !== shownElapsed) { shownElapsed = elapsed; elapsedEl.textContent = formatTime(elapsed); }
      if (remain !== shownRemain) { shownRemain = remain; remainEl.textContent = `-${formatTime(remain)}`; }
      const bpm = Math.round(info.bpm * info.rate * 10);
      if (bpm !== shownBpm) { shownBpm = bpm; bpmEl.textContent = bpm > 0 ? (bpm / 10).toFixed(1) : '---'; }
      const rate = Math.round((info.rate - 1) * 1000);
      if (rate !== shownRate) { shownRate = rate; rateEl.textContent = `${rate > 0 ? '+' : rate < 0 ? '-' : ''}${(Math.abs(rate) / 10).toFixed(1)}%`; }
      // Loop length in beats, to the nearest quarter; -1 when looping at an unknown tempo.
      const loop = !info.loop ? 0 : info.bpm > 0 ? Math.round(((info.loop.end - info.loop.start) * info.bpm) / 15) / 4 : -1;
      if (loop !== shownLoop) { shownLoop = loop; loopEl.textContent = loop === 0 ? 'OFF' : loop < 0 ? 'ON' : String(loop); }

      setLit(playKey, info.playing);
      setLit(cueKey, info.loaded && !info.playing && Math.abs(info.position - info.cuePoint) < 0.02);
      for (let i = 0; i < 4; i++) setLit(pads[i], info.hotCues[i] != null);
      for (let i = 0; i < LOOP_BEATS.length; i++) setLit(loops[i], loop === LOOP_BEATS[i]);

      pitch.show(info.rate);
      waves.draw(info, sizeGen, lessMotion);
      jog.draw(info.position, info.duration, info.playing, sizeGen, lessMotion);
    },
    dispose() { for (const timer of padTimers) clearTimeout(timer); },
  };
}
