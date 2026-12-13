import type { VectorTile } from '@mapbox/vector-tile';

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
  const candidates: { x: number; y: number; elevation: number; terrace: boolean }[] = [];
  for (let f = 0; f < peaks.length; f++) {
    const feature = peaks.feature(f);
    const elevation = Number(feature.properties.ele);
    if (feature.type !== 1 || feature.properties.class !== 'peak' || !Number.isFinite(elevation)) continue;
    const p = feature.loadGeometry()[0]?.[0];
    if (!p) continue;
    const x = p.x * grid / peaks.extent, y = p.y * grid / peaks.extent;
    if (Math.min(x, y, grid - x, grid - y) <= radius) continue;
    let high = -Infinity, low = Infinity, atPeak = -Infinity, terrace = false;
    for (let j = Math.ceil(y - radius); j <= y + radius; j++) {
      for (let i = Math.ceil(x - radius); i <= x + radius; i++) {
        const d = Math.hypot(i - x, j - y);
        if (d >= radius) continue;
        const k = j * n + i;
        if (Number.isFinite(waterLevel[k])) { high = Infinity; continue; }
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
    if (high - low < 60 || elevation - high < 10 || elevation - high > 120 ||
        elevation - atPeak < 35 || elevation - atPeak > 220) continue;
    candidates.push({ x, y, elevation, terrace });
  }
  if (!candidates.length) return;
  // Evaluate overlapping footprints against the same surface, in any feature order.
  const original = candidates.length > 1 ? heights.slice() : heights;
  for (const { x, y, elevation, terrace } of candidates) {
    const inner = terrace ? Math.SQRT2 : 0.5;
    for (let j = Math.ceil(y - radius); j <= y + radius; j++) {
      for (let i = Math.ceil(x - radius); i <= x + radius; i++) {
        const d = Math.hypot(i - x, j - y);
        if (d >= radius) continue;
        const k = j * n + i;
        const t = Math.max(0, (d - inner) / (radius - inner));
        const h = elevation + (original[k] - elevation) * t * t * (3 - 2 * t);
        heights[k] = Math.max(heights[k], h);
      }
    }
  }
}
