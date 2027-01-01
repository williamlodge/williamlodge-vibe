/* The only door by which outside data (a pasted show file, anything read back from
   IndexedDB) becomes part of the show. Nothing is copied across: every object is rebuilt
   key by key from the shape of defaultState(), so an unknown key has nowhere to land. */
import {
  CAMERA_VIEWS, LED_LAYOUTS, LED_MODES, PATTERN_IDS, REACT_TARGETS, SCENE_KEYS, defaultState,
  type SceneData, type ShowState,
} from '../core/state';
import type { Cue } from '../core/contracts';
import { FIXTURES } from '../core/layout';
import { clamp, isHexColor } from '../core/util';

export const LIMITS = {
  fileChars: 2 * 1024 * 1024, cues: 500, depth: 24,
  name: 80, description: 400, message: 200, messages: 50,
  seconds: 600,          // longest fade, delay or hold
  cueNumber: 9999,
};
export const FORMAT = 'vibe-show';
export const VERSION = 1;
export const TRIGGERS: Cue['trigger'][] = ['manual', 'follow', 'audio'];

/** A cue as it is stored in a file: everything but the id, which is made fresh on load. */
export type CueData = Omit<Cue, 'id'>;
export interface ShowFile { name: string; cues: CueData[] }
export type ParseResult = { ok: true; show: ShowFile } | { ok: false; error: string };

/** What is kept for the visitor between visits. */
export interface Prefs {
  quality?: ShowState['quality'];
  ui?: ShowState['ui'];
  ledMessages?: string[];
  ledText?: ShowState['led']['text'];
  preset?: string;
}

/** A reason the data was refused, written for the visitor. */
class Refusal extends Error {}

type Rule =
  | { min: number; max: number; int?: boolean }
  | { options: readonly (string | number)[] }
  | { nearest: readonly number[] };

/* Ranges come from the comments in state.ts. Any number without a rule is 0..1.
   '*' stands for a group id, an array index or a react band. */
const RULES: Record<string, Rule> = {
  'ball.direction': { options: [1, -1] },
  'groups.*.gobo': { min: 0, max: 5, int: true },
  'groups.*.fade': { min: 0, max: 5 },
  'groups.*.pattern': { options: PATTERN_IDS },
  'led.mode': { options: LED_MODES },
  'led.layout': { options: LED_LAYOUTS },
  'led.messageIndex': { min: 0, max: LIMITS.messages - 1, int: true },
  'led.text.font': { options: ['matrix5x7', 'matrix8x8', 'bold', 'thin'] },
  'led.text.direction': { options: ['left', 'right', 'up', 'down'] },
  'led.text.transition': { options: ['cut', 'fade', 'wipe', 'slide'] },
  'led.text.align': { options: ['left', 'center', 'right'] },
  'led.countdownSeconds': { min: 0, max: 86400, int: true },
  'led.rotateSeconds': { min: 1, max: LIMITS.seconds },
  'led.shader': { min: 0, max: 63, int: true },
  'react.beatDivision': { nearest: [1, 2, 4, 8] },
  'react.map.*': { options: REACT_TARGETS },
  'camera.view': { options: CAMERA_VIEWS },
  'quality.level': { options: ['auto', 'low', 'medium', 'high'] },
  'ui.mode': { options: ['quick', 'dj', 'production'] },
};
const UNIT: Rule = { min: 0, max: 1 };
/** Objects whose keys are ids rather than field names. */
const KEYED = new Set(['groups', 'react.map']);
const FORBIDDEN = new Set(['__proto__', 'constructor', 'prototype']);
const FIXTURE_IDS = new Set(FIXTURES.map((f) => f.id));
const TEMPLATE = defaultState();

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const own = (o: object, key: string): boolean => Object.prototype.hasOwnProperty.call(o, key);

/** Plain text of a bounded length: control characters out, no half of a surrogate pair at the cut. */
export function cleanText(value: string, max: number): string {
  const text = value.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, '').trim().slice(0, max);
  return /[\ud800-\udbff]$/.test(text) ? text.slice(0, -1) : text;
}

/** Seconds for a fade, delay or hold: 0..600, or null when it is not a usable number. */
export function cleanSeconds(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? clamp(value, 0, LIMITS.seconds) : null;
}

/** Cue numbers may be decimals (2.5 sits between 2 and 3); three places is as fine as a desk goes. */
export function cleanCueNumber(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return Math.round(clamp(value, 0.001, LIMITS.cueNumber) * 1000) / 1000;
}

/** Refuse the three keys that can reach a prototype, wherever they appear. */
function refuseDangerousKeys(root: unknown): void {
  const stack: { value: unknown; depth: number }[] = [{ value: root, depth: 0 }];
  while (stack.length) {
    const { value, depth } = stack.pop()!;
    if (value === null || typeof value !== 'object') continue;
    if (depth > LIMITS.depth) throw new Refusal('The file is nested too deeply to be a show.');
    for (const key of Object.keys(value)) {
      if (FORBIDDEN.has(key)) throw new Refusal(`The file contains a key that is not allowed ("${key}").`);
      stack.push({ value: (value as Record<string, unknown>)[key], depth: depth + 1 });
    }
  }
}

/** How a bad value is handled: a file is refused, stored or captured data falls back to the default. */
interface Mode { strict: boolean; where: string }

function leaf(template: unknown, input: unknown, rulePath: string, label: string, mode: Mode): unknown {
  const bad = (what: string): unknown => {
    if (mode.strict) throw new Refusal(`${mode.where}${label} must be ${what}.`);
    return template;
  };
  const rule = RULES[rulePath];
  if (rule && 'options' in rule) {
    return rule.options.includes(input as string | number) ? input : bad(`one of: ${rule.options.join(', ')}`);
  }
  if (typeof template === 'boolean') return typeof input === 'boolean' ? input : bad('true or false');
  if (typeof template === 'number') {
    if (typeof input !== 'number' || !Number.isFinite(input)) return bad('a finite number');
    if (rule && 'nearest' in rule) return rule.nearest.reduce((best, v) => (Math.abs(v - input) < Math.abs(best - input) ? v : best));
    const range = rule ?? UNIT;
    const value = clamp(input, range.min, range.max);
    return range.int ? Math.round(value) : value;
  }
  // The only strings left in a scene without a list of options are colours.
  return isHexColor(input) ? input : bad('a colour like #ff8800');
}

function messages(input: unknown, label: string, mode: Mode, template: string[]): string[] {
  if (!Array.isArray(input) || input.length > LIMITS.messages || input.some((m) => typeof m !== 'string')) {
    if (mode.strict) throw new Refusal(`${mode.where}${label} must be a list of at most ${LIMITS.messages} text messages.`);
    return [...template];
  }
  return input.map((m: string) => cleanText(m, LIMITS.message));
}

/** Per-fixture overrides: only fixtures that exist in the rig, only the four fields they can carry. */
function fixtures(input: unknown, label: string, mode: Mode): ShowState['fixtures'] {
  const out: ShowState['fixtures'] = {};
  if (!isObject(input)) {
    if (mode.strict) throw new Refusal(`${mode.where}${label} must be an object.`);
    return out;
  }
  for (const id of Object.keys(input)) {
    if (!FIXTURE_IDS.has(id)) continue;
    const raw = input[id];
    if (!isObject(raw)) {
      if (mode.strict) throw new Refusal(`${mode.where}${label}.${id} must be an object.`);
      continue;
    }
    const entry: ShowState['fixtures'][string] = {};
    for (const field of ['intensity', 'pan', 'tilt'] as const) {
      if (own(raw, field)) entry[field] = leaf(0, raw[field], '', `${label}.${id}.${field}`, mode) as number;
    }
    if (own(raw, 'color')) entry.color = leaf('#ffffff', raw.color, '', `${label}.${id}.color`, mode) as string;
    out[id] = entry;
  }
  return out;
}

/** Rebuild `input` in the shape of `template`. Missing fields take the template's value. */
function rebuild(template: unknown, input: unknown, rulePath: string, label: string, mode: Mode): unknown {
  if (label === 'led.messages') return messages(input, label, mode, template as string[]);
  if (label === 'fixtures') return fixtures(input, label, mode);
  if (Array.isArray(template)) {
    if (!Array.isArray(input)) {
      if (mode.strict) throw new Refusal(`${mode.where}${label} must be a list.`);
      return structuredClone(template);
    }
    // Fixed-length lists (4 pinspots, 2 mixer channels): extra entries have nowhere to go.
    return template.map((item, i) => (i < input.length ? rebuild(item, input[i], `${rulePath}.*`, `${label}.${i}`, mode) : structuredClone(item)));
  }
  if (isObject(template)) {
    if (!isObject(input)) {
      if (mode.strict) throw new Refusal(`${mode.where}${label} must be an object.`);
      return structuredClone(template);
    }
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(template)) {
      const childRule = KEYED.has(rulePath) ? `${rulePath}.*` : `${rulePath}.${key}`;
      out[key] = own(input, key)
        ? rebuild(template[key], input[key], childRule, `${label}.${key}`, mode)
        : structuredClone(template[key]);
    }
    return out;
  }
  return leaf(template, input, rulePath, label, mode);
}

function scene(input: unknown, mode: Mode): SceneData {
  if (!isObject(input)) throw new Refusal(`${mode.where}scene must be an object.`);
  const out: Record<string, unknown> = {};
  for (const key of SCENE_KEYS) {
    if (own(input, key)) out[key] = rebuild(TEMPLATE[key], input[key], key, key, mode);
  }
  const result = out as SceneData;
  // The message pointer must land on a message that exists.
  if (result.led) result.led.messageIndex = Math.min(result.led.messageIndex, Math.max(0, result.led.messages.length - 1));
  return result;
}

/** Clean a scene taken from the live state. Bad values fall back to the default; never throws. */
export function sanitizeScene(input: SceneData): SceneData {
  return scene(input, { strict: false, where: '' });
}

function cue(input: unknown, index: number): CueData {
  const where = `Cue ${index + 1}: `;
  if (!isObject(input)) throw new Refusal(`${where}must be an object.`);
  const text = (key: 'name' | 'description', max: number, fallback: string): string => {
    if (!own(input, key)) return fallback;
    if (typeof input[key] !== 'string') throw new Refusal(`${where}${key} must be text.`);
    return cleanText(input[key], max);
  };
  const seconds = (key: 'fadeIn' | 'fadeOut' | 'delay' | 'hold', fallback: number): number => {
    if (!own(input, key)) return fallback;
    const value = cleanSeconds(input[key]);
    if (value === null) throw new Refusal(`${where}${key} must be a finite number of seconds.`);
    return value;
  };
  const number = cleanCueNumber(input.number);
  if (number === null) throw new Refusal(`${where}number must be a finite number.`);
  const trigger = own(input, 'trigger') ? input.trigger : 'manual';
  if (!TRIGGERS.includes(trigger as Cue['trigger'])) throw new Refusal(`${where}trigger must be one of: ${TRIGGERS.join(', ')}.`);
  return {
    number,
    name: text('name', LIMITS.name, '') || `Cue ${number}`,
    description: text('description', LIMITS.description, ''),
    fadeIn: seconds('fadeIn', 3), fadeOut: seconds('fadeOut', 3), delay: seconds('delay', 0), hold: seconds('hold', 0),
    trigger: trigger as Cue['trigger'],
    scene: scene(input.scene, { strict: true, where }),
  };
}

/** Read a show file. Never throws: anything wrong comes back as a short reason. */
export function parseShow(text: unknown): ParseResult {
  try {
    if (typeof text !== 'string') throw new Refusal('A show file must be text.');
    if (text.length > LIMITS.fileChars) throw new Refusal('The file is larger than 2 MB, which is too big for a show.');
    let data: unknown;
    try { data = JSON.parse(text); } catch { throw new Refusal('The file is not valid JSON.'); }
    if (!isObject(data)) throw new Refusal('The file is not a VIBE show.');
    refuseDangerousKeys(data);
    if (data.format !== FORMAT) throw new Refusal('The file is not a VIBE show (the format field is missing or wrong).');
    if (data.version !== VERSION) throw new Refusal('The file is from a version of VIBE this one cannot read.');
    if (typeof data.name !== 'string') throw new Refusal('The show name must be text.');
    if (!Array.isArray(data.cues)) throw new Refusal('The show has no list of cues.');
    if (data.cues.length > LIMITS.cues) throw new Refusal(`The show has more than ${LIMITS.cues} cues.`);
    const cues = data.cues.map(cue).sort((a, b) => a.number - b.number);
    return { ok: true, show: { name: cleanText(data.name, LIMITS.name) || 'Untitled show', cues } };
  } catch (error) {
    return { ok: false, error: error instanceof Refusal ? error.message : 'The file could not be read.' };
  }
}

/** Write a show in the format parseShow reads. Scenes hold settings only: no file paths, no media. */
export function serializeShow(name: string, cues: readonly Cue[]): string {
  const list = cues.map(({ number, name: cueName, description, fadeIn, fadeOut, delay, hold, trigger, scene: look }) =>
    ({ number, name: cueName, description, fadeIn, fadeOut, delay, hold, trigger, scene: look }));
  return JSON.stringify({ format: FORMAT, version: VERSION, name, cues: list }, null, 2);
}

/** Read stored visitor preferences. Anything unusable is simply left out. */
export function parsePrefs(text: unknown): Prefs {
  const prefs: Prefs = {};
  try {
    if (typeof text !== 'string' || text.length > LIMITS.fileChars) return prefs;
    const data: unknown = JSON.parse(text);
    if (!isObject(data)) return prefs;
    refuseDangerousKeys(data);
    const mode: Mode = { strict: false, where: '' };
    if (isObject(data.quality)) prefs.quality = rebuild(TEMPLATE.quality, data.quality, 'quality', 'quality', mode) as Prefs['quality'];
    if (isObject(data.ui)) prefs.ui = rebuild(TEMPLATE.ui, data.ui, 'ui', 'ui', mode) as Prefs['ui'];
    if (Array.isArray(data.ledMessages)) prefs.ledMessages = messages(data.ledMessages, 'led.messages', mode, TEMPLATE.led.messages);
    if (isObject(data.ledText)) prefs.ledText = rebuild(TEMPLATE.led.text, data.ledText, 'led.text', 'led.text', mode) as Prefs['ledText'];
    if (typeof data.preset === 'string') prefs.preset = cleanText(data.preset, LIMITS.name);
  } catch {
    return {};
  }
  return prefs;
}
