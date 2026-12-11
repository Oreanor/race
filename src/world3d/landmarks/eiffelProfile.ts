// The Eiffel Tower's measured outline (docs/OCR_LANDMARKS_TASKS.md, 001), shared by the model
// (landmarks/eiffelTower) and its colliders (landmarks/registry). No three.js here: the tile
// worker reads the registry too.
//
// Frame: metres, y up from the ground under the tower, the square base along x and z (the
// registry turns it onto the map). Legs stand at the four corners.
//
// Measured (SETE / the reference drawing): base 124.90 m square at the legs' outer feet, 74.24 m
// between the legs' inner feet (so a leg is 25.33 m across), floors at 57.64, 115.73 and
// 276.13 m with outer sides of 70.69, 40.96 and 18.65 m, the ironwork's top at 300 m, the
// antennas at 330 m (since 2022). The curves between are fitted to the front photo and the
// wire reference: estimated, not surveyed.

export const EIFFEL = {
  base: 124.9,
  innerGap: 74.24,
  floor1: 57.64,
  floor1Side: 70.69,
  floor2: 115.73,
  floor2Side: 40.96,
  floor3: 276.13,
  floor3Side: 18.65,
  /** where the four legs have closed into one shaft (estimated from the photo) */
  merge: 185,
  /** where the shaft's ironwork ends under the top cabin */
  shaftTop: 272,
  ironTop: 300,
  top: 330,
} as const;

/** Monotone cubic through knots (Fritsch–Carlson): no overshoot between measured points. */
function monotone(xs: readonly number[], ys: readonly number[]) {
  const n = xs.length;
  const d: number[] = [], m: number[] = [];
  for (let i = 0; i < n - 1; i++) d.push((ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]));
  m.push(d[0]);
  for (let i = 1; i < n - 1; i++) m.push(d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2);
  m.push(d[n - 2]);
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) { m[i] = m[i + 1] = 0; continue; }
    const a = m[i] / d[i], b = m[i + 1] / d[i], s = a * a + b * b;
    if (s > 9) { const t = 3 / Math.sqrt(s); m[i] = t * a * d[i]; m[i + 1] = t * b * d[i]; }
  }
  return (x: number) => {
    if (x <= xs[0]) return ys[0] + m[0] * (x - xs[0]);
    if (x >= xs[n - 1]) return ys[n - 1] + m[n - 1] * (x - xs[n - 1]);
    let i = 0;
    while (x > xs[i + 1]) i++;
    const h = xs[i + 1] - xs[i], t = (x - xs[i]) / h, t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * ys[i] + (t3 - 2 * t2 + t) * h * m[i] + (-2 * t3 + 3 * t2) * ys[i + 1] + (t3 - t2) * h * m[i + 1];
  };
}

/**
 * Half the width of the ironwork's outer faces at height y: 62.45 at the feet, the floors'
 * platforms overhang it by a metre or two, 7.5 under the top cabin.
 */
export const eiffelOuter = monotone([0, 20, 57.64, 115.73, 185, 230, 272], [62.45, 50, 33, 19.4, 12.6, 10, 7.6]);

/** Half the gap between the legs' inner faces at height y: 37.12 at the feet, 0 where they meet. */
export const eiffelInner = monotone([0, 57.64, 115.73, 150, 185], [37.12, 17.5, 7.6, 3.1, 0]);
