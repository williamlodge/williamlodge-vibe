/* The LED wall. A small canvas holds one pixel per LED; the media engine draws into it at up
   to 30 frames a second, and the venue screens and any standalone boards display it. */
import * as THREE from 'three';
import type { AppContext, LedAPI } from '../core/contracts';
import { outputLevel } from '../core/state';
import { clamp } from '../core/util';
import { Board } from './board';
import { Media } from './media';
import { Painter, type PaintInput } from './modes';
import { Surface } from './surface';
import { Wall } from './wall';

const REDRAW_HZ = 30;
const REDRAW_HZ_LOW_POWER = 15;
const REDUCED_MOTION_RATE = 0.35;   // how fast the animation clock runs when the visitor asked for less motion
const PROBE = 8;                    // side of the tiny canvas used to average an image or video frame

export function createLed(ctx: AppContext): LedAPI {
  const pixels = document.createElement('canvas');
  // Kept in memory rather than on the GPU: it is tiny, written pixel by pixel and uploaded as a texture.
  const g = pixels.getContext('2d', { willReadFrequently: true });
  const probe = document.createElement('canvas');
  probe.width = probe.height = PROBE;
  const probeG = probe.getContext('2d', { willReadFrequently: true });
  if (!g || !probeG) throw new Error('This browser cannot draw the LED wall.');

  const texture = new THREE.CanvasTexture(pixels);
  texture.magFilter = texture.minFilter = THREE.NearestFilter;   // the shader does its own filtering
  texture.generateMipmaps = false;
  texture.colorSpace = THREE.SRGBColorSpace;

  const wall = new Wall(ctx.stage.scene, texture);
  const surface = new Surface();
  const painter = new Painter();
  const media = new Media();
  const boards = new Set<Board>();
  const average = new Float32Array(3);

  let image: ImageData | null = null;
  let version = 0;            // counts changes to the picture
  let lastHash = -1;
  let drawnMedia = -1;        // media.version of the still image currently on the canvas, -1 when it is not an image
  let sinceRedraw = Infinity; // forces a draw on the first update
  let clock = 0;
  let countdownEnd = 0;       // performance.now() time the countdown reaches zero; 0 = not started
  let disposed = false;

  const nextMessage = (): void => {
    const led = ctx.store.state.led;
    const n = led.messages.length;
    if (n > 0) ctx.store.set('led.messageIndex', ((Math.floor(led.messageIndex) || 0) + 1) % n);
  };

  const input: PaintInput = {
    led: ctx.store.state.led, crossfader: 0.5, t: 0, dt: 0, reduced: false, audio: undefined, countdownLeft: -1, advance: nextMessage,
  };

  function resize(cols: number, rows: number): void {
    pixels.width = cols; pixels.height = rows;
    image = g!.createImageData(cols, rows);
    surface.attach(image);
    // A texture cannot change size in place: drop the GPU copy and let it be made again.
    texture.dispose();
    lastHash = -1; drawnMedia = -1; sinceRedraw = Infinity;
  }

  /** Cover-fit an image or video frame onto the LED canvas and measure its average colour. */
  function drawMedia(source: HTMLImageElement | HTMLVideoElement, sw: number, sh: number): void {
    const cols = pixels.width, rows = pixels.height;
    const scale = Math.max(cols / sw, rows / sh);
    const cw = cols / scale, ch = rows / scale;
    g!.imageSmoothingEnabled = true;
    g!.imageSmoothingQuality = 'high';
    g!.drawImage(source, (sw - cw) / 2, (sh - ch) / 2, cw, ch, 0, 0, cols, rows);
    probeG!.drawImage(pixels, 0, 0, PROBE, PROBE);
    const d = probeG!.getImageData(0, 0, PROBE, PROBE).data;
    let r = 0, gr = 0, b = 0;
    for (let i = 0; i < d.length; i += 4) { r += d[i]; gr += d[i + 1]; b += d[i + 2]; }
    average[0] = r / (PROBE * PROBE); average[1] = gr / (PROBE * PROBE); average[2] = b / (PROBE * PROBE);
    lastHash = -1;
    texture.needsUpdate = true;
    version++;
  }

  function redraw(dt: number): void {
    const state = ctx.store.state;
    const mode = state.led.mode;
    if (mode === 'video' && media.video && media.video.readyState >= 2) {
      drawMedia(media.video, media.video.videoWidth, media.video.videoHeight);
      drawnMedia = -1;
      return;
    }
    if (mode === 'image' && media.image) {
      if (drawnMedia !== media.version) {                   // a still only needs drawing once
        drawMedia(media.image, media.image.naturalWidth, media.image.naturalHeight);
        drawnMedia = media.version;
      }
      return;
    }
    drawnMedia = -1;
    const reduced = state.quality.reducedMotion;
    const step = dt * (reduced ? REDUCED_MOTION_RATE : 1);
    clock += step;
    input.led = state.led;
    input.crossfader = state.mixer.crossfader;
    input.t = clock; input.dt = step; input.reduced = reduced;
    input.audio = ctx.audio;
    input.countdownLeft = countdownEnd ? Math.max(0, (countdownEnd - performance.now()) / 1000) : -1;
    painter.paint(surface, mode, input);
    const hash = surface.hash();
    if (hash === lastHash) return;                          // nothing moved: keep the texture as it is
    lastHash = hash;
    g!.putImageData(image!, 0, 0);
    surface.average(average);
    texture.needsUpdate = true;
    version++;
  }

  return {
    pixels,
    media: media.info,
    setImage: (file) => media.setImage(file),
    setVideo: (file) => media.setVideo(file),
    clearMedia: () => media.clear(),
    nextMessage,
    startCountdown() {
      ctx.store.set('led.mode', 'countdown');
      countdownEnd = performance.now() + Math.max(0, Number(ctx.store.state.led.countdownSeconds) || 0) * 1000;
    },

    mountBoard(host) {
      const board = new Board(host);
      boards.add(board);
      return () => { boards.delete(board); board.dispose(); };
    },

    update(dt) {
      if (disposed) return;
      const state = ctx.store.state, led = state.led;
      if (wall.configure(led.layout, led.aspect, led.pitch)) resize(wall.grid.cols, wall.grid.rows);
      media.run(led.mode === 'video');

      sinceRedraw += dt;
      const interval = 1 / (state.quality.lowPower ? REDRAW_HZ_LOW_POWER : REDRAW_HZ);
      // The small allowance stops a 60 Hz frame that lands a hair early from halving the rate.
      if (sinceRedraw + 0.002 >= interval) {
        redraw(Number.isFinite(sinceRedraw) ? Math.min(sinceRedraw, 0.25) : 0);
        sinceRedraw = 0;
      }

      const level = clamp(led.brightness) * (ctx.mod?.led ?? 1) * outputLevel(state);
      wall.update(level, led.glow, led.seams, average, ctx.env?.haze ?? 0, dt);
      for (const board of boards) board.draw(pixels, version, level, led.glow, led.seams, wall.grid.perCabinet);
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      for (const board of boards) board.dispose();
      boards.clear();
      media.clear();
      wall.dispose();
      texture.dispose();
    },
  };
}
