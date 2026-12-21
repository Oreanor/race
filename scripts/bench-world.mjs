import '../tests/register-game.mjs';
import { readFileSync } from 'node:fs';
import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
const { GameEngine } = await import('../src/game/GameEngine.ts');
const { WorldFeed } = await import('../src/game/world/WorldFeed.ts');
const { WaterCollisionController } = await import('../src/game/WaterCollisionController.ts');
const { TrafficRoadNetwork } = await import('../src/game/TrafficBots.ts');

const tile = new VectorTile(new PbfReader(readFileSync('tests/fixtures/coimbra-14-7808-6190.pbf')));
const layers = {};
for (const name of ['water', 'transportation', 'landuse', 'poi']) {
  const layer = tile.layers[name];
  layers[name] = Array.from({length: layer?.length ?? 0}, (_, i) => layer.feature(i).toGeoJSON(7808,6190,14));
}
const key = '14/7808/6190';
const p = [7808.5/16384*360-180, Math.atan(Math.sinh(Math.PI*(1-2*6190.5/16384)))*180/Math.PI];
const noop = () => {};
const game = Object.assign(Object.create(GameEngine.prototype), {
  vehicle: { position: [...p] }, driving: true, tilesIngested: false, featureReadFailures: new Set(),
  cachedWater: [], cachedRoads: [], cachedLanduse: [], spawn: {spawnResolved:true, ensureDefaultSpawnClear:noop},
  map: {getCenter: () => ({lng:p[0],lat:p[1]}), features: name => layers[name].slice(),
    world: {options:{featureRadius:2400}, tileKeys:()=>[key], hasTile:k=>k===key,
      featuresOf: (_,name)=>layers[name], buildingsNear:()=>[]}},
  collisions: { *updateSteps() {} }, trafficNetwork: new TrafficRoadNetwork(),
  rails: {prune:noop, addFeatures:noop}, water:new WaterCollisionController(),
  coins:{ *syncRoadPickupSteps() {} }, travel:{refreshMarkers:noop},
  places:{ *collectStationsSteps() {}, paintFuelStations:noop, labelServices:noop},
});
game.feed = new WorldFeed(game);
const counts = {};
for (const [obj, method] of [[game.water,'collect'],[game.trafficNetwork,'prune'],[game.trafficNetwork,'addFeatures']]) {
  const fn = obj[method];
  obj[method] = function(...args) { counts[method]++; return fn.apply(this,args); };
}
const run = dirty => { for (const _ of game.collectWorldSteps(dirty)) {} };
run(true);
for (const mode of ['damage','move','duplicate']) {
  const times = [];
  for (let round=-3; round<30; round++) {
    counts.collect = counts.prune = counts.addFeatures = 0;
    const start = performance.now();
    for (let i=0;i<100;i++) {
      if (mode==='move') game.vehicle.position = [p[0],p[1]+(i%10)*0.0009];
      if (mode==='duplicate') game.feed.pendingIngest.add(key);
      run(mode!=='move');
    }
    if (round>=0) times.push(performance.now()-start);
  }
  times.sort((a,b)=>a-b);
  console.log(mode, counts, '100 updates ms median/p95', times[14].toFixed(2), times[28].toFixed(2));
}
