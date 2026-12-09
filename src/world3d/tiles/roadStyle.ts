// Road widths and colours shared by the road meshes, the ground raster and the streetscape.

export type RoadStyle = { width: number; fill: string; casing: string; lift: number };

/** The ground roads' casings (kerb lines), m over the ground: over the footpaths, under every carriageway. */
export const ROAD_CASING_LIFT = 0.1;

/** Physical deck width, used by the planner, pavement and bridge furniture. */
export function roadDeckHalf(style: RoadStyle): number {
  return style.width / 2 + (style.width < 1.5 ? 0.53 : 1.5);
}

/**
 * Stylised widths, with two extra metres of carriageway so opposing vehicles
 * (including buses) have clearance. These are not surveyed OSM lane widths.
 */
export function roadStyle(cls: string, sub: string, ramp: boolean): RoadStyle | null {
  if (/^(rail|transit|ferry|aerialway|pier|bridge|bus_guideway|raceway)$/.test(cls)) return null;
  const pedestrian = cls === 'path' || /pedestrian|footway|cycleway|steps|path|platform/.test(sub);
  const major = /motorway|trunk|primary/.test(cls);
  const link = ramp || /service|track/.test(cls);
  const rank = pedestrian ? 0.5 : major ? 1.45 : link ? 0.82 : 1;
  const pavement = pedestrian ? 2.1 : 5;
  const width = rank * pavement * 0.84 + (pedestrian ? 0 : 2);
  // one asphalt and one kerb for every carriageway: a grey per class (a map's habit) showed at
  // every junction of two classes as the darker road's round end lying in the lighter one
  const fill = pedestrian ? '#c4c1ba' : '#aaaba5';
  const casing = pedestrian ? '#d5d0c6' : '#d6d2c9';
  // each kind of road on its own level: where two meet, one lies clearly over the other
  // instead of flickering through it (the casings all on ROAD_CASING_LIFT, under every asphalt)
  const secondary = /secondary|tertiary/.test(cls);
  return { width, fill, casing, lift: pedestrian ? 0.04 : major ? 0.14 : secondary ? 0.115 : 0.09 };
}

export function isPedestrian(cls: string, sub: string) {
  return cls === 'path' || /pedestrian|footway|cycleway|steps|path|platform/.test(sub);
}

/** The textured railway bed: this far (m) either side of the track centre, one sleeper pitch (m) a repeat. */
export const TRACK_HALF = 1.65, SLEEPER_PITCH = 1.15;

export const RAIL_MAST_KIND = 9;
export const RAIL_MAST_HEIGHT = 6.6;
export const RAIL_MAST_OFFSET = 2.5;
export const RAIL_CONTACT_HEIGHT = 5.6;
export const RAIL_CATENARY_HEIGHT = 6.3;
export type RailMast = { x: number; z: number; yaw: number; ground: number };

/** A railway or tram line, or null for anything else. */
export function railKind(p: Record<string, unknown>) {
  const sub = String(p.subclass ?? '');
  const tram = p.class === 'transit' && sub === 'tram';
  const rail = (p.class === 'rail' || p.class === 'transit') && /^(rail|narrow_gauge|light_rail|preserved|subway|funicular)$/.test(sub);
  if (!tram && !rail) return null;
  // Tiles carry no electrification tag. Main lines and light rail get the overhead line.
  return { tram, gauge: sub === 'narrow_gauge' || sub === 'funicular' ? 0.5 : 0.72, wired: sub === 'rail' || sub === 'light_rail' };
}
