import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import { mercatorX, mercatorY, tileAt, tileCorner, tileSpan, type LngLat, type TileId } from '../mercator.ts';
import { tileTemplate } from '../tiles/tileSource.ts';

// How much the towns light up the night sky here: from the real cities, towns and villages
// around (the `place` layer of overview tiles, the same server the streets come from). In the
// middle of a metropolis only the brightest stars are left; a couple of hours out, all of them.

/** A town as a lamp: where (mercator metres), how bright the sky over its middle is (× a wild sky), its size (m). */
export type TownLight = { x: number; y: number; peak: number; radius: number };

/** One overview tile is ~120 km across in the middle latitudes. */
const ZOOM = 8;
/** towns this far over the edge of the tile still count */
const REACH_M = 45000;
/** tiles kept */
const KEEP = 24;

/** People, roughly, by the rank the map gives a city (1: New York, Tokyo). */
const CITY_PEOPLE = [12e6, 12e6, 6e6, 3e6, 1.6e6, 8e5, 5e5, 3e5, 2.2e5, 1.6e5];
export function townLight(kind: string, rank: number, x: number, y: number): TownLight | null {
  const people = kind === 'city' ? CITY_PEOPLE[Math.max(0, Math.round(rank))] ?? 1.2e5
    : kind === 'town' ? 30000 : kind === 'village' ? 2500 : 0;
  if (!people) return null;
  const size = people / 1e7;
  return { x, y, peak: 40 * size ** 0.45, radius: 22000 * size ** 0.42 };
}

/** The towns' light in the sky at a place, in wild night skies (0: none, ~40: the middle of a metropolis). */
export function townGlow(at: LngLat, towns: Iterable<TownLight>) {
  const x = mercatorX(at[0]), y = mercatorY(at[1]), scale = Math.cos(at[1] * Math.PI / 180);
  let sum = 0;
  for (const town of towns) {
    const d = Math.hypot(town.x - x, town.y - y) * scale / town.radius;
    // Walker's law away from the town (the glow falls as d^-2.5), level inside it
    sum += town.peak * (1 + d * d) ** -1.25;
  }
  return sum;
}

/**
 * All the light in the sky at a place: the houses right around (per km², WorldTiles.housesAround),
 * which change as you drive out of a village, and the glow of the towns over the horizon, so that
 * a park in the middle of a metropolis is not a wild place. A little kinder than the real sky where
 * few houses stand: a village (a few hundred) lights next to nothing, and the towns' glow over it
 * counts a tenth, the whole only where the houses are a city's (thousands). Further out from the
 * towns the sky is wild indeed.
 */
export function skyGlow(houses: number, towns: number) {
  const built = 1 - Math.exp(-((Math.max(0, houses) / 2500) ** 1.5));
  return 14 * built + 0.6 * towns * (0.1 + 0.9 * built);
}

/** The faintest star the eye still finds under that much light in the sky. */
export function faintestStar(glow: number) {
  // (a little past the real 6.5 under a wild sky, so the faint ones are not all at its very edge)
  return 7.2 - 2.1 * Math.log10(1 + Math.max(0, glow));
}

function readTowns(bytes: ArrayBuffer, tile: TileId): TownLight[] {
  const layer = new VectorTile(new PbfReader(bytes)).layers.place;
  const out: TownLight[] = [];
  if (!layer) return out;
  const [west, north] = tileCorner(tile), step = tileSpan(tile.z) / layer.extent;
  for (let i = 0; i < layer.length; i++) {
    const feature = layer.feature(i);
    const point = feature.loadGeometry()[0]?.[0];
    // (a tile's margin repeats its neighbour's towns)
    if (!point || point.x < 0 || point.y < 0 || point.x >= layer.extent || point.y >= layer.extent) continue;
    const town = townLight(String(feature.properties.class), Number(feature.properties.rank) || 10, west + point.x * step, north - point.y * step);
    if (town) out.push(town);
  }
  return out;
}

export class CityGlow {
  private tiles = new Map<string, { towns: TownLight[] | null; retryAt: number }>();
  /** a suburb until the towns are known */
  private last = 6;
  private asked = { at: -Infinity, lng: 0, lat: 0 };
  private disposed = false;

  private onLoad: () => void;
  private load: (tile: TileId) => Promise<ArrayBuffer>;

  constructor(onLoad: () => void, load: (tile: TileId) => Promise<ArrayBuffer> = fetchTile) {
    this.onLoad = onLoad;
    this.load = load;
  }

  /** The glow here; fetches the towns around when they are not known yet. Cheap to ask each frame. */
  at(place: LngLat, now = performance.now()) {
    if (now - this.asked.at < 1000 && Math.abs(place[0] - this.asked.lng) + Math.abs(place[1] - this.asked.lat) < 0.005) return this.last;
    this.asked = { at: now, lng: place[0], lat: place[1] };
    const up = REACH_M / 111320, across = up / Math.max(0.1, Math.cos(place[1] * Math.PI / 180));
    const a = tileAt(place[0] - across, Math.min(85, place[1] + up), ZOOM), b = tileAt(place[0] + across, Math.max(-85, place[1] - up), ZOOM);
    const known: TownLight[] = [];
    let complete = true;
    for (let x = a.x; x <= b.x; x++) for (let y = a.y; y <= b.y; y++) {
      const key = `${x}/${y}`, held = this.tiles.get(key);
      if (held?.towns) { known.push(...held.towns); continue; }
      complete = false;
      if (!held || now > held.retryAt) void this.fetch({ z: ZOOM, x, y }, key, now);
    }
    // what is known of a part of the neighbourhood would read as a darker place than it is
    if (complete) this.last = townGlow(place, known);
    return this.last;
  }

  private async fetch(tile: TileId, key: string, now: number) {
    this.tiles.set(key, { towns: null, retryAt: now + 30000 });
    try {
      const towns = readTowns(await this.load(tile), tile);
      if (this.disposed) return;
      this.tiles.delete(key);
      this.tiles.set(key, { towns, retryAt: 0 });
      for (const old of this.tiles.keys()) { if (this.tiles.size <= KEEP) break; this.tiles.delete(old); }
      this.asked.at = -Infinity;
      this.onLoad();
    } catch { /* offline: asked again in half a minute, the sky stays a suburb's */ }
  }

  dispose() { this.disposed = true; this.tiles.clear(); }
}

async function fetchTile(tile: TileId) {
  const template = await tileTemplate();
  const response = await fetch(template.replace('{z}', String(tile.z)).replace('{x}', String(tile.x)).replace('{y}', String(tile.y)), { signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error(`towns ${response.status}`);
  return response.arrayBuffer();
}
