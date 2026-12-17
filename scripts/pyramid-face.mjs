// Bakes the drawn face of the Giza pyramid model (public/models/landmarks/pyramid.glb) into a height table the
// colliders stand on (src/game/buildings/pyramidFace.ts): its steps and worn blocks stand up to some 7 m off a
// smooth pyramid's face. Run again whenever the model changes: node scripts/pyramid-face.mjs
import fs from 'node:fs';
import { readGlb, readAccessor } from './glb.mjs';

const SIZE = 161; // grid nodes along a side: some 1.5 m apart on the largest pyramid
const STEP = 1 / 1024; // a stored unit, of the model's height

const glb = readGlb(new URL('../public/models/landmarks/pyramid.glb', import.meta.url));
// one mesh under a node turned a quarter about x: the model's up is its mesh's -z, its z the mesh's y
if (glb.json.meshes.length !== 1 || glb.json.meshes[0].primitives.length !== 1) throw Error('pyramid.glb: expected one mesh');
const turn = glb.json.nodes.find((node) => node.rotation)?.rotation;
if (!turn || Math.abs(turn[0] - Math.SQRT1_2) > 1e-4 || Math.abs(turn[3] - Math.SQRT1_2) > 1e-4) throw Error('pyramid.glb: unexpected turn');
const primitive = glb.json.meshes[0].primitives[0];
const position = readAccessor(glb, primitive.attributes.POSITION), index = readAccessor(glb, primitive.indices);
const count = position.length / 3;
const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
const points = new Float64Array(count * 3);
for (let i = 0; i < count; i++) {
  const p = [position[i * 3], -position[i * 3 + 2], position[i * 3 + 1]];
  for (let k = 0; k < 3; k++) { points[i * 3 + k] = p[k]; lo[k] = Math.min(lo[k], p[k]); hi[k] = Math.max(hi[k], p[k]); }
}
// as the game fits it: x and z from -0.5 to 0.5 across its box, up from 0 to 1
for (let i = 0; i < count; i++) {
  points[i * 3] = (points[i * 3] - (lo[0] + hi[0]) / 2) / (hi[0] - lo[0]);
  points[i * 3 + 1] = (points[i * 3 + 1] - lo[1]) / (hi[1] - lo[1]);
  points[i * 3 + 2] = (points[i * 3 + 2] - (lo[2] + hi[2]) / 2) / (hi[2] - lo[2]);
}

// the highest skin over each node
const top = new Float64Array(SIZE * SIZE).fill(0);
const cell = 1 / (SIZE - 1), node = (v) => (v + 0.5) / cell;
for (let t = 0; t < index.length; t += 3) {
  const [a, b, c] = [index[t], index[t + 1], index[t + 2]].map((i) => [points[i * 3], points[i * 3 + 1], points[i * 3 + 2]]);
  const d = (b[2] - c[2]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[2] - c[2]);
  if (Math.abs(d) < 1e-14) continue;
  const i0 = Math.max(0, Math.ceil(node(Math.min(a[0], b[0], c[0])))), i1 = Math.min(SIZE - 1, Math.floor(node(Math.max(a[0], b[0], c[0]))));
  const j0 = Math.max(0, Math.ceil(node(Math.min(a[2], b[2], c[2])))), j1 = Math.min(SIZE - 1, Math.floor(node(Math.max(a[2], b[2], c[2]))));
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
    const x = i * cell - 0.5, z = j * cell - 0.5;
    const l1 = ((b[2] - c[2]) * (x - c[0]) + (c[0] - b[0]) * (z - c[2])) / d;
    const l2 = ((c[2] - a[2]) * (x - c[0]) + (a[0] - c[0]) * (z - c[2])) / d;
    const l3 = 1 - l1 - l2;
    if (l1 < -1e-9 || l2 < -1e-9 || l3 < -1e-9) continue;
    top[j * SIZE + i] = Math.max(top[j * SIZE + i], l1 * a[1] + l2 * b[1] + l3 * c[1]);
  }
}

// stored as its rise over a smooth pyramid's face, in STEP units, one signed byte each
const bytes = new Int8Array(SIZE * SIZE);
let low = Infinity, high = -Infinity;
for (let j = 0; j < SIZE; j++) for (let i = 0; i < SIZE; i++) {
  const x = i * cell - 0.5, z = j * cell - 0.5;
  const rise = top[j * SIZE + i] - Math.max(0, 1 - 2 * Math.max(Math.abs(x), Math.abs(z)));
  low = Math.min(low, rise); high = Math.max(high, rise);
  bytes[j * SIZE + i] = Math.max(-128, Math.min(127, Math.round(rise / STEP)));
}
if (low / STEP < -128 || high / STEP > 127) throw Error(`pyramid.glb: rise ${low}..${high} does not fit a byte`);
console.log(`rise over the smooth face: ${low.toFixed(4)}..${high.toFixed(4)} of the height`);

const out = new URL('../src/game/buildings/pyramidFace.ts', import.meta.url);
fs.writeFileSync(out, `// Made by scripts/pyramid-face.mjs from public/models/landmarks/pyramid.glb: do not edit.
/** Grid nodes along a side, over the model's box from -0.5 to 0.5 (x, then z rows). */
export const PYRAMID_FACE_SIZE = ${SIZE};
/** A stored unit, of the model's height. */
export const PYRAMID_FACE_STEP = 1 / ${1 / STEP};
/** The drawn face's rise over a smooth pyramid's at each node, in PYRAMID_FACE_STEP units: signed bytes. */
export const PYRAMID_FACE_RISE = '${Buffer.from(bytes.buffer).toString('base64')}';
`);
console.log('wrote', out.pathname);
