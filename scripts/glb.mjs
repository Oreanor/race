// A binary glTF file read and written by hand, for the scripts that tidy the car models
// (car-atlases.mjs, car-normals.mjs): its JSON, its one buffer, an accessor's numbers.
import fs from 'node:fs';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

await MeshoptDecoder.ready;
export const MESHOPT = 'EXT_meshopt_compression';

export const COMPONENT = { 5120: ['getInt8', 1, 127], 5121: ['getUint8', 1, 255], 5122: ['getInt16', 2, 32767], 5123: ['getUint16', 2, 65535], 5125: ['getUint32', 4, 1], 5126: ['getFloat32', 4, 1] };
export const WIDTH = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };

export function readGlb(file) {
  const data = fs.readFileSync(file);
  const jsonLength = data.readUInt32LE(12);
  const json = JSON.parse(data.subarray(20, 20 + jsonLength).toString());
  const bin = data.subarray(20 + jsonLength + 8);
  if (!json.extensionsUsed?.includes(MESHOPT)) return { json, bin };

  // Present packed models to the existing editing scripts as ordinary single-buffer GLBs.
  // Edits can then change vertex counts and offsets freely. Repack with optimize-models.mjs.
  let length = 0;
  const views = json.bufferViews.map(view => {
    const ext = view.extensions?.[MESHOPT];
    const start = view.byteOffset ?? 0;
    let bytes = bin.subarray(start, start + view.byteLength);
    if (ext) {
      if (ext.buffer !== 0 || ext.count * ext.byteStride !== view.byteLength) throw Error('Invalid meshopt view');
      bytes = Buffer.alloc(view.byteLength);
      const offset = ext.byteOffset ?? 0;
      MeshoptDecoder.decodeGltfBuffer(bytes, ext.count, ext.byteStride, bin.subarray(offset, offset + ext.byteLength), ext.mode, ext.filter);
      delete view.extensions[MESHOPT];
      if (!Object.keys(view.extensions).length) delete view.extensions;
    }
    view.buffer = 0;
    view.byteOffset = length;
    const pad = (4 - bytes.length % 4) % 4;
    length += bytes.length + pad;
    return [bytes, Buffer.alloc(pad)];
  });
  json.buffers = [{ byteLength: length }];
  for (const key of ['extensionsUsed', 'extensionsRequired']) {
    if (json[key]) json[key] = json[key].filter(name => name !== MESHOPT);
    if (!json[key]?.length) delete json[key];
  }
  return { json, bin: Buffer.concat(views.flat()) };
}

export function viewBytes({ json, bin }, index) {
  const view = json.bufferViews[index];
  return bin.subarray(view.byteOffset ?? 0, (view.byteOffset ?? 0) + view.byteLength);
}

/**
 * The file again with some buffer views' bytes replaced (`swaps`: view index → bytes). What was
 * changed in `glb.bin` in place is written too.
 */
export function writeGlb(file, glb, swaps = new Map()) {
  const { json } = glb;
  const order = json.bufferViews.map((_, i) => i).sort((a, b) => (json.bufferViews[a].byteOffset ?? 0) - (json.bufferViews[b].byteOffset ?? 0));
  const parts = [];
  let at = 0;
  for (const i of order) {
    const bytes = swaps.get(i) ?? Buffer.from(viewBytes(glb, i));
    const pad = (4 - at % 4) % 4;
    if (pad) { parts.push(Buffer.alloc(pad)); at += pad; }
    json.bufferViews[i].byteOffset = at;
    json.bufferViews[i].byteLength = bytes.length;
    parts.push(bytes);
    at += bytes.length;
  }
  const tail = (4 - at % 4) % 4;
  if (tail) parts.push(Buffer.alloc(tail));
  const bin = Buffer.concat(parts);
  json.buffers[0].byteLength = bin.length;
  fs.writeFileSync(file, glbBytes(json, bin));
}

export function glbBytes(json, bin) {
  if (bin.length % 4) throw Error('Unaligned binary chunk');
  let text = Buffer.from(JSON.stringify(json));
  if (text.length % 4) text = Buffer.concat([text, Buffer.alloc(4 - text.length % 4, 0x20)]);
  const head = Buffer.alloc(12);
  head.writeUInt32LE(0x46546c67, 0);
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(12 + 8 + text.length + 8 + bin.length, 8);
  const jsonHead = Buffer.alloc(8), binHead = Buffer.alloc(8);
  jsonHead.writeUInt32LE(text.length, 0);
  jsonHead.writeUInt32LE(0x4e4f534a, 4);
  binHead.writeUInt32LE(bin.length, 0);
  binHead.writeUInt32LE(0x004e4942, 4);
  return Buffer.concat([head, jsonHead, text, binHead, bin]);
}

export function readAccessor(glb, index) {
  const accessor = glb.json.accessors[index], view = glb.json.bufferViews[accessor.bufferView];
  const [get, bytes, full] = COMPONENT[accessor.componentType];
  const width = WIDTH[accessor.type], stride = view.byteStride || width * bytes;
  const start = glb.bin.byteOffset + (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
  const at = new DataView(glb.bin.buffer, start);
  const scale = accessor.normalized ? 1 / full : 1;
  const out = new Float64Array(accessor.count * width);
  for (let i = 0; i < accessor.count; i++) for (let c = 0; c < width; c++) out[i * width + c] = at[get](i * stride + c * bytes, true) * scale;
  return out;
}
