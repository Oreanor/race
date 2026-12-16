// node --experimental-strip-types scripts/audit-corcovado.mjs [--check]
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import sharp from 'sharp';
import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import { LANDMARKS } from '../src/world3d/landmarks/registry.ts';
import { tileAt, tileCorner, tileSpan, mercatorX, mercatorY } from '../src/world3d/mercator.ts';
import { decodeTerrarium, sampleDem } from '../src/world3d/tiles/dem.ts';
import { buildGround, surveyGround } from '../src/world3d/tiles/groundVector.ts';
import { buildWorldTile, gridGround } from '../src/world3d/tiles/worldTile.ts';
import { ROAD_CLEARANCE, ROAD_CREST_GIVE, ROAD_GRADE } from '../src/world3d/tiles/roadNetwork.ts';
import { railKind } from '../src/world3d/tiles/roadStyle.ts';
import { version } from './city-samples.mjs';

const root = new URL('../node_modules/.cache/corcovado/',import.meta.url);
mkdirSync(root,{recursive:true});
async function load(file,url) {
  const path = new URL(file,root);
  if (!existsSync(path)) {
    const r = await fetch(url);
    if (!r.ok) throw Error(url+' '+r.status);
    writeFileSync(path,Buffer.from(await r.arrayBuffer()));
  }
  return readFileSync(path);
}
const {anchor} = LANDMARKS.find(l=>l.id==='christ_the_redeemer');
const scale = Math.cos(anchor[1]*Math.PI/180);
const tile = tileAt(...anchor,14);
const path = t => [t.z,t.x,t.y].join('/');
const bytes = await load('map.pbf','https://tiles.openfreemap.org/planet/'+version+'/'+path(tile)+'.pbf');
const vt = new VectorTile(new PbfReader(bytes));
function position(t) {
  const [west,north] = tileCorner(t);
  return [(mercatorX(anchor[0])-west)/tileSpan(t.z),(north-mercatorY(anchor[1]))/tileSpan(t.z)];
}
const [u,v] = position(tile), span = tileSpan(tile.z);
function peak(data,n,center,meters,offset) {
  let best;
  for (let j=0;j<n;j++) for (let i=0;i<n;i++) {
    const east = (i+offset-center[0])*meters, north = (center[1]-j-offset)*meters;
    const distance = Math.hypot(east,north), height = data[j*n+i];
    if (distance<400 && (!best || height>best.height || (height===best.height && distance<best.distance)))
      best={east,north,distance,height};
  }
  return best;
}
const results={anchor,tile};
let dem;
for (const z of [13,14]) {
  const t = tileAt(...anchor,z);
  const bytes = await load(z===14?'dem.png':'dem13.png',
    'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/'+path(t)+'.png');
  dem = decodeTerrarium(await sharp(bytes,{ignoreIcc:true}).ensureAlpha().raw().toBuffer());
  const center=position(t).map(x=>256*x);
  results['dem'+z]={atAnchor:sampleDem(dem,...center),peak:peak(dem,256,center,tileSpan(z)*scale/256,0.5)};
}
const layer=vt.layers.mountain_peak;
results.mappedPeaks=[];
for(let i=0;i<layer.length;i++) {
  const f=layer.feature(i), [p]=f.loadGeometry()[0];
  if(f.properties.class!=='peak') continue;
  const x=p.x/layer.extent, y=p.y/layer.extent;
  if(Math.min(x,y,1-x,1-y)<0) continue;
  const distance=Math.hypot(x-u,y-v)*span*scale;
  results.mappedPeaks.push({name:f.properties.name,ele:f.properties.ele,distance,
    dem:sampleDem(dem,x*256,y*256)});
}
const noSummits={layers:{...vt.layers,mountain_peak:undefined}};
const grid=64;
const stages = {
  sampled:surveyGround(vt,span,grid,dem,scale).H,
  smoothed:buildGround(noSummits,span,grid,dem,scale,true).heights,
  restored:buildGround(vt,span,grid,dem,scale,true).heights,
};
for (const [key,h] of Object.entries(stages)) {
  const grades=[];
  const roads=vt.layers.transportation;
  for(let i=0;i<roads.length;i++) {
    const f=roads.feature(i), p=f.properties;
    if(f.type!==2 || p.brunnel || !['minor','service','secondary','tertiary','primary','track'].includes(p.class)) continue;
    for (const line of f.loadGeometry()) for (let k=1;k<line.length;k++) {
      const a=line[k-1], b=line[k], size=roads.extent;
      const length=Math.hypot(a.x-b.x,a.y-b.y)*span*scale/size;
      if(length<5 || Math.hypot((a.x+b.x)/(2*size)-u,(a.y+b.y)/(2*size)-v)*span*scale>200) continue;
      const height=p=>gridGround(h,grid,p.x/size,p.y/size);
      grades.push(Math.abs(height(a)-height(b))/length);
    }
  }
  grades.sort((a,b)=>a-b);
  results[key]={atAnchor:gridGround(h,grid,u,v),
    roads:{segments:grades.length,median:grades[Math.floor(grades.length/2)],max:grades.at(-1)},
    peak:peak(h,grid+1,[u*grid,v*grid],span*scale/grid,0)};
}
// Compare the solved road with the actual ground at its stations. The mapped
// bridge and the switchbacks at either end have different reasons to be high.
function approaches(bridges, heights) {
  const layer=vt.layers.transportation, k=span/layer.extent;
  const ramp=[], rail=[];
  for(let i=0;i<layer.length;i++) {
    const f=layer.feature(i), p=f.properties;
    if(f.type!==2 || p.brunnel) continue;
    const lines=railKind(p) ? rail : p.class==='minor' ? ramp : null;
    if(!lines) continue;
    for (const line of f.loadGeometry()) for (let j=1;j<line.length;j++) {
      const a=line[j-1], b=line[j];
      lines.push([a.x*k,a.y*k,(b.x-a.x)*k,(b.y-a.y)*k]);
    }
  }
  function onAxis(lines,x,z) {
    return lines.some(([ax,az,dx,dz])=>{
      const t=Math.max(0,Math.min(1,((x-ax)*dx+(z-az)*dz)/(dx*dx+dz*dz||1)));
      return Math.hypot(x-ax-t*dx,z-az-t*dz)<0.01;
    });
  }
  const lift=(x,z,h)=>h-gridGround(heights,grid,x/span,z/span);
  let maxLift=0, length=0, lengthOver5m=0, railSeparation=null;
  for (let i=0;i<bridges.length;i+=7) {
    const [x,z,bx,bz,,h,bh]=bridges.subarray(i,i+7);
    if(Math.hypot(x/span-u,z/span-v)*span*scale>200) continue;
    if(onAxis(rail,x,z)) railSeparation=lift(x,z,h);
    if(!onAxis(ramp,(x+bx)/2,(z+bz)/2)) continue;
    const d=Math.hypot(bx-x,bz-z)*scale;
    const a=lift(x,z,h), b=lift(bx,bz,bh), low=Math.min(a,b), high=Math.max(a,b);
    length+=d;
    // The retaining wall interpolates both its top and its base between stations.
    if(high>5) lengthOver5m+=low>=5 ? d : d*(high-5)/(high-low);
    maxLift=Math.max(maxLift,high);
  }
  return {length,lengthOver5m,maxLift,railSeparation};
}
for (const lite of [true,false]) {
  const {ground,bridges}=buildWorldTile(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength),
    tile,{grid,chunks:4,region:'Brazil',dem,lite,inset:0});
  results[lite?'lite':'full']={atAnchor:gridGround(ground.heights,grid,u,v),
    drive:gridGround(ground.driveHeights,grid,u,v)};
  if(!lite) results.approaches=approaches(bridges,ground.heights);
}
// Compare the surrounding slopes, excluding the disputed summit. The GLO-30
// COG tie point is the centre of pixel (0,0) at 44 W, 22 S, one arcsecond per pixel.
if (process.argv.includes('--copernicus')) {
  const name='Copernicus_DSM_COG_10_S23_00_W044_00_DEM';
  const file=await load('cop.tif','https://copernicus-dem-30m.s3.amazonaws.com/'+name+'/'+name+'.tif');
  const left=2800,top=3385,n=88;
  const raw=await sharp(file).extract({left,top,width:n,height:n}).toColourspace('b-w')
    .raw({depth:'float'}).toBuffer();
  const heights=new Float32Array(raw.buffer,raw.byteOffset,n*n);
  const [west,north]=tileCorner(tile), pixel=span*scale/256;
  const samples=[];
  let high=null;
  for(let j=0;j<n;j++) for(let i=0;i<n;i++) {
    const x=(mercatorX(-44+(left+i)/3600)-west)/span*256;
    const y=(north-mercatorY(-22-(top+j)/3600))/span*256;
    const east=(x-256*u)*pixel, northM=(256*v-y)*pixel, distance=Math.hypot(east,northM);
    const h=heights[j*n+i];
    if(distance<400 && (!high || h>high.height)) high={height:h,east,north:northM,distance};
    if(distance>=300 && Math.min(x,y,256-x,256-y)>22) samples.push({x,y,h});
  }
  function error(east,north) {
    let sum=0;
    for (const p of samples) sum+=Math.abs(p.h-sampleDem(dem,p.x+east/pixel,p.y-north/pixel));
    return sum/samples.length;
  }
  let best={mae:Infinity};
  for(let e=-160;e<=160;e+=5) for(let north=-160;north<=160;north+=5) {
    const mae=error(e,north);
    if(mae<best.mae) best={east:e,north,mae};
  }
  results.copernicus={high,samples:samples.length,unshifted:error(0,0),best,
    alignedBySummit:error(results.dem14.peak.east,results.dem14.peak.north)};
}
console.log(JSON.stringify(results,(_,v)=>typeof v==='number'?+v.toFixed(6):v,2));
if(process.argv.includes('--check')) {
  assert.deepEqual(results.lite,results.full);
  assert.equal(results.full.atAnchor,710);
  assert.equal(results.full.drive,710);
  assert.ok(results.restored.roads.median<=ROAD_GRADE);
  assert.ok(results.approaches.length>0 && results.approaches.maxLift<7);
  assert.ok(results.approaches.railSeparation>=ROAD_CLEARANCE-ROAD_CREST_GIVE);
}
