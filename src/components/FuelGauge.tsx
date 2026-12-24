'use client';
import { useEffect, useState } from 'react';
import type { FuelHud } from '@/game/offers';
import { formatDistance, t } from '@/i18n';
import { useLang } from '@/i18n/react';

/**
 * Tachometer (needle = revs) and fuel tank gauge. The engine pushes ~10 updates a second through
 * `subscribe`, so the rest of the HUD does not re-render with it.
 */
export default function FuelGauge({ subscribe }: { subscribe: (fn: ((fuel: FuelHud) => void) | null) => void }) {
  useLang();
  const [fuel, setFuel] = useState<FuelHud | null>(null);
  useEffect(() => {
    subscribe(setFuel);
    return () => subscribe(null);
  }, [subscribe]);
  if (!fuel) return null;
  // planes, walkers, beasts and tanks: speed and fuel only, no tachometer
  const tacho = fuel.rpm != null;
  const rpm = Math.max(0, Math.min(1, fuel.rpm ?? 0));
  const angle = -90 + rpm * 180;
  const redline = rpm > 0.85;
  const rpmRead = Math.round(rpm * 8000);
  const fill = fuel.tank > 0 ? Math.max(0, Math.min(1, fuel.level / fuel.tank)) : 0;
  const fuelAngle = -90 + fill * 180;
  const station = fuel.station == null ? null : formatDistance(fuel.station);
  const low = fill < 0.15;
  return (
    <div className={`fuel-gauge${tacho && redline ? ' is-redline' : ''}${low ? ' is-low' : ''}${fuel.refuelling ? ' is-refuelling' : ''}`}>
      {tacho && <div className="gauge-col">
      <div className="gauge-dial"><svg viewBox="0 0 120 70" width="120" height="70" role="meter" aria-label={t('rpm.label')} aria-valuemin={0} aria-valuemax={8000} aria-valuenow={rpmRead}>
        <path d="M14 62 A46 46 0 0 1 106 62" className="fuel-arc" />
        <path d="M98.4 37.2 A46 46 0 0 1 106 62" className="fuel-arc-low" />
        {Array.from({ length: 5 }, (_, i) => {
          const a = Math.PI - (i / 4) * Math.PI;
          const x1 = 60 + Math.cos(a) * 46, y1 = 62 - Math.sin(a) * 46;
          const x2 = 60 + Math.cos(a) * (i % 2 ? 40 : 37), y2 = 62 - Math.sin(a) * (i % 2 ? 40 : 37);
          return <line key={i} x1={x1} y1={y1} x2={x2} y2={y2} className="fuel-tick" />;
        })}
        <text x="10" y="69" className="fuel-label">0</text>
        <text x="100" y="69" className="fuel-label">8</text>
      </svg><Needle angle={angle} /></div>
      <span className="gauge-caption">{Math.round(rpmRead / 100) * 100} {t('rpm.unit')}</span>
      </div>}
      <div className="gauge-col">
      {/* Fuel tank: same dial as the tachometer, E on the left, red zone near empty. */}
      <div className="gauge-dial tank-gauge"><svg viewBox="0 0 120 70" width="120" height="70" role="meter" aria-label={t(fuel.battery ? 'battery.label' : 'unit.l')} aria-valuemin={0} aria-valuemax={Math.round(fuel.tank)} aria-valuenow={Math.ceil(fuel.level)}>
        <path d="M14 62 A46 46 0 0 1 106 62" className="fuel-arc" />
        <path d="M14 62 A46 46 0 0 1 19 41.1" className="fuel-arc-low" />
        {Array.from({ length: 5 }, (_, i) => {
          const a = Math.PI - (i / 4) * Math.PI;
          const x1 = 60 + Math.cos(a) * 46, y1 = 62 - Math.sin(a) * 46;
          const x2 = 60 + Math.cos(a) * (i % 2 ? 40 : 37), y2 = 62 - Math.sin(a) * (i % 2 ? 40 : 37);
          return <line key={i} x1={x1} y1={y1} x2={x2} y2={y2} className="fuel-tick" />;
        })}
        <text x="10" y="69" className="fuel-label">E</text>
        <text x="102" y="69" className="fuel-label">F</text>
        <path d={fuel.battery ? 'M52 41 h14 v10 H52 Z M68 44 v4 M60 43 l-3 3 h4 l-3 3' : 'M54 52 h9 v-12 h-9 z M56 43 h5 M63 43 l4 3 v5'} className="tank-icon" />
      </svg><Needle angle={fuelAngle} /></div>
      <span className="gauge-caption">{fuel.refuelling ? t(fuel.battery ? 'battery.charging' : 'fuel.refuelling') : station ? t('fuel.station', { d: station }) : ' '}</span>
      </div>
      {fuel.hub && (
        <div className="fuel-readout">
          <span className="fuel-hub-line">{fuel.hub.kind === 'airport' ? '✈' : fuel.hub.kind === 'station' ? '🚂' : '⚓'} {formatDistance(fuel.hub.distance)}</span>
        </div>
      )}
    </div>
  );
}

/** The dial's hand and its hub, over the dial and not in it: the hand never rests, and drawn into
 * the picture it had the browser paint the page anew every frame. */
function Needle({ angle }: { angle: number }) {
  return <><i className="fuel-needle" style={{ transform: `rotate(${angle.toFixed(1)}deg)` }} /><i className="fuel-hub" /></>;
}
