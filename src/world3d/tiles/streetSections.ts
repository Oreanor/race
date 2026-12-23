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

/**
 * Whether a town lies round a street, settled for a whole section of it from one junction to the
 * next. Point by point the answer changed a fixed way from the last house, wherever that fell: in
 * the middle of a street or halfway round a roundabout. Sections go on over the edges of the tile,
 * where `settled` has to hold for SECTION metres more: that is all it takes for both tiles to
 * settle the edge alike.
 */
export function settledSections(own: readonly Street[], around: readonly Street[], extent: number, metres: number, settled: (x: number, y: number) => boolean) {
  const key = (q: XY) => q.x + ',' + q.y;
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
        const d = Math.hypot(c.x - line[i].x, c.y - line[i].y);
        if (d < best && (c.x === line[i].x || c.y === line[i].y)) { best = d; out[i] = c; }
      }
    }
    return out;
  }) });

  const arms = new Map<string, number>();
  for (const { lines } of streets) for (const line of lines) line.forEach((q, i) => {
    arms.set(key(q), (arms.get(key(q)) ?? 0) + +(i > 0) + +(i + 1 < line.length));
  });
  const pieces: Piece[] = [], meeting = new Map<string, Piece[]>();
  for (const { id, lines, walked } of streets) if (walked) for (const line of lines) {
    for (let i = 1, from = 0; i < line.length; i++) {
      if (i + 1 < line.length && arms.get(key(line[i])) === 2) continue;
      const piece: Piece = { id, pts: line.slice(from, i + 1), s: [], runs: [] };
      pieces.push(piece);
      for (const q of ends(piece.pts)) {
        const list = meeting.get(key(q));
        if (list) list.push(piece); else meeting.set(key(q), [piece]);
      }
      from = i;
    }
  }

  const placed = new Map<number, Piece[]>(), used = new Set<Piece>();
  for (const first of pieces) {
    if (used.has(first)) continue;
    used.add(first);
    const chain = [first];
    for (const forward of [true, false]) for (let piece = first; ;) {
      const end = piece.pts[forward ? piece.pts.length - 1 : 0], list = meeting.get(key(end))!;
      const next = arms.get(key(end)) === 2 && list.length === 2 ? list.find(o => !used.has(o)) : undefined;
      if (!next) break;
      used.add(next);
      if ((key(next.pts[0]) === key(end)) !== forward) next.pts.reverse();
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
    const dangling = (q: XY) => onEdge(q) && arms.get(key(q)) === 1;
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

  /** At a point beside street `id`. Undefined for a street without pavements. */
  return (id: number, x: number, y: number) => {
    const list = placed.get(id);
    if (!list) return undefined;
    if (list.every(p => p.runs.length === 1 && p.runs[0].on === list[0].runs[0].on)) return list[0].runs[0].on;
    let best = Infinity, runs = list[0].runs, s = 0;
    for (const p of list) for (let i = 1; i < p.pts.length; i++) {
      const a = p.pts[i - 1], dx = p.pts[i].x - a.x, dy = p.pts[i].y - a.y;
      const t = Math.min(1, Math.max(0, ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy || 1)));
      const d = (a.x + t * dx - x) ** 2 + (a.y + t * dy - y) ** 2;
      if (d < best) { best = d; runs = p.runs; s = p.s[i - 1] + t * (p.s[i] - p.s[i - 1]); }
    }
    return (runs.find(r => s <= r.to) ?? runs[runs.length - 1]).on;
  };
}
