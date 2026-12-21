import './register-game.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
const { commonCar, roadSideAt } = await import('../src/game/trafficRules.ts');
const { roadTraffic } = await import('../src/game/net/SharedTraffic.ts');
const { advanceTrafficBot, createTrafficBot, TrafficRoadNetwork } = await import('../src/game/TrafficBots.ts');
const { offsetPosition } = await import('../src/game/VehicleController.ts');
const { eastNorth } = await import('../src/game/meters.ts');
const { snowCoverAt } = await import('../src/world3d/seasons.ts');
const { cars, NISSAN_NOTE_ID, vehicleConfig } = await import('../src/config/vehicle.config.ts');

test('they drive on the left where they do, also just over a border', () => {
  for (const [name, lat, lng] of [['London', 51.5, -0.12], ['Dublin', 53.3, -6.2], ['Malta', 35.9, 14.5], ['Tokyo', 35.7, 139.7], ['Delhi', 28.6, 77.2],
    ['Sydney', -33.9, 151.2], ['Perth', -31.9, 115.8], ['Auckland', -36.8, 174.7], ['Cape Town', -33.9, 18.4], ['Hong Kong', 22.3, 114.2], ['Bangkok', 13.7, 100.5]]) {
    assert.equal(roadSideAt(lat, lng), -1, name);
  }
  for (const [name, lat, lng] of [['Lisbon', 38.7, -9.1], ['Paris', 48.8, 2.3], ['Calais', 50.95, 1.85], ['New York', 40.7, -74], ['Moscow', 55.7, 37.6],
    ['Shenzhen', 22.55, 114.05], ['Yangon', 16.8, 96.2], ['São Paulo', -23.5, -46.6]]) assert.equal(roadSideAt(lat, lng), 1, name);
});

test('a driver keeps to the side of the country, and parked cars stand by that kerb', () => {
  const from = [0, 0], line = Array.from({ length: 24 }, (_, i) => offsetPosition(from, 0, i * 40));
  for (const side of [1, -1]) {
    const network = new TrafficRoadNetwork();
    network.addFeatures([{ geometry: { type: 'LineString', coordinates: line }, properties: { class: 'secondary' } }]);
    network.side = side;
    const bot = createTrafficBot('b', 'B', cars[0], network, from, 0, new Set(), 'explore', 1);
    bot.controller.position = bot.position = [...from];
    bot.controller.heading = bot.heading = 0;
    bot.route = line.map(p => [...p]); bot.routeIndex = 1;
    const kerb = network.kerbSpots(from, 600);
    assert.ok(kerb.length > 3 && kerb.every(spot => Math.abs(eastNorth(spot.on, spot.position).east - 4.4 * side) < 0.1 && Math.abs(spot.heading) < 0.1));
    for (let i = 0; i < 60 * 12; i++) advanceTrafficBot(bot, 1 / 60, network, vehicleConfig, [], [], null, null, i * 1000 / 60);
    const { east, north } = eastNorth(from, bot.position);
    assert.ok(north > 60 && east * side > 0.7 && east * side < 3, `side ${side}: ${east} m aside after ${north} m`);
  }
});

test('ordinary cars make up the traffic, supercars are a sight, and a roll gives everybody the same car', () => {
  const count = new Map();
  for (let i = 0; i < 10000; i++) { const { id } = commonCar(roadTraffic, i / 10000); count.set(id, (count.get(id) ?? 0) + 1); }
  const share = (...ids) => ids.reduce((sum, id) => sum + (count.get(id) ?? 0), 0) / 10000;
  // The Haval F7 and Nissan Note are everyday traffic too.
  assert.ok(share('17', '29', '25', '24', '15', '28', '10', '41', NISSAN_NOTE_ID) > 0.6);
  assert.ok(share('01', '05', '11', '22', '23') < 0.05);
  const film = share('06', '07', '14');
  assert.ok(film > 0 && film < 0.01);
  assert.equal(count.size, roadTraffic.length, 'every one is met some day');
  assert.equal(commonCar(roadTraffic, 0.37), commonCar(roadTraffic, 0.37));
  assert.ok(commonCar(roadTraffic, 1));
});

test('snow lies by the climate, not by the latitude alone', () => {
  const at = (lat, lng, altitude) => snowCoverAt(lat, lng, altitude);
  for (const [name, lat, lng, altitude = 0] of [['London', 51.5, -0.12], ['Paris', 48.86, 2.35, 35], ['Seattle', 47.6, -122.3], ['Coimbra', 40.2, -8.4, 50], ['Milan', 45.46, 9.2, 120], ['Christchurch', -43.5, 172.6], ['Tokyo', 35.7, 139.7]]) {
    assert.ok(at(lat, lng, altitude) < 0.1, `${name} ${at(lat, lng, altitude)}`);
  }
  for (const [name, lat, lng, altitude = 0] of [['Moscow', 55.75, 37.6, 150], ['Sapporo', 43.06, 141.35], ['Montreal', 45.5, -73.6], ['Minneapolis', 44.98, -93.3, 250], ['Innsbruck', 47.27, 11.4, 574], ['Oslo', 59.9, 10.75], ['Denver', 39.74, -105, 1600], ['Ushuaia', -54.8, -68.3]]) {
    assert.ok(at(lat, lng, altitude) > 0.6, `${name} ${at(lat, lng, altitude)}`);
  }
  for (const lng of [-180, 180, 0]) assert.ok(Number.isFinite(at(60, lng)));
});
