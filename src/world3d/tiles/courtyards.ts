import { hash, type planStreets } from './streetscape.ts';
import { INSTANCE_CELL_METERS } from '../map/instanceGroups.ts';
import { MODEL_HEIGHT, VARIANTS } from './flora.ts';
import type { MeshData } from './worldTile.ts';

type Pt = [number, number];
export type Approach = { x: number; z: number; nx: number; nz: number; width: number; mask: number };
export type Courts = {
  doors: Approach[];
  sidewalks: MeshData;
  height: (x: number, z: number) => number;
  walk: (a: Pt, b: Pt, half: number, mask: number) => void;
  lawn: (x: number, z: number, ux: number, uz: number, tree: boolean, hedge: boolean) => void;
};
export type Scatter = {
  x: number; z: number; id: string; seed: number; yaw: number; size: number;
  width?: number; height?: number; long?: number;
};
type Grove = { x0: number; z0: number; x1: number; z1: number; stock: Scatter[] };

/** Reuse the same spatial batches as instanceGroups. No extra model, material
 * or per-frame work. Only move scattered plants, never avenue trees. */
export function plantCourts(courts: Courts, streets: ReturnType<typeof planStreets>, scale: number, plants: Scatter[]) {
  const { doors, height } = courts;
  const homes = doors.filter(d => d.mask & 1);
  if (!homes.length) return;
  const size = INSTANCE_CELL_METERS / scale;
  const cell = (x: number, z: number) => Math.floor(Math.fround(x) / size) * 256 + Math.floor(Math.fround(z) / size);
  const pools = new Map<number, Map<string, Grove>>();
  for (const p of plants) {
    const key = cell(p.x, p.z), model = VARIANTS[p.id].model;
    let pool = pools.get(key);
    if (!pool) pools.set(key, pool = new Map());
    let g = pool.get(model);
    if (!g) pool.set(model, g = { x0: p.x, z0: p.z, x1: p.x, z1: p.z, stock: [] });
    g.x0 = Math.min(g.x0, p.x); g.z0 = Math.min(g.z0, p.z);
    g.x1 = Math.max(g.x1, p.x); g.z1 = Math.max(g.z1, p.z);
    g.stock.push(p);
    streets.reserveLine([p.x, p.z], [p.x, p.z], model.startsWith('tree') ? 1.8 : .75);
  }
  // Spread the withdrawals across each grove instead of clearing its last rows.
  for (const pool of pools.values()) for (const [model, g] of pool) {
    const stride = model.startsWith('tree') ? 9 : 5;
    g.stock = g.stock.filter((_, i) => (i + 1) % stride === 0);
  }
  streets.prepareCourts(courts.sidewalks);
  const protect = ({ x, z, nx, nz, width }: Approach) =>
    streets.reserveLine([x, z], [x + nx * 8 / scale, z + nz * 8 / scale], Math.max(1.25, width / 2));
  for (const door of doors) if (!door.mask) protect(door);
  // Keep the distribution independent of the order of buildings in the PBF.
  const rank = (d: Approach) => hash(Math.round(d.x * 10), Math.round(d.z * 10), 53);
  homes.sort((a, b) => rank(a) - rank(b));
  const connected = new Set<Approach>();
  for (const d of homes) {
    const { x, z, nx, nz, mask } = d;
    const width = Math.min(1.7, Math.max(1.25, d.width));
    const path = streets.entranceWalk(x, z, nx, nz, width, true);
    if (!path) continue;
    const run = Math.hypot(path.x - x, path.z - z) * scale;
    if (Math.abs(height(x, z) - height(path.x, path.z)) > .15 * run) continue;
    courts.walk([x, z], [path.x, path.z], path.half, mask);
    streets.reserveLine([x, z], [path.x, path.z], width / 2);
    connected.add(d);
    if (connected.size >= 160) break;
  }
  // Leave the first eight metres open even for garages, alternate skins,
  // and entrances with no mapped pavement to connect to.
  for (const door of doors) if (door.mask) protect(door);
  let beds = 0;
  const tryBed = (d: Approach, side: number) => {
    const ux = side * d.nz, uz = -side * d.nx;
    // The nearest sample is 3.5 m off the approach axis (1.25 m
    // reserved for the door plus the bed's 2.1 m furniture clearance).
    const x = d.x + (4.4 * d.nx + 5.5 * ux) / scale;
    const z = d.z + (4.4 * d.nz + 5.5 * uz) / scale;
    const key = cell(x, z), pool = pools.get(key);
    if (!pool) return false;
    // A lone tree moved across the cell would bring its whole grove into
    // the camera frustum. Keep the bed within the model's original bounds.
    let trees: Scatter[] | undefined, bushes: Scatter[] | undefined;
    for (const [model, g] of pool) {
      if (x < g.x0 || x > g.x1 || z < g.z0 || z > g.z1) continue;
      if (model.startsWith('tree') && g.stock.length) trees = g.stock;
      if (model.startsWith('bush') && g.stock.length >= 3) bushes = g.stock;
    }
    if (!trees && !bushes) return false;
    const at = (u: number): Pt => [x + u * ux / scale, z + u * uz / scale];
    const h = height(x, z);
    for (let i = -2; i <= 2; i++) {
      const [px, pz] = at(i);
      if (cell(px, pz) !== key || !streets.bedFits(px, pz) || Math.abs(height(px, pz) - h) > .22) return false;
      for (const v of [-1.25 / scale, 1.25 / scale]) {
        if (Math.abs(height(px + d.nx * v, pz + d.nz * v) - h) > .29) return false;
      }
    }
    const a = at(-2.35), b = at(2.35);
    streets.reserveLine(a, b, 1.55);
    courts.lawn(x, z, ux, uz, !!trees, !!bushes);
    if (trees) {
      const p = trees.pop()!, v = VARIANTS[p.id];
      [p.x, p.z] = at(bushes ? 1.25 : 0);
      p.size = Math.min(p.size, 6.8 / (MODEL_HEIGHT[v.model] * v.h), .58 / v.w);
    }
    if (bushes) {
      // Two overlapping low shrubs parallel to the wall. Retire a third
      // to cover the triangles of the flat lawn and entrance ribbons.
      bushes.pop()!.size = 0;
      for (const offset of [-.68, .68]) {
        const p = bushes.pop()!, v = VARIANTS[p.id];
        [p.x, p.z] = at(offset - (trees ? .65 : 0));
        p.yaw = Math.atan2(-uz, ux);
        p.size = 1;
        p.height = (.85 + .15 * p.seed) / (MODEL_HEIGHT[v.model] * v.h);
        p.width = .63 / v.w;
        p.long = v.model === 'bush_round' ? .83 : 1.13;
      }
    }
    return true;
  };
  // Favour a coherent entrance ensemble, then the back gardens.
  for (const d of [...connected, ...homes.filter(d => !connected.has(d))]) {
    const side = rank(d) < .5 ? 1 : -1;
    if ((tryBed(d, side) || tryBed(d, -side)) && ++beds >= 96) break;
  }
}
