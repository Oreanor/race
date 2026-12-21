import { METERS_PER_DEGREE, metersBetween, type Position } from './VehicleController.ts';
import type { MapFeature } from './WaterCollisionController.ts';

export type MissionBounds = { west: number; south: number; east: number; north: number };

/** Sixteen evenly spaced search areas within one tile. */
export function missionAreas(bounds: MissionBounds) {
  const dx = (bounds.east - bounds.west) / 4, dy = (bounds.north - bounds.south) / 4;
  const width = dx * METERS_PER_DEGREE * Math.cos((bounds.north + bounds.south) * Math.PI / 360);
  const height = dy * METERS_PER_DEGREE;
  return Array.from({ length: 16 }, (_, i) => ({
    at: [bounds.west + (i % 4 + 0.5) * dx, bounds.south + (Math.floor(i / 4) + 0.5) * dy] as Position,
    radius: Math.hypot(width, height) * 0.65,
    gap: Math.max(75, Math.min(width, height) * 0.32),
  }));
}

const roads = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor', 'service', 'track']);

// WorldTiles returns the same immutable array until the tile is replaced.
// Group consecutive segments for quick bounding box rejection.
type RoadRun = MissionBounds & { line: Position[]; start: number; end: number };
const runsByTile = new WeakMap<readonly MapFeature[], RoadRun[]>();

function roadRuns(features: readonly MapFeature[]) {
  const cached = runsByTile.get(features);
  if (cached) return cached;
  const runs: RoadRun[] = [];
  for (const feature of features) {
    if (!roads.has(String(feature.properties?.class ?? '')) || feature.properties?.brunnel === 'tunnel') continue;
    const lines = feature.geometry.type === 'LineString' ? [feature.geometry.coordinates]
      : feature.geometry.type === 'MultiLineString' ? feature.geometry.coordinates : [];
    for (const line of lines as Position[][]) for (let start = 1; start < line.length; start += 8) {
      const end = Math.min(line.length, start + 8);
      let [west, south] = line[start - 1], east = west, north = south;
      for (let i = start; i < end; i++) {
        const [x, y] = line[i];
        west = Math.min(west, x); south = Math.min(south, y);
        east = Math.max(east, x); north = Math.max(north, y);
      }
      runs.push({ line, start, end, west, south, east, north });
    }
  }
  runsByTile.set(features, runs);
  return runs;
}

/** Project onto an actual loaded road, never onto an invented off-road ring. */
export function missionRoadSpot(features: Iterable<MapFeature>, at: Position, radius: number, allowed: (p: Position) => boolean) {
  return missionRoadSpotInTiles([Array.isArray(features) ? features : [...features]], at, radius, allowed);
}

export function missionRoadSpotInTiles(tiles: readonly (readonly MapFeature[])[], at: Position, radius: number, allowed: (p: Position) => boolean) {
  const sx = METERS_PER_DEGREE * Math.cos(at[1] * Math.PI / 180), sy = METERS_PER_DEGREE;
  const west = at[0] - radius / sx, east = at[0] + radius / sx;
  const south = at[1] - radius / sy, north = at[1] + radius / sy;
  let best: Position | null = null, distance = radius * radius;
  for (const tile of tiles) for (const run of roadRuns(tile)) {
    if (run.west > east || run.east < west || run.south > north || run.north < south) continue;
    const line = run.line;
    for (let i = run.start; i < run.end; i++) {
      const a = line[i - 1], b = line[i];
      const ax = (a[0] - at[0]) * sx, ay = (a[1] - at[1]) * sy;
      const bx = (b[0] - at[0]) * sx, by = (b[1] - at[1]) * sy;
      if (Math.min(ax, bx) > radius || Math.max(ax, bx) < -radius || Math.min(ay, by) > radius || Math.max(ay, by) < -radius) continue;
      const dx = bx - ax, dy = by - ay;
      const u = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
      const x = ax + dx * u, y = ay + dy * u, d = x * x + y * y;
      if (d > distance || d === distance && !best) continue;
      const p: Position = [at[0] + x / sx, at[1] + y / sy];
      // Equidistant roads on a tile seam cannot depend on load order.
      if (d === distance && best && (p[0] > best[0] || p[0] === best[0] && p[1] >= best[1])) continue;
      if (!allowed(p)) continue;
      best = p; distance = d;
    }
  }
  return best;
}

export function nearestOfEachKind<T extends { kind: string; position: Position }>(items: readonly T[], at: Position): T[] {
  const nearest = new Map<string, { item: T; distance: number }>();
  for (const item of items) {
    const distance = metersBetween(at, item.position);
    if (distance < (nearest.get(item.kind)?.distance ?? Infinity)) nearest.set(item.kind, { item, distance });
  }
  return [...nearest.values()].map(n => n.item);
}
