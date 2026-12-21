// Same seeded traffic decisions on a fixed Coimbra road network. No traffic simulation or rendering.
import '../tests/register-game.mjs';
import { readFileSync } from 'node:fs';
import { PbfReader } from 'pbf';
import { VectorTile } from '@mapbox/vector-tile';
import assert from 'node:assert/strict';
const { TrafficRoadNetwork } = await import('../src/game/TrafficBots.ts');
const tile = new VectorTile(new PbfReader(readFileSync(new URL('../tests/fixtures/coimbra-14-7808-6190.pbf',import.meta.url))));
const roads = tile.layers.transportation;
const network = new TrafficRoadNetwork();
for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++)
  network.addFeatures(Array.from({length:roads.length},(_,i)=>roads.feature(i).toGeoJSON(7808+x,6190+y,14)));
network.flushRebuild();
const here=[-8.428,40.202], excluded=new Set();
if(process.argv.includes('--dispatch')){
  const {createTrafficBot}=await import('../src/game/TrafficBots.ts');
  const {cars}=await import('../src/config/vehicle.config.ts');
  const crew=['18','20'].map(id=>cars.find(c=>c.id===id));
  const results=[[],[]];
  // Measure spawning only. The caller supplies the same destination after
  // spawning in both cases. The trip itself uses the regular AI budget.
  for(let i=0;i<35;i++){
    let positions;
    for(let j=0;j<2;j++){
      const direct=(i+j)%2;
      const start=performance.now();
      const bots=crew.map((car,k)=>createTrafficBot('service-'+k,car.name,car,network,
        here,0,new Set(),'explore',(2*i+k+1)*7919,{min:280,max:470,departToward:direct?here:undefined}));
      const ms=performance.now()-start;
      positions??=bots.map(b=>b.position);
      assert.deepEqual(bots.map(b=>b.position),positions);
      if(direct)assert.ok(bots.every(b=>!b.route.length && Number.isFinite(b.controller.heading)));
      if(i>=4)results[direct].push(ms);
    }
  }
  console.log(JSON.stringify({name:'dispatch',nodes:network.nodes.size,count:2,
    ms:results.map(times=>{times.sort((a,b)=>a-b);return [15,29,30].map(i=>+times[i].toFixed(3));})}));
}
const requests=Array.from({length:160},(_,i)=>[here,excluded,280,470,7919*(i+1)]);
const pick=(net)=>requests.map(args=>net.randomAway(...args)?.id);
const ids=pick(network);
assert.ok(ids.every(Boolean));
const route=(net)=>ids.slice(0,32).map((id,i)=>net.route(id,0,7919*(i+1)));
const race=(net)=>ids.slice(0,32).map((id,i)=>net.route(id,0,7919*(i+1),here));
const kerb=net=>Array.from({length:20},(_,i)=>net.kerbSpots([here[0]+i*.000034,here[1]],700).map(s=>s.id));
for (const [name,fn] of [['spawn',pick],['kerb',kerb],['route',route],['race',race]]) {
  const reference=fn(network);
  const runs=[];
  for(let i=0;i<11;i++) {
    const start=performance.now(), result=fn(network);
    const ms=performance.now()-start;
    assert.deepEqual(result,reference);
    if(i>1)runs.push(+ms.toFixed(3));
  }
  console.log(JSON.stringify({name,nodes:network.nodes.size,count:reference.length,
    median:runs.slice().sort((a,b)=>a-b)[4],runs}));
}
