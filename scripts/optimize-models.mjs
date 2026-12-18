// node scripts/optimize-models.mjs [--from=folder] [--write] [paths relative to public/models]
// Repack rigid models only. The articulated bodies in mech/ have a separate reader and group layout.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { Matrix4 } from 'three';
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { bodyPaint } from '../src/rendering/vehicleLayer/bodyPaint.ts';
import { buildTopology, weld } from '../src/app/wheels/core/topology.ts';
import { axleCount, guessCutters } from '../src/app/wheels/core/seeds.ts';
import { BODY, cutAll, fitCutters } from '../src/app/wheels/core/autoCut.ts';
import { railModels } from '../src/rendering/trainPaint.ts';
import { COMPONENT, WIDTH, MESHOPT, glbBytes, readAccessor, readGlb, viewBytes } from './glb.mjs';
import { repairBody, replaceFireLadders, replaceOptimusBox } from './car-body-fixes.mjs';
import { prepareStatue } from './prepare-statue.mjs';

await Promise.all([MeshoptEncoder.ready, MeshoptSimplifier.ready]);
MeshoptSimplifier.useExperimentalFeatures = true;
const mountsByCar = new Map();

// Measure once on the full car, in scene coordinates, exactly as the wheel editor does.
// The LOD uses the same mounts. Only its cut is different. Auxiliary grilles are untouched.
function removeWheels(file, json, positions, indices) {
  const name = path.basename(file, '.glb');
  if (!axleCount(name) || !/^(lod\/)?[^/]+\.glb$/.test(file)) return indices;
  const scene = json.scenes[json.scene ?? 0];
  if (scene.extras?.wheelMounts) {
    mountsByCar.set(name, scene.extras.wheelMounts);
    return indices;
  }
  const node = json.nodes[0];
  assert.ok(node.mesh === 0 && node.scale && node.translation && !node.rotation && !node.matrix);
  const points = positions.map((v, i) => v * node.scale[i % 3] + node.translation[i % 3]);
  const topology = buildTopology(points, indices, weld(positions));
  const mounts = file.startsWith('lod/')
    ? mountsByCar.get(name) ?? readGlb(path.join(root, path.basename(file))).json.scenes[0].extras?.wheelMounts
    : fitCutters(topology, guessCutters(name, topology));
  assert.equal(mounts?.length, 2 * axleCount(name), 'Pack the full car before its LOD: ' + file);
  const assigned = cutAll(topology, mounts);
  const counts = mounts.map((_, k) => assigned.filter(x => x === k).length);
  assert.ok(counts.every(n => n >= (file.startsWith('lod/') ? 10 : 150)), 'Check wheel cut: ' + file);
  const body = indices.filter((_, i) => assigned[Math.floor(i / 3)] === BODY);
  assert.ok(body.length > indices.length * 0.25, 'Check remaining body: ' + file);
  if (!file.startsWith('lod/')) {
    assert.ok(counts.every((n, k) => n > counts[k ^ 1] * 0.5), 'Check asymmetric wheel cut: ' + file);
    assert.ok(mounts.every(w => Math.abs(w.y - w.r - topology.min[1]) < 0.2 * w.r), 'Check ground: ' + file);
  }
  scene.extras = { ...scene.extras, wheelMounts: mounts };
  mountsByCar.set(name, mounts);
  return body;
}

// Only distant stand-ins may lose faces. Preserve open borders, the dimensions used to fit
// the model and the UV/normal discontinuities. The Supra has hand-stitched edges.
function simplify(glb, primitive, positions, indices, limit) {
  const { POSITION, NORMAL, TEXCOORD_0 } = primitive.attributes;
  const { count, min, max } = glb.json.accessors[POSITION];
  const normals = readAccessor(glb, NORMAL);
  const uv = TEXCOORD_0 == null ? null : readAccessor(glb, TEXCOORD_0);
  const tex = glb.json.materials?.[primitive.material]?.pbrMetallicRoughness?.baseColorTexture;
  const scale = tex?.extensions?.KHR_texture_transform?.scale ?? [1, 1];
  const weights = uv ? [0.01, 0.01, 0.01, 0.2, 0.2] : [0.01, 0.01, 0.01];
  const attrs = new Float32Array(count * weights.length);
  const locked = new Uint8Array(count);
  for (let i = 0; i < count; i++) {
    const start = i * weights.length;
    for (let j = 0; j < 3; j++) {
      const v = positions[i * 3 + j];
      if (v === min[j] || v === max[j]) locked[i] = 1;
      attrs[start + j] = normals[i * 3 + j];
    }
    if (uv) for (let j = 0; j < 2; j++) attrs[start + 3 + j] = uv[2 * i + j] * scale[j];
  }
  const [out, error] = MeshoptSimplifier.simplifyWithAttributes(indices, positions, 3, attrs, weights.length,
    weights, locked, 3 * Math.floor(indices.length / 6), limit, ['LockBorder']);
  assert.ok(error <= limit && out.length > 0);
  return out;
}

function stripMaps(json, file) {
  const car = /^(lod\/)?[^/]+\.glb$/.test(file);
  const rail = /^trains\/(lod\/)?[^/]+\.glb$/.test(file) && Object.values(railModels).includes(path.basename(file));
  if (rail || (car && bodyPaint(path.basename(file), new Matrix4(), 1, file.startsWith('lod/'))?.procedural)) {
    for (const material of json.materials) {
      delete material.pbrMetallicRoughness.baseColorTexture;
      delete material.pbrMetallicRoughness.metallicRoughnessTexture;
      delete material.normalTexture;
      if (material.extras?.matteAtlas) {
        delete material.extras.matteAtlas;
        if (!Object.keys(material.extras).length) delete material.extras;
      }
    }
    for (const mesh of json.meshes) for (const p of mesh.primitives) delete p.attributes.TEXCOORD_0;
    delete json.images;
    delete json.textures;
    delete json.samplers;
    for (const key of ['extensionsUsed', 'extensionsRequired']) {
      json[key] = (json[key] ?? []).filter(e => e !== 'KHR_texture_transform' && e !== 'EXT_texture_webp');
      if (!json[key].length) delete json[key];
    }
  }
  // The coliseum renderer retains the colour map and replaces the rest of the material.
  if (file === 'landmarks/coliseum.glb') {
    const [material] = json.materials;
    assert.equal(material.pbrMetallicRoughness.baseColorTexture.index, 0);
    assert.equal(json.textures[0].extensions.EXT_texture_webp.source, 0);
    delete material.normalTexture;
    delete material.pbrMetallicRoughness.metallicRoughnessTexture;
    json.images.length = json.textures.length = 1;
    if (json.samplers) json.samplers.length = 1;
  }
}

// Most rail meshes already lie on a 14-bit grid. Keep fractional vertices (tram
// window repairs) as floats. The repaired tram also mixes unit and 127-length normals.
function compactAttribute(json, name, source, values) {
  const position = name === 'POSITION';
  if (position && !values.every(v => Number.isInteger(v) && v >= 0 && v <= 65535)) return;
  if (!position && name !== 'NORMAL') return;
  const packed = position ? new Uint16Array(source.count * 4) : new Int8Array(source.count * 4);
  for (let i = 0; i < source.count; i++) {
    const v = values.subarray(3 * i, 3 * i + 3);
    const scale = position ? 1 : 127 / (Math.hypot(...v) || 1);
    for (let j = 0; j < 3; j++) packed[4 * i + j] = Math.round(v[j] * scale);
  }
  for (const key of ['extensionsUsed', 'extensionsRequired']) {
    if (!(json[key] ??= []).includes('KHR_mesh_quantization')) json[key].push('KHR_mesh_quantization');
  }
  return { name, source: { ...source, componentType: position ? 5123 : 5120, normalized: !position },
    stride: packed.BYTES_PER_ELEMENT * 4, data: Buffer.from(packed.buffer) };
}

function pack(file, glb) {
  const json = structuredClone(glb.json);
  assert.ok(!json.animations && !json.skins && json.buffers.length === 1);
  const far = file.includes('lod/');
  const statue = file.startsWith('monuments/');
  const firstPass = !json.asset.extras?.packed;
  stripMaps(json, file);
  // Rebuild solely from live accessors/images. Old position buffers and unreferenced
  // accessors can survive an export even if their replacements are already in the file.
  json.bufferViews = [];
  json.accessors = [];
  const chunks = [];
  let offset = 0, decoded = 0;
  function append(bytes) {
    const at = offset, pad = (4 - bytes.length % 4) % 4;
    chunks.push(bytes, Buffer.alloc(pad));
    offset += bytes.length + pad;
    return { buffer: 0, byteLength: bytes.length, byteOffset: at };
  }
  for (const image of json.images ?? []) {
    image.bufferView = json.bufferViews.push(append(viewBytes(glb, image.bufferView))) - 1;
  }

  function store(data, stride, source, index = false) {
    const count = data.length / stride;
    const mode = index ? 'INDICES' : 'ATTRIBUTES'; // preserve even the first corner of every face
    const encoded = MeshoptEncoder.encodeGltfBuffer(data, count, stride, mode);
    const view = { target: index ? 34963 : 34962 };
    if (!index) view.byteStride = stride;
    if (encoded.length + 128 < data.length) {
      const check = Buffer.alloc(data.length);
      MeshoptDecoder.decodeGltfBuffer(check, count, stride, encoded, mode);
      assert.ok(check.equals(data), file);
      Object.assign(view, { buffer: 1, byteOffset: decoded, byteLength: data.length,
        extensions: { [MESHOPT]: { ...append(encoded), byteStride: stride, count, mode } } });
      decoded += (data.length + 3) & ~3;
    } else Object.assign(view, append(data));
    const bufferView = json.bufferViews.push(view) - 1;
    return json.accessors.push({ ...source, count, bufferView, byteOffset: 0 }) - 1;
  }
  for (const mesh of json.meshes) for (const p of mesh.primitives) {
    assert.ok(!p.targets && (p.mode ?? 4) === 4 && p.indices != null);
    const pos = new Float32Array(readAccessor(glb, p.attributes.POSITION));
    let indices = new Uint32Array(readAccessor(glb, p.indices));
    if (firstPass) indices = repairBody(file, pos, indices);
    if (mesh === json.meshes[0]) indices = removeWheels(file, json, pos, indices);
    const channels = Object.entries(p.attributes).map(([name, id]) => {
      const source = glb.json.accessors[id];
      const width = WIDTH[source.type] * COMPONENT[source.componentType][1];
      assert.ok(!source.sparse && source.count === pos.length / 3);
      if ((file.startsWith('trains/') || (statue && name === 'NORMAL')) && source.componentType === 5126) {
        const packed = compactAttribute(json, name, source, name === 'POSITION' ? pos : readAccessor(glb, id));
        if (packed) return packed;
      }
      const stride = (width + 3) & ~3;
      const data = Buffer.alloc(stride * source.count);
      if (name === 'POSITION' && source.componentType === 5126) {
        data.set(new Uint8Array(pos.buffer));
      } else {
        const view = glb.json.bufferViews[source.bufferView], bytes = viewBytes(glb, source.bufferView);
        for (let i = 0; i < source.count; i++) {
          const at = (source.byteOffset ?? 0) + i * (view.byteStride ?? width);
          bytes.copy(data, i * stride, at, at + width);
        }
      }
      return { name, source, stride, data };
    });
    if ((file === 'optimus.glb' || file === 'lod/optimus.glb') && !json.asset.extras?.cargoBox) {
      indices = replaceOptimusBox(pos, indices, channels);
      json.asset.extras = { ...json.asset.extras, cargoBox: 1 };
    }
    // Never weld across a remaining UV seam or a hard edge.
    const ids = new Map(), welded = new Int32Array(pos.length / 3).fill(-1);
    for (const i of indices) {
      assert.ok(i < welded.length);
      if (welded[i] !== -1) continue;
      const key = channels.map(({ data, stride }) => data.toString('latin1', i * stride, (i + 1) * stride)).join('');
      if (!ids.has(key)) ids.set(key, i);
      welded[i] = ids.get(key);
    }
    indices = indices.map(i => welded[i]);
    if (firstPass && far && indices.length > 300 && file !== 'lod/supra-82.glb') {
      indices = simplify(glb, p, pos, indices, file.startsWith('trains/') ? 0.0015 : 0.003);
    }
    // Insert the straight rails and rungs after simplification, in the same body draw.
    if ((file === 'fire-truck-no5.glb' || file === 'lod/fire-truck-no5.glb') && !json.asset.extras?.ladders) {
      indices = replaceFireLadders(pos, indices, channels, far);
      json.asset.extras = { ...json.asset.extras, ladders: 1 };
    }
    const [remap, used] = MeshoptSimplifier.compactMesh(indices);
    assert.ok(used < 65536);
    const compact = new Uint16Array(indices);
    p.indices = store(Buffer.from(compact.buffer), 2, { componentType: 5123, type: 'SCALAR' }, true);
    for (const { name, source, stride, data } of channels) {
      const output = Buffer.alloc(used * stride);
      for (let i = 0; i < remap.length; i++) if (remap[i] < used) {
        data.copy(output, remap[i] * stride, i * stride, (i + 1) * stride);
      }
      const accessor = { ...source };
      if (name === 'POSITION') {
        // Recompute after compaction: some LOD extrema belong to unused vertices.
        const [get, bytes] = COMPONENT[source.componentType];
        const xyz = new DataView(output.buffer, output.byteOffset, output.byteLength);
        const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
        for (let i = 0; i < used; i++) for (let j = 0; j < 3; j++) {
          const value = xyz[get](i * stride + j * bytes, true);
          min[j] = Math.min(min[j], value);
          max[j] = Math.max(max[j], value);
        }
        Object.assign(accessor, { min, max });
      }
      p.attributes[name] = store(output, stride, accessor);
    }
  }
  json.asset.extras = { ...json.asset.extras, packed: 1 };
  json.buffers = [{ byteLength: offset }];
  if (decoded) {
    json.buffers.push({ byteLength: decoded, extensions: { [MESHOPT]: { fallback: true } } });
    for (const key of ['extensionsUsed', 'extensionsRequired']) (json[key] ??= []).push(MESHOPT);
  }
  return glbBytes(json, Buffer.concat(chunks));
}

// (CAR_ROOT: the folder car-rebuild built into, as in car-parts/bake.mjs)
const root = process.env.CAR_ROOT ?? 'public/models';
const args = process.argv.slice(2);
const source = args.find(arg => arg.startsWith('--from='))?.slice(7) ?? root;
const paths = args.filter(arg => !arg.startsWith('--'));
const files = (paths.length ? paths : fs.readdirSync(source, { recursive: true }).filter(f => f.endsWith('.glb')))
  .map(name => name.replaceAll('\\', '/')).sort((a, b) => Number(a.includes('/')) - Number(b.includes('/')));
let before = 0, after = 0, changed = 0;
for (const file of files) {
  if (file.startsWith('mech/')) continue;
  assert.ok(/^(?:[\w-]+\/)*[\w-]+\.glb$/.test(file));
  const target = path.join(root, file);
  const input = path.join(source, file);
  const original = fs.readFileSync(input);
  let glb = readGlb(input);
  if (file.startsWith('monuments/') && !glb.json.asset.extras?.statue) {
    glb = await prepareStatue(path.basename(file), original);
  }
  const output = pack(file, glb);
  before += original.length;
  after += output.length;
  if (output.equals(original)) continue;
  changed++;
  console.log(file, original.length, '->', output.length);
  if (args.includes('--write')) fs.writeFileSync(target, output);
}
console.log({ before, after, changed });
