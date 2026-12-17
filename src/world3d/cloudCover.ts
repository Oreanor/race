// How cloudy the sky is at a place: by its real weather when that is known (cloudWeather.ts),
// else by rules that follow the climate. Two layers are counted apart: `low` heaps (cumulus)
// and `high` wisps (cirrus), 0 … 1 each. The same for every player at the same place and moment.

import { mercatorX, mercatorY } from './mercator.ts';

export type CloudCover = { low: number; high: number };

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const bell = (d: number) => Math.exp(-d * d);

/**
 * Where the sky is clearer (−) or cloudier (+) than elsewhere at that latitude: middle (lng, lat),
 * half sizes in degrees, how much.
 */
const REGIONS: [lng: number, lat: number, across: number, up: number, more: number][] = [
  // the deserts
  [5, 24, 24, 9, -0.34], [30, 25, 12, 8, -0.34], [46, 24, 13, 9, -0.3], [60, 31, 12, 8, -0.2], [72, 27, 6, 5, -0.12],
  [-112, 33, 10, 7, -0.28], [-70, -23, 5, 8, -0.36], [16, -23, 7, 7, -0.28], [132, -25, 16, 8, -0.26], [100, 42, 18, 6, -0.2],
  // dry-summer coasts (summer itself is dealt with below)
  [14, 38, 20, 5, -0.08],
  // the wet ones: rain forests, the rainy north-west coasts, the Sichuan basin
  [-62, -3, 13, 9, 0.14], [20, 0, 11, 7, 0.14], [113, 1, 20, 9, 0.16], [-4, 56, 14, 8, 0.12], [10, 62, 9, 7, 0.12],
  [-128, 52, 10, 8, 0.16], [105, 29, 6, 4, 0.26], [-73, -48, 6, 8, 0.2],
];

/** The mean cloudiness of a place in the course of its year, 0 … 1. */
export function climateCover(lat: number, lng: number, date: Date) {
  const day = (date.getTime() - Date.UTC(date.getUTCFullYear(), 0, 1)) / 86400000;
  /** 1 at the northern midsummer, −1 at midwinter */
  const north = Math.cos((day - 190) / 365.25 * 2 * Math.PI);
  // the belt of tropical rain follows the sun, and the dry belts on both sides of it too
  const belt = lat - 8 * north;
  const away = Math.abs(belt);
  let cover = 0.46 + 0.22 * bell(belt / 11) - 0.2 * bell((away - 25) / 10) + 0.18 * bell((away - 58) / 16);
  // in the middle latitudes winter is the grey season
  const winter = -north * Math.sign(lat);
  cover += 0.1 * winter * bell((Math.abs(lat) - 48) / 14);
  // the Mediterranean and California dry up in summer; the Indian monsoon comes with it
  cover += 0.16 * winter * (bell((lng - 15) / 24) * bell((lat - 39) / 6) + bell((lng + 121) / 6) * bell((lat - 37) / 6));
  cover -= 0.28 * winter * bell((lng - 82) / 14) * bell((lat - 20) / 9);
  for (const [x, y, across, up, more] of REGIONS) {
    const dx = ((lng - x + 540) % 360) - 180;
    cover += more * bell(dx / across) * bell((lat - y) / up);
  }
  return Math.min(0.85, Math.max(0.06, cover));
}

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

/**
 * The sky by the rules alone: the climate, and over it fair and foul spells (~900 km across, a day or
 * two long, carried east) and the day's round: heaps grow toward the afternoon and melt by night.
 */
export function ruledCover(lat: number, lng: number, date: Date): CloudCover {
  const mean = climateCover(lat, lng, date);
  const days = date.getTime() / 86400000;
  const x = mercatorX(lng) / 900000 - days * 0.9, y = mercatorY(lat) / 900000;
  // (the mean of eight corners keeps to the middle: spread it out again)
  const spell = (salt: number) => clamp01(0.5 + (smoothNoise(x, y, days / 1.6, salt) - 0.5) * 2.1);
  // a steady climate has steady skies; in between it is now this, now that
  const swing = 0.25 + 1.5 * mean * (1 - mean) * 1.6;
  const hour = ((date.getTime() / 3600000 + lng / 15) % 24 + 24) % 24;
  const heat = Math.cos((hour - 15) / 24 * 2 * Math.PI);
  return {
    low: clamp01(mean + (spell(11) - 0.5) * swing + 0.1 * heat),
    high: clamp01(0.25 + 0.5 * mean + (spell(23) - 0.5) * 0.8),
  };
}

/** Real weather as the forecast gives it: shares of the sky covered at three heights, 0 … 100. */
export type WeatherReport = { low: number; mid: number; high: number };
export function reportedCover(report: WeatherReport): CloudCover {
  return { low: clamp01(Math.max(report.low, report.mid * 0.7) / 100), high: clamp01(Math.max(report.high, report.mid * 0.6) / 100) };
}

/**
 * The share of places in each layer that hold a cloud, at mercator metres and a moment of the clouds'
 * clock. Never a bare sky, never a closed one: the sun and the blue always show between. A fair day has
 * a few heaps now, and an hour or two later none at all, only the pale wisps high up.
 */
export function cloudDensity(cover: CloudCover, x: number, y: number, seconds: number): CloudCover {
  const heaps = clamp01((smoothNoise(x / 90000, y / 90000, seconds / 8000, 41) - 0.36) / 0.2);
  return { low: 0.2 * heaps * (1 - clamp01(cover.low)) + 0.9 * clamp01(cover.low), high: 0.28 + 0.5 * clamp01(cover.high) };
}
