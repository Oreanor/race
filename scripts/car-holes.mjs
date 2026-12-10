// Closes the small holes in the car models in public/models: a few triangles missing from a
// bonnet or a door, a gap into the body. Only plain gaps: a ring of a few corners, short
// sides, lying flat, in a surface bigger than the hole. Round openings (washer jets, exhausts)
// have more corners and stay; so do cracks between panels whose edges do not meet corner to
// corner (their rings never close), and loose flat pieces (a grille card is a ring too).
// A patch's corners are copies of the hole's, all taking one colour: the middle of a
// triangle at the hole's edge (the corners' own places in the picture can be far apart).
// The far stand-ins are left as they are. A model done once is marked (asset.extras.holes).
// Run: node scripts/car-holes.mjs [name.glb …]   (--force: again)
import fs from 'node:fs';
import path from 'node:path';
import earcut from 'earcut';
import { COMPONENT, WIDTH, readAccessor, readGlb, viewBytes, writeGlb } from './glb.mjs';

const DIR = 'public/models';
const MARK = 'closed 1';
/** at most this many corners round a hole: three missing triangles leave five */
const MOST_CORNERS = 8;
/** no side of a hole longer than this share of the car's length */
const LONGEST_SIDE = 0.08;
/** how far a corner may stand off the hole's plane, as a share of the hole's longest side */
const FLATNESS = 0.2;

const minus = (p, q) => [p[0] - q[0], p[1] - q[1], p[2] - q[2]];
const cross = (p, q) => [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
const dot = (p, q) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];

/**
 * The holes of one mesh. `position`: three numbers a vertex, `index`: three vertices a
 * triangle, `length`: the car's length in the same units. Returns the patches: `corners`,
 * three vertices a triangle (the hole's own), and `paint`, a triangle at the hole's edge for
 * each, whose middle colour it takes.
 */
function findHoles(position, index, length) {
  const triangles = index.length / 3;
  // vertices at one place are one (the model splits them where its picture is cut)
  const ids = new Uint32Array(position.length / 3), seen = new Map();
  for (let v = 0; v < ids.length; v++) {
    const key = `${position[v * 3]},${position[v * 3 + 1]},${position[v * 3 + 2]}`;
    let id = seen.get(key);
    if (id === undefined) seen.set(key, id = seen.size);
    ids[v] = id;
  }
  const corner = index.map(i => ids[i]), places = seen.size;
  const at = v => [position[v * 3], position[v * 3 + 1], position[v * 3 + 2]];
  const area = t => Math.hypot(...cross(minus(at(index[t * 3 + 1]), at(index[t * 3])), minus(at(index[t * 3 + 2]), at(index[t * 3])))) / 2;

  // the triangles round each place, and the pieces (triangles joined through shared places)
  const fanStart = new Uint32Array(places + 1), fan = new Uint32Array(corner.length), filled = new Uint32Array(places);
  for (const c of corner) fanStart[c + 1]++;
  for (let p = 0; p < places; p++) fanStart[p + 1] += fanStart[p];
  for (let i = 0; i < corner.length; i++) fan[fanStart[corner[i]] + filled[corner[i]]++] = (i / 3) | 0;
  const parent = Uint32Array.from({ length: places }, (_, p) => p);
  const root = p => { while (parent[p] !== p) p = parent[p] = parent[parent[p]]; return p; };
  for (let t = 0; t < triangles; t++) for (let k = 1; k < 3; k++) parent[root(corner[t * 3 + k])] = root(corner[t * 3]);
  const pieceArea = new Map();
  for (let t = 0; t < triangles; t++) {
    const piece = root(corner[t * 3]);
    pieceArea.set(piece, (pieceArea.get(piece) ?? 0) + area(t));
  }

  // an edge of one triangle only: the hole runs along it the other way round
  const alone = (a, b) => {
    let count = 0;
    for (let f = fanStart[a]; f < fanStart[a + 1]; f++) {
      const t = fan[f] * 3;
      if (corner[t] === b || corner[t + 1] === b || corner[t + 2] === b) count++;
    }
    return count === 1;
  };
  const ways = new Map(), vertexOf = new Map();
  for (let t = 0; t < triangles; t++) for (let k = 0; k < 3; k++) {
    const i = index[t * 3 + k], j = index[t * 3 + (k + 1) % 3], a = ids[i], b = ids[j];
    if (!alone(a, b)) continue;
    if (!ways.has(b)) ways.set(b, []);
    ways.get(b).push({ to: a, triangle: t, used: false });
    vertexOf.set(a, i);
    vertexOf.set(b, j);
  }
  const place = p => at(vertexOf.get(p));

  const corners = [], paint = [];
  for (const [start, leaving] of ways) for (const first of leaving) {
    if (first.used) continue;
    first.used = true;
    // walked with the hole on the left, back round to where it began
    const ring = [start];
    let way = first, plain = true;
    while (way.to !== start) {
      const p = way.to;
      if (ring.length >= MOST_CORNERS || ring.includes(p)) { plain = false; break; }
      const from = place(ring[ring.length - 1]), here = place(p);
      ring.push(p);
      const open = (ways.get(p) ?? []).filter(w => !w.used);
      if (!open.length) { plain = false; break; }
      // where two holes touch at a corner, the sharpest turn left stays on this one
      let best = open[0];
      if (open.length > 1) {
        const t = way.triangle * 3, [a, b, c] = [at(index[t]), at(index[t + 1]), at(index[t + 2])];
        const facing = cross(minus(b, a), minus(c, a)), heading = minus(here, from);
        const turn = w => { const out = minus(place(w.to), here); return Math.atan2(dot(facing, cross(heading, out)) / Math.hypot(...facing), dot(heading, out)); };
        for (const w of open) if (turn(w) > turn(best)) best = w;
      }
      best.used = true;
      way = best;
    }
    if (!plain || ring.length < 3) continue;

    const points = ring.map(place);
    let longest = 0;
    const normal = [0, 0, 0], middle = [0, 0, 0];
    points.forEach((p, k) => {
      const q = points[(k + 1) % points.length];
      longest = Math.max(longest, Math.hypot(...minus(q, p)));
      // Newell: the ring's facing, the way its corners go round
      normal[0] += (p[1] - q[1]) * (p[2] + q[2]);
      normal[1] += (p[2] - q[2]) * (p[0] + q[0]);
      normal[2] += (p[0] - q[0]) * (p[1] + q[1]);
      for (let a = 0; a < 3; a++) middle[a] += p[a] / points.length;
    });
    const size = Math.hypot(...normal);
    if (longest > length * LONGEST_SIDE || size === 0) continue;
    const n = normal.map(x => x / size);
    if (points.some(p => Math.abs(dot(minus(p, middle), n)) > longest * FLATNESS)) continue;
    // a loose flat piece lies all inside its own edge (its area no more than twice the ring's,
    // which is half the Newell length): not a hole
    if (pieceArea.get(root(ring[0])) < size) continue;

    // laid flat on the hole's plane and cut into triangles that face the way the ring goes round
    const u = Math.abs(n[0]) < 0.9 ? [0, -n[2], n[1]] : [-n[2], 0, n[0]];
    const ul = Math.hypot(...u);
    for (let a = 0; a < 3; a++) u[a] /= ul;
    const w = cross(n, u);
    const cut = earcut(points.flatMap(p => [dot(p, u), dot(p, w)]));
    for (let k = 0; k + 2 < cut.length; k += 3) {
      const [a, b, c] = [cut[k], cut[k + 1], cut[k + 2]];
      const facing = dot(cross(minus(points[b], points[a]), minus(points[c], points[a])), n);
      for (const i of facing >= 0 ? [a, b, c] : [a, c, b]) corners.push(vertexOf.get(ring[i]));
      paint.push(first.triangle);
    }
  }
  return { corners, paint };
}

/** Room for `extra` more bytes in a buffer view right after `end`; what lay behind moves on. */
function grow(glb, views, view, end, extra) {
  const { json } = glb;
  const bytes = views.get(view) ?? Buffer.from(viewBytes(glb, view));
  views.set(view, Buffer.concat([bytes.subarray(0, end), Buffer.alloc(extra), bytes.subarray(end)]));
  for (const accessor of json.accessors) if (accessor.bufferView === view && (accessor.byteOffset ?? 0) >= end) accessor.byteOffset = (accessor.byteOffset ?? 0) + extra;
  return views.get(view);
}

/** Puts `patches` into one primitive of the file: new vertices at the end, new triangles after the old. */
function patchPrimitive(glb, views, primitive, oldIndex, { corners, paint }) {
  const { json } = glb;
  const indexAccessor = json.accessors[primitive.indices];
  const [, indexBytes] = COMPONENT[indexAccessor.componentType];
  const attributes = Object.entries(primitive.attributes).map(([name, a]) => ({ name, accessor: json.accessors[a] }));
  const count = attributes[0].accessor.count, added = corners.length;
  if (count + added > COMPONENT[indexAccessor.componentType][2] && indexAccessor.componentType !== 5125) throw new Error('too many vertices for the index type');

  // the vertices, by the views they are in (one view may hold several attributes, interleaved)
  const byView = new Map();
  for (const attribute of attributes) {
    const list = byView.get(attribute.accessor.bufferView) ?? [];
    list.push(attribute);
    byView.set(attribute.accessor.bufferView, list);
  }
  for (const [view, list] of byView) {
    const stride = json.bufferViews[view].byteStride || WIDTH[list[0].accessor.type] * COMPONENT[list[0].accessor.componentType][1];
    const base = Math.min(...list.map(a => a.accessor.byteOffset ?? 0)), end = base + count * stride;
    const extra = Math.ceil(added * stride / 4) * 4;
    const bytes = grow(glb, views, view, end, extra);
    for (const { name, accessor } of list) {
      const [get, size] = COMPONENT[accessor.componentType], set = get.replace('get', 'set'), width = WIDTH[accessor.type];
      const offset = accessor.byteOffset ?? 0, data = new DataView(bytes.buffer, bytes.byteOffset);
      const read = (v, c) => data[get](offset + v * stride + c * size, true);
      corners.forEach((v, k) => {
        const t = paint[(k / 3) | 0];
        for (let c = 0; c < width; c++) {
          // texture: the middle of the triangle the patch is painted from; the rest as the corner has it
          let value = read(v, c);
          if (name.startsWith('TEXCOORD')) {
            value = (read(oldIndex[t * 3], c) + read(oldIndex[t * 3 + 1], c) + read(oldIndex[t * 3 + 2], c)) / 3;
            if (accessor.componentType !== 5126) value = Math.round(value);
          }
          data[set](offset + (count + k) * stride + c * size, value, true);
        }
      });
      accessor.count = count + added;
    }
  }

  // the triangles, after the old ones
  const end = (indexAccessor.byteOffset ?? 0) + indexAccessor.count * indexBytes;
  const bytes = grow(glb, views, indexAccessor.bufferView, end, Math.ceil(added * indexBytes / 4) * 4);
  const data = new DataView(bytes.buffer, bytes.byteOffset), set = COMPONENT[indexAccessor.componentType][0].replace('get', 'set');
  for (let k = 0; k < added; k++) data[set](end + k * indexBytes, count + k, true);
  indexAccessor.count += added;
  if (indexAccessor.max) indexAccessor.max = [count + added - 1];
}

const args = process.argv.slice(2);
const force = args.includes('--force');
const names = args.filter((a) => !a.startsWith('--'));
const files = (names.length ? names : fs.readdirSync(DIR).filter((f) => f.endsWith('.glb'))).sort();
for (const name of files) {
  const file = path.join(DIR, name);
  const glb = readGlb(file);
  if (glb.json.asset.extras?.holes === MARK && !force) { console.log(`${name}: done before`); continue; }
  const primitives = glb.json.meshes.flatMap(mesh => mesh.primitives);
  // all read before anything moves; the car's length from its biggest mesh
  const read = primitives.map(p => ({ position: readAccessor(glb, p.attributes.POSITION), index: Array.from(readAccessor(glb, p.indices)) }));
  let length = 0;
  for (const { position } of read) for (const axis of [0, 2]) {
    let low = Infinity, high = -Infinity;
    for (let i = axis; i < position.length; i += 3) { low = Math.min(low, position[i]); high = Math.max(high, position[i]); }
    length = Math.max(length, high - low);
  }
  const views = new Map();
  let closed = 0;
  primitives.forEach((primitive, k) => {
    const patches = findHoles(read[k].position, read[k].index, length);
    if (!patches.corners.length) return;
    patchPrimitive(glb, views, primitive, read[k].index, patches);
    closed += patches.paint.length;
  });
  glb.json.asset.extras = { ...glb.json.asset.extras, holes: MARK };
  writeGlb(file, glb, views);
  console.log(`${name}: ${closed} triangles put in`);
}
