import { classifyRings, type VectorTile } from '@mapbox/vector-tile';
import { isPedestrianArea, isPedestrianPaving, railKind } from './roadStyle.ts';
import { GARAGE_PITCH, type Display } from './doorSteps.ts';
import { civicKind, type CivicPoint } from './civicSites.ts';
import { hypot } from './hypot.ts';
import { industrialPoint, type IndustrialPoint } from './industrialSites.ts';
import { venueKind, type VenuePoint } from './venueSites.ts';

type Tags = Record<string, unknown>;
type Point = [number, number];
type Solid = 'panel' | 'pier' | 'plinth';

const ROOM_HEIGHT = 2.2;
const STRUCTURE = /^(pier|bridge_support|support|pillar|column|pylon|chimney|mast|silo|storage_tank|water_tower|cooling_tower|obelisk)$/;
const BASE = /^(plinth|pedestal|statue|sculpture|monument|memorial)$/;
const BARRIER = /^(wall|retaining_wall|city_wall|parapet|fence|panel|roof|canopy|slab|foundation)$/;
const OCCUPIED = /^(house|residential|apartments|terrace|detached|semidetached_house|office|commercial|retail|hotel|kiosk|cabin|shop)$/;

function contains(ring: Point[], x: number, z: number) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j], az = a[1], bz = b[1];
    if ((az > z) !== (bz > z) && x < (b[0] - a[0]) * (z - az) / (bz - az) + a[0]) inside = !inside;
  }
  return inside;
}

/** A low unlabelled outline covering both a platform and live track is
 * often the station roof. Without mapped supports it cannot be extruded
 * as an occupied block. Require a length of both track and platform
 * (mapped as a path or a polygon) inside the same footprint. */
export function stationCovers(vt: VectorTile, extent: number, scale: number) {
  const layer = vt.layers.transportation;
  if (!layer) return null;
  // x, z of both ends, span after span; and the box round them all: most houses are nowhere near
  const platforms = { ends: [] as number[], box: [Infinity, Infinity, -Infinity, -Infinity] };
  const tracks = { ends: [] as number[], box: [Infinity, Infinity, -Infinity, -Infinity] };
  const k = extent / layer.extent;
  for (let i = 0; i < layer.length; i++) {
    const f = layer.feature(i), p = f.properties;
    if (p.brunnel === 'tunnel' || p.brunnel === 'bridge' || Number(p.layer)) continue;
    const spans = p.subclass === 'platform' ? platforms : f.type === 2 && railKind(p)?.tram === false ? tracks : null;
    if (!spans) continue;
    for (const line of f.loadGeometry()) for (let j = 1; j < line.length; j++) {
      const a = line[j - 1], b = line[j];
      const length = Math.hypot(b.x - a.x, b.y - a.y) * k * scale;
      if (length < 6) continue;
      const steps = Math.ceil(length / 12);
      const dx = (b.x - a.x) * k / steps, dz = (b.y - a.y) * k / steps;
      for (let s = 0; s < steps; s++) {
        const x = a.x * k + s * dx, z = a.y * k + s * dz;
        spans.ends.push(x, z, x + dx, z + dz);
        spans.box[0] = Math.min(spans.box[0], x); spans.box[2] = Math.max(spans.box[2], x);
        spans.box[1] = Math.min(spans.box[1], z); spans.box[3] = Math.max(spans.box[3], z);
      }
    }
  }
  if (!platforms.ends.length || !tracks.ends.length) return null;
  return (tags: Tags, ring: Point[], unit = 1) => {
    let left = Infinity, right = -Infinity, front = Infinity, back = -Infinity;
    for (const p of ring) {
      const x = p[0]*unit, z = p[1]*unit;
      left = Math.min(left,x); right = Math.max(right,x);
      front = Math.min(front,z); back = Math.max(back,z);
    }
    const apart = ({ box }: typeof tracks) => box[0] > right || box[2] < left || box[1] > back || box[3] < front;
    if (apart(platforms) || apart(tracks)) return false;
    const kind = String(tags.building || tags['building:part'] || tags.subclass || tags.class || '');
    if (!/^(|yes|building|roof|canopy|train_station)$/.test(kind) || Number(tags['building:levels'] ?? tags.levels) > 1) return false;
    const covered = ({ ends }: typeof tracks) => {
      for (let i = 0; i < ends.length; i += 4) {
        const x = ends[i], z = ends[i + 1];
        if (x >= left && x <= right && z >= front && z <= back
          && contains(ring, x / unit, z / unit) && contains(ring, ends[i + 2] / unit, ends[i + 3] / unit)) return true;
      }
      return false;
    };
    return covered(platforms) && covered(tracks);
  };
}

/** A plaza may have holes matching the buildings, or uninterrupted paving
 * under a group of kiosks. For the latter require a surveyed kiosk on that
 * same polygon. Its layer can differ from the ground layer above a tunnel. */
export function plazaPavilions(vt: VectorTile, extent: number, kiosks: Point[]) {
  const islands = new Set<string>();
  const plazas: Point[][] = [];
  const key = (ring: Point[]) => ring.map(([x, z]) => Math.round(x) * (extent + 1) + Math.round(z)).sort().join(',');
  const layer = vt.layers.transportation;
  if (layer) for (let i = 0; i < layer.length; i++) {
    const f = layer.feature(i);
    if (f.type !== 3 || !isPedestrianArea(f.properties)) continue;
    const k = extent / layer.extent;
    for (const polygon of classifyRings(f.loadGeometry())) {
      if (polygon.length === 1 && kiosks.length) {
        const area = polygon[0].map((p): Point => [p.x * k, p.y * k]);
        if (kiosks.some(([x, z]) => contains(area, x, z))) plazas.push(area);
      }
      if (!isPedestrianPaving(f.properties)) continue;
      for (let j = 1; j < polygon.length; j++) {
        const hole = polygon[j];
        if (hole.length < 4 || hole.length > 21) continue;
        islands.add(key(hole.slice(0, -1).map(p => [p.x * k, p.y * k])));
      }
    }
  }
  return (tags: Tags, ring: Point[], scale: number, height: number) => {
    if (height < 2.8 || height > 7 || ring.length > 20 || Number(tags['building:levels'] ?? tags.levels) > 1) return false;
    const kind = String(tags.building || tags['building:part'] || tags.subclass || tags.class || '');
    const kiosk = kind === 'kiosk' || kind === 'newsagent';
    if (!kiosk && ((!islands.size && !kiosks.length) || !/^(|yes|building|commercial|retail|shop)$/.test(kind))) return false;
    let twice = 0;
    for (let i = 0; i < ring.length; i++) {
      const p = ring[i], q = ring[(i+1) % ring.length], x = p[0], z = p[1], u = q[0], v = q[1];
      if (hypot(u-x, v-z) * scale > 15) return false;
      twice += x*v - z*u;
    }
    if (Math.abs(twice) * scale * scale > 150) return false;
    return kiosk || (islands.size > 0 && islands.has(key(ring)))
      || kiosks.some(([x, z]) => contains(ring, x, z))
      || plazas.some(area => ring.every(([x, z]) => contains(area, x, z)));
  };
}

/** One row of display bays and a solid fascia below the surveyed roof.
 * The sill follows this front's high point, even when the land rises behind
 * the building. A workshop needs an odd bay count and room to drive in. */
export function displayGrid(length: number, top: number, floor: number, role: Display) {
  if (length < 1.8 || top - floor < 2.5) return null;
  const run = length - .48;
  // A glazed lobby keeps wider masonry piers than a car showroom.
  const office = role === 'officeSide' || role === 'officeFront';
  const pitch = office ? 3.35 : role === 'workshop' ? GARAGE_PITCH : 2.4;
  const pairs = Math.floor((run / pitch - (office ? 0 : 1)) / 2);
  const n = length >= 6.6 ? 1 + 2 * Math.max(1, pairs) : length >= 4.5 ? 2 : 1;
  const step = run / n, rowStep = Math.min(office ? 3.4 : 4.1, top - floor - .44);
  return { n, m: 1, step, rowStep, w: step * .82, h: rowStep * .69, u0: .24, v0: floor + .18 };
}

/** A measured slab is often only a metre high, even on a tall building.
 * Keep the same top for culling, assembly, mesh and collision. */
export function partTop(reported: number, base: number) {
  const valid = Number.isFinite(reported) && reported > 0;
  if (valid && reported > base && reported - base < ROOM_HEIGHT) return reported;
  return Math.max(base + 3, Math.min(320, valid ? reported : 10));
}

/** The building layer usually loses the use tag. Collect relevant point
 * features once, in building coordinates, for matching compact outlines. */
export function buildingPoints(tile: VectorTile, extent: number) {
  const monuments: Point[] = [], kiosks: Point[] = [];
  const civic: CivicPoint[] = [];
  const industry: IndustrialPoint[] = [];
  const venues: VenuePoint[] = [];
  const gates: Point[] = [];
  const layer = tile.layers.poi;
  if (layer) for (let i = 0; i < layer.length; i++) {
    const feature = layer.feature(i), p = feature.properties;
    if (feature.type !== 1) continue;
    if ((p.subclass || p.class) === 'sally_port') {
      const pos=feature.loadGeometry()[0]?.[0];
      if (pos) gates.push([pos.x*extent/layer.extent,pos.y*extent/layer.extent]);
      continue;
    }
    const venue = venueKind(p);
    if (venue) {
      const pos = feature.loadGeometry()[0]?.[0];
      if (pos && pos.x >= 0 && pos.y >= 0 && pos.x < layer.extent && pos.y < layer.extent)
        venues.push({x:pos.x*extent/layer.extent, y:pos.y*extent/layer.extent, kind:venue});
      continue;
    }
    if ((p.indoor && p.indoor !== 'no') || Number(p.level ?? 0) !== 0) continue;
    const kind = String(p.subclass || p.class);
    const special = civicKind(p);
    const use = industrialPoint(p);
    if (special || use) {
      const pos = feature.loadGeometry()[0]?.[0];
      if (pos && pos.x >= 0 && pos.y >= 0 && pos.x < layer.extent && pos.y < layer.extent) {
        const x = pos.x * extent / layer.extent, y = pos.y * extent / layer.extent;
        if (special) civic.push({ x, y, kind: special, viewpoint: kind === 'viewpoint' || kind === 'museum' });
        else if (use) industry.push({ x, y, use });
      }
      continue;
    }
    const points = kind === 'newsagent' || kind === 'kiosk' ? kiosks : monuments;
    if (points === monuments && !BASE.test(kind) && kind !== 'artwork') continue;
    const pos = feature.loadGeometry()[0]?.[0];
    if (pos) points.push([pos.x * extent / layer.extent, pos.y * extent / layer.extent]);
  }
  return { monuments, kiosks, civic, industry, venues, gates };
}

/** Infer construction parts conservatively, in metres in the footprint's
 * own frame. A narrow street frontage can still have a deep room behind it.
 * A tile cut cannot tell us the true thickness of the part. */
export function solidPart(tags: Tags, ring: Point[], scale: number, height: number,
  complete: boolean, monuments: Point[] = [], roomBehind?: (a: Point, b: Point) => boolean): Solid | null {
  for (const key of ['building:part', 'building', 'man_made', 'historic', 'barrier', 'artwork_type', 'subclass', 'class']) {
    if (!tags[key]) continue;
    const kind = String(tags[key]);
    if (BASE.test(kind)) return 'plinth';
    if (BARRIER.test(kind)) return 'panel';
    if (STRUCTURE.test(kind)) return 'pier';
  }
  if (height < ROOM_HEIGHT) return 'panel';
  if (!complete || tags.windows === 'yes'
    || [tags.building, tags['building:part'], tags.class, tags.subclass].some(kind => kind && OCCUPIED.test(String(kind)))
    || Number(tags['building:levels'] ?? tags.levels) > 0) return null;

  let twice = 0, longest = 0, dx = 0, dz = 0;
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i], q = ring[(i+1) % ring.length], x = p[0], z = p[1], u = q[0], v = q[1];
    twice += x*v - z*u;
    const len2 = (u-x)**2 + (v-z)**2;
    if (len2 > longest) { longest = len2; dx = u-x; dz = v-z; }
  }
  const area = Math.abs(twice) * scale * scale / 2;
  if (!longest || !area) return 'panel';
  const unit = scale / Math.sqrt(longest);
  let u0 = Infinity, v0 = Infinity, u1 = -Infinity, v1 = -Infinity;
  for (const p of ring) {
    const x = p[0], z = p[1], u = (x*dx + z*dz) * unit, v = (z*dx - x*dz) * unit;
    u0 = Math.min(u0,u); u1 = Math.max(u1,u); v0 = Math.min(v0,v); v1 = Math.max(v1,v);
  }
  const span = Math.max(u1-u0, v1-v0), depth = Math.min(u1-u0, v1-v0);
  // A point in a museum or on a large building does not turn it into stone.
  const compact = span <= 10 && area <= 60 && height <= 12;
  const broadBase = span <= 18 && depth >= 0.8 * span && height <= depth * 0.4;
  if (compact || broadBase) {
    const tolerance = compact ? 0.22 : 0.08;
    for (const [x,z] of monuments) {
      const u = (x*dx + z*dz) * unit, v = (z*dx - x*dz) * unit;
      if (Math.abs(u - (u0+u1)/2) > (u1-u0)*tolerance || Math.abs(v - (v0+v1)/2) > (v1-v0)*tolerance) continue;
      if (contains(ring, x, z)) return 'plinth';
    }
  }
  // A compact shaft needs both a small plan and a pronounced vertical axis.
  if (span <= 5 && area <= 20 && height >= span * 3) return 'pier';
  if (span <= 3.2 && area < 8) return 'pier';
  // Average thickness also catches kinked and tapered walls. Deep, narrow
  // houses and ordinary kiosks retain their glazing.
  const thin = depth < 1.65 || (depth <= 3.5 && area / span < 1.35)
    || (depth < 5 && span > depth * 14 && height >= depth * 2);
  if (!thin) return null;
  // A splayed street facade is sometimes a separate wedge in the map.
  // Its rear edge coincides with a full wall of the rooms it fronts.
  if (roomBehind && height >= 2 * ROOM_HEIGHT) {
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], b = ring[(i+1) % ring.length];
      if (Math.hypot(b[0]-a[0], b[1]-a[1]) * scale >= span * 0.75 && roomBehind(a, b)) return null;
    }
  }
  return 'panel';
}
