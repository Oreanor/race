// Offline CPU audit. Run city-samples.mjs once first, then:
// node --experimental-strip-types scripts/stress-city-tiles.mjs
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { area, cache, cities, key } from './city-samples.mjs';
import { tileSpan } from '../src/world3d/mercator.ts';
import { buildWorldTile, worldTransferables } from '../src/world3d/tiles/worldTile.ts';
import { assembleBuildings, foundationHeight } from '../src/world3d/tiles/buildingAssembly.ts';
import { decodeTerrarium, padDem, sampleDem } from '../src/world3d/tiles/dem.ts';
import { surfaceHeight } from '../src/world3d/tiles/roadSurface.ts';

const span = tileSpan(14);
const offsets = { w:[-1,0], e:[1,0], n:[0,-1], s:[0,1], nw:[-1,-1], ne:[1,-1], sw:[-1,1], se:[1,1] };
const inputs = new Map();
async function load(tile) {
  const k = key(tile);
  if (!inputs.has(k)) {
    const raw = readFileSync(cache+k+'.pbf');
    const { data, info } = await sharp(cache+k+'.png', {ignoreIcc:true}).ensureAlpha().raw().toBuffer({resolveWithObject:true});
    if (info.width!==256 || info.height!==256 || info.channels!==4) throw Error(k+' invalid DEM');
    inputs.set(k,{tile, buffer:raw.buffer.slice(raw.byteOffset,raw.byteOffset+raw.length),dem:decodeTerrarium(data)});
  }
  return inputs.get(k);
}
async function setup(tile) {
  const own = await load(tile), sides = {}, near = [];
  for (const [name,[dx,dy]] of Object.entries(offsets)) {
    const n = await load({z:14,x:tile.x+dx,y:tile.y+dy});
    sides[name] = n.dem;
    near.push({dx,dy,buffer:n.buffer,dem:n.dem});
  }
  near.sort((a,b)=>a.dy-b.dy || a.dx-b.dx);
  const sources=[own];
  for (;;) {
    const needed=[];
    assembleBuildings(sources,tile,needed);
    if (!needed.length) break;
    if (sources.length+needed.length>64) throw Error('Assembly exceeded worker limit');
    for (const t of needed) sources.push(await load(t));
  }
  return {own,sources,near,dem:padDem(own.dem,sides)};
}

function build(input,region,lite,reverse=false,withContext=true) {
  const {own:{tile,buffer},sources,near,dem}=input;
  const start = performance.now(), cpu=process.cpuUsage();
  const buildingAssemblies = assembleBuildings(reverse ? sources.slice().reverse() : sources,tile);
  for (const a of new Set(buildingAssemblies.values())) {
    if ((lite && !withContext) || a.tiles.some(t=>a.tiles.some(o=>Math.abs(t.x-o.x)>1 || Math.abs(t.y-o.y)>1)))
      a.crest=foundationHeight(a,(t,u,v)=>sampleDem(inputs.get(key(t)).dem,u*256,v*256));
  }
  const data = buildWorldTile(buffer.slice(0),tile,{grid:64,chunks:4,inset:0,dem,region,lite,buildingAssemblies,
    neighbours:lite && !withContext ? [] : reverse ? near.slice().reverse() : near});
  const bytes = worldTransferables(data).reduce((sum,b)=>sum+b.byteLength,0);
  const ms=performance.now()-start, cost=process.cpuUsage(cpu);
  const stats={ms,cpu:(cost.user+cost.system)/1000,bytes,rss:process.memoryUsage().rss};
  const {ground:g,buildings:{footprints:f},roadSurface:r}=data;
  const digest = arrays => {
    const hash=createHash('sha256');
    for (const a of arrays) hash.update(a);
    return hash.digest('hex');
  };
  const hashes={ground:digest([g.heights,g.driveHeights,g.waterLevel]),buildings:digest([f.coords,f.roofs,f.bases]),
    pavement:digest([r.triangles.subarray(0,r.groundEnd)]),decks:digest([r.triangles.subarray(r.groundEnd)])};
  const edges = {};
  for (const [side,[dx,dy]] of Object.entries(offsets).slice(0,4)) {
    const axis=dx?0:1, fixed=dx+dy>0 ? span : 0;
    const houses=[];
    for (let b=0;b<f.heights.length;b++) {
      const start=f.ringStart[f.buildingStart[b]], end=f.ringStart[f.buildingStart[b]+1];
      for (let i=start;i<end;i++) {
        const j=i+1===end ? start : i+1;
        if (Math.abs(f.coords[2*i+axis]-fixed)>.001 || Math.abs(f.coords[2*j+axis]-fixed)>.001) continue;
        const p=f.coords[2*i+1-axis],q=f.coords[2*j+1-axis];
        if (Math.abs(p-q)>.25) houses.push({lo:Math.min(p,q),hi:Math.max(p,q),base:f.bases[b],
          eaves:f.roofs[b*8],peak:f.roofs[b*8+1],crest:f.roofs[b*8+7]});
      }
    }
    const grid=Array.from({length:65},(_,i)=>{
      const j=dx ? i*65+(dx>0?64:0) : (dy>0?64:0)*65+i;
      return [g.driveHeights[j],g.heights[j],g.waterLevel[j]];
    });
    // Sample inward to avoid Float32 ambiguity at the edge. Keep disjoint
    // intervals and their heights, including stacked roads on separate levels.
    const sections={};
    for (const kind of ['ground','deck']) {
      const runs=[];
      let run;
      for (let i=0;i<8192;i++) {
        const u=(i+0.5)*span/8192, v=fixed ? span-.001 : .001;
        const h=surfaceHeight(r,dx?v:u,dx?u:v,undefined,kind);
        if (h==null) { run=null; continue; }
        if (!run) { run={start:i,h:[]}; runs.push(run); }
        run.h.push(Math.round(h*1000)/1000);
      }
      sections[kind]=runs;
    }
    edges[side]={grid,houses,...sections};
  }
  return {stats,hashes,edges,scale:data.metersScale};
}

const selected = process.argv.find(arg => arg.startsWith('--tile='))?.slice(7);
for (const city of cities) {
  inputs.clear();
  const tiles=area(city);
  for (const [i,tile] of tiles.entries()) {
    if (selected && key(tile)!==selected) continue;
    if (process.argv.includes('--profile')) {
      if (!['2621-6332','2620-6333','2621-6333'].includes(key(tile))) continue;
      const input=await setup(tile);
      console.log(key(tile),build(input,city[3],false).stats);
      continue;
    }
    const path=cache+key(tile)+'.profiles.json';
    if (process.argv.includes('--experiment')) {
      if (i!==5) continue;
      const input=await setup(tile);
      // Alternating order, warmed up, no network in the timed region.
      build(input,city[3],true);
      const pairs=[];
      for (const context of [true,false,false,true]) {
        const run=build(input,city[3],true,false,context);
        pairs.push({context,...run.stats});
        writeFileSync(cache+key(tile)+(context ? '.context' : '.control'),JSON.stringify(run));
      }
      writeFileSync(cache+key(tile)+'.times',JSON.stringify(pairs));
      console.log(city[0],pairs.map(p=>Math.round(p.ms)));
      continue;
    }
    if (process.argv.includes('--resume') && existsSync(path)) continue;
    const input=await setup(tile);
    const lite=build(input,city[3],true);
    const full=build(input,city[3],false);
    const reverse = i===5 ? build(input,city[3],false,true) : undefined;
    writeFileSync(path,JSON.stringify({tile,city:city[0],lite,full,reverse}));
    console.log(city[0],key(tile),Math.round(lite.stats.ms),Math.round(full.stats.ms));
  }
}
