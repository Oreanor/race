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

/** An airport apron from the `aeroway` layer: its middle and its rough size (m²). */
export type Apron = { id: string; position: Position; area: number };
/** A parked plane's place on an apron, with the way its nose points (radians from north). */
export type PlaneStand = { id: string; position: Position; heading: number };

/** planes stand on aprons this close to the airport's label (m) */
const APRON_REACH_M = 4000;
/** the airfield we are on or near: within this of its label (m) */
const AIRFIELD_NEAR_M = 3500;
/** aprons with planes per airport, and planes on each */
const APRONS_WITH_PLANES = 2;
const PLANES_PER_APRON = 2;
/** between two planes standing side by side (m): the fighter is about 10 m across */
const PLANE_GAP_M = 22;
/** an apron smaller than this (m²) is a helipad or a stand for one plane */
const APRON_MIN_AREA = 3000;

/** Aprons from the `aeroway` layer (polygons of class apron), the big ones. */
export function apronsFromFeatures(features: Feature[]): Apron[] {
  const out: Apron[] = [];
  for (const f of features) {
    if (String(f.properties?.class ?? '') !== 'apron') continue;
    const g = f.geometry;
    const ring = g.type === 'Polygon' ? (g.coordinates as Position[][])[0] : g.type === 'MultiPolygon' ? (g.coordinates as Position[][][])[0]?.[0] : null;
    if (!ring?.length) continue;
    const position = pointOf(f);
    if (!position) continue;
    // a shoelace area in metres, on the flat about the middle
    const kx = 111_320 * Math.cos(position[1] * Math.PI / 180), ky = 110_540;
    let area = 0;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], b = ring[(i + 1) % ring.length];
      area += (a[0] - position[0]) * kx * (b[1] - position[1]) * ky - (b[0] - position[0]) * kx * (a[1] - position[1]) * ky;
    }
    area = Math.abs(area) / 2;
    if (area < APRON_MIN_AREA) continue;
    out.push({ id: `apron:${position[0].toFixed(4)},${position[1].toFixed(4)}`, position, area });
  }
  return out;
}

/**
 * Where planes stand at the airports near `here`: on the airport's biggest aprons, a couple
 * side by side on each; an airport with no apron in the data has them by its label.
 * The same everywhere for everybody (only the map data decides).
 */
export function planeStands(here: Position, hubs: Iterable<Hub>, aprons: Iterable<Apron>): PlaneStand[] {
  const all = [...aprons];
  const out: PlaneStand[] = [];
  for (const hub of hubs) {
    if (hub.kind !== 'airport' || kilometres(here, hub.position) * 1000 > AIRFIELD_NEAR_M) continue;
    const near = all.filter((apron) => kilometres(apron.position, hub.position) * 1000 < APRON_REACH_M)
      .sort((a, b) => b.area - a.area || a.id.localeCompare(b.id))
      .slice(0, APRONS_WITH_PLANES);
    const spots = near.length ? near.map((apron) => ({ id: apron.id, position: apron.position })) : [{ id: hub.id, position: hub.position }];
    for (const spot of spots) {
      const kx = 111_320 * Math.cos(spot.position[1] * Math.PI / 180);
      for (let k = 0; k < PLANES_PER_APRON; k++) {
        const east = (k - (PLANES_PER_APRON - 1) / 2) * PLANE_GAP_M;
        out.push({ id: `plane:${spot.id}:${k}`, position: [spot.position[0] + east / kx, spot.position[1]], heading: 0 });
      }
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
