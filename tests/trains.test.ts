import { test } from 'node:test';
import { TrackDecks } from '../server/TrackDecks.ts';
import { buildRoadSurface } from '../src/world3d/tiles/roadSurface.ts';
import { tileAt, tileCorner, tileSpan, mercatorX, mercatorY } from '../src/world3d/mercator.ts';
import assert from 'node:assert/strict';
import { RailNetwork, TrainTraffic, trackKind, sharedTrackHole, type TrackHole } from '../src/game/Trains.ts';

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
  // Trains leave the simulation in the haze. Require an actual pair of
  // different trains in the distance checks, even if one has since left.
  assert.ok(Number.isFinite(closest), 'several trains were running together');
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

test('server track heights separate a bridge from the switch below and stop only the cut line', t => {
  t.mock.method(Math,'random',()=>0);
  for (const height of [0,12]) {
    const network = new RailNetwork();
    const mid = point(0);
    network.addSegment(['rail', point(-700), mid, height, height]);
    // Load the lower/upper crossing before its terrain. The first spawn
    // remains the west end of the horizontal line in both scenarios.
    network.addSegment(['rail', point(0,-700), mid]);
    network.addSegment(['rail', mid, point(700), height, height]);
    network.addSegment(['rail', point(0,-700), mid, 12-height, 12-height]);
    network.addSegment(['rail', mid, point(0,700), 12-height, 12-height]);
    network.addSegment(['rail', mid, point(0,700), 12-height, 12-height]);
    const crossing = [...network.nodes.values()].filter(n=>n.position === mid);
    assert.deepEqual(crossing.map(n=>n.links.size), [2,2]);
    const traffic = new TrainTraffic(network,{rail:1,tram:0});
    traffic.setTrackHoles([{position:mid,altitude:12,radius:10}]);
    for (let i=0;i<420;i++) traffic.update(.1,point(0),()=>true);
    const [x,y] = traffic.poses()[0].front;
    assert.equal(y,0);
    if (height === 12) assert.ok(Math.abs(x*M+12)<.1);
    else assert.ok(x*M>20);
  }
});

test('a grade, a fitted rim and a parallel track outside the untrimmed deck fan', t => {
  t.mock.method(Math,'random',()=>0);
  const stop = (hole: TrackHole, terrain?: (p:[number,number])=>number) => {
    const network = new RailNetwork();
    // At x=-340 the grade is at 8 m. It climbs 1 m per 10 m.
    network.addSegment(['rail', point(-700), point(700), -28,112]);
    const traffic = new TrainTraffic(network,{rail:1,tram:0});
    traffic.trackAltitude = terrain;
    traffic.setTrackHoles([hole]);
    for (let i=0;i<420;i++) traffic.update(.1,point(0),()=>true);
    return traffic.poses()[0].front[0]*M;
  };
  const upper = sharedTrackHole({id:1,position:point(-340),altitude:10});
  assert.ok(Math.abs(stop(upper)+337)<.1,'first matching height at x=-335, 2 m stopping margin');
  assert.ok(stop({...upper,altitude:12})>-300,'whole chord below the upper level');
  assert.ok(stop({...upper,position:point(-340,10.05),altitude:8})>-300,'outside the polygon but inside the circle');
  const deck: TrackHole = {position:point(-340),altitude:8,radius:11,
    rim:[[-9,-4],[9,-4],[9,4],[-9,4]],rimRise:[-1.8,1.8,1.8,-1.8]};
  assert.ok(Math.abs(stop(deck,p=>8+.2*(p[0]*M+340))+351)<.1);
  assert.ok(Math.abs(stop({...deck,altitude:10})+351)<.1,'relay uses lip height on a sloped deck');
  assert.ok(stop({...deck,altitude:13})>-300,'relay clears a parallel lower line');
  const crossing = stop(deck,()=>8);
  assert.ok(crossing>=-349.6 && crossing<-348.4,'the level first matches inside the fan');
  assert.ok(stop(deck,()=>13)>-300,'the rail never reaches the fitted cut');
});

test('parallel decks at one elevation only block the track on the fitted deck', t => {
  t.mock.method(Math,'random',()=>0);
  const hole = {id:1,position:point(-340,100),altitude:8};
  const decks = new TrackDecks();
  assert.deepEqual(decks.fit(hole),sharedTrackHole(hole));
  const tile=tileAt(...hole.position,14), [cx,cy]=tileCorner(tile);
  const x=mercatorX(hole.position[0])-cx, z=cy-mercatorY(hole.position[1]);
  function deck(offset: number) {
    const a=z-offset-3, b=z-offset+3;
    return [x-50,8,a, x+50,8,a, x+50,8,b, x-50,8,a, x+50,8,b, x-50,8,b];
  }
  decks.add(tile.x,tile.y,buildRoadSurface(Float32Array.of(...deck(0),...deck(7))));
  const fitted=decks.fit(hole);
  assert.ok(fitted.rimRise && fitted.rim!.every(p=>Math.abs(p[1])<=3.01));
  assert.equal(decks.fit({...hole,altitude:0}).rimRise,undefined);
  function run(offset: number, hole: TrackHole) {
    const network = new RailNetwork();
    network.addSegment(['rail', point(-700,100+offset),point(700,100+offset),8,8]);
    const traffic = new TrainTraffic(network,{rail:1,tram:0});
    traffic.setTrackHoles([hole]);
    const tick = () => traffic.update(.1,point(0),()=>true);
    for (let i=0;i<420;i++) tick();
    const front = traffic.poses()[0].front[0]*M;
    traffic.setTrackHoles([]);
    for (let i=0;i<140;i++) tick();
    assert.ok(traffic.poses()[0].front[0]*M > -330);
    return front;
  }
  assert.ok(Math.abs(run(0,fitted)+342+fitted.radius)<.1);
  assert.ok(run(7,fitted)>-300);
  assert.ok(run(7,sharedTrackHole(hole))<-340);
});

test('a crater crosses a trusted tile seam but stops at a mapped gap or a deck on another level', () => {
  const decks = new TrackDecks(), span = tileSpan(14);
  const slab = (x: number, y: number) => buildRoadSurface(Float32Array.of(
    x,y,90, x+30,y,90, x+30,y,110, x,y,90, x+30,y,110, x,y,110));
  const hole = {id:1,position:point(-2,-100),altitude:8};
  decks.add(8191,8192,slab(span-30,8));
  assert.equal(decks.fit(hole).rimRise,undefined);
  decks.add(8192,8192,slab(0,8));
  const through=decks.fit(hole);
  assert.ok(through.rimRise && Math.abs(through.rim![9][0]-through.radius)<.001);
  for (const other of [slab(0,18),slab(.9,8),buildRoadSurface(new Float32Array())]) {
    decks.add(8192,8192,other);
    const clipped=decks.fit(hole);
    assert.ok(clipped.rimRise && Math.abs(clipped.rim![9][0]-2)<.03);
  }
});

test('a worm crater cuts a track between nodes until removed, only at the same level', t => {
  t.mock.method(Math, 'random', () => 0);
  const network = new RailNetwork();
  network.addSegment(['rail', point(-700), point(700)]);
  const traffic = new TrainTraffic(network, { rail: 1, tram: 0 });
  traffic.trackAltitude = () => 8;
  const tick = (dt: number) => traffic.update(dt, point(0), () => true);
  tick(0);
  assert.equal(traffic.trains.length, 1);
  const front = () => traffic.poses()[0].front[0] * M;
  const hole = { position: point(-340), altitude: 8, radius: 10 };
  traffic.setTrackHoles([hole, { ...hole, position: point(-500), altitude: 0 },
    { ...hole, position: point(-440, 6), rim: [[-8, -3], [8, -3], [8, 3], [-8, 3]] }]);
  for (let i = 0; i < 460; i++) tick(0.1);
  assert.ok(Math.abs(front() + 352) < 0.1, 'stops short of the near rim, ignoring the hole below');
  assert.equal(traffic.trains[0].speed, 0);
  traffic.setTrackHoles([]);
  for (let i = 0; i < 140; i++) tick(0.1);
  assert.ok(front() > -330);
  const stopped = front();
  traffic.setTrackHoles([{ ...hole, position: point(stopped - 15) }]);
  tick(0.1);
  assert.equal(front(), stopped, 'a new crater under a car takes effect on the next step');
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
