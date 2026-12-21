// The F40's one black panel right across its tail, the four round lamps on it, and its three pipes in a
// black oval low in the middle, in
// thousandths of its length from the nose, the ground and the centreline (as the Diaboro's).
import * as THREE from 'three';
import { tinted, type Parts } from './parts.ts';

// The lip and the inset share the same transverse profile.
export function tailFace(z: number, curved: boolean) {
  return curved ? 998 - 0.00137*Math.max(0,Math.abs(z)-75)**2 : 996.5;
}

export function tailPanel(dark: THREE.BufferGeometry[], turn: (x: number, y: number, z: number,
  yaw: number, profile: number[][], color?: string) => void, curved = false, inset = false) {
  const y = curved ? 168 : 157;
  const depth = (z: number) => inset ? tailFace(z,curved)-14 :
    curved ? 999.5 - 0.00142 * Math.max(0, Math.abs(z) - 78) ** 2 : 999;
  const panel = inset ? new THREE.PlaneGeometry(curved ? 394 : 372, curved ? 68 : 60,curved ? 32 : 1)
    .rotateY(Math.PI/2) : new THREE.BoxGeometry(curved ? 12 : 2, 54, curved ? 390 : 356, 1, 1, curved ? 24 : 1);
  const p = panel.attributes.position;
  for (let i = 0; i < p.count; i++) p.setX(i, p.getX(i) + depth(p.getZ(i)) - (inset ? 0 : curved ? 5 : 0.4));
  panel.computeVertexNormals();
  dark.push(panel.translate(0, y - (inset && curved ? 2 : 1), 0));
  for (const side of [-1, 1]) for (const outer of [false, true]) {
    const z = side * ((outer ? 158 : 122) + (curved ? 13 : 0));
    const yaw = -side * (curved ? Math.atan(0.00284 * (Math.abs(z) - 78)) : inset ? 0 : outer ? 0.12 : 0.04);
    const [rim, lens] = outer ? ['#9a5a1c', '#ff9a1f'] : ['#9b2430', '#ff1525'];
    turn(depth(z), y, z, yaw, [[17, -10], [17, 2], [15.5, 4], [0, 4]]);
    turn(depth(z), y, z, yaw, [[15.5, 2], [15.5, 5], [12.5, 5.5], [12, 4]], rim);
    turn(depth(z), y, z, yaw, [[12, 4], [11, 6.5], [8, 7], [0, 7.5]], lens);
  }
}

export function f40Parts(box: THREE.Box3, middle: boolean, inset = false): Parts {
  const dark: THREE.BufferGeometry[] = [], bright: THREE.BufferGeometry[] = [];
  const sides = middle ? 10 : 24;
  /** a section turned round the car's length, facing back; radii may come back in for a bore */
  function turn(x: number, y: number, z: number, yaw: number, profile: number[][], color?: string) {
    const part = new THREE.LatheGeometry(profile.map(([r, d]) => new THREE.Vector2(r, d)), sides)
      .rotateZ(-Math.PI / 2).rotateY(yaw).translate(x, y, z);
    if (color) bright.push(tinted(part, color)); else dark.push(part);
  }
  tailPanel(dark, turn, false, inset);
  // the pipes: a black oval low in the bumper, a big pipe at each end of it and a small one between
  const oval = new THREE.Shape();
  oval.absarc(24, 0, 14, -Math.PI / 2, Math.PI / 2, false);
  oval.absarc(-24, 0, 14, Math.PI / 2, 1.5 * Math.PI, false);
  dark.push(new THREE.ExtrudeGeometry(oval, { depth: 1.5, bevelEnabled: false, curveSegments: sides })
    .rotateY(Math.PI / 2).translate(inset ? 957 : 999.5, 75, 0));
  for (const [z, r] of [[-24, 10.5], [0, 7], [24, 10.5]]) {
    turn(1006, 75, z, 0, [[r, inset ? -51 : -24], [r + 0.5, -1.5], [r, 0], [r - 1.7, 0], [r - 2.1, -1.5]], '#c7ced5');
    const bore = inset ? -43 : -16;
    turn(1006, 75, z, 0, [[r - 2, -1], [r - 2, bore], [0, bore]]);
  }
  for (const part of dark) tinted(part, '#0b0c10');
  const unit = (box.max.x - box.min.x) / 1000;
  for (const part of [...dark, ...bright]) part.scale(unit, unit, unit).translate(box.min.x, box.min.y, (box.min.z + box.max.z) / 2);
  return { matte: dark, bright };
}
