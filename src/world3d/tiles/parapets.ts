import earcut from 'earcut';
import { ONE_SURFACE, type RoadPoint as Pt } from './roadNetwork.ts';

type Color = [number, number, number];
type Corner = [number, number, number, number];
/** `foot`: where the wall or the slab edge under this end of the parapet stops (height, lift). */
type End = { p: Pt; inner: Pt; h: number; foot?: [number, number]; joined?: boolean };
/** `skirt`: the colour of the wall or the slab edge under the parapet, drawn with it. */
export type Parapet = { a: End; b: End; face: Color; back: Color; cap: Color; skirt?: Color };
type Mesh = {
  quad(corners: Corner[], color: Color, facing?: 'up' | 'down'): void;
  triangle(corners: Corner[], color: Color, facing?: 'up' | 'down'): void;
  bridgeSolids: number[];
  parapets: Parapet[];
};
export const PARAPET = 0.75;
export const PARAPET_WIDTH = 0.3;
const BASE = 0.05;
/** Ends of one wall can differ by a rounding or by the two cross sections that cut it. */
const WELD = 0.35;
/** No car fits through this (m), and a footway's own opening is wider: it is a tear, not a passage. */
const TEAR = 2;
/** The two guards of a slit stop up to half a piece of road apart where it closes (m). */
const NOSE = 4;

const tipKey = (p: Pt) => Math.round(p[0] * 1000) + ',' + Math.round(p[1] * 1000);

type Tip = { wall: Parapet; end: End; other: End };
/** The ends that meet at one point of one storey, two by two, and the ends left over. */
function pairTips(walls: Parapet[]) {
  const open = new Map<string, Tip[]>(), pairs: [Tip, Tip][] = [];
  for (const wall of walls) for (const [end, other] of [[wall.a, wall.b], [wall.b, wall.a]]) {
    const key = tipKey(end.p), list = open.get(key);
    const i = list ? list.findIndex(t => Math.abs(t.end.h - end.h) < ONE_SURFACE) : -1;
    if (i >= 0) pairs.push([list!.splice(i, 1)[0], { wall, end, other }]);
    else if (list) list.push({ wall, end, other });
    else open.set(key, [{ wall, end, other }]);
  }
  return { pairs, loose: [...open.values()].flat() };
}

/** The wall or the slab edge between two ends, from its foot up to `top` (m) over the road. */
const skirt = (a: End, b: End, top = BASE): Corner[] =>
  [[...a.p, ...foot(a)], [...b.p, ...foot(b)], [...b.p, b.h, top], [...a.p, a.h, top]];
const foot = (end: End): [number, number] => end.foot ?? [end.h, BASE];

/** Close the wall before it is built. Each piece of a deck cuts its side on its own
 * (a neighbour's pavement, a taper, a change of map feature), so two runs of one
 * barrier can stop short of each other. Pair the loose ends, nearest first: weld those
 * that almost touch and put a wall across the narrow tears that run on in line.
 * The retaining wall (or slab edge) below is torn in the same place: close it with them.
 *
 * `corners`: the guard is the edge of the pavement, walked with the road on one hand all the way.
 * So it also turns a corner: where a deck changes its width, and round the end of a slit between
 * two decks that become one. Only across the pavement itself, from one side to the other, it does not go. */
export function closeParapets(walls: Parapet[], scale: number, mesh?: Pick<Mesh, 'quad' | 'bridgeSolids'>, corners = false) {
  type Loose = Tip & { out: Pt; used?: boolean };
  const cell = (corners ? NOSE : TEAR) * scale, cells = new Map<string, Loose[]>();
  const pairs: { a: Loose; b: Loose; d: number }[] = [];
  /** Both runs head into the gap, with the road on the same side of it. */
  const continues = (a: Loose, b: Loose, dx: number, dz: number, d: number) => {
    if ((a.out[0] * dx + a.out[1] * dz) < 0.5 * d || (b.out[0] * dx + b.out[1] * dz) > -0.5 * d) return false;
    const side = ({ p, inner }: End) => dx * (inner[1] - p[1]) - dz * (inner[0] - p[0]);
    return side(a.end) * side(b.end) > 0;
  };
  /** Which hand the road is on, walking off the end of a run. */
  const hand = ({ out, end: { p, inner } }: Loose) => Math.sign(out[0] * (inner[1] - p[1]) - out[1] * (inner[0] - p[0]));
  const turns = (a: Loose, b: Loose, dx: number, dz: number, d: number) => {
    if (hand(a) !== -hand(b)) return false;
    const facing = ({ end: { p, inner } }: Loose, sign: number) => ((inner[0] - p[0]) * dx + (inner[1] - p[1]) * dz) * sign > 0.2 * d * Math.hypot(inner[0] - p[0], inner[1] - p[1]);
    if (facing(a, 1) && facing(b, -1)) return false;
    if (d <= TEAR * scale) return true;
    return a.out[0] * b.out[0] + a.out[1] * b.out[1] > 0.5 && Math.abs(a.out[0] * dz - a.out[1] * dx) < TEAR * scale;
  };
  for (const tip of pairTips(walls).loose) {
    const ex = tip.end.p[0] - tip.other.p[0], ez = tip.end.p[1] - tip.other.p[1], len = Math.hypot(ex, ez) || 1;
    const b: Loose = { ...tip, out: [ex / len, ez / len] };
    const [x, z] = b.end.p, cx = Math.floor(x / cell), cz = Math.floor(z / cell);
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const a of cells.get((cx + i) + ',' + (cz + j)) ?? []) {
      if (a.wall === b.wall || Math.abs(a.end.h - b.end.h) >= ONE_SURFACE) continue;
      const dx = x - a.end.p[0], dz = z - a.end.p[1], d = Math.hypot(dx, dz);
      if (d > cell) continue;
      if (d > WELD * scale) {
        if (corners ? !turns(a, b, dx, dz, d) : !continues(a, b, dx, dz, d)) continue;
      }
      pairs.push({ a, b, d });
    }
    const key = cx + ',' + cz, near = cells.get(key);
    if (near) near.push(b); else cells.set(key, [b]);
  }
  for (const { a, b, d } of pairs.sort((p, q) => p.d - q.d)) {
    if (a.used || b.used) continue;
    a.used = b.used = true;
    if (d > WELD * scale) {
      const color = a.wall.skirt ?? b.wall.skirt;
      let from = a.end.inner, to = b.end.inner;
      if (corners) {
        const [x, z] = a.end.p, [u, v] = b.end.p, w = PARAPET_WIDTH * scale * hand(a) / d;
        from = [x - (v - z) * w, z + (u - x) * w];
        to = [u - (v - z) * w, v + (u - x) * w];
      }
      if (mesh && color) {
        const bottom = (end: End) => foot(end)[0] + foot(end)[1];
        mesh.quad(skirt(a.end, b.end), color);
        mesh.bridgeSolids.push(...a.end.p, ...b.end.p, ...to, ...from,
          bottom(a.end), a.end.h + BASE, bottom(b.end), b.end.h + BASE, 0);
      }
      const { face, back, cap } = a.wall;
      walls.push({ a: { p: a.end.p, inner: from, h: a.end.h }, b: { p: b.end.p, inner: to, h: b.end.h }, face, back, cap });
      continue;
    }
    const p: Pt = [(a.end.p[0] + b.end.p[0]) / 2, (a.end.p[1] + b.end.p[1]) / 2];
    for (const { end } of [a, b]) {
      end.inner = [end.inner[0] + p[0] - end.p[0], end.inner[1] + p[1] - end.p[1]];
      end.p = p;
    }
  }
}

/** A guard this short (m) with loose ends says nothing: a crumb left by the cuts. */
const CRUMB = 2.5;
/** Two roads merging share one surface past the fork. Their divider is only a scrap up to this long (m) … */
const DIVIDER = 60;
/** … while the other road stays within this reach (m) of it all along. */
const REACH = 4;
/** A slit this narrow (m) at the end of the wall: from there on the two roads are one. */
const MERGE = 2;

/** The pavement of another road there, if it lies `within` so much (m) of the height `h`. */
type Beside = (x: number, z: number, h: number, within?: number) => number | null;

/** Drop the scraps of a divider where two roads run together into one surface: a wall that
 * starts at nothing and ends in the middle of the pavement. The slit it stood over is
 * paved instead. A divider that runs the whole bridge, or stands over a drop, stays. */
function mergeDividers(mesh: Mesh, scale: number, beside: Beside, pave: (corners: Corner[]) => void) {
  const walls = mesh.parapets, tips = pairTips(walls), root = new Map(walls.map(wall => [wall, wall]));
  const find = (wall: Parapet): Parapet => {
    let top = wall;
    while (root.get(top) !== top) top = root.get(top)!;
    root.set(wall, top);
    return top;
  };
  for (const [mate, tip] of tips.pairs) root.set(find(tip.wall), find(mate.wall));
  const loose = new Map<Parapet, End[]>(), runs = new Map<Parapet, Parapet[]>();
  for (const { wall, end } of tips.loose) {
    const key = find(wall), ends = loose.get(key);
    if (ends) ends.push(end); else loose.set(key, [end]);
  }
  for (const wall of walls) {
    const key = find(wall), run = runs.get(key);
    if (run) run.push(wall); else runs.set(key, [wall]);
  }
  // From the outer face of the wall across to the other road's pavement.
  const across = (p: Pt, inner: Pt, h: number, within?: number) => {
    const dx = p[0] - inner[0], dz = p[1] - inner[1], len = Math.hypot(dx, dz) || 1;
    const at = (d: number): Pt => [p[0] + dx / len * d * scale, p[1] + dz / len * d * scale];
    for (let d = 0.1; d <= REACH; d += 0.15) {
      const y = beside(...at(d), h, within);
      if (y != null) return { d, q: at(d + 0.05), y };
    }
    return null;
  };
  // Both ends of every wall round a closed island, in turn; null where the run is no single loop.
  const outline = (run: Parapet[]): End[] | null => {
    const near = (a: End, b: End) => tipKey(a.p) === tipKey(b.p) && Math.abs(a.h - b.h) < ONE_SURFACE;
    const rest = run.slice(1), loop = [run[0].a, run[0].b];
    let end = run[0].b;
    while (rest.length) {
      const i = rest.findIndex(({ a, b }) => near(a, end) || near(b, end));
      if (i < 0) return null;
      const [{ a, b }] = rest.splice(i, 1);
      const on = near(a, end);
      loop.push(on ? a : b, end = on ? b : a);
    }
    return near(end, loop[0]) ? loop : null;
  };
  const own = (end: End) => beside(end.p[0] + (end.inner[0] - end.p[0]) * 0.2, end.p[1] + (end.inner[1] - end.p[1]) * 0.2, end.h) ?? end.h + BASE;
  // The patch reaches under the road it closes up to as far as the wall stood, so no seam shows between them.
  const lap = (end: End): Corner => [...end.inner, own(end), -0.015];
  const remove = (run: Parapet[]) => run.forEach(wall => {
    gone.add(wall);
    // What carried it stays, its top edge under the paving.
    if (wall.skirt) mesh.quad(skirt(wall.a, wall.b, BASE - 0.3), wall.skirt);
  });
  const cover = (top: Corner[], color: Color) => {
    pave(top);
    for (let i = 1; i + 1 < top.length; i++) mesh.triangle([top[0], top[i], top[i + 1]].map(([x, z, h]): Corner => [x, z, h, -0.3]), color, 'down');
  };
  const gone = new Set<Parapet>();
  for (const [key, run] of runs) {
    const length = run.reduce((sum, { a, b }) => sum + Math.hypot(a.p[0] - b.p[0], a.p[1] - b.p[1]), 0) / scale;
    // The guards of both roads can meet round a nose: one closed island, twice as long.
    const ends = loose.get(key);
    if (length > (ends ? DIVIDER : 2 * DIVIDER)) continue;
    const mix = (a: Pt, b: Pt): Pt => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    // Round a closed island the roads touch at both ends: they are one storey even where one lies a step higher.
    const within = ends ? ONE_SURFACE : 2 * ONE_SURFACE;
    const faces = run.map(({ a, b }) => [across(a.p, a.inner, a.h, within), across(mix(a.p, b.p), mix(a.inner, b.inner), (a.h + b.h) / 2, within), across(b.p, b.inner, b.h, within)]);
    const hits = faces.flat().filter(Boolean).length / (faces.length * 3);
    const merges = !ends || ends.some(end => (across(end.p, end.inner, end.h)?.d ?? Infinity) <= MERGE);
    if (length > CRUMB && (hits < 0.9 || !merges)) continue;
    if (!ends) {
      const loop = outline(run);
      if (!loop) continue;
      remove(run);
      const tops = loop.map(lap), ids = earcut(tops.flatMap(([x, z]) => [x, z]), undefined, 2);
      for (let i = 0; i < ids.length; i += 3) cover([tops[ids[i]], tops[ids[i + 1]], tops[ids[i + 2]]], run[0].face);
      continue;
    }
    // Without its wall the slit must be paved from end to end. A wall that cannot be stays.
    const missed = faces.some(([u, , v]) => !u || !v);
    if (missed && length > CRUMB) continue;
    remove(run);
    run.forEach(({ a, b, face }, i) => {
      const [u, , v] = faces[i];
      if (!u || !v) return;
      // The other road bends its own way along a long straight wall.
      const from = lap(a), to = lap(b), steps = Math.ceil(Math.hypot(a.p[0] - b.p[0], a.p[1] - b.p[1]) / scale);
      const at = (n: number) => {
        const t = n / steps, on = (p: Pt, q: Pt): Pt => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
        const hit = n === 0 ? u : n === steps ? v : across(on(a.p, b.p), on(a.inner, b.inner), a.h + (b.h - a.h) * t);
        return hit && { hit, own: [...on(a.inner, b.inner), from[2] + (to[2] - from[2]) * t, -0.015] as Corner, other: [...hit.q, hit.y, -0.015] as Corner };
      };
      for (let n = 1, p = at(0)!; n <= steps; n++) {
        const q = at(n);
        if (!q) continue;
        if (Math.max(p.hit.d, q.hit.d) > 0.12) cover([p.own, q.own, q.other, p.other], face);
        p = q;
      }
      // Close the slit at its open mouth, down into the bank.
      for (const [end, hit, y] of [[a, u, from[2]], [b, v, to[2]]] as const) {
        if (hit.d < 0.2 || !ends?.includes(end)) continue;
        mesh.quad([[...end.p, y, -1.5], [...hit.q, hit.y, -1.5], [...hit.q, hit.y, 0], [...end.p, y, 0]], face);
      }
    });
  }
  if (gone.size) mesh.parapets = walls.filter(wall => !gone.has(wall));
}

/** Join after clipping: a ramp, a mapped outline and a main deck can
 * contribute different sides of one corner. Both the mesh and the collision
 * ring must terminate on exactly the same section. */
export function buildParapets(mesh: Mesh, scale: number, beside?: Beside, pave?: (corners: Corner[]) => void) {
  closeParapets(mesh.parapets, scale, mesh);
  if (beside && pave) mergeDividers(mesh, scale, beside, pave);
  closeParapets(mesh.parapets, scale, mesh, true);
  const side = (p: Pt, q: Pt, h: number, color: Color) =>
    mesh.quad([[...p, h, BASE], [...q, h, BASE], [...q, h, PARAPET], [...p, h, PARAPET]], color);
  const connect = ({ end: c, other: d }: Tip, { end: a, other: b, wall }: Tip) => {
    a.p = c.p;
    a.h = c.h = Math.max(a.h, c.h);
    a.joined = c.joined = true;
    const [x, z] = a.p;
    if (Math.hypot(a.inner[0] - c.inner[0], a.inner[1] - c.inner[1]) < 0.001) {
      a.inner = c.inner;
      return;
    }
    // Intersect the actual inward offsets. Bound the mitre by available
    // shoulder and segment length so a sharp turnout never makes a spike.
    const ux = b.p[0] - x, uz = b.p[1] - z, vx = d.p[0] - x, vz = d.p[1] - z;
    const det = ux * vz - uz * vx;
    if (Math.abs(det) > 1e-8) {
      const t = ((c.inner[0] - a.inner[0]) * vz - (c.inner[1] - a.inner[1]) * vx) / det;
      const ix = a.inner[0] + ux * t, iz = a.inner[1] + uz * t;
      if (Math.hypot(ix - x, iz - z) <= 0.65 * scale && t < 0.45 &&
        (ix - c.inner[0]) * vx + (iz - c.inner[1]) * vz < 0.45 * (vx * vx + vz * vz)) {
        a.inner = c.inner = [ix, iz];
        return;
      }
    }
    // A bevel closes the very acute corners without lengthening either arm.
    const top = a.h + PARAPET;
    mesh.triangle([[x, z, a.h, PARAPET], [...a.inner, a.h, PARAPET], [...c.inner, a.h, PARAPET]], wall.cap, 'up');
    side(a.inner, c.inner, a.h, wall.back);
    mesh.bridgeSolids.push(x, z, ...a.inner, ...c.inner, x, z, a.h + BASE, top, a.h + BASE, top, 0);
  };
  // (before the joints level the ends: the wall stands under its own piece of the road)
  for (const { a, b, skirt: color } of mesh.parapets) if (color) mesh.quad(skirt(a, b), color);
  for (const [mate, tip] of pairTips(mesh.parapets).pairs) connect(mate, tip);
  for (const { a, b, face, cap, back } of mesh.parapets) {
    const pt = (v: End, inner: boolean, y: number): Corner => [...(inner ? v.inner : v.p), v.h, y];
    mesh.quad([pt(a, false, BASE), pt(b, false, BASE), pt(b, false, PARAPET), pt(a, false, PARAPET)], face);
    mesh.quad([pt(a, false, PARAPET), pt(b, false, PARAPET), pt(b, true, PARAPET), pt(a, true, PARAPET)], cap, 'up');
    mesh.quad([pt(a, true, PARAPET), pt(b, true, PARAPET), pt(b, true, BASE), pt(a, true, BASE)], back);
    if (!a.joined) side(a.p, a.inner, a.h, face);
    if (!b.joined) side(b.inner, b.p, b.h, face);
    mesh.bridgeSolids.push(...a.p, ...b.p, ...b.inner, ...a.inner, a.h + BASE, a.h + PARAPET, b.h + BASE, b.h + PARAPET, 0);
  }
  mesh.parapets.length = 0;
}
