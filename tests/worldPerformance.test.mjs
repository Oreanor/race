import './register-game.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
const { SharedTraffic } = await import('../src/game/net/SharedTraffic.ts');
const { WaterCollisionController } = await import('../src/game/WaterCollisionController.ts');
const { missionRoadSpotInTiles } = await import('../src/game/missionPopulation.ts');
const { offsetMeters } = await import('../src/game/meters.ts');
const { setRangeText, formatRange } = await import('../src/game/hud/indicators.ts');
const { getLang, setLang } = await import('../src/i18n/index.ts');

test('a full parking set skips the road scan until a slot opens', () => {
  const vehicle = { position: [0,0], heading: 0 };
  let roads=0,lots=0;
  const traffic = new SharedTraffic({
    vehicle, layer:()=>null, myId:()=>null, militaryStands:()=>[],
    network:{kerbSpots:()=>{roads++;return [];}},
    lots:()=>{lots++;return [];}, canPark:()=>true,
  });
  traffic.parked=Array.from({length:24},(_,i)=>({id:String(i),spot:String(i),
    controller:{position:offsetMeters(vehicle.position,i*5,350),heading:0}}));
  traffic.park(1);
  assert.deepEqual([roads,lots],[0,0]);
  traffic.parked.pop();
  traffic.park(3200);
  assert.deepEqual([roads,lots],[1,1]);
});

test('parked cars are checked again when nearby obstacles load', () => {
  const vehicle = { position: [0, 0], heading: 0 };
  const lot = offsetMeters(vehicle.position, 0, 400);
  let blocked = false;
  const traffic = new SharedTraffic({
    vehicle, layer: () => null, myId: () => null, militaryStands: () => [],
    network: { kerbSpots: () => [] }, lots: () => [lot], canPark: () => !blocked,
  });
  traffic.park(0);
  assert.ok(traffic.toPark.length > 0);
  blocked = true;
  vehicle.position = offsetMeters(lot, 0, -150);
  traffic.park(1100);
  assert.equal(traffic.parked.length, 0);
});

test('a street\'s parked cars come in a couple a frame, and all of them', () => {
  const vehicle = { position: [0, 0], heading: 0 };
  const lots = Array.from({ length: 6 }, (_, i) => offsetMeters(vehicle.position, i * 30, 200));
  const traffic = new SharedTraffic({
    vehicle, driving: () => true, others: () => [], layer: () => null, myId: () => null, militaryStands: () => [],
    network: { kerbSpots: () => [] }, lots: () => lots, canPark: () => true,
  });
  traffic.drive = () => {};
  const counts = [];
  for (let frame = 0; frame < 20; frame++) { traffic.update(0.02, frame * 20); counts.push(traffic.parked.length); }
  assert.ok(counts.every((n, i) => n - (counts[i - 1] ?? 0) <= 2), counts.join(' '));
  assert.ok(counts.at(-1) >= 12 && !traffic.toPark.length, counts.join(' '));
});

test('distant traffic keeps independent time across three frames and a near transition', () => {
  const calls = [];
  const traffic = new SharedTraffic({
    layer: () => null, vehicle: { position: [0, 0] }, myId: () => null, city: {},
  });
  traffic.spawnAt = Infinity;
  traffic.driven = Array.from({ length: 6 }, (_, id) => ({
    bot: { id: String(id), position: offsetMeters([0, 0], 500, 0), car: {id:'03'} },
    patrol: { pose: {}, step: dt => { calls.push([id, dt]); return {}; } },
  }));
  for (let i=0; i<6; i++) {
    traffic.drive(0.02, i*20);
    assert.equal(calls.length, 2*(i+1));
  }
  assert.equal(new Set(calls.slice(0,6).map(([id])=>id)).size, 6);
  assert.ok(calls.slice(6).every(([,dt])=>dt===0.06));
  const pending = traffic.driven.find(d=>d.farDt===0.02);
  pending.bot.position = [0, 0];
  calls.length = 0;
  traffic.drive(0.02,120);
  assert.deepEqual(calls.find(([id])=>String(id)===pending.bot.id),[Number(pending.bot.id),0.04]);
});

test('mission tile ties are independent of load order and respect filters and long segments', () => {
  const road = coordinates => ({geometry:{type:'MultiLineString',coordinates},properties:{class:'minor'}});
  const first = [road([[[0.001, -1], [0.001, 1]]])];
  const second = [road([[[-0.001, -1], [-0.001, 1]]])];
  const find = (tiles,allowed=()=>true) => missionRoadSpotInTiles(tiles,[0,0],200,allowed);
  const tied = find([first,second]);
  assert.deepEqual(tied, find([second,first]));
  assert.equal(Math.abs(tied[0]), 0.001);
  assert.equal(find([first,second], p => p[0] !== tied[0])[0], -tied[0]);
  const line = Array.from({length:9},(_,i)=>[-1,i-8]);
  line.push([1,0]);
  assert.deepEqual(find([first,[road([line])]]),[0,0]);
  assert.equal(find([[{...first[0],properties:{class:'minor',brunnel:'tunnel'}}]]),null);
});

test('suspended water projection keeps old collision data until a complete replacement', () => {
  const water = new WaterCollisionController();
  const origin = [0, 0], dest = [1, 1];
  const lake = at => ({geometry:{type:'Polygon',coordinates:[Array.from({length:1300},(_,i)=>{
    const angle=i*Math.PI*2/1299;
    return offsetMeters(at,50*Math.cos(angle),50*Math.sin(angle));
  })]}});
  water.collect(origin,[lake(origin)],[]);
  const job = water.collectSteps(dest,[lake(dest)],[]);
  let pauses=0;
  for (const _ of job) {
    pauses++;
    assert.ok(water.near(origin));
    assert.ok(water.inSea(origin,[]));
    assert.ok(!water.near(dest));
  }
  assert.ok(pauses>=4);
  assert.ok(water.near(dest));
  assert.ok(water.inSea(dest,[]));
});

test('cached HUD ranges follow units, visibility and language without delaying updates', () => {
  const element = { textContent:'' }, lang = getLang();
  globalThis.document = { documentElement: { lang } };
  try {
    for(const l of ['en','ru']){
      setLang(l);
      for(const n of [999.8,1000,1001,1051,100000,100001,999.8]){
        setRangeText(element,n);
        assert.equal(element.textContent,formatRange(n));
      }
      setRangeText(element,null);
      assert.equal(element.textContent,'');
      setRangeText(element,999.8);
      assert.equal(element.textContent,formatRange(999.8));
    }
  } finally {
    setLang(lang);
    delete globalThis.document;
  }
});
