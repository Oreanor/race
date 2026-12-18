// The Volga's tail as the GAZ-24 has it (docs/refs/gaz-24-militia-rear.png): a tall lamp at each rear
// corner, a box with a sharp corner that shows on the back and on the wing alike, and between the
// lamps one plain flat panel, the plate low on it. The scan had a round lamp in a soft corner and
// three boxes pressed into the panel. The lamps' colours (red over amber over red, a chrome rim)
// are painted (classicLiveries, volga). Places in body units: thousandths of its length, from the
// nose, its lowest point, its middle.

/** a lamp: bottom, top; its back face (from the nose), where it starts on the back (from the middle); its side face, where it starts on the wing */
export const VOLGA_LAMP = { bottom: 101, top: 156, back: 992, inner: 128, side: 177, front: 948 };
/** how far back the panel between the lamps is, across it */
const panelAt = z => 989.5 - 0.00012 * z * z;

const steps = (from, to, count) => Array.from({ length: count + 1 }, (_, i) => from + (to - from) * i / count);
const sub = (a, b) => a.map((v, k) => v - b[k]);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** the skin's farthest point back at (y, z): the outside of the tail */
function rearOf(body, y, z) {
  const { index } = body, from = [900, y, z], way = [1, 0, 0];
  let best = -Infinity;
  for (let t = 0; t < index.length; t += 3) {
    const a = body.at(index[t]), e1 = sub(body.at(index[t + 1]), a), e2 = sub(body.at(index[t + 2]), a);
    const p = cross(way, e2), det = dot(e1, p);
    if (Math.abs(det) < 1e-9) continue;
    const s = sub(from, a), u = dot(s, p) / det;
    if (u < 0 || u > 1) continue;
    const q = cross(s, e1), v = dot(way, q) / det;
    if (v < 0 || u + v > 1) continue;
    best = Math.max(best, 900 + dot(e2, q) / det);
  }
  return best;
}

/** a box between two corners, each face flat with its own normal (sharp edges), kept by simplify */
function box(body, [x0, y0, z0], [x1, y1, z1]) {
  const points = [], normals = [], triangles = [];
  const face = (corners, normal) => {
    const base = points.length;
    points.push(...corners);
    for (let k = 0; k < 4; k++) normals.push(normal);
    triangles.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };
  face([[x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]], [1, 0, 0]);
  face([[x0, y0, z0], [x0, y1, z0], [x0, y1, z1], [x0, y0, z1]], [-1, 0, 0]);
  face([[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]], [0, 1, 0]);
  face([[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]], [0, -1, 0]);
  face([[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], [0, 0, 1]);
  face([[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0]], [0, 0, -1]);
  body.add(points, normals, body.facing(points, normals, triangles), true);
}

export function volgaRearBody(body, far) {
  const { bottom, top, back, inner, side, front } = VOLGA_LAMP;
  // the panel's rim, top and bottom, where it meets the boot lid's edge and goes in under the bumper:
  // measured before anything goes, then evened along the panel
  const across = steps(-inner - 3, inner + 3, far ? 8 : 32);
  const even = row => row.map((x, i) => {
    const near = row.slice(Math.max(0, i - 2), i + 3).filter(Number.isFinite).sort((a, b) => a - b);
    return near.length ? near[near.length >> 1] : panelAt(across[i]);
  });
  const lid = even(across.map(z => rearOf(body, 158, z))), under = even(across.map(z => rearOf(body, 99, z)));
  // the old round lamps and whatever stood out where the new lamps go (inside them it is never seen)
  body.dropMiddles((x, y, z) => x > front + 0.5 && Math.abs(z) > inner + 0.5 && y > bottom + 0.5 && y < top - 0.5);
  // the boxes pressed into the panel, and their walls
  body.dropMiddles((x, y, z) => x > 960 && Math.abs(z) < inner + 1 && y > 102 && y < 153);
  // the panel: flat across, its top row tucked a hair under the lid's edge, its bottom under the bumper
  // (it runs on into the lamps, where it is hidden)
  const rows = [
    across.map((z, i) => [Math.min(under[i], panelAt(z)) - 0.6, 99, z]),
    across.map(z => [panelAt(z), 103, z]),
    ...steps(106, 150, far ? 2 : 8).map(y => across.map(z => [panelAt(z), y, z])),
    across.map(z => [panelAt(z), 153, z]),
    across.map((z, i) => [Math.min(lid[i], panelAt(z)) - 0.6, 158, z]),
  ];
  body.sheet(rows, [1, 0, 0]);
  for (const s of [1, -1]) {
    const [z0, z1] = s > 0 ? [inner, side] : [-side, -inner];
    box(body, [front, bottom, z0], [back, top, z1]);
  }
}
