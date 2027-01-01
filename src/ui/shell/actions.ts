/* Actions shared by the rail, the keyboard shortcuts, the overlays and the Quick Play panel.
   Every engine is optional here: a harness may mount the shell with some of them missing. */
import type { AppContext, DemoStyle } from '../../core/contracts';
import { CAMERA_VIEWS, type CameraView } from '../../core/state';

export const CAMERA_LABELS: Record<CameraView, string> = {
  audience: 'Audience', foh: 'Front of house', booth: 'DJ booth', left: 'Stage left', right: 'Stage right',
  overhead: 'Overhead', orbit: 'Orbit', cinematic: 'Cinematic',
};

/** What the one-press music keys use. The Quick panel's style choice writes `style`. */
export const music = { style: 'disco' as DemoStyle, busy: false, error: '' };

/** Unlock audio and play a demo track. Must be called from a click or key press. */
export async function startMusic(ctx: AppContext, style: DemoStyle = music.style): Promise<void> {
  music.style = style;
  music.error = '';
  if (!ctx.audio) { music.error = 'Audio is not available here.'; return; }
  music.busy = true;
  try {
    await ctx.audio.unlock();
    await ctx.audio.quickPlay(style);
  } catch (error) {
    music.error = error instanceof Error && error.message ? error.message : 'The music could not start.';
  } finally {
    music.busy = false;
  }
}

export function stopMusic(ctx: AppContext): void {
  ctx.audio?.stopAll?.();
}

export const musicPlaying = (ctx: AppContext): boolean => !!ctx.audio?.frame?.playing;

export function toggleMusic(ctx: AppContext): void {
  if (musicPlaying(ctx)) stopMusic(ctx);
  else void startMusic(ctx);
}

/** Blackout goes through show control so the previous look comes back on release. */
export function toggleBlackout(ctx: AppContext): void {
  const on = !ctx.store.state.master.blackout;
  if (ctx.show) { if (on) ctx.show.blackout(true); else ctx.show.restore(); }
  else ctx.store.set('master.blackout', on);
}

export function setCamera(ctx: AppContext, view: CameraView): void {
  ctx.store.set('camera.view', view);
  ctx.stage?.setView?.(view);
}

export function nextCamera(ctx: AppContext): void {
  const at = CAMERA_VIEWS.indexOf(ctx.store.state.camera.view);
  setCamera(ctx, CAMERA_VIEWS[(at + 1) % CAMERA_VIEWS.length]);
}

export function fog(ctx: AppContext, on: boolean): void {
  ctx.atmos?.fog?.(on);
}
