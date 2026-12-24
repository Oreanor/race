import { polygonPenetrationDepth, type Polygon } from './BuildingCollisions.ts';
import type { MapFeature } from './WaterCollisionController.ts';
import { METERS_PER_DEGREE, type Position } from './VehicleController.ts';

export type Plant = { key: string; position: Position; x: number; z: number; seed: number; bush: boolean; variant: number; garden?: boolean };
/**
 * One straight run of fence, in metres (x east, z south). The green is on its left.
 */
export type FenceEdge = { ax: number; az: number; bx: number; bz: number; seed: number; kind: 'park' | 'largePark' };
export const PLANT_CAP = 1800;
/** Must stay near ThicketCollision's ±900 m solid window so drive-blocking greens stay marked. */
export const FENCE_REACH = 880;
const PLANT_DENSITY = 0.5;
type Area = { rings: Position[][]; bounds: number[]; kind: string };
const M = METERS_PER_DEGREE;
export function plantRandom(x: number, y: number, salt = 0) {
  let h = Math.imul(x ^ 0x45d9f3b, 374761393) ^ Math.imul(y ^ salt, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
export function limitVegetation(plants: Plant[], focusEast: number, focusNorth: number, plantCap = PLANT_CAP) {
  const sorted = plants.map(plant => ({ plant, range: Math.hypot(plant.x - focusEast, plant.z + focusNorth) })).sort((a, b) => a.range - b.range);
  const nearPlants: Plant[] = [], middle: Plant[] = [], far: Plant[] = [];
  for (const { plant, range } of sorted) {
    if (range < 145) nearPlants.push(plant);
    else if (range <= 460) middle.push(plant);
    else far.push(plant);
  }
  const spread = (plants: Plant[], limit: number) => {
    if (plants.length <= limit) return plants;
    const stride = plants.length / limit;
    return Array.from({ length: limit }, (_, index) => plants[Math.floor(index * stride)]);
  };
  const nearLimit = Math.min(450, Math.ceil(plantCap * 0.25));
  const midLimit = Math.min(900, Math.ceil(plantCap * 0.5));
  const farLimit = Math.max(0, plantCap - nearLimit - midLimit);
  const selected = spread(nearPlants, nearLimit)
    .concat(spread(middle, midLimit), spread(far, farLimit));
  if (selected.length >= plantCap) return selected.slice(0, plantCap);
  if (selected.length === sorted.length) return selected;
  const included = new Set(selected.map(plant => plant.key));
  for (const { plant } of sorted) {
    if (selected.length >= plantCap) break;
    if (!included.has(plant.key)) selected.push(plant);
  }
  return selected;
}
function inside(p: Position, ring: Position[]) {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j];
    if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) hit = !hit;
  }
  return hit;
}
function segmentDistance(p: Position, a: Position, b: Position) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}
/** A square cell as one number: a string for every place that is tried was much of the planting. */
const cellKey = (x: number, y: number) => x * 65536 + y;
/**
 * Areas in square cells by their (padded) bounds: a point tests the areas of its cell, not
 * every area of the tile (each tree candidate walked all the obstacles: a fifth of a tile).
 */
function areaGrid(areas: Area[], pad: number, cell = 64) {
  const cells = new Map<number, Area[]>();
  const huge: Area[] = [];
  for (const area of areas) {
    const [a, b, c, d] = area.bounds;
    const x0 = Math.floor((a - pad) / cell), x1 = Math.floor((c + pad) / cell), y0 = Math.floor((b - pad) / cell), y1 = Math.floor((d + pad) / cell);
    // an area spanning a huge number of cells (a big forest) is tested everywhere
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > 4096) { huge.push(area); continue; }
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) {
      const key = cellKey(x, y), list = cells.get(key);
      if (list) list.push(area); else cells.set(key, [area]);
    }
  }
  return (p: Position) => {
    const list = cells.get(cellKey(Math.floor(p[0] / cell), Math.floor(p[1] / cell)));
    return huge.length ? [...(list ?? []), ...huge] : list ?? [];
  };
}

function near(area: Area, p: Position, margin: number) {
  const [a,b,c,d] = area.bounds;
  return p[0] >= a-margin && p[0] <= c+margin && p[1] >= b-margin && p[1] <= d+margin;
}
function containsRings(rings: Position[][], p: Position) { return inside(p, rings[0]) && !rings.slice(1).some(r => inside(p,r)); }
function contains(area: Area, p: Position) { return containsRings(area.rings, p); }
function edgeNear(area: Area, p: Position, margin: number) {
  return area.rings.some(r => r.some((v,i) => segmentDistance(p,v,r[(i+1)%r.length]) < margin));
}
type RoadPiece = {a: Position; b: Position; width: number};
/** the widest `extra` any caller asks for (m): the grid pads each piece by it */
const ROAD_EXTRA_MAX = 2;
const ROAD_CELL = 32;
/** Road pieces in 32 m cells, so a point is tested against its own cell (it ran over every road for every plant). */
const roadGrids = new WeakMap<RoadPiece[], { length: number; cells: Map<number, RoadPiece[]> }>();
function roadGrid(roads: RoadPiece[]) {
  const known = roadGrids.get(roads);
  if (known && known.length === roads.length) return known.cells;
  const cells = new Map<number, RoadPiece[]>();
  for (const r of roads) {
    const pad = r.width + ROAD_EXTRA_MAX;
    const x0 = Math.floor((Math.min(r.a[0], r.b[0]) - pad) / ROAD_CELL), x1 = Math.floor((Math.max(r.a[0], r.b[0]) + pad) / ROAD_CELL);
    const y0 = Math.floor((Math.min(r.a[1], r.b[1]) - pad) / ROAD_CELL), y1 = Math.floor((Math.max(r.a[1], r.b[1]) + pad) / ROAD_CELL);
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > 2500) continue; // a broken, endless piece
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) {
      const key = cellKey(x, y), list = cells.get(key);
      if (list) list.push(r); else cells.set(key, [r]);
    }
  }
  roadGrids.set(roads, { length: roads.length, cells });
  return cells;
}
function onRoad(roads: RoadPiece[], p: Position, extra = 0) {
  const list = roadGrid(roads).get(cellKey(Math.floor(p[0] / ROAD_CELL), Math.floor(p[1] / ROAD_CELL)));
  if (!list) return false;
  return list.some(r => {
    const pad = r.width + extra;
    return p[0] >= Math.min(r.a[0], r.b[0]) - pad && p[0] <= Math.max(r.a[0], r.b[0]) + pad
      && p[1] >= Math.min(r.a[1], r.b[1]) - pad && p[1] <= Math.max(r.a[1], r.b[1]) + pad
      && segmentDistance(p, r.a, r.b) < pad;
  });
}
/** Dense planting band (still open lawn between trees). */
const DENSE = /^(wood|forest|park|garden)$/;
/** Woods block driving. Park railings are individual breakable sections. */
const SOLID = /^(wood|forest)$/;
const SOFT = /^(park|garden)$/;
const TREE_SPACING = 8;
const TREE_KEEP = 0.62;
function featureKind(feature: MapFeature) {
  return String(feature.properties?.subclass ?? feature.properties?.class ?? '');
}
export function isThicketKind(kind: string) {
  return SOLID.test(kind);
}
export function isSoftGreenKind(kind: string) {
  return SOFT.test(kind);
}
export type VegetationInput = {
  green: MapFeature[];
  obstacles: MapFeature[];
  roads: MapFeature[];
  focus: Position;
  origin: Position;
  plantCap?: number;
  /** The 3D tile already plans its own street rows. */
  roadside?: boolean;
  reachScale?: number;
  /** fence planning radius in meters (default FENCE_REACH); whole-tile planning passes more */
  fenceReach?: number;
};

// Yield throughout preparation and sampling so tile arrivals never monopolize a frame.
export function* planVegetation(input: VegetationInput): Generator<null, Plant[]> {
  const cos = Math.cos(input.origin[1] * Math.PI / 180);
  const local = (p: Position): Position => [(p[0]-input.origin[0])*M*cos, (p[1]-input.origin[1])*M];
  const focus = local(input.focus);
  const reachScale = input.reachScale ?? 1;
  const plantCap = input.plantCap ?? PLANT_CAP;
  const greens: Area[] = [], obstacles: Area[] = [];
  let steps = 0;
  for (const [features, target] of [[input.green, greens], [input.obstacles, obstacles]] as const) {
    for (const f of features) {
      if (++steps % 64 === 0) yield null;
      const kind = String(f.properties?.subclass ?? f.properties?.class ?? '');
      if (target === greens && !/^(wood|forest|park|garden|grass|grassland|meadow|village_green|scrub|shrubbery|flowerbed)$/.test(kind)) continue;
      const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates as Position[][]] : f.geometry.type === 'MultiPolygon' ? f.geometry.coordinates as Position[][][] : [];
      for (const poly of polys) {
        const rings = poly.map(r => r.map(local)).filter(r => r.length >= 3);
        if (!rings.length) continue;
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (const p of rings[0]) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); }
        const area = {rings,bounds:[x0,y0,x1,y1],kind};
        if (near(area,focus,700 * reachScale)) target.push(area);
      }
    }
  }
  const roads: {a: Position; b: Position; width: number}[] = [];
  const roadsideLines: { points: Position[]; width: number }[] = [];
  for (const f of input.roads) {
    if (++steps % 64 === 0) yield null;
    if (f.properties?.brunnel === 'tunnel') continue;
    const kind = String(f.properties?.class ?? '');
    const width = /path|foot|cycle|pedestrian|steps/.test(kind) ? 4 : /motorway|trunk|primary/.test(kind) ? 17 : /secondary|tertiary/.test(kind) ? 12 : 8;
    const lines = f.geometry.type === 'LineString' ? [f.geometry.coordinates as Position[]] : f.geometry.type === 'MultiLineString' ? f.geometry.coordinates as Position[][] : [];
    for (const line of lines) {
      const points = line.map(local);
      const roadReach = 720 * reachScale;
      if (input.roadside !== false && width > 4 && points.some(point => Math.hypot(point[0] - focus[0], point[1] - focus[1]) <= roadReach)) roadsideLines.push({ points, width });
      for (let i=1;i<points.length;i++) {
        const a=points[i-1],b=points[i];
        if (Math.min(a[0],b[0])>focus[0]+roadReach || Math.max(a[0],b[0])<focus[0]-roadReach || Math.min(a[1],b[1])>focus[1]+roadReach || Math.max(a[1],b[1])<focus[1]-roadReach) continue;
        roads.push({a,b,width});
      }
    }
  }
  const plants: Plant[] = [];
  // Overlapping wood and park polygons use the same planting grid.
  // Assign the cultivated sites first regardless of vector layer order.
  const thick = greens.filter(area => DENSE.test(area.kind)).sort((a, b) => Number(SOFT.test(b.kind)) - Number(SOFT.test(a.kind)));
  // obstacles and woods by cell (padded by the largest plant radius used below)
  const obstaclesAt = areaGrid(obstacles, 4);
  const thickAt = areaGrid(thick, 0);
  const bands: { areas: Area[]; spacing: number; reach: number; keep: number; tag: string; inset: number; min: number }[] = [
    { areas: thick, spacing: TREE_SPACING, reach: 700 * reachScale, keep: TREE_KEEP, tag: 'b', inset: 0, min: 0 },
    { areas: greens.filter(area => /^(scrub|shrubbery|flowerbed)$/.test(area.kind)), spacing: 8.5, reach: 430 * reachScale, keep: 0.72, tag: 's', inset: 1.4, min: 0 },
    { areas: greens.filter(area => /^(grass|grassland|meadow|village_green)$/.test(area.kind)), spacing: 15, reach: 520 * reachScale, keep: 0.4, tag: 'g', inset: 2.2, min: 0 },
  ];
  for (const band of bands) {
    const seen = new Set<number>();
    for (const area of band.areas) {
      const x0 = Math.max(area.bounds[0], focus[0] - band.reach), y0 = Math.max(area.bounds[1], focus[1] - band.reach);
      const x1 = Math.min(area.bounds[2], focus[0] + band.reach), y1 = Math.min(area.bounds[3], focus[1] + band.reach);
      for (let gx = Math.floor(x0 / band.spacing); gx <= Math.ceil(x1 / band.spacing); gx++) {
        for (let gy = Math.floor(y0 / band.spacing); gy <= Math.ceil(y1 / band.spacing); gy++) {
          if (++steps % 128 === 0) yield null;
          const cell = cellKey(gx, gy);
          if (seen.has(cell)) continue;
          const p: Position = [(gx + 0.18 + plantRandom(gx, gy, 11) * 0.64) * band.spacing, (gy + 0.18 + plantRandom(gx, gy, 29) * 0.64) * band.spacing];
          if (Math.hypot(p[0] - focus[0], p[1] - focus[1]) > band.reach) continue;
          if (!near(area, p, 0) || !contains(area, p)) continue;
          if (plantRandom(gx, gy) > band.keep * PLANT_DENSITY) continue;
          if (band.tag !== 'b' && thickAt(p).some(other => near(other, p, 0) && contains(other, p))) continue;
          if (Math.hypot(p[0] - focus[0], p[1] - focus[1]) < band.min) continue;
          const bush = band.tag === 's' || plantRandom(gx, gy, 47) < (band.tag === 'b' ? 0.28 : 0.34);
          if (band.tag !== 'b' && edgeNear(area, p, band.inset)) continue;
          const radius = bush ? 1.6 : 2.4;
          if (obstaclesAt(p).some(block => near(block, p, radius) && (contains(block, p) || edgeNear(block, p, radius)))) continue;
          if (onRoad(roads, p)) continue;
          seen.add(cell);
          plants.push({ key: `${band.tag}:${gx}:${gy}`, position: [input.origin[0] + p[0] / (M * cos), input.origin[1] + p[1] / M], x: p[0], z: -p[1],
            seed: plantRandom(gx, gy, 71), bush, variant: Math.floor(plantRandom(gx, gy, 97) * 3), garden: SOFT.test(area.kind) });
        }
      }
    }
  }
  const seen = new Set<number>();
  for (const line of roadsideLines) {
    const spacing = line.width >= 12 ? 13 : 16;
    let traveled = 0;
    for (let segment = 1; segment < line.points.length; segment++) {
      const a = line.points[segment - 1], b = line.points[segment];
      const dx = b[0] - a[0], dy = b[1] - a[1];
      const length = Math.hypot(dx, dy);
      if (length < 0.1) continue;
      const start = spacing - (traveled % spacing);
      for (let along = start; along < length; along += spacing) {
        if (++steps % 128 === 0) yield null;
        const t = along / length;
        const center: Position = [a[0] + dx * t, a[1] + dy * t];
        if (Math.hypot(center[0] - focus[0], center[1] - focus[1]) > 650 * reachScale) continue;
        const centerX = Math.round(center[0] / spacing), centerY = Math.round(center[1] / spacing);
        for (const side of [-1, 1]) {
          const offset = line.width + 3.5 + plantRandom(centerX, centerY, 19) * 1.8;
          const p: Position = [center[0] - dy / length * offset * side, center[1] + dx / length * offset * side];
          if (onRoad(roads, p, 1)) continue;
          const gx = Math.round(p[0] / 3), gy = Math.round(p[1] / 3);
          const cell = cellKey(gx, gy);
          if (seen.has(cell)) continue;
          if (plantRandom(gx, gy, 113) >= PLANT_DENSITY) continue;
          const bush = plantRandom(gx, gy, 47) < 0.2;
          const radius = bush ? 2 : 3.5;
          if (obstaclesAt(p).some(block => near(block, p, radius) && (contains(block, p) || edgeNear(block, p, radius)))) continue;
          seen.add(cell);
          const seed = plantRandom(gx, gy, 71);
          plants.push({
            key: `r:${gx}:${gy}`,
            position: [input.origin[0] + p[0] / (M * cos), input.origin[1] + p[1] / M],
            x: p[0], z: -p[1],
            seed, bush,
            variant: Math.floor(plantRandom(gx, gy, 97) * 3),
          });
        }
      }
      traveled += length;
    }
  }
  return limitVegetation(plants, focus[0], focus[1], plantCap);
}

/** A railing shorter than this (m) between two gaps encloses nothing. */
const FENCE_MIN_RUN = 20;
/** A pocket garden (m²) stays open to the street. */
const FENCE_MIN_PARK = 2000;
/** How far (m) into the park a railing may step back, from a pavement or round a bus stop. */
const FENCE_SETBACK = 6;
/** A step this long (m) is still the same railing. A gate is wider. */
const FENCE_JOIN = 2.5;

/** Drop the points a straight railing does without (Douglas-Peucker). */
function straighten(points: Position[], tolerance: number): Position[] {
  const a = points[0], b = points[points.length - 1];
  const dx = b[0] - a[0], dy = b[1] - a[1], length = Math.hypot(dx, dy);
  let far = 0, at = 0;
  for (let i = 1; i + 1 < points.length; i++) {
    const [x, y] = points[i];
    const off = length ? Math.abs((x - a[0]) * dy - (y - a[1]) * dx) / length : Math.hypot(x - a[0], y - a[1]);
    if (off > far) { far = off; at = i; }
  }
  if (far <= tolerance) return [a, b];
  return [...straighten(points.slice(0, at + 1), tolerance).slice(0, -1), ...straighten(points.slice(at), tolerance)];
}

/** Street-facing outside edges of parks only: a park has someone to fence it, while the
 * edge of a wood or a field is no boundary. The railing steps back from the pavement and
 * round a bus stop. Only a road, a path or a building opens it.
 * Gardens, interior clearings, lakes and tiny traffic islands stay unfenced.
 * `fits`: room for a railing here; null where no street runs past at all. */
export function* planParkFences(input: VegetationInput, fits: (x: number, z: number) => boolean | null): Generator<null, FenceEdge[]> {
  const cos = Math.cos(input.origin[1] * Math.PI / 180);
  const local = (p: Position): Position => [(p[0] - input.origin[0]) * M * cos, (p[1] - input.origin[1]) * M];
  const focus = local(input.focus);
  const reach = input.fenceReach ?? FENCE_REACH;
  const edges: FenceEdge[] = [];
  // Claim the full run before cutting a gate. Otherwise a second matching
  // outline can add a fence across the opening, even in reverse order.
  const runs = new Set<string>();
  const endKey = ([x, y]: Position) => Math.round(x * 4) + ',' + Math.round(y * 4);
  let steps = 0;
  for (const feature of input.green) {
    if (featureKind(feature) !== 'park') continue;
    const polys = feature.geometry.type === 'Polygon' ? [feature.geometry.coordinates as Position[][]]
      : feature.geometry.type === 'MultiPolygon' ? feature.geometry.coordinates as Position[][][] : [];
    for (const poly of polys) {
      const ring = poly[0]?.map(local);
      if (!ring || ring.length < 3) continue;
      let turn = 0;
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i], b = ring[(i + 1) % ring.length];
        turn += a[0] * b[1] - b[0] * a[1];
      }
      const area = Math.abs(turn) / 2;
      if (area < FENCE_MIN_PARK) continue;
      const kind = area >= 10_000 ? 'largePark' : 'park';
      // A vector feature ID survives clipping and reversal on a neighbouring tile.
      const seed = plantRandom(Number(feature.id) || Math.round(poly[0][0][0] * 1e5), feature.id ? 0 : Math.round(poly[0][0][1] * 1e5), 211);
      const first = edges.length;
      // A stretch runs from gap to gap, round the corners of the park.
      type Stretch = { length: number; edges: FenceEdge[]; from: Position; to: Position };
      const stretches: Stretch[] = [];
      let stretch: Stretch | undefined, closed = true;
      const emit = (into: Stretch, run: Position[]) => {
        if (run.length < 2) return;
        const line = straighten(run, 0.35);
        for (let i = 1; i < line.length; i++) {
          const length = Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]);
          into.length += length;
          if (length < 0.3) continue;
          const [p, q] = turn > 0 ? [line[i - 1], line[i]] : [line[i], line[i - 1]];
          const u = endKey(p), v = endKey(q), key = u < v ? u + ':' + v : v + ':' + u;
          if (runs.has(key)) continue;
          runs.add(key);
          const edge: FenceEdge = { ax: p[0], az: -p[1], bx: q[0], bz: -q[1], kind, seed };
          edges.push(edge);
          into.edges.push(edge);
        }
      };
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i], b = ring[(i + 1) % ring.length];
        const dx = b[0] - a[0], dy = b[1] - a[1];
        const length = Math.hypot(dx, dy);
        if (length < 0.1) continue;
        const count = Math.ceil(length);
        const inward = Math.sign(turn) / length, nx = -dy * inward, ny = dx * inward;
        let run: Position[] = [];
        for (let j = 0; j <= count; j++) {
          if (++steps % 256 === 0) yield null;
          const x = a[0] + dx * j / count, y = a[1] + dy * j / count;
          let point: Position | undefined;
          if (Math.hypot(x - focus[0], y - focus[1]) <= reach) for (let d = 0; d <= FENCE_SETBACK; d += 0.5) {
            const px = x + nx * d, py = y + ny * d, fit = fits(px, -py);
            if (fit === null) break;
            if (!fit || (d > 0 && !inside([px, py], ring))) continue;
            point = [px, py];
            break;
          }
          if (!point) { closed = false; continue; }
          const step = stretch ? Math.hypot(point[0] - stretch.to[0], point[1] - stretch.to[1]) : Infinity;
          if (!stretch || step > FENCE_JOIN) {
            if (stretch) { emit(stretch, run); closed = false; }
            stretches.push(stretch = { length: 0, edges: [], from: point, to: point });
            run = [point];
          } else {
            if (!run.length) run.push(stretch.to);
            if (step > 1e-6) run.push(point);
          }
          stretch.to = point;
        }
        if (stretch) emit(stretch, run);
      }
      // The contour has no beginning: the last stretch can run on into the first.
      if (!closed && stretch) {
        const head = stretches[0];
        if (Math.hypot(head.from[0] - stretch.to[0], head.from[1] - stretch.to[1]) <= FENCE_JOIN) {
          emit(stretch, [stretch.to, head.from]);
          if (head !== stretch) head.length = stretch.length = head.length + stretch.length;
        }
        const stubs = new Set(stretches.filter(s => s.length < FENCE_MIN_RUN).flatMap(s => s.edges));
        if (stubs.size) edges.splice(first, Infinity, ...edges.slice(first).filter(e => !stubs.has(e)));
      }
      // A small park can have a street on every side but no mapped path.
      // Leave a four-metre gate on its longest side in that case.
      if (closed && edges.length > first) {
        const length = (e: FenceEdge) => Math.hypot(e.bx - e.ax, e.bz - e.az);
        const e = edges.slice(first).reduce((a, b) => length(a) > length(b) ? a : b);
        const t = 0.5 - 2 / length(e);
        if (t <= 0.15) edges.splice(edges.indexOf(e), 1);
        else {
          const dx = (e.bx - e.ax) * t, dz = (e.bz - e.az) * t;
          edges.push({ ...e, ax: e.bx - dx, az: e.bz - dz });
          e.bx = e.ax + dx;
          e.bz = e.az + dz;
        }
      }
    }
  }
  return edges;
}

// Woods/forests stay solid. Parks/gardens are open lawn — only planted trees stop the car.
export class ThicketCollision {
  origin: Position = [0, 0];
  solids: { rings: Polygon; bounds: number[] }[] = [];
  soft: Area[] = [];
  roads: { a: Position; b: Position; width: number }[] = [];
  local(p: Position): Position { return [(p[0] - this.origin[0]) * M * Math.cos(this.origin[1] * Math.PI / 180), (p[1] - this.origin[1]) * M]; }
  update(origin: Position, greens: MapFeature[], roads: MapFeature[]) {
    this.origin = [...origin];
    this.solids = [];
    this.soft = [];
    for (const feature of greens) {
      const kind = featureKind(feature);
      const solid = isThicketKind(kind);
      const soft = isSoftGreenKind(kind);
      if (!solid && !soft) continue;
      const polys = feature.geometry.type === 'Polygon' ? [feature.geometry.coordinates as Polygon] : feature.geometry.type === 'MultiPolygon' ? feature.geometry.coordinates as Polygon[] : [];
      for (const poly of polys) {
        const rings = poly.map(ring => ring.map(point => this.local(point))).filter(ring => ring.length >= 3);
        if (!rings.length) continue;
        const outer = rings[0];
        const bounds = [Math.min(...outer.map(p => p[0])), Math.min(...outer.map(p => p[1])), Math.max(...outer.map(p => p[0])), Math.max(...outer.map(p => p[1]))];
        if (bounds[2] < -900 || bounds[0] > 900 || bounds[3] < -900 || bounds[1] > 900) continue;
        if (solid) this.solids.push({ rings, bounds });
        else this.soft.push({ rings, bounds, kind });
      }
    }
    this.roads = [];
    for (const feature of roads) {
      if (feature.properties?.brunnel === 'tunnel') continue;
      const kind = String(feature.properties?.class ?? '');
      const width = /path|foot|cycle|pedestrian|steps/.test(kind) ? 4 : /motorway|trunk|primary/.test(kind) ? 17 : /secondary|tertiary/.test(kind) ? 12 : 8;
      const lines = feature.geometry.type === 'LineString' ? [feature.geometry.coordinates as Position[]] : feature.geometry.type === 'MultiLineString' ? feature.geometry.coordinates as Position[][] : [];
      for (const line of lines) for (let i = 1; i < line.length; i++) this.roads.push({ a: this.local(line[i - 1]), b: this.local(line[i]), width });
    }
  }
  blocked(from: Position, to: Position) {
    if (!this.solids.length && !this.soft.length) return false;
    const start = this.local(from), end = this.local(to);
    const count = Math.max(1, Math.ceil(Math.hypot(end[0] - start[0], end[1] - start[1]) / 0.45));
    const startDepth = this.depth(start);
    for (let step = 0; step <= count; step++) {
      const t = step / count;
      const point: Position = [start[0] + (end[0] - start[0]) * t, start[1] + (end[1] - start[1]) * t];
      const depth = this.depth(point);
      if (startDepth === 0 && depth > 0) return true;
      if (startDepth > 0 && depth > startDepth + 1e-4) return true;
    }
    return startDepth > 0 && this.depth(end) >= startDepth - 1e-4;
  }
  private depth(point: Position) {
    if (onRoad(this.roads, point, 1.6)) return 0;
    let deepest = 0;
    const radius = 1.15;
    for (const solid of this.solids) {
      const [x0, y0, x1, y1] = solid.bounds;
      if (point[0] + radius < x0 || point[0] - radius > x1 || point[1] + radius < y0 || point[1] - radius > y1) continue;
      deepest = Math.max(deepest, polygonPenetrationDepth(point, radius, solid.rings));
    }
    if (deepest === 0) deepest = this.treeDepth(point);
    return deepest;
  }
  /** Same plant grid as planVegetation dense band — open grass between trees stays free. */
  private treeDepth(point: Position) {
    let deepest = 0;
    const reach = TREE_SPACING + 2.6;
    for (const area of this.soft) {
      if (!near(area, point, reach)) continue;
      const gx0 = Math.floor((point[0] - reach) / TREE_SPACING);
      const gx1 = Math.ceil((point[0] + reach) / TREE_SPACING);
      const gy0 = Math.floor((point[1] - reach) / TREE_SPACING);
      const gy1 = Math.ceil((point[1] + reach) / TREE_SPACING);
      for (let gx = gx0; gx <= gx1; gx++) {
        for (let gy = gy0; gy <= gy1; gy++) {
          if (plantRandom(gx, gy) > TREE_KEEP * PLANT_DENSITY) continue;
          const plant: Position = [
            (gx + 0.18 + plantRandom(gx, gy, 11) * 0.64) * TREE_SPACING,
            (gy + 0.18 + plantRandom(gx, gy, 29) * 0.64) * TREE_SPACING,
          ];
          if (!contains(area, plant) || onRoad(this.roads, plant)) continue;
          const bush = plantRandom(gx, gy, 47) < 0.28;
          const hit = bush ? 1.35 : 1.85;
          const dist = Math.hypot(point[0] - plant[0], point[1] - plant[1]);
          if (dist < hit) deepest = Math.max(deepest, hit - dist);
        }
      }
    }
    return deepest;
  }
}
