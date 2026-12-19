'use client';
import { useState } from 'react';
import { dealershipCars } from '@/config/vehicle.config';
import type { DealerOffer } from '@/game/offers';
import { t } from '@/i18n';
import { useLang } from '@/i18n/react';
import CarShowroom from './CarShowroom';
import Dialog from './ui/Dialog';
import { Price } from './Price';

/** how many models a showroom has on its floor at a time */
const ON_SHOW = 5;

/**
 * Car showroom: the same carousel as the menu, one model at a time with its numbers. On the floor
 * are only cars not yet in the garage, up to five, drawn anew each visit (in card order among
 * them); once every one is bought or stolen the showroom stands empty. A car bought here stays on
 * the floor till we drive off, marked as ours. A new car costs its full price and joins the
 * garage (nothing is sold back).
 */
export default function DealershipDialog({ offer, onBuy, onLeave }: {
  offer: DealerOffer;
  onBuy: (carId: string) => void;
  onLeave: () => void;
}) {
  useLang();
  /** Cars by their card numbers. Nothing else is sold here: planes and battle tanks are stolen off military bases. */
  const [dealerCars] = useState(() => {
    const missing = dealershipCars.filter(car => !offer.owned.includes(car.id));
    for (let i = missing.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [missing[i], missing[j]] = [missing[j], missing[i]];
    }
    const shown = new Set(missing.slice(0, ON_SHOW));
    return dealershipCars.filter(car => shown.has(car));
  });
  const [index, setIndex] = useState(0);
  return (
    <Dialog
      wide
      title={<>🚗 {t('dealer.title')}</>}
      actions={<button type="button" className="ui-btn is-ghost" onClick={onLeave}>{t('dialog.leave')}</button>}
    >
      <div className="ui-row ui-wallet is-reward"><span>{t('dealer.garage', { n: offer.owned.length })}</span><Price value={offer.money} /></div>
      {dealerCars.length
        ? <CarShowroom cars={dealerCars} index={index} onIndex={setIndex} money={offer.money} owned={offer.owned}
            current={offer.currentId} onBuy={onBuy} lotId={offer.lotId} />
        : <p className="ui-text">{t('dealer.empty')}</p>}
    </Dialog>
  );
}
