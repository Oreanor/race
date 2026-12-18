// The double-decker's body built straight. The scan's was torn through and crooked past saving: only its
// nose is kept (bonnet, radiator, the front wings and what is under them). The box behind it is built
// here: flat sides, front and back, rounded corners and roof, the windows set in with their reveals,
// wells over the back wheels and the open platform at the back on the left. In thousandths of the
// length from the nose, from the body's floor and from the middle of the scan.
import * as THREE from 'three';

const ZC = -6, W = 114, LEFT = ZC + W, RIGHT = ZC - W;
const X0 = 52, X1 = 998, Y0 = 30, WALL = 405, ROOF = 447, RT = ROOF - WALL, RF = 45, RR = 50;
const FRONT_ARCH = [107, 41, 62], REAR_ARCH = [730, 43, 66], WELL = 50;
const PLATFORM = { x: 840, z: 14, floor: 42, top: 250 };
// on the right just behind the cab, the doorway into the lower saloon, up a step from the floor line
const DOOR = { x0: 205, x1: 287, floor: 42, top: 228, deep: 40 };
const DEEP = 4, ROUND = 8;
// windows: [start, end, bottom, top] along the panel
const UPPER = Array.from({ length: 6 }, (_, k) => { const a = 104 + k * (124 + 16); return [a, a + 124, 340, 398]; });
const LOWER = Array.from({ length: 4 }, (_, k) => { const a = 215 + k * (140 + 15); return [a, a + 140, 150, 228]; });
const CAB = [102, 190, 152, 232];

/** Takes the scan's body down to its nose and builds the rest; gives back the panes, in the model's units. */
export function busBody(body, far) {
  const { translation = [0, 0, 0], scale = [1, 1, 1] } = body.node, origin = [body.low[0], body.low[1], body.middle];
  const toModel = p => p.map((v, k) => (v * body.size / 1000 + origin[k]) * scale[k] + translation[k]);
  const arcSteps = far ? 2 : 6, roofSteps = far ? 2 : 6, corner = far ? 1 : 3;
  // the nose: bonnet and radiator up to the screen, the front wings and what is under them
  body.filter((...corners) => corners.slice(0, 3).every(([x, y]) => (x < X0 + 2 && y < 160) || (x < 180 && y < 106)));
  // nothing of the scan in the front wheels' space, side to side (its springs, axle and frame showed
  // through the arches): the wells built below close them
  // (inboard of the sides a little past the arch too, and below the floor behind the wheel)
  body.drop((x, y, z) => x > X0 + 4 && (Math.hypot(x - FRONT_ARCH[0], y - FRONT_ARCH[1]) < FRONT_ARCH[2] + (Math.abs(z - ZC) < W - 2 ? 8 : 0)
    || x > FRONT_ARCH[0] && x < 190 && y < Y0 + 2));
  // (long slivers with only a corner in it, inboard of the sides, too)
  const inWheel = ([x, y, z]) => x > X0 + 4 && Math.abs(z - ZC) < W - 2 && Math.hypot(x - FRONT_ARCH[0], y - FRONT_ARCH[1]) < FRONT_ARCH[2] - 2;
  body.filter((a, b, c) => ![a, b, c].some(inWheel));
  // and the scraps that cut left loose round them
  body.dropPieces(({ triangles, low, high }) => triangles.size < 60 && low[0] > X0 - 10 && high[0] < 190 && high[1] < 110);
  const glass = [];
  const add = (points, normals, triangles) => body.add(points, normals, body.facing(points, normals, triangles), true);

  /** a flat panel: `outline` and `holes` in (u, v), placed by origin O and axes U, V; facing N */
  function panel(O, U, V, N, outline, windows = []) {
    const to3 = ([u, v]) => [0, 1, 2].map(k => O[k] + U[k] * u + V[k] * v);
    const holes = windows.map(([u0, u1, v0, v1]) => rounded(u0, u1, v0, v1, ROUND, corner));
    const triangles = THREE.ShapeUtils.triangulateShape(outline.map(p => new THREE.Vector2(...p)), holes.map(h => h.map(p => new THREE.Vector2(...p))));
    const flat = [...outline, ...holes.flat()], points = flat.map(to3);
    add(points, points.map(() => N), triangles.flat());
    for (const hole of holes) {
      // the reveal round the opening, and the pane at the back of it
      const middle = [0, 1].map(k => hole.reduce((sum, p) => sum + p[k], 0) / hole.length), n = hole.length;
      const deep = p => to3(p).map((v, k) => v - N[k] * DEEP);
      const reveal = [], normals = [], triangles = [];
      hole.forEach(p => {
        const d = [middle[0] - p[0], middle[1] - p[1]], l = Math.hypot(...d);
        const inward = [0, 1, 2].map(k => (U[k] * d[0] + V[k] * d[1]) / l);
        reveal.push(to3(p), deep(p));
        normals.push(inward, inward);
      });
      for (let k = 0; k < n; k++) { const j = (k + 1) % n; triangles.push(2 * k, 2 * j, 2 * j + 1, 2 * k, 2 * j + 1, 2 * k + 1); }
      add(reveal, normals, triangles);
      const pane = [deep(middle), ...hole.map(deep)], index = [];
      for (let k = 0; k < n; k++) index.push(0, 1 + k, 1 + (k + 1) % n);
      glass.push(sheet(pane, index, N, toModel));
    }
  }
  /** a band between two rows of points, each with its own normal */
  function band(lower, upper, normals) {
    const points = [...lower, ...upper], n = lower.length, triangles = [];
    for (let k = 0; k + 1 < n; k++) triangles.push(k, k + 1, n + k + 1, k, n + k + 1, n + k);
    add(points, [...normals, ...normals], triangles);
  }
  // an arch over a wheel down to the floor line behind it: from `from` on its top ahead of the wheel,
  // or from the floor line in front of it
  const overWheel = ([cx, cy, r], from) => {
    const foot = Math.sqrt(r * r - (Y0 - cy) ** 2), end = Math.atan2(Y0 - cy, foot);
    const start = from === undefined ? Math.atan2(Y0 - cy, -foot) + 2 * Math.PI : Math.atan2(Math.sqrt(r * r - (from - cx) ** 2), from - cx);
    return Array.from({ length: arcSteps * 3 + 1 }, (_, k) => { const a = start + (end - start) * k / (arcSteps * 3); return [cx + r * Math.cos(a), cy + r * Math.sin(a)]; });
  };
  const rearArch = overWheel(REAR_ARCH), rearFrom = rearArch[0][0];
  const frontArch = overWheel(FRONT_ARCH, X0 + RF), frontWell = overWheel(FRONT_ARCH), frontTo = frontWell[frontWell.length - 1][0];

  // the sides
  for (const side of [1, -1]) {
    const z = side > 0 ? LEFT : RIGHT, back = X1 - RR;
    const outline = [...frontArch, ...rearArch];
    if (side > 0) outline.push([back, Y0], [back, PLATFORM.floor], [PLATFORM.x, PLATFORM.floor], [PLATFORM.x, PLATFORM.top], [back, PLATFORM.top]);
    else outline.splice(frontArch.length, 0, [DOOR.x0, Y0], [DOOR.x0, DOOR.top], [DOOR.x1, DOOR.top], [DOOR.x1, Y0]), outline.push([back, Y0]);
    outline.push([back, WALL], [X0 + RF, WALL]);
    // (on the right the first lower window starts past the doorway)
    const lower = side < 0 ? [[DOOR.x1 + 12, LOWER[0][1], 150, 228], ...LOWER.slice(1)] : LOWER;
    const windows = [...UPPER, ...lower, CAB, ...(side < 0 ? [[848, 928, 150, 228]] : [])];
    panel([0, 0, z], [1, 0, 0], [0, 1, 0], [0, 0, side], outline, windows);
    // the wells over the wheels, front and back: the arch carried in, and a wall at the back of it
    // (the front one all round its wheel, under the nose's wing as well)
    const deep = z - side * WELL;
    for (const [arch, curve] of [[REAR_ARCH, rearArch], [FRONT_ARCH, frontWell]]) {
      const normals = curve.map(([x, y]) => { const d = [arch[0] - x, arch[1] - y], l = Math.hypot(...d); return [d[0] / l, d[1] / l, 0]; });
      band(curve.map(([x, y]) => [x, y, z]), curve.map(([x, y]) => [x, y, deep]), normals);
      const wall = curve.map(([x, y]) => [x, y, deep]), fan = [];
      for (let k = 1; k + 1 < wall.length; k++) fan.push(0, k, k + 1);
      add(wall, wall.map(() => [0, 0, side]), fan);
    }
  }
  // the front: the lower middle goes down behind the bonnet, the corners stop over the wings
  panel([X0, 0, 0], [0, 0, 1], [0, 1, 0], [-1, 0, 0],
    [[RIGHT + RF, 102], [-60, 102], [-60, Y0], [48, Y0], [48, 102], [LEFT - RF, 102], [LEFT - RF, WALL], [RIGHT + RF, WALL]],
    [[-66, -10, 338, 398], [2, 56, 338, 398], [-40, 28, 268, 306], [-66, -22, 150, 238], [14, 56, 150, 238]]);
  // the back, open on the left below the deck for the platform
  panel([X1, 0, 0], [0, 0, 1], [0, 1, 0], [1, 0, 0],
    [[RIGHT + RR, Y0], [LEFT - RR, Y0], [LEFT - RR, PLATFORM.floor], [PLATFORM.z, PLATFORM.floor], [PLATFORM.z, PLATFORM.top], [LEFT - RR, PLATFORM.top], [LEFT - RR, WALL], [RIGHT + RR, WALL]],
    [[-60, -8, 352, 400], [4, 52, 352, 400], [-58, 0, 150, 228]]);
  // the corners: front ones stop over the wings, the back left one leaves the platform open
  const corners = [
    { x: X0 + RF, z: LEFT - RF, r: RF, from: 90, to: 180, spans: [[102, WALL]] },
    { x: X0 + RF, z: RIGHT + RF, r: RF, from: 180, to: 270, spans: [[102, WALL]] },
    { x: X1 - RR, z: RIGHT + RR, r: RR, from: 270, to: 360, spans: [[Y0, WALL]] },
    { x: X1 - RR, z: LEFT - RR, r: RR, from: 0, to: 90, spans: [[Y0, PLATFORM.floor], [PLATFORM.top, WALL]] },
  ];
  const round = c => Array.from({ length: arcSteps + 1 }, (_, k) => (c.from + (c.to - c.from) * k / arcSteps) * Math.PI / 180);
  for (const c of corners) for (const [y0, y1] of c.spans) {
    const angles = round(c);
    band(angles.map(a => [c.x + c.r * Math.cos(a), y0, c.z + c.r * Math.sin(a)]),
      angles.map(a => [c.x + c.r * Math.cos(a), y1, c.z + c.r * Math.sin(a)]), angles.map(a => [Math.cos(a), 0, Math.sin(a)]));
  }
  // the roof: the corners rounded over, ring by ring, and a flat top
  const order = [corners[0], corners[1], corners[2], corners[3]].sort((a, b) => a.from - b.from);
  const ring = t => {
    const e = RT * (1 - Math.cos(t)), y = WALL + RT * Math.sin(t), points = [], normals = [];
    for (const c of order) for (const a of round(c)) {
      points.push([c.x + (c.r - e) * Math.cos(a), y, c.z + (c.r - e) * Math.sin(a)]);
      normals.push([Math.cos(a) * Math.cos(t), Math.sin(t), Math.sin(a) * Math.cos(t)]);
    }
    return { points, normals };
  };
  for (let k = 0; k < roofSteps; k++) {
    const a = ring(Math.PI / 2 * k / roofSteps), b = ring(Math.PI / 2 * (k + 1) / roofSteps);
    const n = a.points.length, points = [...a.points, ...b.points], triangles = [];
    for (let i = 0; i < n; i++) { const j = (i + 1) % n; triangles.push(i, j, n + j, i, n + j, n + i); }
    add(points, [...a.normals, ...b.normals], triangles);
  }
  const top = ring(Math.PI / 2).points;
  add(top, top.map(() => [0, 1, 0]), THREE.ShapeUtils.triangulateShape(top.map(([x, , z]) => new THREE.Vector2(x, z)), []).flat());
  // underneath, so the box is shut from below
  const under = (x0, x1, z0, z1) => add([[x0, Y0, z0], [x1, Y0, z0], [x1, Y0, z1], [x0, Y0, z1]], Array(4).fill([0, -1, 0]), [0, 1, 2, 0, 2, 3]);
  under(X0, X1, RIGHT + WELL, LEFT - WELL);
  for (const [z0, z1] of [[LEFT - WELL, LEFT], [RIGHT, RIGHT + WELL]]) { under(frontTo, rearFrom, z0, z1); under(2 * REAR_ARCH[0] - rearFrom, X1 - RR, z0, z1); }
  // the doorway's step, ceiling, jambs and the wall it looks onto
  {
    const { x0, x1, floor, top, deep } = DOOR, z0 = RIGHT, z1 = RIGHT + deep;
    const quad = (points, n) => add(points, points.map(() => n), [0, 1, 2, 0, 2, 3]);
    quad([[x0, floor, z0], [x1, floor, z0], [x1, floor, z1], [x0, floor, z1]], [0, 1, 0]);
    quad([[x0, Y0, z0], [x1, Y0, z0], [x1, floor, z0], [x0, floor, z0]], [0, 0, -1]);
    quad([[x0, top, z0], [x1, top, z0], [x1, top, z1], [x0, top, z1]], [0, -1, 0]);
    quad([[x0, floor, z0], [x0, top, z0], [x0, top, z1], [x0, floor, z1]], [1, 0, 0]);
    quad([[x1, floor, z0], [x1, top, z0], [x1, top, z1], [x1, floor, z1]], [-1, 0, 0]);
    quad([[x0, floor, z1], [x1, floor, z1], [x1, top, z1], [x0, top, z1]], [0, 0, -1]);
  }
  // the platform: floor, ceiling, the wall beside the stairs and the bulkhead with its doorway
  const { x: px, z: pz, floor, top: ceiling } = PLATFORM, cx = X1 - RR, cz = LEFT - RR;
  const plan = [[px, pz], [X1, pz], ...Array.from({ length: arcSteps + 1 }, (_, k) => { const a = Math.PI / 2 * k / arcSteps; return [cx + RR * Math.cos(a), cz + RR * Math.sin(a)]; }), [px, LEFT]];
  const planTriangles = THREE.ShapeUtils.triangulateShape(plan.map(p => new THREE.Vector2(...p)), []).flat();
  for (const [y, up] of [[floor, 1], [ceiling, -1]]) add(plan.map(([x, z]) => [x, y, z]), plan.map(() => [0, up, 0]), planTriangles);
  panel([0, 0, pz], [1, 0, 0], [0, 1, 0], [0, 0, 1], [[px, floor], [X1, floor], [X1, ceiling], [px, ceiling]]);
  panel([px, 0, 0], [0, 0, 1], [0, 1, 0], [1, 0, 0], [[pz, floor], [LEFT, floor], [LEFT, ceiling], [pz, ceiling]], [[30, 92, 48, 228]]);
  // the pole at the platform's corner
  const pole = Array.from({ length: 9 }, (_, k) => 2 * Math.PI * k / 8);
  band(pole.map(a => [975 + 3 * Math.cos(a), floor, 90 + 3 * Math.sin(a)]), pole.map(a => [975 + 3 * Math.cos(a), ceiling, 90 + 3 * Math.sin(a)]), pole.map(a => [Math.cos(a), 0, Math.sin(a)]));
  return glass;
}

/** corners of a rounded rectangle, counter-clockwise */
function rounded(u0, u1, v0, v1, r, steps) {
  const out = [];
  for (const [cu, cv, a0] of [[u1 - r, v0 + r, -90], [u1 - r, v1 - r, 0], [u0 + r, v1 - r, 90], [u0 + r, v0 + r, 180]])
    for (let k = 0; k <= steps; k++) { const a = (a0 + 90 * k / steps) * Math.PI / 180; out.push([cu + r * Math.cos(a), cv + r * Math.sin(a)]); }
  return out;
}

/** a pane in the model's units, wound to face N */
function sheet(points, index, N, toModel) {
  const [a, b, c] = [0, 1, 2].map(k => points[index[k]]);
  const e1 = b.map((v, k) => v - a[k]), e2 = c.map((v, k) => v - a[k]);
  const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
  if (n[0] * N[0] + n[1] * N[1] + n[2] * N[2] < 0) for (let t = 0; t < index.length; t += 3) [index[t + 1], index[t + 2]] = [index[t + 2], index[t + 1]];
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(points.flatMap(toModel), 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}
