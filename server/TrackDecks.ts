import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { sharedTrackHole, type SharedHole, type TrackHole } from '../src/game/Trains.ts';
import { offsetPosition, type Position } from '../src/game/VehicleController.ts';
import { clipCraterSpoke, deckRise } from '../src/game/mech/craterRim.ts';
import { mercatorX, mercatorY, tileAt, tileCorner, tileSpan } from '../src/world3d/mercator.ts';
import { buildRoadSurface, surfaceHeight, type RoadSurfaceData } from '../src/world3d/tiles/roadSurface.ts';
import { gridGround } from '../src/world3d/tiles/gridGround.ts';

// No tile downloads, client polygons or geometry building on the relay tick.
export class TrackDecks {
  private tiles = new Map<string,{surface: RoadSurfaceData; bed?: Float32Array}>();

  static load(file = new URL('./track-decks.json.gz',import.meta.url)) {
    const data = JSON.parse(gunzipSync(readFileSync(file)).toString());
    if (data.format !== 2) throw Error('Unsupported track deck format');
    const decks = new TrackDecks();
    function unpack(base64: string) {
      const bytes = Buffer.from(base64,'base64');
      return new Float32Array(bytes.buffer,bytes.byteOffset,bytes.length/4);
    }
    for (const [key,[deck,terrain]] of Object.entries<[string,string]>(data.decks)) {
      const triangles = unpack(deck), bed = unpack(terrain);
      if (triangles.length%9 || bed.length!==(triangles.length ? 65*65 : 0)) throw Error('Incomplete deck tile');
      decks.tiles.set(key,{surface:buildRoadSurface(triangles),bed});
    }
    return decks;
  }

  add(x: number, y: number, surface: RoadSurfaceData) {
    this.tiles.set(x+'-'+y,{surface});
  }

  fit(hole: SharedHole): TrackHole {
    const full = sharedTrackHole(hole);
    const [lng,lat] = hole.position, tile = tileAt(lng,lat,14);
    const tileData = this.tiles.get(tile.x+'-'+tile.y);
    if (!tileData) return full;
    const span = tileSpan(tile.z);
    let missing = false;
    const elevated = (x: number,z: number,level: number) => {
      const dx = Math.floor(x/span), dz = Math.floor(z/span);
      const part = dx || dz ? this.tiles.get((tile.x+dx)+'-'+(tile.y+dz)) : tileData;
      if (!part) { missing = true; return null; }
      const {surface,bed} = part;
      x -= dx*span;
      z -= dz*span;
      const deck = surfaceHeight(surface,x,z,level,'deck');
      return deck!=null && bed && deck-gridGround(bed,64,x/span,z/span)<0.3 ? null : deck;
    };
    const [cx,cy] = tileCorner(tile), x = mercatorX(lng)-cx, z = cy-mercatorY(lat);
    const h = elevated(x,z,hole.altitude);
    if (h==null || Math.abs(h-hole.altitude)>1.5) return full;
    const sample = (e: number,n: number) => {
      const [a,b] = offsetPosition(hole.position,e,n);
      return deckRise(h,elevated(mercatorX(a)-cx,cy-mercatorY(b),h),e,n);
    };
    const rim: Position[] = [], rimRise: number[] = [];
    for (const [east,north] of full.rim!) {
      const e=Math.fround(east), n=Math.fround(north);
      const {t,y} = clipCraterSpoke(e,n,sample);
      // An unknown neighbour is not a proven gap in the bridge.
      if (missing) return full;
      rim.push([Math.fround(e*t),Math.fround(n*t)]);
      rimRise.push(Math.fround(y));
    }
    return {...full,altitude:h,rim,rimRise};
  }
}
