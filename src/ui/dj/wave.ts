/* The two waveform displays of a deck: the whole-track overview (click or drag to seek)
   and a zoomed strip that scrolls under a fixed playhead. Both redraw only when the
   track, its markers, the canvas size or the playhead pixel actually changed. */
import type { DeckInfo } from '../../core/contracts';
import { clamp, formatTime } from '../../core/util';
import { h } from '../kit';
import { fitCanvas, INK, LEGEND, DIM, EDGE, GO, DATA, CUE } from './controls';

/** Seconds of track visible in the zoomed strip. */
const ZOOM_SECONDS = 8;
const DIGITS = ['1', '2', '3', '4'];

export interface WaveView {
  overview: HTMLCanvasElement;
  zoom: HTMLCanvasElement;
  /** `sizeGen` changes whenever a canvas may have been resized; `paged` swaps scrolling for page turns. */
  draw(info: DeckInfo, sizeGen: number, paged: boolean): void;
}

export function waveView(deckName: string, seek: (seconds: number) => void): WaveView {
  const overview = h('canvas', {
    class: 'dj-ov', role: 'slider', tabindex: 0, 'aria-label': `Deck ${deckName} track position`,
    'aria-valuemin': 0, title: 'Click or drag to move through the track',
  });
  const zoom = h('canvas', { class: 'dj-zoom', 'aria-hidden': 'true' });
  // The overview's waveform and markers are drawn once into this layer, then copied under the playhead.
  const layer = document.createElement('canvas');
  const og = overview.getContext('2d'), zg = zoom.getContext('2d'), lg = layer.getContext('2d');

  // What the canvases currently show, to tell when a redraw is needed.
  let gen = -1, ratio = 1;
  let peaks: Float32Array | null = null;
  let loaded = false, duration = 0, bpm = 0, beatOffset = 0, cue = 0, loopStart = -1, loopEnd = -1;
  const hot = [-1, -1, -1, -1];
  let headPx = -1, zoomPos = NaN, zoomPaged = false, position = 0, second = -1;
  // Seconds-to-pixels mapping for whichever display is being painted. Kept here, with one
  // shared function, so that painting a frame creates no objects.
  let mapFrom = 0, mapScale = 1, font = '';
  const x = (t: number): number => (t - mapFrom) * mapScale;

  function paintLayer(): void {
    if (!lg) return;
    const w = layer.width, hgt = layer.height, mid = hgt / 2;
    lg.clearRect(0, 0, w, hgt);
    if (!loaded || !peaks || duration <= 0) {
      lg.fillStyle = EDGE;
      lg.fillRect(0, Math.floor(mid), w, Math.max(1, Math.round(ratio)));
      return;
    }
    mapFrom = 0;
    mapScale = w / duration;
    if (loopStart >= 0) {
      lg.globalAlpha = 0.22;
      lg.fillStyle = GO;
      lg.fillRect(x(loopStart), 0, Math.max(ratio, x(loopEnd) - x(loopStart)), hgt);
      lg.globalAlpha = 1;
    }
    // Waveform as narrow bars, each the loudest peak it covers.
    const bar = Math.max(2, Math.round(2 * ratio)), gap = Math.max(1, Math.round(ratio)), n = peaks.length;
    lg.fillStyle = LEGEND;
    for (let px = 0; px < w; px += bar + gap) {
      const from = Math.floor((px / w) * n), to = Math.min(n, Math.max(from + 1, Math.ceil(((px + bar + gap) / w) * n)));
      let p = 0;
      for (let i = from; i < to; i++) if (peaks[i] > p) p = peaks[i];
      const tall = Math.max(ratio, p * (hgt - 8 * ratio));
      lg.fillRect(px, mid - tall / 2, bar, tall);
    }
    // Beat grid along the bottom edge, thinned until the ticks are readable.
    if (bpm > 0) {
      const beat = 60 / bpm;
      let every = 1;
      while (x(beat * every) < 6 * ratio && every < 1024) every *= 4;
      lg.fillStyle = DIM;
      for (let t = beatOffset; t < duration; t += beat * every) lg.fillRect(Math.round(x(t)), hgt - 3 * ratio, Math.max(1, Math.round(ratio)), 3 * ratio);
    }
    paintMarkers(lg, hgt);
  }

  /** Cue point and hot cues, shared by both displays. */
  function paintMarkers(g: CanvasRenderingContext2D, hgt: number): void {
    const line = Math.max(1, Math.round(ratio)), flag = 5 * ratio;
    g.font = font;
    g.textBaseline = 'top';
    for (let i = 0; i < 4; i++) {
      if (hot[i] < 0) continue;
      const px = Math.round(x(hot[i]));
      g.fillStyle = DATA;
      g.fillRect(px, 0, line, hgt);
      g.fillRect(px, 0, flag * 1.6, flag * 1.8);
      g.fillStyle = '#060708';
      g.fillText(DIGITS[i], px + ratio * 1.5, ratio);
    }
    const px = Math.round(x(cue));
    g.fillStyle = CUE;
    g.fillRect(px, 0, line, hgt);
    g.beginPath();
    g.moveTo(px - flag, hgt);
    g.lineTo(px + flag + line, hgt);
    g.lineTo(px + line / 2, hgt - flag * 1.4);
    g.fill();
  }

  function paintOverview(): void {
    if (!og) return;
    const w = overview.width, hgt = overview.height;
    og.clearRect(0, 0, w, hgt);
    og.drawImage(layer, 0, 0);
    if (!loaded || duration <= 0) return;
    // Dim what has already played, then the playhead on top.
    og.fillStyle = 'rgba(10,11,13,.62)';
    og.fillRect(0, 0, headPx, hgt);
    og.fillStyle = INK;
    og.fillRect(headPx - Math.round(ratio), 0, Math.max(2, Math.round(2 * ratio)), hgt);
  }

  function paintZoom(centre: number): void {
    if (!zg) return;
    const w = zoom.width, hgt = zoom.height, mid = hgt / 2;
    zg.clearRect(0, 0, w, hgt);
    if (!loaded || !peaks || duration <= 0) {
      zg.fillStyle = EDGE;
      zg.fillRect(0, Math.floor(mid), w, Math.max(1, Math.round(ratio)));
      return;
    }
    const perSecond = w / ZOOM_SECONDS, t0 = centre - ZOOM_SECONDS / 2, t1 = t0 + ZOOM_SECONDS;
    mapFrom = t0;
    mapScale = perSecond;
    if (loopStart >= 0 && loopEnd > t0 && loopStart < t1) {
      zg.globalAlpha = 0.16;
      zg.fillStyle = GO;
      zg.fillRect(x(loopStart), 0, x(loopEnd) - x(loopStart), hgt);
      zg.globalAlpha = 1;
    }
    if (bpm > 0) {
      const beat = 60 / bpm, line = Math.max(1, Math.round(ratio));
      const first = Math.ceil((Math.max(t0, 0) - beatOffset) / beat);
      for (let k = first; beatOffset + k * beat < Math.min(t1, duration); k++) {
        // Every fourth beat is a bar line: full height and brighter.
        const bar = ((k % 4) + 4) % 4 === 0;
        zg.fillStyle = bar ? DIM : EDGE;
        zg.fillRect(Math.round(x(beatOffset + k * beat)), bar ? 0 : hgt * 0.2, line, bar ? hgt : hgt * 0.6);
      }
    }
    // The overview peaks are all the engine gives us, so the strip interpolates between them.
    const bar = Math.max(2, Math.round(2 * ratio)), gap = Math.max(1, Math.round(ratio)), last = peaks.length - 1;
    zg.fillStyle = DIM;
    let played = true;
    for (let px = 0; px < w; px += bar + gap) {
      const t = t0 + (px + bar / 2) / perSecond;
      if (t < 0 || t > duration) continue;
      if (played && t >= position) { played = false; zg.fillStyle = LEGEND; }
      const f = (t / duration) * last, i = Math.floor(f);
      const p = peaks[i] + (peaks[Math.min(last, i + 1)] - peaks[i]) * (f - i);
      const tall = Math.max(ratio, p * (hgt - 6 * ratio));
      zg.fillRect(px, mid - tall / 2, bar, tall);
    }
    paintMarkers(zg, hgt);
    zg.fillStyle = INK;
    zg.fillRect(Math.round(x(position)) - Math.round(ratio), 0, Math.max(2, Math.round(2 * ratio)), hgt);
  }

  const seekTo = (e: PointerEvent) => {
    const box = overview.getBoundingClientRect();
    if (loaded && duration > 0) seek(clamp((e.clientX - box.left) / Math.max(1, box.width)) * duration);
  };
  overview.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    overview.setPointerCapture(e.pointerId);
    overview.focus();
    seekTo(e);
  });
  overview.addEventListener('pointermove', (e) => { if (overview.hasPointerCapture(e.pointerId)) seekTo(e); });
  overview.addEventListener('keydown', (e) => {
    if (!loaded || e.altKey || e.ctrlKey || e.metaKey) return;
    const d = ({ ArrowRight: 5, ArrowUp: 5, ArrowLeft: -5, ArrowDown: -5, PageUp: 30, PageDown: -30 } as Record<string, number>)[e.key];
    if (d !== undefined) { e.preventDefault(); seek(clamp(position + d, 0, duration)); }
    else if (e.key === 'Home') { e.preventDefault(); seek(0); }
  });

  return {
    overview, zoom,
    draw(info, sizeGen, paged) {
      let stale = false;
      if (gen !== sizeGen) {
        gen = sizeGen;
        ratio = Math.min(window.devicePixelRatio || 1, 3);
        font = `${Math.round(8 * ratio)}px 'DM Mono', monospace`;
        if (fitCanvas(overview)) { layer.width = overview.width; layer.height = overview.height; stale = true; }
        if (fitCanvas(zoom)) stale = true;
      }
      const a = info.loop ? info.loop.start : -1, b = info.loop ? info.loop.end : -1;
      if (peaks !== info.peaks || loaded !== info.loaded || duration !== info.duration || bpm !== info.bpm
        || beatOffset !== info.beatOffset || cue !== info.cuePoint || loopStart !== a || loopEnd !== b) {
        peaks = info.peaks; loaded = info.loaded; duration = info.duration; bpm = info.bpm;
        beatOffset = info.beatOffset; cue = info.cuePoint; loopStart = a; loopEnd = b;
        stale = true;
      }
      for (let i = 0; i < 4; i++) {
        const t = info.hotCues[i] ?? -1;
        if (hot[i] !== t) { hot[i] = t; stale = true; }
      }
      position = info.position;
      if (overview.width === 0) return; // hidden: nothing to draw on

      if (stale) paintLayer();
      const px = loaded && duration > 0 ? Math.round((position / duration) * overview.width) : 0;
      if (stale || px !== headPx) { headPx = px; paintOverview(); }
      if (stale || position !== zoomPos || paged !== zoomPaged) {
        zoomPos = position;
        zoomPaged = paged;
        // Paged: the strip stands still and the playhead crosses it, then it turns the page.
        paintZoom(paged ? (Math.floor(position / ZOOM_SECONDS) + 0.5) * ZOOM_SECONDS : position);
      }
      const s = Math.floor(position);
      if (stale || s !== second) {
        second = s;
        overview.setAttribute('aria-valuemax', String(Math.round(duration)));
        overview.setAttribute('aria-valuenow', String(s));
        overview.setAttribute('aria-valuetext', formatTime(s));
      }
    },
  };
}
