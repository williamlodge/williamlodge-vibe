/* UI harness: the real shell, Quick panel and store on top of stub engines. The stubs keep
   a log of what the UI asked for in `window.calls`, so a browser test can check the wiring.
   Add ?missing=audio,show,atmos,lighting,led,stage to the URL to leave engines out. */
import '@fontsource/barlow-condensed/500.css';
import '@fontsource/barlow-condensed/600.css';
import '@fontsource/barlow-condensed/700.css';
import '@fontsource/dm-mono/400.css';
import '@fontsource/dm-mono/500.css';
import '@fontsource/manrope/400.css';
import '@fontsource/manrope/600.css';
import '../src/ui/kit.css';
import { Store } from '../src/core/store';
import { neutralModulation, type AppContext, type AtmosAPI, type AudioAPI, type Deck, type LedAPI, type LightingAPI, type ShowAPI, type StageAPI } from '../src/core/contracts';
import { tickKit } from '../src/ui/kit';
import { mountShell } from '../src/ui/shell';

const calls: string[] = [];
const log = (name: string) => () => { calls.push(name); };
const missing = new Set((new URLSearchParams(location.search).get('missing') ?? '').split(','));

const store = new Store();
const canvas = document.querySelector<HTMLCanvasElement>('#stage')!;
const ctx = { store, mod: neutralModulation(), env: { haze: 0.35, lowFog: 0 } } as AppContext;

/* ---------- stage: a 2D sketch that follows the canvas size, with plausible stats ---------- */
function stubStage(): StageAPI {
  const g = canvas.getContext('2d')!;
  const stats = { fps: 60, frameMs: 16.7, width: 0, height: 0, pixelRatio: 1, drawCalls: 212, triangles: 184320, quality: 'high' as const };
  const fit = () => {
    stats.pixelRatio = Math.min(devicePixelRatio, 2);
    stats.width = canvas.width = Math.round(canvas.clientWidth * stats.pixelRatio);
    stats.height = canvas.height = Math.round(canvas.clientHeight * stats.pixelRatio);
  };
  const watcher = new ResizeObserver(fit);
  watcher.observe(canvas);
  fit();
  return {
    stats,
    ball: { x: 0, y: 4.5, z: -2, radius: 0.5 },
    update(dt: number) { stats.frameMs = dt * 1000; stats.fps = dt > 0 ? 1 / dt : 0; },
    render() {
      const { width: w, height: hh } = canvas;
      if (!w || !hh) return;
      const s = store.state;
      const dark = s.master.blackout || s.master.fxOff;
      const sky = g.createLinearGradient(0, 0, 0, hh);
      sky.addColorStop(0, '#060708');
      sky.addColorStop(0.7, dark ? '#08090b' : s.groups.washes.color + '55');
      sky.addColorStop(1, '#060708');
      g.fillStyle = sky;
      g.fillRect(0, 0, w, hh);
      if (dark) return;
      // Beams from a truss line, and a ball, so layout problems show against something.
      g.globalAlpha = 0.25 * s.master.intensity + s.atmos.haze * 0.2;
      for (let i = 0; i < 6; i += 1) {
        const x = w * (0.15 + i * 0.14);
        g.fillStyle = i % 2 ? s.groups.spots.color : s.groups.beams.color;
        g.beginPath(); g.moveTo(x, hh * 0.12); g.lineTo(w * 0.5 - 60 + i * 24, hh); g.lineTo(w * 0.5 + 20 + i * 24, hh); g.closePath(); g.fill();
      }
      g.globalAlpha = 1;
      g.fillStyle = '#9a9ca3';
      g.beginPath(); g.arc(w / 2, hh * 0.38, Math.min(w, hh) * (0.05 + s.ball.size * 0.06), 0, Math.PI * 2); g.fill();
      g.fillStyle = s.led.text.color;
      g.font = `${Math.round(hh * 0.07)}px monospace`;
      g.textAlign = 'center';
      g.fillText(s.led.mode === 'scroll' ? s.led.messages[s.led.messageIndex] ?? '' : s.led.mode.toUpperCase(), w / 2, hh * 0.62, w * 0.8);
    },
    setView: (view: string) => { calls.push(`setView:${view}`); },
    dispose() { watcher.disconnect(); },
  } as unknown as StageAPI;
}

/* ---------- audio: no sound, but the same states the real engine moves through ---------- */
function stubAudio(): AudioAPI {
  const frame = { bass: 0, mid: 0, high: 0, level: 0, beat: false, beatCount: 0, beatPhase: 0, bpm: 0, spectrum: new Uint8Array(64), waveform: new Uint8Array(256).fill(128), playing: false };
  const meters = { left: 0, right: 0, a: 0, b: 0, clip: false };
  const deck = { info: { loaded: false, name: '', duration: 0, position: 0, playing: false, bpm: 0, rate: 1, beatOffset: 0, cuePoint: 0, loop: null, hotCues: [null, null, null, null], peaks: null, loading: false, error: '' } } as unknown as Deck;
  const api = {
    decks: [deck, deck] as [Deck, Deck], frame, meters,
    status: 'idle' as AudioAPI['status'],
    async unlock() { calls.push('unlock'); api.status = 'running'; },
    async quickPlay(style: string) {
      calls.push(`quickPlay:${style}`);
      if (new URLSearchParams(location.search).has('failmusic')) throw new Error('The demo track could not be decoded.');
      frame.playing = true;
      frame.bpm = style === 'ambient' ? 84 : 118;
    },
    stopAll() { calls.push('stopAll'); frame.playing = false; frame.bpm = 0; },
    update(_dt: number, time: number) {
      const level = frame.playing ? 0.55 + 0.35 * Math.abs(Math.sin(time * 6)) : 0;
      frame.level = level; meters.left = level; meters.right = level * 0.9;
    },
    dispose() {},
  };
  return api;
}

function stubShow(): ShowAPI {
  const presets = [
    { id: 'house', name: "William's House", blurb: 'The start-up look: cool spots, violet wash' },
    { id: 'disco', name: 'Classic Disco', blurb: 'Warm colour and a busy mirror ball' },
    { id: 'lounge', name: 'Late Lounge', blurb: 'Low amber light and slow movement' },
    { id: 'festival', name: 'Festival Main', blurb: 'Big beams, haze and confetti' },
    { id: 'synth', name: 'Synthwave', blurb: 'Pink and cyan with hard beams' },
    { id: 'ice', name: 'Ice Cave', blurb: 'Cold white and blue' },
  ];
  const api = {
    cues: [], current: -1, status: 'idle' as ShowAPI['status'], progress: 0, recordArmed: false,
    presets, activePreset: 'house',
    applyPreset(id: string) { calls.push(`applyPreset:${id}`); api.activePreset = id; },
    go: log('go'), back: log('back'), hold: log('hold'), stop: log('stop'), clear: log('clear'),
    blackout(on: boolean) { calls.push(`blackout:${on}`); store.set('master.blackout', on); },
    restore() { calls.push('restore'); store.set('master.blackout', false); },
    update() {}, dispose() {},
  };
  return api as unknown as ShowAPI;
}

function stubAtmos(): AtmosAPI {
  return { particleCount: 1840, fog: (on) => { calls.push(`fog:${on}`); }, co2: log('co2'), confettiBurst: log('confetti'), update() { ctx.env.haze = store.state.atmos.haze; }, dispose() {} };
}

function stubLighting(): LightingAPI {
  return { universe: new Uint8Array(512), patch: [], activeFixtures: 24, update() {}, dispose() {} };
}

function stubLed(): LedAPI {
  return {
    pixels: document.createElement('canvas'),
    media: { kind: 'none', name: '' },
    nextMessage() { calls.push('nextMessage'); const { messages, messageIndex } = store.state.led; store.set('led.messageIndex', (messageIndex + 1) % messages.length); },
    mountBoard(host: HTMLElement) {
      calls.push('mountBoard');
      const board = document.createElement('canvas');
      board.style.cssText = 'width:100%;height:100%;display:block';
      host.append(board);
      const g = board.getContext('2d')!;
      let frame = 0;
      const draw = () => {
        frame = requestAnimationFrame(draw);
        board.width = board.clientWidth; board.height = board.clientHeight;
        g.fillStyle = '#000'; g.fillRect(0, 0, board.width, board.height);
        g.fillStyle = store.state.led.text.color;
        g.font = `${Math.round(board.height * 0.12)}px monospace`;
        g.textAlign = 'center';
        g.fillText(store.state.led.messages[store.state.led.messageIndex] ?? '', board.width / 2, board.height / 2, board.width * 0.9);
      };
      draw();
      return () => { calls.push('unmountBoard'); cancelAnimationFrame(frame); board.remove(); };
    },
    update() {}, dispose() {},
  } as unknown as LedAPI;
}

if (!missing.has('stage')) ctx.stage = stubStage();
if (!missing.has('audio')) ctx.audio = stubAudio();
if (!missing.has('show')) ctx.show = stubShow();
if (!missing.has('atmos')) ctx.atmos = stubAtmos();
if (!missing.has('lighting')) ctx.lighting = stubLighting();
if (!missing.has('led')) ctx.led = stubLed();

const shell = mountShell(ctx, document.querySelector<HTMLElement>('#app')!);
const engines = [ctx.audio, ctx.show, ctx.atmos, ctx.lighting, ctx.led, ctx.stage].filter(Boolean);

let last = performance.now();
const loop = (now: number) => {
  requestAnimationFrame(loop);
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  for (const engine of engines) engine.update(dt, now / 1000);
  ctx.stage?.render();
  shell.update(dt, now / 1000);
  tickKit();
};
requestAnimationFrame(loop);

Object.assign(window, { vibe: ctx, calls, shell });
