import { PointIndex } from './plane.ts';

type XY = { x: number; y: number };
/** A road in tile units, cut at the edges of its tile. `walked`: it has pavements where there are houses. */
export type Street = { id: number; lines: XY[][]; walked: boolean };
/** What holds along a section from `from` to `to` (m). `open`: it goes on out of sight there. */
type Run = { from: number; to: number; on: boolean };
type Piece = { id: number; pts: XY[]; s: number[]; runs: Run[] };

/** A pavement begins and ends at a street corner. How far (m) from one the houses may end for that:
 * a longer stretch with or without houses is a change of its own, as at the edge of a village. */
export const SECTION = 100;
/** How often (m) to look at what stands round a street. */
const STEP = 10;
/** The two tiles cut one road this close (tile units) to each other. */
const SAME_CUT = 4;
/** A cell (tile units) of the grid that finds the leg of a street beside a point. */
const CELL = 64;

/** The legs of a street by the cells they cross. The map gives all the lanes of a quarter as one
 * street of thousands of legs, and every few metres of their pavements ask which leg they are at. */
function legsOf(pieces: readonly Piece[]) {
  const legs: { piece: Piece; i: number }[] = [], cells = new Map<number, number[]>();
  const key = (cx: number, cy: number) => cx * 65536 + cy, at = (v: number) => Math.floor(v / CELL);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const piece of pieces) for (let i = 1; i < piece.pts.length; i++) {
    const a = piece.pts[i - 1], b = piece.pts[i], n = legs.push({ piece, i }) - 1;
    const i0 = at(Math.min(a.x, b.x)), i1 = at(Math.max(a.x, b.x)), j0 = at(Math.min(a.y, b.y)), j1 = at(Math.max(a.y, b.y));
    for (let cx = i0; cx <= i1; cx++) for (let cy = j0; cy <= j1; cy++) {
      const list = cells.get(key(cx, cy));
      if (list) list.push(n); else cells.set(key(cx, cy), [n]);
    }
    x0 = Math.min(x0, i0); x1 = Math.max(x1, i1); y0 = Math.min(y0, j0); y1 = Math.max(y1, j1);
  }
  /** The runs of the nearest leg (the first of several as near), and how far along them the point is. */
  return (x: number, y: number) => {
    const cx = at(x), cy = at(y), last = Math.max(cx - x0, x1 - cx, cy - y0, y1 - cy);
    let best = Infinity, near = 0, along = 0;
    for (let ring = 0; ring <= last; ring++) {
      for (let u = -ring; u <= ring; u++) for (let v = -ring; v <= ring; v += ring && Math.abs(u) < ring ? 2 * ring : 1) {
        const list = cells.get(key(cx + u, cy + v));
        if (list) for (const n of list) {
          const { piece: { pts }, i } = legs[n], a = pts[i - 1], dx = pts[i].x - a.x, dy = pts[i].y - a.y;
          const t = Math.min(1, Math.max(0, ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy || 1)));
          const d = (a.x + t * dx - x) ** 2 + (a.y + t * dy - y) ** 2;
          if (d < best || d === best && n < near) { best = d; near = n; along = t; }
        }
      }
      // A leg that has not come up yet lies beyond the square of cells looked through.
      const clear = ring * CELL + Math.min(x - cx * CELL, (cx + 1) * CELL - x, y - cy * CELL, (cy + 1) * CELL - y);
      if (Math.sqrt(best) < clear - 1e-6) break;
    }
    const { piece: { runs, s }, i } = legs[near];
    return { runs, s: s[i - 1] + along * (s[i] - s[i - 1]) };
  };
}

/**
 * Whether a town lies round a street, settled for a whole section of it from one junction to the
 * next. Point by point the answer changed a fixed way from the last house, wherever that fell: in
 * the middle of a street or halfway round a roundabout. Sections go on over the edges of the tile,
 * where `settled` has to hold for SECTION metres more: that is all it takes for both tiles to
 * settle the edge alike.
 */
export function settledSections(own: readonly Street[], around: readonly Street[], extent: number, metres: number, settled: (x: number, y: number) => boolean) {
  const onEdge = (q: XY) => q.x === 0 || q.y === 0 || q.x === extent || q.y === extent;
  const streets = own.slice();
  // Give the neighbour's half of a cut road the very point where ours is cut.
  const cuts: XY[] = [], ends = (line: XY[]) => [line[0], line[line.length - 1]];
  for (const { lines } of streets) for (const line of lines) if (line.length > 1) cuts.push(...ends(line).filter(onEdge));
  for (const s of around) streets.push({ ...s, lines: s.lines.map(line => {
    const out = line.slice();
    for (const i of [0, line.length - 1]) {
      let best = SAME_CUT;
      for (const c of cuts) {
        if (c.x !== line[i].x && c.y !== line[i].y) continue;
        const d = Math.hypot(c.x - line[i].x, c.y - line[i].y);
        if (d < best) { best = d; out[i] = c; }
      }
    }
    return out;
  }) });

  // By the number of a place: how many arms of streets leave it, and the pieces that end there.
  const places = new PointIndex(), arms: number[] = [], pieces: Piece[] = [], meeting: Piece[][] = [];
  const place = (q: XY) => places.find(q.x, q.y);
  for (const { lines } of streets) for (const line of lines) line.forEach((q, i) => {
    const at = places.add(q.x, q.y);
    if (at === arms.length) { arms.push(0); meeting.push([]); }
    arms[at] += +(i > 0) + +(i + 1 < line.length);
  });
  for (const { id, lines, walked } of streets) if (walked) for (const line of lines) {
    for (let i = 1, from = 0; i < line.length; i++) {
      if (i + 1 < line.length && arms[place(line[i])] === 2) continue;
      const piece: Piece = { id, pts: line.slice(from, i + 1), s: [], runs: [] };
      pieces.push(piece);
      for (const q of ends(piece.pts)) meeting[place(q)].push(piece);
      from = i;
    }
  }

  const placed = new Map<number, Piece[]>(), used = new Set<Piece>();
  for (const first of pieces) {
    if (used.has(first)) continue;
    used.add(first);
    const chain = [first];
    for (const forward of [true, false]) for (let piece = first; ;) {
      const end = place(piece.pts[forward ? piece.pts.length - 1 : 0]), list = meeting[end];
      const next = arms[end] === 2 && list.length === 2 ? list.find(o => !used.has(o)) : undefined;
      if (!next) break;
      used.add(next);
      if ((place(next.pts[0]) === end) !== forward) next.pts.reverse();
      if (forward) chain.push(next); else chain.unshift(next);
      piece = next;
    }
    const runs: Run[] = [], line: { q: XY; s: number }[] = [{ q: chain[0].pts[0], s: 0 }];
    let s = 0;
    for (const piece of chain) {
      piece.runs = runs;
      piece.s = piece.pts.map((q, i) => {
        if (i) line.push({ q, s: s += Math.hypot(q.x - piece.pts[i - 1].x, q.y - piece.pts[i - 1].y) * metres });
        return s;
      });
      const list = placed.get(piece.id);
      if (list) list.push(piece); else placed.set(piece.id, [piece]);
    }
    let leg = 1;
    const at = (m: number) => {
      while (leg > 1 && line[leg - 1].s > m) leg--;
      while (leg + 1 < line.length && line[leg].s < m) leg++;
      const a = line[leg - 1], b = line[leg], t = b.s > a.s ? (m - a.s) / (b.s - a.s) : 0;
      return settled(a.q.x + (b.q.x - a.q.x) * t, a.q.y + (b.q.y - a.q.y) * t);
    };
    const steps = Math.max(1, Math.round(s / STEP));
    for (let i = 0; i < steps; i++) {
      const m = (i + 0.5) * s / steps, on = at(m), last = runs[runs.length - 1];
      if (last?.on === on) continue;
      // The very place, not the nearest step: two tiles take different steps to it.
      let low = m - s / steps, high = m;
      if (last) for (let n = 0; n < 8; n++) { const half = (low + high) / 2; if (at(half) === on) high = half; else low = half; }
      if (last) last.to = high;
      runs.push({ from: last ? high : 0, to: s, on });
    }
    // Cut off by an edge with nothing beyond: no telling how far the last run goes on.
    const dangling = (q: XY) => onEdge(q) && arms[place(q)] === 1;
    if (dangling(chain[0].pts[0])) runs[0].from = -SECTION;
    const last = chain[chain.length - 1].pts;
    if (dangling(last[last.length - 1])) runs[runs.length - 1].to += SECTION;
    // The shortest run gives way to those beside it, until each is long enough to stand.
    while (runs.length > 1) {
      let i = 0;
      runs.forEach((r, j) => { if (r.to - r.from < runs[i].to - runs[i].from) i = j; });
      if (runs[i].to - runs[i].from >= SECTION) break;
      const low = Math.max(0, i - 1), high = Math.min(runs.length - 1, i + 1);
      runs.splice(low, high - low + 1, { from: runs[low].from, to: runs[high].to, on: !runs[i].on });
    }
  }

  // Most streets have or lack a town all along: known for all of their verges at once.
  const whole = new Map<number, boolean>(), legs = new Map<number, ReturnType<typeof legsOf>>();
  for (const [id, list] of placed) if (list.every(p => p.runs.length === 1 && p.runs[0].on === list[0].runs[0].on)) whole.set(id, list[0].runs[0].on);

  /** At a point beside street `id`. Undefined for a street without pavements. */
  return (id: number, x: number, y: number) => {
    const all = whole.get(id);
    if (all !== undefined) return all;
    let nearest = legs.get(id);
    if (!nearest) {
      const list = placed.get(id);
      if (!list) return undefined;
      legs.set(id, nearest = legsOf(list));
    }
    const { runs, s } = nearest(x, y);
    return (runs.find(r => s <= r.to) ?? runs[runs.length - 1]).on;
  };
}
