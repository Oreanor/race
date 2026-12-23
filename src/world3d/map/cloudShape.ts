import * as THREE from 'three';
import { cellHash } from '../cloudCover.ts';

// One cloud as a drawing: large round heads over a base that runs out into a sharp tail, with foam of
// small curls along their edge, or a fan of wisps. It is worked out anew for every moment, so nothing is
// stretched as a whole: each head and curl breathes and shifts at its own pace, and each wisp slides and
// bends. The painter (clouds.ts) draws what stands here into a picture.
//
// The drawing is 2 wide and 1 high: x −1 … 1 (the tail to the right), y −½ … ½.

/** the large arcs along the underside, the last in the list */
export const FOOT = 6;
export const PUFFS = 22 + FOOT;
export const STROKES = 8;
/** the large heads, the first in the list: they give the cloud its outline; the rest are the curls along it */
export const CORE = 6;
/** so many puffs lie beside the pile on either side, each smaller than the last */
export const BESIDE = 3;
/** the outline the curls are strung on: x, y, how far along */
const STEPS = 40, PATH = Array.from({ length: STEPS + 1 }, () => new THREE.Vector3());
/** how far a tail runs on behind the last curl: a short one, a long thin tail read as a high wisp crossing in front */
const TAIL = 0.2;

/** What is drawn. A puff: x, y, radius, how high its middle is over the base. A stroke: a blade from `ends.x` to `ends.y`, see strokeAt in clouds.ts. */
export type CloudShape = {
  puffs: THREE.Vector4[];
  /** x from, x to, y at the start, how much it climbs to its end (a heap's second: x 0 a round pile … 1 drawn out into a tail, y and z how far its puffs reach to the left and right) */
  ends: THREE.Vector4[];
  /** bend, half width, where it is widest (0 … 1), opacity (< 0: cut out of the others; a heap's first, its body: how clearly its tones are told apart) */
  blades: THREE.Vector4[];
  /** the base line: y at x −1, its climb to x 1, its sag (wisps: nothing, the sway they share and where it starts); w: how far the cloud has melted, 0 … 1 */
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

/** A heap: `seconds` is the sky's clock, `age` 0 … 1 its life, `tall` 0 … 1 a flat bank or a tower, `near` 0 … 1 how far it has melted for coming close, `strength` 0 … 1 how solid it stands in the sky. */
export function heapShape(out: CloudShape, seed: number, seconds: number, age: number, tall: number, near = 0, strength = 1) {
  const rnd = (i: number, n = 0) => cellHash(seed, i, n, 5);
  const { grown, melted } = cloudLife(age, near);
  const peak = -0.12 + 0.18 * rnd(1);
  // A cumulus is a pile: the vapour turns to drops at one height, so its foot is level, and it swells
  // up and to both sides. Only a few are drawn out by the wind into a tail, and one that melts. (With a
  // tip at either end every one of them was a spindle.)
  const drawn = Math.max(rnd(14) < 0.22 ? 0.6 + 0.4 * rnd(15) : 0, 0.7 * smooth(0.15, 0.9, melted));
  const back = peak - 0.38 - 0.08 * rnd(16), front = peak + THREE.MathUtils.lerp(0.44 + 0.1 * rnd(17), 0.58, drawn);
  const height = (0.2 + 0.28 * tall) * (0.45 + 0.55 * grown) * (1 - 0.45 * melted);
  // Only a solid cloud has its tones: in a pale one they go first, and it thins out as one body with a
  // billowing edge
  const firm = 0.2 + 0.8 * smooth(0.3, 0.7, strength) * (1 - smooth(0.35, 0.95, melted));
  const drop = -(0.05 + 0.12 * rnd(2)) * (0.15 + 0.6 * drawn), sag = 0.012 + 0.04 * drawn;
  out.base.set(-0.16, drop, -sag, melted);
  const baseAt = (x: number) => { const s = (x + 1) / 2; return -0.16 + drop * s - sag * 4 * s * (1 - s); };
  /** the height of the cloud's outline over its base: steep at both sides, or with a shoulder before it runs out along the tail */
  const top = (x: number) => {
    if (x < peak) return height * Math.max(0, 1 - ((peak - x) / (peak - back)) ** 3);
    const s = Math.min(1, (x - peak) / (front - peak));
    return height * (1 - s ** (3 - 1.1 * drawn)) * (1 - (0.12 + 0.23 * drawn) * s);
  };

  for (let i = 0; i < CORE; i++) {
    const puff = out.puffs[i];
    // each melts at its own time, but near the others: the last one up was a ball on a stalk
    const left = 1 - smooth(0.05 + 0.2 * rnd(i, 11), 0.75 + 0.2 * rnd(i, 11), melted);
    const u = (i + 0.5) / CORE;
    const x = back + 0.08 + (front - back - 0.16) * u + 0.05 * (rnd(i, 1) - 0.5) + 0.018 * wave(seconds, 700 + 500 * rnd(i, 2), rnd(i, 3));
    // no two of a height, and wide enough to reach the next one: in a flat bank they are shallow
    // domes (the base cuts them), not a row of balls on stalks
    // (a tower less uneven, or it is a mountain)
    const t = top(x) * (1 + (0.48 - 0.24 * tall) * (rnd(i, 12) - 0.55));
    const r = Math.min(0.2, Math.max(t * (0.5 + 0.14 * rnd(i, 4)), 0.095 + 0.035 * rnd(i, 4))) * (1 + 0.1 * wave(seconds, 420 + 380 * rnd(i, 5), rnd(i, 6)));
    // melting it sinks into the body: shrunk where it stood, the cloud fell apart into balls
    puff.set(x, baseAt(x) + t * (0.9 + 0.14 * wave(seconds, 600 + 400 * rnd(i, 7), rnd(i, 8)) - 0.3 * (1 - left)) - r, r, 0);
  }

  // Beside the pile, down on the foot, lie smaller puffs and still smaller ones, the last of them small
  // but round: without them the pile was a loaf, and run out to a point it was a spindle
  const first = CORE + BESIDE, last = PUFFS - FOOT - BESIDE;
  // (melting, they draw back into the pile before the rest: torn off it they were three dots in the sky)
  const kept = 1 - 0.8 * smooth(0.1, 0.7, melted);
  let ahead = front;
  for (const side of [-1, 1]) {
    const own = side < 0 ? 0 : 1, less = 0.6 + 0.2 * rnd(20, own), many = 1 + Math.floor(BESIDE * rnd(22, own));
    let x = side < 0 ? back : front, r = 0;
    for (let k = 0; k < BESIDE; k++) {
      const i = side < 0 ? first - 1 - k : last + k, before = r;
      // (no two sides alike: those over the number lie inside the last one)
      if (k >= many) { out.puffs[i].copy(out.puffs[i + -side]).z *= 0.9; continue; }
      r = kept * Math.max(0.026, Math.min(0.105, height * (0.27 + 0.13 * rnd(21, own))) * (1 - 0.35 * drawn * own) * less ** k) * (1 + 0.1 * wave(seconds, 420 + 420 * rnd(i, 7), rnd(i, 8)));
      x += side * (k ? 0.78 * (before + r) : 0.3 * r);
      out.puffs[i].set(x, baseAt(x) + r * (0.25 + 0.25 * rnd(i, 4)), r, 0);
    }
    if (own) ahead = x;
  }

  // The edge is foam: curls side by side all along the outline, every one bulging out, with only a
  // narrow fold between two. (Fewer of them, or melted together, left smooth dents, and no cloud has
  // those.) They are strung on the outline of the large heads by its length, closer where they are
  // smaller, so there is never a gap; each breathes and shifts at its own pace. They go down to the foot on
  // both sides.
  const from = back + 0.015, to = front - 0.015, size = (x: number) => 0.5 + 0.5 * smooth(0.05, 0.6, top(x) / height);
  let length = 0;
  for (let i = 0; i <= STEPS; i++) {
    const x = from + (to - from) * i / STEPS;
    let y = baseAt(x) + 0.5 * top(x);
    for (let j = 0; j < CORE; j++) { const { x: at, y: middle, z: r } = out.puffs[j]; y = Math.max(y, middle + r * (1 - ((x - at) / r) ** 2)); }
    if (i) length += Math.hypot(x - PATH[i - 1].x, y - PATH[i - 1].y) / size(x);
    PATH[i].set(x, y, length);
  }
  const step = length / (last - first);
  for (let i = first, k = 1; i < last; i++) {
    const at = (i - first + 0.5 + 0.22 * (rnd(i, 9) - 0.5) + 0.1 * wave(seconds, 900 + 700 * rnd(i, 5), rnd(i, 6))) * step;
    while (k < STEPS && PATH[k].z < at) k++;
    const a = PATH[k - 1], b = PATH[k], f = (at - a.z) / Math.max(b.z - a.z, 1e-6);
    // the slope there, going over smoothly from one piece of the outline to the next
    const slope = (j: number) => { const l = PATH[Math.max(0, j - 1)], n = PATH[Math.min(STEPS, j + 1)]; return (n.y - l.y) / (n.x - l.x); };
    const turn = Math.atan(slope(k - 1) + (slope(k) - slope(k - 1)) * f);
    const x = a.x + (b.x - a.x) * f, y = a.y + (b.y - a.y) * f;
    const r = Math.min(0.13, 0.035 + 0.4 * height, step * size(x) * (0.7 + 0.4 * rnd(i, 10)) * (1 + 0.13 * wave(seconds, 420 + 420 * rnd(i, 7), rnd(i, 8))));
    // (half of it out of the outline)
    const deep = r * (0.35 + 0.25 * rnd(i, 4));
    const curl = out.puffs[i].set(x + Math.sin(turn) * deep, y - Math.cos(turn) * deep, r, 0), before = out.puffs[i - 1];
    // (it reaches well into the one before it, whatever the outline does between them: only touching,
    // two of them left a slit down to the foot)
    const apart = Math.hypot(curl.x - before.x, curl.y - before.y);
    curl.z = Math.max(r, apart * 1.06 - before.z, Math.min(r * 1.4, apart * 1.5 - before.z));
    if (i === last - 1) { const next = out.puffs[last]; curl.z = Math.max(curl.z, Math.hypot(curl.x - next.x, curl.y - next.y) * 1.06 - next.z); }
  }
  // The underside is level as a whole, but not cut: a few wide arcs of large circles lie along it from
  // one end puff to the other, a low wave. (Round curls made a fringe of balls there.)
  const left = out.puffs[CORE].x, right = out.puffs[PUFFS - FOOT - 1].x;
  let sum = 0, done = 0, x = left;
  for (let i = 0; i < FOOT; i++) sum += 0.7 + 0.6 * rnd(i, 23);
  for (let i = 0; i < FOOT; i++) {
    done += 0.7 + 0.6 * rnd(i, 23);
    // (the joints shift, so two arcs always meet)
    const to = left + (right - left) * done / sum + (i < FOOT - 1 ? 0.008 * wave(seconds, 900 + 700 * rnd(i, 26), rnd(i, 27)) : 0);
    const half = (to - x) / 2, middle = x + half, hang = half * (0.24 + 0.12 * rnd(i, 28)), r = (half * half + hang * hang) / (2 * hang);
    out.puffs[PUFFS - FOOT + i].set(middle, baseAt(middle) - hang + r, r, 0);
    x = to;
  }

  // (the painter draws the outline again for the blue and for the shade, let down toward the base)
  for (let i = 0; i < PUFFS - FOOT; i++) { const puff = out.puffs[i]; puff.w = puff.y - baseAt(puff.x); }

  // the body, from behind the heads to the tip of the tail: a hill as wide as the cloud, highest under
  // the peak, so that every head swells out of it and none sits on it like a ball
  const thick = height * 0.35;
  // (in a pile both its tips are hidden behind the curls)
  const start = back + 0.03, end = THREE.MathUtils.lerp(front - 0.03, Math.min(0.94, ahead + TAIL), drawn) + 0.03 * drawn * wave(seconds, 1500, rnd(4)), reach = (end - start) / 2;
  // (along the base: its climb and sag over the body's own length)
  out.ends[0].set(start, end, baseAt(start), baseAt(end) - baseAt(start) + 0.01);
  out.blades[0].set(-sag * 4 * reach * reach + thick * 2.6, thick, (peak - start) / (end - start), firm);
  const l = out.puffs[CORE], e = out.puffs[PUFFS - FOOT - 1];
  out.ends[1].set(drawn, l.x - l.z, e.x + e.z, 0);
  return out;
}

/** High wisps: blades side by side along the wind, each with its own slight bend, and gaps cut between them. */
export function wispShape(out: CloudShape, seed: number, seconds: number, age: number, near = 0) {
  const rnd = (i: number, n = 0) => cellHash(seed, i, n, 9);
  const { grown, melted } = cloudLife(age, near);
  for (const puff of out.puffs) puff.set(0, 0, 0, 0);
  // one sway for all of them: each bent its own way they ran into one another
  out.base.set(0, 0.03 + 0.05 * rnd(1), Math.PI * 2 * rnd(2) + 0.5 * wave(seconds, 2600, rnd(16)), melted);
  const root = -0.1 + 0.2 * rnd(0);
  for (let i = 0; i < STROKES; i++) {
    const gap = i >= STROKES - 2;
    const spread = (rnd(i, 1) - 0.5);
    const slide = 0.07 * wave(seconds, 1600 + 1500 * rnd(i, 2), rnd(i, 3));
    const from = i === 0 ? -0.98 : -0.9 + 0.95 * rnd(i, 4) + slide;
    const to = i === 0 ? 0.92 + slide : Math.min(0.97, from + (0.55 + 0.75 * rnd(i, 5)) * (0.5 + 0.5 * grown) + slide);
    out.ends[i].set(from, to, root + spread * (gap ? 0.12 : 0.42), spread * 0.05 + 0.01 * wave(seconds, 1900, rnd(i, 6)));
    const width = i === 0 ? 0.085 : gap ? 0.018 + 0.016 * rnd(i, 7) : 0.016 + 0.045 * rnd(i, 7);
    out.blades[i].set(
      0.04 * (rnd(i, 8) - 0.5) + 0.015 * wave(seconds, 1400 + 900 * rnd(i, 9), rnd(i, 10)),
      width * (0.25 + 0.75 * grown) * (1 - 0.8 * smooth(0.6 * rnd(i, 15), 0.4 + 0.6 * rnd(i, 15), melted)) * (1 + 0.2 * wave(seconds, 1000 + 700 * rnd(i, 11), rnd(i, 12))),
      0.2 + 0.3 * rnd(i, 13),
      gap ? -1 : 0.55 + 0.45 * rnd(i, 14),
    );
  }
  return out;
}
