import { Vector3 } from 'three';

const sub = (a, b) => new Vector3().subVectors(a, b);

// Angle-weighted normals on the continuous skin and selective subdivision
// along the longest curves. Every new vertex belongs to both incident faces.
// Hard edges, material boundaries and the original attachment points stay put.
export function refineSkin(source, hull, fills, extraFaces) {
  const pos = [...source.pos], nor = [...source.nor], index = [...source.index];
  const trianglesOf = new Map(source.trianglesOf), refined = [];
  trianglesOf.set(hull, refined);
  const edges = new Map(), points = new Map(), faces = [];
  const root = c => c.parent ? (c.parent = root(c.parent)) : c;
  const join = (a, b) => { if (root(a) !== root(b)) root(a).parent = root(b); };
  for (const t of source.trianglesOf.get(hull)) {
    const corners = [0, 1, 2].map(k => {
      const p = new Vector3().fromArray(pos, 3 * index[t + k]);
      const key = p.toArray().join();
      if (!points.has(key)) points.set(key, points.size);
      return { p, id: points.get(key), n: new Vector3() };
    });
    const [a, b, c] = corners.map(c => c.p);
    const n = sub(b, a).cross(sub(c, a)).normalize();
    const fill = fills.fill.get(t);
    const sides = corners.map((a, i) => {
      const b = corners[(i + 1) % 3];
      const key = a.id < b.id ? [a.id, b.id].join() : [b.id, a.id].join();
      if (!edges.has(key)) edges.set(key, { uses: [] });
      const edge = edges.get(key);
      edge.uses.push({ a, b, n, fill });
      return edge;
    });
    faces.push({ corners, sides, n, fill });
  }
  const curves = [];
  for (const edge of edges.values()) {
    if (edge.uses.length !== 2) continue;
    const [a, b] = edge.uses, dot = a.n.dot(b.n);
    // Keep broad armour creases sharp but blend the shallow facets of the ducts and fuselage.
    if (dot < 0.90 || a.fill.tone !== b.fill.tone || a.a.id !== b.b.id) continue;
    join(a.a, b.b);
    join(a.b, b.a);
    edge.score = a.a.p.distanceTo(a.b.p) * (0.25 + Math.sqrt(Math.max(0, 1 - dot)));
    curves.push(edge);
  }
  for (const { corners, n } of faces) corners.forEach((v, i) => {
    const a = sub(corners[(i + 1) % 3].p, v.p), b = sub(corners[(i + 2) % 3].p, v.p);
    root(v).n.addScaledVector(n, a.angleTo(b));
  });
  const put = (p, n) => {
    const i = pos.length / 3;
    pos.push(...p.toArray());
    nor.push(...n.normalize().toArray());
    return i;
  };
  for (const { corners } of faces) for (const v of corners) {
    const group = root(v);
    v.index = group.index ??= put(v.p, group.n);
  }

  // Cubic Hermite midpoint, projecting the chord onto both tangent planes.
  // Limit the bow on the narrow, almost planar triangles around the canopy.
  for (const edge of curves.sort((a, b) => b.score - a.score).slice(0, Math.floor(extraFaces / 2))) {
    const { a, b } = edge.uses[0], u = root(a).n, v = root(b).n;
    const d = sub(b.p, a.p), mid = a.p.clone().lerp(b.p, 0.5);
    const offset = v.clone().multiplyScalar(d.dot(v)).addScaledVector(u, -d.dot(u)).multiplyScalar(0.125);
    edge.flat = mid;
    edge.index = put(mid.clone().add(offset.clampLength(0, 0.06 * d.length())), u.clone().add(v));
  }

  const at = i => new Vector3().fromArray(pos, 3 * i);
  for (const { corners, sides, fill } of faces) {
    const count = sides.filter(e => e.index != null).length;
    const k = count === 2 ? (sides.findIndex(e => e.index == null) + 1) % 3
      : count === 1 ? sides.findIndex(e => e.index != null) : 0;
    const [a, b, c] = [0, 1, 2].map(i => corners[(k + i) % 3].index);
    const [ab, bc, ca] = [0, 1, 2].map(i => sides[(k + i) % 3].index);
    const tris = count === 0 ? [[a, b, c]]
      : count === 1 ? [[a, ab, c], [ab, b, c]]
      : count === 2 ? [[ab, b, bc], [a, ab, bc], [a, bc, c]]
      : [[a, ab, ca], [ab, b, bc], [ca, bc, c], [ab, bc, ca]];
    for (const tri of tris) {
      refined.push(index.length);
      fills.fill.set(index.length, fill);
      index.push(...tri);
    }
  }
  // Fall back to the straight chord at a sliver. Reset both neighbours together.
  for (let changed = true; changed;) {
    changed = false;
    let q = 0;
    for (const { sides, n } of faces) {
      const cuts = sides.filter(e => e.index != null);
      for (let i = 0; i <= cuts.length; i++) {
        const t = refined[q++], a = at(index[t]), b = at(index[t+1]), c = at(index[t+2]);
        if (sub(b, a).cross(sub(c, a)).dot(n) > 0) continue;
        for (const e of cuts) if (e.flat) {
          e.flat.toArray(pos, 3 * e.index);
          e.flat = null;
          changed = true;
        }
      }
    }
  }
  return { pos, nor, index, trianglesOf };
}
