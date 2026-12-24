import { classifyRings, type VectorTile } from '@mapbox/vector-tile';
import type { MapFeature } from '../../game/WaterCollisionController.ts';
import { mercatorX, mercatorY } from '../mercator.ts';
import { fillRings } from './groundVector.ts';
import { solidPart } from './buildingForm.ts';
import { SECTION } from './streetSections.ts';
import { outlinePoints, outlinesOf } from './tileReader.ts';

const TOWN = /^(residential|neighbourhood|suburb|quarter|commercial|retail|industrial|school|college|university|hospital|kindergarten|library)$/;
const OPEN = /^(farmland|farmyard|meadow|orchard|vineyard|forest|wood|wetland|scrub|sand|beach|quarry)$/;

export type Frontage = (x: number, z: number, nx: number, nz: number) => boolean;
/** `settled`: a town or suburb round this point, whatever stands right beside it. It holds for
 * SECTION metres past the edges of the tile as well. */
export type BuiltUp = Frontage & { settled: (x: number, z: number) => boolean };

/** How far (m) a house makes its surroundings a neighbourhood, and how many it takes.
 * Gaps of twice this between houses still belong to the same street. */
const AROUND = 150;
const SETTLED = 4;
/** Sheds and kiosks (m² of their bounding box) are no neighbourhood. */
const HOUSE_AREA = 40;
type Point = [number, number];
type Neighbour = { dx: number; dy: number; vt: VectorTile };

function polygons({ geometry: g }: MapFeature) {
  return g.type === 'Polygon' ? [g.coordinates as number[][][]]
    : g.type === 'MultiPolygon' ? g.coordinates as number[][][][] : [];
}

/** One worker-local map for paving, crossings and planting. A district label
 * can support a sparse row of houses, but cannot create a street on its own. */
export function builtUpAt(features: Record<string, MapFeature[]>, corner: Point, span: number, toMerc: number,
  neighbours: Neighbour[] = []): BuiltUp {
  const grid = 256, stride = grid + 1, step = span / grid;
  const town = new Uint8Array(stride * stride), open = new Uint8Array(town.length);
  const local = (p: number[]): Point => [mercatorX(p[0]) - corner[0], corner[1] - mercatorY(p[1])];
  for (const layer of [features.landuse, features.landcover]) {
    if (!layer) continue;
    for (const f of layer) {
      const cls = String(f.properties?.class ?? '');
      const mask = TOWN.test(cls) ? town : OPEN.test(cls) ? open : null;
      if (mask) for (const poly of polygons(f)) fillRings(poly.map(ring => ring.map(local)), grid, step, mask);
    }
  }

  // A single feature can contain a whole district of disjoint polygons.
  // Count each footprint once, even where a long facade has many vertices.
  // Keep a halo so the same side of a street still sees its buildings across a tile cut.
  const reach = 15 * toMerc, radius = reach / step, context = 46 * toMerc / step;
  const pad = Math.ceil(radius) + 1, size = stride + 2 * pad;
  const walls = new Uint8Array(size * size), houses = new Uint8Array(walls.length);
  // Every house within reach of the tile, once: in the tile its middle lies in. Both sides
  // of a cut count the same houses, so a pavement does not stop there.
  const around = AROUND * toMerc, cells = Math.ceil(span / around) + 2;
  const near = new Map<number, [number, number, number, number, number][]>();
  // Town land with the rim of the tiles around: a point past the edge must need as many houses
  // here as it does over there.
  const rim = neighbours.length ? Math.ceil(SECTION * toMerc / step) + 1 : 0, wide = grid + 2 * rim;
  const townland = rim ? new Uint8Array((wide + 1) ** 2) : town;
  if (rim) for (let j = 0; j <= grid; j++) townland.set(town.subarray(j * stride, (j + 1) * stride), (j + rim) * (wide + 1) + rim);
  /** Counts a house by its box. True where it also stands near enough to line a street of this
   * tile: only then are its walls asked for (`frontage`). */
  const counts = (left: number, top: number, right: number, bottom: number, props: MapFeature['properties'], dx: number, dy: number) => {
    const area = (right - left) * (bottom - top) / toMerc ** 2;
    const column = (left + right) / 2 / span, row = (top + bottom) / 2 / span;
    if (area >= HOUSE_AREA && Math.floor(column) === dx && Math.floor(row) === dy) {
      // an apartment block makes a neighbourhood sooner than a cottage, a shopping centre by itself
      const weight = area >= 3000 ? SETTLED : area >= 600 || Number(props?.render_height ?? props?.height ?? 0) >= 14 ? 2 : 1;
      const house: [number, number, number, number, number] = [left, top, right, bottom, weight];
      for (let j = Math.max(-2, Math.floor(top / around)); j <= Math.min(cells, Math.floor(bottom / around)); j++) {
        for (let i = Math.max(-2, Math.floor(left / around)); i <= Math.min(cells, Math.floor(right / around)); i++) {
          const key = j * 4096 + i, list = near.get(key);
          if (list) list.push(house); else near.set(key, [house]);
        }
      }
    }
    return Math.max(0, Math.ceil(left / step + pad - context)) <= Math.min(size - 1, Math.floor(right / step + pad + context))
      && Math.max(0, Math.ceil(top / step + pad - context)) <= Math.min(size - 1, Math.floor(bottom / step + pad + context));
  };
  const frontage = (ring: Point[], left: number, top: number, right: number, bottom: number, props: MapFeature['properties']) => {
    const minX = Math.max(0, Math.ceil(left / step + pad - context));
    const maxX = Math.min(size - 1, Math.floor(right / step + pad + context));
    const minZ = Math.max(0, Math.ceil(top / step + pad - context));
    const maxZ = Math.min(size - 1, Math.floor(bottom / step + pad + context));
    // A row of supports or a free-standing barrier cannot establish an
    // urban frontage. A clipped fragment may belong to a much larger house.
    const height = Number(props?.render_height ?? props?.height ?? 10);
    const base = Number(props?.render_min_height ?? props?.min_height ?? 0);
    const complete = !ring.some(([x,z]) => Math.abs(x) < 1e-5 || Math.abs(z) < 1e-5
      || Math.abs(x-span) < 1e-5 || Math.abs(z-span) < 1e-5);
    if (solidPart(props ?? {}, ring, 1 / toMerc, height - base, complete)) return;
    for (let j = minZ; j <= maxZ; j++) for (let i = minX; i <= maxX; i++) {
      const index = j * size + i;
      if (houses[index] < 3) houses[index]++;
    }
    // Only the real perimeter supplies frontage. A bounding box would pave
    // the space inside an L, a centre point loses the ends of large blocks.
    const strength = height >= 14 ? 2 : 1;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [x, z] = ring[j], dx = ring[i][0] - x, dz = ring[i][1] - z;
      const n = Math.ceil(Math.hypot(dx, dz) / (reach * 0.5));
      for (let k = 0; k < n; k++) {
        const cx = pad + (x + dx * k / n) / step, cz = pad + (z + dz * k / n) / step;
        for (let row = Math.max(0, Math.ceil(cz - radius)); row <= Math.min(size - 1, cz + radius); row++) {
          const r = Math.sqrt(Math.max(0, radius * radius - (row - cz) ** 2));
          for (let col = Math.max(0, Math.ceil(cx - r)); col <= Math.min(size - 1, cx + r); col++) {
            const index = row * size + col;
            if (walls[index] < strength) walls[index] = strength;
          }
        }
      }
    }
  };
  const raised = (p: MapFeature['properties']) => Number(p?.render_min_height ?? p?.min_height ?? 0) > 3;
  for (const f of features.building ?? []) {
    if (raised(f.properties)) continue;
    for (const poly of polygons(f)) {
      if (!poly[0] || poly[0].length < 3) continue;
      const ring = poly[0].map(local);
      let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
      for (const [x, z] of ring) {
        left = Math.min(left, x); right = Math.max(right, x);
        top = Math.min(top, z); bottom = Math.max(bottom, z);
      }
      if (counts(left, top, right, bottom, f.properties, 0, 0)) frontage(ring, left, top, right, bottom, f.properties);
    }
  }
  for (const { dx, dy, vt } of neighbours) {
    const land = vt.layers.landuse;
    for (let i = 0; i < (land?.length ?? 0); i++) {
      const f = land.feature(i), scale = span / land.extent;
      if (f.type !== 3 || !TOWN.test(String(f.properties.class ?? ''))) continue;
      const [x, z, u, v] = f.bbox().map((n, axis) => n * scale + (axis % 2 ? dy : dx) * span + rim * step);
      if (u < 0 || v < 0 || x > wide * step || z > wide * step) continue;
      for (const poly of classifyRings(f.loadGeometry())) {
        fillRings(poly.map(ring => ring.map((p): Point => [(p.x * scale + dx * span) + rim * step, (p.y * scale + dy * span) + rim * step])), wide, step, townland);
      }
    }
    const layer = vt.layers.building, shapes = outlinesOf(vt);
    if (!layer || !shapes) continue;
    const k = span / layer.extent, margin = Math.max((context + pad) * step, around + SECTION * toMerc) / k;
    const x0 = dx * span, z0 = dy * span;
    for (let i = 0; i < layer.length; i++) {
      const from = shapes.polygons[i], to = shapes.polygons[i + 1];
      if (from === to) continue;
      const x = shapes.extents[i * 4], z = shapes.extents[i * 4 + 1], u = shapes.extents[i * 4 + 2], v = shapes.extents[i * 4 + 3];
      if ((dx < 0 && u < layer.extent - margin) || (dx > 0 && x > margin) ||
          (dy < 0 && v < layer.extent - margin) || (dy > 0 && z > margin)) continue;
      const tags = layer.feature(i).properties;
      if (raised(tags)) continue;
      for (let p = from; p < to; p++) {
        const r = shapes.rings[p];
        if (shapes.points[r + 1] - shapes.points[r] < 3) continue;
        const left = shapes.boxes[p * 4] * k + x0, top = shapes.boxes[p * 4 + 1] * k + z0;
        const right = shapes.boxes[p * 4 + 2] * k + x0, bottom = shapes.boxes[p * 4 + 3] * k + z0;
        if (!counts(left, top, right, bottom, tags, dx, dy)) continue;
        frontage(outlinePoints(shapes, r).map((q): Point => [q.x * k + x0, q.y * k + z0]), left, top, right, bottom, tags);
      }
    }
  }
  const cell = (x: number) => Math.min(grid, Math.max(0, Math.round(x / step)));
  const settled = (x: number, z: number) => {
    const at = (v: number) => Math.min(wide, Math.max(0, Math.round(v / step) + rim));
    const need = townland[at(z) * (wide + 1) + at(x)] ? 2 : SETTLED;
    const cx = Math.floor(x / around), cz = Math.floor(z / around);
    const seen = new Set<object>();
    let count = 0;
    for (let j = cz - 1; j <= cz + 1; j++) for (let i = cx - 1; i <= cx + 1; i++) {
      for (const house of near.get(j * 4096 + i) ?? []) {
        const dx = Math.max(house[0] - x, 0, x - house[2]), dz = Math.max(house[1] - z, 0, z - house[3]);
        if (dx * dx + dz * dz > around * around || seen.has(house)) continue;
        seen.add(house);
        count += house[4];
        if (count >= need) return true;
      }
    }
    return false;
  };
  return Object.assign((x: number, z: number, nx: number, nz: number) => {
    const here = cell(z) * stride + cell(x);
    if (open[here]) return false;
    // The disk touches the kerb on this side and extends ~30 m behind
    // it. With no direction (mapped fixtures), require a wall nearby.
    const bx = Math.round((x + nx * reach) / step) + pad;
    const bz = Math.round((z + nz * reach) / step) + pad;
    if (bx < 0 || bz < 0 || bx >= size || bz >= size) return false;
    const back = bz * size + bx;
    if (!walls[back]) return false;
    const land = cell(z + nz * reach) * stride + cell(x + nx * reach);
    return (!!town[here] || !open[land]) &&
      (walls[back] > 1 || houses[back] >= (town[here] || town[land] ? 2 : 3));
  }, { settled });
}
