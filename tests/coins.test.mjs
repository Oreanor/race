import './register-game.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
const { Coins } = await import('../src/game/Coins.ts');
const { TrafficRoadNetwork } = await import('../src/game/TrafficBots.ts');
const { offsetMeters, metersBetween } = await import('../src/game/meters.ts');

function setup(position = [0, 0]) {
  const game = {
    vehicle: { position }, playerMoney: 0, trafficBots: [], audio: { coin() {} },
    say() {}, crime: {}, board: {}, map: { groundAt: () => 0 },
    trafficNetwork: new TrafficRoadNetwork(),
  };
  return { game, coins: new Coins(game) };
}

test('indexed pickup collection matches a full scan across bands and high latitudes', () => {
  for (const lat of [-75, 0, 40, 80]) {
    const { game, coins } = setup([12, lat]);
    const at = (x, y) => offsetMeters(game.vehicle.position, x, y);
    game.trafficBots = [at(0, 0), at(4, -12), at(-3, 12)].map(position => ({ position, money: 0 }));
    const expected = new Map();
    for (let i = 0; i < 500; i++) {
      const position = at(i % 21 - 10, Math.floor(i / 21) * 1.5 - 17);
      coins.pickups.set(String(i), { position, kind: 'coin' });
      expected.set(String(i), position);
    }
    const amounts = [game.vehicle, ...game.trafficBots].map(({position}) => {
      let sum = 0;
      for (const [id, point] of expected) if (metersBetween(position, point) <= 3.5) {
        expected.delete(id);
        sum += 10;
      }
      return sum;
    });
    coins.collectRoadPickups();
    assert.deepEqual([game.playerMoney, ...game.trafficBots.map(b => b.money)], amounts);
    assert.deepEqual([...coins.pickups.keys()], [...expected.keys()]);
  }
});

test('replacement, deletion, cash, airborne drops and clearing keep the pickup index consistent', () => {
  const { coins, game } = setup();
  const far = offsetMeters([0, 0], 0, 100);
  game.trafficBots = [{ position: far, money: 0 }];
  coins.pickups.set('cash', { position: far, kind: 'cash' });
  coins.pickups.set('drop', { position: [0, 0], kind: 'coin', drop: { at: performance.now() } });
  coins.pickups.set('move', { position: far, kind: 'coin' });
  coins.pickups.set('move', { position: [0, 0], kind: 'coin' });
  coins.collectRoadPickups();
  assert.equal(game.playerMoney, 10);
  assert.equal(game.trafficBots[0].money, 0);
  assert.equal(coins.pickups.size, 2);
  coins.pickups.delete('drop');
  game.vehicle.position = offsetMeters(far, 4, 0);
  coins.collectRoadPickups();
  assert.ok(game.playerMoney > 10);
  coins.pickups.set('again', { position: far, kind: 'coin' });
  coins.pickups.clear();
  coins.collectRoadPickups();
  assert.equal(coins.pickups.size, 0);
});

test('terrain is queried only for nearby segment candidates, including vertical paths', () => {
  const { coins, game } = setup();
  let reads = 0;
  game.map.groundAt = () => { reads++; return 0; };
  const at = (x, y) => offsetMeters([0, 0], x, y);
  coins.pickups.set('hit', { position: at(4, 0.9), kind: 'coin' });
  coins.pickups.set('far', { position: at(4, 2), kind: 'coin' });
  coins.pickups.set('beyond', { position: at(12, 0), kind: 'coin' });
  coins.shotCollectCoins([0, 0], 1, at(10, 0), 1);
  assert.equal(reads, 1);
  assert.equal(game.playerMoney, 10);
  coins.shotCollectCoins(at(4, 2), 3, at(4, 2), 0);
  assert.equal(game.playerMoney, 20);
  assert.deepEqual([...coins.pickups.keys()], ['beyond']);
});

test('road IDs survive reversed tile order and matching legacy saves migrate', () => {
  const p = [-8.8, 40.15];
  const roads = [p, offsetMeters(p, 0, 500)].map(a => ({
    geometry: { type: 'LineString', coordinates: [a, offsetMeters(a, 110, 0)] }, properties: { class: 'minor' },
  }));
  const { coins, game } = setup(p);
  const a = game.trafficNetwork, b = new TrafficRoadNetwork();
  a.addFeatures(roads);
  b.addFeatures([...roads].reverse());
  a.flushRebuild();
  b.flushRebuild();
  const spots = a.pickupLocations(p, 150);
  assert.equal(spots.length, 3);
  assert.deepEqual(spots, b.pickupLocations(p, 150));
  assert.equal(a.pickupLocations(p, 150, 110, 80).length, 1);
  game.collectedFrom = p;
  coins.collectedPickups.set('coin:' + a.legacyPickupId(spots[0].position), null);
  coins.syncRoadPickups();
  assert.ok(coins.collectedPickups.has('coin:' + spots[0].id));
  assert.ok(!coins.pickups.has('coin:' + spots[0].id));
});

test('a suspended road search respects collections and an intervening network revision', () => {
  const origin = [-8.8, 40.15];
  const { coins, game } = setup(origin);
  const network = game.trafficNetwork;
  network.addFeatures([{ geometry: { type: 'LineString', coordinates: [origin, offsetMeters(origin, 160, 0)] },
    properties: { class: 'minor' } }]);
  network.flushRebuild();
  const stale = coins.syncRoadPickupSteps();
  assert.equal(stale.next().done, false);
  network.revision++;
  Array.from(stale);
  assert.equal(coins.pickupNetworkRevision, -1);
  assert.equal(coins.pickups.size, 0);
  const fresh = coins.syncRoadPickupSteps();
  assert.equal(fresh.next().done, false);
  const id = 'coin:' + network.pickupLocations(origin)[0].id;
  coins.collectedPickups.set(id, origin);
  Array.from(fresh);
  assert.equal(coins.pickupNetworkRevision, network.revision);
  assert.ok(coins.pickups.size > 0);
  assert.ok(!coins.pickups.has(id));
});

test('field cells keep their coordinates on approach and the cache stays bounded', () => {
  const origin = [-8.8, 40.15];
  const visit = (north) => {
    const { game, coins } = setup(offsetMeters(origin, 0, north));
    Object.assign(game, { driving: true, mode: 'roam', feed: { pendingIngest: new Set() },
      water: { near: () => true, inSea: () => false } });
    coins.layFieldGrid = center => [center];
    coins.updateFieldCoins(2000);
    return { game, coins };
  };
  const { game, coins } = visit(0);
  const other = visit(20).coins;
  const common = [...coins.fieldCells.keys()].find(key => other.fieldCells.has(key));
  assert.ok(common);
  assert.deepEqual(coins.fieldCells.get(common), other.fieldCells.get(common));
  for (let i = 1; i <= 120; i++) {
    game.vehicle.position = offsetMeters(origin, i * 1200, 0);
    coins.updateFieldCoins(2000 * (i + 1));
  }
  assert.equal(coins.fieldCells.size, 64);
  assert.ok(!coins.fieldCells.has(common));
});
