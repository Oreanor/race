// Turns one OpenFreeMap PBF tile into GPU-ready typed arrays.
//
// Pure and DOM-free: runs inside the tile worker and in node tests.
// Output is batched per chunk (a sub-square of the tile): one indexed geometry
// for all walls + roofs in the chunk, plus one instance list for windows.
// Geometry is relative to the tile's north-west corner, in mercator meters
// horizontally (x east, z south) and true meters vertically.

import { PbfReader } from 'pbf';
import { VectorTile, classifyRings } from '@mapbox/vector-tile';
import earcut from 'earcut';
import { createRecipe, hashSeed, HOUSE_PALETTE, indexFor, portuguesePastel, type BuildingRecipe } from '../../game/buildings/BuildingStyles.ts';
import { facadeGrid } from '../../game/buildings/FacadeGenerator.ts';
import { buildRoof, canPitch, simplifyRing, ROOF_GABLE, ROOF_TRIM, type RoofKind as PitchedKind, type RoofPoint } from '../../game/buildings/RoofGenerator.ts';
import { PIECES, ROOF_LIP } from '../../game/buildings/pieces.ts';
import type { InstanceSet } from './vegetationTile.ts';
import { buildingStyleKey, primaryTileSeam } from '../../game/buildings/wallOverlap.ts';
import { clusterBuildingStyleKeys, ringArea } from '../../game/buildings/buildingStyleCluster.ts';
import { assembledWall, type BuildingAssembly } from './buildingAssembly.ts';
import { clearedByLandmark, stoneOfLandmark } from '../landmarks/registry.ts';
import { cutCoveredWalls } from './wallCut.ts';
import { doorSteps, STEP_DEPTH, STEP_RISE, STEP_ROWS, STEP_SINK } from './doorSteps.ts';
import { tileCorner, tileSpan, latFromMercator, type TileId } from '../mercator.ts';
import { DEM_SIZE, sampleDem } from './dem.ts';
import { desertness } from './desertGround.ts';

/** Facade texture layout: one bay (BAY m wide, 4 windows) by one floor. */
export const BAY = 8;
export const FLOOR = 3.2;
/** UV that samples the blank wall corner of the facade texture. */
const SOLID_U = 0.012;
const SOLID_V = 0.02;
const ROOF_SHADE = 1;

/**
 * Compact window instances (8 floats each instead of a 16-float matrix + color).
 * offsets: centre x, y, z (tile-local) and raw DEM ground under the building (m). axes: along-wall vector x, z scaled to the
 * window width (mercator meters), window height (m), glass variant (0/1).
 * The outward normal is (axis.z, -axis.x) normalised.
 */
export type WindowData = {
  count: number;
  offsets: Float32Array;
  axes: Float32Array;
};

export type ChunkData = {
  /** chunk centre, tile-local mercator meters */
  cx: number;
  cz: number;
  /** horizontal half-size, mercator meters */
  radius: number;
  maxHeight: number;
  /** Tile-local vertex bounds and terrain interval, computed off the render thread. */
  bounds?: [number, number, number, number, number, number, number, number];
  buildings: number;
  positions: Float32Array;
  normals: Int8Array;
  colors: Uint8Array;
  /** u, v (facade texture coords in bays/floors), glass variant */
  facade: Float32Array;
  /** raw DEM height (m) under each vertex; the shader multiplies by terrain exaggeration */
  ground: Float32Array;
  /** building centre per vertex (tile-local x, z) */
  center: Float32Array;
  /** Stable per-building district rolls and total height, independent of scene origin. */
  style: Float32Array;
  /** window grid per wall vertex: columns, rows, column step (m), row step (m); 0 columns = no windows */
  win: Float32Array;
  /** window frame width and height (m); the ground in window rows (0 = the grid's foot, below it negative)
   * at this vertex, and how much it changes per column, so a fragment finds the ground under any column */
  winSize: Float32Array;
  /** First window row entirely above the terrain along this facade. */
  windowStart: Uint8Array;
  index: Uint16Array | Uint32Array;
  windows: WindowData;
};

export type TileStats = {
  features: number;
  buildings: number;
  triangles: number;
  windows: number;
  bytes: number;
  decodeMs: number;
};

/**
 * Building footprints for gameplay (collisions, later: AI, spawn search).
 * coords: x, z pairs, tile-local mercator meters. ringStart[i] is the first pair
 * of ring i; buildingStart[b] is the first ring of building b (ring 0 = outer).
 * Both arrays carry a terminal entry. bounds: minX, minZ, maxX, maxZ per building.
 * heights: peak roof clearance (m) above the building base.
 * roofs: 8 floats per building — eaves, peak, ridgeAx, ridgeAz, ridgeBx, ridgeBz,
 * halfWidth (true m; 0 = flat), crest (raw DEM under the footprint).
 */
export type FootprintData = {
  coords: Float32Array;
  ringStart: Uint32Array;
  buildingStart: Uint32Array;
  bounds: Float32Array;
  heights: Float32Array;
  /** how high (m) each building's underside is off the ground: a raised part (min_height) has open space under it */
  bases: Float32Array;
  roofs: Float32Array;
};

/** floats per building in FootprintData.roofs */
export const ROOF_STRIDE = 8;

/** Small roof props, instanced: chimneys and vents (same rules as BuildingManager). */
export type AccentData = { chimney: InstanceSet; vent: InstanceSet; antenna: InstanceSet; dish: InstanceSet; ac: InstanceSet };

export type TileData = {
  tile: TileId;
  footprints: FootprintData;
  accents: AccentData;
  corner: [number, number];
  /** cos(latitude) at the tile centre: mercator meters → true meters */
  metersScale: number;
  chunks: ChunkData[];
  stats: TileStats;
};

export type BuildOptions = {
  buildingAssemblies?: Map<string, BuildingAssembly>;
  /** chunks per tile edge; total chunks = n*n */
  chunks: number;
  /** emit instanced window placements */
  windows: boolean;
  /** decoded terrarium heights of the same tile, or null for flat ground */
  dem?: Float32Array | null;
  /**
   * Processed terrain grid (same as the ground mesh: water-carved, road-flattened).
   * When set, building feet sample this instead of raw DEM — otherwise houses float
   * above plazas/roads where the mesh was lowered under the DEM.
   */
  terrain?: { heights: Float32Array; grid: number; shoreHeights?: Float32Array };
  /** shrink footprints and roofs by this many meters, so a detailed copy drawn
   *  on top hides this one completely (no z-fighting) */
  inset?: number;
  /** colour buildings with the same key as rendering/CityBuildings */
  legacyColors?: boolean;
  /**
   * Full look of the old detailed layer: building recipes (style, colours,
   * windows per style), roof lips, pitched roofs, chimneys and vents.
   * Value is the region (country) that biases architecture styles.
   */
  detailed?: { region: string };
  /**
   * True when this building would punch through an elevated deck (tile-local x/z, crest/foot/top m).
   * Skipped so overpasses keep a clear carriageway and their piers.
   */
  onElevatedBridge?: (x: number, z: number, crest: number, foot: number, top: number) => boolean;
};

/** Sample the two terrain triangles at tile fraction (u, v). */
function sampleTerrainGrid(heights: Float32Array, grid: number, u: number, v: number) {
  const n = grid + 1;
  const x = Math.min(grid, Math.max(0, u * grid)), y = Math.min(grid, Math.max(0, v * grid));
  const i = Math.min(grid - 1, Math.floor(x)), j = Math.min(grid - 1, Math.floor(y));
  const fu = x - i, fv = y - j;
  const ha = heights[j * n + i], hb = heights[j * n + i + 1], hc = heights[(j + 1) * n + i], hd = heights[(j + 1) * n + i + 1];
  return fu + fv <= 1 ? ha + (hb - ha) * fu + (hc - ha) * fv : hd + (hc - hd) * (1 - fu) + (hb - hd) * (1 - fv);
}

/** Each piece of the wall over one terrain triangle has a linear ground profile. */
/** Visit the wall's ends and every crossing of the height grid's lines (t from 0 at A to 1 at B). */
function alongWall(ax: number, az: number, bx: number, bz: number, cell: number, visit: (t: number) => void) {
  visit(0);
  visit(1);
  const lines = (from: number, to: number) => {
    const min = Math.min(from, to), max = Math.max(from, to);
    for (let line = Math.floor(min / cell) + 1; line * cell < max; line++) visit((line * cell - from) / (to - from));
  };
  lines(ax, bx);
  lines(az, bz);
  lines(ax + az, bx + bz);
}

function highestAlongWall(ax: number, az: number, bx: number, bz: number, cell: number,
  at: (x: number, z: number) => number) {
  let high = -Infinity;
  alongWall(ax, az, bx, bz, cell, (t) => { high = Math.max(high, at(ax + (bx - ax) * t, az + (bz - az) * t)); });
  return high;
}

/**
 * How far the terrain rises above the straight line from ga (at A) to gb (at B) anywhere along
 * the wall (m, 0 if never): a hump the shader's per-column ground cannot see.
 */
function humpAlongWall(ax: number, az: number, bx: number, bz: number, cell: number,
  at: (x: number, z: number) => number, ga: number, gb: number) {
  let hump = 0;
  alongWall(ax, az, bx, bz, cell, (t) => { hump = Math.max(hump, at(ax + (bx - ax) * t, az + (bz - az) * t) - (ga + (gb - ga) * t)); });
  return hump;
}

/** windowStart for a wall whose rows count from the grid's foot whatever the ground (raised parts). */
export const ROWS_FROM_FOOT = 255;
/** windowStart is the terrain's hump over the wall's ground line in eighths of a row. */
export const HUMP_STEPS = 8;

/** Wall kept clear round every window: nothing (a roof, a neighbour's wall, the wall's top) comes closer (m). */
const WINDOW_CLEAR = 0.12;
/** The farthest a roof's trim stands out past its walls (m): 50 cm eaves and their board. */
const TRIM_REACH = 0.66;


/** reach below sampled crest so walls still meet DEM on slopes / tile seams */
const WALL_SKIRT = 3.5;

type Pt = [number, number];

class ChunkBuilder {
  // The vertices, written straight into typed buffers that double when full (as plain arrays
  // with a push a number they were 7 % of a tile's build, and most of its garbage).
  /** vertices written */
  count = 0;
  private room = 512;
  positions = new Float32Array(this.room * 3);
  normals = new Int8Array(this.room * 3);
  colors = new Uint8Array(this.room * 3);
  facade = new Float32Array(this.room * 3);
  ground = new Float32Array(this.room);
  center = new Float32Array(this.room * 2);
  style = new Float32Array(this.room * 3);
  styleValues: [number, number, number] = [0, 0, 0];
  win = new Float32Array(this.room * 4);
  winSize = new Float32Array(this.room * 4);
  windowStart = new Uint8Array(this.room);
  private grow() {
    const room = this.room * 2;
    const more = <A extends Float32Array | Int8Array | Uint8Array>(old: A, per: number): A => {
      const next = new (old.constructor as new (n: number) => A)(room * per);
      next.set(old);
      return next;
    };
    this.positions = more(this.positions, 3); this.normals = more(this.normals, 3); this.colors = more(this.colors, 3);
    this.facade = more(this.facade, 3); this.ground = more(this.ground, 1); this.center = more(this.center, 2);
    this.style = more(this.style, 3); this.win = more(this.win, 4); this.winSize = more(this.winSize, 4);
    this.windowStart = more(this.windowStart, 1);
    this.room = room;
  }
  firstWindowRow = 0;
  index: number[] = [];
  /** window grid applied to the vertices being written */
  grid: [number, number, number, number, number, number] = [0, 0, 0, 0, 0, 0];
  /** the ground in window rows at the wall's ends A and B, and its change per column */
  feet: [number, number, number] = [0, 0, 0];
  /** per-building context for vertices */
  cx = 0;
  cz = 0;
  windowOffsets: number[] = [];
  windowAxes: number[] = [];
  buildings = 0;
  maxHeight = 0;

  vertex(x: number, y: number, z: number, nx: number, ny: number, nz: number, rgb: Pt3, u: number, v: number, glass: number, ground = 0, foot = 0) {
    if (this.count === this.room) this.grow();
    const i = this.count++, i2 = i * 2, i3 = i * 3, i4 = i * 4;
    const positions = this.positions;
    positions[i3] = x; positions[i3 + 1] = y; positions[i3 + 2] = z;
    this.ground[i] = ground;
    this.center[i2] = this.cx; this.center[i2 + 1] = this.cz;
    const style = this.styleValues, styles = this.style;
    styles[i3] = style[0]; styles[i3 + 1] = style[1]; styles[i3 + 2] = style[2];
    const g = this.grid, win = this.win, winSize = this.winSize;
    win[i4] = g[0]; win[i4 + 1] = g[1]; win[i4 + 2] = g[2]; win[i4 + 3] = g[3];
    winSize[i4] = g[4]; winSize[i4 + 1] = g[5]; winSize[i4 + 2] = foot; winSize[i4 + 3] = this.feet[2];
    this.windowStart[i] = this.firstWindowRow;
    const normals = this.normals;
    normals[i3] = Math.round(nx * 127); normals[i3 + 1] = Math.round(ny * 127); normals[i3 + 2] = Math.round(nz * 127);
    const colors = this.colors;
    colors[i3] = rgb[0]; colors[i3 + 1] = rgb[1]; colors[i3 + 2] = rgb[2];
    const facade = this.facade;
    facade[i3] = u; facade[i3 + 1] = v; facade[i3 + 2] = glass;
    return i;
  }

  quad(ax: number, az: number, bx: number, bz: number, y0: number, y1: number, nx: number, nz: number, rgb: Pt3, u1: number, v0: number, v1: number, glass: number, textured: boolean, g: [number, number, number, number], u0 = 0, v0b = v0) {
    const uA = textured ? u0 : SOLID_U;
    const uB = textured ? u1 : SOLID_U;
    const vA = textured ? v0 : SOLID_V;
    const vAb = textured ? v0b : SOLID_V;
    const vB = textured ? v1 : SOLID_V;
    const [fa, fb] = this.feet;
    const i = this.vertex(ax, y0, az, nx, 0, nz, rgb, uA, vA, glass, g[0], fa);
    this.vertex(bx, y0, bz, nx, 0, nz, rgb, uB, vAb, glass, g[1], fb);
    this.vertex(bx, y1, bz, nx, 0, nz, rgb, uB, vB, glass, g[2], fb);
    this.vertex(ax, y1, az, nx, 0, nz, rgb, uA, vB, glass, g[3], fa);
    // triangle (A0, B1, B0) faces (dz, -dx); flip when the outward normal is opposite
    const facesOut = (bz - az) * nx - (bx - ax) * nz > 0;
    if (facesOut) this.index.push(i, i + 2, i + 1, i, i + 3, i + 2);
    else this.index.push(i, i + 1, i + 2, i, i + 2, i + 3);
  }

  /** A flat three- or four-cornered face (corners in order round it), its front toward `n`. */
  face(p: Pt3[], n: Pt3, rgb: Pt3, glass: number, ground: number) {
    const i = this.count;
    for (const [x, y, z] of p) this.vertex(x, y, z, n[0], n[1], n[2], rgb, SOLID_U, SOLID_V, glass, ground);
    const ux = p[1][0] - p[0][0], uy = p[1][1] - p[0][1], uz = p[1][2] - p[0][2];
    const vx = p[2][0] - p[0][0], vy = p[2][1] - p[0][1], vz = p[2][2] - p[0][2];
    // three: front faces wind counter-clockwise, their cross product toward the viewer
    const front = (uy * vz - uz * vy) * n[0] + (uz * vx - ux * vz) * n[1] + (ux * vy - uy * vx) * n[2] > 0;
    if (front) this.index.push(i, i + 1, i + 2);
    else this.index.push(i, i + 2, i + 1);
    if (p.length === 4) {
      if (front) this.index.push(i, i + 2, i + 3);
      else this.index.push(i, i + 3, i + 2);
    }
  }

  /** A level four-cornered face at height y (x/z corners in order round it), facing up or down. */
  slab(p: Pt[], y: number, up: boolean, rgb: Pt3, glass: number, ground: number) {
    this.face(p.map(([x, z]) => [x, y, z] as Pt3), [0, up ? 1 : -1, 0], rgb, glass, ground);
  }
}

type Pt3 = [number, number, number];

/** A door step's stone or concrete (bytes), one per building. */
function stepStone(seed: number): Pt3 {
  const tones: Pt3[] = [[168, 164, 156], [150, 148, 144], [182, 174, 160], [136, 134, 130]];
  return jitterRgb(tones[(Math.imul(seed ^ 0x5e9, 0x9e3779b1) >>> 0) % tones.length], seed);
}

function rgbBytes(hex: string): Pt3 {
  const value = Number.parseInt(hex.slice(1), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

const WALLS = portuguesePastel.wallColors.map(rgbBytes);

/** Shift each channel by up to ±3 (of 255) from the building seed. */
function jitterRgb(rgb: Pt3, seed: number): Pt3 {
  const d = (salt: number) => ((Math.imul(seed ^ salt, 0x9e3779b1) >>> 0) % 7) - 3;
  return [
    Math.max(0, Math.min(255, rgb[0] + d(0x1b873593))),
    Math.max(0, Math.min(255, rgb[1] + d(0x85ebca6b))),
    Math.max(0, Math.min(255, rgb[2] + d(0xc2b2ae35))),
  ];
}
const ROOFS = portuguesePastel.roofColors.map(rgbBytes);

/** An even 0–1 draw from a building's seed (its low bits alone are far from even). */
/** The distance between the segments a–b and c–d (0 where they cross). */
function segmentDistance(ax: number, az: number, bx: number, bz: number, cx: number, cz: number, dx: number, dz: number) {
  const d1 = turn(ax, az, bx, bz, cx, cz), d2 = turn(ax, az, bx, bz, dx, dz);
  const d3 = turn(cx, cz, dx, dz, ax, az), d4 = turn(cx, cz, dx, dz, bx, bz);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return 0;
  return Math.min(pointToSegment(ax, az, cx, cz, dx, dz), pointToSegment(bx, bz, cx, cz, dx, dz),
    pointToSegment(cx, cz, ax, az, bx, bz), pointToSegment(dx, dz, ax, az, bx, bz));
}

function turn(px: number, pz: number, qx: number, qz: number, rx: number, rz: number) {
  return (qx - px) * (rz - pz) - (qz - pz) * (rx - px);
}

function pointToSegment(px: number, pz: number, sx: number, sz: number, ex: number, ez: number) {
  const vx = ex - sx, vz = ez - sz, l2 = vx * vx + vz * vz;
  const k = l2 > 0 ? Math.max(0, Math.min(1, ((px - sx) * vx + (pz - sz) * vz) / l2)) : 0;
  return Math.hypot(px - sx - vx * k, pz - sz - vz * k);
}

/** How far a parapet stands up over its flat roof (m). */
function parapetHeight(seed: number) {
  return 0.55 + (seed % 4) * 0.12;
}

function trimRoll(seed: number, salt: number) {
  return (Math.imul(seed ^ salt, 0x9e3779b1) >>> 0) / 4294967296;
}
const GLASS_VARIANTS = portuguesePastel.windowColors.length;

/** Sutherland–Hodgman against the tile square [0, extent]². Keeps winding. */
export function clipRing(ring: Pt[], extent: number): Pt[] {
  let out = ring;
  const edges: [(p: Pt) => boolean, (a: Pt, b: Pt) => Pt][] = [
    [(p) => p[0] >= 0, (a, b) => [0, a[1] + (b[1] - a[1]) * (0 - a[0]) / (b[0] - a[0])]],
    [(p) => p[0] <= extent, (a, b) => [extent, a[1] + (b[1] - a[1]) * (extent - a[0]) / (b[0] - a[0])]],
    [(p) => p[1] >= 0, (a, b) => [a[0] + (b[0] - a[0]) * (0 - a[1]) / (b[1] - a[1]), 0]],
    [(p) => p[1] <= extent, (a, b) => [a[0] + (b[0] - a[0]) * (extent - a[1]) / (b[1] - a[1]), extent]],
  ];
  for (const [inside, cross] of edges) {
    if (out.length < 3) return [];
    const next: Pt[] = [];
    for (let i = 0; i < out.length; i++) {
      const a = out[i];
      const b = out[(i + 1) % out.length];
      const ina = inside(a);
      const inb = inside(b);
      if (ina) {
        next.push(a);
        if (!inb) next.push(cross(a, b));
      } else if (inb) next.push(cross(a, b));
    }
    out = next;
  }
  return out;
}

function signedArea(ring: Pt[]) {
  let sum = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    sum += a[0] * b[1] - b[0] * a[1];
  }
  return sum / 2;
}

/**
 * True for an edge that sits on a tile border the neighbour already seals.
 *
 * Buildings clipped across a tile (by us or by the vector source) get a fake
 * edge along the cut. Skipping that edge on *both* tiles left a hole into the
 * hollow shell — visible on large footprints that barely spill over a boundary
 * (Forum Coimbra, etc.). Own the min edges (x=0, y=0); the neighbour owns the
 * shared line via those, so we drop only the max edges (x=extent, y=extent).
 */
export function omitBorderWall(a: Pt, b: Pt, extent: number) {
  const e = 0.5;
  return (a[0] >= extent - e && b[0] >= extent - e)
    || (a[1] >= extent - e && b[1] >= extent - e);
}

function prepareRing(points: { x: number; y: number }[], extent: number): Pt[] {
  const ring: Pt[] = points.map((p) => [p.x, p.y]);
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (ring.length > 1 && first[0] === last[0] && first[1] === last[1]) ring.pop();
  let inside = true;
  for (const p of ring) if (p[0] < 0 || p[1] < 0 || p[0] > extent || p[1] > extent) { inside = false; break; }
  const clipped = inside ? ring : clipRing(ring, extent);
  // drop duplicate consecutive points produced by clipping
  const clean: Pt[] = [];
  for (const p of clipped) {
    const prev = clean[clean.length - 1];
    if (!prev || Math.abs(prev[0] - p[0]) > 1e-6 || Math.abs(prev[1] - p[1]) > 1e-6) clean.push(p);
  }
  if (clean.length > 1) {
    const a = clean[0];
    const b = clean[clean.length - 1];
    if (Math.abs(a[0] - b[0]) < 1e-6 && Math.abs(a[1] - b[1]) < 1e-6) clean.pop();
  }
  return clean.length >= 3 ? clean : [];
}

/** Move every vertex inward by `d` (tile pixels) along the corner bisector. */
function insetRing(ring: Pt[], sign: number, d: number): Pt[] {
  if (d <= 0) return ring;
  const n = ring.length;
  const out: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const p = ring[(i + n - 1) % n], c = ring[i], q = ring[(i + 1) % n];
    const l1 = Math.hypot(c[0] - p[0], c[1] - p[1]) || 1;
    const l2 = Math.hypot(q[0] - c[0], q[1] - c[1]) || 1;
    // outward normals of the two edges
    const n1x = sign * (c[1] - p[1]) / l1, n1z = sign * -(c[0] - p[0]) / l1;
    const n2x = sign * (q[1] - c[1]) / l2, n2z = sign * -(q[0] - c[0]) / l2;
    let bx = n1x + n2x, bz = n1z + n2z;
    const bl = Math.hypot(bx, bz);
    if (bl < 1e-6) { out.push(c); continue; }
    bx /= bl; bz /= bl;
    const cos = Math.max(0.35, bx * n1x + bz * n1z); // limit long miters on sharp corners
    out.push([c[0] - bx * d / cos, c[1] - bz * d / cos]);
  }
  return out;
}

/** Tile pixel to lng/lat exactly like VectorTileFeature.toGeoJSON. */
function lngLatOf(tile: TileId, extent: number, x: number, y: number): [number, number] {
  const size = extent * 2 ** tile.z;
  const x0 = extent * tile.x;
  const y0 = extent * tile.y;
  const y2 = 180 - (y + y0) * 360 / size;
  return [(x + x0) * 360 / size - 180, 360 / Math.PI * Math.atan(Math.exp(y2 * Math.PI / 180)) - 90];
}

function linearRgb(hex: string): Pt3 {
  const v = Number.parseInt(hex.slice(1), 16);
  const f = (c: number) => { const x = c / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; };
  return [f((v >> 16) & 255), f((v >> 8) & 255), f(v & 255)];
}

/** Same spot rule as BuildingManager.decorPoint. */
function decorPoint(points: RoofPoint[], seed: number): RoofPoint {
  let sx = 0, sz = 0;
  for (const p of points) { sx += p.x; sz += p.z; }
  const corner = points[indexFor(points.length, seed)] ?? points[0];
  const n = points.length || 1;
  return { x: sx / n * 0.55 + corner.x * 0.45, z: sz / n * 0.55 + corner.z * 0.45 };
}

class Props {
  matrices: number[] = [];
  ground: number[] = [];
  colors: number[] = [];
  /** `yaw`: turned about the vertical (radians), +z of the model toward (sin, cos) */
  push(x: number, y: number, z: number, toMerc: number, ground: number, rgb: Pt3, yaw = 0) {
    const c = Math.cos(yaw), s = Math.sin(yaw);
    this.matrices.push(c * toMerc, 0, -s * toMerc, 0, 0, 1, 0, 0, s * toMerc, 0, c * toMerc, 0, x, y, z, 1);
    this.ground.push(ground);
    this.colors.push(rgb[0], rgb[1], rgb[2]);
  }
  done(): InstanceSet {
    return { count: this.ground.length, matrices: new Float32Array(this.matrices), ground: new Float32Array(this.ground), colors: new Float32Array(this.colors) };
  }
}

// Instanced window size in true meters.
const WINDOW_W = 1.2;
const WINDOW_H = 1.5;
const WINDOW_SPACING = 2.7;

/**
 * What a building part's recipe is chosen from: the whole building's, never the part's own.
 * A tower's setbacks are parts of their own; each one judged by its own storeys alone (a 12 m
 * crown over a 60 m shaft is a low house), the parts of one building took different styles and
 * colours, and the facade painted some of them as glass, as patches up the tower's walls.
 * The building: its assembly where there is one, else the parts that share its style key, as
 * tall as the tallest of them, from the ground.
 */
function recipeFacts(key: string, assembly: { height: number; base: number } | undefined, shared: [number, number, number] | undefined, height: number, base: number) {
  if (assembly) return { id: 0, key, height: assembly.height, base: assembly.base };
  if (shared) return { id: 0, key, height: Math.max(height, shared[2]), base: 0 };
  return { id: 0, key, height, base };
}

/**
 * Added to a building's style roll (aStyle.y, otherwise 0…1) when it stands on an airfield: the
 * facade shader, the door steps and the window hits then take it as futuristic, whatever the skin.
 */
export const AIRPORT_STYLE = 2;
export const isAirportStyle = (roofRoll: number) => roofRoll >= AIRPORT_STYLE;

/** The airfields' outlines (aeroway `aerodrome`), in building-layer pixels. */
function airfieldRings(vt: VectorTile, extent: number): { x: number; y: number }[][][] {
  const layer = vt.layers.aeroway;
  if (!layer) return [];
  const scale = extent / layer.extent;
  const out: { x: number; y: number }[][][] = [];
  for (let i = 0; i < layer.length; i++) {
    const feature = layer.feature(i);
    if (feature.type !== 3 || feature.properties.class !== 'aerodrome') continue;
    for (const polygon of classifyRings(feature.loadGeometry())) out.push(polygon.map(ring => ring.map(p => ({ x: p.x * scale, y: p.y * scale }))));
  }
  return out;
}

/** Historic sites (the `park` layer's class `historic`: Giza's plateau, its cemeteries), in building-layer pixels. */
function historicRings(vt: VectorTile, extent: number): { x: number; y: number }[][][] {
  const layer = vt.layers.park;
  if (!layer) return [];
  const scale = extent / layer.extent;
  const out: { x: number; y: number }[][][] = [];
  for (let i = 0; i < layer.length; i++) {
    const feature = layer.feature(i);
    if (feature.type !== 3 || feature.properties.class !== 'historic') continue;
    for (const polygon of classifyRings(feature.loadGeometry())) out.push(polygon.map(ring => ring.map(p => ({ x: p.x * scale, y: p.y * scale }))));
  }
  return out;
}

/** a ruin's limestone, and its top a shade darker */
const RUIN_STONE: Pt3 = [205, 178, 132];
const RUIN_TOP: Pt3 = [184, 157, 113];

/** Inside one of the polygons (outer ring in, holes out). */
function insideAny(x: number, y: number, polygons: { x: number; y: number }[][][]) {
  const inRing = (ring: { x: number; y: number }[]) => {
    let hit = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const a = ring[i], b = ring[j];
      if ((a.y > y) !== (b.y > y) && x < (b.x - a.x) * (y - a.y) / (b.y - a.y) + a.x) hit = !hit;
    }
    return hit;
  };
  return polygons.some(([outer, ...holes]) => outer && inRing(outer) && !holes.some(inRing));
}

export function buildTile(buffer: ArrayBuffer | Uint8Array | VectorTile, tile: TileId, options: BuildOptions): TileData {
  const started = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const span = tileSpan(tile.z);
  const corner = tileCorner(tile);
  const metersScale = Math.cos(latFromMercator(corner[1] - span / 2) * Math.PI / 180);
  const toMerc = 1 / metersScale; // true meters → mercator meters
  const n = Math.max(1, Math.floor(options.chunks));
  const builders: ChunkBuilder[] = Array.from({ length: n * n }, () => new ChunkBuilder());
  const stats: TileStats = { features: 0, buildings: 0, triangles: 0, windows: 0, bytes: 0, decodeMs: 0 };

  const chimneys = new Props();
  const vents = new Props();
  // roof clutter (TV masts, satellite dishes) and air conditioners hung on the walls
  const antennas = new Props();
  const dishes = new Props();
  const coolers = new Props();
  const fpCoords: number[] = [];
  const fpRings: number[] = [];
  const fpBuildings: number[] = [];
  const fpBounds: number[] = [];
  const fpHeights: number[] = [];
  const fpBases: number[] = [];
  const fpRoofs: number[] = [];
  /** Per footprint: how far its roof's trim stands up over the roof (a parapet) and out past its walls (eaves, a cornice), in metres. */
  const fpTrim: number[] = [];

  /**
   * What finishes a building's walls at the roof, chosen with its roof (pass 1) and drawn
   * with the walls (pass 2), so it follows them where a neighbour's wall takes over:
   * lip: a band in roof colour flush with the flat roof; eaves: the wall going on up to a
   * pitched roof; cornice: a moulding standing out of the wall under the roof's edge;
   * parapet: the wall going on up past the roof (to `top`).
   */
  type Trim = { mode: 'lip' | 'eaves' | 'cornice' | 'parapet'; depth: number; height: number; rgb: Pt3; top: number };
  // walls are collected and resolved per tile, then emitted (see pass 2)
  type Face = {
    owner: string; ax: number; az: number; bx: number; bz: number; y0: number; y1: number; order: number;
    chunk: ChunkBuilder; cx: number; cz: number; styleValues: [number, number, number]; nx: number; nz: number; length: number; ground: [number, number];
    crest: number; base: number; top: number; wall: Pt3; roof: Pt3; glass: number; recipe: BuildingRecipe;
    facadeLength: number; facadeOffset: number;
    trim: Trim;
    /** its building in the footprint arrays */
    fp: number;
    /** the walls before and after this one round its ring (faces index, -1: none) */
    prev: number; next: number;
    /** how a moulding's front moves out per metre of depth at A and B to meet the next wall's (null: too sharp a corner) */
    ma: Pt | null; mb: Pt | null;
  };
  const faces: Face[] = [];

  const vt = buffer instanceof VectorTile ? buffer : new VectorTile(new PbfReader(buffer));
  const layer = vt.layers.building;
  const dem = options.dem ?? null;
  const terrain = options.terrain ?? null;
  const terrainAt = (x: number, z: number) => {
    if (!terrain) return dem ? sampleDem(dem, x / span * DEM_SIZE, z / span * DEM_SIZE) : 0;
    const height = sampleTerrainGrid(terrain.heights, terrain.grid, x / span, z / span);
    return terrain.shoreHeights
      ? Math.max(height, sampleTerrainGrid(terrain.shoreHeights, terrain.grid, x / span, z / span))
      : height;
  };
  if (layer) {
    const extent = layer.extent;
    const k = span / extent; // tile pixels → mercator meters
    const demScale = DEM_SIZE / extent;
    // Prefer the same height field the ground mesh uses (carved/flattened); raw DEM
    // sits above plazas and road beds and leaves houses hanging in the air.
    const groundAt = (p: Pt) => terrain
      ? sampleTerrainGrid(terrain.heights, terrain.grid, p[0] / extent, p[1] / extent)
      : dem ? sampleDem(dem, p[0] * demScale, p[1] * demScale) : 0;
    const inset = (options.inset ?? 0) * toMerc / k; // meters → tile pixels
    const metresPerPixel = k * metersScale;

    // Pass 1. OSM often has a building outline plus its parts (building:part) with
    // the same or overlapping footprints. Cull duplicate volumes, never the lower
    // storeys beneath a raised part. Overlapping outlines still rule out pitched roofs.
    type Point = { x: number; y: number };
    type Candidate = { id: string; height: number; base: number; ring: Point[]; cx: number; cy: number; box: [number, number, number, number]; area: number; hasHoles: boolean };
    const parsed: (ReturnType<typeof classifyRings> | null)[] = [];
    const byFootprint = new Map<string, Candidate[]>();
    const ringKey = (outline: Point[]) => [...new Set(outline.map(p => `${p.x},${p.y}`))].sort().join(';');
    for (let f = 0; f < layer.length; f++) {
      const feature = layer.feature(f);
      const props = feature.properties;
      if (feature.type !== 3 || props.hide_3d === true || props.hide_3d === 'true') { parsed.push(null); continue; }
      const reported = Number(props.render_height ?? props.height);
      const base0 = Math.max(0, Number(props.render_min_height ?? props.min_height ?? 0) || 0);
      const height0 = Math.max(base0 + 3, Math.max(3, Math.min(320, Number.isFinite(reported) && reported > 0 ? reported : 10)));
      const polygons = classifyRings(feature.loadGeometry());
      parsed.push(polygons);
      polygons.forEach((polygon, pi) => {
        const ring = polygon[0];
        if (!ring || ring.length < 3) return;
        const fp = [ringKey(ring), ...polygon.slice(1).map(ringKey).sort()].join('|');
        let sx = 0, sy = 0, x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (const p of ring) { sx += p.x; sy += p.y; x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
        // a landmark's own model stands here (landmarks/registry): its OSM parts give way
        const span = Math.hypot(x1 - x0, y1 - y0) * metresPerPixel;
        if (clearedByLandmark(...lngLatOf(tile, extent, sx / ring.length, sy / ring.length), span)) return;
        const candidate: Candidate = {
          id: `${f}:${pi}`, height: height0, base: base0, ring, cx: sx / ring.length, cy: sy / ring.length,
          box: [x0, y0, x1, y1], area: ringArea(ring), hasHoles: polygon.length > 1,
        };
        const group = byFootprint.get(fp);
        if (group) group.push(candidate);
        else byFootprint.set(fp, [candidate]);
      });
    }
    const containsHeight = (outer: Candidate, inner: Candidate) => outer.base <= inner.base + 0.05 && outer.height >= inner.height - 0.05;
    const candidates: Candidate[] = [];
    for (const group of byFootprint.values()) {
      const visible: Candidate[] = [];
      for (const part of group.sort((a, b) => a.base - b.base || b.height - a.height)) {
        if (!visible.some(prior => containsHeight(prior, part))) visible.push(part);
      }
      candidates.push(...visible);
    }
    const keep = new Set(candidates.map(c => c.id));
    const styleParts = candidates.map((c) => {
      const ring = prepareRing(c.ring, extent).map(([x, y]) => ({ x, y }));
      const ll = ring.map((p) => lngLatOf(tile, extent, p.x, p.y));
      const seam = primaryTileSeam(ring, extent).map((p) => lngLatOf(tile, extent, p.x, p.y));
      return { ...c, box: c.box as [number, number, number, number], ring, area: ringArea(ring), styleKey: buildingStyleKey(c.height, c.base, ll, seam) };
    });
    // Shared walls / overlapping parts only: proximity alone recolours unrelated houses.
    const styleKeys = clusterBuildingStyleKeys(styleParts, { pxToMeters: k * metersScale, proximityM: 0, maxHeightDelta: Infinity });
    for (const part of styleParts) {
      const assembly = options.buildingAssemblies?.get(part.id);
      if (assembly) styleKeys.set(part.id, assembly.key);
    }
    const styles = new Map<string, [number, number, number]>();
    const fields = airfieldRings(vt, extent);
    const airport = new Set<string>();
    for (const part of styleParts) {
      const key = styleKeys.get(part.id)!;
      if (fields.length && insideAny(part.cx, part.cy, fields)) airport.add(key);
      const prior = styles.get(key);
      const styleHeight = options.buildingAssemblies?.get(part.id)?.height ?? part.height;
      if (prior) { prior[2] = Math.max(prior[2], styleHeight); continue; }
      // The canonical key also works when the neighbouring tile sees only the cut half.
      styles.set(key, [hashSeed(`district:${key}`) >>> 0, hashSeed(`roof:${key}`) >>> 0, styleHeight]);
    }
    for (const [key, style] of styles) {
      style[0] /= 4294967296; style[1] /= 4294967296;
      // an airport's buildings are futuristic under every skin (see AIRPORT_STYLE)
      if (airport.has(key)) style[1] += AIRPORT_STYLE;
    }
    const crowded = new Set<string>();
    const buried = new Set<string>();
    {
      const cell = 64;
      const grid = new Map<string, Candidate[]>();
      for (const c of candidates) {
        const key = `${Math.floor(c.cx / cell)},${Math.floor(c.cy / cell)}`;
        const list = grid.get(key);
        if (list) list.push(c); else grid.set(key, [c]);
      }
      const side = (a: Point, b: Point, p: Point) => (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
      const insideRing = (p: Point, ring: Point[]) => {
        let hit = false;
        for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
          const a = ring[i], b = ring[j];
          if (side(a, b, p) === 0 && p.x >= Math.min(a.x, b.x) && p.x <= Math.max(a.x, b.x)
              && p.y >= Math.min(a.y, b.y) && p.y <= Math.max(a.y, b.y)) return true;
          if ((a.y > p.y) !== (b.y > p.y) && p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x) hit = !hit;
        }
        return hit;
      };
      const isConvex = (ring: Point[]) => {
        // Vector-tile rings can repeat their first point at the end.
        const first = ring[0], last = ring[ring.length - 1];
        const count = first.x === last.x && first.y === last.y ? ring.length - 1 : ring.length;
        let direction = 0;
        for (let i = 0; i < count; i++) {
          const turn = Math.sign(side(ring[i], ring[(i + 1) % count], ring[(i + 2) % count]));
          if (turn === 0) continue;
          if (direction && turn !== direction) return false;
          direction = turn;
        }
        return direction !== 0;
      };
      const containers = new Set(candidates.filter(c => !c.hasHoles && isConvex(c.ring)));
      const containsFootprint = (a: Candidate, b: Candidate) => {
        if (!containers.has(a) || a.area < b.area || a.box[0] > b.box[0] || a.box[1] > b.box[1]
            || a.box[2] < b.box[2] || a.box[3] < b.box[3]) return false;
        return b.ring.every(point => insideRing(point, a.ring));
      };
      for (const a of candidates) {
        for (let gx = Math.floor(a.box[0] / cell); gx <= Math.floor(a.box[2] / cell); gx++) {
          for (let gy = Math.floor(a.box[1] / cell); gy <= Math.floor(a.box[3] / cell); gy++) {
            for (const b of grid.get(`${gx},${gy}`) ?? []) {
              if (b === a || b.cx < a.box[0] || b.cx > a.box[2] || b.cy < a.box[1] || b.cy > a.box[3]) continue;
              if (!insideRing({ x: b.cx, y: b.cy }, a.ring)) continue;
              crowded.add(a.id);
              crowded.add(b.id);
              const larger = a.area > b.area || a.base < b.base - 0.05 || a.height > b.height + 0.05 || a.id < b.id;
              if (larger && containsHeight(a, b) && containsFootprint(a, b)) buried.add(b.id);
            }
          }
        }
      }
    }

    // A building on a historic site in a desert is a ruin (Giza's mastabas and temples, untagged in
    // the tiles): bare stone, no windows, roofs or mouldings. Not in the cities' historic sites,
    // where they are whole houses (a kremlin, an old town).
    const sites = historicRings(vt, extent);
    const ruinAt = (x: number, y: number) => sites.length > 0 && insideAny(x, y, sites) && desertness(...lngLatOf(tile, extent, x, y)) >= 0.5;

    for (let f = 0; f < layer.length; f++) {
      const feature = layer.feature(f);
      stats.features++;
      if (feature.type !== 3) continue;
      const props = feature.properties;
      if (props.hide_3d === true || props.hide_3d === 'true') continue;
      const reported = Number(props.render_height ?? props.height);
      const base = Math.max(0, Number(props.render_min_height ?? props.min_height ?? 0) || 0);
      // same clamps as GameEngine.rememberPart, so keys and heights match the detailed layer
      const measured = Math.max(3, Math.min(320, Number.isFinite(reported) && reported > 0 ? reported : 10));
      const featureHeight = Math.max(base + 3, measured);
      const polygons = parsed[f];
      if (!polygons) continue;
      for (let pi = 0; pi < polygons.length; pi++) {
        const polygon = polygons[pi];
        if (!keep.has(`${f}:${pi}`) || buried.has(`${f}:${pi}`)) continue;
        const buildingId = `${f}:${pi}`;
        const assembly = options.buildingAssemblies?.get(buildingId);
        const outer = prepareRing(polygon[0], extent);
        if (outer.length < 3) continue;
        let ox = 0, oy = 0;
        for (const p of outer) { ox += p[0]; oy += p[1]; }
        // a landmark's stonework (Fort Wood): bare walls as a ruin's
        const landmarkStone = stoneOfLandmark(...lngLatOf(tile, extent, ox / outer.length, oy / outer.length));
        const ruin = landmarkStone !== null || ruinAt(ox / outer.length, oy / outer.length);
        const height = featureHeight;
        const rings = [outer, ...polygon.slice(1).map((ring) => prepareRing(ring, extent)).filter((ring) => ring.length >= 3)];
        // Colour/style seed: full footprint inside the tile; on a tile seam only the
        // primary cut edge (busiest of N/E/S/W). A thin sliver has most vertices
        // "on edge" — hashing all of them made the two halves diverge.
        const ringLngLat = outer.map((p) => lngLatOf(tile, extent, p[0], p[1]));
        const seamPx = primaryTileSeam(outer.map((p) => ({ x: p[0], y: p[1] })), extent);
        const seamLngLat = seamPx.map((p) => lngLatOf(tile, extent, p.x, p.y));
        const key = styleKeys.get(buildingId) ?? buildingStyleKey(measured, base, ringLngLat, seamLngLat);
        const seed = hashSeed(key);
        let wall = WALLS[indexFor(WALLS.length, seed)];
        let roof = ROOFS[indexFor(ROOFS.length, seed ^ 0x51f0c3)];
        const glassIndex = indexFor(GLASS_VARIANTS, seed ^ 0x6d2b79f5);
        let cxSum = 0;
        let czSum = 0;
        for (const p of outer) { cxSum += p[0]; czSum += p[1]; }
        const gx = Math.min(n - 1, Math.max(0, Math.floor(cxSum / outer.length / extent * n)));
        const gz = Math.min(n - 1, Math.max(0, Math.floor(czSum / outer.length / extent * n)));
        const chunk = builders[gz * n + gx];
        chunk.styleValues = styles.get(key) ?? [0, 0, height];
        chunk.cx = cxSum / outer.length * k;
        chunk.cz = czSum / outer.length * k;
        // the ground it stands on: the highest point under its corners; a building cut by the
        // tile's edge takes it from the cut only, so both halves (built by two tiles, each
        // seeing its own half) stand at one height instead of one stepping down
        const onEdge = (p: Pt) => p[0] <= 0.5 || p[1] <= 0.5 || p[0] >= extent - 0.5 || p[1] >= extent - 0.5;
        const cut = outer.filter(onEdge);
        let crest = 0;
        for (const p of cut.length >= 2 ? cut : outer) crest = Math.max(crest, groundAt(p));
        // overpass through this volume → no house (keeps the deck / piers clear)
        if (options.onElevatedBridge) {
          let sx = 0, sz = 0;
          for (const p of outer) { sx += p[0] * k; sz += p[1] * k; }
          const samples: Pt[] = [[sx / outer.length, sz / outer.length]];
          for (const p of outer) samples.push([p[0] * k, p[1] * k]);
          for (let i = 0; i < outer.length; i++) {
            const a = outer[i], b = outer[(i + 1) % outer.length];
            samples.push([(a[0] + b[0]) * 0.5 * k, (a[1] + b[1]) * 0.5 * k]);
          }
          const foot = crest + base, topC = crest + height;
          if (samples.some(([x, z]) => options.onElevatedBridge!(x, z, crest, foot, topC))) continue;
        }
        chunk.buildings++;
        const recipe = options.detailed && !ruin
          ? createRecipe(recipeFacts(key, assembly, styles.get(key), measured, base), HOUSE_PALETTE, 'auto', options.detailed.region)
          : null;
        stats.buildings++;
        chunk.maxHeight = Math.max(chunk.maxHeight, height);

        fpBuildings.push(fpRings.length);
        let bx0 = Infinity, bz0 = Infinity, bx1 = -Infinity, bz1 = -Infinity;
        for (const ring of rings) {
          fpRings.push(fpCoords.length / 2);
          for (const p of ring) {
            const x = p[0] * k, z = p[1] * k;
            fpCoords.push(x, z);
            if (x < bx0) bx0 = x; if (x > bx1) bx1 = x;
            if (z < bz0) bz0 = z; if (z > bz1) bz1 = z;
          }
        }
        fpBounds.push(bx0, bz0, bx1, bz1);
        // peak filled in after the roof is chosen (wall height until then)
        fpHeights.push(height);
        fpBases.push(base);

        const clear = height - base;
        // Facade: plinth, a window body tiled in whole floors, and a cap.
        const plinth = Math.min(0.42, Math.max(0.16, clear * 0.1));
        const cap = Math.min(0.5, Math.max(0.18, clear * 0.09));
        const usable = clear - plinth - cap;
        let floors = Math.max(1, Math.round(usable / FLOOR));
        while (floors > 1 && usable / floors < 2.2) floors--;
        const hasWindows = !ruin && clear >= 2.2 && usable > 0.8;
        const body0 = base + plinth;
        const body1 = height - cap;

        const top = height - (options.inset ?? 0);
        if (recipe) {
          wall = rgbBytes(recipe.colors.wall);
          roof = rgbBytes(recipe.colors.roof);
        }
        // a barely visible per-building shade: the facade shader seeds each building's
        // window rhythm and trim from its wall colour, and 8 palette colours alone would
        // give whole streets the same facade
        if (landmarkStone) { wall = landmarkStone; roof = landmarkStone.map((c) => Math.round(c * 0.88)) as Pt3; }
        else if (ruin) { wall = RUIN_STONE; roof = RUIN_TOP; }
        wall = jitterRgb(wall, seed);
        const trim: Trim = { mode: 'lip', depth: 0, height: ROOF_LIP, rgb: roof, top: 0 };
        const shrunk: Pt[][] = [];
        for (let r = 0; r < rings.length; r++) {
          const source = rings[r];
          const sign = (signedArea(source) > 0 ? 1 : -1) * (r === 0 ? 1 : -1);
          const ring = insetRing(source, sign, inset);
          shrunk.push(ring);
          // this ring's walls by edge, linked round the ring once it is done
          const ringFaces: (Face | null)[] = new Array(ring.length).fill(null);
          for (let i = 0; i < ring.length; i++) {
            const a = ring[i];
            const b = ring[(i + 1) % ring.length];
            if (omitBorderWall(source[i], source[(i + 1) % source.length], extent)) continue;
            const g: [number, number, number, number] = [groundAt(a), groundAt(b), crest, crest];
            const ax = a[0] * k, az = a[1] * k, bx = b[0] * k, bz = b[1] * k;
            const dx = bx - ax;
            const dz = bz - az;
            const lengthMerc = Math.hypot(dx, dz);
            if (lengthMerc < 1e-3) continue;
            const nx = sign * dz / lengthMerc;
            const nz = sign * -dx / lengthMerc;
            const length = lengthMerc * metersScale;
            if (recipe) {
              const frame = assembly ? assembledWall(assembly,
                [tile.x * 4096 + a[0] * 4096 / extent, tile.y * 4096 + a[1] * 4096 / extent],
                [tile.x * 4096 + b[0] * 4096 / extent, tile.y * 4096 + b[1] * 4096 / extent]) : null;
              const face: Face = {
                facadeLength: frame ? frame.length * span / 4096 * metersScale : length,
                facadeOffset: frame ? frame.offset * span / 4096 * metersScale : 0,
                // a wall standing on the ground reaches down to it whatever its crest (neighbours
                // on a slope have different crests): only a raised part (min_height) starts higher
                owner: buildingId, ax, az, bx, bz, y0: base > 0.3 ? crest + base : -1e6, y1: crest + top, order: faces.length,
                chunk, cx: chunk.cx, cz: chunk.cz, styleValues: chunk.styleValues, nx, nz, length, ground: [g[0], g[1]],
                crest, base, top, wall, roof, glass: glassIndex, recipe,
                trim, prev: -1, next: -1, ma: null, mb: null, fp: fpBuildings.length - 1,
              };
              faces.push(face);
              ringFaces[i] = face;
              continue;
            }
            const textured = hasWindows && length >= 1.55;
            if (!textured) {
              chunk.quad(ax, az, bx, bz, base - WALL_SKIRT, top, nx, nz, wall, 0, 0, 0, glassIndex, false, g);
              continue;
            }
            const bays = length >= 3.4 ? Math.max(1, Math.round(length / BAY)) : 0;
            // walls hang from the crest; the lower band reaches down to the sloped ground
            chunk.quad(ax, az, bx, bz, base - WALL_SKIRT, body0, nx, nz, wall, 0, 0, 0, glassIndex, false, g);
            chunk.quad(ax, az, bx, bz, body0, body1, nx, nz, wall, bays, 0, floors, glassIndex, bays > 0, [crest, crest, crest, crest]);
            chunk.quad(ax, az, bx, bz, body1, top, nx, nz, wall, 0, 0, 0, glassIndex, false, [crest, crest, crest, crest]);
            if (options.windows && length >= 2.5) {
              const columns = Math.floor((length - 0.6) / WINDOW_SPACING);
              if (columns < 1) continue;
              const step = length / columns;
              const floorH = (body1 - body0) / floors;
              const w = Math.min(WINDOW_W, step * 0.7);
              const h = Math.min(WINDOW_H, floorH * 0.6);
              const tx = dx / lengthMerc;
              const tz = dz / lengthMerc;
              // axis such that (axis.z, -axis.x) is the outward normal
              const ox = sign * tx * w * toMerc;
              const oz = sign * tz * w * toMerc;
              const lift = 0.05 * toMerc;
              for (let fl = 0; fl < floors; fl++) {
                const y = body0 + floorH * (fl + 0.55);
                for (let c = 0; c < columns; c++) {
                  const along = (c + 0.5) * step * toMerc;
                  const px = ax + tx * along + nx * lift;
                  const pz = az + tz * along + nz * lift;
                  chunk.windowOffsets.push(px, y, pz, crest);
                  chunk.windowAxes.push(ox, oz, h, glassIndex);
                }
              }
            }
          }
          // round the ring: a moulding's fronts on two walls meet on the corner's bisector
          const miter = (p: Face, q: Face): Pt | null => {
            const dot = p.nx * q.nx + p.nz * q.nz;
            return dot < -0.6 ? null : [(p.nx + q.nx) / (1 + dot), (p.nz + q.nz) / (1 + dot)];
          };
          for (let i = 0; i < ring.length; i++) {
            const face = ringFaces[i];
            if (!face) continue;
            const before = ringFaces[(i + ring.length - 1) % ring.length];
            const after = ringFaces[(i + 1) % ring.length];
            if (before && before !== face) { face.prev = before.order; face.ma = miter(before, face); }
            if (after && after !== face) { face.next = after.order; face.mb = miter(face, after); }
          }
        }

        // Pitched roof (as the detailed layer chose it), only for free-standing footprints.
        const points: RoofPoint[] = recipe ? outer.map((p) => ({ x: (p[0] * k - chunk.cx) * metersScale, z: (p[1] * k - chunk.cz) * metersScale })) : [];
        const roofKind = recipe?.roofKind ?? 'flat';
        const wantsPitch = roofKind !== 'flat' && roofKind !== 'parapet';
        const pitched = Boolean(recipe) && wantsPitch && !crowded.has(buildingId)
          && (roofKind === 'compound' || canPitch(simplifyRing(points)));
        // eaves standing 30–50 cm out past the walls, the gable ends 25 cm
        const eaves = pitched ? 0.3 + Math.floor(trimRoll(recipe!.seed, 0x7a11) * 3) * 0.1 : 0;
        const ridge = pitched ? buildRoof(points, top + ROOF_LIP - 0.04, roofKind as PitchedKind, recipe!.seed, { eaves, rake: 0.25 }) : null;
        // a low parapet round a flat roof: chosen ones, and some taller blocks whose footprint
        // could not take the pitched roof they were given
        const parapet = Boolean(recipe) && !ridge && !crowded.has(buildingId)
          && (roofKind === 'parapet' || (clear >= 12 && recipe!.seed % 5 < 2));
        // light stone or stucco for mouldings and the boards under the eaves
        const trimRgb: Pt3 = [0, 1, 2].map((c) => Math.round(wall[c] * 0.45 + [238, 232, 220][c] * 0.55)) as Pt3;
        if (ridge) {
          // the wall goes on up to meet the roof's underside at its line
          Object.assign(trim, { mode: 'eaves', height: ROOF_LIP - 0.04, rgb: wall });
        } else if (recipe && !parapet && clear >= 4 && clear <= 45 && trimRoll(recipe.seed, 0x2c1b) < 0.7) {
          // a cornice on most houses and middle blocks (towers and sheds keep a plain edge):
          // 16–32 cm out, its face down to just past the wall's top
          const depth = [0.16, 0.24, 0.32][Math.floor(trimRoll(recipe.seed, 0x5e3d) * 3)];
          Object.assign(trim, { mode: 'cornice', depth, height: ROOF_LIP + 0.06 + depth * 0.6, rgb: trimRgb });
        }

        // Flat roof. Under a pitched one too, a little lower (where the two would fight for the same
        // pixels the pitched one is far above): it closes the box where the footprint strays outside
        // the simpler shape the pitched roof was built on.
        const flat: number[] = [];
        const holes: number[] = [];
        for (let r = 0; r < shrunk.length; r++) {
          if (r > 0) holes.push(flat.length / 2);
          for (const p of shrunk[r]) flat.push(p[0] * k, p[1] * k);
        }
        const triangles = earcut(flat, holes, 2);
        const capY = recipe ? top + ROOF_LIP : top;
        const flatY = ridge ? top + 0.02 : capY;
        // collision roof: pitched falls from the ridge to the eaves; flat is a slab
        const eavesY = ridge ? ridge.eavesY : capY;
        const peakY = ridge ? ridge.ridgeY : capY;
        fpHeights[fpHeights.length - 1] = peakY;
        if (ridge) {
          fpRoofs.push(
            eavesY, peakY,
            chunk.cx + ridge.ridgeA.x * toMerc, chunk.cz + ridge.ridgeA.z * toMerc,
            chunk.cx + ridge.ridgeB.x * toMerc, chunk.cz + ridge.ridgeB.z * toMerc,
            ridge.halfWidth, crest,
          );
        } else {
          fpRoofs.push(eavesY, peakY, 0, 0, 0, 0, 0, crest);
        }
        fpTrim.push(parapet ? parapetHeight(recipe!.seed) : 0, ridge ? eaves + 0.14 : trim.mode === 'cornice' ? trim.depth : 0);
        if (triangles.length) {
          const start = chunk.count;
          for (let i = 0; i < flat.length; i += 2) {
            chunk.vertex(flat[i], flatY, flat[i + 1], 0, 1, 0, roof, SOLID_U, SOLID_V, ROOF_SHADE, crest);
          }
          // earcut returns clockwise triangles in x/z-down space; flip for an upward face
          for (let t = 0; t < triangles.length; t += 3) {
            const p0 = triangles[t], p1 = triangles[t + 1], p2 = triangles[t + 2];
            const cross = (flat[p1 * 2] - flat[p0 * 2]) * (flat[p2 * 2 + 1] - flat[p0 * 2 + 1]) - (flat[p1 * 2 + 1] - flat[p0 * 2 + 1]) * (flat[p2 * 2] - flat[p0 * 2]);
            // three: front faces are CCW seen from +Y, i.e. cross (x,z) < 0
            if (cross < 0) chunk.index.push(start + p0, start + p1, start + p2);
            else chunk.index.push(start + p0, start + p2, start + p1);
          }
        }
        if (parapet) {
          // the wall going up past the roof: outer face in the wall's own plane from its top,
          // a thin top and an inner face, in wall colour; the walls skip their roof lip
          const ring = shrunk[0];
          const sign = signedArea(rings[0]) > 0 ? 1 : -1;
          const h = parapetHeight(recipe!.seed);
          const y1 = capY + h;
          Object.assign(trim, { mode: 'parapet', top: y1 });
          // the inner face on the ring moved in, mitred: its corners meet
          const innerRing = insetRing(ring, sign, 0.26 * toMerc / k);
          const inner: Pt3 = [Math.round(wall[0] * 0.86), Math.round(wall[1] * 0.86), Math.round(wall[2] * 0.86)];
          const g4: [number, number, number, number] = [crest, crest, crest, crest];
          for (let i = 0; i < ring.length; i++) {
            const a = ring[i], b = ring[(i + 1) % ring.length];
            const ax = a[0] * k, az = a[1] * k, bx = b[0] * k, bz = b[1] * k;
            const len = Math.hypot(bx - ax, bz - az);
            if (len < 1e-3) continue;
            const nx = sign * (bz - az) / len, nz = sign * -(bx - ax) / len;
            const ia = innerRing[i], ib = innerRing[(i + 1) % ring.length];
            const iax = ia[0] * k, iaz = ia[1] * k, ibx = ib[0] * k, ibz = ib[1] * k;
            chunk.quad(iax, iaz, ibx, ibz, capY - 0.02, y1, -nx, -nz, inner, 0, 0, 0, glassIndex, false, g4);
            chunk.slab([[ax, az], [bx, bz], [ibx, ibz], [iax, iaz]], y1, true, wall, glassIndex, crest);
          }
        }
        if (recipe) {
          if (ridge) {
            // triangles of one flat face (a slope's two halves, a board) share their corners
            // (found by its numbers: the corner's place in the roof's own arrays, its face's
            // normal and part; a string key a corner was a fortieth of the whole tile's build)
            const pos = ridge.positions;
            const shared = new Map<number, number[]>();
            for (let i = 0; i < pos.length; i += 9) {
              const nxr = ridge.normals[i], nyr = ridge.normals[i + 1], nzr = ridge.normals[i + 2];
              const x0 = chunk.cx + pos[i] * toMerc, y0 = pos[i + 1], z0 = chunk.cz + pos[i + 2] * toMerc;
              const x1 = chunk.cx + pos[i + 3] * toMerc, y1r = pos[i + 4], z1 = chunk.cz + pos[i + 5] * toMerc;
              const x2 = chunk.cx + pos[i + 6] * toMerc, y2 = pos[i + 7], z2 = chunk.cz + pos[i + 8] * toMerc;
              // keep the side the normal points to as the front face
              const ux = x1 - x0, uy = y1r - y0, uz = z1 - z0;
              const vx = x2 - x0, vy = y2 - y0, vz = z2 - z0;
              const gx = uy * vz - uz * vy, gy = uz * vx - ux * vz, gz = ux * vy - uy * vx;
              const front = gx * nxr + gy * nyr + gz * nzr >= 0;
              // gable ends in the wall's colour, the boards and soffit under the eaves in trim
              const part = ridge.parts[i / 9];
              const rgb = part === ROOF_GABLE ? wall : part === ROOF_TRIM ? trimRgb : roof;
              let id0 = 0, id1 = 0, id2 = 0;
              for (let c = 0; c < 3; c++) {
                // the roof builder gives a shared corner the same numbers each time
                const o = i + c * 3;
                const px = pos[o], py = pos[o + 1], pz = pos[o + 2];
                let bucket = shared.get(px);
                if (!bucket) shared.set(px, bucket = []);
                let id = -1;
                // a bucket: the corners with this x, each as [its place in pos, its triangle's start, its vertex]
                for (let b = 0; b < bucket.length; b += 3) {
                  const q = bucket[b], t = bucket[b + 1];
                  if (pos[q + 1] === py && pos[q + 2] === pz && ridge.normals[t] === nxr && ridge.normals[t + 1] === nyr && ridge.normals[t + 2] === nzr && ridge.parts[t / 9] === part) { id = bucket[b + 2]; break; }
                }
                if (id < 0) {
                  id = c === 0 ? chunk.vertex(x0, y0, z0, nxr, nyr, nzr, rgb, SOLID_U, SOLID_V, ROOF_SHADE, crest)
                    : c === 1 ? chunk.vertex(x1, y1r, z1, nxr, nyr, nzr, rgb, SOLID_U, SOLID_V, ROOF_SHADE, crest)
                    : chunk.vertex(x2, y2, z2, nxr, nyr, nzr, rgb, SOLID_U, SOLID_V, ROOF_SHADE, crest);
                  bucket.push(o, i, id);
                }
                if (c === 0) id0 = id; else if (c === 1) id1 = id; else id2 = id;
              }
              if (front) chunk.index.push(id0, id1, id2); else chunk.index.push(id0, id2, id1);
            }
            chunk.maxHeight = Math.max(chunk.maxHeight, ridge.ridgeY + 1);
          }
          const at = (p: RoofPoint) => [chunk.cx + p.x * toMerc, chunk.cz + p.z * toMerc] as const;
          if (recipe.features.chimney) {
            const size = PIECES.chimney;
            const spot = ridge
              ? { x: ridge.ridgeA.x + (ridge.ridgeB.x - ridge.ridgeA.x) * (0.22 + (recipe.seed % 40) / 100), z: ridge.ridgeA.z + (ridge.ridgeB.z - ridge.ridgeA.z) * (0.22 + (recipe.seed % 40) / 100) }
              : decorPoint(points, recipe.seed);
            const y = ridge ? ridge.ridgeY + size.h * 0.35 : top + 0.42 + size.h * 0.42;
            const [x, z] = at(spot);
            chimneys.push(x, y, z, toMerc, crest, linearRgb(recipe.colors.roof));
          }
          if (recipe.features.vent) {
            const spot = decorPoint(points, recipe.seed ^ 91);
            const y = ridge ? ridge.ridgeY + 0.12 : top + 0.42 + PIECES.vent.h * 0.5;
            const [x, z] = at(spot);
            vents.push(x, y, z, toMerc, crest, linearRgb(recipe.colors.metal));
          }
          // a TV mast on one roof in three, a satellite dish on one flat roof in eight
          const roll = (salt: number) => ((recipe.seed ^ salt) * 2654435761 >>> 0) / 4294967296;
          if (roll(0x51ed) < 0.33) {
            const spot = ridge
              ? { x: ridge.ridgeA.x + (ridge.ridgeB.x - ridge.ridgeA.x) * 0.7, z: ridge.ridgeA.z + (ridge.ridgeB.z - ridge.ridgeA.z) * 0.7 }
              : decorPoint(points, recipe.seed ^ 0x2b7);
            const [x, z] = at(spot);
            antennas.push(x, ridge ? ridge.ridgeY : top + 0.42, z, toMerc, crest, [0.18, 0.18, 0.2], roll(0x77) * Math.PI);
          }
          if (!ridge && roll(0xd15) < 0.125) {
            const [x, z] = at(decorPoint(points, recipe.seed ^ 0x4c1));
            dishes.push(x, top + 0.42, z, toMerc, crest, [0.82, 0.82, 0.8], roll(0x99) * Math.PI * 2);
          }
        }
      }
    }
  }

  // Pass 2. Coincident walls (shared by neighbours, or by an outline and its
  // parts) keep one owner per height range — no double walls flickering, and a
  // roof lip only where the wall really reaches its own top.
  if (faces.length) {
    // walls up to 40 cm apart are one wall: OSM neighbours rarely share their vertices
    // exactly, and two faces that close flicker through each other from any distance
    const pieces = cutCoveredWalls(faces, 0.4 * toMerc);
    const reachesTop = (face: Face, cap: number | undefined) => !(cap != null && cap - face.crest < face.top - 0.05);
    // which walls still reach their top at their start (A) and end (B): a moulding turns the
    // corner onto the next wall only where that wall is there to take it
    const openA = new Set<number>(), openB = new Set<number>();
    for (const { wall, t0, t1, top } of pieces) {
      if (!reachesTop(wall, top)) continue;
      if (t0 === 0) openA.add(wall.order);
      if (t1 === 1) openB.add(wall.order);
    }
    // Footprints by 32 m cell, to find a lower roof standing against a wall.
    const fpCount = fpBuildings.length;
    const fpCell = 32 / metersScale;
    const fpGrid = new Map<string, number[]>();
    for (let b = 0; b < fpCount; b++) {
      for (let gx = Math.floor(fpBounds[b * 4] / fpCell); gx <= Math.floor(fpBounds[b * 4 + 2] / fpCell); gx++) {
        for (let gz = Math.floor(fpBounds[b * 4 + 1] / fpCell); gz <= Math.floor(fpBounds[b * 4 + 3] / fpCell); gz++) {
          const key = `${gx},${gz}`;
          const list = fpGrid.get(key);
          if (list) list.push(b); else fpGrid.set(key, [b]);
        }
      }
    }
    const insideFp = (b: number, x: number, z: number) => {
      if (x < fpBounds[b * 4] || x > fpBounds[b * 4 + 2] || z < fpBounds[b * 4 + 1] || z > fpBounds[b * 4 + 3]) return false;
      let hit = false;
      const r1 = b + 1 < fpCount ? fpBuildings[b + 1] : fpRings.length;
      for (let r = fpBuildings[b]; r < r1; r++) {
        const p0 = fpRings[r], p1 = r + 1 < fpRings.length ? fpRings[r + 1] : fpCoords.length / 2;
        for (let i = p0, j = p1 - 1; i < p1; j = i++) {
          const xi = fpCoords[i * 2], zi = fpCoords[i * 2 + 1], xj = fpCoords[j * 2], zj = fpCoords[j * 2 + 1];
          if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) hit = !hit;
        }
      }
      return hit;
    };
    /** The other buildings whose footprint comes within reach of its roof's trim of this wall. */
    const standingNear = (face: Face) => {
      const pad = (TRIM_REACH + 0.3) * toMerc;
      const x0 = Math.min(face.ax, face.bx) - pad, x1 = Math.max(face.ax, face.bx) + pad;
      const z0 = Math.min(face.az, face.bz) - pad, z1 = Math.max(face.az, face.bz) + pad;
      const near = new Set<number>();
      for (let gx = Math.floor(x0 / fpCell); gx <= Math.floor(x1 / fpCell); gx++) {
        for (let gz = Math.floor(z0 / fpCell); gz <= Math.floor(z1 / fpCell); gz++) {
          for (const b of fpGrid.get(`${gx},${gz}`) ?? []) {
            if (b !== face.fp && fpBounds[b * 4] <= x1 && fpBounds[b * 4 + 2] >= x0 && fpBounds[b * 4 + 1] <= z1 && fpBounds[b * 4 + 3] >= z0) near.add(b);
          }
        }
      }
      return [...near];
    };
    /**
     * How far (m) footprint b is from the segment p–q: 0 where they touch or cross. Exact up to
     * `limit` (m) only: an edge whose box lies further than that from the segment's is not
     * measured (the callers only ask "nearer than limit?"). Measuring every edge of every
     * building nearby for each window column was a sixth of a tile's whole build.
     */
    const footprintToSegment = (b: number, px: number, pz: number, qx: number, qz: number, limit: number) => {
      if (insideFp(b, px, pz) || insideFp(b, qx, qz)) return 0;
      let best = Infinity;
      const reach = limit / metersScale;
      const sx0 = Math.min(px, qx) - reach, sx1 = Math.max(px, qx) + reach;
      const sz0 = Math.min(pz, qz) - reach, sz1 = Math.max(pz, qz) + reach;
      const r1 = b + 1 < fpCount ? fpBuildings[b + 1] : fpRings.length;
      for (let r = fpBuildings[b]; r < r1; r++) {
        const p0 = fpRings[r], p1 = r + 1 < fpRings.length ? fpRings[r + 1] : fpCoords.length / 2;
        for (let i = p0, j = p1 - 1; i < p1; j = i++) {
          const jx = fpCoords[j * 2], jz = fpCoords[j * 2 + 1], ix = fpCoords[i * 2], iz = fpCoords[i * 2 + 1];
          if ((jx < sx0 && ix < sx0) || (jx > sx1 && ix > sx1) || (jz < sz0 && iz < sz0) || (jz > sz1 && iz > sz1)) continue;
          best = Math.min(best, segmentDistance(jx, jz, ix, iz, px, pz, qx, qz));
          if (best === 0) return 0;
        }
      }
      return best * metersScale;
    };
    /** The highest footprint b's roof stands over the segment p–q (its slope carried on past its walls), with its parapet. */
    const roofOver = (b: number, px: number, pz: number, qx: number, qz: number) => {
      const eaves = fpRoofs[b * ROOF_STRIDE], peak = fpHeights[b], half = fpRoofs[b * ROOF_STRIDE + 6];
      let roof = eaves;
      if (half > 0) {
        // pitched: highest where the segment comes nearest the ridge
        const near = segmentDistance(fpRoofs[b * ROOF_STRIDE + 2], fpRoofs[b * ROOF_STRIDE + 3], fpRoofs[b * ROOF_STRIDE + 4], fpRoofs[b * ROOF_STRIDE + 5], px, pz, qx, qz);
        roof = peak - (peak - eaves) * Math.min(1, near * metersScale / half);
      }
      return fpRoofs[b * ROOF_STRIDE + 7] + roof + fpTrim[b * 2];
    };
    for (const { wall: face, t0, t1, top: cap } of pieces) {
      const chunk = face.chunk;
      chunk.cx = face.cx;
      chunk.cz = face.cz;
      chunk.styleValues = face.styleValues;
      const ax = face.ax + (face.bx - face.ax) * t0, az = face.az + (face.bz - face.az) * t0;
      const bx = face.ax + (face.bx - face.ax) * t1, bz = face.az + (face.bz - face.az) * t1;
      // a wall on the ground hangs into it (no gap on a slope / DEM mismatch); a raised part
      // starts at its base, else the skirt would cover the wall of the part below and flicker
      const y0 = face.base > 0.3 ? face.base : face.base - WALL_SKIRT;
      // under a raised part the wall stops where that part begins (no roof lip up there)
      const capped = !reachesTop(face, cap);
      const wallTop = capped ? Math.max(y0 + 0.1, cap! - face.crest) : face.top;
      const full = facadeGrid(face.facadeLength, face.base, face.top, face.recipe);
      // A window is drawn whole or not at all. The wall keeps the building's rhythm (it meets its
      // other walls round the corner) but drops each storey and column something would slice:
      // the cut under a raised part above, another building standing against it (each column
      // looks at what stands outside it), a neighbour's wall taking over at either end. Columns
      // keeping the same storeys make one stretch of wall, split between two columns.
      const stretches: { t0: number; t1: number; grid: typeof full; rowSkip: number }[] = [];
      if (!full) stretches.push({ t0, t1, grid: null, rowSkip: 0 });
      else {
        // the largest window any skin draws in a cell: up to 6% over the grid's pane, tall doors
        // reaching 0.32 of a storey over the cell's middle (not in the bottom row), ribbons the
        // cell's whole width
        const up = Math.max(full.h * 0.53, full.m > 1 ? full.rowStep * 0.32 : 0), down = full.h * 0.53;
        const winTop = (k: number) => full.v0 + (k + 0.5) * full.rowStep + up;
        const winBottom = (k: number) => full.v0 + (k + 0.5) * full.rowStep - down;
        let rowEnd = full.m;
        // under a cornice the top storey keeps clear of its cove, which meets the wall lower down
        const ceiling = !capped && face.trim.mode === 'cornice' ? Math.min(wallTop, face.top + ROOF_LIP - face.trim.height) : wallTop;
        while (rowEnd > 0 && winTop(rowEnd - 1) > ceiling - WINDOW_CLEAR) rowEnd--;
        // a raised part stands on the roof below it: its own foot is that roof
        const foot = face.base > 0.3 ? face.base + ROOF_LIP : -Infinity;
        const tAt = (u: number) => (full.u0 + u * full.step - face.facadeOffset) / face.length;
        const ua = (face.facadeOffset + face.length * t0 - full.u0) / full.step;
        const ub = (face.facadeOffset + face.length * t1 - full.u0) / full.step;
        const half = 0.42 + 0.02 / full.step, clear = WINDOW_CLEAR / full.step;
        const skip: number[] = [];
        const near = standingNear(face);
        for (let c = 0; c < full.n; c++) {
          const lo = c + 0.5 - half - clear, hi = c + 0.5 + half + clear;
          // off this piece, or sliced by its end
          if (hi <= ua || lo >= ub || (t0 > 0 && lo < ua) || (t1 < 1 && hi > ub)) { skip.push(rowEnd); continue; }
          let floor = foot;
          if (near.length) {
            // the column's strip on the wall, and the same 12 cm out: a building counts if its
            // eaves or cornice reach the strip, or it stands within 25 cm in front of it
            const ta = tAt(lo), tb = tAt(hi), mid = 0.125 * toMerc;
            const px = face.ax + (face.bx - face.ax) * ta, pz = face.az + (face.bz - face.az) * ta;
            const qx = face.ax + (face.bx - face.ax) * tb, qz = face.az + (face.bz - face.az) * tb;
            const ox = face.nx * mid, oz = face.nz * mid;
            const pad = (TRIM_REACH + 0.1) * toMerc;
            const x0 = Math.min(px, qx, px + ox, qx + ox) - pad, x1 = Math.max(px, qx, px + ox, qx + ox) + pad;
            const z0 = Math.min(pz, qz, pz + oz, qz + oz) - pad, z1 = Math.max(pz, qz, pz + oz, qz + oz) + pad;
            for (const b of near) {
              if (fpBounds[b * 4] > x1 || fpBounds[b * 4 + 2] < x0 || fpBounds[b * 4 + 1] > z1 || fpBounds[b * 4 + 3] < z0) continue;
              const eaves = Math.max(0.05, fpTrim[b * 2 + 1]) + 0.03;
              if (footprintToSegment(b, px, pz, qx, qz, eaves) > eaves
                && footprintToSegment(b, px + ox, pz + oz, qx + ox, qz + oz, 0.125) > 0.125) continue;
              floor = Math.max(floor, roofOver(b, px, pz, qx, qz) - face.crest);
            }
          }
          let r = 0;
          while (r < rowEnd && winBottom(r) < floor + WINDOW_CLEAR) r++;
          skip.push(r);
        }
        for (let c = 0; c < full.n;) {
          let e = c + 1;
          while (e < full.n && skip[e] === skip[c]) e++;
          const sa = c === 0 ? t0 : Math.max(t0, Math.min(t1, tAt(c)));
          const sb = e === full.n ? t1 : Math.max(t0, Math.min(t1, tAt(e)));
          const r = skip[c];
          if (sb > sa + 1e-9) {
            stretches.push({
              t0: sa, t1: sb, rowSkip: r,
              grid: r < rowEnd ? { ...full, m: rowEnd - r, n: e - c, v0: full.v0 + r * full.rowStep, u0: full.u0 + c * full.step } : null,
            });
          }
          c = e;
        }
      }
      for (const { t0: s0, t1: s1, grid, rowSkip } of stretches) {
        const ax = face.ax + (face.bx - face.ax) * s0, az = face.az + (face.bz - face.az) * s0;
        const bx = face.ax + (face.bx - face.ax) * s1, bz = face.az + (face.bz - face.az) * s1;
        const ga = face.ground[0] + (face.ground[1] - face.ground[0]) * s0;
        const gb = face.ground[0] + (face.ground[1] - face.ground[0]) * s1;
        chunk.grid = grid ? [grid.n, grid.m, grid.step, grid.rowStep, grid.w, grid.h] : [0, 0, 0, 0, 0, 0];
        chunk.firstWindowRow = 0;
        chunk.feet = [0, 0, 0];
        if (face.base > 0.3) chunk.firstWindowRow = ROWS_FROM_FOOT;
        else if (terrain || dem) {
          const cell = span / (terrain?.grid ?? DEM_SIZE);
          if (grid) {
            // the shader finds the ground under each column on the line from ga to gb (so the
            // downhill end shows its lower storeys); a hump along the wall lifts every column
            const hump = humpAlongWall(ax, az, bx, bz, cell, terrainAt, ga, gb);
            chunk.firstWindowRow = Math.min(254, Math.ceil(hump / grid.rowStep * HUMP_STEPS - 1e-3));
          } else {
            const high = highestAlongWall(face.ax, face.az, face.bx, face.bz, cell, terrainAt);
            chunk.firstWindowRow = Math.min(31, Math.max(0, Math.ceil((high - face.crest) / 3.4 - 1e-4))) * HUMP_STEPS;
          }
        }
        if (grid && rowSkip > 0 && face.base <= 0.3) {
          // the storeys dropped under a roof sit below the grid's foot now: keep the shader from
          // drawing them back as the lower storeys of a wall on a slope
          const lowest = (Math.min(ga, gb) - face.crest - grid.v0) / grid.rowStep;
          chunk.firstWindowRow = Math.min(254, Math.max(chunk.firstWindowRow, Math.ceil((0.15 - lowest) * HUMP_STEPS)));
        }
        const u0 = grid ? (face.facadeOffset + face.length * s0 - grid.u0) / grid.step : 0;
        const u1 = grid ? (face.facadeOffset + face.length * s1 - grid.u0) / grid.step : 0;
        // the rows count from the drawn height (y over the ground at that corner), so on a
        // slope they stay level: the bottom corners stand on ga and gb, the top on the crest
        const v0 = grid ? (y0 + ga - face.crest - grid.v0) / grid.rowStep : 0;
        const v0b = grid ? (y0 + gb - face.crest - grid.v0) / grid.rowStep : 0;
        const v1 = grid ? (wallTop - grid.v0) / grid.rowStep : 0;
        // where the ground is in rows (doors stand on it only where it is near the grid's foot)
        if (grid) {
          const fa = (ga - face.crest - grid.v0) / grid.rowStep, fb = (gb - face.crest - grid.v0) / grid.rowStep;
          chunk.feet = [fa, fb, Math.abs(u1 - u0) > 1e-6 ? (fb - fa) / (u1 - u0) : 0];
        }
        chunk.quad(ax, az, bx, bz, y0, wallTop, face.nx, face.nz, face.wall, u1, v0, v1, face.glass, true, [ga, gb, face.crest, face.crest], u0, v0b);
        // a step under each front door, sunk into the ground: the terrain cuts it where it rises
        if (grid && face.base <= 0.3) {
          const [fa, , slope] = chunk.feet;
          const steps = doorSteps({
            rgb: face.wall, nx: Math.round(face.nx * 127), nz: Math.round(face.nz * 127), style: face.styleValues,
            cols: grid.n, colW: grid.step, rowStep: grid.rowStep, paneH: grid.h, foot0: fa, u0, u1, slope,
          });
          if (steps.length) {
            const len = Math.hypot(face.bx - face.ax, face.bz - face.az) || 1;
            const ux = (face.bx - face.ax) / len, uz = (face.bz - face.az) / len;
            const stone = stepStone(face.recipe.seed);
            const saved = { grid: chunk.grid, feet: chunk.feet, first: chunk.firstWindowRow };
            chunk.grid = [0, 0, 0, 0, 0, 0];
            chunk.feet = [0, 0, 0];
            chunk.firstWindowRow = 0;
            for (const { col, width, mask } of steps) {
              const t = (grid.u0 + (col + 0.5) * grid.step - face.facadeOffset) / face.length;
              const px = face.ax + (face.bx - face.ax) * t, pz = face.az + (face.bz - face.az) * t;
              // the door's foot: the ground line under the column's middle, as the shader's groundRow
              const foot = face.crest + grid.v0 + (fa + (col + 0.5 - u0) * slope) * grid.rowStep;
              const hx = ux * width * 0.5 * toMerc, hz = uz * width * 0.5 * toMerc;
              const bk = -0.03 * toMerc, fr = STEP_DEPTH * toMerc;
              const back: Pt[] = [[px - hx + face.nx * bk, pz - hz + face.nz * bk], [px + hx + face.nx * bk, pz + hz + face.nz * bk]];
              const front: Pt[] = [[px - hx + face.nx * fr, pz - hz + face.nz * fr], [px + hx + face.nx * fr, pz + hz + face.nz * fr]];
              const at = (p: Pt, y: number): Pt3 => [p[0], y, p[1]];
              const lo = -STEP_SINK, up = STEP_RISE;
              // no window grid, and the skins the door is there in (facadeMaterial hides it in the others)
              chunk.grid = [0, STEP_ROWS, mask, 0, 0, 0];
              chunk.slab([back[0], back[1], front[1], front[0]], up, true, stone, face.glass, foot);
              chunk.face([at(front[0], lo), at(front[1], lo), at(front[1], up), at(front[0], up)], [face.nx, 0, face.nz], stone, face.glass, foot);
              chunk.face([at(back[0], lo), at(front[0], lo), at(front[0], up), at(back[0], up)], [-ux, 0, -uz], stone, face.glass, foot);
              chunk.face([at(back[1], lo), at(front[1], lo), at(front[1], up), at(back[1], up)], [ux, 0, uz], stone, face.glass, foot);
            }
            chunk.grid = saved.grid;
            chunk.feet = saved.feet;
            chunk.firstWindowRow = saved.first;
          }
        }
      }
      chunk.firstWindowRow = 0;
      chunk.grid = [0, 0, 0, 0, 0, 0];
      chunk.feet = [0, 0, 0];
      // air conditioners on some walls of two floors or more: one or two boxes hung out on
      // the upper floors, never on the ground floor
      {
        const span = face.length * (t1 - t0);
        const seed = (face.recipe.seed ^ Math.round(face.ax * 997) ^ Math.round(face.az * 991)) >>> 0;
        const roll = (salt: number) => (((seed ^ salt) * 2654435761) >>> 0) / 4294967296;
        if (span > 5 && wallTop - face.base > 6 && roll(0xac) < 0.15) {
          const units = roll(0xad) < 0.4 ? 2 : 1;
          for (let u = 0; u < units; u++) {
            const along = t0 + (t1 - t0) * (0.2 + 0.6 * roll(0xb0 + u));
            const floors = Math.max(1, Math.floor((wallTop - face.base - 3.5) / 3.1));
            const y = face.base + 3.4 + 3.1 * Math.floor(roll(0xc0 + u) * floors) + 0.35;
            const x = face.ax + (face.bx - face.ax) * along + face.nx * 0.2 * toMerc;
            const z = face.az + (face.bz - face.az) * along + face.nz * 0.2 * toMerc;
            coolers.push(x, y, z, toMerc, face.crest, [0.86, 0.86, 0.83], Math.atan2(face.nx, face.nz));
          }
        }
      }
      if (capped) continue;
      const trim = face.trim;
      const g4: [number, number, number, number] = [face.crest, face.crest, face.crest, face.crest];
      if (trim.mode !== 'cornice') {
        // in the wall's own plane, so it meets the next wall's on the corner: the parapet, the
        // wall going on up under the eaves, or a band in roof colour round a flat roof
        const y1 = trim.mode === 'parapet' ? trim.top : face.top + trim.height;
        const rgb = trim.mode === 'lip' ? face.roof : face.wall;
        chunk.quad(ax, az, bx, bz, face.top, y1, face.nx, face.nz, rgb, 0, 0, 0, face.glass, false, g4);
        continue;
      }
      // Cornice: a cove sloping out of the wall up to a lip under the roof's edge, its top flush
      // with the flat roof. Its edge meets the next wall's on the corner's bisector where that
      // wall has one too; elsewhere it stops square, closed by an end.
      const depth = trim.depth * toMerc;
      const yTop = face.top + ROOF_LIP, yLow = yTop - trim.height;
      const prev = face.prev >= 0 ? faces[face.prev] : null, next = face.next >= 0 ? faces[face.next] : null;
      const turnA = t0 === 0 && face.ma && prev && prev.trim === trim && openB.has(prev.order) ? face.ma : null;
      const turnB = t1 === 1 && face.mb && next && next.trim === trim && openA.has(next.order) ? face.mb : null;
      let fa: Pt = turnA ? [ax + turnA[0] * depth, az + turnA[1] * depth] : [ax + face.nx * depth, az + face.nz * depth];
      let fb: Pt = turnB ? [bx + turnB[0] * depth, bz + turnB[1] * depth] : [bx + face.nx * depth, bz + face.nz * depth];
      // a wall shorter than its two mitres: the front would cross over itself
      if ((fb[0] - fa[0]) * (bx - ax) + (fb[1] - fa[1]) * (bz - az) < 0) {
        const mid: Pt = [(fa[0] + fb[0]) / 2, (fa[1] + fb[1]) / 2];
        fa = mid; fb = mid;
      }
      // the cove's normal, in metres: out along the wall's and down by the slope
      const rise = yTop - yLow, slant = Math.hypot(rise, trim.depth);
      const cove: Pt3 = [face.nx * rise / slant, -trim.depth / slant, face.nz * rise / slant];
      chunk.face([[ax, yLow, az], [bx, yLow, bz], [fb[0], yTop, fb[1]], [fa[0], yTop, fa[1]]], cove, trim.rgb, face.glass, face.crest);
      chunk.slab([[ax, az], [bx, bz], fb, fa], yTop, true, face.roof, face.glass, face.crest);
      const len = Math.hypot(bx - ax, bz - az) || 1;
      const ux = (bx - ax) / len, uz = (bz - az) / len;
      if (!turnA) chunk.face([[ax, yLow, az], [ax, yTop, az], [fa[0], yTop, fa[1]]], [-ux, 0, -uz], trim.rgb, face.glass, face.crest);
      if (!turnB) chunk.face([[bx, yLow, bz], [bx, yTop, bz], [fb[0], yTop, fb[1]]], [ux, 0, uz], trim.rgb, face.glass, face.crest);
    }
  }

  const chunkSpan = span / n;
  const chunks: ChunkData[] = [];
  builders.forEach((b, i) => {
    if (!b.index.length) return;
    const gx = i % n;
    const gz = Math.floor(i / n);
    const windows: WindowData = {
      count: b.windowOffsets.length / 4,
      offsets: new Float32Array(b.windowOffsets),
      axes: new Float32Array(b.windowAxes),
    };
    // Buildings crossing a cell boundary extend outside its nominal square.
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, g0 = Infinity;
    let x1 = -Infinity, y1 = -Infinity, z1 = -Infinity, g1 = -Infinity;
    for (let j = 0; j < b.count; j++) {
      const x = b.positions[j * 3], y = b.positions[j * 3 + 1], z = b.positions[j * 3 + 2], g = b.ground[j];
      x0 = Math.min(x0, x); x1 = Math.max(x1, x);
      y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      z0 = Math.min(z0, z); z1 = Math.max(z1, z);
      g0 = Math.min(g0, g); g1 = Math.max(g1, g);
    }
    const chunk: ChunkData = {
      bounds: [x0, y0, z0, x1, y1, z1, g0, g1],
      cx: (gx + 0.5) * chunkSpan,
      cz: (gz + 0.5) * chunkSpan,
      radius: chunkSpan / 2,
      maxHeight: b.maxHeight,
      buildings: b.buildings,
      // (a copy cut to size: the buffers go to the main thread as they are)
      positions: b.positions.slice(0, b.count * 3),
      normals: b.normals.slice(0, b.count * 3),
      colors: b.colors.slice(0, b.count * 3),
      facade: b.facade.slice(0, b.count * 3),
      ground: b.ground.slice(0, b.count),
      center: b.center.slice(0, b.count * 2),
      style: b.style.slice(0, b.count * 3),
      win: b.win.slice(0, b.count * 4),
      winSize: b.winSize.slice(0, b.count * 4),
      windowStart: b.windowStart.slice(0, b.count),
      // 65535 is reserved for primitive restart in WebGL2.
      index: b.count <= 65535 ? new Uint16Array(b.index) : new Uint32Array(b.index),
      windows,
    };
    stats.triangles += chunk.index.length / 3;
    stats.windows += windows.count;
    stats.bytes += chunk.positions.byteLength + chunk.normals.byteLength + chunk.colors.byteLength
      + chunk.facade.byteLength + chunk.ground.byteLength + chunk.center.byteLength + chunk.style.byteLength + chunk.win.byteLength + chunk.winSize.byteLength
      + chunk.windowStart.byteLength + chunk.index.byteLength + windows.offsets.byteLength + windows.axes.byteLength;
    chunks.push(chunk);
  });
  stats.decodeMs = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - started;
  fpRings.push(fpCoords.length / 2);
  fpBuildings.push(fpRings.length - 1);
  const footprints: FootprintData = {
    coords: new Float32Array(fpCoords),
    ringStart: new Uint32Array(fpRings),
    buildingStart: new Uint32Array(fpBuildings),
    bounds: new Float32Array(fpBounds),
    heights: new Float32Array(fpHeights),
    bases: new Float32Array(fpBases),
    roofs: new Float32Array(fpRoofs),
  };
  stats.bytes += footprints.coords.byteLength + footprints.ringStart.byteLength + footprints.buildingStart.byteLength
    + footprints.bounds.byteLength + footprints.heights.byteLength + footprints.bases.byteLength + footprints.roofs.byteLength;
  return { tile, corner, metersScale, chunks, footprints, accents: { chimney: chimneys.done(), vent: vents.done(), antenna: antennas.done(), dish: dishes.done(), ac: coolers.done() }, stats };
}

/** Typed arrays to hand to postMessage as transferables. */
export function transferables(data: TileData): ArrayBuffer[] {
  const f = data.footprints;
  const out: ArrayBuffer[] = [f.coords.buffer, f.ringStart.buffer, f.buildingStart.buffer, f.bounds.buffer, f.heights.buffer, f.bases.buffer, f.roofs.buffer] as ArrayBuffer[];
  for (const set of [data.accents.chimney, data.accents.vent, data.accents.antenna, data.accents.dish, data.accents.ac]) out.push(set.matrices.buffer as ArrayBuffer, set.ground.buffer as ArrayBuffer, set.colors!.buffer as ArrayBuffer);
  for (const c of data.chunks) {
    out.push(c.positions.buffer as ArrayBuffer, c.normals.buffer as ArrayBuffer, c.colors.buffer as ArrayBuffer,
      c.facade.buffer as ArrayBuffer, c.ground.buffer as ArrayBuffer, c.center.buffer as ArrayBuffer, c.index.buffer as ArrayBuffer,
      c.win.buffer as ArrayBuffer, c.winSize.buffer as ArrayBuffer, c.style.buffer as ArrayBuffer, c.windowStart.buffer as ArrayBuffer,
      c.windows.offsets.buffer as ArrayBuffer, c.windows.axes.buffer as ArrayBuffer);
  }
  return out;
}
