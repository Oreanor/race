import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { FORMER_SHOP_IDS, NISSAN_NOTE_ID, STARTING_CASH } from '../src/config/vehicle.config.ts';
import { POLICE_COPTER_ID } from '../src/game/mech/MechSpec.ts';
import {
  loadCarStance, writeCarStance, loadCarDecals, writeCarDecals, loadCarInsignia, writeCarInsignia,
  loadCarPose, writeCarPose, savedCarry, startingCarry,
} from '../src/game/save.ts';
import { type GameSave, loadCarPaint, loadSave, onCarPaint, savedHealthRatio, wipeProgress, writeCarPaint, writeSave } from '../src/game/save.ts';

const run: GameSave = {
  money: 125, fuel: 0.3, carId: '15', position: [-8.41, 40.2], heading: 1,
  place: { name: 'Coimbra', country: 'Portugal', coords: [-8.42, 40.2] },
  collected: ['coin-1'], loan: 20, story: 2, garage: ['15'], earnedTransport: [],
};

function storage(t: TestContext) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const values = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  } });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  });
  return values;
}

test('only local development adds the Note and the police helicopter to new and existing garages', t => {
  const env = process.env;
  t.after(() => { process.env = env; });
  process.env = { ...env, NODE_ENV: 'development' };
  const fresh = startingCarry(null, 'localhost')!;
  assert.deepEqual(new Set(fresh.garage), new Set([NISSAN_NOTE_ID, POLICE_COPTER_ID]));
  assert.deepEqual(fresh.earnedTransport, [POLICE_COPTER_ID]);
  assert.equal(fresh.money, STARTING_CASH);
  assert.equal(fresh.at, undefined);
  const save = { ...run, earnedTransport: [FORMER_SHOP_IDS[0]] };
  const loaded = startingCarry(save, '127.0.0.1')!;
  assert.deepEqual(loaded, savedCarry({
    ...save, garage: ['15', NISSAN_NOTE_ID], earnedTransport: [FORMER_SHOP_IDS[0], POLICE_COPTER_ID],
  }));
  assert.deepEqual(startingCarry({ ...save, garage: loaded.garage, earnedTransport: loaded.earnedTransport }, '[::1]'), loaded);
  assert.deepEqual(startingCarry(run, 'example.org'), savedCarry(run));
  process.env = { ...env, NODE_ENV: 'production' };
  assert.equal(startingCarry(null, 'localhost'), null);
  assert.deepEqual(startingCarry(run, 'localhost'), savedCarry(run));
});

test('progress survives reload and starting over clears the run, bounty and upgrades but keeps language', t => {
  const values = storage(t);
  values.set('cityRider.lang', 'pt');
  values.set('cityRider.bounty', '100');
  values.set('cityRider.mech', '{}');
  writeSave(run);
  assert.deepEqual(loadSave(), run);
  wipeProgress();
  assert.equal(loadSave(), null);
  assert.deepEqual([...values], [['cityRider.lang', 'pt']]);
});

test('paint persists per vehicle before the first drive and resets without editing progress', t => {
  const values = storage(t);
  values.set('cityRider.paint', JSON.stringify({ '15': '#010203', '01': 'invalid' }));
  assert.equal(loadCarPaint('15'), '#010203');
  assert.equal(loadCarPaint('01'), undefined);
  const updates: [string, string | undefined][] = [];
  const unsubscribe = onCarPaint((id, color) => updates.push([id, color]));
  writeCarPaint('01', '#ab00cc');
  writeCarPaint('15');
  unsubscribe();
  assert.deepEqual(updates, [['01', '#ab00cc'], ['15', undefined]]);
  assert.equal(loadSave(), null);
  assert.deepEqual(JSON.parse(values.get('cityRider.paint')!), { '01': '#ab00cc' });
  wipeProgress();
  assert.equal(loadCarPaint('01'), undefined);
  assert.equal(values.size, 0);
});

test('legacy rewards merge with current rewards and old purchases exactly once across reloads', t => {
  const values = storage(t);
  const [bought, legacy, current] = FORMER_SHOP_IDS;
  values.set('cityRider.save', JSON.stringify({
    ...run, garage: ['15', bought], earnedMilitary: [legacy, current], earnedTransport: [current],
  }));
  const restored = loadSave();
  assert.ok(restored);
  assert.ok(!('earnedMilitary' in restored));
  assert.deepEqual(restored.earnedTransport?.slice().sort(), [legacy, current, bought].sort());
  writeSave(restored);
  assert.deepEqual(loadSave(), restored);
});

test('a saved road level survives reload and a malformed hint is ignored', t => {
  const values = storage(t);
  writeSave({ ...run, roadAltitude: 0 });
  assert.equal(loadSave()?.roadAltitude, 0);
  values.set('cityRider.save', JSON.stringify({ ...run, roadAltitude: 'bad', roofAltitude: 'bad', jetParked: 1 }));
  assert.equal(loadSave()?.roadAltitude, undefined);
  assert.equal(loadSave()?.roofAltitude, undefined);
  assert.equal(loadSave()?.jetParked, undefined);
  writeSave({ ...run, roofAltitude: 148.5, jetParked: true });
  assert.equal(loadSave()?.roofAltitude, 148.5);
  assert.equal(loadSave()?.jetParked, true);
});

test('partial progress keeps the player and gets a safe place, heading and fuel', t => {
  const values = storage(t);
  const raw = JSON.stringify({ money: 5000, position: [-8.42, 40.2], carId: '15', hpRatio: 0 });
  values.set('cityRider.save', raw);
  const restored = loadSave();
  assert.ok(restored);
  assert.equal(restored.money, 5000);
  assert.equal(restored.hpRatio, 0);
  assert.deepEqual(restored.place.coords, restored.position);
  assert.ok(restored.place.name.length > 0);
  assert.equal(restored.heading, 0);
  assert.equal(restored.fuel, 1);
  assert.equal(values.get('cityRider.save'), raw);
});

test('invalid coordinates are not sent to the map and broken saves survive autosave as a backup', t => {
  const values = storage(t);
  for (const position of [[null, '?'], [1, 200], [181, 1], ['0', 0]]) {
    values.set('cityRider.save', JSON.stringify({...run, position}));
    assert.equal(loadSave(), null);
  }
  const bad = values.get('cityRider.save');
  writeSave(run);
  assert.equal(values.get('cityRider.save.recovery'), bad);
  assert.deepEqual(loadSave(), run);
  wipeProgress();
  assert.equal(values.size, 0);
});

test('health uses the current fraction even at zero and bounds legacy points', () => {
  assert.equal(savedHealthRatio(run), 1);
  assert.equal(savedHealthRatio({ ...run, hp: 350 }), 0.35);
  assert.equal(savedHealthRatio({ ...run, hp: 350, hpRatio: 0 }), 0);
  assert.equal(savedHealthRatio({ ...run, hp: 1200 }), 1);
  assert.equal(savedHealthRatio({ ...run, hpRatio: -1 }), 0);
});

test('broken JSON and malformed progress are ignored and a new run can still be saved', t => {
  const values = storage(t);
  for (const raw of ['{', ...[{ position: [1] }, { money: '125' }, { carId: '' }, { collected: {} }]
    .map(change => JSON.stringify({ ...run, ...change }))]) {
    values.set('cityRider.save', raw);
    assert.equal(loadSave(), null, raw);
  }
  writeSave(run);
  assert.deepEqual(loadSave(), run);
});

test('only legacy saves without a garage grant the current car, job history survives a city transfer', t => {
  const values = storage(t);
  const job = 'm:fire:14/7808/6190:1';
  values.set('cityRider.save', JSON.stringify({ ...run, garage: undefined }));
  assert.deepEqual(savedCarry(loadSave()!).garage, [run.carId]);
  values.set('cityRider.save', JSON.stringify({ ...run, garage: [], taken: [job, false, job] }));
  const restored = loadSave()!;
  assert.deepEqual(savedCarry(restored).garage, []);
  writeSave(restored);
  assert.deepEqual(savedCarry(loadSave()!).taken, [job]);
});

test('reset clears the cached stance, insignia, stripes and pose as well as storage', t => {
  const values = storage(t);
  const id = run.carId;
  const pose = { turn: 1, elevation: 0.1, zoom: 1, view: { x: 0, y: 0, w: 1, h: 1 } };
  writeCarStance(id, { ride: 0.03, track: 0 });
  writeCarInsignia(id, 'flag');
  writeCarDecals(id, false, true);
  writeCarPose(id, pose);
  assert.equal(loadCarStance(id).ride, 0.03);
  assert.equal(loadCarInsignia(id), 'flag');
  assert.equal(loadCarDecals(id, true), false);
  assert.equal(loadCarPose(id)?.turn, 1);
  wipeProgress();
  assert.equal(values.size, 0);
  assert.equal(loadCarStance(id).ride, 0);
  assert.equal(loadCarInsignia(id), undefined);
  assert.equal(loadCarDecals(id, true), true);
  assert.equal(loadCarPose(id), undefined);
});
