// Offline physics check against the pinned city-samples.mjs map and DEM.
// node --experimental-strip-types scripts/check-coimbra-bridges.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import sharp from 'sharp';
import { cache, key } from './city-samples.mjs';
import { driver } from '../tests/transportDriver.mjs';

const { buildWorldTile } = await import('../src/world3d/tiles/worldTile.ts');
const { surfaceHeight } = await import('../src/world3d/tiles/roadSurface.ts');
const { decodeTerrarium, padDem } = await import('../src/world3d/tiles/dem.ts');
const { tileSpan, latFromMercator, lngFromMercator } = await import('../src/world3d/mercator.ts');
const { followRoad, createTrafficBot, advanceTrafficBot, TrafficRoadNetwork } = await import('../src/game/TrafficBots.ts');
const { cars, vehicleConfig } = await import('../src/config/vehicle.config.ts');
const { roadUser } = await import('../src/game/ai/TrafficYield.ts');

async function load(tile) {
  const name = cache + key(tile);
  const bytes = readFileSync(name + '.pbf');
  const dem = decodeTerrarium(await sharp(name + '.png', { ignoreIcc: true }).ensureAlpha().raw().toBuffer());
  return { buffer: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length), dem };
}

async function scene(x, y, cx, cz) {
  const tile = { x, y, z: 14 }, own = await load(tile), sides = {}, neighbours = [];
  const offsets = { nw: [-1, -1], n: [0, -1], ne: [1, -1], w: [-1, 0], e: [1, 0], sw: [-1, 1], s: [0, 1], se: [1, 1] };
  for (const [name, [dx, dy]] of Object.entries(offsets)) {
    const n = await load({ ...tile, x: x + dx, y: y + dy });
    neighbours.push({ ...n, dx, dy });
    sides[name] = n.dem;
  }
  const layer = new VectorTile(new PbfReader(new Uint8Array(own.buffer))).layers.transportation;
  const data = buildWorldTile(own.buffer, tile, {
    grid: 64, chunks: 4, inset: 0, region: 'Portugal', dem: padDem(own.dem, sides), neighbours,
  });
  const point = (x, z) => [lngFromMercator(data.corner[0] + x), latFromMercator(data.corner[1] - z)];
  const k = tileSpan(tile.z) / layer.extent;
  const at = (x, z) => point(x * k, z * k);
  const center = at(cx, cz);
  const { game, ground } = driver(data, center);
  game.water.update(center, data.ground.waterAreas.map(w => w.rings.map(r => r.map(p => point(...p)))), []);
  const line = (index, part = 0) => layer.feature(index).loadGeometry()[part].map(({ x, y }) => [x, y]);
  const upper = (x, z) => surfaceHeight(data.roadSurface, x * k, z * k, undefined, 'deck');
  return { game, ground, at, line, upper, meters: k * data.metersScale };
}

// Move the same body along the mapped lane in fixed steps, using the
// game's sweep, wheel and water queries. Run the traffic floor and wall
// checks independently along the same route, without steering or other cars.
function check(scene, name, path, level, flatSegment) {
  const { game, ground, at, meters } = scene;
  const road = (p, hint) => game.map.groundAt(p, hint ?? undefined);
  let min = Infinity, max = -Infinity, frames = 0;
  for (const length of [4.4, 10]) for (const direction of [1, -1]) for (const side of [0, -1.6, 1.6]) {
    const route = direction === 1 ? path : [...path].reverse();
    ground.wheelTargets.ready = false;
    game.modelPitch = game.modelRoll = game.wheelSampleTime = 0;
    game.car.length = length;
    let frame = 0;
    const bot = { spawnLevel: level };
    for (let i = 1; i < route.length; i++) {
      const [ax, az] = route[i - 1], [bx, bz] = route[i];
      const dx = bx - ax, dz = bz - az, run = Math.hypot(dx, dz);
      const heading = Math.atan2(dx, -dz);
      for (let d = 0; d < run; d += 0.5) {
        const x = ax + dx * d / run + side * Math.cos(heading) / meters;
        const z = az + dz * d / run + side * Math.sin(heading) / meters;
        const p = at(x, z);
        const info = [name, length, direction, side, x.toFixed(2), z.toFixed(2)].join(' ');
        const previousHeight = bot.roadAltitude;
        bot.position = p;
        const h = followRoad(bot, road);
        if (!frame) {
          game.vehicle.position = p;
          game.vehicle.heading = heading;
          game.altitude = road(p, level ? scene.upper(x, z) : null);
          for (let j = 0; j < 20; j++) ground.plantWheels(1 / 60, ++frame * 17);
        }
        const from = game.vehicle.position;
        const hit = game.collisions.resolve(from, p, heading, 1, ground.wallClearance(1));
        assert.ok(!hit.stopped && !hit.slid, 'wall ' + info);
        const traffic = game.collisions.resolve(from, p, heading, 1, { ground: previousHeight ?? h });
        assert.ok(!traffic.stopped && !traffic.slid, 'traffic wall ' + info);
        const water = game.water.resolve(from, p, heading, 1, ground.waterBridgeSupport(game.altitude, heading));
        assert.ok(!water.stopped, 'water ' + info);
        game.vehicle.position = p;
        game.vehicle.heading = heading;
        ground.plantWheels(1 / 60, ++frame * 17);
        assert.equal(ground.plunge, null, 'sank ' + info);
        assert.ok(Math.abs(game.altitude - h) < 0.65, 'different traffic floor ' + info);
        if (flatSegment === (direction === 1 ? i : route.length - i)) {
          min = Math.min(min, h);
          max = Math.max(max, h);
        }
        frames++;
      }
    }
  }
  if (flatSegment) assert.ok(max - min < 0.02, 'sag ' + name + ' ' + (max - min));
  console.log(name, '12 traversals,', frames, 'wheel updates');
}

// Give the controller only the waypoints. Steering and speed, yielding to
// others and road height are then decided each frame by the game.
function driveTogether(scene, trips) {
  const { game, at } = scene;
  const network = new TrafficRoadNetwork();
  const road = (p, hint) => game.map.groundAt(p, hint ?? undefined);
  const car = cars.find(c => c.id === '25');
  const active = trips.map(({ name, route, level }, i) => {
    const [[x, z], [u, v]] = route;
    const heading = Math.atan2(u - x, z - v);
    const bot = createTrafficBot('bot-' + i, name, car, network, at(x, z), heading, new Set());
    bot.route = route.map(p => at(...p));
    bot.controller.speed = 12;
    bot.spawnLevel = level;
    followRoad(bot, road);
    return bot;
  });
  const dt = 1 / 60;
  for (let frame = 0; frame < 3600 && active.length; frame++) {
    const users = active.map(b => roadUser(b));
    for (const bot of [...active]) {
      const from = [...bot.position], height = bot.roadAltitude;
      advanceTrafficBot(bot, dt, network, vehicleConfig, [], users, null, null, frame * dt * 1000);
      const hit = game.collisions.resolve(from, bot.position, bot.heading, 1, { ground: height });
      const support = followRoad(bot, road);
      assert.ok(!hit.stopped && !hit.slid, 'steering into a wall ' + bot.driver + ' frame ' + frame);
      assert.ok(Math.abs(height - support) <= 0.3, 'changed floors ' + bot.driver + ' frame ' + frame);
      if (bot.routeIndex >= bot.route.length) active.splice(active.indexOf(bot), 1);
    }
  }
  assert.deepEqual(active.map(b => b.driver), [], 'traffic did not finish in one minute');
  console.log('Açude simultaneous traffic,', trips.length, 'finished');
}

const west = await scene(7807, 6189, 3330, 3530);
const trips = [];
// Feature indices refer only to the pinned offline fixture.
for (const [name, ids, level] of [
  ['Açude bottom northbound', [322], 0], ['Açude bottom southbound', [325, 326], 0],
  ['Açude ramp', [380, 399], 2], ['Açude outbound', [389, 399], 2],
  ['Açude inbound', [400, 392, 397], 2], ['Açude lower bridge', [383], 0],
  ['Açude riverside', [240], 0],
]) {
  const route = ids.flatMap((id, i) => west.line(id).slice(i ? 1 : 0))
    .filter(([x, z]) => x > 3020 && x < 3780 && z > 3200 && z < 3820);
  check(west, name, route, level);
  trips.push({ name, route, level });
}
driveTogether(west, trips);

const santa = await scene(7808, 6190, 1300, 1550);
const route = [...santa.line(397, 3).slice(-2), ...santa.line(546).slice(1)];
check(santa, 'Santa Clara left', [...route, ...santa.line(484).reverse().slice(1)], 0, 2);
check(santa, 'Santa Clara right', [...route, ...santa.line(492).slice(1)], 0, 2);
