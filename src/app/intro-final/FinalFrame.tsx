'use client';

import { useEffect, useRef, useState } from 'react';
import type { Stage } from '@/rendering/intro/stage';
import type { Framing } from '@/rendering/intro/alliance';
import { FORMATION } from '@/rendering/intro/formation';
import { FINAL_FRAME, EPIGRAPH_SECONDS, SNAP, STILL } from '@/rendering/intro/timeline';
import { FINALE_FIRST, FPS, frameSeconds } from '../../../scripts/intro/format';
import styles from './frame.module.css';

const original: Framing = FINAL_FRAME;
/** the places the moves in a link are counted from: another number when those in formation.ts change */
const LAYOUT = '2';
const controls = {
  forward: { label: 'Весь строй и камера', min: -100, max: 100, step: .1, keys: 'S / W', hint: 'Назад / к дракону' },
  tilt: { label: 'Наклон камеры', min: -.5, max: 15, step: .05, keys: 'Q / E', hint: 'Ниже / выше' },
  yaw: { label: 'Облёт камеры', min: -180, max: 180, step: .1, keys: 'A / D', hint: 'Влево / вправо' },
};
type Axis = keyof typeof controls;
/** what can be added: a copy of the vehicle with this number (formation.ts) */
const templates = [[6, 'Танк'], [1, 'Мех'], [12, 'Тяжёлый мех'], [20, 'Патруль'], [23, 'Купе'], [24, 'Пожарная']] as const;
const axes = Object.keys(controls) as Axis[];
const hotkeys: Record<string, [Axis, number]> = {
  KeyS: ['forward', -1], KeyW: ['forward', 1],
  KeyQ: ['tilt', -.1], KeyE: ['tilt', .1],
  KeyA: ['yaw', -.5], KeyD: ['yaw', .5],
};

function limit(axis: Axis, value: number) {
  const { min, max, step } = controls[axis];
  if (!Number.isFinite(value)) return 0;
  if (axis === 'yaw' && Math.abs(value) > 180) value = ((value + 180) % 360 + 360) % 360 - 180;
  return Math.max(min, Math.min(max, Number((Math.round(value / step) * step).toFixed(2))));
}

export default function FinalFrame() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const playback = useRef<HTMLCanvasElement>(null);
  const drag = useRef<{ x: number; y: number; orbit: boolean; pick?: ReturnType<NonNullable<Stage['pick']>>; start: Framing } | null>(null);
  const [stage, setStage] = useState<Stage>();
  const [error, setError] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [template, setTemplate] = useState<number>(6);
  const [settings, setSettings] = useState(original);
  const [compare, setCompare] = useState(false);
  const [copied, setCopied] = useState("");
  const active = compare ? original : settings;
  const current = useRef(active);

  useEffect(() => {
    const life = new AbortController();
    const params = new URLSearchParams(location.search);
    // The moves in a link count from the places in formation.ts. Links made before those were
    // the approved ones (`layout=full`) keep only their camera.
    const complete = params.get('layout') === LAYOUT;
    const initial: Framing = { ...original };
    for (const axis of axes) if (params.has(axis)) initial[axis] = limit(axis, Number(params.get(axis)));
    const zoom = Number(params.get('zoom'));
    if (zoom >= .35 && zoom <= 4) initial.zoom = zoom;
    initial.added = (complete ? params.getAll('add') : []).map(Number).filter(n => templates.some(([id]) => id === n)).slice(0, 12);
    if (complete) initial.removed = params.getAll('hide').map(Number).filter(n => Number.isInteger(n) && n >= 0 && n < FORMATION + initial.added!.length);
    for (const token of complete ? params.getAll('move') : []) {
      const [i, x, z] = token.split(',').map(Number);
      if (Number.isInteger(i) && i >= -3 && i < FORMATION + initial.added.length && Math.max(Math.abs(x), Math.abs(z)) <= (i < 0 ? .28 : 100)) {
        (initial.offsets ??= {})[i] = [x, z];
      }
    }
    setSettings(initial);
    async function prepare() {
      const { makeStage } = await import('@/rendering/intro/stage');
      life.signal.throwIfAborted();
      const scene = await makeStage(canvas.current!, life.signal, 'still');
      // Run the same poses as the export, including the first frozen frame.
      const last = Math.ceil((SNAP + EPIGRAPH_SECONDS) * FPS);
      for (let i = FINALE_FIRST; i <= last; i++) scene.render(frameSeconds(i));
      setStage(scene);
    }
    prepare().catch(reason => {
      if (life.signal.aborted) return;
      console.error(reason);
      setError(true);
      life.abort();
    });
    return () => life.abort();
  }, []);

  useEffect(() => {
    if (!stage || playing) return;
    const observer = new ResizeObserver(() => stage.render(STILL, current.current));
    observer.observe(canvas.current!);
    return () => observer.disconnect();
  }, [stage, playing]);

  useEffect(() => {
    current.current = active;
    if (playing || !stage) return;
    const frame = requestAnimationFrame(() => stage.render(STILL, active));
    return () => cancelAnimationFrame(frame);
  }, [stage, playing, active]);

  useEffect(() => {
    if (playing) {
      // Give each run a fresh rig clock. The editable pose stays untouched underneath.
      const life = new AbortController();
      let id = 0;
      async function replay() {
        const { makeStage } = await import('@/rendering/intro/stage');
        life.signal.throwIfAborted();
        const scene = await makeStage(playback.current!, life.signal, 'still');
        const start = performance.now();
        let next = FINALE_FIRST;
        function play(now: number) {
          const due = FINALE_FIRST + Math.floor((now - start) * FPS / 1000);
          for (let count = 0; next <= due && count < 2; count++) {
            const time = frameSeconds(next++);
            scene.render(Math.min(STILL, time), current.current);
            if (time >= STILL) {
              setPlaying(false);
              return;
            }
          }
          id = requestAnimationFrame(play);
        }
        id = requestAnimationFrame(play);
      }
      replay().catch(() => { if (!life.signal.aborted) setPlaying(false); });
      return () => { cancelAnimationFrame(id); life.abort(); };
    }
  }, [playing]);

  useEffect(() => {
    function keydown(event: KeyboardEvent) {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.code === 'Space' && !(event.target instanceof HTMLButtonElement)) {
        event.preventDefault();
        setCompare(true);
      }
      const key = hotkeys[event.code];
      if (key) {
        const [axis, delta] = key;
        setSettings(s => ({ ...s, [axis]: limit(axis, s[axis] + delta) }));
      }
    }
    const release = () => setCompare(false);
    const keyup = (e: KeyboardEvent) => { if (e.code === 'Space') release(); };
    window.addEventListener('keydown', keydown);
    window.addEventListener('keyup', keyup);
    window.addEventListener('blur', release);
    return () => {
      window.removeEventListener('keydown', keydown);
      window.removeEventListener('keyup', keyup);
      window.removeEventListener('blur', release);
    };
  }, []);

  async function copyFrame(format: "link" | "json") {
    const url = new URL(location.href);
    url.search = '?layout=' + LAYOUT;
    for (const axis of axes) url.searchParams.set(axis, String(settings[axis]));
    if (settings.zoom) url.searchParams.set('zoom', String(settings.zoom));
    for (const id of settings.added ?? []) url.searchParams.append('add', String(id));
    for (const id of settings.removed ?? []) url.searchParams.append('hide', String(id));
    for (const [i, offset] of Object.entries(settings.offsets ?? {})) {
      url.searchParams.append('move', [i, ...offset].join(','));
    }
    const text = format === "link" ? url.href : JSON.stringify({ version: 1, ...settings });
    try {
      await navigator.clipboard.writeText(text);
      setCopied(format);
      setTimeout(() => setCopied(''), 1800);
    } catch {
      window.prompt('Скопируйте настройки кадра', text);
    }
  }

  return <div className={styles.editor}>
    <div className={styles.bar}>
      <button disabled={!stage} onClick={() => setPlaying(p => !p)}>{playing ? 'Стоп' : '▶ Проиграть сцену'}</button>
      <span>{Math.round((active.zoom ?? 1) * 100)}%</span>
      <select aria-label="Тип техники" value={template} onChange={e => setTemplate(Number(e.target.value))}>
        {templates.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
      </select>
      <button disabled={!stage || (settings.added?.length ?? 0) >= 12} onClick={() => setSettings(s => {
        const added = [...s.added ?? [], template];
        const k = added.length - 1;
        const offset: [number, number] = [((k + 2) % 5 - 2) * 9, -Math.floor(k / 5) * 13];
        return { ...s, added, offsets: { ...s.offsets, [FORMATION + k]: offset } };
      })}>+ Добавить</button>
      <button onClick={() => setSettings(original)}>Сбросить</button>
      <button onClick={() => copyFrame('json')}>{copied === 'json' ? 'Скопировано' : 'Копировать JSON'}</button>
      <button className={styles.copy} onClick={() => copyFrame('link')}>{copied === 'link' ? 'Скопировано' : 'Копировать ссылку'}</button>
    </div>
    <div className={styles.preview}>
      <canvas ref={canvas} aria-label="Финальный кадр на набережной"
        onDoubleClick={e => {
          if (playing || compare || e.shiftKey) return;
          const rect = e.currentTarget.getBoundingClientRect();
          const hit = stage?.pick?.(2 * (e.clientX - rect.left) / rect.width - 1, 1 - 2 * (e.clientY - rect.top) / rect.height);
          if (!hit || hit.index < 0 || !window.confirm('Убрать эту машину из кадра вместе с её эффектами?')) return;
          setSettings(s => ({ ...s, removed: [...s.removed ?? [], hit.index] }));
        }}
        onAuxClick={e => { if (e.button === 1) e.preventDefault(); }}
        onPointerDown={e => {
          if (e.button === 1) e.preventDefault();
          if (playing || e.button > 1 || !stage || compare) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          const rect = e.currentTarget.getBoundingClientRect();
          const pick = e.button === 0 && !e.shiftKey ? stage.pick?.(
            2 * (e.clientX - rect.left) / rect.width - 1, 1 - 2 * (e.clientY - rect.top) / rect.height) : undefined;
          drag.current = { pick, x: e.clientX, y: e.clientY, orbit: e.button === 1, start: settings };
        }}
        onLostPointerCapture={() => { drag.current = null; }}
        onPointerMove={e => {
          if (!drag.current) return;
          const { x, y, orbit, start, pick } = drag.current;
          const dy = (y - e.clientY) / e.currentTarget.clientHeight;
          if (pick) {
            const [dx, dz] = start.offsets?.[pick.index] ?? [0, 0];
            if (pick.index < 0) {
              const angle = (n: number) => Math.max(-.28, Math.min(.28, Math.round(n * 1000) / 1000));
              const offset: [number, number] = [angle(dx + (e.clientX - x) * .004), angle(dz - dy * 2)];
              setSettings(s => ({ ...s, offsets: { ...s.offsets, [pick.index]: offset } }));
              return;
            }
            const horizontal = (e.clientX - x) * pick.scale;
            // Keep depth controllable even at the low, nearly horizontal camera angle.
            const back = (e.clientY - y) * pick.scale * 3;
            const clamp = (n: number) => Math.max(-100, Math.min(100, Math.round(n * 100) / 100));
            const offset: [number, number] = [clamp(dx + horizontal * pick.right - back * pick.depth),
              clamp(dz + horizontal * pick.depth + back * pick.right)];
            setSettings(s => ({ ...s, offsets: { ...s.offsets, [pick.index]: offset } }));
          } else if (orbit) {
            const dx = (e.clientX - x) / e.currentTarget.clientWidth;
            setSettings(s => ({ ...s, yaw: limit('yaw', start.yaw + dx * 180), tilt: limit('tilt', start.tilt + dy * 20) }));
          } else {
            setSettings(s => ({ ...s, forward: limit('forward', start.forward + dy * 180) }));
          }
        }}
        onWheel={e => {
          if (e.ctrlKey || !e.deltaY || compare) return;
          const step = Math.sign(e.deltaY);
          if (drag.current?.orbit) {
            setSettings(s => ({ ...s, forward: limit('forward', s.forward - step * (e.shiftKey ? .1 : 2)) }));
          } else {
            const factor = Math.pow(e.shiftKey ? 1.02 : 1.1, -step);
            setSettings(s => ({ ...s, zoom: Math.min(4, Math.max(.35, (s.zoom ?? 1) * factor)) }));
          }
        }} />
      {playing && <canvas ref={playback} aria-label="Просмотр сцены" />}
      {!stage && <div role="status">{error ? 'Не удалось загрузить сцену. Обновите страницу.' : 'Готовим финальный кадр…'}</div>}
      {compare && <span>Исходный кадр</span>}
    </div>
    <div className={styles.panel}>
      {axes.map(axis => {
        const { label, min, max, step, keys, hint } = controls[axis];
        const value = active[axis];
        return <label key={axis}>
          <strong>{label}</strong>
          <output>{value > 0 && '+'}{value.toFixed(axis === 'tilt' ? 2 : 1)}{axis === 'forward' ? ' м' : '°'}</output>
          <input type="range" min={min} max={max} step={step} value={value} aria-label={label}
            onChange={e => setSettings({ ...settings, [axis]: e.currentTarget.valueAsNumber })} />
          <span>{hint}</span><b>{keys}</b>
        </label>;
      })}
    </div>
    <div className={styles.help}>ЛКМ — техника и головы · Двойной клик — убрать · Shift + ЛКМ — весь строй · Колесо — зум · Зажать — облёт · Пробел — сравнить</div>
  </div>;
}
