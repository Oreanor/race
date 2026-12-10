/**
 * Draw order of a tile's building chunks.
 *
 * The façade material is one for every tile; each tile hands it its own street-light map
 * right before a chunk draws (WorldTiles.lampLit), and any such change makes three.js
 * re-send every uniform of the material (hundreds of vec4: shots, fires, skins). Sorted
 * by material and depth alone, chunks of different tiles alternate, and at night nearly
 * every chunk paid for that. With one renderOrder per tile its chunks go one after
 * another: one change per tile. Nearer tiles get the smaller value, so the draw still
 * runs roughly front to back (early depth rejection).
 *
 * The value stays in [0, 0.49]: the ground, water and roads sit below 0, the decals
 * drawn over the houses above that: scorches and holes at 0.6 and 0.7, tyre tracks and
 * shadows at 1.
 */
export const BUILDING_ORDER_MAX = 0.49;

/** renderOrder for the building chunks of a tile whose centre is `distance` m from the camera. */
export function tileBuildingOrder(distance: number) {
  const d = Number.isFinite(distance) ? Math.max(0, distance) : 0;
  return BUILDING_ORDER_MAX * (d / (d + 2000));
}
