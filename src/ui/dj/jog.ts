/* Jog wheel: a platter that turns with the track and can be dragged or nudged.
   Dragging an angle moves the track by the time that angle represents. */
import { formatTime } from '../../core/util';
import { h } from '../kit';
import { fitCanvas, INK, GO } from './controls';

/** One full turn of the platter is this many seconds of track. */
const SECONDS_PER_TURN = 1.8;
const TURN = Math.PI * 2;

export interface JogWheel {
  el: HTMLElement;
  /** `slow` turns once per track instead of once every 1.8 s, for visitors who asked for less motion. */
  draw(position: number, duration: number, playing: boolean, sizeGen: number, slow: boolean): void;
}

export function jogWheel(deckName: string, jog: (seconds: number) => void): JogWheel {
  const canvas = h('canvas', { 'aria-hidden': 'true' });
  const el = h('div', {
    class: 'dj-jog', role: 'slider', tabindex: 0, 'aria-label': `Deck ${deckName} jog wheel`, 'aria-valuemin': 0,
    title: 'Drag to scratch or nudge. Arrow keys nudge; hold Shift for bigger steps.',
  }, canvas);
  // The platter face is drawn once, then copied at the current angle.
  const face = document.createElement('canvas');
  const g = canvas.getContext('2d'), fg = face.getContext('2d');
  let gen = -1, angle = NaN, lit = false, second = -1;

  function paintFace(): void {
    if (!fg) return;
    const size = face.width, r = size / 2, unit = size / 150;
    fg.clearRect(0, 0, size, size);
    fg.translate(r, r);
    fg.fillStyle = '#1b1c20';
    fg.beginPath(); fg.arc(0, 0, r - unit, 0, TURN); fg.fill();
    // Knurled grip round the rim.
    fg.strokeStyle = '#34363c';
    fg.lineWidth = Math.max(1, unit * 1.4);
    for (let i = 0; i < 72; i++) {
      const a = (i / 72) * TURN, c = Math.cos(a), s = Math.sin(a);
      fg.beginPath(); fg.moveTo(c * (r - unit * 2), s * (r - unit * 2)); fg.lineTo(c * (r - unit * 9), s * (r - unit * 9)); fg.stroke();
    }
    // Record grooves.
    fg.lineWidth = Math.max(1, unit * 0.8);
    for (let ring = r - unit * 16; ring > unit * 24; ring -= unit * 5) {
      fg.strokeStyle = 'rgba(255,255,255,.045)';
      fg.beginPath(); fg.arc(0, 0, ring, 0, TURN); fg.stroke();
    }
    fg.fillStyle = '#121316';
    fg.beginPath(); fg.arc(0, 0, unit * 22, 0, TURN); fg.fill();
    // Position marker, at twelve o'clock when the track is at zero.
    fg.fillStyle = INK;
    fg.fillRect(-unit * 1.5, -(r - unit * 12), unit * 3, r - unit * 38);
    fg.setTransform(1, 0, 0, 1, 0, 0);
  }

  function paint(): void {
    if (!g) return;
    const size = canvas.width, r = size / 2;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, size, size);
    g.translate(r, r);
    g.rotate(angle);
    g.drawImage(face, -r, -r);
    g.setTransform(1, 0, 0, 1, 0, 0);
    // Hub lamp: lit while the deck is playing.
    g.fillStyle = lit ? GO : '#2b2d32';
    g.beginPath(); g.arc(r, r, size / 30, 0, TURN); g.fill();
  }

  let cx = 0, cy = 0, last = 0;
  el.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    el.setPointerCapture(e.pointerId);
    el.focus();
    const box = el.getBoundingClientRect();
    cx = box.left + box.width / 2;
    cy = box.top + box.height / 2;
    last = Math.atan2(e.clientY - cy, e.clientX - cx);
    el.classList.add('held');
  });
  el.addEventListener('pointermove', (e) => {
    if (!el.hasPointerCapture(e.pointerId)) return;
    const now = Math.atan2(e.clientY - cy, e.clientX - cx);
    let turned = now - last;
    // Crossing the nine o'clock line jumps by a whole turn; take the short way round.
    if (turned > Math.PI) turned -= TURN; else if (turned < -Math.PI) turned += TURN;
    last = now;
    if (turned !== 0) jog((turned / TURN) * SECONDS_PER_TURN);
  });
  for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) el.addEventListener(name, () => el.classList.remove('held'));
  el.addEventListener('keydown', (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const d = ({ ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 } as Record<string, number>)[e.key];
    if (d === undefined) return;
    e.preventDefault();
    jog(d * (e.shiftKey ? 0.5 : 0.05));
  });

  return {
    el,
    draw(position, duration, playing, sizeGen, slow) {
      let stale = false;
      if (gen !== sizeGen) {
        gen = sizeGen;
        if (fitCanvas(canvas)) { face.width = face.height = canvas.width; paintFace(); stale = true; }
      }
      if (canvas.width === 0) return;
      const turn = slow ? (duration > 0 ? position / duration : 0) : position / SECONDS_PER_TURN;
      const a = (turn % 1) * TURN;
      if (stale || a !== angle || playing !== lit) { angle = a; lit = playing; paint(); }
      const s = Math.floor(position);
      if (s !== second) {
        second = s;
        el.setAttribute('aria-valuemax', String(Math.round(duration)));
        el.setAttribute('aria-valuenow', String(s));
        el.setAttribute('aria-valuetext', formatTime(s));
      }
    },
  };
}
