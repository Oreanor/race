// node scripts/police-copter.mjs path/to/police_copter.glb
// Use the original geometry. Cut the livery into the surface, with no textures or UVs.
import { writeFileSync } from 'node:fs';
import { Color, Vector3 } from 'three';
import { MeshoptEncoder } from 'meshoptimizer';
import { glbBytes, MESHOPT, readAccessor, readGlb } from './glb.mjs';
import { POLICE_COPTER_LENGTH } from '../src/game/mech/MechSpec.ts';

const glb = readGlb(process.argv[2] ?? 'docs/police_copter.glb');
const { json } = glb;
const primitive = json.meshes[0].primitives[0];
const read = key => readAccessor(glb, primitive.attributes[key]);
const positions = read('POSITION'), normals = read('NORMAL');
const index = readAccessor(glb, primitive.indices);
const count = positions.length / 3;
if (count !== 3506 || index.length !== 12948) throw Error('Expected the original police helicopter');

const parent = Array.from({ length: count }, (_, i) => i);
const root = i => parent[i] === i ? i : (parent[i] = root(parent[i]));
const weld = new Map();
for (let i = 0; i < count; i++) {
  const key = positions.subarray(3 * i, 3 * i + 3).join();
  if (weld.has(key)) parent[i] = weld.get(key);
  else weld.set(key, i);
}
for (let i = 0; i < index.length; i++) parent[root(index[i])] = root(index[i - i % 3]);
const pieces = Object.values(Object.groupBy(index, root)).sort((a, b) => b.length - a.length);
if (pieces.length !== 17) throw Error('Unexpected airframe topology');

// Metres, +Z nose. Keep the two main blades (7, 8) on their shaft. Replace
// the incomplete tail rotor (1), nose fittings (9, 10) and lamp (11, 12) in code.
const scale = POLICE_COPTER_LENGTH / 16383;
const origin = [7351, 0, 11701];
const pearl = '#eef4fa', blue = '#164580', cyan = '#32bced', frame = '#152032';
const glass = '#254761', steel = '#424e5b', yellow = '#ffb829';
const vertex = i => [...origin.map((v, k) => (positions[3 * i + k] - v) * scale), ...normals.slice(i * 3, i * 3 + 3)];
// The source has a raised, serrated seam down the centre of its windscreen
// and several steps through each side pane. Fit a shared smooth cross-section
// to the cockpit, blending it into the original nose, roof and rear cabin.
const smooth = x => Math.max(0, Math.min(1, x));
function fair([x, y, z, nx, ny, nz]) {
  // Blend the little ridge below the windshield into the round nose.
  if (z > 2.85 && y < 1.33 && Math.abs(x) < 0.39) {
    const t = smooth((0.39 - Math.abs(x)) / 0.19) * smooth((y - 0.81) / 0.14);
    const depth = 3.483 - Math.max(0, 1.16 - y) * 0.94 - Math.max(0, y - 1.205) * 2.08;
    z += (depth - 1.06 * x * x - z) * t;
    nx += (1.55 * x - nx) * t;
  }
  const weight = smooth((y - 1.105) / 0.21) * smooth((2.415 - y) / 0.20) * smooth((z + 0.44) / 0.35);
  if (!weight) return [x, y, z, nx, ny, nz];
  const start = 1.05;
  const half = h => 0.854 - 0.63 * Math.max(0, h - 1.65) ** 2;
  const reach = h => 3.066 - 0.94 * (h - 1.35) - 0.60 * (h - 1.35) ** 2 - start;
  const u = x / half(y), v = Math.max(0, z - start) / reach(y);
  const k = Math.cbrt(Math.abs(u) ** 3 + v ** 3);
  if (k < 0.45) return [x, y, z, nx, ny, nz];
  const mix = (a, b) => a + weight * (b - a);
  const px = mix(x, x / k), pz = mix(z, z <= start ? z : start + (z - start) / k);
  const normal = new Vector3(u * Math.abs(u) / half(y), 0, v * v / reach(y));
  normal.y = (normal.x * u * 1.26 * Math.max(0, y - 1.65) + normal.z * v * (0.94 + 1.2 * (y - 1.35))) / k;
  normal.normalize();
  return [px, y, pz, mix(nx, normal.x), mix(ny, normal.y), mix(nz, normal.z)];
}

let panels = [];
for (const part of [0, 2, 3, 4, 5, 6, 7, 8, 13, 14, 15, 16]) {
  const ids = pieces[part];
  const color = part === 0 ? pearl : part >= 13 && part <= 15 ? blue : [2, 3, 4].includes(part) ? steel : frame;
  for (let i = 0; i < ids.length; i += 3)
    panels.push({ part, color, points: ids.slice(i, i + 3).map(id => part === 0 ? fair(vertex(id)) : vertex(id)) });
}

// Clip convex panels against the boundaries of each painted region. Interpolate
// the normals at every cut so that the paint has no raised edges or z-fighting.
function paint(color, planes, select = p => p.part === 0) {
  const next = [];
  for (const p of panels) {
    if (!select(p) || p.color === color || planes.some(test => p.points.every(v => test(v) <= 0))) {
      next.push(p);
      continue;
    }
    let inside = p.points;
    const scraps = [];
    for (const test of planes) {
      const keep = [], outside = [];
      let a = inside.at(-1), da = test(a);
      for (const b of inside) {
        const db = test(b);
        if (da * db < 0) {
          const cut = a.map((v, k) => v + (b[k] - v) * da / (da - db));
          keep.push(cut);
          outside.push(cut);
        }
        if (db >= 0) keep.push(b);
        if (db <= 0) outside.push(b);
        a = b;
        da = db;
      }
      if (outside.length >= 3) scraps.push({ ...p, points: outside });
      inside = keep;
      if (inside.length < 3) break;
    }
    if (inside.length < 3) next.push(p);
    else next.push(...scraps, { ...p, color, points: inside });
  }
  panels = next;
}
const above = h => ([, y]) => y - h;
const below = h => ([, y]) => h - y;
const forward = d => ([,, z]) => z - d;
const aft = d => ([,, z]) => d - z;

// Tail, fin flash, turbine fairing and two uninterrupted bands around the nose.
paint(blue, [([, y, z]) => y * 1.72 - z - 5.37]);
paint(blue, [aft(-2.53)]);
paint(blue, [above(2.56), aft(0.55)]);
paint(blue, [below(0.71)]);
paint(blue, [above(0.93), below(1.055), forward(-3)]);
paint(cyan, [above(1.083), below(1.14), forward(-3)]);
paint(pearl, [aft(-7.3), above(2.37)]);
paint(cyan, [aft(-7.3), above(2.48), below(2.64)]);
for (const s of [-1, 1]) {
  const side = m => ([x]) => x * s - m;
  paint(yellow, [side(5.16)], p => p.part === 7 || p.part === 8);
  // Matching inset seals and blue-black reflective glazing. The front pillar
  // slopes with the nose. Fit one windscreen and two rows of side windows.
  for (const inset of [0, 0.036]) {
    const color = inset ? glass : frame;
    const windscreen = ([, y, z]) => z + 0.55 * (y - 1.26) - 2.363;
    const sill = 1.403 + inset, top = 2.159 - inset;
    if (s === 1) paint(color, [above(sill), below(top), p => windscreen(p) - inset,
      p => windscreen(p) + p[1] - sill - inset - 0.09]);
    for (const [back, front] of [[-0.039, 0.875], [1.018, 2.21]]) for (const [base, roof] of [[1.27, 1.747], [1.83, 2.132]]) {
      const a = back + inset, b = front - inset, sill = base + inset, top = roof - inset;
      paint(color, [side(0.36), above(sill), below(top), forward(a), aft(b), p => -windscreen(p) - 0.12 - inset,
        ([, y, z]) => y - sill + z - a - 0.067, ([, y, z]) => y - sill + b - z - 0.067,
        ([, y, z]) => top - y + z - a - 0.085, ([, y, z]) => top - y + b - z - 0.085]);
    }
  }
  for (let n = 0; n < 4; n++) {
    const vent = ([, y, z]) => z - 0.42 * (y - 2.57) + 1.05 - n * 0.099;
    paint(frame, [side(0.26), above(2.53), below(2.74), vent, p => 0.05 - vent(p)]);
  }
  // Stencil in physical space. Both sides read left to right, including
  // across the seams in the source mesh. No registration on the tail.
  const strokes = {
    P: [[0,0,1,7],[1,6,5,7],[4,3,5,6],[1,3,4,4]],
    O: [[0,0,1,7],[4,0,5,7],[1,0,4,1],[1,6,4,7]],
    L: [[0,0,1,7],[1,0,5,1]], I: [[0,0,1,7]],
    C: [[0,0,1,7],[1,0,5,1],[1,6,5,7]],
    E: [[0,0,1,7],[1,0,5,1],[1,6,5,7],[1,3,4.5,4]],
  };
  let col = -15.5;
  for (const letter of 'POLICE') {
    for (const [l, b, r, t] of strokes[letter]) {
      const at = n => ([,, z]) => -s * (z + 1.01) - (col + n) * 0.041;
      paint(frame, [side(0.45), above(1.26 + b * 0.05), below(1.26 + t * 0.05), at(l), p => -at(r)(p)]);
    }
    col += letter === 'I' ? 2 : 6;
  }
}

// Three draws: enamel with vertex colours, glass, main rotor. Quantise the
// positions to a quarter millimetre before meshopt, and the normals to bytes.
await MeshoptEncoder.ready;
const out = {
  asset: { version: '2.0', generator: 'CityRider police-copter' },
  extensionsUsed: [MESHOPT, 'KHR_mesh_quantization'], extensionsRequired: [MESHOPT, 'KHR_mesh_quantization'],
  scene: 0, scenes: [{ nodes: [] }], nodes: [], meshes: [], accessors: [], bufferViews: [],
  materials: [0.38, 0.14].map((roughnessFactor, i) => ({
    name: i ? 'glazing' : 'enamel', doubleSided: false,
    pbrMetallicRoughness: { metallicFactor: i ? 0.55 : 0.18, roughnessFactor },
  })),
};
const chunks = [];
let packed = 0, unpacked = 0;
function store(data, stride, type, componentType, options = {}) {
  const count = data.byteLength / stride;
  const mode = type === 'SCALAR' ? 'TRIANGLES' : 'ATTRIBUTES';
  const bytes = MeshoptEncoder.encodeGltfBuffer(new Uint8Array(data.buffer), count, stride, mode);
  const bufferView = out.bufferViews.length;
  out.bufferViews.push({
    buffer: 1, byteOffset: unpacked, byteLength: data.byteLength, target: mode === 'TRIANGLES' ? 34963 : 34962,
    ...(mode === 'ATTRIBUTES' && { byteStride: stride }),
    extensions: { [MESHOPT]: { buffer: 0, byteOffset: packed, byteLength: bytes.length, byteStride: stride, count, mode } },
  });
  const padding = (4 - bytes.length % 4) % 4;
  chunks.push(bytes, Buffer.alloc(padding));
  packed += bytes.length + padding;
  unpacked += (data.byteLength + 3) & ~3;
  return out.accessors.push({ bufferView, type, componentType, count, ...options }) - 1;
}
const rotor = p => p.part === 7 || p.part === 8;
function part(name, select, material, lift = 0) {
  const P = [], N = [], C = [], I = [];
  const vertices = new Map();
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const p of panels.filter(select)) {
    const ids = p.points.map(v => {
      const pos = v.slice(0, 3).map((n, k) => Math.round((k === 1 ? n - lift : n) * 4096) / 4096);
      const n = v.slice(3);
      const nor = n.map(value => Math.round(127 * value / (Math.hypot(...n) || 1)));
      const key = [pos, nor, p.color].join();
      if (!vertices.has(key)) {
        vertices.set(key, vertices.size);
        P.push(...pos);
        N.push(...nor, 0);
        C.push(...new Color(p.color).toArray().map(c => Math.round(c * 255)), 255);
        pos.forEach((value, k) => { min[k] = Math.min(min[k], value); max[k] = Math.max(max[k], value); });
      }
      return vertices.get(key);
    });
    for (let j = 2; j < ids.length; j++) {
      if (new Set([ids[0], ids[j - 1], ids[j]]).size === 3) I.push(ids[0], ids[j - 1], ids[j]);
    }
  }
  const attributes = {
    POSITION: store(Float32Array.from(P), 12, 'VEC3', 5126, { min, max }),
    NORMAL: store(Int8Array.from(N), 4, 'VEC3', 5120, { normalized: true }),
    COLOR_0: store(Uint8Array.from(C), 4, 'VEC4', 5121, { normalized: true }),
  };
  const indices = store(Uint16Array.from(I), 2, 'SCALAR', 5123);
  const mesh = out.meshes.push({ primitives: [{ material, attributes, indices }] }) - 1;
  out.scenes[0].nodes.push(out.nodes.length);
  out.nodes.push({ name, mesh, translation: [0, lift, 0] });
}
part('airframe', p => !rotor(p) && p.color !== glass, 0);
part('windows', p => p.color === glass, 1);
part('main-rotor', rotor, 0, 3946 * scale);
out.buffers = [{ byteLength: packed }, { byteLength: unpacked, extensions: { [MESHOPT]: { fallback: true } } }];
writeFileSync('public/models/mech/police-copter.glb', glbBytes(out, Buffer.concat(chunks)));
