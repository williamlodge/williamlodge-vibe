/* Stand-alone page for the render module: a real Store, a minimal context, the stage
   full-window, and a few temporary buttons. Open /harness/render.html. */
import { Store } from '../src/core/store';
import { neutralModulation, type AppContext } from '../src/core/contracts';
import { CAMERA_VIEWS } from '../src/core/state';
import { createStage } from '../src/render';

const store = new Store();
const ctx = { store, mod: neutralModulation(), env: { haze: 0.3, lowFog: 0 } } as AppContext;
const canvas = document.querySelector<HTMLCanvasElement>('#stage')!;
const stage = createStage(canvas, ctx);
ctx.stage = stage;

const bar = document.querySelector<HTMLElement>('#bar')!;
const refreshers: (() => void)[] = [];

function label(text: string): void {
  const span = document.createElement('span');
  span.textContent = text;
  bar.append(span);
}

/** A button that shows as pressed while `active()` is true. */
function button(text: string, active: () => boolean, press: () => void): void {
  const el = document.createElement('button');
  el.type = 'button';
  el.textContent = text;
  el.addEventListener('click', () => { press(); refresh(); });
  refreshers.push(() => el.setAttribute('aria-pressed', String(active())));
  bar.append(el);
}
const refresh = (): void => refreshers.forEach((fn) => fn());

label('View');
for (const view of CAMERA_VIEWS) button(view, () => store.state.camera.view === view, () => stage.setView(view));
label('Pinspots');
store.state.pinspots.forEach((_, i) => button(String(i + 1), () => store.state.pinspots[i].on, () => store.set(`pinspots.${i}.on`, !store.state.pinspots[i].on)));
label('Ball');
button('pause', () => store.state.ball.paused, () => store.set('ball.paused', !store.state.ball.paused));
button('reverse', () => store.state.ball.direction === -1, () => store.set('ball.direction', -store.state.ball.direction));
button('fast', () => store.state.ball.speed > 0.5, () => store.set('ball.speed', store.state.ball.speed > 0.5 ? 0.25 : 1));
label('Quality');
for (const level of ['auto', 'low', 'medium', 'high'] as const) button(level, () => store.state.quality.level === level, () => store.set('quality.level', level));
label('Master');
button('blackout', () => store.state.master.blackout, () => store.set('master.blackout', !store.state.master.blackout));
refresh();
store.subscribe(refresh);

const readout = document.querySelector<HTMLElement>('#stats')!;
let last = performance.now();
let frames = 0;
function loop(now: number): void {
  requestAnimationFrame(loop);
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  stage.update(dt, now / 1000);
  stage.render();
  if (frames++ % 10 === 0) {
    const s = stage.stats;
    readout.textContent = `${s.fps.toFixed(1)} fps  ${s.frameMs.toFixed(1)} ms  ${s.width}x${s.height} @${s.pixelRatio.toFixed(2)}  ` +
      `${s.drawCalls} calls  ${s.triangles} tris  ${s.quality}`;
  }
}
requestAnimationFrame(loop);

// For driving the page from a test script.
(window as any).harness = { store, stage, ctx };
