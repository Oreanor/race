'use client';

import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import Link from 'next/link';
import * as THREE from 'three';
import { modelLoader } from '../../rendering/modelLoader.ts';
import { asset } from '@/config/basePath';
import { cars } from '@/config/vehicle.config';
import { defaultWheelStyle, finishes, rimKinds, type Finish, type RimKind, type WheelStyle } from '@/rendering/vehicleLayer/wheel/wheelStyle';
import type { Mirror, WheelsFile } from './core/wheelsFile';
import { CarDoc, type Tool } from './editor/carDoc';
import { CompareView } from './editor/CompareView';
import { EditorView, WHEEL_COLORS, type Look, type ViewMode } from './editor/EditorView';
import { sampleStyle } from './editor/sampleStyle';
import { stylePresets } from './stylePresets';
import styles from './wheels.module.css';

const models = cars.filter(car => car.path.startsWith('/models/') && car.path.endsWith('.glb'))
  .map(car => ({ id: car.id, name: car.name, file: car.path.slice(car.path.lastIndexOf('/') + 1, -4), path: car.path }));

const modes: { mode: ViewMode; label: string; hint: string }[] = [
  { mode: 'mark', label: 'Разметка', hint: 'Колёса подкрашены. Клик по куску переносит его: с колеса на кузов или с кузова на ближайшее колесо.' },
  { mode: 'body', label: 'Кузов', hint: 'Только кузов. Всё, что осталось от колёс, — кликом на колесо.' },
  { mode: 'wheels', label: 'Колёса', hint: 'Только срезанное. Куски кузова, попавшие в срез, — кликом обратно.' },
  { mode: 'result', label: 'Результат', hint: 'Чистый кузов и программные колёса. Тяни центр кольца — двигаешь колесо, край — меняешь радиус.' },
];
const looks: { look: Look; label: string }[] = [
  { look: 'iso', label: '¾' }, { look: 'left', label: 'Слева' }, { look: 'right', label: 'Справа' }, { look: 'front', label: 'Спереди' }, { look: 'top', label: 'Сверху' },
];

function disposeScene(scene: THREE.Object3D) {
  const materials = new Set<THREE.Material>(), textures = new Set<THREE.Texture>();
  scene.traverse((node) => {
    if (!(node instanceof THREE.Mesh)) return;
    node.geometry.dispose();
    for (const material of Array.isArray(node.material) ? node.material : [node.material]) materials.add(material);
  });
  for (const material of materials) {
    for (const value of Object.values(material)) if (value instanceof THREE.Texture) textures.add(value);
    material.dispose();
  }
  for (const texture of textures) {
    if (typeof ImageBitmap !== 'undefined' && texture.image instanceof ImageBitmap) texture.image.close();
    texture.dispose();
  }
}

/** A part's colour and what it is finished in. */
function Metal({ label, color, finish, disabled, onColor, onFinish }: {
  label: string; color: string; finish: Finish; disabled?: boolean; onColor(color: string): void; onFinish(finish: Finish): void;
}) {
  return <label className={styles.metal}>
    <span>{label}</span>
    <input type="color" value={color} disabled={disabled} onChange={event => onColor(event.target.value)} aria-label={`${label}: цвет`} />
    <select value={finish} disabled={disabled} onChange={event => onFinish(event.target.value as Finish)} aria-label={`${label}: отделка`}>
      {finishes.map(entry => <option key={entry.finish} value={entry.finish}>{entry.label}</option>)}
    </select>
  </label>;
}

function Slider({ label, value, min, max, step = 1, unit = '', onChange }: {
  label: string; value: number; min: number; max: number; step?: number; unit?: string; onChange(value: number): void;
}) {
  return <label className={styles.slider}>
    <span>{label}</span><output>{Number(value.toFixed(step < 1 ? 1 : 0))}{unit}</output>
    <input type="range" min={min} max={max} step={step} value={value} onChange={event => onChange(event.target.valueAsNumber)} />
  </label>;
}

export default function WheelEditor() {
  const [file, setFile] = useState(models[0].file);
  const [doc, setDoc] = useState<CarDoc | null>(null);
  const [status, setStatus] = useState('Загружаем модель…');
  const [mode, setMode] = useState<ViewMode>('result');
  const [tool, setTool] = useState<Tool>('piece');
  const [brush, setBrush] = useState(18);
  const [selected, setSelected] = useState(0);
  const [spin, setSpin] = useState(true);
  const [steer, setSteer] = useState(0);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [, bump] = useReducer((n: number) => n + 1, 0);
  const viewHost = useRef<HTMLDivElement>(null), compareHost = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null), compare = useRef<CompareView | null>(null);
  const lastTouch = useRef({ key: '', at: 0 });
  const model = models.find(entry => entry.file === file) ?? models[0];

  // the model named in the address, so a car can be linked to
  useEffect(() => {
    const asked = new URLSearchParams(window.location.search).get('model');
    if (asked && models.some(entry => entry.file === asked)) setFile(asked);
  }, []);

  useEffect(() => {
    const host = viewHost.current!, side = compareHost.current!;
    let editor: EditorView, pair: CompareView;
    try {
      editor = new EditorView(host, {
        onChange: () => bump(),
        onSelect: wheel => setSelected(wheel),
        onNote: text => setNote(text),
      });
      pair = new CompareView(side);
    } catch {
      setStatus('WebGL недоступен в этом браузере.');
      return;
    }
    view.current = editor;
    compare.current = pair;
    return () => { view.current = null; compare.current = null; editor.dispose(); pair.dispose(); };
  }, []);

  useEffect(() => {
    let cancelled = false, scene: THREE.Group | null = null;
    setDoc(null);
    setStatus('Загружаем модель…');
    void (async () => {
      try {
        const gltf = await modelLoader().loadAsync(asset(model.path));
        if (cancelled) { disposeScene(gltf.scene); return; }
        scene = gltf.scene;
        const next = new CarDoc(model.file, scene);
        const saved = await fetch(asset(`/models/wheels/${model.file}.json`), { cache: 'no-store' }).then(response => response.ok ? response.json() as Promise<WheelsFile> : null, () => null);
        if (cancelled) return;
        let message = '';
        if (saved && !next.load(saved)) message = 'Сохранённая разметка сделана для другой версии модели — начата заново.';
        setNote(message);
        setSelected(0);
        setDoc(next);
        setStatus('');
      } catch {
        if (!cancelled) setStatus('Не удалось загрузить модель.');
      }
    })();
    return () => { cancelled = true; if (scene) disposeScene(scene); };
  }, [model.file, model.path]);

  useEffect(() => {
    view.current?.setDoc(doc);
    // for poking at from the console
    (window as unknown as { wheels?: unknown }).wheels = { doc, view: view.current, compare: compare.current, sampleStyle };
  }, [doc]);
  useEffect(() => { view.current?.setMode(mode); }, [mode, doc]);
  useEffect(() => { view.current?.setSelected(selected); }, [selected, doc]);
  useEffect(() => { view.current?.setSpin(spin); }, [spin, doc]);
  useEffect(() => { view.current?.setSteer(steer * Math.PI / 180); }, [steer, doc]);
  useEffect(() => {
    const radius = doc ? doc.cutters[Math.min(selected, doc.wheels - 1)]?.r ?? 0.05 : 0.05;
    view.current?.setTool(tool, radius * brush / 100);
  }, [tool, brush, doc, selected]);
  // the pair of wheels follows every change to the cut or the style
  useEffect(() => { compare.current?.show(doc, selected); });

  /** A change from the panel: one undo step per control touched, however long it is dragged. */
  const touch = useCallback((key: string) => {
    if (!doc) return;
    const now = performance.now();
    if (lastTouch.current.key !== key || now - lastTouch.current.at > 900) doc.checkpoint();
    lastTouch.current = { key, at: now };
    doc.dirty = true;
  }, [doc]);
  const recut = () => { view.current?.refresh(); bump(); };
  const restyle = () => { view.current?.restyle(); bump(); };

  const save = useCallback(async () => {
    if (!doc || saving) return;
    setSaving(true);
    try {
      const response = await fetch(asset('/api/wheels'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: doc.name, file: doc.toFile() }) });
      if (!response.ok) throw new Error(String(response.status));
      doc.dirty = false;
      doc.saved = true;
      setNote(`Сохранено в public/models/wheels/${doc.name}.json`);
    } catch {
      setNote('Не сохранилось: запись работает только на dev-сервере (npm run dev).');
    }
    setSaving(false);
  }, [doc, saving]);

  const undo = useCallback((back: boolean) => {
    if (!doc || !(back ? doc.undo() : doc.redo())) return;
    lastTouch.current.key = '';
    view.current?.refresh();
    bump();
  }, [doc]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'SELECT') && (target as HTMLInputElement).type !== 'range') return;
      if ((event.ctrlKey || event.metaKey) && event.code === 'KeyZ') { event.preventDefault(); undo(!event.shiftKey); }
      else if ((event.ctrlKey || event.metaKey) && event.code === 'KeyY') { event.preventDefault(); undo(false); }
      else if ((event.ctrlKey || event.metaKey) && event.code === 'KeyS') { event.preventDefault(); void save(); }
      else if (event.code === 'KeyB') setTool('brush');
      else if (event.code === 'KeyV') setTool('piece');
      else if (event.code === 'BracketLeft') setBrush(value => Math.max(3, Math.round(value * 0.8)));
      else if (event.code === 'BracketRight') setBrush(value => Math.min(80, Math.round(value * 1.25) + 1));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [undo, save]);

  const choose = (next: string) => {
    if (next === file) return;
    if (doc?.dirty && !window.confirm('Правки этой модели не сохранены и пропадут. Перейти?')) return;
    setFile(next);
    window.history.replaceState(null, '', `?model=${next}`);
  };
  const step = (by: number) => choose(models[(models.indexOf(model) + by + models.length) % models.length].file);

  const wheel = doc ? Math.min(selected, doc.wheels - 1) : 0;
  const cutter = doc?.cutters[wheel];
  const place = doc?.place(wheel);
  const style = doc?.style ?? defaultWheelStyle;
  const across = doc ? doc.topology.max[2] - doc.topology.min[2] : 1;
  const middle = doc ? (doc.topology.min[2] + doc.topology.max[2]) / 2 : 0;
  const setStyle = (key: string, change: Partial<WheelStyle>) => {
    if (!doc) return;
    touch(`style-${key}`);
    doc.style = { ...doc.style, ...change };
    restyle();
  };
  const setCut = (key: string, change: Parameters<CarDoc['setCutter']>[1]) => {
    if (!doc) return;
    touch(`cut-${wheel}-${key}`);
    doc.setCutter(wheel, change);
    recut();
  };
  const setPlace = (key: string, change: Partial<NonNullable<typeof place>>) => {
    if (!doc || !place) return;
    touch(`place-${wheel}-${key}`);
    doc.setPlace(wheel, { ...place, ...change });
    restyle();
  };
  const result = mode === 'result';
  const holed = style.kind === 'disc' || style.kind === 'slots' || style.kind === 'truck' || style.kind === 'tractor';

  return <main className={styles.page}>
    <div className={styles.top}>
      <Link href="/" className={styles.back}>← К игре</Link>
      <h1>Разбор колёс</h1>
      <div className={styles.model}>
        <button type="button" onClick={() => step(-1)} aria-label="Предыдущая модель">‹</button>
        <select value={model.file} onChange={event => choose(event.target.value)} aria-label="Модель">
          {models.map(entry => <option key={entry.file} value={entry.file}>{entry.name}</option>)}
        </select>
        <button type="button" onClick={() => step(1)} aria-label="Следующая модель">›</button>
      </div>
      <div className={styles.save}>
        <span className={styles.state}>{!doc ? '' : doc.dirty ? 'есть несохранённые правки' : doc.saved ? 'сохранено' : 'авторазметка, не сохранена'}</span>
        <button type="button" className={styles.primary} disabled={!doc || saving} onClick={() => void save()}>Сохранить</button>
      </div>
    </div>

    <div className={styles.workbench}>
      <section className={styles.stage} aria-label="Модель">
        <div className={styles.bar}>
          <div className={styles.toggle} role="group" aria-label="Что показывать">
            {modes.map(entry => <button key={entry.mode} type="button" aria-pressed={mode === entry.mode} onClick={() => setMode(entry.mode)}>{entry.label}</button>)}
          </div>
          <div className={styles.looks}>
            {looks.map(entry => <button key={entry.look} type="button" onClick={() => view.current?.look(entry.look)}>{entry.label}</button>)}
            <button type="button" disabled={!doc?.canUndo} onClick={() => undo(true)} title="Ctrl+Z">↶ Отменить</button>
            <button type="button" disabled={!doc?.canRedo} onClick={() => undo(false)} title="Ctrl+Y">↷</button>
          </div>
        </div>
        <div ref={viewHost} className={styles.canvas} />
        {status && <p className={styles.notice} role="status">{status}</p>}
        <p className={styles.hint}>{modes.find(entry => entry.mode === mode)!.hint} Тянуть — вращать, правой кнопкой — двигать, колесо мыши — приближать.</p>
      </section>

      <aside className={styles.side}>
        {note && <p className={styles.note} role="status">{note}</p>}

        <section className={styles.card}>
          <h2>Колесо</h2>
          <div className={styles.chips} role="group" aria-label="Колесо">
            {doc?.cutters.map((_, k) => <button key={k} type="button" aria-pressed={k === wheel} style={{ '--chip': WHEEL_COLORS[k % WHEEL_COLORS.length] } as React.CSSProperties}
              onClick={() => setSelected(k)} onDoubleClick={() => view.current?.focus(k)} title="Двойной клик — приблизить">
              {doc.label(k)}<small>{doc.count(k)}</small>
            </button>)}
            <button type="button" className={styles.ghost} disabled={!doc} onClick={() => view.current?.focus(wheel)}>Приблизить</button>
          </div>
          <div ref={compareHost} className={styles.compare} />
          <div className={styles.captions}><span>{doc?.mounts ? 'Базовый стиль' : 'Родное'}</span><span>Сгенерированное</span></div>
        </section>

        {!result && <section className={styles.card}>
          <h2>Срез</h2>
          <div className={styles.toggle} role="group" aria-label="Чем переносить">
            <button type="button" aria-pressed={tool === 'piece'} onClick={() => setTool('piece')} title="V">Кусок целиком</button>
            <button type="button" aria-pressed={tool === 'brush'} onClick={() => setTool('brush')} title="B">Кисть</button>
          </div>
          {tool === 'brush'
            ? <Slider label="Размер кисти" value={brush} min={3} max={80} unit="% радиуса" onChange={setBrush} />
            : <p className={styles.small}>Клик переносит всё, что срослось в один кусок по эту сторону среза.</p>}
          <p className={styles.small}>Shift + тянуть — красить кистью. [ и ] — размер.</p>
          {cutter && <>
            <Slider label="Запас по радиусу" value={cutter.margin * 100} min={-15} max={45} unit="%" onChange={value => setCut('margin', { margin: value / 100 })} />
            <Slider label="Глубина среза" value={cutter.depth * 100} min={30} max={300} step={5} unit="% ширины" onChange={value => setCut('depth', { depth: value / 100 })} />
            <Slider label="Ширина шины" value={cutter.width / cutter.r * 100} min={25} max={170} unit="% радиуса" onChange={value => setCut('width', { width: cutter.r * value / 100 })} />
            <Slider label="Вынос наружу" value={(cutter.face - middle) * cutter.side / across * 100} min={25} max={55} step={0.5} unit="% ширины" onChange={value => setCut('face', { face: middle + cutter.side * across * value / 100 })} />
            <div className={styles.row}>
              {!doc?.mounts && <button type="button" onClick={() => { touch(`refit-${wheel}-${performance.now()}`); doc!.refit(wheel); recut(); }}>Найти шину заново</button>}
              <button type="button" disabled={!doc!.byHand} onClick={() => { touch(`clear-${performance.now()}`); doc!.clearManual(); recut(); }}>Сбросить ручные правки ({doc!.byHand})</button>
            </div>
          </>}
          <p className={styles.small}>Кольцо на модели: центр — двигать, край — радиус. Внешний контур — граница среза. Кольца видны с той стороны машины, на которую смотришь.</p>
        </section>}

        <section className={styles.card}>
          <h2>Кузов</h2>
          <div className={styles.radios} role="radiogroup" aria-label="Какая половина лучше">
            {([['left', 'Левая половина — на обе стороны'], ['right', 'Правая половина — на обе стороны'], ['none', 'Не отражать']] as [Mirror, string][]).map(([value, label]) =>
              <label key={value}><input type="radio" name="mirror" checked={(doc?.mirror ?? 'none') === value} disabled={!doc}
                onChange={() => { touch(`mirror-${value}`); doc!.mirror = value; restyle(); if (mode !== 'result') setMode('result'); }} />{label}</label>)}
          </div>
          {doc && doc.mirror !== 'none' && <Slider label="Плоскость симметрии" value={(doc.plane - middle) / across * 100} min={-6} max={6} step={0.1} unit="%"
            onChange={(value) => { touch('plane'); doc.plane = middle + across * value / 100; restyle(); }} />}
          <p className={styles.small}>Лево и право — по ходу машины. Колёса выбранной стороны отражаются вместе с кузовом.</p>
        </section>

        {result && place && <section className={styles.card}>
          <h2>Посадка колеса {doc!.label(wheel)}</h2>
          <Slider label="Радиус" value={place.r / doc!.cutters[wheel].r * 100} min={70} max={140} unit="% родного" onChange={value => setPlace('r', { r: doc!.cutters[wheel].r * value / 100 })} />
          <Slider label="Ширина" value={place.width / place.r * 100} min={25} max={170} unit="% радиуса" onChange={value => setPlace('width', { width: place.r * value / 100 })} />
          <Slider label="Вынос наружу" value={(place.face - middle) * doc!.cutters[wheel].side / across * 100} min={25} max={58} step={0.5} unit="% ширины"
            onChange={value => setPlace('face', { face: middle + doc!.cutters[wheel].side * across * value / 100 })} />
          <div className={styles.row}>
            <button type="button" onClick={() => { touch(`ground-${wheel}`); setPlace('y', { y: doc!.topology.min[1] + place.r }); }}>Поставить на землю</button>
            <button type="button" onClick={() => { touch(`reset-${wheel}-${performance.now()}`); doc!.resetPlace(wheel); restyle(); }}>Как у родного</button>
          </div>
          <label className={styles.check}><input type="checkbox" checked={spin} onChange={event => setSpin(event.target.checked)} />Крутить колёса</label>
          <Slider label="Поворот передних" value={steer} min={-35} max={35} unit="°" onChange={setSteer} />
        </section>}

        <section className={styles.card}>
          <h2>Вид колеса</h2>
          <label className={styles.field}>Диск
            <select value={style.kind} onChange={event => setStyle('kind', { kind: event.target.value as RimKind })}>
              {rimKinds.map(entry => <option key={entry.kind} value={entry.kind}>{entry.label}</option>)}
            </select>
          </label>
          {style.kind !== 'cap' && <Slider label={holed ? 'Отверстий' : 'Спиц'} value={style.count} min={holed ? 0 : 3} max={40} onChange={value => setStyle('count', { count: value })} />}
          <Slider label="Диск в шине" value={style.rim * 100} min={40} max={88} unit="%" onChange={value => setStyle('rim', { rim: value / 100 })} />
          {style.kind !== 'cap' && <Slider label={holed ? 'Размер отверстий' : 'Толщина спиц'} value={style.spoke * 100} min={10} max={100} unit="%" onChange={value => setStyle('spoke', { spoke: value / 100 })} />}
          {style.kind === 'spokes' && <Slider label="Сужение спиц к ободу" value={style.taper * 100} min={-100} max={100} step={5} unit="%" onChange={value => setStyle('taper', { taper: value / 100 })} />}
          <Slider label="Широкая полка обода" value={style.dish * 100} min={0} max={50} unit="%" onChange={value => setStyle('dish', { dish: value / 100 })} />
          <Slider label="Утоплен в шину" value={style.inset * 100} min={0} max={45} unit="%" onChange={value => setStyle('inset', { inset: value / 100 })} />
          <Slider label="Выпуклость к ступице" value={style.cone * 100} min={-30} max={20} unit="%" onChange={value => setStyle('cone', { cone: value / 100 })} />
          <Slider label={style.kind === 'cap' ? 'Колпак закрывает' : 'Ступица'} value={style.hub * 100} min={10} max={97} unit="%" onChange={value => setStyle('hub', { hub: value / 100 })} />
          <Slider label="Гайки" value={style.lugs} min={0} max={10} onChange={value => setStyle('lugs', { lugs: value })} />
          <Metal label="Диск" color={style.metal} finish={style.finish} onColor={metal => setStyle('metal', { metal })} onFinish={finish => setStyle('finish', { finish })} />
          <Metal label={style.kind === 'cap' ? 'Колпак' : 'Колпачок'} color={style.cap} finish={style.capFinish} onColor={cap => setStyle('cap', { cap })} onFinish={capFinish => setStyle('cap-finish', { capFinish })} />
          <label className={styles.check}><input type="checkbox" checked={style.lip !== null}
            onChange={event => setStyle('lip', { lip: event.target.checked ? '#d9dcdf' : null })} />Обод другого цвета, чем диск</label>
          {style.lip !== null && <Metal label="Обод" color={style.lip} finish={style.lipFinish} onColor={lip => setStyle('lip-color', { lip })} onFinish={lipFinish => setStyle('lip-finish', { lipFinish })} />}
          <label className={styles.check}><input type="checkbox" checked={Boolean(style.band)}
            onChange={event => setStyle('band', { band: event.target.checked ? { from: style.rim + 0.06, to: style.rim + 0.2, color: '#f0efe9' } : null })} />Полоса на боковине шины</label>
          {style.band && <>
            <label className={styles.metal}><span>Полоса</span><input type="color" value={style.band.color} onChange={event => setStyle('band-color', { band: { ...style.band!, color: event.target.value } })} aria-label="Полоса: цвет" /></label>
            <Slider label="Полоса от" value={style.band.from * 100} min={45} max={95} unit="%" onChange={value => setStyle('band-from', { band: { ...style.band!, from: value / 100 } })} />
            <Slider label="Полоса до" value={style.band.to * 100} min={45} max={95} unit="%" onChange={value => setStyle('band-to', { band: { ...style.band!, to: value / 100 } })} />
          </>}
          <div className={styles.row}>
            {!doc?.mounts && <button type="button" disabled={!doc} onClick={() => {
              const read = doc && sampleStyle(doc, wheel);
              if (!read) { setNote('С этого колеса цвета не читаются: мало граней, обращённых наружу.'); return; }
              setStyle(`sample-${performance.now()}`, read);
            }}>Цвета и размер диска с модели</button>}
            <button type="button" disabled={!doc} onClick={() => setStyle(`preset-${performance.now()}`, { ...defaultWheelStyle, ...stylePresets[doc!.name] })}>Как задано для модели</button>
          </div>
        </section>
      </aside>
    </div>
  </main>;
}
