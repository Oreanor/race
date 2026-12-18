'use client';
import { carPrice, vehicleName, type Car } from '@/config/vehicle.config';
import { t } from '@/i18n';
import CarCarousel from './CarCarousel';
import { lotLook } from '@/game/economy/lotLook';
import { Price } from './Price';

/**
 * A line-up of cars to buy, one at a time: the carousel, the price or what the car is to us,
 * and one button under it. The showroom in town and the garage before setting off both are this.
 * `current`: the car we sit in (none in the garage). `onTake`: get into a car of ours; without
 * it a car of ours is only marked as in the garage. `locked`: why a car cannot be bought here.
 */
export default function CarShowroom({ cars, index, onIndex, money, owned, current, onBuy, onTake, locked, lotId }: {
  cars: Car[]; index: number; onIndex: (index: number) => void; money: number; owned: readonly string[];
  current?: string; onBuy: (carId: string) => void; onTake?: (carId: string) => void; locked?: (car: Car) => string | null;
  /** the lot, when this is a showroom in town: the colours it sells its cars in */
  lotId?: string;
}) {
  const car = cars[index];
  const price = carPrice(car);
  const isCurrent = car.id === current;
  const isOwned = owned.includes(car.id);
  const why = !isCurrent && !isOwned ? locked?.(car) ?? null : null;
  const affordable = price <= money;
  // we only ever buy (nothing goes back to the shop): a car is its price, or ours already
  const status = isCurrent ? t('dealer.yours') : isOwned ? t('dealer.owned') : why;
  const name = vehicleName(car);
  let button: { label: string; title?: string; run?: () => void };
  if (isCurrent) button = { label: t('dealer.yours') };
  else if (isOwned) button = onTake ? { label: t('dealer.drive', { car: name }), run: () => onTake(car.id) } : { label: t('dealer.owned') };
  else if (why) button = { label: t('dealer.buy', { car: name }), title: why };
  else if (!affordable) button = { label: t('dealer.buy', { car: name }), title: t('dialog.broke') };
  else button = { label: t('dealer.buy', { car: name }), run: () => onBuy(car.id) };
  return (
    <CarCarousel index={index} onIndex={onIndex} cars={cars}
      look={lotId ? (shown: Car) => owned.includes(shown.id) ? undefined : lotLook(lotId, shown.id) : undefined}>
      <div className="car-deal">
        <span>{t('dealer.price')}</span>
        {status ? <strong>{status}</strong> : <strong className={affordable ? undefined : 'is-broke'}><Price value={price} /></strong>}
      </div>
      <div className="car-buy">
        <button type="button" className="ui-btn" disabled={!button.run} title={button.title ?? button.label} onClick={button.run}>
          {button.label}
        </button>
      </div>
    </CarCarousel>
  );
}
