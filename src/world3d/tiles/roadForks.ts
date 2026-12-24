import { DRAPED_TOLERANCE, folded, ONE_SURFACE, ROAD_GRADE, ROAD_GRADE_MAX, straightRoadFrame, type PlannedRoad, type RoadDeck, type RoadPoint, type RoadWay } from './roadNetwork.ts';
import { pavementHeight, roadPavement, setCrossfalls } from './roadSurface.ts';

type Arm = { deck: RoadDeck; step: number; x: number; z: number; carriage: number; ramp: boolean };
type Sample = { p: RoadPoint; h: number; half: number; bed: number; id?: number };
/** A station of a deck and the way (+1 or -1 along it) we travel there. */
type Face = { deck: RoadDeck; i: number; step: number };
/** The cross section there as we face it. */
const facing = ({ deck, i, step }: Face): RoadPoint => [deck.frame![i][0] * step, deck.frame![i][1] * step];
const face = (faces: Face[], [x, z]: RoadPoint) => { for (const { deck, i, step } of faces) deck.frame![i] = [x * step, z * step]; };
/** A road takes this many of its half widths to turn from the shared cut of a junction to its own section. */
const UNWIND = 2;
/** The section on the way from the cut to the road's own one. Turn it, never mix the two: half-way between
 * them a mixture is narrower than either, and the edge of the road dips in there. */
function turned([ax, az]: RoadPoint, [bx, bz]: RoadPoint, t: number): RoadPoint {
  const from = Math.atan2(az, ax), to = Math.atan2(bz, bx), angle = from + t * Math.atan2(Math.sin(to - from), Math.cos(to - from));
  const size = 1 - t + t * Math.hypot(bx, bz);
  return [Math.cos(angle) * size, Math.sin(angle) * size];
}

function dot(a: Arm, b: Arm) { return a.x * b.x + a.z * b.z; }

/** Test the cut in the direction in which we leave the node.
 * Reversed map features must reverse both transverse vectors. */
function fitsEnd(arm: Arm, node: number, x: number, z: number) {
  const { deck: d, step } = arm;
  const i = step === 1 ? d.nodes!.indexOf(node) : d.nodes!.lastIndexOf(node), j = i + step;
  if (!d.frame?.[j]) return false;
  const [u, v] = d.frame[j], [p, q] = [d.pts[i], d.pts[j]];
  // The section the next station will have, not its own one: how near it is must not decide.
  const t = Math.min(1, Math.hypot(q[0] - p[0], q[1] - p[1]) / (UNWIND * d.half![i]));
  return !folded({ p, half: d.half![i] }, { p: q, half: d.half![j] }, [x, z], turned([x, z], [u * step, v * step], t));
}

/** All station arrays and the outgoing seam indices move together. */
function insertSection(d: RoadDeck, i: number, item: Sample, node: number, frame: RoadPoint) {
  const ramp = d.approach, [p, q] = [d.pts[i - 1], d.pts[i]];
  const t = Math.hypot(item.p[0] - p[0], item.p[1] - p[1]) / Math.hypot(q[0] - p[0], q[1] - p[1]);
  d.s.splice(i, 0, d.s[i - 1] + (d.s[i] - d.s[i - 1]) * t);
  d.pts.splice(i, 0, item.p);
  d.h.splice(i, 0, item.h);
  // A cut can be on dry land even when the previous station stood over water.
  d.bed.splice(i, 0, ramp?.at.groundAt(...item.p) ?? item.bed);
  d.half!.splice(i, 0, item.half);
  d.nodes!.splice(i, 0, node);
  d.frame!.splice(i, 0, frame);
  if (ramp) {
    ramp.flat.splice(i, 0, 1);
    ramp.rise.splice(i, 0, item.h - ramp.at.driveAt(...item.p));
    ramp.left.splice(i, 0, false);
    ramp.right.splice(i, 0, false);
  }
  if (d.seams?.size) {
    const previous = [...d.seams];
    d.seams.clear();
    for (const [index, seam] of previous) d.seams.set(index >= i ? index + 1 : index, seam);
  }
}

type Shoulder = { offset: number; limit: number; sum: number; weight: number };
type Contact = { gap: number; terms: [Shoulder, number][]; slack: number };

/** Relax both sides simultaneously, so a change of way order cannot give
 * the last road precedence. Each side gives up half the excess over the
 * allowed gap. A bounded number of passes also handles pinned contacts. */
function balanceShoulders(contacts: Contact[]) {
  for (let pass = 0; pass < 24; pass++) {
    const changed: Shoulder[] = [];
    for (const { gap, terms, slack } of contacts) {
      let error = gap;
      for (const [s, w] of terms) error += s.offset * w;
      if (Math.abs(error) <= slack) continue;
      error -= Math.sign(error) * slack;
      for (const [s, w] of terms) {
        if (!s.weight) changed.push(s);
        s.sum -= error * w;
        s.weight += Math.abs(w);
      }
    }
    if (!changed.length) break;
    for (const s of changed) {
      const delta = s.sum / (2 * Math.max(1, s.weight));
      s.offset = Math.max(-s.limit, Math.min(s.limit, s.offset + delta));
      s.sum = s.weight = 0;
    }
  }
}

/** Wherever two roads share their asphalt, the edge of one has to lie on the
 * other. Equal heights on the axes do not give that: on diverging grades or a
 * cross slope an edge still ends in mid-air over the other lane. It makes no
 * difference whether they part at a fork or only come close at an angle, with
 * no common point on the map. Fit the crossfalls at every such contact,
 * keeping the plan and all welds fixed. */
function fitEdges(arms: Map<number, Arm[]>, scale: number) {
  const sections = new Map<RoadDeck, Map<number, [Shoulder, Shoulder]>>();
  const contacts: Contact[] = [];
  let terms: Contact['terms'] = [];
  function add(d: RoadDeck, i: number, t: number, weight: number) {
    if (!weight || d.approach?.flat[i] === 0) return;
    const atJoint = (arms.get(d.nodes![i])?.length ?? 0) >= 3;
    if (!atJoint && (i === 0 || i === d.pts.length - 1)) return;
    if (d.clearanceNodes?.has(d.nodes![i]) || d.seams?.has(i) || d.seams?.has(i + 1)) return;
    let rows = sections.get(d);
    if (!rows) sections.set(d, rows = new Map());
    let row = rows.get(i);
    if (!row) {
      const limit = Math.min(ONE_SURFACE, ROAD_GRADE * d.half![i] / scale);
      const shoulder = () => ({ offset: 0, limit, sum: 0, weight: 0 });
      rows.set(i, row = [shoulder(), shoulder()]);
    }
    // A split end rotates around a fixed centre. Only the shoulder
    // on the sampled half contributes to the contact.
    if (!i || i + 1 === d.pts.length) {
      if (t !== 0.5) terms.push([row[t < 0.5 ? 0 : 1], weight * Math.abs(1 - 2 * t)]);
      return;
    }
    if (t !== 1) terms.push([row[0], weight * (1 - t)]);
    if (t !== 0) terms.push([row[1], weight * t]);
  }

  const decks = new Set<RoadDeck>();
  for (const group of arms.values()) for (const { deck } of group) decks.add(deck);
  const cell = 16 * scale, cells = new Map<number, [RoadDeck, number][]>();
  const cellOf = (x: number, z: number) => Math.floor(x / cell) * 65536 + Math.floor(z / cell);
  for (const d of decks) for (let i = 1; i < d.pts.length; i++) {
    const [ax, az] = d.pts[i - 1], [bx, bz] = d.pts[i];
    const reach = (j: number) => d.half![j] * Math.hypot(...d.frame![j]); // a mitre is longer than the half width
    const w = Math.max(reach(i - 1), reach(i));
    for (let x = Math.floor((Math.min(ax, bx) - w) / cell) * cell; x <= Math.max(ax, bx) + w; x += cell) {
      for (let z = Math.floor((Math.min(az, bz) - w) / cell) * cell; z <= Math.max(az, bz) + w; z += cell) {
        const key = cellOf(x + cell / 2, z + cell / 2), list = cells.get(key);
        if (list) list.push([d, i]); else cells.set(key, [[d, i]]);
      }
    }
  }
  for (const d of decks) for (let i = 1; i < d.pts.length; i++) {
    const strips = roadPavement(d, 0)[i];
    for (const side of [0, 1]) {
      const edge = (side ? strips[strips.length - 1] : strips[0]).corners;
      const p = edge[side ? 3 : 0], q = edge[side ? 2 : 1];
      for (const t of [0, 0.5, 1]) {
        const x = p[0] + (q[0] - p[0]) * t, z = p[1] + (q[1] - p[1]) * t;
        const h = (p[2] + p[3]) * (1 - t) + (q[2] + q[3]) * t;
        for (const [b, j] of cells.get(cellOf(x, z)) ?? []) {
          if (b === d) continue;
          const y = pavementHeight(b, 0, j, x, z, true, (k, u, w) => add(b, k, u, -w));
          // Beyond this the two are separate storeys.
          if (y != null && Math.abs(h - y) <= 2 * ONE_SURFACE) {
            add(d, i - 1, side, 1 - t);
            add(d, i, side, t);
            // The balance stops just short of the slack: leave room below the tolerance.
            if (terms.length) contacts.push({ gap: h - y, terms, slack: 0.75 * DRAPED_TOLERANCE });
          }
          terms = [];
        }
      }
    }
  }

  // Bound the *change* of crossfall along the road. Closely spaced
  // stations can tilt together without creating a kink between them. On a
  // slope an edge may only take what the steepest road leaves it.
  for (const [d, rows] of sections) {
    for (const [i, sides] of rows) for (const j of [i - 1, i + 1]) {
      if (!d.pts[j] || (j < i && rows.has(j))) continue;
      const run = Math.abs(d.s[j] - d.s[i]) / scale;
      const spare = ROAD_GRADE_MAX * run - Math.abs(d.h[j] - d.h[i]);
      const slack = Math.min(ROAD_GRADE * run, Math.max(0.02 * run, spare));
      if (slack >= 2 * ONE_SURFACE) continue;
      for (const side of [0, 1]) {
        const next = rows.get(j)?.[side];
        if (next) contacts.push({ gap: 0, terms: [[sides[side], 1], [next, -1]], slack });
        else sides[side].limit = Math.min(sides[side].limit, slack);
      }
    }
  }
  balanceShoulders(contacts);
  for (const [d, rows] of sections) {
    const offsets = new Map<number, RoadPoint>();
    for (const [i, [l, r]] of rows) if (l.offset || r.offset) offsets.set(i, [l.offset, r.offset]);
    if (offsets.size) setCrossfalls(d, offsets);
  }
}

/** A shallow fork has one incoming section and two outgoing ones. Cut the
 * outgoing ribbons at common stations perpendicular to the incoming road.
 * They share one inside edge until the shoulders actually part. */
export function joinRoadForks(plan: Map<number, PlannedRoad>, way: (id: number) => RoadWay | undefined, scale: number) {
  const arms = new Map<number, Arm[]>();
  for (const [id, planned] of plan) {
    const w = way(id);
    if (!w || w.rail || w.foot) continue;
    const carriage = (w.width ?? 0) * scale / 2;
    for (const deck of planned.decks) {
      if (!deck.nodes || !deck.frame || !deck.half) continue;
      for (let i = 0; i < deck.nodes.length; i++) {
        const node = deck.nodes[i];
        const list = arms.get(node) ?? [];
        for (const step of [-1, 1]) {
          const p = deck.pts[i], q = deck.pts[i + step];
          if (!q) continue;
          const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
          if (len > 1e-6) list.push({ deck, step, x: (q[0] - p[0]) / len, z: (q[1] - p[1]) / len, carriage, ramp: !!w.ramp });
        }
        arms.set(node, list);
      }
    }
  }
  type Place = Face & { carriage: number };
  /** Where the map only cuts a road in two its decks share the station. The same place on the deck that
   * goes on from the end of this one: no rule here may depend on how the map cuts a road. */
  const following = ({ deck, i, step }: Face): Place | undefined => {
    if (deck.pts[i + step]) return;
    const here = arms.get(deck.nodes![i]);
    if (here?.length !== 2) return;
    const p = deck.pts[i - step], q = deck.pts[i];
    // Two arms at a tunnel mouth face the same way: neither goes on into the other.
    const on = here.find(arm => arm.deck !== deck && arm.x * (q[0] - p[0]) + arm.z * (q[1] - p[1]) > 0);
    return on && { deck: on.deck, step: on.step, carriage: on.carriage, i: on.step === 1 ? 0 : on.deck.pts.length - 1 };
  };
  /** The stations of the road from a place on, over less than `reach` of it and short of the next junction. */
  const onward = (at: Face, reach: number) => {
    const stations: { faces: Face[]; s: number }[] = [];
    let s = 0;
    while (at.deck.pts[at.i + at.step]) {
      const { deck, i, step } = at, p = deck.pts[i], q = deck.pts[i + step];
      at = { deck, i: i + step, step };
      s += Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (s >= reach) return { stations, length: reach };
      const on = following(at);
      if (arms.get(deck.nodes![at.i])?.length !== 2 || !on && !deck.pts[at.i + step]) break;
      stations.push({ faces: on ? [at, on] : [at], s });
      if (on) at = on;
    }
    return { stations, length: s };
  };
  let synthetic = -1;
  for (const node of arms.keys()) synthetic = Math.min(synthetic, node - 1);
  for (const [node, group] of arms) {
    if (group.length < 3) continue;
    const stem = group.find(a => group.every(b => b === a || dot(a, b) < -0.8));
    if (!stem) {
      continue;
    }
    const start = (arm: Arm) => arm.deck.nodes!.indexOf(node);
    const nx = stem.z, nz = -stem.x;
    const exits = group.filter(arm => arm !== stem);
    // Even when a weld stops at another junction, all the ends must
    // share one cut. A gap between square ends exposes the side of any
    // other deck underneath, including its parapet.
    const oneCut = group.every(a => {
      const i = start(a);
      return !a.deck.pts[i - a.step] && (!a.deck.approach || a.deck.approach.flat[i] === 1);
    }) && exits.every(arm => fitsEnd(arm, node, nx, nz));
    if (oneCut) for (const arm of exits) arm.deck.frame![start(arm)] = [nx * arm.step, nz * arm.step];
    /** From a section laid along the shared cut a road returns to its own gradually. Turned within one
     * step its outer edge runs across the road, or folds back: a notch as deep as the step is short. */
    const unwind = (from: Face) => {
      const { stations, length } = onward(from, UNWIND * from.deck.half![from.i]);
      for (const { faces, s } of stations) face(faces, turned([nx, nz], facing(faces[0]), s / length));
      // Another fork or the end of the deck can cut the blend short.
      // Recheck only the sections we turned, with their final neighbours.
      const section = ({ deck, i }: Face) => ({ p: deck.pts[i], half: deck.half![i] });
      for (const { faces } of stations) {
        const [p, q] = [faces[0], faces[faces.length - 1]], before = { ...p, i: p.i - p.step }, after = { ...q, i: q.i + q.step };
        if (!after.deck.pts[after.i]) continue;
        face(faces, straightRoadFrame(section(before), section(p), section(after), facing(before), facing(p), facing(after), 'fork'));
      }
    };
    const weld = () => {
      if (exits.length > 2) return false;
      // Keep the mainline's stripe through a merge regardless of the order
      // and direction in which the map happened to encode the two arms.
      const [a, b] = exits.sort((l, r) => dot(stem, l) - dot(stem, r));
      if (a.deck === b.deck || dot(a, b) < 0.8) return false;
      const origin = stem.deck.pts[start(stem)];
      const along = (p: RoadPoint) => -(p[0] - origin[0]) * stem.x - (p[1] - origin[1]) * stem.z;
      const across = (p: RoadPoint) => (p[0] - origin[0]) * nx + (p[1] - origin[1]) * nz;
      const path = (arm: Arm) => {
        const result: Sample[] = [];
        for (let at: Face = { ...arm, i: start(arm) }; at.deck.pts[at.i];) {
          const { deck: d, i } = at, p = d.pts[i], u = along(p), id = d.nodes![i];
          // Never weld two separate storeys, an earlier fork, or a draped
          // touchdown to a deck. Their crossfalls must meet the terrain.
          if (!result.length && d.approach?.flat[i] === 0) break;
          if (result.length && (u <= along(result[result.length - 1].p) || u > 160 * scale || arms.get(id)?.length !== 2)) break;
          result.push({ p, h: d.h[i], half: d.half![i], bed: d.bed[i], id });
          // The last sample locates the split even if the road returns to
          // ground immediately after it. Never extend the weld beyond it.
          if (d.approach?.flat[i] === 0) break;
          const { deck, i: from, step } = following(at) ?? at;
          at = { deck, i: from + step, step };
        }
        return result;
      };
      const left = path(a), right = path(b);
      if (left.length < 2 || right.length < 2) return false;
      const at = (line: Sample[], u: number): Sample => {
        const i = line.findIndex(v => along(v.p) >= u - 1e-7);
        const q = line[i];
        if (!i || Math.abs(along(q.p) - u) < 1e-7) return q;
        const p = line[i - 1], t = (u - along(p.p)) / (along(q.p) - along(p.p));
        const mix = (x: number, y: number) => x + (y - x) * t;
        return {
          p: [mix(p.p[0], q.p[0]), mix(p.p[1], q.p[1])], h: mix(p.h, q.h),
          half: mix(p.half, q.half), bed: mix(p.bed, q.bed)
        };
      };
      const end = Math.min(along(left[left.length - 1].p), along(right[right.length - 1].p));
      const stations = [...left, ...right].map(v => along(v.p)).filter(u => u <= end).sort((x, y) => x - y);
      const samples: { a: Sample; b: Sample; seam: RoadPoint }[] = [];
      let last = -Infinity, overlap = 0, sign = 0, split = false;
      for (let u of stations) {
        if (u - last < 1e-6) continue;
        let p = at(left, u), q = at(right, u);
        const delta = across(q.p) - across(p.p);
        if (sign && delta * sign < 0) break;
        if (Math.abs(delta) > 1e-6) sign = Math.sign(delta);
        const gap = Math.abs(delta) - p.half - q.half;
        if (gap >= -1e-6) {
          u = last + (u - last) * overlap / (overlap + Math.max(0, gap));
          p = at(left, u); q = at(right, u);
          split = true;
        }
        if (Math.abs(p.h - q.h) > ONE_SURFACE) { split = false; break; }
        const offset = (across(p.p) + across(q.p) + (p.half - q.half) * sign) / 2;
        samples.push({ a: p, b: q, seam: [origin[0] - stem.x * u + nx * offset, origin[1] - stem.z * u + nz * offset] });
        if (split) break;
        last = u;
        overlap = -gap;
      }
      if (!split) return false;
      // Both arms have to keep moving mainly along the stem. If one
      // turns away before separation, a shared section projects its outer
      // corner back across the incoming lane. Let the ordinary junction
      // polygons meet on their own normals in that case.
      const turnsAway = (key: 'a' | 'b') => samples.some((sample, j) => {
        if (!j) return false;
        const p = samples[j-1][key].p, q = sample[key].p;
        return Math.abs(across(q)-across(p)) > along(q)-along(p);
      });
      if (turnsAway('a') || turnsAway('b')) return false;
      const pivot = start(stem);
      stem.deck.frame![pivot] = [-nx * stem.step, -nz * stem.step];
      if (stem.deck.approach) stem.deck.approach.flat[pivot] = 1;
      for (const arm of [a, b]) {
        let at: Place = { ...arm, i: start(arm) };
        for (const [j, pair] of samples.entries()) {
          const item = arm === a ? pair.a : pair.b, { deck, step } = at;
          if (j) {
            if (item.id == null) insertSection(deck, step > 0 ? at.i + 1 : at.i, item, synthetic--, [nx * step, nz * step]);
            if (item.id != null || step > 0) at = { ...at, i: at.i + step };
            const previous = samples[j - 1].seam;
            (deck.seams ??= new Map()).set(step > 0 ? at.i : at.i + 1, {
              side: (arm === a ? sign : -sign) * step, secondary: arm === b,
              a: step > 0 ? previous : pair.seam, b: step > 0 ? pair.seam : previous
            });
          }
          const on = following(at);
          for (const { deck: d, i, step: way, carriage } of on ? [at, on] : [at]) {
            d.frame![i] = [nx * way, nz * way];
            // Inside the weld the seam itself trims the inner shoulder. Keep
            // the outer parapet outside the running lane. Both ends retain
            // their original widths to meet the adjoining unwelded sections.
            if (j > 0 && j + 1 < samples.length) d.half![i] = Math.max(d.half![i], carriage);
            d.h[i] = Math.max(pair.a.h, pair.b.h);
            if (d.approach) d.approach.flat[i] = 1;
          }
          if (on) at = on;
        }
        const lastPair = samples[samples.length - 1], half = at.deck.half![at.i];
        // The cut can fall only centimetres from the next original station.
        // Fade the vertical correction along the departing road as well as
        // turning its section. A single raised tip makes a step in the lane.
        const lift = at.deck.h[at.i] - (arm === a ? lastPair.a.h : lastPair.b.h);
        const fade = onward(at, Math.max(2 * half, lift / 0.02 * scale));
        for (const { faces, s } of fade.stations) {
          const t = s / fade.length, weight = 1 - t * t * (3 - 2 * t);
          for (const { deck: { h, approach }, i } of faces) {
            h[i] += lift * weight;
            if (!approach) continue;
            approach.rise[i] += lift * weight;
            approach.flat[i] += (1 - approach.flat[i]) * weight;
          }
        }
        unwind(at);
      }
      return true;
    };
    if (!weld() && oneCut) for (const arm of exits) unwind({ ...arm, i: start(arm) });
  }
  fitEdges(arms, scale);
}
