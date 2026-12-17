// Orthographic views of a car model's own picture in the livery coordinates of bodyPaint.ts
// (thousandths of the car's length: x from the nose back, y up from the floor, z out from the
// middle), with a grid every 50 and labels every 100. For measuring a procedural paint over a
// textured model before its picture is dropped.
//
//   node scripts/car-views.mjs <out folder> [scale] name ...
//
// Writes <name>-side.png, -front.png, -rear.png, -top.png. The nose is where the headlamps are:
// pass --flip if it came out at the back.
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { readAccessor, readGlb, viewBytes } from './glb.mjs';

const args = process.argv.slice(2);
const flip = args.includes('--flip');
const [out, ...rest] = args.filter(a => !a.startsWith('--'));
const scale = Number.isFinite(Number(rest[0])) ? Number(rest.shift()) : 1.2;
fs.mkdirSync(out, { recursive: true });

for (const name of rest) {
  const glb = readGlb(`public/models/${name}.glb`);
  const { json } = glb;
  const node = json.nodes.find(n => n.mesh != null);
  const prim = json.meshes[node.mesh].primitives[0];
  const pos = readAccessor(glb, prim.attributes.POSITION);
  const uv = readAccessor(glb, prim.attributes.TEXCOORD_0);
  const index = readAccessor(glb, prim.indices);
  const material = json.materials[prim.material];
  const transform = material.pbrMetallicRoughness.baseColorTexture.extensions?.KHR_texture_transform ?? { offset: [0, 0], scale: [1, 1] };
  const texture = json.textures[material.pbrMetallicRoughness.baseColorTexture.index];
  const image = json.images[texture.extensions?.EXT_texture_webp?.source ?? texture.source];
  const { data: pixels, info } = await sharp(viewBytes(glb, image.bufferView)).removeAlpha().raw().toBuffer({ resolveWithObject: true });

  const count = pos.length / 3;
  const p = new Float64Array(pos.length);
  for (let i = 0; i < pos.length; i++) p[i] = pos[i] * (node.scale?.[i % 3] ?? 1) + (node.translation?.[i % 3] ?? 0);
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < count; i++) for (let k = 0; k < 3; k++) {
    min[k] = Math.min(min[k], p[3 * i + k]);
    max[k] = Math.max(max[k], p[3 * i + k]);
  }
  // the game's floor is the bottom of the fitted wheels (carModel.ts build: the box takes them in)
  for (const mount of json.scenes[json.scene ?? 0].extras?.wheelMounts ?? []) min[1] = Math.min(min[1], mount.y - mount.r);
  const long = max[0] - min[0] >= max[2] - min[2] ? 0 : 2, across = 2 - long;
  const length = max[long] - min[long];
  // x, y, signed z in livery units
  const v = new Float64Array(count * 3);
  for (let i = 0; i < count; i++) {
    const along = (p[3 * i + long] - min[long]) / length;
    v[3 * i] = 1000 * (flip ? 1 - along : along);
    v[3 * i + 1] = 1000 * (p[3 * i + 1] - min[1]) / length;
    v[3 * i + 2] = 1000 * (p[3 * i + across] - (min[across] + max[across]) / 2) / length;
  }
  const height = 1000 * (max[1] - min[1]) / length, width = 1000 * (max[across] - min[across]) / length;
  const texel = (i, a, b, c) => {
    let u = a * uv[2 * index[i]] + b * uv[2 * index[i + 1]] + c * uv[2 * index[i + 2]];
    let w = a * uv[2 * index[i] + 1] + b * uv[2 * index[i + 1] + 1] + c * uv[2 * index[i + 2] + 1];
    u = u * transform.scale[0] + transform.offset[0];
    w = w * transform.scale[1] + transform.offset[1];
    const tx = Math.min(info.width - 1, Math.max(0, Math.floor((u - Math.floor(u)) * info.width)));
    const ty = Math.min(info.height - 1, Math.max(0, Math.floor((w - Math.floor(w)) * info.height)));
    const at = 3 * (ty * info.width + tx);
    return [pixels[at], pixels[at + 1], pixels[at + 2]];
  };

  // view: which coordinates go right and up, which is depth (bigger is nearer), and the extents
  const views = {
    side: { right: i => v[3 * i], up: i => v[3 * i + 1], depth: i => v[3 * i + 2], w: 1000, h: height, r0: 0, u0: 0 },
    front: { right: i => v[3 * i + 2], up: i => v[3 * i + 1], depth: i => -v[3 * i], w: width, h: height, r0: -width / 2, u0: 0 },
    rear: { right: i => -v[3 * i + 2], up: i => v[3 * i + 1], depth: i => v[3 * i], w: width, h: height, r0: -width / 2, u0: 0 },
    top: { right: i => v[3 * i], up: i => v[3 * i + 2], depth: i => v[3 * i + 1], w: 1000, h: width, r0: 0, u0: -width / 2 },
  };
  for (const [view, s] of Object.entries(views)) {
    const pad = 40;
    const W = Math.ceil(s.w * scale) + 2 * pad, H = Math.ceil(s.h * scale) + 2 * pad;
    const rgb = Buffer.alloc(W * H * 3, 200);
    const zbuf = new Float64Array(W * H).fill(-Infinity);
    const X = i => pad + (s.right(i) - s.r0) * scale, Y = i => H - pad - (s.up(i) - s.u0) * scale;
    for (let t = 0; t < index.length; t += 3) {
      const [a, b, c] = [index[t], index[t + 1], index[t + 2]];
      const ax = X(a), ay = Y(a), bx = X(b), by = Y(b), cx = X(c), cy = Y(c);
      const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
      if (Math.abs(area) < 1e-9) continue;
      // shade by how square the face is to the view
      const e1 = [0, 1, 2].map(k => v[3 * b + k] - v[3 * a + k]), e2 = [0, 1, 2].map(k => v[3 * c + k] - v[3 * a + k]);
      const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
      const nl = Math.hypot(...n) || 1;
      const axis = view === 'side' ? 2 : view === 'top' ? 1 : 0;
      const shade = 0.55 + 0.45 * Math.abs(n[axis] / nl);
      const x0 = Math.max(0, Math.floor(Math.min(ax, bx, cx))), x1 = Math.min(W - 1, Math.ceil(Math.max(ax, bx, cx)));
      const y0 = Math.max(0, Math.floor(Math.min(ay, by, cy))), y1 = Math.min(H - 1, Math.ceil(Math.max(ay, by, cy)));
      const da = s.depth(a), db = s.depth(b), dc = s.depth(c);
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const px = x + 0.5, py = y + 0.5;
        const wb = ((px - ax) * (cy - ay) - (py - ay) * (cx - ax)) / area;
        const wc = ((bx - ax) * (py - ay) - (by - ay) * (px - ax)) / area;
        const wa = 1 - wb - wc;
        if (wa < -1e-6 || wb < -1e-6 || wc < -1e-6) continue;
        const d = wa * da + wb * db + wc * dc;
        const at = y * W + x;
        if (d <= zbuf[at]) continue;
        zbuf[at] = d;
        const col = texel(t, wa, wb, wc);
        for (let k = 0; k < 3; k++) rgb[3 * at + k] = Math.min(255, col[k] * shade);
      }
    }
    const lines = [];
    const rStart = Math.ceil(s.r0 / 50) * 50, uStart = Math.ceil(s.u0 / 50) * 50;
    for (let r = rStart; r <= s.r0 + s.w; r += 50) {
      const x = pad + (r - s.r0) * scale;
      lines.push(`<line x1="${x}" y1="${pad / 2}" x2="${x}" y2="${H - pad / 2}" stroke="${r % 100 ? '#00c8ff' : '#ff00c8'}" stroke-width="${r % 100 ? 0.5 : 0.8}" stroke-opacity="0.6"/>`);
      if (r % 100 === 0) lines.push(`<text x="${x + 2}" y="${pad / 2 + 10}" font-size="11" fill="#c00080" font-family="Arial">${r}</text>`);
    }
    for (let u = uStart; u <= s.u0 + s.h; u += 50) {
      const y = H - pad - (u - s.u0) * scale;
      lines.push(`<line x1="${pad / 2}" y1="${y}" x2="${W - pad / 2}" y2="${y}" stroke="${u % 100 ? '#00c8ff' : '#ff00c8'}" stroke-width="${u % 100 ? 0.5 : 0.8}" stroke-opacity="0.6"/>`);
      if (u % 100 === 0) lines.push(`<text x="2" y="${y - 2}" font-size="11" fill="#c00080" font-family="Arial">${u}</text>`);
    }
    const svg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${lines.join('')}</svg>`);
    await sharp(rgb, { raw: { width: W, height: H, channels: 3 } }).composite([{ input: svg }]).png()
      .toFile(path.join(out, `${name}-${view}.png`));
  }
  const wheels = (json.scenes[json.scene ?? 0].extras?.wheelMounts ?? []).map(m => {
    const along = 1000 * (m.x - min[long]) / length;
    return `x ${(flip ? 1000 - along : along).toFixed(0)} y ${(1000 * (m.y - min[1]) / length).toFixed(0)} r ${(1000 * m.r / length).toFixed(0)}`;
  });
  console.log(name, { height: height.toFixed(0), width: width.toFixed(0), wheels: [...new Set(wheels)] });
}
