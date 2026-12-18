import * as THREE from 'three';
// What is put right in each car's body before its panes go in (see car-rebuild.mjs). Places are
// in thousandths of the car's length, from the nose, the body's lowest point and its middle.
import { button } from './body.mjs';
import { timeMachineBody } from './timeMachineBody.mjs';
import { busBody } from './busBody.mjs';
import { haulerBody, haulerMachinery } from './hauler.ts';
import { audiRearBody } from './audiRear.mjs';
import { volgaRearBody } from './volgaRear.mjs';
import { mclarenRearBody } from './mclarenRear.ts';

const FRONT = [-1, 0, 0];
/** A round mudguard over a wheel: a band of a cylinder round x along z, its outer side closed. */
/** A curve from `p0` leaving along `t0` to `p3`, arriving level (along x, the way `ahead` says): its points after p0. */
function sweep(p0, t0, p3, ahead, steps = 16) {
  const reach = Math.hypot(p3[0] - p0[0], p3[1] - p0[1]);
  const p1 = [p0[0] + 0.45 * reach * t0[0], p0[1] + 0.45 * reach * t0[1]], p2 = [p3[0] - 0.5 * reach * ahead, p3[1]];
  const points = [];
  for (let k = 1; k <= steps; k++) {
    const t = k / steps, u = 1 - t, w = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
    points.push([0, 1].map(i => w[0] * p0[i] + w[1] * p1[i] + w[2] * p2[i] + w[3] * p3[i]));
  }
  return points;
}

/**
 * A wing as a band along its side outline `path` (x, y: its top surface), as thick as `thick` under it,
 * from z0 to z1: its top, its underside and its outer face (`side`).
 */
function wingBand(body, path, thick, z0, z1, side) {
  // each point's normal across the path, turned to point up at the path's top
  let out = path.map((p, k) => {
    const a = path[Math.max(0, k - 1)], b = path[Math.min(path.length - 1, k + 1)];
    const tx = b[0] - a[0], ty = b[1] - a[1], l = Math.hypot(tx, ty);
    return [ty / l, -tx / l];
  });
  const top = path.reduce((best, p, k) => p[1] > path[best][1] ? k : best, 0);
  if (out[top][1] < 0) out = out.map(([x, y]) => [-x, -y]);
  const points = [], normals = [], triangles = [];
  const row = (offset, z, normal) => {
    const base = points.length;
    path.forEach((p, k) => { points.push([p[0] - offset * out[k][0], p[1] - offset * out[k][1], z]); normals.push(normal(out[k])); });
    return base;
  };
  const band = (a, b) => { for (let k = 0; k < path.length - 1; k++) triangles.push(a + k, a + k + 1, b + k + 1, a + k, b + k + 1, b + k); };
  band(row(0, z0, n => [n[0], n[1], 0]), row(0, z1, n => [n[0], n[1], 0]));
  band(row(thick, z0, n => [-n[0], -n[1], 0]), row(thick, z1, n => [-n[0], -n[1], 0]));
  band(row(thick, z1, () => [0, 0, side]), row(0, z1, () => [0, 0, side]));
  body.add(points, normals, body.facing(points, normals, triangles), true);
}

/**
 * A rear mudguard: round over the wheel (`outer` the top's radius, `inner` the underside's), its front
 * sweeping down and forward onto the running board's end (`board`, the board's top there), lying level on it.
 */
function mudguard(body, [cx, cy], inner, outer, z0, z1, side, board) {
  const path = [], turn = Math.PI - 0.55, arc = 40;
  for (let k = 0; k <= arc; k++) {
    const a = -0.08 + (turn + 0.08) * k / arc;
    path.push([cx + outer * Math.cos(a), cy + outer * Math.sin(a)]);
  }
  if (board) path.push(...sweep(path.at(-1), [-Math.sin(turn), Math.cos(turn)], board, -1));
  else for (let k = 1; k <= 8; k++) {
    const a = turn + (Math.PI + 0.08 - turn) * k / 8;
    path.push([cx + outer * Math.cos(a), cy + outer * Math.sin(a)]);
  }
  wingBand(body, path, outer - inner, z0, z1, side);
}

/**
 * A front wing's tail: where its top starts falling towards the running board it is cut, and a tail
 * carries the top's line on down onto the board, lying level on it a little way along. The tail is as
 * wide as the wing's crown over the board (from the board's inner edge out).
 */
function wingOntoBoard(body, wing, board, side) {
  const outer = side > 0 ? wing.high[2] : -wing.low[2], inner = (side > 0 ? board.low[2] : -board.high[2]) - 7;
  // the crown's top along x: the highest corner every 8 units, over the board's width
  const tops = new Map();
  for (const t of wing.triangles) for (let k = 0; k < 3; k++) {
    const [x, y, z] = body.at(body.index[3 * t + k]);
    if (z * side < inner) continue;
    const key = Math.round(x / 8);
    tops.set(key, Math.max(tops.get(key) ?? -Infinity, y));
  }
  let line = [...tops].sort((a, b) => a[0] - b[0]).map(([key, y]) => [key * 8, y]);
  for (let round = 0; round < 2; round++) line = line.map((p, k) => [p[0], (line[Math.max(0, k - 1)][1] + 2 * p[1] + line[Math.min(line.length - 1, k + 1)][1]) / 4]);
  const crown = Math.max(...line.map(p => p[1])), floor = board.high[1];
  // (the cut: where the top has fallen an eighth of the way to the board)
  const at = line.findIndex((p, k) => k > line.findIndex(q => q[1] === crown) && p[1] < crown - 0.12 * (crown - floor));
  if (at < 2) return null;
  const cut = line[at][0];
  body.filter((a, b, c, t) => !wing.triangles.has(t) || (a[0] + b[0] + c[0]) / 3 < cut || (a[2] + b[2] + c[2]) / 3 * side < inner);
  const p0 = line[at - 1], before = line[at - 2], l = Math.hypot(p0[0] - before[0], p0[1] - before[1]);
  const path = [p0, ...sweep(p0, [(p0[0] - before[0]) / l, (p0[1] - before[1]) / l], [board.low[0] + 50, floor], 1)];
  wingBand(body, path, 10, inner * side, outer * side, side);
  return [cut, ...p0.map(Math.round)];
}

/** a tube's inside: the same surface facing in */
function inward(geometry) {
  const position = geometry.attributes.position, normal = geometry.attributes.normal;
  for (let i = 0; i < position.count; i += 3) for (const attribute of [position, normal]) {
    const one = [attribute.getX(i + 1), attribute.getY(i + 1), attribute.getZ(i + 1)];
    attribute.setXYZ(i + 1, attribute.getX(i + 2), attribute.getY(i + 2), attribute.getZ(i + 2));
    attribute.setXYZ(i + 2, ...one);
  }
  for (let i = 0; i < normal.count; i++) normal.setXYZ(i, -normal.getX(i), -normal.getY(i), -normal.getZ(i));
  return geometry;
}

const steps = (from, to, by) => Array.from({ length: Math.floor((to - from) / by + 1e-6) + 1 }, (_, i) => from + i * by);

/** `far`: the stand-in past 140 m, where a grille is a pixel or two. */
export const repairs = {
  batmobile(body, far) {
    // the turbine in the nose was a crumpled lump: a clean one, a cone on a disc and straight blades
    const [y, r] = [80, 34];
    body.dropMiddles((x, yy, z) => x > 40 && x < 140 && Math.hypot(yy - y, z) < r + 1);
    const parts = [new THREE.CylinderGeometry(r, r, 2, far ? 12 : 40).rotateZ(Math.PI / 2).translate(128, y, 0)];
    parts.push(new THREE.ConeGeometry(15, 74, far ? 8 : 32).rotateZ(Math.PI / 2).translate(90, y, 0));
    if (!far) for (let k = 0; k < 18; k++) parts.push(new THREE.BoxGeometry(12, 19, 1.6).rotateY(0.7).translate(114, 24.5, 0).rotateX(2 * Math.PI * k / 18).translate(0, y, 0));
    for (const part of parts) body.addGeometry(part.index ? part.toNonIndexed() : part);
  },
  'fire-truck-no5'(body, far) {
    if (far) return;
    // the rear mudguards had a lobe at their front: plain round ones, as wide as they were
    for (const side of [1, -1]) {
      const [guard] = body.pieces().sort((a, b) => b.triangles.size - a.triangles.size).filter(({ low, high, triangles }) => triangles.size < 800 && low[0] > 630 && high[0] < 920
        && high[1] > 140 && (side > 0 ? low[2] > 80 && high[2] < 190 : high[2] < -80 && low[2] > -190));
      if (process.env.GUARD_DEBUG) console.log('guard', side, guard && [guard.triangles.size, ...guard.low, ...guard.high].map(Math.round).join());
      if (!guard) continue;
      const inner = side > 0 ? guard.low[2] : -guard.high[2], outer = side > 0 ? guard.high[2] : -guard.low[2];
      // the running board ahead of it: a thin plate low down, ending just short of the guard
      const [board] = body.pieces().filter(({ low, high }) => high[1] < 40 && high[1] - low[1] < 20 && high[0] < guard.low[0] && high[0] > guard.low[0] - 60
        && high[0] - low[0] > 200 && (side > 0 ? high[2] > 80 : low[2] < -80));
      if (process.env.GUARD_DEBUG) console.log('board', side, board && [...board.low, ...board.high].map(Math.round).join());
      body.dropPieces(({ low, triangles }) => triangles.size === guard.triangles.size && low.every((v, k) => v === guard.low[k]));
      // (its front comes down onto the board's end, a little over it so no gap shows)
      mudguard(body, [786, 35], 113, 122, inner * side, outer * side, side, board && [board.high[0] - 8, board.high[1]]);
      // the front wing ahead of the board, its tail falling steeply in front of the board's front end
      const [wing] = board ? body.pieces().filter(({ low, high, triangles }) => triangles.size > 200 && high[1] > 100 && low[1] < 40
        && Math.abs(high[0] - board.low[0]) < 30 && low[0] < board.low[0] - 100 && (side > 0 ? high[2] > board.high[2] : low[2] < board.low[2])) : [];
      const tail = wing && wingOntoBoard(body, wing, board, side);
      if (process.env.GUARD_DEBUG) console.log('wing', side, wing && [wing.triangles.size, ...wing.low, ...wing.high].map(Math.round).join(), 'cut', tail);
    }
  },
  'gaz-24-militia'(body, far) {
    // the tail: tall corner lamps, a plain panel between them
    volgaRearBody(body, far);
    if (far) return;
    // each door's handle is two pieces in the scan: the long bar (painted chrome) and a small catch
    // hanging off its rear end, a little below it, which looked slid off the bar. The front doors' bars
    // had come out bent. Each door keeps one bar: the rear door's own, and a copy of it carried
    // forward to where the front one was, set on the door as deep as it sat; the catches go
    for (const side of [1, -1]) {
      const handle = (x0, x1) => body.pieces().filter(({ low, high, triangles }) => triangles.size < 200
        && low[0] > x0 && high[0] < x1 && low[1] > 140 && high[1] < 165 && Math.min(low[2] * side, high[2] * side) > 165)
        .sort((a, b) => (b.high[0] - b.low[0]) - (a.high[0] - a.low[0]));
      const fronts = handle(440, 505), rears = handle(640, 700);
      if (!fronts.length || !rears.length) continue;
      const [front, rear] = [fronts[0], rears[0]];
      const inner = piece => side > 0 ? piece.low[2] : piece.high[2];
      const shift = [(front.low[0] + front.high[0] - rear.low[0] - rear.high[0]) / 2, (front.low[1] + front.high[1] - rear.low[1] - rear.high[1]) / 2, inner(front) - inner(rear)];
      const points = [], normals = [], triangles = [];
      for (const t of rear.triangles) for (let k = 0; k < 3; k++) {
        const v = body.index[3 * t + k];
        points.push(body.at(v).map((p, a) => p + shift[a]));
        normals.push(body.normal.slice(3 * v, 3 * v + 3));
        triangles.push(triangles.length);
      }
      const gone = new Set([...fronts, ...rears.slice(1)].flatMap(piece => [...piece.triangles]));
      body.filter((a, b, c, t) => !gone.has(t));
      body.add(points, normals, triangles, true);
    }
    const face = z => 5 + 9 * (z / 110) ** 2;
    body.drop((x, y, z) => x < 27 && y > 89 && y < 143.5 && Math.abs(z) < 117);
    // thin slats, each bent forward along a crease a little below its middle
    for (const z of steps(-105, 105, 7)) if (Math.abs(z) > 8) body.rail([[face(z) + 9, 89, z], [face(z) + 3, 112, z], [face(z) + 9, 143, z]], FRONT, 3, 4, 4);
    body.bar([face(0) + 5, 89, 0], [face(0) + 8, 143, 0], FRONT, 15, 6, 8);
    body.addGeometry(button(6, 118, 0, 9.5, 5));
    // the dark behind the bars and the slots under them: it was open right through to the boot
    const across = steps(-133, 133, 19);
    body.sheet([68, 100, 149].map(y => across.map(z => [face(z) + 26, y, z])), FRONT);
  },
  'double-decker'(body, far) {
    if (!far) {
      // radiator: the bars had melted and torn through to the engine; a dark back, straight bars
      const [z0, z1, y0, y1] = [-45, 55, 47, 108];
      body.drop((x, y, z) => x > 8 && x < 26 && y > y0 && y < y1 && z > z0 && z < z1);
      body.sheet([y0 - 3, (y0 + y1) / 2, y1 + 3].map(y => steps(z0 - 3, z1 + 3, (z1 - z0 + 6) / 4).map(z => [25, y, z])), FRONT);
      for (const z of steps(z0 + 4, z1 - 4, 6.4)) body.bar([19, y0, z], [19, y1, z], FRONT, 2.6, 3);
      body.bar([18, y0, 5], [18, y1, 5], FRONT, 6, 4);
    }
    // the running gear under the nose (frame, cross-members, sump, springs) showed from below as loose sticks
    body.dropPieces(({ low, high, triangles }) => triangles.size < 1000 && low[0] > 18 && high[0] < 210 && high[1] < 75);
    // the box behind the nose was torn and crooked past saving: built straight, its panes with it
    body.ownGlass = busBody(body, far);
  },
  'ferrari-f40'(body, far) {
    if (far) return;
    // the tail curved forward at its corners, and the black panel across it stood off them in the air:
    // the skin behind the panel brought out flat to its back, so it sits on the body end to end
    body.reshape((x, y, z) => x > 968 && x < 997.5 && y > 127 && y < 185 && Math.abs(z) < 180 ? [997.5, y, z] : null);
    // the slatted vents behind the rear wheels had come out bent: a dark slot, five straight slats
    // the one lump in place of its three pipes (put in as fittings)
    body.dropPiecesIn(955, 1010, 0, 70, -55, 55);
    const [x0, x1, y0, y1] = [890, 958, 92, 160];
    for (const side of [1, -1]) {
      const corner = (x, y) => side * body.flank(x, y, side);
      const [a, b, c, d] = [corner(x0, y0), corner(x1, y0), corner(x0, y1), corner(x1, y1)];
      const skin = (x, y) => { const u = (x - x0) / (x1 - x0), v = (y - y0) / (y1 - y0); return side * ((a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v); };
      body.drop((x, y, z) => x > 893 && x < 956 && y > 89 && y < 158 && z * side > 175);
      body.sheet(steps(y0, y1, 34).map(y => steps(x0, x1, 34).map(x => [x, y, skin(x, y) - side * 9])), [0, 0, side]);
      for (const x of steps(902, 947, 11.25)) body.bar([x, 97, skin(x, 97) - side * 1.5], [x, 154, skin(x, 154) - side * 1.5], [0, 0, side], 4, 5);
    }
  },
  'lada-niva'(body, far) {
    // the bonnet's rounded side edge on the side the car is mirrored from is pulled in by 2-4 at a few
    // corners along its length: a fold ran along the bonnet by its edge. Those corners out to where the
    // scan's other side has them ([x, y, half width there, half width across]; heights from the scan's own
    // lowest point, the wheels' included)
    const bonnet = [[259.1, 234.0, 204.4, 208.5], [258.6, 229.3, 209.5, 211.6], [209.8, 226.8, 207.4, 211.6], [125.4, 218.5, 201.8, 205.9],
      [164.5, 223.2, 204.9, 209], [164.5, 226.8, 200.2, 204.4], [168.7, 229.3, 182.8, 186.9], [164.5, 195.4, 207.4, 209.5],
      [164.5, 197.5, 207.4, 209.5], [164.5, 199.5, 209.5, 213.7], [209.2, 201.6, 212.1, 216.2], [129, 197.5, 205.9, 210.1]];
    body.reshape((x, y, z) => {
      const at = bonnet.find(([bx, by, from]) => Math.abs(x - bx) < 0.4 && Math.abs(y - by) < 0.4 && Math.abs(Math.abs(z) - from) < 0.4);
      return at ? [x, y, Math.sign(z) * at[3]] : null;
    });
    // the vents in the rear pillars came out as torn pockets: a smooth pillar, five straight louvres
    for (const side of [1, -1]) {
      body.refill((x, y, z) => z * side > 150 && y > 244 && y < 356
        && x > 831 + 0.36 * (345 - y) && x < 853 + 0.47 * (350 - y), 2, side);
      if (!far) for (let i = -2; i <= 2; i++) {
        const x = 856 - 9 * i, y = 314 + 15 * i, at = end => [end, y, body.flank(end, y, side) - side * 0.4];
        body.bar(at(x - 14), at(x + 14), [0, 0, side], 6, 3);
      }
    }
  },
  'ford-32-tudor'(body, far) {
    if (far) return;
    // radiator: the bars had melted into each other
    body.dropPiecesIn(107, 121, 56, 256, -46, 46);
    body.drop((x, y, z) => x > 107 && x < 121 && y > 56 && y < 250 && Math.abs(z) < 43);
    body.sheet([56, 150, 250].map(y => steps(-46, 46, 11.5).map(z => [119, y, z])), FRONT);
    for (const z of steps(-42, 42, 7)) body.bar([118, 57, z], [118, 249, z], FRONT, 3.6, 5);
    // the number plate had holes
    body.dropPiecesIn(20, 30, 58, 120, -52, 52);
    body.drop((x, y, z) => x > 20 && x < 30 && y > 60 && y < 118 && Math.abs(z) < 50);
    body.sheet([68, 91, 114].map(y => steps(-45, 45, 15).map(z => [24.5, y, z])), FRONT);
    // the louvres along the bonnet were as bad as the radiator
    const side = x => 70 + (x - 170) * 0.22;
    for (const way of [1, -1]) {
      body.dropPieces(({ low, high }) => low[0] > 171 && high[0] < 313 && low[1] > 113 && high[1] < 224
        && Math.min(low[2] * way, high[2] * way) > 60 && Math.max(low[2] * way, high[2] * way) < 116);
      body.sheet([114, 168, 222].map(y => steps(172, 310, 23).map(x => [x, y, way * (side(x) - 0.3)])), [0, 0, way]);
      for (const x of steps(188.5, 292.5, 13)) body.bar([x, 120, way * side(x)], [x, 219, way * side(x)], [0, 0, way], 7, 5);
    }
  },
  'ford-31'(body, far) {
    if (far) return;
    body.drop((x, y, z) => x > 94.5 && x < 106 && y > 92 && y < 222 && Math.abs(z) < 60);
    body.sheet([90, 160, 224].map(y => steps(-63, 63, 21).map(z => [105, y, z])), FRONT);
    for (const z of steps(-54, 54, 9)) body.bar([104, 94, z], [104, 219, z], FRONT, 4, 6);
  },
  howler(body, far) {
    // behind the cab all was lumps: built anew (hauler.ts), from the floor under the wheels up
    body.dropPieces(({ low }) => low[0] > 395);
    // the door handles would sit in the picture on the doors: the prototype's are shaved off too
    body.dropPieces(({ low, high }) => low[0] > 335 && high[0] < 375 && low[1] > 144 && high[1] < 153);
    body.mirror(-1);
    // one looked over the grille into the empty bonnet
    body.sheet([4, 50, 95].map(y => steps(-117, 117, 39).map(z => [66, y, z])), FRONT);
    const { json } = body.glb, floor = Math.min(...json.scenes[json.scene ?? 0].extras.wheelMounts.map(mount => mount.y - mount.r));
    const { translation, scale } = body.node, lift = 1000 * (translation[1] + body.low[1] * scale[1] - floor) / (body.size * scale[1]);
    const parts = haulerBody(far ? 'far' : 'near');
    // far off the machinery is painted with the rest, in one draw
    if (far) parts.push(...Object.values(haulerMachinery('far')).flat());
    for (const part of parts) body.addGeometry(part.translate(0, -lift, 0));
  },
  'ferrari-diaboro'(body) {
    // the tubes of a roll cage lay on the side windows
    body.dropPieces(({ low, high }) => low[0] > 425 && high[0] < 700 && low[1] > 138 && high[1] < 225
      && Math.min(Math.abs(low[2]), Math.abs(high[2])) > 105 && Math.max(Math.abs(low[2]), Math.abs(high[2])) < 165);
  },
  'cadillac-ambulance'(body, far) {
    if (far) return;
    // two rows of teeth, each leaning its own way
    const face = z => Math.min(47, 26 + 0.0024 * z * z);
    body.dropPiecesIn(23, 54, 61, 84, -108, 108);
    body.dropPiecesIn(23, 54, 32, 59, -97, 97);
    for (const z of steps(-98, 98, 14)) body.bar([face(z) + 5, 62, z], [face(z) + 5, 82, z], FRONT, 4, 5);
    for (const z of steps(-84, 84, 14)) body.bar([face(z) + 5, 33, z], [face(z) + 5, 58, z], FRONT, 4, 5);
    body.sheet([82, 91].map(y => [-26, -10, 6].map(z => [37, y, z])), FRONT);
    body.sheet([28, 56, 84].map(y => steps(-108, 108, 18).map(z => [face(z) + 10, y, z])), FRONT);
  },
  'chevy-taxi'(body, far) {
    if (far) return;
    const face = z => 36 + 0.0011 * z * z, across = steps(-119, 119, 17);
    body.dropPiecesIn(33, 67, 84, 139, -123, 123);
    for (const z of steps(-95, 95, 19)) body.bar([face(z) + 5, 85, z], [face(z) + 5, 137, z], FRONT, 4, 5);
    for (const y of steps(94, 134, 8)) body.rail(across.map(z => [face(z) + 8, y, z]), FRONT, 2.8, 4);
    body.sheet([82, 110, 140].map(y => across.map(z => [face(z) + 14, y, z])), FRONT);
  },
  'bmw-m3-e30'(body, far) {
    if (far) return;
    // the kidneys were crumpled, and behind the bars the car was open to its boot
    const bars = [99.7, 105.7, 111.7, 117.7, 123.7];
    body.dropPieces(({ triangles, low, high }) => triangles.size < 35 && low[0] > 5 && high[0] < 56 && low[1] > 94 && high[1] < 146
      && Math.abs(low[2]) < 81 && Math.abs(high[2]) < 81);
    body.drop((x, y, z) => x > 1 && x < 80 && y > 82 && y < 129 && Math.abs(z) < 33);
    body.sheet([84, 107, 130].map(y => steps(-75, 75, 15).map(z => [27, y, z])), FRONT);
    for (const way of [1, -1]) {
      for (const y of bars) body.bar([15, y, 30 * way], [20, y, 66 * way], FRONT, 2, 3);
      const rim = steps(0, 32, 1).map((i) => {
        // a rounded rectangle
        const angle = i / 32 * Math.PI * 2, c = Math.cos(angle), s = Math.sin(angle), round = v => Math.sign(v) * Math.abs(v) ** 0.5;
        return [15, 105.7 + 20 * round(s), way * 16 + 13 * round(c)];
      });
      body.rail(rim, FRONT, 4, 5, 6, true);
      body.sheet([86, 105.7, 125].map(y => steps(4, 28, 8).map(z => [18.5, y, z * way])), FRONT);
      for (const z of steps(10, 20, 5)) body.bar([18, 87, z * way], [18, 124.5, z * way], FRONT, 1.8, 3);
    }
  },
  'audi-quattro-87'(body, far) {
    audiRearBody(body, far);
    if (far) return;
    // the badge in the grille came out as a lump
    body.drop((x, y, z) => x > 25 && x < 80 && y > 99 && y < 131 && Math.abs(z) < 40);
    body.sheet([98, 115, 132].map(y => steps(-40, 40, 10).map(z => [46, y, z])), FRONT);
    for (const y of [101, 109, 117, 125]) body.bar([45, y, -38], [45, y, 38], FRONT, 2.4, 4);
    // the intake on each rear wing's shoulder was a crumple of fins: a clean slot in its place, a few
    // slats across it set back from the skin (the shoulder leans in, `skin` is its depth at height y)
    // (whatever lay behind the slot went too, so nothing shows through its back wall)
    const [x0, x1, y0, y1, deep] = [752, 920, 182, 198, 8], skin = y => 165.5 - 0.55 * (y - 182);
    const along = steps(x0, x1, 14), up = steps(y0, y1, 4);
    for (const way of [1, -1]) {
      body.dropMiddles((x, y, z) => x > x0 - 2 && x < x1 + 2 && y > y0 - 1 && y < y1 + 1 && z * way > 110
        && (z * way < skin(y) - 2.5 || x > x0 && x < x1 && y > y0 + 0.5 && y < y1 - 0.5));
      const at = (x, y, d) => [x, y, way * (skin(y) - d)];
      body.sheet(up.map(y => along.map(x => at(x, y, deep))), [0, 0, way]);
      body.sheet([0, deep].map(d => along.map(x => at(x, y1, d))), [0, -1, 0]);
      body.sheet([0, deep].map(d => along.map(x => at(x, y0, d))), [0, 1, 0]);
      body.sheet([0, deep].map(d => up.map(y => at(x0, y, d))), [1, 0, 0]);
      body.sheet([0, deep].map(d => up.map(y => at(x1, y, d))), [-1, 0, 0]);
      for (const y of [186.5, 190, 193.5]) body.bar(at(x0 + 1, y, deep - 0.3), at(x1 - 1, y, deep - 0.3), [0, 0, way], 2.2, 5, 3);
    }
  },
  gt40(body, far) {
    // scraps over the roof, a lump in the grille, its bars thin as wire
    body.dropPieces(({ triangles, low, high }) => triangles.size < 70 && low[1] > 200 && high[1] < 216 && low[0] > 540 && high[0] < 570);
    if (far) return;
    // the louvres of the rear deck, crumpled
    const deck = x => 153 - (x - 806) * 0.125;
    for (const way of [1, -1]) {
      body.dropPieces(({ low, high }) => low[0] > 807 && high[0] < 886 && low[1] > 132 && high[1] < 154 && Math.min(low[2] * way, high[2] * way) > 14 && Math.max(low[2] * way, high[2] * way) < 98);
      body.dropMiddles((x, y, z) => x > 805 && x < 882 && z * way > 22 && z * way < 98 && y > 125
        && (y < deck(x) - 1 || x > 812 && x < 874 && z * way > 26 && z * way < 93));
      body.sheet(steps(802, 886, 14).map(x => [22, 60, 98].map(z => [x, deck(x) - 8, z * way])), [0, 1, 0]);
      for (const x of steps(819, 871, 13)) body.bar([x, deck(x) - 7, 24 * way], [x, deck(x) - 7, 96 * way], [-0.5, 1, 0], 6, 5);
    }
    const lean = y => 29 + (52 - y) * 0.5;
    body.dropPiecesIn(3, 52, 12, 60, -75, 75);
    for (const y of steps(20, 52, 8)) body.bar([lean(y) + 3, y, -74], [lean(y) + 3, y, 74], FRONT, 2.6, 4);
    // the dark behind the grille and the two ducts beside it
    body.sheet([11, 25, 45, 68].map(y => steps(-108, 108, 18).map(z => [lean(y) + 13, y, z])), FRONT);
  },
  'gallardo-police'(body) {
    // the slats in the front intakes hung at all angles
    body.dropPieces(({ triangles, low, high }) => triangles.size <= 12 && low[0] > 30 && high[0] < 71 && low[1] > 15 && high[1] < 60
      && Math.min(Math.abs(low[2]), Math.abs(high[2])) > 60 && Math.max(Math.abs(low[2]), Math.abs(high[2])) < 155);
    for (const way of [1, -1]) for (let k = 0; k < 5; k++) {
      body.bar([42 + 3.7 * k, 50, way * (67 + 10 * k)], [54 + 3.5 * k, 19 + k / 2, way * (87 + 9 * k)], FRONT, 3, 3);
    }
  },
  laferrari(body, far) {
    // the scan's own door glass, a flat sheet smaller than its opening, left a dark slot round it: off, and
    // the pane is fitted to the opening as on the other side
    body.dropPieces(({ triangles, low, high }) => triangles.size < 60 && high[0] - low[0] > 150 && low[0] > 388 && high[0] < 596
      && low[1] > 128 && high[1] < 197 && Math.min(Math.abs(low[2]), Math.abs(high[2])) > 96 && Math.max(Math.abs(low[2]), Math.abs(high[2])) < 158);
    if (far) return;
    // the mirrors stood on a blade a centimetre thin poked straight into the door, pins stuck in the car:
    // the blade off, an arm of their own instead, growing out of a foot laid on the door at the window's
    // front corner and running up into the mirror's head
    body.drop((x, y, z) => x > 374 && x < 396 && y > 132 && y < 162.5 && Math.abs(z) > 144.5 && Math.abs(z) < 199.5);
    const P = body.position;
    const skin = (x, y, way) => {
      let most = 0;
      for (let k = 0; k < P.length; k += 3) {
        const z = way * P[k + 2];
        if (Math.abs(P[k] - x) < 4 && Math.abs(P[k + 1] - y) < 3 && z > 100 && z < 150) most = Math.max(most, z);
      }
      return most;
    };
    // the arm a horn: wide and flat where it grows out of the door (its root sunk in the skin), slimmer as it
    // runs out and up into the head
    for (const way of [1, -1]) {
      const a = [387, 139, skin(387, 139, way) - 6], b = [387, 141, 160], c = [388, 150, 186], d = [389, 166, 204];
      const points = [], normals = [], triangles = [], N = 14, S = 16;
      for (let i = 0; i <= S; i++) {
        const t = i / S, u = 1 - t;
        const at = [0, 1, 2].map(k => u ** 3 * a[k] + 3 * u * u * t * b[k] + 3 * u * t * t * c[k] + t ** 3 * d[k]);
        const along = [0, 1, 2].map(k => 3 * u * u * (b[k] - a[k]) + 6 * u * t * (c[k] - b[k]) + 3 * t * t * (d[k] - c[k]));
        const len = Math.hypot(...along), T = along.map(v => v / len);
        // across the car's length (x, kept square to the arm) and across that
        const X0 = [1 - T[0] * T[0], -T[0] * T[1], -T[0] * T[2]], xl = Math.hypot(...X0), X = X0.map(v => v / xl);
        const Y = [T[1] * X[2] - T[2] * X[1], T[2] * X[0] - T[0] * X[2], T[0] * X[1] - T[1] * X[0]];
        const flare = (1 - Math.min(1, t / 0.45)) ** 2, rx = 4.5 + 11 * flare, ry = 3 + 4 * flare;
        for (let j = 0; j < N; j++) {
          const angle = 2 * Math.PI * j / N, cx = Math.cos(angle), cy = Math.sin(angle);
          points.push([0, 1, 2].map(k => at[k] + X[k] * rx * cx + Y[k] * ry * cy));
          const n = [0, 1, 2].map(k => X[k] * cx / rx + Y[k] * cy / ry), nl = Math.hypot(...n);
          normals.push(n.map(v => v / nl));
          if (i) triangles.push((i - 1) * N + j, (i - 1) * N + (j + 1) % N, i * N + (j + 1) % N, (i - 1) * N + j, i * N + (j + 1) % N, i * N + j);
        }
      }
      const placed = way > 0 ? points : points.map(([x, y, z]) => [x, y, -z]), turned = way > 0 ? normals : normals.map(([x, y, z]) => [x, y, -z]);
      body.add(placed, turned, body.facing(placed, turned, triangles), true);
    }
    // under the lip of the bonnet one looked into the empty nose
    body.dropPiecesIn(96, 160, 40, 108, -72, 72);
    body.dropMiddles((x, y, z) => x > 86 && x < 137 && y > 40 && y < 91 && Math.abs(z) < 24 + (x - 80) * 0.28);
    body.sheet([[80, 66, 26], [100, 77, 32], [120, 86, 40], [146, 93, 46]].map(([x, y, half]) => steps(-1, 1, 0.25).map(k => [x, y - 7 * k * k, half * k])), [0, 1, 0]);
  },
  'mclaren-f1-gtr'(body, far) {
    // the tail as the road-going GTR's (mclarenRear.ts)
    mclarenRearBody(body, far);
    // the scan's tow hook under the pipes, a rod out past the tail on a bracket under the floor: off
    body.dropPiecesIn(905, 1010, 20, 60, -16, 16);
    // over the door windows the scan's glass stopped short of the frame's groove, its crumpled lip left
    // between them in wedges: the lip off, and the glass (see fitGlass's PROFILES) goes up to the groove
    // (its slanted ends as the window's, in body height: the drawing's is from the ground, 10 lower)
    const front = y => 352 + (y + 10 - 155) * 102 / 67, back = y => 603 - (y + 10 - 155) * 42 / 67;
    body.filter((a, b, c) => { const [x, y, z] = [0, 1, 2].map(k => (a[k] + b[k] + c[k]) / 3); return !(Math.abs(z) > 85 && y > 205 && y < 224.5 && x > front(y) - 1 && x < back(y) + 1); });
    // and over the pillar behind the door, where both windows' cuts went through that lip in steps: a
    // smooth skin as the scan's runs there (how far out it stands at its back and front, by height)
    const pillar = [[198, 134, 128], [202, 129, 124], [206, 124, 119], [210, 118, 113], [214, 112.5, 106], [218, 107, 101], [222, 101, 91], [226, 97, 74], [228, 96, 62]];
    const out = (x, y) => {
      const k = Math.max(0, pillar.findIndex(([h]) => h >= y) - 1), [h0, a0, b0] = pillar[k], [h1, a1, b1] = pillar[k + 1], t = Math.min(1, Math.max(0, (y - h0) / (h1 - h0)));
      const [a, b] = [a0 + t * (a1 - a0), b0 + t * (b1 - b0)];
      return a + (b - a) * (x - 560) / 72;
    };
    body.filter((a, b, c) => { const [x, y, z] = [0, 1, 2].map(k => (a[k] + b[k] + c[k]) / 3); return !(Math.abs(z) > 85 && y > 199 && y < 223 && x > 556 && x < 640); });
    for (const side of [1, -1]) body.sheet(steps(198, 224, 2.6).map(y => steps(552, 644, 4).map(x => [x, y, side * out(x, y)])), [0, 0, side]);
  },
  'datsun-280zx-turbo'(body) {
    // a slot cut right through the pillar behind the door
    for (const way of [1, -1]) {
      body.dropPieces(({ low, high }) => low[0] > 639 && high[0] < 663 && low[1] > 167 && high[1] < 233 && Math.min(low[2] * way, high[2] * way) > 110);
      body.sheet([[168, 148], [185, 141], [200, 133.5], [216, 125.5], [232, 117.5]].map(([y, z]) => [640, 662].map(x => [x, y, way * (z - 0.3)])), [0, 0, way]);
    }
  },
  vaz2108: timeMachineBody,
  'vw-bug'(body) {
    body.dropPieces(({ triangles, low }) => triangles.size <= 6 && Math.abs(low[2]) > 170 || triangles.size <= 6 && low[2] < -170);
  },
  'vw-passat-b3'(body) {
    // the boot's end panel was dented round its lamps, and open right through under them
    body.even((x, y, z) => x > 945 && y > 127 && y < 167 && Math.abs(z) < 165, 0, 8);
    body.even((x, y, z) => x > 945 && y > 170 && y < 216 && Math.abs(z) < 165, 0, 8);
    body.sheet([117, 123, 130].map(y => steps(-152, 152, 19).map(z => [960, y, z])), [1, 0, 0]);
    // the scan has no floor at all: from below one looked into the cabin. A flat floor just above the
    // sills' lower edge, nose to tail between the wheels and between the arches out to the sills
    const FLOOR = 20, down = [0, -1, 0];
    body.sheet(steps(70, 880, 30).map(x => steps(-112, 112, 28).map(z => [x, FLOOR, z])), down);
    for (const side of [1, -1]) body.sheet(steps(290, 700, 41).map(x => [112, 150, 188].map(z => [x, FLOOR, side * z])), down);
  },
  optimus(body, far) {
    // the two stacks behind the cab were short crooked stubs: out, straight pipes put in as fittings
    // (optimusParts; the far model has no fittings and keeps the scan's)
    if (!far) body.dropPieces(({ low, high, triangles }) => triangles.size < 300 && low[0] > 320 && high[0] < 375 && low[1] > 330 && high[1] < 460 && Math.min(Math.abs(low[2]), Math.abs(high[2])) > 120 && Math.max(Math.abs(low[2]), Math.abs(high[2])) < 170);
    // a crumpled wheel left in the scan under the front wing, where the game's own wheel turns
    body.filter((a, b, c) => { const [x, y, z] = [0, 1, 2].map(k => (a[k] + b[k] + c[k]) / 3); return !(Math.hypot(x - 141, y - 64) < 66 && Math.abs(z) > 60); });
    // and scraps of it round the arch: cleared, with no arch put in (the wing ends in its own lip)
    body.clearWells(1.5, w => w.x < 300, 0.3);
  },
  'ford-31'(body, far) {
    // the boot was a box: rounded off like a roadster's tail, its corners round seen from above and
    // its back falling away in one curve from the deck to the bottom
    if (!far) body.subdivide((x, y) => x > 815 && y > 35, 10);
    const [cx, cz, round] = [930, 90, 70];
    body.reshape((x, y, z) => {
      const dz = Math.abs(z) - cz, dx = x - cx, far = Math.hypot(dx, dz);
      if (dx <= 0 || dz <= 0 || y < 40 || Math.abs(z) > 166 || far <= round) return null;
      return [cx + dx * round / far, y, Math.sign(z) * (cz + dz * round / far)];
    });
    const [ex, ey, a, b] = [820, 45, 182, 190];
    body.reshape((x, y, z) => {
      const reach = Math.hypot((x - ex) / a, (y - ey) / b);
      if (x <= ex || y <= ey || reach <= 1) return null;
      return [ex + (x - ex) / reach, ey + (y - ey) / reach, z];
    });
  },
  'mustang-2018'(body, far) {
    // the rear was lumpy all over: evened, and its four crumpled pipes made round
    body.even((x, y, z) => x > 930 && y > 58 && y < 178 && Math.abs(z) < 168, 0, 3);
    const pipes = [97, 127, -97, -127], around = far ? 10 : 24;
    body.filter((a, b, c) => { const [x, y, z] = [0, 1, 2].map(k => (a[k] + b[k] + c[k]) / 3); return !(x > 950 && pipes.some(p => Math.hypot(z - p, y - 41) < 12.5)); });
    for (const p of pipes) {
      const tube = r => new THREE.CylinderGeometry(r, r, 34, around, 1, true).rotateZ(Math.PI / 2).translate(966, 41, p).toNonIndexed();
      body.addGeometry(tube(9.5));
      body.addGeometry(inward(tube(8.2)));
      body.addGeometry(new THREE.RingGeometry(8.2, 9.5, around).rotateY(Math.PI / 2).translate(983, 41, p).toNonIndexed());
    }
    if (far) return;
    // under the front bumper the car was open right through: a grille across it
    const depth = z => 50 + 0.0012 * z * z, across = steps(-165, 165, 15);
    body.sheet([40, 55, 70].map(y => across.map(z => [depth(z), y, z])), FRONT);
    for (const z of steps(-160, 160, 10)) body.bar([depth(z) - 1.5, 41, z], [depth(z) - 1.5, 69, z], FRONT, 1.6, 1.6, 3);
    for (const y of [48, 55, 62]) body.rail(across.map(z => [depth(z) - 1.5, y, z]), FRONT, 1.6, 1.6, 3);
  },
  'mustang-65'(body) {
    // the front bumper's blade was lumpy across the middle: its section as at its ends (z ±120)
    // carried straight across along its own plan curve, from end to end
    const plan = [[0, 0], [30, 2], [60, 6], [90, 11], [110, 15], [120, 17]];
    const front = z => {
      const a = Math.min(Math.abs(z), 120), k = plan.findIndex(([at]) => at >= a), [z1, x1] = plan[k], [z0, x0] = plan[Math.max(0, k - 1)];
      return z1 === z0 ? x1 : x0 + (x1 - x0) * (a - z0) / (z1 - z0);
    };
    body.drop((x, y, z) => Math.abs(z) < 121 && y > 62 && y < 89 && x < front(z) + 32);
    const across = steps(-120, 120, 10);
    // from the top, where the grille's lip meets it, down to its front, then under it back to the valance
    const upper = [[18, 88], [8, 84], [4, 81], [1, 78], [0, 75]], lower = [[0, 75], [2, 72], [4, 69], [8, 66], [20, 64], [32, 63]];
    body.sheet(upper.map(([dx, y]) => across.map(z => [front(z) + dx, y, z])), [-1, 0.4, 0]);
    body.sheet(lower.map(([dx, y]) => across.map(z => [front(z) + dx, y, z])), [-1, -0.6, 0]);
    // the valance under the bumper was crumpled: evened out (the
    // round lamps in the valance go in after, with the headlamps)
    for (const side of [1, -1]) {
      body.even((x, y, z) => x < 75 && y > 24 && y < 58 && z * side > 100 && z * side < 168, 0);
    }
    // the tail: its bumper was bowed and wavy, rising towards its ends: a prism in its place, one
    // section (the scan's at the middle) carried straight across and wrapped round the corners, its
    // ends closed. Its top tucks under the lamp panel, its foot behind the valance.
    const section = [[983, 119], [985, 116], [986, 111], [991, 106.5], [995, 102], [996.5, 97], [995, 93], [993, 90], [988, 84.5], [983, 81], [977, 79], [972, 78]];
    const wrap = z => { const a = Math.abs(z) - 150; return a > 0 ? -22 * (a / 32) ** 2 : 0; }, end = 182;
    body.drop((x, y, z) => Math.abs(z) < end + 2 && y > 77 && y < 118 && x > 976 + wrap(Math.min(Math.abs(z), end)));
    const along = [-end, -178, -174, -170, -165, -160, ...steps(-150, 150, 15), 160, 165, 170, 174, 178, end];
    body.sheet(section.map(([x, y]) => along.map(z => [x + wrap(z), y, z])), [1, 0, 0]);
    for (const side of [1, -1]) body.sheet([section, section.map(([, y]) => [972, y])].map(row => row.map(([x, y]) => [x + wrap(end), y, side * end])), [0, 0, side]);
    // the lamp panel above it was crooked: evened; the pipes under it were crumpled, round ones in their place
    body.even((x, y, z) => x > 930 && y > 122 && y < 165 && Math.abs(z) < 165, 0, 3);
    body.filter((a, b, c) => { const [x, y, z] = [0, 1, 2].map(k => (a[k] + b[k] + c[k]) / 3); return !(x > 950 && Math.hypot(Math.abs(z) - 123, y - 74) < 13); });
    for (const p of [123, -123]) {
      const around = 16, tube = r => new THREE.CylinderGeometry(r, r, 30, around, 1, true).rotateZ(Math.PI / 2).translate(975, 74, p).toNonIndexed();
      body.addGeometry(tube(10));
      body.addGeometry(inward(tube(8.6)));
      body.addGeometry(new THREE.RingGeometry(8.6, 10, around).rotateY(Math.PI / 2).translate(990, 74, p).toNonIndexed());
    }
  },
  'supra-82'(body, far) {
    body.dropPiecesIn(120, 150, -1, 30, 140, 185);
    // the louvres over the rear window were a crumpled washboard: all of it off (its flat base and its
    // mounts at the roof too), and clean slats in its place going down towards the tail, its sides closed
    body.dropPiecesIn(700, 965, 170, 270, -120, 120);
    // (thin slats on the hatch, each a sharp tooth: up at 45 degrees, straight down at its back, then
    // flat along the hatch to the next; the hatch is crowned across and falls off at the tail)
    const bed = x => 235 - 0.2875 * (x - 788), [x0, x1, half, count] = [752, 962, 112, 12], pitch = (x1 - x0) / count;
    const hatch = (x, z) => bed(x) - 3.6 - 0.0004 * z * z - 0.09 * Math.max(0, x - 915);
    // (only as high as the washboard stood: the roof's corner over the pillar is higher and stays)
    body.filter((a, b, c) => { const [x, y, z] = [0, 1, 2].map(k => (a[k] + b[k] + c[k]) / 3); return !(x > x0 - 4 && x < x1 + 4 && Math.abs(z) < half + 6 && y > hatch(x, z) + 0.2 && y < hatch(x, z) + 12); });
    const [LOW, TIP] = [0.3, 3], across = steps(-half, half, 16);
    // (the run of the 45-degree face: it climbs as far as it goes, the hatch falling away under it)
    const run = (TIP - LOW) / (1 + 0.2875);
    const profile = [[x0, -0.5]];
    for (let k = 0; k < count; k++) { const a = x0 + k * pitch, b = a + run; profile.push([a, LOW], [b, TIP], [b, LOW]); }
    profile.push([x1, -0.5]);
    for (let p = 0; p + 1 < profile.length; p++) {
      const [[xa, ya], [xb, yb]] = [profile[p], profile[p + 1]];
      // a slat's face looks up, its sharp back and the end at the tail look back, the first end at the roof
      const out = xa === xb ? [p === 0 ? -1 : 1, 0, 0] : [0, 1, 0];
      body.sheet(across.map(z => [[xa, hatch(xa, z) + ya, z], [xb, hatch(xb, z) + yb, z]]), out);
    }
    for (const side of [1, -1]) { const z = side * half; body.sheet([profile.map(([x, y]) => [x, hatch(x, z) + y, z]), profile.map(([x]) => [x, hatch(x, z) - 0.5, z])], [0, 0, side]); }
    // the side the car is mirrored from has a slit along the roof's edge over the rear side window, behind
    // the pillar: skin across it, as the other side has it
    for (const side of [1, -1]) body.sheet([244, 247, 250, 253, 256].map(y => steps(654, 692, 6.3).map(x => [x, y, side * ((y <= 250 ? 117.5 : 117.5 - 1.6 * (y - 250)) - 0.4)])), [0, 0, side]);
    if (far) return;
    // between the headlamps and under the bumper hung crooked wires: straight bars
    body.drop((x, y, z) => x < 40 && y > 89 && y < 111.5 && Math.abs(z) < 84);
    body.sheet([87, 100, 113].map(y => steps(-85, 85, 17).map(z => [29, y, z])), FRONT);
    for (const y of [94, 100, 106]) body.bar([28, y, -83.5], [28, y, 83.5], FRONT, 3, 4);
    body.dropPiecesIn(29, 62, 36.5, 58, -98, 98);
    body.sheet([33, 47, 61].map(y => steps(-94, 94, 23.5).map(z => [48, y, z])), FRONT);
    for (const y of [39, 44.5, 50, 55.5]) body.bar([47, y, -93], [47, y, 93], FRONT, 2.6, 4);
  },
};
