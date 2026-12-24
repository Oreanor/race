import { isAirportStyle, transferables, type ChunkData, type TileData } from './buildTile.ts';
import { isCastleStyle } from '../buildings/skins.ts';
import { STEP_ROWS } from './doorSteps.ts';
import { prepareFacadeIndex } from './facadeIndices.ts';

// The houses' vertices as they travel to the page and lie on the graphics card.
//
// buildTile writes a vertex as nine arrays of plain numbers, 80 bytes. A dense Manhattan tile has
// half a million of them, and twenty to thirty tiles are loaded at once. Most of those numbers are
// small whole numbers, codes, or sizes in metres, so a vertex fits in 48 bytes: three attributes of
// four 32-bit words. aPlace says where a corner stands and what it belongs to, and is all the sun's
// shadow maps read. aPaint and aGrid are the looks.
//
// Every fraction is a whole number of steps, each step a power of two: the shader's floats and the
// page's doubles unpack it to the very same number, so a shot hits the window that is drawn. Codes,
// counts, colours, normals and the building's roll come back exactly. The rest is off by at most
// half a step: 0.12 mm for a corner's place, a millimetre or two for windows and their ground.
// Packing, unpacking and the shader's half of it (HOUSE_VERTEX) are kept here side by side.

/** The vertices as buildTile writes them. */
export type RawHouses = Pick<ChunkData, 'positions' | 'normals' | 'colors' | 'facade' | 'ground' | 'style' | 'win' | 'winSize' | 'windowStart'>;

export type HouseVertices = {
  /** x, y, z, ground: 24 bits each. In the low bytes: what the vertex is of and its style; rows; columns;
   * the ninth and tenth bits of those and the styles that show it (for a grid, the ends of its pitch) */
  place: Uint32Array;
  /** the building's roll; colour, normal x; glass code, normal z; ground line (or a height), building height */
  paint: Uint32Array;
  /** u, window width; v, window height; column step, clearance and grade (or normal y); storey, ground's rise */
  grid: Uint32Array;
};

export type HouseChunk = Omit<ChunkData, keyof RawHouses> & HouseVertices & {
  /** some of its houses keep a style of their own whatever the city wears (airports, castles) */
  ownStyles: boolean;
};
export type HouseTile = Omit<TileData, 'chunks'> & { chunks: HouseChunk[] };

// What a vertex belongs to, told apart by its window grid (aWin). It decides how the spare bits are used.
const SOLID = 0;
/** a roof's rim: (0, 0, its foot, its height) */
const RIM = 1;
/** a wall with storeys but no windows: (0, rows, 1, storey). Up to here u and v may be long metres. */
const ROWS = 2;
/** a prism or a sign on a wall: (-styles, 0, what it is, its height) */
const RELIEF = 3;
const GRID = 4;
/** the front of a bay window: (-(styles + 32 columns), rows, step, storey) */
const BAY = 5;
/** door steps and custom buildings: (0, STEP_ROWS, styles, finish) */
const FIXED = 6;
/** a roof that some styles have: (0, STEP_ROWS - 1, styles, minus what it is) */
const ROOF = 7;
/** the bit of a burnt house, over two for its own style */
const BURNT = 1 << 6;

// Each value's lowest number and the size of its steps. A tile is 2446 across, and its houses reach a
// little over its edges.
const XZ_LOW = -800, XZ = 2 ** -12;
const Y_LOW = -512, Y = 2 ** -13;
const GROUND_LOW = -512, GROUND = 2 ** -11;
const U_LOW = -32, U = 2 ** -10, U_METRES = 2 ** -8;
const V_LOW = -128, V = 2 ** -11, V_METRES = 2 ** -10;
/** The size of a window (up to 8 m: only a belt round a storey is wider, and nothing asks how long it is),
 * then the pitch of its columns and storeys. A grid's own pitch has a few more bits: a futuristic front
 * counts its panes from it, and one more or less would show. */
const PANE = 2 ** -9, PITCH = 2 ** -12, STEP_END = 2 ** -15, STOREY_END = 2 ** -14;
/** The ground in rows at a vertex, and its rise over all the columns. (Further down than 128 rows, under the
 * raised top of a very tall tower, it reads as 128: nothing up there looks at it.) */
const FOOT_LOW = -128, FOOT = 2 ** -12, RISE_LOW = -32, RISE = 2 ** -10;
/** a rim's foot or a prism's height, and how far a prism stands out (m) */
const METRE = 2 ** -10, DEPTH = 2 ** -12;
const CODE_ZERO = 2 ** 23;
/** A quarter of a metre, rounded down: the thresholds on a building's height are whole metres. */
const TALL = 2 ** -2;

const BITS_24 = 2 ** 24 - 1, BITS_20 = 2 ** 20 - 1, BITS_16 = 2 ** 16 - 1, BITS_12 = 2 ** 12 - 1;
/** the nearest whole number from 0 to `most`, and the one below */
const whole = (v: number, most: number) => v > 0 ? v < most ? v + 0.5 | 0 : most : 0;
const below = (v: number, most: number) => v > 0 ? v < most ? v | 0 : most : 0;
const float = new Float32Array(1), floatBits = new Uint32Array(float.buffer);

/** Pack the first `count` vertices of `from` into `to`, from its vertex `at` on. */
export function packVertices(from: RawHouses, count: number, to: HouseVertices, at = 0) {
  const { positions, normals, colors, facade, ground, style, win, winSize, windowStart } = from, { place, paint, grid } = to;
  const rolls = new Uint32Array(style.buffer, style.byteOffset, style.length);
  for (let i = 0, a = 0, b = 0, o = at * 4; i < count; i++, a += 3, b += 4, o += 4) {
    const x = win[b], y = win[b + 1], z = win[b + 2], w = win[b + 3];
    let kind = SOLID, cols = 0, spare = 0, step = 0, storey = 0;
    let foot = -FOOT_LOW / FOOT, rise = -RISE_LOW / RISE;
    let start = windowStart[i] & 255 | (normals[a + 1] & 255) << 8;
    if (x >= 1) {
      kind = GRID;
      cols = whole(x, 1023);
      const across = whole(z / STEP_END, 2 ** 19 - 1), up = whole(w / STOREY_END, 2 ** 18 - 1);
      step = across >> 3;
      storey = up >> 2;
      spare = across & 7 | (up & 3) << 3;
      // a wall stands upright: its normal's y gives way to the grade under the middle door
      start = windowStart[i] & BITS_16;
    } else if (x < 0) {
      kind = y > 0 ? BAY : RELIEF;
      spare = -x & 31;
      cols = -x >> 5;
      step = whole(z / PITCH, BITS_16);
      if (kind === BAY) storey = whole(w / PITCH, BITS_16);
      else foot = whole(w / METRE, BITS_20);
    } else if (y < 0) {
      kind = y > STEP_ROWS - 0.5 ? FIXED : ROOF;
      spare = z & 31;
      storey = whole((kind === ROOF ? -w : w) / PITCH, BITS_16);
    } else if (y > 0) {
      kind = ROWS;
      step = whole(z / PITCH, BITS_16);
      storey = whole(w / PITCH, BITS_16);
    } else if (w > 0) {
      kind = RIM;
      foot = whole(z / METRE, BITS_20);
      storey = whole(w / PITCH, BITS_16);
    }
    if (kind === GRID || kind === ROWS) {
      foot = whole((winSize[b + 2] - FOOT_LOW) / FOOT, BITS_20);
      rise = whole((winSize[b + 3] * (cols || 1) - RISE_LOW) / RISE, BITS_16);
    }
    const rows = whole(y, 511), own = style[a];
    const worn = own < 0 ? (-1 - own & 3) << 4 | BURNT : (own & 3) << 4;
    place[o] = whole((positions[a] - XZ_LOW) / XZ, BITS_24) << 8 | worn | kind;
    place[o + 1] = whole((positions[a + 1] - Y_LOW) / Y, BITS_24) << 8 | rows & 255;
    place[o + 2] = whole((positions[a + 2] - XZ_LOW) / XZ, BITS_24) << 8 | cols & 255;
    place[o + 3] = whole((ground[i] - GROUND_LOW) / GROUND, BITS_24) << 8 | spare << 3 | rows >> 8 << 2 | cols >> 8;
    paint[o] = rolls[a + 1];
    paint[o + 1] = colors[a + 2] << 24 | colors[a + 1] << 16 | colors[a] << 8 | normals[a] & 255;
    paint[o + 2] = whole((kind === RELIEF ? facade[a + 2] / DEPTH : facade[a + 2]) + CODE_ZERO, BITS_24) << 8 | normals[a + 2] & 255;
    paint[o + 3] = foot << 12 | below(style[a + 2] / TALL, BITS_12);
    const metres = kind <= ROWS;
    grid[o] = whole((facade[a] - U_LOW) / (metres ? U_METRES : U), BITS_20) << 12 | whole(winSize[b] / PANE, BITS_12);
    grid[o + 1] = whole((facade[a + 1] - V_LOW) / (metres ? V_METRES : V), BITS_20) << 12 | whole(winSize[b + 1] / PANE, BITS_12);
    grid[o + 2] = step << 16 | start;
    grid[o + 3] = storey << 16 | rise;
  }
}

/** Vertex `i` of `from` as the shader unpacks it, as vertex `j` of `to`. */
export function readVertex(from: HouseVertices, i: number, to: RawHouses, j: number) {
  const { place, paint, grid } = from, o = i * 4, a = j * 3, b = j * 4;
  const { positions, normals, colors, facade, style, win, winSize } = to;
  const first = place[o], last = place[o + 3], kind = first & 15, spare = last >>> 3 & 31;
  const cols = place[o + 2] & 255 | (last & 3) << 8, rows = place[o + 1] & 255 | (last & 4) << 6;
  const step = (grid[o + 2] >>> 16) * PITCH, storey = (grid[o + 3] >>> 16) * PITCH, foot = paint[o + 3] >>> 12;
  positions[a] = (first >>> 8) * XZ + XZ_LOW;
  positions[a + 1] = (place[o + 1] >>> 8) * Y + Y_LOW;
  positions[a + 2] = (place[o + 2] >>> 8) * XZ + XZ_LOW;
  to.ground[j] = (last >>> 8) * GROUND + GROUND_LOW;
  win[b] = kind === RELIEF || kind === BAY ? -spare - 32 * cols : cols;
  win[b + 1] = kind >= FIXED ? STEP_ROWS + FIXED - kind : rows;
  win[b + 2] = kind >= FIXED ? spare : kind === RIM ? foot * METRE : kind === GRID ? step + (spare & 7) * STEP_END : step;
  win[b + 3] = kind === ROOF ? -storey : kind === RELIEF ? foot * METRE : kind === GRID ? storey + (spare >> 3) * STOREY_END : storey;
  winSize[b] = (grid[o] & BITS_12) * PANE;
  winSize[b + 1] = (grid[o + 1] & BITS_12) * PANE;
  winSize[b + 2] = kind === GRID || kind === ROWS ? foot * FOOT + FOOT_LOW : 0;
  winSize[b + 3] = ((grid[o + 3] & BITS_16) * RISE + RISE_LOW) / Math.max(cols, 1);
  // (the low bits are taken as signed by the arrays they go to)
  to.windowStart[j] = kind === GRID ? grid[o + 2] : grid[o + 2] & 255;
  normals[a] = paint[o + 1];
  normals[a + 1] = kind === GRID ? 0 : grid[o + 2] >>> 8;
  normals[a + 2] = paint[o + 2];
  colors[a] = paint[o + 1] >>> 8;
  colors[a + 1] = paint[o + 1] >>> 16;
  colors[a + 2] = paint[o + 1] >>> 24;
  facade[a] = (grid[o] >>> 12) * (kind <= ROWS ? U_METRES : U) + U_LOW;
  facade[a + 1] = (grid[o + 1] >>> 12) * (kind <= ROWS ? V_METRES : V) + V_LOW;
  facade[a + 2] = ((paint[o + 2] >>> 8) - CODE_ZERO) * (kind === RELIEF ? DEPTH : 1);
  const worn = first >>> 4 & 3;
  style[a] = first & BURNT ? -1 - worn : worn;
  floatBits[0] = paint[o];
  style[a + 1] = float[0];
  style[a + 2] = (paint[o + 3] & BITS_12) * TALL;
}

const glsl = (v: number) => Number.isInteger(v) ? v.toFixed(1) : String(v);
/**
 * The vertex shader's half: unpackHouse() fills in the values the facade works with, under the names
 * of the attributes they once were (all but the corner and its normal: three declares those itself).
 */
export const HOUSE_VERTEX = /* glsl */ `
      attribute uvec4 aPlace;
      vec3 corner;
      float aGround;
      vec4 aWin;
      #ifndef SHADOW_PASS
      attribute uvec4 aPaint;
      attribute uvec4 aGrid;
      vec3 facing, aColor, aFacade, aStyle;
      vec4 aWinSize;
      float aWindowStart;
      #endif
      void unpackHouse() {
        uint kind = aPlace.x & 15u, spare = (aPlace.w >> 3u) & 31u;
        corner = vec3(aPlace.xyz >> 8u) * vec3(${glsl(XZ)}, ${glsl(Y)}, ${glsl(XZ)}) + vec3(${glsl(XZ_LOW)}, ${glsl(Y_LOW)}, ${glsl(XZ_LOW)});
        aGround = float(aPlace.w >> 8u) * ${glsl(GROUND)} + ${glsl(GROUND_LOW)};
        float cols = float((aPlace.z & 255u) | ((aPlace.w & 3u) << 8u));
        aWin = vec4(cols, float((aPlace.y & 255u) | ((aPlace.w & 4u) << 6u)), 0.0, 0.0);
        if (kind == ${RELIEF}u || kind == ${BAY}u) aWin.x = -float(spare) - 32.0 * cols;
        if (kind >= ${FIXED}u) aWin.yz = vec2(${glsl(STEP_ROWS + FIXED)} - float(kind), float(spare));
        #ifndef SHADOW_PASS
        bool grid = kind == ${GRID}u, metres = kind <= ${ROWS}u;
        vec2 pitch = vec2(aGrid.zw >> 16u) * ${glsl(PITCH)};
        if (grid) pitch += vec2(float(spare & 7u), float(spare >> 3u)) * vec2(${glsl(STEP_END)}, ${glsl(STOREY_END)});
        float foot = float(aPaint.w >> 12u);
        if (kind < ${FIXED}u) aWin.z = kind == ${RIM}u ? foot * ${glsl(METRE)} : pitch.x;
        aWin.w = kind == ${ROOF}u ? -pitch.y : kind == ${RELIEF}u ? foot * ${glsl(METRE)} : pitch.y;
        aWinSize = vec4(vec2(aGrid.xy & ${BITS_12}u) * ${glsl(PANE)},
          grid || kind == ${ROWS}u ? foot * ${glsl(FOOT)} + ${glsl(FOOT_LOW)} : 0.0,
          (float(aGrid.w & ${BITS_16}u) * ${glsl(RISE)} + ${glsl(RISE_LOW)}) / max(cols, 1.0));
        aWindowStart = grid ? float(int(aGrid.z << 16u) >> 16) : float(aGrid.z & 255u);
        facing = vec3(ivec3(aPaint.y << 24u, grid ? 0u : aGrid.z << 16u, aPaint.z << 24u) >> 24) / 127.0;
        aColor = vec3((aPaint.yyy >> uvec3(8u, 16u, 24u)) & 255u) / 255.0;
        aFacade = vec3(vec2(aGrid.xy >> 12u) * (metres ? vec2(${glsl(U_METRES)}, ${glsl(V_METRES)}) : vec2(${glsl(U)}, ${glsl(V)})) + vec2(${glsl(U_LOW)}, ${glsl(V_LOW)}),
          (float(aPaint.z >> 8u) - ${glsl(CODE_ZERO)}) * (kind == ${RELIEF}u ? ${glsl(DEPTH)} : 1.0));
        float worn = float((aPlace.x >> 4u) & 3u);
        aStyle = vec3((aPlace.x & ${BURNT}u) == 0u ? worn : -1.0 - worn, uintBitsToFloat(aPaint.x), float(aPaint.w & ${BITS_12}u) * ${glsl(TALL)});
        #endif
      }`;

// The page reads single vertices (shots, windows, trim) and changes them (houses that burn and fall).

export const houseX = (place: Uint32Array, i: number) => (place[i * 4] >>> 8) * XZ + XZ_LOW;
export const houseY = (place: Uint32Array, i: number) => (place[i * 4 + 1] >>> 8) * Y + Y_LOW;
export const houseZ = (place: Uint32Array, i: number) => (place[i * 4 + 2] >>> 8) * XZ + XZ_LOW;
export const houseGround = (place: Uint32Array, i: number) => (place[i * 4 + 3] >>> 8) * GROUND + GROUND_LOW;

const setHigh = (words: Uint32Array, at: number, value: number, low: number) => { words[at] = value << low | words[at] & (1 << low) - 1; };
export function setHouseY(place: Uint32Array, i: number, y: number) {
  setHigh(place, i * 4 + 1, whole((y - Y_LOW) / Y, BITS_24), 8);
}
export function setHousePoint(place: Uint32Array, i: number, x: number, y: number, z: number) {
  setHigh(place, i * 4, whole((x - XZ_LOW) / XZ, BITS_24), 8);
  setHouseY(place, i, y);
  setHigh(place, i * 4 + 2, whole((z - XZ_LOW) / XZ, BITS_24), 8);
}
export function setHouseGround(place: Uint32Array, i: number, ground: number) {
  setHigh(place, i * 4 + 3, whole((ground - GROUND_LOW) / GROUND, BITS_24), 8);
}

/** Mark a vertex's house as burnt, keeping its own style and windows. */
export function charVertex(place: Uint32Array, i: number) { place[i * 4] |= BURNT; }

/** How high a storey is on a vertex's wall (m), 0 where there are none. */
export function houseStorey({ place, grid }: HouseVertices, i: number) {
  const kind = place[i * 4] & 15;
  if (kind !== GRID && kind !== ROWS) return 0;
  return (grid[i * 4 + 3] >>> 16) * PITCH + (kind === GRID ? (place[i * 4 + 3] >>> 6 & 3) * STOREY_END : 0);
}
/** The row of the window grid a vertex is at. */
export function houseRow({ place, grid }: HouseVertices, i: number) {
  return (grid[i * 4 + 1] >>> 12) * ((place[i * 4] & 15) <= ROWS ? V_METRES : V) + V_LOW;
}
export function setHouseRow({ place, grid }: HouseVertices, i: number, row: number) {
  setHigh(grid, i * 4 + 1, whole((row - V_LOW) / ((place[i * 4] & 15) <= ROWS ? V_METRES : V), BITS_20), 12);
}
/** A wall's rows of windows, 0 where it has none. */
export const houseRows = (place: Uint32Array, i: number) => (place[i * 4] & 15) === GRID ? place[i * 4 + 1] & 255 | (place[i * 4 + 3] & 4) << 6 : 0;

/** Room for so many vertices in plain numbers. */
export const plainVertices = (count: number): RawHouses => ({
  positions: new Float32Array(count * 3), normals: new Int8Array(count * 3), colors: new Uint8Array(count * 3),
  facade: new Float32Array(count * 3), ground: new Float32Array(count), style: new Float32Array(count * 3),
  win: new Float32Array(count * 4), winSize: new Float32Array(count * 4), windowStart: new Int16Array(count),
});
const perVertex = { positions: 3, normals: 3, colors: 3, facade: 3, ground: 1, style: 3, win: 4, winSize: 4, windowStart: 1 } as const;
const fields = Object.keys(perVertex) as (keyof RawHouses)[];

const corners = plainVertices(4);
/** The four corners of a wall from its first vertex on, unpacked if need be. One object, refilled by the
 * next call: a shot looks at many walls. */
export function readQuad(from: HouseVertices | RawHouses, first: number): RawHouses {
  if ('place' in from) for (let k = 0; k < 4; k++) readVertex(from, first + k, corners, k);
  else for (const name of fields) {
    const n = perVertex[name];
    corners[name].set(from[name].subarray(first * n, (first + 4) * n));
  }
  return corners;
}

/** All of a chunk's vertices back in plain arrays, for tests and audits. */
export function unpackHouses(from: HouseVertices): RawHouses {
  const count = from.place.length / 4, to = plainVertices(count);
  for (let i = 0; i < count; i++) readVertex(from, i, to, i);
  return to;
}

function packChunk(chunk: ChunkData): HouseChunk {
  const { positions, normals, colors, facade, ground, style, win, winSize, windowStart, ...rest } = chunk;
  const words = ground.length * 4;
  const packed = { place: new Uint32Array(words), paint: new Uint32Array(words), grid: new Uint32Array(words) };
  packVertices(chunk, ground.length, packed);
  let ownStyles = false;
  for (let i = 1; i < style.length && !ownStyles; i += 3) ownStyles = isAirportStyle(style[i]) || isCastleStyle(style[i]);
  // the page can pick a style's triangles from the prepared ranges, no longer from the vertices
  const facadeIndex = rest.facadeIndex === undefined ? prepareFacadeIndex(rest.index, win, rest.baseIndexCount ?? rest.index.length, 0) : rest.facadeIndex;
  return { ...rest, ...packed, ownStyles, facadeIndex };
}

/** What the worker does last to a tile's houses. The arrays buildTile wrote are garbage after it. */
export function packHouses(data: TileData): HouseTile {
  const chunks = data.chunks.map(packChunk), stats = { ...data.stats };
  for (const [i, chunk] of chunks.entries()) {
    const raw = data.chunks[i];
    for (const name of fields) stats.bytes -= raw[name].byteLength;
    stats.bytes += 3 * chunk.place.byteLength;
    if (chunk.facadeIndex && !raw.facadeIndex) stats.bytes += chunk.facadeIndex.array.byteLength + chunk.facadeIndex.ranges.byteLength;
  }
  return { ...data, chunks, stats };
}

/** Typed arrays to hand to postMessage as transferables. */
export function houseTransferables(data: HouseTile): ArrayBuffer[] {
  const out = transferables({ ...data, chunks: [] });
  for (const c of data.chunks) {
    const { windows, facadeIndex } = c;
    for (const array of [c.place, c.paint, c.grid, c.index, c.wallQuads, c.center, windows.offsets, windows.axes,
      c.buildingRuns, facadeIndex?.array, facadeIndex?.ranges]) if (array) out.push(array.buffer as ArrayBuffer);
  }
  return out;
}
