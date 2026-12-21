// CPU only. Repeat exactly the same three jets and impact fan at 25 simulation ticks/s.
import '../tests/register-game.mjs';
import * as THREE from 'three';
import {createHash} from 'node:crypto';
const {WorldParticles}=await import('../src/rendering/effects/WorldParticles.ts');
const {glowLights}=await import('../src/rendering/effects/glowLights.ts');
const {DINO_GROWTH}=await import('../src/game/mech/MechSpec.ts');

const here=[-8.42994,40.21217], eye=new THREE.Vector3(1,20,7);
const mouths=[{},{},{}], normal={e:0,n:0,u:1};
function run(WorldParticles,verify){
  const pool=new WorldParticles(new THREE.Group()), times=[], digest=createHash('sha256');
  let seed=9341, peak=0, drawn=0, start=performance.now();
  Math.random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
  for(let tick=0;tick<384;tick++){
    const now=tick*40, fire=tick%128<82;
    glowLights.begin();
    const before=performance.now();
    if(fire)for(let k=0;k<3;k++){
      const e=(k-1)*8;
      pool.flameJet(here,{e,n:6,u:23},{e:e+Math.sin(tick/14)*22,n:98,u:0},now,.04,
        104*DINO_GROWTH*2.6,.2,28,normal,{e,n:2,u:24},mouths[k]);
    }
    pool.update(now,.04,here,.1,eye);
    if(fire)times.push(performance.now()-before);
    for(const batch of [pool.soft,pool.glow]){
      peak=Math.max(peak,batch.count);
      drawn+=batch.count;
      if(verify)for(const [data,n] of [[batch.pos,3],[batch.color,4],[batch.axis,3],[batch.meta,3]])
        digest.update(data.subarray(0,n*batch.count));
    }
  }
  const elapsed=performance.now()-start;
  pool.dispose();
  if(verify)console.log(JSON.stringify({peak,drawn,digest:digest.digest('hex')}));
  return {times,elapsed};
}
const random=Math.random;
try {
  const variants={current:WorldParticles};
  if(process.argv.includes('--pair')){
    const {previous}=await import('./bench-previous.mjs');
    variants.before=(await previous('src/rendering/effects/WorldParticles.ts')).WorldParticles;
  }
  const results={};
  for(const [name,ctor] of Object.entries(variants)){
    run(ctor,true);
    results[name]=[];
  }
  for(let i=0;i<24;i++){
    const names=Object.keys(variants);
    for(const name of i%2?names.reverse():names){
      const sample=run(variants[name],false);
      if(i>=4)results[name].push(sample);
    }
  }
  const stats=a=>[.5,.95,.99,1].map(p=>+a.sort((x,y)=>x-y)[Math.ceil(a.length*p)-1].toFixed(4));
  for(const [name,runs] of Object.entries(results))
    console.log(JSON.stringify({name,runs:runs.length,ms:stats(runs.map(r=>r.elapsed)),tick:stats(runs.flatMap(r=>r.times))}));
}finally{Math.random=random;}
