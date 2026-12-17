import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { FORMER_SHOP_IDS } from '../src/config/vehicle.config.ts';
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
