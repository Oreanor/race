import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildTopology, patch, weld } from '../src/app/wheels/core/topology.ts';
import { BODY, cutAll, fitCutters, type Cutter } from '../src/app/wheels/core/autoCut.ts';
import { buildBody, indexedBody, symmetryPlane, type Soup } from '../src/app/wheels/core/body.ts';
import { axleCount, guessCutters } from '../src/app/wheels/core/seeds.ts';
import { eachOfRuns, frameOf, ringFromFile, ringToFile, runs } from '../src/app/wheels/core/wheelsFile.ts';

// ── a car made by hand: a box on four tyres, each tyre a piece of its own ──────────────

type Mesh = { position: number[]; index: number[] };

/** A grid of quads between rows of points; rows share their points, so the surface is one piece. */
function skin(mesh: Mesh, rows: number[][][], closed: boolean) {
  const base = mesh.position.length / 3, n = rows[0].length;
  for (const row of rows) for (const p of row) mesh.position.push(p[0], p[1], p[2]);
  for (let r = 0; r + 1 < rows.length; r++) for (let i = 0; i < (closed ? n : n - 1); i++) {
    const a = base + r * n + i, b = base + r * n + (i + 1) % n, c = a + n, d = b + n;
    mesh.index.push(a, b, d, a, d, c);
  }
}

const STEPS = 48;
/** Points round an axle, going the way that makes a skin over them face out of a wheel on the `out` side. */
const around = (x: number, y: number, radius: number, z: number, out: 1 | -1) => Array.from({ length: STEPS }, (_, i) => {
  const a = -i / STEPS * Math.PI * 2 * out;
  return [x + Math.cos(a) * radius, y + Math.sin(a) * radius, z];
});

/** A tyre with its two faces, a piece of its own. `out`: the side of the car it is on. */
const TYRE_TRIANGLES = STEPS * 2 * 5;
function tyre(mesh: Mesh, x: number, y: number, r: number, face: number, width: number, out: 1 | -1) {
  const ring = (radius: number, z: number) => around(x, y, radius, z, out);
  const back = face - out * width;
  skin(mesh, [ring(r * 0.3, face), ring(r * 0.7, face), ring(r, face), ring(r, (face + back) / 2), ring(r, back), ring(r * 0.5, back)], true);
}

function box(mesh: Mesh, min: number[], max: number[], cells = 6) {
  // six faces from one lattice of points, welded later by place
  const at = (u: number, v: number, w: number) => [min[0] + (max[0] - min[0]) * u, min[1] + (max[1] - min[1]) * v, min[2] + (max[2] - min[2]) * w];
  const face = (point: (s: number, t: number) => number[]) => skin(mesh, Array.from({ length: cells + 1 }, (_, r) => Array.from({ length: cells + 1 }, (_, i) => point(i / cells, r / cells))), false);
  face((s, t) => at(s, t, 1)); face((s, t) => at(1 - s, t, 0));
  face((s, t) => at(1, t, 1 - s)); face((s, t) => at(0, t, s));
  face((s, t) => at(s, 1, 1 - t)); face((s, t) => at(s, 0, t));
}

const wheels = [
  // the two sides of an axle never quite agree: that is the point
  { x: -1.2, y: 0.3, r: 0.3, face: 0.85, width: 0.2, side: 1 },
  { x: -1.17, y: 0.315, r: 0.31, face: -0.86, width: 0.21, side: -1 },
  { x: 1.25, y: 0.33, r: 0.33, face: 0.84, width: 0.22, side: 1 },
  { x: 1.27, y: 0.32, r: 0.32, face: -0.85, width: 0.2, side: -1 },
] as const;

function toyCar(extra?: (mesh: Mesh) => void) {
  const mesh: Mesh = { position: [], index: [] };
  box(mesh, [-2, 0.4, -0.8], [2, 1.3, 0.8]);
  const bodyTriangles = mesh.index.length / 3;
  for (const w of wheels) tyre(mesh, w.x, w.y, w.r, w.face, w.width, w.side);
  extra?.(mesh);
  const position = new Float32Array(mesh.position), index = new Uint32Array(mesh.index);
  return { topology: buildTopology(position, index), bodyTriangles, position, index };
}

const guessesFor = (off: number): Cutter[] => wheels.map(w => ({
  x: w.x + off * w.r, y: w.y + off * 0.5 * w.r, r: w.r * (1 - off * 0.3), face: w.side * 0.8, width: w.r * 0.62, side: w.side, margin: 0.05, depth: 1.15,
}));

test('vertices at one place are one, and what shares them is one island', () => {
  const position = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, /* the same edge again */ 1, 0, 0, 0, 1, 0, 1, 1, 0, /* apart */ 5, 0, 0, 6, 0, 0, 5, 1, 0]);
  const topology = buildTopology(position, new Uint32Array([0, 1, 2, 3, 5, 4, 6, 7, 8]));
  assert.equal(weld(position).count, 7);
  assert.equal(topology.islands, 2);
  assert.equal(topology.island[0], topology.island[1]);
  assert.notEqual(topology.island[0], topology.island[2]);
  assert.ok(Math.abs(topology.area[0] - 0.5) < 1e-6);
  // a flood stays inside what it is allowed, and leaves its scratch space clean
  const marks = new Uint8Array(3);
  assert.deepEqual(patch(topology, 0, () => true, marks).sort(), [0, 1]);
  assert.deepEqual(patch(topology, 0, t => t === 0, marks), [0]);
  assert.deepEqual([...marks], [0, 0, 0]);
});

test('each tyre is found on its own, from a guess a third of a radius off', () => {
  const { topology } = toyCar();
  const found = fitCutters(topology, guessesFor(0.3));
  found.forEach((cutter, k) => {
    const w = wheels[k], near = w.r * 0.06;
    assert.ok(Math.abs(cutter.x - w.x) < near && Math.abs(cutter.y - w.y) < near, `wheel ${k}: centre ${cutter.x.toFixed(3)}, ${cutter.y.toFixed(3)} for ${w.x}, ${w.y}`);
    assert.ok(Math.abs(cutter.r - w.r) < near, `wheel ${k}: radius ${cutter.r.toFixed(3)} for ${w.r}`);
    assert.ok(Math.abs(cutter.face - w.face) < w.width * 0.2, `wheel ${k}: face ${cutter.face.toFixed(3)} for ${w.face}`);
    assert.ok(Math.abs(cutter.width - w.width) < w.width * 0.25, `wheel ${k}: width ${cutter.width.toFixed(3)} for ${w.width}`);
  });
  // the left and the right of an axle keep their own places
  assert.ok(found[1].x - found[0].x > 0.01 && found[1].r > found[0].r);
});

test('the cut takes whole tyres and leaves the body whole', () => {
  const { topology, bodyTriangles } = toyCar();
  const assign = cutAll(topology, fitCutters(topology, guessesFor(0.2)));
  assert.equal(topology.triangles, bodyTriangles + 4 * TYRE_TRIANGLES);
  assert.equal(topology.islands, 5);
  for (let t = 0; t < topology.triangles; t++) {
    const expected = t < bodyTriangles ? BODY : Math.floor((t - bodyTriangles) / TYRE_TRIANGLES);
    assert.equal(assign[t], expected, `triangle ${t}`);
  }
});

test('an arch that dips into the cut stays on the body', () => {
  // a wing over the first wheel: a surface that comes in close round the tyre and runs on past the cut
  const w = wheels[0];
  let wing = 0;
  const { topology, bodyTriangles } = toyCar((mesh) => {
    const before = mesh.index.length;
    const arc = (radius: number, z: number) => Array.from({ length: 25 }, (_, i) => {
      const a = Math.PI * (0.1 + 0.8 * i / 24);
      return [w.x + Math.cos(a) * radius, w.y + Math.sin(a) * radius, z];
    });
    skin(mesh, [arc(w.r * 1.6, 0.8), arc(w.r * 1.25, 0.8), arc(w.r * 1.03, 0.8), arc(w.r * 1.03, 0.7)], false);
    wing = (mesh.index.length - before) / 3;
  });
  const cutters = fitCutters(topology, guessesFor(0.1));
  const assign = cutAll(topology, cutters);
  const first = topology.triangles - wing;
  let taken = 0;
  for (let t = first; t < topology.triangles; t++) if (assign[t] !== BODY) taken++;
  assert.equal(taken, 0, 'the wing is the body\'s');
  let tyreTaken = 0;
  for (let t = bodyTriangles; t < first; t++) if (assign[t] === 0) tyreTaken++;
  assert.equal(tyreTaken, TYRE_TRIANGLES, 'and the tyre under it is still cut whole');
});

test('a tyre grown into the body is still cut: it has tread all the way round', () => {
  const w = wheels[0];
  let web = 0;
  const { topology, bodyTriangles } = toyCar((mesh) => {
    // the first tyre's inner edge is joined by a web of triangles to a panel that runs far past the cut
    const before = mesh.index.length;
    const inner = around(w.x, w.y, w.r * 0.5, w.face - w.side * w.width, w.side);
    const onBody = inner.map(p => [p[0], Math.max(0.4, p[1]), 0.8]);
    const far = inner.map(p => [w.x + (p[0] - w.x) * 6, 0.4 + Math.abs(p[1] - w.y) * 2, 0.8]);
    skin(mesh, [inner, onBody, far], true);
    web = (mesh.index.length - before) / 3;
    // and the wheel has a hubcap of its own, so "this wheel has no surface of its own" is not what saves the tyre
    skin(mesh, [0.05, 0.4, 0.75].map(share => around(w.x, w.y, w.r * share, w.face + 0.01, w.side)), true);
  });
  assert.equal(topology.island[bodyTriangles], topology.island[bodyTriangles + 4 * TYRE_TRIANGLES + web - 1], 'tyre and web are one surface');
  const assign = cutAll(topology, fitCutters(topology, guessesFor(0.1)));
  const perTyre = TYRE_TRIANGLES;
  let taken = 0;
  for (let t = bodyTriangles; t < bodyTriangles + perTyre; t++) if (assign[t] === 0) taken++;
  assert.ok(taken >= perTyre * 0.9, `${taken} of the fused tyre's ${perTyre} triangles are cut`);
  // the far band of the web is the panel: it stays
  let panel = 0;
  for (let t = topology.triangles - STEPS * 4 - STEPS * 2; t < topology.triangles - STEPS * 4; t++) if (assign[t] !== BODY) panel++;
  assert.equal(panel, 0, 'the panel it grew into stays on the body');
  let far = 0;
  for (let t = 0; t < bodyTriangles; t++) if (assign[t] !== BODY) far++;
  assert.equal(far, 0, 'and the body it grew into is not');
});

// ── the body: what is left, reflected ─────────────────────────────────────────────────

function soupOf(position: Float32Array, index: Uint32Array): Soup {
  const normal = new Float32Array(position.length), uv = new Float32Array(position.length / 3 * 2);
  for (let t = 0; t < index.length; t += 3) {
    const [a, b, c] = [index[t] * 3, index[t + 1] * 3, index[t + 2] * 3];
    const ux = position[b] - position[a], uy = position[b + 1] - position[a + 1], uz = position[b + 2] - position[a + 2];
    const vx = position[c] - position[a], vy = position[c + 1] - position[a + 1], vz = position[c + 2] - position[a + 2];
    const n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx], length = Math.hypot(...n) || 1;
    for (const i of [a, b, c]) { normal[i] = n[0] / length; normal[i + 1] = n[1] / length; normal[i + 2] = n[2] / length; }
  }
  for (let v = 0; v < uv.length / 2; v++) { uv[v * 2] = position[v * 3]; uv[v * 2 + 1] = position[v * 3 + 2]; }
  return { position, normal, uv, index, group: new Uint16Array(index.length / 3) };
}

test('the middle of the car is the middle of its outline, whatever sticks out on one side', () => {
  const plain = toyCar().topology;
  assert.ok(Math.abs(symmetryPlane(plain)) < 0.02);
  // a door mirror on the left only: the bounds move, the middle does not
  const lopsided = toyCar(mesh => box(mesh, [-0.6, 1.0, 0.8], [-0.5, 1.1, 1.2], 1)).topology;
  assert.ok((lopsided.min[2] + lopsided.max[2]) / 2 > 0.15);
  assert.ok(Math.abs(symmetryPlane(lopsided)) < 0.02);
});

test('a reflected body is one half twice: cut along the plane, the same on both sides, facing out', () => {
  // the left side has a bump the right has not
  const { position, index, bodyTriangles } = toyCar(mesh => box(mesh, [0.2, 0.6, 0.8], [0.6, 0.9, 0.95], 2));
  const soup = soupOf(position, index);
  const keep = (t: number) => t < bodyTriangles || t >= bodyTriangles + 4 * TYRE_TRIANGLES;
  const widest = (built: { position: Float32Array }) => {
    let low = Infinity, high = -Infinity;
    for (let i = 2; i < built.position.length; i += 3) { low = Math.min(low, built.position[i]); high = Math.max(high, built.position[i]); }
    return [low, high];
  };
  const asIs = buildBody(soup, keep, null);
  assert.equal(asIs.position.length / 9, bodyTriangles + 6 * 8, 'unreflected: just what is kept');
  assert.deepEqual(widest(asIs).map(v => +v.toFixed(2)), [-0.8, 0.95]);

  // a plane through the middle of the lattice, and one that cuts triangles in two
  for (const [plane, side] of [[0, 1], [0, -1], [0.13, 1], [-0.07, -1]] as const) {
    const built = buildBody(soup, keep, { plane, side });
    const expected = side === 1 ? [2 * plane - 0.95, 0.95] : [-0.8, 2 * plane + 0.8];
    assert.deepEqual(widest(built).map(v => +v.toFixed(2)), expected.map(v => +v.toFixed(2)), `${side === 1 ? 'left' : 'right'} half on both sides of ${plane}`);
    // every corner has its reflection, and no triangle crosses the plane
    const seen = new Set<string>();
    const key = (x: number, y: number, z: number) => `${x.toFixed(3)}|${y.toFixed(3)}|${(Math.abs(z) < 5e-4 ? 0 : z).toFixed(3)}`;
    for (let i = 0; i < built.position.length; i += 3) seen.add(key(built.position[i], built.position[i + 1], built.position[i + 2] - plane));
    for (let i = 0; i < built.position.length; i += 3) assert.ok(seen.has(key(built.position[i], built.position[i + 1], plane - built.position[i + 2])));
    for (let t = 0; t < built.position.length; t += 9) {
      const zs = [built.position[t + 2] - plane, built.position[t + 5] - plane, built.position[t + 8] - plane];
      assert.ok(Math.min(...zs) >= -1e-6 || Math.max(...zs) <= 1e-6, 'a triangle lies on one side');
      // the way a triangle is wound agrees with its normals: the reflection is not inside out
      const p = built.position, n = built.normal;
      const ux = p[t + 3] - p[t], uy = p[t + 4] - p[t + 1], uz = p[t + 5] - p[t + 2], vx = p[t + 6] - p[t], vy = p[t + 7] - p[t + 1], vz = p[t + 8] - p[t + 2];
      const facing = (uy * vz - uz * vy) * n[t] + (uz * vx - ux * vz) * n[t + 1] + (ux * vy - uy * vx) * n[t + 2];
      assert.ok(facing > 0, 'wound the way it faces');
    }
    assert.equal(built.groups.reduce((sum, g) => sum + g.count, 0), built.position.length / 3);
  }
});

test('a body kept as it is shares its corners and has the same triangles as one built corner by corner', () => {
  const { position, index, bodyTriangles } = toyCar(mesh => box(mesh, [0.2, 0.6, 0.8], [0.6, 0.9, 0.95], 2));
  const soup = soupOf(position, index);
  // a couple of materials, in runs
  soup.group.fill(1, Math.floor(bodyTriangles / 2));
  const keep = (t: number) => t < bodyTriangles || t >= bodyTriangles + 4 * TYRE_TRIANGLES;
  const flat = buildBody(soup, keep, null), shared = indexedBody(soup, keep);
  assert.equal(shared.index.length, flat.position.length / 3);
  assert.ok(shared.position.length < flat.position.length / 2, 'corners are shared');
  for (let c = 0; c < shared.index.length; c++) {
    const v = shared.index[c];
    for (let k = 0; k < 3; k++) {
      assert.equal(shared.position[v * 3 + k], flat.position[c * 3 + k]);
      assert.equal(shared.normal[v * 3 + k], flat.normal[c * 3 + k]);
    }
    for (let k = 0; k < 2; k++) assert.equal(shared.uv[v * 2 + k], flat.uv[c * 2 + k]);
  }
  assert.deepEqual(shared.groups, flat.groups, 'the runs of a material count corners alike');
});

test('the saved file: runs of triangles and places in car lengths both come back', () => {
  const picked = new Set([0, 1, 2, 7, 9, 10, 41]);
  const list = runs(42, t => picked.has(t));
  assert.deepEqual(list, [0, 3, 7, 1, 9, 2, 41, 1]);
  const back: number[] = [];
  eachOfRuns(list, t => back.push(t));
  assert.deepEqual(back, [...picked]);
  assert.deepEqual(runs(5, () => false), []);

  const frame = frameOf([-2, 0.1, -0.9], [2.4, 1.5, 0.8]);
  const cutter: Cutter = { x: -1.2, y: 0.42, r: 0.3, face: 0.78, width: 0.2, side: 1, margin: 0.07, depth: 1.1 };
  const stored = ringToFile(cutter, frame);
  assert.ok(Math.abs(stored.r - 0.3 / 4.4) < 1e-5 && Math.abs(stored.y - 0.32 / 4.4) < 1e-5, 'in lengths of the car, up from its lowest point');
  assert.equal(stored.margin, 0.07);
  const again = ringFromFile(stored, frame);
  for (const k of ['x', 'y', 'r', 'face', 'width'] as const) assert.ok(Math.abs(again[k] - cutter[k]) < 1e-4, k);
});

// ── the real cars ─────────────────────────────────────────────────────────────────────

const GET = { 5120: 'getInt8', 5121: 'getUint8', 5122: 'getInt16', 5123: 'getUint16', 5125: 'getUint32', 5126: 'getFloat32' } as const;
const SIZE = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 } as const;

type Gltf = {
  scene?: number; scenes: { nodes: number[] }[];
  nodes: { mesh?: number; children?: number[]; matrix?: number[]; rotation?: number[]; scale?: number[]; translation?: number[] }[];
  meshes: { primitives: { attributes: { POSITION: number }; indices: number }[] }[];
  accessors: { bufferView: number; byteOffset?: number; componentType: keyof typeof GET; count: number; type: 'SCALAR' | 'VEC3' }[];
  bufferViews: { byteOffset?: number; byteStride?: number }[];
};

/** Positions and triangles of a GLB, every mesh in the scene's frame, and the positions as stored (to weld by). */
function readGlb(file: string) {
  const data = fs.readFileSync(file);
  const jsonLength = data.readUInt32LE(12);
  const json = JSON.parse(data.subarray(20, 20 + jsonLength).toString('utf8')) as Gltf;
  const bin = data.subarray(20 + jsonLength + 8);
  const view = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
  const read = (accessor: number) => {
    const a = json.accessors[accessor], bufferView = json.bufferViews[a.bufferView];
    const size = SIZE[a.componentType], n = a.type === 'VEC3' ? 3 : 1;
    const stride = bufferView.byteStride || size * n, start = (bufferView.byteOffset ?? 0) + (a.byteOffset ?? 0);
    const out = new Float64Array(a.count * n);
    const get = view[GET[a.componentType]] as (offset: number, littleEndian?: boolean) => number;
    for (let i = 0; i < a.count; i++) for (let j = 0; j < n; j++) out[i * n + j] = get.call(view, start + i * stride + j * size, true);
    return out;
  };
  const matrixOf = (node: Gltf['nodes'][number]) => {
    if (node.matrix) return node.matrix;
    const [x, y, z, w] = node.rotation ?? [0, 0, 0, 1], [sx, sy, sz] = node.scale ?? [1, 1, 1], [tx, ty, tz] = node.translation ?? [0, 0, 0];
    return [
      (1 - 2 * (y * y + z * z)) * sx, (2 * (x * y + z * w)) * sx, (2 * (x * z - y * w)) * sx, 0,
      (2 * (x * y - z * w)) * sy, (1 - 2 * (x * x + z * z)) * sy, (2 * (y * z + x * w)) * sy, 0,
      (2 * (x * z + y * w)) * sz, (2 * (y * z - x * w)) * sz, (1 - 2 * (x * x + y * y)) * sz, 0,
      tx, ty, tz, 1];
  };
  const times = (a: number[], b: number[]) => {
    const out = new Array<number>(16).fill(0);
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) out[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
    return out;
  };
  const position: number[] = [], stored: number[] = [], group: number[] = [], index: number[] = [];
  let mesh = 0;
  const visit = (at: number, parent: number[]) => {
    const node = json.nodes[at], m = times(parent, matrixOf(node));
    if (node.mesh !== undefined) for (const primitive of json.meshes[node.mesh].primitives) {
      const base = position.length / 3, points = read(primitive.attributes.POSITION);
      for (let v = 0; v < points.length; v += 3) {
        const x = points[v], y = points[v + 1], z = points[v + 2];
        position.push(m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]);
        stored.push(x, y, z);
        group.push(mesh);
      }
      for (const i of read(primitive.indices)) index.push(base + i);
      mesh++;
    }
    for (const child of node.children ?? []) visit(child, m);
  };
  for (const root of json.scenes[json.scene ?? 0].nodes) visit(root, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  return { position: new Float32Array(position), index: new Uint32Array(index), welded: weld(stored, group) };
}

test('every car model: each wheel found on the ground, like its twin, and cut', () => {
  const folder = new URL('../public/models/', import.meta.url);
  const files = fs.readdirSync(folder).filter(file => file.endsWith('.glb'));
  assert.ok(files.length >= 29);
  for (const file of files) {
    const name = file.slice(0, -4);
    assert.ok(axleCount(name) >= 2, `${name} has no wheel guesses: add it to core/seeds.ts`);
    const glb = readGlb(fileURLToPath(new URL(file, folder)));
    const topology = buildTopology(glb.position, glb.index, glb.welded);
    const length = topology.max[0] - topology.min[0];
    const cutters = fitCutters(topology, guessCutters(name, topology));
    const assign = cutAll(topology, cutters);
    const taken = cutters.map(() => 0);
    for (let t = 0; t < topology.triangles; t++) if (assign[t] !== BODY) taken[assign[t]]++;
    cutters.forEach((cutter, k) => {
      const where = `${name}, wheel ${k}`;
      assert.ok(cutter.r > length * 0.045 && cutter.r < length * 0.14, `${where}: radius ${(cutter.r / length).toFixed(3)} of the car's length`);
      // generated cars stand a little unevenly; a wheel is still near the ground
      const gap = (cutter.y - cutter.r - topology.min[1]) / cutter.r;
      assert.ok(gap > -0.12 && gap < 0.2, `${where}: ${(gap * 100).toFixed(0)}% of its radius off the ground`);
      // from a Ford's bicycle tyres to a Batmobile's rollers
      assert.ok(cutter.width > cutter.r * 0.25 && cutter.width < cutter.r * 1.6, `${where}: ${(cutter.width / cutter.r).toFixed(2)} radii wide`);
      assert.ok(taken[k] >= 150, `${where}: only ${taken[k]} triangles cut`);
      const twin = cutters[k ^ 1];
      assert.ok(Math.abs(cutter.x - twin.x) < cutter.r * 0.2 && Math.abs(cutter.y - twin.y) < cutter.r * 0.2 && Math.abs(cutter.r - twin.r) < cutter.r * 0.15, `${where}: not where its twin is`);
      assert.ok(taken[k] > taken[k ^ 1] * 0.5, `${where}: ${taken[k]} triangles for its twin's ${taken[k ^ 1]}`);
    });
    const wheelsShare = taken.reduce((sum, n) => sum + n, 0) / topology.triangles;
    assert.ok(wheelsShare < 0.75, `${name}: ${(wheelsShare * 100).toFixed(0)}% of the car went to its wheels`);
  }
});
