import * as THREE from 'three';
import type { ChunkData } from '../tiles/buildTile.ts';
import { fillFacadeIndex, prepareFacadeIndex, type FacadeIndex } from '../tiles/facadeIndices.ts';
import { HouseRuns } from './houseRuns.ts';

/** (a packed tile's vertices no longer hold `win`: its worker has always prepared the index) */
type Source = Pick<ChunkData, 'index' | 'baseIndexCount' | 'facadeIndex' | 'blocks'> & Partial<Pick<ChunkData, 'win'>>;

function applyRange(geometry: THREE.BufferGeometry, active: FacadeIndex) {
  const data = geometry.userData;
  data.baseIndexCount = active.baseCount;
  data.fullIndexCount = active.fullCount;
  (data.runs as HouseRuns | undefined)?.follow(active);
  geometry.setDrawRange(0, data.facadeFar ? active.baseCount : active.fullCount);
}

/** Use the worker's buffers directly. Only locally created buffers are extra
 * resident bytes: the worker already counted everything it transferred. */
export function installFacadeIndex(geometry: THREE.BufferGeometry, chunk: Source, skin: number) {
  const { index, win, baseIndexCount = index.length, facadeIndex } = chunk;
  const active = facadeIndex === undefined && win ? prepareFacadeIndex(index, win, baseIndexCount, skin) : facadeIndex;
  const data = geometry.userData;
  if (chunk.blocks) data.runs = new HouseRuns(chunk.blocks);
  if (!active) {
    geometry.setIndex(new THREE.BufferAttribute(index, 1));
    data.baseIndexCount = baseIndexCount;
    data.fullIndexCount = index.length;
    return 0;
  }
  // The style can change during worker execution or while waiting for upload.
  if (active.skin !== skin) fillFacadeIndex(active, index, baseIndexCount, skin);
  geometry.setIndex(new THREE.BufferAttribute(active.array, 1));
  data.sourceIndex = index;
  data.sourceBaseCount = baseIndexCount;
  data.facadeIndex = active;
  applyRange(geometry, active);
  return facadeIndex ? 0 : active.array.byteLength + active.ranges.byteLength;
}

export function selectFacadeSkin(geometry: THREE.BufferGeometry, skin: number) {
  const data = geometry.userData;
  const active = data.facadeIndex as FacadeIndex | undefined;
  if (!active || active.skin === skin) return;
  fillFacadeIndex(active, data.sourceIndex, data.sourceBaseCount, skin);
  applyRange(geometry, active);
  geometry.index!.needsUpdate = true;
}
