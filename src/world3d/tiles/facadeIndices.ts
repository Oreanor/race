import { STEP_ROWS } from './doorSteps.ts';
import { SKINS, SOUTHERN } from '../buildings/skins.ts';

type Indices = Uint16Array | Uint32Array;

/** One reusable draw buffer, plus only the ranges that depend on the style. */
export type FacadeIndex = {
  array: Indices;
  /** Triples of [first index, exclusive end, visible skin bits] in source order. */
  ranges: Uint32Array;
  skin: number;
  baseCount: number;
  fullCount: number;
};

const ALL = (1 << SKINS.length) - 1;
// Keep the five-bit vertex format (bay column count starts at bit five).
// Expand only the draw ranges. Southern uses modern decks, original walls.
function mask(win: Float32Array, at: number) {
  const rows = win[at + 1];
  if (win[at] >= 0 && rows >= STEP_ROWS + .5) return ALL;
  const bits = win[at] < 0 ? -win[at] & 31 : win[at + 2];
  const southern = rows < STEP_ROWS - .5 ? bits >> 1 : bits;
  return bits | (southern & 1) << SOUTHERN;
}

/** No Three.js or DOM dependency. All skin-specific work for a new tile runs
 * in its worker. Null means the original index works for every skin. */
export function prepareFacadeIndex(source: Indices, win: Float32Array, base: number, skin: number): FacadeIndex | null {
  const hidden = SKINS.map(() => 0);
  const ranges: number[] = [];
  let start = 0, bits = ALL;
  for (let i = 0; i <= source.length; i += 3) {
    const next = i === source.length ? ALL : mask(win, 4 * source[i]);
    if (bits === next) continue;
    if (bits !== ALL) {
      ranges.push(start, i, bits);
      for (let k = 0; k < hidden.length; k++) if (!(bits & (1 << k))) hidden[k] += i - start;
    }
    start = i;
    bits = next;
  }
  if (!ranges.length) return null;
  const capacity = source.length - Math.min(...hidden);
  const active = {
    array: source instanceof Uint16Array ? new Uint16Array(capacity) : new Uint32Array(capacity),
    ranges: new Uint32Array(ranges), skin: -1, baseCount: 0, fullCount: 0,
  };
  fillFacadeIndex(active, source, base, skin);
  return active;
}

/** Where stretches of the source index that finish at `ends` (in order) finish in the active one. */
export function activeEnds({ ranges, skin }: FacadeIndex, ends: Uint32Array, out: Uint32Array) {
  const bit = 1 << skin;
  let hidden = 0, i = 0;
  for (let k = 0; k < ends.length; k++) {
    const end = ends[k];
    for (; i < ranges.length && ranges[i + 1] <= end; i += 3) if (!(ranges[i + 2] & bit)) hidden += ranges[i + 1] - ranges[i];
    // a hidden range may run on into the next stretch
    const cut = i < ranges.length && ranges[i] < end && !(ranges[i + 2] & bit) ? end - ranges[i] : 0;
    out[k] = end - hidden - cut;
  }
}

/** Skip hidden ranges, copying entire stretches of visible faces in order.
 * The near-only suffix stays contiguous, even for a run crossing the split. */
export function fillFacadeIndex(active: FacadeIndex, source: Indices, base: number, skin: number) {
  const { array, ranges } = active;
  const bit = 1 << skin;
  let cursor = 0, count = 0, baseCount = base;
  for (let i = 0; i < ranges.length; i += 3) {
    if (ranges[i + 2] & bit) continue;
    const start = ranges[i], end = ranges[i + 1];
    if (cursor < start) {
      array.set(source.subarray(cursor, start), count);
      count += start - cursor;
    }
    if (start < base) baseCount -= Math.min(end, base) - start;
    cursor = end;
  }
  if (cursor < source.length) array.set(source.subarray(cursor), count);
  active.skin = skin;
  active.baseCount = baseCount;
  active.fullCount = count + (source.length - cursor);
}
