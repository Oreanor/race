'use client';
import { useCallback, useState, type ReactNode } from 'react';
import { accelSecondsTo100, displayTopKmh, vehicleName, type Car } from '@/config/vehicle.config';
import { formatNumber, t } from '@/i18n';
import CarPreview from './CarPreview';
import { CarTools } from './CarPaintPicker';
import { hasDecals } from '@/rendering/vehicleLayer/bodyPaint';
import type { GaragePaint } from '@/rendering/vehicleLayer/garagePaint';
import type { StanceRange } from '@/rendering/vehicleLayer/carStance';
import type { LotLook } from '@/game/economy/lotLook';
import { DINO_ID, DRAGON_ID, MECH_ID, WORM_ID } from '@/game/mech/MechSpec';
import { isWallWalker } from '@/game/Spider';

/**
 * One car at a time, turning in its preview, with arrows to flip through the
 * line-up, its name and its numbers. The menu picks a car with it, the
 * showroom sells one (CarShowroom); `children` go under the numbers (a price, a button).
 * `cars` is the (possibly sorted) line-up to walk through; `index` addresses it.
 */
export default function CarCarousel({ index, onIndex, children, cars: items, look }: {
  index: number; onIndex: (index: number) => void; children?: ReactNode; cars: Car[];
  /** a showroom's own colour for a car it sells (CarPreview) */
  look?: (car: Car) => LotLook | undefined;
}) {
  const car = items[index];
  const [tools, setTools] = useState<{ car: Car; paint?: GaragePaint; stance?: StanceRange }>();
  const shown = useCallback((found: { paint?: GaragePaint; stance?: StanceRange }) => setTools({ car, ...found }), [car]);
  const mine = tools?.car === car ? tools : undefined;
  return (
    <div className="car-pick">
      <CarPreview car={car} cars={items} onTools={shown} look={look} />
      <button type="button" className="car-arrow is-prev" aria-label="←" onClick={() => onIndex((index + items.length - 1) % items.length)}>‹</button>
      <button type="button" className="car-arrow is-next" aria-label="→" onClick={() => onIndex((index + 1) % items.length)}>›</button>
      <div className="car-pick-name">
        <strong>{vehicleName(car)}</strong>
        <span>{index + 1} / {items.length}</span>
      </div>
      {/* the paint and the wheels on the left, the numbers on the right */}
      <div className="car-info">
        {/* a car on sale is shown as the lot sells it: changed once it is bought */}
        {look?.(car) ? <span /> : <CarTools key={car.id} carId={car.id} paint={mine?.paint} decals={!!mine?.paint && hasDecals(car.path)} stance={mine?.stance} />}
        <dl className="car-specs">
          <div><dt>{t('car.accel')}</dt><dd>{car.id === MECH_ID || isWallWalker(car.id) || car.id === DINO_ID || car.id === DRAGON_ID || car.id === WORM_ID ? '—' : t('car.accelValue', { s: formatNumber(accelSecondsTo100(car.acceleration)) })}</dd></div>
          <div><dt>{t('car.top')}</dt><dd>{t('car.topValue', { n: formatNumber(displayTopKmh(car.maxSpeed)) })}</dd></div>
          <div><dt>{t('car.engine')}</dt><dd>{car.engine === 0 ? '—' : t('car.engineValue', { l: formatNumber(car.engine) })}</dd></div>
          <div><dt>{t('car.mass')}</dt><dd>{t('car.massValue', { n: formatNumber(car.mass) })}</dd></div>
        </dl>
      </div>
      {children}
    </div>
  );
}
