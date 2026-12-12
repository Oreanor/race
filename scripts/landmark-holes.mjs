// Closes the landmark scans in public/models/landmarks (pyramid, Liberty, the Sphinx): drawn
// one-sided, a triangle turned the wrong way is a hole, and so is a gap in the scan.
// 1. Every piece's triangles turned one way, through the edges they share, and the whole
//    piece outward (its volume positive).
// 2. Every gap still left (a ring of edges of one triangle each) closed by a fan from its
//    middle, facing as the triangles round it do; its corners take the fan's own normal.
// The models drawn two-sided (the Colosseum, the Sagrada Família) are open by design (arches,
// windows) and are not touched. A model done once is marked (asset.extras.holes).
// Run: node scripts/landmark-holes.mjs [name.glb …]   (--force: again)
import path from 'node:path';
import { readAccessor, readGlb, writeGlb } from './glb.mjs';

const DIR = 'public/models/landmarks';
const MARK = 'landmark closed 1';
const DEFAULT = ['pyramid.glb', 'liberty.glb', 'sphynx2.glb'];

const minus = (p, q) => [p[0] - q[0], p[1] - q[1], p[2] - q[2]];
const cross = (p, q) => [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
const dot = (p, q) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];

/** Edges used twice the same way (a sign of a turned triangle) and edges of one triangle only. */
function count(ids, index) {
  const dir = new Map();
  for (let t = 0; t < index.length; t += 3) for (let k = 0; k < 3; k++) {
    const key = `${ids[index[t + k]]},${ids[index[t + (k + 1) % 3]]}`;
    dir.set(key, (dir.get(key) ?? 0) + 1);
  }
  let same = 0, open = 0;
  for (const [key, n] of dir) {
    const [a, b] = key.split(',');
    if (n > 1) same++;
    if (n === 1 && !dir.has(`${b},${a}`)) open++;
  }
  return { same, open };
}

function close(position, normal, index) {
  const vertices = position.length / 3;
  let lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let v = 0; v < vertices; v++) for (let a = 0; a < 3; a++) { lo[a] = Math.min(lo[a], position[v * 3 + a]); hi[a] = Math.max(hi[a], position[v * 3 + a]); }
  // one place, one id: the scan splits vertices where its normals break
  const tolerance = Math.max(...hi.map((h, a) => h - lo[a])) * 1e-5;
  const ids = new Uint32Array(vertices), seen = new Map();
  for (let v = 0; v < vertices; v++) {
    const key = [0, 1, 2].map((a) => Math.round(position[v * 3 + a] / tolerance)).join(',');
    let id = seen.get(key);
    if (id === undefined) seen.set(key, id = seen.size);
    ids[v] = id;
  }
  const at = (v) => [position[v * 3], position[v * 3 + 1], position[v * 3 + 2]];
  const before = count(ids, index);
  const triangles = index.length / 3;

  // 1. the triangles round each edge; turned to agree with a neighbour across an edge of two
  const byEdge = new Map();
  const edgeKey = (a, b) => (a < b ? `${a},${b}` : `${b},${a}`);
  for (let t = 0; t < triangles; t++) for (let k = 0; k < 3; k++) {
    const key = edgeKey(ids[index[t * 3 + k]], ids[index[t * 3 + (k + 1) % 3]]);
    const list = byEdge.get(key);
    if (list) list.push(t); else byEdge.set(key, [t]);
  }
  const goes = (t, a, b) => {
    for (let k = 0; k < 3; k++) if (ids[index[t * 3 + k]] === a && ids[index[t * 3 + (k + 1) % 3]] === b) return true;
    return false;
  };
  const turn = (t) => { const s = index[t * 3 + 1]; index[t * 3 + 1] = index[t * 3 + 2]; index[t * 3 + 2] = s; };
  const piece = new Int32Array(triangles).fill(-1);
  let pieces = 0, turned = 0, outward = 0;
  for (let seed = 0; seed < triangles; seed++) {
    if (piece[seed] >= 0) continue;
    const members = [seed];
    piece[seed] = pieces;
    for (let m = 0; m < members.length; m++) {
      const t = members[m];
      for (let k = 0; k < 3; k++) {
        const a = ids[index[t * 3 + k]], b = ids[index[t * 3 + (k + 1) % 3]];
        const list = byEdge.get(edgeKey(a, b));
        if (list.length !== 2) continue;
        const other = list[0] === t ? list[1] : list[0];
        if (piece[other] >= 0) continue;
        // across a shared edge the neighbour runs it the other way
        if (goes(other, a, b)) { turn(other); turned++; }
        piece[other] = pieces;
        members.push(other);
      }
    }
    // outward: the volume it closes (about its own middle) positive
    const middle = [0, 0, 0];
    for (const t of members) for (let k = 0; k < 3; k++) for (let a = 0; a < 3; a++) middle[a] += position[index[t * 3 + k] * 3 + a] / (members.length * 3);
    let volume = 0;
    for (const t of members) {
      const [p, q, r] = [0, 1, 2].map((k) => minus(at(index[t * 3 + k]), middle));
      volume += dot(p, cross(q, r));
    }
    if (volume < 0) { for (const t of members) turn(t); outward += members.length; }
    pieces++;
  }

  // 2. the gaps: an edge a→b of one triangle has the gap running b→a
  const hole = new Map();
  const directed = new Set();
  for (let t = 0; t < triangles; t++) for (let k = 0; k < 3; k++) directed.add(`${ids[index[t * 3 + k]]},${ids[index[t * 3 + (k + 1) % 3]]}`);
  const vertexOf = new Map();
  for (let t = 0; t < triangles; t++) for (let k = 0; k < 3; k++) {
    const i = index[t * 3 + k], j = index[t * 3 + (k + 1) % 3], a = ids[i], b = ids[j];
    if (byEdge.get(edgeKey(a, b)).length !== 1 || directed.has(`${b},${a}`)) continue;
    if (!hole.has(b)) hole.set(b, []);
    hole.get(b).push(a);
    vertexOf.set(a, i); vertexOf.set(b, j);
  }
  const outPosition = Array.from(position), outNormal = Array.from(normal), outIndex = Array.from(index);
  let rings = 0, filled = 0;
  for (const start of [...hole.keys()]) {
    while ((hole.get(start) ?? []).length) {
      const ring = [start];
      let p = hole.get(start).pop();
      while (p !== start && ring.length < 5000) {
        ring.push(p);
        const next = hole.get(p);
        if (!next || !next.length) break;
        p = next.pop();
      }
      if (p !== start || ring.length < 3) continue;
      rings++;
      const points = ring.map((r) => at(vertexOf.get(r)));
      const middle = [0, 1, 2].map((a) => points.reduce((s, q) => s + q[a], 0) / points.length);
      // Newell: the way the ring goes round is the way its fan faces
      const n = [0, 0, 0];
      points.forEach((q, k) => {
        const r = points[(k + 1) % points.length];
        n[0] += (q[1] - r[1]) * (q[2] + r[2]); n[1] += (q[2] - r[2]) * (q[0] + r[0]); n[2] += (q[0] - r[0]) * (q[1] + r[1]);
      });
      const size = Math.hypot(...n) || 1;
      const face = n.map((x) => x / size);
      const first = outPosition.length / 3;
      for (const q of [...points, middle]) { outPosition.push(...q); outNormal.push(...face); }
      const centre = first + points.length;
      for (let k = 0; k < points.length; k++) { outIndex.push(first + k, first + (k + 1) % points.length, centre); filled++; }
    }
  }
  return { position: outPosition, normal: outNormal, index: outIndex, report: { before, turned, outward, pieces, rings, filled, afterSame: count(ids, index).same } };
}

/** The primitive's three accessors rewritten: float positions, int8 normals (padded to 4), uint16/32 indices. */
function store(glb, primitive, { position, normal, index }) {
  const { json } = glb;
  const swaps = new Map();
  const pos = json.accessors[primitive.attributes.POSITION], nor = json.accessors[primitive.attributes.NORMAL], ind = json.accessors[primitive.indices];
  const vertices = position.length / 3;
  const p = Buffer.alloc(vertices * 12);
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < position.length; i++) { p.writeFloatLE(position[i], i * 4); lo[i % 3] = Math.min(lo[i % 3], position[i]); hi[i % 3] = Math.max(hi[i % 3], position[i]); }
  Object.assign(pos, { componentType: 5126, count: vertices, byteOffset: 0, min: lo, max: hi });
  delete pos.normalized;
  json.bufferViews[pos.bufferView].byteStride = undefined;
  delete json.bufferViews[pos.bufferView].byteStride;
  swaps.set(pos.bufferView, p);
  const q = Buffer.alloc(vertices * 4);
  for (let v = 0; v < vertices; v++) {
    const l = Math.hypot(normal[v * 3], normal[v * 3 + 1], normal[v * 3 + 2]) || 1;
    for (let a = 0; a < 3; a++) q.writeInt8(Math.round(normal[v * 3 + a] / l * 127), v * 4 + a);
  }
  Object.assign(nor, { componentType: 5120, normalized: true, count: vertices, byteOffset: 0 });
  json.bufferViews[nor.bufferView].byteStride = 4;
  swaps.set(nor.bufferView, q);
  const wide = vertices > 65535;
  const r = Buffer.alloc(index.length * (wide ? 4 : 2));
  index.forEach((v, i) => (wide ? r.writeUInt32LE(v, i * 4) : r.writeUInt16LE(v, i * 2)));
  Object.assign(ind, { componentType: wide ? 5125 : 5123, count: index.length, byteOffset: 0 });
  swaps.set(ind.bufferView, r);
  return swaps;
}

const force = process.argv.includes('--force');
const names = process.argv.slice(2).filter((a) => !a.startsWith('--'));
for (const name of names.length ? names : DEFAULT) {
  const file = path.join(DIR, name);
  const glb = readGlb(file);
  if (glb.json.asset.extras?.holes === MARK && !force) { console.log(name, 'already closed'); continue; }
  const swaps = new Map();
  for (const mesh of glb.json.meshes) for (const primitive of mesh.primitives) {
    const attributes = Object.keys(primitive.attributes);
    if (attributes.some((a) => a !== 'POSITION' && a !== 'NORMAL')) throw new Error(`${name}: only positions and normals are handled, not ${attributes}`);
    const result = close(readAccessor(glb, primitive.attributes.POSITION), readAccessor(glb, primitive.attributes.NORMAL), Array.from(readAccessor(glb, primitive.indices)));
    console.log(name, JSON.stringify(result.report));
    for (const [view, bytes] of store(glb, primitive, result)) swaps.set(view, bytes);
  }
  glb.json.asset.extras = { ...glb.json.asset.extras, holes: MARK };
  writeGlb(file, glb, swaps);
}
