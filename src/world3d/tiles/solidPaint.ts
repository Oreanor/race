import type { RoadPoint as Pt } from './roadNetwork.ts';

/** A point of a line and the height of the asphalt it lies on. */
export type LinePoint = { x: number; z: number; h: number };
/** The ends of one straight piece of a line: the middle and the half width across it. */
export type PaintEnd = LinePoint & { across: Pt };
type Tip = LinePoint & { line: number; end: 0 | 1; half: number; out: Pt };
type Line = { points: LinePoint[]; half: number; closed: boolean };
/** One straight piece of a line; `s`: how far along the line it begins. */
type Piece = { line: number; a: LinePoint; b: LinePoint; s: number; len: number };

/** A break this short (m) in a solid line is no junction: nothing can turn through it. */
const BREAK = 3;
/** The way round a corner (m): each line may go on this far to meet the other, or give up this much. A line
 * that turns by less than about 40 degrees has no corner there: a wide break in it is the mouth of a street. */
const CORNER = 2 * BREAK, TRIM = 1.5, NO_CORNER = -0.77;
/** Lines closer than this (m) are one, and stay one where they part by no more than EYE times as much
 * only to come together again. */
const ONE_LINE = 0.9, EYE = 1.8;
/** Where they part, each comes back to its own place by no more than this for each metre along it. */
const SWAY = 0.05;
/** A solid line shorter than this (m) from end to end borders nothing. A loose stub is not even joined to another. */
const SCRAP = 12, STUB = 1.5;
const TOUCH = 0.02;

/** Lay a line of any shape, mitred at every point. */
export function layLine({ points, half, closed }: Line, lay: (a: PaintEnd, b: PaintEnd) => void) {
  const count = points.length, ends: PaintEnd[] = [];
  for (let i = 0; i < count; i++) {
    const p = points[i], a = points[i - 1] ?? (closed ? points[count - 2] : undefined), b = points[i + 1] ?? (closed ? points[1] : undefined);
    const la = a ? Math.hypot(p.x - a.x, p.z - a.z) : 0, lb = b ? Math.hypot(b.x - p.x, b.z - p.z) : 0;
    const ux = la ? (p.x - a!.x) / la : (b!.x - p.x) / lb, uz = la ? (p.z - a!.z) / la : (b!.z - p.z) / lb;
    const vx = lb ? (b!.x - p.x) / lb : ux, vz = lb ? (b!.z - p.z) / lb : uz;
    // at a corner sharper than this the mitre would run away along the line
    const reach = half / Math.max(0.3, (1 + ux * vx + uz * vz) / (Math.hypot(ux + vx, uz + vz) || 1));
    const nx = -(uz + vz), nz = ux + vx, len = Math.hypot(nx, nz);
    ends.push({ ...p, across: len > 1e-6 ? [nx / len * reach, nz / len * reach] : [-uz * half, ux * half] });
  }
  for (let i = 1; i < count; i++) lay(ends[i - 1], ends[i]);
}

/** The solid lines of a tile. Roads give them in runs, cut by each deck and by every road that brushes
 * the stripe. Only when all are known can they be seen as a driver sees them: runs that go on in line are
 * one, two that meet at an angle share a corner, two side by side with no room between them are one line,
 * and a scrap is no line at all. Real openings (a side street, a crossing) are wider and stay. */
export class SolidPaint {
  private lines: Line[] = [];

  add(points: LinePoint[], half: number) {
    const kept = points.filter((p, i) => !i || Math.hypot(p.x - points[i - 1].x, p.z - points[i - 1].z) > 1e-9);
    if (kept.length > 1) this.lines.push({ points: kept, half, closed: false });
  }

  /** `inside`: whether a point is in this tile, away from the edge where the next one goes on. */
  paint(scale: number, inside: (p: LinePoint) => boolean, lay: (a: PaintEnd, b: PaintEnd) => void) {
    this.dropStubs(scale, inside);
    this.uncross(scale);
    this.join(scale, false);
    // A line that comes back from one neighbour can still nearly touch another.
    this.gather(this.gather(this.lines, ONE_LINE, scale), ONE_LINE / 3, scale);
    // Corners come last: two lines that ran out side by side are one by now, not a corner folded flat.
    this.join(scale, true);
    for (const line of this.lines) {
      let length = 0;
      for (let i = 1; i < line.points.length; i++) length += Math.hypot(line.points[i].x - line.points[i - 1].x, line.points[i].z - line.points[i - 1].z);
      if (length < SCRAP * scale && line.points.every(inside)) continue;
      layLine(line, lay);
    }
    this.lines.length = 0;
  }

  /** Where the lanes of two pieces of a road do not quite meet they leave a stub of their line between them. One
   * that goes on as no other line is nothing to draw a long line to, nor to pull it aside for. */
  private dropStubs(scale: number, inside: (p: LinePoint) => boolean) {
    const touch = TOUCH * scale, tips = new Map<string, number>(), cell = (v: number) => Math.floor(v / touch);
    for (const { points } of this.lines) for (const p of [points[0], points[points.length - 1]]) {
      const key = cell(p.x) + ',' + cell(p.z);
      tips.set(key, (tips.get(key) ?? 0) + 1);
    }
    const alone = (p: LinePoint) => {
      let near = 0;
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) near += tips.get((cell(p.x) + i) + ',' + (cell(p.z) + j)) ?? 0;
      return near === 1;
    };
    this.lines = this.lines.filter(({ points }) => {
      let length = 0;
      for (let i = 1; i < points.length; i++) length += Math.hypot(points[i].x - points[i - 1].x, points[i].z - points[i - 1].z);
      return length > STUB * scale || !points.every(inside) || !alone(points[0]) || !alone(points[points.length - 1]);
    });
  }

  /** Every piece of these lines under the cells it comes within `reach` of, and the length of each line. */
  private pieces(lines: Line[], cell: number, reach: number) {
    const cells = new Map<string, Piece[]>(), lengths: number[] = [];
    for (const [line, { points }] of lines.entries()) {
      let s = 0;
      for (let i = 1; i < points.length; i++) {
        const a = points[i - 1], b = points[i], len = Math.hypot(b.x - a.x, b.z - a.z), piece: Piece = { line, a, b, s, len };
        for (let x = Math.floor((Math.min(a.x, b.x) - reach) / cell); x <= Math.floor((Math.max(a.x, b.x) + reach) / cell); x++)
          for (let z = Math.floor((Math.min(a.z, b.z) - reach) / cell); z <= Math.floor((Math.max(a.z, b.z) + reach) / cell); z++) {
            const key = x + ',' + z, list = cells.get(key);
            if (list) list.push(piece); else cells.set(key, [piece]);
          }
        s += len;
      }
      lengths.push(s);
    }
    return { cells, lengths };
  }

  /** Each line runs on a little into the lanes that hide it, and the flatter the angle the farther past the
   * line of those lanes. A line that has crossed another just before its end, ends on it. */
  private uncross(scale: number) {
    const cell = 4 * scale, { cells } = this.pieces(this.lines, cell, 0), ends = this.lines.map(({ points }, line) => [false, true].map(last => {
      const from = last ? points.slice().reverse() : points;
      let kept: { left: number; at: LinePoint } | null = null;
      for (let i = 1, s = 0; i < from.length && s < CORNER * scale; i++) {
        const a = from[i - 1], b = from[i], dx = b.x - a.x, dz = b.z - a.z, len = Math.hypot(dx, dz), reach = Math.min(1, (CORNER * scale - s) / len);
        const met = new Set<Piece>();
        for (let t = 0; ; t += cell / 2 / len) {
          const u = Math.min(t, reach), x = Math.floor((a.x + dx * u) / cell), z = Math.floor((a.z + dz * u) / cell);
          for (let cx = x - 1; cx <= x + 1; cx++) for (let cz = z - 1; cz <= z + 1; cz++) for (const p of cells.get(cx + ',' + cz) ?? []) if (p.line !== line) met.add(p);
          if (t >= reach) break;
        }
        for (const p of met) {
          const ex = p.b.x - p.a.x, ez = p.b.z - p.a.z, det = dx * ez - dz * ex;
          if (Math.abs(det) < 1e-9 * len * p.len) continue;
          const t = ((p.a.x - a.x) * ez - (p.a.z - a.z) * ex) / det, u = ((p.a.x - a.x) * dz - (p.a.z - a.z) * dx) / det;
          if (t < 0 || t > reach || u < 0 || u > 1 || Math.abs(a.h + (b.h - a.h) * t - p.a.h - (p.b.h - p.a.h) * u) > 0.3) continue;
          const at = { x: a.x + dx * t, z: a.z + dz * t, h: a.h + (b.h - a.h) * t };
          if (!kept || s + len * t > kept.left) kept = { left: s + len * t, at };
        }
        s += len;
      }
      return kept;
    }));
    this.lines.forEach((line, i) => {
      for (const kept of ends[i]) {
        if (kept) for (let gone = 0; line.points.length > 1; ) {
          const [p, q] = line.points;
          line.points.shift();
          if ((gone += Math.hypot(q.x - p.x, q.z - p.z)) >= kept.left) { line.points.unshift(kept.at); break; }
        }
        line.points.reverse();
      }
    });
    this.lines = this.lines.filter(({ points }) => points.length > 1 && points.some(p => Math.hypot(p.x - points[0].x, p.z - points[0].z) > TOUCH * scale));
  }

  /** Close the short breaks: straight between ends that face each other, round the corner between two that meet. */
  private join(scale: number, corners: boolean) {
    const cell = CORNER * scale, straight = BREAK * scale, touch = TOUCH * scale, cells = new Map<string, Tip[]>();
    /** `at`: where they meet, `back`: how much of either line lies past that */
    const pairs: { a: Tip; b: Tip; d: number; at?: Pt; back?: Pt }[] = [];
    for (const [line, { points, half }] of this.lines.entries()) for (const end of [0, 1] as const) {
      const p = points[end ? points.length - 1 : 0], q = points[end ? points.length - 2 : 1], len = Math.hypot(p.x - q.x, p.z - q.z);
      const b: Tip = { ...p, line, end, half, out: [(p.x - q.x) / len, (p.z - q.z) / len] };
      const cx = Math.floor(b.x / cell), cz = Math.floor(b.z / cell);
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const a of cells.get((cx + i) + ',' + (cz + j)) ?? []) {
        if (a.half !== b.half || Math.abs(a.h - b.h) > 0.3) continue;
        const dx = b.x - a.x, dz = b.z - a.z, d = Math.hypot(dx, dz);
        if (d > cell) continue;
        const facing = a.out[0] * b.out[0] + a.out[1] * b.out[1];
        const middle: Pt = [(a.x + b.x) / 2, (a.z + b.z) / 2], ahead = a.out[0] * dx + a.out[1] * dz;
        if (d <= touch) {
          // two that come from the same side are the tip of an island: they only end together
          if (facing <= (corners ? 0.9 : -0.5)) pairs.push({ a, b, d, at: middle });
          continue;
        }
        if (d <= straight && ahead >= 0.8 * d && b.out[0] * dx + b.out[1] * dz <= -0.8 * d) {
          pairs.push({ a, b, d });
          continue;
        }
        if (!corners) continue;
        // One line, whose two runs have passed each other.
        if (facing <= -0.9 && ahead < 0 && ahead > -straight && Math.abs(a.out[0] * dz - a.out[1] * dx) < ONE_LINE * scale / 2) {
          pairs.push({ a, b, d, at: middle, back: [-ahead / 2, -ahead / 2] });
          continue;
        }
        if (facing <= NO_CORNER) continue;
        // Where both lines, carried on or cut back, meet: the tip of an island, the inside of a turn.
        const det = a.out[0] * b.out[1] - a.out[1] * b.out[0];
        if (Math.abs(det) < 0.05) continue;
        const u = (dx * b.out[1] - dz * b.out[0]) / det, v = (dx * a.out[1] - dz * a.out[0]) / det;
        if (Math.min(u, v) < -TRIM * scale || u + v > cell) continue;
        // A straight break comes first, then the corner with the shortest way round.
        pairs.push({ a, b, d: cell + Math.abs(u) + Math.abs(v), at: [a.x + a.out[0] * u, a.z + a.out[1] * u], back: [-u, -v] });
      }
      const key = cx + ',' + cz, list = cells.get(key);
      if (list) list.push(b); else cells.set(key, [b]);
    }
    /** the end each end goes on to, by way of which point and how much of this line lies past it */
    const next = new Map<string, { to: Tip; via: LinePoint[]; back: number }>(), name = (t: Pick<Tip, 'line' | 'end'>) => t.line + ',' + t.end;
    for (const { a, b, at, back } of pairs.sort((p, q) => p.d - q.d)) {
      if (next.has(name(a)) || next.has(name(b))) continue;
      const via = at ? [{ x: at[0], z: at[1], h: (a.h + b.h) / 2 }] : [];
      next.set(name(a), { to: b, via, back: back?.[0] ?? 0 });
      next.set(name(b), { to: a, via, back: back?.[1] ?? 0 });
    }
    /** The shared point stands for the end of a line and for all that lies past it. */
    const cut = (points: LinePoint[], { via, back }: { via: LinePoint[]; back: number }) => {
      if (!via.length) return;
      for (let gone = 0, end = points.pop()!; points.length > 1; end = points.pop()!) {
        gone += Math.hypot(end.x - points[points.length - 1].x, end.z - points[points.length - 1].z);
        if (gone >= back) break;
      }
    };
    const joined: Line[] = [], seen = new Set<number>();
    const follow = (start: number, end: 0 | 1) => {
      const out: LinePoint[] = [];
      let line = start, from = end;
      for (let first = true; ; first = false) {
        seen.add(line);
        // from its far end to the near one
        const all = this.lines[line].points, points = from ? all.slice() : all.slice().reverse();
        const back = next.get(name({ line, end: from })), on = next.get(name({ line, end: from ? 0 : 1 }));
        if (back && !first) cut(points, back);
        points.reverse();
        if (on) cut(points, on);
        out.push(...points, ...(on?.via ?? []));
        if (!on || on.to.line === start) {
          // round again: the first line begins at the shared point too
          if (on) { const head = out.splice(0).reverse(); cut(head, next.get(name({ line: start, end }))!); out.push(...head.reverse()); }
          return { points: out, closed: !!on };
        }
        line = on.to.line; from = on.to.end;
      }
    };
    for (const [line, { half }] of this.lines.entries()) {
      if (seen.has(line)) continue;
      // Begin at a loose end if the line has one.
      let start = line, end: 0 | 1 = 0;
      for (const walked = new Set([line]); ;) {
        const on = next.get(name({ line: start, end }));
        if (!on || walked.has(on.to.line)) break;
        start = on.to.line; end = on.to.end ? 0 : 1; walked.add(start);
      }
      const { points, closed } = follow(start, end);
      if (closed) points.push({ ...points[0] });
      const kept = points.filter((p, i) => !i || Math.hypot(p.x - points[i - 1].x, p.z - points[i - 1].z) > touch);
      if (kept.length > 1) joined.push({ points: kept, half, closed });
    }
    this.lines = joined;
  }

  /** Where the lanes of roads touch, all their lines run along the same strip of asphalt. Draw them together
   * into its middle: one line there, that parts in two as the roads do. Returns the lines it moved. */
  private gather(lines: Line[], within: number, scale: number) {
    const near = within * scale, reach = 2 * near, cell = 4 * scale, step = scale, apart = CORNER * scale;
    const { cells, lengths } = this.pieces(lines, cell, reach);
    /** the nearest point of every line running alongside */
    const beside = (own: Piece, x: number, z: number, h: number, s: number) => {
      const found: (LinePoint & { line: number; d: number })[] = [];
      const ux = (own.b.x - own.a.x) / own.len, uz = (own.b.z - own.a.z) / own.len;
      for (const p of cells.get(Math.floor(x / cell) + ',' + Math.floor(z / cell)) ?? []) {
        if (p === own) continue;
        const dx = p.b.x - p.a.x, dz = p.b.z - p.a.z, t = Math.max(0, Math.min(1, ((x - p.a.x) * dx + (z - p.a.z) * dz) / (p.len * p.len)));
        if (Math.abs(ux * dx + uz * dz) < 0.9 * p.len) continue;
        // not the same line a few metres on, nor round its own corner
        const gap = Math.abs(p.s + t * p.len - s);
        if (p.line === own.line && Math.min(gap, lines[own.line].closed ? lengths[own.line] - gap : Infinity) < apart) continue;
        const q = { x: p.a.x + dx * t, z: p.a.z + dz * t, h: p.a.h + (p.b.h - p.a.h) * t, line: p.line, d: 0 };
        if ((q.d = Math.hypot(q.x - x, q.z - z)) >= reach || Math.abs(q.h - h) >= 0.3) continue;
        const i = found.findIndex(v => v.line === p.line);
        if (i < 0) found.push(q); else if (q.d < found[i].d) found[i] = q;
      }
      return found;
    };
    /** to the middle of the `count` lines that run together here */
    type Move = { dx: number; dz: number; dh: number; count: number };
    type Sample = Move & { p: LinePoint; s: number; own: boolean; tight?: Move; loose?: Move };
    const moved = lines.map(({ points, closed }, line) => {
      const samples: Sample[] = [];
      let s = 0, pulled = false;
      for (let i = 1; i < points.length; i++) {
        const a = points[i - 1], b = points[i], len = Math.hypot(b.x - a.x, b.z - a.z);
        const own = cells.get(Math.floor(a.x / cell) + ',' + Math.floor(a.z / cell))!.find(p => p.a === a && p.line === line)!;
        const bits = Math.max(1, Math.ceil(len / step)), nx = (a.z - b.z) / len, nz = (b.x - a.x) / len;
        for (let n = i > 1 ? 1 : 0; n <= bits; n++) {
          const t = n / bits, p = { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, h: a.h + (b.h - a.h) * t };
          const sample: Sample = { p, s: s + len * t, own: n === 0 || n === bits, dx: 0, dz: 0, dh: 0, count: 1 };
          const others = beside(own, p.x, p.z, p.h, sample.s);
          if (others.length) {
            // All that lie across the road here with no gap between them, seen from any of them. Sideways
            // only: the end of a line draws no other along.
            const self = { aside: 0, h: p.h }, across = [self, ...others.map(q => ({ aside: (q.x - p.x) * nx + (q.z - p.z) * nz, h: q.h }))].sort((l, r) => l.aside - r.aside);
            const middle = (gap: number): Move | undefined => {
              let from = across.indexOf(self), to = from;
              while (from && across[from].aside - across[from - 1].aside < gap) from--;
              while (to + 1 < across.length && across[to + 1].aside - across[to].aside < gap) to++;
              if (from === to) return;
              const all = across.slice(from, to + 1), aside = all.reduce((sum, v) => sum + v.aside, 0) / all.length;
              return { dx: aside * nx, dz: aside * nz, dh: all.reduce((sum, v) => sum + v.h, 0) / all.length - p.h, count: all.length };
            };
            sample.tight = middle(near);
            sample.loose = sample.tight ?? middle(EYE * near);
            pulled ||= !!sample.tight;
          }
          samples.push(sample);
        }
        s += len;
      }
      if (!pulled) return;
      for (let i = 0, last = -1; i < samples.length; i++) {
        const { tight, loose } = samples[i];
        if (!loose) { last = -1; continue; }
        if (!tight) continue;
        // an eye between two places where they are one is closed
        for (let j = last < 0 ? i : last + 1; j <= i; j++) Object.assign(samples[j], samples[j].loose);
        last = i;
      }
      // Where one more line joins or one leaves, the middle jumps. The fewer lines on one side of that place
      // come to it gently, all alike: where they run together they lie on each other all the way.
      const joints = samples.flatMap((n, i) => i && n.count !== samples[i - 1].count ? [i] : []), most = (i: number) => Math.max(samples[i].count, samples[i - 1].count);
      const eased = samples.map(() => 0);
      for (const i of joints.sort((l, r) => most(r) - most(l))) {
        const back = samples[i].count > samples[i - 1].count, from = samples[back ? i : i - 1], first = back ? i - 1 : i, { count } = samples[first];
        const dx = from.dx - samples[first].dx, dz = from.dz - samples[first].dz, dh = from.dh - samples[first].dh, jump = Math.hypot(dx, dz);
        for (let j = first; samples[j]?.count === count; j += back ? -1 : 1) {
          const to = samples[j], left = jump - SWAY * Math.abs(to.s - from.s);
          if (left <= 0) break;
          if (left <= eased[j]) continue;
          eased[j] = left;
          to.dx += dx * left / jump; to.dz += dz * left / jump; to.dh += dh * left / jump;
        }
      }
      if (closed) samples[samples.length - 1] = samples[0];
      const still = (n?: Sample) => !n || !n.dx && !n.dz;
      return samples.filter((n, i) => n.own || !still(n) || !still(samples[i - 1]) || !still(samples[i + 1]))
        .map(({ p, dx, dz, dh }): LinePoint => ({ x: p.x + dx, z: p.z + dz, h: p.h + dh }));
    });
    return lines.filter((line, i) => {
      const points = moved[i];
      if (points) line.points = points;
      return !!points;
    });
  }
}
