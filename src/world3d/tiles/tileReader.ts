// Reading a build's vector tiles. The tile and the eight around it are looked through by some
// twenty steps, and every look decoded what it asked for again: a tile's buildings were read four
// times over, into an object a point, and each of its roads twenty times. Here the buildings are
// decoded once, into flat arrays of numbers, and any other feature when it is first asked for.

import { VectorTile, classifyRings, type VectorTileFeature, type VectorTileLayer } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';

/** The package undoes a coordinate's zigzag with a remainder and a division, both in floating
 * point: half the time of decoding a tile. In whole numbers the points stay small integers too. */
class TileReader extends PbfReader {
  readSVarint() {
    const n = this.readVarint();
    return n < 0x80000000 ? (n >>> 1) ^ -(n & 1) : n % 2 === 1 ? (n + 1) / -2 : n / 2;
  }
}

/** What a tile was read from: a neighbour's bytes stay in the worker from one build to the next. */
const bytesOf = new WeakMap<VectorTile, ArrayBuffer | Uint8Array>();

/** With `keep` a feature is decoded once and stays with the tile, tags and points: everybody is
 * handed the same one and may only read it. (openBuildingPassages alone changes the tags of a few
 * roads, each time in the same way.) */
export function readVectorTile(bytes: ArrayBuffer | Uint8Array, keep = false): VectorTile {
  const vt = new VectorTile(new TileReader(bytes));
  bytesOf.set(vt, bytes);
  if (keep) for (const layer of Object.values(vt.layers)) {
    anew.set(layer, layer.feature.bind(layer));
    keepFeatures(layer);
  }
  return vt;
}

/** A layer that keeps its features still reads one anew for whoever needs it only once. */
const anew = new WeakMap<VectorTileLayer, VectorTileLayer['feature']>();

function keepFeatures(layer: VectorTileLayer) {
  const read = layer.feature.bind(layer), made = new Map<number, VectorTileFeature>();
  layer.feature = i => {
    let feature = made.get(i);
    if (!feature) made.set(i, feature = keepPoints(read(i)));
    return feature;
  };
}

function keepPoints(feature: VectorTileFeature) {
  const load = feature.loadGeometry.bind(feature);
  let lines: ReturnType<typeof load> | undefined;
  feature.loadGeometry = () => lines ??= load();
  return feature;
}

type Numbers = Int16Array | Float64Array;
/** The buildings of a tile in its own units, polygon by polygon as classifyRings parts them. */
export type Outlines = {
  /** feature f has the polygons from polygons[f] up to polygons[f + 1]: none if it is no area */
  polygons: Uint32Array;
  /** polygon p has the rings from rings[p] up to rings[p + 1]: its outline, then the holes in it */
  rings: Uint32Array;
  /** ring r has the points from points[r] up to points[r + 1], the first one again at the end */
  points: Uint32Array;
  /** x, y of every point */
  xy: Numbers;
  /** x0, y0, x1, y1 round the outline of every polygon */
  boxes: Numbers;
  /** the same round everything a feature has */
  extents: Numbers;
};

const decoded = new WeakMap<object, Outlines>();

/** Decoded when first asked for, and kept as long as the bytes the tile came from. */
export function outlinesOf(vt: VectorTile): Outlines | null {
  const layer = vt.layers.building;
  if (!layer) return null;
  const key = bytesOf.get(vt) ?? layer;
  let known = decoded.get(key);
  if (!known) {
    // (a tile read elsewhere, by a script or a test: whoever wants the tags next gets the same features)
    if (key === layer) keepFeatures(layer);
    decoded.set(key, known = decodeOutlines(layer));
  }
  return known;
}

/** The points of ring r, as the package gives them. */
export function outlinePoints({ points, xy }: Outlines, r: number) {
  const out: { x: number; y: number }[] = [];
  for (let i = points[r]; i < points[r + 1]; i++) out.push({ x: xy[i * 2], y: xy[i * 2 + 1] });
  return out;
}

function decodeOutlines(layer: VectorTile['layers'][string]): Outlines {
  const count = layer.length, polygons = new Uint32Array(count + 1), read = anew.get(layer) ?? layer.feature.bind(layer);
  const rings: number[] = [], points: number[] = [], xy: number[] = [], boxes: number[] = [], extents: number[] = [];
  // (a tile's own coordinates always fit: only one made up for a test has fractions)
  let whole = true;
  for (let f = 0; f < count; f++) {
    polygons[f] = rings.length;
    const feature = read(f);
    let fx0 = Infinity, fy0 = Infinity, fx1 = -Infinity, fy1 = -Infinity;
    if (feature.type === 3) {
      const geometry = feature.loadGeometry();
      for (const ring of geometry) for (const { x, y } of ring) {
        if (x < fx0) fx0 = x;
        if (x > fx1) fx1 = x;
        if (y < fy0) fy0 = y;
        if (y > fy1) fy1 = y;
      }
      for (const polygon of classifyRings(geometry)) {
        if (!polygon.length) continue;
        rings.push(points.length);
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (let r = 0; r < polygon.length; r++) {
          points.push(xy.length / 2);
          for (const { x, y } of polygon[r]) {
            xy.push(x, y);
            if (x << 16 >> 16 !== x || y << 16 >> 16 !== y) whole = false;
            if (r) continue;
            if (x < x0) x0 = x;
            if (x > x1) x1 = x;
            if (y < y0) y0 = y;
            if (y > y1) y1 = y;
          }
        }
        boxes.push(x0, y0, x1, y1);
      }
    }
    extents.push(fx0, fy0, fx1, fy1);
  }
  polygons[count] = rings.length;
  rings.push(points.length);
  points.push(xy.length / 2);
  const Numbers = whole ? Int16Array : Float64Array;
  return { polygons, rings: Uint32Array.from(rings), points: Uint32Array.from(points),
    xy: Numbers.from(xy), boxes: Numbers.from(boxes), extents: Numbers.from(extents) };
}
