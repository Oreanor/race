// A generated sculpture cut into the parts a rig moves (walker-glb.mjs, tank-glb.mjs): the
// sculpture is a gltfpack'd GLB, one mesh in loose pieces with a colour map. This reads it, finds
// its pieces, gives each triangle a flat fill and writes the parts out, each in its own frame.
import sharp from 'sharp';
import { readAccessor, readGlb, viewBytes, writeGlb } from './glb.mjs';

export const V = (x, y, z) => [x, y, z];
export const sub = (a, b) => a.map((v, i) => v - b[i]);
export const norm = (a) => { const l = Math.hypot(...a); return a.map((v) => v / l); };
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/**
 * The sculpture in `file`: positions (in its node's space), normals, texture coordinates, the
 * triangles, and its loose pieces numbered from the highest top down. `vertices` and `pieces`
 * say which sculpture the caller was written for: any other is refused, as its numbering differs.
 */
export async function readSculpture(file, { vertices, pieces }) {
  const glb = readGlb(file);
  const { json } = glb;
  const prim = json.meshes[0].primitives[0];
  const node = json.nodes.find((n) => n.mesh === 0);
  const raw = readAccessor(glb, prim.attributes.POSITION);
  const count = raw.length / 3;
  if (count !== vertices) throw new Error(`${file} is not the sculpture this script was written for (${count} vertices)`);
  const pos = new Float64Array(raw.length);
  for (let i = 0; i < count; i++) for (let c = 0; c < 3; c++) pos[i * 3 + c] = raw[i * 3 + c] * node.scale[c] + node.translation[c];
  const nor = readAccessor(glb, prim.attributes.NORMAL);
  const uvRaw = readAccessor(glb, prim.attributes.TEXCOORD_0);
  const material = json.materials[0];
  const transform = material.pbrMetallicRoughness.baseColorTexture.extensions.KHR_texture_transform;
  const uv = new Float64Array(uvRaw.length);
  for (let i = 0; i < count; i++) {
    uv[i * 2] = transform.offset[0] + uvRaw[i * 2] * transform.scale[0];
    uv[i * 2 + 1] = transform.offset[1] + uvRaw[i * 2 + 1] * transform.scale[1];
  }
  const index = readAccessor(glb, prim.indices);
  const imageOf = (texture) => json.images[json.textures[texture.index].extensions.EXT_texture_webp.source];
  const colourBytes = viewBytes(glb, imageOf(material.pbrMetallicRoughness.baseColorTexture).bufferView);
  const map = await sharp(colourBytes).removeAlpha().raw().toBuffer({ resolveWithObject: true });

  // the loose pieces: welded positions and shared triangles hold a piece together
  const parent = new Int32Array(count).map((_, i) => i);
  const find = (a) => { while (parent[a] !== a) { parent[a] = parent[parent[a]]; a = parent[a]; } return a; };
  const join = (a, b) => { a = find(a); b = find(b); if (a !== b) parent[a] = b; };
  const seen = new Map();
  for (let i = 0; i < count; i++) {
    const key = `${raw[i * 3]},${raw[i * 3 + 1]},${raw[i * 3 + 2]}`;
    if (seen.has(key)) join(i, seen.get(key)); else seen.set(key, i);
  }
  for (let t = 0; t < index.length; t += 3) { join(index[t], index[t + 1]); join(index[t], index[t + 2]); }
  const top = new Map();
  for (let t = 0; t < index.length; t++) {
    const r = find(index[t]);
    top.set(r, Math.max(top.get(r) ?? -Infinity, pos[index[t] * 3 + 1]));
  }
  const order = [...top.keys()].sort((a, b) => top.get(b) - top.get(a));
  if (order.length !== pieces) throw new Error(`expected ${pieces} pieces, found ${order.length}`);
  const rank = new Map(order.map((r, k) => [r, k]));
  const trianglesOf = new Map();
  for (let t = 0; t < index.length; t += 3) {
    const k = rank.get(find(index[t]));
    (trianglesOf.get(k) ?? trianglesOf.set(k, []).get(k)).push(t);
  }
  /** a piece's vertices, each once */
  const verticesOf = (k) => [...new Set(trianglesOf.get(k).flatMap((t) => [index[t], index[t + 1], index[t + 2]]))];
  return { file, pos, nor, uv, index, trianglesOf, verticesOf, map, colourBytes };
}

/** A frame: its origin and its axes (side, up, ahead) as the columns of its turn. */
export function frameOf(origin, up = [0, 1, 0]) {
  const u = norm(up);
  const ahead = norm(sub([0, 0, 1], u.map((v) => v * u[2])));
  return { origin, axes: [cross(u, ahead), u, ahead] };
}

/** Points and directions of the sculpture in a frame's own space, the points in metres (× `scale`). */
export function inFrame(scale) {
  return {
    local: (f, p) => { const d = sub(p, f.origin); return f.axes.map((a) => dot(a, d) * scale); },
    localDir: (f, n) => norm(f.axes.map((a) => dot(a, n))),
  };
}

const SPOTS = [[1 / 3, 1 / 3, 1 / 3], [0.6, 0.2, 0.2], [0.2, 0.6, 0.2], [0.2, 0.2, 0.6], [0.45, 0.45, 0.1], [0.1, 0.45, 0.45], [0.45, 0.1, 0.45]];
export const KIND = { paint: 0, chrome: 1, glow: 2 };
/** what reads as red paint or a red lamp */
export const isRed = (c) => c[0] > 0.35 && c[0] > 1.8 * c[1] && c[0] > 1.8 * c[2];
const luma = (c) => 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2];
const linear = (c) => c.map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));

/**
 * The fills of the parts' triangles: the colour map's average under each, snapped to `count`
 * tones (k-means weighted by area). Also which tone is the chrome (the lightest not red) and
 * which the darkest.
 */
export function fillsOf(s, parts, count = 8) {
  const { map, uv, index, pos } = s;
  const texel = (u, v) => {
    const { width, height } = map.info;
    const x = Math.min(width - 1, Math.max(0, Math.floor(u * width))), y = Math.min(height - 1, Math.max(0, Math.floor(v * height)));
    const i = (y * width + x) * 3;
    return [map.data[i] / 255, map.data[i + 1] / 255, map.data[i + 2] / 255];
  };
  const fill = new Map();
  for (const part of parts) for (const piece of part.pieces) for (const t of s.trianglesOf.get(piece)) {
    if (fill.has(t)) continue;
    const c = [0, 0, 0];
    for (const w of SPOTS) {
      let u = 0, v = 0;
      for (let k = 0; k < 3; k++) { u += uv[index[t + k] * 2] * w[k]; v += uv[index[t + k] * 2 + 1] * w[k]; }
      texel(u, v).forEach((x, k) => { c[k] += x / SPOTS.length; });
    }
    const e1 = sub(...[1, 0].map((k) => [0, 1, 2].map((a) => pos[index[t + k] * 3 + a])));
    const e2 = sub(...[2, 0].map((k) => [0, 1, 2].map((a) => pos[index[t + k] * 3 + a])));
    fill.set(t, { colour: c, area: Math.hypot(...cross(e1, e2)) / 2 });
  }
  let tones = Array.from({ length: count }, (_, i) => [...fill.values()][Math.floor((i + 0.5) * fill.size / count)].colour.slice());
  for (let round = 0; round < 40; round++) {
    const sums = tones.map(() => [0, 0, 0, 0]);
    for (const f of fill.values()) {
      let best = 0, nearest = Infinity;
      tones.forEach((tone, i) => { const d = (tone[0] - f.colour[0]) ** 2 + (tone[1] - f.colour[1]) ** 2 + (tone[2] - f.colour[2]) ** 2; if (d < nearest) { nearest = d; best = i; } });
      f.tone = best;
      for (let k = 0; k < 3; k++) sums[best][k] += f.colour[k] * f.area;
      sums[best][3] += f.area;
    }
    tones = sums.map((sum, i) => (sum[3] ? sum.slice(0, 3).map((x) => x / sum[3]) : tones[i]));
  }
  const chromeTone = tones.reduce((best, tone, i) => (!isRed(tone) && luma(tone) > luma(tones[best]) ? i : best), 0);
  const darkTone = tones.reduce((best, tone, i) => (luma(tone) < luma(tones[best]) ? i : best), 0);
  console.log('tones', tones.map((t) => '#' + t.map((x) => Math.round(x * 255).toString(16).padStart(2, '0')).join('')).join(' '), 'chrome', chromeTone, 'dark', darkTone);
  return { fill, tones, chromeTone, darkTone };
}

/**
 * The parts written to `file`: each a mesh in its frame (`mirror`: flipped across x), its
 * triangles sorted by kind with extras.groups [first index, index count, kind], a COLOR_0 fill,
 * and its `points` as empty child nodes. `kindOf(part, fill, tone)` gives [kind, tone] for a
 * triangle. The colour map goes along upscaled to `mapSize` and sharpened; `extras` is the asset's.
 * `doubleSided`: the material is drawn from both faces, as a sculpture whose own says so (some of
 * its triangles face in).
 */
export async function writeParts(file, s, parts, { scale, generator, name, fills, kindOf, extras, mapSize = 4096, doubleSided = false }) {
  const { pos, nor, uv, index } = s;
  const { local, localDir } = inFrame(scale);
  const out = { asset: { version: '2.0', generator, extras: {} }, scene: 0, scenes: [{ nodes: [] }], nodes: [], meshes: [], accessors: [], bufferViews: [], buffers: [{ byteLength: 0 }] };
  const views = new Map();
  const addView = (bytes, target) => {
    const i = out.bufferViews.length;
    out.bufferViews.push({ buffer: 0, byteLength: bytes.length, ...(target ? { target } : {}) });
    views.set(i, Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
    return i;
  };
  const addAccessor = (array, type, componentType, target, minmax) => {
    const view = addView(array, target);
    const width = { SCALAR: 1, VEC2: 2, VEC3: 3 }[type];
    const accessor = { bufferView: view, componentType, count: array.length / width, type };
    if (minmax) {
      accessor.min = [Infinity, Infinity, Infinity];
      accessor.max = [-Infinity, -Infinity, -Infinity];
      for (let i = 0; i < array.length; i += 3) for (let c = 0; c < 3; c++) {
        accessor.min[c] = Math.min(accessor.min[c], array[i + c]);
        accessor.max[c] = Math.max(accessor.max[c], array[i + c]);
      }
    }
    out.accessors.push(accessor);
    return out.accessors.length - 1;
  };

  for (const part of parts) {
    const remap = new Map();
    const P = [], N = [], T = [], C = [], I = [];
    const flip = part.mirror ? -1 : 1;
    const byKind = [[], [], []];
    for (const piece of part.pieces) for (const t of s.trianglesOf.get(piece)) {
      const f = fills.fill.get(t);
      const [kind, tone] = kindOf(part, f, f.tone);
      byKind[kind].push([t, tone]);
    }
    const groups = [];
    byKind.forEach((list, kind) => {
      if (!list.length) return;
      const first = I.length;
      for (const [t, tone] of list) {
        const tri = [index[t], index[t + 1], index[t + 2]];
        if (part.mirror) tri.reverse();
        for (const v of tri) {
          const key = `${v}:${tone}:${kind}`;
          if (!remap.has(key)) {
            remap.set(key, P.length / 3);
            const p = local(part.frame, [pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]]);
            const n = localDir(part.frame, [nor[v * 3], nor[v * 3 + 1], nor[v * 3 + 2]]);
            P.push(p[0] * flip, p[1], p[2]);
            N.push(n[0] * flip, n[1], n[2]);
            T.push(uv[v * 2], uv[v * 2 + 1]);
            C.push(...linear(fills.tones[tone]));
          }
          I.push(remap.get(key));
        }
      }
      groups.push([first, I.length - first, kind]);
    });
    const primitive = {
      attributes: {
        POSITION: addAccessor(new Float32Array(P), 'VEC3', 5126, 34962, true),
        NORMAL: addAccessor(new Float32Array(N), 'VEC3', 5126, 34962),
        TEXCOORD_0: addAccessor(new Float32Array(T), 'VEC2', 5126, 34962),
        COLOR_0: addAccessor(new Float32Array(C), 'VEC3', 5126, 34962),
      },
      indices: addAccessor(new Uint16Array(I), 'SCALAR', 5123, 34963),
      material: 0,
    };
    out.meshes.push({ name: part.name, primitives: [primitive], extras: { groups } });
    const children = Object.entries(part.points ?? {}).map(([pointName, at]) => {
      out.nodes.push({ name: pointName, translation: local(part.frame, at) });
      return out.nodes.length - 1;
    });
    out.nodes.push({ name: part.name, mesh: out.meshes.length - 1, ...(children.length ? { children } : {}) });
    out.scenes[0].nodes.push(out.nodes.length - 1);
  }

  // the texture: the colour map upscaled and sharpened
  const colour = await sharp(s.colourBytes)
    .resize(mapSize, mapSize, { kernel: 'lanczos3' })
    .sharpen({ sigma: 1.2, m1: 0.4, m2: 1.8 })
    .webp({ quality: 88, effort: 6 })
    .toBuffer();
  out.images = [colour].map((bytes) => ({ bufferView: addView(bytes), mimeType: 'image/webp' }));
  out.samplers = [{ magFilter: 9729, minFilter: 9987 }];
  out.textures = [0].map((source) => ({ sampler: 0, extensions: { EXT_texture_webp: { source } } }));
  out.extensionsUsed = ['EXT_texture_webp'];
  out.extensionsRequired = ['EXT_texture_webp'];
  out.materials = [{ name, pbrMetallicRoughness: { baseColorTexture: { index: 0 }, metallicFactor: 1, roughnessFactor: 0.5 }, ...(doubleSided ? { doubleSided } : {}) }];
  out.asset.extras = extras;

  writeGlb(file, { json: out, bin: Buffer.alloc(0) }, views);
  console.log(file, out.asset.extras, 'parts', parts.length, 'triangles', parts.reduce((n, p) => n + p.pieces.reduce((m, k) => m + s.trianglesOf.get(k).length, 0), 0));
}
