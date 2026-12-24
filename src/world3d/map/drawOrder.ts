/**
 * Draw order of a tile's building chunks.
 *
 * The façade material is one for every tile; each tile hands it its own street-light map
 * right before a chunk draws (WorldTiles.lampLit), and any such change makes three.js
 * re-send every uniform of the material (hundreds of vec4: shots, fires, skins). Sorted
 * by material and depth alone, chunks of different tiles alternate, and at night nearly
 * every chunk paid for that. With one place in the order per tile its chunks go one after
 * another: one change per tile. Nearer tiles get the smaller value, and within a tile the
 * nearer chunks (chunkOrder), so the draw runs front to back: what a near house hides is
 * not shaded.
 *
 * The value stays in [0, 0.5): the ground, water and roads sit below 0 (and are drawn after
 * the houses that hide them, see opaqueOrder.ts), the decals drawn over the houses above
 * that: scorches and holes at 0.6 and 0.7, tyre tracks and shadows at 1.
 */
export const BUILDING_ORDER_MAX = 0.49;

/** The place of a tile's building chunks when its centre is `distance` m from the camera. */
export function tileBuildingOrder(distance: number) {
  const d = Number.isFinite(distance) ? Math.max(0, distance) : 0;
  return BUILDING_ORDER_MAX * (d / (d + 2000));
}

/**
 * renderOrder for one chunk of that tile, its nearest point `distance` m away. Left to three, the
 * chunks of a tile went by the depth of their middles, and one the camera stands in has its
 * middle behind the eye: the walls right in front of it were drawn last, over everything they hide.
 * The step is far smaller than the one between two tiles, so tiles never mix.
 */
export function chunkOrder(tile: number, distance: number) {
  return tile + Math.min(distance, 1e5) * 1e-9;
}
