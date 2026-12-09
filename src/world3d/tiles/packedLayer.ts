/**
 * A tile layer's features in flat typed arrays, as the worker sends them to the main thread.
 *
 * GeoJSON coordinates are nested arrays of arrays: posting them made the browser copy every
 * point twice (serialised in the worker, rebuilt as thousands of small arrays on the main
 * thread, all in the one task that received the tile) and left them all for the collector.
 * Here the points travel in one Float64Array that is handed over without a copy; only the
 * properties are copied. The main thread queries the arrays directly (what the ground is at a
 * wheel, is a bullet on a road) and turns a layer into GeoJSON only when gameplay asks for it,
 * once a tile, in a step of its own.
 */
import type { GeoFeature } from './worldTile.ts';

type Pair = [number, number];

/** GeoJSON geometry type by the code each packed feature carries */
const KINDS = ['Point', 'MultiPoint', 'LineString', 'MultiLineString', 'Polygon', 'MultiPolygon'] as const;
type Kind = typeof KINDS[number];
const KIND_CODE = new Map<string, number>(KINDS.map((name, i) => [name, i]));
const POLYGON = 4, MULTI_POLYGON = 5;

/**
 * Every geometry as parts → rings → points: a point is one part of one ring of one point, a
 * line or a multipoint one part of one ring, a polygon or a multiline one part of several
 * rings, a multipolygon several parts. The kind says how to fold them back.
 */
export type PackedLayer = {
  count: number;
  /** geometry kind per feature (KINDS index) */
  kinds: Uint8Array;
  /** the feature's id, NaN where it had none */
  ids: Float64Array;
  /** feature f's parts are parts[f] … parts[f + 1] − 1 */
  parts: Uint32Array;
  /** part p's rings are rings[p] … rings[p + 1] − 1 */
  rings: Uint32Array;
  /** ring r's points are points[r] … points[r + 1] − 1 */
  points: Uint32Array;
  /** lng, lat of every point */
  xy: Float64Array;
  /** west, south, east, north of each feature */
  boxes: Float64Array;
  properties: Record<string, unknown>[];
};

function partsOf(kind: number, coordinates: unknown): Pair[][][] {
  switch (kind) {
    case 0: return [[[coordinates as Pair]]];
    case 1: case 2: return [[coordinates as Pair[]]];
    case 3: case 4: return [coordinates as Pair[][]];
    default: return coordinates as Pair[][][];
  }
}

/** Pack GeoJSON features (a geometry type it does not know is left out). */
export function packLayer(features: readonly GeoFeature[]): PackedLayer {
  const kept: { feature: GeoFeature; kind: number; parts: Pair[][][] }[] = [];
  let partCount = 0, ringCount = 0, pointCount = 0;
  for (const feature of features) {
    const kind = KIND_CODE.get(feature.geometry?.type);
    if (kind == null) continue;
    const parts = partsOf(kind, feature.geometry.coordinates);
    kept.push({ feature, kind, parts });
    partCount += parts.length;
    for (const rings of parts) {
      ringCount += rings.length;
      for (const ring of rings) pointCount += ring.length;
    }
  }
  const count = kept.length;
  const layer: PackedLayer = {
    count,
    kinds: new Uint8Array(count),
    ids: new Float64Array(count),
    parts: new Uint32Array(count + 1),
    rings: new Uint32Array(partCount + 1),
    points: new Uint32Array(ringCount + 1),
    xy: new Float64Array(pointCount * 2),
    boxes: new Float64Array(count * 4),
    properties: new Array(count),
  };
  let part = 0, ring = 0, point = 0;
  for (let f = 0; f < count; f++) {
    const { feature, kind, parts } = kept[f];
    layer.kinds[f] = kind;
    layer.ids[f] = typeof feature.id === 'number' ? feature.id : NaN;
    layer.properties[f] = feature.properties ?? {};
    layer.parts[f] = part;
    let west = Infinity, south = Infinity, east = -Infinity, north = -Infinity;
    for (const rings of parts) {
      layer.rings[part++] = ring;
      for (const line of rings) {
        layer.points[ring++] = point;
        for (const [x, y] of line) {
          layer.xy[point * 2] = x;
          layer.xy[point * 2 + 1] = y;
          point++;
          if (x < west) west = x;
          if (x > east) east = x;
          if (y < south) south = y;
          if (y > north) north = y;
        }
      }
    }
    layer.boxes.set([west, south, east, north], f * 4);
  }
  layer.parts[count] = part;
  layer.rings[partCount] = ring;
  layer.points[ringCount] = point;
  return layer;
}

export function packedTransferables(layer: PackedLayer): ArrayBuffer[] {
  return [layer.kinds, layer.ids, layer.parts, layer.rings, layer.points, layer.xy, layer.boxes]
    .map((array) => array.buffer as ArrayBuffer);
}

function ringAt(layer: PackedLayer, r: number): Pair[] {
  const { xy } = layer;
  const out: Pair[] = new Array(layer.points[r + 1] - layer.points[r]);
  for (let i = layer.points[r], k = 0; i < layer.points[r + 1]; i++, k++) out[k] = [xy[i * 2], xy[i * 2 + 1]];
  return out;
}

function ringsOfPart(layer: PackedLayer, p: number): Pair[][] {
  const out: Pair[][] = [];
  for (let r = layer.rings[p]; r < layer.rings[p + 1]; r++) out.push(ringAt(layer, r));
  return out;
}

/** Feature f as GeoJSON, a new object each call (its properties are the packed layer's own). */
export function unpackFeature(layer: PackedLayer, f: number): GeoFeature {
  const kind = layer.kinds[f];
  const first = layer.parts[f];
  let coordinates: unknown;
  switch (kind) {
    case 0: coordinates = [layer.xy[layer.points[layer.rings[first]] * 2], layer.xy[layer.points[layer.rings[first]] * 2 + 1]]; break;
    case 1: case 2: coordinates = ringAt(layer, layer.rings[first]); break;
    case 3: case 4: coordinates = ringsOfPart(layer, first); break;
    default: {
      const polygons: Pair[][][] = [];
      for (let p = first; p < layer.parts[f + 1]; p++) polygons.push(ringsOfPart(layer, p));
      coordinates = polygons;
    }
  }
  const out: GeoFeature = { type: 'Feature', geometry: { type: KINDS[kind] as Kind, coordinates }, properties: layer.properties[f] };
  if (!Number.isNaN(layer.ids[f])) out.id = layer.ids[f];
  return out;
}

/** The whole layer as GeoJSON. */
export function unpackLayer(layer: PackedLayer): GeoFeature[] {
  const out: GeoFeature[] = new Array(layer.count);
  for (let f = 0; f < layer.count; f++) out[f] = unpackFeature(layer, f);
  return out;
}

/** Whether lng/lat is inside feature f's bounding box widened by `pad` degrees. */
export function inPackedBox(layer: PackedLayer, f: number, lng: number, lat: number, padLng = 0, padLat = padLng) {
  const b = f * 4;
  return lng >= layer.boxes[b] - padLng && lng <= layer.boxes[b + 2] + padLng
    && lat >= layer.boxes[b + 1] - padLat && lat <= layer.boxes[b + 3] + padLat;
}

function insideRing(layer: PackedLayer, r: number, lng: number, lat: number) {
  const { xy } = layer;
  const start = layer.points[r], end = layer.points[r + 1];
  let hit = false;
  for (let i = start, j = end - 1; i < end; j = i++) {
    const ax = xy[i * 2], ay = xy[i * 2 + 1], bx = xy[j * 2], by = xy[j * 2 + 1];
    if ((ay > lat) !== (by > lat) && lng < (bx - ax) * (lat - ay) / (by - ay) + ax) hit = !hit;
  }
  return hit;
}

/** lng/lat inside polygon feature f (in an outer ring and none of its holes); false for points and lines. */
export function packedContains(layer: PackedLayer, f: number, lng: number, lat: number) {
  const kind = layer.kinds[f];
  if (kind !== POLYGON && kind !== MULTI_POLYGON) return false;
  if (!inPackedBox(layer, f, lng, lat)) return false;
  for (let p = layer.parts[f]; p < layer.parts[f + 1]; p++) {
    const outer = layer.rings[p], end = layer.rings[p + 1];
    if (outer >= end || !insideRing(layer, outer, lng, lat)) continue;
    let inHole = false;
    for (let r = outer + 1; r < end && !inHole; r++) inHole = insideRing(layer, r, lng, lat);
    if (!inHole) return true;
  }
  return false;
}

/**
 * Whether lng/lat is within `half` metres of line feature f (a LineString or MultiLineString;
 * false for other kinds). `kx`, `ky`: metres per degree of longitude and latitude there.
 */
export function packedLineWithin(layer: PackedLayer, f: number, lng: number, lat: number, half: number, kx: number, ky: number) {
  const kind = layer.kinds[f];
  if (kind !== 2 && kind !== 3) return false;
  if (!inPackedBox(layer, f, lng, lat, half / kx, half / ky)) return false;
  const { xy } = layer;
  for (let p = layer.parts[f]; p < layer.parts[f + 1]; p++) {
    for (let r = layer.rings[p]; r < layer.rings[p + 1]; r++) {
      for (let i = layer.points[r] + 1; i < layer.points[r + 1]; i++) {
        const ax = (xy[i * 2 - 2] - lng) * kx, ay = (xy[i * 2 - 1] - lat) * ky;
        const dx = (xy[i * 2] - xy[i * 2 - 2]) * kx, dy = (xy[i * 2 + 1] - xy[i * 2 - 1]) * ky;
        const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
        if (Math.hypot(ax + dx * t, ay + dy * t) <= half) return true;
      }
    }
  }
  return false;
}
