'use client';

import { useEffect, useRef, useState, type CSSProperties } from 'react';
import Link from 'next/link';
import { CHASSIS } from '@/game/mech/MechSpec';
import { loadWalkerParts } from '@/rendering/mech/walkerParts';
import { defaults, dinosaur, startStage, views, type Reading, type Settings, type View } from './stage';
import styles from './WalkLab.module.css';

const mechSliders = [
  ['speed', 'Скорость', 6, 26, 0.5, 'км/ч'],
  ['length', 'Длина шага', 1.5, 4, 0.05, 'м'],
  ['width', 'Ширина постановки ног', 2, 4.8, 0.02, 'м'],
  ['lift', 'Подъём стопы', 0.1, 1.4, 0.05, 'м'],
  ['bob', 'Проседание корпуса', 0, 0.4, 0.01, 'м'],
  ['sway', 'Боковое качание', 0, 0.4, 0.01, 'м'],
] as const;
const dinoSliders = [
  ['speed', 'Скорость', 30, 110, 0.1, 'км/ч'],
  ['length', 'Длина шага', 9, 30, 0.1, 'м'],
  ['width', 'Ширина постановки ног', 18, 40, 0.01, 'м'],
  ['lift', 'Подъём стопы', 1, 11, 0.01, 'м'],
  ['bob', 'Проседание корпуса', 0, 3, 0.01, 'м'],
  ['sway', 'Боковое качание', 0, 3, 0.01, 'м'],
] as const;
const number = (value: number, precision = 2) => value.toFixed(precision).replace('.', ',');
const icons = {
  copy: 'M8 8H20V21H8ZM4 16H3V3H15V4',
  reset: 'M3 4V10H9M3 10A9 9 0 1 1 4 17',
  pause: 'M8 5V19M16 5V19',
  play: 'M6 4L20 12 6 20Z',
  next: 'M19 5V19M5 5L15 12 5 19Z',
  orbit: 'M12 5C6 5 2 8 2 11S6 17 12 17H15M11 13L15 17 11 21M16 6Q25 9 20 14',
};
function Icon({ name }: { name: keyof typeof icons }) {
  return <svg width="18" height="18" viewBox="0 0 24 24" fill={name === 'play' ? 'currentColor' : 'none'}
    stroke="currentColor" strokeLinejoin="round" strokeWidth={name === 'pause' ? 4 : 1.8} aria-hidden><path d={icons[name]} /></svg>;
}

export default function WalkLab({ dino = false }: { dino?: boolean }) {
  const sliders = dino ? dinoSliders : mechSliders;
  const [settings, setSettings] = useState(() => defaults(dino ? dinosaur : CHASSIS[0]));
  const [playing, setPlaying] = useState(true);
  const [rate, setRate] = useState(1);
  const [view, setView] = useState<View | null>('3/4');
  const [reading, setReading] = useState<Reading | null>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const [copy, setCopy] = useState<'idle' | 'done' | 'manual'>('idle');
  const canvas = useRef<HTMLCanvasElement>(null);
  const stage = useRef<ReturnType<typeof startStage> | null>(null);
  const controls = useRef({ settings, playing, rate });
  const chassis = dino ? dinosaur : CHASSIS.find(c => c.id === settings.chassis)!;

  useEffect(() => {
    let active = true;
    const parts = dino ? Promise.resolve() : loadWalkerParts();
    parts.then(() => {
      if (!active) return;
      stage.current = startStage(canvas.current!, controls.current, setReading, () => setView(null));
      setReady(true);
    }).catch(e => { if (active) setError(String(e)); });
    return () => {
      active = false;
      stage.current?.dispose();
      stage.current = null;
    };
  }, [dino]);

  useEffect(() => {
    if (copy !== 'done') return;
    const timer = window.setTimeout(() => setCopy('idle'), 1800);
    return () => window.clearTimeout(timer);
  }, [copy]);

  function tune(next: Settings) {
    controls.current.settings = next;
    setSettings(next);
    setCopy('idle');
  }
  function play(next: boolean) {
    controls.current.playing = next;
    setPlaying(next);
  }
  const summary = [chassis.name, ...sliders.map(([key, label, , , , unit]) =>
    `${label} ${number(settings[key], key === 'speed' ? 1 : 2)} ${unit}`)].join('\n');
  async function copySettings() {
    try { await navigator.clipboard.writeText(summary); setCopy('done'); }
    catch { setCopy('manual'); }
  }

  return (
    <div className={styles.lab}>
      <div className={styles.bar}>
        <div className={styles.brand}>
          <svg width="32" height="22" viewBox="0 0 32 22" fill="currentColor" aria-hidden>
            <path d="M0 21 9 1H15L6 21ZM9 21 18 1H24L15 21ZM18 21 27 1H32L23 21Z"/>
          </svg>
          OMNI RIDER
        </div>
        <span className={styles.subtitle}>Стенд ходьбы</span>
        <nav className={styles.nav} aria-label="Выбор модели">
          <Link href="/mech-walk" aria-current={!dino ? 'page' : undefined}>Мех</Link>
          <Link href="/dino-walk" aria-current={dino ? 'page' : undefined}>Динозавр</Link>
        </nav>
        <span className={styles.status} data-active={ready && playing}>
          {error ? 'Ошибка' : !ready ? 'Загрузка' : playing ? 'В движении' : 'Пауза'}
        </span>
      </div>
      <section className={styles.preview} aria-label="Анимация ходьбы">
        <canvas ref={canvas} aria-label={dino ? 'Динозавр на сетке с шагом 10 м' : 'Мех на метровой сетке'} />
        {!ready && <div className={styles.message}>{error || 'Загрузка модели…'}</div>}
        <div className={styles.measure}>
          <div>Темп<strong>{reading ? number(reading.cadence) : '—'} <small>шаг/с</small></strong></div>
          <div>За шаг<strong>{reading ? number(reading.length) : '—'} <small>м</small></strong></div>
        </div>
        <div className={styles.views} role="group" aria-label="Камера">
          {(Object.keys(views) as View[]).filter(name => dino || name !== 'Голова').map(name => (
            <button key={name} disabled={!ready} aria-pressed={view === name}
              onClick={() => { stage.current?.view(name); setView(name); }}>{name}</button>
          ))}
        </div>
        <div className={styles.hint}><Icon name="orbit"/> Вращайте мышью</div>
        <div className={styles.transport} role="group" aria-label="Воспроизведение">
          <button className={styles.play} disabled={!ready} onClick={() => play(!playing)}
            aria-label={playing ? 'Пауза' : 'Продолжить'} title={playing ? 'Пауза' : 'Продолжить'}>
            <Icon name={playing ? 'pause' : 'play'} />
          </button>
          <button aria-label="Следующий кадр" title="Следующий кадр" disabled={!ready}
            onClick={() => { play(false); stage.current?.advance(); }}><Icon name="next"/></button>
          <i />
          {[0.25, 0.5, 1].map(value => (
            <button key={value} aria-pressed={rate === value} onClick={() => {
              controls.current.rate = value; setRate(value);
            }}>{String(value).replace('.', ',')}×</button>
          ))}
        </div>
      </section>
      <section className={styles.panel} aria-label="Настройки походки">
        <div className={styles.heading}>
          <h1>{dino ? 'Походка динозавра' : 'Походка меха'}</h1>
          <button onClick={() => tune(defaults(chassis))}><Icon name="reset" /> Сбросить</button>
        </div>
        {dino ? <div className={styles.scale}>Тирексозавр <span>Сетка 10 × 10 м</span></div>
          : <div className={styles.chassis} role="group" aria-label="Шасси">
          {CHASSIS.map(c => <button key={c.id} aria-pressed={settings.chassis === c.id}
            onClick={() => { if (c !== chassis) tune(defaults(c)); }}>{c.name}</button>)}
        </div>}
        <div className={styles.sliders}>
          {sliders.map(([key, label, min, max, step, unit]) => {
            const value = settings[key];
            const text = `${number(value, key === 'speed' ? 1 : 2)} ${unit}`;
            return (
              <label key={key} className={styles.slider}>
                <span>{label}</span><output>{text}</output>
                <input type="range" min={min} max={max} step={step} value={value}
                  aria-label={label} aria-valuetext={text}
                  style={{ '--percent': `${100 * (value - min) / (max - min)}%` } as CSSProperties}
                  onChange={event => tune({ ...settings, [key]: event.currentTarget.valueAsNumber })} />
              </label>
            );
          })}
        </div>
        <button className={styles.copy} onClick={copySettings}>
          <Icon name="copy" />{copy === 'done' ? 'Параметры скопированы' : 'Скопировать параметры'}
        </button>
        {copy === 'manual' && <textarea readOnly value={summary} rows={7} aria-label="Параметры для копирования"
          onFocus={event => event.currentTarget.select()} />}
      </section>
    </div>
  );
}
