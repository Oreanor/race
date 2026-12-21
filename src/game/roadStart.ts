import type { ThreeMap } from '@/world3d/map/ThreeMap';
import { METERS_PER_DEGREE, type Position } from './VehicleController.ts';

const DRIVABLE_ROADS = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor', 'service']);

type Box = [number, number, number, number];
/** a road feature's lng/lat box, worked out once (a tile's features are the same objects on every read) */
const featureBoxes = new WeakMap<object, Box>();
function featureBox(feature: { geometry: { type: string; coordinates: unknown } }): Box {
  let box = featureBoxes.get(feature);
  if (box) return box;
  box = [Infinity, Infinity, -Infinity, -Infinity];
  const { type, coordinates } = feature.geometry;
  const lines = (type === 'LineString' ? [coordinates] : type === 'MultiLineString' ? coordinates : []) as Position[][];
  for (const line of lines) for (const p of line) {
    if (p[0] < box[0]) box[0] = p[0];
    if (p[1] < box[1]) box[1] = p[1];
    if (p[0] > box[2]) box[2] = p[0];
    if (p[1] > box[3]) box[3] = p[1];
  }
  featureBoxes.set(feature, box);
  return box;
}

// Project the configured start onto a nearby drivable road once, never while driving.
export function roadStart(
  map: ThreeMap,
  origin: Position,
  blocked: (position: Position, heading: number) => boolean,
  maxDistance = 350,
  /** also try places this far apart (m) along a street whose nearest point is taken */
  step = 0,
) {
  const scaleX = METERS_PER_DEGREE * Math.cos(origin[1] * Math.PI / 180);
  const scaleY = METERS_PER_DEGREE;
  let best: { position: Position; heading: number; distance: number; serviceRoad: boolean } | undefined;

  const reachX = maxDistance / scaleX, reachY = maxDistance / scaleY;
  for (const feature of map.features('transportation', origin)) {
    // a road whose box is out of reach has no point in reach (placing one shop walked every road in town)
    const box = featureBox(feature);
    if (box[0] > origin[0] + reachX || box[2] < origin[0] - reachX || box[1] > origin[1] + reachY || box[3] < origin[1] - reachY) continue;
    const roadClass = String(feature.properties?.class ?? '');
    // paved pedestrian streets and plazas look like streets and the car drives them fine
    const pedestrian = roadClass === 'path' && /^(pedestrian|living_street)$/.test(String(feature.properties?.subclass ?? ''));
    if (!DRIVABLE_ROADS.has(roadClass) && !pedestrian && roadClass !== 'track') continue;
    const lines = (feature.geometry.type === 'LineString'
      ? [feature.geometry.coordinates]
      : feature.geometry.type === 'MultiLineString'
        ? feature.geometry.coordinates
        : []) as Position[][];

    for (const line of lines) {
      for (let index = 1; index < line.length; index++) {
        const a = line[index - 1];
        const b = line[index];
        const ax = (a[0] - origin[0]) * scaleX;
        const ay = (a[1] - origin[1]) * scaleY;
        const dx = (b[0] - a[0]) * scaleX;
        const dy = (b[1] - a[1]) * scaleY;
        const along = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
        const heading = Math.atan2(dx, dy), stride = step ? step / (Math.hypot(dx, dy) || 1) : Infinity;
        // the nearest point first, then out from it both ways, as long as it can be the best
        for (const way of [0, 1, -1]) for (let n = way ? 1 : 0; ; n++) {
          const t = way ? along + way * n * stride : along;
          if (!(t >= 0 && t <= 1)) break;
          const x = ax + t * dx;
          const y = ay + t * dy;
          const distance = Math.hypot(x, y);
          if (distance > maxDistance || (best && distance >= best.distance)) break;
          const position: Position = [origin[0] + x / scaleX, origin[1] + y / scaleY];
          if (!blocked(position, heading)) { best = { position, heading, distance, serviceRoad: roadClass === 'service' }; break; }
          if (!way) break;
        }
      }
    }
  }
  return best;
}
