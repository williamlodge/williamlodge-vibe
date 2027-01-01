/* Entry point: build the context, create every engine, run the frame loop. */
import '@fontsource/barlow-condensed/500.css';
import '@fontsource/barlow-condensed/600.css';
import '@fontsource/barlow-condensed/700.css';
import '@fontsource/dm-mono/400.css';
import '@fontsource/dm-mono/500.css';
import '@fontsource/manrope/400.css';
import '@fontsource/manrope/600.css';
import './ui/kit.css';
import { Store } from './core/store';
import { neutralModulation, type AppContext, type Engine } from './core/contracts';
import { applyHandoff } from './core/handoff';
import { tickKit } from './ui/kit';
import { createStage } from './render';
import { createAudio } from './audio';
import { createReact } from './react';
import { createShow } from './show';
import { createAtmos } from './atmos';
import { createLighting } from './lighting';
import { createLed } from './led';
import { mountShell } from './ui/shell';

function fail(message: string): void {
  const box = document.createElement('div');
  box.style.cssText = 'position:fixed;inset:0;display:grid;place-items:center;padding:24px;background:#060708;color:#ece9e1;font:16px/1.6 system-ui;text-align:center';
  const p = document.createElement('p');
  p.textContent = message + ' ';
  const a = document.createElement('a');
  a.href = 'https://williamlodge.com/';
  a.textContent = 'Back to williamlodge.com';
  a.style.color = '#d8ff65';
  p.append(a);
  box.append(p);
  document.body.append(box);
}

function start(): void {
  const store = new Store();
  const fromHomepage = applyHandoff(store);
  const canvas = document.querySelector<HTMLCanvasElement>('#stage')!;
  const ctx = { store, mod: neutralModulation(), env: { haze: 0, lowFog: 0 } } as AppContext;

  try {
    ctx.stage = createStage(canvas, ctx);
  } catch (error) {
    console.error(error);
    fail('VIBE needs WebGL to draw the venue, and this browser or device did not provide it.');
    return;
  }
  ctx.audio = createAudio(ctx);
  ctx.show = createShow(ctx, { keepHandoff: fromHomepage });
  ctx.atmos = createAtmos(ctx);
  ctx.lighting = createLighting(ctx);
  ctx.led = createLed(ctx);
  const react = createReact(ctx);
  const shell = mountShell(ctx, document.querySelector<HTMLElement>('#app')!);

  // Order matters: analysis, then what it drives, then the things that read the result.
  const engines: Engine[] = [ctx.audio, react, ctx.show, ctx.atmos, ctx.lighting, ctx.led, ctx.stage];
  let last = performance.now();
  let frame = 0;
  const loop = (now: number) => {
    frame = requestAnimationFrame(loop);
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    const time = now / 1000;
    for (const engine of engines) engine.update(dt, time);
    ctx.stage.render();
    shell.update(dt, time);
    tickKit();
  };
  // A hidden tab draws nothing. Audio keeps playing.
  document.addEventListener('visibilitychange', () => {
    cancelAnimationFrame(frame);
    if (!document.hidden) { last = performance.now(); frame = requestAnimationFrame(loop); }
  });
  frame = requestAnimationFrame(loop);

  // Handy in the console while developing; not used by the app.
  (window as any).vibe = ctx;
}

start();
