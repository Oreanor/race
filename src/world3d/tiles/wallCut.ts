// Removes wall pieces that lie on top of another wall. OSM data is full of
// these: neighbours sharing a wall, an outline and its building:parts, slightly
// different vertices on the same line. Two coplanar walls flicker (z-fighting),
// so on every shared stretch only one survives: the taller one (or the first).
// A taller part standing on stilts (min_height) over a lower wall takes it from
// its base up: the lower wall keeps only the band beneath it. Two walls back to back
// reaching the same height (neighbours under one roof line) are both inside: neither
// is drawn, so no roof lip runs across the joined roofs.

import { hypot } from './hypot.ts';

export type CutWall = {
  ax: number; az: number; bx: number; bz: number;
  /** bottom and top of the wall, meters */
  y0: number; y1: number;
  /** tie-breaker: lower wins */
  order: number;
  /** outward normal (optional): two walls back to back at one height are inside a block */
  nx?: number; nz?: number;
};

/** `top`: the piece ends here (same units as y) instead of at its wall's top — a raised part takes over above */
export type WallPiece<T> = { wall: T; t0: number; t1: number; top?: number };

/** the walls are looked up by squares this wide (units of x and z) */
const CELL = 20;
/** a wall that comes into none of the squares this wide another stands in is no rival of it */
const SQUARE = 48;
/** walls this far off parallel (sine of the angle, ~10°) still count as one: facets of one curve */
const MAX_SKEW = 0.17;
/** back-to-back walls both go only when this parallel (~3°) and this close (share of the tolerance) */
const TWIN_SKEW = 0.05;
const TWIN_GAP = 0.3;
/** How far off a rival's plane into the open it still covers (share of the tolerance). */
const SLACK = 0.05;
/** a wall facing the same way this far in front of a rival still goes: closer, the two flicker */
const SAME_FACE = 0.25;
/** slivers of a wall under a centimetre are dropped */
const MIN_PIECE = 0.01;

/** A wall's numbers in `data` below: its ends, its run and how long it is, the way out of its house (NaN: not known), foot, top, order, box. */
const AX = 0, AZ = 1, BX = 2, BZ = 3, DX = 4, DZ = 5, LENGTH = 6, NX = 7, NZ = 8, Y0 = 9, Y1 = 10, ORDER = 11, WEST = 12, NORTH = 13, EAST = 14, SOUTH = 15, NUMBERS = 16;

/**
 * The walls' numbers, one wall after another, and the walls by square cells: those of cell c are
 * `items` from `starts[c]` to `starts[c + 1]`. Every wall is held against each one round it, and
 * read out of the walls themselves (large objects all over the memory) that was most of the time.
 */
function lineUp(walls: readonly CutWall[], margin: number) {
  const count = walls.length, data = new Float64Array(count * NUMBERS);
  let west = Infinity, north = Infinity, east = -Infinity, south = -Infinity;
  for (let i = 0; i < count; i++) {
    const w = walls[i], k = i * NUMBERS, known = w.nx != null && w.nz != null;
    const ax = w.ax, az = w.az, bx = w.bx, bz = w.bz;
    data[k + AX] = ax; data[k + AZ] = az; data[k + BX] = bx; data[k + BZ] = bz;
    data[k + DX] = bx - ax; data[k + DZ] = bz - az; data[k + LENGTH] = hypot(bx - ax, bz - az);
    data[k + NX] = known ? w.nx! : NaN; data[k + NZ] = known ? w.nz! : NaN;
    data[k + Y0] = w.y0; data[k + Y1] = w.y1; data[k + ORDER] = w.order;
    west = Math.min(west, data[k + WEST] = Math.min(ax, bx)); north = Math.min(north, data[k + NORTH] = Math.min(az, bz));
    east = Math.max(east, data[k + EAST] = Math.max(ax, bx)); south = Math.max(south, data[k + SOUTH] = Math.max(az, bz));
  }
  const cell = Math.max(CELL, (east - west) / 512, (south - north) / 512);
  const cols = count ? Math.floor((east - west) / cell) + 1 : 1, rows = count ? Math.floor((south - north) / cell) + 1 : 1;
  const starts = new Int32Array(cols * rows + 1);
  let items = new Int32Array(0);
  // every cell its box touches, grown by the margin: a rival a few cm across a cell
  // line (or past a corner the line between samples cut) is still found
  for (const filling of [false, true]) {
    for (let i = 0; i < count; i++) {
      const k = i * NUMBERS;
      const x0 = Math.max(0, Math.floor((data[k + WEST] - margin - west) / cell)), x1 = Math.min(cols - 1, Math.floor((data[k + EAST] + margin - west) / cell));
      const z0 = Math.max(0, Math.floor((data[k + NORTH] - margin - north) / cell)), z1 = Math.min(rows - 1, Math.floor((data[k + SOUTH] + margin - north) / cell));
      for (let cz = z0; cz <= z1; cz++) for (let cx = x0; cx <= x1; cx++) {
        const c = cz * cols + cx;
        if (filling) items[--starts[c]] = i; else starts[c]++;
      }
    }
    if (filling) break;
    // the end of each cell's stretch: filling it moves that back to its start
    for (let c = 1; c < starts.length; c++) starts[c] += starts[c - 1];
    items = new Int32Array(starts[cols * rows]);
  }
  return { data, starts, items, cols, rows, cell, west, north };
}

/**
 * Splits walls into the pieces that are not covered by a higher-priority wall on
 * the same line. `tolerance` is how far apart (in the same units as x/z) two walls
 * may be and still count as the same plane.
 */
export function cutCoveredWalls<T extends CutWall>(walls: T[], tolerance = 0.06): WallPiece<T>[] {
  // (twice the tolerance: what is farther off than that is so beyond any rounding)
  const near = tolerance * 2, { data, starts, items, cols, rows, cell, west, north } = lineUp(walls, near);
  const stamp = new Int32Array(walls.length).fill(-1);
  const out: WallPiece<T>[] = [];
  // Of the wall in hand: the walls that may cover it (where their numbers begin), how far to
  // either side of each and how far into the open it covers, the marks where a cover can begin
  // or end, and the parts it falls into: from, to and how high each may go.
  // (The lists stay from wall to wall, only their counts begin anew.)
  const rivals: number[] = [], reaches: number[] = [], insides: number[] = [], cuts: number[] = [];
  const from: number[] = [], to: number[] = [], caps: number[] = [];
  let found = 0, marks = 0, parts = 0;

  /** along rival r from its start, and across it: along its outward normal when known (positive: outside its house) */
  const along = (r: number, x: number, z: number) => ((x - data[r + AX]) * data[r + DX] + (z - data[r + AZ]) * data[r + DZ]) / data[r + LENGTH];
  const across = (r: number, known: boolean, x: number, z: number) => known
    ? (x - data[r + AX]) * data[r + NX] + (z - data[r + AZ]) * data[r + NZ]
    : (x - data[r + AX]) * (-data[r + DZ] / data[r + LENGTH]) + (z - data[r + AZ]) * (data[r + DX] / data[r + LENGTH]);

  const crossing = (f0: number, f1: number, c: number) => {
    if (Math.abs(f1 - f0) <= 1e-12) return;
    const t = (c - f0) / (f1 - f0);
    // Round-off at an endpoint must not split an uncut facade (t0=0, t1=1).
    if (!(t > 1e-9 && t < 1 - 1e-9)) return;
    let k = marks++;
    for (; cuts[k - 1] > t; k--) cuts[k] = cuts[k - 1];
    cuts[k] = t;
  };
  // Where along wall w the cover of rival r can begin or end: everything that decides it is
  // linear along the wall, so the stretches are cut exactly there (a cut rounded to a step
  // ran past a neighbour's corner and opened a slot into the hollow house beside it).
  const mark = (w: number, r: number, reach: number, inside: number) => {
    const ax = data[w + AX], az = data[w + AZ], bx = data[w + BX], bz = data[w + BZ], known = inside !== Infinity;
    const a0 = along(r, ax, az), a1 = along(r, bx, bz), c0 = across(r, known, ax, az), c1 = across(r, known, bx, bz);
    // Only the distance across the rival has a tolerance. Extending its
    // length stole 2 cm of the next street front even at a shared vertex.
    crossing(a0, a1, 0); crossing(a0, a1, data[r + LENGTH]);
    crossing(c0, c1, reach); crossing(c0, c1, -reach);
    if (known) crossing(c0, c1, inside);
  };

  /**
   * Notes the walls that may cover wall i (higher priority, covering its height, running along
   * it) and their marks, and says how many there are. One that stays farther off than the
   * tolerance covers nothing, and a street of parallel walls has a dozen of those to every one
   * that counts: they are left to a second look (`far`), for the one wall in ten that falls into
   * parts. Of two marks within a billionth the later one begins the next part, whosever it is, so
   * without theirs the last digits of its ends would be others.
   */
  const look = (i: number, far: boolean) => {
    const w = i * NUMBERS, len = data[w + LENGTH], ux = data[w + DX] / len, uz = data[w + DZ] / len;
    const nx = data[w + NX], nz = data[w + NZ], y0 = data[w + Y0], y1 = data[w + Y1], order = data[w + ORDER];
    let left = data[w + WEST], top = data[w + NORTH], right = data[w + EAST], bottom = data[w + SOUTH];
    const sx0 = Math.floor(left / SQUARE), sz0 = Math.floor(top / SQUARE), sx1 = Math.floor(right / SQUARE), sz1 = Math.floor(bottom / SQUARE);
    if (far) { left = sx0 * SQUARE; top = sz0 * SQUARE; right = (sx1 + 1) * SQUARE; bottom = (sz1 + 1) * SQUARE; }
    const x0 = Math.max(0, Math.floor((left - west) / cell)), x1 = Math.min(cols - 1, Math.floor((right - west) / cell));
    const z0 = Math.max(0, Math.floor((top - north) / cell)), z1 = Math.min(rows - 1, Math.floor((bottom - north) / cell));
    left -= near; top -= near; right += near; bottom += near;
    let met = 0;
    for (let cz = z0; cz <= z1; cz++) for (let cx = x0; cx <= x1; cx++) {
      for (let q = starts[cz * cols + cx], end = starts[cz * cols + cx + 1]; q < end; q++) {
        const j = items[q], o = j * NUMBERS;
        if (data[o + WEST] > right || data[o + EAST] < left || data[o + NORTH] > bottom || data[o + SOUTH] < top) continue;
        if (j === i || stamp[j] === i) continue;
        stamp[j] = i;
        const oy0 = data[o + Y0], oy1 = data[o + Y1];
        const beats = oy1 > y1 + 0.05 || (Math.abs(oy1 - y1) <= 0.05 && data[o + ORDER] < order);
        // it must reach this one's top; one starting higher takes the wall from its base up
        const lower = !beats || oy1 < y1 - 0.08 || oy0 >= y1 - 0.08;
        const turn = nx * data[o + NX] + nz * data[o + NZ], known = turn === turn;
        // back to back with this one, as high and as low: both are inside the block
        const paired = turn < -0.5 && Math.abs(oy1 - y1) <= 0.15 && Math.abs(oy0 - y0) <= 0.08;
        // (most pairs end here, before any of the geometry)
        if (lower && !paired) continue;
        const ol = data[o + LENGTH];
        const skew = ol < 1e-6 ? Infinity : Math.abs((data[o + DX] * uz - data[o + DZ] * ux) / ol);
        // … and truly one plane (a narrow wedge between two houses is not: dropping both
        // there would open a hole to the ground)
        const twin = paired && skew <= TWIN_SKEW;
        if (!twin && lower) continue;
        if (skew > MAX_SKEW) continue;
        if (Math.floor((data[o + WEST] - tolerance) / SQUARE) > sx1 || Math.floor((data[o + EAST] + tolerance) / SQUARE) < sx0
          || Math.floor((data[o + NORTH] - tolerance) / SQUARE) > sz1 || Math.floor((data[o + SOUTH] + tolerance) / SQUARE) < sz0) continue;
        // a twin (both walls go) covers only where they really touch
        const reach = twin && !beats ? tolerance * TWIN_GAP : tolerance;
        // Only a wall inside the rival's house (or on its face) is hidden by it. One standing
        // off it, in the gap between two houses, closes its own house: dropping it left a slot
        // into a hollow box. Facing the same way, a wall a hair in front still goes (the two
        // would flicker); back to back they never flicker, one of them always faces away.
        const inside = known ? tolerance * (turn > 0 ? SAME_FACE : SLACK) : Infinity;
        mark(w, o, reach, inside);
        met++;
        if (!far) { rivals[found] = o; reaches[found] = reach; insides[found++] = inside; }
      }
    }
    return met;
  };

  /** Parts wall w at the marks: each part as high as the rivals over it let it go (Infinity: all of it, -Infinity: none). */
  const part = (w: number) => {
    const ax = data[w + AX], az = data[w + AZ], dx = data[w + DX], dz = data[w + DZ], foot = data[w + Y0] + 0.08;
    parts = 0;
    for (let i = 0; i + 1 < marks; i++) {
      const t0 = cuts[i], t1 = cuts[i + 1];
      if (t1 - t0 < 1e-9) continue;
      const px = ax + dx * (t0 + t1) / 2, pz = az + dz * (t0 + t1) / 2;
      let cap = Infinity;
      for (let k = 0; k < found; k++) {
        const r = rivals[k], s = along(r, px, pz);
        if (s < 0 || s > data[r + LENGTH]) continue;
        const d = across(r, insides[k] !== Infinity, px, pz);
        if (Math.abs(d) > reaches[k] || d > insides[k]) continue;
        if (data[r + Y0] <= foot) { cap = -Infinity; break; } // covered top to bottom
        cap = Math.min(cap, data[r + Y0]);
      }
      // stretches with the same cap (a few cm apart is the same) are one part
      const last = parts - 1;
      if (parts && (caps[last] === cap || Math.abs(caps[last] - cap) < 0.05)) { to[last] = t1; continue; }
      from[parts] = t0; to[parts] = t1; caps[parts++] = cap;
    }
  };

  for (let i = 0; i < walls.length; i++) {
    const w = i * NUMBERS, len = data[w + LENGTH], wall = walls[i];
    if (len < 1e-6) continue;
    found = 0; cuts[0] = 0; cuts[1] = 1; marks = 2;
    const met = look(i, false);
    if (len <= MIN_PIECE) { // no piece of it is long enough: it stays only where nothing is about
      if (!met && !look(i, true)) out.push({ wall, t0: 0, t1: 1 });
      continue;
    }
    if (!met) { out.push({ wall, t0: 0, t1: 1 }); continue; }
    part(w);
    if (parts > 1) { look(i, true); part(w); }
    for (let k = 0; k < parts; k++) {
      const t0 = from[k], t1 = to[k], cap = caps[k];
      if (cap !== -Infinity && t1 - t0 > MIN_PIECE / len) out.push(cap === Infinity ? { wall, t0, t1 } : { wall, t0, t1, top: cap });
    }
  }
  return out;
}
