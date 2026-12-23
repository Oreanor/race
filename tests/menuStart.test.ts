import test from 'node:test';
import assert from 'node:assert/strict';
import { inLanes } from '../src/components/album/lanes.ts';
import { buyFromCarry } from '../src/game/save.ts';
import { cars, carPrice, isShopCar, STARTING_CASH } from '../src/config/vehicle.config.ts';

const shop = cars.filter(car => isShopCar(car.id)).sort((a, b) => carPrice(a) - carPrice(b));

test('the first car is bought in the menu before any city is loaded', () => {
  const bought = buyFromCarry(null, shop[0].id);
  assert.equal(bought?.money, STARTING_CASH - carPrice(shop[0]));
  assert.deepEqual(bought?.garage, [shop[0].id]);
});

test('a menu purchase keeps the rest of the run and refuses what cannot be bought', () => {
  const run = { money: carPrice(shop[1]), fuel: 0.4, hpRatio: 0.7, garage: [shop[0].id] };
  const bought = buyFromCarry(run, shop[1].id);
  assert.deepEqual(bought, { ...run, money: 0, garage: [shop[0].id, shop[1].id] });
  assert.equal(run.garage.length, 1);
  assert.equal(buyFromCarry(run, shop[0].id), null, 'owned already');
  assert.equal(buyFromCarry({ ...run, money: 0 }, shop[1].id), null, 'too dear');
  assert.equal(buyFromCarry(run, 'nobody'), null);
});

test('cards are made ready a few at a time, in order, and none begins once the page is left', async () => {
  const began: number[] = [], waiting: (() => void)[] = [];
  let live = true;
  const work = (card: number) => {
    began.push(card);
    return new Promise<boolean>(resolve => waiting.push(() => resolve(live)));
  };
  const all = inLanes([1, 2, 3, 4, 5, 6, 7], work, 3);
  assert.deepEqual(began, [1, 2, 3], 'the next ones do not wait for the first');
  waiting.shift()!();
  await new Promise(resolve => setTimeout(resolve));
  assert.deepEqual(began, [1, 2, 3, 4]);
  live = false;
  while (waiting.length) waiting.shift()!();
  await all;
  assert.deepEqual(began, [1, 2, 3, 4]);
  await inLanes([], work);
});
