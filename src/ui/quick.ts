/* Quick Play: the fifteen-second desk. One press per idea: a vibe, music, a colour, fog.
   `data-drawer` groups the bays into the touch drawers the shell shows one at a time. */
import './quick.css';
import { DEMO_STYLES, type AppContext, type Panel } from '../core/contracts';
import { CAMERA_VIEWS, type LedMode } from '../core/state';
import { bay, choice, encoder, fader, h, key, lcd, meter, slider, toggle, well } from './kit';
import { CAMERA_LABELS, fog, music, musicPlaying, setCamera, startMusic, stopMusic } from './shell/actions';

/* One press sets the whole rig: `main` goes to the spots, beams and PARs, `mate` to the
   washes and uplights so the room has depth rather than one flat colour. */
const PALETTE: { name: string; main: string; mate: string }[] = [
  { name: 'Lime', main: '#d8ff65', mate: '#78e7ff' },
  { name: 'Cyan', main: '#78e7ff', mate: '#a88cff' },
  { name: 'Blue', main: '#4d7cff', mate: '#78e7ff' },
  { name: 'Violet', main: '#a88cff', mate: '#ff7ac8' },
  { name: 'Pink', main: '#ff7ac8', mate: '#a88cff' },
  { name: 'Red', main: '#ff4b43', mate: '#ffb23e' },
  { name: 'Amber', main: '#ffb23e', mate: '#ff4b43' },
  { name: 'Warm', main: '#fff4e0', mate: '#ffd9a0' },
];

const LED_CHOICES: { value: LedMode; label: string; title: string }[] = [
  { value: 'scroll', label: 'Text', title: 'Scroll your message across the wall' },
  { value: 'spectrum', label: 'Spectrum', title: 'Bars that follow the music' },
  { value: 'waveform', label: 'Wave', title: 'The sound wave of the music' },
  { value: 'abstract', label: 'Abstract', title: 'Moving colour patterns' },
  { value: 'shader', label: 'Visuals', title: 'Generated visuals' },
  { value: 'clock', label: 'Clock', title: 'The time of day' },
  { value: 'logo', label: 'Logo', title: 'The VIBE logo' },
];
/** Modes that show `led.messages`. Sending a message from any other mode switches to Text. */
const TEXT_MODES: LedMode[] = ['scroll', 'static', 'animated', 'announce', 'rotate'];
const MAX_MESSAGE = 200;
const KEPT_MESSAGES = 20;

const pct = (v: number) => `${Math.round(v * 100)}%`;

export function buildQuick(ctx: AppContext): Panel {
  const { store } = ctx;
  const tag = (el: HTMLElement, drawer: string) => { el.dataset.drawer = drawer; return el; };

  /* ---------- choose a vibe ---------- */
  const presetKeys = h('div', { class: 'keys presets', role: 'group', 'aria-label': 'Choose a vibe' });
  let presetSignature: string | null = null;
  // Presets come from show control, which may fill its list after this panel is built.
  const syncPresets = () => {
    const list = ctx.show?.presets ?? [];
    const signature = list.map((p) => `${p.id}:${p.name}`).join('|');
    if (signature === presetSignature) return;
    presetSignature = signature;
    presetKeys.replaceChildren(...list.map((p) => key({
      label: p.name, title: p.blurb || `Set the whole room to ${p.name}`,
      onPress: () => ctx.show?.applyPreset?.(p.id), active: () => ctx.show?.activePreset === p.id,
    })));
    if (!list.length) presetKeys.append(h('p', { class: 'note', text: 'No vibes are loaded yet.' }));
  };

  const status = lcd(() => {
    const s = store.state;
    const preset = ctx.show?.presets?.find((p) => p.id === ctx.show.activePreset)?.name ?? 'Custom';
    const bpm = ctx.audio?.frame?.bpm ?? 0;
    const cue = !ctx.show || ctx.show.current < 0 ? 'NONE' : `${ctx.show.cues[ctx.show.current]?.number ?? ctx.show.current + 1} ${ctx.show.status.toUpperCase()}`;
    const output = s.master.blackout ? 'BLACKOUT' : s.master.fxOff ? 'FX OFF' : 'OUTPUT LIVE';
    return `VIBE ${preset.toUpperCase()}\nBPM  ${bpm > 0 ? bpm.toFixed(1) : '--'}   HAZE ${pct(s.atmos.haze)}\nCUE  ${cue}   ${output}`;
  }, 'quick-lcd');
  const vibe = tag(bay('Choose a vibe', 'ONE PRESS', presetKeys, status), 'VIBE');

  /* ---------- music ---------- */
  const styles = h('div', { class: 'choice', role: 'group', 'aria-label': 'Demo music style' });
  for (const style of DEMO_STYLES) {
    styles.append(key({
      label: style, color: 'var(--data)', title: `Demo track: ${style}`,
      // Changing style while music plays swaps the track; otherwise it only makes the choice.
      onPress: () => { music.style = style; if (musicPlaying(ctx)) void startMusic(ctx, style); },
      active: () => music.style === style,
    }));
  }
  const musicNote = h('p', { class: 'note', role: 'status' });
  const musicBay = tag(bay('Music', 'DEMO TRACKS',
    styles,
    h('div', { class: 'music-row' },
      h('div', { class: 'keys music-keys' },
        key({ label: 'Start music', class: 'wide start', title: 'Start the chosen demo track (M)', onPress: () => void startMusic(ctx), active: () => musicPlaying(ctx) }),
        key({ label: 'Stop', class: 'wide', color: 'var(--stop)', title: 'Stop the music (M)', onPress: () => stopMusic(ctx) }),
      ),
      well('meters', meter(() => ctx.audio?.meters?.left ?? 0, 10), meter(() => ctx.audio?.meters?.right ?? 0, 10)),
    ),
    slider(store, 'mixer.master', { label: 'Volume', color: 'var(--go)', title: 'Master volume' }),
    musicNote,
  ), 'VIBE');

  /* ---------- colour and master ---------- */
  const applyColour = (main: string, mate: string) => {
    for (const id of ['spots', 'beams', 'pars'] as const) store.set(`groups.${id}.color`, main);
    for (const id of ['washes', 'uplights'] as const) store.set(`groups.${id}.color`, mate);
    // Pinspot 1 stays white so the ball keeps its sparkle; the other three pick up the look.
    [main, mate, main].forEach((c, i) => store.set(`pinspots.${i + 1}.color`, c));
  };
  const swatches = h('div', { class: 'keys swatches', role: 'group', 'aria-label': 'Main colour' });
  for (const p of PALETTE) {
    swatches.append(key({
      label: p.name, class: 'sw', color: p.main, title: `Turn the room ${p.name.toLowerCase()}`,
      onPress: () => applyColour(p.main, p.mate),
      active: () => store.state.groups.spots.color.toLowerCase() === p.main && store.state.groups.washes.color.toLowerCase() === p.mate,
    }));
  }
  const colour = tag(bay('Colour', 'ALL GROUPS',
    h('div', { class: 'with-fader' },
      swatches,
      well('faders', fader(store, 'master.intensity', { label: 'Master', title: 'Master intensity: the brightness of every light', reset: 0.85 })),
    ),
  ), 'LIGHTS');

  /* ---------- atmosphere ---------- */
  const atmosphere = tag(bay('Atmosphere', 'HAZE · FOG',
    h('div', { class: 'with-fader' },
      h('div', { class: 'keys fx-keys' },
        key({ label: 'Fog · hold', class: 'fogkey', color: 'var(--fx)', title: 'Hold to make smoke. Let go to stop (G)', momentary: (down) => fog(ctx, down) }),
        key({ label: 'CO2', color: 'var(--data)', title: 'Fire a burst from the CO2 jets', onPress: () => ctx.atmos?.co2?.() }),
        key({ label: 'Confetti', color: 'var(--cue)', title: 'Fire the confetti cannons', onPress: () => ctx.atmos?.confettiBurst?.() }),
      ),
      well('faders', fader(store, 'atmos.haze', { label: 'Haze', color: 'var(--fx)', title: 'Haze in the air. More haze makes the beams show', reset: 0.35 })),
    ),
  ), 'FX');

  /* ---------- mirror ball ---------- */
  const ball = tag(bay('Mirror ball', 'ENC 1-3',
    h('div', { class: 'encs' },
      encoder(store, 'ball.speed', { label: 'Speed', title: 'How fast the ball turns', format: (v) => `${(v * 12).toFixed(1)} RPM`, reset: 0.25 }),
      encoder(store, 'ball.size', { label: 'Size', title: 'Diameter of the ball', format: (v) => `${(0.5 + v * 1.1).toFixed(1)} M`, reset: 0.45 }),
      encoder(store, 'ball.sparkle', { label: 'Sparkle', color: 'var(--go)', title: 'How much the reflections glint', reset: 0.6 }),
    ),
    h('div', { class: 'keys two' },
      toggle(store, 'ball.paused', { label: 'Pause', color: 'var(--cue)', title: 'Stop the ball turning' }),
      key({ label: 'Reverse', color: 'var(--data)', title: 'Turn the ball the other way', onPress: () => store.set('ball.direction', store.state.ball.direction === 1 ? -1 : 1), active: () => store.state.ball.direction === -1 }),
    ),
  ), 'BALL');

  /* ---------- LED wall ---------- */
  const input = h('input', { class: 'txt', type: 'text', maxlength: MAX_MESSAGE, placeholder: 'TYPE A MESSAGE', 'aria-label': 'Message for the LED wall', title: 'Type a message for the LED wall, then press Show', autocomplete: 'off', enterkeyhint: 'send' });
  const sendMessage = () => {
    const text = input.value.trim().slice(0, MAX_MESSAGE);
    if (!text) return;
    // Newest first; a repeat moves to the front instead of being listed twice.
    store.set('led.messages', [text, ...store.state.led.messages.filter((m) => m !== text)].slice(0, KEPT_MESSAGES));
    store.set('led.messageIndex', 0);
    if (!TEXT_MODES.includes(store.state.led.mode)) store.set('led.mode', 'scroll');
    input.value = '';
  };
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') sendMessage(); });
  const nextMessage = () => {
    if (ctx.led?.nextMessage) { ctx.led.nextMessage(); return; }
    const { messages, messageIndex } = store.state.led;
    if (messages.length) store.set('led.messageIndex', (messageIndex + 1) % messages.length);
  };
  const led = tag(bay('LED wall', 'MESSAGE',
    choice(store, 'led.mode', LED_CHOICES, { label: 'LED wall mode', color: 'var(--cue)' }),
    h('div', { class: 'msg-row' },
      input,
      key({ label: 'Show', color: 'var(--cue)', title: 'Put your message on the wall', onPress: sendMessage }),
      key({ label: 'Next', title: 'Next message: show the next one in the list', onPress: nextMessage }),
    ),
  ), 'LED');

  /* ---------- camera and director ---------- */
  const views = h('div', { class: 'choice', role: 'group', 'aria-label': 'Camera view' });
  for (const view of CAMERA_VIEWS) {
    views.append(key({ label: CAMERA_LABELS[view], color: 'var(--data)', title: `Camera: ${CAMERA_LABELS[view].toLowerCase()} (C steps through the views)`, onPress: () => setCamera(ctx, view), active: () => store.state.camera.view === view }));
  }
  const camera = tag(bay('Camera', 'C = NEXT', views), 'MORE');
  const director = tag(bay('Director', 'AUTO SHOW',
    h('div', { class: 'keys two' }, toggle(store, 'director.on', { label: 'Auto', class: 'wide', title: 'Let the director run the lights to the music' })),
    choice(store, 'director.level', [
      { value: 'relaxed', label: 'Relaxed', title: 'Slow, gentle changes' },
      { value: 'balanced', label: 'Balanced', title: 'A steady show' },
      { value: 'energetic', label: 'Energetic', title: 'Frequent changes and more movement' },
      { value: 'festival', label: 'Festival', title: 'As busy as it gets' },
    ], { label: 'Director level', color: 'var(--go)' }),
  ), 'MORE');

  // Document order is the touch drawer order (VIBE, LIGHTS, BALL, FX, LED, MORE); quick.css
  // moves the ball to the second row on wide screens so the first row holds the big gestures.
  const el = h('div', { class: 'quick' }, vibe, musicBay, colour, ball, atmosphere, led, camera, director);
  syncPresets();

  return {
    el,
    update() {
      syncPresets();
      const note = music.error || (music.busy ? 'Loading the track.' : '');
      if (musicNote.textContent !== note) musicNote.textContent = note;
    },
  };
}
