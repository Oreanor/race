// WebGL2 reserves 0xffff for primitive restart, so the last valid Uint16 index is 65534.
export function surfaceIndexType(vertices: number) {
  return vertices <= 65535 ? Uint16Array : Uint32Array;
}

export type SurfaceBounds = {
  box: [number, number, number, number, number, number];
  radius: number;
  groundSpan?: [number, number];
};

export type SurfaceCells = {
  /** Bounds of the actual triangles in each cell: x/y/z minima and maxima, ground min/max. */
  boxes: Float32Array;
  /** Exclusive end index in the high bits, cell number in the low six bits. */
  ends: Uint32Array;
};

/** Partition large meshes without sorting their triangles. Overlapping land-use
 * polygons and road markings depend on the original drawing order. */
export function surfaceCells(p: Float32Array, g: Float32Array, index: Uint16Array | Uint32Array,
  bounds: SurfaceBounds | undefined): SurfaceCells | undefined {
  if (!bounds || index.length < 4096 * 3 || index.length >= 2 ** 26) return;
  const [x0, , z0, x1, , z1] = bounds.box;
  const sx = 8 / Math.max(1, x1 - x0), sz = 8 / Math.max(1, z1 - z0);
  const boxes = new Float32Array(64 * 8);
  for (let b = 0; b < boxes.length; b += 8) {
    boxes[b] = boxes[b + 1] = boxes[b + 2] = boxes[b + 6] = Infinity;
    boxes[b + 3] = boxes[b + 4] = boxes[b + 5] = boxes[b + 7] = -Infinity;
  }
  const ends: number[] = [];
  let prev = -1;
  for (let i = 0; i < index.length; i += 3) {
    // The first corner picks a bucket only. Include all three corners in its box,
    // even for triangles that cross tile edges or several cells.
    const v = 3 * index[i];
    const cell = Math.min(7, Math.floor((p[v] - x0) * sx)) + 8 * Math.min(7, Math.floor((p[v + 2] - z0) * sz));
    if (cell !== prev) {
      if (prev >= 0) ends.push((i << 6) | prev);
      prev = cell;
    }
    const b = cell * 8;
    for (let j = i; j < i + 3; j++) {
      const k = index[j], x = p[k * 3], y = p[k * 3 + 1], z = p[k * 3 + 2], h = g[k];
      if (x < boxes[b]) boxes[b] = x;
      if (y < boxes[b + 1]) boxes[b + 1] = y;
      if (z < boxes[b + 2]) boxes[b + 2] = z;
      if (x > boxes[b + 3]) boxes[b + 3] = x;
      if (y > boxes[b + 4]) boxes[b + 4] = y;
      if (z > boxes[b + 5]) boxes[b + 5] = z;
      if (h < boxes[b + 6]) boxes[b + 6] = h;
      if (h > boxes[b + 7]) boxes[b + 7] = h;
    }
  }
  ends.push((index.length << 6) | prev);
  return { boxes, ends: Uint32Array.from(ends) };
}

export function surfaceMetadata(positions: Float32Array, ground: Float32Array, index: Uint16Array | Uint32Array) {
  const bounds = surfaceBounds(positions, ground);
  return { bounds, cells: surfaceCells(positions, ground, index, bounds) };
}

/** Match Three's box-centred sphere on the final, rounded vertex buffer.
 * The worker sends this once. Relief changes only need the original sphere and height range. */
export function surfaceBounds(p: ArrayLike<number>, ground?: Float32Array): SurfaceBounds | undefined {
  if (!p.length) return;
  let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
  let lo = Infinity, hi = -Infinity;
  for (let i = 0, v = 0; i < p.length; i += 3, v++) {
    const x = p[i], y = p[i + 1], z = p[i + 2];
    if (x < x0) x0 = x; if (x > x1) x1 = x;
    if (y < y0) y0 = y; if (y > y1) y1 = y;
    if (z < z0) z0 = z; if (z > z1) z1 = z;
    if (ground) {
      const g = ground[v];
      if (g < lo) lo = g; if (g > hi) hi = g;
    }
  }
  const cx = (x0 + x1) * 0.5, cy = (y0 + y1) * 0.5, cz = (z0 + z1) * 0.5;
  let far = 0;
  for (let i = 0; i < p.length; i += 3) {
    const dx = cx - p[i], dy = cy - p[i + 1], dz = cz - p[i + 2];
    const d = dx * dx + dy * dy + dz * dz;
    if (d > far) far = d;
  }
  if (!Number.isFinite(far)) return;
  return {
    box: [x0, y0, z0, x1, y1, z1],
    radius: Math.sqrt(far),
    groundSpan: lo <= hi ? [lo, hi] : undefined,
  };
}
