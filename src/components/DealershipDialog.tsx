'use client';
import { useState } from 'react';
import { dealershipCars } from '@/config/vehicle.config';
import type { DealerOffer } from '@/game/offers';
import { t } from '@/i18n';
import { useLang } from '@/i18n/react';
import CarShowroom from './CarShowroom';
import Dialog from './ui/Dialog';
import { Price } from './Price';

/**
 * Car showroom: the same carousel as the menu, one model at a time with its numbers.
 * A new car costs its full price and joins the garage (nothing is sold back); a car
 * already in the garage is free to get into.
 */
export default function DealershipDialog({ offer, onBuy, onLeave }: {
  offer: DealerOffer;
  onBuy: (carId: string) => void;
  onLeave: () => void;
}) {
  useLang();
  /** Cars by price. Nothing else is sold here: planes and battle tanks are stolen off military bases. */
  const dealerCars = dealershipCars;
  // open on the car you came in
  const [index, setIndex] = useState(() => Math.max(0, dealerCars.findIndex((car) => car.id === offer.currentId)));
  return (
    <Dialog
      wide
      title={<>🚗 {t('dealer.title')}</>}
      actions={<button type="button" className="ui-btn is-ghost" onClick={onLeave}>{t('dialog.leave')}</button>}
    >
      <div className="ui-row ui-wallet is-reward"><span>{t('dealer.garage', { n: offer.owned.length })}</span><Price value={offer.money} /></div>
      <CarShowroom cars={dealerCars} index={index} onIndex={setIndex} money={offer.money} owned={offer.owned}
        current={offer.currentId} onBuy={onBuy} onTake={onBuy} lotId={offer.lotId} />
    </Dialog>
  );
}
