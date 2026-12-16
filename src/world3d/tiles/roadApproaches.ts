import type { VectorTile } from '@mapbox/vector-tile';
import { ROOF_STRIDE, type FootprintData } from './buildTile.ts';
import { overlapsBuilding } from './footbridge.ts';
import { ONE_SURFACE, ROAD_GRADE, type PlannedRoad, type RoadPoint, type RoadSurfaces, type RoadWay, type RoadXY } from './roadNetwork.ts';

type End = { id: number; line: number; start: boolean; p: RoadXY; ux: number; uz: number; width: number; height: number };
type Link = { high: End; low: End };
type Geometry = { type: string; coordinates: unknown };
type Stop = { entrance?: RoadPoint[] };

/** Some source buildings are removed to clear an overpass. Only a remaining
 * building at deck height can receive the driveway. */
export function hasEntrance(f: FootprintData, site: RoadPoint[], h: number) {
  const xs = site.map(p => p[0]), zs = site.map(p => p[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), z0 = Math.min(...zs), z1 = Math.max(...zs);
  for (let b = 0; b < f.heights.length; b++) {
    const i = b * 4;
    if (f.bounds[i] > x1 || f.bounds[i+2] < x0 || f.bounds[i+1] > z1 || f.bounds[i+3] < z0) continue;
    const crest = f.roofs[b * ROOF_STRIDE + 7];
    if (crest + f.heights[b] < h - ONE_SURFACE || (f.bases[b] > 0 && crest + f.bases[b] > h + 1.8)) continue;
    const outlines: RoadPoint[][] = [];
    for (let r = f.buildingStart[b]; r < f.buildingStart[b+1]; r++) {
      const points: RoadPoint[] = [];
      for (let p = f.ringStart[r]; p < f.ringStart[r+1]; p++) points.push([f.coords[p*2], f.coords[p*2+1]]);
      outlines.push(points);
    }
    if (overlapsBuilding(site, outlines)) return true;
  }
  return false;
}

/** Recover a missing approach only for an elevated, free road end with
 * one unambiguous facing street. A normal pair of cul-de-sacs, a tunnel
 * portal or a line clipped by the tile boundary is never a candidate. */
export function finishApproaches(ways: Map<number, RoadWay>, plan: Map<number, PlannedRoad>, layer: VectorTile['layers'][string],
  k: number, at: RoadSurfaces, occupied: (ring: RoadPoint[]) => boolean, features: { geometry: Geometry }[]) {
  const scale = at.toMerc / k, extent = layer.extent;
  const key = (x: number, y: number) => y * 65536 + x;
  const raised = new Map<number, number>();
  for (const [id, p] of plan) {
    const w = ways.get(id);
    if (!w || w.rail || w.foot || w.underpass || w.level > 1) continue;
    for (const d of p.decks) for (const i of [0, d.pts.length - 1]) {
      const [x, z] = d.pts[i];
      if (d.h[i] - at.driveAt(x, z) > 1) raised.set(key(Math.round(x / k), Math.round(z / k)), d.h[i]);
    }
  }
  const stops = new Map<number, Map<number, Stop>>();
  const terminal = (id: number, [x, z]: RoadPoint) => stops.get(id)?.get(key(Math.round(x / k), Math.round(z / k)));
  if (!raised.size) return { changed: false, terminal };
  const count = new Map<number, number>();
  const portals = new Set<number>();
  // A T can end on a through segment with no source vertex there. Count
  // the solver's junction too, before extending or fencing off a free tip.
  const seen = new Set<number>();
  for (const p of plan.values()) for (const d of p.decks) {
    if (!d.nodes) continue;
    for (let i = 0; i < d.nodes.length; i++) {
      const node = d.nodes[i];
      if (seen.has(node)) {
        const [x, z] = d.pts[i];
        count.set(key(Math.round(x / k), Math.round(z / k)), 2);
      }
      seen.add(node);
    }
  }
  for (let id = 0; id < layer.length; id++) {
    const way = ways.get(id);
    if (way?.foot) continue;
    // A mapped tunnel rules out a missing link, but it does not carry
    // the car past an elevated lip. Opened underpasses are real ways.
    const feature = way ? null : layer.feature(id);
    if (feature && feature.type !== 2) continue;
    const tunnel = feature?.properties.brunnel === 'tunnel';
    for (const line of way?.lines ?? feature!.loadGeometry()) for (const p of line) {
      const code = key(p.x, p.y);
      if (tunnel) {
        portals.add(code);
        continue;
      }
      count.set(code, (count.get(code) ?? 0) + 1);
    }
  }
  const upper: End[] = [], lower: End[] = [];
  for (const [id, w] of ways) {
    if (!w.width || w.rail || w.foot || w.underpass || w.level > 1 || w.level < 0) continue;
    for (let line = 0; line < w.lines.length; line++) for (const start of [true, false]) {
      const points = w.lines[line], p = points[start ? 0 : points.length - 1], q = points[start ? 1 : points.length - 2];
      if (!q || Math.min(p.x, p.y, extent - p.x, extent - p.y) < w.width * scale) continue;
      const code = key(p.x, p.y);
      if (count.get(code) !== 1) continue;
      const len = Math.hypot(p.x - q.x, p.y - q.y);
      if (!len) continue;
      const h = raised.get(code);
      if (h == null && portals.has(code)) continue;
      if (h == null && (w.bridge || w.level !== 0)) continue;
      (h == null ? lower : upper).push({
        id, line, start, p, ux: (p.x - q.x) / len, uz: (p.y - q.y) / len, width: w.width,
        height: h ?? at.driveAt(p.x * k, p.y * k)
      });
    }
  }
  const candidates: Link[] = [];
  const matches = new Map<End, number>();
  const open = upper.filter(a => !portals.has(key(a.p.x, a.p.y)));
  for (const a of open) for (const b of lower) {
    if (a.id === b.id && a.line === b.line || Math.abs(a.width - b.width) > 1.2) continue;
    const dx = b.p.x - a.p.x, dz = b.p.y - a.p.y, length = Math.hypot(dx, dz), drop = a.height - b.height;
    if (drop <= 0 || length < Math.max(a.width, drop / ROAD_GRADE) * scale ||
      length > Math.min(180, 2.5 * drop / ROAD_GRADE) * scale) continue;
    const ux = dx / length, uz = dz / length;
    if (ux * a.ux + uz * a.uz < 0.96 || ux * b.ux + uz * b.uz > -0.96) continue;
    const half = (Math.max(a.width, b.width) / 2 + 0.5) * scale;
    const point = (s: number, v: number): RoadPoint => [(a.p.x + s * ux - v * uz) * k, (a.p.y + s * uz + v * ux) * k];
    const corridor = [point(0, -half), point(length, -half), point(length, half), point(0, half)];
    if (occupied(corridor)) continue;
    let blocked = false;
    const steps = Math.ceil(length / (scale * 2));
    for (let i = 0; i <= steps && !blocked; i++) for (const v of [-half, 0, half]) {
      const p = point(length * i / steps, v);
      if (at.waterAt(...p) != null || at.driveAt(...p) > a.height - drop * i / steps + 0.5) blocked = true;
    }
    if (blocked) continue;
    // Reject a crossing anywhere along the corridor, including a railway.
    outer: for (const w of ways.values()) if (!w.foot) for (const line of w.lines) {
      for (let i = 1; i < line.length; i++) {
        const p = line[i - 1], q = line[i];
        if (p === a.p || p === b.p || q === a.p || q === b.p) continue;
        const x = p.x - a.p.x, z = p.y - a.p.y, r = q.x - a.p.x, t = q.y - a.p.y;
        const u = x * ux + z * uz, v = r * ux + t * uz;
        if (Math.max(u, v) < 0 || Math.min(u, v) > length) continue;
        const l = z * ux - x * uz, m = t * ux - r * uz, margin = half + (w.width ?? 3.3) * scale / 2;
        const first = u === v ? 0 : Math.max(0, Math.min(-u / (v - u), (length - u) / (v - u)));
        const last = u === v ? 1 : Math.min(1, Math.max(-u / (v - u), (length - u) / (v - u)));
        const start = l + first * (m - l), end = l + last * (m - l);
        if (Math.max(start, end) < -margin || Math.min(start, end) > margin) continue;
        blocked = true;
        break outer;
      }
    }
    if (blocked) continue;
    candidates.push({ high: a, low: b });
    for (const tip of [a, b]) matches.set(tip, (matches.get(tip) ?? 0) + 1);
  }
  const coordinates = (end: End) => {
    const g = features[end.id].geometry;
    return (g.type === 'LineString' ? g.coordinates : (g.coordinates as number[][][])[end.line]) as number[][];
  };
  let changed = false;
  for (const { high, low } of candidates) {
    if (matches.get(high) !== 1 || matches.get(low) !== 1) continue;
    // Extend the street, then solve the whole connected grade. Traffic,
    // lane paint and the wheel mesh must all see the same continuation.
    const line = ways.get(low.id)!.lines[low.line], from = coordinates(low), to = coordinates(high);
    const pt = to[high.start ? 0 : to.length - 1];
    if (low.start) { line.unshift(high.p); from.unshift(pt); }
    else { line.push(high.p); from.push(pt); }
    raised.delete(key(high.p.x, high.p.y));
    changed = true;
  }
  // A free elevated dead end needs an end wall and a barrier. Leave
  // building entrances open, including driveways into parking structures.
  for (const a of upper) {
    const code = key(a.p.x, a.p.y);
    if (!raised.has(code)) continue;
    const half = a.width / 2;
    const point = (s: number, v: number): RoadPoint => [
      a.p.x * k + (s * a.ux - v * a.uz) * at.toMerc,
      a.p.y * k + (s * a.uz + v * a.ux) * at.toMerc,
    ];
    const site = [point(-0.5, -half), point(2, -half), point(2, half), point(-0.5, half)];
    const ends = stops.get(a.id) ?? new Map<number, Stop>();
    ends.set(code, occupied(site) ? { entrance: site } : {});
    stops.set(a.id, ends);
  }
  return { changed, terminal };
}
