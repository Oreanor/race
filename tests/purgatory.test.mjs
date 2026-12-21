import './register-game.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';

const { buildTile, transferables } = await import('../src/world3d/tiles/buildTile.ts');
const { DamagedTile, Destruction, wallDistance, StreetDamage } = await import('../src/world3d/map/destruction.ts');
const { FallingPanels } = await import('../src/rendering/effects/FallingPanels.ts');
const { GameEngine } = await import('../src/game/GameEngine.ts');
const { Missions } = await import('../src/game/events/Missions.ts');
const { RaiderInvasion } = await import('../src/game/events/RaiderInvasion.ts');
const { DRAGON_ID } = await import('../src/game/mech/MechSpec.ts');
const { offsetPosition } = await import('../src/game/VehicleController.ts');
const { TrafficRoadNetwork } = await import('../src/game/TrafficBots.ts');
const { PurgatoryChase, PurgatoryRun } = await import('../src/game/events/PurgatoryChase.ts');
const { DragonFlight } = await import('../src/game/mech/DragonFlight.ts');
const { VehicleController } = await import('../src/game/VehicleController.ts');
const { WorldTiles } = await import('../src/world3d/map/WorldTiles.ts');
const { buildRoadSurface } = await import('../src/world3d/tiles/roadSurface.ts');
const { lngFromMercator, latFromMercator } = await import('../src/world3d/mercator.ts');

function block(height) {
  const tile = { z: 14, x: 8192, y: 8192 };
  const at = [lngFromMercator(100), latFromMercator(-100)];
  const positions = Float32Array.from([90,0,90, 90,height,90, 110,height,90, 110,0,90]);
  const buildings = { tile, corner:[0,0], metersScale:1, accents:{},
    chunks: [{ positions, buildingRuns: Uint32Array.of(0,4) }],
    footprints: {
      coords: [90,90, 110,90, 110,110, 90,110], bounds:[90,90,110,110], buildingStart:[0,1], ringStart:[0,4],
      heights:[height], bases:[0], roofs:[height,height,0,0,0,0,0,0],
    },
  };
  const data = { ...buildings, buildings, dem:true, bridges:[{}],
    ground:{ driveHeights:new Float32Array(4), heights:new Float32Array(4), waterAreas:[] },
    roadSurface:buildRoadSurface(Float32Array.of(60,12,60, 200,12,60, 60,12,200), 0) };
  const live = { tile, key:'test', data, buildings:[], group:new THREE.Group(), props:new Map(), disposables:[] };
  const destruction = new Destruction(() => {});
  const world = Object.assign(Object.create(WorldTiles.prototype), {
    tiles:new Map([[live.key, live]]), options:{grid:1}, uniforms:{uExag:{value:1}}, footprintQuery:0,
    destruction, rubbleMat:new THREE.MeshBasicMaterial(), liveAt:()=>live, landmarkTopAt:()=>null, onShape(){},
  });
  const hit = (kind, bottom, top) => {
    destruction.hit({at, altitude:(bottom+top)/2, radius:12, power:1, arrival:0, contact:{kind, bottom, top}});
    world.updateDestruction(0);
  };
  return {at, world, hit, positions, destruction, roof:()=>world.roofAt(...at,1)};
}

test('a fly-through shears the tower at the belly, then the tail can shear lower and the ram can level it', () => {
  const {world, destruction, positions, at, roof, hit} = block(165);
  const player = new PurgatoryRun('test', {});
  const vehicle = {position: offsetPosition(at,0,-34), heading:0, speed:100};
  player.ram(destruction,vehicle,180,true,0);
  world.updateDestruction(0);
  assert.equal(roof(),165, 'a clean overflight misses');
  player.ram(destruction,vehicle,95,true,0);
  world.updateDestruction(0);
  assert.equal(roof(),94);
  assert.ok(positions[4] > 85 && positions[4] < 94, 'lower facade survives');
  assert.equal(destruction.collapses[0].floor,94);
  assert.equal(destruction.ruins,0);
  hit('tail',60,90);
  assert.equal(roof(),59);
  hit('tail',80,110);
  assert.equal(roof(),59, 'a higher sweep cannot rebuild the tower');
  player.ram(destruction,vehicle,0,false,0);
  world.updateDestruction(0);
  assert.ok(roof() < 3);
  assert.equal(destruction.ruins,1);
  assert.ok(positions.every(x=>x===0));
});

test('only Purgatory permits flying into towers and the climb key still works', () => {
  const fly = (purgatory, keys) => {
    const game = { altitude:90, purgatory, dragonFlight:new DragonFlight(), vehicle:new VehicleController([1,1],0),
      map:{ viewSize:()=>({height:720}), groundAt:()=>0, world:{roofAt:()=>180}, exaggeration:1 } };
    game.dragonFlight.airborne = true;
    for (let i=0; i<60; i++) GameEngine.prototype.stepDragonFlight.call(game,1/60,new Set(keys));
    return game.altitude;
  };
  assert.equal(fly({}, ['KeyW']),90);
  assert.ok(fly(null, ['KeyW'])>110);
  assert.ok(fly({}, ['Space'])>110);
});

test('a low house fits under the chest and is crushed when the paw touches its roof', () => {
  const {world, destruction, at, hit, roof} = block(9);
  const player = new PurgatoryRun('test', {});
  player.ram(destruction,{position:offsetPosition(at,0,-34), heading:0, speed:8},0,false,0);
  world.updateDestruction(0);
  assert.equal(roof(),9);
  hit('foot',11,30);
  assert.equal(roof(),9);
  hit('foot',5,24);
  assert.ok(roof()<3);
  assert.equal(destruction.ruins,1);
});

test('a low tail sweep takes out a house and its bridge deck, including cached driving height', () => {
  const {world, at, hit, roof} = block(10);
  assert.equal(world.groundAt(...at,12),12);
  assert.equal(world.isDeckAt(...at,12),true);
  hit('tail',0,24);
  assert.ok(roof()<3);
  assert.ok(world.groundAt(...at,12)<1);
  assert.equal(world.isDeckAt(...at,12),false);
});

test('a hole through the road and deck widens under sustained fire and stops at the tile boundary', () => {
  const street = new StreetDamage(1024);
  const impact = { x: 2, z: 62, radius: 19, power: 0.32 };
  street.stamp(impact);
  assert.equal(street.broken(2, 62), false);
  street.stamp(impact);
  assert.equal(street.broken(2, 62), true);
  assert.equal(street.broken(30, 62), false);
  assert.equal(street.broken(1023, 60), false);
  const next = new StreetDamage(1024);
  next.stamp({ ...impact, x: 1026, power: 1 });
  assert.equal(next.broken(1023, 62), true);
  street.texture.dispose();
  next.texture.dispose();
});

test('the Coimbra batch loses only the hit footprint across all skins, even on a reload', () => {
  const bytes = readFileSync(new URL('./fixtures/coimbra-14-7808-6190.pbf', import.meta.url));
  const tile = buildTile(bytes, { z: 14, x: 7808, y: 6190 }, { chunks: 4, detailed: { region: 'PT' }, facadeSkin: 1 });
  const clean = structuredClone(tile);
  const f = tile.footprints;
  const packed = transferables(tile);
  for (const chunk of tile.chunks) {
    assert.ok(packed.includes(chunk.buildingRuns.buffer));
    assert.equal(chunk.buildingRuns.at(-1), chunk.positions.length / 3);
    for (let i = 0; i < chunk.buildingRuns.length; i += 2) {
      assert.ok(chunk.buildingRuns[i] < f.heights.length);
      assert.ok(chunk.buildingRuns[i + 1] > (chunk.buildingRuns[i - 1] ?? 0));
    }
  }
  const saved = new Destruction(() => {}).data('14/7808/6190');
  const group = new THREE.Group(), material = new THREE.MeshBasicMaterial();
  const damage = new DamagedTile(tile, saved, group, [], material);
  const b = f.heights.findIndex(h => h > 8), ring = f.buildingStart[b], first = f.ringStart[ring] * 2;
  const x = f.coords[first], z = f.coords[first + 1], height = f.heights[b];
  assert.ok(b >= 0);
  assert.equal(wallDistance(f, b, x, z), 0);
  assert.equal(damage.burn(b, x, z, height + 40, 0, 12, 4), null, 'a distant airburst misses');
  assert.equal(damage.burn(b, x, z, 2, 0, 12, 0.4).full, false);
  assert.ok(f.heights[b] < height && f.heights[b] > 3);
  const drawn = group.children[0].geometry.drawRange.count;
  assert.ok(drawn > 6);
  assert.equal(damage.burn(b, x, z, 2, 0, 12, 1).full, true);
  assert.equal(damage.burn(b, x, z, 2, 0, 12, 1), null);
  assert.ok(f.heights[b] < 3);
  assert.equal(group.children.length, 1);
  assert.equal(group.children[0].geometry.drawRange.count, drawn);
  for (const [j, chunk] of tile.chunks.entries()) {
    const runs = chunk.buildingRuns;
    for (let i = 0; i < runs.length; i += 2) {
      const lo = (runs[i - 1] ?? 0) * 3, hi = runs[i + 1] * 3;
      const vertices = chunk.positions.subarray(lo, hi);
      if (runs[i] === b) assert.ok(vertices.every(x => x === 0));
      else assert.deepEqual(vertices, clean.chunks[j].positions.subarray(lo, hi));
    }
  }
  assert.equal(clean.footprints.heights[b], height);
  const reload = new DamagedTile(clean, saved, new THREE.Group(), [], material);
  assert.equal(clean.footprints.heights[b], f.heights[b]);
  damage.dispose(); reload.dispose(); material.dispose();
});

test('ten slabs fall per collapse with a fixed global cap, hit the ground and expire', () => {
  const scene = new THREE.Scene(), panels = new FallingPanels(scene);
  const event = { at: [1, 1], floor: 2, height: 24, width: 16, yaw: 0.5, full: true };
  let landings = 0;
  const step = () => panels.update(0.05, 0, [1, 1], 0, 2, () => 2, { footDustCloud() { landings++; } });
  panels.shed(event);
  for (let i = 0; i < 6; i++) step();
  assert.equal(panels.mesh.count, 10);
  const y = panels.mesh.instanceMatrix.array[13];
  for (let i = 0; i < 20; i++) step();
  assert.ok(panels.mesh.instanceMatrix.array[13] < y - 4);
  for (let i = 0; i < 50; i++) panels.shed(event);
  for (let i = 0; i < 6; i++) step();
  assert.equal(panels.mesh.count, 60);
  assert.equal(scene.children.length, 1);
  for (let i = 0; i < 130; i++) step();
  assert.ok(landings > 0);
  assert.equal(panels.mesh.count, 0);
  panels.dispose();
  assert.equal(scene.children.length, 0);
});

test('returning before the mission tile loads does not reopen the offer until the player leaves and returns', () => {
  const position = [1,1];
  const game = { driving:true, mode:'roam', vehicle:{position}, car:{id:DRAGON_ID}, isFighter:()=>false, crime:{},
    wanted:{update(){}}, jobs:{updateFire(){},updateImpound(){},updateTaxi(){},updateAmbulance(){},updateBus(){}},
    onEventOffer(){} };
  const board = new Missions(game);
  board.onMission = () => false;
  const start = {id:'local:purgatory:14/7808/6190:4',kind:'purgatory',position};
  board.skipStart(start.id);
  board.updateEvents();
  board.missions = [start];
  board.updateEvents();
  assert.ok(!game.eventOffer);
  game.vehicle.position = offsetPosition(position,30,0);
  board.updateEvents();
  game.vehicle.position = position;
  board.updateEvents();
  assert.equal(game.eventOffer,'purgatory');
});

test('solo start never claims a job or saves the wreck. Death is a single result without a fine', () => {
  const position = [1, 1], save = { money: 120, hpRatio: 0.75, position };
  const calls = [];
  const game = {
    car: {id: DRAGON_ID}, vehicle: { position, heading: 0 }, driving: true, mode: 'roam', eventOffer: 'purgatory',
    isDragon: () => true, isFighter: () => false, isMech: () => false, fighterAirborne: () => false, carShoots: () => true,
    snapshot: () => save, beginPurgatory: GameEngine.prototype.beginPurgatory, beginCombatQuiet() {},
    combatLayer: {setTargets() {}}, map: {groundAt: () => 0, world: {beginDestruction() {calls.push('damage');}}},
    players: { id: () => 'online', goOffline: () => calls.push('offline'), claimMission: () => assert.fail() },
    sharedTraffic: {goOffline() {}}, onEventOffer() {}, audio: {fightMusic() {}}, playerMaxHp: 32000,
    playerMoney: 120, onEventResult: r => calls.push(r.kind), crime: {}, jobs: {fire:{}, taxi:{}, ambulance:{}, busTour:{}}, wanted: {},
  };
  const board = game.board = new Missions(game);
  board.hideEventBeacons = () => {};
  const id = 'local:purgatory:14/7808/6190:4';
  board.missions = [{id, kind:'purgatory', position}];
  board.activeMissionId = id;
  board.acceptEvent();
  assert.deepEqual(calls, ['offline', 'damage']);
  assert.equal(board.savedTaken(), undefined);
  assert.equal(board.canChangeVehicle('01'), false);
  assert.deepEqual(board.sharedUnits(), []);
  assert.equal(game.mode, 'arena');
  game.playerHp = 0;
  game.purgatory.seconds = 78.9;
  assert.equal(game.purgatory.time, '01:18');
  assert.equal(GameEngine.prototype.snapshot.call(game, {}), save);
  board.failMission(); board.endPurgatory();
  assert.deepEqual(calls, ['offline', 'damage', 'purgatory']);
  assert.equal(game.playerMoney, 120);
});

test('the force pursues the player from the street network and replaces units left behind', () => {
  const origin = [1, 1], road = new TrafficRoadNetwork();
  const world = { ground: () => 0, wall: () => null, roof: () => null, water: () => false, breakProps() {} };
  const player = {id:'player', player:true, position:origin, heading:0, speed:0, altitude:17};
  road.randomAway = (p, _taken, _min, _max, seed) => ({position:offsetPosition(p, 0, seed % 2 ? 200 : -200),heading:0});
  const raid = new RaiderInvasion('purgatory', origin, 0, 0, road, world, 0);
  let attacks = 0;
  const step = now => {
    const {actions} = raid.step(1/30, now, road, world, player, [], () => true);
    for (const {hit, damage} of actions) if (hit?.player && damage > 0) attacks++;
  };
  for (let t = 0; t < 9000; t += 100) step(t);
  assert.ok(raid.army.length >= 4 && raid.army.length <= 6);
  assert.equal(raid.jets.length, 2);
  assert.ok(attacks > 0);
  const first = new Set(raid.army.map(unit => unit.bot.id));
  player.position = offsetPosition(origin, 2400, 0);
  step(12000);
  assert.ok(raid.army.length && raid.army.every(unit => !first.has(unit.bot.id)));
  assert.equal(raid.units.length, 0);
});

test('the police arrive from streets, hunt independently and replace a lost patrol', () => {
  const chase = new PurgatoryChase(), trafficNetwork = new TrafficRoadNetwork();
  trafficNetwork.randomAway = p => ({position:offsetPosition(p,180,0),heading:0});
  const game = { vehicle:{position:[1,1],heading:0}, trafficNetwork, trafficBots:[],
    map:{groundAt:()=>0,world:{roofAt:()=>null}}, combat:{hunterGuns:new Map()}, botDriver:{forget(){}},
    combatLayer:{isTargetAlive:id=>id!=='police-1'} };
  for (let t=0;t<7000;t+=250) chase.update(game,t);
  assert.equal(game.trafficBots.length,3);
  assert.ok(game.trafficBots.every(b=>b.mood==='hunt' && b.id.startsWith('police-') && b.id!=='police-1'));
});
