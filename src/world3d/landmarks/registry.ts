// The landmark library (docs/OCR_LANDMARKS_TASKS.md): where each real landmark stands, how it
// is turned, the ground it clears of map buildings and the simple solids cars hit. Plain data
// and arithmetic, no three.js: the tile worker reads it to leave out the OSM parts a model
// replaces. The models themselves: landmarks/models.

import { EIFFEL, eiffelInner, eiffelOuter } from './eiffelProfile.ts';
import { OSTANKINO, coneRadius, shaftRadius } from './ostankinoProfile.ts';

export type LandmarkStatus = 'pending' | 'in_progress' | 'awaiting_asset' | 'review_needed' | 'done';

/** A collider in the model's own frame: a footprint (metres, x and z) raised from `base` to `top` over the ground. */
export type LandmarkSolid = { rings: [number, number][][]; base: number; top: number };

export type Landmark = {
  id: string;
  name: string;
  city: string;
  country: string;
  sourceRefs: string[];
  /** width (x), height, depth (z) of the whole model, metres */
  dimensionsMeters: [number, number, number];
  /** the model's origin on the map: lng, lat (the centre of its footprint, at the ground) */
  anchor: [number, number];
  /** the turn about the vertical, radians counter-clockwise seen from above, of the model's +x from east */
  heading: number;
  /** the model's box in its own frame: min x, y, z, max x, y, z */
  bounds: [number, number, number, number, number, number];
  /** LOD switch distances (m from the camera): LOD0 nearer than [0], LOD1 nearer than [1], else LOD2 */
  lods: [number, number];
  /** OSM building parts whose middle falls in this ring (model frame) are not drawn by the tiles */
  clear: [number, number][];
  collider: LandmarkSolid[];
  status: LandmarkStatus;
  assetRequests: string[];
};

const square = (half: number): [number, number][] => [[-half, -half], [half, -half], [half, half], [-half, half]];
const box = (x0: number, z0: number, x1: number, z1: number): [number, number][] => [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];

/** The tower's solids: each leg in steps (it leans in), the floors as rings a car can stand on, the shaft. */
function eiffelSolids(): LandmarkSolid[] {
  const out: LandmarkSolid[] = [];
  const legs = (y0: number, y1: number) => {
    const ym = (y0 + y1) / 2, o = eiffelOuter(ym), i = Math.max(0, eiffelInner(ym));
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      out.push({ rings: [box(Math.min(sx * i, sx * o), Math.min(sz * i, sz * o), Math.max(sx * i, sx * o), Math.max(sz * i, sz * o))], base: y0, top: y1 });
    }
  };
  // under the first floor the legs stand apart: a car drives between them under the arches
  legs(0, 20); legs(20, 38); legs(38, 48);
  const f1 = EIFFEL.floor1Side / 2, f2 = EIFFEL.floor2Side / 2, f3 = EIFFEL.floor3Side / 2;
  out.push({ rings: [square(f1), square(14).reverse()], base: 48, top: EIFFEL.floor1 + 1.2 });
  // the glass pavilions along the first floor's sides
  for (const s of [-1, 1]) {
    out.push({ rings: [box(-16, s * f1 - (s > 0 ? 11.5 : -4.5), 16, s * f1 - (s > 0 ? 4.5 : -11.5))], base: EIFFEL.floor1, top: EIFFEL.floor1 + 5.5 });
    out.push({ rings: [box(s * f1 - (s > 0 ? 11.5 : -4.5), -16, s * f1 - (s > 0 ? 4.5 : -11.5), 16)], base: EIFFEL.floor1, top: EIFFEL.floor1 + 5.5 });
  }
  legs(EIFFEL.floor1 + 1.2, 86); legs(86, 108);
  out.push({ rings: [square(f2)], base: 108, top: EIFFEL.floor2 + 1.2 });
  out.push({ rings: [square(13)], base: EIFFEL.floor2, top: EIFFEL.floor2 + 6.1 });
  legs(EIFFEL.floor2 + 6.1, 150);
  for (const [y0, y1] of [[150, 185], [185, 230], [230, EIFFEL.shaftTop]]) {
    out.push({ rings: [square(eiffelOuter((y0 + y1) / 2))], base: y0, top: y1 });
  }
  out.push({ rings: [square(f3)], base: EIFFEL.shaftTop, top: EIFFEL.floor3 + 8.5 });
  out.push({ rings: [square(4.2)], base: EIFFEL.floor3 + 8.5, top: EIFFEL.ironTop });
  out.push({ rings: [square(1.2)], base: EIFFEL.ironTop, top: EIFFEL.top });
  return out;
}

/** A circle as a polygon (n corners) round the middle. */
const circle = (r: number, n = 12): [number, number][] =>
  Array.from({ length: n }, (_, k) => [Math.cos(k / n * Math.PI * 2) * r, Math.sin(k / n * Math.PI * 2) * r] as [number, number]);

/** Ostankino's solids: the legs' feet, the inner shaft, the hollow cone over the arches (a car drives in), the shaft in steps, its rings. */
function ostankinoSolids(): LandmarkSolid[] {
  const O = OSTANKINO;
  const out: LandmarkSolid[] = [];
  for (let k = 0; k < O.legs; k++) {
    const a = k / O.legs * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
    // a leg's foot: from 29 to 35.5 m out, 5 m wide
    const at = (r: number, t: number): [number, number] => [c * r - s * t, s * r + c * t];
    out.push({ rings: [[at(28.5, -2.6), at(35.5, -2.6), at(35.5, 2.6), at(28.5, 2.6)]], base: 0, top: 14 });
  }
  out.push({ rings: [circle(3.75, 8)], base: 0, top: O.coneTop });
  for (const [y0, y1] of [[O.archApex, 32], [32, 48], [48, O.coneTop]]) {
    const r = coneRadius(y0);
    out.push({ rings: [circle(r, 16), circle(r - 2.5, 16).reverse()], base: y0, top: y1 });
  }
  for (const [y0, y1] of [[O.coneTop, 150], [150, 250], [250, O.concreteTop]]) out.push({ rings: [circle(shaftRadius(y0))], base: y0, top: y1 });
  out.push({ rings: [circle(shaftRadius(147) + 3.2)], base: 146.5, top: 150.4 });
  out.push({ rings: [circle(9.6)], base: 243, top: 253 });
  out.push({ rings: [circle(9.0)], base: 268.4, top: 273 });
  out.push({ rings: [circle(11.5, 16)], base: 323, top: 364 });
  out.push({ rings: [circle(6)], base: 384, top: 388 });
  out.push({ rings: [circle(2, 8)], base: 388, top: O.top });
  return out;
}

export const LANDMARKS: readonly Landmark[] = [
  {
    id: 'eiffel_tower',
    name: 'Эйфелева башня',
    city: 'Paris',
    country: 'France',
    sourceRefs: [
      'SETE dimension drawing (heights 57.64 / 115.73 / 276.13 / 300 / 330 m, base 124.90 m, inner gap 74.24 m, floor sides 70.69 / 40.96 / 18.65 m) — supplied by the user',
      'front photo from the Champ de Mars and a wire model — supplied by the user',
      'OpenStreetMap building:part outlines of the tower (OpenFreeMap tiles): anchor and turn from the first floor outline',
    ],
    dimensionsMeters: [124.9, 330, 124.9],
    // the first floor's outline in OSM, its middle (the parts of the second floor agree within 0.5 m)
    anchor: [2.294497, 48.85826],
    // its edges run 45.9° and 135.9° from east
    heading: 45.9 * Math.PI / 180,
    bounds: [-64.55, -0.5, -64.55, 64.55, EIFFEL.top, 64.55],
    lods: [800, 2600],
    clear: square(66),
    collider: eiffelSolids(),
    status: 'review_needed',
    assetRequests: [],
  },
  {
    id: 'ostankino_tower',
    name: 'Останкинская башня',
    city: 'Moscow',
    country: 'Russia',
    sourceRefs: [
      'RIA Novosti infographic «Останкинская телебашня», 2012 (heights, diameters, ten legs, 60.6 m between them) — supplied by the user',
      'photo from the Ostankino pond — supplied by the user',
      'OpenStreetMap building:part rings of the tower (OpenFreeMap tiles): anchor, ring heights agree',
    ],
    dimensionsMeters: [71, 540, 71],
    // the tower's POI and the middle of its OSM parts (within a metre)
    anchor: [37.611657, 55.819729],
    // NOT verified: the legs' bearing is in no source at hand (a tenfold shape: at most 18° off)
    heading: 0,
    bounds: [-35.5, -0.3, -35.5, 35.5, OSTANKINO.top, 35.5],
    lods: [900, 3000],
    clear: circle(38, 16),
    collider: ostankinoSolids(),
    status: 'review_needed',
    assetRequests: [],
  },
];

const METERS_PER_DEGREE_LAT = 111_194.9;

/** A point on the map in a landmark's own frame (metres, x and z). */
export function toLandmarkFrame(l: Landmark, lng: number, lat: number): [number, number] {
  const east = (lng - l.anchor[0]) * METERS_PER_DEGREE_LAT * Math.cos(l.anchor[1] * Math.PI / 180);
  const north = (lat - l.anchor[1]) * METERS_PER_DEGREE_LAT;
  // scene z is south: the frame's +x is at `heading` from east, +z at heading − 90° (to its right)
  const c = Math.cos(l.heading), s = Math.sin(l.heading);
  return [east * c + north * s, east * s - north * c];
}

/** A point of a landmark's frame on the map: lng, lat. */
export function fromLandmarkFrame(l: Landmark, x: number, z: number): [number, number] {
  const c = Math.cos(l.heading), s = Math.sin(l.heading);
  const east = x * c + z * s, north = x * s - z * c;
  return [
    l.anchor[0] + east / (METERS_PER_DEGREE_LAT * Math.cos(l.anchor[1] * Math.PI / 180)),
    l.anchor[1] + north / METERS_PER_DEGREE_LAT,
  ];
}

function inside(x: number, z: number, ring: [number, number][]) {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j];
    if ((a[1] > z) !== (b[1] > z) && x < (b[0] - a[0]) * (z - a[1]) / (b[1] - a[1]) + a[0]) hit = !hit;
  }
  return hit;
}

/** Whether a map building whose middle is here gives way to a landmark's model. */
export function clearedByLandmark(lng: number, lat: number) {
  for (const l of LANDMARKS) {
    // a quick box first: a few hundred metres round the anchor
    if (Math.abs(lat - l.anchor[1]) > 0.01 || Math.abs(lng - l.anchor[0]) > 0.015) continue;
    const [x, z] = toLandmarkFrame(l, lng, lat);
    if (inside(x, z, l.clear)) return true;
  }
  return false;
}

/** The landmarks within `radius` metres of a point. */
export function landmarksNear(lng: number, lat: number, radius: number) {
  return LANDMARKS.filter((l) => {
    const east = (lng - l.anchor[0]) * METERS_PER_DEGREE_LAT * Math.cos(l.anchor[1] * Math.PI / 180);
    const north = (lat - l.anchor[1]) * METERS_PER_DEGREE_LAT;
    return Math.hypot(east, north) < radius;
  });
}
