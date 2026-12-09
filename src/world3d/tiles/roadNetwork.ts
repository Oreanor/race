// Road topology and vertical alignment. A junction is a shared variable, not two
// independently built deck tips. Solve the whole graph before cutting out a tile.

export type RoadPoint = [number, number];
export type RoadXY = { x: number; y: number };
export type RoadSurfaces = {
  driveAt: (x: number, z: number) => number;
  groundAt: (x: number, z: number) => number;
  waterAt: (x: number, z: number) => number | null;
  toMerc: number;
};
export type RoadWay = {
  lines: RoadXY[][];
  bridge: boolean;
  level: number;
  foot: boolean;
  rail?: boolean;
  /** Physical half width of the structure, in metres. */
  half?: number;
  /** Stable source identity; tile feature indexes are not identities. */
  source?: string;
};
export type RoadDeck = {
  pts: RoadPoint[];
  s: number[];
  h: number[];
  bed: number[];
  length: number;
  /** Shared cross-section normal (including miter scale), at every station. */
  frame?: RoadPoint[];
  /** Physical half widths, in tile-local mercator metres. */
  half?: number[];
  /** Shared graph stations, retained for real junction openings in parapets. */
  nodes?: number[];
};
export type PlannedRoad = { decks: RoadDeck[]; rest: RoadXY[][] };

export const ROAD_GRADE = 0.08;
export const ROAD_CLEARANCE = 5.5;
const STEP = 8;
/** a deck may give up this much (m) of its shoulder to stand clear of a deck beside it at another height */
const SQUEEZE = 1.2;
/** the shoulder (m) in a road's physical half width: a road on the ground is its carriageway only */
const SHOULDER = 1.5;
/** left between two squeezed decks (m) */
const SQUEEZE_GAP = 0.3;
/** decks within this of each other in height are one surface; from STOREY up, one clears the other */
const ONE_SURFACE = 0.45, STOREY = 4.5;
/** an axis this close to another road's (a share of the narrower half width) runs along over it, not beside it */
const STACKED = 0.75;
/**
 * Roads that part at a fork keep one surface while their carriageways still overlap: over
 * this far (m) along the roads from the fork, to within this step (m). Left free, each arm
 * took its own grade from the fork on, and one stood out of the other's asphalt as a wedge.
 */
const GORE_REACH = 120, GORE_STEP = 0.1;
const TANGENT_COS = 0.55;
/**
 * A bridge no longer than CULVERT_LENGTH (m) is a culvert while the ground under it dips no more
 * than CULVERT_DIP (m) below the line between the stations CULVERT_SPAN (m) either side.
 */
const CULVERT_LENGTH = 40, CULVERT_DIP = 0.4, CULVERT_SPAN = 12;
const EPS = 1e-7;

type Route = { id: number; way: RoadWay; pts: RoadPoint[]; cuts: { t: number; node?: number }[][]; nodes: number[] };
type Segment = { route: Route; i: number; a: RoadPoint; b: RoadPoint };
type Contact = { a: Segment; ta: number; b: Segment; tb: number; join: boolean };
type Node = { p: RoadPoint; base: number; floor: number; h: number; half: number; edges: number[]; /** how much narrower (mercator) the deck may be made here to stand clear of one beside it */ cap: number };
type Edge = { a: number; b: number; length: number; bridge: boolean };
/**
 * h[to] >= h[from] + rise. No `kind`: the grade along a road (rise < 0). 'clear': the upper road
 * over the lower where their axes cross. 'beside': the same where one runs along over the other
 * without crossing it. 'level': a crossing that could not be cleared, built in one plane.
 */
type Arc = { from: number; to: number; rise: number; length: number; kind?: 'clear' | 'beside' | 'gore' | 'level'; /** 'beside' arcs of one stretch of one pair of roads: they give way together */ group?: number };

/** the steepest a road may be made to fit a clearance its normal grade cannot reach */
export const ROAD_GRADE_MAX = 0.13;
/**
 * The least a clearance may be cut to (m, deck top to deck top; the slab takes 0.9 of it). A
 * crossing that cannot have even this is built level: two roads in one plane read as a junction,
 * a deck a metre or two over another is a slab through the road under it.
 */
export const ROAD_CLEARANCE_MIN = 4.2;

function project(p: RoadPoint, a: RoadPoint, b: RoadPoint) {
  const dx = b[0] - a[0], dz = b[1] - a[1];
  return Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / (dx * dx + dz * dz || 1)));
}
function point(s: Segment, t: number): RoadPoint { return [s.a[0] + (s.b[0] - s.a[0]) * t, s.a[1] + (s.b[1] - s.a[1]) * t]; }
function distance(a: RoadPoint, b: RoadPoint) { return Math.hypot(a[0] - b[0], a[1] - b[1]); }
function align(a: Segment, b: Segment) {
  return Math.abs((a.b[0] - a.a[0]) * (b.b[0] - b.a[0]) + (a.b[1] - a.a[1]) * (b.b[1] - b.a[1])) / (distance(a.a, a.b) * distance(b.a, b.b) || 1);
}
function endpoint(s: Segment, t: number) { return (s.i === 0 && t < EPS) || (s.i === s.route.pts.length - 2 && t > 1 - EPS); }
function compatible(a: RoadWay, b: RoadWay) { return !!a.rail === !!b.rail && a.foot === b.foot; }

/** Candidate pairs only in occupied cells; city-sized tiles must not do N² scans. */
function segmentPairs(segments: Segment[], cell: number, visit: (a: Segment, b: Segment) => void) {
  const buckets = new Map<string, number[]>();
  segments.forEach((s, i) => {
    const seen = new Set<number>();
    for (let x = Math.floor(Math.min(s.a[0], s.b[0]) / cell); x <= Math.floor(Math.max(s.a[0], s.b[0]) / cell); x++) {
      for (let z = Math.floor(Math.min(s.a[1], s.b[1]) / cell); z <= Math.floor(Math.max(s.a[1], s.b[1]) / cell); z++) {
        const key = `${x},${z}`, bucket = buckets.get(key) ?? [];
        for (const j of bucket) if (!seen.has(j)) { seen.add(j); visit(segments[j], s); }
        bucket.push(i); buckets.set(key, bucket);
      }
    }
  });
}

/** Close only facing ends of the same transport mode and level, before sampling. */
function connectEnds(routes: Route[], scale: number) {
  const ends = routes.flatMap(route => [0, route.pts.length - 1].map(i => {
    const p = route.pts[i], q = route.pts[i === 0 ? 1 : i - 1], len = distance(p, q) || 1;
    return { route, i, p, outward: [(p[0] - q[0]) / len, (p[1] - q[1]) / len] as RoadPoint };
  }));
  const cell = 10 * scale, buckets = new Map<string, typeof ends>();
  for (const end of ends) {
    const x = Math.floor(end.p[0] / cell), z = Math.floor(end.p[1] / cell);
    const key = `${x},${z}`, list = buckets.get(key) ?? [];
    list.push(end); buckets.set(key, list);
  }
  const used = new Set<typeof ends[number]>();
  // A tip which already meets a real vertex must never be matched across the
  // next short feature as well (that would move it away from its actual join).
  const owners = new Map<string, Set<Route>>();
  const keyOf = (p: RoadPoint) => `${Math.round(p[0] * 1e6)},${Math.round(p[1] * 1e6)}`;
  for (const route of routes) for (const p of route.pts) {
    const key = keyOf(p), list = owners.get(key) ?? new Set<Route>(); list.add(route); owners.set(key, list);
  }
  for (const end of ends) if ([...owners.get(keyOf(end.p)) ?? []].some(other => other !== end.route && compatible(other.way, end.route.way))) used.add(end);
  for (const a of ends) {
    if (used.has(a)) continue;
    let best: typeof a | undefined, gap = Infinity;
    const x = Math.floor(a.p[0] / cell), z = Math.floor(a.p[1] / cell);
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) for (const b of buckets.get(`${x + dx},${z + dz}`) ?? []) {
      if (a.route === b.route || used.has(b) || !compatible(a.route.way, b.route.way)) continue;
      if (!a.route.way.bridge && !b.route.way.bridge) continue;
      const d = distance(a.p, b.p), maxGap = 10 * scale;
      if (d < EPS || d > maxGap || d >= gap) continue;
      const ux = (b.p[0] - a.p[0]) / d, uz = (b.p[1] - a.p[1]) / d;
      if (a.outward[0] * ux + a.outward[1] * uz < 0.85 || b.outward[0] * -ux + b.outward[1] * -uz < 0.85) continue;
      best = b; gap = d;
    }
    if (best) {
      const p: RoadPoint = [(a.p[0] + best.p[0]) / 2, (a.p[1] + best.p[1]) / 2];
      a.route.pts[a.i] = p; best.route.pts[best.i] = p;
      used.add(a); used.add(best);
    }
  }
}

// A max heap for the lower-bound solver. Most constraints are negative grade
// edges, so each station is normally visited only once.
class HeightQueue {
  // ids and heights in parallel typed arrays (an object per push was most of the solve on a
  // city window); the comparisons and moves are the same as before, so is the pop order
  private ids = new Int32Array(1024);
  private hs = new Float64Array(1024);
  size = 0;
  push(id: number, h: number) {
    if (this.size === this.ids.length) {
      const ids = new Int32Array(this.size * 2), hs = new Float64Array(this.size * 2);
      ids.set(this.ids); hs.set(this.hs); this.ids = ids; this.hs = hs;
    }
    const I = this.ids, H = this.hs;
    let i = this.size++;
    while (i > 0) { const p = (i - 1) >> 1; if (H[p] >= h) break; I[i] = I[p]; H[i] = H[p]; i = p; }
    I[i] = id; H[i] = h;
  }
  /** pops into `top` (id, h) */
  pop(top: { id: number; h: number }) {
    const I = this.ids, H = this.hs;
    top.id = I[0]; top.h = H[0];
    const n = --this.size, lastId = I[n], lastH = H[n];
    if (n) {
      let i = 0;
      while (i * 2 + 1 < n) {
        let c = i * 2 + 1;
        if (c + 1 < n && H[c + 1] > H[c]) c++;
        if (H[c] <= lastH) break;
        I[i] = I[c]; H[i] = H[c]; i = c;
      }
      I[i] = lastId; H[i] = lastH;
    }
    return top;
  }
}

/**
 * h[to] >= h[from] + rise, to convergence. Where roads meet too close to a grade-separated
 * crossing for the approach to climb to it, the constraints that cannot all hold form a cycle
 * of positive rise. It gives way in this order: a clearance over a road merely running along
 * underneath goes; the roads of the cycle are made steeper, up to ROAD_GRADE_MAX; the
 * clearance is cut, down to ROAD_CLEARANCE_MIN; the crossing is built level.
 */
function solveHeights(nodes: Node[], arcs: Arc[]) {
  const outgoing: Arc[][] = nodes.map(() => []);
  for (const arc of arcs) outgoing[arc.from].push(arc);
  for (;;) {
    const q = new HeightQueue(), parent: (Arc | undefined)[] = nodes.map(() => undefined), updates = new Uint32Array(nodes.length);
    nodes.forEach((n, id) => { n.h = n.floor; q.push(id, n.h); });
    let cycle: Arc[] | undefined;
    const top = { id: 0, h: 0 };
    while (q.size && !cycle) {
      const { id, h } = q.pop(top);
      if (h < nodes[id].h - EPS) continue;
      for (const arc of outgoing[id]) {
        const next = nodes[arc.to], target = h + arc.rise;
        if (target <= next.h + EPS) continue;
        next.h = target; parent[arc.to] = arc; q.push(arc.to, target);
        if (++updates[arc.to] < 4) continue;
        const path: Arc[] = [], seen = new Map<number, number>();
        let v = arc.to;
        while (parent[v] && !seen.has(v)) { seen.set(v, path.length); path.push(parent[v]!); v = parent[v]!.from; }
        if (seen.has(v)) { cycle = path.slice(seen.get(v)!); break; }
      }
    }
    if (!cycle) return;
    let excess = cycle.reduce((sum, e) => sum + e.rise, 0);
    if (excess <= 0) throw new Error('Contradictory road clearance topology');
    const margin = 1e-6;
    // a road running along under another, joined to it after all: no storey between them on
    // this stretch (the whole stretch at once: its stations would each make a cycle of their own)
    // (and arms of a fork held on one surface that have to pass one over the other after all)
    const beside = new Set(cycle.filter(e => e.kind === 'beside' || e.kind === 'gore').map(e => e.group));
    if (beside.size) { for (const e of arcs) if ((e.kind === 'beside' || e.kind === 'gore') && beside.has(e.group)) e.rise = -1e9; continue; }
    // steeper roads round the cycle, each by the same share of what it has left up to the limit
    const steeper = cycle.filter(e => !e.kind && e.length > 0 && ROAD_GRADE_MAX * e.length + e.rise > margin);
    if (steeper.length) {
      const room = steeper.reduce((sum, e) => sum + ROAD_GRADE_MAX * e.length + e.rise, 0);
      const share = Math.min(1, (excess + margin) / room);
      for (const e of steeper) e.rise -= (ROAD_GRADE_MAX * e.length + e.rise) * share;
      if (room >= excess + margin) continue;
      // as steep as they go and still short: the clearance gives the rest, in this same round
      excess -= room;
    }
    const clearances = cycle.filter(e => e.kind === 'clear' && e.rise > 0);
    const requested = clearances.reduce((sum, e) => sum + e.rise, 0);
    if (requested === 0) throw new Error('Contradictory road clearance topology');
    const scale = 1 - (excess + margin) / requested;
    if (clearances.every(e => e.rise * scale >= ROAD_CLEARANCE_MIN)) {
      for (const clearance of clearances) clearance.rise *= scale;
      continue;
    }
    // no storey fits: the crossing that has least already is built level (both ways: one height)
    const level = clearances.reduce((least, e) => {
      if (e.rise !== least.rise) return e.rise < least.rise ? e : least;
      const p = nodes[e.to].p, q = nodes[least.to].p;
      return p[0] < q[0] || (p[0] === q[0] && p[1] < q[1]) ? e : least;
    });
    level.rise = 0; level.kind = 'level';
    const back: Arc = { from: level.to, to: level.from, rise: 0, length: 0, kind: 'level' };
    arcs.push(back); outgoing[back.from].push(back);
  }
}

/** even-deck smoothing: dips this wide (m) either side are filled, and the result averaged over this (m) either side */
const EVEN_FILL = 12, EVEN_AVERAGE = 8;
/** and it fades out over this (m) towards a station on the ground, which stays put */
const EVEN_FADE = 24;

/**
 * The raised stretches of one route (a bridge all along; stations over a metre above the ground)
 * smoothed in place: each station takes the highest height within EVEN_FILL of it (bumps
 * and dips of the ground under the deck filled), averaged over EVEN_AVERAGE. The fill reaches
 * further than the average, so no station goes down; crests round off instead of breaking. Where
 * it raises a station, `target` gets the height.
 */
function evenDeck(ids: number[], nodes: Node[], target: Map<number, number>, bridge: boolean, toMerc: number) {
  // a bridge all along; on the ground, only a real ramp up to one (a junction snapped a few
  // centimetres up on a slope is a street, and evening it raised a hump in it)
  const raised = (id: number) => bridge || nodes[id].h - nodes[id].base > 1;
  const onGround = (id: number) => nodes[id].h - nodes[id].base < 0.3;
  let i = 0;
  while (i < ids.length) {
    if (!raised(ids[i])) { i++; continue; }
    let j = i;
    while (j + 1 < ids.length && raised(ids[j + 1])) j++;
    const lo = Math.max(0, i - 1), hi = Math.min(ids.length - 1, j + 1);
    const s = [0];
    for (let n = lo + 1; n <= hi; n++) s.push(s[s.length - 1] + distance(nodes[ids[n - 1]].p, nodes[ids[n]].p) / toMerc);
    const h = ids.slice(lo, hi + 1).map(id => nodes[id].h);
    const fill = h.map((_, n) => {
      let top = h[n];
      for (let m = n - 1; m >= 0 && s[n] - s[m] <= EVEN_FILL; m--) top = Math.max(top, h[m]);
      for (let m = n + 1; m < h.length && s[m] - s[n] <= EVEN_FILL; m++) top = Math.max(top, h[m]);
      return top;
    });
    // the stations on the ground either side (not a route end that runs on raised) hold
    const groundLo = lo < i || onGround(ids[lo]) ? 0 : -Infinity, groundHi = hi > j || onGround(ids[hi]) ? s[s.length - 1] : Infinity;
    for (let n = i - lo; n <= j - lo; n++) {
      let sum = 0, weight = 0;
      for (let m = 0; m < h.length; m++) if (Math.abs(s[m] - s[n]) <= EVEN_AVERAGE) { sum += fill[m]; weight++; }
      const fade = Math.min(1, Math.min(s[n] - groundLo, groundHi - s[n]) / EVEN_FADE);
      const even = h[n] + (sum / weight - h[n]) * fade;
      const id = ids[lo + n];
      if (even > h[n] + 0.01) target.set(id, Math.max(target.get(id) ?? -Infinity, even));
    }
    i = j + 1;
  }
}

/** vertical curves: how many times the profile is eased, and how far (m) a deck may go down and up for it */
const EASE_PASSES = 4, EASE_DOWN = 0.5, EASE_UP = 0.5;
/** the ground at the foot of a ramp may rise this much (m) into the curve */
const EASE_FOOT = 0.3;
/** a full clearance gives up this much (m) to the rounded crest over it */
export const ROAD_CREST_GIVE = 0.5;

/**
 * Vertical curves. The solved profile is straight grades that break where they meet: a crest
 * over every crossing, a sag at the foot of every ramp and between two crossings. Rounding
 * them only upwards (and solving again) lifts the whole of a stacked interchange a metre a
 * time, since every deck pushes the ones over it. So this is a last, local step: each station
 * of a deck moves towards the straight line between its neighbours, a few times over, within
 * EASE_DOWN / EASE_UP of where it was solved and never under the ground (`bed`). After every
 * pass whatever that broke is given back: grades, ties and level crossings hold exactly as
 * solved, a clearance to within ROAD_CREST_GIVE and never under ROAD_CLEARANCE_MIN.
 */
function easeProfile(nodes: Node[], edges: Edge[], routes: Route[], arcs: Arc[], bed: number[], spans: (route: Route) => boolean) {
  const count = nodes.length;
  const around: [number, number][][] = nodes.map((n, id) => {
    const near = new Map<number, number>();
    for (const e of n.edges) { const w = edges[e].a === id ? edges[e].b : edges[e].a; if (w !== id) near.set(w, Math.min(near.get(w) ?? Infinity, edges[e].length)); }
    return [...near];
  });
  // decks (1), and the ground two stations either side of one (2): the foot of a ramp
  const free = new Uint8Array(count);
  for (const route of routes) for (const id of route.nodes) if (spans(route) || nodes[id].h - nodes[id].base > 0.03) free[id] = 1;
  for (let hop = 0; hop < 2; hop++) {
    const foot: number[] = [];
    for (let id = 0; id < count; id++) if (free[id]) for (const [w] of around[id]) if (!free[w]) foot.push(w);
    for (const w of foot) free[w] = 2;
  }
  // a junction is eased along each road that runs through it
  const through: [number, number, number, number][][] = nodes.map(() => []);
  for (const route of routes) for (let k = 1; k + 1 < route.nodes.length; k++) {
    const id = route.nodes[k], a = route.nodes[k - 1], b = route.nodes[k + 1];
    if (around[id].length < 3 || a === b) continue;
    const la = around[id].find(([w]) => w === a)?.[1], lb = around[id].find(([w]) => w === b)?.[1];
    if (la != null && lb != null) through[id].push([a, la, b, lb]);
  }
  const solved = Float64Array.from(nodes, n => n.h), h = Float64Array.from(solved), next = new Float64Array(count);
  const up = new Float64Array(count), down = new Float64Array(count);
  const giveBack = () => {
    for (let round = 0; round < 12; round++) {
      up.fill(0); down.fill(0);
      let broken = false;
      for (const arc of arcs) {
        if (arc.rise < -1e8) continue;
        const need = arc.kind === 'clear' || arc.kind === 'beside' ? Math.max(Math.min(arc.rise, ROAD_CLEARANCE_MIN), arc.rise - ROAD_CREST_GIVE) : arc.rise;
        const short = need - (h[arc.to] - h[arc.from]);
        if (short <= 1e-9) continue;
        // as solved it held: the upper end has come down, the lower gone up, and each returns its share
        const a = Math.max(0, solved[arc.to] - h[arc.to]), b = Math.max(0, h[arc.from] - solved[arc.from]);
        if (a + b <= 0) continue;
        broken = true;
        up[arc.to] = Math.max(up[arc.to], short * a / (a + b)); down[arc.from] = Math.max(down[arc.from], short * b / (a + b));
      }
      if (!broken) return;
      for (let id = 0; id < count; id++) h[id] += up[id] - down[id];
    }
  };
  for (let pass = 0; pass < EASE_PASSES; pass++) {
    next.set(h);
    for (let id = 0; id < count; id++) {
      if (!free[id]) continue;
      let line: number;
      if (around[id].length === 2) {
        const [[a, la], [b, lb]] = around[id];
        if (la + lb <= 0) continue;
        line = (h[a] * lb + h[b] * la) / (la + lb);
      } else if (through[id].length) {
        line = 0;
        for (const [a, la, b, lb] of through[id]) line += (h[a] * lb + h[b] * la) / (la + lb);
        line /= through[id].length;
      } else continue;
      const deck = free[id] === 1;
      const low = Math.max(bed[id], solved[id] - (deck ? EASE_DOWN : 0)), high = solved[id] + (deck ? EASE_UP : EASE_FOOT);
      next[id] = Math.min(high, Math.max(low, h[id] + (line - h[id]) / 2));
    }
    h.set(next);
    giveBack();
  }
  for (let id = 0; id < count; id++) nodes[id].h = h[id];
}

/** One network, one height at each junction, independent of feature iteration order. */
/**
 * `outputs` picks the routes whose plan is returned (by their points, in span units): the
 * solve takes the whole window, but a tile needs only its own roads and the neighbours'
 * decks at its edge — writing out every road of the 3 × 3 window was a sixth of a tile.
 */
export function planRoadNetwork(ways: Map<number, RoadWay>, extent: number, span: number, at: RoadSurfaces, outputs?: (pts: RoadPoint[]) => boolean): Map<number, PlannedRoad> {
  const k = span / extent;
  const routes: Route[] = [];
  for (const [id, way] of ways) for (const line of way.lines) {
    const pts = line.map(p => [p.x * k, p.y * k] as RoadPoint).filter((p, i, ps) => !i || distance(p, ps[i - 1]) > EPS);
    if (pts.length >= 2) routes.push({ id, way, pts, cuts: [], nodes: [] });
  }
  // Stable geometry ordering also makes ambiguous same-layer crossings stable
  // when neighbouring tiles assign different local feature indexes.
  // the key once per route, not twice per comparison (a geometry key joins every point)
  const keys = new Map<Route, string>();
  const routeKey = (r: Route) => {
    let key = keys.get(r);
    if (key == null) keys.set(r, key = r.way.source ?? r.pts.map(p => p.join(',')).sort().join(';'));
    return key;
  };
  routes.sort((a, b) => a.way.level - b.way.level || routeKey(a).localeCompare(routeKey(b)) || a.id - b.id);
  const rank = new Map(routes.map((r, i) => [r, i]));
  connectEnds(routes, at.toMerc);
  const segments: Segment[] = [];
  for (const route of routes) for (let i = 0; i + 1 < route.pts.length; i++) {
    route.cuts.push([{ t: 0 }, { t: 1 }]);
    segments.push({ route, i, a: route.pts[i], b: route.pts[i + 1] });
  }
  const contacts: Contact[] = [];
  const addContact = (a: Segment, ta: number, b: Segment, tb: number, join: boolean) => {
    if (a.route === b.route && Math.abs(a.i - b.i) <= 1) return;
    if (join && !compatible(a.route.way, b.route.way)) return;
    a.route.cuts[a.i].push({ t: ta }); b.route.cuts[b.i].push({ t: tb });
    contacts.push({ a, ta, b, tb, join });
  };
  segmentPairs(segments, 64 * at.toMerc, (a, b) => {
    const aw = a.route.way, bw = b.route.way;
    // Two roads on the ground that cross on one level are a junction, whether or not the tile
    // kept the vertex they share (a merged or simplified line may have lost it). Left unjoined
    // they were two roads to the solver, and once one was raised towards a bridge they met with
    // a step of metres between them. Roads on the ground on different levels do not meet.
    const ground = !aw.bridge && !bw.bridge;
    if (ground && (aw.level !== bw.level || !compatible(aw, bw))) return;
    const ax = a.b[0] - a.a[0], az = a.b[1] - a.a[1], bx = b.b[0] - b.a[0], bz = b.b[1] - b.a[1];
    const den = ax * bz - az * bx;
    if (Math.abs(den) > EPS) {
      const dx = b.a[0] - a.a[0], dz = b.a[1] - a.a[1];
      const ta = (dx * bz - dz * bx) / den, tb = (dx * az - dz * ax) / den;
      if (ta >= -EPS && ta <= 1 + EPS && tb >= -EPS && tb <= 1 + EPS) {
        const t = Math.max(0, Math.min(1, ta)), u = Math.max(0, Math.min(1, tb));
        const end = endpoint(a, t) || endpoint(b, u);
        const vertex = (t < EPS || t > 1 - EPS) && (u < EPS || u > 1 - EPS);
        const bothEnds = endpoint(a, t) && endpoint(b, u);
        const join = ground || (compatible(aw, bw) && ((aw.level === bw.level && (vertex || end || align(a, b) > TANGENT_COS)) || (end && aw.bridge !== bw.bridge) || bothEnds));
        addContact(a, t, b, u, join);
      }
    }
    // Collinear continuations, and T junctions whose split is absent from the
    // other polyline. Only endpoints may snap; parallel interior lanes stay apart.
    for (const [s, other] of [[a, b], [b, a]]) for (const t of [0, 1]) {
      if (!endpoint(s, t)) continue;
      const p = point(s, t), u = project(p, other.a, other.b), d = distance(p, point(other, u));
      if (d > 1.5 * at.toMerc || !compatible(s.route.way, other.route.way)) continue;
      if (s.route.way.level !== other.route.way.level && s.route.way.bridge === other.route.way.bridge && !endpoint(other, u)) continue;
      addContact(s, t, other, u, true);
    }
  });

  const nodes: Node[] = [], parent: number[] = [];
  // a bridge's deck stands clear of the water under it: a long span over a river by
  // ~2 m, a short one over a brook or a ditch by under a metre (2 m there left the deck
  // hanging over the banks like a platform)
  const waterClearance = (route: Route) => {
    let length = 0;
    for (let i = 1; i < route.pts.length; i++) length += distance(route.pts[i - 1], route.pts[i]);
    length /= at.toMerc;
    return length < 25 ? 0.8 : length < 60 ? 0.8 + (length - 25) / 35 * 1.4 : 2.2;
  };
  const makeNode = (p: RoadPoint, route: Route) => {
    const way = route.way;
    const id = nodes.length, base = at.driveAt(...p), bed = at.groundAt(...p), water = at.waterAt(...p);
    nodes.push({ p, base, floor: way.bridge && water != null && bed < water - 1 ? Math.max(base, water + waterClearance(route)) : base, h: base, half: (way.half ?? (way.foot ? 1 : way.rail ? 3.4 : 4.2)) * at.toMerc, edges: [], cap: way.foot ? 0 : SQUEEZE * at.toMerc });
    parent.push(id); return id;
  };
  const root = (id: number): number => { let r = id; while (parent[r] !== r) r = parent[r]; while (parent[id] !== id) { const next = parent[id]; parent[id] = r; id = next; } return r; };
  const union = (a: number, b: number) => {
    a = root(a); b = root(b); if (a === b) return;
    parent[b] = a;
    // The joined station stands at a's point, on the ground there. (It took the higher of the
    // two grounds: ends snapped together a metre apart across a slope stood decimetres over
    // the street, and the roads round the junction were built as slabs instead of draped.)
    // What b has over its own ground (a bridge's clearance of the water) still holds.
    if (nodes[b].floor > nodes[b].base) nodes[a].floor = Math.max(nodes[a].floor, nodes[b].floor);
    nodes[a].half = Math.max(nodes[a].half, nodes[b].half);
    nodes[a].cap = Math.min(nodes[a].cap, nodes[b].cap);
  };
  for (const route of routes) {
    for (let i = 0; i < route.cuts.length; i++) {
      const cuts = route.cuts[i], len = distance(route.pts[i], route.pts[i + 1]);
      const n = Math.max(1, Math.ceil(len / (STEP * at.toMerc)));
      for (let j = 1; j < n; j++) cuts.push({ t: j / n });
      cuts.sort((a, b) => a.t - b.t);
      let previous = -1, node = -1;
      for (const cut of cuts) {
        if (Math.abs(cut.t - previous) > EPS) {
          const p = point({ a: route.pts[i], b: route.pts[i + 1] } as Segment, cut.t);
          node = cut.t < EPS && i > 0 ? route.nodes[route.nodes.length - 1] : makeNode(p, route);
          if (cut.t > EPS || i === 0) route.nodes.push(node);
          previous = cut.t;
        }
        cut.node = node;
      }
    }
  }
  const contactNode = (s: Segment, t: number) => s.route.cuts[s.i].find(c => Math.abs(c.t - t) < EPS * 2)!.node!;
  for (const c of contacts) if (c.join) union(contactNode(c.a, c.ta), contactNode(c.b, c.tb));
  // Shared original vertices connect bridge approaches across arbitrary chains,
  // including ground segments that never geometrically cross a bridge themselves.
  const vertices = new Map<string, { node: number; route: Route; end: boolean }[]>();
  for (const r of routes) r.pts.forEach((p, i) => {
    const node = i === r.pts.length - 1 ? r.nodes[r.nodes.length - 1] : r.cuts[i][0].node!;
    const key = `${Math.round(p[0] * 1e6)},${Math.round(p[1] * 1e6)}`, list = vertices.get(key) ?? [];
    const end = i === 0 || i === r.pts.length - 1;
    for (const v of list) if (compatible(r.way, v.route.way) && (r.way.level === v.route.way.level || (end && v.end) || ((end || v.end) && r.way.bridge !== v.route.way.bridge))) union(node, v.node);
    list.push({ node, route: r, end }); vertices.set(key, list);
  });
  const edges: Edge[] = [], arcs: Arc[] = [];
  // every piece of every road with its route, in cells: what runs beside or under a station
  type Piece = { a: number; b: number; route: Route };
  const native = (route: Route) => (route.way.half ?? (route.way.foot ? 1 : route.way.rail ? 3.4 : 4.2)) * at.toMerc;
  const pieceCell = 32 * at.toMerc, pieceCells = new Map<string, Piece[]>();
  const widest = routes.reduce((most, r) => Math.max(most, native(r)), 0);
  const piecesNear = (p: RoadPoint) => pieceCells.get(`${Math.floor(p[0] / pieceCell)},${Math.floor(p[1] / pieceCell)}`) ?? [];
  /** where p lies against a piece: its distance from the axis and how far along (null past either end) */
  const against = (p: RoadPoint, piece: Piece) => {
    const a = nodes[piece.a].p, b = nodes[piece.b].p, dx = b[0] - a[0], dz = b[1] - a[1], len2 = dx * dx + dz * dz;
    if (len2 < EPS * EPS) return null;
    const t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / len2;
    return t < 0 || t > 1 ? null : { t, d: Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dz) };
  };
  // A "bridge" with nothing to stand clear of is a culvert under a street: no water under it,
  // no dip in the ground, and (checked below, once the crossings are known) no road or track
  // to clear. It is laid on the ground like the street either side. Built as a deck on a slope
  // it stood a hand over the ground (its level cross section, its 8 % grade), the streets up
  // to it were raised to meet it, and a few metres of each became slabs with walls round them
  // that met the draped road at a step.
  const culverts = new Map<Route, Arc[]>();
  const culvert = (route: Route) => {
    if (!route.way.bridge || route.way.rail) return false;
    const ids = route.nodes, s = [0];
    for (let i = 1; i < ids.length; i++) s.push(s[i - 1] + distance(nodes[ids[i - 1]].p, nodes[ids[i]].p) / at.toMerc);
    if (s[s.length - 1] > CULVERT_LENGTH) return false;
    for (let i = 0; i < ids.length; i++) {
      const n = nodes[ids[i]];
      // held over the water, or over a bed lower than the road surface: a causeway, a real span
      if (n.floor > n.base || n.base - at.groundAt(...n.p) > CULVERT_DIP || at.waterAt(...n.p) != null) return false;
      if (i) { const q = nodes[ids[i - 1]].p; if (at.waterAt((n.p[0] + q[0]) / 2, (n.p[1] + q[1]) / 2) != null) return false; }
      let a = i, b = i;
      while (a > 0 && s[i] - s[a] < CULVERT_SPAN) a--;
      while (b < ids.length - 1 && s[b] - s[i] < CULVERT_SPAN) b++;
      if (a === i || b === i) continue;
      const line = nodes[ids[a]].base + (nodes[ids[b]].base - nodes[ids[a]].base) * (s[i] - s[a]) / (s[b] - s[a]);
      if (line - n.base > CULVERT_DIP) return false;
    }
    return true;
  };
  for (const route of routes) {
    route.nodes = route.nodes.map(root).filter((id, i, ids) => i === 0 || id !== ids[i - 1]);
    const onGround = !route.way.bridge || culvert(route);
    if (route.way.bridge && onGround) culverts.set(route, []);
    for (let i = 1; i < route.nodes.length; i++) {
      const a = route.nodes[i - 1], b = route.nodes[i]; if (a === b) continue;
      const length = distance(nodes[a].p, nodes[b].p) / at.toMerc;
      {
        const piece: Piece = { a, b, route }, p = nodes[a].p, q = nodes[b].p, pad = widest * 2;
        for (let cx = Math.floor((Math.min(p[0], q[0]) - pad) / pieceCell); cx <= Math.floor((Math.max(p[0], q[0]) + pad) / pieceCell); cx++) {
          for (let cz = Math.floor((Math.min(p[1], q[1]) - pad) / pieceCell); cz <= Math.floor((Math.max(p[1], q[1]) + pad) / pieceCell); cz++) {
            const key = `${cx},${cz}`, list = pieceCells.get(key);
            if (list) list.push(piece); else pieceCells.set(key, [piece]);
          }
        }
      }
      const id = edges.length; edges.push({ a, b, length, bridge: route.way.bridge }); nodes[a].edges.push(id); nodes[b].edges.push(id);
      for (const [from, to] of [[a, b], [b, a]]) {
        const arc: Arc = { from, to, rise: -Math.max(ROAD_GRADE * length, onGround ? nodes[from].base - nodes[to].base : 0), length };
        arcs.push(arc); culverts.get(route)?.push(arc);
      }
    }
  }
  const clearances = new Set<string>();
  for (const c of contacts) {
    if (c.join || c.a.route.way.foot && c.b.route.way.foot) continue;
    let upper = c.a, tu = c.ta, lower = c.b, tl = c.tb;
    const aw = upper.route.way, bw = lower.route.way;
    if (aw.level < bw.level || (aw.level === bw.level && rank.get(upper.route)! < rank.get(lower.route)!)) { [upper, lower] = [lower, upper]; [tu, tl] = [tl, tu]; }
    if (!upper.route.way.bridge || lower.route.way.foot) continue;
    const from = root(contactNode(lower, tl)), to = root(contactNode(upper, tu));
    if (from === to) continue;
    const key = `${from},${to}`; if (clearances.has(key)) continue; clearances.add(key);
    arcs.push({ from, to, rise: ROAD_CLEARANCE, length: 0, kind: 'clear' });
  }
  // A bridge that runs along over a lower road without crossing its axis (an elevated road
  // over a street, the upper deck of a double-decker): the same clearance all along, by the
  // OSM layers. Only between roads not joined close by: a ramp leaving its road runs along it
  // too, and has no storey to clear until it has climbed. "Close by" is twice the run a road
  // needs to climb a storey: nearer than that the solver could only keep the clearance by
  // raising the junction itself, and the road under it, off the ground.
  {
    const reach = 2 * ROAD_CLEARANCE / ROAD_GRADE * 1.15;
    /** the stations within `reach` metres of `from` along the roads */
    const within = (reach: number) => { const joined = new Map<number, Set<number>>(); return (from: number) => {
      let seen = joined.get(from);
      if (seen) return seen;
      const far = new Map<number, number>([[from, 0]]), queue = [from];
      for (let q = 0; q < queue.length; q++) {
        const v = queue[q], d = far.get(v)!;
        for (const e of nodes[v].edges) {
          const w = edges[e].a === v ? edges[e].b : edges[e].a, next = d + edges[e].length;
          if (next > reach || next >= (far.get(w) ?? Infinity)) continue;
          far.set(w, next); queue.push(w);
        }
      }
      seen = new Set(far.keys()); joined.set(from, seen);
      return seen;
    }; };
    const joinedTo = within(reach), forked = within(GORE_REACH);
    const groups = new Map<string, number>();
    const groupOf = (key: string) => { let group = groups.get(key); if (group == null) groups.set(key, group = groups.size); return group; };
    for (const route of routes) {
      if (!route.way.bridge || route.way.foot) continue;
      const half = native(route);
      for (let station = 0; station < route.nodes.length; station++) for (const piece of piecesNear(nodes[route.nodes[station]].p)) {
        const to = route.nodes[station];
        const lower = piece.route.way;
        if (lower.foot || lower.level >= route.way.level || piece.a === to || piece.b === to) continue;
        const hit = against(nodes[to].p, piece);
        // over it for good: deeper than the two can clear by giving up shoulder (a road on the
        // ground is its carriageway, and gives none)
        const under = lower.bridge ? native(piece.route) - SQUEEZE * at.toMerc : Math.max(0, native(piece.route) - (lower.rail ? 0 : SHOULDER * at.toMerc));
        if (!hit || hit.d >= Math.max(STACKED * Math.min(half, native(piece.route)), half - SQUEEZE * at.toMerc + under)) continue;
        const near = joinedTo(to);
        if (near.has(piece.a) || near.has(piece.b)) continue;
        for (const from of [piece.a, piece.b]) {
          const key = `${from},${to}`; if (clearances.has(key)) continue; clearances.add(key);
          // a stretch: a dozen stations (about 100 m) of this road over that one
          const group = groupOf(`${rank.get(route)},${rank.get(piece.route)},${Math.floor(station / 12)}`);
          arcs.push({ from, to, rise: ROAD_CLEARANCE, length: 0, kind: 'beside', group });
        }
      }
    }
    // The gore of a fork or a merge, and the width of a junction: a station of one road that
    // lies in the carriageway of another it is joined to close by stands at that road's
    // height. Only where a bridge is one of the two: roads on the ground share the ground.
    const ties = new Map<string, { slack: number; stretch: string }>();
    for (const route of routes) {
      if (route.way.foot) continue;
      const half = native(route), ids = route.nodes;
      for (let station = 0; station < ids.length; station++) {
        const a = ids[station], p = nodes[a].p;
        for (const piece of piecesNear(p)) {
          const other = piece.route;
          if (other === route || other.way.foot || piece.a === a || piece.b === a) continue;
          if ((!route.way.bridge && !other.way.bridge) || !compatible(route.way, other.way)) continue;
          const hit = against(p, piece);
          if (!hit || hit.d >= half + native(other) - 2 * SQUEEZE * at.toMerc) continue;
          // roads that run on side by side are no gore: those give up shoulder instead
          const before = nodes[ids[Math.max(0, station - 1)]].p, after = nodes[ids[Math.min(ids.length - 1, station + 1)]].p;
          const q = nodes[piece.a].p, r = nodes[piece.b].p;
          const ux = after[0] - before[0], uz = after[1] - before[1], vx = r[0] - q[0], vz = r[1] - q[1];
          const parting = Math.abs(ux * vz - uz * vx) / ((Math.hypot(ux, uz) * Math.hypot(vx, vz)) || 1);
          if (parting < 0.05 && hit.d >= STACKED * Math.min(half, native(other))) continue;
          const near = forked(a);
          if (!near.has(piece.a) && !near.has(piece.b)) continue;
          const length = distance(q, r) / at.toMerc;
          const stretch = `gore,${rank.get(route)},${rank.get(other)},${Math.floor(station / 12)}`;
          for (const [b, off] of [[piece.a, hit.t * length], [piece.b, (1 - hit.t) * length]]) {
            const slack = GORE_STEP + ROAD_GRADE * off;
            for (const key of [`${a},${b}`, `${b},${a}`]) {
              const had = ties.get(key);
              if (!had || slack < had.slack - EPS || (slack < had.slack + EPS && stretch < had.stretch)) ties.set(key, { slack, stretch });
            }
          }
        }
      }
    }
    for (const [key, tie] of [...ties].sort((a, b) => a[0] < b[0] ? -1 : 1)) {
      const [from, to] = key.split(',').map(Number);
      arcs.push({ from, to, rise: -tie.slack, length: 0, kind: 'gore', group: groupOf(tie.stretch) });
    }
  }
  // a bridge with a road or a track to clear is a bridge after all, graded as one
  {
    const clearing = new Set<number>();
    for (const arc of arcs) if (arc.kind === 'clear' || arc.kind === 'beside') clearing.add(arc.to);
    for (const [route, grades] of [...culverts]) {
      if (!route.nodes.some(id => clearing.has(id))) continue;
      culverts.delete(route);
      for (const arc of grades) arc.rise = -ROAD_GRADE * arc.length;
    }
  }
  /** built as a deck all along: a bridge, but for the culverts */
  const spans = (route: Route) => route.way.bridge && !culverts.has(route);
  // Normals shared across two-arm joins make the slab, asphalt and parapets meet
  // at the same cross section. A fork uses its individual arm's cross section.
  const frame = (id: number, prev: number | undefined, next: number | undefined): RoadPoint => {
    const n = nodes[id];
    const neighbours = [...new Set(n.edges.map(e => edges[e].a === id ? edges[e].b : edges[e].a))];
    const before = prev ?? (neighbours.length === 2 ? neighbours.find(v => v !== next) : undefined);
    const after = next ?? (neighbours.length === 2 ? neighbours.find(v => v !== prev) : undefined);
    const dir = (a: number, b: number): RoadPoint => { const p = nodes[a].p, q = nodes[b].p, d = distance(p, q) || 1; return [(q[0] - p[0]) / d, (q[1] - p[1]) / d]; };
    const u = before == null ? dir(id, after!) : dir(before, id), v = after == null ? u : dir(id, after);
    // Bounded miters avoid spikes at hairpins. Both adjacent quads still use
    // exactly this same section; there are no segment caps or flat join discs.
    const sumX = u[0] + v[0], sumZ = u[1] + v[1], len = Math.hypot(sumX, sumZ);
    if (len < EPS) return [-u[1], u[0]];
    const miter = Math.min(2, 2 / len);
    return [-sumZ / len * miter, sumX / len * miter];
  };
  const routeFrame = (ids: number[], i: number): RoadPoint => {
    const closed = ids.length > 2 && ids[0] === ids[ids.length - 1];
    const prev = i > 0 ? ids[i - 1] : closed ? ids[ids.length - 2] : undefined;
    const next = i + 1 < ids.length ? ids[i + 1] : closed ? ids[1] : undefined;
    return frame(ids[i], prev, next);
  };
  // Cross slopes matter too: checking the axis alone lets the ground cut
  // through a wide deck, which looks like holes inside an otherwise sound span.
  for (const route of routes) if (spans(route) && route.nodes.length >= 2) route.nodes.forEach((id, i, ids) => {
    const n = nodes[id], f = routeFrame(ids, i);
    for (const side of [-1, 1]) n.floor = Math.max(n.floor, at.driveAt(n.p[0] + f[0] * n.half * side, n.p[1] + f[1] * n.half * side));
  });
  /** the ground (or the water's clearance) under each station: what no later smoothing may go under */
  const bed = nodes.map(n => n.floor);
  solveHeights(nodes, arcs);
  // Overpasses are built even: the lower bound above follows every bump of the ground under
  // the deck and breaks sharply at every crest. Smooth each raised stretch locally (never
  // down), then solve again so whatever crosses over a raised deck clears it.
  for (let pass = 0; pass < 2; pass++) {
    const target = new Map<number, number>();
    for (const route of routes) evenDeck(route.nodes, nodes, target, spans(route), at.toMerc);
    if (!target.size) break;
    for (const [id, h] of target) nodes[id].floor = Math.max(nodes[id].floor, h);
    solveHeights(nodes, arcs);
  }
  // Then vertical curves, within what the solved heights can spare.
  easeProfile(nodes, edges, routes, arcs, bed, spans);
  // Decks side by side at different heights (a ramp climbing along its road, carriageways a
  // storey apart) are drawn wider than they are built, and their shoulders ran into each other:
  // a slab through the road beside it. There each gives up shoulder until they stand clear.
  const squeeze = new Float64Array(nodes.length);
  {
    const lifted = (id: number) => nodes[id].h - nodes[id].base > 0.03;
    const gap = SQUEEZE_GAP * at.toMerc;
    for (const route of routes) {
      if (route.way.foot) continue;
      const own = native(route);
      for (const id of route.nodes) {
        if (!route.way.bridge && !lifted(id)) continue;
        const n = nodes[id];
        if (!n.cap) continue;
        for (const piece of piecesNear(n.p)) {
          const other = piece.route;
          if (other === route || other.way.foot || piece.a === id || piece.b === id) continue;
          const hit = against(n.p, piece);
          if (!hit) continue;
          const apart = Math.abs(n.h - (nodes[piece.a].h + (nodes[piece.b].h - nodes[piece.a].h) * hit.t));
          if (apart <= ONE_SURFACE || apart >= STOREY) continue;
          // the other as built: a deck out to its parapets, a road on the ground its carriageway
          const deck = other.way.bridge || lifted(piece.a) || lifted(piece.b);
          const reach = deck ? native(other) : Math.max(0, native(other) - (other.way.rail ? 0 : SHOULDER * at.toMerc));
          const overlap = Math.max(own, n.half) + reach - hit.d + gap;
          if (overlap <= 0) continue;
          const gives = deck && Math.min(nodes[piece.a].cap, nodes[piece.b].cap) > 0;
          squeeze[id] = Math.max(squeeze[id], Math.min(n.cap, gives ? overlap / 2 : overlap));
        }
      }
    }
    // tapering back to the full width along the roads, as a change of width does
    const queue = new HeightQueue(), top = { id: 0, h: 0 }, taper = 0.1;
    for (let id = 0; id < nodes.length; id++) if (squeeze[id] > 0) queue.push(id, squeeze[id]);
    while (queue.size) {
      const { id, h } = queue.pop(top);
      if (h < squeeze[id] - EPS) continue;
      for (const e of nodes[id].edges) {
        const next = edges[e].a === id ? edges[e].b : edges[e].a;
        const less = Math.min(nodes[next].cap, h - taper * edges[e].length * at.toMerc);
        if (less > squeeze[next] + EPS) { squeeze[next] = less; queue.push(next, less); }
      }
    }
  }
  const plan = new Map<number, PlannedRoad>();
  for (const r of routes) {
    if (outputs && !outputs(r.pts)) continue;
    const ids = r.nodes, pts = ids.map(id => nodes[id].p), s = [0];
    if (ids.length < 2) continue;
    for (let i = 1; i < pts.length; i++) s.push(s[i - 1] + distance(pts[i - 1], pts[i]));
    const h = ids.map(id => nodes[id].h), bed = pts.map(p => at.groundAt(...p));
    const frames = ids.map((_, i) => routeFrame(ids, i));
    const own = native(r);
    // A width change tapers along the approach, rather than jumping at a split
    // feature. The station at a join takes the larger connected half width.
    const widths = ids.map(id => Math.max(own, nodes[id].half));
    const taper = 0.1;
    for (let i = 1; i < widths.length; i++) widths[i] = Math.max(widths[i], widths[i - 1] - taper * (s[i] - s[i - 1]));
    for (let i = widths.length - 2; i >= 0; i--) widths[i] = Math.max(widths[i], widths[i + 1] - taper * (s[i + 1] - s[i]));
    for (let i = 0; i < widths.length; i++) widths[i] -= squeeze[ids[i]];
    const planned = plan.get(r.id) ?? { decks: [], rest: [] };
    // Small changes from snapping a junction are pavement tolerances, not an
    // elevated structure. Otherwise a 4 cm correction made isolated flat slabs
    // on a sloping roundabout, with different edges from the draped carriageway.
    const elevated = spans(r) || h.some((height, i) => height - at.driveAt(...pts[i]) > 0.15);
    const lifted = (i: number) => elevated && (spans(r) ||h[i - 1] - at.driveAt(...pts[i - 1]) > 0.03 || h[i] - at.driveAt(...pts[i]) > 0.03);
    let start = 0;
    for (let i = 1; i < pts.length; i++) {
      const up = lifted(i); if (i + 1 < pts.length && up === lifted(i + 1)) continue;
      if (up) {
        planned.decks.push({ pts: pts.slice(start, i + 1), s: s.slice(start, i + 1).map(v => v - s[start]), h: h.slice(start, i + 1), bed: bed.slice(start, i + 1), length: s[i] - s[start], frame: frames.slice(start, i + 1), half: widths.slice(start, i + 1), nodes: ids.slice(start, i + 1) });
      } else {
        // The graph needs dense stations for solving approaches; the unchanged
        // ground mesh does not. Keep real vertices and junctions, and remove
        // only the extra collinear samples introduced by the solver.
        const originals = new Set(r.pts.map(([x, z]) => `${Math.round(x * 1e6)},${Math.round(z * 1e6)}`));
        const run = pts.slice(start, i + 1).filter(([x, z], j, ps) => {
          if (j === 0 || j === ps.length - 1 || nodes[ids[start + j]].edges.length > 2 || originals.has(`${Math.round(x * 1e6)},${Math.round(z * 1e6)}`)) return true;
          const a = ps[j - 1], b = ps[j + 1];
          return Math.abs((x - a[0]) * (b[1] - z) - (z - a[1]) * (b[0] - x)) > 1e-7;
        });
        planned.rest.push(run.map(([x, z]) => ({ x: x / k, y: z / k })));
      }
      start = i;
    }
    plan.set(r.id, planned);
  }
  return plan;
}
