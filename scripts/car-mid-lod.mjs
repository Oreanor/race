// The middle level of a car (public/models/mid): the near model simplified for 45-140 m from the
// camera, where a car is 30-100 px long and its 20-28 thousand triangles were never seen. Made from
// the near file as it is now (wheels already cut out, wheelMounts kept), so after changing a near
// model run this again for it.
//
//   node scripts/car-mid-lod.mjs [--check] [name ...]
//
// With no names: every car that has a far model in public/models/lod. --check: only print what
// the simplification would give. The written files are packed by optimize-models.mjs at the end.
import '../tests/register-game.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import sharp from 'sharp';
import { MeshoptSimplifier } from 'meshoptimizer';
import { readAccessor, readGlb, viewBytes, writeGlb } from './glb.mjs';
import { inFireLadders } from './car-body-fixes.mjs';

// loaded after the hooks that let Node read the game's TypeScript
const { bakeParts, dropParts } = await import('./car-parts/bake.mjs');

await MeshoptSimplifier.ready;
MeshoptSimplifier.useExperimentalFeatures = true;

const root = 'public/models';
/** what share of its triangles a body keeps at most, and the most it may move (of its size) */
const RATIO = 0.4, ERROR = 0.004;
/** how far a normal or a texture coordinate may drift, against the shape (a normal ~0.2 rad ≈ 1 mm of shape) */
const NORMAL_WEIGHT = 0.06, UV_WEIGHT = 0.4;
/** the picture's longest side: the car is under 100 px on the screen */
const PICTURE = 512;

const args = process.argv.slice(2);
const check = args.includes('--check');
const asked = args.filter(arg => !arg.startsWith('--'));
const names = asked.length ? asked
  : fs.readdirSync(path.join(root, 'lod')).filter(f => f.endsWith('.glb') && fs.existsSync(path.join(root, f))).map(f => f.slice(0, -4));

function simplify(glb, primitive, name) {
  const { POSITION, NORMAL, TEXCOORD_0 } = primitive.attributes;
  const positions = new Float32Array(readAccessor(glb, POSITION));
  const indices = new Uint32Array(readAccessor(glb, primitive.indices));
  const { count, min, max } = glb.json.accessors[POSITION];
  const normals = readAccessor(glb, NORMAL);
  const uv = TEXCOORD_0 == null ? null : readAccessor(glb, TEXCOORD_0);
  const texture = glb.json.materials?.[primitive.material]?.pbrMetallicRoughness?.baseColorTexture;
  const scale = texture?.extensions?.KHR_texture_transform?.scale ?? [1, 1];
  const weights = uv ? [NORMAL_WEIGHT, NORMAL_WEIGHT, NORMAL_WEIGHT, UV_WEIGHT, UV_WEIGHT] : [NORMAL_WEIGHT, NORMAL_WEIGHT, NORMAL_WEIGHT];
  const attributes = new Float32Array(count * weights.length);
  // the corners that make the model's size stay where they are: the car is fitted by its box
  const locked = new Uint8Array(count);
  for (let i = 0; i < count; i++) {
    const at = i * weights.length;
    for (let j = 0; j < 3; j++) {
      const v = positions[i * 3 + j];
      if (v === min[j] || v === max[j]) locked[i] = 1;
      attributes[at + j] = normals[i * 3 + j];
    }
    // the parts optimize-models puts in exactly (straight rails, even rungs) stay as they are
    if (name === 'fire-truck-no5' && inFireLadders(positions, i)) locked[i] = 1;
    if (uv) for (let j = 0; j < 2; j++) attributes[at + 3 + j] = uv[2 * i + j] * scale[j];
  }
  const target = 3 * Math.floor(indices.length / 3 * RATIO);
  // open edges stay: cracks between panels, the cut round the wheel arches
  const [out, error] = MeshoptSimplifier.simplifyWithAttributes(indices, positions, 3, attributes, weights.length,
    weights, locked, target, ERROR, ['LockBorder']);
  return { indices: out, error, before: indices.length / 3 };
}

/** The picture made smaller, its alpha (the matte mask, not see-through) and the colour under it kept apart. */
async function smaller(bytes) {
  const image = sharp(bytes), meta = await image.metadata();
  const side = Math.max(meta.width, meta.height);
  if (side <= PICTURE) return null;
  const width = Math.round(meta.width * PICTURE / side), height = Math.round(meta.height * PICTURE / side);
  const colour = await sharp(bytes).removeAlpha().resize(width, height, { kernel: 'lanczos3' }).raw().toBuffer();
  let out = sharp(colour, { raw: { width, height, channels: 3 } });
  if (meta.hasAlpha) {
    const alpha = await sharp(bytes).extractChannel(3).resize(width, height, { kernel: 'lanczos3' }).raw().toBuffer();
    out = out.joinChannel(alpha, { raw: { width, height, channels: 1 } });
  }
  return out.webp({ quality: 95, alphaQuality: 100, effort: 6, smartSubsample: true }).toBuffer();
}

const written = [];
for (const name of names) {
  const glb = readGlb(path.join(root, `${name}.glb`));
  // only the body is simplified; the panes and fittings have a middle level of their own
  dropParts(glb);
  const swaps = new Map();
  let before = 0, after = 0, worst = 0;
  for (const mesh of glb.json.meshes) for (const primitive of mesh.primitives) {
    const { indices, error, before: was } = simplify(glb, primitive, name);
    before += was;
    after += indices.length / 3;
    worst = Math.max(worst, error);
    const accessor = glb.json.accessors[primitive.indices];
    accessor.count = indices.length;
    accessor.componentType = 5125;
    delete accessor.min;
    delete accessor.max;
    swaps.set(accessor.bufferView, Buffer.from(indices.buffer, indices.byteOffset, indices.byteLength));
  }
  for (const image of glb.json.images ?? []) {
    const bytes = await smaller(Buffer.from(viewBytes(glb, image.bufferView)));
    if (bytes) {
      swaps.set(image.bufferView, bytes);
      image.mimeType = 'image/webp';
    }
  }
  console.log(`${name}: ${before} → ${after} triangles (${(100 * after / before).toFixed(0)}%), error ${worst.toFixed(4)}`);
  if (check) continue;
  glb.json.asset.extras = { ...glb.json.asset.extras, mid: 1 };
  fs.mkdirSync(path.join(root, 'mid'), { recursive: true });
  writeGlb(path.join(root, 'mid', `${name}.glb`), glb, swaps);
  written.push(await bakeParts(name, 'mid'));
}
// welded, compacted to 16-bit indices and meshopt-packed like every other model
if (written.length) execFileSync(process.execPath, ['scripts/optimize-models.mjs', ...written, '--write'], { stdio: 'inherit' });
