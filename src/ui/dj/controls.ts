/* Controls the DJ surface needs that the shared kit does not have: a fader whose cap
   tracks the pointer exactly and has a centre detent (pitch, crossfader), and the
   canvas sizing every DJ display shares. */
import { h } from '../kit';
import { clamp } from '../../core/util';

export interface RangeCtlOpts {
  label: string;
  axis: 'x' | 'y';
  min: number; max: number;
  /** One arrow-key press. Page keys move five of these. */
  step: number;
  /** The value the cap snaps to while dragging and returns to on double-click. */
  detent: number;
  /** How close to the detent a drag has to be to snap. */
  snap: number;
  text: (v: number) => string;
  /** The live value, read at the moment of a key press. */
  get: () => number;
  set: (v: number) => void;
  class?: string;
}
export interface RangeCtl { el: HTMLElement; show(v: number): void }

/** Fader with absolute drag: press anywhere on the track and the cap goes there.
    It holds no value of its own; the owner calls `show` with the current one each frame. */
export function rangeCtl(o: RangeCtlOpts): RangeCtl {
  const cap = h('div', { class: 'dj-cap' });
  const el = h('div', {
    class: `dj-range dj-range-${o.axis} ${o.class ?? ''}`.trim(), role: 'slider', tabindex: 0,
    'aria-label': o.label, 'aria-orientation': o.axis === 'x' ? 'horizontal' : 'vertical',
    'aria-valuemin': o.min, 'aria-valuemax': o.max,
  }, cap);
  const span = o.max - o.min;
  let shown = NaN;
  let grab = 0; // pointer offset from the cap centre, so grabbing the cap does not make it jump

  const fromPointer = (e: PointerEvent): number => {
    const box = el.getBoundingClientRect();
    const capSize = o.axis === 'x' ? cap.offsetWidth : cap.offsetHeight;
    const travel = (o.axis === 'x' ? box.width : box.height) - capSize;
    const along = o.axis === 'x' ? e.clientX - box.left : box.bottom - e.clientY;
    return o.min + clamp((along - capSize / 2 - grab) / Math.max(1, travel)) * span;
  };
  const write = (v: number, snap: boolean) => {
    v = clamp(v, o.min, o.max);
    if (snap && Math.abs(v - o.detent) < o.snap) v = o.detent;
    o.set(v);
  };

  el.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    el.setPointerCapture(e.pointerId);
    el.focus();
    grab = 0;
    if (e.target === cap) {
      const box = cap.getBoundingClientRect();
      grab = o.axis === 'x' ? e.clientX - (box.left + box.width / 2) : (box.top + box.height / 2) - e.clientY;
    }
    write(fromPointer(e), true);
  });
  el.addEventListener('pointermove', (e) => { if (el.hasPointerCapture(e.pointerId)) write(fromPointer(e), true); });
  el.addEventListener('dblclick', () => o.set(o.detent));
  el.addEventListener('keydown', (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const d = ({ ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1, PageUp: 5, PageDown: -5 } as Record<string, number>)[e.key];
    if (d !== undefined) { e.preventDefault(); write(o.get() + d * o.step, false); }
    else if (e.key === 'Home') { e.preventDefault(); o.set(o.min); }
    else if (e.key === 'End') { e.preventDefault(); o.set(o.max); }
  });

  return {
    el,
    show(v) {
      if (v === shown) return;
      shown = v;
      el.style.setProperty('--t', String((v - o.min) / span));
      el.setAttribute('aria-valuenow', String(Math.round(v * 1000) / 1000));
      el.setAttribute('aria-valuetext', o.text(v));
    },
  };
}

/** Match a canvas's pixel size to its CSS size and the screen's pixel ratio. Returns true if it changed. */
export function fitCanvas(canvas: HTMLCanvasElement): boolean {
  const ratio = Math.min(window.devicePixelRatio || 1, 3);
  const w = Math.round(canvas.clientWidth * ratio), hgt = Math.round(canvas.clientHeight * ratio);
  if (canvas.width === w && canvas.height === hgt) return false;
  canvas.width = w;
  canvas.height = hgt;
  return true;
}

/** Light or unlight a key, keeping aria-pressed in step. Touches the DOM only on a change. */
export function setLit(btn: HTMLElement, on: boolean): void {
  if (btn.classList.contains('lit') === on) return;
  btn.classList.toggle('lit', on);
  btn.setAttribute('aria-pressed', on ? 'true' : 'false');
}

/** Screen colours for canvas drawing. They mirror the tokens in kit.css. */
export const INK = '#ECE9E1', LEGEND = '#9A9CA3', DIM = '#5D6068', EDGE = '#3A3D44';
export const GO = '#D8FF65', DATA = '#78E7FF', CUE = '#FFB23E';
