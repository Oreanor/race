// Road widths and colours shared by the road meshes, the ground raster and the streetscape.

import type { VectorTile } from '@mapbox/vector-tile';
import { PROP_KIND } from './propKind.ts';

export type RoadStyle = { width: number; fill: string; casing: string; lift: number };

export const ASPHALT = '#9c9e9d';

/** Physical deck width, used by the planner, pavement and bridge furniture. */
export function roadDeckHalf(style: RoadStyle): number {
  return style.width / 2 + (style.width < 1.5 ? 0.53 : 1.5);
}

/**
 * Stylised widths, with two extra metres of carriageway so opposing vehicles
 * (including buses) have clearance. These are not surveyed OSM lane widths.
 */
export function roadStyle(cls: string, sub: string, ramp: boolean): RoadStyle | null {
  // OpenMapTiles appends this to the future class, even for an unfinished bridge.
  if (cls.endsWith('_construction')) return null;
  if (/^(rail|transit|ferry|aerialway|pier|bridge|bus_guideway|raceway)$/.test(cls)) return null;
  const pedestrian = isPedestrian(cls, sub);
  const major = /motorway|trunk|primary/.test(cls);
  const link = ramp || /service|track/.test(cls);
  const rank = pedestrian ? 0.5 : major ? 1.45 : link ? 0.82 : 1;
  const pavement = pedestrian ? 2.1 : 5;
  const width = rank * pavement * 0.84 + (pedestrian ? 0 : 2);
  // one asphalt and one kerb for every carriageway: a grey per class (a map's habit) showed at
  // every junction of two classes as the darker road's round end lying in the lighter one
  const fill = pedestrian ? '#c4c1ba' : ASPHALT;
  const casing = pedestrian ? '#d5d0c6' : '#d6d2c9';
  // each kind of road on its own level: where two meet, one lies clearly over the other
  // instead of flickering through it
  const secondary = /secondary|tertiary/.test(cls);
  return { width, fill, casing, lift: pedestrian ? 0.04 : major ? 0.14 : secondary ? 0.115 : 0.09 };
}

export function isPedestrian(cls: string, sub: string) {
  return cls === 'path' || /pedestrian|footway|cycleway|steps|path|platform/.test(sub);
}

/** Public walking area. Its stacking layer alone doesn't tell us its use. */
export function isPedestrianArea(p?: Record<string, unknown> | null) {
  if (!p || p.brunnel || Number(p.level ?? 0) !== 0 || p.indoor) return false;
  const kind = p.class === 'path' ? p.subclass : p.class;
  return (kind === 'pedestrian' || kind === 'footway') && (p.surface == null || p.surface === 'paved');
}

/** Only the ground layer contributes pavement to the terrain. */
export function isPedestrianPaving(p?: Record<string, unknown> | null) {
  return isPedestrianArea(p) && Number(p?.layer ?? 0) === 0;
}

/** Ground roads as x0, z0, x1, z1, half width in units of span. Pass metres per unit for metersScale. */
export function roadSegments(vt: VectorTile, span: number, metersScale: number, vehiclesOnly = false): number[] {
  const out: number[] = [];
  const layer = vt.layers.transportation;
  if (!layer) return out;
  const k = span / layer.extent;
  for (let f = 0; f < layer.length; f++) {
    const feature = layer.feature(f);
    if (feature.type !== 2) continue;
    const p = feature.properties;
    if (p.brunnel === 'tunnel' || p.brunnel === 'bridge') continue;
    if (vehiclesOnly && isPedestrian(String(p.class ?? ''), String(p.subclass ?? ''))) continue;
    const style = roadStyle(String(p.class ?? ''), String(p.subclass ?? ''), Number(p.ramp) === 1);
    if (!style) continue;
    const half = style.width / 2 / metersScale;
    for (const line of feature.loadGeometry()) for (let j = 0; j + 1 < line.length; j++) {
      out.push(line[j].x * k, line[j].y * k, line[j + 1].x * k, line[j + 1].y * k, half);
    }
  }
  return out;
}

/** Metres from the centre of a standard track, and the length of one texture repeat. */
export const TRACK_HALF = 1.65, RAIL_HALF_GAUGE = 0.72;
export const SLEEPER_PITCH = 0.66, TRACK_REPEAT = SLEEPER_PITCH * 3;

export const RAIL_MAST_KIND = PROP_KIND.railMast;
export const RAIL_MAST_HEIGHT = 6.6;
export const RAIL_MAST_OFFSET = 2.5;
export const RAIL_CONTACT_HEIGHT = 5.6;
export const RAIL_CATENARY_HEIGHT = 6.3;
export type RailMast = { x: number; z: number; yaw: number; ground: number };

export type RailLineKind = {
  tram: boolean;
  gauge: number;
  /** Main lines and light rail get the overhead wire (tiles carry no electrification tag). */
  wired: boolean;
};

/** A railway or tram line, or null for anything else. */
export function railKind(p: Record<string, unknown>): RailLineKind | null {
  const sub = String(p.subclass ?? '');
  const tram = p.class === 'transit' && sub === 'tram';
  const rail = (p.class === 'rail' || p.class === 'transit') && /^(rail|narrow_gauge|light_rail|preserved|subway|funicular)$/.test(sub);
  if (!tram && !rail) return null;
  return { tram, gauge: sub === 'narrow_gauge' || sub === 'funicular' ? 0.5 : RAIL_HALF_GAUGE, wired: sub === 'rail' || sub === 'light_rail' };
}
