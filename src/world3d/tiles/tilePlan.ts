import { mercatorX, mercatorY, tileCorner, tileSpan, tileAt, type LngLat, type TileId } from '../mercator.ts';

export type PlannedTile = { tile: TileId; key: string; distance: number };
export const STARTUP_TILE_RADIUS = 1000;
/** Ground haze with no flight and no quality bonus (ThreeMap fog, flightView 0). */
export const GROUND_HAZE_M = 1600;
/** How much further the haze stands once a plane is up (ThreeMap FLIGHT_HAZE_M). */
export const FLIGHT_HEADSTART_M = 1250;
const METERS_PER_DEGREE = 111319.49;

/**
 * What has to be resident before the city is shown.
 * `full` is a 360° look from the chase camera: real tiles, furniture and all.
 * `lite` is a short flight in any direction plus room to pan the map one screen
 * and zoom it out a step. Those tiles are ground and houses only.
 * Zoom 12 (the wheel's far stop) is the whole city and is not preloaded.
 */
export function bootReach(extraReach: number, width: number, height: number) {
  const extra = Number.isFinite(extraReach) ? extraReach : 0;
  const full = Math.max(STARTUP_TILE_RADIUS, GROUND_HAZE_M + extra);
  const flight = Math.max(full, GROUND_HAZE_M + extra + FLIGHT_HEADSTART_M);
  const h = Math.max(1, height);
  const w = Math.max(1, width);
  const metresPerPixel = 1400 / h;
  const halfH = (h / 2) * metresPerPixel;
  const halfW = (w / 2) * metresPerPixel;
  // one screen of pan, then a 1.6× zoom-out, measured to the corner of that view
  const zoomOut = 1.6;
  const corner = Math.hypot(halfW * zoomOut + halfW * 2, halfH * zoomOut + halfH * 2);
  return { full, lite: Math.max(flight, corner) };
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
