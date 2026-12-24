import type { VectorTile } from '@mapbox/vector-tile';
import { buildGround, surveyGround, resolveWater, carveGround, type GroundHeights } from './groundVector.ts';
import { DEM_SIZE, PADDED_DEM, padDem } from './dem.ts';

export type TerrainSource = { dx: number; dy: number; vt: VectorTile; dem?: Float32Array | null };

function rawDem(dem: Float32Array | null): Float32Array | null {
  if (dem?.length !== PADDED_DEM) return dem;
  const out = new Float32Array(DEM_SIZE * DEM_SIZE);
  for (let j = 0; j < DEM_SIZE; j++) out.set(dem.subarray((j + 1) * (DEM_SIZE + 2) + 1, (j + 1) * (DEM_SIZE + 2) + 1 + DEM_SIZE), j * DEM_SIZE);
  return out;
}

/**
 * Sample every road against the terrain of the tile it actually occupies.
 * Clamping all neighbour roads to our own DEM edge made the two halves of a
 * bridge solve different profiles even when they saw the same road geometry.
 * Only height grids are built for neighbours; no throwaway render meshes.
 */
export function roadTerrain(vt: VectorTile, corner: [number, number], dem: Float32Array | null, neighbours: TerrainSource[], span: number, grid: number, metersScale: number, far = false) {
  const sources = new Map(neighbours.map(n => [`${n.dx},${n.dy}`, n]));
  const dems = new Map(neighbours.map(n => [`${n.dx},${n.dy}`, rawDem(n.dem ?? null)]));
  dems.set('0,0', rawDem(dem));
  sources.set('0,0', { dx: 0, dy: 0, vt, dem });
  const surveys = [];
  if (dem && neighbours.some(n => n.dem)) for (const source of sources.values()) {
    if (!source.dem) continue;
    const { dx, dy } = source;
    const get = (x: number, y: number) => dems.get((dx+x) + ',' + (dy+y)) ?? null;
    const padded = source.dem.length === PADDED_DEM ? source.dem : padDem(source.dem, {
      w: get(-1, 0), e: get(1, 0), n: get(0, -1), s: get(0, 1),
      nw: get(-1, -1), ne: get(1, -1), sw: get(-1, 1), se: get(1, 1),
    });
    surveys.push({ dx, dy, survey: surveyGround(source.vt, span, grid, padded, metersScale) });
  }
  resolveWater(surveys);
  const grids = new Map(surveys.map(({dx, dy, survey}) => [dx + ',' + dy, carveGround(survey)]));
  const prepared = (dx: number, dy: number) => grids.get(dx + ',' + dy);
  const { onBeach, ...own } = buildGround(vt, span, grid, dem, metersScale, false, corner,
    grids.size ? prepared : undefined, (dx, dy) => sources.get(dx + ',' + dy)?.vt, far);
  const heights = new Map<string, GroundHeights>([['0,0', own]]);
  // Every height of every road comes through here, nearly always for the tile of the one before.
  let lastX = 0, lastY = 0, last: GroundHeights | undefined = own;
  const groundFor = (dx: number, dy: number) => {
    if (dx === lastX && dy === lastY) return last;
    const key = dx + ',' + dy;
    let ground = heights.get(key);
    const source = sources.get(key);
    if (!ground && source?.dem) {
      ground = buildGround(source.vt, span, grid, source.dem, metersScale, true,
        [corner[0] + dx * span, corner[1] - dy * span],
        (x, y) => prepared(dx+x, dy+y));
      heights.set(key, ground);
    }
    lastX = dx; lastY = dy; last = ground;
    return ground;
  };
  const terrainAt = (x: number, z: number) => {
    const dx = Math.floor(x / span), dy = Math.floor(z / span);
    const ground = groundFor(dx, dy);
    return ground ? { ground, u: x / span - dx, v: z / span - dy } : { ground: own, u: x / span, v: z / span };
  };
  return { ground: own, terrainAt, groundFor, onBeach };
}
