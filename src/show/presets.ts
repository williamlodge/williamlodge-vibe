/* The eleven built-in looks. Each one is a complete scene (every group, the pinspots, the
   ball, the air, the LED wall, the reactive mapping and a camera) designed for its
   occasion, so choosing one changes the whole room rather than a colour or two.
   None carries the mixer: a lighting look must not move the DJ's faders. */
import { defaultState, type GroupId, type GroupState, type PinspotState, type SceneData, type ShowState } from '../core/state';
import type { PresetInfo } from '../core/contracts';

export interface Preset extends PresetInfo { scene: SceneData }

/** The Blackout preset is the master blackout switch, not a look: see createShow.applyPreset. */
export const BLACKOUT_ID = 'blackout';
export const HOUSE_ID = 'williams-house';

/** Index of the procedural LED visual that draws the neon grid landscape. */
const SHADER_LANDSCAPE = 0;

const house = defaultState();

/** A fixture group that is dark and parked, with the given changes. */
const g = (over: Partial<GroupState> = {}): GroupState => ({
  intensity: 0, color: '#ffffff', white: 0, cct: 0.5, pan: 0.5, tilt: 0.5, zoom: 0.35, focus: 0.3, iris: 1,
  gobo: 0, goboRot: 0.5, prism: false, pattern: 'static', patternSpeed: 0.3, patternSize: 0.5, fade: 0.6, ...over,
});
const pin = (color: string, intensity: number): PinspotState => ({ on: intensity > 0, intensity, color });
const ball = (over: Partial<ShowState['ball']>): ShowState['ball'] => ({ ...house.ball, ...over });
const air = (over: Partial<ShowState['atmos']>): ShowState['atmos'] => ({
  haze: 0, smoke: 0, lowFog: 0, dust: 0.2, confetti: 0, bubbles: 0,
  dissipation: 0.5, drift: 0.15, airflow: 0.3, turbulence: 0.4, particleSize: 0.5, burst: 0.3, ...over,
});
const led = (over: Partial<Omit<ShowState['led'], 'text'>>, text: Partial<ShowState['led']['text']> = {}): ShowState['led'] => ({
  ...house.led, messageIndex: 0, ...over, text: { ...house.led.text, ...text },
});
const react = (over: Partial<Omit<ShowState['react'], 'map'>>, map: Partial<ShowState['react']['map']> = {}): ShowState['react'] => ({
  ...house.react, ...over, map: { ...house.react.map, ...map },
});
const master = (intensity: number): ShowState['master'] => ({ intensity, blackout: false, fxOff: false });

const look = (parts: Omit<Required<SceneData>, 'mixer' | 'fixtures'>): SceneData => ({ ...parts, fixtures: {} });

export const PRESETS: Preset[] = [
  {
    id: HOUSE_ID, name: "William's House",
    blurb: 'The signature look: lime, cyan and violet around a turning mirror ball.',
    scene: look({
      master: house.master, ball: house.ball, pinspots: house.pinspots, groups: house.groups,
      atmos: house.atmos, led: house.led, react: house.react, camera: house.camera,
    }),
  },
  {
    id: 'studio-disco', name: 'Studio Disco',
    blurb: 'A classic disco floor: warm white pinspots on a big mirror ball with red, amber and magenta all round.',
    scene: look({
      master: master(0.9),
      ball: ball({ speed: 0.4, size: 0.75, height: 0.42, facet: 0.3, reflectivity: 1, density: 0.95, softness: 0.12, sparkle: 0.9 }),
      pinspots: [pin('#fff1d6', 1), pin('#ffe6bd', 1), pin('#fff1d6', 1), pin('#ffe6bd', 1)],
      groups: {
        spots: g({ intensity: 0.75, color: '#ff2a1f', gobo: 2, goboRot: 0.6, pattern: 'circle', patternSpeed: 0.3, patternSize: 0.6 }),
        washes: g({ intensity: 0.7, color: '#ff9a1f', zoom: 0.8, focus: 0.8, pattern: 'wave', patternSpeed: 0.2 }),
        beams: g({ intensity: 0.5, color: '#ff2fb0', zoom: 0.05, focus: 0, pattern: 'fan', patternSpeed: 0.25 }),
        pars: g({ intensity: 0.55, color: '#ff2a1f', zoom: 0.6, focus: 0.7, pattern: 'chase', patternSpeed: 0.35 }),
        uplights: g({ intensity: 0.6, color: '#ff2fb0', zoom: 0.5, focus: 0.8 }),
        blinders: g({ color: '#ffd9a0', zoom: 0.9, focus: 1 }),
        follow: g({ color: '#fff4e0', zoom: 0.15, focus: 0.2 }),
        arch: g({ intensity: 0.4, color: '#5a1030', zoom: 1, focus: 1 }),
      },
      atmos: air({ haze: 0.45, dust: 0.5 }),
      led: led(
        { mode: 'scroll', brightness: 0.85, glow: 0.6, messages: ['STUDIO DISCO', 'SATURDAY NIGHT', 'GET DOWN TONIGHT', 'LAST DANCE AT TWO'] },
        { color: '#ff9a1f', font: 'bold', speed: 0.5 }),
      react: react({ sensitivity: 0.7 }),
      camera: { view: 'audience', theta: 0.5, phi: 0.3, distance: 0.5 },
    }),
  },
  {
    id: 'cocktail-hour', name: 'Cocktail Hour',
    blurb: 'Warm amber and slow, gentle movement for drinks and conversation.',
    scene: look({
      master: master(0.6),
      ball: ball({ speed: 0.08, density: 0.4, softness: 0.6, sparkle: 0.3, color: '#ffd9a0' }),
      pinspots: [pin('#ffc27a', 0.45), pin('#ffc27a', 0), pin('#ffb45a', 0.45), pin('#ffb45a', 0)],
      groups: {
        spots: g({ intensity: 0.3, color: '#ffb45a', zoom: 0.55, focus: 0.75, gobo: 3, goboRot: 0.52, fade: 2.5 }),
        washes: g({ intensity: 0.45, color: '#ff9d3c', zoom: 0.9, focus: 0.9, pattern: 'wave', patternSpeed: 0.05, patternSize: 0.25, fade: 2.5 }),
        beams: g({ color: '#ffb45a', zoom: 0.05, focus: 0 }),
        pars: g({ intensity: 0.35, color: '#ffc27a', white: 0.3, cct: 0.1, zoom: 0.7, focus: 0.8, fade: 2.5 }),
        uplights: g({ intensity: 0.55, color: '#ff8a2a', zoom: 0.5, focus: 0.9, fade: 2.5 }),
        blinders: g({ color: '#ffd9a0', zoom: 0.9, focus: 1 }),
        follow: g({ color: '#fff4e0', zoom: 0.15, focus: 0.2 }),
        arch: g({ intensity: 0.45, color: '#6b3a12', zoom: 1, focus: 1, fade: 2.5 }),
      },
      atmos: air({ haze: 0.12, dust: 0.25, airflow: 0.15, turbulence: 0.2 }),
      led: led(
        { mode: 'static', layout: 'center', brightness: 0.45, glow: 0.35, messages: ['COCKTAIL HOUR', 'THE BAR IS OPEN', 'DINNER IS SERVED AT EIGHT'] },
        { color: '#ffc27a', font: 'thin', transition: 'fade', speed: 0.2 }),
      react: react({ sensitivity: 0.25, smoothing: 0.85, release: 0.8 }, { beat: 'none', mid: 'none' }),
      camera: { view: 'left', theta: 0.35, phi: 0.3, distance: 0.6 },
    }),
  },
  {
    id: 'warehouse', name: 'Warehouse',
    blurb: 'Hard cold-white beams cutting through heavy haze, with almost no colour.',
    scene: look({
      master: master(0.95),
      ball: ball({ speed: 0, paused: true, density: 0.3, softness: 0.05, sparkle: 0.2 }),
      pinspots: [pin('#eaf4ff', 0), pin('#eaf4ff', 0), pin('#eaf4ff', 0), pin('#eaf4ff', 0)],
      groups: {
        spots: g({ intensity: 0.85, color: '#f2f8ff', white: 0.6, cct: 1, zoom: 0.08, focus: 0, pattern: 'sweep', patternSpeed: 0.55, patternSize: 0.8, fade: 0.1 }),
        washes: g({ intensity: 0.15, color: '#10182a', zoom: 0.8, focus: 0.6, fade: 0.1 }),
        beams: g({ intensity: 0.95, color: '#eaf4ff', white: 0.5, cct: 1, zoom: 0, focus: 0, pattern: 'chase', patternSpeed: 0.6, patternSize: 0.8, fade: 0.1 }),
        pars: g({ color: '#eaf4ff', zoom: 0.6, focus: 0.2 }),
        uplights: g({ intensity: 0.25, color: '#ff1e1e', zoom: 0.3, focus: 0.1, fade: 0.1 }),
        blinders: g({ color: '#eaf4ff', zoom: 0.9, focus: 1 }),
        follow: g({ color: '#eaf4ff', zoom: 0.15, focus: 0 }),
        arch: g({ intensity: 0.1, color: '#0a0f18', zoom: 1, focus: 1 }),
      },
      atmos: air({ haze: 0.9, smoke: 0.35, dust: 0.6, dissipation: 0.25, turbulence: 0.6 }),
      led: led(
        { mode: 'waveform', layout: 'sides', brightness: 0.5, pitch: 0.8, glow: 0.3, messages: ['WAREHOUSE', 'NO PHOTOS ON THE DANCE FLOOR', 'DOORS CLOSE AT SIX'] },
        { color: '#e8f0ff', font: 'matrix8x8', transition: 'cut', speed: 0.7 }),
      react: react({ sensitivity: 0.85, smoothing: 0.3, attack: 0.05, release: 0.3 }, { bass: 'beams', mid: 'movers', high: 'none', beat: 'floor' }),
      camera: { view: 'audience', theta: 0.5, phi: 0.25, distance: 0.45 },
    }),
  },
  {
    id: 'after-hours', name: 'After Hours',
    blurb: 'Deep blue and purple with slow, drifting movement for the small hours.',
    scene: look({
      master: master(0.55),
      ball: ball({ speed: 0.12, softness: 0.5, sparkle: 0.45, color: '#8f7dff' }),
      pinspots: [pin('#3d4dff', 0.6), pin('#7a3cff', 0.6), pin('#3d4dff', 0.6), pin('#7a3cff', 0.6)],
      groups: {
        spots: g({ intensity: 0.45, color: '#2b3cff', zoom: 0.4, focus: 0.5, gobo: 4, goboRot: 0.55, pattern: 'figure8', patternSpeed: 0.08, patternSize: 0.6, fade: 2 }),
        washes: g({ intensity: 0.5, color: '#6a1fd0', zoom: 0.85, focus: 0.9, pattern: 'wave', patternSpeed: 0.06, fade: 2 }),
        beams: g({ intensity: 0.25, color: '#3a1a9a', zoom: 0.05, focus: 0, pattern: 'fan', patternSpeed: 0.05, fade: 2 }),
        pars: g({ intensity: 0.3, color: '#1a2bb8', zoom: 0.6, focus: 0.7, fade: 2 }),
        uplights: g({ intensity: 0.45, color: '#5a1fb0', zoom: 0.5, focus: 0.8, fade: 2 }),
        blinders: g({ color: '#ffd9a0', zoom: 0.9, focus: 1 }),
        follow: g({ color: '#fff4e0', zoom: 0.15, focus: 0.2 }),
        arch: g({ intensity: 0.3, color: '#0c1040', zoom: 1, focus: 1, fade: 2 }),
      },
      atmos: air({ haze: 0.55, lowFog: 0.2, dust: 0.3, airflow: 0.15, turbulence: 0.25 }),
      led: led(
        { mode: 'abstract', brightness: 0.4, glow: 0.7, messages: ['AFTER HOURS', 'ONE MORE SONG', 'THE NIGHT IS STILL YOUNG'] },
        { color: '#8f7dff', font: 'thin', speed: 0.2 }),
      react: react({ sensitivity: 0.4, smoothing: 0.85, attack: 0.4, release: 0.8, beatDivision: 4 }),
      camera: { view: 'orbit', theta: 0.6, phi: 0.3, distance: 0.6 },
    }),
  },
  {
    id: 'synthwave', name: 'Synthwave',
    blurb: 'Magenta and cyan neon with a retro grid landscape on the LED wall.',
    scene: look({
      master: master(0.85),
      ball: ball({ speed: 0.3, sparkle: 0.7, color: '#ff4fd8' }),
      pinspots: [pin('#ff2bd6', 0.85), pin('#19e6ff', 0.85), pin('#ff2bd6', 0.85), pin('#19e6ff', 0.85)],
      groups: {
        spots: g({ intensity: 0.75, color: '#ff2bd6', gobo: 1, pattern: 'mirror', patternSpeed: 0.3, patternSize: 0.6 }),
        washes: g({ intensity: 0.65, color: '#19e6ff', zoom: 0.8, focus: 0.8, pattern: 'wave', patternSpeed: 0.2 }),
        beams: g({ intensity: 0.6, color: '#ff2bd6', zoom: 0.05, focus: 0, prism: true, pattern: 'fan', patternSpeed: 0.35, patternSize: 0.7 }),
        pars: g({ intensity: 0.5, color: '#19e6ff', zoom: 0.6, focus: 0.7, pattern: 'chase', patternSpeed: 0.3 }),
        uplights: g({ intensity: 0.6, color: '#ff2bd6', zoom: 0.5, focus: 0.8 }),
        blinders: g({ color: '#ffd9a0', zoom: 0.9, focus: 1 }),
        follow: g({ color: '#fff4e0', zoom: 0.15, focus: 0.2 }),
        arch: g({ intensity: 0.45, color: '#1a0a3a', zoom: 1, focus: 1 }),
      },
      atmos: air({ haze: 0.5, dust: 0.35 }),
      led: led(
        { mode: 'shader', shader: SHADER_LANDSCAPE, brightness: 0.9, glow: 0.8, messages: ['SYNTHWAVE', 'NEON NIGHTS', '1985 FOREVER', 'INSERT COIN'] },
        { color: '#ff4fd8', font: 'matrix8x8', transition: 'wipe' }),
      react: react({ sensitivity: 0.65, beatDivision: 2 }, { high: 'led', level: 'sparkle' }),
      camera: { view: 'cinematic', theta: 0.5, phi: 0.3, distance: 0.55 },
    }),
  },
  {
    id: 'corporate', name: 'Corporate General Session',
    blurb: 'Clean blue stage washes and bright, even front light on the presenter, with the ball at rest.',
    scene: look({
      master: master(0.8),
      ball: ball({ speed: 0, paused: true, density: 0.2, sparkle: 0 }),
      pinspots: [pin('#fffaf0', 0), pin('#fffaf0', 0), pin('#fffaf0', 0), pin('#fffaf0', 0)],
      groups: {
        spots: g({ intensity: 0.45, color: '#2f6bff', tilt: 0.55, zoom: 0.5, focus: 0.5, gobo: 5, fade: 1.5 }),
        washes: g({ intensity: 0.7, color: '#1f5fe0', zoom: 0.85, focus: 0.9, pattern: 'wave', patternSpeed: 0.04, patternSize: 0.15, fade: 1.5 }),
        beams: g({ color: '#2f6bff', zoom: 0.05, focus: 0 }),
        pars: g({ intensity: 0.75, color: '#fff3e2', white: 0.8, cct: 0.45, zoom: 0.7, focus: 0.8, fade: 1.5 }),
        uplights: g({ intensity: 0.55, color: '#1b4fd0', zoom: 0.5, focus: 0.8, fade: 1.5 }),
        blinders: g({ color: '#ffd9a0', zoom: 0.9, focus: 1 }),
        follow: g({ intensity: 0.7, color: '#fff6ea', white: 0.4, cct: 0.5, zoom: 0.2, focus: 0.3, fade: 1.5 }),
        arch: g({ intensity: 0.5, color: '#16345f', zoom: 1, focus: 1, fade: 1.5 }),
      },
      atmos: air({ haze: 0.08, dust: 0.1, airflow: 0.2, turbulence: 0.2 }),
      led: led(
        {
          mode: 'announce', layout: 'center', brightness: 0.75, pitch: 0.2, seams: false, glow: 0.3,
          messages: ['WELCOME TO THE GENERAL SESSION', 'OPENING KEYNOTE BEGINS AT 9:00', 'PLEASE SILENCE YOUR PHONES', 'COFFEE IS SERVED IN THE FOYER'],
        },
        { color: '#ffffff', bg: '#0b1f44', font: 'bold', transition: 'fade', speed: 0.3 }),
      react: react({ enabled: false, sensitivity: 0.2 }, { bass: 'none', mid: 'none', high: 'none', level: 'none', beat: 'none' }),
      camera: { view: 'foh', theta: 0.5, phi: 0.35, distance: 0.55 },
    }),
  },
  {
    id: 'wedding', name: 'Wedding Reception',
    blurb: 'Warm whites and soft blush washes, with low fog across the floor for the first dance.',
    scene: look({
      master: master(0.7),
      ball: ball({ speed: 0.15, softness: 0.55, sparkle: 0.5, color: '#ffe6da' }),
      pinspots: [pin('#fff1e0', 0.7), pin('#ffe3d0', 0.7), pin('#fff1e0', 0.7), pin('#ffe3d0', 0.7)],
      groups: {
        spots: g({ intensity: 0.4, color: '#ffe3c4', white: 0.5, cct: 0.2, zoom: 0.5, focus: 0.7, gobo: 3, goboRot: 0.53, pattern: 'circle', patternSpeed: 0.06, patternSize: 0.3, fade: 2 }),
        washes: g({ intensity: 0.55, color: '#ffb7c5', zoom: 0.9, focus: 0.9, pattern: 'wave', patternSpeed: 0.05, patternSize: 0.3, fade: 2 }),
        beams: g({ color: '#ffe3c4', zoom: 0.05, focus: 0 }),
        pars: g({ intensity: 0.5, color: '#fff0dc', white: 0.6, cct: 0.15, zoom: 0.7, focus: 0.8, fade: 2 }),
        uplights: g({ intensity: 0.6, color: '#ff9fb4', zoom: 0.5, focus: 0.9, fade: 2 }),
        blinders: g({ color: '#ffd9a0', zoom: 0.9, focus: 1 }),
        follow: g({ intensity: 0.5, color: '#fff4e4', white: 0.3, cct: 0.2, zoom: 0.25, focus: 0.5, fade: 2 }),
        arch: g({ intensity: 0.4, color: '#5a2a36', zoom: 1, focus: 1, fade: 2 }),
      },
      atmos: air({ haze: 0.18, lowFog: 0.5, dust: 0.3, airflow: 0.15, turbulence: 0.2 }),
      led: led(
        {
          mode: 'rotate', layout: 'center', brightness: 0.55, glow: 0.45, rotateSeconds: 8,
          messages: ['CONGRATULATIONS', 'JUST MARRIED', 'THE FIRST DANCE', 'PLEASE SIGN THE GUEST BOOK', 'CAKE CUTTING AT NINE'],
        },
        { color: '#ffe6da', font: 'thin', transition: 'fade', speed: 0.25 }),
      react: react({ sensitivity: 0.3, smoothing: 0.8, release: 0.7 }, { beat: 'none' }),
      camera: { view: 'right', theta: 0.65, phi: 0.3, distance: 0.6 },
    }),
  },
  {
    id: 'rock-concert', name: 'Rock Concert',
    blurb: 'Big white beams and saturated red with plenty of movement, and a low steady glow from the blinders.',
    scene: look({
      master: master(1),
      ball: ball({ speed: 0, paused: true, density: 0.3, sparkle: 0.3 }),
      pinspots: [pin('#ffffff', 0), pin('#ffffff', 0), pin('#ffffff', 0), pin('#ffffff', 0)],
      groups: {
        spots: g({ intensity: 0.9, color: '#ffffff', white: 0.5, cct: 0.8, zoom: 0.1, focus: 0.05, pattern: 'sweep', patternSpeed: 0.6, patternSize: 0.85 }),
        washes: g({ intensity: 0.9, color: '#ff1010', zoom: 0.75, focus: 0.7, pattern: 'chase', patternSpeed: 0.5, patternSize: 0.7 }),
        beams: g({ intensity: 0.9, color: '#ffffff', zoom: 0, focus: 0, pattern: 'fan', patternSpeed: 0.65, patternSize: 0.9 }),
        pars: g({ intensity: 0.8, color: '#ff1010', zoom: 0.6, focus: 0.6, pattern: 'chase', patternSpeed: 0.55 }),
        uplights: g({ intensity: 0.7, color: '#ff1010', zoom: 0.4, focus: 0.6 }),
        // A slow fixture fade keeps the blinders a steady glow: they can never snap on and off.
        blinders: g({ intensity: 0.18, color: '#ffd9a0', zoom: 0.9, focus: 1, fade: 1.5 }),
        follow: g({ intensity: 0.8, color: '#ffffff', zoom: 0.15, focus: 0.1 }),
        arch: g({ intensity: 0.3, color: '#3a0606', zoom: 1, focus: 1 }),
      },
      atmos: air({ haze: 0.75, smoke: 0.3, dust: 0.4, turbulence: 0.55 }),
      led: led(
        { mode: 'spectrum', brightness: 0.85, glow: 0.6, messages: ['ROCK CONCERT', 'MAKE SOME NOISE', 'ONE MORE SONG', 'THANK YOU AND GOOD NIGHT'] },
        { color: '#ff2a1f', font: 'bold', transition: 'cut', speed: 0.6 }),
      react: react({ sensitivity: 0.8, smoothing: 0.4, attack: 0.1 }, { mid: 'beams', high: 'none', beat: 'movers' }),
      camera: { view: 'audience', theta: 0.5, phi: 0.2, distance: 0.4 },
    }),
  },
  {
    id: 'theatre', name: 'Theatre',
    blurb: 'A few tight warm specials and front light on a dark stage, with nothing moving.',
    scene: look({
      master: master(0.75),
      ball: ball({ speed: 0, paused: true, density: 0.1, sparkle: 0 }),
      pinspots: [pin('#ffe2b8', 0), pin('#ffe2b8', 0), pin('#ffe2b8', 0), pin('#ffe2b8', 0)],
      groups: {
        spots: g({ intensity: 0.65, color: '#ffe2b8', white: 0.3, cct: 0.1, tilt: 0.58, zoom: 0.2, focus: 0.35, iris: 0.7, fade: 4 }),
        washes: g({ color: '#ffd7a3', zoom: 0.8, focus: 0.8, fade: 4 }),
        beams: g({ color: '#ffe2b8', zoom: 0.05, focus: 0, fade: 4 }),
        pars: g({ intensity: 0.55, color: '#ffd7a3', white: 0.7, cct: 0.1, zoom: 0.65, focus: 0.85, fade: 4 }),
        uplights: g({ color: '#ffd7a3', zoom: 0.5, focus: 0.8, fade: 4 }),
        blinders: g({ color: '#ffd9a0', zoom: 0.9, focus: 1, fade: 4 }),
        follow: g({ intensity: 0.6, color: '#fff1dc', zoom: 0.12, focus: 0.25, fade: 3 }),
        arch: g({ color: '#1a1410', zoom: 1, focus: 1, fade: 4 }),
      },
      atmos: air({ haze: 0.1, dust: 0.15, airflow: 0.1, turbulence: 0.1 }),
      led: led(
        { mode: 'static', layout: 'center', brightness: 0, glow: 0, messages: ['ACT ONE', 'INTERMISSION', 'ACT TWO', 'PLEASE TAKE YOUR SEATS'] },
        { color: '#ffd7a3', font: 'thin', transition: 'fade', speed: 0.15 }),
      react: react({ enabled: false, sensitivity: 0.1 }, { bass: 'none', mid: 'none', high: 'none', level: 'none', beat: 'none' }),
      camera: { view: 'foh', theta: 0.5, phi: 0.4, distance: 0.7 },
    }),
  },
  {
    id: BLACKOUT_ID, name: 'Blackout',
    blurb: 'Every light and the LED wall go dark while the desk stays lit, ready to restore.',
    // Choosing this preset presses the master blackout over whatever look is live, so
    // restore can bring that look back. This scene is what the room looks like meanwhile,
    // for anything that wants the preset as data.
    scene: look({
      master: { intensity: 0, blackout: true, fxOff: false },
      ball: ball({ speed: 0, paused: true, sparkle: 0 }),
      pinspots: house.pinspots.map((p) => pin(p.color, 0)),
      groups: Object.fromEntries(
        (Object.keys(house.groups) as GroupId[]).map((id) => [id, { ...house.groups[id], intensity: 0, pattern: 'static' }]),
      ) as Record<GroupId, GroupState>,
      atmos: air({ dust: 0 }),
      led: led({ mode: 'static', brightness: 0, glow: 0, messages: [] }),
      react: react({ enabled: false }),
      camera: house.camera,
    }),
  },
];
