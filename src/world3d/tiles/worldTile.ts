// Everything one z14 tile contributes to the world, built off the main thread:
// terrain mesh, a ground raster (landuse / landcover / park / water), road
// ribbons draped on the same DEM, far-building chunks and GeoJSON features for
// gameplay. Raw PBF bytes are kept too, so any other layer (poi, housenumber,
// place, mountain_peak, names…) can be decoded later for visualisation.

import { PbfReader } from 'pbf';
import { VectorTile, classifyRings } from '@mapbox/vector-tile';
import { buildTile, transferables as buildingTransferables, type TileData } from './buildTile.ts';
import type { BuildingAssembly } from './buildingAssembly.ts';
import { buildGround, clipHalf, groundTransferables, waterLevelIn, type GroundData, type GroundHeights } from './groundVector.ts';
import { roadTerrain } from './roadTerrain.ts';

type Pt = [number, number];
import { latFromMercator, tileCorner, tileSpan, type TileId } from '../mercator.ts';
import { buildVegetation, vegetationTransferables, type VegetationData } from './vegetationTile.ts';
import { planStreets } from './streetscape.ts';
import { roadStyle, ROAD_CASING_LIFT, isPedestrian, roadDeckHalf, railKind, RAIL_MAST_OFFSET, RAIL_CONTACT_HEIGHT, RAIL_CATENARY_HEIGHT, SLEEPER_PITCH, TRACK_HALF, type RailMast } from './roadStyle.ts';
import { planRoadNetwork, type RoadDeck as Deck, type RoadWay as Way, type PlannedRoad as Planned, type RoadSurfaces as Surfaces, type RoadXY as XY } from './roadNetwork.ts';
import { buildRoadSurface, deckSections, deckSideOpening, surfaceHeight, type RoadSurfaceData } from './roadSurface.ts';
import { emptyFurniture, streetFurniture } from './furniture.ts';
import { openBuildingPassages } from './buildingPassages.ts';
import type { MapFeature } from '../../game/WaterCollisionController.ts';
import { packLayer, packedTransferables, type PackedLayer } from './packedLayer.ts';
import { buildBridgeSlabs, readBridgeOutlines, type BridgeOutline, type PlanDeck, type SlabCover } from './bridgeSlabs.ts';

/** Layers decoded to GeoJSON up front: gameplay reads them every few seconds. */
export const GAMEPLAY_LAYERS = ['building', 'transportation', 'water', 'waterway', 'landuse', 'landcover', 'park'] as const;

export type GeoFeature = {
  id?: number;
  type: 'Feature';
  geometry: { type: string; coordinates: unknown };
  properties: Record<string, unknown>;
};

export type MeshData = {
  positions: Float32Array;
  ground: Float32Array;
  colors?: Uint8Array;
  uvs?: Float32Array;
  index: Uint32Array;
};

export type WorldTileData = {
  /** Total transferred buffers, including collision, feature and vegetation data. */
  bufferBytes?: number;
  tile: TileId;
  corner: [number, number];
  metersScale: number;
  dem: Float32Array | null;
  /** terrain, land-use overlays and water, all vector */
  ground: GroundData;
  /** bridge decks: x0, z0, x1, z1, half width, deck height at 0 and at 1 (tile-local mercator meters, m) */
  bridges: Float32Array;
  /** Bridge obstacles: four footprint corners, then bottom / top height at each end. */
  bridgeSolids: Float32Array;
  /** Exact upward-facing road triangles, shared by rendering and drive queries. */
  roadSurface: RoadSurfaceData;
  roads: MeshData;
  /**
   * Detail on the roads, drawn only near the camera (WorldTiles.roadDetail): the edges (the
   * casings round the carriageways, under it) and the paint (lanes, crossings, over it).
   * From a few hundred metres both are under a pixel, and they were ~40% of the road triangles.
   */
  roadEdges: MeshData;
  roadMarks: MeshData;
  /** built for the map only (see WorldBuildOptions.lite): replaced by a full tile near the car */
  lite?: boolean;
  /** the railway beds on the ground: one textured strip a track (shoulder, ballast, sleepers, rails) */
  rails: MeshData;
  /** streams, canals, ditches: ribbons drawn with the water material */
  streams: MeshData;
  buildings: TileData;
  vegetation: VegetationData;
  /**
   * The layers gameplay reads on the main thread, packed (packedLayer.ts): roads, water,
   * waterways, land use and cover, parks, the game's POIs, airfield labels. The buildings'
   * GeoJSON stays in the worker (the main thread reads them from the built tile instead):
   * it was most of what every tile copied across.
   */
  features: Record<string, PackedLayer>;
  /** every layer name present in the tile, for later visualisation */
  layers: string[];
  raw: ArrayBuffer;
};

export type WorldBuildOptions = {
  buildingAssemblies?: Map<string, BuildingAssembly>;
  dem: Float32Array | null;
  chunks: number;
  inset: number;
  /** terrain grid cells per tile edge */
  grid: number;
  /** country: biases building styles like the old detailed layer */
  region: string;
  /**
   * The vector tiles around this one (dx, dy ∈ -1..1): their roads and railways go into
   * the bridge plan, so a bridge crossing the tile edge gets the same heights on both
   * sides. Without them each tile plans alone (and patches its edges).
   */
  neighbours?: { dx: number; dy: number; buffer: ArrayBuffer; dem?: Float32Array | null }[];
  /**
   * A tile for the map only: ground, water, roads, buildings and plants, but no street
   * furniture and no bridge solve (from above a bridge reads as a road over the river) and
   * no neighbours' roads — several times quicker. The full tile replaces it once it comes
   * within reach of the car.
   */
  lite?: boolean;
};

/**
 * Height of the terrain grid at tile fraction (u, v) ∈ [0,1]², exactly as the
 * terrain mesh draws it (two planar triangles per cell, diagonal u + v = 1).
 * Roads, plants and the car use this, so they sit on the visible ground.
 */
export function gridGround(heights: Float32Array, grid: number, u: number, v: number) {
  const n = grid + 1;
  const x = Math.min(grid, Math.max(0, u * grid)), y = Math.min(grid, Math.max(0, v * grid));
  const i = Math.min(grid - 1, Math.floor(x)), j = Math.min(grid - 1, Math.floor(y));
  const fu = x - i, fv = y - j;
  const ha = heights[j * n + i], hb = heights[j * n + i + 1], hc = heights[(j + 1) * n + i], hd = heights[(j + 1) * n + i + 1];
  return fu + fv <= 1 ? ha + (hb - ha) * fu + (hc - ha) * fv : hd + (hc - hd) * (1 - fu) + (hb - hd) * (1 - fv);
}

/** Nearest water surface level at tile fraction (u, v), or null on dry land. */
export function gridWaterLevel(levels: Float32Array, grid: number, u: number, v: number): number | null {
  const n = grid + 1;
  const i = Math.min(grid, Math.max(0, Math.round(u * grid)));
  const j = Math.min(grid, Math.max(0, Math.round(v * grid)));
  let best = -Infinity;
  for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
    const ii = i + di, jj = j + dj;
    if (ii < 0 || jj < 0 || ii >= n || jj >= n) continue;
    const level = levels[jj * n + ii];
    if (Number.isFinite(level)) best = Math.max(best, level);
  }
  return best > -Infinity ? best : null;
}

/** The smoothed dry-bank grid must never become an invisible floor over water. */
export function driveTerrainHeight(visual: number, water: number | null) {
  return water != null && visual < water - 0.1 ? water - 0.12 : visual;
}

/** floats per bridge deck piece */
const BRIDGE_STRIDE = 7;

/** the widest `widen` any caller asks for: the grid index pads each piece by this much */
const MAX_WIDEN = 1.6;

/** Bridge pieces in square cells, so a height query looks at its own cell only (it ran per vertex over all). */
type BridgeGrid = { x0: number; z0: number; cell: number; nx: number; nz: number; cells: Map<number, number[]>; length: number };
const bridgeGrids = new WeakMap<Float32Array, BridgeGrid>();

function bridgeGrid(bridges: Float32Array): BridgeGrid {
  const known = bridgeGrids.get(bridges);
  if (known && known.length === bridges.length) return known;
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity, widest = 0;
  for (let i = 0; i < bridges.length; i += BRIDGE_STRIDE) {
    const pad = bridges[i + 4] * MAX_WIDEN;
    widest = Math.max(widest, pad);
    x0 = Math.min(x0, bridges[i] - pad, bridges[i + 2] - pad); x1 = Math.max(x1, bridges[i] + pad, bridges[i + 2] + pad);
    z0 = Math.min(z0, bridges[i + 1] - pad, bridges[i + 3] - pad); z1 = Math.max(z1, bridges[i + 1] + pad, bridges[i + 3] + pad);
  }
  const cell = Math.max(widest * 2, (x1 - x0) / 96, (z1 - z0) / 96, 1e-9);
  const nx = Math.max(1, Math.ceil((x1 - x0) / cell)), nz = Math.max(1, Math.ceil((z1 - z0) / cell));
  const cells = new Map<number, number[]>();
  for (let i = 0; i < bridges.length; i += BRIDGE_STRIDE) {
    const pad = bridges[i + 4] * MAX_WIDEN;
    const cx0 = Math.floor((Math.min(bridges[i], bridges[i + 2]) - pad - x0) / cell), cx1 = Math.floor((Math.max(bridges[i], bridges[i + 2]) + pad - x0) / cell);
    const cz0 = Math.floor((Math.min(bridges[i + 1], bridges[i + 3]) - pad - z0) / cell), cz1 = Math.floor((Math.max(bridges[i + 1], bridges[i + 3]) + pad - z0) / cell);
    for (let cx = Math.max(0, cx0); cx <= Math.min(nx - 1, cx1); cx++) {
      for (let cz = Math.max(0, cz0); cz <= Math.min(nz - 1, cz1); cz++) {
        const key = cz * nx + cx;
        const list = cells.get(key);
        if (list) list.push(i); else cells.set(key, [i]);
      }
    }
  }
  const grid = { x0, z0, cell, nx, nz, cells, length: bridges.length };
  bridgeGrids.set(bridges, grid);
  return grid;
}

/** Deck height if (x, z) lies on a bridge, else null. `widen` expands the ribbon (buildings need more than the car). */
export function bridgeDeck(bridges: Float32Array, x: number, z: number, widen = 1.2): number | null {
  if (!bridges.length) return null;
  const grid = bridgeGrid(bridges);
  const cx = Math.floor((x - grid.x0) / grid.cell), cz = Math.floor((z - grid.z0) / grid.cell);
  if (cx < 0 || cz < 0 || cx >= grid.nx || cz >= grid.nz) return null;
  const list = grid.cells.get(cz * grid.nx + cx);
  if (!list) return null;
  let deck: number | null = null;
  for (const i of list) {
    const ax = bridges[i], az = bridges[i + 1], bx = bridges[i + 2], bz = bridges[i + 3], half = bridges[i + 4];
    const dx = bx - ax, dz = bz - az;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
    // a bit wider than the ribbon — curve chords left outer-wheel gaps that dropped cars through
    if (Math.hypot(x - ax - t * dx, z - az - t * dz) <= half * widen) deck = Math.max(deck ?? -Infinity, bridges[i + 5] + (bridges[i + 6] - bridges[i + 5]) * t);
  }
  return deck;
}

/**
 * Pick ground vs overpass deck. A car under a bridge must stay on the lower road;
 * only snap up when already near the deck (driving on the bridge).
 */
export function pickDriveHeight(ground: number, deck: number | null, atAltitude?: number): number {
  if (deck == null) return ground;
  const gap = deck - ground;
  if (gap < 1.2) return Math.max(ground, deck);
  // dual surface: without a hint, prefer the ground so underpasses never launch
  if (atAltitude == null) return ground;
  // already on the deck (or within a short drop): stick — seams used to report the bed for one frame
  if (atAltitude >= deck - 2.2) return deck;
  // closer to the deck (with a small bias) → stay up; otherwise drive under
  return atAltitude >= ground + gap * 0.4 ? deck : ground;
}

// ---- roads -----------------------------------------------------------------

function hex(color: string): [number, number, number] {
  const v = Number.parseInt(color.slice(1), 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

class RoadBuilder {
  positions: number[] = [];
  ground: number[] = [];
  colors: number[] = [];
  index: number[] = [];
  surface: number[] = [];
  bridgeSolids: number[] = [];
  /** cut the triangles at the tile's edge too (a road running on into the next tile) */
  edgeClip = false;
  captureSurface = false;

  private surfaceTriangle(a: number, b: number, c: number) {
    if (!this.captureSurface) return;
    const positions = this.positions, ground = this.ground;
    this.surface.push(positions[a * 3], ground[a] + positions[a * 3 + 1], positions[a * 3 + 2],
      positions[b * 3], ground[b] + positions[b * 3 + 1], positions[b * 3 + 2],
      positions[c * 3], ground[c] + positions[c * 3 + 1], positions[c * 3 + 2]);
  }

  groundAt: (x: number, z: number) => number;
  /** terrain cell size: every triangle is cut along the cells and their diagonals */
  cell: number;
  grid: number;
  /** a textured builder (the track bed): texture coordinates for every vertex, from this */
  uvAt: ((x: number, z: number) => [number, number]) | null = null;
  uvs: number[] | null;
  constructor(groundAt: (x: number, z: number) => number, cell: number, grid: number, textured = false) {
    this.groundAt = groundAt; this.cell = cell; this.grid = grid;
    this.uvs = textured ? [] : null;
  }

  private vertex(x: number, y: number, z: number, rgb: [number, number, number]) {
    this.positions.push(x, y, z);
    this.ground.push(this.groundAt(x, z));
    this.colors.push(rgb[0], rgb[1], rgb[2]);
    if (this.uvs) this.uvs.push(...(this.uvAt ? this.uvAt(x, z) : [0, 0]));
    return this.positions.length / 3 - 1;
  }

  /**
   * One triangle draped on the terrain: cut where the terrain bends (cell edges
   * and diagonals), so each piece lies in one terrain plane and the ground can
   * never poke through the pavement.
   */
  tri(a: Pt, b: Pt, c: Pt, y: number, rgb: [number, number, number]) {
    const cs = this.cell, g = this.grid;
    const minX = Math.min(a[0], b[0], c[0]), maxX = Math.max(a[0], b[0], c[0]);
    const minZ = Math.min(a[1], b[1], c[1]), maxZ = Math.max(a[1], b[1], c[1]);
    const i0 = Math.max(0, Math.floor(minX / cs)), i1 = Math.min(g - 1, Math.floor(maxX / cs));
    const j0 = Math.max(0, Math.floor(minZ / cs)), j1 = Math.min(g - 1, Math.floor(maxZ / cs));
    const whole: Pt[] = [a, b, c];
    for (let cj = j0; cj <= j1; cj++) for (let ci = i0; ci <= i1; ci++) {
      const x0 = ci * cs, z0 = cj * cs;
      let piece = whole;
      // cells at the tile edge keep what sticks out (round caps reach a little past it),
      // unless the piece runs on into the next tile (`edgeClip`): cut along the seam there
      // (a side the whole triangle is within cuts nothing off: most triangles lie in one cell)
      const edge = this.edgeClip;
      if ((ci > 0 || edge) && !(minX >= x0)) piece = clipHalf(piece, 1, 0, -x0);
      if ((ci < g - 1 || edge) && !(maxX <= x0 + cs)) piece = clipHalf(piece, -1, 0, x0 + cs);
      if ((cj > 0 || edge) && !(minZ >= z0)) piece = clipHalf(piece, 0, 1, -z0);
      if ((cj < g - 1 || edge) && !(maxZ <= z0 + cs)) piece = clipHalf(piece, 0, -1, z0 + cs);
      if (piece.length < 3) continue;
      for (let side = 0; side < 2; side++) {
        const half = side === 0 ? clipHalf(piece, -1 / cs, -1 / cs, 1 + x0 / cs + z0 / cs) : clipHalf(piece, 1 / cs, 1 / cs, -1 - x0 / cs - z0 / cs);
        if (half.length < 3) continue;
        const first = this.vertex(half[0][0], y, half[0][1], rgb);
        for (let k = 1; k < half.length; k++) this.vertex(half[k][0], y, half[k][1], rgb);
        for (let k = 1; k + 1 < half.length; k++) {
          this.index.push(first, first + k, first + k + 1);
          this.surfaceTriangle(first, first + k, first + k + 1);
        }
      }
    }
  }

  /**
   * The wedge on the outside of a gentle bend at q (between the segment coming in along u
   * and the one going out along v): without it the two ribbons leave a notch there.
   */
  bevel(qx: number, qz: number, ux: number, uz: number, vx: number, vz: number, half: number, y: number, rgb: [number, number, number]) {
    const lu = Math.hypot(ux, uz), lv = Math.hypot(vx, vz);
    if (lu < 1e-9 || lv < 1e-9) return;
    const turn = ux * vz - uz * vx;
    if (Math.abs(turn) < 1e-12) return;
    // the outer side: right of a left turn, left of a right turn
    const s = turn > 0 ? -1 : 1;
    const c1: Pt = [qx - uz / lu * half * s, qz + ux / lu * half * s];
    const c2: Pt = [qx - vz / lv * half * s, qz + vx / lv * half * s];
    const q: Pt = [qx, qz];
    // same winding as the ribbons (negative cross = seen from above)
    const cross = (c1[0] - q[0]) * (c2[1] - q[1]) - (c1[1] - q[1]) * (c2[0] - q[0]);
    if (cross < 0) this.tri(q, c1, c2, y, rgb);
    else this.tri(q, c2, c1, y, rgb);
  }

  /** Straight ribbon a→b, `half` wide on each side, draped on the terrain. */
  segment(ax: number, az: number, bx: number, bz: number, half: number, y: number, rgb: [number, number, number]) {
    const dx = bx - ax, dz = bz - az;
    const len = Math.hypot(dx, dz);
    if (len < 1e-6) return;
    const nx = -dz / len * half, nz = dx / len * half;
    const al: Pt = [ax + nx, az + nz], ar: Pt = [ax - nx, az - nz], bl: Pt = [bx + nx, bz + nz], br: Pt = [bx - nx, bz - nz];
    // CCW seen from above
    this.tri(al, bl, ar, y, rgb);
    this.tri(ar, bl, br, y, rgb);
  }

  /**
   * A quad with explicit heights (bridge structure): corners are x, z, ground
   * (m, scaled by the relief) and y (m, offset on top). Walls are drawn from both
   * sides; a level face only towards `facing`.
   */
  quad(corners: [number, number, number, number][], rgb: [number, number, number], facing?: 'up' | 'down') {
    const first = this.positions.length / 3;
    for (const [x, z, g, y] of corners) {
      this.positions.push(x, y, z);
      this.ground.push(g);
      this.colors.push(rgb[0], rgb[1], rgb[2]);
    }
    for (const triangle of [[0, 1, 2], [0, 2, 3]]) {
      const [a, b, c] = triangle.map(i => corners[i]);
      const cross = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      const [i, j, k] = triangle.map(i => first + i);
      if (!facing || (facing === 'up') === (cross < 0)) this.index.push(i, j, k);
      if (!facing || (facing === 'up') !== (cross < 0)) this.index.push(i, k, j);
    }
    if (facing === 'up') {
      this.surfaceTriangle(first, first + 1, first + 2);
      this.surfaceTriangle(first, first + 2, first + 3);
    }
  }

  /** One triangle with explicit heights (corners as in `quad`): a bridge slab's cells. */
  triangle(corners: [number, number, number, number][], rgb: [number, number, number], facing?: 'up' | 'down') {
    const first = this.positions.length / 3;
    for (const [x, z, g, y] of corners) {
      this.positions.push(x, y, z);
      this.ground.push(g);
      this.colors.push(rgb[0], rgb[1], rgb[2]);
    }
    const [a, b, c] = corners;
    const cross = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    if (!facing || (facing === 'up') === (cross < 0)) this.index.push(first, first + 1, first + 2);
    if (!facing || (facing === 'up') !== (cross < 0)) this.index.push(first, first + 2, first + 1);
    if (facing === 'up') this.surfaceTriangle(first, first + 1, first + 2);
  }

  /**
   * The round join at a bend at q (in along u, out along v): only the sector on the outside
   * of the bend, between the two ribbons' corners. With the ribbons' own ends that is the whole
   * disc; the full disc drawn here before lay three quarters under the ribbons, and the discs
   * were two fifths of all the road triangles. (Ribbons, these sectors and the caps together
   * cover exactly what the discs did: the part of a disc behind a short piece's far end lies
   * in the next join's sector or ribbon.)
   */
  join(qx: number, qz: number, ux: number, uz: number, vx: number, vz: number, half: number, y: number, rgb: [number, number, number], steps = 8) {
    const lu = Math.hypot(ux, uz), lv = Math.hypot(vx, vz);
    if (lu < 1e-9 || lv < 1e-9) { this.disc(qx, qz, half, y, rgb, steps); return; }
    const turn = (ux * vz - uz * vx) / (lu * lv), cos = Math.max(-1, Math.min(1, (ux * vx + uz * vz) / (lu * lv)));
    const way = turn >= 0 ? 1 : -1, theta = Math.acos(cos);
    // from the outer corner of the piece coming in, round to that of the piece going out
    const from = Math.atan2(ux / lu * -way, -uz / lu * -way);
    const count = Math.max(1, Math.ceil(theta / (Math.PI * 2 / steps) - 1e-6));
    const q: Pt = [qx, qz];
    for (let i = 0; i < count; i++) {
      const a = from + way * theta * i / count, b = from + way * theta * (i + 1) / count;
      const p: Pt = [qx + Math.cos(a) * half, qz + Math.sin(a) * half], r: Pt = [qx + Math.cos(b) * half, qz + Math.sin(b) * half];
      // same winding as the ribbons (negative cross = seen from above)
      if ((p[0] - qx) * (r[1] - qz) - (p[1] - qz) * (r[0] - qx) < 0) this.tri(q, p, r, y, rgb); else this.tri(q, r, p, y, rgb);
    }
  }

  /** The round end of a ribbon at (x, z), running out along (dx, dz), the last piece's own vector: the half past its end. */
  cap(x: number, z: number, dx: number, dz: number, radius: number, y: number, rgb: [number, number, number], steps = 8) {
    if (Math.hypot(dx, dz) < 1e-9) { this.disc(x, z, radius, y, rgb, steps); return; }
    const centre: Pt = [x, z], from = Math.atan2(dz, dx) - Math.PI / 2, count = Math.max(2, Math.ceil(steps / 2));
    for (let i = 0; i < count; i++) {
      const a = from + i / count * Math.PI, b = from + (i + 1) / count * Math.PI;
      this.tri(centre, [x + Math.cos(b) * radius, z + Math.sin(b) * radius], [x + Math.cos(a) * radius, z + Math.sin(a) * radius], y, rgb);
    }
  }

  /** A whole disc (pitch spots, a join with nothing to go by). */
  disc(x: number, z: number, radius: number, y: number, rgb: [number, number, number], steps = 8) {
    const centre: Pt = [x, z];
    for (let i = 0; i < steps; i++) {
      const a = i / steps * Math.PI * 2, b = (i + 1) / steps * Math.PI * 2;
      this.tri(centre, [x + Math.cos(b) * radius, z + Math.sin(b) * radius], [x + Math.cos(a) * radius, z + Math.sin(a) * radius], y, rgb);
    }
  }
}

/** Liang–Barsky: clip segment to the axis-aligned box [lo, hi]². */
function clipSegmentBox(ax: number, ay: number, bx: number, by: number, lo: number, hi: number): [number, number, number, number] | null {
  let t0 = 0, t1 = 1;
  const dx = bx - ax, dy = by - ay;
  const p = [-dx, dx, -dy, dy];
  const q = [ax - lo, hi - ax, ay - lo, hi - ay];
  for (let i = 0; i < 4; i++) {
    if (p[i] === 0) { if (q[i] < 0) return null; continue; }
    const r = q[i] / p[i];
    if (p[i] < 0) { if (r > t1) return null; if (r > t0) t0 = r; }
    else { if (r < t0) return null; if (r < t1) t1 = r; }
  }
  return [ax + dx * t0, ay + dy * t0, ax + dx * t1, ay + dy * t1];
}

/** Liang–Barsky: clip segment to the tile square [0, extent]². */
/** A polyline cut to the box [x0, x1] × [y0, y1], as the runs inside it (clip points rounded so both tiles agree). */
function clipLineBox(line: XY[], x0: number, y0: number, x1: number, y1: number): XY[][] {
  const out: XY[][] = [];
  let run: XY[] | null = null;
  const snap = (v: number) => Math.round(v * 8) / 8;
  for (let i = 0; i + 1 < line.length; i++) {
    const a = line[i], b = line[i + 1];
    let t0 = 0, t1 = 1;
    const dx = b.x - a.x, dy = b.y - a.y;
    const p = [-dx, dx, -dy, dy], q = [a.x - x0, x1 - a.x, a.y - y0, y1 - a.y];
    let inside = true;
    for (let k = 0; k < 4; k++) {
      if (p[k] === 0) { if (q[k] < 0) { inside = false; break; } continue; }
      const t = q[k] / p[k];
      if (p[k] < 0) { if (t > t1) { inside = false; break; } if (t > t0) t0 = t; }
      else { if (t < t0) { inside = false; break; } if (t < t1) t1 = t; }
    }
    if (!inside) { run = null; continue; }
    const s0 = t0 > 0 ? { x: snap(a.x + dx * t0), y: snap(a.y + dy * t0) } : a;
    const s1 = t1 < 1 ? { x: snap(a.x + dx * t1), y: snap(a.y + dy * t1) } : b;
    if (!run || t0 > 0) { run = [s0]; out.push(run); }
    run.push(s1);
    if (t1 < 1) run = null;
  }
  return out.filter((r) => r.length >= 2);
}

/**
 * This tile's ways cut to its own square, with the neighbours' ways (cut to their own
 * squares and to a band `margin` wide round ours) in our frame: no way drawn twice, and
 * the pieces of one road meet exactly at the tile edges. Neighbour ids from 1e7 up.
 */
function waysInContext(ways: Map<number, Way>, extra: Map<number, Way>, extent: number): Map<number, Way> {
  const out = new Map<number, Way>();
  for (const [i, way] of ways) {
    const lines = way.lines.flatMap((line) => clipLineBox(line, 0, 0, extent, extent));
    if (lines.length) out.set(i, { ...way, lines });
  }
  for (const [i, way] of extra) out.set(i, way);
  return out;
}

function clipSegment(ax: number, ay: number, bx: number, by: number, extent: number): [number, number, number, number] | null {
  return clipSegmentBox(ax, ay, bx, by, 0, extent);
}

/**
 * The builder's mesh with every point stored once. Ribbons are cut into pieces along the
 * terrain cells and each piece got corners of its own, so the same point (same place,
 * height, ground and colour) stood in the buffer two or three times: about 2.4 corners a
 * triangle, each shaded by the GPU again. Points are matched at 0.1 mm (tile units are
 * about metres), the ground at a millimetre; a triangle that closes up on the way goes.
 */
function meshOf(builder: RoadBuilder): MeshData {
  const { positions, ground, colors, uvs, index } = builder;
  const count = ground.length;
  let size = 1;
  while (size < count * 2) size <<= 1;
  const table = new Int32Array(size).fill(-1);
  const STRIDE = 7;
  const keys = new Int32Array(count * STRIDE);
  const remap = new Uint32Array(count);
  const outP = new Float32Array(count * 3), outG = new Float32Array(count), outC = new Uint8Array(count * 3);
  const outUv = uvs ? new Float32Array(count * 2) : null;
  let n = 0;
  for (let v = 0; v < count; v++) {
    const qx = Math.round(positions[v * 3] * 1e4), qy = Math.round(positions[v * 3 + 1] * 1e4), qz = Math.round(positions[v * 3 + 2] * 1e4);
    const qg = Math.round(ground[v] * 1e3);
    const rgb = (colors[v * 3] << 16) | (colors[v * 3 + 1] << 8) | colors[v * 3 + 2];
    const qu = uvs ? Math.round(uvs[v * 2] * 1e4) : 0, qv = uvs ? Math.round(uvs[v * 2 + 1] * 1e4) : 0;
    let h = Math.imul(qx, 0x9e3779b1) ^ Math.imul(qz, 0x85ebca77) ^ Math.imul(qy, 0xc2b2ae3d) ^ Math.imul(qg, 0x27d4eb2f) ^ Math.imul(rgb, 0x165667b1) ^ Math.imul(qu, 0x2545f491) ^ qv;
    h = (h ^ (h >>> 15)) & (size - 1);
    let at = -1;
    for (; table[h] !== -1; h = (h + 1) & (size - 1)) {
      const o = table[h] * STRIDE;
      if (keys[o] === qx && keys[o + 1] === qy && keys[o + 2] === qz && keys[o + 3] === qg && keys[o + 4] === rgb && keys[o + 5] === qu && keys[o + 6] === qv) { at = table[h]; break; }
    }
    if (at < 0) {
      at = n++;
      table[h] = at;
      const o = at * STRIDE;
      keys[o] = qx; keys[o + 1] = qy; keys[o + 2] = qz; keys[o + 3] = qg; keys[o + 4] = rgb; keys[o + 5] = qu; keys[o + 6] = qv;
      outP[at * 3] = positions[v * 3]; outP[at * 3 + 1] = positions[v * 3 + 1]; outP[at * 3 + 2] = positions[v * 3 + 2];
      outG[at] = ground[v];
      outC[at * 3] = colors[v * 3]; outC[at * 3 + 1] = colors[v * 3 + 1]; outC[at * 3 + 2] = colors[v * 3 + 2];
      if (outUv) { outUv[at * 2] = uvs![v * 2]; outUv[at * 2 + 1] = uvs![v * 2 + 1]; }
    }
    remap[v] = at;
  }
  const outI = new Uint32Array(index.length);
  let m = 0;
  for (let t = 0; t < index.length; t += 3) {
    const a = remap[index[t]], b = remap[index[t + 1]], c = remap[index[t + 2]];
    if (a === b || b === c || a === c) continue;
    outI[m++] = a; outI[m++] = b; outI[m++] = c;
  }
  return {
    positions: outP.slice(0, n * 3),
    ground: outG.slice(0, n),
    colors: outC.slice(0, n * 3),
    index: outI.slice(0, m),
    ...(outUv ? { uvs: outUv.slice(0, n * 2) } : {}),
  };
}

/** Streams, canals, ditches: water ribbons (rivers come as water polygons). */
/** Inside a water polygon (river, lake, sea; not a pool), in tile-span units. */
function waterTest(vt: VectorTile, span: number): (x: number, z: number) => boolean {
  const layer = vt.layers.water;
  const polys: { rings: [number, number][][]; box: [number, number, number, number] }[] = [];
  if (layer) {
    const k = span / layer.extent;
    for (let f = 0; f < layer.length; f++) {
      const feature = layer.feature(f);
      if (feature.type !== 3 || feature.properties.class === 'swimming_pool') continue;
      for (const polygon of classifyRings(feature.loadGeometry())) {
        const rings = polygon.map((ring) => ring.map((p) => [p.x * k, p.y * k] as [number, number])).filter((r) => r.length >= 3);
        if (!rings.length) continue;
        const box: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
        for (const [x, z] of rings[0]) { box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], z); box[2] = Math.max(box[2], x); box[3] = Math.max(box[3], z); }
        polys.push({ rings, box });
      }
    }
  }
  return (x, z) => polys.some(({ rings, box }) => {
    if (x < box[0] || x > box[2] || z < box[1] || z > box[3]) return false;
    let hit = false;
    for (const ring of rings) for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const a = ring[i], b = ring[j];
      if ((a[1] > z) !== (b[1] > z) && x < (b[0] - a[0]) * (z - a[1]) / (b[1] - a[1]) + a[0]) hit = !hit;
    }
    return hit;
  });
}

function streamMesh(vt: VectorTile, span: number, metersScale: number, groundAt: (x: number, z: number) => number, grid: number): MeshData {
  const builder = new RoadBuilder(groundAt, span / grid, grid);
  const ways = vt.layers.waterway;
  if (ways) {
    const wet = waterTest(vt, span);
    const k = span / ways.extent;
    const toMerc = 1 / metersScale;
    const natural: [number, number, number] = [0, 0, 0]; // water kind 0: natural (not a pool)
    for (let i = 0; i < ways.length; i++) {
      const f = ways.feature(i);
      if (f.type !== 2 || f.properties.brunnel === 'tunnel') continue;
      const cls = String(f.properties.class ?? '');
      if (cls === 'river') continue;
      const half = (cls === 'canal' ? 4 : 1.3) * toMerc;
      for (const line of f.loadGeometry()) for (let j = 0; j + 1 < line.length; j++) {
        const c = clipSegment(line[j].x, line[j].y, line[j + 1].x, line[j + 1].y, ways.extent);
        if (!c) continue;
        const ax = c[0] * k, az = c[1] * k, bx = c[2] * k, bz = c[3] * k;
        // a stream ends at the bank of the river or lake it runs into: its line goes on
        // through the water, and drawn there it was a blue strip across the river
        const pieces = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / (3 * toMerc)));
        let from = -1;
        for (let n = 0; n <= pieces; n++) {
          const dry = n < pieces && !wet(ax + (bx - ax) * (n + 0.5) / pieces, az + (bz - az) * (n + 0.5) / pieces);
          if (dry && from < 0) from = n;
          if (!dry && from >= 0) {
            builder.segment(ax + (bx - ax) * from / pieces, az + (bz - az) * from / pieces, ax + (bx - ax) * n / pieces, az + (bz - az) * n / pieces, half, 0.04, natural);
            from = -1;
          }
        }
        // round joins so the bends have no notches
        if (j > 0 && c[0] === line[j].x && c[1] === line[j].y && !wet(ax, az)) builder.disc(ax, az, half, 0.04, natural, 8);
      }
    }
  }
  return meshOf(builder);
}

// ---- bridges ----------------------------------------------------------------

const SLAB = 0.9, PARAPET = 0.75, PIER_GAP = 28;
/**
 * A bridge obstacle for collisions: its four corners (x, z each), then bottom and top at its first
 * end, bottom and top at its second, then 1 for the deck's own slab (what cars ride on) and 0 for
 * the rest (parapets, retaining walls, piers).
 */
export const BRIDGE_SOLID_STRIDE = 13;
const CONCRETE = hex('#8c8880');
const PARAPET_TOP = hex('#aaa59c');
const UNDERSIDE = hex('#4c4a46');

function transportWays(layer: VectorTile['layers'][string]): Map<number, Way> {
  const ways = new Map<number, Way>();
  for (let i = 0; i < layer.length; i++) {
    const feature = layer.feature(i), p = feature.properties;
    if (feature.type !== 2 || p.brunnel === 'tunnel') continue;
    const cls = String(p.class ?? ''), sub = String(p.subclass ?? '');
    const style = roadStyle(cls, sub, Number(p.ramp) === 1), rail = railKind(p);
    if (!style && !rail) continue;
    const bridge = p.brunnel === 'bridge';
    ways.set(i, {
      lines: feature.loadGeometry().map(line => line.map(({ x, y }) => ({ x, y }))),
      bridge, level: Number(p.layer ?? (bridge ? 1 : 0)) || 0,
      foot: isPedestrian(cls, sub), rail: !!rail,
      half: style ? roadDeckHalf(style) : rail?.tram ? 2.1 : RAIL_DECK_HALF,
      source: feature.id == null ? undefined : cls + ':' + feature.id,
    });
  }
  return ways;
}

/** Plan topology and heights together; no height edits after the solve. */
export function planBridges(ownWays: Map<number, Way>, extent: number, span: number, at: Surfaces, extra?: Map<number, Way>): Map<number, Planned> {
  // out to here past the tile edge a neighbour's deck still matters (the car drives on it,
  // a deck of ours meets it); every reader of the plan culls well inside this
  const margin = PLAN_OUTPUT_M * at.toMerc;
  const near = (pts: [number, number][]) => pts.some(([x, z]) => x >= -margin && z >= -margin && x <= span + margin && z <= span + margin);
  return planRoadNetwork(nearStructures(waysInContext(ownWays, extra ?? new Map(), extent), extent, span, at.toMerc), extent, span, at, near);
}

/** how far (m) past the tile edge the road plan is written out (see planBridges) */
const PLAN_OUTPUT_M = 150;

/** how far (m) from a bridge or a raised way a road still goes into the height solve (its ramps) */
const STRUCTURE_REACH = 400;

/**
 * Only the ways that can take part in a deck go to the height solve: bridges, raised ways
 * (layer above 0), and the roads within STRUCTURE_REACH of one (the ramps up to them and
 * the roads they cross). A road far from any of them lies on the ground anyway: solving it
 * cost every tile a node every 8 m on every road of a 3 × 3 window (Moscow: ~0.5 s a tile).
 */
function nearStructures(ways: Map<number, Way>, extent: number, span: number, toMerc: number): Map<number, Way> {
  const reach = STRUCTURE_REACH * toMerc / (span / extent);
  const box = (way: Way) => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const line of way.lines) for (const p of line) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
    return [x0, y0, x1, y1] as const;
  };
  const anchors: (readonly [number, number, number, number])[] = [];
  for (const way of ways.values()) if (way.bridge || way.level > 0) anchors.push(box(way));
  const out = new Map<number, Way>();
  if (!anchors.length) return out;
  for (const [id, way] of ways) {
    if (way.bridge || way.level > 0) { out.set(id, way); continue; }
    const [x0, y0, x1, y1] = box(way);
    if (anchors.some(([a0, b0, a1, b1]) => x0 <= a1 + reach && x1 >= a0 - reach && y0 <= b1 + reach && y1 >= b0 - reach)) out.set(id, way);
  }
  return out;
}

/** True when this footbridge end continues into another planned deck. */
function deckContinuesNear(plan: Map<number, Planned>, self: Deck, x: number, z: number, h: number, toMerc: number) {
  for (const planned of plan.values()) for (const other of planned.decks) {
    if (other === self) continue;
    for (let i = 1; i < other.pts.length; i++) {
      const [ax, az] = other.pts[i - 1], [bx, bz] = other.pts[i];
      const dx = bx - ax, dz = bz - az;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
      if (Math.hypot(x - ax - t * dx, z - az - t * dz) < 0.5 * toMerc && Math.abs(h - other.h[i - 1] - (other.h[i] - other.h[i - 1]) * t) < 0.1) return true;
    }
  }
  return false;
}

/** Lay a ribbon along the deck (the road or rail bed on it), piece by piece. */
function deckRibbon(builder: RoadBuilder, deck: Pick<Deck, 'pts' | 'h' | 'frame' | 'half'>, half: number, y: number, rgb: [number, number, number], _joints: number, physical = false) {
  const sections = deckSections(deck, half, physical);
  for (let i = 1; i < sections.length; i++) {
    const a = sections[i - 1], b = sections[i];
    builder.quad([[...a.left, a.h, y], [...b.left, b.h, y], [...b.right, b.h, y], [...a.right, a.h, y]], rgb, 'up');
  }
}

/**
 * Stair towers at a footbridge's ends that hang in the air: a concrete box from the
 * ground up past the parapet. Ends cut by the tile border are not ends. `seen` keeps
 * one tower per spot where a bridge and its approach meet.
 * Skip when another deck continues nearby — otherwise the tower sits as a black
 * portal beside the real walkway (broken пешеходный переход join).
 */
function stairTowers(
  builder: RoadBuilder,
  deck: Deck,
  toMerc: number,
  span: number,
  seen: Set<string>,
  plan?: Map<number, Planned>,
  covered?: SlabCover,
) {
  const n = deck.pts.length;
  if (n < 2) return;
  const shade = (rgb: [number, number, number], f: number): [number, number, number] => [rgb[0] * f, rgb[1] * f, rgb[2] * f];
  const edge = 0.5 * toMerc;
  for (const [i, j] of [[0, 1], [n - 1, n - 2]]) {
    const [x, z] = deck.pts[i];
    if (x < edge || z < edge || x > span - edge || z > span - edge) continue;
    const h = deck.h[i], bed = deck.bed[i];
    if (h - bed < 2.2) continue;
    if (plan && deckContinuesNear(plan, deck, x, z, h, toMerc)) continue;
    if (covered?.(x, z, h)) continue;
    const key = `${Math.round(x / toMerc)},${Math.round(z / toMerc)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    // square, turned with the deck, centred a little past its end
    const [px, pz] = deck.pts[j];
    const len = Math.hypot(x - px, z - pz) || 1;
    const ux = (x - px) / len, uz = (z - pz) / len;   // outward along the deck
    const vx = -uz, vz = ux;
    const a = 1.5 * toMerc, cx = x + ux * a * 0.6, cz = z + uz * a * 0.6;
    const ring: Pt[] = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([p, q]) => [cx + ux * a * p + vx * a * q, cz + uz * a * p + vz * a * q]);
    const top = PARAPET + 0.35;
    for (let e = 0; e < 4; e++) {
      const [ax, az] = ring[e], [bx, bz] = ring[(e + 1) % 4];
      const ex = bx - ax, ez = bz - az, el = Math.hypot(ex, ez) || 1;
      const f = 0.7 + 0.2 * ((ez / el) * 0.6 + (-ex / el) * 0.8);
      builder.quad([[ax, az, bed, -1.5], [bx, bz, bed, -1.5], [bx, bz, h, top], [ax, az, h, top]], shade(CONCRETE, f * 0.95));
    }
    builder.quad([[ring[0][0], ring[0][1], h, top], [ring[1][0], ring[1][1], h, top], [ring[2][0], ring[2][1], h, top], [ring[3][0], ring[3][1], h, top]], PARAPET_TOP, 'up');
  }
}

/**
 * True when this deck span crosses another elevated ribbon at nearly the same
 * height (a coplanar junction). Parapets there would fence the crossing shut.
 */
type DeckPiece = { id: number; deck: Deck; n: number };
const deckPieceGrids = new WeakMap<Map<number, Planned>, Map<string, DeckPiece[]>>();
function deckPiecesAt(plan: Map<number, Planned>, x: number, z: number): DeckPiece[] {
  const cell = 32;
  let grid = deckPieceGrids.get(plan);
  if (!grid) {
    grid = new Map();
    for (const [id, p] of plan) for (const deck of p.decks) for (let n = 1; n < deck.pts.length; n++) {
      const a = deck.pts[n - 1], b = deck.pts[n], pad = Math.max(deck.half?.[n - 1] ?? 8, deck.half?.[n] ?? 8) * 2;
      const piece = { id, deck, n };
      for (let cx = Math.floor((Math.min(a[0], b[0]) - pad) / cell); cx <= Math.floor((Math.max(a[0], b[0]) + pad) / cell); cx++) {
        for (let cz = Math.floor((Math.min(a[1], b[1]) - pad) / cell); cz <= Math.floor((Math.max(a[1], b[1]) + pad) / cell); cz++) {
          const key = `${cx},${cz}`, list = grid.get(key) ?? []; list.push(piece); grid.set(key, list);
        }
      }
    }
    deckPieceGrids.set(plan, grid);
  }
  return grid.get(`${Math.floor(x / cell)},${Math.floor(z / cell)}`) ?? [];
}

/** True when a deck of the plan covers (x, z) within its width at a height `test` accepts. */
function deckPieceAt(plan: Map<number, Planned>, x: number, z: number, toMerc: number, test: (h: number) => boolean, skip?: (a: Pt, b: Pt) => boolean) {
  for (const { deck, n } of deckPiecesAt(plan, x, z)) {
    if (skip?.(deck.pts[n - 1], deck.pts[n])) continue;
    const [ax, az] = deck.pts[n - 1], [bx, bz] = deck.pts[n];
    const dx = bx - ax, dz = bz - az, len2 = dx * dx + dz * dz;
    if (len2 < 1e-10) continue;
    const u = ((x - ax) * dx + (z - az) * dz) / len2;
    if (u < 0 || u > 1) continue;
    const ha = deck.half?.[n - 1] ?? 4 * toMerc, hb = deck.half?.[n] ?? ha;
    if (Math.hypot(x - ax - u * dx, z - az - u * dz) < ha + (hb - ha) * u && test(deck.h[n - 1] + (deck.h[n] - deck.h[n - 1]) * u)) return true;
  }
  return false;
}

/** a pier's half length along the deck (m), and how far (m) one may be moved along it to stand clear */
const PIER_ALONG = 0.8;
const PIER_SHIFTS = [0, -4, 4, -8, 8, -12, 12];

/** The carriageways and tracks on the ground near the decks of a plan: where no pier may stand. */
type GroundRoads = { blocked: (x: number, z: number) => boolean };
const groundRoadGrids = new WeakMap<Map<number, Planned>, GroundRoads>();

/** `segments`: x0, z0, x1, z1, half width (tile-local mercator) per piece. */
function groundRoads(segments: number[]): GroundRoads {
  const cell = 32;
  const cells = new Map<string, number[]>();
  for (let s = 0; s < segments.length; s += 5) {
    const pad = segments[s + 4];
    for (let cx = Math.floor((Math.min(segments[s], segments[s + 2]) - pad) / cell); cx <= Math.floor((Math.max(segments[s], segments[s + 2]) + pad) / cell); cx++) {
      for (let cz = Math.floor((Math.min(segments[s + 1], segments[s + 3]) - pad) / cell); cz <= Math.floor((Math.max(segments[s + 1], segments[s + 3]) + pad) / cell); cz++) {
        const key = `${cx},${cz}`, list = cells.get(key);
        if (list) list.push(s); else cells.set(key, [s]);
      }
    }
  }
  return {
    blocked: (x, z) => {
      for (const s of cells.get(`${Math.floor(x / cell)},${Math.floor(z / cell)}`) ?? []) {
        const ax = segments[s], az = segments[s + 1], dx = segments[s + 2] - ax, dz = segments[s + 3] - az;
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
        if (Math.hypot(x - ax - t * dx, z - az - t * dz) < segments[s + 4]) return true;
      }
      return false;
    },
  };
}

function deckSideCovered(deck: Deck, i: number, side: number, half: number, plan: Map<number, Planned> | undefined, selfId: number) {
  if (!plan) return false;
  const sections = deckSections(deck, half, true);
  const a = sections[i - 1], b = sections[i];
  const pa = side > 0 ? a.left : a.right, pb = side > 0 ? b.left : b.right;
  for (const { id, deck: other, n } of deckPiecesAt(plan, (pa[0] + pb[0]) / 2, (pa[1] + pb[1]) / 2)) {
    if (id === selfId) continue;
    if (deckSideOpening(deck, i, side, half, other, n)) return true;
  }
  return false;
}

/**
 * The stretches (fractions 0..1 along piece i) of a deck side where its parapet stands: not where
 * the wall's line lies on another deck's pavement at about the same height. Ramps that merge, a
 * carriageway that splits, parallel decks drawn overlapping: one wide surface, no walls across it.
 */
function parapetRuns(deck: Deck, i: number, side: number, half: number, toMerc: number, plan: Map<number, Planned> | undefined, selfId: number): [number, number][] {
  if (!plan) return [[0, 1]];
  const sections = deckSections(deck, half, true);
  const a = sections[i - 1], b = sections[i];
  const pa = side > 0 ? a.left : a.right, pb = side > 0 ? b.left : b.right;
  const count = Math.max(1, Math.min(24, Math.ceil(Math.hypot(pb[0] - pa[0], pb[1] - pa[1]) / (1.5 * toMerc))));
  const runs: [number, number][] = [];
  for (let k = 0; k < count; k++) {
    const t = (k + 0.5) / count;
    const x = pa[0] + (pb[0] - pa[0]) * t, z = pa[1] + (pb[1] - pa[1]) * t, h = a.h + (b.h - a.h) * t;
    let covered = false;
    for (const { id, deck: other, n } of deckPiecesAt(plan, x, z)) {
      if (id === selfId && other === deck) continue;
      const [ax, az] = other.pts[n - 1], [bx, bz] = other.pts[n];
      const dx = bx - ax, dz = bz - az, len2 = dx * dx + dz * dz;
      if (len2 < 1e-10) continue;
      const u = ((x - ax) * dx + (z - az) * dz) / len2;
      if (u < 0 || u > 1) continue;
      const w = (other.half?.[n - 1] ?? half) + ((other.half?.[n] ?? half) - (other.half?.[n - 1] ?? half)) * u;
      const oh = other.h[n - 1] + (other.h[n] - other.h[n - 1]) * u;
      if (Math.hypot(x - ax - u * dx, z - az - u * dz) < w - 0.05 * toMerc && Math.abs(h - oh) < 0.45) { covered = true; break; }
    }
    if (covered) continue;
    const last = runs[runs.length - 1];
    if (last && last[1] === k / count) last[1] = (k + 1) / count; else runs.push([k / count, (k + 1) / count]);
  }
  // a stub of wall left standing in the middle of the asphalt (under 2.5 m, ending short of the
  // piece's ends on both sides) is an artefact of the overlap, not a parapet
  const metres = Math.hypot(pb[0] - pa[0], pb[1] - pa[1]) / toMerc;
  return runs.filter(([t0, t1]) => t0 === 0 || t1 === 1 || (t1 - t0) * metres >= 2.5);
}

/**
 * The bridge itself where it stands clear of the ground: the slab's sides and
 * underside, a low parapet on each side and concrete piers down into the river.
 * Parapets open where another deck crosses coplanarly (steep angle).
 */
/**
 * How a deck's sides meet the world: `beside(i, sgn)` is the distance (mercator) to a
 * parallel deck on that side of piece i, or null; there the two slabs meet halfway in one
 * plate with no parapet between. `plate` lays the deck's top (rail decks: the ballast
 * ribbon does not cover it), `truss` raises a Warren truss on the free sides.
 */
type DeckSides = {
  beside?: (i: number, sgn: number) => number | null; plate?: [number, number, number]; truss?: boolean;
  /** a way on the ground raised to meet a bridge: an embankment between retaining walls, not a slab on piers */
  solid?: boolean;
  /** where the deck lies on a bridge's slab (bridgeSlabs.ts): the slab's parapets and piers stand there instead */
  covered?: SlabCover;
};

/** how far (m) under the ground at the deck's axis a retaining wall reaches (the ground at its edge may lie lower) */
const EMBANK_DEPTH = 2.5;
const EMBANK = hex('#7f7b73');

function deckStructure(builder: RoadBuilder, deck: Deck, half: number, toMerc: number, plan?: Map<number, Planned>, selfId = -1, sides: DeckSides = {}) {
  const n = deck.pts.length;
  const up = deck.h.map((h, i) => h - deck.bed[i] > 1.2);
  /** the half width on one side of piece i: out to the neighbour (a little past halfway) or the deck's own */
  const reach = (i: number, sgn: number) => {
    const d = sides.beside?.(i, sgn);
    return d == null ? null : d / 2 + 0.25 * toMerc;
  };
  const side = (nx: number, nz: number) => 0.7 + 0.2 * (nx * 0.6 + nz * 0.8);
  const shade = (rgb: [number, number, number], f: number): [number, number, number] => [rgb[0] * f, rgb[1] * f, rgb[2] * f];
  const wall = 0.3 * toMerc;
  const sections = deckSections(deck, half, true);
  /** piece i lies on a bridge's slab */
  const onSlab = (i: number) => !!sides.covered?.((deck.pts[i - 1][0] + deck.pts[i][0]) / 2, (deck.pts[i - 1][1] + deck.pts[i][1]) / 2, (deck.h[i - 1] + deck.h[i]) / 2);
  for (let i = 1; i < n; i++) {
    if (onSlab(i)) continue;
    const high = up[i - 1] || up[i];
    // filled under: a raised way that is no bridge all along, and any deck this low over the
    // ground (it used to be a bare plate hanging a step up, with daylight under it)
    const solid = sides.solid || !high;
    const bedA = deck.bed[i - 1], bedB = deck.bed[i];
    if (!high && Math.max(deck.h[i - 1] - bedA, deck.h[i] - bedB) < 0.05) continue;
    const a = sections[i - 1], b = sections[i];
    const wide = [reach(i, -1), reach(i, 1)];
    for (const sgn of [-1, 1]) {
      if (wide[sgn < 0 ? 0 : 1] != null) continue;
      const pa = sgn > 0 ? a.left : a.right, pb = sgn > 0 ? b.left : b.right;
      const ia: Pt = [pa[0] - a.normal[0] * wall * sgn, pa[1] - a.normal[1] * wall * sgn];
      const ib: Pt = [pb[0] - b.normal[0] * wall * sgn, pb[1] - b.normal[1] * wall * sgn];
      const f = side(a.normal[0] * sgn, a.normal[1] * sgn);
      // the slab's edge (or the retaining wall down to the ground) and the parapet over it, only
      // where the side does not lie on another deck's pavement: a merge is one surface, with no
      // wall and no slab end across it
      const lerp = (p: Pt, q: Pt, t: number): Pt => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
      for (const [t0, t1] of parapetRuns(deck, i, sgn, half, toMerc, plan, selfId)) {
        const p0 = lerp(pa, pb, t0), p1 = lerp(pa, pb, t1), i0 = lerp(ia, ib, t0), i1 = lerp(ia, ib, t1);
        const h0 = a.h + (b.h - a.h) * t0, h1 = a.h + (b.h - a.h) * t1;
        if (solid) {
          const g0 = bedA + (bedB - bedA) * t0, g1 = bedA + (bedB - bedA) * t1;
          builder.quad([[...p0, g0, -EMBANK_DEPTH], [...p1, g1, -EMBANK_DEPTH], [...p1, h1, 0.05], [...p0, h0, 0.05]], shade(EMBANK, f));
          // the wall stops a car, and only the wall: a body under the whole width also stood
          // across every road that joins this one a hand lower at its edge
          if (high) builder.bridgeSolids.push(...p0, ...p1, ...i1, ...i0, g0 - 1.5, h0 + 0.05, g1 - 1.5, h1 + 0.05, 0);
        } else builder.quad([[...p0, h0, -SLAB], [...p1, h1, -SLAB], [...p1, h1, 0.05], [...p0, h0, 0.05]], shade(CONCRETE, f));
        if (!high) continue;
        builder.bridgeSolids.push(...p0, ...p1, ...i1, ...i0, h0 + 0.05, h0 + PARAPET, h1 + 0.05, h1 + PARAPET, 0);
        builder.quad([[...p0, h0, 0.05], [...p1, h1, 0.05], [...p1, h1, PARAPET], [...p0, h0, PARAPET]], shade(CONCRETE, f));
        builder.quad([[...p0, h0, PARAPET], [...p1, h1, PARAPET], [...i1, h1, PARAPET], [...i0, h0, PARAPET]], PARAPET_TOP, 'up');
        builder.quad([[...i0, h0, PARAPET], [...i1, h1, PARAPET], [...i1, h1, 0.05], [...i0, h0, 0.05]], shade(CONCRETE, 1.05 - f * 0.25));
        // the cut ends of a run: a short cap so the wall does not read as a hollow sheet
        for (const [p, q, h] of [[p0, i0, h0], [p1, i1, h1]] as [Pt, Pt, number][]) {
          if ((p === p0 && t0 > 0) || (p === p1 && t1 < 1)) builder.quad([[...p, h, 0.05], [...q, h, 0.05], [...q, h, PARAPET], [...p, h, PARAPET]], shade(CONCRETE, 0.8));
        }
      }
    }
    const sidePoint = (section: typeof a, sgn: number): Pt => {
      const w = wide[sgn < 0 ? 0 : 1] ?? section.half;
      return [section.x + section.normal[0] * w * sgn, section.z + section.normal[1] * w * sgn];
    };
    const al = sidePoint(a, 1), ar = sidePoint(a, -1), bl = sidePoint(b, 1), br = sidePoint(b, -1);
    if (!solid) {
      builder.bridgeSolids.push(...al, ...bl, ...br, ...ar, a.h - SLAB, a.h, b.h - SLAB, b.h, 1);
      builder.quad([[...al, a.h, -SLAB], [...bl, b.h, -SLAB], [...br, b.h, -SLAB], [...ar, a.h, -SLAB]], UNDERSIDE, 'down');
    }
    if (sides.plate) {
      const saved = builder.captureSurface; builder.captureSurface = true;
      builder.quad([[...al, a.h, 0.04], [...bl, b.h, 0.04], [...br, b.h, 0.04], [...ar, a.h, 0.04]], sides.plate, 'up');
      builder.captureSurface = saved;
    }
  }
  if (sides.truss) deckTruss(builder, deck, half, toMerc, up, (i, sgn) => onSlab(i) || reach(i, sgn) != null || deckSideCovered(deck, i, sgn, half, plan, selfId));
  // piers, evenly spaced, none right at the ends (an embankment stands on the ground all along)
  const meters = deck.length / toMerc;
  if (meters < 16 || sides.solid) return;
  const count = Math.max(2, Math.round(meters / PIER_GAP));
  /** the deck at arc length s: point, height, bed and the unit vector along it */
  const station = (s: number) => {
    let i = 1;
    while (i < n - 1 && deck.s[i] < s) i++;
    const t = Math.max(0, Math.min(1, (s - deck.s[i - 1]) / ((deck.s[i] - deck.s[i - 1]) || 1)));
    const [ax, az] = deck.pts[i - 1], [bx, bz] = deck.pts[i];
    const len = Math.hypot(bx - ax, bz - az) || 1;
    return {
      cx: ax + (bx - ax) * t, cz: az + (bz - az) * t, h: deck.h[i - 1] + (deck.h[i] - deck.h[i - 1]) * t,
      bed: Math.min(deck.bed[i - 1], deck.bed[i]), ux: (bx - ax) / len, uz: (bz - az) / len,
    };
  };
  const ground = plan ? groundRoadGrids.get(plan) : undefined;
  /** a pier here would stand in a lower deck, or on a carriageway or track on the ground */
  const pierBlocked = (at: ReturnType<typeof station>) => {
    if (!plan) return false;
    for (const q of [-0.8, 0, 0.8]) for (const a of [-1, 1]) {
      const x = at.cx - at.uz * half * q + at.ux * PIER_ALONG * toMerc * a, z = at.cz + at.ux * half * q + at.uz * PIER_ALONG * toMerc * a;
      for (const { deck: other, n: m } of deckPiecesAt(plan, x, z)) {
        if (other === deck) continue;
        const [ax, az] = other.pts[m - 1], [bx, bz] = other.pts[m];
        const dx = bx - ax, dz = bz - az, len2 = dx * dx + dz * dz;
        if (len2 < 1e-10) continue;
        const u = ((x - ax) * dx + (z - az) * dz) / len2;
        if (u < 0 || u > 1) continue;
        const w = (other.half?.[m - 1] ?? half) + ((other.half?.[m] ?? half) - (other.half?.[m - 1] ?? half)) * u;
        const oh = other.h[m - 1] + (other.h[m] - other.h[m - 1]) * u;
        // a deck under ours (one at our height is the same structure: its own piers do)
        if (Math.hypot(x - ax - u * dx, z - az - u * dz) < w && oh < at.h - 1) return true;
      }
      if (ground?.blocked(x, z)) return true;
    }
    return false;
  };
  for (let p = 1; p < count; p++) {
    const target = deck.length * p / count;
    // moved along the deck, a little at a time, off whatever it would stand in; none if nowhere near is free
    let at: ReturnType<typeof station> | null = null;
    for (const shift of PIER_SHIFTS) {
      const s = target + shift * toMerc;
      if (s < 4 * toMerc || s > deck.length - 4 * toMerc) continue;
      const here = station(s);
      if (here.h - here.bed < 2.5) { if (shift === 0) break; continue; }
      if (!pierBlocked(here)) { at = here; break; }
    }
    if (!at || sides.covered?.(at.cx, at.cz, at.h)) continue;
    const { cx, cz, h, bed, ux, uz } = at;
    const vx = -uz, vz = ux;                           // across
    const along = PIER_ALONG * toMerc, across = half * 0.8;
    const corner = (a: number, b: number): Pt => [cx + ux * along * a + vx * across * b, cz + uz * along * a + vz * across * b];
    const ring = [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)];
    builder.bridgeSolids.push(...ring[0], ...ring[1], ...ring[2], ...ring[3], bed - 1.5, h - SLAB, bed - 1.5, h - SLAB, 0);
    for (let e = 0; e < 4; e++) {
      const [px, pz] = ring[e], [qx, qz] = ring[(e + 1) % 4];
      const ex = qx - px, ez = qz - pz, el = Math.hypot(ex, ez) || 1;
      const f = side(ez / el, -ex / el);
      builder.quad([[px, pz, bed, -1.5], [qx, qz, bed, -1.5], [qx, qz, h, -SLAB], [px, pz, h, -SLAB]], shade(CONCRETE, f * 0.92));
    }
  }
}

/** The plan's fork nodes (three or more deck arms meet), and the ones already capped in this tile. */
const forkNodes = new WeakMap<Map<number, Planned>, { forks: Set<number>; done: Set<number> }>();

/**
 * A round plate at each end of a deck where three or more arms meet. Every arm ends square to
 * its own axis, so between two arms that part at an angle a wedge of the deck was missing on the
 * outside of the fork: a hole through the bridge. The plate (as wide as the deck there) fills it,
 * with the slab's underside below it where the deck stands over open air.
 */
function forkCaps(builder: RoadBuilder, deck: Deck, plan: Map<number, Planned>, rgb: [number, number, number], open: boolean) {
  if (!deck.nodes || !deck.half) return;
  let known = forkNodes.get(plan);
  if (!known) {
    const arms = new Map<number, number>();
    for (const planned of plan.values()) for (const d of planned.decks) {
      if (!d.nodes) continue;
      for (let i = 1; i < d.nodes.length; i++) for (const id of [d.nodes[i - 1], d.nodes[i]]) arms.set(id, (arms.get(id) ?? 0) + 1);
    }
    known = { forks: new Set([...arms].filter(([, count]) => count >= 3).map(([id]) => id)), done: new Set() };
    forkNodes.set(plan, known);
  }
  const STEPS = 6;
  for (const i of [0, deck.pts.length - 1]) {
    const id = deck.nodes[i];
    if (!known.forks.has(id) || known.done.has(id)) continue;
    known.done.add(id);
    const [x, z] = deck.pts[i], h = deck.h[i], r = deck.half[i];
    const rim = (q: number): [number, number] => [x + Math.cos(q / (STEPS * 2) * Math.PI * 2) * r, z + Math.sin(q / (STEPS * 2) * Math.PI * 2) * r];
    for (let q = 0; q < STEPS; q++) {
      const p0 = rim(q * 2), p1 = rim(q * 2 + 1), p2 = rim(q * 2 + 2);
      const saved = builder.captureSurface; builder.captureSurface = true;
      builder.quad([[x, z, h, 0.13], [...p0, h, 0.13], [...p1, h, 0.13], [...p2, h, 0.13]], rgb, 'up');
      builder.captureSurface = false;
      if (open && h - deck.bed[i] > 1.2) builder.quad([[x, z, h, -SLAB], [...p0, h, -SLAB], [...p1, h, -SLAB], [...p2, h, -SLAB]], UNDERSIDE, 'down');
      builder.captureSurface = saved;
    }
  }
}

/** a railway bridge's half width (m), and its deck plate */
const RAIL_DECK_HALF = 3.4;
const RAIL_PLATE = hex('#77736c');

/**
 * Distance (mercator) to the nearest piece of another line in `pieces` running alongside
 * a→b on side sgn: parallel, 2.5–8 m off, at about the same height. Null if none.
 */
function beside(
  pieces: { id: number; ax: number; az: number; bx: number; bz: number; h: number }[],
  self: number, ax: number, az: number, bx: number, bz: number, len: number, h: number, sgn: number, toMerc: number,
): number | null {
  const dx = (bx - ax) / len, dz = (bz - az) / len, nx = -dz, nz = dx;
  const mx = (ax + bx) / 2, mz = (az + bz) / 2;
  let best: number | null = null;
  for (const p of pieces) {
    if (p.id === self || Math.abs(p.h - h) > 1.5) continue;
    const ex = p.bx - p.ax, ez = p.bz - p.az, el = Math.hypot(ex, ez) || 1;
    if (Math.abs((ex * dx + ez * dz) / el) < 0.95) continue;
    const t = Math.max(0, Math.min(1, ((mx - p.ax) * ex + (mz - p.az) * ez) / (el * el)));
    const vx = p.ax + ex * t - mx, vz = p.az + ez * t - mz;
    const across = (vx * nx + vz * nz) * sgn;
    if (across < 2.5 * toMerc || across > 8 * toMerc) continue;
    // beside us, not ahead or behind
    if (Math.abs(vx * dx + vz * dz) > across) continue;
    if (best == null || across < best) best = across;
  }
  return best;
}

/** two road decks alongside with a gap up to this (m) between them are one slab (a gore filled) */
const GORE_GAP_M = 6;
/**
 * Two bridge decks alongside (the carriageways of one bridge, a pavement mapped as its own way)
 * with a gap up to this (m) between them are one bridge: one plate across, no parapets between.
 * Kept apart, a bridge with no outline was a row of narrow strips with daylight between.
 */
const BRIDGE_GAP_M = 12;

type RoadPiece = { id: number; ax: number; az: number; bx: number; bz: number; h: number; edge: number; bridge: boolean };

/**
 * Distance (mercator) to the nearest road deck running alongside a→b on side sgn: parallel, at
 * about the same height, its edge within GORE_GAP_M of ours (or over it). Null if none.
 */
function besideRoad(pieces: RoadPiece[], self: number, ax: number, az: number, bx: number, bz: number, h: number, edge: number, sgn: number, toMerc: number, bridge = false): number | null {
  const len = Math.hypot(bx - ax, bz - az) || 1;
  const dx = (bx - ax) / len, dz = (bz - az) / len, nx = -dz, nz = dx;
  const mx = (ax + bx) / 2, mz = (az + bz) / 2;
  let best: number | null = null;
  for (const p of pieces) {
    if (p.id === self || Math.abs(p.h - h) > 0.6) continue;
    const ex = p.bx - p.ax, ez = p.bz - p.az, el = Math.hypot(ex, ez) || 1;
    if (Math.abs((ex * dx + ez * dz) / el) < 0.95) continue;
    const t = Math.max(0, Math.min(1, ((mx - p.ax) * ex + (mz - p.az) * ez) / (el * el)));
    const vx = p.ax + ex * t - mx, vz = p.az + ez * t - mz;
    const across = (vx * nx + vz * nz) * sgn;
    if (across < 1.5 * toMerc || across > edge + p.edge + (bridge && p.bridge ? BRIDGE_GAP_M : GORE_GAP_M) * toMerc) continue;
    if (Math.abs(vx * dx + vz * dz) > Math.max(across, len / 2)) continue;
    if (best == null || across < best) best = across;
  }
  return best;
}

/** Warren truss: panel length and height (m), member width (m) */
const TRUSS_PANEL = 5, TRUSS_H = 5, TRUSS_W = 0.32;
const TRUSS = hex('#5b6066');

/**
 * A railway bridge's Warren truss along both free sides: diagonals up and down in a row
 * of triangles (/\/\/\) under a top chord, where the deck stands over the ground.
 * Flat walls (both faces), a few dozen triangles a panel pair.
 */
function deckTruss(builder: RoadBuilder, deck: Deck, half: number, toMerc: number, up: boolean[], skip: (i: number, sgn: number) => boolean) {
  const n = deck.pts.length;
  if (deck.length / toMerc < 12) return;
  /** piece index, point and height at arc length s */
  const at = (s: number) => {
    let i = 1;
    while (i < n - 1 && deck.s[i] < s) i++;
    const t = Math.max(0, Math.min(1, (s - deck.s[i - 1]) / ((deck.s[i] - deck.s[i - 1]) || 1)));
    const [ax, az] = deck.pts[i - 1], [bx, bz] = deck.pts[i];
    const len = Math.hypot(bx - ax, bz - az) || 1;
    return { i, x: ax + (bx - ax) * t, z: az + (bz - az) * t, h: deck.h[i - 1] + (deck.h[i] - deck.h[i - 1]) * t, nx: -(bz - az) / len, nz: (bx - ax) / len };
  };
  const panel = TRUSS_PANEL * toMerc, w = TRUSS_W * toMerc;
  const count = Math.max(1, Math.round(deck.length / panel));
  const step = deck.length / count;
  /** a member: a flat strip from (s0, y0) to (s1, y1) on side sgn, `w` wide along the deck */
  const member = (s0: number, y0: number, s1: number, y1: number, sgn: number) => {
    const a = at(s0), b = at(s1);
    const ax = a.x + a.nx * half * sgn, az = a.z + a.nz * half * sgn, bx = b.x + b.nx * half * sgn, bz = b.z + b.nz * half * sgn;
    // all four corners on the line a→b: a true vertical wall even where the deck curves
    const l = Math.hypot(bx - ax, bz - az) || 1, ux = (bx - ax) / l * w / 2, uz = (bz - az) / l * w / 2;
    builder.quad([[ax - ux, az - uz, a.h, y0], [ax + ux, az + uz, a.h, y0], [bx + ux, bz + uz, b.h, y1], [bx - ux, bz - uz, b.h, y1]], TRUSS);
  };
  /** a horizontal band from s0 to s1 between heights lo and hi, following the deck */
  const band = (s0: number, s1: number, lo: number, hi: number, sgn: number) => {
    const pieces = Math.max(1, Math.ceil((s1 - s0) / (2 * toMerc)));
    for (let k = 0; k < pieces; k++) {
      const a = at(s0 + (s1 - s0) * k / pieces), b = at(s0 + (s1 - s0) * (k + 1) / pieces);
      const ax = a.x + a.nx * half * sgn, az = a.z + a.nz * half * sgn, bx = b.x + b.nx * half * sgn, bz = b.z + b.nz * half * sgn;
      builder.quad([[ax, az, a.h, lo], [bx, bz, b.h, lo], [bx, bz, b.h, hi], [ax, az, a.h, hi]], TRUSS);
    }
  };
  const bottom = PARAPET - 0.1, top = TRUSS_H;
  for (const sgn of [-1, 1]) {
    for (let p = 0; p < count; p++) {
      const s0 = p * step, s1 = s0 + step / 2, s2 = s0 + step;
      const mid = at(s1);
      // only over open air, and not where a neighbour or a crossing road shares the side
      if (!up[mid.i - 1] && !up[mid.i]) continue;
      if (skip(mid.i, sgn)) continue;
      member(s0, bottom, s1, top, sgn);
      member(s1, top, s2, bottom, sgn);
      // the top chord from this apex to the next: a band along the deck
      if (p + 1 < count && !skip(at(s2).i, sgn)) band(s1, s1 + step, top - 0.35, top, sgn);
    }
  }
}

/** Register a deck for the car, piece by piece. */
function pushDeck(bridges: number[], deck: Deck, half: number) {
  for (let i = 1; i < deck.pts.length; i++) {
    bridges.push(deck.pts[i - 1][0], deck.pts[i - 1][1], deck.pts[i][0], deck.pts[i][1], half, deck.h[i - 1], deck.h[i]);
  }
}

/**
 * Railway track: a pale shoulder, a darker ballast bed, sparse sleepers and two rails
 * (dark foot, bright head); trams get the rails only, in a dark groove in the street.
 * Everything goes into the one road mesh — more flat triangles, no extra draw calls.
 */
function railTracks(builder: RoadBuilder, layer: VectorTile['layers'][string], k: number, at: Surfaces, bridges: number[], ways: Map<number, Way>, plan: Map<number, Planned>, masts: RailMast[], bed?: RoadBuilder, covered?: SlabCover) {
  const toMerc = at.toMerc, groundAt = at.driveAt;
  const shoulder = hex('#8b847a');
  const ballast = hex('#6c665f');
  const sleeper = hex('#4a3d33');
  const foot = hex('#34373b');
  const head = hex('#b4bac0');
  const groove = hex('#26282b');
  /** sleeper pitch (m): sparse on purpose — reads as a track from the car, costs little */
  const SLEEPER_STEP = 1.15;
  // The wires stay in the road mesh. Masts can move independently.
  const wire = hex('#2a2d30');
  const MAST_STEP = 55;
  // The foot can come from the bed texture, but the steel head needs its own height.
  const railPair = (lay: (ox: number, oz: number, half: number, y: number, rgb: [number, number, number]) => void,
    nx: number, nz: number, gauge: number, tram: boolean, headY: number, textured = false) => {
    for (const side of [-1, 1]) {
      const ox = nx * gauge * side, oz = nz * gauge * side;
      if (!textured) lay(ox, oz, (tram ? 0.07 : 0.06) * toMerc, tram ? 0.185 : 0.1, tram ? groove : foot);
      lay(ox, oz, 0.025 * toMerc, headY, head);
    }
  };
  // every railway deck piece in the tile, to find the tracks that run side by side
  const railDecks: { id: number; ax: number; az: number; bx: number; bz: number; h: number }[] = [];
  for (const [i] of ways) {
    const kind = railKind(layer.feature(i).properties);
    if (!kind || kind.tram) continue;
    for (const deck of plan.get(i)?.decks ?? []) for (let n = 1; n < deck.pts.length; n++) {
      railDecks.push({ id: i, ax: deck.pts[n - 1][0], az: deck.pts[n - 1][1], bx: deck.pts[n][0], bz: deck.pts[n][1], h: (deck.h[n - 1] + deck.h[n]) / 2 });
    }
  }
  /** the nearest railway deck running alongside piece n of `deck` on side sgn (mercator), or null */
  const besideDeck = (deck: Deck, self: number) => (n: number, sgn: number) => {
    const [ax, az] = deck.pts[n - 1], [bx, bz] = deck.pts[n];
    const len = Math.hypot(bx - ax, bz - az) || 1;
    return beside(railDecks, self, ax, az, bx, bz, len, (deck.h[n - 1] + deck.h[n]) / 2, sgn, toMerc);
  };
  // the tracks on the ground, in 16 m cells: a yard's parallel tracks get one ballast field
  type Piece = { id: number; ax: number; az: number; bx: number; bz: number; h: number };
  const CELL = 16 * toMerc;
  const cells = new Map<string, Piece[]>();
  for (const [i, way] of ways) {
    const kind = railKind(layer.feature(i).properties);
    if (!kind || kind.tram) continue;
    for (const line of plan.get(i)?.rest ?? way.lines) for (let j = 0; j + 1 < line.length; j++) {
      const cut = clipSegment(line[j].x, line[j].y, line[j + 1].x, line[j + 1].y, layer.extent);
      if (!cut) continue;
      const piece: Piece = { id: i, ax: cut[0] * k, az: cut[1] * k, bx: cut[2] * k, bz: cut[3] * k, h: 0 };
      piece.h = groundAt((piece.ax + piece.bx) / 2, (piece.az + piece.bz) / 2);
      // in every cell its box touches
      const x0 = Math.floor(Math.min(piece.ax, piece.bx) / CELL), x1 = Math.floor(Math.max(piece.ax, piece.bx) / CELL);
      const z0 = Math.floor(Math.min(piece.az, piece.bz) / CELL), z1 = Math.floor(Math.max(piece.az, piece.bz) / CELL);
      if ((x1 - x0 + 1) * (z1 - z0 + 1) > 400) continue;
      for (let cx = x0; cx <= x1; cx++) for (let cz = z0; cz <= z1; cz++) {
        const key = cx + ',' + cz;
        const list = cells.get(key);
        if (list) list.push(piece); else cells.set(key, [piece]);
      }
    }
  }
  /** pieces near (x, z): its cell and the eight round it */
  const nearPieces = (x: number, z: number) => {
    const out = new Set<Piece>();
    const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL);
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const p of cells.get((cx + a) + ',' + (cz + b)) ?? []) out.add(p);
    return [...out];
  };
  /**
   * How far the next track runs alongside a→b on side sgn — all along it (near both ends
   * and the middle), so a track merely crossing or touching nearby does not count.
   */
  const alongside = (self: number, ax: number, az: number, bx: number, bz: number, len: number, sgn: number) => {
    const ux = (bx - ax) / len, uz = (bz - az) / len, bit = 0.5 * toMerc;
    let far = 0;
    for (const t of [0.15, 0.5, 0.85]) {
      const px = ax + (bx - ax) * t, pz = az + (bz - az) * t;
      const d = beside(nearPieces(px, pz), self, px - ux * bit, pz - uz * bit, px + ux * bit, pz + uz * bit, 2 * bit, groundAt(px, pz), sgn, toMerc);
      if (d == null) return null;
      far = Math.max(far, d);
    }
    return far;
  };
  for (const [i, way] of ways) {
    const kind = railKind(layer.feature(i).properties);
    if (!kind) continue;
    const { tram } = kind;
    const gauge = kind.gauge * toMerc;
    const planned = plan.get(i);
    for (const deck of planned?.decks ?? []) {
      // a railway bridge is wider than its track (walkways, cable runs) and carries a truss;
      // tracks side by side share one plate
      const half = (tram ? 2.1 : RAIL_DECK_HALF) * toMerc;
      deckStructure(builder, deck, half, toMerc, plan, i, tram ? { solid: !way.bridge, covered } : { beside: besideDeck(deck, i), plate: RAIL_PLATE, truss: way.bridge, solid: !way.bridge, covered });
      pushDeck(bridges, deck, half);
      if (!tram) deckRibbon(builder, deck, 1.6 * toMerc, 0.06, ballast, 0);
      for (let n = 1; n < deck.pts.length; n++) {
        const [ax, az] = deck.pts[n - 1], [bx, bz] = deck.pts[n];
        const len = Math.hypot(bx - ax, bz - az) || 1;
        const nx = -(bz - az) / len, nz = (bx - ax) / len;
        railPair((ox, oz, w, y, rgb) => deckRibbon(builder, { pts: [[ax + ox, az + oz], [bx + ox, bz + oz]], h: [deck.h[n - 1], deck.h[n]] }, w, y, rgb, 0), nx, nz, gauge, tram, tram ? 0.19 : 0.115);
      }
      if (kind.wired) {
        deckRibbon(builder, deck, 0.03 * toMerc, RAIL_CONTACT_HEIGHT, wire, 0);
        deckRibbon(builder, deck, 0.03 * toMerc, RAIL_CATENARY_HEIGHT, wire, 0);
      }
    }
    for (const line of planned?.rest ?? way.lines) {
      // distance to the next sleeper, carried across the line's pieces so the pitch stays even
      let toSleeper = SLEEPER_STEP * 0.5;
      // metres along the line so far: the textured bed's sleepers run on without a jump
      let traveled = 0;
      let toMast = MAST_STEP * 0.5;
      for (let j = 0; j + 1 < line.length; j++) {
        const cut = clipSegment(line[j].x, line[j].y, line[j + 1].x, line[j + 1].y, layer.extent);
        if (!cut) continue;
        const [ax, az, bx, bz] = [cut[0] * k, cut[1] * k, cut[2] * k, cut[3] * k];
        const len = Math.hypot(bx - ax, bz - az);
        if (len < 1e-9) continue;
        builder.groundAt = groundAt;
        const nx = -(bz - az) / len, nz = (bx - ax) / len;
        const lenM = len / toMerc;
        if (!tram && bed) {
          // the track bed in one textured strip: shoulder, ballast, sleepers and rails are in
          // the texture (u across, v along in sleeper pitches, carried on along the line)
          const ux = (bx - ax) / len, uz = (bz - az) / len, start = traveled;
          bed.groundAt = groundAt;
          bed.uvAt = (x, z) => [((x - ax) * nx + (z - az) * nz) / (TRACK_HALF * toMerc), (start + ((x - ax) * ux + (z - az) * uz) / toMerc) / SLEEPER_PITCH];
          bed.segment(ax, az, bx, bz, TRACK_HALF * toMerc, 0.06, ballast);
          // the outer side of a bend into the next piece, mapped as this one goes on
          const nb = line[j + 2];
          if (nb && cut[2] === line[j + 1].x && cut[3] === line[j + 1].y) bed.bevel(bx, bz, bx - ax, bz - az, nb.x * k - bx, nb.y * k - bz, TRACK_HALF * toMerc, 0.06, ballast);
          bed.uvAt = null;
        } else if (!tram) {
          builder.segment(ax, az, bx, bz, 1.65 * toMerc, 0.05, shoulder);
          builder.segment(ax, az, bx, bz, 1.2 * toMerc, 0.06, ballast);
          if (j > 0) {
            builder.disc(ax, az, 1.65 * toMerc, 0.05, shoulder, 6);
            builder.disc(ax, az, 1.2 * toMerc, 0.06, ballast, 6);
          }
        }
        traveled += lenM;
        if (!tram) {
          // a track running alongside for this whole piece: ballast across the gap too, so
          // a yard reads as one field of tracks, not strips with ground between
          if (len > 6 * toMerc) for (const sgn of [-1, 1]) {
            const d = alongside(i, ax, az, bx, bz, len, sgn);
            if (d == null) continue;
            const ox = nx * sgn * d / 2, oz = nz * sgn * d / 2;
            builder.segment(ax + ox, az + oz, bx + ox, bz + oz, d / 2 + 0.2 * toMerc, 0.055, ballast);
          }
          // sleepers across the bed, a little wider than the gauge (the textured bed has them)
          if (!bed) {
            const reach = (kind.gauge + 0.45) * toMerc;
            for (let s = toSleeper; s < lenM; s += SLEEPER_STEP) {
              const cx = ax + (bx - ax) * s / lenM, cz = az + (bz - az) * s / lenM;
              builder.segment(cx - nx * reach, cz - nz * reach, cx + nx * reach, cz + nz * reach, 0.11 * toMerc, 0.08, sleeper);
            }
            toSleeper = ((toSleeper - lenM) % SLEEPER_STEP + SLEEPER_STEP) % SLEEPER_STEP;
          }
          if (kind.wired) {
            builder.segment(ax, az, bx, bz, 0.03 * toMerc, RAIL_CONTACT_HEIGHT, wire);
            builder.segment(ax, az, bx, bz, 0.03 * toMerc, RAIL_CATENARY_HEIGHT, wire);
            const yaw = Math.atan2(nz, -nx);
            for (let s = toMast; s < lenM; s += MAST_STEP) {
              const x = ax + (bx - ax) * s / lenM + nx * RAIL_MAST_OFFSET * toMerc;
              const z = az + (bz - az) * s / lenM + nz * RAIL_MAST_OFFSET * toMerc;
              masts.push({ x, z, yaw, ground: groundAt(x, z) });
            }
            toMast = ((toMast - lenM) % MAST_STEP + MAST_STEP) % MAST_STEP;
          }
        }
        // Keep both heads above the asphalt at level crossings. The ballast stays below it.
        railPair((ox, oz, w, y, rgb) => builder.segment(ax + ox, az + oz, bx + ox, bz + oz, w, y, rgb),
          nx, nz, gauge, tram, 0.22, !tram && bed != null && kind.gauge === 0.72);
      }
    }
    builder.groundAt = groundAt;
  }
}

/** how far either side of a hedge's line its lawn reaches (m), and a hedge section's half length */
const LAWN_HALF = 1.05, HEDGE_HALF = 3.6;

/**
 * The lawn under hedges: a green strip under each section that has another next to it
 * (a run of hedge stands in a planted verge; a lone bush just stands on the ground).
 * Segments as x0, z0, x1, z1 in tile units.
 */
function hedgeLawns(plants: { x: number; z: number; species: string; yaw: number; len?: number }[], toMerc: number): number[] {
  const hedges = plants.filter((p) => p.species === 'hedge');
  const cell = 8 * toMerc, reach = 7.5 * toMerc;
  const cells = new Map<string, typeof hedges>();
  for (const h of hedges) {
    const key = Math.floor(h.x / cell) + ',' + Math.floor(h.z / cell);
    const list = cells.get(key);
    if (list) list.push(h); else cells.set(key, [h]);
  }
  const out: number[] = [];
  for (const h of hedges) {
    const cx = Math.floor(h.x / cell), cz = Math.floor(h.z / cell);
    let paired = false;
    for (let a = -1; a <= 1 && !paired; a++) for (let b = -1; b <= 1 && !paired; b++) {
      for (const o of cells.get((cx + a) + ',' + (cz + b)) ?? []) if (o !== h && Math.hypot(o.x - h.x, o.z - h.z) < reach) { paired = true; break; }
    }
    if (!paired) continue;
    // +X of the hedge model lies along the street: (cos yaw, -sin yaw) in tile x/z
    const half = HEDGE_HALF * (h.len ?? 1) * toMerc;
    const dx = Math.cos(h.yaw) * half, dz = -Math.sin(h.yaw) * half;
    out.push(h.x - dx, h.z - dz, h.x + dx, h.z + dz);
  }
  return out;
}

/** the share of a tile round ours whose neighbour roads go into the bridge plan */
const CONTEXT_MARGIN = 0.5;

/** The neighbours' roads and railways in our tile frame: cut to their own squares and to a band round ours. */
function neighbourWays(neighbours: { dx: number; dy: number; vt: VectorTile }[], extent: number): Map<number, Way> {
  const out = new Map<number, Way>();
  const m = extent * CONTEXT_MARGIN;
  neighbours.forEach(({ dx, dy, vt }, n) => {
    const layer = vt.layers.transportation;
    if (!layer) return;
    const scale = extent / layer.extent;
    for (const [i, way] of transportWays(layer)) {
      const lines = way.lines
        .flatMap((line) => clipLineBox(line, 0, 0, layer.extent, layer.extent))
        .map((line) => line.map((p) => ({ x: (p.x + dx * layer.extent) * scale, y: (p.y + dy * layer.extent) * scale })))
        .flatMap((line) => clipLineBox(line, -m, -m, extent + m, extent + m));
      if (!lines.length) continue;
      const p = layer.feature(i).properties;
      const style = roadStyle(String(p.class ?? ''), String(p.subclass ?? ''), Number(p.ramp) === 1);
      const half = style ? (style.width < 1.5 ? style.width / 2 + 0.53 : roadDeckHalf(style)) : railKind(p)?.tram ? 2.1 : RAIL_DECK_HALF;
      out.set(1e7 * (n + 1) + i, { ...way, lines, half });
    }
  });
  return out;
}

/** a road's two copies (this tile's and the neighbour's) this far (m) apart at the seam are one road */
const SEAM_TOLERANCE_M = 2;

/**
 * Where a road crosses the tile's edge, each tile has its own copy of it, rounded to its own
 * grid and simplified its own way: the two can cross the seam up to a metre or so apart, a step
 * in the road. Returns, for a piece a→b of way `id` that crosses the edge once, the piece
 * turned to cross it at the point half way between the two copies' crossings (the neighbour
 * does the same: both meet there), its outside end carried on in the new direction. A road with
 * no copy across within `tolerance` (tile units) keeps its own crossing.
 */
export function seamJoins(ways: Map<number, Way>, extra: Map<number, Way> | undefined, extent: number, tolerance: number) {
  // the neighbours' crossings: their lines are cut at their own tile's box, so an end on our edge
  const kindOf = (way: Way) => (way.source ?? '').split(':')[0];
  const crossings: { edge: number; at: number; kind: string; source?: string }[] = [];
  const onEdge = (p: XY) => p.x === 0 ? 0 : p.x === extent ? 1 : p.y === 0 ? 2 : p.y === extent ? 3 : -1;
  for (const way of extra?.values() ?? []) for (const line of way.lines) for (const end of [line[0], line[line.length - 1]]) {
    const edge = onEdge(end);
    if (edge >= 0) crossings.push({ edge, at: edge < 2 ? end.y : end.x, kind: kindOf(way), source: way.source });
  }
  return (id: number, a: XY, b: XY): [number, number, number, number] => {
    const own: [number, number, number, number] = [a.x, a.y, b.x, b.y];
    // strictly inside; a point on the edge is where the line was cut at the seam (it runs on)
    const inside = (p: XY) => p.x > 0 && p.y > 0 && p.x < extent && p.y < extent;
    if (inside(a) === inside(b)) return own;
    const [p, q] = inside(a) ? [a, b] : [b, a]; // p inside, q on the edge or out
    // where p→q leaves the box, and on which edge
    let t = Infinity, edge = -1;
    for (const [e, num, den] of [[0, -p.x, q.x - p.x], [1, extent - p.x, q.x - p.x], [2, -p.y, q.y - p.y], [3, extent - p.y, q.y - p.y]] as [number, number, number][]) {
      if (den === 0) continue;
      const u = num / den;
      if (u > 0 && u <= 1 + 1e-9 && u < t) { t = u; edge = e; }
    }
    if (edge < 0) return own;
    const mx = p.x + (q.x - p.x) * t, my = p.y + (q.y - p.y) * t, at = edge < 2 ? my : mx;
    const way = ways.get(id), kind = way ? kindOf(way) : '';
    let best: number | null = null, gap = tolerance;
    for (const c of crossings) {
      if (c.edge !== edge || !kind || c.kind !== kind) continue;
      // the same road (by its id) wins over another of its kind just as close
      const d = Math.abs(c.at - at) - (c.source && c.source === way?.source ? tolerance : 0);
      if (d < gap) { gap = d; best = c.at; }
    }
    // carried on past the seam (the ribbon is cut along it): at least well past the road's width
    const reach = Math.max(Math.hypot(q.x - p.x, q.y - p.y), Math.hypot(mx - p.x, my - p.y) + extent / 32);
    if (best == null) {
      const len = Math.hypot(q.x - p.x, q.y - p.y) || 1;
      const ox = p.x + (q.x - p.x) / len * reach, oy = p.y + (q.y - p.y) / len * reach;
      return p === a ? [p.x, p.y, ox, oy] : [ox, oy, p.x, p.y];
    }
    const meet = (at + best) / 2;
    const jx = edge < 2 ? mx : meet, jy = edge < 2 ? meet : my;
    // from p through the meeting point, on as far as q was
    const dx = jx - p.x, dy = jy - p.y, len = Math.hypot(dx, dy);
    if (len < 1e-9) return own;
    const ox = p.x + dx / len * reach, oy = p.y + dy / len * reach;
    return p === a ? [p.x, p.y, ox, oy] : [ox, oy, p.x, p.y];
  };
}

function roadMesh(vt: VectorTile, span: number, grid: number, at: Surfaces, driveAt: Surfaces['driveAt'], bridges: number[], groundSurface: number[], deckSurface: number[], pitchLines: number[] = [], lawns: number[] = [], neighbours: { dx: number; dy: number; vt: VectorTile }[] = [], bed?: RoadBuilder, lite = false) {
  const towerSpots = new Set<string>();
  const masts: RailMast[] = [];
  const { groundAt: bedAt } = at;
  const builder = new RoadBuilder(driveAt, span / grid, grid);
  // the ground roads' casings and the paint: their own meshes, drawn near the camera only
  const edges = new RoadBuilder(driveAt, span / grid, grid);
  const marks = new RoadBuilder(driveAt, span / grid, grid);
  builder.surface = deckSurface;
  // white pitch markings, painted on the ground under the roads' ribbons
  const chalk = hex('#f4f4ee');
  for (let i = 0; i < pitchLines.length; i += 5) builder.segment(pitchLines[i], pitchLines[i + 1], pitchLines[i + 2], pitchLines[i + 3], 0.06 * at.toMerc, 0.04, chalk);
  // the lawn under hedges, under the roads (a ribbon over the ground, below every road)
  const lawn = hex('#a9cf92');
  for (let i = 0; i < lawns.length; i += 4) builder.segment(lawns[i], lawns[i + 1], lawns[i + 2], lawns[i + 3], LAWN_HALF * at.toMerc, 0.03, lawn);
  const layer = vt.layers.transportation;
  if (layer) {
    const k = span / layer.extent;
    const toMerc = at.toMerc;
    const ways = transportWays(layer);
    // points another line runs through (not ends): a road ending there meets it side-on (a T),
    // and a round cap there would stick out past a narrower crossing road as an "ear"
    const through = new Set<string>();
    for (const way of ways.values()) for (const line of way.lines) for (let n = 1; n + 1 < line.length; n++) through.add(line[n].x + ',' + line[n].y);
    // bridges, overpasses and their ramps, worked out once for rails and both road passes
    const extra = neighbours.length ? neighbourWays(neighbours, layer.extent) : undefined;
    const seam = seamJoins(ways, extra, layer.extent, SEAM_TOLERANCE_M * toMerc / k);
    /** a line point on the tile's edge: the line was cut there and runs on into the next tile */
    const onEdge = (q: XY) => (q.x === 0 || q.y === 0 || q.x === layer.extent || q.y === layer.extent) && q.x >= 0 && q.y >= 0 && q.x <= layer.extent && q.y <= layer.extent;
    // a map-only tile draws every road on the ground: no deck to solve
    const plan = lite ? new Map<number, Planned>() : planBridges(ways, layer.extent, span, at, extra);
    // a neighbour's deck that reaches our edge: not drawn here (its tile draws it), but the
    // car on our side of the edge drives on it
    if (extra) for (const [id, planned] of plan) {
      const half = extra.get(id)?.half;
      if (half != null) for (const deck of planned.decks) {
        pushDeck(bridges, deck, half * toMerc);
        const sections = deckSections(deck, half * toMerc, true);
        const lift = extra.get(id)?.rail ? 0.04 : 0.13;
        for (let n = 1; n < sections.length; n++) {
          const a = sections[n - 1], b = sections[n], pad = Math.max(a.half, b.half) * 2;
          if (Math.max(a.x, b.x) < -pad || Math.max(a.z, b.z) < -pad || Math.min(a.x, b.x) > span + pad || Math.min(a.z, b.z) > span + pad) continue;
          for (const [p, h] of [[a.left, a.h], [b.left, b.h], [b.right, b.h], [a.left, a.h], [b.right, b.h], [a.right, a.h]] as [Pt, number][]) deckSurface.push(p[0], h + lift, p[1]);
        }
      }
    }
    // the carriageways and tracks left on the ground near the decks: no pier stands on them
    // (a way far from every deck is not in the plan, and no pier comes near it)
    {
      const segments: number[] = [];
      for (const [i, planned] of plan) {
        const way = ways.get(i);
        if (!way || way.foot) continue;
        const p = layer.feature(i).properties;
        const style = roadStyle(String(p.class ?? ''), String(p.subclass ?? ''), Number(p.ramp) === 1);
        const reach = (style ? style.width / 2 : TRACK_HALF) * toMerc;
        for (const line of planned.rest) for (let j = 0; j + 1 < line.length; j++) segments.push(line[j].x * k, line[j].y * k, line[j + 1].x * k, line[j + 1].y * k, reach);
      }
      groundRoadGrids.set(plan, groundRoads(segments));
    }
    // bridges with an outline (man_made=bridge): one slab over all of it, its parapets and piers
    // and what carries it (bridgeSlabs.ts); the decks of its roads keep only their ribbons there
    let covered: SlabCover | undefined;
    if (!lite) {
      const outlines: BridgeOutline[] = [];
      readBridgeOutlines(layer, k, [0, 0], true, outlines);
      for (const { dx, dy, vt: near } of neighbours) {
        const other = near.layers.transportation;
        if (other) readBridgeOutlines(other, span / other.extent, [dx * span, dy * span], false, outlines);
      }
      if (outlines.some((o) => o.own)) {
        const planDecks: PlanDeck[] = [];
        for (const [id, planned] of plan) {
          const way = ways.get(id) ?? extra?.get(id);
          if (way) for (const deck of planned.decks) planDecks.push({ deck, bridge: way.bridge, level: way.level, rail: !!way.rail, foot: way.foot });
        }
        const ground = groundRoadGrids.get(plan);
        builder.surface = deckSurface;
        covered = buildBridgeSlabs(builder, outlines, planDecks, {
          span, toMerc, groundAt: bedAt, waterAt: at.waterAt,
          pierBlocked: (x, z, h) => deckPieceAt(plan, x, z, toMerc, (oh) => oh < h - 1) || !!ground?.blocked(x, z),
          deckAt: (x, z, h, skip) => deckPieceAt(plan, x, z, toMerc, (oh) => Math.abs(oh - h) < 0.6, skip),
        });
      }
    }
    railTracks(builder, layer, k, { ...at, driveAt }, bridges, ways, plan, masts, bed, covered);
    // every road deck piece with its edge, to find the decks that run side by side
    const roadPieces: RoadPiece[] = [];
    for (const [i, way] of ways) {
      // (a footway only on a bridge: a pavement beside its carriageway is part of it)
      if (way.rail || (way.foot && !way.bridge)) continue;
      const p = layer.feature(i).properties;
      const style = roadStyle(String(p.class ?? ''), String(p.subclass ?? ''), Number(p.ramp) === 1);
      if (!style || (style.width < 1.5 && !way.bridge)) continue;
      const edge = (style.width < 1.5 ? style.width / 2 + 0.53 : roadDeckHalf(style)) * toMerc;
      for (const deck of plan.get(i)?.decks ?? []) for (let n = 1; n < deck.pts.length; n++) {
        roadPieces.push({ id: i, ax: deck.pts[n - 1][0], az: deck.pts[n - 1][1], bx: deck.pts[n][0], bz: deck.pts[n][1], h: (deck.h[n - 1] + deck.h[n]) / 2, edge, bridge: way.bridge });
      }
    }
    const roadBeside = (deck: Deck, self: number, edge: number, bridge: boolean) => (n: number, sgn: number) => {
      const [ax, az] = deck.pts[n - 1], [bx, bz] = deck.pts[n];
      return besideRoad(roadPieces, self, ax, az, bx, bz, (deck.h[n - 1] + deck.h[n]) / 2, edge, sgn, toMerc, bridge);
    };
    // the drawn roads round their corners (the plan's lines stay as they are for the rest)
    const drawn = roundedRoadLines(ways, plan, toMerc / k);
    // casings first (lower), then fills, each a flat ribbon slightly above ground
    for (const pass of ['casing', 'fill'] as const) {
      for (const [i, way] of ways) {
        const p = layer.feature(i).properties;
        const style = roadStyle(String(p.class ?? ''), String(p.subclass ?? ''), Number(p.ramp) === 1);
        if (!style) continue;
        const half = (style.width / 2 + (pass === 'casing' ? 0.18 : 0)) * toMerc;
        // (a casing at its own road's level lay over a lower class's asphalt: where a main road
        // ended in a side street, its kerb line ran on across the street as an arc)
        const y = pass === 'fill' ? style.lift + 0.04 : ROAD_CASING_LIFT;
        const rgb = hex(pass === 'fill' ? style.fill : style.casing);
        // Round joins only where the line actually bends (or ends); straight runs
        // and gentle curves need none. Narrow paths get cheaper discs.
        const steps = style.width < 2 ? 6 : 8;
        const planned = plan.get(i);
        // a road bridge has a shoulder each side, out to the parapets: room to drive on it
        // without dropping off (footbridges keep a narrow edge)
        const edge = (style.width < 1.5 ? style.width / 2 + 0.53 : roadDeckHalf(style)) * toMerc;
        builder.surface = deckSurface;
        for (const deck of planned?.decks ?? []) {
          builder.captureSurface = false;
          if (pass === 'casing') {
            // the parapets stand just outside the shoulders, on a concrete edge; a deck alongside
            // (the bridge's other carriageway) is joined by one plate, no parapets between
            deckStructure(builder, deck, edge, toMerc, plan, i, style.width < 1.5 && !way.bridge ? { solid: true, covered } : { beside: roadBeside(deck, i, edge, way.bridge), plate: hex(style.fill), solid: !way.bridge, covered });
            // footbridges: stair towers where an end hangs in the air
            if (style.width < 1.5) stairTowers(builder, deck, toMerc, span, towerSpots, plan, covered);
            // the shoulders out to the parapets in the carriageway's own asphalt (one surface,
            // the casing reads as the edge line); round joins as smooth as the road's
            builder.captureSurface = true;
            deckRibbon(builder, deck, edge, 0.13, hex(style.fill), steps, true);
            if (style.width >= 1.5) forkCaps(builder, deck, plan, hex(style.fill), way.bridge);
          } else pushDeck(bridges, deck, edge);
          builder.captureSurface = pass === 'fill';
          deckRibbon(builder, deck, half, pass === 'fill' ? 0.18 : 0.14, rgb, steps);
        }
        builder.surface = groundSurface;
        builder.captureSurface = pass === 'fill';
        // footpaths on the ground: the fill alone — a casing round a path a metre wide
        // was a second ribbon (and a fifth of the road triangles) for a hairline edge
        if (pass === 'casing' && style.width < 1.5) continue;
        // a map-only tile is never near enough for its casings to be shown (WorldTiles ROAD_DETAIL)
        if (pass === 'casing' && lite) continue;
        // nor for the joins of its footpaths: a notch in a path a metre wide, a kilometre off
        const joins = !(lite && style.width < 1.5);
        const out = pass === 'casing' ? edges : builder;
        for (const line of drawn.get(i) ?? planned?.rest ?? way.lines) {
          for (let j = 0; j + 1 < line.length; j++) {
            const c = clipSegment(line[j].x, line[j].y, line[j + 1].x, line[j + 1].y, layer.extent);
            if (!c) continue;
            const [ax, az, bx, bz] = [c[0] * k, c[1] * k, c[2] * k, c[3] * k];
            const ha = driveAt(ax, az), hb = driveAt(bx, bz);
            // ribbon always follows the drive surface — no per-span artificial decks
            // (those floated as disconnected sticks at mismatched heights)
            builder.groundAt = driveAt;
            if (pass === 'fill') {
              const midX = (ax + bx) / 2, midZ = (az + bz) / 2;
              // causeway / water shelf: register a deck so the car doesn't fall into the bath
              if (driveAt(midX, midZ) - bedAt(midX, midZ) > 0.05) {
                bridges.push(ax, az, bx, bz, half, ha, hb);
              }
            }
            if (c[0] !== line[j].x || c[1] !== line[j].y || c[2] !== line[j + 1].x || c[3] !== line[j + 1].y || onEdge(line[j]) || onEdge(line[j + 1])) {
              // it runs on into the next tile: the whole piece, cut along the seam, so its
              // end there is the seam itself (a cut across the road left a step at a slant);
              // through the point both tiles agree on, where the neighbour has the same road
              let [sx, sy, ex, ey] = seam(i, line[j], line[j + 1]);
              // a road meeting the seam at a slant from a bend close to it: the piece from the bend is
              // short, and its square start left part of the road's width at the seam uncovered.
              // Start it further back, so its strip spans the seam across the road's whole width
              const into = (q: number) => q > 0 && q < layer.extent;
              const fromStart = into(sx) && into(sy), len = Math.hypot(ex - sx, ey - sy);
              if (len > 1e-9) {
                const ux = (ex - sx) / len, uy = (ey - sy) / len;
                const [ox, oy] = fromStart ? [ex, ey] : [sx, sy];
                // the edge it leaves by: across x or across y
                const sin = Math.max(0.05, ox < 0 || ox > layer.extent ? Math.abs(ux) : Math.abs(uy));
                const halfUnits = half / k, back = Math.min(3 * halfUnits, halfUnits * Math.sqrt(1 - Math.min(1, sin * sin)) / sin);
                if (fromStart) { sx -= ux * back; sy -= uy * back; } else { ex += ux * back; ey += uy * back; }
              }
              out.edgeClip = true;
              out.segment(sx * k, sy * k, ex * k, ey * k, half, y, rgb);
              out.edgeClip = false;
            } else out.segment(ax, az, bx, bz, half, y, rgb);
            const startsHere = c[0] === line[j].x && c[1] === line[j].y;
            if (!startsHere || !joins) continue;
            if (j === 0) {
              if (!through.has(line[0].x + ',' + line[0].y) && !onEdge(line[0])) out.cap(ax, az, (line[0].x - line[1].x) * k, (line[0].y - line[1].y) * k, half, y, rgb, steps);
              continue;
            }
            const prev = line[j - 1], q = line[j], r = line[j + 1];
            const ux = q.x - prev.x, uy = q.y - prev.y, vx = r.x - q.x, vy = r.y - q.y;
            const cos = (ux * vx + uy * vy) / ((Math.hypot(ux, uy) * Math.hypot(vx, vy)) || 1);
            // round join for anything but a near-straight run — bevel alone left slits at bends
            // (beside a stub of an end piece, shorter than the road is wide, the whole disc: such an
            // end may have no cap — it meets another road — and nothing else covers the rest)
            const stub = (j === 1 && Math.hypot(ux, uy) * k < half) || (j + 2 === line.length && Math.hypot(vx, vy) * k < half);
            if (cos < 0.985 && stub) out.disc(ax, az, half, y, rgb, steps);
            else if (cos < 0.985) out.join(ax, az, ux * k, uy * k, vx * k, vy * k, half, y, rgb, steps);
            else if (cos < 0.99999) out.bevel(ax, az, ux, uy, vx, vy, half, y, rgb);
          }
          const last = line.length - 1;
          if (last > 0 && joins) {
            const e = line[last];
            // (an end on the tile's edge is where the line was cut: it runs on, no cap)
            if (e.x > 0 && e.y > 0 && e.x < layer.extent && e.y < layer.extent && !through.has(e.x + ',' + e.y)) out.cap(e.x * k, e.y * k, (e.x - line[last - 1].x) * k, (e.y - line[last - 1].y) * k, half, y, rgb, steps);
          }
        }
        builder.groundAt = driveAt;
        builder.captureSurface = false;
      }
    }
    // (the paint, like the casings, is shown near the camera only: a map-only tile has none)
    if (!lite) {
      laneMarkings(marks, layer, ways, drawn, plan, k, toMerc, driveAt, seam);
      zebraCrossings(marks, layer, ways, drawn, k, toMerc, driveAt);
    }
  }
  return { roads: meshOf(builder), edges: meshOf(edges), marks: meshOf(marks), masts, bridgeSolids: Float32Array.from(builder.bridgeSolids) };
}

/**
 * Road lines with their corners rounded for drawing: every bend sharper than ~12° is cut
 * by up to 8 m (a third of the shorter arm) on each side and filled with a short arc.
 * Points other lines share (junctions, joins) stay put, so roads still meet.
 * `unitsPerMeter`: tile units in a metre.
 */
function roundedRoadLines(ways: Map<number, Way>, plan: Map<number, Planned>, unitsPerMeter: number) {
  const uses = new Map<string, number>();
  const note = (q: XY) => { const key = q.x + ',' + q.y; uses.set(key, (uses.get(key) ?? 0) + 1); };
  for (const way of ways.values()) for (const line of way.lines) for (const q of line) note(q);
  const fixed = (q: XY) => (uses.get(q.x + ',' + q.y) ?? 0) > 1;
  const cutMax = 8 * unitsPerMeter;
  const out = new Map<number, XY[][]>();
  for (const [i, way] of ways) {
    if (way.foot) continue;
    const lines = plan.get(i)?.rest ?? way.lines;
    out.set(i, lines.map((line) => {
      if (line.length < 3) return line;
      const result: XY[] = [line[0]];
      for (let n = 1; n + 1 < line.length; n++) {
        const p = line[n - 1], q = line[n], r = line[n + 1];
        const ux = q.x - p.x, uy = q.y - p.y, vx = r.x - q.x, vy = r.y - q.y;
        const lu = Math.hypot(ux, uy), lv = Math.hypot(vx, vy);
        const cos = lu && lv ? (ux * vx + uy * vy) / (lu * lv) : 1;
        if (fixed(q) || cos > 0.978 || !lu || !lv) { result.push(q); continue; }
        // cut back along both arms and run a quadratic arc through the corner
        const cut = Math.min(cutMax, lu / 3, lv / 3);
        const a = { x: q.x - ux / lu * cut, y: q.y - uy / lu * cut };
        const b = { x: q.x + vx / lv * cut, y: q.y + vy / lv * cut };
        const steps = cos < 0.5 ? 5 : 3;
        for (let t = 0; t <= steps; t++) {
          const f = t / steps, g = 1 - f;
          result.push({ x: g * g * a.x + 2 * g * f * q.x + f * f * b.x, y: g * g * a.y + 2 * g * f * q.y + f * f * b.y });
        }
      }
      result.push(line[line.length - 1]);
      return result;
    }));
  }
  return out;
}

/**
 * Painted lines on the asphalt, by the kind of road: a motorway a dashed lane line and solid
 * edges, a trunk or primary road a solid centre line and edges, secondary / tertiary a dashed
 * centre line, a minor street a sparse thin dash, on the ground and on bridge decks alike.
 * Lanes, tracks, ramps and paths stay plain; the paint stops 7 m short of a junction so lines do not cross it. Flat strips
 * in the one road mesh — no extra draw calls.
 */
function laneMarkings(builder: RoadBuilder, layer: VectorTile['layers'][string], ways: Map<number, Way>, drawn: Map<number, XY[][]>, plan: Map<number, Planned>, k: number, toMerc: number, driveAt: (x: number, z: number) => number, seam?: ReturnType<typeof seamJoins>) {
  // junctions: points where three or more arms of drivable roads meet
  const arms = new Map<string, number>();
  for (const [i, way] of ways) {
    if (way.foot) continue;
    const p = layer.feature(i).properties;
    if (!roadStyle(String(p.class ?? ''), String(p.subclass ?? ''), Number(p.ramp) === 1)) continue;
    for (const line of way.lines) {
      for (let n = 0; n < line.length; n++) {
        const key = line[n].x + ',' + line[n].y;
        arms.set(key, (arms.get(key) ?? 0) + (n === 0 || n === line.length - 1 ? 1 : 2));
      }
    }
  }
  // junctions in a grid of clearR cells: a lookup touches the 3×3 cells round the point
  const clearR = 7 * toMerc;
  const cells = new Map<string, { x: number; z: number }[]>();
  for (const [key, count] of arms) {
    if (count < 3) continue;
    const [x, y] = key.split(',').map(Number);
    const j = { x: x * k, z: y * k };
    const cell = `${Math.floor(j.x / clearR)},${Math.floor(j.z / clearR)}`;
    const list = cells.get(cell);
    if (list) list.push(j); else cells.set(cell, [j]);
  }
  const nearJunction = (x: number, z: number) => {
    const cx = Math.floor(x / clearR), cz = Math.floor(z / clearR);
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
      for (const j of cells.get(`${cx + dx},${cz + dz}`) ?? []) if (Math.hypot(j.x - x, j.z - z) < clearR) return true;
    }
    return false;
  };
  // every ground carriageway's pieces, by cell: paint lying on another road's asphalt (a ramp
  // merging in, a carriageway splitting off) is cut there, so lines never run across each other
  const ribbonCell = 16 * toMerc;
  const ribbons = new Map<string, { id: number; ax: number; az: number; bx: number; bz: number; half: number }[]>();
  for (const [i, way] of ways) {
    if (way.foot) continue;
    const p = layer.feature(i).properties;
    const style = roadStyle(String(p.class ?? ''), String(p.subclass ?? ''), Number(p.ramp) === 1);
    if (!style || style.width < 2) continue;
    const half = style.width / 2 * toMerc;
    for (const line of drawn.get(i) ?? plan.get(i)?.rest ?? way.lines) for (let j = 0; j + 1 < line.length; j++) {
      const piece = { id: i, ax: line[j].x * k, az: line[j].y * k, bx: line[j + 1].x * k, bz: line[j + 1].y * k, half };
      for (let cx = Math.floor((Math.min(piece.ax, piece.bx) - half) / ribbonCell); cx <= Math.floor((Math.max(piece.ax, piece.bx) + half) / ribbonCell); cx++) {
        for (let cz = Math.floor((Math.min(piece.az, piece.bz) - half) / ribbonCell); cz <= Math.floor((Math.max(piece.az, piece.bz) + half) / ribbonCell); cz++) {
          const key = `${cx},${cz}`, list = ribbons.get(key);
          if (list) list.push(piece); else ribbons.set(key, [piece]);
        }
      }
    }
  }
  const onOtherRoad = (self: number, x: number, z: number) => {
    for (const r of ribbons.get(`${Math.floor(x / ribbonCell)},${Math.floor(z / ribbonCell)}`) ?? []) {
      if (r.id === self) continue;
      const dx = r.bx - r.ax, dz = r.bz - r.az, len2 = dx * dx + dz * dz;
      if (len2 < 1e-12) continue;
      const u = ((x - r.ax) * dx + (z - r.az) * dz) / len2;
      // inside the piece, not past its end: a road that carries on from ours does not cut it
      if (u <= 0 || u >= 1) continue;
      if (Math.hypot(x - r.ax - u * dx, z - r.az - u * dz) < r.half - 0.1 * toMerc) return true;
    }
    return false;
  };
  const paint = hex('#e8e6dc');
  builder.groundAt = driveAt;
  const span = layer.extent * k;
  for (const [i, way] of ways) {
    if (way.foot) continue;
    const p = layer.feature(i).properties;
    const cls = String(p.class ?? '');
    if (Number(p.ramp) === 1 || p.brunnel === 'tunnel') continue;
    const style = roadStyle(cls, String(p.subclass ?? ''), false);
    if (!style) continue;
    // centre: [half width, dash, gap] (gap 0 = solid); edges solid on the big roads
    const motorway = cls === 'motorway';
    const main = cls === 'trunk' || cls === 'primary';
    const centre: [number, number, number] | null = motorway ? [0.07, 3, 6]
      : main ? [0.07, 1, 0]
        : cls === 'secondary' || cls === 'tertiary' ? [0.065, 3, 5]
          : cls === 'minor' ? [0.05, 2, 6] : null;
    if (!centre) continue;
    const edge = motorway || main ? style.width / 2 - 0.35 : null;
    const y = style.lift + 0.05;
    /** a strip of paint, in ≤ 1 m bits, leaving out the bits on another road's asphalt */
    const strip = (self: number, sx: number, sz: number, ex: number, ez: number, w: number) => {
      const count = Math.max(1, Math.ceil(Math.hypot(ex - sx, ez - sz) / toMerc));
      let from = -1;
      for (let q = 0; q <= count; q++) {
        const on = q < count && !onOtherRoad(self, sx + (ex - sx) * (q + 0.5) / count, sz + (ez - sz) * (q + 0.5) / count);
        if (on && from < 0) from = q;
        if (!on && from >= 0) {
          builder.segment(sx + (ex - sx) * from / count, sz + (ez - sz) * from / count, sx + (ex - sx) * q / count, sz + (ez - sz) * q / count, w, y, paint);
          from = -1;
        }
      }
    };
    // the same paint on the road's decks (its bridge, its raised stretches), at the deck's height:
    // a centre line does not stop where the road goes up onto a bridge
    for (const deck of plan.get(i)?.decks ?? []) {
      const [half, dash, gap] = centre;
      const period = dash + gap;
      let phase = 0;
      const lay = (ax: number, az: number, ah: number, bx: number, bz: number, bh: number, nx: number, nz: number, w: number) => {
        // inside this tile only: the neighbour paints its own side
        const mx = (ax + bx) / 2, mz = (az + bz) / 2;
        if (mx < 0 || mz < 0 || mx > span || mz > span) return;
        const top = 0.18 + 0.03;
        builder.quad([[ax + nx * w, az + nz * w, ah, top], [bx + nx * w, bz + nz * w, bh, top], [bx - nx * w, bz - nz * w, bh, top], [ax - nx * w, az - nz * w, ah, top]], paint, 'up');
      };
      for (let n = 1; n < deck.pts.length; n++) {
        const [ax, az] = deck.pts[n - 1], [bx, bz] = deck.pts[n], ha = deck.h[n - 1], hb = deck.h[n];
        const len = Math.hypot(bx - ax, bz - az);
        if (len < 1e-9) continue;
        const ux = (bx - ax) / len, uz = (bz - az) / len, nx = -uz, nz = ux;
        const lenM = len / toMerc;
        let s0 = 0;
        while (s0 < lenM) {
          let e: number, on: boolean;
          if (!gap) { e = Math.min(lenM, s0 + 3); on = true; }
          else { const at = (phase + s0) % period; on = at < dash; e = Math.min(lenM, s0 + (on ? dash - at : period - at)); }
          if (e - s0 > 0.2) {
            const sx = ax + ux * s0 * toMerc, sz = az + uz * s0 * toMerc, ex = ax + ux * e * toMerc, ez = az + uz * e * toMerc;
            const sh = ha + (hb - ha) * s0 / lenM, eh = ha + (hb - ha) * e / lenM;
            if (on) lay(sx, sz, sh, ex, ez, eh, nx, nz, half * toMerc);
            if (edge) for (const side of [-1, 1]) {
              const ox = nx * edge * side * toMerc, oz = nz * edge * side * toMerc;
              lay(sx + ox, sz + oz, sh, ex + ox, ez + oz, eh, nx, nz, 0.06 * toMerc);
            }
          }
          s0 = e;
        }
        phase = (phase + lenM) % (period || 1);
      }
    }
    for (const line of drawn.get(i) ?? plan.get(i)?.rest ?? way.lines) {
      let phase = 0; // metres into the dash pattern, carried along the line
      for (let j = 0; j + 1 < line.length; j++) {
        // a piece running on into the next tile goes through the point both tiles agree on (as its ribbon)
        const own = seam ? seam(i, line[j], line[j + 1]) : [line[j].x, line[j].y, line[j + 1].x, line[j + 1].y];
        const c = clipSegment(own[0], own[1], own[2], own[3], layer.extent);
        if (!c) continue;
        const [ax, az, bx, bz] = [c[0] * k, c[1] * k, c[2] * k, c[3] * k];
        const len = Math.hypot(bx - ax, bz - az);
        if (len < 1e-9) continue;
        const ux = (bx - ax) / len, uz = (bz - az) / len, nx = -uz, nz = ux;
        const lenM = len / toMerc;
        // the paint in pieces of ≤ 3 m so each can stop short of a junction
        const [half, dash, gap] = centre;
        const period = dash + gap;
        let s = 0;
        while (s < lenM) {
          let e: number, on: boolean;
          if (!gap) { e = Math.min(lenM, s + 3); on = true; }
          else {
            const at = (phase + s) % period;
            on = at < dash;
            e = Math.min(lenM, s + (on ? dash - at : period - at));
          }
          if (on && e - s > 0.2) {
            const sx = ax + ux * s * toMerc, sz = az + uz * s * toMerc;
            const ex = ax + ux * e * toMerc, ez = az + uz * e * toMerc;
            if (!nearJunction((sx + ex) / 2, (sz + ez) / 2)) {
              strip(i, sx, sz, ex, ez, half * toMerc);
              if (edge) {
                for (const side of [-1, 1]) {
                  const ox = nx * edge * side * toMerc, oz = nz * edge * side * toMerc;
                  // edges are solid: under a dashed centre line they fill the gaps too
                  strip(i, sx + ox, sz + oz, ex + ox, ez + oz, 0.06 * toMerc);
                }
              }
            }
          }
          if (!on && edge && e - s > 0.2) {
            const sx = ax + ux * s * toMerc, sz = az + uz * s * toMerc;
            const ex = ax + ux * e * toMerc, ez = az + uz * e * toMerc;
            if (!nearJunction((sx + ex) / 2, (sz + ez) / 2)) {
              for (const side of [-1, 1]) {
                const ox = nx * edge * side * toMerc, oz = nz * edge * side * toMerc;
                strip(i, sx + ox, sz + oz, ex + ox, ez + oz, 0.06 * toMerc);
              }
            }
          }
          s = e;
        }
        phase = (phase + lenM) % (period || 1);
      }
    }
  }
}

/** streets that get zebra crossings at their junctions (not motorways, not lanes and tracks) */
const ZEBRA_CLASSES = /^(primary|secondary|tertiary|minor)$/;

/** Only infer crossings at simple T or four-way junctions with near-right angles. */
export function isZebraJunction(arms: readonly { dx: number; dy: number }[]) {
  if (arms.length !== 3 && arms.length !== 4) return false;
  const tolerance = 20 * Math.PI / 180;
  const across = Math.sin(tolerance), opposite = -Math.cos(tolerance);
  for (let i = 0; i < arms.length; i++) for (let j = i + 1; j < arms.length; j++) {
    const dot = arms[i].dx * arms[j].dx + arms[i].dy * arms[j].dy;
    if (dot > opposite && Math.abs(dot) > across) return false;
  }
  return true;
}

/**
 * The map data has no crossings at this zoom. Infer them on straight approaches
 * to simple junctions, using the same rounded road lines as the pavement.
 */
function zebraCrossings(builder: RoadBuilder, layer: VectorTile['layers'][string], ways: Map<number, Way>, drawn: Map<number, XY[][]>, k: number, toMerc: number, driveAt: (x: number, z: number) => number) {
  type Arm = { x: number; y: number; dx: number; dy: number; len: number; half: number; lift: number; end: string };
  const nodes = new Map<string, Arm[]>();
  for (const [i, way] of ways) {
    if (way.bridge || way.foot) continue;
    const p = layer.feature(i).properties;
    const cls = String(p.class ?? '');
    if (!ZEBRA_CLASSES.test(cls) || p.brunnel === 'tunnel') continue;
    const style = roadStyle(cls, String(p.subclass ?? ''), Number(p.ramp) === 1);
    if (!style) continue;
    const keyOf = (q: XY) => `${q.x},${q.y},${way.level}`;
    for (const line of drawn.get(i) ?? way.lines) for (let n = 0; n < line.length; n++) {
      const q = line[n];
      if (q.x <= 0 || q.y <= 0 || q.x >= layer.extent || q.y >= layer.extent) continue;
      const key = keyOf(q);
      const list = nodes.get(key) ?? [];
      // the arms leaving this point: back along the line and on along it
      for (const o of [line[n - 1], line[n + 1]]) {
        if (!o) continue;
        const dx = o.x - q.x, dy = o.y - q.y, len = Math.hypot(dx, dy);
        if (len > 0) list.push({ x: q.x, y: q.y, dx: dx / len, dy: dy / len, len: len * k, half: style.width / 2, lift: style.lift, end: keyOf(o) });
      }
      nodes.set(key, list);
    }
  }
  const white = hex('#f2f1ea');
  const stripe = 0.25 * toMerc, run = 1.5 * toMerc;
  const setbacks = new Map<string, number>();
  for (const [key, arms] of nodes) {
    if (isZebraJunction(arms)) setbacks.set(key, (Math.max(...arms.map(a => a.half)) + 2.6) * toMerc);
  }
  for (const [key, back] of setbacks) {
    const arms = nodes.get(key)!;
    for (const arm of arms) {
      if (arm.len < back + run * 1.5) continue;
      const otherBack = setbacks.get(arm.end);
      if (otherBack !== undefined && arm.len < back + otherBack + 2 * run + toMerc) continue;
      const count = Math.max(2, Math.floor(arm.half * 2 * 0.86));
      const paintHalf = (count - 1) / 2 * toMerc + stripe;
      const overlapsRoad = arms.some(other => {
        if (other === arm) return false;
        const dot = arm.dx * other.dx + arm.dy * other.dy;
        if (dot < -0.5) return false; // the opposite approach lies behind the junction
        const cross = Math.abs(arm.dx * other.dy - arm.dy * other.dx);
        const clearance = (back - run) * cross - paintHalf * Math.abs(dot);
        return clearance < (other.half + 0.2) * toMerc;
      });
      if (overlapsRoad) continue;
      const cx = arm.x * k + arm.dx * back, cz = arm.y * k + arm.dy * back;
      const px = -arm.dy, pz = arm.dx; // across the road
      builder.groundAt = driveAt;
      for (let s = 0; s < count; s++) {
        const off = (s - (count - 1) / 2) * 1.0 * toMerc;
        const sx = cx + px * off, sz = cz + pz * off;
        builder.segment(sx - arm.dx * run, sz - arm.dy * run, sx + arm.dx * run, sz + arm.dy * run, stripe, arm.lift + 0.055, white);
      }
    }
  }
}

// ---- assembly --------------------------------------------------------------

export function buildWorldTile(buffer: ArrayBuffer, tile: TileId, options: WorldBuildOptions): WorldTileData {
  const span = tileSpan(tile.z);
  const corner = tileCorner(tile);
  const metersScale = Math.cos(latFromMercator(corner[1] - span / 2) * Math.PI / 180);
  const vt = new VectorTile(new PbfReader(buffer));
  // roads through buildings are streets at ground level, not tunnels (here and in the tiles around)
  const tileMeters = 40_075_016.686 * metersScale / 2 ** tile.z;
  openBuildingPassages(vt, tileMeters);
  const dem = options.dem;
  // vector ground; everything placed on it follows the (water-carved) terrain mesh
  const ground = buildGround(vt, span, options.grid, dem, metersScale, false, corner);
  const around = (options.neighbours ?? []).flatMap(({ dx, dy, buffer: b, dem }) => {
    try {
      if (!b.byteLength) return [];
      const near = new VectorTile(new PbfReader(new Uint8Array(b)));
      openBuildingPassages(near, tileMeters);
      return [{ dx, dy, dem, vt: near }];
    } catch { return []; }
  });
  const terrainAt = roadTerrain(ground, dem, around, span, options.grid, metersScale);
  const groundAt = (x: number, z: number) => {
    const { ground: g, u, v } = terrainAt(x, z);
    return gridGround(g.heights, options.grid, u, v);
  };
  // Only submerged pavement needs water clearance. The same polygon also
  // sets the bank cut; nearby terraces can be metres below a perched pond.
  const ROAD_CLEAR = 0.18;
  const roadHeight = (sample: GroundHeights, u: number, v: number) => {
    const drawn = gridGround(sample.driveHeights, options.grid, u, v);
    const water = waterLevelIn(sample.waterAreas, u * span, v * span);
    if (water == null) return drawn;
    const bed = gridGround(sample.heights, options.grid, u, v);
    return bed < water - 0.5 ? Math.max(drawn, water + ROAD_CLEAR) : drawn;
  };
  const driveAt = (x: number, z: number) => {
    const { ground: sample, u, v } = terrainAt(x, z);
    return roadHeight(sample, u, v);
  };
  // Draped triangles are cut along this tile's terrain grid. Every vertex
  // in a clipped triangle, including those on the shared edge, uses that grid.
  const pavementAt = (x: number, z: number) => roadHeight(ground, x / span, z / span);
  const waterAt = (x: number, z: number) => {
    const { ground: g, u, v } = terrainAt(x, z);
    return waterLevelIn(g.waterAreas, u * span, v * span);
  };
  const bridgeList: number[] = [];
  const groundSurface: number[] = [];
  const deckSurface: number[] = [];
  // statues, fountains, bus shelters, pitch lines and goals
  // a map-only tile has no benches, shelters or pitch lines (nobody stands next to them)
  const furniture = options.lite ? emptyFurniture() : streetFurniture(vt, span, metersScale);
  const features: Record<string, GeoFeature[]> = {};
  for (const name of GAMEPLAY_LAYERS) {
    const layer = vt.layers[name];
    const list: GeoFeature[] = [];
    if (layer) for (let i = 0; i < layer.length; i++) list.push(layer.feature(i).toGeoJSON(tile.x, tile.y, tile.z) as unknown as GeoFeature);
    features[name] = list;
  }
  // the planted streets, once: the trees and hedges for the vegetation, and the strip of
  // lawn a hedge stands on for the road mesh
  const streets = planStreets(corner, span, metersScale, features as unknown as Record<string, MapFeature[]>, furniture.shelters);
  // the tiles around: their roads go into the bridge plan (an unreadable one is left out)
  // the railway beds and sleepers go into their own small textured mesh
  const railBed = new RoadBuilder(pavementAt, span / options.grid, options.grid, true);
  const { roads, edges: roadEdges, marks: roadMarks, masts, bridgeSolids } = roadMesh(vt, span, options.grid, { driveAt, groundAt, waterAt, toMerc: 1 / metersScale }, pavementAt, bridgeList, groundSurface, deckSurface, furniture.lines, options.lite ? [] : hedgeLawns(streets.plants, 1 / metersScale), around, railBed, options.lite === true);
  const rails = meshOf(railBed);
  // streams sit on the water surface — following the carved bed made torn blue ribbons
  const streamAt = (x: number, z: number) => {
    const g = groundAt(x, z);
    const water = gridWaterLevel(ground.waterLevel, options.grid, x / span, z / span);
    return water == null ? g : Math.max(g, water + 0.04);
  };
  const streams = streamMesh(vt, span, metersScale, streamAt, options.grid);
  const bridges = new Float32Array(bridgeList);
  const pavement = new Float32Array(groundSurface.length + deckSurface.length);
  pavement.set(groundSurface);
  pavement.set(deckSurface, groundSurface.length);
  const roadSurface = buildRoadSurface(pavement, groundSurface.length);
  // on a bridge / causeway the surface is the deck
  const surfaceAt = (x: number, z: number) => Math.max(groundAt(x, z), surfaceHeight(roadSurface, x, z) ?? -Infinity);

  return {
    tile,
    corner,
    metersScale,
    dem,
    ground,
    bridges,
    bridgeSolids,
    roadSurface,
    roads,
    roadEdges,
    roadMarks,
    lite: options.lite === true,
    rails,
    streams,
    buildings: buildTile(vt, tile, {
      buildingAssemblies: options.buildingAssemblies,
      chunks: options.chunks,
      windows: false,
      dem,
      // same height field as the visible ground mesh — keeps feet on the plaza
      terrain: { heights: ground.heights, shoreHeights: ground.driveHeights, grid: options.grid },
      inset: options.inset,
      legacyColors: true,
      detailed: { region: options.region },
      // no houses punching through overpasses — short sheds under the deck may stay
      onElevatedBridge: (x, z, crest, foot, top) => {
        const deck = surfaceHeight(roadSurface, x, z);
        if (deck == null || deck - crest < 1.8) return false;
        const underside = deck - 1;
        return foot < deck + 1.2 && top > underside;
      },
    }),
    vegetation: buildVegetation(corner, span, metersScale, { ...features, airfields: airfieldAreas(vt, tile) } as unknown as Record<string, MapFeature[]>, surfaceAt, furniture, streets, masts),
    // the game's points of interest decoded here too: on the main thread every tile's PBF was
    // parsed again for them (thousands of POIs a tile in a big city), in one frame
    features: packSent({ ...features, poi: gameplayPois(vt, tile), aerodrome_label: layerFeatures(vt, 'aerodrome_label', tile) }),
    layers: Object.keys(vt.layers),
    raw: buffer,
  };
}

/** The layers sent to the main thread, packed; all but the buildings. */
function packSent(layers: Record<string, GeoFeature[]>): Record<string, PackedLayer> {
  const out: Record<string, PackedLayer> = {};
  for (const [name, list] of Object.entries(layers)) if (name !== 'building') out[name] = packLayer(list);
  return out;
}

function layerFeatures(vt: VectorTile, name: string, tile: TileId): GeoFeature[] {
  const layer = vt.layers[name];
  const out: GeoFeature[] = [];
  if (layer) for (let i = 0; i < layer.length; i++) out.push(layer.feature(i).toGeoJSON(tile.x, tile.y, tile.z) as unknown as GeoFeature);
  return out;
}

/** POI classes the game reads (game/poi.ts, Travel.ts hubs, Places parking): stations, shops, civic, hubs, landmarks. */
const GAME_POI_CLASS = new Set(['parking', 'fuel', 'car', 'bank', 'police', 'prison', 'town_hall', 'courthouse', 'hospital', 'bus', 'lodging', 'hotel', 'museum', 'ferry_terminal', 'harbor', 'railway']);
const GAME_POI_SUBCLASS = new Set(['parking', 'bank', 'police', 'prison', 'courthouse', 'hospital', 'clinic', 'car_repair', 'hotel', 'motel', 'hostel', 'museum', 'ferry_terminal', 'station', 'bus_stop']);
/** the names poi.ts may show; the dozens of other name:xx tags stay behind */
const GAME_POI_NAMES = new Set(['name', 'name:en', 'name:ru', 'name:pt']);

/** Only the POIs gameplay uses, with only the names it shows (the rest was copied for nothing). */
export function gameplayPois(vt: VectorTile, tile: TileId): GeoFeature[] {
  const layer = vt.layers.poi;
  const out: GeoFeature[] = [];
  if (!layer) return out;
  for (let i = 0; i < layer.length; i++) {
    const feature = layer.feature(i);
    const p = feature.properties;
    if (!GAME_POI_CLASS.has(String(p.class ?? '')) && !GAME_POI_SUBCLASS.has(String(p.subclass ?? ''))) continue;
    const geo = feature.toGeoJSON(tile.x, tile.y, tile.z) as unknown as GeoFeature;
    const properties: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(p)) if (!key.startsWith('name') || GAME_POI_NAMES.has(key)) properties[key] = value;
    geo.properties = properties;
    out.push(geo);
  }
  return out;
}

/** The airfields' ground (the field itself, its aprons): paved, nothing grows there. */
function airfieldAreas(vt: VectorTile, tile: { x: number; y: number; z: number }): GeoFeature[] {
  const layer = vt.layers.aeroway;
  const out: GeoFeature[] = [];
  if (layer) for (let i = 0; i < layer.length; i++) {
    const feature = layer.feature(i);
    if (feature.type !== 3 || !/^(aerodrome|apron)$/.test(String(feature.properties.class ?? ''))) continue;
    out.push(feature.toGeoJSON(tile.x, tile.y, tile.z) as unknown as GeoFeature);
  }
  return out;
}

export function worldTransferables(data: WorldTileData): ArrayBuffer[] {
  const out = [...buildingTransferables(data.buildings), ...vegetationTransferables(data.vegetation)];
  out.push(...groundTransferables(data.ground), data.bridges.buffer as ArrayBuffer);
  out.push(data.bridgeSolids.buffer as ArrayBuffer);
  out.push(data.roadSurface.triangles.buffer as ArrayBuffer, data.roadSurface.offsets.buffer as ArrayBuffer, data.roadSurface.entries.buffer as ArrayBuffer);
  for (const mesh of [data.roads, data.roadEdges, data.roadMarks, data.rails, data.streams]) {
    out.push(mesh.positions.buffer as ArrayBuffer, mesh.ground.buffer as ArrayBuffer, mesh.index.buffer as ArrayBuffer);
    if (mesh.colors) out.push(mesh.colors.buffer as ArrayBuffer);
    if (mesh.uvs) out.push(mesh.uvs.buffer as ArrayBuffer);
  }
  if (data.dem) out.push(data.dem.buffer as ArrayBuffer);
  for (const layer of Object.values(data.features)) out.push(...packedTransferables(layer));
  out.push(data.raw);
  return out;
}
