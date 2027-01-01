/* The stage: renderer, venue, mirror ball, cameras, adaptive quality and honest stats. */
import * as THREE from 'three';
import type { AppContext, StageAPI, StageStats } from '../core/contracts';
import type { CameraView } from '../core/state';
import { createMirrorBall } from './ball';
import { createCameraRig } from './cameras';
import { QUALITY, QualityController } from './quality';
import { createVenue } from './venue';

export function createStage(canvas: HTMLCanvasElement, ctx: AppContext): StageAPI {
  const gl = canvas.getContext('webgl2', { antialias: true, alpha: false, powerPreference: 'high-performance' });
  if (!gl) throw new Error('WebGL2 is not available');

  const renderer = new THREE.WebGLRenderer({ canvas, context: gl });
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.setClearColor(0x000000, 1);
  // The floor reflection renders the scene a second time inside the main pass; count both.
  renderer.info.autoReset = false;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(56, 1, 0.1, 80);
  scene.add(camera);

  const venue = createVenue();
  const ball = createMirrorBall();
  scene.add(venue.object, ball.object);
  const rig = createCameraRig(camera, canvas, ctx.store);
  const quality = new QualityController();

  const stats: StageStats = { fps: 0, frameMs: 0, width: 0, height: 0, pixelRatio: 1, drawCalls: 0, triangles: 0, quality: quality.level };

  /* ---- sizing: follow the canvas's CSS box; resolution comes from the quality controller ---- */
  let resized = true;
  const observer = new ResizeObserver(() => { resized = true; });
  observer.observe(canvas);

  function applySize(): void {
    const settings = QUALITY[quality.level];
    const cssWidth = Math.max(1, canvas.clientWidth);
    const cssHeight = Math.max(1, canvas.clientHeight);
    const pixelRatio = Math.min(window.devicePixelRatio || 1, settings.maxPixelRatio) * quality.scale;
    renderer.setPixelRatio(pixelRatio);
    renderer.setSize(cssWidth, cssHeight, false);
    rig.setAspect(cssWidth / cssHeight);
    const buffer = renderer.getDrawingBufferSize(new THREE.Vector2());
    stats.width = buffer.x;
    stats.height = buffer.y;
    stats.pixelRatio = pixelRatio;
    stats.quality = quality.level;
    venue.configure(settings, buffer.x, buffer.y);
    ball.configure(settings);
    resized = false;
  }

  /* ---- frame timing, measured between real draws ---- */
  let lastDraw = 0;
  let smoothedMs = 0;

  function measure(): void {
    const now = performance.now();
    const ms = lastDraw > 0 ? now - lastDraw : 0;
    lastDraw = now;
    if (ms > 0) {
      smoothedMs = smoothedMs === 0 ? ms : smoothedMs + (ms - smoothedMs) * 0.1;
      stats.frameMs = smoothedMs;
      stats.fps = 1000 / smoothedMs;
    }
    if (quality.step(ms, ctx.store.state.quality)) resized = true;
  }

  return {
    scene, camera, renderer, stats,
    ball: ball.info,
    update(dt, time) {
      const state = ctx.store.state;
      venue.update(state, ctx.mod);
      rig.update(dt, state);
      ball.update(dt, time, state, ctx.mod, camera, venue.roomTint);
    },
    render() {
      measure();
      if (resized) applySize();
      renderer.info.reset();
      renderer.render(scene, camera);
      stats.drawCalls = renderer.info.render.calls;
      stats.triangles = renderer.info.render.triangles;
    },
    setView(view: CameraView) {
      ctx.store.set('camera.view', view);
    },
    dispose() {
      observer.disconnect();
      rig.dispose();
      scene.remove(venue.object, ball.object, camera);
      venue.dispose();
      ball.dispose();
      renderer.dispose();
    },
  };
}
