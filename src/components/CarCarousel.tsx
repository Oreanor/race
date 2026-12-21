'use client';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { cardNumber, displayTopKmh, SERVICE_IDS, vehicleName, type Car } from '@/config/vehicle.config';
import { formatNumber, t } from '@/i18n';
import CarPreview from './CarPreview';
import { closeStudio } from './album/stickerShots';
import { CarTools } from './CarPaintPicker';
import { BrandWheel } from './BrandWheel';
import { decalsByDefault, hasDecals } from '@/rendering/vehicleLayer/bodyPaint';
import type { GaragePaint } from '@/rendering/vehicleLayer/garagePaint';
import type { StanceRange } from '@/rendering/vehicleLayer/carStance';
import type { LotLook } from '@/game/economy/lotLook';

/**
 * Each card's slant in the pile: its own, by its place in the line-up, within a degree and a bit,
 * one of nine steps of 0.3°. Dealt by a hash, not a sum: steps of 7 out of 9 turned seven cards
 * in nine the same way, a little anticlockwise each, as they were flipped. Each card moves on
 * from the one before by 1 to 8 of the nine steps round, so never keeps its neighbour's slant.
 */
const hash = (i: number) => {
  let h = Math.imul((i | 0) ^ 0x9e3779b9, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
};
/** where the walk starts: under the first card's two in the pile below it */
const TILT_FROM = -3;
const tilt = (i: number) => {
  let at = hash(TILT_FROM) % 9;
  for (let k = TILT_FROM + 1; k <= i; k++) at = (at + 1 + hash(k) % 8) % 9;
  return (at - 4) * 3 / 10;
};

/**
 * One car at a time, turning in its preview, with arrows to flip through the
 * line-up, its name and its numbers. The menu picks a car with it, the
 * showroom sells one (CarShowroom); `children` go at the end of the tools' row (the buy button).
 * `cars` is the (possibly sorted) line-up to walk through; `index` addresses it.
 */
export default function CarCarousel({ index, onIndex, children, top, cars: items, look, toolsOpen, shuffle, owned }: {
  index: number; onIndex: (index: number) => void; children?: ReactNode; cars: Car[];
  /** Only a showroom can include vehicles outside the garage. */
  owned?: readonly string[];
  /** a line over the card (the menu's: who, the purse, where to) */
  top?: ReactNode;
  /** a showroom's own colour for a car it sells (CarPreview) */
  look?: (car: Car) => LotLook | undefined;
  /** the paint and the wheels stand open beside the numbers (the menu); without it they are two
   *  buttons there, each opening over the card */
  toolsOpen?: boolean;
  /** a showroom in town: the cards of cars on sale come as they come, each visit its own
   *  slant and pose; a car in the garage is the player's own card, as in the menu. Nothing is
   *  changed there: that is the car service's */
  shuffle?: boolean;
}) {
  const [lotPhotos] = useState(() => new Map<string, Promise<string>>());
  useEffect(() => () => {
    for (const photo of lotPhotos.values()) void photo.then(url => URL.revokeObjectURL(url), () => {});
    lotPhotos.clear();
    closeStudio();
  }, [lotPhotos]);
  const car = items[index];
  // a showroom's chance, drawn once a visit for each place in its pile: flipping back finds the
  // same card again; the next visit deals anew
  const [salts] = useState(() => new Map<number, number>());
  const salt = (i: number) => {
    const at = ((i % items.length) + items.length) % items.length;
    if (!salts.has(at)) salts.set(at, Math.random());
    return salts.get(at)!;
  };
  const sold = car && look?.(car);
  const dealt = shuffle && sold !== undefined;
  const slant = (i: number) => shuffle && (i !== index || dealt) ? Math.round((salt(i) * 2 - 1) * 4) * 0.3 : tilt(i);
  const seed = dealt ? salt(index).toString(36).slice(2) : undefined;
  const [tools, setTools] = useState<{ car: Car; paint?: GaragePaint; stance?: StanceRange }>();
  const shown = useCallback((found: { paint?: GaragePaint; stance?: StanceRange }) => setTools({ car, ...found }), [car]);
  if (!car) return null;
  const mine = tools?.car === car ? tools : undefined;
  // a service car keeps its livery: no paint, no stripes, only its wheels
  const paint = SERVICE_IDS.has(car.id) ? undefined : mine?.paint;
  // the name as a card's: the make big, the rest under it
  const [make, ...model] = vehicleName(car).split(' ');
  return (
    <div className="car-pick">
      {top}
      {/* laid out as a collector's card: the car in its setting, a plate with its name, its
          numbers and its number in the line-up; what can be changed and the deal under it */}
      <div className="car-stack">
      {/* the cards flipped past, left in the pile under the top one, each at its own slant */}
      <i className="car-under" aria-hidden style={{ rotate: `${slant(index - 2)}deg` }} />
      <i className="car-under" aria-hidden style={{ rotate: `${slant(index - 1)}deg` }} />
      <div className="car-face" style={{ rotate: `${slant(index)}deg` }}>
        <div className="car-photo">
        <CarPreview key={car.id} car={car} lotPhotos={lotPhotos} onTools={shown} sold={sold} seed={seed} owned={owned?.includes(car.id) ?? true} />
      </div>
      <div className="car-plate">
        <div className="car-plate-name" title={vehicleName(car)}>
          {/* a long make gets smaller rather than cut: some nine narrow capitals fit at full size */}
          <strong style={make.length > 9 ? { fontSize: `${Math.max(15, Math.round(27 * 9 / make.length))}px` } : undefined}>{make}</strong>
          {model.length > 0 && <span>{model.join(' ')}</span>}
        </div>
        <dl className="car-specs">
          <div><dt>{t('car.engine')}</dt><dd>{car.engine === 0 ? '—' : t('car.engineValue', { l: formatNumber(car.engine) })}</dd></div>
          <div><dt>{t('car.mass')}</dt><dd>{t('car.massValue', { n: formatNumber(car.mass) })}</dd></div>
          <div><dt>{t('car.top')}</dt><dd>{t('car.topValue', { n: formatNumber(displayTopKmh(car.maxSpeed)) })}</dd></div>
        </dl>
        <div className="car-plate-mark">
          <span className="car-plate-logo"><BrandWheel />omni rider</span>
          <strong>{cardNumber(car)}</strong>
        </div>
      </div>
      </div>
      {/* the arrows on a straight layer over the picture, not on the slanted card: each card's
          own slant moved them up and down as the cards were flipped */}
      <div className="car-arrows">
        <div className="car-arrows-box">
          <button type="button" className="car-arrow is-prev" aria-label="←" onClick={() => onIndex((index + items.length - 1) % items.length)}>‹</button>
          <button type="button" className="car-arrow is-next" aria-label="→" onClick={() => onIndex((index + 1) % items.length)}>›</button>
        </div>
      </div>
      </div>
      {/* off the card, under it: what can be changed, and the deal at the row's end */}
      <div className="car-info">
        {/* a car on sale is shown as the lot sells it: changed once it is bought */}
        {/* dressed up at a car service, and in the menu (see Game) */}
        {toolsOpen ? <CarTools key={car.id} carId={car.id} paint={paint} decals={paint && hasDecals(car.path) ? { byDefault: decalsByDefault(car.path) } : undefined} stance={mine?.stance} open /> : <span />}
        {children}
      </div>
    </div>
  );
}
