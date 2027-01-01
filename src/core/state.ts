/* The whole show as plain data. The UI writes it, the engines read it every frame,
   and show control snapshots and cross-fades it. Everything here must be JSON:
   numbers, strings, booleans, arrays and plain objects only.
   Unless a comment says otherwise, numbers are normalised 0..1 and colours are '#rrggbb'. */

export type GroupId = 'spots' | 'washes' | 'beams' | 'pars' | 'uplights' | 'blinders' | 'follow' | 'arch';
export const GROUP_IDS: GroupId[] = ['spots', 'washes', 'beams', 'pars', 'uplights', 'blinders', 'follow', 'arch'];
export const GROUP_LABELS: Record<GroupId, string> = {
  spots: 'Moving spots', washes: 'Moving washes', beams: 'Beams', pars: 'LED PARs',
  uplights: 'Floor uplights', blinders: 'Blinders', follow: 'Follow spot', arch: 'Architectural',
};

export type PatternId = 'static' | 'circle' | 'figure8' | 'fan' | 'sweep' | 'wave' | 'chase' | 'random' | 'mirror' | 'music';
export const PATTERN_IDS: PatternId[] = ['static', 'circle', 'figure8', 'fan', 'sweep', 'wave', 'chase', 'random', 'mirror', 'music'];

export interface GroupState {
  intensity: number;
  color: string;
  white: number;      // the W of RGBW: adds white on top of the colour
  cct: number;        // colour temperature of that white: 0 = 2700K warm, 1 = 6500K cool
  pan: number;        // 0.5 = centre. Moving fixtures only
  tilt: number;       // 0.5 = straight down/forward
  zoom: number;       // beam angle: 0 = tight, 1 = wide
  focus: number;      // 0 = hard edge, 1 = soft
  iris: number;       // 1 = fully open
  gobo: number;       // integer 0..5, 0 = open
  goboRot: number;    // 0.5 = stopped, below = anticlockwise, above = clockwise
  prism: boolean;
  pattern: PatternId;
  patternSpeed: number;
  patternSize: number;
  fade: number;       // seconds the fixtures take to reach a new colour/intensity, 0..5
}

export interface PinspotState { on: boolean; intensity: number; color: string }

export type CameraView = 'audience' | 'foh' | 'booth' | 'left' | 'right' | 'overhead' | 'orbit' | 'cinematic';
export const CAMERA_VIEWS: CameraView[] = ['audience', 'foh', 'booth', 'left', 'right', 'overhead', 'orbit', 'cinematic'];

export type LedMode = 'scroll' | 'static' | 'animated' | 'spectrum' | 'waveform' | 'abstract' | 'shader' | 'image' | 'video'
  | 'clock' | 'countdown' | 'announce' | 'logo' | 'track' | 'rotate';
export const LED_MODES: LedMode[] = ['scroll', 'static', 'animated', 'spectrum', 'waveform', 'abstract', 'shader', 'image', 'video',
  'clock', 'countdown', 'announce', 'logo', 'track', 'rotate'];
export type LedLayout = 'backdrop' | 'center' | 'sides' | 'booth' | 'marquee';
export const LED_LAYOUTS: LedLayout[] = ['backdrop', 'center', 'sides', 'booth', 'marquee'];

/** What an audio band can drive. 'none' leaves it unmapped. */
export type ReactTarget = 'none' | 'floor' | 'movers' | 'sparkle' | 'color' | 'led' | 'beams' | 'all';
export const REACT_TARGETS: ReactTarget[] = ['none', 'floor', 'movers', 'sparkle', 'color', 'led', 'beams', 'all'];

export interface ChannelState { gain: number; hi: number; mid: number; lo: number; volume: number; filter: number; mute: boolean }

export interface ShowState {
  master: { intensity: number; blackout: boolean; fxOff: boolean };
  ball: {
    speed: number;        // 0..1, 1 = 12 rpm
    direction: 1 | -1;
    paused: boolean;
    size: number;         // 0..1 -> 0.5 m .. 1.6 m diameter
    height: number;       // 0..1 -> 3.2 m .. 6.0 m above the floor
    facet: number;        // mirror size: 0 = small (many), 1 = large (few)
    reflectivity: number;
    density: number;      // how many reflections are thrown round the room
    softness: number;     // 0 = crisp dots, 1 = soft blobs
    sparkle: number;
    color: string;        // tint of the reflected light; '#ffffff' = take the pinspot colours
  };
  pinspots: PinspotState[];                 // always 4
  groups: Record<GroupId, GroupState>;
  /** Per-fixture overrides on top of the group values, keyed by fixture id from layout.ts. */
  fixtures: Record<string, { intensity?: number; color?: string; pan?: number; tilt?: number }>;
  atmos: {
    haze: number; smoke: number; lowFog: number; dust: number; confetti: number; bubbles: number;
    dissipation: number; drift: number;     // drift direction 0..1 = 0..360 degrees
    airflow: number; turbulence: number; particleSize: number; burst: number; // burst length 0..1 -> 0.5..6 s
  };
  led: {
    mode: LedMode; layout: LedLayout; brightness: number;
    pitch: number;        // 0 = fine pixel pitch (many pixels), 1 = coarse
    seams: boolean; glow: number;
    aspect: number;       // 0..1 -> 1:1 .. 32:9 for the centre screen and standalone board
    messages: string[]; messageIndex: number;
    text: {
      color: string; bg: string; font: 'matrix5x7' | 'matrix8x8' | 'bold' | 'thin';
      size: number; spacing: number; direction: 'left' | 'right' | 'up' | 'down';
      speed: number; transition: 'cut' | 'fade' | 'wipe' | 'slide'; align: 'left' | 'center' | 'right';
    };
    countdownSeconds: number;   // length of the countdown
    rotateSeconds: number;      // time per message in 'rotate' mode
    shader: number;             // integer: which procedural visual
  };
  react: {
    enabled: boolean; sensitivity: number; smoothing: number; attack: number; release: number;
    beatDivision: number;       // integer: act on every Nth beat (1, 2, 4, 8)
    crossover: number;          // 0..1 moves the bass/mid and mid/high split points
    map: { bass: ReactTarget; mid: ReactTarget; high: ReactTarget; level: ReactTarget; beat: ReactTarget };
  };
  director: { on: boolean; level: 'relaxed' | 'balanced' | 'energetic' | 'festival' };
  camera: { view: CameraView; theta: number; phi: number; distance: number }; // orbit angles 0..1, distance 0..1
  mixer: {
    master: number; crossfader: number;     // crossfader 0 = deck A, 1 = deck B
    limiter: boolean;
    channels: ChannelState[];               // always 2
    fx: { echo: number; reverb: number; delay: number };
  };
  quality: { level: 'auto' | 'low' | 'medium' | 'high'; reducedMotion: boolean; lowPower: boolean; flashLimit: boolean };
  ui: { mode: 'quick' | 'dj' | 'production'; diagnostics: boolean; pro: boolean; tips: boolean };
}

/** The parts of the state a scene or cue stores. Quality and UI settings stay with the visitor. */
export const SCENE_KEYS = ['master', 'ball', 'pinspots', 'groups', 'fixtures', 'atmos', 'led', 'react', 'camera', 'mixer'] as const;
export type SceneData = Partial<Pick<ShowState, (typeof SCENE_KEYS)[number]>>;

export const SAMPLE_MESSAGES = [
  'WELCOME TO THE DISCO BALL KINGDOM',
  'WILLIAM LODGE PRESENTS',
  'YOU ARE NOW THE DJ',
  'YOU CONTROL THE ROOM',
  'GOOD VIBES ONLY',
  'PLEASE DO NOT FEED THE DEVELOPER',
  "TONIGHT'S TECHNICAL DIFFICULTIES ARE SPONSORED BY AI",
];

const group = (over: Partial<GroupState> = {}): GroupState => ({
  intensity: 0.8, color: '#ffffff', white: 0, cct: 0.5, pan: 0.5, tilt: 0.5, zoom: 0.35, focus: 0.3, iris: 1,
  gobo: 0, goboRot: 0.5, prism: false, pattern: 'static', patternSpeed: 0.3, patternSize: 0.5, fade: 0.6, ...over,
});

/** The start-up look: "William's House". */
export function defaultState(): ShowState {
  const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  return {
    master: { intensity: 0.85, blackout: false, fxOff: false },
    ball: { speed: 0.25, direction: 1, paused: false, size: 0.45, height: 0.5, facet: 0.4, reflectivity: 0.85, density: 0.7, softness: 0.25, sparkle: 0.6, color: '#ffffff' },
    pinspots: [
      { on: true, intensity: 0.9, color: '#fffaf0' }, { on: true, intensity: 0.8, color: '#d8ff65' },
      { on: true, intensity: 0.8, color: '#78e7ff' }, { on: true, intensity: 0.8, color: '#a88cff' },
    ],
    groups: {
      spots: group({ color: '#78e7ff', intensity: 0.7, pattern: 'figure8', patternSpeed: 0.22, gobo: 0 }),
      washes: group({ color: '#a88cff', intensity: 0.6, zoom: 0.8, focus: 0.8, pattern: 'wave', patternSpeed: 0.15 }),
      beams: group({ color: '#d8ff65', intensity: 0.55, zoom: 0.05, focus: 0, pattern: 'fan', patternSpeed: 0.2 }),
      pars: group({ color: '#78e7ff', intensity: 0.4, zoom: 0.6, focus: 0.7 }),
      uplights: group({ color: '#a88cff', intensity: 0.5, zoom: 0.5, focus: 0.8 }),
      blinders: group({ color: '#ffd9a0', intensity: 0, zoom: 0.9, focus: 1 }),
      follow: group({ color: '#fff4e0', intensity: 0, zoom: 0.15, focus: 0.2 }),
      arch: group({ color: '#243a66', intensity: 0.35, zoom: 1, focus: 1 }),
    },
    fixtures: {},
    atmos: { haze: 0.35, smoke: 0, lowFog: 0, dust: 0.4, confetti: 0, bubbles: 0, dissipation: 0.5, drift: 0.15, airflow: 0.3, turbulence: 0.4, particleSize: 0.5, burst: 0.3 },
    led: {
      mode: 'scroll', layout: 'backdrop', brightness: 0.8, pitch: 0.45, seams: true, glow: 0.5, aspect: 0.6,
      messages: [...SAMPLE_MESSAGES], messageIndex: 0,
      text: { color: '#ffb23e', bg: '#000000', font: 'matrix5x7', size: 0.6, spacing: 0.3, direction: 'left', speed: 0.4, transition: 'fade', align: 'center' },
      countdownSeconds: 300, rotateSeconds: 6, shader: 0,
    },
    react: {
      enabled: true, sensitivity: 0.6, smoothing: 0.6, attack: 0.2, release: 0.5, beatDivision: 1, crossover: 0.5,
      map: { bass: 'floor', mid: 'movers', high: 'sparkle', level: 'led', beat: 'color' },
    },
    director: { on: false, level: 'balanced' },
    camera: { view: 'foh', theta: 0.5, phi: 0.35, distance: 0.55 },
    mixer: {
      master: 0.8, crossfader: 0.5, limiter: true,
      channels: [
        { gain: 0.5, hi: 0.5, mid: 0.5, lo: 0.5, volume: 0.8, filter: 0.5, mute: false },
        { gain: 0.5, hi: 0.5, mid: 0.5, lo: 0.5, volume: 0.8, filter: 0.5, mute: false },
      ],
      fx: { echo: 0, reverb: 0, delay: 0 },
    },
    quality: { level: 'auto', reducedMotion: reduced, lowPower: false, flashLimit: true },
    ui: { mode: 'quick', diagnostics: false, pro: false, tips: true },
  };
}

/** Light output after the master, blackout and effects-off switches: multiply fixture intensity by this. */
export const outputLevel = (s: ShowState): number => (s.master.blackout || s.master.fxOff ? 0 : s.master.intensity);
