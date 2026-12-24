import './register-game.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { FramesAhead } = await import('../src/world3d/perf/FramesAhead.ts');
const { GameEngine } = await import('../src/game/GameEngine.ts');
const { VehicleController } = await import('../src/game/VehicleController.ts');
const { cars } = await import('../src/config/vehicle.config.ts');

const TURN = 1000 / 60, at = [-73.98655, 40.7565];
/** A page that may give a frame at each of its turns, and a card that takes `costs[i]` ms over the i-th of them. */
function page(costs) {
  let now = 0, free = 0, given = 0;
  const gl = {
    SYNC_GPU_COMMANDS_COMPLETE: 1, TIMEOUT_EXPIRED: 2, deleteSync() {},
    fenceSync: () => ({ done: free = Math.max(free, now) + (costs[given++] ?? costs.at(-1)) }),
    clientWaitSync: mark => mark.done <= now ? 3 : 2,
  };
  const ahead = new FramesAhead();
  return { ahead, turn(draws = true) { now += TURN; if (!ahead.full(gl, now) && draws) ahead.add(gl, now); return now; } };
}

test('a card that slept keeps up only after its slow first frames', () => {
  // as measured on a laptop with the camera held and tiles still being built (ms a frame)
  const { ahead, turn } = page([50, 157, 96, 58, 36, 36, 30, 26, 24]);
  let now = 0;
  while (!ahead.keepsUp(0) && now < 2000) now = turn();
  assert.ok(now > 50 + 157 + 96 + 58 + 36 && now < 700, `${now} ms`);
  const slow = page([90]);
  for (let i = 0; i < 100; i++) { slow.turn(); assert.equal(slow.ahead.keepsUp(0), false); }
});

test('a card is judged by its frames since then alone, and three of them are enough', () => {
  for (const [cost, longest] of [[8, 70], [36, 180]]) {
    const { ahead, turn } = page([cost]);
    let now = 0;
    // the still map: a frame every third turn
    for (let i = 0; i < 30; i++) now = turn(i % 3 === 0);
    const pressed = now;
    assert.equal(ahead.keepsUp(pressed), false, 'the still map says nothing of the drive');
    while (!ahead.keepsUp(pressed)) now = turn();
    assert.ok(now - pressed <= longest, `${cost} ms a frame: ${now - pressed} ms`);
  }
});

const awaken = (t, awake, parked = 0) => {
  let clock = 5000;
  t.mock.method(performance, 'now', () => clock);
  const document = globalThis.document;
  globalThis.document = { hidden: false };
  t.after(() => { if (document === undefined) delete globalThis.document; else globalThis.document = document; });
  const views = [], told = [], street = [], car = cars[0];
  const engine = Object.assign(Object.create(GameEngine.prototype), {
    settings: { terrain: false }, car, garage: new Set([car.id]), keys: new Set(), feed: {}, spawn: {}, crime: {}, hauler: {},
    vehicle: new VehicleController(at, 0), renderVehicle: { position: at, reset() {} }, altitude: 0, distance: 19, pitch: 70, orbit: 0,
    driving: false, paused: false, approachMs: 2200, setMapViewUi() {}, onApproach: (...state) => told.push(state),
    trafficNetwork: { beginFrame() {} }, sideAskedAt: at, sharedTraffic: { get settled() { return clock - 5000 >= parked; } },
    combat: { syncExtraTargets: dt => street.push(dt) },
    map: {
      setInteractive() {}, setScreenStream() {}, endStreamBurst() {}, setStreamCalm() {}, setFocusCar() {}, areTilesLoadedAround: () => true,
      getCenter: () => ({ lng: at[0], lat: at[1] }), getZoom: () => 15, getPitch: () => 0, getBearing: () => 0, getCenterElevation: () => 0,
      jumpTo: view => views.push(view), gpuKeepsUp: since => { assert.equal(since, 5000); return clock - since >= awake; },
    },
  });
  assert.ok(engine.setDriving(true));
  const first = { ...engine.approachFrom };
  let moved = null;
  for (; moved == null && clock < 7000; clock += 20) {
    engine.updateApproach(0.02);
    if (engine.approachElapsed > 0) moved = clock - 5000;
    else assert.deepEqual(views.at(-1), first, 'every frame till then is drawn, and shows the view that stood');
  }
  return { moved, told, street, frames: views.length, elapsed: engine.approachElapsed };
};

test('the key is answered at once and the camera sets off as soon as the card is awake', t => {
  const { moved, told, elapsed } = awaken(t, 0);
  assert.deepEqual(told, [[true, false]]);
  assert.equal(moved, 0, 'a card that keeps up is not waited for any longer');
  assert.equal(elapsed, 20);
});

test('till then the first view stands, drawn at the full rate, and its time does not run', t => {
  const { moved, told, frames, elapsed } = awaken(t, 260);
  assert.deepEqual(told, [[true, false]]);
  assert.equal(moved, 260);
  assert.equal(frames, 14);
  assert.equal(elapsed, 20);
});

test('a card that never keeps up is waited for seven tenths of a second and no longer', t => {
  assert.equal(awaken(t, Infinity).moved, 700);
});

test('the street gets its cars while the view stands, and is not waited for longer than the card', t => {
  const { moved, street } = awaken(t, 0, 200);
  assert.equal(moved, 200);
  assert.equal(street.length, 11);
  assert.ok(street.every(dt => dt === 0.02), 'they drive from the first frame on');
  assert.equal(awaken(t, 0, Infinity).moved, 700);
});

test('the drive waits for the same streets as the fly-in: it never stands and waits for tiles nobody asked for', async () => {
  const { NEAR_DETAIL_M, WorldTiles } = await import('../src/world3d/map/WorldTiles.ts');
  const { ThreeMap } = await import('../src/world3d/map/ThreeMap.ts');
  const asked = [];
  ThreeMap.prototype.detailShare.call({ world: { loadShare: (_, lite, full) => { asked.push(lite, full); return 1; } } }, at);
  const engine = Object.assign(Object.create(GameEngine.prototype), {
    settings: { terrain: false }, car: cars[0], garage: new Set([cars[0].id]), keys: new Set(), feed: {}, spawn: {}, crime: {}, hauler: {},
    vehicle: new VehicleController(at, 0), renderVehicle: { position: at, reset() {} }, setMapViewUi() {}, onApproach() {},
    map: {
      setInteractive() {}, setScreenStream() {}, endStreamBurst() {}, setStreamCalm() {}, areTilesLoadedAround: (_, radius) => { asked.push(radius); return true; },
      getCenter: () => ({ lng: at[0], lat: at[1] }), getZoom: () => 15, getPitch: () => 0, getBearing: () => 0, getCenterElevation: () => 0,
    },
  });
  engine.setDriving(true);
  assert.deepEqual(asked, [NEAR_DETAIL_M, NEAR_DETAIL_M, NEAR_DETAIL_M]);
  assert.equal(WorldTiles.prototype.carRing.call({}), NEAR_DETAIL_M, 'and the map builds just these');
});
