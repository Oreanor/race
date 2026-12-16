import { STEP_ROWS } from './doorSteps.ts';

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

// Each triangle has one mask. Bay windows pack the column count above bit four.
function mask(win: Float32Array, at: number) {
  if (win[at] < 0) return -win[at] & 31;
  return win[at + 1] < STEP_ROWS + 0.5 ? win[at + 2] : 31;
}

/** No Three.js or DOM dependency. All skin-specific work for a new tile runs
 * in its worker. Null means the original index works for every skin. */
export function prepareFacadeIndex(source: Indices, win: Float32Array, base: number, skin: number): FacadeIndex | null {
  const hidden = [0, 0, 0, 0, 0];
  const ranges: number[] = [];
  let start = 0, bits = 31;
  for (let i = 0; i <= source.length; i += 3) {
    const next = i === source.length ? 31 : mask(win, 4 * source[i]);
    if (bits === next) continue;
    if (bits !== 31) {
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
