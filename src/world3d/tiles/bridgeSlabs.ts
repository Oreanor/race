// Bridges from their outlines: OSM's man_made=bridge, which the tiles carry as transportation
// polygons of class "bridge". A bridge is one slab over its whole outline (carriageways,
// pavements, the median between them), not a strip under each road line with daylight between:
// parapets along its two long sides only, piers across its whole width, and the structure that
// carries it guessed from how far it spans (piers, stone arches, a steel arch, stays from pylons,
// cables between towers). The tiles say nothing of the kind of a bridge; the guess is seeded by
// the outline's id, so every tile and every player builds the same one.
//
// Heights come from the road plan: the decks of the bridge's own roads inside the outline. The
// slab between them is laid by weighting those decks by nearness, so it meets each road exactly
// on its axis. Everything above or below the slab (piers, arches, pylons, cables) is placed in
// the bridge's own frame (u along it, v across) from the outline alone, and stands on the deck's
// height where it is, so the pieces built by two tiles meet at their seam.

import earcut from 'earcut';
import { classifyRings, type VectorTile } from '@mapbox/vector-tile';
import { clipHalf } from './groundVector.ts';
import type { RoadDeck as Deck } from './roadNetwork.ts';

type Pt = [number, number];
type RGB = [number, number, number];
/** x, z (tile-local mercator), ground (m, scaled with the relief), y (m on top of it) */
type Corner = [number, number, number, number];
type Layer = VectorTile['layers'][string];

/** What the slab is drawn into: RoadBuilder's level faces and collision solids. */
export interface StructureBuilder {
  quad(corners: Corner[], rgb: RGB, facing?: 'up' | 'down'): void;
  triangle(corners: Corner[], rgb: RGB, facing?: 'up' | 'down'): void;
  bridgeSolids: number[];
  captureSurface: boolean;
}

/** One piece of a bridge outline: a tile's own, or a neighbour's carried into our frame. */
export type BridgeOutline = { id: number; layer: number; ring: Pt[]; own: boolean };

/** A deck of the road plan and what its way is. */
export type PlanDeck = { deck: Deck; bridge: boolean; level: number; rail: boolean; foot: boolean };

export type SlabWorld = {
  span: number;
  toMerc: number;
  groundAt: (x: number, z: number) => number;
  waterAt: (x: number, z: number) => number | null;
  /** a pier here would stand on a road or a track on the ground, or in a lower deck */
  pierBlocked: (x: number, z: number, h: number) => boolean;
  /**
   * Another deck carries on here at about this height: a parapet opens onto it. The pieces
   * `skip` takes (by their two ends) are left out.
   */
  deckAt: (x: number, z: number, h: number, skip?: (a: Pt, b: Pt) => boolean) => boolean;
};

/** True where a deck at height h lies on one of the slabs (its own parapets and piers are the slab's). */
export type SlabCover = (x: number, z: number, h: number) => boolean;

export type BridgeKind = 'beam' | 'stoneArch' | 'steelArch' | 'cable' | 'suspension';

/** Read the bridge outlines of a transportation layer, scaled and shifted into our tile frame. */
export function readBridgeOutlines(layer: Layer | undefined, scale: number, shift: Pt, own: boolean, out: BridgeOutline[]) {
  if (!layer) return;
  for (let i = 0; i < layer.length; i++) {
    const feature = layer.feature(i), p = feature.properties;
    if (feature.type !== 3 || p.class !== 'bridge') continue;
    for (const polygon of classifyRings(feature.loadGeometry())) {
      const ring = polygon[0].map(({ x, y }) => [x * scale + shift[0], y * scale + shift[1]] as Pt);
      const first = ring[0], last = ring[ring.length - 1];
      if (ring.length > 1 && first[0] === last[0] && first[1] === last[1]) ring.pop();
      if (ring.length < 3) continue;
      out.push({ id: feature.id == null ? -1 - i : Number(feature.id), layer: Number(p.layer ?? 1) || 1, ring, own });
    }
  }
}

// ---- look ------------------------------------------------------------------------

const hex = (color: string): RGB => {
  const v = Number.parseInt(color.slice(1), 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
};
const CONCRETE = hex('#8c8880');
const CAP = hex('#aaa59c');
const UNDERSIDE = hex('#4c4a46');
/** the slab's top where no road ribbon lies on it: the pavements, the median */
const PAVEMENT = hex('#b9b5ad');
const STONE = hex('#b2a489');
const STONE_DARK = hex('#968a73');
const STONE_SOFFIT = hex('#7d735f');
const PYLON = hex('#c9c5bc');
const STAY = hex('#e4e4de');
const STEEL = ['#b4462f', '#5d6d7c', '#e2e0da', '#4d6b58', '#8a8f96'].map(hex);

const shade = (rgb: RGB, f: number): RGB => [rgb[0] * f, rgb[1] * f, rgb[2] * f];
/** a wall facing (nx, nz) in the sun's usual light (as worldTile's walls) */
const lit = (nx: number, nz: number) => 0.7 + 0.2 * (nx * 0.6 + nz * 0.8);

/** the slab's top over the deck's height (under every road ribbon on it: those lie at 0.13 and more) */
const TOP = 0.1;
const SLAB = 0.9;
const PARAPET = 0.95;
/** a deck within this (m) of the slab's height lies on it */
const ON_SLAB = 1.5;
/** room (m) kept under the slab over a road beneath, the girder's depth giving way */
const HEADROOM = 4.8;

// ---- geometry ----------------------------------------------------------------------

function inRing(ring: Pt[], x: number, z: number) {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j];
    if ((a[1] > z) !== (b[1] > z) && x < (b[0] - a[0]) * (z - a[1]) / (b[1] - a[1]) + a[0]) hit = !hit;
  }
  return hit;
}

function ringArea(ring: Pt[]) {
  let s = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    s += a[0] * b[1] - b[0] * a[1];
  }
  return s / 2;
}

/** murmur3's finaliser: neighbouring ids (OSM numbers them in runs) to unrelated seeds */
function mix(h: number) {
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

/** a small deterministic generator (mulberry32), seeded from an id of up to 53 bits */
function random(id: number) {
  let s = mix((id >>> 0) ^ mix(Math.floor(id / 4294967296) + 0x9e3779b9));
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(rand: () => number, options: [T, number][]): T {
  const total = options.reduce((s, [, w]) => s + w, 0);
  let r = rand() * total;
  for (const [value, w] of options) { if ((r -= w) < 0) return value; }
  return options[options.length - 1][0];
}

/** An outline's extent across its axis at u (from c along a, across n): [v min, v max], or null past its ends. */
function across(rings: Pt[][], a: Pt, n: Pt, c: Pt, u: number): [number, number] | null {
  const ox = c[0] + a[0] * u, oz = c[1] + a[1] * u;
  let lo = Infinity, hi = -Infinity;
  for (const r of rings) for (let i = 0; i < r.length; i++) {
    const p = r[i], q = r[(i + 1) % r.length];
    const dp = (p[0] - ox) * a[0] + (p[1] - oz) * a[1], dq = (q[0] - ox) * a[0] + (q[1] - oz) * a[1];
    if ((dp >= 0) === (dq >= 0)) continue;
    const t = dp / (dp - dq);
    const v = (p[0] + (q[0] - p[0]) * t - c[0]) * n[0] + (p[1] + (q[1] - p[1]) * t - c[1]) * n[1];
    lo = Math.min(lo, v); hi = Math.max(hi, v);
  }
  return lo <= hi ? [lo, hi] : null;
}

// ---- a bridge ------------------------------------------------------------------------

type Bridge = {
  id: number;
  rings: Pt[][];
  own: Pt[][];
  box: [number, number, number, number];
  /** along (a) and across (n) the bridge, from the outline's centre c */
  a: Pt; n: Pt; c: Pt;
  u0: number; u1: number;
  /** the deck of its roads: x, z → height */
  H: (x: number, z: number) => number;
  kind: BridgeKind;
  /** the girder's depth under the deck where nothing below asks for less (m) */
  girder: number;
  /** the longest stretch over water, [w0, w1] in u (or null) */
  wet: [number, number] | null;
  rand: () => number;
  /** structure colours */
  face: RGB; steel: RGB;
};

/**
 * Lay the slabs of the bridges with an outline in this tile, and the structure that carries
 * them. Returns the test for the decks that now lie on a slab (they keep their ribbons, but
 * their own parapets, slab edges and piers go).
 */
export function buildBridgeSlabs(b: StructureBuilder, outlines: BridgeOutline[], decks: PlanDeck[], w: SlabWorld): SlabCover {
  const groups = new Map<number, BridgeOutline[]>();
  for (const o of outlines) {
    const list = groups.get(o.id);
    if (list) list.push(o); else groups.set(o.id, [o]);
  }
  const bridges: Bridge[] = [];
  for (const [id, group] of groups) {
    if (!group.some((o) => o.own)) continue;
    const bridge = analyse(id, group, decks, w);
    if (bridge) bridges.push(bridge);
  }
  for (const bridge of bridges) new Builder(b, bridge, w).build();
  if (!bridges.length) return () => false;
  return (x, z, h) => bridges.some((br) => x >= br.box[0] && x <= br.box[2] && z >= br.box[1] && z <= br.box[3]
    && br.rings.some((r) => inRing(r, x, z)) && Math.abs(br.H(x, z) - h) < ON_SLAB);
}

function analyse(id: number, group: BridgeOutline[], decks: PlanDeck[], w: SlabWorld): Bridge | null {
  const M = w.toMerc;
  const rings = group.map((o) => o.ring);
  const box: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const r of rings) for (const [x, z] of r) { box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], z); box[2] = Math.max(box[2], x); box[3] = Math.max(box[3], z); }
  const inside = (x: number, z: number) => x >= box[0] && x <= box[2] && z >= box[1] && z <= box[3] && rings.some((r) => inRing(r, x, z));

  // the bridge's own decks inside the outline, by level (its layer's, or the one with most road on it)
  // (walks are kept apart: a promenade over the roadway, as on the Brooklyn Bridge, keeps its own deck)
  type Members = { segs: number[]; walks: number[]; length: number; road: boolean; rail: boolean; foot: boolean; dir: Pt };
  const byLevel = new Map<number, Members>();
  for (const d of decks) {
    if (!d.bridge) continue;
    const { pts, h } = d.deck;
    for (let i = 1; i < pts.length; i++) {
      const [ax, az] = pts[i - 1], [bx, bz] = pts[i];
      if (!inside((ax + bx) / 2, (az + bz) / 2)) continue;
      let m = byLevel.get(d.level);
      if (!m) { m = { segs: [], walks: [], length: 0, road: false, rail: false, foot: true, dir: [0, 0] }; byLevel.set(d.level, m); }
      const len = Math.hypot(bx - ax, bz - az);
      (d.foot && !d.rail ? m.walks : m.segs).push(ax, az, bx, bz, h[i - 1], h[i]);
      m.length += len;
      if (d.rail) m.rail = true; else m.road = true;
      if (!d.rail && !d.foot) m.foot = false;
      // the direction as a doubled angle: a road drawn either way round counts the same
      const t = Math.atan2(bz - az, bx - ax) * 2;
      m.dir[0] += Math.cos(t) * len; m.dir[1] += Math.sin(t) * len;
    }
  }
  const layer = group[0].layer;
  let members = byLevel.get(layer);
  if (!members) for (const m of byLevel.values()) if (!members || m.length > members.length) members = m;
  // a railway alone keeps its own deck and truss
  if (!members || !members.road) return null;
  const segs = Float64Array.from(members.segs.length ? members.segs : members.walks);
  const count = segs.length / 6;

  // the axis: the outline's long direction (the roads' where the outline is about as wide as long)
  let cx = 0, cz = 0, n = 0;
  for (const r of rings) for (const [x, z] of r) { cx += x; cz += z; n++; }
  cx /= n; cz /= n;
  let sxx = 0, sxz = 0, szz = 0;
  for (const r of rings) for (const [x, z] of r) { sxx += (x - cx) ** 2; sxz += (x - cx) * (z - cz); szz += (z - cz) ** 2; }
  const half = (sxx - szz) / 2, root = Math.hypot(half, sxz), l1 = (sxx + szz) / 2 + root, l2 = (sxx + szz) / 2 - root;
  let angle = 0.5 * Math.atan2(2 * sxz, sxx - szz);
  if (l2 > l1 * 0.25) angle = 0.5 * Math.atan2(members.dir[1], members.dir[0]);
  let a: Pt = [Math.cos(angle), Math.sin(angle)];
  if (a[0] < -1e-6 || (Math.abs(a[0]) <= 1e-6 && a[1] < 0)) a = [-a[0], -a[1]];
  const nrm: Pt = [-a[1], a[0]];
  const c: Pt = [cx, cz];
  let u0 = Infinity, u1 = -Infinity;
  for (const r of rings) for (const [x, z] of r) { const u = (x - cx) * a[0] + (z - cz) * a[1]; u0 = Math.min(u0, u); u1 = Math.max(u1, u); }

  // the deck: the roads' heights weighted by nearness (exact on each road's axis)
  const H = (x: number, z: number) => {
    let sw = 0, sh = 0;
    for (let s = 0; s < count; s++) {
      const o = s * 6, ax = segs[o], az = segs[o + 1], dx = segs[o + 2] - ax, dz = segs[o + 3] - az;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
      const d2 = ((x - ax - t * dx) ** 2 + (z - az - t * dz) ** 2) / (M * M);
      const wgt = 1 / (d2 + 0.3) ** 2;
      sw += wgt; sh += wgt * (segs[o + 4] + (segs[o + 5] - segs[o + 4]) * t);
    }
    return sh / sw;
  };

  // two storeys (a deck over a deck in one outline): left as it was. Ramps that part from the
  // deck at other heights near its ends do not count, nor do a few stray sections.
  const step = 8 * M;
  let sections = 0, stacked = 0;
  for (let u = u0; u <= u1; u += step) {
    let lo = Infinity, hi = -Infinity;
    const px = cx + a[0] * u, pz = cz + a[1] * u;
    for (let s = 0; s < count; s++) {
      const o = s * 6, ax = segs[o], az = segs[o + 1], dx = segs[o + 2] - ax, dz = segs[o + 3] - az;
      const len2 = dx * dx + dz * dz || 1;
      // where this piece crosses the bridge's cross-section at u
      const along = (ax - px) * a[0] + (az - pz) * a[1], alongB = along + dx * a[0] + dz * a[1];
      if ((along > 0) === (alongB > 0)) continue;
      const t = along / (along - alongB);
      if (t < 0 || t > 1 || len2 < 1e-12) continue;
      const hh = segs[o + 4] + (segs[o + 5] - segs[o + 4]) * t;
      lo = Math.min(lo, hh); hi = Math.max(hi, hh);
    }
    sections++;
    if (hi - lo > 3) stacked++;
  }
  if (stacked > sections * 0.25) return null;

  // along the middle: how high it stands, and over how much water
  const sample = 4 * M;
  let high = 0, run0: number | null = null, best: [number, number] | null = null;
  for (let k = 0, u = u0; u <= u1 + 1e-9; k++, u = u0 + k * sample) {
    // down the middle of the outline (a bridge on a curve leaves a straight line through it)
    const ext = across(rings, a, nrm, c, u), v = ext ? (ext[0] + ext[1]) / 2 : 0;
    const x = cx + a[0] * u + nrm[0] * v, z = cz + a[1] * u + nrm[1] * v;
    const h = H(x, z), g = w.groundAt(x, z), water = w.waterAt(x, z);
    high = Math.max(high, h - g);
    const wet = water != null;
    if (wet && run0 == null) run0 = u;
    if ((!wet || u + sample > u1) && run0 != null) {
      const end = wet ? u : u - sample;
      if (end > run0 && (!best || end - run0 > best[1] - best[0])) best = [run0, end];
      run0 = null;
    }
  }
  if (high < 1.5) return null;

  // the guess: by how far it spans water, seeded by the outline's id
  const rand = random(id);
  const L = (u1 - u0) / M, W = best ? (best[1] - best[0]) / M : 0;
  let kind: BridgeKind = 'beam';
  // (trains go over girders and arches; over a strait they hang too, as on the Manhattan Bridge)
  if (W < 25 || L < 45) kind = 'beam';
  else if (members.rail && W < 380) kind = W >= 60 ? pick(rand, [['beam', 65], ['steelArch', 35]]) : 'beam';
  else if (members.rail) kind = 'suspension';
  else if (members.foot) kind = W < 200 ? pick(rand, [['beam', 4], ['steelArch', 3], ['cable', 3]]) : pick(rand, [['cable', 5], ['suspension', 3], ['beam', 2]]);
  // (a girder does not span the width of a strait)
  else if (W >= 600) kind = pick(rand, [['suspension', 60], ['cable', 40]]);
  else if (W >= 380) kind = pick(rand, [['suspension', 50], ['cable', 40], ['steelArch', 10]]);
  else if (W >= 170) kind = pick(rand, [['cable', 30], ['suspension', 15], ['steelArch', 25], ['beam', 30]]);
  else if (W >= 60) kind = pick(rand, [['stoneArch', 30], ['steelArch', 25], ['cable', 10], ['beam', 35]]);
  else kind = pick(rand, [['stoneArch', 45], ['beam', 40], ['steelArch', 15]]);
  const girder = kind === 'beam' ? 1.3 + Math.min(1.3, W / 120) : kind === 'stoneArch' ? SLAB : kind === 'suspension' ? 2.4 : 1.8;
  const steel = STEEL[Math.floor(rand() * STEEL.length)];
  return {
    id, rings, own: group.filter((o) => o.own).map((o) => o.ring), box, a, n: nrm, c, u0, u1, H, kind, girder,
    wet: best && W >= 25 ? best : null, rand, face: kind === 'stoneArch' ? STONE : CONCRETE, steel,
  };
}

class Builder {
  private M: number;
  private b: StructureBuilder;
  private br: Bridge;
  private w: SlabWorld;
  constructor(b: StructureBuilder, br: Bridge, w: SlabWorld) { this.b = b; this.br = br; this.w = w; this.M = w.toMerc; }

  private at(u: number, v: number): Pt {
    const { a, n, c } = this.br;
    return [c[0] + a[0] * u + n[0] * v, c[1] + a[1] * u + n[1] * v];
  }
  private uOf(x: number, z: number) { const { a, c } = this.br; return (x - c[0]) * a[0] + (z - c[1]) * a[1]; }
  private vOf(x: number, z: number) { const { n, c } = this.br; return (x - c[0]) * n[0] + (z - c[1]) * n[1]; }
  private own(x: number, z: number) { return x >= 0 && z >= 0 && x < this.w.span && z < this.w.span; }
  /** a deck piece with both ends on the bridge: one of its own roads (drawn a little wider than the outline), not one leaving it */
  private within = (p: Pt, q: Pt) => this.br.rings.some((r) => inRing(r, p[0], p[1])) && this.br.rings.some((r) => inRing(r, q[0], q[1]));

  /** the outline's extent across at u: [v min, v max], or null past its ends */
  private across(u: number) { return across(this.br.rings, this.br.a, this.br.n, this.br.c, u); }

  /** the girder's depth here: its own, less over a road beneath (never less than a plain slab) */
  private depth(x: number, z: number, h: number) {
    return Math.max(SLAB, Math.min(this.br.girder, h - this.w.groundAt(x, z) - HEADROOM));
  }

  build() {
    this.slab();
    this.edges();
    switch (this.br.kind) {
      case 'stoneArch': this.stoneArches(); break;
      case 'steelArch': this.steelArch(); break;
      case 'cable': this.cableStayed(); break;
      case 'suspension': this.suspension(); break;
      default: this.piers([]);
    }
  }

  // ---- the slab ---------------------------------------------------------------------

  /** the tile's own part of the outline, cut into small cells (the deck bends between them) and laid top and bottom */
  private slab() {
    const { a, n, c, H } = this.br, M = this.M, span = this.w.span;
    const ca = c[0] * a[0] + c[1] * a[1], cn = c[0] * n[0] + c[1] * n[1];
    const du = 8 * M, dv = 6 * M;
    const solids = this.b.bridgeSolids;
    for (let ring of this.br.own) {
      ring = clipHalf(clipHalf(clipHalf(clipHalf(ring, 1, 0, 0), -1, 0, span), 0, 1, 0), 0, -1, span);
      if (ring.length < 3) continue;
      let lo = Infinity, hi = -Infinity, vlo = Infinity, vhi = -Infinity;
      for (const [x, z] of ring) { const u = this.uOf(x, z), v = this.vOf(x, z); lo = Math.min(lo, u); hi = Math.max(hi, u); vlo = Math.min(vlo, v); vhi = Math.max(vhi, v); }
      for (let us = Math.floor(lo / du) * du; us < hi; us += du) {
        const strip = clipHalf(clipHalf(ring, a[0], a[1], -ca - us), -a[0], -a[1], ca + us + du);
        if (strip.length < 3) continue;
        // the slab as a body for collisions, strip by strip (where it stands clear of the ground)
        let sv0 = Infinity, sv1 = -Infinity;
        for (const [x, z] of strip) { const v = this.vOf(x, z); sv0 = Math.min(sv0, v); sv1 = Math.max(sv1, v); }
        const mid = (sv0 + sv1) / 2, pa = this.at(us, mid), pb = this.at(us + du, mid);
        const ha = H(pa[0], pa[1]), hb = H(pb[0], pb[1]);
        if (Math.max(ha - this.w.groundAt(pa[0], pa[1]), hb - this.w.groundAt(pb[0], pb[1])) > 1.2) {
          const ua = Math.max(us, lo), ub = Math.min(us + du, hi);
          const q = [this.at(ua, sv0), this.at(ub, sv0), this.at(ub, sv1), this.at(ua, sv1)];
          solids.push(...q[0], ...q[1], ...q[2], ...q[3], ha - this.depth(pa[0], pa[1], ha), ha + TOP, hb - this.depth(pb[0], pb[1], hb), hb + TOP, 1);
        }
        for (let vs = Math.floor(vlo / dv) * dv; vs < vhi; vs += dv) {
          const cell = clipHalf(clipHalf(strip, n[0], n[1], -cn - vs), -n[0], -n[1], cn + vs + dv);
          if (cell.length < 3) continue;
          const flat = cell.flat();
          const tris = earcut(flat, undefined, 2);
          const hs = cell.map(([x, z]) => H(x, z));
          const ds = cell.map(([x, z], i) => this.depth(x, z, hs[i]));
          for (let t = 0; t < tris.length; t += 3) {
            const ids = [tris[t], tris[t + 1], tris[t + 2]];
            const saved = this.b.captureSurface;
            this.b.captureSurface = true;
            this.b.triangle(ids.map((i) => [cell[i][0], cell[i][1], hs[i], TOP] as Corner), PAVEMENT, 'up');
            this.b.captureSurface = saved;
            this.b.triangle(ids.map((i) => [cell[i][0], cell[i][1], hs[i], -ds[i]] as Corner), UNDERSIDE, 'down');
          }
        }
      }
    }
  }

  /** the slab's edge all round, and a parapet along its two long sides where it stands clear */
  private edges() {
    const { a, H } = this.br, M = this.M, span = this.w.span, eps = span * 1e-6;
    const onBorder = (p: Pt, q: Pt) => (Math.abs(p[0]) < eps && Math.abs(q[0]) < eps) || (Math.abs(p[0] - span) < eps && Math.abs(q[0] - span) < eps)
      || (Math.abs(p[1]) < eps && Math.abs(q[1]) < eps) || (Math.abs(p[1] - span) < eps && Math.abs(q[1] - span) < eps);
    const face = this.br.face, cap = this.br.kind === 'stoneArch' ? STONE_DARK : CAP;
    for (let ring of this.br.own) {
      ring = clipHalf(clipHalf(clipHalf(clipHalf(ring, 1, 0, 0), -1, 0, span), 0, 1, 0), 0, -1, span);
      if (ring.length < 3) continue;
      const out = ringArea(ring) > 0 ? -1 : 1;
      for (let e = 0; e < ring.length; e++) {
        const p = ring[e], q = ring[(e + 1) % ring.length];
        if (onBorder(p, q)) continue;
        const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
        if (len < 1e-9) continue;
        const ex = (q[0] - p[0]) / len, ez = (q[1] - p[1]) / len;
        // outward: right of the edge for a ring wound one way, left for the other
        const ox = ez * out, oz = -ex * out;
        const f = lit(ox, oz);
        const side = Math.abs(ex * a[0] + ez * a[1]) > 0.6;
        const pieces = Math.max(1, Math.ceil(len / (3 * M)));
        const inset = 0.3 * M;
        for (let k = 0; k < pieces; k++) {
          const p0: Pt = [p[0] + (q[0] - p[0]) * k / pieces, p[1] + (q[1] - p[1]) * k / pieces];
          const p1: Pt = [p[0] + (q[0] - p[0]) * (k + 1) / pieces, p[1] + (q[1] - p[1]) * (k + 1) / pieces];
          const h0 = H(p0[0], p0[1]), h1 = H(p1[0], p1[1]);
          const g0 = this.w.groundAt(p0[0], p0[1]), g1 = this.w.groundAt(p1[0], p1[1]);
          // low over the ground: a wall down into it (an abutment); else the girder's face
          if (h0 - g0 < 2.5 && h1 - g1 < 2.5) this.b.quad([[...p0, g0, -2.5], [...p1, g1, -2.5], [...p1, h1, TOP], [...p0, h0, TOP]], shade(face, f));
          else this.b.quad([[...p0, h0, -this.depth(p0[0], p0[1], h0)], [...p1, h1, -this.depth(p1[0], p1[1], h1)], [...p1, h1, TOP], [...p0, h0, TOP]], shade(face, f));
          if (!side || Math.max(h0 - g0, h1 - g1) < 1.2) continue;
          // a road carrying on past the side (a ramp leaving the bridge) opens the parapet; tested
          // well out, past the shoulder of a pavement drawn along the very edge
          const mx = (p0[0] + p1[0]) / 2 + ox * 2.5 * M, mz = (p0[1] + p1[1]) / 2 + oz * 2.5 * M;
          if (this.w.deckAt(mx, mz, (h0 + h1) / 2, this.within)) continue;
          const i0: Pt = [p0[0] - ox * inset, p0[1] - oz * inset], i1: Pt = [p1[0] - ox * inset, p1[1] - oz * inset];
          this.b.quad([[...p0, h0, TOP], [...p1, h1, TOP], [...p1, h1, PARAPET], [...p0, h0, PARAPET]], shade(face, f));
          this.b.quad([[...p0, h0, PARAPET], [...p1, h1, PARAPET], [...i1, h1, PARAPET], [...i0, h0, PARAPET]], cap, 'up');
          this.b.quad([[...i0, h0, PARAPET], [...i1, h1, PARAPET], [...i1, h1, TOP], [...i0, h0, TOP]], shade(face, 1.05 - f * 0.25));
          this.b.bridgeSolids.push(...p0, ...p1, ...i1, ...i0, h0 + 0.05, h0 + PARAPET, h1 + 0.05, h1 + PARAPET, 0);
        }
      }
    }
  }

  // ---- piers ------------------------------------------------------------------------

  /**
   * Piers under the slab, spaced along it, outside the `kept` stretches (where the bridge's
   * own structure carries it). Over water they are walls across the whole width with pointed
   * ends against the stream; on land walls too, or a row of columns under a beam where roads
   * run beneath.
   */
  private piers(kept: [number, number][]) {
    const { u0, u1, wet } = this.br, M = this.M;
    const spots: number[] = [];
    const land = 30 * M;
    const free = (u: number) => u > u0 + 4 * M && u < u1 - 4 * M && !kept.some(([k0, k1]) => u > k0 - 3 * M && u < k1 + 3 * M);
    if (wet) {
      const [w0, w1] = wet;
      const gap = (26 + this.br.rand() * 20) * M;
      const count = Math.max(1, Math.round((w1 - w0) / gap));
      for (let i = 0; i <= count; i++) spots.push(w0 + (w1 - w0) * i / count);
      for (let u = w0 - land; u > u0; u -= land) spots.push(u);
      for (let u = w1 + land; u < u1; u += land) spots.push(u);
    } else {
      const count = Math.max(1, Math.round((u1 - u0) / land));
      for (let i = 1; i < count; i++) spots.push(u0 + (u1 - u0) * i / count);
    }
    for (const u of spots) if (free(u)) this.pier(u, 2.2);
  }

  /** one pier at u, `thick` m along the bridge */
  private pier(u: number, thick: number, top?: (x: number, z: number, h: number) => number) {
    const { H } = this.br, M = this.M;
    const ext = this.across(u);
    if (!ext) return;
    const vm = (ext[0] + ext[1]) / 2, [cx, cz] = this.at(u, vm);
    if (!this.own(cx, cz)) return;
    const h = H(cx, cz);
    if (h - this.w.groundAt(cx, cz) < 2.5) return;
    const width = ext[1] - ext[0], inset = Math.min(1.5 * M, width * 0.08);
    const v0 = ext[0] + inset, v1 = ext[1] - inset, t = thick * M / 2;
    const under = top ?? ((x: number, z: number, hh: number) => -this.depth(x, z, hh));
    const water = this.w.waterAt(cx, cz);
    const face = this.br.face;
    if (water != null) {
      // a wall with cutwaters: pointed ends up and down the stream
      const nose = Math.min(thick * 0.8, 3) * M;
      const ring: Pt[] = [this.at(u, v0 - nose), this.at(u + t, v0), this.at(u + t, v1), this.at(u, v1 + nose), this.at(u - t, v1), this.at(u - t, v0)];
      this.prism(ring, under, face);
      const r = [this.at(u - t, v0), this.at(u + t, v0), this.at(u + t, v1), this.at(u - t, v1)];
      const hb = h + under(cx, cz, h);
      this.b.bridgeSolids.push(...r[0], ...r[1], ...r[2], ...r[3], this.w.groundAt(cx, cz) - 1.5, hb, this.w.groundAt(cx, cz) - 1.5, hb, 0);
      return;
    }
    const blocked = (v: number) => {
      for (const dv of [-0.7, 0, 0.7]) for (const da of [-1, 1]) {
        const [x, z] = this.at(u + da * t, v + dv * M);
        if (this.w.pierBlocked(x, z, h)) return true;
      }
      return false;
    };
    let wall = true;
    for (let v = v0; v <= v1 + 1e-9; v += Math.max(1e-9, (v1 - v0) / 8)) if (blocked(v)) { wall = false; break; }
    if (wall) {
      const ring: Pt[] = [this.at(u - t, v0), this.at(u + t, v0), this.at(u + t, v1), this.at(u - t, v1)];
      this.prism(ring, under, face);
      const hb = h + under(cx, cz, h);
      this.b.bridgeSolids.push(...ring[0], ...ring[1], ...ring[2], ...ring[3], this.w.groundAt(cx, cz) - 1.5, hb, this.w.groundAt(cx, cz) - 1.5, hb, 0);
      return;
    }
    // columns where the ground under is free, and a beam over them under the slab
    const gap = Math.min(8 * M, (v1 - v0) / 2), cols: number[] = [];
    const count = Math.max(1, Math.round((v1 - v0) / gap));
    for (let i = 0; i <= count; i++) {
      const v = v0 + 0.8 * M + (v1 - v0 - 1.6 * M) * i / count;
      if (!blocked(v)) cols.push(v);
    }
    if (!cols.length) return;
    const s = 0.75 * M;
    for (const v of cols) {
      const ring: Pt[] = [this.at(u - s, v - s), this.at(u + s, v - s), this.at(u + s, v + s), this.at(u - s, v + s)];
      this.prism(ring, (x, z, hh) => under(x, z, hh) - 1.1, face);
      const [x, z] = this.at(u, v), hb = h + under(x, z, h);
      this.b.bridgeSolids.push(...ring[0], ...ring[1], ...ring[2], ...ring[3], this.w.groundAt(x, z) - 1.5, hb, this.w.groundAt(x, z) - 1.5, hb, 0);
    }
    if (cols.length > 1 || v1 - v0 > 4 * M) {
      const a0 = Math.min(cols[0], v0 + 1.5 * M), a1 = Math.max(cols[cols.length - 1], v1 - 1.5 * M);
      const beam: Pt[] = [this.at(u - s * 1.2, a0), this.at(u + s * 1.2, a0), this.at(u + s * 1.2, a1), this.at(u - s * 1.2, a1)];
      this.block(beam, (x, z, hh) => under(x, z, hh) - 1.1, (x, z, hh) => under(x, z, hh), face);
    }
  }

  /** a wall all round `ring`, from the ground (1.5 m into it) up to `top` under the deck */
  private prism(ring: Pt[], top: (x: number, z: number, h: number) => number, rgb: RGB) {
    const H = this.br.H;
    const out = ringArea(ring) > 0 ? -1 : 1;
    for (let i = 0; i < ring.length; i++) {
      const p = ring[i], q = ring[(i + 1) % ring.length];
      const len = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
      const f = lit((q[1] - p[1]) / len * out, -(q[0] - p[0]) / len * out);
      const hp = H(p[0], p[1]), hq = H(q[0], q[1]);
      this.b.quad([[...p, this.w.groundAt(p[0], p[1]), -1.5], [...q, this.w.groundAt(q[0], q[1]), -1.5], [...q, hq, top(q[0], q[1], hq)], [...p, hp, top(p[0], p[1], hp)]], shade(rgb, f * 0.92));
    }
    // its top, where it reaches out past the slab (a cutwater)
    if (ring.length > 4) {
      const hs = ring.map(([x, z]) => H(x, z));
      const ids = earcut(ring.flat(), undefined, 2);
      for (let t = 0; t < ids.length; t += 3) this.b.triangle([ids[t], ids[t + 1], ids[t + 2]].map((i) => [ring[i][0], ring[i][1], hs[i], top(ring[i][0], ring[i][1], hs[i])] as Corner), shade(rgb, 1.05), 'up');
    }
  }

  /** a block between two heights (both on the deck's height): beams, caps */
  private block(ring: Pt[], bottom: (x: number, z: number, h: number) => number, top: (x: number, z: number, h: number) => number, rgb: RGB) {
    const H = this.br.H;
    const out = ringArea(ring) > 0 ? -1 : 1;
    const hs = ring.map(([x, z]) => H(x, z));
    for (let i = 0; i < ring.length; i++) {
      const j = (i + 1) % ring.length, p = ring[i], q = ring[j];
      const len = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
      const f = lit((q[1] - p[1]) / len * out, -(q[0] - p[0]) / len * out);
      this.b.quad([[...p, hs[i], bottom(p[0], p[1], hs[i])], [...q, hs[j], bottom(q[0], q[1], hs[j])], [...q, hs[j], top(q[0], q[1], hs[j])], [...p, hs[i], top(p[0], p[1], hs[i])]], shade(rgb, f));
    }
    if (ring.length === 4) {
      this.b.quad(ring.map((p, i) => [...p, hs[i], top(p[0], p[1], hs[i])] as Corner), shade(rgb, 1.05), 'up');
      this.b.quad(ring.map((p, i) => [...p, hs[i], bottom(p[0], p[1], hs[i])] as Corner), shade(rgb, 0.6), 'down');
    }
  }

  // ---- structures above and below -------------------------------------------------------

  /** a post from `base` to `top` (each x, z, ground, y), its level section `hu` along the bridge by `hv` across (m) */
  private post(base: Corner, top: Corner, hu: number, hv: number, rgb: RGB) {
    const { a, n } = this.br, M = this.M;
    const offs: Pt[] = [[-hu, -hv], [hu, -hv], [hu, hv], [-hu, hv]];
    const pts = (p: Corner) => offs.map(([su, sv]) => [p[0] + (a[0] * su + n[0] * sv) * M, p[1] + (a[1] * su + n[1] * sv) * M] as Pt);
    const lo = pts(base), hi = pts(top);
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      const ex = lo[j][0] - lo[i][0], ez = lo[j][1] - lo[i][1], len = Math.hypot(ex, ez) || 1;
      this.b.quad([[...lo[i], base[2], base[3]], [...lo[j], base[2], base[3]], [...hi[j], top[2], top[3]], [...hi[i], top[2], top[3]]], shade(rgb, lit(ez / len, -ex / len)));
    }
    this.b.quad(hi.map((p) => [...p, top[2], top[3]] as Corner), shade(rgb, 1.08), 'up');
  }

  /** a beam from p to q (each x, z, ground, y): `hw` m wide, `hd` m deep, both halves */
  private beam(p: Corner, q: Corner, hw: number, hd: number, rgb: RGB) {
    const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (len < 1e-9) return;
    const sx = -(q[1] - p[1]) / len * hw * this.M, sz = (q[0] - p[0]) / len * hw * this.M;
    const c = (o: Corner, s: number, d: number): Corner => [o[0] + sx * s, o[1] + sz * s, o[2], o[3] + hd * d];
    const f = lit(-(q[1] - p[1]) / len, (q[0] - p[0]) / len);
    this.b.quad([c(p, 1, 1), c(q, 1, 1), c(q, -1, 1), c(p, -1, 1)], shade(rgb, 1.05), 'up');
    this.b.quad([c(p, 1, -1), c(q, 1, -1), c(q, -1, -1), c(p, -1, -1)], shade(rgb, 0.65), 'down');
    this.b.quad([c(p, 1, -1), c(q, 1, -1), c(q, 1, 1), c(p, 1, 1)], shade(rgb, f));
    this.b.quad([c(p, -1, -1), c(q, -1, -1), c(q, -1, 1), c(p, -1, 1)], shade(rgb, 1.4 - f));
  }

  /** a cable or a hanger from p to q: two thin crossed strips, `r` m each side */
  private cable(p: Corner, q: Corner, r: number, rgb: RGB) {
    const M = this.M;
    const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
    const [sx, sz] = len > 1e-9 ? [-(q[1] - p[1]) / len * r * M, (q[0] - p[0]) / len * r * M] : [this.br.n[0] * r * M, this.br.n[1] * r * M];
    const [tx, tz] = len > 1e-9 ? [0, 0] : [this.br.a[0] * r * M, this.br.a[1] * r * M];
    const ry = len > 1e-9 ? r : 0;
    this.b.quad([[p[0] - tx, p[1] - tz, p[2], p[3] - ry], [q[0] - tx, q[1] - tz, q[2], q[3] - ry], [q[0] + tx, q[1] + tz, q[2], q[3] + ry], [p[0] + tx, p[1] + tz, p[2], p[3] + ry]], rgb);
    this.b.quad([[p[0] - sx, p[1] - sz, p[2], p[3]], [q[0] - sx, q[1] - sz, q[2], q[3]], [q[0] + sx, q[1] + sz, q[2], q[3]], [p[0] + sx, p[1] + sz, p[2], p[3]]], shade(rgb, 0.85));
  }

  /** a point on the deck: x, z, the deck's height there, y over it */
  private on(u: number, v: number, y: number): Corner {
    const [x, z] = this.at(u, v);
    return [x, z, this.br.H(x, z), y];
  }

  /** the wet stretch, or the middle 60 % of the bridge where it spans none */
  private main(): [number, number] {
    const { wet, u0, u1 } = this.br;
    if (wet) return wet;
    const m = (u0 + u1) / 2, h = (u1 - u0) * 0.3;
    return [m - h, m + h];
  }

  /**
   * Stone arches over the water: a row of round-topped spans between thick piers with
   * cutwaters, the spandrel walls flush with the slab's faces, a darker ring round each arch.
   */
  private stoneArches() {
    const [w0, w1] = this.main(), M = this.M, rand = this.br.rand;
    // spans of 30-52 m, shorter on a low bridge: an arch rises at least a fifth of its span
    // (a long span under a deck a few metres over the water was a girder with a sagging edge)
    const middle = (w0 + w1) / 2, ext = this.across(middle);
    const [mx, mz] = this.at(middle, ext ? (ext[0] + ext[1]) / 2 : 0);
    const room = this.br.H(mx, mz) - SLAB - (this.w.waterAt(mx, mz) ?? this.w.groundAt(mx, mz)) - 0.6;
    const spanM = Math.max(12, Math.min(30 + rand() * 22, room / 0.22));
    const count = Math.max(1, Math.round((w1 - w0) / M / spanM));
    const span = (w1 - w0) / count, thick = Math.max(2.5, Math.min(6, 0.14 * span / M));
    const t = thick * M / 2;
    for (let i = 0; i <= count; i++) this.pier(w0 + span * i, thick, () => -SLAB);
    for (let i = 0; i < count; i++) {
      const ua = w0 + span * i + t, ub = w0 + span * (i + 1) - t, um = (ua + ub) / 2, half = (ub - ua) / 2;
      const ext = this.across(um);
      if (!ext) continue;
      const [mx, mz] = this.at(um, (ext[0] + ext[1]) / 2);
      const water = this.w.waterAt(mx, mz) ?? this.w.groundAt(mx, mz);
      const rise = Math.max(1, Math.min(0.45 * (ub - ua) / M, this.br.H(mx, mz) - SLAB - water - 0.6));
      const arch = (u: number) => -SLAB - rise * (1 - Math.sqrt(Math.max(0, 1 - ((u - um) / half) ** 2)));
      const steps = Math.max(6, Math.ceil((ub - ua) / (2 * M)));
      for (let k = 0; k < steps; k++) {
        const ka = ua + (ub - ua) * k / steps, kb = ua + (ub - ua) * (k + 1) / steps;
        const ea = this.across(ka), eb = this.across(kb);
        if (!ea || !eb) continue;
        const [ox, oz] = this.at((ka + kb) / 2, (ea[0] + eb[0]) / 2);
        if (!this.own(ox, oz)) continue;
        const ya = arch(ka), yb = arch(kb);
        for (const s of [0, 1]) {
          const va = ea[s], vb = eb[s], out = s ? 1 : -1;
          const f = lit(this.br.n[0] * out, this.br.n[1] * out);
          const pa = this.on(ka, va, ya), pb = this.on(kb, vb, yb);
          // the spandrel: from the arch up to the slab's face
          this.b.quad([pa, pb, [pb[0], pb[1], pb[2], -SLAB], [pa[0], pa[1], pa[2], -SLAB]], shade(STONE, f));
          // the ring of voussoirs: a band round the arch, a hand proud of the wall
          const o = 0.06 * out;
          const ra = this.on(ka, va + o * M, ya), rb = this.on(kb, vb + o * M, yb);
          this.b.quad([ra, rb, [rb[0], rb[1], rb[2], Math.min(-SLAB, yb + 0.9)], [ra[0], ra[1], ra[2], Math.min(-SLAB, ya + 0.9)]], shade(STONE_DARK, f));
        }
        // the soffit, across from face to face
        this.b.quad([this.on(ka, ea[0], ya), this.on(kb, eb[0], yb), this.on(kb, eb[1], yb), this.on(ka, ea[1], ya)], STONE_SOFFIT, 'down');
      }
    }
    this.piers([[w0, w1]]);
  }

  /**
   * One steel arch over the main span, a rib along each side rising from the deck, hangers
   * down to the deck's edges and braces across between the ribs high over the traffic.
   */
  private steelArch() {
    const { u0, u1 } = this.br, M = this.M;
    const [w0, w1] = this.main();
    const m0 = Math.max(u0 + 5 * M, w0 - 3 * M), m1 = Math.min(u1 - 5 * M, w1 + 3 * M);
    if (m1 - m0 < 30 * M) { this.piers([]); return; }
    const spanM = (m1 - m0) / M, rise = Math.max(10, Math.min(50, spanM * 0.17));
    const um = (m0 + m1) / 2, half = (m1 - m0) / 2;
    const y = (u: number) => rise * (1 - ((u - um) / half) ** 2);
    const steel = this.br.steel;
    const steps = Math.max(8, Math.ceil((m1 - m0) / (4 * M)));
    const rib = (u: number, s: number) => {
      const e = this.across(u);
      return e ? e[s] + (s ? -0.4 : 0.4) * M : null;
    };
    for (let k = 0; k < steps; k++) {
      const ka = m0 + (m1 - m0) * k / steps, kb = m0 + (m1 - m0) * (k + 1) / steps;
      for (const s of [0, 1]) {
        const va = rib(ka, s), vb = rib(kb, s);
        if (va == null || vb == null) continue;
        const [ox, oz] = this.at((ka + kb) / 2, (va + vb) / 2);
        if (!this.own(ox, oz)) continue;
        this.beam(this.on(ka, va, y(ka) + 0.6), this.on(kb, vb, y(kb) + 0.6), 0.55, 0.8, steel);
      }
    }
    // hangers every 6 m, braces every 12 m where they clear the traffic
    for (let u = m0 + 6 * M; u < m1 - 3 * M; u += 6 * M) {
      for (const s of [0, 1]) {
        const v = rib(u, s);
        if (v == null || y(u) < 2.5) continue;
        const [x, z] = this.at(u, v);
        if (this.own(x, z)) this.cable(this.on(u, v, PARAPET), this.on(u, v, y(u) - 0.2), 0.12, steel);
      }
    }
    if (rise > 14) for (let u = m0 + 12 * M; u < m1 - 6 * M; u += 12 * M) {
      if (y(u) < 8) continue;
      const va = rib(u, 0), vb = rib(u, 1);
      if (va == null || vb == null) continue;
      const [x, z] = this.at(u, (va + vb) / 2);
      if (this.own(x, z)) this.beam(this.on(u, va, y(u) + 0.6), this.on(u, vb, y(u) + 0.6), 0.35, 0.4, steel);
    }
    this.pier(m0, 3);
    this.pier(m1, 3);
    this.piers([[m0, m1]]);
  }

  /** a tower leg pair at u: two posts outside the slab's sides, from the river bed to `top` m over the deck */
  private legs(u: number, top: number, out: number, hu: number, hv: number, rgb: RGB, apex = false) {
    const ext = this.across(u);
    if (!ext) return null;
    const M = this.M;
    const vs = [ext[0] - out * M, ext[1] + out * M], vm = (ext[0] + ext[1]) / 2;
    const [cx, cz] = this.at(u, vm);
    if (this.own(cx, cz)) {
      for (const v of vs) {
        const [x, z] = this.at(u, v);
        const base: Corner = [x, z, this.w.groundAt(x, z), -1.5];
        if (apex) {
          // an A: straight up to the deck beside it, then leaning in to meet over the middle
          const knee = this.on(u, v, -1);
          this.post(base, knee, hu, hv, rgb);
          this.post(knee, this.on(u, vm, top), hu, hv, rgb);
        } else this.post(base, this.on(u, v, top), hu, hv, rgb);
      }
      // the crossbeam under the deck
      this.beam(this.on(u, vs[0], -this.br.girder - 1.2), this.on(u, vs[1], -this.br.girder - 1.2), hu * 0.8, 0.9, rgb);
    }
    return { vs, vm, own: this.own(cx, cz) };
  }

  /**
   * Cable-stayed: one pylon or two, stays fanned from high on them to the deck's edges.
   * H-shaped pylons (a leg each side, a beam across the top) or A-shaped (legs leaning in).
   */
  private cableStayed() {
    const { u0, u1, rand } = this.br, M = this.M;
    const [w0, w1] = this.main();
    const W = w1 - w0;
    const two = W / M > 260 || rand() < 0.4;
    const apex = rand() < 0.45;
    const pylons: { u: number; reach: [number, number] }[] = [];
    /** the stretches the stays carry with no pier under them: the main span */
    const kept: [number, number][] = [];
    let hp: number;
    if (two) {
      const main = Math.max(100 * M, Math.min(W * 0.7, 900 * M));
      const mid = (w0 + w1) / 2;
      hp = Math.max(30, Math.min(140, main / M * 0.24));
      const back = Math.min(main / 2, 2.2 * hp * M);
      pylons.push({ u: mid - main / 2, reach: [back, main / 2] }, { u: mid + main / 2, reach: [main / 2, back] });
      kept.push([mid - main / 2, mid + main / 2]);
    } else {
      const fromStart = rand() < 0.5;
      const u = fromStart ? w0 + W * 0.25 : w1 - W * 0.25;
      const far = (fromStart ? w1 - u : u - w0) + 5 * M;
      hp = Math.max(28, Math.min(120, far / M * 0.42));
      const back = Math.min(far * 0.6, 2 * hp * M);
      pylons.push({ u, reach: fromStart ? [back, far] : [far, back] });
      kept.push(fromStart ? [u, u + far] : [u - far, u]);
    }
    for (const p of pylons) {
      const legs = this.legs(p.u, hp, 1.5, 1.4, 1.1, PYLON, apex);
      if (!legs) continue;
      if (legs.own && !apex) this.beam(this.on(p.u, legs.vs[0], hp - 1.5), this.on(p.u, legs.vs[1], hp - 1.5), 1.2, 1.4, PYLON);
      // the stays: one plane each side, every 9 m from 14 m out
      for (const dir of [-1, 1]) {
        const reach = p.reach[dir < 0 ? 0 : 1];
        const list: number[] = [];
        for (let d = 14 * M; d <= reach; d += 9 * M) {
          const u = p.u + dir * d;
          if (u < u0 + 4 * M || u > u1 - 4 * M) break;
          list.push(u);
        }
        list.forEach((u, i) => {
          const share = list.length > 1 ? i / (list.length - 1) : 1;
          const y = apex ? hp * (0.78 + 0.18 * share) : hp * (0.5 + 0.42 * share);
          const ext = this.across(u);
          if (!ext) return;
          for (const s of [0, 1]) {
            const v = ext[s] + (s ? -0.15 : 0.15) * M;
            const [x, z] = this.at(u, v);
            if (!this.own(x, z)) continue;
            this.cable(this.on(u, v, PARAPET), this.on(p.u, apex ? legs.vm : legs.vs[s], y), 0.14, STAY);
          }
        });
      }
      kept.push([p.u - 6 * M, p.u + 6 * M]);
    }
    this.piers(kept);
  }

  /**
   * Suspension: two towers, a main cable along each side sagging between their tops and
   * down to anchor blocks at both ends, hangers from the cables to the deck's edges.
   */
  private suspension() {
    const { u0, u1, steel } = this.br, M = this.M;
    const [w0, w1] = this.main();
    const L = u1 - u0;
    const mid = (w0 + w1) / 2;
    let main = Math.max(120 * M, Math.min((w1 - w0) * 0.66, 1400 * M));
    main = Math.min(main, (Math.min(mid - u0, u1 - mid) - 0.1 * L) * 2);
    if (main < 80 * M) { this.piers([]); return; }
    const ta = mid - main / 2, tb = mid + main / 2;
    const ht = Math.max(24, Math.min(150, main / M / 8));
    const side = Math.min(main * 0.42, ta - u0 - 6 * M, u1 - tb - 6 * M);
    const aa = ta - side, ab = tb + side;
    // the cables' height over the deck at u
    const cableY = (u: number) => {
      if (u >= ta && u <= tb) { const t = (u - mid) / main; return 2.2 + (ht - 2.2) * (2 * t) ** 2; }
      const s = u < ta ? (u - aa) / (ta - aa) : (ab - u) / (ab - tb);
      return 1.2 + (ht - 1.2) * Math.max(0, s) ** 1.35;
    };
    const plane = (u: number, s: number) => {
      const e = this.across(u);
      return e ? e[s] + (s ? 0.2 : -0.2) * M : null;
    };
    for (const u of [ta, tb]) {
      const legs = this.legs(u, ht + 2, 1.4, 1.8, 1.3, steel);
      if (!legs?.own) continue;
      // portal beams: under the top, and half way down on a tall tower
      this.beam(this.on(u, legs.vs[0], ht - 1), this.on(u, legs.vs[1], ht - 1), 1.3, 1.5, steel);
      if (ht > 40) this.beam(this.on(u, legs.vs[0], ht * 0.55), this.on(u, legs.vs[1], ht * 0.55), 1.1, 1.2, steel);
    }
    const steps = Math.max(12, Math.ceil((ab - aa) / (6 * M)));
    for (let k = 0; k < steps; k++) {
      const ka = aa + (ab - aa) * k / steps, kb = aa + (ab - aa) * (k + 1) / steps;
      for (const s of [0, 1]) {
        const va = plane(ka, s), vb = plane(kb, s);
        if (va == null || vb == null) continue;
        const [x, z] = this.at((ka + kb) / 2, (va + vb) / 2);
        if (this.own(x, z)) this.beam(this.on(ka, va, cableY(ka)), this.on(kb, vb, cableY(kb)), 0.45, 0.45, steel);
      }
    }
    for (let u = aa + 8 * M; u < ab - 4 * M; u += 8 * M) {
      if (Math.abs(u - ta) < 3 * M || Math.abs(u - tb) < 3 * M) continue;
      const y = cableY(u);
      if (y < 2.4) continue;
      for (const s of [0, 1]) {
        const v = plane(u, s);
        if (v == null) continue;
        const [x, z] = this.at(u, v);
        if (this.own(x, z)) this.cable(this.on(u, v, PARAPET), this.on(u, v, y - 0.4), 0.1, steel);
      }
    }
    // anchor blocks where the cables come down at the ends
    for (const u of [aa, ab]) for (const s of [0, 1]) {
      const v = plane(u, s);
      if (v == null) continue;
      const [x, z] = this.at(u, v);
      if (!this.own(x, z)) continue;
      const o = (s ? 1.2 : -1.2) * M;
      const ring: Pt[] = [this.at(u - 3 * M, v - 0.2 * M * (s ? 1 : -1)), this.at(u + 3 * M, v - 0.2 * M * (s ? 1 : -1)), this.at(u + 3 * M, v + o), this.at(u - 3 * M, v + o)];
      this.block(ring, () => -this.br.girder, () => 2.6, CONCRETE);
    }
    this.piers([[aa, ab]]);
  }
}
