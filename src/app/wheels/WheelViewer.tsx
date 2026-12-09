'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { asset } from '@/config/basePath';
import { cars } from '@/config/vehicle.config';
import Preview from './Preview';
import { extractWheels } from './wheelGeometry';
import styles from './wheels.module.css';

const models = cars.filter(car => car.path.startsWith('/models/') && car.path.endsWith('.glb'));
const defaults = { radius: 106, depth: 31 };

function disposeGeometry(object: THREE.Object3D) {
  object.traverse(node => { if (node instanceof THREE.Mesh) node.geometry.dispose(); });
}

function disposeModel(object: THREE.Object3D) {
  disposeGeometry(object);
  const materials = new Set<THREE.Material>(), textures = new Set<THREE.Texture>();
  object.traverse(node => {
    if (!(node instanceof THREE.Mesh)) return;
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

function modelName(path: string) { return path.slice(path.lastIndexOf('/') + 1, -4); }

export default function WheelViewer() {
  const [id, setId] = useState('01');
  const [showOriginal, setShowOriginal] = useState(false);
  const [draft, setDraft] = useState(defaults);
  const [cut, setCut] = useState(defaults);
  const [loaded, setLoaded] = useState<{ id: string; scene: THREE.Group } | null>(null);
  const [errorId, setErrorId] = useState<string | null>(null);
  const car = models.find(car => car.id === id)!;
  const model = loaded?.id === id ? loaded.scene : null;

  useEffect(() => {
    let cancelled = false;
    let acquired: THREE.Group | null = null;
    void new GLTFLoader().loadAsync(asset(car.path)).then(({ scene }) => {
      if (cancelled) { disposeModel(scene); return; }
      acquired = scene;
      scene.traverse(node => {
        if (!(node instanceof THREE.Mesh)) return;
        for (const material of Array.isArray(node.material) ? node.material : [node.material]) material.side = THREE.DoubleSide;
      });
      setLoaded({ id: car.id, scene });
    }, () => { if (!cancelled) setErrorId(car.id); });
    return () => { cancelled = true; if (acquired) disposeModel(acquired); };
  }, [car]);

  const result = useMemo(() => {
    if (!model) return null;
    const parts = extractWheels(model, modelName(car.path), cut.radius / 100, cut.depth / 100);
    const tray = new THREE.Group();
    const size = parts.bounds.getSize(new THREE.Vector3());
    const perSide = parts.wheels.length / 2;
    for (const [i, wheel] of parts.wheels.entries()) {
      if (!wheel.children.length) continue;
      const center = new THREE.Box3().setFromObject(wheel, true).getCenter(new THREE.Vector3());
      wheel.position.copy(center).negate();
      const mount = new THREE.Group();
      mount.add(wheel);
      mount.position.set((i % perSide - (perSide - 1) / 2) * size.x * .235, (i < perSide ? .113 : -.113) * size.x, 0);
      if (i < perSide) mount.rotation.y = Math.PI;
      tray.add(mount);
    }
    return { body: parts.body, tray, found: tray.children.length, total: parts.wheels.length };
  }, [car.path, cut, model]);

  useEffect(() => () => {
    if (result) { disposeGeometry(result.body); disposeGeometry(result.tray); }
  }, [result]);

  const dirty = cut.radius !== draft.radius || cut.depth !== draft.depth;
  const loadStatus = model ? '' : errorId === id ? 'Не удалось загрузить модель.' : 'Загружаем модель…';

  return <main className={styles.page}>
    <div className={styles.top}>
      <Link href="/" className={styles.back}>← К игре</Link>
      <h1>Разбор колёс</h1>
      <label className={styles.modelChoice}>Модель
        <select value={id} onChange={event => {
          const nextCar = models.find(entry => entry.id === event.target.value)!;
          const nextCut = modelName(nextCar.path) === 'optimus' ? { ...defaults, depth: 40 } : defaults;
          setLoaded(null);
          setErrorId(null);
          setId(nextCar.id);
          setCut(nextCut);
          setDraft(nextCut);
          setShowOriginal(false);
        }}>
          {models.map(entry => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
        </select>
      </label>
    </div>
    <div className={styles.workbench}>
      <section className={styles.panel} aria-labelledby="body-label">
        <div className={styles.bar}>
          <h2 id="body-label">Кузов</h2>
          <div className={styles.toggle} role="group" aria-label="Вид модели">
            <button type="button" aria-pressed={!showOriginal} onClick={() => setShowOriginal(false)}>Без колёс</button>
            <button type="button" aria-pressed={showOriginal} onClick={() => setShowOriginal(true)}>Оригинал</button>
          </div>
        </div>
        <Preview model={showOriginal ? model : result?.body ?? null} fitKey={model ? id : ''} label="Вращение кузова" />
        {loadStatus && <p className={styles.notice} role="status">{loadStatus}</p>}
      </section>
      <section className={styles.panel} aria-labelledby="wheels-label">
        <div className={styles.bar}>
          <h2 id="wheels-label">Снятые колёса</h2>
          {result && <span className={styles.count} role="status">{result.found} из {result.total}</span>}
        </div>
        <Preview model={result?.tray ?? null} fitKey={model ? id : ''} label="Вращение снятых колёс" wheels />
      </section>
    </div>
    <div className={styles.footer}>
      <p>Потяни, чтобы повернуть. Колесо мыши или жест двумя пальцами приближает модель.</p>
      <form className={styles.adjust} onSubmit={event => { event.preventDefault(); setCut(draft); }}>
        <label>Радиус <output>{draft.radius}%</output>
          <input type="range" min="75" max="140" value={draft.radius} onChange={event => setDraft({ ...draft, radius: event.target.valueAsNumber })} />
        </label>
        <label>Глубина <output>{draft.depth}%</output>
          <input type="range" min="12" max="43" value={draft.depth} onChange={event => setDraft({ ...draft, depth: event.target.valueAsNumber })} />
        </label>
        <button type="submit" disabled={!result || !dirty}>Применить срез</button>
      </form>
    </div>
  </main>;
}
