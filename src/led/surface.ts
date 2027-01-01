/* The LED frame buffer: one RGBA pixel per LED, with the few drawing operations the
   media engine needs. Colours are 0..255, alpha is 0..1. */
import { hexToRgb } from '../core/util';

export class Surface {
  w = 0; h = 0;
  data: Uint8ClampedArray = new Uint8ClampedArray(0);
  private words = new Uint32Array(0);
  // Clip rectangle: x0/y0 inclusive, x1/y1 exclusive.
  private x0 = 0; private y0 = 0; private x1 = 0; private y1 = 0;

  attach(image: ImageData): void {
    this.w = image.width; this.h = image.height;
    this.data = image.data;
    this.words = new Uint32Array(image.data.buffer);
    this.unclip();
  }

  clip(x0: number, y0: number, x1: number, y1: number): void {
    this.x0 = Math.max(0, Math.floor(x0)); this.y0 = Math.max(0, Math.floor(y0));
    this.x1 = Math.min(this.w, Math.floor(x1)); this.y1 = Math.min(this.h, Math.floor(y1));
  }

  unclip(): void { this.x0 = 0; this.y0 = 0; this.x1 = this.w; this.y1 = this.h; }

  clear(r: number, g: number, b: number): void {
    this.words.fill((255 << 24) | (b << 16) | (g << 8) | r);   // canvas pixels are RGBA bytes, little-endian words
  }

  /** Filled rectangle, clipped and alpha-blended over what is there. */
  fill(x: number, y: number, w: number, h: number, r: number, g: number, b: number, a = 1): void {
    const xa = Math.max(this.x0, x), xb = Math.min(this.x1, x + w);
    const ya = Math.max(this.y0, y), yb = Math.min(this.y1, y + h);
    if (xa >= xb || ya >= yb || a <= 0) return;
    const d = this.data;
    const keep = 1 - a;
    for (let py = ya; py < yb; py++) {
      let i = (py * this.w + xa) * 4;
      for (let px = xa; px < xb; px++, i += 4) {
        if (a >= 1) { d[i] = r; d[i + 1] = g; d[i + 2] = b; }
        else { d[i] = d[i] * keep + r * a; d[i + 1] = d[i + 1] * keep + g * a; d[i + 2] = d[i + 2] * keep + b * a; }
      }
    }
  }

  /** Average colour of the whole surface, 0..255, written into `out`. Samples a grid, not every LED. */
  average(out: Float32Array): void {
    const d = this.data;
    const step = Math.max(1, Math.floor(Math.sqrt((this.w * this.h) / 600))) * 4;
    let r = 0, g = 0, b = 0, n = 0;
    for (let i = 0; i < d.length; i += step) { r += d[i]; g += d[i + 1]; b += d[i + 2]; n++; }
    out[0] = n ? r / n : 0; out[1] = n ? g / n : 0; out[2] = n ? b / n : 0;
  }

  /** Cheap content hash, used to skip uploads when nothing changed. */
  hash(): number {
    const w = this.words;
    let h = 2166136261;
    for (let i = 0; i < w.length; i++) h = Math.imul(h ^ w[i], 16777619);
    return h >>> 0;
  }
}

/** A '#rrggbb' colour parsed once and kept until the string changes. */
export class Ink {
  r = 255; g = 255; b = 255;
  private hex = '';
  set(hex: string): this {
    if (hex !== this.hex) {
      this.hex = hex;
      const c = hexToRgb(hex);
      this.r = Math.round(c[0] * 255); this.g = Math.round(c[1] * 255); this.b = Math.round(c[2] * 255);
    }
    return this;
  }
}
