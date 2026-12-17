import type { RoadXY } from './roadNetwork.ts';
import type { Frontage } from './roadside.ts';
import { clipSegment } from './groundVector.ts';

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
const STEP = 1.4;
// Include half a sample plus a small margin between a raised edge and crossing traffic.
export const WALK_CLEARANCE = WALK_WIDTH / 2 + STEP / 2 + 0.15;

type Section = { x: number; z: number; ox: number; oz: number };
export type Crossing = { x: number; z: number; ux: number; uz: number; junction?: boolean };
type Walk = {
  a: Section; b: Section; side: number; lift: number; material: number;
  dropStart: boolean; dropEnd: boolean; trimmed: boolean; crossings?: Crossing[];
};

function crossingDistance(p: Section, c: Crossing) {
  return (p.x - c.x) * c.ux + (p.z - c.z) * c.uz;
}

function crossingRise(p: Section, crossings: Crossing[] | undefined, toMerc: number) {
  let up = 1;
  if (crossings) for (const c of crossings) {
    up = Math.min(up, (Math.abs(crossingDistance(p, c)) / toMerc - ZEBRA_HALF) / RAMP);
  }
  return Math.max(0, up);
}

/** One common profile for the straight runs and the curves between them. */
function profile(out: EdgeMesh, s: Section, top: number, material: number,
  h = out.groundAt(s.x, s.z), wh = out.groundAt((s.x + s.ox) / 2, (s.z + s.oz) / 2), oh = out.groundAt(s.ox, s.oz)) {
  const { x, z, ox, oz } = s;
  const v = out.ground.length;
  out.positions.push(x, -0.02, z, x, top, z, (x + ox) / 2, top, (z + oz) / 2, ox, 0, oz);
  out.ground.push(h, h, wh, oh);
  out.colors.push(0, material, 0, 0, material, 0, 128, material, 0, 255, material, 0);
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

function outside(s: Section, span: number) {
  return Math.min(s.x, s.z, s.ox, s.oz) < 0 || Math.max(s.x, s.z, s.ox, s.oz) > span;
}

// The two edges meet a diagonal tile crossing at different distances.
function clipStrip(a: Section, b: Section, span: number) {
  const inner = clipSegment(a.x, a.z, b.x, b.z, span);
  const outer = clipSegment(a.ox, a.oz, b.ox, b.oz, span);
  if (!inner || !outer) return false;
  [a.x, a.z, b.x, b.z] = inner;
  [a.ox, a.oz, b.ox, b.oz] = outer;
  return true;
}

/** Split the kerb, back of the walk and tie-in to the ground at terrain creases. */
function cuts(a: Section, b: Section, cell: number) {
  const ts = [0, 1];
  const split = (p: number, q: number) => {
    const last = Math.max(p, q) / cell;
    for (let i = Math.floor(Math.min(p, q) / cell) + 1; i < last; i++) ts.push((i * cell - p) / (q - p));
  };
  split(a.x, b.x);
  split(a.z, b.z);
  split(a.x + a.z, b.x + b.z);
  split((a.x + a.ox) / 2, (b.x + b.ox) / 2);
  split((a.z + a.oz) / 2, (b.z + b.oz) / 2);
  split((a.x + a.z + a.ox + a.oz) / 2, (b.x + b.z + b.ox + b.oz) / 2);
  split(a.ox, b.ox);
  split(a.oz, b.oz);
  split(a.ox + a.oz, b.ox + b.oz);
  return ts;
}

function strip(out: EdgeMesh, walk: Walk, toMerc: number) {
  const { a, b, side, lift, dropStart, dropEnd, material, crossings } = walk;
  const ts = cuts(a, b, out.cell);
  const length = Math.hypot(b.x - a.x, b.z - a.z);
  // Discard isolated offcuts after corner joins. A complete short street
  // still needs its level paving, even when both ends meet the road.
  if (walk.trimmed && dropStart && dropEnd && length < 2 * (RAMP + ZEBRA_HALF) * toMerc) return;
  const ramp = Math.min(RAMP * toMerc, length * 0.25) / length;
  const rise = dropStart && dropEnd ? RISE * Math.min(1, Math.max(0, length / toMerc - 5) / 4) : RISE;
  if (dropStart) ts.push(ramp);
  if (dropEnd) ts.push(1 - ramp);
  // Measure the lowered section from the paint, including on the
  // uninterrupted sidewalk opposite a T.
  const creases: number[] = [];
  if (crossings) for (const c of crossings) {
    const from = crossingDistance(a, c), to = crossingDistance(b, c);
    for (const offset of [-ZEBRA_HALF - RAMP, -ZEBRA_HALF, ZEBRA_HALF, ZEBRA_HALF + RAMP]) {
      const t = (offset * toMerc - from) / (to - from);
      if (t > 0 && t < 1) { ts.push(t); creases.push(t); }
    }
  }
  ts.sort((l, r) => l - r);
  let prev = -1, prevH = 0, prevWalk = 0, prevOuter = 0;
  for (let j = 0; j < ts.length; j++) {
    const t = ts[j];
    if (t - prev < 1e-6) continue;
    const x = a.x + t * (b.x - a.x), z = a.z + t * (b.z - a.z);
    const ox = a.ox + t * (b.ox - a.ox), oz = a.oz + t * (b.oz - a.oz);
    const wx = (x + ox) / 2, wz = (z + oz) / 2;
    const h = out.groundAt(x, z), wh = out.groundAt(wx, wz), oh = out.groundAt(ox, oz);
    // Omit co-linear cuts on level ground, keeping the ramp creases.
    const keep = (dropStart && t === ramp) || (dropEnd && t === 1 - ramp) || creases.includes(t);
    if (prev >= 0 && j + 1 < ts.length && !keep) {
      const next = ts[j + 1];
      const ratio = (t - prev) / (next - prev);
      const hi = out.groundAt(a.x + next * (b.x - a.x), a.z + next * (b.z - a.z));
      const hw = out.groundAt(wx + (next - t) * (b.x - a.x + b.ox - a.ox) / 2,
        wz + (next - t) * (b.z - a.z + b.oz - a.oz) / 2);
      const ho = out.groundAt(a.ox + next * (b.ox - a.ox), a.oz + next * (b.oz - a.oz));
      if (Math.abs(h - (prevH * (1 - ratio) + hi * ratio)) < 0.0005 &&
          Math.abs(wh - (prevWalk * (1 - ratio) + hw * ratio)) < 0.0005 &&
          Math.abs(oh - (prevOuter * (1 - ratio) + ho * ratio)) < 0.0005) continue;
    }
    const section = { x, z, ox, oz };
    const up = Math.min(crossingRise(section, crossings, toMerc), dropStart ? t / ramp : 1, dropEnd ? (1 - t) / ramp : 1);
    // The stone and paving share one plane. Only the road has a step.
    // Behind the walk, meet the ground instead of exposing a second wall.
    const v = profile(out, section, lift + rise * up, material, h, wh, oh);
    if ((prev < 0 && dropStart) || (t === 1 && dropEnd)) {
      if ((prev < 0) === (side > 0)) out.index.push(v, v+2, v+1, v, v+3, v+2);
      else out.index.push(v, v+1, v+2, v, v+2, v+3);
    }
    if (prev >= 0) connect(out, v - 4, v, side);
    prev = t;
    prevH = h;
    prevWalk = wh;
    prevOuter = oh;
  }
}

type Obstacle = boolean | RoadXY[];
type End = {
  walk: Walk; start: boolean; other: RoadXY[];
  ux: number; uz: number; side: number;
};
type LooseEnd = Omit<End, 'other'>;
export type KerbPlan = {
  crossings: Map<RoadXY, Crossing[]>;
  joins: Map<string, { x: number; z: number; ends: LooseEnd[] }>;
  ends: Map<RoadXY[], End[]>;
  pending: Walk[];
};

/** Extend the two road-facing edges to their intersection, then replace
 * the tip with a tangent arc. Both directions point away from the turn. */
function roundCorner(out: EdgeMesh, a: End, b: End, toMerc: number, builtUp: Frontage) {
  const cross = a.ux * b.uz - a.uz * b.ux, dot = a.ux * b.ux + a.uz * b.uz;
  if (cross < 0.5 || dot > 0.8) return false; // nearly straight or a merge
  const p = a.start ? a.walk.a : a.walk.b, q = b.start ? b.walk.a : b.walk.b;
  const dx = p.x - q.x, dz = p.z - q.z;
  const da = (dx * b.uz - dz * b.ux) / cross, db = (dx * a.uz - dz * a.ux) / cross;
  // Both ends must come from the same crossing. The sample centres are
  // half a walk behind the kerb, with at most half a step of uncertainty.
  const clearance = (WALK_CLEARANCE + WALK_WIDTH / 2 * dot) * toMerc / cross;
  if (Math.max(Math.abs(da - clearance), Math.abs(db - clearance)) > (STEP / 2 + 0.15) * toMerc) return false;
  const x = p.x - da * a.ux, z = p.z - da * a.uz;
  const radius = CORNER_RADIUS * toMerc, width = 2 * WALK_WIDTH * toMerc;
  const tangent = (1 + dot) / cross;
  const cx = x + radius * (tangent * a.ux - a.uz), cz = z + radius * (tangent * a.uz + a.ux);
  const span = out.cell * out.grid;
  if (outside({ x, z, ox: cx, oz: cz }, span) || !builtUp(cx, cz, -a.uz, a.ux)) return false;
  // All three edges are concentric, including the tie-in to the ground.
  const section = (nx: number, nz: number): Section => ({
    x: cx - radius * nx, z: cz - radius * nz,
    ox: cx - (radius - width) * nx, oz: cz - (radius - width) * nz,
  });
  function trim(e: End) {
    const far = e.start ? e.walk.b : e.walk.a;
    const s = section(-e.uz * e.side, e.ux * e.side);
    if (outside(s, span) || (far.x - s.x) * e.ux + (far.z - s.z) * e.uz < 0.25 * toMerc ||
        (far.ox - s.ox) * e.ux + (far.oz - s.oz) * e.uz < 0.25 * toMerc) return null;
    return s;
  }
  const first = trim(a), last = trim(b);
  if (!first || !last) return false;
  Object.assign(p, first);
  Object.assign(q, last);
  if (a.start) a.walk.dropStart = false; else a.walk.dropEnd = false;
  if (b.start) b.walk.dropStart = false; else b.walk.dropEnd = false;

  const turn = Math.atan2(cross, -dot);
  const steps = 2 * Math.ceil(turn / (Math.PI / 5));
  const road = (x: number, z: number, lift: number) => {
    const v = out.ground.length;
    out.positions.push(x, lift, z);
    out.ground.push(out.groundAt(x, z));
    out.colors.push(128, 0, 0); // asphalt at a junction, in the near mesh only
    return v;
  };
  // Fill only the wedge released by rounding. Keep the drive surface intact.
  const root = road(x, z, Math.max(a.walk.lift, b.walk.lift));
  let prevRoad = -1, prevWalk = -1;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps, angle = turn * t;
    const cos = Math.cos(angle), sin = Math.sin(angle);
    const s = i === 0 ? first : i === steps ? last :
      section(-a.uz * cos + a.ux * sin, a.ux * cos + a.uz * sin);
    const lift = a.walk.lift + (b.walk.lift - a.walk.lift) * t;
    const edge = road(s.x, s.z, lift);
    if (i) out.index.push(root, edge, prevRoad);
    // Close the vertical seam along the lower carriageway. The two
    // asphalt heights differ by up to 5 cm at the old sharp corner.
    if (i === 0 && a.walk.lift < b.walk.lift) out.index.push(road(x, z, lift), root, edge);
    if (i === steps && b.walk.lift < a.walk.lift) out.index.push(road(x, z, lift), edge, root);
    prevRoad = edge;
    // Split at the bisector so the shader never interpolates paving IDs.
    const up = Math.min(crossingRise(s, a.walk.crossings, toMerc), crossingRise(s, b.walk.crossings, toMerc));
    const top = lift + RISE * up;
    const v = profile(out, s, top, i <= steps / 2 ? a.walk.material : b.walk.material);
    if (i) connect(out, prevWalk, v, -1);
    prevWalk = i === steps / 2 && a.walk.material !== b.walk.material ? profile(out, s, top, b.walk.material) : v;
  }
  return true;
}

/** A feature split (including the back of a T) is not a driveway.
 * Join only reciprocal, unblocked continuations of the same cross section.
 * The two normals bisect the turn, so both faces share the same mitre. */
function joinThrough(ends: LooseEnd[], x: number, z: number) {
  function mate(a: LooseEnd) {
    let found: LooseEnd | undefined;
    for (const b of ends) {
      if (a.side === b.side || a.ux * b.ux + a.uz * b.uz > -0.94) continue;
      if (found) return;
      found = b;
    }
    return found;
  }
  for (const a of ends) {
    if (a.side < 0) continue;
    const b = mate(a);
    if (!b || mate(b) !== a) continue;
    const p = a.start ? a.walk.a : a.walk.b, q = b.start ? b.walk.a : b.walk.b;
    const f = 1 / (1 - a.ux * b.ux - a.uz * b.uz);
    const joint = {
      x: x + (p.x + q.x - 2 * x) * f, z: z + (p.z + q.z - 2 * z) * f,
      ox: x + (p.ox + q.ox - 2 * x) * f, oz: z + (p.oz + q.oz - 2 * z) * f,
    };
    const fits = (end: LooseEnd) => {
      const far = end.start ? end.walk.b : end.walk.a;
      return (far.x - joint.x) * end.ux + (far.z - joint.z) * end.uz > 0.05 &&
        (far.ox - joint.ox) * end.ux + (far.oz - joint.oz) * end.uz > 0.05;
    };
    if (!fits(a) || !fits(b)) continue;
    Object.assign(p, joint);
    Object.assign(q, joint);
    for (const e of [a, b]) {
      if (e.start) e.walk.dropStart = false; else e.walk.dropEnd = false;
    }
  }
}

/** Only pair ends that were actually stopped by one another's street.
 * This also handles a T where the main road has no vertex at the junction. */
export function streetCorners(out: EdgeMesh, plan: KerbPlan, toMerc: number, builtUp: Frontage) {
  for (const [line, ends] of plan.ends) for (const a of ends) {
    if (a.side < 0) continue;
    for (const b of plan.ends.get(a.other) ?? []) {
      if (b.side > 0 || b.other !== line || !(b.start ? b.walk.dropStart : b.walk.dropEnd)) continue;
      if (roundCorner(out, a, b, toMerc, builtUp)) break;
    }
  }
  for (const { x, z, ends } of plan.joins.values()) if (ends.length > 1) joinThrough(ends, x, z);
  for (const walk of plan.pending) strip(out, walk, toMerc);
  fitTerrain(out);
}

/** Only the inside of a bend can fold back on itself. The outside can
 * continue even on very short chords of a rounded corner. */
function mitre(ux: number, uz: number, len: number, dx: number, dz: number, reach: number, side: number) {
  const other = Math.hypot(dx, dz);
  const dot = ux * dx + uz * dz;
  if (!other || dot <= 0) return null;
  const m = (ux * dz - uz * dx) / (other + dot);
  return side * m * reach < 0.48 * Math.min(len, other) ? m : null;
}

export function streetKerbs(out: EdgeMesh, line: RoadXY[], k: number, toMerc: number, half: number, lift: number, cls: string,
  builtUp: Frontage,
  blocked: (x: number, z: number, ux: number, uz: number, paths?: Map<object, Crossing>, side?: number, along?: number) => Obstacle,
  inset?: (x: number, z: number, ux: number, uz: number, cover: boolean) => void,
  plan?: KerbPlan, level = 0) {
  const width = WALK_WIDTH * toMerc, reach = half + 2 * width, span = out.cell * out.grid;
  // Keep the pattern continuous through bends and over tile boundaries.
  const paving = cls === 'primary' ? 252 : cls === 'secondary' ? 253 : cls === 'tertiary' ? 254 : 255;
  for (let i = 1, from = 0, to = 0; i < line.length; i++) {
    const p = line[i - 1], q = line[i], before = line[i - 2], after = line[i + 1];
    const ax = p.x * k, az = p.y * k, dx = (q.x - p.x) * k, dz = (q.y - p.y) * k;
    const len = Math.hypot(dx, dz);
    from = to;
    to += len;
    if (len < 1e-6) continue;
    const ux = dx / len, uz = dz / len;
    for (const side of [-1, 1]) {
      const start = before && mitre(ux, uz, len, (p.x - before.x) * k, (p.y - before.y) * k, reach, -side);
      const end = after && mitre(ux, uz, len, (after.x - q.x) * k, (after.y - q.y) * k, reach, side);
      // Take cuts on the actual mitred strip. A square cut part way through
      // a short chord can end up behind its start on the inside of a bend.
      const m0 = start ?? 0, dm = (end ?? 0) - m0;
      const section = (t: number): Section => {
        const x = ax + t * dx, z = az + t * dz, m = m0 + t * dm;
        const nx = (-uz - ux * m) * side, nz = (ux - uz * m) * side;
        return { x: x + nx * half, z: z + nz * half, ox: x + nx * reach, oz: z + nz * reach };
      };
      // Leave space at junctions, merges, rail crossings and footpaths. Only
      // the ends of clear runs emit geometry, independent of the sampling rate.
      const offset = side * (half + width / 2);
      const along = len - offset * dm;
      const count = Math.ceil(along / (STEP * toMerc));
      const paths = new Map<object, Crossing>();
      let first = -1;
      let previous: Obstacle = false;
      for (let j = 0; j <= count; j++) {
        const s = along * (j + 0.5) / count - offset * m0;
        const x = ax + ux * s - uz * offset;
        const z = az + uz * s + ux * offset;
        // Inspect land behind each verge independently, including on long
        // roads where the last houses give way to fields part way along.
        const hit = j === count || !builtUp(x, z, -uz * side, ux * side) || blocked(x, z, ux, uz, paths, side, from + s);
        if (!hit) {
          if (first < 0) first = j;
          continue;
        }
        const prior = previous;
        previous = hit;
        if (first < 0) continue;
        const trimmed = first !== 0 || j !== count;
        const head = first === 0 && !before, tail = j === count && !after;
        let dropStart = first !== 0 || start == null;
        let dropEnd = j !== count || end == null;
        const a = section(first / count);
        const b = section(j / count);
        first = -1;
        const clipStart = outside(a, span), clipEnd = outside(b, span);
        if (clipStart || clipEnd) {
          if (!clipStrip(a, b, span)) continue;
          if (clipStart) dropStart = false;
          if (clipEnd) dropEnd = false;
        }
        const length = Math.hypot(b.x - a.x, b.z - a.z);
        if (length < 0.05) continue;
        const paint = plan?.crossings.get(p);
        const crossings = paths.size ? [...(paint ?? []), ...paths.values()] : paint;
        const walk = { a, b, side, lift, dropStart, dropEnd, trimmed, material: paving, crossings };
        if (plan && ((dropStart && (head || Array.isArray(prior))) || (dropEnd && (tail || Array.isArray(hit))))) {
          const ends = plan.ends.get(line) ?? [];
          if (dropStart && Array.isArray(prior)) ends.push({ walk, other: prior, start: true, ux, uz, side });
          if (dropEnd && Array.isArray(hit)) ends.push({ walk, other: hit, start: false, ux: -ux, uz: -uz, side: -side });
          if (ends.length) plan.ends.set(line, ends);
          const loose = (point: RoadXY, start: boolean, sign: number) => {
            const x = point.x * k, z = point.y * k;
            const key = [x, z, half, lift, level].join(',');
            const joint = plan.joins.get(key) ?? { x, z, ends: [] };
            joint.ends.push({ walk, start, ux: ux * sign, uz: uz * sign, side: side * sign });
            plan.joins.set(key, joint);
          };
          if (head && dropStart) loose(p, true, 1);
          if (tail && dropEnd) loose(q, false, -1);
          plan.pending.push(walk);
        } else strip(out, walk, toMerc);
        // Only long, clear frontages. The road-facing edge of a mitred
        // section is parallel to its source segment.
        if (inset && length > 25 * toMerc) {
          const seed = (Math.imul(Math.round(a.x * 17), 73856093) ^ Math.imul(Math.round(a.z * 17), 19349663)) >>> 0;
          for (let s = (10 + seed % 13) * toMerc, n = 0; s < length - 5 * toMerc; s += (42 + (seed % 17)) * toMerc, n++) {
            const cover = (seed + n) % 4 === 0;
            const offset = (cover ? 1.24 : 0.235) * toMerc * side;
            const x = a.x + s * ux + uz * offset, z = a.z + s * uz - ux * offset;
            if (!blocked(x, z, ux, uz)) inset(x, z, ux, uz, cover);
          }
        }
      }
    }
  }
}
