import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BuildingCollisions } from '../src/game/BuildingCollisions.ts';
import { TrafficRoadNetwork, steerTrafficBot } from '../src/game/TrafficBots.ts';
import { metersBetween, offsetPosition, resolveVehicleCollision } from '../src/game/VehicleController.ts';

const origin = [-8.42, 40.2];
const at = (x, y) => offsetPosition(origin, x, y);

test('a shared wall candidate list agrees with independent probes across cell boundaries', () => {
  const fast = new BuildingCollisions(), reference = new BuildingCollisions();
  const blocks = [-42, -20, 0, 17, 39].map(x => [[at(x,-24), at(x+8,-24), at(x+8,22), at(x,22)]]);
  fast.update(origin, blocks);
  reference.update(origin, blocks);
  // Force the per-probe lookup used for long moves for every comparison.
  reference.sweepCandidates = () => undefined;
  for (let i=0; i<500; i++) {
    const from = at(i*13%96-48, i*19%61-30);
    const to = offsetPosition(from, i%11-5, i%7-3);
    const clearance = i%2 ? 0 : { altitude: 0, stepAltitude: 0, height: 2, width: 3, length: 10, pitch: 0 };
    const args = [from, to, i*0.17, 1, clearance];
    assert.equal(fast.blocked(...args), reference.blocked(...args));
    assert.deepEqual(fast.resolve(...args), reference.resolve(...args));
  }
});

test('nearest road perimeter search matches a full scan including exclusions and minimum distance', () => {
  const roads = new TrafficRoadNetwork();
  roads.addFeatures([-50, -19, 0, 42, 80].map(y => ({
    properties: { class:'minor' }, geometry: { type:'LineString', coordinates:[at(-140,y), at(140,y+20)] },
  })));
  roads.flushRebuild();
  const nodes = [...roads.nodes.values()];
  const excluded = new Set(nodes.filter((_,i)=>i%5===0).map(n=>n.id));
  for (let i=0; i<120; i++) {
    const p = at(i*17%451-225, i*31%311-155);
    const limit = i%2 ? 500 : 70, min = i%23;
    const exact = nodes.filter(n=>!excluded.has(n.id)).map(n=>metersBetween(n.position,p))
      .filter(d=>d>=min && d<limit).sort((a,b)=>a-b)[0];
    const found = roads.nearest(p,excluded,min,limit);
    assert.equal(found ? metersBetween(found.position,p) : undefined, exact);
  }
});

test('peer pruning preserves the weighted preference for a slightly farther player', () => {
  const bot = { id:'bot', mood:'hunt', position:origin, repathAt:Infinity };
  const peers = [{ id:'car', position:at(0, 90), alive:true }, { id:'player', position:at(0, 100), alive:true }];
  steerTrafficBot(bot, new TrafficRoadNetwork(), peers);
  assert.equal(bot.huntId, 'player');
  bot.mood = 'explore';
  steerTrafficBot(bot, new TrafficRoadNetwork(), peers);
  assert.equal(bot.huntId, 'car');
});

test('vehicle rejection allows wide bodies, rotations and non-unit scales', () => {
  const wide = { position:origin, speed:0, length:2, width:10, heading:0 };
  const rotated = { ...wide, position:at(5, 0), heading:Math.PI/2 };
  assert.ok(resolveVehicleCollision(wide, rotated));
  assert.equal(resolveVehicleCollision(wide, rotated, 0.5), null);
  assert.ok(resolveVehicleCollision(wide, { ...wide, position:at(0, 3) }, 2));
});
