import { DRAPED_TOLERANCE, segmentDistance, ONE_SURFACE, type RoadDeck, type RoadPoint } from './roadNetwork.ts';

/** The actual upward-facing pavement triangles: x, height, z per vertex. */
export type RoadSurfaceData = {
  triangles: Float32Array;
  /** Float offset where the elevated decks begin. */
  groundEnd: number;
  cell: number; x0: number; z0: number; nx: number; nz: number;
  offsets: Uint32Array;
  entries: Uint32Array;
};
const physicalSections = new WeakMap<object, ReturnType<typeof makeSections>>();

/** One cross section shared by both adjacent pieces and every part of the deck. */
export function deckSections(deck: Pick<RoadDeck, 'pts' | 'h' | 'frame' | 'half' | 'runningHalf'>, half: number, physical = false) {
  if (physical && deck.half) {
    let sections = physicalSections.get(deck);
    if (!sections) { sections = makeSections(deck, half, true); physicalSections.set(deck, sections); }
    return sections;
  }
  return makeSections(deck, half, physical);
}

function makeSections(deck: Pick<RoadDeck, 'pts' | 'h' | 'frame' | 'half' | 'runningHalf'>, half: number, physical: boolean) {
  const sections = deck.pts.map(([x, z], i) => {
    let normal = deck.frame?.[i];
    if (!normal) {
      const p = deck.pts[Math.max(0, i - 1)], q = deck.pts[Math.min(deck.pts.length - 1, i + 1)];
      const len = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
      normal = [-(q[1] - p[1]) / len, (q[0] - p[0]) / len];
    }
    const width = physical ? deck.half?.[i] ?? half : half;
    return { x, z, h: deck.h[i], normal, half: width, left: [x + normal[0] * width, z + normal[1] * width] as RoadPoint, right: [x - normal[0] * width, z - normal[1] * width] as RoadPoint };
  });
  // Two mitres can reverse the inside edge across distinct heights.
  // Keep the full turning radius on level corners. On a slope, share
  // the overhang with the square cut, leaving the outside untouched.
  if (physical) for (let i = 2; i + 1 < sections.length; i++) {
    const a = sections[i-1], b = sections[i];
    if (Math.abs(b.h - a.h) <= DRAPED_TOLERANCE / 2) continue;
    const dx = b.x - a.x, dz = b.z - a.z, len2 = dx*dx + dz*dz;
    if (!len2) continue;
    const along = (p: RoadPoint) => (p[0] - a.x)*dx + (p[1] - a.z)*dz;
    const inset = (p: RoadPoint, d: number): RoadPoint => [p[0] - dx*d/len2, p[1] - dz*d/len2];
    for (const side of ['left', 'right'] as const) {
      const u = along(a[side]), v = along(b[side]);
      if (u < v || u <= 0 || v >= len2) continue;
      // Pull both corners towards their square cuts by the same
      // fraction, leaving half a segment between their projections.
      const ratio = 1 - 0.5 * len2 / (len2 + u - v);
      const first = inset(a[side], u * ratio), last = inset(b[side], (v - len2) * ratio);
      // Pulling an inner corner back towards a square cut can bring
      // its guard across either adjoining lane. Keep the turning room.
      const width = deck.runningHalf;
      if (width && Math.abs(b.h - a.h) <= ONE_SURFACE) {
        const clips = (p: RoadPoint) => deck.pts.some((q, j) =>
          j > 0 && segmentDistance(p[0], p[1], deck.pts[j-1], q) < width);
        if (clips(first) || clips(last)) continue;
      }
      a[side] = first;
      b[side] = last;
    }
  }
  return sections;
}

// Signed vertical offsets at the left and right shoulders of a station.
const crossfalls = new WeakMap<RoadDeck, Map<number, RoadPoint>>();

export function setCrossfalls(deck: RoadDeck, offsets: Map<number, RoadPoint>) {
  crossfalls.set(deck, offsets);
  pavement.delete(deck);
}

export function deckHeight(deck: RoadDeck, i: number, x: number, z: number) {
  // Both pieces bordering a welded section must use its single grade.
  // A nearby landing must not tilt just the uncut side of the seam.
  if (deck.seams?.has(i) || deck.seams?.has(i + 1)) return deck.h[i];
  const h = sectionHeight(deck, i, x, z);
  const offsets = crossfalls.get(deck)?.get(i);
  if (!offsets) return h;
  const t = acrossSection(deck, i, x, z);
  // Ends turn about the common centre, even when only one shoulder
  // bears on another road. Split there when triangulating the section.
  const end = i === 0 || i + 1 === deck.pts.length;
  const change = end ? offsets[t > 0 ? 0 : 1] * Math.abs(t) : (offsets[0] * (1 + t) + offsets[1] * (1 - t)) / 2;
  if (change >= 0 || !deck.approach) return h + change;
  return Math.max(h + change, Math.min(h, deck.approach.at.driveAt(x, z)));
}

function acrossSection(deck: RoadDeck, i: number, x: number, z: number) {
  const [nx, nz] = deck.frame![i], [cx, cz] = deck.pts[i];
  return ((x - cx) * nx + (z - cz) * nz) / ((nx * nx + nz * nz) * deck.half![i]);
}

/** The steepest slope across a road, where one edge lies on a street and the axis is up already. */
const LEAN = 0.2;

/** At touchdown the entire cross section meets the draped roadway. Higher
 * up, ease out the transverse ground slope without changing the solved grade.
 * An edge on another street stays down with it, as far as a car can take the
 * slope, and lets go as gradually as the road climbs. */
function sectionHeight(deck: RoadDeck, i: number, x: number, z: number) {
  const ramp = deck.approach, h = deck.h[i];
  if (!ramp || ramp.flat[i] === 1) return h;
  const ground = ramp.at.driveAt(x, z), draped = ground + ramp.rise[i];
  const height = Math.max(ground, draped + (h - draped) * ramp.flat[i]);
  if (!ramp.left[i] && !ramp.right[i]) return height;
  const across = acrossSection(deck, i, x, z);
  if (!(across > 0 ? ramp.left[i] : ramp.right[i])) return height;
  const lean = LEAN * deck.half![i] / ramp.at.toMerc * (1 - ramp.flat[i] ** 2);
  return height - Math.min(height - ground, lean) * Math.min(1, Math.abs(across));
}

export function deckLift(deck: RoadDeck, i: number) {
  const ramp = deck.approach;
  return ramp ? ramp.lift + (0.18 - ramp.lift) * ramp.flat[i] : 0.18;
}

type Corner = [number, number, number, number];

export function surfacePlane(a: Corner, b: Corner, c: Corner) {
  const ux = b[0] - a[0], uz = b[1] - a[1], vx = c[0] - a[0], vz = c[1] - a[1];
  const det = ux * vz - uz * vx;
  if (Math.abs(det) < 1e-10) return null;
  const h = a[2] + a[3], u = b[2] + b[3] - h, v = c[2] + c[3] - h;
  const dx = (u * vz - v * uz) / det, dz = (v * ux - u * vx) / det;
  return { sign: Math.sign(det), dx, dz, at: (x: number, z: number) => h + dx * (x - a[0]) + dz * (z - a[1]) };
}

/** Split a landing on the three families of terrain edges. A triangle
 * whose corners clear the bank can still be pierced by a diagonal ridge.
 * Preserve its original plane wherever possible, including the lift that
 * remains when relief is switched off. */
export function fitBank<T extends [...Corner, ...number[]]>(face: T[], cell: number | undefined, ground: (x: number, z: number) => number,
  clearance: number, emit: (part: T[]) => void) {
  let adjusted = false;
  const parts: T[][] = [];
  const fan = (ring: T[]) => {
    for (let i = 2; i < ring.length; i++) {
      const a = ring[0], b = ring[i-1], c = ring[i];
      if (Math.abs((b[0]-a[0])*(c[1]-a[1]) - (c[0]-a[0])*(b[1]-a[1])) > 1e-7) parts.push([a,b,c]);
    }
  };
  // Interpolate every attribute, including the sleeper texture coordinates.
  const split = (ring: T[], distances: number[]) => {
    const left: T[] = [], right: T[] = [];
    let a = ring[ring.length-1], u = distances[ring.length-1];
    for (let i = 0; i < ring.length; i++) {
      const b = ring[i], v = distances[i];
      if (u * v < 0) {
        const t = u / (u - v);
        const mid = a.map((n, k) => n + (b[k] - n) * t) as T;
        left.push(mid); right.push(mid);
      }
      if (v <= 0) left.push(b);
      if (v >= 0) right.push(b);
      a = b; u = v;
    }
    return [left, right];
  };
  const coord = (p: T, axis: number) => axis === 2 ? p[0] + p[1] : p[axis];
  const cut = (ring: T[], axis: number) => {
    for (; cell && axis < 3; axis++) {
      const values = ring.map(p => coord(p, axis));
      const line = (Math.floor((Math.min(...values) + 1e-7) / cell) + 1) * cell;
      if (line >= Math.max(...values) - 1e-7) continue;
      const [left, right] = split(ring, values.map(v => v - line));
      cut(left, axis + 1); cut(right, axis);
      return;
    }
    // Within a terrain triangle both planes are affine. Cut at their
    // intersection so raising one edge cannot bury a track in the middle.
    const delta = ring.map(([x,z,h,y]) => h + y - ground(x,z) - clearance);
    if (Math.min(...delta) >= -1e-6) return fan(ring);
    adjusted = true;
    // At a shoreline the dry bank and the submerged bed are separate
    // surfaces. Recheck new cut points on both sides, lifting only.
    const support = (p: T) => {
      const floor = ground(p[0], p[1]);
      if (p[2] + p[3] >= floor + clearance - 1e-6) return p;
      const q = p.slice() as T;
      q[2] = floor;
      q[3] = clearance;
      return q;
    };
    for (const piece of split(ring, delta)) fan(piece.map(support));
  };
  cut(face, 0);
  // A span clear of the terrain keeps its original mesh and solid count.
  if (!adjusted) emit(face);
  else for (const part of parts) emit(part);
}

type Strip = { corners: Corner[]; from: number; to: number };
const pavement = new WeakMap<RoadDeck, Strip[][]>();

/** Reuse the same quads for asphalt, wheel support and parapet openings.
 * Include the axis and terrain creases at both ends of a sloping approach. */
export function roadPavement(deck: RoadDeck, half: number) {
  const cached = pavement.get(deck);
  if (cached) return cached;
  const sections = deckSections(deck, half, true);
  const pieces: Strip[][] = [[]];
  const tilt = crossfalls.get(deck);
  const ramp = deck.approach;
  const corner = (i: number, t: number): [number, number, number, number] => {
    const { left, right } = sections[i];
    const x = left[0] + (right[0] - left[0]) * t, z = left[1] + (right[1] - left[1]) * t;
    return [x, z, deckHeight(deck, i, x, z), deckLift(deck, i)];
  };
  for (let i = 1; i < sections.length; i++) {
    const piece: Strip[] = [];
    pieces.push(piece);
    const pivot = i === 1 && tilt?.has(0) || i === sections.length - 1 && tilt?.has(i);
    // In a bend on a slope the inner side is much shorter than the outer one. One diagonal would
    // carry its height across the axis: cut the piece along the middle.
    const a = sections[i - 1], b = sections[i];
    const bent = !deck.seams?.has(i) && Math.abs(a.h - b.h) > DRAPED_TOLERANCE && a.normal[0] * b.normal[1] !== a.normal[1] * b.normal[0];
    if (!pivot && !bent && (!ramp || deck.seams?.has(i) || (ramp.flat[i-1] === 1 && ramp.flat[i] === 1))) {
      const corners = [corner(i-1, 0), corner(i, 0), corner(i, 1), corner(i-1, 1)];
      const seam = deck.seams?.get(i);
      if (seam) {
        corners[seam.side > 0 ? 0 : 3] = [...seam.a, deck.h[i-1], deckLift(deck, i-1)];
        corners[seam.side > 0 ? 1 : 2] = [...seam.b, deck.h[i], deckLift(deck, i)];
      }
      piece.push({ corners, from: 0, to: 1 });
      continue;
    }
    const cuts = [0, 0.5, 1], cell = ramp?.at.cell;
    if (cell && ramp) {
      const split = (a: number, b: number) => {
        for (let k = Math.floor(Math.min(a,b) / cell) + 1; k * cell < Math.max(a,b); k++)
          cuts.push((k * cell - a) / (b - a));
      };
      for (const { left: a, right: b } of [sections[i-1], sections[i]]) {
        split(a[0], b[0]); split(a[1], b[1]); split(a[0] + a[1], b[0] + b[1]);
      }
    }
    cuts.sort((a,b) => a-b);
    let p = corner(i-1, 0), q = corner(i, 0), from = 0;
    for (let j = 1; j < cuts.length; j++) {
      if (cuts[j] - cuts[j-1] < 1e-7) continue;
      const c = corner(i, cuts[j]), d = corner(i-1, cuts[j]);
      piece.push({ corners: [p, q, c, d], from, to: cuts[j] });
      p = d; q = c; from = cuts[j];
    }
  }
  if (deck.half) pavement.set(deck, pieces);
  return pieces;
}

/** A perpendicular projection onto the axis misses the outside of a
 * mitred bend. A wall left there can cut right across a joining lane. */
export function pavementHeight(deck: RoadDeck, half: number, i: number, x: number, z: number, includeLift = false,
  weights?: (station: number, across: number, weight: number) => void) {
  for (const { corners, from, to } of roadPavement(deck, half)[i]) {
    const [a, p, q, r] = corners;
    if (x < Math.min(a[0], p[0], q[0], r[0]) - 1e-3 || x > Math.max(a[0], p[0], q[0], r[0]) + 1e-3 ||
        z < Math.min(a[1], p[1], q[1], r[1]) - 1e-3 || z > Math.max(a[1], p[1], q[1], r[1]) + 1e-3) continue;
    for (let j = 1; j <= 2; j++) {
      const b = corners[j], c = corners[j + 1];
      const ux = b[0] - a[0], uz = b[1] - a[1], vx = c[0] - a[0], vz = c[1] - a[1];
      const det = ux * vz - uz * vx;
      if (Math.abs(det) < 1e-10) continue;
      const u = ((x - a[0]) * vz - (z - a[1]) * vx) / det;
      const v = (ux * (z - a[1]) - uz * (x - a[0])) / det;
      if (u >= -1e-7 && v >= -1e-7 && u + v <= 1 + 1e-7) {
        // Barycentric contributions of the same three vertices as the mesh.
        if (weights) {
          weights(i - 1, from, 1 - u - v);
          weights(i, j === 1 ? from : to, u);
          weights(j === 1 ? i : i - 1, to, v);
        }
        const height = a[2] + u * (b[2] - a[2]) + v * (c[2] - a[2]);
        return includeLift ? height + a[3] + u * (b[3] - a[3]) + v * (c[3] - a[3]) : height;
      }
    }
  }
  return null;
}

/** Intersection of a 3D line with the footprint and height band of the
 * actual wearing course. Barycentric coordinates and height differences
 * are affine along the line, so even a short diagonal exit is detected. */
export function pavementIntervals(deck: RoadDeck, half: number, i: number, p: RoadPoint, q: RoadPoint,
  ha: number, hb: number, out: [number, number][], tolerance = ONE_SURFACE) {
  for (const { corners } of roadPavement(deck, half)[i]) faceIntervals(corners, p, q, ha, hb, out, tolerance);
}

/** The parts of p-q over one four-cornered face [x, z, height] and level with it. */
export function faceIntervals(corners: readonly (readonly number[])[], p: RoadPoint, q: RoadPoint,
  ha: number, hb: number, out: [number, number][], tolerance = ONE_SURFACE) {
  for (let j = 1; j <= 2; j++) {
    const a = corners[0], b = corners[j], c = corners[j + 1];
    const ux = b[0]-a[0], uz = b[1]-a[1], vx = c[0]-a[0], vz = c[1]-a[1];
    const det = ux*vz - uz*vx;
    if (Math.abs(det) < 1e-10) continue;
    const u0 = ((p[0]-a[0])*vz - (p[1]-a[1])*vx) / det;
    const u1 = ((q[0]-a[0])*vz - (q[1]-a[1])*vx) / det;
    const v0 = (ux*(p[1]-a[1]) - uz*(p[0]-a[0])) / det;
    const v1 = (ux*(q[1]-a[1]) - uz*(q[0]-a[0])) / det;
    let lo = 0, hi = 1;
    const clip = (l: number, r: number) => {
      if (l < 0 && r < 0) return false;
      if (l < 0) lo = Math.max(lo, l / (l - r));
      if (r < 0) hi = Math.min(hi, l / (l - r));
      return hi - lo > 1e-7;
    };
    if (!clip(u0,u1) || !clip(v0,v1) || !clip(1-u0-v0,1-u1-v1)) continue;
    const d0 = ha - a[2] - u0*(b[2]-a[2]) - v0*(c[2]-a[2]);
    const d1 = hb - a[2] - u1*(b[2]-a[2]) - v1*(c[2]-a[2]);
    if (clip(tolerance-d0,tolerance-d1) && clip(tolerance+d0,tolerance+d1)) out.push([lo,hi]);
  }
}

/** Exposed portions of a boundary, after subtracting the union of all
 * adjoining surfaces. Short exposed sections can close real corners. */
export function exposedIntervals(cuts: [number, number][]) {
  const runs: [number, number][] = [];
  let start = 0;
  for (const [lo, hi] of cuts.sort((a,b) => a[0]-b[0])) {
    if (lo > start + 1e-6) runs.push([start, lo]);
    start = Math.max(start, hi);
  }
  if (start < 1 - 1e-6) runs.push([start, 1]);
  return runs;
}

/** Open a parapet only onto the body of an actually connected road piece. */
export function deckSideOpening(deck: RoadDeck, i: number, side: number, half: number, other: RoadDeck, n: number): boolean {
  if (!deck.nodes || !other.nodes) return false;
  const shared = [deck.nodes[i - 1], deck.nodes[i]].some(id => id === other.nodes![n - 1] || id === other.nodes![n]);
  if (!shared) return false;
  const sections = deckSections(deck, half, true), a = sections[i - 1], b = sections[i];
  const pa = side > 0 ? a.left : a.right, pb = side > 0 ? b.left : b.right;
  const [ax, az] = other.pts[n - 1], [bx, bz] = other.pts[n];
  const dx = bx - ax, dz = bz - az, len2 = dx * dx + dz * dz;
  if (len2 < 1e-10) return false;
  for (const t of [0.2, 0.5, 0.8]) {
    const x = pa[0] + (pb[0] - pa[0]) * t, z = pa[1] + (pb[1] - pa[1]) * t;
    const u = ((x - ax) * dx + (z - az) * dz) / len2;
    // A rounded proximity test extended the other road past its end and punched
    // holes in intact parapets. An opening must lead onto actual pavement.
    if (u <= 0 || u >= 1) continue;
    const w = (other.half?.[n - 1] ?? half) + ((other.half?.[n] ?? half) - (other.half?.[n - 1] ?? half)) * u;
    const h = other.h[n - 1] + (other.h[n] - other.h[n - 1]) * u;
    if (Math.hypot(x - ax - u * dx, z - az - u * dz) < w - 0.01 && Math.abs(a.h + (b.h - a.h) * t - h) < 0.4) return true;
  }
  return false;
}

/** Build the collision index in the worker, never during the first wheel query. */
export function buildRoadSurface(data: Float32Array, groundEnd = 0): RoadSurfaceData {
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (let i = 0; i < data.length; i += 3) { x0 = Math.min(x0, data[i]); x1 = Math.max(x1, data[i]); z0 = Math.min(z0, data[i + 2]); z1 = Math.max(z1, data[i + 2]); }
  if (!data.length) return { triangles: data, groundEnd, cell: 32, x0: 0, z0: 0, nx: 0, nz: 0, offsets: new Uint32Array(1), entries: new Uint32Array() };
  const cell = Math.max(16, (x1 - x0) / 96, (z1 - z0) / 96);
  x0 = Math.floor(x0 / cell) * cell; z0 = Math.floor(z0 / cell) * cell;
  const nx = Math.floor((x1 - x0) / cell) + 1, nz = Math.floor((z1 - z0) / cell) + 1;
  const counts = new Uint32Array(nx * nz);
  const each = (visit: (key: number, i: number) => void) => {
    for (let i = 0; i < data.length; i += 9) {
      const xa = Math.floor((Math.min(data[i], data[i + 3], data[i + 6]) - x0) / cell), xb = Math.floor((Math.max(data[i], data[i + 3], data[i + 6]) - x0) / cell);
      const za = Math.floor((Math.min(data[i + 2], data[i + 5], data[i + 8]) - z0) / cell), zb = Math.floor((Math.max(data[i + 2], data[i + 5], data[i + 8]) - z0) / cell);
      for (let z = za; z <= zb; z++) for (let x = xa; x <= xb; x++) visit(z * nx + x, i);
    }
  };
  each(key => counts[key]++);
  const offsets = new Uint32Array(counts.length + 1);
  for (let i = 0; i < counts.length; i++) offsets[i + 1] = offsets[i] + counts[i];
  const entries = new Uint32Array(offsets[offsets.length - 1]); counts.fill(0);
  each((key, i) => { entries[offsets[key] + counts[key]++] = i; });
  return { triangles: data, groundEnd, cell, x0, z0, nx, nz, offsets, entries };
}

/** Exact triangle height, selecting the nearest storey when an altitude is supplied. */
export function surfaceHeight(data: RoadSurfaceData, x: number, z: number, altitude?: number, kind?: 'ground' | 'deck', below = Infinity): number | null {
  if ((kind === 'ground' && data.groundEnd === 0) || (kind === 'deck' && data.groundEnd === data.triangles.length)) return null;
  const cx = Math.floor((x - data.x0) / data.cell), cz = Math.floor((z - data.z0) / data.cell);
  if (cx < 0 || cz < 0 || cx >= data.nx || cz >= data.nz) return null;
  const key = cz * data.nx + cx, triangles = data.triangles;
  let best: number | null = null, score = Infinity;
  const chooseDeck = kind === 'deck' && altitude != null;
  let levels: number[] | undefined;
  let start = data.offsets[key];
  const end = data.offsets[key + 1];
  // buildRoadSurface appends offsets in ascending order in every cell.
  // Most cells in a tile containing a bridge have no deck at all.
  if (kind === 'deck') {
    if (start === end || data.entries[end - 1] < data.groundEnd) return null;
    let high = end;
    while (start < high) {
      const mid = start + Math.floor((high - start) / 2);
      if (data.entries[mid] < data.groundEnd) start = mid + 1;
      else high = mid;
    }
  }
  for (let entry = start; entry < end; entry++) {
    const i = data.entries[entry];
    if (kind === 'ground' && i >= data.groundEnd) break;
    const ax = triangles[i], az = triangles[i + 2], ux = triangles[i + 3] - ax, uz = triangles[i + 5] - az, vx = triangles[i + 6] - ax, vz = triangles[i + 8] - az;
    const den = ux * vz - uz * vx; if (Math.abs(den) < 1e-10) continue;
    const u = ((x - ax) * vz - (z - az) * vx) / den, v = (ux * (z - az) - uz * (x - ax)) / den;
    // Float32 coordinates and neighbouring quads can disagree by a few ulps.
    if (u < -1e-4 || v < -1e-4 || u + v > 1.0001) continue;
    const h = triangles[i + 1] + u * (triangles[i + 4] - triangles[i + 1]) + v * (triangles[i + 7] - triangles[i + 1]);
    if (h >= below) continue;
    const d = altitude == null ? -h : Math.abs(h - altitude);
    // Keep distinct hits only in the overlapping, altitude-aware case.
    if (chooseDeck && best != null && h !== best) (levels ??= [best]).push(h);
    if (d < score || (chooseDeck && d === score && best != null && h < best)) {
      score = d;
      best = h;
    }
  }
  // Measure the wearing course from the nearest storey throughout. Using
  // each new winner as the reference could climb a chain of overlapping decks.
  if (levels && best != null) {
    const ceiling = best + ONE_SURFACE;
    for (const h of levels) if (h > best && h <= ceiling) best = h;
  }
  return best;
}
