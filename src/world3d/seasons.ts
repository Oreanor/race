export type Season = 'spring' | 'summer' | 'autumn' | 'winter';
export const SEASONS: Season[] = ['spring', 'summer', 'autumn', 'winter'];
/** Shift+T cycles seasons first; the place's current season is the last step. */
export type SeasonMode = 'real' | Season;
export const SEASON_MODES: SeasonMode[] = [...SEASONS, 'real'];

/**
 * The season at this latitude on this date (meteorological: whole months).
 * The south is half a year apart; the tropics stay green all year.
 */
export function seasonAt(date: Date, lat: number): Season {
  if (Math.abs(lat) < 23.44) return 'summer';
  const start = Date.UTC(date.getUTCFullYear(), 0, 1);
  let day = Math.floor((date.getTime() - start) / 86400000); // 0 = 1 January
  if (lat < 0) day = (day + 183) % 365;
  if (day < 59) return 'winter'; // Jan, Feb
  if (day < 151) return 'spring'; // Mar – May
  if (day < 243) return 'summer'; // Jun – Aug
  if (day < 334) return 'autumn'; // Sep – Nov
  return 'winter';
}

/** Soft 0..1 ramp between two edges (same curve as GLSL smoothstep). */
function smoothstep(edge0: number, edge1: number, x: number) {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Where in the north winter snow begins to lie, by longitude: the sea keeps it off the west coasts
 * as far as Scotland and British Columbia, inland and on the east coasts it comes much farther south.
 */
const SNOW_EDGE: [number, number][] = [
  [-180, 55], [-165, 57], [-130, 56], [-122, 51], [-115, 44], [-100, 42], [-88, 41.5], [-72, 43], [-55, 46], [-30, 58],
  [-5, 57], [3, 56], [10, 52], [17, 48.5], [25, 46], [45, 44.5], [80, 44], [105, 42], [128, 41.5], [140, 39.5], [155, 48], [180, 55],
];
/** …and in the south, where no land but the far end of Patagonia is cold enough down by the sea */
const SNOW_EDGE_SOUTH = 52;
/** degrees of latitude either side of the edge over which the snow comes in */
const SNOW_FADE = 3;
/** climbing this far (m) is as cold as a degree farther from the equator… */
const METRES_PER_DEGREE_COLDER = 110;
/** …up to here: above it the air is dry, and snow no likelier */
const COLDER_MAX = 14;

/**
 * How much winter snow the ground may show here (0..1). By latitude alone it lies from ~45°;
 * with the longitude the climate counts, and the height of the ground (m) makes it colder.
 */
export function snowCoverAt(lat: number, lng?: number, altitude = 0): number {
  let edge = 45;
  if (lng != null && lat < 0) edge = SNOW_EDGE_SOUTH;
  else if (lng != null) {
    const i = Math.max(1, SNOW_EDGE.findIndex(([at]) => at >= lng));
    const [a, from] = SNOW_EDGE[i - 1], [b, to] = SNOW_EDGE[i];
    edge = from + (to - from) * Math.min(1, Math.max(0, (lng - a) / (b - a)));
  }
  const cold = Math.abs(lat) + Math.min(COLDER_MAX, Math.max(0, altitude) / METRES_PER_DEGREE_COLDER);
  return smoothstep(edge - SNOW_FADE, edge + SNOW_FADE, cold);
}
