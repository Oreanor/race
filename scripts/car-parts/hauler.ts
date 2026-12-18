import * as THREE from 'three';
import { mergeVertices, toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { howlerStacks } from '../../src/rendering/vehicleLayer/carFinishes.ts';
import { tinted, type Parts } from './parts.ts';

// The Howler behind its cab: frame, engine, exhausts, wings and bed. The scan had them as lumps
// under a plank. Places are in thousandths of the truck's length, from the nose, the floor
// under the wheels and the middle.

type Point = [x: number, y: number];
type Level = 'near' | 'mid' | 'far';
const STEEL = '#23262c', BLACK = '#0b0c10', CHROME = '#c7ced5', RED = '#ff1525', AMBER = '#ff8a12';
const AXLE = { x: 770, y: 61 };
const SIDES = [-1, 1];

/** Round where it bends gently, crisp at its edges. */
const smooth = (part: THREE.BufferGeometry) => {
  part.deleteAttribute('uv');
  return mergeVertices(toCreasedNormals(part, 0.4), 1e-3);
};
/** An outline seen from the side, `z0` to `z1` thick, its edges rounded off by `bevel` inside those bounds. */
function slab(outline: Point[], z0: number, z1: number, bevel = 0, steps = 1) {
  return smooth(new THREE.ExtrudeGeometry(new THREE.Shape(outline.map(p => new THREE.Vector2(...p))), {
    depth: z1 - z0 - 2 * bevel, bevelEnabled: bevel > 0, bevelSize: bevel, bevelThickness: bevel, bevelOffset: -bevel, bevelSegments: steps,
  })).translate(0, 0, z0 + bevel);
}
/** The same on the truck's left (+1) or right (-1), `z0` to `z1` out from the middle. */
const flankSlab = (side: number, outline: Point[], z0: number, z1: number, bevel = 0, steps = 1) =>
  side > 0 ? slab(outline, z0, z1, bevel, steps) : slab(outline, -z1, -z0, bevel, steps);
const block = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) =>
  new THREE.BoxGeometry(x1 - x0, y1 - y0, Math.abs(z1 - z0)).translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
const arc = (radius: number, from: number, to: number, steps: number): Point[] => Array.from({ length: steps + 1 }, (_, i) => {
  const angle = (from + (to - from) * i / steps) * Math.PI / 180;
  return [AXLE.x + radius * Math.cos(angle), AXLE.y + radius * Math.sin(angle)];
});
const tube = (path: [number, number, number][], radius: number, along: number, around: number) =>
  new THREE.TubeGeometry(new THREE.CatmullRomCurve3(path.map(p => new THREE.Vector3(...p))), along, radius, around);
/** Turned about the truck's length: [radius, x] from the front back. */
const turned = (profile: Point[], y: number, z: number, around: number) =>
  new THREE.LatheGeometry(profile.map(([r, x]) => new THREE.Vector2(r, x)), around).rotateZ(-Math.PI / 2).translate(0, y, z);

/** What is painted with the cab: the sills, the rear wings, the sloped tail between them and the bed. */
export function haulerBody(level: Level) {
  const far = level === 'far', parts: THREE.BufferGeometry[] = [];
  const bend = far ? 5 : 12, round = far ? 0 : 2;
  parts.push(block(404, 696, 36, 40, -64, 64));
  // the bed: a plate that slopes off at the tail, side rails with stake pockets, a raised track for each row of wheels
  parts.push(slab([[462, 150], [1000, 147], [1000, 152], [952, 170], [462, 170]], -161, 161));
  for (const side of SIDES) {
    // the bed lies on a bearer along each side, over the engine and inside the wings; each bearer stands
    // on the frame behind the engine and on the sloped tail
    parts.push(block(462, 990, 136, 150, side * 60, side * 76));
    parts.push(block(606, 620, 44, 137, side * 60, side * 76));
    parts.push(block(786, 800, 112, 137, side * 60, side * 76));
    parts.push(flankSlab(side, [[404, 36], [698, 36], [698, 48], [404, 48]], 62, 150, round, 1));
    parts.push(flankSlab(side, [
      [686, 37], ...arc(77, 188, 48, bend), [862, 108], [904, 97], [904, 50], [896, 43],
      ...arc(66, -16, 196, bend),
    ], 97, 152, far ? 0 : 4, far ? 1 : 2));
    parts.push(flankSlab(side, [[462, 146], [1000, 146], [1000, 157], [962, 183], [470, 183], [462, 176]], 160, 170, far ? 0 : 1.5));
    parts.push(block(500, 930, 169, 175, side * 62, side * 132));
    if (far) { parts.push(block(462, 1000, 150, 156, side * 168, side * 172.25)); continue; }
    for (let x = 500; x <= 950; x += 75) parts.push(block(x, x + 13, 150, 170, side * 168, side * 172.25));
    // ribs down the sloped tail
    for (const z of [20, 56]) parts.push(flankSlab(side, [[780, 130], [900, 98], [907, 90], [907, 58], [890, 58], [890, 84], [780, 116]], z, z + 16));
  }
  parts.push(slab([[780, 124], [902, 90], [902, 46], [896, 46], [896, 84], [780, 116]], -98, 98));
  return parts;
}

/**
 * The machinery under the bed and what is chromed. The gases' way can be followed: out of the
 * engine's eight ports, down four bent pipes a side into a collector, forward and up the stack.
 */
export function haulerMachinery(level: Level): Parts {
  const near = level === 'near', far = level === 'far';
  const around = near ? 8 : far ? 4 : 6, matte: THREE.BufferGeometry[] = [], bright: THREE.BufferGeometry[] = [];
  const dull = (part: THREE.BufferGeometry, color = STEEL) => matte.push(tinted(part, color));
  const shiny = (part: THREE.BufferGeometry, color = CHROME) => bright.push(tinted(part, color));

  // the engine, and the dark behind the tanks: what is in there cannot be seen (no shaft, no axle)
  dull(block(462, 606, 46, 108, -46, 46));
  if (!far) {
    dull(block(440, 452, 46, 136, -66, 66), BLACK);
    dull(block(606, 800, 40, 116, -40, 40), BLACK);
    // the blower on top, ribbed across
    shiny(block(486, 578, 108, 128, -24, 24));
    for (let x = 490; x < 578; x += near ? 12 : 28) shiny(block(x, x + 6, 110, 134, -27, 27));
  }

  for (const side of SIDES) {
    if (!far) {
      // the cylinder head and its ribbed cover, leaning out
      const lean = (part: THREE.BufferGeometry) => part.rotateX(side * 0.6).translate(0, 106, side * 52);
      dull(lean(block(466, 602, -12, 8, -15, 15)));
      shiny(lean(slab([[470, 8], [598, 8], [594, 20], [474, 20]], -12, 12, near ? 3 : 0, 2)));
      if (near) for (const z of [-6, 0, 6]) shiny(lean(block(480, 588, 19, 22, z - 1.2, z + 1.2)));
    }
    // four pipes a side, each swept forward into the collector
    const ports = [488, 520, 552, 584];
    for (const x of ports) shiny(tube([[x, 100, side * 58], [x - 1, 106, side * 84], [x - 7, 98, side * 108], [x - 17, 78, side * 120], [x - 34, 62, side * 119]], 7.6, near ? 8 : far ? 4 : 7, around));
    shiny(tube([[566, 60, side * 118], [520, 59, side * 118], [470, 59, side * 117], [444, 64, side * 111], [howlerStacks.x, 84, side * howlerStacks.z], [howlerStacks.x, 112, side * howlerStacks.z]], 11, near ? 11 : far ? 5 : 9, around));
    // the collector's closed back end
    if (near) shiny(new THREE.CircleGeometry(11, around).rotateY(Math.PI / 2).translate(566, 60, side * 118));
    // the stack: a fat silencer with two clamps, then the pipe, hollow at its mouth
    const { top } = howlerStacks;
    shiny(new THREE.LatheGeometry((near ? [
      [11, 102], [20, 110], [20, 128], [21.8, 129], [21.8, 134], [20, 135], [20, 222], [12.5, 238], [12.5, top], [10, top], [10, top - 30],
    ] : [[11, 100], [20, 110], [20, 222], [12.5, 238], [12.5, top], [10, top], [10, top - 20]]).map(([r, y]) => new THREE.Vector2(r, y)), near ? 12 : far ? 6 : 8)
      .translate(howlerStacks.x, 0, side * howlerStacks.z));
    dull(new THREE.CircleGeometry(10, around).rotateX(-Math.PI / 2).translate(howlerStacks.x, top - (near ? 28 : 12), side * howlerStacks.z), '#030304');

    // the ribbed tank between the pipes and the wing
    const ribs = near ? 7 : 3, low = 52, high = 122, step = (high - low) / ribs;
    const profile: THREE.Vector2[] = [new THREE.Vector2(88, low)];
    for (let i = 0; i < ribs; i++) for (const [out, up] of far ? [[139, 0.5]] : [[134, 0], [140, 0.28], [140, 0.72]]) profile.push(new THREE.Vector2(out, low + (i + up) * step));
    profile.push(new THREE.Vector2(88, high));
    // drawn from behind (out, up) and drawn out along the truck
    const tank = smooth(new THREE.ExtrudeGeometry(new THREE.Shape(profile.map(p => new THREE.Vector2(side * p.x, p.y))), { depth: 64, bevelEnabled: false }));
    shiny(tank.rotateY(-Math.PI / 2).translate(678, 0, 0));
    if (!far) {
      for (const x of [624, 662]) dull(block(x, x + 6, low - 2, high + 2, side * 88, side * 142), BLACK);
      shiny(new THREE.CylinderGeometry(8, 9, 7, around).rotateX(side * Math.PI / 2).translate(646, 107, side * 143));
    }

    // three round lamps in a chrome plate on each wing
    shiny(block(902, 908, 70, 92, side * 99, side * 150));
    for (const z of [108.5, 124.5, 140.5]) {
      if (near) shiny(turned([[7.6, 906], [7.6, 911]], 81, side * z, around));
      shiny(far ? block(908, 911, 75, 87, side * (z - 6), side * (z + 6))
        : turned([[6.6, 911], [4, 913.5], [0, 914.5]], 81, side * z, around), RED);
    }
    if (!far) for (const x of [486, 731, 940]) shiny(block(x, x + 9, 174, 178, side * 169, side * 171.5), AMBER);
  }
  if (!far) {
    // tow bar with its ring, and the winch at the head of the bed
    dull(block(900, 914, 44, 56, -92, 92), BLACK);
    shiny(new THREE.TorusGeometry(8, 2.4, 4, near ? 10 : 8).rotateX(Math.PI / 2).translate(921, 50, 0));
    for (const side of SIDES) dull(slab([[472, 170], [506, 170], [500, 196], [478, 196]], side * 30 - 3, side * 30 + 3), BLACK);
    dull(new THREE.CylinderGeometry(6, 6, 54, around).rotateX(Math.PI / 2).translate(489, 184, 0));
    // the cable wound on its drum
    const turns = Array.from({ length: near ? 11 : 2 }, (_, i) => new THREE.Vector2(near && i % 2 ? 10.6 : 9, -20 + i * (near ? 4 : 40)));
    shiny(new THREE.LatheGeometry(turns, around).rotateX(Math.PI / 2).translate(489, 184, 0), '#8b939b');
  }
  return { matte, bright };
}

/** The machinery in the car's own space, for its file. */
export function haulerParts(box: THREE.Box3, middle: boolean): Parts {
  const parts = haulerMachinery(middle ? 'mid' : 'near'), unit = (box.max.x - box.min.x) / 1000;
  for (const part of [...parts.matte, ...parts.bright]) part.scale(unit, unit, unit).translate(box.min.x, box.min.y, (box.min.z + box.max.z) / 2);
  return parts;
}
