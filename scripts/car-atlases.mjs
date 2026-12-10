// Tidies the picture of every car model in public/models (and its far stand-in in
// public/models/lod). The models are generated: one picture cut into hundreds of small patches
// on a black ground, drawn soft. Seen smaller than it is stored (a car on screen always is),
// the black ran into the patches' edges as dark creases, and the softness read as plasticine.
//  · the patches' colour is spread over the black between them, so the smaller copies of the
//    picture (mipmaps) blend a patch with its own colour, not with black
//  · a patch's outermost pixels, where the generator already mixed black in, take that colour too
//  · the picture is sharpened a little and stored with less loss
//  · the far stand-in's 256 px picture is made anew from the result
// A model done once is marked (asset.extras.atlas) and skipped: sharpening twice would overdo it.
// Run: node scripts/car-atlases.mjs [name.glb …]   (--force: again, from a restored original)
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { readAccessor, readGlb, viewBytes, writeGlb } from './glb.mjs';

const DIR = 'public/models';
const MARK = 'spread+sharp 1';
const QUALITY = 92;
const FAR_SIZE = 256;

const imageOf = (json, texture) => json.textures[texture].extensions?.EXT_texture_webp?.source ?? json.textures[texture].source;

/** The pictures used as a base colour, each with the triangles (in its own pixels' fractions) drawn from it. */
function colourPictures(glb) {
  const { json } = glb;
  const found = new Map();
  for (const mesh of json.meshes) for (const primitive of mesh.primitives) {
    const slot = json.materials?.[primitive.material]?.pbrMetallicRoughness?.baseColorTexture;
    if (!slot || primitive.attributes.TEXCOORD_0 == null || (slot.texCoord ?? 0) !== 0) continue;
    const image = imageOf(json, slot.index);
    const moved = slot.extensions?.KHR_texture_transform ?? {};
    const scale = moved.scale ?? [1, 1], offset = moved.offset ?? [0, 0];
    const uv = readAccessor(glb, primitive.attributes.TEXCOORD_0);
    const index = primitive.indices != null ? readAccessor(glb, primitive.indices) : Float64Array.from({ length: uv.length / 2 }, (_, i) => i);
    const triangles = found.get(image) ?? [];
    for (let t = 0; t + 2 < index.length; t += 3) {
      const corner = [];
      for (let k = 0; k < 3; k++) corner.push(uv[index[t + k] * 2] * scale[0] + offset[0], uv[index[t + k] * 2 + 1] * scale[1] + offset[1]);
      triangles.push(corner);
    }
    found.set(image, triangles);
  }
  return found;
}

/** 1 where a triangle covers the pixel's middle (or comes within `reach` px of it). */
function coverage(triangles, size, reach) {
  const mask = new Uint8Array(size * size);
  for (const t of triangles) {
    const x = [t[0] * size, t[2] * size, t[4] * size], y = [t[1] * size, t[3] * size, t[5] * size];
    // a picture that repeats is not one of these: such a model is left alone by the caller
    const area = (x[1] - x[0]) * (y[2] - y[0]) - (x[2] - x[0]) * (y[1] - y[0]);
    if (Math.abs(area) < 1e-9) continue;
    const sign = Math.sign(area);
    const x0 = Math.max(0, Math.floor(Math.min(...x) - reach)), x1 = Math.min(size - 1, Math.ceil(Math.max(...x) + reach));
    const y0 = Math.max(0, Math.floor(Math.min(...y) - reach)), y1 = Math.min(size - 1, Math.ceil(Math.max(...y) + reach));
    const edges = [0, 1, 2].map((i) => {
      const j = (i + 1) % 3, dx = x[j] - x[i], dy = y[j] - y[i];
      return { x: x[i], y: y[i], dx, dy, slack: reach * Math.hypot(dx, dy) };
    });
    for (let py = y0; py <= y1; py++) for (let px = x0; px <= x1; px++) {
      const cx = px + 0.5, cy = py + 0.5;
      let inside = true;
      for (const e of edges) if (((cx - e.x) * e.dy - (cy - e.y) * e.dx) * -sign < -e.slack) { inside = false; break; }
      if (inside) mask[py * size + px] = 1;
    }
  }
  return mask;
}

/**
 * The colour of the known pixels spread over all the others (push-pull): the picture is halved
 * again and again, each step averaging what is known, and a pixel with nothing known takes the
 * colour of the coarser step above it.
 */
function spread(rgb, known, size) {
  const levels = [];
  let colour = new Float32Array(size * size * 3), weight = new Float32Array(size * size);
  for (let i = 0; i < size * size; i++) if (known[i]) {
    weight[i] = 1;
    for (let c = 0; c < 3; c++) colour[i * 3 + c] = rgb[i * 3 + c];
  }
  levels.push({ colour, weight, size });
  for (let s = size; s > 1; s >>= 1) {
    const half = s >> 1, nextColour = new Float32Array(half * half * 3), nextWeight = new Float32Array(half * half);
    for (let y = 0; y < half; y++) for (let x = 0; x < half; x++) {
      let w = 0;
      const sum = [0, 0, 0];
      for (let k = 0; k < 4; k++) {
        const from = (y * 2 + (k >> 1)) * s + x * 2 + (k & 1);
        w += weight[from];
        for (let c = 0; c < 3; c++) sum[c] += colour[from * 3 + c] * weight[from];
      }
      const to = y * half + x;
      nextWeight[to] = Math.min(1, w);
      if (w > 0) for (let c = 0; c < 3; c++) nextColour[to * 3 + c] = sum[c] / w;
    }
    colour = nextColour;
    weight = nextWeight;
    levels.push({ colour, weight, size: half });
  }
  for (let l = levels.length - 2; l >= 0; l--) {
    const fine = levels[l], coarse = levels[l + 1];
    for (let y = 0; y < fine.size; y++) for (let x = 0; x < fine.size; x++) {
      const to = y * fine.size + x;
      if (fine.weight[to] > 0) continue;
      const from = (y >> 1) * coarse.size + (x >> 1);
      for (let c = 0; c < 3; c++) fine.colour[to * 3 + c] = coarse.colour[from * 3 + c];
    }
  }
  return levels[0].colour;
}

const luma = (a, i) => 0.299 * a[i * 3] + 0.587 * a[i * 3 + 1] + 0.114 * a[i * 3 + 2];

async function tidy(webp, triangles) {
  const { data, info } = await sharp(webp).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const size = info.width;
  if (info.height !== size || size & (size - 1)) return null;
  if (triangles.some((t) => t.some((v) => v < -0.01 || v > 1.01))) return null;
  const covered = coverage(triangles, size, 0);
  // a patch's inside: covered, and so are the four pixels beside it
  const inner = new Uint8Array(size * size);
  for (let y = 1; y < size - 1; y++) for (let x = 1; x < size - 1; x++) {
    const i = y * size + x;
    inner[i] = covered[i] & covered[i - 1] & covered[i + 1] & covered[i - size] & covered[i + size];
  }
  const guess = spread(data, inner, size);
  // a patch's rim keeps its own colour unless it is clearly darker than the patch beside it
  // (black mixed in); a sliver too thin to have an inside keeps its own always
  const known = new Uint8Array(inner);
  for (let i = 0; i < size * size; i++) if (covered[i] && !inner[i] && luma(data, i) >= luma(guess, i) * 0.8 - 4) known[i] = 1;
  const filled = spread(data, known, size);
  const out = Buffer.alloc(size * size * 3);
  for (let i = 0; i < size * size; i++) {
    const from = known[i] ? data : filled;
    for (let c = 0; c < 3; c++) out[i * 3 + c] = Math.round(from[i * 3 + c]);
  }
  const raw = { raw: { width: size, height: size, channels: 3 } };
  const near = await sharp(out, raw).sharpen({ sigma: 1.1, m1: 0.6, m2: 1.4 }).webp({ quality: QUALITY, effort: 6 }).toBuffer();
  const far = await sharp(out, raw).resize(FAR_SIZE, FAR_SIZE, { kernel: 'lanczos3' }).sharpen({ sigma: 0.6 }).webp({ quality: 90, effort: 6 }).toBuffer();
  let used = 0;
  for (let i = 0; i < covered.length; i++) used += covered[i];
  return { near, far, used: used / covered.length };
}

const args = process.argv.slice(2);
const force = args.includes('--force');
const names = args.filter((a) => !a.startsWith('--'));
const files = (names.length ? names : fs.readdirSync(DIR).filter((f) => f.endsWith('.glb'))).sort();
for (const name of files) {
  const file = path.join(DIR, name);
  const glb = readGlb(file);
  if (glb.json.asset.extras?.atlas === MARK && !force) { console.log(`${name}: done before`); continue; }
  const swaps = new Map(), farPictures = [];
  let skipped = false;
  for (const [image, triangles] of colourPictures(glb)) {
    const view = glb.json.images[image].bufferView;
    const result = await tidy(Buffer.from(viewBytes(glb, view)), triangles);
    if (!result) { skipped = true; continue; }
    const before = glb.json.bufferViews[view].byteLength;
    swaps.set(view, result.near);
    farPictures.push(result.far);
    console.log(`${name}: picture ${image}, ${(result.used * 100).toFixed(0)}% in use, ${(before / 1024) | 0} → ${(result.near.length / 1024) | 0} kB`);
  }
  if (!swaps.size) { console.log(`${name}: left as it is${skipped ? ' (its picture repeats or is not square)' : ''}`); continue; }
  glb.json.asset.extras = { ...glb.json.asset.extras, atlas: MARK };
  writeGlb(file, glb, swaps);
  // the far stand-in: the same picture, small
  const farFile = path.join(DIR, 'lod', name);
  if (!fs.existsSync(farFile)) continue;
  const far = readGlb(farFile);
  const farSwaps = new Map();
  [...colourPictures(far).keys()].forEach((image, i) => { if (farPictures[i]) farSwaps.set(far.json.images[image].bufferView, farPictures[i]); });
  if (!farSwaps.size) continue;
  far.json.asset.extras = { ...far.json.asset.extras, atlas: MARK };
  writeGlb(farFile, far, farSwaps);
}
