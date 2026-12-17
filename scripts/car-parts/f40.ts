// The F40's one black panel right across its tail, the four round lamps on it, and its three pipes in a
// black oval low in the middle, in
// thousandths of its length from the nose, the ground and the centreline (as the Diaboro's).
import * as THREE from 'three';
import { tinted, type Parts } from './parts.ts';

export function f40Parts(box: THREE.Box3, middle: boolean): Parts {
  const dark: THREE.BufferGeometry[] = [], bright: THREE.BufferGeometry[] = [];
  const sides = middle ? 10 : 24;
  /** a section turned round the car's length, facing back; radii may come back in for a bore */
  function turn(x: number, y: number, z: number, yaw: number, profile: number[][], color?: string) {
    const part = new THREE.LatheGeometry(profile.map(([r, d]) => new THREE.Vector2(r, d)), sides)
      .rotateZ(-Math.PI / 2).rotateY(yaw).translate(x, y, z);
    if (color) bright.push(tinted(part, color)); else dark.push(part);
  }
  // one black panel right across the tail, in front of the scan's lamp plates and the recess between
  // them, the body's colour left only round its ends; the lamps sit on it, red inside, amber outside
  dark.push(new THREE.BoxGeometry(2, 54, 356).translate(998.6, 156, 0));
  for (const side of [-1, 1]) for (const outer of [false, true]) {
    const z = side * (outer ? 158 : 122), yaw = -side * (outer ? 0.12 : 0.04);
    const [rim, lens] = outer ? ['#9a5a1c', '#ff9a1f'] : ['#9b2430', '#ff1525'];
    turn(999, 157, z, yaw, [[17, -10], [17, 2], [15.5, 4], [0, 4]]);
    turn(999, 157, z, yaw, [[15.5, 2], [15.5, 5], [12.5, 5.5], [12, 4]], rim);
    turn(999, 157, z, yaw, [[12, 4], [11, 6.5], [8, 7], [0, 7.5]], lens);
  }
  // the pipes: a black oval low in the bumper, a big pipe at each end of it and a small one between
  const oval = new THREE.Shape();
  oval.absarc(24, 0, 14, -Math.PI / 2, Math.PI / 2, false);
  oval.absarc(-24, 0, 14, Math.PI / 2, 1.5 * Math.PI, false);
  dark.push(new THREE.ExtrudeGeometry(oval, { depth: 1.5, bevelEnabled: false, curveSegments: sides })
    .rotateY(Math.PI / 2).translate(999.5, 75, 0));
  for (const [z, r] of [[-24, 10.5], [0, 7], [24, 10.5]]) {
    turn(1006, 75, z, 0, [[r, -24], [r + 0.5, -1.5], [r, 0], [r - 1.7, 0], [r - 2.1, -1.5]], '#c7ced5');
    turn(1006, 75, z, 0, [[r - 2, -1], [r - 2, -16], [0, -16]]);
  }
  for (const part of dark) tinted(part, '#0b0c10');
  const unit = (box.max.x - box.min.x) / 1000;
  for (const part of [...dark, ...bright]) part.scale(unit, unit, unit).translate(box.min.x, box.min.y, (box.min.z + box.max.z) / 2);
  return { matte: dark, bright };
}
