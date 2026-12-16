import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RailNetwork, TrainTraffic, trackKind } from '../src/game/Trains.ts';

const M = 111319.49;
const point = (x: number, y = 0): [number, number] => [x / M, y / M];
function line(from: number, to: number, step = 50) {
  const points: [number, number][] = [];
  for (let m = from; m <= to; m += step) points.push([m / M, 0]);
  return points;
}

test('only main lines carry trains', () => {
  assert.equal(trackKind({ class: 'rail', subclass: 'rail' }), 'rail');
  assert.equal(trackKind({ class: 'transit', subclass: 'tram' }), 'tram');
  assert.equal(trackKind({ class: 'rail', subclass: 'rail', service: 'yard' }), null);
  assert.equal(trackKind({ class: 'rail', subclass: 'rail', brunnel: 'tunnel' }), null);
});

test('trains on one track never run into each other', () => {
  const network = new RailNetwork();
  network.addFeatures([{ geometry: { type: 'LineString', coordinates: line(-3000, 3000) }, properties: { class: 'rail', subclass: 'rail' } }]);
  const traffic = new TrainTraffic(network, { rail: 3 });
  const player: [number, number] = [0, 0.01]; // 1.1 km off the line: trains appear and go in the haze
  let closest = Infinity;
  for (let t = 0; t < 600; t += 0.1) {
    traffic.update(0.1, player, () => false);
    const poses = traffic.poses();
    for (const a of poses) for (const b of poses) {
      if (a.trainId === b.trainId) continue;
      const d = Math.hypot(a.front[0] - b.front[0], a.front[1] - b.front[1]) * M;
      closest = Math.min(closest, d);
    }
  }
  assert.ok(traffic.trains.length >= 2, 'several trains were running');
  assert.ok(closest > 10, `trains came ${closest.toFixed(1)} m close`);
});

test('trams spawn on tram tracks the same way trains do', () => {
  const network = new RailNetwork();
  network.addFeatures([{ geometry: { type: 'LineString', coordinates: line(-3000, 3000) }, properties: { class: 'transit', subclass: 'tram' } }]);
  const traffic = new TrainTraffic(network, { tram: 3, rail: 0 });
  const player: [number, number] = [0, 0.01];
  for (let t = 0; t < 600; t += 0.1) traffic.update(0.1, player, () => false);
  assert.ok(traffic.trains.some((train) => train.kind === 'tram'), 'trams were running');
  assert.ok(traffic.trains.every((train) => train.kind === 'tram'), 'only trams on tram tracks');
});

test('switches vary between gentle branches and skip right-angle turns', (t) => {
  const network = new RailNetwork();
  network.addFeatures([
    { geometry: { type: 'LineString', coordinates: line(-500, 500, 100) }, properties: { class: 'rail', subclass: 'rail' } },
    { geometry: { type: 'LineString', coordinates: [[0, 0], [0, 200 / M], [0, 400 / M]] }, properties: { class: 'rail', subclass: 'rail' } },
  ]);
  const at = `${Math.round(0 * 2e5)}:${Math.round(0 * 2e5)}`;
  const west = `${Math.round((-100 / M) * 2e5)}:${Math.round(0 * 2e5)}`;
  let choice = 0.99;
  t.mock.method(Math, 'random', () => choice);
  const next = () => network.nodes.get(network.next(west, at)!)!.position;
  assert.deepEqual(next(), point(100));
  network.addSegment(['rail', point(0), point(100, 25)]);
  assert.deepEqual(next(), point(100, 25));
  choice = 0;
  assert.deepEqual(next(), point(100));
});

test('a late tile extends the track even after braking has started', t => {
  t.mock.method(Math, 'random', () => 0);
  const network = new RailNetwork();
  network.addSegment(['rail', point(450), point(750)]);
  const traffic = new TrainTraffic(network, { rail: 1 });
  traffic.update(0, point(0), () => true);
  const train = traffic.trains[0];
  for (let i = 0; i < 150; i++) traffic.update(0.1, point(0), () => false);
  assert.ok(train.deadEnd && train.speed < train.maxSpeed);
  network.addSegment(['rail', point(750), point(1400)]);
  for (let i = 0; i < 200; i++) traffic.update(0.1, point(0), () => false);
  assert.ok(!train.reversed && traffic.poses()[0].front[0] * M > 850);
});

test('a tram on a short loop keeps running, including across a railway vertex', t => {
  t.mock.method(Math, 'random', () => 0);
  const network = new RailNetwork();
  const circle = Array.from({ length: 24 }, (_, i) => point(560 + 40 * Math.cos(i * Math.PI / 12), 40 * Math.sin(i * Math.PI / 12)));
  network.addSegment(['rail', circle[0], point(600, 500)]);
  for (let i = 0; i < circle.length; i++) network.addSegment(['tram', circle[i], circle[(i + 1) % circle.length]]);
  const traffic = new TrainTraffic(network, { rail: 0 });
  traffic.update(0, point(0), () => true);
  for (let i = 0; i < 1000; i++) {
    traffic.update(0.1, point(0), () => false);
    const [tram] = traffic.poses();
    assert.ok(!tram.reversed && traffic.trains[0].speed > 8);
    assert.ok(Math.abs(tram.front[1] * M) <= 40.01);
  }
});

test('two trains clear merges, crossings and opposing traffic without blocking adjacent tracks', t => {
  t.mock.method(Math, 'random', () => 0);
  const routes = {
    merge: [point(-450, 460), point(-270, 145), point(-170, 30), point(0)],
    crossing: [point(0, -700), point(0, 700)],
    parallel: [point(700, 4), point(-700, 4)],
    opposite: [point(700)],
  };
  for (const [mode, route] of Object.entries(routes)) {
    const network = new RailNetwork();
    for (const track of [line(-700, 700, 100), route]) {
      for (let i = 1; i < track.length; i++) network.addSegment(['rail', track[i - 1], track[i]]);
    }
    const traffic = new TrainTraffic(network);
    traffic.update(0, point(0), p => p[0] * M < -600);
    const [x, y] = route[0];
    for (let i = 0; i < 600; i++) {
      traffic.update(0.1, point(0), p => Math.hypot(p[0] - x, p[1] - y) * M < 60 && (mode !== 'parallel' || p[1] === y));
      if (i < 16) continue;
      const cars = traffic.poses();
      assert.equal(cars.length, 8, mode);
      const first = cars.slice(0, 4), second = cars.slice(4);
      const nose = first[0].front[0] * M, tail = first[3].back[0] * M;
      if (mode === 'crossing') {
        const clear = nose < -3 || tail > 3 || second[0].front[1] * M < -3 || second[3].back[1] * M > 3;
        assert.ok(clear, 'only one train can occupy the crossing, including between vertices');
      } else if (mode === 'merge' && second[0].front[0] >= 0) {
        assert.ok(tail - second[0].front[0] * M > 10, 'the second train follows at a safe gap');
      } else if (mode === 'opposite') {
        const nearest = second[0].reversed ? second[3].back : second[0].front;
        assert.ok(nearest[0] * M - nose > 10);
      } else if (mode === 'parallel' && i > 150 && i < 500) {
        assert.ok(traffic.trains.every(train => train.speed === train.maxSpeed));
      }
    }
    const [a, b] = traffic.trains;
    assert.equal(a.reversed, false);
    assert.equal(b.reversed, mode === 'opposite');
    assert.ok(a.speed > 0 && b.speed > 0, mode);
    const front = traffic.poses()[4].front;
    if (mode === 'crossing') assert.ok(front[1] > 0);
    if (mode === 'merge') assert.ok(front[0] > 0 && front[1] === 0);
  }
});

test('at a dead end cars keep their physical positions and the locomotive pushes back slowly', (t) => {
  t.mock.method(Math, 'random', () => 0);
  const network = new RailNetwork();
  const coordinates = [[450, 0], [530, 8], [590, 30], [655, 38], [735, 40]].map(([x, y]) => [x / M, y / M]);
  network.addFeatures([{ geometry: { type: 'LineString', coordinates }, properties: { class: 'rail', subclass: 'rail' } }]);
  const traffic = new TrainTraffic(network, { rail: 1 });
  const lengths = [19, 9, 14, 11];
  traffic.carLength = (_, index) => lengths[index];
  const player: [number, number] = [0, 0];
  traffic.update(0, player, () => true);
  let before = traffic.poses();
  assert.deepEqual(before.map((car) => car.index), [0, 1, 2, 3]);

  let turns = 0;
  for (let frame = 0; frame < 2_000 && turns < 2; frame++) {
    traffic.update(0.1, player, () => false);
    const after = traffic.poses();
    assert.equal(after.length, before.length);
    if (after[0].reversed) assert.ok(traffic.trains[0].speed <= 12);
    if (after[0].reversed !== before[0].reversed) {
      assert.equal(traffic.trains[0].speed, 0);
      for (let i = 0; i < after.length; i++) {
        const previous = before[before.length - 1 - i];
        const car = after[i];
        assert.equal(car.index, previous.index);
        assert.notEqual(car.reversed, previous.reversed);
        assert.ok(Math.hypot(car.front[0] - previous.back[0], car.front[1] - previous.back[1]) * M < 1e-6);
        assert.ok(Math.hypot(car.back[0] - previous.front[0], car.back[1] - previous.front[1]) * M < 1e-6);
      }
      turns++;
    }
    before = after;
  }
  assert.equal(turns, 2, 'the train reaches both ends and turns back');
});

test('a blast by the line throws the train off its rails: it stops, its cars go over on their sides, the hit ones burn a while', () => {
  const network = new RailNetwork();
  network.addFeatures([{ geometry: { type: 'LineString', coordinates: line(-3000, 3000) }, properties: { class: 'rail', subclass: 'rail' } }]);
  const traffic = new TrainTraffic(network, { rail: 1 });
  const player: [number, number] = [0, 0.01];
  for (let t = 0; t < 600 && !traffic.trains.length; t += 0.1) traffic.update(0.1, player, () => false);
  assert.equal(traffic.trains.length, 1, 'a train came');
  const car = traffic.poses()[2];
  const mid: [number, number] = [(car.front[0] + car.back[0]) / 2, 4 / M];
  assert.equal(traffic.blast([mid[0], 40 / M], 7), false, 'a blast 40 m off does nothing');
  assert.equal(traffic.blast(mid, 7), true);
  const before = traffic.poses().map((p) => p.front);
  // Watch this train up close throughout. A random spawn can put its head
  // outside the distant observer's population radius while the tail is inside.
  for (let t = 0; t < 5; t += 0.1) traffic.update(0.1, mid, () => false);
  const after = traffic.poses().filter(p => p.trainId === car.trainId);
  assert.equal(after.length, before.length);
  // it moved no further along the line; every car lies over, off the track
  for (const [i, pose] of after.entries()) {
    assert.ok(Math.abs(pose.wreck!.roll) > 1.3, `car ${i} on its side`);
    assert.ok(Math.abs(pose.front[1] + pose.back[1]) / 2 * M > 1.5, `car ${i} off the track`);
    assert.ok(Math.abs(pose.front[0] - before[i][0]) * M < 2, `car ${i} stopped`);
  }
  assert.ok(after[2].wreck!.burn > 0.9 && after[0].wreck!.burn === 0, 'the hit car burns, the far ones not');
  assert.equal(traffic.douse(car.trainId, car.index), true);
  assert.equal(traffic.douse(car.trainId, car.index), false);
  assert.equal(traffic.poses().find(p => p.trainId === car.trainId && p.index === car.index)!.wreck!.burn, 0);
  // (seen close by, so it stays: a train long in the haze is retired)
  for (let t = 0; t < 40; t += 0.1) traffic.update(0.1, mid, () => false);
  const wreck = traffic.poses().filter((p) => p.trainId === car.trainId);
  assert.ok(wreck.length && wreck.every((p) => p.wreck!.burn === 0), 'the fire went out');
});

test('online, the server\'s cars are drawn between its packets, on its clock, and a train that turned back is not flipped', () => {
  const traffic = new TrainTraffic(new RailNetwork());
  const car = (east: number, reversed = false) => ({ trainId: 'rail-1', index: 0, kind: 'rail' as const, reversed,
    front: [(east + 10) / M, 0] as [number, number], back: [east / M, 0] as [number, number] });
  traffic.receive([car(0)], 1000); // offline: not ours to draw
  assert.equal(traffic.poses().length, 0);
  traffic.follow();
  traffic.receive([car(0)], 1000);
  traffic.receive([car(20)], 1100);
  traffic.receive([car(10)], 1050); // late and out of order: dropped
  // 160 ms behind the server's clock: half way between the packets of 1000 and 1100
  traffic.moveRemote(1210);
  const mid = traffic.poses()[0];
  assert.ok(Math.abs(mid.back[0] * M - 10) < 1e-6, `back at ${mid.back[0] * M} m`);
  // past the newest packet it holds there, it does not run on
  traffic.moveRemote(5000);
  assert.ok(Math.abs(traffic.poses()[0].back[0] * M - 20) < 1e-6);
  // turned back at a dead end: front and back swap ends, the car itself stays put
  traffic.receive([{ ...car(20, true), front: [20 / M, 0], back: [30 / M, 0] }], 1200);
  traffic.moveRemote(1310);
  const turned = traffic.poses()[0];
  assert.ok(Math.abs(turned.front[0] * M - 20) < 1e-6 && Math.abs(turned.back[0] * M - 30) < 1e-6);
  traffic.local();
  assert.equal(traffic.poses().length, 0);
});
