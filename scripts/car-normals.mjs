// Evens the normals of every car model in public/models (see smooth-normals.mjs): the
// generated bodies shade as dented sheet metal otherwise, and a highlight breaks up on them.
// Done here and stored in the model, not when the game loads it: a fifth of a second a model
// would be a hitch each time a new kind of car drove into view. The far stand-ins are left as
// they are: too coarse to even out, and too far to tell.
// A model done once is marked (asset.extras.normals) and skipped.
// Run: node scripts/car-normals.mjs [name.glb …]   (--force: again)
import fs from 'node:fs';
import path from 'node:path';
import { COMPONENT, readAccessor, readGlb, writeGlb } from './glb.mjs';
import { smoothNormals } from './smooth-normals.mjs';

const DIR = 'public/models';
const MARK = 'evened 1';

/** The numbers of a three-wide accessor written back where they came from. */
function writeAccessor(glb, index, values) {
  const accessor = glb.json.accessors[index], view = glb.json.bufferViews[accessor.bufferView];
  const [get, bytes, full] = COMPONENT[accessor.componentType];
  const set = get.replace('get', 'set'), stride = view.byteStride || 3 * bytes;
  const at = new DataView(glb.bin.buffer, glb.bin.byteOffset + (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0));
  const scale = accessor.normalized ? full : 1;
  for (let i = 0; i < accessor.count; i++) for (let c = 0; c < 3; c++) {
    const value = values[i * 3 + c] * scale;
    at[set](i * stride + c * bytes, accessor.normalized ? Math.round(value) : value, true);
  }
}

const args = process.argv.slice(2);
const force = args.includes('--force');
const names = args.filter((a) => !a.startsWith('--'));
const files = (names.length ? names : fs.readdirSync(DIR).filter((f) => f.endsWith('.glb'))).sort();
for (const name of files) {
  const file = path.join(DIR, name);
  const glb = readGlb(file);
  if (glb.json.asset.extras?.normals === MARK && !force) { console.log(`${name}: done before`); continue; }
  const done = new Set();
  let turned = 0, vertices = 0;
  for (const mesh of glb.json.meshes) for (const primitive of mesh.primitives) {
    const { POSITION, NORMAL } = primitive.attributes;
    if (NORMAL == null || primitive.indices == null || (primitive.mode ?? 4) !== 4 || done.has(NORMAL)) continue;
    done.add(NORMAL);
    const normal = Float32Array.from(readAccessor(glb, NORMAL)), before = Float32Array.from(normal);
    smoothNormals(readAccessor(glb, POSITION), readAccessor(glb, primitive.indices), normal);
    writeAccessor(glb, NORMAL, normal);
    for (let v = 0; v < normal.length; v += 3) {
      const length = Math.hypot(before[v], before[v + 1], before[v + 2]) || 1;
      turned += Math.acos(Math.max(-1, Math.min(1, (before[v] * normal[v] + before[v + 1] * normal[v + 1] + before[v + 2] * normal[v + 2]) / length)));
      vertices++;
    }
  }
  if (!vertices) { console.log(`${name}: left as it is`); continue; }
  glb.json.asset.extras = { ...glb.json.asset.extras, normals: MARK };
  writeGlb(file, glb);
  console.log(`${name}: ${vertices} normals, turned ${(turned / vertices * 180 / Math.PI).toFixed(1)}° on average`);
}
