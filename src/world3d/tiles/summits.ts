import type { VectorTile } from '@mapbox/vector-tile';
import { ROAD_GRADE } from './roadNetwork.ts';
import { roadSegments } from './roadStyle.ts';

/** Cells supporting the pavement, including corners missed by a vertex-distance mask. */
function roadCells(vt: VectorTile, grid: number, cellMeters: number) {
  const cells = new Set<number>();
  const roads = roadSegments(vt, grid, cellMeters, true);
  for (let s = 0; s < roads.length; s += 5) {
    const ax = roads[s], az = roads[s + 1], bx = roads[s + 2], bz = roads[s + 3];
    // Intersect the segment with each unit cell expanded by the road half width.
    // The bounding box checks both grid axes, leaving only the segment normal.
    const r = roads[s + 4];
    const i0 = Math.max(0, Math.ceil(Math.min(ax, bx) - r) - 1), i1 = Math.min(grid - 1, Math.floor(Math.max(ax, bx) + r));
    const j0 = Math.max(0, Math.ceil(Math.min(az, bz) - r) - 1), j1 = Math.min(grid - 1, Math.floor(Math.max(az, bz) + r));
    const dx = bx - ax, dz = bz - az, reach = (0.5 + r) * (Math.abs(dx) + Math.abs(dz));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      if (Math.abs((i + 0.5 - ax) * dz - (j + 0.5 - az) * dx) <= reach) cells.add(j * (grid + 1) + i);
    }
  }
  return cells;
}

/** Limit only the extra relief. An existing steep road is never excavated.
 * The same bound applies if a vehicle road runs right across a marked peak. */
function fitRoads(vt: VectorTile, grid: number, cellMeters: number, heights: Float32Array, original: Float32Array) {
  const n = grid + 1;
  const cells = [...roadCells(vt, grid, cellMeters)].filter(k =>
    heights[k] > original[k] || heights[k + 1] > original[k + 1] ||
    heights[k + n] > original[k + n] || heights[k + n + 1] > original[k + n + 1]);
  // Both partial derivatives contribute to the slope on a terrain triangle.
  const step = ROAD_GRADE * cellMeters / Math.SQRT2;
  let changed: boolean;
  function limit(a: number, b: number) {
    const high = heights[a] > heights[b] ? a : b, low = high === a ? b : a;
    const cap = Math.fround(Math.max(original[high], heights[low] + step));
    if (cap < heights[high]) {
      heights[high] = cap;
      changed = true;
    }
  }
  // Propagate from the unchanged road at the edge of the blend until all
  // shared corners agree, regardless of feature order or line splits.
  do {
    changed = false;
    for (const k of cells) {
      limit(k, k + 1);
      limit(k, k + n);
      limit(k + 1, k + n + 1);
      limit(k + n, k + n + 1);
    }
  } while (changed);
}

/**
 * A coarse DEM can lose the top of a steep peak. Use the mapped spot height
 * only where the surrounding relief corroborates it. Work on the common grid
 * after road smoothing so paths, buildings and physics see the same summit.
 */
export function restoreSummits(vt: VectorTile, heights: Float32Array, grid: number, cellMeters: number,
  waterLevel: Float32Array, onRoad: Uint8Array) {
  const peaks = vt.layers.mountain_peak;
  if (!peaks || cellMeters > 45) return;
  const n = grid + 1;
  // Keep the entire blend inside one tile. Buffered copies in other tiles
  // must never modify a seam or independently reconstruct half a summit.
  const radius = Math.max(5, 180 / cellMeters);
  const candidates: { x: number; y: number; elevation: number; terrace: boolean; strength: number }[] = [];
  for (let f = 0; f < peaks.length; f++) {
    const feature = peaks.feature(f);
    const elevation = Number(feature.properties.ele);
    if (feature.type !== 1 || feature.properties.class !== 'peak' || !Number.isFinite(elevation)) continue;
    const p = feature.loadGeometry()[0]?.[0];
    if (!p) continue;
    const x = p.x * grid / peaks.extent, y = p.y * grid / peaks.extent;
    if (Math.min(x, y, grid - x, grid - y) <= radius) continue;
    let high = -Infinity, low = Infinity, atPeak = -Infinity, terrace = false;
    let samples = 0, roadSamples = 0;
    for (let j = Math.ceil(y - radius); j <= y + radius; j++) {
      for (let i = Math.ceil(x - radius); i <= x + radius; i++) {
        const d = Math.hypot(i - x, j - y);
        if (d >= radius) continue;
        const k = j * n + i;
        if (Number.isFinite(waterLevel[k])) { high = Infinity; continue; }
        samples++;
        if (onRoad[k]) roadSamples++;
        high = Math.max(high, heights[k]);
        low = Math.min(low, heights[k]);
        if (d <= 1) {
          atPeak = Math.max(atPeak, heights[k]);
          terrace ||= !!onRoad[k];
        }
      }
    }
    // Ignore flat land, minor discrepancies, neighbouring higher ridges and
    // implausible tags. A missing summit must have a substantial hill below it.
    if (!samples || elevation - high < 10 || elevation - high > 120 ||
        elevation - atPeak < 35 || elevation - atPeak > 220) continue;
    // Ease in over 60–80 m of local relief so a small change in the DEM
    // cannot switch on an entire summit. The mask includes a one-cell margin
    // around streets and paths. Leave an isolated approach alone, but keep
    // the smoothed hillside where a dense street network fills the footprint.
    const t = Math.min(1, (high - low - 60) / 20, (0.9 - roadSamples / samples) / 0.4);
    if (t <= 0) continue;
    candidates.push({ x, y, elevation, terrace, strength: t * t * (3 - 2 * t) });
  }
  if (!candidates.length) return;
  // Evaluate overlapping footprints against the same surface, in any feature order.
  const original = heights.slice();
  for (const { x, y, elevation, terrace, strength } of candidates) {
    const inner = terrace ? Math.SQRT2 : 0.5;
    for (let j = Math.ceil(y - radius); j <= y + radius; j++) {
      for (let i = Math.ceil(x - radius); i <= x + radius; i++) {
        const d = Math.hypot(i - x, j - y);
        if (d >= radius) continue;
        const k = j * n + i;
        const t = Math.max(0, (d - inner) / (radius - inner));
        const h = elevation + (original[k] - elevation) * t * t * (3 - 2 * t);
        heights[k] = Math.max(heights[k], original[k] + (h - original[k]) * strength);
      }
    }
  }
  fitRoads(vt, grid, cellMeters, heights, original);
}
