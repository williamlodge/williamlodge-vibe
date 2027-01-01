/* Production panel harness: the real panel and store on top of stub engines. The show stub
   keeps a working in-memory cue list so the cue page can be exercised; the others return
   plausible moving data. `window.calls` logs what the panel asked the engines to do.
   Add ?missing=show,lighting,led,atmos,audio,stage to leave engines out. */
import '@fontsource/barlow-condensed/500.css';
import '@fontsource/barlow-condensed/600.css';
import '@fontsource/barlow-condensed/700.css';
import '@fontsource/dm-mono/400.css';
import '@fontsource/dm-mono/500.css';
import '@fontsource/manrope/400.css';
import '@fontsource/manrope/600.css';
import '../src/ui/kit.css';
import { Store } from '../src/core/store';
import { FIXTURES } from '../src/core/layout';
import { SCENE_KEYS, type SceneData } from '../src/core/state';
import { neutralModulation, type AppContext, type AtmosAPI, type AudioAPI, type Cue, type LedAPI, type LightingAPI, type ShowAPI, type StageAPI } from '../src/core/contracts';
import { tickKit } from '../src/ui/kit';
import { buildProduction } from '../src/ui/production';

const calls: string[] = [];
const missing = new Set((new URLSearchParams(location.search).get('missing') ?? '').split(','));
const store = new Store();
const ctx = { store, mod: neutralModulation(), env: { haze: 0.35, lowFog: 0 } } as AppContext;

/* ---------- lighting: a patch from the rig and a universe that follows the state ---------- */
function stubLighting(): LightingAPI {
  const names: Record<string, string[]> = {
    spot: ['Dimmer', 'Red', 'Green', 'Blue', 'White', 'CCT', 'Pan', 'Pan fine', 'Tilt', 'Tilt fine', 'Zoom', 'Focus', 'Iris', 'Gobo', 'Gobo rot', 'Prism'],
    wash: ['Dimmer', 'Red', 'Green', 'Blue', 'White', 'CCT', 'Pan', 'Pan fine', 'Tilt', 'Tilt fine', 'Zoom', 'Focus', 'Shutter', 'Control'],
    beam: ['Dimmer', 'Red', 'Green', 'Blue', 'Pan', 'Pan fine', 'Tilt', 'Tilt fine', 'Zoom', 'Gobo', 'Prism', 'Control'],
    par: ['Dimmer', 'Red', 'Green', 'Blue', 'White', 'CCT', 'Strobe'],
    uplight: ['Dimmer', 'Red', 'Green', 'Blue', 'White', 'CCT', 'Strobe'],
    blinder: ['Dimmer', 'Warmth'],
    follow: ['Dimmer', 'Red', 'Green', 'Blue', 'Pan', 'Tilt', 'Zoom', 'Iris'],
    arch: ['Dimmer', 'Red', 'Green', 'Blue', 'White'],
    pinspot: ['Dimmer', 'Red', 'Green', 'Blue', 'White'],
  };
  const universe = new Uint8Array(512);
  const patch = FIXTURES.map((f) => ({ id: f.id, label: f.label, universe: f.universe, address: f.address, channels: f.channels, names: names[f.type] }));
  return {
    universe, patch, activeFixtures: patch.length,
    update(_dt: number, time: number) {
      for (const f of FIXTURES) {
        const level = f.group === 'pinspots' ? 0.8 : store.state.groups[f.group].intensity;
        for (let c = 0; c < f.channels; c++) {
          const wobble = 0.5 + 0.5 * Math.sin(time * (0.6 + c * 0.17) + f.address);
          universe[f.address - 1 + c] = Math.round(255 * (c === 0 ? level : level * wobble));
        }
      }
    },
    dispose() {},
  };
}

/* ---------- atmosphere ---------- */
function stubAtmos(): AtmosAPI {
  let count = 1200;
  return {
    fog(on: boolean) { calls.push(`fog:${on}`); },
    co2() { calls.push('co2'); count += 400; },
    confettiBurst() { calls.push('confetti'); count += 900; },
    get particleCount() { return Math.round(count); },
    update(dt: number) { count += (1200 + store.state.atmos.haze * 4000 - count) * Math.min(1, dt); },
    dispose() {},
  };
}

/* ---------- audio: a steady 120 BPM signal ---------- */
function stubAudio(): AudioAPI {
  const frame = { bass: 0, mid: 0, high: 0, level: 0, beat: false, beatCount: 0, beatPhase: 0, bpm: 120, spectrum: new Uint8Array(64), waveform: new Uint8Array(256).fill(128), playing: true };
  return {
    frame,
    update(_dt: number, time: number) {
      const beats = time * 2;
      const count = Math.floor(beats);
      frame.beat = count !== frame.beatCount;
      frame.beatCount = count;
      frame.beatPhase = beats - count;
      frame.bass = Math.pow(1 - frame.beatPhase, 2);
      frame.mid = 0.45 + 0.3 * Math.sin(time * 1.7);
      frame.high = 0.3 + 0.25 * Math.sin(time * 5.1);
      frame.level = 0.5 + 0.3 * frame.bass;
    },
    dispose() {},
  } as unknown as AudioAPI;
}

/* ---------- LED: media state and a simple board ---------- */
function stubLed(): LedAPI {
  const media: { kind: 'none' | 'image' | 'video'; name: string } = { kind: 'none', name: '' };
  const accept = (kind: 'image' | 'video') => async (file: File) => {
    calls.push(`${kind}:${file.name}`);
    if (!file.type.startsWith(`${kind}/`)) throw new Error(`That file is not ${kind === 'image' ? 'an image' : 'a video'}.`);
    media.kind = kind;
    media.name = file.name;
  };
  return {
    pixels: document.createElement('canvas'),
    media,
    setImage: accept('image'),
    setVideo: accept('video'),
    clearMedia() { calls.push('clearMedia'); media.kind = 'none'; media.name = ''; },
    nextMessage() { calls.push('nextMessage'); const n = store.state.led.messages.length; if (n) store.set('led.messageIndex', (store.state.led.messageIndex + 1) % n); },
    startCountdown() { calls.push('startCountdown'); },
    mountBoard(host: HTMLElement) {
      calls.push('mountBoard');
      const text = document.createElement('p');
      text.style.cssText = 'font:700 8vw/1 ui-monospace,monospace;color:#ffb23e;text-align:center;margin:0;padding:0 4vw';
      text.textContent = store.state.led.messages[store.state.led.messageIndex] ?? '';
      host.append(text);
      return () => { calls.push('unmountBoard'); text.remove(); };
    },
    update() {},
    dispose() {},
  };
}

/* ---------- show control: a working cue stack held in memory ---------- */
function stubShow(): ShowAPI {
  const listeners = new Set<() => void>();
  const saved = new Map<string, string>();
  let cues: Cue[] = [];
  let current = -1;
  let status: ShowAPI['status'] = 'idle';
  let resume: ShowAPI['status'] = 'idle';
  let progress = 0;
  let clock = 0;          // seconds into the running delay, fade or hold
  let following = false;  // replay runs every cue in turn
  let serial = 0;
  let before: SceneData | null = null;
  const changed = () => { for (const fn of listeners) fn(); };
  const snapshot = (): SceneData => {
    const scene: Record<string, unknown> = {};
    for (const k of SCENE_KEYS) scene[k] = structuredClone(store.state[k]);
    return scene as SceneData;
  };
  const start = (index: number) => {
    if (!cues[index]) return;
    current = index;
    clock = 0;
    progress = 0;
    status = cues[index].delay > 0 ? 'delay' : 'fading';
    changed();
  };
  const clean = (c: any, n: number): Cue | null => {
    if (!c || typeof c !== 'object' || typeof c.name !== 'string' || typeof c.scene !== 'object') return null;
    const sec = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(600, Math.max(0, v)) : d);
    return {
      id: `cue${++serial}`, number: typeof c.number === 'number' ? c.number : n, name: c.name.slice(0, 60), description: String(c.description ?? '').slice(0, 200),
      fadeIn: sec(c.fadeIn, 2), fadeOut: sec(c.fadeOut, 2), delay: sec(c.delay, 0), hold: sec(c.hold, 0),
      trigger: ['manual', 'follow', 'audio'].includes(c.trigger) ? c.trigger : 'manual', scene: c.scene,
    };
  };
  const api: ShowAPI = {
    get cues() { return cues; },
    get current() { return current; },
    get status() { return status; },
    get progress() { return progress; },
    recordArmed: false,
    presets: [],
    activePreset: '',
    applyPreset() {},
    record(name?: string) {
      const number = cues.length ? Math.floor(Math.max(...cues.map((c) => c.number))) + 1 : 1;
      const cue: Cue = { id: `cue${++serial}`, number, name: name ?? `Cue ${number}`, description: '', fadeIn: 2, fadeOut: 2, delay: 0, hold: 3, trigger: 'manual', scene: snapshot() };
      cues.push(cue);
      calls.push('record');
      changed();
      return cue;
    },
    updateCue() { if (cues[current]) { cues[current].scene = snapshot(); calls.push('updateCue'); changed(); } },
    go() { calls.push('go'); following = false; if (cues.length) start((current + 1) % cues.length); },
    back() { calls.push('back'); following = false; if (current > 0) start(current - 1); },
    hold() { calls.push('hold'); if (status === 'paused') status = resume; else if (status !== 'idle') { resume = status; status = 'paused'; } changed(); },
    stop() { calls.push('stop'); following = false; status = 'idle'; changed(); },
    clear() { calls.push('clear'); cues = []; current = -1; status = 'idle'; progress = 0; changed(); },
    blackout(on: boolean) { calls.push(`blackout:${on}`); if (on && !store.state.master.blackout) before = snapshot(); store.set('master.blackout', on); },
    restore() { calls.push('restore'); store.set('master.blackout', false); if (before) { store.patch({ ...before, master: { ...before.master!, blackout: false } }); before = null; } },
    reorder(from: number, to: number) {
      if (!cues[from] || !cues[to]) return;
      const live = cues[current];
      cues.splice(to, 0, cues.splice(from, 1)[0]);
      current = live ? cues.indexOf(live) : -1;
      changed();
    },
    duplicate(index: number) {
      const cue = cues[index];
      if (!cue) return;
      cues.splice(index + 1, 0, { ...structuredClone(cue), id: `cue${++serial}`, number: cue.number + 0.5, name: `${cue.name} copy` });
      if (current > index) current++;
      changed();
    },
    remove(index: number) {
      if (!cues[index]) return;
      cues.splice(index, 1);
      if (current === index) { current = -1; status = 'idle'; } else if (current > index) current--;
      changed();
    },
    edit(index: number, changes) { if (cues[index]) { Object.assign(cues[index], changes); calls.push(`edit:${Object.keys(changes).join(',')}`); changed(); } },
    goTo(index: number) { calls.push(`goTo:${index}`); following = false; start(index); },
    replay() { calls.push('replay'); following = true; start(0); },
    exportJSON() { return JSON.stringify({ app: 'vibe', version: 1, cues }, null, 2); },
    importJSON(text: string) {
      let data: any;
      try { data = JSON.parse(text); } catch { return { ok: false, error: 'That file is not valid JSON.' }; }
      if (!data || data.app !== 'vibe' || !Array.isArray(data.cues)) return { ok: false, error: 'That file is not a VIBE show.' };
      const next = data.cues.map((c: unknown, i: number) => clean(c, i + 1));
      if (next.includes(null)) return { ok: false, error: 'That show file has a cue that cannot be read.' };
      cues = next;
      current = -1;
      status = 'idle';
      changed();
      return { ok: true };
    },
    async saveShow(name: string) { saved.set(name, api.exportJSON()); },
    async loadShow(name: string) { const text = saved.get(name); return text ? api.importJSON(text).ok : false; },
    async deleteShow(name: string) { saved.delete(name); },
    async listShows() { return [...saved.keys()].sort(); },
    onChange(fn: () => void) { listeners.add(fn); return () => listeners.delete(fn); },
    update(dt: number) {
      const cue = cues[current];
      if (!cue || status === 'idle' || status === 'paused') return;
      clock += dt;
      if (status === 'delay' && clock >= cue.delay) { status = 'fading'; clock = 0; changed(); }
      else if (status === 'fading') {
        progress = cue.fadeIn > 0 ? Math.min(1, clock / cue.fadeIn) : 1;
        if (progress >= 1) { store.patch(cue.scene); status = 'holding'; clock = 0; changed(); }
      } else if (status === 'holding' && clock >= cue.hold) {
        if ((following || cue.trigger === 'follow') && cues[current + 1]) start(current + 1);
        else { status = 'idle'; following = false; changed(); }
      }
    },
    dispose() {},
  };
  return api;
}

if (!missing.has('stage')) ctx.stage = { setView(view: string) { calls.push(`setView:${view}`); } } as unknown as StageAPI;
if (!missing.has('audio')) ctx.audio = stubAudio();
if (!missing.has('show')) ctx.show = stubShow();
if (!missing.has('atmos')) ctx.atmos = stubAtmos();
if (!missing.has('lighting')) ctx.lighting = stubLighting();
if (!missing.has('led')) ctx.led = stubLed();

store.set('ui.mode', 'production');
const desk = document.querySelector<HTMLElement>('#desk')!;
let panel = buildProduction(ctx);
desk.append(panel.el);

let last = performance.now();
const loop = (now: number) => {
  requestAnimationFrame(loop);
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  const time = now / 1000;
  ctx.audio?.update(dt, time);
  ctx.show?.update(dt, time);
  ctx.atmos?.update(dt, time);
  ctx.lighting?.update(dt, time);
  panel.update?.();
  tickKit();
};
requestAnimationFrame(loop);

// For browser tests: the context, the engine call log, and a way to rebuild the panel.
Object.assign(window, {
  vibe: ctx, calls,
  remount() { panel.dispose?.(); panel = buildProduction(ctx); desk.append(panel.el); },
  unmount() { panel.dispose?.(); },
});
