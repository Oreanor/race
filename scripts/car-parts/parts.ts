import * as THREE from 'three';

/** What is built in code for a car and written into its file, by the finish the game gives it (carFinishes.ts). */
export type Parts = { matte: THREE.BufferGeometry[]; bright: THREE.BufferGeometry[]; spare?: SpareWheel };
/**
 * Where a spare wheel is carried, in the file's own space: the game builds it there in the car's
 * wheel style, as its other wheels, so it takes the rims picked in the showroom
 * (scene extras `spareWheel`). A unit wheel facing +Z, turned and moved so; `radius` in the
 * file's units, `width` in tyre radii.
 */
export type SpareWheel = { position: number[]; quaternion: number[]; radius: number; width: number };
/** The same with lit tubes and lamps. */
export type LitParts = Parts & { glow: THREE.BufferGeometry[] };

/** `geometry` with every corner in `color`. */
export function tinted(geometry: THREE.BufferGeometry, color: THREE.ColorRepresentation) {
  const { r, g, b } = new THREE.Color(color);
  const colors = new THREE.BufferAttribute(new Float32Array(geometry.attributes.position.count * 3), 3);
  for (let i = 0; i < colors.count; i++) colors.setXYZ(i, r, g, b);
  return geometry.setAttribute('color', colors);
}
