// Split the original single mesh offline. Bake the plinth, closed top and creased normals
// so a statue arriving during play is already two independent instanced shapes.
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { mergeVertices, toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { MONUMENTS, monumentBaseTop } from '../src/world3d/tiles/monuments.ts';
import { modelLoader } from '../src/rendering/modelLoader.ts';

/**
 * A sculpted statue cut for the game: stood on the ground at its height, turned to face +Z,
 * its base centred on the spot; the base (every triangle under its top) and the bronze apart,
 * the bronze with its foot at the origin (it stands on the base's top, and tips from there).
 */
export function cutStatue(source, m) {
  const whole = source.index ? source.toNonIndexed() : source.clone();
  for (const name of Object.keys(whole.attributes)) if (name !== 'position') whole.deleteAttribute(name);
  whole.computeBoundingBox();
  const box = whole.boundingBox;
  const k = m.height / (box.max.y - box.min.y);
  whole.translate(0, -box.min.y, 0).scale(k, k, k).rotateY(m.yaw).translate(0, m.plinth, 0);
  const position = whole.getAttribute('position');
  const top = monumentBaseTop(m);
  const low = [], high = [];
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (let i = 0; i < position.count; i += 3) {
    const under = (position.getY(i) + position.getY(i + 1) + position.getY(i + 2)) / 3 < top;
    for (let v = i; v < i + 3; v++) {
      (under ? low : high).push(position.getX(v), position.getY(v), position.getZ(v));
      if (under) { x0 = Math.min(x0, position.getX(v)); x1 = Math.max(x1, position.getX(v)); z0 = Math.min(z0, position.getZ(v)); z1 = Math.max(z1, position.getZ(v)); }
    }
  }
  const cx = Number.isFinite(x0) ? (x0 + x1) / 2 : 0, cz = Number.isFinite(z0) ? (z0 + z1) / 2 : 0;
  // the pedestal under it: a foot, a shaft a little in from the sculpture's own step, a cornice
  // the base's top closed under the bronze's feet (the sculpture is one skin: with the
  // bronze knocked off, the cut stood open)
  {
    let ax0 = Infinity, ax1 = -Infinity, az0 = Infinity, az1 = -Infinity;
    for (let i = 0; i < low.length; i += 3) {
      if (low[i + 1] < top - 0.12) continue;
      ax0 = Math.min(ax0, low[i]); ax1 = Math.max(ax1, low[i]); az0 = Math.min(az0, low[i + 2]); az1 = Math.max(az1, low[i + 2]);
    }
    if (Number.isFinite(ax0)) {
      const mx = (ax0 + ax1) / 2, mz = (az0 + az1) / 2, rx = (ax1 - ax0) / 2 * 0.93, rz = (az1 - az0) / 2 * 0.93, y = top - 0.012;
      for (let k = 0; k < 16; k++) {
        const a0 = k / 16 * Math.PI * 2, a1 = (k + 1) / 16 * Math.PI * 2;
        low.push(mx, y, mz, mx + Math.sin(a0) * rx, y, mz + Math.cos(a0) * rz, mx + Math.sin(a1) * rx, y, mz + Math.cos(a1) * rz);
      }
    }
  }
  const [hw, hl] = m.half;
  const foot = Math.min(0.3, m.plinth * 0.2), cornice = Math.min(0.16, m.plinth * 0.12);
  for (const block of [
    new THREE.BoxGeometry(hw * 2.2, foot, hl * 2.2).translate(cx, foot / 2, cz),
    new THREE.BoxGeometry(hw * 1.8, m.plinth - foot - cornice, hl * 1.8).translate(cx, (m.plinth - cornice + foot) / 2, cz),
    new THREE.BoxGeometry(hw * 2.06, cornice, hl * 2.06).translate(cx, m.plinth - cornice / 2, cz),
  ]) {
    const flat = block.toNonIndexed();
    low.push(...flat.getAttribute('position').array);
    flat.dispose(); block.dispose();
  }
  const part = (list, drop) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(list, 3));
    g.translate(-cx, -drop, -cz);
    // smooth where the sculptor's surface is smooth, creased at its edges
    const out = mergeVertices(toCreasedNormals(g, Math.PI / 5));
    out.computeBoundingSphere();
    return out;
  };
  return { base: part(low, 0), figure: part(high, top) };
}

/** Uncompressed input to the common GLB packer. Figure vertices are relative to the hinge. */
export async function prepareStatue(file, bytes) {
  const m = MONUMENTS.find(entry => entry.file === file);
  assert.ok(m, 'Missing statue dimensions for ' + file);
  const { scene } = await modelLoader().parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '');
  scene.updateMatrixWorld(true);
  const meshes = scene.getObjectsByProperty('isMesh', true);
  assert.equal(meshes.length, 1, file);
  const [mesh] = meshes;
  const source = mesh.geometry;
  source.applyMatrix4(mesh.matrixWorld);
  const parts = cutStatue(source, m);
  const json = {
    asset: { version: '2.0', extras: { statue: 1 } }, scene: 0, scenes: [{ nodes: [0, 1] }],
    nodes: [{ name: 'base', mesh: 0 }, { name: 'figure', mesh: 1, translation: [0, monumentBaseTop(m), 0] }],
    meshes: [], accessors: [], bufferViews: [], buffers: [{ byteLength: 0 }],
  };
  const chunks = [];
  function add(data, vectors = true) {
    const bytes = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
    const id = json.bufferViews.length;
    json.bufferViews.push({ buffer: 0, byteLength: bytes.length, byteOffset: json.buffers[0].byteLength });
    json.accessors.push({ bufferView: id, count: data.length / (vectors ? 3 : 1),
      type: vectors ? 'VEC3' : 'SCALAR', componentType: vectors ? 5126 : 5125 });
    chunks.push(bytes);
    json.buffers[0].byteLength += bytes.length;
    return id;
  }
  for (const { name } of json.nodes) {
    const g = parts[name];
    // At most 0.061 mm per axis, finer than the original scan. The low mantissa
    // bits then compress away without another dequantisation pass in the game.
    const position = g.attributes.position.array.map(v => Math.round(v * 8192) / 8192);
    const attributes = { POSITION: add(position), NORMAL: add(g.attributes.normal.array) };
    json.meshes.push({ primitives: [{ attributes, indices: add(new Uint32Array(g.index.array), false) }] });
  }
  return { json, bin: Buffer.concat(chunks) };
}
