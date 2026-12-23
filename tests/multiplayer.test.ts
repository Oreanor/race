import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import WebSocket from 'ws';
import { FIGHTER_ID } from '../src/game/Fighter.ts';
import { LIGHTNING_DAMAGE, SAUCER_ID } from '../src/game/Saucer.ts';
import { MissionStore } from '../server/MissionStore.ts';
import { HUNTER_ID, MECH_ID, WORM_ID } from '../src/game/mech/MechSpec.ts';
import { WormHoles } from '../server/WormHoles.ts';
import { archBiteAhead, swipeSide, WORM_ARCH_BITE, WormDrive } from '../src/game/mech/Worm.ts';
import { offsetPosition } from '../src/game/VehicleController.ts';
import type { CarPose, RailSegment } from '../src/game/Trains.ts';
import { NET_PATH, NET_VERSION, readWalkerPose, type ClientMessage, type ServerMessage, type TrafficCar } from '../src/net/protocol.ts';
import type { WorldBlast, WorldDamage, WorldTrace } from '../src/net/worldDamage.ts';

async function until<T>(read: () => T | undefined, label: string) {
  const end = Date.now() + 4000;
  while (Date.now() < end) {
    const result = read();
    if (result !== undefined) return result;
    await delay(15);
  }
  throw new Error(`Timed out waiting for ${label}`);
}

test('nearby players share mission claims, damage, and a moving train with its fire and derailment', { timeout: 15_000 }, async (t) => {
  const reservation = createServer().listen(0, '127.0.0.1');
  await once(reservation, 'listening');
  const address = reservation.address();
  assert(address && typeof address !== 'string');
  const { port } = address;
  reservation.close();
  await once(reservation, 'close');

  const data = mkdtempSync(join(tmpdir(), 'mp-data-'));
  t.after(() => rmSync(data, { recursive: true, force: true }));
  const relay = spawn(process.execPath, ['--experimental-strip-types', 'server/multiplayer.ts'], {
    env: { ...process.env, MP_PORT: String(port), MP_TUNNEL: '0', MP_DATA_DIR: data },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  t.after(() => { relay.kill(); });
  let log = '';
  relay.stdout.on('data', chunk => { log += chunk; });
  relay.stderr.on('data', chunk => { log += chunk; });
  await until(() => log.includes(String(port)) || relay.exitCode != null ? true : undefined, 'relay startup');
  assert.equal(relay.exitCode, null, log);

  const p: [number, number] = [-8.42, 40.2];
  const state = (at = p, car = '01'): ClientMessage => ({ t: 'state', p: at, a: 100, h: 0, s: 0, pt: 0, rl: 0, hp: 100, car, busy: false });
  async function connect(name: string, at = p) {
    const socket = new WebSocket(`ws://127.0.0.1:${port}${NET_PATH}`);
    const received: ServerMessage[] = [];
    t.after(() => socket.terminate());
    socket.on('message', raw => received.push(JSON.parse(raw.toString())));
    await once(socket, 'open');
    assert.match(socket.extensions, /permessage-deflate/);
    const send = (message: ClientMessage) => socket.send(JSON.stringify(message));
    const next = <K extends ServerMessage['t']>(kind: K, condition: (msg: Extract<ServerMessage, { t: K }>) => boolean = () => true) =>
      until(() => received.find((msg): msg is Extract<ServerMessage, { t: K }> =>
        msg.t === kind && condition(msg as Extract<ServerMessage, { t: K }>)), kind);
    send({ t: 'hello', v: NET_VERSION, name, car: '01' });
    const { id } = await next('welcome');
    send(state(at));
    await next('snap', snap => snap.players.some(player => player.id === id));
    return { id, send, next, received };
  }

  const [a, b] = await Promise.all([connect('A'), connect('B')]);
  const marker = 'm:arena:14/7808/6190:4';
  a.send({ t: 'claim-mission', id: marker, p, attempt: 9 });
  b.send({ t: 'claim-mission', id: marker, p });
  const results = await Promise.all([a.next('claim-result'), b.next('claim-result')]);
  assert.equal(results.filter(result => result.ok).length, 1);
  assert.equal(results[0].attempt, 9);
  assert.equal(results.find(result => !result.ok)?.unavailable, undefined);
  const farMarker = 'm:fire:14/7808/6190:9';
  a.send({ t: 'claim-mission', id: farMarker, p: [10, 10], attempt: 10 });
  const denied = await a.next('claim-result', msg => msg.attempt === 10);
  assert.equal(denied.ok, false);
  assert.equal(denied.unavailable, true, 'a distant marker stays available');
  assert.deepEqual([...new MissionStore(data).taken], [marker], 'already durable at acknowledgement');
  const [owner, guest] = results[0].ok ? [a, b] : [b, a];
  await guest.next('mission-claimed', msg => msg.ids.includes(marker));

  const fleet: TrafficCar[] = [
    {car:'39', hp:12000}, {car:'39', hp:14000}, {car:'37', hp:10001},
    {car:'37', hp:32000}, {car:'37', hp:0}, {car:'39', hp:14001},
  ].map((car, i) => ({...car, id:`${owner.id}:test${i}`, p, h:0, s:0}));
  owner.send({ t: 'traffic', cars: fleet });
  const replicas = await guest.next('traffic', msg => msg.cars.some(car => car.id === fleet[0].id));
  assert.deepEqual(replicas.cars.map(car => car.hp), [12000, 14000, 10001, 32000, 0, 14000]);

  const driver: TrafficCar = { id: owner.id + ':t1', p, car: '25', h: 0, s: 0, hp: 100, horn: 'insistent' };
  owner.send({ t: 'traffic', cars: [driver, { ...driver, id: owner.id + ':t2', horn: 'double' },
    { ...driver, id: owner.id + ':k3', pk: 1 }, { ...driver, id: owner.id + ':t4', hp: 0 }] });
  const queue = await guest.next('traffic', msg => msg.cars[0]?.id === driver.id);
  assert.deepEqual(queue.cars.map(car => car.horn), ['insistent', 'double', undefined, undefined]);

  const fighter: TrafficCar = { id: `${owner.id}:jet`, p, car: FIGHTER_ID, h: 0, s: 50, hp: 200,
    team: 'red', fighter: { altitude: 150, pitch: 0.1, roll: -0.3 } };
  const ally: TrafficCar = { ...fighter, id: `${owner.id}:ally`, team: 'blue' };
  const mech: TrafficCar = { ...driver, id: `${owner.id}:arena-0`, car: MECH_ID, team: 'red', shield: true };
  const hunter: TrafficCar = { ...mech, id: owner.id + ':heli', car: HUNTER_ID, city: { altitude: 132, pitch: 0.1 } };
  owner.send({ t: 'traffic', cars: [{ ...fighter, shield: true }, ally, mech,
    { ...mech, id: `${owner.id}:down`, hp: 0 }, { ...mech, id: `${owner.id}:friend`, team: 'blue' },
    hunter, { ...hunter, id: owner.id + ':wing', team: 'blue' }] });
  const traffic = await guest.next('traffic', msg => msg.cars.some(car => car.id === fighter.id));
  assert.deepEqual(traffic.cars[0].fighter, fighter.fighter);
  assert.equal(traffic.cars[1].team, 'blue');
  assert.deepEqual(traffic.cars.map(car => car.shield), [undefined, undefined, true, undefined, undefined, undefined, undefined]);
  assert.deepEqual(traffic.cars.slice(-2).map(c => [c.team, c.city]), [['red', hunter.city], ['blue', hunter.city]]);
  guest.send({ t: 'thit', id: ally.id, dmg: 240 });
  guest.send({ t: 'thit', id: fighter.id, dmg: 240 });
  const hit = await owner.next('thit');
  assert.deepEqual(hit, { t: 'thit', id: fighter.id, from: guest.id, dmg: 240 });
  guest.send({ t: 'hit', id: owner.id, lightning: true });
  assert.equal((await owner.next('hit')).lightning, undefined, 'only a saucer can discharge lightning');
  guest.send(state(p, SAUCER_ID));
  guest.send({ t: 'hit', id: owner.id, lightning: true });
  assert.equal((await owner.next('hit', msg => !!msg.lightning)).dmg, LIGHTNING_DAMAGE);
  guest.send({ t: 'thit', id: fighter.id, dmg: 999, lightning: true });
  assert.equal((await owner.next('thit', msg => !!msg.lightning)).dmg, LIGHTNING_DAMAGE);
  guest.send(state());
  owner.send({ t: 'traffic', cars: [{ ...fighter, hp: 0 }] });
  await guest.next('traffic', msg => msg.cars.some(car => car.id === fighter.id && car.hp === 0));

  const mark: WorldDamage = { kind: 'surface', at: p, altitude: 105, normal: [0, 0, 1], hole: 1.5, scorch: 3, wall: true };
  const tracer: WorldTrace = { kind: 'trace', at: p, altitude: 120, end: p, endAltitude: 105, weapon: 'laser' };
  const blast: WorldBlast = { kind: 'blast', at: p, altitude: 105, on: 'wall', size: 2.2, from: offsetPosition(p, 0, -80), fromAltitude: 110 };
  guest.send({ t: 'world-damage', changes: [mark, tracer, blast] });
  assert.deepEqual((await owner.next('world-damage')).changes, [mark, tracer, blast]);
  // a newcomer gets the marks left, not the shots and bursts long over; and the missions taken, as a fresh list
  const newcomer = await connect('C', [-8.5, 40.25]);
  owner.send({ t: 'traffic', cars: [] });
  await guest.next('traffic', msg => msg.from === owner.id && !msg.cars.length);
  await newcomer.next('mission-claimed', msg => msg.reset === true && msg.ids.includes(marker));
  newcomer.send(state(p));
  assert.deepEqual((await newcomer.next('world-damage')).changes, [mark]);
  // a mission its player drops is free again, for everybody
  owner.send({ t: 'mission-done', id: marker, hold: false });
  await newcomer.next('mission-open', msg => msg.ids.includes(marker));
  newcomer.send({ t: 'claim-mission', id: marker, p });
  assert.equal((await newcomer.next('claim-result', msg => msg.id === marker)).ok, true);
  // one played through is out of the game for good, kept on disk across restarts
  newcomer.send({ t: 'mission-done', id: marker, hold: true });
  assert.deepEqual([...new MissionStore(data).taken], [marker]);
  assert.equal(newcomer.received.filter(msg => msg.t === 'mission-open' && msg.ids.includes(marker)).length, 1, 'opened once, when dropped unstarted; never again');

  assert.ok(!newcomer.received.some(msg => msg.t === 'traffic'), 'distant peers do not receive the fleet');
  assert.ok(!owner.received.some(msg => msg.t === 'trains'), 'no empty train frames at startup');
  const rail: RailSegment[] = Array.from({ length: 60 }, (_, i) =>
    ['rail', offsetPosition(p, -1500 + i * 50, -480), offsetPosition(p, -1450 + i * 50, -480)]);
  owner.send(state());
  guest.send(state());
  owner.send({ t: 'rail', segments: rail });
  const moving = await owner.next('trains', packet => packet.cars.length > 0);
  assert.equal(typeof moving.at, 'number');
  const car = moving.cars[0];
  const sameCar = (other: CarPose) => other.trainId === car.trainId && other.index === car.index;
  const later = await owner.next('trains', packet => packet.cars.some(pose => sameCar(pose) && pose.front[0] !== car.front[0]));
  const moved = later.cars.find(sameCar)!;
  await guest.next('trains', packet => packet.cars.some(pose =>
    sameCar(pose) && pose.front[0] === moved.front[0] && pose.front[1] === moved.front[1]));
  const position = (pose: CarPose): [number, number] => [(pose.front[0] + pose.back[0]) / 2, (pose.front[1] + pose.back[1]) / 2];
  const worm = (peekSeq: number): ClientMessage => ({
    t: 'state', p: position(moved), a: 100, h: 0, s: 0, pt: 0, rl: 0, hp: 100, car: WORM_ID, busy: false,
    walker: { airborne: false, crouch: 0, worm: { under: true, seq: 1, peek: peekSeq, peekSeq } },
  });
  guest.send(worm(0));
  guest.send(worm(1));
  const [cut, seen] = await Promise.all([owner, guest].map(peer => peer.next('worm-holes', msg => msg.holes.length > 0)));
  assert.deepEqual(cut, seen);
  assert.deepEqual(cut.holes[0].position, position(moved));
  const atRest = await guest.next('trains', packet => packet.at > later.at + 200 && packet.cars.some(sameCar));
  const stopped = await owner.next('trains', packet => packet.at > atRest.at + 200 && packet.cars.some(sameCar));
  assert.deepEqual(atRest.cars.find(sameCar)?.front, stopped.cars.find(sameCar)?.front);
  guest.send({ t: 'train-action', id: car.trainId, index: car.index, at: position(moved), action: 'fire' });
  const [fire] = await Promise.all([owner, guest].map(peer =>
    peer.next('trains', packet => packet.cars.some(pose => sameCar(pose) && !!pose.wreck?.burn && !pose.wreck.roll))));
  const burning = fire.cars.find(sameCar)!;
  guest.send(state(position(burning)));
  guest.send({ t: 'train-action', id: car.trainId, index: car.index, at: position(burning), action: 'push' });
  const [wreck] = await Promise.all([owner, guest].map(peer =>
    peer.next('trains', packet => packet.cars.some(pose => sameCar(pose) && Math.abs(pose.wreck?.roll ?? 0) > 1))));
  const late = await connect('D', position(burning));
  assert.deepEqual(await late.next('worm-holes', msg => msg.holes.length > 0), cut);
  await late.next('trains', packet => packet.cars.some(pose => sameCar(pose) && !!pose.wreck?.burn && Math.abs(pose.wreck.roll) > 1));
  late.send({ t: 'train-action', id: car.trainId, index: car.index, at: position(wreck.cars.find(sameCar)!), action: 'douse' });
  await owner.next('trains', packet => packet.cars.some(pose => sameCar(pose) && Math.abs(pose.wreck?.roll ?? 0) > 1 && pose.wreck?.burn === 0));
  owner.send({ t: 'train-action', id: car.trainId, index: car.index, at: position(burning), action: 'blast' });
  await late.next('trains', packet => packet.cars.some(pose => pose.trainId === car.trainId && pose.index !== car.index
    && Math.abs(pose.wreck?.roll ?? 0) > 1 && !!pose.wreck?.burn));
});

test('a skipped arch frame opens the second shaft once at the jaw, not the drive point', () => {
  const shafts = new WormHoles();
  const bite: [number,number] = [0,0];
  const pose = (ms: number, q: number) => shafts.follow('w',ms,offsetPosition(bite,0,-archBiteAhead(q)),12,0,
    {under:true,seq:1,peek:1,peekSeq:1,archQ:q});
  assert.equal(pose(100,WORM_ARCH_BITE-6),false);
  assert.equal(pose(400,WORM_ARCH_BITE+7),true);
  assert.equal(pose(700,WORM_ARCH_BITE+7),false);
  assert.equal(shafts.holes.length,1);
  assert.ok(Math.abs(shafts.holes[0].position[1])<1e-8);
});

test('the strikes of a worm reach the others, and nothing else gets through with them', () => {
  const read = (worm: object) => readWalkerPose({ airborne: false, crouch: 1, worm: { under: false, seq: 1, peek: 0, peekSeq: 0, ...worm } })?.worm;
  const slam = { p: 0.4, bearing: -2.5 };
  assert.deepEqual(read({ slam: { ...slam, extra: 1 }, slamSeq: 3, swipeSeq: 2 }), { under: false, seq: 1, peek: 0, peekSeq: 0, slamSeq: 3, slam, swipeSeq: 2 });
  assert.deepEqual(read({ slam: null, slamSeq: 3, swipeSeq: 0 }), { under: false, seq: 1, peek: 0, peekSeq: 0, slamSeq: 3, swipeSeq: 0 });
  assert.deepEqual(read({ slam: { p: '0.5', bearing: 0 }, slamSeq: 4, swipeSeq: -1 }), { under: false, seq: 1, peek: 0, peekSeq: 0, slamSeq: 4 });
  // a page from before the strikes were sent
  assert.deepEqual(read({}), { under: false, seq: 1, peek: 0, peekSeq: 0 });
  // the side follows from the count, the same on every screen
  const drive = new WormDrive(), sides: number[] = [];
  for (let i = 0; i < 4; i++) { drive.bodySwipe(); assert.equal(drive.swipe!.side, swipeSide(drive.swipeSeq)); sides.push(drive.swipe!.side); drive.swipe = null; }
  assert.deepEqual(sides, [1, -1, 1, -1]);
});

test('worm pose replay, teleport and joining underground cannot dig new shafts', () => {
  const shafts = new WormHoles();
  const sample = (ms: number, x: number, peekSeq: number) => shafts.follow('w', ms,
    offsetPosition([0, 0], x, 0), 55, 0, { under: true, seq: 1, peek: 1, peekSeq });
  assert.equal(sample(0, 0, 1), false);
  assert.equal(sample(200, 0, 1), false);
  assert.equal(sample(400, 900, 2), false);
  for (let i = 0; i < 17; i++) assert.ok(sample(700 + i * 300, 900 + i * 10, i + 3));
  assert.equal(shafts.holes.length, 16);
  assert.equal(shafts.holes[0].id, 2);
  assert.equal(shafts.holes[15].altitude, 55);
});

test('mission snapshot and journal survive restarts, returns and compaction without overwriting corrupt history', t => {
  const dir = mkdtempSync(join(tmpdir(), 'mp-history-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'missions-taken.json');
  const marker = 'm:taxi:14/7808/6190:4';
  const fire = 'm:fire:14/7808/6190:5';
  writeFileSync(file, JSON.stringify([marker]));
  const store = new MissionStore(dir);
  assert.equal(store.change(marker, true), false);
  assert.ok(store.change(fire, true));
  assert.ok(store.change(marker, false));
  assert.deepEqual([...new MissionStore(dir).taken], [fire]);
  for (let n = 0; n < 510; n++) assert.ok(store.change(marker, n % 2 === 0));
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), [fire]);
  assert.deepEqual([...new MissionStore(dir).taken], [fire]);
  writeFileSync(file, 'broken');
  assert.throws(() => new MissionStore(dir));
  assert.equal(readFileSync(file, 'utf8'), 'broken');
});
