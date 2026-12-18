// The time machine's bare body: the scan came with its wires, boxes and pipes melted into shapeless
// lumps. All of that goes; what stays is the car itself, its better side on both sides, with round
// wheel arches and nothing torn. The new equipment is timeMachine.ts. Units as in repairs.mjs.
import * as THREE from 'three';
import { smoothNormals } from '../smooth-normals.mjs';
import { SCREEN_TOP_BOW, timeMachineScreenEdge } from './windows.ts';

const steps = (from, to, count) => Array.from({ length: count + 1 }, (_, i) => from + (to - from) * i / count);

/** The inner edge of each wheel arch from the front end round to the rear one: along the car, height. */
const arches = [
  [[107, 14], [112, 38], [121, 61], [138, 89], [163, 111], [189, 121.5], [213, 124.5], [239, 121], [261, 112], [279, 96], [292, 75], [299, 52], [302, 16]],
  [[654, 14], [657, 44], [665, 74], [680, 100], [703, 117], [725, 123], [747, 125], [771, 122.5], [797, 112], [817, 93], [829, 69], [835, 41]],
];
/** across a flare: how far out from that edge, and how far out from the middle of the car (the last sits on the panel) */
const profile = [[0, 192], [0, 213], [1.5, 215], [9, 214.6], [16, 211], [21, 205]], SPREAD = 27;

const curveOf = outline => new THREE.CatmullRomCurve3(outline.map(([x, y]) => new THREE.Vector3(x, y, 0)), false, 'centripetal');

/** Whether a point is on the scan's own flare: angular, and to go from under the new one. */
function onOldFlare() {
  const edges = arches.map(outline => curveOf(outline).getSpacedPoints(60));
  return (x, y, z) => Math.abs(z) > 176 && edges.some((edge) => {
    let best = Infinity, out = 0;
    edge.forEach((p, i) => {
      const d = Math.hypot(x - p.x, y - p.y);
      if (d >= best) return;
      const a = edge[Math.max(0, i - 1)], b = edge[Math.min(edge.length - 1, i + 1)];
      best = d;
      out = (p.y - y) * (b.x - a.x) + (x - p.x) * (b.y - a.y) > 0 ? -1 : 1;
    });
    // outwards up to where the new flare meets the panel, inwards only the lip
    return best < (out > 0 ? SPREAD - 3 : 5);
  });
}

function flare(body, outline, side) {
  const curve = curveOf(outline);
  const count = 20, rows = [];
  for (const t of steps(0, 1, count)) {
    const p = curve.getPoint(t), along = curve.getTangent(t);
    // the arch is walked from the nose over the top: outwards is to the left of the way
    const out = [-along.y, along.x], at = d => [p.x + out[0] * d, p.y + out[1] * d];
    const [x, y] = at(SPREAD), panel = Math.abs(body.flank(x, y, side));
    const edge = Number.isFinite(panel) && panel > 150 ? Math.min(panel, 203) - 1.5 : 180;
    // the flare fades towards its feet, or it ended in a block like a mudguard
    const fade = 17 * Math.max(0, (58 - p.y) / 44) ** 1.5;
    rows.push([...profile.map(([d, z]) => [...at(d), side * (z - fade)]), [x, y, side * edge]]);
  }
  return rows;
}

/** The vents' backs in the rear quarters: the opening's bottom and top edge, front to rear. */
const quarter = { x: [684, 880], bottom: 171, top: x => 240.5 - (x - 686) * 0.2634 };

export function timeMachineBody(body) {
  body.keepLargest();
  body.dropPicture();
  body.mirror(-1);
  // scraps of gear left in the rear quarters
  body.drop((x, y, z) => x > 685.5 && x < 892 && y > 170.5 && y < 241 && Math.abs(z) > 117 && Math.abs(z) < 198.5
    && y < quarter.top(x) + 3);
  // a crumpled sheet stood behind the radiator grille
  const recess = ([x, y, z]) => x > 26 && x < 78 && y > 91 && y < 141.5 && Math.abs(z) < 88;
  body.filter((a, b, c) => !([a, b, c].every(recess) && Math.max(a[1], b[1], c[1]) > 101));
  body.shade(34);
  // the panels are even to a millimetre or two, but their long thin triangles caught the light in patches
  smoothNormals(body.position, body.index, body.normal);

  const front = steps(-87, 87, 8);
  body.sheet([[95, 46], [118, 55], [143, 66]].map(([y, x]) => front.map(z => [x, y, z])), [-1, 0, 0]);
  for (const side of [1, -1]) {
    const along = steps(...quarter.x, 8);
    body.sheet([
      along.map(x => [x, quarter.bottom - 2, side * 177]),
      along.map(x => [x, quarter.bottom + 1, side * 163]),
      along.map(x => [x, quarter.top(x) + 2, side * (125 + (x - 684) * 0.115)]),
    ], [0, 0, side]);
  }
  // measured on the panels before the old flares go
  const flares = [1, -1].flatMap(side => arches.map(outline => [flare(body, outline, side), side]));
  body.drop(onOldFlare());
  for (const [rows, side] of flares) body.ribbon(rows, side);
  // the wheel housings were open to the other side of the car
  for (const side of [1, -1]) for (const outline of arches) {
    const ring = z => outline.map(([x, y]) => [x, y + 0.8, side * z]), middle = outline.map(([x]) => [x, 16, side * 112]);
    const out = [0, 0, side];
    body.sheet([ring(112), middle], out);
    body.sheet([ring(112), ring(197)], [0, -1, 0]);
  }

  const local = (v, k) => (v - body.node.translation[k]) / body.node.scale[k];
  const edge = timeMachineScreenEdge().map(p => p.map(local)).map(([x, y, z]) => [(x - body.low[0]) * 1000 / body.size, (y - body.low[1]) * 1000 / body.size, (z - body.middle) * 1000 / body.size]);
  // the roof's front edge bows forward over the windscreen's top as the glass does, between the
  // pillars, and the roof behind it eases back into its own shape
  const topY = Math.max(...edge.map(p => p[1])), topEdge = edge.filter(p => p[1] > topY - 0.5);
  const topX = Math.min(...topEdge.map(p => p[0])), topHalf = Math.max(...topEdge.map(p => Math.abs(p[2])));
  const bow = SCREEN_TOP_BOW * 1000 / body.size;
  body.reshape((x, y, z) => {
    if (y < topY - 14 || Math.abs(z) >= topHalf || x > topX + 90) return null;
    const ease = Math.min(1, Math.max(0, (topX + 90 - x) / 70));
    return [x - bow * (1 - (z / topHalf) ** 2) * ease * ease * (3 - 2 * ease), y, z];
  });

  // (no seal laid round the windscreen: the glass is fitted into the body's own frame, edge to edge)

  // wheels alike on both sides, in the middle of their arches and a little smaller than them
  const { scale, translation } = body.node, unit = body.size * scale[0] / 1000;
  const place = (value, axis) => (axis === 2 ? body.middle : body.low[axis]) * scale[axis] + translation[axis] + value * unit;
  for (const wheel of body.glb.json.scenes[0].extras.wheelMounts) {
    const floor = place(-27.3, 1);
    Object.assign(wheel, {
      x: place(wheel.x < 0 ? 208 : 745, 0), y: floor + 72 * unit, r: 72 * unit,
      face: place(wheel.side * 210, 2), width: 52 * unit,
    });
  }
}
