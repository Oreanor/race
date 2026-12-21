'use client';
import { useEffect, type ReactNode } from 'react';
import { accelSecondsTo100, cars, carPrice, compareFleet, displayTopKmh, isShopCar, isStealOnly, STARTING_CASH, vehicleName, type Car } from '@/config/vehicle.config';
import { FIGHTER_ID } from '@/game/Fighter';
import { LIZARD_ID, SPIDER_ID } from '@/game/Spider';
import { SAUCER_ID, TIME_MACHINE_ID } from '@/game/Saucer';
import { DINO_ID, DRAGON_ID, HUNTER_ID, POLICE_COPTER_ID, MECH_ID, TANK_ID, BATTLE_TANK_ID, WORM_ID } from '@/game/mech/MechSpec';
import {
  RACE_FEE, RACE_PRIZE, ARENA_FEE, ARENA_PRIZE, SURVIVAL_PAY_PER_MINUTE, LOAN_LIMIT, LOAN_RATE, CASH_BUNDLE, IMPOUND_REWARD,
  FIRE_WINDOW_COIN, AMBULANCE_VICTIM_COIN, TAXI_PER_KM, BUS_FARE_MIN, BUS_FARE_MAX, BUS_PER_PERSON_KM,
  HAULER_ID, FIRE_TRUCK_ID, AMBULANCE_ID, TAXI_ID, BUS_ID, BATMOBILE_ID, POLICE_IDS, UNARMED_IDS,
} from '@/game/tuning';
import { COLLECT_REWARD, COLLECT_BOXES } from '@/game/Errands';
import { FUEL_PRICE, REPAIR_PRICE, EVACUATION_COST } from '@/game/Fuel';
import { BATTLE_PAY_MAX, BATTLE_PAY_MIN } from '@/game/events/Battle';
import { INVASION_PRIZE } from '@/game/events/Invasion';
import { DRAGON_PRIZE, FUTURE_PRIZE } from '@/game/events/RaiderInvasion';
import { formatNumber, t, type MessageKey } from '@/i18n';
import { useLang } from '@/i18n/react';
import { Price, copy } from './Price';

/**
 * Settings → How to play: what the game is, how money is made and spent, the places
 * on the map and every car with its numbers. Sums come from the game's own constants,
 * so the page never drifts from what the game really charges and pays.
 */

const pct = Math.round(LOAN_RATE * 100);

type Line = { key: MessageKey; money?: Record<string, number>; params?: Record<string, string | number> };

const INTRO: Line[] = [
  { key: 'rules.intro.0' },
  { key: 'rules.intro.1', money: { cash: STARTING_CASH } },
];

const SECTIONS: { title: MessageKey; items: Line[] }[] = [
  { title: 'rules.missions', items: [
    { key: 'rules.missions.0' },
    { key: 'rules.missions.race', money: { fee: RACE_FEE, prize: RACE_PRIZE } },
    { key: 'rules.missions.arena', money: { fee: ARENA_FEE, prize: ARENA_PRIZE } },
    { key: 'rules.missions.delivery' },
    { key: 'rules.missions.boxes', money: { reward: COLLECT_REWARD }, params: { n: COLLECT_BOXES } },
    { key: 'rules.missions.invasion', money: { prize: INVASION_PRIZE, dragonPrize: DRAGON_PRIZE } },
    { key: 'rules.missions.future', money: { prize: FUTURE_PRIZE } },
    { key: 'rules.missions.purgatory', money: { rate: SURVIVAL_PAY_PER_MINUTE } },
    { key: 'rules.missions.battle', money: { min: BATTLE_PAY_MIN, max: BATTLE_PAY_MAX } },
    { key: 'rules.missions.jobs' },
  ] },
  { title: 'rules.places', items: [
    { key: 'rules.places.fuel', money: { cost: EVACUATION_COST }, params: { price: FUEL_PRICE } },
    { key: 'rules.places.service', params: { price: REPAIR_PRICE } },
    { key: 'rules.places.dealer' },
    { key: 'rules.places.bank', money: { limit: LOAN_LIMIT, bundle: CASH_BUNDLE }, params: { percent: pct } },
    { key: 'rules.places.hubs' },
    { key: 'rules.places.military' },
    { key: 'rules.places.hospital' },
  ] },
  { title: 'rules.more', items: [
    { key: 'rules.more.hijack' },
    { key: 'rules.more.nitro' },
    { key: 'rules.more.controls' },
    { key: 'rules.more.keys' },
    { key: 'rules.more.online' },
    { key: 'rules.more.save' },
  ] },
];

const SPECIAL: Record<string, { key: MessageKey; params?: Record<string, string | number> }> = {
  [HAULER_ID]: { key: 'rules.special.hauler', params: { reward: formatNumber(IMPOUND_REWARD) } },
  [FIRE_TRUCK_ID]: { key: 'rules.special.fireTruck', params: { coin: FIRE_WINDOW_COIN } },
  [AMBULANCE_ID]: { key: 'rules.special.ambulance', params: { coin: formatNumber(AMBULANCE_VICTIM_COIN) } },
  [TAXI_ID]: { key: 'rules.special.taxi', params: { rate: TAXI_PER_KM } },
  [BUS_ID]: { key: 'rules.special.bus', params: { min: BUS_FARE_MIN, max: BUS_FARE_MAX, rate: BUS_PER_PERSON_KM } },
  [BATMOBILE_ID]: { key: 'rules.special.batmobile' },
  [FIGHTER_ID]: { key: 'rules.special.fighter' },
  [MECH_ID]: { key: 'rules.special.mech' },
  [SPIDER_ID]: { key: 'rules.special.spider' },
  [LIZARD_ID]: { key: 'rules.special.lizard' },
  [SAUCER_ID]: { key: 'rules.special.saucer' },
  [TIME_MACHINE_ID]: { key: 'rules.special.timeMachine' },
  [TANK_ID]: { key: 'rules.special.tank' },
  [HUNTER_ID]: { key: 'rules.special.hunter' },
  [POLICE_COPTER_ID]: { key: 'rules.special.policeCopter' },
  [BATTLE_TANK_ID]: { key: 'rules.special.battleTank' },
  [WORM_ID]: { key: 'rules.special.worm' },
  [DRAGON_ID]: { key: 'rules.special.dragon' },
  [DINO_ID]: { key: 'rules.special.dino' },
};

function line(item: Line): ReactNode {
  return copy(item.key, item.money, item.params);
}

function specialOf(car: Car) {
  const own = SPECIAL[car.id];
  if (own) return t(own.key, own.params);
  if (POLICE_IDS.has(car.id)) return `${t('rules.special.police')}, ${t('rules.guns').toLowerCase()}`;
  return UNARMED_IDS.has(car.id) ? '' : t('rules.guns');
}

export default function RulesDialog({ onClose }: { onClose: () => void }) {
  useLang();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== 'Escape') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);
  const shelf = [...cars].sort(compareFleet);
  return (
    <div className="ui-backdrop" role="presentation" onPointerDown={onClose}>
      <section className="ui-dialog rules" role="dialog" aria-label={t('rules.title')} onPointerDown={(e) => e.stopPropagation()}>
        <h2 className="ui-title">{t('rules.title')}</h2>
        <div className="rules-body">
          {INTRO.map((item) => <p key={item.key} className="rules-lead">{line(item)}</p>)}
          {SECTIONS.map((section) => (
            <section key={section.title}>
              <h3>{t(section.title)}</h3>
              <ul>{section.items.map((item) => <li key={item.key}>{line(item)}</li>)}</ul>
            </section>
          ))}
          <section>
            <h3>{t('rules.cars')}</h3>
            <div className="rules-table">
              <table>
                <thead>
                  <tr>
                    <th>{t('rules.table.car')}</th>
                    <th>{t('rules.table.price')}</th>
                    <th>{t('rules.table.hp')}</th>
                    <th>{t('rules.table.top')}</th>
                    <th>{t('rules.table.accel')}</th>
                    <th>{t('rules.table.engine')}</th>
                    <th>{t('rules.table.special')}</th>
                  </tr>
                </thead>
                <tbody>
                  {shelf.map((car) => (
                    <tr key={car.id}>
                      <td className="rules-car">{vehicleName(car)}</td>
                      <td>{isShopCar(car.id) ? <Price value={carPrice(car)} /> : isStealOnly(car.id) ? t('rules.table.steal') : t('rules.table.reward')}</td>
                      <td>{formatNumber(car.maxHp)}</td>
                      <td>{formatNumber(displayTopKmh(car.maxSpeed))}</td>
                      <td>{car.id === MECH_ID || car.id === DINO_ID || car.id === DRAGON_ID || car.id === WORM_ID ? '—' : formatNumber(accelSecondsTo100(car.acceleration))}</td>
                      <td>{car.engine ? t('car.engineValue', { l: formatNumber(car.engine) }) : '—'}</td>
                      <td className="rules-special">{specialOf(car)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="ui-text">{t('rules.table.note')}</p>
          </section>
        </div>
        <div className="ui-actions">
          <button type="button" className="ui-btn" autoFocus onClick={onClose}>{t('keys.close')}</button>
        </div>
      </section>
    </div>
  );
}
