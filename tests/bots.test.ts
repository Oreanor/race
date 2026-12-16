import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Awareness, type Sensed } from '../src/game/ai/Awareness.ts';
import { BotBrain, type Temper } from '../src/game/ai/BotBrain.ts';
import { Squad } from '../src/game/ai/Squad.ts';
import { Hunters } from '../src/game/ai/Hunters.ts';
import { coverFrom, vantageOn, type TacticalWorld } from '../src/game/ai/tactical.ts';
import { eastNorth, metersBetween } from '../src/game/meters.ts';
import { offsetPosition, type Position } from '../src/game/VehicleController.ts';
import type { TrafficBot } from '../src/game/TrafficBots.ts';

const origin: Position = [-8.8, 40.15];
const at = (east: number, north: number) => offsetPosition(origin, east, north);
const who = (id: string, east: number, north: number, more: Partial<Sensed> = {}): Sensed => ({ id, position: at(east, north), altitude: 0, ...more });
const senses = { sight: 200, near: 30, cone: 1, hearing: 1, memoryMs: 8000 };
const temper: Temper = { courage: 1, reach: 130, standoff: 20, searchMs: 6000, searchRadius: 28, stuckMs: 4000, playerBias: 10, alone: 'fight', breaks: 1 };
const nothing = () => false;
/** a house, as a box in metres round `origin`: what stands in it, what it hides */
const house = (west: number, south: number, east: number, north: number): TacticalWorld => {
  const inside = (p: Position) => { const d = eastNorth(origin, p); return d.east > west && d.east < east && d.north > south && d.north < north; };
  return {
    open: p => !inside(p),
    blocked: (from, to) => {
      for (let i = 0; i <= 40; i++) if (inside([from[0] + (to[0] - from[0]) * i / 40, from[1] + (to[1] - from[1]) * i / 40])) return true;
      return false;
    },
  };
};

test('a bot sees what is before it and not behind a house, keeps the place it lost somebody at, hears shots, and forgets', () => {
  const mind = new Awareness(senses);
  const me = { position: origin, heading: 0 };
  const ahead = who('ahead', 0, 150), behind = who('behind', 0, -100), close = who('close', 0, -20), hidden = who('hidden', 20, 100);
  mind.look(0, me, [ahead, behind, close, hidden], other => other.id === 'hidden');
  assert.deepEqual([...mind.contacts.keys()].sort(), ['ahead', 'close']);
  assert.ok(mind.contacts.get('ahead')!.visible);
  // round a corner: it is known still, where it was last seen
  mind.look(1000, me, [who('ahead', 60, 150), close], other => other.id === 'ahead');
  const lost = mind.contacts.get('ahead')!;
  assert.equal(lost.visible, false);
  assert.ok(metersBetween(lost.position, ahead.position) < 0.01);
  // a shot behind its back, in earshot: it knows who and where; one too far off it does not hear
  assert.equal(mind.hear(1500, origin, { position: behind.position, reach: 150, source: behind }), true);
  assert.equal(mind.contacts.get('behind')!.heardAt, 1500);
  assert.equal(mind.hear(1500, origin, { position: at(0, 900), reach: 150, source: who('far', 0, 900) }), false);
  assert.equal(mind.contacts.has('far'), false);
  // a blast with nobody to put to it: somewhere to go and look
  mind.hear(1600, origin, { position: at(80, 0), reach: 300 });
  assert.ok(mind.noise && metersBetween(mind.noise.position, at(80, 0)) < 0.01);
  // a hit is known for where it came from, seen or not, and fades
  mind.hurt(2000, who('sniper', -90, -90), 0.2);
  assert.equal(mind.lastAttacker(2500)?.id, 'sniper');
  mind.fade(8000);
  assert.ok(mind.hurtLately > 0.09 && mind.hurtLately < 0.11);
  // not seen or heard of for long enough: gone from its mind (and one that is no more, at once)
  mind.look(9000, me, [close], nothing);
  mind.fade(9100, id => id !== 'sniper');
  assert.equal(mind.contacts.has('sniper'), false);
  mind.fade(20000);
  assert.deepEqual([...mind.contacts.keys()], ['close']);
  // (a noise it has not been to look at yet stays with it longer: it may be a long walk)
  assert.ok(mind.noise);
  mind.fade(100000);
  assert.equal(mind.noise, null);
});

test('a bot goes from its rounds to a fight, to where it lost its target, looks about there, and gives up', () => {
  const brain = new BotBrain('a', senses, temper, 3);
  const me = { position: origin, heading: 0, hp: 1 };
  let now = 0;
  assert.deepEqual(brain.think(now, me), { state: 'patrol', target: null, goTo: null, stop: 0, fire: false, fled: false });
  const player = who('player', 0, 100, { player: true });
  now = 500;
  brain.look(now, me, [player], nothing);
  let order = brain.think(now, me);
  assert.equal(order.state, 'combat');
  assert.equal(order.target?.id, 'player');
  assert.ok(order.fire && order.stop === temper.standoff && metersBetween(order.goTo!, player.position) < 0.01);
  // the player drives off round a corner: for a moment it presses on, then goes to look where they were
  const gone = who('player', 300, 100, { player: true });
  const states = new Set<string>();
  for (; now < 4000; now += 200) {
    brain.look(now, me, [gone], () => true);
    order = brain.think(now, me);
    states.add(order.state);
  }
  assert.deepEqual([...states], ['combat', 'alert']);
  assert.ok(!order.fire && metersBetween(order.goTo!, player.position) < 0.01, 'to where it last saw them, not where they are');
  // there: it looks about, a few places round the spot, then back to its rounds with nobody on its mind
  const there = { position: player.position, heading: 0, hp: 1 };
  const looked: Position[] = [];
  let gaveUp = 0;
  for (; now < 20000 && !gaveUp; now += 200) {
    brain.look(now, there, [gone], () => true);
    order = brain.think(now, there);
    if (order.state === 'patrol') gaveUp = now;
    else if (order.goTo && !looked.some(p => metersBetween(p, order.goTo!) < 1)) looked.push(order.goTo);
  }
  assert.ok(gaveUp > 4000 + temper.searchMs - 500 && gaveUp < 4000 + temper.searchMs + 1500, `gave up at ${gaveUp}`);
  assert.ok(looked.length >= 4, `looked in ${looked.length} places`);
  assert.ok(looked.every(p => metersBetween(p, player.position) <= temper.searchRadius + 1));
  assert.equal(order.target, null);
  // a blast nobody can be put to: it goes to look at that too
  brain.hear(now, there.position, { position: at(120, 0), reach: 400 });
  order = brain.think(now, there);
  assert.ok(order.state === 'alert' && metersBetween(order.goTo!, at(120, 0)) < 0.01);
});

test('a look in a crowd still takes in a player, not only the nearest few', () => {
  const mind = new Awareness(senses);
  const me = { position: origin, heading: 0 };
  const crowd = Array.from({ length: 8 }, (_, i) => who(`mob-${i}`, 8 * Math.sin(i), 12 + i * 4));
  const player = who('player', 40, 80, { player: true });
  mind.look(0, me, [...crowd, player], nothing);
  assert.ok(mind.contacts.has('player'), 'the player is seen among nearer bystanders');
  assert.ok(mind.contacts.get('player')!.visible);
});

test('a bot picks whom to go for: who is hitting it and who is nearly done for before who is merely nearest', () => {
  const me = { position: origin, heading: 0, hp: 1 };
  const brain = new BotBrain('a', senses, { ...temper, playerBias: 0 });
  const bystander = who('bystander', 0, 40), shooter = who('shooter', 0, 120);
  brain.look(0, me, [bystander, shooter], nothing);
  assert.equal(brain.think(0, me).target?.id, 'bystander');
  brain.hurt(100, origin, shooter, 0.1);
  assert.equal(brain.think(100, me).target?.id, 'shooter');
  // …and it stays on them, not hopping to whoever is a step nearer
  brain.look(400, me, [who('bystander', 0, 30), shooter], nothing);
  assert.equal(brain.think(400, me).target?.id, 'shooter');
  // of two as near, the one nearly done for; a player before another, by as much as its temper says
  const weak = new BotBrain('b', senses, { ...temper, playerBias: 0 });
  weak.look(0, me, [who('fresh', 30, 80), who('spent', -30, 80, { hp: 0.15 })], nothing);
  assert.equal(weak.think(0, me).target?.id, 'spent');
  const keen = new BotBrain('c', senses, { ...temper, playerBias: 30 });
  keen.look(0, me, [who('tank', 0, 60), who('player', 0, 90, { player: true })], nothing);
  assert.equal(keen.think(0, me).target?.id, 'player');
  // a dragon's bias: the player still, even if a nearer tank has just hit it
  const dragon = new BotBrain('d', senses, { ...temper, playerBias: 70 });
  dragon.look(0, me, [who('tank', 0, 60), who('player', 0, 90, { player: true })], nothing);
  dragon.hurt(50, origin, who('tank', 0, 60), 0.04);
  assert.equal(dragon.think(50, me).target?.id, 'player');
});

test('a bot badly hurt falls back to its mates and comes again once; alone it fights on, or runs for good', () => {
  const foe = who('player', 0, 60, { player: true });
  const timid = { ...temper, courage: 0.35 };
  const run = (brain: BotBrain, hp: number, until: number, moved: (order: ReturnType<BotBrain['think']>) => void = () => {}) => {
    const states: string[] = [];
    let position = origin;
    for (let now = 0; now <= until; now += 200) {
      const me = { position, heading: 0, hp };
      brain.look(now, me, [foe], nothing);
      if (now % 1000 === 0) brain.hurt(now, position, foe, 0.03);
      const order = brain.think(now, me);
      if (states.at(-1) !== order.state) states.push(order.state);
      moved(order);
      // it gets to where it is sent
      if (order.state === 'retreat' && order.goTo) position = order.goTo;
    }
    return states;
  };
  // whole, it fights; alone and of the kind that stands, it fights on however hurt
  assert.deepEqual(run(new BotBrain('a', senses, timid), 1, 3000), ['combat']);
  assert.deepEqual(run(new BotBrain('a', senses, timid), 0.4, 3000), ['combat']);
  // alone and of the kind that runs: off, for good, away from what hurt it
  let away = 0, fled = false;
  const states = run(new BotBrain('a', senses, { ...timid, alone: 'flee' }), 0.4, 20000, order => {
    fled ||= order.fled;
    if (order.goTo) away = Math.max(away, metersBetween(order.goTo, foe.position));
  });
  assert.deepEqual(states, ['combat', 'retreat']);
  assert.ok(fled && away > 110, `it makes off ${away.toFixed(0)} m from them`);
  // with mates about it holds where alone it would break…
  const squad = new Squad({ attackers: 9, call: 400, turnMs: 6000 });
  for (const id of ['m1', 'm2', 'm3', 'm4']) squad.report(0, { id, position: at(10, -10), standoff: 20, fights: true, target: null, pressed: false });
  const held = new BotBrain('a', senses, timid, 0, squad);
  held.look(0, { position: origin, heading: 0 }, [foe], nothing);
  held.think(0, { position: origin, heading: 0, hp: 0.6 });
  assert.equal(held.state, 'combat');
  assert.ok(held.morale > 0.25);
  // …and worse hurt it falls back out of sight, gathers itself by them, and comes again: once
  const pair = new Squad({ attackers: 9, call: 400, turnMs: 6000 });
  const cover = at(40, -40);
  const brain = new BotBrain('a', senses, timid, 0, pair, { cover: () => cover });
  const seen: string[] = [];
  let rallied: Position | null = null;
  let position = origin;
  for (let now = 0; now <= 30000; now += 200) {
    pair.report(now, { id: 'mate', position: at(-60, -80), standoff: 20, fights: true, target: null, pressed: false });
    const me = { position, heading: 0, hp: 0.3 };
    brain.look(now, me, [foe], nothing);
    const order = brain.think(now, me);
    if (seen.at(-1) !== order.state) seen.push(order.state);
    if (order.state === 'retreat') { assert.equal(order.goTo, cover); assert.equal(order.fire, false); position = cover; }
    if (order.state === 'regroup') rallied = order.goTo;
  }
  assert.deepEqual(seen, ['combat', 'retreat', 'regroup', 'combat']);
  assert.ok(rallied && metersBetween(rallied, at(-60, -80)) < 1, 'it gathers itself where its mate is');
});

test('a squad presses one enemy a few at a time: the rest go round its flanks, each to a place of its own, and take their turn', () => {
  const squad = new Squad({ attackers: 2, call: 400, turnMs: 3000 });
  const foe = who('player', 0, 0, { player: true });
  const ids = ['a', 'b', 'c', 'd', 'e'];
  const brains = ids.map((id, i) => new BotBrain(id, { ...senses, cone: Math.PI }, temper, i * 7, squad));
  const places = ids.map((_, i) => at(-12 + i * 6, -80 - i * 4));
  const step = (now: number) => brains.map((brain, i) => {
    const me = { position: places[i], heading: 0, hp: 1 };
    brain.look(now, me, [foe], nothing);
    return brain.think(now, me);
  });
  let orders = step(0);
  for (let now = 200; now <= 1200; now += 200) orders = step(now);
  const pressing = () => ids.filter((_, i) => orders[i].state === 'combat');
  const first = pressing();
  assert.equal(first.length, 2);
  assert.equal(orders.filter(order => order.state === 'reposition').length, 3);
  // those pressing fire; those waiting hold their fire and stand further off, out on both sides
  for (const order of orders) assert.equal(order.fire, order.state === 'combat');
  const bearing = (p: Position) => { const d = eastNorth(foe.position, p); return Math.atan2(d.east, d.north); };
  const apart = (a: number, b: number) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
  for (const [i, order] of orders.entries()) {
    const range = metersBetween(order.goTo!, foe.position);
    assert.ok(order.state === 'combat' ? Math.abs(range - 20) < 1 : range > 35, `${ids[i]} stands ${range.toFixed(0)} m off`);
    for (const other of orders.slice(i + 1)) assert.ok(apart(bearing(order.goTo!), bearing(other.goTo!)) > 0.55, 'nobody in anybody else\'s line');
  }
  const front = Math.atan2(orders.filter(o => o.state === 'combat').reduce((s, o) => s + Math.sin(bearing(o.goTo!)), 0),
    orders.filter(o => o.state === 'combat').reduce((s, o) => s + Math.cos(bearing(o.goTo!)), 0));
  const sides = orders.filter(o => o.state === 'reposition').map(o => Math.sign(Math.atan2(Math.sin(bearing(o.goTo!) - front), Math.cos(bearing(o.goTo!) - front))));
  assert.ok(sides.includes(1) && sides.includes(-1), 'they come round both sides');
  // its turn over, one steps back for another
  for (let now = 1400; now <= 5200; now += 200) orders = step(now);
  const second = pressing();
  assert.equal(second.length, 2);
  assert.notDeepEqual(second, first);
  // one of those waiting that is being shot at shoots back all the same
  const waiting = ids.findIndex((_, i) => orders[i].state === 'reposition');
  brains[waiting].hurt(5300, places[waiting], foe, 0.05);
  orders = step(5400);
  assert.ok(orders[waiting].fire);
  // one knocked out: its place goes to another, and the rest feel it
  const down = ids.indexOf(pressing()[0]);
  brains[down].dies(5500);
  brains.splice(down, 1); places.splice(down, 1); ids.splice(down, 1);
  for (let now = 5600; now <= 6400; now += 200) orders = step(now);
  assert.equal(pressing().length, 2);
  assert.equal(squad.fallenLately(6400), 1);
});

test('one of a squad that sees the enemy has those in call come to where it is; those out of call hear nothing', () => {
  const squad = new Squad({ attackers: 3, call: 300, turnMs: 6000 });
  const foe = who('player', 0, 0, { player: true });
  const scout = new BotBrain('scout', senses, temper, 0, squad);
  const near = new BotBrain('near', senses, temper, 1, squad), far = new BotBrain('far', senses, temper, 2, squad);
  const nearAt = at(200, -150), farAt = at(900, 0);
  let nearOrder = near.think(0, { position: nearAt, heading: 0, hp: 1 });
  for (let now = 0; now <= 1000; now += 200) {
    scout.look(now, { position: at(0, -60), heading: 0 }, [foe], nothing);
    scout.think(now, { position: at(0, -60), heading: 0, hp: 1 });
    nearOrder = near.think(now, { position: nearAt, heading: 0, hp: 1 });
    assert.equal(far.think(now, { position: farAt, heading: 0, hp: 1 }).state, 'patrol');
  }
  // told, not seeing for itself: it comes to look, and does not fire at what it cannot see
  assert.equal(nearOrder.state, 'alert');
  assert.ok(!nearOrder.fire && metersBetween(nearOrder.goTo!, foe.position) < 0.01);
});

test('cover is a place a house hides from the threat, a corner of it for choice; a vantage has a clear line at about the right range', () => {
  // a house 30 m square, north-east of the bot; the threat is beyond it
  const town = house(10, 10, 40, 40);
  const threat = at(25, 90);
  const cover = coverFrom(origin, threat, town)!;
  assert.ok(cover && town.open(cover) && town.blocked(cover, threat));
  assert.ok(metersBetween(origin, cover) <= 71 && metersBetween(cover, threat) >= metersBetween(origin, threat) * 0.8);
  // open ground all round: nowhere to hide
  assert.equal(coverFrom(origin, threat, { open: () => true, blocked: () => false }), null);
  // from behind the house there is no line to the target: the vantage is somewhere that has one, in reach
  const hiding = at(25, 0), target = at(25, 70);
  assert.ok(town.blocked(hiding, target));
  const vantage = vantageOn(hiding, target, hiding, 40, 90, town)!;
  assert.ok(vantage && town.open(vantage) && !town.blocked(vantage, target));
  const range = metersBetween(vantage, target);
  assert.ok(range <= 90 && range >= 20, `it stands ${range.toFixed(0)} m off`);
  assert.equal(vantageOn(hiding, target, hiding, 40, 90, { open: () => true, blocked: () => true }), null);
});

test('a driver after the player chases what it sees, looks where it lost them and gives up; a timid one runs for good', () => {
  const bot = (id: string, seed: number): TrafficBot => ({ id, car: { id: 'sedan' }, position: [...origin] as Position, heading: 0, routeSeed: seed,
    route: [], routeIndex: 1, mood: 'hunt', huntId: 'player', huntRange: 50, goal: null } as unknown as TrafficBot);
  const player = (east: number, north: number): Sensed => ({ id: 'player', position: at(east, north), altitude: 0, player: true });
  const hunters = new Hunters(() => false);
  const car = bot('t1', 5);
  // in plain sight, near: straight at them
  let drive = hunters.drive(0, car, player(0, 60), 1, nothing);
  assert.ok(drive.state === 'combat' && drive.direct && metersBetween(drive.prey!, at(0, 60)) < 0.01 && !drive.over);
  assert.equal(hunters.last('t1'), drive);
  // the player gets away behind the houses: it drives to where it last saw them, by its goal
  let now = 200;
  for (; now <= 4000; now += 200) drive = hunters.drive(now, car, player(400, 300), 1, () => true);
  assert.equal(drive.state, 'alert');
  assert.ok(drive.prey == null && !drive.fire && car.goalLocked && metersBetween(car.goal!, at(0, 60)) < 0.01);
  // a shot heard on the way: it knows where from, and makes for there
  hunters.hear(now, { position: at(150, 60), reach: 400, source: player(150, 60) });
  for (const until = now + 1000; now <= until; now += 200) drive = hunters.drive(now, car, player(400, 300), 1, () => true);
  assert.ok(metersBetween(car.goal!, at(150, 60)) < 36, 'it turns to where the shot came from');
  // there, and nobody: it looks about a while and goes back to being traffic, to be set off again another day
  car.position = at(150, 60);
  for (; now <= 40000 && !drive.over; now += 200) drive = hunters.drive(now, car, player(400, 300), 1, () => true);
  assert.ok(drive.over && now < 30000, `gave up at ${now}`);
  assert.ok(car.mood === 'explore' && car.goal == null && !car.goalLocked && !hunters.ranOff('t1') && hunters.last('t1') === undefined);
  // seen again before it gave up, it would have been after them at once
  const keen = bot('t2', 5);
  hunters.drive(0, keen, player(0, 60), 1, nothing);
  for (now = 200; now <= 4000; now += 200) drive = hunters.drive(now, keen, player(0, 150), 1, () => true);
  assert.equal(drive.state, 'alert');
  drive = hunters.drive(now + 400, keen, player(0, 150), 1, nothing);
  drive = hunters.drive(now + 800, keen, player(0, 150), 1, nothing);
  assert.ok(drive.state === 'combat' && !keen.goalLocked && metersBetween(drive.prey!, at(0, 150)) < 0.01);
  // drivers differ: shot up, some see it through and some are off for good, and stay off
  const outcomes = new Set<string>();
  for (let seed = 1; seed <= 24; seed++) {
    const pack = new Hunters(() => false);
    const one = bot(`c${seed}`, seed);
    let last = pack.drive(0, one, player(0, 40), 0.45, nothing);
    for (let t = 200; t <= 3000 && !last.over; t += 200) {
      pack.struck(one.id, 0.05);
      last = pack.drive(t, one, player(0, 40), 0.45, nothing);
    }
    outcomes.add(last.over ? 'ran' : 'fights');
    assert.equal(pack.ranOff(one.id), last.over);
    if (last.over) assert.ok(one.mood === 'explore' && metersBetween(one.goal!, at(0, 40)) > 500, 'it makes off the other way');
  }
  assert.deepEqual([...outcomes].sort(), ['fights', 'ran']);
});

test('several drivers after the player: two press, the others go round and hold their fire till their turn', () => {
  const hunters = new Hunters(() => true);
  const cars = [0, 1, 2, 3].map(i => ({ id: `t${i}`, car: { id: 'sedan' }, position: at(-9 + i * 6, -70 - i * 5), heading: 0, routeSeed: 500 + i * 31,
    route: [], routeIndex: 1, mood: 'hunt', huntId: 'player', huntRange: 70, goal: null } as unknown as TrafficBot));
  const player: Sensed = { id: 'player', position: at(0, 0), altitude: 0, player: true };
  let drives = cars.map(car => hunters.drive(0, car, player, 1, nothing));
  // (a few seconds on: at first each is still smarting from what set it off, and shoots back)
  for (let now = 200; now <= 5000; now += 200) drives = cars.map(car => hunters.drive(now, car, player, 1, nothing));
  const pressing = drives.filter(drive => drive.state === 'combat');
  const waiting = drives.filter(drive => drive.state === 'reposition');
  assert.equal(pressing.length, 2);
  assert.equal(waiting.length, 2);
  assert.ok(pressing.every(drive => drive.fire && drive.prey) && waiting.every(drive => !drive.fire && !drive.prey));
  // those waiting are sent out to the sides, a good way off the player, not onto each other
  const goals = cars.filter((_, i) => drives[i].state === 'reposition').map(car => car.goal!);
  assert.ok(goals.every(goal => metersBetween(goal, player.position) > 55) && metersBetween(goals[0], goals[1]) > 30);
});
