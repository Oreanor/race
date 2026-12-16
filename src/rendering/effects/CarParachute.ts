import * as THREE from 'three';
import type { Car } from '../../config/vehicle.config.ts';
import { DINO_CHASSIS, DINO_ID, DINO_SCALE, MECH_ID, standHeight, trackedOf } from '../../game/mech/MechSpec.ts';
import { LIZARD_ID, SPIDER_ID } from '../../game/Spider.ts';

/** In the vehicle layer's upright frame so the canopy stays overhead during a roll. */
export function createCarParachute() {
  const group = new THREE.Group();
  const panels = 12, across = 6, rings = 10;
  const vertices: number[] = [], colors: number[] = [], indices: number[] = [], cords: number[] = [];
  for (let panel = 0; panel < panels; panel++) {
    const color = new THREE.Color(panel % 2 ? 0xfff4da : 0xff4824);
    for (let i = 0; i <= across; i++) {
      const angle = (panel + i / across) * 2 * Math.PI / panels;
      const puff = Math.sin(i / across * Math.PI);
      for (let j = 0; j <= rings; j++) {
        const arc = j / rings * Math.PI / 2;
        const r = (2.35 + puff * 0.13) * Math.sin(arc);
        const y = 2.45 + 1.24 * Math.cos(arc) + puff * 0.12 * Math.sin(arc);
        const x = r * Math.cos(angle), z = r * Math.sin(angle);
        const n = vertices.length / 3;
        vertices.push(x, y, z);
        const shade = 0.56 + 0.27 * Math.cos(arc) + 0.17 * puff;
        colors.push(color.r * shade, color.g * shade, color.b * shade);
        if (i && j) {
          const prev = n - rings - 1;
          indices.push(prev - 1, prev, n, prev - 1, n, n - 1);
        }
        if (!i && j === rings) cords.push(x, y, z, 0, 0, 0);
      }
    }
  }
  const cloth = new THREE.BufferGeometry();
  cloth.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  cloth.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  cloth.setIndex(indices);
  const fabric = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide });
  const lines = new THREE.BufferGeometry();
  const ends = new THREE.Float32BufferAttribute(cords, 3);
  lines.setAttribute('position', ends);
  const rope = new THREE.LineBasicMaterial({ color: 0x413b39 });
  group.add(new THREE.Mesh(cloth, fabric), new THREE.LineSegments(lines, rope));
  group.visible = false;
  let scale = 1, lift = 1;
  return {
    group,
    fit(car: Car, halfHeight: number) {
      // Canopy area follows mass. Keep the original size for a 1.5 tonne car.
      scale = Math.sqrt(car.mass / 1500);
      const tracks = trackedOf(car.id);
      const [anchor, harness] = tracks ? [tracks.height * 0.65, tracks.width / 2]
        : car.id === DINO_ID ? [standHeight(DINO_CHASSIS) * DINO_SCALE, DINO_SCALE]
        : car.id === MECH_ID ? [4.5, 1]
        : car.id === SPIDER_ID ? [2.1, 3]
        : car.id === LIZARD_ID ? [1.2, 1.6]
        : [halfHeight, 1];
      group.position.y = anchor;
      lift = Math.max(scale, anchor * 0.6);
      // Keep the lower ends inside the body even on heavy, narrow vehicles.
      const inset = Math.min(1, harness / scale);
      for (let i = 0; i < ends.count; i += 2) {
        ends.setXYZ(i + 1, ends.getX(i) * 0.28 * inset, 0, ends.getZ(i) * 0.45 * inset);
      }
      ends.needsUpdate = true;
    },
    update(progress: number, now: number) {
      group.visible = progress > 0;
      if (!group.visible) return;
      const size = THREE.MathUtils.smoothstep(progress, 0, 1);
      group.scale.set(size * scale, Math.sqrt(size) * lift, size * scale);
      group.rotation.z = Math.sin(now * 0.003) * 0.055 * size;
    },
    dispose() {
      cloth.dispose();
      fabric.dispose();
      lines.dispose();
      rope.dispose();
    },
  };
}
