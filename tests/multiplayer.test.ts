import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import WebSocket from 'ws';
import { FIGHTER_ID } from '../src/game/Fighter.ts';
import { offsetPosition } from '../src/game/VehicleController.ts';
import type { CarPose, RailSegment } from '../src/game/Trains.ts';
import { NET_PATH, NET_VERSION, type ClientMessage, type ServerMessage, type TrafficCar } from '../src/net/protocol.ts';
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

  const relay = spawn(process.execPath, ['--experimental-strip-types', 'server/multiplayer.ts'], {
    env: { ...process.env, MP_PORT: String(port), MP_TUNNEL: '0' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  t.after(() => { relay.kill(); });
  let log = '';
  relay.stdout.on('data', chunk => { log += chunk; });
  relay.stderr.on('data', chunk => { log += chunk; });
  await until(() => log.includes(String(port)) || relay.exitCode != null ? true : undefined, 'relay startup');
  assert.equal(relay.exitCode, null, log);

  const p: [number, number] = [-8.42, 40.2];
  const state = (at = p): ClientMessage => ({ t: 'state', p: at, a: 100, h: 0, s: 0, pt: 0, rl: 0, hp: 100, car: '01', busy: false });
  async function connect(name: string, at = p) {
    const socket = new WebSocket(`ws://127.0.0.1:${port}${NET_PATH}`);
    const received: ServerMessage[] = [];
    t.after(() => socket.terminate());
    socket.on('message', raw => received.push(JSON.parse(raw.toString())));
    await once(socket, 'open');
    const send = (message: ClientMessage) => socket.send(JSON.stringify(message));
    const next = <K extends ServerMessage['t']>(kind: K, condition: (msg: Extract<ServerMessage, { t: K }>) => boolean = () => true) =>
      until(() => received.find((msg): msg is Extract<ServerMessage, { t: K }> =>
        msg.t === kind && condition(msg as Extract<ServerMessage, { t: K }>)), kind);
    send({ t: 'hello', v: NET_VERSION, name, car: '01' });
    const { id } = await next('welcome');
    send(state(at));
    await next('snap', snap => snap.players.some(player => player.id === id));
    return { id, send, next };
  }

  const [a, b] = await Promise.all([connect('A'), connect('B')]);
  const marker = 'm:arena:14/7808/6190:4';
  a.send({ t: 'claim-mission', id: marker, p });
  b.send({ t: 'claim-mission', id: marker, p });
  const results = await Promise.all([a.next('claim-result'), b.next('claim-result')]);
  assert.equal(results.filter(result => result.ok).length, 1);
  const [owner, guest] = results[0].ok ? [a, b] : [b, a];
  await guest.next('mission-claimed', msg => msg.ids.includes(marker));

  const fighter: TrafficCar = { id: `${owner.id}:jet`, p, car: FIGHTER_ID, h: 0, s: 50, hp: 200,
    team: 'red', fighter: { altitude: 150, pitch: 0.1, roll: -0.3 } };
  const ally: TrafficCar = { ...fighter, id: `${owner.id}:ally`, team: 'blue' };
  owner.send({ t: 'traffic', cars: [fighter, ally] });
  const traffic = await guest.next('traffic', msg => msg.cars.some(car => car.id === fighter.id));
  assert.deepEqual(traffic.cars[0].fighter, fighter.fighter);
  assert.equal(traffic.cars[1].team, 'blue');
  guest.send({ t: 'thit', id: ally.id, dmg: 240 });
  guest.send({ t: 'thit', id: fighter.id, dmg: 240 });
  const hit = await owner.next('thit');
  assert.deepEqual(hit, { t: 'thit', id: fighter.id, from: guest.id, dmg: 240 });
  owner.send({ t: 'traffic', cars: [{ ...fighter, hp: 0 }] });
  await guest.next('traffic', msg => msg.cars.some(car => car.id === fighter.id && car.hp === 0));

  const mark: WorldDamage = { kind: 'surface', at: p, altitude: 105, normal: [0, 0, 1], hole: 1.5, scorch: 3, wall: true };
  const tracer: WorldTrace = { kind: 'trace', at: p, altitude: 120, end: p, endAltitude: 105, weapon: 'laser' };
  const blast: WorldBlast = { kind: 'blast', at: p, altitude: 105, on: 'wall', size: 2.2, from: offsetPosition(p, 0, -80), fromAltitude: 110 };
  guest.send({ t: 'world-damage', changes: [mark, tracer, blast] });
  assert.deepEqual((await owner.next('world-damage')).changes, [mark, tracer, blast]);
  // a newcomer gets the marks left, not the shots and bursts long over; and the missions taken, as a fresh list
  const newcomer = await connect('C', [-8.5, 40.25]);
  await newcomer.next('mission-claimed', msg => msg.reset === true && msg.ids.includes(marker));
  newcomer.send(state(p));
  assert.deepEqual((await newcomer.next('world-damage')).changes, [mark]);
  // a mission its player drops is free again, for everybody
  owner.send({ t: 'mission-done', id: marker, hold: false });
  await newcomer.next('mission-open', msg => msg.ids.includes(marker));
  newcomer.send({ t: 'claim-mission', id: marker, p });
  assert.equal((await newcomer.next('claim-result', msg => msg.id === marker)).ok, true);

  const rail: RailSegment[] = Array.from({ length: 60 }, (_, i) =>
    ['rail', offsetPosition(p, -1500 + i * 50, -480), offsetPosition(p, -1450 + i * 50, -480)]);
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
  guest.send({ t: 'train-action', id: car.trainId, index: car.index, at: position(moved), action: 'fire' });
  const [fire] = await Promise.all([owner, guest].map(peer =>
    peer.next('trains', packet => packet.cars.some(pose => sameCar(pose) && !!pose.wreck?.burn && !pose.wreck.roll))));
  const burning = fire.cars.find(sameCar)!;
  guest.send(state(position(burning)));
  guest.send({ t: 'train-action', id: car.trainId, index: car.index, at: position(burning), action: 'push' });
  const [wreck] = await Promise.all([owner, guest].map(peer =>
    peer.next('trains', packet => packet.cars.some(pose => sameCar(pose) && Math.abs(pose.wreck?.roll ?? 0) > 1))));
  const late = await connect('D', position(burning));
  await late.next('trains', packet => packet.cars.some(pose => sameCar(pose) && !!pose.wreck?.burn && Math.abs(pose.wreck.roll) > 1));
  late.send({ t: 'train-action', id: car.trainId, index: car.index, at: position(wreck.cars.find(sameCar)!), action: 'douse' });
  await owner.next('trains', packet => packet.cars.some(pose => sameCar(pose) && Math.abs(pose.wreck?.roll ?? 0) > 1 && pose.wreck?.burn === 0));
  owner.send({ t: 'train-action', id: car.trainId, index: car.index, at: position(burning), action: 'blast' });
  await late.next('trains', packet => packet.cars.some(pose => pose.trainId === car.trainId && pose.index !== car.index
    && Math.abs(pose.wreck?.roll ?? 0) > 1 && !!pose.wreck?.burn));
});
