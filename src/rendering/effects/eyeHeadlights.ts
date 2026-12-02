import type * as THREE from 'three';
import type { FocusLamps } from '@/world3d/map/ThreeMap';
import type { Enu } from './WorldParticles.ts';

export function eyeLampPose(left: Enu, right: Enu, direction: Enu, rangeScale = 1): FocusLamps {
  return {
    heading: Math.atan2(direction.e, direction.n), dip: Math.atan2(-direction.u, Math.hypot(direction.e, direction.n)),
    forward: 0, up: (left.u + right.u) / 2,
    offset: { e: (left.e + right.e) / 2, n: (left.n + right.n) / 2 },
    separation: { e: (right.e - left.e) / 2, n: (right.n - left.n) / 2, u: (right.u - left.u) / 2 },
    rangeScale,
  };
}

export function setEyeBeams(beams: readonly THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>[], night: number, opacity: number) {
  for (const beam of beams) {
    beam.visible = night > 0.02;
    beam.material.opacity = opacity * night;
  }
}
