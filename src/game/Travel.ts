import type { Position } from './VehicleController.ts';

// Ports, airports and railway stations at real OSM locations. Reach one, buy a
// ticket to any city in the world and arrive there instantly. Prices are the
// same rule everywhere: great-circle kilometres × the tariff of the transport.

export type HubKind = 'airport' | 'port' | 'station';
export type Hub = { id: string; kind: HubKind; position: Position };

/** coins per kilometre: 1000 km by sea ≈ 1000 coins; train mid, flying most */
export const TARIFF: Record<HubKind, number> = { port: 1, station: 1.2, airport: 1.5 };
/** how close to the hub point the car has to be, meters (airport labels sit in big areas; ports want the nose at the pier) */
export const HUB_REACH: Record<HubKind, number> = { airport: 350, port: 28, station: 32 };
const MIN_FARE = 50;
/** merge nearby labels of the same kind (km) */
const MERGE_KM: Record<HubKind, number> = { airport: 1.5, port: 0.3, station: 0.6 };

const R = 6371.0088;

export function kilometres(a: Position, b: Position) {
  const toRad = Math.PI / 180;
  const dLat = (b[1] - a[1]) * toRad;
  const dLng = (b[0] - a[0]) * toRad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * toRad) * Math.cos(b[1] * toRad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function ticketPrice(from: Position, to: Position, kind: HubKind) {
  return Math.max(MIN_FARE, Math.round(kilometres(from, to) * TARIFF[kind]));
}

type Feature = { geometry: { type: string; coordinates: unknown }; properties?: Record<string, unknown> | null };

function pointOf(feature: Feature): Position | null {
  const g = feature.geometry;
  if (g.type === 'Point') return g.coordinates as Position;
  const ring = g.type === 'Polygon' ? (g.coordinates as Position[][])[0] : g.type === 'MultiPolygon' ? (g.coordinates as Position[][][])[0]?.[0] : null;
  if (!ring?.length) return null;
  return [ring.reduce((s, p) => s + p[0], 0) / ring.length, ring.reduce((s, p) => s + p[1], 0) / ring.length];
}

/**
 * Airports from `aerodrome_label` (public ones: with an IATA code or a
 * public/international/regional class), ports from `poi` ferry terminals and
 * harbours, railway stations from `poi` class railway / subclass station.
 */
export function hubsFromFeatures(aerodromes: Feature[], pois: Feature[]): Hub[] {
  const out: Hub[] = [];
  const add = (kind: HubKind, position: Position | null) => {
    if (!position) return;
    if (out.some((h) => h.kind === kind && kilometres(h.position, position) < MERGE_KM[kind])) return;
    out.push({ id: `${kind}:${position[0].toFixed(4)},${position[1].toFixed(4)}`, kind, position });
  };
  for (const f of aerodromes) {
    const p = f.properties ?? {};
    const cls = String(p.class ?? '');
    if (p.iata || /international|public|regional/.test(cls)) add('airport', pointOf(f));
  }
  for (const f of pois) {
    const p = f.properties ?? {};
    const cls = String(p.class ?? ''), sub = String(p.subclass ?? '');
    if (sub === 'ferry_terminal' || cls === 'ferry_terminal' || cls === 'harbor' && /harbour|port/.test(sub)) add('port', pointOf(f));
    // main railway stations only — skip halts, tram stops, subway, entrances
    if (cls === 'railway' && sub === 'station') add('station', pointOf(f));
  }
  return out;
}

/** A military area from the `landuse` layer: its middle and its rough size (m²). */
export type Base = { id: string; position: Position; area: number };
/**
 * A vehicle standing on a military base: where, which way its nose points (radians from north), and
 * what it is (a fighter or a battle tank, stolen there with H).
 */
export type MilitaryStand = { id: string; position: Position; heading: number; carId: string };

/** the bases this near us (m) have their jets and tanks out; the nearest few of them */
const BASE_NEAR_M = 3000;
const BASES_MANNED = 4;
/** an area smaller than this (m²) is a guard post or a depot: nothing stands there */
const BASE_MIN_AREA = 4000;
/** one this big (m²) has room for jets as well as tanks */
const AIRBASE_MIN_AREA = 15000;
/** jets side by side in the middle, the fighter about 10 m across; a row of tanks off to the south */
const JETS_PER_BASE = 2;
const JET_GAP_M = 22;
const TANKS_PER_BASE = 3;
const TANK_GAP_M = 12;
const TANK_ROW_M = 40;

/** Military areas from the `landuse` layer (polygons of class military), the ones big enough to hold something. */
export function basesFromFeatures(features: Feature[]): Base[] {
  const out: Base[] = [];
  for (const f of features) {
    if (String(f.properties?.class ?? '') !== 'military') continue;
    const g = f.geometry;
    const ring = g.type === 'Polygon' ? (g.coordinates as Position[][])[0] : g.type === 'MultiPolygon' ? (g.coordinates as Position[][][])[0]?.[0] : null;
    if (!ring?.length) continue;
    const position = pointOf(f);
    if (!position) continue;
    // a shoelace area in metres, on the flat about the middle
    const kx = 111_320 * Math.cos(position[1] * Math.PI / 180), ky = 110_540;
    let area = 0;
    for (let i = 0; i < ring.length; i++) {
      const p = ring[i], q = ring[(i + 1) % ring.length];
      area += (p[0] - position[0]) * kx * (q[1] - position[1]) * ky - (q[0] - position[0]) * kx * (p[1] - position[1]) * ky;
    }
    area = Math.abs(area) / 2;
    if (area < BASE_MIN_AREA) continue;
    out.push({ id: `base:${position[0].toFixed(4)},${position[1].toFixed(4)}`, position, area });
  }
  return out;
}

/**
 * What stands on the military bases near `here`: on each, a row of tanks, and on a big one a pair of
 * jets beside them. The same everywhere for everybody (only the map data decides).
 */
export function militaryStands(here: Position, bases: Iterable<Base>, ids: { jet: string; tank: string }): MilitaryStand[] {
  const near = [...bases].map((base) => ({ base, d: kilometres(here, base.position) * 1000 }))
    .filter(({ d }) => d <= BASE_NEAR_M)
    .sort((a, b) => a.d - b.d || a.base.id.localeCompare(b.base.id))
    .slice(0, BASES_MANNED);
  const out: MilitaryStand[] = [];
  for (const { base } of near) {
    const kx = 111_320 * Math.cos(base.position[1] * Math.PI / 180), ky = 110_540;
    const at = (east: number, north: number): Position => [base.position[0] + east / kx, base.position[1] + north / ky];
    const jets = base.area >= AIRBASE_MIN_AREA ? JETS_PER_BASE : 0;
    for (let k = 0; k < jets; k++) {
      out.push({ id: `jet:${base.id}:${k}`, position: at((k - (jets - 1) / 2) * JET_GAP_M, 0), heading: 0, carId: ids.jet });
    }
    for (let k = 0; k < TANKS_PER_BASE; k++) {
      out.push({ id: `tank:${base.id}:${k}`, position: at((k - (TANKS_PER_BASE - 1) / 2) * TANK_GAP_M, jets ? -TANK_ROW_M : 0),
        heading: 0, carId: ids.tank });
    }
  }
  return out;
}

export function nearestHub(position: Position, hubs: readonly Hub[]) {
  let best: Hub | null = null;
  let distance = Infinity;
  for (const hub of hubs) {
    const d = kilometres(position, hub.position) * 1000;
    if (d < distance) { distance = d; best = hub; }
  }
  return best ? { hub: best, distance } : null;
}

export function hubAt(position: Position, hubs: readonly Hub[]) {
  for (const hub of hubs) if (kilometres(position, hub.position) * 1000 <= HUB_REACH[hub.kind]) return hub;
  return null;
}
