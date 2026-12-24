import './register-game.mjs';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { PbfWriter } from 'pbf';
const { WorldTiles, NEAR_DETAIL_M, defaultWorldOptions } = await import('../src/world3d/map/WorldTiles.ts');
const { Destruction } = await import('../src/world3d/map/destruction.ts');
const { WreckFire } = await import('../src/rendering/effects/WreckFire.ts');
const { buildWorldTile } = await import('../src/world3d/tiles/worldTile.ts');
const { RAIL_CONTACT_HEIGHT, RAIL_CATENARY_HEIGHT, RAIL_MAST_KIND } = await import('../src/world3d/tiles/roadStyle.ts');
const { buildRoadSurface, surfaceHeight } = await import('../src/world3d/tiles/roadSurface.ts');
const { createCloseTreeModels, createFarFloraModels, createFloraModels } = await import('../src/world3d/map/floraModels.ts');
const { VegetationRenderer } = await import('../src/world3d/map/vegetation.ts');
const { FLORA_MODELS } = await import('../src/world3d/tiles/flora.ts');
const { mercatorX, mercatorY, lngFromMercator, latFromMercator, tileAt, tileCorner, tileSpan } = await import('../src/world3d/mercator.ts');
const { ThreeMap } = await import('../src/world3d/map/ThreeMap.ts');
const { FlightResolution } = await import('../src/world3d/perf/FlightResolution.ts');
const { tilesAround, bootReach } = await import('../src/world3d/tiles/tilePlan.ts');
const { offsetPosition, resolveVehicleCollision, VehicleController } = await import('../src/game/VehicleController.ts');
const { DinoFootContacts } = await import('../src/game/mech/DinoFootContacts.ts');
const { CityPatrol, cityDamage, DRAGON_LANDS, FUTURE_ARRIVAL_MS, futureShield, stillArriving } = await import('../src/game/traffic/CityPatrol.ts');
const { TrafficRoadNetwork, createTrafficBot } = await import('../src/game/TrafficBots.ts');
const { RaiderInvasion, STORY, fightRelief, reliefForce, storyFight, storyReward, storyWave } = await import('../src/game/events/RaiderInvasion.ts');
const { walkerHitRay, walkerHullDistance } = await import('../src/game/WalkerHitbox.ts');
const { SharedTraffic, CITY_RAIDER_REWARD } = await import('../src/game/net/SharedTraffic.ts');
const { readWalkerPose } = await import('../src/net/protocol.ts');
const { interpolateWalker } = await import('../src/net/NetClient.ts');
const { MapCamera, saucerCamera } = await import('../src/world3d/map/camera.ts');
const { GameEngine } = await import('../src/game/GameEngine.ts');

test('missing rail heights are retried after streaming without duplicating an ungraded segment', async () => {
  const {SoundScene} = await import('../src/game/SoundScene.ts');
  const sent = [], a=[0,0], b=[.001,0];
  let height = null;
  const scene = new SoundScene({
    rails:{ *segments(){ yield ['rail',a,b]; yield ['tram',a,b]; } },
    map:{groundAt:()=>height}, players:{rails:batch=>sent.push(batch)},
  });
  scene.sendRails(a,0);
  scene.sendRails(a,3000);
  assert.deepEqual(sent,[[['rail',a,b],['tram',a,b]]]);
  height = 12;
  scene.sendRails(a,6000);
  scene.sendRails(a,9000);
  assert.equal(sent.length,2);
  assert.deepEqual(sent[1],[['rail',a,b,12,12],['tram',a,b,12,12]]);
});
const { createCarParachute } = await import('../src/rendering/effects/CarParachute.ts');
const { FuelTank } = await import('../src/game/Fuel.ts');
const { GameAudio } = await import('../src/audio/GameAudio.ts');
const { CLIPS } = await import('../src/audio/clips.ts');
const { Nitro } = await import('../src/game/Nitro.ts');
const { CameraRig } = await import('../src/game/CameraRig.ts');
const { cameraConfig, zoomForDistance } = await import('../src/config/camera.config.ts');
const { Dealership } = await import('../src/game/economy/Dealership.ts');
const { Ground } = await import('../src/game/Ground.ts');
const { DragonFlight } = await import('../src/game/mech/DragonFlight.ts');
const { BuildingCollisions } = await import('../src/game/BuildingCollisions.ts');
const { Spawn } = await import('../src/game/world/Spawn.ts');
const { Heist } = await import('../src/game/crime/Heist.ts');
const { Race } = await import('../src/game/events/Race.ts');
const { Missions, sharedKind } = await import('../src/game/events/Missions.ts');
const { Jobs } = await import('../src/game/jobs/Jobs.ts');
const { measureMapScale } = await import('../src/game/hud/mapScale.ts');
const { advanceLightning, InvasionFlight, UFO_BEAM_RADIUS, UFO_HP, UFO_RADIUS, intersectUfo } = await import('../src/game/events/Invasion.ts');
const { BATMOBILE_ID, FIRE_TRUCK_ID, MECH_JET_SWING } = await import('../src/game/tuning.ts');
const { buildUfo, buildUfoShadow } = await import('../src/rendering/mech/Ufo.ts');
const { Rockets } = await import('../src/rendering/mech/Rockets.ts');
const { Fighter, FIGHTER_CEILING, FIGHTER_ID, FIGHTER_ROLL_AXIS, FIGHTER_WIDTH_SCALE, LANDING_MAX, TAKEOFF_SPEED, fighterCameraPitch } = await import('../src/game/Fighter.ts');
const { LIZARD_BODY_LENGTH, LIZARD_ID, LIZARD_SCALE, LIZARD_SPEED, Spider, SPIDER_ID } = await import('../src/game/Spider.ts');
const { Saucer, SAUCER_CEILING, SAUCER_ID, SAUCER_LIGHTNING_DIAMETER, SAUCER_LIGHTNING_SPEED, SAUCER_SPEED, TIME_MACHINE_ID, TIME_MACHINE_MOTION, saucerHullClearance, saucerSpawnAltitude } = await import('../src/game/Saucer.ts');
const { cars, dealershipCars, ownedVehicles, vehicleName } = await import('../src/config/vehicle.config.ts');
const { getLang, setLang } = await import('../src/i18n/index.ts');
const { UnitNames } = await import('../src/game/events/unitNames.ts');
const { mountTimeMachineJets, updateTimeMachineJets } = await import('../src/rendering/vehicleLayer/timeMachineJets.ts');
const { Hauler, canCable } = await import('../src/game/Hauler.ts');
const { Battle, battlePlan, BATTLE_UNITS } = await import('../src/game/events/Battle.ts');
const { seededRandom } = await import('../src/world3d/map/sharedRandom.ts');
const { buildSpider, SpiderRig } = await import('../src/rendering/vehicleLayer/spiderModel.ts');
const { buildLizard } = await import('../src/rendering/vehicleLayer/lizardModel.ts');
const { LizardShadow, prepareSilhouette } = await import('../src/rendering/vehicleLayer/lizardShadow.ts');
const { JetDebris } = await import('../src/rendering/effects/JetDebris.ts');
const { buildFighter, placeFighterRollPivot, updateFighterJets } = await import('../src/rendering/vehicleLayer/fighterModel.ts');
const { FIGHTER_ROCKET_TAIL } = await import('../src/rendering/vehicleLayer/fighterRocketModel.ts');
const { eastNorth, metersBetween } = await import('../src/game/meters.ts');
const { WaterCollisionController } = await import('../src/game/WaterCollisionController.ts');
const { placeIndicator } = await import('../src/game/hud/indicators.ts');
const { createFireCallState, startFireCall, updateFireCall } = await import('../src/game/missions/fireCall.ts');
const { PreparedTransfer } = await import('../src/game/PreparedTransfer.ts');
const { missionAreas } = await import('../src/game/missionPopulation.ts');
const { cameraTransition, chaseEyeLift, wrapDegrees } = await import('../src/game/cameraTransition.ts');
const { raceCourse, RaceProgress } = await import('../src/game/RaceCourse.ts');
const { Combat } = await import('../src/game/Combat.ts');
const { MissionBotDriver } = await import('../src/game/traffic/MissionBots.ts');
const { EmergencyResponse } = await import('../src/game/traffic/EmergencyResponse.ts');
const { BEAST_BODY_PAINT, DRAGON_ID, DRAGON_SCALE, WORM_ID, POLICE_COPTER_ID, DINO_CHASSIS, DINO_FLAME_POWER, DINO_FLAME_RANGE, DINO_GROWTH, DINO_ID, DINO_JUMP_HEIGHT, DINO_JUMP_RANGE, DINO_JUMP_SPEED, DINO_SCALE, MECH_FLAME_RANGE, MECH_ID, TANK_ID, HUNTER_ID, BATTLE_TANK_ID, TANK_SPEED, mechRocketDamage, resolveLoadout } = await import('../src/game/mech/MechSpec.ts');
const { MechRig } = await import('../src/rendering/mech/MechRig.ts');
const { DINO_COLORS, buildDinoMech, buildMech, replaceArms } = await import('../src/rendering/mech/mechModel.ts');
// Read the articulated models from disk before building any of them.
const { loadSculptureParts, sculptureParts } = await import('../src/rendering/mech/walkerParts.ts');
for (const [body, file] of Object.entries({ walker: 'walker', tank: 'tank', battleTank: 'battle-tank', copter: 'copter' })) {
  await loadSculptureParts(body, async () => {
    const bytes = readFileSync(new URL(`../public/models/mech/${file}.glb`, import.meta.url));
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  });
}
const { buildTank } = await import('../src/rendering/mech/tankModel.ts');
const { WalkerSurface } = await import('../src/rendering/mech/walkerSurface.ts');
const { TireTracks } = await import('../src/rendering/TireTracks.ts');
const { WaterWake } = await import('../src/rendering/WaterWake.ts');
const { loadCar } = await import('../src/rendering/vehicleLayer/carModel.ts');
const { vehicleLayer } = await import('../src/rendering/VehicleLayer.ts');
const { carStepRise, tankWreckRise } = await import('../src/game/groundSupport.ts');

function visibleBodyBounds(root) {
  const box = new THREE.Box3();
  root.updateWorldMatrix(true, true);
  root.traverseVisible(part => {
    if (part instanceof THREE.Mesh && !part.userData.beacon) box.expandByObject(part, true);
  });
  return box;
}

test('grouped walker surfaces preserve every panel pose, finish and triangle through a turn', () => {
  for (const build of [() => buildMech(), () => buildTank('#4f5c2e')]) {
    const model = build(), other = build();
    const scene = new THREE.Scene(), parent = new THREE.Group();
    scene.scale.setScalar(3e-8);
    scene.position.set(0.47, 0.39, 0);
    scene.add(parent);
    parent.add(model.root);
    const panels = [];
    model.root.traverse(m => {
      if (m.userData.shared && !m.userData.weapon && Array.isArray(m.material)) panels.push(m);
    });
    const surface = WalkerSurface.create(model.root), second = WalkerSurface.create(other.root);
    assert.ok(surface && second);
    scene.add(surface);
    assert.equal(surface.geometry, second.geometry);
    assert.notEqual(surface.skeleton, second.skeleton);
    assert.equal(surface.material, panels[0].material);
    assert.ok(surface.geometry.groups.length <= 3);
    const expected = new Map();
    let offset = 0;
    for (const mesh of panels) {
      assert.equal(mesh.layers.isEnabled(0), false);
      assert.notEqual(mesh.layers.mask, 0, 'moving shadows still see the original joints');
      for (const { materialIndex, start, count } of mesh.geometry.groups) {
        if (!expected.has(materialIndex)) expected.set(materialIndex, []);
        for (let i = start; i < start + count; i++) expected.get(materialIndex).push(offset + mesh.geometry.index.getX(i));
      }
      offset += mesh.geometry.attributes.position.count;
    }
    for (const { materialIndex, start, count } of surface.geometry.groups) {
      assert.deepEqual([...surface.geometry.index.array.slice(start, start + count)], expected.get(materialIndex));
    }
    for (const yaw of [0, Math.PI]) {
      parent.rotation.y = yaw;
      model.cabin.rotation.y = yaw * 0.25;
      model.tracks?.advance(1, yaw * 0.01);
      scene.updateMatrixWorld(true);
      let first = 0;
      for (const m of panels) {
        const toModel = model.root.matrixWorld.clone().invert().multiply(m.matrixWorld);
        const p = m.geometry.attributes.position;
        const point = new THREE.Vector3().fromBufferAttribute(p, p.count - 1).applyMatrix4(toModel);
        assert.ok(surface.getVertexPosition(first + p.count - 1, new THREE.Vector3()).distanceTo(point) < 1e-5, m.name);
        first += p.count;
      }
    }
    let released = 0;
    surface.geometry.addEventListener('dispose', () => released++);
    surface.release();
    assert.equal(released, 0);
    assert.ok(panels.every(p => p.layers.mask === 1));
    second.release();
    assert.equal(released, 1);
  }
});

test('Judgment Day shares reflections, preserves geometry and restores the daytime finish', async () => {
  const { nightPanorama } = await import('../src/rendering/mech/nightSteel.ts');
  const map = nightPanorama();
  function checkFinish(model, bodyName) {
    const body = model.root.getObjectByName(bodyName);
    const skin = body.material;
    const original = skin.slice();
    const geometry = body.geometry;
    model.setNightSteel(map);
    const chrome = skin[1];
    for (const material of skin.slice(0, 2)) {
      assert.ok(material instanceof THREE.MeshStandardMaterial);
      assert.equal(material.envMap, map);
      assert.ok(material.metalness >= 0.85 && material.roughness <= 0.35);
    }
    assert.equal(skin[2], original[2]);
    model.setNightSteel(null);
    original.forEach((material, i) => assert.equal(skin[i], material));
    model.setNightSteel(map);
    assert.equal(skin[1], chrome);
    assert.equal(body.geometry, geometry);
  }
  for (const finish of ['texture', 'polish']) {
    checkFinish(buildMech({}, finish), 'pelvis');
    checkFinish(buildTank('#4f5c2e', undefined, finish), 'hull');
  }
  map.dispose();
});

test('Judgment Day keeps two separate jet lights in layer space, stronger with thrust and off by day', async () => {
  const { glowLights } = await import('../src/rendering/effects/glowLights.ts');
  const model = buildMech();
  const layer = new THREE.Scene();
  layer.add(model.root);
  layer.position.set(100, 25, -50);
  layer.rotation.y = Math.PI / 2;
  const lights = Array.from({ length: 4 }, () => new THREE.PointLight());
  const update = (night, boost) => {
    glowLights.begin();
    for (const jet of model.jets) jet.flame.visible = boost > 0;
    glowLights.lightJets(model.jets, layer, night, boost, 500);
    glowLights.apply(glowLights.eye, lights);
  };
  update(1, 0);
  const idle = lights[0].intensity;
  assert.ok(idle > 0 && lights[1].intensity > 0 && lights[2].intensity === 0);
  assert.ok(lights[0].position.distanceTo(lights[1].position) > 1);
  assert.ok(lights[0].position.length() < 15);
  update(1, 1);
  assert.ok(lights[0].intensity > idle && model.jets[0].rim.emissive.r > 1);
  update(0, 1);
  assert.ok(lights.every(light => !light.intensity));
  assert.equal(model.jets[0].rim.emissive.r, 0);
  glowLights.begin();
});

test('Judgment Day admits a late nearby blast and fades from hot white to red', async () => {
  const { glowLights, blastLight } = await import('../src/rendering/effects/glowLights.ts');
  glowLights.begin();
  glowLights.eye.set(0, 0, 0);
  for (let i = 0; i < 40; i++) glowLights.add(100 + i * 10, 0, 0, [1, 0.2, 0], 1, 16);
  const color = [];
  blastLight(0, color);
  assert.ok(color[2] > 0.5);
  glowLights.add(2, 1, 0, color, 3, 24);
  const picked = glowLights.pick(glowLights.eye, 4);
  assert.equal(picked.length, 4);
  assert.equal(picked[0].x, 2);
  blastLight(0.6, color);
  assert.ok(color[0] > 5 * color[1] && color[1] > color[2]);
  blastLight(1, color);
  assert.deepEqual(color, [0, 0, 0]);
  glowLights.begin();
});

test('city patrol climbs facades and switches to the latest attacker', () => {
  const origin = [-8.8, 40.15], edge = offsetPosition(origin, 0, 17)[1];
  const makeBot = car => ({ id: 'me:t1', car: cars.find(entry => entry.id === car), position: origin, heading: 0,
    controller: new VehicleController(origin, 0), route: [origin, offsetPosition(origin, 0, 110)], routeIndex: 1, mood: 'explore', repathAt: 1e9 });
  const world = { ground: () => 0, roof: p => p[1] >= edge ? 24 : null,
    wall: (a, b, height) => a[1] < edge && b[1] >= edge && height < 24
      ? { point: [a[0], edge], altitude: height, normal: [0, 0, -1] } : null, breakProps() {} };
  const network = { revision: 1 };
  for (const id of [SPIDER_ID, LIZARD_ID]) {
    const bot = makeBot(id), patrol = new CityPatrol(bot, 0);
    let peak = 0;
    let usedWeb = false;
    for (let i = 0; i < 465; i++) {
      patrol.step(1 / 60, 1000 + i * 1000 / 60, network, world, []);
      peak = Math.max(peak, patrol.pose.altitude);
      usedWeb ||= Boolean(patrol.pose.web);
    }
    assert.ok(peak >= 6 && bot.position[1] < edge, `${id} must grab the wall and back off`);
    assert.equal(usedWeb, id === SPIDER_ID);
  }
  const clear = { ...world, roof: () => null, wall: () => null };
  const patrol = new CityPatrol(makeBot(LIZARD_ID), 0);
  const player = { id: 'player', position: offsetPosition(origin, 0, 22), altitude: 2, player: true };
  const ally = { id: 'blue', position: offsetPosition(origin, 15, 20), altitude: 3 };
  const target = id => id === player.id ? player : ally;
  patrol.attackedBy(player.id, 1000);
  assert.equal(patrol.step(1 / 60, 1000, network, clear, [], target).hit, player);
  patrol.attackedBy(ally.id, 1050);
  assert.equal(patrol.step(1 / 60, 1360, network, clear, [], target).hit, ally);
  const defence = new CityPatrol(makeBot(TANK_ID), 0);
  assert.equal(defence.step(1 / 60, 1000, network, clear, [ally]).hit, ally);
});

test('sinking out of its portal, the dragon holds its heads level, not laid over on their sides', async () => {
  const { buildDragon } = await import('../src/rendering/vehicleLayer/dragonModel.ts');
  const model = buildDragon(), rig = new SpiderRig(model);
  model.fly(true, 0, true);
  model.descend(true);
  const right = new THREE.Vector3();
  let worst = 0;
  for (let f = 0; f < 600; f++) {
    rig.update(1 / 60, [-8.8, 40.15], 0, 60, 0, () => 0, null, { crouch: 0, airborne: true });
    if (f < 120 || f % 10) continue;
    model.root.updateWorldMatrix(true, true);
    for (const { head } of model.heads) {
      right.setFromMatrixColumn(head.matrixWorld, 0).normalize();
      worst = Math.max(worst, Math.abs(Math.asin(right.y)));
    }
  }
  assert.ok(worst < 0.2, `a head leans ${(worst * 180 / Math.PI).toFixed(0)}° over`);
});

test('the city dragon takes wing now and then, and lands near a player who is close', async () => {
  const { DRAGON_ARRIVAL_MS, DRAGON_ID: DRAGON } = await import('../src/game/mech/MechSpec.ts');
  const origin = [-8.8, 40.15], network = new TrafficRoadNetwork();
  const lines = [];
  for (let k = -12; k <= 12; k++) {
    lines.push([[origin[0] - 0.024, origin[1] + k * 0.002], [origin[0] + 0.024, origin[1] + k * 0.002]]);
    lines.push([[origin[0] + k * 0.0025, origin[1] - 0.02], [origin[0] + k * 0.0025, origin[1] + 0.02]]);
  }
  network.addFeatures(lines.map(coordinates => ({ properties: { class: 'minor' }, geometry: { type: 'LineString', coordinates } })));
  network.flushRebuild();
  const world = { ground: () => 0, roof: () => null, wall: () => null, breakProps() {} };
  const bot = { id: 'raid:dragon', car: cars.find(entry => entry.id === DRAGON), position: origin, heading: 0, routeSeed: 0,
    controller: new VehicleController(origin, 0), route: [origin, offsetPosition(origin, 0, 110)], routeIndex: 1, mood: 'explore', repathAt: 1e9 };
  const patrol = new CityPatrol(bot, 0, true, { start: 0, height: 80 });
  const player = { id: 'player', position: offsetPosition(origin, 0, 500), altitude: 0, player: true };
  let flew = false, peak = 0, landedNear = Infinity;
  for (let now = 0; now < DRAGON_ARRIVAL_MS + 70000; now += 1000 / 30) {
    patrol.step(1 / 30, now, network, world, [], id => id === 'player' ? player : undefined);
    if (patrol.pose.flying) { flew = true; peak = Math.max(peak, patrol.pose.altitude); }
    else if (flew && landedNear === Infinity) landedNear = metersBetween(bot.controller.position, player.position);
  }
  assert.ok(flew, 'the dragon must take off at some point');
  assert.ok(peak > 20, `it flies over the roofs, not along the street (peak ${peak.toFixed(1)} m)`);
  assert.ok(landedNear < 300, `with the player 500 m off it comes down near them (${landedNear.toFixed(0)} m)`);
});

test('on the wing the dragon telegraphs a targeted strike at the player', async () => {
  const { DRAGON_ARRIVAL_MS, DRAGON_ID: DRAGON } = await import('../src/game/mech/MechSpec.ts');
  const origin = [-8.8, 40.15], network = new TrafficRoadNetwork();
  const world = { ground: () => 0, roof: () => null, wall: () => null, breakProps() {} };
  const bot = { id: 'raid:dragon', car: cars.find(entry => entry.id === DRAGON), position: origin, heading: 0, routeSeed: 0,
    controller: new VehicleController(origin, 0), route: [origin], routeIndex: 1, mood: 'explore', repathAt: 1e9 };
  const patrol = new CityPatrol(bot, 0, true, { start: 0, height: 80 });
  const player = { id: 'player', position: offsetPosition(origin, 0, 500), altitude: 0, player: true };
  let gathered = 0, strike = null;
  for (let now = 0; now < DRAGON_ARRIVAL_MS + 50000 && !strike; now += 1000 / 30) {
    patrol.step(1 / 30, now, network, world, [], id => id === 'player' ? player : undefined);
    gathered = Math.max(gathered, patrol.pose.gather ?? 0);
    const shot = patrol.pose.shot;
    if (shot?.charge >= 1 && shot.kind === 'fireball') strike = shot;
  }
  assert.ok(gathered > 0.5, 'the balls grow at its mouths before they go');
  assert.ok(strike, 'it lets the strike go');
  assert.equal(strike.victim, 'player');
  assert.ok(strike.altitude < 5, 'it comes down onto the street');
  assert.ok(metersBetween(strike.point, player.position) < 1);
});

const flatWorld = { ground: () => 0, roof: () => null, wall: () => null, breakProps() {} };

test('a wounded dragon waits to land before winding up its next spiral and never dumps missed volleys', () => {
  const origin = [-8.8, 40.15], network = new TrafficRoadNetwork();
  const bot = characterBot(DRAGON_ID, origin, 0);
  const patrol = new CityPatrol(bot, 0, true, { start: 0, height: 80 });
  const player = { id: 'player', position: offsetPosition(origin, 0, 500), altitude: 2, player: true };
  const step = now => patrol.step(1 / 30, now, network, flatWorld, [], () => player, [], 0.6).spiral?.length ?? 0;
  let flew = false, landed = false, firstVolley = 0;
  for (let frame = 0; frame < 60 * 30; frame++) {
    const now = frame * 1000 / 30;
    const balls = step(now);
    if (patrol.pose.flying) {
      flew = true;
      assert.equal(patrol.pose.spiral?.seq, 1, 'no second wind-up during flight');
    } else if (flew) landed = true;
    assert.ok(balls <= 3, 'at most one volley per frame');
    if (landed && balls) { firstVolley = now; break; }
  }
  assert.ok(firstVolley > 0);
  assert.equal(patrol.pose.spiral.seq, 2);
  assert.equal(step(firstVolley + 600), 3);
  assert.equal(step(firstVolley + 3000), 0);
});

test('close in, the dragon pauses between short bursts and re-engages', () => {
  const DRAGON = DRAGON_ID;
  const origin = [-8.8, 40.15], network = new TrafficRoadNetwork();
  const world = { ground: () => 0, roof: () => null, wall: () => null, breakProps() {} };
  const bot = { id: 'raid:dragon', car: cars.find(entry => entry.id === DRAGON), position: [...origin], heading: 0, routeSeed: 0,
    controller: new VehicleController(origin, 0), route: [origin], routeIndex: 1, mood: 'explore', repathAt: 1e9 };
  const patrol = new CityPatrol(bot, 0, true);
  const player = { id: 'player', position: offsetPosition(origin, 0, 200), altitude: 0, player: true, heading: 0, speed: 0 };
  let seq = -1, burst = 0, later = 0;
  for (let now = 0; now < 14000; now += 100) {
    patrol.step(0.1, now, network, world, [], id => id === 'player' ? player : undefined);
    const shot = patrol.pose.shot;
    if (!shot || shot.seq === seq || shot.victim !== 'player') continue;
    seq = shot.seq;
    if (now < 4000) burst++;
    else later++;
  }
  assert.equal(burst, 2);
  assert.equal(later, 4);
});

test('the opening attack picks the player over a nearby tank and follows a jet into the air', async () => {
  const { DRAGON_ARRIVAL_MS } = await import('../src/game/mech/MechSpec.ts');
  const origin = [-8.8, 40.15], network = new TrafficRoadNetwork();
  const tank = { id: 'army', position: offsetPosition(origin, 0, 120), altitude: 2 };
  for (const airborne of [false, true]) {
    const bot = characterBot(DRAGON_ID, origin, 7);
    const patrol = new CityPatrol(bot, 0, true, { start: 0, height: 450 });
    const player = { id: 'player', player: true, airborne, altitude: airborne ? 175 : 2,
      heading: Math.PI / 2, speed: airborne ? 125 : 0, position: offsetPosition(origin, 0, airborne ? 1250 : 550) };
    const shots = [];
    for (let ms = -100; ms < (airborne ? 11000 : 4000); ms += 50) {
      if (airborne) player.position = offsetPosition(player.position, player.speed * 0.05, 0);
      const now = DRAGON_ARRIVAL_MS + ms;
      const action = patrol.step(0.05, now, network, flatWorld, [tank], id => id === 'player' ? player : tank);
      if (ms < 1800) {
        assert.equal(patrol.pose.look?.position, player.position);
        assert.ok(!patrol.pose.shot && !patrol.pose.flying);
      }
      if (patrol.pose.shot?.seq !== now) continue;
      const shot = patrol.pose.shot;
      assert.equal(shot.victim, 'player');
      if (airborne) {
        assert.ok(patrol.pose.flying);
        assert.equal(action.hit, undefined, 'no instant damage at release');
        assert.equal(shot.kind, 'fireball');
        assert.equal(shot.altitude, player.altitude);
        assert.ok(eastNorth(player.position, shot.point).east > 30);
      } else assert.equal(action.hit, player);
      shots.push(ms);
    }
    assert.ok(shots.length >= 2);
    assert.ok(shots[0] <= (airborne ? 6500 : 3000));
  }
});

test('swarm and future fights receive the ground and air support assigned to each side', (t) => {
  t.mock.method(Math, 'random', seededRandom(42));
  const origin = [-8.8, 40.15], network = new TrafficRoadNetwork();
  // a street grid round the player, a couple of hundred metres apart, two kilometres across
  const lines = [];
  for (let k = -12; k <= 12; k++) {
    lines.push([[origin[0] - 0.024, origin[1] + k * 0.002], [origin[0] + 0.024, origin[1] + k * 0.002]]);
    lines.push([[origin[0] + k * 0.0025, origin[1] - 0.02], [origin[0] + k * 0.0025, origin[1] + 0.02]]);
  }
  network.addFeatures(lines.map(coordinates => ({ properties: { class: 'minor' }, geometry: { type: 'LineString', coordinates } })));
  network.flushRebuild();
  const world = { ground: () => 0, roof: () => null, wall: () => null, breakProps() {} };
  const raid = new RaiderInvasion('swarm1', origin, 0, 0, network, world, 42);
  const alive = () => true;
  const player = { id: 'player', position: origin, altitude: 2, player: true };
  let now = performance.now(), hits = 0;
  for (let i = 0; i < 400; i++) {
    now += 100;
    const { actions } = raid.step(0.1, now, network, world, player, [], alive);
    hits += actions.filter(action => action.hit && !action.hit.player && raid.units.some(unit => unit.bot.id === action.hit.id)).length;
  }
  assert.equal(raid.army.filter(({ bot }) => bot.car.id === MECH_ID).length, 0);
  assert.equal(raid.army.filter(({ bot }) => bot.car.id === BATTLE_TANK_ID).length, 6);
  assert.equal(raid.jets.length, 5);
  assert.ok(hits > 0, 'they hit the swarm');

  const robots = new RaiderInvasion('swarm2', origin, 0, 0, network, world, 42);
  for (let i = 0; i < 150; i++) {
    now += 100;
    robots.step(0.1, now, network, world, player, [], alive);
  }
  assert.equal(robots.jets.length, 0);
  assert.equal(robots.army.length, 6);
  assert.ok(robots.army.every(({ bot }) => bot.car.id === MECH_ID || bot.car.id === TANK_ID || bot.car.id === HUNTER_ID));

  const future = new RaiderInvasion('future', origin, 0, 0, network, world, 42);
  const dead = new Set();
  const advance = (frames) => {
    for (let i = 0; i < frames; i++) {
      now += 100;
      future.step(0.1, now, network, world, player, [], id => !dead.has(id));
    }
  };
  // still out of reach: the group holds, and our side has not come in yet
  advance(80);
  assert.equal(future.army.length, 0);
  assert.equal(future.jets.length, 0);
  player.position = [...future.units[0].bot.position];
  advance(400);
  const targets = new Missions({}).raiderTargets(future);
  const side = team => targets.filter(unit => unit.battle.team === team).map(unit => unit.car.id);
  assert.deepEqual(side('red').sort(), [MECH_ID, MECH_ID, MECH_ID, MECH_ID, TANK_ID, TANK_ID, TANK_ID].sort());
  assert.deepEqual(side('blue').sort(), [...Array(6).fill(BATTLE_TANK_ID), ...Array(5).fill(FIGHTER_ID)].sort());

  dead.add(future.army[0].bot.id);
  advance(250);
  assert.deepEqual(future.army.map(({ bot }) => bot.car.id), Array(6).fill(BATTLE_TANK_ID));
});

test('robomonsters never stand with the military or the visitors, and a faction stays on one side', () => {
  const monsters = new Set([SPIDER_ID, LIZARD_ID, WORM_ID, DINO_ID, DRAGON_ID]);
  const military = new Set([BATTLE_TANK_ID, FIGHTER_ID]);
  const robots = new Set([MECH_ID, TANK_ID, HUNTER_ID]);
  const encounters = ['swarm1', 'worm', 'swarm2', 'dino', 'swarm3', 'dragon', 'future'];
  for (const variant of encounters) {
    const { ground, jets } = reliefForce(variant);
    const allies = [...ground, ...(jets ? [FIGHTER_ID] : [])];
    assert.ok(allies.every(id => !monsters.has(id)), variant);
    const side = fightRelief(variant);
    if (side === 'military') assert.ok(allies.every(id => military.has(id)), variant);
    if (side === 'robots') {
      assert.equal(jets, 0, variant);
      assert.ok(allies.every(id => robots.has(id)), variant);
    }
    if (side === 'both') {
      assert.ok(allies.some(id => military.has(id)) && allies.some(id => robots.has(id)), variant);
    }
  }
  const dragon = reliefForce('dragon');
  assert.ok([MECH_ID, TANK_ID, HUNTER_ID, BATTLE_TANK_ID].every(id => dragon.ground.includes(id)));
  assert.ok(dragon.jets > 0);
  assert.equal(fightRelief('future'), 'military');
});

test('visitors from the future appear inside a shield that inflates, holds, then melts', () => {
  const origin = [-8.8, 40.15], network = new TrafficRoadNetwork();
  const world = { ground: () => 0, roof: () => null, wall: () => null, breakProps() {} };
  const player = { id: 'player', position: origin, altitude: 2, player: true };
  const raid = new RaiderInvasion('future', origin, 0, 0, network, world, 42);
  assert.equal(raid.units.length, 7);
  assert.ok(raid.units.every(({ patrol }) => patrol.pose.arrival === 0 && !patrol.pose.portal));
  // one group, ahead on the heading, inside the view: the player is still outside it
  let nearest = Infinity, widest = 0;
  for (const { bot } of raid.units) {
    const { east, north } = eastNorth(origin, bot.position);
    nearest = Math.min(nearest, north);
    widest = Math.max(widest, Math.abs(Math.atan2(east, north)));
    for (const other of raid.units) assert.ok(metersBetween(bot.position, other.bot.position) < 520);
  }
  assert.ok(nearest > 700, `the group starts ${nearest.toFixed(0)} m ahead`);
  assert.ok(widest < 0.35, `the group spans ${(widest * 180 / Math.PI).toFixed(0)}°`);
  const start = performance.now();
  const at = ms => {
    raid.step(0.05, start + ms, network, world, player, [], () => true);
    return raid.units.map(({ patrol }) => patrol.pose);
  };
  const early = at(200);
  assert.ok(early.every(pose => stillArriving(pose)));
  assert.ok(early.every(pose => !futureShield(pose.arrival).shown && futureShield(pose.arrival).size > 0 && futureShield(pose.arrival).size < 1));
  const held = at(1000);
  assert.ok(held.every(pose => stillArriving(pose)));
  assert.ok(held.every(pose => futureShield(pose.arrival).shown && futureShield(pose.arrival).size === 1 && futureShield(pose.arrival).melt === 0));
  const melting = at(1600);
  assert.ok(melting.every(pose => stillArriving(pose) && futureShield(pose.arrival).melt > 0 && futureShield(pose.arrival).melt < 1));
  const done = at(FUTURE_ARRIVAL_MS + 50);
  assert.ok(done.every(pose => !stillArriving(pose)));
  const stood = raid.units.map(({ bot }) => [...bot.position]);
  raid.step(0.1, start + 9000, network, world, player, [], () => true);
  raid.units.forEach(({ bot }, i) => assert.deepEqual(bot.position, stood[i]));
  assert.equal(raid.army.length, 0);
  // with nobody to fight their turrets sweep about 100…130° across, so the lamps walk the street
  const yaws = raid.units.map(() => []);
  for (let ms = 0; ms < 6000; ms += 150) {
    raid.step(0.05, start + FUTURE_ARRIVAL_MS + 200 + ms, network, world, player, [], () => true);
    raid.units.forEach(({ bot, patrol }, i) => {
      assert.ok(patrol.pose.look, `unit ${bot.id} looks somewhere`);
      const { east, north } = eastNorth(bot.position, patrol.pose.look.position);
      yaws[i].push(Math.atan2(east, north) - bot.heading);
    });
  }
  for (const series of yaws) {
    const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
    const span = (Math.max(...series.map(wrap)) - Math.min(...series.map(wrap))) * 180 / Math.PI;
    assert.ok(span > 90 && span < 140, `turret sweep ${span.toFixed(0)}°`);
  }
  // smoothstep is slower than linear at the start of each half
  assert.ok(futureShield(0.1).size < 0.1 / (750 / FUTURE_ARRIVAL_MS));
  assert.ok(futureShield(0.7).melt < (0.7 - 1250 / FUTURE_ARRIVAL_MS) / (1 - 1250 / FUTURE_ARRIVAL_MS));
});

test('the army comes to fight the dragon once it lands and keeps its numbers up', (t) => {
  t.mock.method(Math, 'random', seededRandom(42));
  const origin = [-8.8, 40.15], network = new TrafficRoadNetwork();
  // a street grid round the player, a couple of hundred metres apart, two kilometres across
  const lines = [];
  for (let k = -12; k <= 12; k++) {
    lines.push([[origin[0] - 0.024, origin[1] + k * 0.002], [origin[0] + 0.024, origin[1] + k * 0.002]]);
    lines.push([[origin[0] + k * 0.0025, origin[1] - 0.02], [origin[0] + k * 0.0025, origin[1] + 0.02]]);
  }
  network.addFeatures(lines.map(coordinates => ({ properties: { class: 'minor' }, geometry: { type: 'LineString', coordinates } })));
  network.flushRebuild();
  const world = { ground: () => 0, roof: () => null, wall: () => null, breakProps() {} };
  const raid = new RaiderInvasion('dragon', origin, 0, 0, network, world, 42);
  const dragon = raid.units[0].bot;
  const drop = metersBetween(origin, dragon.position);
  assert.ok(drop >= 360 && drop <= 580, `dragon ${drop.toFixed(0)} m ahead`);
  const { east, north } = eastNorth(origin, dragon.position);
  assert.ok(north > Math.abs(east) * 2, 'dragon on the heading, not off to the side');
  const dead = new Set();
  const alive = id => !dead.has(id);
  const player = { id: 'player', position: origin, altitude: 2, player: true };
  let now = performance.now();
  let jetDamage = 0, jetShots = 0, jetRockets = 0;
  const arrivals = new Map();
  const run = seconds => { for (let i = 0; i < seconds * 10; i++) {
    now += 100;
    const { actions, shots } = raid.step(0.1, now, network, world, player, [], alive);
    for (const { bot } of raid.army) if (!arrivals.has(bot.id)) arrivals.set(bot.id, metersBetween(bot.position, dragon.position));
    jetShots += shots.length;
    jetRockets += shots.filter(shot => shot.kind === 'rocket').length;
    for (const shot of shots) if (shot.hit) jetDamage += actions.find(a => a.hit?.id === dragon.id)?.damage ?? 0;
  } };
  // nobody comes while it is still on its way down out of the portal
  run(15);
  assert.equal(raid.army.length, 0);
  run(25);
  assert.equal(raid.army.length, 8);
  assert.deepEqual(new Set(raid.army.map(({ bot }) => bot.car.id)), new Set([MECH_ID, TANK_ID, HUNTER_ID, BATTLE_TANK_ID]));
  // they turn up some way off, not on top of it
  assert.equal(arrivals.size, 8);
  for (const distance of arrivals.values()) assert.ok(distance > 120 && distance < 515);
  // …and four jets overhead, making runs at it: they chip at it, no more
  assert.equal(raid.jets.length, 6);
  jetDamage = jetShots = jetRockets = 0;
  run(60);
  assert.ok(jetShots > 10);
  assert.ok(jetRockets > 0, 'the army jets fire rockets, not only guns');
  assert.ok(jetDamage < 32000 / 8, 'a minute of the jets takes well under an eighth of the dragon');
  // one knocked out: another comes in its place
  dead.add(raid.army[0].bot.id);
  run(3);
  assert.equal(raid.army.filter(unit => !unit.deadAt).length, 7);
  run(20);
  assert.equal(raid.army.filter(unit => !unit.deadAt).length, 8);
});

test('the city dragon turns its fire spiral on a player near it, and roams the city when nobody is', () => {
  const origin = [-8.8, 40.15], network = new TrafficRoadNetwork();
  const world = { ground: () => 0, roof: () => null, wall: () => null, breakProps() {} };
  const raid = new RaiderInvasion('dragon', origin, 0, 0, network, world, 42);
  const { bot, patrol } = raid.units[0];
  const alive = () => true;
  let player = { id: 'player', position: origin, altitude: 2, player: true };
  let now = performance.now(), hits = 0;
  const run = seconds => { for (let i = 0; i < seconds * 30; i++) {
    now += 1000 / 30;
    hits += raid.step(1 / 30, now, network, world, player, [], alive).actions.filter(a => a.hit?.player && a.damage > 0).length;
  } };
  run(30);
  assert.equal(patrol.pose.spiral, undefined);
  // landed nine seconds since, the player in reach: a spiral
  run(4);
  assert.equal(patrol.pose.spiral?.seq, 1);
  // …a bullet-hell wave that sweeps its ring: stood where its fireballs come down, it is hard not to be hit
  const ring = offsetPosition(bot.position, 0, 480);
  player = { ...player, position: ring };
  run(8);
  assert.ok(hits > 0);
  // nobody about: it walks off across the city instead of standing there
  player = { ...player, position: offsetPosition(origin, 0, -20000) };
  const from = [...bot.position];
  run(60);
  assert.ok(metersBetween(from, bot.position) > 150);
});

test('story swarms scatter, worms and T-rex bosses fight in trios, and the T-rex alternates eyes and flames', () => {
  const origin = [-8.8, 40.15], network = new TrafficRoadNetwork();
  const world = { ground: () => 0, roof: () => null, wall: () => null, breakProps() {} };
  assert.deepEqual(STORY, ['swarm1', 'swarm1', 'swarm1', 'worm', 'swarm2', 'swarm2', 'swarm2', 'dino', 'swarm3', 'swarm3', 'swarm3', 'dragon']);
  // over, it goes on: the last swarm and the dragon by turns
  assert.deepEqual([12, 13, 14, 15, 16].map(storyFight), ['swarm3', 'swarm3', 'swarm3', 'dragon', 'swarm3']);
  for (let step = 0; step < STORY.length - 1; step++) assert.deepEqual(storyReward(step), []);
  assert.deepEqual(storyReward(STORY.length - 1), [SPIDER_ID, LIZARD_ID, WORM_ID, DINO_ID, DRAGON_ID]);
  assert.deepEqual(storyReward(STORY.length + 3), []); // repeat dragon
  const mission = new Missions({ storyWins: 4 });
  assert.equal(mission.offerFor({ kind: 'invasion', position: origin }).invasionVariant, 'swarm2');
  const tally = raid => raid.units.reduce((out, { bot }) => ({ ...out, [bot.car.id]: (out[bot.car.id] ?? 0) + 1 }), {});
  // a stage's three swarm fights grow by half each time: no two alike in a row
  assert.deepEqual(STORY.map((_, won) => storyWave(won)), [0, 1, 2, 0, 0, 1, 2, 0, 0, 1, 2, 0]);
  assert.deepEqual([12, 13, 14, 15, 16].map(storyWave), [0, 1, 2, 0, 0]);
  for (const [variant, wave, roster] of [
    ['swarm1', 0, { [SPIDER_ID]: 3, [LIZARD_ID]: 3 }], ['swarm1', 1, { [SPIDER_ID]: 5, [LIZARD_ID]: 4 }],
    ['swarm1', 2, { [SPIDER_ID]: 6, [LIZARD_ID]: 6 }],
    ['swarm2', 0, { [SPIDER_ID]: 3, [LIZARD_ID]: 2, [WORM_ID]: 1 }], ['swarm2', 1, { [SPIDER_ID]: 5, [LIZARD_ID]: 3, [WORM_ID]: 1 }],
    ['swarm2', 2, { [SPIDER_ID]: 6, [LIZARD_ID]: 4, [WORM_ID]: 2 }],
    ['swarm3', 0, { [SPIDER_ID]: 2, [LIZARD_ID]: 2, [WORM_ID]: 1, [DINO_ID]: 1 }],
    ['swarm3', 1, { [SPIDER_ID]: 3, [LIZARD_ID]: 3, [WORM_ID]: 2, [DINO_ID]: 1 }],
    ['swarm3', 2, { [SPIDER_ID]: 4, [LIZARD_ID]: 4, [WORM_ID]: 2, [DINO_ID]: 2 }],
    ['worm', 0, { [WORM_ID]: 3 }], ['dino', 0, { [DINO_ID]: 3 }]]) {
    const raid = new RaiderInvasion(variant, origin, 0, 0, network, world, 42, undefined, wave);
    assert.deepEqual(tally(raid), roster);
    assert.ok(raid.units.every(({ bot }) => metersBetween(bot.position, origin) > 280 && metersBetween(bot.position, origin) <= 1300));
    const targets = mission.raiderTargets(raid);
    assert.equal(new Set(targets.map(target => target.id)).size, raid.units.length);
    assert.equal(new Set(targets.map(target => target.driver)).size, raid.units.length);
    for (const [i, { bot }] of raid.units.entries()) {
      for (const { bot: other } of raid.units.slice(i + 1)) {
        const distance = metersBetween(bot.position, other.position);
        if (variant.startsWith('swarm')) assert.ok(distance >= 150, variant);
        else assert.ok(distance >= 90 && distance < 200, `${variant} bosses are ${distance} m apart`);
      }
    }
  }
  const raid = new RaiderInvasion('dino', origin, 0, 0, network, world, 42);
  const { bot, patrol } = raid.units[0];
  const traffic = { id: 'taxi', position: offsetPosition(bot.position, 0, -70), altitude: 1.15 };
  // (nearer than that it would be under its feet: it does not breathe fire down there)
  const player = { id: 'player', position: origin, altitude: 2, player: true };
  const alive = id => id === bot.id;
  const first = raid.step(1 / 60, 1000, network, world, player, [traffic], alive).actions;
  assert.equal(first[0].hit, traffic);
  assert.equal(patrol.pose.shot.kind, 'eyes');
  assert.equal(first[0].damage, 120);
  assert.equal(raid.step(1 / 60, 1600, network, world, player, [traffic], alive).actions[0].hit, traffic);
  assert.equal(patrol.pose.shot.kind, undefined);
  const defender = { ...player, position: offsetPosition(bot.position, -45, -60) };
  raid.attacked(bot.id, 1650);
  raid.step(1 / 60, 2000, network, world, defender, [traffic], alive);
  assert.ok(metersBetween(defender.position, patrol.pose.shot.point) < 8);
});

test('the visitors reward their lineup, but only the first story dragon win gives all five beasts', () => {
  const origin = [-8.8, 40.15], network = new TrafficRoadNetwork();
  const world = { ground: () => 0, roof: () => null, wall: () => null, breakProps() {} };
  const engine = Object.assign(Object.create(GameEngine.prototype), { garage: new Set(), earnedTransport: new Set(), storyWins: 0 });
  let result;
  const game = {
    map: { setMinimumViewDistance() {} }, playerMaxHp: 1200, playerMoney: 0,
    get storyWins() { return engine.storyWins; }, set storyWins(n) { engine.storyWins = n; },
    unlockMissionVehicle: id => engine.unlockMissionVehicle(id),
    clearEventBots: () => mission.clearAirCombat(), say() {},
    onEventResult: data => { result = data; },
  };
  const mission = new Missions(game);
  mission.completeActiveMission = () => {};
  mission.showEventBeacons = () => {};
  const name = id => cars.find(car => car.id === id).name;
  // the visitors come as two of their three kinds or all three, by the mission's own number; a win gives one of each
  for (const [variant, ids, count, key] of [['future', [MECH_ID, TANK_ID], 7, 0], ['future', [MECH_ID, HUNTER_ID], 7, 1],
    ['future', [TANK_ID, HUNTER_ID], 7, 2], ['future', [MECH_ID, TANK_ID, HUNTER_ID], 7, 3]]) {
    engine.earnedTransport.clear?.();
    const raid = new RaiderInvasion(variant, origin, 0, 0, network, world, 42, undefined, 0, key);
    assert.deepEqual(new Set(raid.units.map(unit => unit.bot.car.id)), new Set(ids));
    assert.equal(raid.units.length, count);
    mission.raiderInvasion = raid;
    mission.endInvasion(false);
    assert.ok(ids.every(id => !engine.earnedTransport.has(id)));
    mission.raiderInvasion = raid;
    mission.endInvasion(true);
    assert.equal(result.kind, variant);
    assert.equal(result.unlocked, ids.map(name).join(', '));
    assert.ok(ids.every(id => engine.earnedTransport.has(id)));
  }
  // A loss or a fight out of sequence does not advance the story.
  mission.raiderInvasion = new RaiderInvasion('swarm1', origin, 0, 0, network, world, 42);
  mission.endInvasion(false);
  assert.equal(engine.storyWins, 0);
  mission.raiderInvasion = new RaiderInvasion('swarm2', origin, 0, 0, network, world, 42);
  mission.endInvasion(true);
  assert.equal(engine.storyWins, 0);
  const beasts = [SPIDER_ID, LIZARD_ID, WORM_ID, DINO_ID, DRAGON_ID];
  for (let step = 0; step < STORY.length - 1; step++) {
    mission.raiderInvasion = new RaiderInvasion(storyFight(engine.storyWins), origin, 0, 0, network, world, 42 + step);
    mission.endInvasion(true);
    assert.equal(engine.storyWins, step + 1);
    assert.equal(result.kind, 'invasion');
    assert.ok(result.cash > 0);
    assert.equal(result.unlockedIds, undefined);
    assert.ok(beasts.every(id => !engine.garage.has(id) && !engine.earnedTransport.has(id)));
  }
  const dragon = new RaiderInvasion('dragon', origin, 0, 0, network, world, 55);
  mission.raiderInvasion = dragon;
  mission.endInvasion(false);
  assert.equal(engine.storyWins, STORY.length - 1);
  assert.equal(result.unlockedIds, undefined);
  assert.ok(beasts.every(id => !engine.garage.has(id)));
  mission.raiderInvasion = dragon;
  mission.endInvasion(true);
  assert.equal(engine.storyWins, STORY.length);
  assert.equal(result.kind, 'dragon');
  assert.deepEqual(result.unlockedIds, beasts);
  assert.equal(result.unlocked, beasts.map(name).join(', '));
  assert.ok(beasts.every(id => engine.garage.has(id)));
  assert.match(result.text, /Earth is safe/);
  mission.raiderInvasion = dragon;
  mission.endInvasion(true);
  assert.equal(result.unlockedIds, undefined);
  // planes and battle tanks are stolen off a base: none of the battle units is on the lot
  assert.ok([...BATTLE_UNITS, BATTLE_TANK_ID].every(id => !dealershipCars.some(car => car.id === id)));
  // service cars and the hauler are stolen off the kerb, never sold
  assert.ok(['09', '16', '18', '19', '20', '10', '03'].every(id => !dealershipCars.some(car => car.id === id)));
  assert.ok(dealershipCars.some(car => car.id === '15'));
  assert.deepEqual(ownedVehicles([], []), []);
  assert.deepEqual(new Set(ownedVehicles(['15', SAUCER_ID], [...engine.earnedTransport])),
    new Set(['15', MECH_ID, TANK_ID, HUNTER_ID, SPIDER_ID, LIZARD_ID, WORM_ID, DINO_ID, DRAGON_ID]));
});

test('city bounty credits the recorded finisher once and ignores allies and observers', () => {
  let total = 0;
  const traffic = new SharedTraffic({ myId: () => 'p2', vehicle: { position: [-8.8, 40.15] }, raidReward: () => { total += CITY_RAIDER_REWARD; } });
  const dead = { id: 'p1:t0', car: LIZARD_ID, hp: 0, p: [-8.8, 40.15], h: 0, s: 0, by: 'p2', city: { altitude: 0, pitch: 0 } };
  const reports = [dead, { ...dead, id: 'p1:t1', by: 'p3' }, { ...dead, id: 'p1:t2', car: TANK_ID }];
  traffic.receive('p1', reports);
  traffic.receive('p1', reports);
  assert.equal(total, 1000);
});

test('a traffic follower dispatches shared responders that observers can hear and hit', () => {
  const position = [-8.8, 40.15];
  const engine = Object.assign(Object.create(GameEngine.prototype), {
    crime: { heist: null },
    board: { sharedUnits: () => [{ id: 'invasion-raider-1', car: SPIDER_ID, p: position, h: 0, s: 0, hp: 900, city: { altitude: 0, pitch: 0 } }] },
    trafficBots: [['fire-response-1', '18'], ['medical-response-2', '20'], ['police-response-3', '09'], ['local-mission', '15']]
      .map(([id, carId]) => ({ id, car: cars.find(car => car.id === carId), position, heading: 0, controller: { speed: 5 } })),
  });
  let packet;
  const hits = [];
  const host = {
    driving: () => true, vehicle: { position }, others: () => [{ id: 'p1', position }],
    layer: () => null, extras: () => [], send: () => {},
  };
  const dispatcher = new SharedTraffic({
    ...host, myId: () => 'p2', extras: () => engine.responseTraffic(), send: cars => { packet = cars; },
    hitExtra: id => hits.push(id),
  });
  const observer = new SharedTraffic({
    ...host, myId: () => 'p3', hit: id => dispatcher.hitByOther(id, 'p3'),
  });
  assert.equal(dispatcher.leading(), false);
  dispatcher.update(1 / 60, performance.now() + 200);
  // …and the spider of p2's mission: p3 sees it and may shoot it with them
  const ids = ['p2:fire-response-1', 'p2:medical-response-2', 'p2:police-response-3', 'p2:invasion-raider-1'];
  assert.deepEqual(packet.map(car => car.id), ids);
  observer.receive('p2', packet);
  assert.deepEqual(observer.update(1 / 60, performance.now()).map(car => car.id), ids);
  assert.deepEqual(observer.responseSirens(performance.now()).map(car => car.kind), ['fire', 'ambulance', 'police']);
  observer.ourHit(ids[2]);
  observer.ourHit(ids[3]);
  assert.deepEqual(hits, ['police-response-3', 'invasion-raider-1']);
  observer.receive('p2', packet.map(car => ({ ...car, hp: 0 })));
  assert.equal(observer.responseSirens(performance.now()).length, 0);
  observer.receive('p2', []);
  assert.deepEqual(observer.update(1 / 60, performance.now()), []);
});

test('the roster shows live distances for rivals, police and other players', () => {
  const origin = [0, 0];
  const trafficBots = [
    ['fire-response-1', '18', 'explore'], ['medical-response-2', '20', 'explore'],
    ['police-response-3', '09', 'hunt'], ['police-1', '16', 'hunt'],
    ['police-response-4', '09', 'hunt'], ['idle-patrol', '09', 'explore'],
    ['racer-1', '15', 'race'],
  ].map(([id, carId, mood], i) => ({ id, car: cars.find(car => car.id === carId), mood, money: 50,
    position: offsetPosition(origin, (i + 1) * 100, 0) }));
  const vehicle = { position: origin };
  const combat = new Combat({
    vehicle, trafficBots, isPropBot: () => false, playerHp: 1200, playerMaxHp: 1200, playerMoney: 50,
    players: { others: () => [{ id: 'p2', name: 'Rival', car: '15', hp: 100, position: offsetPosition(origin, 30, 0) }] },
    sharedTraffic: { hudThreatIds: () => new Set() },
    combatLayer: { targetHealth: () => [
      { id: 'police-response-3', hp: 700, maxHp: 1200 },
      { id: 'police-response-4', hp: 0, maxHp: 1200 },
    ], extraHealth: () => [] },
  });
  const drivers = combat.hudParticipants();
  assert.deepEqual(drivers.map(driver => [driver.id, driver.distance == null ? null : Math.round(driver.distance)]),
    [['player', null], ['net:p2', 30], ['police-response-3', 300], ['police-1', 400], ['racer-1', 700]]);
  assert.equal(drivers[2].hp, 700);
  assert.ok(drivers[2].hostile && Number.isNaN(drivers[2].money));
  assert.equal(drivers[4].money, 50);
  vehicle.position = offsetPosition(origin, 100, 0);
  assert.equal(Math.round(combat.hudParticipants().find(driver => driver.id === 'police-1').distance), 300);
});

test('Battle roster lists living blue and red units with their current health', () => {
  const car = cars.find(entry => entry.id === MECH_ID);
  const game = {
    mode: 'arena', car, renderVehicle: { position: [0, 0] },
    vehicle: { position: [0, 0] }, trafficBots: [], players: { others: () => [] },
    sharedTraffic: { hudThreatIds: () => new Set() },
    combatLayer: { carriedPose: () => null, targetHealth: () => [
      { id: 'red-1', car, driver: 'Mech 1', team: 'red', hp: 300, maxHp: 1200, position: offsetPosition([0, 0], 500, 0) },
      { id: 'blue-1', car, driver: 'Mech 2', team: 'blue', hp: 700, maxHp: 1200, position: offsetPosition([0, 0], 350, 0) },
      { id: 'red-2', car, driver: 'Mech 3', team: 'red', hp: 0, maxHp: 1200, position: offsetPosition([0, 0], 100, 0) },
    ], extraHealth: () => [] },
  };
  const combat = new Combat(game);
  assert.deepEqual(combat.hudParticipants().slice(1).map(driver => [driver.id, driver.hp, Math.round(driver.distance), driver.hostile]),
    [['blue-1', 700, 350, false], ['red-1', 300, 500, true]]);
  for (const id of [MECH_ID, DRAGON_ID, WORM_ID, DINO_ID, SPIDER_ID, LIZARD_ID]) {
    game.car = { id };
    const roster = combat.hudParticipants();
    const meters = combat.meterTargets();
    const [ally, enemy] = id === MECH_ID ? ['#246beb', '#dc302b'] : ['#dc302b', '#246beb'];
    assert.deepEqual(roster.map(p => p.color), [ally, ally, enemy]);
    for (const p of roster) {
      const meter = meters.find(m => m.id === p.id);
      assert.deepEqual([meter.name, meter.color], [p.name, p.color]);
    }
  }
});

test('changing language updates vehicle names and keeps numbered mission units stable', () => {
  const savedDocument = globalThis.document, savedLang = getLang();
  const spider = cars.find(car => car.id === SPIDER_ID), beetle = cars.find(car => car.id === '15');
  const names = new UnitNames(), position = [0, 0];
  const bots = [
    { id: 'me:t1', driver: spider.name, car: spider, hp: 100, maxHp: 1200, position },
    { id: 'me:t2', driver: 'Rival', car: spider, hp: 100, maxHp: 1200, position },
  ];
  const combat = new Combat({ vehicle: { position }, trafficBots: [], players: { others: () => [] },
    sharedTraffic: { hudThreatIds: () => new Set(bots.map(bot => bot.id)) },
    combatLayer: { targetHealth: () => [], extraHealth: () => bots } });
  globalThis.document = { documentElement: { lang: savedLang } };
  try {
    setLang('en');
    assert.equal(names.name('a', spider.id), 'Spider 1');
    assert.equal(combat.hudParticipants()[1].name, 'Spider Walker');
    setLang('ru');
    assert.equal(vehicleName(spider), 'Шагающий паук');
    assert.equal(vehicleName(beetle), 'VW Beetle');
    assert.deepEqual(combat.hudParticipants().slice(1).map(driver => driver.name), ['Шагающий паук', 'Rival']);
    assert.equal(names.name('a', spider.id), 'Паук 1');
    assert.equal(names.name('b', spider.id), 'Паук 2');
    setLang('pt');
    assert.equal(vehicleName(spider), 'Aranha mecânica');
    assert.equal(names.name('b', spider.id), 'Aranha 2');
  } finally {
    setLang(savedLang);
    if (savedDocument === undefined) delete globalThis.document;
    else globalThis.document = savedDocument;
  }
});

test('a hostile traffic lizard stays on the roster at 1.5 km and is removed past 2 km', () => {
  const origin = [0, 0], vehicle = { position: offsetPosition(origin, 1500, 0) };
  const traffic = new SharedTraffic({ vehicle, layer: () => null, myId: () => null });
  const lizard = { id: 'me:t1', position: origin, car: cars.find(car => car.id === LIZARD_ID), driver: 'Lizard', mood: 'explore' };
  traffic.spawnAt = Infinity;
  traffic.driven = [{ bot: lizard, deadAt: 0, patrol: { hasThreatenedPlayer: true } }];
  traffic.hold(lizard.id);
  const combat = new Combat({
    vehicle, trafficBots: [], players: { others: () => [] }, sharedTraffic: traffic,
    combatLayer: { targetHealth: () => [], extraHealth: () => traffic.bots().map(bot => ({ ...bot, hp: 100, maxHp: 1200 })) },
  });
  traffic.drive(1 / 60, performance.now());
  const threat = combat.hudParticipants().find(driver => driver.id === lizard.id);
  assert.ok(threat.hostile);
  assert.equal(Math.round(threat.distance), 1500);
  vehicle.position = offsetPosition(origin, 2001, 0);
  traffic.drive(1 / 60, performance.now());
  assert.equal(combat.hudParticipants().some(driver => driver.id === lizard.id), false);
});

test('buses skip the Arena and all five robomonsters take the survival mission', () => {
  const game = { storyOpen: () => true, futureOpen: () => true, storyWins: 0,
    car: { id: '19' }, mode: 'roam', driving: true, eventOffer: 'arena',
    isMech: id => id === MECH_ID, isFighter: id => id === FIGHTER_ID, carShoots: () => true,
  };
  const mission = new Missions(game);
  assert.deepEqual(mission.missionKinds(), ['race', 'delivery', 'collect']);
  assert.deepEqual(mission.missionKinds(MECH_ID), ['arena', 'invasion']);
  for (const id of [DINO_ID, SPIDER_ID, LIZARD_ID, WORM_ID, DRAGON_ID]) assert.deepEqual(mission.missionKinds(id), ['purgatory']);
  assert.deepEqual(mission.missionKinds('01'), ['race', 'arena', 'delivery', 'collect']);

  let declined = 0;
  mission.declineEvent = () => { declined++; };
  mission.acceptEvent();
  game.eventOffer = 'future';
  mission.acceptEvent();
  game.car = { id: MECH_ID };
  mission.acceptEvent();
  assert.equal(declined, 3);
});

test('the fighter, the mech, both tanks and the Batmobile take the current story fight', () => {
  const position = [-8.8, 40.15];
  const game = { storyOpen: () => true, futureOpen: () => true, storyWins: 0,
    car: cars.find(car => car.id === TANK_ID), mode: 'roam', driving: true, eventOffer: 'invasion',
    isMech: id => id === MECH_ID, isFighter: id => id === FIGHTER_ID, carShoots: () => true,
    vehicle: { position }, combatLayer: {},
  };
  const mission = new Missions(game);
  const available = cars.filter(car => mission.missionKinds(car.id).includes('invasion')).map(car => car.id);
  assert.deepEqual(new Set(available), new Set([FIGHTER_ID, MECH_ID, TANK_ID, HUNTER_ID, BATTLE_TANK_ID, BATMOBILE_ID]));

  mission.missions = [{ id: 'invasion-3', kind: 'invasion', label: 'Robomonsters 3', n: 3, position }];
  const launches = [];
  mission.startInvasion = (id, variant) => launches.push([id, variant]);
  mission.acceptEvent();
  assert.deepEqual(launches, [['invasion-3', 'swarm1']]);
  // Three wins lead to the worm trio.
  game.storyWins = 3;
  mission.acceptEvent();
  assert.deepEqual(launches[1], ['invasion-3', 'worm']);
  game.car = cars.find(car => car.id === FIGHTER_ID);
  game.isFighter = id => (id ?? game.car.id) === FIGHTER_ID;
  game.eventOffer = 'ufo';
  mission.missions = [{ id: 'ufo-1', kind: 'ufo', label: 'Saucer Attack 1', n: 1, position }];
  // (flying over the marker at its height)
  Object.assign(game, { map: { groundAt: () => 0 }, fighterAirborne: () => true, altitude: 145 });
  mission.acceptEvent();
  assert.deepEqual(launches[2], ['ufo-1', 'ufo']);

  game.car = cars.find(car => car.id === BATMOBILE_ID);
  game.eventOffer = 'future';
  mission.missions = [{ id: 'future-1', kind: 'future', label: 'Visitors from the Future 1', n: 1, position }];
  mission.acceptEvent();
  assert.deepEqual(launches[3], ['future-1', 'future']);
  game.storyWins = STORY.length - 1;
  assert.deepEqual(mission.missionKinds(), ['race', 'arena', 'delivery', 'collect', 'future', 'dragon']);
  // beaten once, it is still on the map with the last swarm
  game.storyWins = STORY.length;
  assert.deepEqual(mission.missionKinds(), ['race', 'arena', 'delivery', 'collect', 'future', 'invasion', 'dragon']);
  game.futureOpen = game.storyOpen = () => false;
  assert.deepEqual(mission.missionKinds(), ['race', 'arena', 'delivery', 'collect']);
});

test('walkers take hits above car height, including vertical rays and elevated wall walkers', () => {
  const forward = { e: 0, n: 1, u: 0 };
  assert.ok(walkerHitRay(DINO_ID, { e: 0, n: -75, u: 51 }, forward, 0, 0, 0, 100) != null);
  assert.ok(walkerHitRay(DINO_ID, { e: 0, n: 20, u: 91 }, { e: 0, n: 0, u: -1 }, 0, 0, 0, 100) != null);
  assert.equal(walkerHitRay(DINO_ID, { e: 22, n: -75, u: 51 }, forward, 0, 0, 0, 100), null);
  assert.equal(walkerHullDistance(DINO_ID, { e: 0, n: 20, u: 51 }, 0, 0), 0);
  assert.ok(walkerHitRay(TANK_ID, { e: 0, n: -20, u: 14 }, forward, 0, 0, 0, 40) != null);
  assert.ok(walkerHitRay(LIZARD_ID, { e: 0, n: -14, u: 4.5 }, forward, 0, Math.PI / 2, 0, 100) != null);
});

test('dinosaur ground contacts reach a parked car on simulation ticks without a render rig', () => {
  const origin = [-8.8, 40.15], dt = 1 / 60;
  const dino = new DinoFootContacts();
  const parked = { position: offsetPosition(origin, -8, 15), heading: 0, speed: 0, length: 4.5 };
  let touches = 0;
  for (let i = 0; i < 240; i++) {
    const position = offsetPosition(origin, 0, i * dt * DINO_CHASSIS.speed);
    const feet = dino.step(dt, position, 0, 0, false, () => 0);
    if (feet.some(foot => foot.altitude === 0 && resolveVehicleCollision(foot, parked))) touches++;
  }
  assert.ok(touches > 0);
  assert.deepEqual(dino.step(dt, parked.position, 1, 18, true, () => 0), []);
});

test('walker snapshots carry wall grips, crouch and mech jets with optional backwards-compatible state', () => {
  const grip = { edge: [-8.8, 40.15], heading: -0.55, base: 0, top: 30, entryAltitude: 8, hangAltitude: 9.3 };
  const first = readWalkerPose({ airborne: false, crouch: 0, jumpSpread: 0, wallGrip: { ...grip, elapsed: 0.14 } });
  const next = readWalkerPose({ airborne: false, crouch: 0, jumpSpread: 0, wallGrip: { ...grip, elapsed: 0.34 } });
  const middle = interpolateWalker(first, next, 0.5);
  assert.ok(Math.abs(middle.wallGrip.elapsed - 0.24) < 1e-8);
  assert.deepEqual(middle.wallGrip.edge, grip.edge);
  const mech = readWalkerPose({ airborne: true, crouch: 0, boost: 0.8, jetUp: 0.75, strafe: -7 });
  assert.equal(interpolateWalker({ airborne: true, crouch: 0, boost: 0.4, jetUp: 0.25 }, mech, 0.5).jetUp, 0.5);
  assert.equal(interpolateWalker(undefined, mech, 0.75), mech);
  assert.equal(interpolateWalker(first, undefined, 0.75), undefined);
  assert.equal(interpolateWalker({ airborne: false, crouch: 0.25 }, { airborne: false, crouch: 0.75 }, 0.5).crouch, 0.5);
  assert.equal(interpolateWalker({ airborne: true, crouch: 0, jumpSpread: 0.25 }, { airborne: true, crouch: 0, jumpSpread: 0.75 }, 0.5).jumpSpread, 0.5);
  assert.equal(readWalkerPose({ airborne: false, crouch: 0.7, boost: 2 }).boost, undefined);
  assert.equal(readWalkerPose({ airborne: false, crouch: 0, wallGrip: { ...grip, elapsed: 7 } }).wallGrip, undefined);
  assert.equal(readWalkerPose(undefined), undefined);
});

test('the dinosaur walks with a trailing tail and aims in all directions with three joints', async () => {
  const car = cars.find(entry => entry.id === DINO_ID);
  assert.ok(BATTLE_UNITS.has(car.id));
  const model = buildDinoMech('#3e64a1');
  const rig = new MechRig(model);
  const { head, neck, jaw, tail } = model.dino;
  assert.equal(model.build.paint, '#3e64a1');
  assert.equal(model.legs.length, 2);
  assert.equal(tail.length, 7);
  assert.equal(model.mgMuzzles[0].parent, head);
  assert.ok(model.mgMuzzles[0].position.z < 1);
  // two back pods of four: a double right click fires them, left and right in turn
  assert.equal(model.rocketMuzzles.length, 8);
  assert.ok(model.rocketMuzzles[0].parent !== model.rocketMuzzles[1].parent);
  assert.equal(model.pods.length, 0);
  assert.equal(model.dino.eyes.length, 2);
  assert.ok(model.dino.eyes.every(eye => eye.parent.parent === head));
  assert.ok(DINO_FLAME_RANGE >= 2.5 * MECH_FLAME_RANGE && DINO_FLAME_POWER > 2);
  assert.equal((await loadCar(car)).getObjectByName('dino-head').name, head.name);
  const origin = [-8.8, 40.15];
  const body = new VehicleController(origin, 0);
  const target = offsetPosition(origin, 22, 25);
  const update = (point, ticks) => {
    for (let i = 0; i < ticks; i++) rig.update(1 / 60, body.position, body.heading, 0, body.speed, () => 0,
      { position: point, altitude: 3.1 }, { boost: 0, up: 0, night: 0, breathing: true });
  };
  update(target, 1);
  assert.ok(Math.abs(model.cabin.rotation.y) < 0.12);
  assert.ok([model.cabin, neck, head].every(joint => joint.rotation.y < -0.002 && joint.rotation.x > 0.002));
  update(target, 119);
  assert.ok([model.cabin, neck, head].every(joint => joint.rotation.y < -0.18 && joint.rotation.x > 0.04));
  assert.ok(head.children.some(group => group.children.some(part => part.material?.color?.equals(model.mats.redLamp.color))));
  const muzzle = model.mgMuzzles[0];
  const dir = rig.muzzleDir(muzzle, body.heading), port = rig.muzzleEnu(muzzle, body.heading);
  const to = { e: 22 - port.e, n: 25 - port.n, u: 3.1 - port.u };
  assert.ok((dir.e * to.e + dir.n * to.n + dir.u * to.u) / Math.hypot(to.e, to.n, to.u) > 0.995);
  assert.ok(rig.canBreathe && jaw.rotation.x > 0.35);
  model.root.updateMatrixWorld(true);
  const throat = muzzle.getWorldPosition(new THREE.Vector3());
  const forward = new THREE.Vector3(0, 0, 1).transformDirection(muzzle.matrixWorld);
  const mouthRay = new THREE.Raycaster(throat, forward, 0.02, 2.65 * DINO_SCALE);
  const headMeshes = [];
  head.traverseVisible(part => { if (part instanceof THREE.Mesh && !part.userData.beacon) headMeshes.push(part); });
  assert.equal(mouthRay.intersectObjects(headMeshes, false).length, 0, 'the throat has a clear path between the open jaws');
  update(offsetPosition(origin, -4, -64), 110);
  assert.ok(Math.abs(model.cabin.rotation.y) <= Math.PI / 2);
  assert.ok(rig.canBreathe && jaw.rotation.x > 0.35);
  const rearDir = rig.muzzleDir(muzzle, body.heading), rearPort = rig.muzzleEnu(muzzle, body.heading);
  const rear = { e: -4 - rearPort.e, n: -64 - rearPort.n, u: 3.1 - rearPort.u };
  assert.ok((rearDir.e * rear.e + rearDir.n * rear.n + rearDir.u * rear.u) / Math.hypot(rear.e, rear.n, rear.u) > 0.98);
  const waistBefore = model.cabin.rotation.y;
  update(offsetPosition(origin, 4, -64), 60);
  assert.ok(Math.abs(model.cabin.rotation.y - waistBefore) < 0.1, 'the joints keep turning on the same side around due rear');
  let step = false, tailDrifts = false;
  for (let i = 0; i < 160; i++) {
    body.walk(1 / 60, new Set(['KeyW']), model.build.chassis.speed, model.build.chassis.turnRate);
    update(target, 1);
    step ||= rig.stomp != null;
    tailDrifts ||= Math.abs(tail[1].rotation.y) > 0.025;
  }
  assert.ok(step && tailDrifts);
});

test('a city dinosaur emits from its animated mouth without adding the bot transform twice', () => {
  const scene = new THREE.Scene();
  const bot = new THREE.Group();
  const model = buildDinoMech('#637585');
  const rig = new MechRig(model);
  scene.add(bot);
  bot.add(model.root);
  const here = [-8.8, 40.15], heading = 1.15, viewerHeading = -0.5;
  const aim = { position: offsetPosition(here, 60, 70), altitude: 20 };
  for (let frame = 0; frame < 60; frame++) {
    rig.update(1 / 60, here, heading, 12, 0, () => 12, aim, { boost: 0, up: 0, night: 0, breathing: true });
  }
  assert.ok(model.dino.jaw.rotation.x > 0.35);
  const mouth = model.mgMuzzles[0];
  const offset = rig.muzzleEnu(mouth, heading, 'body');
  const placement = { e: 92, n: -145, u: 24 };
  bot.position.set(placement.n * Math.sin(viewerHeading) - placement.e * Math.cos(viewerHeading),
    placement.u, placement.n * Math.cos(viewerHeading) + placement.e * Math.sin(viewerHeading));
  bot.rotation.y = viewerHeading - heading;
  assert.deepEqual(rig.muzzleEnu(mouth, heading, 'body'), offset);
  const rendered = rig.muzzleEnu(mouth, viewerHeading);
  assert.ok(Math.hypot(rendered.e - placement.e - offset.e,
    rendered.n - placement.n - offset.n, rendered.u - placement.u - offset.u) < 1e-8);
});

test('the dinosaur sweeps fire and shakes the camera during its roar', () => {
  const origin = [-8.8, 40.15];
  const model = buildDinoMech('#8795a3');
  const rig = new MechRig(model);
  const sight = { position: offsetPosition(origin, 0, 45), altitude: 7 };
  assert.ok(rig.startDinoRoar());
  assert.equal(rig.startDinoRoar(), false);
  let left = false, right = false, fireLeft = false, fireRight = false;
  for (let i = 0; i < 120; i++) {
    rig.update(1 / 60, origin, 0, 0, 0, () => 0, sight, { boost: 0, up: 0, night: 0, breathing: true });
    assert.ok(rig.roaring && !rig.canBreathe);
    left ||= model.dino.tail[0].rotation.y < -0.18;
    right ||= model.dino.tail[0].rotation.y > 0.18;
    fireLeft ||= rig.roarBreathing && model.dino.head.rotation.y < -0.25;
    fireRight ||= rig.roarBreathing && model.dino.head.rotation.y > 0.25;
    if (i === 51) {
      assert.ok(model.dino.head.rotation.x < -0.3 && model.dino.jaw.rotation.x > 0.75);
      assert.ok(Math.abs(model.arms[0].rotation.x - model.arms[1].rotation.x) > 0.15);
      assert.ok(rig.roarBreathing && rig.roarShake > 0.9);
    }
  }
  assert.ok(left && right && fireLeft && fireRight);
  assert.ok(!rig.roarBreathing && rig.roarShake < 0.15);
  for (let i = 0; i < 16; i++) rig.update(1 / 60, origin, 0, 0, 0, () => 0, sight);
  assert.ok(!rig.roaring && rig.canBreathe);
  assert.equal(model.arms[0].rotation.x, -0.27);
});

test('the dinosaur turns in a jump and only strafes with Shift', () => {
  for (const [key, sign] of [['KeyA', -1], ['KeyD', 1]]) {
    const body = new VehicleController([0,0], 0);
    const leap = keys => body.leap(1 / 60, new Set(keys), DINO_JUMP_SPEED, true, DINO_JUMP_RANGE, DINO_CHASSIS.turnRate);
    leap([key]);
    assert.ok(body.heading * sign > 0);
    assert.equal(body.distance, 0);
    leap(['KeyW', key]);
    assert.ok(body.position[0] * sign > 0 && body.position[1] > 0);
    assert.equal(body.strafe, 0);
    const heading = body.heading;
    leap(['ShiftRight', key]);
    assert.equal(body.heading, heading);
    assert.ok(body.strafe * sign > 0);
  }
});

test('the dinosaur springs eighty-four metres from a crouch and controls range by holding a direction', () => {
  const origin = [-8.8, 40.15];
  const run = (directionFrames, downhill = false) => {
    const vehicle = new VehicleController(origin, 0);
    let landings = 0;
    const game = {
      car: cars.find(car => car.id === DINO_ID), altitude: 0, vehicle, renderVehicle: vehicle, modelPitch: 0, modelRoll: 0,
      map: { groundAt: point => downhill && point[1] > offsetPosition(origin, 0, 42)[1] ? -42 : 0, isDeckAt: () => false },
      collisions: { supportAt: () => null },
      water: { covers: () => false }, hauler: { hangAltitude: null }, settings: { terrain: true },
      rampTool: { lift: () => null }, wheelSampleTime: 0, isMech: () => false, mechTouchdown: () => landings++,
    };
    const ground = new Ground(game);
    const diagonal = new Set(['KeyW', 'ShiftLeft', 'KeyD']), neutral = new Set();
    let peak = 0, crouch = 0, airborneFrames = 0;
    for (let frame = 0; frame < 600; frame++) {
      const takeoff = ground.dinoJump(1 / 60, true, true);
      if (ground.dinoInLeap) vehicle.leap(1 / 60, airborneFrames < directionFrames ? diagonal : neutral, DINO_JUMP_SPEED, takeoff, ground.dinoLeapRemaining, DINO_CHASSIS.turnRate);
      ground.plantWheels(1 / 60, frame * (1000 / 60));
      airborneFrames += Number(ground.airborne);
      peak = Math.max(peak, game.altitude);
      crouch = Math.max(crouch, ground.dinoCrouch);
    }
    assert.ok(crouch > 0.95 && Math.abs(peak - DINO_JUMP_HEIGHT) < 0.5);
    if (downhill) assert.ok(airborneFrames / 60 > 2.1);
    else assert.ok(Math.abs(airborneFrames / 60 - 1.96) < 0.045);
    assert.equal(game.altitude, downhill ? -42 : 0);
    assert.equal(vehicle.strafe, 0);
    assert.equal(landings, 1);
    if (directionFrames) assert.ok(vehicle.position[0] > origin[0] && vehicle.position[1] > origin[1]);
    return metersBetween(origin, vehicle.position);
  };
  assert.equal(run(0), 0);
  const short = run(1), partial = run(60), full = run(Infinity);
  assert.ok(short > 0 && short < 6 * DINO_GROWTH);
  assert.ok(partial > 54 * DINO_GROWTH && partial < 59 * DINO_GROWTH);
  assert.ok(Math.abs(full - DINO_JUMP_RANGE) < 0.5);
  assert.ok(Math.abs(run(Infinity, true) - DINO_JUMP_RANGE) < 0.5);
});

test('both dinosaur eye lenses are clear from rim to rim', () => {
  const model = buildDinoMech('#b69a65');
  const skull = model.dino.eyes[0].parent;
  model.root.updateWorldMatrix(true, true);
  const panels = skull.children.filter(part => part.isMesh);
  for (const side of [-1, 1]) {
    const direction = new THREE.Vector3(-side, 0, 0).transformDirection(skull.matrixWorld);
    for (const z of [0.66, 0.7, 0.78, 0.86, 0.94, 1.02]) {
      const origin = skull.localToWorld(new THREE.Vector3(side * 2, 0.65, z));
      const [hit] = new THREE.Raycaster(origin, direction).intersectObjects(panels, false);
      assert.ok(hit?.object.material === model.mats.redLamp, `eye occluded on side ${side} at z=${z}`);
    }
  }
});

test('the dinosaur stands seventy metres tall and its tail stays on the road at that scale', () => {
  const here = [-8.8, 40.15];
  const model = buildDinoMech('#b69a65');
  const rig = new MechRig(model);
  const skid = model.dino.tailSkid;
  const position = new THREE.Vector3();
  const dinoRoof = visibleBodyBounds(model.root).max.y;
  assert.ok(Math.abs(dinoRoof - 70) < 0.1);
  skid.getWorldPosition(position);
  assert.ok(position.z / DINO_SCALE < -7.3 && position.z / DINO_SCALE > -7.7);
  assert.ok(Math.abs(position.y) < 0.14 * DINO_GROWTH);
  rig.update(1 / 60, here, 0, 0, 0, () => 0, null);
  const foot = model.legs[0].foot.getWorldPosition(new THREE.Vector3());
  assert.ok(Math.abs(foot.y - model.build.chassis.ankle * DINO_SCALE) < 0.05);
  const edge = offsetPosition(here, 0, -6)[1];
  for (const height of [0.55, -0.55]) {
    for (let frame = 0; frame < 75; frame++) {
      rig.update(1 / 60, here, 0, 0, 0, p => p[1] < edge ? height : 0, null);
    }
    skid.getWorldPosition(position);
    assert.ok(Math.abs(position.y - height - 0.025) < 0.05);
  }
});

test('the tracked tank stands twice as high as the stock walker', () => {
  const tank = buildTank('#4f5c2e');
  const walker = buildMech();
  // the body's height, not its lamps' light cones
  const height = ({ root }) => visibleBodyBounds(root).max.y;
  assert.ok(Math.abs(height(tank) / height(walker) - 2) < 0.025);
});

test('dinosaur feet stay planted across a low roof gap until the body actually falls', () => {
  const here = [-8.8, 40.15], altitude = 8;
  const rig = new MechRig(buildDinoMech('#8795a3'));
  const foothold = point => Math.abs(point[0] - here[0]) > 0.000025 ? altitude : altitude - 1.2;
  rig.update(1 / 60, here, 0, altitude, 0, foothold, null, { boost: 0, up: 0, night: 0, airborne: false });
  const feet = rig.plantedFeet();
  assert.equal(feet.length, 2);
  assert.ok(feet.every(foot => foot.altitude === altitude && foot.width > 8 && foot.length > 12));
  rig.update(1 / 60, here, 0, altitude, 0, foothold, null, { boost: 0, up: 0, night: 0, airborne: true });
  assert.equal(rig.plantedFeet().length, 0);
});

test('a fast airborne car hits a 4–6 m building below the roof and clears it above', () => {
  const origin = [0, 0];
  for (const [thickness, kmh] of [[4, 120], [6, 300]]) {
    const footprint = [[7, -8], [7 + thickness, -8], [7 + thickness, 8], [7, 8], [7, -8]];
    const collisions = new BuildingCollisions();
    collisions.update(origin, [{
      rings: [footprint.map(([east, north]) => offsetPosition(origin, east, north))],
      crest: 0,
      roof: { eaves: 8, peak: 8, half: 0, ridgeA: null, ridgeB: null },
    }]);
    for (const altitude of [1, 10]) {
      const vehicle = new VehicleController(origin, 90);
      const ground = new Ground({ altitude, collisions, vehicle, car: cars.find(car => car.id === '15'),
        modelPitch: 0, isMech: () => false });
      ground.airborne = true;
      vehicle.speed = kmh / 3.6;
      for (let frame = 0; frame < 36; frame++) {
        const from = [...vehicle.position];
        vehicle.position = offsetPosition(from, vehicle.speed / 60, 0);
        ground.resolveAirborneWall(from, 1);
      }
      const { east } = eastNorth(origin, vehicle.position);
      if (altitude < 8) assert.ok(east > 3 && east < 7, `at ${kmh} km/h the car ended at ${east} m, wall starts at 7 m`);
      else assert.ok(east > 7 + thickness, `at ${kmh} km/h the roof blocked a clear jump`);
    }
  }
});

test('a narrow depression beneath the dinosaur leaves its supported soles at street level', () => {
  const here = [-8.8, 40.15], vehicle = new VehicleController(here, 0);
  const surface = at => Math.abs(eastNorth(here, at).east) < 1 ? -5 : 0;
  const game = {
    car: cars.find(car => car.id === DINO_ID), altitude: 0, vehicle, renderVehicle: vehicle, modelPitch: 0, modelRoll: 0,
    collisions: { supportAt: () => null }, map: { groundAt: surface, isDeckAt: () => false },
    water: { covers: () => false }, hauler: { hangAltitude: null }, settings: { terrain: true },
    rampTool: { lift: () => null }, wheelSampleTime: 0, isMech: () => false,
  };
  const ground = new Ground(game);
  for (let i = 0; i < 80; i++) ground.plantWheels(1 / 60, i * 1000 / 60, vehicle);
  assert.equal(ground.airborne, false);
  assert.equal(game.altitude, 0);
});

test('graded shore pavement supports vehicles below the deck, and only the wet polygon counts as water', () => {
  const point = [0, 0];
  const west = offsetPosition(point, -2, 0)[0], east = offsetPosition(point, 2, 0)[0];
  const roadSurface = buildRoadSurface(Float32Array.from([
    0, 9, 0, 24, 9, 0, 0, 9, 24,
    0, 20, 0, 24, 20, 0, 0, 20, 24,
  ]), 9);
  const live = { tile: { z: 15 }, data: {
    corner: [mercatorX(0) - 8, mercatorY(0) + 8], dem: {}, roadSurface, bridges: new Float32Array(7),
    ground: {
      heights: new Float32Array(4).fill(-3), driveHeights: new Float32Array(4),
      waterAreas: [{ box: [6, 6, 8, 10], rings: [[[6, 6], [8, 6], [8, 10], [6, 10]]], level: 1 }],
    },
  } };
  const world = Object.assign(Object.create(WorldTiles.prototype), {
    options: { grid: 1 }, liveAt: () => live, featureBox: new WeakMap(),
  });
  assert.equal(world.groundAt(...point, 0), 9);
  assert.equal(world.groundAt(...point, 19), 20);
  assert.equal(world.groundAt(...point, 0), 9);
  const outside = offsetPosition(point, 30, 0);
  const bare = world.drawnGroundAt(...outside);
  assert.ok(world.groundAt(...outside) > bare);
  assert.equal(world.drawnGroundAt(...outside), bare);
  const replacement = { tile: live.tile, data: { ...live.data, roadSurface: buildRoadSurface(new Float32Array()) } };
  world.liveAt = () => replacement;
  assert.ok(world.groundAt(...point, 0) < 9);
  world.liveAt = () => live;
  assert.equal(world.waterLevelAt(east / 2, 0), null);
  assert.equal(world.waterLevelAt(west / 2, 0), 1);
  assert.equal(world.isDeckAt(west / 2, 0, 9), true);
});

test('a mech resumes on a bridge deck and keeps a saved underpass only with headroom', () => {
  const at = [0, 0];
  const triangle = y => [0, y, 0, 40, y, 0, 0, y, 40];
  let live;
  const roads = (...decks) => {
    live = { tile: { z: 15 }, data: {
      corner: [mercatorX(0) - 12, mercatorY(0) + 12], dem: {},
      roadSurface: buildRoadSurface(Float32Array.from([10, ...decks].flatMap(triangle)), 9),
      ground: { driveHeights: new Float32Array(4), waterAreas: [] },
    } };
  };
  const world = Object.assign(Object.create(WorldTiles.prototype), { options: { grid: 1 }, liveAt: () => live });
  const map = { world, relief: true, groundAt: ThreeMap.prototype.groundAt, setInteractive() {}, setScreenStream() {} };
  const start = (roadAltitude, id = MECH_ID) => {
    const vehicle = new VehicleController(at, 0);
    const game = Object.assign(Object.create(GameEngine.prototype), {
      settings: { terrain: true }, car: cars.find(car => car.id === id), garage: new Set([id]),
      map, vehicle, renderVehicle: { reset() {} }, altitude: 10, keys: new Set(),
      spawn: { customSpawn: { position: at, heading: 0, roadAltitude } },
      driving: false, setMapViewUi() {}, onApproach() {}, modelRoll: 0, modelPitch: 0,
      hauler: { hangAltitude: null }, rampTool: { lift: () => null },
      collisions: new BuildingCollisions(), water: { covers: () => false },
    });
    game.ground = new Ground(game);
    game.ground.wheelTargets = { ready: true, altitude: 10, pitch: 0, roll: 0 };
    assert.ok(game.setDriving(true, false));
    return game;
  };
  roads(16);
  const mech = start(undefined);
  assert.equal(mech.altitude, 16, 'old save without height');
  mech.ground.plantWheels(1 / 60, 1, mech.vehicle);
  assert.equal(mech.altitude, 16);
  assert.equal(mech.ground.airborne, false);
  assert.equal(start(10).altitude, 16, 'the mech would clip the low deck');
  assert.equal(start(10, '15').altitude, 10, 'a car still fits below');
  assert.equal(map.groundAt(at, null), 10, 'ordinary ground queries still see the underpass');
  roads(23, 38);
  assert.equal(start(23.1).altitude, 23, 'saved on the lower bridge');
  assert.equal(start(10).altitude, 10, 'enough room under both spans');
  assert.equal(start(undefined).altitude, 38);
  live = null;
  const delayed = start(23.1);
  roads(23, 38);
  delayed.settleSpawnRoad();
  assert.equal(delayed.altitude, 23, 'the pin was selected before its tile loaded');
  delayed.altitude = 10;
  delayed.settleSpawnRoad();
  assert.equal(delayed.altitude, 10, 'the initial level is only applied once');
});

test('after a reload the mech and the parked jet stand where they stood on a stepped monument', () => {
  const at = [0, 0];
  const square = half => [[[-half, -half], [half, -half], [half, half], [-half, half]].map(([e, n]) => offsetPosition(at, e, n))];
  const flat = top => ({ eaves: top, peak: top, half: 0, ridgeA: null, ridgeB: null });
  // steps within steps on the sand at 10 m, over relief that holds the monument itself
  let shift = 0;
  const steps = () => [[40, 8], [30, 16], [20, 24]].map(([half, top]) => ({ rings: square(half), crest: 10 + shift, roof: flat(top), base: 0 }));
  const map = {
    relief: true, exaggeration: 1, groundAt: () => 20, waterLevelAt: () => null, isDeckAt: () => false,
    raycastBuildings: () => null, taxiProbeBlocked: () => false, viewSize: () => ({ width: 800, height: 600 }),
    world: { buildingsNear: steps }, setInteractive() {}, setScreenStream() {}, setFlightStream() {}, setMinimumViewDistance() {},
  };
  const start = (id, position, customSpawn) => {
    const game = Object.assign(Object.create(GameEngine.prototype), {
      settings: { terrain: true }, car: cars.find(car => car.id === id), garage: new Set([id]), runReady: true,
      map, vehicle: new VehicleController([...position], 1), renderVehicle: { reset() {}, capture() {} }, altitude: 0, keys: new Set(),
      driving: false, setMapViewUi() {}, onApproach() {}, modelRoll: 0, modelPitch: 0, hauler: { hangAltitude: null },
      rampTool: { lift: () => null }, collisions: new BuildingCollisions(), water: { covers: () => false, collect() {} },
      fighter: new Fighter(), fighterDrop: 0, combat: { dying: false }, fuel: { empty: false, ratio: 1 }, board: {}, crime: {},
      coins: { collectedPickups: new Map() }, shops: { loanDebt: 0 }, earnedTransport: new Set(), pendingSpawnRoad: null,
      webbedUntil: 0, mapLoaded: true,
    });
    game.spawn = new Spawn(game);
    game.spawn.customSpawn = { position, heading: 1, ...customSpawn };
    game.spawn.settleJet = () => assert.fail('a jet that stood here looks for no street');
    game.ground = new Ground(game);
    game.ground.trainShot = () => null;
    assert.ok(game.setDriving(true, false));
    return game;
  };
  const place = { name: 'x', country: '', coords: at };
  for (const [east, height] of [[0, 34], [25, 26], [35, 20]]) {
    const spot = offsetPosition(at, east, 0);
    shift = 0;
    const mech = start(MECH_ID, spot, { roadAltitude: 20, roofAltitude: height });
    assert.equal(mech.altitude, height, 'the mech, ' + east);
    for (let i = 0; i < 30; i++) mech.ground.plantWheels(1 / 60, i * 17, mech.vehicle);
    assert.ok(Math.abs(mech.altitude - height) < 0.01 && !mech.ground.airborne);
    const saved = mech.snapshot(place);
    assert.equal(saved.roofAltitude, height > 20 ? height : undefined);
    assert.equal(saved.jetParked, undefined);

    const jet = start(FIGHTER_ID, spot, { roadAltitude: 20, roofAltitude: height, jetParked: true });
    for (let i = 0; i < 30; i++) jet.stepFighter(1 / 60, new Set());
    assert.equal(jet.altitude, height, 'the jet, ' + east);
    assert.deepEqual(jet.vehicle.position, spot);
    assert.equal(jet.snapshot(place).jetParked, true);
  }
  // the relief read lower or higher than when it was saved: still on top of a step, never inside one
  for (shift of [-5, -1, 1, 5]) {
    assert.equal(start(MECH_ID, at, { roofAltitude: 34 }).collisions.blocked(at, at, 1, 1, 34 + shift), false);
    const height = start(MECH_ID, at, { roofAltitude: 34 }).altitude;
    assert.ok(height >= 34 + shift && height <= 35 + shift, 'shift ' + shift + ': ' + height);
  }
  shift = 0;
  // rolled off the top it drops to the next step instead of appearing on it
  const jet = start(FIGHTER_ID, offsetPosition(at, 19.9, 0), { roofAltitude: 34, jetParked: true });
  jet.vehicle.heading = Math.PI / 2;
  jet.vehicle.speed = 6;
  jet.stepFighter(1 / 60, new Set());
  jet.stepFighter(1 / 60, new Set());
  assert.ok(jet.altitude > 33 && jet.altitude < 34, String(jet.altitude));
  for (let i = 0; i < 120; i++) jet.stepFighter(1 / 60, new Set(['KeyS']));
  assert.equal(jet.altitude, 26);
});

test('the dinosaur lands on a narrow roof under the edge of one sole', () => {
  const here = [-8.8, 40.15];
  const vehicle = new VehicleController(here, 0);
  const collisions = new BuildingCollisions();
  const rings = [[[13, -6], [14.25, -6], [14.25, 6], [13, 6]].map(([e, n]) => offsetPosition(here, e, n))];
  const roof = height => ({ rings, crest: 0, roof: { eaves: height, peak: height, half: 0, ridgeA: null, ridgeB: null } });
  collisions.update(here, [roof(34), roof(16)]);
  assert.equal(collisions.supportAt(offsetPosition(here, 10, 0)), null);
  let landings = 0;
  const game = {
    car: cars.find(car => car.id === DINO_ID), altitude: 17, vehicle, renderVehicle: vehicle, modelPitch: 0, modelRoll: 0,
    collisions, map: { groundAt: () => 0, isDeckAt: () => false },
    water: { covers: () => false }, hauler: { hangAltitude: null }, settings: { terrain: true },
    rampTool: { lift: () => null }, wheelSampleTime: 0, isMech: () => false, mechTouchdown: () => landings++,
  };
  const ground = new Ground(game);
  ground.airborne = true;
  ground.climb = -100;
  ground.plantWheels(1 / 30, 100);
  assert.equal(game.altitude, 16);
  assert.equal(landings, 1);
  assert.equal(ground.airborne, false);
  ground.plantWheels(1 / 60, 160);
  assert.equal(game.altitude, 16);
  vehicle.position = offsetPosition(here, 0, 20);
  ground.plantWheels(1 / 60, 220);
  // a storey or five down is a step, not a fall: the body comes down with it, smoothly
  assert.equal(ground.airborne, false);
  assert.ok(game.altitude < 16 && game.altitude > 14);
  for (let i = 0; i < 120; i++) ground.plantWheels(1 / 60, 240 + i * 17);
  assert.ok(game.altitude < 0.1);
});

test('the giant dinosaur takes full strides and keeps its weighted foot on the ground while turning', () => {
  const origin = [-8.8, 40.15];
  const body = new VehicleController(origin, 0);
  const model = buildDinoMech('#b69a65');
  const rig = new MechRig(model);
  const straightStrides = [];
  const straightFootfalls = [];
  let largestSlip = 0, slipFrame = 0, supportChecks = 0, previousFoot = null;
  for (let frame = 0; frame < 1170; frame++) {
    const keys = new Set(frame < 800 ? ['KeyW'] : frame < 1010 ? ['KeyS'] : []);
    if (frame >= 540 && frame < 800 || frame >= 1010 && frame < 1125) keys.add('KeyD');
    body.walk(1 / 60, keys, DINO_CHASSIS.speed, DINO_CHASSIS.turnRate, 1, 0, false, 5.5);
    rig.update(1 / 60, body.position, body.heading, 0, body.speed, () => 0, null);
    if (rig.gait.landed != null) {
      assert.notEqual(rig.gait.landed, previousFoot);
      previousFoot = rig.gait.landed;
      if (frame >= 200 && frame < 540) {
        const { from, to } = rig.gait.feet[previousFoot];
        straightStrides.push(Math.hypot(to.e - from.e, to.n - from.n));
        straightFootfalls.push(frame);
      }
    }
    rig.gait.feet.forEach((foot, index) => {
      if (foot.swing != null) return;
      const ankle = model.legs[index].foot.getWorldPosition(new THREE.Vector3());
      const cos = Math.cos(body.heading), sin = Math.sin(body.heading);
      const planted = offsetPosition(origin, foot.e, foot.n);
      const drawn = offsetPosition(body.position, ankle.z * sin - ankle.x * cos, ankle.z * cos + ankle.x * sin);
      const slip = metersBetween(planted, drawn);
      if (slip > largestSlip) { largestSlip = slip; slipFrame = frame; }
      assert.ok(Math.abs(ankle.y - DINO_CHASSIS.ankle * DINO_SCALE) < 0.07);
      supportChecks++;
    });
  }
  assert.ok(Math.abs(DINO_CHASSIS.speed * 3.6 - 99.6) < 1e-6);
  assert.ok(straightStrides.length >= 5 && straightStrides.every(stride => Math.abs(stride - 2 * 25.2) < 1),
    `each foot travels two 25.2 m steps, got ${straightStrides.join(', ')}`);
  assert.ok(straightFootfalls.slice(1).every((frame, i) => frame - straightFootfalls[i] <= 56));
  assert.ok(largestSlip < 0.07 && supportChecks >= 1170, `foot drifted ${largestSlip} m at frame ${slipFrame}`);
});

test('dinosaur steps clear low roofs and the swinging foot comes back in on an abrupt stop', () => {
  const here = [-8.8, 40.15];
  const model = buildDinoMech('#8795a3');
  const rig = new MechRig(model);
  const northOf = (point, origin = here) => (point[1] - origin[1]) * 111319.49;
  const roof = (point, _hint, radius = 0) => northOf(point) + radius >= 16 && northOf(point) - radius <= 55 ? 2.4 : 0;
  let stopAt = here, highFootfalls = 0;
  for (let frame = 0; frame < 158; frame++) {
    const position = offsetPosition(here, 0, DINO_CHASSIS.speed * frame / 60);
    rig.update(1 / 60, position, 0, 0, DINO_CHASSIS.speed, roof, null);
    stopAt = position;
    for (const [i, foot] of rig.gait.feet.entries()) {
      if (foot.swing != null || foot.u !== 2.4) continue;
      highFootfalls++;
      const ankle = model.legs[i].foot.getWorldPosition(new THREE.Vector3());
      assert.ok(Math.abs(ankle.y - (2.4 + DINO_CHASSIS.ankle * DINO_SCALE)) < 0.07);
    }
  }
  assert.ok(highFootfalls > 30);
  for (let frame = 0; frame < 40; frame++) rig.update(1 / 60, stopAt, 0, 0, 0, roof, null);
  assert.ok(rig.plantedFeet().some(foot => Math.abs(northOf(foot.position, stopAt)) < 0.25));
});

/** What the graphics card does with an attribute's changed parts: takes them. */
function upload(attribute) {
  attribute.clearUpdateRanges();
  attribute.onUploadCallback();
}

/** The tracks' drawn pieces, each with its wheel and its four corners in the scene's frame (x to the left, z ahead). */
function drawnMarks(scene) {
  const [mesh] = scene.children, { geometry } = mesh, positions = geometry.getAttribute('position'), marks = [];
  mesh.updateMatrixWorld();
  const { start, count } = geometry.drawRange;
  for (let i = start; mesh.visible && i < start + count; i += 6) {
    const first = geometry.index.getX(i);
    const corners = [0, 1, 2, 3].map(corner => new THREE.Vector3().fromBufferAttribute(positions, first + corner).applyMatrix4(mesh.matrixWorld));
    if (corners[0].distanceTo(corners[1]) > 1e-3) marks.push({ wheel: first / 4 % 4, corners });
  }
  return marks;
}

test('existing tyre tracks stay on the road when switching to a flying vehicle', () => {
  const scene = new THREE.Scene();
  const tracks = new TireTracks(scene);
  assert.ok(scene.children.every(mesh => !mesh.visible));
  const origin = [-8.8, 40.15];
  for (let i = 0; i < 5; i++) tracks.update(offsetPosition(origin, 0, i), 0, 1, 4, 0, () => 0);
  const geometry = scene.children[0].geometry;
  const positions = geometry.getAttribute('position');
  const marks = drawnMarks(scene);
  assert.equal(marks.length, 3 * 4);
  assert.ok(scene.children.every(mesh => mesh.visible && mesh.material.forceSinglePass));
  assert.equal(geometry.index.version, 0);
  assert.ok(positions.updateRanges[0].count < positions.array.length / 10);
  assert.ok(marks.every(mark => mark.corners.every(corner => Math.abs(corner.y - 0.02) < 1e-5)));
  // the car stood 4 m north of the origin, heading north; the aircraft is 4 m east and 4 m on, heading east
  upload(positions);
  const sent = positions.version;
  tracks.update(offsetPosition(origin, 4, 8), Math.PI / 2, 1, 10, 18, () => assert.fail('the aircraft has no tyre contacts'), 1, false);
  assert.equal(positions.version, sent, 'marks on the road are moved, not written again');
  const seen = drawnMarks(scene);
  assert.equal(seen.length, marks.length);
  for (const [i, mark] of seen.entries()) for (const [k, corner] of mark.corners.entries()) {
    const { x, z } = marks[i].corners[k];
    assert.ok(Math.abs(corner.x - (z - 4)) < 1e-3 && Math.abs(corner.z - (-x - 4)) < 1e-3, `${corner.toArray()} for ${x}, ${z}`);
    assert.ok(Math.abs(corner.y - (0.02 - 18)) < 1e-5);
  }
  tracks.update(offsetPosition(origin, 0, 100), 0, 1, 10, 18, () => null, 1, false);
  assert.equal(geometry.drawRange.count, 0);
  assert.ok(scene.children.every(mesh => !mesh.visible));
});

test('a car on the move writes only the end of its tracks, whatever has gone round the buffers', () => {
  const scene = new THREE.Scene();
  const tracks = new TireTracks(scene);
  const positions = scene.children[0].geometry.getAttribute('position');
  const tyres = [{ x: 0.7, z: -1.2 }, { x: -0.7, z: -1.2 }, { x: 0.7, z: 1.2 }, { x: -0.7, z: 1.2 }];
  let here = [-8.8, 40.15], sent = 0;
  const written = [];
  for (let i = 0; i < 3000; i++) {
    here = offsetPosition(here, 0.2, 0.2);
    tracks.update(here, Math.PI / 4, 1, 4, 5, () => 5, 0.7, true, null, tyres);
    if (positions.version === sent) continue;
    sent = positions.version;
    written.push(positions.updateRanges.length ? positions.updateRanges.reduce((sum, range) => sum + range.count, 0) : Infinity);
    upload(positions);
  }
  // three rows of sixteen corners at most, and all of them only when the marks are measured from a nearer point
  assert.ok(written.filter(count => count > 3 * 16 * 3).length <= Math.ceil(3000 * 0.2 / 256) + 1);
  const marks = drawnMarks(scene);
  // the tracks reach 56 m back from the car (a row goes with its front pair), straight behind the tyres, up to the tyres themselves
  const back = Math.min(...marks.flatMap(mark => mark.corners.map(corner => corner.z)));
  assert.ok(back < -54 && back > -56 - 2.4 - 0.4, `${back}`);
  for (const [wheel, tyre] of tyres.entries()) {
    const own = marks.filter(mark => mark.wheel === wheel), ends = own.flatMap(mark => mark.corners);
    assert.ok(own.length > 100 && ends.every(corner => Math.abs(Math.abs(corner.x - tyre.x) - 0.13) < 2e-3 && Math.abs(corner.y - 0.02) < 1e-4));
    assert.ok(Math.abs(Math.max(...ends.map(corner => corner.z)) - tyre.z) < 1e-3);
    // each piece begins where the one before it ends
    for (let i = 1; i < own.length; i++) assert.ok(own[i].corners[0].distanceTo(own[i - 1].corners[2]) < 1e-4 && own[i].corners[1].distanceTo(own[i - 1].corners[3]) < 1e-4);
  }
});

test('front tyres leave their own marks, on a wider arc than the rear ones in a turn', () => {
  const scene = new THREE.Scene();
  const tracks = new TireTracks(scene);
  const centre = [-8.8, 40.15], radius = 12;
  // a left-hand circle: heading is the direction of travel, clockwise from north
  const last = 40 * 0.04;
  for (let i = 0; i <= 40; i++) {
    const angle = i * 0.04;
    tracks.update(offsetPosition(centre, radius * Math.cos(angle), radius * Math.sin(angle)), -angle, 1, 4.4, 0, () => 0);
  }
  const marks = drawnMarks(scene);
  // each wheel's marks keep their own distance from the centre: front ones further out than the rear ones on the same side
  const reach = wheel => {
    const ends = marks.filter(mark => mark.wheel === wheel).flatMap(mark => mark.corners);
    assert.ok(ends.length > 0);
    return ends.reduce((sum, corner) => {
      const east = -corner.x * Math.cos(-last) + corner.z * Math.sin(-last), north = corner.x * Math.sin(-last) + corner.z * Math.cos(-last);
      return sum + Math.hypot(east + radius * Math.cos(last), north + radius * Math.sin(last));
    }, 0) / ends.length;
  };
  assert.ok(reach(2) > reach(0) + 0.1 && reach(3) > reach(1) + 0.1, `${[0, 1, 2, 3].map(reach)}`);
});

test('tank support follows a low crushed car and keeps the tank grounded on the way down', () => {
  const origin = [-8.8, 40.15];
  const tank = cars.find(car => car.id === TANK_ID);
  const vehicle = new VehicleController(origin, 0);
  vehicle.speed = 5;
  const game = {
    car: tank, altitude: 0, vehicle, renderVehicle: vehicle, modelPitch: 0, modelRoll: 0,
    map: { groundAt: () => 0, isDeckAt: () => false }, collisions: { supportAt: () => null, wallTopAt: () => null },
    water: { covers: () => false }, hauler: { hangAltitude: null }, settings: { terrain: true },
    combatLayer: { tankWreckSupport: at => tankWreckRise((at[1] - origin[1]) * 111319.49, (at[0] - origin[0]) * 85000, 4.4) },
    rampTool: { lift: () => null }, wheelSampleTime: 0,
  };
  const ground = new Ground(game);
  let highest = 0;
  // far enough on for the whole tank, tail too, to have left the wreck
  for (let frame = 0; frame <= 260; frame++) {
    vehicle.position = offsetPosition(origin, 0, -7 + frame / 12);
    ground.plantWheels(1 / 60, 16.667 * frame);
    highest = Math.max(highest, game.altitude);
    assert.equal(ground.airborne, false);
  }
  assert.ok(highest >= 0.78 && highest < 1.15);
  assert.ok(game.altitude < 0.1);
});
const { WindowFires } = await import('../src/rendering/WindowFires.ts');
const { BurningHouse } = await import('../src/rendering/BurningHouse.ts');
const { aimedHose, directHose, hosePoint, HOSE_TIME_SCALE } = await import('../src/rendering/effects/hoseTrajectory.ts');
const { WorldParticles } = await import('../src/rendering/effects/WorldParticles.ts');

test('cloned emergency beacons double flash, alternate and go completely dark between bursts', async () => {
  const { addBeacons, applyBeaconPower, faceHalos } = await import('../src/rendering/vehicleLayer/carModel.ts');
  for (const id of ['09', '16', '18', '20', '21']) {
    const source = new THREE.Group();
    addBeacons(source, { id }, new THREE.Vector3(2, 1.6, 4), 1);
    const copy = source.clone(true);
    const scene = new THREE.Scene();
    scene.add(copy);
    const halos = copy.children.filter(part => part.userData.halo);
    assert.ok(halos.length);
    const first = halos[0];
    const start = 960 - (copy.id * 137 + first.userData.beaconPhase) % 960;
    const frame = (ms, night = 1) => faceHalos(scene, new THREE.Vector3(0, 3, 60), night, start + ms);
    applyBeaconPower(copy, true);
    frame(0, 0);
    const day = first.scale.x;
    assert.ok(first.visible);
    frame(155);
    assert.ok(halos.every(h => !h.visible));
    frame(260);
    assert.ok(first.visible && first.scale.x > day);
    frame(500);
    assert.ok(!first.visible);
    assert.equal(halos.some(h => h.visible), halos.length > 1);
    applyBeaconPower(copy, false);
    frame(960);
    assert.ok(halos.every(h => !h.visible));
  }
});

test('wheel drag orbits every vehicle, leaving right click, scrolling and map inspection independent', () => {
  const saved = globalThis.window;
  const win = globalThis.window = new EventTarget();
  try {
    const el = Object.assign(new EventTarget(), { closest: () => null, setPointerCapture() {} });
    const game = Object.assign(Object.create(GameEngine.prototype), {
      driving: true, settings: { sensitivity: 1 }, car: {}, distance: 15, mapInspecting: () => false,
    });
    game.bindPointerControls(el, (target, type, listener) => target.addEventListener(type, listener));
    const send = (target, type, button, buttons) => target.dispatchEvent(Object.assign(new Event(type, { cancelable: true }),
      { pointerType: 'mouse', pointerId: 1, button, buttons, movementX: 10, movementY: -10, deltaY: 100 }));
    for (const car of cars) {
      game.car = car;
      game.orbit = 0;
      game.pitch = 60;
      send(el, 'pointerdown', 1, 4);
      assert.equal(send(el, 'mousedown', 1, 4), false, car.id);
      send(win, 'pointermove', -1, 4);
      assert.equal(game.orbit, 2.2, car.id);
      assert.equal(game.pitch, 61.2, car.id);
      send(win, 'mouseup', 1, 2);
      assert.equal(game.dragging, false);
    }
    game.car = { id: '01' };
    send(el, 'pointerdown', 2, 2);
    assert.equal(game.dragging, false);
    send(el, 'wheel', 0, 0);
    assert.ok(game.distance > 15);
    send(el, 'mousedown', 1, 5);
    assert.equal(game.dragging, true);
    send(win, 'pointercancel', -1, 0);
    assert.equal(game.dragging, false);
    game.mapInspecting = () => true;
    assert.equal(send(el, 'mousedown', 1, 4), true);
    assert.equal(game.dragging, false);
  } finally {
    if (saved === undefined) delete globalThis.window;
    else globalThis.window = saved;
  }
});

function patrolScenario(id) {
  let spawn = 0;
  const host = {
    car: { id }, mode: 'roam', crime: {}, driving: true, playerHp: 1000, mechLoadout: { shoulders: 'rk6' },
    sharedTraffic: { bots: () => [] },
    vehicle: new VehicleController([0, 0], 0), trafficBots: [],
    trafficNetwork: { revision: 1, route: () => [], nearest: at => ({ position: at }),
      randomAway: at => ({ id: 'outside-' + ++spawn, position: offsetPosition(at, 290 + spawn * 18, 30) }) },
    combat: { targetVehicles: () => host.trafficBots },
    combatLayer: { playerFireIncidents: () => [], isTargetAlive: () => true, setTargets() {} },
  };
  const response = new EmergencyResponse(host);
  const check = (now, count) => {
    response.update(now);
    assert.equal(host.trafficBots.length, count);
    assert.ok(host.trafficBots.every(bot => bot.mood === 'hunt' && bot.id.startsWith('police-response-')));
  };
  return { host, response, check };
}

test('patrols leave an allied mech and both tanks alone unless they shoot cars or buildings', () => {
  for (const id of [MECH_ID, TANK_ID, BATTLE_TANK_ID]) {
    const { response, check } = patrolScenario(id);
    check(0, 0);
    response.recordPlayerHit(5000);
    response.recordPlayerShot(7000, false);
    check(9000, 0);
    check(90000, 0);
    response.recordPlayerShot(90500, true);
    check(91000, 2);
    check(180000, 0);
  }
});

test('only nearby patrols notice a quiet monster, shooting calls police even with no patrol around', () => {
  for (const id of [DINO_ID, DRAGON_ID, WORM_ID, SPIDER_ID, LIZARD_ID]) {
    const { host, response, check } = patrolScenario(id);
    const noticed = [];
    host.combat.provoke = who => noticed.push(who);
    host.sharedTraffic.bots = () => [['09', 140], ['16', 180], ['01', 15]].map(([car, metres]) =>
      ({ id: car, car: { id: car }, position: offsetPosition(host.vehicle.position, metres, 0), mood: 'explore' }));
    check(0, 0);
    assert.deepEqual(noticed, ['09']);
    host.sharedTraffic.bots = () => [];
    response.recordPlayerShot(900, false);
    check(1000, 2);
    check(4000, 4);
  }
});

test('mech patrols after a property hit scale with upgrades and sustained damage, then stand down', () => {
  const { host, response, check } = patrolScenario(MECH_ID);
  check(0, 0);
  response.recordPlayerShot(7900, true);
  check(8000, 2);
  check(11000, 3);
  host.mechLoadout = { chassis: 'trekker', cabin: 'bastion', shoulders: 'rk9' };
  check(14000, 5);
  check(17000, 6);
  for (const time of [23000, 38000, 53000]) {
    response.recordPlayerShot(time - 500, true);
    check(time, time === 23000 ? 7 : 8);
  }
  host.car.id = '01';
  check(140000, 0);
});

test('a city fight does not call the police, and the fires it leaves still do not', () => {
  const here = [0, 0], windows = new WindowFires();
  const pane = east => ({ at: offsetPosition(here, east, 0), altitude: 6, oe: 0, on: 1 });
  const house = (id, east, now) => {
    const window = pane(east);
    windows.ignite([window], window.at, window.altitude, now, true, id, true);
  };
  let spawn = 0;
  const host = {
    car: { id: BATTLE_TANK_ID }, mode: 'roam', crime: {}, driving: true, playerHp: 1000,
    mechLoadout: {}, sharedTraffic: { bots: () => [] },
    vehicle: new VehicleController(here, 0), trafficBots: [],
    trafficNetwork: { revision: 1, route: () => [], nearest: at => ({ position: at }),
      randomAway: at => ({ id: 'outside-' + ++spawn, position: offsetPosition(at, 290 + spawn * 18, 30) }) },
    combat: { targetVehicles: () => host.trafficBots },
    combatLayer: { playerFireIncidents: () => windows.playerIncidents(), isTargetAlive: () => true, setTargets() {} },
  };
  const response = new EmergencyResponse(host);
  const police = () => host.trafficBots.filter(bot => bot.id.startsWith('police-response-')).length;
  response.beginCombatQuiet(30_000);
  response.recordPlayerShot(31_000, true);
  response.recordPlayerHit(32_000);
  house('fight', 40, 33_000);
  response.update(40_000);
  assert.equal(police(), 0);
  // the mission ending wipes the crew book (as leaving the fight does) and must not reopen it for these fires
  response.endCombatQuiet(50_000);
  response.reset();
  response.update(60_000);
  assert.equal(police(), 0);
  host.trafficBots = [];
  response.recordPlayerShot(61_000, true);
  response.update(66_000);
  assert.equal(police(), 2);
});

test('one emergency crew leaves after 25 seconds and fresh damage adds one patrol per 40 seconds', () => {
  const here = [0, 0], windows = new WindowFires();
  const pane = east => ({ at: offsetPosition(here, east, 0), altitude: 6, oe: 0, on: 1 });
  const house = (id, east, now, player = true) => {
    const window = pane(east);
    windows.ignite([window], window.at, window.altitude, now, true, id, player);
  };
  house('one', 0, 1000);
  house('ambient', 70, 1000, false);
  const secondWindow = pane(4);
  windows.ignite([secondWindow], secondWindow.at, 6, 1000, true, 'one', true);
  const sprayed = [];
  let spawn = 0, wanderRoutes = 0;
  const network = {
    revision: 1,
    randomAway: at => ({ id: 'outside-' + ++spawn, position: offsetPosition(at, 290 + spawn * 18, 30) }),
    nearest: at => ({ position: at }),
    route: () => { wanderRoutes++; return []; },
  };
  const host = { vehicle: new VehicleController(here, 0), trafficBots: [], trafficNetwork: network,
    combat: { targetVehicles: () => host.trafficBots },
    combatLayer: { playerFireIncidents: () => windows.playerIncidents(), sprayFire: (_from, incident) => { sprayed.push(incident); return true; },
      isTargetAlive: () => true, setTargets() {} } };
  const response = new EmergencyResponse(host);
  response.update(1000);
  house('two', 110, 14_000);
  response.update(14_000);
  for (let i = 0; i < 10; i++) house('more-' + i, 260 + i * 32, 20_000);
  response.update(20_000);
  response.update(25_350);
  assert.equal(host.trafficBots.length, 0);
  assert.equal(sprayed.length, 0);
  response.update(26_000);
  assert.equal(host.trafficBots.length, 4);
  assert.equal(host.trafficBots.filter(bot => bot.car.id === '18').length, 1);
  assert.equal(host.trafficBots.filter(bot => bot.car.id === '20').length, 1);
  assert.equal(wanderRoutes,2,'only the two patrols need initial wander routes');
  assert.equal(host.trafficBots.filter(bot => bot.id.startsWith('police-response-')).length, 2);
  assert.ok(host.trafficBots.every(bot => metersBetween(here, bot.position) > 280));
  assert.equal(sprayed.length, 0);
  const crew = [...host.trafficBots];
  const [engine, ambulance] = crew;
  assert.ok(engine.goalLocked && ambulance.goalLocked);
  engine.position = engine.goal;
  ambulance.position = ambulance.goal;
  response.update(27_000);
  assert.equal(sprayed.length, 1);
  assert.equal(sprayed[0].house, 'one');
  assert.ok(response.isParked(engine.id));

  for (const e of [0, 4]) windows.douseAt(here, 0, { e, n: 0.12, u: 6 }, 28_000);
  response.update(40_000);
  assert.deepEqual(host.trafficBots, crew);
  assert.ok(!response.isParked(engine.id));
  assert.ok(metersBetween(here, engine.goal) > 100 && metersBetween(here, ambulance.goal) > 100);
  engine.position = engine.goal;
  response.update(41_000);
  assert.equal(sprayed.at(-1).house, 'two');
  response.update(50_000);
  assert.deepEqual(host.trafficBots, crew);

  house('after-dispatch', 640, 56_000);
  response.update(56_000);
  response.update(65_350);
  assert.deepEqual(host.trafficBots, crew);
  response.update(66_000);
  const patrolCount = () => host.trafficBots.filter(bot => bot.id.startsWith('police-response-')).length;
  assert.equal(patrolCount(), 3);
  response.update(110_000);
  assert.equal(patrolCount(), 3, 'a long-burning fire does not itself call another patrol');
  response.recordPlayerHit(112_000);
  response.update(112_000);
  assert.equal(patrolCount(), 4);
  response.recordPlayerHit(113_000);
  response.update(151_350);
  assert.equal(patrolCount(), 4);
  response.update(152_000);
  assert.equal(patrolCount(), 5);
  assert.equal(host.trafficBots.length, 7);

  windows.update(201_000);
  response.update(201_000);
  response.update(214_000);
  assert.equal(host.trafficBots.length, 0);
  house('later', 80, 225_000);
  response.update(225_000);
  response.update(249_350);
  assert.equal(host.trafficBots.length, 0);
  response.update(250_000);
  assert.equal(host.trafficBots.length, 4);
});

test('the fire truck lands water at the sight on a road, a window or a car in front of the road', t => {
  const { here, layer, render } = fallScene(t, undefined, { groundAt: () => 40 }, { altitude: 40 });
  const path = cars.find(car => car.id === MECH_ID).path; // in-memory model, no GLB fetch in Node
  layer.setCar({ ...cars.find(car => car.id === FIRE_TRUCK_ID), path });
  const hose = t.mock.method(WorldParticles.prototype, 'hose', () => 0);
  layer.setFiring(true);
  for (const [e, n, u] of [[-4, 9, -1], [6, 25, 11]]) {
    layer.setAim({ screen: [400, 300], ground: offsetPosition(here, e, n), altitude: 40 + u, wall: u > 0 });
    render(50);
    const [, jet, duration, , key, splash] = hose.mock.calls.at(-1).arguments;
    assert.equal(key, 'truck');
    const end = hosePoint(jet.from, jet.velocity, duration);
    for (const point of [end, splash.at]) {
      assert.ok(Math.hypot(point.e - e, point.n - n, point.u - u) < 0.01, JSON.stringify(point));
    }
  }

  const car = { ...cars.find(c => c.id === BATMOBILE_ID), path };
  layer.setTargets([{ id: 'traffic', car, driver: '', heading: 0, position: offsetPosition(here, 0, 51.3) }]);
  const shoved = [];
  layer.onCarShove = id => shoved.push(id);
  layer.setAim({ screen: [400, 300], ground: offsetPosition(here, 0, 50), altitude: 40 });
  render(50);
  const impact = hose.mock.calls.at(-1).arguments[1].impact;
  assert.ok(impact.n > 49 && impact.n < 50 && impact.u > 0 && impact.u < 2.6, JSON.stringify(impact));
  assert.deepEqual(shoved, ['traffic']);
});

async function loadPoliceModel(t) {
  const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
  t.mock.method(GLTFLoader.prototype, 'loadAsync', function (url) {
    const data = readFileSync(new URL('../public' + url.slice(url.indexOf('/models/')), import.meta.url));
    return this.parseAsync(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength), '');
  });
  return loadCar(cars.find(c => c.id === POLICE_COPTER_ID));
}

for (const id of [FIRE_TRUCK_ID, MECH_ID, POLICE_COPTER_ID]) test(`water from ${id} pushes cars and twists them according to the point of impact`, async t => {
  const path = cars.find(c => c.id === MECH_ID).path;
  const police = id === POLICE_COPTER_ID;
  if (police) await loadPoliceModel(t);
  const { here, layer, render } = fallScene(t, undefined, {}, {
    id: police ? id : MECH_ID, altitude: police ? 25 : 0, hunterMotion: () => ({ rotor: 1, legs: 1, water: true }),
  });
  if (id === FIRE_TRUCK_ID) layer.setCar({ ...cars.find(c => c.id === id), path });
  if (id === MECH_ID) layer.setMechLoadout({ arms: 'water' });
  const car = { ...cars.find(c => c.id === '15'), path };
  layer.setTargets([0, 3.6].map(e => ({
    id: e ? 'next-lane' : 'taxi', car, driver: '', heading: 0, position: offsetPosition(here, e, 25),
  })));
  const hits = [];
  layer.onCarShove = (id, push, hit, kind) => hits.push({ id, push, hit, kind });
  layer.setFiring(!police);
  for (const side of [-1, 1]) {
    hits.length = 0;
    layer.setAim({ screen: [400, 300], ground: offsetPosition(here, side, 25), altitude: 1 });
    render(60);
    assert.equal(hits.length, id === MECH_ID ? 2 : 1);
    for (const { id, push, hit, kind } of hits) {
      assert.equal(id, 'taxi');
      assert.equal(kind, 'water');
      assert.ok(push.n > 0 && side * (hit.e * push.n - hit.n * push.e) > 0);
    }
  }
  if (police) {
    const hose = t.mock.method(WorldParticles.prototype, 'hose', () => 0);
    layer.setTargets([{ id: 'moving-taxi', car, driver: '', heading: Math.PI / 2, speed: 18, position: offsetPosition(here, 0, 60) }]);
    layer.setAim({ screen: [400, 300], ground: offsetPosition(here, 0, 60), altitude: 0 });
    hits.length = 0;
    render(60);
    const [, jet] = hose.mock.calls.at(-1).arguments;
    assert.ok(jet.impact.e > 8, 'water leads the moving taxi');
    assert.deepEqual(hits.map(hit => hit.id), ['moving-taxi']);
  }
});

test('both mech hoses converge at the sight on the ground and on an elevated façade', () => {
  const nozzles = [{ e: -3, n: 1, u: 5 }, { e: 3, n: 1, u: 5 }];
  const targets = [{ e: 0, n: 7, u: 0 }, { e: 5, n: 26, u: 11 }, { e: -3, n: 1, u: 0 }];
  for (const nozzle of nozzles) {
    for (const target of targets) {
      const path = aimedHose(nozzle, target);
      assert.ok(path);
      const end = hosePoint(path.from, path.velocity, path.duration);
      assert.ok(Math.hypot(end.e - target.e, end.n - target.n, end.u - target.u) < 1e-8);
      assert.ok(Math.abs(Math.hypot(path.velocity.e, path.velocity.n, path.velocity.u) - 26) < 1e-8);
    }
  }
  const distant = aimedHose(nozzles[0], { e: -3, n: 120, u: 0 });
  assert.ok(distant.impact.n < 120 && distant.impact.u < 5);
});

test('aimed water follows the downward path in the particle renderer', () => {
  const scene = new THREE.Scene();
  const fx = new WorldParticles(scene);
  fx.altitude = 40;
  const path = aimedHose({ e: 0, n: 0, u: 3 }, { e: 0, n: 12, u: -7 });
  const flightMs = fx.hose([0, 0], path, path.duration, 1000, 'nozzle');
  fx.update(1000 + flightMs * 0.9, 1 / 60, [0, 0], 0, new THREE.Vector3());
  // the hose's water is one ribbon (the third mesh), not beads
  const water = scene.children[2].geometry;
  const positions = water.getAttribute('position');
  const count = water.drawRange.count;
  assert.ok(count > 0);
  let lowest = Infinity;
  for (let i = 0; i < count; i++) {
    const v = water.index.getX(i);
    lowest = Math.min(lowest, positions.getY(v));
    assert.ok(positions.getY(v) > -7.6, 'water does not sink past the target');
    assert.ok(positions.getZ(v) < 12.5, 'water stops at the target');
  }
  assert.ok(lowest < -5, 'water passes below the mech altitude');
  // it lands and is gone: nothing of it is drawn once its last drop is down
  fx.update(1000 + flightMs + 200, 1 / 60, [0, 0], 0, new THREE.Vector3());
  assert.equal(scene.children[2].visible, false);
  fx.dispose();
});

test('police water cannon follows a straight descending line and leads a moving car', () => {
  const from = { e: 0, n: 0, u: 20 }, target = { e: 0, n: 200, u: 0 };
  const lead = { e: 18, n: 0 };
  const path = directHose(from, target, lead);
  const arrival = path.duration / HOSE_TIME_SCALE;
  assert.equal(path.gravity, 0);
  assert.ok(path.velocity.u < 0);
  assert.ok(Math.abs(path.impact.e - lead.e * arrival) < 1e-8);
  assert.ok(Math.abs(path.impact.n - target.n) < 1e-8);
  const middle = hosePoint(path.from, path.velocity, path.duration / 2, path.gravity);
  assert.ok(Math.abs(middle.u - 10) < 1e-8);
  assert.ok(Math.abs(middle.e - path.impact.e / 2) < 1e-8);
  const scene = new THREE.Scene();
  const fx = new WorldParticles(scene);
  const flight = fx.hose([0, 0], path, path.duration, 1000, 'police');
  fx.update(1000 + flight / 2, 1 / 60, [0, 0], 0, new THREE.Vector3());
  const water = scene.children[2].geometry;
  const positions = water.getAttribute('position');
  assert.ok(water.drawRange.count > 0);
  for (let i = 0; i < water.drawRange.count; i++) {
    const vertex = water.index.getX(i);
    assert.ok(Math.abs(positions.getY(vertex) - (20 - positions.getZ(vertex) / 10)) < 0.6);
  }
  fx.dispose();
});

test('flame starts at the nozzle and travels forward before expiring at the impact', (t) => {
  t.mock.method(Math, 'random', () => 0.5);
  const scene = new THREE.Scene();
  const fx = new WorldParticles(scene);
  const dt = 1 / 60, eye = new THREE.Vector3(0, 5, -10);
  fx.flameJet([0, 0], { e: 0, n: 0, u: 2 }, { e: 0, n: MECH_FLAME_RANGE, u: 2 }, 1000, dt);
  const glow = scene.children[1].geometry;
  const positions = glow.getAttribute('iPos');
  const size = glow.getAttribute('iMeta');
  fx.update(1000, dt, [0, 0], 0, eye);
  assert.ok(glow.instanceCount > 1);
  assert.ok(positions.getZ(0) >= 0 && positions.getZ(0) < 1.3);
  const muzzleSize = size.getX(0);
  fx.update(1150, dt, [0, 0], 0, eye);
  assert.ok(positions.getZ(0) > 10 && positions.getZ(0) < 13);
  assert.ok(size.getX(0) > muzzleSize);
  fx.update(1530, dt, [0, 0], 0, eye);
  assert.ok(positions.getZ(0) > 38 && positions.getZ(0) < MECH_FLAME_RANGE);
  fx.update(1570, dt, [0, 0], 0, eye);
  assert.equal(glow.instanceCount, 0);
  fx.dispose();
});

test('dinosaur fire fans out across a wall when the jet reaches it', (t) => {
  t.mock.method(Math, 'random', () => 0.5);
  const here = [0, 0], eye = new THREE.Vector3(0, 5, -10);
  const scene = new THREE.Scene(), fx = new WorldParticles(scene);
  const dt = 1 / 60;
  const wall = { e: 0, n: 52, u: 20 };
  const muzzle = { e: 0, n: 0, u: 20 };
  fx.flameJet(here, muzzle, wall, 1000, dt, 104, DINO_FLAME_POWER, 2, { e: 0, n: -1, u: 0 });
  const glow = scene.children[1].geometry;
  const positions = glow.getAttribute('iPos');
  const meta = glow.getAttribute('iMeta');
  fx.update(1475, dt, here, 0, eye);
  assert.ok(glow.instanceCount > 0);
  assert.ok(positions.getZ(0) < wall.n - 0.5);
  fx.update(1565, dt, here, 0, eye);
  assert.equal(glow.instanceCount, 3);
  for (let i = 0; i < glow.instanceCount; i++) {
    assert.ok(positions.getZ(i) < wall.n && positions.getZ(i) > wall.n - 0.5);
  }
  const left = Math.min(...Array.from({ length: glow.instanceCount }, (_, i) => positions.getX(i) - meta.getX(i) / 2));
  const right = Math.max(...Array.from({ length: glow.instanceCount }, (_, i) => positions.getX(i) + meta.getX(i) / 2));
  const jetWidth = 2 * (1.9 + 2 * 0.85) * Math.sqrt(DINO_FLAME_POWER);
  assert.ok((right - left) / jetWidth > 1.75 && (right - left) / jetWidth < 2.25);
  fx.update(1800, dt, here, 0, eye);
  assert.equal(glow.instanceCount, 0);
  fx.flameJet(here, muzzle, wall, 2000, dt, 104, DINO_FLAME_POWER, 2);
  fx.update(2250, dt, here, 0, eye);
  const wide = meta.getX(0);
  fx.update(2565, dt, here, 0, eye);
  assert.equal(glow.instanceCount, 0, 'a jet into empty air has no impact flare');
  fx.flameJet(here, muzzle, wall, 3000, dt, 104, DINO_FLAME_POWER);
  fx.update(3250, dt, here, 0, eye);
  assert.ok(Math.abs(wide / meta.getX(0) - 2) < 0.001);
  fx.dispose();
});

test('eye lasers can hit the water surface and impact smoke fades by five seconds', () => {
  const here = [0, 0], to = offsetPosition(here, 0, 20);
  const map = { groundAt: () => -5, waterLevelAt: () => 2 };
  assert.equal(ThreeMap.prototype.pickGround.call(map, here, 10, to, 0), null);
  const water = ThreeMap.prototype.pickGround.call(map, here, 10, to, 0, true);
  assert.equal(water.altitude, 2);
  assert.ok(Math.abs(water.t - 0.8) < 0.02);
  const scene = new THREE.Scene(), fx = new WorldParticles(scene);
  const at = { e: 0, n: water.t * 20, u: water.altitude };
  fx.scorchSmoke(here, at, { e: 0, n: -1 }, 4750, 250);
  fx.update(4850, 0.1, here, 0, new THREE.Vector3());
  const batch = scene.children[0].geometry;
  assert.equal(batch.instanceCount, 1);
  assert.ok(batch.getAttribute('iPos').getY(0) > at.u + 0.5);
  assert.ok(batch.getAttribute('iMeta').getX(0) > 1.4);
  fx.update(5000, 0.15, here, 0, new THREE.Vector3());
  assert.equal(batch.instanceCount, 0);
  fx.dispose();
});

test('mech jets reuse both stock arms and water puts out a window lit by flame', () => {
  const model = buildMech();
  const nozzles = [...model.mgMuzzles];
  for (const arms of ['flame', 'water']) {
    replaceArms(model, resolveLoadout({ arms }).arms);
    assert.equal(model.build.arms.weapon, arms);
    assert.equal(model.mgMuzzles.length, 2);
    model.mgMuzzles.forEach((nozzle, index) => assert.equal(nozzle, nozzles[index]));
  }

  const fires = new WindowFires();
  const pane = { at: [0, 0], altitude: 4, oe: 1, on: 0 };
  assert.ok(fires.ignite([pane], pane.at, pane.altitude, 100, true));
  assert.equal(fires.burning, 1);
  assert.equal(fires.douseAt(pane.at, 0, { e: 0.5, n: 0, u: 4 }, 200)?.fresh, true);
  assert.equal(fires.burning, 0);
  assert.ok(fires.hit(pane.at, pane.altitude, 500, true));
  assert.equal(fires.burning, 1);
});

test('a burning window tells the facade when it caught and how big its glass is, and keeps its soot when lit again', () => {
  const fires = new WindowFires();
  const pane = { at: [0, 0], altitude: 4, oe: 1, on: 0, hw: 0.6, hh: 0.8 };
  fires.ignite([pane], pane.at, pane.altitude, 1000, true);
  let [marker] = fires.markers();
  assert.deepEqual([marker.lit, marker.litAt, marker.sootAt, marker.hw, marker.hh, marker.oe], [true, 1000, 1000, 0.6, 0.8, 1]);
  assert.ok(marker.endAt > 1000 + 40_000, 'it burns out by itself, later');
  // put out after ten seconds: a charred opening with ten seconds of soot
  fires.douseAt(pane.at, 0, { e: 0.5, n: 0, u: 4 }, 11_000);
  [marker] = fires.markers();
  assert.deepEqual([marker.lit, marker.endAt - marker.sootAt], [false, 10_000]);
  // lit again: the flames start over, the soot goes on from what was there
  fires.hit(pane.at, pane.altitude, 50_000, true);
  [marker] = fires.markers();
  assert.deepEqual([marker.lit, marker.litAt, marker.sootAt], [true, 50_000, 40_000]);
  // nothing to send while it only burns; a change once it has burnt out
  assert.equal(fires.update(51_000), false);
  assert.equal(fires.update(marker.endAt + 1), true);
  assert.equal(fires.markers()[0].lit, false);

  const house = new BurningHouse();
  house.ignite([pane, { ...pane, at: [0.0001, 0] }], 2, 5000);
  assert.ok(house.fireMarkers().every(m => m.lit && m.litAt >= 5000 && m.litAt < 8000 && m.endAt === undefined && m.hw === 0.6));
  assert.equal(house.douseAt(pane.at, 0, { e: 0.5, n: 0, u: 4 }, 9000)?.fresh, true);
  const out = house.fireMarkers().find(m => !m.lit);
  assert.equal(out.endAt, 9000);
});

test('a remote window fire uses local panes and can be put out by another player', () => {
  const first = new WindowFires(), second = new WindowFires();
  const event = [];
  first.onChange = change => event.push(change);
  second.onChange = change => event.push(change);
  const pane = { at: [0, 0], altitude: 4, oe: 1, on: 0, hw: 0.6, hh: 0.8 };
  const wider = { ...pane, at: [0, 0.000002], hw: 1.2 };
  first.ignite([pane], pane.at, pane.altitude, 1000, true, 'house', true);
  assert.ok(second.applyRemote({ ...event[0], age: 100 }, [wider], 1100));
  assert.deepEqual([second.markers()[0].hw, second.markers()[0].endAt], [1.2, 91_000]);
  assert.equal(event.length, 1, 'applying network state does not send it again');
  assert.ok(second.douseAt(wider.at, 0, { e: 0.5, n: 0, u: 4 }, 1500)?.fresh);
  assert.ok(first.applyRemote(event[1], [], 1500));
  assert.equal(first.burning, 0);
});

test('an arena mech boosts toward a distant player, then moves across their line of fire', () => {
  const player = [0, 0];
  const rival = offsetPosition(player, 0, -250);
  const bot = {
    id: 'arena-0', car: { id: MECH_ID }, mood: 'hunt', position: rival, heading: 0,
    controller: new VehicleController(rival, 0), retryFrames: 0,
  };
  const host = {
    mode: 'arena', trafficBots: [bot], vehicle: new VehicleController(player, 0), altitude: 0,
    collisions: { sightBlocked: () => false, resolve: (_from, to) => ({ position: to }) },
    water: { covers: () => false, resolve: (_from, to) => ({ position: to }) },
    map: { groundAt: () => 0 }, onBridgeDeck: () => false,
  };
  const driver = new MissionBotDriver(host);
  for (let i = 0; i < 90; i++) driver.step(1000 + i * 1000 / 60, () => false);
  assert.ok(bot.controller.boost > 0.95);
  assert.ok(bot.controller.speed > resolveLoadout().chassis.speed * 2);

  const flank = offsetPosition(player, -85, 0);
  bot.controller = new VehicleController(flank, 0);
  bot.position = flank;
  bot.heading = 0;
  for (let i = 0; i < 120; i++) driver.step(3000 + i * 1000 / 60, () => false);
  assert.ok(bot.position[1] > 0);
  assert.ok(Math.abs(bot.position[0] - flank[0]) < 0.00003);
  assert.equal(bot.controller.boost, 0);
});

test('arena mechs mirror the player weapon damage and cadence while keeping room to miss', (t) => {
  const player = [0, 0];
  const bot = { id: 'arena-0', car: { id: MECH_ID }, mood: 'hunt', position: offsetPosition(player, 0, -120), heading: Math.PI };
  const shots = [], rockets = [], damage = [];
  let cover = false;
  let random = 0.1;
  t.mock.method(Math, 'random', () => random);
  const game = {
    driving: true, mode: 'arena', playerHp: 1000, car: { id: MECH_ID }, altitude: 0, ground: { airborne: false },
    evadesProjectiles: () => false,
    mechLoadout: { arms: 'laser' },
    vehicle: { position: player, speed: 12, strafe: 0, heading: 0 }, trafficBots: [bot],
    sharedTraffic: { bots: () => [], mayFire: () => true }, carShoots: () => true,
    map: { groundAt: () => 0, raycastBuildings: () => cover ? {} : null },
    combatLayer: {
      isTargetAlive: () => true,
      enemyShot(id, first, second) { shots.push({ id, first, second }); return true; },
      enemyRocket(id, at, altitude, salvo) { rockets.push({ id, at, altitude, salvo }); return true; },
    },
  };
  const combat = new Combat(game);
  combat.damagePlayer = (amount) => damage.push(amount);
  combat.updateHunterGuns(1000);
  combat.hunterGuns.get(bot.id).nextRocket = 1500;
  combat.updateHunterGuns(1500);
  assert.deepEqual(shots, [{ id: bot.id, first: true, second: true }]);
  assert.deepEqual(damage, [120]);
  assert.equal(rockets.length, 1);
  assert.ok(rockets[0].at[1] > player[1]);
  assert.equal(rockets[0].altitude, 0.2);
  assert.equal(rockets[0].salvo, true);
  combat.updateHunterGuns(1700);
  assert.equal(shots.length, 1);
  combat.updateHunterGuns(2000);
  assert.deepEqual(shots[1], { id: bot.id, first: true, second: true });
  assert.deepEqual(damage, [120, 120]);
  random = 0.99;
  // the burst is over before the lasers are ready again: the next shot opens the next one
  combat.updateHunterGuns(3100);
  assert.equal(shots[2].first, false);
  assert.deepEqual(damage, [120, 120]);
  cover = true;
  combat.updateHunterGuns(3600);
  assert.equal(shots.length, 3);
  assert.equal(rockets.length, 1);
});

test('each pod applies its configured direct-hit damage and splash radius', () => {
  const rk6 = resolveLoadout({ shoulders: 'rk6' }).shoulders;
  const rk9 = resolveLoadout({ shoulders: 'rk9' }).shoulders;
  assert.equal(mechRocketDamage(rk6, 0, 0), 200);
  assert.equal(mechRocketDamage(rk9, 0, 0), 200);
  assert.equal(mechRocketDamage(rk6, 6.5, 0), 0);
  assert.ok(mechRocketDamage(rk9, 6.5, 0) > 0);
});

test('walkers keep their stride across sparse pose updates and plant their feet at a crawl', () => {
  for (const kind of ['strider', 'trekker', 'dino']) {
    const walk = (interval, throttle) => {
      const rig = new MechRig(kind === 'dino' ? buildDinoMech('#8795a3') : buildMech({ chassis: kind }));
      let steps = 0, afterStop = 0;
      const speed = rig.gaitChassis.speed * throttle;
      for (let frame = 0; frame < 900; frame++) {
        const at = Math.min(720, frame - frame % interval);
        rig.update(1 / 60, offsetPosition([0, 0], 0, speed * at / 60), 0, 0, frame <= 720 ? speed : 0, () => 0, null);
        if (rig.stomp && frame > 60 && frame <= 720) steps++;
        if (rig.stomp && frame > 840) afterStop++;
      }
      assert.equal(afterStop, 0, kind + ' still stepping after stopping');
      return steps;
    };
    const normal = walk(1, 1);
    assert.ok(normal > 8);
    assert.ok(Math.abs(walk(6, 1) - normal) <= 1, kind + ' takes extra steps between position updates');
    const crawl = walk(1, 0.04);
    assert.ok(crawl >= 1 && crawl < normal * 0.4, kind + ' shuffles at low speed');
  }
});

test('wrecked bipeds lower their hips and both T-rex feet settle on the ground', () => {
  for (const [model, side, forward = false] of [
    [buildMech(), -1], [buildMech(), 1], [buildDinoMech('#8795a3'), -1], [buildDinoMech('#8795a3'), 1],
    [buildDinoMech('#8795a3'), 1, true],
  ]) {
    const rig = new MechRig(model);
    const hips = model.pelvis.position.y;
    rig.collapse(1, side, forward);
    assert.ok(model.pelvis.position.y < hips * (model.dino ? 0.7 : 0.6));
    if (forward) model.root.rotation.x = 0.95;
    else model.root.rotation.z = -side * Math.PI / 2;
    model.root.position.y = 22;
    const floor = rig.wreckFloor();
    assert.ok(floor < 22);
    model.root.position.y += 22 - floor;
    assert.ok(Math.abs(rig.wreckFloor() - 22) < 1e-8);
    if (model.dino) {
      const chin = visibleBodyBounds(model.dino.head).min.y - 22;
      assert.ok(chin >= -1e-6 && chin < 0.8, `T-rex head stopped ${chin} m above the ground`);
      for (const { foot } of model.legs) {
        const gap = visibleBodyBounds(foot).min.y - 22;
        assert.ok(Math.abs(gap) < 0.1, `T-rex fall (side ${side}, forward ${forward}) left a foot ${gap} m above ground`);
      }
    }
  }
});

test('spiders and lizards lower their belly and spread relaxed feet while staying upright', () => {
  for (const model of [buildSpider('#a44a38'), buildLizard('#8795a3')]) {
    const rig = new SpiderRig(model);
    const standing = model.hull.position.y;
    rig.collapseBelly(0);
    assert.equal(model.hull.position.y, standing);
    rig.collapseBelly(0.5);
    assert.ok(model.hull.position.y < standing);
    rig.collapseBelly(1);
    assert.ok(model.hull.position.y < standing - 0.45);
    const normal = new THREE.Vector3(0, 1, 0).applyQuaternion(model.hull.quaternion);
    assert.ok(normal.y > 0.99);
    model.root.position.y = 25;
    model.root.position.y += 25 - rig.wreckFloor();
    assert.ok(Math.abs(rig.wreckFloor() - 25) < 1e-8);
  }
});

test('a laser hit lowers the spider HP and flashes its armour before restoring it', (t) => {
  const savedDocument = globalThis.document;
  globalThis.document = { createElement: () => ({ getContext: () => ({
    createRadialGradient: () => ({ addColorStop() {} }), fillRect() {},
    beginPath() {}, moveTo() {}, lineTo() {}, closePath() {}, fill() {}, save() {}, restore() {}, clip() {},
  }) }) };
  let now = 1000, layer;
  t.mock.method(performance, 'now', () => now);
  try {
    const here = [0, 0], position = offsetPosition(here, 0, 24);
    const mech = cars.find(car => car.id === MECH_ID), spider = cars.find(car => car.id === SPIDER_ID);
    layer = vehicleLayer(mech, new VehicleController(here, 0), () => 0, () => 0, () => 0, () => {});
    layer.fuse();
    layer.onAdd({
      groundAt: () => 0, waterLevelAt: () => null, surfaceAt: () => 'paved', triggerRepaint() {}, prepareObject() {}, shadowSun: () => ({ dir: [0, 1, 0], share: 0 }), castMovingShadow: () => 0, sightRange: () => 2000, world: { roofAt: () => null, scorchTrees() {}, raycastBuildings: () => null },
      getCenter: () => ({ lng: 0, lat: 0 }), getPitch: () => 40, getBearing: () => 0, getZoom: () => 19,
      viewSize: () => ({ height: 800 }),
    });
    layer.setMechLoadout({ arms: 'laser' });
    const target = { id: 'enemy-spider', position, heading: 0, car: spider, driver: 'Spider', city: { altitude: 0, pitch: 0 } };
    layer.setExtraTargets([target]);
    // the spider's armour: the first mesh of its hull (the hull carries its eye beams)
    let hull;
    layer.scene.traverse(node => { if (node.name === 'spider-eye-headlight') hull = node.parent; });
    const armour = hull.children.find(mesh => mesh.material instanceof THREE.MeshStandardMaterial).material;
    const intensity = armour.emissiveIntensity;
    const render = () => layer.render(null, { defaultProjectionData: { mainMatrix: new THREE.Matrix4().toArray() } });
    render();
    const before = layer.targetHp(target.id);
    layer.setAim({ ground: position, altitude: 3.3, screen: [0, 0], air: true });
    layer.setFiring(true);
    now += 80;
    render();
    assert.ok(layer.targetHp(target.id) < before);
    assert.ok(armour.emissive.equals(new THREE.Color('#ff160b')));
    layer.setFiring(false);
    now += 190;
    render();
    assert.equal(armour.emissive.getHex(), 0);
    assert.equal(armour.emissiveIntensity, intensity);
    layer.setTargetHp(target.id, layer.targetHp(target.id) - 30, false);
    render();
    assert.ok(armour.emissive.equals(new THREE.Color('#ff160b')));
  } finally {
    layer?.onRemove();
    if (savedDocument === undefined) delete globalThis.document;
    else globalThis.document = savedDocument;
  }
});

test('a hit flash lets go of the walker after the night finish swaps in', (t) => {
  const savedDocument = globalThis.document;
  globalThis.document = { createElement: () => ({ getContext: () => ({
    createRadialGradient: () => ({ addColorStop() {} }), fillRect() {},
    beginPath() {}, moveTo() {}, lineTo() {}, closePath() {}, fill() {}, save() {}, restore() {}, clip() {},
  }) }) };
  let now = 1000, layer;
  t.mock.method(performance, 'now', () => now);
  const red = () => {
    const names = [];
    layer.scene.traverse(node => {
      if (!node.isMesh) return;
      for (const material of [node.material].flat()) {
        if (material.emissive?.getHex?.() === 0xff160b) names.push(node.name || node.parent?.name || material.type);
      }
    });
    return names;
  };
  try {
    const here = [0, 0];
    const mech = cars.find(car => car.id === MECH_ID);
    layer = vehicleLayer(mech, new VehicleController(here, 0), () => 0, () => 0, () => 0, () => {});
    layer.fuse();
    layer.onAdd({
      groundAt: () => 0, waterLevelAt: () => null, surfaceAt: () => 'paved', triggerRepaint() {}, prepareObject() {}, shadowSun: () => ({ dir: [0, 1, 0], share: 0 }), castMovingShadow: () => 0, sightRange: () => 2000, world: { roofAt: () => null, scorchTrees() {}, raycastBuildings: () => null },
      getCenter: () => ({ lng: 0, lat: 0 }), getPitch: () => 40, getBearing: () => 0, getZoom: () => 19,
      viewSize: () => ({ height: 800 }),
    });
    const render = () => layer.render(null, { defaultProjectionData: { mainMatrix: new THREE.Matrix4().toArray() } });
    layer.setHeadlights(0);
    render();
    layer.flashPlayer(400);
    render();
    assert.ok(red().length > 0);
    // night steel arrives while the body is still red: the new finish shares that colour
    layer.setHeadlights(1);
    render();
    assert.ok(red().length > 0);
    now += 500;
    render();
    assert.deepEqual(red(), []);
    // refitting the lasers after dark leaves daytime barrels beside the night joints
    layer.setMechLoadout({ arms: 'flame' });
    layer.setMechLoadout({ arms: 'laser' });
    layer.flashPlayer(400);
    render();
    assert.ok(red().length > 0);
    now += 500;
    render();
    assert.deepEqual(red(), []);
  } finally {
    layer?.onRemove();
    if (savedDocument === undefined) delete globalThis.document;
    else globalThis.document = savedDocument;
  }
});

test('a fire engine keeps spraying water and only extinguishes the window once the stream reaches it', (t) => {
  const savedDocument = globalThis.document;
  globalThis.document = { createElement: () => ({ getContext: () => ({
    createRadialGradient: () => ({ addColorStop() {} }), fillRect() {},
    beginPath() {}, moveTo() {}, lineTo() {}, closePath() {}, fill() {}, save() {}, restore() {}, clip() {},
  }) }) };
  let now = 1000, blocked = true, layer;
  t.mock.method(performance, 'now', () => now);
  try {
    const here = [0, 0], position = offsetPosition(here, 0, 38), barrier = offsetPosition(here, 0, 12);
    const pane = { at: position, altitude: 6, oe: 0, on: -1 };
    const car = cars.find(entry => entry.id === MECH_ID);
    layer = vehicleLayer(car, new VehicleController(here, 0), () => 0, () => 0, () => 0, () => {});
    layer.fuse();
    layer.onAdd({
      groundAt: () => 0, waterLevelAt: () => null, wetAt: () => false, surfaceAt: () => 'paved', triggerRepaint() {}, prepareObject() {}, setFirePanes() {},
      shadowSun: () => ({ dir: [0, 1, 0], share: 0 }), castMovingShadow: () => 0, sightRange: () => 2000, world: { roofAt: () => null, scorchTrees() {}, raycastBuildings: () => null },
      fireFacadesNear: () => ({ middle: position, crest: 20, top: 28, panes: [pane] }),
      raycastBuildings: (from, _fromAltitude, to) => blocked && from[1] < barrier[1] && to[1] >= barrier[1]
        ? { point: barrier, altitude: 4 } : null,
    });
    layer.strikeUfo(position, 0, 7, 9, true);
    const burning = layer.playerFireIncidents()[0];
    assert.ok(burning);
    const render = () => layer.render(null, { defaultProjectionData: { mainMatrix: new THREE.Matrix4().toArray() } });
    assert.equal(layer.sprayFire(here, burning, now), false);
    now += 80;
    render();
    assert.ok(layer.scene.children.some(mesh => mesh.visible && mesh.geometry?.getAttribute('aRibbon') && mesh.geometry.drawRange.count > 0),
      'a blocked shot still has a visible water stream');
    now += 2000;
    render();
    assert.equal(layer.playerFireIncidents().length, 1);
    blocked = false;
    assert.equal(layer.sprayFire(here, burning, now), true);
    for (let frame = 0; frame < 20; frame++) { now += 100; render(); }
    assert.equal(layer.playerFireIncidents().length, 1);
    for (let frame = 0; frame < 6; frame++) { now += 100; render(); }
    assert.equal(layer.playerFireIncidents().length, 0);
  } finally {
    layer?.onRemove();
    if (savedDocument === undefined) delete globalThis.document;
    else globalThis.document = savedDocument;
  }
});

test('the worm loses its ground shadow while burrowed and regains it on the surface', (t) => {
  const savedDocument = globalThis.document;
  globalThis.document = { createElement: () => ({ getContext: () => ({
    createRadialGradient: () => ({ addColorStop() {} }), fillRect() {},
    beginPath() {}, moveTo() {}, lineTo() {}, closePath() {}, fill() {}, save() {}, restore() {}, clip() {},
  }) }) };
  let now = 1000, layer;
  t.mock.method(performance, 'now', () => now);
  try {
    const here = [0, 0], position = offsetPosition(here, 0, 120);
    const car = cars.find(car => car.id === MECH_ID), worm = cars.find(car => car.id === WORM_ID);
    layer = vehicleLayer(car, new VehicleController(here, 0), () => 0, () => 0, () => 0, () => {});
    layer.fuse();
    layer.onAdd({ groundAt: () => 0, waterLevelAt: () => null, surfaceAt: () => 'paved', wetAt: () => false, triggerRepaint() {}, prepareObject() {}, shadowSun: () => ({ dir: [0, 1, 0], share: 0 }), castMovingShadow: () => 0, sightRange: () => 2000,
      world: { raycastBuildings: () => null } });
    const sceneObjects = new Set(layer.scene.children);
    const setWorm = (under, seq) => layer.setExtraTargets([{ id: 'enemy-worm', position, heading: 0, car: worm, driver: 'Worm',
      city: { altitude: 0, pitch: 0, worm: { under, seq, peek: 0, peekSeq: 0 } } }]);
    const render = () => layer.render(null, { defaultProjectionData: { mainMatrix: new THREE.Matrix4().toArray() } });

    setWorm(false, 0);
    const shadow = layer.scene.children.find(object => !sceneObjects.has(object) && object.isMesh && object.renderOrder === 1);
    assert.ok(shadow);
    render();
    now += 1000;
    render();
    assert.equal(shadow.visible, true);
    setWorm(true, 1);
    render();
    assert.equal(shadow.visible, false);
    setWorm(false, 2);
    render();
    assert.equal(shadow.visible, true);
  } finally {
    layer?.onRemove();
    if (savedDocument === undefined) delete globalThis.document;
    else globalThis.document = savedDocument;
  }
});

test('an enemy worm crater opens on the ground where its body breaks through, once it has got there', () => {
  const savedDocument = globalThis.document;
  globalThis.document = { createElement: () => ({ getContext: () => ({
    createRadialGradient: () => ({ addColorStop() {} }), fillRect() {},
    beginPath() {}, moveTo() {}, lineTo() {}, closePath() {}, fill() {}, save() {}, restore() {}, clip() {},
  }) }) };
  let layer;
  try {
    const here = [0, 0];
    let position = offsetPosition(here, 0, 120);
    const car = cars.find(car => car.id === MECH_ID), worm = cars.find(car => car.id === WORM_ID);
    layer = vehicleLayer(car, new VehicleController(here, 0), () => 50, () => 0, () => 0, () => {});
    layer.fuse();
    layer.onAdd({ isDeckAt: () => false, groundAt: () => 0, waterLevelAt: () => null, surfaceAt: () => 'dirt', wetAt: () => false, triggerRepaint() {}, prepareObject() {}, shadowSun: () => ({ dir: [0, 1, 0], share: 0 }), castMovingShadow: () => 0,
      sightRange: () => 2000, world: { raycastBuildings: () => null } });
    const render = () => layer.render(null, { defaultProjectionData: { mainMatrix: new THREE.Matrix4().toArray() } });
    const setWorm = (under, seq) => layer.setExtraTargets([{ id: 'enemy-worm', position, heading: 0, car: worm, driver: 'Worm',
      city: { altitude: 0, pitch: 0, worm: { under, seq, peek: 0, peekSeq: 0 } } }]);
    setWorm(false, 0);
    render();
    const beforeBurrow = new Set(layer.scene.children);

    const crater = () => layer.scene.children.find(object => !beforeBurrow.has(object) && object.isGroup
      && object.children.some(part => part.geometry?.type === 'CircleGeometry'));
    // it goes under where it lies: the body is still on the ground there, no hole yet
    setWorm(true, 1);
    render();
    assert.equal(crater(), undefined);
    // crawling on, its head sinks: the hole opens where the body goes through the ground, ~18 m on
    for (let metre = 1; metre <= 30 && !crater(); metre++) {
      position = offsetPosition(here, 0, 120 + metre);
      setWorm(true, 1);
      render();
    }
    assert.ok(crater()?.visible);
    const at = crater().position;
    assert.ok(Math.abs(at.x) < 0.1 && Math.abs(at.y + 50) < 0.1 && at.z > 135 && at.z < 140, `hole at ${at.x} ${at.y} ${at.z}`);
    const local = crater();
    const snapshot = [{ id: 8, position, altitude: 0 }];
    let active;
    layer.onTrackHoles = holes => { active = holes; };
    layer.setSharedCraters(snapshot);
    assert.deepEqual(active, []);
    assert.ok(!local.parent && crater() && crater() !== local);
    const remote = crater();
    layer.setSharedCraters(snapshot.slice());
    assert.equal(crater(), remote);
    layer.setSharedCraters(null);
    assert.equal(crater(), undefined);
  } finally {
    layer?.onRemove();
    if (savedDocument === undefined) delete globalThis.document;
    else globalThis.document = savedDocument;
  }
});

test('a destroyed dinosaur stays on its roof after the fight, and the invasion saucer ends with three waves', (t) => {
  const savedDocument = globalThis.document;
  globalThis.document = { createElement: () => ({ getContext: () => ({
    createRadialGradient: () => ({ addColorStop() {} }), fillRect() {},
    beginPath() {}, moveTo() {}, lineTo() {}, closePath() {}, fill() {}, save() {}, restore() {}, clip() {},
  }) }) };
  let now = 1000, carAltitude = 0, layer;
  t.mock.method(performance, 'now', () => now);
  try {
    const here = [0, 0], position = offsetPosition(here, 0, 120);
    const mech = cars.find(car => car.id === MECH_ID), dino = cars.find(car => car.id === DINO_ID);
    const vehicle = new VehicleController(here, 0);
    layer = vehicleLayer(mech, vehicle, () => carAltitude, () => 0, () => 0, () => {});
    layer.fuse();
    layer.onAdd({ groundAt: () => 0, waterLevelAt: () => null, surfaceAt: () => 'paved', triggerRepaint() {}, prepareObject() {}, shadowSun: () => ({ dir: [0, 1, 0], share: 0 }), castMovingShadow: () => 0, sightRange: () => 2000, world: { raycastBuildings: () => null } });
    const render = () => layer.render(null, { defaultProjectionData: { mainMatrix: new THREE.Matrix4().toArray() } });
    // in the game the layer's scene sits inside the map's, lifted to the car's height: the wreck
    // must still lie on its roof, not that far below it
    const LIFT = 300, outer = new THREE.Scene();
    outer.position.y = LIFT;
    outer.add(layer.scene);
    layer.setRoofs(() => 24);
    layer.setTargets([{ id: 'enemy-dino', position, heading: 0, car: dino, driver: 'Dino', speed: 14,
      battle: { team: 'red', altitude: 24, aim: null } }]);
    layer.setTargetHp('enemy-dino', 0);
    assert.equal(layer.targetHp('enemy-dino'), 0);
    const waist = layer.scene.getObjectByName('dino-waist');
    let wreck = waist;
    while (wreck.parent !== layer.scene) wreck = wreck.parent;
    layer.setTargets([]);
    layer.setExtraTargets([]);
    assert.equal(wreck.parent, layer.scene);
    const hip = wreck.getObjectByName('mech-chassis');
    let lowestHip = Infinity, biggestRebound = 0;
    const hipTrack = [];
    for (let frame = 0; frame < 50; frame++, now += 40) {
      render();
      const height = hip.getWorldPosition(new THREE.Vector3()).y;
      if (frame % 5 === 0) hipTrack.push(height.toFixed(1));
      lowestHip = Math.min(lowestHip, height);
      biggestRebound = Math.max(biggestRebound, height - lowestHip);
    }
    // on cotton legs: it slumps forward onto its chest, not over onto its back
    assert.ok(wreck.rotation.x > 0.6 && Math.abs(wreck.rotation.z) < 0.01);
    assert.ok(biggestRebound < 0.5, `hip rose ${biggestRebound} m after dropping: ${hipTrack.join(', ')}`);
    for (let frame = 0; frame < 22; frame++, now += 150) render();
    let charred = false;
    wreck.traverse(part => {
      if (part.material instanceof THREE.MeshPhongMaterial && part.material.color.r === 0.12) charred = true;
    });
    assert.ok(charred);
    assert.ok(Math.abs(visibleBodyBounds(wreck).min.y - LIFT - 24) < 0.1, `floor at ${visibleBodyBounds(wreck).min.y - LIFT}`);
    now += 16000;
    layer.setExtraTargets([]);
    assert.equal(wreck.parent, layer.scene);
    layer.setTargets([{ id: 'ufo', position, heading: 0, car: mech, driver: 'UFO',
      ufo: { position, altitude: 74, ground: 0, phase: 'beam', lightning: [] } }]);
    let blasts = 0;
    layer.onShot = (kind, point) => { if (kind === 'rocket' && metersBetween(point, position) < 60) blasts++; };
    layer.setTargetHp('ufo', 0);
    render();
    assert.equal(blasts, 1);
    now += 640;
    render();
    const hull = layer.scene.children.find(node => node.position.y === 74
      && node.children.some(child => Math.hypot(child.rotation.x, child.rotation.z) > 0.1));
    assert.ok(hull, 'the wreck tilts while staying at its flight altitude');
    now += 1020;
    render();
    assert.equal(blasts, 6);
    assert.equal(layer.scene.children.filter(node => node.material?.uniforms?.strength && node.geometry?.type === 'SphereGeometry').length, 3);

    layer.setCar(dino);
    carAltitude = 24;
    vehicle.strafe = -8;
    layer.explodePlayer();
    layer.setCar(mech);
    carAltitude = 0;
    layer.setExtraTargets([]);
    const side = layer.scene.children.find(root => root !== wreck && root.getObjectByName('dino-waist'));
    assert.ok(side);
    const sideHip = side.getObjectByName('mech-chassis');
    let low = Infinity, rise = 0, reboundAt = 0;
    for (let frame = 0; frame < 50; frame++, now += 40) {
      render();
      const height = sideHip.getWorldPosition(new THREE.Vector3()).y;
      low = Math.min(low, height);
      if (height - low > rise) { rise = height - low; reboundAt = frame * 40; }
    }
    assert.ok(side.rotation.z < -0.45 && Math.abs(side.rotation.x) < 0.2);
    assert.ok(rise < 0.5, `sideways collapse bounced by ${rise} m at ${reboundAt} ms`);
  } finally {
    layer?.onRemove();
    if (savedDocument === undefined) delete globalThis.document;
    else globalThis.document = savedDocument;
  }
});

function fallScene(t, prepareObject = () => {}, map = {}, player = {}) {
  const savedDocument = globalThis.document;
  globalThis.document = { createElement: () => ({ getContext: () => ({
    createRadialGradient: () => ({ addColorStop() {} }), fillRect() {},
    beginPath() {}, moveTo() {}, lineTo() {}, closePath() {}, fill() {}, save() {}, restore() {}, clip() {},
  }) }) };
  t.after(() => {
    if (savedDocument === undefined) delete globalThis.document;
    else globalThis.document = savedDocument;
  });
  let now = 1000;
  t.mock.method(performance, 'now', () => now);
  const here = [0, 0];
  const vehicle = new VehicleController(here, 0);
  const layer = vehicleLayer(cars.find(car => car.id === (player.id ?? MECH_ID)), vehicle, () => player.altitude ?? 0, () => player.pitch ?? 0, () => player.roll ?? 0, () => {},
    player.resolveShot, undefined, player.resolveTrain, player.spiderMotion, ...Array(6), player.hunterMotion);
  t.after(() => layer.onRemove());
  layer.fuse();
  const stage = { groundAt: () => 0, waterLevelAt: () => null, pavedAt: () => true, surfaceAt: () => 'paved', triggerRepaint() {}, prepareObject, prepareTrafficBuffers() {}, ...map, shadowSun: () => ({ dir: [0, 1, 0], share: 0 }),
    getCenter: () => ({ lng: 0, lat: 0 }), getPitch: () => 40, getBearing: () => 0, getZoom: () => 19,
    project: map.project ?? (() => ({ x: -1, y: -1 })), viewSize: () => ({ width: 800, height: 600 }),
    castMovingShadow: () => 0, sightRange: () => 2000, world: { raycastBuildings: () => null, roofAt: () => null, scorchTrees() {}, ...map.world } };
  layer.onAdd(stage);
  const render = (ms = 0) => {
    now += ms;
    layer.render(null, { defaultProjectionData: { mainMatrix: new THREE.Matrix4().toArray() } });
  };
  return { here, layer, render, vehicle, stage };
}

test('traffic tyres follow a sloped deck in both directions, including parked cars', async t => {
  const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
  const { wheelSpots } = await import('../src/rendering/vehicleLayer/wheel/carWheels.ts');
  globalThis.self = globalThis;
  globalThis.createImageBitmap = async () => ({ width: 1, height: 1 });
  t.after(() => { delete globalThis.self; delete globalThis.createImageBitmap; });
  t.mock.method(GLTFLoader.prototype, 'loadAsync', function (url) {
    const data = readFileSync(new URL('../public' + url.slice(url.indexOf('/models/')), import.meta.url));
    return this.parseAsync(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength), '');
  });
  const car = cars.find(c => c.path.endsWith('/chevy-taxi.glb'));
  await loadCar(car, true);
  const position = offsetPosition([0, 0], 0, 12);
  const deck = (east, north) => 8 - 0.2 * north + 0.08 * east;
  const { layer, render } = fallScene(t, undefined, { exaggeration: 1, groundAt(p, hint) {
    const { east, north } = eastNorth(position, p);
    return hint > 6 ? deck(east, north) : 0;
  } });
  for (const heading of [0, Math.PI, 1.2]) {
    layer.setTargets([{ id: 'taxi', car, driver: '', position, heading, roadAltitude: 8,
      speed: heading ? 0 : 12, parked: !!heading }]);
    await new Promise(resolve => setImmediate(resolve));
    render(20);
    await new Promise(resolve => setImmediate(resolve));
    render(20);
    const root = layer.scene.children.find(group => group.children[0]?.userData.roadModel === car.path);
    const tyres = wheelSpots(root);
    assert.equal(tyres.length, 4);
    for (const tyre of tyres) {
      const p = new THREE.Vector3(tyre.x, 0, tyre.z).applyQuaternion(root.quaternion);
      const gap = root.position.y + p.y - deck(-p.x, p.z);
      assert.ok(Math.abs(gap) < 0.001, 'axle ' + tyre.axle + ' at heading ' + heading + ' gap ' + gap);
    }
  }
});

test('the ground under a standing car is looked up again only when the car moves or the ground changes', async t => {
  const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
  globalThis.self = globalThis;
  globalThis.createImageBitmap = async () => ({ width: 1, height: 1 });
  t.after(() => { delete globalThis.self; delete globalThis.createImageBitmap; });
  t.mock.method(GLTFLoader.prototype, 'loadAsync', function (url) {
    const data = readFileSync(new URL('../public' + url.slice(url.indexOf('/models/')), import.meta.url));
    return this.parseAsync(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength), '');
  });
  const car = cars.find(c => c.path.endsWith('/chevy-taxi.glb'));
  await loadCar(car, true);
  const position = offsetPosition([0, 0], 0, 12);
  let looks = 0, floor = 2, slope = 0;
  const { layer, render, stage } = fallScene(t, undefined, { exaggeration: 1, groundRevision: 7, groundAt(p) {
    const { east, north } = eastNorth(position, p);
    if (Math.hypot(east, north) < 6) looks++;
    return floor + slope * north;
  } });
  const place = (at, heading) => layer.setTargets([{ id: 'taxi', car, driver: '', position: at, heading, speed: 0, parked: true }]);
  const frame = () => { looks = 0; render(20); return looks; };
  place(position, 0);
  await new Promise(resolve => setImmediate(resolve));
  for (let i = 0; i < 100; i++) frame();
  const root = layer.scene.children.find(group => group.children[0]?.userData.roadModel === car.path);
  assert.ok(Math.abs(root.position.y - 2) < 0.01, 'it stands on the ground: ' + root.position.y);
  assert.equal(frame(), 0, 'standing still it asks for nothing');

  place(position, 0.4);
  assert.ok(frame() >= 4, 'turned: its wheels are elsewhere');
  assert.equal(frame(), 0);

  // the road under it breaks: down it goes, and lies as the ground does there
  floor = 1; slope = 0.1;
  assert.equal(frame(), 0, 'nobody told of it yet');
  stage.groundRevision++;
  for (let i = 0; i < 100; i++) frame();
  assert.ok(Math.abs(root.position.y - 1) < 0.01, 'it fell to the new ground: ' + root.position.y);
  assert.ok(root.rotation.x < -0.05, 'nose up with the new slope: ' + root.rotation.x);
  assert.equal(frame(), 0);
});

test('player tyres stay on a continuous grade at speed and still leave a drop', () => {
  const origin = [-8, 40];
  for (const grade of [-0.2, 0.2]) for (const speed of [4, 16, 30]) {
    const vehicle = new VehicleController(origin, 0);
    vehicle.speed = speed;
    const surface = north => 20 + grade * Math.max(0, north);
    const game = {
      vehicle, renderVehicle: vehicle, car: cars.find(c => c.id === '10'), altitude: 20,
      modelPitch: 0, modelRoll: 0, settings: { terrain: true }, hauler: {}, isMech: () => false,
      water: { covers: () => false }, collisions: { supportAt: () => null },
      map: { groundAt: p => surface(eastNorth(origin, p).north) },
      combatLayer: { playerAxles: { front: 1.5, rear: 1.1, track: 0.8 } },
    };
    const ground = new Ground(game);
    for (let frame = 0; frame < 180; frame++) {
      const north = speed * frame / 60 - 4;
      vehicle.position = offsetPosition(origin, 0, north);
      ground.plantWheels(1 / 60, frame * 1000 / 60);
      assert.equal(ground.airborne, false);
      for (const along of [1.5, -1.1]) {
        const gap = game.altitude + along * Math.sin(game.modelPitch) - surface(north + along * Math.cos(game.modelPitch));
        assert.ok(gap > -0.01, 'wheel sunk by ' + -gap);
        if (north > 3) assert.ok(Math.abs(gap) < 0.001, 'wheel floating by ' + gap);
      }
    }
    game.map.groundAt = () => game.altitude - 5;
    ground.plantWheels(1 / 60, 3000);
    assert.equal(ground.airborne, true);
  }
});

test('a bus clears both axles as it lands on a downhill road or a flat runout', () => {
  for (const grade of [-0.25, 0]) {
    const vehicle = new VehicleController([0, 0], 0);
    vehicle.speed = 25;
    const game = {
      vehicle, renderVehicle: vehicle, car: cars.find(c => c.id === '19'), altitude: 0.4,
      modelPitch: grade ? 0 : -0.3, modelRoll: 0, settings: { terrain: true }, hauler: {},
      water: { covers: () => false }, collisions: { supportAt: () => null }, audio: { land() {} },
      map: { groundAt: p => grade * eastNorth(vehicle.position, p).north }, isMech: () => false,
      combatLayer: { playerAxles: { front: 4.3, rear: 2.54, track: 1.08 } },
    };
    const ground = new Ground(game);
    ground.airborne = true;
    ground.climb = -8;
    for (let frame = 0; frame < 5; frame++) {
      ground.plantWheels(1 / 60, frame * 1000 / 60);
      if (!frame) assert.ok(ground.airborne);
      for (const along of [4.3, -2.54]) {
        const gap = game.altitude + along * (Math.sin(game.modelPitch) - grade * Math.cos(game.modelPitch));
        assert.ok(gap > -0.001);
      }
    }
    assert.equal(ground.airborne, false);
  }
});

test('an arena mech can raise the player shield before a rocket, block lasers, then take damage again', t => {
  const { here, layer, render } = fallScene(t);
  const car = cars.find(c => c.id === MECH_ID);
  const position = offsetPosition(here, 0, 110);
  const enemy = { id: 'arena-0', driver: '', car, position, heading: Math.PI, hostile: true, roadAltitude: 0 };
  layer.setTargets([enemy]);
  layer.setAim({ ground: position, altitude: 4.1, screen: [400, 300], air: true });
  const hits = [], effects = [];
  layer.onTargetHit = id => hits.push(id);
  layer.onWorldEffect = effect => effects.push(effect);
  render();
  t.mock.method(Math, 'random', () => 0.45); // will react to rockets, not to ordinary hits
  assert.ok(layer.fireRockets());
  const blast = () => effects.find(effect => effect.kind === 'blast');
  for (let i = 0; i < 150 && !layer.targetShield(enemy.id); ++i) render(20);
  assert.ok(layer.targetShield(enemy.id));
  assert.equal(blast(), undefined);
  for (let i = 0; i < 70 && !blast(); ++i) render(20);
  assert.equal(blast()?.on, 'car');
  const distance = (at, up) => Math.hypot(metersBetween(position, at), up - 4.1);
  assert.ok(Math.abs(distance(blast().at, blast().altitude) - 5.4) < 0.01);
  const bubble = layer.scene.getObjectsByProperty('isMesh', true).find(mesh =>
    mesh.visible && mesh.material.customProgramCacheKey?.() === 'shield-guard');
  assert.ok(bubble && bubble.scale.x > 5.4, 'the same blue bubble flares on the impact');
  assert.ok(Math.abs(layer.walkerAim(here, 4.1, { e: 0, n: 1, u: 0 }, 200) - 104.6) < 0.01);
  layer.setFiring(true);
  render(200);
  const laser = effects.find(effect => effect.kind === 'trace');
  assert.ok(laser && Math.abs(distance(laser.end, laser.endAltitude) - 5.4) < 0.01);
  assert.equal(layer.targetHp(enemy.id), car.maxHp);
  assert.deepEqual(hits, []);
  render(2100);
  assert.equal(layer.targetShield(enemy.id), false);
  assert.ok(layer.targetHp(enemy.id) < car.maxHp);
  assert.ok(hits.includes(enemy.id));
  layer.setFiring(false);
  for (let i = 0; i < 4; ++i) render(50);
  assert.equal(bubble.visible, false);
  render(7000);
  assert.ok(layer.fireRockets());
  for (let i = 0; i < 150 && !layer.targetShield(enemy.id); ++i) render(20);
  assert.ok(layer.targetShield(enemy.id), 'the mech can defend against another salvo after recharge');
});

test('only hostile mechs in combat can shield, with a pause between decisions and a cost for absorbed hits', t => {
  const { here, layer, render } = fallScene(t);
  const car = cars.find(c => c.id === MECH_ID);
  const foe = { id: 'enemy', car, driver: '', position: offsetPosition(here, 0, 50), heading: 0,
    battle: { team: 'red', altitude: 0, aim: null } };
  const others = [
    { ...foe, id: 'ally', battle: { ...foe.battle, team: 'blue' } },
    { ...foe, id: 'neutral', battle: undefined },
    { ...foe, id: 'tank', car: cars.find(c => c.id === TANK_ID) },
    { ...foe, id: 'arriving', city: { altitude: 0, pitch: 0, arrival: 0.5 } },
  ];
  layer.setTargets([foe, ...others]);
  render();
  let roll = 0.95;
  t.mock.method(Math, 'random', () => roll);
  assert.equal(layer.damageTarget(foe.id, 60), true);
  roll = 0.1;
  assert.equal(layer.damageTarget(foe.id, 60), true, 'the second arm is part of the same burst');
  for (const other of others) {
    assert.equal(layer.damageTarget(other.id, 60), true);
    assert.equal(layer.targetShield(other.id), false);
  }
  render(1300);
  assert.equal(layer.damageTarget(foe.id, 60, false), false);
  assert.equal(layer.targetShield(foe.id), true);
  assert.equal(layer.damageTarget(foe.id, 2 * car.maxHp), false);
  assert.equal(layer.targetHp(foe.id), car.maxHp - 120);
  render(20);
  assert.equal(layer.targetShield(foe.id), false, 'the shield ran dry');
  assert.equal(layer.damageTarget(foe.id, 60), true);
  layer.setTargets([]);
  layer.setTargets([foe]);
  assert.equal(layer.targetShield(foe.id), false);
  assert.equal(layer.damageTarget(foe.id, 60), false, 'a new opponent starts with its own charge');
});

test('a shared mech shield follows its mission owner and sends absorbed hits back to them', t => {
  const { here, layer, render } = fallScene(t);
  const car = cars.find(c => c.id === MECH_ID);
  const position = offsetPosition(here, 0, 60);
  const id = 'arena-0';
  layer.setTargets([{ id, car, driver: '', heading: Math.PI, position, hostile: true }]);
  render();
  t.mock.method(Math, 'random', () => 0.1);
  layer.damageTarget(id, 50);
  const host = { driving: () => true, vehicle: { position: here }, others: () => [{ id: 'p1', position: here }],
    layer: () => layer, send() {}, extras: () => [] };
  let packet;
  const owner = new SharedTraffic({ ...host, myId: () => 'p2', send: cars => { packet = cars; },
    extras: () => [{ id, car: MECH_ID, p: position, h: Math.PI, s: 0, hp: car.maxHp, team: 'red' }] });
  owner.update(1 / 60, performance.now());
  assert.equal(packet[0].shield, true);
  layer.setTargets([]);
  const guest = new SharedTraffic({ ...host, myId: () => 'p3' });
  const show = cars => {
    guest.receive('p2', cars);
    layer.setExtraTargets(guest.update(1 / 60, performance.now()));
    render(200);
  };
  show(packet);
  const replica = packet[0].id;
  assert.ok(layer.targetShield(replica));
  const hits = [];
  layer.onTargetHit = (id, damage) => hits.push([id, damage]);
  layer.setAim({ ground: position, altitude: 4.1, screen: [400, 300], air: true });
  layer.setFiring(true);
  render(200);
  assert.ok(hits.length && hits.every(([id, damage]) => id === replica && damage > 0));
  show([{ ...packet[0], shield: undefined, hp: car.maxHp - 100 }]);
  assert.equal(layer.targetShield(replica), false, 'a guest cannot roll a new shield');
  assert.equal(layer.targetHp(replica), car.maxHp - 100);
});

test('battle tank fires the cannon repeatedly with RMB held and releases each button independently', t => {
  const { here, layer, render } = fallScene(t);
  const car = cars.find(c => c.id === BATTLE_TANK_ID);
  layer.setCar(car);
  const shots = [];
  layer.onShot = kind => shots.push(kind);
  const el = Object.assign(new EventTarget(), {
    closest: () => null, contains: target => target === el, setPointerCapture() {},
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }),
  });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const win = { setTimeout, clearTimeout };
  for (const [key, value] of Object.entries({ window: win, Node: EventTarget, Element: EventTarget })) {
    const saved = globalThis[key];
    globalThis[key] = value;
    t.after(() => { if (saved === undefined) delete globalThis[key]; else globalThis[key] = saved; });
  }
  const game = Object.assign(Object.create(GameEngine.prototype), {
    driving: true, car, host: el, combatLayer: layer, aimHud() {},
    updateAim() { layer.setAim({ ground: offsetPosition(here, 0, 100), altitude: 5, screen: this.aimScreen, air: true }); },
  });
  // Dispatch both element and window listeners on the same target to simulate bubbling.
  game.bindPointerControls(el, (_, type, listener) => el.addEventListener(type, listener));
  const send = (type, button, buttons) => el.dispatchEvent(Object.assign(new Event(type),
    { pointerType: 'mouse', pointerId: 7, button, buttons, clientX: 400, clientY: 300 }));
  const frame = (ms, ...expected) => {
    t.mock.timers.tick(ms);
    render(ms);
    assert.deepEqual(shots.splice(0), expected);
  };
  send('pointerdown', 2, 2);
  send('mousedown', 2, 2);
  frame(350, 'gun'); // past the minimum burst
  send('pointermove', 0, 3);
  send('mousedown', 0, 3);
  frame(100, 'heavyCannon', 'gun');
  send('pointermove', 0, 2);
  send('mouseup', 0, 2);
  frame(1000, 'gun');
  send('pointermove', 0, 3);
  send('mousedown', 0, 3);
  frame(100, 'heavyCannon', 'gun');
  send('pointermove', 2, 1);
  send('mouseup', 2, 1);
  frame(1000, 'heavyCannon');
  send('pointerup', 0, 0);
  send('mouseup', 0, 0);
  frame(1000);
});

test('a distant battle rig returns on the first frame of a camera turn and stays active out of view', t => {
  const { here, layer, render } = fallScene(t);
  const world = new THREE.Scene();
  world.matrixAutoUpdate = false;
  world.matrixWorldNeedsUpdate = false;
  world.add(layer.scene);
  const before = new Set(layer.scene.children);
  const position = offsetPosition(here, 0, 400);
  const car = cars.find(c => c.id === MECH_ID);
  const unit = { id: 'formation', car, driver: '', heading: 0, position, battle: { team: 'blue', altitude: 0, aim: null } };
  layer.setTargets([unit]);
  render();
  const root = layer.scene.children.find(obj => !before.has(obj) && obj.isGroup);
  const surface = layer.scene.children.find(obj => obj instanceof WalkerSurface);
  assert.ok(surface);
  const inverse = layer.placement.clone().invert();
  const face = x => {
    const offset = new THREE.Matrix4().makeTranslation(x - root.position.x, -root.position.y, -root.position.z);
    layer.render(null, { defaultProjectionData: { mainMatrix: offset.multiply(inverse).toArray() } });
    // The fused renderer skips hidden branches in its normal (unforced) pass.
    world.updateMatrixWorld();
    assert.equal(surface.visible, root.visible);
  };
  face(400);
  assert.equal(root.visible, false);
  assert.ok(layer.isTargetAlive(unit.id));
  face(0);
  assert.equal(root.visible, true);
  face(-10);
  assert.equal(root.visible, true, 'a visible edge must keep the whole rig');
  face(-400);
  assert.equal(root.visible, false);
  layer.updateTargets([{ ...unit, position: offsetPosition(here, 0, 60) }]);
  face(-400);
  assert.equal(root.visible, true, 'nearby rigs can still cast shadows into view');
  const panel = root.getObjectByName('pelvis');
  assert.equal(panel.layers.isEnabled(0), false);
  layer.setTargetHp(unit.id, 0);
  assert.equal(surface.parent, null, 'the grouped surface must leave before the wreck separates');
  assert.equal(panel.layers.isEnabled(0), true);
});

test('battle jets share the solid player finish and night reinforcements have startup programs', async t => {
  const warm = [];
  const { here, layer, render } = fallScene(t, group => warm.push(group));
  const steel = [];
  for (const group of warm) group.traverse(part => {
    if (part.material?.customProgramCacheKey?.().endsWith('|night-steel')) steel.push(part);
  });
  assert.ok(steel.some(m => m.material.map && !m.isInstancedMesh));
  assert.ok(steel.some(m => m.material.map && m.isSkinnedMesh));
  assert.ok(steel.some(m => !m.material.map && !m.isInstancedMesh && m.material.side === THREE.DoubleSide));
  assert.ok(steel.some(m => m.isInstancedMesh && !m.material.map));
  assert.equal(new Set(steel.map(m => m.material.envMap)).size, 1);
  const before = new Set(layer.scene.children);
  const car = cars.find(c => c.id === FIGHTER_ID);
  layer.setTargets([{ id: 'formation', car, driver: '', heading: 0, position: offsetPosition(here, 0, 350),
    fighter: { altitude: 100, pitch: 0, roll: 0 }, battle: { team: 'blue', altitude: 100, aim: null } }]);
  await new Promise(resolve => setImmediate(resolve));
  render();
  const jet = layer.scene.children.find(obj => !before.has(obj) && obj.isGroup);
  let parts = 0;
  jet.traverseVisible(mesh => {
    if (!mesh.isMesh || mesh.material.transparent) return;
    parts++;
    assert.equal(mesh.material.alphaHash, false);
    assert.equal(mesh.material.opacity, 1);
  });
  assert.ok(parts > 5);
});

test('the portal and dragon prepare before opening and keep one cut through touchdown', t => {
  const warm = [];
  const { here, layer, render } = fallScene(t, group => warm.push(group));
  const position = offsetPosition(here, 0, 420);
  const city = { pitch: 0, altitude: 500, arrival: 0, portal: { position, altitude: 450 } };
  const target = { id: 'dragon', car: cars.find(c => c.id === DRAGON_ID), driver: '', heading: Math.PI, position, city };
  layer.setTargets([target]);
  render();
  const gate = warm.find(group => group.releaseDragon);
  const body = warm.find(group => group.getObjectByName('dragon-chest'));
  assert.equal(gate.visible, false);
  assert.equal(body.visible, false);
  const planes = new Set();
  const keys = new Map();
  body.traverse(mesh => {
    if (!mesh.isMesh || keys.has(mesh.material)) return;
    const mat = mesh.material;
    const shader = { ...(mat.isMeshPhongMaterial ? THREE.ShaderLib.phong : THREE.ShaderLib.basic), uniforms: {} };
    mat.onBeforeCompile(shader);
    assert.match(shader.vertexShader, /dot\(uPortalPlane/);
    assert.match(shader.fragmentShader, /vPortalDistance < 0\.0/);
    planes.add(shader.uniforms.uPortalPlane.value);
    keys.set(mat, mat.customProgramCacheKey());
  });
  assert.ok(keys.size > 2);
  assert.equal(planes.size, 1);
  const [cut] = planes;
  const placement = layer.scene.matrixWorld.makeTranslation(80, 14, -63).multiply(new THREE.Matrix4().makeRotationY(0.7));
  city.arrival = 0.6;
  layer.updateTargets([target]);
  render(50);
  assert.ok(body.visible && gate.visible);
  const atGate = gate.position.clone().applyMatrix4(placement);
  const viewer = new THREE.Vector3().applyMatrix4(placement);
  const distance = p => cut.dot(new THREE.Vector4(p.x, p.y, p.z, 1));
  assert.ok(Math.abs(distance(atGate)) < 1e-6);
  assert.ok(distance(viewer) > 0);
  assert.ok(distance(atGate.multiplyScalar(2).sub(viewer)) < 0);
  city.arrival = DRAGON_LANDS;
  city.altitude = 0;
  layer.updateTargets([target]);
  render(50);
  assert.equal(gate.parent, null);
  assert.deepEqual(cut.toArray(), [0,0,0,1]);
  for (const [mat, key] of keys) assert.equal(mat.customProgramCacheKey(), key);
});

test('the boss speaks once during descent and roars on landing, including after a missed voice cue', async t => {
  const { DRAGON_ARRIVAL_MS, DRAGON_ARRIVAL_STEPS } = await import('../src/game/mech/MechSpec.ts');
  const { here, layer, render } = fallScene(t);
  const position = offsetPosition(here, 0, 420);
  const sounds = [];
  layer.onDragonArrival = at => { assert.deepEqual(at, position); sounds.push('voice'); };
  layer.onShot = kind => { if (kind === 'dragonRearRoar') sounds.push('roar'); };
  for (const late of [false, true]) {
    const city = { pitch: 0, altitude: 100, arrival: 0, portal: { position, altitude: 450 } };
    const target = { id: late ? 'late' : 'first', car: cars.find(c => c.id === DRAGON_ID), driver: '', heading: Math.PI, position, city };
    layer.setTargets([target]);
    sounds.length = 0;
    const approach = ms => {
      city.arrival = (DRAGON_ARRIVAL_STEPS.lands - ms) / DRAGON_ARRIVAL_MS;
      layer.updateTargets([target]);
      render(50);
    };
    approach(4000);
    assert.deepEqual(sounds, []);
    if (!late) {
      approach(2950);
      approach(2850);
      assert.deepEqual(sounds, ['voice']);
    }
    approach(100);
    city.altitude = 0;
    approach(0);
    approach(0);
    assert.deepEqual(sounds, late ? ['roar'] : ['voice', 'roar']);
  }
});

test('shots pass through a descending dragon without damage or a red flash until its health bar appears', t => {
  const { here, layer, render } = fallScene(t);
  const car = cars.find(c => c.id === DRAGON_ID);
  const position = offsetPosition(here, 0, 220);
  const city = { pitch: 0, altitude: 0, arrival: DRAGON_LANDS - 0.001, portal: { position, altitude: 80 } };
  const target = { id: 'dragon', car, driver: 'Dragon', position, heading: Math.PI, city, battle: { team: 'red', altitude: 0 } };
  layer.setMechLoadout({ arms: 'laser' });
  layer.setHeadlights(1);
  layer.setTargets([target]);
  const hits = [];
  layer.onTargetHit = id => hits.push(id);
  const chest = layer.scene.getObjectByName('dragon-chest');
  const red = () => chest.getObjectsByProperty('isMesh', true).some(m => m.material.emissive?.getHex() === 0xff160b);
  const altitude = 5.4 * DRAGON_SCALE;
  const aim = () => layer.walkerAim(here, altitude, { e: 0, n: 1, u: 0 }, 400);
  render();
  assert.equal(layer.isTargetAlive(target.id), true);
  assert.equal(layer.targetHealth()[0].arriving, true);
  layer.setAim({ ground: position, altitude, screen: [400, 300], air: true });
  layer.setFiring(true);
  render(100);
  assert.deepEqual(hits, []);
  assert.equal(aim(), null);
  assert.equal(layer.damageTarget(target.id, car.maxHp), false);
  layer.flashTarget(target.id, 500);
  render(50);
  assert.equal(layer.targetHp(target.id), car.maxHp);
  assert.equal(red(), false);
  assert.ok(chest.getObjectsByProperty('name', 'dragon-eye-headlight').every(beam => !beam.visible));
  city.arrival = DRAGON_LANDS;
  layer.updateTargets([target]);
  assert.equal(layer.targetHealth()[0].arriving, false);
  render(160);
  assert.ok(aim() > 0);
  assert.ok(hits.includes(target.id));
  assert.ok(layer.targetHp(target.id) < car.maxHp);
  assert.equal(red(), true);
});

test('all six boss headlights fade together for seven seconds on the ground and stay off in flight', t => {
  const { here, layer, render } = fallScene(t);
  const city = { pitch: 0, altitude: 0 };
  const target = { id: 'dragon', car: cars.find(c => c.id === DRAGON_ID), driver: 'Dragon',
    position: offsetPosition(here, 0, 250), heading: Math.PI, city };
  layer.setTargets([target]);
  const beams = layer.scene.getObjectsByProperty('name', 'dragon-eye-headlight');
  assert.equal(beams.length, 6);
  const lit = () => beams.every(beam => beam.visible);
  const dark = () => beams.every(beam => !beam.visible);
  layer.setHeadlights(1);
  render();
  render(150);
  assert.ok(lit());
  const half = beams[0].material.opacity;
  render(150);
  assert.ok(half > 0 && half < beams[0].material.opacity);
  render(6400);
  assert.ok(lit());
  render(300);
  assert.ok(dark());
  render(2999);
  assert.ok(dark());
  render(301);
  assert.ok(lit());
  city.flying = { bank: 0.1 };
  render(100);
  assert.ok(dark());
  assert.equal(layer.damageTarget(target.id, 1), true, 'later flights are vulnerable');
  city.flying = undefined;
  layer.setHeadlights(0);
  render(600);
  assert.ok(dark());
});

test('removing the vehicle layer releases warm-up flames and active train fires', async t => {
  const before = new Set(WreckFire.live);
  for (let i = 0; i < 10; i++) {
    await t.test('leave a city with a burning train ' + i, sub => {
      const { layer, here } = fallScene(sub);
      assert.deepEqual(WreckFire.live, before);
      layer.setTrainFires([{ id: 'train', position: here, altitude: 0, heading: 0, strength: 1, length: 14 }]);
      assert.ok(WreckFire.live.size > before.size);
    });
    assert.deepEqual(WreckFire.live, before);
  }
});

test('only selecting a beast prepares damage programs, once, without changing the city or lights', async t => {
  const street = () => new THREE.ShaderMaterial({ side: THREE.BackSide });
  const world = Object.assign(Object.create(WorldTiles.prototype), {
    uniforms: {}, roadMat: street(), railMat: street(), groundMat: street(), overlayMats: [street()],
  });
  world.railMat.defines.TRACK = 1;
  world.overlayMats[0].blending = THREE.CustomBlending;
  const prepared = [], draws = [];
  const { layer } = fallScene(t, group => prepared.push(group), {
    world: { destructionSamples: () => world.destructionSamples() },
    prepareTrafficBuffers(group, minimum) {
      if (group.children[0]?.material?.defines?.GROUND_FIRE) draws.push([group, minimum]);
    },
  });
  const fires = new Set(WreckFire.live);
  const variants = () => prepared.flatMap(g => g.children).filter(o => o.material?.defines?.BROKEN_STREETS);
  await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal(variants().length, 0);
  assert.equal(draws.length, 0);
  layer.setCar(cars.find(c => c.id === DINO_ID));
  await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal(variants().length, 4);
  assert.equal(variants().filter(o => o.material.defines.TRACK).length, 1);
  assert.equal(variants().filter(o => o.material.blending === THREE.CustomBlending).length, 1);
  assert.ok(variants().every(o => o.material.side === THREE.BackSide && o.material.uniforms.uBrokenStreet));
  assert.ok(prepared.some(o => o.isInstancedMesh && o.instanceColor && !o.visible));
  assert.equal(draws.length, 1);
  assert.ok(prepared.includes(draws[0][0]) && !draws[0][0].parent);
  assert.equal(draws[0][1], 0);
  assert.equal(world.destruction, undefined);
  assert.ok(world.streetMaterials().every(m => !m.defines.BROKEN_STREETS && !m.uniforms.uBrokenStreet));
  assert.deepEqual(WreckFire.live, fires);
  layer.setCar(cars.find(c => c.id === DRAGON_ID));
  await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal(variants().length, 4);
  assert.equal(draws.length, 1);
  world.beginDestruction(() => {});
  assert.ok(world.streetMaterials().every(m => m.defines.BROKEN_STREETS && m.uniforms.uBrokenStreet));
});

// Keep the real destruction queue, including ground fires, but defer the
// tile update so each test can inspect the impacts scheduled by a frame.
function destructionScene(t, player, map = {}) {
  const destruction = new Destruction(() => {});
  const scene = fallScene(t, undefined, {
    wetAt: () => false, ...map, world: { destruction, updateDestruction() {}, ...map.world },
  }, player);
  return { ...scene, hits: destruction.pending };
}

test('ground dragon limits all three facade searches to the first terrain hit', t => {
  const stops = [], searches = [];
  const { layer, render } = destructionScene(t, {
    id: DRAGON_ID,
    resolveShot(from, alt, point, altitude, mark) {
      if (!mark) searches.push({ point, altitude });
      return null;
    },
  }, {
    pickGround(from, alt, to, end) {
      const { east, north } = eastNorth(from, to);
      const stop = { point: offsetPosition(from, east * 0.1, north * 0.1), altitude: alt + (end - alt) * 0.1 };
      stops.push(stop);
      return { ...stop, t: 0.1 };
    },
    markFlameScorch() {}, fireFacadesNear() { return null; },
  });
  render();
  layer.setAim({ ground: offsetPosition([0,0], 0, 90), altitude: -30, screen: [400,300] });
  layer.setFiring(true);
  render(250);
  assert.equal(stops.length, 3);
  assert.deepEqual(searches, stops);
});

test('ground dragon breath burns one small house on arrival, keeps windows on a large one and stops at a train', t => {
  let target = 'small', windows = 0;
  const point = offsetPosition([0,0], 0, 100);
  const ref = { tile: 'A', key: 'cottage' };
  const { layer, render, hits } = destructionScene(t, {
    id: DRAGON_ID,
    resolveShot: () => ({ point, altitude: 2, normal: [0,0,-1], building: { tile: 'A', index: target === 'large' ? 1 : 0 } }),
    resolveTrain: () => target === 'train' ? { point: offsetPosition([0,0],0,70), altitude: 4 } : null,
  }, {
    pickGround: () => null, markFlameScorch() {}, fireFacadesNear() { windows++; return null; },
    world: { smallHouse: hit => hit.index === 0 ? ref : undefined },
  });
  render();
  layer.setAim({ ground: point, altitude: 2, screen: [400,300], wall: true });
  layer.setFiring(true);
  render(250);
  const ashes = () => hits.filter(h => h.direct?.ash);
  assert.equal(ashes().length, 1);
  assert.deepEqual(ashes()[0].direct, { ...ref, cut:0, ash:true });
  assert.ok(ashes()[0].arrival > performance.now());
  assert.equal(windows, 0);
  target = 'large';
  render(150);
  assert.equal(windows, 0);
  layer.setFiring(false);
  render(1100);
  assert.ok(windows > 0);
  const before = windows;
  hits.length = 0;
  target = 'train';
  let trainHits = 0;
  layer.onTrainImpact = () => { trainHits++; return true; };
  layer.setFiring(true);
  render(250);
  assert.equal(trainHits, 0);
  layer.setFiring(false);
  render(1100);
  assert.ok(trainHits > 0);
  assert.equal(ashes().length, 0);
  assert.equal(windows, before);
});

test('a lizard mine breaks the wall at its original planting height even after the player climbs away', t => {
  const player = {id:LIZARD_ID, altitude:16, pitch:Math.PI / 2};
  const {layer, render, hits} = destructionScene(t, player);
  assert.ok(layer.layMine());
  player.altitude = 35;
  layer.detonateMines();
  render(20);
  render(20);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].direct, 'mine');
  assert.equal(hits[0].altitude, 16.5);
});

test('only the player T-rex breaks buildings, once per planted foot and at its support height', t => {
  const { layer, here, hits } = destructionScene(t, { id: DINO_ID });
  const feet = [{position:here, altitude:14, length:10, width:4, heading:0, speed:0}];
  layer.dinoRunOver(feet, 1, false);
  assert.equal(hits.length, 0);
  layer.dinoRunOver(feet, 2, true);
  const first = hits.length;
  assert.ok(first > 0 && hits.every(h => h.contact.kind === 'foot' && h.contact.bottom < 14 && h.contact.top > 14));
  layer.dinoRunOver(feet, 3, true);
  assert.equal(hits.length, first);
  layer.dinoRunOver([], 4, true);
  layer.dinoRunOver(feet, 5, true);
  assert.equal(hits.length, first * 2);
});

test('Purgatory uses the positions of the planted dragon feet during a walk', t => {
  const { render, vehicle, hits } = destructionScene(t, { id: DRAGON_ID });
  render();
  vehicle.speed = 15;
  for (let i = 0; i < 80; i++) {
    vehicle.position = offsetPosition(vehicle.position, 0, 0.75);
    render(50);
  }
  const feet = hits.filter(h => h.contact?.kind === 'foot');
  assert.ok(feet.some(h => h.at[0] < 0));
  assert.ok(feet.some(h => h.at[0] > 0));
});

for (const flying of [false, true]) test(`Purgatory samples the animated dragon tail ${flying ? 'in flight' : 'on the ground'}`, t => {
  const { layer, render, hits } = destructionScene(t, {
    id: DRAGON_ID, altitude: flying ? 140 : 0, spiderMotion: () => ({ flying, airborne: flying, crouch: 0 }),
  }, { knockDown() {} });
  render();
  assert.equal(layer.dragonTail(1, flying), true);
  for (let i = 0; i < 16; i++) render(50);
  const sweep = hits.filter(h => h.contact?.kind === 'tail');
  assert.ok(sweep.length > 3);
  assert.ok(sweep.every(h => h.contact.bottom < h.altitude && h.contact.top > h.altitude));
  assert.ok(sweep.some(h => metersBetween(sweep[0].at, h.at) > 40), 'the tail describes an arc');
});

test('a dragon volley can hit a jet only after crossing the space between them', t => {
  const { here, layer, render } = fallScene(t, async () => {}, { raycastBuildings: () => null }, { id: FIGHTER_ID, altitude: 180 });
  const hits = [];
  layer.onEnemyRocketHit = damage => hits.push(damage);
  const city = { pitch: 0, altitude: 110, flying: { bank: 0 },
    shot: { point: here, altitude: 181.5, seq: 1, kind: 'fireball', charge: 1, victim: 'player' } };
  layer.setTargets([{ id: 'dragon', car: cars.find(c => c.id === DRAGON_ID), driver: 'Dragon',
    position: offsetPosition(here, 0, 900), heading: Math.PI, city }]);
  render();
  for (let i = 0; i < 8; i++) render(50);
  assert.equal(hits.length, 0);
  for (let i = 0; i < 16; i++) render(50);
  assert.equal(hits.length, 1);
  assert.ok(hits[0] > 0 && hits[0] <= cityDamage(DRAGON_ID, 'fireball'));
});

test('the dragon draws only the latest simulated spiral volley after a stall', t => {
  const { here, layer, render } = fallScene(t);
  const spiral = { seq: 1, round: 0 };
  layer.setTargets([{ id: 'dragon', car: cars.find(c => c.id === DRAGON_ID), driver: 'Dragon',
    position: offsetPosition(here, 0, 250), heading: Math.PI, city: { pitch: 0, altitude: 0, spiral } }]);
  const sounds = [];
  layer.onShot = kind => sounds.push(kind);
  render();
  spiral.round = 9;
  render(800);
  render(300);
  assert.deepEqual(sounds, ['dragonSpiralRoar', 'fireball']);
});

test('the allied walker, tanks and Hunter are prepared under the loader as they are drawn in battle', async t => {
  const prepared = [], frames = [];
  const { layer } = fallScene(t, object => { prepared.push(object); },
    { prepareTrafficBuffers() {}, prepareSkinnedDraw: async () => false });
  const previous = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = fn => frames.push(fn);
  t.after(() => { globalThis.requestAnimationFrame = previous; });
  let done = false;
  const work = layer.warmCars([], []).then(() => { done = true; });
  while (!done) {
    const before = prepared.length;
    for (const fn of frames.splice(0)) fn();
    await new Promise(resolve => setImmediate(resolve));
    // a model and the articulated skin of the same model at most
    assert.ok(prepared.length <= before + 2);
  }
  await work;
  // The walker, tank and Hunter use a shared skin per model. The battle tank is assembled from parts.
  const skins = prepared.filter(object => object instanceof THREE.SkinnedMesh);
  const geometries = new Set(skins.map(mesh => mesh.geometry));
  assert.equal(geometries.size, 3);
  for (const body of ['walker', 'tank', 'copter']) {
    assert.ok([...sculptureParts(body).parts.values()].some(part => geometries.has(part.geometry)), body);
  }
  // they fade in as they arrive: the shader of the fade is the one to have ready
  assert.ok(skins.every(mesh => mesh.material.every(mat => mat.alphaHash)));
});

test('a walker falls away from the shooter, keeps the chest and settles without twisting', t => {
  const { here, layer, render, vehicle } = fallScene(t);
  const car = cars.find(c => c.id === MECH_ID);
  const position = offsetPosition(here, 0, 50);
  let seed = 0.9;
  t.mock.method(Math, 'random', () => seed);
  for (const side of [-1, 1]) {
    const id = 'walker-' + side;
    const before = new Set(layer.scene.children);
    layer.setTargets([{ id, car, driver: '', position, heading: 0, speed: 0, roadAltitude: 0 }]);
    render(20);
    const root = layer.scene.children.find(group => !before.has(group) && group.getObjectByName('mech-cabin'));
    const chest = root.getObjectByName('mech-cabin'), parent = chest.parent;
    seed = side < 0 ? 0.9 : 0.1;
    layer.damageTarget(id, car.maxHp, true, offsetPosition(position, -50 * side, 0));
    const mounts = root.children.length;
    render(400);
    render(780);
    assert.equal(chest.parent, parent);
    assert.equal(Math.sign(root.rotation.z), side);
    assert.ok(Math.abs(root.rotation.z) <= 1.75);
    assert.ok(Math.abs(visibleBodyBounds(root).min.y) < 0.08);
    assert.ok(Math.abs(visibleBodyBounds(chest).min.y) < 0.08);
    assert.equal(mounts, side < 0 ? 1 : 2);
    const q = root.quaternion.clone();
    vehicle.heading += 0.46;
    render(4100);
    assert.equal(root.children.length, mounts);
    assert.ok(q.premultiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), 0.46)).angleTo(root.quaternion) < 0.001);
    vehicle.heading = 0;
  }
});

test('fighter wrecks carry the actual wings, canopy and engines, cool off and stay on the ground', () => {
  const scene = new THREE.Scene();
  const jet = buildFighter('#b3bcca');
  const debris = new JetDebris(scene);
  const here = [0, 0], smoke = [];
  const step = (ms, yaw = 0) => debris.update(ms, 0.05, here, yaw, 30, () => 32, (...p) => smoke.push(p));
  try {
    debris.burst(here, 32, 0, 65, undefined, jet, -0.3, 0.2);
    const parts = ['nose', 'tail', 'wing-left', 'wing-right'].map(name => scene.getObjectByName('fighter-' + name));
    const sizes = parts.map(part => {
      part.geometry.computeBoundingBox();
      return part.geometry.boundingBox.getSize(new THREE.Vector3());
    });
    assert.ok(sizes[0].z > 8 && sizes[0].y > 1.5);
    assert.ok(sizes[1].x > 6 && sizes[1].y > 2.5);
    assert.ok(sizes.slice(2).every(size => size.x > 5 && size.z > 5));
    for (let ms = 0; ms < 5000; ms += 50) step(ms);
    assert.ok(smoke.length > 0);
    const count = smoke.length;
    step(5050, 1.2);
    assert.equal(smoke.length, count);
    for (const part of parts) {
      assert.ok(part.material.color.r < 0.3);
      assert.ok(Math.abs(new THREE.Box3().setFromObject(part, true).min.y - 2) < 0.001);
    }
    assert.ok(jet.userData.airframe.parent === jet);
    debris.clear();
    assert.equal(debris.active, false);
    assert.equal(scene.getObjectByName('fighter-nose'), undefined);
  } finally { debris.dispose(); }
});

test('fighter debris keeps spreading with impact speed above 300 km/h and rebounds from a wall', t => {
  const scene = new THREE.Scene(), jet = buildFighter('#b3bcca');
  const debris = new JetDebris(scene);
  t.mock.method(Math, 'random', () => 0.5);
  function travel(kmh, wall) {
    debris.clear();
    debris.burst([0, 0], 0, 0, kmh / 3.6, wall, jet, -0.3, 0.2);
    const centres = ['nose', 'tail', 'wing-left', 'wing-right'].map(name => scene.getObjectByName('fighter-' + name).parent);
    const start = centres.map(part => part.getWorldPosition(new THREE.Vector3()));
    for (let ms = 50; ms <= 3000; ms += 50) debris.update(ms, 0.05, [0, 0], 0, 0, () => 0, () => {});
    return centres.map((part, i) => part.getWorldPosition(new THREE.Vector3()).sub(start[i]));
  }
  try {
    const cruise = travel(300), fast = travel(800);
    assert.ok(cruise[0].z > 15 && cruise[1].z > 8);
    assert.ok(cruise[2].x > 7 && cruise[3].x < -7);
    assert.ok(fast.every((part, i) => part.z > cruise[i].z * 1.3));
    assert.ok(fast[2].x > cruise[2].x && fast[3].x < cruise[3].x);
    assert.ok(travel(400, [0, -1]).every(part => part.z < -3));
  } finally { debris.dispose(); }
});

test('a Hunter loses altitude without jumping when rotor wash switches off', t => {
  const { here, layer, render } = fallScene(t);
  const car = cars.find(c => c.id === HUNTER_ID);
  layer.setTargets([{ id: 'falling-hunter', car, driver: '', heading: 0, speed: 0,
    position: offsetPosition(here, 0, 60), city: { altitude: 12, pitch: 0 } }]);
  for (let frame = 0; frame < 10; frame++) render(30);
  const rotor = layer.scene.getObjectByName('copter-tilt');
  const height = () => rotor.getWorldPosition(new THREE.Vector3()).y;
  const start = height();
  const left = rotor.getObjectByName('rotor-left');
  const before = left.getWorldPosition(new THREE.Vector3());
  const hull = rotor.getObjectByName('hull');
  const intact = hull.geometry;
  t.mock.method(Math, 'random', () => 0.3);
  layer.setTargetHp('falling-hunter', 0);
  render();
  assert.ok(Math.abs(height() - start) < 0.1);
  assert.ok(left.getWorldPosition(new THREE.Vector3()).distanceTo(before) < 0.01);
  const skins = [hull, layer.scene.getObjectByName('hunter-tail'), ...layer.scene.getObjectsByProperty('name', 'hunter-ring')];
  assert.equal(skins.length, 4);
  assert.equal(skins.reduce((sum, mesh) => sum + mesh.geometry.attributes.position.count, 0), intact.index.count);
  assert.ok(left.getObjectByName('hunter-ring'));
  assert.ok(left.parent !== hull.parent);
  for (let frame = 0; frame < 18; frame++) {
    render(50);
    assert.ok(height() <= start + 0.15, 'a rotor effect lifted the hull');
  }
  assert.ok(height() < start - 5);
  render(1100);
  assert.equal(left.getObjectByName('copter-downwash').visible, false);
  assert.equal(left.getObjectByName('copter-rotor-disc').visible, false);
  assert.ok(left.getWorldPosition(new THREE.Vector3()).x > before.x + 1);
  // The headless scene has no WebGL render pass to propagate the last ground correction to the skins.
  layer.scene.updateMatrixWorld(true);
  for (const skin of skins) {
    const gap = new THREE.Box3().setFromObject(skin, true).min.y;
    assert.ok(gap > -0.02 && gap < 0.75, skin.name + ' ground clearance ' + gap);
  }
});

test('a destroyed tank in the dragon fight sheds its turret without tearing the chassis apart', t => {
  const { here, layer, render } = fallScene(t);
  const targets = [BATTLE_TANK_ID, TANK_ID].map((id, i) => ({
    id, car: cars.find(car => car.id === id), driver: 'Army',
    position: offsetPosition(here, 12 * i, 30), heading: 0, battle: { team: 'blue', altitude: 0 },
  }));
  layer.setTargets(targets);
  render(16); // One articulated model is installed per frame.
  render(16);
  const turrets = layer.scene.getObjectsByProperty('name', 'tank-turret');
  assert.equal(turrets.length, 2);
  for (const { id, car } of targets) assert.equal(layer.damageTarget(id, car.maxHp), true);
  render(16);
  render(1000);
  for (const turret of turrets) {
    assert.notEqual(turret.parent.name, 'tank-ring');
    assert.ok(turret.getObjectByName('mech-arm-left'));
    assert.ok(Number.isFinite(turret.position.y));
  }
});

test('a T-rex knocked backwards folds onto a flank without vaulting off its tail', t => {
  const { here, layer, render } = fallScene(t);
  const dino = cars.find(car => car.id === DINO_ID);
  // Facing us, square on and at a slight angle to either side.
  for (const side of [0, -1, 1]) {
    const before = new Set(layer.scene.children);
    const id = 'fall-' + side;
    layer.setTargets([{ id, car: dino, driver: 'Dino', position: offsetPosition(here, 0, 120),
      heading: Math.PI + side * 0.35, speed: 0, battle: { team: 'red', altitude: 0, aim: null } }]);
    render();
    const wreck = layer.scene.children.find(root => !before.has(root) && root.getObjectByName('dino-waist'));
    const hip = wreck.getObjectByName('mech-chassis');
    const standing = hip.getWorldPosition(new THREE.Vector3()).y;
    const joints = [];
    wreck.traverse(part => { if (part.isGroup && part !== wreck) joints.push([part, part.parent]); });
    layer.setTargetHp(id, 0);
    let lowest = standing;
    for (let frame = 0; frame < 50; frame++) {
      render(40);
      const height = hip.getWorldPosition(new THREE.Vector3()).y;
      assert.ok(height <= lowest + 0.5, 'hips rose from ' + lowest + ' to ' + height);
      lowest = Math.min(lowest, height);
    }
    assert.ok(lowest < standing * 0.75);
    assert.ok(Math.abs(wreck.rotation.z) > 1.4 && Math.abs(wreck.rotation.x) < 0.2);
    if (side) assert.equal(Math.sign(wreck.rotation.z), side);
    render(4000);
    assert.ok(Math.abs(visibleBodyBounds(wreck).min.y) < 0.1);
    assert.ok(Math.abs(visibleBodyBounds(wreck.getObjectByName('dino-waist')).min.y) < 0.1);
    for (const [part, parent] of joints) assert.ok(part.parent === parent, part.name + ' broke off after landing');
  }
});

test('a dragon lands belly first, rolls onto its side and folds its wings from a bank or a standstill', t => {
  const { here, layer, render } = fallScene(t);
  const car = cars.find(c => c.id === DRAGON_ID);
  for (const [bank, height] of [[0, 0], [-0.4, 12], [0.4, 12], [-0.5, 1.25]]) {
    const before = new Set(layer.scene.children);
    const id = 'dragon-' + bank;
    const altitude = height * DRAGON_SCALE;
    layer.setTargets([{ id, car, driver: 'Dragon', position: offsetPosition(here, 0, 350),
      heading: Math.PI / 2, city: { altitude, pitch: 0, flying: bank ? { bank } : undefined } }]);
    for (let i = 0; i < 60; i++) render(50);
    const wreck = layer.scene.children.find(root => !before.has(root) && root.getObjectByName('dragon-chest'));
    const chest = wreck.getObjectByName('dragon-chest');
    const wings = chest.children.filter(part => part.name === 'dragon-wing');
    assert.equal(wings.length, 2);
    const span = visibleBodyBounds(wings[0]).union(visibleBodyBounds(wings[1])).getSize(new THREE.Vector3());
    if (bank) assert.ok(span.z > 30 * DRAGON_SCALE, 'wings spread before the fall');
    const heads = chest.getObjectsByProperty('name', 'dragon-head');
    assert.equal(heads.length, 3);
    layer.setTargetHp(id, 0);
    const shoulders = chest.getObjectByName('dragon-neck-root');
    const fall = Math.sqrt(altitude / 45);
    let low = shoulders.getWorldPosition(new THREE.Vector3()).y;
    // Through belly contact the wings cannot jack up the chest. Once it rolls
    // onto a hip the upper shoulder and its folded wing come up with the ribs.
    for (let frame = 0; frame <= Math.round((fall + .56) * 20); frame++) {
      render(frame ? 50 : 0);
      const height = shoulders.getWorldPosition(new THREE.Vector3()).y;
      assert.ok(height <= low + 0.15 * DRAGON_SCALE, 'chest lifted by a wing at ' + frame * 50 + ' ms');
      low = Math.min(low, height);
    }
    assert.ok(low < 3 * DRAGON_SCALE, 'shoulders at ' + low / DRAGON_SCALE + ' for bank ' + bank);
    assert.ok(Math.abs(chest.rotation.z) < .15);
    for (let i = 0; i < 23; i++) render(50);
    assert.ok(Math.abs(chest.rotation.z) > .8);
    const bounds = visibleBodyBounds(wings[0]).union(visibleBodyBounds(wings[1]));
    assert.ok(bounds.getSize(new THREE.Vector3()).z < 24 * DRAGON_SCALE, 'wings have folded');
    assert.ok(Math.abs(bounds.min.y) < .1 * DRAGON_SCALE);
    for (const part of [...heads, ...chest.parent.getObjectsByProperty('name', 'dragon-foot')]) {
      assert.ok(Math.abs(visibleBodyBounds(part).min.y) < .15 * DRAGON_SCALE, part.name + ' lost contact');
    }
  }
});

test('both mech chassis take long, even steps across uneven frames and alternate through turns', () => {
  for (const chassis of ['strider', 'trekker']) {
    const model = buildMech({ chassis });
    const rig = new MechRig(model), c = model.build.chassis;
    const length = chassis === 'strider' ? 3.2 : 3.4;
    const period = length / c.speed;
    const body = new VehicleController([0, 0], 0);
    const keys = new Set(['KeyW']);
    let time = 0, physics = 0, last = null, previous = null, steps = 0;
    for (let frame = 0; time < 12; frame++) {
      // Some pictures carry two physics ticks and others share a single pose.
      const dt = frame % 2 ? 1 / 45 : 1 / 75;
      time += dt;
      if (time > 8) keys.add('KeyD');
      while (physics < time) {
        physics += 1 / 60;
        body.walk(1 / 60, keys, c.speed, c.turnRate);
      }
      rig.update(dt, body.position, body.heading, 0, body.speed, () => 0, null);
      const { landed, feet } = rig.gait;
      if (landed == null) continue;
      assert.notEqual(landed, last, `${chassis} used the same foot twice`);
      last = landed;
      if (previous != null && time <= 8) {
        const interval = time - previous;
        const spacing = feet[landed].n - feet[1 - landed].n;
        assert.ok(Math.abs(interval - period) < 0.04, `${chassis} step took ${interval} s`);
        assert.ok(Math.abs(spacing - length) < 0.35, `${chassis} step covered ${spacing} m`);
        const width = Math.abs(feet[0].e - feet[1].e);
        assert.ok(Math.abs(width - (chassis === 'strider' ? 2.64 : 3.4)) < 0.01);
        steps++;
      }
      previous = time;
    }
    assert.ok(Math.abs(steps - 8 / period) < 2, `${chassis} took ${steps} full steps`);
  }
});

test('the walk lab changes speed, step length and foot spacing without restarting a swing', async () => {
  const { defaults, previewRig, tuneChassis } = await import('../src/app/mech-walk/stage.ts');
  const stock = resolveLoadout().chassis;
  const rig = previewRig(stock.id);
  const c = rig.gaitChassis;
  assert.deepEqual(defaults(c), { chassis: 'strider', speed: 25, length: 3.2, width: 2.64, lift: 0.8, bob: 0.16, sway: 0.1 });
  assert.notEqual(c, stock);
  let distance = 0, last = null;
  for (const [speed, length, width] of [[26, 4, 4.8], [26, 1.5, 2], [6, 4, 4.4]]) {
    const settings = { ...defaults(stock), speed, length, width };
    let step = 0, spacing = 0;
    for (let frame = 0; frame < 600; frame++) {
      tuneChassis(c, settings, 1 / 60);
      distance += c.speed / 60;
      rig.update(1 / 60, offsetPosition([0, 0], 0, distance), 0, 0, c.speed, () => 0, null);
      if (!rig.stomp) continue;
      if (last) {
        const delta = eastNorth(last, rig.stomp.position);
        step = delta.north;
        spacing = Math.abs(delta.east);
        assert.ok(step > 0, 'a stride adjustment sent the foot backwards');
      }
      last = rig.stomp.position;
    }
    assert.ok(Math.abs(step - length) < 0.15 && Math.abs(spacing - width) < 0.01);
    assert.ok(Math.abs(c.speed * 3.6 - speed) < 1e-6);
  }
});

test('the dinosaur walk lab controls the actual scaled steps without editing the game chassis', async () => {
  const { defaults, dinosaur, previewRig, tuneChassis } = await import('../src/app/mech-walk/stage.ts');
  const initial = { ...DINO_CHASSIS };
  const rig = previewRig(dinosaur.id);
  const c = rig.gaitChassis;
  assert.deepEqual(defaults(c), defaults(dinosaur));
  assert.deepEqual({ ...defaults(c), speed: +defaults(c).speed.toFixed(1) },
    { chassis: 'dino', speed: 99.6, length: 25.2, width: 29.95, lift: 8.06, bob: 1.78, sway: 1.9 });
  let distance = 0, last = null;
  for (const [speed, length, width] of [[90, 24, 31], [54, 12, 21]]) {
    const settings = { ...defaults(dinosaur), speed, length, width };
    let checks = 0;
    for (let frame = 0; frame < 600; frame++) {
      tuneChassis(c, settings, 1 / 60);
      distance += c.speed / 60;
      rig.update(1 / 60, offsetPosition([0, 0], 0, distance), 0, 0, c.speed, () => 0, null);
      if (!rig.stomp) continue;
      if (last && frame > 240) {
        const { east, north } = eastNorth(last, rig.stomp.position);
        assert.ok(Math.abs(north - length) < 0.5 && Math.abs(Math.abs(east) - width) < 0.01);
        checks++;
      }
      last = rig.stomp.position;
    }
    assert.ok(checks >= 5);
  }
  assert.deepEqual(DINO_CHASSIS, initial);
});

test('a stationary mech takes a sideways recovery step when a vehicle pushes it', () => {
  const model = buildMech();
  const rig = new MechRig(model);
  const origin = [0, 0];
  const dt = 1 / 120;
  const update = (east) => rig.update(dt, offsetPosition(origin, east, 0), 0, 0, 0, () => 0, null);
  for (let i = 0; i < 120; i++) update(0);
  // Physics moves it every other render frame, with zero forward drive speed.
  let lifted = false;
  for (let i = 1; i <= 24; i++) {
    update(Math.ceil(i / 2) * 0.065);
    lifted ||= model.legs.some((leg) => leg.foot.position.y > model.build.chassis.ankle + 0.2);
  }
  assert.ok(lifted, 'a foot lifted to catch the lateral push');

  update(3);
  for (const leg of model.legs) {
    assert.ok(Math.abs(leg.foot.position.x) < model.build.chassis.hipWidth * 0.6);
    assert.ok(Math.abs(leg.foot.position.y - model.build.chassis.ankle) < 1e-3);
  }
});

test('boosted sliding emits dust at both soles and stops during flight', () => {
  const rig = new MechRig(buildMech());
  const move = (north, altitude) => rig.update(1 / 60, offsetPosition([0, 0], 0, north), 0, altitude, 12, () => 8, null,
    { boost: 1, up: 0, night: 0 });
  move(0, 8);
  assert.equal(rig.slideDust(1), null);
  move(0.2, 8);
  const trail = rig.slideDust(1);
  assert.equal(trail.feet.length, 2);
  assert.deepEqual(trail.feet.map((foot) => foot.altitude), [8, 8]);
  assert.ok(trail.feet[0].position[0] < 0 && trail.feet[1].position[0] > 0);
  assert.ok(trail.feet.every((foot) => foot.position[1] * 111319 < -0.65));
  assert.ok(trail.direction.n > 0.99);
  assert.equal(trail.width, rig.model.build.chassis.footWidth);
  move(0.4, 8);
  assert.ok(rig.slideDust(1));
  assert.equal(rig.slideDust(0), null);
  assert.equal(rig.slideDust(1, 0.9), null);
  move(0.6, 10);
  assert.equal(rig.slideDust(1), null);
});

test('foot dust drifts up behind the mech, grows, and fades within two metres', (t) => {
  t.mock.method(Math, 'random', () => 0.5);
  const scene = new THREE.Scene();
  const fx = new WorldParticles(scene);
  const dt = 1 / 60, eye = new THREE.Vector3(0, 5, -10);
  const slide = { direction: { e: 0, n: 1 }, speed: 30, strength: 1, width: 1.5 };
  for (let frame = 0; frame < 7; frame++) {
    const here = offsetPosition([0, 0], 0, frame * slide.speed * dt);
    const now = 1000 + frame * dt * 1000;
    for (const east of [-1.6, 1.6]) fx.footSlideDust(here, { e: east, n: 0, u: 0.11 }, slide, dt, now, 'paved');
    fx.update(now, dt, here, 0, eye);
  }
  const geometry = scene.children[0].geometry;
  const position = geometry.getAttribute('iPos');
  const meta = geometry.getAttribute('iMeta');
  const color = geometry.getAttribute('iColor');
  assert.ok(geometry.instanceCount >= 14);
  const oldest = geometry.instanceCount - 1;
  assert.ok(position.getZ(oldest) < -1.4 && position.getZ(oldest) > -2);
  assert.ok(position.getY(oldest) > position.getY(0) + 0.3);
  assert.ok(meta.getX(oldest) > meta.getX(0));
  const peak = Math.max(...Array.from({ length: geometry.instanceCount }, (_, i) => color.getW(i)));
  assert.ok(color.getW(0) < peak && color.getW(oldest) < peak);
  fx.update(1400, dt, [0, 0], 0, eye);
  assert.equal(geometry.instanceCount, 0);
  fx.dispose();
});

function testRaceCourse() {
  const start = [-8.42, 40.2];
  const points = [[0, 0], [900, 500], [0, 1000], [900, 1500], [0, 2000], [900, 2500], [0, 3000]]
    .map(([x, y]) => offsetPosition(start, x, y));
  return raceCourse(start, points.slice(1).map((p, i) => [points[i], p]));
}

test('race preparation charges only once after success; cancellation and unavailable courses cost nothing', async () => {
  const originalRaf = globalThis.requestAnimationFrame, frames = [];
  globalThis.requestAnimationFrame = callback => { frames.push(callback); return frames.length; };
  const course = testRaceCourse(), launched = [], offers = [];
  let result = course, plans = 0;
  const host = {
    eventOffer: 'race', disposed: false, driving: true,
    vehicle: { position: course.start, heading: 0 }, playerMoney: 5000,
    map: { groundAt: () => 10 }, say() {},
    trafficNetwork: { *planRace() { plans++; yield null; return result; } },
    onEventOffer: offer => offers.push(offer),
  };
  const race = new Race(host);
  race.start = plan => launched.push(plan);
  const drain = async task => {
    while (frames.length) { frames.shift()(0); await Promise.resolve(); }
    await task;
  };
  try {
    const task = race.prepare();
    race.prepare(); // A double-click must not start a second plan or charge.
    assert.equal(host.playerMoney, 5000);
    assert.equal(offers.at(-1).preparing, true);
    await drain(task);
    assert.equal(plans, 1);
    assert.equal(host.playerMoney, 4000);
    assert.deepEqual(launched, [course]);
    host.eventOffer = 'race';
    const cancelled = race.prepare();
    // declining the offer: the plan is dropped and the offer is gone
    race.cancelPreparation(); host.eventOffer = null;
    await drain(cancelled);
    assert.equal(host.playerMoney, 4000);
    assert.equal(launched.length, 1);
    host.eventOffer = 'race'; result = null;
    await drain(race.prepare());
    assert.equal(host.playerMoney, 4000);
    assert.equal(race.preparing, false);
    assert.equal(launched.length, 1);
  } finally { globalThis.requestAnimationFrame = originalRaf; }
});

test('engine cannot award a race to a player or bot at the finish before their checkpoints', () => {
  const course = testRaceCourse(), winners = [];
  const host = {
    vehicle: { position: course.finish },
    trafficBots: [{ id: 'race-0', driver: 'Rival', position: course.finish }],
    combatLayer: { isTargetAlive: () => true }, forgetBot() {}, syncMissionVisuals() {}, say() {},
  };
  const race = new Race(host);
  Object.assign(race, {
    course, goal: course.finish, startAt: 0, deadline: performance.now() + 600000, warned: false,
    progress: new RaceProgress(course, [{ id: 'player', position: course.start }, { id: 'race-0', position: course.start }]),
    syncMarkers() {}, end: id => winners.push(id),
  });
  race.judge();
  assert.deepEqual(winners, []);
  for (const point of course.checkpoints) { host.vehicle.position = point; race.judge(); }
  assert.deepEqual(winners, []);
  host.vehicle.position = course.finish;
  race.judge();
  assert.deepEqual(winners, ['player']);
});

test('camera fly-in preserves both endpoints, settles softly, and rotates through the shortest arc', () => {
  const from = { center: [-8.8, 40.15], zoom: 15, pitch: 0, bearing: 350, elevation: 100 };
  const to = { center: [-8.7, 40.16], zoom: 20.55, pitch: 73, bearing: 10, elevation: 25 };
  assert.deepEqual(cameraTransition(from, to, 0), from);
  const end = cameraTransition(from, to, 1);
  assert.deepEqual({ ...end, bearing: end.bearing % 360 }, to);
  assert.equal(cameraTransition(from, to, 0.5).bearing, 360);
  assert.ok(Math.abs(cameraTransition(from, to, 0.001).zoom - from.zoom) < 0.000001);
  assert.ok(Math.abs(cameraTransition(from, to, 0.999).zoom - to.zoom) < 0.000001);
  let previous = from;
  for (let i = 1; i <= 140; i++) {
    const frame = cameraTransition(from, to, i / 140);
    assert.ok(frame.zoom >= previous.zoom && frame.pitch >= previous.pitch);
    assert.ok(frame.zoom - previous.zoom < 0.08, 'no skipped zoom at any frame');
    previous = frame;
  }
});

test('map and chase bearings stay on the short arc after several revolutions', () => {
  const map = { camera: new MapCamera(), emit() {}, triggerRepaint() {} };
  ThreeMap.prototype.jumpTo.call(map, { bearing: -1085 });
  assert.equal(map.camera.state.bearing, -5);
  ThreeMap.prototype.jumpTo.call(map, { bearing: 725 });
  assert.equal(map.camera.state.bearing, 5);
  assert.equal(wrapDegrees(-1085 - 725), -10);
  assert.equal(wrapDegrees(725 - (-1085)), 10);
});

test('engine starts fly-in on the visible frame and resumes after pause without consuming the paused time', () => {
  const originalDocument = globalThis.document;
  globalThis.document = { hidden: false };
  const stopAfterView = new Error('frame captured');
  const source = { center: [-8.8, 40.15], zoom: 15, pitch: 0, bearing: 0, elevation: 70 };
  let captured;
  const engine = Object.assign(Object.create(GameEngine.prototype), { feed: {},
    disposed: false, ready: true, last: 0, driving: true, paused: false,
    approachFrom: source, approachElapsed: 0, approachMs: 2200,
    trafficNetwork: { beginFrame() {} }, sideAskedAt: [-8.8, 40.15], sharedTraffic: { settled: true }, combat: { syncExtraTargets() {} },
    distance: 19, pitch: 70, orbit: 12,
    vehicle: { position: [-8.8, 40.15], heading: 0 }, altitude: 25, car: { id: DINO_ID },
    renderVehicle: { position: [-8.8, 40.15], reset() {} },
    map: { setStreamCalm() {}, setScreenStream() {}, jumpTo(view) { captured = view; throw stopAfterView; } },
  });
  try {
    assert.throws(() => engine.updateApproach(0), e => e === stopAfterView);
    assert.deepEqual(captured, source, 'first rendered frame is the intro, not halfway along the flight');
    assert.throws(() => engine.updateApproach(0.016), e => e === stopAfterView);
    const elapsed = engine.approachElapsed;
    engine.paused = true;
    engine.updateApproach(8);
    assert.equal(engine.approachElapsed, elapsed);
    engine.paused = false;
    assert.throws(() => engine.updateApproach(0.016), e => e === stopAfterView);
    assert.equal(engine.approachElapsed, elapsed + 16);
    assert.ok(captured.zoom - source.zoom < 0.001);
    globalThis.document.hidden = true;
    engine.updateApproach(8);
    assert.equal(engine.approachElapsed, elapsed + 16);
    globalThis.document.hidden = false;
    const completed = [];
    engine.map.jumpTo = view => { captured = view; };
    engine.map.setFocusCar = () => {};
    engine.map.beginStreamBurst = () => {};
    engine.onApproach = active => completed.push(active);
    engine.approachElapsed = 2184;
    engine.updateApproach(0.016);
    assert.equal(engine.approachFrom, null);
    assert.deepEqual(completed, [false]);
    assert.equal(captured.pitch, 70);
    assert.equal(captured.bearing, 12);
    assert.equal(engine.distance, 19);
    assert.equal(captured.elevation, 25);
    assert.deepEqual(captured, engine.chaseViewAt(engine.renderVehicle.position, engine.altitude, 1 / 60));
    assert.ok(captured.zoom < 19, 'fly-in already frames the whole dinosaur at chase distance');
  } finally {
    if (originalDocument === undefined) delete globalThis.document;
    else globalThis.document = originalDocument;
  }
});

test('the default chase camera is twice as close for cars and fighters and can frame a Bell without pitching', () => {
  const here = [0, 40];
  const engine = Object.assign(Object.create(GameEngine.prototype), {
    distance: cameraConfig.distance, pitch: cameraConfig.pitch, bearing: 63,
    fighterView: 1, fighterSteadyView: 1, modelPitch: Math.PI / 2,
  });
  engine.car = { id: '01' };
  assert.equal(engine.chaseViewAt(here, 0).zoom, zoomForDistance(engine.distance, here[1]) + 1);
  engine.car = { id: FIGHTER_ID };
  const apex = engine.chaseViewAt(here, 190);
  assert.equal(apex.zoom, zoomForDistance(60, here[1]) + 1);
  engine.modelPitch = -Math.PI / 2;
  const dive = engine.chaseViewAt(here, 160);
  assert.equal(dive.pitch, apex.pitch);
  assert.equal(dive.bearing, apex.bearing);
  assert.equal(dive.elevation, 160);
  engine.car = { id: MECH_ID };
  assert.equal(engine.chaseViewAt(here, 0).zoom, zoomForDistance(engine.distance, here[1]));
});

test('switches after flight use the new vehicle size and keep manual zoom, tilt and orbit', () => {
  const here = [-8.8, 40.15], car = id => cars.find(entry => entry.id === id);
  const engine = Object.assign(Object.create(GameEngine.prototype), {
    car: car(FIGHTER_ID), driving: true, fighter: new Fighter(), fighterView: 1, fighterSteadyView: 1,
    flightDrawAltitude: 180, cameraEyeLift: 12, mouseSkyEdge: 1,
    distance: 22, pitch: 69, orbit: 23, bearing: 23, altitude: 45,
    vehicle: new VehicleController(here, 0), ground: { wheelTargets: {}, resetWading() {} }, board: {}, hauler: {},
    fuel: { changeSpec() {} }, onSpecialVehicleChange() {}, keys: new Set(), settings: { sensitivity: 1 },
    map: { viewSize: () => ({ width: 1895, height: 980 }), groundAt: () => 0, setFlightStream() {}, setMinimumViewDistance() {} },
  });
  engine.fighter.airborne = true;
  const rig = new CameraRig(engine);
  rig.nudgeCamera(1, true);
  assert.equal(engine.pitch, 69);
  engine.mouseSkyEdge = 1;
  const swap = id => {
    engine.setCar(car(id));
    rig.nudgeCamera(1 / 60);
    assert.deepEqual([engine.distance, engine.pitch, engine.orbit], [22, 69, 23]);
    assert.equal(engine.cameraEyeLift, 0);
    assert.equal(engine.fighterView, 0);
    assert.equal(engine.flightDrawAltitude, null);
    const view = engine.chaseViewAt(here, engine.altitude, 1 / 60);
    assert.equal(view.pitch, 69);
    return view.zoom;
  };
  const compact = swap('15'), bus = swap('19');
  assert.ok(bus < compact);
  assert.equal(swap('01'), compact);
  assert.ok(swap(MECH_ID) < compact);
  assert.equal(swap('19'), bus);
  rig.resetCamera();
  assert.ok(engine.chaseViewAt(here, engine.altitude).zoom > bus);
});

test('the chase camera keeps vehicles in frame on a descent and as the eye settles', () => {
  const here = [-8.8, 40.15], camera = new MapCamera();
  let rise = 0;
  const engine = Object.assign(Object.create(GameEngine.prototype), {
    distance: cameraConfig.distance, pitch: cameraConfig.pitch, bearing: 0,
    fighterView: 0, fighterSteadyView: 0, modelPitch: 0,
    map: { viewSize: () => camera.state, groundAt: at => at[1] < here[1] ? 20 + rise : 20 },
  });
  for (const height of [540, 720, 980, 1440]) {
    Object.assign(camera.state, { width: 1895, height });
    for (const car of cars) {
      if (car.id === SAUCER_ID) continue; // has its own hull and beam fit test
      engine.car = car;
      const rear = offsetPosition(here, 0, -car.length / 2);
      let level;
      for (const slope of [0, 1.2, 12, 0]) {
        rise = slope;
        Object.assign(camera.state, engine.chaseViewAt(here, 20, level == null ? undefined : 1 / 60));
        camera.update();
        const y = camera.project(...here, 20).y / height;
        level ??= y;
        assert.ok(y > 0.69 && y < 0.77 && Math.abs(y - level) < 0.003, `${engine.car.name} at ${height}px, rise ${rise}m, y=${y}`);
        assert.ok(camera.project(...rear, 20).y < height * 0.98);
        if (rise === 1.2) assert.equal(engine.cameraEyeLift, 0);
        if (rise === 12 && car.id === MECH_ID) assert.ok(engine.cameraEyeLift > 0);
      }
    }
  }
});

test('mouse edge look keeps the eye above the ground and can aim at an aircraft overhead', () => {
  const here = [-8.8, 40.15], altitude = 25;
  const camera = new MapCamera();
  Object.assign(camera.state, { width: 1600, height: 900 });
  const engine = Object.assign(Object.create(GameEngine.prototype), {
    car: { id: MECH_ID }, distance: 15, pitch: 80, bearing: 0, mouseSkyEdge: 1, keys: new Set(),
    settings: { sensitivity: 1 }, map: { viewSize: () => camera.state },
  });
  Object.assign(camera.state, engine.chaseViewAt(here, altitude));
  camera.update();
  const levelEye = camera.cameraMercator.clone();
  const eyeAltitude = camera.cameraAltitude();
  const rig = new CameraRig(engine);
  for (let i = 0; i < 120; i++) rig.nudgeCamera(1 / 60);
  assert.equal(engine.pitch, 172);
  engine.mouseSkyEdge = 0;
  rig.nudgeCamera(1);
  assert.equal(engine.pitch, 172);
  Object.assign(camera.state, engine.chaseViewAt(here, altitude));
  camera.update();
  assert.ok(Math.abs(camera.cameraAltitude() - eyeAltitude) < 0.01);
  // cameraMercator tracks the near-plane point, which rotates with the view.
  assert.ok(camera.cameraMercator.distanceTo(levelEye) < 5e-8);
  const point = camera.project(here[0], here[1], 280);
  assert.ok(point.y > 0 && point.y < camera.state.height);
  const map = { camera, pickGround: () => null, raycastBuildings: () => null };
  const pick = ThreeMap.prototype.pickScreen.call(map, point.x, point.y, undefined, undefined,
    [{ id: 'overhead', position: here, pose: { altitude: 278.4 } }]);
  assert.equal(pick.aircraftId, 'overhead');
  engine.mouseSkyEdge = -1;
  for (let i = 0; i < 120; i++) rig.nudgeCamera(1 / 60);
  assert.equal(engine.pitch, 73);
});

test('parachute area scales with mass and the canopy clears the tallest walker', () => {
  const chute = createCarParachute();
  for (const car of cars) {
    if ([FIGHTER_ID, SAUCER_ID, DRAGON_ID, WORM_ID].includes(car.id)) continue;
    chute.fit(car, 0.75);
    chute.update(1, 0);
    const { scale, position } = chute.group;
    assert.ok(Math.abs(scale.x * scale.z - car.mass / 1500) < 1e-6, car.name);
    if (car.id === DINO_ID) assert.ok(position.y + scale.y * 2.45 > 50 * DINO_GROWTH);
    chute.update(0, 0);
    assert.equal(chute.group.visible, false);
  }
  chute.dispose();
});

test('garage swaps from flight preserve height, with a real fall for ground vehicles', () => {
  const here = [-8.8, 40.15], pilot = new VehicleController(here, 0);
  const car = id => cars.find(entry => entry.id === id);
  const makeEngine = (from, to) => {
    const engine = Object.assign(Object.create(GameEngine.prototype), {
      car: car(from), vehicle: pilot, renderVehicle: pilot, altitude: 120, driving: true, mode: 'roam',
      settings: { terrain: true }, board: {}, fighter: new Fighter(), saucer: new Saucer(),
      dragonFlight: new DragonFlight(), dinoFeet: { reset() {} }, spider: new Spider(), parachuteSize: 0,
      garage: new Set([from, to]), hauler: { hangAltitude: null }, fuel: { changeSpec() {} }, keys: new Set(), nitro: new Nitro(),
      map: { setFlightStream() {}, setMinimumViewDistance() {}, groundAt: () => 0, isDeckAt: () => false },
      collisions: { supportAt: () => null, wallTopAt: () => null }, rampTool: { lift: () => null }, water: { covers: () => false },
      audio: { land() {}, mechLand() {} }, onSpecialVehicleChange() {}, onCarBought() {}, say() {}, canChangeVehicle: () => true,
    });
    engine.ground = new Ground(engine);
    if (from === DRAGON_ID) {
      engine.dragonFlight.airborne = true;
      Object.assign(engine, { flightDrawAltitude: 119, cameraEyeLift: 12, mouseSkyEdge: 1,
        distance: 19, pitch: 69, bearing: 23, orbit: 23, modelPitch: 0, modelRoll: 0 });
      engine.settings.sensitivity = 1;
    }
    engine.fighter.airborne = from === FIGHTER_ID;
    engine.fighter.climb = -3;
    engine.saucer.reset(0, from === SAUCER_ID ? 120 : 0);
    new Dealership(engine).swapCar();
    assert.equal(engine.car.id, to);
    assert.equal(engine.altitude, 120);
    return engine;
  };
  // The car keeps the flying dragon's altitude, but the camera must lose its terrain lift
  // and follow the car all the way down, even with no mouse movement after the swap.
  const carDrop = makeEngine(DRAGON_ID, '01');
  new CameraRig(carDrop).nudgeCamera(1 / 60);
  const chase = () => carDrop.chaseViewAt(here, carDrop.flightDrawAltitude ?? carDrop.altitude, 1 / 60);
  const first = chase();
  assert.equal(first.elevation, 120);
  assert.equal(first.pitch, 69);
  assert.equal(first.zoom, zoomForDistance(19, here[1], cameraConfig.carAndFighterDistanceScale));
  for (let frame = 0; frame < 600 && carDrop.ground.airborne; frame++) {
    carDrop.ground.plantWheels(1 / 60, frame * 1000 / 60);
    assert.equal(chase().elevation, carDrop.altitude);
  }
  assert.equal(chase().elevation, 0);
  for (const from of [SAUCER_ID, FIGHTER_ID]) {
    const engine = makeEngine(from, TANK_ID);
    assert.ok(engine.ground.airborne);
    for (let frame = 0; frame < 400; frame++) engine.ground.plantWheels(1 / 60, frame * 1000 / 60);
    assert.equal(engine.altitude, 0);
    assert.equal(engine.ground.airborne, false);
  }
  const world = { ground: () => 0, roof: () => null, wall: () => null };
  const drops = ['01', TANK_ID, BATTLE_TANK_ID, MECH_ID, DINO_ID, SPIDER_ID, LIZARD_ID];
  for (const [from, to] of [[DINO_ID, '01'], ...drops.map(id => [FIGHTER_ID, id])]) {
    const game = makeEngine(from, to);
    const tick = () => {
      if (game.isSpider()) game.altitude = game.spider.step(1 / 60, pilot, game.altitude, new Set(), world, to === LIZARD_ID);
      else game.ground.plantWheels(1 / 60, 0);
      game.stepParachute(1 / 60);
    };
    tick();
    assert.ok(game.parachuteSize > 0 && game.parachuteSize < 1);
    for (let i = 0; i < 60; i++) tick();
    assert.equal(game.parachuteSize, 1);
    for (let i = 0; i < 600 && game.altitude > 0; i++) tick();
    assert.equal(game.altitude, 0);
    assert.ok(game.parachuteSize > 0 && game.parachuteSize < 1);
    game.stepParachute(0.3);
    assert.equal(game.parachuteSize, 0);
    game.ground.airborne = true;
    game.stepParachute(0.1);
    assert.equal(game.parachuteSize, 0);
  }
  const engine = makeEngine(SAUCER_ID, FIGHTER_ID);
  assert.equal(engine.parachuteOpen, false);
  assert.ok(engine.fighter.airborne);
  assert.equal(pilot.speed, TAKEOFF_SPEED);
  assert.equal(engine.ground.airborne, false);
});

test('resolution drops on sustained slow frames and restores when the driving view closes', () => {
  const resolution = new FlightResolution();
  let now = 0;
  const frames = (count, interval, flying = true) => {
    for (let i = 0; i < count; i++) resolution.update(now += interval, flying);
    return resolution.scale;
  };
  assert.equal(frames(60, 16), 1);
  assert.equal(resolution.current.multisample, true);
  assert.equal(frames(1, 300), 1);
  // multisampling goes first: the full picture, its edges smoothed in the last pass
  assert.equal(frames(30, 50), 1);
  assert.equal(resolution.current.multisample, false);
  // then the resolution, a step for every 850 ms that stay slow
  assert.equal(frames(12, 50), 0.88);
  assert.equal(frames(15, 50), 0.76);
  assert.equal(resolution.current.multisample, false);
  assert.equal(resolution.current.haze, 1);
  assert.equal(frames(60, 16), 0.76);
  assert.equal(frames(165, 16), 0.88);
  assert.equal(frames(1, 16, false), 1);
  assert.equal(resolution.current.multisample, true, 'the flat map is multisampled again');
  assert.equal(frames(30, 50, false), 1);
  assert.equal(frames(1, 16), 0.88, 'resume driving at the previous level');
  assert.equal(frames(1, 300), 0.88, 'ignore an isolated suspension');
  assert.equal(frames(5, 300), 0.76, 'repeated long frames reduce quality');
});

test('the flight haze is pulled in last, and only for a frame under 30 a second', () => {
  const resolution = new FlightResolution();
  let now = 0;
  const frames = (count, interval) => {
    for (let i = 0; i < count; i++) resolution.update(now += interval, true);
    return resolution.current;
  };
  frames(60, 16);
  // 30 frames a second: everything else goes, the haze stays where it is
  assert.deepEqual({ ...frames(400, 33) }, { scale: 0.76, multisample: false, haze: 1, over: 26 });
  // under 30 for a second and more: nearer, in two steps
  assert.equal(frames(30, 45).haze, 0.55);
  assert.equal(frames(20, 45).haze, 0.2);
  assert.equal(frames(100, 45).haze, 0.2, 'no nearer than that');
  assert.equal(resolution.scale, 0.76);
  // fast again: back out a step at a time, the haze first
  assert.equal(frames(230, 16).haze, 0.55);
  assert.equal(frames(165, 16).haze, 1);
  assert.equal(resolution.scale, 0.76);
});

test('a flight sweep draws newly revealed terrain immediately and staggers index uploads after the turn', async () => {
  const { surfaceMetadata } = await import('../src/world3d/tiles/surfaceGeometry.ts');
  const { SurfaceSelection } = await import('../src/world3d/map/surfaceCulling.ts');
  const positions = new Float32Array([0, 40, 80, 120].flatMap(x => [x,0,0, x+1,0,0, x,0,1]));
  const source = Uint32Array.from({ length: 65536 * 3 }, (_, i) => i % 12);
  const { cells } = surfaceMetadata(positions, new Float32Array(12), source);
  const surfaces = Array.from({ length: 12 }, () => {
    const geometry = new THREE.BufferGeometry().setIndex(new THREE.BufferAttribute(source, 1));
    geometry.boundingBox = new THREE.Box3(new THREE.Vector3(), new THREE.Vector3(121,1,1));
    geometry.userData.groundSpan = [0,0];
    geometry.userData.selection = new SurfaceSelection(cells, source);
    return geometry;
  });
  const group = new THREE.Group();
  const live = { group, buildings: [], surfaces, bytes: 0 };
  const world = Object.assign(Object.create(WorldTiles.prototype), {
    frustum: new THREE.Frustum(), buildingBox: new THREE.Box3(), sceneScale: 1,
    sweepFrustum: new THREE.Frustum(), sweepClip: new THREE.Matrix4(),
    uniforms: { uExag: { value: 1 } }, tiles: new Map([['test', live]]),
  });
  const view = turning => world.cullBuildings(new THREE.Matrix4(), new THREE.Vector3(), Infinity, false, turning, turning ? 0 : 512 * 1024);
  view(true);
  assert.ok(surfaces.every(g => g.index.version === 0 && g.drawRange.count === source.length));
  view(false);
  assert.equal(surfaces.filter(g => g.index.version > 0).length, 3);
  for (let i = 0; i < 3; i++) view(false);
  assert.ok(surfaces.every(g => g.drawRange.count === source.length / 4));
  group.position.x = -120;
  view(true);
  assert.ok(surfaces.every(g => g.index.array[0] === 9 && g.drawRange.count > 0), 'even a partial buffer reveals the new cell immediately');
  group.position.x = 200;
  view(false);
  assert.equal(live.bytes, 0);
});

test('in a turn on the ground a new tile is cut at once and what is left over goes after the turn', async () => {
  const { surfaceMetadata } = await import('../src/world3d/tiles/surfaceGeometry.ts');
  const { SurfaceSelection } = await import('../src/world3d/map/surfaceCulling.ts');
  const positions = new Float32Array(Array.from({ length: 8 }, (_, i) => i * 40).flatMap(x => [x,0,0, x+1,0,0, x,0,1]));
  const source = Uint32Array.from({ length: 65536 * 3 }, (_, i) => i % 24);
  const { cells } = surfaceMetadata(positions, new Float32Array(24), source);
  const surfaces = Array.from({ length: 6 }, () => {
    const geometry = new THREE.BufferGeometry().setIndex(new THREE.BufferAttribute(source, 1));
    geometry.boundingBox = new THREE.Box3(new THREE.Vector3(), new THREE.Vector3(281,1,1));
    geometry.userData.groundSpan = [0,0];
    geometry.userData.selection = new SurfaceSelection(cells, source);
    return geometry;
  });
  const group = new THREE.Group();
  const world = Object.assign(Object.create(WorldTiles.prototype), {
    frustum: new THREE.Frustum(), buildingBox: new THREE.Box3(), sceneScale: 1,
    sweepFrustum: new THREE.Frustum(), sweepClip: new THREE.Matrix4(),
    uniforms: { uExag: { value: 1 } }, tiles: new Map([['test', { group, buildings: [], surfaces, bytes: 0 }]]),
  });
  const clip = new THREE.Matrix4().makeScale(1/170, 1, 1);
  const view = turning => world.cullBuildings(clip, new THREE.Vector3(), Infinity, false, turning);
  const cellsIn = g => new Set(Array.from(g.index.array.subarray(0, g.drawRange.count), i => Math.floor(i / 3)));
  view(true);
  // 0 to 160 in view, 200 in the margin round it
  assert.ok(surfaces.every(g => g.index.version === 1 && cellsIn(g).size === 6), 'cut on the frame it comes into view');
  group.position.x = -90;
  view(true);
  assert.ok(surfaces.every(g => cellsIn(g).has(6)), 'a cell coming into view is there at once');
  group.position.x = 40;
  view(true);
  assert.ok(surfaces.every(g => cellsIn(g).size === 5), 'a quarter of the list has gone out: written again');
  const versions = surfaces.map(g => g.index.version);
  group.position.x = 30;
  view(true);
  assert.deepEqual(surfaces.map(g => g.index.version), versions, 'a turn within the margin writes nothing');
  view(false);
  assert.equal(surfaces.filter((g, i) => g.index.version > versions[i]).length, 2, 'after it half a megabyte a frame is cut');
  for (let i = 0; i < 2; i++) view(false);
  assert.ok(surfaces.every(g => cellsIn(g).size === 4), 'until none holds more than the view');
});

test('building culling preserves shadows, terrain lift and pending uploads', async () => {
  const { SHADOW_LAYER } = await import('../src/world3d/map/sunShadow.ts');
  const group = new THREE.Group();
  const building = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
  building.geometry.computeBoundingBox();
  building.geometry.userData.groundSpan = [10, 12];
  building.layers.enable(SHADOW_LAYER);
  const world = Object.assign(Object.create(WorldTiles.prototype), {
    frustum: new THREE.Frustum(), buildingBox: new THREE.Box3(), sceneScale: 0.75,
    uniforms: { uExag: { value: 1 } }, tiles: new Map([['test', { group, buildings: [building], surfaces: [] }]]),
  });
  const eye = new THREE.Vector3(0, 0, 20);
  const check = (far = 100) => world.cullBuildings(new THREE.Matrix4(), eye, far);
  check();
  assert.equal(building.layers.isEnabled(0), false);
  assert.equal(building.layers.isEnabled(SHADOW_LAYER), true);
  world.uniforms.uExag.value = 0;
  check();
  assert.equal(building.layers.isEnabled(0), true);
  check(10);
  assert.equal(building.layers.isEnabled(0), false);
  building.layers.mask = 0;
  check();
  assert.equal(building.layers.mask, 0);
});

test('tile retirement yields between prop batches and frees each resource once, even at shutdown', () => {
  const vegetation = Object.assign(Object.create(VegetationRenderer.prototype), {
    lampMeshes: new Set(), statueLive: new Map(), forests: [],
  });
  const world = Object.assign(Object.create(WorldTiles.prototype), {
    tiles: new Map(), fallen: new Map(), shattered: new Map(), doomed: [],
    vegetation, root: new THREE.Group(), onShape() {}, revision: 0,
  });
  const base = new THREE.BoxGeometry(), material = new THREE.MeshBasicMaterial();
  const counts = new Map();
  const disposed = e => counts.set(e.target, (counts.get(e.target) ?? 0) + 1);
  const retire = () => {
    const group = new THREE.Group();
    const extra = new THREE.BufferGeometry();
    extra.addEventListener('dispose', disposed);
    for (let i = 0; i < 9; i++) {
      const [mesh] = vegetation.instanced('lamp', base, material, {
        matrices: new Float32Array(new THREE.Matrix4().elements), count: 1, ground: new Float32Array([0]),
      });
      mesh.geometry.addEventListener('dispose', disposed);
      mesh.addEventListener('dispose', disposed);
      group.add(mesh);
    }
    const live = { group, waiting: [() => assert.fail()], buildings: [], disposables: [extra, ...group.children] };
    world.tiles.set('k', live);
    world.memoLive = live;
    world.unload('k', live);
    assert.equal(world.memoLive, null);
    assert.equal(live.waiting.length, 0);
  };
  retire();
  assert.equal(counts.size, 0);
  world.freeDoomed(0);
  assert.ok(vegetation.lampMeshes.size > 0 && vegetation.lampMeshes.size < 9);
  world.disposed = true;
  retire();
  world.freeDoomed(Infinity);
  assert.equal(counts.size, 2 * (1 + 9 * 2));
  assert.ok([...counts.values()].every(n => n === 1));
  assert.equal(vegetation.lampMeshes.size, 0);
  assert.ok(base.index && base.getAttribute('position'));
});

test('transferred surface bounds match Three when relief changes repeatedly', async () => {
  const { plainSphere, liftSphere } = await import('../src/world3d/map/cullSphere.ts');
  const { surfaceBounds } = await import('../src/world3d/tiles/surfaceGeometry.ts');
  const p = new Float32Array([-1.2,0,9, 2,0.5,-4, 3.2,2,7, 0,-0.5,1]);
  const ground = new Float32Array([12.1,13,-2.6,20.3]);
  const reference = new THREE.BufferGeometry();
  reference.setAttribute('position', new THREE.BufferAttribute(p,3));
  reference.setAttribute('aGround', new THREE.BufferAttribute(ground,1));
  reference.computeBoundingBox();
  reference.computeBoundingSphere();
  const prepared = new THREE.BufferGeometry();
  plainSphere(prepared, structuredClone(surfaceBounds(p, ground)));
  assert.deepEqual(prepared.boundingBox, reference.boundingBox);
  for (const scale of [1, 2.5, 0, 1]) {
    liftSphere(reference, scale);
    liftSphere(prepared, scale);
    assert.deepEqual(prepared.boundingSphere, reference.boundingSphere);
    assert.deepEqual(prepared.userData.groundSpan, reference.userData.groundSpan);
  }
  assert.equal(surfaceBounds(new Float32Array(), new Float32Array()), undefined);
});

test('surface culling respects height, scale, camera changes and pending layer masks', async () => {
  const { plainSphere, liftSphere } = await import('../src/world3d/map/cullSphere.ts');
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([0,0,0, 10,0,0, 0,0,10], 3));
  geometry.setAttribute('aGround', new THREE.Float32BufferAttribute([12,13,12], 1));
  plainSphere(geometry);
  liftSphere(geometry,1);
  const mesh = new THREE.Mesh(geometry);
  mesh.layers.mask = 0;
  const group = new THREE.Group();
  group.add(mesh);
  const world = Object.assign(Object.create(WorldTiles.prototype), {
    frustum: new THREE.Frustum(), buildingBox: new THREE.Box3(), sceneScale: 0.5,
    uniforms: { uExag: { value: 1 } }, tiles: new Map([['tile', { group, buildings: [], surfaces: [geometry] }]]),
  });
  const check = () => world.cullBuildings(new THREE.Matrix4(), new THREE.Vector3(), Infinity);
  check();
  assert.equal(geometry.drawRange.count, 0);
  world.uniforms.uExag.value = 0;
  group.position.x = -5;
  check();
  assert.equal(geometry.drawRange.count, Infinity);
  group.position.x = -10;
  check();
  assert.equal(geometry.drawRange.count, 0);
  group.position.x = 0;
  check();
  assert.equal(geometry.drawRange.count, Infinity);
  assert.equal(mesh.layers.mask, 0);
});

test('roof batches keep every transform, colour and ground height across the fade boundary', async () => {
  const { VegetationRenderer } = await import('../src/world3d/map/vegetation.ts');
  const renderer = Object.assign(Object.create(VegetationRenderer.prototype), {
    geometries:{ chimney:new THREE.BoxGeometry() }, materials:{ chimney:new THREE.MeshBasicMaterial() },
  });
  const count=120, matrices=new Float32Array(count*16), ground=new Float32Array(count), colors=new Float32Array(count*3);
  for(let i=0;i<count;i++) {
    new THREE.Matrix4().makeTranslation(i*16,10,0).toArray(matrices,i*16);
    ground[i]=i;
    colors[3*i]=i/count;
  }
  const batches=renderer.buildAccents({ chimney:{count,matrices,ground,colors}, vent:{count:0} },0.5);
  assert.equal(batches.length,1);
  assert.equal(batches.reduce((n,m)=>n+m.count,0),count);
  for (const mesh of batches) for(let j=0;j<mesh.count;j++) {
    const id=mesh.instanceMatrix.array[j*16+12]/16;
    assert.equal(mesh.geometry.attributes.iGround.getX(j),id);
    assert.equal(mesh.instanceColor.getX(j),colors[3*id]);
  }
  const props=new Map([['chimney',batches]]);
  const [mesh] = batches;
  assert.equal(mesh.instanceMatrix.count, count);
  assert.ok(mesh.boundingSphere.radius > 0);
  const left = (_,bounds)=>bounds[0]*0.5;
  renderer.propDetail(props,0,left);
  assert.equal(mesh.count,64);
  const version = mesh.instanceMatrix.version;
  renderer.propDetail(props,0,left);
  assert.equal(mesh.instanceMatrix.version,version);
  renderer.propDetail(props,0,(_,bounds)=>960-bounds[2]*0.5);
  assert.equal(mesh.count,56);
  assert.equal(mesh.instanceMatrix.array[12],64*16);
  assert.equal(mesh.geometry.attributes.iGround.getX(0),64);
  assert.equal(mesh.instanceColor.getX(0),colors[64*3]);
  assert.equal(matrices[12],0);
  renderer.propDetail(props,0,()=>1000);
  assert.equal(mesh.visible,false);
  renderer.propDetail(props,0,()=>0);
  assert.equal(mesh.count,count);
  assert.equal(mesh.instanceMatrix.array[12],0);
  assert.ok(batches.every(m=>m.visible));
});

test('Lite and Full request identical terrain sources, including wrapped vector neighbours', async () => {
  const world = Object.assign(Object.create(WorldTiles.prototype), {
    workers: [{}], workerReady: [true], nextId: 1, jobs: new Map(), pending: new Map(), ready: [],
    template: 'v/{z}/{x}/{y}', options: {demTemplate:'d/{z}/{x}/{y}'},
    async fetchBytes() { return new ArrayBuffer(1); },
  });
  const request = lite => new Promise(resolve => {
    world.pump = () => resolve(world.ready.shift());
    world.request('3/0/1', {z:3,x:0,y:1}, lite);
  });
  const lite = await request(true), full = await request(false);
  for (const [field,prefix] of [['vectors','v'],['demBytes','d']]) {
    const expected = [7,0,1].flatMap(x => [0,1,2].map(y => `${prefix}/3/${x}/${y}`)).sort();
    assert.deepEqual(Object.keys(lite[field]).sort(), expected);
    assert.deepEqual(Object.keys(full[field]).sort(), expected);
  }
});

test('tile jobs use a free worker with warm neighbours and keep shared source buffers attached', () => {
  const raw = new Uint8Array([5, 6, 7]).buffer;
  const job = id => ({ id, key: String(id), tile: { z: 14, x: id, y: 1 }, vectorUrl: 'centre',
    vectors: { centre: raw, west: raw }, demBytes: { east: raw, north: null } });
  const ready = [job(1), job(2), job(3)];
  const sent = [];
  const workers = [0, 1].map(worker => ({ postMessage(message, transfer) {
    sent.push({ worker, message: structuredClone(message, { transfer }) });
  } }));
  const world = Object.assign(Object.create(WorldTiles.prototype), {
    pending: new Map(ready.map(r => [r.key, r])), jobs: new Map(ready.map(r => [r.id, { key: r.key, worker: -1 }])),
    ready, workers, workerReady: [true, true], load: [0, 0], options: { grid: 16 }, uniforms: { uSkin: { value: 4 } },
    workerCache: new WeakMap([[workers[1], new Set(['west', 'east'])]]),
  });
  world.pump();
  assert.deepEqual(sent.map(r => r.worker), [1, 0]);
  assert.deepEqual(sent.map(r => r.message.options.facadeSkin), [4, 4]);
  assert.deepEqual(world.load, [1, 1]);
  assert.equal(world.ready.length, 1);
  assert.deepEqual(Object.keys(sent[0].message.vectors), ['centre']);
  assert.deepEqual(sent[0].message.demBytes, { north: null });
  assert.equal(sent[1].message.vectors.west.byteLength, 3);
  assert.equal(world.ready[0].vectors.west, raw);
  assert.equal(raw.byteLength, 3);
  assert.equal(world.workerCache.has(workers[1]), false);
});

test('a background tab holds fetched tiles until it is visible', () => {
  const document = globalThis.document;
  const job = { id: 1, key: 'tile', tile: { z: 14, x: 7808, y: 6190 } };
  const posted = [];
  const world = Object.assign(Object.create(WorldTiles.prototype), {
    pending: new Map([[job.key, job]]), jobs: new Map([[job.id, { key: job.key, worker: -1 }]]),
    ready: [job], workers: [{}], workerReady: [true], load: [0],
    post(worker, id) { posted.push({ worker, id }); },
  });
  try {
    globalThis.document = { hidden: true };
    world.pump();
    assert.equal(world.ready.length, 1);
    assert.deepEqual(posted, []);
    globalThis.document.hidden = false;
    world.pump();
    assert.equal(world.ready.length, 0);
    assert.deepEqual(posted, [{ worker: 0, id: 1 }]);
  } finally {
    if (document === undefined) delete globalThis.document;
    else globalThis.document = document;
  }
});

test('railheads stay above crossing pavement and masts fall independently of the wires', () => {
  const pbf = new PbfWriter();
  pbf.writeMessage(3, (_, layer) => {
    layer.writeStringField(1, 'transportation');
    layer.writeStringField(3, 'class');
    layer.writeStringField(3, 'subclass');
    layer.writeMessage(4, (_, value) => value.writeStringField(1, 'rail'));
    layer.writeMessage(4, (_, value) => value.writeStringField(1, 'primary'));
    layer.writeVarintField(5, 4096);
    layer.writeVarintField(15, 2);
    layer.writeMessage(2, (_, feature) => {
      feature.writePackedVarint(2, [0, 0, 1, 0]);
      feature.writeVarintField(3, 2);
      feature.writePackedVarint(4, [9, 512 * 2, 2048 * 2, 10, 3072 * 2, 0]);
    });
    layer.writeMessage(2, (_, feature) => {
      feature.writePackedVarint(2, [0, 1]);
      feature.writeVarintField(3, 2);
      feature.writePackedVarint(4, [9, 2048 * 2, 512 * 2, 10, 0, 3072 * 2]);
    });
  });
  const tile = { z: 14, x: 7808, y: 6190 };
  const data = buildWorldTile(pbf.finish().slice().buffer, tile, { dem: null, grid: 8, chunks: 1, inset: 0, region: 'Portugal' });
  const masts = data.vegetation.railMasts;
  assert.ok(masts.count > 1);
  const wires = data.roads.positions.slice();
  for (const height of [RAIL_CONTACT_HEIGHT, RAIL_CATENARY_HEIGHT]) {
    assert.ok(wires.some((value, i) => i % 3 === 1 && Math.abs(value - height) < 1e-4));
  }
  const railTriangles = [];
  for (let i = 0; i < data.roads.index.length; i += 3) {
    const corners = Array.from(data.roads.index.subarray(i, i + 3), index => index * 3);
    if (corners.some(offset => wires[offset + 1] > 1)) continue;
    for (const offset of corners) railTriangles.push(wires[offset], wires[offset + 1] + data.roads.ground[offset / 3], wires[offset + 2]);
  }
  const drawnSurface = buildRoadSurface(Float32Array.from(railTriangles));
  const mid = tileSpan(tile.z) / 2;
  for (const side of [-1, 1]) {
    const z = mid + side * 0.72 / data.metersScale;
    const pavement = surfaceHeight(data.roadSurface, mid, z);
    const head = surfaceHeight(drawnSurface, mid, z);
    assert.ok(pavement != null && head > pavement + 0.02);
  }
  const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial(), masts.count);
  mesh.instanceMatrix.array.set(masts.matrices);
  const live = { key: 'tile', tile, data, props: new Map([['railMast', [mesh]]]), propCells: null };
  const world = Object.assign(Object.create(WorldTiles.prototype), {
    tiles: new Map([[live.key, live]]), fallen: new Map(),
  });
  const x = masts.matrices[12], z = masts.matrices[14];
  const point = delta => [lngFromMercator(data.corner[0] + x), latFromMercator(data.corner[1] - z - delta)];
  const hit = world.raycastProps(point(-5), 1, point(5), 1, 1, 1);
  assert.ok(hit);
  assert.equal(data.vegetation.fell[hit.index], RAIL_MAST_KIND);
  assert.equal(world.topple(hit, 0, 12), 0);
  assert.equal(world.fallen.get(hit.key).parts[0].meshes[0], mesh);
  assert.equal(world.raycastProps(point(-5), 1, point(5), 1, 1, 1), null);
  assert.deepEqual(data.roads.positions, wires);
  mesh.geometry.dispose();
  mesh.material.dispose();
});

test('bridge geometry blocks parapets and piers, and checks vehicle height under the deck', () => {
  const pbf = new PbfWriter();
  pbf.writeMessage(3, (_, layer) => {
    layer.writeStringField(1, 'transportation');
    for (const key of ['class', 'brunnel', 'layer']) layer.writeStringField(3, key);
    for (const value of ['primary', 'bridge']) layer.writeMessage(4, (_, entry) => entry.writeStringField(1, value));
    layer.writeMessage(4, (_, entry) => entry.writeVarintField(4, 1));
    layer.writeVarintField(5, 4096);
    layer.writeVarintField(15, 2);
    layer.writeMessage(2, (_, feature) => {
      feature.writeVarintField(1, 1);
      feature.writePackedVarint(2, [0, 0, 1, 1, 2, 2]);
      feature.writeVarintField(3, 2);
      feature.writePackedVarint(4, [9, 512 * 2, 2048 * 2, 10, 3072 * 2, 0]);
    });
    layer.writeMessage(2, (_, feature) => {
      feature.writeVarintField(1, 2);
      feature.writePackedVarint(2, [0, 0]);
      feature.writeVarintField(3, 2);
      feature.writePackedVarint(4, [9, 2048 * 2, 512 * 2, 10, 0, 3072 * 2]);
    });
  });
  const tile = { z: 14, x: 7808, y: 6190 };
  const data = buildWorldTile(pbf.finish().slice().buffer, tile, { dem: null, grid: 8, chunks: 1, inset: 0, region: 'Portugal' });
  const middle = tileSpan(tile.z) / 2;
  const origin = [lngFromMercator(data.corner[0] + middle), latFromMercator(data.corner[1] - middle)];
  const world = Object.assign(Object.create(WorldTiles.prototype), {
    tiles: new Map([['bridge', { tile, data }]]), eachFootprint() {},
    landmarkGrounds: new Map(), groundAt: () => 0,
  });
  const obstacles = world.buildingsNear(origin, 180, 1);
  const slab = obstacles.find(solid => solid.bridge.bottom.every(height => height > 2.5)
    && Math.abs(solid.bridge.top[0] - solid.bridge.bottom[0] - 0.9) < 0.001);
  const edge = obstacles.find(solid => Math.abs(solid.bridge.top[0] - solid.bridge.bottom[0] - 0.7) < 0.001);
  const pier = obstacles.find(solid => solid.bridge.bottom[0] < 0);
  assert.ok(slab && edge && pier);
  const barrier = new BuildingCollisions();
  const sweep = (solid, altitude, height, stepAltitude = altitude, width) => {
    const point = solid.rings[0].reduce(([x, y], [lng, lat]) => [x + lng / 4, y + lat / 4], [0, 0]);
    barrier.update(origin, [solid]);
    return barrier.blocked(offsetPosition(point, 0, -25), offsetPosition(point, 0, 25), 0, 1,
      { altitude, height, stepAltitude, pitch: 0, width });
  };
  assert.equal(sweep(slab, 0, 1.8), false, 'a low car fits under the slab');
  assert.equal(sweep(slab, 0, 10, 2, 8), true, 'the hull of a large tank hits the underside');
  assert.equal(sweep(slab, Math.max(...slab.bridge.top) + 0.18, 10), false, 'the slab can be driven over');
  assert.equal(sweep(edge, edge.bridge.top[0] - 0.7, 10, edge.bridge.top[0] + 0.3, 8), false,
    'a tank steps over the parapet');
  assert.equal(sweep(edge, edge.bridge.top[0] - 0.7, 1.8), true, 'a car does not');
  assert.equal(sweep(pier, 0, 1.8), true, 'the pier blocks even a short car');
  assert.equal(sweep(pier, 0, 10, 1.78, 8), true, 'and a tank: it is higher than its step');
});

test('military fence closes the perimeter across roads and tile seams, and a ramp clears it', async () => {
  const { Ramp } = await import('../src/game/Ramp.ts');
  const { RAMP } = await import('../src/game/tuning.ts');
  const { FENCE_PARTS } = await import('../src/world3d/tiles/fenceStyle.ts');
  const { FELL_STRIDE } = await import('../src/world3d/tiles/vegetationTile.ts');
  const { PROP_KIND } = await import('../src/world3d/tiles/propKind.ts');
  const tile = { z: 14, x: 7808, y: 6190 };
  const options = { dem: null, grid: 8, chunks: 1, inset: 0, region: 'Portugal' };
  const build = (dx) => {
    const pbf = new PbfWriter();
    const zig = value => (value << 1) ^ (value >> 31);
    for (const [layerName, kind, type, geometry] of [
      ['landuse', 'military', 3, [9, zig(4000 - dx * 4096), zig(1984), 26, zig(192), 0, 0, zig(128), zig(-192), 0, 15]],
      ['transportation', 'primary', 2, [9, zig(3800 - dx * 4096), zig(2048), 10, zig(500), 0]],
    ]) {
      pbf.writeMessage(3, (_, layer) => {
        layer.writeStringField(1, layerName);
        layer.writeStringField(3, 'class');
        layer.writeMessage(4, (_, entry) => entry.writeStringField(1, kind));
        layer.writeVarintField(5, 4096);
        layer.writeVarintField(15, 2);
        layer.writeMessage(2, (_, feature) => {
          feature.writePackedVarint(2, [0, 0]);
          feature.writeVarintField(3, type);
          feature.writePackedVarint(4, geometry);
        });
      });
    }
    return buildWorldTile(pbf.finish().slice().buffer, { ...tile, x: tile.x + dx }, options);
  };
  const west = build(0), east = build(1), unit = tileSpan(tile.z) / 4096;
  const at = (x, z) => [lngFromMercator(west.corner[0] + x * unit), latFromMercator(west.corner[1] - z * unit)];
  const origin = at(4096, 2048);
  const world = Object.assign(Object.create(WorldTiles.prototype), {
    tiles: new Map([west, east].map(data => [data.tile.x, { tile: data.tile, data }])), eachFootprint() {},
  });
  const collisions = new BuildingCollisions();
  for (const relief of [0, 1]) {
    collisions.update(origin, world.buildingsNear(origin, 180, relief));
    for (const [from, to, heading] of [
      [at(3960, 2048), origin, Math.PI / 2], [at(4232, 2048), origin, -Math.PI / 2],
      [at(4096, 1954), origin, Math.PI], [at(4096, 2142), origin, 0],
    ]) {
      assert.equal(collisions.blocked(from, to, heading, 1, 0), true);
      assert.equal(collisions.blocked(to, from, heading + Math.PI, 1, 2.99), true);
      assert.equal(collisions.blocked(from, to, heading, 1, relief ? 3.2 : 3.01), false);
    }
    assert.equal(collisions.blocked(at(4070, 2048), at(4122, 2048), Math.PI / 2, 1, 0), false);
    assert.equal(collisions.dropSmallAt(at(4000, 2048)), false);
  }
  const panel = FENCE_PARTS.indexOf('fenceMilitaryPanel');
  assert.ok(west.vegetation.fence[panel].count > 0 && east.vegetation.fence[panel].count > 0);
  for (const data of [west, east]) {
    assert.equal(data.vegetation.fell.some((kind, i) => i % FELL_STRIDE === 0 && kind === PROP_KIND.fence), false);
  }

  const fence = at(4000, 2048);
  const vehicle = new VehicleController(offsetPosition(fence, -28, 0), 90);
  const game = {
    car: cars[0], altitude: 0, vehicle, modelPitch: 0, modelRoll: 0, driving: true, collisions,
    map: { groundAt: () => 0, isDeckAt: () => false }, water: { covers: () => false },
    hauler: { hangAltitude: null }, settings: { terrain: true }, wheelSampleTime: 0,
    isMech: () => false, audio: { land() {} },
  };
  const ground = new Ground(game);
  game.rampTool = new Ramp(game);
  game.rampTool.begin();
  game.rampTool.update(0, RAMP.maxLength / RAMP.growPerSec);
  game.rampTool.commit();
  vehicle.speed = 16;
  for (let frame = 1; frame <= 225; frame++) {
    const from = vehicle.position;
    vehicle.position = offsetPosition(from, vehicle.speed / 60, 0);
    if (ground.airborne) ground.resolveAirborneWall(from, 1);
    else {
      const step = collisions.resolve(from, vehicle.position, vehicle.heading, 1, ground.wallClearance(1));
      vehicle.position = step.position;
      if (step.stopped) vehicle.speed = 0;
    }
    ground.plantWheels(1 / 60, frame * 1000 / 60, vehicle);
  }
  assert.ok(game.rampTool.ramp.usedAt > 0);
  assert.equal(ground.airborne, false);
  assert.ok(eastNorth(fence, vehicle.position).east > 6, 'the car lands inside the base');
});

test('indexed crowns keep their silhouette and vertex budget in the existing instance batch', () => {
  const flora = createFloraModels(), floraClose = createCloseTreeModels(), floraFar = createFarFloraModels(flora);
  const index = FLORA_MODELS.indexOf('tree_round');
  const [normal, close, far] = [flora[index], floraClose[index], floraFar[index]];
  const triangles = g => g.index.count / 3;
  const leafTriangles = g => g.index.array.reduce((sum, i) => sum + g.getAttribute('aPart').getX(i), 0) / 3;
  assert.equal(leafTriangles(close), 5 * 90);
  assert.equal(leafTriangles(normal), 5 * 30);
  for (const g of [...flora, ...floraClose.filter(Boolean), ...floraFar]) {
    const count = g.getAttribute('position').count;
    assert.ok(g.index.array.every(i => i < count));
    for (const attr of Object.values(g.attributes)) {
      assert.equal(attr.count, count);
      assert.ok(attr.array.every(Number.isFinite));
    }
  }
  for (const [id, budget] of [['bush_round', 170], ['bush_dry', 70], ['hedge', 170], ['tree_round', 275]]) {
    const g = flora[FLORA_MODELS.indexOf(id)];
    assert.ok(triangles(g) <= budget && g.getAttribute('position').count <= budget, id);
  }
  assert.equal(leafTriangles(far), 5 * 20);
  const leafBox = geometry => {
    const box = new THREE.Box3(), p = new THREE.Vector3(), position = geometry.getAttribute('position'), part = geometry.getAttribute('aPart');
    for (let i = 0; i < position.count; i++) if (part.getX(i) > 0.5) box.expandByPoint(p.fromBufferAttribute(position, i));
    return box;
  };
  const [nearCrown, farCrown] = [leafBox(normal), leafBox(far)];
  for (const key of ['min', 'max']) for (const axis of ['x', 'y', 'z']) {
    assert.ok(Math.abs(nearCrown[key][axis] - farCrown[key][axis]) < 0.5, `far crown ${key}.${axis}: ${farCrown[key][axis]} against ${nearCrown[key][axis]}`);
  }
  for (let i = 0; i < FLORA_MODELS.length; i++) {
    const tris = triangles(floraFar[i]), near = triangles(flora[i]);
    assert.ok(tris <= near * 0.6, `${FLORA_MODELS[i]}: far ${tris} triangles against ${near}`);
  }
  assert.ok(floraClose.every((model, i) => Boolean(model) === FLORA_MODELS[i].startsWith('tree_')));
  const floraDistant = createFarFloraModels(flora, false);
  assert.equal(leafTriangles(floraDistant[index]), 32, 'past a kilometre or from high above, one round lump');
  // bare in winter, a tree is its limbs: the plainest shape has them too, not just a post
  const barkTriangles = g => g.index.count / 3 - leafTriangles(g);
  assert.ok(barkTriangles(floraDistant[index]) > 30 && barkTriangles(floraDistant[index]) === barkTriangles(far));
  const renderer = Object.assign(Object.create(VegetationRenderer.prototype), { flora, floraClose, floraFar, floraDistant });
  const mesh = new THREE.InstancedMesh(normal.clone(), new THREE.MeshBasicMaterial(), 12);
  mesh.userData.floraIndex = index;
  const placements = mesh.instanceMatrix;
  const shape = () => mesh.geometry.getAttribute('position');
  renderer.floraDetail(mesh, 105, 0, 1);
  assert.equal(shape(), close.getAttribute('position'));
  renderer.floraDetail(mesh, 120, 0, 1);
  assert.equal(shape(), close.getAttribute('position'));
  renderer.floraDetail(mesh, 135, 0, 1);
  assert.equal(shape(), normal.getAttribute('position'));
  renderer.floraDetail(mesh, 700, 0, 1);
  assert.equal(shape(), far.getAttribute('position'));
  // from a plane 300 m up, flying: the wood under it and 500 m all round is full trees, never the close ones
  for (const ground of [0, 250, 500]) {
    renderer.floraDetail(mesh, ground, 300, 1.75);
    assert.equal(shape(), normal.getAttribute('position'), `${ground} m ahead`);
  }
  renderer.floraDetail(mesh, 700, 300, 1.75);
  assert.equal(shape(), far.getAttribute('position'));
  renderer.floraDetail(mesh, 1200, 300, 1.75);
  assert.equal(shape(), floraDistant[index].getAttribute('position'));
  renderer.floraDetail(mesh, 700, 300, 1.75);
  assert.equal(shape(), far.getAttribute('position'));
  assert.equal(mesh.instanceMatrix, placements);
  assert.equal(mesh.count, 12);
  mesh.dispose();
  mesh.geometry.dispose();
  mesh.material.dispose();
  for (const geometry of [...flora, ...floraClose, ...floraFar, ...floraDistant]) geometry?.dispose();
});

test('the landing map opens with the car pin in its middle', () => {
  const position = [-8.42922, 40.20805];
  for (const [width, height] of [[1280, 800], [375, 740]]) {
    const camera = new MapCamera();
    Object.assign(camera.state, { width, height });
    const markers = [];
    const rig = new CameraRig({
      vehicle: { position }, altitude: 20,
      spawn: { getSpawnPosition: () => position, placeSpawnMarker: at => markers.push(at) },
      map: { viewSize: () => ({ width, height }), setScreenStream() {}, setStreamCalm() {},
        setInteractive() {}, jumpTo: view => Object.assign(camera.state, view) },
      places: { refreshMapLabels() {} }, setMapViewUi() {},
    });
    rig.showIntroMap();
    assert.deepEqual(markers, [position]);
    camera.update();
    const pin = camera.project(...position, 20);
    assert.ok(Math.abs(pin.x - width / 2) < 1 && Math.abs(pin.y - height / 2) < 1);
  }
});

test('the spawn pin is mounted outside the gameplay marker layer', () => {
  const menu = [], gameplay = [];
  const map = Object.assign(Object.create(ThreeMap.prototype), {
    markers: new Set(), placeMarker() {},
    spawnMarkerLayer: { appendChild: element => menu.push(element) },
    markerLayer: { appendChild: element => gameplay.push(element) },
  });
  const pin = { classList: { contains: cls => cls === 'spawn-marker' } };
  const service = { classList: { contains: () => false } };
  map.addMarker({ getElement: () => pin });
  map.addMarker({ getElement: () => service });
  assert.deepEqual(menu, [pin]);
  assert.deepEqual(gameplay, [service]);
});

test('while the loader covers the map, the nearest full tiles are built and the visible scene is not drawn', () => {
  const focus = [-8.8, 40.15], document = globalThis.document;
  const reach = bootReach(0, 1280, 720);
  const nearby = tilesAround(focus, reach.full, defaultWorldOptions.zoom);
  const world = Object.assign(Object.create(WorldTiles.prototype), {
    template: 'tiles', options: defaultWorldOptions, tiles: new Map(), pending: new Map(),
    jobs: new Map(), workers: [{}, {}, {}, {}], failures: new Map(), startFullRadius: Infinity,
    requests: [],
    request(key, tile, lite) { this.requests.push({ key, lite }); this.pending.set(key, { key, tile }); },
    setMaterialSide() {},
  });
  const camera = new MapCamera();
  Object.assign(camera.state, { center: focus, zoom: 16.8, pitch: 57, width: 1280, height: 720 });
  let warmPasses = 0;
  const map = Object.assign(Object.create(ThreeMap.prototype), {
    camera, world, starting: true, streamBurst: true, lastStartupFrame: -Infinity, gpuWarmQueue: [],
    sceneToMercator: new THREE.Matrix4(), clipScratch: new THREE.Matrix4(), sceneCamera: new THREE.Camera(),
    rebase() {}, warmGpu() { warmPasses++; },
  });
  Object.defineProperty(map, 'renderer', { get() { throw new Error('startup must leave the visible draw alone'); } });
  try {
    globalThis.document = { hidden: false };
    map.render();
    // the loader uses the whole crew; the first slots stay the nearest full tiles
    assert.deepEqual(world.requests.map(request => request.key), nearby.slice(0, world.requests.length).map(entry => entry.key));
    assert.ok(world.requests.length >= 2);
    assert.ok(world.requests.every(request => !request.lite));
    assert.equal(warmPasses, 1);
    map.lastStartupFrame = performance.now();
    map.render();
    assert.equal(warmPasses, 1, 'startup waits at least 32 ms before another warm pass');
  } finally {
    if (document === undefined) delete globalThis.document;
    else globalThis.document = document;
  }
});

test('before a landing map only the tile underfoot is full; on it the full ring comes up round the picked spot', () => {
  const focus = [-8.8, 40.15], picked = offsetPosition(focus, 3500, 0), zoom = defaultWorldOptions.zoom;
  const reach = bootReach(0, 1920, 1080, focus[1]);
  const world = Object.assign(Object.create(WorldTiles.prototype), {
    disposed: false, template: 'tiles', options: { ...defaultWorldOptions, maxInFlight: 99 }, mapWorkers: 99, tiles: new Map(), pending: new Map(),
    jobs: new Map(), workers: Array(33).fill({}), failures: new Map(), ringKeys: new Set(), streamPlan: null,
    speed: 0, hazeCut: 0, reachMore: 0, densityMore: 0, moveAt: 0, moveFrom: null, lastFadeMs: 0, detailAnchors: [], uploadBacklog: 0,
    bootFullRadius: reach.full, bootLiteRadius: reach.lite, startFullRadius: 0, asked: new Map(),
    request(key, tile, lite) { this.asked.set(key, lite); }, cancel() {}, unload() {}, pump() {}, freeDoomed() {}, mapCrew() {},
  });
  const share = (at, full) => world.loadShare(at, full, full, () => false);
  world.update(focus, 0, true, undefined, false, undefined, undefined, 0, true);
  assert.deepEqual([...world.asked].filter(([, lite]) => !lite).map(([key]) => key), [tilesAround(focus, 0, zoom)[0].key]);
  assert.equal(world.asked.size, tilesAround(focus, reach.lite, zoom).length);
  for (const { key, tile } of tilesAround(focus, reach.lite, zoom)) {
    world.tiles.set(key, { key, tile, waiting: [], deferred: null, fade: 1, bytes: 0, base: 0, data: { lite: world.asked.get(key) }, group: new THREE.Group() });
  }
  assert.equal(world.loadShare(focus, reach.lite, 0, () => false), 1, 'the map may open');
  assert.ok(share(picked, NEAR_DETAIL_M) < 1, 'the drive may not begin');
  assert.ok(world.carRing() >= NEAR_DETAIL_M, 'the map builds all the drive waits for');
  world.asked.clear();
  // everything the map shows is in: the builders go on with the detail round the spot offered
  world.update(focus, 0, true, undefined, false, undefined, undefined, 0, true);
  assert.deepEqual([...world.asked.keys()].sort(), tilesAround(focus, world.carRing(), zoom).slice(1).map(({ key }) => key).sort());
  assert.ok([...world.asked.values()].every(lite => !lite));
  assert.equal(world.loadShare(focus, reach.lite, 0, () => false), 1, 'and the map does not wait for it');
  // while a tile of the map has yet to be begun, it comes first
  world.asked.clear();
  const last = tilesAround(focus, reach.lite, zoom).at(-1), kept = world.tiles.get(last.key);
  world.tiles.delete(last.key);
  world.update(focus, 0, true, undefined, false, undefined, undefined, 0, true);
  assert.equal([...world.asked.keys()][0], last.key);
  world.tiles.set(last.key, kept);
  world.asked.clear();
  const sw = offsetPosition(focus, -1300, -700), ne = offsetPosition(focus, 1300, 700);
  world.update(focus, 0, false, { west: sw[0], south: sw[1], east: ne[0], north: ne[1] }, false, picked);
  const ring = tilesAround(picked, world.carRing(), zoom).map(t => t.key);
  const full = [...world.asked].filter(([, lite]) => !lite).map(([key]) => key);
  assert.ok(full.length > 1 && full.every(key => ring.includes(key)));
  assert.ok(ring.every(key => full.includes(key) || world.tiles.get(key)?.data.lite === false));
});

test('the tiles ahead are asked for before those behind, whichever way one goes', () => {
  const zoom = defaultWorldOptions.zoom, { tile } = tilesAround([-8.8, 40.15], 0, zoom)[0], [west, north] = tileCorner(tile), half = tileSpan(zoom) / 2;
  const focus = [lngFromMercator(west + half), latFromMercator(north - half)]; // the middle of a tile
  for (const [speed, flight, east, north] of [[60, 0, 0, 1], [60, 0, 0, -1], [60, 0, 1, 0], [60, 0, -1, 0], [0, 0, 0, 1], [0, 0, 0, -1]]) {
    const world = Object.assign(Object.create(WorldTiles.prototype), {
      disposed: false, template: 'tiles', options: { ...defaultWorldOptions, maxInFlight: 999 }, mapWorkers: 999, tiles: new Map(), pending: new Map(),
      jobs: new Map(), workers: Array(333).fill({}), failures: new Map(), ringKeys: new Set(), streamPlan: null,
      speed, hazeCut: 0, reachMore: 0, densityMore: 0, moveAt: 0, moveFrom: null, lastFadeMs: 0, detailAnchors: [], uploadBacklog: 0, compactUntil: 0,
      asked: new Map(),
      request(key, tile, lite) { this.asked.set(key, tile); }, cancel() {}, unload() {}, pump() {}, freeDoomed() {}, mapCrew() {},
    });
    world.update(focus, Math.atan2(east, north), false, undefined, false, undefined, undefined, flight);
    const order = [...world.asked.keys()], place = metres => {
      const at = tilesAround(offsetPosition(focus, east * metres, north * metres), 0, zoom)[0].key, i = order.indexOf(at);
      assert.ok(i >= 0, `${at} at ${metres} m, ${speed} m/s`);
      return i;
    };
    assert.ok(place(1900) < place(-1900), `${east}, ${north} at ${speed} m/s`);
  }
});

test('a jet flat out is a speed, a jump to another street is not', () => {
  const focus = [-8.8, 40.15], now = performance.now;
  const world = () => Object.assign(Object.create(WorldTiles.prototype), {
    disposed: false, template: 'tiles', options: defaultWorldOptions, tiles: new Map(), pending: new Map(),
    jobs: new Map(), workers: [{}], failures: new Map(), ringKeys: new Set(), streamPlan: null,
    speed: 0, hazeCut: 0, reachMore: 0, densityMore: 0, moveAt: 0, moveFrom: null, lastFadeMs: 0, detailAnchors: [], uploadBacklog: 0, compactUntil: 0,
    request() {}, cancel() {}, unload() {}, pump() {}, freeDoomed() {}, mapCrew() {},
  });
  let clock = 1000;
  performance.now = () => clock;
  try {
    const jet = world(), jumped = world();
    for (let i = 0; i <= 100; i++, clock += 100) jet.update(offsetPosition(focus, 0, i * 22.2), 0, false, undefined, false, undefined, undefined, 1);
    assert.ok(Math.abs(jet.speed - 222) < 6, `${jet.speed} m/s`);
    for (let i = 0; i < 20; i++, clock += 100) jumped.update(i < 10 ? focus : offsetPosition(focus, 0, 900), 0);
    assert.ok(jumped.speed < 1, `${jumped.speed} m/s`);
  } finally { performance.now = now; }
});

test('the landing map opens on what it shows and goes on building the rest; a start without it waits for all', () => {
  const focus = [-8.8, 40.15], zoom = defaultWorldOptions.zoom, reach = bootReach(4000, 1920, 1080, focus[1]);
  const world = Object.assign(Object.create(WorldTiles.prototype), {
    disposed: false, template: 'tiles', options: { ...defaultWorldOptions, maxInFlight: 999 }, mapWorkers: 999, tiles: new Map(), pending: new Map(),
    jobs: new Map(), workers: Array(333).fill({}), failures: new Map(), ringKeys: new Set(), streamPlan: null,
    speed: 0, hazeCut: 0, reachMore: 0, densityMore: 0, moveAt: 0, moveFrom: null, lastFadeMs: 0, detailAnchors: [], uploadBacklog: 0,
    bootFullRadius: reach.full, bootLiteRadius: reach.lite, bootMapRadius: reach.map, startFullRadius: 0, asked: new Map(),
    request(key, tile, lite) { this.asked.set(key, lite); }, cancel() {}, unload() {}, pump() {}, freeDoomed() {}, mapCrew() {},
  });
  const map = Object.assign(Object.create(ThreeMap.prototype), { world, meshWarming: () => false });
  const put = ({ key, tile }, lite) =>
    world.tiles.set(key, { key, tile, waiting: [], deferred: null, fade: 1, bytes: 0, base: 0, data: { lite }, group: new THREE.Group() });
  world.bootHold = focus;
  const shown = tilesAround(focus, reach.map, zoom), rest = tilesAround(focus, reach.lite, zoom).slice(shown.length);
  assert.ok(rest.length);
  for (const entry of shown) put(entry, entry.distance > 0);
  assert.equal(map.startupShare(focus), 1);
  const sw = offsetPosition(focus, -1300, -700), ne = offsetPosition(focus, 1300, 700);
  world.update(focus, 0, false, { west: sw[0], south: sw[1], east: ne[0], north: ne[1] }, false, focus);
  assert.ok(rest.every(({ key }) => world.asked.has(key)));
  // a ticket or the purgatory drives off at once: the whole disc, its look in full
  world.startFullRadius = Infinity;
  assert.ok(map.startupShare(focus) < 1);
  for (const entry of [...shown, ...rest]) put(entry, entry.distance > reach.full);
  assert.equal(map.startupShare(focus), 1);
});

test('startup shader readiness polls the outstanding programs without resubmitting them', () => {
  const steps = [];
  const program = { isReady: () => map.linked };
  const texture = new THREE.DataTexture(new Uint8Array(4), 1, 1);
  texture.needsUpdate = true;
  let bound = null;
  const map = Object.assign(Object.create(ThreeMap.prototype), {
    startupPreparation: null, linked: false,
    // the frame's own targets and passes are made in a step of their own
    postFx: { prepare() { steps.push('frame'); } },
    // the sun's shadow shaders join the programs waited on
    sunShadow: { prepare() { return []; } },
    nearShadow: { prepare() { return [{ isReady: () => map.nearLinked }]; } },
    world: { root: new THREE.Group() },
    renderer: {
      // compiled against a render target: the variant the off-screen frame draws with
      compile() { steps.push(bound ? 'compile' : 'compile on the canvas'); return [new THREE.MeshBasicMaterial({ map: texture })]; },
      getRenderTarget: () => bound,
      setRenderTarget(target) { bound = target; },
      properties: { get(value) { return value instanceof THREE.Material ? { currentProgram: program } : {}; } },
      initTexture() { steps.push('texture'); },
    },
  });
  assert.equal(map.startupProgramsReady(), false);
  assert.deepEqual(steps, ['compile']);
  assert.equal(bound, null, 'the target is put back');
  assert.equal(map.startupProgramsReady(), false);
  assert.deepEqual(steps, ['compile', 'frame']);
  assert.equal(map.startupProgramsReady(), false);
  assert.deepEqual(steps, ['compile', 'frame', 'texture']);
  assert.equal(map.startupProgramsReady(), false);
  map.linked = true;
  assert.equal(map.startupProgramsReady(), false, 'near shadows are still linking');
  map.nearLinked = true;
  assert.equal(map.startupProgramsReady(), true);
  assert.deepEqual(steps, ['compile', 'frame', 'texture']);
});

test('recorded effects alternate glass and distinguish lasers, cannons, rocket pods and saucer bolts', () => {
  const audio = new GameAudio(), played = [];
  audio.ctx = { currentTime: 0 };
  audio.sample = (name, gain, _pan, rate, duration) => played.push({ name, gain, rate, duration });
  audio.glassBreak([0, 0]);
  audio.ctx.currentTime = 1;
  audio.glassBreak([0, 0]);
  audio.ctx.currentTime = 2;
  audio.glassBreak([0, 0], true);
  audio.shot('laser');
  audio.shot('laserEyes');
  audio.shot('cannon');
  audio.shot('heavyCannon');
  audio.shot('jetLaunch');
  audio.shot('launch');
  audio.shot('bolt');
  assert.deepEqual(played.map(effect => effect.name), [
    'window-break-crash', 'window-break-sfx', 'window-break-sfx', 'zap-hiphop-a', 'zap-huntemann',
    'big-gun-blast', 'big-gun-blast', 'punch', 'missile-launch', 'missile-launch', 'bolt',
  ]);
  // a mech's or a monster's pod: the jet's recording, higher and cut short
  assert.equal(played[8].duration, undefined);
  assert.ok(played[9].rate > played[8].rate && played[9].duration > 0);
  assert.ok(played[2].gain < played[1].gain);
  assert.ok(played[6].duration > played[5].duration);
  for (const name of new Set(played.map(effect => effect.name))) {
    assert.ok(CLIPS[name], name + ' has an audio clip');
  }
});

test('marking shots at a facade window reports the first break and repeat hits', () => {
  const point = [0, 0], wall = { point, altitude: 2, normal: [0, 0, -1] };
  const events = [];
  let window = true;
  const map = Object.assign(Object.create(ThreeMap.prototype), {
    relief: true, holes: [], panes: [], triggerRepaint() {},
    world: {
      raycastBuildings: () => wall, raycastProps: () => null, raycastGlass: () => null,
      windowAt: () => window,
    },
    emit(type, payload) { events.push([type, payload]); },
  });
  const shoot = mark => map.raycastBuildings([0, -0.001], 2, [0, 0.001], 2, mark);
  assert.equal(shoot(false).glass, undefined);
  assert.deepEqual(events, []);
  assert.equal(shoot(true).glass, true);
  assert.equal(shoot(true).glass, true);
  window = false;
  assert.equal(shoot(true).glass, undefined);
  assert.deepEqual(events, [['glassbreak', { point }], ['glassbreak', { point, cracked: true }]]);
});

test('a far tile keeps back its small props until the car, or where it is taken, comes near', () => {
  const car = [37.6173, 55.7558];
  const options = { ...defaultWorldOptions };
  const live = (t) => ({ key: t.key, tile: t.tile, waiting: [], deferred: [() => {}], fade: 1, data: {} });
  const far = offsetPosition(car, 6000, 0);
  const plan = [...tilesAround(car, 400, options.zoom), ...tilesAround(far, 400, options.zoom)];
  const world = Object.assign(Object.create(WorldTiles.prototype), {
    disposed: false, template: 'tiles', options,
    tiles: new Map(plan.map(t => [t.key, live(t)])),
    pending: new Map(), jobs: new Map(), workers: [], failures: new Map(), ringKeys: new Set(),
    streamPlan: null, speed: 0, hazeCut: 0, moveAt: 0, moveFrom: null, lastFadeMs: 0, detailAnchors: [],
    request() {}, cancel() {}, unload() {}, pump() {}, freeDoomed() {},
  });
  const nearKey = tilesAround(car, 0, options.zoom)[0].key, farKey = tilesAround(far, 0, options.zoom)[0].key;
  const held = key => world.tiles.get(key).deferred !== null;
  // the map panned over the far tile: the camera is kilometres up, nothing small is drawn
  const sw = offsetPosition(far, -3000, -3000), ne = offsetPosition(far, 3000, 3000);
  world.update(far, 0, false, { west: sw[0], south: sw[1], east: ne[0], north: ne[1] }, true, car);
  assert.equal(held(nearKey), false, 'the tile under the car uploads its small props');
  assert.equal(world.tiles.get(nearKey).waiting.length, 1);
  assert.equal(held(farKey), true, 'the tile in the middle of the map keeps them back');
  assert.equal(world.tiles.get(farKey).waiting.length, 0);
  assert.equal(world.loadedAround(far, 400), false, 'nobody may arrive there before they are up');
  // a transfer there: they go up before the arrival
  world.update(car, 0, false, undefined, true, car, { at: far, radius: 400 });
  assert.equal(held(farKey), false);
  // off the map the middle of the view counts too (the menu, the fly-in: no car yet)
  const other = offsetPosition(car, 0, 9000);
  const otherTile = tilesAround(other, 0, options.zoom)[0];
  world.tiles.set(otherTile.key, live(otherTile));
  world.update(car, 0, false, undefined, true);
  assert.equal(held(otherTile.key), true);
  world.update(other, 0, false, undefined, true);
  assert.equal(held(otherTile.key), false);
});

test('the open map builds on extra workers, driving keeps to the first ones', () => {
  const started = [], stopped = [];
  const world = Object.assign(Object.create(WorldTiles.prototype), {
    disposed: false, workers: [0, 1, 2, 3].map(i => ({ id: i })), workerReady: [true, true, true, true], load: [0, 0, 0, 0],
    workerRestarts: [0, 0, 0, 0], restartTimers: new Map(), pending: new Map(), jobs: new Map(), ready: [], streamPlan: null,
    driveWorkers: 4, mapWorkers: 8, mapBuild: false, mapClosedAt: 0, starting: false, posted: [],
    startWorker(i) { started.push(i); this.workers[i] = { id: i, terminate: () => stopped.push(i) }; this.workerReady[i] = true; },
    post(worker) { this.posted.push(worker); },
  });
  const queue = (n) => { for (let i = 0; i < n; i++) { const id = world.jobs.size + 1; world.jobs.set(id, { key: `k${id}`, worker: -1 }); world.pending.set(`k${id}`, { id }); world.ready.push({ id, key: `k${id}` }); } };
  // driving: four workers whatever the backlog
  queue(12);
  world.mapCrew(false, 0);
  assert.deepEqual(started, []);
  // the map with a few tiles to build: still four
  world.pending.clear(); world.jobs.clear(); world.ready = [];
  queue(4);
  world.mapCrew(true, 1000);
  assert.deepEqual(started, []);
  // a map's worth: the extra four start, and take jobs
  queue(10);
  world.mapCrew(true, 2000);
  assert.deepEqual(started, [4, 5, 6, 7]);
  assert.equal(world.crew(), 8);
  world.pump();
  assert.deepEqual([...new Set(world.posted)].sort(), [0, 1, 2, 3, 4, 5, 6, 7]);
  assert.equal(world.posted.length, 8, 'one active build per worker');
  assert.equal(world.ready.length, 6, 'unassigned source buffers remain shared');
  // closed: new jobs go to the first four only, the extra ones finish theirs and are kept a while
  world.mapCrew(false, 3000);
  assert.equal(world.crew(), 4);
  world.load = [0, 0, 0, 0, 1, 0, 0, 0];
  world.posted = [];
  queue(8);
  world.pump();
  assert.deepEqual(world.posted, [0, 1, 2, 3]);
  world.mapCrew(false, 3000 + 5000);
  assert.deepEqual(stopped, [], 'allow a quick return to the map');
  world.mapCrew(false, 3000 + 40000);
  assert.deepEqual(stopped, [], 'one of them is still building');
  world.load[4] = 0;
  world.mapCrew(false, 3000 + 41000);
  assert.deepEqual(stopped, [4, 5, 6, 7]);
  assert.equal(world.workers.length, 4);
  assert.equal(world.load.length, 4);
});

test('map streaming expands the driving ring, cancels distant work on close, and prioritises a transfer', () => {
  const focus = [-8.8, 40.15];
  const options = { ...defaultWorldOptions };
  const ring = tilesAround(focus, options.loadRadius, options.zoom);
  const world = Object.assign(Object.create(WorldTiles.prototype), {
    disposed: false, template: 'tiles', options,
    tiles: new Map(ring.map(t => [t.key, { waiting: [], fade: 1 }])),
    pending: new Map(), jobs: new Map(), workers: [{}, {}, {}], failures: new Map(), ringKeys: new Set(),
    softKeep: new Set(), softKeepUntil: 0, softKeepAt: null,
    streamPlan: null, mapLite: false, speed: 0, hazeCut: 0, reachMore: 0, densityMore: 0, moveAt: 0, moveFrom: null,
    lastFadeMs: 0, serial: 0, requested: [], cancelled: [], requestedDetail: new Map(),
    request(key, tile, lite) { this.requested.push(key); this.requestedDetail.set(key, lite); this.pending.set(key, { id: ++this.serial, key, tile }); },
    cancel(id) { this.cancelled.push(id); },
    unload(key) { this.tiles.delete(key); },
});
const sw = offsetPosition(focus, -8000, -6500), ne = offsetPosition(focus, 8000, 6500);
const screen = { west: sw[0], south: sw[1], east: ne[0], north: ne[1] };
world.update(focus, 0, false, screen, false, focus);
assert.ok(world.requested.length, 'opening map requests tiles beyond the already loaded driving ring');
assert.ok(world.streamPlan.wanted.length > ring.length * 2);
const outer = world.streamPlan.wanted.find(t => t.distance > 6000);
world.pending.set(outer.key, { id: 999, key: outer.key, tile: outer.tile });
world.update(focus, 0, false, undefined, false, focus);
assert.ok(world.cancelled.includes(999), 'closing the map cancels unfinished distant map work');
const destination = offsetPosition(focus, 18000, 0);
const destinationKey = tilesAround(destination, options.loadRadius, options.zoom)[0].key;
world.uploadBacklog = 500;
world.pending.clear();
world.update(focus, 0, false, undefined, false, focus, { at: destination, radius: options.loadRadius, visualOnly: true }, 1);
assert.equal(world.requestedDetail.get(destinationKey), true, 'aircraft prefetch uses lightweight distant tiles');
assert.notEqual(world.streamPlan.wanted[0].key, destinationKey, 'ground beneath the aircraft is queued before far prefetch');
world.pending.clear();
world.update(focus, 0, false, undefined, false, focus, { at: destination, radius: options.loadRadius });
assert.equal(world.streamPlan.wanted[0].key, destinationKey);
assert.equal(world.requestedDetail.get(destinationKey), false, 'a real transfer still prepares full ground and roads');
assert.equal(world.loadedAround(destination, options.loadRadius), false);

const camera = new MapCamera();
Object.assign(camera.state, { center: focus, zoom: 12, pitch: 0, bearing: 0, elevation: 100, width: 1920, height: 1000 });
camera.update();
const map = Object.assign(Object.create(ThreeMap.prototype), { camera, streamCalm: true, screenStream: true, lastScreenBounds: null });
assert.equal(map.streamingCalm(), false, 'a paused flat map cannot remain starved by the blend flag');
const bounds = map.visibleGroundBounds();
const span = (bounds.east - bounds.west) * 111319 * Math.cos(focus[1] * Math.PI / 180);
assert.ok(span > 12000, 'far map edges are not silently clipped at 12 km');
map.camera.state.pitch = 57;
map.streamDestination = { at: destination, radius: 2800 };
assert.equal(map.streamingCalm(), false, 'a transfer loads even if its original camera is paused mid-blend');
});

test('a map opened from a jet covers the ground below it, not a plane at the height of the jet', () => {
  const focus = [-8.4681, 40.1467], jet = 430, valley = 40, hill = 90;
  const camera = new MapCamera();
  Object.assign(camera.state, { center: focus, zoom: 15.2, pitch: 0, bearing: 0, elevation: jet, width: 1536, height: 864 });
  camera.update();
  // The west has no tile yet: the ground under the middle of the map stands in for it.
  const map = Object.assign(Object.create(ThreeMap.prototype), { camera, lastScreenBounds: null,
    groundAt: ([lng]) => lng < focus[0] - 0.012 ? null : lng > focus[0] + 0.012 ? valley : hill });
  const { west, south, east, north } = map.visibleGroundBounds();
  const [left] = camera.unproject(0, 0, hill), [right, top] = camera.unproject(1536, 0, valley), [, bottom] = camera.unproject(1536, 864, valley);
  for (const [seen, there] of [[west, left], [east, right], [south, bottom], [north, top]]) assert.ok(Math.abs(seen - there) < 1e-4, `${seen} for ${there}`);
  assert.ok(west < camera.unproject(0, 0, jet)[0] - 0.002, 'the tiles along the edge of the screen belong to the map');
  // On a hillside above the car the rectangle does not shrink.
  map.groundAt = () => jet + 200;
  assert.equal(map.visibleGroundBounds().west, camera.unproject(0, 0, jet)[0]);
});

test('transfer readiness waits for destination uploads and their GPU fence, independently of distant map meshes', () => {
  const destination = [-8.8, 40.15];
  const group = new THREE.Group(), mesh = new THREE.Mesh();
  group.add(mesh);
  let loaded = false;
  const map = Object.assign(Object.create(ThreeMap.prototype), {
    world: { loadedAround: () => loaded, groupsAround: () => [group] },
    gpuWarmLayers: new WeakMap(), gpuWarmSubmitted: [], gpuWarmQueue: [new THREE.Mesh()],
  });
  assert.equal(map.areTilesLoadedAround(destination, 2800), false);
  loaded = true;
  map.gpuWarmLayers.set(mesh, 1);
  assert.equal(map.areTilesLoadedAround(destination, 2800), false);
  map.gpuWarmLayers.delete(mesh);
  map.gpuWarmSubmitted.push(mesh);
  assert.equal(map.areTilesLoadedAround(destination, 2800), false);
  map.gpuWarmSubmitted = [];
  assert.equal(map.areTilesLoadedAround(destination, 2800), true);
});

test('a shoreline deck can carry the bumper when the coarse bed still samples dry land', () => {
  const origin = [-8.8, 40.15], corner = [mercatorX(origin[0]), mercatorY(origin[1])];
  const roadSurface = buildRoadSurface(Float32Array.of(
    10, 5, 0, 14, 5, 0, 10, 5, 30,
    14, 5, 0, 14, 5, 30, 10, 5, 30,
  ), 0);
  const world = Object.assign(Object.create(WorldTiles.prototype), {
    options: { grid: 1 },
    liveAt: () => ({ tile: { z: 14 }, data: {
      corner, roadSurface, bridges: Float32Array.of(1),
      ground: {
        heights: Float32Array.of(5, 5, 5, 5),
        waterAreas: [{ box: [0, 0, 30, 30], rings: [[[0, 0], [30, 0], [30, 30], [0, 30]]], level: 0 }],
      },
    } }),
    waterLevelAt: () => null,
  });
  const point = [lngFromMercator(corner[0] + 12), latFromMercator(corner[1] - 3)];
  assert.equal(world.isDeckAt(...point, 4.7), false);
  assert.equal(world.isDeckAt(...point, 4.7, true), true);
  assert.equal(world.isDeckAt(...point, 0, true), false, 'under the deck');
  assert.equal(world.isDeckAt(lngFromMercator(corner[0] + 17), point[1], 4.7, true), false, 'beside the deck');
});

test('service counters cap purchases at capacity and available money, and stop charging after exit', async () => {
  const { Shops } = await import('../src/game/economy/Shops.ts');
  const { FUEL_PRICE, REPAIR_PRICE } = await import('../src/game/Fuel.ts');
  const host = {
    car: cars[0], garage: new Set([cars[0].id]), keys: new Set(['KeyW']), vehicle: { speed: 5 }, fuel: { level: 37, spec: { tank: 40 } },
    playerHp: 80, playerMaxHp: 100, playerMoney: 3 * FUEL_PRICE + 4 * REPAIR_PRICE,
  };
  const shops = new Shops(host);
  shops.openService('fuel');
  assert.equal(host.keys.size, 0);
  assert.equal(host.vehicle.speed, 0);
  shops.buyFuel(1);
  assert.equal(host.fuel.level, 38);
  shops.buyFuel();
  assert.equal(host.fuel.level, 40);
  assert.equal(host.playerMoney, 4 * REPAIR_PRICE);
  let quote;
  shops.onServiceOffer = offer => { quote = offer; };
  shops.openService('repair');
  assert.equal(quote.currentId, host.car.id);
  assert.deepEqual(quote.owned, [host.car.id]);
  shops.repairCar();
  assert.equal(host.playerHp, 84);
  assert.equal(host.playerMoney, 0);
  shops.leaveService();
  host.playerMoney = 20 * REPAIR_PRICE;
  shops.repairCar();
  assert.equal(host.playerHp, 84);
  shops.openService('repair');
  shops.repairCar();
  assert.equal(host.playerHp, 100);
  assert.equal(host.playerMoney, 4 * REPAIR_PRICE);
});

test('stations follow the current vehicle and quote the same units after a partial purchase', async () => {
  const { Shops } = await import('../src/game/economy/Shops.ts');
  const host = { keys: new Set(), vehicle: { speed: 0 }, playerMoney: 100 };
  const shops = new Shops(host);
  let offer;
  shops.onServiceOffer = value => { offer = value; };
  for (const car of cars) {
    host.car = car;
    host.fuel = new FuelTank(car.fuel, 0.5);
    const before = host.fuel.level;
    const expected = [MECH_ID, HUNTER_ID, SPIDER_ID, LIZARD_ID, DINO_ID, WORM_ID, DRAGON_ID, SAUCER_ID].includes(car.id)
      ? 'battery' : [TANK_ID, BATTLE_TANK_ID].includes(car.id) ? 'tank' : car.id === FIGHTER_ID || car.id === POLICE_COPTER_ID ? 'kerosene' : 'fuel';
    shops.openService('fuel');
    assert.equal(offer.service, expected, car.name);
    const money = host.playerMoney;
    shops.buyFuel(1);
    assert.equal(offer.service, expected);
    assert.equal(offer.level, before + 1);
    assert.equal(offer.money, money - offer.price);
    shops.leaveService();
  }
});

test('the bank caps credit and only allows a new loan after principal and interest are paid', async () => {
  const { Shops } = await import('../src/game/economy/Shops.ts');
  const { LOAN_LIMIT, LOAN_RATE } = await import('../src/game/tuning.ts');
  const host = { keys: new Set(), vehicle: { speed: 0 }, playerMoney: 0 };
  const shops = new Shops(host);
  shops.openBank();
  shops.borrow(LOAN_LIMIT + 50);
  const interest = Math.round(LOAN_LIMIT * LOAN_RATE);
  assert.equal(host.playerMoney, LOAN_LIMIT);
  assert.equal(shops.loanDebt, LOAN_LIMIT + interest);
  shops.repayLoan();
  shops.borrow(100);
  assert.equal(host.playerMoney, 0);
  assert.equal(shops.loanDebt, interest);
  host.playerMoney = interest + 5;
  shops.repayLoan();
  assert.equal(shops.loanDebt, 0);
  assert.equal(host.playerMoney, 5);
  shops.leaveBank();
  shops.borrow(100);
  assert.equal(host.playerMoney, 5);
  shops.openBank();
  shops.borrow(100);
  assert.equal(host.playerMoney, 105);
});

test('a paused tow commits the loaded camera, car and payment together', () => {
  const origin = [-8.8, 40.15], destination = [-8.7, 40.15];
  let ready = false, center = origin, paid = false, streamAt = null;
  const engine = Object.assign(Object.create(GameEngine.prototype), {
    feed: { pendingIngest: new Set(['queued']), ingestedTiles: new Set(['old']) },
    tilesIngested: true,
    transfer: new PreparedTransfer(),
    vehicle: { position: origin, heading: 0, speed: 0, throttle: 0 },
    distance: 21, pitch: 68, orbit: -16,
    settings: { terrain: true }, keys: new Set(), renderVehicle: { reset() {} },
    ground: { wheelTargets: { ready: true }, resetWading() {} }, paused: true,
    map: {
      loadRadius: 2800, areTilesLoadedAround: () => ready,
      setStreamDestination: p => { streamAt = p; }, features: () => [], groundAt: () => 20,
      setScreenStream() {}, setFocusCar() {}, jumpTo(view) { center = view.center; },
    },
    onTransfer() {}, stopGun() {}, setMapViewUi() {}, camera: { setOverviewMapNav() {} },
    spawn: { findFreeRoad: () => ({ position: destination, heading: 0 }) },
  });
  engine.placeCarAt(destination, () => { paid = true; });
  assert.deepEqual(engine.vehicle.position, origin);
  assert.equal(paid, false);
  assert.deepEqual(streamAt, destination);
  engine.tickTransfer(performance.now());
  assert.deepEqual(center, origin);
  assert.equal(engine.feed.pendingIngest.size, 1);
  assert.equal(engine.feed.ingestedTiles.size, 1);
  ready = true;
  engine.tickTransfer(performance.now());
  assert.deepEqual(engine.vehicle.position, destination);
  assert.equal(engine.feed.pendingIngest.size, 0);
  assert.equal(engine.feed.ingestedTiles.size, 0);
  assert.equal(engine.tilesIngested, false);
  assert.deepEqual([engine.distance, engine.pitch, engine.bearing], [21, 68, -16]);
  assert.ok(Math.abs(center[0] - destination[0]) < 0.001, 'camera follows the transfer in the same frame, even though simulation is paused');
  assert.equal(paid, true);
  assert.equal(streamAt, null);
});

test('hijack hints and H allow more reach from a tank than from a road car', () => {
  const origin = [0, 0];
  const compact = cars.find(car => car.id === '15');
  const tank = cars.find(car => car.id === BATTLE_TANK_ID);
  for (const [current, distance, canTake] of [[compact, 7, true], [compact, 9.8, false], [tank, 9.8, true]]) {
    const target = new VehicleController(offsetPosition(origin, 0, distance), 0);
    const sharedTraffic = Object.assign(Object.create(SharedTraffic.prototype), {
      host: { layer: () => null }, parked: [{ id: 'target', spot: 'target', controller: target, car: compact }],
      seen: new Map(), spent: new Map(),
    });
    const notices = [];
    const host = {
      mode: 'roam', driving: true, onMission: () => false, garage: new Set(),
      car: current, fuel: new FuelTank(current.fuel), vehicle: new VehicleController(origin, 0),
      renderVehicle: { reset() {} }, sharedTraffic,
      setCar(car) { this.car = car; }, say(message) { notices.push(message); },
    };
    const crime = new Heist(host);
    crime.startChase = () => {};
    crime.hijackHint();
    assert.equal(notices.length > 0, canTake);
    crime.tryHijack(1);
    assert.equal(sharedTraffic.parked.length === 0, canTake);
  }
});

test('every successful hijack calls police and slower cars get a proportional head start', () => {
  const origin = [0, 0];
  for (const maxKmh of [60, 90, 125, 350]) {
    const stolen = { ...cars.find(car => car.id === '01'), maxSpeed: maxKmh / 3.6 };
    const farChecks = [];
    const host = {
      mode: 'roam', driving: true, onMission: () => false, garage: new Set(),
      car: cars.find(car => car.id === '15'), fuel: { level: 20, spec: { tank: 50 } },
      vehicle: new VehicleController(origin, 0), renderVehicle: { reset() {} },
      sharedTraffic: {
        parkedNear: () => ({ id: 'parked', position: origin, heading: 0, car: stolen }),
        takeParked() {},
      },
      setCar(car) { this.car = car; }, onCarBought() {}, botsChanged() {},
      forgetContacts() {}, hideEventBeacons() {}, say() {},
      trafficNetwork: new TrafficRoadNetwork(), collisions: new BuildingCollisions(), water: { covers: () => false },
      map: { exaggeration: 1, world: { buildingsNear(at) { farChecks.push(metersBetween(origin, at)); return []; } } },
    };
    const crime = new Heist(host);
    crime.tryHijack(1);
    assert.equal(crime.heist?.stolen?.carId, stolen.id);
    assert.equal(host.trafficBots.length, 3);
    for (const bot of host.trafficBots) {
      const expected = 150 * Math.min(2, Math.max(1, bot.car.maxSpeed / stolen.maxSpeed));
      assert.ok(Math.abs(metersBetween(origin, bot.position) - expected) < 0.01);
    }
    assert.equal(farChecks.length > 0, maxKmh <= 90, 'distant spawns check their local buildings');
    crime.sendPolice(1, true);
    assert.ok(Math.abs(metersBetween(origin, host.trafficBots.at(-1).position) - 550) < 0.01);
    crime.startChase();
    assert.ok(host.trafficBots.every(bot => Math.abs(metersBetween(origin, bot.position) - 150) < 0.01));
  }
});

test('hijacked aircraft, tanks and service vehicles stay active until the trophy decision', () => {
  const place = { name: 'Test city', country: '', coords: [0, 0] };
  const original = cars.find(car => car.id === '15');
  for (const id of [FIGHTER_ID, POLICE_COPTER_ID, BATTLE_TANK_ID, '18']) {
    const target = cars.find(car => car.id === id);
    for (const outcome of ['keep', 'sell', 'leave chase', 'leave trophy']) {
      const selected = [], rendered = [], taken = [];
      const spot = offsetPosition(place.coords, 3, 0);
      const engine = Object.assign(Object.create(GameEngine.prototype), {
        car: original, driving: true, mode: 'roam', runReady: true, garage: new Set([original.id]),
        earnedTransport: new Set(), playerMoney: 500, playerHealthRatio: 1,
        vehicle: new VehicleController(place.coords, 0), altitude: 0,
        fighter: new Fighter(), saucer: new Saucer(), fuel: new FuelTank(original.fuel, 0.4), board: {},
        hauler: { haul: null }, renderVehicle: { reset() {} },
        map: { setFlightStream() {}, setMinimumViewDistance() {} },
        trafficNetwork: new TrafficRoadNetwork(), collisions: new BuildingCollisions(), water: { covers: () => false },
        combatLayer: { setCar: car => rendered.push(car.id) },
        sharedTraffic: {
          parkedNear: () => ({ id: 'parked', position: spot, heading: 1.2, car: target }),
          takeParked: id => taken.push(id),
        },
        coins: { collectedPickups: new Map() }, shops: { loanDebt: 0 },
        onCarBought: car => selected.push(car.id), onSpecialVehicleChange() {},
        onMission: () => false, clearEventBots() {}, onEventResult() {},
        forgetContacts() {}, hideEventBeacons() {}, showEventBeacons() {}, botsChanged() {}, say() {},
      });
      engine.ground = new Ground(engine);
      engine.map.world = { buildingsNear: () => [] };
      engine.crime = new Heist(engine);
      engine.crime.tryHijack(1);
      assert.deepEqual(taken, ['parked']);
      assert.deepEqual(engine.vehicle.position, spot);
      assert.equal(engine.vehicle.heading, 1.2);
      assert.equal(engine.car.id, id);
      assert.equal(engine.isFighter(), id === FIGHTER_ID);
      assert.equal(engine.isTank(), id === BATTLE_TANK_ID);
      assert.deepEqual(rendered, [id]);
      assert.deepEqual(selected, [], 'an unclaimed vehicle is not sent to the garage picker');
      assert.equal(engine.snapshot(place).carId, original.id);
      assert.equal(engine.snapshot(place).fuel, 0.4);
      assert.ok(!engine.garage.has(id));
      if (outcome !== 'leave chase') {
        engine.crime.endHeist();
        assert.equal(engine.car.id, id);
        assert.equal(engine.snapshot(place).carId, original.id);
      }

      if (outcome === 'keep') {
        assert.equal(engine.crime.keepSpoils(), true, 'the UI can save a newly earned vehicle immediately');
        assert.deepEqual(selected, [id]);
        assert.deepEqual(rendered, [id]);
        const save = engine.snapshot(place);
        assert.equal(save.carId, id);
        assert.ok(save.garage.includes(id) && save.earnedTransport.includes(id));
      } else {
        if (outcome === 'sell') engine.crime.sellSpoils();
        else engine.crime.abandon();
        assert.equal(engine.car.id, original.id);
        assert.equal(engine.fuel.ratio, 0.4);
        assert.deepEqual(selected, [original.id]);
        assert.deepEqual(rendered, [id, original.id]);
        assert.ok(!engine.garage.has(id));
        assert.equal(engine.playerMoney > 500, outcome === 'sell');
      }
      assert.equal(engine.crime.pendingHijack, null);
    }
  }
});

test('a tripped alarm leaves you in your own car and calls the police', () => {
  const origin = [0, 0];
  const own = cars.find(car => car.id === '15');
  const stolen = cars.find(car => car.id === '01');
  const taken = [];
  const said = [];
  const host = {
    mode: 'roam', driving: true, onMission: () => false, garage: new Set(),
    car: own, fuel: { level: 20, spec: { tank: 50 } },
    vehicle: new VehicleController(origin, 0), renderVehicle: { reset() {} },
    sharedTraffic: {
      parkedNear: () => ({ id: 'parked', position: [...origin], heading: 0, car: stolen }),
      takeParked() { taken.push('parked'); },
    },
    setCar(car) { this.car = car; }, onCarBought() {}, botsChanged() {},
    forgetContacts() {}, hideEventBeacons() {}, say(text) { said.push(text); },
    trafficNetwork: new TrafficRoadNetwork(), collisions: new BuildingCollisions(), water: { covers: () => false },
    map: { exaggeration: 1, world: { buildingsNear() { return []; } } },
  };
  const crime = new Heist(host);
  crime.tryHijack(0.05);
  assert.equal(host.car.id, '15');
  assert.deepEqual(host.vehicle.position, origin);
  assert.deepEqual(taken, []);
  assert.equal(crime.heist.stolen, undefined);
  assert.equal(crime.heist.alarm, true);
  assert.equal(host.mode, 'arena');
  assert.equal(host.trafficBots.length, 3);
  assert.equal(crime.alarmSource(performance.now()).kind, 'alarm');
  assert.ok(said.length > 0);
});

test('one hijack in ten wakes the parked car and leaves you in yours', () => {
  const origin = [0, 0];
  const own = cars.find(car => car.id === '15');
  const stolen = cars.find(car => car.id === '01');
  const roused = [];
  const said = [];
  const host = {
    mode: 'roam', driving: true, onMission: () => false, garage: new Set(),
    car: own, fuel: { level: 20, spec: { tank: 50 } },
    vehicle: new VehicleController(origin, 0), renderVehicle: { reset() {} },
    sharedTraffic: {
      parkedNear: () => ({ id: 'parked', position: [...origin], heading: 0, car: stolen }),
      rouse(id) { roused.push(id); return true; },
    },
    setCar(car) { this.car = car; }, say(text) { said.push(text); },
  };
  const crime = new Heist(host);
  crime.tryHijack(0.15);
  assert.deepEqual(roused, ['parked']);
  assert.equal(crime.heist, null);
  assert.equal(host.car.id, '15');
  assert.equal(host.mode, 'roam');
  assert.deepEqual(host.vehicle.position, origin);
  assert.ok(said.length > 0);
});

test('the first shot into a parked car trips the alarm or wakes it, and only once', () => {
  const origin = [0, 0];
  const stolen = cars.find(car => car.id === '01');
  const said = [];
  const roused = [];
  let standing = { id: 'parked', car: stolen, position: [...origin] };
  const host = {
    mode: 'roam', driving: true, vehicle: { position: origin },
    sharedTraffic: {
      parkedCar: (id) => standing && standing.id === id ? standing : null,
      rouse(id) { roused.push(id); standing = null; return true; },
    },
    say(text) { said.push(text); },
  };
  const alarm = new Heist(host);
  alarm.shotParked('parked', true, 0.05);
  assert.equal(roused.length, 0);
  assert.equal(alarm.heist, null);
  assert.equal(alarm.alarmSource(performance.now()).kind, 'alarm');
  assert.ok(said.length > 0);
  alarm.shotParked('parked', true, 0.15);
  assert.equal(roused.length, 0, 'a later shot does not roll again');

  standing = { id: 'wakes', car: stolen, position: [...origin] };
  const fight = new Heist(host);
  fight.shotParked('wakes', true, 0.15);
  assert.deepEqual(roused, ['wakes']);
  assert.equal(fight.heist, null);

  standing = { id: 'dead', car: stolen, position: [...origin] };
  const killed = new Heist(host);
  killed.shotParked('dead', false, 0.15);
  assert.deepEqual(roused, ['wakes'], 'a killing shot does not wake the wreck');
  assert.equal(killed.alarmSource(performance.now()), null);
});

test('a fast crash into a parked car wakes it one time in ten', () => {
  const origin = [0, 0];
  const stolen = cars.find(car => car.id === '01');
  const roused = [];
  let standing = { id: 'parked', car: stolen, position: [...origin] };
  const host = {
    mode: 'roam', driving: true, vehicle: { position: origin },
    sharedTraffic: {
      parkedCar: (id) => standing && standing.id === id ? standing : null,
      rouse(id) { roused.push(id); standing = null; return true; },
    },
    say() {},
  };
  const crime = new Heist(host);
  crime.ramParked('parked', 0.05);
  assert.deepEqual(roused, ['parked']);
  standing = { id: 'parked', car: stolen, position: [...origin] };
  crime.ramParked('parked', 0.05);
  assert.deepEqual(roused, ['parked'], 'the same car is rolled once');

  standing = { id: 'quiet', car: stolen, position: [...origin] };
  const miss = new Heist(host);
  miss.ramParked('quiet', 0.5);
  assert.deepEqual(roused, ['parked']);
  assert.equal(miss.heist, null);
});

test('police capture raises an arrest modal result instead of only a toast', () => {
  let result = null;
  const crime = new Heist({
    mode: 'arena', pickups: new Map(), playerMoney: 10000, playerHp: 0, playerMaxHp: 1000, mapLoaded: false,
    vehicle: { speed: 1, throttle: 1 }, renderVehicle: { reset() {} }, combatLayer: null,
    clearEventBots() {}, showEventBeacons() {}, refreshPickups() {}, nearestCivic: () => null, nearbyRoadSpot: () => null,
    audio: { explosion() {} }, onEventResult: r => { result = r; },
  });
  crime.heist = { cash: 123 };
  crime.arrest();
  assert.equal(result.kind, 'arrest');
  assert.equal(result.won, false);
  assert.ok(result.name.length > 0);
  assert.ok(result.cash >= 123);
});

test('mission starts and their edge arrows disappear at the 1 km ruler and return on zoom in', () => {
  const center = [-8.42, 40.2];
  const map = Object.assign(Object.create(ThreeMap.prototype), { camera: new MapCamera(), groundAt: () => null });
  Object.assign(map.camera.state, { center, width: 1913, height: 970, zoom: 12 });
  const tip = () => ({
    element: { style: { setProperty() {} }, classList: { contains: name => name === 'mission-indicator', toggle() {} } },
    arrow: { style: {} }, distance: {},
  });
  const game = Object.assign(Object.create(GameEngine.prototype), {
    map, overviewTarget: 1, driving: true, mode: 'roam', vehicle: { position: center },
    car: cars[0], garage: new Set(), crime: {}, race: {}, hauler: {},
    wanted: { syncMarkers() {} }, pins: { list: [], syncPointers() {} },
    indicatorLayer() {}, setMapPinRange() {},
  });
  game.jobs = new Jobs(game);
  for (const pin of Object.values(game.jobs.jobPins)) pin.range = () => {};
  const board = game.board = new Missions(game);
  const element = { style: { setProperty() {} }, querySelector() {} };
  const arrow = tip(), far = offsetPosition(center, 0, 18000);
  board.missions = [{ id: 'r', kind: 'race', label: 'Race', position: far }];
  board.missionMarkers.set('r', { getElement: () => element, setLngLat() {}, setAltitude() {} });
  board.missionTypeIndicators.set('race', arrow);
  board.focusIndicator = tip();
  game.mapScale = measureMapScale(map);
  board.ensureEventMarkers();
  assert.equal(element.style.display, 'none');
  for (const [zoom, meters, visible] of [[13, 500, true], [12, 1000, false], [11, 2500, false], [13, 500, true]]) {
    map.camera.state.zoom = zoom;
    game.mapScale = measureMapScale(map);
    assert.equal(game.mapScale.meters, meters);
    board.updateEventMarkers();
    assert.equal(element.style.display, visible ? '' : 'none');
    assert.equal(arrow.element.style.display, visible ? 'flex' : 'none');
  }
  map.camera.state.zoom = 12;
  game.mapScale = measureMapScale(map);
  board.errand = { kind: 'delivery', goal: far };
  const goal = tip();
  board.errandIndicators.set('goal', goal);
  board.updateEventMarkers();
  assert.equal(goal.element.style.display, 'flex', 'the active delivery still has directions');
});

test('paused map population follows the inspected area, keeps starts apart and preserves an active mission', () => {
  let focus = [-8.8, 40.15], active = false;
  const bounds = () => {
    const sw = offsetPosition(focus, -2000, -1600), ne = offsetPosition(focus, 2000, 1600);
    return { west: sw[0], south: sw[1], east: ne[0], north: ne[1] };
  };
  const features = () => missionAreas(bounds()).map(area => ({ properties: { class: 'minor' }, geometry: {
    type: 'LineString', coordinates: [offsetPosition(area.at, -100, 0), offsetPosition(area.at, 100, 0)],
  } }));
  const game = { beastsOpen: () => true,
    mode: 'roam', driving: true, paused: true, vehicle: { position: focus },
    transfer: new PreparedTransfer(), carShoots: () => true, isMech: () => false, isFighter: () => false,
    mapInspecting: () => true,
    map: {
      visibleGroundBounds: bounds, groundAt: () => 10, waterLevelAt: () => null,
      world: { tileKeys: () => tilesAround(focus, 6000, 14).map(t => t.key), featuresOf: features },
    },
  };
  const engine = new Missions(game);
  Object.assign(engine, { onMission: () => active, syncMissionVisuals() {} });
  engine.refillMissions();
  assert.ok(engine.missions.length);
  for (const { id, kind } of engine.missions) {
    const [, , tile, slot] = id.split(':');
    const [, x, y] = tile.split('/').map(Number);
    assert.equal(kind, sharedKind(x, y, Number(slot)));
  }
  const originalIds = engine.missions.map(m => m.id);
  engine.missionPopulationAt = 0;
  engine.refillMissions();
  assert.deepEqual(engine.missions.map(m => m.id), originalIds, 'an unchanged map does not shuffle its starts');
  focus = offsetPosition(focus, 12000, 0);
  game.vehicle.position = focus;
  engine.missionPopulationAt = 0;
  engine.refillMissions();
  assert.ok(engine.missions.length);
  assert.ok(engine.missions.every(m => !originalIds.includes(m.id)));
  const movedIds = engine.missions.map(m => m.id);
  active = true;
  focus = offsetPosition(focus, 12000, 0);
  engine.missionPopulationAt = 0;
  engine.refillMissions();
  assert.deepEqual(engine.missions.map(m => m.id), movedIds);
});

test('online players share fixed mission slots and lose a marker after somebody claims it', () => {
  const here = [-8.42, 40.2];
  const tile = tileAt(...here, 14);
  const [x, y] = tileCorner(tile), span = tileSpan(tile.z);
  const bounds = { west: lngFromMercator(x), east: lngFromMercator(x + span),
    south: latFromMercator(y - span), north: latFromMercator(y) };
  const features = missionAreas(bounds).map(({ at }) => ({
    properties: { class: 'minor' }, geometry: {
      type: 'LineString', coordinates: [offsetPosition(at, -30, 0), offsetPosition(at, 30, 0)],
    },
  }));
  const makeBoard = (id, fighter, focus) => {
    const game = { players: { id: () => id }, mode: 'roam', driving: true, vehicle: { position: focus },
      transfer: new PreparedTransfer(), carShoots: () => true, isMech: () => false, isFighter: () => fighter,
      storyOpen: () => false, futureOpen: () => false, mapInspecting: () => true,
      map: { visibleGroundBounds: () => bounds, world: {
        tileKeys: () => [`${tile.z}/${tile.x}/${tile.y}`], featuresOf: () => features,
      } } };
    const board = new Missions(game);
    Object.assign(board, { onMission: () => false, syncMissionVisuals() {} });
    board.refillMissions();
    return board;
  };
  const road = makeBoard('p1', false, here);
  const air = makeBoard('p2', true, offsetPosition(here, 150, 100));
  const groundArenas = road.missions.filter(mission => mission.kind === 'arena');
  assert.ok(groundArenas.length);
  assert.deepEqual(air.missions.filter(mission => mission.kind === 'arena'), groundArenas);
  assert.ok(road.missions.some(mission => mission.kind === 'race'));
  assert.ok(!air.missions.some(mission => mission.kind === 'race'));
  const claimed = groundArenas[0].id;
  air.receiveClaims([claimed]);
  assert.ok(!air.missions.some(mission => mission.id === claimed));
  air.refillMissions();
  assert.ok(!air.missions.some(mission => mission.id === claimed));
});

test('switching vehicle types preserves every compatible fixed slot', () => {
  const here = [-8.8, 40.15];
  const sw = offsetPosition(here, -2000, -1600), ne = offsetPosition(here, 2000, 1600);
  const bounds = { west: sw[0], south: sw[1], east: ne[0], north: ne[1] };
  const roads = missionAreas(bounds).flatMap(({ at }) => [0, 320].map(north => ({
    properties: { class: 'minor' }, geometry: {
      type: 'LineString', coordinates: [offsetPosition(at, -120, north), offsetPosition(at, 120, north)],
    },
  })));
  const game = {
    mode: 'roam', vehicle: { position: here }, car: { id: MECH_ID }, transfer: new PreparedTransfer(),
    storyOpen: () => true, futureOpen: () => true, storyWins: 0,
    isMech: id => id === MECH_ID, isFighter: id => id === FIGHTER_ID,
    mapInspecting: () => true,
    map: { visibleGroundBounds: () => bounds, groundAt: () => 10, waterLevelAt: () => null,
      world: { tileKeys: () => tilesAround(here, 6000, 14).map(t => t.key), featuresOf: () => roads } },
  };
  const board = new Missions(game);
  Object.assign(board, { onMission: () => false, syncMissionVisuals() {} });
  board.refillMissions();
  const original = [...board.missions];
  assert.ok(original.length);
  assert.ok(original.some(m => m.kind === 'arena'));

  game.car = { id: FIGHTER_ID };
  board.syncArenaAvailability(MECH_ID, FIGHTER_ID);
  board.refillMissions();
  assert.deepEqual(board.missions.filter(m => m.kind !== 'future' && m.kind !== 'ufo'), original);
  assert.ok(board.missions.some(m => m.kind === 'future'));
  board.missionPopulationAt = 0;
  board.missionPopulationKey = '';
  board.refillMissions();
  assert.deepEqual(board.missions.filter(m => m.kind !== 'future' && m.kind !== 'ufo'), original);

  game.car = { id: MECH_ID };
  board.syncArenaAvailability(FIGHTER_ID, MECH_ID);
  board.refillMissions();
  assert.deepEqual(board.missions, original);
});

test('a declined start waits for departure, even when the clock jumps while parked', () => {
  const marker = { id: 'm:collect:14/7808/6190:1', kind: 'collect', position: [-8.42, 40.2] };
  let offers = 0;
  const game = {
    driving: true, mode: 'roam', vehicle: { position: [...marker.position] }, crime: {}, wanted: { update() {} },
    jobs: { updateTaxi() {}, updateAmbulance() {}, updateFire() {}, updateImpound() {}, updateBus() {} },
    isFighter: () => false, race: { cancelPreparation() {} }, onEventOffer(offer) { if (offer) offers++; },
  };
  const board = new Missions(game);
  Object.assign(board, { missions: [marker], onMission: () => false, refillMissions() {} });
  board.updateEvents(1 / 60);
  assert.equal(offers, 1);
  board.declineEvent();
  board.updateEvents(60);
  assert.equal(offers, 1);
  game.vehicle.position = offsetPosition(marker.position, 100, 0);
  board.updateEvents(1 / 60);
  game.vehicle.position = [...marker.position];
  board.updateEvents(1 / 60);
  assert.equal(offers, 2);
});

test('garage cycling during a mission skips incompatible vehicles without dropping the active mission', () => {
  const car = id => cars.find(entry => entry.id === id);
  const selected = [];
  const game = {
    mode: 'arena', driving: true, paused: false, car: car(FIGHTER_ID),
    crime: {}, wanted: {}, jobs: { fire: {}, taxi: {}, ambulance: {}, busTour: {} },
    isFighter: id => id === FIGHTER_ID, isMech: id => id === MECH_ID,
    carShoots: id => id !== '18', canFightFires: id => id === MECH_ID || id === '18',
    garage: new Set(['15', BATTLE_TANK_ID, FIGHTER_ID]),
    setCar(next) { this.car = next; },
    onCarBought: next => selected.push(next.id), say() {},
  };
  const board = new Missions(game);
  game.canChangeVehicle = id => board.canChangeVehicle(id);
  const dealer = new Dealership(game);
  board.raiderInvasion = { missionKind: 'future' };
  board.activeMissionId = 'future-1';
  const active = board.raiderInvasion;
  dealer.swapCar(1);
  dealer.swapCar(-1);
  assert.deepEqual(selected, [BATTLE_TANK_ID, FIGHTER_ID]);
  assert.equal(board.raiderInvasion, active);
  assert.equal(board.activeMissionId, 'future-1');
  dealer.open = true;
  dealer.buy('15');
  assert.equal(game.car.id, FIGHTER_ID);

  board.raiderInvasion = null;
  game.mode = 'race';
  assert.equal(board.canChangeVehicle('15'), true);
  assert.equal(board.canChangeVehicle(FIGHTER_ID), false);
  game.mode = 'roam';
  game.jobs.fire.active = true;
  assert.equal(board.canChangeVehicle(MECH_ID), true);
  assert.equal(board.canChangeVehicle('18'), true);
  assert.equal(board.canChangeVehicle('15'), false);
});

test('the invasion saucer is 100 metres across and raids independently of the player', () => {
  const origin = [-8.8, 40.15];
  const ground = () => 30;
  const flight = new InvasionFlight(origin, 0, ground, 30, () => 0.5);
  assert.ok(Math.abs(metersBetween(origin, flight.pose.position) - 1500) < 0.1);
  for (const [random, expected] of [[0, 1000], [0.999, 1999]]) {
    const edge = new InvasionFlight(origin, 0, ground, 30, () => random);
    assert.ok(Math.abs(metersBetween(origin, edge.pose.position) - expected) < 0.25);
  }
  assert.equal(UFO_HP, 10_000);
  const ufo = buildUfo();
  const bounds = new THREE.Box3();
  const chromeShells = ufo.hull.children.filter(part => part.material?.uniforms?.reflectance);
  assert.equal(chromeShells.length, 4);
  for (const part of chromeShells) bounds.expandByObject(part);
  assert.ok(Math.abs(bounds.max.x - bounds.min.x - UFO_RADIUS * 2) < 0.01);
  const smoothShells = ufo.hull.children.filter(part => part.geometry?.type === 'LatheGeometry');
  assert.ok(smoothShells.length >= 5 && smoothShells.every(part => part.geometry.parameters.segments >= 96));
  const glow = smoothShells.find(part => part.material.alphaMap && part.material.blending === THREE.AdditiveBlending);
  assert.equal(glow.material.depthWrite, false);
  assert.equal(glow.material.toneMapped, false);
  const glowBounds = new THREE.Box3().setFromObject(glow);
  assert.ok(glowBounds.max.x > UFO_RADIUS + 2);
  const aura = ufo.hull.children.find(part => part.geometry?.type === 'SphereGeometry');
  assert.equal(aura.material.side, THREE.BackSide);
  assert.equal(aura.material.depthTest, true);
  assert.equal(aura.material.depthWrite, false);
  const auraBounds = new THREE.Box3().setFromObject(aura);
  assert.ok(auraBounds.max.x > glowBounds.max.x && auraBounds.max.y > bounds.max.y);
  const hit = intersectUfo({ e: 0, n: -250, u: 74 }, { e: 0, n: 1, u: 0 }, { e: 0, n: 0, u: 74 });
  assert.ok(Math.abs(hit - 200) < 1e-6);
  const beamStarts = [];
  const initial = flight.pose.position;
  for (let i = 1; i <= 300; i++) {
    if (flight.update(0.05, ground, false)) beamStarts.push(i * 0.05);
    ufo.update(i * 50, -74, flight.pose.phase);
    assert.equal(ufo.beam.visible, flight.pose.phase !== 'hover');
  }
  assert.ok(metersBetween(initial, flight.pose.position) > 50);
  assert.ok(Math.abs(beamStarts[0] - 7.5) <= 0.06);
});

test('the spider can cable', () => {
  assert.ok(canCable(SPIDER_ID));
});

test('Shift+A/D sidesteps with planted feet on both bipeds and wall walkers', () => {
  const origin = [-8.8, 40.15], dt = 1 / 60;
  const right = new Set(['ShiftLeft', 'KeyD']), left = new Set(['ShiftRight', 'KeyA']);
  for (const model of [buildMech(), buildDinoMech('#8795a3')]) {
    const body = new VehicleController(origin, 0), rig = new MechRig(model);
    const { speed, turnRate } = model.build.chassis;
    let steps = 0, plantedFrames = 0;
    let previousFeet = [];
    for (let i = 0; i < 210; i++) {
      body.walk(dt, right, speed, turnRate);
      rig.update(dt, body.position, body.heading, 0, body.speed, () => 0, null);
      if (rig.stomp) steps++;
      const feet = rig.plantedFeet();
      if (feet.some(foot => previousFeet.some(previous => metersBetween(previous.position, foot.position) < 0.01))) plantedFrames++;
      previousFeet = feet;
    }
    assert.equal(body.heading, 0);
    assert.ok(body.position[0] > origin[0] && Math.abs(body.position[1] - origin[1]) < 1e-8);
    assert.ok(steps >= 3 && plantedFrames > 100);
    body.walk(dt, new Set(['KeyD']), speed, turnRate);
    assert.ok(body.heading > 0);
  }

  const world = { ground: () => 0, roof: () => null, wall: () => null };
  const contact = position => ({ position, altitude: 0, normal: new THREE.Vector3(0, 1, 0) });
  for (const lizard of [false, true]) {
    const body = new VehicleController(origin, 0), walker = new Spider();
    const model = lizard ? buildLizard('#254d83') : buildSpider('#254d83');
    const rig = new SpiderRig(model);
    let plantedFrames = 0, lifted = false, steps = 0;
    const feet = [], previous = [];
    const originalPose = model.pose;
    model.pose = (index, point, normal) => {
      feet[index] = offsetPosition(body.position, -point.x * model.root.scale.x, point.z * model.root.scale.x);
      lifted ||= point.y > 0.35;
      originalPose(index, point, normal);
    };
    for (let i = 0; i < 180; i++) {
      walker.step(dt, body, 0, left, world, lizard);
      if (rig.update(dt, body.position, body.heading, 0, 0, contact, null) === 'ground') steps++;
      if (feet.some((point, i) => previous[i] && metersBetween(point, previous[i]) < 0.01)) plantedFrames++;
      previous.splice(0, previous.length, ...feet);
    }
    assert.equal(body.heading, 0);
    assert.ok(body.position[0] < origin[0] && Math.abs(body.position[1] - origin[1]) < 1e-8);
    assert.ok(lifted && steps >= 3 && plantedFrames > 100);
    walker.step(dt, body, 0, new Set(['KeyA']), world, lizard);
    assert.ok(body.heading < 0);
  }
});

test('the four-legged lizard keeps its takeoff speed and steers in a shorter 12-meter jump', async () => {
  const here = [-8.8, 40.15];
  const car = cars.find(entry => entry.id === LIZARD_ID);
  assert.ok(BATTLE_UNITS.has(LIZARD_ID));
  const preview = await loadCar(car);
  assert.ok(preview.getObjectByName('lizard-spine'));
  const model = buildLizard('#254d83');
  const rig = new SpiderRig(model);
  assert.equal(LIZARD_SCALE, 0.7);
  assert.ok(model.root.scale.equals(new THREE.Vector3(0.7, 0.7, 0.7)));
  assert.ok(Math.abs(car.length - (23 + 1.51) * 0.7 * 0.82) < 1e-9);
  // the lizard keeps its own livery whatever paint it is handed: the T-rex's near-black hull
  assert.equal(model.armor.color.getHexString(), DINO_COLORS.hull.slice(1));
  assert.equal(model.legData.length, 4);
  const [front, , hind] = model.legData;
  assert.ok(Math.abs(front.hip.z - (model.rear.position.z + hind.hip.z) - 6.04 * 1.25 * LIZARD_BODY_LENGTH) < 1e-9);
  assert.ok(model.legData.every(leg => leg.thigh === 2.7 * 0.67 && leg.shin === 3.15 * 0.67));
  // the lizard lays mines instead of firing rockets
  assert.equal(model.rocketMuzzles.length, 0);
  assert.equal(model.tail.length, 7);
  const body = new VehicleController(here, 0), lizard = new Spider();
  const plain = { ground: () => 0, roof: () => null, wall: () => null };
  const keys = new Set(['KeyW']);
  let altitude = 0;
  for (let i = 0; i < 120; i++) altitude = lizard.step(1 / 60, body, altitude, keys, plain, true);
  assert.ok(Math.abs(body.speed - LIZARD_SPEED) < 0.1);
  const contact = (position) => ({ position, altitude: 0, normal: new THREE.Vector3(0, 1, 0) });
  const sight = { position: offsetPosition(body.position, -15, 28), altitude: 1 };
  for (let i = 0; i < 100; i++) {
    if (i === 65) keys.add('KeyD');
    altitude = lizard.step(1 / 60, body, altitude, keys, plain, true);
    rig.update(1 / 60, body.position, body.heading, altitude, 0, contact, sight);
  }
  assert.ok(Math.abs(body.speed * 3.6 - 200) < 0.1 && altitude === 0 && !lizard.airborne);
  assert.ok(Math.abs(model.rear.rotation.y) > 0.24);
  assert.ok(Math.abs(model.neck.rotation.y) > 0.1 && Math.abs(model.head.rotation.y) > 0.1);
  assert.ok(Math.abs(model.tail[0].rotation.y - model.tail[6].rotation.y) > 0.05);
  const face = rig.partEnu(model.fireMuzzle, body.heading);
  const muzzle = model.fireMuzzle.getWorldPosition(new THREE.Vector3());
  assert.ok(Math.abs(face.u - muzzle.y) < 1e-6);
  assert.ok(Math.abs(Math.hypot(face.e, face.n) - Math.hypot(muzzle.x, muzzle.z)) < 1e-6);

  const runSpeed = body.speed, oldHeading = body.heading, jumpStartDistance = body.distance;
  altitude = lizard.step(1 / 60, body, 0, new Set(['Space']), plain, true);
  assert.ok(altitude > 0 && lizard.airborne && Math.abs(body.speed - runSpeed) < 0.001);
  const toes = model.root.getObjectsByProperty('name', 'lizard-toes');
  const frontSpan = () => Math.abs(toes[1].position.x - toes[0].position.x);
  const legLength = () => (toes[0].position.z + toes[1].position.z - toes[2].position.z - toes[3].position.z) / 2;
  const poseJump = () => rig.update(1 / 60, body.position, body.heading, altitude, lizard.pitch, contact, null,
    { crouch: lizard.crouch, airborne: lizard.airborne, jumpSpread: lizard.jumpSpread });
  poseJump();
  const takeoffSpan = frontSpan(), takeoffLength = legLength();
  let peak = altitude, widest = takeoffSpan, longest = takeoffLength, landingSpan = Infinity;
  for (let i = 0; i < 128 && lizard.airborne; i++) {
    altitude = lizard.step(1 / 60, body, altitude, i < 24 ? new Set(['KeyD']) : new Set(), plain, true);
    peak = Math.max(peak, altitude);
    poseJump();
    if (lizard.airborne) {
      widest = Math.max(widest, frontSpan());
      longest = Math.max(longest, legLength());
      if (peak > 11 && altitude < 1) landingSpan = frontSpan();
    }
  }
  assert.ok(Math.abs(peak - 12) < 0.05);
  assert.ok(Math.abs(body.distance - jumpStartDistance - 70.6) < runSpeed / 60);
  assert.ok(widest > takeoffSpan + 1 && Math.abs(landingSpan - takeoffSpan) < 0.2);
  assert.ok(longest > takeoffLength + 0.9);
  assert.ok(body.heading > oldHeading + 0.65 && Math.abs(body.speed - runSpeed) < 0.001);
  assert.equal(altitude, 0);

  const wallPoint = offsetPosition(here, 0, 1);
  const wall = { ground: () => 0, roof: p => p[1] >= wallPoint[1] ? 29 : null,
    wall: (from, to, at) => from[1] < wallPoint[1] && to[1] >= wallPoint[1] && at <= 29
      ? { point: [from[0], wallPoint[1]], altitude: at, normal: [0, 0, -1] } : null };
  body.position = here;
  body.speed = body.heading = 0;
  lizard.reset();
  altitude = 0;
  for (let i = 0; i < 105; i++) altitude = lizard.step(1 / 60, body, altitude, new Set(['KeyW']), wall, true);
  assert.ok(lizard.climbing && altitude > 21);
  const attachedAt = [...body.position];
  altitude = lizard.step(1 / 60, body, altitude, new Set(), wall, true);
  altitude = lizard.step(1 / 60, body, altitude, new Set(['Space']), wall, true);
  assert.ok(!lizard.climbing && lizard.airborne);
  for (let i = 0; i < 20; i++) altitude = lizard.step(1 / 60, body, altitude, new Set(['Space']), wall, true);
  assert.ok(metersBetween(attachedAt, body.position) > 3);
});

test('a jumping lizard grabs a facade with the front feet before bringing up the hind feet', () => {
  const here = [-8.8, 40.15], edge = offsetPosition(here, 0, 17)[1];
  const world = { ground: () => 0, roof: p => p[1] >= edge ? 30 : null,
    wall: (from, to, at) => from[1] < edge && to[1] >= edge && at <= 30
      ? { point: [from[0], edge], altitude: at, normal: [0, 0, -1] } : null };
  const body = new VehicleController(here, 0), lizard = new Spider();
  const model = buildLizard('#254d83'), rig = new SpiderRig(model);
  const toes = model.root.getObjectsByProperty('name', 'lizard-toes');
  const onWall = toe => metersBetween(offsetPosition(body.position, 0, toe.position.z * LIZARD_SCALE), [body.position[0], edge]) < 0.06;
  const footing = (p, at, _heading, pitch) => pitch > 1
    ? { position: [p[0], edge], altitude: at, normal: new THREE.Vector3(0, 0, -1) }
    : { position: p, altitude: 0, normal: new THREE.Vector3(0, 1, 0) };
  const footfalls = [];
  let altitude = 0;
  const step = keys => {
    altitude = lizard.step(1 / 60, body, altitude, new Set(keys), world, true);
    const footfall = rig.update(1 / 60, body.position, body.heading, altitude, lizard.pitch, footing, null,
      { crouch: 0, airborne: lizard.airborne, jumpSpread: lizard.jumpSpread, wallGrip: lizard.wallGrip });
    if (footfall) footfalls.push(footfall);
  };
  body.speed = 42;
  step(['Space']);
  for (let i = 0; i < 60 && !lizard.wallGrip; i++) step([]);
  assert.ok(lizard.wallGrip && lizard.climbing && !lizard.airborne && altitude > 4);
  assert.deepEqual(footfalls, []);
  for (let i = 0; i < 11; i++) step([]);
  assert.ok(toes.slice(0, 2).every(onWall) && toes.slice(2).every(toe => !onWall(toe)));
  assert.deepEqual(footfalls, ['wall']);
  for (let i = 0; i < 14; i++) step([]);
  assert.ok(toes.every(onWall) && body.position[1] < edge);
  assert.deepEqual(footfalls, ['wall', 'wall']);
  for (let i = 0; i < 30; i++) step([]);
  assert.ok(lizard.climbing && !lizard.wallGrip && body.speed === 0);
  const grabbedAt = altitude;
  step(['KeyW']);
  assert.ok(altitude > grabbedAt);
  step(['Space']);
  assert.ok(lizard.airborne && !lizard.climbing);
});

test('a lizard climbs over a parked car without shoving it and can plant a foot on its roof', () => {
  const here = [-8.8, 40.15], parkedAt = offsetPosition(here, 0, 9);
  const body = new VehicleController(here, 0), lizard = new Spider();
  const parked = { id: 'parked', car: cars.find(car => car.id === '17'), controller: new VehicleController(parkedAt, 0) };
  const game = { vehicle: body, car: cars.find(car => car.id === LIZARD_ID), altitude: 0, hauler: {}, trafficBots: [],
    sharedTraffic: { drivenBodies: () => [], parkedBodies: () => [parked] } };
  const combat = new Combat(game);
  const carSupport = at => {
    const { east, north } = eastNorth(parkedAt, at);
    return carStepRise(north, east, parked.car.length, 2, 1.55) || null;
  };
  const world = { ground: () => 0, roof: () => null, wall: () => null, carSupport };
  const model = buildLizard('#254d83'), rig = new SpiderRig(model), keys = new Set(['KeyW']);
  const footing = position => {
    const top = carSupport(position);
    return { position, altitude: top ?? 0, normal: new THREE.Vector3(0, 1, 0), onVehicle: top != null };
  };
  let peak = 0, braked = false, plantedOnRoof = false;
  const originalPose = model.pose;
  model.pose = (index, point, normal) => {
    const at = offsetPosition(body.position, -point.x * LIZARD_SCALE, point.z * LIZARD_SCALE);
    const top = carSupport(at);
    if (top > 0.9 && Math.abs(top - game.altitude - point.y * LIZARD_SCALE) < 0.03) plantedOnRoof = true;
    originalPose(index, point, normal);
  };
  body.speed = LIZARD_SPEED;
  for (let i = 0; i < 120 && eastNorth(parkedAt, body.position).north < 7; i++) {
    game.altitude = lizard.step(1 / 60, body, game.altitude, keys, world, true);
    combat.resolveVehicleContacts(1000 + i * 1000 / 60);
    rig.update(1 / 60, body.position, body.heading, game.altitude, lizard.pitch, footing, null,
      { crouch: 0, airborne: lizard.airborne, jumpSpread: lizard.jumpSpread });
    peak = Math.max(peak, game.altitude);
    if (game.altitude > 0.5 && body.speed <= 8.1) braked = true;
  }
  assert.ok(braked && peak >= 1.5 && plantedOnRoof, `braked=${braked}; peak=${peak}; planted=${plantedOnRoof}`);
  assert.ok(eastNorth(parkedAt, body.position).north >= 7 && game.altitude === 0);
  assert.deepEqual(parked.controller.position, parkedAt);
});

test('a worm crater fits the slope and the open edges of a viaduct without changing shared geometry', async () => {
  const { buildCrater, fitCraterToDeck } = await import('../src/rendering/vehicleLayer/wormModel.ts');
  const group = buildCrater(172, true), other = buildCrater(173, true);
  const shared = other.children[0].geometry, original = shared.attributes.position.array.slice();
  const fit = fitCraterToDeck(group, (east, north) => east < -2 || east > 4 ? null : north * 0.1);
  assert.notEqual(fit, shared);
  assert.equal(fit.index.count, shared.index.count);
  const p = fit.attributes.position;
  for (let i = 0; i < p.count; i++) {
    assert.ok(p.getX(i) >= -4.001 && p.getX(i) <= 2.001);
    assert.ok(Math.abs(p.getY(i) - p.getZ(i) * 0.1) < 1e-5);
  }
  for (const piece of group.children.slice(1)) {
    if (piece.visible) assert.ok(piece.position.x >= -4 && piece.position.x <= 2);
  }
  assert.deepEqual(shared.attributes.position.array, original);
  fit.dispose();
});

test('wall walkers catch a thin bridge support but can pass below the free span', () => {
  const home = [0,0], p = (x,y) => offsetPosition(home,x,y);
  const collisions = new BuildingCollisions();
  const box = (x, y, w, d, bottom, top, deck) => ({
    rings: [[p(x,y),p(x+w,y),p(x+w,y+d),p(x,y+d)]], crest: 0,
    roof: {peak:0,eaves:0,half:0,ridgeA:null,ridgeB:null},
    bridge: { bottom:[bottom,bottom], top:[top,top], deck },
  });
  collisions.update(home, [box(-8,18,16,40,11,12,true), box(-3,18,6,0.2,-1,11,false)]);
  const map = { world: { raycastBuildings: () => null }, exaggeration: 1,
    groundAt: (q,h) => q[1] >= p(0,18)[1] && h >= 9 ? 12 : 0, isDeckAt: (_,h) => h === 12 };
  const wall = (a,b,h) => GameEngine.prototype.climbWall.call({collisions,map},a,b,h);
  assert.equal(wall(p(5,15),p(5,22),1),null);
  assert.equal(wall(p(5,15),p(5,22),11.5).top,12);
  assert.equal(wall(p(0,15),p(0,22),1).normal[2],-1);
  for (const lizard of [false,true]) {
    const body = new VehicleController(home,0), walker = new Spider();
    const world = { ground:map.groundAt, wall, roof:q => q[1] >= p(0,18)[1] ? 12 : null };
    const keys = new Set(['KeyW']);
    let altitude = 0, climbed = false;
    for (let i = 0; i < 360; i++) {
      altitude = walker.step(1/60,body,altitude,keys,world,lizard);
      const north = eastNorth(home,body.position).north;
      if (lizard && altitude + 4.29 * Math.sin(walker.pitch) < 12) {
        assert.ok(north + 4.29 * Math.cos(walker.pitch) <= 18.01, 'nose enters concrete');
      }
      if (walker.climbing) climbed = true;
      if (climbed && !walker.climbing) break;
    }
    assert.ok(climbed && !walker.climbing && altitude >= 12);
    assert.ok(body.position[1] > p(0,18)[1]);
  }
});

test('the articulated lizard keeps its head, chest and hips outside a wall and its roof', () => {
  const here = [-8.8, 40.15], edge = offsetPosition(here, 0, 17)[1];
  const keys = new Set(['KeyW']), vertex = new THREE.Vector3();
  for (const [top, hz] of [[5, 30], [12, 60], [30, 120]]) {
    const body = new VehicleController(here, 0), walker = new Spider();
    const model = buildLizard('#254d83'), rig = new SpiderRig(model);
    const world = { ground: () => 0, roof: p => p[1] >= edge ? top : null,
      wall: (a, b, y) => a[1] < edge && b[1] >= edge && y <= top
        ? { point: [a[0], edge], altitude: y, normal: [0, 0, -1] } : null };
    const footing = (p, at, heading, pitch) => pitch > 1
      ? { position: [p[0], edge], altitude: at, normal: new THREE.Vector3(0, 0, -1) }
      : { position: p, altitude: world.roof(p) ?? 0, normal: new THREE.Vector3(0, 1, 0) };
    const hull = [];
    model.root.getObjectByName('lizard-chest').traverse(mesh => {
      // The eye beams extend through surfaces. Only check the solid body.
      if (mesh.isMesh && mesh.name !== 'lizard-eye-headlight' && !mesh.parent.name.startsWith('lizard-tail-')) hull.push(mesh);
    });
    assert.ok(hull.some(m => m.parent.name === 'lizard-spine') && hull.some(m => m.parent.name === 'lizard-head'));
    let altitude = 0, crossed = false;
    for (let frame = 0; frame < 6 * hz; frame++) {
      altitude = walker.step(1 / hz, body, altitude, keys, world, true);
      rig.update(1 / hz, body.position, body.heading, altitude, walker.pitch, footing, null,
        { crouch: 0, airborne: walker.airborne, wallGrip: walker.wallGrip });
      const gap = (edge - body.position[1]) * 111319.49;
      if (gap > 6) continue;
      if (gap < -7) { crossed = true; break; }
      model.root.updateMatrixWorld(true);
      for (const mesh of hull) {
        const points = mesh.geometry.attributes.position;
        for (let i = 0; i < points.count; i++) {
          vertex.fromBufferAttribute(points, i).applyMatrix4(mesh.matrixWorld);
          if (vertex.z > gap + 0.01 && altitude + vertex.y < top - 0.01) {
            assert.fail(`${mesh.parent.name} enters ${top} m building at ${hz} Hz, frame ${frame}`);
          }
        }
      }
    }
    assert.ok(crossed);
  }
});

test('the lizard finds the edge of a one-storey roof when the forward wall ray misses', () => {
  const here = [-8.8, 40.15], edge = offsetPosition(here, 0, 2.7)[1];
  const body = new VehicleController(here, 0), lizard = new Spider();
  body.speed = LIZARD_SPEED;
  const world = { ground: () => 0, roof: p => p[1] >= edge ? 2.35 : null, wall: () => null };
  let altitude = 0;
  for (let i = 0; i < 15; i++) altitude = lizard.step(1 / 60, body, altitude, new Set(['KeyW']), world, true);
  assert.ok(lizard.climbing);
  assert.ok(body.position[1] < edge && altitude > 0);
});

test('a pyramid is stood on where it is drawn, though the relief holds a hill in its middle', async () => {
  const { LANDMARKS, fromLandmarkFrame, landmarkGround, toLandmarkFrame } = await import('../src/world3d/landmarks/registry.ts');
  const pyramid = LANDMARKS.find(l => l.id === 'pyramid_khufu');
  const [lng, lat] = pyramid.anchor;
  // Giza's relief: sand at 64 m, 99 m under the middle of the monument
  let loaded = true;
  const groundAt = (x, y) => {
    const [e, n] = toLandmarkFrame(pyramid, x, y);
    const aside = Math.max(Math.abs(e), Math.abs(n));
    if (!loaded && aside > 100) return null;
    return 64 + 35 * Math.max(0, 1 - aside / 100);
  };
  const world = Object.assign(Object.create(WorldTiles.prototype), { tiles: new Map(), landmarkGrounds: new Map(), eachFootprint: () => {}, groundAt });
  const drawn = landmarkGround(pyramid, groundAt);
  assert.ok(Math.abs(drawn - 64) < 0.01);
  const top = drawn + pyramid.dimensionsMeters[1];
  assert.ok(Math.abs(world.roofAt(lng, lat, 1) - top) < 0.01);
  assert.ok(Math.abs(Math.max(...world.buildingsNear([lng, lat], 60, 1).map(b => b.crest + b.roof.peak)) - top) < 0.01);
  // anywhere on its faces, up the middle of one and up a hip: stood on just where the model draws its steps
  const { pyramidFaceAt } = await import('../src/game/buildings/RoofGenerator.ts');
  const [width, height, depth] = pyramid.dimensionsMeters;
  const tall = height + pyramid.sink, grow = tall / height;
  const slope = (x, z) => drawn + Math.max(0, tall * pyramidFaceAt(x / width / grow, z / depth / grow) - pyramid.sink);
  const collisions = new BuildingCollisions();
  collisions.update([lng, lat], world.buildingsNear([lng, lat], 200, 1));
  for (let k = 0.5; k < 114; k += 0.75) {
    for (const [x, z] of [[k, 0], [0, -k], [k * 0.8, k * 0.8], [-k, k * 0.3]]) {
      const at = fromLandmarkFrame(pyramid, x, z), want = slope(x, z);
      assert.ok(Math.abs(world.roofAt(...at, 1) - want) < 0.02, `roofAt ${x}, ${z}`);
      assert.ok(Math.abs(collisions.supportAt(at) - want) < 0.02, `supportAt ${x}, ${z}`);
    }
  }
  // a shot level at the face meets it where it is drawn, not a step in front or behind
  for (const up of [3, 20, 47.5, 90, 125]) {
    const hit = world.raycastBuildings(fromLandmarkFrame(pyramid, 200, 7), drawn + up, fromLandmarkFrame(pyramid, 0, 7), drawn + up, 1);
    const [x] = toLandmarkFrame(pyramid, ...hit.point);
    let face = width / 2;
    while (slope(face, 7) < drawn + up) face -= 0.05;
    assert.ok(Math.abs(x - face) < 1, `at ${up} m: ${x}, drawn at ${face}`);
  }
  // the mech stood on a face stays put, walks along it and down it, and the next step up is still a wall
  const body = { stepAltitude: 0, altitude: 0, height: 4.5, pitch: 0 };
  const on = (x, z) => { const at = fromLandmarkFrame(pyramid, x, z); body.altitude = body.stepAltitude = slope(x, z); return at; };
  const where = on(52, 10);
  assert.deepEqual(collisions.resolve(where, where, 0, 1, body), { position: where, stopped: false, slid: false });
  assert.equal(collisions.resolve(where, fromLandmarkFrame(pyramid, 52, 11), 0, 1, body).stopped, false, 'along it');
  assert.equal(collisions.resolve(where, fromLandmarkFrame(pyramid, 53, 10), Math.PI / 2, 1, body).stopped, false, 'down it');
  const below = on(57, 10);
  assert.ok(collisions.blocked(below, fromLandmarkFrame(pyramid, 55.5, 10), -Math.PI / 2, 1, body), 'up the steps');
  const car = on(-200, 0);
  assert.ok(collisions.blocked(car, fromLandmarkFrame(pyramid, -114, 0), Math.PI / 2, 1, { ...body, altitude: drawn, stepAltitude: drawn }), 'a car from the sand');
  // a tile under one corner goes out: the solids stay with the model
  loaded = false;
  assert.ok(Math.abs(world.roofAt(lng, lat, 1) - top) < 0.01);
});

test('the shadow receiver ray distinguishes the roof from the facade of the same building', () => {
  const origin = [-8.8, 40.15];
  const point = (e, n) => offsetPosition(origin, e, n);
  const ring = [[0, 0], [10, 0], [10, 9], [0, 9]].map(([e, n]) => point(e, n));
  const roof = { eaves: 8, peak: 8, half: 0, ridgeA: null, ridgeB: null };
  const world = { eachFootprint: (_center, _radius, visit) => visit(() => [ring], 8, roof, 0, 0), landmarkSolids: () => [] };
  const trace = WorldTiles.prototype.raycastBuildings;
  const below = trace.call(world, point(5, 5), 12, point(5.6, 5), -10, 1, true);
  assert.equal(below.altitude, 8);
  assert.deepEqual(below.normal, [0, 1, 0]);
  assert.equal(below.shadowBoundary[0].length, 4);
  const side = trace.call(world, point(-3, 5), 5, point(3, 5), 3, 1, true);
  assert.ok(side.normal[0] < -0.99);
  assert.deepEqual(side.shadowBoundary[0].map(p => p.altitude), [0, 0, 8, 8]);
  const courtyard = [[2,2],[8,2],[8,7],[2,7]].map(([e,n]) => point(e,n));
  world.eachFootprint = (_center, _radius, visit) => visit(() => [ring, courtyard], 8, roof, 0, 0);
  assert.equal(trace.call(world, point(3,5), 10, point(7,5), 1, 1, true), null);
  const inner = trace.call(world, point(5,5), 4, point(9,5), 4, 1, true);
  assert.ok(inner.normal[0] < -0.99);
  assert.ok(metersBetween(inner.point, point(8,5)) < 0.001);
});

test('advance shadow sampling yields between parts and reuses duplicate geometry', t => {
  let time = 0;
  t.mock.method(performance, 'now', () => ++time);
  const root = new THREE.Group();
  const a = new THREE.BoxGeometry(), b = new THREE.BoxGeometry();
  root.add(new THREE.Mesh(a), new THREE.Mesh(b), new THREE.Mesh(a));
  const advance = prepareSilhouette(root);
  assert.equal(advance(), false);
  assert.equal(advance(), true);
  assert.equal(prepareSilhouette(root)(), true);
});

test('a lizard shadow can move between texture uploads and redraws on a new surface', (t) => {
  const saved = globalThis.document;
  globalThis.document = { createElement: () => ({ getContext: () => ({
    fillRect() {}, save() {}, restore() {}, beginPath() {}, moveTo() {}, lineTo() {}, closePath() {}, clip() {}, fill() {},
  }) }) };
  try {
    let now = 0;
    t.mock.method(performance, 'now', () => now);
    const rig = new THREE.Group();
    const hull = new THREE.Mesh(new THREE.BoxGeometry(2, 1, 4));
    hull.castShadow = true;
    rig.add(hull);
    const shadow = new LizardShadow(rig);
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.MeshBasicMaterial());
    const owner = { position: [-8.8, 40.15], altitude: 0, heading: 0 };
    const ground = { point: owner.position, altitude: 0, normal: [0, 1, 0] };
    shadow.draw(mesh, owner, ground, [0, 1, 0], new THREE.Vector3(), 0);
    const alpha = mesh.material.alphaMap;
    const initial = alpha.version;
    now = 16;
    shadow.draw(mesh, owner, ground, [0, 1, 0], new THREE.Vector3(2, 0, 0), 0);
    assert.equal(alpha.version, initial);
    assert.equal(mesh.position.x, 2);
    now = 17;
    shadow.draw(mesh, owner, { ...ground, normal: [0, 0.8, 0.6] }, [0, 1, 0], new THREE.Vector3(), 0);
    assert.ok(alpha.version > initial);
    shadow.dispose();
  } finally {
    if (saved === undefined) delete globalThis.document;
    else globalThis.document = saved;
  }
});

test('the lizard headlights originate at the eyes and follow its articulated head', () => {
  const model = buildLizard('#254d83'), rig = new SpiderRig(model);
  const heading = 0.75;
  const [left, right] = model.eyeLamps;
  assert.ok(left.parent === model.head && right.parent === model.head && !left.visible && !right.visible);
  model.setHeadlights(1);
  assert.ok(left.visible && right.visible && left.material.opacity > 0);
  const initial = rig.headlights(heading);
  model.neck.rotation.y = 0.35;
  model.head.rotation.set(-0.25, 0.45, 0.2);
  const lights = rig.headlights(heading);
  assert.ok(Math.abs(lights.heading - initial.heading) > 0.5 && Math.abs(lights.dip - initial.dip) > 0.12);
  const beam = rig.partEnu(left, heading, 0, true);
  assert.ok(Math.abs(Math.sin(lights.heading) * Math.cos(lights.dip) - beam.e) < 1e-8);
  for (const [i, eye] of [left, right].entries()) {
    const center = { e: lights.offset.e, n: lights.offset.n, u: lights.up };
    const at = rig.partEnu(eye, heading);
    for (const axis of ['e', 'n', 'u']) assert.ok(Math.abs(center[axis] + (i === 0 ? -1 : 1) * lights.separation[axis] - at[axis]) < 1e-8);
  }
  model.setHeadlights(0);
  assert.ok(!left.visible && !right.visible);
});

test('spider and dinosaur have two eye beams that light up at night and follow the model', () => {
  const heading = 0.6;
  const spider = buildSpider('#8e291c'), spiderRig = new SpiderRig(spider);
  const dino = buildDinoMech('#8795a3'), dinoRig = new MechRig(dino);
  const dinosaur = dino.dino;
  const rigs = [
    { beams: spider.eyeLamps, turn: spider.hull, lights: () => spiderRig.headlights(heading), night: spider.setHeadlights },
    { beams: dinosaur.eyeLamps, turn: dinosaur.head, lights: () => dinoRig.lamps(heading), night: dinosaur.setHeadlights },
  ];
  assert.ok(dinosaur.eyeLamps.every((beam, i) => beam.parent === dinosaur.eyes[i]));
  const lamps = dinoRig.lamps(heading);
  assert.ok(lamps.rangeScale * 42 > lamps.up / Math.sin(lamps.dip), 'the dinosaur reaches a level street from eye height');
  for (const { beams, turn, lights, night } of rigs) {
    assert.equal(beams.length, 2);
    assert.ok(beams.every(beam => !beam.visible));
    const before = lights();
    night(1);
    assert.ok(beams.every(beam => beam.visible && beam.material.opacity > 0));
    turn.rotation.set(-0.15, 0.55, 0.12);
    const after = lights();
    assert.ok(Math.abs(after.heading - before.heading) > 0.4);
    assert.ok(Math.abs(after.dip - before.dip) > 0.1);
    for (const [i, beam] of beams.entries()) {
      const { x, y, z } = beam.getWorldPosition(new THREE.Vector3());
      const side = i === 0 ? -1 : 1;
      assert.ok(Math.abs(after.offset.e + side * after.separation.e - (z * Math.sin(heading) - x * Math.cos(heading))) < 1e-8);
      assert.ok(Math.abs(after.up + side * after.separation.u - y) < 1e-8);
    }
    night(0);
    assert.ok(beams.every(beam => !beam.visible));
  }
});

test('a fast crossing target and a rocket meet at the same time and place across frame rates', () => {
  const here = [0,0], body = {};
  const scene = new THREE.Scene(), fx = new WorldParticles(scene), rockets = new Rockets(scene);
  const weapon = { damage:10, blast:4 }, dir = {e:1,n:0,u:0};
  const pos = (x,y=0)=>offsetPosition(here,x,y);
  const x = p=>eastNorth(here,p).east;
  const fly = (hz,ball,wall,teleport=false) => {
    const position = pos(30,-30);
    if (ball) rockets.launchFireball(here,1,dir,0,weapon,{range:60,speed:200});
    else rockets.launch(here,1,dir,{position:pos(60),altitude:1},0,weapon,0,false,0,undefined,0,
      {start:200,top:200,boost:0,scale:1});
    let hit;
    const world = {
      ground:()=>0,
      wall:(a,h,b)=>x(a)<wall && x(b)>=wall ? {point:pos(wall),altitude:h}:null,
      cars:()=>[{body,position,altitude:1,radius:4}],
      explode:(p,h,on,_weapon,from)=>{
        hit={on,x:x(p),contact:from.contact,y:eastNorth(here,position).north-(from.contact?.n??0)};
      }
    };
    for (let i=1;i<=hz && rockets.count;i++) {
      position[1]=pos(30,teleport ? (i===1?-100:100) : 200*i/hz-30)[1];
      rockets.update(1/hz,i*1000/hz,here,0,0,world,fx);
    }
    assert.ok(hit);
    return hit;
  };
  try {
    for (const hz of [10,20,30,60,120]) for (const ball of [true,false]) {
      const hit=fly(hz,ball,35);
      assert.equal(hit.on,'car');
      assert.equal(hit.contact.body,body);
      assert.ok(Math.abs(hit.x-(30-(ball?4.48:4)/Math.SQRT2))<.01);
      assert.ok(Math.abs(hit.y-(hit.x-30))<.01);
      assert.equal(fly(hz,ball,25).on,'wall');
    }
    assert.equal(fly(10,true,35,true).on,'wall');
  } finally { rockets.dispose(); fx.dispose(); }
});

test('rockets and fireballs stop at the first contact across frame rates and both flight directions', () => {
  const here = [-8.4299, 40.2121];
  for (const hz of [10, 20, 30, 60, 120]) for (const sign of [-1, 1]) {
    const pos = x => offsetPosition(here, x * sign, 0);
    const x = p => eastNorth(here, p).east * sign;
    const scene = new THREE.Scene(), fx = new WorldParticles(scene), rockets = new Rockets(scene);
    const weapon = { damage: 10, blast: 4 }, dir = { e: sign, n: 0, u: 0 };
    const fly = ({ ball, cars = [], wall, aim, hill }) => {
      if (ball) rockets.launchFireball(here, 1, dir, 0, weapon, { range: 60, speed: 200 });
      else rockets.launch(here, 1, dir, { position: pos(60), altitude: 1, wall: aim },
        0, weapon, 0, false, 0, undefined, 0, { start: 200, top: 200, boost: 0, scale: 1 });
      const hits = [];
      const world = {
        ground: p => hill && x(p) > 23 && x(p) < 27 ? 3 : 0,
        wall: (a, altitude, b) => x(a) < wall && x(b) >= wall ? { point: pos(wall), altitude } : null,
        cars: () => cars, explode: (p, altitude, on) => hits.push({ x: x(p), altitude, on }),
      };
      for (let i = 1; rockets.count && i <= hz; i++) rockets.update(1 / hz, i * 1000 / hz, here, 0, 0, world, fx);
      assert.equal(hits.length, 1, JSON.stringify({ hz, sign, hits }));
      return hits[0];
    };
    try {
      const car = { position: pos(25), altitude: 0 };
      const jet = { position: pos(28), altitude: 1, radius: 4 };
      const truck = fly({ cars: [car], wall: 29 });
      assert.equal(truck.on, 'car');
      assert.ok(Math.abs(truck.x - 24) < 0.02); // already inside at arming
      const plane = fly({ ball: true, cars: [jet], wall: 26 });
      assert.equal(plane.on, 'car');
      assert.ok(Math.abs(plane.x - 23.52) < 0.02);
      for (const cars of [[jet, car], [car, jet]]) {
        assert.ok(Math.abs(fly({ ball: true, cars }).x - 22.612) < 0.02);
        assert.equal(fly({ ball: true, cars, wall: 21 }).on, 'wall');
      }
      assert.equal(fly({ aim: true }).on, 'air');
      const hill = fly({ ball: true, hill: true });
      assert.equal(hill.on, 'ground');
      assert.ok(Math.abs(hill.x - 23) < 0.02);
    } finally { rockets.dispose(); fx.dispose(); }
  }
});

test('a lizard fireball hits a car along its flight segment', () => {
  const here = [-8.8, 40.15];
  const rockets = new Rockets(new THREE.Scene());
  const fx = new WorldParticles(new THREE.Scene());
  const warhead = { id: 'test', name: 'test', weapon: 'rockets', tubes: [2, 2], damage: 85, blast: 3.5, reload: 0 };
  rockets.launchFireball(here, 1.2, { e: 0, n: 1, u: 0 }, 0, warhead);
  let impact;
  rockets.update(0.05, 50, here, 0, 0, {
    ground: () => 0, wall: () => null, cars: () => [{ position: offsetPosition(here, 0, 2.4), altitude: 0 }],
    explode: (point, altitude, kind, power) => { impact = { point, altitude, kind, power }; },
  }, fx);
  assert.equal(impact.kind, 'car');
  assert.equal(impact.power, warhead);
  // Front edge of the volume. A ball need not reach the car's centre.
  assert.ok(Math.abs(metersBetween(here, impact.point) - (2.4 - 2.1 - 0.48 * 0.6)) < 0.01);
  assert.equal(rockets.count, 0);
  rockets.dispose();
  fx.dispose();
});

test('a standard mech takes hits on the animated parts and lets shots through open gaps', () => {
  for (const [chassis, arms] of [['strider', 'flame'], ['trekker', 'laser']]) {
    const model = buildMech({ chassis, arms });
    const rig = new MechRig(model), forward = { e: 0, n: 1, u: 0 };
    const pod = model.rocketMuzzles[0].getWorldPosition(new THREE.Vector3());
    const arm = model.mgMuzzles[0].getWorldPosition(new THREE.Vector3());
    const foot = model.legs[0].foot.getWorldPosition(new THREE.Vector3());
    for (const point of [pod, arm, foot]) {
      assert.ok(rig.hitRay({ e: -point.x, n: -20, u: point.y }, forward, 0, 0, 30) != null);
      assert.ok(rig.hitRay({ e: -20, n: point.x, u: point.y }, { e: 1, n: 0, u: 0 }, Math.PI / 2, 0, 30) != null);
    }
    assert.equal(rig.hitRay({ e: 0, n: 15, u: 0.35 }, { e: 0, n: -1, u: 0 }, 0, 0, 35), null);
    assert.equal(rig.hitRay({ e: 1, n: 15, u: 1.5 }, { e: 0, n: -1, u: 0 }, 0, 0, 5), null);
    model.cabin.rotation.y = Math.PI / 2;
    const turned = model.mgMuzzles[0].getWorldPosition(new THREE.Vector3());
    const v = { e: -turned.x, n: turned.z, u: turned.y };
    assert.ok(rig.hitDistance(v, 0) < 0.2);
  }
});

test('fireballs sweep their visible radius against a mech shoulder before a wall behind it', () => {
  const scene = new THREE.Scene(), rockets = new Rockets(scene), fx = new WorldParticles(scene);
  const model = buildMech();
  const rig = new MechRig(model), pod = model.rocketMuzzles[0].getWorldPosition(new THREE.Vector3());
  const here = [0, 0], position = offsetPosition(here, pod.x + 0.2, 3.8);
  const warhead = resolveLoadout().shoulders;
  for (const [wall, expected] of [[4.7, 'car'], [1.4, 'wall']]) {
    let impact;
    rockets.launchFireball(here, pod.y, { e: 0, n: 1, u: 0 }, 0, warhead);
    rockets.update(0.055, 55, here, 0, 0, {
      ground: () => 0, wall: () => ({ point: offsetPosition(here, 0, wall), altitude: pod.y }),
      cars: () => [{ position, altitude: 0, walker: { id: MECH_ID, heading: 0, pitch: 0, trace: rig.hitRay } }],
      explode: (point, altitude, kind) => { impact = { point, altitude, kind }; },
    }, fx);
    assert.equal(impact?.kind, expected);
    assert.equal(impact.altitude, pod.y);
    assert.equal(rockets.count, 0);
  }
  rockets.dispose();
  fx.dispose();
});

test('fighter hit volumes cover the wings and the rolled airframe with clear space below', () => {
  const down = { e: 0, n: 0, u: -1 }, forward = { e: 0, n: 1, u: 0 };
  const wingEdge = 5.25 * FIGHTER_WIDTH_SCALE;
  assert.ok(walkerHitRay(FIGHTER_ID, { e: wingEdge, n: -2.13, u: 10 }, down, 0, 0, 0, 15) != null);
  assert.equal(walkerHitRay(FIGHTER_ID, { e: 5.29, n: -2.13, u: 10 }, down, 0, 0, 0, 15), null);
  assert.equal(walkerHitRay(FIGHTER_ID, { e: wingEdge, n: -12, u: 0 }, forward, 0, 0, 0, 20), null);
  assert.ok(walkerHitRay(FIGHTER_ID, { e: 0, n: -12, u: FIGHTER_ROLL_AXIS + wingEdge }, forward, 0, 0, 0, 20, 0, Math.PI / 2) != null);
});

test('spider feet and articulated tails keep their own hit geometry', () => {
  const down = { e: 0, n: 0, u: -1 };
  const spiders = [buildSpider('#9f3426'), buildLizard('#8795a3')];
  for (const model of spiders) {
    const rig = new SpiderRig(model);
    const move = model.tail?.at(-1) ?? model.legData[2].lower;
    if (model.tail) move.rotation.y += 0.6;
    const mesh = move instanceof THREE.Mesh ? move : move.children.find(node => node instanceof THREE.Mesh);
    model.root.updateMatrixWorld(true);
    const center = mesh.geometry.boundingBox.getCenter(new THREE.Vector3()).applyMatrix4(mesh.matrixWorld);
    assert.ok(rig.hitRay({ e: -center.x, n: center.z, u: center.y + 8 }, down, 0, 0, 15) != null);
    assert.ok(rig.hitDistance({ e: -center.x, n: center.z, u: center.y }, 0) < 1e-5);
  }
  const dino = buildDinoMech('#8795a3'), rig = new MechRig(dino), link = dino.dino.tail.at(-1);
  link.rotation.y += 0.5;
  const position = link.getWorldPosition(new THREE.Vector3());
  assert.ok(rig.hitRay({ e: -position.x, n: position.z, u: position.y + 30 }, down, 0, 0, 50) != null);
});

test('a fireball hits the edge of a saucer along its path, far from the center', () => {
  const here = [0, 0], position = offsetPosition(here, 40, 40);
  const scene = new THREE.Scene(), rockets = new Rockets(scene), fx = new WorldParticles(scene);
  let impact;
  rockets.launchFireball(here, 93, { e: 0, n: 1, u: 0 }, 0, resolveLoadout().shoulders);
  rockets.update(0.35, 350, here, 0, 93, {
    ground: () => 0, wall: () => null, cars: () => [{ position, altitude: 87, ufo: true }],
    explode: (point, altitude, kind) => { impact = { point, altitude, kind }; },
  }, fx);
  assert.equal(impact?.kind, 'car');
  assert.ok(metersBetween(here, impact.point) > 15 && metersBetween(here, impact.point) < 30);
  rockets.dispose();
  fx.dispose();
});

test('flames char tree instances without removing the trunks or affecting nearby props', () => {
  const here = [0, 0];
  const geometry = new THREE.BufferGeometry();
  const chars = new THREE.InstancedBufferAttribute(new Float32Array(2), 1);
  geometry.setAttribute('iChar', chars);
  const mesh = new THREE.InstancedMesh(geometry, new THREE.MeshBasicMaterial(), 2);
  mesh.name = 'flora0';
  mesh.userData.instanceSlots = new Map([[0, 0], [1, 1]]);
  const [x, y] = [mercatorX(here[0]), mercatorY(here[1])];
  const live = { key: 'fixture', tile: { z: 14 }, propCells: null, props: new Map([[mesh.name, [mesh]]]),
    data: { corner: [x - 10, y + 10], metersScale: 1, vegetation: { fell: new Float32Array([
      0, 10, 10, 0, 12, 0, 0, -1,
      0, 19, 10, 0, 12, 1, 0, -1,
      1, 10, 11, 0, 14, 0, 0, -1,
    ]) } } };
  const world = Object.assign(Object.create(WorldTiles.prototype), {
    charredTrees: new Map(), tiles: new Map([[live.key, live]]), fallen: new Map(),
  });
  assert.equal(world.scorchTrees(here, 24, here, 0, 3, 1), 1);
  assert.deepEqual(Array.from(chars.array), [1, 0]);
  assert.equal(world.scorchTrees(here, 24, here, 0, 3, 1), 0);
  const left = offsetPosition(here, -2, 0), right = offsetPosition(here, 2, 0);
  assert.equal(world.raycastProps(left, 11, right, 11, 1), null);
  assert.ok(world.raycastProps(left, 1, right, 1, 1));
  chars.setX(0, 0);
  for (const index of world.charredTrees.get(live.key)) world.charTreeMesh(live, index, mesh);
  assert.equal(chars.getX(0), 1);
});

test('the spider climbs a facade, backs down, and crosses the lip onto the roof', () => {
  const origin = [-8.8, 40.15];
  const edge = offsetPosition(origin, 0, 8)[1];
  const ground = () => 0;
  const roof = p => p[1] >= edge ? 32 : null;
  const wall = (from, to, at) => from[1] < edge && to[1] >= edge && at < 32
    ? { point: [from[0], edge], altitude: at, normal: [0, 0, -1] } : null;
  const bot = new Spider(), body = new VehicleController(origin, 0);
  let alt = 0;
  const ticks = (count, key) => {
    const keys = new Set(key ? [key] : []);
    for (let i = 0; i < count; i++) alt = bot.step(1 / 60, body, alt, keys, { ground, roof, wall });
  };
  ticks(110, 'KeyW');
  assert.ok(bot.climbing && alt > 4 && alt < 18);
  assert.ok(Math.abs(bot.pitch - Math.PI / 2) < 0.2);
  assert.ok(body.position[1] < edge, 'the body stays outside the face while the feet grip it');
  const stopped = alt;
  ticks(30);
  assert.equal(alt, stopped);
  ticks(170, 'KeyS');
  assert.equal(alt, 0);
  assert.equal(bot.climbing, false);
  ticks(450, 'KeyW');
  assert.ok(body.position[1] > edge);
  assert.equal(bot.climbing, false);
  assert.ok(Math.abs(alt - 32.12) < 0.01);
});

test('a spider can descend from a roof nose first or rear first and pause on the wall', () => {
  const origin = [-8.8, 40.15], roofHeight = 32;
  const wallLat = origin[1];
  const roof = p => p[1] >= wallLat ? roofHeight : null;
  const world = {
    ground: () => 0, roof,
    wall: (from, to, altitude) => from[1] < wallLat && to[1] >= wallLat && altitude < roofHeight
      ? { point: [from[0], wallLat], altitude, normal: [0, 0, -1] } : null,
  };
  for (const [key, heading, sign] of [['KeyW', 180, -1], ['KeyS', 0, 1]]) {
    const spider = new Spider();
    const body = new VehicleController(offsetPosition(origin, 0, 2.7), heading);
    let height = roofHeight + 0.12;
    for (let i = 0; i < 73; i++) height = spider.step(1 / 60, body, height, new Set([key]), world);
    assert.ok(spider.climbing && body.position[1] < wallLat);
    assert.ok(height < roofHeight - 1.2 && height > 15);
    assert.ok(Math.abs(spider.pitch - sign * Math.PI / 2) < 0.03);
    const holding = height;
    for (let i = 0; i < 60; i++) height = spider.step(1 / 60, body, height, new Set(), world);
    assert.equal(height, holding);
    const reverse = key === 'KeyW' ? 'KeyS' : 'KeyW';
    for (let i = 0; i < 80; i++) height = spider.step(1 / 60, body, height, new Set([reverse]), world);
    assert.ok(body.position[1] > wallLat && Math.abs(height - (roofHeight + 0.12)) < 0.02);
  }
});

test('six spider feet support the body independently of its two repaintable guns', () => {
  const model = buildSpider('#27a1d5');
  assert.equal(model.legData.length, 6);
  assert.equal(model.guns.length, 2);
  assert.equal(model.armor.color.getHexString(), '27a1d5');
  assert.ok(model.legData.every(leg => leg.lower.material === model.armor));
  const rig = new SpiderRig(model);
  const origin = [-8.8, 40.15];
  const floor = position => ({ position, altitude: 0, normal: new THREE.Vector3(0, 1, 0) });
  rig.update(1 / 60, origin, 0, 0, 0, floor, null);
  const toe = leg => new THREE.Vector3(0, leg.spike.scale.y / 2, 0).applyQuaternion(leg.spike.quaternion).add(leg.spike.position);
  const feet = model.legData.map(toe);
  rig.update(1 / 60, offsetPosition(origin, 0, 0.5), 0, 0, 0, floor, null);
  model.legData.forEach((leg, index) => {
    assert.ok(toe(leg).add(new THREE.Vector3(0, 0, 0.5)).distanceTo(feet[index]) < 0.001);
    assert.ok(Math.abs(toe(leg).y) < 0.001);
  });
});

test('the dragon can reach a lower ledge with the actual forefoot ankle height', async () => {
  const { buildDragon } = await import('../src/rendering/vehicleLayer/dragonModel.ts');
  const model = buildDragon(), rig = new SpiderRig(model);
  const floor = position => ({ position, altitude: position[1] > 0 ? -1.3 * model.root.scale.x : 0, normal: new THREE.Vector3(0, 1, 0) });
  for (let frame = 0; frame < 90; frame++) rig.update(1 / 60, [0, 0], 0, 0, 0, floor, null);
  model.feet.forEach((sole, i) => assert.ok(Math.abs(sole.position.y - (i < 2 ? -1.3 : 0)) < 0.01));
});

test('unsupported legs settle over an edge and step down once support returns', async () => {
  const { buildDragon } = await import('../src/rendering/vehicleLayer/dragonModel.ts');
  for (const build of [buildSpider, buildLizard, buildDragon]) {
    const model = build('#d93632'), rig = new SpiderRig(model);
    const at = [-8.8, 40.15], size = model.root.scale.x;
    const toes = [];
    const pose = model.pose;
    model.pose = (i, foot, normal) => { toes[i] = foot.clone(); pose(i, foot, normal); };
    const floor = position => ({ position, altitude: 0, normal: new THREE.Vector3(0, 1, 0) });
    const edge = position => eastNorth(at, position).north > -2 * size ? null : floor(position);
    for (let i = 0; i < 90; i++) rig.update(1 / 60, at, 0, 0, 0, edge, null);
    const rest = toes[0].clone();
    assert.ok(rest.y > 0.1 && toes.some(toe => Math.abs(toe.y) < 0.01));
    for (let i = 0; i < 90; i++) {
      assert.equal(rig.update(1 / 60, at, 0, 0, 0, edge, null), undefined);
      assert.ok(toes[0].distanceTo(rest) < 0.01, build.name + ' keeps searching in mid-air');
    }
    let landed = false;
    for (let i = 0; i < 180; i++) {
      const step = rig.update(1 / 60, at, 0, 0, 0, floor, null);
      if (step === 'ground') landed = true;
    }
    assert.ok(landed && toes.every(toe => Math.abs(toe.y) < 0.01), build.name + ' missed the new support');
  }
});

test('spider toes find the rim of a narrow roof instead of folding underneath', () => {
  const model = buildSpider('#d93632');
  const rig = new SpiderRig(model);
  const at = [-8.8, 40.15], height = 75;
  const west = offsetPosition(at, -2, 0)[0], east = offsetPosition(at, 2, 0)[0];
  const roof = position => position[0] >= west && position[0] <= east
    ? { position, altitude: height, normal: new THREE.Vector3(0, 1, 0) } : null;
  rig.update(1 / 60, at, 0, height, 0, roof, null);
  for (const leg of model.legData) {
    const toe = new THREE.Vector3(0, leg.spike.scale.y / 2, 0).applyQuaternion(leg.spike.quaternion).add(leg.spike.position);
    assert.ok(Math.abs(toe.y) < 0.005);
    assert.ok(Math.abs(toe.x) >= 1.7 && Math.abs(toe.x) <= 2.01);
  }
});

test('the outer front spider foot keeps finding the wall edge during a diagonal climb', () => {
  const origin = [-8.8, 40.15];
  const rim = offsetPosition(origin, 2, 0)[0];
  const model = buildSpider('#d93632');
  const rig = new SpiderRig(model);
  const plane = offsetPosition(origin, 0, 1.1)[1];
  const facade = (p, altitude) => p[0] <= rim
    ? { position: [p[0], plane], altitude, normal: new THREE.Vector3(0, 0, -1) } : null;
  const front = model.legData[0];
  let contacts = 0;
  for (let i = 0; i < 65; i++) {
    rig.update(1 / 60, offsetPosition(origin, i * 0.027, 0), 0, 60 + i * 0.095, Math.PI / 2, facade, null);
    const toe = new THREE.Vector3(0, front.spike.scale.y / 2, 0).applyQuaternion(front.spike.quaternion).add(front.spike.position);
    if (Math.abs(toe.z - 1.1) < 0.03) contacts++;
    assert.ok(toe.z > -0.02, 'the leading foot moves to an available site instead of dragging underneath');
  }
  assert.ok(contacts > 17, 'the toe regularly settles at the facade');
});

test('space crouches and jumps sideways from the ground, or releases a webbed wall', () => {
  const origin = [-8.8, 40.15], body = new VehicleController(origin, 0), spider = new Spider();
  const world = { ground: () => 0, roof: () => null, wall: () => null };
  let altitude = 0, peak = 0;
  const jump = new Set(['Space', 'KeyD']);
  for (let i = 0; i < 6; i++) altitude = spider.step(1 / 60, body, altitude, jump, world);
  assert.equal(altitude, 0);
  assert.ok(spider.crouch > 0.4);
  for (let i = 0; i < 170; i++) {
    altitude = spider.step(1 / 60, body, altitude, jump, world);
    peak = Math.max(peak, altitude);
  }
  assert.ok(peak > 10 && peak < 14);
  assert.ok(metersBetween(origin, body.position) > 22);
  assert.equal(altitude, 0, 'holding Space does not bounce on landing');
  altitude = spider.attachWeb(body, origin, 18, [0, 0, -1], 45, 0);
  altitude = spider.step(1 / 60, body, altitude, new Set(), world);
  assert.equal(altitude, 18);
  for (let i = 0; i < 140; i++) altitude = spider.step(1 / 60, body, altitude, new Set(), world);
  assert.equal(altitude, 18, 'no input holds the facade');
  spider.step(1 / 60, body, altitude, new Set(['Space']), world);
  assert.equal(spider.climbing, false);
});

test('the spider web reaches a distant facade and the second click plants it there', () => {
  const from = [-8.8, 40.15];
  const target = { position: offsetPosition(from, 0, 292), altitude: 27, wall: true };
  const body = new VehicleController(from, 0);
  let anchored = false, cable = null;
  const host = {
    vehicle: body, renderVehicle: { position: body.position, heading: 0, reset: () => {} },
    car: cars.find(c => c.id === SPIDER_ID), modelPitch: 0, altitude: 0, pickups: new Map(), trafficBots: [],
    sharedTraffic: { holdable: () => [] }, trainTraffic: { poses: () => [] },
    combatLayer: { aimTarget: () => target, setCable: value => { cable = value; } },
    map: { groundAt: () => 0, exaggeration: 1, world: {
      raycastBuildings: () => ({ point: target.position, altitude: target.altitude, normal: [0, 0, -1] }),
      raycastProps: () => null,
    } },
    landSpiderWeb: (p, alt, normal) => {
      anchored = metersBetween(p, target.position) < 0.01 && alt === 27 && normal[2] === -1;
      return true;
    },
  };
  const web = new Hauler(host);
  web.click();
  assert.equal(web.haul.kind, 'wall');
  web.update(web.haul.at + 900);
  assert.equal(web.haul.phase, 'anchored');
  web.update(web.haul.at + 940);
  assert.ok(cable && metersBetween(from, cable.position) > 290);
  web.click();
  web.update(web.haul.at + 4200);
  assert.ok(anchored);
  assert.equal(web.haul, null);
  assert.equal(web.hangAltitude, null);
  assert.equal(cable, null);
});

function groupSpan(units) {
  let max = 0;
  for (const a of units) for (const b of units) max = Math.max(max, metersBetween(a.position, b.position));
  return max;
}

test('Battle spawns spread groups that close on each other, allies nearer the player', () => {
  const player = { position: [-8.8, 40.15], altitude: 3 };
  const world = { ground: () => 0, airFloor: () => 0, clear: () => true };
  const road = p => [p, offsetPosition(p, 0, -50), offsetPosition(p, 0, -140)];
  const battle = new Battle(player, 0, world, road, () => 0.3);
  assert.equal(battle.support, true);
  const red = battle.units.filter(unit => unit.team === 'red');
  const blue = battle.units.filter(unit => unit.team === 'blue');
  assert.ok([DINO_ID, SPIDER_ID, LIZARD_ID].every(id => red.some(unit => unit.carId === id)));
  assert.ok(red.every(unit => unit.carId === DINO_ID || unit.carId === SPIDER_ID || unit.carId === LIZARD_ID));
  assert.ok([MECH_ID, TANK_ID, FIGHTER_ID].every(id => blue.some(unit => unit.carId === id)));
  assert.ok(blue.every(unit => unit.carId === MECH_ID || unit.carId === TANK_ID || unit.carId === HUNTER_ID || unit.carId === FIGHTER_ID));
  assert.ok(groupSpan(red) >= 150 && groupSpan(red) <= 700);
  assert.ok(groupSpan(blue) >= 150 && groupSpan(blue) <= 700);
  const fromPlayer = unit => metersBetween(unit.position, player.position);
  const allyFar = Math.max(...blue.map(fromPlayer));
  const enemyNear = Math.min(...red.map(fromPlayer));
  const allyNear = Math.min(...blue.map(fromPlayer));
  assert.ok(allyFar < enemyNear);
  // both sides fill one disk about a kilometre across; the player stands just outside its near edge
  assert.ok(enemyNear - allyFar >= 80 && enemyNear - allyFar <= 700);
  assert.ok(allyNear >= 240 && allyNear <= 500);
  assert.ok(Math.max(...battle.units.map(fromPlayer)) <= 1400);
  const shots = [];
  for (let i = 0; i < 1440; i++) shots.push(...battle.step(0.05, player, world, () => true));
  assert.ok(shots.some(shot => shot.from.team === 'blue' && shot.to?.team === 'red'));
  assert.ok(shots.some(shot => shot.from.team === 'red' && shot.to?.team === 'blue'));
  const alone = new Battle(player, 0, world, road, () => 0.8);
  assert.equal(alone.support, false);
  assert.ok(alone.units.every(unit => unit.team === 'red'));
  assert.ok(groupSpan(alone.units) >= 150 && groupSpan(alone.units) <= 1100);
  assert.ok(Math.min(...alone.units.map(fromPlayer)) >= 240);
  assert.ok(battle.prize >= 25_000 && battle.prize <= 50_000);
  for (let seed = 1; seed <= 80; seed++) {
    const plan = battlePlan(seed, false);
    assert.ok(plan.prize >= 25_000 && plan.prize <= 50_000 && plan.prize % 1000 === 0);
    assert.ok(plan.red.length === 4 || plan.red.length === 5);
    assert.equal(plan.blue.length, plan.red.length + 4);
  }
  // (the blue-and-red battles are not offered on the map any more)
  const mission = new Missions({ storyOpen: () => true, storyWins: 0, isMech: id => id === MECH_ID, isFighter: id => id === FIGHTER_ID, carShoots: () => true });
  assert.ok(cars.every(car => !mission.missionKinds(car.id).includes('battle')));
});

test('an air battle is one nearby fight, allies closer, fighters spread inside the near group', () => {
  const player = { position: [-8.8, 40.15], altitude: 145 };
  const world = { ground: () => 0, airFloor: () => 0, clear: () => true };
  const battle = new Battle(player, 0, world, () => [], () => 0.4, {
    red: [DINO_ID, SPIDER_ID, LIZARD_ID, DINO_ID],
    blue: [MECH_ID, TANK_ID, FIGHTER_ID, FIGHTER_ID],
    prize: 32000, allies: true,
  });
  const red = battle.units.filter(unit => unit.team === 'red');
  const blue = battle.units.filter(unit => unit.team === 'blue');
  const fromPlayer = unit => metersBetween(unit.position, player.position);
  assert.ok(Math.max(...blue.map(fromPlayer)) < Math.min(...red.map(fromPlayer)));
  assert.ok(groupSpan(red) >= 150 && groupSpan(blue) >= 150);
  const fighters = blue.filter(unit => unit.carId === FIGHTER_ID);
  assert.equal(fighters.length, 2);
  assert.ok(metersBetween(fighters[0].position, fighters[1].position) >= 80);
  assert.ok(Math.abs(fighters[0].altitude - fighters[1].altitude) >= 30);
  assert.ok(fighters.every(unit => unit.altitude >= 40));
});

test('the altimeter shows height over terrain or water only for flying vehicles', () => {
  const engine = Object.assign(Object.create(GameEngine.prototype), {
    car: { id: SAUCER_ID }, vehicle: new VehicleController([0, 0], 0), altitude: 145,
    map: { groundAt: () => 110, waterLevelAt: () => null },
    saucer: new Saucer(), dragonFlight: new DragonFlight(), ground: { airborne: false, climb: 0 },
  });
  engine.saucer.reset(110, engine.altitude);
  assert.deepEqual(engine.flightReadout(), { height: 35, verticalSpeed: 0 });
  engine.altitude = 110;
  engine.saucer.reset(110);
  assert.equal(engine.flightReadout(), null);

  engine.car.id = DRAGON_ID;
  assert.equal(engine.flightReadout(), null);
  engine.dragonFlight.takeOff(engine.vehicle, new Set(['Space']));
  engine.altitude = 145;
  engine.dragonFlight.climb = 12;
  assert.deepEqual(engine.flightReadout(), { height: 35, verticalSpeed: 12 });
  engine.map.groundAt = () => null;
  engine.map.waterLevelAt = () => 80;
  assert.equal(engine.flightReadout().height, 65);

  engine.car.id = MECH_ID;
  assert.equal(engine.flightReadout(), null);
  engine.ground.airborne = true;
  engine.ground.climb = -4;
  assert.deepEqual(engine.flightReadout(), { height: 65, verticalSpeed: -4 });
  engine.car.id = '15';
  assert.equal(engine.flightReadout(), null, 'a car jumping off a ramp');

  engine.car.id = FIGHTER_ID;
  engine.fighter = new Fighter();
  assert.equal(engine.flightReadout(), null);
  engine.fighter.airborne = true;
  engine.fighter.ground = 100;
  engine.fighter.climb = -8;
  assert.deepEqual(engine.flightReadout(), { height: 45, verticalSpeed: -8 });
});

test('a player saucer lifts with Space and brakes to a stationary hover', () => {
  const saucer = new Saucer(), body = new VehicleController([-8.8, 40.15], 0);
  let altitude = 0;
  const support = () => ({ ground: 0, roof: -Infinity });
  const ticks = (seconds, ...keys) => {
    const held = new Set(keys);
    for (let i = 0; i < Math.round(seconds * 60); i++) altitude = saucer.step(1 / 60, body, altitude, held, support);
  };
  ticks(1, 'Space');
  assert.equal(Math.round(SAUCER_SPEED * 3.6), 900);
  assert.ok(altitude > 24 && saucer.airborne);
  ticks(0.45, 'KeyW');
  assert.ok(body.speed > 0 && body.speed < SAUCER_SPEED * 0.7);
  ticks(1.3, 'KeyW');
  assert.ok(body.speed > SAUCER_SPEED * 0.95);
  ticks(1);
  assert.equal(body.speed, 0);
  const hovering = altitude, spot = body.position;
  ticks(2);
  assert.equal(altitude, hovering);
  assert.deepEqual(body.position, spot);
  ticks(3, 'Space', 'ShiftLeft');
  assert.equal(altitude, 0, 'Shift+Space lowers the saucer');
  ticks(0.1);
  ticks(15, 'Space');
  assert.equal(altitude, SAUCER_CEILING);
  ticks(0.1);
  ticks(1, 'Space');
  assert.equal(altitude, SAUCER_CEILING, 'Space held again climbs on, it does not turn down');
  assert.equal(saucer.climb, 0, 'holding Space at the ceiling shows a level hover');
  ticks(15, 'Space', 'ShiftLeft');
  assert.equal(altitude, 0);
  assert.equal(saucer.airborne, false);
});

test('the saucer camera fits the hull and the beam footprint even at the ceiling', () => {
  const center = [-73.98, 40.75];
  for (const [width, height] of [[1600, 900], [720, 1080]]) {
    for (const [altitude, surface] of [[0, 0], [32, 18], [350, 0]]) {
      const camera = new MapCamera();
      Object.assign(camera.state, { center, width, height, bearing: 35,
        ...saucerCamera(center[1], altitude, surface, UFO_RADIUS, UFO_BEAM_RADIUS, { width, height }, 1) });
      camera.update();
      for (const [level, radius] of [[altitude + 27, UFO_RADIUS], [surface, UFO_BEAM_RADIUS]]) {
        for (let i = 0; i < 12; i++) {
          const direction = i * Math.PI / 6;
          const p = offsetPosition(center, radius * Math.cos(direction), radius * Math.sin(direction));
          const { x, y } = camera.project(p[0], p[1], level);
          assert.ok(x > width * 0.08 && x < width * 0.92 && y > height * 0.08 && y < height * 0.92);
        }
      }
    }
  }
});

test('the shared saucer shadow is transparent at every corner', () => {
  const texture = buildUfoShadow();
  const { width, height, data } = texture.image;
  const shadow = (x, y) => data[(y * width + x) * 4 + 1];
  assert.equal(shadow(width / 2, height / 2), 255);
  for (const [x, y] of [[0, 0], [width - 1, 0], [0, height - 1], [width - 1, height - 1]]) assert.equal(shadow(x, y), 0);
  texture.dispose();
  const saucer = buildUfo();
  saucer.update(100, -80, 'beam', false);
  assert.equal(saucer.beam.visible, true);
  assert.ok(saucer.beam.children.filter(part => part.visible).every(part => part.geometry.type === 'CylinderGeometry'));
  saucer.update(200, -80, 'hover', false);
  assert.equal(saucer.beam.visible, false);
});

test('the saucer maintains speed and altitude when passing over an entire row of roofs', () => {
  const origin = [-8.8, 40.15];
  const saucer = new Saucer(), body = new VehicleController(origin, 0);
  let altitude = 160;
  const support = p => {
    const n = metersBetween(origin, p);
    return { ground: 0, roof: Math.floor(n / 21) % 2 ? 112 : 154 };
  };
  for (let i = 0; i < 180; i++) altitude = saucer.step(1 / 60, body, altitude, new Set(['KeyW']), support);
  assert.equal(altitude, 160);
  assert.ok(body.speed > SAUCER_SPEED * 0.98);
  assert.ok(metersBetween(origin, body.position) > 290);
});

test('a saucer lands on a roof under its rim, stops at a higher wall, and takes off again', () => {
  const origin = [-8.8, 40.15];
  const saucer = new Saucer(), body = new VehicleController(origin, 0);
  const rectangle = (left, near, right, far) => [
    offsetPosition(origin, left, near), offsetPosition(origin, right, near),
    offsetPosition(origin, right, far), offsetPosition(origin, left, far),
  ];
  const slab = { peak: 40, eaves: 40, half: 0, ridgeA: null, ridgeB: null };
  const world = {
    eachFootprint: (_center, _radius, visit) => {
      visit(() => [rectangle(32, -10, 42, 10)], 40, slab, 0);
      visit(() => [rectangle(-10, 55, 10, 65)], 40, slab, 20);
      visit(() => [rectangle(-60, -60, 60, 60), rectangle(-52, -52, 52, 52)], 40, slab, 80);
    },
    landmarkSolids: () => [],
  };
  const support = position => ({
    ground: null,
    roof: WorldTiles.prototype.roofSupportAt.call(world, position, UFO_RADIUS, 1, saucerHullClearance),
  });
  let altitude = 85;
  saucer.reset(0, altitude);
  const ticks = (n, ...keys) => {
    const held = new Set(keys);
    for (let i = 0; i < n; i++) altitude = saucer.step(1 / 60, body, altitude, held, support);
  };
  ticks(180, 'ShiftLeft');
  assert.ok(Math.abs(altitude - (40 - saucerHullClearance(32))) < 1e-5);
  assert.equal(saucer.airborne, false);
  ticks(100, 'KeyW');
  assert.ok(metersBetween(origin, body.position) <= 5.04);
  assert.equal(body.speed, 0);
  const roofAltitude = altitude;
  ticks(90, 'Space');
  assert.ok(altitude > roofAltitude + 45 && saucer.airborne);
});

test('the time machine takes off gently, hovers, and approaches its road speed in flight', () => {
  const car = cars.find(entry => entry.id === TIME_MACHINE_ID);
  const engine = Object.assign(Object.create(GameEngine.prototype), {
    car, vehicle: new VehicleController([0, 0], 0), altitude: 0,
    keys: new Set(), fuel: { empty: false }, hauler: {}, nitro: new Nitro(),
    ground: { wheelTargets: { ready: true } }, saucer: new Saucer(),
    map: { groundAt: () => 0, world: { roofAt: () => null }, setFlightStream() {} },
    collisions: { blocked: () => false }, modelPitch: 0, modelRoll: 0,
  });
  const step = (frames, ...keys) => {
    engine.keys = new Set(keys);
    for (let frame = 0; frame < frames; frame++) {
      engine.tryTimeMachineTakeoff(1 / 60, false);
      if (engine.timeMachineFlight) engine.stepHover(1 / 60, engine.keys);
    }
  };
  step(60);
  assert.equal(engine.altitude, 0);
  step(60, 'Space');
  assert.ok(engine.altitude > 7 && engine.altitude < 12);
  assert.equal(engine.flightReadout().height, engine.altitude);
  assert.ok(engine.timeMachineThrust() > 0);
  step(60, 'KeyW');
  assert.ok(engine.vehicle.speed > 11 && engine.vehicle.speed <= 12.01);
  step(420, 'KeyW');
  assert.equal(car.maxSpeed * 3.6, 160);
  assert.ok(engine.vehicle.speed <= car.maxSpeed && engine.vehicle.speed > car.maxSpeed * 0.99);
  const hover = engine.altitude;
  const hoverCharge = engine.nitroState().level;
  step(120);
  assert.equal(engine.vehicle.speed, 0);
  assert.ok(Math.abs(engine.altitude - hover) < 0.01);
  assert.ok(Math.abs(engine.nitroState().level - (hoverCharge - 0.1)) < 1e-8);
  engine.collisions.blocked = () => true;
  const at = engine.vehicle.position;
  step(30, 'KeyW');
  assert.deepEqual(engine.vehicle.position, at);
  step(120, 'Space');
  assert.equal(engine.altitude, 0);
  step(1);
  assert.equal(engine.flightReadout(), null);
  assert.equal(engine.timeMachineThrust(), 0);
  assert.equal(engine.ground.airborne, false);
  step(60, 'Space');
  assert.ok(engine.altitude > 7 && engine.altitude < 12);
  engine.nitro.level = 0.025;
  step(45);
  assert.ok(engine.altitude > 0 && engine.flightReadout().verticalSpeed < 0);
  assert.equal(engine.timeMachineThrust(), 0);
  assert.equal(engine.nitroState().level, 0);
  step(30, 'Space', 'KeyW');
  assert.equal(engine.vehicle.speed, 0);
  assert.equal(engine.nitroState().level, 0);
  step(240, 'Space');
  assert.equal(engine.altitude, 0);
  assert.equal(engine.flightReadout(), null);
  assert.ok(engine.nitroState().level > 0);
  step(1);
  step(60, 'Space');
  assert.ok(engine.altitude > 7);
});

test('the time machine holds height above rolling terrain independently of roofs', () => {
  const origin = [0, 0];
  const body = new VehicleController(origin, 0);
  const hover = new Saucer();
  const support = position => {
    const distance = metersBetween(origin, position);
    const ground = 80 + Math.max(0, 25 - Math.abs(50 - distance) * 0.5);
    return { ground, roof: distance > 20 && distance < 65 ? ground + 12 : -Infinity };
  };
  let altitude = 110;
  let highest = altitude;
  hover.reset(80, altitude);
  for (let frame = 0; frame < 300; frame++) {
    altitude = hover.step(1 / 60, body, altitude, new Set(['KeyW']), support, undefined, TIME_MACHINE_MOTION);
    highest = Math.max(highest, altitude);
    assert.ok(Math.abs(altitude - support(body.position).ground - 30) < 1e-8);
    assert.ok(Math.abs(hover.heightAboveGround(altitude) - 30) < 1e-8);
  }
  assert.ok(highest > 134);
  assert.ok(Math.abs(altitude - 110) < 1e-8);

  body.position = offsetPosition(origin, 0, 20);
  body.speed = 20;
  altitude = support(body.position).ground + 30;
  hover.reset(support(body.position).ground, altitude);
  const blocked = hover.step(1 / 60, body, altitude, new Set(['KeyW']), support, () => true, TIME_MACHINE_MOTION);
  assert.equal(blocked, altitude);
  body.speed = 20;
  const falling = hover.step(1 / 60, body, altitude, new Set(['KeyW']), support, undefined, TIME_MACHINE_MOTION, false);
  assert.ok(Math.abs(falling - (altitude - 9.81 / 3600)) < 1e-8);
});

test('time machine wheels fold outwards face down, each jet tracks its hub and landing restores the tyres', () => {
  const model = new THREE.Group();
  model.rotation.y = Math.PI / 2;
  const body = new THREE.Group();
  body.scale.setScalar(0.5);
  model.add(body);
  const wheels = [];
  for (const x of [-2.28, 1.94]) for (const side of [-1, 1]) {
    const holder = new THREE.Group(), steer = new THREE.Group(), spin = new THREE.Group(), tyre = new THREE.Group();
    holder.position.set(x, 0.6, side * 1.4);
    holder.rotation.y = side < 0 ? Math.PI : 0;
    steer.rotation.y = 0.26;
    spin.userData.wheel = { radius: 0.3, side };
    tyre.scale.setScalar(0.6);
    tyre.userData.wheelShape = { width: 0.7 };
    body.add(holder); holder.add(steer); steer.add(spin); spin.add(tyre);
    wheels.push({ holder, steer, spin, side });
  }
  mountTimeMachineJets(model);
  updateTimeMachineJets(model, 0.6, 0.16);
  for (const { steer } of wheels) assert.ok(Math.abs(steer.rotation.x - Math.PI / 4) < 1e-6);
  updateTimeMachineJets(model, 0.6, 0.16);
  const down = new THREE.Vector3(0, -1, 0);
  for (const { holder, steer, spin, side } of wheels) {
    holder.position.z += 0.16 * side;
    spin.rotation.z = 1.2;
    const nozzle = holder.getObjectByName('time-machine-nozzle');
    const hub = steer.getWorldPosition(new THREE.Vector3());
    const jet = nozzle.getWorldPosition(new THREE.Vector3());
    assert.ok(new THREE.Vector3(0, 0, 1).applyQuaternion(spin.getWorldQuaternion(new THREE.Quaternion())).distanceTo(down) < 1e-6);
    assert.ok(Math.hypot(jet.x - hub.x, jet.z - hub.z) < 1e-6);
    assert.ok(jet.y < hub.y - 0.105);
    assert.ok(nozzle.visible && nozzle.children.slice(-2).every(part => part.visible));
    assert.ok(down.clone().applyQuaternion(nozzle.getWorldQuaternion(new THREE.Quaternion())).distanceTo(down) < 1e-6);
  }
  updateTimeMachineJets(model, 0);
  for (const { steer, holder } of wheels) {
    assert.equal(steer.rotation.x, 0);
    assert.ok(steer.position.y === 0);
    assert.equal(holder.getObjectByName('time-machine-nozzle').visible, false);
  }
});

test('a saucer starts airborne with clearance over the tallest nearby roof', () => {
  const saucer = new Saucer();
  const ground = 27;
  assert.equal(saucerSpawnAltitude(ground, [28, 52]), 92);
  const altitude = saucerSpawnAltitude(ground, [73, 235, 127]);
  assert.equal(altitude, 251);
  saucer.reset(ground, altitude);
  assert.equal(saucer.airborne, true);
  const body = new VehicleController([-8.8, 40.15], 0);
  assert.equal(saucer.step(1 / 60, body, altitude, new Set(), () => ({ ground, roof: 235 })), altitude);
});

test('player lightning cruises at nearly rocket speed with the larger visible core', () => {
  const origin = [-8.8, 40.15];
  const target = { position: offsetPosition(origin, 0, 300), altitude: 40 };
  const ball = { position: origin, altitude: 40, diameter: SAUCER_LIGHTNING_DIAMETER,
    age: 0, velocity: { e: 0, n: 81, u: 0 }, phase: 0, target, coasting: false };
  for (let i = 0; i < 20; i++) {
    ball.age += 0.05;
    Object.assign(ball, advanceLightning(ball, target, 0.05, SAUCER_LIGHTNING_SPEED));
  }
  assert.equal(ball.diameter, 10);
  assert.ok(metersBetween(origin, ball.position) > 90);
  assert.ok(Math.hypot(ball.velocity.e, ball.velocity.n, ball.velocity.u) > 100);
});

test('tank pivots on its tracks and its turret retains the laser and rocket mounts', () => {
  const origin = [-8.8, 40.15];
  const tank = new VehicleController(origin, 0);
  const model = buildTank('#2e6797');
  const belts = model.root.children.filter(child => child.isInstancedMesh);
  assert.equal(belts.length, 2);
  const treadPoints = Array.from({ length: belts[0].count }, (_, index) => {
    const matrix = new THREE.Matrix4();
    belts[0].getMatrixAt(index, matrix);
    return new THREE.Vector3().setFromMatrixPosition(matrix);
  });
  // the links run the loop the model's tracks ran: along the ground, over the wheels, round both ends
  assert.ok(Math.min(...treadPoints.map(point => point.y)) < 0.15, 'the lower run lies on the ground');
  assert.ok(Math.max(...treadPoints.map(point => point.y)) > 2, 'the upper run rides over the wheels');
  assert.ok(Math.max(...treadPoints.map(point => point.z)) > 3.5 && Math.min(...treadPoints.map(point => point.z)) < -3.5, 'round both ends');
  assert.equal(model.legs.length, 0);
  assert.equal(model.jets.length, 0);
  assert.equal(model.build.paint, '#2e6797');
  assert.equal(model.build.arms.weapon, 'laser');
  assert.equal(model.rocketMuzzles.length, 12);
  const rig = new MechRig(model);
  const trackPosition = () => belts.map(belt => {
    const matrix = new THREE.Matrix4();
    belt.getMatrixAt(16, matrix);
    return new THREE.Vector3().setFromMatrixPosition(matrix);
  });
  const contact = () => 0;
  const aim = { position: offsetPosition(origin, 0, 25), altitude: 2 };
  rig.update(1 / 60, origin, tank.heading, 0, 0, contact, aim);
  const before = trackPosition();
  tank.driveTracks(0.04, new Set(['KeyD']), TANK_SPEED, 5.2);
  rig.update(0.04, tank.position, tank.heading, 0, 0, contact, aim);
  const after = trackPosition();
  assert.equal(tank.speed, 0);
  assert.ok(metersBetween(origin, tank.position) < 0.0001);
  assert.ok(tank.heading > 0);
  assert.ok((after[0].z - before[0].z) * (after[1].z - before[1].z) < 0);
  assert.ok(Math.abs(model.cabin.rotation.y - tank.heading) < 0.001);
});

test('a cloak flickers out, hides wholly, and flickers back in quicker', async () => {
  const { Cloak, CLOAK_OUT_S, CLOAK_IN_S } = await import('../src/game/Cloak.ts');
  const cloak = new Cloak();
  assert.equal(cloak.visible(0), true);
  cloak.set(true, 10);
  const flicker = Array.from({ length: 40 }, (_, i) => cloak.visible(10 + i * CLOAK_OUT_S / 40));
  assert.ok(flicker.includes(true) && flicker.includes(false));
  assert.ok(cloak.glitch(10 + CLOAK_OUT_S / 2) > 0.5);
  assert.equal(cloak.hidden(10 + CLOAK_OUT_S * 0.9), false);
  assert.equal(cloak.hidden(10 + CLOAK_OUT_S), true);
  assert.equal(cloak.visible(10 + CLOAK_OUT_S + 1), false);
  assert.equal(cloak.glitch(10 + CLOAK_OUT_S + 1), 0);
  cloak.set(false, 20);
  assert.equal(cloak.hidden(20), false);
  assert.equal(cloak.visible(20 + CLOAK_IN_S), true);
});

test('a fast lightning sphere cannot skip the player or hit through a wall between frames', () => {
  const here = [0, 0], flight = new InvasionFlight(here, 0, () => 0, 0, () => 0.5);
  const fire = () => flight.pose.lightning.push({ position: offsetPosition(here, -5, 0), altitude: 3,
    diameter: 1, age: 0, velocity: { e: 85, n: 0, u: 0 }, phase: 0, target: null, coasting: true });
  const hits = [];
  const step = collision => flight.updateLightning(0.12, here, 3, () => assert.fail('unexpected shot'), collision, hit => hits.push(hit));
  fire();
  assert.equal(step(() => null), 1);
  assert.equal(hits.length, 1);
  assert.ok(Math.abs(hits[0].position[0]) < 1e-8);
  assert.equal(flight.pose.lightning.length, 0);
  const wall = { position: offsetPosition(here, -4, 0), altitude: 3 };
  fire();
  assert.equal(step(() => wall), 0);
  assert.equal(hits.at(-1), wall);
});

test('lightning prefers a city target and breaks player homing before impact', () => {
  const origin = [-8.8, 40.15];
  const ground = () => 0;
  const city = new InvasionFlight(origin, 0, ground, 0, () => 0.5);
  for (let i = 0; i < 261; i++) city.update(0.05, ground, false);
  const cityTarget = { position: city.pose.position, altitude: 0 };
  city.updateLightning(0.05, origin, 3, () => cityTarget, () => null, () => {});
  assert.equal(city.pose.lightning[0].target, cityTarget);
  assert.equal(city.pose.lightning[0].diameter, 1.5);

  const attack = new InvasionFlight(origin, 0, ground, 0, () => 0);
  for (let i = 0; i < 261; i++) attack.update(0.05, ground, true);
  const player = offsetPosition(attack.pose.position, 115, 0);
  const update = (p) => attack.updateLightning(0.05, p, 3, () => cityTarget, () => null, () => {});
  // a shot like a rocket's: fired straight at us, fast, it does not steer after (and winds a light spiral)
  for (let i = 0; i < 10; i++) assert.equal(update(player), 0);
  const sphere = attack.pose.lightning[0];
  assert.equal(sphere.target, null);
  assert.ok(sphere.coasting);
  assert.ok(Math.hypot(sphere.velocity.e, sphere.velocity.n, sphere.velocity.u) > 80 && sphere.spiral > 0);
  const velocity = { ...sphere.velocity };
  assert.equal(update(offsetPosition(player, 0, 25)), 0);
  assert.deepEqual(sphere.velocity, velocity);
});

test('the crosshair picks a distant saucer in the air and still respects an intervening wall', () => {
  const origin = [-8.8, 40.15];
  const camera = new MapCamera();
  Object.assign(camera.state, { center: origin, zoom: 16, pitch: 65, bearing: 0, elevation: 0, width: 1280, height: 720 });
  camera.update();
  const ufo = { position: offsetPosition(origin, 0, 600), altitude: 74, ground: 0, phase: 'hover', lightning: [] };
  const center = camera.project(...ufo.position, ufo.altitude);
  const map = Object.assign(Object.create(ThreeMap.prototype), { camera, groundAt: () => 0, raycastBuildings: () => null });
  const picked = map.pickScreen(center.x, center.y, ufo);
  assert.equal(picked.air, true);
  assert.ok(picked.altitude > 65);
  const wall = { point: offsetPosition(origin, 0, 80), altitude: 32 };
  map.raycastBuildings = () => wall;
  assert.deepEqual(map.pickScreen(center.x, center.y, ufo), { ...wall, wall: true });
});

test('the saucer edge arrow stays visible when the ground below is in frame', () => {
  const classes = new Set(['mission-indicator']);
  const classList = {
    contains: key => classes.has(key),
    add: key => classes.add(key),
    remove: key => classes.delete(key),
    toggle: (key, active) => active ? classes.add(key) : classes.delete(key),
  };
  const marker = { element: { style: {}, classList }, arrow: { style: {} }, distance: {} };
  const view = {
    viewSize: () => ({ width: 900, height: 600 }),
    project: (_point, altitude) => ({ x: 450, y: altitude == null ? 250 : -75 }),
    getBearing: () => 0,
  };
  const origin = [-8.8, 40.15], target = offsetPosition(origin, 0, 600);
  placeIndicator(view, marker, origin, target, Infinity, false, 94);
  assert.equal(marker.element.style.display, 'flex');
  assert.ok(classes.has('is-edge'));
  placeIndicator(view, marker, origin, target, Infinity);
  assert.equal(marker.element.style.display, 'none');
});

test('a long aircraft shot still intersects the target building beyond the old gun range', () => {
  const origin = [-8.8, 40.15];
  const rectangle = (east, north) => [
    [-8, -8], [8, -8], [8, 8], [-8, 8], [-8, -8],
  ].map(([e, n]) => offsetPosition(origin, east + e, north + n));
  const roof = { eaves: 20, peak: 20, half: 0, ridgeA: null, ridgeB: null };
  const world = Object.assign(Object.create(WorldTiles.prototype), {
    eachFootprint: (_center, _radius, visitor) => {
      visitor(() => [rectangle(80, 620)], 20, roof, 0, 0);
      visitor(() => [rectangle(0, 1110)], 20, roof, 0, 0);
    },
  });
  const hit = world.raycastBuildings(origin, 285, offsetPosition(origin, 0, 1180), 0, 1);
  assert.ok(hit && metersBetween(origin, hit.point) > 1100);
  assert.ok(hit.altitude <= 20);
});

test('mechs can fight city fires and take the invasion mission', () => {
  const mech = { beastsOpen: () => true, car: { id: MECH_ID }, isFighter: () => false, isMech: GameEngine.prototype.isMech, isFireTruck: GameEngine.prototype.isFireTruck };
  assert.equal(GameEngine.prototype.canFightFires.call(mech), true);
  assert.equal(GameEngine.prototype.canFightFires.call(mech, 'other'), false);
  assert.ok(new Missions(mech).missionKinds().includes('invasion'));
  const state = createFireCallState();
  const spot = [-8.8, 40.15];
  let fires = 0;
  const taken = [];
  const world = {
    mode: 'roam', position: spot, heading: 0,
    nextJob: () => ({ id: 'm:fire:14/7808/6190:3', kind: 'fire', position: spot, seed: 7 }),
    take: (job, start) => { taken.push(job.id); start(); }, pass() {},
    fireFacadesNear: () => ({ panes: [{ at: spot, altitude: 4, oe: 1, on: 0 }] }),
    setFireHouse: ({ panes }) => { fires += panes.length; },
    say() {}, syncMissionVisuals() {},
  };
  updateFireCall(state, world, true);
  assert.equal(fires, 0);
  assert.equal(state.active, false);
  assert.deepEqual(state.pickup, spot);
  startFireCall(state, world);
  assert.equal(state.active, true);
  assert.equal(fires, 1);
  assert.deepEqual(taken, ['m:fire:14/7808/6190:3'], 'a call taken is out of the game for everybody');
});

test('the fighter reaches takeoff speed, banks, stays under the ceiling and lands on approach', () => {
  const fighter = new Fighter();
  const body = new VehicleController([-8.8, 40.15], 0);
  const world = { surface: () => ({ ground: 22, water: false }), blocked: () => false };
  const dt = 1 / 60, power = new Set(['KeyW']);
  let altitude = 22;
  const step = (keys, x = 0, y = 0) => {
    const result = fighter.step(dt, body, altitude, keys, { x, y }, world);
    altitude = result.altitude;
    return result.event;
  };
  for (let i = 0; i < 180; i++) assert.equal(step(power), undefined);
  assert.ok(body.speed * 3.6 < 200);
  while (!fighter.airborne) step(power);
  assert.ok(body.speed * 3.6 >= 200);
  for (let i = 0; i < 60; i++) step(new Set(['KeyW', 'KeyD']), 0, 0.35);
  assert.ok(body.heading > 0.3 && fighter.roll > 0.2);
  for (let i = 0; i < 750; i++) step(power, 0, 0.88);
  assert.ok(fighter.heightAboveGround(altitude) > 340);
  assert.ok(altitude <= 22 + FIGHTER_CEILING);

  const brake = new Set(['KeyS']);
  for (let i = 0; i < 800 && body.speed * 3.6 > 127; i++) step(brake);
  for (let i = 0; i < 1850 && altitude > 40; i++) step(brake, 0, -0.72);
  let contact;
  for (let i = 0; i < 1100 && fighter.airborne; i++) contact = step(brake, 0, -0.13);
  assert.equal(contact, 'landing');
  assert.ok(body.speed * 3.6 >= 100 && body.speed * 3.6 <= 150);
});

test('a jet into a wall goes to pieces there: the impact carries its speed and the wall face, healthy or falling', () => {
  for (const falling of [false, true]) {
    const fighter = new Fighter();
    const body = new VehicleController([-8.8, 40.15], 0);
    let wallAhead = false;
    const world = { surface: () => ({ ground: 22, water: false }), blocked: () => wallAhead && { wall: [0, -1] } };
    let altitude = 22;
    while (!fighter.airborne) altitude = fighter.step(1 / 60, body, altitude, new Set(['KeyW']), { x: 0, y: 0 }, world).altitude;
    for (let i = 0; i < 120; i++) altitude = fighter.step(1 / 60, body, altitude, new Set(['KeyW']), { x: 0, y: 0.3 }, world).altitude;
    if (falling) fighter.fall();
    wallAhead = true;
    const result = fighter.step(1 / 60, body, altitude, new Set(), { x: 0, y: 0 }, world);
    assert.equal(result.event, 'crash');
    assert.ok(result.altitude > 30, 'hit up in the air, not on the ground');
    assert.ok(result.impact && result.impact.speed > TAKEOFF_SPEED);
    assert.deepEqual(result.impact.wall, [0, -1]);
    assert.equal(fighter.buried, falling);
  }
  // a roof or a train (no wall face): still an impact, the pieces just fly on
  const fighter = new Fighter();
  const body = new VehicleController([-8.8, 40.15], 0);
  let hit = false;
  const world = { surface: () => ({ ground: 22, water: false }), blocked: () => hit };
  let altitude = 22;
  while (!fighter.airborne) altitude = fighter.step(1 / 60, body, altitude, new Set(['KeyW']), { x: 0, y: 0 }, world).altitude;
  hit = true;
  const result = fighter.step(1 / 60, body, altitude, new Set(['KeyW']), { x: 0, y: 0 }, world);
  assert.equal(result.event, 'crash');
  assert.ok(result.impact && result.impact.wall === undefined);
});

test('a jet and a saucer keep their height over a hillside rising ahead instead of flying into it', () => {
  // flat to 400 m north, then a 35% slope up
  const origin = [-112.1, 36.1];
  const hill = (p) => Math.max(0, (p[1] - origin[1]) * 110_540 - 400) * 0.35;
  const fighter = new Fighter();
  const body = new VehicleController(origin, 0);
  const world = { surface: (p) => ({ ground: hill(p), water: false }), blocked: () => false };
  let altitude = 0;
  while (!fighter.airborne) altitude = fighter.step(1 / 60, body, altitude, new Set(['KeyW']), { x: 0, y: 0 }, world).altitude;
  for (let i = 0; i < 60; i++) altitude = fighter.step(1 / 60, body, altitude, new Set(['KeyW']), { x: 0, y: 0.2 }, world).altitude;
  let lowest = Infinity;
  for (let i = 0; i < 60 * 12; i++) {
    const result = fighter.step(1 / 60, body, altitude, new Set(['KeyW']), { x: 0, y: 0 }, world);
    assert.notEqual(result.event, 'crash', 'flew into the hill at ' + Math.round((body.position[1] - origin[1]) * 110_540) + ' m');
    altitude = result.altitude;
    if (hill(body.position) > 50) lowest = Math.min(lowest, altitude - hill(body.position));
  }
  assert.ok(fighter.airborne && lowest >= 5, 'over the slope at ' + lowest.toFixed(1) + ' m');

  const saucer = new Saucer(), ufo = new VehicleController(origin, 0);
  let height = 0;
  const support = (p) => ({ ground: hill(p), roof: -Infinity });
  for (let i = 0; i < 60; i++) height = saucer.step(1 / 60, ufo, height, new Set(['Space']), support, undefined, undefined, true, hill);
  let worst = Infinity;
  for (let i = 0; i < 60 * 8; i++) {
    height = saucer.step(1 / 60, ufo, height, new Set(['KeyW']), support, undefined, undefined, true, hill);
    // the rim 50 m ahead stays clear of the slope
    worst = Math.min(worst, height + saucerHullClearance(50) - hill(offsetPosition(ufo.position, 0, 50)));
  }
  assert.ok(hill(ufo.position) > 150 && worst >= -0.5, 'rim into the slope by ' + (-worst).toFixed(1) + ' m, went ' + Math.round((ufo.position[1] - origin[1]) * 110_540) + ' m, speed ' + Math.round(ufo.speed));
});

test('a nose-down jet descends past a ridge it is not about to hit', () => {
  // A ridge 175 m ahead used to hold the jet at the ridge plus its current
  // height and flatten the nose, so a mountain beacon below that floor was unreachable.
  const origin = [-112.1, 36.2];
  const north = (p) => (p[1] - origin[1]) * 111319.49;
  const ridge = (p) => north(p) > 175 ? 100 : 0;
  const fighter = new Fighter();
  const body = new VehicleController(origin, 0);
  fighter.airborne = true;
  body.speed = 80;
  let altitude = 120;
  const world = { surface: (p) => ({ ground: ridge(p), water: false }), blocked: () => false };
  for (let i = 0; i < 50; i++) {
    const result = fighter.step(1 / 60, body, altitude, new Set(), { x: 0, y: -0.9 }, world);
    assert.notEqual(result.event, 'crash');
    altitude = result.altitude;
  }
  assert.ok(fighter.pitch < -0.15, 'nose stayed down, pitch ' + fighter.pitch.toFixed(2));
  assert.ok(altitude < 112, 'descended to ' + altitude.toFixed(1));
  assert.ok(altitude > ridge(body.position) + 8);
});

test('obstacles and water stop the fighter on the runway without wrecking it', () => {
  for (const water of [false, true]) {
    const fighter = new Fighter();
    const origin = [-8.8, 40.15];
    const body = new VehicleController(origin, 0);
    body.speed = TAKEOFF_SPEED;
    const world = {
      surface: p => ({ ground: 22, water: water && p[1] > origin[1] }),
      blocked: p => !water && p[1] > origin[1],
    };
    const result = fighter.step(1 / 60, body, 22, new Set(['KeyW']), { x: 0, y: 0 }, world);
    assert.deepEqual(result, { altitude: 22 });
    assert.equal(fighter.airborne, false);
    assert.equal(body.speed, 0);
    assert.deepEqual(body.position, origin);
  }
});

test('above 200 km/h the fighter lifts off by itself, including from a rising runway', () => {
  const fighter = new Fighter();
  const origin = [-8.8, 40.15];
  const body = new VehicleController(origin, 0);
  body.speed = TAKEOFF_SPEED + 0.15;
  const world = {
    surface: p => ({ ground: 22 + (p[1] - origin[1]) * 111319 * 0.18, water: false }),
    blocked: () => false,
  };
  const keys = new Set();
  const cursor = { x: 0, y: 0 };
  const takeoff = fighter.step(1 / 60, body, 22, keys, cursor, world);
  assert.equal(takeoff.event, 'takeoff');
  const next = fighter.step(1 / 60, body, takeoff.altitude, keys, cursor, world);
  assert.equal(next.event, undefined);
  assert.ok(next.altitude > world.surface(body.position).ground);
});

test('the fighter rolls once per double tap and keeps rolling smoothly during repeated taps', () => {
  for (const [key, side, repeat] of [['KeyA', -1, false], ['KeyD', 1, false], ['KeyA', -1, true]]) {
    const fighter = new Fighter();
    const body = new VehicleController([-8.8, 40.15], 0);
    fighter.airborne = true;
    body.speed = 80;
    fighter.tap(key, 0);
    fighter.tap(key, 150);
    const world = { surface: () => ({ ground: 0, water: false }), blocked: () => false };
    let rotation = 0, previous = 0;
    for (let i = 1; i <= 240; i++) {
      if (repeat && i < 148 && i % 13 === 0) fighter.tap(key, 150 + i * 1000 / 60);
      fighter.step(1 / 60, body, 150, new Set(), { x: 0, y: 0 }, world);
      const change = fighter.roll - previous;
      const delta = side * Math.atan2(Math.sin(change), Math.cos(change));
      assert.ok(delta >= -0.001 && delta < 0.19, 'the angle advances continuously through each full roll');
      rotation += delta;
      previous = fighter.roll;
    }
    assert.equal(fighter.roll, 0);
    assert.equal(body.heading, 0);
    if (repeat) assert.ok(rotation >= Math.PI * 6 - 0.001);
    else assert.ok(Math.abs(rotation - Math.PI * 2) < 0.001);
  }
});

test('SS reverses course after a half loop and WW makes a full loop on the original course', () => {
  for (const key of ['KeyS', 'KeyW']) {
    const fighter = new Fighter();
    const body = new VehicleController([-8.8, 40.15], 20);
    const heading = body.heading;
    fighter.airborne = true;
    body.speed = 95;
    fighter.tap(key, 0);
    fighter.tap(key, 180);
    assert.equal(fighter.reverseAhead, key === 'KeyS');
    let altitude = 140, maxAltitude = altitude, maxPitch = 0, maxRoll = 0;
    const world = { surface: () => ({ ground: 0, water: false }), blocked: () => false };
    for (let i = 0; i < 200; i++) {
      altitude = fighter.step(1 / 60, body, altitude, new Set(), { x: 0, y: 0 }, world).altitude;
      assert.equal(body.heading + (fighter.reverseAhead ? Math.PI : 0), heading + (key === 'KeyS' ? Math.PI : 0));
      maxAltitude = Math.max(maxAltitude, altitude);
      maxPitch = Math.max(maxPitch, fighter.pitch);
      maxRoll = Math.max(maxRoll, fighter.roll);
      assert.ok(Math.abs(fighterCameraPitch(fighter.pitch)) <= 0.52);
    }
    assert.ok(maxAltitude > 200);
    assert.equal(fighter.pitch, 0);
    assert.equal(fighter.roll, 0);
    if (key === 'KeyS') {
      assert.ok(Math.abs(body.heading - heading - Math.PI) < 1e-9);
      assert.ok(maxPitch > 3 && maxRoll > 3);
    } else {
      assert.equal(body.heading, heading);
      assert.ok(maxPitch > 6);
      assert.ok(Math.abs(altitude - 140) < 1);
    }
  }
});

test('fighter Cobra and Bell hold their heading and follow separate pitch and velocity profiles', () => {
  const dt = 1 / 60;
  const world = { surface: () => ({ ground: 0, water: false }), blocked: () => false };
  for (const [first, second, bell] of [['KeyW', 'KeyS', false], ['KeyS', 'KeyW', true]]) {
    const fighter = new Fighter(), body = new VehicleController([-8.8, 40.15], 63);
    const heading = body.heading;
    fighter.airborne = true;
    body.speed = 90;
    let altitude = 140;
    fighter.tap(first, 0);
    fighter.tap(second, 400);
    assert.equal(fighter.invulnerable, false, 'expired taps are ignored');
    fighter.clearTaps();
    fighter.tap(first, 500);
    fighter.tap(second, 650);
    assert.equal(fighter.invulnerable, true);

    const game = {
      driving: true, mode: 'roam', wanted: { fight: false }, crime: {}, playerHp: 100, hitNoticeAt: Infinity,
      get fighterInvulnerable() { return fighter.invulnerable; },
      shieldAbsorbs: () => false, evadesProjectiles: () => fighter.evadesProjectiles,
    };
    const combat = new Combat(game);
    combat.damagePlayer(25);
    combat.projectileHit(25);
    combat.hitByPlayer('Rival', 25);
    assert.equal(game.playerHp, 100);

    const frames = [];
    for (let i = 0; i < 420 && fighter.invulnerable; i++) {
      const before = body.position, height = altitude, speed = body.speed;
      const result = fighter.step(dt, body, altitude, new Set(['KeyW', 'KeyD']), { x: 1, y: -1 }, world);
      assert.equal(result.event, undefined);
      altitude = result.altitude;
      assert.equal(body.heading, heading);
      assert.ok(Math.abs(body.speed - speed) < 6, 'speed is continuous');
      frames.push({ pitch: fighter.pitch, altitude, lift: altitude - height, speed: body.speed,
        forward: metersBetween(before, body.position) });
      assert.equal(fighter.turningOver, fighter.invulnerable);
    }

    assert.ok(Math.abs(frames.length * dt - (bell ? 5.95 : 5.68)) <= dt);
    assert.equal(fighter.invulnerable, false);
    assert.equal(fighter.pitch, 0);
    assert.equal(body.speed, 90);
    if (bell) {
      const isVertical = frame => Math.abs(frame.pitch - Math.PI / 2) < 1e-8 && frame.forward < 1e-6;
      assert.ok(frames.some(frame => isVertical(frame) && frame.lift > 0.4));
      assert.ok(frames.filter(frame => isVertical(frame) && frame.speed === 0 && frame.lift === 0).length >= 15);
      assert.ok(frames.some(frame => isVertical(frame) && frame.lift < -0.07));
      assert.ok(frames.some(frame => Math.abs(frame.pitch) < 0.1 && frame.forward > 0.1 && frame.lift < -0.1));
      assert.ok(frames.some(frame => frame.pitch === -Math.PI / 2 && frame.lift < -0.3 && frame.forward < 1e-6));
    } else {
      assert.ok(frames.every(frame => frame.forward > 0 && Math.abs(frame.altitude - 140) < 2));
      assert.ok(Math.max(...frames.map(frame => frame.altitude)) > 141);
      assert.ok(Math.abs(altitude - 140) < 0.01);
      const peak = 110 * Math.PI / 180;
      const hold = frames.filter(frame => Math.abs(frame.pitch - peak) < 1e-8 && frame.speed < 12);
      assert.ok(Math.abs(hold.length * dt - 1.5) <= dt);
      const levelRecovery = frames.slice(-150);
      assert.ok(levelRecovery.every(frame => frame.pitch === 0));
      assert.ok(levelRecovery[0].speed < 30 && levelRecovery.at(-1).speed === 90);
    }
    fighter.step(dt, body, altitude, new Set(['KeyW', 'KeyD']), { x: 1, y: -1 }, world);
    assert.ok(body.heading > heading && fighter.pitch < 0 && body.speed > 90);
    combat.damagePlayer(25);
    assert.equal(game.playerHp, 75);
  }
});

test('the fighter can perform a Bell at the normal ceiling', () => {
  const fighter = new Fighter(), body = new VehicleController([-8.8, 40.15], 0);
  const world = { surface: () => ({ ground: 0, water: false }), blocked: () => false };
  let altitude = FIGHTER_CEILING;
  fighter.airborne = true;
  body.speed = 145;
  fighter.step(1 / 60, body, altitude, new Set(), { x: 0, y: 0 }, world);
  fighter.tap('KeyS', 0);
  fighter.tap('KeyW', 150);
  assert.equal(fighter.invulnerable, true);
  let maximum = altitude, stopped = false;
  for (let i = 0; i < 420 && fighter.invulnerable; i++) {
    altitude = fighter.step(1 / 60, body, altitude, new Set(), { x: 0, y: 0 }, world).altitude;
    maximum = Math.max(maximum, altitude);
    if (body.speed === 0 && altitude === maximum) stopped = true;
  }
  assert.ok(stopped && maximum > FIGHTER_CEILING + 15);
  assert.ok(altitude < maximum - 10);
  const after = fighter.step(1 / 60, body, altitude, new Set(), { x: 0, y: 0 }, world);
  assert.ok(Math.abs(after.altitude - altitude) < 1);
});

test('WW follows a constant-speed arc even when the ceiling tightens the loop', () => {
  const fighter = new Fighter(), body = new VehicleController([-8.8, 40.15], 0);
  fighter.airborne = true;
  body.speed = 95;
  fighter.tap('KeyW', 0);
  fighter.tap('KeyW', 140);
  const world = { surface: () => ({ ground: 0, water: false }), blocked: () => false };
  const origin = body.position;
  let altitude = 320, stride = 0;
  for (let i = 0; i < 200 && fighter.looping; i++) {
    const from = body.position, height = altitude;
    altitude = fighter.step(1 / 60, body, altitude, new Set(['KeyW']), { x: 0, y: 0 }, world).altitude;
    const distance = Math.hypot(metersBetween(from, body.position), altitude - height);
    if (i === 0) stride = distance;
    assert.ok(Math.abs(distance - stride) < 0.002, 'the last loop tick covers the same distance as every other tick');
  }
  assert.equal(body.speed, 95);
  assert.ok(Math.abs(altitude - 320) < 0.001 && metersBetween(origin, body.position) < 0.001);
  const exit = fighter.step(1 / 60, body, altitude, new Set(), { x: 0, y: 0 }, world);
  const exitStride = Math.hypot(metersBetween(origin, body.position), exit.altitude - altitude);
  assert.ok(exitStride > stride && exitStride - stride < 0.1, 'normal flight resumes without jumping to full cruise speed');
});

test('rolling the fighter keeps the fuselage center on the flight path', () => {
  const model = new THREE.Group();
  const center = new THREE.Vector3(0, FIGHTER_ROLL_AXIS, 0);
  const origin = new THREE.Vector3(5, 20, 3);
  const fixed = origin.clone().add(center);
  for (const roll of [0, Math.PI / 2, Math.PI, 3 * Math.PI / 2]) {
    model.position.copy(origin);
    model.rotation.set(0, 0, roll);
    placeFighterRollPivot(model);
    assert.ok(model.localToWorld(center.clone()).distanceTo(fixed) < 1e-9);
  }
});

test('a taxiing fighter knocks down trees and poles with its nose and both wings from 50 km/h', async () => {
  const { PROP_KIND } = await import('../src/world3d/tiles/propKind.ts');
  const mesh = { instanceMatrix: { array: new Float32Array(16) }, userData: { instanceSlots: new Map([[0, 0]]) } };
  // The next 23 cm of travel bring all three probes into contact at once.
  const fell = new Float32Array([
    PROP_KIND.tree, 20, 20 - 8.67, 0, 9, 0, 0, -1,
    PROP_KIND.lamp, 26, 20 + 2.23, 0, 7, 0, -1, -1,
    PROP_KIND.railMast, 14, 20 + 2.23, 0, 6, 0, -1, -1,
  ]);
  const live = {
    key: 'street', tile: { z: 14 }, data: { corner: [-20, 20], metersScale: 1, vegetation: { fell } },
    props: new Map([['flora0', [mesh]], ['lamp', [mesh]], ['railMast', [mesh]]]),
  };
  const damage = [], sounds = [], events = [];
  const world = Object.assign(Object.create(WorldTiles.prototype), {
    tiles: new Map([[live.key, live]]), fallen: new Map(), onDamage: hit => damage.push(hit),
    raycastBuildings: () => null, raycastGlass: () => null, lampOut() {},
  });
  const map = Object.assign(Object.create(ThreeMap.prototype), {
    world, relief: true, groundAt: () => 0, waterLevelAt: () => null, emit: event => events.push(event),
    viewSize: () => ({ width: 800, height: 600 }), triggerRepaint() {},
  });
  const vehicle = new VehicleController([0, 0], 0);
  const game = Object.assign(Object.create(GameEngine.prototype), {
    map, fighter: new Fighter(), vehicle, altitude: 0, combat: { dying: false }, fuel: { empty: false },
    collisions: new BuildingCollisions(), ground: { trainShot: () => null }, audio: { knocked: kind => sounds.push(kind) },
  });
  const roll = kmh => {
    vehicle.speed = kmh / 3.6 + 2 / 60; // compensate for one tick of coasting
    game.stepFighter(1 / 60, new Set());
  };
  world.raycastBuildings = from => from[1] > 0 ? { point: from } : null;
  roll(150);
  assert.equal(vehicle.speed, 0, 'a solid wall still stops the jet');
  assert.equal(world.fallen.size, 0);
  world.raycastBuildings = () => null;
  roll(49.9);
  assert.equal(vehicle.speed, 0);
  assert.equal(world.fallen.size, 0);
  roll(50);
  assert.equal(vehicle.speed, 50 / 3.6);
  assert.ok(vehicle.position[1] > 0);
  assert.equal(world.fallen.size, 3);
  assert.deepEqual(sounds, [PROP_KIND.tree, PROP_KIND.lamp, PROP_KIND.railMast]);
  assert.deepEqual(events, ['topple']);
  assert.equal(damage.length, 3);
  assert.ok(damage.every(hit => hit.speed === vehicle.speed && hit.direction[1] === -1));
  roll(90);
  assert.equal(damage.length, 3);
});

test('a fighter clears a roof above its collision geometry', () => {
  const start = [-8.8, 40.15];
  const ring = [[-5, 1], [5, 1], [5, 12], [-5, 12]].map(([e, n]) => offsetPosition(start, e, n));
  const roof = { eaves: 20, peak: 20, half: 0, ridgeA: null, ridgeB: null };
  const world = {
    eachFootprint: (_center, _radius, visit) => visit(() => [ring], 20, roof, 0, 0),
    landmarkSolids: () => [],
    raycastBuildings: WorldTiles.prototype.raycastBuildings,
    raycastProps: () => null,
    raycastGlass: () => null,
  };
  const map = Object.assign(Object.create(ThreeMap.prototype), {
    world, relief: true, groundAt: () => 0, waterLevelAt: () => null,
    viewSize: () => ({ width: 800, height: 600 }),
  });
  const fighter = new Fighter(), vehicle = new VehicleController(start, 0);
  const game = Object.assign(Object.create(GameEngine.prototype), {
    map, fighter, vehicle, altitude: 22, car: { id: FIGHTER_ID }, combat: { dying: false },
    fuel: { empty: false }, ground: { trainShot: () => null }, webbedUntil: 0,
  });
  fighter.airborne = true;
  vehicle.speed = 90;
  for (let i = 0; i < 10; i++) game.stepFighter(1 / 60, new Set());
  assert.ok(eastNorth(start, vehicle.position).north > 12);
  assert.equal(game.altitude, 22);
  assert.equal(vehicle.speed, 90);
  assert.ok(map.raycastBuildings(start, 18, vehicle.position, 18), 'the wall still blocks a low ray');
});

test('a spider web visibly tethers a fighter and a stalled ground impact wrecks it', (t) => {
  const savedDocument = globalThis.document;
  globalThis.document = { createElement: () => ({ getContext: () => ({
    createRadialGradient: () => ({ addColorStop() {} }), fillRect() {},
    beginPath() {}, moveTo() {}, lineTo() {}, closePath() {}, fill() {}, save() {}, restore() {}, clip() {},
  }) }) };
  let now = 1000, layer;
  t.mock.method(performance, 'now', () => now);
  try {
    const start = [0, 0], car = cars.find(car => car.id === FIGHTER_ID);
    const fighter = new Fighter(), vehicle = new VehicleController(start, 0);
    fighter.airborne = true;
    vehicle.speed = 90;
    const map = {
      groundAt: () => 0, waterLevelAt: () => null, surfaceAt: () => 'paved', shadowSun: () => ({ dir: [0, 1, 0], share: 0 }), castMovingShadow: () => 0, sightRange: () => 2000,
      getCenter: () => ({ lng: 0, lat: 0 }), getPitch: () => 40, getBearing: () => 0, getZoom: () => 19,
      viewSize: () => ({ width: 800, height: 600 }), triggerRepaint() {}, prepareObject() {},
      raycastBuildings: () => null, setFlightStream() {}, setMinimumViewDistance() {},
      world: { roofAt: () => null, raycastBuildings: () => null },
    };
    let damage = 0;
    const game = Object.assign(Object.create(GameEngine.prototype), {
      map, fighter, vehicle, car, altitude: 9, webbedUntil: 0, board: {},
      fuel: { empty: false }, ground: { trainShot: () => null },
      combat: { dying: false, damagePlayer: amount => { damage = amount; } },
    });
    layer = vehicleLayer(car, vehicle, () => game.altitude, () => 0, () => 0, () => {});
    layer.fuse();
    layer.onAdd(map);
    game.combatLayer = layer;
    const source = { id: 'enemy-spider', position: offsetPosition(start, 12, 20), altitude: 0 };
    const strand = layer.scene.getObjectByName('player-web-strand');
    const render = () => layer.render(null, { defaultProjectionData: { mainMatrix: new THREE.Matrix4().toArray() } });
    assert.equal(strand.visible, false);
    game.webbed(now, source);
    render();
    assert.equal(strand.visible, true);
    assert.ok(strand.scale.y > 20);
    now = game.webbedUntil;
    render();
    assert.equal(strand.visible, false);

    game.webbed(now, source);
    for (let i = 0; i < 150 && fighter.airborne; i++) {
      now += 1000 / 60;
      game.stepFighter(1 / 60, new Set(['KeyW']), now < game.webbedUntil);
    }
    assert.equal(game.altitude, 0);
    assert.equal(damage, car.maxHp);
    assert.equal(vehicle.speed, 0);
    render();
    assert.equal(strand.visible, false);
  } finally {
    layer?.onRemove();
    if (savedDocument === undefined) delete globalThis.document;
    else globalThis.document = savedDocument;
  }
});

test('coin instances follow camera changes, retain rim intersections and upload only visible slots', () => {
  const savedDocument = globalThis.document;
  globalThis.document = { createElement: () => ({ getContext: () => ({
    createRadialGradient: () => ({ addColorStop() {} }), fillRect() {},
    beginPath() {}, moveTo() {}, lineTo() {}, closePath() {}, fill() {}, save() {}, restore() {}, clip() {},
  }) }) };
  let layer;
  try {
    const here = [-8.42, 40.2], car = cars.find(entry => entry.id === FIGHTER_ID);
    layer = vehicleLayer(car, new VehicleController(here, 0), () => 0, () => 0, () => 0, () => {});
    layer.fuse();
    layer.onAdd({
      groundAt: () => 0, waterLevelAt: () => null, surfaceAt: () => 'paved', shadowSun: () => ({ dir: [0, 1, 0], share: 0 }),
      castMovingShadow: () => 0, sightRange: () => 2000, triggerRepaint() {}, prepareObject() {},
      getCenter: () => ({ lng: here[0], lat: here[1] }), getPitch: () => 40, getBearing: () => 0, getZoom: () => 19,
      viewSize: () => ({ width: 800, height: 600 }), world: { roofAt: () => null, raycastBuildings: () => null },
    });
    const render = matrix => layer.render(null, { defaultProjectionData: { mainMatrix: matrix.toArray() } });
    render(new THREE.Matrix4());
    const inverse = layer.placement.clone().invert();
    layer.setPickups([0,1.3,20].map(x => ({ id:String(x), position:offsetPosition(here,x,0), kind:'coin', color:'#ff0' })));
    const coins = layer.scene.children.find(m => m.isInstancedMesh && m.instanceMatrix.count === 2048 && m.renderOrder === 8);
    render(inverse);
    assert.equal(coins.count, 2);
    assert.deepEqual(coins.instanceMatrix.updateRanges, [{ start:0, count:32 }]);
    render(new THREE.Matrix4().makeTranslation(20,0,0).multiply(inverse));
    assert.equal(coins.count, 1);
    assert.ok(Math.abs(coins.instanceMatrix.array[12] + 20) < 0.001);
    render(new THREE.Matrix4().makeTranslation(50,0,0).multiply(inverse));
    assert.equal(coins.count, 0);
    render(inverse);
    assert.equal(coins.count, 2);
  } finally {
    layer?.onRemove();
    if (savedDocument === undefined) delete globalThis.document;
    else globalThis.document = savedDocument;
  }
});

test('returning to a formation behind roofs spreads the jet lock rays without skipping the first clear target', async t => {
  const car = cars.find(c => c.id === FIGHTER_ID);
  let forward = false;
  const rays = [];
  const { here, layer, render } = fallScene(t, async () => {}, {
    world: { raycastBuildings: (_from, _altitude, to, _height, _relief, shadow) => {
      if (shadow) return null;
      const x = Math.round(eastNorth(here, to).east);
      rays.push(x);
      return x < 50 ? {} : null;
    } },
    project: position => ({ x: forward ? 400 + eastNorth([0, 0], position).east : NaN, y: 200 }),
  }, { id: FIGHTER_ID, altitude: 100 });
  const group = Array.from({ length: 6 }, (_, i) => ({
    id: 'formation-' + i, car, driver: '', heading: 0, position: offsetPosition(here, 10 * i, 800 + i * 50),
    fighter: { altitude: 100, pitch: 0, roll: 0 }, battle: { team: 'red', altitude: 100, aim: null },
  }));
  layer.setTargets(group);
  for (let i = 0; i < group.length; i++) { render(16); await new Promise(resolve => setImmediate(resolve)); }
  forward = true;
  render(125);
  assert.deepEqual(rays, [0, 10]);
  render(16);
  assert.deepEqual(rays, [0, 10, 20, 30]);
  render(16);
  assert.deepEqual(rays, [0, 10, 20, 30, 40, 50]);
  assert.equal(layer.rocketLock()?.locked, false);
  render(850);
  assert.ok(Math.abs(layer.rocketLock()?.x - 450) < 0.001);
});

test('fighter rocket lock reacquires visible enemies and Tab can hold a neutral', async (t) => {
  const savedDocument = globalThis.document;
  globalThis.document = { createElement: () => ({ getContext: () => ({
    createRadialGradient: () => ({ addColorStop() {} }), fillRect() {},
    beginPath() {}, moveTo() {}, lineTo() {}, closePath() {}, fill() {}, save() {}, restore() {}, clip() {},
  }) }) };
  let now = 1000, blocked, layer;
  t.mock.method(performance, 'now', () => now);
  try {
    const here = [0, 0], altitude = 50, car = cars.find(car => car.id === FIGHTER_ID);
    const makeTarget = (id, east, north, team) => ({
      id, driver: id, car, heading: 0, position: offsetPosition(here, east, north),
      fighter: { altitude, pitch: 0, roll: 0 },
      battle: team && { team, altitude, aim: null },
    });
    const neutral = makeTarget('neutral', -100, 100);
    const ally = makeTarget('ally', 20, 10, 'blue');
    const first = makeTarget('first', 50, 180, 'red');
    const second = makeTarget('second', 100, 300, 'red');
    const behind = makeTarget('behind', 40, -30, 'red');
    const offscreen = makeTarget('offscreen', 500, 140, 'red');
    const screenX = position => Math.round(400 + eastNorth(here, position).east);
    const project = position => ({
      x: eastNorth(here, position).north > 0 ? screenX(position) : NaN, y: 240,
    });
    layer = vehicleLayer(car, new VehicleController(here, 0), () => altitude, () => 0, () => 0, () => {});
    layer.fuse();
    layer.onAdd({
      groundAt: () => 0, waterLevelAt: () => null, surfaceAt: () => 'paved', shadowSun: () => ({ dir: [0, 1, 0], share: 0 }), castMovingShadow: () => 0, sightRange: () => 2000,
      getCenter: () => ({ lng: 0, lat: 0 }), getPitch: () => 40, getBearing: () => 0, getZoom: () => 19,
      viewSize: () => ({ width: 800, height: 600 }), triggerRepaint() {}, prepareObject() {}, prepareTrafficBuffers() {}, project,
      world: { roofAt: () => null, raycastBuildings: (_from, _altitude, to) => screenX(to) === blocked ? {} : null },
    });
    layer.setTargets([ally, neutral, first, second, behind, offscreen]);
    await new Promise(resolve => setImmediate(resolve));
    const render = (elapsed = 125) => {
      now += elapsed;
      layer.render(null, { defaultProjectionData: { mainMatrix: new THREE.Matrix4().toArray() } });
      return layer.rocketLock();
    };
    // the jets are built one a frame
    for (let i = 0; i < 6; i++) { render(1); await new Promise(resolve => setImmediate(resolve)); }
    const lockOn = target => {
      assert.equal(render()?.locked, false);
      const lock = render(850);
      assert.equal(lock?.locked, true);
      assert.equal(lock?.x, screenX(target.position));
    };
    lockOn(first);
    blocked = screenX(first.position);
    lockOn(second);

    layer.cycleRocketLock();
    lockOn(neutral);
    blocked = undefined;
    assert.equal(render()?.x, screenX(neutral.position), 'a manual selection stays pinned when enemies return');

    blocked = screenX(neutral.position);
    lockOn(first);
    layer.setTargets([ally, neutral, behind, offscreen]);
    blocked = undefined;
    assert.equal(render(), null, 'neutrals, allies and enemies outside the view do not auto-lock');
    layer.cycleRocketLock();
    lockOn(neutral);
  } finally {
    layer?.onRemove();
    if (savedDocument === undefined) delete globalThis.document;
    else globalThis.document = savedDocument;
  }
});

test('fighter rockets lock a dragon only once it is in the fight', async (t) => {
  const savedDocument = globalThis.document;
  globalThis.document = { createElement: () => ({ getContext: () => ({
    createRadialGradient: () => ({ addColorStop() {} }), fillRect() {},
    beginPath() {}, moveTo() {}, lineTo() {}, closePath() {}, fill() {}, save() {}, restore() {}, clip() {},
  }) }) };
  let now = 1000, layer;
  t.mock.method(performance, 'now', () => now);
  try {
    const here = [0, 0], altitude = 50, car = cars.find(entry => entry.id === FIGHTER_ID);
    const dragon = cars.find(entry => entry.id === DRAGON_ID);
    const spot = offsetPosition(here, 40, 180);
    const portal = { position: spot, altitude: 80 };
    // still in the portal, before it tears open; then down, the bar up (no portal disc to paint)
    const spec = (arrival) => ({
      id: 'dragon', driver: 'dragon', car: dragon, heading: 0, position: spot,
      battle: { team: 'red', altitude, aim: null },
      city: { altitude: arrival < 1 ? 40 : 8, pitch: 0, arrival, ...(arrival < 1 ? { portal } : {}) },
    });
    const screenX = position => Math.round(400 + eastNorth(here, position).east);
    layer = vehicleLayer(car, new VehicleController(here, 0), () => altitude, () => 0, () => 0, () => {});
    layer.fuse();
    layer.onAdd({
      groundAt: () => 0, waterLevelAt: () => null, surfaceAt: () => 'paved', shadowSun: () => ({ dir: [0, 1, 0], share: 0 }), castMovingShadow: () => 0, sightRange: () => 2000,
      getCenter: () => ({ lng: 0, lat: 0 }), getPitch: () => 40, getBearing: () => 0, getZoom: () => 19,
      viewSize: () => ({ width: 800, height: 600 }), triggerRepaint() {}, prepareObject() {},
      project: position => ({ x: eastNorth(here, position).north > 0 ? screenX(position) : NaN, y: 240 }),
      world: { roofAt: () => null, raycastBuildings: () => null },
    });
    layer.setTargets([spec(0.2)]);
    const render = (elapsed = 125) => {
      now += elapsed;
      layer.render(null, { defaultProjectionData: { mainMatrix: new THREE.Matrix4().toArray() } });
      return layer.rocketLock();
    };
    assert.equal(render(), null, 'still coming out of its portal: no bar, no lock');
    assert.equal(render(900), null);
    layer.updateTargets([spec(1)]);
    assert.equal(render(200)?.locked, false);
    const lock = render(850);
    assert.equal(lock?.locked, true);
    assert.equal(lock?.x, screenX(spot));
  } finally {
    layer?.onRemove();
    if (savedDocument === undefined) delete globalThis.document;
    else globalThis.document = savedDocument;
  }
});

test('a rocket lock frames a large body around its middle, not its feet', async (t) => {
  const savedDocument = globalThis.document;
  globalThis.document = { createElement: () => ({ getContext: () => ({
    createRadialGradient: () => ({ addColorStop() {} }), fillRect() {},
    beginPath() {}, moveTo() {}, lineTo() {}, closePath() {}, fill() {}, save() {}, restore() {}, clip() {},
  }) }) };
  let now = 1000, layer;
  t.mock.method(performance, 'now', () => now);
  try {
    const here = [0, 0], altitude = 40;
    const jet = cars.find(car => car.id === FIGHTER_ID);
    const dino = cars.find(car => car.id === DINO_ID);
    const foe = {
      id: 'rex', driver: 'rex', car: dino, heading: 0,
      position: offsetPosition(here, 0, 70),
      battle: { team: 'red', altitude: 0 },
    };
    // one pixel per 1.2 m of height, so the bracket's screen position is the altitude it aims at
    const project = (position, alt = 0) => {
      const en = eastNorth(here, position);
      return { x: en.north > 0 ? 420 : NaN, y: 320 - alt * 1.2 };
    };
    layer = vehicleLayer(jet, new VehicleController(here, 0), () => altitude, () => 0, () => 0, () => {});
    layer.fuse();
    layer.onAdd({
      groundAt: () => 0, waterLevelAt: () => null, surfaceAt: () => 'paved', shadowSun: () => ({ dir: [0, 1, 0], share: 0 }),
      castMovingShadow: () => 0, sightRange: () => 2000, exaggeration: 1,
      getCenter: () => ({ lng: 0, lat: 0 }), getPitch: () => 40, getBearing: () => 0, getZoom: () => 19,
      viewSize: () => ({ width: 800, height: 600 }), triggerRepaint() {}, prepareObject() {}, project,
      fireFacadesNear: () => null,
      world: { roofAt: () => null, raycastBuildings: () => null, loadedAround: () => true, scorchTrees() {} },
    });
    layer.setTargets([foe]);
    const render = (elapsed = 50) => {
      now += elapsed;
      layer.render(null, { defaultProjectionData: { mainMatrix: new THREE.Matrix4().toArray() } });
      return layer.rocketLock();
    };
    render();
    const lock = render(900);
    assert.equal(lock?.locked, true);
    const centre = (320 - lock.y) / 1.2;
    assert.ok(centre > 18 && centre < 60, `lock sat at ${centre.toFixed(1)} m`);
    assert.ok(lock.size <= 64, `lock box grew to ${lock.size}px`);
  } finally {
    layer?.onRemove();
    if (savedDocument === undefined) delete globalThis.document;
    else globalThis.document = savedDocument;
  }
});

test('a fueled fighter coasts at speed and returns to 200 km/h after releasing the brake', () => {
  const fighter = new Fighter(), body = new VehicleController([-8.8, 40.15], 0);
  fighter.airborne = true;
  body.speed = 90;
  const world = { surface: () => ({ ground: 0, water: false }), blocked: () => false };
  const cursor = { x: 0, y: 0 };
  const step = keys => fighter.step(1 / 60, body, 120, keys, cursor, world);
  step(new Set());
  assert.equal(body.speed, 90);
  const brake = new Set(['KeyS']);
  for (let i = 0; i < 350; i++) step(brake);
  assert.ok(Math.abs(body.speed * 3.6 - 125) < 0.001);
  const idle = new Set();
  for (let i = 0; i < 260; i++) step(idle);
  assert.equal(body.speed, TAKEOFF_SPEED);
});

test('hard or fast fighter touchdowns on dry ground roll out without crashing', () => {
  assert.ok(Math.abs(LANDING_MAX * 3.6 - 150) < 1e-9);
  for (const [speed, down] of [[125, -14], [440, -2], [80, -14]]) {
    const fighter = new Fighter(), body = new VehicleController([-8.8, 40.15], 0);
    fighter.airborne = true;
    fighter.pitch = down === -14 ? -0.42 : -0.04;
    fighter.climb = down;
    body.speed = speed / 3.6;
    const world = { surface: () => ({ ground: 22, water: false }), blocked: () => false };
    const result = fighter.step(1 / 60, body, 22.01, new Set(), { x: 0, y: -0.2 }, world);
    assert.deepEqual(result, { altitude: 22, event: 'landing' });
    assert.equal(fighter.airborne, false);
    assert.ok(body.speed <= LANDING_MAX);
    if (speed === 440) assert.equal(body.speed, LANDING_MAX);
  }
});

test('a fast fighter dive into rising ground shatters the jet at impact speed', () => {
  const start = [0, 0], car = cars.find(car => car.id === FIGHTER_ID);
  const fighter = new Fighter(), vehicle = new VehicleController(start, 0);
  const speed = 400 / 3.6;
  fighter.airborne = true;
  fighter.pitch = -0.36;
  fighter.climb = speed * Math.sin(fighter.pitch);
  vehicle.speed = speed;
  const map = {
    groundAt: position => 0.1 * eastNorth(start, position).north,
    waterLevelAt: () => null, raycastBuildings: () => null, setFlightStream() {}, setMinimumViewDistance() {},
    viewSize: () => ({ width: 800, height: 600 }),
  };
  const impacts = [];
  const game = Object.assign(Object.create(GameEngine.prototype), {
    map, fighter, vehicle, car, altitude: 0.5, aimScreen: [400, 510], webbedUntil: 0, board: {},
    driving: true, playerHp: car.maxHp, fuel: { empty: false }, ground: { trainShot: () => null }, crime: {},
    audio: { explosion() {} }, hauler: { release() {} },
    combatLayer: { flashPlayer() {}, explodePlayer() {}, shatterPlayer: speed => impacts.push(speed) },
  });
  game.combat = new Combat(game);
  game.stepFighter(1 / 60, new Set());
  assert.equal(game.altitude, map.groundAt(vehicle.position));
  assert.equal(game.combat.dying, true);
  assert.equal(game.playerHp, 0);
  assert.equal(vehicle.speed, 0);
  assert.deepEqual(impacts, [speed]);
});

test('both stages of each Hunter rotor fill their duct with clearance through a full turn', async () => {
  const { buildCopter } = await import('../src/rendering/mech/copterModel.ts');
  const model = buildCopter('#abcdef');
  const hull = model.root.getObjectByName('hull');
  // Measure both sides of the metal, including the recessed faces behind the brackets.
  hull.material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
  model.root.updateMatrixWorld(true);
  const ray = new THREE.Raycaster();
  assert.equal(model.copter.rings.length, 2);
  for (const ring of model.copter.rings) {
    const stages = ring.children.filter(part => part.name === 'copter-rotor');
    assert.equal(stages.length, 2);
    for (const stage of stages) {
      const vertices = stage.geometry.getAttribute('position');
      let radius = 0;
      for (let i = 0; i < vertices.count; i++) radius = Math.max(radius, Math.hypot(vertices.getX(i), vertices.getZ(i)));
      const center = stage.getWorldPosition(new THREE.Vector3());
      let close = 0;
      for (let i = 0; i < 48; i++) {
        const angle = i * Math.PI / 24;
        ray.set(center, new THREE.Vector3(Math.cos(angle), 0, Math.sin(angle)));
        const gap = ray.intersectObject(hull, false)[0].distance - radius;
        assert.ok(gap > 0.035, ring.name + ' blade touches wall at ' + angle);
        if (gap < 0.16) close++;
      }
      assert.ok(close >= 44, ring.name + ' should leave only a narrow gap around the blades');
    }
  }
});

test('police helicopter keeps its skids on the roof, spins both rotors and fires alternately from the side guns', async t => {
  const car = cars.find(c => c.id === POLICE_COPTER_ID);
  const preview = await loadPoliceModel(t);
  assert.equal(preview.getObjectByName('airframe').material.map, null);
  assert.ok(preview.getObjectByName('airframe').geometry.getAttribute('color'));
  assert.ok(preview.getObjectByName('windows').material.roughness < 0.2);
  assert.equal(preview.getObjectsByProperty('name', 'muzzle-mg').length, 2);
  assert.equal(preview.getObjectByName('muzzle-rocket'), undefined);
  const motion = { rotor: 1, legs: 1, water: false };
  const player = { id: car.id, altitude: 20, hunterMotion: () => motion };
  const { here, layer, render } = fallScene(t, undefined, {}, player);
  const main = layer.scene.getObjectByName('main-shaft');
  const tail = layer.scene.getObjectByName('tail-rotor');
  const lamp = layer.scene.getObjectByName('searchlight');
  const beam = lamp.getObjectsByProperty('isMesh', true).find(m => m.userData.beacon);
  const shots = [], sounds = [];
  layer.onWorldEffect = e => { if (e.kind === 'trace') shots.push(e); };
  layer.onShot = sound => sounds.push(sound);
  layer.setAim({ ground: offsetPosition(here, 0, 60), altitude: 1, air: true, screen: [400, 300] });
  layer.setHeadlights(0);
  render();
  assert.ok(!beam.visible);
  layer.setHeadlights(1);
  layer.setFiring(true);
  render(70);
  render(70);
  layer.setFiring(false);
  assert.deepEqual(sounds, ['gun', 'gun']);
  assert.equal(shots.length, 2);
  const ports = shots.map(s => eastNorth(here, s.at));
  assert.ok(ports[0].east < -0.9 && ports[1].east > 0.9);
  assert.ok(ports.every(p => p.north > 3.1 && p.north < 3.35));
  assert.ok(main.rotation.y > 0 && tail.rotation.x < -main.rotation.y);
  assert.ok(beam.visible && layer.focusLamps().dip > 0.2 && layer.focusLamps().up < 0.4);
  const pad = { id: 'pad', car, driver: '', heading: 0, position: offsetPosition(here, 10, 30), parked: true, roadAltitude: 32 };
  layer.setTargets([pad]);
  for (let i = 0; i < 15; i++) render(50);
  const parked = layer.scene.getObjectsByProperty('name', 'main-shaft').find(n => n !== main);
  assert.equal(parked.rotation.y, 0);
  assert.ok(Math.abs(parked.parent.getWorldPosition(new THREE.Vector3()).y - 12) < 0.01);

  const hub = main.getWorldPosition(new THREE.Vector3());
  const hose = t.mock.method(WorldParticles.prototype, 'hose', () => 0);
  motion.water = true;
  player.roll = 78 * Math.PI / 180;
  layer.setFiring(true);
  render(70);
  assert.ok(main.getWorldPosition(new THREE.Vector3()).distanceTo(hub) < 0.001);
  assert.ok(main.parent.getWorldPosition(new THREE.Vector3()).x > 2.8);
  const [, jet, , , nozzle] = hose.mock.calls.at(-1).arguments;
  assert.equal(nozzle.name, 'muzzle-water');
  assert.ok(jet.from.e < -2);
  assert.equal(jet.gravity, 0);
  assert.ok(jet.velocity.u < 0);
  assert.ok(layer.waterSpraying(performance.now()));
  assert.equal(shots.length, 3, 'water and guns can fire together');
  motion.water = false;
  render(70);
  assert.ok(!layer.waterSpraying(performance.now()));
  assert.equal(hose.mock.calls.length, 1);
  assert.equal(shots.length, 4);
});

test('a rocket passes the swinging helicopter and hits the terrain beyond it', () => {
  const here = [0, 0], position = offsetPosition(here, 0, 90);
  for (const dodging of [false, true]) {
    const rockets = new Rockets(new THREE.Scene()), hits = [];
    const target = { position, altitude: 21.4 };
    const world = {
      ground: () => 0, wall: () => null,
      cars: () => [{ position, altitude: 20, dodging, walker: { id: POLICE_COPTER_ID, heading: 0, pitch: 0 } }],
      explode: (at, alt, surface) => hits.push({ at, surface }),
    };
    rockets.launch(here, 20, { e: 0, n: 1, u: 0 }, target, 0, resolveLoadout().shoulders);
    for (let i = 0; i < 500 && rockets.count; i++) {
      rockets.update(1 / 60, i * 1000 / 60, here, 0, 0, world, { rocketTrail() {}, jetRocketSmoke() {} });
    }
    assert.deepEqual(hits.map(hit => hit.surface), [dodging ? 'ground' : 'car']);
    if (dodging) assert.ok(eastNorth(position, hits[0].at).north > 10);
    rockets.dispose();
  }
});

test('Hunter lasers stay at both nose sockets and the rotor wash follows the wet side only', t => {
  const player = { id: HUNTER_ID, altitude: 10, hunterMotion: () => ({ rotor: 1, legs: 0 }) };
  let river = false;
  const wash = [], rings = [], shots = [];
  t.mock.method(WorldParticles.prototype, 'rotorWash', (_, at, strength) => wash.push({ at, strength }));
  t.mock.method(WorldParticles.prototype, 'waterRing', () => rings.push(1));
  const { here, layer, render } = fallScene(t, undefined, {
    waterLevelAt: p => river && p[0] <= 0 ? 0 : null, drawnGroundAt: () => 0, isDeckAt: () => false,
  }, player);
  const shadow = layer.scene.children.find(mesh => mesh.isMesh && mesh.renderOrder === 1);
  layer.setAim({ ground: offsetPosition(here, 0, 100), altitude: 12, screen: [400, 300], air: true });
  layer.onWorldEffect = effect => { if (effect.kind === 'trace') shots.push(effect); };
  layer.setFiring(true);
  render(20);
  layer.setFiring(false);
  assert.equal(shots.length, 2);
  for (const shot of shots) {
    const { north, east } = eastNorth(here, shot.at);
    assert.ok(Math.abs(north - 6.96) < 0.02 && Math.abs(Math.abs(east) - 0.85) < 0.02);
    assert.ok(Math.abs(shot.altitude - 12.55) < 0.02);
  }
  assert.ok(shadow.visible && shadow.scale.x > 20 && shadow.scale.z > 19, 'aircraft shadow while hovering over land');
  river = true;
  player.altitude = 9;
  render(200);
  assert.equal(shadow.visible, false);
  assert.equal(wash.length, 1);
  const socket = sculptureParts('copter').parts.get('hull').points['rotor-left'];
  assert.ok(Math.abs(wash[0].at.e + socket.x) < 0.01 && Math.abs(wash[0].at.n - socket.z) < 0.01 && wash[0].at.u === -9);
  player.altitude = 30;
  render(200);
  assert.equal(wash.length, 1);
  assert.equal(rings.length, 0);
});

test('Hunter rotor wash uses at most six instances and only a water ring activates refraction', async t => {
  const { placeRefractors, refractionScene } = await import('../src/rendering/effects/refraction.ts');
  const fx = new WorldParticles(new THREE.Scene()), here = [0, 0], eye = new THREE.Vector3(0, 8, -20);
  t.after(() => fx.dispose());
  const twin = refractionScene.children.find(mesh => mesh.geometry === fx.soft.mesh.geometry);
  for (let now = 0; now <= 1800; now += 180) {
    for (const e of [-6.6, 6.6]) fx.rotorWash(here, { e, n: 0, u: 0 }, 1, now);
    fx.update(now + 20, 0.18, here, 0, eye);
    placeRefractors();
    assert.ok(fx.soft.count > 0 && fx.soft.count <= 6);
    assert.equal(twin.visible, false);
  }
  fx.waterRing(here, 0, 3, 1900);
  fx.update(2000, 0.18, here, 0, eye);
  placeRefractors();
  assert.equal(twin.visible, true);
  fx.rotorWash(here, { e: 6.6, n: 0, u: 0 }, 1, 3800);
  fx.update(3900, 0.18, here, 0, eye);
  placeRefractors();
  assert.equal(twin.visible, false);
});

test('Hunter rockets release at the pylon and turn continuously from the first metre, also under lock', async () => {
  const { buildCopter } = await import('../src/rendering/mech/copterModel.ts');
  const model = buildCopter('#abcdef'), rig = new MechRig(model);
  model.copter.pose({ pitch: 0.13, roll: -0.2, spin: 1, legs: 0 });
  const scene = new THREE.Scene(), rockets = new Rockets(scene);
  const here = [0, 0];
  for (const [i, tube] of model.rocketMuzzles.entries()) {
    const target = { position: offsetPosition(here, 90, 165), altitude: 5 };
    const mount = rig.muzzleEnu(tube, 0), direction = rig.muzzleDir(tube, 0);
    assert.deepEqual(mount, rig.muzzleEnu(tube.userData.warhead, 0));
    const start = offsetPosition(here, mount.e, mount.n);
    rockets.launch(start, 37 + mount.u, direction, target, 0, model.build.shoulders, i % 2 ? 1 : -1,
      true, 0, i < 2 ? undefined : () => target);
    const missile = scene.children[0], hits = [];
    const world = { ground: () => 0, wall: () => null, cars: () => [], explode: at => hits.push(at) };
    const step = frame => rockets.update(1 / 120, frame * 1000 / 120, here, 0, 37, world, { jetRocketSmoke() {} });
    step(0);
    assert.ok(missile.position.distanceTo(new THREE.Vector3(-mount.e, mount.u, mount.n)) < 1e-5);
    let last = new THREE.Vector3(-direction.e, direction.u, direction.n);
    for (let frame = 1; frame < 180 && rockets.count; frame++) {
      const before = missile.position.clone();
      if (i >= 2) target.position = offsetPosition(target.position, 0.15, 0);
      step(frame);
      if (!rockets.count) break;
      const movement = missile.position.clone().sub(before);
      assert.ok(movement.length() > 1, 'never stalls before the dive');
      assert.ok(movement.angleTo(last) < 0.06, 'smooth heading at frame ' + frame);
      if (frame === 1) assert.ok(movement.angleTo(last) > 0.0001, 'already turning');
      last = movement;
    }
    assert.deepEqual(hits, [target.position]);
  }
  rockets.dispose();
});

test('aircraft rockets leave at the size they hang on the pylon, carry a lit exhaust and still hit', () => {
  const scene = new THREE.Scene();
  const rockets = new Rockets(scene);
  const origin = [-8.8, 40.15], target = offsetPosition(origin, 0, 250);
  const dir = { e: 0, n: 1, u: 0 };
  const warhead = resolveLoadout().shoulders;
  rockets.launch(origin, 110, dir, { position: target, altitude: 1.8 }, 1000, warhead, 0, true);
  const missile = scene.children[0];
  // the pylon's own model (the body, then its exhaust), drawn as the wing carries it
  const [body, exhaust] = missile.children;
  assert.deepEqual(missile.scale.toArray(), [1, 1, 1]);
  assert.ok(body.geometry.getAttribute('position').count > 0);
  // the flame: glowing (additive) shells behind the nozzle
  assert.ok(exhaust.visible && exhaust.children.some(part => part.material?.blending === THREE.AdditiveBlending));
  assert.ok(Math.abs(exhaust.position.z - FIGHTER_ROCKET_TAIL) < 1e-6);
  assert.equal(exhaust.scale.z, 0.12);
  const impacts = [];
  const world = {
    ground: () => 0, wall: () => null,
    cars: () => [{ position: target, altitude: 1.8, radius: 4 }],
    explode: (_point, _alt, on) => impacts.push(on),
  };
  const fx = { rocketTrail() {}, jetRocketSmoke() { return 0; } };
  const advance = tick => rockets.update(1 / 60, 1000 + 1000 * tick / 60, origin, 0, 110, world, fx);
  advance(1);
  assert.ok(missile.position.z > 3);
  assert.ok(exhaust.scale.z > 0.12);
  for (let tick = 2; tick < 120 && rockets.count; tick++) advance(tick);
  assert.deepEqual(impacts, ['car']);
  // a walker's rocket is another mesh, its own stout model at its own size, with a smaller flame of its own
  rockets.launch(origin, 110, dir, { position: target, altitude: 1.8 }, 4000, warhead);
  const ground = scene.children.find(child => child !== missile && child.visible);
  assert.ok(ground);
  assert.deepEqual(ground.scale.toArray(), [1, 1, 1]);
  assert.ok(ground.children[1] !== exhaust && ground.children[1].children.some(part => part.material?.blending === THREE.AdditiveBlending));
  assert.equal(missile.visible, false);
  rockets.dispose();
});

test('jet rocket smoke appears close to the rocket in the first frames of a moving launch', () => {
  const scene = new THREE.Scene(), fx = new WorldParticles(scene), rockets = new Rockets(scene);
  const smoke = scene.children[0].geometry;
  const origin = [0, 0], altitude = 100, now = 1000, dt = 1 / 60;
  const speed = 620 / 3.6;
  rockets.launch(origin, altitude, { e: 0, n: 1, u: 0 },
    { position: offsetPosition(origin, 0, 600), altitude: 0 }, now, resolveLoadout().shoulders, 0, true);
  const missile = scene.children.at(-1);
  const world = { ground: () => null, wall: () => null, cars: () => [], explode() {} };
  for (let frame = 0; frame <= 4; frame++) {
    const here = offsetPosition(origin, 0, speed * frame * dt);
    rockets.update(dt, now + frame * dt * 1000, here, 0, altitude, world, fx);
    fx.update(now + frame * dt * 1000, dt, here, 0, new THREE.Vector3(0, 8, -20));
  }
  const colors = smoke.getAttribute('iColor'), positions = smoke.getAttribute('iPos');
  const puffs = Array.from({ length: smoke.instanceCount }, (_, i) => ({
    white: colors.getX(i), alpha: colors.getW(i), z: positions.getZ(i),
  }));
  const closeWhitePuffs = puffs.filter(puff => puff.white > 0.75 && puff.alpha > 0.3
    && puff.z > 0 && missile.position.z - puff.z < 14);
  assert.ok(closeWhitePuffs.length >= 2, `smoke should fill in ahead of the aircraft (rocket at ${missile.position.z}, puffs ${JSON.stringify(puffs)})`);
  rockets.dispose();
  fx.dispose();
});

test('a rocket stays ahead of a jet at full speed', () => {
  const scene = new THREE.Scene(), rockets = new Rockets(scene), fx = new WorldParticles(scene), origin = [0, 0], dt = 1 / 60;
  const speed = 900 / 3.6;
  let reached = null;
  rockets.launch(origin, 100, { e: 0, n: 1, u: 0 }, { position: offsetPosition(origin, 0, 900), altitude: 100 }, 1000,
    resolveLoadout().shoulders, 0, true, 0, undefined, speed);
  const world = { ground: () => null, wall: () => null, cars: () => [], explode(...args) { reached ??= args; } };
  for (let frame = 1; frame < 180 && !reached; frame++) {
    rockets.update(dt, 1000 + frame * dt * 1000, origin, 0, 100, world, fx);
    const rocket = rockets.flying[0];
    if (rocket && frame > 6) assert.ok(metersBetween(origin, rocket.position) > speed * frame * dt, `frame ${frame}`);
  }
  assert.ok(reached, 'it arrives');
  rockets.dispose();
  fx.dispose();
});

test('jet rockets make a visible explosion and emit its sound on glass, roofs and ground; into water only a splash', (t) => {
  const savedDocument = globalThis.document;
  globalThis.document = { createElement: () => ({ getContext: () => ({
    createRadialGradient: () => ({ addColorStop() {} }), fillRect() {},
    beginPath() {}, moveTo() {}, lineTo() {}, closePath() {}, fill() {}, save() {}, restore() {}, clip() {},
  }) }) };
  const origin = [0, 0], target = offsetPosition(origin, 0, 140), car = cars.find(car => car.id === FIGHTER_ID);
  const explosions = [], sounds = [], splashes = [];
  let now = 1000;
  t.mock.method(performance, 'now', () => now);
  t.mock.method(WorldParticles.prototype, 'explosion', (_, center, size, _now, _major, ring) => explosions.push({ center, size, ring }));
  t.mock.method(WorldParticles.prototype, 'waterHit', (_, center, size) => splashes.push({ center, size }));
  try {
    for (const surface of ['glass', 'roof', 'ground', 'water']) {
      const water = surface === 'water' ? 8 : null;
      let struck, marked = false;
      const resolve = (from, fromAlt, to, toAlt, mark) => {
        const wall = surface === 'glass';
        if (!wall && surface !== 'roof') return null;
        const a = wall ? from[1] : fromAlt, b = wall ? to[1] : toAlt;
        const plane = wall ? offsetPosition(origin, 0, 90)[1] : 20;
        if (wall ? a >= plane || b < plane : a <= plane || b > plane) return null;
        const f = (plane - a) / (b - a);
        const point = [from[0] + (to[0] - from[0]) * f, from[1] + (to[1] - from[1]) * f];
        const altitude = fromAlt + (toAlt - fromAlt) * f;
        if (mark) marked = true;
        else struck = { point, altitude };
        return { point, altitude, glass: wall, normal: wall ? [0, 0, -1] : [0, 1, 0] };
      };
      const layer = vehicleLayer(car, new VehicleController(origin, 0), () => 55, () => 0, () => 0, () => {}, resolve);
      try {
        layer.fuse();
        layer.onAdd({ groundAt: () => 0, waterLevelAt: () => water, drawnGroundAt: () => 0, isDeckAt: () => false, wetAt: () => water != null,
          world: { raycastBuildings: () => null },
          surfaceAt: () => 'paved', triggerRepaint() {}, prepareObject() {}, shadowSun: () => ({ dir: [0, 1, 0], share: 0 }), castMovingShadow: () => 0, sightRange: () => 2000, fireFacadesNear: () => null });
        layer.onShot = (kind, point) => { if (kind === (water != null ? 'splash' : 'impact')) sounds.push(point); };
        layer.setAim({ screen: [0, 0], ground: target, altitude: 0 });
        assert.ok(layer.fireRockets(true));
        layer.setHoldFire(true);
        assert.equal(layer.fireRockets(), false);
        layer.setHoldFire(false);
        assert.ok(layer.fireRockets());
        sounds.length = explosions.length = splashes.length = 0;
        for (let frame = 0; frame < 110 && !sounds.length; frame++) {
          now += 20;
          layer.render(null, { defaultProjectionData: { mainMatrix: new THREE.Matrix4().toArray() } });
        }
        assert.equal(sounds.length, 1, surface);
        if (water != null) {
          // the water only splashes, at its surface: no fire, no blast
          assert.equal(explosions.length, 0);
          assert.equal(splashes.length, 1);
          assert.ok(Math.abs(splashes[0].center.u + 55 - water) < 0.01);
          continue;
        }
        assert.ok(explosions[0].size > 2, surface);
        const { center, ring } = explosions[0];
        if (surface === 'glass' || surface === 'roof') {
          assert.ok(marked);
          assert.deepEqual(sounds[0], struck.point);
          assert.equal(ring, false);
          if (surface === 'glass') assert.ok(center.n < 89, 'flash is outside the facade');
          else assert.ok(center.u + 55 > 21, 'flash is above the roof');
        } else {
          assert.equal(ring, true);
          assert.ok(Math.abs(center.u + 55 - 0.3 - (water ?? 0)) < 0.01);
        }
      } finally { layer.onRemove(); }
    }
  } finally {
    if (savedDocument === undefined) delete globalThis.document;
    else globalThis.document = savedDocument;
  }
});

test('both fighter nozzles fire backwards and turn their flames off at idle', () => {
  const model = buildFighter('#81888b');
  const plumes = [];
  model.traverse(part => { if (part.renderOrder === 6) plumes.push(part); });
  assert.equal(plumes.length, 4);
  assert.equal(new Set(plumes.map(p => p.parent)).size, 2);
  assert.ok(plumes.every(p => !p.visible));
  updateFighterJets(model, 1);
  model.updateMatrixWorld();
  for (const plume of plumes) {
    assert.ok(plume.visible);
    const mouth = plume.localToWorld(new THREE.Vector3());
    const tip = plume.localToWorld(new THREE.Vector3(0, -1, 0));
    // just behind the nozzle ring (fighterModel's nozzleEnd, -7.18)
    assert.ok(Math.abs(mouth.z + 7.20) < 0.01);
    assert.ok(tip.z < mouth.z - 2);
    assert.ok(Math.abs(tip.y - mouth.y) < 0.01);
  }
  updateFighterJets(model, 0);
  assert.ok(plumes.every(p => !p.visible));
});

test('an airborne fighter can be picked as the aim target', () => {
  const start = [-8.8, 40.15];
  const rival = { id: 'fighter-1', position: offsetPosition(start, 0, 400), heading: 0, pose: { altitude: 130, pitch: 0, roll: 0 } };
  const camera = new MapCamera();
  Object.assign(camera.state, { center: start, zoom: 18, pitch: 73, bearing: 0, width: 1280, height: 720 });
  camera.update();
  const screen = camera.project(...rival.position, rival.pose.altitude + 1.6);
  const map = Object.assign(Object.create(ThreeMap.prototype), { camera, groundAt: () => 22, raycastBuildings: () => null });
  assert.equal(map.pickScreen(screen.x, screen.y, undefined, 1800, [rival]).aircraftId, rival.id);
  const model = buildFighter('#81888b');
  assert.ok(model.getObjectByName('fighter-gear'));
  assert.ok(new THREE.Box3().setFromObject(model).max.z >= 7.5);
  const game = { storyOpen: () => true, storyWins: 0, isFighter: () => true, car: { id: FIGHTER_ID } };
  assert.deepEqual(new Missions(game).missionKinds(), ['arena', 'ufo', 'future', 'invasion']);
  // the story at its last fight: the dragon's mission in place of the robomonsters'
  game.storyWins = 11;
  assert.deepEqual(new Missions(game).missionKinds(), ['arena', 'ufo', 'future', 'dragon']);
  game.storyWins = 12;
  assert.deepEqual(new Missions(game).missionKinds(), ['arena', 'ufo', 'future', 'invasion', 'dragon']);
  // The robomonster fights open after the visitors are beaten.
  game.storyOpen = () => false;
  assert.deepEqual(new Missions(game).missionKinds(), ['arena', 'ufo', 'future']);
  game.futureOpen = () => false;
  assert.deepEqual(new Missions(game).missionKinds(), ['arena', 'ufo']);
  const early = new Missions({ storyOpen: () => false, futureOpen: () => false, storyWins: 0,
    isFighter: () => false, isMech: id => id === MECH_ID, carShoots: () => true });
  assert.deepEqual(early.missionKinds('01'), ['race', 'arena', 'delivery', 'collect']);
  assert.deepEqual(early.missionKinds(MECH_ID), ['arena']);
  assert.deepEqual(early.missionKinds(BATTLE_TANK_ID), []);
  assert.deepEqual(early.missionKinds(TANK_ID), []);
});

test('either the fighter or the battle tank in the garage unlocks Visitors from the Future', () => {
  const game = Object.assign(Object.create(GameEngine.prototype), {
    garage: new Set(), isMech: () => false, carShoots: () => true,
  });
  const missions = new Missions(game);
  assert.equal(game.futureOpen(), false);
  assert.ok(!missions.missionKinds(FIGHTER_ID).includes('future'));
  assert.ok(!missions.missionKinds(BATTLE_TANK_ID).includes('future'));
  for (const id of [BATTLE_TANK_ID, FIGHTER_ID]) {
    game.garage = new Set([id]);
    assert.equal(game.futureOpen(), true);
    assert.ok(missions.missionKinds(id).includes('future'));
    assert.ok(missions.missionKinds(TANK_ID).includes('future'), 'the plain tank takes the visitors too');
    assert.ok(!missions.missionKinds('15').includes('future'));
  }
});

test('a fighter can take an airborne mission only near the beacon in three dimensions', () => {
  const point = [-8.8, 40.15];
  const game = {
    vehicle: { position: point }, altitude: 160, isFighter: () => true,
    fighterAirborne: () => true, map: { groundAt: () => 15 },
  };
  const missions = new Missions(game);
  assert.equal(missions.missionAltitude(point), 160);
  assert.equal(missions.reachesMission(point), true);
  game.altitude = 240;
  assert.equal(missions.reachesMission(point), true);
  game.altitude = 80;
  assert.equal(missions.reachesMission(point), true);
  game.altitude = 40;
  assert.equal(missions.reachesMission(point), false);
  game.altitude = 360;
  assert.equal(missions.reachesMission(point), false);
  game.altitude = 160;
  game.vehicle.position = offsetPosition(point, 25, 0);
  assert.equal(missions.reachesMission(point), false);
});

test('the chase eye rises over a slope behind the vehicle and stays put over flat ground', () => {
  const center = [-112.1, 36.2];
  const view = { center, zoom: 19, pitch: 76, bearing: 0, elevation: 50 };
  assert.equal(chaseEyeLift(view, 800, () => 0), 0);
  assert.equal(chaseEyeLift(view, 800, () => null), 0);
  const lift = chaseEyeLift(view, 800, (at) => at[1] < center[1] - 0.0004 ? 120 : 0);
  assert.ok(lift > 20 && lift < 90, 'lift ' + lift.toFixed(1));
  // driving: look-at and ground at the same height, even bumper-cam close
  const road = { center, zoom: 21.7, pitch: 73, bearing: 0, elevation: 12 };
  assert.equal(chaseEyeLift(road, 900, () => 12), 0);
});

test('fighter rolls block projectile damage, loops do not, and other hits still count', () => {
  const fighter = new Fighter();
  fighter.airborne = true;
  const game = {
    driving: true, mode: 'roam', wanted: { fight: false }, crime: {}, playerHp: 500, hitNoticeAt: Infinity,
    shieldAbsorbs: () => false, evadesProjectiles: () => fighter.evadesProjectiles,
  };
  const combat = new Combat(game);
  combat.projectileHit(10);
  fighter.tap('KeyD', 0);
  fighter.tap('KeyD', 220);
  combat.projectileHit(40);
  combat.hitByPlayer('Rival', 40);
  assert.equal(game.playerHp, 490);
  combat.damagePlayer(60);
  assert.equal(game.playerHp, 430);
  fighter.reset();
  combat.projectileHit(20);
  assert.equal(game.playerHp, 410);
  // a loop (or a reversal) is no shield
  fighter.airborne = true;
  fighter.tap('KeyW', 1000);
  fighter.tap('KeyW', 1200);
  assert.equal(fighter.looping, true);
  combat.projectileHit(30);
  assert.equal(game.playerHp, 380);
});

test('the mech can re-launch from a high roof while its jets are on', () => {
  const ground = new Ground({ altitude: 120, vehicle: { position: [0, 0] }, map: { groundAt: () => 0 } });
  ground.jetLift(0.1, 1);
  assert.equal(ground.airborne, true);
  assert.ok(ground.climb > 2);
});

test('an airborne mech tilts its powered jets to 45 degrees and descends gently under forward thrust', () => {
  const dt = 1 / 60, vehicle = new VehicleController([0, 0], 0);
  const game = {
    altitude: 160, vehicle, renderVehicle: vehicle, isMech: () => true,
    car: cars.find(car => car.id === MECH_ID), map: { groundAt: () => 0 },
    collisions: { supportAt: () => null }, water: { covers: () => false }, hauler: { hangAltitude: null },
    rampTool: { lift: () => null }, settings: { terrain: true }, modelPitch: 0, modelRoll: 0,
  };
  const ground = new Ground(game);
  ground.airborne = true;
  ground.climb = -12;
  const forward = new Set(['Space', 'KeyW']);
  const step = (keys, i) => {
    vehicle.walk(dt, keys, 5, 1.1, 6, 9, ground.airborne);
    if (keys.has('Space')) ground.jetLift(dt, vehicle.boost, vehicle.jetUp, keys.has('KeyW'));
    ground.plantWheels(dt, i * dt * 1000, vehicle);
  };
  for (let i = 0; i < 180; i++) step(forward, i);
  assert.ok(Math.abs((1 - vehicle.jetUp) * MECH_JET_SWING - Math.PI / 4) < 0.01);
  assert.ok(vehicle.speed > 15 && ground.climb > -7 && ground.climb < -3 && game.altitude < 160);
  const poweredDescent = ground.climb;
  for (let i = 180; i < 210; i++) step(new Set(['KeyW']), i);
  assert.ok(ground.climb < poweredDescent - 8);
  // only Space fires the jets: let go and they go out, and the mech slows to a walk as it falls
  assert.ok(vehicle.boost < 0.1 && vehicle.speed < 6, 'the jets go out after releasing Space');
});

test('in the air the mech jets fire only with Space and its nitro bar; touchdown stops the drift', () => {
  const dt = 1 / 60, vehicle = new VehicleController([0, 0], 0);
  const game = Object.assign(Object.create(GameEngine.prototype), {
    car: cars.find(car => car.id === MECH_ID), vehicle, keys: new Set(), nitro: new Nitro(),
    hauler: {}, combat: {}, fuel: { empty: false }, ground: { airborne: true }, audio: { mechLand() {} }, shake: 0,
  });
  const model = buildMech(), rig = new MechRig(model), c = model.build.chassis;
  const steer = (frames, ...codes) => {
    game.keys = new Set(codes);
    for (let i = 0; i < frames; i++) {
      game.tickNitro(dt);
      vehicle.walk(dt, game.keys, c.speed, c.turnRate, c.jet, c.thrust, game.ground.airborne, 0, game.nitro.active);
      rig.update(dt, vehicle.position, 0, 24, vehicle.speed, () => 0, null,
        { boost: vehicle.boost, up: vehicle.jetUp, night: 0, strafe: vehicle.strafe });
    }
  };
  // A/D or W alone steer the fall without the jets and spend no nitro
  steer(60, 'KeyD');
  assert.ok(!game.nitro.active && game.nitro.level === 1 && vehicle.boost < 0.01);
  assert.ok(model.jets.every(jet => !jet.flame.visible));
  steer(60, 'KeyW');
  assert.ok(!game.nitro.active && vehicle.boost < 0.01 && vehicle.speed <= c.speed);
  // Space with a strafe fires them from the shared bar
  steer(60, 'Space', 'KeyD');
  assert.ok(Math.abs(game.nitro.level - 0.95) < 1e-6);
  assert.ok(vehicle.boost > 0.99 && vehicle.strafe > c.speed);
  assert.equal(model.jets.length, 2);
  assert.ok(model.jets.every(jet => jet.flame.visible));
  // an empty bar or an empty tank leaves them out even with Space
  game.nitro.level = 0.001;
  steer(60, 'Space', 'KeyW');
  assert.ok(!game.nitro.active && vehicle.boost < 0.01);
  steer(1);
  game.fuel.empty = true;
  steer(12, 'Space', 'KeyA');
  assert.ok(!game.nitro.active && vehicle.boost < 0.01);
  game.fuel.empty = false;
  game.nitro.level = 1;
  steer(120, 'Space', 'KeyW', 'KeyA');
  assert.ok(game.nitro.active && vehicle.speed > c.speed && vehicle.strafe < -c.speed);
  // Space let go just before the feet touch: they plant (a held dash would keep skating)
  game.keys = new Set(['KeyW', 'KeyA']);
  game.mechTouchdown(10);
  assert.ok(vehicle.speed <= c.speed && vehicle.strafe === 0);
  game.ground.airborne = false;
  steer(1, 'KeyW', 'KeyA');
  assert.ok(!game.nitro.active && vehicle.heading < 0, 'walking turns again');
});

test('the UFO shockwave expands around the same point in world space even as the player moves', () => {
  const scene = new THREE.Scene(), fx = new WorldParticles(scene);
  const start = [0, 0], crash = offsetPosition(start, 0, 100);
  const altitude = 74;
  fx.sphericalShockwave(crash, altitude, 155, 0);
  fx.altitude = 120;
  fx.update(250, 1 / 60, offsetPosition(start, 0, 75), 0, new THREE.Vector3());
  const spheres = scene.children.filter(mesh => mesh.geometry?.type === 'SphereGeometry');
  assert.equal(spheres.length, 3);
  assert.ok(spheres.every(wave => wave.visible && Math.abs(wave.position.z - 25) < 0.01 && wave.position.y === altitude - 120));
  assert.ok(spheres[0].scale.x > spheres[1].scale.x && spheres[1].scale.x > spheres[2].scale.x);
  fx.update(1250, 1 / 60, start, 0, new THREE.Vector3());
  assert.ok(spheres.every(wave => !wave.parent));
  fx.dispose();
});

test('a rocket shockwave stays at the world impact height while the jet flies past', () => {
  const scene = new THREE.Scene(), fx = new WorldParticles(scene);
  const start = [0, 0];
  fx.altitude = 120;
  fx.explosion(start, { e: 0, n: 25, u: -102 }, 1.6, 0, true, true, -102.21);
  const ring = fx.particles.find(particle => particle.kind === 'ring');
  assert.ok(Math.abs(ring.u - 17.79) < 1e-8);
  fx.altitude = 145;
  fx.update(80, 1 / 60, offsetPosition(start, 0, 80), 0, new THREE.Vector3());
  assert.equal(ring.n, 25);
  assert.ok(Math.abs(ring.u - 17.79) < 1e-8);
  fx.dispose();
});

test('cancelling distant tiles aborts unused network requests but preserves a neighbour shared with a driving tile', async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = (url, { signal }) => new Promise((resolve, reject) => {
    const request = { url, signal, resolve };
    requests.push(request);
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  });
  try {
    const world = Object.assign(Object.create(WorldTiles.prototype), {
      bytes: new Map(), fetching: new Map(),
      jobs: new Map([[1, { worker: 0 }], [2, { worker: 0 }], [3, { worker: 0 }]]),
      workers: [{ postMessage() {} }], load: [3],
    });
    const a = world.fetchBytes('shared', 'vector', 1);
    const b = world.fetchBytes('shared', 'vector', 2);
    const far = world.fetchBytes('far', 'vector', 1);
    assert.equal(a, b);
    assert.equal(requests.length, 2);
    world.cancel(1);
    assert.equal(requests[0].signal.aborted, false, 'driving tile still needs the shared neighbour');
    assert.equal(requests[1].signal.aborted, true, 'unused far request releases network capacity');
    requests[0].resolve(new Response(new Uint8Array([1, 2, 3])));
    const result = await b;
    await assert.rejects(far);
    world.cancel(2);
    assert.equal(await world.fetchBytes('shared', 'vector', 3), result, 'completed bytes stay cached');
    assert.equal(requests.length, 2);
    const retry = world.fetchBytes('far', 'vector', 3);
    assert.equal(requests.length, 3, 'a cancelled fetch can be requested later');
    requests[2].resolve(new Response(new Uint8Array([4])));
    await retry;
  } finally { globalThis.fetch = originalFetch; }
});

test('ball lightning shocks every nearby hull once, freezes robots only and leaves no burning wreck on collection', async (t) => {
  const { TractorBeam } = await import('../src/game/TractorBeam.ts');
  const savedDocument = globalThis.document;
  globalThis.document = { createElement: () => ({ getContext: () => ({
    createRadialGradient: () => ({ addColorStop() {} }), fillRect() {},
    beginPath() {}, moveTo() {}, lineTo() {}, closePath() {}, fill() {}, save() {}, restore() {}, clip() {},
  }) }) };
  let now = 1000, layer;
  t.mock.method(performance, 'now', () => now);
  t.mock.method(Math, 'random', () => 0.95);
  try {
    const here = [0, 0], position = offsetPosition(here, 0, 80);
    const mech = cars.find(c => c.id === MECH_ID), car = cars.find(c => c.id === '15');
    layer = vehicleLayer(mech, new VehicleController(here, 0), () => 0, () => 0, () => 0, () => {});
    layer.fuse();
    layer.onAdd({ groundAt: () => 0, waterLevelAt: () => null, surfaceAt: () => 'paved', triggerRepaint() {},
      prepareObject() {}, shadowSun: () => ({ dir: [0, 1, 0], share: 0 }), castMovingShadow: () => 0, sightRange: () => 2000,
      project: () => ({ x: -1, y: -1 }), viewSize: () => ({ width: 1440, height: 900 }),
      world: { raycastBuildings: () => null } });
    const battle = { team: 'red', altitude: 0, aim: null };
    layer.setTargets([
      { id: 'enemy', car: mech, position, heading: 0, driver: 'Mech', battle },
      { id: 'friend', car: mech, position, heading: 0, driver: 'Ally', battle: { ...battle, team: 'blue' } },
      { id: 'car', car, position: offsetPosition(position, 4, 0), heading: 0, driver: 'Car' },
      { id: 'far', car, position: offsetPosition(position, 20, 0), heading: 0, driver: 'Far' },
    ]);
    const initial = ['enemy', 'friend', 'car', 'far'].map(id => layer.targetHp(id));
    assert.equal(layer.strikeLightning(position, 2, true), false);
    assert.deepEqual(['enemy', 'friend', 'car', 'far'].map(id => layer.targetHp(id)),
      [initial[0] - 30, initial[1], initial[2] - 30, initial[3]]);
    assert.equal(layer.isShocked('friend', now), false);
    assert.equal(layer.isShocked('far', now), false);
    assert.equal(layer.immobilized('car', now), false);
    now += 2999;
    layer.render(null, { defaultProjectionData: { mainMatrix: new THREE.Matrix4().toArray() } });
    assert.equal(layer.immobilized('enemy', now), true);
    assert.equal(layer.isShocked('car', now), true);
    assert.equal(layer.targetHp('car'), initial[2] - 30);
    now++;
    assert.equal(layer.immobilized('enemy', now), false);
    assert.equal(layer.isShocked('car', now), false);
    assert.equal(layer.strikeLightning(here, 2), true);
    assert.deepEqual(layer.tractorTargets(position, 3).map(u => u.id), ['enemy']);
    const host = { vehicle: { position }, altitude: 60, playerMoney: 0, trafficBots: [], map: { groundAt: () => 0 },
      sharedTraffic: { holdable: () => [] }, combatLayer: layer, say() {} };
    const beam = new TractorBeam(host);
    beam.update(now, 0.05, true);
    assert.equal(beam.holding, 'enemy');
    assert.equal(layer.immobilized('enemy', now), true, 'the beam holds on after the stun');
    for (let i = 0; i < 160; i++) beam.update(now += 50, 0.05, true);
    assert.equal(host.playerMoney, 3200);
    assert.equal(layer.carriedPose(), null);
    assert.equal(layer.isTargetAlive('enemy'), false);
    assert.deepEqual(layer.tractorTargets(position, 3), []);
  } finally { layer?.onRemove(); globalThis.document = savedDocument; }
});

test('lightning sparks follow the carried hull in the scene and vanish on expiry', async () => {
  const { HullSparks } = await import('../src/rendering/effects/HullSparks.ts');
  const hull = new THREE.Group(), eye = new THREE.Vector3(8, 0, 4);
  hull.add(new THREE.Mesh(new THREE.BoxGeometry(4, 2, 1)));
  const sparks = new HullSparks(hull, 3000);
  const draw = now => {
    const points = [];
    sparks.draw(now, eye, (from, to) => points.push(from.clone(), to.clone()));
    return points;
  };
  const first = draw(100);
  assert.ok(first.length > 10);
  hull.position.set(1, 2, 3);
  const next = draw(100);
  assert.ok(next.every((v, i) => v.sub(first[i]).distanceTo(hull.position) < 1e-6));
  assert.ok(draw(120).some((v, i) => v.distanceTo(first[i].add(hull.position)) > 0.01));
  assert.deepEqual(draw(3000), []);
});

test('the saucer pays for stolen cars and scrap, drops released cargo and loses oversized beasts', async () => {
  const { TractorBeam } = await import('../src/game/TractorBeam.ts');
  const { carPrice } = await import('../src/config/vehicle.config.ts');
  const { BLACK_MARKET_SHARE } = await import('../src/game/tuning.ts');
  const sedan = cars.find((car) => car.id === '15');
  const tank = cars.find((car) => car.id === BATTLE_TANK_ID);
  const here = [-8.6852, 41.237];
  const make = (list) => {
    const parked = new Map(list.map((c) => [c.id, c]));
    const said = [];
    const carried = [];
    const host = {
      vehicle: { position: here }, altitude: 60, playerMoney: 0, trafficBots: [],
      map: { groundAt: () => 10 },
      combatLayer: { isTargetAlive: () => true, setFiring() {}, setCarried: (pose) => carried.push(pose) },
      sharedTraffic: {
        held: null,
        holdable: () => [...parked.values()].map((c) => ({ ...c, speed: 0 })),
        hold(id) { this.held = id; },
        place: (id, position, heading) => { const c = parked.get(id); if (c) Object.assign(c, { position, heading }); },
        drop: (id) => parked.delete(id),
      },
      say: (text) => said.push(text),
      refreshTargets: () => {},
    };
    return { host, beam: new TractorBeam(host), parked, said, carried };
  };
  // held all the way up: into the saucer, gone from the street, paid like a stolen car
  {
    const { host, beam, parked } = make([{ id: 'p1', car: sedan, position: [here[0] + 0.0001, here[1]], heading: 0 }]);
    beam.update(0, 0.05, true);
    assert.equal(beam.holding, 'p1');
    assert.equal(host.sharedTraffic.held, 'p1');
    for (let i = 0; i < 200 && beam.holding; i++) beam.update(i * 50, 0.05, true);
    assert.equal(beam.holding, null);
    assert.equal(parked.has('p1'), false);
    assert.equal(host.playerMoney, Math.round(carPrice(sedan) * BLACK_MARKET_SHARE));
  }
  // let go half way: it falls back to its ground and stays in the street
  {
    const { host, beam, parked, carried } = make([{ id: 'p2', car: sedan, position: here, heading: 0 }]);
    for (let i = 0; i < 40; i++) beam.update(i * 50, 0.05, true);
    const top = carried.at(-1).up;
    assert.ok(top > -45 && top < -2, `half way up: ${top}`);
    for (let i = 0; i < 200 && beam.holding; i++) beam.update(2000 + i * 50, 0.05, false);
    assert.equal(beam.holding, null);
    assert.equal(parked.has('p2'), true);
    assert.equal(host.sharedTraffic.held, null);
    assert.equal(host.playerMoney, 0);
  }
  // A tank and a walking mech both fit. Their scrap price follows mass, not showroom value.
  for (const car of [tank, cars.find(c => c.id === MECH_ID)]) {
    const { host, beam, said, parked } = make([{ id: 't1', car, position: here, heading: 0 }]);
    beam.update(0, 0.05, true);
    assert.equal(beam.holding, 't1');
    for (let i = 0; i < 200 && beam.holding; i++) beam.update(i * 50, 0.05, true);
    assert.equal(beam.holding, null);
    assert.equal(parked.size, 0);
    assert.equal(host.playerMoney, car.mass / 10);
    assert.equal(said.length, 1);
  }
  const slip = (id, up) => {
    const car = cars.find(c => c.id === id);
    const { host, beam, parked, carried } = make([{ id, car, heading: 0, position: here }]);
    host.altitude = 10 + up;
    for (let i = 0; i < 300; i++) beam.update(i * 50, 0.05, true);
    const poses = carried.filter(Boolean);
    assert.ok(poses.length > 0 && poses.some(p => p.struggle > 0));
    assert.equal(beam.holding, null, 'holding LMB does not immediately catch the dropped beast again');
    assert.equal(parked.size, 1);
    assert.equal(host.playerMoney, 0);
    assert.equal(carried.filter(p => p === null).length, 1);
    return { peak: Math.max(...poses.map(p => p.up + up)), frames: poses.length };
  };
  const rex = slip(DINO_ID, 240), worm = slip(WORM_ID, 240), dragon = slip(DRAGON_ID, 240);
  assert.ok(rex.peak > worm.peak && worm.peak > dragon.peak);
  assert.ok(rex.frames > worm.frames && worm.frames > dragon.frames);
  assert.ok(slip(DINO_ID, 50).peak >= 15, 'a tall beast gets a visible tug even under a low saucer');
  assert.ok(slip(DINO_ID, 5).peak < 5);
  for (const [height, kind] of [[145, 'bite'], [275, 'fire']]) {
    const dragon = cars.find(c => c.id === DRAGON_ID);
    const { host, beam, carried, parked } = make([{ id: 'boss', car: dragon, position: here, heading: 0 }]);
    host.altitude = height;
    const firing = [];
    host.combatLayer.setFiring = value => firing.push(value);
    for (let i = 0; i < 12; i++) beam.update(i * 50, 0.05, true);
    assert.equal(carried.at(-1).retort.kind, kind);
    assert.equal(beam.interrupted, true);
    assert.equal(beam.lifted, null);
    assert.deepEqual(firing, [false]);
    parked.set('closer', { id: 'closer', car: sedan, position: here, heading: 0 });
    for (let i = 12; i < 140; i++) beam.update(i * 50, 0.05, true);
    assert.equal(beam.holding, null);
    assert.equal(host.playerMoney, 0);
    beam.update(7050, 0.05, false);
    beam.update(7100, 0.05, true);
    assert.equal(beam.holding, 'boss');
  }
  // The invader gives the pilot back, even when the vehicle would otherwise fit.
  const { host } = make([]);
  const enemy = new TractorBeam(host, {
    source: () => ({ position: here, altitude: 60 }), reach: 26,
    pilot: () => ({ id: 'player', car: sedan, position: here, heading: 0, altitude: 10 }),
    taken: () => assert.fail('a player must not be sold'),
  });
  let peak = 0;
  for (let i = 0; i < 180; i++) {
    enemy.update(i * 50, 0.05, true);
    peak = Math.max(peak, enemy.pilotAltitude ?? 0);
  }
  assert.ok(peak >= 55);
  assert.equal(enemy.pilotAltitude, null);
  assert.equal(host.playerMoney, 0);
});

test('dragon jaws reach a fixed 3D point in any direction and stop at each neck’s own sphere', async () => {
  const { buildDragon, DRAGON_BITE_SNAP } = await import('../src/rendering/vehicleLayer/dragonModel.ts');
  const { biteAt, BITE_INSET } = await import('../src/rendering/vehicleLayer/dragonBite.ts');
  const { DRAGON_BITE_MS, DRAGON_BITE_REACH, dragonCanBite } = await import('../src/game/mech/MechSpec.ts');
  const model = buildDragon(), rig = new SpiderRig(model), here = [0, 0];
  const used = new Set();
  for (const [left, up, forward, inside] of [
    [0, 5, 129, true], [0, 177, 44, true], [110, 60, 55, true], [-110, 70, 50, true],
    [37, 44, -26, true], [0, 78, 57, true], [0, 15, 250, false], [0, 240, 57, false],
  ]) {
    const heading = used.size * 0.43, sin = Math.sin(heading), cos = Math.cos(heading);
    const east = forward * sin - left * cos, north = forward * cos + left * sin;
    const point = offsetPosition(here, east, north);
    const update = dt => rig.update(dt, here, heading, 23, 0,
      position => ({ position, altitude: 23, normal: new THREE.Vector3(0, 1, 0) }), model.biteState()?.target ?? null);
    for (let i = 0; i < 50; i++) update(1 / 60);
    assert.equal(dragonCanBite(left, up, forward), inside);
    biteAt(model, rig, here, heading, 23, point, 23 + up);
    point[0] += 1; // Moving the cursor after the click must not steer the strike.
    const { index } = model.biteState();
    used.add(index);
    for (let i = 0; i < 15; i++) update(DRAGON_BITE_MS * DRAGON_BITE_SNAP / 15000);
    const head = model.heads[index], jaws = rig.partEnu(head.mouth, heading, BITE_INSET);
    const base = rig.partEnu(head.base, heading);
    const distance = Math.hypot(east - base.e, north - base.n, up - base.u);
    assert.ok(Math.abs(model.biteReach(index) - DRAGON_BITE_REACH) < 0.001);
    const fraction = Math.min(1, DRAGON_BITE_REACH / distance);
    const error = Math.hypot(jaws.e - base.e - (east - base.e) * fraction,
      jaws.n - base.n - (north - base.n) * fraction, jaws.u - base.u - (up - base.u) * fraction);
    assert.ok(error < 0.02, `missed ${[left, up, forward]} by ${error} m`);
  }
  assert.equal(used.size, 3);
});

test('all six neck joints share the dragon’s saucer bite and release back to the gait', async () => {
  const { buildDragon } = await import('../src/rendering/vehicleLayer/dragonModel.ts');
  const { dragonRetort } = await import('../src/rendering/vehicleLayer/dragonRetort.ts');
  const { DRAGON_BREAK_AT } = await import('../src/game/mech/MechSpec.ts');
  const model = buildDragon(), rig = new SpiderRig(model), here = [0, 0];
  const step = (age, kind = 'bite') => {
    rig.update(1 / 60, here, 0, 0, 0, () => 0, null, { airborne: true, crouch: 0, struggle: 1 });
    if (age != null) dragonRetort(rig, { kind, age, position: here, altitude: 168 }, here, 0, 0,
      { flameJet() {} }, here, 0, age * 1000, 1 / 60);
  };
  const middle = model.heads[1], neck = middle.segments;
  // Extract twist around each link's longitudinal axis, independent of its bend.
  const twist = ({ quaternion: q }) => 2 * Math.atan2(q.z, q.w);
  step(0.21);
  assert.ok(twist(neck[0]) > twist(neck.at(-1)));
  step(DRAGON_BREAK_AT);
  assert.equal(neck.length, 6);
  for (const joint of neck) assert.ok(Math.abs(twist(joint) - Math.PI / 6) < 1e-6);
  assert.ok(middle.head.quaternion.angleTo(new THREE.Quaternion()) < 0.35, 'no abrupt swivel at the skull');
  const face = middle.head.getWorldQuaternion(new THREE.Quaternion());
  const teeth = rig.partEnu(middle.mouth, 0, -0.9);
  assert.ok(Math.abs(teeth.n - 41) < 1 && Math.abs(teeth.u - 174) < 1, 'the teeth reach the rim');
  assert.ok(new THREE.Vector3(0, 0, 1).applyQuaternion(face).z < 0, 'the snout faces back at the rim');
  assert.ok(Math.abs(new THREE.Vector3(1, 0, 0).applyQuaternion(face).y) < 0.1, 'jaw hinge stays level');
  const still = new THREE.Quaternion().copy(face);
  model.biteUp(0);
  assert.ok(still.angleTo(middle.head.getWorldQuaternion(face)) < 1e-6, 'reposing never accumulates twist');
  step();
  assert.ok(neck.every(part => Math.abs(part.rotation.z) < 1e-6));
  step(DRAGON_BREAK_AT, 'fire');
  assert.ok(model.heads.every(h => h.segments.every(part => Math.abs(part.rotation.z) < 1e-6)));
});

test('a T-rex in the saucer beam waves its two little arms in turn and relaxes on release', () => {
  const model = buildDinoMech('#b69a65'), rig = new MechRig(model);
  const step = struggle => rig.update(1 / 60, [0, 0], 0, 10, 0, () => 0, null,
    { boost: 0, up: 0, night: 0, airborne: true, struggle });
  const spread = () => model.arms[0].rotation.x - model.arms[1].rotation.x;
  for (let i = 0; i < 9; i++) step(1);
  assert.ok(spread() < -1);
  for (let i = 0; i < 17; i++) step(1);
  assert.ok(spread() > 1);
  step(0);
  assert.ok(Math.abs(spread()) < 1e-6);
});

test('the walking dinosaur stays on its feet over uneven frames: setting off, at pace, turning, strafing and stopping', () => {
  const origin = [-8.8, 40.15];
  const body = new VehicleController(origin, 0);
  const model = buildDinoMech('#b69a65');
  const rig = new MechRig(model);
  let clock = 0, physics = 0, frame = 0, stand = null, sag = 0, sagAt = 0;
  // the game's drive runs at 60 Hz; the picture comes at an uneven 45–75 frames a second
  while (clock < 12) {
    const dt = frame++ % 2 ? 1 / 45 : 1 / 75;
    clock += dt;
    while (physics < clock) {
      physics += 1 / 60;
      const keys = new Set(physics < 10 ? ['KeyW'] : []);
      if (physics > 4 && physics < 5.5) keys.add('KeyA');
      if (physics > 6.5 && physics < 8) { keys.add('ShiftLeft'); keys.add('KeyD'); }
      body.walk(1 / 60, keys, DINO_CHASSIS.speed, DINO_CHASSIS.turnRate, 1, 0, false, 5.5);
    }
    rig.update(dt, body.position, body.heading, 0, body.speed, () => 0, null);
    if (clock < 0.3) { stand = Math.max(stand ?? -Infinity, rig.gait.pelvis); continue; }
    const drop = stand - rig.gait.pelvis;
    if (drop > sag) { sag = drop; sagAt = clock; }
  }
  // The chosen bob accounts for the drop. A stumble used to sink the body 5–7 m.
  assert.ok(sag <= rig.gaitChassis.bob + 0.05, `the body sank ${sag.toFixed(1)} m at ${sagAt.toFixed(2)} s`);
});

test('the dinosaur runs up to its top speed, bounds off one foot then the other, and pulls up when W is let go', () => {
  const vehicle = new VehicleController([-8.8, 40.15], 0);
  let thuds = 0;
  const game = {
    car: cars.find(car => car.id === DINO_ID), altitude: 0, vehicle, renderVehicle: vehicle, modelPitch: 0, modelRoll: 0,
    collisions: new BuildingCollisions(), map: { groundAt: () => 0, isDeckAt: () => false },
    water: { covers: () => false }, hauler: { hangAltitude: null }, settings: { terrain: true },
    rampTool: { lift: () => null }, wheelSampleTime: 0, isMech: () => false, mechTouchdown: () => thuds++, audio: { land() {} },
  };
  const ground = new Ground(game);
  const rig = new MechRig(buildDinoMech('#b69a65'));
  let clock = 0, physics = 0, frame = 0, stand = null, sag = 0, top = 0, bounds = 0, wasAir = false, atRelease = 0;
  const fronts = [];
  while (clock < 14) {
    const dt = frame++ % 2 ? 1 / 45 : 1 / 75;
    clock += dt;
    while (physics < clock) {
      physics += 1 / 60;
      const held = physics < 9;
      const keys = new Set(held ? ['KeyW'] : []);
      const running = ground.dinoRun(1 / 60, held, true);
      const pace = held ? running : Math.max(running, Math.abs(vehicle.speed));
      const goal = held ? running : 0;
      vehicle.walk(1 / 60, keys, pace, 0.85, 1, 0, ground.airborne, Math.abs(vehicle.speed) > DINO_CHASSIS.speed * 1.1 && goal < Math.abs(vehicle.speed) ? 1.1 : 5.5);
      ground.plantWheels(1 / 60, physics * 1000, vehicle);
      if (ground.airborne && !wasAir) bounds++;
      wasAir = ground.airborne;
      top = Math.max(top, vehicle.speed);
      if (held) atRelease = vehicle.speed;
    }
    rig.update(dt, vehicle.position, vehicle.heading, game.altitude, vehicle.speed, () => 0, null, { boost: 0, up: 0, night: 0, airborne: ground.airborne });
    const gait = rig.gait;
    if (stand == null) stand = gait.pelvis - game.altitude;
    // which foot is ahead as it lands from a bound
    if (!ground.airborne && wasAir === false && fronts.length < bounds) {
      const along = gait.feet.map(foot => foot.n - rig.last.n);
      fronts.push(along[0] > along[1] ? 0 : 1);
    }
    if (!ground.airborne && clock > 0.3) sag = Math.max(sag, stand - (gait.pelvis - game.altitude));
  }
  assert.ok(top * 3.6 > 300, `top speed ${(top * 3.6).toFixed(0)} km/h`);
  assert.ok(bounds >= 8 && thuds >= 8, `${bounds} bounds, ${thuds} thuds`);
  assert.ok(fronts.some((foot, i) => i > 0 && foot !== fronts[i - 1]), 'it bounds off both feet, not one');
  assert.ok(sag <= rig.gaitChassis.bob + 0.05, `the body sank ${sag.toFixed(1)} m on the ground`);
  assert.ok(atRelease * 3.6 > 250 && vehicle.speed < 1, `let go at ${(atRelease * 3.6).toFixed(0)} km/h, still at ${(vehicle.speed * 3.6).toFixed(0)} km/h`);
});

test('the dinosaur jumps at a run: Space mid-bound goes off at the next footfall, it flies further and lands running', () => {
  const vehicle = new VehicleController([-8.8, 40.15], 0);
  const game = {
    car: cars.find(car => car.id === DINO_ID), altitude: 0, vehicle, renderVehicle: vehicle, modelPitch: 0, modelRoll: 0,
    collisions: new BuildingCollisions(), map: { groundAt: () => 0, isDeckAt: () => false },
    water: { covers: () => false }, hauler: { hangAltitude: null }, settings: { terrain: true },
    rampTool: { lift: () => null }, wheelSampleTime: 0, isMech: () => false, mechTouchdown() {}, audio: { land() {} },
  };
  const ground = new Ground(game);
  const keys = new Set(['KeyW']);
  let t = 0, space = false, pressedAt = null, leapFrom = null, leapLength = 0, peak = 0, landed = null;
  // the game's own order: the jump first, then a leap or the run
  const tick = () => {
    t += 1 / 60;
    const takeoff = ground.dinoJump(1 / 60, space, true);
    if (takeoff) leapFrom = vehicle.distance;
    if (ground.dinoInLeap) vehicle.leap(1 / 60, keys, ground.dinoLeapPace, takeoff, ground.dinoLeapRemaining, DINO_CHASSIS.turnRate);
    else {
      const pace = ground.dinoRun(1 / 60, true, true);
      vehicle.walk(1 / 60, keys, pace, 0.85, 1, 0, ground.airborne, Math.abs(vehicle.speed) > DINO_CHASSIS.speed * 1.1 && pace < Math.abs(vehicle.speed) ? 1.1 : 5.5);
    }
    const leaping = ground.dinoInLeap;
    ground.plantWheels(1 / 60, t * 1000, vehicle);
    if (leaping) peak = Math.max(peak, game.altitude);
    if (leaping && !ground.dinoInLeap) { leapLength = vehicle.distance - leapFrom; landed = vehicle.speed; }
  };
  // run up to speed
  while (t < 9) tick();
  const runSpeed = vehicle.speed;
  // wait for a bound, then tap Space in the air
  while (!ground.airborne) tick();
  space = true; pressedAt = t; tick(); space = false;
  assert.ok(!ground.dinoInLeap, 'mid-bound it does not leap off thin air');
  while (leapFrom == null && t < pressedAt + 1) tick();
  assert.ok(leapFrom != null, 'the jump goes off at the next footfall');
  while (landed == null && t < pressedAt + 6) tick();
  assert.ok(peak > DINO_JUMP_HEIGHT * 0.9, `it rose ${peak.toFixed(0)} m`);
  // the time in the air is the same: it goes as much further as it runs faster than it jumps
  assert.ok(runSpeed > DINO_JUMP_SPEED * 1.15 && leapLength > DINO_JUMP_RANGE * runSpeed / DINO_JUMP_SPEED * 0.9, `a running leap of ${leapLength.toFixed(0)} m (standing: ${DINO_JUMP_RANGE.toFixed(0)} m)`);
  assert.ok(landed > runSpeed * 0.8, `landed at ${(landed * 3.6).toFixed(0)} km/h, ran at ${(runSpeed * 3.6).toFixed(0)} km/h`);
  // and it runs on after it
  for (let i = 0; i < 60; i++) tick();
  assert.ok(vehicle.speed > runSpeed * 0.8, `a second later: ${(vehicle.speed * 3.6).toFixed(0)} km/h`);
});

test('the dinosaur\'s legs hold still in the air of its bounds and its running leap, at an uneven frame rate', () => {
  const vehicle = new VehicleController([-8.8, 40.15], 0);
  const game = {
    car: cars.find(car => car.id === DINO_ID), altitude: 0, vehicle, renderVehicle: vehicle, modelPitch: 0, modelRoll: 0,
    collisions: new BuildingCollisions(), map: { groundAt: () => 0, isDeckAt: () => false },
    water: { covers: () => false }, hauler: { hangAltitude: null }, settings: { terrain: true },
    rampTool: { lift: () => null }, wheelSampleTime: 0, isMech: () => false, mechTouchdown() {}, audio: { land() {} },
  };
  const ground = new Ground(game);
  const rig = new MechRig(buildDinoMech('#b69a65'));
  const keys = new Set(['KeyW']);
  let clock = 0, physics = 0, frame = 0;
  const rows = [];
  // the drive at 60 Hz, the picture at an uneven 45–75 frames a second: a run in bounds, then a leap off it
  while (clock < 14) {
    const dt = frame++ % 2 ? 1 / 45 : 1 / 75;
    clock += dt;
    while (physics < clock) {
      physics += 1 / 60;
      const takeoff = ground.dinoJump(1 / 60, physics > 11 && physics < 11.05, true);
      if (ground.dinoInLeap) vehicle.leap(1 / 60, keys, ground.dinoLeapPace, takeoff, ground.dinoLeapRemaining, DINO_CHASSIS.turnRate);
      else vehicle.walk(1 / 60, keys, ground.dinoRun(1 / 60, true, true), 0.85, 1, 0, ground.airborne, 5.5);
      ground.plantWheels(1 / 60, physics * 1000, vehicle);
    }
    rig.update(dt, vehicle.position, vehicle.heading, game.altitude, vehicle.speed, () => 0, null,
      { boost: 0, up: 0, night: 0, airborne: ground.airborne, crouch: ground.dinoCrouch });
    const g = rig.gait;
    rows.push({ air: ground.airborne, feet: g.feet.map(f => ({ e: f.e, n: f.n, u: f.u })), pelvis: g.pelvis, body: { ...rig.last } });
  }
  const fe = Math.sin(vehicle.heading), fn = Math.cos(vehicle.heading);
  // each foot as the body carries it: ahead of it, and under the hips
  const ahead = (r, k) => (r.feet[k].e - r.body.e) * fe + (r.feet[k].n - r.body.n) * fn;
  const below = (r, k) => r.feet[k].u - r.pelvis;
  let shakes = 0, frames = 0, worst = 0;
  for (let i = 3; i < rows.length; i++) {
    if (!rows.slice(i - 3, i + 1).every(r => r.air)) continue;
    frames++;
    for (const get of [ahead, below]) for (const k of [0, 1]) {
      const d1 = get(rows[i], k) - get(rows[i - 1], k), d0 = get(rows[i - 1], k) - get(rows[i - 2], k);
      // a shake: back and forth from one frame to the next
      if (d1 * d0 < 0 && Math.min(Math.abs(d1), Math.abs(d0)) > 0.05) { shakes++; worst = Math.max(worst, Math.min(Math.abs(d1), Math.abs(d0))); }
    }
  }
  assert.ok(frames > 200, `${frames} frames in the air`);
  // it shook back and forth on about every other frame, by up to 1.3 m
  assert.ok(shakes < frames * 0.02, `the feet shook ${shakes} times in ${frames} frames, by up to ${worst.toFixed(2)} m`);
});

test('sunk out in the open sea, the player comes back on the nearest land, not on the same spot of sea', () => {
  const placed = [];
  // land from 1.5 km east of the sea spot; no roads and no free spots anywhere near
  const sea = [-9.05, 40.15];
  const eastOf = (p) => (p[0] - sea[0]) * 111320 * Math.cos(40.15 * Math.PI / 180);
  const game = {
    car: cars.find(car => car.id === '15'), isMech: () => false,
    vehicle: { position: [...sea], speed: 0, throttle: 0 },
    altitude: 0, modelPitch: 0, modelRoll: 0,
    city: { coords: [-8.42, 40.2] },
    audio: { splash() {} }, combatLayer: null, say() {},
    map: { waterLevelAt: (p) => eastOf(p) < 1500 ? 0 : null, groundAt: () => 0, features: () => [] },
    water: { covers: (p) => eastOf(p) < 1500 },
    spawn: { findFreeRoad: () => null, dryLand: () => null },
    placeCarAt: (p) => placed.push(p),
  };
  const ground = new Ground(game);
  ground.beginPlunge(0);
  ground.plunge.at = -10000;
  ground.tickPlunge(0);
  assert.equal(placed.length, 1);
  const east = eastOf(placed[0]);
  assert.ok(east >= 1500 && east < 1600, `back ${east.toFixed(0)} m east, on the coast`);
  // nothing dry anywhere near: the last land we had under us, else the city
  placed.length = 0;
  game.map.waterLevelAt = () => 0;
  game.water.covers = () => true;
  ground.plunge = null;
  ground.beginPlunge(0);
  ground.plunge.at = -10000;
  ground.tickPlunge(0);
  assert.deepEqual(placed[0], [-8.42, 40.2]);
});

/** a river of `width` m running east, its south bank at `here`, standing `quay` m over the water */
function riverGame(id, width, quay = 0) {
  const here = [-8.8, 40.15], north = p => eastNorth(here, p).north;
  const water = new WaterCollisionController();
  water.update(here, [[[[-800, 0], [800, 0], [800, width], [-800, width]].map(([x, y]) => offsetPosition(here, x, y))]], [], ['river']);
  const vehicle = new VehicleController(offsetPosition(here, 0, -15), 0), rings = [];
  const wet = p => north(p) >= 0 && north(p) <= width;
  const game = {
    car: cars.find(car => car.id === id), altitude: quay, vehicle, renderVehicle: vehicle, modelPitch: 0, modelRoll: 0, water,
    map: { groundAt: p => wet(p) ? -0.12 : quay, waterLevelAt: p => wet(p) ? 0 : null, isDeckAt: () => false },
    collisions: new BuildingCollisions(), hauler: { hangAltitude: null }, settings: { terrain: true }, rampTool: { lift: () => null },
    wheelSampleTime: 0, isMech: () => id === '30', mechTouchdown() {}, audio: { splash() {}, land() {} }, say() {},
    combatLayer: { plungeSplash() {}, waterRing: (level, size) => rings.push({ level, size }), tankWreckSupport: () => null },
  };
  const ground = new Ground(game);
  /** on north at `speed` until it sinks or is `far` m on; the lowest it went and where it ended */
  const drive = (speed, far) => {
    let lowest = Infinity, now = 1000;
    for (let i = 0; i < 6000 && !ground.plunge && north(vehicle.position) < far; i++) {
      vehicle.speed = speed;
      vehicle.position = offsetPosition(vehicle.position, 0, speed / 60);
      ground.plantWheels(1 / 60, now += 1000 / 60, vehicle);
      lowest = Math.min(lowest, game.altitude);
    }
    return { lowest, north: north(vehicle.position), sank: ground.plunge != null };
  };
  return { game, ground, rings, drive };
}

test('a car wades in and sinks where it is too deep for it, off a low bank or a high one', () => {
  const shallow = riverGame('15', 7);
  const ford = shallow.drive(4, 20);
  assert.equal(ford.sank, false, 'a brook is forded');
  assert.ok(ford.lowest < -0.15 && ford.lowest > -0.7, 'its wheels on the bed: ' + ford.lowest);
  assert.deepEqual(shallow.rings.map(ring => ring.level), [0], 'one ring as it goes in');
  const river = riverGame('15', 60);
  const deep = river.drive(4, 80);
  // it goes under about knee-deep and has 10 s on the bed (40 m at 4 m/s) before it sinks
  assert.ok(deep.sank && deep.north > 40 && deep.north < 48, 'it drove the bed for its 10 s: ' + deep.north);
  // going down: rings above it, from where it stood and never back up
  river.rings.length = 0;
  river.ground.ringAt = -Infinity; // (the plunge runs on the real clock, the drive on a made-up one)
  let last = river.game.altitude;
  for (let t = 0; t < 2400; t += 50) {
    river.ground.tickPlunge(river.ground.plunge.at + t);
    assert.ok(river.game.altitude <= last + 1e-9);
    last = river.game.altitude;
  }
  assert.ok(last < -3 && river.rings.length >= 6);
  const quay = riverGame('15', 60, 5).drive(4, 80);
  assert.ok(quay.sank && quay.north > 40 && quay.north < 50, 'off the quay: ' + quay.north);
});

test('whoever does not fit in a river stands in it: the dragon and the dinosaur cross, the battle tank does not', () => {
  for (const id of [DRAGON_ID, DINO_ID, TANK_ID]) {
    const run = riverGame(id, 60).drive(8, 100);
    assert.equal(run.sank, false, id + ' crosses');
    // (the dragon's feet stand on both banks at once)
    if (id !== DRAGON_ID) assert.ok(run.lowest < -3, id + ' walks on the bed: ' + run.lowest);
  }
  // between quays 5 m high the mech climbs out, in steps and not in one jump
  const mech = riverGame(MECH_ID, 40, 5);
  let rise = 0, before = 5;
  const plant = mech.ground.plantWheels.bind(mech.ground);
  mech.ground.plantWheels = (...args) => { plant(...args); rise = Math.max(rise, mech.game.altitude - before); before = mech.game.altitude; };
  const out = mech.drive(6, 60);
  assert.equal(out.sank, false, 'the mech fords it');
  assert.ok(out.lowest < -2.5 && mech.game.altitude > 4.9, out.lowest + ' … ' + mech.game.altitude);
  assert.ok(rise < 0.2, 'it rose ' + rise + ' m in one frame');
  // 10 s on the bed take the tank across 60 m of river; a wide one it does not cross, and goes farther in than a car
  assert.equal(riverGame('38', 60).drive(8, 100).sank, false, 'the tank crosses a river on its bed');
  const [tank, car] = ['38', '15'].map(id => riverGame(id, 200).drive(8, 250));
  assert.ok(tank.sank && car.sank && tank.north > car.north + 4, 'the tank wades farther than a car: ' + tank.north + ' against ' + car.north);
});

test('Hunter hovers on spawn over water and sinks nose first only on touching down off a bridge', () => {
  const { game } = riverGame(HUNTER_ID, 60);
  const engine = Object.assign(Object.create(GameEngine.prototype), game, {
    saucer: new Saucer(), combat: { dying: false }, fuel: { empty: false },
  });
  engine.ground = new Ground(engine);
  engine.vehicle.position = offsetPosition([-8.8, 40.15], 0, 30);
  engine.map.setFlightStream = () => {};
  engine.map.world = { roofSupportAt: () => -Infinity };
  engine.spawnHunter();
  engine.sinkInWater();
  assert.ok(engine.altitude > 0 && !engine.ground.plunge);
  const down = new Set(['ShiftLeft']);
  for (let i = 0; i < 120 && !engine.saucer.landed; i++) engine.stepHover(1 / 60, down);
  assert.ok(engine.saucer.landed);
  engine.map.isDeckAt = () => true;
  engine.sinkInWater();
  assert.equal(engine.ground.plunge, null);
  engine.map.isDeckAt = () => false;
  engine.sinkInWater();
  const { at, ms } = engine.ground.plunge;
  engine.ground.tickPlunge(at + ms);
  assert.ok(engine.modelPitch < 0 && engine.altitude < -10);
});

test('a fast landing in a ford makes one splash at the surface and no ground impact', () => {
  const { game, ground, rings } = riverGame('15', 7);
  const sounds = [], sprays = [];
  game.audio = { splash: () => sounds.push('water'), land: () => sounds.push('road') };
  game.combatLayer.plungeSplash = (ms, size, splash, level) => sprays.push({ ms, splash, level });
  game.vehicle.position = offsetPosition([-8.8, 40.15], 0, 3.5);
  game.altitude = 0.02;
  ground.airborne = true;
  ground.climb = -30;
  for (let i = 0; i < 10; i++) ground.plantWheels(1 / 30, 1000 + i * 1000 / 30);
  assert.equal(ground.airborne, false);
  assert.equal(ground.plunge, null);
  assert.deepEqual(sounds, ['water']);
  assert.deepEqual(sprays, [{ ms: 0, splash: true, level: 0 }]);
  assert.deepEqual(rings.map(ring => ring.level), [0]);
});

test('a truck fords water over a car’s sills and water drag also slows sideways and reverse travel', () => {
  for (const id of ['15', '18', '19', BATTLE_TANK_ID]) {
    const { game, ground } = riverGame(id, 12);
    game.vehicle.position = offsetPosition([-8.8, 40.15], 0, 6);
    game.altitude = -0.8;
    game.vehicle.speed = -4;
    game.vehicle.strafe = 3;
    ground.plantWheels(1 / 60, 1000);
    assert.ok(game.vehicle.speed > -4 && game.vehicle.speed < 0 && game.vehicle.strafe < 3);
    assert.equal(ground.underFor > 0, id === '15');
    ground.resetWading();
    assert.equal(ground.underFor, 0);
  }
});

test('tanks trail a wedge at the waterline and stop making one once their roof goes under', t => {
  const player = { id: BATTLE_TANK_ID, altitude: -1 };
  const { vehicle, render, layer } = fallScene(t, undefined, {
    waterLevelAt: () => 0, drawnGroundAt: () => 0, isDeckAt: () => false,
  }, player);
  const wake = layer.scene.children.find(mesh => mesh.geometry?.getAttribute('aAcross'));
  vehicle.speed = 8;
  for (let i = 0; i < 10; i++) {
    vehicle.position = offsetPosition(vehicle.position, 0, 0.8);
    render(100);
  }
  assert.ok(wake.visible);
  player.altitude = -5;
  vehicle.position = offsetPosition(vehicle.position, 0, 0.8);
  render(2500);
  vehicle.position = offsetPosition(vehicle.position, 0, 0.8);
  render(100);
  assert.equal(wake.visible, false);
});

test('a walker walks into the water without a ring from its body, jumping in makes one', () => {
  const walked = riverGame(MECH_ID, 14);
  walked.drive(4, 12);
  assert.equal(walked.rings.length, 0, 'its feet make their own');
  const jumped = riverGame(MECH_ID, 14);
  jumped.game.vehicle.position = offsetPosition([-8.8, 40.15], 0, 5);
  jumped.game.altitude = 6;
  jumped.ground.airborne = true;
  for (let i = 0; i < 240; i++) jumped.ground.plantWheels(1 / 60, 1000 + i * 1000 / 60, jumped.game.vehicle);
  assert.equal(jumped.ground.airborne, false);
  assert.equal(jumped.rings.length, 1);
  // the bed under a foot, for the walker's legs
  assert.ok(Math.abs(jumped.ground.bedAt(offsetPosition([-8.8, 40.15], 0, 4), -0.5) + 0.6) < 0.01);
  assert.equal(jumped.ground.bedAt(offsetPosition([-8.8, 40.15], 0, -4), 0), null);
});

test('two waves run apart behind a body moving through the water and die away when it stops', () => {
  const scene = new THREE.Scene(), wake = new WaterWake(scene), mesh = scene.children[0];
  const origin = [-8.8, 40.15];
  const at = i => offsetPosition(origin, 0, i * 0.1);
  for (let i = 0; i <= 100; i++) wake.update(at(i), 0, -0.5, null, 2, 4, 6, i * 1000 / 60);
  assert.equal(mesh.visible, false, 'nothing on dry land');
  for (let i = 100; i <= 200; i++) wake.update(at(i), 0, -0.5, 0, 2, 4, 6, i * 1000 / 60);
  assert.ok(mesh.visible);
  const p = mesh.geometry.getAttribute('position'), last = Math.floor(mesh.geometry.index.getX(mesh.geometry.drawRange.count - 1) / 6);
  const apart = i => Math.abs(p.getX(i * 6 + 3) - p.getX(i * 6));
  assert.ok(Math.abs(p.getY(0) - 0.58) < 1e-5, 'on the surface, over a body down on the bed');
  assert.ok(apart(last) < 1.5 && apart(0) > 5 && p.getZ(last * 6) > 1.3, 'from the nose outwards: ' + apart(last) + ' … ' + apart(0));
  const slope = (apart(0) - apart(last)) / 2 / Math.abs(p.getZ(last * 6) - p.getZ(0));
  assert.ok(slope > 0.25 && slope < 0.45, 'at an angle: ' + slope);
  wake.update(at(200), 0, -0.5, 0, 2, 4, 0, 200 * 1000 / 60 + 3000);
  assert.equal(mesh.visible, false);
});

test('reversing in water starts a fresh wedge at the stern without a strip through the car', () => {
  const scene = new THREE.Scene(), wake = new WaterWake(scene), mesh = scene.children[0];
  const origin = [-8.8, 40.15];
  const step = (north, dir, ms) => wake.update(offsetPosition(origin, 0, north), 0, -0.5, 0, 2, 4, dir * 6, ms);
  for (let i = 0; i <= 3; i++) step(i, 1, i * 160);
  const forward = mesh.geometry.drawRange.count;
  assert.ok(forward > 0);
  step(3, -1, 500);
  step(2, -1, 660);
  assert.equal(mesh.geometry.drawRange.count, forward);
  step(1, -1, 820);
  assert.ok(mesh.geometry.drawRange.count > forward);
  wake.dispose();
});

test('a wake stops at the shore instead of running up the bank', () => {
  const scene = new THREE.Scene(), wake = new WaterWake(scene), mesh = scene.children[0];
  const origin = [-8.8, 40.15];
  const at = i => offsetPosition(origin, 0, i * 0.1);
  // the water is a strip: three metres to either side of the line we drive
  const wet = p => Math.abs(eastNorth(origin, p).east) <= 3;
  for (let i = 0; i <= 200; i++) wake.update(at(i), 0, -0.5, i < 100 ? null : 0, 2, 4, 6, i * 1000 / 60, wet);
  assert.ok(mesh.visible);
  const p = mesh.geometry.getAttribute('position');
  let widest = 0;
  for (let v = 0; v < p.count; v++) widest = Math.max(widest, Math.abs(p.getX(v)));
  assert.ok(widest <= 3.05, 'the wave stays in the water: ' + widest);
  assert.ok(widest > 2.2, 'and it does run out to the shore: ' + widest);
});

test('a walker wades to its chest and then goes right under', () => {
  const shallow = riverGame(MECH_ID, 40).drive(6, 30);
  assert.equal(shallow.sank, false, 'knee-deep is still a ford');
  const deep = riverGame(MECH_ID, 200);
  const run = deep.drive(6, 160);
  assert.ok(run.sank, 'chest-deep it goes under');
  let lowest = Infinity;
  for (let t = 0; t < 2700; t += 50) {
    deep.ground.tickPlunge(deep.ground.plunge.at + t);
    lowest = Math.min(lowest, deep.game.altitude);
  }
  assert.ok(lowest < -8, 'the whole walker is under: ' + lowest);
});

test('the dragon and the raiders never stand over the water', async () => {
  const { RaiderInvasion } = await import('../src/game/events/RaiderInvasion.ts');
  const here = [-8.8, 40.15], network = new TrafficRoadNetwork();
  // the sea from 100 m ahead on and all the way; land only behind and to the sides of us
  const dry = p => eastNorth(here, p).north < 100;
  const world = { ground: p => dry(p) ? 0 : null, roof: () => null, wall: () => null, breakProps() {} };
  for (const variant of ['dragon', 'dino', 'worm', 'future']) {
    const raid = new RaiderInvasion(variant, here, 0, 0, network, world, 7);
    for (const { bot } of raid.units) assert.ok(dry(bot.position), variant + ' at ' + JSON.stringify(eastNorth(here, bot.position)));
  }
});

/** a street grid two kilometres across, a couple of hundred metres between streets, and the bots' clock (their road routes are paced by it) */
function botTown(origin) {
  const network = new TrafficRoadNetwork();
  const lines = [];
  for (let k = -12; k <= 12; k++) {
    lines.push([[origin[0] - 0.024, origin[1] + k * 0.002], [origin[0] + 0.024, origin[1] + k * 0.002]]);
    lines.push([[origin[0] + k * 0.0025, origin[1] - 0.02], [origin[0] + k * 0.0025, origin[1] + 0.02]]);
  }
  network.addFeatures(lines.map(coordinates => ({ properties: { class: 'minor' }, geometry: { type: 'LineString', coordinates } })));
  network.flushRebuild();
  const real = performance.now.bind(performance);
  const clock = { now: real(), restore() { performance.now = real; } };
  performance.now = () => clock.now;
  return { network, clock };
}

test('a raider does not see a player behind its back, comes to their shots, and gives them up when it loses them', () => {
  const origin = [-8.8, 40.15];
  let hiding = false;
  // (no houses to walk into; "hiding" puts a wall between any two places more than a step apart)
  const world = { ground: () => 0, roof: () => null, breakProps() {},
    wall: (a, b) => hiding && metersBetween(a, b) > 3 ? { point: a, altitude: 2, normal: [0, 1, 0] } : null };
  const bot = { id: 'invasion-raider-1', car: cars.find(entry => entry.id === LIZARD_ID), position: origin, heading: 0, routeSeed: 7,
    controller: new VehicleController(origin, 0), route: [origin, offsetPosition(origin, 0, 110)], routeIndex: 1, mood: 'explore', repathAt: 1e12 };
  const patrol = new CityPatrol(bot, 0, true);
  const player = { id: 'player', position: offsetPosition(origin, 0, -80), altitude: 2, player: true };
  const threat = id => id === 'player' ? player : undefined;
  let now = 1000, hits = 0;
  const run = seconds => { for (let i = 0; i < seconds * 30; i++) { now += 1000 / 30; if (patrol.step(1 / 30, now, { revision: 1 }, world, [], threat).hit === player) hits++; } };
  // eighty metres behind it: nothing
  run(1.5);
  assert.equal(patrol.mind, 'patrol');
  assert.ok(hits === 0 && !patrol.hasThreatenedPlayer);
  // a shot: it knows where that came from, turns, sees them and opens fire
  patrol.hears(now, { position: player.position, reach: 180, source: player });
  run(0.2);
  assert.equal(patrol.mind, 'alert');
  run(8);
  assert.equal(patrol.mind, 'combat');
  assert.ok(hits > 0 && patrol.hasThreatenedPlayer);
  // out of its sight: it stops shooting, goes to look where they were, and after a while lets it be
  hiding = true;
  run(3.5);
  assert.equal(patrol.mind, 'alert');
  hits = 0;
  run(20);
  assert.equal(hits, 0);
  assert.equal(patrol.mind, 'patrol');
  // …till they show themselves in front of it again
  hiding = false;
  player.position = offsetPosition(bot.position, Math.sin(bot.heading) * 60, Math.cos(bot.heading) * 60);
  run(2);
  assert.equal(patrol.mind, 'combat');
});

test('a swarm comes to the player\'s gunfire from all over, and no more than three of it press them at once', (t) => {
  t.mock.method(Math, 'random', seededRandom(42));
  const origin = [-8.8, 40.15];
  const { network, clock } = botTown(origin);
  try {
    const world = { ground: () => 0, roof: () => null, wall: () => null, breakProps() {} };
    const raid = new RaiderInvasion('swarm1', origin, 0, 0, network, world, 42);
    // This encounter tests the response to the player's fire without allied fire drawing the swarm away.
    const alive = new Set(raid.units.map(({ bot }) => bot.id));
    const player = { id: 'player', position: origin, altitude: 2, player: true };
    const after = unit => unit.patrol.brain.target?.id === 'player';
    let crowded = 0, round = 0, most = 0;
    for (let i = 0; i < 2200; i++) {
      clock.now += 100;
      // quiet for the first ten seconds: nobody knows where the player is; then a burst every half second
      if (i === 100) assert.equal(raid.units.filter(after).length, 0);
      if (i >= 100 && i % 5 === 0) raid.noise(clock.now, player, 2000);
      raid.step(0.1, clock.now, network, world, player, [], id => alive.has(id));
      const pressing = raid.units.filter(unit => after(unit) && unit.patrol.mind === 'combat').length;
      if (pressing > 3) crowded++;
      most = Math.max(most, pressing);
      if (raid.units.some(unit => after(unit) && unit.patrol.mind === 'reposition')) round++;
    }
    assert.equal(most, 3);
    // (a moment's overlap as one steps back for another is all)
    assert.ok(crowded < 22, `${crowded} steps with more than three at the player`);
    assert.ok(round > 100, 'the others work round them meanwhile');
    const near = raid.units.filter(unit => metersBetween(unit.bot.position, origin) < 60).length;
    assert.ok(near >= 4, `${near} of the six have come to the shooting`);
  } finally { clock.restore(); }
});

test('a car set on the player chases them in sight, looks for them where it lost them, holds its fire meanwhile and goes back to the traffic', () => {
  const origin = [-8.8, 40.15];
  const { network, clock } = botTown(origin);
  try {
    const vehicle = { position: [...origin], heading: 0 };
    let blocked = false;
    const traffic = new SharedTraffic({ network, vehicle, layer: () => null, myId: () => null, others: () => [], driving: () => true,
      hitWalls: (from, to) => ({ position: to, stopped: false, slid: false }), sightBlocked: () => blocked,
      provoke: () => {} });
    traffic.spawnAt = Infinity;
    const car = cars.find(entry => entry.id === '01') ?? cars[0];
    const bot = createTrafficBot('me:t1', car.name, car, network, origin, 0, new Set(), 'explore', 11, { min: 150, max: 260 });
    // (down the street from the player, coming their way)
    bot.position = bot.controller.position = offsetPosition(origin, 0, -100);
    bot.heading = bot.controller.heading = 0;
    bot.route = [];
    traffic.driven = [{ bot, deadAt: 0 }];
    const run = seconds => { for (let i = 0; i < seconds * 30; i++) { clock.now += 1000 / 30; traffic.drive(1 / 30, clock.now); } };
    run(1);
    assert.equal(traffic.mayFire(bot.id), true, 'not after anybody: not ours to say');
    // shot at: it turns on the player and closes in
    const from = metersBetween(bot.position, origin);
    traffic.ourHit(bot.id);
    bot.mood = 'hunt'; bot.huntId = 'player';
    run(10);
    assert.ok(from > 60 && metersBetween(bot.position, origin) < 55, `it closes from ${from.toFixed(0)} m to ${metersBetween(bot.position, origin).toFixed(0)} m`);
    assert.equal(traffic.mayFire(bot.id), true);
    // the player gone round a corner and far away: it may not fire, comes to where it lost them, and gives the chase up
    blocked = true;
    vehicle.position = offsetPosition(origin, 900, 700);
    run(4);
    assert.equal(bot.mood, 'hunt');
    assert.equal(traffic.mayFire(bot.id), false);
    let nearest = Infinity;
    for (let i = 0; i < 60 && bot.mood === 'hunt'; i++) { run(1); nearest = Math.min(nearest, metersBetween(bot.position, origin)); }
    assert.equal(bot.mood, 'explore');
    assert.ok(nearest < 90, `it looks about where it lost them (${nearest.toFixed(0)} m)`);
    assert.ok(metersBetween(bot.position, vehicle.position) > 600, 'it does not know where they went');
    assert.equal(traffic.ranOff(bot.id), false);
  } finally { clock.restore(); }
});

// the enemies' characters: each fights its own way
function characterBot(id, origin, seed = 7) {
  return { id: `invasion-raider-${id}`, car: cars.find(entry => entry.id === id), position: origin, heading: 0, routeSeed: seed,
    controller: new VehicleController(origin, 0), route: [origin, offsetPosition(origin, 0, 110)], routeIndex: 1, mood: 'explore', repathAt: 1e12 };
}

test('a lizard works round to its prey\'s back before it bites, and is off again after', () => {
  const origin = [-8.8, 40.15];
  const bot = characterBot(LIZARD_ID, origin);
  const patrol = new CityPatrol(bot, 0, true);
  // sixty metres ahead of it, and looking straight at it
  const player = { id: 'player', position: offsetPosition(origin, 0, 60), altitude: 2, player: true, heading: Math.PI, speed: 0 };
  const threat = id => id === 'player' ? player : undefined;
  let now = 1000, bites = 0, front = 0, nearest = Infinity, gotAway = false;
  for (let i = 0; i < 40 * 30; i++) {
    now += 1000 / 30;
    const hit = patrol.step(1 / 30, now, { revision: 1 }, flatWorld, [], threat).hit;
    const from = eastNorth(player.position, bot.position), range = Math.hypot(from.east, from.north);
    const off = Math.atan2(from.east, from.north) - player.heading, round = Math.abs(Math.atan2(Math.sin(off), Math.cos(off)));
    if (hit === player) { bites++; if (round < 1.2) front++; }
    // (coming at them; having bitten, it runs on past)
    if (round < 0.9 && patrol.dart.mode === 'stalk') nearest = Math.min(nearest, range);
    if (bites && range > 35) gotAway = true;
  }
  assert.ok(bites > 0, 'it gets its bite in');
  assert.equal(front, 0, 'never from in front');
  assert.ok(nearest > 22, `it keeps wide of their nose (${nearest.toFixed(0)} m)`);
  assert.ok(gotAway, 'and is away again');
});

test('a T-rex roars, then charges dead straight: step aside and it thunders past; stand there and it runs you down', () => {
  const origin = [-8.8, 40.15];
  const bot = characterBot(DINO_ID, origin);
  const patrol = new CityPatrol(bot, 0, true);
  const player = { id: 'player', position: offsetPosition(origin, 0, 110), altitude: 2, player: true, heading: 0, speed: 0 };
  const threat = id => id === 'player' ? player : undefined;
  let now = 1000;
  const kinds = [];
  const step = () => { now += 1000 / 30; const out = patrol.step(1 / 30, now, { revision: 1 }, flatWorld, [], threat); const kind = patrol.pose.shot?.kind; if (kind && kinds.at(-1) !== kind) kinds.push(kind); return out; };
  const until = (done, seconds) => { for (let i = 0; i < seconds * 30; i++) { step(); if (done()) return true; } return false; };
  assert.ok(until(() => patrol.pose.shot?.kind === 'roar', 12), 'it roars');
  // roaring it stands where it is: the warning
  const stood = bot.position;
  for (let i = 0; i < 30; i++) step();
  assert.ok(metersBetween(stood, bot.position) < 1.5);
  // out of its way once it is running: it runs on past where they stood, and hits nobody
  assert.ok(until(() => metersBetween(stood, bot.position) > 3, 3), 'then it runs');
  const mark = player.position;
  player.position = offsetPosition(mark, 30, 0);
  let rammed = 0, closest = Infinity;
  for (let i = 0; i < 8 * 30; i++) { if (step().hit === player && patrol.pose.shot?.kind === 'ram') rammed++; closest = Math.min(closest, metersBetween(bot.position, mark)); }
  assert.equal(rammed, 0);
  assert.ok(closest < 6, `straight through where they stood (${closest.toFixed(1)} m off)`);
  // the next time they stand still
  assert.ok(until(() => patrol.pose.shot?.kind === 'roar' && kinds.filter(k => k === 'roar').length > 1, 40), 'it charges again');
  let hit = false;
  until(() => { if (patrol.pose.shot?.kind === 'ram') hit = true; return hit; }, 10);
  assert.ok(hit, 'run down');
  assert.equal(cityDamage(DINO_ID, 'ram') > cityDamage(DINO_ID), true);
  assert.equal(cityDamage(DINO_ID, 'roar'), 0);
});

test('a worm boss does not dig on under the water', () => {
  const origin = [-8.8, 40.15];
  const bot = characterBot(WORM_ID, origin);
  const patrol = new CityPatrol(bot, 0, true);
  const player = { id: 'player', position: offsetPosition(origin, 0, 300), altitude: 2, player: true, heading: 0, speed: 8 };
  const threat = id => id === 'player' ? player : undefined;
  const shore = 140;
  const world = { ...flatWorld, water: p => eastNorth(origin, p).north > shore };
  let now = 1000, under = false;
  for (let i = 0; i < 20 * 30; i++) {
    now += 1000 / 30;
    patrol.step(1 / 30, now, { revision: 1 }, world, [], threat);
    if (patrol.pose.worm?.under) under = true;
  }
  assert.ok(under, 'it bores down on land');
  assert.ok(eastNorth(origin, bot.position).north <= shore + 1, `it stops at the bank (${eastNorth(origin, bot.position).north.toFixed(0)} m)`);
});

test('a worm feels what drives, and not what stands still', () => {
  const origin = [-8.8, 40.15];
  const patrol = new CityPatrol(characterBot(WORM_ID, origin), 0, true);
  const player = { id: 'player', position: offsetPosition(origin, 120, -160), altitude: 2, player: true, heading: 0, speed: 0 };
  const threat = id => id === 'player' ? player : undefined;
  let now = 1000;
  const run = seconds => { for (let i = 0; i < seconds * 30; i++) { now += 1000 / 30; patrol.step(1 / 30, now, { revision: 1 }, flatWorld, [], threat); } };
  run(4);
  assert.equal(patrol.mind, 'patrol');
  player.speed = 14;
  run(1.5);
  assert.equal(patrol.mind, 'combat');
});

test('city raiders and the army fire the rest of their arsenal', () => {
  const origin = [-8.8, 40.15];
  const kinds = (id, ally, range, seconds = 12) => {
    const patrol = new CityPatrol(characterBot(id, origin), 0, !ally, undefined, ally ? { hunt: 400, reach: 300, standoff: 80, fireMs: 400 } : null);
    const player = { id: 'player', position: offsetPosition(origin, 0, range), altitude: 2, player: true, heading: 0, speed: 8 };
    const seen = new Set();
    let now = 1000;
    for (let i = 0; i < seconds * 30; i++) {
      now += 1000 / 30;
      patrol.step(1 / 30, now, { revision: 1 }, flatWorld, ally ? [player] : [], ally ? () => undefined : id => id === 'player' ? player : undefined);
      if (patrol.pose.shot) seen.add(patrol.pose.shot.kind ?? 'primary');
    }
    return seen;
  };
  assert.ok(kinds(DINO_ID, false, 120).has('rocket'), 'the T-rex fires its pods');
  assert.ok(kinds(MECH_ID, true, 110).has('rocket'), 'a mech of the army launches');
  assert.ok(kinds(TANK_ID, true, 110).has('rocket'), 'a tank of the army launches');
  const tank = kinds(BATTLE_TANK_ID, true, 90, 8);
  assert.ok(tank.has('mg') && tank.has('primary'), 'the battle tank uses the cannon and the roof gun');
  const dragon = kinds(DRAGON_ID, false, 8 * DRAGON_SCALE, 6);
  assert.ok(dragon.has('bite') && dragon.has('tail'), 'the dragon bites and strikes with its tail');
  const air = new CityPatrol(characterBot(DRAGON_ID, origin, 3), 0, true);
  air.flight = { from: origin, to: offsetPosition(origin, 0, 200), start: 1000, ms: 8000, ground0: 0, ground1: 0, top: 40 };
  const player = { id: 'player', position: offsetPosition(origin, 0, 80), altitude: 2, player: true };
  let now = 2000;
  let balls = 0;
  for (let i = 0; i < 4 * 30; i++) {
    now += 1000 / 30;
    air.step(1 / 30, now, { revision: 1 }, flatWorld, [], () => player);
    if (air.pose.shot?.kind === 'fireball') balls++;
  }
  assert.ok(balls > 0, 'from the air it spits fireballs');
  assert.equal(cityDamage(DRAGON_ID, 'tail') > cityDamage(DRAGON_ID), true);
  assert.equal(cityDamage(WORM_ID, 'slam') > cityDamage(WORM_ID), true);
});

test('a spider throws its web over a car on the move: no harm, the car is held', () => {
  const origin = [-8.8, 40.15];
  const patrol = new CityPatrol(characterBot(SPIDER_ID, origin), 0, true);
  const player = { id: 'player', position: offsetPosition(origin, 0, 40), altitude: 2, player: true, heading: 0, speed: 12 };
  const threat = id => id === 'player' ? player : undefined;
  let now = 1000, webs = 0, last = 0;
  for (let i = 0; i < 12 * 30; i++) {
    now += 1000 / 30;
    patrol.step(1 / 30, now, { revision: 1 }, flatWorld, [], threat);
    const shot = patrol.pose.shot;
    if (shot?.kind === 'web' && shot.seq !== last) { webs++; last = shot.seq; }
  }
  assert.ok(webs >= 1 && webs <= 2, `now and then, not every shot (${webs})`);
  assert.equal(cityDamage(SPIDER_ID, 'web'), 0);
});

test('a tank with a house between it and its enemy goes to a corner it can fire from', () => {
  const origin = [-8.8, 40.15];
  // a house 60 m wide and 20 m deep, thirty metres north of the tank
  const inHouse = p => { const d = eastNorth(origin, p); return Math.abs(d.east) < 30 && d.north > 30 && d.north < 50; };
  const world = { ground: () => 0, roof: p => inHouse(p) ? 20 : null, breakProps() {},
    wall: (a, b) => { for (let i = 1; i < 40; i++) { const t = i / 40, p = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]; if (inHouse(p)) return { point: p, altitude: 2, normal: [0, 1, 0] }; } return null; } };
  const bot = { ...characterBot(BATTLE_TANK_ID, origin), id: 'army-1' };
  const patrol = new CityPatrol(bot, 0, false, undefined, { hunt: 400, reach: 150, standoff: 60, fireMs: 650 });
  const foe = { id: 'foe', position: offsetPosition(origin, 0, 80), altitude: 2 };
  let now = 1000, hits = 0;
  assert.ok(world.wall(bot.position, foe.position));
  for (let i = 0; i < 40 * 30 && !hits; i++) {
    now += 1000 / 30;
    if (patrol.step(1 / 30, now, { revision: 1 }, world, [foe], () => undefined).hit === foe) hits++;
  }
  assert.ok(hits > 0, 'it gets its shot');
  assert.ok(!world.wall(bot.position, foe.position), 'from a place with a clear line');
  assert.ok(metersBetween(bot.position, origin) > 15, 'which it went to');
});

test('the invaders\' saucer goes up out of the way when shot at, and throws a car it has in its beam', async () => {
  const { TractorBeam } = await import('../src/game/TractorBeam.ts');
  const origin = [-8.8, 40.15];
  const flight = new InvasionFlight(origin, 0, () => 0, 0, () => 0.5);
  for (let i = 0; i < 300; i++) flight.update(1 / 30, () => 0, false);
  const calm = flight.pose.altitude;
  flight.update(1 / 30, () => 0, true, null, 0.9);
  assert.ok(flight.angry);
  for (let i = 0; i < 240; i++) flight.update(1 / 30, () => 0, false, null, 0.9);
  assert.ok(flight.pose.altitude > calm + 30, `up by ${(flight.pose.altitude - calm).toFixed(0)} m`);

  const bot = { id: 'traffic-1', car: cars[0], position: [...origin], heading: 0, controller: { position: origin, heading: 0, speed: 0 }, route: [], routeIndex: 0 };
  const crashes = [];
  const host = { vehicle: { position: origin }, altitude: 0, trafficBots: [bot], map: { groundAt: () => 0 }, combatLayer: null, say() {},
    sharedTraffic: { holdable: () => [], hold() {}, place() {}, drop() {} }, refreshTargets() {} };
  const beam = new TractorBeam(host, { source: () => ({ position: origin, altitude: 70 }), reach: 26, taken() {}, crashed: (id, at) => crashes.push({ id, at }) });
  assert.equal(beam.throwAt(origin, 0), false, 'nothing in the beam to throw');
  beam.update(0, 1 / 30, true);
  assert.equal(beam.holding, bot.id);
  while ((beam.lifted ?? 1) < 0.6) beam.update(0, 1 / 30, true);
  const target = offsetPosition(origin, 90, 40);
  assert.ok(beam.throwAt(target, 0));
  assert.equal(beam.lifted, null);
  for (let i = 0; i < 400 && beam.holding; i++) beam.update(0, 1 / 30, true);
  assert.equal(crashes.length, 1);
  assert.equal(crashes[0].id, bot.id);
  assert.ok(metersBetween(crashes[0].at, target) < 6, `it comes down where it was thrown (${metersBetween(crashes[0].at, target).toFixed(1)} m off)`);
});

test('a ray into a house still hits it with the box pre-check, and a box miss is a miss', async () => {
  const { buildTile, ROOF_STRIDE } = await import('../src/world3d/tiles/buildTile.ts');
  const { segmentInBox } = await import('../src/world3d/map/WorldTiles.ts');
  const { insideFootprint } = await import('../src/world3d/map/footprintQuery.ts');
  // the slab test against sampling the segment
  let seed = 11;
  const random = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296);
  for (let k = 0; k < 4000; k++) {
    const [ax, az, bx, bz] = [random() * 40 - 20, random() * 40 - 20, random() * 40 - 20, random() * 40 - 20];
    const sampled = Array.from({ length: 2001 }, (_, i) => i / 2000).some((t) => {
      const x = ax + (bx - ax) * t, z = az + (bz - az) * t;
      return x >= -5 && x <= 5 && z >= -3 && z <= 3;
    });
    if (sampled) assert.equal(segmentInBox(ax, az, bx, bz, [-5, -3, 5, 3]) !== null, true, `${ax},${az} → ${bx},${bz}`);
  }
  assert.equal(segmentInBox(-10, 10, 10, 10, [-5, -3, 5, 3]) !== null, false);
  assert.equal(segmentInBox(-5, 9, -5, 3, [-5, -3, 5, 3]) !== null, true);
  assert.equal(segmentInBox(-6, 9, -6, -9, [-5, -3, 5, 3]) !== null, false);
  assert.equal(segmentInBox(5, -3, 5, -3, [-5, -3, 5, 3]) !== null, true);
  assert.equal(segmentInBox(9, 3, -5, 3, [-5, -3, 5, 3]) !== null, true);
  // real houses: aim from 40 m off at a point inside each, a metre over its foot
  const pbf = readFileSync(new URL('./fixtures/coimbra-14-7808-6190.pbf', import.meta.url));
  const tile = { z: 14, x: 7808, y: 6190 };
  const data = buildTile(pbf, tile, { chunks: 4, windows: false, detailed: { region: 'Portugal' } });
  const world = Object.assign(Object.create(WorldTiles.prototype), {
    tiles: new Map([['t', { data: { buildings: data } }]]), footprintQuery: 0,
    landmarkGrounds: new Map(), groundAt: () => 0,
  });
  const f = data.footprints, [cx, cy] = data.corner;
  const at = (x, z) => [lngFromMercator(cx + x), latFromMercator(cy - z)];
  let aimed = 0, hit = 0;
  for (let b = 0; b < f.buildingStart.length - 1 && aimed < 150; b += 7) {
    if (f.heights[b] < 3 || (f.bases?.[b] ?? 0) > 0.3) continue;
    const i = b * 4;
    const x = (f.bounds[i] + f.bounds[i + 2]) / 2, z = (f.bounds[i + 1] + f.bounds[i + 3]) / 2;
    if (!insideFootprint(f, b, x, z)) continue;
    aimed++;
    const foot = f.roofs[b * ROOF_STRIDE + 7] + 1;
    const r = 40 / data.metersScale;
    const result = world.raycastBuildings(at(x + r, z + r * 0.3), foot, at(x, z), foot, 1);
    if (result) hit++;
  }
  assert.ok(aimed > 50, 'enough houses were aimed at');
  assert.equal(hit, aimed, 'every ray into a house found a wall on its way');
});

test('a slow burst while loading does not keep the haze near for a frame of 20-22 ms', () => {
  const resolution = new FlightResolution();
  let now = 0;
  const frames = (count, interval) => {
    for (let i = 0; i < count; i++) resolution.update(now += interval, true);
    return resolution.current;
  };
  frames(60, 16);
  assert.equal(frames(200, 60).haze, 0.2, 'the load took it to the bottom');
  assert.equal(frames(400, 21).haze, 1, 'a 21 ms frame brings the haze back');
  assert.equal(resolution.current.multisample, false, 'but not the multisampling a 21 ms frame cannot afford');
});

test('covered boot turns wait for GPU completion without blocking a frame', () => {
  let ready = false, created = 0, freed = 0;
  const gl = {
    TIMEOUT_EXPIRED: 1, fenceSync() { created++; return {}; }, flush() {},
    clientWaitSync(_sync, flags, timeout) {
      assert.equal(flags, 0);
      assert.equal(timeout, 0);
      return ready ? 2 : 1;
    },
    deleteSync() { freed++; },
  };
  const map = Object.assign(Object.create(ThreeMap.prototype), { renderer: { getContext: () => gl } });
  assert.equal(map.bootDrawReady(), false);
  assert.equal(map.bootDrawReady(), false);
  assert.equal(created, 1);
  ready = true;
  assert.equal(map.bootDrawReady(), true);
  assert.equal(freed, 1);
  assert.equal(map.bootFence, null);
});

test('map and flight coverage wait for base buffers but keep a visible lite replacement', () => {
  const eye = [-8.42, 40.2];
  const wanted = tilesAround(eye, 5000, 14);
  const gap = wanted.find(t => t.distance > 1800);
  const ground = new THREE.Mesh();
  ground.renderOrder = -4;
  ground.layers.mask = 0;
  const tiles = new Map(wanted.map(t => [t.key, { base: 0, baseMeshes: [] }]));
  const live = tiles.get(gap.key);
  live.baseMeshes.push(ground);
  const world = Object.assign(Object.create(WorldTiles.prototype), { streamPlan: { wanted }, tiles });
  assert.equal(world.baseReady(gap), false);
  assert.equal(world.flightCoverage(eye, 5000), gap.distance);
  ground.layers.mask = 1;
  assert.equal(world.flightCoverage(eye, 5000), 5000);
  tiles.set(gap.key, { base: 2, retire: live });
  assert.equal(world.baseReady(gap), true);
  tiles.delete(gap.key);
  assert.equal(world.baseReady(gap), false);
});

test('world feed indexes large road sets in bounded slices without dropping features', async () => {
  const { WorldFeed } = await import('../src/game/world/WorldFeed.ts');
  const roads = Array.from({ length: 2345 }, (_, id) => ({ id }));
  const rail = [], traffic = [];
  const feed = new WorldFeed({
    rails: { addFeatures(batch) { rail.push(...batch); } },
    trafficNetwork: { addFeatures(batch) { traffic.push(...batch); } },
  });
  let before = 0;
  for (const step of feed.indexRoads(roads)) {
    assert.equal(step, null);
    assert.ok(rail.length - before <= 96);
    assert.equal(rail.length, traffic.length);
    before = rail.length;
  }
  assert.deepEqual(rail, roads);
  assert.deepEqual(traffic, roads);
});

test('a tile evicted between reads leaves no partial data and can be ingested once on return', async () => {
  const { WorldFeed } = await import('../src/game/world/WorldFeed.ts');
  const key = '14/7808/6190';
  let resident = true;
  const rails = [], traffic = [], stations = [];
  const game = {
    map: { world: {
      hasTile: () => resident,
      featuresOf: (_, layer) => [layer],
    } },
    cachedWater: [], cachedRoads: [], cachedLanduse: [],
    rails: { addFeatures(batch) { rails.push(...batch); } },
    trafficNetwork: { addFeatures(batch) { traffic.push(...batch); } },
    places: { *collectStationsSteps(batch) { stations.push(...batch); yield null; } },
  };
  const feed = new WorldFeed(game);
  const partial = feed.absorbTile(key);
  assert.equal(partial.next().done, false);
  resident = false;
  for (const _ of partial) { /* finish the interrupted read */ }
  const caches = [game.cachedWater, game.cachedRoads, game.cachedLanduse, rails, traffic, stations];
  assert.deepEqual(caches, [[], [], [], [], [], []]);
  resident = true;
  Array.from(feed.absorbTile(key));
  Array.from(feed.absorbTile(key));
  assert.deepEqual(caches, [['water'], ['transportation'], ['landuse'], ['transportation'], ['transportation'], ['poi']]);
});

test('a relocated start keeps the map still until ready or the active wait expires', () => {
  const prior = globalThis.document;
  globalThis.document = { hidden: false };
  try {
    for (const timeout of [false, true]) {
      const position = [-8.42, 40.2];
      let ready = false, moves = 0, cleared = 0;
      const game = Object.assign(Object.create(GameEngine.prototype), {
        driving: true, paused: false, approachWait: 100, approachMs: 2200, approachElapsed: 0,
        trafficNetwork: { beginFrame() {} }, sideAskedAt: position, sharedTraffic: { settled: true }, combat: { syncExtraTargets() {} },
        approachFrom: { center: position, zoom: 15, pitch: 0, bearing: 0, elevation: 70 },
        distance: cameraConfig.distance, pitch: cameraConfig.pitch, orbit: 0,
        renderVehicle: { position, reset() {} }, vehicle: { position, heading: 0 },
        car: { id: DINO_ID }, altitude: 0,
        onApproach(active, loading) { assert.ok(active && !loading); },
        map: {
          areTilesLoadedAround() { return ready; },
          setStreamDestination(at) { assert.equal(at, null); cleared++; },
          jumpTo() { moves++; }, setFocusCar() {}, setStreamCalm() {}, setScreenStream() {},
        },
      });
      game.updateApproach(0.016);
      assert.equal(moves, 0);
      assert.equal(game.approachElapsed, 0);
      ready = !timeout;
      game.updateApproach(timeout ? 0.1 : 0.016);
      assert.equal(cleared, 1);
      assert.equal(moves, 1);
    }
  } finally {
    if (prior === undefined) delete globalThis.document;
    else globalThis.document = prior;
  }
});

for (const id of [HUNTER_ID, POLICE_COPTER_ID]) test(`helicopter ${id} spins up for a second, flies at 450 km/h, banks, brakes and lands`, () => {
  const car = cars.find(entry => entry.id === id);
  assert.equal(Math.round(car.maxSpeed * 3.6), 450);
  const said = [];
  const engine = Object.assign(Object.create(GameEngine.prototype), {
    car, vehicle: new VehicleController([0, 0], 0), altitude: 0, driving: true,
    keys: new Set(), fuel: { empty: false }, hauler: {}, nitro: new Nitro(), combat: { dying: false },
    ground: { wheelTargets: { ready: true } }, saucer: new Saucer(),
    audio: { robotLine: (voice, line) => said.push([voice, line]) },
    map: { groundAt: () => 0, waterLevelAt: () => null, world: { roofAt: () => null, roofSupportAt: () => null }, setFlightStream() {} },
    collisions: { blocked: () => false }, modelPitch: 0, modelRoll: 0,
  });
  engine.resetHunter(false);
  const step = (frames, ...keys) => {
    for (let frame = 0; frame < frames; frame++) engine.stepHover(1 / 60, new Set(keys));
  };
  // Space on the ground: a second of the rotors winding up, "systems activated", only then off the ground
  step(50, 'Space');
  assert.equal(engine.altitude, 0);
  assert.equal(engine.flightReadout(), null);
  assert.deepEqual(said, id === HUNTER_ID ? [['hunter', 'online']] : []);
  assert.ok(engine.hunterMotion().rotor > 0.8 && engine.hunterMotion().rotor < 1);
  step(90, 'Space');
  assert.ok(engine.altitude > 5, `${engine.altitude}`);
  assert.equal(engine.flightReadout().height, engine.altitude);
  assert.ok(engine.flightReadout().verticalSpeed > 0);
  step(240, 'Space');
  assert.equal(engine.hunterMotion().legs, 0);
  // W: it gathers speed, not at once, the nose going down (the model's pitch is nose up +)
  step(60, 'KeyW');
  assert.ok(engine.vehicle.speed > 10 && engine.vehicle.speed < 30, `${engine.vehicle.speed}`);
  assert.ok(engine.modelPitch < -0.05);
  step(60 * 14, 'KeyW');
  assert.ok(engine.vehicle.speed > car.maxSpeed * 0.97 && engine.vehicle.speed <= car.maxSpeed + 1e-6, `${engine.vehicle.speed}`);
  // S: braked hard, the nose comes up
  step(30, 'KeyS');
  assert.ok(engine.modelPitch > 0.02, `${engine.modelPitch}`);
  step(240, 'KeyS');
  assert.ok(engine.vehicle.speed <= 0.01, `${engine.vehicle.speed}`);
  // banked into a turn: D puts the right side down
  step(30, 'KeyW', 'KeyD');
  assert.ok(engine.modelRoll > 0.05);
  // Shift down to the ground: it sets down, its legs come out again
  step(60 * 20, 'ShiftLeft');
  assert.equal(engine.altitude, 0);
  assert.equal(engine.flightReadout(), null);
  assert.equal(engine.ground.airborne, false);
  step(60);
  assert.equal(engine.hunterMotion().legs, 1);
  assert.ok(engine.hunterMotion().rotor < 1);
});
