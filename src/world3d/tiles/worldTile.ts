// Everything one z14 tile contributes to the world, built off the main thread:
// terrain mesh, a ground raster (landuse / landcover / park / water), road
// ribbons draped on the same DEM, far-building chunks and GeoJSON features for
// gameplay. Raw PBF bytes are kept too, so any other layer (poi, housenumber,
// place, mountain_peak, names…) can be decoded later for visualisation.

import { gridGround } from './gridGround.ts';
import { classifyRings, type VectorTile, type VectorTileFeature } from '@mapbox/vector-tile';
import earcut from 'earcut';
import { buildTile, FLOOR } from './buildTile.ts';
import { houseTransferables, packHouses, type HouseTile } from './housePack.ts';
import { stationCovers } from './buildingForm.ts';
import { foundationHeight, type BuildingAssembly } from './buildingAssembly.ts';
import { clipHalf, clipSegment, groundTransferables, waterLevelIn, type GroundData, type GroundHeights } from './groundVector.ts';
import { roadTerrain } from './roadTerrain.ts';
import { surfaceMetadata, surfaceIndexType, type SurfaceBounds, type SurfaceCells } from './surfaceGeometry.ts';

type Pt = [number, number];
import { EARTH_RADIUS, latFromMercator, tileCorner, tileSpan, type TileId } from '../mercator.ts';
import { buildVegetation, vegetationTransferables, type VegetationData } from './vegetationTile.ts';
import { HEDGE_HALF, LAWN_HALF, planStreets, streetLanes } from './streetscape.ts';
import type { Approach } from './courtyards.ts';
import { ASPHALT, roadStyle, isPedestrian, isPedestrianPaving, roadDeckHalf, railKind, RAIL_MAST_OFFSET, RAIL_CONTACT_HEIGHT, RAIL_CATENARY_HEIGHT, TRACK_REPEAT, RAIL_HALF_GAUGE, TRACK_HALF, type RailLineKind, type RailMast } from './roadStyle.ts';
import type { Capsule } from './asphaltOutline.ts';
import { CORNER_RADIUS, streetWalks, WALK_CLEARANCE, WALK_WIDTH, ZEBRA_HALF, type Crossing, type Footing, type WalkRoad } from './streetKerbs.ts';
import { railBed, type RailPiece, type TrackSection } from './railBed.ts';
import { builtUpAt, type BuiltUp, type Frontage } from './roadside.ts';
import { PointCounts } from './plane.ts';
import { settledSections, type Street } from './streetSections.ts';
import { planBridgeRoutes } from './bridgeRoutes.ts';
import { joinRoadForks } from './roadForks.ts';
import { finishApproaches, hasEntrance } from './roadApproaches.ts';
import { layLine, SolidPaint, type LinePoint, type PaintEnd } from './solidPaint.ts';
import { joinSides, roundBends } from './roadBends.ts';
import { buildParapets, PARAPET, PARAPET_WIDTH, type Parapet } from './parapets.ts';
import { subtractConvex } from './roofCut.ts';
import { FULL_SHOULDER, ONE_SURFACE, RAIL_PAIR_WIDTH, ROAD_CLEARANCE_MIN, segmentDistance, type RoadDeck as Deck, type RoadWay as Way, type PlannedRoad as Planned, type RoadSurfaces as Surfaces, type RoadXY as XY } from './roadNetwork.ts';
import { buildingSites, galleryWall, GALLERY_TOP, stairTower } from './footbridge.ts';
import { buildRoadSurface, deckHeight, deckLift, deckSections, deckSideOpening, exposedIntervals, faceIntervals, fitBank, pavementHeight, pavementIntervals, roadPavement, surfaceHeight, surfacePlane, type RoadSurfaceData } from './roadSurface.ts';
import { emptyFurniture, footballField, streetFurniture, type Furniture, type Spot } from './furniture.ts';
import { openBuildingPassages } from './buildingPassages.ts';
import { buildStands, planStadiums, standsReplace } from './stadium.ts';
import type { MapFeature } from '../../game/WaterCollisionController.ts';
import { packLayer, packedTransferables, type PackedLayer } from './packedLayer.ts';
import { buildBridgeSlabs, carriesWalk, readBridgeOutlines, type BridgeOutline, type PlanDeck, type SlabCover } from './bridgeSlabs.ts';
import { readVectorTile } from './tileReader.ts';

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
  index: Uint16Array | Uint32Array;
  bounds?: SurfaceBounds;
  cells?: SurfaceCells;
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
  /** 13 floats per obstacle. Walls (0) and deck quads (1) store four xz
   * corners and two bottom/top pairs. A deck triangle (2) uses the fourth
   * corner for its third bottom/top pair. The last float is the kind. */
  bridgeSolids: Float32Array;
  /** Exact upward-facing road triangles, shared by rendering and drive queries. */
  roadSurface: RoadSurfaceData;
  roads: MeshData;
  /**
   * Near detail (WorldTiles.roadDetail): raised kerbs, lane markings and crossings.
   */
  roadEdges: MeshData;
  roadMarks: MeshData;
  /** built for the map only (see WorldBuildOptions.lite): replaced by a full tile near the car */
  lite?: boolean;
  /** The full bridge plan extended at least one source street in transportation. */
  repairedRoads?: boolean;
  /** the railway beds on ground and decks: one textured strip a track (shoulder, ballast, sleepers, rails) */
  rails: MeshData;
  /** stadium stands: solid colours, lit by their slope (null in most tiles) */
  stands: MeshData | null;
  /** streams, canals, ditches: ribbons drawn with the water material */
  streams: MeshData;
  buildings: HouseTile;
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
  /** Active architecture style at dispatch. A tile remains usable under every style. */
  facadeSkin?: number;
  cityCenter?: [number, number];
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
   * furniture and no bridge solve. Both modes use the same terrain and neighbouring
   * roads. The full tile replaces it once it comes
   * within reach of the car.
   */
  lite?: boolean;
};

export { gridGround };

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

// Equal-height streets can share a long strip at a shallow fork. Their
// wheel paths and gutter shading disagree even when the base colour matches.
// Give the overlap to the first face, including round ends and bend wedges.
type AsphaltFace = { face: Pt[]; y: number; minX: number; maxX: number; minZ: number; maxZ: number };
class AsphaltCoverage {
  private cells = new Map<number, (AsphaltFace & { seen?: Pt[] })[]>();

  uncovered(entry: AsphaltFace, i0: number, i1: number, j0: number, j1: number, grid: number) {
    const { face, y, minX, maxX, minZ, maxZ } = entry;
    let parts = [face];
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const key = j * grid + i;
      const cell = this.cells.get(key);
      if (!cell) { this.cells.set(key, [entry]); continue; }
      for (const other of cell) {
        if (other.y !== y || other.seen === face) continue;
        other.seen = face; // the same pair can occupy several terrain cells
        if (other.maxX <= minX || other.minX >= maxX || other.maxZ <= minZ || other.minZ >= maxZ) continue;
        const next: Pt[][] = [];
        for (const part of parts) subtractConvex(part, other.face, next);
        parts = next;
        if (!parts.length) return parts;
      }
      cell.push(entry);
    }
    return parts;
  }
}

/** The shader's wheel paths are whole this far (m) from a junction. */
const FADED = 14;

class RoadBuilder {
  asphalt?: AsphaltCoverage;
  positions: number[] = [];
  ground: number[] = [];
  colors: number[] = [];
  index: number[] = [];
  surface: number[] = [];
  bridgeSolids: number[] = [];
  parapets: Parapet[] = [];
  entrances: { site: Pt[]; h: number; close: () => void }[] = [];
  /** cut the triangles at the tile's edge too (a road running on into the next tile) */
  edgeClip = false;
  /** cut a straight ribbon as one rectangle, not two triangles (nothing depends on a far tile's diagonals) */
  whole = false;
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

  tri(a: Pt, b: Pt, c: Pt, y: number, rgb: [number, number, number]) {
    this.drape([a, b, c], y, rgb);
  }

  /** Cut a convex face at terrain edges and diagonals so each piece lies in one plane. */
  private drape(face: Pt[], y: number, rgb: [number, number, number]) {
    const cs = this.cell, g = this.grid;
    const [a, b, c] = face;
    // At a skewed touchdown the shared end section can reach past the
    // next station on the inside of a short bend. Clipping preserves the
    // winding, so turn the entire fan upward without moving the seam.
    const reverse = (b[0] - a[0]) * (c[1] - a[1]) > (b[1] - a[1]) * (c[0] - a[0]);
    let minX = a[0], maxX = a[0], minZ = a[1], maxZ = a[1];
    for (let i = 1; i < face.length; i++) {
      minX = Math.min(minX, face[i][0]); maxX = Math.max(maxX, face[i][0]);
      minZ = Math.min(minZ, face[i][1]); maxZ = Math.max(maxZ, face[i][1]);
    }
    const i0 = Math.max(0, Math.floor(minX / cs)), i1 = Math.min(g - 1, Math.floor(maxX / cs));
    const j0 = Math.max(0, Math.floor(minZ / cs)), j1 = Math.min(g - 1, Math.floor(maxZ / cs));
    // subtractConvex expects positive winding in x,z. Reverse the fan
    // back to upward-facing when writing the render indices below.
    if (this.asphalt && !reverse) face.reverse();
    const parts = this.asphalt
      ? this.asphalt.uncovered({ face, y, minX, maxX, minZ, maxZ }, i0, i1, j0, j1, g)
      : [face];
    for (const whole of parts) for (let cj = j0; cj <= j1; cj++) for (let ci = i0; ci <= i1; ci++) {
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
          if (this.asphalt || reverse) this.index.push(first, first + k + 1, first + k);
          else this.index.push(first, first + k, first + k + 1);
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
  segment(ax: number, az: number, bx: number, bz: number, half: number, y: number, rgb: [number, number, number],
    profile?: { from: number; to: number; toMerc: number; start?: Pt; end?: Pt }) {
    const dx = bx - ax, dz = bz - az;
    const len = Math.hypot(dx, dz);
    if (len < 1e-6) return;
    const nx = -dz / len * half, nz = dx / len * half;
    // At a bend where the road changes from draped to elevated, both
    // ribbons must terminate on the very same miter, in either direction.
    const a = profile?.start, b = profile?.end;
    const sa = a && nx * a[0] + nz * a[1] < 0 ? -1 : 1, sb = b && nx * b[0] + nz * b[1] < 0 ? -1 : 1;
    const ux = a ? sa * a[0] : nx, uz = a ? sa * a[1] : nz;
    const vx = b ? sb * b[0] : nx, vz = b ? sb * b[1] : nz;
    const al: Pt = [ax + ux, az + uz], ar: Pt = [ax - ux, az - uz], bl: Pt = [bx + vx, bz + vz], br: Pt = [bx - vx, bz - vz];
    const first = this.positions.length;
    // Clip a straight ribbon as one face. A diagonal through the overlap would split every cut again.
    // Skew end sections can fold it, or leave it with a dent.
    const onEdges = ([x, z]: Pt) => Math.abs(x * nx + z * nz - half * half) < 1e-6 * half * half;
    const along = ([x, z]: Pt) => ((x - ax) * dx + (z - az) * dz) / len;
    if ((this.asphalt || this.whole) && onEdges([ux, uz]) && onEdges([vx, vz]) && along(al) < along(bl) && along(ar) < along(br)) {
      // The wheel paths fade over a set length however long the piece is: it needs a section where they
      // are whole, or where the two ends are equally near.
      const from = Math.max(along(al), along(ar)), to = Math.min(along(bl), along(br));
      const whole = profile ? FADED * profile.toMerc : 0, p = whole - (profile?.from ?? 0), q = len - whole + (profile?.to ?? 0);
      const cuts = !profile ? [] : p < q ? [p, q] : [(p + q) / 2];
      let last: [Pt, Pt] = [al, ar];
      for (const t of cuts) if (t > from + 1e-3 * whole && t < to - 1e-3 * whole) {
        const x = ax + dx * t / len, z = az + dz * t / len, l: Pt = [x + nx, z + nz], r: Pt = [x - nx, z - nz];
        this.drape([last[0], last[1], r, l], y, rgb);
        last = [l, r];
      }
      this.drape([last[0], last[1], br, bl], y, rgb);
    } else {
      this.tri(al, bl, ar, y, rgb);
      this.tri(ar, bl, br, y, rgb);
    }
    // The shader uses the same base colour for all these vertices. Store
    // transverse position in R, distance from a junction in G (quarter m).
    if (profile) {
      const scale = 127.5 / (half * half);
      for (let i = first; i < this.positions.length; i += 3) {
        const x = this.positions[i] - ax, z = this.positions[i + 2] - az;
        const t = Math.max(0, Math.min(len, (x * dx + z * dz) / len));
        const dist = Math.min(profile.from + t, profile.to + len - t, FADED * profile.toMerc);
        this.colors[i] = Math.max(0, Math.min(255, Math.round(127.5 + scale * (x * nx + z * nz))));
        this.colors[i + 1] = Math.max(0, Math.round(4 * dist / profile.toMerc));
        this.colors[i + 2] = 0;
      }
    }
  }

  /**
   * A drain or inspection cover in the paint batch. Its UVs follow the road
   * through any terrain cuts. Blue 1 and 2 select the two ironwork patterns.
   */
  ironwork(x: number, z: number, ux: number, uz: number, y: number, toMerc: number, cover: boolean) {
    const along = (cover ? 0.41 : 0.32) * toMerc, half = (cover ? 0.41 : 0.17) * toMerc;
    this.patch(x, z, ux, uz, y, along, half, cover ? 2 : 1);
  }

  /** Local UVs in RG. Blue 3..5 selects a tree, hedge or both. */
  patch(x: number, z: number, ux: number, uz: number, y: number, along: number, half: number, tag: number) {
    const first = this.positions.length;
    this.segment(x - ux * along, z - uz * along, x + ux * along, z + uz * along, half, y, [0, 0, tag]);
    for (let i = first; i < this.positions.length; i += 3) {
      const dx = this.positions[i] - x, dz = this.positions[i + 2] - z;
      this.colors[i] = Math.round(127.5 * (1 + (dx * ux + dz * uz) / along));
      this.colors[i + 1] = Math.round(127.5 * (1 + (dz * ux - dx * uz) / half));
    }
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
  triangle(corners: [number, number, number, number, ...number[]][], rgb: [number, number, number], facing?: 'up' | 'down') {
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
    const originals = !way.bridge && !way.rail && way.lines.length > 1 ? new Map<XY[], XY[]>() : undefined;
    const lines = way.lines.flatMap(line => {
      const runs = clipLineBox(line, 0, 0, extent, extent);
      if (originals) for (const run of runs) originals.set(run,line);
      return runs;
    });
    if (lines.length) out.set(i, { ...way, lines, originals });
  }
  for (const [i, way] of extra) out.set(i, way);
  return out;
}

/** Clip the original boundary lines so a cut through the base never becomes a new fence. */
function militaryPerimeters(vt: VectorTile, span: number): [number, number, number, number][] {
  const landuse = vt.layers.landuse;
  if (!landuse) return [];
  const scale = span / landuse.extent;
  const edges: [number, number, number, number][] = [];
  const seen = new Set<string>();
  for (let i = 0; i < landuse.length; i++) {
    const feature = landuse.feature(i);
    if (feature.type !== 3 || feature.properties.class !== 'military') continue;
    for (const ring of feature.loadGeometry()) {
      for (let j = 0; j < ring.length; j++) {
        const a = ring[j], b = ring[(j + 1) % ring.length];
        const cut = clipSegment(a.x, a.y, b.x, b.y, landuse.extent);
        if (!cut) continue;
        const [ax, az, bx, bz] = cut;
        if (ax === bx && az === bz) continue;
        // The eastern/southern neighbour owns any edge exactly on a tile seam.
        if ((ax === landuse.extent && bx === ax) || (az === landuse.extent && bz === az)) continue;
        const key = ax < bx || (ax === bx && az < bz) ? cut.join(',') : [bx, bz, ax, az].join(',');
        if (seen.has(key)) continue;
        seen.add(key);
        edges.push([ax * scale, az * scale, bx * scale, bz * scale]);
      }
    }
  }
  return edges;
}

/**
 * The builder's mesh with every point stored once. Ribbons are cut into pieces along the
 * terrain cells and each piece got corners of its own, so the same point (same place,
 * height, ground and colour) stood in the buffer two or three times: about 2.4 corners a
 * triangle, each shaded by the GPU again. Points are matched at 0.1 mm (tile units are
 * about metres), the ground at a millimetre; a triangle that closes up on the way goes.
 */
function meshOf(builder: RoadBuilder, roads = false, texturedTrack = false): MeshData {
  const { positions, ground, colors, uvs, index } = builder;
  const count = ground.length;
  let size = 1;
  while (size < count * 2) size <<= 1;
  const table = new Int32Array(size).fill(-1);
  const STRIDE = 7;
  const keys = new Int32Array(count * STRIDE);
  const remap = new Uint32Array(count);
  const outP = new Float32Array(count * 3), outG = new Float32Array(count);
  // The railway bed gets all its colour from the track texture.
  const outC = texturedTrack && uvs ? null : new Uint8Array(count * 3);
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
      if (outC) {
        outC[at * 3] = colors[v * 3]; outC[at * 3 + 1] = colors[v * 3 + 1]; outC[at * 3 + 2] = colors[v * 3 + 2];
      }
      if (outUv) { outUv[at * 2] = uvs![v * 2]; outUv[at * 2 + 1] = uvs![v * 2 + 1]; }
    }
    remap[v] = at;
  }
  const Index = surfaceIndexType(n);
  const outI = new Index(index.length);
  let m = 0;
  for (let t = 0; t < index.length; t += 3) {
    const a = remap[index[t]], b = remap[index[t + 1]], c = remap[index[t + 2]];
    if (a === b || b === c || a === c) continue;
    // At a shallow cut, rounding to the packed positions can turn a thin
    // asphalt sliver inside out. Restrict this check to tagged road tops.
    if (roads && outC && outC[a * 3 + 2] === 0 && outC[a * 3 + 1] < 128) {
      const u = a * 3, v = b * 3, w = c * 3;
      if ((outP[v] - outP[u]) * (outP[w + 2] - outP[u + 2]) >= (outP[v + 2] - outP[u + 2]) * (outP[w] - outP[u])) continue;
    }
    outI[m++] = a; outI[m++] = b; outI[m++] = c;
  }
  const vertices = outP.slice(0, n * 3), heights = outG.slice(0, n);
  const triangles = m === outI.length ? outI : outI.slice(0, m);
  return {
    positions: vertices, ground: heights, ...surfaceMetadata(vertices, heights, triangles),
    colors: outC?.slice(0, n * 3),
    index: triangles,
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

const SLAB = 0.9, PIER_GAP = 28;
/**
 * A bridge obstacle for collisions: its four corners (x, z each), then bottom and top at its first
 * end, bottom and top at its second, then 1 for the deck's own slab (what cars ride on) and 0 for
 * the rest (parapets, retaining walls, piers). For clipped deck triangles (2)
 * the fourth corner stores bottom and top at the third vertex instead.
 */
export const BRIDGE_SOLID_STRIDE = 13;
const CONCRETE = hex('#8c8880');
const PARAPET_TOP = hex('#aaa59c');
const UNDERSIDE = hex('#4c4a46');

function pavePedestrianArea(builder: RoadBuilder, feature: VectorTileFeature, k: number) {
  // Tag 251 distinguishes a public square from walks and door paths (252–255).
  const paving: [number, number, number] = [128, 251, 0];
  for (const polygon of classifyRings(feature.loadGeometry())) {
    const flat: number[] = [], holes: number[] = [];
    for (const ring of polygon) {
      if (flat.length) holes.push(flat.length / 2);
      for (const p of ring) flat.push(p.x * k, p.y * k);
    }
    const ids = earcut(flat, holes, 2);
    const point = (i: number): Pt => [flat[2 * ids[i]], flat[2 * ids[i] + 1]];
    // Face up in XZ. Cover path centrelines (8 cm), below vehicle roads (13 cm).
    for (let i = 0; i < ids.length; i += 3) builder.tri(point(i), point(i + 2), point(i + 1), 0.1, paving);
  }
}

function transportWays(layer: VectorTile['layers'][string], metres: (y: number) => number, onPaving?: (feature: VectorTileFeature) => void): Map<number, Way> {
  const ways = new Map<number, Way>(), tunnels = new Set<string>();
  for (let i = 0; i < layer.length; i++) {
    const feature = layer.feature(i), p = feature.properties;
    if (onPaving && feature.type === 3 && isPedestrianPaving(p)) onPaving(feature);
    if (feature.type !== 2) continue;
    if (p.brunnel === 'tunnel') {
      for (const line of feature.loadGeometry()) for (const { x, y } of line) tunnels.add(x + ',' + y);
      continue;
    }
    const cls = String(p.class ?? ''), sub = String(p.subclass ?? '');
    const style = roadStyle(cls, sub, Number(p.ramp) === 1), rail = railKind(p);
    if (!style && !rail) continue;
    const bridge = p.brunnel === 'bridge';
    ways.set(i, {
      lines: feature.loadGeometry().map(line => line.map(({ x, y }) => ({ x, y }))),
      bridge, level: Number(p.layer ?? (bridge ? 1 : 0)) || 0,
      underpass: p.brunnel === 'underpass',
      ramp: Number(p.ramp) === 1,
      oneway: Math.abs(Number(p.oneway)) === 1,
      foot: isPedestrian(cls, sub), rail: !!rail, tram: rail?.tram, lightRail: sub === 'light_rail',
      width: style?.width,
      lift: style ? style.lift + 0.04 : undefined,
      half: style ? roadDeckHalf(style) : rail?.tram ? 2.1 : RAIL_DECK_HALF,
      cls, source: feature.id == null ? undefined : cls + ':' + feature.id,
      lane: laneOf(p, cls, isPedestrian(cls, sub)),
    });
  }
  joinSides(ways);
  roundBends(ways, tunnels, metres);
  return ways;
}

/** The car reaches 1.2 m each side. Keep a little turning space without
 * clearing houses across the whole stylised pavement. */
function laneOf(p: VectorTileFeature['properties'], cls: string, foot: boolean): Way['lane'] {
  if (foot || p.brunnel || Number(p.layer)) return;
  const main = /^(motorway|trunk|primary|secondary|tertiary)$/.test(cls), passage = p.passage === true;
  if (!main && !passage && !/^(minor|residential|unclassified|living_street)$/.test(cls)) return;
  return { half: main ? 2 : 1.75, main, passage };
}

/** A line shortened by this much from its start. Empty when nothing is left. */
function pullBack(line: XY[], by: number): XY[] {
  for (let i = 1; i < line.length; i++) {
    const p = line[i - 1], q = line[i], length = Math.hypot(q.x - p.x, q.y - p.y);
    if (length > by) return [{ x: p.x + (q.x - p.x) * by / length, y: p.y + (q.y - p.y) * by / length }, ...line.slice(i)];
    by -= length;
  }
  return [];
}

/** Register the streets of this tile and the ones round it from the mapped lines alone.
 * The map-only tile, the full one and the neighbour across the edge then trim a house
 * alike. Heights would differ: only the full tile solves its ramps. */
function registerLanes(lanes: ReturnType<typeof streetLanes>, ways: Map<number, Way>, extra: Map<number, Way> | undefined, extent: number, k: number, toMerc: number) {
  const mapped = new Map(extra);
  // Cut at the edge as the neighbours' lines are: each side rounds the same arms.
  for (const [i, way] of ways) mapped.set(i, { ...way, lines: way.lines.flatMap(line => clipLineBox(line, 0, 0, extent, extent)) });
  const uses = new PointCounts();
  for (const way of mapped.values()) if (!way.foot && !way.rail) for (const line of way.lines) uses.addLine(line);
  // Nobody drives on past a dead end. A garage standing right there keeps its
  // front, and a raised driveway still reaches the door.
  const free = ({ x, y }: XY) => uses.at(x, y) === 1 && x % extent !== 0 && y % extent !== 0;
  for (const { lane, lines } of mapped.values()) {
    if (lane) for (let line of lines) {
      const half = lane.half * toMerc, last = line[line.length - 1];
      if (free(line[0])) line = pullBack(line, half / k);
      if (free(last)) line = pullBack([...line].reverse(), half / k).reverse();
      for (let j = 1; j < line.length; j++)
        lanes.add([line[j - 1].x * k, line[j - 1].y * k], [line[j].x * k, line[j].y * k], half, lane.main, lane.passage);
    }
  }
}

/** Solve connected routes before constructing their shared junction sections. */
export function planBridges(ownWays: Map<number, Way>, extent: number, span: number, at: Surfaces, extra?: Map<number, Way>): Map<number, Planned> {
  // out to here past the tile edge a neighbour's deck still matters (the car drives on it,
  // a deck of ours meets it); every reader of the plan culls well inside this
  const margin = PLAN_OUTPUT_M * at.toMerc;
  const near = (pts: [number, number][]) => pts.some(([x, z]) => x >= -margin && z >= -margin && x <= span + margin && z <= span + margin);
  const plan = planBridgeRoutes(nearStructures(waysInContext(ownWays, extra ?? new Map(), extent), extent, span, at.toMerc), extent, span, at, near);
  joinRoadForks(plan, id => ownWays.get(id) ?? extra?.get(id), at.toMerc);
  return plan;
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
  let x0 = 0, y0 = 0, x1 = 0, y1 = 0;
  const box = (way: Way) => {
    x0 = y0 = Infinity; x1 = y1 = -Infinity;
    for (const line of way.lines) for (const p of line) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
  };
  /** the box that each of them reaches over, as four numbers: every road is held against all of them */
  const anchors: number[] = [];
  for (const way of ways.values()) if (way.bridge || way.underpass || way.level > 0) { box(way); anchors.push(x0 - reach, y0 - reach, x1 + reach, y1 + reach); }
  const reached = () => {
    for (let i = 0; i < anchors.length; i += 4) if (x0 <= anchors[i + 2] && x1 >= anchors[i] && y0 <= anchors[i + 3] && y1 >= anchors[i + 1]) return true;
    return false;
  };
  const out = new Map<number, Way>();
  if (!anchors.length) return out;
  for (const [id, way] of ways) {
    if (way.bridge || way.level > 0) { out.set(id, way); continue; }
    box(way);
    if (reached()) out.set(id, way);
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

type DeckBuilder = Pick<RoadBuilder, 'quad' | 'triangle'>;

/** The outer part of a path or railway platform can touch a bank before
 * the centre line does. Both tiles emit the same contact triangles. */
function bankPlate(builder: DeckBuilder, deck: Deck, points: [number, number, number, number][], rgb: [number, number, number]) {
  const at = deck.bank;
  if (!at) { builder.quad(points, rgb, 'up'); return false; }
  let adjusted = false;
  for (const i of [1, 2]) {
    const source = [points[0], points[i], points[i+1]];
    fitBank(source, at.cell, at.groundAt, points[0][3], face => {
      if (face !== source) adjusted = true;
      builder.triangle(face, rgb, 'up');
    });
  }
  return adjusted;
}

/** Lay a ribbon along the deck (the road or rail bed on it), piece by piece. */
function deckRibbon(builder: DeckBuilder, deck: Deck, half: number, y: number, rgb: [number, number, number], plan?: Map<number, Planned>, physical = false) {
  const sections = deckSections(deck, half, physical);
  for (let i = 1; i < sections.length; i++) {
    const a = sections[i - 1], b = sections[i];
    // At a pedestrian landing, give the overlap to the asphalt. Clip
    // each face at the actual height difference so the rest of a rising
    // path (including an overpass) keeps its original grade and width.
    if (deck.bank && plan) {
      const corners: [number,number,number,number][] = [[...a.left,a.h,y], [...b.left,b.h,y], [...b.right,b.h,y], [...a.right,a.h,y]];
      const nearby = deckPiecesAt(plan, (a.x+b.x)/2, (a.z+b.z)/2);
      for (const j of [1,2]) {
        const face = [corners[0], corners[j], corners[j+1]];
        const path = surfacePlane(face[0], face[1], face[2]);
        if (!path) continue;
        const outline = face.map(([x,z]): Pt => [x,z]);
        let parts = [path.sign > 0 ? outline : outline.reverse()];
        for (const {deck: road, n} of nearby) {
          if (road.bank || road === deck) continue;
          for (const strip of roadPavement(road, 0)[n]) for (const k of [1,2]) {
            const tri = [strip.corners[0], strip.corners[k], strip.corners[k+1]];
            const lane = surfacePlane(tri[0], tri[1], tri[2]);
            if (!lane) continue;
            const dx = lane.dx - path.dx, dz = lane.dz - path.dz, dh = lane.at(0,0) - path.at(0,0);
            let mask = tri.map(([x,z]): Pt => [x,z]);
            if (lane.sign < 0) mask.reverse();
            mask = clipHalf(mask, dx, dz, ONE_SURFACE + dh);
            mask = clipHalf(mask, -dx, -dz, ONE_SURFACE - dh);
            if (mask.length < 3) continue;
            const next: Pt[][] = [];
            for (const part of parts) subtractConvex(part, mask, next);
            parts = next;
          }
        }
        if (parts.length === 1 && parts[0] === outline) {
          fitBank(face, deck.bank.cell, deck.bank.groundAt, y, f => builder.triangle(f, rgb, 'up'));
          continue;
        }
        for (const part of parts) for (let k = 2; k < part.length; k++) {
          const piece = [part[0], part[k-1], part[k]].map(([x,z]): [number,number,number,number] => [x,z,path.at(x,z)-y,y]);
          fitBank(piece, deck.bank.cell, deck.bank.groundAt, y, f => builder.triangle(f, rgb, 'up'));
        }
      }
      continue;
    }
    bankPlate(builder, deck, [[...a.left, a.h, y], [...b.left, b.h, y], [...b.right, b.h, y], [...a.right, a.h, y]], rgb);
  }
}

/**
 * Stair towers at a footbridge's free ends. Ends cut by the tile border are not ends. `seen` keeps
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
  occupied: (ring: Pt[]) => boolean,
  plan?: Map<number, Planned>,
  covered?: SlabCover,
) {
  const n = deck.pts.length;
  if (n < 2) return;
  if (deck.nodes && deck.nodes[0] === deck.nodes[n - 1]) return;
  const shade = (rgb: [number, number, number], f: number): [number, number, number] => [rgb[0] * f, rgb[1] * f, rgb[2] * f];
  const edge = 0.5 * toMerc;
  for (const [i, j] of [[0, 1], [n - 1, n - 2]]) {
    const [x, z] = deck.pts[i];
    if (x < edge || z < edge || x > span - edge || z > span - edge) continue;
    const h = deck.h[i], bed = deck.bed[i];
    if (h - bed < 2.2) continue;
    if (plan && deckContinuesNear(plan, deck, x, z, h, toMerc)) continue;
    if (!deck.gallery && covered?.(x, z, h)) continue;
    const key = `${Math.round(x / toMerc)},${Math.round(z / toMerc)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    // square, turned with the deck, centred a little past its end
    const [px, pz] = deck.pts[j];
    const len = Math.hypot(x - px, z - pz) || 1;
    const ux = (x - px) / len, uz = (z - pz) / len;   // outward along the deck
    const vx = -uz, vz = ux;
    // A landing occupies the full height from the ground to the gallery.
    // Raised approaches are absent from the ground-road index.
    const blocked = (u: number, v: number) => !!plan && (groundRoadGrids.get(plan)?.blocked(u, v)
      || deckPiecesAt(plan, u, v).some(({ deck: other, n }) => {
        if (other === deck || other.bank) return false;
        const road = pavementHeight(other, 4 * toMerc, n, u, v);
        return road != null && road > bed - 1.5 && road < h + GALLERY_TOP;
      }));
    if (deck.gallery) {
      stairTower(builder, [x, z], [ux, uz], toMerc, bed, h, blocked, occupied);
      continue;
    }
    const a = 1.5 * toMerc, cx = x + ux * a * 0.6, cz = z + uz * a * 0.6;
    const ring: Pt[] = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([p, q]) => [cx + ux * a * p + vx * a * q, cz + uz * a * p + vz * a * q]);
    if (occupied(ring) || blocked(cx, cz) || ring.some(([u,v]) => blocked(u,v))) continue;
    const top = PARAPET + 0.35;
    builder.bridgeSolids.push(...ring[0], ...ring[1], ...ring[2], ...ring[3], bed - 1.5, h + top, bed - 1.5, h + top, 0);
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
const deckPieceGrids = new WeakMap<Map<number, Planned>, Map<number, DeckPiece[]>>();
const NO_DECKS: readonly DeckPiece[] = [];
/** A cell of a grid over the tile and its margin, as a number: a string for every question was much of the answer. */
const cellKey = (cx: number, cz: number) => cx * 65536 + cz;
function deckPiecesAt(plan: Map<number, Planned>, x: number, z: number): readonly DeckPiece[] {
  const cell = 32;
  let grid = deckPieceGrids.get(plan);
  if (!grid) {
    grid = new Map();
    for (const [id, p] of plan) for (const deck of p.decks) for (let n = 1; n < deck.pts.length; n++) {
      const a = deck.pts[n - 1], b = deck.pts[n], pad = Math.max(deck.half?.[n - 1] ?? 8, deck.half?.[n] ?? 8) * 2;
      const piece = { id, deck, n };
      for (let cx = Math.floor((Math.min(a[0], b[0]) - pad) / cell); cx <= Math.floor((Math.max(a[0], b[0]) + pad) / cell); cx++) {
        for (let cz = Math.floor((Math.min(a[1], b[1]) - pad) / cell); cz <= Math.floor((Math.max(a[1], b[1]) + pad) / cell); cz++) {
          const key = cellKey(cx, cz), list = grid.get(key);
          if (list) list.push(piece); else grid.set(key, [piece]);
        }
      }
    }
    deckPieceGrids.set(plan, grid);
  }
  return grid.get(cellKey(Math.floor(x / cell), Math.floor(z / cell))) ?? NO_DECKS;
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
  const cells = new Map<number, number[]>();
  for (let s = 0; s < segments.length; s += 5) {
    const pad = segments[s + 4];
    for (let cx = Math.floor((Math.min(segments[s], segments[s + 2]) - pad) / cell); cx <= Math.floor((Math.max(segments[s], segments[s + 2]) + pad) / cell); cx++) {
      for (let cz = Math.floor((Math.min(segments[s + 1], segments[s + 3]) - pad) / cell); cz <= Math.floor((Math.max(segments[s + 1], segments[s + 3]) + pad) / cell); cz++) {
        const key = cellKey(cx, cz), list = cells.get(key);
        if (list) list.push(s); else cells.set(key, [s]);
      }
    }
  }
  return {
    blocked: (x, z) => {
      for (const s of cells.get(cellKey(Math.floor(x / cell), Math.floor(z / cell))) ?? []) {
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

/** An approach can land on a draped street outside the deck index. */
function groundOpenings(ground: GroundRoads, a: Pt, b: Pt, ha: number, hb: number, at: Surfaces,
  clearance: number, cuts: [number, number][]) {
  const count = Math.max(1, Math.ceil(Math.hypot(b[0]-a[0], b[1]-a[1]) / (at.toMerc * 0.4)));
  for (let k = 0; k < count; k++) {
    const t = (k + 0.5) / count;
    const x = a[0] + (b[0]-a[0])*t, z = a[1] + (b[1]-a[1])*t;
    if (ground.blocked(x, z) && ha + (hb-ha)*t - at.driveAt(x,z) < clearance) cuts.push([k/count,(k+1)/count]);
  }
}

/**
 * The stretches (fractions 0..1 along piece i) of a deck side where its parapet stands: not where
 * the wall's line lies on another deck's pavement at about the same height. Ramps that merge, a
 * carriageway that splits, parallel decks drawn overlapping: one wide surface, no walls across it.
 */
function parapetRuns(deck: Deck, i: number, side: number, half: number, plan: Map<number, Planned> | undefined, selfId: number, cover?: SlabCover): [number, number][] {
  if (!plan) return [[0, 1]];
  const sections = deckSections(deck, half, true);
  const a = sections[i - 1], b = sections[i];
  const pa = side > 0 ? a.left : a.right, pb = side > 0 ? b.left : b.right;
  const ha = deckHeight(deck, i - 1, ...pa), hb = deckHeight(deck, i, ...pb);
  const contact = side > 0 ? deck.approach?.left : deck.approach?.right;
  const touching = contact?.[i - 1] && contact[i];
  const ramp = deck.approach;
  const ground = ramp && (touching || Math.min(ramp.rise[i - 1], ramp.rise[i]) < FULL_SHOULDER) ? groundRoadGrids.get(plan) : undefined;
  const cuts: [number, number][] = [];
  cover?.intervals?.(pa,pb,ha,hb,cuts);
  for (const { id, deck: other, n } of deckPiecesAt(plan, (pa[0]+pb[0])/2, (pa[1]+pb[1])/2)) {
    // A roundabout and its entrance may be one continuous feature.
    // Farther pieces of the same ribbon can cross this side too.
    if (id === selfId && other === deck && Math.abs(n - i) <= 1) continue;
    // Include the full height of the wall and the step at its foot. Only the outer line
    // counts: the wall stands on the other road's edge no deeper than that road's own wall.
    // Cut by its inside too, it was missing for metres where two roads part at a sharp angle.
    pavementIntervals(other, half, n, pa, pb, ha, hb, cuts, PARAPET + 0.15);
  }
  if (ground && ramp) groundOpenings(ground, pa, pb, ha, hb, ramp.at, FULL_SHOULDER, cuts);
  return exposedIntervals(cuts);
}

/** The mapped bridge can stop with one corner still over the lower street.
 * Carry the slab across that street before closing the embankment. Mark the
 * open ends by graph station so a change of way or tile does not add a wall. */
function bridgeSpans(plan: Map<number, Planned>, way: (id: number) => Way | undefined, at: Surfaces) {
  const ground = groundRoadGrids.get(plan);
  const open = new Set<number>(), extensions = new Map<Deck, Set<number>>();
  const { toMerc } = at;
  for (const [id, planned] of plan) {
    const w = way(id);
    if (!w) continue;
    for (const d of planned.decks) {
      if (!d.nodes) continue;
      if (w.bridge || d.overpass) {
        for (const node of d.nodes) open.add(node);
        continue;
      }
      if (!d.h.some((h, i) => h - d.bed[i] >= 3)) continue;
      const sections = deckSections(d, 0, true);
      // Check the whole transverse cut, not only the centreline. A skew
      // crossing can leave just the retaining wall in the lane below.
      const crosses = (i: number, t: number) => {
        const a = sections[i - 1], b = sections[i];
        const h = a.h + t * (b.h - a.h);
        const x = a.x + t * (b.x - a.x), z = a.z + t * (b.z - a.z);
        const dx = (1 - t) * (a.left[0] - a.x) + t * (b.left[0] - b.x);
        const dz = (1 - t) * (a.left[1] - a.z) + t * (b.left[1] - b.z);
        const count = Math.max(1, Math.ceil(Math.hypot(dx, dz) / (1.5 * toMerc)));
        for (let j = -count; j <= count; j++) {
          const u = x + dx * j / count, v = z + dz * j / count;
          if (ground?.blocked(u, v) && at.driveAt(u, v) <= h - 3) return true;
          if (deckPieceAt(plan, u, v, toMerc, y => y <= h - 3)) return true;
        }
        return false;
      };
      let before = crosses(1, 0);
      for (let i = 1; i < sections.length; i++) {
        const after = crosses(i, 1);
        if (before || after || crosses(i, 0.5)) {
          let pieces = extensions.get(d);
          if (!pieces) extensions.set(d, pieces = new Set());
          pieces.add(i);
          open.add(d.nodes[i - 1]);
          open.add(d.nodes[i]);
        }
        before = after;
      }
    }
  }
  return { open, extensions };
}

/**
 * How a deck's sides meet the world: `beside(i, sgn)` is the distance (mercator) to a
 * parallel deck on that side of station i, or null; there the two slabs meet halfway in one
 * plate with no parapet between. `plate` lays the deck's top (rail decks: the ballast
 * ribbon does not cover it), `truss` raises a Warren truss on the free sides.
 */
type DeckSides = {
  spans: ReturnType<typeof bridgeSpans>;
  bankContacts?: Set<number>;
  terminal?: ReturnType<typeof finishApproaches>['terminal'];
  beside?: (i: number, sgn: number) => number | null; plate?: [number, number, number]; truss?: boolean;
  /** a way on the ground raised to meet a bridge: an embankment between retaining walls, not a slab on piers */
  solid?: boolean;
  /** where the deck lies on a bridge's slab (bridgeSlabs.ts): the slab's parapets and piers stand there instead */
  covered?: SlabCover;
};

/** how far (m) under the ground at the deck's axis a retaining wall reaches (the ground at its edge may lie lower) */
const EMBANK_DEPTH = 2.5;
const EMBANK = hex('#7f7b73');

/** A ramp this low (m) still lies in the street, and nobody walks under a deck lower than this. */
const MOUTH = 0.5, HEADROOM = 2.6;

/** A wheel over an edge this high (m) does not come back: the side of a raised road is guarded from here. */
const GUARD_DROP = 0.6;

function deckStructure(builder: RoadBuilder, deck: Deck, half: number, surfaces: Surfaces, plan: Map<number, Planned>, selfId: number, sides: DeckSides) {
  const { toMerc, groundAt } = surfaces;
  const n = deck.pts.length;
  const up = deck.h.map((h, i) => h - deck.bed[i] > 1.2);
  // Keep the edge over a local terrain crest. Only real touchdowns
  // and pavement intersections can interrupt an elevated run.
  const first = up.indexOf(true), last = up.lastIndexOf(true);
  for (let i = first+1; i < last; i++) {
    if (deck.h[i] - deck.bed[i] > 0.05 && deck.approach?.flat[i] !== 0) up[i] = true;
  }
  /** Shared station widths keep adjacent sections joined on a curve. */
  const reach = (i: number, sgn: number) => {
    const d = sides.beside?.(i, sgn);
    return d == null ? null : d / 2 + 0.03 * toMerc;
  };
  const side = (nx: number, nz: number) => 0.7 + 0.2 * (nx * 0.6 + nz * 0.8);
  const shade = (rgb: [number, number, number], f: number): [number, number, number] => [rgb[0] * f, rgb[1] * f, rgb[2] * f];
  const wall = PARAPET_WIDTH * toMerc;
  const sections = deckSections(deck, half, true);
  const extensions = sides.spans.extensions.get(deck);
  for (const j of [0, n - 1]) {
    const stop = sides.terminal?.(selfId, deck.pts[j]);
    if (!stop || deck.h[j] - surfaces.driveAt(...deck.pts[j]) <= 1) continue;
    const { left, right, x, z } = sections[j];
    const next = sections[j === 0 ? 1 : j - 1];
    const dx = next.x - x, dz = next.z - z, t = wall / (Math.hypot(dx, dz) || 1);
    // Two simplified centre lines can miss one another while the asphalt
    // continues past the tip. Never put a barrier across that continuation.
    const continues = (u: number, v: number) => deckPiecesAt(plan, u, v).some(({ deck: other, n }) => {
      if (other === deck || other.bank) return false;
      const height = pavementHeight(other, half, n, u, v);
      return height != null && Math.abs(height - deck.h[j]) < 1;
    });
    if (continues(x - 2 * t * dx, z - 2 * t * dz) || continues(x, z)) continue;
    if (!stop.entrance) up[j] = true;
    const end = (s: number) => {
      const p: Pt = [left[0] + (right[0] - left[0]) * s, left[1] + (right[1] - left[1]) * s];
      return { p, inner: [p[0] + t * dx, p[1] + t * dz] as Pt, h: deckHeight(deck, j, ...p) };
    };
    const g = Math.min(deck.bed[j], groundAt(...left), groundAt(...right));
    const filled = sides.solid && !extensions?.has(j === 0 ? 1 : j);
    const base = (h: number) => filled ? g - EMBANK_DEPTH : h - SLAB;
    const close = () => {
      // Another road running past the end leaves no edge to close there.
      const cuts: [number, number][] = [];
      for (const { deck: other, n: piece } of deckPiecesAt(plan, x, z)) if (other !== deck)
        pavementIntervals(other, half, piece, left, right, end(0).h, end(1).h, cuts, PARAPET + 0.15);
      for (const [from, to] of exposedIntervals(cuts)) {
        const a = end(from), b = end(to);
        builder.quad([[...a.p, base(a.h), 0], [...b.p, base(b.h), 0], [...b.p, b.h, 0.05], [...a.p, a.h, 0.05]], shade(EMBANK, 0.8));
        builder.bridgeSolids.push(...a.p, ...b.p, ...b.inner, ...a.inner, base(a.h), a.h, base(b.h), b.h, 0);
        builder.parapets.push({ a, b, face: CONCRETE, back: CONCRETE, cap: PARAPET_TOP });
      }
    };
    if (stop.entrance) builder.entrances.push({ site: stop.entrance, h: deck.h[j], close });
    else close();
  }
  const abutment = (j: number, next: number, p: Pt, q: Pt) => {
    if (!deck.nodes || !sides.spans.open.has(deck.nodes[j])) return;
    const h = deck.h[j], g = Math.min(deck.bed[j], groundAt(...p), groundAt(...q));
    if (h - g < SLAB) return;
    const dx = sections[next].x - sections[j].x, dz = sections[next].z - sections[j].z;
    const t = Math.min(1, wall / (Math.hypot(dx, dz) || 1));
    const inner = ([x, z]: Pt): Pt => [x + t * dx, z + t * dz];
    builder.quad([[...p, g, -EMBANK_DEPTH], [...q, g, -EMBANK_DEPTH], [...q, h, -SLAB], [...p, h, -SLAB]], shade(EMBANK, 0.76));
    builder.bridgeSolids.push(...p, ...q, ...inner(q), ...inner(p), g - 1.5, h - SLAB, g - 1.5, h - SLAB, 0);
  };
  // Continue an existing road guard down the bank. Follow each side
  // independently and stop at its first opening, so a driveway cannot
  // leave a detached barrier farther down the approach.
  const tails = new Map<number, { runs: [number, number][]; guard: [number, number] }>();
  const ramp = deck.approach;
  if (first >= 0 && ramp) for (const sign of [-1, 1]) for (const step of [-1, 1]) {
    const start = step < 0 ? first : last + 1;
    for (let i = start; i > 0 && i < n; i += step) {
      if (deck.seams?.get(i)?.side === sign || Math.min(sections[i-1].half, sections[i].half) < 2.4 * toMerc + wall) break;
      if (!ramp.flat[i-1] && !ramp.flat[i]) break;
      // On a narrow curved approach a long vehicle can sweep past
      // the inside of a corner before it has finished turning.
      if (i !== start && Math.min(sections[i-1].half, sections[i].half) < 3.8 * toMerc) {
        const a = sections[Math.max(0, i-2)], b = sections[i-1], c = sections[i], d = sections[Math.min(i+1, n-1)];
        const ux = c.x-a.x, uz = c.z-a.z, vx = d.x-b.x, vz = d.z-b.z;
        if (ux*vx + uz*vz < 0.995 * Math.hypot(ux,uz) * Math.hypot(vx,vz)) break;
      }
      const runs = parapetRuns(deck, i, sign, half, plan, selfId, sides.covered);
      const run = step < 0 ? runs[runs.length-1] : runs[0];
      if (!run || (i !== start && (step < 0 ? run[1] < 1 : run[0] > 0))) break;
      if (i !== start) tails.set(sign * i, { runs, guard: run });
      if (step < 0 ? run[0] > 0 : run[1] < 1) break;
    }
  }
  /** piece i lies on a bridge's slab */
  const onSlab = (i: number) => !!sides.covered?.((deck.pts[i - 1][0] + deck.pts[i][0]) / 2, (deck.pts[i - 1][1] + deck.pts[i][1]) / 2, (deck.h[i - 1] + deck.h[i]) / 2);
  for (let i = 1; i < n; i++) {
    const mapped = !deck.gallery && onSlab(i);
    const high = up[i - 1] || up[i];
    // filled under: a raised way that is no bridge all along, and any deck this low over the
    // ground (it used to be a bare plate hanging a step up, with daylight under it)
    const solid = (sides.solid && !extensions?.has(i)) || !high;
    const bedA = deck.bed[i - 1], bedB = deck.bed[i];
    if (!high && Math.max(deck.h[i - 1] - bedA, deck.h[i] - bedB) < 0.05) continue;
    const a = sections[i - 1], b = sections[i];
    const wide = (sgn: number) => reach(i-1, sgn) != null && reach(i, sgn) != null;
    const seam = deck.seams?.get(i);
    let roofStart = 1, roofEnd = 0;
    const lerp = (p: Pt, q: Pt, t: number): Pt => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
    for (const sgn of [-1, 1]) {
      if (seam?.side === sgn) continue;
      if (wide(sgn)) continue;
      const pa = sgn > 0 ? a.left : a.right, pb = sgn > 0 ? b.left : b.right;
      const ia: Pt = [pa[0] - a.normal[0] * wall * sgn, pa[1] - a.normal[1] * wall * sgn];
      const ib: Pt = [pb[0] - b.normal[0] * wall * sgn, pb[1] - b.normal[1] * wall * sgn];
      const f = side(a.normal[0] * sgn, a.normal[1] * sgn);
      // the slab's edge (or the retaining wall down to the ground) and the parapet over it, only
      // where the side does not lie on another deck's pavement: a merge is one surface, with no
      // wall and no slab end across it
      const ha = deckHeight(deck, i - 1, ...pa), hb = deckHeight(deck, i, ...pb);
      const tail = tails.get(sgn * i);
      // A ramp is guarded by the drop beside it, not by its height over its own axis: across a
      // slope the lower side falls away first. Narrow driveways and paths keep their sides open.
      const fall = (p: Pt, inner: Pt, h: number) =>
        h - surfaces.driveAt(p[0] + (p[0] - inner[0]) / wall * 0.8 * toMerc, p[1] + (p[1] - inner[1]) / wall * 0.8 * toMerc);
      const steep = !sides.plate && Math.min(a.half, b.half) >= 2.4 * toMerc + wall
        && Math.max(fall(pa, ia, ha), fall(pb, ib, hb)) > GUARD_DROP;
      for (const run of tail?.runs ?? parapetRuns(deck, i, sgn, half, plan, selfId, sides.covered)) {
        const [t0, t1] = run, guard = high || steep || tail?.guard === run;
        const p0 = lerp(pa, pb, t0), p1 = lerp(pa, pb, t1), i0 = lerp(ia, ib, t0), i1 = lerp(ia, ib, t1);
        const h0 = ha + (hb - ha) * t0, h1 = ha + (hb - ha) * t1;
        const foot = (t: number, h: number): [number, number] => solid ? [bedA + (bedB - bedA) * t, -EMBANK_DEPTH] : [h, -SLAB];
        const foot0 = foot(t0, h0), foot1 = foot(t1, h1), skirt = shade(solid ? EMBANK : CONCRETE, f);
        // under a parapet it is drawn with it, see buildParapets
        if (!guard) {
          const lip = (t: number) => !solid || !deck.approach ? 0.05 : (1 - t) * deckLift(deck, i - 1) + t * deckLift(deck, i);
          builder.quad([[...p0, ...foot0], [...p1, ...foot1], [...p1, h1, lip(t1)], [...p0, h0, lip(t0)]], skirt);
        }
        // the wall stops a car, and only the wall: a body under the whole width also stood
        // across every road that joins this one a hand lower at its edge
        if (solid && high) builder.bridgeSolids.push(...p0, ...p1, ...i1, ...i0, foot0[0] - 1.5, h0 + 0.05, foot1[0] - 1.5, h1 + 0.05, 0);
        if (deck.gallery) {
          galleryWall(builder, p0, p1, h0, toMerc);
          roofStart = Math.min(roofStart, t0);
          roofEnd = Math.max(roofEnd, t1);
        }
        if (!guard) continue;
        builder.parapets.push({a:{p:p0,inner:i0,h:h0,foot:foot0},b:{p:p1,inner:i1,h:h1,foot:foot1},
          skirt, face:shade(CONCRETE,f), back:shade(CONCRETE,1.05-f*0.25), cap:PARAPET_TOP});
      }
    }
    if (mapped) continue;
    const sidePoint = (section: typeof a, sgn: number): Pt => {
      if (seam?.side === sgn) return section === a ? seam.a : seam.b;
      const w = reach(section === a ? i-1 : i, sgn);
      if (w == null) return sgn > 0 ? section.left : section.right;
      return [section.x + section.normal[0] * w * sgn, section.z + section.normal[1] * w * sgn];
    };
    const al = sidePoint(a, 1), ar = sidePoint(a, -1), bl = sidePoint(b, 1), br = sidePoint(b, -1);
    if (solid && sides.solid && high) {
      abutment(i - 1, i, al, ar);
      abutment(i, i - 1, br, bl);
    }
    // At a pedestrian landing the path can end on the carriageway.
    // Stop the canopy with its last wall, before the open crossing.
    if (roofEnd > roofStart) {
      const start = a.h + (b.h - a.h) * roofStart, end = a.h + (b.h - a.h) * roofEnd;
      builder.quad([[...lerp(al, bl, roofStart), start, GALLERY_TOP], [...lerp(al, bl, roofEnd), end, GALLERY_TOP],
        [...lerp(ar, br, roofEnd), end, GALLERY_TOP], [...lerp(ar, br, roofStart), start, GALLERY_TOP]], PARAPET_TOP);
    }
    if (!solid) {
      // On bends and forks a section need not be perpendicular to the
      // centreline. Projecting the car onto the first edge of such a quad
      // can hit the underside of the very road it is driving on.
      if (!deck.bank && deck.half && (seam || a.normal[0] !== b.normal[0] || a.normal[1] !== b.normal[1])) {
        for (const { corners } of roadPavement(deck, half)[i]) for (const j of [1, 2]) {
          const p = corners[0], q = corners[j], r = corners[j+1];
          if (Math.abs((q[0]-p[0])*(r[1]-p[1]) - (q[1]-p[1])*(r[0]-p[0])) < 1e-7) continue;
          builder.bridgeSolids.push(p[0], p[1], q[0], q[1], r[0], r[1],
            r[2]-SLAB, r[2], p[2]-SLAB, p[2], q[2]-SLAB, q[2], 2);
        }
      } else builder.bridgeSolids.push(...al, ...bl, ...br, ...ar, a.h - SLAB, a.h, b.h - SLAB, b.h, 1);
      builder.quad([[...al, a.h, -SLAB], [...bl, b.h, -SLAB], [...br, b.h, -SLAB], [...ar, a.h, -SLAB]], UNDERSIDE, 'down');
    }
    if (sides.plate) {
      const saved = builder.captureSurface; builder.captureSurface = true;
      if (bankPlate(builder, deck, [[...al, a.h, 0.04], [...bl, b.h, 0.04], [...br, b.h, 0.04], [...ar, a.h, 0.04]], sides.plate)) {
        sides.bankContacts?.add(i);
      }
      builder.captureSurface = saved;
    }
  }
  if (sides.truss) deckTruss(builder, deck, half, toMerc, up, (i, sgn) => onSlab(i) || reach(i-1, sgn) != null || reach(i, sgn) != null || deckSideCovered(deck, i, sgn, half, plan, selfId));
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
    const { cx, cz, h, ux, uz } = at;
    const vx = -uz, vz = ux;                           // across
    const along = PIER_ALONG * toMerc, across = half * 0.8;
    const corner = (a: number, b: number): Pt => [cx + ux * along * a + vx * across * b, cz + uz * along * a + vz * across * b];
    const ring = [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)];
    // The span's grade samples may both be on a bank. Sink the entire
    // pier, including its collision shape, into the lowest part of its base.
    let bed = at.bed;
    for (const a of [-1, 0, 1]) for (const b of [-1, -0.5, 0, 0.5, 1]) {
      bed = Math.min(bed, groundAt(...corner(a, b)));
    }
    builder.bridgeSolids.push(...ring[0], ...ring[1], ...ring[2], ...ring[3], bed - 1.5, h - SLAB, bed - 1.5, h - SLAB, 0);
    for (let e = 0; e < 4; e++) {
      const [px, pz] = ring[e], [qx, qz] = ring[(e + 1) % 4];
      const ex = qx - px, ez = qz - pz, el = Math.hypot(ex, ez) || 1;
      const f = side(ez / el, -ex / el);
      builder.quad([[px, pz, bed, -1.5], [qx, qz, bed, -1.5], [qx, qz, h, -SLAB], [px, pz, h, -SLAB]], shade(CONCRETE, f * 0.92));
    }
  }
}

/** Two pieces of ground road turning by less than this share one cross section. */
const SHARED_TURN = Math.cos(20 * Math.PI / 180);
/**
 * Where two pieces of ground road meet, and nothing else does, they end on one cross section half-way
 * between them, as decks do: the wheel paths and the dark gutter run on round the bend, and there is nothing
 * to fill on its outside nor to cut away on its inside. One line or the ends of two, it makes no difference.
 * Everywhere else the paths fade out: at a junction, at the foot of a deck, at a dead end. `away`: how far
 * a point is from there along the roads, however short their pieces are.
 */
function groundJoints(roads: [Way, XY[][]][], k: number, toMerc: number, stops: (q: XY) => boolean, extent: number, onEdge: (q: XY) => boolean) {
  type Arm = { x: number; z: number; length: number; half: number; lift: number; to: string };
  /** `ways`: every piece of road from here. `arms`: the directions they go, of which two tiles' copies of one road share one. */
  const nodes = new Map<string, { q: XY; arms: Arm[]; ways: Pick<Arm, 'to' | 'length'>[]; stops: boolean; edge: boolean }>();
  // The height solver hands its points back a last digit off, and two tiles differ by as much.
  const key = (q: XY) => Math.round(q.x * 100) + ',' + Math.round(q.y * 100);
  /** where a piece of road leaves or enters the tile */
  const crossing = (p: XY, q: XY): XY | undefined => {
    for (const rim of [0, extent]) {
      if ((p.x - rim) * (q.x - rim) < 0) { const y = p.y + (q.y - p.y) * (rim - p.x) / (q.x - p.x); if (y >= 0 && y <= extent) return { x: rim, y }; }
      if ((p.y - rim) * (q.y - rim) < 0) { const x = p.x + (q.x - p.x) * (rim - p.y) / (q.y - p.y); if (x >= 0 && x <= extent) return { x, y: rim }; }
    }
  };
  for (const [way, lines] of roads) {
    if (way.foot || way.rail || way.width == null) continue;
    const half = way.width / 2 * toMerc, lift = way.lift ?? 0;
    // Where a road crosses the tile's edge the neighbour's copy of it goes on, with its own points.
    for (const line of lines.map(line => line.flatMap((q, n) => { const e = line[n + 1] && crossing(q, line[n + 1]); return e ? [q, e] : [q]; }))) line.forEach((q, n) => {
      const at = key(q);
      let node = nodes.get(at);
      if (!node) nodes.set(at, node = { q, arms: [], ways: [], stops: false, edge: onEdge(q) });
      node.stops ||= stops(q);
      for (const o of [line[n - 1], line[n + 1]]) {
        const length = o ? Math.hypot(o.x - q.x, o.y - q.y) * k : 0;
        if (length <= 1e-6) continue;
        const arm = { x: (o.x - q.x) * k / length, z: (o.y - q.y) * k / length, length, half, lift, to: key(o) };
        node.ways.push(arm);
        const same = node.arms.findIndex(a => a.x * arm.x + a.z * arm.z > 0.9998);
        if (same < 0) node.arms.push(arm); else if (node.arms[same].length < length) node.arms[same] = arm;
      }
    });
  }
  const rim = [...nodes].filter(([, { edge }]) => edge);
  for (const [, a] of rim) for (const [to, b] of rim) if (a !== b && Math.hypot(a.q.x - b.q.x, a.q.y - b.q.y) < 3) a.ways.push({ to, length: 0 });
  const sections = new Map<string, Pt>(), away = new Map<string, number>(), queue: string[] = [];
  for (const [at, { arms, stops, edge }] of nodes) {
    const [a, b] = arms, cos = arms.length === 2 ? -(a.x * b.x + a.z * b.z) : -1;
    if (cos > SHARED_TURN && Math.abs(a.half - b.half) < 1e-3 * toMerc && a.lift === b.lift &&
      a.half * Math.sqrt((1 - cos) / (1 + cos)) < 0.49 * Math.min(a.length, b.length)) {
      const x = b.x - a.x, z = b.z - a.z, scale = 2 * a.half / (x * x + z * z);
      sections.set(at, [-z * scale, x * scale]);
      if (!stops) continue;
    } else if (edge && arms.length === 1) continue;
    if (!arms.length) continue;
    away.set(at, 0);
    queue.push(at);
  }
  for (let from = queue.shift(); from !== undefined; from = queue.shift()) for (const { to, length } of nodes.get(from)!.ways) {
    const d = away.get(from)! + length;
    if (d < FADED * toMerc && d < (away.get(to) ?? Infinity)) { away.set(to, d); queue.push(to); }
  }
  const from = (q: XY) => away.get(key(q)) ?? Infinity;
  return {
    section: (q: XY) => sections.get(key(q)),
    /** at the end `q` of the piece p-q; beyond the tile's edge as if it went on from there evenly */
    away: (p: XY, q: XY) => { const e = crossing(p, q); return e ? Math.min(from(q), from(e) - Math.hypot(q.x - e.x, q.y - e.y) * k) : from(q); }
  };
}

/** Render and wheel support share one sheet from parapet to parapet.
 * The neighbouring tile calls the same routine for its collision fringe. */
function deckTop(builder: DeckBuilder, deck: Deck, plan: Map<number, Planned>,
  way: Way, half: number, rgb: [number, number, number], toMerc: number) {
  if (way.foot) {
    deckRibbon(builder, deck, half, 0.13, rgb, plan, true);
    deckRibbon(builder, deck, way.width! * toMerc / 2, 0.18, rgb, plan);
    return;
  }
  const pieces = roadPavement(deck, half);
  for (let i = 1; i < pieces.length; i++) for (const { corners } of pieces[i]) builder.quad(corners, rgb, 'up');
  forkCaps(builder, deck, plan, rgb, way.bridge);
}

/** The plan's fork nodes (three or more deck arms meet), and the ones already capped in this tile. */
const forkNodes = new WeakMap<Map<number, Planned>, { forks: Set<number>; done: Set<number> }>();

/**
 * A round plate where three or more deck ends meet. Every arm ends square to
 * its own axis, so between two arms that part at an angle a wedge of the deck was missing on the
 * outside of the fork: a hole through the bridge. The plate (as wide as the deck there) fills it,
 * with the slab's underside below it where the deck stands over open air.
 */
function forkCaps(builder: DeckBuilder, deck: Deck, plan: Map<number, Planned>, rgb: [number, number, number], open: boolean) {
  if (!deck.nodes || !deck.half) return;
  let known = forkNodes.get(plan);
  if (!known) {
    const arms = new Map<number, number>();
    const through = new Set<number>();
    for (const planned of plan.values()) for (const d of planned.decks) {
      if (!d.nodes) continue;
      // The unbroken ribbon already closes a T junction. A horizontal
      // plate over its slope leaves a second lip a few metres downstream.
      for (let i = 1; i + 1 < d.nodes.length; i++) through.add(d.nodes[i]);
      if (d.seams?.has(1)) through.add(d.nodes[0]);
      if (d.seams?.has(d.nodes.length - 1)) through.add(d.nodes[d.nodes.length - 1]);
      for (let i = 1; i < d.nodes.length; i++) for (const id of [d.nodes[i - 1], d.nodes[i]]) arms.set(id, (arms.get(id) ?? 0) + 1);
    }
    known = { forks: new Set([...arms].filter(([id, count]) => count >= 3 && !through.has(id)).map(([id]) => id)), done: new Set() };
    forkNodes.set(plan, known);
  }
  const STEPS = 12;
  for (const i of [0, deck.pts.length - 1]) {
    const id = deck.nodes[i];
    if (!known.forks.has(id) || known.done.has(id)) continue;
    known.done.add(id);
    const [x, z] = deck.pts[i], h = deck.h[i], r = deck.half[i];
    const top = ([u, v]: Pt): [number, number, number, number] => [u, v, deckHeight(deck, i, u, v), deckLift(deck, i) - 0.01];
    let rim: Pt[] = Array.from({ length: STEPS }, (_, q) =>
      [x + Math.cos(q / STEPS * Math.PI * 2) * r, z + Math.sin(q / STEPS * Math.PI * 2) * r]);
    // Only the outside wedge needs a cap. A full disk over a descending
    // arm creates a step one radius from the fork. Clip at the actual
    // end sections (which can be skewed), leaving a tiny overlap at seams.
    for (const { deck: arm, n } of deckPiecesAt(plan, x, z)) {
      const j = arm.nodes?.[n] === id ? n : arm.nodes?.[n - 1] === id ? n - 1 : -1;
      if (j < 0) continue;
      const { normal: [nx, nz] } = deckSections(arm, r, true)[j];
      const sign = j === n ? 1 : -1;
      const a = nz * sign, b = -nx * sign;
      rim = clipHalf(rim, a, b, 0.002 * r - a * x - b * z);
    }
    for (let j = 0; j < rim.length; j++) {
      const p = rim[j], q = rim[(j + 1) % rim.length];
      builder.triangle([top([x, z]), top(p), top(q)], rgb, 'up');
      if (open && h - deck.bed[i] > 1.2) builder.triangle([[x, z, h, -SLAB], [...p, h, -SLAB], [...q, h, -SLAB]], UNDERSIDE, 'down');
    }
  }
}

/** a railway bridge's half width (m), and its deck plate */
const RAIL_DECK_HALF = 3.4;
const RAIL_PLATE = hex('#77736c');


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
 * Across each joint the bed and both railheads end on the same section. Split the UVs
 * along the quad diagonal before terrain clipping so both edges meet at the same sleeper.
 */
function bedTriangle(bed: RoadBuilder, a: Pt, b: Pt, c: Pt, u0: number, u1: number, v0: number, v1: number, y: number, color: [number, number, number]) {
  const bx = b[0] - a[0], bz = b[1] - a[1], cx = c[0] - a[0], cz = c[1] - a[1];
  const det = bx * cz - bz * cx;
  if (Math.abs(det) < 1e-9) return;
  const du = (u1 - u0) / det, dv = (v1 - v0) / det;
  bed.uvAt = (x, z) => {
    const dx = x - a[0], dz = z - a[1];
    return [u0 + (bx * dz - bz * dx) * du, v0 + (dx * cz - dz * cx) * dv];
  };
  bed.tri(a, b, c, y, color);
}

function trackStrip(out: RoadBuilder, a: TrackSection, b: TrackSection, offset: number, half: number, y: number, color: [number, number, number], left = 1, right = -1, bank?: Surfaces) {
  const edge = (p: TrackSection, distance: number): Pt => [p.x + p.normal[0] * distance, p.z + p.normal[1] * distance];
  const al = edge(a, offset + half), ar = edge(a, offset - half);
  const bl = edge(b, offset + half), br = edge(b, offset - half);
  if (a.h != null && b.h != null) {
    // At a landing the ballast and steel follow the same contact line as
    // the wider deck, each with its own offset and continuous sleeper UVs.
    if (bank) {
      const strip: [number, number, number, number, number, number][] = [
        [...al, a.h, y, left, a.v], [...bl, b.h, y, left, b.v],
        [...br, b.h, y, right, b.v], [...ar, a.h, y, right, a.v],
      ];
      for (const i of [1, 2]) fitBank([strip[0], strip[i], strip[i+1]], bank.cell, bank.groundAt, y, face => {
        out.triangle(face, color, 'up');
        if (out.uvs) for (const p of face) out.uvs.push(p[4], p[5]);
      });
      return;
    }
    out.quad([[...al, a.h, y], [...bl, b.h, y], [...br, b.h, y], [...ar, a.h, y]], color, 'up');
    out.uvs?.push(left, a.v, left, b.v, right, b.v, right, a.v);
  } else if (out.uvs) {
    bedTriangle(out, al, bl, ar, left, right, a.v, b.v, y, color);
    bedTriangle(out, br, ar, bl, right, left, b.v, a.v, y, color);
    out.uvAt = null;
  } else {
    out.tri(al, bl, ar, y, color);
    out.tri(ar, bl, br, y, color);
  }
}

type TrackLine = { line: XY[]; kind: RailLineKind };
const sameTrack = (a: RailLineKind, b: RailLineKind) => a.tram === b.tram && a.gauge === b.gauge && a.wired === b.wired;

/** One track, however many map features it is cut into. Lines that meet end to end are
 * one rail: they share the section at the joint, the sleeper phase and the masts' spacing.
 * At a switch the straightest pair carries on and the branch starts from its side. */
function joinTracks(lines: TrackLine[]): TrackLine[] {
  const key = (p: XY) => p.x + ',' + p.y;
  const tips = new Map<string, { i: number; end: 0 | 1; dx: number; dy: number }[]>();
  lines.forEach(({ line }, i) => {
    if (line.length < 2) return;
    for (const end of [0, 1] as const) {
      const p = end ? line[line.length - 1] : line[0], q = end ? line[line.length - 2] : line[1];
      const len = Math.hypot(p.x - q.x, p.y - q.y);
      if (!len) continue;
      const tip = { i, end, dx: (p.x - q.x) / len, dy: (p.y - q.y) / len }, list = tips.get(key(p));
      if (list) list.push(tip); else tips.set(key(p), [tip]);
    }
  });
  // the line each end runs on into
  const next = new Map<string, { i: number; end: 0 | 1 }>();
  for (const list of tips.values()) {
    const pairs: { a: typeof list[number]; b: typeof list[number]; cos: number }[] = [];
    for (let m = 0; m < list.length; m++) for (let n = m + 1; n < list.length; n++) {
      const a = list[m], b = list[n], cos = -(a.dx * b.dx + a.dy * b.dy);
      if (a.i !== b.i && cos > 0.7 && sameTrack(lines[a.i].kind, lines[b.i].kind)) pairs.push({ a, b, cos });
    }
    for (const { a, b } of pairs.sort((p, q) => q.cos - p.cos)) {
      if (next.has(a.i + ':' + a.end) || next.has(b.i + ':' + b.end)) continue;
      next.set(a.i + ':' + a.end, b);
      next.set(b.i + ':' + b.end, a);
    }
  }
  const out: TrackLine[] = [], done = new Set<number>();
  const walk = (i: number, from: 0 | 1) => {
    const line: XY[] = [];
    for (let at: { i: number; end: 0 | 1 } | undefined = { i, end: from }; at && !done.has(at.i);) {
      done.add(at.i);
      const piece: XY[] = at.end ? lines[at.i].line.slice().reverse() : lines[at.i].line;
      for (let j = line.length ? 1 : 0; j < piece.length; j++) line.push(piece[j]);
      at = next.get(at.i + ':' + (1 - at.end));
    }
    out.push({ line, kind: lines[i].kind });
  };
  // open ends first, what is left are closed loops
  lines.forEach((_, i) => {
    if (done.has(i)) return;
    if (!next.has(i + ':0')) walk(i, 0);
    else if (!next.has(i + ':1')) walk(i, 1);
  });
  lines.forEach((_, i) => { if (!done.has(i)) walk(i, 0); });
  return out;
}

/** how far (m) the drawn bend may leave the mapped corner: less than a car's own overhang there */
const RAIL_EASE = 0.45;

/** The arc in place of the corner `q` between `a` and `b`: points on the circle touching both chords,
 * one to about two degrees of the bend. null: no visible corner there, or no room for an arc. */
function railArc(a: XY, q: XY, b: XY, unitsPerMeter: number, extent: number) {
  const ux = q.x - a.x, uy = q.y - a.y, vx = b.x - q.x, vy = b.y - q.y;
  const dot = ux * vx + uy * vy, cross = ux * vy - uy * vx, turn = Math.abs(cross);
  if (turn <= dot * 0.085 || turn >= dot * 1.2) return null;
  const u = Math.hypot(ux, uy), v = Math.hypot(vx, vy), angle = Math.atan2(turn, dot);
  // The arc must not cross the seam: the next tile does not know of this corner.
  const seam = Math.min(q.x, extent - q.x, q.y, extent - q.y);
  const tangent = Math.min(0.48 * u, 0.48 * v, seam, RAIL_EASE * unitsPerMeter / Math.tan(angle / 4));
  if (tangent <= 0.5 * unitsPerMeter) return null;
  const radius = tangent / Math.tan(angle / 2), side = Math.sign(cross), steps = Math.min(16, Math.ceil(angle / 0.035));
  const dx = ux / u, dy = uy / u;
  return Array.from({ length: steps + 1 }, (_, n) => {
    const t = angle * n / steps, along = radius * Math.sin(t) - tangent, across = side * radius * (1 - Math.cos(t));
    const w = (2 * n / steps - 1) * tangent;
    return {
      x: q.x + dx * along - dy * across, y: q.y + dy * along + dx * across,
      /** the way the track runs here */
      dx: dx * Math.cos(t) - side * dy * Math.sin(t), dy: dy * Math.cos(t) + side * dx * Math.sin(t),
      /** how far it is from the corner towards `a` (below 0) or `b`, as a share of that side */
      to: w / (w < 0 ? u : v),
    };
  });
}

/** Steel bends, it has no corners: lay an arc in place of every visible one. The trains run
 * along the mapped chords, so the arc stays within RAIL_EASE of them, and leaves endpoints,
 * tile seams and switch tips alone. */
function railCurve(line: XY[], unitsPerMeter: number, extent: number) {
  let out: XY[] | undefined;
  const margin = 4 * unitsPerMeter;
  for (let i = 1; i + 1 < line.length; i++) {
    const q = line[i];
    const inside = q.x > margin && q.x < extent - margin && q.y > margin && q.y < extent - margin;
    const arc = inside && railArc(line[i - 1], q, line[i + 1], unitsPerMeter, extent);
    if (arc) (out ??= line.slice(0, i)).push(...arc.map(({ x, y }) => ({ x, y })));
    else out?.push(q);
  }
  out?.push(line[line.length - 1]);
  return out ?? line;
}

/** The same arc for a track on its deck, whose stations already carry their height. `part` is the
 * deck piece a section starts. The deck keeps its corner: the arc stays well inside its width. */
function railCurveOnDeck(sections: (TrackSection & { h: number; part: number })[], toMerc: number, span: number) {
  return sections.flatMap((q, i) => {
    const a = sections[i - 1], b = sections[i + 1];
    if (!a || !b) return [q];
    const flat = ({ x, z }: TrackSection): XY => ({ x, y: z });
    const arc = railArc(flat(a), flat(q), flat(b), toMerc, span);
    if (!arc) return [q];
    const flip = (a.z - q.z) * q.normal[0] + (q.x - a.x) * q.normal[1] < 0 ? -1 : 1;
    return arc.map(({ x, y, dx, dy, to }) => {
      const s = to < 0 ? a : b, f = Math.abs(to);
      return {
        x, z: y, h: q.h + (s.h - q.h) * f, v: q.v + (s.v - q.v) * f,
        normal: [-dy * flip, dx * flip] as Pt, part: to < 0 ? a.part : q.part,
      };
    });
  });
}

/** Intersection of the two offset lines, bounded at hairpins and tiny map segments. */
function railJoint(nx: number, nz: number, dx: number, dz: number, length: number, half: number): Pt {
  const next = Math.hypot(dx, dz);
  if (next < 1e-9) return [nx, nz];
  const sx = nx - dz / next, sz = nz + dx / next;
  const sum = Math.hypot(sx, sz);
  if (sum < 1e-6) return [nx, nz];
  const limit = 0.45 * Math.min(length, next) / half;
  const scale = Math.min(2 / sum, 1.5, Math.sqrt(1 + limit * limit)) / sum;
  return [sx * scale, sz * scale];
}

/** the top of the steel over the ground (m), clear of the asphalt at a crossing, and over a deck */
const GROUND_HEAD = 0.22, DECK_HEAD = 0.115;

function railTracks(builder: RoadBuilder, layer: VectorTile['layers'][string], k: number, at: Surfaces, bridges: number[], ways: Map<number, Way>, plan: Map<number, Planned>, masts: RailMast[], bed: RoadBuilder, spans: ReturnType<typeof bridgeSpans>, covered?: SlabCover) {
  const toMerc = at.toMerc, groundAt = at.driveAt;
  const ballast = hex('#6c665f'), head = hex('#b4bac0'), groove = hex('#26282b');
  const wire = hex('#2a2d30');
  const MAST_STEP = 55;
  // A tilted ribbon is visible from the street as well as from above. Sample at
  // supports and midspans instead of cutting two overhead wires at every DEM edge.
  const overhead = (ax: number, az: number, ah: number, bx: number, bz: number, bh: number,
    nx: number, nz: number, sagA: number, sagB: number) => {
    const dx = nx * 0.032 * toMerc, dz = nz * 0.032 * toMerc;
    // At low clearances both wires can poke through a bridge and cross
    // its paint. Lower the pair only where a deck passes above the track.
    const cuts: [number, number][] = [];
    const ceiling = RAIL_CATENARY_HEIGHT + SLAB + 0.05, mid = (ceiling + 1) / 2;
    for (const {deck, n} of deckPiecesAt(plan, (ax+bx)/2, (az+bz)/2)) {
      if (deck.bank) continue;
      pavementIntervals(deck, 0, n, [ax, az], [bx, bz], ah + mid, bh + mid, cuts, mid - 1);
    }
    const from = cuts.reduce((t, c) => Math.min(t, c[0]), 1);
    const to = cuts.reduce((t, c) => Math.max(t, c[1]), 0);
    const line = (y0: number, y1: number, low: number) => {
      const point = (t: number, lift: number, side: number): [number,number,number,number] => [
        ax + (bx-ax)*t + side*dx, az + (bz-az)*t + side*dz, ah + (bh-ah)*t, lift + side*0.034,
      ];
      const span = (a: number, b: number, h0: number, h1: number) =>
        builder.quad([point(a,h0,0), point(b,h1,0), point(b,h1,1), point(a,h0,1)], wire);
      if (!cuts.length) return span(0, 1, y0, y1);
      if (from > 0) span(0, from, y0, low);
      span(from, to, low, low);
      if (to < 1) span(to, 1, low, y1);
    };
    const underside = ROAD_CLEARANCE_MIN - SLAB;
    line(RAIL_CONTACT_HEIGHT, RAIL_CONTACT_HEIGHT, underside - 0.2);
    line(RAIL_CATENARY_HEIGHT - sagA, RAIL_CATENARY_HEIGHT - sagB, underside - 0.05);
  };
  bed.groundAt = groundAt;
  builder.groundAt = groundAt;
  // Pair physical tracks, including multiple lines of one MVT feature.
  // Intersect each station normal with the adjacent centreline so bends
  // and differing segmentation give one width at both ends of a joint.
  const railDecks = new Set<Deck>();
  for (const [id,way] of ways) if (way.rail && !way.tram) {
    for (const deck of plan.get(id)?.decks ?? []) railDecks.add(deck);
  }
  const besideDeck = (deck: Deck) => {
    const sections = deckSections(deck, RAIL_DECK_HALF*toMerc, true);
    const widths = sections.map(({x,z,h,normal: [nx,nz]}) => {
      const pair = [Infinity, Infinity];
      for (const {deck: other, n} of deckPiecesAt(plan,x,z)) {
        if (other === deck || !railDecks.has(other)) continue;
        const [ax,az] = other.pts[n-1], [bx,bz] = other.pts[n];
        const dx = bx-ax, dz = bz-az, det = nx*dz-nz*dx;
        if (Math.abs(det) < 0.95*Math.hypot(dx,dz)*Math.hypot(nx,nz)) continue;
        const t = ((ax-x)*nz-(az-z)*nx)/det;
        if (t < -1e-6 || t > 1+1e-6 || Math.abs(h-other.h[n-1]-t*(other.h[n]-other.h[n-1])) > ONE_SURFACE) continue;
        const across = ((ax-x)*dz-(az-z)*dx)/det, distance = Math.abs(across);
        if (distance < 2.5*toMerc || distance > RAIL_PAIR_WIDTH*toMerc) continue;
        const side = across < 0 ? 0 : 1;
        pair[side] = Math.min(pair[side], distance);
      }
      return pair;
    });
    return (n: number, sign: number) => {
      const side = sign < 0 ? 0 : 1, distance = widths[n][side];
      if (!Number.isFinite(distance)) return null;
      if (widths[n-1]?.[side] === Infinity || widths[n+1]?.[side] === Infinity) return 2*sections[n].half;
      return distance;
    };
  };
  const tracks: RailPiece[] = [];
  // Only free track ends need an end support. Junctions, bridge cuts
  // and tile edges carry the wire on to another piece of railway.
  const railNodes = new Map<number, number>();
  const node = (p: XY) => p.y * (layer.extent + 1) + p.x;
  const interior = (p: XY) => p.x > 0 && p.y > 0 && p.x < layer.extent && p.y < layer.extent;
  for (const way of ways.values()) if (way.rail && !way.tram) {
    for (const line of way.lines) for (const p of line) if (interior(p)) {
      railNodes.set(node(p), (railNodes.get(node(p)) ?? 0) + 1);
    }
  }
  const terminal = (p: XY) => interior(p) && railNodes.get(node(p)) === 1;
  const onGround: TrackLine[] = [];
  // Where a track comes down from its deck, the ground piece takes over the deck's own section.
  const touchdowns = new Map<string, Pt>(), groundEnds = new Set<string>();
  const spot = (x: number, z: number) => Math.round(x * 100) + ',' + Math.round(z * 100);
  for (const [i, way] of ways) {
    const kind = railKind(layer.feature(i).properties);
    if (kind) for (const line of plan.get(i)?.rest ?? way.lines) {
      onGround.push({ line, kind });
      for (const p of [line[0], line[line.length - 1]]) if (p) groundEnds.add(spot(p.x * k, p.y * k));
    }
  }
  const tracksOf = (kind: RailLineKind, bridge = false) => {
    const { tram } = kind;
    const gauge = kind.gauge * toMerc;
    // Scale the painted rail feet with the gauge, including narrow gauge and funiculars.
    const halfBed = TRACK_HALF * gauge / RAIL_HALF_GAUGE;
    const track = (a: TrackSection, b: TrackSection, bank?: Surfaces) => {
      if (!tram) {
        if (a.h == null) tracks.push({ a, b, half: halfBed });
        else trackStrip(bed, a, b, 0, halfBed, 0.06, ballast, 1, -1, bank);
      }
      // The steel alone clears asphalt at level crossings. Trams sit in a recessed groove.
      const headY = a.h == null ? GROUND_HEAD : tram ? 0.19 : DECK_HEAD;
      // The last deck piece brings the steel to the height it has on the ground.
      const meet = (p: TrackSection) => tram || p.h == null || !groundEnds.has(spot(p.x, p.z)) ? p : { ...p, h: p.h + GROUND_HEAD - DECK_HEAD };
      const headA = meet(a), headB = meet(b);
      for (const side of [-1, 1]) {
        if (tram) trackStrip(builder, a, b, side * gauge, 0.07 * toMerc, 0.185, groove);
        trackStrip(builder, headA, headB, side * gauge, 0.032 * toMerc, headY, head, 1, -1, bank);
      }
      // The road wearing course sits above the sleepers on a raised
      // crossing. Continue just the two steel heads over its triangles.
      if (tram || bridge || a.h == null || b.h == null) return;
      for (const { deck, n } of deckPiecesAt(plan, (a.x + b.x) / 2, (a.z + b.z) / 2)) {
        if (!deck.approach) continue;
        for (const side of [-1, 1]) {
          const offset = (p: TrackSection): Pt => [p.x + side * gauge * p.normal[0], p.z + side * gauge * p.normal[1]];
          const p = offset(a), q = offset(b);
          const cuts: [number, number][] = [];
          pavementIntervals(deck, 0, n, p, q, a.h, b.h, cuts);
          const section = (t: number) => {
            const x = p[0] + (q[0] - p[0]) * t, z = p[1] + (q[1] - p[1]) * t;
            const h = pavementHeight(deck, 0, n, x, z, true);
            return h == null ? null : { x, z, h, v: 0, normal: a.normal };
          };
          for (const [lo, hi] of cuts) {
            const start = section(lo), end = section(hi);
            if (start && end) trackStrip(builder, start, end, 0, 0.032 * toMerc, 0.02, head);
          }
        }
      }
    };
    return { halfBed, track };
  };
  for (const [i, way] of ways) {
    const kind = railKind(layer.feature(i).properties);
    if (!kind) continue;
    const { tram } = kind, { halfBed, track } = tracksOf(kind, way.bridge);
    for (const deck of plan.get(i)?.decks ?? []) {
      // a railway bridge is wider than its track (walkways, cable runs) and carries a truss;
      // tracks side by side share one plate
      const half = (tram ? 2.1 : RAIL_DECK_HALF) * toMerc;
      const bankContacts = new Set<number>();
      deckStructure(builder, deck, half, at, plan, i, {
        spans, solid: !way.bridge && !deck.overpass, covered, bankContacts,
        // Rails in the street lie in its asphalt. Where a raised tram runs beside the lane, or on
        // its own, that asphalt is its own top: without it there was a pit up to the guard.
        ...(tram ? { plate: hex(ASPHALT) } : { beside: besideDeck(deck), plate: RAIL_PLATE, truss: way.bridge }),
      });
      pushDeck(bridges, deck, half);
      const sections = deckSections(deck, halfBed);
      for (const { x, z, normal } of [sections[0], sections[sections.length - 1]]) touchdowns.set(spot(x, z), normal);
      // The groove sits only millimetres above the asphalt. Even the
      // small grade difference between staggered samples can bury it.
      if (tram) for (const section of sections) {
        for (const { id, deck: road, n } of deckPiecesAt(plan, section.x, section.z)) {
          const street = ways.get(id);
          if (!street || street.rail || street.foot || street.level !== way.level) continue;
          const h = pavementHeight(road, road.half?.[n] ?? half, n, section.x, section.z, true);
          if (h == null || Math.abs(h - 0.18 - section.h) > ONE_SURFACE) continue;
          section.h = h - 0.18;
          break;
        }
      }
      const stations = sections.map((section, n) => ({ ...section, v: deck.s[n] / (toMerc * TRACK_REPEAT), part: n + 1 }));
      const steel = tram ? stations : railCurveOnDeck(stations, toMerc, layer.extent * k);
      for (let n = 1; n < steel.length; n++)
        track(steel[n - 1], steel[n], bankContacts.has(steel[n - 1].part) ? deck.bank : undefined);
      for (let n = 1; kind.wired && n < sections.length; n++) {
        const a = sections[n - 1], b = sections[n];
        overhead(a.x, a.z, a.h, b.x, b.z, b.h, ...a.normal, 0, 0);
      }
    }
  }
  for (const { line: source, kind } of joinTracks(onGround)) {
    const { tram } = kind, { halfBed, track } = tracksOf(kind);
    const line = tram ? source : railCurve(source, toMerc / k, layer.extent);
    const landing = (x: number, z: number, nx: number, nz: number): Pt | undefined => {
      const n = touchdowns.get(spot(x, z)), dot = n && n[0] * nx + n[1] * nz;
      return !n || Math.abs(dot!) < 0.7 ? undefined : dot! < 0 ? [-n[0], -n[1]] : n;
    };
    let previous: TrackSection | undefined;
    let traveled = 0;
    const halfSpan = MAST_STEP / 2;
    let station = 1;
    const sag = (s: number) => 0.2 * (1 - 4 * (s / MAST_STEP - Math.round(s / MAST_STEP)) ** 2);
    for (let j = 0; j + 1 < line.length; j++) {
      const cut = clipSegment(line[j].x, line[j].y, line[j + 1].x, line[j + 1].y, layer.extent);
      if (!cut) continue;
      const [ax, az, bx, bz] = [cut[0] * k, cut[1] * k, cut[2] * k, cut[3] * k];
      const len = Math.hypot(bx - ax, bz - az);
      if (len < 1e-9) continue;
      const nx = -(bz - az) / len, nz = (bx - ax) / len;
      const lenM = len / toMerc;
      const a: TrackSection = previous && Math.abs(previous.x - ax) + Math.abs(previous.z - az) < 1e-6
        ? previous : { x: ax, z: az, normal: landing(ax, az, nx, nz) ?? [nx, nz], v: traveled / TRACK_REPEAT };
      traveled += lenM;
      const next = line[j + 2];
      const normal: Pt = next && cut[2] === line[j + 1].x && cut[3] === line[j + 1].y
        ? railJoint(nx, nz, next.x * k - bx, next.y * k - bz, len, halfBed) : landing(bx, bz, nx, nz) ?? [nx, nz];
      const b: TrackSection = { x: bx, z: bz, normal, v: traveled / TRACK_REPEAT };
      track(a, b);
      previous = b;
      if (!tram) {
        if (kind.wired) {
          let px = ax, pz = az, ph = groundAt(ax, az), drop = sag(traveled - lenM);
          const mast = (x: number, z: number, ground: number) => masts.push({
            x: x + nx * RAIL_MAST_OFFSET * toMerc, z: z + nz * RAIL_MAST_OFFSET * toMerc,
            yaw: Math.atan2(nz, -nx), ground,
          });
          const end = j + 2 === line.length && terminal(line[j + 1]);
          if (j === 0 && terminal(line[0])) {
            mast(ax, az, ph);
            drop = 0;
          }
          for (; station * halfSpan <= traveled; station++) {
            const t = 1 - (traveled - station * halfSpan) / lenM;
            const x = ax + (bx - ax) * t, z = az + (bz - az) * t, h = groundAt(x, z);
            const support = station % 2 === 1;
            const nextDrop = support ? 0 : 0.2;
            overhead(px, pz, ph, x, z, h, nx, nz, drop, nextDrop);
            if (support && !(end && traveled - station * halfSpan < 5)) mast(x, z, h);
            px = x; pz = z; ph = h; drop = nextDrop;
          }
          const bh = groundAt(bx, bz);
          if (end) mast(bx, bz, bh);
          if (px !== bx || pz !== bz) overhead(px, pz, ph, bx, bz, bh, nx, nz, drop, end ? 0 : sag(traveled));
        }
      }
    }
  }
  const rusty = hex('#614537');
  railBed(tracks, toMerc,
    (a,b,half,y,l,r) => trackStrip(bed,a,b,0,half,y,ballast,l,r),
    (a,b,half) => {
      for (const sign of [-1,1]) trackStrip(builder,a,b,sign*half*RAIL_HALF_GAUGE/TRACK_HALF,0.075*toMerc,0.07,rusty);
    });
}


/** the share of a tile round ours whose neighbour roads go into the bridge plan */
const CONTEXT_MARGIN = 0.5;

/** Keep the complete fragment in the neighbour's square. The margin selects
 * roads, without creating artificial junctions and bearings at its edge.
 * Rail gradients can carry a height constraint well beyond half a tile. */
function neighbourWays(neighbours: { dx: number; dy: number; vt: VectorTile }[], extent: number, metres: (y: number) => number): Map<number, Way> {
  const out = new Map<number, Way>();
  const m = extent * CONTEXT_MARGIN;
  neighbours.forEach(({ dx, dy, vt }, n) => {
    const layer = vt.layers.transportation;
    if (!layer) return;
    const scale = extent / layer.extent;
    for (const [i, way] of transportWays(layer, y => scale * metres((y + dy * layer.extent) * scale))) {
      const lines = way.lines
        .flatMap((line) => clipLineBox(line, 0, 0, layer.extent, layer.extent))
        .map((line) => line.map((p) => ({ x: (p.x + dx * layer.extent) * scale, y: (p.y + dy * layer.extent) * scale })))
        .filter((line) => way.bridge || way.rail || clipLineBox(line, -m, -m, extent + m, extent + m).length > 0);
      if (!lines.length) continue;
      out.set(1e7 * (n + 1) + i, { ...way, lines });
    }
  });
  return out;
}

/** Reconstruct through roads before rounding. Both sides see the same two
 * arms, including the bend, even when the source clipped them at the vertex.
 * A match must be reciprocal: an ambiguous fork is not a continuation. */
export function groundRoadLines(ways: Map<number, Way>, extra: Map<number, Way>, plan: Map<number, Planned>, extent: number, tolerance: number) {
  type End = { line: XY[]; start: boolean; p: XY; way: Way; match?: End; score: number };
  const lines = new Map<number, XY[][]>();
  const local: End[] = [], remote: End[] = [];
  const buffered = new Map<XY[], XY[]>();
  const outside = (p: XY) => p.x < 0 || p.y < 0 || p.x > extent || p.y > extent;
  function collect(line: XY[], way: Way, ends: End[]) {
    for (const start of [true, false]) {
      const p = line[start ? 0 : line.length - 1];
      if (line.length >= 2 && (p.x === 0 || p.x === extent || p.y === 0 || p.y === extent)
          && p.x >= 0 && p.x <= extent && p.y >= 0 && p.y <= extent)
        ends.push({ line, start, p, way, score: Infinity });
    }
  }
  // The solver cuts its graph at the tile edge and draws near ends together there. Without a deck the
  // original line is still the authoritative pavement shape, ours and the neighbour's alike.
  const onGround = (id: number, way: Way) => {
    const planned = plan.get(id);
    if (!planned?.decks.length) return way.lines;
    const parts = planned.byLine;
    return parts ? way.lines.flatMap(line => {
      const part = parts.get(line);
      return part?.raised ? part.rest : [line];
    }) : planned.rest;
  };
  for (const [id, way] of ways) {
    if (way.rail || way.bridge) continue;
    const runs = onGround(id, way).flatMap(line => {
      if (!line.some(p => p.x !== line[0].x || p.y !== line[0].y)) return [];
      // Preserve buffered bends (including a turn crossing the same edge
      // twice). Only a single through cut needs endpoint reconciliation.
      if (outside(line[0]) === outside(line[line.length-1])) return [line.slice()];
      const clipped = clipLineBox(line, 0, 0, extent, extent);
      if (clipped.length !== 1) return [line.slice()];
      const run = clipped[0];
      if (!run.some(p => p.x !== run[0].x || p.y !== run[0].y)) return [line.slice()];
      buffered.set(run, line);
      return [run];
    });
    lines.set(id, runs);
    for (const line of runs) collect(line, way, local);
  }
  for (const [id, way] of extra) {
    if (way.rail || way.bridge) continue;
    for (const line of onGround(id, way)) collect(line, way, remote);
  }
  function consider(a: End, b: End, score: number) {
    if (score < a.score) { a.score = score; a.match = b; }
    else if (score === a.score) a.match = undefined;
  }
  for (const a of local) for (const b of remote) {
    if (a.p.x !== b.p.x && a.p.y !== b.p.y) continue;
    const d = Math.hypot(a.p.x-b.p.x, a.p.y-b.p.y);
    if (d > tolerance || a.way.level !== b.way.level || a.way.foot !== b.way.foot ||
        a.way.half !== b.way.half || a.way.source?.split(':')[0] !== b.way.source?.split(':')[0]) continue;
    const score = d + (a.way.source && a.way.source === b.way.source ? 0 : tolerance + 1);
    consider(a, b, score);
    consider(b, a, score);
  }
  for (const a of local) {
    const b = a.match;
    if (!b || b.match !== a) continue;
    if (buffered.has(a.line) && a.p.x === b.p.x && a.p.y === b.p.y) continue;
    buffered.delete(a.line);
    const q = { x: (a.p.x + b.p.x)/2, y: (a.p.y + b.p.y)/2 };
    const arm = b.start ? b.line.slice(1) : b.line.slice(0, -1).reverse();
    // A cut on a straight arm isn't a bend. Keeping it would shorten the
    // rounding radius at the next real vertex (limited by arm length).
    const p = a.line[a.start ? 1 : a.line.length - 2], r = arm[0];
    const ux = q.x - p.x, uy = q.y - p.y, vx = r.x - q.x, vy = r.y - q.y;
    const straight = ux * vx + uy * vy > 0 && Math.abs(ux * vy - uy * vx) < 1e-8;
    if (!straight) arm.unshift(q);
    if (a.start) a.line.splice(0, 1, ...arm.reverse());
    else a.line.splice(a.line.length - 1, 1, ...arm);
  }
  for (const [run, original] of buffered) run.splice(0, run.length, ...original);
  return lines;
}

// The neighbour draws its own deck, but the portion reaching this
// tile must support wheels here too. Emit the same quads, including
// the fill and junction plates, without a second render mesh.
function neighbourDeckSurfaces(extra: Map<number, Way>, plan: Map<number, Planned>, span: number,
  toMerc: number, deckSurface: number[], bridges: number[]) {
  const collision: DeckBuilder = {
    triangle(corners, _rgb, facing) {
      if (facing !== 'up' || corners.every(p => p[0]<0) || corners.every(p => p[0]>span)
          || corners.every(p => p[1]<0) || corners.every(p => p[1]>span)) return;
      for (const [x,z,h,lift] of corners) deckSurface.push(x,h+lift,z);
    },
    quad(corners, _rgb, facing) {
      if (facing !== 'up' || corners.every(p => p[0]<0) || corners.every(p => p[0]>span)
          || corners.every(p => p[1]<0) || corners.every(p => p[1]>span)) return;
      for (const i of [0,1,2,0,2,3]) {
        const [x,z,h,lift] = corners[i];
        deckSurface.push(x,h+lift,z);
      }
    },
  };
  for (const [id, planned] of plan) {
    const way = extra.get(id);
    if (way?.half == null) continue;
    for (const deck of planned.decks) {
      const edge = way.half*toMerc;
      pushDeck(bridges, deck, edge);
      if (way.rail) deckRibbon(collision, deck, edge, 0.04, CONCRETE, undefined, true);
      else if (way.width != null) {
        deckTop(collision, deck, plan, way, edge, CONCRETE, toMerc);
      }
    }
  }
}

function roadMesh(vt: VectorTile, span: number, grid: number, at: Surfaces, driveAt: Surfaces['driveAt'], bridges: number[], groundSurface: number[], deckSurface: number[], furniture: Furniture, neighbours: { dx: number; dy: number; vt: VectorTile }[], bed: RoadBuilder, features: GeoFeature[], builtUp: BuiltUp, lite = false) {
  const landings: [Pt, Pt][] = [];
  const railLandings: number[] = [];
  const lanes = streetLanes(at.toMerc, span);
  /** the pavement of any road at this height, for the walls between two roads */
  let roadBeside: Parameters<typeof buildParapets>[2];
  const pitchLines = furniture.lines;
  const towerSpots = new Set<string>();
  const occupied = buildingSites(vt, span, neighbours);
  const masts: RailMast[] = [];
  const { groundAt: bedAt } = at;
  const builder = new RoadBuilder(driveAt, span / grid, grid);
  builder.whole = lite;
  // The ground roads' kerbs and paint have their own near-only meshes.
  const edges = new RoadBuilder(driveAt, span / grid, grid);
  const marks = new RoadBuilder(driveAt, span / grid, grid);
  builder.surface = deckSurface;
  // white pitch markings, painted on the ground under the roads' ribbons
  const chalk = hex('#f4f4ee');
  for (let i = 0; i < pitchLines.length; i += 5) builder.segment(pitchLines[i], pitchLines[i + 1], pitchLines[i + 2], pitchLines[i + 3], 0.06 * at.toMerc, 0.04, chalk);
  const layer = vt.layers.transportation;
  let repairedRoads = false;
  if (layer) {
    const k = span / layer.extent;
    const toMerc = at.toMerc;
    /** metres in a tile unit at this height of the tile */
    const metres = (y: number) => k * (at.metersAtZ?.(y * k) ?? 1 / toMerc);
    // Paint the area once within its tile, before collecting drivable triangles.
    builder.edgeClip = true;
    const ways = transportWays(layer, metres, feature => pavePedestrianArea(builder, feature, k));
    builder.edgeClip = false;
    const extra = neighbours.length ? neighbourWays(neighbours, layer.extent, metres) : undefined;
    registerLanes(lanes, ways, extra, layer.extent, k, toMerc);
    let plan = lite ? new Map<number, Planned>() : planBridges(ways, layer.extent, span, at, extra);
    const approaches = lite ? undefined : finishApproaches(ways, plan, layer, k, at, occupied, features);
    if (approaches?.changed) {
      repairedRoads = true;
      plan = planBridges(ways, layer.extent, span, at, extra);
    }
    // points another line runs through (not ends): a road ending there meets it side-on (a T),
    // and a round cap there would stick out past a narrower crossing road as an "ear"
    const through = new PointCounts();
    const arms = new PointCounts();
    for (const way of ways.values()) for (const line of way.lines) for (let n = 0; n < line.length; n++) {
      const { x, y } = line[n];
      const interior = n > 0 && n + 1 < line.length;
      if (interior) through.add(x, y);
      if (!lite && !way.foot && !way.rail) arms.add(x, y, interior ? 2 : 1);
    }
    const junction = (p: XY) => arms.at(p.x, p.y) >= 3;
    /** a line point on the tile's edge: the line was cut there and runs on into the next tile */
    const onEdge = (q: XY) => (q.x === 0 || q.y === 0 || q.x === layer.extent || q.y === layer.extent) && q.x >= 0 && q.y >= 0 && q.x <= layer.extent && q.y <= layer.extent;
    // the carriageways and tracks left on the ground near the decks: no pier stands on them
    // (a way far from every deck is not in the plan, and no pier comes near it)
    {
      const segments: number[] = [];
      for (const [i, planned] of plan) {
        const way = ways.get(i) ?? extra?.get(i);
        if (!way || way.foot) continue;
        const reach = (way.width != null ? way.width / 2 : TRACK_HALF) * toMerc;
        if (planned.railLandings) for (const [a, b] of planned.railLandings) railLandings.push(...a, ...b, reach);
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
          // A covered overpass already has its own structure and entrances.
          if (way) for (const deck of planned.decks) if (!deck.gallery) planDecks.push({ deck, bridge: way.bridge, level: way.level, rail: !!way.rail, foot: way.foot });
        }
        const ground = groundRoadGrids.get(plan);
        builder.surface = deckSurface;
        covered = buildBridgeSlabs(builder, outlines, planDecks, {
          span, toMerc, cell: at.cell, groundAt: bedAt, waterAt: at.waterAt,
          groundRoadAt: (x, z) => ground?.blocked(x, z) ? at.driveAt(x, z) : null,
          pieces: (x, z) => deckPiecesAt(plan, x, z),
          pierBlocked: (x, z, h) => deckPieceAt(plan, x, z, toMerc, (oh) => oh < h - 1) || !!ground?.blocked(x, z),
          openings: (a, b, ha, hb) => {
            const cuts: [number, number][] = [];
            for (const { deck, n } of deckPiecesAt(plan, (a[0]+b[0])/2, (a[1]+b[1])/2)) {
              pavementIntervals(deck, 4*toMerc, n, a, b, ha, hb, cuts, PARAPET);
            }
            if (ground) groundOpenings(ground, a, b, ha, hb, at, PARAPET, cuts);
            return cuts;
          },
          pavement: (x, z, h) => {
            let nearest = h, distance = Infinity;
            for (const { id, deck, n } of deckPiecesAt(plan, x, z)) {
              const height = pavementHeight(deck, 4 * toMerc, n, x, z);
              if (height == null || Math.abs(height - h) >= distance) continue;
              // At a broad abutment the first part of a slip road can
              // already lie inside the outline while still climbing.
              // Preserve a separate storey wherever it could pass under.
              const approach = !(ways.get(id) ?? extra?.get(id))?.bridge;
              const limit = deck.bank ? 1 : deck.ramp ? 3 : approach ? FULL_SHOULDER : 1;
              if (Math.abs(height - h) >= limit) continue;
              nearest = height;
              distance = Math.abs(height - h);
            }
            return nearest;
          },
        });
      }
    }
    const spans = bridgeSpans(plan, id => ways.get(id) ?? extra?.get(id), at);
    railTracks(builder, layer, k, { ...at, driveAt }, bridges, ways, plan, masts, bed, spans, covered);
    /** what is left of every way on the ground */
    const runs = extra?.size ? groundRoadLines(ways, extra, plan, layer.extent, 2 * toMerc / k) : undefined;
    const drawn = new Map([...ways].map(([i, way]) => [i, runs?.get(i) ?? plan.get(i)?.rest ?? way.lines]));
    // The height solver can move a junction slightly. Use the same drawn
    // nodes for the crossing, the corner and the asphalt's edge shading.
    marks.edgeClip = true;
    const details = lite ? null : junctionDetails(marks, layer, ways, drawn, k, toMerc, builtUp, landings);
    const asphalt = lite ? undefined : new AsphaltCoverage();
    // The ground arm can belong to a different feature, including the
    // other side of a tile boundary. Only join an unbranched touchdown, and only the arm that goes on
    // from the deck: a street may come in from the side there with no point of its own on the map.
    const sections = new Map<string, { across: Pt; out: Pt }>();
    const sectionKey = (x: number, z: number) => Math.round(x * 1e5) + ',' + Math.round(z * 1e5);
    const deckEnds = new Set<string>();
    for (const planned of plan.values()) for (const deck of planned.decks) {
      for (const n of [0, deck.pts.length - 1]) {
        deckEnds.add(sectionKey(...deck.pts[n]));
        if (deck.approach?.flat[n] !== 0) continue;
        const { x, z, left } = deckSections(deck, 0, true)[n], [px, pz] = deck.pts[n || 1], [qx, qz] = deck.pts[n && n - 1];
        const len = Math.hypot(px - qx, pz - qz), sign = n ? 1 : -1;
        sections.set(sectionKey(x, z), { across: [left[0] - x, left[1] - z], out: [sign * (px - qx) / len, sign * (pz - qz) / len] });
      }
    }
    // The neighbours' roads too: a junction just across the edge fades the wheel paths on this side as well.
    const lying: [Way, XY[][]][] = [...ways].map(([i, way]) => [way, drawn.get(i)!]);
    for (const [i, way] of extra ?? []) lying.push([way, plan.get(i)?.rest ?? way.lines]);
    const joints = lite ? undefined : groundJoints(lying, k, toMerc, q => !!details?.junctions.has(q) || junction(q) || deckEnds.has(sectionKey(q.x * k, q.y * k)), layer.extent, onEdge);
    for (const [i, way] of ways) {
      const p = layer.feature(i).properties;
      const style = roadStyle(String(p.class ?? ''), String(p.subclass ?? ''), Number(p.ramp) === 1);
      if (!style) continue;
      const half = style.width / 2 * toMerc, y = style.lift + 0.04, rgb = hex(style.fill);
      // round enough up close for the kerb that follows the true arc (streetKerbs)
      const steps = style.width < 2 ? 6 : lite || way.foot || way.rail ? 8 : 16;
      const planned = plan.get(i);
      const edge = roadDeckHalf(style) * toMerc;
      builder.surface = deckSurface;
      for (const deck of planned?.decks ?? []) {
        if (deck.gallery && (covered?.sidewalk?.(deck, way.level) ||
          deckPiecesAt(plan, ...deck.pts[0]).some(({ id, deck: road, n }) => {
            const owner = ways.get(id);
            return (n === 1 || n === road.pts.length - 1) && owner?.bridge && !owner.foot && !owner.rail &&
              owner.level === way.level && carriesWalk(deck, half, road);
          }))) continue;
        builder.captureSurface = false;
        // Only a mapped common slab or overlapping pavement joins two roads.
        // A nearby parallel span alone gives no reason to extend the edge.
        deckStructure(builder, deck, edge, at, plan, i, { spans, terminal: approaches?.terminal, solid: !way.bridge && !deck.overpass, covered });
        if (style.width < 1.5) stairTowers(builder, deck, toMerc, span, towerSpots, occupied, plan, covered);
        if (way.foot) deckRibbon(builder, deck, half + 0.18 * toMerc, 0.14, hex(style.casing), plan);
        builder.captureSurface = true;
        deckTop(builder, deck, plan, way, edge, rgb, toMerc);
        pushDeck(bridges, deck, edge);
      }
      const sectionAt = (p: XY, next: XY) => {
        const end = sections.size && !way.foot ? sections.get(sectionKey(p.x * k, p.y * k)) : undefined;
        return end && end.out[0] * (next.x - p.x) + end.out[1] * (next.y - p.y) > Math.SQRT1_2 * Math.hypot(next.x - p.x, next.y - p.y) ? end.across : undefined;
      };
      builder.surface = groundSurface;
      builder.captureSurface = true;
      // A map-only tile never sees a join in a metre-wide path.
      const joins = !(lite && style.width < 1.5);
      const out = builder;
      out.groundAt = driveAt;
      out.edgeClip = true;
      out.asphalt = way.foot ? undefined : asphalt;
      for (const line of drawn.get(i)!) {
        if (line.length < 2) continue;
        const start = sectionAt(line[0], line[1]), end = sectionAt(line[line.length - 1], line[line.length - 2]);
        const shared = (q: XY) => way.foot || way.rail ? undefined : joints?.section(q);
        const startCut = start && !junction(line[0]) ? start : undefined;
        const endCut = end && !junction(line[line.length - 1]) ? end : undefined;
        for (let j = 0; j + 1 < line.length; j++) {
          const p = line[j], next = line[j + 1];
          const ax = p.x * k, az = p.y * k, bx = next.x * k, bz = next.y * k;
          // A strip can intersect the tile even when its centreline misses.
          if (Math.max(ax, bx) < -half || Math.min(ax, bx) > span + half ||
              Math.max(az, bz) < -half || Math.min(az, bz) > span + half) continue;
          const before = shared(p);
          out.segment(ax, az, bx, bz, half, y, rgb, !way.foot && joints
            ? { from: joints.away(next, p), to: joints.away(p, next), toMerc, start: (j === 0 ? startCut : undefined) ?? before, end: (j + 2 === line.length ? endCut : undefined) ?? shared(next) } : undefined);
          const c = clipSegment(ax, az, bx, bz, span);
          if (c) {
            const midX = (c[0]+c[2])/2, midZ = (c[1]+c[3])/2;
            if (driveAt(midX, midZ) - bedAt(midX, midZ) > 0.05)
              bridges.push(...c, half, driveAt(c[0], c[1]), driveAt(c[2], c[3]));
          }
          // Two pieces that share a section leave nothing to fill between them.
          if (!joins || before) continue;
          if (j === 0) {
            // At a multi-arm landing the existing semicircle needs a
            // finer rim to reach the corners of the square deck end.
            if (!startCut && !through.at(p.x, p.y) && !onEdge(p)) out.cap(ax, az, ax-bx, az-bz, half, y, rgb, start ? 24 : steps);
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
        if (last > 0 && joins && !endCut && !shared(line[last])) {
          const e = line[last];
          // (an end on the tile's edge is where the line was cut: it runs on, no cap)
          if (!onEdge(e) && !through.at(e.x, e.y)) out.cap(e.x * k, e.y * k, (e.x - line[last - 1].x) * k, (e.y - line[last - 1].y) * k, half, y, rgb, end ? 24 : steps);
        }
      }
      out.asphalt = undefined;
      out.edgeClip = false;
      builder.captureSurface = false;
    }
    if (extra) neighbourDeckSurfaces(extra, plan, span, toMerc, deckSurface, bridges);
    const streets = groundRoadGrids.get(plan);
    roadBeside = (x, z, h, within = ONE_SURFACE) => {
      for (const { deck, n } of deckPiecesAt(plan, x, z)) {
        if (deck.bank) continue;
        const y = pavementHeight(deck, deck.half?.[n] ?? 4.2 * toMerc, n, x, z, true);
        if (y != null && Math.abs(y - h) < within) return y;
      }
      const y = streets?.blocked(x, z) ? driveAt(x, z) + 0.09 : null;
      return y != null && Math.abs(y - h) < within ? y : null;
    };
    // Kerbs and paint share the junction and road index.
    if (details) {
      // A street in a town or a suburb is paved on both sides all along, past gardens, woods
      // and empty plots too. Only a road with no houses around goes without, and an open shore.
      const paved = (x: number, z: number, nx: number, nz: number, settled?: boolean) => builtUp(x, z, nx, nz)
        || (settled ?? builtUp.settled(x, z)) && at.waterAt(x + 1.5 * WALK_WIDTH * toMerc * nx, z + 1.5 * WALK_WIDTH * toMerc * nz) == null;
      // A driveway is no street corner.
      const streets = (ways: Map<number, Way>, cls: (id: number, way: Way) => string) => [...ways].flatMap(([id, way]): Street[] =>
        way.foot || way.rail || /^(service|track)$/.test(cls(id, way)) ? [] : [{ id, lines: ways === extra ? way.lines : way.lines.flatMap(line => clipLineBox(line, 0, 0, layer.extent, layer.extent)), walked: !way.bridge && kerbed(cls(id, way), way.ramp) }]);
      const sections = settledSections(streets(ways, id => String(layer.feature(id).properties.class ?? '')),
        !extra ? [] : streets(extra, (_, way) => way.cls ?? ''), layer.extent, k / toMerc, (x, y) => builtUp.settled(x * k, y * k));
      streetDetails(marks, edges, layer, ways, extra, arms, drawn, plan, k, toMerc, driveAt, paved, sections, details, furniture.shelters, occupied);
    }
  } else if (!lite) {
    // A tile without axes of its own may still contain part of a wide deck.
    const extent = neighbours.find(n => n.vt.layers.transportation)?.vt.layers.transportation.extent;
    if (extent) {
      const extra = neighbourWays(neighbours, extent, y => span / extent * (at.metersAtZ?.(y * span / extent) ?? 1 / at.toMerc));
      const plan = planBridges(new Map(), extent, span, at, extra);
      neighbourDeckSurfaces(extra, plan, span, at.toMerc, deckSurface, bridges);
    }
  }
  builder.groundAt = driveAt;
  builder.captureSurface = false;
  buildParapets(builder, at.toMerc, roadBeside, corners => {
    builder.surface = deckSurface;
    builder.captureSurface = true;
    for (let i = 1; i + 1 < corners.length; i++) builder.triangle([corners[0], corners[i], corners[i + 1]], hex(ASPHALT), 'up');
    builder.captureSurface = false;
  });
  const trackBanks = railLandings.length ? groundRoads(railLandings) : undefined;
  return { builder, edges: meshOf(edges), marks: meshOf(marks), masts, landings, trackBanks, lanes, repairedRoads, bridgeSolids: Float32Array.from(builder.bridgeSolids) };
}

type LaneCorner = [number, number, number];
/** The running surface of one piece of road between its solid lines: four corners in turn, with their heights. */
type Lane = LaneCorner[];
/** Lines run this far (m) into the lanes that hide them. Where two roads run side by side their lanes touch,
 * part and touch again: the line between them must not come and go with every centimetre. */
const LANE_LAP = 0.3;
/** Paint lies this far (m) over the asphalt. */
const PAINT = 0.02;

/**
 * Painted lines on the asphalt, by the kind of road: a motorway a dashed lane line and solid
 * edges, a trunk or primary road a solid centre line and edges, secondary / tertiary a dashed
 * centre line, a minor street a sparse thin dash, on the ground and on bridge decks alike.
 * Lanes, tracks, ramps and paths stay plain. Cut each stripe where traffic crosses it. Flat strips
 * in the one road mesh — no extra draw calls.
 */
function streetDetails(builder: RoadBuilder, edges: RoadBuilder, layer: VectorTile['layers'][string], ways: Map<number, Way>, extra: Map<number, Way> | undefined, arms: PointCounts, drawn: Map<number, XY[][]>, plan: Map<number, Planned>, k: number, toMerc: number, driveAt: (x: number, z: number) => number, paved: (x: number, z: number, nx: number, nz: number, settled?: boolean) => boolean, sections: ReturnType<typeof settledSections>, details: ReturnType<typeof junctionDetails>, stops: Spot[], occupied: (ring: Pt[]) => boolean) {
  const { kerbs } = details;
  // Junctions in a grid of clearR cells: a lookup touches the 3×3 cells round the point.
  const clearR = 7 * toMerc;
  // Numeric keys avoid allocating nine strings per verge sample. Each
  // grid spans a single tile plus its vector buffer, well below 65536 cells.
  const keyOf = (x: number, z: number) => x * 65536 + z;
  const cells = new Map<number, { x: number; z: number }[]>();
  for (const { x, y } of arms.atLeast(3)) {
    const j = { x: x * k, z: y * k };
    const cell = keyOf(Math.floor(j.x / clearR), Math.floor(j.z / clearR));
    const list = cells.get(cell);
    if (list) list.push(j); else cells.set(cell, [j]);
  }
  const nearJunction = (x: number, z: number, radius = clearR) => {
    const cx = Math.floor(x / clearR), cz = Math.floor(z / clearR);
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
      for (const j of cells.get(keyOf(cx + dx, cz + dz)) ?? []) if ((j.x - x) ** 2 + (j.z - z) ** 2 < radius * radius) return true;
    }
    return false;
  };
  // every ground carriageway's pieces, by cell: paint lying on another road's asphalt (a ramp
  // merging in, a carriageway splitting off) is cut there, so lines never run across each other
  const ribbonCell = 16 * toMerc;
  const walkClearance = WALK_CLEARANCE * toMerc;
  type Ribbon = { id: number; line: XY[]; ax: number; az: number; bx: number; bz: number; half: number; lift: number; foot: boolean; rail: boolean; j: number; lane?: Lane | null };
  const ribbons = new Map<number, Ribbon[]>();
  // Of them the tracks and the one-way carriageways: every step of a verge asks about these alone.
  const tracks = new Map<number, Ribbon[]>(), oneWays = new Map<number, Ribbon[]>();
  const put = (cells: Map<number, Ribbon[]>, key: number, piece: Ribbon) => {
    const list = cells.get(key);
    if (list) list.push(piece); else cells.set(key, [piece]);
  };
  const enter = (piece: Ribbon, pad: number, oneway?: boolean) => {
    const cx1 = Math.floor((Math.max(piece.ax, piece.bx) + pad) / ribbonCell), cz1 = Math.floor((Math.max(piece.az, piece.bz) + pad) / ribbonCell);
    const cz0 = Math.floor((Math.min(piece.az, piece.bz) - pad) / ribbonCell);
    for (let cx = Math.floor((Math.min(piece.ax, piece.bx) - pad) / ribbonCell); cx <= cx1; cx++) for (let cz = cz0; cz <= cz1; cz++) {
      const key = keyOf(cx, cz);
      put(ribbons, key, piece);
      if (piece.rail) put(tracks, key, piece);
      else if (!piece.foot && oneway) put(oneWays, key, piece);
    }
  };
  for (const [i, way] of ways) {
    const p = layer.feature(i).properties;
    const style = roadStyle(String(p.class ?? ''), String(p.subclass ?? ''), Number(p.ramp) === 1);
    if (!style && !way.rail) continue;
    const half = (style ? style.width / 2 : TRACK_HALF) * toMerc;
    const pad = half + walkClearance;
    for (const line of drawn.get(i)!) for (let j = 0; j + 1 < line.length; j++) {
      enter({ id: i, line, j, ax: line[j].x * k, az: line[j].y * k, bx: line[j + 1].x * k, bz: line[j + 1].y * k, half, lift: (style?.lift ?? 0) + 0.04, foot: way.foot, rail: !!way.rail }, pad, way.oneway);
    }
  }
  const onOtherRoad = (self: number, x: number, z: number, ux?: number, uz = 0, line?: XY[] | Set<XY[]>, through = false) => {
    for (const r of ribbons.get(keyOf(Math.floor(x / ribbonCell), Math.floor(z / ribbonCell))) ?? []) {
      if (ux === undefined && (r.foot || r.rail)) continue;
      if (!line ? r.id === self : Array.isArray(line) ? r.line === line : line.has(r.line)) continue;
      const dx = r.bx - r.ax, dz = r.bz - r.az, len2 = dx * dx + dz * dz;
      if (len2 < 1e-12) continue;
      const u = ((x - r.ax) * dx + (z - r.az) * dz) / len2;
      if (ux !== undefined) {
        // A parallel mapped footway can share the pavement. Past the end
        // of a side road only its cap matters. Extra crossing clearance
        // there cuts a gap on the opposite side of a T or a straight join.
        if (r.foot && (ux * dx + uz * dz) ** 2 > 0.75 * len2) continue;
        const t = Math.max(0, Math.min(1, u));
        const pad = t !== u && !r.foot && !r.rail ? WALK_WIDTH / 2 * toMerc : walkClearance;
        if ((x - r.ax - t * dx) ** 2 + (z - r.az - t * dz) ** 2 < (r.half + pad) ** 2) return true;
        continue;
      }
      // inside the piece, not past its end: a road that carries on from ours does not cut it
      if (u <= 0 || u >= 1) continue;
      if (through && r.half < (ways.get(self)?.width ?? 0) * toMerc / 2) continue;
      if (Math.hypot(x - r.ax - u * dx, z - r.az - u * dz) < r.half - 0.1 * toMerc) return true;
    }
    return false;
  };
  /** Rails keep a crossing pavement clear of the train, one alongside only off the track itself. */
  const onRails = (x: number, z: number, nx: number, nz: number) => {
    for (const r of tracks.get(keyOf(Math.floor(x / ribbonCell), Math.floor(z / ribbonCell))) ?? []) {
      const dx = r.bx - r.ax, dz = r.bz - r.az, len2 = dx * dx + dz * dz;
      if (len2 < 1e-12) continue;
      const t = Math.max(0, Math.min(1, ((x - r.ax) * dx + (z - r.az) * dz) / len2));
      const pad = (nx * dx + nz * dz) ** 2 < 0.25 * len2 ? WALK_WIDTH / 2 * toMerc : walkClearance;
      if (Math.hypot(x - r.ax - t * dx, z - r.az - t * dz) < r.half + pad) return true;
    }
    return false;
  };
  /** The strip between the two carriageways of an avenue is no pavement. With houses on it they are two streets. */
  const median = (self: number, x: number, z: number, nx: number, nz: number) => {
    let cell = NaN, near: Ribbon[] | undefined;
    for (let out = 1; out <= 22; out += 3) {
      const px = x + nx * out * toMerc, pz = z + nz * out * toMerc, key = keyOf(Math.floor(px / ribbonCell), Math.floor(pz / ribbonCell));
      if (key !== cell) near = oneWays.get(cell = key);
      if (near) for (const r of near) {
        if (r.id === self) continue;
        const dx = r.bx - r.ax, dz = r.bz - r.az, len2 = dx * dx + dz * dz;
        // The other carriageway runs beside this one, within 30° of it. Two streets parting at a junction
        // have an ordinary corner between them.
        if (len2 < 1e-12 || (nx * dx + nz * dz) ** 2 > 0.25 * len2) continue;
        const t = Math.max(0, Math.min(1, ((px - r.ax) * dx + (pz - r.az) * dz) / len2));
        if (Math.hypot(px - r.ax - t * dx, pz - r.az - t * dz) >= r.half) continue;
        const w = 0.25 * toMerc;
        return !occupied([[x + nz * w, z - nx * w], [px + nz * w, pz - nx * w], [px - nz * w, pz + nx * w], [x - nz * w, z + nx * w]]);
      }
    }
    return false;
  };
  details.midblock(stops, (arm, block, x, z) =>
    !!onOtherRoad(arm.id, x, z, arm.dx, arm.dy, block));
  const paint = hex('#e8e6dc');
  builder.groundAt = driveAt;
  const span = layer.extent * k;
  /** From the asphalt's edge to the middle of the solid line (m). */
  const inset = 0.35;
  /** How the paint is laid on a class of road. Centre: [half width, dash, gap] (gap 0 = solid); edges solid on the big roads. */
  const markings = ({ cls, ramp, foot, rail, oneway, width, half, lift }: Way) => {
    if (foot || rail || width == null) return null;
    const motorway = cls === 'motorway', main = cls === 'trunk' || cls === 'primary';
    // one way: nobody comes towards you, so nothing to keep apart but the lanes of a wide road
    const centre: [number, number, number] | null = motorway || main && oneway ? [0.07, 3, 6]
      : main ? [0.07, 1, 0]
        : cls === 'secondary' || cls === 'tertiary' ? [0.065, 3, 5]
          : cls === 'minor' && !oneway ? [0.05, 2, 6] : null;
    return { width, lift: lift!, half: half! * toMerc, ramp: !!ramp, centre, edge: motorway || main ? width / 2 - inset : null };
  };
  /** Both ends of a ground segment share their cross sections with its neighbours at a bend, so that
   * the borders of the lanes meet there. Square ends leave a gap on the outside, wider with the offset. */
  const bends = (line: XY[], j: number, reach: number): [Pt, Pt] => {
    const ax = line[j].x * k, az = line[j].y * k, bx = line[j+1].x * k, bz = line[j+1].y * k;
    const len = Math.hypot(bx - ax, bz - az), ux = (bx - ax) / len, uz = (bz - az) / len, nx = -uz, nz = ux;
    const joint = (p: XY, other: XY | undefined, sign: number): Pt => {
      if (!other) return [nx, nz];
      const dx = sign * (other.x - p.x) * k, dz = sign * (other.y - p.y) * k;
      const d = Math.hypot(dx, dz), dot = ux * dx + uz * dz;
      if (d < 1e-8 || dot <= 0) return [nx, nz];
      const m = (ux * dz - uz * dx) / (d + dot);
      // Both sides use the same bisector even on short chords.
      const scale = Math.abs(m) * reach * toMerc > 0.48 * Math.min(d, len) ? 1 / Math.hypot(1, m) : 1;
      return [(nx - ux * m) * scale, (nz - uz * m) * scale];
    };
    return [joint(line[j], line[j-1], -1), joint(line[j+1], line[j+2], 1)];
  };
  // The solid lines follow the outline of all the lanes together, on the ground and on decks alike.
  // A line is hidden by the lanes of another road and no further. The shoulders overlap well before
  // the lanes do: hidden by those, both lines stopped metres short of the point where they meet.
  const deckLanes = new Map<Deck, Lane[]>();
  /** The cross sections of a deck and both borders of its lanes there (m from its axis): the solid line, or the foot of the parapet. */
  const paintedDeck = (deck: Deck, { half, edge }: NonNullable<ReturnType<typeof markings>>) => {
    const sections = deckSections(deck, half, true);
    // Bring the entire stripe in with the taper. Reserve space for the
    // parapet as the deck rises, meeting the street at its usual offset.
    return { sections, borders: sections.map((section, index) => {
      const free = section.half / toMerc - PARAPET_WIDTH * (deck.approach?.flat[index] ?? 1);
      return edge ? Math.min(edge, free - inset) : free;
    }) };
  };
  // The neighbours' decks too: near the tile's edge they hide a line as our own do.
  for (const [i, way] of [...ways, ...extra ?? []]) {
    const marks = markings(way);
    if (marks) for (const deck of plan.get(i)?.decks ?? []) {
      const { sections, borders } = paintedDeck(deck, marks);
      const ends = sections.map((s, n) => [1, -1].map((side): LaneCorner => {
        const out = side * (borders[n] - LANE_LAP) * toMerc, x = s.x + s.normal[0] * out, z = s.z + s.normal[1] * out;
        return [x, z, deckHeight(deck, n, x, z)];
      }));
      deckLanes.set(deck, ends.map((b, n) => n ? [ends[n-1][0], b[0], b[1], ends[n-1][1]] : [b[0], b[0], b[1], b[1]]));
    }
  }
  const groundLane = (r: { id: number; line: XY[]; j: number; lane?: Lane | null }) => {
    if (r.lane !== undefined) return r.lane;
    const marks = markings(ways.get(r.id)!), a = r.line[r.j], b = r.line[r.j+1];
    if (!marks || a.x === b.x && a.y === b.y) return r.lane = null;
    const half = (marks.edge || marks.width / 2 - 0.1) - LANE_LAP;
    const [m, n] = bends(r.line, r.j, half);
    // Heights are compared with the ground, so the ground itself is at nought.
    const at = (p: XY, normal: Pt, side: number): LaneCorner =>
      [p.x * k + normal[0] * side * half * toMerc, p.y * k + normal[1] * side * half * toMerc, 0];
    return r.lane = [at(a, m, 1), at(b, n, 1), at(b, n, -1), at(a, m, -1)];
  };
  /** The parts of a line p-q that lie on lanes, but for the piece of road it belongs to (the nth of
   * a deck or a line). `h`: the height of its ends. */
  const hidden = (own: Deck | XY[], piece: number, p: Pt, q: Pt, h: Pt) => {
    const cuts: [number, number][] = [];
    // short enough that the cell of its middle knows every lane over it
    const bits = Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / (2.5 * toMerc)));
    const at = (t: number): Pt => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
    for (let bit = 0; bit < bits; bit++) {
      const s = bit / bits, e = (bit + 1) / bits, u = at(s), v = at(e), [x, z] = at((s + e) / 2);
      const found: [number, number][] = [];
      const hu = h[0] + (h[1] - h[0]) * s, hv = h[0] + (h[1] - h[0]) * e;
      const near = ribbons.get(keyOf(Math.floor(x / ribbonCell), Math.floor(z / ribbonCell)));
      if (near) {
        const du = own instanceof Array ? 0 : hu - driveAt(...u), dv = own instanceof Array ? 0 : hv - driveAt(...v);
        for (const r of near) {
          if (r.line === own && r.j === piece || r.foot || r.rail) continue;
          const lane = groundLane(r);
          if (lane) faceIntervals(lane, u, v, du, dv, found);
        }
      }
      for (const { deck, n } of deckPiecesAt(plan, x, z)) {
        if (deck === own && n === piece || deck.bank) continue;
        const lane = deckLanes.get(deck);
        if (lane) faceIntervals(lane[n], u, v, hu, hv, found);
        else pavementIntervals(deck, 0, n, u, v, hu, hv, found);
      }
      for (const [lo, hi] of found) cuts.push([s + lo * (e - s), s + hi * (e - s)]);
    }
    return cuts;
  };
  const solid = new SolidPaint();
  /** The asphalt at a point, uppermost of all the roads that lie there at about the height `h`: what the
   * relief gives it, and what is left of it without. */
  const roadTop = (x: number, z: number, h: number): Pt => {
    let top = -Infinity, lift = 0;
    const take = (y: number, own: number) => {
      if (Math.abs(y - h) >= ONE_SURFACE) return;
      top = Math.max(top, y);
      lift = Math.max(lift, own);
    };
    for (const r of ribbons.get(keyOf(Math.floor(x / ribbonCell), Math.floor(z / ribbonCell))) ?? []) {
      if (r.foot || r.rail) continue;
      const dx = r.bx - r.ax, dz = r.bz - r.az, t = Math.max(0, Math.min(1, ((x - r.ax) * dx + (z - r.az) * dz) / (dx * dx + dz * dz || 1)));
      if (Math.hypot(x - r.ax - t * dx, z - r.az - t * dz) <= r.half) take(driveAt(x, z) + r.lift, r.lift);
    }
    for (const { deck, n } of deckPiecesAt(plan, x, z)) {
      const y = deck.bank ? null : pavementHeight(deck, 0, n, x, z, true);
      if (y != null) take(y, Math.max(deckLift(deck, n - 1), deckLift(deck, n)));
    }
    return top > -Infinity ? [top - lift, lift] : [h - 0.18, 0.18];
  };
  /** Paint between two cross sections of a line, on whatever asphalt is uppermost there. Of two roads that
   * overlap neither lies above the other everywhere: paint that kept to its own went under the other. */
  const lay = (a: PaintEnd, b: PaintEnd) => {
    const d = Math.hypot(b.x - a.x, b.z - a.z), sign = a.across[0] * b.across[0] + a.across[1] * b.across[1] < 0 ? -1 : 1;
    if (d < 1e-3 * toMerc) return;
    const edge = (t: number, side: number): Pt => [
      a.x + (b.x - a.x) * t + side * (a.across[0] + (sign * b.across[0] - a.across[0]) * t),
      a.z + (b.z - a.z) * t + side * (a.across[1] + (sign * b.across[1] - a.across[1]) * t)];
    type Section = { t: number; l: [number, number, number, number]; r: [number, number, number, number] };
    const at = (t: number): Section => {
      const [l, r] = [1, -1].map((side): [number, number, number, number] => {
        const p = edge(t, side), [h, lift] = roadTop(...p, a.h + (b.h - a.h) * t);
        return [...p, h, lift + PAINT];
      });
      return { t, l, r };
    };
    /** straight from one section to the other, unless the asphalt rises or falls away between them */
    const rise = (p: Section, q: Section) => {
      const length = (q.t - p.t) * d;
      if (length > 0.6 * toMerc) {
        const middle = at((p.t + q.t) / 2);
        const off = (s: Section, t: number, side: 'l' | 'r') => Math.abs(s[side][2] + s[side][3] - (p[side][2] + p[side][3]) * (1 - t) - (q[side][2] + q[side][3]) * t);
        const bent = (s: Section, t: number) => off(s, t, 'l') > PAINT / 4 || off(s, t, 'r') > PAINT / 4;
        if (bent(middle, 0.5) || length > 2 * toMerc && [0.25, 0.75].some(t => bent(at(p.t + (q.t - p.t) * t), t))) {
          rise(p, middle);
          rise(middle, q);
          return;
        }
      }
      builder.triangle([p.l, q.l, q.r], paint, 'up');
      builder.triangle([p.l, q.r, p.r], paint, 'up');
    };
    const bits = Math.max(1, Math.ceil(d / (4 * toMerc))), stops = Array.from({ length: bits + 1 }, (_, n) => n / bits);
    // Beyond the tile's edge the ground and its paint are the neighbour's.
    for (const [p, q] of [[a.x, b.x], [a.z, b.z]]) for (const rim of [0, span]) if ((p - rim) * (q - rim) < 0) stops.push((rim - p) / (q - p));
    stops.sort((s, e) => s - e);
    const decks = (s: number) => deckPiecesAt(plan, a.x + (b.x - a.x) * s, a.z + (b.z - a.z) * s).filter(({ deck }) => !deck.bank);
    const lies = stops.slice(1).map((e, n) => {
      const s = stops[n], middle = (s + e) / 2, x = a.x + (b.x - a.x) * middle, z = a.z + (b.z - a.z) * middle;
      if (x < 0 || z < 0 || x > span || z > span) return decks(middle).some(({ deck, n: j }) => pavementHeight(deck, 0, j, x, z, true) != null) ? 'raised' : 'away';
      // The ground's own creases are known: there the terrain gives the heights.
      return [s, middle, e].some(t => decks(t).length) ? 'raised' : 'ground';
    });
    for (let from = 0, to = 1; from < lies.length; from = to++) {
      while (to < lies.length && lies[to] === lies[from]) to++;
      const s = stops[from], e = stops[to];
      if (lies[from] === 'away') continue;
      if (lies[from] === 'raised') { rise(at(s), at(e)); continue; }
      // The height at the ends says nothing of a long straight in between: the ground dips and rises there.
      const y = Math.max(...[s, (s + e) / 2, e].map(t => {
        const px = a.x + (b.x - a.x) * t, pz = a.z + (b.z - a.z) * t;
        return roadTop(px, pz, driveAt(px, pz))[1];
      })) + PAINT / 2;
      builder.tri(edge(s, 1), edge(e, 1), edge(s, -1), y, paint);
      builder.tri(edge(s, -1), edge(e, 1), edge(e, -1), y, paint);
    }
  };
  /** One straight piece of a road as its paint sees it, on the ground or on a deck. */
  type Piece = {
    /** m along the axis */
    length: number;
    /** a line over it, so many metres off the axis at either end, and the asphalt there */
    line: (from: number, to: number) => [LinePoint, LinePoint];
    /** where its solid edge line runs, off the axis at either end */
    edge: Pt;
    /** the parts of such a line on other lanes */
    covered: (p: LinePoint, q: LinePoint) => [number, number][];
    /** crossings, m along the axis */
    shut: Pt[];
    /** no other road runs through its centre line here */
    clear: (x: number, z: number) => boolean;
    /** past the tile's edge: the neighbour lays the dashes there */
    away?: boolean;
  };
  const mix = (p: LinePoint, q: LinePoint, t: number): LinePoint => ({ x: p.x + (q.x - p.x) * t, z: p.z + (q.z - p.z) * t, h: p.h + (q.h - p.h) * t });
  const paintStretch = (pieces: Piece[], { ramp, edge, centre: [half, dash, gap] }: { ramp: boolean; edge: number | null; centre: [number, number, number] }) => {
    /** a solid line along the whole stretch, in as many runs as it is cut into */
    const trace = (offset: (piece: Piece) => Pt, width: number, covered: (piece: Piece, p: LinePoint, q: LinePoint) => [number, number][]) => {
      let run: LinePoint[] = [];
      const finish = () => { solid.add(run, width * toMerc); run = []; };
      for (const piece of pieces) {
        const [p, q] = piece.line(...offset(piece)), open = exposedIntervals(covered(piece, p, q));
        if (!open.length) finish();
        for (const [lo, hi] of open) {
          if (lo > 1e-6) finish();
          if (!run.length) run.push(mix(p, q, lo));
          run.push(mix(p, q, hi));
          if (hi < 1 - 1e-6) finish();
        }
      }
      finish();
    };
    if (edge) for (const side of [-1, 1]) trace(({ edge: [from, to] }) => [side * from, side * to], 0.06, (piece, p, q) => {
      const cuts = piece.covered(p, q), [a, b] = piece.line(0, 0);
      // The crossings are measured along the axis.
      const ux = b.x - a.x, uz = b.z - a.z, along = (v: LinePoint) => ((v.x - a.x) * ux + (v.z - a.z) * uz) / (ux * ux + uz * uz) * piece.length;
      const start = along(p), end = along(q);
      if (piece.shut.length && end > start) for (const [from, to] of piece.shut) {
        const lo = Math.max(0, (from - start) / (end - start)), hi = Math.min(1, (to - start) / (end - start));
        if (hi > lo) cuts.push([lo, hi]);
      }
      return cuts;
    });
    if (ramp) return;
    if (!gap) {
      trace(() => [0, 0], half, (piece, p, q) => {
        const cuts = piece.shut.map(([from, to]): Pt => [Math.max(0, from / piece.length), Math.min(1, to / piece.length)]).filter(([lo, hi]) => hi > lo);
        const bits = Math.max(1, Math.ceil(piece.length));
        for (let n = 0; n < bits; n++) {
          const m = mix(p, q, (n + 0.5) / bits);
          if (!piece.clear(m.x, m.z)) cuts.push([n / bits, (n + 1) / bits]);
        }
        return cuts;
      });
      return;
    }
    for (let from = 0, to = 0; from < pieces.length; from = to + 1) {
      for (to = from; to < pieces.length && !pieces[to].away;) to++;
      if (to > from) dashes(pieces.slice(from, to), half, dash, gap);
    }
  };
  const dashes = (pieces: Piece[], half: number, dash: number, gap: number) => {
    // A whole number of dashes with half a gap at either end: the pattern goes on over the joint into
    // the next stretch, whichever way that was drawn, or into the next tile, and no dash is cut there.
    const total = pieces.reduce((sum, { length }) => sum + length, 0), count = Math.round(total / (dash + gap)), period = total / count;
    const on = dash * period / (dash + gap);
    let n = 0, before = 0; // the piece a dash starts in and the way to it
    for (let i = 0; i < count; i++) {
      const from = (i + 0.5) * period - on / 2, to = from + on;
      while (n + 1 < pieces.length && before + pieces[n].length <= from) before += pieces[n++].length;
      const points: LinePoint[] = [];
      let whole = true;
      for (let m = n, s = before; whole && m < pieces.length && s < to; s += pieces[m++].length) {
        const piece = pieces[m], [p, q] = piece.line(0, 0), lo = Math.max(0, from - s), hi = Math.min(piece.length, to - s);
        if (hi - lo < 1e-3) continue;
        whole = !piece.shut.some(([a, b]) => a < hi && b > lo) && [0, 0.5, 1].every(t => {
          const { x, z } = mix(p, q, (lo + (hi - lo) * t) / piece.length);
          return x >= 0 && z >= 0 && x <= span && z <= span && piece.clear(x, z);
        });
        if (!points.length) points.push(mix(p, q, lo / piece.length));
        points.push(mix(p, q, hi / piece.length));
      }
      if (whole && points.length > 1) layLine({ points, half: half * toMerc, closed: false }, lay);
    }
  };
  for (const [i, way] of ways) {
    const marks = markings(way);
    if (!marks?.centre || (marks.ramp && !marks.edge)) continue;
    const { edge, centre } = marks, stretch = { ...marks, centre };
    // the same paint on the road's decks (its bridge, its raised stretches), at the deck's height:
    // a centre line does not stop where the road goes up onto a bridge
    for (const deck of plan.get(i)?.decks ?? []) {
      const { sections, borders } = paintedDeck(deck, marks);
      const point = (index: number, offset: number): LinePoint => {
        const { x, z, normal } = sections[index], px = x + normal[0] * offset * toMerc, pz = z + normal[1] * offset * toMerc;
        return { x: px, z: pz, h: deckHeight(deck, index, px, pz) + deckLift(deck, index) };
      };
      const pieces: Piece[] = [];
      for (let n = 1; n < deck.pts.length; n++) {
        const length = Math.hypot(deck.pts[n][0] - deck.pts[n - 1][0], deck.pts[n][1] - deck.pts[n - 1][1]) / toMerc;
        if (length < 1e-6) continue;
        const seam = deck.seams?.get(n);
        pieces.push({
          length, shut: [], edge: [borders[n - 1], borders[n]],
          line: (from, to) => [point(n - 1, from), point(n, to)],
          covered: (p, q) => hidden(deck, n, [p.x, p.z], [q.x, q.z], [p.h - deckLift(deck, n - 1), q.h - deckLift(deck, n)]),
          clear(x, z) {
            // A fork has one centre stripe until its lanes have room to separate.
            if (seam) return !seam.secondary || segmentDistance(x, z, seam.a, seam.b) >= 1.5 * toMerc;
            const height = nearJunction(x, z) ? pavementHeight(deck, 0, n, x, z) : null;
            return height == null || !deckPiecesAt(plan, x, z).some(({ deck: other, n: j }) => {
              const h = other === deck || other.bank ? null : pavementHeight(other, 0, j, x, z);
              return h != null && Math.abs(h - height) < ONE_SURFACE;
            });
          }
        });
      }
      paintStretch(pieces, stretch);
    }
    for (const line of drawn.get(i)!) {
      const pieces: Piece[] = [];
      for (let j = 0; j + 1 < line.length; j++) {
        const ax = line[j].x * k, az = line[j].y * k, bx = line[j+1].x * k, bz = line[j+1].y * k;
        const len = Math.hypot(bx - ax, bz - az), ux = (bx - ax) / len, uz = (bz - az) / len, length = len / toMerc;
        if (len < 1e-9) continue;
        const [m, n] = bends(line, j, (edge ?? 0) + centre[0]);
        const point = (off: number, t: number): LinePoint => {
          const [px, pz, qx, qz] = [ax + m[0] * off, az + m[1] * off, bx + n[0] * off, bz + n[1] * off];
          const x = px + (qx - px) * t, z = pz + (qz - pz) * t;
          return { x, z, h: driveAt(x, z) + marks.lift };
        };
        // Suppress both lines over every crossing, including one in the middle of a block.
        const margin = ZEBRA_HALF + 0.6;
        // A line knows its height at its points and runs straight between them, the ground does not.
        const follow = (s: number, e: number): number[] => {
          const [p, q] = [point(0, s).h, point(0, e).h], middle = (s + e) / 2;
          return (e - s) * length < 4 || [0.25, 0.5, 0.75].every(t => Math.abs(point(0, s + (e - s) * t).h - p - (q - p) * t) < ONE_SURFACE / 4)
            ? [e] : [...follow(s, middle), ...follow(middle, e)];
        };
        const stops = [0, ...follow(0, 1)];
        for (const [p, q] of [[ax, bx], [az, bz]]) for (const rim of [0, span]) if ((p - rim) * (q - rim) < 0) stops.push((rim - p) / (q - p));
        stops.sort((s, e) => s - e);
        const away = (t: number) => { const x = ax + (bx - ax) * t, z = az + (bz - az) * t; return x < 0 || z < 0 || x > span || z > span; };
        for (let stop = 1; stop < stops.length; stop++) {
          const [s, e] = [stops[stop - 1], stops[stop]];
          pieces.push({
            length: length * (e - s), edge: [edge ?? 0, edge ?? 0],
            line: (from, to) => [point(from * toMerc, s), point(to * toMerc, e)],
            covered: (p, q) => hidden(line, j, [p.x, p.z], [q.x, q.z], [p.h, q.h]),
            shut: (kerbs.crossings.get(line[j]) ?? []).map(c => {
              const at = ((c.x - ax) * ux + (c.z - az) * uz) / toMerc, forward = ux * c.ux + uz * c.uz > 0;
              return [(c.junction && forward ? 0 : at - margin) - length * s, (c.junction && !forward ? length : at + margin) - length * s];
            }),
            clear: (x, z) => !onOtherRoad(i, x, z, undefined, 0, line, !centre[2]), away: away((s + e) / 2)
          });
        }
      }
      paintStretch(pieces, stretch);
    }
  }
  const rim = toMerc;
  solid.paint(toMerc, ({ x, z }) => x > rim && z > rim && x < span - rim && z < span - rim, lay);
  layPavements();

  /** One continuous band round all the asphalt on the ground (streetKerbs). */
  function layPavements() {
    const roads: WalkRoad[] = [], owners: { id: number; way: Way; line: XY[]; cls: string; lift: number }[] = [];
    const drivable = (p: VectorTileFeature['properties']) => {
      const cls = String(p.class ?? ''), sub = String(p.subclass ?? '');
      return isPedestrian(cls, sub) ? null : roadStyle(cls, sub, Number(p.ramp) === 1);
    };
    // The arms of every road at a point, two where it runs through, less those lying on the
    // ground: what is left goes on from there as a bridge, a ramp or a tunnel, and no pavement
    // closes the street in front of it.
    const going = new Map<string, number>();
    const count = (line: XY[], by: number) => line.forEach((q, j) => {
      const key = q.x + ',' + q.y, arms = +(j > 0) + +(j + 1 < line.length);
      going.set(key, (going.get(key) ?? (by < 0 ? 1e6 : 0)) + by * arms);
    });
    for (let i = 0; i < layer.length; i++) {
      const f = layer.feature(i);
      if (f.type === 2 && drivable(f.properties)) for (const line of ways.get(i)?.lines ?? f.loadGeometry()) count(line, 1);
    }
    const lines: { id: number; line: XY[] }[] = [];
    for (const [id, way] of ways) {
      if (way.foot || way.rail) continue;
      for (const line of drawn.get(id)!) {
        lines.push({ id, line });
        count(line, -1);
      }
    }
    for (const { id, line } of lines) {
      const way = ways.get(id)!, p = layer.feature(id).properties, cls = String(p.class ?? ''), style = drivable(p);
      if (!style) continue;
      const walked = !way.bridge && kerbed(cls, way.ramp) && !/^(no|none)$/.test(String(p.sidewalk));
      // Keep the pattern continuous through bends and over tile boundaries.
      const material = !walked ? 0 : cls === 'primary' ? 252 : cls === 'secondary' ? 253 : cls === 'tertiary' ? 254 : 255;
      const open = (q: XY) => going.get(q.x + ',' + q.y)! > 0;
      for (let j = 0; j + 1 < line.length; j++) {
        const a = line[j], b = line[j + 1], margin = 40 * toMerc;
        const ax = a.x * k, az = a.y * k, bx = b.x * k, bz = b.y * k;
        if (Math.hypot(bx - ax, bz - az) < 1e-3 * toMerc || Math.max(ax, bx) < -margin || Math.max(az, bz) < -margin
            || Math.min(ax, bx) > span + margin || Math.min(az, bz) > span + margin) continue;
        roads.push({ ax, az, bx, bz, half: style.width / 2, lift: style.lift + 0.04, material, yard: /^(service|track)$/.test(cls),
          openA: j === 0 && open(a), openB: j + 2 === line.length && open(b) });
        owners.push({ id, way, line, cls, lift: style.lift });
      }
    }
    // A ramp starts on the ground: up to a kerb's height its asphalt belongs to the same outline.
    // It has no pavement of its own, but a street's must turn into its mouth, not run across it.
    for (const [id, way] of ways) {
      if (way.foot || way.rail) continue;
      const lift = drivable(layer.feature(id).properties)?.lift;
      if (lift !== undefined) for (const { pts, h, half } of plan.get(id)?.decks ?? []) for (let j = 1; j < pts.length; j++) {
        const [ax, az] = pts[j - 1], [bx, bz] = pts[j];
        if (Math.min(h[j - 1] - driveAt(ax, az), h[j] - driveAt(bx, bz)) > MOUTH || Math.hypot(bx - ax, bz - az) < 1e-3 * toMerc) continue;
        const wide = half ? Math.min(half[j - 1], half[j]) / toMerc : (way.width ?? 0) / 2;
        roads.push({ ax, az, bx, bz, half: wide, lift: lift + 0.04, material: 0, climbs: true });
        owners.push({ id, way, line: [], cls: '', lift });
      }
    }
    const paths: Capsule[] = [];
    for (const [id, way] of ways) {
      if (!way.foot) continue;
      for (const line of drawn.get(id)!) for (let j = 0; j + 1 < line.length; j++) {
        const a = line[j], b = line[j + 1];
        if (a.x !== b.x || a.y !== b.y) paths.push({ ax: a.x * k, az: a.y * k, bx: b.x * k, bz: b.y * k, half: (way.width ?? 1) / 2 });
      }
    }
    streetWalks(edges, roads, toMerc, {
      paths, landings: kerbs.landings,
      under(x, z) {
        // (most places have no deck near them, and need not ask how high the ground is)
        let g = NaN;
        return deckPieceAt(plan, x, z, toMerc, h => {
          if (g !== g) g = driveAt(x, z);
          return h > g - ONE_SURFACE && h < g + HEADROOM;
        });
      },
      footing(road, x, z, nx, nz): Footing {
        if (onRails(x, z, nx, nz)) return 'no';
        const { id, way } = owners[road];
        if (!paved(x, z, nx, nz, sections(id, x / k, z / k))) return 'bare';
        return way.oneway && median(id, x, z, nx, nz) ? 'median' : 'paved';
      },
      frontage(road, ax, az, bx, bz) {
        const { id, line, cls, lift } = owners[road];
        // The solid white edge lines on primary roads occupy the gutter.
        if (cls === 'primary') return;
        const length = Math.hypot(bx - ax, bz - az), ux = (bx - ax) / length, uz = (bz - az) / length;
        const seed = (Math.imul(Math.round(ax * 17), 73856093) ^ Math.imul(Math.round(az * 17), 19349663)) >>> 0;
        for (let s = (10 + seed % 13) * toMerc, n = 0; s < length - 5 * toMerc; s += (42 + (seed % 17)) * toMerc, n++) {
          const cover = (seed + n) % 4 === 0, offset = (cover ? 1.24 : 0.235) * toMerc;
          const x = ax + s * ux - uz * offset, z = az + s * uz + ux * offset;
          if (!onOtherRoad(id, x, z, ux, uz, line) && !nearJunction(x, z, 6.1 * toMerc)) builder.ironwork(x, z, ux, uz, lift + 0.048, toMerc, cover);
        }
      },
    });
  }
}

const KERB_CLASSES = /^(primary|secondary|tertiary|minor|residential|living_street|unclassified)$/;
/** A slip road between streets only turns a corner, and people walk along it. One off a main road
 * climbs to an interchange. */
const kerbed = (cls: string, ramp?: boolean) => KERB_CLASSES.test(cls) && !(ramp && cls === 'primary');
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
 * The map has no crossings at this zoom. Infer them on straight approaches
 * and give the kerbs the same crossing centres as the paint.
 */
function junctionDetails(builder: RoadBuilder, layer: VectorTile['layers'][string], ways: Map<number, Way>, drawn: Map<number, XY[][]>, k: number, toMerc: number, builtUp: Frontage, landings: [Pt, Pt][]) {
  type Arm = {
    id: number; line: XY[]; key: string; point: XY; dx: number; dy: number; len: number;
    half: number; lift: number; end: string; zebra: boolean; segment: XY;
  };
  const junctions = new Set<XY>();
  const kerbs = { crossings: new Map<XY, Crossing[]>(), landings: [] as Pt[] };
  const nodes = new Map<string, Arm[]>();
  for (const [i, way] of ways) {
    if (way.bridge || way.foot) continue;
    const p = layer.feature(i).properties;
    const cls = String(p.class ?? '');
    if (!KERB_CLASSES.test(cls) || p.brunnel === 'tunnel' || Number(p.ramp) === 1 || /^(no|none)$/.test(String(p.sidewalk))) continue;
    const zebra = ZEBRA_CLASSES.test(cls);
    const style = roadStyle(cls, String(p.subclass ?? ''), Number(p.ramp) === 1);
    if (!style) continue;
    const keyOf = (q: XY) => `${q.x},${q.y},${way.level}`;
    for (const line of drawn.get(i)!) for (let n = 0; n < line.length; n++) {
      const q = line[n];
      const key = keyOf(q);
      const list = nodes.get(key) ?? [];
      // the arms leaving this point: back along the line and on along it
      for (const o of [line[n - 1], line[n + 1]]) {
        if (!o) continue;
        const dx = o.x - q.x, dy = o.y - q.y, len = Math.hypot(dx, dy);
        const segment = o === line[n - 1] ? o : q;
        if (len > 0) list.push({ id: i, line, key, point: q, dx: dx / len, dy: dy / len, len: len * k, half: style.width / 2, lift: style.lift, end: keyOf(o), zebra, segment });
      }
      nodes.set(key, list);
    }
  }
  const white = hex('#f2f1ea');
  const stripe = 0.25 * toMerc, run = ZEBRA_HALF * toMerc;
  // Paint, kerb ramps, lane markings and free space for pedestrians all
  // refer to this crossing. Never place the two landings independently.
  const mark = (arm: Arm, cx: number, cz: number, junction: boolean, over = [arm]) => {
    const px = -arm.dy, pz = arm.dx;
    for (const sign of [-1, 1]) {
      const edge = (out: number): Pt => [cx + px * sign * (arm.half + out) * toMerc, cz + pz * sign * (arm.half + out) * toMerc];
      landings.push([edge(0), edge(3 * WALK_WIDTH)]);
      kerbs.landings.push(edge(0));
    }
    for (const { segment, dx, dy } of over) {
      const crossings = kerbs.crossings.get(segment) ?? [];
      crossings.push({ x: cx, z: cz, ux: dx, uz: dy, junction });
      kerbs.crossings.set(segment, crossings);
    }
    const count = Math.max(2, Math.floor(arm.half * 2 * 0.86));
    for (let s = 0; s < count; s++) {
      const off = (s - (count - 1) / 2) * toMerc;
      const sx = cx + px * off, sz = cz + pz * off;
      builder.segment(sx - arm.dx * run, sz - arm.dy * run, sx + arm.dx * run, sz + arm.dy * run, stripe, arm.lift + 0.055, white);
    }
  };
  /** A crossing on the edge of the tile would be cut in half: the neighbour does not see its junction or block whole. */
  const cut = (arm: Arm, cx: number, cz: number) => {
    const span = layer.extent * k;
    return Math.min(cx, cz, span - cx, span - cz) < (arm.half + 3 * WALK_WIDTH) * toMerc;
  };
  const through = (arms?: Arm[]) => arms?.length === 2 && arms[0].zebra && arms[1].zebra &&
    arms[0].half === arms[1].half && arms[0].dx * arms[1].dx + arms[0].dy * arms[1].dy < -0.94;
  /** A whole block, however many points and features the map draws it with: the pieces from here to the next
   * intersection, change in width or tight turn. */
  const blockFrom = (first: Arm) => {
    const pieces: { arm: Arm; from: number }[] = [], seen = new Set<XY>();
    let length = 0;
    for (let arm = first; !seen.has(arm.segment);) {
      seen.add(arm.segment);
      pieces.push({ arm, from: length });
      length += arm.len;
      const next = nodes.get(arm.end);
      if (!through(next)) break;
      arm = next![0].segment === arm.segment ? next![1] : next![0];
    }
    return { pieces, length };
  };
  const setbacks = new Map<string, number>();
  for (const [key, arms] of nodes) {
    if (arms.length < 3) continue;
    const q = arms[0].point;
    if (q.x <= 0 || q.y <= 0 || q.x >= layer.extent || q.y >= layer.extent) continue;
    for (const arm of arms) junctions.add(arm.point);
    if (arms.every(a => a.zebra) && isZebraJunction(arms)) {
      setbacks.set(key, (Math.max(...arms.map(a => a.half)) + CORNER_RADIUS) * toMerc + run);
    }
  }
  for (const [key, back] of setbacks) {
    const arms = nodes.get(key)!;
    for (const first of arms) {
      const { pieces, length } = blockFrom(first);
      if (length < back + run * 1.5) continue;
      const otherBack = setbacks.get(pieces[pieces.length - 1].arm.end);
      if (otherBack !== undefined && length < back + otherBack + 2 * run + toMerc) continue;
      const { arm, from } = pieces.find(p => p.from + p.arm.len >= back)!;
      const cx = arm.point.x * k + arm.dx * (back - from), cz = arm.point.y * k + arm.dy * (back - from);
      const count = Math.max(2, Math.floor(arm.half * 2 * 0.86));
      const paintHalf = (count - 1) / 2 * toMerc + stripe;
      const overlapsRoad = arms.some(other => {
        if (other === first) return false;
        const dot = arm.dx * other.dx + arm.dy * other.dy;
        if (dot < -0.5) return false; // the opposite approach lies behind the junction
        const cross = Math.abs(arm.dx * other.dy - arm.dy * other.dx);
        const off = Math.abs((cx - first.point.x * k) * other.dy - (cz - first.point.y * k) * other.dx);
        return off - run * cross - paintHalf * Math.abs(dot) < (other.half + 0.2) * toMerc;
      });
      if (overlapsRoad || cut(arm, cx, cz)) continue;
      const px = -arm.dy, pz = arm.dx, offset = (arm.half + WALK_WIDTH / 2) * toMerc;
      // The lines stop at the crossing on every piece between it and the junction, and just behind it.
      if (builtUp(cx + px * offset, cz + pz * offset, px, pz) || builtUp(cx - px * offset, cz - pz * offset, -px, -pz))
        mark(arm, cx, cz, true, pieces.filter(p => p.from < back + run + toMerc).map(p => p.arm));
    }
  }

  const midblock = (stops: Spot[], blocked: (arm: Arm, host: Set<XY[]>, x: number, z: number) => boolean) => {
    const used = new Set<XY>();
    for (const arms of nodes.values()) for (const first of arms) {
      if (!first.zebra || used.has(first.segment) || through(arms)) continue;
      const { pieces: block, length } = blockFrom(first);
      for (const { arm } of block) used.add(arm.segment);
      if (length < 90 * toMerc) continue;
      // The end cap of a continuation is part of the same road, even
      // when the map stores the next 5 metres as a reversed feature.
      const host = new Set(block.map(b => b.arm.line));
      // Measure walking distance from the existing paint, not from
      // the intersection centre behind it.
      const last = block[block.length - 1].arm;
      const occupied = [setbacks.get(first.key) ?? 0, length - (setbacks.get(last.end) ?? 0)];
      const place = (s: number) => {
        if (s < 0 || s > length || occupied.some(t => Math.abs(s - t) < 45 * toMerc)) return false;
        const { arm: a, from } = block.find(b => b.from + b.arm.len >= s)!;
        const u = s - from;
        if (Math.min(u, a.len - u) < 3.2 * toMerc) return false;
        const cx = a.point.x * k + a.dx * u, cz = a.point.y * k + a.dy * u;
        if (cut(a, cx, cz)) return false;
        // A midblock zebra needs two continuous, unobstructed footways.
        // Screen the paint as well as both landings against other roads.
        for (const d of [-2 * run, -run, 0, run, 2 * run]) {
          const x = cx + a.dx * d, z = cz + a.dy * d;
          if (blocked(a, host, x, z)) return false;
          for (const side of [-1, 1]) {
            const nx = -a.dy * side, nz = a.dx * side, offset = (a.half + WALK_WIDTH / 2) * toMerc;
            const px = x + nx * offset, pz = z + nz * offset;
            if (!builtUp(px, pz, nx, nz) || blocked(a, host, px, pz)) return false;
          }
        }
        mark(a, cx, cz, false);
        occupied.push(s);
        return true;
      };
      // Project each mapped stop onto its own kerb. Leave room for the
      // shelter and boarding area. An intersection nearby serves it first.
      const demand: number[] = [];
      for (const { arm: a, from } of block) stops.forEach(stop => {
        const dx = stop.x - a.point.x * k, dz = stop.z - a.point.y * k;
        const u = a.dx * dx + a.dy * dz;
        if (u < 0 || u > a.len || Math.abs(a.dx * Math.sin(stop.yaw) + a.dy * Math.cos(stop.yaw)) > 0.3) return;
        const across = Math.abs(dx * a.dy - dz * a.dx) / toMerc;
        if (Math.abs(across - a.half - 2.1) <= 1.5) demand.push(from + u);
      });
      for (const s of demand.sort((a, b) => a - b)) {
        if (occupied.some(t => Math.abs(s - t) < 45 * toMerc)) continue;
        for (const d of [9, -9, 14, -14]) {
          const at = s + d * toMerc;
          if (demand.every(t => Math.abs(t - at) >= 6 * toMerc) && place(at)) break;
        }
      }
      // Distribute additional crossings only in long remaining gaps.
      const limits = occupied.slice().sort((a, b) => a - b);
      for (let i = 1; i < limits.length; i++) {
        const gap = limits[i] - limits[i - 1];
        if (gap <= 200 * toMerc) continue;
        const count = Math.ceil(gap / (150 * toMerc));
        for (let j = 1; j < count; j++) {
          const centre = limits[i - 1] + j * gap / count;
          for (const d of [0, 5, -5, 10, -10]) if (place(centre + d * toMerc)) break;
        }
      }
    }
  };
  return { junctions, kerbs, midblock };
}

// ---- assembly --------------------------------------------------------------

export function buildWorldTile(buffer: ArrayBuffer, tile: TileId, options: WorldBuildOptions): WorldTileData {
  const span = tileSpan(tile.z);
  const corner = tileCorner(tile);
  const metersScale = Math.cos(latFromMercator(corner[1] - span / 2) * Math.PI / 180);
  const vt = readVectorTile(buffer, true);
  // Classify passages under buildings and roads before any consumers read the tile.
  const tileMeters = 40_075_016.686 * metersScale / 2 ** tile.z;
  openBuildingPassages(vt, tileMeters);
  const dem = options.dem;
  // vector ground; everything placed on it follows the (water-carved) terrain mesh
  const around = (options.neighbours ?? []).flatMap(({ dx, dy, buffer: b, dem }) => {
    try {
      // An empty vector tile can still supply terrain for the smoothing halo.
      const near = readVectorTile(b, true);
      openBuildingPassages(near, tileMeters);
      return [{ dx, dy, dem, vt: near }];
    } catch { return []; }
  });
  const { ground, terrainAt, groundFor, onBeach } = roadTerrain(vt, corner, dem, around, span, options.grid, metersScale, options.lite);
  const buildingAssemblies = new Map<string, BuildingAssembly>();
  const resolved = new Map<BuildingAssembly, BuildingAssembly>();
  for (const [id, assembly] of options.buildingAssemblies ?? []) {
    let shared = resolved.get(assembly);
    if (!shared) {
      const crest = assembly.crest ?? foundationHeight(assembly, (owner, u, v) => {
        const dx = owner.x - tile.x, dy = owner.y - tile.y;
        const g = groundFor(dx, dy);
        return g && gridGround(g.driveHeights, options.grid, u, v);
      });
      shared = { ...assembly, crest };
      resolved.set(assembly, shared);
    }
    buildingAssemblies.set(id, shared);
  }
  const groundAt = (x: number, z: number) => {
    const { ground: g, u, v } = terrainAt(x, z);
    // Shore cells are cut at the actual waterline. The dry half stands
    // on the raised bank, even if a submerged grid corner is metres down.
    // Only the wet half needs a pier extending to the river bed.
    const water = waterLevelIn(g.waterAreas, u * span, v * span);
    if (water == null) return gridGround(g.driveHeights, options.grid, u, v);
    // Match the submerged triangles clipped at the shoreline in groundVector.
    return Math.min(water - 0.05, gridGround(g.heights, options.grid, u, v));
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
  const metersAtZ = (z: number) => 1 / Math.cosh((corner[1] - z) / EARTH_RADIUS);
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
  // the tiles around: their roads go into the bridge plan (an unreadable one is left out)
  // the railway beds and sleepers go into their own small textured mesh
  const railBed = new RoadBuilder(pavementAt, span / options.grid, options.grid, true);
  const builtUp = builtUpAt(features, corner, span, 1 / metersScale, around);
  const { builder, edges: roadEdges, marks: roadMarks, masts, landings, trackBanks, lanes, repairedRoads, bridgeSolids } = roadMesh(vt, span, options.grid, { driveAt, groundAt, waterAt, metersAtZ, toMerc: 1 / metersScale, cell: span / options.grid }, pavementAt, bridgeList, groundSurface, deckSurface, furniture, around, railBed, features.transportation, builtUp, options.lite === true);
  const rails = meshOf(railBed, false, true);
  // Follow the drawn bank until the stream actually enters a water polygon.
  // The coarse grid can pick up a pond on a higher terrace across the street.
  const streamAt = (x: number, z: number) => {
    const { ground: g, u, v } = terrainAt(x, z);
    const water = waterLevelIn(g.waterAreas, u * span, v * span);
    return water == null ? gridGround(g.driveHeights, options.grid, u, v) : water + 0.04;
  };
  const streams = streamMesh(vt, span, metersScale, streamAt, options.grid);
  const bridges = new Float32Array(bridgeList);
  const pavement = new Float32Array(groundSurface.length + deckSurface.length);
  pavement.set(groundSurface);
  pavement.set(deckSurface, groundSurface.length);
  const roadSurface = buildRoadSurface(pavement, groundSurface.length);
  // Rounded corners and raised approaches extend beyond the source lines.
  // Plan against the final triangles before adding the purely visual lawns.
  const covers = stationCovers(vt, span, metersScale);
  const streets = planStreets(corner, span, metersScale, features, furniture.shelters, furniture.fixtures,
    (x, z, deckOnly) => surfaceHeight(roadSurface, x, z, undefined, deckOnly ? 'deck' : undefined) != null,
    { builtUp, landings, furniture, bridge: { surface: roadSurface, solids: bridgeSolids },
      stationCover: covers ? (tags, ring) => !Number(tags.render_min_height) && Number(tags.render_height) < 2 * FLOOR && covers(tags, ring) : undefined });
  if (!options.lite) {
    // Each accepted row already has a measured clear run. Use exactly
    // those sections for its lawn, including shortened ends and bends.
    const lawn = hex('#a9cf92');
    for (const p of streets.plants) if (p.species === 'hedge') {
      const half = HEDGE_HALF * (p.len ?? 1) / metersScale;
      const dx = Math.cos(p.yaw) * half, dz = -Math.sin(p.yaw) * half;
      builder.segment(p.x - dx, p.z - dz, p.x + dx, p.z + dz, LAWN_HALF / metersScale, 0.03, lawn);
    }
  }
  const pois = gameplayPois(vt, tile);
  // on a bridge / causeway the surface is the deck
  const surfaceAt = (x: number, z: number) => Math.max(groundAt(x, z), surfaceHeight(roadSurface, x, z) ?? -Infinity);

  const stadiums = planStadiums([{ vt, dx: 0, dy: 0 }, ...around], { span, corner, metersAt: metersAtZ,
    streetAt: (x, z) => lanes.at(x, z) != null });
  const stands = buildStands(stadiums, span, groundAt);
  // the field of a stadium the map has none for: turf in strips, each cut at the tile's edge
  if (!options.lite) for (const { field, scale } of stadiums) if (field && field.length >= 50 && field.width >= 30) {
    const { c, u, length, width } = field;
    const strip = (along: number, v: number, half: number, y: number, rgb: [number, number, number]) => {
      const x = c[0] - u[1] * v * scale, z = c[1] + u[0] * v * scale, dx = u[0] * along * scale, dz = u[1] * along * scale;
      const part = clipSegment(x - dx, z - dz, x + dx, z + dz, span);
      if (part) builder.segment(...part, half * scale, y, rgb);
    };
    const count = Math.round(width / 4), each = width / count;
    for (let i = 0; i < count; i++) strip(length / 2, (i + 0.5) * each - width / 2, each / 2, 0.03, hex('#a9cf92'));
    const { lines, goals } = footballField(c[0], c[1], u, length, width, metersScale);
    for (let i = 0; i < lines.length; i += 5) {
      const part = clipSegment(lines[i], lines[i + 1], lines[i + 2], lines[i + 3], span);
      if (part) builder.segment(...part, 0.07 * scale, 0.05, hex('#f4f4ee'));
    }
    furniture.goals.push(...goals.filter(g => g.x >= 0 && g.z >= 0 && g.x < span && g.z < span));
  }

  const doors: Approach[] = [];
  const buildings = packHouses(buildTile(vt, tile, {
    stands: stadiums.length ? { replace: (id, ring) => standsReplace(stadiums, id, ring), footprints: stands.footprints } : undefined,
    stationCovers: covers,
    facadeSkin: options.facadeSkin,
    cityCenter: options.cityCenter,
    buildingAssemblies,
    chunks: options.chunks,
    windows: false,
    packed: true,
    dem,
    // same height field as the visible ground mesh — keeps feet on the plaza
    terrain: {
      heights: ground.heights, shoreHeights: ground.driveHeights, grid: options.grid,
      across(x, z) {
        const dx = Math.floor(x / span), dy = Math.floor(z / span);
        const g = groundFor(dx, dy);
        return g ? gridGround(g.driveHeights, options.grid, x / span - dx, z / span - dy) : NaN;
      },
    },
    inset: options.inset,
    legacyColors: true,
    detailed: { region: options.region },
    lite: options.lite,
    facesStreet: streets.facesStreet,
    approach: options.lite ? undefined : (x, z, nx, nz, width, mask) => doors.push({ x, z, nx, nz, width, mask }),
    forecourt: options.lite ? undefined : (x,z,nx,nz,width) => {
      const apron=streets.forecourt(x,z,nx,nz,width,pavementAt);
      if (!apron) return;
      builder.segment(x,z,apron.x,apron.z,apron.half,.055,[128,252,0]);
      streets.reserveLine([x,z],[apron.x,apron.z],width/2);
    },
    entrance: options.lite ? undefined : (x, z, nx, nz, width) => {
      const walk = streets.entranceWalk(x, z, nx, nz, width);
      if (!walk) return;
      const run = Math.hypot(walk.x - x, walk.z - z) * metersScale;
      if (Math.abs(pavementAt(x, z) - pavementAt(walk.x, walk.z)) > .15 * run) return;
      // The same terrain tessellation and paving as pedestrian squares.
      // Tuck under both the 17 cm step and the 8 cm footway, with no new drive surface.
      builder.segment(x, z, walk.x, walk.z, walk.half, .055, [128, 252, 0]);
      streets.reserveLine([x, z], [walk.x, walk.z], width / 2);
    },
    pois,
    laneAt: lanes.at,
    pavingAt: (x, z) => surfaceHeight(roadSurface, x, z, undefined, 'ground'),
    // no houses punching through overpasses — short sheds under the deck may stay
    onElevatedBridge: (x, z, crest, foot, top, decksOnly) => {
      if (!decksOnly && foot <= crest && (trackBanks?.blocked(x, z) ||
        (lanes.main(x, z) && surfaceHeight(roadSurface, x, z, undefined, 'ground') != null))) return true;
      // A flyover above the roof must not hide a lower deck through the house.
      const deck = surfaceHeight(roadSurface, x, z, undefined, 'deck', top + 1);
      if (deck == null) return false;
      // A hillside building takes its roof datum from the highest corner,
      // but the walls below it run down to the local terrain.
      const bed = driveAt(x, z);
      if (deck - bed < 1.8) return false;
      return (foot > crest ? foot : bed) < deck + 1.8;
    },
  }));

  // A mapped garage can disappear when its volume intersects a raised road.
  for (const { site, h, close } of builder.entrances) {
    if (!hasEntrance(buildings.footprints, site, h)) close();
  }
  if (builder.parapets.length) buildParapets(builder, 1 / metersScale);
  const vegetation = buildVegetation(corner, span, metersScale, { ...features, airfields: airfieldAreas(vt, tile) } as unknown as Record<string, MapFeature[]>,
    surfaceAt, furniture, streets, masts, militaryPerimeters(vt, span), onBeach, doors.length ? {
      doors, sidewalks: roadEdges, height: pavementAt,
      walk: (a, b, half, mask) => builder.segment(...a, ...b, half, .055, [mask, 250, 0]),
      lawn: (x, z, ux, uz, tree, hedge) =>
        builder.patch(x, z, ux, uz, .03, 2.35 / metersScale, 1.25 / metersScale, tree ? hedge ? 5 : 3 : 4),
    } : undefined);
  return {
    tile,
    corner,
    metersScale,
    dem,
    ground,
    bridges,
    bridgeSolids: builder.bridgeSolids.length === bridgeSolids.length ? bridgeSolids : Float32Array.from(builder.bridgeSolids),
    // Under a far tile's wheels there is nobody: what moves there takes the terrain, which its
    // roads lie on within a few centimetres (WorldTiles.groundLevel), and there are no decks.
    roadSurface: options.lite ? buildRoadSurface(new Float32Array()) : roadSurface,
    roadEdges,
    roadMarks,
    repairedRoads,
    lite: options.lite === true,
    rails,
    stands: stands.mesh,
    streams,
    buildings,
    roads: meshOf(builder, true),
    vegetation,
    // the game's points of interest decoded here too: on the main thread every tile's PBF was
    // parsed again for them (thousands of POIs a tile in a big city), in one frame
    features: packSent({ ...features, poi: pois, aerodrome_label: layerFeatures(vt, 'aerodrome_label', tile) }),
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
  const out = [...houseTransferables(data.buildings), ...vegetationTransferables(data.vegetation)];
  out.push(...groundTransferables(data.ground), data.bridges.buffer as ArrayBuffer);
  out.push(data.bridgeSolids.buffer as ArrayBuffer);
  out.push(data.roadSurface.triangles.buffer as ArrayBuffer, data.roadSurface.offsets.buffer as ArrayBuffer, data.roadSurface.entries.buffer as ArrayBuffer);
  for (const mesh of [data.roads, data.roadEdges, data.roadMarks, data.rails, data.streams, data.stands]) {
    if (!mesh) continue;
    out.push(mesh.positions.buffer as ArrayBuffer, mesh.ground.buffer as ArrayBuffer, mesh.index.buffer as ArrayBuffer);
    if (mesh.cells) out.push(mesh.cells.boxes.buffer as ArrayBuffer, mesh.cells.ends.buffer as ArrayBuffer);
    if (mesh.colors) out.push(mesh.colors.buffer as ArrayBuffer);
    if (mesh.uvs) out.push(mesh.uvs.buffer as ArrayBuffer);
  }
  if (data.dem) out.push(data.dem.buffer as ArrayBuffer);
  for (const layer of Object.values(data.features)) out.push(...packedTransferables(layer));
  out.push(data.raw);
  return out;
}
