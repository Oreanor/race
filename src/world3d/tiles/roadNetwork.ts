// Road topology and vertical alignment. A junction is a shared variable, not two
// independently built deck tips. Solve the whole graph before cutting out a tile.
//
// Everything here runs once a tile, over a hundred thousand stations. The engine compiles a
// small function for good once it has been called a few hundred times, but a long loop inside a
// function called once it compiles anew for every tile, for the inner loop alone, and drops
// that on the way out. So what is done to each road, station or segment is a function of its own.

import { PARAPET_WIDTH } from './parapets.ts';
import { hypot } from './hypot.ts';
import { PointIndex } from './plane.ts';

export type RoadPoint = [number, number];
function project(x: number, z: number, a: RoadPoint, b: RoadPoint) {
  const dx = b[0] - a[0], dz = b[1] - a[1];
  return Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1)));
}

export function segmentDistance(x: number, z: number, a: RoadPoint, b: RoadPoint) {
  const t = project(x, z, a, b);
  return hypot(x - a[0] - t * (b[0] - a[0]), z - a[1] - t * (b[1] - a[1]));
}

export type RoadXY = { x: number; y: number };
export type RoadSurfaces = {
  driveAt: (x: number, z: number) => number;
  groundAt: (x: number, z: number) => number;
  waterAt: (x: number, z: number) => number | null;
  toMerc: number;
  metersAtZ?: (z: number) => number;
  /** Terrain triangle grid spacing in tile coordinates. */
  cell?: number;
};
export type RoadWay = {
  lines: RoadXY[][];
  /** Ownership changes along one reassembled line, applied only after solving. */
  tileCuts?: { at: RoadXY; nextId: number }[];
  /** A source line may leave and re-enter the solve window several times. */
  originals?: Map<RoadXY[], RoadXY[]>;
  bridge: boolean;
  underpass?: boolean;
  ramp?: boolean;
  oneway?: boolean;
  level: number;
  foot: boolean;
  rail?: boolean;
  tram?: boolean;
  /** Light rail can share a street bridge but retains railway grades and track geometry. */
  lightRail?: boolean;
  /** Physical half width of the structure, in metres. */
  half?: number;
  /** Width of the running surface between shoulders, in metres. */
  width?: number;
  /** Streets a house must leave open: half the width a car needs (m). */
  lane?: { half: number; main: boolean; passage: boolean };
  /** Offset of the draped pavement above the terrain. */
  lift?: number;
  /** Stable source identity; tile feature indexes are not identities. */
  source?: string;
  cls?: string;
};
export type RoadDeck = {
  /** Rail and footway plates also meet the bank along their outer edges. */
  bank?: RoadSurfaces;
  /** A slip road can already be on the mapped slab before its bridge tag. */
  ramp?: boolean;
  gallery?: boolean;
  /** An ordinary road carried above an explicitly mapped underpass. */
  overpass?: boolean;
  /** Crossfall and shoulder blend at the foot of a road ramp. */
  approach?: { at: RoadSurfaces; rise: number[]; flat: number[]; lift: number; left: boolean[]; right: boolean[] };
  pts: RoadPoint[];
  s: number[];
  h: number[];
  bed: number[];
  length: number;
  /** Shared cross-section normal (including miter scale), at every station. */
  frame?: RoadPoint[];
  /** Physical half widths, in tile-local mercator metres. */
  half?: number[];
  /** Keep the parapet outside the carriageway when trimming a tight inside bend. */
  runningHalf?: number;
  /** Shared graph stations, retained for real junction openings in parapets. */
  nodes?: number[];
  /** Stations whose section height is fixed by a crossing on another level. */
  clearanceNodes?: Set<number>;
  /** Shared inside edge of a widening fork, keyed by outgoing mesh piece. */
  seams?: Map<number, { side: number; secondary: boolean; a: RoadPoint; b: RoadPoint }>;
};
export type PlannedRoad = {
  decks: RoadDeck[];
  rest: RoadXY[][];
  /** Ground track adjoining a raised approach, in tile-local metres. */
  railLandings?: [RoadPoint, RoadPoint][];
  /** Ground sections grouped by source line for mixed MVT features. */
  byLine?: Map<RoadXY[], { raised: boolean; rest: RoadXY[][] }>;
};

export const ROAD_GRADE = 0.08;
/** A motorway climbs its bank over whatever passes under it at this grade: at a street's it is a ski jump. */
export const HIGHWAY_GRADE = 0.05;
export const RAIL_GRADE = 0.02;
export const RAIL_PAIR_WIDTH = 8;
// Minimum rate of return to the ground even on slopes already too steep
// to shed the approach height within ROAD_GRADE_MAX.
const APPROACH_TAPER = 0.03;
export const ROAD_CLEARANCE = 5.5;
const STEP = 8;
/** Two roads clear each other, or lie level, as a whole over a stretch this long (m). */
const STRETCH = 12 * STEP;
/** A ground way adjusted less than this is still drawn directly on the terrain. */
export const DRAPED_TOLERANCE = 0.15;
export const FULL_SHOULDER = 1.8;
/** a deck may give up this much (m) of its shoulder to stand clear of a deck beside it at another height */
const SQUEEZE = 1.2;
/** Maximum change of half width per unit of distance, in either direction. */
const WIDTH_TAPER = 0.1;
/** Smallest lift that still belongs to a raised road approach (m). */
const APPROACH_LIFT = 0.03;
/** the shoulder (m) in a road's physical half width: a road on the ground is its carriageway only */
const SHOULDER = 1.5;
/** left between two squeezed decks (m) */
const SQUEEZE_GAP = 0.3;
/** decks within this of each other in height are one surface; from STOREY up, one clears the other */
export const ONE_SURFACE = 0.45;
const STOREY = 4.5;
/** an axis this close to another road's (a share of the narrower half width) runs along over it, not beside it */
const STACKED = 0.75;
/**
 * Roads that part at a fork keep one surface while their carriageways still overlap: over
 * this far (m) along the roads from the fork, to within this step (m). Left free, each arm
 * took its own grade from the fork on, and one stood out of the other's asphalt as a wedge.
 */
const GORE_REACH = 120, GORE_STEP = 0.01;
/** Grade outside the shared width on the first piece of a raised junction. */
const JUNCTION_GRADE = 0.02;
const TRANSVERSE = 0.65;
export const PARALLEL_SIN = 0.28;
const TANGENT_COS = 0.55;
/**
 * A short bridge can follow the terrain if there is no local dip.
 * On long inclines also check the whole chord for a valley.
 */
const CULVERT_LENGTH = 40, CULVERT_DIP = 0.4, CULVERT_SPAN = 12;
const EPS = 1e-7;

type Route = { /** a walk tagged a bridge that lies on the ground here: it is far from anything it goes over */ grounded?: boolean; id: number; half: number; way: RoadWay; original?: RoadXY[]; pts: RoadPoint[]; partial: boolean; cuts: { t: number; node?: number }[][]; nodes: number[] };
type Segment = { route: Route; i: number; a: RoadPoint; b: RoadPoint };
type Contact = { a: Segment; ta: number; b: Segment; tb: number; join: boolean };
type Node = { p: RoadPoint; base: number; floor: number; h: number; half: number; edges: number[]; /** how much narrower (mercator) the deck may be made here to stand clear of one beside it */ cap: number };
type Edge = { a: number; b: number; length: number; bridge: boolean; partial: boolean; road: boolean; rail: boolean; ramp?: boolean };

type Section = Pick<Node, 'p' | 'half'>;

// Both ends of either section must stay on the same side of the other
// section's line. Otherwise the inside edge doubles back.
export function folded(a: Section, b: Section, u: RoadPoint, v: RoadPoint) {
  const skew = Math.abs(u[0] * v[1] - u[1] * v[0]);
  const dx = b.p[0] - a.p[0], dz = b.p[1] - a.p[1];
  return dx * u[1] - dz * u[0] <= b.half * skew || dx * v[1] - dz * v[0] <= a.half * skew;
}

/** Turns up to the first of these (cosines) are the pieces of a curve, from the second on a corner. */
const CURVE = Math.cos(12 * Math.PI / 180), CORNER = Math.cos(20 * Math.PI / 180);

/** Which way a road runs at a point between two of its pieces, given by their directions and lengths. At a
 * corner that is half-way between them. On a curve it is along the circle through the three points, closer
 * to the shorter piece: with half-way directions the cross sections either side of a short piece cross, and
 * the edge of the road doubles back. */
export function runningDirection([ux, uz]: RoadPoint, lu: number, [vx, vz]: RoadPoint, lv: number): RoadPoint {
  const round = Math.max(0, Math.min(1, (ux * vx + uz * vz - CORNER) / (CURVE - CORNER))), all = lu + lv || 1;
  const a = 1 - round + round * 2 * lv / all, b = 1 - round + round * 2 * lu / all;
  return [a * ux + b * vx, a * uz + b * vz];
}

/** Uneven spacing can fold a straight strip next to a bend or a split.
 * Keep both neighbours fixed and accept a new normal only if both strips fit. */
export function straightRoadFrame(a: Section, p: Section, b: Section, u: RoadPoint, current: RoadPoint, v: RoadPoint,
  kind: 'miter' | 'fork'): RoadPoint {
  if (!folded(a, p, u, current) && !folded(p, b, current, v)) return current;
  const dx = p.p[0] - a.p[0], dz = p.p[1] - a.p[1], ex = b.p[0] - p.p[0], ez = b.p[1] - p.p[1];
  if (dx * ex + dz * ez <= 0 || Math.abs(dx * ez - dz * ex) > EPS) return current;
  const t = Math.hypot(dx, dz) / Math.hypot(dx + ex, dz + ez);
  const f: RoadPoint = [u[0] + (v[0] - u[0]) * t, u[1] + (v[1] - u[1]) * t];
  const length = Math.hypot(...f);
  if (length < 1 - EPS) {
    // A miter must stay on the line between its edges. A fork blends
    // directions and can restore the full width before testing the strip.
    if (kind === 'miter' || length <= EPS) return current;
    f[0] /= length;
    f[1] /= length;
  }
  return folded(a, p, u, f) || folded(p, b, f, v) ? current : f;
}

/** All workers building a span must see both bearings to draw a chord.
 * The middle of three tiles can see both, but the outer two see a cut
 * at the edge of their 3 × 3 window. Use local constraints on all three. */
export function partialSpan(pts: RoadXY[], extent: number) {
  for (const axis of ['x', 'y'] as const) {
    let lo = Infinity, hi = -Infinity;
    for (const p of pts) {
      lo = Math.min(lo, p[axis]);
      hi = Math.max(hi, p[axis]);
    }
    if (lo <= -extent + EPS || hi >= 2 * extent - EPS || (lo < -EPS && hi > extent + EPS)) return true;
  }
  return false;
}

const RIVER_GRADE = 0.02;

/** Grade a river crossing from bank to bank. Follow the graph across way
 * splits. A dry station next to the shore can still sample the river cell,
 * so include the run back to stable ground on each approach. */
function riverProfiles(nodes: Node[], edges: Edge[], at: RoadSurfaces, span: number) {
  const wet = new Set<number>();
  for (const e of edges) {
    if (!e.road || !e.bridge) continue;
    const p = nodes[e.a].p, q = nodes[e.b].p;
    if (at.waterAt(...p) != null || at.waterAt(...q) != null ||
        at.waterAt((p[0]+q[0])/2, (p[1]+q[1])/2) != null) {
      wet.add(e.a);
      wet.add(e.b);
    }
  }
  const shore = Math.max(STEP, (at.cell ?? 0) / at.toMerc);
  const approach = (id: number) => {
    const arms: { id: number; length: number }[][] = [];
    for (const index of nodes[id].edges) {
      let prev = id, edge = edges[index], length = 0;
      const arm = [];
      // The road grid smooths three times with a two-cell radius.
      while (edge.road && length < 6 * shore) {
        const next = otherEnd(edge, prev);
        if (wet.has(next) || at.waterAt(...nodes[next].p) != null) break;
        length += edge.length;
        arm.push({ id: next, length });
        const onward = nodes[next].edges.filter(i => edges[i].road && otherEnd(edges[i], next) !== prev);
        if (onward.length !== 1) break;
        prev = next;
        edge = edges[onward[0]];
      }
      if (arm.length) arms.push(arm);
    }
    return arms;
  };
  const bank = (id: number, arms: ReturnType<typeof approach>) => {
    let height = nodes[id].floor;
    for (const arm of arms) for (const point of arm) {
      height = Math.max(height, nodes[point.id].base);
      if (point.length >= shore) break;
    }
    return height;
  };
  const landing = (id: number, arms: ReturnType<typeof approach>) => {
    const h = nodes[id].floor;
    for (const arm of arms) {
      // Bridge the dip in the smoothed bank up to its first tangent with
      // the street. Never carry the deck on past a higher street.
      let grade = -Infinity, end = 0;
      for (let i = 0; i < arm.length; i++) {
        const slope = (nodes[arm[i].id].base - h) / arm[i].length;
        if (slope > grade) { grade = Math.min(0, slope); end = i; }
        if (slope >= 0) break;
      }
      for (let i = 0; i < end; i++) {
        const n = nodes[arm[i].id];
        n.floor = Math.max(n.floor, h + grade * arm[i].length);
      }
    }
  };
  // On a partial span a clipped endpoint cannot set the height of the
  // whole crossing. Each bank can count on at most half a tile of open
  // water for a gentle climb, even when the far bank is out of sight.
  type Bank = ReturnType<typeof approach>;
  function localCrossing(ids: number[], s: number[], left: Bank, right: Bank) {
    const last = ids.length - 1;
    const floor = ids.map(id => {
      const n = nodes[id], water = at.waterAt(...n.p);
      if (water == null) return -Infinity;
      const tileMeters = span * (at.metersAtZ?.(n.p[1]) ?? 1 / at.toMerc);
      const h = water + RIVER_GRADE * Math.min(s[last], tileMeters / 2);
      n.floor = Math.max(n.floor, h);
      return h;
    });
    // Continue the grade across the bank. A hard drop at the shoreline
    // can put a lower deck through the roofs below. The wet chain includes
    // one potentially dry endpoint per side.
    function extend(end: number, inner: number, arms: Bank) {
      const h = Math.max(floor[end], floor[inner] - RIVER_GRADE * Math.abs(s[end] - s[inner]));
      if (!Number.isFinite(h)) return;
      const n = nodes[ids[end]];
      n.floor = Math.max(n.floor, h);
      for (const arm of arms) for (const point of arm) {
        const q = nodes[point.id];
        q.floor = Math.max(q.floor, h - RIVER_GRADE * point.length);
      }
    }
    extend(0, 1, left);
    extend(last, last - 1, right);
  }
  const links = new Map<number, Edge[]>();
  for (const id of wet) links.set(id, nodes[id].edges.map(i => edges[i]).filter(e => e.road && e.bridge && wet.has(otherEnd(e, id))));
  const seen = new Set<Edge>();
  for (const [start, exits] of links) {
    if (exits.length === 2) continue;
    for (let edge of exits) {
      const ids = [start], s = [0];
      let partial = false;
      while (!seen.has(edge)) {
        partial ||= edge.partial;
        seen.add(edge);
        const id = otherEnd(edge, ids[ids.length-1]);
        ids.push(id);
        s.push(s[s.length-1] + edge.length);
        const next = links.get(id)!;
        if (next.length !== 2) break;
        edge = next[0] === edge ? next[1] : next[0];
      }
      if (ids.length < 2) continue;
      const end = ids[ids.length-1], left = approach(start), right = approach(end);
      if (partial) {
        localCrossing(ids, s, left, right);
        continue;
      }
      const length = s[s.length-1];
      const a = bank(start, left), b = bank(end, right);
      // One straight profile above the water and every clearance floor.
      // When one bank is steep, carry the excess rise onto the approach.
      const grade = (b-a) / length;
      const limit = edge.rail ? RAIL_GRADE : ROAD_GRADE;
      const slope = Math.abs(grade) <= RIVER_GRADE ? 0 : Math.max(-limit, Math.min(limit, grade));
      let h = Math.max(a, b - slope * length);
      for (let i = 0; i < ids.length; i++) h = Math.max(h, nodes[ids[i]].floor - slope * s[i]);
      for (let i = 0; i < ids.length; i++) nodes[ids[i]].floor = Math.max(nodes[ids[i]].floor, h + slope * s[i]);
      landing(start, left);
      landing(end, right);
    }
  }
}
/**
 * h[to] >= h[from] + rise. No `kind`: the grade along a road (rise < 0). 'clear': the upper road
 * over the lower where their axes cross. 'beside': the same where one runs along over the other
 * without crossing it. 'level': a crossing that could not be cleared, built in one plane.
 */
type Arc = {
  from: number; to: number; rise: number; length: number; rail?: boolean;
  kind?: 'clear' | 'beside' | 'gore' | 'level';
  /** Ties inferred solely from the proximity of two ground approaches. */
  parallelApproach?: boolean;
  /** One mapped bridge projects into the driving lane of another storey. */
  stacked?: boolean;
  /** The two only touch by their shoulders: the first tie to give way. */
  loose?: boolean;
  /** Rails and the street they lie in, two roads parting from one point: one asphalt, whose ties are
   * the last to give way. */
  oneRoad?: boolean;
  /** Constraints on one stretch of a pair of roads give way together. */
  group?: number;
};

/** the steepest a road may be made to fit a clearance its normal grade cannot reach */
export const ROAD_GRADE_MAX = 0.13;
/**
 * The least a clearance may be cut to (m, deck top to deck top; the slab takes 0.9 of it). A
 * crossing that cannot have even this is built level: two roads in one plane read as a junction,
 * a deck a metre or two over another is a slab through the road under it.
 */
export const ROAD_CLEARANCE_MIN = 4.2;

function point(s: Segment, t: number): RoadPoint { return [s.a[0] + (s.b[0] - s.a[0]) * t, s.a[1] + (s.b[1] - s.a[1]) * t]; }
function distance(a: RoadPoint, b: RoadPoint) { return hypot(a[0] - b[0], a[1] - b[1]); }
/** Points are one place to within a millionth of a unit: the number of this one in an index of such places. */
function placeOf(places: PointIndex, p: RoadPoint) { return places.add(Math.round(p[0] * 1e6), Math.round(p[1] * 1e6)); }
function findPlace(places: PointIndex, p: RoadPoint) { return places.find(Math.round(p[0] * 1e6), Math.round(p[1] * 1e6)); }
/** A cell of a coarse grid as one small number (a window of tiles is a few hundred cells across). */
function cellKey(x: number, z: number) { return x * 32768 + z; }
function otherEnd(edge: Edge, id: number) { return edge.a === id ? edge.b : edge.a; }
function directionCosine(a: RoadPoint, b: RoadPoint, c: RoadPoint, d: RoadPoint) {
  const dot = (b[0] - a[0]) * (d[0] - c[0]) + (b[1] - a[1]) * (d[1] - c[1]);
  return dot / (distance(a, b) * distance(c, d) || 1);
}
function align(a: Segment, b: Segment) {
  return Math.abs(directionCosine(a.a, a.b, b.a, b.b));
}
function endpoint(s: Segment, t: number) { return (s.i === 0 && t < EPS) || (s.i === s.route.pts.length - 2 && t > 1 - EPS); }
/** Match overlapping lanes by distance from a raised fork. The link tag can
 * be absent and either branch can change way before its shoulder parts.
 * A slip road can split the through line without ending the overlap. */
function tieRaisedFork(id: number, arms: Edge[], nodes: Node[], edges: Edge[], tie: (a: number, b: number, rise: number, loose: boolean) => void) {
  const origin = nodes[id].p;
  const branch = (edge: Edge) => {
    const path = [{ id, s: 0 }];
    let j = otherEnd(edge, id), s = edge.length;
    while (j !== id) {
      path.push({ id: j, s });
      if (s >= GORE_REACH) break;
      const incident = nodes[j].edges;
      if (incident.length !== 2) {
        // A slip road can interrupt a through road or another ramp.
        // Follow a unique straight continuation of the incoming kind.
        if (incident.length !== 3 || edge.bridge) break;
        const origin = nodes[j].p, prev = nodes[otherEnd(edge, j)].p;
        const [a, b] = incident.filter(i => edges[i] !== edge);
        const follows = (next: Edge, side: Edge) => side.ramp && !next.bridge && !!next.ramp === !!edge.ramp &&
          directionCosine(origin, prev, origin, nodes[otherEnd(next, j)].p) < -(1 - EPS);
        const first = !!follows(edges[a], edges[b]);
        if (first === !!follows(edges[b], edges[a])) break;
        edge = edges[first ? a : b];
      } else {
        const [a, b] = incident;
        edge = edges[a] === edge ? edges[b] : edges[a];
      }
      if (!edge.road || edge.rail || edge.length <= EPS) break;
      j = otherEnd(edge, j);
      s += edge.length;
    }
    return path;
  };
  for (const a of arms) for (const b of arms) {
    if (a === b) continue;
    const p = nodes[otherEnd(a, id)].p, q = nodes[otherEnd(b, id)].p;
    if (directionCosine(origin, p, origin, q) < 0.7) continue;
    const opposite = branch(b);
    let k = 1;
    for (const station of branch(a).slice(1)) {
      while (k < opposite.length && opposite[k].s < station.s) k++;
      if (k >= opposite.length) break;
      const l = opposite[k - 1], r = opposite[k];
      const t = (station.s - l.s) / (r.s - l.s);
      const u = nodes[l.id], v = nodes[r.id], w = nodes[station.id];
      const gap = Math.hypot(w.p[0] - u.p[0] - t * (v.p[0] - u.p[0]), w.p[1] - u.p[1] - t * (v.p[1] - u.p[1]));
      const touching = w.half + u.half + t * (v.half - u.half);
      if (gap >= touching) break;
      const loose = gap >= touching - w.cap - Math.min(u.cap, v.cap);
      for (const target of [l, r]) {
        if (target.id === id) continue;
        const rise = -(GORE_STEP + ROAD_GRADE * Math.abs(station.s - target.s));
        tie(station.id, target.id, rise, loose);
      }
    }
  }
}

function compatible(a: RoadWay, b: RoadWay) { return !!a.rail === !!b.rail && a.foot === b.foot; }
/** A track and a street. Where they run along together the rails lie in the asphalt. */
function streetTracks(a: RoadWay, b: RoadWay) {
  return !a.foot && !b.foot && !!a.rail !== !!b.rail;
}

/** Candidate pairs only in occupied cells; city-sized tiles must not do N² scans. Of a cell's
 * pairs nine in ten stand clear of one another: those whose boxes are more than `reach` apart
 * are not worth a visit. */
function segmentPairs(segments: Segment[], cell: number, reach: number, visit: (a: Segment, b: Segment) => void) {
  const buckets = new Map<number, number[]>(), met = new Int32Array(segments.length).fill(-1);
  /** x0, x1, z0, z1 of every segment */
  const boxes = new Float64Array(segments.length * 4);
  for (let i = 0; i < segments.length; i++) {
    const { a, b } = segments[i];
    const x0 = Math.min(a[0], b[0]), x1 = Math.max(a[0], b[0]), z0 = Math.min(a[1], b[1]), z1 = Math.max(a[1], b[1]);
    boxes[i * 4] = x0; boxes[i * 4 + 1] = x1; boxes[i * 4 + 2] = z0; boxes[i * 4 + 3] = z1;
    for (let x = Math.floor(x0 / cell); x <= Math.floor(x1 / cell); x++) {
      for (let z = Math.floor(z0 / cell); z <= Math.floor(z1 / cell); z++) {
        const key = cellKey(x, z), bucket = buckets.get(key);
        if (!bucket) { buckets.set(key, [i]); continue; }
        meet(i, bucket);
        bucket.push(i);
      }
    }
  }
  function meet(i: number, bucket: number[]) {
    const x0 = boxes[i * 4] - reach, x1 = boxes[i * 4 + 1] + reach, z0 = boxes[i * 4 + 2] - reach, z1 = boxes[i * 4 + 3] + reach;
    for (let n = 0; n < bucket.length; n++) {
      const j = bucket[n], box = j * 4;
      if (boxes[box] > x1 || boxes[box + 1] < x0 || boxes[box + 2] > z1 || boxes[box + 3] < z0 || met[j] === i) continue;
      met[j] = i;
      visit(segments[j], segments[i]);
    }
  }
}

/** Close only facing ends of the same transport mode and level, before sampling. */
function connectEnds(routes: Route[], scale: number) {
  const ends = routes.flatMap(route => [0, route.pts.length - 1].map(i => {
    const p = route.pts[i], q = route.pts[i === 0 ? 1 : i - 1], len = distance(p, q) || 1;
    return { route, i, p, outward: [(p[0] - q[0]) / len, (p[1] - q[1]) / len] as RoadPoint };
  }));
  const used = new Set<typeof ends[number]>();
  // A tip which already meets a real vertex must never be matched across the
  // next short feature as well (that would move it away from its actual join).
  const places = new PointIndex(ends.length), owners: Route[][] = [];
  for (const end of ends) placeOf(places, end.p);
  routes.forEach(route => {
    for (const p of route.pts) {
      const place = findPlace(places, p);
      if (place < 0) continue;
      const list = owners[place] ??= [];
      if (list[list.length - 1] !== route) list.push(route);
    }
  });
  const landings = new Set<RoadPoint>();
  ends.forEach(end => {
    for (const other of owners[findPlace(places, end.p)]) {
      if (other === end.route || !compatible(other.way, end.route.way)) continue;
      used.add(end);
      if (other.way.bridge !== end.route.way.bridge || (other.way.bridge && end.route.way.ramp)) landings.add(end.p);
    }
  });
  // Only the tips left hanging look for one another.
  const cell = 10 * scale, buckets = new Map<number, typeof ends>();
  for (const end of ends) {
    if (used.has(end)) continue;
    const key = cellKey(Math.floor(end.p[0] / cell), Math.floor(end.p[1] / cell)), list = buckets.get(key);
    if (list) list.push(end); else buckets.set(key, [end]);
  }
  ends.forEach(a => {
    if (used.has(a)) return;
    let best: typeof a | undefined, gap = Infinity;
    const x = Math.floor(a.p[0] / cell), z = Math.floor(a.p[1] / cell);
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) for (const b of buckets.get(cellKey(x + dx, z + dz)) ?? []) {
      if (a.route === b.route || used.has(b) || !compatible(a.route.way, b.route.way)) continue;
      if (a.route.way.level !== b.route.way.level) continue;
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
  });
  return landings;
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
 * of positive rise. Ties between touching shoulders give way first, then the other inferred
 * ties. The roads of the cycle are then made steeper, up to ROAD_GRADE_MAX; the clearance is
 * cut, down to ROAD_CLEARANCE_MIN; one inferred from roads running over one another is dropped,
 * a crossing is built level.
 *
 * The graph stays between solves. Floors only rise and arcs are only added, so the next
 * solve starts from the settled heights and moves just what those lift.
 *
 * A city window has a hundred thousand stations and twice as many arcs. They lie here in flat
 * arrays, an arc under its number in `arcs`, and `heights` takes the result: reaching each one
 * through its own object cost far more than the sums.
 */
function heightSolver(nodes: Node[], arcs: Arc[], floors: Float64Array, heights: Float64Array) {
  const count = nodes.length;
  let from = new Int32Array(0), to = from, rise = new Float64Array(0);
  /** The arcs out of a station and into it, each a chain in the order they came: -1 ends it. */
  let outNext = from, inNext = from;
  const outFirst = new Int32Array(count).fill(-1), outLast = outFirst.slice(), inFirst = outFirst.slice(), inLast = outFirst.slice();
  /** the inferred ties and lateral clearances of one stretch: they are released together */
  const stretches = new Map<number, number[]>();
  /** the arc that holds a station up, -1 for its own floor */
  const parent = outFirst.slice(), q = new HeightQueue(), updates = new Uint32Array(count);
  const dirty = new Uint8Array(count), seen = new Uint32Array(count);
  const pending: number[] = [];
  /** arcs whose rise a conflict has changed since it was copied here */
  const eased: number[] = [];
  let known = 0, walk = 0;
  /** Take in the arcs added since; one that does not hold yet starts from its source. */
  function connect() {
    if (arcs.length > from.length) {
      const size = Math.ceil(arcs.length * 1.2), grown = (old: Int32Array) => { const array = new Int32Array(size); array.set(old); return array; };
      const rises = new Float64Array(size); rises.set(rise); rise = rises;
      from = grown(from); to = grown(to); outNext = grown(outNext); inNext = grown(inNext);
    }
    for (; known < arcs.length; known++) {
      const e = arcs[known], a = e.from, b = e.to;
      from[known] = a; to[known] = b; rise[known] = e.rise;
      outNext[known] = inNext[known] = -1;
      if (outLast[a] < 0) outFirst[a] = known; else outNext[outLast[a]] = known;
      if (inLast[b] < 0) inFirst[b] = known; else inNext[inLast[b]] = known;
      outLast[a] = inLast[b] = known;
      if ((e.kind === 'beside' || e.kind === 'gore') && e.group != null && e.group >= 0) {
        const stretch = stretches.get(e.group);
        if (stretch) stretch.push(known); else stretches.set(e.group, [known]);
      }
      if (heights[a] + e.rise > heights[b] + EPS) q.push(a, heights[a]);
    }
  }
  for (let id = 0; id < count; id++) { heights[id] = floors[id]; q.push(id, floors[id]); }
  function invalidate(id: number) {
    if (!dirty[id]) { dirty[id] = 1; pending.push(id); }
  }
  /** Lift what stands on this station: a station of the circle of arcs this closes, or -1. */
  function lift(id: number, h: number) {
    for (let k = outFirst[id]; k >= 0; k = outNext[k]) {
      const next = to[k], target = h + rise[k];
      if (target <= heights[next] + EPS) continue;
      heights[next] = target; parent[next] = k; q.push(next, target);
      if (++updates[next] < 4) continue;
      // Lifted again and again: see whether what holds it up leads back to itself.
      let v = next;
      for (walk++; parent[v] >= 0 && seen[v] !== walk; v = from[parent[v]]) seen[v] = walk;
      if (seen[v] === walk) return v;
    }
    return -1;
  }
  /** Every arc that still holds one of these stations. */
  const holding = (band: Uint8Array) => {
    const held: Arc[] = [];
    for (let k = 0; k < known; k++) if (rise[k] >= -1e8 && (band[from[k]] || band[to[k]])) held.push(arcs[k]);
    return held;
  };
  function solve(addJunctions?: () => void) {
    updates.fill(0);
    for (let id = 0; id < count; id++) {
      if (floors[id] <= heights[id]) continue;
      heights[id] = floors[id];
      parent[id] = -1;
      q.push(id, floors[id]);
    }
    connect();
    for (;;) {
      for (const k of eased) rise[k] = arcs[k].rise;
      eased.length = 0;
      // Only heights derived from a relaxed bound can fall. Replay their
      // incoming constraints, keeping the rest of the propagation queue.
      for (const id of pending) {
        for (let k = outFirst[id]; k >= 0; k = outNext[k]) if (parent[to[k]] === k) invalidate(to[k]);
        heights[id] = floors[id];
        parent[id] = -1;
        updates[id] = 0;
      }
      for (const id of pending) {
        q.push(id, heights[id]);
        for (let k = inFirst[id]; k >= 0; k = inNext[k]) if (!dirty[from[k]]) q.push(from[k], heights[from[k]]);
      }
      for (const id of pending) dirty[id] = 0;
      pending.length = 0;
      let cycle: Arc[] | undefined;
      const top = { id: 0, h: 0 };
      while (q.size && !cycle) {
        const { id, h } = q.pop(top);
        if (h !== heights[id]) continue;
        const start = lift(id, h);
        if (start < 0) continue;
        cycle = [];
        let v = start;
        do { eased.push(parent[v]); cycle.push(arcs[parent[v]]); v = from[parent[v]]; } while (v !== start);
      }
      if (!cycle) {
        if (!addJunctions) return;
        // Reuse the settled graph. Only the sources of new constraints
        // can start another propagation, even across a chain of junctions.
        const start = arcs.length;
        addJunctions();
        if (arcs.length === start) return;
        connect();
        continue;
      }
      for (const e of cycle) invalidate(e.to);
      // Finish the interrupted scan if the cycle was upstream.
      if (!dirty[top.id]) q.push(top.id, heights[top.id]);
      let excess = cycle.reduce((sum, e) => sum + e.rise, 0);
      if (excess <= 0) throw new Error('Contradictory road clearance topology');
      const margin = 1e-6;
      // Shoulders that merely touch are level for looks. Held through a junction of several
      // storeys, such ties led from one bridge to the next and pressed a road into the deck over it.
      // (what `eased` holds here is the cycle, by the numbers of its arcs)
      const loose = eased.filter(k => arcs[k].loose);
      if (loose.length) {
        const freed = new Set(loose);
        for (const k of loose) for (const mate of stretches.get(arcs[k].group!) ?? []) if (arcs[mate].loose) freed.add(mate);
        for (const k of freed) {
          if (parent[to[k]] === k) invalidate(to[k]);
          arcs[k].rise = -1e9;
          arcs[k].loose = false;
          eased.push(k);
        }
        continue;
      }
      // Two nearby approaches may belong to separate storeys. Drop that
      // inferred tie before letting it pull the lower road up onto a bridge.
      // A real junction or a shared bridge deck takes priority over a
      // clearance inferred solely from roads running beside one another.
      const beside = cycle.some(e => e.kind === 'beside');
      const inferred = cycle.some(e => e.kind === 'gore' && e.group != null && e.group >= 0);
      // A chain of neighbouring lanes alone cannot prove a connection
      // between different storeys. Retain the headroom in that case.
      const keepClearance = cycle.some(e => e.parallelApproach) || (inferred && cycle.some(e => e.stacked));
      const give = beside && !keepClearance ? 'beside' : 'gore';
      const conflicts = cycle.filter(e => e.kind === give);
      // Nonnegative groups come from nearby ribbons, negative groups
      // from a shared junction. A neighbour can peel away from a fork
      // without forcing the two branches of the fork itself apart.
      const lateral = conflicts.filter(e => e.group != null && e.group >= 0);
      if (!beside && lateral.some(e => e.parallelApproach)) {
        for (const e of lateral) if (e.parallelApproach) e.rise = -1e9;
        continue;
      }
      // What merely runs beside a road comes apart from it at once. What lies in one asphalt does so only
      // when the roads are as steep as they may be, and before a bridge loses its headroom.
      const neighbours = lateral.filter(e => !e.oneRoad), oneRoad = lateral.length > 0 && !neighbours.length;
      const release = new Set((oneRoad ? lateral : neighbours).map(e => e.group!));
      const letGo = () => {
        for (const group of release) for (const k of stretches.get(group)!) {
          if (parent[to[k]] === k) invalidate(to[k]);
          arcs[k].rise = -1e9;
          eased.push(k);
        }
      };
      // Headroom along the way gives in like any other: steeper roads first, then less of
      // it, and only then none at all.
      const patient = give === 'beside';
      if (release.size && !patient && !oneRoad) {
        letGo();
        continue;
      }
      // steeper roads round the cycle, each by the same share of what it has left up to the limit
      const steeper = cycle.filter(e => !e.kind && !e.rail && e.length > 0 && ROAD_GRADE_MAX * e.length + e.rise > margin);
      if (steeper.length) {
        const room = steeper.reduce((sum, e) => sum + ROAD_GRADE_MAX * e.length + e.rise, 0);
        const share = Math.min(1, (excess + margin) / room);
        for (const e of steeper) e.rise -= (ROAD_GRADE_MAX * e.length + e.rise) * share;
        if (room >= excess + margin) continue;
        // as steep as they go and still short: the rest gives in this same round
        excess -= room;
      }
      if (oneRoad && !patient) {
        letGo();
        continue;
      }
      const clearances = cycle.filter(e => (e.kind === 'clear' || (patient && e.kind === 'beside')) && e.rise > 0);
      const requested = clearances.reduce((sum, e) => sum + e.rise, 0);
      const scale = requested > 0 ? 1 - (excess + margin) / requested : 0;
      if (requested > 0 && clearances.every(e => e.rise * scale >= ROAD_CLEARANCE_MIN)) {
        for (const clearance of clearances) clearance.rise *= scale;
        continue;
      }
      if (release.size) {
        letGo();
        continue;
      }
      // Drop only the impossible part of a shared fork after exhausting
      // grade and headroom. The other arms still have to meet.
      if (conflicts.length) {
        for (const e of conflicts) e.rise = -1e9;
        continue;
      }
      if (!requested) throw new Error('Contradictory road clearance topology');
      // no storey fits: the crossing that has least already is built level (both ways: one height)
      const level = clearances.reduce((least, e) => {
        if (e.rise !== least.rise) return e.rise < least.rise ? e : least;
        const p = nodes[e.to].p, q = nodes[least.to].p;
        return p[0] < q[0] || (p[0] === q[0] && p[1] < q[1]) ? e : least;
      });
      level.rise = 0; level.kind = 'level';
      arcs.push({ from: level.to, to: level.from, rise: 0, length: 0, kind: 'level' });
      connect();
    }
  }
  return { solve, holding };
}

/** Fade toward ground contact over 24 metres. */
const EVEN_FADE = 24;

/** Fill and average over one nominal station spacing on each side.
 * Only upward corrections become lower bounds for the next solve. */
function evenDeck(route: Route, nodes: Node[], bases: Float64Array, heights: Float64Array, target: Map<number, number>, bridge: boolean, meters: (a: RoadPoint, b: RoadPoint) => number) {
  const ids = route.nodes;
  // a bridge all along; on the ground, only a real ramp up to one (a junction snapped a few
  // centimetres up on a slope is a street, and evening it raised a hump in it)
  const raised = (id: number) => bridge || heights[id] - bases[id] > 1;
  const onGround = (id: number) => heights[id] - bases[id] < 0.3;
  let i = 0;
  while (i < ids.length) {
    if (!raised(ids[i])) { i++; continue; }
    let j = i;
    while (j + 1 < ids.length && raised(ids[j + 1])) j++;
    const lo = Math.max(0, i - 1), hi = Math.min(ids.length - 1, j + 1);
    const s = [0];
    for (let n = lo + 1; n <= hi; n++) s.push(s[s.length - 1] + meters(nodes[ids[n - 1]].p, nodes[ids[n]].p));
    const h = ids.slice(lo, hi + 1).map(id => heights[id]);
    // A structural span carries the road between its bearings. Keep the
    // straight grade between them as a lower bound, even on dry land where
    // the ground below can sag and rise again underneath a ramp.
    if (bridge && !route.partial && s[s.length - 1] > 0) {
      const grade = (h[h.length - 1] - h[0]) / s[s.length - 1];
      for (let n = 1; n + 1 < h.length; n++) {
        const chord = h[0] + grade * s[n];
        if (chord <= h[n]) continue;
        const id = ids[lo + n];
        target.set(id, Math.max(target.get(id) ?? -Infinity, chord));
        h[n] = chord;
      }
    }
    // Let a span share its lift, without copying a higher hillside onto the low
    // abutment. On flat land this is the usual peak of the deck profile.
    const base = (m: number) => bases[ids[lo + m]];
    // Sample the continuous profile at the window limits. A station
    // crossing the limit by a millimetre must not change the whole window.
    function peak(n: number, step: number) {
      let high = h[n];
      const sample = (height: number, ground: number) => height - Math.max(0, ground - base(n));
      for (let m = n+step; m >= 0 && m < h.length; m += step) {
        const d = Math.abs(s[m]-s[n]);
        if (d <= STEP) high = Math.max(high, sample(h[m], base(m)));
        else {
          const prev = m-step;
          const t = (d-STEP) / Math.abs(s[m]-s[prev]);
          return Math.max(high, sample(h[m] + t * (h[prev] - h[m]), base(m) + t * (base(prev) - base(m))));
        }
      }
      return high;
    }
    // On approaches fill only actual dips so a straight descent stays straight.
    const fill = h.map((_, n) => (bridge ? Math.max : Math.min)(peak(n, -1), peak(n, 1)));
    // the stations on the ground either side (not a route end that runs on raised) hold
    const groundLo = lo < i || onGround(ids[lo]) ? 0 : -Infinity, groundHi = hi > j || onGround(ids[hi]) ? s[s.length - 1] : Infinity;
    for (let n = i - lo; n <= j - lo; n++) {
      let sum = 0, weight = 0;
      // Integrate by length so an extra junction station has no extra vote.
      for (const step of [-1, 1]) for (let m = n + step; m >= 0 && m < h.length; m += step) {
        const prev = m-step, length = Math.abs(s[m]-s[prev]);
        const room = STEP-Math.abs(s[prev]-s[n]);
        if (room <= 0) break;
        if (!length) continue;
        const used = Math.min(room,length);
        sum += used*(fill[prev] + 0.5*(fill[m]-fill[prev])*used/length);
        weight += used;
      }
      if (!weight) continue;
      const fade = Math.min(1, Math.min(s[n] - groundLo, groundHi - s[n]) / EVEN_FADE);
      const even = h[n] + (sum / weight - h[n]) * fade;
      const id = ids[lo + n];
      if (even > h[n] + 0.01) target.set(id, Math.max(target.get(id) ?? -Infinity, even));
    }
    i = j + 1;
  }
}

/** vertical curves: how many times the profile is eased, and how far (m) a deck may go down and up for it */
const EASE_PASSES = 4, EASE_DOWN = 0.5, EASE_UP = 0.5, EASE_REACH = 2 * STEP;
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
function easeProfile(nodes: Node[], edges: Edge[], routes: Route[], holding: (band: Uint8Array) => Arc[], bases: Float64Array, bed: Float64Array, h: Float64Array, spans: (route: Route) => boolean) {
  const count = nodes.length;
  // 0 is fixed, 1 is the deck, 2 its approach: EASE_REACH of road, however many stations that is.
  const band = new Uint8Array(count), off = new Float64Array(count).fill(Infinity);
  const active: number[] = [];
  routes.forEach(route => {
    const bridge = spans(route);
    for (const id of route.nodes) if (!band[id] && (bridge || h[id] - bases[id] > APPROACH_LIFT)) {
      band[id] = 1;
      off[id] = 0;
      active.push(id);
    }
  });
  if (!active.length) return;
  const queue = active.slice();
  for (const id of queue) for (const index of nodes[id].edges) {
    const w = otherEnd(edges[index], id), d = off[id] + edges[index].length;
    if (d > EASE_REACH + EPS || d >= off[w]) continue;
    off[w] = d;
    queue.push(w);
    if (!band[w]) { band[w] = 2; active.push(w); }
  }
  // Only these stations can change in any pass. Keep fixed neighbours as
  // boundary values, without building a second copy of the entire graph.
  const around = new Array<[number, number][]>(count);
  for (const id of active) {
    const near = new Map<number, number>();
    for (const index of nodes[id].edges) {
      const e = edges[index], w = otherEnd(e, id);
      if (w !== id) near.set(w, Math.min(near.get(w) ?? Infinity, e.length));
    }
    around[id] = [...near];
  }
  // a junction is eased along each road that runs through it
  const through = new Array<[number, number, number, number][]>(count);
  routes.forEach(route => {
    for (let k = 1; k + 1 < route.nodes.length; k++) {
      const id = route.nodes[k], a = route.nodes[k - 1], b = route.nodes[k + 1];
      if (!band[id] || around[id].length < 3 || a === b) continue;
      const la = around[id].find(([w]) => w === a)?.[1], lb = around[id].find(([w]) => w === b)?.[1];
      if (la != null && lb != null) (through[id] ??= []).push([a, la, b, lb]);
    }
  });
  // A curve has a station every other metre and a straight one every eight. Look as far along the road on
  // either, or a crest on a bend would hardly be rounded at all.
  type Look = { a: number; b: number; t: number; run: number };
  const look = (id: number, first: number, length: number): Look => {
    let from = id, to = first, run = length, last = length;
    while (run < STEP && around[to]?.length === 2) {
      const [next, more] = around[to][0][0] === from ? around[to][1] : around[to][0];
      if (next === id) break;
      from = to; to = next; last = more; run += more;
    }
    const over = Math.max(0, run - STEP);
    return { a: from, b: to, t: last > 0 ? 1 - over / last : 1, run: run - over };
  };
  const looks = new Array<[Look, Look][]>(count);
  for (const id of active) {
    if (around[id].length === 2) looks[id] = [[look(id, ...around[id][0]), look(id, ...around[id][1])]];
    else if (through[id]) looks[id] = through[id].map(([a, la, b, lb]) => [look(id, a, la), look(id, b, lb)]);
  }
  // Some forty rounds go over all that holds these stations: its ends and the rise it needs, side by side.
  const ends: number[] = [], needs: number[] = [];
  for (const arc of holding(band)) {
    ends.push(arc.from, arc.to);
    needs.push(arc.kind === 'clear' || arc.kind === 'beside' ? Math.max(Math.min(arc.rise, ROAD_CLEARANCE_MIN), arc.rise - ROAD_CREST_GIVE) : arc.rise);
  }
  const solved = h.slice(), next = h.slice();
  const up = new Float64Array(count), down = new Float64Array(count);
  const broken = () => {
    let any = false;
    for (let k = 0; k < needs.length; k++) {
      const from = ends[k * 2], to = ends[k * 2 + 1], short = needs[k] - (h[to] - h[from]);
      if (short <= 1e-9) continue;
      // as solved it held: the upper end has come down, the lower gone up, and each returns its share
      const a = Math.max(0, solved[to] - h[to]), b = Math.max(0, h[from] - solved[from]);
      if (a + b <= 0) continue;
      any = true;
      up[to] = Math.max(up[to], short * a / (a + b)); down[from] = Math.max(down[from], short * b / (a + b));
    }
    return any;
  };
  // (only a station that has moved returns anything, and only these move)
  const giveBack = (id: number) => { h[id] += up[id] - down[id]; up[id] = down[id] = 0; };
  const ease = (id: number) => {
    if (!looks[id]) return;
    let line = 0;
    for (const [p, q] of looks[id]) {
      const hp = h[p.a] + (h[p.b] - h[p.a]) * p.t, hq = h[q.a] + (h[q.b] - h[q.a]) * q.t;
      line += p.run + q.run > 0 ? (hp * q.run + hq * p.run) / (p.run + q.run) : h[id];
    }
    line /= looks[id].length;
    const deck = band[id] === 1, foot = solved[id] + EASE_FOOT;
    const low = Math.max(bed[id], solved[id] - (deck ? EASE_DOWN : 0));
    // Another road that joins at the foot stays on the ground.
    const high = deck ? solved[id] + EASE_UP : around[id].length < 3 ? foot : Math.min(foot, Math.max(solved[id], bases[id] + 0.9 * DRAPED_TOLERANCE));
    next[id] = Math.min(high, Math.max(low, h[id] + (line - h[id]) / 2));
  };
  for (let pass = 0; pass < EASE_PASSES; pass++) {
    active.forEach(ease);
    for (const id of active) h[id] = next[id];
    for (let round = 0; round < 12 && broken(); round++) active.forEach(giveBack);
    for (const id of active) next[id] = h[id];
  }
}

/** Interpolate the already solved section at a tile cut. Both new edges inherit
 * the original edge's ground/deck classification, even at the foot of a ramp. */
function cutProfile(cut: RoadPoint, start: number, node: number, pts: RoadPoint[], ids: number[],
  frames: RoadPoint[], values: number[][], raised: boolean[]) {
  let best = Infinity, at = start, t = 0;
  for (let i = start + 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], u = project(cut[0], cut[1], a, b);
    const d = Math.hypot(a[0] + u * (b[0] - a[0]) - cut[0], a[1] + u * (b[1] - a[1]) - cut[1]);
    if (d < best) { best = d; at = i; t = u; }
  }
  if (t <= 1e-8) return Math.max(start, at - 1);
  if (t >= 1 - 1e-8) return at;
  for (const array of [pts, frames]) {
    const a = array[at - 1], b = array[at];
    array.splice(at, 0, [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]);
  }
  // Preserve the exact tile coordinate. A tiny negative x selects the west DEM.
  if (best <= EPS) pts[at] = cut;
  for (const a of values) a.splice(at, 0, a[at - 1] + t * (a[at] - a[at - 1]));
  ids.splice(at, 0, node);
  raised.splice(at, 0, raised[at]);
  return at;
}

/** A footbridge stays up this far (m) to each side of what it goes over, and all the way
 * from one crossing to the next when they are no further apart than this. */
const CROSSING_REACH = 40, CROSSING_GAP = 160;

/**
 * A boardwalk through dunes or beside a road is tagged a bridge from end to end, and one road
 * under it made a covered crossing of the whole walk: level for kilometres, at the height of
 * its highest point (31 m over the fields by Montemor). It is a crossing only near what it
 * goes over. The rest of it is cut off here and lies on the ground.
 */
function groundWalks(routes: Route[], meters: (a: RoadPoint, b: RoadPoint) => number, k: number, scale: number) {
  const walks = routes.filter(r => r.way.foot && r.way.bridge);
  if (!walks.length) return;
  const along = new Map<Route, { s: number[]; over: number[] }>();
  for (const r of walks) {
    const s = [0];
    for (let i = 1; i < r.pts.length; i++) s.push(s[i - 1] + meters(r.pts[i - 1], r.pts[i]));
    along.set(r, { s, over: [] });
  }
  if (![...along.values()].some(({ s }) => s[s.length - 1] > 2 * CROSSING_REACH)) return;
  const segments: Segment[] = [];
  for (const route of routes) if (!route.way.foot || route.way.bridge)
    for (let i = 0; i + 1 < route.pts.length; i++) segments.push({ route, i, a: route.pts[i], b: route.pts[i + 1] });
  segmentPairs(segments, 64 * scale, scale, (a, b) => {
    if (a.route.way.foot === b.route.way.foot) return;
    const [walk, road] = a.route.way.foot ? [a, b] : [b, a];
    if (road.route.way.bridge && walk.route.way.level <= road.route.way.level) return;
    const ax = walk.b[0] - walk.a[0], az = walk.b[1] - walk.a[1], bx = road.b[0] - road.a[0], bz = road.b[1] - road.a[1];
    const den = ax * bz - az * bx, dx = road.a[0] - walk.a[0], dz = road.a[1] - walk.a[1];
    if (Math.abs(den) <= EPS) return;
    const t = (dx * bz - dz * bx) / den, u = (dx * az - dz * ax) / den;
    if (t < -EPS || t > 1 + EPS || u < -EPS || u > 1 + EPS) return;
    const { s, over } = along.get(walk.route)!;
    over.push(s[walk.i] + (s[walk.i + 1] - s[walk.i]) * t);
  });
  // The map cuts one walk into many: carry the distance to the nearest crossing across its joints.
  const keyOf = (p: RoadPoint) => `${Math.round(p[0] * 1e6)},${Math.round(p[1] * 1e6)}`;
  const near = new Map<string, number>();
  for (let changed = true; changed;) {
    changed = false;
    for (const [r, { s, over }] of along) {
      const start = near.get(keyOf(r.pts[0])) ?? Infinity, length = s[s.length - 1];
      const end = near.get(keyOf(r.pts[r.pts.length - 1])) ?? Infinity;
      r.pts.forEach((p, i) => {
        const d = Math.min(start + s[i], end + length - s[i], ...over.map(at => Math.abs(at - s[i])));
        if (d < CROSSING_GAP && d < (near.get(keyOf(p)) ?? Infinity) - 1e-3) { near.set(keyOf(p), d); changed = true; }
      });
    }
  }
  for (const [r, { s, over }] of along) {
    const length = s[s.length - 1];
    const seeds = [...over, -(near.get(keyOf(r.pts[0])) ?? Infinity), length + (near.get(keyOf(r.pts[r.pts.length - 1])) ?? Infinity)].sort((a, b) => a - b);
    // the stretches out of reach of every crossing
    const low: [number, number][] = [];
    for (let i = 1; i < seeds.length; i++) {
      const from = Math.max(0, seeds[i - 1] + CROSSING_REACH), to = Math.min(length, seeds[i] - CROSSING_REACH);
      if (seeds[i] - seeds[i - 1] > CROSSING_GAP && to - from > 1) low.push([from, to]);
    }
    if (!low.length) continue;
    const cut = (from: number, to: number): RoadPoint[] => {
      const at = (d: number): RoadPoint => {
        let i = 1;
        while (i < s.length - 1 && s[i] < d) i++;
        const t = (d - s[i - 1]) / (s[i] - s[i - 1] || 1), a = r.pts[i - 1], b = r.pts[i];
        return t <= 1e-9 ? a : t >= 1 - 1e-9 ? b : [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      };
      return [at(from), ...r.pts.filter((_, i) => s[i] > from + 1e-6 && s[i] < to - 1e-6), at(to)];
    };
    // A walk joined across the tile border changes its owner on the way: each piece keeps its own.
    const owners = (r.way.tileCuts ?? []).map(cut => {
      const x = cut.at.x * k, z = cut.at.y * k;
      let best = Infinity, at = 0;
      for (let i = 1; i < r.pts.length; i++) {
        const a = r.pts[i - 1], b = r.pts[i], t = project(x, z, a, b);
        const d = Math.hypot(a[0] + t * (b[0] - a[0]) - x, a[1] + t * (b[1] - a[1]) - z);
        if (d < best) { best = d; at = s[i - 1] + (s[i] - s[i - 1]) * t; }
      }
      return { cut, s: at };
    });
    const pieces: Route[] = [];
    const piece = (from: number, to: number, grounded: boolean) => {
      const tileCuts = owners.filter(o => o.s > from + 1e-6 && o.s < to - 1e-6).map(o => o.cut);
      pieces.push({ ...r, id: owners.filter(o => o.s <= from + 1e-6).at(-1)?.cut.nextId ?? r.id,
        way: r.way.tileCuts ? { ...r.way, tileCuts: tileCuts.length ? tileCuts : undefined } : r.way,
        pts: cut(from, to), cuts: [], nodes: [], grounded });
    };
    let done = 0;
    for (const [from, to] of [...low, [length, length]]) {
      if (from - done > 1e-6) piece(done, from, false);
      if (to > from) piece(from, to, true);
      done = to;
    }
    routes.splice(routes.indexOf(r), 1, ...pieces);
  }
}

/** Decide connectivity before assigning grades. Contacts between distinct
 * storeys stay separate, even when both pass through the same map point. */
function buildRoadGraph(ways: Map<number, RoadWay>, extent: number, span: number, at: RoadSurfaces) {
  const k = span / extent;
  // Evaluate the scale at the segment itself. Using the tile centre
  // can give the same span a different number of stations across a cut.
  const meters = (a: RoadPoint, b: RoadPoint) =>
    distance(a,b) * (at.metersAtZ?.((a[1]+b[1])/2) ?? 1/at.toMerc);
  const routes: Route[] = [];
  for (const [id, way] of ways) for (const line of way.lines) {
    const pts = line.map(p => [p.x * k, p.y * k] as RoadPoint).filter((p, i, ps) => !i || distance(p, ps[i - 1]) > EPS);
    if (pts.length >= 2) routes.push({ id, way,
      half: (way.half ?? (way.foot ? 1 : way.rail ? 3.4 : 4.2)) * at.toMerc, original: way.originals?.get(line), pts,
      partial: way.bridge && partialSpan(line, extent), cuts: [], nodes: [] });
  }
  groundWalks(routes, meters, k, at.toMerc);
  // Stable geometry ordering also makes ambiguous same-layer crossings stable
  // when neighbouring tiles assign different local feature indexes.
  // the key once per route, not twice per comparison (a geometry key joins every point)
  const keys = new Map<Route, string>();
  const routeKey = (r: Route) => {
    let key = keys.get(r);
    if (key == null) keys.set(r, key = r.way.source ?? r.pts.map(p => p.join(',')).sort().join(';'));
    return key;
  };
  const comparePoint = (a: RoadPoint, b: RoadPoint) => a[0] - b[0] || a[1] - b[1];
  routes.sort((a, b) => a.way.level - b.way.level || routeKey(a).localeCompare(routeKey(b)) ||
    comparePoint(a.pts[0], b.pts[0]) || comparePoint(a.pts.at(-1)!, b.pts.at(-1)!) || a.id - b.id);
  const rank = new Map(routes.map((r, i) => [r, i]));
  const landings = connectEnds(routes, at.toMerc);
  const attached = (s: Segment, t: number) => landings.has(t < 0.5 ? s.a : s.b);
  const snap = 1.5 * at.toMerc;
  // With simplified tile coordinates a T can end just beyond the through
  // line. Trim only the terminal overrun, measured along the incoming arm.
  const tipAt = (s: Segment, t: number) => {
    const tip = t < 0.5 ? 0 : 1;
    return endpoint(s, tip) && Math.abs(t - tip) * distance(s.a, s.b) <= snap ? tip : t;
  };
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
  segmentPairs(segments, 64 * at.toMerc, snap, (a, b) => {
    const aw = a.route.way, bw = b.route.way;
    // Two roads on the ground that cross on one level are a junction, whether or not the tile
    // kept the vertex they share (a merged or simplified line may have lost it). Left unjoined
    // they were two roads to the solver, and once one was raised towards a bridge they met with
    // a step of metres between them. Roads on the ground on different levels do not meet.
    if ((aw.underpass || bw.underpass) && !aw.bridge && !bw.bridge && !compatible(aw, bw)) return;
    const ground = !aw.bridge && !bw.bridge && !aw.underpass && !bw.underpass;
    // At a level crossing keep the two routes independent (different
    // widths, grades and traffic), but sample both at the intersection.
    const crossing = ground && !aw.foot && !bw.foot && (aw.level === bw.level
      ? !!aw.rail !== !!bw.rail && align(a, b) < 0.95
      : !aw.rail && !bw.rail && align(a, b) < 0.8);
    if (ground && !crossing && (aw.level !== bw.level || !compatible(aw, bw))) return;
    const ax = a.b[0] - a.a[0], az = a.b[1] - a.a[1], bx = b.b[0] - b.a[0], bz = b.b[1] - b.a[1];
    const den = ax * bz - az * bx;
    if (Math.abs(den) > EPS) {
      const dx = b.a[0] - a.a[0], dz = b.a[1] - a.a[1];
      const ta = (dx * bz - dz * bx) / den, tb = (dx * az - dz * ax) / den;
      if (ta >= -EPS && ta <= 1 + EPS && tb >= -EPS && tb <= 1 + EPS) {
        const t = Math.max(0, Math.min(1, ta)), u = Math.max(0, Math.min(1, tb));
        if (crossing) {
          addContact(a, t, b, u, false);
          return;
        }
        const endA = endpoint(a, t), endB = endpoint(b, u), end = endA || endB;
        if (!end && aw.level === bw.level && compatible(aw, bw)) {
          const ta = tipAt(a, t), tb = tipAt(b, u);
          if (ta !== t || tb !== u) {
            // Keep the through axis in place. A second projection here
            // would create a tiny dogleg and a contradictory overpass.
            if (ta !== t) addContact(b, tb, a, ta, true);
            else addContact(a, ta, b, tb, true);
            return;
          }
        }
        const vertex = (t < EPS || t > 1 - EPS) && (u < EPS || u > 1 - EPS);
        // A confirmed landing can be directly over a street. Crossing its
        // unsplit axis there does not give the ramp a second destination.
        const landing = aw.bridge !== bw.bridge && end && (vertex || (endA && !attached(a, t)) || (endB && !attached(b, u)));
        const join = ground || (compatible(aw, bw) && ((aw.level === bw.level && (vertex || end || align(a, b) > TANGENT_COS)) || landing || (endA && endB)));
        addContact(a, t, b, u, join);
        return;
      }
    }
    // Collinear continuations, and T junctions whose split is absent from the
    // other polyline. Only endpoints may snap; parallel interior lanes stay apart.
    if (ground && aw.level !== bw.level) return;
    for (const [s, other] of [[a, b], [b, a]]) for (const t of [0, 1]) {
      if (!endpoint(s, t)) continue;
      const p = point(s, t), u = project(p[0], p[1], other.a, other.b), d = distance(p, point(other, u));
      if (d > snap || !compatible(s.route.way, other.route.way)) continue;
      // An existing bridge landing belongs to its approaches. Pulling it
      // onto the road below via a nearby approach merges the levels again.
      if (attached(s, t) && (d > EPS || (aw.level !== bw.level && u > EPS && u < 1 - EPS))) continue;
      // A ramp can change layer at an exact join. A nearby tip may instead
      // belong to a street junction directly underneath the deck.
      if (aw.level !== bw.level && (d > EPS || (aw.bridge === bw.bridge && !endpoint(other, u)))) continue;
      // The unbroken street is drawn from its original centreline. Snap
      // a simplified tip onto that line, keeping the through arm in place.
      if (ground && d > EPS && u > EPS && u < 1 - EPS) addContact(other, u, s, t, true);
      else addContact(s, t, other, u, true);
    }
  });

  const nodes: Node[] = [], parent: number[] = [];
  // a bridge's deck stands clear of the water under it: a long span over a river by
  // ~2 m, a short one over a brook or a ditch by under a metre (2 m there left the deck
  // hanging over the banks like a platform)
  const waterClearance = (route: Route) => {
    let length = 0;
    for (let i = 1; i < route.pts.length; i++) length += meters(route.pts[i - 1], route.pts[i]);
    return length < 25 ? 0.8 : length < 60 ? 0.8 + (length - 25) / 35 * 1.4 : 2.2;
  };
  const makeNode = (p: RoadPoint, route: Route) => {
    const way = route.way;
    const id = nodes.length, base = at.driveAt(...p), water = way.bridge ? at.waterAt(...p) : null;
    nodes.push({ p, base, floor: water != null && at.groundAt(...p) < water - 1 ? Math.max(base, water + waterClearance(route)) : base, h: base, half: route.half, edges: [], cap: way.foot ? 0 : SQUEEZE * at.toMerc });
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
  const placed: number[] = [], placedNodes: number[] = [];
  for (const route of routes) {
    route.cuts.forEach((cuts, i) => {
      const a = route.pts[i], b = route.pts[i + 1];
      const n = Math.max(1, Math.ceil(meters(a, b) / STEP));
      for (let c = 2; c < cuts.length; c++) {
        const cut = cuts[c];
        let at = c;
        for (; at > 0 && cuts[at - 1].t > cut.t; at--) cuts[at] = cuts[at - 1];
        cuts[at] = cut;
      }
      let previous = -1, node = -1;
      placed.length = placedNodes.length = 0;
      // The regular stations are in order already: take them in between the contacts.
      for (let c = 0, j = 1; c < cuts.length || j < n;) {
        const cut = j < n && (c === cuts.length || j / n < cuts[c].t) ? null : cuts[c++], t = cut ? cut.t : j++ / n;
        if (Math.abs(t - previous) > EPS) {
          node = t < EPS && i > 0 ? route.nodes[route.nodes.length - 1] : makeNode([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], route);
          if (t > EPS || i === 0) route.nodes.push(node);
          previous = t;
        }
        placed.push(t); placedNodes.push(node);
        if (!cut) continue;
        // a contact belongs to the first station within reach of its own rounding
        let first = placed.length - 1;
        while (first > 0 && t - placed[first - 1] < EPS * 2) first--;
        cut.node = placedNodes[first];
      }
    });
  }
  const contactNode = (s: Segment, t: number) => {
    const cuts = s.route.cuts[s.i];
    let i = 0;
    while (cuts[i].t !== t) i++;
    return cuts[i].node!;
  };
  // A pedestrian overpass changes storeys at its entrances. Follow split bridge
  // lines through bends, stopping before the first ordinary sidewalk. Leave
  // paths across streams on the terrain-following profile.
  const galleries = new Set<Route>();
  const links = new Map<Route, Route[]>();
  const footSpan = (r: Route) => r.way.foot && r.way.bridge;
  for (const c of contacts) {
    const a = c.a.route, b = c.b.route;
    if (c.join && footSpan(a) && footSpan(b)) {
      for (const [r, other] of [[a, b], [b, a]]) {
        const list = links.get(r) ?? [];
        list.push(other);
        links.set(r, list);
      }
    } else if (a.way.foot !== b.way.foot) {
      const [path, road] = a.way.foot ? [a, b] : [b, a];
      if (footSpan(path) && (!road.way.bridge || path.way.level > road.way.level)) galleries.add(path);
    }
  }
  for (const r of galleries) for (const next of links.get(r) ?? []) if (!next.grounded) galleries.add(next);
  const sameStorey = (a: Route, b: Route) => galleries.has(a) === galleries.has(b);
  for (const c of contacts) if (c.join && sameStorey(c.a.route, c.b.route)) union(contactNode(c.a, c.ta), contactNode(c.b, c.tb));
  // Shared original vertices connect bridge approaches across arbitrary chains,
  // including ground segments that never geometrically cross a bridge themselves.
  const places = new PointIndex(segments.length), vertices: { node: number; route: Route; end: boolean }[][] = [];
  for (const r of routes) r.pts.forEach((p, i) => {
    const node = i === r.pts.length - 1 ? r.nodes[r.nodes.length - 1] : r.cuts[i][0].node!;
    const list = vertices[placeOf(places, p)] ??= [], end = i === 0 || i === r.pts.length - 1;
    for (const v of list) {
      const a = r.way, b = v.route.way;
      if (!compatible(a, b) || !sameStorey(r, v.route)) continue;
      // The layer may end at the exact node where a ramp joins a through
      // street (often a closed roundabout). A crossing of two interiors
      // on different levels still has no connection.
      // The end of a mapped slip road can also merge into a through
      // viaduct. Require this exact vertex, never a nearby projection.
      const portal = !a.foot && !a.rail && (
        ((end || v.end) && !a.bridge && !b.bridge) ||
        (a.bridge && b.bridge && ((end && a.ramp) || (v.end && b.ramp)))
      );
      if (a.level === b.level || (end && v.end) || ((end || v.end) && a.bridge !== b.bridge) || portal) union(node, v.node);
    }
    list.push({ node, route: r, end });
  });
  for (const route of routes) {
    route.nodes = route.nodes.map(root).filter((id, i, ids) => i === 0 || id !== ids[i - 1]);
  }
  const station = (s: Segment, t: number) => root(contactNode(s, t));
  return { k, meters, routes, rank, contacts, nodes, galleries, station };
}

type RoadGraph = ReturnType<typeof buildRoadGraph>;
type Piece = { /** its number */ i: number; a: number; b: number; route: Route };

/** Index the same segments for the clearance solve and the later width solve. */
function roadPieces({ nodes, routes }: RoadGraph, scale: number) {
  const pieceCell = 32 * scale, pieceCells = new Map<number, Piece[]>(), none: Piece[] = [];
  /** x, z, dx, dz and the length squared of every piece, by its number: asked for a million times */
  const lines: number[] = [];
  const widest = routes.reduce((most, r) => Math.max(most, r.half), 0);
  const piecesNear = (p: RoadPoint) => pieceCells.get(cellKey(Math.floor(p[0] / pieceCell), Math.floor(p[1] / pieceCell))) ?? none;
  /** where p lies against a piece: its distance from the axis and how far along (null past either
   * end). Most of a cell is out of reach of any one station: null too for a piece beyond `reach`. */
  const against = (p: RoadPoint, piece: Piece, reach: number) => {
    const at = piece.i * 5, ox = p[0] - lines[at], oz = p[1] - lines[at + 1], dx = lines[at + 2], dz = lines[at + 3], len2 = lines[at + 4];
    if (len2 < EPS * EPS) return null;
    const t = (ox * dx + oz * dz) / len2;
    if (t < 0 || t > 1) return null;
    const x = ox - t * dx, z = oz - t * dz;
    // (a hair wider than the reach: the caller draws the exact line)
    return x * x + z * z > reach * reach * (1 + EPS) ? null : { t, d: hypot(x, z) };
  };
  const runsAlongside = (route: Route, station: number, piece: Piece, cosine = 0.96) => {
    const ids = route.nodes;
    const p = nodes[ids[Math.max(0, station - 1)]].p, q = nodes[ids[Math.min(station + 1, ids.length - 1)]].p;
    const u = nodes[piece.a].p, v = nodes[piece.b].p;
    return Math.abs(directionCosine(p, q, u, v)) > cosine;
  };
  function insert(a: number, b: number, route: Route) {
    const piece: Piece = { i: lines.length / 5, a, b, route }, p = nodes[a].p, q = nodes[b].p, pad = widest * 2;
    const dx = q[0] - p[0], dz = q[1] - p[1];
    lines.push(p[0], p[1], dx, dz, dx * dx + dz * dz);
    const right = Math.floor((Math.max(p[0], q[0]) + pad) / pieceCell), far = Math.floor((Math.max(p[1], q[1]) + pad) / pieceCell);
    for (let cx = Math.floor((Math.min(p[0], q[0]) - pad) / pieceCell); cx <= right; cx++) {
      for (let cz = Math.floor((Math.min(p[1], q[1]) - pad) / pieceCell); cz <= far; cz++) {
        const key = cellKey(cx, cz), list = pieceCells.get(key);
        if (list) list.push(piece); else pieceCells.set(key, [piece]);
      }
    }
  }
  return { insert, piecesNear, against, runsAlongside };
}

/** Ground roads occupy only the carriageway. Rails keep the entire track bed. */
function groundHalf(route: Route, scale: number) {
  return Math.max(0, route.half - (route.way.rail ? 0 : SHOULDER * scale));
}

function gradeRoadEdges(graph: RoadGraph, at: RoadSurfaces) {
  const { meters, routes, nodes, galleries } = graph;
  const pieces = roadPieces(graph, at.toMerc);
  const edges: Edge[] = [], arcs: Arc[] = [];
  // Initially drape short, dry crossings. A clearance discovered later
  // restores the span grade on all of that route's arcs.
  const culverts = new Map<Route, Arc[]>();
  const culvert = (route: Route) => {
    if (!route.way.bridge || route.way.rail) return false;
    const ids = route.nodes, s = [0];
    for (let i = 1; i < ids.length; i++) s.push(s[i - 1] + meters(nodes[ids[i - 1]].p, nodes[ids[i]].p));
    const length = s[s.length - 1];
    if (length > CULVERT_LENGTH) {
      const start = nodes[ids[0]].base, rise = nodes[ids[ids.length - 1]].base - start;
      if (Math.abs(rise) < ROAD_GRADE * length) return false;
      for (let i = 1; i < ids.length - 1; i++) {
        if (start + rise * s[i] / length - nodes[ids[i]].base > CULVERT_DIP) return false;
      }
    }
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
  routes.forEach(route => {
    const { way, partial } = route;
    const gallery = galleries.has(route);
    const onGround = !way.bridge || !!route.grounded || (!gallery && culvert(route));
    const rail = !!way.rail && !way.tram;
    const followBank = partial && !onGround && !way.rail && !way.foot;
    const gentle = onGround && !way.ramp && /^(motorway|trunk)/.test(way.cls ?? '') ? HIGHWAY_GRADE : ROAD_GRADE;
    const grades: Arc[] | null = way.bridge && onGround ? [] : null;
    if (grades) culverts.set(route, grades);
    for (let i = 1; i < route.nodes.length; i++) {
      const a = route.nodes[i - 1], b = route.nodes[i]; if (a === b) continue;
      const length = meters(nodes[a].p, nodes[b].p);
      // (no clearance, tie, width or shoulder is ever measured against a walk)
      if (!way.foot) pieces.insert(a, b, route);
      const id = edges.length;
      edges.push({ a, b, length, bridge: way.bridge, partial, road: !way.foot, rail, ramp: way.ramp });
      nodes[a].edges.push(id); nodes[b].edges.push(id);
      const grade = gentle * length, limit = ROAD_GRADE_MAX * length;
      for (let side = 0; side < 2; side++) {
        const from = side ? b : a, to = side ? a : b, drop = nodes[from].base - nodes[to].base;
        let descent = grade;
        if (onGround && drop > 0) {
          // A ramp must shed its lift even on a descending hillside.
          descent = Math.max(drop + APPROACH_TAPER * length, Math.min(drop + grade, limit));
        } else if (followBank) {
          // Let a partial span follow a steep bank up to the road grade limit.
          descent = Math.max(grade, Math.min(drop, limit));
        }
        const arc: Arc = { from, to, rise: gallery ? 0 : -descent, length, rail };
        arcs.push(arc); grades?.push(arc);
      }
    }
  });
  // Follow each rail approach for a full climb, including short split
  // features. A neighbouring track can start its bridge tag much later.
  const railApproach = new Map<number, number>();
  const railQueue: number[] = [];
  for (const e of edges) if (e.rail && e.bridge) for (const id of [e.a, e.b]) {
    if (!railApproach.has(id)) railQueue.push(id);
    railApproach.set(id, 0);
  }
  for (const id of railQueue) for (const i of nodes[id].edges) {
    const e = edges[i];
    if (!e.rail) continue;
    const next = otherEnd(e, id), d = railApproach.get(id)! + e.length;
    if (d > ROAD_CLEARANCE / RAIL_GRADE + 2 * STEP || (railApproach.get(next) ?? Infinity) <= d) continue;
    railApproach.set(next, d);
    railQueue.push(next);
  }
  if (railApproach.size) for (const arc of arcs) if (arc.rail && railApproach.has(arc.from)) arc.rise = -RAIL_GRADE * arc.length;
  return { edges, arcs, pieces, culverts, railApproach };
}

function buildRoadConstraints(graph: RoadGraph, at: RoadSurfaces) {
  const { meters, routes, rank, contacts, nodes, galleries, station } = graph;
  const { edges, arcs, pieces, culverts, railApproach } = gradeRoadEdges(graph, at);
  const { piecesNear, against, runsAlongside } = pieces;
  const clearances = new Set<string>(), overpasses = new Set<number>();
  const crossings: [number, number][] = [], approachTies: Arc[] = [], parallelRamps: Arc[] = [];
  const galleryLandings = new Map<Route, Set<Route>>();
  for (const c of contacts) {
    if (c.join || c.a.route.way.foot && c.b.route.way.foot) continue;
    let upper = c.a, tu = c.ta, lower = c.b, tl = c.tb;
    const aw = upper.route.way, bw = lower.route.way;
    // A crosswalk on a bridge shares its asphalt. The height check
    // below still preserves a separate footbridge with full clearance.
    if (aw.bridge && bw.bridge && aw.foot !== bw.foot && !aw.rail && !bw.rail &&
        (aw.foot ? aw.level <= bw.level : bw.level <= aw.level) &&
        (align(upper, lower) < 0.8 || (aw.level === bw.level && (aw.foot ? endpoint(upper, tu) : endpoint(lower, tl))))) {
      crossings.push([station(upper, tu), station(lower, tl)]);
      const walk = aw.foot ? upper : lower;
      if (endpoint(walk, aw.foot ? tu : tl)) {
        const roads = galleryLandings.get(walk.route) ?? new Set<Route>();
        roads.add((aw.foot ? lower : upper).route);
        galleryLandings.set(walk.route, roads);
      }
      continue;
    }
    if ((aw.bridge && bw.bridge && aw.level === bw.level && streetTracks(aw, bw) && align(upper, lower) > 0.96) ||
        (!aw.bridge && !bw.bridge && !aw.underpass && !bw.underpass && (!!aw.rail !== !!bw.rail || aw.level !== bw.level))) {
      crossings.push([station(upper, tu), station(lower, tl)]);
      continue;
    }
    const swap = aw.foot !== bw.foot
      ? bw.foot && galleries.has(lower.route) && (!aw.bridge || bw.level > aw.level)
      : aw.level < bw.level || (aw.level === bw.level && rank.get(upper.route)! < rank.get(lower.route)!);
    if (swap) { [upper, lower] = [lower, upper]; [tu, tl] = [tl, tu]; }
    if (upper.route.way.foot && lower.route.way.bridge && upper.route.way.level <= lower.route.way.level) continue;
    if ((!upper.route.way.bridge && !lower.route.way.underpass) || lower.route.way.foot || upper.route.way.underpass) continue;
    const from = station(lower, tl), to = station(upper, tu);
    if (from === to) continue;
    const key = `${from},${to}`; if (clearances.has(key)) continue; clearances.add(key);
    if (lower.route.way.underpass) overpasses.add(to);
    // A farm track goes through a bank by a low passage.
    const low = lower.route.way.underpass && /^(track|service)$/.test(lower.route.way.cls ?? '');
    arcs.push({ from, to, rise: low ? ROAD_CLEARANCE_MIN : ROAD_CLEARANCE, length: 0, kind: 'clear' });
  }
  // A bridge that runs along over a lower road without crossing its axis (an elevated road
  // over a street, the upper deck of a double-decker): the same clearance all along, by the
  // OSM layers. Only between roads not joined close by: a ramp leaving its road runs along it
  // too, and has no storey to clear until it has climbed. "Close by" is twice the run a road
  // needs to climb a storey: nearer than that the solver could only keep the clearance by
  // raising the junction itself, and the road under it, off the ground.
  {
    const reach = 2 * ROAD_CLEARANCE / ROAD_GRADE * 1.15;
    /** Whether either end of a piece is within `reach` metres of `from` along the roads. A station
     * asks about its neighbours one after another, so the last search is all that is kept. */
    const within = (reach: number) => {
      const far = new Float64Array(nodes.length), found = new Int32Array(nodes.length);
      const queue: number[] = [];
      let search = 0, source = -1;
      return (from: number, piece: Piece) => {
        if (from !== source) {
          source = from; search++;
          queue.length = 0;
          queue.push(from); far[from] = 0; found[from] = search;
          for (let q = 0; q < queue.length; q++) {
            const v = queue[q], d = far[v];
            for (const e of nodes[v].edges) {
              const w = otherEnd(edges[e], v), next = d + edges[e].length;
              if (next > reach || (found[w] === search && next >= far[w])) continue;
              far[w] = next; found[w] = search; queue.push(w);
            }
          }
        }
        return found[piece.a] === search || found[piece.b] === search;
      };
    };
    const joinedTo = within(reach), oneClimb = within(reach / 2), forked = within(GORE_REACH);
    // The path through a long fork is twice as long as either arm.
    // Recognise a common tip directly without doubling the graph search.
    const forkTip = (a: Route, b: Route, p: RoadPoint) => {
      for (const id of [a.nodes[0], a.nodes[a.nodes.length - 1]]) {
        if (nodes[id].edges.length === 3 && meters(nodes[id].p, p) < GORE_REACH + 4 * STEP &&
            b.nodes.includes(id)) return true;
      }
      return false;
    };
    const groups = new Map<string, number>();
    const groupOf = (key: string) => { let group = groups.get(key); if (group == null) groups.set(key, group = groups.size); return group; };
    /** which stretch of its road each station is on */
    const stretches = (ids: number[]) => { let s = 0; return ids.map((id, i) => Math.floor((s += i ? meters(nodes[ids[i - 1]].p, nodes[id].p) : 0) / STRETCH)); };
    // Two carriageways of one bridge rarely start at the same chainage.
    // At the staggered end one axis can already be on its layer-0 approach.
    // Keep the bridge level at that joint for lateral comparisons only.
    const abutment = new Map<number, number>();
    for (const r of routes) if (r.way.bridge && !r.way.foot) {
      for (const id of [r.nodes[0], r.nodes[r.nodes.length - 1]]) abutment.set(id, r.way.level);
    }
    const paired = (route: Route, station: number, piece: Piece, d: number) => {
      const a = route.way, b = piece.route.way;
      // Embedded tracks and their street can start the very same
      // bridge a few metres apart. Do not lift one over the other's bank.
      if (streetTracks(a, b)) {
        const [track, road] = a.rail ? [route, piece.route] : [piece.route, route];
        // On one bridge a tram can follow the very edge of the lanes, or run just beside them. Elsewhere it
        // lies in the street only within the lanes, and a railway next to a road has a bridge of its own.
        const reach = track.way.tram && a.bridge && b.bridge ? road.half + track.half : (road.way.width ?? 0) * 0.5 * at.toMerc;
        if (a.underpass || b.underpass || d > reach) return false;
        if (a.bridge === b.bridge ? b.level !== a.level : !a.bridge || (abutment.get(piece.a) !== a.level && abutment.get(piece.b) !== a.level)) return false;
        return runsAlongside(route, station, piece);
      }
      if (a.rail && b.rail) {
        if (b.underpass || a.underpass || !railApproach.has(route.nodes[station]) ||
            !railApproach.has(piece.a) || !railApproach.has(piece.b) || d > RAIL_PAIR_WIDTH * at.toMerc) return false;
        if (a.bridge === b.bridge && a.level !== b.level) return false;
      } else {
        if (!a.bridge || !a.oneway || !b.oneway || a.width !== b.width || b.underpass || b.rail || b.foot) return false;
        if (b.bridge ? b.level !== a.level : abutment.get(piece.a) !== a.level && abutment.get(piece.b) !== a.level) return false;
      }
      if (d < STACKED * Math.min(route.half, piece.route.half)) return false;
      return runsAlongside(route, station, piece);
    };
    for (const route of routes) {
      // Some exits keep the bridge layer after the bridge tag ends.
      // Their approach still needs headroom over the street below.
      const elevatedExit = route.way.ramp && route.way.level > 0 && !route.way.underpass && !route.way.rail;
      if ((!route.way.bridge && !elevatedExit) || (route.way.foot && !galleries.has(route))) continue;
      const half = route.half;
      const stretch = stretches(route.nodes);
      route.nodes.forEach((to, station) => { for (const piece of piecesNear(nodes[to].p)) {
        const lower = piece.route.way;
        // A covered footbridge can continue above a viaduct with the
        // same layer tag. Only a proven gallery gets its own storey.
        const galleryOverRoad = galleries.has(route) && lower.bridge && !lower.rail && lower.level === route.way.level &&
          !galleryLandings.get(route)?.has(piece.route);
        if (lower.foot || (lower.level >= route.way.level && !galleryOverRoad) || piece.a === to || piece.b === to) continue;
        if (!route.way.bridge && (lower.underpass || lower.rail || lower.bridge)) continue;
        // over it for good: deeper than the two can clear by giving up shoulder (a road on the
        // ground is its carriageway, and gives none)
        const under = lower.bridge ? piece.route.half - SQUEEZE * at.toMerc : groundHalf(piece.route, at.toMerc);
        const inner = route.way.foot ? half : half - SQUEEZE * at.toMerc;
        const deep = Math.max(STACKED * Math.min(half, piece.route.half), inner + under), hit = against(nodes[to].p, piece, deep);
        if (!hit || hit.d >= deep) continue;
        if (paired(route, station, piece, hit.d)) continue;
        // A through bridge alongside a surface street can connect to it
        // a block away. Once there is a full climb available, keep the
        // slab clear of the lane below. Diverging ramps need both runs.
        const overStreet = route.way.bridge && !lower.bridge && !route.way.ramp && !route.way.rail &&
          !route.way.foot && !lower.rail && hit.d < half + at.toMerc;
        if ((overStreet ? oneClimb : joinedTo)(to, piece)) continue;
        for (const from of [piece.a, piece.b]) {
          const key = `${from},${to}`; if (clearances.has(key)) continue; clearances.add(key);
          const group = groupOf(`${rank.get(route)},${rank.get(piece.route)},${stretch[station]}`);
          // Ramps may be changing levels. Between through roads, give
          // priority to an overlap reaching the other lane's vehicle body.
          // A viaduct can follow an ordinary street directly underneath
          // it. An inferred shoulder tie must not cost that street its
          // clearance just because the lower way has no bridge tag.
          const stacked = route.way.bridge && !route.way.foot && !route.way.rail && !lower.rail &&
            (lower.bridge && (route.way.ramp || lower.ramp) ||
              hit.d < Math.min(half, piece.route.half) + 1.2 * at.toMerc);
          arcs.push({ from, to, rise: ROAD_CLEARANCE, length: 0, kind: 'beside', group, stacked });
        }
      } });
    }
    // Tie a fork or a merge across the overlapping carriageways. On a
    // pair of one-way spans also keep their overlapping shoulders level.
    type Tie = { to: number; slack: number; stretch: string; approach: boolean; parallel: boolean; loose: boolean; oneRoad: boolean };
    const ties = new Map<number, Tie[]>();
    for (const route of routes) {
      if (route.way.foot) continue;
      const half = route.half, ids = route.nodes;
      const part = stretches(ids);
      ids.forEach((a, station) => {
        const p = nodes[a].p, onApproach = !route.way.bridge && !railApproach.has(a);
        // A road's pieces come one after another: what follows from the two roads holds for them all.
        let other: Route | undefined, apart = true, tracks = false, approach = false, reach = 0;
        for (const piece of piecesNear(p)) {
          if (piece.route !== other) {
            other = piece.route;
            tracks = streetTracks(route.way, other.way);
            // A motorway fork can be on the raised approach itself. Its
            // branches still overlap for many metres before the bridge tag.
            approach = onApproach && !other.way.bridge;
            apart = other === route || (!tracks && !compatible(route.way, other.way)) ||
              (approach && ((!!route.way.rail && !tracks) || route.way.level !== other.way.level));
            // Tracks and the two carriageways of a bridge pair up from further than they overlap.
            reach = tracks || route.way.rail || (route.way.bridge && route.way.oneway && other.way.oneway) ? Infinity : half + other.half;
          }
          if (apart || piece.a === a || piece.b === a) continue;
          const hit = against(p, piece, reach);
          if (!hit) continue;
          const pair = paired(route, station, piece, hit.d);
          if (tracks && !pair) continue;
          if (!pair && hit.d >= half + other.half) continue;
          // Two halves of one road keep level however far apart. Slip roads need not, nor any
          // two decks that would stand clear of each other by giving up shoulder.
          const loose = route.way.bridge && other.way.bridge && !(pair && !(route.way.ramp && other.way.ramp)) &&
            hit.d >= half + other.half - 2 * SQUEEZE * at.toMerc;
          // roads that run on side by side are no gore: those give up shoulder instead
          const before = nodes[ids[Math.max(0, station - 1)]].p, after = nodes[ids[Math.min(ids.length - 1, station + 1)]].p;
          const q = nodes[piece.a].p, r = nodes[piece.b].p;
          const ux = after[0] - before[0], uz = after[1] - before[1], vx = r[0] - q[0], vz = r[1] - q[1];
          const parting = Math.abs(ux * vz - uz * vx) / ((hypot(ux, uz) * hypot(vx, vz)) || 1);
          // Squeezing shoulders cannot separate two overlapping traffic
          // lanes. Pair just the raised, parallel parts of same-level roads.
          // Their actual rise is only known after the first height solve.
          const narrowFork = approach && hit.d < 4 * at.toMerc && parting < 0.18;
          const sharedTip = !pair && (forkTip(route, other, p) || forkTip(other, route, p));
          const parallel = !pair && route.way.level === other.way.level && !route.way.rail &&
            (approach || (route.way.bridge && other.way.bridge)) && parting < PARALLEL_SIN &&
            (narrowFork || hit.d >= Math.min(2 * at.toMerc, 0.4 * Math.min(half, other.half))) &&
            hit.d < ((route.way.width ?? 0) + (other.way.width ?? 0)) * 0.5 * at.toMerc &&
            (narrowFork || parting < 0.05 || !sharedTip);
          if (approach && !tracks && !parallel && (!(route.way.ramp || other.way.ramp) || parting < 0.05 || parting > 0.6)) continue;
          if (!pair && !parallel && !sharedTip) {
            // Ground streets can run close together for a whole block.
            // Only an actual shared fork can raise one with the other.
            if (approach) continue;
            if (parting < 0.05 && hit.d >= STACKED * Math.min(half, other.half)) continue;
            if (!forked(a, piece)) continue;
          }
          const length = meters(q, r);
          const stretch = `gore,${rank.get(route)},${rank.get(other)},${part[station]}`;
          for (const [b, off] of [[piece.a, hit.t * length], [piece.b, (1 - hit.t) * length]]) {
            const slack = route.way.rail && !tracks ? 0.002 + RAIL_GRADE * off : GORE_STEP + ROAD_GRADE * off;
            const oneRoad = tracks || sharedTip;
            for (const [from, to] of [[a, b], [b, a]]) {
              let list = ties.get(from);
              if (!list) ties.set(from, list = []);
              const had = list.find(tie => tie.to === to);
              if (!had) { list.push({ to, slack, stretch, approach, parallel, loose, oneRoad }); continue; }
              had.loose &&= loose;
              if (slack < had.slack - EPS || (slack < had.slack + EPS && stretch < had.stretch)) Object.assign(had, { slack, stretch, approach, parallel, oneRoad });
            }
          }
        }
      });
    }
    // The order of these ties decides which of two that cannot both hold gives way. It is that of
    // the stations' numbers as text: 1, 10, 100, 11… (so: by the leading digits, then the shorter).
    const asText = (id: number) => {
      let digits = id, length = 10;
      while (digits > 0 && digits < 1e9) { digits *= 10; length--; }
      return digits * 16 + length;
    };
    const order = new Map<number, number>();
    for (const [from, list] of ties) {
      order.set(from, asText(from));
      list.sort((a, b) => asText(a.to) - asText(b.to));
    }
    for (const [from, list] of [...ties].sort((a, b) => order.get(a[0])! - order.get(b[0])!)) for (const tie of list) {
      const target = tie.parallel ? parallelRamps : tie.approach ? approachTies : arcs;
      target.push({ from, to: tie.to, rise: -tie.slack, length: 0, kind: 'gore', group: groupOf(tie.stretch), loose: tie.loose,
        parallelApproach: tie.parallel && tie.approach, oneRoad: tie.oneRoad });
    }
  }
  // a bridge with a road or a track to clear is a bridge after all, graded as one
  {
    const clearing = new Set<number>();
    // (the first arcs are the grades, two of every edge)
    for (let i = edges.length * 2; i < arcs.length; i++) if (arcs[i].kind === 'clear' || arcs[i].kind === 'beside') clearing.add(arcs[i].to);
    for (const [route, grades] of [...culverts]) {
      if (!route.nodes.some(id => clearing.has(id))) continue;
      culverts.delete(route);
      for (const arc of grades) arc.rise = -(arc.rail ? RAIL_GRADE : ROAD_GRADE) * arc.length;
    }
  }
  /** built as a deck all along: a bridge, but for the culverts */
  const spans = (route: Route) => route.way.bridge && !culverts.has(route);
  return { edges, arcs, pieces, spans, railApproach, overpasses, approachTies, crossings, parallelRamps };
}

type RoadConstraints = ReturnType<typeof buildRoadConstraints>;

/** Both terrain sampling and final geometry use the same section normals.
 * The height-dependent choice at a ramp is evaluated on each call. */
function roadFrames({ nodes, routes }: RoadGraph, { edges, spans }: RoadConstraints) {
  // Normals shared across two-arm joins make the slab, asphalt and parapets meet
  // at the same cross section.
  const frame = (id: number, prev: number | undefined, next: number | undefined): RoadPoint => {
    const n = nodes[id];
    const neighbours = prev == null || next == null ? [...new Set(n.edges.map(e => otherEnd(edges[e], id)))] : [];
    const before = prev ?? (neighbours.length === 2 ? neighbours.find(v => v !== next) : undefined);
    const after = next ?? (neighbours.length === 2 ? neighbours.find(v => v !== prev) : undefined);
    const dir = (a: number, b: number): RoadPoint => { const p = nodes[a].p, q = nodes[b].p, d = distance(p, q) || 1; return [(q[0] - p[0]) / d, (q[1] - p[1]) / d]; };
    const u = before == null ? dir(id, after!) : dir(before, id), v = after == null ? u : dir(id, after);
    // Bounded miters avoid spikes at hairpins. Both adjacent quads still use
    // exactly this same section; there are no segment caps or flat join discs.
    // Two converging roads can both stop at a tunnel mouth. Their missing
    // continuation makes the two arms look like a near-180 degree hairpin.
    // Average them facing into the mouth, keeping each arm's own handedness.
    const merge = (prev == null || next == null) && u[0] * v[0] + u[1] * v[1] < -0.95;
    const a = merge && prev == null ? -1 : 1, b = merge && next == null ? -1 : 1;
    const [sumX, sumZ] = before == null || after == null || merge ? [a * u[0] + b * v[0], a * u[1] + b * v[1]]
      : runningDirection(u, distance(nodes[before].p, n.p), v, distance(n.p, nodes[after].p));
    const len = hypot(sumX, sumZ);
    if (len < EPS) return [-u[1], u[0]];
    const miter = Math.min(2, 2 / len);
    return [-sumZ / len * miter, sumX / len * miter];
  };
  // A slip road entering an unbroken road at a shallow angle shares its
  // cross section. Even with a common centre height, cutting each arm
  // square leaves the outer edge a step above or below a sloping junction.
  const throughFrames = new Map<number, { normal: RoadPoint; span: boolean }>();
  routes.forEach(route => {
    const { nodes: ids, way } = route;
    if (way.foot || way.rail) return;
    for (let i = 1; i + 1 < ids.length; i++) {
      if (nodes[ids[i]].edges.length === 3) throughFrames.set(ids[i], {
        normal: frame(ids[i], ids[i - 1], ids[i + 1]), span: spans(route),
      });
    }
  });
  const routeFrame = (ids: number[], i: number): RoadPoint => {
    const closed = ids.length > 2 && ids[0] === ids[ids.length - 1];
    const prev = i > 0 ? ids[i - 1] : closed ? ids[ids.length - 2] : undefined;
    const next = i + 1 < ids.length ? ids[i + 1] : closed ? ids[1] : undefined;
    const normal = frame(ids[i], prev, next);
    const main = (prev == null || next == null) && throughFrames.get(ids[i]);
    if (main) {
      const through = main.normal;
      const dot = normal[0] * through[0] + normal[1] * through[1];
      const shift = Math.abs(normal[0] * through[1] - normal[1] * through[0]) * nodes[ids[i]].half;
      // Do not fold a short final segment back over its previous section.
      const length = Math.hypot(...through), node = nodes[ids[i]];
      if (Math.abs(dot) > 0.8 * length && 2 * shift < distance(node.p, nodes[(prev ?? next)!].p)) {
        // A draped through street rounds the corner at carriageway radius.
        const scale = Math.sign(dot) / (!main.span && node.h - node.base <= DRAPED_TOLERANCE ? length : 1);
        return [through[0] * scale, through[1] * scale];
      }
    }
    return normal;
  };
  return (ids: number[], way: RoadWay) => {
    const frames = ids.map((_, i) => routeFrame(ids, i));
    if (way.foot || way.rail) return frames;
    // A height sample can lie centimetres from a mitred corner. On a
    // straight run interpolate the section there between its neighbours.
    // Keep every bend, junction, height and centreline position fixed.
    for (let i = 1; i + 1 < ids.length; i++) {
      const a = nodes[ids[i - 1]], p = nodes[ids[i]], b = nodes[ids[i + 1]];
      if (throughFrames.has(ids[i])) continue;
      frames[i] = straightRoadFrame(a, p, b, frames[i - 1], frames[i], frames[i + 1], 'miter');
    }
    return frames;
  };
}

function fitRoadHeights(graph: RoadGraph, constraints: RoadConstraints, at: RoadSurfaces, span: number) {
  const routeFrames = roadFrames(graph, constraints);
  const { nodes, routes, meters } = graph;
  const { edges, spans, arcs, approachTies, crossings, parallelRamps } = constraints;
  // Cross slopes matter too: checking the axis alone lets the ground cut
  // through a wide deck, which looks like holes inside an otherwise sound span.
  for (const route of routes) if (spans(route) && route.nodes.length >= 2) {
    const frames = routeFrames(route.nodes, route.way);
    route.nodes.forEach((id, i) => {
      const n = nodes[id], f = frames[i];
      for (const side of [-1, 1]) n.floor = Math.max(n.floor, at.driveAt(n.p[0] + f[0] * n.half * side, n.p[1] + f[1] * n.half * side));
    });
  }
  riverProfiles(nodes, edges, at, span);
  /** the ground (or the water's clearance) under each station: what no later smoothing may go under */
  const bed = new Float64Array(nodes.length), bases = new Float64Array(nodes.length), heights = new Float64Array(nodes.length);
  nodes.forEach((n, id) => { bed[id] = n.floor; bases[id] = n.base; });
  const floors = bed.slice(), { solve, holding } = heightSolver(nodes, arcs, floors, heights);
  solve();
  // Overpasses are built even: the lower bound above follows every bump of the ground under
  // the deck and breaks sharply at every crest. Smooth each raised stretch locally (never
  // down), then solve again so whatever crosses over a raised deck clears it.
  for (let pass = 0; pass < 2; pass++) {
    const target = new Map<number, number>();
    for (const route of routes) evenDeck(route, nodes, bases, heights, target, spans(route), meters);
    if (!target.size) break;
    for (const [id, h] of target) floors[id] = Math.max(floors[id], h);
    solve();
  }
  // Two draped roads already follow the same terrain. Whatever ties them only
  // matters once a bridge's grade has lifted one of them, however late that is.
  const raised = (id: number) => heights[id] - bases[id] > DRAPED_TOLERANCE;
  /** at a level crossing: the whole junction rises with it */
  const levelRoads = new Set<number>();
  // Where a raised street turns into a T or crossroads, its full width
  // overlaps the other street. Ease the first section of each arm together.
  const tieJunction = (id: number) => {
    const node = nodes[id];
    const crossing = levelRoads.has(id);
    const arms = node.edges.map(i => edges[i]).filter(e => e.road && !e.rail && e.length > EPS);
    // All constraints on the same junction give way together to a clearance.
    const tie = (a: number, b: number, rise: number, loose: boolean) => {
      arcs.push({ from: a, to: b, rise, length: 0, kind: 'gore', group: -1 - id, loose },
        { from: b, to: a, rise, length: 0, kind: 'gore', group: -1 - id, loose });
    };
    if (arms.length >= 3) tieRaisedFork(id, arms, nodes, edges, tie);
    // At a draped junction a steep uphill street must not lift the
    // entire intersection, including the foot of the approach.
    if (!crossing && !raised(id) && arms.some(e => !raised(otherEnd(e, id)) &&
        nodes[otherEnd(e, id)].base > node.base + ONE_SURFACE)) return;
    const transverse = (a: Edge, b: Edge) => {
      const [x, z] = node.p, p = nodes[otherEnd(a, id)].p, q = nodes[otherEnd(b, id)].p;
      return Math.abs((p[0] - x) * (q[1] - z) - (p[1] - z) * (q[0] - x)) > TRANSVERSE * distance(node.p, p) * distance(node.p, q);
    };
    // A branch can leave at a shallow angle, then turn across the width
    // of the junction before its next sample. Count its actual direction
    // across the overlap, not just the first short chord.
    const turning = (a: Edge, b: Edge) => {
      if (transverse(a, b)) return true;
      const k = otherEnd(a, id), p = nodes[k], q = nodes[otherEnd(b, id)].p;
      if (p.edges.length !== 2 || a.length > 2 * node.half / at.toMerc) return false;
      const e = edges[p.edges[0]] === a ? edges[p.edges[1]] : edges[p.edges[0]];
      if (!e.road || e.rail) return false;
      const r = nodes[otherEnd(e, k)].p;
      return Math.abs((r[0]-p.p[0])*(q[1]-node.p[1]) - (r[1]-p.p[1])*(q[0]-node.p[0]))
        > TRANSVERSE * distance(p.p, r) * distance(node.p, q);
    };
    if (!crossing && (arms.length < 3 || !arms.some(a => arms.some(b => a !== b && turning(a, b))))) return;
    const reach = node.half / at.toMerc + 1.2;
    for (const e of arms) {
      // A tiny source segment can end inside the junction. Continue to
      // the first section beyond the overlap, independent of digitisation.
      let j = otherEnd(e, id), length = e.length, incoming = e, bridged = e.bridge;
      for (;;) {
        // The plate leans with the ground, as steep as a road may be. Laid level on a hillside, each
        // junction stood a little higher over the slope than the last, and a whole street came
        // down the hill on walls, metres up, hundreds of metres from the bridge that lifted it.
        const steepest = ROAD_GRADE * length, lean = bridged ? 0 : Math.max(-steepest, Math.min(steepest, nodes[j].base - node.base));
        const slack = JUNCTION_GRADE * Math.max(0, length - reach);
        arcs.push({ from: id, to: j, rise: lean - slack, length: 0, kind: 'gore', group: -1 - id },
          { from: j, to: id, rise: -lean - slack, length: 0, kind: 'gore', group: -1 - id });
        if (length >= reach || nodes[j].edges.length !== 2) break;
        const [u, v] = nodes[j].edges;
        const next = edges[u] === incoming ? edges[v] : edges[u];
        if (!next.road || next.rail || next.length <= EPS) break;
        incoming = next;
        bridged ||= next.bridge;
        j = otherEnd(next, j);
        if (j === id) break;
        length += next.length;
      }
    }
  };
  // Finishing one junction can lift the next one off the terrain, and a crossing or a
  // fork with it. Each only acquires its constraints once, however long the chain.
  /** the junctions still untied, each with the far ends of its streets */
  const pending = new Map<number, number[]>(), level = new Set(crossings);
  const wait = (id: number) => {
    const across: number[] = [];
    for (const i of nodes[id].edges) if (edges[i].road && !edges[i].rail) across.push(otherEnd(edges[i], id));
    pending.set(id, across);
  };
  const forks = new Set(approachTies), parallel = new Set(parallelRamps);
  for (let id = 0; id < nodes.length; id++) if (nodes[id].edges.length >= 3) wait(id);
  /** Tie what the last solve has lifted, nearest kin first; the solver settles that and asks again. */
  const tieRaised = () => {
    const start = arcs.length;
    for (const tie of forks) if (raised(tie.from) || raised(tie.to)) {
      forks.delete(tie);
      arcs.push(tie);
    }
    // Keep the passage under a track already a full storey above the street.
    // Shorter rises on an untagged crossing need a shared wearing course.
    for (const crossing of level) {
      const [a, b] = crossing;
      if (Math.abs(heights[a] - heights[b]) >= ROAD_CLEARANCE_MIN || (!raised(a) && !raised(b))) continue;
      level.delete(crossing);
      for (const id of crossing) { levelRoads.add(id); wait(id); }
      arcs.push({ from: a, to: b, rise: 0, length: 0, kind: 'level' },
        { from: b, to: a, rise: 0, length: 0, kind: 'level' });
    }
    if (arcs.length > start) return;
    for (const [id, across] of pending) if (raised(id) || levelRoads.has(id) || across.some(raised)) {
      pending.delete(id);
      tieJunction(id);
    }
    if (arcs.length > start) return;
    // Revisit adjacent lanes only after the adjoining streets have
    // settled. A lane raised by a neighbour may itself have a neighbour.
    for (const tie of parallel) {
      if (!raised(tie.from) && !raised(tie.to)) continue;
      if (Math.abs(heights[tie.from] - heights[tie.to]) + tie.rise >= ROAD_CLEARANCE_MIN * 0.75) continue;
      parallel.delete(tie);
      arcs.push(tie);
    }
  };
  solve(tieRaised);
  // Then vertical curves, within what the solved heights can spare.
  easeProfile(nodes, edges, routes, holding, bases, bed, heights, spans);
  nodes.forEach((n, id) => { n.h = heights[id]; });
  const clearanceNodes = new Set<number>();
  for (let i = edges.length * 2; i < arcs.length; i++) if (arcs[i].kind === 'clear') {
    clearanceNodes.add(arcs[i].from);
    clearanceNodes.add(arcs[i].to);
  }
  return { routeFrames, clearanceNodes };
}

/** Room (m) from a lane's axis to a raised edge beside it: a car keeping to its side, and the least for one. */
const LANE_ROOM = 2.45, LANE_ROOM_MIN = 1.65;
/** The arms of a fork are still one road up to this far (m) apart, and this far (m) along from where they part. */
const FORK_APART = 3, FORK_REACH = 60;
/** A wheel takes a lip up to this high (m) in its stride. */
const LOW_LIP = 0.18;
/** The half width (m) a raised road keeps this far (m) from the axis of a lower lane, with the same room for both. */
const beside = (d: number, room: number) => Math.max(d - room, room);

/** The widest a road may be at every node. One limit serves all the features that
 * meet there, so adjoining ones use the same section. */
function fitRoadWidths({ nodes, routes }: RoadGraph, { edges, pieces }: RoadConstraints, scale: number) {
  const { piecesNear, against, runsAlongside } = pieces;
  // Decks side by side at different heights (a ramp climbing along its road, carriageways a
  // storey apart) are drawn wider than they are built, and their shoulders ran into each other:
  // a slab through the road beside it. There each gives up shoulder until they stand clear.
  const limit = new Float64Array(nodes.length).fill(Infinity);
  /** A road gives up its shoulder freely, the carriageway only to a lane it would reach into. */
  const shoulder = (id: number) => nodes[id].half - nodes[id].cap;
  const lifted = (id: number) => nodes[id].h - nodes[id].base > APPROACH_LIFT;
  const gap = SQUEEZE_GAP * scale;
  /** The two roads part or join within FORK_REACH of this station. */
  const partsNear = (route: Route, station: number, other: Route) => {
    const here = nodes[route.nodes[station]].p;
    for (const step of [-1, 1]) for (let j = station + step; j >= 0 && j < route.nodes.length; j += step) {
      const { p } = nodes[route.nodes[j]];
      if (hypot(p[0] - here[0], p[1] - here[1]) > FORK_REACH * scale) break;
      if (other.nodes.includes(route.nodes[j])) return true;
    }
    return false;
  };
  for (const route of routes) {
    if (route.way.foot) continue;
    route.nodes.forEach((id, i) => {
      if (!route.way.bridge && !lifted(id)) return;
      const n = nodes[id];
      for (const piece of piecesNear(n.p)) {
        const other = piece.route;
        if (other === route || other.way.foot || piece.a === id || piece.b === id) continue;
        const hit = against(n.p, piece, Math.max(route.half, n.half) + other.half + gap);
        if (!hit) continue;
        const neighbour = nodes[piece.a].h + (nodes[piece.b].h - nodes[piece.a].h) * hit.t;
        const apart = Math.abs(n.h - neighbour);
        if (apart >= STOREY) continue;
        // Two independent decks sometimes have only a single lane each.
        // If they run parallel at different heights, keep the high guard
        // outside the lower car's 1.2 m contact radius. A stacked pair, whose
        // axes are closer than that lane is wide, must keep its widths, and so
        // must a fork up to where its arms stand a lane apart.
        const tight = apart > LOW_LIP && hit.d > LANE_ROOM_MIN * scale && hit.d < (LANE_ROOM + LANE_ROOM_MIN) * scale &&
          runsAlongside(route, i, piece, .985) && (hit.d > FORK_APART * scale || !partsNear(route, i, other));
        const minSpacing = !route.way.bridge && route.way.ramp ? 3.1 : 3.8;
        // A wheel can pick up a raised lip through a bend while both
        // lanes count as one surface. Separate storeys keep their shoulders.
        const lip = apart > LOW_LIP && apart <= ONE_SURFACE;
        const narrow = !route.way.rail && !other.way.rail && n.h > neighbour &&
          hit.d < n.half + LANE_ROOM * scale && (tight || (hit.d > minSpacing * scale &&
          runsAlongside(route, i, piece, lip ? Math.cos(Math.PI / 6) : undefined)));
        const approach = !route.way.bridge && !other.way.bridge;
        const ramp = route.way.level !== other.way.level && (route.way.ramp || other.way.ramp);
        const sameLayer = route.way.bridge && other.way.bridge && route.way.level === other.way.level;
        if (apart <= ONE_SURFACE && !(narrow && apart > 0.05 && (approach || ramp || tight || (sameLayer && lip)))) continue;
        // the other as built: a deck out to its parapets, a road on the ground its carriageway
        const deck = other.way.bridge || lifted(piece.a) || lifted(piece.b);
        const reach = deck ? other.half : groundHalf(other, scale);
        const overlap = Math.max(route.half, n.half) + reach - hit.d + gap;
        if (overlap <= 0) continue;
        limit[id] = Math.min(limit[id], Math.max(shoulder(id), Math.max(route.half, n.half) - (deck ? overlap / 2 : overlap)));
        // Parallel lanes in a narrow right of way can be closer than
        // two nominal carriageways. Keep the raised edge outside the
        // neighbouring lane's swept width even after giving up shoulder.
        // Over a low lip a car just drives: the carriageway and its guard stay whole.
        if (narrow && apart > LOW_LIP) limit[id] = Math.min(limit[id], beside(hit.d / scale, tight ? LANE_ROOM_MIN : LANE_ROOM) * scale);
      }
    });
  }
  // An isolated station may have to give up more than its shoulder. Let it go no
  // further than a taper from its neighbours allows: a single parapet corner would
  // stand out into the running lane. Two tight lanes side by side cannot spare that.
  // There the roads on either side taper instead.
  const given = limit.slice(), floor = (id: number) => Math.min(shoulder(id), given[id]);
  const firm = new Uint8Array(nodes.length); // only tight ones go below
  for (let id = 0; id < nodes.length; id++) if (limit[id] < Infinity) {
    firm[id] = limit[id] < LANE_ROOM * scale - EPS ? 1 : 0;
    const { edges: ends } = nodes[id];
    if (firm[id] || limit[id] >= shoulder(id) - EPS || ends.length < 2) continue;
    limit[id] = Math.max(limit[id], Math.min(...ends.map(i =>
      floor(otherEnd(edges[i], id)) - WIDTH_TAPER * edges[i].length * scale)));
  }
  // Taper back to the full width along the roads, as a change of width does. Negating
  // the widths makes the max-heap visit the narrowest point first. Compare exactly:
  // a tolerance would let the order of the features decide between near ties.
  const queue = new HeightQueue(), top = { id: 0, h: 0 };
  for (let id = 0; id < nodes.length; id++) if (limit[id] < Infinity) queue.push(id, -limit[id]);
  while (queue.size) {
    const { id, h } = queue.pop(top);
    if (-h > limit[id]) continue;
    for (const i of nodes[id].edges) {
      const e = edges[i], next = otherEnd(e, id);
      const pass = firm[id] > 0 && e.road && !e.rail;
      const wide = Math.max(pass ? 0 : floor(next), -h + WIDTH_TAPER * e.length * scale);
      if (wide >= nodes[next].half || wide > limit[next] || (wide === limit[next] && (!pass || firm[next]))) continue;
      limit[next] = wide;
      firm[next] = pass ? 1 : 0;
      queue.push(next, -wide);
    }
  }
  return (route: Route, s: number[]) => {
    const ids = route.nodes;
    // A width change tapers along the approach, rather than jumping at a split
    // feature. The station at a join takes the larger connected half width.
    const widths = ids.map(id => Math.max(route.half, nodes[id].half));
    for (const step of [1, -1]) {
      for (let i = step > 0 ? 1 : widths.length - 2; i >= 0 && i < widths.length; i += step) {
        const prev = i - step;
        widths[i] = Math.max(widths[i], widths[prev] - WIDTH_TAPER * Math.abs(s[i] - s[prev]));
      }
    }
    return route.way.foot ? widths : widths.map((w, i) => Math.min(w, limit[ids[i]]));
  };
}

/** Blend the road into the terrain once per section. Both edges share
 * the resulting widths and use the same test for a draped street. */
function roadApproaches({ nodes }: RoadGraph, { edges, pieces }: RoadConstraints, at: RoadSurfaces) {
  const { piecesNear } = pieces;
  // A fork can have one arm on the terrain while the other is already
  // climbing. Hold their common edge down until it leaves the draped arm.
  const onStreet = (self: Route, p: RoadPoint) => {
    for (const piece of piecesNear(p)) {
      const way = piece.route.way;
      if (piece.route === self || way.bridge || way.underpass || way.foot || way.rail || !way.width) continue;
      const a = nodes[piece.a], b = nodes[piece.b];
      if (a.h - a.base > DRAPED_TOLERANCE || b.h - b.base > DRAPED_TOLERANCE) continue;
      if (segmentDistance(p[0], p[1], a.p, b.p) < way.width * at.toMerc / 2) return true;
    }
    return false;
  };
  return (r: Route, deck: RoadDeck) => {
    if (r.way.foot || r.way.rail || !r.way.width) return;
    const stations = deck.nodes!;
    // Use clearance, not distance from a feature end. A tile cut or
    // a change of OSM way can be anywhere along the same approach.
    const rise: number[] = [], flat: number[] = [];
    const carriage = r.way.width * at.toMerc / 2, shoulder = r.half - carriage;
    // A guard continues from a high span to the bank. Reserve its
    // footprint outside the running lane even as the shoulder tapers.
    deck.runningHalf = carriage + PARAPET_WIDTH * at.toMerc;
    const guarded = deck.h.some((h, j) => h - deck.bed[j] > 1.2);
    for (let j = 0; j < deck.pts.length; j++) {
      const height = deck.h[j] - (nodes[stations[j]]?.base ?? at.driveAt(...deck.pts[j])); // a tile cut has no node
      flat[j] = 1;
      rise[j] = height;
      if (height >= FULL_SHOULDER) continue;
      // Above a carved river bed the road grid can still be high.
      // Preserve a level span except where a real street joins it.
      const drop = deck.h[j] - deck.bed[j];
      if ((drop >= 2.4 || at.waterAt(...deck.pts[j]) != null) && r.way.bridge &&
          !nodes[stations[j]]?.edges.some(e => !edges[e].bridge)) continue;
      const t = Math.max(0, (height - DRAPED_TOLERANCE) / (FULL_SHOULDER - DRAPED_TOLERANCE));
      flat[j] = t * t * (3 - 2 * t);
      const running = Math.max(carriage, deck.half![j] - shoulder);
      // A level bank can hide a deep drop at the road edge. While
      // a parapet still stands, keep its whole width off the lane.
      const wall = drop > 1.2 || (guarded && j > 0 && j + 1 < deck.pts.length) ? PARAPET_WIDTH * at.toMerc : 0;
      const edge = Math.min(1, Math.max(t, (drop - DRAPED_TOLERANCE) / (FULL_SHOULDER - DRAPED_TOLERANCE)));
      const margin = deck.half![j] - running;
      deck.half![j] = running + Math.min(margin, Math.max(wall, margin * edge * edge * (3 - 2 * edge)));
      // The through street can still be draped at this station.
      rise[j] = height * Math.min(1, Math.max(0, (height - DRAPED_TOLERANCE) / DRAPED_TOLERANCE));
    }
    if (flat.some(f => f < 1)) {
      const touches = (j: number) => flat[j] < 1 && (!r.way.bridge || rise[j] <= ONE_SURFACE);
      const contact = (side: number) => {
        const edge = deck.pts.map(([x, z], j): RoadPoint => {
          const w = deck.half![j] * side, f = deck.frame![j];
          return [x + w * f[0], z + w * f[1]];
        });
        // An unrelated street below a span cannot pull its shoulder
        // down to the ground and fold the slab across the lane.
        const meets = edge.map((p, j) => touches(j) && onStreet(r, p));
        // Keep a whole edge continuous where a draped lane passes
        // under its middle, even if the second corner is beyond it.
        for (let j = 1; j < edge.length; j++) {
          if (!touches(j - 1) || !touches(j) || (meets[j - 1] && meets[j])) continue;
          const a = edge[j - 1], b = edge[j];
          if (onStreet(r, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2])) meets[j - 1] = meets[j] = true;
        }
        return meets;
      };
      const left = contact(1), right = contact(-1);
      deck.approach = { at, rise, flat, lift: r.way.lift ?? 0.18, left, right };
    }
  };
}

/** Solve heights over the whole window. Only write the requested routes
 * (the tile's own roads and neighbouring decks at its edges). */
export function planRoadNetwork(ways: Map<number, RoadWay>, extent: number, span: number, at: RoadSurfaces, outputs?: (pts: RoadPoint[]) => boolean): Map<number, PlannedRoad> {
  const graph = buildRoadGraph(ways, extent, span, at);
  const constraints = buildRoadConstraints(graph, at);
  const { routeFrames, clearanceNodes } = fitRoadHeights(graph, constraints, at, span);
  const routeWidths = fitRoadWidths(graph, constraints, at.toMerc);
  const fitApproach = roadApproaches(graph, constraints, at);

  const { k, routes, nodes, galleries } = graph;
  const { spans, overpasses, railApproach } = constraints;
  const plan = new Map<number, PlannedRoad>();
  /** The map's own vertices, each with the last road that marked it as one of its own. */
  const places = new PointIndex(routes.length * 4), marked: number[] = [];
  let cutNode = -1;
  routes.forEach((r, index) => {
    if (outputs && !outputs(r.pts)) return;
    const ids = r.way.tileCuts ? r.nodes.slice() : r.nodes, pts = ids.map(id => nodes[id].p), s = [0];
    if (ids.length < 2) return;
    for (let i = 1; i < pts.length; i++) s.push(s[i - 1] + distance(pts[i - 1], pts[i]));
    let owner = r.id;
    let planned: PlannedRoad = plan.get(owner) ?? { decks: [], rest: [] };
    const firstDeck = planned.decks.length, firstRun = planned.rest.length;
    // Small changes from snapping a junction are pavement tolerances, not an
    // elevated structure. Otherwise a 4 cm correction made isolated flat slabs
    // on a sloping roundabout, with different edges from the draped carriageway.
    const lift = spans(r) ? null : ids.map(id => nodes[id].h - nodes[id].base);
    const elevated = !lift || lift.some(v => v > DRAPED_TOLERANCE);
    // Most roads lie on the ground all along, and nobody looks at their cross sections.
    const drawn = elevated || r.way.tileCuts;
    const h = ids.map(id => nodes[id].h), bed = drawn ? pts.map(p => at.groundAt(...p)) : [];
    const frames = drawn ? routeFrames(ids, r.way) : [], widths = drawn ? routeWidths(r, s) : [];
    // Keep the entire vertical curve of a rail approach. Dropping its
    // last few centimetres creates a step at the first ground sleeper.
    const tolerance = r.way.rail && !r.way.tram ? EPS : APPROACH_LIFT;
    const raised = pts.map((_, i) => elevated && (!lift || lift[i - 1] > tolerance || lift[i] > tolerance));
    let cuts: Map<number, number> | undefined;
    if (r.way.tileCuts) {
      cuts = new Map();
      let end = 0;
      for (const { at: p, nextId } of r.way.tileCuts) {
        end = cutProfile([p.x * k, p.y * k], end, cutNode--, pts, ids, frames, [s, h, bed, widths], raised);
        cuts.set(end, nextId);
      }
      owner = cuts.get(0) ?? owner;
    }
    if (raised.includes(false)) for (const p of r.pts) marked[placeOf(places, p)] = index;
    let start = 0;
    for (let i = 1; i < pts.length; i++) {
      const next = cuts?.get(i);
      if (next == null && i + 1 < pts.length && raised[i] === raised[i + 1]) continue;
      if (raised[i]) {
        const gallery = galleries.has(r);
        const stations = ids.slice(start, i + 1);
        const overpass = stations.some(id => overpasses.has(id));
        const deck: RoadDeck = { gallery, overpass, pts: pts.slice(start, i + 1), s: s.slice(start, i + 1).map(v => v - s[start]), h: h.slice(start, i + 1), bed: bed.slice(start, i + 1), length: s[i] - s[start], frame: frames.slice(start, i + 1), half: widths.slice(start, i + 1), nodes: stations };
        for (const node of stations) if (clearanceNodes.has(node)) (deck.clearanceNodes ??= new Set()).add(node);
        if (r.way.foot || r.way.rail) deck.bank = at;
        if (r.way.ramp) deck.ramp = true;
        fitApproach(r, deck);
        planned.decks.push(deck);
      } else {
        // A change of grade can move the last raised sleeper. The train
        // still needs its full width on the ground side of that transition.
        if (r.way.rail && !r.way.tram && (raised[start] || raised[i + 1])) {
          for (let j = start; j < i; j++) if (railApproach.has(ids[j]) && railApproach.has(ids[j + 1]))
            (planned.railLandings ??= []).push([pts[j], pts[j + 1]]);
        }
        // The graph needs dense stations for solving approaches; the unchanged
        // ground mesh does not. Keep real vertices and junctions, and remove
        // only the extra collinear samples introduced by the solver.
        const run = pts.slice(start, i + 1).filter((p, j, ps) => {
          if (j === 0 || j === ps.length - 1 || nodes[ids[start + j]].edges.length > 2) return true;
          const a = ps[j - 1], b = ps[j + 1], [x, z] = p;
          return Math.abs((x - a[0]) * (b[1] - z) - (z - a[1]) * (b[0] - x)) > 1e-7 || marked[findPlace(places, p)] === index;
        });
        planned.rest.push(run.map(([x, z]) => ({ x: x / k, y: z / k })));
      }
      if (next != null) {
        plan.set(owner, planned);
        owner = next;
        planned = { decks: [], rest: [] };
      }
      start = i;
    }
    if (r.original) {
      planned.byLine ??= new Map();
      const part = planned.byLine.get(r.original) ?? { raised:false, rest:[] };
      part.raised ||= planned.decks.length > firstDeck;
      for (let j = firstRun; j < planned.rest.length; j++) part.rest.push(planned.rest[j]);
      planned.byLine.set(r.original, part);
    }
    plan.set(owner, planned);
  });
  return plan;
}
