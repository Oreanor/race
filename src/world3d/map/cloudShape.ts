import * as THREE from 'three';
import { cellHash } from '../cloudCover.ts';

// One cloud as a drawing: round heads (puffs) over a base that runs out into a sharp tail, or a fan of
// wisps. It is worked out anew for every moment, so nothing is stretched as a whole: each puff has a life
// of its own (it comes up from the base, swells, sinks back and is born again somewhere else) and each
// wisp slides and bends at its own pace. The painter (clouds.ts) draws what stands here into a picture.
//
// The drawing is 2 wide and 1 high: x −1 … 1 (the tail to the right), y −½ … ½.

export const PUFFS = 22;
export const STROKES = 8;
/** puffs that are always there and only breathe: they hold the cloud's outline together */
const CORE = 6;
/** where the tail ends: a short one, a long thin tail read as a high wisp crossing in front */
const TAIL = 0.55;

/** What is drawn. A puff: x, y, radius, how clearly its edge shows against the others. A stroke: a blade from `ends.x` to `ends.y`, see strokeAt in clouds.ts. */
export type CloudShape = {
  puffs: THREE.Vector4[];
  /** x from, x to, y at the start, how much it climbs to its end */
  ends: THREE.Vector4[];
  /** bend, half width, where it is widest (0 … 1), opacity (< 0: cut out of the others) */
  blades: THREE.Vector4[];
  /** the base line: y at x −1, its climb to x 1, its sag; w: how far the cloud has melted, 0 … 1 */
  base: THREE.Vector4;
};

export function cloudShape(): CloudShape {
  const many = (n: number) => Array.from({ length: n }, () => new THREE.Vector4());
  return { puffs: many(PUFFS), ends: many(STROKES), blades: many(STROKES), base: new THREE.Vector4() };
}

const smooth = (a: number, b: number, x: number) => THREE.MathUtils.smoothstep(x, a, b);
const wave = (t: number, period: number, phase: number) => Math.sin((t / period + phase) * Math.PI * 2);

/** A cloud's life, 0 … 1: how far it has grown and how far it has melted (at its end, or for coming close: `near`). */
export function cloudLife(age: number, near = 0) {
  return { grown: smooth(0, 0.28, age), melted: Math.max(smooth(0.68, 1, age), near) };
}

/** A heap: `seconds` is the sky's clock, `age` 0 … 1 its life, `tall` 0 … 1 a flat bank or a tower, `near` 0 … 1 how far it has melted for coming close. */
export function heapShape(out: CloudShape, seed: number, seconds: number, age: number, tall: number, near = 0) {
  const rnd = (i: number, n = 0) => cellHash(seed, i, n, 5);
  const { grown, melted } = cloudLife(age, near);
  const peak = -0.42 + 0.3 * rnd(1);
  const height = (0.2 + 0.28 * tall) * (0.45 + 0.55 * grown) * (1 - 0.35 * melted);
  const drop = -0.05 - 0.12 * rnd(2), sag = 0.05 + 0.06 * rnd(3);
  out.base.set(-0.16, drop, -sag, melted);
  const baseAt = (x: number) => { const s = (x + 1) / 2; return -0.16 + drop * s - sag * 4 * s * (1 - s); };
  /** the height of the cloud's outline over its base: steep behind, running out along the tail */
  const top = (x: number) => height * (x < peak ? Math.max(0, 1 - ((peak - x) / 0.62) ** 2) : Math.max(0, 1 - (x - peak) / (TAIL - peak)) ** 1.5);

  for (let i = 0; i < PUFFS; i++) {
    const puff = out.puffs[i];
    // each melts at its own time
    const left = 1 - smooth(0.1 + 0.5 * rnd(i, 11), 0.5 + 0.5 * rnd(i, 11), melted);
    if (i < CORE) {
      const u = (i + 0.5) / CORE;
      const x = peak - 0.42 + 0.95 * u + 0.05 * (rnd(i, 1) - 0.5) + 0.018 * wave(seconds, 700 + 500 * rnd(i, 2), rnd(i, 3));
      const t = top(x);
      const r = t * (0.5 + 0.14 * rnd(i, 4)) * (1 + 0.1 * wave(seconds, 420 + 380 * rnd(i, 5), rnd(i, 6)));
      puff.set(x, baseAt(x) + t * (0.9 + 0.14 * wave(seconds, 600 + 400 * rnd(i, 7), rnd(i, 8))) - r, r * (0.35 + 0.65 * left), 1);
      continue;
    }
    // born, swollen, gone: then the next one, somewhere else
    const k = (i - CORE) / (PUFFS - CORE);
    const turn = seconds / (380 + 420 * rnd(i, 9)) + rnd(i, 10);
    const n = Math.floor(turn), f = turn - n;
    const at = (j: number) => rnd(i * 16 + j, n + 100);
    const x = peak - 0.5 + 1.12 * at(0) ** 0.9 + 0.05 * f;
    const t = top(x);
    const swell = smooth(0, 0.45, f) * (1 - smooth(0.6, 1, f));
    // it swells out of the body's inside; later ones are drawn over the earlier: lower, in front
    const level = (0.74 - 0.5 * k) * (0.85 + 0.3 * at(1));
    const r = (t * (0.3 + 0.24 * at(2)) + 0.012) * swell * left;
    // the front ones only model the body: their edges hardly show
    puff.set(x, baseAt(x) + t * level * (0.8 + 0.2 * f), r, (1 - 0.6 * smooth(0.1, 0.75, k)) * smooth(0.1, 0.6, swell));
  }

  const still = (i: number, n: number) => rnd(40 + i, n);
  // the body, from behind the heads to the tip of the tail
  const thick = height * 0.36;
  const end = TAIL - 0.02 + 0.05 * wave(seconds, 1500, rnd(4)), reach = (end + 1) / 2;
  // (along the base: its climb and sag over the body's own length)
  out.ends[0].set(-0.97, end, -0.16, baseAt(end) - baseAt(-0.97) + 0.01);
  out.blades[0].set(-sag * 4 * reach * reach + thick * 2.6, thick, 0.36, 1);
  for (let i = 1; i < STROKES; i++) {
    // streaks drawn out along the base, under it and over the tail
    const over = i % 3 === 0;
    const length = 0.3 + 0.35 * still(i, 0);
    const from = (over ? 0 : -0.7) + 0.5 * still(i, 1) + 0.06 * wave(seconds, 900 + 900 * still(i, 2), still(i, 3));
    const to = Math.min(TAIL, from + length * (0.6 + 0.4 * grown));
    const y = baseAt(from) + (over ? 0.05 + 0.05 * still(i, 4) : -0.03 - 0.12 * still(i, 4)) + 0.01 * wave(seconds, 800, still(i, 5));
    const there = smooth(0.25, 0.6, 0.5 + 0.5 * wave(seconds, 1300 + 900 * still(i, 6), still(i, 7)));
    const shown = i <= 5 ? there * grown : 0;
    out.ends[i].set(from, to, y, (baseAt(to) - baseAt(from)) * 0.9);
    out.blades[i].set(-sag * (0.4 + still(i, 8)), (0.008 + 0.014 * still(i, 9)) * shown, 0.35 + 0.3 * still(i, 10), 0.35 + 0.35 * still(i, 11));
  }
  return out;
}

/** High wisps: blades side by side along the wind, each with its own slight bend, and gaps cut between them. */
export function wispShape(out: CloudShape, seed: number, seconds: number, age: number, near = 0) {
  const rnd = (i: number, n = 0) => cellHash(seed, i, n, 9);
  const { grown, melted } = cloudLife(age, near);
  for (const puff of out.puffs) puff.set(0, 0, 0, 0);
  out.base.set(-9, 0, 0, melted);
  const root = -0.1 + 0.2 * rnd(0), climb = (rnd(1) - 0.5) * 0.1, bow = (rnd(2) - 0.5) * 0.16;
  for (let i = 0; i < STROKES; i++) {
    const gap = i >= STROKES - 2;
    const spread = (rnd(i, 1) - 0.5);
    const slide = 0.07 * wave(seconds, 1600 + 1500 * rnd(i, 2), rnd(i, 3));
    const from = i === 0 ? -0.98 : -0.9 + 0.95 * rnd(i, 4) + slide;
    const to = i === 0 ? 0.92 + slide : Math.min(0.97, from + (0.55 + 0.75 * rnd(i, 5)) * (0.5 + 0.5 * grown) + slide);
    const s = (from + 1) / 2;
    const y = root + climb * s + spread * (gap ? 0.12 : 0.42);
    out.ends[i].set(from, to, y, climb * (to - from) / 2 + spread * 0.05 + 0.02 * wave(seconds, 1900, rnd(i, 6)));
    const width = i === 0 ? 0.085 : gap ? 0.018 + 0.016 * rnd(i, 7) : 0.016 + 0.045 * rnd(i, 7);
    out.blades[i].set(
      bow + 0.06 * (rnd(i, 8) - 0.5) + 0.03 * wave(seconds, 1400 + 900 * rnd(i, 9), rnd(i, 10)),
      width * (0.25 + 0.75 * grown) * (1 - 0.8 * smooth(0.6 * rnd(i, 15), 0.4 + 0.6 * rnd(i, 15), melted)) * (1 + 0.2 * wave(seconds, 1000 + 700 * rnd(i, 11), rnd(i, 12))),
      0.2 + 0.3 * rnd(i, 13),
      gap ? -1 : 0.55 + 0.45 * rnd(i, 14),
    );
  }
  return out;
}
