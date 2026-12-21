// CPU-only replay. No timers in the measured loop other than the batch clock.
import '../tests/register-game.mjs';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const {buildTile} = await import('../src/world3d/tiles/buildTile.ts');
const {WorldTiles} = await import('../src/world3d/map/WorldTiles.ts');
const {latFromMercator,lngFromMercator} = await import('../src/world3d/mercator.ts');
const tile = {z:14,x:7808,y:6190};
const data = buildTile(readFileSync(new URL('../tests/fixtures/coimbra-14-7808-6190.pbf',import.meta.url)),
  tile,{chunks:4,detailed:{region:'Portugal'},facadeSkin:1});
const f = data.footprints;
const world = Object.assign(Object.create(WorldTiles.prototype), {
  footprintQuery:0, tiles:new Map([['A',{key:'A',data:{buildings:data}}]]), destruction:{},
  uniforms:{uSkin:{value:1}},landmarkSolids:()=>[],
});
const point = (x,z) => [lngFromMercator(data.corner[0]+x),latFromMercator(data.corner[1]-z)];
for (const length of [4,85,1100]) {
  const rays = [];
  for(let i=0;i<600;i++){
    const b = i*181 % f.heights.length;
    const j = f.ringStart[f.buildingStart[b]]*2;
    const x = f.coords[j], z = f.coords[j+1];
    const a = i * 2.4, dx=Math.cos(a)*length/data.metersScale,dz=Math.sin(a)*length/data.metersScale;
    const h = i%2 ? 2 : 18;
    rays.push([point(x-dx*.8,z-dz*.8), h,point(x+dx*.2,z+dz*.2),2,1]);
  }
  const times = [];
  let hits = 0;
  for(let n=0;n<10;n++){
    hits = 0;
    const t = performance.now();
    for(const args of rays) if(world.raycastBuildings(...args)) hits++;
    if(n>=3) times.push(+(performance.now()-t).toFixed(3));
  }
  times.sort((a,b)=>a-b);
  console.log(JSON.stringify({length,rays:rays.length,hits,medianMs:times[3],times}));
}

// One set of simultaneous foot probes per pose. Compare the same segments,
// including misses, against the regular ray path without bridge checks.
const poses = [];
for (let i=0;i<80;i++) {
  const b = i*181 % f.heights.length, j = f.ringStart[f.buildingStart[b]]*2;
  const x = f.coords[j], z = f.coords[j+1];
  const pose = {at:point(x,z), legs:[]};
  for (let k=0;k<64;k++) {
    const p = k * 1.1, a = Math.sin(p)*7, h = 2+k%11;
    const r = Math.cos(p)*5;
    pose.legs.push([point(x+a-7,z+r),point(x+a+4,z+r),h]);
  }
  poses.push(pose);
}
const walk = batched => {
  let walls=0;
  for(const pose of poses){
    const cast = batched ? world.footWalls(pose.at,1) : (from,to,h)=>world.raycastBuildings(from,h,to,h,1);
    for (const [from,to,h] of pose.legs) if(cast(from,to,h)?.normal[1]===0) walls++;
  }
  return walls;
};
const timings = [[],[]];
for(const pose of poses){
  const cast = world.footWalls(pose.at,1);
  for (const [from,to,h] of pose.legs) {
    const ref = world.raycastBuildings(from,h,to,h,1);
    const result = cast(from,to,h);
    assert.deepEqual(result?.point, ref?.point);
    assert.deepEqual(result?.normal, ref?.normal);
    assert.equal(result?.altitude, ref?.altitude);
  }
}
for(let i=0;i<12;i++){
  for(const mode of [i%2,1-i%2]){
    const start = performance.now(), hits = walk(mode);
    const ms = +(performance.now()-start).toFixed(3);
    if(i>2) timings[mode].push(ms);
    if(i===11) console.log(JSON.stringify({batched:!!mode,poses:poses.length,probes:poses.length*64,hits,
      medianMs:timings[mode].sort((a,b)=>a-b)[4],times:timings[mode]}));
  }
}
