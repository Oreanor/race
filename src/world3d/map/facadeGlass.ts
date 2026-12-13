import { HUMP_STEPS, ROWS_FROM_FOOT, isAirportStyle, type ChunkData } from '../tiles/buildTile.ts';
import { seeded3 } from '../tiles/doorSteps.ts';
import { OPENINGS } from './buildingOpenings.ts';
import type { SkinId } from '../buildings/skins.ts';

/**
 * The facade fragment shader's windows (facadeMaterial.ts) worked out on the CPU: is a point on
 * glass (facadeGlassAt), and where every window of a house is (facadeWindows). One port of the
 * shader's cell logic serves both: readWall takes a wall quad's grid and its building's rolls,
 * paneIn gives the glass of one cell. Keep the algebra as the GLSL has it.
 */

type FacadeChunk = Pick<ChunkData, 'positions' | 'normals' | 'facade' | 'ground' | 'win' | 'winSize' | 'windowStart' | 'colors' | 'style'>;
type WindowChunk = FacadeChunk & Pick<ChunkData, 'center'>;

/**
 * A window as drawn. x, z: the glass's centre in the tile's own mercator units (as the chunk's
 * positions); y: its height in scene metres (the terrain exaggerated, as the vertex shader lifts
 * the wall); nx, nz: the wall's outward unit normal (x east, z south); hw, hh: the glass's half
 * width and half height (m).
 */
export type FacadeWindow = { x: number; z: number; y: number; nx: number; nz: number; hw: number; hh: number };

const fract = (value: number) => value - Math.floor(value);
/** the shader's skin numbers */
const ORIGINAL = 0, MODERN = 1, FUTURISTIC = 2, VICTORIAN = 3;
const skins: SkinId[] = ['original', 'modern', 'futuristic', 'victorian'];

/** Match the facade shader's building color hash for the window rhythm. */
function seeded(colors: Uint8Array, i: number, salt: number) {
  const r = colors[i] / 255 * 0.1031, g = colors[i + 1] / 255 * 0.103, b = colors[i + 2] / 255 * 0.0973;
  const mix = r * (g + 33.33) + g * (r + 33.33) + b * (b + 33.33);
  const x = r + mix, y = g + mix, z = b + mix;
  const s = salt * 0.1013;
  return fract((fract((x + y) * z + s) + fract(2 * x * y + s)) * fract((y + x) * x + s));
}

/** The shader's resolveMixedSkin. */
function mixedSkin(chunk: FacadeChunk, i: number) {
  const district = chunk.style[i] < 0.24 ? 0 : chunk.style[i] < 0.49 ? 1 : chunk.style[i] < 0.72 ? 2 : 3;
  const height = chunk.style[i + 2], floors = Math.round(height / 3.2);
  const stick = seeded(chunk.colors, i, 44.1), pick = seeded(chunk.colors, i, 48.7);
  if (floors >= 9 || height >= 30) {
    if (stick >= 0.84) return pick < 0.5 ? ORIGINAL : VICTORIAN;
    if (district === 1 || district === 2) return district;
    return pick < 0.55 ? MODERN : FUTURISTIC;
  }
  if (floors <= 2) {
    if (stick < 0.8 && district !== 2) return district;
    return pick < 0.34 ? ORIGINAL : pick < 0.67 ? MODERN : VICTORIAN;
  }
  return stick < 0.78 ? district : Math.floor(pick * 3.999);
}

const picture = (id: string) => OPENINGS.findIndex((o) => o.id === id);
const PIC = {
  cross: picture('CROSS'), ptShutters: picture('PT_SHUTTERS'), french: picture('FRENCH'), oldEuro: picture('OLD_EURO'),
  oldThree: picture('OLD_THREE'), oldCasement: picture('OLD_CASEMENT'), oldShutters: picture('OLD_SHUTTERS'),
  modMin: picture('MOD_MIN'), shopfront: picture('SHOPFRONT'), curtain6: picture('CURTAIN6'), modCharcoal: picture('MOD_CHARCOAL'),
  modWide: picture('MOD_WIDE'), modBalcony: picture('MOD_BALCONY'), modJuliet: picture('MOD_JULIET'),
  vicSash: picture('VIC_SASH'), vicArched: picture('VIC_ARCHED'), ribbon: picture('RIBBON'), futCurtain: picture('FUT_CURTAIN'),
};
/**
 * The panes across the two pictures that repeat along a futuristic wall, as painted in the atlas
 * (the data has only the box round all their glass): count them again if a picture is redrawn.
 */
const CURTAIN_PANES = 5, RIBBON_PANES = 6;
/** the shader's openingGlassAspect: a picture's glass, width over height (rounded as its GLSL constant is) */
const GLASS_ASPECT = OPENINGS.map((o) => +((o.pane[2] - o.pane[0]) / (o.pane[3] - o.pane[1]) * o.aspect).toFixed(6));

/**
 * One wall quad as the fragment shader sees it: its window grid and its building's rolls, named
 * as there. readWall fills this one object for each quad looked at: no garbage per query.
 */
const wall = {
  style: ORIGINAL, cols: 0, rows: 0, cellW: 0, cellH: 0, paneW: 0, paneH: 0,
  /** the opening pictures are on: each window takes its picture's shape (fitOpening) */
  textured: false,
  /** leave out the cells a door takes */
  doors: false,
  /** the facade's u at corner A, the ground there in rows from the grid's foot, its change per column */
  u0: 0, foot: 0, footSlope: 0,
  /** the terrain's hump along the wall in rows; -1: the rows count from the grid's foot */
  hump: 0,
  /** the building's height (m) */
  tall: 0,
  /** an ordinary cell's glass, half size (m) */
  hx: 0, hy: 0,
  /** old city: blank bays (0 none, 1 every other, 2 after pairs, 3 after threes), window kind (4 French) */
  rhythm: 0, kind: 0,
  /** modern: building type, window scheme (2 pairs, 3 ribbon, 4 groups), the loggia and shop roll */
  type: 0, scheme: 0, hl: 0,
  /** the picture roll, the old city's kind roll, the building's first roll */
  hp: 0, hk: 0, hb: 0,
  /** futuristic: the kind roll and its second roll */
  future: 0, hb2: 0,
  /** this facade's own rolls: an entrance, a garage door */
  hf: 0, hg: 0,
};
/** paneIn's answer: the glass's half size and how far its middle is above the cell's (m); a loggia is a dark recess until its picture glazes it */
const pane = { hw: 0, hh: 0, oy: 0, loggia: false };

function readWall(chunk: FacadeChunk, vertex: number, exaggeration: number, skin: SkinId, textured: boolean, doors: boolean) {
  const { win, winSize, colors, normals } = chunk;
  const a = vertex * 3, w = vertex * 4, start = chunk.windowStart[vertex];
  const cols = wall.cols = win[w], cellW = wall.cellW = win[w + 2], cellH = wall.cellH = win[w + 3];
  const paneW = wall.paneW = winSize[w], paneH = wall.paneH = winSize[w + 1];
  wall.rows = win[w + 1];
  wall.u0 = chunk.facade[a]; wall.foot = winSize[w + 2]; wall.footSlope = winSize[w + 3];
  wall.hump = exaggeration < 0.5 || start === ROWS_FROM_FOOT ? -1 : start / HUMP_STEPS;
  wall.textured = textured; wall.doors = doors;
  wall.tall = chunk.style[a + 2];
  // an airport's buildings are futuristic under every skin (as the facade shader)
  const style = wall.style = isAirportStyle(chunk.style[a + 1]) ? FUTURISTIC : skin === 'mixed' ? mixedSkin(chunk, a) : skins.indexOf(skin);
  if (style === FUTURISTIC) {
    wall.future = seeded(colors, a, 11.3);
    wall.hb2 = seeded(colors, a, 3.7);
    return;
  }
  const hk = wall.hk = seeded(colors, a, 23.3);
  // a facade's own rolls: the building's colour shifted along the wall's normal (vColor + vNormal * 0.37)
  const nl = Math.hypot(normals[a], normals[a + 1], normals[a + 2]) || 1;
  const fr = colors[a] / 255 + normals[a] / nl * 0.37, fg = colors[a + 1] / 255 + normals[a + 1] / nl * 0.37;
  const fb = colors[a + 2] / 255 + normals[a + 2] / nl * 0.37;
  if (doors) {
    wall.hb = seeded(colors, a, 0);
    if (textured) { wall.hf = seeded3(fr, fg, fb, 8.1); wall.hg = seeded3(fr, fg, fb, 9.7); }
  }
  let hx = paneW * 0.5, hy = paneH * 0.5;
  if (style === ORIGINAL) {
    // cityWindow. Archetypes: 0 plain stucco, 1 Italian, 2 Portuguese, 3 southern urban, 4 old European
    const r = seeded(colors, a, 31.3), hr = seeded(colors, a, 17.9);
    const arch = r < 0.3 ? 0 : r < 0.5 ? 1 : r < 0.7 ? 2 : r < 0.85 ? 3 : 4;
    // kinds: 0 plain, 1 tall and narrow, 2 framed, 3 shutters, 4 French (to the floor)
    let kind = arch === 1 ? 2 : arch === 4 ? 1 : 0;
    if (arch === 2) kind = hk < 0.3 ? 3 : 2;
    if (hk > 0.88 && arch !== 0) kind = 4;
    let rhythm = arch === 0 ? 1 + Math.floor(hr * 2.999) : hr < 0.45 ? 0 : hr < 0.65 ? 1 : hr < 0.85 ? 2 : 3;
    if (cols < 3) rhythm = 0;
    if (rhythm === 1 && cellW > 2.6) rhythm = arch === 0 ? 3 : 0;
    if (rhythm === 1) hx *= 1.3;
    if (kind === 1) { hx *= 0.75; hy *= 1.15; }
    if (arch === 3) hx *= 1.25;
    hx = Math.min(hx, cellW * 0.42);
    hy = Math.min(hy, cellH * 0.42);
    wall.rhythm = rhythm; wall.kind = kind;
    if (textured) wall.hp = seeded(colors, a, 57.3);
  } else if (style === MODERN) {
    // modernWindow. Types: 0 residential, 1 office, 2 commercial, 3 apart-hotel, 4 public.
    // Schemes: 0 vertical, 1 horizontal, 2 pairs, 3 ribbon, 4 groups with blank wall.
    const r = seeded(colors, a, 51.7), hs = seeded(colors, a, 61.3);
    const type = r < 0.4 ? 0 : r < 0.6 ? 1 : r < 0.75 ? 2 : r < 0.9 ? 3 : 4;
    let scheme = type === 0 ? (hs < 0.4 ? 0 : hs < 0.7 ? 2 : hs < 0.9 ? 4 : 1)
      : type === 1 ? (hs < 0.35 ? 3 : hs < 0.7 ? 1 : 2)
      : type === 2 ? (hs < 0.6 ? 1 : 2) : type === 3 ? (hs < 0.6 ? 0 : 2) : 4;
    // ribbons not on every facade of an office, and never on a short one
    if (scheme === 3 && (cols < 4 || seeded3(fr, fg, fb, 5.3) < 0.4)) scheme = 1;
    if (scheme === 0) { hx *= type === 0 ? 0.62 : 0.72; hy *= 1.12; }
    else if (scheme === 1) { hx *= 1.45; hy *= 0.72; }
    // a ribbon: one pane a cell, edge to edge (the shader's overlaps its neighbours by 2 cm)
    else if (scheme === 3) { hx = cellW * 0.5; hy = paneH * 0.4; }
    else if (scheme === 4) hx *= 1.2;
    if (scheme !== 3) hx = Math.min(hx, cellW * 0.45);
    hy = Math.min(hy, cellH * 0.44);
    wall.type = type; wall.scheme = scheme; wall.hl = seeded(colors, a, 67.9);
    if (textured) wall.hp = seeded(colors, a, 59.1);
  } else {
    // victorian: taller, narrower sash windows
    hx = paneW * 0.8 * 0.46;
    hy = paneH * 1.06 * 0.46;
    if (textured) wall.hp = seeded(colors, a, 61.7);
  }
  wall.hx = hx; wall.hy = hy;
}

/** The shader's firstRow: a column's lowest window row, the first above the ground there and any hump along the wall. */
function firstRow(column: number) {
  return wall.hump < 0 ? 0 : Math.ceil(wall.foot + (column + 0.5 - wall.u0) * wall.footSlope + wall.hump - 0.15);
}

/** The shader's doorColumn >= 0: a door stands on the ground at the foot of the column. */
function doorAt(column: number) {
  const { style, cols, cellH, hk } = wall;
  // no doors on piers, columns and short walls
  if (cols < 3 || cols * wall.cellW < 6) return false;
  // how tall each kind of door wants to be (m)
  let want = 2.5;
  if (style === VICTORIAN) {
    if ((column + Math.floor(wall.hb * 7)) % 12 !== 0) return false;
    want = hk < 0.75 ? 2.9 : 2.8;
  } else if (column === 0 && wall.hg < 0.07 && wall.tall < 14) {
    want = 2.3;   // a garage door
  } else {
    if (wall.hf > 0.2 || column !== Math.floor(cols * 0.5)) return false;
    // old city town houses: double doors, wooden or plank ones, a carved portal
    if (style === ORIGINAL && wall.tall >= 8) want = hk < 0.4 ? 2.8 : hk < 0.9 ? 2.5 : 3;
  }
  const g = wall.foot + (column + 0.5 - wall.u0) * wall.footSlope;
  const room = (1 - g) * cellH + (cellH - wall.paneH) * 0.5 - 0.3;
  return !(g * cellH < -2.2 || Math.min(room, want) < 1.9);
}

/** The shader's fitOpening on `pane`: picture k's glass in its own shape, the whole picture inside the cell. */
function fit(k: number) {
  const pb = OPENINGS[k].pane, { cellW, cellH } = wall;
  let hy = pane.hh, hx = Math.min(Math.max(hy * GLASS_ASPECT[k], pane.hw * 0.7), pane.hw * 1.3);
  let picY = 2 * hy / (pb[3] - pb[1]);
  const s = Math.min(1, Math.min(0.96 * cellW / (2 * hx / (pb[2] - pb[0])), 0.96 * cellH / picY));
  hx *= s; hy *= s; picY *= s;
  const top = hy + pb[1] * picY, bottom = -hy - (1 - pb[3]) * picY;
  pane.hw = hx; pane.hh = hy;
  pane.oy = Math.min(Math.max(pane.oy, -0.49 * cellH - bottom), 0.49 * cellH - top);
}

/**
 * The glass the shader draws in a cell of the wall readWall took (not a futuristic one: those
 * have no cells): its box in `pane`, or false for a blank bay or a door's cell.
 */
function paneIn(column: number, row: number) {
  const { style, cols, cellW, cellH, hp } = wall;
  if (wall.doors) {
    // the door pictures take the ground cell; without them only the victorian's drawn door, every fifth bay
    if (wall.textured ? row < 1 && doorAt(column)
      : style === VICTORIAN && row === 0 && (column + Math.floor(wall.hb * 7)) % 5 === 0) return false;
  }
  // rhythms are symmetric about the wall's middle
  const c = Math.min(column, cols - 1 - column);
  let k = -1;
  pane.hw = wall.hx; pane.hh = wall.hy; pane.oy = 0; pane.loggia = false;
  if (style === ORIGINAL) {
    const { rhythm, kind } = wall;
    if (rhythm === 1 && c % 2 !== 0 || rhythm === 2 && c % 3 === 2 || rhythm === 3 && c % 4 === 3) return false;
    if (kind === 4 && row > 0) {
      // French window: from just above the floor to the usual head height
      const bottom = -cellH * 0.5 + 0.12;
      pane.oy = (pane.hh + bottom) * 0.5;
      pane.hh = (pane.hh - bottom) * 0.5;
    }
    // cityPicture
    k = kind === 3 ? (hp < 0.75 ? PIC.oldShutters : PIC.ptShutters) : kind === 4 ? (row > 0 ? PIC.french : PIC.oldCasement)
      : kind === 1 ? (hp < 0.6 ? PIC.oldThree : PIC.cross) : kind === 2 ? (hp < 0.6 ? PIC.oldEuro : PIC.cross)
      : hp < 0.3 ? PIC.oldCasement : hp < 0.55 ? PIC.cross : hp < 0.8 ? PIC.oldEuro : PIC.oldThree;
  } else if (style === MODERN) {
    const { type, scheme, hl } = wall;
    if (row === 0 && (type === 2 || type === 1 && hl < 0.5)) {
      // shops: one big shopfront per bay on the ground floor
      pane.hw = cellW * 0.44; pane.hh = cellH * 0.36; pane.oy = -cellH * 0.06;
      k = PIC.shopfront;
    } else if (type === 0 && hl > 0.7 && row > 0 && scheme !== 3 && c % 3 === 1) {
      // a loggia instead of the window in some bays of a few residential houses
      pane.hw = cellW * 0.4; pane.hh = cellH * 0.38; pane.oy = -cellH * 0.06;
      pane.loggia = true;
      k = PIC.modBalcony;
    } else {
      // short (side) walls, two bays: mostly blank
      if (scheme !== 3 && cols <= 2 && hl < 0.6 && Math.abs(column - (cols - 1) * 0.5) > 0.1) return false;
      if (scheme === 2 && c % 3 === 2 || scheme === 4 && c % 4 >= 2) return false;
      // modPicture (a ribbon's repeats along the wall: never fitted)
      if (scheme !== 3) {
        const wide = pane.hw > pane.hh * 1.2;
        k = wide ? PIC.modWide : type === 1 || type === 4 ? (hp < 0.6 ? PIC.curtain6 : PIC.modCharcoal)
          : hp < 0.35 ? PIC.modMin : hp < 0.75 || row < 1 ? PIC.modCharcoal : PIC.modJuliet;
      }
    }
  } else {
    k = hp < 0.7 ? PIC.vicSash : PIC.vicArched;
  }
  if (wall.textured && k >= 0) fit(k);
  return true;
}

/** The untextured bay width (m): a curtain room, a ribbon between mullions, or a slot between fins. */
function futurePitch() {
  const { future, hb2 } = wall;
  if (future < 0.4) return 1.6 + Math.floor(hb2 * 2) * 0.55;
  if (future < 0.7) return 1.4;
  return 0.95 + hb2 * 0.5;
}

/**
 * Futuristic walls have no cells: glass by metres along the wall and the height within the storey
 * (0..1). A bay the wall's end would slice is not glass — the shader leaves that stretch solid.
 */
function futureGlass(u: number, y: number) {
  const along = u * wall.cellW, pitch = futurePitch();
  const bay = Math.floor(along / pitch) * pitch;
  if (bay < -0.02 || bay + pitch > wall.cols * wall.cellW + 0.02) return false;
  const { future, hb2 } = wall;
  if (future < 0.4) return y > 0.04 && y < 0.96 && Math.abs(fract(along / pitch) - 0.5) < 0.46;
  if (future < 0.7) return y > 0.32 + hb2 * 0.14 && Math.abs(fract(along / pitch) - 0.5) < 0.46;
  return y > 0.36 && y < 0.84 && Math.abs(fract(along / pitch) - 0.5) < 0.32;
}

/**
 * A wall quad is two triangles split on the diagonal from A's foot to the top over B (buildTile's
 * quad, either winding), and the GPU carries the facade's v linearly over each. On a slope the
 * feet stand at different heights, and with the terrain exaggerated v is no longer the height in
 * rows: so v at a point, `along` from A (0) to B (1), given the heights of the two feet and the top.
 */
function facadeV(along: number, altitude: number, vA: number, vB: number, vT: number, footA: number, footB: number, top: number) {
  // over the diagonal v depends on the height alone
  if (altitude >= footA + (top - footA) * along) return vA + (vT - vA) * (altitude - footA) / (top - footA);
  const s = (altitude - footA - (footB - footA) * along) / (top - footB);
  return vA + (vB - vA) * along + (vT - vB) * s;
}

/**
 * A chunk's wall quads that carry a window grid (each one's first vertex; the grid is on its four
 * consecutive corners), found once a chunk: most of its vertices are roofs, trims and bare walls.
 */
const gridded = new WeakMap<object, Uint32Array>();
function griddedQuads(chunk: FacadeChunk) {
  let quads = gridded.get(chunk);
  if (!quads) {
    const { win } = chunk, list: number[] = [];
    for (let vertex = 0; vertex + 3 < chunk.ground.length; vertex++) if (win[vertex * 4] >= 1) { list.push(vertex); vertex += 3; }
    gridded.set(chunk, quads = Uint32Array.from(list));
  }
  return quads;
}

/** Test the window area in the baked facade grid. Window pictures can add finer bars and frames. */
export function facadeGlassAt(chunk: FacadeChunk, x: number, z: number, altitude: number,
  normal: [number, number, number], exaggeration: number, metersScale: number, skin: SkinId): boolean {
  const { positions, normals, facade, ground } = chunk;
  const tolerance = 0.25 / metersScale;
  for (const first of griddedQuads(chunk)) {
    const a = first * 3, b = a + 3, d = a + 9;
    const bottomA = positions[a + 1] + ground[first] * exaggeration;
    const bottomB = positions[b + 1] + ground[first + 1] * exaggeration;
    const top = positions[d + 1] + ground[first + 3] * exaggeration;
    if (altitude > top || altitude < Math.min(bottomA, bottomB)) continue;
    if (normals[a] * normal[0] - normals[a + 2] * normal[2] < 115) continue;
    const dx = positions[b] - positions[a], dz = positions[b + 2] - positions[a + 2];
    const px = x - positions[a], pz = z - positions[a + 2], lengthSquared = dx * dx + dz * dz;
    if (lengthSquared === 0 || Math.abs(px * dz - pz * dx) > tolerance * Math.sqrt(lengthSquared)) continue;
    const along = (px * dx + pz * dz) / lengthSquared;
    if (along < 0 || along > 1) continue;
    if (altitude < bottomA + (bottomB - bottomA) * along || top <= Math.max(bottomA, bottomB)) continue;
    const u = facade[a] + (facade[b] - facade[a]) * along;
    const v = facadeV(along, altitude, facade[a + 1], facade[b + 1], facade[d + 1], bottomA, bottomB, top);
    // as the shader draws it without the opening pictures: no window fitted to one, no door
    readWall(chunk, first, exaggeration, skin, false, false);
    const column = Math.floor(u), row = Math.floor(v);
    if (u < 0 || u >= wall.cols || row < firstRow(column) || v >= wall.rows) continue;
    if (wall.style === FUTURISTIC) {
      if (futureGlass(u, fract(v))) return true;
      continue;
    }
    if (!paneIn(column, row)) continue;
    const horizontal = Math.abs(fract(u) - 0.5) * wall.cellW, vertical = (fract(v) - 0.5) * wall.cellH;
    // Impacts on the frame crack the pane too, as in the facade shader.
    if (horizontal < pane.hw * 1.3 && Math.abs(vertical - pane.oy) < pane.hh * 1.3) return true;
  }
  return false;
}

/** the quad eachFacadeWindow is on, and the window it hands out (one object, refilled) */
const quad = { ax: 0, az: 0, dx: 0, dz: 0, uA: 0, uB: 0, vA: 0, vB: 0, vT: 0, footA: 0, footB: 0, top: 0, stretch: 1 };
const found: FacadeWindow = { x: 0, z: 0, y: 0, nx: 0, nz: 0, hw: 0, hh: 0 };

/** A pane of half size (hw, hh) m with its middle at (u, v) of the quad, if that is on the quad. */
function place(u: number, v: number, hw: number, hh: number, visit: (window: FacadeWindow) => void) {
  const { vA, vB, vT, footA, footB, top } = quad;
  const along = (u - quad.uA) / (quad.uB - quad.uA), foot = footA + (footB - footA) * along;
  // facadeV the other way round: the height at which the quad carries v, and the metres a row
  // takes there (a row's own height on level ground; more or less on exaggerated slopes)
  const over = v >= vA + (vT - vA) * along;
  const rise = over ? (top - footA) / (vT - vA) : (top - footB) / (vT - vB);
  const y = over ? footA + rise * (v - vA) : foot + rise * (v - vA - (vB - vA) * along);
  if (y > top || y < foot) return;
  found.x = quad.ax + quad.dx * along;
  found.z = quad.az + quad.dz * along;
  found.y = y;
  found.hw = hw * quad.stretch;
  found.hh = hh * rise / wall.cellH;
  visit(found);
}

/**
 * Every window the shader draws on the walls of the building whose centre (the per-vertex one,
 * buildTile: its outer ring's centroid) is within `tolerance` of (cx, cz) on each axis: one pass
 * over the chunk's wall quads, nothing allocated. `visit` gets one FacadeWindow refilled for each
 * (copy what is kept); `keep`, if given, sees each wall quad first (its ends and outward unit
 * normal, tile units) and drops it by returning false. Neither may call back into this module.
 * Futuristic walls have no cells: one pane per glass panel over the window grid's extent (with
 * the pictures on, the panes of the curtain wall's and the ribbon's pictures).
 */
export function eachFacadeWindow(chunk: WindowChunk, cx: number, cz: number, tolerance: number, exaggeration: number,
  metersScale: number, skin: SkinId, textured: boolean, visit: (window: FacadeWindow) => void,
  keep?: (ax: number, az: number, bx: number, bz: number, nx: number, nz: number) => boolean) {
  const { positions, normals, facade, ground, center } = chunk;
  for (const first of griddedQuads(chunk)) {
    if (Math.abs(center[first * 2] - cx) > tolerance || Math.abs(center[first * 2 + 1] - cz) > tolerance) continue;
    const a = first * 3, b = a + 3, d = a + 9;
    const ax = positions[a], az = positions[a + 2], dx = positions[b] - ax, dz = positions[b + 2] - az;
    const length = Math.hypot(dx, dz), nl = Math.hypot(normals[a], normals[a + 2]);
    const uA = facade[a], uB = facade[b], vA = facade[a + 1], vB = facade[b + 1], vT = facade[d + 1];
    const footA = positions[a + 1] + ground[first] * exaggeration, footB = positions[b + 1] + ground[first + 1] * exaggeration;
    const top = positions[d + 1] + ground[first + 3] * exaggeration;
    if (length === 0 || nl === 0 || uA === uB || vT <= Math.max(vA, vB) || top <= Math.max(footA, footB)) continue;
    const nx = normals[a] / nl, nz = normals[a + 2] / nl;
    if (keep && !keep(ax, az, ax + dx, az + dz, nx, nz)) continue;
    readWall(chunk, first, exaggeration, skin, textured, true);
    const { cols, rows, cellW, cellH } = wall;
    quad.ax = ax; quad.az = az; quad.dx = dx; quad.dz = dz;
    quad.uA = uA; quad.uB = uB; quad.vA = vA; quad.vB = vB; quad.vT = vT;
    quad.footA = footA; quad.footB = footB; quad.top = top;
    // u is affine along the wall, a column cellW wide: the pane's width as the quad's true length draws it
    quad.stretch = length * metersScale / (Math.abs(uB - uA) * cellW);
    found.nx = nx; found.nz = nz;
    // the part of the grid on this quad: the columns whose middle it holds, no row under its foot
    const lo = Math.max(Math.min(uA, uB), 0) - 1e-6, hi = Math.min(Math.max(uA, uB), cols) + 1e-6;
    const lowest = Math.floor(Math.min(vA, vB));
    if (wall.style === FUTURISTIC) {
      // the panels of futureGlass: their pitch along the wall (m), the glass's share of it, and
      // its middle and half height within the storey
      const { future, hb2 } = wall;
      let pitch = 1.4, share = 0.46, middle = 0.5, half = 0.46;
      if (future < 0.4) {
        pitch = 1.6 + Math.floor(hb2 * 2) * 0.55;
        if (textured) {
          // the curtain wall picture, a storey high: its panes, under the spandrel across its top
          const o = OPENINGS[PIC.futCurtain];
          pitch = cellH * o.aspect / CURTAIN_PANES;
          middle = 1 - (o.pane[1] + o.pane[3]) * 0.5; half = (o.pane[3] - o.pane[1]) * 0.5;
        }
      } else if (future < 0.7) {
        const split = 0.32 + hb2 * 0.14;
        middle = (1 + split) * 0.5; half = 1 - middle;
        if (textured) {
          // the ribbon picture over the band: its mullions for the drawn ones
          const o = OPENINGS[PIC.ribbon];
          pitch = (1 - split) * cellH / (o.pane[3] - o.pane[1]) * o.aspect / RIBBON_PANES; share = 0.44;
        }
      } else { pitch = 0.95 + hb2 * 0.5; share = 0.32; middle = 0.6; half = 0.24; }
      const reach = pitch * share / cellW, from = Math.max(Math.min(uA, uB), 0), to = Math.min(Math.max(uA, uB), cols);
      const slack = 0.02 / cellW;
      for (let i = Math.max(0, Math.floor(from * cellW / pitch) - 1); ; i++) {
        const bay0 = i * pitch / cellW, bay1 = bay0 + pitch / cellW;
        // a bay the wall's end would slice is left out, the same as the shader's wholeBay
        if (bay0 > to + slack) break;
        if (bay0 < from - slack || bay1 > to + slack) continue;
        const u = (bay0 + bay1) * 0.5, left = u - reach, right = u + reach;
        // the columns it lies over, and the row from which the ground is under all of them
        const column = Math.floor(u), c0 = Math.floor(left), c1 = Math.max(c0, Math.ceil(right) - 1);
        const clear = Math.max(firstRow(c0), firstRow(c1));
        for (let row = Math.max(firstRow(column), lowest); row < rows; row++) {
          let l = left, r = right;
          if (row < clear) {
            // on a slope the ground stands higher under a column beside: the panel ends there
            for (let c = column - 1; c >= c0; c--) if (firstRow(c) > row) { l = c + 1; break; }
            for (let c = column + 1; c <= c1; c++) if (firstRow(c) > row) { r = c; break; }
          }
          place((l + r) * 0.5, row + middle, (r - l) * 0.5 * cellW, cellH * half, visit);
        }
      }
      continue;
    }
    for (let column = Math.max(0, Math.ceil(lo - 0.5)); column + 0.5 <= hi && column < cols; column++) {
      for (let row = Math.max(firstRow(column), lowest); row < rows; row++) {
        // a loggia is a dark recess, not glass, until its picture glazes it
        if (!paneIn(column, row) || pane.loggia && !textured) continue;
        place(column + 0.5, row + 0.5 + pane.oy / cellH, pane.hw, pane.hh, visit);
      }
    }
  }
}

/** eachFacadeWindow's windows, each appended to `out` as an object of its own. */
export function facadeWindows(chunk: WindowChunk, cx: number, cz: number, tolerance: number, exaggeration: number,
  metersScale: number, skin: SkinId, textured: boolean, out: FacadeWindow[]): void {
  eachFacadeWindow(chunk, cx, cz, tolerance, exaggeration, metersScale, skin, textured, (window) => { out.push({ ...window }); });
}
