import { ROWS_FROM_FOOT, isAirportStyle, type ChunkData } from '../tiles/buildTile.ts';
import { basementBays, CITY_RHYTHM, cityRhythm, DISPLAY, DOOR_HEADROOM, doorRoom, GARAGE_PITCH, GRADE_SCALE, HUMP_STEPS, OPENING_PLAN, pavementBend, seeded3, SHOP_DOOR_HEIGHT, SIGNED_ENTRY } from '../tiles/doorSteps.ts';
import { balconyAt, BALCONY_DOOR } from '../tiles/facadeRelief.ts';
import { houseGround, houseX, houseY, houseZ, readQuad, type HouseVertices, type RawHouses } from '../tiles/housePack.ts';
import { OPENINGS } from './buildingOpenings.ts';
import { isCastleStyle, type SkinId } from '../buildings/skins.ts';
import { HIGH_RISE_HEIGHT } from '../../game/buildings/BuildingStyles.ts';

/**
 * The facade fragment shader's windows (facadeMaterial.ts) worked out on the CPU: is a point on
 * glass (facadeGlassAt), and where every window of a house is (facadeWindows). One port of the
 * shader's cell logic serves both: readWall takes a wall quad's grid and its building's rolls,
 * paneIn gives the glass of one cell. Keep the algebra as the GLSL has it.
 */

/** A tile's houses as the game holds them, or as buildTile wrote them. */
type FacadeChunk = (HouseVertices | RawHouses) & Partial<Pick<ChunkData, 'wallQuads'>>;
type WindowChunk = FacadeChunk & Pick<ChunkData, 'center'>;

/**
 * A window as drawn. x, z: the glass's centre in the tile's own mercator units (as the chunk's
 * positions); y: its height in scene metres (the terrain exaggerated, as the vertex shader lifts
 * the wall); nx, nz: the wall's outward unit normal (x east, z south); hw, hh: the glass's half
 * width and half height (m).
 */
export type FacadeWindow = { x: number; z: number; y: number; nx: number; nz: number; hw: number; hh: number;
  /** the wall's style, the shader's number: 0 original, 1 modern, 2 futuristic, 3 victorian */
  style: number };

const fract = (value: number) => value - Math.floor(value);
/** the shader's skin numbers — not WindowKind ('eu'|'narrow'|'wide') in BuildingStyles */
const FACADE_SKIN = { original: 0, modern: 1, futuristic: 2, victorian: 3 } as const;
type FacadeSkin = (typeof FACADE_SKIN)[keyof typeof FACADE_SKIN];
const ORIGINAL = FACADE_SKIN.original, MODERN = FACADE_SKIN.modern, FUTURISTIC = FACADE_SKIN.futuristic, VICTORIAN = FACADE_SKIN.victorian;
const skins: SkinId[] = ['original', 'modern', 'futuristic', 'victorian'];

/** cityWindow archetypes (shader). Not the same 0…4 as CITY_PANE or MODERN_USE. */
const CITY_ARCH = { stucco: 0, italian: 1, portuguese: 2, southern: 3, oldEuropean: 4 } as const;
type CityArch = (typeof CITY_ARCH)[keyof typeof CITY_ARCH];
/** cityWindow pane: 0 plain, 1 tall/narrow, 2 framed, 3 shutters, 4 French to the floor, 8 recessed. */
const CITY_PANE = { plain: 0, tall: 1, framed: 2, shutters: 3, french: 4, recessed: 8 } as const;
type CityPane = (typeof CITY_PANE)[keyof typeof CITY_PANE];
/** blank bays: 0 none, 1 every other, 2 after pairs, 3 after threes. */
type CityRhythm = (typeof CITY_RHYTHM)[keyof typeof CITY_RHYTHM];
/** modernWindow building use. Not CITY_ARCH / CITY_PANE. */
const MODERN_USE = { residential: 0, office: 1, commercial: 2, hotel: 3, public: 4 } as const;
type ModernUse = (typeof MODERN_USE)[keyof typeof MODERN_USE];
/** modernWindow layout: 0 vertical, 1 horizontal, 2 pairs, 3 ribbon, 4 groups with blank wall. */
const MODERN_SCHEME = { vertical: 0, horizontal: 1, pairs: 2, ribbon: 3, groups: 4 } as const;
type ModernScheme = (typeof MODERN_SCHEME)[keyof typeof MODERN_SCHEME];

/** Match the facade shader's building color hash for the window rhythm. */
function seeded(colors: Uint8Array, salt: number) {
  const r = colors[0] / 255 * 0.1031, g = colors[1] / 255 * 0.103, b = colors[2] / 255 * 0.0973;
  const mix = r * (g + 33.33) + g * (r + 33.33) + b * (b + 33.33);
  const x = r + mix, y = g + mix, z = b + mix;
  const s = salt * 0.1013;
  return fract((fract((x + y) * z + s) + fract(2 * x * y + s)) * fract((y + x) * x + s));
}

const picture = (id: string) => OPENINGS.findIndex((o) => o.id === id);
const balconyLeaf = OPENINGS[picture('DOOR_GLASS')];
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
 * as there. readWall fills this one object for each quad looked at (readQuad's corners, the
 * first one's values): no garbage per query.
 */
const wall = {
  style: ORIGINAL as FacadeSkin, cols: 0, rows: 0, cellW: 0, cellH: 0,
  /** the opening pictures are on: each window takes its picture's shape (fitOpening) */
  textured: false,
  /** leave out the cells a door takes */
  doors: false, signed: false, plan: 0,
  /** the facade's u at corner A, the ground there in rows from the grid's foot, its change per column */
  u0: 0, foot: 0, footSlope: 0, bend: 0,
  /** the terrain's hump along the wall in rows; -1: the rows count from the grid's foot */
  hump: 0,
  /** the building's height (m) */
  tall: 0,
  /** an ordinary cell's glass, half size (m) */
  hx: 0, hy: 0,
  /** old city: blank-bay rhythm and pane kind (CITY_RHYTHM / CITY_PANE) */
  rhythm: 0 as CityRhythm, kind: 0 as CityPane,
  /** modern: building use and window scheme (MODERN_USE / MODERN_SCHEME) */
  type: 0 as ModernUse, scheme: 0 as ModernScheme, hl: 0,
  /** the picture roll and the building's first roll */
  hp: 0, hb: 0,
  /** this facade's own rolls: an entrance, a garage door */
  hf: 0, hg: 0,
};
/** paneIn's answer: the glass's half size and how far its middle is above the cell's (m); a loggia is a dark recess until its picture glazes it */
const pane = { hw: 0, hh: 0, oy: 0, loggia: false };

function readWall(corners: RawHouses, exaggeration: number, skin: SkinId, textured: boolean, doors: boolean, futureTextures = textured) {
  const { win, winSize, colors, normals, facade, style: own } = corners, start = corners.windowStart[0] & 255;
  const cols = wall.cols = win[0], cellW = wall.cellW = win[2], cellH = wall.cellH = win[3];
  const paneW = winSize[0], paneH = winSize[1];
  wall.rows = win[1];
  wall.u0 = facade[0]; wall.foot = winSize[2]; wall.footSlope = winSize[3];
  wall.bend = (corners.windowStart[0] >> 8) / GRADE_SCALE / cellH;
  wall.hump = exaggeration < 0.5 || start === ROWS_FROM_FOOT ? -1 : (start / HUMP_STEPS) ** 2;
  wall.textured = textured; wall.doors = doors;
  const flags = facade[2];
  wall.signed = !!(flags & SIGNED_ENTRY);
  wall.plan = Math.floor(flags / OPENING_PLAN);
  wall.tall = own[2];
  // Match the fixed local styles in the vertex shader, including southern.
  const oldTown = isCastleStyle(own[1]);
  if (oldTown) skin = 'original';
  const style = wall.style = isAirportStyle(own[1]) ? FUTURISTIC
    : skin === 'mixed' ? (own[0] < 0 ? -1 - own[0] : own[0]) as FacadeSkin : skin === 'southern' ? ORIGINAL : skins.indexOf(skin) as FacadeSkin;
  if (style === FUTURISTIC) {
    futureLayout(corners, futureTextures);
    return;
  }
  // a facade's own rolls: the building's colour shifted along the wall's normal (vColor + vNormal * 0.37)
  const nl = Math.hypot(normals[0], normals[1], normals[2]) || 1;
  const fr = colors[0] / 255 + normals[0] / nl * 0.37, fg = colors[1] / 255 + normals[1] / nl * 0.37;
  const fb = colors[2] / 255 + normals[2] / nl * 0.37;
  if (doors) {
    wall.hb = seeded(colors, 0);
    if (textured) { wall.hf = seeded3(fr, fg, fb, 8.1); wall.hg = oldTown ? 1 : seeded3(fr, fg, fb, 9.7); }
  }
  let hx = paneW * 0.5, hy = paneH * 0.5;
  if (style === ORIGINAL && wall.tall >= HIGH_RISE_HEIGHT) {
    hx = Math.min(paneW * 0.62, cellW * 0.41);
    hy = Math.min(paneH * 0.62, cellH * 0.39);
    if (textured) wall.hp = seeded(colors, 57.3);
  } else if (style === ORIGINAL) {
    const r = seeded(colors, 31.3), hr = seeded(colors, 17.9), hk = seeded(colors, 23.3);
    const arch: CityArch = oldTown ? CITY_ARCH.oldEuropean : r < 0.3 ? CITY_ARCH.stucco : r < 0.5 ? CITY_ARCH.italian : r < 0.7 ? CITY_ARCH.portuguese : r < 0.85 ? CITY_ARCH.southern : CITY_ARCH.oldEuropean;
    let kind: CityPane = arch === CITY_ARCH.italian ? CITY_PANE.framed : arch === CITY_ARCH.oldEuropean ? CITY_PANE.tall : CITY_PANE.plain;
    if (arch === CITY_ARCH.portuguese) kind = hk < 0.83 ? CITY_PANE.shutters : CITY_PANE.framed;
    if ((arch === CITY_ARCH.italian || arch === CITY_ARCH.stucco) && hk < 0.43) kind = CITY_PANE.shutters;
    if (!oldTown && hk > 0.88 && arch !== CITY_ARCH.stucco) kind = CITY_PANE.french;
    const rhythm = cityRhythm(arch === CITY_ARCH.stucco, hr, cols, cellW);
    if (rhythm === CITY_RHYTHM.everyOther) hx *= 1.3;
    if (kind === CITY_PANE.tall) { hx *= 0.75; hy *= 1.15; }
    if (arch === CITY_ARCH.southern) hx *= 1.25;
    hx = Math.min(hx, cellW * 0.42);
    hy = Math.min(hy, cellH * 0.42);
    wall.rhythm = rhythm; wall.kind = kind;
    if (skin === 'southern') {
      wall.kind = CITY_PANE.recessed;
      hx = Math.min(paneW * .5, cellW * .36);
      hy = Math.min(paneH * .5, cellH * .31);
    }
    if (textured) wall.hp = seeded(colors, 57.3);
  } else if (style === MODERN) {
    const r = seeded(colors, 51.7), hs = seeded(colors, 61.3);
    const type: ModernUse = r < 0.4 ? MODERN_USE.residential : r < 0.6 ? MODERN_USE.office : r < 0.75 ? MODERN_USE.commercial : r < 0.9 ? MODERN_USE.hotel : MODERN_USE.public;
    let scheme: ModernScheme = type === MODERN_USE.residential ? (hs < 0.4 ? MODERN_SCHEME.vertical : hs < 0.7 ? MODERN_SCHEME.pairs : hs < 0.9 ? MODERN_SCHEME.groups : MODERN_SCHEME.horizontal)
      : type === MODERN_USE.office ? (hs < 0.68 ? MODERN_SCHEME.ribbon : hs < 0.88 ? MODERN_SCHEME.horizontal : MODERN_SCHEME.pairs)
      : type === MODERN_USE.commercial ? (hs < 0.6 ? MODERN_SCHEME.horizontal : MODERN_SCHEME.pairs)
      : type === MODERN_USE.hotel ? (hs < 0.6 ? MODERN_SCHEME.vertical : MODERN_SCHEME.pairs)
      : MODERN_SCHEME.groups;
    // ribbons not on every facade of an office, and never on a short one
    if (scheme === MODERN_SCHEME.ribbon && (cols < 4 || seeded3(fr, fg, fb, 5.3) < 0.22)) scheme = MODERN_SCHEME.horizontal;
    if (scheme === MODERN_SCHEME.vertical) { hx *= type === MODERN_USE.residential ? 0.62 : 0.72; hy *= 1.12; }
    else if (scheme === MODERN_SCHEME.horizontal) { hx *= 1.45; hy *= 0.72; }
    // a ribbon: one pane a cell, edge to edge (the shader's overlaps its neighbours by 2 cm)
    else if (scheme === MODERN_SCHEME.ribbon) { hx = cellW * 0.5; hy = paneH * 0.4; }
    else if (scheme === MODERN_SCHEME.groups) hx *= 1.2;
    if (scheme !== MODERN_SCHEME.ribbon) hx = Math.min(hx, cellW * 0.45);
    hy = Math.min(hy, cellH * 0.44);
    wall.type = type; wall.scheme = scheme; wall.hl = seeded(colors, 67.9);
    if (textured) wall.hp = seeded(colors, 59.1);
  } else {
    // victorian: taller, narrower sash windows
    hx = paneW * 0.8 * 0.46;
    hy = paneH * 1.06 * 0.46;
    if (textured) wall.hp = seeded(colors, 61.7);
  }
  wall.hx = hx; wall.hy = hy;
}

/** The shader's firstRow: a column's lowest window row, the first above the ground there and any hump along the wall. */
function firstRow(column: number) {
  const hidden = Math.max(0, -wall.plan);
  if (wall.hump < 0) return hidden;
  // A crest can peak inside a bay. In a hollow either jamb can be uphill.
  const { cols, footSlope: slope } = wall;
  const rise = Math.max(0, wall.bend), middle = Math.floor(cols / 2) + .5;
  const peak = slope * middle < -rise ? 0 : slope * (cols - middle) > rise ? cols : middle;
  const sash = wall.style === ORIGINAL && wall.tall < HIGH_RISE_HEIGHT && wall.plan < DISPLAY.side && !wall.signed;
  const sill = sash ? .15 : wall.style === VICTORIAN ? .1 : 0;
  const edge = Math.min(column + 1, Math.max(column, peak));
  const high = wall.bend < 0 ? Math.max(pavement(column), pavement(column + 1)) : pavement(edge);
  const row = Math.ceil(high + wall.hump - sill);
  if (row >= 0 || hidden > 0 || (wall.plan >= DISPLAY.side && wall.plan !== DISPLAY.officeSide)) return Math.max(row, hidden);
  // Fit a full run, including the uphill reveal. A regular sash can
  // clear a low plinth. Full-height glazing needs the whole storey.
  // In a paired layout the third bay is masonry, not another window.
  const pair = sash && wall.rhythm === CITY_RHYTHM.skipThird;
  const run = basementBays(cols, wall.cellW, pair);
  if (wall.bend < 0) {
    // At most three complete runs contain this bay. Choose the lowest
    // of their uphill edges, including a run straddling the low point.
    let best = Infinity;
    for (let i = Math.max(0, column + 1 - run); i <= Math.min(column, cols - run); i++) {
      best = Math.min(best, Math.max(pavement(i), pavement(i + run)));
    }
    return Math.min(0, Math.ceil(best + wall.hump - sill));
  }
  const start = column < peak ? Math.max(0, column + 1 - run) : Math.min(column, cols - run);
  const end = Math.min(start + run, Math.max(start, peak));
  const uphill = wall.foot + (end - wall.u0) * slope + pavementBend(cols, end, rise);
  return Math.min(0, Math.ceil(uphill + wall.hump - sill));
}

function pavement(along: number) {
  return wall.foot + (along - wall.u0) * wall.footSlope + pavementBend(wall.cols, along, wall.bend);
}

/** The shader's doorColumn >= 0: a door stands on the ground at the foot of the column. */
function doorAt(column: number) {
  const { style, cols, cellH } = wall;
  if (wall.signed || wall.plan >= DISPLAY.side) {
    if (cols < 2) return false;
    if (wall.signed && column === Math.floor(cols / 2)) return true;
    const g = pavement(column + .5);
    const garage = wall.plan === DISPLAY.workshop && column === 0 && wall.cellW >= GARAGE_PITCH;
    return (garage || wall.plan >= DISPLAY.front && column === Math.floor(cols / 2))
      && g * cellH >= -2.2 && doorRoom(g, cellH, garage) >= 1.9;
  }
  if (cols < 3 || cols * wall.cellW < 6) return false;
  // All pictures are at least 1.9 m tall. A garage sits directly on the ground.
  const garage = style !== VICTORIAN && column === 0 && wall.cellW >= GARAGE_PITCH && wall.hg < 0.07 && wall.tall < 14;
  if (style === VICTORIAN) {
    if (wall.hf >= 0.48 || (column - Math.floor(cols * 0.5)) % 12 !== 0) return false;
  } else if (!garage && (wall.hf > 0.38 || column !== Math.floor(cols * 0.5))) return false;
  const g = pavement(column + .5);
  return g * cellH >= -2.2 && doorRoom(g, cellH, garage) >= 1.9;
}

/** The shader's fitOpening on `pane`: picture k's glass in its own shape, the whole picture inside the cell. */
function fit(k: number) {
  const pb = OPENINGS[k].pane, { cellW, cellH } = wall;
  let hy = pane.hh, hx = Math.min(Math.max(hy * GLASS_ASPECT[k], pane.hw * 0.7), pane.hw * 1.3);
  let picY = 2 * hy / (pb[3] - pb[1]);
  const reach = 1 + Math.abs(pb[0] + pb[2] - 1);
  const s = Math.min(1, 0.96 * cellW / (2 * hx * reach / (pb[2] - pb[0])), 0.96 * cellH / picY);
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
  if (balconyAt(wall.plan, style, cols, column, row)) {
    const pb = balconyLeaf.pane, height = Math.min(BALCONY_DOOR.height, cellH - BALCONY_DOOR.headroom);
    pane.hw = Math.min(cellW * BALCONY_DOOR.widthRatio, height * balconyLeaf.aspect) * (pb[2] - pb[0]) / 2;
    pane.hh = height * (pb[3] - pb[1]) / 2;
    pane.oy = BALCONY_DOOR.threshold + height * (1 - (pb[1] + pb[3]) / 2) - cellH / 2;
    return true;
  }
  const lobby = wall.signed && row === 0;
  if (lobby || wall.plan >= DISPLAY.side || style === ORIGINAL && wall.tall >= HIGH_RISE_HEIGHT) {
    if (row <= 0 || wall.plan === DISPLAY.officeSide) {
      const reception = wall.plan === DISPLAY.officeSide || wall.plan === DISPLAY.officeFront
        || lobby && wall.plan < DISPLAY.side && wall.tall < HIGH_RISE_HEIGHT;
      const h = reception
        ? Math.min(cellH - DOOR_HEADROOM, SHOP_DOOR_HEIGHT) : cellH;
      pane.hw = cellW * (reception ? .36 : .44); pane.hh = h * .36; pane.oy = h * .44 - cellH * .5;
      k = PIC.shopfront;
    } else k = hp < 0.33 ? PIC.modWide : hp < 0.66 ? PIC.curtain6 : PIC.modCharcoal;
  } else if (style === ORIGINAL) {
    const { rhythm, kind } = wall;
    if (rhythm === CITY_RHYTHM.everyOther && c % 2 !== 0 || rhythm === CITY_RHYTHM.skipThird && c % 3 === 2 || rhythm === CITY_RHYTHM.skipFourth && c % 4 === 3) return false;
    if (kind === CITY_PANE.recessed) return true;
    if (kind === CITY_PANE.french && row > 0) {
      // French window: from just above the floor to the usual head height
      const bottom = -cellH * 0.5 + 0.12;
      pane.oy = (pane.hh + bottom) * 0.5;
      pane.hh = (pane.hh - bottom) * 0.5;
    }
    // cityPicture
    k = kind === CITY_PANE.shutters ? (hp < 0.75 ? PIC.oldShutters : PIC.ptShutters) : kind === CITY_PANE.french ? (row > 0 ? PIC.french : PIC.oldCasement)
      : kind === CITY_PANE.tall ? (hp < 0.6 ? PIC.oldThree : PIC.cross) : kind === CITY_PANE.framed ? (hp < 0.6 ? PIC.oldEuro : PIC.cross)
      : hp < 0.3 ? PIC.oldCasement : hp < 0.55 ? PIC.cross : hp < 0.8 ? PIC.oldEuro : PIC.oldThree;
  } else if (style === MODERN) {
    const { type, scheme, hl } = wall;
    if (row === 0 && (type === MODERN_USE.commercial || type === MODERN_USE.office && hl < 0.5)) {
      // shops: one big shopfront per bay on the ground floor
      pane.hw = cellW * 0.44; pane.hh = cellH * 0.36; pane.oy = -cellH * 0.06;
      k = PIC.shopfront;
    } else if (type === MODERN_USE.residential && hl > 0.7 && row > 0 && scheme !== MODERN_SCHEME.ribbon && c % 3 === 1) {
      // a loggia instead of the window in some bays of a few residential houses
      pane.hw = cellW * 0.4; pane.hh = cellH * 0.38; pane.oy = -cellH * 0.06;
      pane.loggia = true;
      k = PIC.modBalcony;
    } else {
      if (scheme === MODERN_SCHEME.pairs && c % 3 === 2 || scheme === MODERN_SCHEME.groups && c % 4 >= 2
        && !(c === Math.floor((cols - 1) / 2) && c % 4 === 3)) return false;
      // modPicture (a ribbon's repeats along the wall: never fitted)
      if (scheme !== MODERN_SCHEME.ribbon) {
        const wide = pane.hw > pane.hh * 1.2;
        k = wide ? PIC.modWide : type === MODERN_USE.office || type === MODERN_USE.public ? (hp < 0.6 ? PIC.curtain6 : PIC.modCharcoal)
          : hp < 0.35 ? PIC.modMin : hp < 0.75 || row < 1 ? PIC.modCharcoal : PIC.modJuliet;
      }
    }
  } else {
    k = hp < 0.7 ? PIC.vicSash : PIC.vicArched;
  }
  if (wall.textured && k >= 0) fit(k);
  return true;
}

// The same centred, whole modules as the futuristic pass in facadeMaterial.
// Share the computation between point queries and enumerating the panes.
const run = { pitch: 0, count: 0, start: 0, reach: 0, middle: 0, half: 0, entrance: 0 };
function futureLayout({ colors, normals, facade }: RawHouses, textured: boolean) {
  const { cellH, cellW, cols } = wall;
  const kind = seeded(colors, 11.3), hb2 = seeded(colors, 3.7);
  const cuts = (facade[2] & (SIGNED_ENTRY - 1)) >> 2;
  const inset = (cuts & 63) * cellW / 128, rise = 1 - (cuts >> 6) / 128;
  let pitch = 0.95 + hb2 * 0.5, share = 0.32, middle = 0.6, half = 0.24;
  if (kind < 0.4) {
    const o = OPENINGS[PIC.futCurtain];
    pitch = textured ? rise * cellH * o.aspect / CURTAIN_PANES : 1.6 + Math.floor(hb2 * 2) * 0.55;
    share = 0.46;
    middle = textured ? 1 - (o.pane[1] + o.pane[3]) * 0.5 : 0.5;
    half = textured ? (o.pane[3] - o.pane[1]) * 0.5 : 0.46;
  } else if (kind < 0.7) {
    const split = 0.28 + hb2 * 0.12;
    const o = OPENINGS[PIC.ribbon];
    pitch = textured ? (0.92 - split) * rise * cellH * o.aspect / ((o.pane[3] - o.pane[1]) * RIBBON_PANES) : 1.4;
    share = textured ? 0.44 : 0.46;
    middle = (0.92 + split) * 0.5;
    half = (0.92 - split) * 0.5;
  } else if (textured) {
    const o = OPENINGS[PIC.curtain6];
    share *= o.pane[2] - o.pane[0];
    middle = 0.84 - 0.24 * (o.pane[1] + o.pane[3]);
    half = 0.24 * (o.pane[3] - o.pane[1]);
  }
  // A single narrow bay still fits one panel between the corner trims.
  const available = cols * cellW - 2 * inset;
  run.pitch = pitch = Math.min(pitch, available);
  run.count = Math.floor((available + 0.0001) / pitch);
  run.start = (cols * cellW - run.count * pitch) * 0.5;
  run.reach = pitch * share;
  run.middle = middle * rise;
  run.half = half * rise;
  run.entrance = 0;
  const span = 2 + run.count % 2;
  const fits = wall.signed || wall.plan >= DISPLAY.front ? cols >= 2 : cols >= 3 && cols * cellW >= 6;
  if (textured && wall.plan >= 0 && fits && run.count >= span) {
    const g = pavement(cols * .5);
    const nl = Math.hypot(normals[0], normals[1], normals[2]) || 1;
    const hf = seeded3(colors[0] / 255 + normals[0] / nl * 0.37, colors[1] / 255 + normals[1] / nl * 0.37,
      colors[2] / 255 + normals[2] / nl * 0.37, 8.1);
    const entry = wall.plan >= DISPLAY.side ? wall.plan >= DISPLAY.front : hf < 0.42;
    if (wall.signed || g * cellH >= -2.2 && (0.91 * rise - g) * cellH > 2.12 && entry) run.entrance = span;
  }
}

function futureFirstRow(i: number) {
  const a = run.start + i * run.pitch;
  const first = Math.floor((a + 0.001) / wall.cellW);
  const last = Math.floor((a + run.pitch - 0.001) / wall.cellW);
  const entry = Math.abs(2 * i + 1 - run.count) < run.entrance;
  return Math.max(firstRow(first), firstRow(last), entry ? 1 : -Infinity);
}

function futureGlass(u: number, v: number) {
  const along = u * wall.cellW - run.start;
  const i = Math.floor(along / run.pitch);
  return i >= 0 && i < run.count && Math.floor(v) >= futureFirstRow(i)
    && Math.abs(along - (i + 0.5) * run.pitch) < run.reach
    && Math.abs(fract(v) - run.middle) < run.half;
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
 * The worker records gridded quads as it emits them. Older chunks store a centre per
 * vertex and need a single scan to recover the first vertex of each gridded wall.
 */
const gridded = new WeakMap<object, Uint32Array>();
function griddedQuads(chunk: FacadeChunk) {
  if (chunk.wallQuads) return chunk.wallQuads;
  let quads = gridded.get(chunk);
  if (!quads) {
    const list: number[] = [];
    if ('win' in chunk) for (let vertex = 0; vertex + 3 < chunk.ground.length; vertex++) if (chunk.win[vertex * 4] >= 1) { list.push(vertex); vertex += 3; }
    gridded.set(chunk, quads = Uint32Array.from(list));
  }
  return quads;
}

const xOf = (chunk: FacadeChunk, i: number) => 'place' in chunk ? houseX(chunk.place, i) : chunk.positions[i * 3];
const zOf = (chunk: FacadeChunk, i: number) => 'place' in chunk ? houseZ(chunk.place, i) : chunk.positions[i * 3 + 2];
/** A vertex's height over the sea, the ground under it stretched as it is drawn. */
const heightOf = (chunk: FacadeChunk, i: number, exaggeration: number) => 'place' in chunk
  ? houseY(chunk.place, i) + houseGround(chunk.place, i) * exaggeration
  : chunk.positions[i * 3 + 1] + chunk.ground[i] * exaggeration;

/** Test the window area in the baked facade grid. Window pictures can add finer bars and frames. */
export function facadeGlassAt(chunk: FacadeChunk, x: number, z: number, altitude: number,
  normal: [number, number, number], exaggeration: number, metersScale: number, skin: SkinId, futureTextures = false): boolean {
  const tolerance = 0.25 / metersScale;
  for (const first of griddedQuads(chunk)) {
    const bottomA = heightOf(chunk, first, exaggeration), bottomB = heightOf(chunk, first + 1, exaggeration);
    const top = heightOf(chunk, first + 3, exaggeration);
    if (altitude > top || altitude < Math.min(bottomA, bottomB)) continue;
    const ax = xOf(chunk, first), az = zOf(chunk, first);
    const dx = xOf(chunk, first + 1) - ax, dz = zOf(chunk, first + 1) - az;
    const px = x - ax, pz = z - az, lengthSquared = dx * dx + dz * dz;
    if (lengthSquared === 0 || Math.abs(px * dz - pz * dx) > tolerance * Math.sqrt(lengthSquared)) continue;
    const along = (px * dx + pz * dz) / lengthSquared;
    if (along < 0 || along > 1) continue;
    if (altitude < bottomA + (bottomB - bottomA) * along || top <= Math.max(bottomA, bottomB)) continue;
    // Few walls get this far: only theirs are unpacked whole.
    const corners = readQuad(chunk, first), { normals, facade } = corners;
    if (normals[0] * normal[0] - normals[2] * normal[2] < 115) continue;
    const u = facade[0] + (facade[3] - facade[0]) * along;
    const v = facadeV(along, altitude, facade[1], facade[4], facade[10], bottomA, bottomB, top);
    // The textured curtain and ribbon pitches depend on the picture aspect.
    readWall(corners, exaggeration, skin, false, false, futureTextures);
    const column = Math.floor(u), row = Math.floor(v);
    if (u < 0 || u >= wall.cols || row < firstRow(column) || v >= wall.rows) continue;
    if (wall.style === FUTURISTIC) {
      if (futureGlass(u, v)) return true;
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
const found: FacadeWindow = { style: 0, x: 0, z: 0, y: 0, nx: 0, nz: 0, hw: 0, hh: 0 };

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
 * Every window the shader draws on the walls of the building whose centre (the tile-local one,
 * buildTile: its outer ring's centroid) is within `tolerance` of (cx, cz) on each axis: one pass
 * over the chunk's wall quads, nothing allocated. `visit` gets one FacadeWindow refilled for each
 * (copy what is kept); `keep`, if given, sees each wall quad first (its ends and outward unit
 * normal, tile units; its lower foot and its top, scene metres) and drops it by returning false. Neither may call back into this module.
 * Futuristic walls have no cells: one pane per glass panel over the window grid's extent (with
 * the pictures on, the panes of the curtain wall's and the ribbon's pictures).
 */
export function eachFacadeWindow(chunk: WindowChunk, cx: number, cz: number, tolerance: number, exaggeration: number,
  metersScale: number, skin: SkinId, textured: boolean, visit: (window: FacadeWindow) => void,
  keep?: (ax: number, az: number, bx: number, bz: number, nx: number, nz: number, foot: number, top: number) => boolean) {
  const { center } = chunk, quads = griddedQuads(chunk);
  for (let q = 0; q < quads.length; q++) {
    const first = quads[q], offset = (chunk.wallQuads ? q : first) * 2;
    if (Math.abs(center[offset] - cx) > tolerance || Math.abs(center[offset + 1] - cz) > tolerance) continue;
    const corners = readQuad(chunk, first), { positions, normals, facade, ground } = corners;
    const ax = positions[0], az = positions[2], dx = positions[3] - ax, dz = positions[5] - az;
    const length = Math.hypot(dx, dz), nl = Math.hypot(normals[0], normals[2]);
    const uA = facade[0], uB = facade[3], vA = facade[1], vB = facade[4], vT = facade[10];
    const footA = positions[1] + ground[0] * exaggeration, footB = positions[4] + ground[1] * exaggeration;
    const top = positions[10] + ground[3] * exaggeration;
    if (length === 0 || nl === 0 || uA === uB || vT <= Math.max(vA, vB) || top <= Math.max(footA, footB)) continue;
    const nx = normals[0] / nl, nz = normals[2] / nl;
    if (keep && !keep(ax, az, ax + dx, az + dz, nx, nz, Math.min(footA, footB), top)) continue;
    readWall(corners, exaggeration, skin, textured, true);
    const { cols, rows, cellW, cellH } = wall;
    quad.ax = ax; quad.az = az; quad.dx = dx; quad.dz = dz;
    quad.uA = uA; quad.uB = uB; quad.vA = vA; quad.vB = vB; quad.vT = vT;
    quad.footA = footA; quad.footB = footB; quad.top = top;
    // u is affine along the wall, a column cellW wide: the pane's width as the quad's true length draws it
    quad.stretch = length * metersScale / (Math.abs(uB - uA) * cellW);
    found.nx = nx; found.nz = nz; found.style = wall.style;
    // Half-open intervals assign each pane to one tile, even if a cut
    // passes through its centre. Both tiles draw their share of the glass.
    const lo = Math.max(Math.min(uA, uB), 0) - 1e-6, hi = Math.min(Math.max(uA, uB), cols) - 1e-6;
    const lowest = Math.floor(Math.min(vA, vB));
    if (wall.style === FUTURISTIC) {
      const from = lo * cellW, to = hi * cellW;
      for (let i = 0; i < run.count; i++) {
        const x = run.start + (i + 0.5) * run.pitch;
        if (x < from || x >= to) continue;
        for (let row = Math.max(futureFirstRow(i), lowest); row < rows; row++) {
          place(x / cellW, row + run.middle, run.reach, cellH * run.half, visit);
        }
      }
      continue;
    }
    for (let column = Math.max(0, Math.ceil(lo - 0.5)); column + 0.5 < hi && column < cols; column++) {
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
