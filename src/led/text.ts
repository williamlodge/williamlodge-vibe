/* Text as LEDs: glyph drawing, single runs, and wrapped blocks with per-letter effects.
   Strings are only ever read character by character and turned into pixels. */
import { BOX, glyphIndex, type Font } from './fonts';
import type { Surface } from './surface';

/** LEDs between letters for a given integer scale and the 0..1 spacing control. */
export const letterGap = (scale: number, spacing: number): number => Math.max(1, Math.round(scale * (0.5 + spacing * 1.5)));

/** Integer LED scale for the 0..1 size control, so the tallest setting nearly fills `rows`. */
export function textScale(font: Font, size: number, rows: number): number {
  const max = Math.max(1, Math.floor((rows - 1) / font.h));
  return Math.max(1, Math.round(1 + (max - 1) * Math.pow(Math.min(1, Math.max(0, size)), 1.5)));
}

export const runWidth = (chars: number, font: Font, scale: number, gap: number): number =>
  chars <= 0 ? 0 : chars * font.w * scale + (chars - 1) * gap;

const lit = (font: Font, base: number, gx: number, gy: number): boolean =>
  gx >= 0 && gx < font.w && gy >= 0 && gy < font.h && (font.rows[base + gy] & (1 << (font.w - 1 - gx))) !== 0;

export function drawGlyph(s: Surface, font: Font, glyph: number, x: number, y: number, scale: number,
  r: number, g: number, b: number, a: number): void {
  const { w, h, rows } = font;
  if (x >= s.w || y >= s.h || x + w * scale <= 0 || y + h * scale <= 0) return;
  const base = glyph * h;
  for (let gy = 0; gy < h; gy++) {
    const mask = rows[base + gy];
    if (!mask) continue;
    for (let gx = 0; gx < w; gx++) {
      if (!(mask & (1 << (w - 1 - gx)))) continue;
      if (!font.hairline || scale === 1 || glyph === BOX) { s.fill(x + gx * scale, y + gy * scale, scale, scale, r, g, b, a); continue; }
      // Hairline: a one-LED stroke from this pixel's centre to each lit neighbour to the right and below.
      const cx = x + gx * scale + (scale >> 1), cy = y + gy * scale + (scale >> 1);
      const right = lit(font, base, gx + 1, gy), down = lit(font, base, gx, gy + 1);
      s.fill(cx, cy, right ? scale : 1, 1, r, g, b, a);
      if (down) s.fill(cx, cy + 1, 1, scale - 1, r, g, b, a);
      // Diagonals only where no square path already joins the two pixels.
      if (lit(font, base, gx + 1, gy + 1) && !right && !down) for (let i = 1; i < scale; i++) s.fill(cx + i, cy + i, 1, 1, r, g, b, a);
      if (lit(font, base, gx - 1, gy + 1) && !lit(font, base, gx - 1, gy) && !down) for (let i = 1; i < scale; i++) s.fill(cx - i, cy + i, 1, 1, r, g, b, a);
    }
  }
}

/** Draw characters [from, to) of `text` on one line with its left edge at x. */
export function drawRun(s: Surface, text: string, from: number, to: number, x: number, y: number, font: Font,
  scale: number, gap: number, r: number, g: number, b: number, a = 1): void {
  const advance = font.w * scale + gap;
  for (let i = from; i < to; i++, x += advance) {
    if (x + advance <= 0) continue;
    if (x >= s.w) break;
    const code = text.charCodeAt(i);
    if (code !== 32) drawGlyph(s, font, glyphIndex(code), x, y, scale, r, g, b, a);
  }
}

/** Per-letter effects for the 'animated' mode. */
export const FX = { None: 0, Wave: 1, Typewriter: 2, Pulse: 3, Alternating: 4 } as const;
export type Fx = (typeof FX)[keyof typeof FX];

const MAX_LINES = 32;

/** A message wrapped to the wall. `fit` is cheap to call every frame: it only re-wraps when an input changed. */
export class TextBlock {
  text = '';
  scale = 1; gap = 1;
  lines = 0; width = 0; height = 0;
  /** Characters that will be drawn, for effects that count letters. */
  letters = 0;
  private font: Font | null = null;
  private size = -1; private spacing = -1; private cols = 0; private rows = 0; private shrink = true;
  private starts = new Int32Array(MAX_LINES);
  private ends = new Int32Array(MAX_LINES);

  /** Wrap `text` into cols x rows at the largest scale up to the size control that fits.
      With `shrink` false the height is unlimited (vertical scrolling). */
  fit(text: string, font: Font, size: number, spacing: number, cols: number, rows: number, shrink = true): void {
    if (text === this.text && font === this.font && size === this.size && spacing === this.spacing
      && cols === this.cols && rows === this.rows && shrink === this.shrink) return;
    this.text = text; this.font = font; this.size = size; this.spacing = spacing;
    this.cols = cols; this.rows = rows; this.shrink = shrink;
    for (let scale = textScale(font, size, rows); scale >= 1; scale--) {
      if (this.wrap(scale) || scale === 1) break;
    }
  }

  private wrap(scale: number): boolean {
    const font = this.font!, text = this.text, n = text.length;
    const gap = letterGap(scale, this.spacing);
    const advance = font.w * scale + gap;
    const margin = this.cols > 48 ? 2 : 0;
    const perLine = Math.max(1, Math.floor((this.cols - margin * 2 + gap) / advance));
    const lineStep = font.h * scale + Math.max(1, scale);
    let lines = 0, i = 0, widest = 0, letters = 0, fits = true;
    while (i < n && lines < MAX_LINES) {
      while (i < n && text.charCodeAt(i) === 32) i++;
      if (i >= n) break;
      const start = i;
      let j = i, lastSpace = -1;
      while (j < n && j - start < perLine && text.charCodeAt(j) !== 10) {
        if (text.charCodeAt(j) === 32) lastSpace = j;
        j++;
      }
      let end = j;
      if (j >= n || text.charCodeAt(j) === 10 || text.charCodeAt(j) === 32) i = j + 1;
      else if (lastSpace > start) { end = lastSpace; i = lastSpace + 1; }
      else { fits = false; i = j; }                          // a word wider than the wall: break it if we cannot shrink
      while (end > start && text.charCodeAt(end - 1) === 32) end--;
      this.starts[lines] = start; this.ends[lines] = end;
      widest = Math.max(widest, runWidth(end - start, font, scale, gap));
      letters += end - start;
      lines++;
    }
    let height = lines * lineStep - Math.max(1, scale);
    if (i < n) fits = false;
    if (this.shrink && height > this.rows) {
      fits = false;
      lines = Math.max(1, Math.floor((this.rows + Math.max(1, scale)) / lineStep));   // last resort: drop the lines that do not fit
      height = lines * lineStep - Math.max(1, scale);
    }
    this.scale = scale; this.gap = gap; this.lines = lines; this.width = widest; this.height = Math.max(0, height); this.letters = letters;
    return fits;
  }

  /** Letters per second for the typewriter effect: long messages type faster so none takes more than about 4 s. */
  typeRate(): number { return Math.max(12, this.letters / 4); }

  /** Draw with the block's top edge at `top` and shifted `dx` LEDs sideways. `t` drives the per-letter effect. */
  draw(s: Surface, dx: number, top: number, align: string, r: number, g: number, b: number, a = 1, fx: Fx = FX.None, t = 0): void {
    const font = this.font;
    if (!font) return;
    const { scale, gap, text } = this;
    const advance = font.w * scale + gap;
    const lineStep = font.h * scale + Math.max(1, scale);
    const margin = this.cols > 48 ? 2 : 0;
    // Typewriter: letters appear one by one, hold, then start again.
    const typed = fx === FX.Typewriter ? Math.floor(t * this.typeRate()) : Infinity;
    let k = 0;
    for (let line = 0; line < this.lines; line++) {
      const from = this.starts[line], to = this.ends[line];
      const w = runWidth(to - from, font, scale, gap);
      let x = dx + (align === 'left' ? margin : align === 'right' ? this.cols - margin - w : Math.floor((this.cols - w) / 2));
      const y = top + line * lineStep;
      for (let i = from; i < to; i++, x += advance, k++) {
        const code = text.charCodeAt(i);
        if (k >= typed) {
          if (k === typed) s.fill(x, y, font.w * scale, font.h * scale, r, g, b, a * 0.8);   // the cursor
          return;
        }
        if (code === 32) continue;
        let yy = y, aa = a, cr = r, cg = g, cb = b;
        if (fx === FX.Wave) yy += Math.round(Math.sin(t * 3 + k * 0.55) * Math.max(1, scale * 1.2));
        else if (fx === FX.Pulse) aa *= 0.3 + 0.7 * (0.5 + 0.5 * Math.sin(t * 3 - k * 0.45));
        else if (fx === FX.Alternating) {
          // Neighbouring letters trade places between the text colour and its rotated accent.
          const swing = 0.5 + 0.5 * Math.sin(t * 1.6);
          const m = k & 1 ? 1 - swing : swing;
          cr = r + (g - r) * m; cg = g + (b - g) * m; cb = b + (r - b) * m;
        }
        drawGlyph(s, font, glyphIndex(code), x, yy, scale, cr, cg, cb, aa);
      }
    }
  }
}
