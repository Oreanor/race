// Repaints the tail lamps of the Ferrari F40 model. The generator drew one yellow striped
// rectangle a side; an F40 has two round lamps a side, amber and red, each with a silver
// middle. The lamps are painted into the model's picture by place on the car (so every patch
// of the picture that shows the lamp gets its part of it), then the far stand-in's picture is
// made anew from the result. Run once: node scripts/f40-tail-lamps.mjs   (--force: again)
import fs from 'node:fs';
import sharp from 'sharp';
import { readAccessor, readGlb, viewBytes, writeGlb } from './glb.mjs';

const FILE = 'public/models/ferrari-f40.glb', FAR_FILE = 'public/models/lod/ferrari-f40.glb';
const MARK = 'round 1';
// In the model's own units (the car is 16383 long, its tail at x = 16383, y up, z across).
/** the old lamps' rectangles: the height of their middle, and each one's middle across */
const HEIGHT = 2580, ACROSS = [1553, 6058], MIDDLE = 3782;
/** what is repainted around each: half its width and height, and how far in from the tail */
const HALF = [640, 470], DEPTH = 16200;
/** a lamp's radius, and how far its middle is from the middle of the pair */
const RADIUS = 268, APART = 284;
const AMBER = [255, 132, 20], RED = [214, 18, 24], SILVER = [206, 210, 216], RIM = [24, 24, 27];
/** which lamp of the pair is the outer one */
const OUTER = AMBER, INNER = RED;

const step = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);

/** The colour at a place on the tail (y up, z across), over the body colour `body`. */
function lampColour(y, z, body) {
  let colour = body;
  for (const middle of ACROSS) {
    const outward = Math.sign(middle - MIDDLE);
    for (const [lens, at] of [[OUTER, middle + outward * APART], [INNER, middle - outward * APART]]) {
      const r = Math.hypot(y - HEIGHT, z - at) / RADIUS;
      if (r > 1.1) continue;
      // from the middle out: silver cap, a dark line round it, the lens (darker toward its
      // edge, a lighter ring halfway, as a moulded lens has), the dark rim
      let lamp = mix(SILVER, [150, 154, 160], step(0.12, 0.36, r));
      lamp = mix(lamp, RIM, step(0.34, 0.39, r) * (1 - step(0.41, 0.46, r)) * 0.8);
      const shade = 1 - 0.28 * step(0.45, 0.9, r) + 0.12 * (1 - Math.min(1, Math.abs(r - 0.64) / 0.07));
      lamp = mix(lamp, lens.map((v) => Math.min(255, v * shade)), step(0.4, 0.46, r));
      lamp = mix(lamp, RIM, step(0.86, 0.91, r));
      colour = mix(lamp, colour, step(0.97, 1.03, r));
    }
  }
  return colour;
}

const force = process.argv.includes('--force');
const glb = readGlb(FILE), { json } = glb;
if (json.asset.extras?.tailLamps === MARK && !force) { console.log('done before'); process.exit(0); }
const primitive = json.meshes[0].primitives[0];
const slot = json.materials[primitive.material].pbrMetallicRoughness.baseColorTexture;
const moved = slot.extensions?.KHR_texture_transform ?? {}, scale = moved.scale ?? [1, 1], offset = moved.offset ?? [0, 0];
const view = json.images[json.textures[slot.index].extensions?.EXT_texture_webp?.source ?? json.textures[slot.index].source].bufferView;
const position = readAccessor(glb, primitive.attributes.POSITION), uv = readAccessor(glb, primitive.attributes.TEXCOORD_0), index = readAccessor(glb, primitive.indices);
const { data, info } = await sharp(Buffer.from(viewBytes(glb, view))).removeAlpha().raw().toBuffer({ resolveWithObject: true });
const size = info.width;

const inLamp = (x, y, z, grow = 0) => x > DEPTH && Math.abs(y - HEIGHT) < HALF[1] + grow && ACROSS.some((middle) => Math.abs(z - middle) < HALF[0] + grow);
// each triangle in the picture, with the place on the car of each of its pixels
const triangles = [];
for (let t = 0; t + 2 < index.length; t += 3) {
  const corners = [0, 1, 2].map((k) => {
    const v = index[t + k];
    return { x: position[v * 3], y: position[v * 3 + 1], z: position[v * 3 + 2], u: (uv[v * 2] * scale[0] + offset[0]) * size, v: (uv[v * 2 + 1] * scale[1] + offset[1]) * size };
  });
  triangles.push(corners);
}
function eachPixel(corners, reach, visit) {
  const [a, b, c] = corners;
  const area = (b.u - a.u) * (c.v - a.v) - (c.u - a.u) * (b.v - a.v);
  if (Math.abs(area) < 1e-9) return;
  const slack = reach * Math.max(Math.hypot(b.u - a.u, b.v - a.v), Math.hypot(c.u - b.u, c.v - b.v), Math.hypot(a.u - c.u, a.v - c.v)) / Math.abs(area);
  const u0 = Math.floor(Math.min(a.u, b.u, c.u) - reach), u1 = Math.ceil(Math.max(a.u, b.u, c.u) + reach);
  const v0 = Math.floor(Math.min(a.v, b.v, c.v) - reach), v1 = Math.ceil(Math.max(a.v, b.v, c.v) + reach);
  for (let py = Math.max(0, v0); py <= Math.min(size - 1, v1); py++) for (let px = Math.max(0, u0); px <= Math.min(size - 1, u1); px++) {
    const u = px + 0.5, v = py + 0.5;
    const wa = ((b.u - u) * (c.v - v) - (c.u - u) * (b.v - v)) / area, wb = ((c.u - u) * (a.v - v) - (a.u - u) * (c.v - v)) / area, wc = 1 - wa - wb;
    if (wa < -slack || wb < -slack || wc < -slack) continue;
    visit(py * size + px, wa * a.x + wb * b.x + wc * c.x, wa * a.y + wb * b.y + wc * c.y, wa * a.z + wb * b.z + wc * c.z, Math.min(wa, wb, wc) >= 0);
  }
}

// the body colour: the tail panel between the lamps (it is set in a little)
const sample = [[], [], []];
for (const corners of triangles) {
  if (corners.some((p) => p.x < DEPTH - 1500)) continue;
  eachPixel(corners, 0, (at, x, y, z) => {
    if (Math.abs(y - HEIGHT) < 250 && Math.abs(z - MIDDLE) < 1300) for (let c = 0; c < 3; c++) sample[c].push(data[at * 3 + c]);
  });
}
if (sample[0].length < 50) throw new Error('the tail panel was not found');
const body = sample.map((list) => list.sort((a, b) => a - b)[list.length >> 1]);

// pixels inside a triangle first; the rim of pixels just outside a patch (what the smaller
// copies of the picture blend in) only where no triangle owns them
const owned = new Uint8Array(size * size);
let painted = 0;
for (const pass of [0, 1]) for (const corners of triangles) {
  if (!corners.some((p) => inLamp(p.x, p.y, p.z, 200))) continue;
  eachPixel(corners, pass ? 2 : 0, (at, x, y, z, inside) => {
    if (owned[at] || (pass === 0) !== inside || !inLamp(x, y, z, pass ? 40 : 0)) return;
    const colour = lampColour(y, z, body);
    for (let c = 0; c < 3; c++) data[at * 3 + c] = Math.round(colour[c]);
    owned[at] = 1;
    painted++;
  });
}
if (painted < 500) throw new Error(`only ${painted} pixels of the lamps were found`);

const raw = { raw: { width: size, height: size, channels: 3 } };
json.asset.extras = { ...json.asset.extras, tailLamps: MARK };
writeGlb(FILE, glb, new Map([[view, await sharp(data, raw).webp({ quality: 92, effort: 6 }).toBuffer()]]));
if (fs.existsSync(FAR_FILE)) {
  const far = readGlb(FAR_FILE);
  const farSlot = far.json.materials[far.json.meshes[0].primitives[0].material].pbrMetallicRoughness.baseColorTexture;
  const farTexture = far.json.textures[farSlot.index];
  const farView = far.json.images[farTexture.extensions?.EXT_texture_webp?.source ?? farTexture.source].bufferView;
  const small = await sharp(data, raw).resize(256, 256, { kernel: 'lanczos3' }).sharpen({ sigma: 0.6 }).webp({ quality: 90, effort: 6 }).toBuffer();
  far.json.asset.extras = { ...far.json.asset.extras, tailLamps: MARK };
  writeGlb(FAR_FILE, far, new Map([[farView, small]]));
}
console.log(`tail lamps painted: ${painted} pixels, body colour rgb(${body.join(', ')})`);
