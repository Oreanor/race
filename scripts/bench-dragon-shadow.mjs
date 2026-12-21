// Isolate the CPU cost of silhouette preparation and repaint. No Canvas raster/GPU.
import '../tests/register-game.mjs';
import * as THREE from 'three';
import {createHash} from 'node:crypto';
const {buildDragon}=await import('../src/rendering/vehicleLayer/dragonModel.ts');
const {LizardShadow}=await import('../src/rendering/vehicleLayer/lizardShadow.ts');
let seed=3;
Math.random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
let points;
const vertex=(x,y)=>points?.push(x,y);
globalThis.document={createElement:()=>({getContext:()=>({
  beginPath(){},save(){},restore(){},clip(){},fillRect(){},moveTo:vertex,lineTo:vertex,closePath(){},fill(){},
})})};
const variants={current:LizardShadow};
if(process.argv.includes('--pair')){
  const {previous}=await import('./bench-previous.mjs');
  variants.before=(await previous('src/rendering/vehicleLayer/lizardShadow.ts')).LizardShadow;
}
const results=Object.fromEntries(Object.keys(variants).map(k=>[k,{cold:[],warm:[],hash:createHash('sha256')}]));
for(let rep=0;rep<24;rep++){
  const model=buildDragon().root;
  const order=Object.keys(variants);
  for(const name of rep%2?order.reverse():order){
  const {cold,warm,hash}=results[name];
  const start=performance.now(), shadow=new variants[name](model);
  if(rep>=3)cold.push(performance.now()-start);
  const plane=new THREE.Mesh(new THREE.PlaneGeometry(),new THREE.MeshBasicMaterial());
  const owner={position:[0,0],altitude:3,heading:0}, offset=new THREE.Vector3();
  const floor={point:owner.position,altitude:0,normal:[0,1,0]};
  for(let i=0;i<60;i++){
    owner.heading=i*.4;
    points=rep===0?[]:undefined;
    const t=performance.now();
    shadow.draw(plane,owner,floor,[.5,.7,-.5],offset,0);
    if(rep>=3)warm.push(performance.now()-t);
    if(points)hash.update(new Float64Array(points));
  }
  shadow.dispose();
  }
}
const stats=a=>[.5,.95,.99,1].map(p=>+a.sort((x,y)=>x-y)[Math.ceil(a.length*p)-1].toFixed(4));
for(const [name,{cold,warm,hash}] of Object.entries(results))
  console.log(JSON.stringify({name,cold:stats(cold),warm:stats(warm),digest:hash.digest('hex')}));
