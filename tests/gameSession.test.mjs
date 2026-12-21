import './register-game.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';

const { GameEngine } = await import('../src/game/GameEngine.ts');
const { FuelTank } = await import('../src/game/Fuel.ts');
const { TravelDesk } = await import('../src/game/economy/TravelDesk.ts');
const { ticketPrice } = await import('../src/game/Travel.ts');
const { cars, dealershipCars } = await import('../src/config/vehicle.config.ts');
const { FIGHTER_ID } = await import('../src/game/Fighter.ts');
const { DRAGON_ID, MECH_ID, TANK_ID } = await import('../src/game/mech/MechSpec.ts');
const { offsetMeters } = await import('../src/game/meters.ts');
const { BuildingCollisions } = await import('../src/game/BuildingCollisions.ts');

const place = { name: 'Coimbra', country: 'Portugal', coords: [-8.42, 40.2] };

function session() {
  const car = dealershipCars[0];
  return Object.assign(Object.create(GameEngine.prototype), {
    car, vehicle: { position: [...place.coords], heading: 0, speed: 0 }, renderVehicle: { reset() {} }, collisions: new BuildingCollisions(),
    spawn: { spawnResolved: true, onSpawnSet() {} }, runReady: false, fuel: new FuelTank(car.fuel),
    shops: {}, crime: { bankShut: new Map(), abandon() {} }, race: { dropFinish() {}, cancelPreparation() {} },
    coins: { pickups: new Map(), syncRoadPickups() {} },
    combat: { wins: new Set(), vehicleContactTimes: new Map(), ensureTrafficMarkers() {} },
    clearEventBots() {}, board: { placeEventBeacons() {}, restoreTaken() {} }, map: { features: () => [] }, feed: { indexSpawnRoads() {} },
    trafficNetwork: { addFeatures() {}, flushRebuild() {} }, onFuelOut() {}, onEventOffer() {},
    hauler: { release() {} }, jobs: { clear() {}, onRideOffer() {} },
    onEventResult() {}, wanted: {}, keys: new Set(),
  });
}

test('resume after a spawn timeout consumes saved progress once and changing the start preserves it', () => {
  const game = session();
  const at = { position: [1, 2], heading: Math.PI / 2 };
  game.carry = { at, money: 321.9, hpRatio: 0, fuel: 0.25, loan: 12, story: 2,
    garage: [game.car.id], earnedTransport: [FIGHTER_ID], collected: ['a', 'a', 1] };
  assert.equal(game.snapshot(place), null);
  game.resumeFrom(at);
  assert.equal(game.bearing, 90);
  assert.equal(game.money, 321);
  assert.equal(game.playerHp, 1);
  assert.equal(game.fuel.ratio, 0.25);
  assert.ok(game.garage.has(game.car.id));
  assert.ok(game.futureOpen());
  game.playerMoney -= 21;
  game.playerHp = game.playerMaxHp / 2;
  game.setTargetVehicles([3, 4], 0);
  const saved = game.snapshot(place);
  assert.equal(saved.money, 300);
  assert.equal(saved.hpRatio, 0.5);
  assert.equal(saved.loan, 12);
  assert.equal(saved.story, 2);
  assert.deepEqual(saved.collected, ['a']);
  assert.deepEqual(saved.earnedTransport, [FIGHTER_ID]);
  game.vehicle.position[0] = 9;
  assert.deepEqual(saved.position, [1, 2]);
  assert.deepEqual(game.spawn.customSpawn.position, [1, 2]);
});

test('a pending vehicle switch saves the previous car and its own tank fraction, keeping the newest coins', () => {
  const game = session();
  game.setTargetVehicles(place.coords, 0);
  const previous = cars.find(c => c.id !== game.car.id && c.fuel.tank > 0);
  game.crime.pendingHijack = { previousId: previous.id, fuel: previous.fuel.tank / 2 };
  for (let i = 0; i < 4002; i++) game.coins.collectedPickups.set(String(i), null);
  const saved = game.snapshot(place);
  assert.equal(saved.carId, previous.id);
  assert.equal(saved.fuel, 0.5);
  assert.equal(saved.collected.length, 4000);
  assert.equal(saved.collected[0], '2');
  assert.equal(saved.collected.at(-1), '4001');
  assert.equal(game.coins.collectedPickups.size, 4002);
});

test('mission unlocks survive the menu and a hard reset clears rewards, debt and saved location', () => {
  const game = session();
  game.setTargetVehicles(place.coords, 0);
  assert.equal(game.unlockMissionVehicle(game.car.id), undefined);
  assert.ok(game.unlockMissionVehicle(MECH_ID));
  assert.equal(game.unlockMissionVehicle(MECH_ID), undefined);
  assert.equal(game.storyOpen(), false);
  assert.ok(game.unlockMissionVehicle(TANK_ID));
  game.shops.loanDebt = 40;
  game.spawn.customSpawn = { position: [1, 2], heading: 1 };
  game.vehicle.speed = 10;
  game.keys.add('KeyW');
  game.leaveToMenu();
  assert.equal(game.storyOpen(), true);
  assert.equal(game.vehicle.speed, 0);
  assert.equal(game.keys.size, 0);
  assert.equal(game.snapshot(place).loan, 40);
  game.resetRun();
  assert.equal(game.snapshot(place), null);
  assert.equal(game.storyOpen(), false);
  assert.equal(game.earnedTransport.size, 0);
  assert.equal(game.shops.loanDebt, 0);
  assert.equal(game.spawn.customSpawn, null);
  assert.equal(game.spawn.spawnResolved, false);
});

test('empty tank at a station offers fuel once per visit and only requests a tow when stopped away', () => {
  const game = session(), events = [];
  game.setTargetVehicles(place.coords, 0);
  game.fuel.level = 0;
  game.altitude = 0;
  game.map.groundAt = () => 0;
  game.places = { stations: new Map([['a', { id: 'a', position: [...place.coords] }]]),
    banks: new Map(), repairShops: new Map(), dealerships: new Map() };
  game.travel = game.dealer = { open: false };
  game.shops.openService = kind => events.push(kind);
  game.onFuelOut = value => events.push(value);
  game.updateFuel(0);
  game.updateFuel(0);
  assert.deepEqual(events, ['fuel']);
  // a visit is on the street: not over the pumps in the air or on the roof
  game.offeredService = null;
  game.altitude = 12;
  game.vehicle.speed = 1;
  game.updateFuel(0);
  assert.deepEqual(events, ['fuel']);
  game.altitude = 0;
  game.offeredService = 'a';
  game.vehicle.speed = 3;
  game.vehicle.position = [0, 0];
  game.updateFuel(0);
  game.vehicle.position = [...place.coords];
  game.updateFuel(0);
  game.vehicle.position = [0, 0];
  game.vehicle.speed = 0;
  game.crime.heist = {};
  game.updateFuel(0);
  assert.deepEqual(events, ['fuel', 'fuel']);
  game.crime.heist = null;
  game.updateFuel(0);
  game.updateFuel(0);
  assert.deepEqual(events, ['fuel', 'fuel', true]);
});

test('a dragon standing across roofs can use the nearest service under its feet only after landing', () => {
  const game = session(), events = [];
  game.setTargetVehicles(place.coords, 0);
  game.car = cars.find(c => c.id === DRAGON_ID);
  game.altitude = 23;
  game.map.groundAt = () => 0;
  game.ground = { airborne: false };
  game.dragonFlight = { aloft: true };
  const station = (id, x) => new Map([[id, { id, position: offsetMeters(place.coords, x, 0), radius: 5 }]]);
  game.places = { stations: station('fuel', 50), repairShops: station('repair', 40), banks: new Map(), dealerships: new Map() };
  game.travel = game.dealer = { open: false };
  game.shops.openService = kind => events.push(kind);
  game.updateFuel(0);
  assert.deepEqual(events, []);
  game.dragonFlight.aloft = false;
  game.updateFuel(0);
  game.updateFuel(0);
  assert.deepEqual(events, ['repair']);
});

function stationVisit() {
  const offers = [];
  const host = {
    driving: true, runReady: true, mode: 'roam', vehicle: { position: [...place.coords], speed: 0 },
    keys: new Set(['KeyW']), playerMoney: 100.5, mapViewOpen: () => false, labelOn: () => false,
    carry() { return { money: this.playerMoney, fuel: 0.4, loan: 10 }; },
  };
  const desk = new TravelDesk(host);
  desk.collect([{ id: 'a', kind: 'station', position: [...place.coords] }]);
  desk.onOffer = offer => offers.push(offer);
  return { host, desk, offers };
}

test('a ticket is offered once per slow visit in free drive, after the run is ready', () => {
  const { host, desk, offers } = stationVisit();
  host.runReady = false;
  desk.update();
  host.runReady = true;
  host.mode = 'race';
  desk.update();
  host.mode = 'roam';
  host.fuelOut = true;
  desk.update();
  host.fuelOut = false;
  host.vehicle.speed = -10;
  desk.update();
  assert.deepEqual(offers, []);
  host.vehicle.speed = -2;
  desk.update();
  desk.update();
  assert.equal(host.vehicle.speed, 0);
  assert.equal(host.keys.size, 0);
  desk.decline();
  desk.update();
  host.vehicle.position[0] += 1;
  desk.update();
  assert.deepEqual(offers, [{ kind: 'station', from: place.coords, money: 100 }, null]);
  host.vehicle.position = [...place.coords];
  desk.update();
  assert.equal(offers.length, 3);
  assert.equal(desk.open, true);
});

test('a declined or already paid offer cannot charge the wallet again', () => {
  for (const action of ['decline', 'pay']) {
    const { host, desk } = stationVisit();
    const fare = ticketPrice(place.coords, place.coords, 'station');
    host.playerMoney = 3 * fare;
    desk.update();
    if (action === 'decline') desk.decline();
    else assert.ok(desk.buyTicket(place.coords));
    assert.equal(desk.buyTicket(place.coords), null, action);
    assert.equal(host.playerMoney, (action === 'decline' ? 3 : 2) * fare);
  }
});

test('an unaffordable trip keeps the offer open, and the destination receives the balance after payment', () => {
  const { host, desk, offers } = stationVisit();
  const to = [2.35, 48.85];
  const fare = ticketPrice(place.coords, to, 'station');
  host.playerMoney = fare + 1;
  assert.equal(desk.buyTicket(to), null);
  assert.equal(host.playerMoney, fare + 1);
  host.playerMoney = fare - 1;
  desk.update();
  assert.equal(desk.buyTicket(to), null);
  assert.equal(desk.open, true);
  assert.equal(host.playerMoney, fare - 1);
  host.playerMoney += 1;
  assert.deepEqual(desk.buyTicket(to), { money: 0, fuel: 0.4, loan: 10 });
  assert.equal(desk.open, false);
  assert.equal(offers.at(-1), null);
});
