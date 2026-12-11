import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RailNetwork, TrainTraffic, trackKind } from '../src/game/Trains.ts';

const M = 111319.49;
// one 6 km line with a short spur, around (0, 0)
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
  const traffic = new TrainTraffic(network, { rail: 3 }); // the game runs one; three to test the spacing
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

test('switches pick a random fork', () => {
  const network = new RailNetwork();
  // a Y at 0: east–west main line plus a branch north
  network.addFeatures([
    { geometry: { type: 'LineString', coordinates: line(-500, 500, 100) }, properties: { class: 'rail', subclass: 'rail' } },
    { geometry: { type: 'LineString', coordinates: [[0, 0], [0, 200 / M], [0, 400 / M]] }, properties: { class: 'rail', subclass: 'rail' } },
  ]);
  const at = `${Math.round(0 * 2e5)}:${Math.round(0 * 2e5)}`;
  const west = `${Math.round((-100 / M) * 2e5)}:${Math.round(0 * 2e5)}`;
  const seen = new Set<string | null>();
  for (let i = 0; i < 40; i++) seen.add(network.next(west, at));
  assert.ok(seen.size >= 2, `switch should fork randomly, got ${[...seen]}`);
});

test('at a dead end all cars reverse in place in the same update', (t) => {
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
  for (let t = 0; t < 5; t += 0.1) traffic.update(0.1, player, () => false);
  const after = traffic.poses();
  // it moved no further along the line; every car lies over, off the track
  for (const [i, pose] of after.entries()) {
    assert.ok(Math.abs(pose.wreck!.roll) > 1.3, `car ${i} on its side`);
    assert.ok(Math.abs(pose.front[1] + pose.back[1]) / 2 * M > 1.5, `car ${i} off the track`);
    assert.ok(Math.abs(pose.front[0] - before[i][0]) * M < 2, `car ${i} stopped`);
  }
  assert.ok(after[2].wreck!.burn > 0.9 && after[0].wreck!.burn === 0, 'the hit car burns, the far ones not');
  assert.equal(traffic.douse(car.trainId, car.index), true);
  assert.equal(traffic.douse(car.trainId, car.index), false);
  assert.equal(traffic.poses().find(p => p.index === car.index)!.wreck!.burn, 0);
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
