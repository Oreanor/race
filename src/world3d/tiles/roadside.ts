import { classifyRings, type VectorTile } from '@mapbox/vector-tile';
import type { MapFeature } from '../../game/WaterCollisionController.ts';
import { mercatorX, mercatorY } from '../mercator.ts';
import { fillRings } from './groundVector.ts';
import { solidPart } from './buildingForm.ts';

const TOWN = /^(residential|neighbourhood|suburb|quarter|commercial|retail|industrial|school|college|university|hospital|kindergarten|library)$/;
const OPEN = /^(farmland|farmyard|meadow|orchard|vineyard|forest|wood|wetland|scrub|sand|beach|quarry)$/;

export type Frontage = (x: number, z: number, nx: number, nz: number) => boolean;
type Point = [number, number];
type Neighbour = { dx: number; dy: number; vt: VectorTile };

function polygons({ geometry: g }: MapFeature) {
  return g.type === 'Polygon' ? [g.coordinates as number[][][]]
    : g.type === 'MultiPolygon' ? g.coordinates as number[][][][] : [];
}

/** One worker-local map for paving, crossings and planting. A district label
 * can support a sparse row of houses, but cannot create a street on its own. */
export function builtUpAt(features: Record<string, MapFeature[]>, corner: Point, span: number, toMerc: number,
  neighbours: Neighbour[] = []): Frontage {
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
  const outline = (ring: Point[], props: MapFeature['properties']) => {
    if (ring.length < 3) return;
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
    for (const [x, z] of ring) {
      left = Math.min(left, x); right = Math.max(right, x);
      top = Math.min(top, z); bottom = Math.max(bottom, z);
    }
    const minX = Math.max(0, Math.ceil(left / step + pad - context));
    const maxX = Math.min(size - 1, Math.floor(right / step + pad + context));
    const minZ = Math.max(0, Math.ceil(top / step + pad - context));
    const maxZ = Math.min(size - 1, Math.floor(bottom / step + pad + context));
    if (minX > maxX || minZ > maxZ) return;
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
    for (const poly of polygons(f)) if (poly[0]) outline(poly[0].map(local), f.properties);
  }
  for (const { dx, dy, vt } of neighbours) {
    const layer = vt.layers.building;
    if (!layer) continue;
    const k = span / layer.extent, margin = (context + pad) * step / k;
    for (let i = 0; i < layer.length; i++) {
      const f = layer.feature(i);
      if (f.type !== 3 || raised(f.properties)) continue;
      const [x, z, u, v] = f.bbox();
      if ((dx < 0 && u < layer.extent - margin) || (dx > 0 && x > margin) ||
          (dy < 0 && v < layer.extent - margin) || (dy > 0 && z > margin)) continue;
      for (const [ring] of classifyRings(f.loadGeometry())) {
        outline(ring.map(p => [p.x * k + dx * span, p.y * k + dy * span]), f.properties);
      }
    }
  }
  const cell = (x: number) => Math.min(grid, Math.max(0, Math.round(x / step)));
  return (x, z, nx, nz) => {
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
  };
}
