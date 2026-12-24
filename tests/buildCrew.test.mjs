import './register-game.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { buildersFor, timeLeft } = await import('../src/world3d/map/buildCrew.ts');
const { WorldTiles, defaultWorldOptions, NEAR_DETAIL_M } = await import('../src/world3d/map/WorldTiles.ts');
const { tilesAround } = await import('../src/world3d/tiles/tilePlan.ts');
const { offsetPosition } = await import('../src/game/VehicleController.ts');

const zoom = defaultWorldOptions.zoom, here = [-73.98655, 40.7565], CREW = 4;
/** Builders that never finish: what is dealt out to them, in order, stays with them. */
function streamed(t, extra = {}) {
  const document = globalThis.document;
  globalThis.document = { hidden: false };
  t.after(() => { if (document === undefined) delete globalThis.document; else globalThis.document = document; });
  const dealt = [];
  const world = Object.assign(Object.create(WorldTiles.prototype), {
    disposed: false, template: 'tiles', options: { ...defaultWorldOptions }, tiles: new Map(), pending: new Map(), jobs: new Map(), ready: [],
    workers: Array(CREW).fill({}), workerReady: Array(CREW).fill(true), load: Array(CREW).fill(0), failures: new Map(), nextId: 1,
    ringKeys: new Set(), streamPlan: null, speed: 0, hazeCut: 0, reachMore: 0, densityMore: 0, moveAt: 0, moveFrom: null, lastFadeMs: 0,
    detailAnchors: [], uploadBacklog: 0, compactUntil: 0, hazeFar: 1600, bootFullRadius: 2600,
    cancel() {}, unload() {}, freeDoomed() {}, mapCrew() {},
    request(key, tile, lite) {
      const id = this.nextId++;
      this.jobs.set(id, { key, worker: -1 });
      this.pending.set(key, { id, key, tile, lite });
      this.ready.push({ id, key, tile, lite, vectors: {}, demBytes: {} });
    },
    post(worker, id, tile, lite) { dealt.push({ key: this.jobs.get(id).key, lite }); },
    ...extra,
  });
  const stand = (radius, { full = 0, except } = {}) => {
    for (const { key, tile, distance } of tilesAround(here, radius, zoom)) {
      if (!except?.(key, distance)) world.tiles.set(key, { key, tile, waiting: [], fade: 1, bytes: 0, base: 0, data: { lite: distance > full }, group: { children: [], visible: true } });
    }
  };
  return { world, dealt, stand };
}
const view = (east, north) => {
  const sw = offsetPosition(here, -east, -north), ne = offsetPosition(here, east, north);
  return { west: sw[0], south: sw[1], east: ne[0], north: ne[1] };
};

test('a tile far off is built by one builder, one needed at once by the whole crew', () => {
  const far = [1, 2, 3, 4, 5].map(i => ({ key: `far ${i}`, left: 60 + i, build: 4 }));
  assert.deepEqual([...buildersFor(far, 3).values()], [1, 1, 1, 1, 1]);
  const all = buildersFor([...far, { key: 'here', left: 0, build: 4 }], 3);
  assert.equal(all.get('here'), 3);
  assert.equal(all.get('far 1'), 1, 'and the far ones still wait for their turn');
  assert.equal(buildersFor([], 3).size, 0);
});

test('more builders join only when fewer would not have the tiles ready in time', () => {
  const need = (left, count) => buildersFor(Array.from({ length: count }, (_, i) => ({ key: String(i), left, build: 4 })), 3).get('0');
  assert.equal(need(12, 3), 1);
  assert.equal(need(11, 3), 2);
  assert.equal(need(5, 3), 3);
  assert.equal(need(1, 9), 3, 'never more than there are');
  // a crowd further on: the one tile before it is begun while others are at work too, or the crowd would come late
  const row = buildersFor([{ key: 'first', left: 20, build: 4 }, ...[1, 2, 3, 4, 5, 6].map(i => ({ key: `crowd ${i}`, left: 21, build: 4 })), { key: 'last', left: 200, build: 4 }], 3);
  assert.equal(row.get('first'), 2);
  assert.equal(row.get('crowd 6'), 2);
  assert.equal(row.get('last'), 1);
});

test('the time left is the way to where the lack shows at the speed one goes, less what comes round a build', () => {
  assert.equal(timeLeft(3000, 1000, 100), 17);
  assert.equal(timeLeft(900, 1000, 10), 0, 'it shows already');
  assert.equal(timeLeft(1100, 1000, 100), 0, 'no time to fetch it');
  assert.ok(timeLeft(1100, 1000, 0) > 60, 'standing still nothing is pressing');
  assert.equal(timeLeft(900, 1000, 100, 1600), Infinity, 'in sight now, left behind before it could be there');
  assert.equal(timeLeft(200, 1000, 100, 900), 0, 'left behind, and still in sight then');
  assert.equal(timeLeft(3000, 1000, 100, 2300), 17, 'on the way there');
});

test('driving round town keeps to one builder; what is missing inside the haze calls them all', t => {
  const beyond = streamed(t, { speed: 13 });
  beyond.stand(9000, { full: 2000, except: (key, distance) => distance > 1700 });
  beyond.world.update(here);
  assert.ok(beyond.world.pending.size >= 2, 'the next ones have their bytes fetched meanwhile');
  assert.equal(beyond.dealt.length, 1);
  beyond.world.update(here);
  assert.equal(beyond.dealt.length, 1);

  const bare = streamed(t, { speed: 13 });
  bare.world.update(here);
  assert.equal(bare.dealt.length, CREW);
  assert.ok(bare.dealt.some(job => job.key === tilesAround(here, 0, zoom)[0].key), 'the ground underfoot among the first');
});

test('at 800 km/h the way ahead takes the crew it needs, and no light tile is rebuilt that will be behind by then', t => {
  const flight = { at: offsetPosition(here, 0, 4600), radius: 1800, visualOnly: true };
  const fly = missing => {
    const { world, dealt, stand } = streamed(t, { speed: 222, hazeFar: 3850 });
    stand(12000, { except: key => missing.has(key) });
    world.update(here, 0, false, undefined, false, here, flight, 1);
    return dealt;
  };
  // the light tiles under the plane would be full in a slower one
  const next = tilesAround(offsetPosition(here, 0, 5600), 0, zoom)[0].key;
  assert.deepEqual(fly(new Set([next])), [{ key: next, lite: true }]);
  const corridor = new Set(tilesAround(flight.at, flight.radius, zoom).map(tile => tile.key));
  const dealt = fly(corridor);
  assert.equal(dealt.length, CREW);
  assert.ok(dealt.every(({ key, lite }) => lite && corridor.has(key)));
});

test('what a plane leaves behind waits while it needs the builders ahead; standing still both sides are alike', t => {
  const [ahead, behind] = [3800, -3800].map(north => tilesAround(offsetPosition(here, 0, north), 0, zoom)[0].key);
  const missing = new Set([ahead, behind]);
  for (const [speed, first] of [[222, [ahead]], [0, [ahead, behind]]]) {
    const { world, dealt, stand } = streamed(t, { speed, hazeFar: 3850 });
    stand(12000, { full: 12000, except: key => missing.has(key) });
    world.update(here, 0, false, undefined, false, here, { at: offsetPosition(here, 0, 4600), radius: 1800, visualOnly: true }, 1);
    assert.deepEqual([...world.pending.keys()].sort(), [ahead, behind].sort());
    assert.deepEqual(dealt.map(job => job.key).sort(), first.sort(), `${speed} m/s`);
  }
});

test('nothing new is begun in a camera blend', t => {
  const { world, dealt } = streamed(t);
  world.update(here, 0, false, undefined, true);
  assert.equal(world.pending.size, 0);
  const [{ key, tile }] = tilesAround(here, 0, zoom);
  world.request(key, tile, false);
  world.pump();
  assert.equal(dealt.length, 0, 'nor is one whose bytes came in just then');
  world.update(here);
  assert.ok(dealt.some(job => job.key === key), 'but right after it');
});

test('on the open map every hand builds what it shows and the ring round the car; the margin waits its turn', t => {
  const screen = view(1244, 700), shown = streamed(t);
  shown.world.mapBuild = true;
  shown.world.update(here, 0, false, screen, false, here);
  assert.equal(shown.dealt.length, CREW);

  const margin = streamed(t);
  margin.world.mapBuild = true;
  margin.stand(1450, { full: NEAR_DETAIL_M });
  margin.world.update(here, 0, false, screen, false, here);
  assert.equal(margin.dealt.length, 1);
  assert.ok(margin.dealt[0].lite);

  // the landing map while the vehicles are being prepared: all of it, so that the drive begins with nothing to build
  const landing = streamed(t, { allHands: true });
  landing.world.mapBuild = true;
  landing.stand(1450, { full: NEAR_DETAIL_M });
  landing.world.update(here, 0, false, screen, false, here);
  assert.equal(landing.dealt.length, CREW);
});

test('round the landing map every hand builds till the vehicles are nearly in, and never once one drives', async t => {
  const { ThreeMap } = await import('../src/world3d/map/ThreeMap.ts');
  const { holdStartup } = await import('../src/rendering/startupAssets.ts');
  const document = globalThis.document, end = Error('planned');
  globalThis.document = { hidden: false };
  t.after(() => { if (document === undefined) delete globalThis.document; else globalThis.document = document; });
  let share = 0.3, hands;
  const map = Object.assign(Object.create(ThreeMap.prototype), {
    landingAt: here, focusCar: null, flightView: 0, flightHaze: 1, extraReach: 1000, densityReach: { offset: 0 }, gpuWarmQueue: [], streamCalm: false,
    uniforms: { uFlightDetail: { value: 0 } }, rebase() {}, screenGroundBounds: () => view(1244, 700), screenStream: true,
    camera: { state: { center: here, zoom: 15, pitch: 0, bearing: 0, elevation: 0 }, update() {}, cameraAltitude: () => 1700 },
    world: { update() { hands = this.allHands; throw end; } },
  });
  const plan = () => { assert.throws(() => map.render(), error => error === end); return hands; };
  assert.equal(plan(), false, 'every vehicle is in');
  const vehicles = Promise.withResolvers();
  t.after(holdStartup(vehicles.promise, { required: true, share: () => share }));
  assert.equal(plan(), true);
  share = 0.9;
  assert.equal(plan(), false, 'what is begun now would still be in work as the drive begins');
  share = 0.3;
  map.landingAt = null;
  assert.equal(plan(), false);
});

test('the open map builds in full what the drive waits for and driving keeps, and no more', () => {
  for (const bootFullRadius of [1600, 2600, 3800]) {
    assert.equal(WorldTiles.prototype.carRing.call({ options: defaultWorldOptions, bootFullRadius }), NEAR_DETAIL_M);
  }
});

test('the speed is the player\'s, not the camera\'s: dragging the map or swooping down from it is no travel', t => {
  const { world } = streamed(t), now = performance.now;
  let clock = 1000;
  performance.now = () => clock;
  t.after(() => { performance.now = now; });
  // the camera comes 700 m in two seconds to a car that stands
  for (let i = 0; i <= 40; i++, clock += 50) world.update(offsetPosition(here, 700 - 17.5 * i, 0), 0, false, undefined, true, here);
  assert.equal(world.speed, 0);
  // a plane flies on under an open map that stays where it is
  for (let i = 0; i <= 200; i++, clock += 50) world.update(here, 0, false, view(1244, 700), false, offsetPosition(here, 0, i * 11.1));
  assert.ok(Math.abs(world.speed - 222) < 6, `${world.speed} m/s`);
});
