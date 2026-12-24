import './register-game.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';

const { HazeEdge, SkyEdge } = await import('../src/world3d/map/haze.ts');
const { FramesAhead } = await import('../src/world3d/perf/FramesAhead.ts');
const { FlightResolution } = await import('../src/world3d/perf/FlightResolution.ts');
const { ThreeMap } = await import('../src/world3d/map/ThreeMap.ts');
const { MapCamera } = await import('../src/world3d/map/camera.ts');
const { baseUniforms } = await import('../src/world3d/map/shaders/uniforms.ts');
const { distantFacadeMaterial } = await import('../src/world3d/map/facadeMaterial.ts');
const { GameEngine } = await import('../src/game/GameEngine.ts');

/** A graphics card that finishes a frame when told to. Nobody may wait for it or ask about a mark thrown away. */
function card() {
  const gl = {
    SYNC_GPU_COMMANDS_COMPLETE: 1, CONDITION_SATISFIED: 2, TIMEOUT_EXPIRED: 3, WAIT_FAILED: 4,
    marks: [], asked: 0, lost: false,
    kept: () => gl.marks.filter(mark => !mark.deleted).length,
    finish(frames = Infinity) { for (const mark of gl.marks.filter(m => !m.done).slice(0, frames)) mark.done = true; },
    fenceSync(condition, flags) {
      assert.deepEqual([condition, flags], [1, 0]);
      if (gl.lost) return null;
      gl.marks.push({ done: false, deleted: false });
      return gl.marks.at(-1);
    },
    clientWaitSync(mark, flags, timeout) {
      gl.asked++;
      assert.deepEqual([flags, timeout], [0, 0], 'the page never waits for the card');
      assert.equal(mark.deleted, false);
      return gl.lost ? gl.WAIT_FAILED : mark.done ? gl.CONDITION_SATISFIED : gl.TIMEOUT_EXPIRED;
    },
    deleteSync(mark) { assert.equal(mark.deleted, false); mark.deleted = true; },
  };
  return gl;
}

/**
 * The page's animation frames, run by hand; returns what runs those booked. As in a browser, one
 * booked meanwhile waits for the next run, and one called off does not run in this one either.
 */
function pageFrames(t) {
  const booked = new Map();
  let id = 0;
  globalThis.document = { hidden: false };
  globalThis.requestAnimationFrame = fn => { booked.set(++id, fn); return id; };
  globalThis.cancelAnimationFrame = frame => booked.delete(frame);
  t.after(() => { for (const name of ['document', 'requestAnimationFrame', 'cancelAnimationFrame']) delete globalThis[name]; });
  return now => {
    for (const frame of [...booked.keys()]) {
      const fn = booked.get(frame);
      if (booked.delete(frame)) fn(now);
    }
  };
}

/**
 * An engine with its fields and nothing else: the tick is a field, so a bare prototype has none.
 * The constructor is stopped at its first look at the car, before it touches the page.
 */
function engineFields(fields) {
  let engine;
  const seen = new Proxy(GameEngine.prototype, { get(target, key, self) { engine ??= self; return Reflect.get(target, key, self); } });
  function Fields() {}
  Fields.prototype = seen;
  const stop = new Error('no further');
  assert.throws(() => Reflect.construct(GameEngine, [null, null, { get fuel() { throw stop; } }], Fields), error => error === stop);
  return Object.assign(engine, fields);
}

test('at the start two frames are on their way at most, and the next is drawn once one is done', () => {
  const gl = card(), ahead = new FramesAhead();
  assert.equal(ahead.full(gl, 0), false);
  ahead.add(gl, 0);
  assert.equal(ahead.full(gl, 17), false, 'one is being drawn: the next may lie ready behind it');
  ahead.add(gl, 33);
  for (const now of [50, 67, 83]) assert.equal(ahead.full(gl, now), true);
  gl.finish(1);
  assert.equal(ahead.full(gl, 100), false);
  assert.equal(gl.kept(), 1, 'the mark of a finished frame is given back');
});

test('a card gets three frames, a really slow one two; a long frame or a pause does not make it slow', () => {
  const gl = card(), ahead = new FramesAhead();
  let now = 0;
  // so many frames of `ms` each: how many may then wait at once?
  function after(frames, ms) {
    for (let i = 0; i < frames; i++) { gl.finish(); ahead.full(gl, now); ahead.add(gl, now += ms); }
    let waiting = 1;
    while (!ahead.full(gl, now)) { ahead.add(gl, now += Math.min(ms, 40)); waiting++; }
    return waiting;
  }
  assert.equal(after(5, 33), 2, 'slow until it has shown better');
  assert.equal(after(120, 33), 3, 'thirty a second');
  assert.equal(after(1, 200), 3, 'one long frame');
  assert.equal(after(5, 4000), 3, 'the map drawn when something moves on it');
  assert.equal(after(200, 50), 3, 'the pace of a paused game says nothing about the card');
  assert.equal(after(200, 60), 2);
  assert.equal(after(200, 50), 2);
  assert.equal(after(120, 19), 3);
});

test('ten seconds at sixty a second: the card is never left idle, and a slow one gets no older picture for it', () => {
  // the page needs `page` ms a frame and the card `work`; that a frame is done is seen 3 ms later
  function drive(page, work) {
    const ahead = new FramesAhead(), refresh = 1000 / 60;
    let clock = 0, tick = -1, free = 0, drawn = 0, late = 0;
    const gl = { TIMEOUT_EXPIRED: 3, deleteSync() {}, clientWaitSync: mark => mark.done + 3 <= clock ? 2 : 3,
      fenceSync: () => ({ done: free = Math.max(free, clock) + work }) };
    while (clock < 10000) {
      // a page still at work when its next frame comes takes it as soon as it is free
      tick = Math.max(tick + 1, Math.floor(clock / refresh));
      clock = Math.max(clock, tick * refresh);
      if (ahead.full(gl, clock)) continue;
      const start = clock;
      clock += page;
      ahead.add(gl, clock);
      // (it takes two or three seconds to learn how quick the card is)
      if (clock < 3000) continue;
      drawn++;
      late = Math.max(late, free - start);
    }
    return { fps: drawn / 7, late };
  }
  for (const [page, work, two] of [[14, 18, 40], [22, 22, 40], [18, 31, 30], [32, 33, 24]]) {
    const { fps } = drive(page, work);
    assert.ok(fps > 0.97 * 1000 / work, `${fps} a second of ${(1000 / work).toFixed(0)} (never more than two waiting: ${two})`);
  }
  const slow = drive(18, 60);
  assert.ok(slow.fps > 0.97 * 1000 / 60);
  assert.ok(slow.late <= 18 + 2 * 60, `${slow.late} ms from the start of a frame to its picture`);
});

test('a card silent for a second is not waited for, and a benchmark does not pile marks up', () => {
  const gl = card(), ahead = new FramesAhead();
  ahead.add(gl, 0);
  ahead.add(gl, 30);
  assert.equal(ahead.full(gl, 999), true);
  assert.equal(ahead.full(gl, 1000), false, 'the oldest is given up');
  ahead.add(gl, 1010);
  assert.equal(ahead.full(gl, 1020), true, 'the others are still waited for');
  // redraw() asks nobody
  for (let i = 0; i < 95; i++) ahead.add(gl, 1100 + i);
  assert.equal(gl.kept(), 8);
});

test('the marks of a lost context are dropped without a word to it', () => {
  const gl = card(), ahead = new FramesAhead();
  ahead.add(gl, 0);
  ahead.add(gl, 20);
  gl.lost = true;
  assert.equal(ahead.full(gl, 40), false, 'lost, but the page has not been told yet');
  ahead.add(gl, 40);
  assert.equal(ahead.full(gl, 60), false, 'a lost context gives no marks');
  gl.lost = false;
  ahead.add(gl, 80);
  ahead.add(gl, 100);
  assert.equal(ahead.full(gl, 110), true);
  const { asked } = gl;
  ahead.forget();
  assert.equal(ahead.full(gl, 120), false);
  assert.equal(gl.asked, asked);
});

test('a frame left out for the card is neither played nor drawn, and its time goes into the next', t => {
  const run = pageFrames(t);
  let behind = false;
  const steps = [], draws = [];
  const engine = engineFields({
    // the fly-in: the tick hands its time to one place only
    ready: true, driving: true, approachFrom: [0, 0], updateApproach: dt => steps.push(Math.round(dt * 1000)),
    mapShown: true, covered: false, hudTime: Infinity, sound: { soundFrame() {} }, coins: { updateFieldCoins() {} },
    map: { contextLost: false, leaveFrameOut: () => behind, renderFrame: () => draws.push(1) },
  });
  const frame = (now, late) => { behind = late; run(now); };
  engine.tick(1000);
  frame(1020, false);
  frame(1040, true);
  frame(1060, true);
  assert.deepEqual([steps, draws.length], [[0, 20], 2]);
  frame(1080, false);
  assert.deepEqual([steps, draws.length], [[0, 20, 60], 3], 'the time of the two left out is played');
  // one drawn in three from here: the counter shows what is seen, not the screen's rate
  for (let now = 1100, i = 1; now < 2500; now += 20, i++) frame(now, i % 3 !== 0);
  assert.ok(Math.abs(engine.fps - 1000 / 60) < 2, `${engine.fps} shown`);
  // a page hidden meanwhile lets the time go
  steps.length = 0;
  document.hidden = true;
  frame(2520, true);
  document.hidden = false;
  frame(9000, false);
  assert.deepEqual(steps, [0]);
});

test('a repaint of the map waits for the card too and never takes the turn of the game', t => {
  const run = pageFrames(t), gl = card();
  let now = 0, by = 'repaint', owed = 0;
  t.mock.method(performance, 'now', () => now);
  const drawn = [];
  const map = Object.assign(Object.create(ThreeMap.prototype), {
    ahead: new FramesAhead(), renderer: { getContext: () => gl }, flightResolution: new FlightResolution(),
    postFx: { setMultisample() {} }, world: {}, starting: false, contextLost: false, frame: 0,
    // a map that wants another frame all the time, as with T held
    render() { drawn.push(by); this.triggerRepaint(); this.ahead.add(gl, now); },
  });
  // the card has a frame done in every second one of the page's
  const refresh = () => { now += 17; if (++owed % 2 === 0) gl.finish(1); run(now); };

  // the map alone: the first two go straight to the card, then one for each it gives back
  map.triggerRepaint();
  for (let i = 0; i < 12; i++) refresh();
  assert.ok(drawn.length >= 6 && drawn.length <= 8, `${drawn.length} drawn in 12`);
  assert.ok(gl.marks.filter(mark => !mark.done).length <= 2);

  // The game sets off behind the map's repaint. Left out once, it goes first from then on.
  const engine = engineFields({
    ready: true, driving: true, approachFrom: [0, 0], updateApproach() {}, mapShown: true, covered: false, hudTime: Infinity,
    sound: { soundFrame() {} }, coins: { updateFieldCoins() {} },
    map: { contextLost: false, leaveFrameOut: () => map.leaveFrameOut(), renderFrame(...args) { by = 'game'; map.renderFrame(...args); by = 'repaint'; } },
  });
  engine.tick(now);
  for (let i = 0; i < 3; i++) refresh();
  drawn.length = 0;
  for (let i = 0; i < 40; i++) refresh();
  assert.ok(drawn.length >= 19, `${drawn.length} drawn in 40`);
  assert.deepEqual([...new Set(drawn)], ['game']);

  // the loader and a lost context have their own order
  gl.finish = () => {};
  for (let i = 0; i < 4; i++) refresh();
  assert.equal(map.gpuBehind(), true);
  map.starting = true;
  assert.equal(map.gpuBehind(), false);
  map.starting = false;
  map.contextLost = true;
  assert.equal(map.gpuBehind(), false);
});

test('the far facades are the plain ones in flight as on the road, and whole on the map from above', t => {
  pageFrames(t);
  const reached = new Error('the houses are chosen'), at = [-73.99, 40.75], camera = new MapCamera();
  Object.assign(camera.state, { center: at, zoom: 15, pitch: 70, width: 1600, height: 900 });
  let plain;
  const world = new Proxy({
    cullBuildings(clip, eye, far, allowDistant) { plain = allowDistant; throw reached; },
    busy: () => false, lodScale: 1,
  }, { get: (own, key) => key in own ? own[key] : () => undefined });
  const map = Object.assign(Object.create(ThreeMap.prototype), {
    camera, world, uniforms: baseUniforms('#dde8f0'), gpuWarmQueue: [], fused: [], layers: [], densityReach: { offset: 0 },
    origin: { x01: 0.3, y01: 0.37, lat: 40.75 }, focusCar: { at, altitude: 480, heading: 0 }, extraReach: 0, flightHaze: 1,
    sceneToMercator: new THREE.Matrix4(), clipScratch: new THREE.Matrix4(), sceneCamera: new THREE.Camera(),
    hazeEdge: new HazeEdge(), skyEdge: new SkyEdge(), edgeClock: 0, edgeLandAt: -Infinity, minFar: 0, hazePlane: 0,
    groundAt: () => 0, screenGroundBounds: () => ({ west: 0, south: 0, east: 1, north: 1 }), updateDensityReach: () => 0,
  });
  for (const step of ['rebase', 'updateSeason', 'updateLighting', 'updateFlare', 'placeLamps', 'placeHoles', 'placePanes', 'placeFires']) map[step] = () => {};
  const choose = view => { Object.assign(map, view); plain = undefined; assert.throws(() => map.render(), error => error === reached); return plain; };
  assert.equal(choose({ flightView: 0 }), true, 'a car');
  assert.equal(choose({ flightView: 1 }), true, 'a jet');
  assert.equal(choose({ flightView: 1, screenStream: true }), false, 'the map');
});

test('a cloud shades the plain far facades as it does the streets between them', () => {
  const plain = distantFacadeMaterial(new THREE.ShaderMaterial({ uniforms: baseUniforms('#dde8f0'), vertexShader: 'void main() {}' }));
  assert.match(plain.fragmentShader, /vDistantSun \* \(1\.0 - cloudSun\(vWorld\)\)/);
  assert.match(plain.fragmentShader, /vec3 color = vDistant \* shade;/);
  assert.match(plain.fragmentShader, /vDistantGlass \* shade/);
});
