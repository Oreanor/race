// A building outline and its parts can have the same roof height. Work on
// earcut's triangles so courtyards and concave edges survive the subtraction.
type Point = [number, number];
type Polygon = Point[];
// Twice the signed area in square Mercator metres. Treat cut points that
// round back onto the same edge as coincident.
const EPS = 1e-8;

export type FlatRoof = {
  flat: number[];
  triangles: number[];
  height: number;
  crest: number;
  x0: number; z0: number; x1: number; z1: number;
};

function side(a: Point, b: Point, p: Point) {
  return (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
}

// Most candidates are neighbours with overlapping boxes. Reject them before
// allocating any fragments. Both polygons wind like earcut's triangles.
function separated(poly: Polygon, other: Polygon) {
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    let j = 0;
    while (j < other.length && side(a, b, other[j]) <= EPS) j++;
    if (j === other.length) return true;
  }
  return false;
}

// Keep the outside of each edge in turn. Only the still-inside, convex
// remainder can be covered by the mask. A mere touch makes no cuts.
export function subtractConvex(poly: Polygon, mask: Polygon, out: Polygon[]) {
  if (separated(poly, mask) || separated(mask, poly)) {
    out.push(poly);
    return false;
  }
  let rest = poly;
  for (let i = 0; i < mask.length; i++) {
    const a = mask[i], b = mask[(i + 1) % mask.length];
    const distance = (p: Point) => {
      const d = side(a, b, p);
      return Math.abs(d) <= EPS ? 0 : d;
    };
    const inside: Polygon = [], outside: Polygon = [];
    let p = rest[rest.length - 1], d = distance(p);
    for (const q of rest) {
      const e = distance(q);
      if (d * e < 0) {
        const t = d / (d - e);
        const cut: Point = [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
        inside.push(cut);
        outside.push(cut);
      }
      if (e >= 0) inside.push(q);
      if (e <= 0) outside.push(q);
      p = q; d = e;
    }
    if (outside.length >= 3) out.push(outside);
    if (inside.length < 3) break;
    rest = inside;
  }
  return true;
}

function trianglesOf({ flat, triangles }: FlatRoof) {
  const points: Point[] = [];
  for (let i = 0; i < flat.length; i += 2) points.push([flat[i], flat[i + 1]]);
  const result: Polygon[] = [];
  for (let i = 0; i < triangles.length; i += 3) {
    result.push([points[triangles[i]], points[triangles[i + 1]], points[triangles[i + 2]]]);
  }
  return result;
}

/** Give each patch of a flat deck to one roof, preferring the larger outline.
 * The footing is scaled separately in the shader, so it must match too. */
export function cutCoveredRoofs(decks: FlatRoof[]) {
  // Sweep in x within each plane. Keep the original order for batching.
  const roofs = decks.slice().sort((a, b) => a.height - b.height || a.crest - b.crest || a.x0 - b.x0 || a.z0 - b.z0);
  const area = (r: FlatRoof) => (r.x1 - r.x0) * (r.z1 - r.z0);
  const cuts = new Map<FlatRoof, Polygon[]>();
  for (let i = 0; i < roofs.length; i++) {
    const a = roofs[i];
    for (let j = i + 1; j < roofs.length; j++) {
      const b = roofs[j];
      if (b.height !== a.height || b.crest !== a.crest || b.x0 >= a.x1) break;
      if (b.z0 >= a.z1 || a.z0 >= b.z1) continue;
      const [owner, other] = area(a) >= area(b) ? [a, b] : [b, a];
      let parts = cuts.get(other) ?? trianglesOf(other);
      let changed = false;
      for (const triangle of trianglesOf(owner)) {
        const next: Polygon[] = [];
        for (const part of parts) if (subtractConvex(part, triangle, next)) changed = true;
        parts = next;
        if (!parts.length) break;
      }
      if (changed) cuts.set(other, parts);
    }
  }
  // Wait until every comparison has used the original coverage. A part can
  // cover one neighbour and itself be covered by another.
  for (const [roof, parts] of cuts) {
    const { flat, triangles } = roof;
    flat.length = triangles.length = 0;
    const indices = new Map<Point, number>();
    const vertex = (p: Point) => {
      const prior = indices.get(p);
      if (prior !== undefined) return prior;
      const id = flat.length / 2;
      flat.push(p[0], p[1]);
      indices.set(p, id);
      return id;
    };
    for (const part of parts) {
      for (let j = 2; j < part.length; j++) {
        if (side(part[0], part[j - 1], part[j]) > EPS) triangles.push(vertex(part[0]), vertex(part[j - 1]), vertex(part[j]));
      }
    }
  }
}
