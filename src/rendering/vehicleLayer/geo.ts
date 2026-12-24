import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Position } from '@/game/VehicleController';

const EARTH = 6378137;

export function eastNorth(origin: Position, point: Position) {
  const lat = origin[1] * Math.PI / 180;
  return {
    east: (point[0] - origin[0]) * Math.PI / 180 * EARTH * Math.cos(lat),
    north: (point[1] - origin[1]) * Math.PI / 180 * EARTH,
  };
}

export function smokeTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const draw = canvas.getContext('2d')!;
  const glow = draw.createRadialGradient(32, 32, 2, 32, 32, 31);
  glow.addColorStop(0, 'rgba(255,255,255,0.9)');
  glow.addColorStop(0.4, 'rgba(236,236,232,0.45)');
  glow.addColorStop(1, 'rgba(255,255,255,0)');
  draw.fillStyle = glow;
  draw.fillRect(0, 0, 64, 64);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/**
 * All the smoke and dust puffs as one instanced mesh: each puff is three crossed cards (flat,
 * upright, across) with its own place, size and fade. A mesh and a material per puff was over
 * a hundred draw calls a frame behind a car on a dirt road.
 */
export function puffField(texture: THREE.Texture, count: number) {
  const quad = new THREE.PlaneGeometry(1, 1);
  const geometry = mergeGeometries([quad.clone().rotateX(-Math.PI / 2), quad.clone(), quad.clone().rotateY(Math.PI / 2)])!;
  quad.dispose();
  const fade = new THREE.InstancedBufferAttribute(new Float32Array(count), 1);
  fade.setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('aFade', fade);
  // depthTest on: under an overpass the deck must occlude the plume (depthWrite
  // stays off so soft puffs don't punch holes in later transparent geometry).
  // One pass: of one colour, the cards' order does not show; back and front apart were two draws,
  // each with its program looked for anew.
  const material = new THREE.MeshBasicMaterial({ map: texture, color: '#8b887f', transparent: true, depthWrite: false, depthTest: true, side: THREE.DoubleSide, forceSinglePass: true });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aFade;\nvarying float vFade;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFade = aFade;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vFade;')
      .replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.a *= vFade;');
  };
  material.customProgramCacheKey = () => 'puff-field';
  const mesh = new THREE.InstancedMesh(geometry, material, count);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false;
  mesh.renderOrder = 3;
  mesh.count = 0;
  return { mesh, fade };
}
