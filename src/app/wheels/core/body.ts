// The car's body once its wheels are off: the triangles that are left, and — a generated
// model is never quite the same on both sides — one half of them reflected onto the other.

import type { Topology } from './topology.ts';

export type Soup = {
  /** per vertex */
  position: Float32Array;
  normal: Float32Array;
  uv: Float32Array;
  index: Uint32Array;
  /** per triangle: the mesh (and so the material) it came from; triangles of a mesh are together */
  group: Uint16Array;
};

export type Built = {
  /** three corners per triangle, nothing shared */
  position: Float32Array;
  normal: Float32Array;
  uv: Float32Array;
  /** runs of corners with one material */
  groups: { start: number; count: number; group: number }[];
};

/**
 * Where the car's middle is, across. Not the middle of its bounds — a mirror or an exhaust on
 * one side moves that — but the middle of its outline: looking along the car, the midpoint
 * between the two sides at each place, and the median of those.
 */
export function symmetryPlane(topology: Topology) {
  const { point, welded, min, max } = topology;
  const columns = 48, rows = 24;
  const low = new Float32Array(columns * rows).fill(Infinity), high = new Float32Array(columns * rows).fill(-Infinity);
  for (let v = 0; v < welded; v++) {
    const cx = Math.min(columns - 1, Math.floor((point[v * 3] - min[0]) / (max[0] - min[0]) * columns));
    const cy = Math.min(rows - 1, Math.floor((point[v * 3 + 1] - min[1]) / (max[1] - min[1]) * rows));
    const z = point[v * 3 + 2], at = cy * columns + cx;
    if (z < low[at]) low[at] = z;
    if (z > high[at]) high[at] = z;
  }
  const mids: number[] = [];
  const across = max[2] - min[2];
  for (let i = 0; i < low.length; i++) if (high[i] - low[i] > across * 0.45) mids.push((low[i] + high[i]) / 2);
  if (!mids.length) return (min[2] + max[2]) / 2;
  mids.sort((a, b) => a - b);
  return mids[mids.length >> 1];
}

type Corner = { x: number; y: number; z: number; nx: number; ny: number; nz: number; u: number; v: number };

/**
 * The triangles `keep` lets through. With `mirror`: only what is on `side` of the plane
 * z = `plane` (triangles across it are cut along it), and its reflection on the other side.
 */
export function buildBody(soup: Soup, keep: (triangle: number) => boolean, mirror: { plane: number; side: 1 | -1 } | null): Built {
  const { position, normal, uv, index, group } = soup;
  const triangles = index.length / 3;
  const outP: number[] = [], outN: number[] = [], outT: number[] = [];
  const groups: Built['groups'] = [];
  const corner = (i: number): Corner => ({
    x: position[i * 3], y: position[i * 3 + 1], z: position[i * 3 + 2],
    nx: normal[i * 3], ny: normal[i * 3 + 1], nz: normal[i * 3 + 2],
    u: uv[i * 2], v: uv[i * 2 + 1],
  });
  const emit = (a: Corner, b: Corner, c: Corner) => {
    for (const p of [a, b, c]) { outP.push(p.x, p.y, p.z); outN.push(p.nx, p.ny, p.nz); outT.push(p.u, p.v); }
  };
  const mix = (a: Corner, b: Corner, t: number, z: number): Corner => {
    const nx = a.nx + (b.nx - a.nx) * t, ny = a.ny + (b.ny - a.ny) * t, nz = a.nz + (b.nz - a.nz) * t, length = Math.hypot(nx, ny, nz) || 1;
    return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z, nx: nx / length, ny: ny / length, nz: nz / length, u: a.u + (b.u - a.u) * t, v: a.v + (b.v - a.v) * t };
  };
  let open: Built['groups'][number] | null = null;
  for (let t = 0; t < triangles; t++) {
    if (!keep(t)) continue;
    const start = outP.length / 3;
    const tri = [corner(index[t * 3]), corner(index[t * 3 + 1]), corner(index[t * 3 + 2])];
    if (!mirror) emit(tri[0], tri[1], tri[2]);
    else {
      const { plane, side } = mirror;
      // the part of the triangle on the kept side of the plane
      const part: Corner[] = [];
      for (let k = 0; k < 3; k++) {
        const a = tri[k], b = tri[(k + 1) % 3], da = (a.z - plane) * side, db = (b.z - plane) * side;
        if (da >= 0) part.push(a);
        if ((da > 0 && db < 0) || (da < 0 && db > 0)) part.push(mix(a, b, da / (da - db), plane));
      }
      for (let k = 1; k + 1 < part.length; k++) {
        emit(part[0], part[k], part[k + 1]);
        const [a, b, c] = [part[0], part[k + 1], part[k]].map((p): Corner => ({ ...p, z: 2 * plane - p.z, nz: -p.nz }));
        emit(a, b, c);
      }
    }
    const count = outP.length / 3 - start;
    if (!count) continue;
    if (open && open.group === group[t]) open.count += count;
    else groups.push(open = { start, count, group: group[t] });
  }
  return { position: new Float32Array(outP), normal: new Float32Array(outN), uv: new Float32Array(outT), groups };
}
