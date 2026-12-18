// The Audi quattro's tail, built anew in its body: the scan had a deep box for the plate and two
// small lamp boxes, and a loop of pipe under each corner. The road car's rear instead: one band
// across the back, a lamp at each end (amber over red), between them a ribbed black panel over a
// red strip, the plate on it. Its pipes (two, left of the middle) are fittings (audiParts).
// Places in body units: thousandths of its length, from the nose, its lowest point, its middle.

/** the lamp band: bottom and top, and how far across it runs */
export const AUDI_BAND = { bottom: 100, top: 130, edge: 169 };
/** where the lamps begin, and where amber gives way to red */
export const AUDI_LAMPS = { inner: 120, split: 117 };
/** the plate: half its width, bottom and top */
export const AUDI_PLATE = { half: 55, bottom: 107.5, top: 128.5 };
/** the red strip under the ribs */
export const AUDI_STRIP = { bottom: 101.5, top: 106.5 };

/** how far back the rear face is at `z` (it is flat in the middle and curls forward at the corners) */
const face = z => 987 - 0.004 * Math.max(0, Math.abs(z) - 110) ** 2;
const steps = (from, to, count) => Array.from({ length: count + 1 }, (_, i) => from + (to - from) * i / count);

/**
 * A block set on the rear face from z0 to z1 and y0 to y1, standing `proud` out of it, its back
 * buried a little in the face. Kept as it is by simplify.
 */
function block(body, z0, z1, y0, y1, proud, count) {
  const zs = steps(z0, z1, count), back = z => face(z) - 1.5, front = z => face(z) + proud;
  const points = [], normals = [], triangles = [];
  const strip = (a, b, normal) => {
    // two rows of corners (a, b: functions of z) joined along z
    const base = points.length;
    zs.forEach((z) => { points.push(a(z), b(z)); normals.push(normal(z), normal(z)); });
    for (let i = 0; i < count; i++) {
      const k = base + 2 * i;
      triangles.push(k, k + 2, k + 3, k, k + 3, k + 1);
    }
  };
  // the front follows the face's curl: its normal leans out with it
  const lean = z => { const d = 0.008 * Math.max(0, Math.abs(z) - 110) * Math.sign(z), l = Math.hypot(1, d); return [1 / l, 0, d / l]; };
  strip(z => [front(z), y0, z], z => [front(z), y1, z], lean);
  strip(z => [back(z), y1, z], z => [front(z), y1, z], () => [0, 1, 0]);
  strip(z => [back(z), y0, z], z => [front(z), y0, z], () => [0, -1, 0]);
  for (const [z, side] of [[z0, -1], [z1, 1]]) {
    const base = points.length;
    points.push([back(z), y0, z], [back(z), y1, z], [front(z), y1, z], [front(z), y0, z]);
    for (let k = 0; k < 4; k++) normals.push([0, 0, side]);
    triangles.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  body.add(points, normals, body.facing(points, normals, triangles), true);
}

/** the rear arch's edge on its liner, along x: where the flank closing it from below ends */
const ARCH = [[672, 80], [681, 92], [690, 101], [702, 109], [726, 119], [750, 121], [766, 116], [782, 115], [800, 104], [818, 85]];
const archAt = x => {
  const k = ARCH.findIndex(([at]) => at >= x);
  if (k <= 0) return ARCH[Math.max(0, k)][1];
  const [[x0, y0], [x1, y1]] = [ARCH[k - 1], ARCH[k]];
  return y0 + (y1 - y0) * (x - x0) / (x1 - x0);
};

/**
 * Over each rear wheel the flare's flank stopped at its shelf, well above the arch: one looked up
 * into the body between them. Its outer face is carried down to the arch's edge.
 */
function closeRearArches(body, far) {
  const flank = 198, shelf = 146, xs = steps(672, 818, far ? 6 : 24);
  for (const side of [-1, 1]) {
    body.dropMiddles((x, y, z) => x > 672 && x < 818 && y > archAt(x) + 1 && y < shelf - 1 && z * side > flank - 5 && z * side < flank + 4);
    body.sheet([xs.map(x => [x, archAt(x), side * flank]), xs.map(x => [x, shelf, side * flank])], [0, 0, side]);
  }
}

export function audiRearBody(body, far) {
  closeRearArches(body, far);
  const { bottom, top, edge } = AUDI_BAND;
  // the scan's loops of pipe under the corners
  body.dropMiddles((x, y, z) => x > 900 && x < 1000 && y > 30 && y < 64 && Math.abs(z) > 55 && Math.abs(z) < 160);
  // the boxes for the lamps and the plate: everything set back in the band, and the band itself,
  // laid flat along its rim
  body.refill((x, y, z) => x > 950 && Math.abs(z) < edge + 2 && y > bottom - 0.5 && y < top + 1.5
    && (x < face(z) - 2.5 || y > bottom + 1.5 && y < top - 1.5), 0, 1,
  // and the walls of those boxes, which run from rim to rim with no corner inside
  (x, y, z) => x > 950 && Math.abs(z) < edge && y > bottom + 0.5 && y < top - 0.5);
  const { inner, split } = AUDI_LAMPS, round = far ? 3 : 10;
  for (const side of [-1, 1]) {
    const [a, b] = side > 0 ? [inner, edge - 1] : [-(edge - 1), -inner];
    block(body, a, b, bottom + 1.5, split - 0.5, 1.5, round);
    block(body, a, b, split + 0.5, top - 1.5, 1.5, round);
  }
  const middle = inner - 2;
  block(body, -middle, middle, AUDI_STRIP.bottom, AUDI_STRIP.top, 1.2, far ? 2 : 4);
  const { half, bottom: low, top: high } = AUDI_PLATE;
  block(body, -half, half, low, high, 2.2, 2);
  if (far) return;
  // the ribs beside the plate
  for (const side of [-1, 1]) for (const y of steps(109.5, 126.5, 5)) {
    body.bar([face(0) - 1, y, side * (half + 1)], [face(0) - 1, y, side * (middle - 0.5)], [1, 0, 0], 1.8, 2.2, 3);
  }
}
