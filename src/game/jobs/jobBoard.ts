import { latFromMercator, lngFromMercator, tileCorner, tileSpan } from '@/world3d/mercator';
import { missionRoadSpot } from '../missionPopulation.ts';
import { metersBetween, type Position } from '../VehicleController.ts';
import type { MapFeature } from '../WaterCollisionController.ts';

/**
 * The special cars' jobs stand in the world for good, like the missions: every tile has its
 * sixteen cells, each with one job of a kind, the same for everybody. Nobody offers them now
 * and then; a player sees those of their own car, and one taken is gone for everybody.
 */
export const JOB_KINDS = ['fire', 'taxi', 'ambulance', 'tour', 'impound', 'wanted'] as const;
export type JobKind = (typeof JOB_KINDS)[number];

/** A job's place: its id (as the server knows it), where it stands, and the seed of all its details. */
export type JobSpot = { id: string; kind: JobKind; position: Position; seed: number };

/** The kind of a tile cell's job: from the tile and the cell alone, all kinds equally often. */
export function jobKind(x: number, y: number, slot: number): JobKind {
  return JOB_KINDS[jobSeed(x, y, slot) % JOB_KINDS.length];
}

/** A cell's seed, apart from the missions' own (they share the cells). */
export function jobSeed(x: number, y: number, slot: number) {
  let h = Math.imul(x ^ 0x6a09e667, 0x27d4eb2d) ^ Math.imul(y ^ 0x3c6ef372, 0x165667b1) ^ Math.imul(slot + 17, 0x9e3779b1);
  h = Math.imul(h ^ h >>> 15, 0x85ebca6b);
  h = Math.imul(h ^ h >>> 13, 0xc2b2ae35);
  return (h ^ h >>> 16) >>> 0;
}

const spotsByRoads = new WeakMap<readonly MapFeature[], JobSpot[]>();

/**
 * A tile's jobs, on its roads. Each is sought in its cell's south-west quarter, not round the
 * middle, so it does not land on the road spot of the cell's mission. A cell without a road there has none.
 */
export function tileJobs(tile: string, roads: readonly MapFeature[]): JobSpot[] {
  const cached = spotsByRoads.get(roads);
  if (cached) return cached;
  const [z, x, y] = tile.split('/').map(Number);
  const [cornerX, cornerY] = tileCorner({ z, x, y }), span = tileSpan(z);
  const west = lngFromMercator(cornerX), east = lngFromMercator(cornerX + span);
  const north = latFromMercator(cornerY), south = latFromMercator(cornerY - span);
  const cellWidth = (east - west) / 4, cellHeight = (north - south) / 4;
  const out: JobSpot[] = [];
  for (let slot = 0; slot < 16; slot++) {
    const at: Position = [west + (slot % 4) * cellWidth + cellWidth * 0.25, south + Math.floor(slot / 4) * cellHeight + cellHeight * 0.25];
    const radius = metersBetween(at, [at[0] + cellWidth * 0.25, at[1] + cellHeight * 0.25]);
    const spot = missionRoadSpot(roads, at, radius, ([lng, lat]) =>
      lng >= at[0] - cellWidth * 0.25 && lng < at[0] + cellWidth * 0.25 && lat >= at[1] - cellHeight * 0.25 && lat < at[1] + cellHeight * 0.25);
    if (!spot) continue;
    const kind = jobKind(x, y, slot);
    out.push({ id: `m:${kind}:${tile}:${slot}`, kind, position: spot, seed: jobSeed(x, y, slot) });
  }
  spotsByRoads.set(roads, out);
  return out;
}

/** A seeded number in [0, 1) for the n-th detail of a job (its drop-off, its victims, its car). */
export function jobRandom(seed: number, n: number) {
  let h = Math.imul(seed ^ Math.imul(n + 1, 0x9e3779b1), 0x85ebca6b);
  h = Math.imul(h ^ h >>> 13, 0xc2b2ae35);
  return ((h ^ h >>> 16) >>> 0) / 2 ** 32;
}

/** What a job needs from the board. */
export type JobHooks = {
  /** the nearest free job of this kind, the first that `fits` (none round here: null) */
  nextJob: (fits?: (job: JobSpot) => boolean) => JobSpot | null;
  /** we take it: out of the game for everybody, for good (somebody quicker: the job is called off) */
  take: (job: JobSpot, start: () => void) => void;
  /** we pass on it: it stays for everybody, and is not put to us again till we have driven off */
  pass: (job: JobSpot) => void;
};
