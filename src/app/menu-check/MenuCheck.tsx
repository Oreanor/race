'use client';
import { useEffect, useMemo, useState } from 'react';
import { cars, compareFleet } from '@/config/vehicle.config';
import CarShowroom from '@/components/CarShowroom';
import { Price } from '@/components/Price';
import { t } from '@/i18n';
import { useDragLayout } from './useDragLayout';

/**
 * The menu's car card and trip plaque as the game shows them before setting off, without the
 * city, the map or the save: for laying out the card, the paint and the wheels quickly.
 * Every car is ours here. What is changed is saved like in the game (it is the same storage).
 * ?car=<id or model file> opens on that car; ?tools=1 the paint and the wheels under it; ?night=1 the night theme; ?bg=#hex the backdrop.
 * "Move" (or the M key) drags the plaques and the controls in them instead of using them
 * (Shift: the one around); the offsets are listed to copy into the CSS, and kept over reloads.
 */
export default function MenuCheck() {
  // the address is read in the browser only: drawn there, so the server's page never differs
  const [params, setParams] = useState<URLSearchParams>();
  useEffect(() => setParams(new URLSearchParams(location.search)), []);
  return params ? <Menu params={params} /> : null;
}

function Menu({ params }: { params: URLSearchParams }) {
  const line = useMemo(() => [...cars].sort(compareFleet), []);
  const wanted = params.get('car');
  const [index, setIndex] = useState(() => {
    const found = wanted ? line.findIndex(car => car.id === wanted || car.path.endsWith('/' + wanted + '.glb')) : -1;
    return Math.max(0, found);
  });
  const owned = useMemo(() => line.map(car => car.id), [line]);
  const [moving, setMoving] = useState(false);
  const layout = useDragLayout(moving);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.code === 'KeyM' && !(e.target instanceof HTMLInputElement)) setMoving(on => !on);
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);
  const moved = Object.entries(layout.offsets).filter(([, at]) => at.x || at.y);
  return (
    <main className="game-shell" data-theme={params.get('night') ? 'night' : 'day'} style={{ position: 'fixed', inset: 0, background: params.get('bg') ?? '#cfe0b8' }}>
      <div className="brand-stage is-ready">
        <div className="brand-stage-stack">
          <span className="brand stage-brand">omni rider</span>
          <div className="brand-stage-slot">
            <section className="intro">
              <div className="trip-card">
                <CarShowroom cars={line} index={index} onIndex={setIndex} money={1_000_000} owned={owned} onBuy={() => {}}
                  // ?lot=<id>: dealt as a showroom in town is, each card by chance
                  lotId={params.get('lot') ?? undefined}
                  // ?tools=1: the paint and the wheels open under the card, as on a new game's menu
                  toolsOpen={params.get('tools') === '1'}
                  top={
                    <div className="intro-trip">
                      <label className="intro-field">
                        <span className="intro-dest-label">{t('intro.driver')}</span>
                        <input className="ui-input intro-name" aria-label={t('net.name')} placeholder="Racer" readOnly />
                      </label>
                      <div className="intro-purse"><Price value={1_000_000} /></div>
                      <div className="city-search">
                        <label className="search intro-dest">
                          <span className="intro-dest-label">{t('intro.destination')}</span>
                          <input className="ui-input intro-city" aria-label={t('intro.destination')} placeholder="Coimbra" readOnly />
                        </label>
                      </div>
                    </div>
                  }
                  go={<button className="ui-btn drive" type="button">{t('drive')}</button>} />
              </div>
            </section>
          </div>
        </div>
      </div>
      <aside data-layout-panel style={{ position: 'fixed', top: 10, left: 10, zIndex: 100, width: 250, padding: 10, borderRadius: 10,
        background: '#fffffff0', boxShadow: '0 4px 20px #0003', font: '12px/1.4 system-ui', color: '#15212a' }}>
        <label style={{ display: 'flex', gap: 6, fontWeight: 700 }}>
          <input type="checkbox" checked={moving} onChange={() => setMoving(!moving)} /> Move (M){moving ? ' · Shift: the one around' : ''}
        </label>
        {moved.length > 0 && (
          <>
            <ul style={{ margin: '6px 0', paddingLeft: 16 }}>
              {moved.map(([key, at]) => (
                <li key={key} style={{ fontWeight: key === layout.picked ? 700 : 400 }}>
                  {key}: {at.x}, {at.y} <button type="button" onClick={() => layout.reset(key)}>×</button>
                </li>
              ))}
            </ul>
            <button type="button" onClick={() => navigator.clipboard?.writeText(moved.map(([key, at]) => `${key}: ${at.x}px ${at.y}px`).join('\n'))}>Copy</button>
            {' '}<button type="button" onClick={() => layout.reset()}>Reset all</button>
          </>
        )}
      </aside>
      <style>{`.is-dragging-layout .is-layout-hover{outline:2px dashed #e0702a;outline-offset:2px;cursor:move}`}</style>
    </main>
  );
}
