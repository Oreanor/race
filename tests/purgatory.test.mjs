import './register-game.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';

const { buildTile } = await import('../src/world3d/tiles/buildTile.ts');
const { houseTransferables, packHouses, packVertices, plainVertices, unpackHouses } = await import('../src/world3d/tiles/housePack.ts');
const { houseGeometry, houseVertices } = await import('../src/world3d/map/houseGeometry.ts');
const { DamagedTile, Destruction, wallDistance, StreetDamage, keyFor } = await import('../src/world3d/map/destruction.ts');
const { WindowFires } = await import('../src/rendering/WindowFires.ts');
const { FallingPanels } = await import('../src/rendering/effects/FallingPanels.ts');
const { FallingStoreys } = await import('../src/world3d/map/FallingStoreys.ts');
const { CrumblingWalls } = await import('../src/world3d/map/CrumblingWalls.ts');
const { GameEngine } = await import('../src/game/GameEngine.ts');
const { BuildingCollisions } = await import('../src/game/BuildingCollisions.ts');
const { Missions } = await import('../src/game/events/Missions.ts');
const { RaiderInvasion, DRAGON_PRIZE } = await import('../src/game/events/RaiderInvasion.ts');
const { DRAGON_ID } = await import('../src/game/mech/MechSpec.ts');
const { STORY_BEAST_IDS, cars } = await import('../src/config/vehicle.config.ts');
const { offsetPosition } = await import('../src/game/VehicleController.ts');
const { TrafficRoadNetwork } = await import('../src/game/TrafficBots.ts');
const { PurgatoryChase, PurgatoryRun } = await import('../src/game/events/PurgatoryChase.ts');
const { DragonFlight } = await import('../src/game/mech/DragonFlight.ts');
const { VehicleController } = await import('../src/game/VehicleController.ts');
const { WorldTiles } = await import('../src/world3d/map/WorldTiles.ts');
const { buildRoadSurface } = await import('../src/world3d/tiles/roadSurface.ts');
const { lngFromMercator, latFromMercator } = await import('../src/world3d/mercator.ts');

test('Purgatron health and the prize for defeating it', () => {
  assert.equal(cars.find(car => car.id === DRAGON_ID).maxHp, 64_000);
  assert.equal(DRAGON_PRIZE, 100_000);
});

/** Walls as the game holds them, from the plain values a test is about. */
function walls(values) {
  const count = values.positions.length / 3, words = count * 4, from = plainVertices(count);
  const to = { place: new Uint32Array(words), paint: new Uint32Array(words), grid: new Uint32Array(words) };
  for (const [name, list] of Object.entries(values)) from[name].set(list);
  packVertices(from, count, to);
  return to;
}

function block(height) {
  const tile = { z: 14, x: 8192, y: 8192 };
  const at = [lngFromMercator(100), latFromMercator(-100)];
  const positions = Float32Array.from([90,0,90, 90,height,90, 110,height,90, 110,0,90]);
  const buildings = { tile, corner:[0,0], metersScale:1, accents:{},
    chunks: [{ ...walls({ positions }), buildingRuns: Uint32Array.of(0,4) }],
    footprints: {
      coords: [90,90, 110,90, 110,110, 90,110], bounds:[90,90,110,110], buildingStart:[0,1], ringStart:[0,4],
      heights:[height], bases:[0], roofs:[height,height,0,0,0,0,0,0],
    },
  };
  const data = { ...buildings, buildings, dem:true, bridges:[{}], vegetation: {},
    ground:{ driveHeights:new Float32Array(4), heights:new Float32Array(4), waterAreas:[] },
    roadSurface:buildRoadSurface(Float32Array.of(60,12,60, 200,12,60, 60,12,200), 0) };
  const live = { tile, key:'test', data, buildings:[], group:new THREE.Group(), props:new Map(), disposables:[] };
  const destruction = new Destruction(() => {});
  const world = Object.assign(Object.create(WorldTiles.prototype), {
    tiles:new Map([[live.key, live]]), options:{grid:1}, uniforms:{uExag:{value:1}}, footprintQuery:0,
    destruction, rubbleMat:new THREE.MeshBasicMaterial(), liveAt:()=>live, landmarkTopAt:()=>null, landmarkSolids:()=>[], onShape(){},
  });
  const hit = (kind, bottom, top) => {
    destruction.hit({at, altitude:(bottom+top)/2, radius:12, power:1, arrival:0, contact:{kind, bottom, top}});
    world.updateDestruction(0);
  };
  return {at, world, hit, positions:()=>unpackHouses(buildings.chunks[0]).positions, destruction, live, roof:()=>world.roofAt(...at,1)};
}

test('restoring ruins filters equal minX by the full outline and clears exactly the same roof props as a full scan', () => {
  const {live, world, destruction} = block(10);
  const tile = live.data.buildings, f = tile.footprints;
  const count = 70, ids = [], saved = destruction.data(live.key);
  const runs = [], points = [];
  for (const key of ['coords','bounds','heights','bases','roofs']) f[key] = [];
  f.buildingStart = [0];
  f.ringStart = [0];
  for (let b = 0; b < count; b++) {
    const x = Math.fround(-0.15), z = b * 48 - 1;
    f.bounds.push(x,z,47,z+10);
    f.coords.push(x,z,47,z,47,z+10,x,z+10);
    f.heights.push(10);
    f.bases.push(0);
    f.roofs.push(10,10,0,0,0,0,0,0);
    f.buildingStart.push(b + 1);
    f.ringStart.push((b + 1) * 4);
    runs.push(b, (b + 1) * 4);
    points.push([10,z+3], [-1,z], [48,z], [49,z], [10,z+20]);
    if (b < count - 2) {
      saved.buildings.set(keyFor(f,b), b === 0 ? {heat:0, cut:5} : {heat:1});
      ids.push(b);
    } else saved.buildings.set(keyFor(f,b), {heat:0.1});
  }
  tile.chunks[0] = {...walls({positions:new Float32Array(count * 12).fill(1)}), buildingRuns:Uint32Array.from(runs)};
  const damage = new DamagedTile(tile, saved, live.group, [], world.rubbleMat, () => 0, undefined, true);
  assert.equal(damage.pendingRubble, count - 2);
  assert.equal(f.heights[0], 5);
  assert.equal(f.heights[1], 0);
  assert.ok(unpackHouses(tile.chunks[0]).positions.subarray(12,24).every(v => v === 0));
  const rubble = live.group.children[0];
  assert.equal(rubble.geometry.drawRange.count, 0);
  const mesh = new THREE.InstancedMesh(undefined, world.rubbleMat, points.length);
  function cleared(only) {
    for (const [i,[x,z]] of points.entries()) mesh.setMatrixAt(i, new THREE.Matrix4().makeTranslation(x,10,z));
    damage.clearProps(mesh, only);
    return mesh.instanceMatrix.array.slice();
  }
  assert.deepEqual(f.heights.slice(-3), [0,10,10]);
  const indexed = cleared();
  assert.deepEqual(indexed, cleared(ids));
  assert.deepEqual([0,1,2,3,4].map(i => indexed[i*16+15]), [0,0,0,1,1]);
  const b = count - 2;
  assert.ok(damage.burn(b, 10, b * 48, 2, 0, 10, 2).full);
  assert.deepEqual(cleared(), cleared([...ids, b]), 'a new collapse invalidates the cached cells');
  damage.restoreRubble();
  assert.ok(damage.pendingRubble > 0 && damage.pendingRubble < count - 2);
  assert.ok(damage.burn(0, 10, 0, 2, 0, 10, 2).full, 'an earlier partial cut can be hit during replay');
  for (let i = 0; i < count && damage.pendingRubble; i++) damage.restoreRubble();
  assert.equal(damage.pendingRubble, 0);
  assert.equal(f.heights[0], 0);
  assert.equal(rubble.children[0].geometry.instanceCount, (count - 1) * 4, 'one soot edge per wall');
  assert.equal(damage.rubble.starts.size, count - 1);
  assert.ok([...damage.rubble.starts.values()].every(Number.isFinite));
  mesh.dispose(); mesh.geometry.dispose(); damage.dispose(); world.rubbleMat.dispose();
});

function directHit(scene, direct, altitude, at = scene.at, radius = 9) {
  scene.destruction.hit({at, altitude, radius, direct, power:1, arrival:0});
  scene.world.updateDestruction(1);
}

function cottage(height = 6, width = 10, depth = 10) {
  const scene = block(height);
  const f = scene.live.data.buildings.footprints;
  const x = 100 - width / 2, z = 100 - depth / 2;
  f.bounds = [x, z, x + width, z + depth];
  f.coords = [x,z, x+width,z, x+width,z+depth, x,z+depth];
  return scene;
}

test('vertical, steep and sub-half-metre shots reach the actual roof or wall', () => {
  const {world, at} = cottage();
  const vertical = world.raycastBuildings(at, 11, at, -3, 1);
  assert.equal(vertical.altitude, 6);
  assert.deepEqual(vertical.normal, [0,1,0]);
  assert.deepEqual(vertical.building, {tile:'test', index:0});
  const steep = world.raycastBuildings(at, 11, offsetPosition(at, 0.3, 0), 1, 1);
  assert.ok(Math.abs(steep.point[0] - offsetPosition(at, 0.15, 0)[0]) < 1e-10);
  const plunge = world.raycastBuildings(at, 105, offsetPosition(at, 0.51, 0), -95, 1);
  assert.equal(plunge.altitude, 6);
  const nearEdge = world.raycastBuildings(offsetPosition(at, -5.3, 0), 6.05, offsetPosition(at, -4.8, 0), 5.7, 1);
  assert.equal(nearEdge.normal[0], -1);
  const awning = cottage();
  awning.live.data.buildings.footprints.bases[0] = 3;
  assert.equal(awning.world.raycastBuildings(offsetPosition(at, -6, 0), 1, at, 1, 1), null);
  const wall = world.raycastBuildings(offsetPosition(at, -5.2, 0), 2, offsetPosition(at, -4.8, 0), 2, 1);
  assert.equal(wall.normal[0], -1);
  assert.equal(world.raycastBuildings(at, 2, at, 2, 1), null);
});

test('a ray cannot skip a thin wall, its courtyard side, or an elevated slab between samples', () => {
  const {world,at,live} = cottage(6,0.12,10);
  const p = dx => offsetPosition(at, dx, 0);
  const f = live.data.buildings.footprints;
  const from = p(-4), to = p(4);
  const thin = world.raycastBuildings(from, 3, to, 3, 1);
  assert.ok(thin);
  assert.ok(Math.abs(thin.point[0] - p(-0.06)[0]) < 1e-10);
  assert.deepEqual(thin.building, {tile:'test', index:0});
  assert.equal(thin.normal[0], -1);
  f.bases[0] = 5.9;
  assert.equal(world.raycastBuildings(from, 3, to, 3, 1), null);
  const up = world.raycastBuildings(at, 0, at, 8, 1);
  assert.equal(up.altitude, 5.9);
  assert.deepEqual(up.normal, [0,-1,0]);
  assert.equal(world.raycastBuildings(at, 8, at, 0, 1).altitude, 6);
  assert.equal(world.raycastBuildings(at, 6, at, 8, 1), null);
  assert.equal(world.raycastBuildings(at, 5.9, at, 0, 1), null);
  assert.equal(world.raycastBuildings(thin.point, 5.95, from, 5.95, 1), null);

  const court = cottage(6,10,10);
  const yard = court.live.data.buildings.footprints;
  yard.coords.push(95.1,96, 95.1,104, 104.9,104, 104.9,96);
  yard.ringStart.push(8);
  yard.buildingStart[1] = 2;
  assert.equal(court.world.raycastBuildings(at, 8, at, 0, 1), null);
  const hit = court.world.raycastBuildings(at, 3, p(8), 3, 1);
  assert.ok(Math.abs(hit.point[0] - p(4.9)[0]) < 1e-10);
  assert.equal(hit.normal[0], -1);
});

test('foot probes share outlines only for one pose and still pick the nearer wall in front of a neighbour', () => {
  const {world,at,live} = cottage(6,0.12,10);
  const p = dx => offsetPosition(at, dx, 0);
  const f = live.data.buildings.footprints;
  f.bounds.push(101,95,111,105);
  f.coords.push(101,95,111,95,111,105,101,105);
  f.heights.push(7);
  f.bases.push(0);
  f.roofs.push(7,7,0,0,0,0,0,0);
  f.buildingStart.push(2);
  f.ringStart.push(8);
  const cast = world.footWalls(at, 1);
  const shot = world.raycastBuildings(p(-4),3,p(4),3,1);
  assert.equal(shot.building.index,0);
  assert.deepEqual(cast(p(-4),p(4),3).point, shot.point);
  assert.deepEqual(cast(p(-80),p(4),3).point, world.raycastBuildings(p(-80),3,p(4),3,1).point);
  f.heights[0] = f.roofs[0] = f.roofs[1] = 0;
  const next = world.footWalls(at,1);
  const behind = world.raycastBuildings(p(-4),3,p(4),3,1);
  assert.equal(behind.building.index,1);
  assert.deepEqual(next(p(-4),p(4),3).point, behind.point);
});

test('a saturated area queue leaves room for a direct house hit and combines repeated flame ticks', () => {
  const scene = cottage();
  const { world, at, destruction } = scene;
  const ref = world.smallHouse({tile: 'test', index: 0});
  const weak = { at, altitude: 1, radius: 5, power: 0.1, fire: true, arrival: 300 };
  for (let i = 0; i < 96; i++) assert.ok(destruction.hit({ ...weak, altitude: i }));
  assert.ok(destruction.hit({ ...weak }));
  assert.equal(destruction.pending.length, 96);
  assert.ok(destruction.incinerate(ref, at, 1, 200));
  assert.equal(destruction.pending.length, 96);
  world.updateDestruction(199);
  assert.equal(destruction.ruins, 0);
  world.updateDestruction(200);
  assert.equal(destruction.ruins, 1);
});

test('a tile upgrade mirrors each cut to retiring geometry and old collision heights without counting twice', () => {
  const scene = block(30), old = block(30);
  scene.live.retire = old.live;
  const heights = old.live.data.buildings.footprints.heights;
  const first = scene.world.damageTile(old.live);
  directHit(scene, 'rocket', 16);
  assert.ok(scene.roof() > 0 && scene.roof() < 30);
  assert.equal(heights[0], scene.roof());
  assert.equal(first.rubble.mesh.visible, false);
  directHit(scene, 'dig', 1);
  assert.equal(heights[0], 0);
  assert.ok(old.positions().every(v => v === 0));
  assert.equal(scene.destruction.ruins, 1);
  assert.equal(scene.destruction.collapses.length, 2);
});

function podium(reverse = false) {
  const scene = block(8);
  const tile = scene.live.data.buildings, f = tile.footprints;
  f.bounds.push(...f.bounds);
  f.buildingStart.push(2);
  f.ringStart.push(8);
  f.coords.push(...f.coords);
  f.heights = reverse ? [30,8] : [8,30];
  f.bases = reverse ? [8,0] : [0,8];
  f.roofs = f.heights.flatMap(h => [h,h,0,0,0,0,0,0]);
  tile.chunks[0] = { ...walls({
    positions: f.heights.flatMap((h,i) => [90,f.bases[i],90, 90,h,90, 110,h,90, 110,f.bases[i],90]),
    style: Array(24).fill(reverse ? 3 : 2),
  }), buildingRuns: Uint32Array.of(0,4,1,8) };
  return scene;
}

test('street and aerial shots distinguish the tower from an identical podium across a skin swap and reload', () => {
  const s = podium(), old = podium(true);
  s.live.retire = old.live;
  s.world.damageTile(old.live);
  const f = s.live.data.buildings.footprints;
  const ray = h => s.world.raycastBuildings(offsetPosition(s.at,-20,0),h,s.at,h,1)?.building.index;
  assert.equal(ray(2),0);
  assert.equal(ray(14),1);
  const key = keyFor(f,1);
  directHit(s,{tile:'test',key,cut:16},19);
  assert.deepEqual(f.heights,[8,16]);
  assert.deepEqual(old.live.data.buildings.footprints.heights,[16,8]);
  assert.equal(ray(20),undefined);
  directHit(s,{tile:'test',key,cut:0},14);
  assert.deepEqual(f.heights,[8,0]);
  assert.equal(keyFor(f,1),key);
  assert.equal(ray(14),undefined);
  assert.equal(ray(2),0);
  assert.equal(s.roof(),8);
  const fresh = podium(true);
  s.world.damageTile(fresh.live);
  for (const live of [old.live,fresh.live]) {
    assert.deepEqual(live.data.buildings.footprints.heights,[0,8]);
    const xyz = unpackHouses(live.data.buildings.chunks[0]).positions;
    assert.ok(xyz.slice(0,12).every(v=>v===0));
    assert.equal(xyz[16],8);
  }
  assert.equal(s.destruction.ruins,1);
});

test('night glow reuses only an unchanged tile and updates immediately after a hit', () => {
  const s = block(16), {world,at,live} = s;
  const value = world.housesAround(at), sample = live.glowSample;
  assert.ok(value>0 && sample);
  assert.equal(world.housesAround([...at]),value);
  assert.equal(live.glowSample,sample);
  assert.ok(world.housesAround(offsetPosition(at,120,0)) < value);
  assert.equal(world.housesAround(at),value);
  directHit(s,'dig',1);
  assert.equal(world.housesAround(at),0);
});

test('a tower and podium leave one ash patch even after a previous cut or a reload', () => {
  const s = podium(), f = s.live.data.buildings.footprints;
  const hit = (b,cut,altitude) => directHit(s,{tile:'test',key:keyFor(f,b),cut,...(!cut && {ash:true})},altitude);
  hit(1,16,19);
  hit(0,0,2);
  assert.deepEqual(f.heights,[0,0]);
  function check(damage) {
    const {mesh,starts} = damage.rubble;
    assert.equal(starts.size,1);
    for (let i=0;i<mesh.geometry.drawRange.count;i++) assert.ok(mesh.geometry.attributes.position.getY(i)<.2);
  }
  check(s.live.damage);
  check(s.world.damageTile(podium(true).live));
});

test('reversed and rotated footprints keep cuts, equal bounds alone do not share them', () => {
  for (const upper of [[110,110,110,90,90,90,90,110], [110,90,110,110,90,110,90,90]]) {
    const s = podium(), f = s.live.data.buildings.footprints;
    f.coords.splice(8,8,...upper);
    directHit(s,'dig',1);
    assert.deepEqual(f.heights,[0,0]);
    const fresh = podium(true);
    s.world.damageTile(fresh.live);
    assert.deepEqual(fresh.live.data.buildings.footprints.heights,[0,0]);
  }
  const s = podium(), f = s.live.data.buildings.footprints;
  f.coords[10] -= 3;
  directHit(s,'dig',1);
  assert.deepEqual(f.heights,[0,30]);
  const other = block(8);
  other.live.data.buildings.footprints.coords[2] -= 3;
  s.world.damageTile(other.live);
  assert.deepEqual(other.live.data.buildings.footprints.heights,[8]);
});

test('removing the sole support takes the matching tower, but leaves an independent elevated volume', () => {
  for (const gap of [0,4]) {
    const s = podium();
    const f = s.live.data.buildings.footprints;
    f.bases[1] += gap;
    directHit(s,'dig',1);
    assert.deepEqual(f.heights,[0,gap ? 30 : 0]);
    assert.equal(s.destruction.ruins,1);
  }
});

test('a raised span drops only after both capped piers, including a cut and replay', () => {
  function fixture(){
    const tile=block(8).live.data.buildings, f=tile.footprints;
    const rects=[[90,90,98,110],[102,90,110,110],[92,92,108,108],[108,92,116,108]];
    f.bounds=rects.flat();
    f.coords=rects.flatMap(([x,y,u,v])=>[x,y,u,y,u,v,x,v]);
    f.heights=[8.42,8.42,30,8.42];
    f.bases=[0,0,8,0];
    f.roofs=f.heights.flatMap(h=>[h,h,0,0,0,0,0,0]);
    f.buildingStart=[0,1,2,3,4]; f.ringStart=[0,4,8,12,16];
    tile.chunks[0]={...walls({positions:new Float32Array(48)}),buildingRuns:Uint32Array.of(0,4,1,8,2,12,3,16)};
    return tile;
  }
  for(const first of [0,1]){
    const saved={buildings:new Map(),streets:[]}, material=new THREE.MeshBasicMaterial();
    const restore=tile=>new DamagedTile(tile,saved,new THREE.Group(),[],material);
    const tile=fixture(), d=restore(tile), f=tile.footprints;
    d.burn(first,100,100,0,0,20,1,undefined,'dig');
    assert.equal(f.heights[2],30);
    d.burn(1-first,100,100,1,0,20,1,undefined,{cut:4});
    assert.equal(f.heights[2],0);
    assert.equal(f.heights[3],8.42);
    const reloaded=fixture();
    restore(reloaded);
    assert.deepEqual(reloaded.footprints.heights,f.heights);
  }
});

test('a destroyed roof stays clear across skin and range repacks with interleaved cells', async () => {
  const { VegetationRenderer } = await import('../src/world3d/map/vegetation.ts');
  const renderer = Object.assign(Object.create(VegetationRenderer.prototype), {
    geometries:{vent:new THREE.BoxGeometry()}, materials:{vent:new THREE.MeshBasicMaterial()}, skinBit:1,
  });
  const xs = [100,700,105,702,104], matrices = new Float32Array(16*xs.length);
  xs.forEach((x,i)=>new THREE.Matrix4().makeTranslation(x,10,100).toArray(matrices,16*i));
  const [mesh] = renderer.buildAccents({vent:{count:xs.length,matrices,
    ground:new Float32Array(xs.length),skinMask:Uint8Array.of(1,3,1,3,2)}});
  const props = new Map([['vent',[mesh]]]);
  const s = block(10);
  s.live.props = props;
  s.live.data.buildings.accents.vent = {};
  directHit(s,'dig',1);
  const read = () => Array.from({length:mesh.count},(_,i)=>mesh.instanceMatrix.getComponent(i,12));
  assert.deepEqual(read(),[0,0,700,702]);
  renderer.skinBit=2;
  renderer.propDetail(props,0,()=>0);
  assert.deepEqual(read(),[700,702,0]);
  renderer.propDetail(props,0,(_,bounds)=>bounds[0]>500?1000:0);
  assert.deepEqual(read(),[0]);
  renderer.skinBit=1;
  renderer.propDetail(props,0,()=>0);
  assert.deepEqual(read(),[0,0,700,702]);
  mesh.dispose();
});

test('a welded house loses the same floors on both tiles, even on late load, and counts once', () => {
  const scene = block(30);
  const join = (key,weld) => {
    const part = block(30);
    part.live.key = key;
    part.live.data.buildings.footprints.welds = new Map([[0,weld]]);
    scene.world.tiles.set(key,part.live);
    scene.world.damageTile(part.live);
    return part;
  };
  const first = scene.live.data.buildings.footprints;
  first.welds = new Map([[0,'house']]);
  const other = join('B','house'), neighbour = join('C','another');
  const ref = {tile:'test',key:keyFor(first,0),weld:'house'};
  directHit(scene,{...ref,cut:12},14);
  assert.equal(first.heights[0],12);
  assert.equal(other.live.data.buildings.footprints.heights[0],12);
  assert.equal(scene.destruction.ruins,0);
  scene.world.tiles.delete('B');
  directHit(scene,{...ref,cut:0},2);
  assert.equal(first.heights[0],0);
  assert.ok(join('B','house').positions().every(v=>v===0));
  assert.ok(join('D','house').positions().every(v=>v===0));
  assert.equal(neighbour.live.data.buildings.footprints.heights[0],30);
  assert.equal(scene.destruction.ruins,1);
  assert.equal(scene.destruction.collapses.length,2);
});

test('a raised welded span waits for both piers across evictions and a skin reload', () => {
  for (const first of ['east','west']) {
    const other=first==='east'?'west':'east';
    const {world,destruction,at}=block(30);
    world.tiles.clear();
    const load=(key,reverse=false)=>{
      const {live}=podium(reverse), f=live.data.buildings.footprints;
      const top=reverse?0:1, pier=1-top;
      live.key=key;
      f.welds=new Map([[top,'span']]);
      f.weldParts=new Map([[top,2]]);
      // One side of the upper floor extends beyond its pier.
      if(key==='west'){
        f.coords[pier*8+2]=f.coords[pier*8+4]=104;
        f.bounds[pier*4+2]=104;
      }
      world.tiles.set(key,live);
      world.damageTile(live);
      return {f,top,pier,cut:()=>directHit({world,destruction,at},{tile:key,key:keyFor(f,pier),cut:0},1)};
    };
    const a=load(first), b=load(other);
    a.cut();
    assert.equal(a.f.heights[a.top],30);
    assert.equal(b.f.heights[b.top],30);
    world.tiles.delete(first);
    const copy=load(first,true);
    world.updateDestruction(1);
    assert.equal(copy.f.heights[copy.top],30,'replay does not count the same pier twice');
    world.tiles.delete(first);
    b.cut();
    world.updateDestruction(2);
    assert.equal(b.f.heights[b.top],0);
    const reloaded=load(first,true);
    assert.deepEqual(reloaded.f.heights,[0,0]);
    assert.equal(destruction.ruins,2);
    assert.equal(destruction.welds.get('span').fellWithBase,true);
  }
});

test('a burning seam propagates across a tile eviction before the floor fails', () => {
  const scene = block(10);
  scene.live.data.buildings.footprints.welds = new Map([[0,'house']]);
  const direct = {tile:'evicted',key:'local',weld:'house',cut:0};
  directHit(scene,direct,2);
  directHit(scene,direct,2);
  assert.equal(scene.roof(),null);
  assert.ok(scene.positions().every(v=>v===0));
  assert.equal(scene.destruction.ruins,1);
});

test('dragon jets turn just the directly struck cottage to ash when the first flame arrives', () => {
  const {world, at, live, destruction, roof} = cottage();
  const f = live.data.buildings.footprints;
  f.bounds.push(105,95,115,105);
  f.coords.push(105,95,115,95,115,105,105,105);
  f.buildingStart.push(2);
  f.ringStart.push(8);
  f.heights.push(6);
  f.bases.push(0);
  f.roofs.push(...f.roofs);
  const from = offsetPosition(at, -12, 0);
  const hit = world.raycastBuildings(from, 2, at, 2, 1);
  assert.deepEqual(hit.building, {tile:'test', index:0});
  const roofHit = world.raycastBuildings(offsetPosition(at, -2, 0), 10, at, 0, 1);
  assert.deepEqual(roofHit.building, hit.building);
  const ref = world.smallHouse(hit.building);
  assert.deepEqual(ref, {tile:live.key,key:keyFor(f,0)});
  for (const arrival of [140,100,155]) destruction.incinerate(ref, offsetPosition(at, 5, 0), 2, arrival);
  world.updateDestruction(99);
  assert.equal(destruction.pending.length, 1);
  assert.equal(roof(), 6);
  world.updateDestruction(100);
  assert.equal(roof(), null);
  assert.equal(world.raycastBuildings(from, 2, at, 2, 1), null);
  assert.deepEqual(f.heights, [0,6]);
  assert.equal(destruction.ruins, 1);
  assert.equal(destruction.collapses.length, 1);
  assert.equal(destruction.collapses[0].site.ash, true);
  assert.equal(destruction.data(live.key).buildings.size, 1);
  assert.equal(destruction.data(live.key).streets.length, 0);
  const rubble = live.group.children[0];
  for (let i = 0; i < rubble.geometry.drawRange.count; i++) assert.ok(rubble.geometry.attributes.position.getY(i) < 0.2);
});

test('dragon keeps window spread for tall, sprawling, raised, clipped or already cut buildings', () => {
  const id = {tile:'test',index:0};
  assert.ok(cottage(3,12,10).world.smallHouse(id));
  for (const scene of [cottage(12), cottage(6,13,10), cottage(3,24,4)]) assert.equal(scene.world.smallHouse(id), undefined);
  const {live, world, destruction} = cottage();
  const f = live.data.buildings.footprints;
  f.bases[0] = 2;
  assert.equal(world.smallHouse(id), undefined);
  f.bases[0] = 0;
  f.bounds[0] = 0;
  assert.equal(world.smallHouse(id), undefined);
  f.bounds[0] = 95;
  destruction.data(live.key).buildings.set(keyFor(f,0), {heat:0,cut:6});
  assert.equal(world.smallHouse(id), undefined);
});

test('a direct dragon hit survives eviction before arrival and never burns a street', () => {
  const {world, at, live, destruction} = cottage(3);
  const ref = world.smallHouse({tile:live.key,index:0});
  destruction.incinerate(ref, at, 3, 240);
  world.tiles.clear();
  world.updateDestruction(240);
  assert.equal(destruction.ruins, 1);
  const fresh = cottage(3);
  const group = new THREE.Group();
  const damage = new DamagedTile(fresh.live.data.buildings, destruction.data(live.key), group, [], world.rubbleMat);
  assert.equal(fresh.live.data.buildings.footprints.heights[0], 0);
  assert.equal(damage.streets, undefined);
  assert.equal(destruction.data(live.key).buildings.get(ref.key).ash, true);
  damage.dispose();
});

test('the upper wall falls vertically at constant window spacing and leaves no copy on a second hit or tile eviction', () => {
  const falls = new FallingStoreys();
  const source = houseGeometry(walls({
    positions: [0,0,0, 10,0,0, 10,30,0, 0,30,0], ground: [10,10,10,10],
    facade: [0,0,0, 2,0,0, 2,10,0, 0,10,0], win: Array(4).fill([2,10,5,3]).flat(),
  }));
  source.setIndex([0,2,1, 0,3,2]);
  const mesh = new THREE.Mesh(source);
  const group = new THREE.Group();
  const drop = () => falls.drop(group, 1, 12, 30, 10, [mesh], [{chunk:0,start:0,end:4}]);
  falls.update(1000);
  drop();
  const drawn = geometry => {
    const { positions, facade } = unpackHouses(houseVertices(geometry));
    return { foot: positions[1], top: positions[7], row: facade[1] };
  };
  let wall = drawn(group.children[0].geometry);
  assert.equal(wall.foot, 12);
  assert.equal(wall.top, 30);
  falls.update(2000);
  wall = drawn(group.children[0].geometry);
  assert.ok(Math.abs(wall.top - 25.095) < 1e-4);
  assert.ok(Math.abs(wall.top - 12 - (10-wall.row)*3) < 1e-3);
  assert.equal(drawn(source).top, 30);
  falls.update(3100);
  assert.equal(group.children.length, 0);
  drop(); falls.forget(group, 1);
  assert.equal(group.children.length, 0);
  drop(); falls.forget(group);
  assert.equal(group.children.length, 0);
});

test('High and Ultra: the lost storeys come apart into window panels that fall outside the wall, lie on the street and go', () => {
  const source = houseGeometry(walls({
    positions: [0,0,0, 12,0,0, 12,30,0, 0,30,0], normals: Array(4).fill([0,0,127]).flat(), ground: [10,10,10,10],
    facade: [0,0,0, 4,0,0, 4,10,0, 0,10,0], win: Array(4).fill([4,10,3,3]).flat(),
  }));
  source.setIndex([0,2,1, 0,3,2]);
  const mesh = new THREE.Mesh(source), group = new THREE.Group(), crumbling = new CrumblingWalls();
  const f = { heights:[30], bounds:[0,-10,12,0], roofs:[30,30,0,0,0,0,0,10], coords:[], ringStart:[0], buildingStart:[0,0] };
  const shed = () => crumbling.shed(group, f, 0, 12, [mesh], [{chunk:0,start:0,end:4}], 1, () => 10);
  crumbling.update(1000);
  shed();
  assert.equal(group.children.length, 0, 'nothing on Medium');
  crumbling.look = { hit: 100, total: 110 };
  shed();
  const panels = () => unpackHouses(houseVertices(group.children[0].geometry));
  const { positions, normals, facade, win } = panels(), count = positions.length / 3;
  assert.equal(count, 4 * 6 * 24, 'every bay of the six storeys above the cut');
  for (let k = 0; k < count; k += 24) {
    assert.ok(positions[k * 3 + 1] >= 12 && positions[k * 3 + 7] <= 30);
    assert.ok(positions[k * 3 + 2] > 0, 'clear of the wall it came from');
    // each shows the window it had
    assert.ok(Math.abs(facade[k * 3 + 3] - facade[k * 3] - 1) < 1e-6 && Math.abs(facade[k * 3 + 1] * 3 - positions[k * 3 + 1]) < 0.05);
    assert.equal(win[k * 4 + 16], 0, 'no window on the back');
    assert.deepEqual([normals[k * 3 + 2], normals[k * 3 + 14]], [127, -127]);
  }
  const heights = () => panels().positions.filter((_, i) => i % 3 === 1);
  for (let now = 1000; now < 6000; now += 50) {
    crumbling.update(now);
    assert.ok(heights().every(y => Number.isFinite(y) && y > -0.01), 'never under the street');
  }
  assert.ok(Math.max(...heights()) < 0.5, 'all lie flat');
  shed();
  assert.equal(group.children.length, 1, 'the panels on the ground make room for new ones');
  shed();
  assert.equal(group.children.length, 2);
  crumbling.forget(group);
  assert.equal(group.children.length, 0);
  shed();
  crumbling.update(6000 + 12_000);
  assert.equal(group.children.length, 0);
});

test('one mine selects only the nearest wing and breaks it from the planted floor up', () => {
  const scene = block(36.6);
  const {live, destruction, at, roof} = scene;
  const f = live.data.buildings.footprints;
  f.coords.push(114,90, 134,90, 134,110, 114,110);
  f.bounds.push(114,90,134,110);
  f.buildingStart.push(2); f.ringStart.push(8);
  f.heights.push(36.6); f.bases.push(0); f.roofs.push(...f.roofs);
  live.data.buildings.chunks[0].buildingRuns = Uint32Array.of(0, 2, 1, 4);
  directHit(scene, 'mine', 50);
  directHit(scene, 'mine', 4, offsetPosition(at, -20, 0));
  assert.equal(roof(), 36.6, 'neither distant mine reaches masonry');
  directHit(scene, 'mine', 18.5, offsetPosition(at, 11, 0));
  assert.ok(Math.abs(roof() - 18.3) < 1e-5);
  assert.equal(f.heights[1], 36.6);
  assert.equal(destruction.ruins, 0);
  directHit(scene, 'mine', 0, offsetPosition(at, 13, 0));
  assert.equal(f.heights[1], 0);
  assert.ok(Math.abs(roof() - 18.3) < 1e-5);
  assert.equal(destruction.ruins, 1);
  assert.equal(live.damage.streets, undefined);
});

test('rockets level up to three storeys, wall mines and higher rocket hits preserve the floors below', () => {
  const small = block(10.98), mined = block(10.98), tall = block(14.64);
  directHit(small, 'rocket', 9);
  directHit(mined, 'mine', 9);
  directHit(tall, 'rocket', 9);
  assert.equal(small.roof(), null);
  for (const scene of [mined, tall]) {
    assert.ok(Math.abs(scene.roof() - 7.32) < 1e-5);
    assert.equal(scene.destruction.ruins, 0);
    assert.ok(Math.abs(scene.destruction.collapses[0].floor - 7.32) < 1e-5);
  }
});

test('the worm can tunnel through an open courtyard, crossing the foundation brings down the building', () => {
  const scene = block(36);
  const {live, at, destruction} = scene;
  const f = live.data.buildings.footprints;
  f.coords.push(96,96, 96,104, 104,104, 104,96);
  f.buildingStart[1] = 2; f.ringStart.push(8);
  directHit(scene, 'dig', -15);
  assert.equal(f.heights[0], 36);
  directHit(scene, 'dig', -15, offsetPosition(at, 6, 0));
  assert.equal(f.heights[0], 0);
  assert.equal(destruction.ruins, 1);
});

function burningBlock() {
  const scene = block(36.6);
  const {live, at} = scene;
  const structure = {tile: live.key, key: keyFor(live.data.buildings.footprints, 0), grid: {bottom:0, step:3.66, count:10}};
  const panes = Array.from({length:50}, (_, i) => ({
    at: offsetPosition(at, (i%5-2)*3, 10), altitude: (Math.floor(i/5)+0.5)*3.66, oe:0, on:1,
  }));
  const fires = new WindowFires();
  fires.onChange = () => assert.fail('an offline fire must not be sent to other players');
  const light = i => fires.igniteBuilding({structure, crest:0, panes}, panes[i].at, panes[i].altitude, 0);
  const tick = now => { fires.update(now, scene.destruction); scene.world.updateDestruction(now); };
  return {...scene, fires, light, tick, panes, structure};
}

test('successive jets reuse the exact burning facade, including separate ignition fronts, until collapse', () => {
  const { fires, light, tick, panes, structure } = burningBlock();
  const hit = (ref, i) => fires.hitBurningBuilding(ref, panes[i].at, panes[i].altitude, 10);
  assert.equal(hit(structure, 20), false);
  assert.equal(light(20), true);
  tick(0);
  assert.equal(hit({...structure, tile:'other'}, 24), false);
  assert.equal(hit({...structure, key:'other'}, 24), false);
  assert.equal(hit(structure, 24), true);
  tick(10);
  assert.equal(fires.burning, 2);
  tick(8000);
  assert.equal(hit(structure, 24), false);
});

test('one window spreads up before sideways, never down. Four of five burnt windows cut that floor and above', () => {
  const {light, tick, fires, roof, panes, destruction} = burningBlock();
  assert.equal(light(20), true);
  tick(0);
  assert.equal(fires.burning, 1);
  tick(1000);
  assert.deepEqual(fires.markers().map(p => p.altitude), [panes[20].altitude, panes[25].altitude]);
  tick(1600);
  assert.equal(fires.burning, 3);
  assert.ok(fires.markers().every(p => p.altitude >= panes[20].altitude));
  tick(6800);
  assert.equal(roof(), 36.6, 'three burnt windows are not enough');
  tick(7100);
  assert.ok(Math.abs(roof() - 4*3.66) < 1e-5);
  assert.equal(fires.burning, 0);
  assert.equal(destruction.ruins, 0);
  tick(120000);
  assert.equal(destruction.collapses.length, 1);
});

test('a spreading fire can finish while its tile is away and only the lower floors come back', () => {
  const {world, live, light, tick, destruction, roof} = burningBlock();
  light(20);
  tick(0);
  world.tiles.clear();
  tick(8000);
  assert.equal(destruction.collapses.length, 0);
  world.tiles.set(live.key, live);
  world.damageTile(live);
  assert.ok(Math.abs(roof() - 4*3.66) < 1e-5);
});

test('multiple hits speed up the fire, a ground-floor fire alone can level a tower, mines clear existing fires', () => {
  const fast = burningBlock(), single = burningBlock(), mined = burningBlock();
  fast.light(0); fast.light(4); single.light(0); mined.light(15);
  for (const scene of [fast, single, mined]) scene.tick(4200);
  assert.equal(fast.roof(), null);
  assert.equal(single.roof(), 36.6);
  single.tick(7200);
  assert.equal(single.destruction.ruins, 1);
  assert.ok(mined.fires.burning > 0);
  directHit(mined, 'mine', 0);
  mined.tick(4250);
  assert.equal(mined.fires.burning, 0);
  assert.equal(mined.destruction.ruins, 1);
});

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
  assert.equal(positions()[4], 94, 'the remaining facade meets the cut roof');
  assert.equal(destruction.collapses[0].floor,94);
  assert.equal(destruction.ruins,0);
  hit('tail',60,90);
  assert.equal(roof(),59);
  hit('tail',80,110);
  assert.equal(roof(),59, 'a higher sweep cannot rebuild the tower');
  player.ram(destruction,vehicle,0,false,0);
  world.updateDestruction(0);
  assert.equal(roof(), null);
  assert.equal(destruction.ruins,1);
  assert.ok(positions().every(x=>x===0));
});

test('a crushed house immediately stops supporting feet and blocking cars, even with cached walls', () => {
  const {world, at, hit, destruction} = block(60);
  const collisions = new BuildingCollisions();
  collisions.update(at, world.buildingsNear(at, 50, 1));
  const from = offsetPosition(at, -20, 0), to = offsetPosition(at, 20, 0);
  assert.equal(collisions.blocked(from, to, Math.PI / 2), true);
  assert.equal(collisions.supportAt(at), 60);
  hit('flight', 21, 100);
  assert.equal(collisions.supportAt(at, 25), 20);
  hit('foot', 15, 50);
  assert.equal(collisions.supportAt(at), null);
  assert.equal(collisions.standAt(at, 20), null);
  assert.equal(collisions.blocked(from, to, Math.PI / 2), false);
  assert.equal(collisions.sightBlocked(from, to), false);
  assert.deepEqual(world.buildingsNear(at, 50, 1), []);
  hit('foot', -2, 20);
  assert.equal(destruction.ruins, 1);
});

test('ruins fill the footprint black on sloping terrain and leave the courtyard open', () => {
  const {live, hit} = block(18);
  const f = live.data.buildings.footprints;
  f.coords.push(96,96, 96,104, 104,104, 104,96);
  f.ringStart.push(8);
  f.buildingStart[1] = 2;
  live.data.ground.driveHeights.set([0, 120, 0, 120]);
  hit('foot', 0, 40);
  const { attributes, drawRange } = live.group.children[0].geometry;
  const { position, aColor } = attributes;
  let blackArea = 0;
  let inner = false, outer = false;
  for (let i = 0; i < drawRange.count; i += 3) {
    let x = 0, z = 0;
    for (let k = i; k < i + 3; k++) {
      x += attributes.position.getX(k) / 3;
      z += attributes.position.getZ(k) / 3;
      assert.ok(attributes.position.getY(k) < 1.5);
      assert.ok(attributes.aGround.getX(k) > 4 && attributes.aGround.getX(k) < 6);
    }
    const r = Math.max(Math.abs(x - 100), Math.abs(z - 100));
    if (aColor.getX(i) === 0) {
      assert.ok(r >= 4 && r <= 10);
      for (let k = i; k < i + 3; k++) assert.equal(aColor.getX(k) + aColor.getY(k) + aColor.getZ(k), 0);
      const a = new THREE.Vector3().fromBufferAttribute(position, i);
      const b = new THREE.Vector3().fromBufferAttribute(position, i + 1);
      const c = new THREE.Vector3().fromBufferAttribute(position, i + 2);
      blackArea += new THREE.Triangle(a, b, c).getArea();
      continue;
    }
    if (Math.abs(r - 4) < 1) inner = true;
    else if (Math.abs(r - 10) < 1) outer = true;
    else assert.fail('a triangle crossed the interior');
  }
  assert.ok(inner && outer);
  assert.equal(blackArea, 20 * 20 - 8 * 8);
  const soot = live.group.children[0].children[0];
  assert.equal(soot.geometry.instanceCount, 8, 'both the outer walls and the courtyard cast soot');
  assert.equal(soot.material.transparent, true);
  assert.equal(soot.material.depthWrite, false);
  assert.equal(soot.material.uniforms.radius.value, 10);
  for (const point of ['startPoint', 'endPoint']) {
    const edge = soot.geometry.attributes[point];
    for (let i = 0; i < 8; i++) assert.ok(edge.getY(i) > 4 && edge.getY(i) < 6);
  }
});

test('aiming down leaves altitude alone and only Purgatory permits flying into towers', () => {
  const fly = (purgatory, keys) => {
    const game = { altitude:90, purgatory, dragonFlight:new DragonFlight(), vehicle:new VehicleController([1,1],0),
      aimScreen:[640,720], mapInspecting:()=>false,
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
  assert.equal(roof(), null);
  assert.equal(destruction.ruins,1);
});

test('a low tail sweep takes out a house and its bridge deck, including cached driving height', () => {
  const {world, at, hit, roof} = block(10);
  assert.equal(world.groundAt(...at,12),12);
  assert.equal(world.isDeckAt(...at,12),true);
  hit('tail',0,24);
  assert.equal(roof(), null);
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

test('a real Coimbra facade keeps its lower windows at the original heights after burning and reloading', () => {
  const bytes = readFileSync(new URL('./fixtures/coimbra-14-7808-6190.pbf', import.meta.url));
  const tile = packHouses(buildTile(bytes, { z:14, x:7808, y:6190 }, { chunks:4, detailed:{region:'PT'}, facadeSkin:1 }));
  const clean = structuredClone(tile);
  const {live, world, destruction} = block(0);
  live.tile = tile.tile;
  Object.assign(live.data, {buildings:tile, corner:tile.corner, metersScale:tile.metersScale});
  const f = tile.footprints;
  const probe = at => world.fireFacadesNear(at, 1, 3, 'original', 'building', true);
  let at, house;
  for (let b = 0; b < f.heights.length; b++) {
    if (f.heights[b] < 20) continue;
    const [x,z,x1,z1] = f.bounds.subarray(b*4, b*4+4);
    at = [lngFromMercator(tile.corner[0]+(x+x1)/2), latFromMercator(tile.corner[1]-(z+z1)/2)];
    house = probe(at);
    if (house?.structure.grid.count >= 5 && house.panes.length > 25) break;
  }
  assert.ok(house?.structure.grid.count >= 5);
  const {bottom, step} = house.structure.grid;
  const cut = house.crest + bottom + step * 3;
  const seed = house.panes.find(p => p.altitude > cut && p.altitude < cut + step);
  const below = house.panes.filter(p => p.altitude < cut);
  assert.ok(seed && below.length);
  const fires = new WindowFires();
  assert.equal(fires.igniteBuilding(house, seed.at, seed.altitude, 0), true);
  fires.update(60000, destruction);
  world.updateDestruction(60000);
  assert.ok(Math.abs(destruction.collapses[0].floor - cut) < 0.01);
  const check = () => {
    const after = probe(at);
    assert.equal(after.panes.length, below.length);
    assert.ok(after.panes.every((p,i) => Math.abs(p.altitude - below[i].altitude) < 0.01));
  };
  check();
  live.data.buildings = clean;
  live.damage = new DamagedTile(clean, destruction.data(live.key), new THREE.Group(), [], world.rubbleMat);
  check();
});

test('the Coimbra batch loses only the hit footprint across all skins, even on a reload', () => {
  const bytes = readFileSync(new URL('./fixtures/coimbra-14-7808-6190.pbf', import.meta.url));
  const tile = packHouses(buildTile(bytes, { z: 14, x: 7808, y: 6190 }, { chunks: 4, detailed: { region: 'PT' }, facadeSkin: 1 }));
  const clean = structuredClone(tile);
  const f = tile.footprints;
  const packed = houseTransferables(tile);
  for (const chunk of tile.chunks) {
    assert.ok(packed.includes(chunk.buildingRuns.buffer));
    assert.equal(chunk.buildingRuns.at(-1), chunk.place.length / 4);
    for (let i = 0; i < chunk.buildingRuns.length; i += 2) {
      assert.ok(chunk.buildingRuns[i] < f.heights.length);
      assert.ok(chunk.buildingRuns[i + 1] > (chunk.buildingRuns[i - 1] ?? 0));
    }
  }
  const saved = new Destruction(() => {}).data('14/7808/6190');
  const group = new THREE.Group(), material = new THREE.MeshBasicMaterial();
  const damage = new DamagedTile(tile, saved, group, [], material, () => 3);
  const b = f.heights.findIndex(h => h > 8), ring = f.buildingStart[b], first = f.ringStart[ring] * 2;
  const x = f.coords[first], z = f.coords[first + 1], height = f.heights[b];
  assert.ok(b >= 0);
  assert.equal(wallDistance(f, b, x, z), 0);
  assert.equal(damage.burn(b, x, z, height + 40, 0, 12, 4), null, 'a distant airburst misses');
  assert.equal(damage.burn(b, x, z, 2, 0, 12, 0.4).full, false);
  assert.ok(f.heights[b] < height && f.heights[b] > 3);
  const drawn = group.children[0].geometry.drawRange.count;
  const soot = group.children[0].children[0].geometry;
  assert.equal(soot.attributes.startPoint.getY(0), 3, 'soot stays on the terrain under a partial cut');
  const edges = soot.instanceCount;
  assert.ok(edges > 0);
  for (const [j, chunk] of tile.chunks.entries()) {
    const runs = chunk.buildingRuns, { style } = unpackHouses(chunk), before = unpackHouses(clean.chunks[j]).style;
    for (let i = 0; i < runs.length; i += 2) {
      const first = 3 * (runs[i - 1] ?? 0);
      assert.equal(style[first], runs[i] === b ? -1 - before[first] : before[first]);
    }
  }
  assert.ok(drawn > 6);
  assert.equal(damage.burn(b, x, z, 2, 0, 12, 1).full, true);
  assert.equal(damage.burn(b, x, z, 2, 0, 12, 1), null);
  assert.equal(f.heights[b], 0);
  assert.equal(group.children.length, 1);
  assert.equal(group.children[0].children.length, 1);
  assert.equal(soot.instanceCount, edges, 'the second hit does not double the soot');
  assert.equal(group.children[0].geometry.drawRange.count, drawn);
  for (const [j, chunk] of tile.chunks.entries()) {
    const runs = chunk.buildingRuns, { positions } = unpackHouses(chunk), before = unpackHouses(clean.chunks[j]).positions;
    for (let i = 0; i < runs.length; i += 2) {
      const lo = (runs[i - 1] ?? 0) * 3, hi = runs[i + 1] * 3;
      const vertices = positions.subarray(lo, hi);
      if (runs[i] === b) assert.ok(vertices.every(x => x === 0));
      else assert.deepEqual(vertices, before.subarray(lo, hi));
    }
  }
  assert.equal(clean.footprints.heights[b], height);
  const reload = new DamagedTile(clean, saved, new THREE.Group(), [], material);
  assert.equal(clean.footprints.heights[b], f.heights[b]);
  damage.dispose(); reload.dispose(); material.dispose();
});

test('dragon fire lingers on bare ground after arrival, without stacking or burning water', () => {
  const { world, destruction } = block(0);
  const at = [lngFromMercator(300), latFromMercator(-300)];
  const hit = { at, altitude: 0, power: 0.18, radius: 22, fire: true, arrival: 300 };
  world.wetAt = () => false;
  destruction.hit(hit);
  world.updateDestruction(250);
  assert.equal(destruction.groundFires.length, 0);
  world.updateDestruction(300);
  assert.equal(destruction.groundFires.length, 1);
  assert.equal(destruction.collapses.length, 0);
  const scene = new THREE.Scene(), panels = new FallingPanels(scene);
  const patch = destruction.groundFires.pop();
  panels.igniteGround(patch.at, patch.floor, patch.radius);
  panels.igniteGround(offsetPosition(at, 2, 0), 0, 22);
  assert.equal(scene.children.length, 2);
  const fire = scene.children[1].children[0].geometry;
  const update = () => panels.update(.01, 10, at, 0, 0, () => 0, {scorchSmoke(){}});
  update();
  assert.equal(fire.instanceCount,8);
  panels.igniteGround(offsetPosition(at, 20, 0), 0, 22);
  update();
  assert.equal(scene.children.length, 2);
  assert.equal(fire.instanceCount,16);
  assert.equal(fire.attributes.aPatch.meshPerAttribute,8);
  assert.deepEqual(fire.attributes.aPatch.updateRanges,[{start:0,count:8}]);
  const roots = fire.attributes.aRoot.array;
  assert.notDeepEqual(roots.slice(0,32),roots.slice(32,64),'each patch has its own flame layout');
  assert.ok(Math.abs(fire.attributes.aPatch.getX(1)+20)<0.01);
  panels.dispose();
  world.wetAt = () => true;
  destruction.hit(hit);
  world.updateDestruction(400);
  assert.equal(destruction.groundFires.length, 0);
});

test('the first ground fire reuses the pre-drawn geometry and is released even when unused', () => {
  for (const ignite of [true, false]) {
    const scene = new THREE.Scene(), panels = new FallingPanels(scene);
    const sample = panels.prepareFire();
    assert.equal(panels.prepareFire(), sample);
    assert.equal(sample.parent, null);
    let disposed = 0;
    sample.children[0].geometry.addEventListener('dispose', () => disposed++);
    if (ignite) {
      panels.igniteGround([1,1], 0, 10);
      panels.igniteGround([1,1], 0, 10);
      assert.equal(scene.children[1], sample);
      assert.equal(scene.children.length, 2);
    }
    panels.dispose();
    assert.equal(disposed, 1);
    assert.equal(scene.children.length, 0);
  }
});

test('extra smoke detail leaves fire count, lifespan and falling slab count unchanged', () => {
  function run(detailed) {
    const scene = new THREE.Scene(), panels = new FallingPanels(scene);
    const hit = { site:{}, at:[1,1], floor:0, height:20, width:12, yaw:0, full:true };
    panels.shed(hit);
    let smoke = 0;
    const fx = {footDustCloud() {}, scorchSmoke() { smoke++; }};
    const counts = [];
    for (let i=0; i<1200; i++) {
      panels.update(0.01, i*10, [1,1], 0, 1, () => 0, fx, detailed);
      if (i===50 || i===1100) counts.push([scene.children.length, panels.mesh.count, scene.children[1].visible]);
    }
    panels.dispose();
    return { smoke, counts };
  }
  const medium = run(false), high = run(true);
  assert.deepEqual(high.counts, medium.counts);
  assert.ok(high.smoke > medium.smoke);
});

test('eight simultaneous collapses share sixty slabs and release the fire slots after the smoke', () => {
  const panels = new FallingPanels(new THREE.Scene());
  const hits = Array.from({length:8}, (_,i) => ({
    site:{}, at:[1,1], floor:i, height:24, width:16, yaw:0, full:true,
  }));
  panels.shedBatch(hits);
  assert.deepEqual(hits.map(h => panels.panels.filter(p => p.base === h.floor).length), [8,8,8,8,7,7,7,7]);
  const step = dt => panels.update(dt,0,[1,1],0,0,()=>0,{footDustCloud(){},scorchSmoke(){}});
  step(12);
  panels.igniteGround([1,1],0,12);
  step(0.01);
  assert.equal(panels.prepareFire().children[0].geometry.instanceCount,8);
  panels.dispose();
});

test('ten slabs fall per collapse with a fixed global cap, hit the ground and expire', () => {
  const scene = new THREE.Scene(), panels = new FallingPanels(scene);
  const event = { site: {}, at: [1, 1], floor: 2, height: 24, width: 16, yaw: 0.5, full: true };
  let landings = 0, smoke = 0;
  const step = () => panels.update(0.05, 0, [1, 1], 0, 2, () => 2, { footDustCloud() { landings++; }, scorchSmoke() { smoke++; } });
  panels.shed(event);
  for (let i = 0; i < 6; i++) step();
  assert.equal(panels.mesh.count, 10);
  const y = panels.mesh.instanceMatrix.array[13];
  for (let i = 0; i < 20; i++) step();
  assert.ok(panels.mesh.instanceMatrix.array[13] < y - 4);
  for (let i = 0; i < 50; i++) panels.shed(event);
  for (let i = 0; i < 6; i++) step();
  assert.equal(panels.mesh.count, 60);
  assert.equal(scene.children.length, 2, 'one fire for repeated hits on one building');
  for (let i = 0; i < 85; i++) step();
  assert.equal(scene.children[1].visible, true);
  for (let i = 0; i < 100; i++) step();
  assert.equal(scene.children[1].visible, false);
  const puffs = smoke;
  for (let i = 0; i < 45; i++) step();
  assert.ok(smoke > puffs, 'smoke outlasts the flames');
  const end = smoke;
  step();
  assert.equal(smoke, end);
  assert.ok(landings > 0);
  assert.equal(panels.mesh.count, 0);
  for (let i = 0; i < 50; i++) panels.shed({ ...event, site: {} });
  step();
  assert.equal(scene.children.length, 2, 'one mesh for all ground flames and one for slabs');
  assert.equal(scene.children[1].children[0].geometry.instanceCount, 40*8, 'fires are capped independently of slabs');
  panels.dispose();
  assert.equal(scene.children.length, 0);
});

test('a dragon takes a mission with its head or feet, even above the street', () => {
  const position = [1,1];
  const game = { vehicle:{position, heading:Math.PI/2}, car:{id:DRAGON_ID}, altitude:140, isFighter:()=>false };
  const board = new Missions(game);
  const reaches = (east,north) => board.reachesMission(offsetPosition(position,east,north));
  assert.ok(reaches(155,20));
  assert.ok(reaches(-50,45));
  assert.ok(!reaches(0,90));
  assert.ok(!reaches(-170,0));
  game.vehicle.heading = 0;
  assert.ok(reaches(0,155));
  assert.ok(!reaches(155,0));
  game.car.id = '01';
  assert.ok(!reaches(0,10));
});

test('returning before the mission tile loads does not reopen the offer until the player leaves and returns', () => {
  const position = [1,1];
  const game = { driving:true, mode:'roam', vehicle:{position,heading:0}, car:{id:DRAGON_ID}, isFighter:()=>false, crime:{},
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
  assert.ok(!game.eventOffer);
  game.vehicle.position = offsetPosition(position,100,0);
  board.updateEvents();
  game.vehicle.position = offsetPosition(position,45,-80);
  board.updateEvents();
  assert.equal(game.eventOffer,'purgatory');
});

test('survival pays for partial minutes exactly once, including a direct exit to the menu', () => {
  for (const [seconds, cash] of [[0, 0], [1, 167], [30, 5000], [60, 10000], [93, 15500]]) {
    const save = {money: 20, hpRatio: 0.6};
    const run = new PurgatoryRun('test', save);
    run.seconds = seconds;
    assert.equal(run.reward, cash);
    assert.equal(run.finish(), cash);
    assert.equal(run.finish(), undefined);
    assert.deepEqual(run.save, {...save, money: 20 + cash});
    assert.equal(save.money, 20);
  }
});

for (const beast of STORY_BEAST_IDS) test(`solo start for ${beast} pays on death without saving the wreck or claiming a job`, () => {
  const position = [1, 1], save = { money: 120, hpRatio: 0.75, position };
  const calls = [];
  const game = {
    car: {id: beast}, vehicle: { position, heading: 0 }, driving: true, mode: 'roam', eventOffer: 'purgatory',
    isDragon: () => true, isFighter: () => false, isMech: () => false, fighterAirborne: () => false, carShoots: () => true,
    snapshot: () => save, beginPurgatory: GameEngine.prototype.beginPurgatory, beginCombatQuiet() {},
    combatLayer: {setTargets() {}}, map: {groundAt: () => 0, world: {beginDestruction() {calls.push('damage');}}},
    players: { id: () => 'online', goOffline: () => calls.push('offline'), claimMission: () => assert.fail() },
    sharedTraffic: {goOffline() {}}, onEventOffer() {}, audio: {fightMusic: set => calls.push(['music', set])}, playerMaxHp: 32000,
    playerMoney: 120, onEventResult: r => calls.push([r.kind, r.cash, r.won]), crime: {}, jobs: {fire:{}, taxi:{}, ambulance:{}, busTour:{}}, wanted: {},
  };
  const board = game.board = new Missions(game);
  board.hideEventBeacons = () => {};
  const id = 'local:purgatory:14/7808/6190:4';
  board.missions = [{id, kind:'purgatory', position}];
  assert.equal(board.offerFor(board.missions[0]).reward, 10000);
  board.activeMissionId = id;
  board.acceptEvent();
  assert.deepEqual(calls, ['offline', 'damage', ['music', 'dragon']]);
  assert.equal(board.savedTaken(), undefined);
  assert.equal(board.canChangeVehicle('01'), false);
  assert.deepEqual(board.sharedUnits(), []);
  assert.equal(game.mode, 'arena');
  game.playerHp = 0;
  game.purgatory.seconds = 78.9;
  assert.equal(game.purgatory.time, '01:18');
  assert.equal(GameEngine.prototype.snapshot.call(game, {}), save);
  board.failMission(); board.endPurgatory();
  assert.deepEqual(calls, ['offline', 'damage', ['music', 'dragon'], ['music', null], ['purgatory', 13150, false]]);
  assert.equal(game.playerMoney, 13270);
  assert.deepEqual(GameEngine.prototype.snapshot.call(game, {}), {...save, money: 13270});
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
