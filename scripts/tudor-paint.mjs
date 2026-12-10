// Repaints the body of the Ford 32 Tudor model an even blue. The generator baked its own
// lighting into the picture: the paint came out patchy, with glints burnt to white, and under
// the game's lights that read as chalk marks, not lacquer. Here the paint is made one colour:
//  · what is blue is the body: it takes the one blue, keeping only what is clearly darker
//    (the seams of the doors, the louvres, the shade under the wings)
//  · what is light and not blue is either a real part (lamps, bumpers, handles, trim) or a burnt
//    glint. The car is the same on both sides, a glint is not: a light patch whose mirror
//    place across the car is blue is a glint, and is painted over
//  · the radiator shell with its badge is left as it is, and so is everything dark
//  · the top of the roof is black, as the fabric insert of a 1932 Tudor's roof is: the generator
//    painted it with the body
// Then the colour is spread over the ground between the patches again and the far stand-in's
// picture is made anew. Run once: node scripts/tudor-paint.mjs   (--force: again, from a
// restored original; --dry: only say what would be done)
import fs from 'node:fs';
import sharp from 'sharp';
import { readAccessor, readGlb, viewBytes, writeGlb } from './glb.mjs';

const FILE = 'public/models/ford-32-tudor.glb', FAR_FILE = 'public/models/lod/ford-32-tudor.glb';
const MARK = 'blue 1';
// In the model's own units: the car is 16383 long (its nose at x = 0), y up, z across.
/** the radiator shell, its cap and badge: from the nose back, and to each side of the middle */
const RADIATOR = { back: 2350, half: 1000, low: 1700, high: 5600 };
/** the roof's insert: from and to along the car, its half width at the front and from WIDE on, its corners */
const ROOF = { from: 7350, to: 14100, narrow: 1650, half: 2050, wide: 9500, corner: 520, above: 6800, colour: [19, 19, 21] };
/** how far from a place's mirror a part is still looked for: the two sides are not quite alike */
const REACH = 220;
/** light patches this near the middle of the car mirror onto themselves: they are left */
const MIDDLE = 260;
/** a patch is light from this many times the paint's brightness */
const LIGHT = 1.3;

const luma = (r, g, b) => 0.299 * r + 0.587 * g + 0.114 * b;
const isBlue = (r, g, b) => b >= 26 && b > r * 1.35 && b > g * 1.12;
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

const args = process.argv.slice(2);
const force = args.includes('--force'), dry = args.includes('--dry');
const glb = readGlb(FILE), { json } = glb;
if (json.asset.extras?.paint === MARK && !force) { console.log('done before'); process.exit(0); }
const primitive = json.meshes[0].primitives[0];
const slot = json.materials[primitive.material].pbrMetallicRoughness.baseColorTexture;
const moved = slot.extensions?.KHR_texture_transform ?? {}, scale = moved.scale ?? [1, 1], offset = moved.offset ?? [0, 0];
const view = json.images[json.textures[slot.index].extensions?.EXT_texture_webp?.source ?? json.textures[slot.index].source].bufferView;
const position = readAccessor(glb, primitive.attributes.POSITION), normal = readAccessor(glb, primitive.attributes.NORMAL);
const uv = readAccessor(glb, primitive.attributes.TEXCOORD_0), index = readAccessor(glb, primitive.indices);
const { data, info } = await sharp(Buffer.from(viewBytes(glb, view))).removeAlpha().raw().toBuffer({ resolveWithObject: true });
const size = info.width;

// where on the car each pixel of the picture is, and which way the skin faces there
const covered = new Uint8Array(size * size), place = new Float32Array(size * size * 3), facing = new Float32Array(size * size * 3);
for (let t = 0; t + 2 < index.length; t += 3) {
  const c = [0, 1, 2].map((k) => {
    const v = index[t + k];
    return { p: [position[v * 3], position[v * 3 + 1], position[v * 3 + 2]], n: [normal[v * 3], normal[v * 3 + 1], normal[v * 3 + 2]], u: (uv[v * 2] * scale[0] + offset[0]) * size, v: (uv[v * 2 + 1] * scale[1] + offset[1]) * size };
  });
  const [a, b, d] = c;
  const area = (b.u - a.u) * (d.v - a.v) - (d.u - a.u) * (b.v - a.v);
  if (Math.abs(area) < 1e-9) continue;
  const u0 = Math.max(0, Math.floor(Math.min(a.u, b.u, d.u))), u1 = Math.min(size - 1, Math.ceil(Math.max(a.u, b.u, d.u)));
  const v0 = Math.max(0, Math.floor(Math.min(a.v, b.v, d.v))), v1 = Math.min(size - 1, Math.ceil(Math.max(a.v, b.v, d.v)));
  for (let py = v0; py <= v1; py++) for (let px = u0; px <= u1; px++) {
    const u = px + 0.5, v = py + 0.5;
    const wa = ((b.u - u) * (d.v - v) - (d.u - u) * (b.v - v)) / area, wb = ((d.u - u) * (a.v - v) - (a.u - u) * (d.v - v)) / area, wd = 1 - wa - wb;
    if (wa < 0 || wb < 0 || wd < 0) continue;
    const at = py * size + px;
    covered[at] = 1;
    for (let k = 0; k < 3; k++) {
      place[at * 3 + k] = wa * a.p[k] + wb * b.p[k] + wd * d.p[k];
      facing[at * 3 + k] = wa * a.n[k] + wb * b.n[k] + wd * d.n[k];
    }
  }
}

// the paint: the middle hue of what is blue, as bright as its lighter (but not burnt) patches
const blues = [];
for (let i = 0; i < size * size; i++) if (covered[i] && isBlue(data[i * 3], data[i * 3 + 1], data[i * 3 + 2])) blues.push(i);
const byBlue = blues.map((i) => data[i * 3 + 2]).sort((x, y) => x - y);
const top = byBlue[Math.floor(byBlue.length * 0.9)];
const near = blues.filter((i) => Math.abs(data[i * 3 + 2] - top) <= 6);
const middle = (c) => near.map((i) => data[i * 3 + c]).sort((x, y) => x - y)[near.length >> 1];
const PAINT = [middle(0), middle(1), top];
const paintLuma = luma(...PAINT);

const BLUE = 1, LIGHT_PATCH = 2;
const kind = new Uint8Array(size * size);
for (let i = 0; i < size * size; i++) {
  if (!covered[i]) continue;
  const r = data[i * 3], g = data[i * 3 + 1], b = data[i * 3 + 2];
  kind[i] = isBlue(r, g, b) ? BLUE : luma(r, g, b) > paintLuma * LIGHT ? LIGHT_PATCH : 0;
}

// every other pixel each way, sorted into boxes REACH a side, to look up what is at a place
const boxes = new Map();
const boxOf = (x, y, z) => (Math.floor(x / REACH) + 2) * 1e6 + (Math.floor(y / REACH) + 2) * 1e3 + Math.floor(z / REACH) + 2;
for (let py = 0; py < size; py += 2) for (let px = 0; px < size; px += 2) {
  const i = py * size + px;
  if (!kind[i]) continue;
  const key = boxOf(place[i * 3], place[i * 3 + 1], place[i * 3 + 2]);
  let list = boxes.get(key);
  if (!list) boxes.set(key, list = []);
  list.push(i);
}
/** How many blue and how many light pixels lie within REACH of a place, facing the way given. */
function around(x, y, z, nx, ny, nz) {
  let blue = 0, light = 0;
  const length = Math.hypot(nx, ny, nz) || 1;
  for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
    const list = boxes.get(boxOf(x + dx * REACH, y + dy * REACH, z + dz * REACH));
    if (!list) continue;
    for (const i of list) {
      const ex = place[i * 3] - x, ey = place[i * 3 + 1] - y, ez = place[i * 3 + 2] - z;
      if (ex * ex + ey * ey + ez * ez > REACH * REACH) continue;
      const l = Math.hypot(facing[i * 3], facing[i * 3 + 1], facing[i * 3 + 2]) || 1;
      if ((facing[i * 3] * nx + facing[i * 3 + 1] * ny + facing[i * 3 + 2] * nz) / (l * length) < 0.3) continue;
      if (kind[i] === BLUE) blue++; else light++;
    }
  }
  return { blue, light };
}

// the middle of the car across: where the light parts of one side best meet those of the other
const lights = [];
for (let py = 0; py < size; py += 6) for (let px = 0; px < size; px += 6) if (kind[py * size + px] === LIGHT_PATCH) lights.push(py * size + px);
const acrossMax = json.accessors[primitive.attributes.POSITION].max[2];
let centre = acrossMax / 2, best = -1;
for (let c = acrossMax / 2 - 200; c <= acrossMax / 2 + 200; c += 20) {
  let met = 0;
  for (const i of lights) {
    const z = place[i * 3 + 2];
    if (Math.abs(z - c) < MIDDLE * 2) continue;
    if (around(place[i * 3], place[i * 3 + 1], 2 * c - z, facing[i * 3], facing[i * 3 + 1], -facing[i * 3 + 2]).light >= 4) met++;
  }
  if (met > best) { best = met; centre = c; }
}

/** How far outside the roof insert's edge a place is (negative: inside), seen from above. */
function outsideInsert(x, z) {
  const half = ROOF.narrow + (ROOF.half - ROOF.narrow) * smooth(ROOF.from, ROOF.wide, x);
  const qx = Math.max(ROOF.from - x, x - ROOF.to) + ROOF.corner, qz = Math.abs(z - centre) - half + ROOF.corner;
  return Math.hypot(Math.max(qx, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qz), 0) - ROOF.corner;
}
const inRadiator = (x, y, z) => x < RADIATOR.back && Math.abs(z - centre) < RADIATOR.half && y > RADIATOR.low && y < RADIATOR.high;
const out = Buffer.from(data);
let painted = 0, glints = 0, kept = 0, roof = 0;
for (let i = 0; i < size * size; i++) {
  if (!covered[i]) continue;
  const x = place[i * 3], y = place[i * 3 + 1], z = place[i * 3 + 2];
  // the insert, on the skin that faces up; its edge is a soft line a pixel or two wide
  const fabric = y > ROOF.above && facing[i * 3 + 1] > 0.5 * Math.hypot(facing[i * 3], facing[i * 3 + 1], facing[i * 3 + 2]) ? 1 - smooth(-14, 14, outsideInsert(x, z)) : 0;
  if (fabric > 0) roof++;
  const lay = (colour) => { for (let c = 0; c < 3; c++) out[i * 3 + c] = Math.round(colour[c] + (ROOF.colour[c] - colour[c]) * fabric); };
  if (!kind[i] || inRadiator(x, y, z)) { if (fabric > 0) lay([data[i * 3], data[i * 3 + 1], data[i * 3 + 2]]); continue; }
  let shade = 1;
  if (kind[i] === BLUE) {
    // darker than the paint by a little is the baked light, evened out; by a lot is a seam or a shadow, kept
    const s = Math.min(1, data[i * 3 + 2] / PAINT[2]);
    shade = s + (1 - s) * smooth(0.3, 0.8, s);
    painted++;
  } else {
    const mirror = Math.abs(z - centre) < MIDDLE ? null : around(x, y, 2 * centre - z, facing[i * 3], facing[i * 3 + 1], -facing[i * 3 + 2]);
    if (!mirror || mirror.light >= 4 || mirror.blue < 4) { kept++; if (fabric > 0) lay([data[i * 3], data[i * 3 + 1], data[i * 3 + 2]]); continue; }
    glints++;
  }
  lay(PAINT.map((v) => v * shade));
}
console.log(`paint rgb(${PAINT.join(', ')}), middle of the car at z = ${centre}; ${painted} px of paint evened, ${glints} px of glints painted over, ${kept} light px kept, ${roof} px of roof insert`);
if (dry) process.exit(0);

// the ground between the patches takes the new colours (push-pull, as scripts/car-atlases.mjs)
function spread(rgb, known) {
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
const filled = spread(out, covered);
for (let i = 0; i < size * size; i++) if (!covered[i]) for (let c = 0; c < 3; c++) out[i * 3 + c] = Math.round(filled[i * 3 + c]);

const raw = { raw: { width: size, height: size, channels: 3 } };
json.asset.extras = { ...json.asset.extras, paint: MARK };
writeGlb(FILE, glb, new Map([[view, await sharp(out, raw).webp({ quality: 92, effort: 6 }).toBuffer()]]));
if (fs.existsSync(FAR_FILE)) {
  const far = readGlb(FAR_FILE);
  const farSlot = far.json.materials[far.json.meshes[0].primitives[0].material].pbrMetallicRoughness.baseColorTexture;
  const farTexture = far.json.textures[farSlot.index];
  const farView = far.json.images[farTexture.extensions?.EXT_texture_webp?.source ?? farTexture.source].bufferView;
  const small = await sharp(out, raw).resize(256, 256, { kernel: 'lanczos3' }).sharpen({ sigma: 0.6 }).webp({ quality: 90, effort: 6 }).toBuffer();
  far.json.asset.extras = { ...far.json.asset.extras, paint: MARK };
  writeGlb(FAR_FILE, far, new Map([[farView, small]]));
}
