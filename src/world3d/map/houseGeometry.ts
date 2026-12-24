import * as THREE from 'three';
import type { HouseVertices } from '../tiles/housePack.ts';

/** A batch of houses for the facade material: three attributes of whole words, which its vertex shader
 * unpacks (HOUSE_VERTEX). Without positions of its own: give it its bounds. */
export function houseGeometry({ place, paint, grid }: HouseVertices) {
  return new THREE.BufferGeometry()
    .setAttribute('aPlace', new THREE.BufferAttribute(place, 4))
    .setAttribute('aPaint', new THREE.BufferAttribute(paint, 4))
    .setAttribute('aGrid', new THREE.BufferAttribute(grid, 4));
}

/** The words of such a batch, null for any other geometry. */
export function houseVertices(geometry: THREE.BufferGeometry | undefined): HouseVertices | null {
  const { aPlace, aPaint, aGrid } = geometry?.attributes ?? {};
  return aPlace ? { place: aPlace.array, paint: aPaint.array, grid: aGrid.array } as HouseVertices : null;
}
