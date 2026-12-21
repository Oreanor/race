import type { VectorTile } from '@mapbox/vector-tile';
import { segmentDistance } from './roadNetwork.ts';
import { civicKind } from './civicSites.ts';
import { industrialPoint } from './industrialSites.ts';
import { SKINS } from '../buildings/skins.ts';
import { fitsPublic, isPublicUse, publicKind, type PublicUse } from './publicSites.ts';

type Pt = [number, number];
type Tags = Record<string, unknown>;
export const FUTURE = 1 << SKINS.indexOf('futuristic');
export const CLASSIC = 31 ^ FUTURE;
export type Venue = 'mall' | 'castle' | 'palace' | 'theatre' | 'museum' | PublicUse;
export type VenuePoint = { x: number; y: number; kind: Venue };

/** Match the whole complex. A mall's own label can be on an upper storey.
 * The castle layer also contains stately homes and archaeological sites. */
export function venueKind(p: Tags): Venue | undefined {
  if (p.amenity === 'place_of_worship' || p.religion || p.ruins === 'yes' || p.disused === 'yes') return;
  const tag = p.historic || p.shop || p.subclass || p.tourism || p.amenity || p.building || p.class;
  if (tag === 'mall' || tag === 'shopping_centre' || tag === 'shopping_center') return 'mall';
  if (!p.historic && !p.castle_type && (!p.indoor || p.indoor==='no') && Number(p.level ?? 0)===0) {
    const use=publicKind(p);
    if (use) return use;
  }
  if (tag !== 'castle' && tag !== 'palace' && tag !== 'theatre' && tag !== 'museum') return;
  if ((p.indoor && p.indoor !== 'no') || Number(p.level ?? 0) !== 0 || civicKind(p) || industrialPoint(p)) return;
  if (p.castle_type && p.castle_type !== 'defensive' && p.castle_type !== 'palace') return;
  const names = [p.name,p['name:en'],p['name:ru']].filter(Boolean).join(' ').toLowerCase();
  if (/(?:cathedral|synagogue|mosque|temple|religio|chapel|храм|мечеть|религи|церкв|собор|монастыр|усадьб|крепост)/.test(names)) return;
  if (/(?:^|[^\p{L}])(?:fort|forte|fortaleza|fuerte|fortress|forteresse|citadel|форт|крепость|равелин|цитадель|кремль|villa|manor|quinta|moradia|embassy|hotel|вилла|отель|усадьба|особняк|руины|ruins?|ruínas|abbey|monastery|church|собор|монастырь|церковь)(?!\p{L})/u.test(names)) return;
  const palace = tag === 'palace' || p.castle_type === 'palace'
    || /(?:^|[^\p{L}])(?:palace|palais|pal[aá]cio|palazzo|дворец)(?!\p{L})/u.test(names);
  const castle = p.building === 'castle' || p.castle_type === 'defensive'
    || /(?:^|[^\p{L}])(?:castle|castelo|castillo|castello|castelul|zamek|замок)(?!\p{L})/u.test(names);
  if (tag === 'theatre' || tag === 'museum') {
    if (castle || palace) return;
    return tag;
  }
  if (palace !== castle) return palace ? 'palace' : 'castle';
}

/** Markers in the same 4096-unit grid as the welded buildings. */
export function venuePoints(tile: VectorTile) {
  const points: VenuePoint[] = [], layer = tile.layers.poi;
  if (layer) for (let i=0; i<layer.length; i++) {
    const f = layer.feature(i);
    if (f.type !== 1) continue;
    const kind = venueKind(f.properties);
    if (!kind) continue;
    const p = f.loadGeometry()[0]?.[0];
    if (p && p.x >= 0 && p.y >= 0 && p.x < layer.extent && p.y < layer.extent)
      points.push({kind,x:p.x*4096/layer.extent,y:p.y*4096/layer.extent});
  }
  return points;
}

function inside(x: number,y: number,ring: Pt[]) {
  let hit = false;
  for (let i=0,j=ring.length-1; i<ring.length; j=i++) {
    const a=ring[i], b=ring[j];
    if ((a[1]>y)!==(b[1]>y) && x < (b[0]-a[0])*(y-a[1])/(b[1]-a[1])+a[0]) hit = !hit;
  }
  return hit;
}

export function venueAt(points: VenuePoint[], ring: Pt[]) {
  // Conflicting labels on the same outline are not a reliable match.
  let kind: Venue | undefined;
  for (const p of points) if (inside(p.x,p.y,ring)) {
    // A museum housed in a palace uses the palace's architecture.
    if (kind==='palace' && p.kind==='museum') continue;
    if (kind==='museum' && p.kind==='palace') { kind='palace'; continue; }
    if (kind && kind !== p.kind) return;
    kind = p.kind;
  }
  return kind;
}

export function venueUse(props: Tags, kind: Venue | undefined, area: number, height: number) {
  if (height < 3.8 || height > 60 || area < 120) return;
  const tag = props.building || props['building:part'];
  if (tag && !/^(?:building|yes|retail|commercial|mall|shopping_cent(?:re|er)|castle|palace|public|museum|theatre|school|hospital|police|fire_station|train_station|car_repair|terminal)$/.test(String(tag))) return;
  if (props.amenity === 'place_of_worship' || props.religion || props.ruins === 'yes' || props.disused === 'yes') return;
  const explicit = venueKind(props);
  if (explicit && kind && explicit !== kind) return;
  if (!explicit && (props.historic || props.castle_type)) return;
  const use = explicit ?? kind;
  if (use && isPublicUse(use)) return fitsPublic(use,area,height) ? use : undefined;
  if (use === 'mall') return area >= 850 && height <= 42 ? use : undefined;
  if (use === 'theatre' || use === 'museum') return area >= 1050 && height <= 45 ? use : undefined;
  return use;
}

/** Interior clearance from all walls, including any courtyard. */
export function clearance(x: number, z: number, rings: Pt[][]) {
  if (!inside(x,z,rings[0]) || rings.slice(1).some(ring=>inside(x,z,ring))) return 0;
  let d = Infinity;
  for (const ring of rings) for (let i=0; i<ring.length; i++)
    d = Math.min(d,segmentDistance(x,z,ring[i],ring[(i+1)%ring.length]));
  return d;
}
