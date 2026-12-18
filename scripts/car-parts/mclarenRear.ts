import * as THREE from 'three';
import { mclarenTail } from '../../src/rendering/vehicleLayer/mclarenTail.ts';
import { tinted, type Parts } from './parts.ts';

// The McLaren F1 GTR's tail, built anew: the scan had a big crumpled lamp in each corner and a deep box
// for a plate. The road-going GTR's instead (docs/refs/mclaren-f1-gtr-rear*.png): a flat face, two round
// lamps at each end of a dark band, a grille between them (painted, raceLiveries.ts), slats under the
// band, and low in the middle a dark box with four pipes in a row (the box and pipes are fittings).
// Places as in mclarenTail: thousandths of the length, from the nose, the wheels' bottom, the middle.

type Point = [number, number, number];
interface TailBody {
  wheels(): { y: number; r: number }[];
  refill(inside: (x: number, y: number, z: number) => boolean, axis: number, facing: number, middles?: (x: number, y: number, z: number) => boolean): void;
  dropMiddles(inside: (x: number, y: number, z: number) => boolean): void;
  subdivide(inside: (x: number, y: number, z: number) => boolean, longest: number, rounds?: number): number;
  reshape(to: (x: number, y: number, z: number) => Point | null): number;
  add(points: Point[], normals: Point[], triangles: number[], fixed?: boolean): void;
  facing(points: Point[], normals: Point[], triangles: number[]): number[];
  bar(a: Point, b: Point, out: Point, width: number, depth: number, steps?: number): void;
}

/** A round lamp standing `proud` out of the face at (y, z), its back buried a little. Kept by simplify. */
function lamp(body: TailBody, face: number, y: number, z: number, r: number, proud: number, sides: number) {
  const points: Point[] = [], normals: Point[] = [], triangles: number[] = [];
  const ring = (x: number) => Array.from({ length: sides }, (_, k) => [x, y + r * Math.sin(2 * Math.PI * k / sides), z + r * Math.cos(2 * Math.PI * k / sides)] as Point);
  // the rim, facing out round the lamp
  for (const [back, front] of [[ring(face - 1.5), ring(face + proud)]]) {
    back.forEach((p, k) => {
      const out: Point = [0, (p[1] - y) / r, (p[2] - z) / r];
      points.push(p, front[k]); normals.push(out, out);
      const a = 2 * k, b = 2 * ((k + 1) % sides);
      triangles.push(a, b, b + 1, a, b + 1, a + 1);
    });
  }
  // the glass, a little domed
  const base = points.length;
  points.push([face + proud + 0.8, y, z]); normals.push([1, 0, 0]);
  for (const p of ring(face + proud)) { points.push(p); normals.push([1, 0, 0]); }
  for (let k = 0; k < sides; k++) triangles.push(base, base + 1 + k, base + 1 + (k + 1) % sides);
  body.add(points, normals, body.facing(points, normals, triangles), true);
}

export function mclarenRearBody(body: TailBody, far: boolean) {
  // the tail's heights are from the wheels' bottom; the body's from its own lowest point, above them
  const floor = Math.min(...body.wheels().map(w => w.y - w.r)), up = (y: number) => y + floor;
  const { face, top, bottom, edge, lamps, slats } = mclarenTail;
  // the crumpled lamps and the plate's box: the face laid flat along its rim
  body.refill((x, y, z) => x > face - 22 && Math.abs(z) < edge && y > up(bottom) && y < up(top) - 9, 0, 1,
    (x, y, z) => x > face - 22 && Math.abs(z) < edge - 2 && y > up(bottom) + 1 && y < up(top) - 10);
  // (the fill's corners keep the rim's crumple: it is cut fine and laid on one even face, flat across
  // the middle and curling forward at the corners)
  const inFace = (x: number, y: number, z: number) => x > face - 8 && Math.abs(z) < edge - 0.5 && y > up(bottom) + 0.5 && y < up(top) - 9.5;
  if (!far) body.subdivide(inFace, 10);
  body.reshape((x, y, z) => inFace(x, y, z) ? [face - 0.02 * Math.max(0, Math.abs(z) - 150) ** 2, y, z] : null);
  // the box the pipes sit in: open (its walls and back are fittings)
  const { box } = mclarenTail;
  body.dropMiddles((x, y, z) => x > box.back - 12 && Math.abs(z) < box.half && y > up(box.bottom) && y < up(box.top));
  const sides = far ? 8 : 24;
  for (const side of [-1, 1]) for (const offset of lamps.offsets) lamp(body, face, up(lamps.y), side * offset, lamps.r, 2.2, sides);
  if (far) return;
  // the slats under the band, standing out of the face
  for (const side of [-1, 1]) for (const [from, to] of slats.groups) for (const y of slats.heights)
    body.bar([face - 0.5, up(y), side * from], [face - 0.5, up(y), side * to], [1, 0, 0], 3.2, 1.8, 3);
}

/** The box low in the tail and its four pipes, each a polished tube with a rolled lip and a dark bore. */
export function mclarenParts(box: THREE.Box3, middle: boolean): Parts {
  const dark: THREE.BufferGeometry[] = [], bright: THREE.BufferGeometry[] = [];
  const sides = middle ? 8 : 16;
  const { pipes: { end, height, offsets, radius }, box: { half, bottom, top, back }, face } = mclarenTail;
  // the box: its back and four walls out to the face, seen from behind
  const wall = (corners: Point[]) => {
    const geometry = new THREE.BufferGeometry().setFromPoints(corners.map(p => new THREE.Vector3(...p)));
    geometry.setIndex([0, 1, 2, 0, 2, 3]);
    geometry.computeVertexNormals();
    dark.push(tinted(geometry, '#0b0c10'));
  };
  const lip = face + 1;
  wall([[back, bottom, -half], [back, bottom, half], [back, top, half], [back, top, -half]]);
  wall([[back, top, -half], [back, top, half], [lip, top, half], [lip, top, -half]]);
  wall([[back, bottom, -half], [lip, bottom, -half], [lip, bottom, half], [back, bottom, half]]);
  for (const z of [-half, half]) wall([[back, bottom, z], [back, top, z], [lip, top, z], [lip, bottom, z]]);
  const turn = (z: number, profile: number[][], into: THREE.BufferGeometry[], color: string) => {
    into.push(tinted(new THREE.LatheGeometry(profile.map(([r, d]) => new THREE.Vector2(r, d)), sides)
      .rotateZ(-Math.PI / 2).translate(end, height, z), color));
  };
  for (const z of offsets.flatMap((z: number) => [-z, z])) {
    const r = radius, inner = r - 0.9;
    turn(z, [[r, -(end - back) - 2], [r, -1], [r - 0.3, 0], [inner, 0], [inner, -1]], bright, '#c3c9cf');
    turn(z, [[inner, -0.8], [inner, -9], [0, -9]], dark, '#0b0c10');
  }
  const unit = (box.max.x - box.min.x) / 1000;
  for (const part of [...dark, ...bright]) part.scale(unit, unit, unit).translate(box.min.x, box.min.y, (box.min.z + box.max.z) / 2);
  return { matte: dark, bright };
}
