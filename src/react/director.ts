/* The automatic director. It listens to the music, keeps a slow estimate of its energy and
   steers the show by writing to the store at phrase boundaries and on builds, drops and
   breakdowns. Everything is deterministic: no services, and the only randomness is seeded.
   Whatever the visitor touches by hand is left alone for a while. */
import type { AppContext } from '../core/contracts';
import type { CameraView, GroupId, LedMode, PatternId, ShowState } from '../core/state';
import { clamp, hexToRgb, isHexColor, lerp, rgbToHex } from '../core/util';

export interface DirectorStatus { active: boolean; look: string; energy: number; manual: string[] }
export interface Director { update(dt: number): void; dispose(): void }

type Band = 0 | 1 | 2 | 3;                            // low, mid, high, peak
type Section = 'steady' | 'build' | 'drop' | 'breakdown';
type Move = readonly [pattern: PatternId, speed: number, size: number];
type Value = number | string;

/** The groups the director plays. Blinders and the follow spot stay with the operator. */
const GROUPS = ['spots', 'washes', 'beams', 'pars', 'uplights', 'arch'] as const satisfies readonly GroupId[];
const MOVERS = ['spots', 'washes', 'beams'] as const;
/** Which palette colour each group takes. */
const GROUP_COLOR: Record<(typeof GROUPS)[number], 0 | 1 | 2> = { spots: 0, washes: 1, beams: 2, pars: 0, uplights: 1, arch: 2 };

interface Look {
  name: string; band: Band;
  palette: readonly [string, string, string];
  levels: readonly number[];                          // intensity per entry of GROUPS
  moves: readonly [Move, Move, Move];                 // per entry of MOVERS
  led: LedMode; camera: CameraView; haze: number; ball: number;
}

const LOOKS: readonly Look[] = [
  { name: 'Blue hour', band: 0, palette: ['#3a6bff', '#78e7ff', '#a88cff'], levels: [0.25, 0.5, 0, 0.3, 0.45, 0.35],
    moves: [['circle', 0.08, 0.3], ['wave', 0.08, 0.4], ['static', 0.05, 0.3]], led: 'scroll', camera: 'audience', haze: 0.3, ball: 0.15 },
  { name: 'Deep violet', band: 0, palette: ['#6a4cff', '#2fd0c8', '#3a6bff'], levels: [0.3, 0.45, 0.1, 0.25, 0.5, 0.3],
    moves: [['figure8', 0.07, 0.35], ['mirror', 0.06, 0.4], ['static', 0.05, 0.3]], led: 'abstract', camera: 'foh', haze: 0.35, ball: 0.2 },
  { name: 'Moonlight', band: 0, palette: ['#bcd8ff', '#4a7dff', '#78e7ff'], levels: [0.2, 0.4, 0, 0.35, 0.4, 0.4],
    moves: [['static', 0.05, 0.3], ['wave', 0.07, 0.35], ['static', 0.05, 0.3]], led: 'waveform', camera: 'left', haze: 0.25, ball: 0.12 },
  { name: 'Still water', band: 0, palette: ['#2fd0c8', '#3a6bff', '#bcd8ff'], levels: [0.15, 0.5, 0.05, 0.3, 0.5, 0.3],
    moves: [['circle', 0.06, 0.25], ['static', 0.05, 0.3], ['static', 0.05, 0.3]], led: 'abstract', camera: 'right', haze: 0.3, ball: 0.1 },

  { name: 'Lounge amber', band: 1, palette: ['#ffb23e', '#ff6a3d', '#a88cff'], levels: [0.5, 0.6, 0.3, 0.45, 0.5, 0.35],
    moves: [['figure8', 0.18, 0.45], ['wave', 0.14, 0.5], ['fan', 0.12, 0.4]], led: 'animated', camera: 'foh', haze: 0.35, ball: 0.25 },
  { name: 'Aqua groove', band: 1, palette: ['#78e7ff', '#d8ff65', '#a88cff'], levels: [0.6, 0.55, 0.4, 0.4, 0.5, 0.3],
    moves: [['circle', 0.2, 0.5], ['mirror', 0.15, 0.5], ['fan', 0.15, 0.45]], led: 'spectrum', camera: 'audience', haze: 0.4, ball: 0.3 },
  { name: 'Rose room', band: 1, palette: ['#ff5fa2', '#a88cff', '#78e7ff'], levels: [0.55, 0.6, 0.35, 0.5, 0.45, 0.35],
    moves: [['sweep', 0.18, 0.5], ['wave', 0.16, 0.45], ['mirror', 0.14, 0.4]], led: 'abstract', camera: 'right', haze: 0.4, ball: 0.28 },
  { name: 'Mint julep', band: 1, palette: ['#2fd0c8', '#ffb23e', '#d8ff65'], levels: [0.5, 0.65, 0.3, 0.5, 0.55, 0.3],
    moves: [['mirror', 0.16, 0.45], ['circle', 0.14, 0.45], ['sweep', 0.12, 0.4]], led: 'waveform', camera: 'left', haze: 0.35, ball: 0.3 },

  { name: 'Club magenta', band: 2, palette: ['#ff2fb0', '#3a6bff', '#78e7ff'], levels: [0.8, 0.7, 0.65, 0.6, 0.6, 0.4],
    moves: [['sweep', 0.35, 0.65], ['mirror', 0.28, 0.6], ['fan', 0.3, 0.6]], led: 'spectrum', camera: 'booth', haze: 0.5, ball: 0.4 },
  { name: 'Acid lime', band: 2, palette: ['#d8ff65', '#78e7ff', '#ff2fb0'], levels: [0.75, 0.65, 0.75, 0.55, 0.55, 0.35],
    moves: [['chase', 0.38, 0.6], ['wave', 0.3, 0.6], ['sweep', 0.35, 0.65]], led: 'shader', camera: 'orbit', haze: 0.5, ball: 0.45 },
  { name: 'Sunset drive', band: 2, palette: ['#ff6a3d', '#ffb23e', '#ff2fb0'], levels: [0.8, 0.75, 0.6, 0.65, 0.6, 0.4],
    moves: [['figure8', 0.36, 0.7], ['sweep', 0.3, 0.6], ['mirror', 0.32, 0.6]], led: 'animated', camera: 'audience', haze: 0.45, ball: 0.4 },
  { name: 'Electric blue', band: 2, palette: ['#3a6bff', '#78e7ff', '#ffffff'], levels: [0.85, 0.7, 0.7, 0.55, 0.6, 0.4],
    moves: [['fan', 0.34, 0.65], ['chase', 0.3, 0.55], ['wave', 0.33, 0.65]], led: 'waveform', camera: 'left', haze: 0.5, ball: 0.42 },

  { name: 'Main stage', band: 3, palette: ['#ffffff', '#3a6bff', '#ff2fb0'], levels: [1, 0.85, 0.9, 0.75, 0.7, 0.45],
    moves: [['fan', 0.5, 0.85], ['sweep', 0.42, 0.75], ['chase', 0.5, 0.8]], led: 'spectrum', camera: 'cinematic', haze: 0.6, ball: 0.55 },
  { name: 'Laser storm', band: 3, palette: ['#d8ff65', '#ff2fb0', '#78e7ff'], levels: [0.9, 0.8, 1, 0.7, 0.65, 0.4],
    moves: [['chase', 0.55, 0.8], ['mirror', 0.45, 0.75], ['fan', 0.55, 0.9]], led: 'shader', camera: 'overhead', haze: 0.65, ball: 0.6 },
  { name: 'Firestorm', band: 3, palette: ['#ff4b43', '#ffb23e', '#ffffff'], levels: [0.95, 0.9, 0.85, 0.8, 0.7, 0.45],
    moves: [['sweep', 0.5, 0.85], ['wave', 0.45, 0.8], ['mirror', 0.5, 0.85]], led: 'abstract', camera: 'orbit', haze: 0.6, ball: 0.55 },
  { name: 'Ultraviolet', band: 3, palette: ['#a88cff', '#ff2fb0', '#78e7ff'], levels: [0.95, 0.9, 0.95, 0.7, 0.75, 0.45],
    moves: [['mirror', 0.52, 0.85], ['chase', 0.45, 0.75], ['sweep', 0.55, 0.85]], led: 'animated', camera: 'booth', haze: 0.65, ball: 0.6 },
];

/** How often and how far each intensity level changes things. */
const LEVELS: Record<ShowState['director']['level'], { bars: number; depth: number; maxBand: Band; fade: number; cameraGap: number; fog: boolean; co2: boolean }> = {
  relaxed: { bars: 16, depth: 0.6, maxBand: 1, fade: 4, cameraGap: 60, fog: false, co2: false },
  balanced: { bars: 16, depth: 0.8, maxBand: 2, fade: 3, cameraGap: 30, fog: false, co2: false },
  energetic: { bars: 8, depth: 1, maxBand: 3, fade: 2.5, cameraGap: 16, fog: true, co2: false },
  festival: { bars: 8, depth: 1.15, maxBand: 3, fade: 2, cameraGap: 8, fog: true, co2: true },
};

/** What each part of the track does to the look on top of its own values. */
const MOODS: Record<Section, { intensity: number; speed: number; size: number; haze: number; fade: number }> = {
  steady: { intensity: 1, speed: 1, size: 1, haze: 0, fade: 3 },
  build: { intensity: 1, speed: 1.4, size: 1.1, haze: 0.1, fade: 4 },
  drop: { intensity: 1.15, speed: 1.25, size: 1.3, haze: 0.1, fade: 1 },
  breakdown: { intensity: 0.8, speed: 0.6, size: 0.8, haze: -0.05, fade: 4 },
};

/** The top-level parts of the state the director writes, and so watches for manual changes. */
const SUBSYSTEMS = ['groups', 'ball', 'pinspots', 'atmos', 'led', 'camera'] as const;
type Subsystem = (typeof SUBSYSTEMS)[number];
const isSubsystem = (key: string): key is Subsystem => (SUBSYSTEMS as readonly string[]).includes(key);
const subsystemOf = (path: string): string => path.slice(0, path.indexOf('.'));

/** LED modes that show something the visitor chose on purpose; the director never replaces these. */
const LED_KEEP: readonly LedMode[] = ['static', 'image', 'video', 'clock', 'countdown', 'announce', 'logo', 'track', 'rotate'];
/** The wall advances this by itself while rotating messages; it is not the visitor's hand. */
const ENGINE_WRITTEN = 'led.messageIndex';

const MANUAL_HOLD = 45;            // seconds a hand-changed subsystem is left alone
const RESUME_FADE = 3;
const MIN_LOOK_GAP = 4;            // seconds between look changes, so a drop and a phrase cannot stack
const FALLBACK_BEAT = 0.5;         // seconds per beat when there is no tempo to count
const DROP_HOLD = 8;               // seconds a drop stays opened up
const DROP_COOLDOWN = 10;
const SLOW_SETTLE = 20;            // seconds the slow average needs to catch up after a jump
const FOG_SECONDS = 1;
const CO2_GAP = 30;
const REDUCED_SPEED = 0.15;
const REDUCED_BALL = 0.2;
const REDUCED_CAMERA_GAP = 30;
const MOVING_VIEWS: readonly CameraView[] = ['orbit', 'cinematic'];

/** Small seeded generator (mulberry32) so the same music always gets the same show. */
function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const settingsKey = (state: ShowState): string => `${state.director.level}:${state.quality.reducedMotion}`;
const smoothstep = (t: number): number => t * t * (3 - 2 * t);

function mix(from: Value, to: Value, t: number): Value {
  if (typeof from === 'number' && typeof to === 'number') return lerp(from, to, t);
  if (isHexColor(from) && isHexColor(to)) {
    const a = hexToRgb(from), b = hexToRgb(to);
    return rgbToHex(lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t));
  }
  return to;   // patterns and modes cannot be blended
}

let status: DirectorStatus = { active: false, look: '', energy: 0, manual: [] };
/** What the director is doing right now, for the UI. */
export function getDirectorStatus(): DirectorStatus {
  return { ...status, manual: [...status.manual] };
}

export function createDirector(ctx: AppContext): Director {
  const store = ctx.store;
  let random = seededRandom(0x51be);
  let clock = 0;                   // the director's own time: the sum of every dt it has seen
  let wasOn = false;

  // Energy: the same signal at three speeds. Fast against slow gives the trend.
  let fast = 0, medium = 0, slow = 0;
  let primed = false;
  let section: Section = 'steady';
  let sectionAt = 0;
  let risingFor = 0;
  let lastQuietAt = -Infinity;
  let lastDropAt = -Infinity;

  let look: Look | null = null;
  let recent: string[] = [];
  let lookAt = -Infinity;
  let lastPhrase = -1;
  let fallbackBeats = 0;

  let cameraAt = -Infinity;
  let fogUntil = -1;               // negative when the fog key is not held
  let co2At = -Infinity;

  const desired = new Map<string, Value>();                                   // where the look wants each value
  const tweens = new Map<string, { from: Value; to: Value; t: number; dur: number }>();
  const written = new Map<string, Value>();                                   // the last value we put at each path
  const manualUntil = new Map<Subsystem, number>();
  let writing = false;
  let plannedFor = '';             // the settings the current plan was worked out with

  const isManual = (sub: string): boolean => (manualUntil.get(sub as Subsystem) ?? -Infinity) > clock;

  function write(path: string, value: Value): void {
    writing = true;
    store.set(path, value);
    writing = false;
    written.set(path, value);
  }

  function markManual(sub: Subsystem): void {
    manualUntil.set(sub, clock + MANUAL_HOLD);
    for (const path of tweens.keys()) if (subsystemOf(path) === sub) tweens.delete(path);
    status = { ...status, manual: SUBSYSTEMS.filter(isManual) };
  }

  const unsubscribe = store.subscribe((state, path) => {
    if (writing || !state.director.on) return;
    if (path === '*') {
      // A preset or cue replaced whole sections: see which of our values it actually moved.
      for (const [p, value] of written) {
        const sub = subsystemOf(p);
        if (isSubsystem(sub) && store.get(p) !== value) markManual(sub);
      }
      return;
    }
    const sub = subsystemOf(path);
    if (isSubsystem(sub) && path !== ENGINE_WRITTEN) markManual(sub);
  });

  /** Start moving one subsystem's values (or all of them) towards what the look wants. */
  function aim(dur: number, only?: Subsystem): void {
    for (const [path, to] of desired) {
      const sub = subsystemOf(path);
      if (only ? sub !== only : isManual(sub)) continue;
      const from = store.get<Value>(path);
      if (from === undefined || from === to) { tweens.delete(path); continue; }
      tweens.set(path, { from, to, t: 0, dur });
    }
  }

  /** Work out every value the current look, mood and settings ask for. */
  function plan(state: ShowState): void {
    if (!look) return;
    const level = LEVELS[state.director.level];
    const mood = MOODS[section];
    const reduced = state.quality.reducedMotion;
    plannedFor = settingsKey(state);
    desired.clear();
    GROUPS.forEach((id, i) => {
      desired.set(`groups.${id}.intensity`, clamp(look!.levels[i] * mood.intensity));
      desired.set(`groups.${id}.color`, look!.palette[GROUP_COLOR[id]]);
    });
    MOVERS.forEach((id, i) => {
      const [pattern, speed, size] = look!.moves[i];
      desired.set(`groups.${id}.pattern`, pattern);
      desired.set(`groups.${id}.patternSpeed`, clamp(speed * level.depth * mood.speed, 0, reduced ? REDUCED_SPEED : 1));
      desired.set(`groups.${id}.patternSize`, clamp(size * lerp(0.6, 1, level.depth / 1.15) * mood.size));
    });
    state.pinspots.forEach((_, i) => desired.set(`pinspots.${i}.color`, look!.palette[i % 3]));
    desired.set('atmos.haze', clamp(look.haze + mood.haze));
    desired.set('ball.speed', clamp(look.ball * mood.speed, 0, reduced ? REDUCED_BALL : 1));
  }

  function chooseLook(state: ShowState, band: Band, fade: number): void {
    const level = LEVELS[state.director.level];
    const capped = Math.min(band, level.maxBand);
    const pool = LOOKS.filter((l) => l.band === capped && !recent.includes(l.name));
    look = pool[Math.floor(random() * pool.length)];
    recent = [...recent, look.name].slice(-2);   // four looks per band, so there is always a choice left
    lookAt = clock;
    plan(state);
    aim(fade);
  }

  function enter(next: Section, state: ShowState): void {
    section = next;
    sectionAt = clock;
    risingFor = 0;
    plan(state);
    aim(MOODS[next].fade);
  }

  const energyBand = (): Band => (medium < 0.25 ? 0 : medium < 0.45 ? 1 : medium < 0.65 ? 2 : 3);

  function listen(dt: number, state: ShowState): void {
    const frame = ctx.audio?.frame;
    const heard = frame && frame.playing ? clamp(0.6 * frame.level + 0.4 * frame.bass) : 0;
    // Start from what is playing now, so switching on mid-track does not read as a build.
    if (!primed) { fast = medium = slow = heard; primed = true; }
    fast += (heard - fast) * (1 - Math.exp(-dt / 0.7));
    medium += (heard - medium) * (1 - Math.exp(-dt / 3));
    slow += (heard - slow) * (1 - Math.exp(-dt / 8));
    const trend = fast - slow;
    if (fast < 0.45) lastQuietAt = clock;
    risingFor = trend > 0.06 ? risingFor + dt : 0;

    const level = LEVELS[state.director.level];
    // A drop: the music jumps well above its recent average shortly after a quiet stretch.
    const dropped = fast > 0.6 && trend > 0.15 && clock - lastQuietAt < 6 && clock - lastDropAt > DROP_COOLDOWN;
    if (dropped) {
      lastDropAt = clock;
      section = 'drop';
      sectionAt = clock;
      chooseLook(state, Math.max(energyBand(), state.director.level === 'festival' ? 3 : 2) as Band, MOODS.drop.fade);
      const dark = state.master.blackout || state.master.fxOff;
      if (level.fog && !dark) { ctx.atmos?.fog(true); fogUntil = clock + FOG_SECONDS; }
      if (level.co2 && !dark && clock - co2At >= CO2_GAP) { ctx.atmos?.co2(); co2At = clock; }
    } else if (section === 'drop') {
      if (clock - sectionAt > DROP_HOLD) enter('steady', state);
    } else if (section === 'breakdown') {
      if (fast > 0.4) enter('steady', state);
    } else if (fast < 0.3 && slow - fast > 0.12) {
      // A breakdown: the music falls away from where it has been.
      section = 'breakdown';
      sectionAt = clock;
      chooseLook(state, 0, MOODS.breakdown.fade);
    } else if (section === 'build') {
      if (trend < 0) enter('steady', state);
    } else if (risingFor > 3 && clock - lastDropAt > SLOW_SETTLE) {
      // Right after a drop the slow average is still catching up, which would look like a rise.
      enter('build', state);
    }
  }

  /** True on the frame a new phrase starts: every 8 or 16 bars of counted beats, or the same
      length in seconds when there is no tempo to count. */
  function phraseStarted(dt: number, state: ShowState): boolean {
    const frame = ctx.audio?.frame;
    const beatsPerPhrase = LEVELS[state.director.level].bars * 4;
    if (frame && frame.playing && frame.bpm > 0) {
      fallbackBeats = 0;
      const phrase = Math.floor(frame.beatCount / beatsPerPhrase);
      if (phrase === lastPhrase) return false;
      lastPhrase = phrase;
      return true;
    }
    fallbackBeats += dt / FALLBACK_BEAT;
    if (fallbackBeats < beatsPerPhrase) return false;
    fallbackBeats = 0;
    return true;
  }

  function runTweens(dt: number): void {
    for (const [path, tween] of tweens) {
      tween.t += dt;
      const done = tween.t >= tween.dur;
      write(path, done ? tween.to : mix(tween.from, tween.to, smoothstep(tween.t / tween.dur)));
      if (done) tweens.delete(path);
    }
  }

  /** The LED mode and camera view change in one step, so they are paced instead of faded. */
  function cut(state: ShowState): void {
    if (!look) return;
    if (!isManual('led') && !LED_KEEP.includes(state.led.mode) && state.led.mode !== look.led) write('led.mode', look.led);

    const reduced = state.quality.reducedMotion;
    const view = reduced && MOVING_VIEWS.includes(look.camera) ? 'foh' : look.camera;
    const gap = reduced ? Math.max(REDUCED_CAMERA_GAP, LEVELS[state.director.level].cameraGap) : LEVELS[state.director.level].cameraGap;
    if (!isManual('camera') && state.camera.view !== view && clock - cameraAt >= gap) {
      write('camera.view', view);
      cameraAt = clock;
    }
  }

  function releaseFog(): void {
    if (fogUntil < 0) return;
    ctx.atmos?.fog(false);
    fogUntil = -1;
  }

  function reset(): void {
    random = seededRandom(0x51be);
    fast = medium = slow = 0;
    primed = false;
    section = 'steady';
    risingFor = 0;
    lastQuietAt = lastDropAt = lookAt = cameraAt = co2At = -Infinity;
    look = null;
    recent = [];
    lastPhrase = -1;
    fallbackBeats = 0;
    desired.clear();
    tweens.clear();
    written.clear();
    manualUntil.clear();
  }

  function update(dt: number): void {
    const state = store.state;
    clock += dt;
    if (fogUntil >= 0 && clock >= fogUntil) releaseFog();

    if (!state.director.on) {
      if (wasOn) { releaseFog(); reset(); wasOn = false; }
      status = { active: false, look: '', energy: 0, manual: [] };
      return;
    }
    wasOn = true;

    // Hand a subsystem back once its hold has run out, easing from wherever the visitor left it.
    for (const [sub, until] of manualUntil) {
      if (until > clock) continue;
      manualUntil.delete(sub);
      aim(RESUME_FADE, sub);
    }

    listen(dt, state);
    const newPhrase = phraseStarted(dt, state);
    if (!look) chooseLook(state, energyBand(), LEVELS[state.director.level].fade);
    else if (newPhrase && clock - lookAt >= MIN_LOOK_GAP) {
      const band = section === 'breakdown' ? 0 : section === 'drop' ? (Math.max(energyBand(), 2) as Band) : energyBand();
      chooseLook(state, band, LEVELS[state.director.level].fade);
    }

    // A new intensity level or the reduced-motion switch changes how far the same look goes.
    if (plannedFor !== settingsKey(state)) { plan(state); aim(RESUME_FADE); }

    runTweens(dt);
    cut(state);
    status = {
      active: true,
      look: look ? (section === 'steady' ? look.name : `${look.name} (${section})`) : '',
      energy: medium,
      manual: SUBSYSTEMS.filter(isManual),
    };
  }

  return {
    update,
    dispose() {
      unsubscribe();
      releaseFog();
      status = { active: false, look: '', energy: 0, manual: [] };
    },
  };
}
