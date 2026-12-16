import '../tests/register-game.mjs';
import { readFileSync } from 'node:fs';
import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
const { Coins } = await import('../src/game/Coins.ts');
const { TrafficRoadNetwork } = await import('../src/game/TrafficBots.ts');
const { offsetMeters } = await import('../src/game/meters.ts');

const tile = new VectorTile(new PbfReader(readFileSync('tests/fixtures/coimbra-14-7808-6190.pbf')));
const roads = tile.layers.transportation;
const network = new TrafficRoadNetwork();
network.addFeatures(Array.from({ length: roads.length }, (_, i) => roads.feature(i).toGeoJSON(7808, 6190, 14)));
network.flushRebuild();
const center = [7808.5/16384*360-180, Math.atan(Math.sinh(Math.PI*(1-2*6190.5/16384)))*180/Math.PI];
const at = (x, y) => offsetMeters(center, x, y);
let reads = 0;
const game = {
  vehicle: { position: center }, playerMoney: 0, audio: { coin() {} },
  trafficBots: Array.from({ length: 20 }, (_, i) => ({ position: at(i * 19 - 190, i * 31 - 300), money: 0 })),
  map: { groundAt() { reads++; return 0; } },
};
const coins = new Coins(game);
for (const spot of network.pickupLocations(center)) coins.pickups.set(spot.id, { position: spot.position, kind: 'coin' });
const end = at(120, 40);
function measure(label, count, fn) {
  const times = [];
  for (let round = -5; round < 30; round++) {
    reads = 0;
    const start = performance.now();
    for (let i = 0; i < count; i++) fn(i);
    if (round >= 0) times.push(performance.now() - start);
  }
  times.sort((a,b) => a-b);
  console.log(label, count, 'median/p95 ms', times[14].toFixed(2), times[28].toFixed(2), 'terrain reads', reads, 'active', coins.pickups.size);
}
measure('drive', 100, () => coins.collectRoadPickups());
measure('segment', 100, () => coins.shotCollectCoins(center, 5, end, 5));
measure('road positions', 30, i => network.pickupLocations(at(i*5, i*3)));
