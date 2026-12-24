// Vector ground: terrain grid plus crisp land-use polygons and water, all
// lying exactly on the terrain mesh. Every polygon is triangulated, then cut
// along the terrain cells and their diagonals; each piece takes its heights from
// the terrain triangle it sits in, so nothing floats or digs into a slope.
// Water follows the level of its banks; the terrain under it is
// lowered, which gives a real shore slope.

import earcut from 'earcut';
import { classifyRings, type VectorTile } from '@mapbox/vector-tile';
import { DEM_SIZE, sampleDem } from './dem.ts';
import { restoreSummits } from './summits.ts';
import { roadSegments } from './roadStyle.ts';
import { desertness, nearDesert } from './desertGround.ts';
import { ICE, POLAR, tundraCover } from './flora.ts';
import { hypot } from './hypot.ts';
import { surfaceMetadata, surfaceIndexType, type SurfaceBounds, type SurfaceCells } from './surfaceGeometry.ts';
import { EARTH_RADIUS, latFromMercator } from '../mercator.ts';

type Pt = [number, number];
type Rgb = [number, number, number];
type WaterArea = {
  rings: Pt[][];
  box: readonly [number, number, number, number];
  level: number;
  profile?: WaterProfile;
};

const DIVISIONS = 8;
type WaterProfile = { span: number; heights: number[] };

function surfaceAt(area: Pick<WaterArea, 'profile' | 'level'>, x: number, z: number) {
  const profile = area.profile;
  if (!profile) return area.level;
  const u = Math.max(0, Math.min(1, x / profile.span)) * DIVISIONS;
  const v = Math.max(0, Math.min(1, z / profile.span)) * DIVISIONS;
  const i = Math.min(DIVISIONS-1, Math.floor(u)), j = Math.min(DIVISIONS-1, Math.floor(v));
  const a = u-i, b = v-j, n = DIVISIONS+1, k = j*n+i, h = profile.heights;
  return a+b <= 1 ? h[k]*(1-a-b) + h[k+1]*a + h[k+n]*b
    : h[k+n+1]*(a+b-1) + h[k+1]*(1-b) + h[k+n]*(1-a);
}

export type GroundMesh = {
  positions: Float32Array;
  ground: Float32Array;
  colors: Uint8Array;
  index: Uint16Array | Uint32Array;
  bounds?: SurfaceBounds;
  cells?: SurfaceCells;
  /** Water only: distance to the shore (m). Red marks pools, green the surf, blue a low sandy seabed. */
  shore?: Float32Array;
  /** overlays only: how far into a soft edge a vertex is, 0 (solid) … 255 (gone) */
  edge?: Uint8Array;
  /** Urban overlays: 0 ordinary, 1 residential, 2 service, 3 retail, 4 civic. */
  yard?: Uint8Array;
};

export type GroundData = {
  /** grid heights after carving the water beds, (grid+1)² — visual mesh / roads */
  heights: Float32Array;
  /**
   * Drive surface (grid+1)²: the ground exactly as drawn — dry points as they are, a wet
   * point at its dry neighbours' height (not under the water), as the shore cells draw
   * the bank. On a beach the car stands on the sand it sees.
   */
  driveHeights: Float32Array;
  /** water surface level per grid point (NaN on dry land) */
  waterLevel: Float32Array;
  /** The same polygons and levels used to draw the water and cut its banks. */
  waterAreas: WaterArea[];
  terrain: GroundMesh;
  /** overlays, drawn over the terrain in this order */
  layers: GroundMesh[];
  water: GroundMesh;
};
export type GroundHeights = Pick<GroundData, 'heights' | 'driveHeights' | 'waterLevel' | 'waterAreas'>;
/** The planting pass uses the same coastline as the ground, before the tile leaves the worker. */
type BuiltGround = GroundData & { onBeach?: (x: number, z: number) => boolean };

/**
 * A big outline's edges (a river: thousands of them) sorted into bands of z, once an outline:
 * a point is then tried against the edges of its own band, not all of them. The test itself
 * and its answer are the same (an edge can only be crossed at a z between its two ends).
 */
type EdgeBands = { z0: number; perZ: number; bands: Float64Array[] };
const edgeBands = new WeakMap<Pt[][], EdgeBands | null>();
function bandsOf(rings: Pt[][]): EdgeBands | null {
  let edges = 0, z0 = Infinity, z1 = -Infinity;
  for (const ring of rings) {
    edges += ring.length;
    for (const point of ring) { if (point[1] < z0) z0 = point[1]; if (point[1] > z1) z1 = point[1]; }
  }
  if (edges < 48 || !(z1 > z0)) return null;
  const count = Math.min(512, Math.ceil(edges / 6));
  const perZ = count / (z1 - z0);
  const band = (z: number) => Math.max(0, Math.min(count - 1, Math.floor((z - z0) * perZ)));
  const lists: number[][] = Array.from({ length: count }, () => []);
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const a = ring[i], b = ring[j];
      if (!(a[1] === a[1] && b[1] === b[1])) return null;
      const from = band(Math.min(a[1], b[1])), to = band(Math.max(a[1], b[1]));
      for (let k = from; k <= to; k++) lists[k].push(a[0], a[1], b[0], b[1]);
    }
  }
  return { z0, perZ, bands: lists.map((list) => new Float64Array(list)) };
}

function inside(x: number, z: number, rings: Pt[][]) {
  let index = edgeBands.get(rings);
  if (index === undefined) edgeBands.set(rings, index = bandsOf(rings));
  if (index) {
    const edges = index.bands[Math.max(0, Math.min(index.bands.length - 1, Math.floor((z - index.z0) * index.perZ)))];
    let crossed = false;
    for (let e = 0; e < edges.length; e += 4) {
      const az = edges[e + 1], bz = edges[e + 3];
      if ((az > z) !== (bz > z) && x < (edges[e + 2] - edges[e]) * (z - az) / (bz - az) + edges[e]) crossed = !crossed;
    }
    return crossed;
  }
  let hit = false;
  for (let r = 0; r < rings.length; r++) {
    const ring = rings[r];
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const a = ring[i], b = ring[j];
      if ((a[1] > z) !== (b[1] > z) && x < (b[0] - a[0]) * (z - a[1]) / (b[1] - a[1]) + a[0]) hit = !hit;
    }
  }
  return hit;
}

const AREA_CELLS_FROM = 6, AREA_GRID = 16;
type AreaCells = { x0: number; z0: number; x1: number; z1: number; perX: number; perZ: number; lists: Int32Array[] };
const areaCells = new WeakMap<readonly WaterArea[], AreaCells | null>();
/** The areas asked about last, and their cells: a road's heights ask about the same ones again and again. */
let lastAreas: readonly WaterArea[] = [], lastCells: AreaCells | null = null;
/** The areas by the cells of a 16 × 16 grid over all of them (null: boxes that cannot be gridded). */
function cellsOf(areas: readonly WaterArea[]): AreaCells | null {
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (const { box } of areas) {
    if (!(box[0] <= box[2] && box[1] <= box[3])) return null;
    x0 = Math.min(x0, box[0]); z0 = Math.min(z0, box[1]); x1 = Math.max(x1, box[2]); z1 = Math.max(z1, box[3]);
  }
  if (!(x1 > x0 && z1 > z0) || !Number.isFinite(x1 - x0) || !Number.isFinite(z1 - z0)) return null;
  const perX = AREA_GRID / (x1 - x0), perZ = AREA_GRID / (z1 - z0);
  const cell = (v: number, from: number, per: number) => Math.max(0, Math.min(AREA_GRID - 1, Math.floor((v - from) * per)));
  const lists: number[][] = Array.from({ length: AREA_GRID * AREA_GRID }, () => []);
  areas.forEach(({ box }, i) => {
    for (let cz = cell(box[1], z0, perZ); cz <= cell(box[3], z0, perZ); cz++) {
      for (let cx = cell(box[0], x0, perX); cx <= cell(box[2], x0, perX); cx++) lists[cz * AREA_GRID + cx].push(i);
    }
  });
  return { x0, z0, x1, z1, perX, perZ, lists: lists.map((list) => Int32Array.from(list)) };
}

// Called for every road vertex of a tile and many times a frame in the game: plain indexed
// reads (destructuring the box here was the hottest line of the whole tile build).
function waterAreaIn(areas: readonly WaterArea[], x: number, z: number): WaterArea | null {
  let best: WaterArea | null = null;
  if (areas.length > AREA_CELLS_FROM) {
    // a tile with many ponds and river pieces: only those whose box reaches the point's cell
    if (areas !== lastAreas) {
      let cells = areaCells.get(areas);
      if (cells === undefined) areaCells.set(areas, cells = cellsOf(areas));
      lastAreas = areas; lastCells = cells;
    }
    const cells = lastCells;
    if (cells) {
      if (!(x >= cells.x0 && x <= cells.x1 && z >= cells.z0 && z <= cells.z1)) return null;
      const cx = Math.min(AREA_GRID - 1, Math.floor((x - cells.x0) * cells.perX)), cz = Math.min(AREA_GRID - 1, Math.floor((z - cells.z0) * cells.perZ));
      const list = cells.lists[cz * AREA_GRID + cx];
      for (let k = 0; k < list.length; k++) {
        const area = areas[list[k]], box = area.box;
        if (x < box[0] || x > box[2] || z < box[1] || z > box[3]) continue;
        if ((!best || surfaceAt(area, x, z) > surfaceAt(best, x, z)) && inside(x, z, area.rings)) best = area;
      }
      return best;
    }
  }
  for (let i = 0; i < areas.length; i++) {
    const area = areas[i], box = area.box;
    if (x < box[0] || x > box[2] || z < box[1] || z > box[3]) continue;
    // an area no higher than the answer cannot change it
    if ((!best || surfaceAt(area, x, z) > surfaceAt(best, x, z)) && inside(x, z, area.rings)) best = area;
  }
  return best;
}

export function waterLevelIn(areas: readonly WaterArea[], x: number, z: number): number | null {
  const area = waterAreaIn(areas, x, z);
  return area && surfaceAt(area, x, z);
}

const BACKGROUND = '#93c272';
/** untagged ground in a desert (desertGround): warm and light, so the ground shader gives it a sand grain */
const DESERT = '#dcc597';
const BANK = '#cdc4ad';
const BANK_SOIL = '#a48a6c';
const EXPOSED_SOIL = '#bca27b';
/** a beach strip: lighter than the stony lip of a cliff */
export const BEACH = '#efe3c2';
/** Metres of uninterrupted sand before grass can start to blend in. */
const SEA_SAND_M = 8;
/** land this close to the water (m) is a slope, not a step. A higher lip is a cliff and stays one. */
const GENTLE_BANK = 0.9;
/** Shore samples below this rise are pulled down to the sea in carveGround. */
const BANK_SNAP = 1.5;
/** A bank's lip is chamfered: a bank this high (m) over the water or more gets one. */
const LIP_MIN = 0.35;
/** the chamfer takes this share of the bank's height, at most LIP_MAX m */
const LIP_SHARE = 0.36;
export const LIP_MAX = 1.8;
/** it reaches this many times its depth into the land: flattened, not a round bead */
const LIP_WIDTH = 4;
/** Sample a quadratic slope in three faces, flattening towards dry land. */
const LIP_FACES = 3;
/** past a road's half width (m): its shoulder and walks, where the bank is not chamfered */
const ROAD_CLEAR = 4;
/** a shore's pieces this close (m) to a straight run are chamfered along the run */
const LIP_STRAIGHT = 0.4;
/** a run's chamfer is fitted to the roads by it in lengths of at most this (m) */
const LIP_PIECE = 12;
/** past a footpath's half width (m) */
const PATH_CLEAR = 0.5;
const GREEN = '#93c272';
const WOOD = '#68a25e';
const WETLAND = '#8dbf88';
const EARTH = '#b8a07e';
/** A wood's edge fades out over this many metres past its outline, not cut off as with a knife. */
export const WOOD_FADE_M = 12;
const GRASS_FADE_M = 6;
const EARTH_FADE_M = 4;
/** an airfield's ground, its aprons and its strips (grey keeps the plain colour in the ground shader) */
const CONCRETE = '#cfcdc6';
const APRON = '#bdbbb3';
const RUNWAY = '#606366';
const TAXIWAY = '#7c7f82';

/** An airfield's paving from the `aeroway` layer: the field and its aprons; null for the rest. */
export function aerowayColor(cls: string): string | null {
  if (cls === 'aerodrome') return CONCRETE;
  if (cls === 'apron') return APRON;
  if (cls === 'runway') return RUNWAY;
  if (cls === 'taxiway') return TAXIWAY;
  return null;
}
/** strips drawn from the aeroway lines, metres across */
const STRIP_WIDTH: Record<string, number> = { runway: 45, taxiway: 18 };

function hex(c: string): Rgb {
  const v = Number.parseInt(c.slice(1), 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

const DISTRICT = /^(residential|neighbourhood|suburb|quarter)$/;
const COURT = '#d6c6ad';
const PLAZA = '#c9baa6';
const CAMPUS = '#e0cab5';
const SERVICE = '#b7bab8';
const PARKING = '#acadab';

function isParking(cls: string, sub: string) {
  return cls === 'parking' || sub === 'parking';
}

export function landColor(layer: string, cls: string, sub: string): string | null {
  // a historic site or a protected area (Giza's plateau, a UNESCO zone) says nothing of what grows there
  if (layer === 'park') return cls === 'historic' || cls === 'protected_area' ? null : GREEN;
  if (layer === 'landcover') {
    if (cls === 'wood') return WOOD;
    if (cls === 'sand' || cls === 'beach') return BEACH;
    if (cls === 'rock') return '#d6d2c8';
    if (cls === 'ice') return '#f3f6f6';
    if (cls === 'wetland') return WETLAND;
    return GREEN;
  }
  if (isParking(cls, sub)) return PARKING;
  if (/park(?!ing)|grass|cemetery|pitch|playground|garden/.test(cls) || /park(?!ing)|garden/.test(sub)) return GREEN;
  if (DISTRICT.test(cls)) return COURT;
  if (/school|hospital|university|college|kindergarten|library/.test(cls)) return CAMPUS;
  if (/commercial|retail/.test(cls)) return PLAZA;
  if (/industrial|railway|military/.test(cls)) return SERVICE;
  if (/stadium|track/.test(cls)) return '#d5d3c9';
  // bare earth: building sites, waste ground, tips and pits (the ground shader gives it soil)
  if (/construction|brownfield|greenfield|landfill|quarry/.test(cls)) return EARTH;
  return null;
}

class Builder {
  positions: number[] = [];
  ground: number[] = [];
  colors: number[] = [];
  index: number[] = [];
  shore: number[] = [];
  /** by vertex, only those of a soft edge */
  edge = new Map<number, number>();
  /** Convex polygon (x, z, height), fan-triangulated, facing up. `fade`: 0 … 1, how far a point is into a soft edge. */
  polygon(points: [number, number, number][], rgb: Rgb, shore?: number[], tint?: (x: number, z: number, h: number) => Rgb, fade?: (x: number, z: number) => number) {
    if (points.length < 3) return;
    const start = this.positions.length / 3;
    for (let i = 0; i < points.length; i++) {
      const [x, z, h] = points[i];
      this.positions.push(x, 0, z);
      this.ground.push(h);
      const color = tint ? tint(x, z, h) : rgb;
      this.colors.push(color[0], color[1], color[2]);
      if (shore) this.shore.push(shore[i]);
      if (fade) this.soften(start + i, fade(x, z));
    }
    this.fan(points, start);
  }
  /** A piece lying on the ground: `polygon` with its corners as they were cut, and their heights beside them. */
  lay(points: Pt[], heights: number[], rgb: Rgb, tint?: (x: number, z: number, h: number) => Rgb, fade?: (x: number, z: number) => number) {
    if (points.length < 3) return;
    const start = this.positions.length / 3;
    for (let i = 0; i < points.length; i++) {
      const x = points[i][0], z = points[i][1], h = heights[i];
      this.positions.push(x, 0, z);
      this.ground.push(h);
      const color = tint ? tint(x, z, h) : rgb;
      this.colors.push(color[0], color[1], color[2]);
      if (fade) this.soften(start + i, fade(x, z));
    }
    this.fan(points, start);
  }
  private soften(vertex: number, fade: number) {
    // most of a meadow is not in its soft edge: note the points that are, and one to say that the mesh has any
    const soft = Math.round(255 * Math.max(0, Math.min(1, fade)));
    if (soft || !this.edge.size) this.edge.set(vertex, soft);
  }
  private fan(points: readonly (readonly number[])[], start: number) {
    const a = points[0], b = points[1], c = points[2];
    const cross = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    for (let i = 1; i + 1 < points.length; i++) {
      // CCW seen from above (x right, z down) means cross < 0
      if (cross < 0) this.index.push(start, start + i, start + i + 1);
      else this.index.push(start, start + i + 1, start + i);
    }
  }
  done(withShore = false): GroundMesh {
    const positions = new Float32Array(this.positions), ground = new Float32Array(this.ground);
    const Index = surfaceIndexType(ground.length);
    const index = new Index(this.index);
    const edge = this.edge.size ? new Uint8Array(ground.length) : undefined;
    for (const [i, e] of this.edge) edge![i] = e;
    return {
      positions, ground, index, ...surfaceMetadata(positions, ground, index),
      colors: new Uint8Array(this.colors),
      shore: withShore ? new Float32Array(this.shore) : undefined,
      edge,
    };
  }
}

/**
 * A far tile's mesh with each of its points stored once. A polygon is cut along the terrain's cells and
 * every piece has corners of its own, so a point stood in the buffer two or three times and was shaded as
 * often. Only points alike in all they carry are made one, and the triangles keep their order: the mesh's
 * bounds and cells stay as they are.
 */
function pointsOnce(mesh: GroundMesh): GroundMesh {
  const { positions, ground, colors, shore, edge, yard } = mesh, count = ground.length;
  const places = new Int32Array(positions.buffer), heights = new Int32Array(ground.buffer), shores = shore && new Int32Array(shore.buffer);
  let size = 1;
  while (size < count * 2) size <<= 1;
  const table = new Int32Array(size).fill(-1), renamed = new Uint32Array(count);
  let n = 0;
  for (let v = 0; v < count; v++) {
    const x = places[v * 3], y = places[v * 3 + 1], z = places[v * 3 + 2], h = heights[v];
    const r = colors[v * 3], g = colors[v * 3 + 1], b = colors[v * 3 + 2];
    let slot = Math.imul(x, 0x9e3779b1) ^ Math.imul(z, 0x85ebca77) ^ Math.imul(r << 16 | g << 8 | b, 0x165667b1) ^ Math.imul(edge ? edge[v] : 0, 0x2545f491);
    slot = (slot ^ slot >>> 15) & size - 1;
    let at = table[slot];
    for (; at >= 0; at = table[slot = slot + 1 & size - 1]) {
      if (places[at * 3] === x && places[at * 3 + 2] === z && places[at * 3 + 1] === y && heights[at] === h
        && colors[at * 3] === r && colors[at * 3 + 1] === g && colors[at * 3 + 2] === b
        && (!edge || edge[at] === edge[v]) && (!yard || yard[at] === yard[v]) && (!shores || shores[at] === shores[v])) break;
    }
    if (at < 0) {
      // no point moves past the one being read: the kept ones are gathered at the head of the same arrays
      at = table[slot] = n++;
      places[at * 3] = x; places[at * 3 + 1] = y; places[at * 3 + 2] = z; heights[at] = h;
      colors[at * 3] = r; colors[at * 3 + 1] = g; colors[at * 3 + 2] = b;
      if (edge) edge[at] = edge[v];
      if (yard) yard[at] = yard[v];
      if (shores) shores[at] = shores[v];
    }
    renamed[v] = at;
  }
  const index = new (surfaceIndexType(n))(mesh.index.length);
  for (let i = 0; i < index.length; i++) index[i] = renamed[mesh.index[i]];
  return {
    ...mesh, index, positions: positions.slice(0, n * 3), ground: ground.slice(0, n), colors: colors.slice(0, n * 3),
    shore: shore?.slice(0, n), edge: edge?.slice(0, n), yard: yard?.slice(0, n),
  };
}

/** Liang–Barsky: clip a segment to the tile square [0, extent]². */
export function clipSegment(ax: number, ay: number, bx: number, by: number, extent: number): [number, number, number, number] | null {
  let t0 = 0, t1 = 1;
  const dx = bx - ax, dy = by - ay;
  const p = [-dx, dx, -dy, dy];
  const q = [ax, extent - ax, ay, extent - ay];
  for (let i = 0; i < 4; i++) {
    if (p[i] === 0) { if (q[i] < 0) return null; continue; }
    const r = q[i] / p[i];
    if (p[i] < 0) { if (r > t1) return null; if (r > t0) t0 = r; }
    else { if (r < t0) return null; if (r < t1) t1 = r; }
  }
  return [ax + dx * t0, ay + dy * t0, ax + dx * t1, ay + dy * t1];
}

/** Keep the part of a convex polygon where a·x + b·z + c ≥ 0. A polygon wholly there comes back itself, not a copy. */
export function clipHalf(poly: Pt[], a: number, b: number, c: number): Pt[] {
  let kept = 0;
  for (let i = 0; i < poly.length; i++) if (a * poly[i][0] + b * poly[i][1] + c >= 0) kept++;
  if (kept === poly.length) return poly;
  const out: Pt[] = [];
  if (!kept) return out;
  const last = poly.length - 1, first = a * poly[0][0] + b * poly[0][1] + c;
  for (let i = 0, dp = first; i <= last; i++) {
    const p = poly[i], q = i < last ? poly[i + 1] : poly[0];
    const dq = i < last ? a * q[0] + b * q[1] + c : first;
    if (dp >= 0) out.push(p);
    if ((dp >= 0) !== (dq >= 0)) {
      const t = dp / (dp - dq);
      out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
    }
    dp = dq;
  }
  return out;
}

export { roadSegments };

/**
 * The soft edge round a polygon: a band `width` wide outside each edge and a fan round each
 * outer corner, with each point's share of the way out (0 at the outline, 1 at the band's far
 * side). Edges along the line the source cut the wood at, on or past the tile's border, get none:
 * the next tile draws the wood on from there. A real edge just past the border still fades into this tile.
 */
export function featherBands(rings: Pt[][], width: number, span: number, include?: (p: Pt, q: Pt) => boolean): { band: Pt[]; fade: (x: number, z: number) => number }[] {
  const out: { band: Pt[]; fade: (x: number, z: number) => number }[] = [];
  const eps = span * 1e-4;
  rings.forEach((ring, r) => {
    // a cut runs straight along the outermost line of what is left
    const low = [0, 1].map(i => Math.min(...ring.map(p => p[i]))), high = [0, 1].map(i => Math.max(...ring.map(p => p[i])));
    const border = (p: Pt, q: Pt) => [0, 1].some(i => Math.abs(p[i] - q[i]) < eps
      && (p[i] <= eps && p[i] < low[i] + eps || p[i] >= span - eps && p[i] > high[i] - eps));
    let area = 0;
    for (let i = 0; i < ring.length; i++) {
      const p = ring[i], q = ring[(i + 1) % ring.length];
      area += p[0] * q[1] - q[0] * p[1];
    }
    // outward from the wood: away from an outline's inside, into a hole
    const side = (area > 0 ? 1 : -1) * (r ? -1 : 1);
    const pts = ring.length > 1 && ring[0][0] === ring.at(-1)![0] && ring[0][1] === ring.at(-1)![1] ? ring.slice(0, -1) : ring;
    const normals: (Pt | null)[] = pts.map((p, i) => {
      const q = pts[(i + 1) % pts.length], dx = q[0] - p[0], dz = q[1] - p[1], len = Math.hypot(dx, dz);
      return len < 1e-9 || border(p, q) ? null : [dz / len * side, -dx / len * side];
    });
    const count = pts.length;
    /** the turn from edge i's normal to the next edge's at their shared corner; null with no band on either */
    const turnAt = (i: number) => {
      const a = normals[i], b = normals[(i + 1) % count];
      return a && b ? Math.atan2(a[0] * b[1] - a[1] * b[0], a[0] * b[0] + a[1] * b[1]) : null;
    };
    /** In an inner corner two bands would lie over each other and thicken: split them along the corner's bisector. */
    const splitInner = (band: Pt[], corner: number, keep: Pt) => {
      const turn = turnAt(corner);
      if (turn == null || side * turn >= -1e-3) return band;
      const a = normals[corner]!, b = normals[(corner + 1) % count]!, v = pts[(corner + 1) % count];
      const m: Pt = [-(a[1] + b[1]), a[0] + b[0]];
      const s = Math.sign((keep[0] - v[0]) * m[0] + (keep[1] - v[1]) * m[1]) || 1;
      return clipHalf(band, s * m[0], s * m[1], -s * (m[0] * v[0] + m[1] * v[1]));
    };
    pts.forEach((p, i) => {
      const nrm = normals[i];
      if (!nrm) return;
      const q = pts[(i + 1) % count];
      if (include && !include(p, q)) return;
      let band: Pt[] = [p, q, [q[0] + nrm[0] * width, q[1] + nrm[1] * width], [p[0] + nrm[0] * width, p[1] + nrm[1] * width]];
      band = splitInner(splitInner(band, (i - 1 + count) % count, q), i, p);
      if (band.length >= 3) out.push({ band, fade: (x, z) => ((x - p[0]) * nrm[0] + (z - p[1]) * nrm[1]) / width });
      // round an outer corner from this edge's band to the next one's
      const next = normals[(i + 1) % count];
      const turn = turnAt(i);
      if (!next || turn == null) return;
      const outer = side * turn > 0;
      if (!outer || Math.abs(turn) < 1e-3) return;
      const steps = Math.max(1, Math.ceil(Math.abs(turn) / (Math.PI / 8)));
      const start = Math.atan2(nrm[1], nrm[0]);
      for (let k = 0; k < steps; k++) {
        const a0 = start + turn * k / steps, a1 = start + turn * (k + 1) / steps;
        const fan: Pt[] = [q, [q[0] + Math.cos(a0) * width, q[1] + Math.sin(a0) * width], [q[0] + Math.cos(a1) * width, q[1] + Math.sin(a1) * width]];
        out.push({ band: fan, fade: (x, z) => Math.hypot(x - q[0], z - q[1]) / width });
      }
    });
  });
  return out;
}

/** Allow one cell beyond the pavement. The next row of vertices
 * contributes to the road even when it runs near a grid line. */
export function roadMask(grid: number, cs: number, segs: number[]): Uint8Array {
  const n = grid + 1;
  const mask = new Uint8Array(n * n);
  for (let s = 0; s < segs.length; s += 5) {
    const ax = segs[s], az = segs[s + 1], bx = segs[s + 2], bz = segs[s + 3];
    const reach = segs[s + 4] + cs;
    const i0 = Math.max(0, Math.ceil((Math.min(ax, bx) - reach) / cs)), i1 = Math.min(grid, Math.floor((Math.max(ax, bx) + reach) / cs));
    const j0 = Math.max(0, Math.ceil((Math.min(az, bz) - reach) / cs)), j1 = Math.min(grid, Math.floor((Math.max(az, bz) + reach) / cs));
    const dx = bx - ax, dz = bz - az, len2 = dx * dx + dz * dz || 1;
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const k = j * n + i;
      if (mask[k]) continue;
      const x = i * cs, z = j * cs;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / len2));
      if (Math.hypot(x - ax - t * dx, z - az - t * dz) <= reach) mask[k] = 1;
    }
  }
  return mask;
}

/**
 * DEM noise makes the grid lumpy under the pavement (±1–3 m from one 30-odd m cell to
 * the next: humps and dips a road never has). Each grid point under a road is set on
 * the plane that best fits the road points round it (2 cells each way, the nearer the
 * more) and, lightly, its eight neighbours (so a road's line alone never leaves the
 * plane loose across it). A plane fits itself: an even grade stays exact even at a
 * road's end or in a bend, where an average would pull it off. Water and the tile's
 * edge stay as they are, so tiles still meet.
 */
export function flattenUnderRoads(H: Float32Array, grid: number, mask: Uint8Array, wet: Uint8Array, passes = 2,
  rowPasses?: Uint8Array) {
  const n = grid + 1, R = 2;
  // Fade the fit into courtyards over the same stencil. An axis-aligned
  // enclosure test left isolated raw DEM peaks between skew streets.
  // Four adjacent paved samples (or eight distant ones) give full support.
  // Water and missing neighbours keep their original dry bank or edge.
  const support = new Uint8Array(H.length);
  for (let j = 1; j < grid; j++) for (let i = 1; i < grid; i++) {
    const k = j * n + i;
    if (wet[k]) continue;
    if (mask[k]) { support[k] = 8; continue; }
    if (i < R || i > grid - R || j < R || j > grid - R
      || wet[k-1] || wet[k+1] || wet[k-n] || wet[k+n]) continue;
    let weight = 0;
    for (let dj = -R; dj <= R; dj++) for (let di = -R; di <= R; di++) {
      const p = k + dj * n + di;
      if (mask[p] && !wet[p]) weight += Math.abs(di) <= 1 && Math.abs(dj) <= 1 ? 2 : 1;
    }
    support[k] = Math.min(8, weight);
  }
  // Estimate the remaining loss of broad relief only after the road has
  // been smoothed. A bump in the raw samples must never be added back.
  const restore = passes >= 3;
  const noise = 0.15; // metres of residual movement after road smoothing
  const next = new Float32Array(H.length);
  for (let pass = 0; pass < passes + Number(restore); pass++) {
    const correcting = pass === passes;
    next.set(H);
    for (let j = 1; j < grid; j++) for (let i = 1; i < grid; i++) {
      const k = j * n + i;
      if (!support[k] || (!correcting && rowPasses && pass >= rowPasses[j])) continue;
      // weighted least squares h = a + b·di + c·dj, solved at the point (a)
      let sw = 0, sx = 0, sy = 0, sxx = 0, sxy = 0, syy = 0, sh = 0, sxh = 0, syh = 0;
      for (let dj = -R; dj <= R; dj++) for (let di = -R; di <= R; di++) {
        const ii = i + di, jj = j + dj;
        if (ii < 0 || jj < 0 || ii > grid || jj > grid) continue;
        const kk = jj * n + ii;
        if (wet[kk]) continue; // the carved bed would drag the road down
        const near = Math.abs(di) <= 1 && Math.abs(dj) <= 1;
        const w = mask[kk] ? 1 / (1 + di * di + dj * dj) : near ? 0.15 : 0;
        if (!w) continue;
        const h = H[kk];
        sw += w; sx += w * di; sy += w * dj; sxx += w * di * di; sxy += w * di * dj; syy += w * dj * dj;
        sh += w * h; sxh += w * di * h; syh += w * dj * h;
      }
      // Cramer on [[sw sx sy] [sx sxx sxy] [sy sxy syy]] · [a b c] = [sh sxh syh]
      const det = sw * (sxx * syy - sxy * sxy) - sx * (sx * syy - sxy * sy) + sy * (sx * sxy - sxx * sy);
      if (Math.abs(det) < 1e-6) continue;
      const fitted = (sh * (sxx * syy - sxy * sxy) - sx * (sxh * syy - sxy * syh) + sy * (sxh * sxy - sxx * syh)) / det;
      // On a broad hill each pass removes almost the same amount. Undo
      // that trend for the three baseline passes. Extra smoothing on
      // small Mercator cells still suppresses short road undulations.
      const shift = support[k] / 8 * (fitted - H[k]);
      // Fade the correction out continuously on nearly level roads.
      const gain = correcting ? -3 * shift * shift / (shift * shift + noise * noise) : 1;
      next[k] = H[k] + gain * shift;
    }
    H.set(next);
  }
}

/** Segments bucketed on a square grid: a point only looks at the segments near it. */
class SegmentGrid {
  private cells = new Map<number, number[]>();
  /** ax, az, bx, bz each */
  private segs: number[] = [];
  private size: number;
  private reach: number;
  constructor(size: number, reach: number) {
    this.size = size;
    this.reach = reach;
  }
  private key(i: number, j: number) { return i * 73856093 ^ j * 19349663; }
  add(a: Pt, b: Pt) {
    const index = this.segs.push(a[0], a[1], b[0], b[1]) - 4, r = this.reach, c = this.size;
    for (let j = Math.floor((Math.min(a[1], b[1]) - r) / c); j <= Math.floor((Math.max(a[1], b[1]) + r) / c); j++)
      for (let i = Math.floor((Math.min(a[0], b[0]) - r) / c); i <= Math.floor((Math.max(a[0], b[0]) + r) / c); i++) {
        const k = this.key(i, j), list = this.cells.get(k);
        if (list) list.push(index); else this.cells.set(k, [index]);
      }
  }
  /** Distance to the nearest segment. Only hits inside the reach write a closest point. */
  distance(x: number, z: number, closest?: Pt) {
    let best = this.reach;
    const near = this.cells.get(this.key(Math.floor(x / this.size), Math.floor(z / this.size)));
    if (!near) return best;
    const segs = this.segs;
    for (let i = 0; i < near.length; i++) {
      const s = near[i], ax = segs[s], az = segs[s + 1], dx = segs[s + 2] - ax, dz = segs[s + 3] - az;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
      const ex = x - ax - t * dx, ez = z - az - t * dz;
      // no nearer than it is along either axis: most segments of a cell need no root
      if (Math.abs(ex) >= best || Math.abs(ez) >= best) continue;
      const d = hypot(ex, ez);
      if (d >= best) continue;
      best = d;
      if (closest) { closest[0] = ax + t * dx; closest[1] = az + t * dz; }
    }
    return best;
  }
}

/**
 * Even-odd fill of polygon rings over the grid points (i·cs, j·cs): per grid row,
 * the crossings of every edge, filled between pairs. O(edges × rows) instead of
 * O(points × vertices) for a point-by-point test.
 */
export function fillRings(rings: Pt[][], grid: number, cs: number, mask = new Uint8Array((grid + 1) ** 2)): Uint8Array {
  const n = grid + 1;
  const rows: number[][] = new Array(n);
  for (const ring of rings) for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j];
    if (a[1] === b[1]) continue;
    // one row either side of the span: the crossing test below decides, as the point test does
    const lo = Math.max(0, Math.floor(Math.min(a[1], b[1]) / cs) - 1), hi = Math.min(grid, Math.ceil(Math.max(a[1], b[1]) / cs) + 1);
    for (let r = lo; r <= hi; r++) {
      const z = r * cs;
      if ((a[1] > z) === (b[1] > z)) continue;
      (rows[r] ??= []).push((b[0] - a[0]) * (z - a[1]) / (b[1] - a[1]) + a[0]);
    }
  }
  for (let r = 0; r < n; r++) {
    if (!rows[r]) continue;
    const xs = rows[r].sort((p, q) => p - q);
    // inside exactly when an odd number of crossings lie right of the point: xs[2k] <= x < xs[2k+1]
    for (let k = 0; k + 1 < xs.length; k += 2) {
      let i = Math.max(0, Math.floor(xs[k] / cs) - 1);
      while (i * cs < xs[k]) i++;
      for (; i <= grid && i * cs < xs[k + 1]; i++) mask[r * n + i] = 1;
    }
  }
  return mask;
}

function terrainSampler(H: Float32Array, grid: number, cs: number) {
  const n = grid + 1;
  return (x: number, z: number) => {
    const u = Math.min(grid, Math.max(0, x / cs)), v = Math.min(grid, Math.max(0, z / cs));
    const i = Math.min(grid - 1, Math.floor(u)), j = Math.min(grid - 1, Math.floor(v));
    const fu = u - i, fv = v - j;
    const ha = H[j * n + i], hb = H[j * n + i + 1], hc = H[(j + 1) * n + i], hd = H[(j + 1) * n + i + 1];
    return fu + fv <= 1 ? ha + (hb - ha) * fu + (hc - ha) * fv : hd + (hc - hd) * (1 - fu) + (hb - hd) * (1 - fv);
  };
}

// Between terrain triangle edges the bank is linear. Its minimum is at a ring
// vertex or a crossing with a grid line or the x + z diagonal of a cell.
function lowestBank(rings: Pt[][], cs: number, heightAt: (x: number, z: number) => number) {
  let low = Infinity;
  for (const ring of rings) for (let i = 0; i < ring.length; i++) {
    const [x, z] = ring[i], [u, v] = ring[(i + 1) % ring.length];
    low = Math.min(low, heightAt(x, z));
    const crossings = (a: number, b: number) => {
      for (let k = Math.floor(Math.min(a, b) / cs) + 1; k * cs < Math.max(a, b); k++) {
        const t = (k * cs - a) / (b - a);
        low = Math.min(low, heightAt(x + t * (u - x), z + t * (v - z)));
      }
    };
    crossings(x, u);
    crossings(z, v);
    crossings(x + z, u + v);
  }
  return low;
}

/** how far from the shore the surf is drawn (m); the sea's mesh is finer up to there */
const SURF_REACH = 45;
/** the sea this near to sand (m) has the full surf, and only a lapping at the edge from the second distance on */
const SURF_SAND = [50, 110] as const;
/** the surf by the distance to the nearest sand, as the water's green: a lapping under quays and rocks, breakers on a beach */
export function surfOn(sand: number) {
  const t = Math.max(0, Math.min(1, (SURF_SAND[1] - sand) / (SURF_SAND[1] - SURF_SAND[0])));
  return Math.round(255 * (0.4 + 0.6 * t * t * (3 - 2 * t)));
}

/** Polygons of a layer in tile-local Mercator metres. */
function polygonReader(vt: VectorTile, span: number) {
  return (name: string, only?: string) => {
    const layer = vt.layers[name];
    const out: { rings: Pt[][]; props: Record<string, unknown> }[] = [];
    if (!layer) return out;
    const k = span / layer.extent;
    for (let f = 0; f < layer.length; f++) {
      const feature = layer.feature(f);
      if (feature.type !== 3 || only && feature.properties.class !== only) continue;
      for (const polygon of classifyRings(feature.loadGeometry())) {
        const rings = polygon.map((ring) => ring.map((p) => [p.x * k, p.y * k] as Pt)).filter((r) => r.length >= 3);
        if (rings.length) out.push({ rings, props: feature.properties });
      }
    }
    return out;
  };
}

/** Intermediate grids are immutable once shared with another tile's filter. */
export function surveyGround(vt: VectorTile, span: number, grid: number, dem: Float32Array | null, metersScale: number) {
  const n = grid + 1;
  const cs = span / grid;
  const H = new Float32Array(n * n);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) H[j * n + i] = dem ? sampleDem(dem, i / grid * DEM_SIZE, j / grid * DEM_SIZE) : 0;
  const heightAt = terrainSampler(H, grid, cs);
  const polygonsOf = polygonReader(vt, span);
  const onRoad = roadMask(grid, cs, roadSegments(vt, span, metersScale));

  // ---- water: level from the banks, carve the bed --------------------------
  const waters = polygonsOf('water').map((w) => {
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    for (const [x, z] of w.rings[0]) { x0 = Math.min(x0, x); z0 = Math.min(z0, z); x1 = Math.max(x1, x); z1 = Math.max(z1, z); }
    const ocean = w.props.class === 'ocean';
    const fitBank = !ocean && x0 > 0 && z0 > 0 && x1 < span && z1 < span;
    return { ...w, contacts: new Map<number, { lo: number; hi: number }[]>(), level: 0, profile: undefined as WaterProfile | undefined, pool: w.props.class === 'swimming_pool', ocean, fitBank, box: [x0, z0, x1, z1] as const };
  }).filter(({box:[x0,z0,x1,z1]}) => x1 > 0 && z1 > 0 && x0 < span && z0 < span);
  // Water polygons overlap and touch (a river drawn over the ocean, big water cut into
  // chunks along straight lines). An edge with water on both sides is no shore: no foam,
  // no shallows along it, and the pieces it joins share one level.
  const waterAt = (x: number, z: number, skip = -1) => {
    for (let k = 0; k < waters.length; k++) {
      const w = waters[k], box = w.box;
      if (k !== skip && !w.pool && x >= box[0] && x <= box[2] && z >= box[1] && z <= box[3] && inside(x, z, w.rings)) return k;
    }
    return -1;
  };
  /** the other water across this edge of water k, or -1 if it is a real shore */
  const across = (k: number, a: Pt, b: Pt) => {
    const dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz) || 1;
    const nx = -dz / len, nz = dx / len, mx = (a[0] + b[0]) / 2, mz = (a[1] + b[1]) / 2;
    const one = waterAt(mx + nx, mz + nz), two = waterAt(mx - nx, mz - nz);
    if (one < 0 || two < 0) return -1;
    return one !== k ? one : two !== k ? two : k;
  };
  return { H, onRoad, waters, polygonsOf, across, heightAt, span, grid };
}

type Survey = ReturnType<typeof surveyGround>;
type Water = Survey['waters'][number];
type Bank = { w: Water; lo: number; hi: number };

// Intervals occupied just inside a tile side. Even/odd crossings include
// islands and work for both pre-clipped polygons and buffered vector tiles.
function waterIntervals(w: Water, axis: number, at: number, span: number): Bank[] {
  const values: number[] = [];
  for (const ring of w.rings) for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i+1) % ring.length];
    if ((a[axis] > at) === (b[axis] > at)) continue;
    const t = (at - a[axis]) / (b[axis] - a[axis]);
    values.push(a[1-axis] + t * (b[1-axis] - a[1-axis]));
  }
  values.sort((a,b) => a-b);
  const out: Bank[] = [];
  for (let i = 1; i < values.length; i += 2) {
    const lo = Math.max(0, values[i-1]), hi = Math.min(span, values[i]);
    if (hi > lo) out.push({ w, lo, hi });
  }
  return out;
}

/** Resolve surfaces before any tile carves its bed. A common edge is not a
 * bank. Only positive-length wet contacts join, never a pair of corners. */
export function resolveWater(tiles: { dx: number; dy: number; survey: Survey }[]) {
  const parent = new Map<Water, Water>();
  function root(w: Water): Water {
    let r = w;
    while (parent.has(r)) r = parent.get(r)!;
    if (w !== r) parent.set(w, r);
    return r;
  }
  function join(a: Water, b: Water) {
    const x = root(a), y = root(b);
    if (x !== y) {
      parent.set(x, y);
      a.fitBank = b.fitBank = false; // never move one piece of a shared surface
    }
  }
  function cut(w: Water, side: number, interval: { lo: number; hi: number }) {
    const sides = w.contacts;
    const list = sides.get(side) ?? [];
    list.push({ lo: interval.lo, hi: interval.hi });
    sides.set(side, list);
  }
  for (const { dx, dy, survey } of tiles) {
    const { waters, across, span } = survey;
    waters.forEach((w,k) => {
      if (w.pool) return;
      for (const ring of w.rings) for (let i = 0; i < ring.length; i++) {
        const other = across(k, ring[i], ring[(i+1) % ring.length]);
        if (other >= 0) join(w, waters[other]);
      }
    });
    for (const axis of [0,1]) {
      const next = tiles.find(t => t.dx === dx+1-axis && t.dy === dy+axis);
      if (!next) continue;
      const left = waters.filter(w => w.box[axis+2] >= span).flatMap(w => waterIntervals(w, axis, span-1e-6, span));
      const right = next.survey.waters.filter(w => w.box[axis] <= 0).flatMap(w => waterIntervals(w, axis, 1e-6, span));
      for (const a of left) for (const b of right) {
        if (a.w.pool !== b.w.pool || Math.min(a.hi,b.hi) <= Math.max(a.lo,b.lo)) continue;
        join(a.w, b.w);
        const contact = { lo: Math.max(a.lo,b.lo), hi: Math.min(a.hi,b.hi) };
        cut(a.w, axis*2+1, contact);
        cut(b.w, axis*2, contact);
      }
    }
  }

  type Station = { x: number; z: number; h: number };
  const samples = new Map<Water, Station[]>(), sea = new Set<Water>();
  for (const { dx, dy, survey: { waters, across, heightAt, span, grid } } of tiles) {
    waters.forEach((w,k) => {
      const group = root(w);
      if (w.ocean) sea.add(group);
      if (sea.has(group)) return;
      const values = samples.get(group) ?? [];
      samples.set(group, values);
      const outline = w.rings[0], step = span / (4 * grid);
      for (let i = 0; i < outline.length; i++) {
        const a = outline[i], b = outline[(i+1) % outline.length];
        if (!w.pool && across(k,a,b) >= 0) continue;
        // Anchor samples to the grid, so splitting a straight bank doesn't
        // change its weight or the phase of its low-bank samples.
        const axis = Math.abs(b[0]-a[0]) >= Math.abs(b[1]-a[1]) ? 0 : 1;
        const lo = Math.max(0, Math.min(a[axis],b[axis])), hi = Math.min(span, Math.max(a[axis],b[axis]));
        const cross = 1-axis;
        const side = a[cross] === b[cross] && (a[cross] === 0 || a[cross] === span)
          ? w.contacts.get(cross*2 + Number(a[cross] === span)) : undefined;
        for (let j = Math.ceil(lo/step - 0.5); (j+0.5)*step < hi; j++) {
          const u = (j+0.5)*step;
          if (side?.some(band => u >= band.lo && u <= band.hi)) continue;
          const t = (u-a[axis])/(b[axis]-a[axis]);
          const v = a[cross] + t*(b[cross]-a[cross]);
          if (v >= 0 && v <= span) {
            const x = axis ? v : u, z = axis ? u : v;
            values.push({ x: dx+x/span, z: dy+z/span, h: heightAt(x,z) });
          }
        }
      }
    });
  }
  // Tiny ponds or an entirely submerged window may have no bank stations.
  // Pool all fallback vertices too, independent of the order tiles arrived.
  const fallback = new Map<Water, Station[]>();
  for (const { dx, dy, survey: { waters, heightAt, span } } of tiles) for (const w of waters) {
    const group = root(w);
    if (sea.has(group) || samples.get(group)?.length) continue;
    const points = fallback.get(group) ?? [];
    for (const p of w.rings[0]) points.push({ x: dx+p[0]/span, z: dy+p[1]/span, h: heightAt(...p) });
    fallback.set(group, points);
  }
  for (const [group, points] of fallback) samples.set(group, points);
  // A 3x3 window moves with the worker. At a shared vertex only stations
  // less than one tile away are guaranteed to occur in both windows.
  // Taper their weights near the limit. Compact lakes keep a single p10.
  function bankLevel(values: Station[], x: number, z: number, fallback: number) {
    const weights = new Float64Array(values.length);
    let sum = 0, peak = 0;
    for (let i = 0; i < values.length; i++) {
      const p = values[i], d = Math.max(Math.abs(p.x-x), Math.abs(p.z-z));
      const w = weights[i] = Math.max(0, Math.min(1, (1-d)*4));
      sum += w;
      peak = Math.max(peak, w);
    }
    let target = (sum-peak)*0.1;
    for (let i = 0; i < values.length; i++) if ((target -= weights[i]) < 0) return values[i].h;
    return fallback;
  }
  for (const values of samples.values()) values.sort((a,b) => a.h-b.h || a.x-b.x || a.z-b.z);
  for (const { dx, dy, survey: { waters, span } } of tiles) {
    const profiles = new Map<Water, WaterProfile>();
    for (const w of waters) {
      const group = root(w), values = samples.get(group);
      if (sea.has(group) || !values?.length) continue;
      w.level = values[Math.floor((values.length-1)*0.1)].h;
      if (!w.contacts.size || w.pool) continue;
      let profile = profiles.get(group);
      if (!profile) {
        const heights = [];
        for (let j = 0; j <= DIVISIONS; j++) for (let i = 0; i <= DIVISIONS; i++)
          heights.push(bankLevel(values, dx+i/DIVISIONS, dy+j/DIVISIONS, w.level));
        profile = { span, heights };
        profiles.set(group, profile);
      }
      w.profile = profile;
    }
  }
}

export function carveGround(survey: Survey) {
  const { H, onRoad, waters, polygonsOf, across, span, grid } = survey;
  const n = grid + 1, cs = span/grid;
  const wet = new Uint8Array(n * n);
  const waterLevel = new Float32Array(n * n).fill(Number.NaN);
  for (const w of waters) {
    const [x0, z0, x1, z1] = w.box;
    const depth = w.pool ? 1.6 : 2.4;
    const within = fillRings(w.rings, grid, cs);
    w.fitBank &&= !within.includes(1);
    // Scan conversion is half-open. A shared cut is wet on both copies.
    for (const [side, bands] of w.contacts) for (const { lo, hi } of bands) {
      const fixed = side % 2 ? grid : 0;
      // The final sample belongs to the next interval except at a tile
      // corner where the same water continues across the other side too.
      const perpendicular = side < 2 ? 3 : 1;
      const wraps = hi === span && w.contacts.get(perpendicular)?.some(b =>
        fixed === 0 ? b.lo === 0 : b.hi === span);
      for (let t = Math.ceil(lo/cs); t < grid && t*cs < hi; t++)
        within[side < 2 ? t*n+fixed : fixed*n+t] = 1;
      if (wraps) within[side < 2 ? grid*n+fixed : fixed*n+grid] = 1;
    }
    // shoreline segments, to find the grid points just outside the bank
    const shore = new SegmentGrid(cs * 2, cs * 1.4);
    for (const ring of w.rings) for (let i = 0; i < ring.length; i++) shore.add(ring[i], ring[(i + 1) % ring.length]);
    const nearShore = (x: number, z: number) => shore.distance(x, z) < cs * 1.4;
    for (let j = Math.max(0, Math.ceil(z0 / cs) - 1); j <= Math.min(grid, Math.floor(z1 / cs) + 1); j++)
      for (let i = Math.max(0, Math.ceil(x0 / cs) - 1); i <= Math.min(grid, Math.floor(x1 / cs) + 1); i++) {
        const level = surfaceAt(w, i*cs, j*cs);
        if (within[j * n + i]) {
          H[j * n + i] = Math.min(H[j * n + i], level - depth);
          wet[j * n + i] = 1;
          waterLevel[j * n + i] = Number.isFinite(waterLevel[j * n + i])
            ? Math.max(waterLevel[j * n + i], level)
            : level;
        } else if (!w.pool && Math.abs(H[j * n + i] - level) < BANK_SNAP && nearShore(i * cs, j * cs)) {
          // Only the low bank shares the water's height range. A hillside or a lower
          // terrace beside the pond keeps its own elevation.
          // A level beach meets the sea exactly. Dipping it like a riverbank
          // exposes an 8 cm vertical face through the last wash of the waves.
          H[j * n + i] = Math.min(H[j * n + i], w.ocean ? level : level - 0.08);
          // remember the water next door so roads can stay above it
          waterLevel[j * n + i] = Number.isFinite(waterLevel[j * n + i])
            ? Math.max(waterLevel[j * n + i], level)
            : level;
        }
      }
  }

  return { H, wet, onRoad, waterLevel, waters, polygonsOf, across };
}

type Prepared = ReturnType<typeof carveGround>;

type GroundContext = (dx: number, dy: number) => Prepared | undefined;
type VectorContext = (dx: number, dy: number) => VectorTile | undefined;

// A repeated local fit spreads with the square root of the pass count.
// Keep at least the reach of three passes on a 24 m grid as Mercator
// cells shrink. Use world northing so a shared row gets the same fit
// from either tile, even where the pass count changes.
function smoothRoads(own: Prepared, grid: number, cell: number, north?: number, context?: GroundContext) {
  const maxPasses = 9;
  const count = (row: number) => {
    if (north == null) return 3;
    const metres = cell / Math.cosh((north - row * cell) / EARTH_RADIUS);
    return Math.max(3, Math.min(maxPasses, Math.floor(grid / 2), Math.round(3 * (24 / metres) ** 2)));
  };
  // Two cells per fit, including the final estimate of lost relief.
  const reach = 2 * (maxPasses + 1);
  const passes = Math.max(count(-reach), count(grid + reach));
  const limits = (pad: number) => passes === 3 ? undefined
    : Uint8Array.from({ length: grid + 2 * pad + 1 }, (_, j) => count(j - pad));
  const H = own.H.slice();
  if (!context || grid < 2 * passes) {
    flattenUnderRoads(H, grid, own.onRoad, own.wet, passes, limits(0));
    return { H };
  }
  const pad = 2 * (passes + 1), size = grid + 2 * pad, stride = size + 1, n = grid + 1;
  const field = new Float32Array(stride ** 2);
  const banks = new Float32Array(field.length).fill(NaN);
  const waterLevel = own.waterLevel.slice();
  const mask = new Uint8Array(field.length), blocked = new Uint8Array(field.length).fill(1);
  // Missing neighbours contribute no samples. Keep the original edge fixed
  // there, as in a standalone tile. Combine both road masks on shared nodes.
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    const src = context(dx, dy);
    if (!src) continue;
    const x = pad + dx * grid, y = pad + dy * grid;
    for (let j = Math.max(0, -y); j <= Math.min(grid, size-y); j++) {
      for (let i = Math.max(0, -x); i <= Math.min(grid, size-x); i++) {
        const a = j*n+i, b = (y+j)*stride+x+i;
        // A pond entirely in one tile can still lower a shared dry
        // bank. Combine contributions like overlapping shores in a tile.
        const level = src.waterLevel[a];
        if (!src.wet[a] && Number.isFinite(banks[b])) {
          field[b] = Math.min(field[b], src.H[a]);
          if (level > banks[b]) banks[b] = level;
        } else {
          field[b] = src.H[a];
          banks[b] = src.wet[a] ? NaN : level;
        }
        mask[b] |= src.onRoad[a];
        blocked[b] = src.wet[a];
      }
    }
  }
  for (let j = 0; j <= grid; j++) for (let i = 0; i <= grid; i++) {
    const dx = i === 0 ? -1 : i === grid ? 1 : 0;
    const dy = j === 0 ? -1 : j === grid ? 1 : 0;
    if ((dx || dy) && !context(dx, dy)) mask[(j+pad)*stride+i+pad] = 0;
  }
  flattenUnderRoads(field, size, mask, blocked, passes, limits(pad));
  for (let j = 0; j <= grid; j++) for (let i = 0; i <= grid; i++) {
    const a = j*n+i, b = (j+pad)*stride+i+pad;
    if (own.wet[a] || blocked[b]) continue;
    H[a] = field[b];
    if (Number.isFinite(banks[b])) waterLevel[a] = banks[b];
  }
  return { H, waterLevel, halo: { field, blocked, pad, stride } };
}

export function buildGround(vt: VectorTile, span: number, grid: number, dem: Float32Array | null, metersScale: number, heightsOnly?: false, corner?: [number, number], context?: GroundContext, vectors?: VectorContext, far?: boolean): BuiltGround;
export function buildGround(vt: VectorTile, span: number, grid: number, dem: Float32Array | null, metersScale: number, heightsOnly: true, corner?: [number, number], context?: GroundContext): GroundHeights;
/** `far`: the same ground for a tile seen from a kilometre and further, in fewer points and without the soft edges narrower than a pixel there. */
export function buildGround(vt: VectorTile, span: number, grid: number, dem: Float32Array | null, metersScale: number, heightsOnly = false, corner?: [number, number], context?: GroundContext, vectors?: VectorContext, far = false): BuiltGround | GroundHeights {
  const n = grid + 1, cs = span / grid;
  let prepared = context?.(0, 0);
  if (!prepared) {
    const survey = surveyGround(vt, span, grid, dem, metersScale);
    resolveWater([{ dx: 0, dy: 0, survey }]);
    prepared = carveGround(survey);
  }
  const { wet, onRoad, waters, polygonsOf, across } = prepared;
  const { H, halo, waterLevel = prepared.waterLevel } = smoothRoads(prepared, grid, cs, corner?.[1], context);
  if (dem) restoreSummits(vt, H, grid, cs * metersScale, waterLevel, onRoad);

  // The ground the car drives on is exactly the ground drawn: dry points as they are
  // (banks dipped as drawn), and a wet point at the height of the dry ones round it, never
  // under the water — the bank runs level to the shoreline, as the shore cells draw it.
  // (The bed itself is under water: the car's water test, not this grid, deals with it.)
  // The terrain mesh below uses this same array for its shore cells, so they cannot differ.
  const driveHeights = Float32Array.from(H);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const k = j * n + i;
    if (!wet[k]) continue;
    let sum = 0, count = 0, bank = -Infinity;
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
      const ii = i + di, jj = j + dj;
      let h: number;
      if (ii < 0 || jj < 0 || ii >= n || jj >= n) {
        if (!halo) continue;
        const p = (jj+halo.pad)*halo.stride + ii+halo.pad;
        if (halo.blocked[p]) continue;
        h = halo.field[p];
      } else {
        if (wet[jj*n+ii]) continue;
        h = H[jj*n+ii];
      }
      bank = Math.max(bank, h);
      sum += h;
      count++;
    }
    const surface = Number.isFinite(waterLevel[k]) ? waterLevel[k] : H[k];
    // The shallow shelf and the driving bank use the same neighbourhood.
    if (count && bank <= surface + 0.4)
      H[k] = Math.max(H[k], surface - (0.12 + 0.35 * (1 - count / 8)));
    driveHeights[k] = count ? Math.max(sum / count, surface) : surface;
  }

  // A pond between grid points has no carved node anchoring its surface.
  // Grading a nearby street can lower the whole bank after the DEM survey.
  // Use the finished bank for both the mesh and gameplay, including heights-only tiles.
  const bankAt = terrainSampler(driveHeights, grid, cs);
  const waterAreas = waters.map(({ rings, box, level, profile, fitBank }) => {
    if (fitBank) {
      const low = lowestBank(rings, cs, bankAt);
      if (level - low > 0.1) level = low; // allow the intentional 8 cm bank dip
    }
    return { rings, box, level, profile };
  });
  if (heightsOnly) return { heights: H, driveHeights, waterLevel, waterAreas };

  // ---- the cells a shoreline runs through, with the shore segments in each ----
  // The 20 m grid can't follow a bank: a slope between a dry and a wet grid point
  // meets the water somewhere inside the cell, in teeth along the diagonals. Those
  // cells are cut along the shoreline instead (below), the water side kept under it.
  const shoreCells = new Map<number, [Pt, Pt][]>();
  for (const w of waters) for (const ring of w.rings) for (let r = 0; r < ring.length; r++) {
    const a = ring[r], b = ring[(r + 1) % ring.length];
    const i0 = Math.max(0, Math.floor(Math.min(a[0], b[0]) / cs)), i1 = Math.min(grid - 1, Math.floor(Math.max(a[0], b[0]) / cs));
    const j0 = Math.max(0, Math.floor(Math.min(a[1], b[1]) / cs)), j1 = Math.min(grid - 1, Math.floor(Math.max(a[1], b[1]) / cs));
    for (let cj = j0; cj <= j1; cj++) for (let ci = i0; ci <= i1; ci++) {
      const key = cj * grid + ci;
      const list = shoreCells.get(key);
      if (list) list.push([a, b]); else shoreCells.set(key, [[a, b]]);
    }
  }

  // ---- the lip of a bank over the water is chamfered, not cut off as with a knife ----
  // The land dips a little over the last metres, then a steeper face, then the wall: the
  // rounded top of a cupcake, flattened. Faces cut along lines parallel to each shore
  // segment, in the cells within reach of it (cut like shore cells, so nothing cracks).
  // A low bank gets a small chamfer, a pool none. The car drives on the grid, not on it.
  type Lip = { a: Pt; b: Pt; c: number; d: number; nx: number; nz: number; water: WaterArea };
  const lips = new Map<number, Lip[]>();
  {
    const nudge = cs * 1e-3, wetAt = (x: number, z: number) => waterAreaIn(waterAreas, x, z);
    // A street by the water keeps its ground: the chamfer narrows to end short of the
    // road with its walks, and next to it there is none (a quay stays a quay). A footpath
    // on the bank only keeps its own width: the grass beyond it is chamfered.
    // [ax, az, bx, bz, half width + clearance] each; a street comes twice, the larger counts
    const roads: number[] = [];
    const add = (list: number[], clear: number) => {
      for (let s = 0; s < list.length; s += 5) roads.push(list[s], list[s + 1], list[s + 2], list[s + 3], list[s + 4] + clear / metersScale);
    };
    const widest = LIP_MAX * LIP_WIDTH / metersScale;
    const cellOf = (i: number, j: number) => j * (grid + 2) + i;
    // by the first bank high enough to ask: a tile without one need not read its roads again
    let roadCells: Map<number, number[]> | undefined, asked = new Int32Array(0), turn = 0;
    const roadsByCell = () => {
      const cells = new Map<number, number[]>();
      add(roadSegments(vt, span, metersScale, true), ROAD_CLEAR);
      add(roadSegments(vt, span, metersScale), PATH_CLEAR);
      for (let s = 0; s < roads.length; s += 5) {
        const pad = roads[s + 4] + widest;
        const i0 = Math.floor((Math.min(roads[s], roads[s + 2]) - pad) / cs), i1 = Math.floor((Math.max(roads[s], roads[s + 2]) + pad) / cs);
        const j0 = Math.floor((Math.min(roads[s + 1], roads[s + 3]) - pad) / cs), j1 = Math.floor((Math.max(roads[s + 1], roads[s + 3]) + pad) / cs);
        for (let j = Math.max(-1, j0); j <= Math.min(grid, j1); j++) for (let i = Math.max(-1, i0); i <= Math.min(grid, i1); i++) {
          const list = cells.get(cellOf(i, j));
          if (list) list.push(s); else cells.set(cellOf(i, j), [s]);
        }
      }
      asked = new Int32Array(roads.length / 5);
      return cells;
    };
    const toSeg = (x: number, z: number, ax: number, az: number, bx: number, bz: number) => {
      const dx = bx - ax, dz = bz - az;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
      return hypot(x - ax - t * dx, z - az - t * dz);
    };
    /** room between a shore segment and the nearest road's edge with its walks */
    const roomBy = (a: Pt, b: Pt) => {
      let room = Infinity;
      const cells = roadCells ??= roadsByCell();
      const px = a[0], pz = a[1], qx = b[0], qz = b[1], mx = (px + qx) / 2, mz = (pz + qz) / 2;
      const i0 = Math.max(-1, Math.floor(Math.min(px, qx) / cs)), i1 = Math.min(grid, Math.floor(Math.max(px, qx) / cs));
      const j0 = Math.max(-1, Math.floor(Math.min(pz, qz) / cs)), j1 = Math.min(grid, Math.floor(Math.max(pz, qz) / cs));
      turn++;
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const near = cells.get(cellOf(i, j));
        if (near) for (let k = 0; k < near.length; k++) {
          const s = near[k];
          if (asked[s / 5] === turn) continue; // a road of two cells
          asked[s / 5] = turn;
          const ax = roads[s], az = roads[s + 1], bx = roads[s + 2], bz = roads[s + 3];
          const gap = Math.min(toSeg(px, pz, ax, az, bx, bz), toSeg(qx, qz, ax, az, bx, bz), toSeg(mx, mz, ax, az, bx, bz),
            toSeg(ax, az, px, pz, qx, qz), toSeg(bx, bz, px, pz, qx, qz));
          room = Math.min(room, gap - roads[s + 4]);
        }
      }
      return room;
    };
    // A shore drawn in many short, nearly straight pieces is chamfered along its runs: each
    // run's fold lines cut the cells once, not once for every little piece of it.
    const tolerance = LIP_STRAIGHT / metersScale;
    const runs = (ring: Pt[]) => {
      const keep = new Uint8Array(ring.length + 1);
      keep[0] = keep[ring.length] = 1;
      const at = (i: number) => ring[i % ring.length];
      const stack: [number, number][] = [[0, ring.length]];
      while (stack.length) {
        const [i, j] = stack.pop()!;
        const a = at(i), b = at(j);
        let worst = 0, w = -1;
        for (let m = i + 1; m < j; m++) {
          const p = at(m), dx = b[0] - a[0], dz = b[1] - a[1];
          const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / (dx * dx + dz * dz || 1)));
          const e = Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dz);
          if (e > worst) { worst = e; w = m; }
        }
        if (w >= 0 && worst > tolerance) { keep[w] = 1; stack.push([i, w], [w, j]); }
      }
      const out: [number, number][] = [];
      let from = 0;
      for (let i = 1; i <= ring.length; i++) if (keep[i]) { out.push([from, i]); from = i; }
      return { out, at };
    };
    waters.forEach((w, k) => {
      if (w.pool) return;
      for (const ring of w.rings) {
        const { out, at } = runs(ring);
        for (const [i, j] of out) {
          const a = at(i), b = at(j);
          const dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz);
          if (len < 1e-9) continue;
          // which side is land, and how high it stands, from the run's longest real piece
          let longest = i;
          for (let m = i; m < j; m++) {
            const p = at(m), q = at(m + 1), l = at(longest), l1 = at(longest + 1);
            if (Math.hypot(q[0] - p[0], q[1] - p[1]) > Math.hypot(l1[0] - l[0], l1[1] - l[1])) longest = m;
          }
          const p = at(longest), q = at(longest + 1);
          const mx = (p[0] + q[0]) / 2, mz = (p[1] + q[1]) / 2;
          let nx = -dz / len, nz = dx / len, px = -(q[1] - p[1]), pz = q[0] - p[0];
          const pl = Math.hypot(px, pz) || 1;
          px /= pl; pz /= pl;
          if (wetAt(mx + px * nudge, mz + pz * nudge)) { px = -px; pz = -pz; } // towards the land
          if (wetAt(mx + px * nudge, mz + pz * nudge)) continue; // water on both sides
          if (nx * px + nz * pz < 0) { nx = -nx; nz = -nz; }
          // Use local heights and road clearance. A straight run can have
          // a bluff at one end and a flat beach or a quay at the other.
          const count = Math.max(1, Math.ceil(len * metersScale / LIP_PIECE));
          for (let s = 0; s < count; s++) {
            const a1: Pt = [a[0] + dx * s / count, a[1] + dz * s / count];
            const b1: Pt = [a[0] + dx * (s + 1) / count, a[1] + dz * (s + 1) / count];
            const x = (a1[0] + b1[0]) / 2, z = (a1[1] + b1[1]) / 2;
            const rise = bankAt(x + nx * nudge, z + nz * nudge) - surfaceAt(waterAreas[k], x, z);
            if (!(rise > LIP_MIN)) continue;
            let c = Math.min(LIP_SHARE * rise, LIP_MAX), d = c * LIP_WIDTH / metersScale;
            const room = roomBy(a1, b1);
            if (room < d) { d = Math.max(0, room); c = d * metersScale / LIP_WIDTH; }
            if (c < LIP_SHARE * LIP_MIN) continue;
            // the real shore lies within the tolerance of the run
            const reach = d * 1.02 + tolerance;
            const box = [Math.min(a1[0], b1[0]) - reach, Math.min(a1[1], b1[1]) - reach, Math.max(a1[0], b1[0]) + reach, Math.max(a1[1], b1[1]) + reach] as const;
            const lip: Lip = { a: a1, b: b1, c, d, nx, nz, water: waterAreas[k] };
            const i0 = Math.max(0, Math.floor(box[0] / cs)), i1 = Math.min(grid - 1, Math.floor(box[2] / cs));
            const j0 = Math.max(0, Math.floor(box[1] / cs)), j1 = Math.min(grid - 1, Math.floor(box[3] / cs));
            for (let cj = j0; cj <= j1; cj++) for (let ci = i0; ci <= i1; ci++) {
              // only the cells the chamfer reaches, not every cell of a long run's box
              if (toSeg((ci + 0.5) * cs, (cj + 0.5) * cs, a1[0], a1[1], b1[0], b1[1]) > reach + cs * Math.SQRT1_2) continue;
              const key = cj * grid + ci;
              const list = lips.get(key);
              if (list) list.push(lip); else lips.set(key, [lip]);
              if (!shoreCells.has(key)) shoreCells.set(key, []);
            }
          }
        }
      }
    });
  }
  /** how far the land at (x, z) sinks under the chamfer of the banks reaching that cell */
  const lipDrop = (x: number, z: number, key: number, height: number) => {
    let drop = 0;
    const list = lips.get(key);
    if (!list) return drop;
    for (let i = 0; i < list.length; i++) {
      const lip = list[i], a = lip.a, b = lip.b, d = lip.d;
      const dx = b[0] - a[0], dz = b[1] - a[1];
      const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz)));
      const ex = x - a[0] - t * dx, ez = z - a[1] - t * dz;
      if (Math.abs(ex) >= d || Math.abs(ez) >= d) continue; // out of its reach along one axis already
      const s = hypot(ex, ez) / d;
      if (s >= 1) continue;
      const f = (1 - s) ** 2;
      // One straight run may descend from a cliff all the way to a beach.
      // Taper its bevel with the local rise, so it cannot cut under the surf.
      const rise = height - surfaceAt(lip.water, x, z);
      drop = Math.max(drop, Math.min(lip.c, rise * LIP_SHARE) * f);
    }
    return drop;
  };
  /**
   * Land pieces cut along the chamfer's fold lines of every bank reaching the cell, only
   * beside the bank's own run (a fold line goes on past it). Pieces under water stay whole.
   */
  const lipCut = (pieces: Pt[][], key: number, wet: (piece: Pt[]) => boolean) => {
    const list = lips.get(key);
    if (!list) return pieces;
    const out: Pt[][] = [];
    let land: Pt[][] = [];
    for (const piece of pieces) (wet(piece) ? out : land).push(piece);
    for (const { a, b, d, nx, nz } of list) {
      const ax = a[0], az = a[1], ux = b[0] - ax, uz = b[1] - az, len = hypot(ux, uz);
      for (let face = 1; face <= LIP_FACES; face++) {
        const off = d * face / LIP_FACES;
        const c0 = -(nx * ax + nz * az) - off, next: Pt[][] = [];
        for (const piece of land) {
          let lo = Infinity, hi = -Infinity, over = 0, under = 0;
          for (let i = 0; i < piece.length; i++) {
            const x = piece[i][0], z = piece[i][1], s = ((x - ax) * ux + (z - az) * uz) / len, v = nx * x + nz * z + c0;
            if (s < lo) lo = s;
            if (s > hi) hi = s;
            if (v > 0) over++; else if (v < 0) under++;
          }
          // past the bank's ends, or all of it on one side of the fold
          if (hi < -d || lo > len + d || over === piece.length || under === piece.length) { next.push(piece); continue; }
          const one = clipHalf(piece, nx, nz, c0), two = clipHalf(piece, -nx, -nz, -c0);
          if (one.length >= 3 && two.length >= 3) next.push(one, two); else next.push(piece);
        }
        land = next;
      }
    }
    return out.concat(land);
  };

  // Both the grid and the pieces cut out of it sample one continuous strip
  // of sand. Include the neighbouring shores even on a completely dry tile.
  const bankWidth = 1.8 * cs;
  const banks = new SegmentGrid(cs, bankWidth);
  const sandWidth = SEA_SAND_M / metersScale;
  const coastReach = sandWidth + cs * Math.SQRT2;
  const reach = Math.max(bankWidth, coastReach);
  let coastline: SegmentGrid | undefined;
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    const source = dx || dy ? context?.(dx, dy) : prepared;
    // A missing DEM leaves no prepared grid. The vector coastline alone is
    // enough for a beach, without feeding invented heights to the road solver.
    const raw = !source && vectors?.(dx, dy);
    const nearby = source?.waters ?? (raw && polygonReader(raw, span)('water', 'ocean')
      .map(({ rings }) => ({ rings, ocean: true, box: null })));
    if (!nearby) continue;
    const ox = dx * span, oz = dy * span;
    const x0 = -ox - reach, x1 = span - ox + reach;
    const z0 = -oz - reach, z1 = span - oz + reach;
    for (const { rings, box, ocean } of nearby) {
      if (box && (box[0] > x1 || box[2] < x0 || box[1] > z1 || box[3] < z0)) continue;
      for (const ring of rings) for (let i = 0; i < ring.length; i++) {
        const a = ring[i], b = ring[(i + 1) % ring.length];
        if (Math.min(a[0], b[0]) > x1 || Math.max(a[0], b[0]) < x0 ||
            Math.min(a[1], b[1]) > z1 || Math.max(a[1], b[1]) < z0) continue;
        // Clip each tile's padded vector data to its own square.
        const edge = clipSegment(a[0], a[1], b[0], b[1], span);
        if (!edge) continue;
        const segments = ocean ? (coastline ??= new SegmentGrid(cs, coastReach)) : banks;
        segments.add([edge[0] + ox, edge[1] + oz], [edge[2] + ox, edge[3] + oz]);
      }
    }
  }
  const base = hex(BACKGROUND), bank = hex(BANK), sand = hex(DESERT), beach = hex(BEACH);
  const exposed = hex(EXPOSED_SOIL);
  // Follow the existing fold. Only the steep outer face loses its turf,
  // with the same earth colour at the top of the wall and on every lawn.
  const rimColor = (cover: Rgb, drop: number): Rgb => {
    const t = (drop - GENTLE_BANK * LIP_SHARE) / (2 * LIP_SHARE);
    if (t <= 0) return cover;
    if (t >= 1) return exposed;
    return cover.map((c, i) => Math.round(c + (exposed[i] - c) * t)) as Rgb;
  };
  const pools = waters.filter((w) => w.pool);
  const inPool = (x: number, z: number) => pools.some((w) => x >= w.box[0] && x <= w.box[2] && z >= w.box[1] && z <= w.box[3] && inside(x, z, w.rings));
  /** The water level by grid point without the pools, which are not shores. Each point by a shore asks for the 25 round it. */
  let shoreLevels: Float32Array | undefined;
  const levelsByShores = () => {
    const out = waterLevel.slice();
    if (pools.length) for (let k = 0; k < out.length; k++) if (Number.isFinite(out[k]) && inPool(k % n * cs, Math.floor(k / n) * cs)) out[k] = NaN;
    return out;
  };
  /** a low shore: the ground meets the water. A bank a metre or more above it is a cliff. */
  const gentleAt = (x: number, z: number) => {
    const levels = shoreLevels ??= levelsByShores();
    const i = Math.max(0, Math.min(grid, Math.round(x / cs))), j = Math.max(0, Math.min(grid, Math.round(z / cs)));
    // the water beside a land point, and how high the bank there stands over it
    let level = NaN, bestD = Infinity, lip = Infinity;
    for (let jj = Math.max(0, j - 2); jj <= Math.min(grid, j + 2); jj++) for (let ii = Math.max(0, i - 2); ii <= Math.min(grid, i + 2); ii++) {
      const w = levels[jj * n + ii];
      if (!Number.isFinite(w)) continue;
      const px = ii * cs, pz = jj * cs;
      const d = (px - x) * (px - x) + (pz - z) * (pz - z);
      if (d < bestD) { bestD = d; level = w; }
      if (!wet[jj * n + ii]) lip = Math.min(lip, driveHeights[jj * n + ii]);
    }
    const stand = Number.isFinite(lip) ? lip : bankAt(x, z);
    return Number.isFinite(level) && stand - level < GENTLE_BANK;
  };
  // Where a beach ends against a bluff the triangles interpolate between
  // sea level and the first unsnapped bank. Fade up that short slope too.
  const seaBlend = (x: number, z: number) => {
    if (!coastline) return 1;
    const d = coastline.distance(x, z);
    if (d >= coastReach) return 1;
    const h = bankAt(x, z);
    if (h >= BANK_SNAP) return 1;
    const inland = Math.max(0, (d - sandWidth) / (coastReach - sandWidth));
    const uphill = Math.max(0, (h - GENTLE_BANK) / (BANK_SNAP - GENTLE_BANK));
    return inland + uphill * (1 - inland);
  };
  const onBeach = coastline && ((x: number, z: number) => seaBlend(x, z) === 0);
  const landBlend = (x: number, z: number, sea = seaBlend(x, z)) => {
    const t = banks.distance(x, z) / bankWidth;
    return Math.min(sea, t < 1 && gentleAt(x, z) ? t : 1);
  };
  const deg = 180 / Math.PI / EARTH_RADIUS;
  const polar = corner && (Math.abs(latFromMercator(corner[1])) >= POLAR || Math.abs(latFromMercator(corner[1] - span)) >= POLAR);
  const moss = (x: number, z: number): Rgb => {
    const lat = Math.abs(latFromMercator(corner![1] - z));
    if (lat < POLAR) return base;
    if (lat > ICE) return [243, 246, 246];
    // The light, lichen-covered stretches share their footprint with
    // the gaps between plants. Keep roads and developed land untinted.
    const t = tundraCover(corner![0] + x, corner![1] - z);
    return [Math.round(184 - 78 * t), Math.round(187 - 48 * t), Math.round(137 - 61 * t)];
  };
  let hasDesert = false;
  // Most of the world is nowhere near one: asked once for the whole tile, not at every point of it.
  const arable = !corner || !nearDesert(corner[0] * deg, latFromMercator(corner[1] - span), (corner[0] + span) * deg, latFromMercator(corner[1]));
  const landColorAt = (x: number, z: number): Rgb => {
    // Sand gives way to the local ground both inland and up a rising bank.
    const sea = seaBlend(x, z), t = landBlend(x, z, sea);
    const lip = polar && sea === 1 ? bank : beach;
    if (t === 0) return lip;
    if (polar) {
      const cover = moss(x, z);
      if (t === 1) return cover;
      return cover.map((c, i) => Math.round(lip[i] + t * (c - lip[i]))) as Rgb;
    }
    const arid = arable ? 0 : desertness((corner![0] + x) * deg, latFromMercator(corner![1] - z));
    if (arid) hasDesert = true;
    if (t === 1 && !arid) return base;
    const channel = (k: number) => Math.round(lip[k] + t * (base[k] + arid * (sand[k] - base[k]) - lip[k]));
    return [channel(0), channel(1), channel(2)];
  };
  /** grass and woods thin out over a beach, so the sand shows; a cliff's cover stays */
  const beachFade = (x: number, z: number) => {
    const u = landBlend(x, z);
    return 1 - u * u * (3 - 2 * u);
  };

  // A terrain cell can be much wider than the sand. Put vertices at its
  // inland edge, or interpolation brings the grass right back to the water.
  const beachCells = new Set<number>();
  if (coastline) for (let j = 0; j < grid; j++) for (let i = 0; i < grid; i++) {
    const k = j * n + i;
    if (Math.min(driveHeights[k], driveHeights[k + 1], driveHeights[k + n], driveHeights[k + n + 1]) >= BANK_SNAP) continue;
    if (coastline.distance((i + 0.5) * cs, (j + 0.5) * cs) > sandWidth + cs * Math.SQRT1_2) continue;
    const key = j * grid + i;
    beachCells.add(key);
    if (!shoreCells.has(key)) shoreCells.set(key, []);
  }
  const cutContour = (piece: Pt[], d: number[]): Pt[][] => {
    if (!d.some(v => v < 0) || !d.some(v => v > 0)) return [piece];
    // At a bend the contour can cross a polygon more than twice. Keep
    // the same triangle fan as the ground, so every cut stays convex.
    if (piece.length > 3) {
      const out: Pt[][] = [];
      for (let i = 1; i + 1 < piece.length; i++) {
        out.push(...cutContour([piece[0], piece[i], piece[i + 1]], [d[0], d[i], d[i + 1]]));
      }
      return out;
    }
    const inner: Pt[] = [], outer: Pt[] = [];
    for (let i = 0; i < piece.length; i++) {
      const j = (i + 1) % piece.length, a = piece[i], b = piece[j];
      if (d[i] <= 0) inner.push(a);
      if (d[i] >= 0) outer.push(a);
      if (d[i] * d[j] >= 0) continue;
      const t = d[i] / (d[i] - d[j]);
      const p: Pt = [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])];
      inner.push(p);
      outer.push(p);
    }
    return [inner, outer];
  };
  const cutBeach = (piece: Pt[], wet: boolean): Pt[][] => {
    // Both ends of the uphill fade must follow the same contours on
    // terrain, lawns and the wall emitted from the wet side.
    const top = piece.map(p => bankAt(p[0], p[1]) - BANK_SNAP);
    if (top.every(h => h >= 0)) return [piece];
    return cutContour(piece, top).flatMap(slope => {
      const rise = slope.map(p => bankAt(p[0], p[1]) - (GENTLE_BANK - 1e-6));
      if (rise.every(h => h >= 0)) return [slope];
      const parts = cutContour(slope, rise);
      return wet ? parts : parts.flatMap(part =>
        cutContour(part, part.map(([x, z]) => coastline!.distance(x, z) - sandWidth)));
    });
  };

  // ---- terrain: grid with a stony bank colour next to water ----------------
  const terrain = new Builder();
  {
    const positions: number[] = [], ground: number[] = [], colors: number[] = [], index: number[] = [];
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      positions.push(i * cs, 0, j * cs);
      ground.push(H[j * n + i]);
      const c = wet[j * n + i] ? bank : landColorAt(i * cs, j * cs);
      colors.push(c[0], c[1], c[2]);
    }
    for (let j = 0; j < grid; j++) for (let i = 0; i < grid; i++) {
      if (shoreCells.has(j * grid + i)) continue; // cut along the shore below
      const a = j * n + i, b = a + 1, c = a + n, d = c + 1;
      index.push(a, c, b, b, c, d);
    }
    // skirts hide cracks between neighbouring tiles
    const edges = [
      Array.from({ length: n }, (_, i) => i),
      Array.from({ length: n }, (_, i) => (n - 1) * n + (n - 1 - i)),
      Array.from({ length: n }, (_, j) => (n - 1 - j) * n),
      Array.from({ length: n }, (_, j) => j * n + n - 1),
    ];
    let s = n * n;
    for (const edge of edges) {
      const first = s;
      for (const k of edge) {
        positions.push(positions[k * 3], -6, positions[k * 3 + 2]);
        ground.push(ground[k]);
        colors.push(colors[k * 3], colors[k * 3 + 1], colors[k * 3 + 2]);
        s++;
      }
      for (let t = 0; t < n - 1; t++) {
        const a = edge[t], b = edge[t + 1], c = first + t, d = first + t + 1;
        index.push(a, b, c, b, d, c, a, c, b, b, c, d);
      }
    }
    terrain.positions = positions; terrain.ground = ground; terrain.colors = colors; terrain.index = index;
  }

  /**
   * Cut a polygon (with holes) along the terrain cells and diagonals.
   * `height` gives each piece's vertex heights (terrain plane, or a flat level).
   */
  const drape = (rings: Pt[][], out: (piece: Pt[], ci: number, cj: number, upper: boolean) => void) => {
    const flat: number[] = [], holes: number[] = [], columns: Pt[][] = [];
    rings.forEach((ring, r) => { if (r) holes.push(flat.length / 2); for (const p of ring) flat.push(p[0], p[1]); });
    const tris = earcut(flat, holes, 2);
    for (let t = 0; t < tris.length; t += 3) {
      const a = tris[t] * 2, b = tris[t + 1] * 2, c = tris[t + 2] * 2;
      const tri: Pt[] = [[flat[a], flat[a + 1]], [flat[b], flat[b + 1]], [flat[c], flat[c + 1]]];
      const i0 = Math.max(0, Math.floor(Math.min(flat[a], flat[b], flat[c]) / cs)), i1 = Math.min(grid - 1, Math.floor(Math.max(flat[a], flat[b], flat[c]) / cs));
      const j0 = Math.max(0, Math.floor(Math.min(flat[a + 1], flat[b + 1], flat[c + 1]) / cs)), j1 = Math.min(grid - 1, Math.floor(Math.max(flat[a + 1], flat[b + 1], flat[c + 1]) / cs));
      // every row of cells takes the same columns of the triangle: cut them once
      columns.length = 0;
      for (let ci = i0; ci <= i1; ci++) columns.push(clipHalf(clipHalf(tri, 1, 0, -ci * cs), -1, 0, ci * cs + cs));
      for (let cj = j0; cj <= j1; cj++) for (let ci = i0; ci <= i1; ci++) {
        const x0 = ci * cs, z0 = cj * cs;
        let piece = columns[ci - i0];
        piece = clipHalf(piece, 0, 1, -z0);
        piece = clipHalf(piece, 0, -1, z0 + cs);
        if (piece.length < 3) continue;
        // diagonal of the cell: u + v = 1, as in the terrain mesh index
        const lower = clipHalf(piece, -1 / cs, -1 / cs, 1 + x0 / cs + z0 / cs);
        const upper = clipHalf(piece, 1 / cs, 1 / cs, -1 - x0 / cs - z0 / cs);
        if (lower.length >= 3) out(lower, ci, cj, false);
        if (upper.length >= 3) out(upper, ci, cj, true);
      }
    }
  };
  const plane = (p: Pt, ci: number, cj: number, upper: boolean) => {
    const u = p[0] / cs - ci, v = p[1] / cs - cj;
    const ha = H[cj * n + ci], hb = H[cj * n + ci + 1], hc = H[(cj + 1) * n + ci], hd = H[(cj + 1) * n + ci + 1];
    return upper ? hd + (hc - hd) * (1 - u) + (hb - hd) * (1 - v) : ha + (hb - ha) * u + (hc - ha) * v;
  };

  /** the heights of the piece being laid: read before the next one is, so one list does for all */
  const laid: number[] = [];
  /**
   * An overlay piece (park, landuse, airfield) laid on the ground as drawn. In a shore
   * cell the land is drawn on driveHeights (see below), not on H: the piece is cut along
   * the shore the same way, its land side follows that land and its water side is left
   * out, else it sinks under the bank in a saw of triangles.
   */
  let overlay = (piece: Pt[], ci: number, cj: number, upper: boolean, emit: (points: Pt[], heights: number[]) => void) => {
    for (let i = 0; i < piece.length; i++) laid[i] = plane(piece[i], ci, cj, upper);
    emit(piece, laid);
  };

  // ---- shore cells: each terrain triangle split along the shore lines in it -----
  // Every piece then lies wholly on land or wholly in the water: land keeps the
  // terrain, the water side is held just under the surface, and a wall joins
  // them along the shoreline, even where the dry bank is below the water.
  {
    const waterAt = (x: number, z: number) => waterAreaIn(waterAreas, x, z);
    const area = (poly: Pt[]) => {
      let sum = 0;
      for (let i = 0; i < poly.length; i++) { const p = poly[i], q = poly[(i + 1) % poly.length]; sum += p[0] * q[1] - q[0] * p[1]; }
      return Math.abs(sum) / 2;
    };
    const tiny = cs * cs * 1e-6;
    const split = (pieces: Pt[][], [p, q]: [Pt, Pt]) => {
      const nx = p[1] - q[1], nz = q[0] - p[0], len = hypot(nx, nz);
      if (len < 1e-9) return pieces;
      const a = nx / len, b = nz / len, c = -(a * p[0] + b * p[1]);
      const out: Pt[][] = [];
      for (const piece of pieces) {
        const one = clipHalf(piece, a, b, c), two = clipHalf(piece, -a, -b, -c);
        if (one.length >= 3 && area(one) > tiny) out.push(one);
        if (two.length >= 3 && area(two) > tiny) out.push(two);
      }
      return out;
    };
    const { positions, ground, colors, index } = terrain;
    const soil = hex(BANK_SOIL);
    const vertex = (p: Pt, h: number, rgb = bank) => {
      positions.push(p[0], 0, p[1]);
      ground.push(h);
      colors.push(rgb[0], rgb[1], rgb[2]);
      return positions.length / 3 - 1;
    };
    const wall = (p: Pt, q: Pt, bottomP: number, bottomQ: number, topP: number, topQ: number) => {
      const sandP = onBeach?.(...p), sandQ = onBeach?.(...q);
      const a = vertex(p, bottomP, sandP ? beach : soil), b = vertex(q, bottomQ, sandQ ? beach : soil);
      const c = vertex(p, topP, sandP ? beach : exposed), d = vertex(q, topQ, sandQ ? beach : exposed);
      index.push(a, b, c, b, d, c, a, c, b, b, c, d);
    };
    const nudge = cs * 1e-3;
    // the land side sees no river bed: a wet grid point stands at the height of the dry
    // ones round it, so the bank runs level to the shoreline and drops there in one wall
    // (not a slope into the water first, and a second step at the shore)
    const landHeight = (p: Pt, key: number) => {
      const x = p[0], z = p[1], h = bankAt(x, z);
      return h - lipDrop(x, z, key, h);
    };
    const wetPiece = (piece: Pt[]) => {
      let cx = 0, cz = 0;
      for (const p of piece) { cx += p[0]; cz += p[1]; }
      return !!waterAt(cx / piece.length, cz / piece.length);
    };
    const shorePieces = (piece: Pt[], key: number, segments: [Pt, Pt][]) => {
      let pieces = [piece];
      for (const segment of segments) pieces = split(pieces, segment);
      pieces = lipCut(pieces, key, wetPiece);
      if (!beachCells.has(key)) return pieces;
      return pieces.flatMap(part => cutBeach(part, wetPiece(part)));
    };
    const flat = overlay;
    overlay = (piece, ci, cj, upper, emit) => {
      const key = cj * grid + ci;
      const segments = shoreCells.get(key);
      if (!segments) return flat(piece, ci, cj, upper, emit);
      for (const part of shorePieces(piece, key, segments)) {
        if (wetPiece(part)) continue;
        for (let i = 0; i < part.length; i++) laid[i] = landHeight(part[i], key);
        emit(part, laid);
      }
    };
    for (const [key, segments] of shoreCells) {
      const ci = key % grid, cj = Math.floor(key / grid), x0 = ci * cs, z0 = cj * cs;
      // the two triangles of the cell, wound as in the grid index above
      const halves: [Pt[], boolean][] = [
        [[[x0, z0], [x0, z0 + cs], [x0 + cs, z0]], false],
        [[[x0 + cs, z0], [x0, z0 + cs], [x0 + cs, z0 + cs]], true],
      ];
      for (const [triangle, upper] of halves) {
        for (const piece of shorePieces(triangle, key, segments)) {
          let cx = 0, cz = 0;
          for (const p of piece) { cx += p[0]; cz += p[1]; }
          const water = waterAt(cx / piece.length, cz / piece.length);
          const surface = water && piece.map((p) => surfaceAt(water, p[0], p[1]));
          // the land lowered by the chamfer, and the wall's top with it
          const land = piece.map(p => landHeight(p, key));
          const heights = surface ? piece.map((p, i) => Math.min(plane(p, ci, cj, upper), surface[i] - 0.05)) : land;
          const ids = piece.map((p, i) => vertex(p, heights[i], surface ? bank : rimColor(landColorAt(p[0], p[1]), bankAt(p[0], p[1]) - land[i])));
          for (let i = 1; i + 1 < ids.length; i++) index.push(ids[0], ids[i], ids[i + 1]);
          if (!surface) continue;
          for (let i = 0; i < piece.length; i++) {
            const k = (i + 1) % piece.length, p = piece[i], q = piece[k];
            const dx = q[0] - p[0], dz = q[1] - p[1], len = Math.hypot(dx, dz);
            if (len < 1e-9) continue;
            const mx = (p[0] + q[0]) / 2, mz = (p[1] + q[1]) / 2, ox = -dz / len * nudge, oz = dx / len * nudge;
            if (waterAt(mx + ox, mz + oz) && waterAt(mx - ox, mz - oz)) continue;
            const topP = Math.max(land[i], surface[i]), topQ = Math.max(land[k], surface[k]);
            const dp = land[i] - surface[i], dq = land[k] - surface[k];
            if (dp * dq < 0) {
              // Split at the waterline so a sloping bank never sticks up above both surfaces.
              const t = dp / (dp - dq), mid: Pt = [p[0] + t * dx, p[1] + t * dz];
              const bottom = heights[i] + t * (heights[k] - heights[i]);
              const top = land[i] + t * (land[k] - land[i]);
              wall(p, mid, heights[i], bottom, topP, top);
              wall(mid, q, bottom, heights[k], top, topQ);
            } else {
              wall(p, q, heights[i], heights[k], topP, topQ);
            }
          }
        }
      }
    }
  }

  // ---- land-use overlays, bottom to top ------------------------------------
  // One mesh, the layers one after another in it: drawn without depth writes, a later triangle
  // of one draw lies over an earlier one as a later draw did (four draws a tile, each a full
  // upload of the ground material's uniforms, were one)
  const layers: GroundMesh[] = [];
  const b = new Builder();
  // Broad zoning first, then specific plots, gardens and marked surfaces.
  // Never rely on the order in which the map server supplied the features.
  const rank = (props: Record<string, unknown>) => {
    const cls = String(props.class ?? '');
    if (isParking(cls, String(props.subclass ?? ''))) return 7;
    if (DISTRICT.test(cls)) return 0;
    if (/commercial|industrial|railway|military/.test(cls)) return 1;
    if (/retail|school|hospital|university|college|kindergarten|library/.test(cls)) return 2;
    return 4 + ['stadium', 'track', 'pitch'].indexOf(cls);
  };
  const yards: [number, number, number][] = [];
  const seaFade = (x: number, z: number) => 1 - seaBlend(x, z);
  // A meadow can spread several metres into other natural ground. Across
  // paving only allow tufts at the very edge, keeping paths and lots clear.
  const contrast = new Set(beachCells);
  const urban = new Set<number>();
  const grassWidth = GRASS_FADE_M / metersScale;
  const nearCells = (cells: Set<number>, p: Pt, q: Pt) => {
    const x0 = Math.max(0, Math.floor((Math.min(p[0], q[0]) - grassWidth) / cs));
    const z0 = Math.max(0, Math.floor((Math.min(p[1], q[1]) - grassWidth) / cs));
    const x1 = Math.min(grid - 1, Math.floor((Math.max(p[0], q[0]) + grassWidth) / cs));
    const z1 = Math.min(grid - 1, Math.floor((Math.max(p[1], q[1]) + grassWidth) / cs));
    for (let j = z0; j <= z1; j++) for (let i = x0; i <= x1; i++) if (cells.has(j * grid + i)) return true;
    return false;
  };
  for (const name of ['landuse', 'landcover', 'park']) {
    const areas = polygonsOf(name);
    if (name === 'landuse') areas.sort((p, q) => rank(p.props) - rank(q.props));
    for (const { rings, props } of areas) {
      const color = landColor(name, String(props.class ?? ''), String(props.subclass ?? ''));
      if (!color) continue;
      const rgb = hex(color);
      const yard = color === COURT ? 1 : color === SERVICE ? 2 : color === PLAZA ? 3 : color === CAMPUS ? 4 : 0;
      const hard = yard !== 0 || color === PARKING;
      const verdant = color === GREEN || color === WOOD || color === WETLAND;
      const contrasting = color === WOOD || color === WETLAND || color === EARTH || color === BEACH;
      const tint = polar && (color === GREEN || color === WOOD) ? moss : undefined;
      const rim = (x: number, z: number, h: number) => rimColor(tint ? tint(x, z) : rgb, bankAt(x, z) - h);
      const fade = verdant ? beachFade : coastline && color !== BEACH ? seaFade : undefined;
      const draw = (outline: Pt[][], edge?: (x: number, z: number) => number) =>
        drape(outline, (piece, ci, cj, upper) => {
          const key = cj * grid + ci;
          if (contrasting) contrast.add(key);
          if (hard) urban.add(key);
          const paint = verdant && lips.has(key) ? rim : tint;
          overlay(piece, ci, cj, upper, (points, heights) => b.lay(points, heights, rgb, paint, edge));
        });
      const feather = (metres: number, include?: (p: Pt, q: Pt) => boolean) => {
        for (const { band, fade: outward } of featherBands(rings, metres / metersScale, span, include)) {
          draw([band], fade ? (x, z) => Math.max(outward(x, z), fade(x, z)) : outward);
        }
      };
      const start = b.ground.length;
      draw(rings, fade);
      // Narrow transition at the edge of a district. Individual lots
      // within it keep their own boundaries and their own material.
      if (color === COURT && !far) feather(0.32);
      if (yard && b.ground.length > start) yards.push([start, b.ground.length, yard]);
      // The top polygon needs its own fade even if a wood under it already
      // has one. Keep playing fields, paving and airfield markings crisp.
      const width = color === WOOD ? WOOD_FADE_M : color === EARTH || color === BEACH ? EARTH_FADE_M
        : verdant && props.class !== 'pitch' && props.class !== 'playground' ? GRASS_FADE_M : 0;
      if (!width) continue;
      if (color === GREEN) {
        const byPaving = (p: Pt, q: Pt) => urban.size > 0 && nearCells(urban, p, q);
        if (urban.size && !far) feather(0.44, byPaving);
        if (contrast.size || hasDesert) feather(width, (p, q) => !byPaving(p, q) && (hasDesert || nearCells(contrast, p, q)));
      } else {
        feather(width);
      }
    }
  }
  // the airfield over everything else on the ground (its grass would read as a meadow):
  // the field, then its aprons, then runways and taxiways as strips along their lines
  {
    const fields = polygonsOf('aeroway').map(({ rings, props }) => ({ rings, cls: String(props.class ?? '') }));
    for (const cls of ['aerodrome', 'apron']) {
      const rgb = hex(aerowayColor(cls)!);
      for (const field of fields) if (field.cls === cls) {
        drape(field.rings, (piece, ci, cj, upper) => overlay(piece, ci, cj, upper, (points, heights) => b.lay(points, heights, rgb)));
      }
    }
    const layer = vt.layers.aeroway;
    if (layer) {
      const k = span / layer.extent;
      for (const cls of ['taxiway', 'runway']) {
        const rgb = hex(aerowayColor(cls)!);
        const half = STRIP_WIDTH[cls] / 2 / metersScale;
        for (let f = 0; f < layer.length; f++) {
          const feature = layer.feature(f);
          if (feature.type !== 2 || String(feature.properties.class ?? '') !== cls) continue;
          for (const line of feature.loadGeometry()) for (let i = 0; i + 1 < line.length; i++) {
            const ax = line[i].x * k, az = line[i].y * k, bx = line[i + 1].x * k, bz = line[i + 1].y * k;
            const len = Math.hypot(bx - ax, bz - az);
            if (len < 1e-6) continue;
            // a little past each end, so the pieces of a bent strip overlap at the joints
            const ux = (bx - ax) / len, uz = (bz - az) / len, ox = -uz * half, oz = ux * half, ex = ux * half * 0.5, ez = uz * half * 0.5;
            const quad: Pt[] = [[ax - ex + ox, az - ez + oz], [bx + ex + ox, bz + ez + oz], [bx + ex - ox, bz + ez - oz], [ax - ex - ox, az - ez - oz]];
            drape([quad], (piece, ci, cj, upper) => overlay(piece, ci, cj, upper, (points, heights) => b.lay(points, heights, rgb)));
          }
        }
      }
    }
  }
  const cover = b.done();
  if (yards.length) {
    cover.yard = new Uint8Array(cover.ground.length);
    for (const [start, end, yard] of yards) cover.yard.fill(yard, start, end);
  }
  layers.push(cover);

  // ---- water: at the local bank level, with the distance to the shore -------------
  const water = new Builder();
  /**
   * The sea's shores and sands, the neighbours' too: the surf rolls along the shore across a
   * tile's edge, so both tiles must know the same distances there. One grid for all the sea's
   * pieces, for the same reason.
   */
  const coast = () => {
    const reach = 60 / metersScale, far = SURF_SAND[1] / metersScale;
    const shore = new SegmentGrid(reach, reach), sands = new SegmentGrid(far, far);
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const source = dx || dy ? context?.(dx, dy) : prepared;
      const raw = !source && vectors?.(dx, dy);
      const read = source?.polygonsOf ?? (raw && polygonReader(raw, span));
      if (!read) continue;
      const ox = dx * span, oz = dy * span;
      // The coast can run exactly along a tile edge. Only treat that
      // edge as a beach when the tile opposite it is known to be dry.
      const facesLand = (a: Pt, b: Pt) => {
        const side = (i: number) => a[i] !== b[i] ? 0 : a[i] === 0 ? -1 : a[i] === span ? 1 : 0;
        const x = side(0), z = side(1);
        if (!x && !z) return false;
        const other = context?.(dx + x, dy + z);
        if (other) return !other.waters.length;
        const tile = vectors?.(dx + x, dy + z);
        return !!tile && !tile.layers.water;
      };
      const add = (to: SegmentGrid, rings: Pt[][], within: number, keep?: (a: Pt, b: Pt) => boolean) => {
        for (const ring of rings) for (let i = 0; i < ring.length; i++) {
          const a = ring[i], b = ring[(i + 1) % ring.length];
          if (Math.min(a[0], b[0]) + ox > span + within || Math.max(a[0], b[0]) + ox < -within ||
              Math.min(a[1], b[1]) + oz > span + within || Math.max(a[1], b[1]) + oz < -within) continue;
          if (onBorder(a, b) && (to !== shore || !facesLand(a, b))) continue;
          if (keep && !keep(a, b)) continue;
          // a neighbour's padding repeats what its own neighbours have
          const edge = dx || dy ? clipSegment(a[0], a[1], b[0], b[1], span) : [a[0], a[1], b[0], b[1]];
          if (edge) to.add([edge[0] + ox, edge[1] + oz], [edge[2] + ox, edge[3] + oz]);
        }
      };
      if (source) source.waters.forEach((w, k) => { if (w.ocean) add(shore, w.rings, reach, (a, b) => source.across(k, a, b) < 0); });
      else for (const { rings } of read('water', 'ocean')) add(shore, rings, reach);
      for (const { rings } of read('landcover', 'sand')) add(sands, rings, far);
    }
    return { shore, sands, reach };
  };
  // tile-border edges are cuts, not shores
  const onBorder = (a: Pt, b: Pt) => (a[0] <= 0.5 && b[0] <= 0.5) || (a[0] >= span - 0.5 && b[0] >= span - 0.5) || (a[1] <= 0.5 && b[1] <= 0.5) || (a[1] >= span - 0.5 && b[1] >= span - 0.5);
  const sea = waters.some((w) => w.ocean) ? coast() : null;
  waters.forEach((w, k) => {
    if (sea && w.ocean) {
      // Sample the lip, not the height under the waves: offshore the grid
      // reads zero even in front of a cliff. No mapped beach is required.
      const lip: Pt = [0, 0];
      const shoreAt = (x: number, z: number) => {
        const distance = sea.shore.distance(x, z, lip);
        return { distance, sandy: distance < sea.reach && bankAt(...lip) < GENTLE_BANK };
      };
      // The crests follow the distance to the shore, which is only known at the vertices: over
      // a 20-odd m cell they ran in straight pieces with corners. By a beach a whole cell is
      // cut in thirds each way (the sea is level, so the finer cells leave no gaps beside the rest).
      const near = (SURF_REACH / metersScale) + cs * Math.SQRT1_2;
      const fine = new Map<number, boolean>();
      const start = water.ground.length;
      const put = (piece: Pt[]) => water.polygon(piece.map((p) => [p[0], p[1], surfaceAt(waterAreas[k], ...p)]), [0, 0, 0]);
      drape(w.rings, (piece, ci, cj) => {
        const key = cj * grid + ci;
        let split = fine.get(key);
        if (split === undefined) {
          const x = (ci + 0.5) * cs, z = (cj + 0.5) * cs;
          const { distance, sandy } = shoreAt(x, z);
          split = distance < Math.min(near, sea.reach) && (sea.sands.distance(x, z) < SURF_SAND[1] / metersScale ||
            sandy && distance < sandWidth + cs * Math.SQRT1_2);
          fine.set(key, split);
        }
        if (!split) return put(piece);
        for (let i = 0; i < 3; i++) {
          let strip = i > 0 ? clipHalf(piece, 1, 0, -(ci + i / 3) * cs) : piece;
          if (i < 2) strip = clipHalf(strip, -1, 0, (ci + (i + 1) / 3) * cs);
          if (strip.length < 3) continue;
          for (let j = 0; j < 3; j++) {
            let part = j > 0 ? clipHalf(strip, 0, 1, -(cj + j / 3) * cs) : strip;
            if (j < 2) part = clipHalf(part, 0, -1, (cj + (j + 1) / 3) * cs);
            if (part.length >= 3) put(part);
          }
        }
      });
      for (let i = start; i < water.ground.length; i++) {
        const x = water.positions[3*i], z = water.positions[3*i+2];
        const { distance, sandy } = shoreAt(x, z);
        water.shore.push(distance * metersScale);
        water.colors[3*i+1] = surfOn(sea.sands.distance(x, z) * metersScale);
        water.colors[3*i+2] = sandy ? 255 : 0;
      }
      return;
    }
    // distance to the shore (capped at 60 m) for the water's colour and foam
    const reach = 60 / metersScale;
    const shore = new SegmentGrid(reach, reach);
    for (const ring of w.rings) for (let i = 0; i < ring.length; i++) {
      const a = ring[i], b = ring[(i + 1) % ring.length];
      // neither tile-border edges nor edges with water on both sides are shores
      if (!onBorder(a, b) && (w.pool || across(k, a, b) < 0)) shore.add(a, b);
    }
    const shoreOf = (p: Pt) => shore.distance(p[0], p[1]) * metersScale;
    const rgb: Rgb = w.pool ? [1, 0, 0] : [0, 0, 0]; // kind in the colour channel
    // follow the same profile as the bed: the terrain is cut along the shore and kept under it
    drape(w.rings, (piece) => water.polygon(piece.map((p) => [p[0], p[1], surfaceAt(waterAreas[k], ...p)]), rgb, piece.map(shoreOf)));
  });

  const built = { heights: H, driveHeights, waterLevel, waterAreas, terrain: terrain.done(), layers, water: water.done(true), onBeach };
  return far ? { ...built, terrain: pointsOnce(built.terrain), layers: layers.map(pointsOnce), water: pointsOnce(built.water) } : built;
}

export function groundTransferables(g: GroundData): ArrayBuffer[] {
  const out: ArrayBuffer[] = [g.heights.buffer as ArrayBuffer, g.driveHeights.buffer as ArrayBuffer, g.waterLevel.buffer as ArrayBuffer];
  for (const m of [g.terrain, ...g.layers, g.water]) {
    out.push(m.positions.buffer as ArrayBuffer, m.ground.buffer as ArrayBuffer, m.colors.buffer as ArrayBuffer, m.index.buffer as ArrayBuffer);
    if (m.cells) out.push(m.cells.boxes.buffer as ArrayBuffer, m.cells.ends.buffer as ArrayBuffer);
    if (m.shore) out.push(m.shore.buffer as ArrayBuffer);
    if (m.edge) out.push(m.edge.buffer as ArrayBuffer);
    if (m.yard) out.push(m.yard.buffer as ArrayBuffer);
  }
  return out;
}
