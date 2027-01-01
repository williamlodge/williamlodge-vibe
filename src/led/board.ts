/* The standalone LED board: the same pixel source drawn in 2D as a panel of round emitters.
   The picture is scaled up without smoothing, then multiplied by a tiled dot mask, so a frame
   costs three canvas blits however many LEDs there are. */

const SUBSTRATE = '#050506';

export class Board {
  private canvas = document.createElement('canvas');
  private g: CanvasRenderingContext2D;
  private dotTile = document.createElement('canvas');
  private dots: CanvasPattern | null = null;
  private dotCell = 0;
  private observer: ResizeObserver;
  private cssW = 0; private cssH = 0;
  private stale = true;
  // What the last drawn frame was made from.
  private version = -1; private level = -1; private glow = -1; private seams = false; private ratio = 0;

  constructor(host: HTMLElement) {
    const g = this.canvas.getContext('2d');
    if (!g) throw new Error('This browser cannot draw the LED board.');
    this.g = g;
    this.canvas.style.cssText = `display:block;width:100%;height:100%;background:${SUBSTRATE}`;
    this.canvas.setAttribute('role', 'img');
    this.canvas.setAttribute('aria-label', 'LED board');
    host.append(this.canvas);
    this.cssW = host.clientWidth; this.cssH = host.clientHeight;
    this.observer = new ResizeObserver((entries) => {
      const box = entries[entries.length - 1].contentRect;
      this.cssW = box.width; this.cssH = box.height;
      this.stale = true;
    });
    this.observer.observe(host);
  }

  /** Redraw if the picture, the look or the board's size changed. `version` counts changes to `source`. */
  draw(source: HTMLCanvasElement, version: number, level: number, glow: number, seams: boolean, perCabinet: number): void {
    const ratio = window.devicePixelRatio || 1;
    if (!this.stale && version === this.version && level === this.level && glow === this.glow && seams === this.seams && ratio === this.ratio) return;
    this.version = version; this.level = level; this.glow = glow; this.seams = seams; this.ratio = ratio;
    this.stale = false;
    const { canvas, g } = this;
    const W = Math.max(1, Math.round(this.cssW * ratio)), H = Math.max(1, Math.round(this.cssH * ratio));
    if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
    const cols = source.width, rows = source.height;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalCompositeOperation = 'source-over';
    g.globalAlpha = 1;
    g.fillStyle = SUBSTRATE;
    g.fillRect(0, 0, W, H);
    if (!cols || !rows || level <= 0) return;

    // Whole device pixels per LED keep every dot identical. Below one pixel per LED just fit the picture.
    const cell = Math.floor(Math.min(W / cols, H / rows));
    const bw = cell >= 1 ? cols * cell : Math.round(cols * Math.min(W / cols, H / rows));
    const bh = cell >= 1 ? rows * cell : Math.round(rows * Math.min(W / cols, H / rows));
    g.translate(Math.floor((W - bw) / 2), Math.floor((H - bh) / 2));
    g.fillStyle = '#000';
    g.fillRect(0, 0, bw, bh);
    g.globalAlpha = Math.min(1, level);
    g.imageSmoothingEnabled = cell < 1;
    g.drawImage(source, 0, 0, bw, bh);
    if (cell < 3) return;                                   // too small to resolve dots: show the plain picture

    g.globalAlpha = 1;
    g.globalCompositeOperation = 'multiply';
    g.fillStyle = this.dotPattern(cell);
    g.fillRect(0, 0, bw, bh);
    if (glow > 0) {
      // Light bleeding between the emitters: the smoothed picture added faintly on top.
      g.globalCompositeOperation = 'lighter';
      g.globalAlpha = Math.min(1, level) * Math.min(1, glow) * 0.3;
      g.imageSmoothingEnabled = true;
      g.drawImage(source, 0, 0, bw, bh);
    }
    // The panel face between the emitters is dark grey, not black, which is what lets the joins show.
    g.globalCompositeOperation = 'lighter';
    g.globalAlpha = 1;
    g.fillStyle = '#0c0c0e';
    g.fillRect(0, 0, bw, bh);
    g.globalCompositeOperation = 'source-over';
    if (seams && perCabinet > 0) {
      g.globalAlpha = 0.75;
      g.fillStyle = '#000';
      const line = Math.max(1, Math.round(cell * 0.14));
      for (let x = perCabinet; x < cols; x += perCabinet) g.fillRect(x * cell - (line >> 1), 0, line, bh);
      for (let y = perCabinet; y < rows; y += perCabinet) g.fillRect(0, y * cell - (line >> 1), bw, line);
    }
    g.globalAlpha = 1;
  }

  /** One LED as a white disc on black, tiled. Rebuilt only when the LED size changes. */
  private dotPattern(cell: number): CanvasPattern {
    if (this.dots && cell === this.dotCell) return this.dots;
    const tile = this.dotTile;
    tile.width = cell; tile.height = cell;
    const t = tile.getContext('2d')!;
    t.fillStyle = '#000';
    t.fillRect(0, 0, cell, cell);
    const shade = t.createRadialGradient(cell / 2, cell / 2, cell * 0.3, cell / 2, cell / 2, cell * 0.46);
    shade.addColorStop(0, '#fff');
    shade.addColorStop(1, '#000');
    t.fillStyle = shade;
    t.fillRect(0, 0, cell, cell);
    this.dotCell = cell;
    this.dots = this.g.createPattern(tile, 'repeat')!;
    return this.dots;
  }

  dispose(): void {
    this.observer.disconnect();
    this.canvas.remove();
    this.dots = null;
  }
}
