// Removes wall pieces that lie on top of another wall. OSM data is full of
// these: neighbours sharing a wall, an outline and its building:parts, slightly
// different vertices on the same line. Two coplanar walls flicker (z-fighting),
// so on every shared stretch only one survives: the taller one (or the first).
// A taller part standing on stilts (min_height) over a lower wall takes it from
// its base up: the lower wall keeps only the band beneath it. Two walls back to back
// reaching the same height (neighbours under one roof line) are both inside: neither
// is drawn, so no roof lip runs across the joined roofs.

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

const CELL = 48;
/** walls this far off parallel (sine of the angle, ~10°) still count as one: facets of one curve */
const MAX_SKEW = 0.17;
/** back-to-back walls both go only when this parallel (~3°) and this close (share of the tolerance) */
const TWIN_SKEW = 0.05;
const TWIN_GAP = 0.3;
/** How far off a rival's plane into the open it still covers (share of the tolerance). */
const SLACK = 0.05;
/** a wall facing the same way this far in front of a rival still goes: closer, the two flicker */
const SAME_FACE = 0.25;

/**
 * Splits walls into the pieces that are not covered by a higher-priority wall on
 * the same line. `tolerance` is how far apart (in the same units as x/z) two walls
 * may be and still count as the same plane.
 */
export function cutCoveredWalls<T extends CutWall>(walls: T[], tolerance = 0.06): WallPiece<T>[] {
  // (cells by a number, each wall's length worked out once, the walls already looked at by a
  // stamp: strings, a hypot a pair and a Set a wall were most of this function's time)
  const cellKey = (cx: number, cz: number) => (cx + 32768) * 65536 + (cz + 32768);
  const grid = new Map<number, number[]>();
  const lengths = new Float64Array(walls.length);
  const stamp = new Int32Array(walls.length).fill(-1);
  walls.forEach((w, i) => {
    lengths[i] = Math.hypot(w.bx - w.ax, w.bz - w.az);
    // every cell its box touches, grown by the tolerance: a rival a few cm across a cell
    // line (or past a corner the line between samples cut) is still found
    const x0 = Math.floor((Math.min(w.ax, w.bx) - tolerance) / CELL), x1 = Math.floor((Math.max(w.ax, w.bx) + tolerance) / CELL);
    const z0 = Math.floor((Math.min(w.az, w.bz) - tolerance) / CELL), z1 = Math.floor((Math.max(w.az, w.bz) + tolerance) / CELL);
    for (let cx = x0; cx <= x1; cx++) for (let cz = z0; cz <= z1; cz++) {
      const key = cellKey(cx, cz);
      const list = grid.get(key);
      if (list) list.push(i); else grid.set(key, [i]);
    }
  });

  const beats = (a: T, b: T) => a.y1 > b.y1 + 0.05 || (Math.abs(a.y1 - b.y1) <= 0.05 && a.order < b.order);
  const out: WallPiece<T>[] = [];
  walls.forEach((w, i) => {
    const dx = w.bx - w.ax, dz = w.bz - w.az;
    const len = lengths[i];
    if (len < 1e-6) return;
    const ux = dx / len, uz = dz / len;
    // the walls that may cover this one: higher priority, covering its height, running along it
    const rivals: { wall: T; twin: boolean }[] = [];
    const x0 = Math.floor(Math.min(w.ax, w.bx) / CELL), x1 = Math.floor(Math.max(w.ax, w.bx) / CELL);
    const z0 = Math.floor(Math.min(w.az, w.bz) / CELL), z1 = Math.floor(Math.max(w.az, w.bz) / CELL);
    for (let cx = x0; cx <= x1; cx++) for (let cz = z0; cz <= z1; cz++) {
      const cell = grid.get(cellKey(cx, cz));
      if (!cell) continue;
      for (const j of cell) {
        if (j === i || stamp[j] === i) continue;
        stamp[j] = i;
        const o = walls[j];
        // it must reach this one's top; one starting higher takes the wall from its base up
        const lower = !beats(o, w) || o.y1 < w.y1 - 0.08 || o.y0 >= w.y1 - 0.08;
        // back to back with this one, as high and as low: both are inside the block
        const paired = w.nx != null && o.nx != null && w.nx * o.nx + (w.nz ?? 0) * (o.nz ?? 0) < -0.5
          && Math.abs(o.y1 - w.y1) <= 0.15 && Math.abs(o.y0 - w.y0) <= 0.08;
        // (most pairs end here, before any of the geometry)
        if (lower && !paired) continue;
        const ol = lengths[j];
        const skew = ol < 1e-6 ? Infinity : Math.abs(((o.bx - o.ax) * uz - (o.bz - o.az) * ux) / ol);
        // … and truly one plane (a narrow wedge between two houses is not: dropping both
        // there would open a hole to the ground)
        const twin = paired && skew <= TWIN_SKEW;
        if (!twin && lower) continue;
        if (skew > MAX_SKEW) continue;
        rivals.push({ wall: o, twin });
      }
    }
    if (!rivals.length) { out.push({ wall: w, t0: 0, t1: 1 }); return; }
    // Where along this wall a rival's cover can begin or end: everything that decides it is
    // linear along the wall, so the stretches are cut exactly there (a cut rounded to a step
    // ran past a neighbour's corner and opened a slot into the hollow house beside it).
    const slack = tolerance * SLACK;
    const cuts = [0, 1];
    const crossing = (f0: number, f1: number, c: number) => {
      if (Math.abs(f1 - f0) <= 1e-12) return;
      const t = (c - f0) / (f1 - f0);
      // Round-off at an endpoint must not split an uncut facade (t0=0, t1=1).
      if (t > 1e-9 && t < 1 - 1e-9) cuts.push(t);
    };
    const frames = rivals.map(({ wall: o, twin }) => {
      const ox = o.bx - o.ax, oz = o.bz - o.az, ol = Math.hypot(ox, oz);
      // across the rival: along its outward normal when known (positive: outside its house)
      const known = o.nx != null && o.nz != null && w.nx != null && w.nz != null;
      const px = known ? o.nx! : -oz / ol, pz = known ? o.nz! : ox / ol;
      const along = (x: number, z: number) => ((x - o.ax) * ox + (z - o.az) * oz) / ol;
      const across = (x: number, z: number) => (x - o.ax) * px + (z - o.az) * pz;
      // a twin (both walls go) only where they really touch
      const reach = twin && !beats(o, w) ? tolerance * TWIN_GAP : tolerance;
      // Only a wall inside the rival's house (or on its face) is hidden by it. One standing
      // off it, in the gap between two houses, closes its own house: dropping it left a slot
      // into a hollow box. Facing the same way, a wall a hair in front still goes (the two
      // would flicker); back to back they never flicker, one of them always faces away.
      const facing = known && w.nx! * o.nx! + w.nz! * o.nz! > 0;
      const inside = known ? (facing ? tolerance * SAME_FACE : slack) : Infinity;
      const a0 = along(w.ax, w.az), a1 = along(w.bx, w.bz);
      const c0 = across(w.ax, w.az), c1 = across(w.bx, w.bz);
      // Only the distance across the rival has a tolerance. Extending its
      // length stole 2 cm of the next street front even at a shared vertex.
      crossing(a0, a1, 0); crossing(a0, a1, ol);
      crossing(c0, c1, reach); crossing(c0, c1, -reach);
      if (inside !== Infinity) crossing(c0, c1, inside);
      return { o, ol, along, across, reach, inside };
    });
    const marks = cuts.sort((p, q) => p - q);
    // per stretch: how high this wall may still go (Infinity: all of it, -Infinity: none)
    const stretches: { t0: number; t1: number; cap: number }[] = [];
    for (let i = 0; i + 1 < marks.length; i++) {
      const t0 = marks[i], t1 = marks[i + 1];
      if (t1 - t0 < 1e-9) continue;
      const px = w.ax + dx * (t0 + t1) / 2, pz = w.az + dz * (t0 + t1) / 2;
      let cap = Infinity;
      for (const { o, ol, along, across, reach, inside } of frames) {
        const s = along(px, pz);
        if (s < 0 || s > ol) continue;
        const d = across(px, pz);
        if (Math.abs(d) > reach || d > inside) continue;
        if (o.y0 <= w.y0 + 0.08) { cap = -Infinity; break; } // covered top to bottom
        cap = Math.min(cap, o.y0);
      }
      const last = stretches[stretches.length - 1];
      // stretches with the same cap (a few cm apart is the same) are one piece
      if (last && (last.cap === cap || Math.abs(last.cap - cap) < 0.05)) last.t1 = t1;
      else stretches.push({ t0, t1, cap });
    }
    const minPiece = 0.01 / len; // drop slivers under a centimetre
    for (const { t0, t1, cap } of stretches) {
      if (cap !== -Infinity && t1 - t0 > minPiece) out.push(cap === Infinity ? { wall: w, t0, t1 } : { wall: w, t0, t1, top: cap });
    }
  });
  return out;
}
