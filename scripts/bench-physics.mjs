import '../tests/register-game.mjs';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
const { BuildingCollisions } = await import('../src/game/BuildingCollisions.ts');
const { Combat } = await import('../src/game/Combat.ts');
const { resolveVehicleCollision, offsetPosition } = await import('../src/game/VehicleController.ts');
const { TrafficRoadNetwork, steerTrafficBot } = await import('../src/game/TrafficBots.ts');

const tile = new VectorTile(new PbfReader(readFileSync('tests/fixtures/coimbra-14-7808-6190.pbf')));
const layer = name => Array.from({ length: tile.layers[name].length },
  (_, i) => tile.layers[name].feature(i).toGeoJSON(7808, 6190, 14));
const center = [7808.5/16384*360-180, Math.atan(Math.sinh(Math.PI*(1-2*6190.5/16384)))*180/Math.PI];
const at = (x, y) => offsetPosition(center, x, y);
const network = new TrafficRoadNetwork();
network.addFeatures(layer('transportation'));
network.flushRebuild();
const walls = new BuildingCollisions();
walls.update(center, layer('building').flatMap(({geometry:g}) => g.type === 'Polygon' ? [g.coordinates] : g.coordinates));
const list = (n, fn) => Array.from({length:n}, (_, i) => fn(i));
const routes = list(1000, i => {
  const a = at(i*71%1201-600, i*107%1193-590);
  const h = i*0.37, d = [0.2, 0.6, 1.2, 2.4][i%4];
  return [a, offsetPosition(a, Math.sin(h)*d, Math.cos(h)*d), h];
});
const car = { id: '01', length: 4.5 };
const body = i => ({ id: String(i), car, controller: {
  position: at(i%20*16-160, Math.floor(i/20)*24-120), heading:i*.13, speed:0, length:car.length,
} });
const movers = list(21, body), parked = list(160, i => body(i+21));
const sim = new Combat({ car, vehicle:movers[0].controller, hauler:{}, trafficBots:[],
  sharedTraffic: { drivenBodies:()=>movers.slice(1), parkedBodies:()=>parked } });
const pairs = list(5000, i => [movers[i%21].controller, {
  ...parked[i%160].controller, position:offsetPosition(movers[i%21].controller.position, i%25-12, i%17-8),
}]);
const peers = parked.map(p => ({id:p.id, position:p.controller.position, alive:true}));
const bots = movers.map(p => ({...p, position:p.controller.position, mood:'explore', route:[0,1], routeIndex:1, repathAt:Infinity}));
const probes = list(500, i => i%20 ? routes[i][0] : at(1300, i-250));
const excluded = new Set();
function measure(name, inputs, fn) {
  const checksum = createHash('sha256').update(JSON.stringify(inputs.map(fn))).digest('hex').slice(0,12);
  const times = [];
  for (let run=-5; run<30; run++) {
    const start = performance.now();
    for (const input of inputs) fn(input);
    if (run>=0) times.push(performance.now()-start);
  }
  times.sort((a,b)=>a-b);
  console.log(name, inputs.length, times[14].toFixed(2), times[28].toFixed(2), checksum);
}
console.log(process.version, walls.polygons.length, 'buildings, ms median / P95 / result hash');
measure('walls', routes, ([a,b,h])=>walls.resolve(a,b,h));
measure('wall probes', routes, ([a,b,h])=>walls.blocked(a,b,h));
measure('vehicle pairs', pairs, ([a,b])=>resolveVehicleCollision(a,b));
measure('contact steps', list(100,i=>i), i=>sim.resolveVehicleContacts(i*17));
measure('nearest road', probes, p=>network.nearest(p,excluded,0,500)?.id);
measure('local road', routes, ([p])=>network.nearest(p,excluded,0,70)?.id);
measure('peer selection', list(1000,i=>bots[i%bots.length]), bot=>{
  steerTrafficBot(bot,network,peers);
  return bot.huntId;
});
