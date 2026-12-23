// A car's body as arrays that can be edited, in thousandths of its length: x from the nose back,
// y up from the lowest point of the body, z to its left from the middle.
import earcut from 'earcut';
import { MeshoptSimplifier } from 'meshoptimizer';
import * as THREE from 'three';
import { buildBody } from '../../src/app/wheels/core/body.ts';
import { readAccessor, writeGlb } from '../glb.mjs';
import { pushAccessor } from './bake.mjs';

await MeshoptSimplifier.ready;
MeshoptSimplifier.useExperimentalFeatures = true;

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
/** twice the area of a flat triangle, positive when it turns left */
const turn = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);

/** the convex outline of flat points, turning left */
function hull(points) {
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (list) => {
    const line = [];
    for (const p of list) {
      while (line.length > 1 && turn(line.at(-2), line.at(-1), p) <= 1e-9) line.pop();
      line.push(p);
    }
    return line.slice(0, -1);
  };
  return [...half(sorted), ...half(sorted.reverse())];
}

/** A convex piece cut in two by the line `side` is zero on: its left and right parts. */
function split(piece, side) {
  const s = piece.map(side).map(v => Math.abs(v) < 0.02 ? 0 : v);
  if (s.every(v => v >= 0)) return [piece, []];
  if (s.every(v => v <= 0)) return [[], piece];
  const left = [], right = [];
  piece.forEach((w, i) => {
    const j = (i + 1) % piece.length;
    if (s[i] >= 0) left.push(w);
    if (s[i] <= 0) right.push(w);
    if (s[i] * s[j] < 0) {
      const k = s[i] / (s[i] - s[j]), cut = w.map((value, c) => value + k * (piece[j][c] - value));
      left.push(cut);
      right.push(cut);
    }
  });
  return [left, right];
}

/** the most triangles a part on its own has: bigger pieces are the body */
const PART = 2500;

// Side platform, machinery, open cockpit, time machine fittings, and
// ladders centred on the axles instead of the bounding box, respectively.
// The last four come from scans (scripts/scan-cars.mjs): one mirror, wipers, a pipe, the driver's roof bubble.
export const ASYMMETRIC = new Set(['double-decker', 'howler', 'ford-31', 'vaz2108', 'fire-truck-no5',
  'gaz-24-militia', 'gt40', 'lada-niva', 'supra-82']);

export class Body {
  constructor(glb) {
    this.glb = glb;
    this.node = glb.json.nodes.find(node => node.mesh === 0);
    this.primitive = glb.json.meshes[0].primitives[0];
    const { POSITION, NORMAL, TEXCOORD_0 } = this.primitive.attributes;
    const raw = readAccessor(glb, POSITION);
    this.low = [0, 1, 2].map(k => raw.reduce((best, v, i) => i % 3 === k && v < best ? v : best, Infinity));
    this.high = [0, 1, 2].map(k => raw.reduce((best, v, i) => i % 3 === k && v > best ? v : best, -Infinity));
    this.size = this.high[0] - this.low[0];
    this.middle = (this.low[2] + this.high[2]) / 2;
    this.position = Array.from(raw, (v, i) => 1000 * (v - (i % 3 === 2 ? this.middle : this.low[i % 3])) / this.size);
    this.normal = NORMAL == null ? new Array(raw.length).fill(0) : Array.from(readAccessor(glb, NORMAL));
    this.uv = TEXCOORD_0 == null ? null : Array.from(readAccessor(glb, TEXCOORD_0));
    this.index = Array.from(readAccessor(glb, this.primitive.indices));
    /** corners of the bars and buttons put in: never simplified */
    this.fixed = new Set();
  }

  at(i) { return this.position.slice(3 * i, 3 * i + 3); }

  /**
   * Closes the small holes the scan left in its skin below the windows: a border of a big piece that
   * goes round no further than `most` and holds no more than `room`, wholly under `below`, gets a lid
   * across it. Windows, arches, scoops and the open underside are far bigger and stay open. A hole round
   * an axle in a wheel well's inner wall, left where the drum went, closes up to the drum's size. `dry`: only
   * says what it would close.
   */
  closeHoles(most = 320, room = 900, below = 0.55 * (this.high[1] - this.low[1]), dry = false) {
    const wheels = this.wheels(), ids = new Map(), place = [];
    for (let i = 0; i < this.position.length / 3; i++) {
      const key = this.at(i).map(v => v.toFixed(2)).join();
      if (!ids.has(key)) ids.set(key, i);
      place.push(ids.get(key));
    }
    const big = new Set();
    for (const piece of this.pieces()) if (piece.triangles.size >= 1000) for (const t of piece.triangles) big.add(t);
    const { index } = this, uses = new Map(), key = (a, b) => a < b ? a * 1e7 + b : b * 1e7 + a;
    for (let t = 0; t < index.length; t += 3) for (let k = 0; k < 3; k++) {
      const a = place[index[t + k]], b = place[index[t + (k + 1) % 3]];
      if (a !== b) uses.set(key(a, b), (uses.get(key(a, b)) ?? 0) + 1);
    }
    // the border's edges by where they start (a corner two holes touch at starts two)
    const next = new Map();
    for (let t = 0; t < index.length; t += 3) if (big.has(t / 3)) for (let k = 0; k < 3; k++) {
      const a = place[index[t + k]], b = place[index[t + (k + 1) % 3]];
      if (a !== b && uses.get(key(a, b)) === 1) { if (!next.has(a)) next.set(a, []); next.get(a).push(b); }
    }
    // walked edge by edge, each once: a border pinched at a corner comes out as the two simple holes it is
    // (one such left the Mustang's front well open where the axle went through)
    const used = new Set(), closed = [];
    const take = a => { const out = (next.get(a) ?? []).find(b => !used.has(a * 1e7 + b)); if (out !== undefined) used.add(a * 1e7 + out); return out; };
    const holeOf = (loop) => {
      const points = loop.map(v => this.at(v));
      let length = 0;
      points.forEach((p, k) => { length += Math.hypot(...sub(points[(k + 1) % points.length], p)); });
      const middle = [0, 1, 2].map(k => points.reduce((sum, p) => sum + p[k], 0) / points.length);
      // (where the axle went through a wheel well's inner wall the hole is as big as the drum was; where
      // the scan's own tyre grew out of the wall, as big as the tyre: both are the wall's, closed)
      const hub = wheels.find(({ x, y, r, face }) => Math.hypot(middle[0] - x, middle[1] - y) < 0.6 * r && (face - middle[2]) * Math.sign(face) > 0);
      if (length > (hub ? 7 * hub.r : most) || points.some(p => p[1] - this.low[1] > below)) return;
      let normal = [0, 0, 0];
      points.forEach((p, k) => { normal = normal.map((v, i) => v + cross(sub(p, points[(k + 1) % points.length]), sub(middle, points[(k + 1) % points.length]))[i]); });
      const area = Math.hypot(...normal) / 2;
      if (area > (hub ? 3.4 * hub.r * hub.r : room)) return;
      closed.push({ points, length, area, middle, normal });
    };
    for (const start of [...next.keys()]) {
      let first;
      while ((first = take(start)) !== undefined) {
        const loop = [start], at = new Map([[start, 0]]);
        let v = first;
        while (v !== undefined) {
          if (at.has(v)) {
            // back at a corner this walk passed: what lies since is a hole of its own
            const part = loop.splice(at.get(v));
            for (const u of part) at.delete(u);
            if (part.length >= 3) holeOf(part);
            if (!loop.length) break;
          }
          at.set(v, loop.length);
          loop.push(v);
          v = take(v);
        }
      }
    }
    if (dry) return closed.map(({ length, area, middle }) => [Math.round(length), Math.round(area), ...middle.map(Math.round)]);
    for (const { points, middle, normal } of closed) {
      const n = points.length;
      // the lid winds against the border it closes, so it faces the way the skin round it does
      const triangles = [];
      for (let k = 0; k < n; k++) triangles.push((k + 1) % n, k, n);
      this.add([...points, middle], Array(n + 1).fill(normal), triangles);
    }
    return closed.length;
  }

  /** Keeps the triangles `keep` says yes to, given their three corners. */
  filter(keep) {
    const kept = [], { index } = this;
    for (let t = 0; t < index.length; t += 3) {
      if (keep(this.at(index[t]), this.at(index[t + 1]), this.at(index[t + 2]), t / 3)) kept.push(index[t], index[t + 1], index[t + 2]);
    }
    const gone = (index.length - kept.length) / 3;
    this.index = kept;
    return gone;
  }

  /** Insert a fold across existing triangles. Both banks share the same
   * edge positions and retain separate normals at the crease. */
  fold(across, distance, surface, { outsideOnly = false } = {}) {
    const { index, normal, uv } = this, ids = new Map();
    this.index = [];
    for (let t = 0; t < index.length; t += 3) {
      const corners = index.slice(t, t + 3);
      const polygon = corners.map(i => [...this.at(i), ...normal.slice(i * 3, i * 3 + 3),
        ...(uv ? uv.slice(i * 2, i * 2 + 2) : [])]);
      if (!polygon.some(across)) {
        this.index.push(...corners);
        continue;
      }
      split(polygon, distance).forEach((bank, k) => {
        if (bank.length < 3 || (outsideOnly && k === 1)) return;
        const row = bank.map(p => {
          const [q,n] = surface(p, k === 0, !polygon.includes(p));
          const key = [...q,...n,...p.slice(6)].map(v => v.toFixed(5)).join();
          if (!ids.has(key)) {
            ids.set(key, this.position.length / 3);
            this.position.push(...q);
            normal.push(...unit(n));
            if (uv) uv.push(...p.slice(6));
          }
          return ids.get(key);
        });
        for (let i = 2; i < row.length; i++) this.index.push(row[0], row[i-1], row[i]);
      });
    }
  }

  /** Cut a convex opening, keeping the outside. Split crossing triangles at the
   * planes of the cut so a large triangle cannot leave a spur or a gap.
   * Each function is positive on the inside. */
  cutVolume(...planes) {
    const { index, position, normal, uv } = this;
    this.index = [];
    for (let t = 0; t < index.length; t += 3) {
      const corners = index.slice(t, t + 3);
      let polygon = corners.map(i => [...this.at(i), ...normal.slice(i * 3, i * 3 + 3),
        ...(uv ? uv.slice(i * 2, i * 2 + 2) : [])]);
      if (planes.some(side => polygon.every(p => side(p) <= 0))) {
        this.index.push(...corners);
        continue;
      }
      for (const plane of planes) {
        const [inside, outside] = split(polygon, plane);
        if (outside.length >= 3) {
          const start = position.length / 3;
          for (const p of outside) {
            position.push(...p.slice(0, 3));
            normal.push(...unit(p.slice(3, 6)));
            if (uv) uv.push(...p.slice(6));
          }
          for (let i = 2; i < outside.length; i++) this.index.push(start, start + i - 1, start + i);
        }
        polygon = inside;
        if (!polygon.length) break;
      }
    }
  }

  /** Drops the triangles whose corners all lie where `inside(x, y, z)` says. */
  drop(inside) { return this.filter((a, b, c) => !(inside(...a) && inside(...b) && inside(...c))); }

  /**
   * Makes a dented panel even: the corners `inside` (x, y, z) are set on the smooth surface that fits
   * them best, its depth along `axis` a quadratic of the other two. Corners further than `reach` from
   * that surface are something else (a lamp's lip, a badge) and stay.
   */
  even(inside, axis = 0, reach = 6) {
    const [p, q] = [0, 1, 2].filter(k => k !== axis), picked = [];
    for (let v = 0; v < this.position.length / 3; v++) if (inside(...this.at(v))) picked.push(v);
    if (picked.length < 12) return 0;
    const terms = (a, b) => [1, a, b, a * a, b * b, a * b];
    let fit = null;
    for (let round = 0; round < 3; round++) {
      const A = Array.from({ length: 6 }, () => new Float64Array(6)), B = new Float64Array(6);
      for (const v of picked) {
        const point = this.at(v), t = terms(point[p], point[q]);
        if (fit && Math.abs(point[axis] - t.reduce((sum, x, k) => sum + x * fit[k], 0)) > reach) continue;
        for (let i = 0; i < 6; i++) { B[i] += t[i] * point[axis]; for (let j = 0; j < 6; j++) A[i][j] += t[i] * t[j]; }
      }
      fit = solve(A, B);
    }
    let moved = 0;
    for (const v of picked) {
      const point = this.at(v), depth = terms(point[p], point[q]).reduce((sum, x, k) => sum + x * fit[k], 0);
      if (Math.abs(point[axis] - depth) > reach) continue;
      this.position[3 * v + axis] = depth; moved++;
    }
    // their light from the even surface now, not the dents
    const shifted = new Set(picked), sums = new Map();
    for (let t = 0; t < this.index.length; t += 3) {
      const corners = [0, 1, 2].map(k => this.index[t + k]);
      if (!corners.some(v => shifted.has(v))) continue;
      const [a, b, c] = corners.map(v => this.at(v)), face = cross(sub(b, a), sub(c, a));
      for (const v of corners) if (shifted.has(v)) { const sum = sums.get(v) ?? [0, 0, 0]; sums.set(v, sum.map((x, k) => x + face[k])); }
    }
    for (const [v, sum] of sums) {
      const old = this.normal.slice(3 * v, 3 * v + 3), n = unit(sum), way = dot(n, old) < 0 ? -1 : 1;
      for (let k = 0; k < 3; k++) this.normal[3 * v + k] = way * n[k];
    }
    return moved;
  }

  /** Drops the triangles whose middles lie where `inside(x, y, z)` says. */
  dropMiddles(inside) { return this.filter((a, b, c) => !inside(...[0, 1, 2].map(k => (a[k] + b[k] + c[k]) / 3))); }

  /** The pieces joined corner to corner: their triangles and bounds. */
  pieces() {
    const ids = new Map(), place = [], parent = [];
    for (let i = 0; i < this.position.length / 3; i++) {
      const key = this.position.slice(3 * i, 3 * i + 3).map(v => v.toFixed(3)).join();
      if (!ids.has(key)) { ids.set(key, ids.size); parent.push(parent.length); }
      place.push(ids.get(key));
    }
    const root = (i) => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i; };
    for (let t = 0; t < this.index.length; t += 3) for (const k of [1, 2]) parent[root(place[this.index[t + k]])] = root(place[this.index[t]]);
    const found = new Map();
    this.index.forEach((v, k) => {
      const id = root(place[v]);
      let piece = found.get(id);
      if (!piece) found.set(id, piece = { triangles: new Set(), low: [Infinity, Infinity, Infinity], high: [-Infinity, -Infinity, -Infinity] });
      piece.triangles.add(Math.floor(k / 3));
      this.at(v).forEach((value, axis) => {
        piece.low[axis] = Math.min(piece.low[axis], value);
        piece.high[axis] = Math.max(piece.high[axis], value);
      });
    });
    return [...found.values()];
  }

  /** Drops whole pieces `which(piece)` picks. */
  dropPieces(which) {
    const gone = new Set(this.pieces().filter(which).flatMap(piece => [...piece.triangles]));
    return this.filter((a, b, c, t) => !gone.has(t));
  }

  /**
   * Whatever the scan has where the tyres go (tyre scraps, crumpled liners): the wheels fill it. The
   * arch's inner wall, past the tyre's inner face, stays whole.
   */
  dropWheelSpace(reach = 1.06) {
    const wheels = this.wheels(), liner = this.wellLiner(wheels);
    const inWheel = ([x, y, z]) => wheels.some(({ x: wx, y: wy, r, face, width }) => Math.hypot(x - wx, y - wy) < reach * r
      && (face > 0 ? z < face + 0.05 * r && z > face - width - 0.05 * r : z > face - 0.05 * r && z < face + width + 0.05 * r));
    const gone = this.filter((a, b, c) => !(inWheel(a) && inWheel(b) && inWheel(c)) || liner(a, b, c));
    // the liner is spared as the well's own wall, but scraps of it torn loose from the body (flat squares
    // hanging in the well round the wheel, a few triangles each) are junk, not a wall; a few big triangles
    // reaching right across the well (the Chevy's wall is such a sheet) are the wall
    this.dropPieces(({ triangles, low, high }) => triangles.size <= 40 && wheels.some(({ x: wx, y: wy, r, face, width }) => {
      if (high[0] - low[0] > 2 * r || high[1] - low[1] > 2 * r) return false;
      const mx = (low[0] + high[0]) / 2, my = (low[1] + high[1]) / 2, mz = (low[2] + high[2]) / 2, depth = (face - mz) * Math.sign(face);
      return Math.hypot(mx - wx, my - wy) < 1.3 * r && depth > -0.1 * r && depth < width + 1.3 * r;
    }));
    return gone;
  }

  /**
   * Whether a triangle is the wheel well's own skin, which no clearing may take, or the well is left
   * open right through: its roof round the tyre's tread (a scan's roof may hug the tyre closer than the
   * game's wheel is round) and its inner wall, a flat face across the axle, deeper than the tyre's outer
   * half even where the game's tyre is wider than the scan's and stands in it (the tyre hides it there).
   */
  wellLiner(wheels = this.wheels()) {
    return (a, b, c) => {
      const m = [0, 1, 2].map(k => (a[k] + b[k] + c[k]) / 3), n = unit(cross(sub(b, a), sub(c, a)));
      return wheels.some(({ x: wx, y: wy, r, face, width }) => {
        const round = Math.hypot(m[0] - wx, m[1] - wy), depth = (face - m[2]) * Math.sign(face);
        if (round > 1.5 * r || depth < -0.3 * r || depth > width + 1.3 * r) return false;
        return round > 0.9 * r || (Math.abs(n[2]) > 0.7 && depth > 0.4 * width);
      });
    };
  }

  /**
   * The drums and hubs left standing out of an arch's inner wall cut off flush with it: what lies
   * inside the wheel with a face further in right behind it (the wall) goes. Nothing is pressed flat
   * onto the wall and nothing is put in. Returns how many triangles went.
   */
  flushHubs() {
    const count = this.position.length / 3, { index } = this;
    const stub = new Uint8Array(count);
    for (const { x: wx, y: wy, r, face } of this.wheels()) {
      const side = Math.sign(face), depthOf = p => (face - p[2]) * side;
      // the wall is not one depth: a scan's wall may lean (shallow at the top, deep at the bottom) and its
      // arch's roof runs through every depth, so no one figure tells it. What has some face further in
      // right behind it, where the wheel turns, stands out of the wall; the deepest face there is the wall
      // and stays (a wall with nothing behind it is never cut away, a disc or drum in front of it is).
      const cell = 0.08 * r, deepest = new Map();
      const keyOf = p => `${Math.floor((p[0] - wx) / cell)},${Math.floor((p[1] - wy) / cell)}`;
      const within = p => Math.hypot(p[0] - wx, p[1] - wy) < 1.1 * r && depthOf(p) > -0.1 * r && depthOf(p) < 1.5 * r;
      for (let t = 0; t < index.length; t += 3) {
        const [a, b, c] = [0, 1, 2].map(k => this.at(index[t + k]));
        if (!within(a) || !within(b) || !within(c)) continue;
        const n = Math.min(40, Math.ceil(Math.max(Math.hypot(...sub(b, a)), Math.hypot(...sub(c, a)), Math.hypot(...sub(c, b))) / (0.5 * cell)));
        for (let i = 0; i <= n; i++) for (let j = 0; i + j <= n; j++) {
          const p = [0, 1, 2].map(k => a[k] + (b[k] - a[k]) * i / n + (c[k] - a[k]) * j / n), key = keyOf(p);
          deepest.set(key, Math.max(deepest.get(key) ?? -Infinity, depthOf(p)));
        }
      }
      for (let i = 0; i < count; i++) {
        const p = this.at(i), depth = depthOf(p);
        if (Math.hypot(p[0] - wx, p[1] - wy) < r && depth > -0.1 * r && (deepest.get(keyOf(p)) ?? -Infinity) > depth + 0.06 * r) stub[i] = 1;
      }
    }
    return this.filter((a, b, c, t) => !(stub[index[3 * t]] && stub[index[3 * t + 1]] && stub[index[3 * t + 2]]));
  }

  /**
   * Each well's inner wall made one even sheet where the wheel turns: what is left of a cut hub, the rim
   * of the hole the axle went through and the lid that closed it are pressed into the wall round them
   * (they showed as a crumpled star). Only the wall's own corners move: nothing goes in or out; the arch's
   * roof (round the tread) and what stands well clear of the wall stay. Returns the corners moved.
   */
  evenWells() {
    let moved = 0;
    for (const { x: wx, y: wy, r, face, width } of this.wheels()) {
      const side = Math.sign(face), depthOf = z => (face - z) * side;
      const wall = (x, y, z) => Math.hypot(x - wx, y - wy) < 0.88 * r && depthOf(z) > 0.3 * width && depthOf(z) < width + 1.3 * r;
      const picked = [];
      for (let v = 0; v < this.position.length / 3; v++) if (wall(...this.at(v))) picked.push(v);
      if (picked.length < 12) continue;
      // the wall's plane: what lies on it, a hub's stub or a dent off it left out
      let fit = null;
      for (let round = 0; round < 4; round++) {
        const use = picked.map(v => this.at(v)).filter(p => !fit || Math.abs(p[2] - (fit[0] + fit[1] * p[0] + fit[2] * p[1])) < (round < 2 ? 0.25 : 0.1) * r);
        if (use.length < 12) break;
        const A = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], B = [0, 0, 0];
        for (const p of use) {
          const t = [1, p[0], p[1]];
          for (let i = 0; i < 3; i++) { B[i] += t[i] * p[2]; for (let j = 0; j < 3; j++) A[i][j] += t[i] * t[j]; }
        }
        fit = solve(A, B);
      }
      if (!fit || fit.some(v => !Number.isFinite(v))) continue;
      // in the wheel's round: whatever stands out of the wall, and the shallow dents in it, onto the plane
      // (what lies well behind it is the frame or the suspension seen through, and stays)
      moved += this.reshape((x, y, z) => {
        if (Math.hypot(x - wx, y - wy) >= 0.88 * r || depthOf(z) <= 0.3 * width) return null;
        // only what lies near the plane, either way, and lands inside the wall's own band (the plane run
        // out past the wall, by the car's middle, would throw a corner far off the side)
        const plane = fit[0] + fit[1] * x + fit[2] * y, off = Math.abs(plane - z), depth = depthOf(plane);
        if (off > 0.35 * r || off < 1e-6 || depth <= 0.3 * width || depth >= width + 1.3 * r) return null;
        return [x, y, plane];
      });
    }
    return moved;
  }

  /**
   * The arch cut round, clean, where the tyre turns: what is left of the skin inside the wheel's round
   * (the roof hugging the scan's tyre closer than the game's wheel is round, a liner torn when the tyre
   * went) is set back on a cylinder `reach` of the radius round the axle, across the tyre's width, so
   * the arch is one even curve rather than a ragged band. Nothing is put in; what lies near the axle
   * there (lids over the hole the axle left) goes. Returns the corners set back.
   */
  roundArches(reach = 1.06) {
    let moved = 0;
    for (const { x: wx, y: wy, r, face, width } of this.wheels()) {
      const side = Math.sign(face), R = reach * r;
      const depthOf = z => (face - z) * side;
      const across = z => depthOf(z) > -0.05 * r && depthOf(z) < width + 0.05 * r;
      this.drop((x, y, z) => across(z) && Math.hypot(x - wx, y - wy) < 0.6 * r);
      // past the tyre, back to the well's wall, only the roof's band round the rim (not the wall's face)
      const roof = (round, z) => depthOf(z) >= width + 0.05 * r && depthOf(z) < width + 0.6 * r && round > 0.75 * r;
      moved += this.reshape((x, y, z) => {
        const round = Math.hypot(x - wx, y - wy);
        // (over the axle only: set back below it, a sill's corner would go down past the tyre)
        if (!(across(z) || roof(round, z)) || round >= R || y <= wy) return null;
        return [wx + (x - wx) * R / round, wy + (y - wy) * R / round, z];
      });
    }
    return moved;
  }

  /**
   * Under each arch the body ends level with the sill beside it: what hangs lower in the arch's opening
   * (liners, mud flaps, scraps of the floor the axle tore) is cut off straight at that line. Whole
   * triangles below it go; the corners of the ones it crosses are set on it, so the cut is one even edge.
   * Returns how many triangles went and corners were set.
   */
  cutUnderArches(reach = 1.15) {
    const wheels = this.wheels();
    const count = this.position.length / 3, xs = [];
    for (let v = 0; v < count; v++) xs.push(this.position[3 * v]);
    const front = Math.min(...xs), back = Math.max(...xs), centre = (front + back) / 2;
    let gone = 0, set = 0;
    for (const { x: wx, r, face, width } of wheels) {
      // the sill: the lowest of the outer skin a little past the arch, on the side towards the car's middle
      const at = wx + Math.sign(centre - wx) * 1.35 * r, side = Math.sign(face), skin = 0.8 * Math.abs(face);
      let sill = Infinity;
      for (let v = 0; v < count; v++) {
        const [x, y, z] = this.at(v);
        if (Math.abs(x - at) < 0.12 * r && z * side > skin) sill = Math.min(sill, y);
      }
      if (!Number.isFinite(sill)) continue;
      // only in the well, across the tyre and back to the well's wall: the frame, the grille and the
      // running gear's mounts further in are the car's own
      const under = (x, y, z) => { const depth = (face - z) * side;
        return Math.abs(x - wx) < reach * r && depth > -0.3 * r && depth < width + 0.6 * r && y < sill - 0.5; };
      gone += this.drop(under);
      set += this.reshape((x, y, z) => under(x, y, z) ? [x, sill, z] : null);
    }
    return `${gone} triangles, ${set} corners`;
  }

  /**
   * What the scan left round each wheel (`pick`) inside `reach` of its radius, between its outer face
   * and a radius in from it, goes: crumpled liners, drums, scraps. The wing's own lip, round the
   * outside (`lip` of the radius deep), stays, and nothing goes in its place. Returns the wheels cleared.
   */
  clearWells(reach = 1.12, pick = () => true, lip = 0.12) {
    const wheels = this.wheels().filter(pick);
    for (const { x: wx, y: wy, r, face } of wheels) {
      const side = Math.sign(face), inner = face - side * 1.05 * r, R = reach * r;
      const within = ([x, y, z]) => Math.hypot(x - wx, y - wy) < R && (z - inner) * side > 0 && (face - lip * side * r - z) * side > 0;
      this.filter((a, b, c) => !(within(a) && within(b) && within(c)));
    }
    return wheels;
  }

  /**
   * Clean wheel wells where the scan's were crumpled: cleared (clearWells), and a smooth arch goes in
   * over each wheel (from `low` radians below the axle at the front round to the same at the back) with a
   * wall on its inner side.
   */
  wheelWells(reach = 1.12, low = 0.12, pick = () => true) {
    const wheels = this.clearWells(reach, pick), out = [];
    for (const { x: wx, y: wy, r, face } of wheels) {
      const side = Math.sign(face), outer = face + side * 0.03 * r, inner = face - side * 1.05 * r, R = reach * r;
      const arc = Array.from({ length: 25 }, (_, i) => -low + (Math.PI + 2 * low) * i / 24);
      // the arch: its inside faces the wheel
      this.sheet([inner, (inner + outer) / 2, outer].map(z => arc.map(t => [wx - R * Math.cos(t), wy + R * Math.sin(t), z])), [0, -1, 0]);
      // the wall: a fan from the axle up to the arch
      this.sheet([0.02, 1].map(k => arc.map(t => [wx - k * R * Math.cos(t), wy + k * R * Math.sin(t), inner])), [0, 0, side]);
      out.push(face);
    }
    return out.length;
  }

  /**
   * The outer skin turned the right way: a triangle on a flank facing into the car, with nothing further
   * out in front of it, is the skin wound backwards (it shows dark, like a hole). Returns how many turned.
   */
  turnSkinOut(flank = 90) {
    const { index } = this, bins = new Map(), CELL = 12;
    const key = (i, j) => i * 100003 + j;
    const corners = t => [0, 1, 2].map(k => this.at(index[t + k]));
    for (let t = 0; t < index.length; t += 3) {
      const c = corners(t), lo = [0, 1].map(k => Math.floor(Math.min(...c.map(p => p[k])) / CELL)), hi = [0, 1].map(k => Math.floor(Math.max(...c.map(p => p[k])) / CELL));
      for (let i = lo[0]; i <= hi[0]; i++) for (let j = lo[1]; j <= hi[1]; j++) { const k = key(i, j); if (!bins.has(k)) bins.set(k, []); bins.get(k).push(t); }
    }
    // how far out along z a ray from (x, y) meets each triangle
    const hit = (t, x, y) => {
      const [p, q, r] = corners(t), all = (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
      if (Math.abs(all) < 1e-9) return null;
      const u = ((x - p[0]) * (r[1] - p[1]) - (y - p[1]) * (r[0] - p[0])) / all, v = ((q[0] - p[0]) * (y - p[1]) - (q[1] - p[1]) * (x - p[0])) / all;
      return u < 0 || v < 0 || u + v > 1 ? null : p[2] + u * (q[2] - p[2]) + v * (r[2] - p[2]);
    };
    const turn = [];
    for (let t = 0; t < index.length; t += 3) {
      const c = corners(t), mid = [0, 1, 2].map(k => (c[0][k] + c[1][k] + c[2][k]) / 3), side = Math.sign(mid[2]);
      if (Math.abs(mid[2]) < flank) continue;
      const n = unit(cross(sub(c[1], c[0]), sub(c[2], c[0])));
      if (n[2] * side > -0.5) continue;
      const outside = (bins.get(key(Math.floor(mid[0] / CELL), Math.floor(mid[1] / CELL))) ?? []).some(o => {
        if (o === t) return false;
        const z = hit(o, mid[0], mid[1]);
        return z !== null && (z - mid[2]) * side > 0.3;
      });
      if (!outside) turn.push(t);
    }
    for (const t of turn) {
      [index[t + 1], index[t + 2]] = [index[t + 2], index[t + 1]];
      for (let k = 0; k < 3; k++) {
        const v = index[t + k], z = this.normal[3 * v + 2] * Math.sign(this.at(v)[2]);
        if (z < 0) for (let a = 0; a < 3; a++) this.normal[3 * v + a] *= -1;
      }
    }
    return turn.length;
  }

  /**
   * Cuts the triangles lying `inside` (x, y, z) in four, again and again, till no side is longer than
   * `longest`: a broad flat face can then be bent smoothly. Returns how many triangles there are more.
   */
  subdivide(inside, longest, rounds = 6) {
    const before = this.index.length / 3, middles = new Map();
    const middle = (a, b) => {
      const key = a < b ? a + ',' + b : b + ',' + a;
      if (middles.has(key)) return middles.get(key);
      const v = this.position.length / 3;
      for (let k = 0; k < 3; k++) this.position.push((this.position[3 * a + k] + this.position[3 * b + k]) / 2);
      const n = unit([0, 1, 2].map(k => this.normal[3 * a + k] + this.normal[3 * b + k]));
      this.normal.push(...n);
      if (this.uv) this.uv.push((this.uv[2 * a] + this.uv[2 * b]) / 2, (this.uv[2 * a + 1] + this.uv[2 * b + 1]) / 2);
      middles.set(key, v);
      return v;
    };
    for (let round = 0; round < rounds; round++) {
      const next = [];
      let split = 0;
      for (let t = 0; t < this.index.length; t += 3) {
        const [p, q, r] = [0, 1, 2].map(k => this.index[t + k]), [P, Q, R] = [p, q, r].map(v => this.at(v));
        const side = Math.max(Math.hypot(...sub(P, Q)), Math.hypot(...sub(Q, R)), Math.hypot(...sub(R, P)));
        if (side <= longest || ![P, Q, R].every(c => inside(...c))) { next.push(p, q, r); continue; }
        const pq = middle(p, q), qr = middle(q, r), rp = middle(r, p);
        next.push(p, pq, rp, pq, q, qr, rp, qr, r, pq, qr, rp);
        split++;
      }
      this.index = next;
      if (!split) break;
    }
    return this.index.length / 3 - before;
  }

  /**
   * Moves corners to where `to` (x, y, z) says (null: they stay), and lights them from their new place.
   * Returns how many moved.
   */
  reshape(to) {
    const moved = new Set();
    for (let v = 0; v < this.position.length / 3; v++) {
      const next = to(...this.at(v));
      if (!next) continue;
      for (let k = 0; k < 3; k++) this.position[3 * v + k] = next[k];
      moved.add(v);
    }
    const sums = new Map();
    for (let t = 0; t < this.index.length; t += 3) {
      const corners = [0, 1, 2].map(k => this.index[t + k]);
      if (!corners.some(v => moved.has(v))) continue;
      const [p, q, r] = corners.map(v => this.at(v)), face = cross(sub(q, p), sub(r, p));
      for (const v of corners) if (moved.has(v)) { const sum = sums.get(v) ?? [0, 0, 0]; sums.set(v, sum.map((x, k) => x + face[k])); }
    }
    for (const [v, sum] of sums) {
      const old = this.normal.slice(3 * v, 3 * v + 3), n = unit(sum), way = dot(n, old) < 0 ? -1 : 1;
      for (let k = 0; k < 3; k++) this.normal[3 * v + k] = way * n[k];
    }
    return moved.size;
  }

  /** The wheels the scene keeps (scene.extras.wheelMounts), in body units: middle, radius, outer face. */
  /** The wheels set as the body now is: the same either side of its middle, a pair at one place along it. */
  evenWheels() {
    const { nodes, scenes } = this.glb.json, mesh = nodes.indexOf(this.node), mounts = scenes[0].extras?.wheelMounts;
    if (!mounts?.length) return;
    const parent = nodes.find(node => node.children?.includes(mesh)) ?? {}, own = this.node.scale?.[0] ?? 1;
    const middle = (this.middle * own + (this.node.translation?.[2] ?? 0)) * (parent.scale?.[0] ?? 1) + (parent.translation?.[2] ?? 0);
    const left = mounts.filter(w => w.face > middle), right = mounts.filter(w => w.face <= middle);
    for (const a of left) {
      const b = right.reduce((best, w) => Math.abs(w.x - a.x) < Math.abs((best?.x ?? Infinity) - a.x) ? w : best, null);
      if (!b || Math.abs(b.x - a.x) > a.r) continue;
      const half = (a.face - b.face) / 2;
      for (const k of ['x', 'y', 'r']) a[k] = b[k] = (a[k] + b[k]) / 2;
      a.face = middle + half; b.face = middle - half;
    }
  }

  wheels() {
    const { nodes, scenes } = this.glb.json, mesh = nodes.indexOf(this.node);
    const parent = nodes.find(node => node.children?.includes(mesh)) ?? {};
    const own = this.node.scale?.[0] ?? 1, scale = (parent.scale?.[0] ?? 1) * own;
    const raw = (v, k) => ((v - (parent.translation?.[k] ?? 0)) / (parent.scale?.[0] ?? 1) - (this.node.translation?.[k] ?? 0)) / own;
    const unit = (v, k) => 1000 * (raw(v, k) - (k === 2 ? this.middle : this.low[k])) / this.size;
    return (scenes[0].extras?.wheelMounts ?? []).map(w => ({ x: unit(w.x, 0), y: unit(w.y, 1), r: 1000 * w.r / scale / this.size, width: 1000 * (w.width ?? 0.8 * w.r) / scale / this.size, face: unit(w.face, 2) }));
  }

  /**
   * Drops the axles and the running gear hung on them: springs, struts, arms and brakes, pieces of
   * their own round the wheels. Nothing is put in their place.
   */
  dropAxles() {
    const wheels = this.wheels();
    return this.dropPieces(({ low, high, triangles }) => triangles.size < 4000 && wheels.some(({ x, y, r, face }) =>
      low[0] > x - 1.25 * r && high[0] < x + 1.25 * r && high[1] < y + 1.05 * r && low[1] > y - 1.1 * r
      && (face > 0 ? low[2] > -0.85 * face && high[2] < face + 0.1 * r : high[2] < -0.85 * face && low[2] > face - 0.1 * r)
      // or a beam right across from wheel to wheel, low down between them
      || triangles.size < 600 && low[0] > x - 0.6 * r && high[0] < x + 0.6 * r && high[1] < y + 0.5 * r && low[1] > y - 1.1 * r
      // or a live axle's housing, its differential's nose reaching out fore or aft: right across, low by the axle
      || triangles.size < 1500 && low[0] > x - 1.4 * r && high[0] < x + 1.4 * r && high[1] < y + 0.7 * r && low[1] > y - 1.1 * r
        && low[2] < -0.6 * Math.abs(face) && high[2] > 0.6 * Math.abs(face)
      // or a leaf spring: a slim rod slung along the car under the axle, reaching past the wheel fore and aft
      // (wholly below the axle: the well's own wall, loose sheets as long, rises above it)
      || triangles.size < 600 && low[0] < x && high[0] > x && high[0] - low[0] < 3 * r && high[1] < y + 0.3 * r && low[1] > y - 1.1 * r
        && high[2] - low[2] < 0.4 * r && (face > 0 ? low[2] > 0.3 * face && high[2] < face : high[2] < 0.3 * face && low[2] > face)
      // or a hub on its drive shaft with the damper standing over it: narrow along the car, from by the tyre
      // inwards, down to below the axle and up past the tyre's top (the Diaboro's rear ones)
      || triangles.size < 1000 && low[0] > x - 0.75 * r && high[0] < x + 0.75 * r && low[1] > y - 0.6 * r && low[1] < y
        && high[1] < y + 1.4 * r && (face > 0 ? low[2] > 0.1 * face && high[2] < face && high[2] > face - 0.9 * r
          : high[2] < 0.1 * face && low[2] > face && low[2] < face + 0.9 * r)));
  }

  /** Drops the pieces that lie wholly in the box [x0,x1,y0,y1,z0,z1]. */
  dropPiecesIn(...box) {
    return this.dropPieces(({ low, high }) => low.every((v, k) => v >= box[2 * k]) && high.every((v, k) => v <= box[2 * k + 1]));
  }

  /** Keeps only the piece with the most triangles. */
  keepLargest() {
    const pieces = this.pieces(), most = Math.max(...pieces.map(piece => piece.triangles.size));
    return this.dropPieces(({ triangles }) => triangles.size < most);
  }

  /** Takes the model's picture away: from here on its colours come from code. */
  dropPicture() {
    const { json } = this.glb;
    this.uv = null;
    delete this.primitive.attributes.TEXCOORD_0;
    for (const { pbrMetallicRoughness } of json.materials ?? []) delete pbrMetallicRoughness?.baseColorTexture;
    for (const key of ['textures', 'images', 'samplers']) delete json[key];
    for (const key of ['extensionsUsed', 'extensionsRequired']) {
      if (json[key]) json[key] = json[key].filter(name => !['EXT_texture_webp', 'KHR_texture_transform'].includes(name));
    }
  }

  /** Normals anew from the shape itself: smooth over a panel, sharp where it bends more than `crease` degrees. */
  shade(crease = 32) {
    const { index } = this, limit = Math.cos(crease * Math.PI / 180), faces = [], round = new Map();
    const spot = v => this.at(v).map(p => p.toFixed(2)).join();
    for (let t = 0; t < index.length; t += 3) {
      const corners = index.slice(t, t + 3), p = corners.map(v => this.at(v));
      faces.push(unit(cross(sub(p[1], p[0]), sub(p[2], p[0]))));
      corners.forEach((v, k) => {
        const a = unit(sub(p[(k + 1) % 3], p[k])), b = unit(sub(p[(k + 2) % 3], p[k]));
        const key = spot(v), around = round.get(key) ?? round.set(key, []).get(key);
        around.push([t / 3, Math.acos(Math.max(-1, Math.min(1, dot(a, b))))]);
      });
    }
    const position = [], normal = [], uv = this.uv ? [] : null, ids = new Map(), fixed = new Set();
    this.index = index.map((v, i) => {
      const own = faces[Math.floor(i / 3)], sum = [0, 0, 0];
      for (const [t, angle] of round.get(spot(v))) if (dot(faces[t], own) > limit) faces[t].forEach((p, k) => { sum[k] += p * angle; });
      const n = this.fixed.has(v) ? this.normal.slice(3 * v, 3 * v + 3) : unit(sum);
      const picture = this.uv?.slice(2 * v, 2 * v + 2), key = [spot(v), n.map(p => p.toFixed(2)), picture].join('|');
      if (!ids.has(key)) {
        ids.set(key, ids.size);
        if (this.fixed.has(v)) fixed.add(ids.size - 1);
        position.push(...this.at(v));
        normal.push(...n);
        uv?.push(...picture);
      }
      return ids.get(key);
    });
    Object.assign(this, { position, normal, uv, fixed });
  }

  /** Makes both sides of the car the one at `side` (+1 its left, -1 its right). */
  mirror(side, plane = 0) {
    const corners = this.position.length / 3;
    const built = buildBody({
      position: this.position, normal: this.normal, uv: this.uv ?? new Float32Array(corners * 2),
      index: this.index, group: new Uint16Array(this.index.length / 3),
    }, () => true, { plane, side });
    this.position = Array.from(built.position);
    this.normal = Array.from(built.normal);
    if (this.uv) this.uv = Array.from(built.uv);
    this.index = Array.from({ length: this.position.length / 3 }, (_, i) => i);
    this.fixed.clear();
  }

  /**
   * How spoilt one side of the skin is: the length of open edges (holes and tears) and the bending
   * between neighbouring faces that is neither smooth nor a fold (dents). Only the two sides of the
   * same car are compared, so what both have alike cancels out.
   */
  flaws(side) {
    const half = 500 * (this.high[2] - this.low[2]) / this.size;
    return this.flawsOf(t => Math.min(...[0, 1, 2].map(k => this.position[3 * this.index[3 * t + k] + 2] * side)) >= 0.45 * half);
  }

  /** flaws (see above) of the triangles `which(t)` picks */
  flawsOf(which) {
    const keyOf = v => this.at(v).map(p => Math.round(p * 20)).join(), ids = new Map(), place = [];
    for (let v = 0; v < this.position.length / 3; v++) {
      const key = keyOf(v);
      if (!ids.has(key)) ids.set(key, ids.size);
      place.push(ids.get(key));
    }
    const edges = new Map();
    for (let t = 0; t < this.index.length; t += 3) {
      if (!which(t / 3)) continue;
      const corners = [0, 1, 2].map(k => this.index[t + k]), p = corners.map(v => this.at(v));
      const n = cross(sub(p[1], p[0]), sub(p[2], p[0])), area = Math.hypot(...n);
      if (area < 1e-6) continue;
      for (let k = 0; k < 3; k++) {
        const a = place[corners[k]], b = place[corners[(k + 1) % 3]];
        if (a === b) continue;
        const key = a < b ? a + ',' + b : b + ',' + a;
        const edge = edges.get(key) ?? { length: Math.hypot(...sub(p[k], p[(k + 1) % 3])), normals: [] };
        edge.normals.push(n.map(c => c / area));
        edges.set(key, edge);
      }
    }
    let holes = 0, dents = 0;
    for (const { length, normals } of edges.values()) {
      if (normals.length === 1) { holes += length; continue; }
      if (normals.length !== 2) continue;
      const angle = Math.acos(Math.max(-1, Math.min(1, dot(normals[0], normals[1])))) * 180 / Math.PI;
      if (angle > 6 && angle < 35) dents += length * (angle - 6) / 29;
    }
    return { holes, dents, score: holes + dents };
  }

  /** Detached cabin pieces such as the steering wheel stay on their original side. */
  cabinTriangles() {
    const half = 500 * (this.high[2] - this.low[2]) / this.size, inside = new Set();
    for (const { triangles, low, high } of this.pieces())
      // (between the axles: lamps and grilles at the ends are mirrored with the body)
      if (triangles.size < 3000 && low[0] > 150 && high[0] < 850 && Math.max(Math.abs(low[2]), Math.abs(high[2])) < 0.72 * half && high[1] > 0.25 * (this.high[1] - this.low[1]) * 1000 / this.size) for (const t of triangles) inside.add(t);
    return inside;
  }

  /** Rebuilds the raw scan from the side with fewer open edges and dents. */
  mirrorBetter() {
    const flaws = [1, -1].map(side => this.flaws(side)), side = flaws[0].score <= flaws[1].score ? 1 : -1;
    const inside = this.cabinTriangles();
    const kept = [...inside].flatMap(t => [0, 1, 2].map(k => this.index[3 * t + k]));
    const points = kept.map(v => this.at(v)), normals = kept.map(v => this.normal.slice(3 * v, 3 * v + 3));
    // a part on the side kept whose twin across is the cleaner one gives way to that twin turned over
    const pieces = this.pieces().filter(({ triangles, low, high }) => triangles.size < 5000 && !inside.has([...triangles][0]) && low[2] * high[2] > 0);
    const twins = [], gone = new Set();
    for (const own of pieces.filter(({ low }) => low[2] * side > 0)) {
      const span = Math.hypot(...[0, 1, 2].map(k => own.high[k] - own.low[k]));
      const twin = pieces.find(({ low, high, triangles }) => low[2] * side < 0 && triangles.size < 2 * own.triangles.size && 2 * triangles.size > own.triangles.size
        && Math.abs(low[0] - own.low[0]) + Math.abs(high[0] - own.high[0]) + Math.abs(low[1] - own.low[1]) + Math.abs(high[1] - own.high[1])
          + Math.abs(low[2] + own.high[2]) + Math.abs(high[2] + own.low[2]) < 0.25 * span);
      if (!twin) continue;
      const [mine, theirs] = [own, twin].map(({ triangles }) => this.flawsOf(t => triangles.has(t)).score);
      if (theirs > 0.8 * mine) continue;
      for (const t of own.triangles) gone.add(t);
      twins.push(twin);
    }
    for (const t of gone) inside.add(t);
    const turned = twins.flatMap(({ triangles }) => [...triangles].flatMap(t => [0, 2, 1].map(k => this.index[3 * t + k])));
    this.filter((a, b, c, t) => !inside.has(t));
    this.add(turned.map(v => { const p = this.at(v); p[2] = -p[2]; return p; }), turned.map(v => { const n = this.normal.slice(3 * v, 3 * v + 3); n[2] = -n[2]; return n; }), turned.map((_, i) => i));
    this.mirror(side);
    this.add(points, normals, points.map((_, i) => i));
    this.evenWheels();
    return { side, flaws, twins: twins.length };
  }

  /** Adds triangles: corners, their normals, and three corners a triangle. `fixed`: kept as they are by simplify. */
  add(points, normals, triangles, fixed = false) {
    const base = this.position.length / 3;
    if (fixed) points.forEach((_, i) => this.fixed.add(base + i));
    points.forEach((point, i) => {
      this.position.push(...point);
      this.normal.push(...unit(normals[i]));
      if (!this.uv) return;
      // a model with a picture: the colour of the nearest old corner
      let best = 0, distance = Infinity;
      for (let v = 0; v < base; v++) {
        const d = (this.position[3 * v] - point[0]) ** 2 + (this.position[3 * v + 1] - point[1]) ** 2 + (this.position[3 * v + 2] - point[2]) ** 2;
        if (d < distance) { distance = d; best = v; }
      }
      this.uv.push(this.uv[2 * best], this.uv[2 * best + 1]);
    });
    for (const i of triangles) this.index.push(base + i);
  }

  /**
   * Evens out the scan's dents and lumps: each corner in a smooth stretch of surface moves toward
   * the middle of its neighbours and back a little further (Taubin's two steps, so the car does not
   * shrink). Corners on a fold, an edge or a border, and the corners put in, stay where they are:
   * the shape keeps its lines and only the sheet between them is made even.
   */
  fair(rounds = 12, fold = 22) {
    const keyOf = v => this.at(v).map(p => Math.round(p * 100)).join(), ids = new Map(), place = [];
    for (let v = 0; v < this.position.length / 3; v++) {
      const key = keyOf(v);
      if (!ids.has(key)) ids.set(key, ids.size);
      place.push(ids.get(key));
    }
    const count = ids.size, point = new Float64Array(count * 3), near = Array.from({ length: count }, () => new Set());
    for (let v = 0; v < place.length; v++) this.at(v).forEach((p, k) => { point[3 * place[v] + k] = p; });
    const faces = Array.from({ length: count }, () => []), edges = new Map();
    for (let t = 0; t < this.index.length; t += 3) {
      const [a, b, c] = [0, 1, 2].map(k => place[this.index[t + k]]);
      if (a === b || b === c || c === a) continue;
      const n = unit(cross(sub(this.at(this.index[t + 1]), this.at(this.index[t])), sub(this.at(this.index[t + 2]), this.at(this.index[t]))));
      for (const [p, q] of [[a, b], [b, c], [c, a]]) {
        near[p].add(q); near[q].add(p);
        const key = p < q ? p + ',' + q : q + ',' + p;
        edges.set(key, (edges.get(key) ?? 0) + 1);
      }
      faces[a].push(n); faces[b].push(n); faces[c].push(n);
    }
    const limit = Math.cos(fold * Math.PI / 180), free = new Uint8Array(count);
    for (let p = 0; p < count; p++) {
      const ns = faces[p];
      if (ns.length < 3) continue;
      const mean = unit(ns.reduce((s, n) => [s[0] + n[0], s[1] + n[1], s[2] + n[2]], [0, 0, 0]));
      // already flat round it: nothing to smooth, and a panel made flat on purpose stays so
      if (ns.every(n => dot(n, mean) > 0.99996)) continue;
      free[p] = ns.every(n => dot(n, mean) > limit) && [...near[p]].every(q => edges.get(p < q ? p + ',' + q : q + ',' + p) === 2) ? 1 : 0;
    }
    for (let v = 0; v < place.length; v++) if (this.fixed.has(v)) free[place[v]] = 0;
    // a corner beside a fold or an edge stays too: averaged with it, a flat panel would bow at its rim
    const inner = Uint8Array.from(free, (f, p) => f && [...near[p]].every(q => free[q]) ? 1 : 0);
    free.set(inner);
    const step = factor => {
      const next = Float64Array.from(point);
      for (let p = 0; p < count; p++) {
        if (!free[p] || !near[p].size) continue;
        for (let k = 0; k < 3; k++) {
          let mean = 0;
          for (const q of near[p]) mean += point[3 * q + k];
          next[3 * p + k] = point[3 * p + k] + factor * (mean / near[p].size - point[3 * p + k]);
        }
      }
      point.set(next);
    };
    for (let i = 0; i < rounds; i++) { step(0.5); step(-0.53); }
    for (let v = 0; v < place.length; v++) for (let k = 0; k < 3; k++) this.position[3 * v + k] = point[3 * place[v] + k];
    return free.reduce((s, x) => s + x, 0);
  }

  /** Adds a three.js geometry given in these units. */
  addGeometry(geometry) {
    const { position, normal } = geometry.attributes, points = [], normals = [];
    for (let i = 0; i < position.count; i++) {
      points.push([position.getX(i), position.getY(i), position.getZ(i)]);
      normals.push([normal.getX(i), normal.getY(i), normal.getZ(i)]);
    }
    this.add(points, normals, geometry.index ? Array.from(geometry.index.array) : points.map((_, i) => i), true);
  }

  /** A rounded bar from `a` to `b`: `width` across, standing `depth` out along `out`. Open at the back. */
  bar(a, b, out, width, depth, steps = 6) { this.rail([a, b], out, width, depth, steps); }

  /** A rounded bar along `path`; `ring`: its end joins its start. */
  rail(path, out, width, depth, steps = 6, ring = false) {
    const points = [], normals = [], triangles = [], last = path.length - 1;
    path.forEach((end, n) => {
      const next = path[n < last ? n + 1 : ring ? 1 : n], before = path[n ? n - 1 : ring ? last - 1 : 0];
      const way = unit(sub(next, before)), side = unit(cross(way, out)), front = unit(cross(side, way));
      for (let i = 0; i <= steps; i++) {
      const angle = Math.PI * i / steps, s = -Math.cos(angle), f = Math.sin(angle);
      points.push(end.map((v, k) => v + side[k] * s * width / 2 + front[k] * f * depth));
      normals.push(side.map((v, k) => v * s / (width / 2) + front[k] * f / depth));
      if (n && i < steps) {
        const at = n * (steps + 1) + i;
        triangles.push(at - steps - 1, at - steps, at + 1, at - steps - 1, at + 1, at);
      }
    }
    });
    // both ends closed, for a bar that can be seen past
    for (const [start, way] of ring ? [] : [[0, -1], [last * (steps + 1), 1]]) {
      const tip = unit(sub(path[start ? last : 1], path[start ? last - 1 : 0]));
      const base = points.length;
      for (let i = 0; i <= steps; i++) {
        points.push(points[start + i]);
        normals.push(tip.map(v => v * way));
        if (i > 1) triangles.push(base, base + i - 1, base + i);
      }
    }
    this.add(points, normals, this.facing(points, normals, triangles), true);
  }

  /**
   * Lays a smooth skin in place of a torn patch: drops the triangles with a corner where `inside`
   * says, and fills the outline they leave, seen along `axis` (0 x, 2 z) from the side `facing`.
   * The fill keeps the outline's corners, so nothing cracks open along it.
   */
  refill(inside, axis, facing, middles = null) {
    const gone = [], hit = v => inside(...this.at(v));
    // `middles`: also a triangle whose middle lies there (one spanning the patch from rim to rim)
    const across = corners => middles?.(...[0, 1, 2].map(k => corners.reduce((sum, v) => sum + this.at(v)[k], 0) / 3));
    const { index } = this, kept = [];
    for (let t = 0; t < index.length; t += 3) {
      const corners = index.slice(t, t + 3);
      ((corners.some(hit) || across(corners)) && corners.every(v => this.at(v)[axis] * facing > 0) ? gone : kept).push(...corners);
    }
    this.index = kept;
    const key = v => this.at(v).map(p => p.toFixed(3)).join(), corner = new Map(), edges = new Map();
    for (let t = 0; t < gone.length; t += 3) for (let k = 0; k < 3; k++) {
      const a = key(gone[t + k]), b = key(gone[t + (k + 1) % 3]);
      corner.set(a, gone[t + k]);
      if (!edges.delete(`${b}|${a}`)) edges.set(`${a}|${b}`, [a, b]);
    }
    // the outline's edges end to end: a torn patch may leave several rings
    const next = new Map();
    for (const [a, b] of edges.values()) (next.get(a) ?? next.set(a, []).get(a)).push(b);
    const [u, w] = axis === 2 ? [0, 1] : [2, 1];
    const rings = [];
    for (const start of [...next.keys()]) while (next.get(start)?.length) {
      const ring = [start], seen = new Map([[start, 0]]);
      for (let at = start; next.get(at)?.length;) {
        at = next.get(at).pop();
        if (seen.has(at)) {
          const loop = ring.splice(seen.get(at));
          for (const p of loop) seen.delete(p);
          const area = loop.reduce((sum, p, i) => {
            const a = this.at(corner.get(p)), b = this.at(corner.get(loop[(i + 1) % loop.length]));
            return sum + a[u] * b[w] - a[w] * b[u];
          }, 0) / 2;
          rings.push({ loop, area });
        }
        seen.set(at, ring.length);
        ring.push(at);
      }
    }
    const most = rings.reduce((best, ring) => Math.abs(ring.area) > Math.abs(best) ? ring.area : best, 0);
    for (const { loop, area } of rings) {
      // rings the other way round are islands left standing
      if (area * most < 0 || Math.abs(area) < 1) continue;
      const points = loop.map(p => this.at(corner.get(p)));
      const triangles = earcut(points.flatMap(p => [p[u], p[w]]));
      // one even slope over the fill, from its own triangles
      const mean = [0, 0, 0];
      for (let t = 0; t < triangles.length; t += 3) {
        let n = cross(sub(points[triangles[t + 1]], points[triangles[t]]), sub(points[triangles[t + 2]], points[triangles[t]]));
        if (n[axis] * facing < 0) n = n.map(v => -v);
        n.forEach((v, k) => { mean[k] += v; });
      }
      const normals = points.map(() => unit(mean));
      this.add(points, normals, this.facing(points, normals, triangles));
    }
  }

  /** The triangles turned so that each faces as its corners' normals do. */
  facing(points, normals, triangles) {
    const turned = [];
    for (let t = 0; t < triangles.length; t += 3) {
      const [a, b, c] = triangles.slice(t, t + 3);
      const n = cross(sub(points[b], points[a]), sub(points[c], points[a]));
      const m = [0, 1, 2].map(k => normals[a][k] + normals[b][k] + normals[c][k]);
      turned.push(...(n[0] * m[0] + n[1] * m[1] + n[2] * m[2] >= 0 ? [a, b, c] : [a, c, b]));
    }
    return turned;
  }

  /** A smooth sheet through rows of points, facing `out`. */
  sheet(rows, out) {
    const wide = rows[0].length, points = rows.flat(), normals = [], triangles = [];
    for (let r = 0; r < rows.length; r++) for (let i = 0; i < wide; i++) {
      const u = sub(rows[r][Math.min(wide - 1, i + 1)], rows[r][Math.max(0, i - 1)]);
      const v = sub(rows[Math.min(rows.length - 1, r + 1)][i], rows[Math.max(0, r - 1)][i]);
      const n = unit(cross(u, v));
      normals.push(n[0] * out[0] + n[1] * out[1] + n[2] * out[2] < 0 ? n.map(k => -k) : n);
      if (r && i) {
        const k = r * wide + i;
        triangles.push(k - wide - 1, k - 1, k, k - wide - 1, k, k - wide);
      }
    }
    this.add(points, normals, this.facing(points, normals, triangles));
  }

  /** A skin through rows of points whose folds stay crisp across a row and round along it. Kept by simplify. */
  ribbon(rows, side, crease = 40) {
    const limit = Math.cos(crease * Math.PI / 180), wide = rows[0].length, points = [], normals = [], triangles = [];
    for (let i = 1; i < wide; i++) {
      // the slope of strip `s` at row `r`
      const slope = (r, s) => {
        const a = rows[Math.max(0, r - 1)], b = rows[Math.min(rows.length - 1, r + 1)];
        return unit(cross(sub(rows[r][s], rows[r][s - 1]), sub(b[s], a[s]))).map(v => v * side);
      };
      rows.forEach((row, r) => {
        const own = slope(r, i);
        for (const [corner, next] of [[i - 1, i - 1], [i, i + 1]]) {
          const other = next > 0 && next < wide ? slope(r, next) : own;
          points.push(row[corner]);
          normals.push(dot(own, other) > limit ? own.map((v, k) => v + other[k]) : own);
        }
        if (!r) return;
        const k = points.length;
        triangles.push(k - 4, k - 3, k - 1, k - 4, k - 1, k - 2);
      });
    }
    this.add(points, normals, this.facing(points, normals, triangles), true);
  }

  /**
   * Cuts out what lies just behind `panes` (three.js geometries in model space) or bulges a hair
   * through them: the scan's own torn glass. Cut along the pane's outline, not by whole triangles.
   */
  dropBehind(panes, behind = 14, ahead = 3, bulge = 9) {
    const { translation = [0, 0, 0], scale = [1, 1, 1] } = this.node;
    const origin = [this.low[0], this.low[1], this.middle];
    const toHere = p => p.map((v, k) => 1000 * ((v - translation[k]) / scale[k] - origin[k]) / this.size);
    let cut = 0;
    for (const pane of panes) {
      const { position } = pane.attributes, points = [], mean = [0, 0, 0], faces = [];
      for (let i = 0; i < position.count; i++) points.push(toHere([position.getX(i), position.getY(i), position.getZ(i)]));
      for (let t = 0; t < pane.index.count; t += 3) {
        const face = [0, 1, 2].map(k => points[pane.index.getX(t + k)]);
        cross(sub(face[1], face[0]), sub(face[2], face[0])).forEach((v, k) => { mean[k] += v; });
        faces.push(face);
      }
      // the panes are wound to face outwards
      const n = unit(mean), u = unit(cross(Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], n)), v = cross(n, u);
      const flat = p => [dot(p, u), dot(p, v), dot(p, n)];
      const flats = faces.map(face => face.map(flat)).filter(([a, b, c]) => Math.abs(turn(a, b, c)) > 1e-6)
        .map(([a, b, c]) => turn(a, b, c) > 0 ? [a, b, c] : [a, c, b]);
      const outline = hull(points.map(flat)), area = flats.reduce((sum, face) => sum + turn(...face) / 2, 0);
      const outlineArea = outline.reduce((sum, p, i) => sum + (p[0] * outline[(i + 1) % outline.length][1] - p[1] * outline[(i + 1) % outline.length][0]) / 2, 0);
      const shapes = area > 0.985 * outlineArea ? [outline] : flats;
      const low = [0, 1].map(k => Math.min(...outline.map(p => p[k]))), high = [0, 1].map(k => Math.max(...outline.map(p => p[k])));
      // how far behind the pane a point is; past its edge, behind the nearest of its triangles carried on
      const depth = (p) => {
        let best = 0, nearest = -Infinity;
        for (const [a, b, c] of flats) {
          const all = turn(a, b, c), s = turn(a, p, c) / all, t = turn(a, b, p) / all, r = Math.min(s, t, 1 - s - t);
          if (r > nearest) { nearest = r; best = a[2] + s * (b[2] - a[2]) + t * (c[2] - a[2]) - p[2]; }
          if (r >= 0) break;
        }
        return best;
      };
      const kept = [], { index } = this;
      for (let t = 0; t < index.length; t += 3) {
        const corners = index.slice(t, t + 3), q = corners.map(i => flat(this.at(i)));
        if ([0, 1].some(k => q.every(p => p[k] <= low[k]) || q.every(p => p[k] >= high[k]))) { kept.push(...corners); continue; }
        const normal = unit(cross(sub(q[1], q[0]), sub(q[2], q[0]))), front = Math.abs(normal[2]) > 0.9 ? bulge : ahead;
        const near = p => { const d = depth(p); return d < behind && d > -front; };
        // as weights of the three corners, so that the rest can be read back off them
        let rest = [[[1, 0, 0], [0, 1, 0], [0, 0, 1]]], gone = false;
        const spot = w => [0, 1, 2].map(k => w[0] * q[0][k] + w[1] * q[1][k] + w[2] * q[2][k]);
        for (const shape of shapes) {
          const next = [];
          for (const piece of rest) {
            let inside = piece;
            const off = [];
            for (let i = 0; i < shape.length && inside.length; i++) {
              const a = shape[i], b = shape[(i + 1) % shape.length];
              const [left, right] = split(inside, w => turn(a, b, spot(w)) / Math.hypot(b[0] - a[0], b[1] - a[1]));
              if (right.length) off.push(right);
              inside = left;
            }
            const middle = inside.length ? [0, 1, 2].map(k => inside.reduce((sum, w) => sum + w[k], 0) / inside.length) : null;
            if (middle && [...inside, middle].every(w => near(spot(w)))) { next.push(...off); gone = true; }
            else next.push(piece);
          }
          rest = next;
        }
        if (!gone) { kept.push(...corners); continue; }
        cut++;
        const old = (from, width, w) => Array.from({ length: width }, (_, k) => w.reduce((sum, value, c) => sum + value * from[width * corners[c] + k], 0));
        for (const piece of rest) {
          const base = this.position.length / 3;
          // the edge left round the pane is kept where it was cut: simplifying would eat into it and open a slit
          for (const w of piece) {
            this.fixed.add(this.position.length / 3);
            this.position.push(...old(this.position, 3, w));
            this.normal.push(...unit(old(this.normal, 3, w)));
            if (this.uv) this.uv.push(...old(this.uv, 2, w));
          }
          for (let i = 2; i < piece.length; i++) kept.push(base, base + i - 1, base + i);
        }
      }
      this.index = kept;
    }
    return cut;
  }

  /** How far out the body is at (x, y) on `side` (+1 left, -1 right). */
  flank(x, y, side) {
    let best = -Infinity;
    const { index } = this, p = [x, y];
    for (let t = 0; t < index.length; t += 3) {
      const [a, b, c] = [this.at(index[t]), this.at(index[t + 1]), this.at(index[t + 2])], all = turn(a, b, c);
      if (Math.abs(all) < 1e-6) continue;
      const s = turn(a, p, c) / all, r = turn(a, b, p) / all;
      if (s >= 0 && r >= 0 && s + r <= 1) best = Math.max(best, side * (a[2] + s * (b[2] - a[2]) + r * (c[2] - a[2])));
    }
    return side * best;
  }

  /** Panes (three.js geometries in model space) as triangles in these units. */
  facesOf(panes) {
    const { translation = [0, 0, 0], scale = [1, 1, 1] } = this.node, origin = [this.low[0], this.low[1], this.middle];
    return panes.flatMap(({ attributes: { position }, index }) => Array.from({ length: index.count }, (_, i) => {
      const v = index.getX(i);
      return [position.getX(v), position.getY(v), position.getZ(v)].map((p, k) => 1000 * ((p - translation[k]) / scale[k] - origin[k]) / this.size);
    }));
  }

  /**
   * How many of `views` from all round, above and below, with the windows shut, see each triangle:
   * its face (`seen`) and its back (`seenBack`). One is seen unless its corners and middles stay
   * more than `slack` behind something; a back is not when a face lies in the same place.
   */
  look(panes, slack = 2.5, views = 240, lowest = -1) {
    const corners = [...this.index.map(v => this.at(v)), ...this.facesOf(panes)], own = this.index.length / 3;
    const seen = new Uint8Array(own), seenBack = new Uint8Array(own);
    const span = 1300, wide = 1300, depth = new Float32Array(wide * wide), good = new Float32Array(wide * wide);
    const middle = [500, (this.high[1] - this.low[1]) * 500 / this.size, 0];
    const flat = new Float32Array(corners.length * 3);
    for (let view = 0; view < views; view++) {
      // `lowest`: the lowest a look comes from (-1 straight up from under the floor)
      const up = 1 - (1 - lowest) * (view + 0.5) / views, round = view * 2.399963, level = Math.sqrt(1 - up * up);
      const f = [level * Math.cos(round), up, level * Math.sin(round)], r = unit(cross([0, 1, 0], f)), u = cross(f, r);
      corners.forEach((p, i) => {
        const q = sub(p, middle);
        flat[3 * i] = (dot(q, r) / span + 0.5) * wide;
        flat[3 * i + 1] = (dot(q, u) / span + 0.5) * wide;
        flat[3 * i + 2] = dot(q, f);
      });
      depth.fill(-1e9);
      good.fill(-1e9);
      for (let i = 0; i < flat.length; i += 9) {
        const [ax, ay, az, bx, by, bz, cx, cy, cz] = flat.subarray(i, i + 9), all = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
        if (Math.abs(all) < 1e-6) continue;
        const y1 = Math.ceil(Math.max(ay, by, cy)), x1 = Math.ceil(Math.max(ax, bx, cx));
        for (let y = Math.floor(Math.min(ay, by, cy)); y <= y1; y++) for (let x = Math.floor(Math.min(ax, bx, cx)); x <= x1; x++) {
          const px = x + 0.5 - ax, py = y + 0.5 - ay;
          const s = (px * (cy - ay) - py * (cx - ax)) / all, t = ((bx - ax) * py - (by - ay) * px) / all;
          if (s < 0 || t < 0 || s + t > 1) continue;
          const z = az + s * (bz - az) + t * (cz - az), at = y * wide + x;
          if (z > depth[at]) depth[at] = z;
          if (all > 0 && z > good[at]) good[at] = z;
        }
      }
      for (let t = 0; t < own; t++) {
        const [ax, ay, az, bx, by, bz, cx, cy, cz] = flat.subarray(9 * t, 9 * t + 9);
        const back = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax) < 0;
        const open = (x, y, z) => {
          const at = Math.floor(y) * wide + Math.floor(x);
          return z > depth[at] - slack && (!back || z > good[at] + 1);
        };
        let found = open(ax, ay, az) || open(bx, by, bz) || open(cx, cy, cz);
        // points over the triangle, closer together the bigger it is
        const n = Math.min(24, 2 + Math.ceil(Math.max(Math.hypot(bx - ax, by - ay), Math.hypot(cx - ax, cy - ay), Math.hypot(cx - bx, cy - by)) / 8));
        for (let i = 0; i <= n && !found; i++) for (let j = 0; j <= n - i && !found; j++) {
          const s = i / n, k = j / n;
          found = open(ax + s * (bx - ax) + k * (cx - ax), ay + s * (by - ay) + k * (cy - ay), az + s * (bz - az) + k * (cz - az));
        }
        if (found) (back ? seenBack : seen)[t] = (back ? seenBack : seen)[t] + 1;
      }
    }
    return { seen, seenBack };
  }

  /**
   * Whether a triangle lies in a wheel arch: round the wheel no further than half its radius past the
   * tyre, from a little inside the tyre's inner face out past its outer one.
   */
  inArches(reach = 1.5) {
    const wheels = this.wheels(), { index } = this;
    const near = ([x, y, z]) => wheels.some(({ x: wx, y: wy, r, face }) => {
      const side = Math.sign(face);
      return Math.hypot(x - wx, y - wy) < reach * r && (z - face) * side < 0.3 * r && (face - z) * side < 1.3 * r;
    });
    return t => near(this.at(index[3 * t])) && near(this.at(index[3 * t + 1])) && near(this.at(index[3 * t + 2]));
  }

  /**
   * The arches' outline kept as the scan drew it: the corners round each arch's outer lip are left
   * alone by simplify, which would cut the curve into a few straight pieces. Returns how many.
   */
  lockArches() {
    const wheels = this.wheels(), count = this.position.length / 3;
    let locked = 0;
    for (let v = 0; v < count; v++) {
      const [x, y, z] = this.at(v);
      if (wheels.some(({ x: wx, y: wy, r, face }) => {
        const d = Math.hypot(x - wx, y - wy), depth = (face - z) * Math.sign(face);
        return d > 0.9 * r && d < 1.35 * r && depth > -0.35 * r && depth < 0.35 * r;
      }) && !this.fixed.has(v)) { this.fixed.add(v); locked++; }
    }
    return locked;
  }

  /**
   * Drops what nobody can see from outside: seats, the steering wheel, the inner walls. The scans'
   * walls are often two skins in one place, some inside out: an inside-out one with a good one by
   * it goes too.
   */
  dropHidden(panes, lowest = -1) {
    const { seen, seenBack } = this.look(panes, 2.5, 240, lowest), arch = this.inArches();
    // (the wheel arches are seen past the tyres, which the looks leave out: the body's liners there stay
    // whole, never torn; loose parts by the wheels still go by what is seen of them)
    const shown = t => seen[t] + seenBack[t] > 2;
    // A part on its own (a pipe, a frame, a seat) goes whole or stays whole: cut by what is seen of
    // it, it is left torn. Only the body, one piece with its inner walls, is cut triangle by triangle.
    const keep = new Uint8Array(this.index.length / 3);
    for (const { triangles } of this.pieces()) {
      if (triangles.size > PART) { for (const t of triangles) keep[t] = shown(t) || arch(t) ? 1 : 0; continue; }
      let visible = 0;
      for (const t of triangles) if (shown(t)) visible++;
      if (visible > Math.max(2, 0.04 * triangles.size)) for (const t of triangles) keep[t] = 1;
    }
    return this.filter((a, b, c, t) => keep[t] === 1);
  }

  /**
   * Turns the right way round the triangles seen more from behind. For the very end: turned ones
   * part from their neighbours, and the simplifier stops at such seams.
   */
  faceOut(panes) {
    const { seen, seenBack } = this.look(panes);
    this.index = this.index.map((v, i, all) => {
      const t = Math.floor(i / 3), k = i % 3;
      return seenBack[t] > seen[t] && k ? all[3 * t + 3 - k] : v;
    });
    this.straightenNormals();
  }

  /** The corners as the file keeps them. */
  raw() { return this.position.map((v, i) => v * this.size / 1000 + (i % 3 === 2 ? this.middle : this.low[i % 3])); }

  /** Takes the shape of another body of the same car. */
  take({ position, normal, uv, index, glb }) {
    if (!uv && this.uv) this.dropPicture();
    // a repair may have moved the wheels
    const { extras } = glb.json.scenes[0];
    if (extras) this.glb.json.scenes[0].extras = structuredClone(extras);
    Object.assign(this, { position: [...position], normal: [...normal], uv: uv && [...uv], index: [...index] });
  }

  /** A corner whose slope looks into the wall it belongs to, or along it, takes the wall's own. */
  straightenNormals() {
    for (let t = 0; t < this.index.length; t += 3) {
      const corners = this.index.slice(t, t + 3), [a, b, c] = corners.map(v => this.at(v)), area = cross(sub(b, a), sub(c, a));
      if (Math.hypot(...area) < 1e-6) continue;
      const face = unit(area);
      corners.forEach((v, k) => {
        if (dot(unit(this.normal.slice(3 * v, 3 * v + 3)), face) > 0.2) return;
        // a corner of its own: its neighbours may be right
        this.index[t + k] = this.position.length / 3;
        this.position.push(...this.at(v));
        this.normal.push(...face);
        if (this.uv) this.uv.push(...this.uv.slice(2 * v, 2 * v + 2));
        if (this.fixed.has(v)) this.fixed.add(this.index[t + k]);
      });
    }
  }

  /**
   * Fewer triangles: down to `target`, as long as nothing moves more than `error` thousandths
   * of the car's length. Flat panels go first, round edges last. `prune`: scraps smaller than `error` go.
   */
  simplify(target, error, prune = false) {
    if (this.index.length / 3 <= target) return;
    // corners alike in place, slope and picture become one
    const width = this.uv ? 5 : 3, weights = [0.05, 0.05, 0.05, 0.4, 0.4].slice(0, width);
    const ids = new Map(), from = [], index = new Uint32Array(this.index.map((v) => {
      const uv = this.uv ? this.uv.slice(2 * v, 2 * v + 2).map(p => Math.round(p * 16384)) : '';
      const key = [this.at(v).map(p => Math.round(p * 100)), this.normal.slice(3 * v, 3 * v + 3).map(p => Math.round(p * 40)), uv].join();
      if (!ids.has(key)) { ids.set(key, ids.size); from.push(v); }
      return ids.get(key);
    }));
    const position = new Float32Array(from.flatMap(v => this.at(v).map(p => Math.fround(Math.round(p * 100) / 100000))));
    const attributes = new Float32Array(from.flatMap(v => [...this.normal.slice(3 * v, 3 * v + 3), ...(this.uv?.slice(2 * v, 2 * v + 2) ?? [])]));
    const low = [0, 1, 2].map(k => from.reduce((best, v) => Math.min(best, this.at(v)[k]), Infinity));
    const high = [0, 1, 2].map(k => from.reduce((best, v) => Math.max(best, this.at(v)[k]), -Infinity));
    // the car is fitted by its box: the corners that make it stay
    const locked = new Uint8Array(from.map(v => this.fixed.has(v) || this.at(v).some((p, k) => p === low[k] || p === high[k]) ? 1 : 0));
    const [out] = MeshoptSimplifier.simplifyWithAttributes(index, position, 3, attributes, width, weights, locked, 3 * target, (this.uv ? 3 : 1) * error / 1000, prune ? ['ErrorAbsolute', 'Prune'] : ['ErrorAbsolute']);
    this.index = Array.from(out, v => from[v]);
  }

  /**
   * One corner for each place and each smooth stretch of surface round it: the triangles meeting
   * there are gathered by their slope, apart only where the surface folds by more than `crease`
   * degrees, and each gathering gets the mean of its faces' slopes. Shades smooth on the rounds,
   * keeps the folds sharp, and carries about half the corners of a corner per triangle.
   */
  weld(crease = 50) {
    const limit = Math.cos(crease * Math.PI / 180), places = new Map(), { index } = this;
    for (let t = 0; t < index.length; t += 3) {
      const [a, b, c] = [0, 1, 2].map(k => this.at(index[t + k])), area = cross(sub(b, a), sub(c, a));
      const face = unit(area), size = Math.hypot(...area);
      for (let k = 0; k < 3; k++) {
        const v = index[t + k];
        const key = this.at(v).map(p => Math.round(p * 100)).join() + (this.uv ? ':' + this.uv.slice(2 * v, 2 * v + 2).map(p => Math.round(p * 16384)) : '');
        const groups = places.get(key) ?? [];
        places.set(key, groups);
        let group = groups.find(g => dot(unit(g.sum), face) > limit);
        if (!group) groups.push(group = { v, sum: [0, 0, 0], corners: [] });
        face.forEach((n, m) => { group.sum[m] += n * (size || 1e-9); });
        group.corners.push(t + k);
      }
    }
    const position = [], normal = [], uv = this.uv ? [] : null, fixed = new Set();
    for (const groups of places.values()) for (const { v, sum, corners } of groups) {
      const id = position.length / 3;
      position.push(...this.at(v));
      normal.push(...unit(sum));
      if (uv) uv.push(...this.uv.slice(2 * v, 2 * v + 2));
      if (this.fixed.has(v)) fixed.add(id);
      for (const corner of corners) index[corner] = id;
    }
    Object.assign(this, { position, normal, uv, fixed });
    this.filter((a, b, c, t) => index[3 * t] !== index[3 * t + 1] && index[3 * t + 1] !== index[3 * t + 2] && index[3 * t + 2] !== index[3 * t]);
  }

  /** Writes the body back, with its other files' data as they were. */
  write(file, { keepNormals = false } = {}) {
    if (!keepNormals) this.weld(this.crease ?? 50);
    const { glb, size } = this, swaps = new Map(), { attributes } = this.primitive;
    if (keepNormals) {
      // Check in output precision. Coincident corners in the original scan
      // and cuts through an existing corner can both leave zero-area faces.
      const packed = this.position.map((v, i) => Math.fround(v * size / 1000 +
        (i % 3 === 2 ? this.middle : this.low[i % 3])));
      const point = i => packed.slice(3*i, 3*i+3);
      this.filter((_a, _b, _c, t) => {
        const ids = this.index.slice(3*t, 3*t+3);
        const [a,b,c] = ids.map(point), n = cross(sub(b,a), sub(c,a));
        if (!dot(n,n)) return false;
        for (const i of ids) {
          const v = this.normal.slice(3*i, 3*i+3);
          if (!dot(v,v)) this.normal.splice(3*i, 3, ...unit(n));
        }
        return true;
      });
    }
    const used = new Map(), index = [];
    for (const v of this.index) {
      if (!used.has(v)) used.set(v, used.size);
      index.push(used.get(v));
    }
    const pick = (from, width) => [...used.keys()].flatMap(v => from.slice(v * width, v * width + width));
    const position = pick(this.position, 3).map((v, i) => v * size / 1000 + (i % 3 === 2 ? this.middle : this.low[i % 3]));
    const limit = pick => [0, 1, 2].map(k => Math.fround(position.reduce((best, v, i) => i % 3 === k ? pick(best, v) : best, pick === Math.min ? Infinity : -Infinity)));
    attributes.POSITION = pushAccessor(glb, swaps, position, 3, Float32Array, 1, { componentType: 5126, type: 'VEC3', min: limit(Math.min), max: limit(Math.max) });
    attributes.NORMAL = pushAccessor(glb, swaps, pick(this.normal, 3), 3, Int8Array, 127, { componentType: 5120, type: 'VEC3', normalized: true });
    if (this.uv) attributes.TEXCOORD_0 = pushAccessor(glb, swaps, pick(this.uv, 2), 2, Uint16Array, 65535, { componentType: 5123, type: 'VEC2', normalized: true });
    this.primitive.indices = pushAccessor(glb, swaps, index, 1, Uint32Array, 1, { componentType: 5125, type: 'SCALAR' });
    writeGlb(file, glb, swaps);
  }
}

/** A disc facing the nose, for an emblem or a lamp. */
export const button = (x, y, z, radius, depth, sides = 20) =>
  new THREE.SphereGeometry(radius, sides, 6, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, depth / radius, 1).rotateZ(Math.PI / 2).translate(x, y, z);

/** Gaussian elimination for a small square system. */
function solve(A, B) {
  const n = B.length, M = A.map((row, i) => [...row, B[i]]);
  for (let c = 0; c < n; c++) {
    let pivot = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[pivot][c])) pivot = r;
    [M[c], M[pivot]] = [M[pivot], M[c]];
    if (Math.abs(M[c][c]) < 1e-12) continue;
    for (let r = 0; r < n; r++) if (r !== c) { const k = M[r][c] / M[c][c]; for (let j = c; j <= n; j++) M[r][j] -= k * M[c][j]; }
  }
  return M.map((row, i) => Math.abs(row[i]) < 1e-12 ? 0 : row[n] / row[i]);
}
