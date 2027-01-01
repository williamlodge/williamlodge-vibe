/* LED: the media server. Output, text styling, the message queue, timing and local media. */
import type { AppContext } from '../../core/contracts';
import { LED_LAYOUTS, LED_MODES } from '../../core/state';
import { formatTime } from '../../core/util';
import { bay, choice, colorPick, h, key, select, slider, toggle, well, type RangeOpts } from '../kit';
import { fileKey, options, statusLine, type Page, type View } from './common';

const MAX_MESSAGES = 50;
const MAX_LENGTH = 200;
// Order matches the LED engine's list of procedural visuals.
const SHADERS = ['Synthwave', 'Aurora', 'Warp', 'Fire', 'Kaleidoscope', 'Metaballs', 'Interference'];
const TEXT_SWATCHES = ['#ffb23e', '#d8ff65', '#78e7ff', '#a88cff', '#ff4b43', '#ffffff'];
const BG_SWATCHES = ['#000000', '#0b1a33', '#1a0b33', '#33150b', '#0b3318'];

export function ledPage(ctx: AppContext, view: View): Page {
  const store = view.store;
  const sl = (path: string, label: string, extra: Partial<RangeOpts> = {}) => slider(store, `led.${path}`, { label, ...extra });

  /* ---- message queue ---- */
  const queue = h('ol', { class: 'pr-queue' });
  const count = h('span', { class: 'n' });
  const addKey = key({ label: 'Add message', onPress: add });
  let inputs: HTMLInputElement[] = [];
  let liveKeys: HTMLButtonElement[] = [];

  const messages = (): string[] => {
    const list = view.state.led.messages;
    return Array.isArray(list) ? list.map((m) => String(m ?? '').slice(0, MAX_LENGTH)).slice(0, MAX_MESSAGES) : [];
  };
  /** Write the queue back, keeping `live` as the message on the wall. */
  function write(next: string[], live: number): void {
    ctx.store.set('led.messages', next);
    ctx.store.set('led.messageIndex', Math.min(Math.max(live, 0), Math.max(next.length - 1, 0)));
  }

  function add(): void {
    const list = messages();
    if (list.length >= MAX_MESSAGES) return;
    write([...list, ''], view.state.led.messageIndex);
    inputs[inputs.length - 1]?.focus();
  }

  function remove(i: number): void {
    const list = messages();
    if (list.length <= 1) return; // the wall always has something to show
    const live = view.state.led.messageIndex;
    list.splice(i, 1);
    write(list, i < live ? live - 1 : live);
    inputs[Math.min(i, inputs.length - 1)]?.focus();
  }

  function move(i: number, by: number): void {
    const list = messages();
    const to = i + by;
    if (to < 0 || to >= list.length) return;
    const live = view.state.led.messageIndex;
    [list[i], list[to]] = [list[to], list[i]];
    write(list, live === i ? to : live === to ? i : live);
    (queue.children[to]?.querySelector(by < 0 ? '.pr-up' : '.pr-down') as HTMLElement | null)?.focus();
  }

  function edit(i: number, text: string): void {
    const list = messages();
    list[i] = text.slice(0, MAX_LENGTH);
    ctx.store.set('led.messages', list);
  }

  /* The rows are rebuilt only when their number changes. Otherwise the text is synced in
     place, so typing never loses the caret. Message text only ever goes in through `.value`. */
  function syncQueue(): void {
    const list = messages();
    const live = view.state.led.messageIndex;
    if (list.length !== inputs.length) {
      inputs = [];
      liveKeys = [];
      queue.replaceChildren(...list.map((_, i) => {
        const input = h('input', { class: 'txt', type: 'text', maxlength: MAX_LENGTH, autocomplete: 'off', spellcheck: 'false', 'aria-label': `Message ${i + 1}`, oninput: () => edit(i, input.value) });
        const liveKey = h('button', { class: 'pr-live', type: 'button', title: 'Put this message on the wall', 'aria-label': `Message ${i + 1} live`, onclick: () => ctx.store.set('led.messageIndex', i) },
          h('span', { text: String(i + 1).padStart(2, '0') }));
        inputs.push(input);
        liveKeys.push(liveKey);
        return h('li', {}, liveKey, input,
          h('button', { class: 'pr-mini pr-up', type: 'button', 'aria-label': `Move message ${i + 1} up`, title: 'Move up', text: '▲', onclick: () => move(i, -1) }),
          h('button', { class: 'pr-mini pr-down', type: 'button', 'aria-label': `Move message ${i + 1} down`, title: 'Move down', text: '▼', onclick: () => move(i, 1) }),
          h('button', { class: 'pr-mini pr-del', type: 'button', 'aria-label': `Delete message ${i + 1}`, title: 'Delete', text: '✕', onclick: () => remove(i) }));
      }));
    }
    list.forEach((text, i) => {
      if (inputs[i].value !== text) inputs[i].value = text;
      liveKeys[i].setAttribute('aria-pressed', String(i === live));
    });
    count.textContent = `${list.length}/${MAX_MESSAGES}`;
    addKey.disabled = list.length >= MAX_MESSAGES;
  }

  const queueBay = bay('Messages', '', well('pr-scroll', queue),
    h('div', { class: 'pr-pair' }, addKey, h('span', { class: 'pr-note', text: `Up to ${MAX_LENGTH} characters each. The lit number is live.` })));
  queueBay.querySelector('header .n')!.replaceWith(count);

  /* ---- media ---- */
  const mediaStatus = statusLine();
  const mediaName = h('span', { class: 'val pr-media' });
  let lastMedia = '';
  async function load(kind: 'image' | 'video', file: File): Promise<void> {
    const led = ctx.led;
    if (!led) { mediaStatus.say('The LED wall is not available.', true); return; }
    mediaStatus.say(`Loading ${kind}.`);
    try {
      await (kind === 'image' ? led.setImage(file) : led.setVideo(file));
      ctx.store.set('led.mode', kind);   // show what was just loaded
      mediaStatus.say('');
    } catch (error) {
      mediaStatus.say(error instanceof Error && error.message ? error.message : `That ${kind} could not be loaded.`, true);
    }
  }

  /* ---- standalone board ---- */
  let closeBoard: (() => void) | null = null;
  function openBoard(): void {
    /* The shell owns the real fullscreen board. It claims the event by calling
       preventDefault() or setting detail.handled; if nobody does, show a simple one here. */
    const detail = { handled: false };
    const unclaimed = window.dispatchEvent(new CustomEvent('vibe:ledboard', { detail, cancelable: true }));
    if (!unclaimed || detail.handled || closeBoard) return;

    const returnTo = document.activeElement as HTMLElement | null;
    const surface = h('div', { class: 'pr-boardsurface' });
    const close = key({ label: 'Close', title: 'Close the LED board (Esc)', onPress: () => closeBoard?.() });
    const overlay = h('div', { class: 'pr-board', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'LED board' }, surface, close);
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); closeBoard?.(); } };
    document.body.append(overlay);
    let unmount: (() => void) | undefined;
    try { unmount = ctx.led?.mountBoard?.(surface); } catch (error) { console.error(error); }
    if (!unmount) surface.append(h('p', { class: 'pr-note', text: 'The LED board is not available right now.' }));
    window.addEventListener('keydown', onKey, true);
    closeBoard = () => {
      closeBoard = null;
      window.removeEventListener('keydown', onKey, true);
      unmount?.();
      overlay.remove();
      if (returnTo?.isConnected) returnTo.focus();
    };
    close.focus();
  }

  const el = h('div', {},
    bay('Output', 'WALL',
      h('div', { class: 'pr-col' },
        h('div', { class: 'pr-pair' },
          select(store, 'led.mode', options(LED_MODES), 'Mode'),
          select(store, 'led.shader', SHADERS.map((label, value) => ({ value, label: `${value + 1} ${label.toUpperCase()}` })), 'Shader')),
        h('div', { class: 'field' }, h('span', { class: 'lbl', text: 'Layout' }), choice(store, 'led.layout', options(LED_LAYOUTS), { label: 'Layout', color: 'var(--data)', class: 'pr-even' })),
        sl('brightness', 'Bright'), sl('pitch', 'Pixel pitch', { title: 'Fine pixels to coarse pixels' }), sl('glow', 'Glow'),
        sl('aspect', 'Aspect', { title: 'Shape of the centre screen and the LED board, 1:1 to 32:9' }),
        h('div', { class: 'pr-pair' },
          toggle(store, 'led.seams', { label: 'Seams', title: 'Show the joins between LED panels' }),
          key({ label: 'Open LED board', color: 'var(--data)', title: 'Show the wall on its own, full screen', onPress: openBoard })))),
    bay('Text', 'STYLE',
      h('div', { class: 'pr-col' },
        colorPick(store, 'led.text.color', 'Text colour', TEXT_SWATCHES),
        colorPick(store, 'led.text.bg', 'Background', BG_SWATCHES),
        h('div', { class: 'pr-pair' },
          select(store, 'led.text.font', [{ value: 'matrix5x7', label: 'MATRIX 5X7' }, { value: 'matrix8x8', label: 'MATRIX 8X8' }, { value: 'bold', label: 'BOLD' }, { value: 'thin', label: 'THIN' }], 'Font'),
          select(store, 'led.text.direction', options(['left', 'right', 'up', 'down']), 'Direction')),
        h('div', { class: 'pr-pair' },
          select(store, 'led.text.transition', options(['cut', 'fade', 'wipe', 'slide']), 'Transition'),
          h('div', { class: 'field' }, h('span', { class: 'lbl', text: 'Align' }), choice(store, 'led.text.align', options(['left', 'center', 'right']), { label: 'Align', class: 'pr-even' }))),
        sl('text.size', 'Size'), sl('text.spacing', 'Spacing'), sl('text.speed', 'Speed'))),
    queueBay,
    bay('Timing and media', 'LOCAL FILES',
      h('div', { class: 'pr-col' },
        sl('countdownSeconds', 'Countdown', { min: 10, max: 3600, step: 10, format: formatTime, title: 'Length of the countdown' }),
        sl('rotateSeconds', 'Rotate', { min: 2, max: 30, step: 1, format: (v: number) => `${Math.round(v)}s`, title: 'Time per message in ROTATE mode' }),
        h('div', { class: 'pr-pair' },
          key({ label: 'Start countdown', color: 'var(--cue)', onPress: () => ctx.led?.startCountdown?.() }),
          key({ label: 'Next message', onPress: () => ctx.led?.nextMessage?.() })),
        h('div', { class: 'pr-pair pr-three' },
          fileKey({ label: 'Load image', accept: 'image/*', onFile: (file) => void load('image', file) }),
          fileKey({ label: 'Load video', accept: 'video/*', onFile: (file) => void load('video', file) }),
          key({ label: 'Clear media', onPress: () => { ctx.led?.clearMedia?.(); mediaStatus.say(''); } })),
        h('div', { class: 'pr-pair' }, h('span', { class: 'lbl', text: 'Media' }), mediaName),
        mediaStatus.el,
        h('p', { class: 'pr-note', text: 'Your files stay in this browser. Nothing is uploaded.' }))));

  const off = view.subscribe((_, changed) => { if (changed === '*' || changed === 'led.messages' || changed === 'led.messageIndex') syncQueue(); });
  syncQueue();

  return {
    el,
    update() {
      const media = ctx.led?.media;
      const name = media && media.kind !== 'none' ? media.name : '';
      if (name === lastMedia && mediaName.textContent) return;
      lastMedia = name;
      mediaName.textContent = media && media.kind !== 'none' ? `${media.kind.toUpperCase()}: ${name}` : 'NONE LOADED';
    },
    dispose() { off(); closeBoard?.(); },
  };
}
