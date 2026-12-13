'use client';

// A stand for looking at the beasts while their models are worked on, one alone at its own size or
// several in a row, each brought to the same length, to compare their make and colours.
//
//   ?beast=lizard|worm|dino|dragon[,…]  which (several: side by side along x, each fitted to `fit` long)
//   &fit=20                       how long each is made in a row of several (m)
//   &t=1                          seconds of idle motion run before the picture
//   &rear=1                       the worm up on its tail (0…1); &open=1 its jaws wide
//   &night=1                      eyes lit as headlamps
//   &views=orbit:az:el[:dist[:x:y:z]],…  (degrees; azimuth 0 looks at its nose, 90 at its right side; metres)
//   &cols=2                       cells per row
//   &flag=name                    sets globalThis.__name before the build (an A/B of a change behind it)
//
// window.__beastCheck = { models, draw(), pose(t), THREE }.

import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { BEAST_BODY_PAINT } from '@/game/mech/MechSpec';
import type { Position } from '@/game/VehicleController';
import { buildDinoMech } from '@/rendering/mech/mechModel';
import { MechRig } from '@/rendering/mech/MechRig';
import { buildDragon } from '@/rendering/vehicleLayer/dragonModel';
import { buildLizard } from '@/rendering/vehicleLayer/lizardModel';
import { buildSpider, SpiderRig } from '@/rendering/vehicleLayer/spiderModel';
import { buildWorm, WormRig } from '@/rendering/vehicleLayer/wormModel';

const deg = Math.PI / 180;

/** The box round what shows of `object` (no headlamp beams, nothing hidden or see-through). */
function shownBox(object: THREE.Object3D, box = new THREE.Box3()) {
  box.makeEmpty();
  const part = new THREE.Box3();
  const walk = (node: THREE.Object3D) => {
    if (!node.visible || /headlight|beam/i.test(node.name)) return;
    if (node instanceof THREE.Mesh && !(node.material as THREE.Material).transparent) {
      node.geometry.computeBoundingBox();
      box.union(part.copy(node.geometry.boundingBox!).applyMatrix4(node.matrixWorld));
    }
    node.children.forEach(walk);
  };
  object.updateWorldMatrix(true, true);
  walk(object);
  return box;
}

declare global {
  interface Window { __beastCheck?: { ready?: boolean; error?: string; models?: Record<string, unknown>; draw?: () => void; pose?: (t: number) => void; THREE?: typeof THREE } }
}

export default function BeastCheck() {
  const host = useRef<HTMLDivElement>(null);
  const [labels, setLabels] = useState<{ text: string; left: number; top: number }[]>([]);
  const [failure, setFailure] = useState('');

  useEffect(() => {
    const container = host.current!;
    const params = new URLSearchParams(window.location.search);
    const views = (params.get('views') ?? 'orbit:60:18,orbit:135:25,orbit:90:4,orbit:0:20').split(',');
    const kindsCount = (params.get('beast') ?? 'lizard').split(',').length;
    const cols = Number(params.get('cols') ?? (kindsCount > 1 ? views.length : Math.ceil(Math.sqrt(views.length))));
    const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    try {
      renderer.setPixelRatio(1);
      renderer.setClearColor(params.get('sky') ?? '#eef1f4');
      renderer.autoClear = false;
      container.append(renderer.domElement);
      const scene = new THREE.Scene();
      scene.add(new THREE.HemisphereLight('#e6edf5', '#6d655c', 1.5));
      const sun = new THREE.DirectionalLight('#fff4e2', 2.4);
      sun.position.set(-0.55, 1, 0.5);
      scene.add(sun);
      const ground = new THREE.Mesh(new THREE.CircleGeometry(600, 64).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#d3d8dd' }));
      ground.position.y = -0.05;
      scene.add(ground);
      for (const flag of params.getAll('flag')) (globalThis as Record<string, unknown>)[`__${flag}`] = true;

      const kinds = (params.get('beast') ?? 'lizard').split(',');
      const night = Number(params.get('night') ?? 0);
      const fit = Number(params.get('fit') ?? 20);
      const start: Position = [37.6, 55.75];
      const models: Record<string, unknown> = {};
      const steps: ((dt: number, time: number) => void)[] = [];
      const holders: THREE.Group[] = [];
      const buildMs: Record<string, number> = {};
      models.buildMs = buildMs;
      for (const kind of kinds) {
        const started = performance.now();
        const holder = new THREE.Group();
        scene.add(holder);
        holders.push(holder);
        if (kind === 'lizard') {
          const model = buildLizard();
          holder.add(model.root);
          model.setHeadlights(night);
          models.lizard = model;
          steps.push((dt, time) => model.articulate({ dt, time, travel: 0, turn: 0, pitch: 0, aim: null, gripping: false }));
        } else if (kind === 'worm') {
          const model = buildWorm();
          holder.add(model.root);
          const rig = new WormRig(model);
          rig.ghost = false;
          const rear = Number(params.get('rear') ?? 0), open = Number(params.get('open') ?? 0);
          rig.body.reset(start, 0, 0);
          models.worm = { model, rig };
          steps.push(dt => rig.update(dt, start, 0, 0, { rear, open, speed: 0 }));
        } else if (kind === 'dino') {
          const model = buildDinoMech(BEAST_BODY_PAINT);
          holder.add(model.root);
          const rig = new MechRig(model);
          models.dino = { model, rig };
          steps.push(dt => rig.update(dt, start, 0, 0, 0, () => 0, null, { boost: 0, up: 0, night }));
        } else if (kind === 'spider') {
          const model = buildSpider(params.get('paint') ?? '#3b3f45');
          holder.add(model.root);
          const rig = new SpiderRig(model);
          model.setHeadlights(night);
          models.spider = { model, rig };
          const floor = (position: Position) => ({ position, altitude: 0, normal: new THREE.Vector3(0, 1, 0) });
          steps.push(dt => rig.update(dt, start, 0, 0, 0, floor, null));
        } else if (kind === 'dragon') {
          const model = buildDragon();
          holder.add(model.root);
          const hull = model.hull, hullAt = hull.position.clone(), hullTurn = hull.rotation.clone();
          model.setHeadlights?.(night);
          models.dragon = model;
          steps.push((dt, time) => {
            hull.position.copy(hullAt);
            hull.rotation.copy(hullTurn);
            model.articulate!({ dt, time, travel: 0, turn: 0, pitch: 0, aim: null, gripping: false });
          });
        }
        buildMs[`${kind}-${Object.keys(buildMs).length}`] = Math.round(performance.now() - started);
      }
      let clock = 0;
      const pose = (seconds: number) => {
        const dt = 1 / 60;
        for (; clock <= seconds; clock += dt) for (const step of steps) step(dt, clock);
        if (holders.length > 1) {
          // each fitted to the same length, all standing at the middle (each is drawn in its own cells)
          for (const holder of holders) {
            holder.scale.setScalar(1);
            holder.position.set(0, 0, 0);
            const box = shownBox(holder), size = box.getSize(new THREE.Vector3());
            const k = fit / Math.max(size.z, 1e-3);
            holder.scale.setScalar(k);
            holder.position.set(-(box.min.x + box.max.x) / 2 * k, 0, -(box.min.z + box.max.z) / 2 * k);
          }
        }
      };
      pose(Number(params.get('t') ?? 1));

      const box = new THREE.Box3(), size = new THREE.Vector3(), center = new THREE.Vector3();
      /** a cell for each beast in each view: [which beast, the view] */
      const shots = holders.flatMap((holder, i) => views.map(view => ({ holder, view, label: holders.length > 1 ? `${kinds[i]} ${view}` : view })));
      const camera = (view: string, aspect: number) => {
        const n = view.split(':').slice(1).map(Number);
        const azimuth = (n[0] ?? 52) * deg, elevation = (n[1] ?? 16) * deg, fov = 26;
        const target = n.length >= 6 ? new THREE.Vector3(n[3], n[4], n[5]) : center.clone();
        const distance = n[2] || size.length() / 2 / Math.sin(fov * deg / 2) / Math.min(1, aspect) * 0.8;
        const lens = new THREE.PerspectiveCamera(fov, aspect, 0.1, 6000);
        lens.position.set(Math.sin(azimuth) * Math.cos(elevation), Math.sin(elevation), Math.cos(azimuth) * Math.cos(elevation))
          .multiplyScalar(distance).add(target);
        lens.lookAt(target);
        return lens;
      };
      const draw = () => {
        const width = container.clientWidth, height = container.clientHeight;
        renderer.setSize(width, height, false);
        renderer.domElement.style.width = `${width}px`;
        renderer.domElement.style.height = `${height}px`;
        const rows = Math.ceil(shots.length / cols);
        const w = Math.floor(width / cols), h = Math.floor(height / rows);
        renderer.setScissorTest(false);
        renderer.clear();
        renderer.setScissorTest(true);
        const placed: { text: string; left: number; top: number }[] = [];
        shots.forEach((shot, index) => {
          for (const holder of holders) holder.visible = holder === shot.holder;
          shownBox(shot.holder, box).getSize(size);
          box.getCenter(center);
          const col = index % cols, row = Math.floor(index / cols);
          renderer.setViewport(col * w, height - (row + 1) * h, w, h);
          renderer.setScissor(col * w + 1, height - (row + 1) * h + 1, w - 2, h - 2);
          renderer.clear();
          renderer.render(scene, camera(shot.view, w / h));
          placed.push({ text: shot.label, left: col * w + 8, top: row * h + 6 });
        });
        for (const holder of holders) holder.visible = true;
        setLabels(placed);
      };
      draw();
      window.__beastCheck = { ready: true, models, draw, THREE, pose: (t: number) => { pose(t); draw(); } };
      document.title = 'beast-ready';
      const resize = () => draw();
      window.addEventListener('resize', resize);
      return () => {
        window.removeEventListener('resize', resize);
        renderer.dispose();
        renderer.domElement.remove();
      };
    } catch (error) {
      const text = error instanceof Error ? `${error.message}\n${error.stack ?? ''}` : String(error);
      window.__beastCheck = { error: text };
      setFailure(text);
      return () => { renderer.dispose(); renderer.domElement.remove(); };
    }
  }, []);

  return (
    <div ref={host} style={{ position: 'fixed', inset: 0, background: '#eef1f4', overflow: 'hidden' }}>
      {labels.map(label => (
        <div key={`${label.left}|${label.top}`} style={{ position: 'absolute', left: label.left, top: label.top, zIndex: 2,
          font: '12px/1.2 monospace', color: '#333', background: 'rgba(255,255,255,0.7)', padding: '1px 5px' }}>{label.text}</div>
      ))}
      {failure && <pre style={{ position: 'absolute', inset: 0, zIndex: 3, margin: 0, padding: 16, color: '#a00', background: '#fff', whiteSpace: 'pre-wrap' }}>{failure}</pre>}
    </div>
  );
}
