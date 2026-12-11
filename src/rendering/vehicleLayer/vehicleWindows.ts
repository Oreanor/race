import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { cityHaze } from '../cityHaze.ts';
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

export function addVehicleWindows(model: THREE.Group, path: string) {
  const name = path.slice(path.lastIndexOf('/') + 1, -4);
  const profile = vehicleWindowProfiles[name];
  if (!profile && name !== 'vaz2108') return;

  let windows = geometryByModel.get(name);
  if (!windows) {
    const panes = profile ? [
      ...(profile.front ?? []).map(window => measuredPane(profile, window, 'front')),
      ...(profile.rear ?? []).map(window => measuredPane(profile, window, 'rear')),
      ...(profile.rearFromAbove ? [measuredPane(profile, profile.rearFromAbove, 'top')] : []),
      ...profile.sides.flatMap(({ rows, left, right }) => [
        measuredPane(profile, { rows, depth: left }, 'left'),
        measuredPane(profile, { rows, depth: right }, 'right'),
      ]),
    ] : timeMachineWindows();
    windows = mergeGeometries(panes, false) ?? panes[0];
    geometryByModel.set(name, windows);
  }

  const glass = cityHaze(new THREE.MeshPhongMaterial({
    color: '#414c56', specular: 0x000000, shininess: 1, side: THREE.DoubleSide,
  }));
  const glazing = new THREE.Group();
  glazing.name = 'Rebuilt glazing';
  glazing.add(new THREE.Mesh(windows, glass));
  model.add(glazing);
}
