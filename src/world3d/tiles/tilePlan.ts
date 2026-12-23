import { mercatorX, mercatorY, tileCorner, tileSpan, tileAt, type LngLat, type TileId } from '../mercator.ts';

export type PlannedTile = { tile: TileId; key: string; distance: number };
export const STARTUP_TILE_RADIUS = 1000;
/** Ground haze with no flight and no quality bonus (ThreeMap fog, flightView 0). */
export const GROUND_HAZE_M = 1600;
/** How much further the haze stands once a plane is up (ThreeMap FLIGHT_HAZE_M). */
export const FLIGHT_HEADSTART_M = 1250;
/** A city tile's side (z14) at the equator, m. */
const LANDING_TILE_M = 2446;

/**
 * What has to be resident before the city is shown.
 * `full` is a 360° look from the chase camera: real tiles, furniture and all.
 * `lite` covers a short flight, the landing map zoomed out a step, and that map moved a whole
 * tile any way: the player picks where to land the moment it opens.
 * `map` is that landing map alone, the same at every quality: it opens on it, and the rest of
 * `lite` goes on building while the player picks (Ultra's took over a minute).
 * Further panning is streamed by the map's screen plan on demand.
 * Zoom 12 (the wheel's far stop) is the whole city and is not preloaded.
 */
export function bootReach(extraReach: number, width: number, height: number, lat = 0) {
  const extra = Number.isFinite(extraReach) ? extraReach : 0;
  const full = Math.max(STARTUP_TILE_RADIUS, GROUND_HAZE_M + extra);
  const flight = Math.max(full, GROUND_HAZE_M + extra + FLIGHT_HEADSTART_M);
  const h = Math.max(1, height);
  const w = Math.max(1, width);
  const metresPerPixel = 1400 / h;
  const halfH = (h / 2) * metresPerPixel;
  const halfW = (w / 2) * metresPerPixel;
  const corner = Math.hypot(halfW, halfH) * 1.6;
  const tile = LANDING_TILE_M * Math.cos(lat * Math.PI / 180);
  const map = Math.max(corner, Math.max(halfW, halfH) + tile);
  return { full, lite: Math.max(flight, map), map };
}
/** the most tiles a covered rectangle may reach each way from its focus (z14: ~30 km) */
export const COVER_REACH = 16;

/** Distance in true meters from a mercator point to a tile square (0 inside). */
export function distanceToTile(mx: number, my: number, tile: TileId, metersScale: number) {
  const [x0, y0] = tileCorner(tile);
  const span = tileSpan(tile.z);
  const dx = Math.max(x0 - mx, 0, mx - (x0 + span));
  const dy = Math.max(my - y0, 0, (y0 - span) - my);
  return Math.hypot(dx, dy) * metersScale;
}

/** Every tile whose square comes within `radius` meters of `center`, nearest first. */
export function tilesAround(center: LngLat, radius: number, z: number): PlannedTile[] {
  const mx = mercatorX(center[0]);
  const my = mercatorY(center[1]);
  const metersScale = Math.cos(center[1] * Math.PI / 180);
  const home = tileAt(center[0], center[1], z);
  const reach = Math.ceil(radius / (tileSpan(z) * metersScale)) + 1;
  const n = 2 ** z;
  const out: PlannedTile[] = [];
  for (let dy = -reach; dy <= reach; dy++) {
    for (let dx = -reach; dx <= reach; dx++) {
      const x = ((home.x + dx) % n + n) % n;
      const y = home.y + dy;
      if (y < 0 || y >= n) continue;
      const tile = { z, x, y };
      const distance = distanceToTile(mx, my, tile, metersScale);
      if (distance <= radius) out.push({ tile, key: `${z}/${x}/${y}`, distance });
    }
  }
  return out.sort((a, b) => a.distance - b.distance);
}

/**
 * Every tile intersecting the lng/lat rectangle [west,south]–[east,north],
 * nearest to `focus` first. Used for the top-down map so screen corners stay filled
 * (a circular radius drops the corners of a wide view).
 */
export function tilesCovering(west: number, south: number, east: number, north: number, z: number, focus: LngLat): PlannedTile[] {
  if (!(east > west) || !(north > south) || ![west, south, east, north].every(Number.isFinite)) return tilesAround(focus, 0, z);
  const a = tileAt(west, south, z);
  const b = tileAt(east, north, z);
  // Never more than COVER_REACH tiles each way from the focus: a rectangle from a view that
  // takes in the horizon is thousands of km wide, and listing its tiles hung the browser.
  const home = tileAt(focus[0], focus[1], z);
  const x0 = Math.max(Math.min(a.x, b.x), home.x - COVER_REACH);
  const x1 = Math.min(Math.max(a.x, b.x), home.x + COVER_REACH);
  const y0 = Math.max(Math.min(a.y, b.y), home.y - COVER_REACH);
  const y1 = Math.min(Math.max(a.y, b.y), home.y + COVER_REACH);
  const mx = mercatorX(focus[0]);
  const my = mercatorY(focus[1]);
  const metersScale = Math.cos(focus[1] * Math.PI / 180);
  const n = 2 ** z;
  const out: PlannedTile[] = [];
  for (let y = y0; y <= y1; y++) {
    if (y < 0 || y >= n) continue;
    for (let x = x0; x <= x1; x++) {
      const tile = { z, x: ((x % n) + n) % n, y };
      out.push({ tile, key: `${z}/${tile.x}/${y}`, distance: distanceToTile(mx, my, tile, metersScale) });
    }
  }
  return out.sort((a, b) => a.distance - b.distance);
}
