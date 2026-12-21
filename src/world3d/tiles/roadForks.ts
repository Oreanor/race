import { DRAPED_TOLERANCE, folded, ONE_SURFACE, ROAD_GRADE, straightRoadFrame, type PlannedRoad, type RoadDeck, type RoadPoint, type RoadWay } from './roadNetwork.ts';
import { pavementHeight, roadPavement, setCrossfalls } from './roadSurface.ts';

type Arm = { deck: RoadDeck; step: number; x: number; z: number; carriage: number; ramp: boolean };
type Sample = { p: RoadPoint; h: number; half: number; bed: number; s: number; id?: number };

function dot(a: Arm, b: Arm) { return a.x * b.x + a.z * b.z; }

/** Test the cut in the direction in which we leave the node.
 * Reversed map features must reverse both transverse vectors. */
function fitsEnd(arm: Arm, node: number, x: number, z: number) {
  const { deck: d, step } = arm;
  const i = step === 1 ? d.nodes!.indexOf(node) : d.nodes!.lastIndexOf(node), j = i + step;
  if (!d.frame?.[j]) return false;
  const [u, v] = d.frame[j];
  return !folded(
    { p: d.pts[i], half: d.half![i] }, { p: d.pts[j], half: d.half![j] },
    [x, z], [u * step, v * step]);
}

/** All station arrays and the outgoing seam indices move together. */
function insertSection(d: RoadDeck, i: number, item: Sample, node: number, frame: RoadPoint) {
  const ramp = d.approach;
  d.pts.splice(i, 0, item.p);
  d.s.splice(i, 0, item.s);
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

/** At a T on a bank, a side street's flat end can sit several centimetres
 * above the sloping through lane. Continue the longitudinal grade across
 * the whole overlap before the side street takes up its own slope. */
function joinLanding(node: number, group: Arm[]) {
  const branch = group.find(a => group.every(b => b === a || b.deck !== a.deck));
  if (!branch?.deck.approach) return;
  const [a, b] = group.filter(v => v !== branch);
  if (a.deck !== b.deck || !a.deck.approach || dot(a, b) > -0.95) return;
  const d = a.deck, j = d.nodes!.indexOf(node), k = branch.deck.nodes!.indexOf(node);
  if (j < 1 || j + 1 >= d.pts.length || k < 0 || !d.approach!.flat[j]) return;
  const sin = Math.abs(a.x * branch.z - a.z * branch.x);
  if (sin < 0.6) return;
  const p = d.pts[j - 1], q = d.pts[j + 1], x = q[0] - p[0], z = q[1] - p[1];
  const gradient = (d.h[j + 1] - d.h[j - 1]) / (x * x + z * z);
  const radius = (d.half![j] + branch.deck.half![k]) / sin;
  const joint = { origin: d.pts[j], h: d.h[j], dx: x * gradient, dz: z * gradient, radius };
  for (const deck of [d, branch.deck]) (deck.junctions ??= []).push(joint);
}

type Shoulder = { offset: number; limit: number; sum: number; weight: number };
type Contact = { gap: number; terms: [Shoulder, number][]; slack?: number };

/** Relax both sides simultaneously, so a change of way order cannot give
 * the last road precedence. Each side gives up half the excess over the
 * allowed gap. A bounded number of passes also handles pinned contacts. */
function balanceShoulders(contacts: Contact[]) {
  for (let pass = 0; pass < 24; pass++) {
    const changed: Shoulder[] = [];
    for (const { gap, terms, slack = DRAPED_TOLERANCE / 2 } of contacts) {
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

/** Sharing the height of a graph node does not join the shoulders. On
 * diverging grades, an edge can still end in mid-air over the other lane.
 * Fit the crossfalls at those contacts, keeping the plan and all welds fixed. */
function fitForkEdges(arms: Map<number, Arm[]>, scale: number) {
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

  for (const [node, group] of arms) {
    if (group.length < 3) continue;
    const start = contacts.length;
    let maxGap = 0;
    // At a shallow ramp the two roads can still share a shoulder well
    // beyond the junction. End that extension at the next junction or weld.
    const branches = group.map(arm => {
      const { deck: d, step } = arm;
      const pivot = d.nodes!.indexOf(node), pieces: number[] = [];
      const radius = 4 * d.half![pivot];
      const exit = group.some(b => b !== arm && (arm.ramp || b.ramp) && dot(arm, b) > 0.8);
      for (let i = pivot; d.pts[i + step]; i += step) {
        const run = Math.abs(d.s[i] - d.s[pivot]);
        if (run >= radius && (!exit || run >= 2 * radius || arms.get(d.nodes![i])?.length !== 2)) break;
        const k = step > 0 ? i + 1 : i;
        // A weld already at the fork defines the joint. On the way
        // out, keep the first welded strip as a fixed height reference
        // for an overlapping branch. Its own shoulders stay pinned.
        if (d.seams?.has(k)) {
          if (pieces.length) pieces.push(k);
          break;
        }
        pieces.push(k);
      }
      return { d, pieces, sample: (k: number, u: number, w: number) => add(d, k, u, -w) };
    });
    for (const { d, pieces } of branches) for (const i of pieces) {
      const strips = roadPavement(d, 0)[i];
      for (const side of [0, 1]) {
        const edge = (side ? strips[strips.length - 1] : strips[0]).corners;
        const p = edge[side ? 3 : 0], q = edge[side ? 2 : 1];
        for (const t of [0, 0.5, 1]) {
          const x = p[0] + (q[0] - p[0]) * t, z = p[1] + (q[1] - p[1]) * t;
          const h = (p[2] + p[3]) * (1 - t) + (q[2] + q[3]) * t;
          for (const b of branches) if (b.d !== d) for (const j of b.pieces) {
            const y = pavementHeight(b.d, 0, j, x, z, true, b.sample);
            if (y == null) continue;
            const gap = h - y;
            if (Math.abs(gap) <= 2 * ONE_SURFACE) {
              add(d, i - 1, side, 1 - t);
              add(d, i, side, t);
              contacts.push({ gap, terms });
              maxGap = Math.max(maxGap, Math.abs(gap));
            }
            terms = [];
          }
        }
      }
    }
    // Close junctions can share a section. A joint already within tolerance
    // needs no correction, but must resist being pulled apart by its neighbour.
    if (maxGap <= DRAPED_TOLERANCE) {
      for (let i = start; i < contacts.length; i++) contacts[i].slack = DRAPED_TOLERANCE;
    }
  }

  // Bound the *change* of crossfall along the road. Closely spaced
  // stations can tilt together without creating a kink between them.
  for (const [d, rows] of sections) {
    for (const [i, sides] of rows) for (const j of [i - 1, i + 1]) {
      if (!d.pts[j] || (j < i && rows.has(j))) continue;
      const slack = ROAD_GRADE * Math.abs(d.s[j] - d.s[i]) / scale;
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
  let synthetic = -1;
  for (const node of arms.keys()) synthetic = Math.min(synthetic, node - 1);
  for (const [node, group] of arms) {
    if (group.length < 3) continue;
    const stem = group.find(a => group.every(b => b === a || dot(a, b) < -0.8));
    if (!stem) {
      if (group.length === 3) joinLanding(node, group);
      continue;
    }
    const start = (arm: Arm) => arm.deck.nodes!.indexOf(node);
    const nx = stem.z, nz = -stem.x;
    const exits = group.filter(arm => arm !== stem);
    // Even when a weld stops at another junction, all the ends must
    // share one cut. A gap between square ends exposes the side of any
    // other deck underneath, including its parapet.
    if (group.every(a => {
      const i = start(a);
      return !a.deck.pts[i - a.step] && (!a.deck.approach || a.deck.approach.flat[i] === 1);
    })) {
      if (exits.every(arm => fitsEnd(arm, node, nx, nz))) {
        for (const arm of exits) arm.deck.frame![start(arm)] = [nx * arm.step, nz * arm.step];
      }
    }
    if (exits.length > 2) continue;
    // Keep the mainline's stripe through a merge regardless of the order
    // and direction in which the map happened to encode the two arms.
    const [a, b] = exits.sort((l, r) => dot(stem, l) - dot(stem, r));
    if (a.deck === b.deck || dot(a, b) < 0.8) continue;
    const origin = stem.deck.pts[start(stem)];
    const along = (p: RoadPoint) => -(p[0] - origin[0]) * stem.x - (p[1] - origin[1]) * stem.z;
    const across = (p: RoadPoint) => (p[0] - origin[0]) * nx + (p[1] - origin[1]) * nz;
    const path = (arm: Arm) => {
      const d = arm.deck, result: Sample[] = [];
      for (let i = start(arm); d.pts[i]; i += arm.step) {
        const p = d.pts[i], u = along(p), id = d.nodes![i];
        // Never weld two separate storeys, an earlier fork, or a draped
        // touchdown to a deck. Their crossfalls must meet the terrain.
        if (!result.length && d.approach?.flat[i] === 0) break;
        if (result.length && (u <= along(result[result.length - 1].p) || u > 160 * scale || arms.get(id)?.length !== 2)) break;
        result.push({ p, h: d.h[i], half: d.half![i], bed: d.bed[i], s: d.s[i], id });
        // The last sample locates the split even if the road returns to
        // ground immediately after it. Never extend the weld beyond it.
        if (d.approach?.flat[i] === 0) break;
      }
      return result;
    };
    const left = path(a), right = path(b);
    if (left.length < 2 || right.length < 2) continue;
    const at = (line: Sample[], u: number): Sample => {
      const i = line.findIndex(v => along(v.p) >= u - 1e-7);
      const q = line[i];
      if (!i || Math.abs(along(q.p) - u) < 1e-7) return q;
      const p = line[i - 1], t = (u - along(p.p)) / (along(q.p) - along(p.p));
      const mix = (x: number, y: number) => x + (y - x) * t;
      return {
        p: [mix(p.p[0], q.p[0]), mix(p.p[1], q.p[1])], h: mix(p.h, q.h),
        half: mix(p.half, q.half), bed: mix(p.bed, q.bed), s: mix(p.s, q.s)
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
    if (!split) continue;
    // Both arms have to keep moving mainly along the stem. If one
    // turns away before separation, a shared section projects its outer
    // corner back across the incoming lane. Let the ordinary junction
    // polygons meet on their own normals in that case.
    const turnsAway = (key: 'a' | 'b') => samples.some((sample, j) => {
      if (!j) return false;
      const p = samples[j-1][key].p, q = sample[key].p;
      return Math.abs(across(q)-across(p)) > along(q)-along(p);
    });
    if (turnsAway('a') || turnsAway('b')) continue;
    const pivot = start(stem);
    stem.deck.frame![pivot] = [-nx * stem.step, -nz * stem.step];
    if (stem.deck.approach) stem.deck.approach.flat[pivot] = 1;
    for (const arm of [a, b]) {
      const d = arm.deck, step = arm.step, seams = d.seams ??= new Map();
      let i = start(arm);
      for (let j = 0; j < samples.length; j++, i += step) {
        const pair = samples[j], item = arm === a ? pair.a : pair.b;
        const frame: RoadPoint = [nx * step, nz * step];
        if (item.id == null) {
          if (step < 0) i++;
          insertSection(d, i, item, synthetic--, frame);
        } else d.frame![i] = frame;
        // Inside the weld the seam itself trims the inner shoulder. Keep
        // the outer parapet outside the running lane. Both ends retain
        // their original widths to meet the adjoining unwelded sections.
        if (j > 0 && j + 1 < samples.length) d.half![i] = Math.max(d.half![i], arm.carriage);
        d.h[i] = Math.max(pair.a.h, pair.b.h);
        if (d.approach) d.approach.flat[i] = 1;
        if (!j) continue;
        const previous = samples[j - 1].seam;
        seams.set(step > 0 ? i : i + 1, {
          side: (arm === a ? sign : -sign) * step, secondary: arm === b,
          a: step > 0 ? previous : pair.seam, b: step > 0 ? pair.seam : previous
        });
      }
      const splitIndex = i - step;
      const lastPair = samples[samples.length - 1];
      const lift = d.h[splitIndex] - (arm === a ? lastPair.a.h : lastPair.b.h);
      // The cut can fall only centimetres from the next original station.
      // Fade the vertical correction along the departing road as well as
      // turning its section. A single raised tip makes a step in the lane.
      if (lift > 0 || d.approach) {
        const distance = (j: number) => Math.abs(d.s[j] - d.s[splitIndex]);
        let end = splitIndex;
        const run = Math.max(2 * d.half![splitIndex], lift / 0.02 * scale);
        while (d.pts[end + step] && distance(end) < run) {
          end += step;
          if (arms.get(d.nodes![end])?.length !== 2) break;
        }
        for (let j = splitIndex + step; j !== end && end !== splitIndex; j += step) {
          const t = distance(j) / distance(end);
          const weight = 1 - t * t * (3 - 2 * t);
          d.h[j] += lift * weight;
          if (d.approach) {
            d.approach.rise[j] += lift * weight;
            d.approach.flat[j] += (1 - d.approach.flat[j]) * weight;
          }
        }
      }
      // Return to the branch normal gradually or its outer edge folds back.
      const frames = d.frame!;
      while (frames[i] && arms.get(d.nodes![i])?.length === 2) {
        const t = Math.abs(d.s[i] - d.s[splitIndex]) / (2 * d.half![splitIndex]);
        if (t >= 1) break;
        const [fx, fz] = frames[i];
        const blend: RoadPoint = [nx * step * (1 - t) + fx * t, nz * step * (1 - t) + fz * t];
        frames[i] = blend;
        // Blending a bend's mitre with the stem shortens the section and
        // pulls the parapet into the lane. Preserve the mitre's length if
        // both adjacent strips still fit. A cut at a feature end is shared.
        if (d.runningHalf && frames[i - 1] && frames[i + 1]) {
          const ratio = Math.hypot(fx, fz) / Math.hypot(...blend);
          if (ratio > 1 && ratio < 1.5) {
            const full: RoadPoint = [blend[0] * ratio, blend[1] * ratio];
            const section = (j: number) => ({ p: d.pts[j], half: d.half![j] });
            if (!folded(section(i - 1), section(i), frames[i - 1], full)
              && !folded(section(i), section(i + 1), full, frames[i + 1])) frames[i] = full;
          }
        }
        // A feature boundary is still a single cross section. Rotate
        // the matching end with it, even for a reversed continuation.
        if (!frames[i + step]) {
          const node = d.nodes![i];
          for (const other of arms.get(node)!) if (other.deck !== d) {
            const j = other.step === 1 ? 0 : other.deck.pts.length - 1;
            const [x, z] = frames[i], [u, v] = other.deck.frame![j];
            // Two arms at a tunnel mouth can face the same way.
            const sign = x * u + z * v < 0 ? -1 : 1;
            if (fitsEnd(other, node, x * sign * other.step, z * sign * other.step)) {
              other.deck.frame![j] = [x * sign, z * sign];
            }
          }
        }
        i += step;
      }
      // Another fork or the end of the deck can cut the blend short.
      // Recheck only the sections we rotated, with their final neighbours.
      const section = (j: number) => ({ p: d.pts[j], half: d.half![j] });
      for (let j = splitIndex + step; j !== i; j += step) {
        if (!frames[j - 1] || !frames[j + 1]) continue;
        frames[j] = straightRoadFrame(section(j - 1), section(j), section(j + 1), frames[j - 1], frames[j], frames[j + 1], 'fork');
      }
    }
  }
  fitForkEdges(arms, scale);
}
