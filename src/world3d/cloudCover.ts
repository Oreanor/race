// How cloudy the sky is: by chance, from none at all to the most there may be. Two layers are counted
// apart: `low` heaps (cumulus) and `high` wisps (cirrus). The chance hangs on the place and the clock
// alone, so every player sees the same sky.

export type CloudCover = { low: number; high: number };

/** A number in [0, 1) for a cell of a grid: the same on every machine. */
export function cellHash(x: number, y: number, z: number, salt: number) {
  let h = Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul(y | 0, 0x165667b1) ^ Math.imul(z | 0, 0x9e3779b1) ^ Math.imul(salt | 0, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

/** Smooth chance in three directions, 0 … 1, the same on every machine. */
export function smoothNoise(x: number, y: number, z: number, salt: number) {
  const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z);
  const ease = (f: number) => f * f * (3 - 2 * f);
  const u = ease(x - i), v = ease(y - j), w = ease(z - k);
  let sum = 0;
  for (let c = 0; c < 8; c++) {
    const a = c & 1, b = (c >> 1) & 1, d = c >> 2;
    sum += cellHash(i + a, j + b, k + d, salt) * (a ? u : 1 - u) * (b ? v : 1 - v) * (d ? w : 1 - w);
  }
  return sum;
}

/** How far one has to go, mercator metres, and how long to wait, seconds, for another sky. */
const SPELL_M = 90000;
const SPELL_S = 8000;

/** How much of each layer there is at a place (mercator metres) and a moment of the clouds' clock: 0 none … 1 the most. */
export function cloudCover(x: number, y: number, seconds: number): CloudCover {
  // (the mean of eight corners keeps to the middle: spread out, any amount is about as likely, none at all too)
  const chance = (salt: number) => Math.min(1, Math.max(0, 0.5 + (smoothNoise(x / SPELL_M, y / SPELL_M, seconds / SPELL_S, salt) - 0.5) * 2.1));
  return { low: chance(11), high: chance(23) };
}
