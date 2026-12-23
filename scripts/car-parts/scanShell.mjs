// Takes a clean scan apart for buildShell: puts it in thousandths of the car's length (x from the nose
// back, y up from the tyres' contact, z to its left), evens its panels and finds its panes.
import { readAccessor, readGlb } from '../glb.mjs';
import { Body } from './body.mjs';
import { grid, split } from './fittedShell.mjs';

const sub = (a, b) => a.map((v, k) => v - b[k]);
const cross = (a, b) => [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]];
const dot = (a, b) => a[0]*b[0] + a[1]*b[1] + a[2]*b[2];
const unit = a => { const l = Math.hypot(...a) || 1; return a.map(v => v/l); };
const slope = ([a,b,c]) => unit(cross(sub(b,a), sub(c,a)));
const edgeKey = (a, b) => a.join() < b.join() ? a.join()+'|'+b.join() : b.join()+'|'+a.join();
export const flip = faces => faces.map(([a,b,c]) => [c,b,a].map(([x,y,z]) => [x,y,-z || 0]));

/** The scan as a Body. `noseUp`: its nose points up its long axis (the files with their length along z). */
export function readScan(source) {
  const body = new Body(readGlb(source)), raw = readAccessor(body.glb, body.primitive.attributes.POSITION);
  const long = body.high[2] > body.high[0] ? 2 : 0, scale = 1000 / body.high[long], across = body.high[2-long] / 2;
  const place = [];
  for (let i = 0; i < raw.length; i += 3) {
    const side = (raw[i+2-long] - across) * scale * (long ? 1 : -1);
    place.push(...grid([1000 - raw[i+long]*scale, raw[i+1]*scale, Math.abs(side) < 0.35 ? 0 : side]));
  }
  body.position = place;
  body.uv = null;
  return body;
}

export const facesOf = (body, triangles = Array.from({ length: body.index.length/3 }, (_, t) => t)) =>
  [...triangles].map(t => body.index.slice(3*t, 3*t+3).map(v => body.at(v)));

/** The side `side` of a symmetrical piece, on both sides. */
export function mirrored(faces, side) {
  const half = [];
  for (const face of side > 0 ? faces : flip(faces)) {
    if (!face.some(p => p[2] > 0)) continue;
    const poly = split(face, p => -p[2])[0].map(grid);
    for (let i = 2; i < poly.length; i++) half.push([poly[0], poly[i-1], poly[i]]);
  }
  return [...half, ...flip(half)].filter(t => new Set(t.map(p => p.join())).size === 3);
}

/** The edges only one face has, wound as that face winds them. */
export function border(faces) {
  const edges = new Map();
  for (const face of faces) face.forEach((a, i) => {
    const b = face[(i+1)%3], key = edgeKey(a, b);
    if (!edges.delete(key)) edges.set(key, [a, b]);
  });
  return [...edges.values()];
}

/** Closed loops of the border, in order. */
export function loops(edges) {
  const next = new Map(edges.map(([a, b]) => [a.join(), b])), out = [];
  while (next.size) {
    const loop = [];
    let key = next.keys().next().value;
    while (next.has(key)) { const p = next.get(key); next.delete(key); loop.push(p); key = p.join(); }
    if (loop.length > 2) out.push(loop);
  }
  return out;
}

/** The faces round `seed` up to the first crease sharper than `fold` degrees. */
export function region(faces, seed, fold) {
  const normals = faces.map(slope), edges = new Map(), near = faces.map(() => []), limit = Math.cos(fold*Math.PI/180);
  faces.forEach((face, i) => face.forEach((a, k) => {
    const key = edgeKey(a, face[(k+1)%3]), j = edges.get(key);
    if (j === undefined) edges.set(key, i);
    else if (dot(normals[i], normals[j]) > limit) { near[i].push(j); near[j].push(i); }
  }));
  let first = 0, best = Infinity;
  faces.forEach((face, i) => {
    const d = Math.hypot(...[0,1,2].map(k => (face[0][k]+face[1][k]+face[2][k])/3 - seed[k]));
    if (d < best) { best = d; first = i; }
  });
  const found = new Set([first]);
  for (const i of found) for (const j of near[i]) found.add(j);
  return found;
}

/** The tightest skin over a hole, from corner to corner of its border: nothing is laid over the edge. */
export function skin(loop) {
  const n = loop.length, best = new Map(), at = (i, j) => i*n+j;
  const area = (i, j, k) => Math.hypot(...cross(sub(loop[j], loop[i]), sub(loop[k], loop[i])));
  for (let span = 1; span < n; span++) for (let i = 0; i+span < n; i++) {
    const j = i+span;
    if (span === 1) { best.set(at(i,j), [0, -1]); continue; }
    let least = [Infinity, -1];
    for (let k = i+1; k < j; k++) {
      const sum = best.get(at(i,k))[0] + best.get(at(k,j))[0] + area(i,k,j);
      if (sum < least[0]) least = [sum, k];
    }
    best.set(at(i,j), least);
  }
  const faces = [], walk = (i, j) => {
    const k = best.get(at(i,j))[1];
    if (k < 0) return;
    faces.push([loop[j], loop[k], loop[i]]);
    walk(i, k);
    walk(k, j);
  };
  walk(0, n-1);
  return faces.filter(t => new Set(t.map(p => p.join())).size === 3);
}

/** Least squares: the coefficients of `terms(p)` that give `value(p)` best. */
export function fit(rows) {
  const m = rows[0].t.length, A = Array.from({ length: m }, (_, i) => Array.from({ length: m+1 }, (_, j) => i === j ? 1e-6 : 0));
  for (const { t, v, w } of rows) for (let i = 0; i < m; i++) { for (let j = 0; j < m; j++) A[i][j] += w*t[i]*t[j]; A[i][m] += w*t[i]*v; }
  for (let i = 0; i < m; i++) {
    let pivot = i;
    for (let r = i+1; r < m; r++) if (Math.abs(A[r][i]) > Math.abs(A[pivot][i])) pivot = r;
    [A[i], A[pivot]] = [A[pivot], A[i]];
    for (let r = 0; r < m; r++) if (r !== i) { const f = A[r][i]/A[i][i]; for (let c = i; c <= m; c++) A[r][c] -= f*A[i][c]; }
  }
  return A.map((row, i) => row[m]/row[i]);
}

/**
 * Takes the dents out of the sheets between the creases. A corner moves only across the sheet, onto the
 * curved surface its neighbours lie on, and never further than `most`. Corners on a crease (`fold`), on a
 * border and those `keep` picks stay, so gaps, arch lips and window frames keep their lines.
 */
export function even(faces, keep, { rounds = 6, fold = 20, most = 1.6 } = {}) {
  const ids = new Map(), points = [], tris = faces.map(face => face.map(p => {
    const k = p.join();
    if (!ids.has(k)) { ids.set(k, points.length); points.push([...p]); }
    return ids.get(k);
  }));
  const limit = Math.cos(fold*Math.PI/180), edges = new Map(), round = points.map(() => []);
  const normals = tris.map(t => slope(t.map(i => points[i])));
  tris.forEach((t, f) => t.forEach((a, k) => {
    const b = t[(k+1)%3], e = a < b ? a+'|'+b : b+'|'+a;
    round[a].push(f);
    edges.set(e, [...edges.get(e) ?? [], f]);
  }));
  const near = points.map(() => new Set()), hard = new Set();
  for (const [e, fs] of edges) {
    const [a, b] = e.split('|').map(Number);
    if (fs.length === 2 && dot(normals[fs[0]], normals[fs[1]]) > limit) { near[a].add(b); near[b].add(a); }
    else { hard.add(a); hard.add(b); near[a].add(b); near[b].add(a); }
  }
  const start = points.map(p => [...p]);
  const free = points.map((p, i) => i).filter(i => !hard.has(i) && round[i].length > 2 && !keep(start[i]));
  for (let pass = 0; pass < rounds; pass++) {
    const next = new Map();
    for (const i of free) {
      const n = unit(round[i].reduce((s, f) => { const [a,b,c] = tris[f].map(v => points[v]); return cross(sub(b,a), sub(c,a)).map((v, k) => v+s[k]); }, [0,0,0]));
      const u = unit(cross(n, Math.abs(n[1]) < 0.8 ? [0,1,0] : [1,0,0])), w = cross(n, u);
      // two rings of the same sheet; past a crease lies another one
      const ring = new Set(near[i]);
      for (const a of near[i]) if (!hard.has(a)) for (const b of near[a]) if (b !== i) ring.add(b);
      const list = [...ring].map(j => { const d = sub(points[j], points[i]); return [dot(d,u), dot(d,w), dot(d,n)]; });
      const reach = list.reduce((s, d) => s+Math.hypot(d[0], d[1]), 0)/list.length || 1;
      const rows = list.map(([a, b, v]) => ({ t: list.length > 8 ? [1,a/reach,b/reach,(a/reach)**2,a*b/reach/reach,(b/reach)**2] : [1,a/reach,b/reach],
        v, w: 1/(0.3+(a*a+b*b)/reach/reach) }));
      let d = fit(rows)[0];
      if (list.length <= 8) d *= 0.3;
      if (Number.isFinite(d)) next.set(i, points[i].map((v, k) => v+n[k]*0.6*Math.max(-most, Math.min(most, d))));
    }
    for (const [i, p] of next) {
      const d = sub(p, start[i]), l = Math.hypot(...d);
      points[i] = l > most ? start[i].map((v, k) => v+d[k]*most/l) : p;
    }
  }
  const moved = free.map(i => Math.hypot(...sub(points[i], start[i])));
  console.log(`  evened ${free.length} of ${points.length} corners, ${(moved.reduce((s, v) => s+v, 0)/(moved.length || 1)).toFixed(2)} on average, ${Math.max(0, ...moved).toFixed(2)} at most`);
  return tris.map(t => t.map(i => grid(points[i]))).filter(t => new Set(t.map(p => p.join())).size === 3);
}

/** One smooth quadratic over a pane: its slope at a point, for glass that reflects as one sheet. */
export function sheetNormal(faces, axis) {
  const points = [...new Map(faces.flat().map(p => [p.join(), p])).values()], [u, v] = [0,1,2].filter(k => k !== axis);
  const mid = [0,1,2].map(k => points.reduce((s, p) => s+p[k], 0)/points.length);
  const terms = p => { const a = (p[u]-mid[u])/100, b = (p[v]-mid[v])/100; return [1, a, b, a*a, a*b, b*b]; };
  const k = fit(points.map(p => ({ t: terms(p), v: p[axis], w: 1 })));
  const mean = faces.reduce((s, t) => { const n = cross(sub(t[1],t[0]), sub(t[2],t[0])); return s+n[axis]; }, 0);
  return p => {
    const a = (p[u]-mid[u])/100, b = (p[v]-mid[v])/100, n = [0,0,0];
    n[axis] = 1;
    n[u] = -(k[1]+2*k[3]*a+k[4]*b)/100;
    n[v] = -(k[2]+k[4]*a+2*k[5]*b)/100;
    return mean < 0 ? n.map(x => -x) : n;
  };
}
