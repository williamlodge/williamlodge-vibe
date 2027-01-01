/* The media engine: draws each display mode into the LED frame buffer.
   Image and video frames are drawn by index.ts straight onto the canvas; everything else is here. */
import type { AudioAPI, DeckInfo } from '../core/contracts';
import type { LedMode, ShowState } from '../core/state';
import { clamp, formatTime, lerp } from '../core/util';
import { FONTS, fontFor, glyphIndex, type Font } from './fonts';
import { Ink, type Surface } from './surface';
import { FX, TextBlock, drawGlyph, drawRun, letterGap, runWidth, textScale, type Fx } from './text';
import { ABSTRACTS, SHADERS, px, type Visual } from './visuals';

export interface PaintInput {
  led: ShowState['led'];
  crossfader: number;
  /** Animation clock in seconds. It runs slow when the visitor asked for reduced motion. */
  t: number;
  /** Seconds since the previous redraw. */
  dt: number;
  reduced: boolean;
  audio: AudioAPI | undefined;
  /** Seconds left on the countdown, 0 when it has finished, -1 when it has not been started. */
  countdownLeft: number;
  /** Step to the next message in the queue. */
  advance: () => void;
}

const TRANSITION_SECONDS = 0.7;
const EFFECT_SECONDS = 7;
const ABSTRACT_SECONDS = 14;
const ABSTRACT_FADE = 1.5;
const BANDS = 64;

// House colours, 0..255.
const LIME = [216, 255, 101], CYAN = [120, 231, 255], VIOLET = [168, 140, 255];
const DECK_COLORS = [CYAN, VIOLET];

const DAYS = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
// Seven-segment digits, bits a..g from the lowest: top, upper right, lower right, bottom, lower left, upper left, middle.
const SEGMENTS = [0x3f, 0x06, 0x5b, 0x4f, 0x66, 0x6d, 0x7d, 0x07, 0x7f, 0x6f];

const smooth = (p: number): number => p * p * (3 - 2 * p);

export function currentMessage(led: ShowState['led']): string {
  const n = Array.isArray(led.messages) ? led.messages.length : 0;
  if (!n) return 'VIBE';
  const i = (((Math.floor(led.messageIndex) || 0) % n) + n) % n;
  const m = led.messages[i];
  return typeof m === 'string' && m.length ? m : ' ';
}

/** What the track mode shows for one deck, rebuilt only when a visible value changes. */
class DeckText {
  name = 'NO TRACK'; bpm = '--- BPM'; time = '-:--'; elapsed = '-:--'; remaining = '-:--';
  progress = 0; loaded = false; playing = false;
  private kName = ''; private kBpm = -1; private kPos = -1; private kDur = -1;

  read(info: DeckInfo | undefined): void {
    if (!info || !info.loaded) {
      if (this.loaded || this.kPos !== -1) { this.name = 'NO TRACK'; this.bpm = '--- BPM'; this.time = this.elapsed = this.remaining = '-:--'; this.kName = ''; this.kBpm = -1; this.kPos = -1; }
      this.loaded = false; this.playing = false; this.progress = 0;
      return;
    }
    this.loaded = true; this.playing = info.playing;
    this.progress = info.duration > 0 ? clamp(info.position / info.duration) : 0;
    if (info.name !== this.kName) { this.kName = info.name; this.name = (info.name || 'UNTITLED').slice(0, 120); }
    const bpm = Math.round(info.bpm * (info.rate || 1) * 10);
    if (bpm !== this.kBpm) { this.kBpm = bpm; this.bpm = bpm > 0 ? `${(bpm / 10).toFixed(1)} BPM` : '--- BPM'; }
    const pos = Math.floor(info.position), dur = Math.floor(info.duration);
    if (pos !== this.kPos || dur !== this.kDur) {
      this.kPos = pos; this.kDur = dur;
      this.elapsed = formatTime(pos);
      this.remaining = `-${formatTime(Math.max(0, dur - pos))}`;
      this.time = `${this.elapsed} / ${this.remaining}`;
    }
  }
}

export class Painter {
  private ink = new Ink();
  private paper = new Ink();
  private mode: LedMode | '' = '';
  private entered = 0;            // clock time at which the current mode started

  // Message slot shared by static, animated and rotate: the current block and the one it replaced.
  private cur = new TextBlock();
  private prev = new TextBlock();
  private curText: string | null = null;
  private prevText = '';
  private swapAt = -Infinity;
  private rotateAt = 0;

  private scroll = 0;
  private scrollText = '';
  private scrollDir = '';
  private scrollBlock = new TextBlock();

  private levels = new Float32Array(BANDS);
  private peaks = new Float32Array(BANDS);
  private holds = new Float32Array(BANDS);
  private heights = new Int16Array(BANDS);
  private idle = 1;               // 1 = no audio signal, show the stand-in animation

  private headline = new TextBlock();
  private body = new TextBlock();
  private label = new TextBlock();
  private announceKey = ['', '', ''];
  private announceHead = '';
  private announceBody = '';

  private date = new Date();
  private dateKey = 0;
  private dateText = '';
  private seg = { th: 1, len: 1, w: 3, h: 5, gap: 1, total: 0 };
  private decks = [new DeckText(), new DeckText()];

  /** Draw one frame of `mode`. Image and video without a file loaded arrive here too and get a placeholder. */
  paint(s: Surface, mode: LedMode, input: PaintInput): void {
    if (mode !== this.mode) { this.mode = mode; this.entered = input.t; this.rotateAt = input.t; this.scroll = 0; }
    this.ink.set(input.led.text.color);
    this.paper.set(input.led.text.bg);
    s.unclip();
    s.clear(this.paper.r, this.paper.g, this.paper.b);
    switch (mode) {
      case 'scroll': this.paintScroll(s, input); break;
      case 'static': this.paintMessage(s, input, FX.None, 0); break;
      case 'animated': this.paintAnimated(s, input); break;
      case 'rotate': this.paintRotate(s, input); break;
      case 'spectrum': this.paintSpectrum(s, input); break;
      case 'waveform': this.paintWaveform(s, input); break;
      case 'abstract': this.paintAbstract(s, input); break;
      case 'shader': this.visual(s, SHADERS[(((Math.floor(input.led.shader) || 0) % SHADERS.length) + SHADERS.length) % SHADERS.length], input.t, 1); break;
      case 'clock': this.paintClock(s); break;
      case 'countdown': this.paintCountdown(s, input); break;
      case 'announce': this.paintAnnounce(s, input); break;
      case 'logo': this.paintLogo(s, input); break;
      case 'track': this.paintTrack(s, input); break;
      case 'image': this.paintNoSignal(s, 'NO IMAGE'); break;
      case 'video': this.paintNoSignal(s, 'NO VIDEO'); break;
    }
    s.unclip();
  }

  /* ---------- text modes ---------- */

  private paintScroll(s: Surface, input: PaintInput): void {
    const { led } = input;
    const text = led.text, msg = currentMessage(led), font = fontFor(text.font);
    if (msg !== this.scrollText || text.direction !== this.scrollDir) { this.scrollText = msg; this.scrollDir = text.direction; this.scroll = 0; }
    const vertical = text.direction === 'up' || text.direction === 'down';
    const span = vertical ? s.h : s.w;
    this.scroll += span * lerp(0.1, 1, clamp(text.speed)) * (vertical ? 0.6 : 1) * input.dt;
    const travelled = Math.floor(this.scroll);
    const { r, g, b } = this.ink;
    let length: number;
    if (vertical) {
      const block = this.scrollBlock;
      block.fit(msg, font, text.size, text.spacing, s.w, s.h, false);
      length = block.height;
      block.draw(s, 0, text.direction === 'up' ? s.h - travelled : travelled - length, text.align, r, g, b);
    } else {
      // On a narrow screen the width, not the height, limits how large a letter can usefully be.
      const scale = textScale(font, text.size, Math.min(s.h, s.w * 0.6)), gap = letterGap(scale, text.spacing);
      length = runWidth(msg.length, font, scale, gap);
      const x = text.direction === 'left' ? s.w - travelled : travelled - length;
      drawRun(s, msg, 0, msg.length, x, Math.floor((s.h - font.h * scale) / 2), font, scale, gap, r, g, b);
    }
    // Once the message has fully left the wall, bring on the next one.
    if (travelled > span + length) { this.scroll = 0; input.advance(); }
  }

  /** The current message, wrapped and centred, with the chosen transition whenever the message changes. */
  private paintMessage(s: Surface, input: PaintInput, fx: Fx, fxTime: number): void {
    const { led, t } = input;
    const text = led.text, msg = currentMessage(led), font = fontFor(text.font);
    if (msg !== this.curText) {
      if (this.curText !== null) {
        const old = this.cur;
        this.cur = this.prev; this.prev = old;
        this.prevText = this.curText; this.swapAt = t;
      }
      this.curText = msg;
    }
    const cur = this.cur, prev = this.prev;
    cur.fit(msg, font, text.size, text.spacing, s.w, s.h);
    const top = Math.floor((s.h - cur.height) / 2);
    const { r, g, b } = this.ink;
    const p = text.transition === 'cut' ? 1 : clamp((t - this.swapAt) / TRANSITION_SECONDS);
    if (p >= 1) { cur.draw(s, 0, top, text.align, r, g, b, 1, fx, fxTime); return; }
    prev.fit(this.prevText, font, text.size, text.spacing, s.w, s.h);
    const prevTop = Math.floor((s.h - prev.height) / 2);
    if (text.transition === 'fade') {
      prev.draw(s, 0, prevTop, text.align, r, g, b, 1 - p);
      cur.draw(s, 0, top, text.align, r, g, b, p, fx, fxTime);
    } else if (text.transition === 'wipe') {
      const edge = Math.round(smooth(p) * s.w);
      prev.draw(s, 0, prevTop, text.align, r, g, b);
      s.clip(0, 0, edge, s.h);
      s.fill(0, 0, edge, s.h, this.paper.r, this.paper.g, this.paper.b);
      cur.draw(s, 0, top, text.align, r, g, b, 1, fx, fxTime);
      s.unclip();
      s.fill(edge, 0, 1, s.h, r, g, b, 0.7);
    } else {
      const shift = Math.round(smooth(p) * s.w);
      prev.draw(s, -shift, prevTop, text.align, r, g, b);
      cur.draw(s, s.w - shift, top, text.align, r, g, b, 1, fx, fxTime);
    }
  }

  /** Cycles wave, typewriter, pulse and alternating colours on the current message. */
  private paintAnimated(s: Surface, input: PaintInput): void {
    const since = input.t - this.entered;
    const fx = (1 + (Math.floor(since / EFFECT_SECONDS) % 4)) as Fx;
    this.paintMessage(s, input, fx, since % EFFECT_SECONDS);
  }

  private paintRotate(s: Surface, input: PaintInput): void {
    if (input.t - this.rotateAt >= Math.max(1, input.led.rotateSeconds)) { this.rotateAt = input.t; input.advance(); }
    this.paintMessage(s, input, FX.None, 0);
  }

  /** Headline, rule and body lines. A message may carry its own body after '|' or a line break;
      otherwise the next two messages in the queue are used. */
  private paintAnnounce(s: Surface, input: PaintInput): void {
    if (s.h < 40) { this.paintMessage(s, input, FX.None, 0); return; }   // a strip has room for the headline only
    const { led } = input;
    const n = led.messages.length;
    const at = Math.floor(led.messageIndex) || 0;
    const msg = currentMessage(led);
    const next1 = n > 1 ? String(led.messages[(((at + 1) % n) + n) % n] ?? '') : '';
    const next2 = n > 2 ? String(led.messages[(((at + 2) % n) + n) % n] ?? '') : '';
    const key = this.announceKey;
    if (msg !== key[0] || next1 !== key[1] || next2 !== key[2]) {
      key[0] = msg; key[1] = next1; key[2] = next2;
      const parts = msg.split(/\s*[|\n]\s*/).filter((part) => part.length > 0);
      this.announceHead = parts[0] ?? ' ';
      this.announceBody = parts.length > 1 ? parts.slice(1, 4).join('\n') : [next1, next2].filter((line) => line.length > 0).join('\n');
    }
    const { r, g, b } = this.ink;
    const bar = Math.max(1, Math.round(s.h / 24));
    const inner = s.h - bar * 2 - 2;
    const font = fontFor(led.text.font);
    this.headline.fit(this.announceHead, font, 1, led.text.spacing, s.w, Math.floor(inner * 0.5));
    // The headline may take up to half the height; whatever it leaves goes to the body.
    const headRows = Math.max(this.headline.height, Math.floor(inner * 0.3)), bodyRows = inner - headRows - 3;
    this.body.fit(this.announceBody, FONTS.matrix5x7, 0.55, 0.2, s.w, bodyRows);
    // Accent bars top and bottom with a slow highlight travelling along them.
    const sweep = ((input.t * 0.12) % 1.4) * s.w;
    s.fill(0, 0, s.w, bar, r, g, b, 0.75);
    s.fill(0, s.h - bar, s.w, bar, r, g, b, 0.75);
    s.fill(Math.round(sweep - s.w * 0.2), 0, Math.round(s.w * 0.2), bar, 255, 255, 255, 0.6);
    s.fill(Math.round(s.w - sweep), s.h - bar, Math.round(s.w * 0.2), bar, 255, 255, 255, 0.6);
    const headTop = bar + 1 + Math.floor((headRows - this.headline.height) / 2);
    this.headline.draw(s, 0, headTop, 'center', r, g, b);
    const rule = bar + 1 + headRows + 1;
    s.fill(Math.round(s.w * 0.2), rule, Math.round(s.w * 0.6), 1, r, g, b, 0.5);
    this.body.draw(s, 0, rule + 2 + Math.floor((bodyRows - this.body.height) / 2), 'center', 235, 235, 240);
  }

  /* ---------- audio modes ---------- */

  /** Moves `idle` towards 1 when there is nothing to show from the audio engine, towards 0 when there is. */
  private trackSignal(data: Uint8Array | undefined, playing: boolean, rest: number, dt: number): void {
    let live = false;
    if (data && playing) for (let i = 0; i < data.length; i += 2) if (Math.abs(data[i] - rest) > 3) { live = true; break; }
    this.idle = clamp(this.idle + (live ? -1 : 1) * dt * 1.5);
  }

  private paintSpectrum(s: Surface, input: PaintInput): void {
    const frame = input.audio?.frame, spectrum = frame?.spectrum;
    this.trackSignal(spectrum, !!frame?.playing, 0, input.dt);
    const pitch = Math.max(2, Math.floor(s.w / BANDS));
    const bars = Math.min(BANDS, Math.floor(s.w / pitch));
    const barW = pitch - (pitch > 2 ? Math.max(1, pitch >> 2) : 1);
    const x0 = Math.floor((s.w - (bars * pitch - (pitch - barW))) / 2);
    const usable = s.h - 1;
    const rise = Math.min(1, input.dt * 30), fall = Math.min(1, input.dt * 8);
    for (let i = 0; i < bars; i++) {
      const band = Math.floor((i * BANDS) / bars);
      const live = spectrum && spectrum.length ? spectrum[Math.min(band, spectrum.length - 1)] / 255 : 0;
      // With no music the bars breathe slowly so the wall still looks like a working analyser.
      const rest = (0.16 + 0.34 * (0.5 + 0.5 * Math.sin(band * 0.35 + input.t * 1.3)) * (0.6 + 0.4 * Math.sin(band * 0.11 - input.t * 0.7))) * (1 - (band / BANDS) * 0.5);
      const target = lerp(live, rest, this.idle);
      let level = this.levels[i];
      level += (target - level) * (target > level ? rise : fall);
      this.levels[i] = level;
      if (level >= this.peaks[i]) { this.peaks[i] = level; this.holds[i] = 0.5; }
      else if ((this.holds[i] -= input.dt) < 0) this.peaks[i] = Math.max(level, this.peaks[i] - input.dt * 0.45);
      this.heights[i] = Math.round(level * usable);
    }
    for (let y = 0; y < usable; y++) {
      const f = y / usable;
      const a = f < 0.5 ? LIME : CYAN, c = f < 0.5 ? CYAN : VIOLET, m = f < 0.5 ? f * 2 : f * 2 - 1;
      const r = lerp(a[0], c[0], m), g = lerp(a[1], c[1], m), b = lerp(a[2], c[2], m);
      for (let i = 0; i < bars; i++) if (this.heights[i] > y) s.fill(x0 + i * pitch, s.h - 1 - y, barW, 1, r, g, b);
    }
    for (let i = 0; i < bars; i++) {
      const x = x0 + i * pitch;
      s.fill(x, s.h - 1 - Math.round(this.peaks[i] * usable), barW, 1, 255, 255, 255, 0.9);
      s.fill(x, s.h - 1, barW, 1, LIME[0], LIME[1], LIME[2], 0.35);
    }
  }

  private paintWaveform(s: Surface, input: PaintInput): void {
    const frame = input.audio?.frame, wave = frame?.waveform;
    this.trackSignal(wave, !!frame?.playing, 128, input.dt);
    const { r, g, b } = this.ink;
    const mid = Math.floor(s.h / 2), reach = s.h / 2 - 1;
    const thick = Math.max(1, Math.round(s.h / 32));
    s.fill(0, mid, s.w, 1, r, g, b, 0.18);
    let last = mid;
    for (let x = 0; x < s.w; x++) {
      const u = s.w > 1 ? x / (s.w - 1) : 0;
      const live = wave && wave.length ? ((wave[Math.floor(u * (wave.length - 1))] - 128) / 128) * 1.8 : 0;
      const rest = 0.42 * Math.sin(u * 7 + input.t * 1.6) * Math.sin(u * 2.3 - input.t * 0.5) + 0.1 * Math.sin(u * 23 + input.t * 3.1);
      const y = Math.round(mid - clamp(lerp(live, rest, this.idle), -1, 1) * reach);
      if (x === 0) last = y;
      s.fill(x, Math.min(mid, y), 1, Math.abs(y - mid), r, g, b, 0.2);
      s.fill(x, Math.min(last, y), 1, Math.abs(y - last) + thick, r, g, b);
      last = y;
    }
  }

  /* ---------- procedural modes ---------- */

  private visual(s: Surface, fn: Visual, t: number, alpha: number): void {
    const d = s.data, w = s.w, h = s.h, aspect = w / h;
    let i = 0;
    for (let row = 0; row < h; row++) {
      const y = 1 - (2 * (row + 0.5)) / h;
      for (let col = 0; col < w; col++, i += 4) {
        fn(((2 * (col + 0.5)) / w - 1) * aspect, y, t, aspect, col, row);
        if (alpha >= 1) { d[i] = px.r * 255; d[i + 1] = px.g * 255; d[i + 2] = px.b * 255; }
        else { d[i] += (px.r * 255 - d[i]) * alpha; d[i + 1] += (px.g * 255 - d[i + 1]) * alpha; d[i + 2] += (px.b * 255 - d[i + 2]) * alpha; }
      }
    }
  }

  /** Works through the geometric visuals, cross-fading from each to the next. */
  private paintAbstract(s: Surface, input: PaintInput): void {
    const index = Math.floor(input.t / ABSTRACT_SECONDS) % ABSTRACTS.length;
    const into = (input.t % ABSTRACT_SECONDS) - (ABSTRACT_SECONDS - ABSTRACT_FADE);
    this.visual(s, ABSTRACTS[index], input.t, 1);
    if (into > 0) this.visual(s, ABSTRACTS[(index + 1) % ABSTRACTS.length], input.t, smooth(into / ABSTRACT_FADE));
  }

  /* ---------- clock and countdown ---------- */

  /** Size a row of seven-segment digits to fit maxW x maxH. The result is left in `this.seg`. */
  private fitSegments(digits: number, colons: number, maxW: number, maxH: number): void {
    const seg = this.seg;
    for (let h = Math.max(5, maxH); h >= 5; h--) {
      const th = Math.max(1, Math.round(h / 9));
      const len = Math.floor((h - 3 * th) / 2);
      if (len < 1) continue;
      const height = 2 * len + 3 * th;
      const w = Math.max(th * 2 + 1, Math.round(height * 0.55));
      const gap = Math.max(1, th);
      const total = digits * w + colons * th + (digits + colons - 1) * gap;
      seg.th = th; seg.len = len; seg.w = w; seg.h = height; seg.gap = gap; seg.total = total;
      if (total <= maxW) return;
    }
  }

  private segment(s: Surface, digit: number, x: number, y: number, a: number): void {
    const { th, len, w } = this.seg;
    const { r, g, b } = this.ink;
    const on = SEGMENTS[digit];
    // Unlit segments stay faintly visible, as they do on a real display.
    const off = a * 0.045;
    s.fill(x + th, y, w - 2 * th, th, r, g, b, on & 1 ? a : off);
    s.fill(x + w - th, y + th, th, len, r, g, b, on & 2 ? a : off);
    s.fill(x + w - th, y + 2 * th + len, th, len, r, g, b, on & 4 ? a : off);
    s.fill(x + th, y + 2 * th + 2 * len, w - 2 * th, th, r, g, b, on & 8 ? a : off);
    s.fill(x, y + 2 * th + len, th, len, r, g, b, on & 16 ? a : off);
    s.fill(x, y + th, th, len, r, g, b, on & 32 ? a : off);
    s.fill(x + th, y + th + len, w - 2 * th, th, r, g, b, on & 64 ? a : off);
  }

  /** Two digits followed, unless they are the last pair, by a colon. Returns the x after what was drawn. */
  private pair(s: Surface, value: number, x: number, y: number, a: number, colon: boolean): number {
    const { th, w, h, gap } = this.seg;
    this.segment(s, Math.floor(value / 10) % 10, x, y, a);
    this.segment(s, value % 10, x + w + gap, y, a);
    x += 2 * (w + gap);
    if (!colon) return x;
    const { r, g, b } = this.ink;
    s.fill(x, y + Math.round(h * 0.3) - (th >> 1), th, th, r, g, b, a);
    s.fill(x, y + Math.round(h * 0.7) - (th >> 1), th, th, r, g, b, a);
    return x + th + gap;
  }

  /** A small caption in the plain 5x7 face, centred at `top`. Returns its height. */
  private caption(s: Surface, text: string, top: number, rows: number, a: number): number {
    this.label.fit(text, FONTS.matrix5x7, 1, 0.3, s.w, rows);
    this.label.draw(s, 0, top, 'center', this.ink.r, this.ink.g, this.ink.b, a);
    return this.label.height;
  }

  private paintClock(s: Surface): void {
    const date = this.date;
    date.setTime(Date.now());
    const captionRows = s.h >= 28 ? Math.max(7, Math.round(s.h * 0.16)) : 0;
    this.fitSegments(6, 2, s.w - 4, captionRows ? Math.floor(s.h * 0.58) : s.h - 2);
    const { h, total } = this.seg;
    const top = Math.floor((s.h - h - (captionRows ? captionRows + Math.max(2, h >> 3) : 0)) / 2);
    let x = Math.floor((s.w - total) / 2);
    x = this.pair(s, date.getHours(), x, top, 1, true);
    x = this.pair(s, date.getMinutes(), x, top, 1, true);
    this.pair(s, date.getSeconds(), x, top, 1, false);
    if (!captionRows) return;
    const key = date.getFullYear() * 10000 + date.getMonth() * 100 + date.getDate();
    if (key !== this.dateKey) {
      this.dateKey = key;
      this.dateText = `${DAYS[date.getDay()]} ${date.getDate()} ${MONTHS[date.getMonth()]} ${date.getFullYear()}`;
    }
    this.caption(s, this.dateText, top + h + Math.max(2, h >> 3), captionRows, 0.75);
  }

  private paintCountdown(s: Surface, input: PaintInput): void {
    const started = input.countdownLeft >= 0;
    const length = Math.max(0, Math.floor(input.led.countdownSeconds) || 0);
    const left = started ? Math.ceil(input.countdownLeft) : length;
    const done = started && left <= 0;
    const hours = length >= 3600;
    const captionRows = s.h >= 28 ? Math.max(7, Math.round(s.h * 0.16)) : 0;
    const bar = Math.max(1, Math.round(s.h / 32));
    this.fitSegments(hours ? 6 : 4, hours ? 2 : 1, s.w - 4, captionRows ? Math.floor(s.h * 0.55) : s.h - 3 - bar);
    const { h, total } = this.seg;
    const space = Math.max(2, h >> 3);
    const top = Math.floor((s.h - h - bar - space - (captionRows ? captionRows + space : 0)) / 2) + (captionRows ? captionRows + space : 0);
    // Finished: the zeros breathe slowly. No flashing.
    const a = done ? 0.6 + 0.4 * (0.5 + 0.5 * Math.sin(input.t * 1.3)) : 1;
    let x = Math.floor((s.w - total) / 2);
    if (hours) x = this.pair(s, Math.floor(left / 3600), x, top, a, true);
    x = this.pair(s, Math.floor(left / 60) % 60, x, top, a, true);
    this.pair(s, left % 60, x, top, a, false);
    if (captionRows) this.caption(s, done ? "TIME'S UP" : started ? 'COUNTDOWN' : 'READY', top - space - captionRows, captionRows, done ? a : 0.75);
    const { r, g, b } = this.ink;
    const barX = Math.floor((s.w - total) / 2), barY = top + h + space;
    s.fill(barX, barY, total, bar, r, g, b, 0.15);
    const remaining = done ? 1 : started && length > 0 ? clamp(input.countdownLeft / length) : 1;
    s.fill(barX, barY, Math.round(total * remaining), bar, r, g, b, done ? a * 0.8 : 0.9);
  }

  /* ---------- logo ---------- */

  /** VIBE, with the I drawn as a channel fader that rides up and down, over BY WILLIAM LODGE. */
  private paintLogo(s: Surface, input: PaintInput): void {
    const heavy = FONTS.matrix8x8;
    const since = input.reduced ? 100 : input.t - this.entered;
    const portrait = s.w < s.h;
    const strip = s.w > s.h * 5;
    // Wordmark cells in font pixels: V, fader, B, E are 7, 5, 7, 7 wide with one pixel between, 7 tall.
    const unit = Math.max(1, portrait ? Math.min(Math.floor((s.w * 0.6) / 7), Math.floor((s.h * 0.62) / 31))
      : Math.min(Math.floor((s.w * (strip ? 0.5 : 0.86)) / 29), Math.floor((s.h * (strip ? 0.9 : 0.5)) / 7)));
    const markW = (portrait ? 7 : 29) * unit, markH = (portrait ? 31 : 7) * unit;
    const tagRows = strip ? s.h : Math.max(7, Math.round(unit * 2.6)) * (portrait ? 4 : 1);
    const tagCols = strip ? Math.floor(s.w * 0.4) : s.w;
    this.label.fit('BY WILLIAM LODGE', FONTS.matrix5x7, 1, 0.3, tagCols, tagRows);
    const tagGap = Math.max(2, unit);
    let x0: number, y0: number, tagX: number, tagY: number;
    if (strip) {
      x0 = Math.floor((s.w - markW - tagGap * 3 - this.label.width) / 2);
      y0 = Math.floor((s.h - markH) / 2);
      // The block centres itself inside tagCols; shift it so its left edge follows the wordmark.
      tagX = x0 + markW + tagGap * 3 - Math.floor((tagCols - this.label.width) / 2);
      tagY = Math.floor((s.h - this.label.height) / 2);
    } else {
      x0 = Math.floor((s.w - markW) / 2);
      y0 = Math.floor((s.h - markH - tagGap - this.label.height) / 2);
      tagX = 0;
      tagY = y0 + markH + tagGap;
    }
    // Once in a while a highlight runs across the letters.
    const shine = since % 6;
    const bandW = Math.max(2, unit * 2);
    const bandX = shine < 1.2 ? x0 - bandW + (shine / 1.2) * (markW + bandW * 2) : -1e6;
    const letters = 'V-BE';
    for (let i = 0; i < 4; i++) {
      const cx = portrait ? x0 : x0 + (i === 0 ? 0 : i === 1 ? 8 : i === 2 ? 14 : 22) * unit;
      const cy = portrait ? y0 + i * 8 * unit : y0;
      // Each letter rises into place in turn when the logo first appears.
      const reveal = smooth(clamp((since - i * 0.18) / 0.5));
      const cellW = i === 1 && !portrait ? 5 * unit : 7 * unit, cellH = 7 * unit;
      s.clip(cx, cy + Math.round(cellH * (1 - reveal)), cx + cellW, cy + cellH);
      if (i === 1) this.fader(s, cx + (portrait ? unit : 0), cy, unit, since);
      else {
        const glyph = glyphIndex(letters.charCodeAt(i));
        drawGlyph(s, heavy, glyph, cx, cy, unit, 205, 205, 216, 1);
        s.clip(Math.max(cx, bandX), cy + Math.round(cellH * (1 - reveal)), Math.min(cx + cellW, bandX + bandW), cy + cellH);
        drawGlyph(s, heavy, glyph, cx, cy, unit, 255, 255, 255, 1);
      }
    }
    s.unclip();
    this.label.draw(s, tagX, tagY, 'center', LIME[0], LIME[1], LIME[2], clamp((since - 1.1) / 0.8) * 0.9);
  }

  /** A fader in a 5 x 7 cell of `unit` LEDs: slot, lit level below the cap, and the cap itself. */
  private fader(s: Surface, x: number, y: number, unit: number, since: number): void {
    const w = 5 * unit, h = 7 * unit;
    const slot = Math.max(1, Math.round(unit * 0.6));
    const slotX = x + Math.floor((w - slot) / 2);
    const capH = 2 * unit;
    const capY = y + Math.round((h - capH) * (0.5 - 0.3 * Math.sin(since * 0.9)));
    const stop = Math.max(1, unit >> 1);
    s.fill(slotX, y, slot, h, 70, 70, 78);
    // End stops: they also give the fader the serifs of a capital I.
    s.fill(x + unit, y, 3 * unit, stop, 205, 205, 216);
    s.fill(x + unit, y + h - stop, 3 * unit, stop, 205, 205, 216);
    s.fill(slotX, capY, slot, y + h - capY, LIME[0], LIME[1], LIME[2], 0.55);
    if (unit >= 3) for (let row = 1; row < 6; row++) {      // scale marks either side of the slot
      s.fill(x, y + row * unit + (unit >> 1), unit, 1, 110, 110, 120);
      s.fill(x + w - unit, y + row * unit + (unit >> 1), unit, 1, 110, 110, 120);
    }
    s.fill(x, capY, w, capH, LIME[0], LIME[1], LIME[2]);
    if (unit >= 2) s.fill(x, capY + (capH >> 1), w, 1, 50, 64, 12);
  }

  /* ---------- track ---------- */

  private paintTrack(s: Surface, input: PaintInput): void {
    const decks = input.audio?.decks;
    this.decks[0].read(decks?.[0].info);
    this.decks[1].read(decks?.[1].info);
    const unit = Math.max(1, Math.floor(s.h / 62));
    const margin = s.w > 48 ? 3 : 1;
    const width = s.w - margin * 2;
    // Pick the richest layout the wall allows. A narrow screen stacks BPM and times on separate lines.
    const narrow = width < 130 * unit;
    const nameScale = s.h >= 62 && !narrow ? 2 * unit : unit;
    const infoLines = s.h < 39 ? 0 : narrow ? 2 : 1;
    const barH = s.h >= 39 ? unit : 0;
    const gap = s.h >= 62 ? 2 * unit : 1;
    const both = s.h >= 19;
    const faderH = s.h >= 62 ? 4 * unit : both ? 3 : 1;
    const deckH = 7 * nameScale + infoLines * (gap + 7 * unit) + (barH ? gap + barH : 0);
    const between = narrow && s.h >= 62 ? gap * 3 : gap;
    const total = (both ? deckH * 2 + between : deckH) + between + faderH;
    let y = Math.max(0, Math.floor((s.h - total) / 2));
    if (both) {
      this.deck(s, 0, margin, y, width, nameScale, infoLines ? unit : 0, infoLines === 2, barH, gap, input.t);
      y += deckH + between;
      this.deck(s, 1, margin, y, width, nameScale, infoLines ? unit : 0, infoLines === 2, barH, gap, input.t);
    } else {
      // A very short strip shows one deck at a time.
      this.deck(s, Math.floor(input.t / 5) % 2, margin, y, width, nameScale, 0, false, 0, gap, input.t);
    }
    y += deckH + between;
    // Crossfader: a track with a marker, deck colours at either end.
    const { r, g, b } = this.ink;
    const mid = y + (faderH >> 1);
    s.fill(margin, mid, s.w - margin * 2, 1, r, g, b, 0.3);
    const knobW = Math.max(3, faderH * 2);
    const knobX = margin + Math.round((s.w - margin * 2 - knobW) * clamp(input.crossfader));
    s.fill(margin, y, Math.max(1, faderH >> 1), faderH, CYAN[0], CYAN[1], CYAN[2]);
    s.fill(s.w - margin - Math.max(1, faderH >> 1), y, Math.max(1, faderH >> 1), faderH, VIOLET[0], VIOLET[1], VIOLET[2]);
    s.fill(knobX, y, knobW, faderH, 240, 240, 245);
  }

  /** One deck: badge, name (scrolling if too long), then BPM and time, then a progress bar.
      `infoScale` 0 puts the time on the name line instead of a second line; `stacked` gives the times a line of their own. */
  private deck(s: Surface, index: number, x: number, y: number, w: number, nameScale: number, infoScale: number, stacked: boolean, barH: number, gap: number, t: number): void {
    const deck = this.decks[index], color = DECK_COLORS[index];
    const font: Font = FONTS.matrix5x7;
    const { r, g, b } = this.ink;
    const dim = deck.loaded ? 1 : 0.45;
    const badge = 7 * nameScale + 2;
    s.fill(x, y, badge, badge - 2, color[0], color[1], color[2], deck.loaded ? 1 : 0.5);
    drawGlyph(s, font, glyphIndex(65 + index), x + 1 + nameScale, y, nameScale, 0, 0, 0, 1);
    let nameX = x + badge + 2 * nameScale, nameW = w - badge - 2 * nameScale;
    const small = Math.max(1, infoScale);
    if (!infoScale) {
      const timeW = runWidth(deck.time.length, font, 1, 1);
      if (nameW > timeW + 24) {
        drawRun(s, deck.time, 0, deck.time.length, x + w - timeW, y, font, 1, 1, r, g, b, dim);
        nameW -= timeW + 4;
      }
    }
    const nameGap = letterGap(nameScale, 0.3);
    const full = runWidth(deck.name.length, font, nameScale, nameGap);
    s.clip(nameX, y - 1, nameX + nameW, y + 7 * nameScale + 1);
    if (full <= nameW) drawRun(s, deck.name, 0, deck.name.length, nameX, y, font, nameScale, nameGap, 240, 240, 245, dim);
    else {
      // Too long: loop it sideways with a gap before it comes round again.
      const loop = full + 8 * nameScale;
      nameX -= Math.floor((t * 6 * nameScale) % loop);
      drawRun(s, deck.name, 0, deck.name.length, nameX, y, font, nameScale, nameGap, 240, 240, 245, dim);
      drawRun(s, deck.name, 0, deck.name.length, nameX + loop, y, font, nameScale, nameGap, 240, 240, 245, dim);
    }
    s.unclip();
    y += 7 * nameScale;
    if (infoScale) {
      y += gap;
      const infoGap = letterGap(small, 0.3);
      drawRun(s, deck.bpm, 0, deck.bpm.length, x, y, font, small, infoGap, r, g, b, dim);
      const right = stacked ? deck.remaining : deck.time;
      if (stacked) {
        y += 7 * small + gap;
        drawRun(s, deck.elapsed, 0, deck.elapsed.length, x, y, font, small, infoGap, r, g, b, dim);
      }
      drawRun(s, right, 0, right.length, x + w - runWidth(right.length, font, small, infoGap), y, font, small, infoGap, r, g, b, dim);
      y += 7 * small;
    }
    if (barH) {
      y += gap;
      s.fill(x, y, w, barH, color[0], color[1], color[2], 0.2);
      s.fill(x, y, Math.round(w * deck.progress), barH, color[0], color[1], color[2], deck.playing ? 1 : 0.6);
    }
  }

  /* ---------- placeholder ---------- */

  /** Dim colour bars with a caption, shown in image and video modes until the visitor loads a file. */
  private paintNoSignal(s: Surface, caption: string): void {
    const bars = 7;
    for (let i = 0; i < bars; i++) {
      const x = Math.floor((i * s.w) / bars), w = Math.floor(((i + 1) * s.w) / bars) - x;
      // White, yellow, cyan, green, magenta, red, blue: counting down in binary with green as the top bit.
      const code = 7 - i;
      s.fill(x, 0, w, s.h, code & 2 ? 200 : 0, code & 4 ? 200 : 0, code & 1 ? 200 : 0, 0.32);
    }
    this.label.fit(caption, FONTS.matrix5x7, 0.3, 0.3, s.w, s.h);
    const pad = Math.max(2, this.label.scale * 2);
    const boxW = Math.min(s.w, this.label.width + pad * 2), boxH = Math.min(s.h, this.label.height + pad * 2);
    s.fill(Math.floor((s.w - boxW) / 2), Math.floor((s.h - boxH) / 2), boxW, boxH, 0, 0, 0);
    this.label.draw(s, 0, Math.floor((s.h - this.label.height) / 2), 'center', 235, 235, 240);
  }
}
