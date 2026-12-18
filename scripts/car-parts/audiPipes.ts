import * as THREE from 'three';
import { audiPipes } from '../../src/rendering/vehicleLayer/carFinishes.ts';
import { tinted, type Parts } from './parts.ts';

// The Audi quattro's two tail pipes, side by side left of the middle under the bumper, as on the
// road car. In thousandths of its length, from the nose, the wheels' bottom and the middle (+z its left).

/** The pipes, each a polished tube with a rolled lip and a dark bore. `middle`: fewer sides. */
export function audiParts(box: THREE.Box3, middle: boolean): Parts {
  const dark: THREE.BufferGeometry[] = [], bright: THREE.BufferGeometry[] = [];
  const sides = middle ? 8 : 16;
  const { end, height, offsets, radius } = audiPipes;
  // a section turned round the pipe's axis, which runs along x; the profile's depth counts back from the mouth
  const turn = (z: number, profile: number[][], into: THREE.BufferGeometry[], color: string) => {
    into.push(tinted(new THREE.LatheGeometry(profile.map(([r, d]) => new THREE.Vector2(r, d)), sides)
      .rotateZ(-Math.PI / 2).translate(end, height, z), color));
  };
  for (const z of offsets) {
    const r = radius, inner = r - 0.8;
    turn(z, [[r, -45], [r, -1], [r - 0.3, 0], [inner, 0], [inner, -1]], bright, '#c3c9cf');
    turn(z, [[inner, -0.8], [inner, -9], [0, -9]], dark, '#0b0c10');
  }
  const unit = (box.max.x - box.min.x) / 1000;
  for (const part of [...dark, ...bright]) part.scale(unit, unit, unit).translate(box.min.x, box.min.y, (box.min.z + box.max.z) / 2);
  return { matte: dark, bright };
}
