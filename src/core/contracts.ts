/* What each module provides. main.ts builds one AppContext and hands it to every factory.
   Modules talk to each other only through this context and the store, never by importing
   one another's files. */
import type * as THREE from 'three';
import type { Store } from './store';
import type { GroupId, SceneData, CameraView } from './state';

/** Anything with a per-frame step. `dt` and `time` are in seconds. */
export interface Engine {
  update(dt: number, time: number): void;
  dispose(): void;
}

/* ---------- audio ---------- */
export type DemoStyle = 'disco' | 'funk' | 'house' | 'electronic' | 'ambient' | 'lounge' | 'synthwave';
export const DEMO_STYLES: DemoStyle[] = ['disco', 'funk', 'house', 'electronic', 'ambient', 'lounge', 'synthwave'];

/** Live analysis of the master output, refreshed once per frame. Band values are 0..1. */
export interface AudioFrame {
  bass: number; mid: number; high: number; level: number;
  beat: boolean;          // true for the one frame on which a beat lands
  beatCount: number;      // beats since playback started
  beatPhase: number;      // 0..1 position between beats, from the estimated tempo
  bpm: number;            // 0 when unknown
  spectrum: Uint8Array;   // 64 log-spaced bands, 0..255
  waveform: Uint8Array;   // 256 samples, 128 = silence
  playing: boolean;
}

export interface DeckInfo {
  loaded: boolean; name: string; duration: number; position: number; playing: boolean;
  bpm: number; rate: number;           // rate 1 = normal speed
  beatOffset: number;                  // seconds of the first beat, for drawing the beat grid
  cuePoint: number;
  loop: { start: number; end: number } | null;
  hotCues: (number | null)[];          // 4 slots, seconds
  peaks: Float32Array | null;          // overview waveform, 0..1, about 1000 points
  loading: boolean; error: string;
}

export interface Deck {
  readonly info: DeckInfo;
  /** Decode a file the visitor chose. It stays in the browser. Rejects with a readable message. */
  loadFile(file: File): Promise<void>;
  loadDemo(style: DemoStyle): Promise<void>;
  play(): void; pause(): void; toggle(): void;
  /** CDJ-style cue: while playing, jump back to the cue point and stop; while stopped, set the cue point here. */
  cue(): void;
  seek(seconds: number): void;
  /** Jog wheel: shift the position by this many seconds (scratch when paused, nudge when playing). */
  jog(seconds: number): void;
  setRate(rate: number): void;         // 0.92..1.08
  setLoop(beats: number | null): void; // loop this many beats from here, or null to leave the loop
  hotCue(slot: number): void;          // set it if empty, otherwise jump to it
  clearHotCue(slot: number): void;
  /** Match this deck's tempo and beat phase to the other deck. Returns false if either BPM is unknown. */
  sync(): boolean;
  eject(): void;
}

export interface AudioAPI extends Engine {
  readonly decks: [Deck, Deck];
  readonly frame: AudioFrame;
  /** Peak meters 0..1: master left/right and each channel after its fader. */
  readonly meters: { left: number; right: number; a: number; b: number; clip: boolean };
  readonly status: 'idle' | 'running' | 'suspended' | 'unsupported';
  /** Create or resume the audio context. Must be called from a click or key press. */
  unlock(): Promise<void>;
  /** One-press start: load a demo track on deck A and play it. */
  quickPlay(style: DemoStyle): Promise<void>;
  stopAll(): void;
}

/* ---------- lighting ---------- */
export interface DmxFixtureView { id: string; label: string; universe: number; address: number; channels: number; names: string[] }
export interface LightingAPI extends Engine {
  /** The simulated DMX output, 512 values per universe. Display only. */
  readonly universe: Uint8Array;
  readonly patch: DmxFixtureView[];
  readonly activeFixtures: number;
}

/* ---------- atmosphere ---------- */
export interface AtmosAPI extends Engine {
  /** Momentary fog: true while the FOG key is held. */
  fog(on: boolean): void;
  co2(): void;
  confettiBurst(): void;
  readonly particleCount: number;
}

/* ---------- LED wall ---------- */
export interface LedAPI extends Engine {
  /** Low-resolution source image: one canvas pixel per LED. */
  readonly pixels: HTMLCanvasElement;
  setImage(file: File): Promise<void>;
  setVideo(file: File): Promise<void>;
  clearMedia(): void;
  readonly media: { kind: 'none' | 'image' | 'video'; name: string };
  nextMessage(): void;
  startCountdown(): void;
  /** Draw the wall as a standalone LED board into an element (fullscreen LED mode). Returns a cleanup function. */
  mountBoard(host: HTMLElement): () => void;
}

/* ---------- stage / renderer ---------- */
export interface StageStats {
  fps: number; frameMs: number; width: number; height: number; pixelRatio: number;
  drawCalls: number; triangles: number; quality: 'low' | 'medium' | 'high';
}
export interface StageAPI extends Engine {
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly renderer: THREE.WebGLRenderer;
  readonly stats: StageStats;
  /** Draw one frame. main.ts calls this after every engine has updated. */
  render(): void;
  setView(view: CameraView): void;
  /** Current ball centre and radius in metres, for the fixtures that aim at it. */
  readonly ball: { x: number; y: number; z: number; radius: number };
}

/* ---------- reactive lighting and director ---------- */
/** Multipliers and offsets the audio analysis adds on top of the programmed look.
    With no music every multiplier is 1 and every offset is 0. */
export interface Modulation {
  groups: Record<GroupId, number>;   // intensity multiplier, about 0.4..1.6
  sparkle: number;                   // ball sparkle multiplier
  led: number;                       // LED wall brightness multiplier
  hueShift: number;                  // 0..1, added to fixture hue on beat-driven colour changes
  motion: number;                    // movement speed multiplier
  pulse: number;                     // 0..1, decays after each (divided) beat
}

/* ---------- show control ---------- */
export interface Cue {
  id: string; number: number; name: string; description: string;
  fadeIn: number; fadeOut: number; delay: number; hold: number;   // seconds
  trigger: 'manual' | 'follow' | 'audio';                         // how the NEXT cue starts after this one
  scene: SceneData;
}
export interface PresetInfo { id: string; name: string; blurb: string }
export interface ShowAPI extends Engine {
  readonly cues: Cue[];
  readonly current: number;            // index of the live cue, -1 when none
  readonly status: 'idle' | 'delay' | 'fading' | 'holding' | 'paused';
  readonly progress: number;           // 0..1 through the current fade
  readonly recordArmed: boolean;
  readonly presets: PresetInfo[];
  readonly activePreset: string;
  applyPreset(id: string, fadeSeconds?: number): void;
  /** Capture the current look as a new cue at the end of the stack. */
  record(name?: string): Cue;
  /** Overwrite the live cue's scene with the current look. */
  updateCue(): void;
  go(): void; back(): void; hold(): void; stop(): void;
  clear(): void;
  blackout(on: boolean): void;
  /** Leave blackout and return to the look that was live before it. */
  restore(): void;
  reorder(from: number, to: number): void;
  duplicate(index: number): void;
  remove(index: number): void;
  edit(index: number, changes: Partial<Omit<Cue, 'id' | 'scene'>>): void;
  goTo(index: number): void;
  /** Run the whole stack from the first cue using each cue's own timing. */
  replay(): void;
  exportJSON(): string;
  /** Validate and load a show file. Never throws; returns what went wrong. */
  importJSON(text: string): { ok: boolean; error?: string };
  saveShow(name: string): Promise<void>;
  loadShow(name: string): Promise<boolean>;
  deleteShow(name: string): Promise<void>;
  listShows(): Promise<string[]>;
  /** Called whenever the cue list, the live cue or the status changes. */
  onChange(fn: () => void): () => void;
}

/* ---------- UI ---------- */
/** A block of the desk. `update` runs every frame while the panel is on screen. */
export interface Panel { el: HTMLElement; update?(): void; dispose?(): void }

/* ---------- the context ---------- */
export interface AppContext {
  store: Store;
  stage: StageAPI;
  audio: AudioAPI;
  lighting: LightingAPI;
  atmos: AtmosAPI;
  led: LedAPI;
  show: ShowAPI;
  /** Written by the reactive engine each frame, read by lighting, the ball and the LED wall. */
  mod: Modulation;
  /** Written by the atmosphere engine each frame: how much haze is in the air right now, 0..1. */
  env: { haze: number; lowFog: number };
}

export const neutralModulation = (): Modulation => ({
  groups: { spots: 1, washes: 1, beams: 1, pars: 1, uplights: 1, blinders: 1, follow: 1, arch: 1 },
  sparkle: 1, led: 1, hueShift: 0, motion: 1, pulse: 0,
});
