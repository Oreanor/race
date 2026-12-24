// Turns one OpenFreeMap PBF tile into GPU-ready typed arrays.
//
// Pure and DOM-free: runs inside the tile worker and in node tests.
// Output is batched per chunk (a sub-square of the tile): one indexed geometry
// for all walls + roofs in the chunk, plus one instance list for windows.
// Geometry is relative to the tile's north-west corner, in mercator meters
// horizontally (x east, z south) and true meters vertically.

import { VectorTile, classifyRings } from '@mapbox/vector-tile';
import earcut from 'earcut';
import { createRecipe, HIGH_RISE_HEIGHT, HOUSE_PALETTE, indexFor, MAP_STOREY, portuguesePastel, unitRand, type BuildingRecipe } from '../../game/buildings/BuildingStyles.ts';
import { keySeed } from '../map/sharedRandom.ts';
import { simpleFootprint } from '../../game/buildings/footprintForm.ts';
import { facadeGrid, facadeRows } from '../../game/buildings/FacadeGenerator.ts';
import { buildRoof, canPitch, simplifyRing, surfaceHeight, ROOF_DORMER, ROOF_GABLE, ROOF_TRIM, type RoofKind as PitchedKind, type RoofPoint } from '../../game/buildings/RoofGenerator.ts';
import { PIECES, ROOF_LIP } from '../../game/buildings/pieces.ts';
import type { InstanceSet } from './vegetationTile.ts';
import { buildingStyleKey, primaryTileSeam } from '../../game/buildings/wallOverlap.ts';
import { clusterBuildingStyleKeys, ringArea } from '../../game/buildings/buildingStyleCluster.ts';
import { assembledWall, type BuildingAssembly } from './buildingAssembly.ts';
import { buildingPoints, displayGrid, partTop, plazaPavilions, solidPart, stationCovers } from './buildingForm.ts';
import { planCivicSites, profile, type CivicSite } from './civicSites.ts';
import { civicModel } from './civicModels.ts';
import { industrialUse, shaftFrame } from './industrialSites.ts';
import { hallColour, hallPanels, shedRoof, headframe } from './industrialModels.ts';
import { venueUse, venueAt, type Venue } from './venueSites.ts';
import { isPublicUse, PUBLIC_HEIGHT, publicSites } from './publicSites.ts';
import { battlements, castleBands, MERLON_HEIGHT, venueColours, venueWall, venueRoof, PALACE_ROOF_MATERIAL } from './venueModels.ts';
import { attachedTowers, castleGrounds, courtRuns, curtainRuns, innerTower, planCastles, wallTowers } from './castlePlan.ts';
import { CASTLE_STYLE, isCastleStyle } from '../buildings/skins.ts';
import { clearedByLandmark, fromLandmarkFrame, LANDMARKS, landmarkReach, stoneOfLandmark } from '../landmarks/registry.ts';
import { cutCoveredWalls } from './wallCut.ts';
import { cutCoveredRoofs, type FlatRoof } from './roofCut.ts';
import { addFacadeRelief, COOLER, coolerMount } from './facadeRelief.ts';
import { prepareFacadeIndex, type FacadeIndex } from './facadeIndices.ts';
import { sortBySquare, type HouseBlocks } from './houseBlocks.ts';
import { cityDistricts } from './cityDistricts.ts';
import type { StandFootprint } from './stadium.ts';
import { basementBays, CITY_RHYTHM, cityRhythm, DISPLAY, doorRoom, doorSteps, encodeClearance, GRADE_SCALE, gradeOffset, HUMP_STEPS, OPENING_PLAN, pavementBend, seeded3, SIGNED_ENTRY, stepGrade, STEP_DEPTH, STEP_RISE, STEP_ROWS, STEP_SINK, type Display } from './doorSteps.ts';
import { segmentDistance as laneDistance } from './roadNetwork.ts';
import { addSign, entrySignFits, fasciaCenter, roofSign, signBottom, signFronts, type StreetTest } from './frontageSigns.ts';
import type { PoiFeature, SignKind } from '../../game/poi.ts';
import { tileCorner, tileSpan, latFromMercator, mercatorX, mercatorY, type TileId } from '../mercator.ts';
import { DEM_SIZE, sampleDem } from './dem.ts';
import { desertness } from './desertGround.ts';
import { outlinePoints, outlinesOf, readVectorTile } from './tileReader.ts';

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
  /** Runs of vertices owned by one footprint, packed [footprint, exclusive end].
   * Facades, trim and roofs are emitted in different passes into the same chunk. */
  buildingRuns?: Uint32Array;
  positions: Float32Array;
  normals: Int8Array;
  colors: Uint8Array;
  /** u, v in bays/floors, glass variant (low two bits) and clearance for full-width glazing */
  facade: Float32Array;
  /** raw DEM height (m) under each vertex; the shader multiplies by terrain exaggeration */
  ground: Float32Array;
  /** First vertex of each wall quad with a window grid, in drawing order. */
  wallQuads: Uint32Array;
  /** Building centre per entry of wallQuads (tile-local x, z). */
  center: Float32Array;
  /** Resolved mixed skin index, roof roll and total height, shared by all parts. */
  style: Float32Array;
  /** window grid per wall vertex: columns, rows, column step (m), row step (m); 0 columns = solid, negative = masked near detail (facadeRelief.ts) */
  win: Float32Array;
  /** window frame width and height (m); the ground in window rows (0 = the grid's foot, below it negative)
   * at this vertex, and how much it changes per column, so a fragment finds the ground under any column */
  winSize: Float32Array;
  /** Low byte: terrain clearance. Signed high byte: central pavement deviation. */
  windowStart: Int16Array | Uint8Array;
  /** Indices before the optional near-only relief at the end of the batch. */
  baseIndexCount?: number;
  index: Uint16Array | Uint32Array;
  /** The squares the base index is sorted by, to draw it nearest first. */
  blocks?: HouseBlocks;
  /** Undefined for offline builds without a requested style, null if no filtering is needed. */
  facadeIndex?: FacadeIndex | null;
  windows: WindowData;
};

export type TileStats = {
  features: number;
  buildings: number;
  /** of the full tile's houses, in a far one too: the haze is set by them (densityReach.ts) */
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
  /** Only volumes joined across tile cuts by assembleBuildings. Never a source feature id. */
  welds?: Map<number, string>;
  /** Fragment count for raised volumes, including unloaded tiles. */
  weldParts?: Map<number, number>;
  coords: Float32Array;
  ringStart: Uint32Array;
  buildingStart: Uint32Array;
  bounds: Float32Array;
  heights: Float32Array;
  /** how high (m) each building's underside is off the ground: a raised part (min_height) has open space under it */
  bases: Float32Array;
  roofs: Float32Array;
  /** Ground triangles (tile x, tile z, raw elevation) for sloping wall walks. */
  walks?: Map<number, Float32Array>;
  /** Skins that show the ridge instead of the recessed deck, per footprint. */
  pitchMask?: Uint8Array;
};

/** floats per building in FootprintData.roofs */
export const ROOF_STRIDE = 8;
/** Height of the coping above the flat deck under a switchable slope. */
export const DECK_RECESS = 0.36;
/** As for door steps, negative rows carry a skin mask in aWin.z. */
const ROOF_ROWS = -2;

/** Small roof props, instanced: chimneys and vents (same rules as BuildingManager). */
export type RoofInstances = InstanceSet & { skinMask?: Uint8Array };
export type AccentData = Record<'chimney' | 'vent' | 'antenna' | 'dish' | 'ac', RoofInstances>;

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
  /**
   * A far tile (worldTile.ts), drawn from a kilometre away and further, where a pixel is over half a
   * metre: leave out what cannot be told from there. The outlines, colours, window grids and collision
   * volumes stay those of the full tile, which takes over in front of the player's eyes.
   */
  lite?: boolean;
  stationCovers?: ReturnType<typeof stationCovers>;
  facadeSkin?: number;
  cityCenter?: [number, number];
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
  terrain?: {
    heights: Float32Array; grid: number; shoreHeights?: Float32Array;
    /** Unclamped terrain for a welded wall, in tile-local metres. NaN outside the available grid. */
    across?: (x: number, z: number) => number;
  };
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
  /** Does a ray from this wall in its outward direction reach a nearby street? */
  facesStreet?: StreetTest;
  /** Ground paving can only follow doors present in every architectural skin. */
  entrance?: (x: number, z: number, nx: number, nz: number, width: number) => void;
  forecourt?: (x: number, z: number, nx: number, nz: number, width: number) => void;
  /** A ground-floor approach. A zero mask only reserves space (shop or garage). */
  approach?: (x: number, z: number, nx: number, nz: number, width: number, mask: number) => void;
  /** Ground pavement only. A bridge above the entrance is not its doorstep. */
  pavingAt?: (x: number, z: number) => number | null;
  laneAt?: (x: number, z: number) => Lane | undefined;
  pois?: PoiFeature[];
  /**
   * True when this building would punch through an elevated deck (tile-local x/z, crest/foot/top m).
   * Skipped so overpasses keep a clear carriageway and their piers.
   */
  onElevatedBridge?: (x: number, z: number, crest: number, foot: number, top: number, decksOnly?: boolean) => boolean;
  /** Stadium stands (stadium.ts), drawn on their own: the parts they replace and their footprints for the collisions. */
  stands?: { replace: (id: string, ring: Pt[]) => boolean; footprints: StandFootprint[] };
  /** The vertices are packed next (housePack.ts), never sent as they are: left where the builders wrote
   * them, not copied out to size. */
  packed?: boolean;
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

/** The actual high point and the excess over the straight grade used by the window grid. */
function wallGrade(ax: number, az: number, bx: number, bz: number, cell: number,
  at: (x: number, z: number) => number) {
  const a = at(ax, az), b = at(bx, bz), highEnd = Math.max(a, b);
  let high = highEnd, crown = 0, dip = 0;
  alongWall(ax, az, bx, bz, cell, t => {
    if (t === 0 || t === 1) return;
    const h = at(ax + (bx - ax) * t, az + (bz - az) * t);
    high = Math.max(high, h);
    const residual = h - (a + (b - a) * t);
    crown = Math.max(crown, residual);
    dip = Math.max(dip, -residual);
  });
  return { low: Math.min(a, b), highEnd, high, crown, dip };
}

/**
 * Residual height above the grade used by the window shader. A raised
 * midpoint is already in the grade, so it needn't hide both ends of a
 * long wall. At a dip the grade itself has a low point between terrain
 * samples, which must also be tested for clearance.
 */
function humpAlongWall(ax: number, az: number, bx: number, bz: number, cell: number,
  at: (x: number, z: number) => number, ga: number, gb: number,
  u0: number, u1: number, cols: number, bend: number) {
  let hump = 0, dip = 0;
  const check = (t: number) => {
    const residual = at(ax + (bx - ax) * t, az + (bz - az) * t) - (ga + (gb - ga) * t);
    hump = Math.max(hump, residual - pavementBend(cols, u0 + (u1 - u0) * t, bend));
    dip = Math.max(dip, -residual);
  };
  alongWall(ax, az, bx, bz, cell, check);
  // Test every break in the piecewise-linear pavement too.
  if (bend && u1 > u0) {
    const middle = Math.floor(cols / 2) + .5;
    if (u0 < 0) check(-u0 / (u1 - u0));
    if (u0 < middle && middle < u1) check((middle - u0) / (u1 - u0));
    if (u1 > cols) check((cols - u0) / (u1 - u0));
  }
  return { hump, dip };
}

/** windowStart for a wall whose rows count from the grid's foot whatever the ground (raised parts). */
export const ROWS_FROM_FOOT = 255;

/** Wall kept clear round every window: nothing (a roof, a neighbour's wall, the wall's top) comes closer (m). */
const WINDOW_CLEAR = 0.12;
/** The farthest a roof's trim stands out past its walls (m): 50 cm eaves and their board. */
const TRIM_REACH = 0.66;
/** A gap of up to a metre between two houses still reads as a shared wall. */
const PARTY_GAP = 1;
/** A neighbour within one storey of this roof is the same height: the shared end stays solid.
 *  Anything lower only covers up to its own roof. A facade or a back above a projecting
 *  ground floor, and an end wall above a shorter neighbour, keep their windows. */
const PARTY_WALL_DROP = FLOOR;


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
  wallQuads: number[] = [];
  center: number[] = [];
  style = new Float32Array(this.room * 3);
  styleValues: [number, number, number] = [0, 0, 0];
  win = new Float32Array(this.room * 4);
  winSize = new Float32Array(this.room * 4);
  windowStart = new Int16Array(this.room);
  private grow() {
    const room = this.room * 2;
    const more = <A extends Float32Array | Int8Array | Uint8Array | Int16Array>(old: A, per: number): A => {
      const next = new (old.constructor as new (n: number) => A)(room * per);
      next.set(old);
      return next;
    };
    this.positions = more(this.positions, 3); this.normals = more(this.normals, 3); this.colors = more(this.colors, 3);
    this.facade = more(this.facade, 3); this.ground = more(this.ground, 1);
    this.style = more(this.style, 3); this.win = more(this.win, 4); this.winSize = more(this.winSize, 4);
    this.windowStart = more(this.windowStart, 1);
    this.room = room;
  }
  firstWindowRow = 0;
  index: number[] = [];
  relief: number[] = [];
  /** triangles of the full tile left out of a far one */
  skipped = 0;
  buildingRuns: number[] = [];
  finishPart(fp: number) {
    const runs = this.buildingRuns;
    if ((runs.at(-1) ?? 0) === this.count) return;
    if (runs.at(-2) === fp) runs[runs.length - 1] = this.count;
    else runs.push(fp, this.count);
  }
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
    const i = this.count++, i3 = i * 3, i4 = i * 4;
    const positions = this.positions;
    positions[i3] = x; positions[i3 + 1] = y; positions[i3 + 2] = z;
    this.ground[i] = ground;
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
    if (this.grid[0] >= 1) {
      this.wallQuads.push(this.count);
      this.center.push(this.cx, this.cz);
    }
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

  flatRoof(flat: number[], triangles: number[], height: number, rgb: Pt3, crest: number, fixedMaterial?: number) {
    if (!triangles.length) return;
    const start = this.count;
    this.grid = fixedMaterial !== undefined ? [0, STEP_ROWS, 31, fixedMaterial, 0, 0] : [0, 0, 0, 0, 0, 0];
    for (let i = 0; i < flat.length; i += 2) {
      this.vertex(flat[i], height, flat[i + 1], 0, 1, 0, rgb, SOLID_U, SOLID_V, ROOF_SHADE, crest);
    }
    // earcut winds clockwise in x/z-down space. Flip for an upward face.
    for (let t = 0; t < triangles.length; t += 3) {
      this.index.push(start + triangles[t], start + triangles[t + 2], start + triangles[t + 1]);
    }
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

export function prepareRing(points: { x: number; y: number }[], extent: number): Pt[] {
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
function insetRing(ring: Pt[], sign: number, d: number, cut?: (a: Pt, b: Pt) => boolean): Pt[] {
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
    // Never recess the artificial edge down the middle of a roof. Intersect
    // the real offset facade with the unchanged tile boundary instead.
    if (cut) {
      const inCut = cut(p, c), outCut = cut(c, q);
      if (inCut && outCut) { out.push(c); continue; }
      if (inCut || outCut) {
        const tx = inCut ? n1z : n2z, tz = -(inCut ? n1x : n2x);
        const dot = inCut ? tx * n2x + tz * n2z : tx * n1x + tz * n1z;
        const move = Math.abs(dot) > 0.1 ? d / dot : 0;
        out.push([c[0] - tx * move, c[1] - tz * move]);
        continue;
      }
    }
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

/** Keep the whole cabinet on the roof, even at a concavity. */
function fitsCabinet(points: RoofPoint[], p: RoofPoint, radius: number) {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[j], b = points[i];
    if (pointToSegment(p.x, p.z, a.x, a.z, b.x, b.z) < radius + 0.3) return false;
    if ((a.z > p.z) !== (b.z > p.z) && p.x < a.x + (b.x - a.x) * (p.z - a.z) / (b.z - a.z)) inside = !inside;
  }
  return inside;
}

// Two 6-bit clearances, rounded inwards to 1/128 of a cell. Stored in the
// existing integer glass selector so the vertex stride and wall UVs stay put.
export function glazingLimits(glass: number, inset: number, head: number) {
  const side = Math.min(63, Math.max(0, Math.ceil(inset * 128 - 1e-5)));
  const top = Math.min(63, Math.max(0, Math.ceil(head * 128 - 1e-5)));
  return glass + 4 * (side + 64 * top);
}

class Props {
  masks: number[] = [];
  matrices: number[] = [];
  ground: number[] = [];
  colors: number[] = [];
  /** `yaw`: turned about the vertical (radians), +z of the model toward (sin, cos) */
  push(x: number, y: number, z: number, toMerc: number, ground: number, rgb: Pt3, yaw = 0, mask = 31, width = 1, height = 1) {
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const scale = width * toMerc;
    this.matrices.push(c * scale, 0, -s * scale, 0, 0, height, 0, 0, s * scale, 0, c * scale, 0, x, y, z, 1);
    this.masks.push(mask);
    this.ground.push(ground);
    this.colors.push(rgb[0], rgb[1], rgb[2]);
  }
  done(): RoofInstances {
    const skinMask = this.masks.some(mask => mask !== 31) ? Uint8Array.from(this.masks) : undefined;
    return { skinMask, count: this.ground.length, matrices: new Float32Array(this.matrices), ground: new Float32Array(this.ground), colors: new Float32Array(this.colors) };
  }
}

// Instanced window size in true meters.
const WINDOW_W = 1.2;
const WINDOW_H = 1.5;
const WINDOW_SPACING = 2.7;
const COURT_PLASTER = ['#E7D4B5', '#EDDABD', '#DDBB97', '#DFC6A4'];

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

/**
 * What finishes a building's walls at the roof, chosen with its roof (pass 1) and drawn
 * with the walls (pass 2), so it follows them where a neighbour's wall takes over:
 * lip: a band in roof colour flush with the flat roof; eaves: the wall going on up to a
 * pitched roof; cornice: a moulding standing out of the wall under the roof's edge;
 * parapet: the wall going on up past the roof (to `top`).
 */
type Trim = { mode: 'lip' | 'eaves' | 'cornice' | 'parapet'; depth: number; height: number; rgb: Pt3; top: number; deck?: FlatRoof };
// walls are collected and resolved per tile, then emitted (see pass 2)
type Face = {
  owner: string; ax: number; az: number; bx: number; bz: number; y0: number; y1: number; order: number;
  chunk: ChunkBuilder; cx: number; cz: number; styleValues: [number, number, number]; nx: number; nz: number; length: number; ground: [number, number];
  crest: number; base: number; top: number; wall: Pt3; roof: Pt3; glass: number; recipe: BuildingRecipe;
  facadeLength: number; facadeOffset: number;
  windows: boolean; street: boolean; rounded: boolean; allowRelief: boolean;
  pavilion?: 'front' | 'side';
  special: 'works' | 'tank' | Venue | undefined;
  fireLevels?: number;
  courtyard: boolean;
  curtain?: boolean;
  trim: Trim;
  /** its building in the footprint arrays */
  fp: number;
  /** the walls before and after this one round its ring (faces index, -1: none) */
  prev: number; next: number;
  /** how a moulding's front moves out per metre of depth at A and B to meet the next wall's (null: too sharp a corner) */
  ma: Pt | null; mb: Pt | null;
};

/** Resolve ownership once before emitting walls and cornices. */
function visibleWalls(faces: Face[], toMerc: number) {
  // walls up to 40 cm apart are one wall: OSM neighbours rarely share their vertices
  // exactly, and two faces that close flicker through each other from any distance
  const pieces = cutCoveredWalls(faces, 0.4 * toMerc);
  const reachesTop = (face: Face, cap: number | undefined) => !(cap != null && cap - face.crest < face.top - 0.05);
  // which walls still reach their top at their start (A) and end (B): a moulding turns the
  // corner onto the next wall only where that wall is there to take it
  const openA = new Uint8Array(faces.length), openB = new Uint8Array(faces.length);
  for (const { wall, t0, t1, top } of pieces) {
    if (!reachesTop(wall, top)) continue;
    if (t0 === 0) openA[wall.order] = 1;
    if (t1 === 1) openB[wall.order] = 1;
  }
  const corniceTurn = (face: Face, start: boolean) => {
    const adjacent = start ? face.prev : face.next;
    if (adjacent < 0 || faces[adjacent].trim !== face.trim) return null;
    return (start ? openB : openA)[adjacent] ? (start ? face.ma : face.mb) : null;
  };
  return { pieces, reachesTop, corniceTurn };
}

/** Work at source precision until every opening and projection is placed.
 * Both offset arrays already include the final end position. */
function footprintIndex(fpBuildings: number[], fpRings: number[], fpCoords: number[], fpBounds: number[], metersScale: number) {
  const toMerc = 1 / metersScale;
  // Footprints by 32 m cell, to find a lower roof standing against a wall.
  const fpCount = fpBuildings.length - 1;
  const fpCell = 32 / metersScale;
  const fpGrid = new Map<number, number[]>();
  for (let b = 0; b < fpCount; b++) {
    for (let gx = Math.floor(fpBounds[b * 4] / fpCell); gx <= Math.floor(fpBounds[b * 4 + 2] / fpCell); gx++) {
      for (let gz = Math.floor(fpBounds[b * 4 + 1] / fpCell); gz <= Math.floor(fpBounds[b * 4 + 3] / fpCell); gz++) {
        const key = gx * 65536 + gz;
        const list = fpGrid.get(key);
        if (list) list.push(b); else fpGrid.set(key, [b]);
      }
    }
  }
  const insideFp = (b: number, x: number, z: number) => {
    if (x < fpBounds[b * 4] || x > fpBounds[b * 4 + 2] || z < fpBounds[b * 4 + 1] || z > fpBounds[b * 4 + 3]) return false;
    let hit = false;
    for (let r = fpBuildings[b]; r < fpBuildings[b + 1]; r++) {
      const p0 = fpRings[r], p1 = fpRings[r + 1];
      for (let i = p0, j = p1 - 1; i < p1; j = i++) {
        const xi = fpCoords[i * 2], zi = fpCoords[i * 2 + 1], xj = fpCoords[j * 2], zj = fpCoords[j * 2 + 1];
        if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) hit = !hit;
      }
    }
    return hit;
  };
  const nowhere: number[] = [];
  const atPoint = (x: number, z: number) => fpGrid.get(Math.floor(x / fpCell) * 65536 + Math.floor(z / fpCell)) ?? nowhere;
  /** the houses already looked at for a wall, by the number of the question */
  const asked = new Int32Array(fpCount);
  let question = 0;
  /** Nearby houses for shared side walls and projecting roof trim. */
  const standingNear = (face: Face) => {
    const pad = Math.max(PARTY_GAP, TRIM_REACH + 0.3) * toMerc;
    const x0 = Math.min(face.ax, face.bx) - pad, x1 = Math.max(face.ax, face.bx) + pad;
    const z0 = Math.min(face.az, face.bz) - pad, z1 = Math.max(face.az, face.bz) + pad;
    const near: number[] = [];
    question++;
    for (let gx = Math.floor(x0 / fpCell); gx <= Math.floor(x1 / fpCell); gx++) {
      for (let gz = Math.floor(z0 / fpCell); gz <= Math.floor(z1 / fpCell); gz++) {
        for (const b of fpGrid.get(gx * 65536 + gz) ?? nowhere) {
          if (asked[b] === question || b === face.fp) continue;
          asked[b] = question;
          if (fpBounds[b * 4] <= x1 && fpBounds[b * 4 + 2] >= x0 && fpBounds[b * 4 + 1] <= z1 && fpBounds[b * 4 + 3] >= z0) near.push(b);
        }
      }
    }
    return near;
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
    for (let r = fpBuildings[b]; r < fpBuildings[b + 1]; r++) {
      const p0 = fpRings[r], p1 = fpRings[r + 1];
      for (let i = p0, j = p1 - 1; i < p1; j = i++) {
        const jx = fpCoords[j * 2], jz = fpCoords[j * 2 + 1], ix = fpCoords[i * 2], iz = fpCoords[i * 2 + 1];
        if ((jx < sx0 && ix < sx0) || (jx > sx1 && ix > sx1) || (jz < sz0 && iz < sz0) || (jz > sz1 && iz > sz1)) continue;
        best = Math.min(best, segmentDistance(jx, jz, ix, iz, px, pz, qx, qz));
        if (best === 0) return 0;
      }
    }
    return best * metersScale;
  };
  return { atPoint, insideFp, standingNear, footprintToSegment };
}

function startBuildings(tile: TileId, options: BuildOptions) {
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
  const pitchMasks: number[] = [];
  const flatRoofs: (FlatRoof & { chunk: ChunkBuilder; rgb: Pt3; style: Pt3; fp: number; fixedMaterial?: number; raise: number })[] = [];
  /** Per footprint: how far its roof's trim stands up over the roof (a parapet) and out past its walls (eaves, a cornice), in metres. */
  const fpTrim: number[] = [];
  const faces: Face[] = [];

  const dem = options.dem ?? null;
  const terrain = options.terrain ?? null;
  const terrainAt = (x: number, z: number) => {
    if (!terrain) return dem ? sampleDem(dem, x / span * DEM_SIZE, z / span * DEM_SIZE) : 0;
    const height = sampleTerrainGrid(terrain.heights, terrain.grid, x / span, z / span);
    return terrain.shoreHeights
      ? Math.max(height, sampleTerrainGrid(terrain.shoreHeights, terrain.grid, x / span, z / span))
      : height;
  };
  return { tile, options, span, corner, metersScale, toMerc, terrain, terrainAt, builders, n, stats,
    chimneys, vents, antennas, dishes, coolers, faces, flatRoofs, pitchMasks,
    fpCoords, fpRings, fpBuildings, fpBounds, fpHeights, fpBases, fpRoofs, fpTrim,
    welds: new Map<number, string>(), weldParts: new Map<number, number>(), walks: new Map<number, Float32Array>() };
}
type BuildingBatch = ReturnType<typeof startBuildings>;

type Point = { x: number; y: number };
export type Candidate = {
  id: string; order: number; height: number; base: number;
  props: Record<string, number | string | boolean>;
  polygon: Point[][]; ring: Point[]; cx: number; cy: number;
  box: [number, number, number, number]; area: number;
};

function containsHeight(outer: Candidate, inner: Candidate) {
  return outer.base <= inner.base + 0.05 && outer.height >= inner.height - 0.05;
}

/** Decode every source feature once. Group equal outlines for comparison
 * while retaining their original order for wall and roof ownership. */
function readBuildingParts(vt: VectorTile, tile: TileId, metresPerPixel: number, stands?: BuildOptions['stands']) {
  const layer = vt.layers.building, shapes = outlinesOf(vt)!, extent = layer.extent;
  let order = 0;
  // Equal outlines have equal boxes, and next to no two houses do: only where a box is met
  // again are the corners written out (`key`) and compared.
  type Footprint = { key?: string; parts: Candidate[] };
  const footprints: Footprint[] = [], byBox = new Map<number, Footprint[]>();
  const ringKey = (outline: Point[]) => [...new Set(outline.map(p => `${p.x},${p.y}`))].sort().join(';');
  const footprintOf = ([ring, ...holes]: Point[][]) => [ringKey(ring), ...holes.map(ringKey).sort()].join('|');
  for (let f = 0; f < layer.length; f++) {
    const from = shapes.polygons[f], to = shapes.polygons[f + 1];
    if (from === to) continue;
    const feature = layer.feature(f);
    const props = feature.properties;
    if (props.hide_3d === true || props.hide_3d === 'true') continue;
    const reported = Number(props.render_height ?? props.height);
    const base0 = Math.max(0, Number(props.render_min_height ?? props.min_height ?? 0) || 0);
    const height0 = partTop(reported, base0);
    for (let p = from; p < to; p++) {
      const id = `${f}:${p - from}`, polygon: Point[][] = [];
      for (let r = shapes.rings[p]; r < shapes.rings[p + 1]; r++) polygon.push(outlinePoints(shapes, r));
      const ring = polygon[0];
      if (ring.length < 3) continue;
      const x0 = shapes.boxes[p * 4], y0 = shapes.boxes[p * 4 + 1], x1 = shapes.boxes[p * 4 + 2], y1 = shapes.boxes[p * 4 + 3];
      let sx = 0, sy = 0;
      for (const p of ring) { sx += p.x; sy += p.y; }
      // a landmark's own model stands here (landmarks/registry): its OSM parts give way
      const span = Math.hypot(x1 - x0, y1 - y0) * metresPerPixel;
      if (clearedByLandmark(...lngLatOf(tile, extent, sx / ring.length, sy / ring.length), span)) continue;
      // a stadium's stands stand here (stadium.ts)
      if (stands?.replace(id, ring.map((p): Pt => [p.x * tileSpan(tile.z) / extent, p.y * tileSpan(tile.z) / extent]))) continue;
      const candidate: Candidate = {
        id, order: order++, props, polygon, height: height0, base: base0,
        ring, cx: sx / ring.length, cy: sy / ring.length,
        box: [x0, y0, x1, y1], area: ringArea(ring),
      };
      const at = ((x0 * 8209 + y0) * 8209 + x1) * 8209 + y1, here = byBox.get(at);
      const key = here && footprintOf(polygon);
      const same = here?.find(other => (other.key ??= footprintOf(other.parts[0].polygon)) === key);
      if (same) { same.parts.push(candidate); continue; }
      const footprint: Footprint = { key, parts: [candidate] };
      footprints.push(footprint);
      if (here) here.push(footprint); else byBox.set(at, [footprint]);
    }
  }
  const candidates: Candidate[] = [];
  for (const { parts } of footprints) {
    const visible: Candidate[] = [];
    for (const part of parts.sort((a, b) => a.base - b.base || b.height - a.height)) {
      if (!visible.some(prior => containsHeight(prior, part))) visible.push(part);
    }
    candidates.push(...visible);
  }
  return candidates;
}

function planBuildingStyles(candidates: Candidate[], vt: VectorTile, batch: BuildingBatch, k: number, courtyard: Set<string>) {
  const { tile, span, corner, options } = batch;
  const extent = vt.layers.building.extent;
  const styleParts = candidates.map((c) => {
    const outer = prepareRing(c.ring, extent);
    const ring = outer.map(([x, y]) => ({ x, y }));
    const edge = primaryTileSeam(ring, extent);
    let x = (c.box[0] + c.box[2]) / 2, y = (c.box[1] + c.box[3]) / 2;
    if (edge.length >= 2) {
      // Unassembled halves have the shared seam, but different centres.
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const p of edge) {
        x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x);
        y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y);
      }
      x = (x0 + x1) / 2;
      y = (y0 + y1) / 2;
    }
    const { id, order, box, height, base, cx, cy, polygon, props } = c;
    let styleKey: string | undefined;
    return { get keyed() { return styleKey !== undefined; }, id, order, box, height, base, cx, cy, polygon, props, outer, ring, area: ringArea(ring), onSeam: edge.length > 0, seam: edge.length > 0,
      east: corner[0] + x * k, north: corner[1] - y * k,
      // All the corners in degrees, sorted, as one long string: of a whole block of houses
      // only one is ever asked for its own (see clusterBuildingStyleKeys).
      get styleKey() {
        return styleKey ??= buildingStyleKey(height, base, ring.map((p) => lngLatOf(tile, extent, p.x, p.y)), edge.map(p => lngLatOf(tile, extent, p.x, p.y)));
      },
      assembly: options.buildingAssemblies?.get(c.id) };
  });
  // Shared walls / overlapping parts only: proximity alone recolours unrelated houses.
  const cluster = (list: typeof styleParts) => clusterBuildingStyleKeys(list,
    { pxToMeters: k * batch.metersScale, proximityM: 0, softQuant: 1, maxHeightDelta: Infinity });
  // The wall's outer ring encloses the whole court. Cluster the houses
  // separately so their windows never inherit the tallest turret's height.
  const styleKeys = cluster(courtyard.size ? styleParts.filter(p => !courtyard.has(p.id)) : styleParts);
  if (courtyard.size) for (const [id,key] of cluster(styleParts.filter(p => courtyard.has(p.id)))) {
    styleKeys.set(id, 'court:' + key);
  }
  for (const part of styleParts) {
    const { assembly } = part;
    if (assembly) {
      const footprint = assembly.outline?.map(([x,y]) => lngLatOf(tile, 4096, x-tile.x*4096, y-tile.y*4096));
      // Use the entire assembled outline on both sides of the tile boundary.
      const outline = assembly.outline ?? assembly.contours.flat();
      if (outline?.length) {
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (const [x, y] of outline) {
          x0 = Math.min(x0, x); x1 = Math.max(x1, x);
          y0 = Math.min(y0, y); y1 = Math.max(y1, y);
        }
        part.east = corner[0] + ((x0 + x1) / 8192 - tile.x) * span;
        part.north = corner[1] - ((y0 + y1) / 8192 - tile.y) * span;
      }
      styleKeys.set(part.id, footprint ? buildingStyleKey(assembly.height, assembly.base, footprint) : assembly.key);
    }
  }
  // A cluster's look is drawn at the part whose own key it goes by. Another part can have that
  // very key only with the same corners and the same height: the rest need not write theirs out.
  const speakers = new Map<string, typeof styleParts[number]>();
  for (const part of styleParts) if (part.keyed) speakers.set(part.styleKey, part);
  const hasKey = (part: typeof styleParts[number], key: string) => {
    const speaker = part.keyed || part.seam ? undefined : speakers.get(key);
    return (!speaker || (Math.round(part.height) === Math.round(speaker.height) && part.box.every((v, i) => Math.abs(v - speaker.box[i]) < 4)))
      && part.styleKey === key;
  };
  // Resolve once per building, after collecting the tallest of its parts.
  // Reuse the tuple for GPU data after sampling at the canonical part.
  const districts = cityDistricts(options.cityCenter);
  const styles = new Map<string, [number, number, number]>();
  const fields = airfieldRings(vt, extent);
  const airport = new Set<string>();
  for (const part of styleParts) {
    const key = styleKeys.get(part.id)!;
    if (fields.length && insideAny(part.cx, part.cy, fields)) airport.add(key);
    const prior = styles.get(key);
    const styleHeight = part.assembly?.height ?? part.height;
    if (!prior) styles.set(key, [part.east, part.north, styleHeight]);
    else {
      if (hasKey(part, key)) { prior[0] = part.east; prior[1] = part.north; }
      prior[2] = Math.max(prior[2], styleHeight);
    }
  }
  for (const [key, style] of styles) {
    const roll = keySeed(`roof:${key}`) / 4294967296;
    if (key.startsWith('court:')) {
      style[0] = 0;
      style[1] = roll + CASTLE_STYLE;
      // Only the facade classifier uses this height. Keep sash windows
      // even in a tall hall. The mesh and collision height stay surveyed.
      style[2] = Math.min(style[2], HIGH_RISE_HEIGHT - 1);
    } else {
      const district = districts(style[0], style[1], style[2], keySeed(key));
      style[0] = airport.has(key) ? 2 : district.style;
      style[1] = airport.has(key) ? roll + AIRPORT_STYLE : roll;
    }
  }
  // Style ties use group order. Emit walls in source order, even when two
  // separated features contributed to the same footprint.
  const parts: typeof styleParts = [];
  for (const part of styleParts) parts[part.order] = part;
  return { parts, styleKeys, styles };
}

function buildingNeighbours(candidates: Candidate[], metresPerPixel: number, courtyard: Set<string>) {
  const crowded = new Set<string>();
  const buried = new Set<string>();
  const cell = 64;
  const grid = new Map<number, Candidate[]>(), none: Candidate[] = [];
  for (const c of candidates) {
    const key = Math.floor(c.cx / cell) * 65536 + Math.floor(c.cy / cell);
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
  const containers = new Set(candidates.filter(c => c.polygon.length === 1 && isConvex(c.ring)));
  const containsFootprint = (a: Candidate, b: Candidate) => {
    if (!containers.has(a) || a.area < b.area || a.box[0] > b.box[0] || a.box[1] > b.box[1]
        || a.box[2] < b.box[2] || a.box[3] < b.box[3]) return false;
    return b.ring.every(point => insideRing(point, a.ring));
  };
  for (const a of candidates) {
    for (let gx = Math.floor(a.box[0] / cell); gx <= Math.floor(a.box[2] / cell); gx++) {
      for (let gy = Math.floor(a.box[1] / cell); gy <= Math.floor(a.box[3] / cell); gy++) {
        for (const b of grid.get(gx * 65536 + gy) ?? none) {
          if (b === a || b.cx < a.box[0] || b.cx > a.box[2] || b.cy < a.box[1] || b.cy > a.box[3]) continue;
          if (!insideRing({ x: b.cx, y: b.cy }, a.ring)) continue;
          // A freestanding house in a mapped open court has room for a
          // roof. A part that straddles the wall still needs a level deck.
          if (a.polygon.length>1 && courtyard.has(b.id)
            && a.polygon.slice(1).some(hole=>b.ring.every(q=>insideRing(q,hole)))) continue;
          crowded.add(a.id);
          crowded.add(b.id);
          const larger = a.area > b.area || a.base < b.base - 0.05 || a.height > b.height + 0.05 || a.id < b.id;
          if (larger && containsHeight(a, b) && containsFootprint(a, b)) buried.add(b.id);
        }
      }
    }
  }

  // A neighbouring block must be deep enough for rooms, span the full
  // elevation and share an edge in reverse. A corner contact is insufficient.
  let boxed: Map<number, Candidate[]> | undefined;
  const backsFacade = (a: Pt, b: Pt, base: number, height: number) => {
    // (the parts by every cell their boxes touch: a tile has thousands, and hundreds of walls ask)
    if (!boxed) {
      boxed = new Map();
      for (const c of candidates) {
        for (let gx = Math.floor(c.box[0] / cell); gx <= Math.floor(c.box[2] / cell); gx++) {
          for (let gy = Math.floor(c.box[1] / cell); gy <= Math.floor(c.box[3] / cell); gy++) {
            const key = gx * 65536 + gy, list = boxed.get(key);
            if (list) list.push(c); else boxed.set(key, [c]);
          }
        }
      }
    }
    for (const c of boxed.get(Math.floor(a[0] / cell) * 65536 + Math.floor(a[1] / cell)) ?? none) {
      const [x0, z0, x1, z1] = c.box;
      if (c.base > base || c.height < height || a[0] < x0 || a[0] > x1 || a[1] < z0 || a[1] > z1
        || c.area * metresPerPixel < 3 * Math.hypot(x1-x0, z1-z0) || buried.has(c.id)) continue;
      for (let i = 0; i < c.ring.length; i++) {
        const p = c.ring[i], q = c.ring[(i+1) % c.ring.length];
        if (p.x === b[0] && p.y === b[1] && q.x === a[0] && q.y === a[1]) return true;
      }
    }
    return false;
  };

  // Thin coping can survive removal of its parent (e.g. where a model
  // replaces the mapped wall). Keep any span with a supporting footprint,
  // including posts under its ends. Only test complete local outlines.
  const unsupportedTrim = (ring: Pt[], base: number) => {
    let a = ring[0], b = a, longest = 0;
    for (let i = 0; i < ring.length; i++) {
      const p = ring[i], q = ring[(i+1) % ring.length];
      const length = Math.hypot(q[0]-p[0], q[1]-p[1]);
      if (length > longest) { longest = length; a = p; b = q; }
    }
    if (longest * metresPerPixel < 6 || Math.abs(signedArea(ring)) * metresPerPixel > 1.8 * longest) return false;
    const pad = 2 / metresPerPixel;
    const x0 = Math.min(a[0], b[0])-pad, x1 = Math.max(a[0], b[0])+pad;
    const z0 = Math.min(a[1], b[1])-pad, z1 = Math.max(a[1], b[1])+pad;
    for (const c of candidates) {
      if (c.base >= base || c.height < base - 0.5 || c.box[0] > x1 || c.box[2] < x0 || c.box[1] > z1 || c.box[3] < z0) continue;
      if (insideAny(a[0], a[1], [[c.ring]])) return false;
      for (let i = 0; i < c.ring.length; i++) {
        const p = c.ring[i], q = c.ring[(i+1) % c.ring.length];
        if (segmentDistance(...a, ...b, p.x, p.y, q.x, q.y) <= pad) return false;
      }
    }
    return true;
  };
  return { crowded, buried, backsFacade, unsupportedTrim };
}

/** Draw the whole structure in the existing building batch. The solid-colour
 * material used for entrance steps keeps its own paint in all city styles. */
function addCivic(site: CivicSite, batch: BuildingBatch) {
  const { span, n, builders, toMerc, terrainAt, options, tile, fpBuildings, fpRings, fpCoords,
    fpBounds, fpHeights, fpBases, fpRoofs, fpTrim, pitchMasks } = batch;
  const { x, z, radius, height, aspect, axis } = site;
  if (clearedByLandmark(...lngLatOf(tile, span, x, z))) return false;
  const reach = radius*toMerc;
  const c = Math.cos(axis), s = Math.sin(axis);
  const world = (u: number,v: number): Pt => [x+c*u*aspect-s*v,z+s*u*aspect+c*v];
  let crest = terrainAt(x,z), front = Math.PI/2, score = -Infinity;
  const samples: Pt[] = [];
  const sides = Math.max(16,Math.ceil(2*Math.PI*radius*aspect));
  for (let i=0; i<sides; i++) {
    const a = i*2*Math.PI/sides, nx = Math.cos(a), nz = Math.sin(a);
    const [u,v] = world(nx*reach,nz*reach);
    crest = Math.max(crest,terrainAt(u,v));
    samples.push([u,v]);
  }
  if (options.laneAt?.(x,z) || options.onElevatedBridge?.(x,z,crest,crest,crest+height)) return false;
  for (let i=0; i<sides; i++) {
    const [u,v] = samples[i], a = i*2*Math.PI/sides;
    if (options.laneAt?.(u,v) || options.onElevatedBridge?.(u,v,crest,crest,crest+height)) return false;
    const grade = terrainAt(u,v);
    const nx = Math.cos(a)/aspect, nz = Math.sin(a), len = Math.hypot(nx,nz);
    const street = options.facesStreet?.(u,v,(c*nx-s*nz)/len,(s*nx+c*nz)/len);
    // Keep the doorway on the upper side of a slope, directly on the grade.
    const rank = grade + (street ? .15 : 0);
    if (rank > score) {
      score = rank;
      front = a;
    }
  }

  const chunk = builders[Math.floor(z/span*n)*n+Math.floor(x/span*n)];
  chunk.grid = [0,STEP_ROWS,31,0,0,0];
  chunk.styleValues = [0,0,height];
  chunk.maxHeight = Math.max(chunk.maxHeight,height);
  chunk.buildings++;
  batch.stats.buildings++;
  civicModel(site,front,(points,normal,rgb) => {
    const start = chunk.count;
    const vertices = points.map(([u,y,v]): Pt3 => {
      const [px,pz] = world(u*toMerc,v*toMerc);
      return [px,y,pz];
    });
    const nx = normal[0]/aspect, ny = normal[1], nz = normal[2];
    const length = Math.hypot(nx,ny,nz);
    chunk.face(vertices,[(c*nx-s*nz)/length,ny/length,(s*nx+c*nz)/length],rgb,0,crest);
    // The foundation follows the ground even on a headland. Keep the rest
    // level, including when relief is turned off or exaggerated.
    for (let i=0; i<vertices.length; i++) {
      const [u,y,v] = vertices[i];
      if (y === -WALL_SKIRT) chunk.ground[start+i] = terrainAt(u,v);
    }
  }, (base,r,eaves,peak,count) => {
    const fp = fpBuildings.length;
    fpBuildings.push(fpRings.length);
    fpRings.push(fpCoords.length/2);
    const size = r*toMerc;
    for (let i=0; i<count; i++) {
      const a = front+(i-.5)*Math.PI*2/count;
      fpCoords.push(...world(Math.cos(a)*size,Math.sin(a)*size));
    }
    const rx = size*Math.hypot(c*aspect,s), rz = size*Math.hypot(s*aspect,c);
    fpBounds.push(x-rx,z-rz,x+rx,z+rz);
    fpBases.push(base);
    fpHeights.push(peak);
    const ridge = size*(aspect-1);
    fpRoofs.push(eaves,peak,x-c*ridge,z-s*ridge,x+c*ridge,z+s*ridge,r,crest);
    fpTrim.push(0,0);
    pitchMasks.push(31);
    chunk.finishPart(fp);
  }, WALL_SKIRT, mask => { chunk.grid[2] = mask; });
  chunk.grid = [0,0,0,0,0,0];
  return true;
}

function planBuildings(vt: VectorTile, batch: BuildingBatch) {
  const { span, toMerc, tile, options, terrainAt, metersScale } = batch;
  const layer = vt.layers.building;
  const extent = layer?.extent ?? vt.layers.poi.extent;
  const k = span / extent; // tile pixels → mercator meters
  // Prefer the same height field the ground mesh uses (carved/flattened); raw DEM
  // sits above plazas and road beds and leaves houses hanging in the air.
  const groundAt = (p: Pt) => terrainAt(p[0] * k, p[1] * k);
  const inset = (options.inset ?? 0) * toMerc / k; // meters → tile pixels
  const metresPerPixel = k * metersScale;
  const { monuments, kiosks, civic, industry, venues, gates } = buildingPoints(vt, extent);
  let candidates = layer ? readBuildingParts(vt, tile, metresPerPixel, options.stands) : [];
  if (civic.length) {
    const sites: CivicSite[] = [];
    const taken = planCivicSites(civic,candidates,extent,k,metersScale,site => {
      if (sites.some(p => Math.hypot(site.x-p.x,site.z-p.z)*metersScale < p.radius+site.radius)) return false;
      if (!addCivic(site,batch)) return false;
      sites.push(site);
      return true;
    });
    if (taken.size) candidates = candidates.filter(part => !taken.has(part.id));
  }
  if (!layer) return;
  const uses = new Map<string, 'works' | 'shaft' | 'tank' | Venue>();
  const courtyard = new Set<string>();
  if (options.detailed) {
    const castles=planCastles(candidates,venues,gates,extent,metresPerPixel,(x,z,h)=>{
      const u=x*k,v=z*k,g=terrainAt(u,v);
      return !!options.laneAt?.(u,v) || !!options.onElevatedBridge?.(u,v,g,g,g+h);
    },monuments);
    candidates=castles.parts;
    for (const id of castles.ids) uses.set(id,'castle');
    const courts: Candidate[]=[];
    const identify = industrialUse(vt, extent, metresPerPixel, industry);
    const publicHints = publicSites(vt,candidates,venues,extent,metresPerPixel);
    candidates = candidates.filter(part => {
      if (uses.has(part.id)) return true;
      const assembly = options.buildingAssemblies?.get(part.id);
      if (assembly && !assembly.outline) return true;
      const whole = assembly?.outline?.map(([x,y]): Pt => [(x/4096-tile.x)*extent,(y/4096-tile.y)*extent]);
      if (!part.base) {
        const [l,t,r,b] = part.box;
        const local = !assembly && l>0 && t>0 && r<extent && b<extent;
        const area = (whole ? Math.abs(signedArea(whole)) : part.area)*metresPerPixel**2;
        if ((local || whole) && area >= 120) {
          const label = assembly ? assembly.venue : venues.length
            ? venueAt(venues.filter(p=>p.x>=l && p.x<=r && p.y>=t && p.y<=b),part.ring.map(p=>[p.x,p.y]))
            : undefined;
          const hint = !assembly ? publicHints.get(part.id) : undefined;
          const venue = venueUse(part.props,label ?? hint,area,part.height);
          if (venue === 'castle') {
            // A lone keep is not a miniature castle. Only use a complete
            // mapped court or a confirmed ring of towers (above).
            if (local && area>=700 && part.polygon.length>1 && part.height<=35
              && part.polygon.slice(1).some(h=>ringArea(h)>=part.area*.08)) {
              uses.set(part.id,venue);
              courts.push(part);
            }
            return true;
          }
          if (venue) {
            uses.set(part.id,venue);
            return true;
          }
        }
      }
      if (assembly?.holes) return true;
      const use = identify(part,whole);
      if (!use) return true;
      if (use !== 'stack') {
        uses.set(part.id, use);
        return true;
      }
      const [l,t,r,b] = part.box, x = (l+r)/2, y = (t+b)/2;
      const shape = profile(part,x,y,false,metresPerPixel);
      return !shape || !addCivic({kind:'stack', x:x*k, z:y*k, ...shape, height:part.height,
        deck:0, deckHeight:0, deckRadius:0},batch);
    });
    for (const court of courts) for (const tower of attachedTowers(court,candidates,metresPerPixel,venues,monuments)) {
      if (uses.has(tower.id) || options.buildingAssemblies?.has(tower.id)) continue;
      tower.props={...tower.props,castleEdge:'tower'};
      uses.set(tower.id,'castle');
    }
    if (courts.length || castles.perimeters.length) {
      const inside = castleGrounds(castles.perimeters, courts);
      // Round halls were fitted first, before their footprints could be
      // mistaken for towers. Keep their original roofs inside the walls.
      if (civic.some(p=>p.kind==='circus')) for (const chunk of batch.builders) {
        let start=0;
        for (let i=0;i<chunk.buildingRuns.length;i+=2) {
          const b=chunk.buildingRuns[i]*4, end=chunk.buildingRuns[i+1], bounds=batch.fpBounds;
          if (inside((bounds[b]+bounds[b+2])/(2*k),(bounds[b+1]+bounds[b+3])/(2*k))) {
            for(let v=start;v<end;v++) chunk.win[4*v+2]=chunk.win[4*v+2]&1 ? 31 : 0;
          }
          start=end;
        }
      }
      for (const part of candidates) {
        const {id, box:[l,t,r,b]} = part;
        if (uses.get(id) === 'castle' || options.buildingAssemblies?.has(id)) continue;
        if (!inside((l+r)/2,(t+b)/2)) continue;
        courtyard.add(id);
        if (!uses.has(id) && innerTower(part,courts,metresPerPixel,venues,monuments)) {
          part.props={...part.props,castleEdge:'inner'};
          uses.set(id,'castle');
        }
      }
    }
  }
  const coversStation = options.stationCovers === undefined ? stationCovers(vt, span, metersScale) : options.stationCovers;
  const isPavilion = options.detailed && plazaPavilions(vt, extent, kiosks);
  const { parts, styleKeys, styles } = planBuildingStyles(candidates, vt, batch, k, courtyard);
  const { buried, crowded, backsFacade, unsupportedTrim } = buildingNeighbours(candidates, metresPerPixel, courtyard);
  // A building on a historic site in a desert is a ruin (Giza's mastabas and temples, untagged in
  // the tiles): bare stone, no windows, roofs or mouldings. Not in the cities' historic sites,
  // where they are whole houses (a kremlin, an old town).
  const sites = historicRings(vt, extent);
  const ruinAt = (x: number, y: number) => sites.length > 0 && insideAny(x, y, sites) && desertness(...lngLatOf(tile, extent, x, y)) >= 0.5;
  // Filtering also removes empty slots left by discarded duplicate volumes.
  return { parts: parts.filter(p => !buried.has(p.id)), k, extent, groundAt, inset, metresPerPixel,
    styleKeys, styles, crowded, backsFacade, unsupportedTrim, ruinAt, monuments, coversStation, isPavilion, uses,
    /** Houses across a tile edge, trimmed once for all their parts. */
    cleared: new Map<BuildingAssembly, BuildingAssembly>(),
    /** What the parts under one style key have in common. */
    looks: new Map<string, { height: number; base: number; seed: number; recipe?: BuildingRecipe }>() };
}
type BuildingPlan = NonNullable<ReturnType<typeof planBuildings>>;

/** A straight piece of a drawn street, with the half width a car needs along it. */
export type Lane = { a: Pt; b: Pt; carriage: number; main?: boolean; passage?: boolean };

/** The part of a ring where n·p >= offset. Null when that leaves separate pieces:
 * joining them would run a wall of no thickness along the street. */
function keepBeyond(ring: Pt[], nx: number, nz: number, offset: number): Pt[] | null {
  const out: Pt[] = [], cuts: { at: number; leaves: boolean }[] = [];
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i], q = ring[(i + 1) % ring.length];
    const u = p[0] * nx + p[1] * nz - offset, v = q[0] * nx + q[1] * nz - offset;
    if (u >= 0) out.push(p);
    if ((u >= 0) === (v >= 0)) continue;
    const f = u / (u - v), x = p[0] + f * (q[0] - p[0]), z = p[1] + f * (q[1] - p[1]);
    if (f > 1e-6 && f < 1 - 1e-6) out.push([x, z]);
    cuts.push({ at: x * nz - z * nx, leaves: u >= 0 });
  }
  if (cuts.length <= 2) return out;
  // Every exit closes along the line to the next entry. Two wings shortened
  // side by side give separate stretches, two halves share the same one.
  const closing = cuts.flatMap((cut, i) => {
    const next = cuts[(i + 1) % cuts.length];
    return cut.leaves ? [[Math.min(cut.at, next.at), Math.max(cut.at, next.at)]] : [];
  }).sort((a, b) => a[0] - b[0]);
  return closing.some((c, i) => i > 0 && c[0] < closing[i - 1][1]) ? null : out;
}

/** An outline and the straight cuts that made it: the part where n·p >= offset stays. */
type Cleared = { ring: Pt[]; cuts: { nx: number; nz: number; offset: number }[] };

/** Clear some pieces of a street with the one straight cut that takes the least of the
 * house: along the street, parallel to one of its own walls, or across a corner. Rounded
 * ends are cleared too. Null when no cut leaves a single outline. */
export function clearLane({ ring, cuts }: Cleared, k: number, ...lanes: Lane[]): Cleared | null {
  let best: Cleared | null = null, most = 0;
  const cut = (x: number, z: number) => {
    const length = Math.hypot(x, z);
    if (length < 1e-9) return;
    const nx = x / length, nz = z / length;
    const reach = Math.max(...lanes.map(({ a, b, carriage }) =>
      Math.max(a[0] * nx + a[1] * nz, b[0] * nx + b[1] * nz) + carriage * 1.01));
    const kept = keepBeyond(ring, nx, nz, reach / k);
    const area = kept && kept.length >= 3 ? Math.abs(signedArea(kept)) : 0;
    // Cuts that leave as much keep their order, so that a rounding error cannot
    // decide between them differently in the next tile.
    if (area > most * (1 + 1e-6)) { best = { ring: kept!, cuts: [...cuts, { nx, nz, offset: reach / k }] }; most = area; }
  };
  for (const { a, b } of lanes) {
    const dx = b[0] - a[0], dz = b[1] - a[1];
    cut(-dz, dx);
    cut(dz, -dx);
  }
  const turn = signedArea(ring) < 0 ? -1 : 1;
  const inward = ring.map((p, i): Pt => {
    const q = ring[(i + 1) % ring.length], length = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
    return [-(q[1] - p[1]) / length * turn, (q[0] - p[0]) / length * turn];
  });
  for (let i = 0; i < inward.length; i++) {
    const n = inward[i], m = inward[(i + 1) % inward.length];
    cut(n[0], n[1]);
    cut(n[0] + m[0], n[1] + m[1]);
  }
  return best;
}

/** A road that really crosses a house is still there this far (m) behind the wall. */
const CAR_REACH = 3;
/** A trimmed house goes when a raised road covers more than this share of it. */
const DECK_SHARE = 0.1;

/** A house gives up at most this share of its plan to a street. One that would lose more
 * stands across the street on the map: trimming cannot explain it. */
const LANE_SHARE = 0.3;

/** Around a bend every piece of the curve can take its own corner. */
const LANE_CUTS = 16;

/** Trim a house back from the streets drawn past it. The outline stays as mapped over a
 * passage, and where a street runs through it instead of brushing a wall. */
export function clearOfLanes(ring: Pt[], k: number, step: number, laneAt: (x: number, z: number) => Lane | undefined): Cleared {
  const area = (trim: Cleared | null) => trim ? Math.abs(signedArea(trim.ring)) : 0;
  /** The street pieces an outline stands in, the deepest first. */
  const standsIn = (outline: Pt[]): Lane[] => {
    let depths: Map<Lane, number> | undefined;
    for (let i = 0; i < outline.length; i++) {
      const p = outline[i], q = outline[(i + 1) % outline.length];
      const count = Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / step));
      for (let j = 0; j < count; j++) {
        const x = (p[0] + (q[0] - p[0]) * j / count) * k, z = (p[1] + (q[1] - p[1]) * j / count) * k;
        const lane = laneAt(x, z);
        if (lane) (depths ??= new Map()).set(lane, Math.max(depths.get(lane) ?? 0, lane.carriage - laneDistance(x, z, lane.a, lane.b)));
      }
    }
    // (nearly every house stands clear)
    if (!depths) return [];
    // To a tenth of a millimetre or so: the outline starts at the same
    // corner in every tile and settles the rest.
    const order = new Map([...depths].map(([lane, depth]) => [lane, Math.round(depth * 1e4)]));
    return [...order].sort((p, q) => q[1] - p[1]).map(([lane]) => lane);
  };
  const meet = (p: Lane, q: Lane) => [p.a, p.b].some(u => [q.a, q.b].some(v => u[0] === v[0] && u[1] === v[1]));
  const whole: Cleared = { ring, cuts: [] };
  const least = area(whole) * (1 - LANE_SHARE);
  let out = whole;
  for (let cuts = 0; cuts < LANE_CUTS; cuts++) {
    const lanes = standsIn(out.ring);
    if (!lanes.length) return out;
    if (lanes.some(lane => lane.passage)) return whole;
    // Pieces of one street count together. A straight one takes a single
    // strip, a bend can leave more of the house with a cut for each piece.
    const street = [lanes[0]];
    for (const known of street) for (const lane of lanes) if (!street.includes(lane) && meet(known, lane)) street.push(lane);
    let next = clearLane(out, k, ...street);
    if (street.length > 1) {
      let bend: Cleared | null = out;
      for (let i = 0; bend && i < LANE_CUTS; i++) {
        const left: Lane | undefined = standsIn(bend.ring).find(lane => street.includes(lane));
        if (!left) break;
        bend = clearLane(bend, k, left);
      }
      // A plainer outline is worth a fiftieth of the house.
      if (area(bend) > area(next) + area(out) / 50) next = bend;
    }
    if (!next || area(next) < least) return whole;
    out = next;
  }
  return whole;
}

/** The streets round a tile are known this share of a tile past its edge. */
const SEAM_REACH = 0.4;

/** Trim a house cut by tile edges as a whole, then every part with the same cuts. Each
 * tile works from the same outline and streets, so the walls still meet at the edge. */
function clearAssembly(assembly: BuildingAssembly, tile: TileId, extent: number, k: number, laneAt: NonNullable<BuildOptions['laneAt']>): BuildingAssembly {
  const { outline, contours, tiles, local } = assembly;
  if (!outline || !tiles || !local || assembly.base || assembly.holes) return assembly;
  // Beyond that one tile would miss a street the other one sees.
  for (const t of tiles) for (const [x, y] of outline) {
    if (Math.abs(x / 4096 - t.x - .5) > .5 + SEAM_REACH || Math.abs(y / 4096 - t.y - .5) > .5 + SEAM_REACH) return assembly;
  }
  // Rows of tiles differ in scale. Take the first one's for the same samples in all.
  const row = tileCorner(tiles[0])[1] - tileSpan(tile.z) / 2;
  const step = 2 / (k * Math.cos(latFromMercator(row) * Math.PI / 180));
  const { cuts } = clearOfLanes(outline.map(([x, y]): Pt => [(x / 4096 - tile.x) * extent, (y / 4096 - tile.y) * extent]), k, step, laneAt);
  if (!cuts.length) return assembly;
  // Cut in the shared grid: points on the tile edge stay exactly on it.
  const trim = (ring: Pt[]) => cuts.reduce<Pt[] | null>((out, { nx, nz, offset }) =>
    out && keepBeyond(out, nx, nz, (offset / extent + nx * tile.x + nz * tile.y) * 4096), ring);
  const parts = new Map<Pt[], Pt[]>();
  for (const ring of contours) {
    const kept = trim(ring);
    if (!kept) return assembly;
    parts.set(ring, kept);
  }
  const whole = trim(outline);
  if (!whole) return assembly;
  return { ...assembly, outline: whole, contours: [...parts.values()].filter(ring => ring.length >= 3),
    local: new Map([...local].map(([id, ring]) => [id, parts.get(ring) ?? ring])) };
}

/** Resolve one volume and its clearance before committing any geometry. */
function planVolume(part: BuildingPlan['parts'][number], plan: BuildingPlan, batch: BuildingBatch) {
  const { tile, options, metersScale, span, terrain, terrainAt, n, builders } = batch;
  const { extent, k, groundAt, metresPerPixel, styleKeys, styles, crowded,
    backsFacade, unsupportedTrim, ruinAt, monuments, coversStation, isPavilion } = plan;
  const { id: buildingId, props, polygon, height: measured } = part;
  let assembly = part.assembly;
  const inTile = (ring: Pt[] | undefined) => ring?.map(([x, y]): Pt => [(x / 4096 - tile.x) * extent, (y / 4096 - tile.y) * extent]);
  const mapped = inTile(assembly?.local?.get(buildingId)) ?? part.outer;
  if (assembly && options.laneAt) {
    let cleared = plan.cleared.get(assembly);
    if (!cleared) plan.cleared.set(assembly, cleared = clearAssembly(assembly, tile, extent, k, options.laneAt));
    assembly = cleared;
  }
  let outer = assembly === part.assembly ? mapped : inTile(assembly!.local!.get(buildingId)) ?? mapped;
  const local = !assembly && !part.onSeam;
  const base = assembly?.base ?? part.base;
  if (!base && local && polygon.length === 1 && options.laneAt) {
    // Work on the source contour before computing the roof, facade grid
    // and collision footprint. Do not shift one half of a welded house.
    outer = clearOfLanes(mapped, k, 2 / metresPerPixel, options.laneAt).ring;
  }
  const trimmed = outer !== mapped;
  if (outer.length < 3) return;
  let ox = 0, oy = 0;
  for (const p of outer) { ox += p[0]; oy += p[1]; }
  const cx = ox / outer.length, cy = oy / outer.length;
  // a landmark's stonework (Fort Wood): bare walls as a ruin's
  const landmarkStone = stoneOfLandmark(...lngLatOf(tile, extent, cx, cy));
  const ruin = landmarkStone !== null || ruinAt(cx, cy);
  const key = styleKeys.get(buildingId)!;
  const style = styles.get(key)!;
  const use = (local || assembly?.outline) && !base && !ruin
    && (!isAirportStyle(style[1]) || plan.uses.get(buildingId)==='terminal')
    ? plan.uses.get(buildingId) : undefined;
  const mine = use === 'shaft' && !crowded.has(buildingId) ? shaftFrame(outer,metresPerPixel,measured) : undefined;
  // The vector source uses five metres for an unknown height. Only infer
  // headroom on a single volume, never through an upper storey.
  const levels=Number(props['building:levels']);
  const extra = measured === 5 && local && !crowded.has(buildingId)
    ? use==='fire' && Number.isInteger(levels) && levels>=2 && levels<=6
      ? 5.5+3*(levels-1)
      : use && isPublicUse(use) ? PUBLIC_HEIGHT[use]
      : use === 'theatre' ? 13 : use === 'museum' || use === 'palace' ? 11 : use === 'mall' || use === 'castle' ? 9 : 0
    : 0;
  const height = mine?.roof ?? assembly?.height ?? (extra || measured);
  const footprint: Pt[] = assembly?.outline?.map(([x,y]) =>
    [(x/4096-tile.x)*extent, (y/4096-tile.y)*extent] as Pt) ?? outer;
  // The entire elevation uses one scale, including a wall crossing
  // from one Mercator row to the next.
  const first = assembly?.outline?.[0] ?? assembly?.contours[0]?.[0];
  const roofScale = first
    ? Math.cos(lngLatOf(tile, 4096, 0, first[1] - tile.y * 4096)[1] * Math.PI / 180) : metersScale;
  const roofMerc = 1 / roofScale;
  // A proven interior cut has no wall or parapet on either side.
  // Keep the old sealing rule only when the outline is incomplete.
  const internalCut = (a: Pt, b: Pt) => {
    if (!assembly?.outline) return false;
    const axis: number = a[0] === b[0] && (a[0] === 0 || a[0] === extent) ? 0
      : a[1] === b[1] && (a[1] === 0 || a[1] === extent) ? 1 : -1;
    if (axis < 0) return false;
    const mid = (a[1-axis] + b[1-axis]) / 2;
    return !footprint.some((p,i) => {
      const q = footprint[(i+1)%footprint.length];
      return p[axis] === a[axis] && q[axis] === a[axis] &&
        (p[1-axis]-mid)*(q[1-axis]-mid) <= 0;
    });
  };
  const rings = [outer, ...polygon.slice(1).map((ring) => prepareRing(ring, extent)).filter((ring) => ring.length >= 3)];
  if (coversStation && local && !base && !ruin && height < 2 * FLOOR && rings.length === 1
    && coversStation(props, outer, k)) return;
  // Decide on the original part, before a skin adds floors, a roof or
  // street-facing doors. Never infer a post from a clipped sliver.
  const solid = solidPart(props, footprint, k * roofScale, height - base,
    !!assembly?.outline || local, rings.length === 1 && !assembly ? monuments : [],
    assembly ? undefined : (a, b) => backsFacade(a, b, base, height));
  if (solid === 'panel' && local && base >= 3 && height - base < 2.2
    && !props['building:part'] && !props.building && unsupportedTrim(outer, base)) return;
  // The parts of one building all draw its look from the same facts: worked out once for all.
  const facts = recipeFacts(key, assembly, style, measured, base);
  let look = plan.looks.get(key);
  if (!look || look.height !== facts.height || look.base !== facts.base) plan.looks.set(key, look = { height: facts.height, base: facts.base, seed: keySeed(key) });
  const { seed } = look;
  const glassIndex = indexFor(GLASS_VARIANTS, seed ^ 0x6d2b79f5);
  const cellIndex = (v: number) => Math.min(n - 1, Math.max(0, Math.floor(v / extent * n)));
  const chunk = builders[cellIndex(cy) * n + cellIndex(cx)];
  chunk.styleValues = style;
  chunk.cx = cx * k;
  chunk.cz = cy * k;
  // Walls follow their own terrain. The roof and collision volume share
  // one reference across all fragments, including below sea level.
  let crest = assembly?.crest ?? outer.reduce((h, p) => Math.max(h, groundAt(p)), -Infinity);
  // A low hall can span an entire ridge with every corner below it.
  // Measure the foundation along its walls before placing the roof,
  // collision volume and openings. Joined parts keep their shared datum.
  if (terrain && local && !solid && !ruin && !base && height < 2 * FLOOR) {
    const cell = span / terrain.grid;
    for (let i = 0; i < outer.length; i++) {
      const a = outer[i], b = outer[(i + 1) % outer.length];
      const { high } = wallGrade(a[0] * k, a[1] * k, b[0] * k, b[1] * k, cell, terrainAt);
      crest = Math.max(crest, high - Math.max(0, height - FLOOR));
    }
  }
  // overpass through this volume → no house (keeps the deck / piers clear)
  let hitsBridge: ((top: number) => boolean) | undefined;
  if (options.onElevatedBridge) {
    let sx = 0, sz = 0;
    for (const p of outer) { sx += p[0] * k; sz += p[1] * k; }
    const samples: Pt[] = [[sx / outer.length, sz / outer.length]];
    // A corner made by trimming lies right beside its street. Only the
    // mapped ones can tell that a bridge was drawn over the house.
    for (const p of outer) if (!trimmed || mapped.some(q => q[0] === p[0] && q[1] === p[1])) samples.push([p[0] * k, p[1] * k]);
    // A dual carriageway can pass either side of a long wall's midpoint.
    // Between the main samples it has to run on into the house as well:
    // the tip of a ramp touching a wall is no reason to lose the building.
    const between: [Pt, Pt][] = [];
    const inward = (signedArea(outer) < 0 ? -1 : 1) * CAR_REACH / metersScale;
    for (let i = 0; i < outer.length; i++) {
      const a = outer[i], b = outer[(i + 1) % outer.length];
      const dx = b[0] - a[0], dz = b[1] - a[1], length = Math.hypot(dx, dz) || 1;
      const half = Math.ceil(length * metresPerPixel / 10);
      for (let j = 1; j < half * 2; j++) {
        const t = j / (half * 2);
        const p: Pt = [(a[0] + dx * t) * k, (a[1] + dz * t) * k];
        if (j === half && !trimmed) samples.push(p);
        else between.push([p, [p[0] - dz / length * inward, p[1] + dx / length * inward]]);
      }
    }
    // The car's lane was cut out of the house, but a raised road is wider than that.
    // Where it was drawn over the mapped house and still covers a good part, the house
    // goes. A ramp along the edge of a large one is no reason to lose it.
    const cutAway: Pt[] = !trimmed ? [] : mapped.flatMap((p, i): Pt[] => {
      const q = mapped[(i + 1) % mapped.length];
      return [[p[0] * k, p[1] * k], [(p[0] + q[0]) / 2 * k, (p[1] + q[1]) / 2 * k]];
    });
    const covered = (deck: (p: Pt) => boolean) => {
      const rings = [[outer.map(([x, y]) => ({ x, y }))]];
      const xs = outer.map(p => p[0]), zs = outer.map(p => p[1]), step = 1.5 / metresPerPixel;
      let all = 0, under = 0;
      for (let x = Math.min(...xs) + step / 2; x < Math.max(...xs); x += step) {
        for (let z = Math.min(...zs) + step / 2; z < Math.max(...zs); z += step) {
          if (!insideAny(x, z, rings)) continue;
          all++;
          if (deck([x * k, z * k])) under++;
        }
      }
      return all ? under / all : 0;
    };
    const foot = crest + base;
    hitsBridge = top => {
      const hit = ([x, z]: Pt) => options.onElevatedBridge!(x, z, crest, foot, crest + top);
      const deck = ([x, z]: Pt) => options.onElevatedBridge!(x, z, crest, foot, crest + top, true);
      return samples.some(hit) || between.some(([wall, inside]) => hit(wall) && hit(inside))
        || (cutAway.some(deck) && covered(deck) > DECK_SHARE);
    };
    const capHeight = height + (options.detailed && !ruin && !solid ? ROOF_LIP : 0);
    if (hitsBridge(capHeight)) return;
  }
  const oldTown = isCastleStyle(style[1]);
  const wallRecipe = options.detailed && !ruin
    ? look.recipe ??= createRecipe(facts, oldTown ? COURT_PLASTER : HOUSE_PALETTE,
      oldTown ? 'european' : 'auto', options.detailed.region)
    : null;
  const recipe = solid && use !== 'tank' && use !== 'castle' ? null : wallRecipe;
  const pavilion = recipe && !oldTown && !base && local && rings.length === 1
    && !isAirportStyle(chunk.styleValues[1]) && isPavilion?.(props, outer, metresPerPixel, height);
  let special: Face['special'];
  if (recipe && !pavilion) {
    if (use === 'tank') special = 'tank';
    else if (use === 'works' || mine) special = 'works';
    else if (use !== 'shaft') special = use;
  }
  return { chunk, height, rings, base, ruin, solid, recipe, footprint, roofScale,
    special, mine: mine && !hitsBridge?.(mine.top) ? mine : undefined,
    pavilion, props, landmarkStone, wallRecipe, seed, assembly, internalCut, crest, buildingId,
    glassIndex, hitsBridge, roofMerc, freeRoof: assembly ? !!assembly.outline : !crowded.has(buildingId) };
}
type Volume = NonNullable<ReturnType<typeof planVolume>>;

/** Keep collision bounds local on a long descent. A run's crest is only a
 * reference for queries. Its two ends meet adjacent runs at terrain height. */
function curtainVolumes(volume: Volume, plan: BuildingPlan): Volume[] {
  const {metresPerPixel:m,groundAt}=plan;
  const closed=volume.rings.length>1;
  const {wall,towers}=closed ? {wall:[],towers:[]} : wallTowers(volume.rings[0],m);
  const runs=closed ? courtRuns(volume.rings,m,groundAt) : curtainRuns(wall,m,groundAt);
  if (!runs) return [volume];
  const props=closed ? {...volume.props,castleEdge:'wall'} : volume.props;
  const parts: Volume[]=runs.map(({ring,crest},i)=>({
    ...volume, props, rings:[ring], footprint:ring, crest, buildingId:volume.buildingId+'/wall/'+i,
  }));
  for (const ring of towers) {
    const height=volume.height+Math.min(7,2+Math.sqrt(Math.abs(signedArea(ring)))*m*.5);
    const crest=Math.max(...ring.map(groundAt));
    const blocked=volume.hitsBridge?.(height+MERLON_HEIGHT);
    parts.push({...volume,rings:[ring],footprint:ring,crest,height:blocked ? volume.height : height,
      props:{...volume.props,castleEdge:blocked ? 'wall' : 'tower'},buildingId:volume.buildingId+'/tower/'+parts.length});
  }
  return parts;
}

/** Write collision outlines in the same order as the walls they support. */
function buildWallRings(volume: Volume, plan: BuildingPlan, batch: BuildingBatch) {
  const { stats, fpBuildings, fpRings, fpCoords, fpBounds, fpHeights, fpBases, options,
    tile, span, faces, toMerc } = batch;
  const { k, inset, extent, groundAt } = plan;
  const { chunk, height, rings, base, ruin, solid, recipe, footprint, roofScale, pavilion, props,
    landmarkStone, wallRecipe, seed, assembly, internalCut, crest, buildingId, glassIndex } = volume;
  let wall = WALLS[indexFor(WALLS.length, seed)];
  let roof = ROOFS[indexFor(ROOFS.length, seed ^ 0x51f0c3)];
  chunk.buildings++;
  stats.buildings++;
  chunk.maxHeight = Math.max(chunk.maxHeight, height);

  if (assembly?.tiles?.some(t => t.x !== tile.x || t.y !== tile.y)) {
    batch.welds.set(fpBuildings.length, base ? assembly.key + '/' + base : assembly.key);
    if (base > 0) batch.weldParts.set(fpBuildings.length,assembly.tiles.length);
  }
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
  let floors = Math.max(1, Math.round(usable / MAP_STOREY));
  while (floors > 1 && usable / floors < 2.2) floors--;
  const hasWindows = !ruin && !solid && clear >= 2.2 && usable > 0.8;
  const points: RoofPoint[] = recipe || hasWindows ? footprint.map(p => ({
    x: (p[0] * k - chunk.cx) * roofScale, z: (p[1] * k - chunk.cz) * roofScale,
  })) : [];
  // Irregular plans use the selected style too. Only skip the short
  // returns which cannot contain a complete bay with corner reveals.
  const irregular = hasWindows && !simpleFootprint(points, rings.length - 1);
  const minRun = irregular ? 3.4 : 1.55;
  // Align the roof equipment with the long axis. On intricate blocks,
  // reserve projecting geometry for principal facades only.
  let longestSq = 0, longX = 1, longZ = 0;
  for (let i = 0; recipe && i < points.length; i++) {
    const p = points[i], q = points[(i + 1) % points.length];
    const dx = q.x - p.x, dz = q.z - p.z, lenSq = dx * dx + dz * dz;
    if (lenSq > longestSq) { longestSq = lenSq; longX = dx; longZ = dz; }
  }
  const body0 = base + plinth;
  const body1 = height - cap;

  const top = height - (options.inset ?? 0);
  if (recipe) {
    wall = rgbBytes(recipe.colors.wall);
    roof = rgbBytes(recipe.colors.roof);
  }
  if (pavilion) {
    const color = String(props.colour ?? props['building:colour'] ?? '');
    wall = /^#[\da-f]{6}$/i.test(color) ? rgbBytes(color) : [102, 122, 128];
    roof = [78, 89, 98];
  }
  // a barely visible per-building shade: the facade shader seeds each building's
  // window rhythm and trim from its wall colour, and 8 palette colours alone would
  // give whole streets the same facade
  if (landmarkStone) { wall = landmarkStone; roof = landmarkStone.map((c) => Math.round(c * 0.88)) as Pt3; }
  else if (ruin) { wall = RUIN_STONE; roof = RUIN_TOP; }
  else if (solid) {
    const color = String(props.colour ?? props['building:colour'] ?? '');
    wall = /^#[\da-f]{6}$/i.test(color) ? rgbBytes(color)
      : solid === 'plinth' ? [163, 155, 146] : solid === 'pier' ? [175, 175, 170]
      : wallRecipe ? rgbBytes(wallRecipe.colors.wall) : wall;
    roof = wall.map(c => Math.round(c * 0.9)) as Pt3;
  }
  if (volume.special === 'works') { wall = hallColour(seed); roof = [134,151,154]; }
  else if (volume.special === 'tank') { wall = [217,217,201]; roof = [173,185,180]; }
  else if (volume.special === 'castle' && props.castleEdge==='inner') { wall=[154,119,99]; roof=[135,122,103]; }
  else if (volume.special) [wall,roof] = venueColours(volume.special,seed);
  wall = jitterRgb(wall, seed);
  const trim: Trim = { mode: 'lip', depth: 0, height: solid || volume.special ? 0 : ROOF_LIP, rgb: roof, top: 0 };
  const shrunk: Pt[][] = [];
  for (let r = 0; r < rings.length; r++) {
    const source = rings[r];
    const sign = (signedArea(source) > 0 ? 1 : -1) * (r === 0 ? 1 : -1);
    const ring = insetRing(source, sign, inset, assembly?.outline ? internalCut : undefined);
    shrunk.push(ring);
    // this ring's walls by edge, linked round the ring once it is done
    const ringFaces: (Face | null)[] = new Array(ring.length).fill(null);
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i];
      const b = ring[(i + 1) % ring.length];
      const next = source[(i + 1) % source.length];
      // If all neighbours were checked and there is no match, this is
      // an actual outside wall, even on the east or south edge.
      if (assembly?.outline ? internalCut(source[i], next)
        : (assembly || !options.buildingAssemblies) && omitBorderWall(source[i], next, extent)) continue;
      const g: [number, number, number, number] = [groundAt(a), groundAt(b), crest, crest];
      const ax = a[0] * k, az = a[1] * k, bx = b[0] * k, bz = b[1] * k;
      const dx = bx - ax;
      const dz = bz - az;
      const lengthMerc = Math.hypot(dx, dz);
      if (lengthMerc < 1e-3) continue;
      const nx = sign * dz / lengthMerc;
      const nz = sign * -dx / lengthMerc;
      const length = lengthMerc * roofScale;
      if (wallRecipe) {
        const frame = assembly ? assembledWall(assembly,
          [tile.x * 4096 + a[0] * 4096 / extent, tile.y * 4096 + a[1] * 4096 / extent],
          [tile.x * 4096 + b[0] * 4096 / extent, tile.y * 4096 + b[1] * 4096 / extent]) : null;
        // A complete wall can be measured once in world coordinates and
        // once in tile units. Only a genuine extension is a tile cut.
        const spanM = frame ? frame.length * span / 4096 * roofScale : length;
        const facadeLength = spanM > length + 1e-5 ? spanM : length;
        const street = r === 0 && !!options.facesStreet?.((ax + bx) / 2, (az + bz) / 2, nx, nz);
        const face: Face = {
          facadeLength,
          facadeOffset: frame && facadeLength !== length ? frame.offset * span / 4096 * roofScale : 0,
          // a wall standing on the ground reaches down to it whatever its crest (neighbours
          // on a slope have different crests): only a raised part (min_height) starts higher
          owner: buildingId, ax, az, bx, bz, y0: base > 0.3 ? crest + base : -1e6,
          y1: (props.castleEdge==='wall' ? (g[0]+g[1])/2 : crest) + top, order: faces.length,
          chunk, cx: chunk.cx, cz: chunk.cz, styleValues: chunk.styleValues, nx, nz, length, ground: [g[0], g[1]],
          crest, base, top, wall, roof, glass: glassIndex, recipe: wallRecipe,
          trim, prev: -1, next: -1, ma: null, mb: null, fp: fpBuildings.length - 1, street,
          pavilion: pavilion ? 'side' : undefined,
          special: volume.special, courtyard:r>0 || props.castleEdge==='wall' || props.castleEdge==='tower',
          fireLevels: volume.special==='fire' ? Number(props['building:levels']) : undefined,
          curtain: volume.special==='castle' && props.castleEdge==='wall',
          windows: false, rounded: false,
          allowRelief: !irregular || facadeLength * facadeLength >= longestSq * .81,
        };
        faces.push(face);
        ringFaces[i] = face;
        continue;
      }
      const textured = hasWindows && length >= minRun;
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
    // A shallow convex turn (up to 60°) continues a frontage. Setbacks
    // and right-angle returns still need their own full corner piers.
    const turnsOut = (p: Face, q: Face) => p.nx * q.nx + p.nz * q.nz >= 0.5
      && sign * (p.nx * q.nz - p.nz * q.nx) > 1e-6;
    let front: Face | null = null;
    for (let i = 0; i < ring.length; i++) {
      const face = ringFaces[i];
      if (!face) continue;
      const before = ringFaces[(i + ring.length - 1) % ring.length];
      const after = ringFaces[(i + 1) % ring.length];
      if (before && before !== face) { face.prev = before.order; face.ma = miter(before, face); }
      if (after && after !== face) { face.next = after.order; face.mb = miter(face, after); }
      face.rounded = r === 0 && !pavilion && !!before && !!after && face.length === face.facadeLength
        && (before.street || face.street || after.street) && turnsOut(before, face) && turnsOut(face, after);
      // Only a freestanding keep or tower has slits. A mapped courtyard
      // and the spans joining towers are solid on both sides.
      face.windows = face.special === 'castle'
        ? rings.length === 1 && props.castleEdge !== 'wall'
        : !face.special && hasWindows && (face.street || face.rounded || face.facadeLength >= minRun);
      // Choose a single public side for the kiosk, preferring the street.
      if (pavilion && face.windows && face.length >= 4.5
        && (!front || (face.street !== front.street ? face.street : face.length > front.length))) front = face;
    }
    if (front) front.pavilion = 'front';
  }
  return { points, top, clear, trim, shrunk, bx0, bz0, bx1, bz1, longZ, longX, longestSq, wall, roof };
}

type BuildingShell = ReturnType<typeof buildWallRings>;

/** Choose a single roof profile for the visible mesh, collision queries and props. */
function planRoof(volume: Volume, shell: BuildingShell, lite = false) {
  const { pavilion, recipe, chunk, freeRoof, hitsBridge } = volume;
  const { points, top, clear, trim, wall, roof } = shell;
  const oldTown = isCastleStyle(chunk.styleValues[1]);
  const roofKind = oldTown ? 'hip' : pavilion ? 'flat' : recipe?.roofKind ?? 'flat';
  const mixed = chunk.styleValues[0];
  const period = oldTown ? 31 : isAirportStyle(chunk.styleValues[1]) ? 0 : 0b01001 | (mixed === 0 || mixed === 3 ? 0b10000 : 0);
  const contemporary = 0b11111 ^ period;
  const canShape = recipe && freeRoof && !volume.special;
  const pitched = canShape && period !== 0 && roofKind !== 'flat' && roofKind !== 'parapet'
    && (roofKind === 'compound' || canPitch(simplifyRing(points)));
  // eaves standing 30–50 cm out past the walls, the gable ends 25 cm
  // Court houses can butt against the towers. End the hip at its own wall.
  const eaves = pitched && !oldTown ? 0.3 + Math.floor(trimRoll(recipe.seed, 0x7a11) * 3) * 0.1 : 0;
  let ridge = pitched ? buildRoof(points, top + ROOF_LIP - 0.04, roofKind as PitchedKind, recipe.seed, { eaves, rake: 0.25, bare: lite }) : null;
  // A low building can fit below a viaduct while its generated ridge
  // pokes through the asphalt. Keep the flat roof and its collider.
  if (ridge && hitsBridge?.(ridge.ridgeY)) ridge = null;
  const parapet = canShape && !ridge && (roofKind === 'parapet' || (clear >= 12 && recipe.seed % 5 < 2))
    ? parapetHeight(recipe.seed) : 0;
  const capY = recipe && !volume.special ? top + ROOF_LIP : top;
  // (without its rim, below, a far deck closes the walls right under the eaves)
  const flatY = ridge ? ridge.eavesY - (lite ? 0.1 : DECK_RECESS) : capY;
  // light stone or stucco for mouldings and the boards under the eaves
  const trimRgb: Pt3 = [0, 1, 2].map((c) => Math.round(wall[c] * 0.45 + [238, 232, 220][c] * 0.55)) as Pt3;
  if (ridge) {
    // the wall goes on up to meet the roof's underside at its line
    Object.assign(trim, { mode: 'eaves', height: ROOF_LIP - 0.04, rgb: wall });
  } else if (parapet) {
    Object.assign(trim, { mode: 'parapet', top: capY + parapet });
  } else if (pavilion) {
    Object.assign(trim, { mode: 'cornice', depth: .24, height: ROOF_LIP + .09, rgb: roof });
  } else if (recipe && !volume.special && clear >= 4 && clear <= 45 && trimRoll(recipe.seed, 0x2c1b) < 0.7) {
    // a cornice on most houses and middle blocks (towers and sheds keep a plain edge):
    // 16–32 cm out, its face down to just past the wall's top
    const depth = [0.16, 0.24, 0.32][Math.floor(trimRoll(recipe.seed, 0x5e3d) * 3)];
    Object.assign(trim, { mode: 'cornice', depth, height: ROOF_LIP + 0.06 + depth * 0.6, rgb: trimRgb });
  }
  const projection = ridge ? eaves + 0.14 : trim.mode === 'cornice' ? trim.depth : 0;
  return { ridge, parapet, capY, flatY, projection, trimRgb, period, contemporary, roofKind };
}
type RoofPlan = ReturnType<typeof planRoof>;

/** Follow the same inset and artificial tile cuts for both kinds of rim. */
function buildRoofRim(volume: Volume, shell: BuildingShell, plan: RoofPlan, k: number) {
  const { ridge, parapet, capY, flatY, contemporary } = plan;
  if ((!ridge || !contemporary) && !parapet) return;
  const { chunk, crest, assembly, rings, internalCut, roofMerc, glassIndex } = volume;
  const { wall, shrunk, trim } = shell;
  const ring = shrunk[0], outline = rings[0], sign = signedArea(outline) > 0 ? 1 : -1;
  const inner = insetRing(ring, sign, (ridge ? 0.31 : 0.26) * roofMerc / k, assembly?.outline ? internalCut : undefined);
  if (ridge) {
    // The wall already reaches the eaves. One bevel per edge closes the
    // inside of that rim on the flat styles (two shared vertices per corner).
    const first = chunk.count;
    chunk.grid = [0, ROOF_ROWS, contemporary, -2, 0, 0];
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], b = inner[i];
      chunk.vertex(a[0] * k, ridge.eavesY, a[1] * k, 0, 1, 0, wall, 0, 1, ROOF_SHADE, crest);
      chunk.vertex(b[0] * k, flatY, b[1] * k, 0, 1, 0, wall, 0, 0, ROOF_SHADE, crest);
    }
    for (let i = 0; i < ring.length; i++) {
      const j = (i + 1) % ring.length;
      if (internalCut(outline[i], outline[j])) continue;
      const a = first + i * 2, b = first + j * 2;
      if (sign > 0) chunk.index.push(a, a + 1, b, b, a + 1, b + 1);
      else chunk.index.push(a, b, a + 1, b, b + 1, a + 1);
    }
    return;
  }
  // The wall supplies the outer face of the parapet.
  const y1 = trim.top;
  const shade: Pt3 = [Math.round(wall[0] * 0.86), Math.round(wall[1] * 0.86), Math.round(wall[2] * 0.86)];
  const g4: [number, number, number, number] = [crest, crest, crest, crest];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    if (internalCut(outline[i], outline[(i+1)%ring.length])) continue;
    const ax = a[0] * k, az = a[1] * k, bx = b[0] * k, bz = b[1] * k;
    const len = Math.hypot(bx - ax, bz - az);
    if (len < 1e-3) continue;
    const nx = sign * (bz - az) / len, nz = sign * -(bx - ax) / len;
    const ia = inner[i], ib = inner[(i + 1) % ring.length];
    const iax = ia[0] * k, iaz = ia[1] * k, ibx = ib[0] * k, ibz = ib[1] * k;
    chunk.quad(iax, iaz, ibx, ibz, capY - 0.02, y1, -nx, -nz, shade, 0, 0, 0, glassIndex, false, g4);
    chunk.slab([[ax, az], [bx, bz], [ibx, ibz], [iax, iaz]], y1, true, wall, glassIndex, crest);
  }
}

function buildRoofSlopes(volume: Volume, shell: BuildingShell, plan: RoofPlan, span: number) {
  const { ridge, period, roofKind, trimRgb } = plan;
  if (!ridge) return;
  const { chunk, assembly, roofMerc, crest } = volume;
  const { wall, roof } = shell;
  const slopeGrid: typeof chunk.grid = [0, ROOF_ROWS, period, 0, 0, roofKind === 'mansard' ? 1 : 0];
  chunk.grid = slopeGrid;
  // triangles of one flat face (a slope's two halves, a board) share their corners
  // (found by its numbers: the corner's place in the roof's own arrays, its face's
  // normal and part; a string key a corner was a fortieth of the whole tile's build)
  const pos = ridge.positions;
  const shared = new Map<number, number[]>();
  for (let i = 0; i < pos.length; i += 9) {
    const nxr = ridge.normals[i], nyr = ridge.normals[i + 1], nzr = ridge.normals[i + 2];
    const x0 = chunk.cx + pos[i] * roofMerc, y0 = pos[i + 1], z0 = chunk.cz + pos[i + 2] * roofMerc;
    const x1 = chunk.cx + pos[i + 3] * roofMerc, y1r = pos[i + 4], z1 = chunk.cz + pos[i + 5] * roofMerc;
    const x2 = chunk.cx + pos[i + 6] * roofMerc, y2 = pos[i + 7], z2 = chunk.cz + pos[i + 8] * roofMerc;
    // keep the side the normal points to as the front face
    const ux = x1 - x0, uy = y1r - y0, uz = z1 - z0;
    const vx = x2 - x0, vy = y2 - y0, vz = z2 - z0;
    const gx = uy * vz - uz * vy, gy = uz * vx - ux * vz, gz = ux * vy - uy * vx;
    const front = gx * nxr + gy * nyr + gz * nzr >= 0;
    // gable ends in the wall's colour, the boards and soffit under the eaves in trim
    const part = ridge.parts[i / 9];
    const dormer = part === ROOF_DORMER;
    const rgb = dormer || part === ROOF_GABLE ? wall : part === ROOF_TRIM ? trimRgb : roof;
    if (assembly || dormer) {
      const corners: Pt3[] = [[x0, y0, z0], [x1, y1r, z1], [x2, y2, z2]];
      const poly = assembly ? clipRoof(corners, span) : corners;
      if (poly.length < 3) continue;
      const start = chunk.count;
      if (dormer) {
        // Both triangles span the full width and height. Project clipped vertices
        // in the original frame too, so a tile boundary cannot restart the picture.
        const along = (x: number, z: number) => (x - x0) * nzr - (z - z0) * nxr;
        const a = along(x1,z1), b = along(x2,z2);
        const left = Math.min(0,a,b), width = Math.max(0,a,b) - left;
        const bottom = Math.min(y0,y1r,y2), h = Math.max(y0,y1r,y2) - bottom;
        if (width < 1e-4 || h < 1e-4) continue;
        chunk.grid = [0, ROOF_ROWS, period, -1, 0, 0];
        for (const [x,y,z] of poly) chunk.vertex(x,y,z,nxr,nyr,nzr,rgb,
          (along(x,z) - left) / width, (y - bottom) / h, ROOF_SHADE, crest);
        chunk.grid = slopeGrid;
      } else {
        for (const [x, y, z] of poly) chunk.vertex(x, y, z, nxr, nyr, nzr, rgb, SOLID_U, SOLID_V, ROOF_SHADE, crest);
      }
      for (let j = 2; j < poly.length; j++)
        chunk.index.push(start, start + (front ? j - 1 : j), start + (front ? j : j - 1));
      continue;
    }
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
        id = chunk.vertex(chunk.cx + px * roofMerc, py, chunk.cz + pz * roofMerc,
          nxr, nyr, nzr, rgb, SOLID_U, SOLID_V, ROOF_SHADE, crest);
        bucket.push(o, i, id);
      }
      if (c === 0) id0 = id; else if (c === 1) id1 = id; else id2 = id;
    }
    if (front) chunk.index.push(id0, id1, id2); else chunk.index.push(id0, id2, id1);
  }
  chunk.grid = [0, 0, 0, 0, 0, 0];
  chunk.maxHeight = Math.max(chunk.maxHeight, ridge.ridgeY + 1);
}

function placeRoofProps(volume: Volume, shell: BuildingShell, plan: RoofPlan, batch: BuildingBatch) {
  const { recipe, pavilion, assembly, chunk, rings, seed, roofMerc, crest } = volume;
  if (!recipe || pavilion || volume.special) return;
  const { span, toMerc, chimneys, vents, antennas, dishes } = batch;
  const { points, longZ, longX, longestSq } = shell;
  const { ridge, period, contemporary, flatY } = plan;
  const at = (p: RoofPoint) => [chunk.cx + p.x * roofMerc, chunk.cz + p.z * roofMerc] as const;
  const owns = (x: number, z: number) => !assembly || (x >= 0 && z >= 0 && x < span && z < span);
  const yaw = Math.atan2(-longZ, longX);
  const spotAt = (t: number, flatSeed: number) => ridge ? {
    x: ridge.ridgeA.x + (ridge.ridgeB.x - ridge.ridgeA.x) * t,
    z: ridge.ridgeA.z + (ridge.ridgeB.z - ridge.ridgeA.z) * t,
  } : decorPoint(points, flatSeed);
  if (period && (recipe.features.chimney || (ridge && unitRand(seed ^ 0x4ab) < .48))) {
    const size = PIECES.chimney;
    const ridgeT = 0.18 + unitRand(recipe.seed ^ 191) * 0.37;
    const spot = spotAt(ridgeT, recipe.seed);
    const scale = ridge ? 1.36 : 1.12;
    const y = (ridge ? ridge.ridgeY : flatY) + size.h * scale * .36;
    const [x, z] = at(spot);
    if (owns(x, z) && (ridge || (rings.length === 1 && fitsCabinet(points, spot, .5)))) chimneys.push(x, y, z, toMerc, crest, linearRgb(recipe.colors.roof), yaw, period, scale, scale);
  }
  if (isCastleStyle(chunk.styleValues[1])) return;
  // A low plant room or HVAC cabinet on the flat deck. Keep the existing
  // instanced vent batch, aligned to the long wall, and away from courtyards.
  if ((recipe.features.vent || unitRand(seed ^ 0x55ab) < .54) && rings.length === 1 && longestSq > 25) {
    const spot = decorPoint(points, recipe.seed ^ 91);
    const [x, z] = at(spot);
    const width = longestSq > 110 ? 3.2 : 1.9;
    const h = width * (unitRand(seed ^ 0x411) < .3 ? 1.5 : .94);
    if (owns(x, z) && fitsCabinet(points, spot, width * .46)) {
      vents.push(x, flatY + PIECES.vent.h * h * .49, z, toMerc, crest, [.64, .69, .74], yaw, contemporary, width, h);
    }
  }
  // a TV mast on one roof in three, a satellite dish on one flat roof in eight
  const roll = (salt: number) => ((recipe.seed ^ salt) * 2654435761 >>> 0) / 4294967296;
  if (roll(0x51ed) < 0.33) {
    const spot = spotAt(0.7, recipe.seed ^ 0x2b7);
    const [x, z] = at(spot);
    if (owns(x, z)) antennas.push(x, ridge ? ridge.ridgeY : flatY, z, toMerc, crest, [0.18, 0.18, 0.2], roll(0x77) * Math.PI, ridge ? period : 31);
  }
  if (!ridge && roll(0xd15) < 0.125) {
    const [x, z] = at(decorPoint(points, recipe.seed ^ 0x4c1));
    if (owns(x, z)) dishes.push(x, flatY, z, toMerc, crest, [0.82, 0.82, 0.8], roll(0x99) * Math.PI * 2);
  }
}

function buildRoofGeometry(volume: Volume, shell: BuildingShell, k: number, batch: BuildingBatch) {
  const { pitchMasks, fpHeights, fpRoofs, fpTrim, flatRoofs, span } = batch;
  const { lite } = batch.options;
  const { chunk, roofMerc, crest } = volume;
  const { trim, shrunk, bx0, bz0, bx1, bz1, roof } = shell;
  const plan = planRoof(volume, shell, lite);
  const { ridge, period, capY, flatY, parapet, projection } = plan;

  // A recessed flat deck also closes the gaps around a simplified pitched outline.
  const flat: number[] = [];
  const holes: number[] = [];
  for (let r = 0; r < shrunk.length; r++) {
    if (r > 0) holes.push(flat.length / 2);
    for (const p of shrunk[r]) flat.push(p[0] * k, p[1] * k);
  }
  const triangles = earcut(flat, holes, 2);
  pitchMasks.push(volume.special === 'castle' || isCastleStyle(chunk.styleValues[1]) ? 31 : ridge ? period : 0);
  // collision roof: pitched falls from the ridge to the eaves; flat is a slab
  const eavesY = ridge ? ridge.eavesY : capY;
  const peakY = ridge ? ridge.ridgeY : capY;
  fpHeights[fpHeights.length - 1] = peakY;
  if (ridge) {
    fpRoofs.push(
      eavesY, peakY,
      chunk.cx + ridge.ridgeA.x * roofMerc, chunk.cz + ridge.ridgeA.z * roofMerc,
      chunk.cx + ridge.ridgeB.x * roofMerc, chunk.cz + ridge.ridgeB.z * roofMerc,
      ridge.halfWidth, crest,
    );
  } else {
    fpRoofs.push(eavesY, peakY, 0, 0, 0, 0, 0, crest);
  }
  fpTrim.push(parapet, projection);
  // A switchable roof can move independently of the neighbour above it.
  // Only permanent flat decks can safely share a surface across all skins.
  if (volume.special==='castle' && volume.props.castleEdge==='wall' && triangles.length) {
    // Both sides of each join sample exactly the same endpoint, including
    // when the terrain is switched off. Keep the deck out of flat roof cuts.
    const start=chunk.count;
    chunk.flatRoof(flat,triangles,flatY,roof,crest,0);
    for(let i=0;i<flat.length;i+=2) chunk.ground[start+i/2]=batch.terrainAt(flat[i],flat[i+1]);
    const walk=new Float32Array(triangles.length*3);
    for(let i=0;i<triangles.length;i++) {
      const v=triangles[i];
      walk[3*i]=flat[2*v]; walk[3*i+1]=flat[2*v+1]; walk[3*i+2]=chunk.ground[start+v];
    }
    batch.walks.set(fpHeights.length-1,walk);
  } else if (ridge) chunk.flatRoof(flat, triangles, flatY, roof, crest);
  else if (triangles.length) {
    const surface = {
      flat, triangles, height: Math.fround(flatY), crest: Math.fround(crest),
      x0: bx0, z0: bz0, x1: bx1, z1: bz1, chunk, rgb: roof, style: chunk.styleValues, fp: fpHeights.length - 1,
      // The palace and the roof of its portico share the metal panel atlas.
      fixedMaterial: volume.special === 'palace' ? PALACE_ROOF_MATERIAL : volume.special ? 0 : undefined,
      // from far off a roof behind its parapet is level with the parapet's top
      raise: lite ? parapet : 0,
    };
    flatRoofs.push(surface);
    if (trim.mode === 'cornice') trim.deck = surface;
  }
  if (lite) chunk.skipped += shrunk[0].length * (parapet ? 4 : ridge && plan.contemporary ? 2 : 0) + (ridge?.left ?? 0);
  else buildRoofRim(volume, shell, plan, k);
  buildRoofSlopes(volume, shell, plan, span);
  if (!lite) placeRoofProps(volume, shell, plan, batch);
}

// An attached landmark replaces its mapped building, so it no longer appears
// in the footprint index. Keep its shared walls for window placement only.
function attachedBuildings({ corner, span, toMerc, terrainAt }: BuildingBatch) {
  const neighbours = [];
  for (const l of LANDMARKS) {
    if (!l.attached) continue;
    const x = mercatorX(l.anchor[0]) - corner[0], z = corner[1] - mercatorY(l.anchor[1]);
    const r = landmarkReach(l) * toMerc;
    if (x < -r || z < -r || x > span + r || z > span + r) continue;
    const ring = l.clear.map(([u, v]) => {
      const [lng, lat] = fromLandmarkFrame(l, u, v);
      return { x: mercatorX(lng) - corner[0], y: corner[1] - mercatorY(lat) };
    });
    const top = terrainAt(x, z) + Math.max(...l.collider.map(s => s.top));
    neighbours.push({ x, z, r, ring, top });
  }
  return neighbours;
}

/** Resolve shared walls, storefronts and roof heights before laying out bays. */
function planFacades(batch: BuildingBatch) {
  const { faces, toMerc, fpBuildings, fpRings, fpCoords, fpBounds, metersScale,
    options, corner, span, fpBases, fpRoofs, fpHeights, fpTrim } = batch;
  const { pieces, reachesTop, corniceTurn } = visibleWalls(faces, toMerc);
  const loading = new Map<number, typeof pieces[number]>();
  const width = (p: typeof pieces[number]) => p.wall.length * (p.t1-p.t0);
  for (const piece of pieces) {
    const { wall } = piece;
    if (!wall.special || wall.special === 'tank' || wall.courtyard || !reachesTop(wall,piece.top)
      || width(piece) < (wall.special === 'castle' ? 5 : wall.special === 'works' ? 6.3 : 9)) continue;
    const other = loading.get(wall.fp);
    if (!other || (wall.street !== other.wall.street ? wall.street : width(piece) > width(other)))
      loading.set(wall.fp,piece);
  }
  const { atPoint, insideFp, standingNear, footprintToSegment } =
    footprintIndex(fpBuildings, fpRings, fpCoords, fpBounds, metersScale);
  const fronts = options.pois?.length && options.facesStreet ? signFronts(options.pois, corner, span,
    (x, z) => atPoint(x, z).filter(b => fpBases[b] <= .3 && insideFp(b, x, z)), pieces, options.facesStreet) : null;
  // Choose the use once per footprint, before planning individual walls.
  // A single-storey branch has one front and matching returns. A tenant
  // on the ground floor of a taller house keeps the upper storeys intact.
  const storefronts = new Map<number, SignKind>();
  if (fronts) for (const [front, kind] of fronts) {
    if (front.top < 2.8 || front.top > 7) continue;
    if (kind === 'fuel' || kind === 'repair' || kind === 'dealer' || facadeRows(front.base, front.top, front.recipe)?.m === 1)
      storefronts.set(front.fp, kind);
  }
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
  return { pieces, reachesTop, fronts, storefronts, standingNear, insideFp, roofOver, footprintToSegment, corniceTurn,
    loading, attached: attachedBuildings(batch) };
}
type FacadePlan = ReturnType<typeof planFacades>;
type WallSpan = FacadePlan['pieces'][number];

function layoutFacade(piece: WallSpan, plan: FacadePlan, batch: BuildingBatch) {
  const { wall: face, t0, t1, top: cap } = piece;
  const { reachesTop, fronts, storefronts, standingNear } = plan;
  const { terrainAt, terrain, span, toMerc, pitchMasks } = batch;
  const ax = face.ax + (face.bx - face.ax) * t0, az = face.az + (face.bz - face.az) * t0;
  const bx = face.ax + (face.bx - face.ax) * t1, bz = face.az + (face.bz - face.az) * t1;
  // a wall on the ground hangs into it (no gap on a slope / DEM mismatch); a raised part
  // starts at its base, else the skirt would cover the wall of the part below and flicker
  const bottom = face.base > 0.3 ? face.base : face.base - WALL_SKIRT;
  // under a raised part the wall stops where that part begins (no roof lip up there)
  const capped = !reachesTop(face, cap);
  const wallTop = capped ? Math.max(bottom + 0.1, cap! - face.crest) : face.top;
  // Keep the entire top row below a projecting cornice, including continuous glazing.
  const ceiling = !capped && face.trim.mode === 'cornice' ? Math.min(wallTop, face.top + ROOF_LIP - face.trim.height) : wallTop;
  const business = fronts?.get(face);
  const seed = (face.recipe.seed ^ Math.round(face.ax * 997) ^ Math.round(face.az * 991)) >>> 0;
  const roll = (salt: number) => (((seed ^ salt) * 2654435761) >>> 0) / 4294967296;
  const storefront = storefronts.get(face.fp);
  const office = storefront === 'bank' || storefront === 'hotel';
  const display: Display | undefined = !storefront ? face.pavilion
    : office ? (business ? 'officeFront' : 'officeSide')
    : !business ? 'side' : business === 'repair' ? 'workshop' : 'front';
  const wantsUnit = !display && !isCastleStyle(face.styleValues[1]) && face.trim.height > 0 && face.length * (t1 - t0) > 5 && ceiling - face.base > 6 && roll(0xac) < .15;
  const near = face.windows || wantsUnit ? standingNear(face) : [];
  // Only a whole facade has local ends. Tile fragments share one unmodified grid.
  const edges = face.facadeLength === face.length ? {
    rounded: face.rounded,
    required: face.street && near.length ? TRIM_REACH + WINDOW_CLEAR : 0,
    preferred: wantsUnit && t0 === 0 && t1 === 1 ? COOLER.returnWidth : 0,
  } : undefined;
  // Use the entire facade's grade even when a tile shows only its
  // downhill end. Both fragments must choose the same floor spacing.
  const sample = edges ? terrainAt : terrain?.across;
  const grounded = face.windows && face.base <= .3 && !capped;
  const cell = span / (terrain?.grid ?? DEM_SIZE);
  let grade;
  if (sample && (display || grounded && (!edges || Math.min(...face.ground) < face.crest - 1
    || Math.max(...face.ground) > face.crest + 1 || face.length * toMerc > cell))) {
    const dx = (face.bx - face.ax) / face.length, dz = (face.bz - face.az) / face.length;
    const x = face.ax - face.facadeOffset * dx, z = face.az - face.facadeOffset * dz;
    const endX = edges ? face.bx : x + face.facadeLength * dx;
    const endZ = edges ? face.bz : z + face.facadeLength * dz;
    const sampled = wallGrade(x, z, endX, endZ, cell, sample);
    if (Number.isFinite(sampled.high)) grade = sampled;
  }
  const streetFloor = grade ? grade.high - face.crest : 0;
  const hillside = grounded && grade && (grade.low < face.crest - 1 || streetFloor > 1) ? grade : null;
  const datum = hillside ? Math.min(Math.max(face.base, face.top - FLOOR), streetFloor) : face.base;
  const full = !face.windows ? null : display ? displayGrid(face.facadeLength, face.top, streetFloor, display)
    : facadeGrid(face.facadeLength, datum, face.top, face.recipe, face.street, edges);
  // Measure the drop across a usable room, not just at the low corner.
  // Narrow sashes need three bays unless paired. When only a plinth
  // fits, the slope already exposes the foundation: start at step height.
  if (hillside && full && !display) {
    const { low, highEnd, crown } = hillside;
    const basement = Math.max(2.8, full.h * 1.65);
    const drop = face.crest + full.v0 - low;
    if (basement < full.rowStep && (full.m === 1 || drop >= basement)) {
      // Share the shorter rise while keeping the main floor centre fixed.
      const reduction = (full.rowStep - basement) / full.m;
      full.v0 += reduction * .5;
      full.rowStep -= reduction;
    }
    const sash = face.styleValues[2] < HIGH_RISE_HEIGHT;
    const roll = (salt: number) => seeded3(face.wall[0] / 255, face.wall[1] / 255, face.wall[2] / 255, salt);
    const stucco = !isCastleStyle(face.styleValues[1]) && roll(31.3) < .3;
    const pair = sash && cityRhythm(stucco, roll(17.9), full.n, full.step) === CITY_RHYTHM.skipThird;
    const bays = basementBays(full.n, full.step, pair);
    const run = Math.min(1, (full.u0 + bays * full.step) / face.facadeLength);
    const sill = sash ? .15 * full.rowStep : 0;
    const uphill = low + (highEnd - low) * run;
    if (face.crest + full.v0 - full.rowStep + sill < uphill) {
      // A hump raises the conservative grade even at the high end.
      const clearance = full.rowStep * (encodeClearance(crown / full.rowStep) / HUMP_STEPS) ** 2;
      full.v0 = Math.min(full.v0, Math.max(datum + STEP_RISE, highEnd - face.crest + clearance));
    }
  }
  const fascia = business && storefront && !office && full ? fasciaCenter(full.v0 + full.rowStep, ceiling) : null;
  const highSign = business && (fascia !== null || (!pitchMasks[face.fp] && roofSign(business, face.top)));
  return { full, ceiling, near, wantsUnit, roll, datum, bottom, cell, wallTop, display, business,
    highSign, fascia, capped, ax, az, bx, bz };
}
type FacadeLayout = ReturnType<typeof layoutFacade>;

// A window is drawn whole or not at all. The wall keeps the building's rhythm (it meets its
// other walls round the corner) but drops each storey and column something would slice:
// the cut under a raised part above, another building standing against it (each column
// looks at what stands outside it), a neighbour's wall taking over at either end. Columns
// keeping the same storeys make one stretch of wall, split between two columns.
function visibleBays({ wall: face, t0, t1 }: WallSpan, { full, ceiling, near }: FacadeLayout,
                     plan: FacadePlan, batch: BuildingBatch) {
  const { insideFp, roofOver } = plan;
  const { toMerc, fpBounds, fpBases } = batch;
  const stretches: { t0: number; t1: number; grid: typeof full; rowSkip: number }[] = [];
  if (!full) stretches.push({ t0, t1, grid: null, rowSkip: 0 });
  else {
    // the largest window any skin draws in a cell: up to 6% over the grid's pane, tall doors
    // reaching 0.32 of a storey over the cell's middle (not in the bottom row), ribbons the
    // cell's whole width
    const up = Math.max(full.h * 0.53, full.m > 1 ? full.rowStep * 0.32 : 0), down = full.h * 0.53;
    const winTop = (k: number) => full.v0 + (k + 0.5) * full.rowStep + up;
    let rowEnd = full.m;
    while (rowEnd > 0 && winTop(rowEnd - 1) > ceiling - WINDOW_CLEAR) rowEnd--;
    // a raised part stands on the roof below it: its own foot is that roof
    const foot = face.base > 0.3 ? face.base + ROOF_LIP : -Infinity;
    const tAt = (u: number) => (full.u0 + u * full.step - face.facadeOffset) / face.length;
    const ua = (face.facadeOffset + face.length * t0 - full.u0) / full.step;
    const ub = (face.facadeOffset + face.length * t1 - full.u0) / full.step;
    const half = 0.42 + 0.02 / full.step, clear = WINDOW_CLEAR / full.step;
    const skip: number[] = [];
    let shared = 0;
    let aboveLowerRoof = false;
    for (let c = 0; c < full.n; c++) {
      const lo = c + 0.5 - half - clear, hi = c + 0.5 + half + clear;
      // Columns beyond a tile cut still belong to this facade. Keeping
      // their slots makes the UV, centre door and curtain pattern continuous.
      // Only a real wall overlap removes a column at a clipped end.
      if ((t0 > 0 && c < ua - 1e-6) || (t1 < 1 && c + 1 > ub + 1e-6)) { skip.push(rowEnd); continue; }
      if (hi <= ua || lo >= ub) { skip.push(0); continue; }
      let floor = foot;
      if (near.length || plan.attached.length) {
        // the column's strip on the wall: a building counts when its volume
        // stands outside the bay, not when it only shares the wall line
        const ta = tAt(lo), tb = tAt(hi), mid = 0.125 * toMerc;
        const px = face.ax + (face.bx - face.ax) * ta, pz = face.az + (face.bz - face.az) * ta;
        const qx = face.ax + (face.bx - face.ax) * tb, qz = face.az + (face.bz - face.az) * tb;
        const mx = (px + qx) / 2, mz = (pz + qz) / 2;
        const ox = face.nx * mid, oz = face.nz * mid;
        const pad = Math.max(PARTY_GAP, TRIM_REACH + 0.1) * toMerc;
        const x0 = Math.min(px, qx, px + ox, qx + ox) - pad, x1 = Math.max(px, qx, px + ox, qx + ox) + pad;
        const z0 = Math.min(pz, qz, pz + oz, qz + oz) - pad, z1 = Math.max(pz, qz, pz + oz, qz + oz) + pad;
        for (const { x, z, r, ring, top } of plan.attached) {
          if (x < x0 - r || x > x1 + r || z < z0 - r || z > z1 + r) continue;
          // Check both jambs and the full span: even a sliver of overlap cuts a shutter.
          if (insideAny(mx, mz, [[ring]]) || ring.some((a, i) => {
            const b = ring[(i + 1) % ring.length];
            return segmentDistance(px, pz, qx, qz, a.x, a.y, b.x, b.y) < WINDOW_CLEAR * toMerc;
          })) floor = Math.max(floor, top - face.crest);
        }
        for (const b of near) {
          // a part standing on this roof or higher (a setback, a tower on a podium) begins
          // above every window here, even where its wall runs on in line with this one
          if (fpBases[b] >= ceiling - WINDOW_CLEAR) continue;
          if (fpBounds[b * 4] > x1 || fpBounds[b * 4 + 2] < x0 || fpBounds[b * 4 + 1] > z1 || fpBounds[b * 4 + 3] < z0) continue;
          // Probe straight out from the bay, so a house touching only the
          // corner of a street front never makes that front a party wall.
          if (face.base <= 0.3 && fpBases[b] <= 0.3
            && insideFp(b, mx + face.nx * PARTY_GAP * toMerc, mz + face.nz * PARTY_GAP * toMerc)
            && !insideFp(b, mx - ox, mz - oz)) {
            const roof = roofOver(b, px, pz, qx, qz) - face.crest;
            if (ceiling - roof < PARTY_WALL_DROP) {
              shared++;
              floor = Infinity;
              break;
            }
            aboveLowerRoof = true;
            floor = Math.max(floor, roof);
            continue;
          }
          // A floor plate or another part of the same block can share this
          // line without standing in front of it. Only a volume outside the
          // wall covers the bays; a mere shared edge does not.
          const outside = insideFp(b, mx + face.nx * PARTY_GAP * toMerc, mz + face.nz * PARTY_GAP * toMerc);
          if (!outside || insideFp(b, mx - ox, mz - oz)) continue;
          floor = Math.max(floor, roofOver(b, px, pz, qx, qz) - face.crest);
        }
      }
      let r = 0;
      // A neighbouring roof has to clear the entire bay, including the
      // lowest rail of a full-height pane. At the building's own base
      // only the sill needs to clear the lip.
      const bottom = floor > foot ? full.v0 : full.v0 + full.rowStep * 0.5 - down;
      while (r < rowEnd && bottom + r * full.rowStep < floor + WINDOW_CLEAR) r++;
      skip.push(r);
    }
    // Keep a mostly shared gable solid right up to the roof. Where the
    // wall opens onto a street, keep every unobstructed bay.
    if (!face.street && !aboveLowerRoof && shared > full.n / 2) skip.fill(rowEnd);
    for (let c = 0; c < full.n;) {
      let e = c + 1;
      while (e < full.n && skip[e] === skip[c]) e++;
      const sa = c === 0 ? t0 : Math.max(t0, Math.min(t1, tAt(c)));
      const sb = e === full.n ? t1 : Math.max(t0, Math.min(t1, tAt(e)));
      const r = skip[c];
      if (sb > sa + 1e-9) {
        stretches.push({
          t0: sa, t1: sb, rowSkip: r,
          // Keep the original ground floor and belt course across every
          // stretch. A neighbouring roof only changes which rows show.
          grid: r < rowEnd ? { ...full, m: rowEnd, n: e - c, u0: full.u0 + c * full.step } : null,
        });
      }
      c = e;
    }
  }
  return stretches;
}

/** The full tile's relief and signs per wall that takes them, on average, in triangles. */
const RELIEF_TRIANGLES = 15;

/** A plate of a public building's facade too thin or too small to be told from a kilometre: a glazing bar, a sill, a sign's stroke. */
const tooFine = (a: number, b: number) => a * b < .6 || Math.min(a, b) < .28 && a * b < 1.2;

function emitSpecialWall(piece: WallSpan, plan: FacadePlan, batch: BuildingBatch) {
  const { wall:face, t0, t1 } = piece;
  const { chunk, crest, nx, nz } = face;
  const { toMerc, terrainAt, span, terrain } = batch;
  const ax = face.ax+t0*(face.bx-face.ax), az = face.az+t0*(face.bz-face.az);
  const bx = face.ax+t1*(face.bx-face.ax), bz = face.az+t1*(face.bz-face.az);
  const width = face.length*(t1-t0), tx = (bx-ax)/width, tz = (bz-az)/width;
  const top = piece.top == null ? face.top : Math.max(-WALL_SKIRT+.1,Math.min(face.top,piece.top-crest));
  const cell = span/(terrain?.grid ?? DEM_SIZE);
  const { high, dip } = wallGrade(ax,az,bx,bz,cell,terrainAt);
  chunk.cx = face.cx;
  chunk.cz = face.cz;
  chunk.styleValues = face.styleValues;
  chunk.firstWindowRow = 0;
  chunk.feet = [0,0,0];
  chunk.grid = [0,STEP_ROWS,31,0,0,0];
  if (face.special==='castle') chunk.grid[3]=isCastleStyle(face.styleValues[1]) ? 3 : 2;
  if (face.curtain) {
    // Height above local ground is also the vertical texture coordinate.
    // Cut pieces interpolate the original edge, matching the deck above.
    const [a,b]=face.ground, ga=a+(b-a)*t0, gb=a+(b-a)*t1;
    chunk.grid[4]=1;
    chunk.quad(ax,az,bx,bz,Math.min(-WALL_SKIRT,-dip-STEP_SINK),top,nx,nz,face.wall,0,0,0,0,false,[ga,gb,gb,ga]);
    chunk.grid[3]=0;
    castleBands(top,0,(lo,hi,depth,colour)=>{
      const x=nx*depth*toMerc, z=nz*depth*toMerc;
      chunk.quad(ax+x,az+z,bx+x,bz+z,lo,hi,nx,nz,colour,0,0,0,0,false,[ga,gb,gb,ga]);
    });
    chunk.grid = [0,0,0,0,0,0];
    return;
  }
  chunk.quad(ax,az,bx,bz,Math.min(-WALL_SKIRT,-dip-STEP_SINK),top,nx,nz,face.wall,0,0,0,0,false,
    [terrainAt(ax,az),terrainAt(bx,bz),crest,crest]);
  chunk.grid[3]=0;
  if (face.special === 'tank') {
    // Narrow rolled-steel seams follow the actual cylinder, including
    // either piece of a tank spanning a tile edge.
    const band = (lo: number,hi: number,rgb: Pt3) => {
      const x = nx*.028*toMerc, z = nz*.028*toMerc;
      chunk.quad(ax+x,az+z,bx+x,bz+z,lo,hi,nx,nz,rgb,0,0,0,0,false,[crest,crest,crest,crest]);
    };
    if (top+crest-high > 1.1) {
      band(top-.24,top,[77,96,98]);
      band(top-.94,top-.46,[181,79,51]);
      for (let y=top-2.6; y>high-crest; y-=3.5) band(y,y+.09,[133,150,149]);
    }
    chunk.grid = [0,0,0,0,0,0];
    return;
  }
  const lite = !!batch.options.lite && face.special !== 'castle';
  const near = plan.standingNear(face).filter(b => batch.fpBases[b]+batch.fpRoofs[b*ROOF_STRIDE+7] < top+crest-.01);
  const front=plan.loading.get(face.fp) === piece;
  const right=tx*nz-tz*nx>0 ? 1 : -1;
  const at=(u:number) => right>0 ? u : width-u;
  const clear=(from:number,to:number,gate:boolean) => {
    const limit = gate ? 1.2 : .17;
    return !near.some(b => plan.footprintToSegment(b,ax+tx*at(from),az+tz*at(from),ax+tx*at(to),az+tz*at(to),limit) <= limit);
  };
  const floorAt=(from:number,to:number) => {
    const grade = wallGrade(ax+tx*at(from),az+tz*at(from),ax+tx*at(to),az+tz*at(to),cell,terrainAt);
    if (grade.high-grade.low+grade.dip > .38 || top+crest-grade.high < 4) return null;
    const garage=face.special==='workshop' || face.special==='fire';
    const mid=at(garage ? to-1.75 : (from+to)/2), x=ax+tx*mid, z=az+tz*mid;
    const axis=at((from+to)/2);
    batch.options.approach?.(ax+tx*axis,az+tz*axis,nx,nz,garage ? to-from : 5,0);
    if (face.special==='fire' && to-from>3.5) {
      const bays=at((from+to-3.5)/2);
      batch.options.forecourt?.(ax+tx*bays,az+tz*bays,nx,nz,to-from-3.5);
    }
    if (face.special!=='works') batch.options.entrance?.(x,z,nx,nz,garage ? 2.2 : Math.min(4,to-from));
    return grade.high-crest;
  };
  if (face.special === 'works') {
    hallPanels(width,top,high-crest,front,(from,to,lo,hi,depth,rgb) => {
      if (lite && tooFine(to-from,hi-lo)) { chunk.skipped += 2; return; }
      const x = ax+nx*depth*toMerc, z = az+nz*depth*toMerc;
      chunk.quad(x+tx*at(from),z+tz*at(from),x+tx*at(to),z+tz*at(to),lo,hi,nx,nz,rgb,0,0,0,0,false,[crest,crest,crest,crest]);
    },clear,floorAt);
  } else if (face.special) {
    const side = (a: Pt3,b: Pt3) => Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2]);
    venueWall(face.special,width,top,high-crest,front,face,(points,[u,y,v],rgb,material=0)=>{
      if (lite && points.length===4 && tooFine(side(points[0],points[1]),side(points[1],points[2]))) { chunk.skipped += 2; return; }
      const vertices=points.map(([s,h,d]):Pt3=>[ax+tx*at(s)+nx*d*toMerc,h,az+tz*at(s)+nz*d*toMerc]);
      chunk.grid[3]=material;
      chunk.face(vertices,[nz*u+nx*v,y,-nx*u+nz*v],rgb,0,crest);
    },clear,floorAt,bits=>{chunk.grid[2]=isCastleStyle(face.styleValues[1]) ? (bits&1 ? 31 : 0) : bits;});
  }
  chunk.grid = [0,0,0,0,0,0];
}

function emitFacade(piece: WallSpan, layout: FacadeLayout, plan: FacadePlan, batch: BuildingBatch) {
  const { wall: face } = piece;
  const { terrainAt, terrain, toMerc, options, coolers } = batch;
  const dem = options.dem ?? null;
  const { footprintToSegment } = plan;
  const { full, ceiling, near, wantsUnit, roll, datum, bottom, cell, wallTop, display, business,
    highSign, fascia, capped } = layout;
  const chunk = face.chunk;
  chunk.cx = face.cx;
  chunk.cz = face.cz;
  chunk.styleValues = face.styleValues;
  const stretches = visibleBays(piece, layout, plan, batch);
  // A gap between sashes in one skin may be a curtain wall in another.
  // Keep the entire casing on masonry and use different storeys for a pair.
  let mount = wantsUnit ? coolerMount(stretches, face.length, face.facadeOffset, roll(0xb0)) : null;
  if (mount !== null) {
    const x = face.ax + (face.bx - face.ax) * mount, z = face.az + (face.bz - face.az) * mount;
    if (near.some(b => footprintToSegment(b, x, z, x, z, .6) <= .6)) mount = null;
    else {
      const floors = Math.max(1, Math.floor((ceiling - face.base - 3.5) / 3.1));
      const start = Math.floor(roll(0xc0) * floors);
      const units = options.lite ? 0 : floors > 1 && roll(0xad) < .4 ? 2 : 1;
      for (let u = 0; u < units; u++) {
        const y = face.base + 3.75 + 3.1 * ((start + u) % floors);
        coolers.push(x + face.nx * COOLER.offset * toMerc, y, z + face.nz * COOLER.offset * toMerc,
          toMerc, face.crest, [.86, .86, .83], Math.atan2(face.nx, face.nz));
      }
    }
  }
  // Seen from far off the band round the roof (emitTrim) is no more than the top of its wall, and one quad draws both.
  const { trim } = face;
  const rim = !options.lite || capped || !trim.height ? wallTop
    : trim.mode === 'parapet' ? trim.top : face.top + (trim.mode === 'cornice' ? ROOF_LIP : trim.height);
  for (const { t0: s0, t1: s1, grid, rowSkip } of stretches) {
    const ax = face.ax + (face.bx - face.ax) * s0, az = face.az + (face.bz - face.az) * s0;
    const bx = face.ax + (face.bx - face.ax) * s1, bz = face.az + (face.bz - face.az) * s1;
    const ga = s0 === 0 ? face.ground[0] : terrainAt(ax, az);
    const gb = s1 === 1 ? face.ground[1] : terrainAt(bx, bz);
    // A narrow return or a blocked bay still belongs to this house. Keep
    // its courses and ground line, with zero columns for the opening pass.
    const rows = grid ?? (face.trim.height ? full ?? facadeRows(datum, face.top, face.recipe) : null);
    chunk.grid = grid ? [grid.n, grid.m, grid.step, grid.rowStep, grid.w, grid.h]
      : rows ? [0, rows.m, 1, rows.rowStep, 0, 0] : [0, 0, 0, 0, 0, 0];
    chunk.firstWindowRow = 0;
    chunk.feet = [0, 0, 0];
    let y0 = bottom;
    if (face.base > 0.3) chunk.firstWindowRow = ROWS_FROM_FOOT;
    else if (!grid && (terrain || dem)) {
      const { high, dip } = wallGrade(ax, az, bx, bz, cell, terrainAt);
      y0 = Math.min(bottom, -dip - STEP_SINK);
      chunk.firstWindowRow = encodeClearance(Math.ceil((high - face.crest) / 3.4 - 1e-4));
    }
    const u0 = grid ? (face.facadeOffset + face.length * s0 - grid.u0) / grid.step : 0;
    const u1 = grid ? (face.facadeOffset + face.length * s1 - grid.u0) / grid.step : face.length * (s1 - s0);
    // the rows count from the drawn height (y over the ground at that corner), so on a
    // slope they stay level: the bottom corners stand on ga and gb, the top on the crest
    const v1 = rows ? (rim - rows.v0) / rows.rowStep : 0;
    // where the ground is in rows (doors stand on it only where it is near the grid's foot)
    if (rows) {
      const fa = (ga - face.crest - rows.v0) / rows.rowStep, fb = (gb - face.crest - rows.v0) / rows.rowStep;
      chunk.feet = [fa, fb, Math.abs(u1 - u0) > 1e-6 ? (fb - fa) / (u1 - u0) : 0];
    }
    // Curtain panels can use the entire cell, beyond the ordinary sash.
    // Reserve the missing fraction at real corners and under the cornice.
    // A tile cut through a continuous facade is not a building corner.
    let glass = face.glass;
    let signed = false;
    let grade = 0, bend = 0;
    let garage = false;
    const stepsFor = (g: NonNullable<typeof grid>, entry: boolean) => doorSteps({
      garage: () => { garage = true; },
      rgb: face.wall, nx: Math.round(face.nx * 127), nz: Math.round(face.nz * 127), style: face.styleValues,
      cols: g.n, colW: g.step, rowStep: g.rowStep, foot0: chunk.feet[0], u0, u1, slope: chunk.feet[2], bend, signed: entry, display,
    });
    let planned: ReturnType<typeof doorSteps> | undefined;
    if (grid) {
      // A single straight grade misses dips and crests between corners.
      // Anchor the door, its step, the sign and the stone base to the
      // same pavement sample. A tile must own the complete doorway.
      const middle = Math.floor(grid.n / 2) + .5;
      const along = grid.u0 + middle * grid.step;
      const t = (along - face.facadeOffset) / face.length;
      const x = face.ax + (face.bx - face.ax) * t, z = face.az + (face.bz - face.az) * t;
      if (grid.n >= 2 && !rowSkip && face.base <= .3 && middle - .5 >= u0 - 1e-6 && middle + .5 <= u1 + 1e-6 && (terrain || dem)) {
        const line = ga + (gb - ga) * (t - s0) / (s1 - s0);
        const tread = STEP_DEPTH * .5 * toMerc;
        grade = gradeOffset(terrainAt(x + face.nx * tread, z + face.nz * tread) - line);
        bend = grade / GRADE_SCALE / grid.rowStep;
        // A level tread may disappear into the uphill pavement even
        // when its centre clears the ground. Use the actual shared width.
        planned = stepsFor(grid, !!business);
        let half = 0;
        for (const step of planned) if (step.col + .5 === middle) half = Math.max(half, step.width / 2);
        if (half) {
          let high = -Infinity;
          for (const side of [-half, half]) for (const depth of [0, STEP_DEPTH]) {
            const px = x + (face.nx * depth - face.nz * side) * toMerc;
            const pz = z + (face.nz * depth + face.nx * side) * toMerc;
            high = Math.max(high, terrainAt(px, pz), options.pavingAt?.(px, pz) ?? -Infinity);
          }
          const row = chunk.feet[0] + (middle - u0) * chunk.feet[2] + bend;
          const approach = terrainAt(x + face.nx * tread * 2, z + face.nz * tread * 2);
          const next = stepGrade(grade, high, line, doorRoom(row, grid.rowStep, false, !!business), approach);
          if (next !== grade) {
            planned = undefined;
            grade = next;
            bend = grade / GRADE_SCALE / grid.rowStep;
          }
        }
      }
      if (face.base <= .3 && (terrain || dem)) {
        const { hump, dip } = humpAlongWall(ax, az, bx, bz, cell, terrainAt, ga, gb, u0, u1, grid.n, grade / GRADE_SCALE);
        // The quad's bottom is a straight line. Keep it below the
        // deepest point even when the middle storey opens downhill.
        y0 = Math.min(bottom, -dip - STEP_SINK);
        chunk.firstWindowRow = encodeClearance(hump / grid.rowStep);
      }
      const left = s0 > 0 ? u0 : -grid.u0 / grid.step;
      const right = s1 < 1 ? grid.n - u1 : grid.n + (grid.u0 - face.facadeLength) / grid.step;
      const head = grid.m - (ceiling - grid.v0) / grid.rowStep;
      glass = glazingLimits(glass, Math.max(left, right), head);
      if (rowSkip) glass -= OPENING_PLAN * rowSkip;
      else if (display) glass += OPENING_PLAN * DISPLAY[display];
      // Choose the entrance first, even for a rooftop sign. A clipped
      // or obstructed ground floor cannot advertise an imaginary lobby.
      if (business && !rowSkip && s0 === 0 && s1 === 1 && chunk.firstWindowRow <= HUMP_STEPS * Math.sqrt(.125)) {
        const [fa, , slope] = chunk.feet;
        signed = entrySignFits(grid.n, grid.step, grid.rowStep, fa - u0 * slope + bend, slope)
          && !!options.facesStreet?.(x, z, face.nx, face.nz, true);
        if (signed) glass += SIGNED_ENTRY;
        // (the boards are drawn with the relief, close by only)
        if (signed && !options.lite) {
          const lobby = grid.n % 2 || isCastleStyle(face.styleValues[1]) ? 0 : 4 | (face.styleValues[0] === 2 ? 16 : 0);
          if (highSign) {
            const rim = face.trim.mode === 'parapet' ? face.trim.top : face.top + ROOF_LIP;
            addSign(chunk, face, business, toMerc, face.length / 2, fascia ?? rim, fascia !== null ? 'fascia' : 'roof', face.length - 1);
          } else {
            // The glass lobby is centred on the run, ordinary doors on the middle bay.
            const level = (col: number) => signBottom(grid.v0, grid.rowStep, fa + (col - u0) * slope + pavementBend(grid.n, col, bend));
            addSign(chunk, face, business, toMerc, along, level(middle), 'entry', grid.step, 31 ^ lobby);
            if (lobby) addSign(chunk, face, business, toMerc, face.length / 2, level(grid.n / 2), 'entry', grid.step, lobby);
          }
          // The fixed pavement spans both entrance axes when the glass lobby is offset.
          const center = lobby ? (along / face.length + .5) * .5 : along / face.length;
          options.entrance?.(ax + (bx - ax) * center, az + (bz - az) * center, face.nx, face.nz,
            Math.min(1.95, grid.step - .2) + (lobby ? grid.step / 2 : 0));
        }
      }
    }
    if (face.allowRelief && grid && grid.m >= 2 && grid.n >= 3 && !rowSkip && !capped && face.base <= 0.3
      && chunk.firstWindowRow <= HUMP_STEPS && u0 <= 0.05 && u1 >= grid.n - 0.05) {
      glass += OPENING_PLAN * addFacadeRelief(chunk, face, grid, toMerc, (x, z, xx, zz, depth) =>
        near.some(b => footprintToSegment(b, x, z, xx, zz, depth) <= depth), mount, terrainAt, options.lite);
      if (options.lite) chunk.skipped += RELIEF_TRIANGLES;
    }
    chunk.firstWindowRow += grade * 256;
    const v0 = rows ? (y0 + ga - face.crest - rows.v0) / rows.rowStep : 0;
    const v0b = rows ? (y0 + gb - face.crest - rows.v0) / rows.rowStep : 0;
    chunk.quad(ax, az, bx, bz, y0, rim, face.nx, face.nz, face.wall, u1, v0, v1, glass, true, [ga, gb, face.crest, face.crest], u0, v0b);
    if (options.lite) {
      if (planned) chunk.skipped += planned.length * 8;
      continue;
    }
    // a step under each front door, sunk into the ground: the terrain cuts it where it rises
    if (grid && !rowSkip && face.base <= 0.3) {
      const [fa, , slope] = chunk.feet;
      const steps = planned && signed === !!business ? planned : stepsFor(grid, signed);
      if (options.approach) {
        const approach = (col: number, width: number, mask: number) => {
          const t = (grid.u0 + (col + .5) * grid.step - face.facadeOffset) / face.length;
          options.approach!(face.ax + (face.bx - face.ax) * t, face.az + (face.bz - face.az) * t,
            face.nx, face.nz, width, mask);
        };
        if (garage) approach(0, Math.max(4, grid.step), 0);
        // Several skins can share a doorway but use different step widths.
        for (let i = 0; i < steps.length;) {
          const { col } = steps[i];
          let width = 0, mask = 0;
          do {
            width = Math.max(width, steps[i].width);
            mask |= steps[i++].mask;
          } while (steps[i]?.col === col);
          approach(col, width, signed || display ? 0 : mask);
        }
      }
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
          const foot = face.crest + grid.v0 + (fa + (col + 0.5 - u0) * slope + pavementBend(grid.n, col + .5, bend)) * grid.rowStep;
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
}

function emitTrim({ wall: face, t0, t1 }: WallSpan, layout: FacadeLayout, { corniceTurn }: FacadePlan, toMerc: number, lite = false) {
  const { chunk, trim } = face;
  const { capped, ax, az, bx, bz } = layout;
  // Structural parts take part in shared-wall clipping, but end at their
  // measured cap. They carry neither equipment nor a decorative cornice.
  if (!trim.height || capped) return;
  if (lite) {
    // the wall itself reaches up to the roof (emitFacade), and a cornice stands out less than a pixel
    chunk.skipped += trim.mode === 'cornice' ? 5 : 2;
    return;
  }
  const g4: [number, number, number, number] = [face.crest, face.crest, face.crest, face.crest];
  if (trim.mode !== 'cornice') {
    // in the wall's own plane, so it meets the next wall's on the corner: the parapet, the
    // wall going on up under the eaves, or a band in roof colour round a flat roof
    const y1 = trim.mode === 'parapet' ? trim.top : face.top + trim.height;
    // The rim keeps the wall seed (also in mixed mode). Its spare grid fields
    // carry the bottom and height so the shader can profile the existing quad.
    chunk.grid = [0, 0, face.top, y1 - face.top, 0, 0];
    chunk.quad(ax, az, bx, bz, face.top, y1, face.nx, face.nz, face.wall, 0, 0, 0, face.glass, false, g4);
    return;
  }
  // Cornice: a cove sloping out of the wall up to a lip under the roof's edge, its top flush
  // with the flat roof. Its edge meets the next wall's on the corner's bisector where that
  // wall has one too; elsewhere it stops square, closed by an end.
  const depth = trim.depth * toMerc;
  const yTop = face.top + ROOF_LIP, yLow = yTop - trim.height;
  const turnA = t0 === 0 ? corniceTurn(face, true) : null;
  const turnB = t1 === 1 ? corniceTurn(face, false) : null;
  let fa: Pt = [ax + (turnA?.[0] ?? face.nx) * depth, az + (turnA?.[1] ?? face.nz) * depth];
  let fb: Pt = [bx + (turnB?.[0] ?? face.nx) * depth, bz + (turnB?.[1] ?? face.nz) * depth];
  // a wall shorter than its two mitres: the front would cross over itself
  if ((fb[0] - fa[0]) * (bx - ax) + (fb[1] - fa[1]) * (bz - az) < 0) {
    const mid: Pt = [(fa[0] + fb[0]) / 2, (fa[1] + fb[1]) / 2];
    fa = mid; fb = mid;
  }
  // the cove's normal, in metres: out along the wall's and down by the slope
  const rise = yTop - yLow, slant = Math.hypot(rise, trim.depth);
  const cove: Pt3 = [face.nx * rise / slant, -trim.depth / slant, face.nz * rise / slant];
  chunk.grid = [0, 0, yLow, rise, 0, 0];
  chunk.face([[ax, yLow, az], [bx, yLow, bz], [fb[0], yTop, fb[1]], [fa[0], yTop, fa[1]]], cove, face.wall, face.glass, face.crest);
  chunk.grid = [0, 0, 0, 0, 0, 0];
  if (trim.deck) {
    // The horizontal cap belongs to the same plane. Clip it with the deck
    // or a thin line of the hidden wing's colour shows through the roof.
    const { flat, triangles } = trim.deck;
    const i = flat.length / 2;
    flat.push(ax, az, bx, bz, fb[0], fb[1], fa[0], fa[1]);
    if (turn(ax, az, bx, bz, fb[0], fb[1]) > 0) triangles.push(i, i + 1, i + 2, i, i + 2, i + 3);
    else triangles.push(i, i + 2, i + 1, i, i + 3, i + 2);
  } else chunk.slab([[ax, az], [bx, bz], fb, fa], yTop, true, face.roof, face.glass, face.crest);
  const len = Math.hypot(bx - ax, bz - az) || 1;
  const ux = (bx - ax) / len, uz = (bz - az) / len;
  if (!turnA) chunk.face([[ax, yLow, az], [ax, yTop, az], [fa[0], yTop, fa[1]]], [-ux, 0, -uz], trim.rgb, face.glass, face.crest);
  if (!turnB) chunk.face([[bx, yLow, bz], [bx, yTop, bz], [fb[0], yTop, fb[1]]], [ux, 0, uz], trim.rgb, face.glass, face.crest);
}

function finishBuildings(batch: BuildingBatch, started: number): TileData {
  const { flatRoofs, span, n, builders, options, stats, fpCoords, fpRings, fpBuildings, fpBounds,
    fpHeights, fpBases, fpRoofs, pitchMasks, chimneys, vents, antennas, dishes, coolers,
    tile, corner, metersScale } = batch;
  cutCoveredRoofs(flatRoofs);
  for (const { chunk, style, flat, triangles, height, rgb, crest, fp, fixedMaterial, raise } of flatRoofs) {
    chunk.styleValues = style;
    chunk.flatRoof(flat, triangles, height + raise, rgb, crest, fixedMaterial);
    chunk.finishPart(fp);
  }

  const chunkSpan = span / n;
  const chunks: ChunkData[] = [];
  const cut = <A extends Float32Array | Int8Array | Uint8Array | Int16Array>(all: A, end: number) =>
    (options.packed ? all.subarray(0, end) : all.slice(0, end)) as A;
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
    const baseIndexCount = b.index.length;
    const Index = b.count <= 65535 ? Uint16Array : Uint32Array;
    const index = new Index(baseIndexCount + b.relief.length);
    const blocks = sortBySquare(b.index, index, b.buildingRuns, fpBounds, b.positions, b.count, x0, z0, x1, z1);
    index.set(b.relief, baseIndexCount);
    const chunk: ChunkData = {
      baseIndexCount,
      bounds: [x0, y0, z0, x1, y1, z1, g0, g1],
      cx: (gx + 0.5) * chunkSpan,
      cz: (gz + 0.5) * chunkSpan,
      radius: chunkSpan / 2,
      maxHeight: b.maxHeight,
      buildings: b.buildings,
      buildingRuns: Uint32Array.from(b.buildingRuns),
      // (a copy cut to size: the buffers go to the main thread as they are)
      positions: cut(b.positions, b.count * 3),
      normals: cut(b.normals, b.count * 3),
      colors: cut(b.colors, b.count * 3),
      facade: cut(b.facade, b.count * 3),
      ground: cut(b.ground, b.count),
      wallQuads: Uint32Array.from(b.wallQuads),
      center: Float32Array.from(b.center),
      style: cut(b.style, b.count * 3),
      win: cut(b.win, b.count * 4),
      winSize: cut(b.winSize, b.count * 4),
      windowStart: cut(b.windowStart, b.count),
      // 65535 is reserved for primitive restart in WebGL2.
      index,
      blocks,
      windows,
    };
    if (options.facadeSkin !== undefined) {
      const active = prepareFacadeIndex(index, chunk.win, baseIndexCount, options.facadeSkin);
      chunk.facadeIndex = active;
      if (active) stats.bytes += active.array.byteLength + active.ranges.byteLength;
    }
    stats.triangles += chunk.index.length / 3 + b.skipped;
    stats.windows += windows.count;
    stats.bytes += chunk.buildingRuns!.byteLength + chunk.positions.byteLength + chunk.normals.byteLength + chunk.colors.byteLength
      + chunk.facade.byteLength + chunk.ground.byteLength + chunk.wallQuads.byteLength + chunk.center.byteLength
      + chunk.style.byteLength + chunk.win.byteLength + chunk.winSize.byteLength
      + chunk.windowStart.byteLength + chunk.index.byteLength + windows.offsets.byteLength + windows.axes.byteLength;
    chunks.push(chunk);
  });
  stats.decodeMs = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - started;
  const footprints: FootprintData = {
    welds: batch.welds.size ? batch.welds : undefined,
    weldParts: batch.weldParts.size ? batch.weldParts : undefined,
    walks: batch.walks.size ? batch.walks : undefined,
    coords: new Float32Array(fpCoords),
    ringStart: new Uint32Array(fpRings),
    buildingStart: new Uint32Array(fpBuildings),
    bounds: new Float32Array(fpBounds),
    heights: new Float32Array(fpHeights),
    bases: new Float32Array(fpBases),
    roofs: new Float32Array(fpRoofs),
    pitchMask: Uint8Array.from(pitchMasks),
  };
  stats.bytes += footprints.coords.byteLength + footprints.ringStart.byteLength + footprints.buildingStart.byteLength
    + footprints.bounds.byteLength + footprints.heights.byteLength + footprints.bases.byteLength + footprints.roofs.byteLength;
  const accents = { chimney: chimneys.done(), vent: vents.done(), antenna: antennas.done(), dish: dishes.done(), ac: coolers.done() };
  stats.bytes += pitchMasks.length;
  for (const walk of batch.walks.values()) stats.bytes+=walk.byteLength;
  for (const set of Object.values(accents)) stats.bytes += set.skinMask?.byteLength ?? 0;
  return { tile, corner, metersScale, chunks, footprints, accents, stats };
}

/** Permanent roof profiles for grandstands and industrial structures. */
function addSolids(sectors: StandFootprint[], { fpBuildings, fpRings, fpCoords, fpBounds, fpHeights, fpBases, fpRoofs, fpTrim, pitchMasks }: BuildingBatch) {
  for (const { ring, eaves, peak, ridge: [a, b], half, base, crest } of sectors) {
    fpBuildings.push(fpRings.length);
    fpRings.push(fpCoords.length / 2);
    const xs = ring.map(p => p[0]), zs = ring.map(p => p[1]);
    for (const [x, z] of ring) fpCoords.push(x, z);
    fpBounds.push(Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs));
    fpHeights.push(peak);
    fpBases.push(base);
    fpRoofs.push(eaves, peak, a[0], a[1], b[0], b[1], half, crest);
    fpTrim.push(0, 0);
    pitchMasks.push(0b11111);
  }
}

function buildSpecialTop(volume: Volume, shell: BuildingShell, k: number, batch: BuildingBatch) {
  const { chunk, roofScale, crest, mine } = volume;
  chunk.grid = [0,STEP_ROWS,31,0,0,0];
  const draw = (points: Pt3[], normal: Pt3, colour: Pt3) => chunk.face(points,normal,colour,0,crest);
  const owner = batch.fpBuildings.length-1;
  const solid = (s: StandFootprint) => {
    addSolids([s],batch);
    chunk.finishPart(batch.fpBuildings.length-1);
    chunk.maxHeight = Math.max(chunk.maxHeight,s.peak);
  };
  if (mine) headframe({...mine,roof:shell.top},k,roofScale,crest,draw,solid);
  else {
    const rings=shell.shrunk.map(r=>r.map(([x,z]): Pt => [x*k,z*k]));
    if (volume.special==='works') shedRoof(rings[0],roofScale,shell.top,crest,shell.wall,volume.hitsBridge,draw,solid);
    else if (volume.special==='castle') {
      const top=shell.top+MERLON_HEIGHT;
      if (volume.props.castleEdge!=='inner' && !volume.hitsBridge?.(top)) {
        const ring=rings[0];
        // A step can start on either short end or on a long side.
        const mid=(a:Pt,b:Pt):Pt=>[(a[0]+b[0])/2,(a[1]+b[1])/2];
        let path=insetRing(ring,Math.sign(signedArea(ring)),.72/roofScale);
        if (volume.props.castleEdge==='wall' && ring.length===4) {
          const span=(i:number)=>Math.hypot(ring[i][0]-ring[1][0],ring[i][1]-ring[1][1]);
          path=span(0)>span(2) ? [mid(ring[0],ring[3]),mid(ring[1],ring[2])]
            : [mid(ring[0],ring[1]),mid(ring[2],ring[3])];
        }
        const walk=batch.walks.get(owner);
        battlements(rings,path,roofScale,shell.top,(points,normal,centre)=>{
          chunk.grid[3]=normal[1]===0 ? 2 : 0;
          const start=chunk.count;
          draw(points,normal,shell.wall);
          if (walk) {
            // Each merlon stays plumb with a level cap. Its foot is cut to
            // the incline of the walk, even with relief toggled off.
            const level=surfaceHeight(walk,...centre);
            for(let i=0;i<points.length;i++) {
              const [x,y,z]=points[i];
              chunk.ground[start+i]=y===shell.top ? surfaceHeight(walk,x,z) : level;
            }
          }
        });
        chunk.maxHeight=Math.max(chunk.maxHeight,top);
        chunk.finishPart(owner);
      }
    }
    else if (volume.special && volume.special!=='tank') {
      const roof = venueRoof(volume.special,rings,roofScale,shell.top,volume.hitsBridge,draw);
      if (roof) {
        // The lantern is the only ridge. At distances beyond its half-span
        // the collision surface returns to the surrounding flat deck.
        const {a,b,peak,half} = roof;
        const i=owner*ROOF_STRIDE;
        batch.fpRoofs.splice(i,ROOF_STRIDE,shell.top,peak,...a,...b,half,crest);
        batch.fpHeights[owner]=peak;
        batch.pitchMasks[owner]=31;
        chunk.maxHeight=Math.max(chunk.maxHeight,peak);
      }
      chunk.finishPart(owner);
    }
  }
  chunk.grid = [0,0,0,0,0,0];
}

export function buildTile(buffer: ArrayBuffer | Uint8Array | VectorTile, tile: TileId, options: BuildOptions): TileData {
  const started = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const batch = startBuildings(tile, options);
  const vt = buffer instanceof VectorTile ? buffer : readVectorTile(buffer);
  if (vt.layers.building || vt.layers.poi) {
    batch.stats.features = vt.layers.building?.length ?? 0;
    const plan = planBuildings(vt, batch);
    if (plan) for (const part of plan.parts) {
      const source = planVolume(part, plan, batch);
      if (!source) continue;
      const curtain = source.special==='castle' && (source.props.castleEdge==='wall' ||
        (!source.props.castleEdge && source.rings.length>1));
      for (const volume of curtain ? curtainVolumes(source,plan) : [source]) {
        const shell = buildWallRings(volume, plan, batch);
        buildRoofGeometry(volume, shell, plan.k, batch);
        volume.chunk.finishPart(batch.fpBuildings.length - 1);
        if (volume.special && volume.special !== 'tank' && (volume.freeRoof || volume.special==='castle') && !volume.assembly)
          buildSpecialTop(volume,shell,plan.k,batch);
      }
    }
  }

  if (options.stands) addSolids(options.stands.footprints, batch);

  // Close the last ring and building before indexing, including empty tiles.
  batch.fpRings.push(batch.fpCoords.length / 2);
  batch.fpBuildings.push(batch.fpRings.length - 1);
  if (batch.faces.length) {
    const plan = planFacades(batch);
    for (const piece of plan.pieces) {
      if (piece.wall.special) emitSpecialWall(piece,plan,batch);
      else {
        const layout = layoutFacade(piece, plan, batch);
        emitFacade(piece, layout, plan, batch);
        emitTrim(piece, layout, plan, batch.toMerc, options.lite);
      }
      piece.wall.chunk.finishPart(piece.wall.fp);
    }
  }
  return finishBuildings(batch, started);
}

/** Typed arrays to hand to postMessage as transferables. */
export function transferables(data: TileData): ArrayBuffer[] {
  const f = data.footprints;
  const out: ArrayBuffer[] = [f.coords.buffer, f.ringStart.buffer, f.buildingStart.buffer, f.bounds.buffer, f.heights.buffer, f.bases.buffer, f.roofs.buffer] as ArrayBuffer[];
  if (f.pitchMask) out.push(f.pitchMask.buffer as ArrayBuffer);
  if (f.walks) for (const walk of f.walks.values()) out.push(walk.buffer as ArrayBuffer);
  for (const set of Object.values(data.accents)) if (set.skinMask) out.push(set.skinMask.buffer as ArrayBuffer);
  for (const set of [data.accents.chimney, data.accents.vent, data.accents.antenna, data.accents.dish, data.accents.ac]) out.push(set.matrices.buffer as ArrayBuffer, set.ground.buffer as ArrayBuffer, set.colors!.buffer as ArrayBuffer);
  for (const c of data.chunks) {
    if (c.buildingRuns) out.push(c.buildingRuns.buffer as ArrayBuffer);
    if (c.facadeIndex) out.push(c.facadeIndex.array.buffer as ArrayBuffer, c.facadeIndex.ranges.buffer as ArrayBuffer);
    out.push(c.positions.buffer as ArrayBuffer, c.normals.buffer as ArrayBuffer, c.colors.buffer as ArrayBuffer,
      c.facade.buffer as ArrayBuffer, c.ground.buffer as ArrayBuffer, c.wallQuads.buffer as ArrayBuffer,
      c.center.buffer as ArrayBuffer, c.index.buffer as ArrayBuffer,
      c.win.buffer as ArrayBuffer, c.winSize.buffer as ArrayBuffer, c.style.buffer as ArrayBuffer, c.windowStart.buffer as ArrayBuffer,
      c.windows.offsets.buffer as ArrayBuffer, c.windows.axes.buffer as ArrayBuffer);
  }
  return out;
}

// Clip the shared roof in 3D so gable ends and fascia retain their height
// even when their plan projection is just a line.
function clipRoof(vertices: Pt3[], span: number) {
  for (const axis of [0,2]) for (const edge of [0,span]) {
    const out: Pt3[] = [];
    for (let i=0; i<vertices.length; i++) {
      const a = vertices[i], b = vertices[(i+1)%vertices.length];
      const inside = edge ? a[axis] <= span : a[axis] >= 0;
      if (inside) out.push(a);
      if (inside === (edge ? b[axis] <= span : b[axis] >= 0)) continue;
      const t = (edge-a[axis])/(b[axis]-a[axis]);
      const p: Pt3 = [a[0]+t*(b[0]-a[0]), a[1]+t*(b[1]-a[1]), a[2]+t*(b[2]-a[2])];
      p[axis] = edge;
      out.push(p);
    }
    vertices = out;
  }
  return vertices;
}
