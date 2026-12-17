import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { cityHaze } from '../cityHaze.ts';
import { metalSheen } from '../metalSheen.ts';

// Dimensions in thousandths of car length, from the nose, floor and centreline.
export const diaboroPipes = { end: 1026, height: 60, offsets: [64, 93, 122, 151] };

// Arched sections from the throat, around the rolled lip, then tapering
// back into the roof. The underside of the lip is visible through the mouth.
function scoop(steps: number) {
  const sections = [
    // station, half-width, spring line, crown
    [579, 68, 249, 278], [531, 76, 250, 283], [528, 78, 250, 285],
    [527, 80, 250, 288], [529, 83, 250, 291], [536, 85, 250, 293],
    [551, 85, 249, 294], [573, 83, 247, 293], [597, 78, 245, 287],
    [620, 71, 243, 278], [642, 62, 241, 266], [662, 48, 239, 253],
    [675, 33, 237, 241],
  ];
  const points: number[] = [], indices: number[] = [], colors: number[] = [];
  for (const [row, [x, width, foot, crown]] of sections.entries()) {
    const color = new THREE.Color(row < 2 ? '#07090c' : '#28313c');
    for (let j = 0; j <= steps; j++) {
      const a = Math.PI * j / steps;
      const z = Math.cos(a);
      points.push(x + 10 * z * z, foot + (crown - foot) * Math.sin(a) ** 0.72, width * z);
      colors.push(color.r, color.g, color.b);
      if (row && j) {
        const k = row * (steps + 1) + j, prev = k - steps - 1;
        indices.push(prev - 1, k - 1, k, prev - 1, k, prev);
      }
    }
  }
  const shell = new THREE.BufferGeometry();
  shell.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  shell.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  shell.setIndex(indices);
  shell.computeVertexNormals();
  return shell;
}

// A closed inner wall and an open liner under the arch, clear of the tyre.
function wheelWell(x: number, y: number, radius: number, width: number, side: number, steps: number) {
  const arch = new THREE.Shape();
  arch.moveTo(x + radius, 43);
  arch.lineTo(x + radius, y);
  arch.absarc(x, y, radius, 0, Math.PI, false);
  arch.lineTo(x - radius, 43);
  arch.closePath();
  const wall = new THREE.ShapeGeometry(arch, Math.ceil(steps / 2.4)).translate(0, 0, side * 140);
  const liner = new THREE.CylinderGeometry(radius, radius, width, steps, 1, true, Math.PI / 2 - 0.28, Math.PI + 0.56)
    .rotateX(Math.PI / 2).translate(x, y, side * (140 + width / 2));
  return [wall, liner];
}

/** One draw for the dark recesses and another for the polished parts. `middle`: with fewer sides, for the middle model (45-140 m off). */
export function addDiaboroDetails(model: THREE.Group, box: THREE.Box3, middle = false) {
  const fittings = new THREE.Group();
  fittings.name = 'Diaboro fittings';
  fittings.position.set(box.min.x, box.min.y, (box.min.z + box.max.z) / 2);
  fittings.scale.setScalar((box.max.x - box.min.x) / 1000);
  const dark: THREE.BufferGeometry[] = [];
  const bright = [scoop(middle ? 8 : 32)];
  dark.push(new THREE.BoxGeometry(3, 25, 129).translate(580, 263, 0));

  // Turn a section around the longitudinal axis. Radii can go back inwards
  // at the end of a pipe, leaving a hollow bore behind a bright rolled rim.
  function turn(x: number, y: number, z: number, yaw: number, profile: number[][], color?: string) {
    const part = new THREE.LatheGeometry(profile.map(([r, d]) => new THREE.Vector2(r, d)), middle ? 6 : color ? 24 : 16)
      .rotateZ(-Math.PI / 2).rotateY(yaw).translate(x, y, z);
    if (!color) { dark.push(part); return; }
    const tint = new THREE.Color(color);
    const colors = new THREE.BufferAttribute(new Float32Array(part.attributes.position.count * 3), 3);
    for (let i = 0; i < colors.count; i++) colors.setXYZ(i, tint.r, tint.g, tint.b);
    part.setAttribute('color', colors);
    bright.push(part);
  }

  for (const side of [-1, 1]) {
    dark.push(...wheelWell(795, 70, 95, 82, side, middle ? 10 : 24), ...wheelWell(283, 73, 95, 56, side, middle ? 10 : 24));
    const { end, height, offsets } = diaboroPipes;
    dark.push(new THREE.BoxGeometry(72, 40, 120).translate(945, 67, side * 107.5));
    for (const offset of offsets) {
      const z = side * offset;
      turn(end, height, z, 0, [[13, -92], [13.5, -2], [13, 0], [11, 0], [10.5, -2]], '#c7ced5');
      turn(end, height, z, 0, [[10.6, -1.5], [10.6, -23], [0, -23]]);
    }
    for (const outer of [false, true]) {
      const z = side * (outer ? 181 : 132);
      const x = outer ? 984 : 996;
      const yaw = -side * (outer ? 0.24 : 0.15);
      turn(x, 168, z, yaw, [[23, -15], [23, 3], [21, 5], [0, 5]]);
      turn(x, 168, z, yaw, [[21, 3], [21, 6], [20, 7], [17, 7], [16, 5]], '#9b2430');
      turn(x, 168, z, yaw, [[16, 5], [15, 8], [12, 9], [11, 8], [9, 9], [0, 10]],
        outer ? '#fff1db' : '#ff1525');
    }
  }

  for (const part of [...dark, ...bright]) part.deleteAttribute('uv');
  const lining = mergeGeometries(dark)!;
  const trim = mergeGeometries(bright)!;
  fittings.add(
    new THREE.Mesh(lining, cityHaze(new THREE.MeshPhongMaterial({ color: '#0b0c10', specular: 0x020202, side: THREE.DoubleSide }))),
    new THREE.Mesh(trim, metalSheen(cityHaze(new THREE.MeshPhongMaterial({
      vertexColors: true, shininess: 85, specular: 0x999999, side: THREE.DoubleSide,
    })), 0.44, 0.22, 0.14)),
  );
  model.add(fittings);
}
