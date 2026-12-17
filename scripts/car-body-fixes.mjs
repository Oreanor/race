// Corrections for the original scans, in their stored coordinates. Run as part of
// optimize-models.mjs on import. The game and the wheel editor see the repaired mesh.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { buildTopology, weld } from '../src/app/wheels/core/topology.ts';
import { smoothNivaPillars } from './nivaVents.ts';

// Keep the chassis, tank supports and exhausts. Both scans use the same grid.
// Bake the six flat panels and their narrow bevels into the existing body draw.
export function replaceOptimusBox(position, index, channels) {
  // The bottom of the scan still has two small tabs at the tail. The old
  // front wheel barrels also protrude right through the new tyre walls.
  const inside = i => position[i * 3] > 6176 && (position[i * 3 + 1] > 2600 || position[i * 3] > 15700);
  const barrel = i => Math.abs(position[3*i+2] - 3322.5) > 2556 &&
    Math.hypot(position[3*i] - 2310, position[3*i+1] - 1200) < 980;
  const kept = [];
  for (let t = 0; t < index.length; t += 3) {
    const a = index[t], b = index[t + 1], c = index[t + 2];
    if (barrel(a) || barrel(b) || barrel(c)) continue;
    if (!inside(a) || !inside(b) || !inside(c)) kept.push(a, b, c);
  }
  const box = new RoundedBoxGeometry(10178, 6333, 6645, 1, 92);
  box.translate(11294, 5766.5, 3322.5);
  box.deleteAttribute('uv');
  const shape = mergeVertices(box);
  const points = channels.find(c => c.name === 'POSITION');
  const normals = channels.find(c => c.name === 'NORMAL');
  if (channels.length !== 2 || points.source.componentType !== 5126 || normals.source.componentType !== 5120)
    throw Error('Unexpected Optimus vertex format');
  // Reuse vertices freed by the scan, before the packer compacts the remaining mesh.
  const used = new Set(kept), slots = [];
  for (let i = 0; i < position.length / 3; i++) if (!used.has(i)) slots.push(i);
  if (slots.length < shape.attributes.position.count) throw Error('Unexpected Optimus box');
  for (let i = 0; i < shape.attributes.position.count; i++) for (let j = 0; j < 3; j++) {
    points.data.writeFloatLE(Math.round(shape.attributes.position.array[3*i+j]), slots[i]*points.stride + j*4);
    normals.data.writeInt8(Math.round(shape.attributes.normal.array[3*i+j]*127), slots[i]*normals.stride + j);
  }
  for (const i of shape.index.array) kept.push(slots[i]);
  return new Uint32Array(kept);
}

// The two ladders are separate islands above the hoses. The old LOD lost
// nine of the fourteen rungs, so rebuild both sets on the same 14-bit grid.
// With the wheels fitted, the two detail levels centre at 3311 and 3301.
const centre = 3306;
/** Whether the corner at `i` (in vertices) is in the fire engine's ladders, both sides, in the file's units. */
export const inFireLadders = (position, i) =>
  position[3 * i] >= 9200 && position[3 * i + 1] >= 3900 && Math.abs(position[3 * i + 2] - centre) >= 1900;

export function replaceFireLadders(position, index, channels, far) {
  const body = buildTopology(position, index);
  const keep = new Set();
  for (let k = 0; k < index.length; k++) {
    if (!inFireLadders(position, index[k])) keep.add(body.island[Math.floor(k / 3)]);
  }
  // Four rails plus whichever rungs survived the LOD simplifier.
  const removed = body.islands - keep.size;
  if (removed < (far ? 4 : 18) || removed > 18) throw Error(`Unexpected fire engine ladders (${removed} parts)`);
  const kept = index.filter((_, k) => keep.has(body.island[Math.floor(k / 3)]));

  const parts = [];
  for (const side of [-1, 1]) {
    const z = centre + side * 2368;
    for (const y of [4040, 5130]) {
      const rail = far ? new THREE.BoxGeometry(6624, 192, 148) : new RoundedBoxGeometry(6624, 192, 148, 1, 24);
      parts.push(rail.translate(12716, y, z));
    }
    for (let i = 0; i < 7; i++) {
      parts.push(new THREE.CylinderGeometry(63, 63, 1090, far ? 4 : 10, 1, true)
        .translate(9920 + i * 932, 4585, z));
    }
    // Two saddles line up with the hose clips. The round foot under each
    // beacon is centred over the first rung.
    for (const x of [10556, 14690]) {
      parts.push(new THREE.BoxGeometry(190, 182, 810).translate(x, 3920, centre + side * 2115));
    }
    parts.push(new THREE.CylinderGeometry(300, 300, 100, far ? 6 : 12).translate(9920, 5250, z));
  }
  const ladders = mergeGeometries(parts.map(part => mergeVertices(part.deleteAttribute('uv'))));
  const points = channels.find(c => c.name === 'POSITION');
  const normals = channels.find(c => c.name === 'NORMAL');
  if (channels.length !== 2 || points.source.componentType !== 5126 || normals.source.componentType !== 5120)
    throw Error('Unexpected fire engine vertex format');
  const { position: vertices, normal } = ladders.attributes;
  const base = position.length / 3;
  const result = new Uint32Array(kept.length + ladders.index.count);
  result.set(kept);
  for (let i = 0; i < ladders.index.count; i++) result[kept.length + i] = base + ladders.index.getX(i);
  for (const channel of channels) channel.data = Buffer.concat([channel.data, Buffer.alloc(vertices.count * channel.stride)]);
  for (let i = 0; i < vertices.count; i++) for (let j = 0; j < 3; j++) {
    points.data.writeFloatLE(Math.round(vertices.array[3*i+j]), (base+i)*points.stride + j*4);
    normals.data.writeInt8(Math.round(normal.array[3*i+j]*127), (base+i)*normals.stride + j);
  }
  return result;
}

function scoopIsland(body) {
  const length = body.max[0] - body.min[0];
  for (let t = 0; t < body.triangles; t++) {
    const x = (body.centroid[3 * t] - body.min[0]) / length;
    const y = (body.centroid[3 * t + 1] - body.min[1]) / length;
    if (x > 0.55 && x < 0.60 && y > 0.28) {
      const island = body.island[t];
      // Never strip the body if a replacement mesh joins the two.
      return body.islandTriangles[island] < body.triangles / 10 ? island : -1;
    }
  }
  return -1;
}

function stitchHood(position, index) {
  const ids = new Map();
  for (let i = 0; i < position.length; i += 3) {
    if (position[i] >= 4200 && position[i] <= 5600) ids.set(position.subarray(i, i + 3).join(','), i / 3);
  }
  const triangles = [];
  for (const ring of [
    ['4277,3325,2315', '5472,3393,1398', '5472,3368,1364', '4790,3266,758'],
    ['4260,3376,3898', '4260,3351,4007', '5245,3443,3999', '5262,3443,3856'],
    ['4260,3351,4007', '4277,3325,4049', '5245,3418,4100', '5245,3443,3999'],
    ['4790,3266,5632', '5472,3393,4967', '5245,3418,4100'],
  ]) {
    if (!ring.every(key => ids.has(key))) throw Error('Unexpected Supra windscreen');
    for (let i = 2; i < ring.length; i++) triangles.push(ids.get(ring[0]), ids.get(ring[i-1]), ids.get(ring[i]));
  }
  return new Uint32Array([...index, ...triangles]);
}

export function repairBody(path, position, index) {
  if (path === 'supra-82.glb' || path === 'lod/supra-82.glb') return stitchHood(position, index);
  if (path === 'ferrari-diaboro.glb') {
    const body = buildTopology(position, index, weld(position));
    const scoop = scoopIsland(body);
    if (scoop < 0 || body.islandTriangles[scoop] !== 554) throw Error('Unexpected Diaboro intake');
    return index.filter((_, i) => body.island[Math.floor(i / 3)] !== scoop);
  }
  if (path === 'lada-niva.glb') {
    // Measured with the replacement tyres fitted, converted back into stored units.
    if (position.length !== 12527 * 3) throw Error('Unexpected Niva body');
    const box = new THREE.Box3().setFromArray(position);
    box.min.y = 5.143;
    smoothNivaPillars(new THREE.BufferAttribute(position, 3), box);
  }
  return index;
}
