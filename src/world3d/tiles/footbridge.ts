import type { RoadPoint as Pt } from './roadNetwork.ts';
import { classifyRings, type VectorTile } from '@mapbox/vector-tile';
import { clipHalf } from './groundVector.ts';

type Color = [number, number, number];
type Corner = [number, number, number, number];
type Mesh = { quad(points: Corner[], color: Color, facing?: 'up' | 'down'): void };
const frame: Color = [49, 66, 74];
const glass: Color = [92, 143, 158];
const sky: Color = [140, 184, 191];
const steel: Color = [176, 186, 184];
export const GALLERY_TOP = 2.95;

/** Signed area keeps courtyard holes open when a landing lies inside one. */
export function overlapsBuilding(ring: Pt[], outlines: Pt[][]) {
  let area = 0;
  for (const outline of outlines) {
    let cut = outline;
    for (let i = 0; i < ring.length && cut.length; i++) {
      const [x,z] = ring[i], [u,v] = ring[(i+1)%ring.length];
      cut = clipHalf(cut, z-v, u-x, x*v-u*z);
    }
    for (let j = 0; j < cut.length; j++) {
      const a = cut[j], c = cut[(j+1)%cut.length];
      area += a[0]*c[1] - a[1]*c[0];
    }
  }
  return Math.abs(area) > 1e-6;
}

/** Cells across a tile, to look up its buildings by (~30 m each). */
const CELLS = 64;

/** Test a whole convex outline (a rotated landing, a look across a verge) against the buildings,
 * including thin corners between the road probes. A tile's are decoded when first asked for. */
export function buildingSites(vt: VectorTile, span: number, neighbours: { dx: number; dy: number; vt: VectorTile }[]) {
  /** `poly` is in the tile's own units: of the thousands of blocks only those a question comes near are laid out. */
  type Block = { poly: { x: number; y: number }[][]; rings?: Pt[][]; minX: number; maxX: number; minZ: number; maxZ: number };
  const cell = span / CELLS, at = (v: number) => Math.floor(v / cell);
  // A tile and its margin are well under 2 ** 15 cells across.
  const keyOf = (i: number, j: number) => i * 65536 + j;
  const cache = new Map<VectorTile, Map<number, Block[]>>();
  const place = (cells: Map<number, Block[]>, poly: Block['poly'], k: number, dx: number, dz: number) => {
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const {x,y} of poly[0]) {
      minX = Math.min(minX,x); maxX = Math.max(maxX,x);
      minZ = Math.min(minZ,y); maxZ = Math.max(maxZ,y);
    }
    const block: Block = {poly, minX: minX*k+dx*span, maxX: maxX*k+dx*span, minZ: minZ*k+dz*span, maxZ: maxZ*k+dz*span};
    for (let i = at(block.minX); i <= at(block.maxX); i++) for (let j = at(block.minZ); j <= at(block.maxZ); j++) {
      const key = keyOf(i, j), list = cells.get(key);
      if (list) list.push(block); else cells.set(key, [block]);
    }
  };
  const blocks = (tile: VectorTile, dx: number, dz: number) => {
    const known = cache.get(tile);
    if (known) return known;
    const cells = new Map<number, Block[]>(), layer = tile.layers.building;
    if (layer) for (let i = 0; i < layer.length; i++) {
      const feature = layer.feature(i);
      if (feature.type === 3) for (const poly of classifyRings(feature.loadGeometry())) place(cells, poly, span / layer.extent, dx, dz);
    }
    cache.set(tile,cells);
    return cells;
  };
  return (ring: Pt[]) => {
    const xs = ring.map(p => p[0]), zs = ring.map(p => p[1]);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), z0 = Math.min(...zs), z1 = Math.max(...zs);
    for (const {vt: tile, dx, dy} of [{vt,dx:0,dy:0},...neighbours]) {
      if (dx*span > x1 || (dx+1)*span < x0 || dy*span > z1 || (dy+1)*span < z0) continue;
      const cells = blocks(tile,dx,dy), k = span / (tile.layers.building?.extent ?? 1);
      for (let i = at(x0); i <= at(x1); i++) for (let j = at(z0); j <= at(z1); j++) for (const b of cells.get(keyOf(i, j)) ?? []) {
        if (b.minX > x1 || b.maxX < x0 || b.minZ > z1 || b.maxZ < z0) continue;
        b.rings ??= b.poly.map(r => r.map((p): Pt => [p.x*k+dx*span, p.y*k+dy*span]));
        if (overlapsBuilding(ring, b.rings)) return true;
      }
    }
    return false;
  };
}

// The road batch is opaque. Use a reflected sky band and inset-looking dark
// frames, with actual openings between the bands on the stairwell.
export function galleryWall(mesh: Mesh, a: Pt, b: Pt, h: number, scale: number) {
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]) / scale;
  const count = Math.max(1, Math.ceil(length / 2.4));
  const point = (t: number, y: number): Corner => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, h, y];
  const panel = (u: number, v: number, y: number, top: number, color: Color) =>
    mesh.quad([point(u, y), point(v, y), point(v, top), point(u, top)], color);
  panel(0, 1, 0.75, 0.9, frame);
  panel(0, 1, 2.74, GALLERY_TOP, frame);
  const gap = Math.min(0.04 / length, 0.25 / count);
  for (let i = 0; i < count; i++) {
    const u = i / count, v = (i + 1) / count;
    panel(u, u + gap, 0.9, 2.74, frame);
    panel(u + gap, v - gap, 0.9, 2.12, glass);
    panel(u + gap, v - gap, 2.12, 2.74, sky);
    panel(v - gap, v, 0.9, 2.74, frame);
  }
}

/** Local x points out of the gallery. Both doors meet the near landing.
 * Use a compact lift shaft where a return flight would run into traffic. */
export function stairTower(mesh: Mesh & { bridgeSolids?: number[] }, [x, z]: Pt, [ux, uz]: Pt, scale: number, bed: number, h: number,
  blocked?: (x: number, z: number) => boolean, occupied?: (ring: Pt[]) => boolean) {
  const p = (a: number, b: number, y: number): Corner =>
    [x + (ux * a - uz * b) * scale, z + (uz * a + ux * b) * scale, bed, y];
  const rise = h - bed + 0.18, top = rise + 3.05;
  let half = 1.5;
  const floor = (a: number, b: number, y: number, color: Color) =>
    mesh.quad([p(a, -half, y), p(b, -half, y), p(b, half, y), p(a, half, y)], color, 'up');
  const end = (a: number, l: number, r: number, y: number, t: number, color: Color) =>
    mesh.quad([p(a, l, y), p(a, r, y), p(a, r, t), p(a, l, t)], color);
  const side = (b: number, a: number, c: number, y: number, t: number, color: Color) =>
    mesh.quad([p(a, b, y), p(c, b, y), p(c, b, t), p(a, b, t)], color);
  const fits = (length: number) => {
    const pad = half + 0.3;
    const ring = [[0,-pad],[length,-pad],[length,pad],[0,pad]].map(([a,b]): Pt => {
      const [px,pz] = p(a,b,0);
      return [px,pz];
    });
    if (occupied?.(ring)) return false;
    if (blocked) for (let i = 0; i <= 8; i++) for (const b of [-half, 0, half]) {
      const [px, pz] = p(length*i/8, b, 0);
      if (blocked(px, pz)) return false;
    }
    return true;
  };
  const full = fits(6.1);
  // A refuge between parallel carriageways may fit a lift but not
  // a stairwell. Keep the entrance centred and test the actual shaft
  // against both lanes. Its solid and its glass use the same width.
  if (!full) {
    while (!fits(2.55)) {
      if (half <= 0.5) return;
      half -= 0.125;
    }
  }
  const length = full ? 5.8 : 2.22; // compact lift doors project 2 cm beyond the wall
  if (mesh.bridgeSolids) {
    for (const [a, b] of [[0, -half], [length, -half], [length, half], [0, half]]) {
      const [px, pz] = p(a, b, 0);
      mesh.bridgeSolids.push(px, pz);
    }
    mesh.bridgeSolids.push(bed - 1, bed + top, bed - 1, bed + top, 0);
  }
  if (!full) {
      const door = Math.min(0.78, half - 0.08);
      floor(0, 2.2, top, steel);
      end(0, -half, half, -1, rise, frame);
      end(2.2, -half, half, -1, 2.3, frame);
      end(2.2, -half, half, 2.3, top, sky);
      for (const sign of [-1, 1]) {
        for (const y of [0, rise]) {
          end(y ? 0 : length, sign * 0.02, sign * door, y, y + 2.2, steel);
        }
        end(0, sign * door, sign * half, rise, top, frame);
        side(sign * half, 0, 2.2, -1, top, glass);
      }
      end(0, -door, door, rise + 2.2, top, frame);
      return;
  }
  const flights = Math.max(2, 2 * Math.ceil(rise / 5.8));
  floor(0, 5.8, top, steel);
  end(0, -1.5, 1.5, -1, rise, frame);
  end(0, -1.5, 1.5, rise + 2.77, top, frame);
  end(5.8, -1.5, 1.5, -1, top - 0.2, glass);
  end(5.8, -1.5, 1.5, top - 0.2, top, frame);
  for (const sign of [-1, 1]) {
    end(0, sign, sign * 1.5, rise, rise + 2.77, glass);
    const b = sign * 1.5;
    for (const a of [0, 1.15, 2.85, 4.55, 5.7]) side(b, a, a + 0.1, -1, top, frame);
    for (const [a, c] of [[0.1, 1.15], [1.25, 2.85], [2.95, 4.55], [4.65, 5.7]]) {
      if (a > 0.1) side(b, a, c, -1, 0.35, frame);
      side(b, a, c, top - 0.22, top, frame);
      for (let i = 1; i <= flights; i++) {
        const y = rise * i / flights;
        if (a === 0.1 && y < 2.2) continue;
        side(b, a, c, y, y + 0.8, glass);
        side(b, a, c, y + 0.8, y + 0.9, steel);
      }
      side(b, a, c, rise + 0.9, top - 0.22, sky);
    }
  }
  for (let i = 0; i <= flights; i++) {
    const y = rise * i / flights;
    const a = i % 2 ? 4.6 : 1.2;
    floor(i % 2 ? a : 0, i % 2 ? 5.8 : a, y, steel);
    if (i === flights) break;
    const dir = i % 2 ? -1 : 1, steps = Math.ceil(rise / flights / 0.19);
    for (let j = 0; j < steps; j++) {
      const u = a + dir * 3.4 * j / steps, v = a + dir * 3.4 * (j + 1) / steps;
      const dy = rise / flights / steps, t = y + dy * (j + 1);
      end(u, 0, dir * 1.35, t - dy, t, frame);
      mesh.quad([p(u, 0, t), p(v, 0, t), p(v, dir * 1.35, t), p(u, dir * 1.35, t)], steel, 'up');
    }
  }
}
