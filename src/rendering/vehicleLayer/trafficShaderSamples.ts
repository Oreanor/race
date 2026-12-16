import * as THREE from 'three';
import { cityHaze } from '../cityHaze.ts';
import { metalSheen } from '../metalSheen.ts';

/** Compile-only proxies for the cold Phong programs used by arriving
 * vehicles. The map flag matters to the program key, the pixels do not.
 * No model download, texture upload or scene draw is needed. */
export function trafficShaderSamples() {
  const samples = new THREE.Group();
  const map = new THREE.Texture();
  map.colorSpace = THREE.SRGBColorSpace;
  const paint = metalSheen(cityHaze(new THREE.MeshPhongMaterial({ map, side: THREE.DoubleSide })), 0.3, 0.08);
  const wheels = cityHaze(new THREE.MeshPhongMaterial({ vertexColors: true }));
  // The recessed faces of the arriving walkers use the back-face variant.
  const recess = cityHaze(new THREE.MeshPhongMaterial({ side: THREE.BackSide }));
  const shape = new THREE.PlaneGeometry();
  shape.setAttribute('color', new THREE.BufferAttribute(new Float32Array(12), 3));
  samples.add(new THREE.Mesh(new THREE.PlaneGeometry(), paint), new THREE.InstancedMesh(shape, wheels, 0),
    new THREE.Mesh(new THREE.PlaneGeometry(), recess));
  return samples;
}
