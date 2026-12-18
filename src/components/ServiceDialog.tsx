'use client';
import { useEffect, useMemo, useState } from 'react';
import { cars as carsConfig, compareCards } from '@/config/vehicle.config';
import type { ServiceOffer } from '@/game/offers';
import { formatNumber, t } from '@/i18n';
import { useLang } from '@/i18n/react';
import Dialog from './ui/Dialog';
import { Price, priced } from './Price';
import CarCarousel from './CarCarousel';

const stationAction = {
  fuel: 'fuelDlg.go', tank: 'fuelDlg.goTank', kerosene: 'fuelDlg.goJet', battery: 'fuelDlg.charge',
} as const;

/** Fuel station or car service: what you can buy here with your coins; at the service, the cars
 *  of the garage dressed up as in the menu (only ours: nothing is sold here). */
export default function ServiceDialog({ offer, onBuy, onLeave }: { offer: ServiceOffer; onBuy: (units?: number) => void; onLeave: () => void }) {
  useLang();
  // The slider buys whole units of fuel or charge, limited by capacity and coins.
  const most = offer.kind === 'fuel'
    ? Math.max(0, Math.floor(Math.min(offer.tank - offer.level, offer.money / offer.price)))
    : 0;
  const [units, setUnits] = useState(most);
  useEffect(() => { setUnits(most); }, [most]);
  // the service: our cars in the cards' order, opening on the one we came in
  const owned = offer.kind === 'repair' ? offer.owned : undefined;
  const garage = useMemo(() => carsConfig.filter(car => owned?.includes(car.id)).sort(compareCards), [owned]);
  const [shown, setShown] = useState(() => offer.kind === 'repair' ? Math.max(0, garage.findIndex(car => car.id === offer.currentId)) : 0);
  const wallet = <div className="ui-row ui-wallet"><Price value={offer.money} /></div>;
  const leave = <button type="button" className="ui-btn is-ghost" onClick={onLeave}>{t('dialog.leave')}</button>;

  if (offer.kind === 'fuel') {
    const battery = offer.service === 'battery';
    const title = battery ? `🔋 ${t('fuelDlg.charger')}` : `⛽ ${t('fuelDlg.title')}`;
    const quantity = (n: number) => t(battery ? 'fuelDlg.kwh' : 'fuelDlg.litres', { n: formatNumber(n) });
    const amount = Math.min(Math.max(1, units), Math.max(1, most));
    const none = most < 1;
    if (offer.tank - offer.level < 1) {
      return (
        <Dialog title={title} actions={leave}>
          <div className="ui-row fuel-cost"><span>{t(battery ? 'fuelDlg.charged' : 'fuelDlg.full')}</span></div>
        </Dialog>
      );
    }
    return (
      <Dialog title={title} actions={<>
        <button type="button" className="ui-btn" autoFocus disabled={none} onClick={() => onBuy(amount)}>{t(stationAction[offer.service])}</button>
        {leave}
      </>}>
        <div className="fuel-slider">
          <span>{quantity(1)}</span>
          <input
            className="ui-slider"
            type="range"
            min={1}
            max={Math.max(1, most)}
            step={1}
            value={amount}
            disabled={none}
            aria-label={quantity(amount)}
            onChange={(e) => setUnits(Number(e.target.value))}
          />
          <span>{quantity(Math.max(1, most))}</span>
        </div>
        <div className="ui-row fuel-cost">{none ? <span>{t('dialog.broke')}</span> : <Price value={amount * offer.price} />}</div>
      </Dialog>
    );
  }

  const missing = Math.max(0, offer.maxHp - offer.hp);
  const affordable = Math.min(missing, Math.floor(offer.money / offer.price));
  const fine = missing < 1;
  const label = fine ? t('service.ok')
    : affordable >= missing ? priced('service.repair', { cost: Math.ceil(missing * offer.price) })
      : affordable > 0 ? priced('service.partial', { cost: Math.ceil(affordable * offer.price) }, { points: formatNumber(affordable) })
        : t('dialog.broke');
  return (
    <Dialog wide title={<>🔧 {t('service.title')}</>} actions={<>
      <button type="button" className="ui-btn" autoFocus disabled={fine || affordable <= 0} onClick={() => onBuy()}>{label}</button>
      {leave}
    </>}>
      <div className="ui-meter is-health" role="meter" aria-valuemin={0} aria-valuemax={offer.maxHp} aria-valuenow={offer.hp}>
        <i style={{ width: `${Math.min(100, offer.hp / offer.maxHp * 100)}%` }} />
      </div>
      <div className="ui-row"><span>{t('service.health')}</span><strong>{formatNumber(Math.ceil(offer.hp))} / {formatNumber(offer.maxHp)}</strong></div>
      <div className="ui-row"><span>{t('service.price', { price: offer.price })}</span></div>
      {wallet}
      {garage.length > 0 && (
        <div className="service-garage">
          <CarCarousel index={Math.min(shown, garage.length - 1)} onIndex={setShown} cars={garage} toolsOpen />
        </div>
      )}
    </Dialog>
  );
}
