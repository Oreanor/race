'use client';
import type { ReactNode } from 'react';
import { carPrice, vehicleName, type Car } from '@/config/vehicle.config';
import { t } from '@/i18n';
import CarCarousel from './CarCarousel';
import { lotLook } from '@/game/economy/lotLook';
import { priced } from './Price';

/**
 * A line-up of cars to buy, one at a time: the carousel, the price or what the car is to us,
 * and one button under it. The showroom in town and the garage before setting off both are this.
 * `current`: the car we sit in (none in the garage). `onTake`: get into a car of ours; without
 * it a car of ours is only marked as in the garage. `locked`: why a car cannot be bought here.
 */
export default function CarShowroom({ cars, index, onIndex, money, owned, current, onBuy, onTake, locked, lotId, toolsOpen, top, go }: {
  cars: Car[]; index: number; onIndex: (index: number) => void; money: number; owned: readonly string[];
  current?: string; onBuy: (carId: string) => void; onTake?: (carId: string) => void; locked?: (car: Car) => string | null;
  /** the lot, when this is a showroom in town: the colours it sells its cars in */
  lotId?: string;
  /** the paint and the wheels open beside the numbers (the menu at the start of a game) */
  toolsOpen?: boolean;
  /** the menu's line over the card */
  top?: ReactNode;
  /** the menu's way out, under the buy button */
  go?: ReactNode;
}) {
  const car = cars[index] ?? cars[0];
  if (!car) return null;
  const price = carPrice(car);
  const isCurrent = car.id === current;
  const isOwned = owned.includes(car.id);
  const why = !isCurrent && !isOwned ? locked?.(car) ?? null : null;
  const affordable = price <= money;
  const name = vehicleName(car);
  // one button says it all (we only ever buy, nothing goes back to the shop): ours, or what
  // keeps it from us, or its price
  const buy = priced('dealer.buyFor', { cost: price });
  let button: { label: ReactNode; title: string; run?: () => void };
  if (isCurrent) button = { label: t('dealer.yours'), title: t('dealer.yours') };
  else if (isOwned) button = onTake ? { label: t('dealer.drive', { car: name }), title: t('dealer.drive', { car: name }), run: () => onTake(car.id) }
    : { label: t('dealer.owned'), title: t('dealer.owned') };
  else if (why) button = { label: why, title: why };
  else if (!affordable) button = { label: buy, title: t('dialog.broke') };
  else button = { label: buy, title: t('dealer.buy', { car: name }), run: () => onBuy(car.id) };
  return (
    <CarCarousel index={index} onIndex={onIndex} cars={cars} owned={owned} toolsOpen={toolsOpen} top={top} shuffle={!!lotId}
      look={lotId ? (shown: Car) => owned.includes(shown.id) ? undefined : lotLook(lotId, shown.id) : undefined}>
      <div className="car-buy">
        <button type="button" className="ui-btn" disabled={!button.run} title={button.title} onClick={button.run}>
          {button.label}
        </button>
        {go}
      </div>
    </CarCarousel>
  );
}
