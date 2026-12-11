'use client';

// The landmark models (world3d/landmarks) on an open lawn, in the props' own light: the place to
// look at them while they are made. Beside each: a person 1.8 m tall, a car, and a six-storey
// Paris house (20 m) for scale.
//   ?id=eiffel_tower           the model (default: the first in the registry)
//   ?lod=0|1|2                 one LOD only (default: by distance, as in the game)
//   ?view=front|back|left|right|34|top|human|under|far   a camera preset; drag to look round
// window.__landmarks.view(name) / .lod(n|null) / .stats() for checks from the console.

import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { simpleLit, standaloneUniforms } from '@/world3d/map/simpleLit';
import { LANDMARKS } from '@/world3d/landmarks/registry';
import { createLandmarkModel } from '@/world3d/landmarks/models';

type View = { at: [number, number, number]; look: [number, number, number] };

export default function LandmarkViewer() {
  const host = useRef<HTMLDivElement>(null);
  const [note, setNote] = useState('');

  useEffect(() => {
    const container = host.current!;
    const params = new URLSearchParams(window.location.search);
    const landmark = LANDMARKS.find((l) => l.id === params.get('id')) ?? LANDMARKS[0];
    const [x0, y0, z0, x1, y1, z1] = landmark.bounds;
    const height = y1 - y0, reach = Math.max(x1 - x0, z1 - z0) / 2;
    // how far the cameras stand back: by the height, or for a low, wide one (Stonehenge) by its spread
    const size = Math.max(height, reach * 0.6);

    const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor('#b7cddd');
    renderer.domElement.style.cssText = 'width:100%;height:100%;display:block';
    container.append(renderer.domElement);
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(40, 1, 0.3, 20000);
    const controls = new OrbitControls(camera, renderer.domElement);
    const uniforms = standaloneUniforms();

    const disposables: { dispose(): void }[] = [];
    const lawn = new THREE.Mesh(new THREE.PlaneGeometry(12000, 12000).rotateX(-Math.PI / 2), simpleLit('#7f9a68', uniforms));
    scene.add(lawn);
    disposables.push(lawn.geometry, lawn.material as THREE.Material);
    // a gravel square under the model
    const square = new THREE.Mesh(new THREE.PlaneGeometry((reach + 40) * 2, (reach + 40) * 2).rotateX(-Math.PI / 2).translate(0, 0.05, 0), simpleLit('#cdbf9f', uniforms));
    scene.add(square);
    disposables.push(square.geometry, square.material as THREE.Material);

    // for scale, in front of the model's +z face: a person, a car, a Paris house
    const scale = new THREE.Group();
    const part = (w: number, h: number, d: number, color: string, x: number, y: number, z: number) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d).translate(x, y + h / 2, z), simpleLit(color, uniforms));
      disposables.push(mesh.geometry, mesh.material as THREE.Material);
      scale.add(mesh);
    };
    const front = reach + 12;
    part(0.45, 1.5, 0.3, '#2d4a7a', 0, 0, front);
    part(0.24, 0.3, 0.24, '#d8b48f', 0, 1.5, front);
    part(1.85, 1.45, 4.6, '#c0392b', 5, 0, front);
    part(24, 20, 14, '#e3d8c2', -30, 0, front + 10);
    part(24.4, 3.2, 14.4, '#5f6b74', -30, 20, front + 10);
    scene.add(scale);

    const model = createLandmarkModel(landmark, uniforms);
    const lods = model?.lods ?? [];
    let disposed = false;
    const show = () => {
      if (!model || disposed) return;
      for (const detail of model.details) scene.add(model.build(detail));
      const counts = model.details.slice().sort().map((d) => model.triangles[d]).join(' / ');
      setNote(`${landmark.name}, ${landmark.city} · треугольников: ${counts} · рядом: человек 1,8 м, машина, дом 20 м`);
    };
    if (model) {
      disposables.push(model);
      if (model.pending) {
        setNote(`${landmark.name} — загрузка…`);
        model.pending.then(show, () => { if (!disposed) setNote(`${landmark.name} — ошибка загрузки модели`); });
      } else show();
    } else setNote(`${landmark.name} — модели ещё нет`);
    let forced: number | null = params.has('lod') ? Number(params.get('lod')) : null;
    const lodFor = (d: number) => {
      const wanted = forced ?? (d < landmark.lods[0] ? 0 : d < landmark.lods[1] ? 1 : 2);
      return model?.details.find((detail) => detail === wanted) ?? 0;
    };

    const views: Record<string, View> = {
      front: { at: [0, size * 0.35, size * 2.1], look: [0, height * 0.42, 0] },
      back: { at: [0, size * 0.35, -size * 2.1], look: [0, height * 0.42, 0] },
      left: { at: [-size * 2.1, size * 0.35, 0], look: [0, height * 0.42, 0] },
      right: { at: [size * 2.1, size * 0.35, 0], look: [0, height * 0.42, 0] },
      34: { at: [size * 1.4, size * 0.55, size * 1.5], look: [0, height * 0.4, 0] },
      top: { at: [0.01, size * 2.6, 0.01], look: [0, 0, 0] },
      human: { at: [8, 1.7, front + 30], look: [0, height * 0.45, 0] },
      under: { at: [0, 1.7, reach * 0.4], look: [0, height * 0.35, -reach * 0.1] },
      far: { at: [size * 6, size * 0.6, size * 8], look: [0, height * 0.4, 0] },
    };
    const view = (name: string) => {
      const v = views[name] ?? views[34];
      camera.position.set(...v.at);
      controls.target.set(...v.look);
      controls.update();
    };
    view(params.get('view') ?? '34');

    const stats = () => {
      const d = camera.position.distanceTo(new THREE.Vector3(0, height * 0.4, 0));
      const lod = lodFor(d);
      const group = lods[lod];
      if (!group || !model) return null;
      const box = new THREE.Box3().setFromObject(group);
      return {
        id: landmark.id, lod, distance: Math.round(d),
        triangles: model.triangles,
        draws: lods.map((g) => g?.children.length ?? null),
        bounds: [box.min, box.max].map((p) => [p.x, p.y, p.z].map((n) => Math.round(n * 100) / 100)),
      };
    };
    (window as unknown as { __landmarks: unknown }).__landmarks = {
      view, stats,
      look: (at: [number, number, number], target: [number, number, number]) => { camera.position.set(...at); controls.target.set(...target); controls.update(); },
      lod: (n: number | null) => { forced = n; },
    };

    const resize = () => {
      const w = container.clientWidth, h = container.clientHeight;
      renderer.setSize(w, h, false);
      camera.aspect = w / Math.max(1, h);
      camera.updateProjectionMatrix();
    };
    resize();
    window.addEventListener('resize', resize);
    let raf = 0;
    const middle = new THREE.Vector3(0, height * 0.4, 0);
    const frame = () => {
      raf = requestAnimationFrame(frame);
      controls.update();
      const lod = lodFor(camera.position.distanceTo(middle));
      lods.forEach((g, i) => { if (g) g.visible = i === lod; });
      uniforms.uCameraPos.value.copy(camera.position);
      renderer.render(scene, camera);
    };
    raf = requestAnimationFrame(frame);
    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', resize);
      controls.dispose();
      for (const d of disposables) d.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, []);

  return (
    <main style={{ position: 'fixed', inset: 0, background: '#b7cddd' }}>
      <div ref={host} style={{ position: 'absolute', inset: 0 }} />
      <p style={{ position: 'absolute', left: 12, right: 12, bottom: 8, margin: 0, font: '12px/1.4 system-ui', color: '#1d2a33' }}>{note}</p>
    </main>
  );
}
