import * as THREE from 'three';
import { vehicleWindowProfiles, type EndWindow, type WindowFrame, type WindowRow } from './windowProfiles.ts';

// The cars' panes, written into public/models by scripts/car-rebuild.mjs. The game only shows them.

type SurfacePoint = (u: number, v: number) => [number, number, number];

const windshield: readonly WindowRow[] = [
  [227, 183, 571], [232, 173, 584], [243, 159, 596], [260, 145, 612],
  [279, 131, 626], [303, 115, 643], [327, 104, 653], [338, 106, 652],
];
const doorWindow: readonly WindowRow[] = [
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

/** the middle of the car in the same coordinates, and in the front view's pixels */
const TIME_MACHINE_MIDDLE = 3726, SCREEN_MIDDLE = TIME_MACHINE_MIDDLE * 0.098 + 12;

/** how far the windscreen's top edge bows forward in its middle beyond the bottom's curve, with its ends held */
export const SCREEN_TOP_BOW = 200;
/** the windscreen's half width in the front view at a height (rows' v) */
const screenHalf = (v: number) => {
  const rows = windshield, found = rows.findIndex(row => row[0] >= v), j = found < 0 ? rows.length - 1 : Math.max(1, found);
  const [v0, l0, r0] = rows[j - 1], [v1, l1, r1] = rows[Math.min(j, rows.length - 1)];
  const t = v1 === v0 ? 0 : Math.min(1, Math.max(0, (v - v0) / (v1 - v0)));
  return ((r0 - l0) + ((r1 - l1) - (r0 - l0)) * t) / 2;
};
// The windscreen curves across the car as the Samara's does: the bottom's bow, and towards the
// roof a deeper one, its middle forward while its corners stay on the pillars. The door panes
// slope in near the roof, and are one another's reflections, as the body's two sides are.
const screenAt = (u: number, v: number): [number, number, number] => {
  const top = windshield[0][0], bottom = windshield[windshield.length - 1][0];
  const s = (u - SCREEN_MIDDLE) / screenHalf(v), rise = Math.max(0, (bottom - v) / (bottom - top));
  return [
    7725 - 21.60 * (v - 229) + 0.0046 * (u - SCREEN_MIDDLE) ** 2 - 68 - SCREEN_TOP_BOW * rise * Math.max(0, 1 - s * s),
    (630 - v) / 0.086,
    (u - 12) / 0.098,
  ];
};
const screenRows = () => windshield.map(([v, left, right]): WindowRow => [v, SCREEN_MIDDLE - (right - left) / 2, SCREEN_MIDDLE + (right - left) / 2]);

/** The time machine's windscreen edge all round, in the model's coordinates (as the body's own), for its seal. */
export function timeMachineScreenEdge() {
  const rows = screenRows(), first = rows[0], last = rows[rows.length - 1], loop: [number, number][] = [];
  for (let i = 0; i <= 10; i++) loop.push([first[1] + (first[2] - first[1]) * i / 10, first[0]]);
  for (const row of rows.slice(1)) loop.push([row[2], row[0]]);
  for (let i = 9; i >= 0; i--) loop.push([last[1] + (last[2] - last[1]) * i / 10, last[0]]);
  for (const row of rows.slice(1, -1).reverse()) loop.push([row[1], row[0]]);
  loop.push(loop[0]);
  return loop.map(([u, v]) => screenAt(u, v).map((c, axis) => c * timeMachineFrame.unit + timeMachineFrame.origin[axis]));
}

const timeMachineWindows = () => [
  pane(timeMachineFrame, screenRows(), screenAt, 10),
  ...[1, -1].map(side => pane(timeMachineFrame, doorWindow, (u, v) => [
    (u - 12) / 0.058,
    (428 - v) / 0.058,
    TIME_MACHINE_MIDDLE + side * (2321 + 9.2 * (v - 178) - 0.8 * (u - 475)),
  ], 1)),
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

// Outlines in thousandths of car length, from nose, floor and centreline.
// Each pair of rows follows the slope of the door from the sill to the roof.
// `endHalfWidth`: where the side runs on the slant in plan, its half width at the rear edge.
type Row = [height: number, start: number, end: number, halfWidth: number, endHalfWidth?: number];
const openings: Record<string, Row[][]> = {
  'lada-niva': [
    [[303,396,592,198.4],[306,393,598,197.8],[314,399,601,196.6],[350,427,601,190.8],[390,458,600,183.2],[400,470,598,181.4],[405,484,590,180.4]],
    [[307,640,834,197.2],[310,634,840,196.8],[318,631,838,195.8],[350,631,822,190.9],[394,631,800,181.8],[403,635,792,179.8],[406,642,782,179]],
  ],
  'cadillac-ambulance': [
    [[166,344,410,147.8],[198,371,414.5,136.3],[224,393,418,127]],
    [[166,416,486,147.8],[198,420.5,492,136.3],[224,424,496,127]],
    [[162,508,649,149.2],[198,508,636,136.3],[226,508,626,126.3]],
    [[166,667,769,147.8],[198,656,851,136.3],[227,646,920,126]],
  ],
  // The door and quarter windows have holes in the scan, especially on the LOD.
  // Follow the arched roof with separate panes so the tint cannot spill onto it.
  'chevy-taxi': [
    [[234,382,522,152],[306,382,522,138],[311,384,522,137],[315,390,517,136]],
    [[234,540,658,152],[300,540,658,140],[307,540,654,139],[312,540,628,138],[315,544,585,137]],
    [[234,666,750,152],[250,666,739,149],[270,666,718,145],[290,666,692,141],[301,666,672,139]],
  ],
  // The doors run on the slant in plan: the body is wider by the rear pillar. Each pane sits a
  // little inside its frame, over the whole opening.
  'ford-32-tudor': [
    [[320,432,616,123,149],[403,432,616,123,149]],
    [[320,638,832,155],[403,638,832,155]],
  ],
  'family-car': [[[206,351,541,162],[307,420,542,143]]],
  'gallardo-police': [[[175,357,618,166],[234,370,610,137],[258,429,595,126]]],
  howler: [[[186,281,372,99],[227,276,370,94.2]]],
  'ferrari-diaboro': [[[176,415,767,142],[239,494,681,110],[253,544,658,104]]],
  'double-decker': [
    [[350,65,963,94],[403,75,951,89],[416,86,938,87]],
    [[157,217,808,102],[231,216,810,102]],
  ],
};

// [bottom, top, left, right, depth at bottom, depth at top]. The bus
// has a half-width driver's cab and an open boarding platform at the rear.
type FlatPane = [number, number, number, number, number, number];
const endOpenings: Record<string, FlatPane[]> = {
  'ford-31': [[276,358,-127,127,444,441]],
  // Back the two open seams beside the taxi's curved rear glass.
  'chevy-taxi': [[231,305,-110,110,794,724]],
  'ford-32-tudor': [[326,396,-101,101,916,903]],
  'double-decker': [
    [350,418,-90,90,55,66], [349,410,-82,82,986,975],
    [166,246,-102,-21,50,50], [165,230,-27,86,985,985],
  ],
};

// Windscreens and rear windows bowed across the car:
// [height, half-width, depth at the middle, depth at the edge, how late it curls back: 2 is an arc].
type EndRow = [height: number, halfWidth: number, middle: number, edge: number, curl?: number];
const curvedEnds: Record<string, EndRow[][]> = {
  'cadillac-ambulance': [
    [[170,146,271.6,323,3.3],[188,137.5,299.6,345,3.3],[213,126,335,363,3.6],[232,117,360.7,400,4]],
    [[134,90,971.4,971.4],[138,94,971.2,971.2],[230,94,968,968],[234,90,967.9,967.9]],
  ],
  'lada-niva': [
    [[303,164,320.5,340.5],[306,174,322.5,344.5],[314,180,328.5,351],[360,172,363.8,388.5],[404,163,400.2,426.5],[414,159,408,434],[418,150,411.3,434]],
    // the sides straight up along the pillars' outer edges, the pillars as wide all the way: the scan's
    // opening ran straight up from its lower corners first and only then leant in, so the pillar
    // narrowed downwards (the glass's top corners are cut out of the pillars here)
    [[298,141,950,950],[302,151,947.4,949],[306,152.3,944.8,946.5],[350,145.7,916.8,918],[392,139.4,890.2,891.5],[400,138,885,886.5],[404,130,882.8,884]],
  ],
};

function curvedEnd(rows: EndRow[], box: THREE.Box3) {
  const unit = (box.max.x - box.min.x) / 1000;
  const frame: WindowFrame = { unit, origin: [box.min.x, box.min.y, (box.min.z + box.max.z) / 2] };
  return pane(frame, rows.map(([h,w]): WindowRow => [h,-w,w]), (z, y) => {
    const [,w,middle,edge,curl = 2] = rows.find(row => row[0] === y)!;
    return [middle + (edge - middle) * Math.abs(z / w) ** curl, y, z];
  }, 12);
}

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
    const [,l,r,z,zEnd = z] = rows.find(row => row[0] === y)!;
    const u = 2*(x-l)/(r-l)-1;
    return [x, y, side * (z + (zEnd-z)*(u+1)/2 + 2*(1-u*u))];
  }, 8));
}

/** The panes of the model `name`, each on its own, in model space. `box`: the model with its wheels on. */
export function windowPanes(name: string, box: THREE.Box3): THREE.BufferGeometry[] {
  const profile = vehicleWindowProfiles[name];
  const panes = profile ? [
    ...(profile.front ?? []).map(window => measuredPane(profile, window, 'front')),
    ...(profile.rear ?? []).map(window => measuredPane(profile, window, 'rear')),
    ...(profile.rearFromAbove ? [measuredPane(profile, profile.rearFromAbove, 'top')] : []),
    ...profile.sides.flatMap(({ rows, left, right }) => [
      measuredPane(profile, { rows, depth: left }, 'left'),
      measuredPane(profile, { rows, depth: right }, 'right'),
    ]),
  ] : name === 'vaz2108' ? timeMachineWindows() : [];
  for (const rows of openings[name] ?? []) panes.push(...sidePanes(rows, box));
  for (const rows of curvedEnds[name] ?? []) panes.push(curvedEnd(rows, box));
  for (const end of endOpenings[name] ?? []) panes.push(flatPane(box, end));
  if (name === 'double-decker') {
    panes.push(flatPane(box, [165,245,48,202,-101,-101], true));
    panes.push(flatPane(box, [165,245,48,202,-25,-25], true));
  }
  return panes;
}
