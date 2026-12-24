import type { RoadWay, RoadXY } from './roadNetwork.ts';

/** A curve starts this far (m) before the mapped vertex at most, and this many tile units: a third of
 * the strip two tiles both hold, so each of them sees the same arms and draws the same curve. */
const REACH = 8, REACH_UNITS = 20;
/** One piece of a curve turns by about this much. */
const PIECE = 8 * Math.PI / 180;
/** A turn no larger than that is as smooth as our curves already, one above the other a hairpin that keeps its point. */
const STRAIGHT = Math.cos(PIECE), HAIRPIN = Math.cos(110 * Math.PI / 180);

type Arm = { line: RoadXY[]; i: number; way: RoadWay; to: RoadXY };
type Bend = { from: Arm; to: Arm; curve: RoadXY[]; middle: RoadXY };
const key = (q: RoadXY) => q.x + ',' + q.y;

/** The two arms a road runs through a point by: the straightest pair. Being one line on the map, or of one
 * class, decides between pairs that are about as straight: the map cuts a road at every bridge and every side
 * street, and draws the turn into a side street in one line. */
function through(arms: Arm[]): [Arm, Arm] | null {
  const width = (a: Arm) => a.way.half ?? 0;
  let best: [Arm, Arm] | null = null, score = -Infinity;
  for (let n = 0; n < arms.length; n++) for (let m = n + 1; m < arms.length; m++) {
    const a = arms[n], b = arms[m], one = a.line === b.line && a.i === b.i;
    const q = a.line[a.i], ux = q.x - a.to.x, uy = q.y - a.to.y, vx = b.to.x - q.x, vy = b.to.y - q.y;
    const cos = (ux * vx + uy * vy) / (Math.hypot(ux, uy) * Math.hypot(vx, vy) || 1);
    const s = cos + (one ? 0.2 : a.way.cls === b.way.cls && !!a.way.ramp === !!b.way.ramp ? 0.1 : 0) + Math.min(width(a), width(b)) / 100;
    if (s > score) { score = s; best = [a, b]; }
  }
  return best;
}

/** An end this close (tile units) to another road lies on it: the map rounds every point to a unit, and
 * drops the points of a straight road, also those a side street ends at. */
const SIDE = 1.5;

/**
 * A side street the map ends on the middle of another road's straight has no point in common with it. Give
 * the other road one there, so that the two make a junction like any other.
 */
export function joinSides(ways: Map<number, RoadWay>) {
  type Piece = { line: RoadXY[]; i: number; way: RoadWay };
  const cell = 64, cells = new Map<number, Piece[]>(), uses = new Map<string, number>();
  const at = (x: number, y: number) => Math.floor(x / cell) * 65536 + Math.floor(y / cell);
  const roads = [...ways.values()].filter(way => !way.foot && !way.rail);
  for (const way of roads) for (const line of way.lines) line.forEach((q, i) => {
    uses.set(key(q), (uses.get(key(q)) ?? 0) + 1);
    const p = line[i - 1];
    if (!p) return;
    for (let x = Math.floor((Math.min(p.x, q.x) - SIDE) / cell); x <= Math.floor((Math.max(p.x, q.x) + SIDE) / cell); x++)
      for (let y = Math.floor((Math.min(p.y, q.y) - SIDE) / cell); y <= Math.floor((Math.max(p.y, q.y) + SIDE) / cell); y++) {
        const k = x * 65536 + y, list = cells.get(k);
        if (list) list.push({ line, i, way }); else cells.set(k, [{ line, i, way }]);
      }
  });
  const added = new Map<RoadXY[], { i: number; t: number; q: RoadXY }[]>();
  for (const way of roads) for (const line of way.lines) for (const n of [0, line.length - 1]) {
    const q = line[n];
    if (uses.get(key(q))! > 1) continue;
    let best: { piece: Piece; t: number; d: number } | undefined;
    for (const piece of cells.get(at(q.x, q.y)) ?? []) {
      if (piece.line === line || piece.way.bridge !== way.bridge || piece.way.level !== way.level || !!piece.way.underpass !== !!way.underpass) continue;
      const a = piece.line[piece.i - 1], b = piece.line[piece.i], dx = b.x - a.x, dy = b.y - a.y, l = dx * dx + dy * dy;
      const t = l && ((q.x - a.x) * dx + (q.y - a.y) * dy) / l, d = Math.hypot(q.x - a.x - t * dx, q.y - a.y - t * dy);
      if (t > 0 && t < 1 && d <= SIDE && d < (best?.d ?? Infinity)) best = { piece, t, d };
    }
    if (!best) continue;
    const { piece: { line: other, i }, t } = best, list = added.get(other);
    if (list) list.push({ i, t, q }); else added.set(other, [{ i, t, q }]);
  }
  for (const [line, points] of added) {
    points.sort((a, b) => b.i - a.i || b.t - a.t);
    // The through road stays straight, the end moves onto it: both then have one and the same point.
    // Several streets can end on one straight, so find all the points before the first cuts it.
    const feet = points.map(({ i, t }) => ({ x: line[i - 1].x + (line[i].x - line[i - 1].x) * t, y: line[i - 1].y + (line[i].y - line[i - 1].y) * t }));
    points.forEach(({ i, q }, n) => {
      Object.assign(q, feet[n]);
      line.splice(i, 0, feet[n]);
    });
  }
}

/**
 * The map draws a road as straight pieces from point to point. Lay every bend as a curve, before anything
 * is built on the road: its asphalt, lines, kerbs and guards, the bridge under it and the ground road it
 * goes on as all follow the one axis. A point several roads share moves to the middle of the curve with
 * all of them, so they still meet. Rails have curves of their own, paths stay as they are; a point one of
 * those or a tunnel (`fixed`) shares with a road stays put.
 */
export function roundBends(ways: Map<number, RoadWay>, fixed: Set<string>, metres: (y: number) => number) {
  const arms = new Map<string, Arm[]>();
  for (const way of ways.values()) for (const line of way.lines) for (let i = 0; i < line.length; i++) {
    if (way.rail) { fixed.add(key(line[i])); continue; }
    if (way.foot) continue;
    const k = key(line[i]);
    let list = arms.get(k);
    if (!list) arms.set(k, list = []);
    for (const j of [i - 1, i + 1]) if (line[j] && (line[j].x !== line[i].x || line[j].y !== line[i].y)) list.push({ line, i, way, to: line[j] });
  }
  const bends = new Map<string, Bend>();
  for (const [k, list] of arms) {
    const pair = list.length < 2 || fixed.has(k) ? null : through(list);
    if (!pair) continue;
    const [from, to] = pair, q = from.line[from.i];
    const ux = q.x - from.to.x, uy = q.y - from.to.y, vx = to.to.x - q.x, vy = to.to.y - q.y;
    const lu = Math.hypot(ux, uy), lv = Math.hypot(vx, vy), cos = (ux * vx + uy * vy) / (lu * lv);
    if (cos > STRAIGHT || cos < HAIRPIN) continue;
    const m = metres(q.y), cut = Math.min(REACH / m, REACH_UNITS, lu / 2, lv / 2);
    const half = Math.sqrt((1 - cos) / 2);
    // Tighter than the bridge is wide, the inner edge of the curve would run backwards.
    if ((from.way.bridge || to.way.bridge) && cut * m * (1 - half * half) / half < Math.max(from.way.half ?? 0, to.way.half ?? 0)) continue;
    const pieces = 2 * Math.max(1, Math.min(4, Math.ceil(Math.acos(cos) / PIECE / 2), Math.floor(cut * m / 1.5)));
    const curve = Array.from({ length: pieces + 1 }, (_, n) => {
      const t = n / pieces, s = 1 - t;
      return { x: q.x - s * s * cut * ux / lu + t * t * cut * vx / lv, y: q.y - s * s * cut * uy / lu + t * t * cut * vy / lv };
    });
    bends.set(k, { from, to, curve, middle: curve[pieces / 2] });
  }
  if (!bends.size) return;
  for (const way of ways.values()) if (!way.rail) way.lines = way.lines.map(line => {
    let changed = false;
    const out: RoadXY[] = [];
    const add = (q: RoadXY) => { const p = out[out.length - 1]; if (!p || Math.abs(p.x - q.x) + Math.abs(p.y - q.y) > 1e-6) out.push(q); };
    line.forEach((q, i) => {
      const bend = bends.get(key(q));
      if (!bend) { add(q); return; }
      changed = true;
      const { from, to, curve, middle } = bend, n = (curve.length - 1) / 2;
      // From the middle of the curve out along one arm of this line. A road can pass the bend with one arm in it only.
      const along = (next?: RoadXY) => {
        const mine = (a: Arm) => a.line === line && a.i === i && a.to === next;
        return mine(from) ? curve.slice(0, n + 1).reverse() : mine(to) ? curve.slice(n) : [middle];
      };
      along(line[i - 1]).reverse().forEach(add);
      along(line[i + 1]).forEach(add);
    });
    return changed ? out : line;
  });
}
