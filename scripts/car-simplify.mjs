// A car's own model with fewer triangles, in place: for bodies painted in code (bodyPaint.ts),
// whose files keep no picture, so only the shape and its shading have to hold. The open edges
// (panel gaps, the cut round the wheel arches) and the corners that make the box stay; small
// dips and swells of a generated skin go with the triangles. Packed by optimize-models.mjs after.
// Then even the normals again (car-normals.mjs --force) and make the middle model anew
// (car-mid-lod.mjs), both from this one.
//
//   node scripts/car-simplify.mjs [--ratio=0.5] [--error=0.0015] [--check] name ...
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { MeshoptSimplifier } from 'meshoptimizer';
import { readAccessor, readGlb, writeGlb } from './glb.mjs';

await MeshoptSimplifier.ready;
MeshoptSimplifier.useExperimentalFeatures = true;

const root = 'public/models';
const args = process.argv.slice(2);
const option = (name, fallback) => Number(args.find(a => a.startsWith(`--${name}=`))?.split('=')[1] ?? fallback);
const ratio = option('ratio', 0.5), limit = option('error', 0.0015);
const check = args.includes('--check');
const names = args.filter(a => !a.startsWith('--'));
/** how far a normal may drift against the shape: a crease stays a crease */
const NORMAL_WEIGHT = 0.04;

const written = [];
for (const name of names) {
  const file = path.join(root, `${name}.glb`);
  const glb = readGlb(file);
  const swaps = new Map();
  let before = 0, after = 0, worst = 0;
  for (const mesh of glb.json.meshes) for (const primitive of mesh.primitives) {
    if (primitive.attributes.TEXCOORD_0 != null) throw Error(`${name} still has its picture: this is for painted bodies`);
    const { POSITION, NORMAL } = primitive.attributes;
    const positions = new Float32Array(readAccessor(glb, POSITION));
    const indices = new Uint32Array(readAccessor(glb, primitive.indices));
    const { count, min, max } = glb.json.accessors[POSITION];
    const normals = readAccessor(glb, NORMAL);
    const attributes = new Float32Array(count * 3);
    const locked = new Uint8Array(count);
    for (let i = 0; i < count; i++) for (let j = 0; j < 3; j++) {
      if (positions[i * 3 + j] === min[j] || positions[i * 3 + j] === max[j]) locked[i] = 1;
      attributes[i * 3 + j] = normals[i * 3 + j];
    }
    const target = 3 * Math.floor(indices.length / 3 * ratio);
    const [out, error] = MeshoptSimplifier.simplifyWithAttributes(indices, positions, 3, attributes, 3,
      [NORMAL_WEIGHT, NORMAL_WEIGHT, NORMAL_WEIGHT], locked, target, limit, ['LockBorder']);
    before += indices.length / 3;
    after += out.length / 3;
    worst = Math.max(worst, error);
    const accessor = glb.json.accessors[primitive.indices];
    accessor.count = out.length;
    accessor.componentType = 5125;
    delete accessor.min;
    delete accessor.max;
    swaps.set(accessor.bufferView, Buffer.from(out.buffer, out.byteOffset, out.byteLength));
  }
  console.log(`${name}: ${before} → ${after} triangles (${(100 * after / before).toFixed(0)}%), error ${worst.toFixed(4)}`);
  if (check) continue;
  writeGlb(file, glb, swaps);
  written.push(`${name}.glb`);
}
if (written.length) execFileSync(process.execPath, ['scripts/optimize-models.mjs', ...written, '--write'], { stdio: 'inherit' });
