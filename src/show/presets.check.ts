/* A self-test for the built-in presets, run from the harness page (there is no test runner
   in this project). It returns a list of problems; an empty list is a pass. */
import { GROUP_IDS, SCENE_KEYS, defaultState } from '../core/state';
import { sameValue } from './fade';
import { HOUSE_ID, PRESETS } from './presets';
import { parseShow, serializeShow } from './validate';

/** Every pair of presets must differ in at least this many individual values. */
const MIN_DIFFERENCES = 12;

/** Count the leaf values that differ between two scenes. */
export function countDifferences(a: unknown, b: unknown): number {
  if (a !== null && b !== null && typeof a === 'object' && typeof b === 'object') {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    let total = 0;
    for (const key of keys) total += countDifferences((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]);
    return total;
  }
  return a === b ? 0 : 1;
}

export function checkPresets(): string[] {
  const problems: string[] = [];
  if (PRESETS.length !== 11) problems.push(`expected 11 presets, found ${PRESETS.length}`);
  if (new Set(PRESETS.map((p) => p.id)).size !== PRESETS.length) problems.push('preset ids are not unique');

  for (const preset of PRESETS) {
    const { scene } = preset;
    for (const key of SCENE_KEYS) {
      if (key === 'mixer' ? scene.mixer !== undefined : scene[key] === undefined) {
        problems.push(`${preset.id}: section "${key}" should be ${key === 'mixer' ? 'absent' : 'present'}`);
      }
    }
    for (const id of GROUP_IDS) if (!scene.groups?.[id]) problems.push(`${preset.id}: group "${id}" is missing`);
    if (scene.pinspots?.length !== 4) problems.push(`${preset.id}: needs exactly 4 pinspots`);
    if (!preset.name || !/^[^.!?]+\.$/.test(preset.blurb)) problems.push(`${preset.id}: needs a name and a one-sentence blurb`);

    // Every value must already be in range: a trip through the strict file validator changes nothing.
    const cue = { id: 'x', number: 1, name: preset.name, description: '', fadeIn: 0, fadeOut: 0, delay: 0, hold: 0, trigger: 'manual' as const, scene };
    const parsed = parseShow(serializeShow('check', [cue]));
    if (!parsed.ok) problems.push(`${preset.id}: ${parsed.error}`);
    else if (!sameValue(parsed.show.cues[0].scene, scene)) problems.push(`${preset.id}: has values outside their allowed range`);
  }

  for (let i = 0; i < PRESETS.length; i += 1) {
    for (let j = i + 1; j < PRESETS.length; j += 1) {
      const n = countDifferences(PRESETS[i].scene, PRESETS[j].scene);
      if (n < MIN_DIFFERENCES) problems.push(`${PRESETS[i].id} and ${PRESETS[j].id} differ in only ${n} values`);
    }
  }

  const house = PRESETS.find((p) => p.id === HOUSE_ID)?.scene;
  const start = defaultState();
  for (const key of SCENE_KEYS) {
    if (key !== 'mixer' && !sameValue(house?.[key], start[key])) problems.push(`${HOUSE_ID}: "${key}" is not the start-up look`);
  }
  return problems;
}
