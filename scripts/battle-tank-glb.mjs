// The battle tank's model, cut out of a generated sculpture (docs/tank.glb, one mesh in 194 loose
// pieces) into the parts its rig moves: the hull, the turret, the cannon (to pitch) and the remote
// machine gun on the roof (to pitch). The running gear is left out: the road wheels, the idler,
// the drive sprocket and the track links. The game builds its own after the sculpture's (asset
// extras.gear: where each wheel stands, its size and colours, the track's loop and links), so the
// wheels can turn and the tracks run.
//   node scripts/battle-tank-glb.mjs
// writes public/models/mech/battle-tank.glb. Each part is in its own frame, in the tank's model
// units (the game scales the whole tank by BATTLE_TANK_SCALE), the ground at y 0 under the hull;
// the points the rig hangs things on are empty child nodes. Fills and kinds as sculpture.mjs's.
import { frameOf, KIND, readSculpture, fillsOf, V, writeParts } from './sculpture.mjs';

const SOURCE = 'docs/tank.glb';
const OUT = 'public/models/mech/battle-tank.glb';
const MARK = 'battle tank cut 3';

// the hull is 0.736 long in the sculpture: 6.6 model units, as the battle tank's hull was
const SCALE = 9;

const s = await readSculpture(SOURCE, { vertices: 26431, pieces: 194 });
let { pos } = s;
const ALL = [...s.trianglesOf.keys()];

/** pieces' bounds in the sculpture: [min, max] */
const bounds = (pieces) => {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const k of [pieces].flat()) for (const v of s.verticesOf(k)) for (let c = 0; c < 3; c++) {
    min[c] = Math.min(min[c], pos[v * 3 + c]);
    max[c] = Math.max(max[c], pos[v * 3 + c]);
  }
  return [min, max];
};
const middle = (pieces) => { const [min, max] = bounds(pieces); return min.map((v, c) => (v + max[c]) / 2); };
const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);

// ---- the pieces (+x the tank's left, +z ahead) ----
// the remote weapon station on the turret roof: its housing, ammo drums and guns (17 is its foot)
const ROOF_GUN = range(2, 16);
// the cannon's barrel and the sight on its muzzle
const CANNON = [59, 57];
// the running gear: the sprocket at the back (115, 116), the idler ahead (119, 122), the road
// wheels (two at a time in some pieces) and the links round them; the tow hooks among them
// (117, 118, 126, 127) and the belly plate between the front wheels (125) stay with the hull
const SPROCKETS = [115, 116];
const IDLERS = [119, 122];
const ROAD_WHEELS = range(129, 139);
const GEAR = [...range(112, 124), ...range(128, 193)].filter((k) => ![117, 118, 125, 126, 127].includes(k));
// the turret: what stands over the hull's deck, but for the stubs on the deck behind it (73-88)
const HULL_DECK = range(73, 88);
// left out: the bracket under the turret's back box (72), lying on the deck in the sculpture: with
// the turret turned it hangs in the air off the hull's side
const DROPPED = [72];
const TURRET = ALL.filter((k) => !ROOF_GUN.includes(k) && !CANNON.includes(k) && !GEAR.includes(k)
  && !HULL_DECK.includes(k) && !DROPPED.includes(k) && bounds(k)[0][1] > -0.0345);
const taken = new Set([...ROOF_GUN, ...CANNON, ...GEAR, ...TURRET, ...DROPPED]);
const HULL = ALL.filter((k) => !taken.has(k));

// ---- the right flank's texture: the sculpture's is washed out there (pale, blurred, no bolts),
// the left's is sharp. Each hull triangle out on the right takes its texture from the left one its
// mirror image lies on (the same plane, facing the same way across x): its corners get their own
// copies, placed in that triangle's texture as their mirror images fall on it.
{
  const SIDE = 0.1;
  const P = (v) => [pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]];
  const sub3 = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross3 = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const tri = (t) => [s.index[t], s.index[t + 1], s.index[t + 2]];
  const faceOf = (t) => {
    const [a, b, c] = tri(t).map(P);
    const n = cross3(sub3(b, a), sub3(c, a));
    const l = Math.hypot(...n);
    return l ? { a, b, c, n: n.map((x) => x / l), mid: [0, 1, 2].map((i) => (a[i] + b[i] + c[i]) / 3) } : null;
  };
  /** where `q` falls on a triangle's plane, as weights of its corners (outside it: some below 0) */
  const weights = (f, q) => {
    const v0 = sub3(f.b, f.a), v1 = sub3(f.c, f.a), v2 = sub3(q, f.a);
    const d00 = dot3(v0, v0), d01 = dot3(v0, v1), d11 = dot3(v1, v1), d20 = dot3(v2, v0), d21 = dot3(v2, v1);
    const den = d00 * d11 - d01 * d01;
    const w1 = (d11 * d20 - d01 * d21) / den, w2 = (d00 * d21 - d01 * d20) / den;
    return [1 - w1 - w2, w1, w2];
  };
  const left = [], right = [];
  for (const k of HULL) for (const t of s.trianglesOf.get(k)) {
    const f = faceOf(t);
    if (!f) continue;
    if (f.mid[0] > SIDE) left.push({ t, f });
    else if (f.mid[0] < -SIDE) right.push({ t, f });
  }
  const extra = [];
  const index = Uint32Array.from(s.index);
  let next = pos.length / 3, moved = 0;
  for (const { t, f } of right) {
    const mid = [-f.mid[0], f.mid[1], f.mid[2]], n = [-f.n[0], f.n[1], f.n[2]];
    let best = null, nearest = 0.002;
    for (const o of left) {
      if (dot3(o.f.n, n) < 0.95) continue;
      const off = Math.abs(dot3(sub3(mid, o.f.a), o.f.n));
      if (off >= nearest) continue;
      if (weights(o.f, mid).some((w) => w < -0.02)) continue;
      nearest = off; best = o;
    }
    if (!best) continue;
    const from = tri(best.t);
    tri(t).forEach((v, i) => {
      const w = weights(best.f, [-pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]]);
      const u = w.reduce((sum, x, j) => sum + x * s.uv[from[j] * 2], 0);
      const vv = w.reduce((sum, x, j) => sum + x * s.uv[from[j] * 2 + 1], 0);
      extra.push({ v, u, vv });
      index[t + i] = next++;
    });
    moved++;
  }
  // the copies go on the end of the sculpture's vertices
  const grow = (a, width, fill) => { const b = new Float64Array(a.length + extra.length * width); b.set(a); extra.forEach((e, i) => fill(b, a.length + i * width, e)); return b; };
  s.pos = grow(pos, 3, (b, at, e) => b.set(P(e.v), at));
  s.nor = grow(s.nor, 3, (b, at, e) => b.set([s.nor[e.v * 3], s.nor[e.v * 3 + 1], s.nor[e.v * 3 + 2]], at));
  s.uv = grow(s.uv, 2, (b, at, e) => b.set([e.u, e.vv], at));
  s.index = index;
  console.log('right flank textured as the left:', moved, 'of', right.length, 'triangles');
  pos = s.pos;
}

// ---- the joints ----
const [, gearTop] = bounds(GEAR);
const GROUND = bounds(GEAR)[0][1];
// the turret turns about the middle of the ring plate under it (92), at the plate's top
const ring = bounds(92);
const TURRET_PIVOT = V(0, ring[1][1], (ring[0][2] + ring[1][2]) / 2);
// the cannon pitches about its barrel's root, in the mantlet
const barrel = bounds(59);
const CANNON_PIVOT = V(0, (barrel[0][1] + barrel[1][1]) / 2, barrel[0][2] + 0.01);
const CANNON_MUZZLE = V(0, (barrel[0][1] + barrel[1][1]) / 2, barrel[1][2] + 0.005);
// the roof gun pitches about the top of its foot; its muzzle is the long barrel's tip (7)
const foot = bounds(17);
const ROOF_PIVOT = V((foot[0][0] + foot[1][0]) / 2, foot[1][1], (foot[0][2] + foot[1][2]) / 2);
const mg = bounds(7);
const ROOF_MUZZLE = V((mg[0][0] + mg[1][0]) / 2, (mg[0][1] + mg[1][1]) / 2, mg[1][2] + 0.003);

// the hull's frame: on the ground under the middle of its length (the sculpture's own origin is
// well ahead of it), so the tank stands centred on its position as the game's car box is
const [hullMin, hullMax] = bounds(HULL);
const MID = (hullMin[2] + hullMax[2]) / 2;
const ground = frameOf(V(0, GROUND, MID));
const parts = [
  { name: 'hull', pieces: HULL, frame: ground, points: { 'mount-turret': TURRET_PIVOT } },
  {
    name: 'turret', pieces: TURRET, frame: frameOf(TURRET_PIVOT),
    points: { 'mount-cannon': CANNON_PIVOT, 'mount-roof-gun': ROOF_PIVOT },
  },
  { name: 'cannon', pieces: CANNON, frame: frameOf(CANNON_PIVOT), points: { muzzle: CANNON_MUZZLE } },
  { name: 'roof-gun', pieces: ROOF_GUN, frame: frameOf(ROOF_PIVOT), points: { muzzle: ROOF_MUZZLE } },
];

// ---- the running gear's measures, in model units off the ground ----
const unit = (v) => +(v * SCALE).toFixed(4);
/** a length along the tank, off the hull's middle */
const along = (z) => unit(z - MID);
const up = (y) => unit(y - GROUND);
// the road wheels: a piece holds one or two (the sculpture spaces them a little unevenly, and
// unlike side to side); seven a side, evenly from its first to its last
const [rw0, rw1] = bounds(ROAD_WHEELS);
const roadRadius = (rw1[1] - rw0[1]) / 2;
const roadY = (rw0[1] + rw1[1]) / 2;
const ROAD_COUNT = 7;
const [roadFirst, roadLast] = bounds(ROAD_WHEELS).map((b) => b[2]);
const roadZ = range(0, ROAD_COUNT - 1).map((i) => roadFirst + roadRadius + i * (roadLast - roadFirst - 2 * roadRadius) / (ROAD_COUNT - 1));
const wheelOf = (pieces) => {
  const [min, max] = bounds(pieces.filter((k) => middle(k)[0] > 0));
  return { y: up((min[1] + max[1]) / 2), z: along((min[2] + max[2]) / 2), radius: unit(Math.max(max[1] - min[1], max[2] - min[2]) / 2) };
};
const [trackMin, trackMax] = bounds(GEAR.filter((k) => middle(k)[0] > 0));
const shoes = range(150, 193).filter((k) => middle(k)[0] > 0).map((k) => middle(k)[2]).sort((a, b) => a - b);
const pitch = (shoes[shoes.length - 1] - shoes[0]) / (shoes.length - 1);
const shoe = bounds(150);

// ---- the fills and the kinds ----
const fills = fillsOf(s, [...parts, { pieces: GEAR }], 8);
const hex = (c) => '#' + c.map((x) => Math.round(Math.min(1, x) * 255).toString(16).padStart(2, '0')).join('');
/** the area-weighted colour of pieces' triangles, the lightest or darkest share of them */
const colourOf = (pieces, share = 1, dark = false) => {
  const list = pieces.flatMap((k) => s.trianglesOf.get(k).map((t) => fills.fill.get(t)));
  const luma = (c) => 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2];
  list.sort((a, b) => (dark ? luma(a.colour) - luma(b.colour) : luma(b.colour) - luma(a.colour)));
  const total = list.reduce((n, f) => n + f.area, 0);
  const sum = [0, 0, 0];
  let area = 0;
  for (const f of list) {
    if (area > total * share) break;
    for (let c = 0; c < 3; c++) sum[c] += f.colour[c] * f.area;
    area += f.area;
  }
  return hex(sum.map((x) => x / area));
};

await writeParts(OUT, s, parts, {
  scale: SCALE, generator: 'scripts/battle-tank-glb.mjs', name: 'battle-tank', mapSize: 2048,
  // the sculpture's own material is two-sided: many of its plates face in, and drawn one-sided
  // they are holes through the turret and the glacis
  doubleSided: true,
  fills, kindOf: (part, f) => [KIND.paint, f.tone],
  extras: {
    cut: MARK, scale: SCALE,
    // the hull's length and width, the turret roof's and the roof gun's height, in model units
    length: unit(bounds(HULL)[1][2] - bounds(HULL)[0][2]),
    width: unit(bounds(HULL)[1][0] - bounds(HULL)[0][0]),
    height: up(bounds(19)[1][1]),
    top: up(bounds(ROOF_GUN)[1][1]),
    gear: {
      // the track's middle off the tank's, its width; the links' length, thickness and pitch
      half: unit((trackMin[0] + trackMax[0]) / 2),
      width: unit(trackMax[0] - trackMin[0]),
      link: unit(shoe[1][2] - shoe[0][2]),
      thickness: unit(shoe[1][1] - shoe[0][1]),
      pitch: unit(pitch),
      // the bottom run's middle, the top run's middle (over the sprocket and the idler)
      low: up((shoe[0][1] + shoe[1][1]) / 2),
      high: up(gearTop[1] - (shoe[1][1] - shoe[0][1]) / 2),
      road: { y: up(roadY), radius: unit(roadRadius), width: unit(rw1[0] - Math.max(0, bounds(ROAD_WHEELS.filter((k) => middle(k)[0] > 0))[0][0])), z: roadZ.map(along) },
      sprocket: wheelOf(SPROCKETS),
      idler: wheelOf(IDLERS),
      colours: {
        wheel: colourOf(ROAD_WHEELS, 0.5),
        tyre: colourOf(ROAD_WHEELS, 0.25, true),
        hub: colourOf([...SPROCKETS, ...IDLERS], 0.4, true),
        track: colourOf(range(150, 193), 1),
      },
    },
  },
});
