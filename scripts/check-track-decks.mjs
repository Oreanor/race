// Compare the rendered fan with the relay at interchanges and rail bridges.
import assert from 'node:assert/strict';
import { driver } from '../tests/transportDriver.mjs';
import { pinnedTile } from './pinned-tile.mjs';
import { TrackDecks } from '../server/TrackDecks.ts';
import { lngFromMercator,latFromMercator,tileSpan } from '../src/world3d/mercator.ts';
import {readFileSync} from 'node:fs';
import {VectorTile} from '@mapbox/vector-tile';
import {PbfReader} from 'pbf';
import {cache} from './city-samples.mjs';
import {trackKind} from '../src/game/Trains.ts';
import {surfaceHeight} from '../src/world3d/tiles/roadSurface.ts';
import { offsetPosition } from '../src/game/VehicleController.ts';
import { deckRise } from '../src/game/mech/craterRim.ts';
const {buildCrater,fitCraterToDeck}=await import('../src/rendering/vehicleLayer/wormModel.ts');
const decks=TrackDecks.load();
for(const [x,y] of [[7807,6189],[7808,6190],[7774,6277],[7800,6134]]){
  const data=await pinnedTile(x,y,'Portugal');
  const {triangles:t,groundEnd}=data.roadSurface, [cx,cy]=data.corner;
  const {game:{map}}=driver(data,[lngFromMercator(cx),latFromMercator(cy)]);
  const costs=[];
  let total=0,mismatched=0,max=0,railSamples=0;
  const samples=[];
  const stride=9*Math.max(1,Math.floor((t.length-groundEnd)/9/120));
  for(let i=groundEnd;i<t.length;i+=stride){
    const c=j=>(t[i+j]+t[i+j+3]+t[i+j+6])/3;
    samples.push([c(0),c(2),c(1),false]);
  }
  const layer=new VectorTile(new PbfReader(readFileSync(cache+x+'-'+y+'.pbf'))).layers.transportation;
  const span=tileSpan(14), unit=span/layer.extent;
  for(let i=0;i<layer.length;i++){
    const feature=layer.feature(i), props=feature.properties;
    if(!trackKind(props)||props.brunnel!=='bridge')continue;
    for(const line of feature.loadGeometry())for(let k=1;k<line.length;k++){
      const a=line[k-1],b=line[k];
      const n=Math.ceil(Math.hypot(b.x-a.x,b.y-a.y)*unit/12);
      for(let j=0;j<n;j++){
        const u=(a.x+(b.x-a.x)*(j+.5)/n)*unit, v=(a.y+(b.y-a.y)*(j+.5)/n)*unit;
        const h=surfaceHeight(data.roadSurface,u,v,undefined,'deck');
        if(h!=null)samples.push([u,v,h,true]);
      }
    }
  }
  for(const [i,[u,v,h,rail]] of samples.entries()){
    // The local driver above contains a single tile. Seam cases have a separate two-tile test.
    if(Math.min(u,v,span-u,span-v)*data.metersScale<11)continue;
    const p=[lngFromMercator(cx+u),latFromMercator(cy-v)];
    const altitude=map.groundAt(p,h);
    if(altitude==null || !map.isDeckAt(p,altitude))continue;
    const start=performance.now();
    const cut=decks.fit({id:i,position:p,altitude});
    costs.push(performance.now()-start);
    if(!cut.rimRise)continue;
    if(rail)railSamples++;
    const g=fitCraterToDeck(buildCrater(i,true),(e,n)=>{
      const q=offsetPosition(p,e,n), h=map.groundAt(q,altitude);
      return h!=null && map.isDeckAt(q,h) ? deckRise(altitude,h,e,n) : null;
    });
    const pos=g.attributes.position;
    for(let k=0;k<cut.rim.length;k++){
      const delta=Math.hypot(pos.getX(k+1)+cut.rim[k][0],pos.getZ(k+1)-cut.rim[k][1],
        pos.getY(k+1)+altitude-cut.rimRise[k]-cut.altitude);
      if(delta>.05)mismatched++;
      max=Math.max(max,delta);
      total++;
    }
    g.dispose();
  }
  costs.sort((a,b)=>a-b);
  console.log(JSON.stringify({x,y,attempted:costs.length,railSamples,total,mismatched,max,p95:costs[Math.floor(.95*costs.length)]}));
  assert.ok(total>180);
  assert.equal(mismatched,0);
}
