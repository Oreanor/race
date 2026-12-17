// A car model's meshes as one soup of triangles, for finding and cutting its wheels.

import * as THREE from 'three';
import type { Soup } from '../../../app/wheels/core/body.ts';
import { buildTopology, weld } from '../../../app/wheels/core/topology.ts';
import { isFitting } from '../carFittings.ts';

/** The model's meshes as one soup in the model's own space, and the materials of its meshes. Its fittings (carFinishes.ts) are no part of it. */
export function readModel(scene: THREE.Object3D) {
  scene.updateMatrixWorld(true);
  const position: number[] = [], normal: number[] = [], uv: number[] = [], index: number[] = [], group: number[] = [];
  const raw: number[] = [], rawGroup: number[] = [];
  const materials: THREE.Material[] = [];
  const point = new THREE.Vector3(), normalMatrix = new THREE.Matrix3();
  scene.traverse((node) => {
    if (!(node instanceof THREE.Mesh) || isFitting(node)) return;
    const geometry = node.geometry as THREE.BufferGeometry;
    const positions = geometry.getAttribute('position'), normals = geometry.getAttribute('normal'), uvs = geometry.getAttribute('uv');
    const base = position.length / 3, mesh = materials.length;
    materials.push(Array.isArray(node.material) ? node.material[0] : node.material);
    normalMatrix.getNormalMatrix(node.matrixWorld);
    for (let i = 0; i < positions.count; i++) {
      raw.push(positions.getX(i), positions.getY(i), positions.getZ(i));
      rawGroup.push(mesh);
      point.fromBufferAttribute(positions, i).applyMatrix4(node.matrixWorld);
      position.push(point.x, point.y, point.z);
      if (normals) point.fromBufferAttribute(normals, i).applyMatrix3(normalMatrix).normalize(); else point.set(0, 1, 0);
      normal.push(point.x, point.y, point.z);
      uv.push(uvs ? uvs.getX(i) : 0, uvs ? uvs.getY(i) : 0);
    }
    const indices = geometry.getIndex(), count = indices ? indices.count : positions.count;
    for (let i = 0; i + 2 < count; i += 3) {
      for (let k = 0; k < 3; k++) index.push(base + (indices ? indices.getX(i + k) : i + k));
      group.push(mesh);
    }
  });
  const soup: Soup = { position: new Float32Array(position), normal: new Float32Array(normal), uv: new Float32Array(uv), index: new Uint32Array(index), group: new Uint16Array(group) };
  const topology = buildTopology(soup.position, soup.index, weld(raw, rawGroup));
  return { soup, topology, materials };
}

