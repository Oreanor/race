import { classifyRings, type VectorTile } from '@mapbox/vector-tile';
import type { Candidate } from './buildTile.ts';
import type { VenuePoint } from './venueSites.ts';
import { segmentDistance } from './roadNetwork.ts';

type Tags = Record<string, unknown>;
type Point = { x: number; y: number };
export const PUBLIC_HEIGHT = { hospital: 13, school: 9, police: 8, fire: 7, station: 11, terminal: 11, workshop: 5 };
export type PublicUse = keyof typeof PUBLIC_HEIGHT;
export function isPublicUse(kind: string): kind is PublicUse {
  return Object.hasOwn(PUBLIC_HEIGHT, kind);
}

export function publicKind(p: Tags): PublicUse | undefined {
  if (p.aeroway === 'terminal' || p.class === 'aeroway' && p.subclass === 'terminal') return 'terminal';
  if (p.building === 'train_station' || p.railway === 'station' || p.class === 'railway' && p.subclass === 'station') {
    if (p.station === 'subway' || p.station === 'light_rail' || p.subway === 'yes') return;
    return 'station';
  }
  switch (p.amenity || p.shop || p.subclass || p.building || p.class) {
    case 'school': return 'school';
    case 'hospital': return 'hospital';
    case 'police': return 'police';
    case 'fire_station': return 'fire';
    case 'car_repair': return 'workshop';
  }
}

export function fitsPublic(kind: PublicUse, area: number, height: number) {
  switch (kind) {
    case 'workshop': return area >= 175 && area <= 2200 && height <= 9;
    case 'fire': return area >= 180 && height <= 22;
    case 'police': return area >= 145 && height <= 26;
    case 'school': return area >= 300 && height <= 28;
    case 'hospital': return area >= 450;
    case 'terminal': return area >= 650 && height <= 42;
    case 'station': return area >= 240 && height <= 36;
  }
}

function inside(x: number, y: number, ring: Point[]) {
  let hit = false;
  for (let i=0, j=ring.length-1; i<ring.length; j=i++) {
    const a=ring[i], b=ring[j];
    if ((a.y>y)!==(b.y>y) && x < (b.x-a.x)*(y-a.y)/(b.y-a.y)+a.x) hit = !hit;
  }
  return hit;
}

function distance(p: Point, part: Candidate) {
  if (inside(p.x,p.y,part.ring) && !part.polygon.slice(1).some(r=>inside(p.x,p.y,r))) return 0;
  let d=Infinity;
  for (const ring of part.polygon) for (let i=1;i<ring.length;i++) {
    const a=ring[i-1], b=ring[i];
    d=Math.min(d,segmentDistance(p.x,p.y,[a.x,a.y],[b.x,b.y]));
  }
  return d;
}

/** Additional evidence when the POI is in a yard, on the tracks, or missing.
 * Work in building coordinates. Never turn every annex into a main entrance. */
export function publicSites(vt: VectorTile, parts: Candidate[], points: VenuePoint[], extent: number, m: number) {
  const hints = new Map<string, PublicUse>();
  const sites: { kind: 'school' | 'hospital' | 'terminal'; polygon: Point[][] }[] = [];
  const gates: Point[] = [];
  for (const name of ['landuse','aeroway']) {
    const layer=vt.layers[name];
    if (!layer) continue;
    const pos=(p: Point)=>({x:p.x*extent/layer.extent,y:p.y*extent/layer.extent});
    for (let i=0; i<layer.length; i++) {
      const f=layer.feature(i), kind=f.properties.class;
      if (name==='aeroway' && kind==='gate' && f.type===1) {
        const p=f.loadGeometry()[0]?.[0];
        if (p) gates.push(pos(p));
      }
      if (f.type!==3 || (kind!=='school' && kind!=='hospital' && kind!=='terminal')) continue;
      for (const rings of classifyRings(f.loadGeometry())) sites.push({kind,polygon:rings.map(r=>r.map(pos))});
    }
  }
  const stations=points.filter(p=>p.kind==='station');
  if (!sites.length && !stations.length && !vt.layers.aeroway) return hints;
  const eligible=parts.filter(p=> !p.base && p.height>=3.8 && p.area*m*m>=240
    && !p.props.religion && !p.props.historic && !p.props.amenity && !p.props.shop
    && (!p.props.building || /^(yes|building|public)$/.test(String(p.props.building))));
  for (const {kind,polygon} of sites) {
    let best: Candidate | undefined;
    for (const part of eligible) {
      if (best && part.area<=best.area || !fitsPublic(kind,part.area*m*m,part.height)) continue;
      if (!inside(part.cx,part.cy,polygon[0]) || polygon.slice(1).some(r=>inside(part.cx,part.cy,r))) continue;
      if (!part.ring.every(p=>inside(p.x,p.y,polygon[0]))) continue;
      best=part;
    }
    if (best && !points.some(p=>p.kind===kind && inside(p.x,p.y,polygon[0]) && eligible.some(c=>distance(p,c)===0)))
      hints.set(best.id,kind);
  }
  // Railway labels usually sit between platforms. For an offset label require
  // a surface railway and a substantial station-side footprint, not a shelter.
  if (stations.length) {
    const layer=vt.layers.transportation;
    const rail: [number,number][][]=[];
    if (layer) for(let i=0;i<layer.length;i++) {
      const f=layer.feature(i), p=f.properties;
      if(f.type!==2 || p.class!=='rail' || p.brunnel==='tunnel' || p.subclass && p.subclass!=='rail') continue;
      for(const line of f.loadGeometry()) rail.push(line.map(q=>[q.x*extent/layer.extent,q.y*extent/layer.extent]));
    }
    for (const p of stations) {
      if (!rail.some(line=>line.some((q,i)=>i>0 && segmentDistance(p.x,p.y,line[i-1],q)*m<22))) continue;
      let best: Candidate | undefined, cost=Infinity;
      for (const part of eligible) {
        const [l,t,r,b]=part.box, area=part.area*m*m;
        if (p.x<l-36/m || p.x>r+36/m || p.y<t-36/m || p.y>b+36/m || Math.min(r-l,b-t)*m<9) continue;
        const d=distance(p,part)*m;
        if (d===0) { best=undefined; break; }
        if (d>36 || area<400 || part.height>28 || area/((r-l)*(b-t)*m*m)<.14) continue;
        const score=d+260/Math.sqrt(area);
        if (score<cost) { best=part; cost=score; }
      }
      if (best) hints.set(best.id,'station');
    }
  }
  // Boarding gates are aeroway features. Ordinary gates, information
  // terminals, helipads and aerodrome labels are not terminal buildings.
  const air=vt.layers.aeroway;
  if (air) {
    const fields: Point[][][]=[];
    let apron=false;
    for (let i=0;i<air.length;i++) {
      const feature=air.feature(i), p=feature.properties;
      if (p.class==='aerodrome' && feature.type===3) {
        for (const polygon of classifyRings(feature.loadGeometry()))
          fields.push(polygon.map(r=>r.map(q=>({x:q.x*extent/air.extent,y:q.y*extent/air.extent}))));
      }
      apron ||= p.class==='apron';
    }
    const shops: Point[]=[];
    const poi=vt.layers.poi;
    if (fields.length && apron && poi) for(let i=0;i<poi.length;i++) {
      const f=poi.feature(i);
      if (f.type!==1 || !/^(cafe|restaurant|fast_food|shop|atm|car_rental|bureau_de_change|bar)$/.test(String(f.properties.class))) continue;
      const p=f.loadGeometry()[0]?.[0];
      if(p) shops.push({x:p.x*extent/poi.extent,y:p.y*extent/poi.extent});
    }
    for(const part of eligible) {
      const area=part.area*m*m;
      if (area<1600 || part.height>42) continue;
      const [l,t,r,b]=part.box;
      const count=(ps:Point[],reach:number)=>ps.filter(p=>p.x>=l-reach/m && p.x<=r+reach/m
        && p.y>=t-reach/m && p.y<=b+reach/m && distance(p,part)*m<=reach).length;
      if (count(gates,38)>=2 || area>=5000 && fields.some(r=>inside(part.cx,part.cy,r[0])
        && !r.slice(1).some(h=>inside(part.cx,part.cy,h))) && count(shops,0)>=4) hints.set(part.id,'terminal');
    }
  }
  return hints;
}
