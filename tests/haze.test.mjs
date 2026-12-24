import './register-game.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
const { HAZE, HazeEdge, SkyEdge, circleAhead, gapAside, hazeGone, hazeShape, hazeShare, landView, skyPlace } = await import('../src/world3d/map/haze.ts');
const { HAZE_SHARE, SKY_LIGHT, SKY_PLACE, skyUniforms } = await import('../src/world3d/map/shaders/skyLight.ts');
const { SkyBodies } = await import('../src/world3d/map/sky.ts');
const { WorldTiles, defaultWorldOptions } = await import('../src/world3d/map/WorldTiles.ts');
const { ThreeMap } = await import('../src/world3d/map/ThreeMap.ts');
const { distanceToTile, tilesAround } = await import('../src/world3d/tiles/tilePlan.ts');
const { mercatorX, mercatorY } = await import('../src/world3d/mercator.ts');
const { MapCamera, mercatorPerMeter, mercatorX01, mercatorY01 } = await import('../src/world3d/map/camera.ts');
const { tileBuildingOrder } = await import('../src/world3d/map/drawOrder.ts');
const { opaqueOrder } = await import('../src/world3d/map/opaqueOrder.ts');
const { computeLighting } = await import('../src/world3d/map/lighting.ts');

const EDGES = [850, 1200, 2600, 3100, 3850, 4600, 7600];
/** the near edge the map gave the haze with its far one there, before: fogNear of ThreeMap.render */
const oldNear = far => Math.min(900 + (far - 1600) * 0.6, far * 0.75);
const smooth = t => t * t * (3 - 2 * t);
const rad = Math.PI / 180;

test('the haze only thickens on the way to its edge, and there it is whole, however high a thing stands', () => {
  for (const far of EDGES) for (const land of [-20, 0, 340]) {
    const shape = hazeShape(far, land);
    assert.ok(shape.near > 0 && shape.near + shape.most < far);
    let below = [0, 0, 0, 0];
    for (let d = 0; d <= far * 1.2; d += far / 400) {
      const shares = [land - 30, land, land + 120, land + 900].map(y => hazeShare(d, y, shape));
      shares.forEach((share, i) => {
        assert.ok(share >= below[i] && share >= 0 && share <= 1, `${far} at ${d}`);
        assert.equal(share === 1, d >= far, 'whole at the edge and not before it');
        if (d <= shape.near) assert.equal(share, 0);
        // what stands higher is never deeper in it
        if (i) assert.ok(share <= shares[i - 1]);
      });
      below = shares;
    }
  }
});

test('the middle distance is clearer than it was with the same edge, and there is no wall of haze', () => {
  for (const far of EDGES) {
    const now = hazeShape(far), was = hazeShape(far, 0, oldNear(far));
    let steepest = 0;
    for (let d = 0; d < far; d += 10) {
      const share = hazeShare(d, 0, now);
      // (a car on Low, whose haze begins past the middle of the way, had as clear a start)
      if (d < far * 0.97) assert.ok(share <= hazeShare(d, 0, was) + 0.02, `${far} at ${d}: ${share} was ${hazeShare(d, 0, was)}`);
      steepest = Math.max(steepest, hazeShare(d + far / 50, 0, now) - share);
    }
    // the last fiftieth of the way takes at most a tenth of the picture with it
    assert.ok(steepest <= 0.1, `${steepest}`);
  }
  // three kilometres off in flight on Medium: near half of the picture was haze, now a fifth
  assert.ok(hazeShare(3000, 0, hazeShape(3850, 0, 2260)) > 0.4);
  assert.ok(hazeShare(3000, 0, hazeShape(3850)) < 0.21);
  assert.ok(hazeShare(3000, 250, hazeShape(3850)) < 0.1, 'the top of a tower stands out of it');
});

test('in the old shape it is the even smoothstep between its two edges at any height', () => {
  const shape = hazeShape(2600, 55, 1500);
  for (let d = 1000; d < 3000; d += 50) for (const y of [0, 55, 400]) {
    assert.ok(Math.abs(hazeShare(d, y, shape) - smooth(Math.min(1, Math.max(0, (d - 1500) / 1100)))) < 1e-12);
  }
  assert.ok(Math.abs(hazeGone(shape) - (1500 + 1100 * 0.85)) < 1.5, 'and the houses end where they did');
});

test('houses are left out only where they are as good as haze, and always before its edge', () => {
  for (const far of EDGES) for (const was of [undefined, oldNear(far)]) {
    const shape = hazeShape(far, 0, was), gone = hazeGone(shape);
    assert.ok(gone < far && gone > far * 0.9, `${far}: ${gone}`);
    for (const y of [0, 60, 300, 541]) assert.ok(hazeShare(gone, y, shape) >= HAZE.gone - 1e-6);
  }
});

test('the edge never stands past ready land or the end of what is loaded, and is there at once', () => {
  const edge = new HazeEdge(), base = 3850, out = 750;
  let seed = 7;
  const chance = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  let ready = 5000, end = 5000;
  for (let i = 0; i < 4000; i++) {
    if (chance() < 0.05) ready = 700 + chance() * 6000;
    if (chance() < 0.02) end = 3500 + chance() * 3000;
    const before = edge.at, at = edge.step(1 / 30, { base, out, ready, end, flying: true });
    assert.equal(at, edge.at);
    assert.ok(at <= Math.max(HAZE.least, ready - HAZE.inside) + 1e-9, 'never past the first gap');
    assert.ok(at >= HAZE.least && at <= base + out);
    if (before) assert.ok(at - before <= HAZE.outSpeed / 30 + 1e-9, 'out no faster than houses come up');
  }
  // the end of the circle of tiles is not a gap: the haze leaves it at its own pace, and stays inside
  for (let i = 0; i < 300; i++) edge.step(0.1, { base, out, ready: Infinity, end: 4100, flying: true });
  assert.equal(edge.at, 4100 - HAZE.inside);
});

test('a car keeps what its settings give, and gets more only over land that is there', () => {
  const edge = new HazeEdge(), base = 2600, out = HAZE.outCar;
  assert.equal(edge.step(0, { base, out, ready: 900, end: 900, flying: false }), base, 'a gap a street away does not close the street');
  for (let i = 0; i < 100; i++) edge.step(0.1, { base, out, ready: 2900, end: 9000, flying: false });
  assert.equal(edge.at, 2900 - HAZE.inside);
  for (let i = 0; i < 100; i++) edge.step(0.1, { base, out, ready: Infinity, end: Infinity, flying: false });
  assert.equal(edge.at, base + out);
  // on a trip, or with the haze taken in by a slow machine, it comes back to the settings gradually
  const at = edge.step(0.1, { base, out: 0, ready: Infinity, end: Infinity, flying: false });
  assert.ok(Math.abs(at - (base + out - HAZE.inSpeed * 0.1)) < 1e-9);
});

test('a gap in the land counts where the picture shows it, and further off the more it is aside', () => {
  const view = landView(0, 77, 36.87, 16 / 9), span = 1400;
  assert.ok(view.half > 30 * rad && view.half < 40 * rad);
  assert.equal(gapAside(-700, 1000, span, view), 0, 'straight ahead');
  assert.equal(gapAside(-200, -300, span, view), 0, 'underfoot');
  // round the eye, from ahead to behind and back: it only grows, then only falls, the same on both sides
  const round = [];
  for (let a = 0; a <= 180; a += 5) {
    const x = Math.sin(a * rad) * 3000, y = Math.cos(a * rad) * 3000;
    const right = gapAside(x - span / 2, y - span / 2, span, view), left = gapAside(-x - span / 2, y - span / 2, span, view);
    assert.ok(Math.abs(right - left) < 1e-6);
    // a corner of it in the picture: it counts where it is
    const corners = [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([i, j]) => Math.abs(Math.atan2(x + i * span / 2, y + j * span / 2)));
    if (Math.min(...corners) < view.half) assert.equal(right, 0, `${a}°`);
    round.push(right);
  }
  round.forEach((more, i) => assert.ok(!i || more >= round[i - 1] - 1e-6));
  assert.ok(round.at(-1) > 5000, 'one straight behind holds nothing back');
  // the camera turned to it: there it counts
  assert.equal(gapAside(-700, -3000, span, landView(180, 77, 36.87, 16 / 9)), 0);
  assert.equal(gapAside(2000, -700, span, landView(90, 77, 36.87, 16 / 9)), 0);
  assert.ok(gapAside(2000, -700, span, landView(-90, 77, 36.87, 16 / 9)) > 5000);
});

test('the picture is taken to be where the camera really looks, and as wide', () => {
  const at = [-73.9855, 40.758], x0 = mercatorX01(at[0]), y0 = mercatorY01(at[1]), per = mercatorPerMeter(at[1]);
  // scene metres: x east, y up, z south (as ThreeMap.rebase)
  const toMercator = new THREE.Matrix4().set(per, 0, 0, x0, 0, 0, per, y0, 0, per, 0, 0, 0, 0, 0, 1);
  for (const [bearing, pitch] of [[0, 77], [30, 73], [90, 77], [-45, 60], [170, 80]]) {
    const camera = new MapCamera();
    Object.assign(camera.state, { center: at, zoom: 16.6, pitch, bearing, elevation: 0, width: 1920, height: 1080 });
    camera.update();
    const back = camera.mainMatrix.clone().multiply(toMercator).invert();
    const heading = (x, y) => {
      const [from, to] = [-1, 0.5].map(z => { const p = new THREE.Vector4(x, y, z, 1).applyMatrix4(back); return new THREE.Vector3(p.x / p.w, 0, p.z / p.w); });
      return Math.atan2(to.x - from.x, from.z - to.z);
    };
    const view = landView(bearing, pitch, camera.state.fov, 1920 / 1080), turn = a => Math.atan2(Math.sin(a), Math.cos(a));
    assert.ok(Math.abs(turn(view.heading - heading(0, 0))) < 1e-3, `${bearing}°: ${heading(0, 0) / rad}`);
    // the lower corners, where the picture sees furthest aside
    for (const side of [-1, 1]) assert.ok(Math.abs(Math.abs(turn(heading(side, -1) - view.heading)) - view.half) < 2e-3);
  }
});

test('the end of the loaded circle is taken where the picture shows it', () => {
  const north = landView(0, 77, 36.87, 16 / 9), south = landView(180, 77, 36.87, 16 / 9);
  assert.ok(Math.abs(circleAhead(0, 0, 4700, north) - 4700) < 1e-6);
  // 1500 m north of its middle: less is left ahead than behind
  assert.ok(circleAhead(0, 1500, 4700, north) < 3300 && circleAhead(0, 1500, 4700, north) >= 3200);
  assert.ok(circleAhead(0, 1500, 4700, south) > 5500);
  assert.equal(circleAhead(0, 9000, 4700, north), 0, 'outside of it nothing is promised');
});

test('the world tells how far its land goes in the picture: gaps ahead, the circle, a lite tile standing in', () => {
  const eye = [-8.42, 40.2], limit = 5000, view = landView(0, 77, 36.87, 16 / 9);
  const wanted = tilesAround(eye, 6000, defaultWorldOptions.zoom);
  const tiles = new Map(wanted.map(t => [t.key, { base: 0, baseMeshes: [] }]));
  const world = Object.assign(Object.create(WorldTiles.prototype), { options: defaultWorldOptions, tiles, streamPlan: { wanted } });
  assert.deepEqual(world.landAhead(eye, limit, view), { ready: limit, end: limit });
  world.streamPlan.ring = { at: eye, radius: 4400 };
  assert.ok(Math.abs(world.landAhead(eye, limit, view).end - 4400) < 1);

  const x = mercatorX(eye[0]), y = mercatorY(eye[1]), scale = Math.cos(eye[1] * rad);
  const under = wanted.find(t => t.distance === 0).tile;
  const row = (down) => wanted.find(t => t.tile.x === under.x && t.tile.y === under.y + down);
  const ahead = row(-2), behind = row(2); // (the rows of tiles are counted from the north)
  tiles.delete(ahead.key);
  assert.ok(Math.abs(world.landAhead(eye, limit, view).ready - distanceToTile(x, y, ahead.tile, scale)) < 1e-6);
  // a tile on its way in counts as ready while the one it takes the place of still stands
  tiles.set(ahead.key, { base: 2, retire: { base: 0, baseMeshes: [] } });
  assert.equal(world.landAhead(eye, limit, view).ready, limit);
  tiles.delete(behind.key);
  assert.equal(world.landAhead(eye, limit, view).ready, limit, 'a gap behind the plane is out of the picture');
  assert.ok(world.landAhead(eye, limit, landView(180, 77, 36.87, 16 / 9)).ready < 4000, 'and in it once the camera turns');
  world.streamPlan = null;
  assert.deepEqual(world.landAhead(eye, limit, view), { ready: limit, end: limit });
});

test('the map keeps the haze over ready land in flight, in a car and on a trip, on every setting', () => {
  let land = { ready: Infinity, end: Infinity }, asked = 0;
  const map = Object.assign(Object.create(ThreeMap.prototype), {
    camera: { state: { bearing: 20, pitch: 77, fov: 36.87, width: 1920, height: 1080 }, cameraMercator: { x: 0.29, y: 0.37 } },
    world: { landAhead: (_eye, limit) => { asked = limit; return { ready: Math.min(limit, land.ready), end: Math.min(limit, land.end) }; } },
    hazeEdge: new HazeEdge(), flightHaze: 1, flightView: 1, extraReach: 1000, wholeLook: false, flightStream: {}, streamDestination: null,
  });
  const settle = base => { let far = 0; for (let i = 0; i < 200; i++) far = map.hazeFar(0.1, base); return far; };
  const near = (a, b, why) => assert.ok(Math.abs(a - b) < 1e-6, `${a}, not ${b} ${why ?? ''}`);
  const most = 3850 * HAZE.same + HAZE.outFlight;
  near(settle(3850), most);
  assert.ok(asked >= most + HAZE.inside, 'it asks about all the land it may go out over');
  land = { ready: Infinity, end: 4400 };
  near(settle(3850), 4400 - HAZE.inside);
  land.ready = 3000;
  near(map.hazeFar(0.016, 3850), 3000 - HAZE.inside, 'at once');
  land.ready = 0;
  near(map.hazeFar(0.016, 3850), HAZE.least);
  // a machine that is too slow with everything else given up gets none of the extra metres
  Object.assign(map, { flightHaze: 0 });
  land = { ready: Infinity, end: Infinity };
  near(settle(3000), 3000 * HAZE.same);
  // High and Ultra stand further off as it is, and come in for a gap all the same
  Object.assign(map, { flightHaze: 1, wholeLook: true, extraReach: 2200 });
  near(settle(5191), 5191 * HAZE.same);
  land.ready = 3700;
  near(map.hazeFar(0.016, 5191), 3700 - HAZE.inside);
  // a trip: the land is loaded where it ends first
  Object.assign(map, { wholeLook: false, extraReach: 1000, streamDestination: {} });
  land = { ready: 0, end: 0 };
  near(settle(3850), 3850 * HAZE.same);
  // a car
  Object.assign(map, { flightView: 0, flightStream: null, streamDestination: null });
  land = { ready: Infinity, end: Infinity };
  near(settle(2600), 2600 * HAZE.same + HAZE.outCar);
  land = { ready: 300, end: 300 };
  near(settle(2600), 2600 * HAZE.same, 'a gap a street away does not close the street');
  land = { ready: Infinity, end: Infinity };
  Object.assign(map, { extraReach: -400 });
  near(settle(1200), 1200 * HAZE.same, 'Low is for a machine with nothing to spare');
});

test('on every setting the same houses are drawn as before, in clearer air', () => {
  for (const reach of [-400, 1000, 2200, 4000]) for (const [up, flight] of [[8, 0], [350, 1], [1300, 1]]) {
    // (near and far as the map puts them: ThreeMap.render)
    const lift = Math.min(450, up * 0.35), extra = reach > 0 ? reach : reach * (1 - flight);
    const near = 900 + lift + 760 * flight + extra * 0.6, far = 1600 + lift * 1.15 + 1250 * flight + extra;
    const was = hazeShape(far, 0, near), now = hazeShape(far * HAZE.same);
    const more = (hazeGone(now) / hazeGone(was)) ** 2;
    assert.ok(more > 0.98 && more < 1.03, `${reach}, ${up} m up: ${more} of the area`);
    for (const share of [0.6, 0.7, 0.8]) assert.ok(hazeShare(far * share, 0, now) <= hazeShare(far * share, 0, was) + 0.03);
    assert.ok(hazeShare(far * 0.75, 0, now) < 0.23 && hazeShare(far * 0.75, 0, was) > 0.25);
  }
});

test('the sky stands as low as the land ends in it, and does not bob while the edge breathes', () => {
  const sky = new SkyEdge();
  assert.equal(sky.dip(300), 0, 'level until the land is known');
  sky.step(0.016, 4000, null);
  assert.equal(sky.dip(300), 0);
  sky.step(0.016, 4000, 20);
  assert.ok(Math.abs(sky.dip(420) - 0.1) < 1e-9);
  assert.equal(sky.dip(-5), 0, 'under the land out there it stands level');
  assert.equal(sky.dip(9000), HAZE.dipMost);
  // the edge going in and out by 700 m every eight seconds, as over tiles still being built
  let low = 1, high = 0;
  for (let t = 0; t < 120; t += 0.05) {
    sky.step(0.05, 4000 - 350 * (1 + Math.sin(t / 8 * 2 * Math.PI)), 20);
    if (t > 60) { low = Math.min(low, sky.dip(370)); high = Math.max(high, sky.dip(370)); }
  }
  assert.ok((high - low) / rad < 0.15, `${(high - low) / rad}° up and down`);
  // a hill or a sea out there is taken over seconds, another end of the world at once
  sky.step(0.1, 3650, 120);
  assert.ok(sky.land < 25);
  for (let i = 0; i < 300; i++) sky.step(0.1, 3650, null);
  assert.ok(Math.abs(sky.land - 120) < 0.1);
  sky.step(0.1, 3650, 1900);
  assert.equal(sky.land, 1900);
});

test('the sun at the horizon of the sky is seen at the edge of the land', () => {
  const back = (ray, dip) => new THREE.Vector3(ray.x, ray.y + dip, ray.z).normalize(); // skyward of the shaders
  for (const dip of [0, 0.02, 0.1, HAZE.dipMost]) {
    for (let up = -1; up <= 1; up += 0.1) for (const a of [0, 1, 2.5]) {
      const flat = Math.sqrt(Math.max(0, 1 - up * up)), dir = new THREE.Vector3(Math.sin(a) * flat, up, Math.cos(a) * flat).normalize();
      const ray = skyPlace(dir, dip, new THREE.Vector3());
      assert.ok(Math.abs(ray.length() - 1) < 1e-9);
      assert.ok(back(ray, dip).distanceTo(dir) < 1e-9, 'one is the other the other way round');
    }
    const low = skyPlace(new THREE.Vector3(0, 0, 1), dip, new THREE.Vector3());
    assert.ok(Math.abs(low.y + dip) < 1e-12);
  }
  // overhead nothing moves
  assert.ok(skyPlace(new THREE.Vector3(0, 1, 0), 0.1, new THREE.Vector3()).y === 1);
});

/** A function of a shader as one of JavaScript: numbers only. */
function run(glsl, name, uniforms) {
  const body = glsl.match(new RegExp(`float ${name}\\(([^)]*)\\) \\{([\\s\\S]*?)\\n\\}`));
  const args = body[1].replaceAll('float ', ''), text = body[2].replaceAll('float ', 'const ');
  return new Function('clamp', 'max', ...Object.keys(uniforms), `return (${args}) => {${text}}`)(
    (v, a, b) => Math.min(b, Math.max(a, v)), Math.max, ...Object.values(uniforms));
}

test('the shaders thicken it by the same formula', () => {
  for (const [far, was] of [[3850], [4600], [2600, 1500]]) {
    const shape = hazeShape(far, 12, was);
    const share = run(HAZE_SHARE, 'hazeShare', { uFogNear: shape.near, uFogFar: shape.far, uHaze: { x: shape.lift, y: shape.most, z: shape.land, w: shape.even } });
    for (let d = 0; d < 6000; d += 130) for (const y of [0, 12, 90, 541]) {
      assert.ok(Math.abs(share(d, y) - hazeShare(d, y, shape)) < 1e-9);
    }
  }
  // what is drawn outside the city (the stands, the garage) has no haze of its own shape: the even one
  const { x, y, z, w } = skyUniforms.uHaze.value;
  assert.deepEqual([x, y, z, w, skyUniforms.uSkyDip.value], [0, 0, 0, 3, 0]);
});

test('every shader that reads the haze or the sky declares it once and is given it', async t => {
  // (the signs of the houses are drawn on a canvas)
  const pen = new Proxy({}, { get: (_, key) => () => key === 'measureText' ? { width: 1, actualBoundingBoxAscent: 1, actualBoundingBoxDescent: 0 } : {}, set: () => true });
  const saved = globalThis.document;
  globalThis.document = { createElement: () => ({ getContext: () => pen }) };
  t.after(() => { if (saved === undefined) delete globalThis.document; else globalThis.document = saved; });
  const { baseUniforms, groundMaterial, overlayMaterial, waterMaterial, roadMaterial, standMaterial, farBuildingMaterial, distantFacadeMaterial } = await import('../src/world3d/map/materials.ts');
  const { simpleLit, floraLit, standaloneUniforms } = await import('../src/world3d/map/simpleLit.ts');
  const { Soot } = await import('../src/world3d/map/destruction.ts');
  const { cityHaze } = await import('../src/rendering/cityHaze.ts');
  const { buildUfo } = await import('../src/rendering/mech/Ufo.ts');
  const all = [];
  const take = (name, material) => all.push([name, material.vertexShader, material.fragmentShader, material.uniforms]);
  const city = baseUniforms('#aabbcc'), alone = standaloneUniforms(), sky = new SkyBodies();
  const houses = farBuildingMaterial(city);
  for (const [name, material] of Object.entries({
    ground: groundMaterial(city), overlays: overlayMaterial(city), water: waterMaterial(city), roads: roadMaterial(city), stands: standMaterial(city),
    houses, 'far houses': distantFacadeMaterial(houses), props: simpleLit('#888888', alone), 'props of the city': simpleLit('#888888', city), flora: floraLit(alone),
    soot: new Soot(houses, 1).mesh.material, sky: sky.dome.material, stars: sky.stars.material, clouds: sky.clouds.mesh.material,
  })) take(name, material);
  buildUfo().hull.traverse(part => { if (part.material?.isShaderMaterial && part.material.fragmentShader.includes('uFogNear')) take('saucer', part.material); });
  const paint = cityHaze(new THREE.MeshStandardMaterial()), { vertexShader, fragmentShader, uniforms } = THREE.ShaderLib.standard;
  const shader = { uniforms: { ...uniforms }, vertexShader, fragmentShader };
  paint.onBeforeCompile(shader, {});
  all.push(['vehicles', shader.vertexShader, shader.fragmentShader, shader.uniforms]);
  assert.ok(all.some(([name]) => name === 'saucer'));
  for (const [name, vertex, fragment, uniforms] of all) for (const text of [vertex, fragment]) {
    for (const uniform of ['uFogNear', 'uFogFar', 'uHaze', 'uSkyDip', 'uEye', 'uSkyReach', 'uFogColor', 'uSkySun']) {
      const uses = text.match(new RegExp(`\\b${uniform}\\b`, 'g'))?.length ?? 0;
      if (!uses) continue;
      const declared = text.match(new RegExp(`uniform \\w+ (\\w+, )*${uniform}\\b`, 'g'))?.length ?? 0;
      assert.equal(declared, 1, `${name}: ${uniform}`);
      assert.ok(uniforms[uniform], `${name} is not given ${uniform}`);
    }
    for (const call of ['hazeShare', 'skyLight', 'skyAt', 'skyward', 'skyPlace', 'skyDepth']) {
      const first = text.search(new RegExp(`\\b${call}\\(`));
      if (first >= 0) assert.match(text.slice(Math.max(0, first - 6), first), /(float|vec3) $/, `${name}: ${call} is called before it is written`);
    }
    assert.doesNotMatch(text, /smoothstep\(uFogNear/, name);
  }
  assert.ok(SKY_LIGHT.includes('uSkyDip') && SKY_PLACE.includes('uSkyDip'));
});

test('the sky is drawn last of all that is opaque, at the depth where the haze has closed', () => {
  const sky = new SkyBodies(), parts = sky.group.children, own = sky.dome.material.uniforms;
  assert.equal(parts.length, 3);
  // (one that wrote no depth and stood before the sky would be painted over: only the sky itself does not)
  assert.ok(parts.every(part => part.material.depthTest && !part.material.depthWrite && !part.material.transparent));
  for (const name of ['uEye', 'uSkyReach', 'uSkyDip']) assert.ok(parts.every(part => part.material.uniforms[name] === own[name]), name);
  assert.equal(own.uSkyDip, skyUniforms.uSkyDip);

  sky.clouds.update = () => {}; // (they are painted by a card)
  const view = { eye: new THREE.Vector3(3, 340, 5), unproject: new THREE.Matrix4(), rows: 900, seconds: 0, glow: 6, renderer: null, at: [-74, 40.7], shown: 0, reach: 4600 };
  const light = computeLighting(new Date('2026-12-17T21:30:00Z'), 40.7, -74);
  sky.update(view, light);
  assert.deepEqual(own.uEye.value, view.eye);
  assert.equal(own.uSkyReach.value, 4600);
  const item = (id, renderOrder, groupOrder = 0) => ({ id, renderOrder, groupOrder, z: 1, object: { userData: {} }, material: { id, depthTest: true, depthWrite: true } });
  const list = [...parts.map((part, i) => item(100 + i, part.renderOrder, sky.group.renderOrder)), item(1, -4), item(2, -1), item(3, tileBuildingOrder(9000)), item(4, 1)];
  const sorted = list.sort(opaqueOrder({ properties: { get: () => ({}) } })).map(x => x.id);
  assert.deepEqual(sorted.slice(-3), [100, 101, 102], 'the sky, the stars on it, the clouds before them');
  // a stand says nothing of haze: there it is behind everything, as before
  sky.update({ ...view, reach: undefined }, light);
  assert.ok(own.uSkyReach.value > 1e8);
});
