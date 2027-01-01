/* Show control: presets, the cue stack and its transport, blackout, show files and
   what is remembered between visits. Everything it does to the room goes through one
   Crossfade writing to the store. */
import type { AppContext, Cue, ShowAPI } from '../core/contracts';
import { SCENE_KEYS, defaultState, type SceneData, type ShowState } from '../core/state';
import { Crossfade, EPSILON, captureLook } from './fade';
import { openVault } from './persist';
import { BLACKOUT_ID, HOUSE_ID, PRESETS } from './presets';
import {
  LIMITS, TRIGGERS, cleanCueNumber, cleanSeconds, cleanText, parsePrefs, parseShow, sanitizeScene, serializeShow,
  type Prefs, type ShowFile,
} from './validate';

/** The show API plus the one switch the contract has no room for. */
export interface Show extends ShowAPI {
  /** When on, newly recorded cues also store the mixer and will move its faders on playback. Off by default. */
  setIncludeAudio(on: boolean): void;
}

type Status = ShowAPI['status'];

const DEFAULTS = { fadeIn: 3, fadeOut: 3, delay: 0, hold: 0 };
/** BACK steps to the previous cue in this time, whatever that cue's own fade is. */
const BACK_SECONDS = 1;
/** In replay a manual cue stands for at least this long before the next one runs. */
const REPLAY_MIN_HOLD = 2;
/** An audio-triggered cue waits for a beat that starts a bar of four. */
const BEATS_PER_BAR = 4;
const AUTOSAVE_MS = 1000;
const PREFS_KEY = 'visitor';
const AUTOSAVE_KEY = 'autosave';
const UNTITLED = 'Untitled show';

export function createShow(ctx: AppContext, opts: { keepHandoff?: boolean } = {}): Show {
  const store = ctx.store;
  const listeners = new Set<() => void>();
  const vault = openVault();

  let cues: Cue[] = [];
  let current = -1;
  let status: Status = 'idle';
  let resumeTo: Status = 'idle';     // what a pause interrupted
  let timer = 0;                     // seconds left in a delay or a hold
  let fadeSeconds: number | null = null; // overrides the cue's own fade times (BACK)
  let fadeIsCue = false;             // the running fade belongs to the live cue, not a preset
  let autoFollow = false;            // the live cue may start the next one by itself
  let awaitingBeat = false;
  let replaying = false;
  let armed = false;
  let includeAudio = false;
  let activePreset = opts.keepHandoff ? '' : HOUSE_ID;
  let lastPreset = HOUSE_ID;         // the last real look chosen, remembered between visits
  let showName = UNTITLED;
  let idSeed = 0;
  /** The look, cue and preset that were live when blackout was pressed. */
  let beforeBlackout: { scene: SceneData; cue: Cue | undefined; preset: string } | null = null;
  let restored = false;              // stored preferences have been read; saving may begin
  let disposed = false;
  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  const lastSaved: Record<string, string> = {};

  const notify = (): void => {
    for (const fn of listeners) fn();
    scheduleSave();
  };
  const setStatus = (next: Status): void => {
    if (status === next) return;
    status = next;
    notify();
  };
  const newId = (): string => `cue-${Date.now().toString(36)}-${(idSeed += 1)}`;

  const fade = new Crossfade(store, (path) => {
    const section = path.split('.')[0];
    if (path === 'master.blackout') noteBlackout();
    // The visitor changed the look: there is now something to record.
    const lookChanged = path === '*' || path === 'master.intensity'
      || (section !== 'master' && (SCENE_KEYS as readonly string[]).includes(section) && (section !== 'mixer' || includeAudio));
    // The wall advancing its own message queue is not a change to the look.
    if (lookChanged && path !== 'led.messageIndex') {
      // A hand on the desk means the room no longer shows the preset; master level and camera do not count.
      const stale = activePreset !== '' && activePreset !== BLACKOUT_ID && path !== 'master.intensity' && section !== 'camera';
      if (stale) activePreset = '';
      if (stale || !armed) { armed = true; notify(); }
    }
    if (path === '*' || section === 'quality' || section === 'ui' || section === 'led') scheduleSave();
  });

  /* ---------- transport ---------- */

  function haltTransport(): void {
    fade.cancel();
    timer = 0;
    awaitingBeat = false;
    autoFollow = false;
    fadeSeconds = null;
  }

  function beginCueFade(): void {
    const cue = cues[current];
    fadeIsCue = true;
    activePreset = '';
    fade.start(cue.scene, fadeSeconds ?? cue.fadeIn, fadeSeconds ?? cue.fadeOut);
    status = 'fading';
    notify();
  }

  /** Make cue `index` the live cue: wait out its delay, then fade to it. */
  function run(index: number, back = false): void {
    haltTransport();
    current = index;
    autoFollow = !back;
    fadeSeconds = back ? BACK_SECONDS : null;
    const delay = back ? 0 : cues[index].delay;
    if (delay > 0) {
      timer = delay;
      status = 'delay';
      notify();
    } else {
      beginCueFade();
    }
  }

  /** A fade has reached its target: decide what, if anything, happens next. */
  function fadeDone(): void {
    const cue = fadeIsCue ? cues[current] : undefined;
    if (cue) armed = false;
    const hasNext = current + 1 < cues.length;
    const trigger = cue && replaying && cue.trigger === 'manual' ? 'follow' : cue?.trigger;
    if (!cue || !autoFollow || !hasNext || trigger === 'manual') {
      replaying = false;
      status = 'idle';
      notify();
      return;
    }
    timer = replaying && cue.trigger === 'manual' ? Math.max(cue.hold, REPLAY_MIN_HOLD) : cue.hold;
    awaitingBeat = trigger === 'audio';
    status = 'holding';
    notify();
  }

  /** Is this the frame to leave an audio-triggered cue? With no music playing there is no
      beat to wait for, so the cue behaves like a follow cue rather than stalling the show. */
  function beatArrived(): boolean {
    const frame = ctx.audio?.frame;
    if (!frame || !frame.playing) return true;
    return frame.beat && frame.beatCount % BEATS_PER_BAR === 0;
  }

  function update(dt: number): void {
    let left = dt;
    if (status === 'delay') {
      const used = Math.min(left, timer);
      timer -= used;
      left -= used;
      if (timer > EPSILON) return;
      beginCueFade();
    }
    if (status === 'fading') {
      if (!fade.step(left)) return;
      left = 0;
      fadeDone();
    }
    if (status === 'holding') {
      timer -= left;
      if (timer > EPSILON || (awaitingBeat && !beatArrived())) return;
      run(current + 1);
    }
  }

  /* ---------- cue list ---------- */

  const byNumber = (a: Cue, b: Cue): number => a.number - b.number;

  /** Sort by cue number, keeping `current` on the same cue. */
  function sortCues(): void {
    const live = cues[current];
    cues.sort(byNumber);
    current = live ? cues.indexOf(live) : -1;
  }

  /** A cue number for position `index`, between its neighbours. If there is no room left
      between them (2.001 and 2.002, say), the whole stack is renumbered 1, 2, 3... */
  function numberFor(index: number): void {
    const before = index > 0 ? cues[index - 1].number : 0;
    const after = index + 1 < cues.length ? cues[index + 1].number : null;
    const number = cleanCueNumber(after === null ? Math.floor(before) + 1 : (before + after) / 2);
    if (number !== null && number > before && (after === null || number < after)) cues[index].number = number;
    else cues.forEach((cue, i) => { cue.number = i + 1; });
  }

  function loadShow(show: ShowFile): void {
    haltTransport();
    replaying = false;
    cues = show.cues.map((cue) => ({ id: newId(), ...cue }));
    current = -1;
    showName = show.name;
    status = 'idle';
    notify();
  }

  const validIndex = (index: number): boolean => Number.isInteger(index) && index >= 0 && index < cues.length;

  /* ---------- blackout ---------- */

  /** Keep the "look before blackout" in step with the switch, whoever flipped it. */
  function noteBlackout(): void {
    if (!store.state.master.blackout) beforeBlackout = null;
    else if (!beforeBlackout) beforeBlackout = { scene: captureLook(store.state, false), cue: cues[current], preset: activePreset };
  }

  function setBlackout(on: boolean): void {
    fade.write(() => store.set('master.blackout', on));
    noteBlackout();
  }

  /* ---------- memory between visits ---------- */

  function scheduleSave(): void {
    // Save one second after the first unsaved change. The timer is not restarted by later
    // changes, so something that writes to the store every frame cannot postpone it for ever.
    if (!restored || disposed || saveTimer !== undefined) return;
    saveTimer = setTimeout(save, AUTOSAVE_MS);
  }

  /** Write preferences and the working cue stack. Settings only: media never leaves the visitor's files. */
  function save(): void {
    clearTimeout(saveTimer);
    saveTimer = undefined;
    const { quality, ui, led } = store.state;
    const prefs: Prefs = { quality, ui, ledMessages: led.messages, ledText: led.text, preset: lastPreset };
    const records: Record<string, string> = { [PREFS_KEY]: JSON.stringify(prefs), [AUTOSAVE_KEY]: serializeShow(showName, cues) };
    for (const key of Object.keys(records)) {
      if (lastSaved[key] === records[key]) continue;
      lastSaved[key] = records[key];
      void vault.put('prefs', key, records[key]);
    }
  }

  const saveWhenHidden = (): void => {
    if (document.visibilityState === 'hidden' && saveTimer !== undefined) save();
  };
  document.addEventListener('visibilitychange', saveWhenHidden);

  async function recall(): Promise<void> {
    const [prefsText, stackText] = await Promise.all([vault.get('prefs', PREFS_KEY), vault.get('prefs', AUTOSAVE_KEY)]);
    if (disposed) return;
    const prefs = parsePrefs(prefsText);
    const preset = PRESETS.find((p) => p.id === prefs.preset && p.id !== BLACKOUT_ID);
    if (preset) lastPreset = preset.id;
    fade.write(() => {
      // A visitor arriving from the homepage has just chosen a look there: leave the room alone.
      if (preset && !opts.keepHandoff) {
        fade.start(preset.scene, 0);
        activePreset = preset.id;
      }
      const sections: Partial<ShowState> = {};
      if (prefs.quality) {
        // Never switch reduced motion off underneath a visitor whose system asks for it.
        sections.quality = { ...prefs.quality, reducedMotion: prefs.quality.reducedMotion || defaultState().quality.reducedMotion };
      }
      if (prefs.ui) sections.ui = prefs.ui;
      if (prefs.ledMessages || prefs.ledText) {
        const led = structuredClone(store.state.led);
        if (prefs.ledMessages) {
          led.messages = prefs.ledMessages;
          led.messageIndex = Math.min(led.messageIndex, Math.max(0, led.messages.length - 1));
        }
        if (prefs.ledText) led.text = prefs.ledText;
        sections.led = led;
      }
      if (Object.keys(sections).length) store.patch(sections);
    });
    // Only bring the saved stack back if the visitor has not already started a new one.
    const stack = parseShow(stackText);
    if (stack.ok && cues.length === 0) loadShow(stack.show);
    restored = true;
    notify();
  }
  void recall();

  /* ---------- the API ---------- */

  return {
    get cues() { return cues; },
    get current() { return current; },
    get status() { return status; },
    get progress() { return status === 'delay' ? 0 : fade.progress; },
    get recordArmed() { return armed; },
    presets: PRESETS.map(({ id, name, blurb }) => ({ id, name, blurb })),
    get activePreset() { return activePreset; },

    setIncludeAudio(on) { includeAudio = on; },

    applyPreset(id, seconds = 2) {
      const preset = PRESETS.find((p) => p.id === id);
      if (!preset) return;
      if (id === BLACKOUT_ID) {
        setBlackout(true);
        activePreset = BLACKOUT_ID;
        notify();
        return;
      }
      haltTransport();
      replaying = false;
      // Coming out of blackout, bring the new look up from black instead of flashing the old one.
      if (store.state.master.blackout) {
        fade.write(() => store.set('master.intensity', 0));
        setBlackout(false);
      }
      fadeIsCue = false;
      activePreset = lastPreset = id;
      fade.start(preset.scene, cleanSeconds(seconds) ?? 2);
      status = fade.active ? 'fading' : 'idle';
      notify();
    },

    record(name) {
      const last = cues[cues.length - 1];
      const number = last ? Math.floor(last.number) + 1 : 1;
      const cue: Cue = {
        id: newId(), number,
        name: (typeof name === 'string' && cleanText(name, LIMITS.name)) || `Cue ${number}`,
        description: '', ...DEFAULTS, trigger: 'manual',
        scene: sanitizeScene(captureLook(store.state, includeAudio)),
      };
      haltTransport();
      replaying = false;
      cues.push(cue);
      current = cues.length - 1;
      armed = false;
      status = 'idle';
      notify();
      return cue;
    },

    updateCue() {
      const cue = cues[current];
      if (!cue) return;
      // A cue that already carries the mixer keeps carrying it.
      cue.scene = sanitizeScene(captureLook(store.state, includeAudio || cue.scene.mixer !== undefined));
      armed = false;
      notify();
    },

    go() {
      replaying = false;
      if (current + 1 < cues.length) run(current + 1);
    },
    back() {
      replaying = false;
      if (current > 0) run(current - 1, true);
    },
    hold() {
      if (status === 'paused') setStatus(resumeTo);
      else if (status !== 'idle') { resumeTo = status; setStatus('paused'); }
    },
    stop() {
      haltTransport();
      replaying = false;
      setStatus('idle');
    },
    goTo(index) {
      if (!validIndex(index)) return;
      replaying = false;
      run(index);
    },
    replay() {
      if (!cues.length) return;
      replaying = true;
      run(0);
    },

    clear() {
      loadShow({ name: UNTITLED, cues: [] });
    },

    blackout(on) {
      setBlackout(on);
      notify();
    },
    restore() {
      const before = beforeBlackout;
      if (before) {
        haltTransport();
        replaying = false;
        fade.start(before.scene, 0);
        current = before.cue ? cues.indexOf(before.cue) : -1;
        activePreset = before.preset;
        status = 'idle';
      }
      setBlackout(false);
      notify();
    },

    reorder(from, to) {
      if (!validIndex(from) || !validIndex(to) || from === to) return;
      const live = cues[current];
      const [cue] = cues.splice(from, 1);
      cues.splice(to, 0, cue);
      numberFor(to);
      current = live ? cues.indexOf(live) : -1;
      notify();
    },
    duplicate(index) {
      if (!validIndex(index) || cues.length >= LIMITS.cues) return;
      const source = cues[index];
      const copy: Cue = { ...source, id: newId(), name: cleanText(`${source.name} copy`, LIMITS.name), scene: structuredClone(source.scene) };
      cues.splice(index + 1, 0, copy);
      if (current > index) current += 1;
      numberFor(index + 1);
      notify();
    },
    remove(index) {
      if (!validIndex(index)) return;
      cues.splice(index, 1);
      if (index === current) {
        // The live cue is gone. Its look stays on stage, but there is nothing left to run.
        haltTransport();
        replaying = false;
        status = 'idle';
        current = -1;
      } else if (index < current) {
        current -= 1;
      }
      notify();
    },
    edit(index, changes) {
      const cue = cues[index];
      if (!validIndex(index) || changes === null || typeof changes !== 'object') return;
      if (typeof changes.name === 'string') cue.name = cleanText(changes.name, LIMITS.name) || cue.name;
      if (typeof changes.description === 'string') cue.description = cleanText(changes.description, LIMITS.description);
      for (const key of ['fadeIn', 'fadeOut', 'delay', 'hold'] as const) {
        const seconds = cleanSeconds(changes[key]);
        if (seconds !== null) cue[key] = seconds;
      }
      if (TRIGGERS.includes(changes.trigger as Cue['trigger'])) cue.trigger = changes.trigger as Cue['trigger'];
      const number = cleanCueNumber(changes.number);
      if (number !== null) {
        cue.number = number;
        sortCues();
      }
      notify();
    },

    exportJSON() {
      return serializeShow(showName, cues);
    },
    importJSON(text) {
      const result = parseShow(text);
      if (!result.ok) return { ok: false, error: result.error };
      loadShow(result.show);
      return { ok: true };
    },

    async saveShow(name) {
      showName = cleanText(String(name), LIMITS.name) || showName;
      await vault.put('shows', showName, serializeShow(showName, cues));
      notify();
    },
    async loadShow(name) {
      const result = parseShow(await vault.get('shows', cleanText(String(name), LIMITS.name)));
      if (!result.ok || disposed) return false;
      loadShow(result.show);
      return true;
    },
    async deleteShow(name) {
      await vault.delete('shows', cleanText(String(name), LIMITS.name));
    },
    async listShows() {
      return (await vault.keys('shows')).sort((a, b) => a.localeCompare(b));
    },

    onChange(fn) {
      listeners.add(fn);
      return () => { listeners.delete(fn); };
    },

    update,

    dispose() {
      if (saveTimer !== undefined) save();
      disposed = true;
      document.removeEventListener('visibilitychange', saveWhenHidden);
      listeners.clear();
      fade.dispose();
      vault.close();
    },
  };
}
