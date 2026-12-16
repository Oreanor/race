import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { cityHaze } from '../cityHaze.ts';
import { metalSheen } from '../metalSheen.ts';
import { carFinish, glassCoat, glassTint } from './carGlass.ts';
import { vehicleWindowProfiles, type EndWindow, type WindowFrame, type WindowRow } from './vehicleWindowProfiles.ts';

type SurfacePoint = (u: number, v: number) => [number, number, number];

const windshield: readonly WindowRow[] = [
  [227, 183, 571], [232, 173, 584], [243, 159, 596], [260, 145, 612],
  [279, 131, 626], [303, 115, 643], [327, 104, 653], [338, 106, 652],
];
const driverWindow: readonly WindowRow[] = [
  [166, 481, 595], [170, 470, 596], [186, 445, 595], [202, 419, 593],
  [218, 397, 591], [239, 395, 589], [244, 395, 589],
];
const passengerWindow: readonly WindowRow[] = [
  [169, 479, 591], [173, 469, 592], [187, 446, 592], [202, 420, 591],
  [218, 398, 590], [240, 396, 588], [243, 396, 588],
];

// Both detail levels use the same quantized model coordinates and node transform.
const timeMachineFrame: WindowFrame = {
  unit: 0.0000584459522,
  origin: [-0.478760004, -0.162354007, -0.219482005],
};

function pane(frame: WindowFrame, rows: readonly WindowRow[], measure: SurfacePoint, segments: number) {
  const vertices: number[] = [];
  const triangles: number[] = [];
  const stride = segments + 1;
  for (const [j, [v, left, right]] of rows.entries()) {
    for (let i = 0; i <= segments; i++) {
      const source = measure(left + (right - left) * i / segments, v);
      vertices.push(...source.map((coordinate, axis) => coordinate * frame.unit + frame.origin[axis]));
      if (j === 0 || i === 0) continue;
      const corner = j * stride + i;
      triangles.push(corner - stride - 1, corner - 1, corner - stride,
        corner - stride, corner - 1, corner);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geometry.setIndex(triangles);
  geometry.computeVertexNormals();
  return geometry;
}

// The windscreen has shallow curvature across the car. The door panes slope in near the roof.
const timeMachineWindows = () => [
  pane(timeMachineFrame, windshield, (u, v) => [
    7725 - 21.60 * (v - 229) + 0.0046 * (u - 380) ** 2 - 68,
    (630 - v) / 0.086,
    (u - 12) / 0.098,
  ], 20),
  pane(timeMachineFrame, driverWindow, (u, v) => [
    (u - 12) / 0.058,
    (428 - v) / 0.058,
    6053 + 9.5 * (v - 178) - 0.7 * (u - 475) + 48,
  ], 1),
  pane(timeMachineFrame, passengerWindow, (u, v) => [
    (u - 12) / 0.058,
    (428 - v) / 0.058,
    1463 - 9.2 * (v - 178) + 0.8 * (u - 475) - 58,
  ], 1),
];

type View = 'front' | 'rear' | 'left' | 'right' | 'top';

function measuredPane(frame: WindowFrame, { rows, depth }: EndWindow, view: View) {
  const left = Math.min(...rows.map(row => row[1]));
  const right = Math.max(...rows.map(row => row[2]));
  const top = rows[0][0];
  const bottom = rows[rows.length - 1][0];
  const isSide = view === 'left' || view === 'right';
  return pane(frame, rows, (u, v) => {
    const s = 2 * (u - left) / (right - left) - 1;
    const t = 2 * (v - top) / (bottom - top) - 1;
    const [a, b, c, d, e, f] = depth;
    const outward = a + b * s + c * t + d * s * s + e * s * t + f * t * t;
    if (isSide) return [
      (u - 12) / 0.058,
      (428 - v) / 0.058,
      view === 'left' ? outward : -outward,
    ];
    if (view === 'top') return [
      (u - 12) / 0.058,
      outward,
      (525 - v) / 0.061,
    ];
    return [
      view === 'rear' ? outward : -outward,
      (630 - v) / 0.086,
      (u - 12) / 0.098,
    ];
  }, isSide ? 12 : 24);
}

/** One merged glazing per model: a mesh (a draw and a material) per pane cost every car 4-8 draws. */
const geometryByModel = new Map<string, THREE.BufferGeometry>();

// Outlines in thousandths of car length, from nose, floor and centreline.
// Each pair of rows follows the slope of the door from the sill to the roof.
type Row = [height: number, start: number, end: number, halfWidth: number];
const openings: Record<string, Row[][]> = {
  // The door and quarter windows have holes in the scan, especially on the LOD.
  // Follow the arched roof with separate panes so the tint cannot spill onto it.
  'chevy-taxi': [
    [[234,382,522,152],[306,382,522,138],[311,384,522,137],[315,390,517,136]],
    [[234,540,658,152],[300,540,658,140],[307,540,654,139],[312,540,628,138],[315,544,585,137]],
    [[234,666,750,152],[250,666,739,149],[270,666,718,145],[290,666,692,141],[301,666,672,139]],
  ],
  'ford-32-tudor': [
    [[312,413,620,148],[389,425,620,143],[408,445,615,139]],
    [[312,641,837,148],[392,641,837,147],[407,646,823,144]],
  ],
  'family-car': [[[206,351,541,162],[307,420,542,143]]],
  'gallardo-police': [[[175,357,618,166],[234,370,610,137],[258,429,595,126]]],
  'car-3': [[[187,271,381,99],[246,266,377,92]]],
  car: [[[176,415,767,142],[239,494,681,110],[253,544,658,104]]],
  'double-decker': [
    [[350,65,963,94],[403,75,951,89],[416,86,938,87]],
    [[157,217,808,102],[231,216,810,102]],
  ],
};

// [bottom, top, left, right, depth at bottom, depth at top]. The bus
// has a half-width driver's cab and an open boarding platform at the rear.
type FlatPane = [number, number, number, number, number, number];
const endOpenings: Record<string, FlatPane[]> = {
  'car-2': [[276,358,-127,127,444,441]],
  // Back the two open seams beside the taxi's curved rear glass.
  'chevy-taxi': [[231,305,-110,110,794,724]],
  'ford-32-tudor': [[326,396,-101,101,916,903]],
  'double-decker': [
    [350,418,-90,90,55,66], [349,410,-82,82,986,975],
    [166,246,-102,-21,50,50], [165,230,-27,86,985,985],
  ],
};

function flatPane(box: THREE.Box3, [lo,hi,l,r,b,t]: FlatPane, side = false) {
  const frame: WindowFrame = {
    unit: (box.max.x - box.min.x) / 1000,
    origin: [box.min.x, box.min.y, (box.min.z + box.max.z) / 2],
  };
  return pane(frame, [[lo,l,r],[hi,l,r]], (u,v) => {
    const depth = v === lo ? b : t;
    return side ? [u,v,depth] : [depth,v,u];
  }, 1);
}

function sidePanes(rows: Row[], box: THREE.Box3) {
  const unit = (box.max.x - box.min.x) / 1000;
  const frame: WindowFrame = { unit, origin: [box.min.x, box.min.y, (box.min.z + box.max.z) / 2] };
  const outline: WindowRow[] = rows.map(([h,l,r]) => [h,l,r]);
  return [-1, 1].map(side => pane(frame, outline, (x, y) => {
    const [,l,r,z] = rows.find(row => row[0] === y)!;
    const u = 2*(x-l)/(r-l)-1;
    return [x, y, side * (z + 2*(1-u*u))];
  }, 8));
}

export function addVehicleWindows(model: THREE.Group, path: string, box: THREE.Box3) {
  const name = path.slice(path.lastIndexOf('/') + 1, -4);
  const profile = vehicleWindowProfiles[name];
  const sides = openings[name];
  const ends = endOpenings[name];
  if (!profile && !sides && !ends && name !== 'vaz2108') return;

  // The simplified model has different bounds from the body with fitted wheels.
  const key = sides || ends ? path : name;
  let windows = geometryByModel.get(key);
  if (!windows) {
    const panes = profile ? [
      ...(profile.front ?? []).map(window => measuredPane(profile, window, 'front')),
      ...(profile.rear ?? []).map(window => measuredPane(profile, window, 'rear')),
      ...(profile.rearFromAbove ? [measuredPane(profile, profile.rearFromAbove, 'top')] : []),
      ...profile.sides.flatMap(({ rows, left, right }) => [
        measuredPane(profile, { rows, depth: left }, 'left'),
        measuredPane(profile, { rows, depth: right }, 'right'),
      ]),
    ] : name === 'vaz2108' ? timeMachineWindows() : (sides ?? []).flatMap(rows => sidePanes(rows, box));
    for (const end of ends ?? []) panes.push(flatPane(box, end));
    if (name === 'double-decker') {
      panes.push(flatPane(box, [165,245,48,202,-101,-101], true));
      panes.push(flatPane(box, [165,245,48,202,-25,-25], true));
    }
    windows = mergeGeometries(panes, false) ?? panes[0];
    geometryByModel.set(key, windows);
  }

  const glass = metalSheen(cityHaze(new THREE.MeshPhongMaterial({
    ...carFinish, color: glassTint, side: THREE.DoubleSide,
  })), 0, 0, glassCoat);
  const glazing = new THREE.Group();
  glazing.name = 'Rebuilt glazing';
  glazing.add(new THREE.Mesh(windows, glass));
  model.add(glazing);
}
