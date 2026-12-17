// Which triangles of a car are its wheels. A wheel is marked by a ring (where its tyre is) and
// cut by a cylinder a little wider than that ring. Each wheel is found on its own: the two
// sides of a generated model never sit at quite the same place.

import { patch, type Topology } from './topology.ts';

/** A tyre: centre and radius in the car's side view, the plane of its outer face, its width inward. */
export type Ring = { x: number; y: number; r: number; face: number; width: number };
export type Cutter = Ring & {
  /** +1: the wheel is on the +z side of the car, its face looks along +z */
  side: 1 | -1;
  /** how far past the ring's radius the cut reaches, as a share of the radius */
  margin: number;
  /** how far inward from the face the cut reaches, as a share of the tyre's width */
  depth: number;
};

export const BODY = -1;
/** an island this much inside a cut goes to the wheel whole, its stubs and hub with it */
const WHOLE_ISLAND = 0.6;
/** a patch of a bigger surface that runs on past the cut's wall: kept only if this much of the wheel's largest patch */
const FUSED_PATCH = 0.23;
/** …or if it has tread this much of the way round: a tyre, grown into the body or into the next tyre */
const TREAD_ROUND = 0.75;

/**
 * The triangles one cutter takes. Whole islands that sit in the cut; of the surfaces that only
 * pass through it, the patches that end inside. A patch that runs on past the cut's wall is a
 * fender or a bumper dipping in — unless it has a tread all the way round, or the wheel has no
 * surface of its own: then it is a tyre grown into the body and the large patches are the wheel.
 */
export function cutOne(topology: Topology, cutter: Cutter, marks: Uint8Array) {
  const { triangles, corner, island, islands, islandArea, area, point, welded, fanStart, fan, centroid, normal } = topology;
  const radial = new Uint8Array(welded), inside = new Uint8Array(welded);
  const limit = (cutter.r * (1 + cutter.margin)) ** 2, deep = cutter.width * cutter.depth;
  for (let v = 0; v < welded; v++) {
    const dx = point[v * 3] - cutter.x, dy = point[v * 3 + 1] - cutter.y;
    if (dx * dx + dy * dy > limit) continue;
    radial[v] = 1;
    if ((cutter.face - point[v * 3 + 2]) * cutter.side <= deep) inside[v] = 1;
  }
  const candidate = new Uint8Array(triangles);
  const insideArea = new Float32Array(islands);
  for (let t = 0; t < triangles; t++) {
    if (inside[corner[t * 3]] && inside[corner[t * 3 + 1]] && inside[corner[t * 3 + 2]]) { candidate[t] = 1; insideArea[island[t]] += area[t]; }
  }
  // an island wholly within reach of the wheel in the side view, however deep it goes
  const near = new Uint8Array(islands);
  for (let i = 0; i < islands; i++) near[i] = insideArea[i] > 0 ? 1 : 0;
  const wide = (cutter.r * 1.3) ** 2;
  for (let t = 0; t < triangles; t++) {
    if (!near[island[t]]) continue;
    for (let k = 0; k < 3; k++) {
      const v = corner[t * 3 + k] * 3, dx = point[v] - cutter.x, dy = point[v + 1] - cutter.y;
      if (dx * dx + dy * dy > wide) { near[island[t]] = 0; break; }
    }
  }
  const whole = new Uint8Array(islands);
  for (let i = 0; i < islands; i++) if (near[i] && insideArea[i] >= islandArea[i] * WHOLE_ISLAND) whole[i] = 1;

  const taken: number[] = [];
  let own = 0;
  type Piece = { triangles: number[]; area: number; runsOn: boolean };
  const pieces: Piece[] = [];
  const seen = new Uint8Array(triangles);
  for (let t = 0; t < triangles; t++) {
    if (whole[island[t]]) { taken.push(t); own += area[t]; continue; }
    if (!candidate[t] || seen[t]) continue;
    const found = patch(topology, t, next => candidate[next] === 1, marks);
    let sum = 0, runsOn = false;
    for (const f of found) {
      seen[f] = 1;
      sum += area[f];
      // does the surface go on past the wall of the cut (not just deeper into the car)?
      for (let k = 0; k < 3 && !runsOn; k++) {
        const v = corner[f * 3 + k];
        for (let i = fanStart[v]; i < fanStart[v + 1]; i++) {
          const other = fan[i];
          if (candidate[other]) continue;
          if (!radial[corner[other * 3]] || !radial[corner[other * 3 + 1]] || !radial[corner[other * 3 + 2]]) { runsOn = true; break; }
        }
      }
    }
    if (!runsOn) own += sum;
    pieces.push({ triangles: found, area: sum, runsOn });
  }
  /** How much of the way round the axle a patch has tread: what is near the tyre's radius and faces away from the axle. */
  const treadRound = (piece: Piece) => {
    const sectors = new Uint8Array(24);
    let hit = 0;
    for (const t of piece.triangles) {
      const dx = centroid[t * 3] - cutter.x, dy = centroid[t * 3 + 1] - cutter.y, d = Math.hypot(dx, dy);
      if (d < cutter.r * 0.8) continue;
      if (normal[t * 3] * dx + normal[t * 3 + 1] * dy < d * 0.7) continue;
      const sector = Math.min(23, Math.floor((Math.atan2(dy, dx) / (2 * Math.PI) + 0.5) * 24));
      if (!sectors[sector]) { sectors[sector] = 1; hit++; }
    }
    return hit / 24;
  };
  // a wheel with a surface of its own: half of one face of the tyre at least
  const separate = own >= Math.PI * cutter.r * cutter.r * 0.5;
  const largest = pieces.reduce((most, piece) => Math.max(most, piece.area), 0);
  for (const piece of pieces) {
    if (piece.runsOn && (separate || piece.area < largest * FUSED_PATCH) && treadRound(piece) < TREAD_ROUND) continue;
    for (const t of piece.triangles) taken.push(t);
  }
  return { triangles: taken, separate };
}

/** Every triangle's wheel (the cutter's index) or BODY. Where two cuts overlap, the nearer wheel has it. */
export function cutAll(topology: Topology, cutters: readonly Cutter[]) {
  const assign = new Int8Array(topology.triangles).fill(BODY);
  const marks = new Uint8Array(topology.triangles);
  const { centroid } = topology;
  const distance = (t: number, cutter: Cutter) => Math.hypot(centroid[t * 3] - cutter.x, centroid[t * 3 + 1] - cutter.y, centroid[t * 3 + 2] - (cutter.face - cutter.side * cutter.width / 2));
  cutters.forEach((cutter, k) => {
    for (const t of cutOne(topology, cutter, marks).triangles) {
      if (assign[t] !== BODY && distance(t, cutters[assign[t]]) <= distance(t, cutter)) continue;
      assign[t] = k;
    }
  });
  return assign;
}

/** Least-squares circle through weighted points (Kåsa), then again without the points furthest off it. */
function circle(xs: number[], ys: number[], ws: number[]) {
  let keep = xs.map((_, i) => i);
  let best: { x: number; y: number; r: number } | null = null;
  for (let round = 0; round < 3 && keep.length >= 5; round++) {
    let mx = 0, my = 0, n = 0;
    for (const i of keep) { mx += xs[i] * ws[i]; my += ys[i] * ws[i]; n += ws[i]; }
    mx /= n; my /= n;
    let sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0, sxz = 0, syz = 0, sz = 0;
    for (const i of keep) {
      const x = xs[i] - mx, y = ys[i] - my, z = x * x + y * y, w = ws[i];
      sx += x * w; sy += y * w; sxx += x * x * w; syy += y * y * w; sxy += x * y * w; sxz += x * z * w; syz += y * z * w; sz += z * w;
    }
    // [sxx sxy sx; sxy syy sy; sx sy n] · [a b c] = [sxz syz sz]
    const det = sxx * (syy * n - sy * sy) - sxy * (sxy * n - sy * sx) + sx * (sxy * sy - syy * sx);
    if (Math.abs(det) < 1e-30) break;
    const a = (sxz * (syy * n - sy * sy) - sxy * (syz * n - sy * sz) + sx * (syz * sy - syy * sz)) / det;
    const b = (sxx * (syz * n - sy * sz) - sxz * (sxy * n - sy * sx) + sx * (sxy * sz - syz * sx)) / det;
    const c = (sxx * (syy * sz - sy * syz) - sxy * (sxy * sz - syz * sx) + sxz * (sxy * sy - syy * sx)) / det;
    const cx = a / 2, cy = b / 2, r = Math.sqrt(Math.max(0, c + cx * cx + cy * cy));
    const found = best = { x: cx + mx, y: cy + my, r };
    const off = keep.map(i => ({ i, d: Math.abs(Math.hypot(xs[i] - found.x, ys[i] - found.y) - found.r) })).sort((p, q) => p.d - q.d);
    keep = off.slice(0, Math.max(5, Math.ceil(off.length * 0.85))).map(p => p.i);
  }
  return best;
}

/**
 * The tyre nearest a guess. Everything round a wheel that faces away from its axle — tread,
 * shoulders, rim lip, hub — points back at one place, so each such triangle votes for the
 * places an axle could be behind it (a Hough transform over the side view). Arches face the
 * axle and vote elsewhere; flat panels face the side and do not vote. The radius is then how
 * far the tyre reaches below the axle, where nothing but tyre is. `wander`: how far from the
 * guess the axle may be, in guess radii.
 */
export function detectRing(topology: Topology, guess: Ring, side: 1 | -1, wander = 0.9): Ring {
  return detect(topology, guess, side, wander).ring;
}

/** A piece of tread across the car, outward positive, and its area. */
type Span = { low: number; high: number; w: number };

/** Where a tread lies across the car, without the stray 3% at either edge; null if there is too little of it. */
function extent(spans: readonly Span[]) {
  if (spans.length < 6) return null;
  const total = spans.reduce((sum, span) => sum + span.w, 0);
  const at = (edge: 'low' | 'high', share: number) => {
    const sorted = [...spans].sort((a, b) => a[edge] - b[edge]);
    let sum = 0;
    for (const span of sorted) { sum += span.w; if (sum >= total * share) return span[edge]; }
    return sorted[sorted.length - 1][edge];
  };
  const inner = at('low', 0.03), far = at('high', 0.97), width = (far - inner) * 1.04;
  return { width, face: far + (width - (far - inner)) / 2 };
}

/** The spans from the outermost one inward, up to the first gap wider than `gap`. */
function outerRun(spans: readonly Span[], gap: number) {
  const sorted = [...spans].sort((a, b) => b.high - a.high);
  let inner = Infinity;
  const end = sorted.findIndex(({ low, high }) => {
    if (inner !== Infinity && high < inner - gap) return true;
    inner = Math.min(inner, low);
    return false;
  });
  return end < 0 ? sorted : sorted.slice(0, end);
}

/** `sure`: how much of the way round the tyre a tread was found, 0 to 1. */
function detect(topology: Topology, guess: Ring, side: 1 | -1, wander: number): { ring: Ring; sure: number } {
  const { triangles, centroid, normal, area, min, max, corner, point } = topology;
  const mid = (min[2] + max[2]) / 2, across = max[2] - min[2], ground = min[1];
  const least = guess.r * 0.6, most = guess.r * 1.5, roam = guess.r * wander;
  const cell = guess.r / 28;
  const span = Math.ceil(2 * roam / cell) + 1, steps = Math.ceil((most - least) / cell) + 1;
  // votes by the way the voter faces, in twelfths of a turn: a tyre is seen from every side,
  // a floor or the top of a wing from one
  const WAYS = 12;
  const votes = new Float32Array(span * span * WAYS);
  const facing: number[] = [];
  const x0 = guess.x - roam, y0 = guess.y - roam;
  for (let t = 0; t < triangles; t++) {
    // this side of the car only: the other side's wheel is on the same axle
    if ((centroid[t * 3 + 2] - mid) * side < across * 0.04) continue;
    const nx = normal[t * 3], ny = normal[t * 3 + 1], flat = Math.hypot(nx, ny);
    if (flat < 0.45) continue;
    const px = centroid[t * 3], py = centroid[t * 3 + 1];
    if (Math.abs(px - guess.x) > most + roam || Math.abs(py - guess.y) > most + roam) continue;
    facing.push(t);
    const weight = area[t] * flat;
    const way = Math.min(WAYS - 1, Math.floor((Math.atan2(ny, nx) / (2 * Math.PI) + 0.5) * WAYS));
    for (let s = 0; s < steps; s++) {
      const rho = least + s * cell;
      const cy = py - ny / flat * rho, height = cy - ground;
      // a tyre stands on the ground the car stands on: only a surface as far from the axle
      // as the axle is from the ground can be its tread
      if (rho < height * 0.8 || rho > height * 1.12) continue;
      const ix = Math.round((px - nx / flat * rho - x0) / cell), iy = Math.round((cy - y0) / cell);
      if (ix < 0 || iy < 0 || ix >= span || iy >= span) continue;
      votes[(iy * span + ix) * WAYS + way] += weight;
    }
  }
  // what faces down is under an axle, where there is nothing but tyre; what faces up may as
  // well be the top of a wing that follows the wheel round
  const worth = new Float32Array(WAYS);
  for (let way = 0; way < WAYS; way++) {
    const down = -Math.sin(((way + 0.5) / WAYS - 0.5) * 2 * Math.PI);
    worth[way] = down > 0 ? 1 : down > -0.5 ? 0.55 : 0.2;
  }
  // the best cell with its neighbours: the most surface, from the most sides
  let best = -1, bestScore = 0;
  for (let iy = 2; iy < span - 2; iy++) {
    for (let ix = 2; ix < span - 2; ix++) {
      let score = 0;
      for (let way = 0; way < WAYS; way++) {
        let sum = 0;
        for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) sum += votes[((iy + dy) * span + ix + dx) * WAYS + way] * (3 - Math.max(Math.abs(dx), Math.abs(dy)));
        score += Math.sqrt(sum) * worth[way];
      }
      if (score > bestScore) { bestScore = score; best = iy * span + ix; }
    }
  }
  if (best < 0) return { ring: guess, sure: 0 };
  let ring: Ring = { ...guess, x: x0 + (best % span) * cell, y: y0 + Math.floor(best / span) * cell };

  // what of it faces away from that axle, and how far out
  const reach = (t: number, from: Ring) => {
    const dx = centroid[t * 3] - from.x, dy = centroid[t * 3 + 1] - from.y, d = Math.hypot(dx, dy);
    const flat = Math.hypot(normal[t * 3], normal[t * 3 + 1]);
    return { d, dy, away: d > 0 ? (normal[t * 3] * dx + normal[t * 3 + 1] * dy) / (d * flat) : 0 };
  };
  const under = (from: Ring, limit: number) => {
    const found: { d: number; w: number }[] = [];
    let total = 0;
    for (const t of facing) {
      const { d, dy, away } = reach(t, from);
      // below the axle, within 60° of straight down
      if (away < 0.8 || d > limit || dy > -d * 0.5) continue;
      found.push({ d, w: area[t] });
      total += area[t];
    }
    found.sort((a, b) => a.d - b.d);
    let sum = 0;
    for (const entry of found) { sum += entry.w; if (sum >= total * 0.9) return entry.d; }
    return 0;
  };
  // a tyre cannot reach below the ground
  const outer = under(ring, (ring.y - ground) * 1.12);
  ring.r = outer > least * 0.9 ? outer : Math.min(most, Math.max(least, ring.y - ground));

  // settle on the tread itself
  let tread: number[] = [];
  for (let round = 0; round < 3; round++) {
    const xs: number[] = [], ys: number[] = [], ws: number[] = [];
    tread = [];
    for (const t of facing) {
      const { d, dy, away } = reach(t, ring);
      // not the third of the way round that is over the wheel: a wing's
      if (away < 0.8 || dy > d * 0.5 || Math.abs(d - ring.r) > ring.r * (round === 0 ? 0.09 : 0.06)) continue;
      tread.push(t);
      xs.push(centroid[t * 3]); ys.push(centroid[t * 3 + 1]); ws.push(area[t]);
    }
    if (tread.length < 12) break;
    const found = circle(xs, ys, ws);
    if (!found || found.r < least * 0.9 || found.r > most * 1.1 || Math.hypot(found.x - ring.x, found.y - ring.y) > ring.r * 0.2) break;
    ring = { ...ring, ...found };
  }

  const sectors = new Uint8Array(36);
  for (const t of tread) sectors[Math.min(35, Math.floor((Math.atan2(centroid[t * 3 + 1] - ring.y, centroid[t * 3] - ring.x) / (2 * Math.PI) + 0.5) * 36))] = 1;
  const sure = sectors.reduce((sum, hit) => sum + hit, 0) / 36;

  // across the car: where the tread lies under the axle — from edge to edge of its triangles,
  // a coarse tyre has a tread two triangles wide
  const spans: Span[] = [];
  for (const t of tread) {
    if (centroid[t * 3 + 1] - ring.y > -ring.r * 0.5) continue;
    let low = Infinity, high = -Infinity;
    for (let k = 0; k < 3; k++) {
      const z = point[corner[t * 3 + k] * 3 + 2] * side;
      if (z < low) low = z;
      if (z > high) high = z;
    }
    spans.push({ low, high, w: area[t] });
  }
  let tyre = extent(spans);
  // an open wheel: the axle and the floor between the wheels hang as low as the tread and read
  // as more of it. The tyre is then the outermost run of it, up to the first gap.
  if (tyre && tyre.width >= ring.r * 1.7) tyre = extent(outerRun(spans, ring.r * 0.1));
  if (tyre && tyre.width > ring.r * 0.25 && tyre.width < ring.r * 1.7) {
    ring.width = tyre.width;
    ring.face = tyre.face * side;
  }
  return { ring, sure };
}

/**
 * Cutters set on the tyres nearest the guesses; the guesses come in pairs, the two wheels of
 * an axle. Each wheel is found on its own, but the two of an axle are near enough alike that
 * one found somewhere else is a mistake: it is looked for again close to where its better
 * found twin is.
 */
export function fitCutters(topology: Topology, guesses: readonly Cutter[]) {
  const found = guesses.map(guess => detect(topology, guess, guess.side, 0.9));
  for (let i = 0; i + 1 < found.length; i += 2) {
    const a = found[i].ring, b = found[i + 1].ring;
    if (Math.abs(a.x - b.x) < a.r * 0.12 && Math.abs(a.y - b.y) < a.r * 0.12 && Math.abs(a.r - b.r) < a.r * 0.1) continue;
    const good = found[i].sure >= found[i + 1].sure ? i : i + 1, poor = good === i ? i + 1 : i;
    const twin: Ring = { ...guesses[poor], x: found[good].ring.x, y: found[good].ring.y, r: found[good].ring.r };
    found[poor] = detect(topology, twin, guesses[poor].side, 0.2);
  }
  return guesses.map((guess, i): Cutter => ({ ...guess, ...found[i].ring }));
}
