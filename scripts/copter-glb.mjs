// The Hunter's model, cut out of a generated sculpture (docs/copter.glb: one mesh in 74 loose
// pieces, no picture, no material) into the parts its rig moves: the hull and its three landing
// legs (they fold up in flight). The sculpture's rotors were melted junk in the two ring bays:
// they are left out, and the game builds its own (two three-bladed rotors one over the other in
// each ring) at the points the cut gives.
//   node scripts/copter-glb.mjs
// writes public/models/mech/copter.glb, in metres, nose along +z, +x its left, the ground under
// the wheels at y 0 and the origin under the hull's pitch and roll pivot.
// Each triangle gets a flat fill and a kind (paint, chrome, glow) as sculpture.mjs's cuts do: the
// blue steel armour, chrome fittings, dark guns and legs, dark amber glass.
import { readAccessor, readGlb } from './glb.mjs';
import { refineSkin } from './copter-skin.mjs';
import { KIND, writeParts } from './sculpture.mjs';

const SOURCE = 'docs/copter.glb';
const OUT = 'public/models/mech/copter.glb';
const MARK = 'copter cut 5';
// the sculpture is 0.918 long: about 20 m
const SCALE = 22;

// ---- the sculpture, turned by its node into y up, the nose toward -x ----
const glb = readGlb(SOURCE);
const { json } = glb;
const prim = json.meshes[0].primitives[0];
const raw = readAccessor(glb, prim.attributes.POSITION);
const count = raw.length / 3;
if (count !== 19697) throw new Error(`${SOURCE} is not the sculpture this script was written for (${count} vertices)`);
const node = json.nodes.find((n) => n.mesh === 0);
const rawNormals = readAccessor(glb, prim.attributes.NORMAL);
const index = readAccessor(glb, prim.indices);
// the parent node turns it +90° about x: (x, y, z) → (x, −z, y)
const pos = new Float64Array(raw.length), nor = new Float64Array(raw.length);
for (let i = 0; i < count; i++) {
  const p = [0, 1, 2].map((c) => raw[i * 3 + c] * node.scale[c] + node.translation[c]);
  pos.set([p[0], -p[2], p[1]], i * 3);
  const n = [0, 1, 2].map((c) => rawNormals[i * 3 + c]);
  const l = Math.hypot(...n) || 1;
  nor.set([n[0] / l, -n[2] / l, n[1] / l], i * 3);
}

// ---- its loose pieces, numbered from the highest top down ----
const parent = new Int32Array(count).map((_, i) => i);
const find = (a) => { while (parent[a] !== a) { parent[a] = parent[parent[a]]; a = parent[a]; } return a; };
const join = (a, b) => { a = find(a); b = find(b); if (a !== b) parent[a] = b; };
const weld = new Map();
for (let i = 0; i < count; i++) {
  const key = `${raw[i * 3]},${raw[i * 3 + 1]},${raw[i * 3 + 2]}`;
  if (weld.has(key)) join(i, weld.get(key)); else weld.set(key, i);
}
for (let t = 0; t < index.length; t += 3) { join(index[t], index[t + 1]); join(index[t], index[t + 2]); }
const top = new Map();
for (let t = 0; t < index.length; t++) {
  const r = find(index[t]);
  top.set(r, Math.max(top.get(r) ?? -Infinity, pos[index[t] * 3 + 1]));
}
const order = [...top.keys()].sort((a, b) => top.get(b) - top.get(a));
if (order.length !== 74) throw new Error(`expected 74 pieces, found ${order.length}`);
const rank = new Map(order.map((r, k) => [r, k]));
const trianglesOf = new Map();
for (let t = 0; t < index.length; t += 3) {
  const k = rank.get(find(index[t]));
  (trianglesOf.get(k) ?? trianglesOf.set(k, []).get(k)).push(t);
}
const verticesOf = (k) => [...new Set(trianglesOf.get(k).flatMap((t) => [index[t], index[t + 1], index[t + 2]]))];
const s = { pos, nor, index, trianglesOf, verticesOf };

const bounds = (pieces) => {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const k of [pieces].flat()) for (const v of verticesOf(k)) for (let c = 0; c < 3; c++) {
    min[c] = Math.min(min[c], pos[v * 3 + c]);
    max[c] = Math.max(max[c], pos[v * 3 + c]);
  }
  return [min, max];
};
const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const ALL = range(0, 73);
const zOf = (k) => { const [min, max] = bounds(k); return (min[2] + max[2]) / 2; };

// ---- the pieces (the sculpture's −x is the nose, +z one side) ----
// the hull, wings, rings, fins and the tail's nozzle are piece 0
const HULL = 0;
// the rotors' melted blades and hubs, each inside a ring (starting less than a third of its
// radius off its axis); the plates on the rings' walls and the brackets outside them stay
const JUNK = [11, 12, 14, 15, 18, 19, 20, 21, 22, 25, 26];
// the landing legs: the nose leg (its strut, fork, two wheels and drag brace) and a main leg
// under each wing root (strut, brace, door, wheel)
const NOSE_LEG = [57, 60, 63, 64, 69, 70, 73];
const MAIN_LEGS = [53, 54, 55, 56, 58, 59, 61, 62, 65, 66, 67, 68, 71, 72];
const WHEELS = [67, 68, 69, 70];
// the two cannons in the nose's cheeks: the lasers come out of their muzzles
const CHEEK_GUNS = [42, 43];
// the small guns and sensors round the nose: dark metal too
const NOSE_GUNS = [40, 41, 45, 46, 47, 48, 49, 52];
// the sensor in the nose's tip (a flat square on top): dark glass with the canopy
const SENSOR = 38;
// the pylons, a pair under each wing root: a rocket hangs under each
const PYLONS = [31, 32, 33, 34];
// the nozzle in the tail
const NOZZLE = 35;
// Paired plates and brackets on the rotor rings, gun housings and tail nozzle.
const CHROME = new Set([16, 17, 23, 24, 29, 30, ...CHEEK_GUNS, NOZZLE]);
const legs = new Set([...NOSE_LEG, ...MAIN_LEGS]);
const BODY = ALL.filter((k) => !JUNK.includes(k) && !legs.has(k));
const leftMain = MAIN_LEGS.filter((k) => zOf(k) > 0);
const rightMain = MAIN_LEGS.filter((k) => zOf(k) < 0);

// ---- the rings: their axis and size, measured on the hull's wall ----
const [hullMin, hullMax] = bounds(HULL);
const GROUND = bounds(ALL)[0][1];
// Keep the airframe datum independent of the rotor sockets. The largest common
// circle through the two blade planes is 0.418 m aft of it and 6.745 m outboard.
const HULL_X = -0.1023;
const RING = { x: HULL_X + 0.418 / SCALE, z: 6.745 / SCALE };
const ringWall = (() => {
  let inner = Infinity, low = Infinity, high = -Infinity;
  for (const v of verticesOf(HULL)) {
    const d = Math.hypot(pos[v * 3] - RING.x, Math.abs(pos[v * 3 + 2]) - RING.z);
    if (d < 0.11) { low = Math.min(low, pos[v * 3 + 1]); high = Math.max(high, pos[v * 3 + 1]); }
    if (d > 0.05 && d < 0.11) inner = Math.min(inner, d);
  }
  return { inner, low, high };
})();
// At both blade heights the narrowest part of the bore is 1.91 m from the axis.
const BLADE = 1.85 / SCALE;

// ---- the canopy: three panes in a row on each flank and three over the top, each the whole
// floor of its frame. A pane's floor is a few facets bent a little against one another; the frame
// round it rises steeply. So each grows from the hull's triangles at its middle over neighbours
// within 25° of each other (the middle top one is flat: within 2.5°), and stops at the rim.
// [x, y, z] of the middles (the right flank mirrors the left), and the facing there ----
const PANES = [
  // the flanks, nose to tail
  ...[1, -1].flatMap((side) => [
    { at: [-0.361, 0.009, 0.022 * side], n: [-0.17, 0.23, 0.96 * side] },
    { at: [-0.324, 0.022, 0.024 * side], n: [-0.12, 0.18, 0.98 * side] },
    { at: [-0.268, 0.040, 0.024 * side], n: [-0.06, 0.25, 0.97 * side] },
  ]),
  // the top: the windscreen (two coincident halves), the middle, the rear
  { at: [-0.368, 0.022, 0], n: [-0.64, 0.77, 0], twins: true },
  { at: [-0.327, 0.045, 0], n: [-0.33, 0.95, 0], flat: true },
  { at: [-0.268, 0.056, 0], n: [-0.16, 0.99, 0] },
];
// the windscreen's glass is a loose plate of its own laid just over the hull's (piece 13)
const WINDSCREEN = 13;
const glass = new Set();
{
  const ids = new Int32Array(count);
  const first = new Map();
  for (let i = 0; i < count; i++) {
    const key = `${raw[i * 3]},${raw[i * 3 + 1]},${raw[i * 3 + 2]}`;
    if (!first.has(key)) first.set(key, i);
    ids[i] = first.get(key);
  }
  const P = (v) => [pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]];
  const hull = trianglesOf.get(HULL);
  const face = new Map();
  for (const t of hull) {
    const [a, b, c] = [0, 1, 2].map((k) => P(index[t + k]));
    const u = a.map((x, i) => b[i] - x), w = a.map((x, i) => c[i] - x);
    const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
    const l = Math.hypot(...n) || 1;
    face.set(t, { n: n.map((x) => x / l), mid: [0, 1, 2].map((i) => (a[i] + b[i] + c[i]) / 3) });
  }
  const edges = new Map();
  for (const t of hull) for (let k = 0; k < 3; k++) {
    const a = ids[index[t + k]], b = ids[index[t + (k + 1) % 3]];
    const e = a < b ? `${a}_${b}` : `${b}_${a}`;
    (edges.get(e) ?? edges.set(e, []).get(e)).push(t);
  }
  const next = new Map(hull.map((t) => [t, []]));
  for (const list of edges.values()) if (list.length === 2) { next.get(list[0]).push(list[1]); next.get(list[1]).push(list[0]); }
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  for (const pane of PANES) {
    const limit = pane.flat ? 0.999 : 0.9;
    // the triangle facing so nearest the middle; the windscreen's two coincident halves, both
    const near = (t) => Math.hypot(...face.get(t).mid.map((v, i) => v - pane.at[i]));
    const facing = hull.filter((t) => dot(face.get(t).n, pane.n) > 0.97).sort((a, b) => near(a) - near(b));
    const seeds = pane.twins ? facing.filter((t) => near(t) < 0.012) : facing.slice(0, 1);
    if (!seeds.length || near(seeds[0]) > 0.015) throw new Error(`no canopy pane at ${pane.at}`);
    const run = [...seeds], seen = new Set(run);
    for (let q = 0; q < run.length; q++) for (const o of next.get(run[q])) {
      if (seen.has(o) || dot(face.get(o).n, face.get(run[q]).n) < limit) continue;
      seen.add(o); run.push(o);
    }
    // (a pane that ran out past its frame would take the hull's skin with it)
    if (run.length > 12) throw new Error(`the canopy pane at ${pane.at} ran out of its frame (${run.length} triangles)`);
    for (const t of run) glass.add(t);
  }
}
// ---- the fills: sRGB tones, each triangle one ----
const TONES = [
  [0x3e, 0x46, 0x60].map(c => c / 255), // 0 tracked tank's main armour
  [0x4c, 0x52, 0x66].map(c => c / 255), // 1 lighter steel fittings
  [0x22, 0x24, 0x2d].map(c => c / 255), // 2 guns, legs, struts
  [0.20, 0.11, 0.07], // 3 the canopy: dark amber glass
  [0.08, 0.08, 0.085], // 4 tyres
  [0.80, 0.82, 0.85], // 5 chrome
];
const fill = new Map();
for (const k of ALL) for (const t of trianglesOf.get(k)) {
  const tone = k === HULL ? (glass.has(t) ? 3 : 0)
    : k === SENSOR || k === WINDSCREEN ? 3 : WHEELS.includes(k) ? 4
      : CHROME.has(k) ? 5
        : legs.has(k) || NOSE_GUNS.includes(k) ? 2 : 1;
  fill.set(t, { tone, colour: TONES[tone], area: 1 });
}
const fills = { fill, tones: TONES };
const kindOf = (_part, f) => [f.tone === 5 ? KIND.chrome : KIND.paint, f.tone];

// ---- the frames: the sculpture turned so the nose is +z (x → −z, z → x) ----
const turned = (origin) => ({ origin, axes: [[0, 0, 1], [0, 1, 0], [-1, 0, 0]] });
const hullFrame = turned([HULL_X, GROUND, 0]);
const legFrame = (pieces) => {
  const [min, max] = bounds(pieces);
  return turned([(min[0] + max[0]) / 2, max[1], (min[2] + max[2]) / 2]);
};
const tip = (k, end = 'front') => {
  const [min, max] = bounds(k);
  return [end === 'front' ? min[0] : max[0], (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
};
const below = (k) => { const [min, max] = bounds(k); return [(min[0] + max[0]) / 2, min[1], (min[2] + max[2]) / 2]; };
const side = (k) => (zOf(k) > 0 ? 'left' : 'right');
const ringMid = (ringWall.low + ringWall.high) / 2;
const points = {
  'rotor-left': [RING.x, ringMid, RING.z],
  'rotor-right': [RING.x, ringMid, -RING.z],
  nozzle: tip(NOZZLE, 'back'),
};
for (const k of CHEEK_GUNS) points[`laser-${side(k)}`] = tip(k);
// the pylons: the inner and outer of each pair
for (const k of PYLONS) points[`pylon-${side(k)}-${Math.abs(zOf(k)) < 0.15 ? 'in' : 'out'}`] = below(k);

const parts = [
  { name: 'hull', pieces: BODY, frame: hullFrame, points },
  { name: 'leg-nose', pieces: NOSE_LEG, frame: legFrame(NOSE_LEG) },
  { name: 'leg-left', pieces: leftMain, frame: legFrame(leftMain) },
  { name: 'leg-right', pieces: rightMain, frame: legFrame(rightMain) },
];
// where each leg hangs off the hull
for (const part of parts.slice(1)) points[`mount-${part.name}`] = part.frame.origin;

const unit = (v) => +(v * SCALE).toFixed(4);
const hullFaces = BODY.reduce((sum, k) => sum + trianglesOf.get(k).length, 0);
const refined = refineSkin(s, HULL, fills, hullFaces);
await writeParts(OUT, refined, parts, {
  scale: SCALE, generator: 'scripts/copter-glb.mjs', name: 'copter',
  fills, kindOf,
  extras: {
    cut: MARK, scale: SCALE,
    // nose to tail, ring tip to ring tip, the fins' tops off the ground (m)
    length: unit(hullMax[0] - hullMin[0]),
    width: unit(hullMax[2] - hullMin[2]),
    height: unit(hullMax[1] - GROUND),
    // the hull's belly off the ground with the legs down
    belly: unit(hullMin[1] - GROUND),
    rotor: {
      // a blade's reach, the ring's inner wall, the wall's bottom and top off the ground
      blade: unit(BLADE), wall: unit(ringWall.inner), low: unit(ringWall.low - GROUND), high: unit(ringWall.high - GROUND),
    },
  },
});
// writeParts reads the frames' axes as columns of a turn: check the nose came out ahead
const nose = hullFrame.axes.map((a) => a[0] * (hullMin[0] - HULL_X));
if (nose[2] <= 0) throw new Error('the nose is not ahead');
console.log('ring wall', ringWall, 'canopy triangles', glass.size);
