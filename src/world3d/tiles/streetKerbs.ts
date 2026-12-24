import earcut from 'earcut';
import { asphaltOutline, edgeNormal, edgePoint, isArc, nearRoads, outlineRings, type Capsule, type Edge } from './asphaltOutline.ts';
import { clipSegment } from './groundVector.ts';
import { hypot } from './hypot.ts';

type EdgeMesh = {
  positions: number[];
  ground: number[];
  colors: number[];
  index: number[];
  cell: number;
  grid: number;
  groundAt: (x: number, z: number) => number;
};

/** Extra strips belong only to the near visual mesh, never to the drive surface. */
export const WALK_WIDTH = 1.16;
// Large enough to turn even the back edge (2 * WALK_WIDTH) without a fold.
export const CORNER_RADIUS = 2.5;
export const ZEBRA_HALF = 1.5;
const RISE = 0.12;
const RAMP = 1.5;
// Include a small margin between a raised edge and crossing traffic.
export const WALK_CLEARANCE = WALK_WIDTH / 2 + 0.85;

type Section = { x: number; z: number; ox: number; oz: number };
export type Crossing = { x: number; z: number; ux: number; uz: number; junction?: boolean };

/** The ground under the kerb, the middle and the back edge of a section. */
type Bed = { h: number; wh: number; oh: number };
const bedOf = (out: EdgeMesh, { x, z, ox, oz }: Section): Bed =>
  ({ h: out.groundAt(x, z), wh: out.groundAt((x + ox) / 2, (z + oz) / 2), oh: out.groundAt(ox, oz) });

/** One common profile for the straight runs and the curves between them. */
function profile(out: EdgeMesh, s: Section, top: number, material: number, across = 1, { h, wh, oh } = bedOf(out, s)) {
  const { x, z, ox, oz } = s;
  const v = out.ground.length;
  out.positions.push(x, -0.02, z, x, top, z, (x + ox) / 2, top, (z + oz) / 2, ox, 0, oz);
  out.ground.push(h, h, wh, oh);
  out.colors.push(0, material, 0, 0, material, 0, Math.round(128 * across), material, 0, Math.round(255 * across), material, 0);
  return v;
}

function connect(out: EdgeMesh, previous: number, v: number, side: number) {
  for (let i = v; i < v + 3; i++) {
    // The road face points into the street and both paving spans face up.
    const last = previous + (i - v);
    if (side > 0) out.index.push(last, last + 1, i, i, last + 1, i + 1);
    else out.index.push(last, i, last + 1, i, i + 1, last + 1);
  }
}

/** A ridge can still run diagonally across a quad after longitudinal
 * cuts. Clip the entire face at each such crease before triangulating it.
 * A planar slope needs no extra vertices. */
function fitTerrain(out: EdgeMesh) {
  const { positions: p, colors, ground: h, cell, index } = out;
  const coordinate = (i: number, axis: number) => axis === 0 ? p[3*i] : axis === 1 ? p[3*i+2] : p[3*i]+p[3*i+2];
  const split = (face: number[], axis: number, line: number) => {
    const low: number[] = [], high: number[] = [];
    let error = 0;
    const start = h.length;
    for (let j = 0; j < face.length; j++) {
      const a = face[j], b = face[(j + 1) % face.length];
      const da = coordinate(a, axis) - line, db = coordinate(b, axis) - line;
      if (da <= 1e-7) low.push(a);
      if (da >= -1e-7) high.push(a);
      if (da * db >= 0 || Math.min(Math.abs(da), Math.abs(db)) < 1e-7) continue;
      const t = da / (da - db);
      const mix = (v: number[], k: number) => v[a*3+k] + t * (v[b*3+k] - v[a*3+k]);
      const x = mix(p, 0), z = mix(p, 2), height = out.groundAt(x, z);
      error = Math.max(error, Math.abs(height - (h[a] + t * (h[b] - h[a]))));
      low.push(h.length); high.push(h.length);
      p.push(x, mix(p, 1), z);
      h.push(height);
      colors.push(Math.round(mix(colors, 0)), colors[3*a+1], colors[3*a+2]);
    }
    if (error > 0.001) return [low, high];
    h.length = start;
    p.length = colors.length = 3 * start;
    return null;
  };
  const end = index.length;
  for (let i = 0; i < end; i += 3) {
    const a = index[i], b = index[i+1], c = index[i+2];
    // Vertical faces already share the section heights.
    if (Math.min(p[3*a+1], p[3*b+1], p[3*c+1]) < 0) continue;
    let faces: number[][] | undefined;
    for (let axis = 0; axis < 3; axis++) {
      const x = coordinate(a, axis), y = coordinate(b, axis), z = coordinate(c, axis);
      const last = Math.max(x, y, z) - 1e-7;
      for (let k = Math.floor((Math.min(x, y, z) + 1e-7) / cell) + 1; k * cell < last; k++) {
        faces ??= [[a, b, c]];
        for (let j = faces.length - 1; j >= 0; j--) {
          const pair = split(faces[j], axis, k * cell);
          if (pair) { faces[j] = pair[0]; faces.push(pair[1]); }
        }
      }
    }
    if (!faces || faces.length < 2) continue;
    let first = true;
    for (const f of faces) for (let k = 2; k < f.length; k++) {
      if (first) { index[i] = f[0]; index[i+1] = f[k-1]; index[i+2] = f[k]; first = false; }
      else index.push(f[0], f[k-1], f[k]);
    }
  }
}

/** Neither section nor anything between them reaches the tile. */
function apart(a: Section, b: Section, span: number) {
  const xs = [a.x, a.ox, b.x, b.ox], zs = [a.z, a.oz, b.z, b.oz];
  return Math.max(...xs) < 0 || Math.max(...zs) < 0 || Math.min(...xs) > span || Math.min(...zs) > span;
}

/** Cut everything laid since these marks along the edges of the tile, exactly where the neighbour
 * cuts the same triangles, and drop what lies outside with its vertices. */
function clipToTile(out: EdgeMesh, firstIndex: number, firstVertex: number) {
  const { positions: p, ground, colors, index } = out, span = out.cell * out.grid;
  // Nearly everything lies inside. A triangle across an edge leaves five of them at most.
  const outside = new Uint8Array(ground.length);
  for (let v = 0; v < outside.length; v++) outside[v] = +!(p[3*v] >= 0 && span - p[3*v] >= 0 && p[3*v+2] >= 0 && span - p[3*v+2] >= 0);
  let across = 0;
  for (let i = firstIndex; i < index.length; i += 3) across += outside[index[i]] | outside[index[i + 1]] | outside[index[i + 2]];
  const kept = new Int32Array(index.length - firstIndex + across * 12);
  let count = 0;
  const room = (side: number, v: number) => side === 0 ? p[3*v] : side === 1 ? span - p[3*v] : side === 2 ? p[3*v+2] : span - p[3*v+2];
  // Triangles that share an edge share the point where it is cut.
  const cut = [0, 1, 2, 3].map(() => new Map<string, number>());
  const clip = (a: number, b: number, c: number) => {
    let face = [a, b, c];
    for (let side = 0; side < 4; side++) {
      if (face.every(v => room(side, v) >= 0)) continue;
      const next: number[] = [];
      face.forEach((a, j) => {
        const b = face[(j + 1) % face.length], ra = room(side, a), rb = room(side, b);
        if (ra >= 0) next.push(a);
        if ((ra >= 0) === (rb >= 0)) return;
        const key = a < b ? `${a},${b}` : `${b},${a}`, known = cut[side].get(key);
        if (known !== undefined) { next.push(known); return; }
        const t = ra / (ra - rb), v = ground.length;
        cut[side].set(key, v);
        for (let k = 0; k < 3; k++) {
          p.push(p[3*a+k] + t * (p[3*b+k] - p[3*a+k]));
          // The paving pattern is a name, the way across it a measure.
          colors.push(k ? colors[3*a+k] : Math.round(colors[3*a] + t * (colors[3*b] - colors[3*a])));
        }
        ground.push(out.groundAt(p[3*v], p[3*v+2]));
        next.push(v);
      });
      face = next;
      if (face.length < 3) break;
    }
    for (let k = 2; k < face.length; k++) { kept[count++] = face[0]; kept[count++] = face[k - 1]; kept[count++] = face[k]; }
  };
  for (let i = firstIndex; i < index.length; i += 3) {
    const a = index[i], b = index[i + 1], c = index[i + 2];
    if (outside[a] | outside[b] | outside[c]) clip(a, b, c);
    else { kept[count++] = a; kept[count++] = b; kept[count++] = c; }
  }
  // Close up the ranks of the vertices still in use.
  const place = new Int32Array(ground.length - firstVertex).fill(-1);
  for (let i = 0; i < count; i++) if (kept[i] >= firstVertex) place[kept[i] - firstVertex] = 0;
  let n = firstVertex;
  for (let i = 0; i < place.length; i++) {
    if (place[i] < 0) continue;
    const v = firstVertex + i;
    if (v !== n) {
      for (let k = 0; k < 3; k++) { p[3*n+k] = p[3*v+k]; colors[3*n+k] = colors[3*v+k]; }
      ground[n] = ground[v];
    }
    place[i] = n++;
  }
  p.length = colors.length = 3 * n;
  ground.length = n;
  while (index.length < firstIndex + count) index.push(0);
  index.length = firstIndex + count;
  for (let i = 0; i < count; i++) index[firstIndex + i] = kept[i] < firstVertex ? kept[i] : place[kept[i] - firstVertex];
}

/** Split the kerb, back of the walk and tie-in to the ground at terrain creases: the places between
 * the two sections, from the first to the last. Mostly there are none. */
function cuts(a: Section, b: Section, cell: number) {
  const ts: number[] = [];
  split(ts, a.x, b.x, cell);
  split(ts, a.z, b.z, cell);
  split(ts, a.x + a.z, b.x + b.z, cell);
  split(ts, (a.x + a.ox) / 2, (b.x + b.ox) / 2, cell);
  split(ts, (a.z + a.oz) / 2, (b.z + b.oz) / 2, cell);
  split(ts, (a.x + a.z + a.ox + a.oz) / 2, (b.x + b.z + b.ox + b.oz) / 2, cell);
  split(ts, a.ox, b.ox, cell);
  split(ts, a.oz, b.oz, cell);
  split(ts, a.ox + a.oz, b.ox + b.oz, cell);
  return ts;
}

function split(ts: number[], p: number, q: number, cell: number) {
  const last = Math.max(p, q) / cell;
  for (let i = Math.floor(Math.min(p, q) / cell) + 1; i < last; i++) {
    const t = (i * cell - p) / (q - p);
    if (!(t > 1e-6 && t < 1 - 1e-6)) continue;
    let k = ts.length;
    for (; k > 0 && ts[k - 1] > t; k--) ts[k] = ts[k - 1];
    ts[k] = t;
  }
}

/** Can people walk here? `median`: on the strip between two carriageways of one avenue. */
export type Footing = 'no' | 'bare' | 'median' | 'paved';

/** A straight piece of road on the ground. Coordinates in map units, `half` and `lift` in metres. */
export type WalkRoad = Capsule & {
  lift: number;
  /** Paving pattern, 0 for a road without a pavement of its own. */
  material: number;
  /** A driveway: the pavement goes on behind its mouth, and comes up to it at full width. */
  yard?: boolean;
  /** The road runs on past this end as a bridge or a tunnel: nothing closes it there. */
  openA?: boolean; openB?: boolean;
  /** The foot of a ramp: the road leaves the ground here. */
  climbs?: boolean;
};

export type WalkPlan = {
  /** The verge beside road `road` at this point, looking away from it along nx, nz. */
  footing: (road: number, x: number, z: number, nx: number, nz: number) => Footing;
  /** A deck too low to walk under stands over this point. */
  under?: (x: number, z: number) => boolean;
  /** Middles of the painted crossings' ends, on the kerb. */
  landings?: readonly (readonly [number, number])[];
  /** Footpaths, `half` in metres. */
  paths?: readonly Capsule[];
  /** A long clear kerb with its road on the left, for the drains and covers in the gutter. */
  frontage?: (road: number, ax: number, az: number, bx: number, bz: number) => void;
};

/** A cross section of the walk, in metres: the kerb, the back edge and the way along the kerb. */
type Station = Section & { s: number; lift: number };
/** What lies between a station and the next one. `away`: the street leaves the ground here or goes under a
 * deck too low to walk below, `far`: out of sight. */
type Bay = { state: Footing | 'far' | 'away'; material: number; road?: number; yard?: boolean };
/** An inside corner rounded off between two streets, or a round end or a side of a street. */
type Part = { stations: Station[]; bays: Bay[] };
type Corner = Part & { a: Edge; b: Edge };
type Band = Part & { closed: boolean; edges: Edge[] };
/** A dropped kerb: level for `flat` metres either way, then up over `ramp`. */
type Dip = { s: number; flat: number; ramp: number };

/** A gap in the houses this short (m) is no reason to break a pavement. Long enough for the round
 * end of a street with houses along both its sides. */
const SHORT_GAP = 12;
/** Nor is a glimpse of another carriageway: an avenue runs beside its other half for longer. */
const SHORT_MEDIAN = 24;
/** No driveway is this narrow (m): only the round end of a road showing past the one beside it. */
const SLIT = 3;
/** How far (m) past the edge of the tile the verges are still looked at: over any gap above, so
 * both tiles settle it alike, and within the 29 m of roads the map gives beyond the edge. */
const OVER_EDGE = 26;
/** Nor is there a pavement shorter than this between two driveways. One that comes from nowhere, out of
 * the open country or from under a bridge, has to be longer to be worth it, and narrows into the kerb. */
const SHORT_WALK = 2 * (RAMP + ZEBRA_HALF), LONE_WALK = 25, NARROWS = 5;
/** Below this turn an inside corner is a mitre: the asphalt it leaves out is under 3 cm deep. */
const MITRE = Math.PI / 10;
/** An island is paved all round or not at all, up to this size (m²) or this mean width (m). */
const ISLAND = 600, SLIM = 12;
/** The strip between two carriageways of an avenue stays green, a refuge this small (m²) does not. */
const REFUGE = 150;
/** The lawn left inside a paved island is at least this large (m²). */
const LAWN = 15;
/** The middle of a roundabout: an island up to this size (m²) and at least this round, 1 for a true
 * circle. A wider one is a square with people in it, a city block comes to 0.8. The map does not always tell
 * a roundabout is one-way. */
const CIRCLE = 8000, ROUND = 0.88;
/** Nobody walks there. It has the kerb stone alone, this share of a pavement's width. */
const STONE = 0.31;
/** The wedge between two roads running together that goes to the asphalt, at most (m²). */
const GORE = 60;
/** The middle of a round end stands on the asphalt by this share of its radius: the rim there is
 * a polygon of 16 sides, 1.9% short of the arc. */
const TUCK = 0.02;

const pieces = (n: number, size: number) => Math.max(1, Math.ceil(n / size - 1e-6));
const open = (b: Bay) => b.state === 'bare' || b.state === 'median';
const shut = (b: Bay) => b.state === 'no' || b.state === 'away';
/** A pavement that stops here stops at nothing: the street goes on without it. */
const nowhere = (b?: Bay) => !!b && (open(b) || b.state === 'away');
/** Or it stops at a road that has none. Only a driveway is a gap in it. */
const without = (b?: Bay) => b?.state === 'no' && !b.yard;

/** Items by 16 m cell. */
class Buckets<T> {
  private cells = new Map<number, T[]>();
  add(item: T, ax: number, az: number, bx: number, bz: number, pad: number) {
    for (let x = Math.floor((Math.min(ax, bx) - pad) / 16); x <= Math.floor((Math.max(ax, bx) + pad) / 16); x++) {
      for (let z = Math.floor((Math.min(az, bz) - pad) / 16); z <= Math.floor((Math.max(az, bz) + pad) / 16); z++) {
        const key = (x + 4096) * 16384 + z + 4096, list = this.cells.get(key);
        if (list) list.push(item); else this.cells.set(key, [item]);
      }
    }
  }
  at(x: number, z: number): readonly T[] {
    return this.cells.get((Math.floor(x / 16) + 4096) * 16384 + Math.floor(z / 16) + 4096) ?? [];
  }
}

function area(ring: readonly { x: number; z: number }[]) {
  let sum = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) sum += ring[j].x * ring[i].z - ring[i].x * ring[j].z;
  return sum / 2;
}

/** The turn from one edge to the next, positive at an inside corner. */
function turnBetween(a: Edge, b: Edge) {
  const [ax, az] = edgeNormal(a, a.to), [bx, bz] = edgeNormal(b, b.from);
  return Math.atan2(bx * az - bz * ax, ax * bx + az * bz);
}

/** The cross section on the kerb of an edge taken CORNER_RADIUS from the road. */
function stationOn(e: Edge, t: number, lift: number, tuck = 0): Station {
  const [x, z] = edgePoint(e, t, -CORNER_RADIUS - tuck), [nx, nz] = edgeNormal(e, t);
  return { x, z, ox: x + nx * 2 * WALK_WIDTH, oz: z + nz * 2 * WALK_WIDTH, lift, s: 0 };
}

const between = (a: Station, b: Station, t: number): Station => ({
  x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, ox: a.ox + (b.ox - a.ox) * t, oz: a.oz + (b.oz - a.oz) * t,
  s: a.s + (b.s - a.s) * t, lift: a.lift + (b.lift - a.lift) * t,
});

/** One band round one outline: straight sides, round ends, and an arc or a mitre in every inside corner. */
function layBand(edges: readonly Edge[], ids: readonly number[], closed: boolean, roads: readonly WalkRoad[],
  footing: (e: Edge, t: number) => Bay['state'], under: (x: number, z: number) => boolean, corners: Corner[]): Band {
  const parts = ids.map((id): Part => {
    const e = edges[id], { lift, material, yard } = roads[e.road], arc = isArc(e);
    const count = arc ? pieces(e.to - e.from, Math.PI / 8) : pieces(e.to - e.from, 1.4);
    const at = (i: number) => e.from + (e.to - e.from) * i / count;
    const stations = [stationOn(e, e.from, lift)], bays: Bay[] = [];
    let state = footing(e, at(0.5));
    for (let i = 1; i <= count; i++) {
      const next = i < count ? footing(e, at(i + 0.5)) : undefined;
      if (!arc && next === state) continue;
      bays.push({ state, material, road: arc ? undefined : e.road, yard });
      stations.push(stationOn(e, at(i), lift, arc && i < count ? TUCK * roads[e.road].half : 0));
      if (next) state = next;
    }
    return { stations, bays };
  });
  const all: Part[] = [];
  ids.forEach((id, n) => {
    all.push(parts[n]);
    const m = (n + 1) % ids.length;
    if (!m && !closed) return;
    const a = edges[id], b = edges[ids[m]], turn = turnBetween(a, b);
    const from = parts[n].stations, to = parts[m].stations, p = roads[a.road], q = roads[b.road];
    if (turn < MITRE) {
      const [vx, vz] = edgePoint(a, a.to), [ax, az] = edgeNormal(a, a.to), [bx, bz] = edgeNormal(b, b.from);
      const d = hypot(ax + bx, az + bz), nx = (ax + bx) / d, nz = (az + bz) / d, stretch = 1 / Math.cos(turn / 2);
      const x = vx - nx * CORNER_RADIUS * stretch, z = vz - nz * CORNER_RADIUS * stretch, back = 2 * WALK_WIDTH * stretch;
      const shared = { x, z, ox: x + nx * back, oz: z + nz * back, lift: (p.lift + q.lift) / 2, s: 0 };
      from[from.length - 1] = shared;
      to[0] = { ...shared };
      return;
    }
    const [vx, vz] = edgePoint(a, a.to), [ax, az] = edgeNormal(a, a.to);
    const count = 2 * pieces(turn, Math.PI / 5), last = parts[n].bays[parts[n].bays.length - 1].state, first = parts[m].bays[0].state;
    const state = (['paved', 'far', 'median'] as const).find(s => last === s || first === s) ?? last;
    const corner: Corner = { a, b, stations: [from[from.length - 1]], bays: [] };
    for (let i = 1; i <= count; i++) {
      // Split at the bisector so the shader never interpolates paving IDs.
      corner.bays.push({ state, material: i <= count / 2 ? p.material || q.material : q.material || p.material, yard: p.yard || q.yard });
      if (i === count) break;
      const cos = Math.cos(turn * i / count), sin = Math.sin(turn * i / count);
      const nx = ax * cos + az * sin, nz = az * cos - ax * sin, near = CORNER_RADIUS - 2 * WALK_WIDTH;
      corner.stations.push({ x: vx - nx * CORNER_RADIUS, z: vz - nz * CORNER_RADIUS, ox: vx - nx * near, oz: vz - nz * near,
        lift: p.lift + (q.lift - p.lift) * i / count, s: 0 });
    }
    corner.stations.push(to[0]);
    corner.bays.forEach((bay, i) => {
      const s = between(corner.stations[i], corner.stations[i + 1], 0.5);
      if (under(s.x + (s.ox - s.x) / 4, s.z + (s.oz - s.z) / 4)) bay.state = 'away';
    });
    corners.push(corner);
    all.push(corner);
  });
  // Each part starts on the station the last one ended on. A ring ends on a copy of its first.
  const stations = [{ ...all[0].stations[0] }], bays: Bay[] = [];
  for (const part of all) {
    for (let i = 1; i < part.stations.length; i++) stations.push({ ...part.stations[i] });
    bays.push(...part.bays);
  }
  measure(stations);
  return { stations, bays, closed, edges: ids.map(id => edges[id]) };
}

function measure(stations: Station[]) {
  for (let i = 0; i < stations.length; i++) {
    const p = stations[i - 1], q = stations[i];
    q.s = p ? p.s + hypot(q.x - p.x, q.z - p.z) : 0;
  }
}

/** Runs of neighbouring bays that are alike, as [first, past the last]. */
function runs({ bays }: Band, alike: (a: Bay, b: Bay) => boolean) {
  const out: [number, number][] = [];
  for (let i = 0; i < bays.length; i++) {
    if (i && alike(bays[i - 1], bays[i])) out[out.length - 1][1] = i + 1;
    else out.push([i, i + 1]);
  }
  return out;
}

/** The bays on either side of a run. */
const around = ({ bays, closed }: Band, from: number, to: number) => closed
  ? [bays[(from || bays.length) - 1], bays[to % bays.length]] : [bays[from - 1], bays[to]] as (Bay | undefined)[];

/** All of an island is in sight. Across an edge the neighbour must see all of it too. */
const inSight = (ring: readonly Station[], size: number) => (['x', 'z'] as const).every(axis => {
  const low = Math.min(...ring.map(p => p[axis])), high = Math.max(...ring.map(p => p[axis]));
  return low > -OVER_EDGE && high < size + OVER_EDGE && (low > 0 || high < OVER_EDGE) && (high < size || low > size - OVER_EDGE);
});

/** Decide where the band is really paved, ignoring gaps and scraps too short to make sense. */
function settle(band: Band, size: number) {
  const { stations, bays, closed } = band;
  const ring = stations.slice(1), hole = closed ? -area(ring) : 0;
  const whole = closed && inSight(ring, size);
  const length = (from: number, to: number) => stations[to].s - stations[from].s;
  // One side of a small island must not end where the other one goes on.
  if (whole && hole > 0 && (hole < ISLAND || hole / stations[stations.length - 1].s * 2 < SLIM)) {
    let paved = 0, bare = 0;
    bays.forEach((b, i) => {
      if (b.state === 'paved' || (b.state === 'median' && hole < REFUGE)) paved += length(i, i + 1);
      else if (!shut(b)) bare += length(i, i + 1);
    });
    for (const b of bays) if (!shut(b)) b.state = paved > bare ? 'paved' : 'bare';
  }
  // Start a ring at a change, so no run is cut in two.
  const turn = (alike: (a: Bay, b: Bay) => boolean) => {
    const cut = closed ? bays.findIndex((b, i) => !alike(bays[(i || bays.length) - 1], b)) : 0;
    if (cut <= 0) return;
    stations.pop();
    stations.push(...stations.splice(0, cut));
    stations.push({ ...stations[0] });
    bays.push(...bays.splice(0, cut));
    measure(stations);
  };
  const last = bays.length;
  const beside = (from: number, to: number) => (closed || (from > 0 && to < last)) &&
    [bays[(from || last) - 1], bays[to % last]].every(b => b.state === 'paved');
  const kind = (a: Bay, b: Bay) => a.state === b.state || (open(a) && open(b));
  const same = (a: Bay, b: Bay) => (a.state === 'paved') === (b.state === 'paved');
  turn(kind);
  for (const [from, to] of runs(band, kind)) {
    if (bays[from].state === 'far') continue;
    const limit = !open(bays[from]) ? SLIT : bays.slice(from, to).some(b => b.state === 'bare') ? SHORT_GAP : SHORT_MEDIAN;
    if (bays[from].state !== 'paved' && length(from, to) < limit && beside(from, to)) for (let i = from; i < to; i++) bays[i].state = 'paved';
  }
  // Beyond the roads in sight only the neighbour knows, and only it draws.
  for (const b of bays) if (b.state === 'far') b.state = 'paved';
  turn(same);
  for (const [from, to] of runs(band, same)) {
    if (bays[from].state !== 'paved' || (closed && to - from === last)) continue;
    const [before, after] = around(band, from, to);
    // An end that narrows takes its own length.
    const least = SHORT_WALK + NARROWS * [before, after].filter(without).length;
    if (length(from, to) < (nowhere(before) || nowhere(after) ? LONE_WALK : least)) for (let i = from; i < to; i++) bays[i].state = 'bare';
  }
  turn(same);
  return { hole, whole };
}

/** The middle of a roundabout is edged all round, whatever its roads are and whoever lives there. */
function circle({ stations, bays, closed, edges }: Band, size: number, under: (x: number, z: number) => boolean) {
  const hole = closed ? -area(stations.slice(1)) : 0;
  if (hole < LAWN || hole > CIRCLE || !bays.some(b => b.material) || !inSight(stations, size)) return false;
  // The rounded corners alone make any narrow wedge a round spot. Judge it with its corners as sharp as the asphalt has them.
  let full = hole, round = stations[stations.length - 1].s;
  edges.forEach((e, i) => {
    const turn = turnBetween(e, edges[(i + 1) % edges.length]), half = Math.tan(Math.max(0, Math.min(turn, 3)) / 2);
    if (turn < MITRE) return;
    full += CORNER_RADIUS ** 2 * (half - turn / 2);
    round += CORNER_RADIUS * (2 * half - turn);
  });
  if (4 * Math.PI * full < ROUND * round ** 2) return false;
  bays.forEach((b, i) => {
    const p = between(stations[i], stations[i + 1], 0.5);
    if (!shut(b) || (!b.material && !under(p.x, p.z))) b.state = 'paved';
  });
  for (const p of stations) { p.ox = p.x + (p.ox - p.x) * STONE; p.oz = p.z + (p.oz - p.z) * STONE; }
  return true;
}

/** A wide street that ends on a narrow one, or a little past its middle, shows its round end on the
 * far side. Draw it back: the pavement opposite a T runs straight on, over that bit of asphalt. */
function trimEnds(roads: readonly WalkRoad[], near: readonly number[][]) {
  const pulls: (() => void)[] = [];
  roads.forEach((r, i) => {
    const len = hypot(r.bx - r.ax, r.bz - r.az);
    for (const end of [0, 1]) {
      const x = end ? r.bx : r.ax, z = end ? r.bz : r.az, sign = end ? 1 : -1;
      const ux = sign * (r.bx - r.ax) / len, uz = sign * (r.bz - r.az) / len;
      let least = Infinity;
      for (const j of near[i]) {
        const o = roads[j], dx = o.bx - o.ax, dz = o.bz - o.az, long = hypot(dx, dz);
        const side = -dz * ux + dx * uz < 0 ? -1 : 1, nx = -dz / long * side, nz = dx / long * side, across = nx * ux + nz * uz;
        // As wide a street that goes on from here needs this end whole.
        const from = hypot(x - o.ax, z - o.az) < 0.01 ? 1 : hypot(x - o.bx, z - o.bz) < 0.01 ? -1 : 0;
        if (from && o.half > r.half - 0.01 && from * (dx * ux + dz * uz) > -0.2 * long) { least = Infinity; break; }
        const along = ((x - o.ax) * dx + (z - o.az) * dz) / long, off = (x - o.ax) * nx + (z - o.az) * nz;
        if (across < 0.5 || along < -0.01 || along > long + 0.01 || Math.abs(off) > o.half) continue;
        least = Math.min(least, (off + r.half - o.half) / across);
      }
      if (least < 1e-3 || least === Infinity) continue;
      const by = Math.min(least, len * 0.45);
      pulls.push(() => { if (end) { r.bx -= ux * by; r.bz -= uz * by; } else { r.ax -= ux * by; r.az -= uz * by; } });
    }
  });
  for (const pull of pulls) pull();
}

/**
 * The pavements of a tile: one band along the outline of all its asphalt. The outline is taken
 * CORNER_RADIUS away from the roads and brought back, so every inside corner comes out as an arc
 * and the band never folds or breaks, whatever meets at a junction. It only ends where the houses
 * do, at a road without pavements, at a railway and at a bridge.
 */
export function streetWalks(out: EdgeMesh, input: readonly WalkRoad[], toMerc: number, plan: WalkPlan) {
  if (!input.some(r => r.material)) return;
  const roads = input.map((r): WalkRoad => ({ ...r, ax: r.ax / toMerc, az: r.az / toMerc, bx: r.bx / toMerc, bz: r.bz / toMerc }));
  const size = out.cell * out.grid / toMerc;
  const near = nearRoads(roads, CORNER_RADIUS);
  trimEnds(roads, near);
  const edges = asphaltOutline(roads, near, CORNER_RADIUS);
  const paths = new Buckets<Capsule>(), landings = new Buckets<readonly [number, number]>();
  for (const p of plan.paths ?? []) {
    const path = { ax: p.ax / toMerc, az: p.az / toMerc, bx: p.bx / toMerc, bz: p.bz / toMerc, half: p.half };
    paths.add(path, path.ax, path.az, path.bx, path.bz, WALK_CLEARANCE + 6);
  }
  for (const [mx, mz] of plan.landings ?? []) {
    const x = mx / toMerc, z = mz / toMerc;
    landings.add([x, z], x, z, x, z, 6);
  }
  const under = (x: number, z: number) => !!plan.under?.(x * toMerc, z * toMerc);
  const footing = (e: Edge, t: number): Bay['state'] => {
    const road = roads[e.road];
    if (road.climbs || (road.material && ((e.part === 1 && road.openB) || (e.part === 3 && road.openA)))) return 'away';
    if (!road.material) return 'no';
    const [x, z] = edgePoint(e, t, WALK_WIDTH / 2 - CORNER_RADIUS), [nx, nz] = edgeNormal(e, t);
    if (Math.min(x, z) < -OVER_EDGE || Math.max(x, z) > size + OVER_EDGE) return 'far';
    if (under(x, z)) return 'away';
    return plan.footing(e.road, x * toMerc, z * toMerc, nx, nz);
  };

  const corners: Corner[] = [], paved = new Set<Bay>(), firstIndex = out.index.length, firstVertex = out.ground.length;
  for (const { edges: ids, closed } of outlineRings(edges)) {
    const band = layBand(edges, ids, closed, roads, footing, under, corners);
    // Nothing but rounded corners: a spot in a wedge too narrow for a pavement along its sides.
    if (closed && ids.reduce((sum, id) => sum + (edges[id].to - edges[id].from) * (isArc(edges[id]) ? roads[edges[id].road].half : 1), 0) < CORNER_RADIUS) continue;
    const stone = circle(band, size, under), { hole, whole } = settle(band, size), { stations, bays } = band;
    const all = closed && bays.every(b => b.state === 'paved');
    // The speck of grass in the middle of a small paved island is paved too.
    const filled = all && whole && !stone && hole > 0 && -area(stations.slice(1).map(p => ({ x: p.ox, z: p.oz }))) < LAWN;
    for (const [from, to] of runs(band, (a, b) => (a.state === 'paved') === (b.state === 'paved'))) {
      if (bays[from].state !== 'paved') continue;
      const run = { stations: stations.slice(from, to + 1), bays: bays.slice(from, to) };
      // Round the corner of a driveway it comes up to the mouth at full width: it goes on behind it.
      const turns = [cornerAt(band, from, 1), cornerAt(band, to, -1)];
      const narrows = all || stone ? [false, false] : around(band, from, to).map((b, i) => without(b) || b?.state === 'no' && !turns[i] || nowhere(b));
      const rim = pave(out, run, dips(run, paths, landings, all), toMerc, !all, filled, stone ? STONE : 1, narrows);
      if (filled) {
        const index = earcut(rim.flatMap(v => [out.positions[3 * v], out.positions[3 * v + 2]]), undefined, 2);
        for (let i = 0; i < index.length; i += 3) face(out, rim[index[i]], rim[index[i + 1]], rim[index[i + 2]]);
      }
    }
    for (const b of bays) if (b.state === 'paved') paved.add(b);
    if (plan.frontage) bays.forEach(({ state, road }, i) => {
      const p = stations[i], q = stations[i + 1];
      if (state !== 'paved' || road === undefined || q.s - p.s < 25) return;
      const clip = clipSegment(p.x, p.z, q.x, q.z, size);
      if (!clip || hypot(clip[2] - clip[0], clip[3] - clip[1]) < 25) return;
      const [ax, az, bx, bz] = clip.map(v => v * toMerc);
      plan.frontage!(road, ax, az, bx, bz);
    });
  }
  fillCorners(out, roads, asphaltOutline(roads, near, 0), edges, corners.filter(c => paved.has(c.bays[0])), plan, toMerc);
  clipToTile(out, firstIndex, firstVertex);
  fitTerrain(out);
}

/** Whether the walk that starts or ends at this station goes round a real corner there, not a bend. */
function cornerAt({ stations, bays }: Band, end: number, step: 1 | -1) {
  let i = end;
  while (bays[step > 0 ? i : i - 1]?.road === undefined && bays[step > 0 ? i : i - 1]) i += step;
  const p = stations[end], q = stations[i], ax = p.ox - p.x, az = p.oz - p.z, bx = q.ox - q.x, bz = q.oz - q.z;
  return ax * bx + az * bz < Math.SQRT1_2 * Math.hypot(ax, az) * Math.hypot(bx, bz);
}

/** Where the walk comes down to the road: at the painted crossings and at the footpaths over it. */
function dips({ stations, bays }: Part, paths: Buckets<Capsule>, landings: Buckets<readonly [number, number]>, closed: boolean): Dip[] {
  const found: Dip[] = [];
  bays.forEach((_, i) => {
    const count = pieces(stations[i + 1].s - stations[i].s, 8);
    for (let n = 0; n < count; n++) {
      const a = between(stations[i], stations[i + 1], n / count), b = between(stations[i], stations[i + 1], (n + 1) / count);
      const marked = landings.at((a.x + b.x) / 2, (a.z + b.z) / 2), trodden = paths.at((a.x + b.x) / 2, (a.z + b.z) / 2);
      if (!marked.length && !trodden.length) continue;
      const dx = b.x - a.x, dz = b.z - a.z, len = hypot(dx, dz);
      if (len < 1e-4) continue;
      for (const [x, z] of marked) {
        const u = ((x - a.x) * dx + (z - a.z) * dz) / (len * len);
        if (u < -1e-3 || u > 1.001 || Math.abs((x - a.x) * dz - (z - a.z) * dx) > 0.35 * len) continue;
        found.push({ s: a.s + u * (b.s - a.s), flat: ZEBRA_HALF, ramp: RAMP });
      }
      // Paths are met on the middle of the walk.
      const cx = a.x + (a.ox - a.x) / 4, cz = a.z + (a.oz - a.z) / 4;
      const ex = b.x + (b.ox - b.x) / 4 - cx, ez = b.z + (b.oz - b.z) / 4 - cz, reach = hypot(ex, ez);
      if (reach < 1e-4) continue;
      for (const p of trodden) {
        const px = p.bx - p.ax, pz = p.bz - p.az, long = hypot(px, pz), cross = ex * pz - ez * px;
        // A parallel mapped footway can share the pavement.
        const sin = Math.abs(cross) / (reach * long);
        if (sin < 0.5) continue;
        const u = ((p.ax - cx) * pz - (p.az - cz) * px) / cross, v = ((p.ax - cx) * ez - (p.az - cz) * ex) / cross;
        if (u < 0 || u > 1 || v * long < -WALK_CLEARANCE || (v - 1) * long > WALK_CLEARANCE) continue;
        // Measured across the path: an oblique one gets a wider landing.
        found.push({ s: a.s + u * (b.s - a.s), flat: ZEBRA_HALF / sin, ramp: RAMP / sin });
      }
    }
  });
  if (!closed) return found;
  const round = stations[stations.length - 1].s;
  return found.flatMap(d => [d, { ...d, s: d.s - round }, { ...d, s: d.s + round }]);
}

/** Lay a paved run. Returns the vertices along its back edge. */
function pave(out: EdgeMesh, { stations, bays }: Part, low: Dip[], toMerc: number, dropped: boolean, filled: boolean, across: number, narrows: boolean[]): number[] {
  const start = stations[0].s, end = stations[stations.length - 1].s, length = end - start;
  const ramp = Math.min(RAMP, length * 0.25);
  const rise = dropped ? RISE * Math.min(1, Math.max(0, length - 5) / 4) : RISE;
  const up = (s: number) => {
    let h = dropped ? Math.min(1, (s - start) / ramp, (end - s) / ramp) : 1;
    for (const d of low) h = Math.min(h, (Math.abs(s - d.s) - d.flat) / d.ramp);
    return Math.max(0, h) * rise;
  };
  const creases = low.flatMap(d => [d.s - d.flat - d.ramp, d.s - d.flat, d.s + d.flat, d.s + d.flat + d.ramp]);
  if (dropped) creases.push(start + ramp, end - ramp);
  /** Where a narrowing run ends in a corner only its kerb stone goes round: the back of the walk would fold there. */
  const sides = bays.flatMap((b, i) => b.road === undefined ? [] : [i]);
  const first = narrows[0] && sides.length ? stations[sides[0]].s : start, last = narrows[1] && sides.length ? stations[sides[sides.length - 1] + 1].s : end;
  /** the share of its width the walk has here */
  const room = Math.min(NARROWS, (last - first) / 3);
  const share = (s: number) => {
    const t = Math.max(0, Math.min(narrows[0] ? (s - first) / room : 1, narrows[1] ? (last - s) / room : 1, 1));
    return Math.max(0.08, t * (2 - t));
  };
  const narrowed = (p: Station): Station => {
    const k = share(p.s);
    return k < 1 ? { ...p, ox: p.x + (p.ox - p.x) * k, oz: p.z + (p.oz - p.z) * k } : p;
  };
  for (const n of [1, 2, 3, 4, 5, 6]) {
    if (narrows[0]) creases.push(first + room * n / 6);
    if (narrows[1]) creases.push(last - room * n / 6);
  }
  creases.sort((a, b) => a - b);

  // A road with no pavement of its own takes the pattern of the one beside it.
  const pattern = bays.find(b => b.material)?.material ?? 255;
  // The sections that shape the walk: its bends, its ramps and its changes of paving.
  const line: { at: Station; material: number }[] = [];
  let next = 0;
  stations.forEach((p, i) => {
    const q = stations[i + 1];
    const material = bays[Math.min(i, bays.length - 1)].material || line[line.length - 1]?.material || pattern;
    line.push({ at: narrowed(p), material });
    if (!q) return;
    while (next < creases.length && creases[next] <= p.s + 1e-3) next++;
    for (; next < creases.length && creases[next] < q.s - 1e-3; next++) {
      line.push({ at: narrowed(between(p, q, (creases[next] - p.s) / (q.s - p.s))), material });
    }
  });
  const kept = [line[0]];
  for (let i = 1, held = 0; i < line.length; i++) {
    const a = line[held], b = line[i + 1];
    if (b && line[i].material === a.material) {
      let straight = true;
      for (let j = held + 1; j <= i && straight; j++) {
        const p = line[j].at, t = (p.s - a.at.s) / (b.at.s - a.at.s || 1), m = between(a.at, b.at, t);
        straight = hypot(p.x - m.x, p.z - m.z) < 0.004 && hypot(p.ox - m.ox, p.oz - m.oz) < 0.004 &&
          Math.abs(p.lift + up(p.s) - m.lift - (up(a.at.s) + (up(b.at.s) - up(a.at.s)) * t)) < 5e-4;
      }
      if (straight) continue;
    }
    kept.push(line[i]);
    held = i;
  }

  const span = out.cell * out.grid, rim: number[] = [];
  const place = (p: Station, top: number, material: number, bed?: Bed) => {
    const v = profile(out, p, top, material, across * share(p.s), bed);
    if (filled) {
      out.positions[3 * v + 10] = top;
      out.colors[3 * v + 9] = 128;
      rim.push(v + 3);
    }
    return v;
  };
  const cap = (v: number, first: boolean) => {
    if (first) out.index.push(v, v + 1, v + 2, v, v + 2, v + 3);
    else out.index.push(v, v + 2, v + 1, v, v + 3, v + 2);
  };
  const scaled = (p: Station): Station => ({ ...p, x: p.x * toMerc, z: p.z * toMerc, ox: p.ox * toMerc, oz: p.oz * toMerc });
  let prev = -1, material = -1;
  for (let i = 0; i + 1 < kept.length; i++) {
    const a = scaled(kept[i].at), b = scaled(kept[i + 1].at);
    if (apart(a, b, span)) { prev = -1; continue; }
    const from = a.lift + up(a.s), to = b.lift + up(b.s);
    if (prev < 0 || material !== kept[i].material) {
      material = kept[i].material;
      if (prev >= 0 && filled) rim.pop();
      prev = place(a, from, material);
      if (dropped && i === 0) cap(prev, true);
    }
    // Follow the ground between the sections, wherever it isn't level already.
    const ts = cuts(a, b, out.cell);
    if (ts.length) {
      let held = 0, before = bedOf(out, a), here = between(a, b, ts[0]), bed = bedOf(out, here);
      for (let j = 0; j < ts.length; j++) {
        const t = ts[j], p = here, under = bed, next = ts[j + 1] ?? 1;
        here = between(a, b, next);
        bed = bedOf(out, here);
        if (t - held < 1e-6) continue;
        const ratio = (t - held) / (next - held);
        const bent = (at: 'h' | 'wh' | 'oh') => Math.abs(under[at] - before[at] * (1 - ratio) - bed[at] * ratio) >= 0.0005;
        if (!bent('h') && !bent('oh') && !bent('wh')) continue;
        const v = place(p, from + (to - from) * t, material, under);
        connect(out, prev, v, -1);
        prev = v;
        held = t;
        before = under;
      }
    }
    const v = place(b, to, material);
    connect(out, prev, v, -1);
    prev = v;
    if (dropped && i + 2 === kept.length) cap(v, false);
  }
  // The ring closes on the place it started from.
  if (filled) rim.pop();
  return rim;
}

/** A triangle that faces up, whichever way round it comes. */
function face(out: EdgeMesh, a: number, b: number, c: number) {
  const p = out.positions;
  const turn = (p[3*b] - p[3*a]) * (p[3*c+2] - p[3*a+2]) - (p[3*b+2] - p[3*a+2]) * (p[3*c] - p[3*a]);
  if (turn < 0) out.index.push(a, b, c); else if (turn > 0) out.index.push(a, c, b);
}

/**
 * Asphalt for the sharp tips the rounded corners cut off, and paving for the slots between roads
 * too narrow for a walk of their own. Both are found on the roads' real outline: from the
 * place where an arc leaves it to the place where that arc, or another one, comes back.
 */
function fillCorners(out: EdgeMesh, roads: readonly WalkRoad[], edges: readonly Edge[], wide: readonly Edge[], corners: readonly Corner[], plan: WalkPlan, toMerc: number) {
  type Spot = { x: number; z: number; lift: number };
  const sides = new Map<number, number[]>();
  edges.forEach((e, i) => {
    const key = e.road * 4 + e.part, list = sides.get(key);
    if (list) list.push(i); else sides.set(key, [i]);
  });
  const locate = (e: Edge, t: number) => {
    const slack = 0.01 / (isArc(e) ? roads[e.road].half : 1);
    return sides.get(e.road * 4 + e.part)?.find(i => t > edges[i].from - slack && t < edges[i].to + slack) ?? -1;
  };
  const returns = new Map<number, { t: number; corner: Corner }[]>();
  // The kerbs that have a band along them, paved or not.
  const touched = new Set(wide.map(e => locate(e, (e.from + e.to) / 2)));
  for (const corner of corners) {
    const at = locate(corner.b, corner.b.from), list = returns.get(at);
    if (list) list.push({ t: corner.b.from, corner }); else returns.set(at, [{ t: corner.b.from, corner }]);
  }
  const spot = (e: Edge, t: number): Spot => {
    const [x, z] = edgePoint(e, t);
    return { x, z, lift: roads[e.road].lift };
  };
  const trace = (e: Edge, from: number, to: number, ring: Spot[]) => {
    const count = isArc(e) ? pieces(Math.abs(to - from), Math.PI / 8) : 1;
    for (let i = 0; i <= count; i++) ring.push(spot(e, from + (to - from) * i / count));
  };
  for (const corner of corners) {
    let at = locate(corner.a, corner.a.to), t = corner.a.to;
    const ring: Spot[] = [];
    let closed = false;
    for (let n = 0; at >= 0 && n < 40; n++) {
      const e = edges[at];
      const back = returns.get(at)?.filter(r => r.t > t - 0.01).sort((a, b) => a.t - b.t)[0];
      trace(e, Math.min(Math.max(t, e.from), e.to), back ? Math.max(back.t, t) : e.to, ring);
      // Two arcs with one slot between them leave it green.
      if (back) { closed = back.corner === corner; break; }
      at = e.next;
      if (at >= 0) t = edges[at].from;
    }
    if (!closed) continue;
    for (let i = corner.stations.length - 2; i > 0; i--) ring.push(corner.stations[i]);
    const wedge = Math.abs(area(ring));
    if (wedge < 1e-3 || wedge > GORE) continue;
    asphalt(ring);
  }
  function asphalt(ring: Spot[]) {
    // One height where two streets meet, and a face down to the lower one.
    const flat: Spot[] = [];
    for (const p of ring) {
      const last = flat[flat.length - 1];
      if (last && hypot(last.x - p.x, last.z - p.z) < 1e-3) { last.lift = Math.max(last.lift, p.lift); continue; }
      flat.push({ ...p });
    }
    while (flat.length > 1 && hypot(flat[0].x - flat[flat.length - 1].x, flat[0].z - flat[flat.length - 1].z) < 1e-3) flat.pop();
    if (flat.length < 3) return;
    const vertex = (x: number, z: number, lift: number) => {
      out.positions.push(x, lift, z);
      out.ground.push(out.groundAt(x, z));
      out.colors.push(128, 0, 0); // asphalt at a junction, in the near mesh only
      return out.ground.length - 1;
    };
    const index = earcut(flat.flatMap(p => [p.x, p.z]), undefined, 2);
    for (let i = 0; i < index.length; i += 3) {
      const [a, b, c] = [flat[index[i]], flat[index[i + 1]], flat[index[i + 2]]];
      if (Math.abs((b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x)) < 1e-7) continue;
      face(out, vertex(a.x * toMerc, a.z * toMerc, a.lift), vertex(b.x * toMerc, b.z * toMerc, b.lift), vertex(c.x * toMerc, c.z * toMerc, c.lift));
    }
    for (let i = 1; i < ring.length; i++) {
      const p = ring[i - 1], q = ring[i];
      if (Math.abs(p.lift - q.lift) < 0.005 || hypot(p.x - q.x, p.z - q.z) > 1e-3) continue;
      const other = p.lift < q.lift ? ring[i - 2] : ring[i + 1];
      if (!other) continue;
      const low = vertex(p.x * toMerc, p.z * toMerc, Math.min(p.lift, q.lift)), high = vertex(p.x * toMerc, p.z * toMerc, Math.max(p.lift, q.lift));
      const far = vertex(other.x * toMerc, other.z * toMerc, other.lift);
      if (p.lift < q.lift) out.index.push(low, high, far); else out.index.push(low, far, high);
    }
  }

  // Holes in the asphalt that no walk fits into: a refuge, raised as one.
  for (const { edges: ids, closed } of outlineRings(edges)) {
    if (!closed || ids.some(id => touched.has(id) || !roads[edges[id].road].material)) continue;
    const ring: Spot[] = [];
    for (const id of ids) trace(edges[id], edges[id].from, edges[id].to, ring);
    const hole = -area(ring);
    if (hole <= 0.01) continue;
    if (hole < 1.5) { asphalt(ring); continue; }
    const e = edges[ids.reduce((a, b) => edges[a].to - edges[a].from > edges[b].to - edges[b].from ? a : b)];
    const [x, z] = edgePoint(e, (e.from + e.to) / 2, 0.3), [nx, nz] = edgeNormal(e, (e.from + e.to) / 2);
    if (!/paved|median/.test(plan.footing(e.road, x * toMerc, z * toMerc, nx, nz))) continue;
    refuge(ring, roads[e.road].material);
  }
  function refuge(ring: Spot[], material: number) {
    const clean = ring.filter((p, i) => hypot(p.x - ring[(i || ring.length) - 1].x, p.z - ring[(i || ring.length) - 1].z) > 1e-3);
    if (clean.length < 3) return;
    const first = out.ground.length;
    for (const p of clean) {
      const x = p.x * toMerc, z = p.z * toMerc, h = out.groundAt(x, z);
      out.positions.push(x, -0.02, z, x, p.lift + RISE, z);
      out.ground.push(h, h);
      // Past the kerb stone in the shader's measure, so the top shows its paving.
      out.colors.push(0, material, 0, 60, material, 0);
    }
    clean.forEach((_, i) => {
      const a = first + 2 * i, b = first + 2 * ((i + 1) % clean.length);
      out.index.push(a, b, a + 1, b, b + 1, a + 1);
    });
    const index = earcut(clean.flatMap(p => [p.x, p.z]), undefined, 2);
    for (let i = 0; i < index.length; i += 3) face(out, first + 2 * index[i] + 1, first + 2 * index[i + 1] + 1, first + 2 * index[i + 2] + 1);
  }
}
