import earcut from 'earcut';
import type { RoadPoint as Pt } from './roadNetwork.ts';

type Color = [number, number, number];
type Corner = [number, number, number, number];
/** `wall`: the first vertex of the wall face under the parapet, its top edge being the last two.
 * `foot`: where the wall or the slab edge under this end of the parapet stops (height, lift). */
type End = { p: Pt; inner: Pt; h: number; foot?: [number, number]; joined?: boolean };
export type Parapet = { a: End; b: End; face: Color; back: Color; cap: Color; skirt?: Color; wall?: number };
type Mesh = {
  quad(corners: Corner[], color: Color, facing?: 'up' | 'down'): void;
  triangle(corners: Corner[], color: Color, facing?: 'up' | 'down'): void;
  bridgeSolids: number[];
  parapets: Parapet[];
  positions?: number[];
};
export const PARAPET = 0.75;
export const PARAPET_WIDTH = 0.3;
const BASE = 0.05;
/** Ends of one wall can differ by a rounding or by the two cross sections that cut it. */
const WELD = 0.35;
/** No car fits through this (m), and a footway's own opening is wider: it is a tear, not a passage. */
const TEAR = 2;
/** Ends this far apart in height belong to different storeys. */
const SAME_LEVEL = 0.45;

const tipKey = (p: Pt) => Math.round(p[0] * 1000) + ',' + Math.round(p[1] * 1000);

/** Close the wall before it is built. Each piece of a deck cuts its side on its own
 * (a neighbour's pavement, a taper, a change of map feature), so two runs of one
 * barrier can stop short of each other. Pair the loose ends, nearest first: weld those
 * that almost touch and put a wall across the narrow tears that run on in line.
 * The retaining wall (or slab edge) below is torn in the same place: close it with them. */
export function closeParapets(walls: Parapet[], scale: number, mesh?: Pick<Mesh, 'quad' | 'bridgeSolids'>) {
  type Loose = { wall: Parapet; end: End; out: Pt; used?: boolean };
  const tips = new Map<string, Loose[]>();
  for (const wall of walls) for (const [end, other] of [[wall.a, wall.b], [wall.b, wall.a]]) {
    const dx = end.p[0] - other.p[0], dz = end.p[1] - other.p[1], len = Math.hypot(dx, dz) || 1;
    const key = tipKey(end.p), list = tips.get(key) ?? [];
    const mate = list.find(t => !t.used && Math.abs(t.end.h - end.h) < SAME_LEVEL);
    if (mate) mate.used = true;
    list.push({ wall, end, out: [dx / len, dz / len], used: !!mate });
    tips.set(key, list);
  }
  const cell = TEAR * scale, cells = new Map<string, Loose[]>();
  const pairs: { a: Loose; b: Loose; d: number }[] = [];
  for (const list of tips.values()) for (const b of list) {
    if (b.used) continue;
    const [x, z] = b.end.p, cx = Math.floor(x / cell), cz = Math.floor(z / cell);
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const a of cells.get((cx + i) + ',' + (cz + j)) ?? []) {
      if (a.wall === b.wall || Math.abs(a.end.h - b.end.h) >= SAME_LEVEL) continue;
      const dx = x - a.end.p[0], dz = z - a.end.p[1], d = Math.hypot(dx, dz);
      if (d > cell) continue;
      if (d > WELD * scale) {
        // Both runs must head into the gap, with the road on the same side of it.
        if ((a.out[0] * dx + a.out[1] * dz) < 0.5 * d || (b.out[0] * dx + b.out[1] * dz) > -0.5 * d) continue;
        const side = ({ p, inner }: End) => dx * (inner[1] - p[1]) - dz * (inner[0] - p[0]);
        if (side(a.end) * side(b.end) <= 0) continue;
      }
      pairs.push({ a, b, d });
    }
    const key = cx + ',' + cz, near = cells.get(key);
    if (near) near.push(b); else cells.set(key, [b]);
  }
  for (const { a, b, d } of pairs.sort((p, q) => p.d - q.d)) {
    if (a.used || b.used) continue;
    a.used = b.used = true;
    const skirt = a.wall.skirt ?? b.wall.skirt;
    if (mesh && skirt && d > 0.005 * scale) {
      const foot = (end: End) => end.foot ?? [end.h, BASE] as const;
      mesh.quad([[...a.end.p, ...foot(a.end)], [...b.end.p, ...foot(b.end)], [...b.end.p, b.end.h, BASE], [...a.end.p, a.end.h, BASE]], skirt);
      const bottom = (end: End) => foot(end)[0] + foot(end)[1];
      if (d > WELD * scale) mesh.bridgeSolids.push(...a.end.p, ...b.end.p, ...b.end.inner, ...a.end.inner,
        bottom(a.end), a.end.h + BASE, bottom(b.end), b.end.h + BASE, 0);
    }
    if (d > WELD * scale) {
      const { face, back, cap } = a.wall;
      walls.push({ a: { p: a.end.p, inner: a.end.inner, h: a.end.h }, b: { p: b.end.p, inner: b.end.inner, h: b.end.h }, face, back, cap });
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

type Beside = (x: number, z: number, h: number) => number | null;

/** Drop the scraps of a divider where two roads run together into one surface: a wall that
 * starts at nothing and ends in the middle of the pavement. The slit it stood over is
 * paved instead. A divider that runs the whole bridge, or stands over a drop, stays. */
function mergeDividers(mesh: Mesh, scale: number, beside: Beside, pave: (corners: Corner[]) => void) {
  const walls = mesh.parapets, root = walls.map((_, i) => i);
  const find = (i: number): number => root[i] === i ? i : root[i] = find(root[i]);
  const tips = new Map<string, { i: number; end: End; mate?: boolean }[]>();
  walls.forEach((wall, i) => {
    for (const end of [wall.a, wall.b]) {
      const key = tipKey(end.p), list = tips.get(key) ?? [];
      const mate = list.find(t => !t.mate && Math.abs(t.end.h - end.h) < SAME_LEVEL);
      if (mate) { mate.mate = true; root[find(i)] = find(mate.i); }
      list.push({ i, end, mate: !!mate });
      tips.set(key, list);
    }
  });
  const loose = new Map<number, End[]>(), runs = new Map<number, Parapet[]>();
  for (const list of tips.values()) for (const { i, end, mate } of list) if (!mate) {
    const key = find(i), ends = loose.get(key);
    if (ends) ends.push(end); else loose.set(key, [end]);
  }
  walls.forEach((wall, i) => {
    const key = find(i), run = runs.get(key);
    if (run) run.push(wall); else runs.set(key, [wall]);
  });
  // From the outer face of the wall across to the other road's pavement.
  const across = (p: Pt, inner: Pt, h: number) => {
    const dx = p[0] - inner[0], dz = p[1] - inner[1], len = Math.hypot(dx, dz) || 1;
    const at = (d: number): Pt => [p[0] + dx / len * d * scale, p[1] + dz / len * d * scale];
    for (let d = 0.1; d <= REACH; d += 0.15) {
      const y = beside(...at(d), h);
      if (y != null) return { d, q: at(d + 0.05), y };
    }
    return null;
  };
  // The outline of a closed island, end to end; null where the run is no single loop.
  const outline = (run: Parapet[]): End[] | null => {
    const near = (a: End, b: End) => tipKey(a.p) === tipKey(b.p) && Math.abs(a.h - b.h) < SAME_LEVEL;
    const rest = run.slice(1), loop = [run[0].a];
    let end = run[0].b;
    while (rest.length) {
      const i = rest.findIndex(({ a, b }) => near(a, end) || near(b, end));
      if (i < 0) return null;
      const [{ a, b }] = rest.splice(i, 1);
      loop.push(end);
      end = near(a, end) ? b : a;
    }
    return near(end, loop[0]) ? loop : null;
  };
  const own = (end: End) => beside(end.p[0] + (end.inner[0] - end.p[0]) * 0.2, end.p[1] + (end.inner[1] - end.p[1]) * 0.2, end.h) ?? end.h + BASE;
  // The patch reaches a hand under the road it closes up to, so no seam shows between them.
  const lap = (end: End): Corner => [end.p[0] + (end.inner[0] - end.p[0]) * 0.5, end.p[1] + (end.inner[1] - end.p[1]) * 0.5, own(end), -0.015];
  const remove = (run: Parapet[]) => run.forEach(wall => {
    gone.add(wall);
    // The wall that carried it stays below the paving, its top edge must not show through.
    if (wall.wall != null && mesh.positions) for (const v of [2, 3]) mesh.positions[(wall.wall + v) * 3 + 1] -= 0.3;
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
    const faces = run.map(({ a, b }) => [across(a.p, a.inner, a.h), across(mix(a.p, b.p), mix(a.inner, b.inner), (a.h + b.h) / 2), across(b.p, b.inner, b.h)]);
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
      if (!u || !v || Math.max(u.d, v.d) < 0.12) return;
      const top: Corner[] = [lap(a), lap(b), [...v.q, v.y, -0.015], [...u.q, u.y, -0.015]];
      cover(top, face);
      // Close the slit at its open mouth, down into the bank.
      for (const [end, hit, y] of [[a, u, top[0][2]], [b, v, top[1][2]]] as const) {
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
  const tips = new Map<string, { end: End; other: End }[]>();
  const side = (p: Pt, q: Pt, h: number, color: Color) =>
    mesh.quad([[...p, h, BASE], [...q, h, BASE], [...q, h, PARAPET], [...p, h, PARAPET]], color);
  const connect = (a: End, b: End, wall: Parapet) => {
    const key = tipKey(a.p);
    const list = tips.get(key) ?? [];
    const mate = list.find(({ end }) => !end.joined && Math.abs(end.h - a.h) < SAME_LEVEL);
    if (!mate) {
      list.push({ end: a, other: b });
      tips.set(key, list);
      return;
    }
    const c = mate.end, d = mate.other;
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
  for (const wall of mesh.parapets) {
    connect(wall.a, wall.b, wall);
    connect(wall.b, wall.a, wall);
  }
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
