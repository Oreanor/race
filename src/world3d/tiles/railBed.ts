import type { RoadPoint as Pt } from './roadNetwork.ts';
import { RAIL_PAIR_WIDTH } from './roadNetwork.ts';

export type TrackSection = { x: number; z: number; normal: Pt; v: number; h?: number };
export type RailPiece = { a: TrackSection; b: TrackSection; half: number };
type Piece = RailPiece & { cuts: [number, number][] };
type Draw = (a: TrackSection, b: TrackSection, half: number, y: number, left: number, right: number) => void;

function sample({ a, b }: RailPiece, t: number): TrackSection {
  const mix = (x: number, y: number) => x + (y - x) * t;
  return {
    x: mix(a.x, b.x), z: mix(a.z, b.z), v: mix(a.v, b.v),
    normal: [mix(a.normal[0], b.normal[0]), mix(a.normal[1], b.normal[1])]
  };
}

function edge(p: TrackSection, width: number): Pt {
  return [p.x + p.normal[0] * width, p.z + p.normal[1] * width];
}

/** Span any two changing boundaries using the existing track texture. */
function between(a: Pt, b: Pt, v: number): TrackSection {
  return { x: (a[0] + b[0]) / 2, z: (a[1] + b[1]) / 2, normal: [(a[0] - b[0]) / 2, (a[1] - b[1]) / 2], v };
}

/** Pair by geometry, independently of feature IDs, direction and extra
 * vertices in one line. Each pair owns just its common run along the rails. */
export function railBed(pieces: RailPiece[], scale: number, emit: Draw,
  seats: (a: TrackSection, b: TrackSection, half: number) => void) {
  const draw: Draw = (a, b, half, y, l, r) => {
    // Both sides of a turnout and both digitising directions face up.
    const dx = b.x - a.x, dz = b.z - a.z;
    if (dx * (a.normal[1] + b.normal[1]) < dz * (a.normal[0] + b.normal[0])) emit(b, a, half, y, l, r);
    else emit(a, b, half, y, l, r);
  };
  const size = 16 * scale, cells = new Map<number, Piece[]>();
  const all: Piece[] = pieces.map(p => ({ ...p, cuts: [] }));
  const pair = (p: Piece, q: Piece) => {
    const dx = p.b.x - p.a.x, dz = p.b.z - p.a.z, length = Math.hypot(dx, dz);
    const ex = q.b.x - q.a.x, ez = q.b.z - q.a.z;
    const dot = dx * ex + dz * ez;
    if (Math.abs(dot) < 0.94 * length * Math.hypot(ex, ez)) return;
    const dir = Math.sign(dot), ux = dx / length, uz = dz / length;
    const start = (q.a.x - p.a.x) * ux + (q.a.z - p.a.z) * uz, run = dot / length;
    const lo = Math.max(0, Math.min(start, start + run)), hi = Math.min(length, Math.max(start, start + run));
    if (hi - lo < 1e-5) return;
    const offset = (u: number) => {
      const t = (u - start) / run;
      return (q.a.z + t * ez - p.a.z) * ux - (q.a.x + t * ex - p.a.x) * uz;
    };
    const d0 = offset(lo), d1 = offset(hi), max = RAIL_PAIR_WIDTH * scale, width = p.half + q.half;
    const cuts = [lo, hi];
    for (const d of [-max, -width, 0, width, max]) if ((d0 - d) * (d1 - d) < 0) cuts.push(lo + (hi - lo) * (d - d0) / (d1 - d0));
    cuts.sort((a, b) => a - b);
    for (let j = 1; j < cuts.length; j++) {
      const u = cuts[j - 1], v = cuts[j], d = offset((u + v) / 2);
      if (Math.abs(d) > max || v - u < 1e-5) continue;
      const side = d < 0 ? -1 : 1;
      const p0 = u / length, p1 = v / length, q0 = (u - start) / run, q1 = (v - start) / run;
      const a = sample(p, p0), b = sample(p, p1), c = sample(q, q0), e = sample(q, q1);
      const span = (w: number, y: number, l: number, r: number) => {
        const strip = (m: TrackSection, n: TrackSection) =>
          between(edge(m, side * p.half * w), edge(n, -dir * side * q.half * w), m.v);
        draw(strip(a, c), strip(b, e), 1, y, l, r);
      };
      if (Math.abs(d) >= width) {
        // Only gravel in the space between tracks. A slight underlap
        // covers the mitres on curves, below the tops of the sleepers.
        span(0.9, 0.053, 0.83, 0.99);
        continue;
      }
      const qa = Math.min(q0, q1), qb = Math.max(q0, q1);
      if (p.cuts.some(([x, y]) => x < p1 - 1e-6 && y > p0 + 1e-6) ||
        q.cuts.some(([x, y]) => x < qb - 1e-6 && y > qa + 1e-6)) continue;
      p.cuts.push([p0, p1]);
      q.cuts.push([qa, qb]);
      // Long turnout sleepers have a single phase across all four rails.
      // Keep the outside shoulders at their normal width. The rail seats
      // are drawn on the actual gauge rather than stretched with the ties.
      const shoulder = (m: TrackSection, sign: number, half: number, phase: number) =>
        between(edge(m, sign * half), edge(m, sign * half * 0.6), phase);
      draw(shoulder(a, -side, p.half, a.v), shoulder(b, -side, p.half, b.v), 1, 0.06, 1, 0.6);
      draw(shoulder(c, dir * side, q.half, a.v), shoulder(e, dir * side, q.half, b.v), 1, 0.06, 1, 0.6);
      span(-0.6, 0.06, 0.25, -0.25);
      seats(a, b, p.half);
      if (dir > 0) seats(c, e, q.half);
      else seats(e, c, q.half);
    }
  };
  for (const p of all) {
    const near = new Set<Piece>(), keys = new Set<number>();
    const steps = Math.ceil(Math.hypot(p.b.x - p.a.x, p.b.z - p.a.z) / size);
    for (let i = 0; i <= steps; i++) {
      const x = Math.floor((p.a.x + (p.b.x - p.a.x) * i / steps) / size);
      const z = Math.floor((p.a.z + (p.b.z - p.a.z) * i / steps) / size);
      const key = x * 65536 + z;
      if (keys.has(key)) continue;
      keys.add(key);
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
        for (const q of cells.get(key + a * 65536 + b) ?? []) near.add(q);
      }
    }
    for (const q of near) pair(p, q);
    for (const key of keys) {
      const list = cells.get(key);
      if (list) list.push(p); else cells.set(key, [p]);
    }
  }
  for (const piece of all) {
    let t = 0;
    for (const [a, b] of piece.cuts.sort((p, q) => p[0] - q[0])) {
      if (a > t + 1e-6) draw(sample(piece, t), sample(piece, a), piece.half, 0.06, 1, -1);
      t = Math.max(t, b);
    }
    if (t < 1 - 1e-6) draw(t ? sample(piece, t) : piece.a, piece.b, piece.half, 0.06, 1, -1);
  }
}
