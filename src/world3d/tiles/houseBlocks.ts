/**
 * A chunk's houses by squares, 4 × 4 over it. The chunk's index goes square by square and quarter by
 * quarter (every four squares in a row are a quarter of the chunk), so that one buffer can be drawn
 * from the near houses to those they hide, and without the ones out of view: see map/houseRuns.ts.
 * Within a square everything keeps the order it was built in.
 */
export type HouseBlocks = {
  /** Where each square ends in the index. The near-only relief comes after them all, in one piece. */
  ends: Uint32Array;
  /** minX, minZ, maxX, maxZ of what stands in each square, tile-local; Infinity where nothing does. */
  boxes: Float32Array;
};

export const SQUARES = 16;

type Indices = Uint16Array | Uint32Array;

/** Which of the four columns (rows) `v` falls in, between `low` and `high`. */
function band(v: number, low: number, high: number) {
  return Math.min(3, Math.max(0, Math.floor((v - low) / (high - low) * 4))) || 0;
}

/**
 * Copy a chunk's index into `out` square by square. A house goes whole into the square its middle is
 * in: `runs` are the vertices by footprint (ChunkData.buildingRuns), `bounds` the footprints' boxes.
 * `count`: vertices in `positions`; x0 … z1: the box round them all.
 */
export function sortBySquare(source: ArrayLike<number>, out: Indices, runs: ArrayLike<number>, bounds: ArrayLike<number>,
  positions: Float32Array, count: number, x0: number, z0: number, x1: number, z1: number): HouseBlocks {
  const square = new Uint8Array(count), boxes = new Float32Array(SQUARES * 4);
  for (let k = 0; k < boxes.length; k++) boxes[k] = k % 4 < 2 ? Infinity : -Infinity;
  for (let r = 0, v = 0; v < count; r += 2) {
    // (what no footprint claims, if anything, goes into the first square)
    const b = runs[r] * 4, end = r < runs.length ? runs[r + 1] : count;
    const x = band((bounds[b] + bounds[b + 2]) / 2, x0, x1), z = band((bounds[b + 1] + bounds[b + 3]) / 2, z0, z1);
    const k = (x & 1) | (z & 1) << 1 | (x & 2) << 1 | (z & 2) << 2;
    square.fill(k, v, end);
    let left = boxes[k * 4], top = boxes[k * 4 + 1], right = boxes[k * 4 + 2], bottom = boxes[k * 4 + 3];
    for (; v < end; v++) {
      const px = positions[v * 3], pz = positions[v * 3 + 2];
      if (px < left) left = px;
      if (px > right) right = px;
      if (pz < top) top = pz;
      if (pz > bottom) bottom = pz;
    }
    boxes[k * 4] = left; boxes[k * 4 + 1] = top; boxes[k * 4 + 2] = right; boxes[k * 4 + 3] = bottom;
  }
  const next = new Uint32Array(SQUARES), ends = new Uint32Array(SQUARES);
  for (let i = 0; i < source.length; i += 3) ends[square[source[i]]] += 3;
  for (let k = 1; k < SQUARES; k++) {
    next[k] = ends[k - 1];
    ends[k] += ends[k - 1];
  }
  for (let i = 0; i < source.length; i += 3) {
    const a = source[i], k = square[a], o = next[k];
    out[o] = a; out[o + 1] = source[i + 1]; out[o + 2] = source[i + 2];
    next[k] = o + 3;
  }
  return { ends, boxes };
}
