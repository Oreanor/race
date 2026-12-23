'use client';

// A stand for looking at the fighter while its model is worked on: the model on flat ground,
// drawn from several sides at once.
//
//   ?views=side,top,quarter  what to draw, one cell each:
//                            side, left, top, bottom, front, back  flat views that fit the model
//                            orbit:azimuth:elevation[:distance[:x:y:z]]  (degrees; azimuth 0 looks at
//                            its nose, 90 at its right side; distance and target in metres)
//   &cols=2                  cells per row
//   &color=#74797d           paint; &accent= trim
//   &insignia=usaf           a national marking in its paint (keys in insignia.ts)
//   &gear=0                  gear up (and no ground); 0.5 halfway folded
//   &sky=#5b7f95             the background (white smoke on the default white is not seen)
//   &thrust=0.6              the exhaust flames
//   &salvo=0.6               a salvo off the wings (the first wave), flown that many seconds at 60 fps:
//                            the rockets' flames and smoke, the jet standing still;
//   &rocket=ours|theirs      the same salvo as a walker's rockets (the mech's, an enemy's)
//   &flag=name               sets globalThis.__name before the build (an A/B of a change behind it)
//   &global=name:{json}      sets globalThis.__name to a value before the build (numbers to tune)
//
// window.__fighterCheck.draw() draws again (after changing the model from a script).

import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { buildFighter, FIGHTER_HARDPOINTS, fighterJets, setFighterGear, updateFighterJets, updateFighterRockets } from '@/rendering/vehicleLayer/fighterModel';
import { PostFx } from '@/world3d/map/postFx';
import { Rockets } from '@/rendering/mech/Rockets';
import { WorldParticles } from '@/rendering/effects/WorldParticles';
import { offsetPosition, type Position } from '@/game/VehicleController';
import type { ShouldersPart } from '@/game/mech/MechSpec';
import { FIGHTER_PAINT } from '@/game/Fighter';
import { garagePaint } from '@/rendering/vehicleLayer/garagePaint';

const UP = new THREE.Vector3(0, 1, 0);
const deg = Math.PI / 180;

declare global {
  interface Window { __fighterCheck?: { ready?: boolean; error?: string; model?: THREE.Object3D; draw?: () => void; THREE?: typeof THREE; report?: unknown } }
}

export default function FighterCheck() {
  const host = useRef<HTMLDivElement>(null);
  const [labels, setLabels] = useState<{ text: string; left: number; top: number }[]>([]);
  const [failure, setFailure] = useState('');

  useEffect(() => {
    const container = host.current!;
    const params = new URLSearchParams(window.location.search);
    const views = (params.get('views') ?? 'side,top,front,orbit:52:16').split(',');
    const cols = Number(params.get('cols') ?? Math.ceil(Math.sqrt(views.length)));
    const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    try {
      renderer.setPixelRatio(Number(params.get('dpr') ?? 1));
      renderer.setClearColor(params.get('sky') ?? '#eef1f4');
      renderer.autoClear = false;
      container.append(renderer.domElement);
      const scene = new THREE.Scene();
      scene.add(new THREE.HemisphereLight('#e6edf5', '#6d655c', 1.5));
      const sun = new THREE.DirectionalLight('#fff4e2', 2.4);
      sun.position.set(-0.55, 1, 0.5);
      scene.add(sun);
      const fill = new THREE.DirectionalLight('#dfe8ff', 0.7);
      fill.position.set(0.7, 0.4, -0.6);
      scene.add(fill);
      const ground = new THREE.Mesh(new THREE.CircleGeometry(60, 64).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#d3d8dd' }));
      ground.position.y = -0.02;
      scene.add(ground);

      // &flag=name sets globalThis.__name, for an A/B of a change behind such a flag
      for (const flag of params.getAll('flag')) (globalThis as Record<string, unknown>)[`__${flag}`] = true;
      // &global=name:{json} sets globalThis.__name to that value (tuning numbers behind such a hook)
      for (const entry of params.getAll('global')) {
        const at = entry.indexOf(':');
        (globalThis as Record<string, unknown>)[`__${entry.slice(0, at)}`] = JSON.parse(entry.slice(at + 1));
      }
      const model = buildFighter(params.get('color') ?? FIGHTER_PAINT, params.get('accent') ?? undefined);
      garagePaint(model)?.insignia?.set(params.get('insignia') ?? undefined);
      scene.add(model);
      const gearDown = params.get('gear') !== '0';
      const gear = model.getObjectByName('fighter-gear');
      if (gear) setFighterGear(gear, Number(params.get('gear') ?? 1));
      ground.visible = gearDown;
      const thrust = Number(params.get('thrust') ?? 0);
      updateFighterJets(model, thrust);

      // &salvo=seconds: the first wave fired off the pylons and flown, as the game does it
      let particleEye: ((eye: THREE.Vector3) => void) | null = null;
      const salvo = params.get('salvo');
      if (salvo !== null) {
        const walker = params.get('rocket') as 'ours' | 'theirs' | null;
        const rockets = new Rockets(scene, walker ?? 'ours'), fx = new WorldParticles(scene);
        const origin: Position = [0, 0], altitude = 100, dt = 1 / 60;
        const warhead: ShouldersPart = { id: 'jet-rockets', name: 'Wing rockets', weapon: 'rockets', tubes: [1, 2], damage: 200, blast: 9, reload: 2300 };
        const world = { ground: () => null, wall: () => null, cars: () => [], explode() {} };
        let now = 1000;
        for (const { x, y, z, wave } of FIGHTER_HARDPOINTS) {
          if (wave !== 0) continue;
          rockets.launch(offsetPosition(origin, -x, z), altitude + y, { e: 0, n: 1, u: 0 },
            { position: offsetPosition(origin, 0, walker ? 160 : 900), altitude }, now, warhead, -x * 0.075, !walker, 0);
        }
        updateFighterRockets(model, 1, -1);
        const eye = new THREE.Vector3(30, 10, -30);
        for (let step = Math.round(Number(salvo) * 60); step > 0; step--) {
          now += dt * 1000;
          rockets.update(dt, now, origin, 0, altitude, world, fx);
          fx.update(now, dt, origin, 0, eye);
        }
        particleEye = at => fx.update(now, 0, origin, 0, at);
      }

      const box = new THREE.Box3(), size = new THREE.Vector3(), center = new THREE.Vector3(), corner = new THREE.Vector3();
      const frameAll = () => {
        model.updateWorldMatrix(true, true);
        box.makeEmpty();
        model.traverseVisible(part => {
          if (!(part instanceof THREE.Mesh) || part.material instanceof THREE.ShaderMaterial) return;
          const position = (part.geometry as THREE.BufferGeometry).getAttribute('position');
          for (let i = 0; i < position.count; i++) box.expandByPoint(corner.fromBufferAttribute(position, i).applyMatrix4(part.matrixWorld));
        });
        box.getSize(size);
        box.getCenter(center);
      };
      const cells = (aspect: number) => views.map(view => {
        const [kind, ...rest] = view.split(':');
        const n = rest.map(Number);
        if (kind === 'orbit') {
          const azimuth = (n[0] ?? 52) * deg, elevation = (n[1] ?? 16) * deg;
          const fov = 26;
          const target = n.length >= 6 ? new THREE.Vector3(n[3], n[4], n[5]) : center.clone();
          const distance = n[2] || size.length() / 2 / Math.sin(fov * deg / 2) / Math.min(1, aspect) * 0.92;
          const camera = new THREE.PerspectiveCamera(fov, aspect, 0.1, 2000);
          camera.position.set(Math.sin(azimuth) * Math.cos(elevation), Math.sin(elevation), Math.cos(azimuth) * Math.cos(elevation))
            .multiplyScalar(distance).add(target);
          camera.lookAt(target);
          return { label: view, camera: camera as THREE.Camera };
        }
        const flatView: Record<string, { from: THREE.Vector3; up: THREE.Vector3; across: 'x' | 'y' | 'z'; rise: 'x' | 'y' | 'z' }> = {
          side: { from: new THREE.Vector3(1, 0, 0), up: UP, across: 'z', rise: 'y' },
          left: { from: new THREE.Vector3(-1, 0, 0), up: UP, across: 'z', rise: 'y' },
          top: { from: new THREE.Vector3(0, 1, 0), up: new THREE.Vector3(-1, 0, 0), across: 'z', rise: 'x' },
          bottom: { from: new THREE.Vector3(0, -1, 0), up: new THREE.Vector3(1, 0, 0), across: 'z', rise: 'x' },
          front: { from: new THREE.Vector3(0, 0, 1), up: UP, across: 'x', rise: 'y' },
          back: { from: new THREE.Vector3(0, 0, -1), up: UP, across: 'x', rise: 'y' },
        };
        const spec = flatView[kind] ?? flatView.side;
        const at = center.clone();
        let height = Math.max(size[spec.rise], size[spec.across] / aspect) * 1.06;
        if (n.length >= 3) { at[spec.across] = n[0]; at[spec.rise] = n[1]; height = n[2]; }
        const camera = new THREE.OrthographicCamera(-height * aspect / 2, height * aspect / 2, height / 2, -height / 2, 0.1, 2000);
        camera.up.copy(spec.up);
        camera.position.copy(at).addScaledVector(spec.from, 500);
        camera.lookAt(at);
        return { label: view, camera: camera as THREE.Camera };
      });

      // &haze=<seconds>: the first view alone, through the game's last pass with the heat haze
      // behind the jets at that moment of its ripples (needs &thrust)
      const hazeAt = params.get('haze');
      const post = hazeAt != null ? new PostFx() : null;
      const viewProjection = new THREE.Matrix4();
      const draw = () => {
        const width = container.clientWidth, height = container.clientHeight;
        if (post) {
          renderer.setSize(width, height, false);
          renderer.domElement.style.width = `${width}px`;
          renderer.domElement.style.height = `${height}px`;
          frameAll();
          const camera = cells(width / height)[0].camera;
          renderer.setScissorTest(false);
          renderer.setViewport(0, 0, width, height);
          scene.updateMatrixWorld();
          camera.updateMatrixWorld();
          viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
          post.setHaze(fighterJets(model), viewProjection, width / height, Number(hazeAt));
          post.begin(renderer);
          renderer.clear();
          renderer.render(scene, camera);
          post.finish(renderer, 0);
          setLabels([]);
          return;
        }
        renderer.setSize(width, height, false);
        renderer.domElement.style.width = `${width}px`;
        renderer.domElement.style.height = `${height}px`;
        const rows = Math.ceil(views.length / cols);
        const w = Math.floor(width / cols), h = Math.floor(height / rows);
        frameAll();
        renderer.setScissorTest(false);
        renderer.clear();
        renderer.setScissorTest(true);
        const placed: { text: string; left: number; top: number }[] = [];
        cells(w / h).forEach((cell, index) => {
          const col = index % cols, row = Math.floor(index / cols);
          renderer.setViewport(col * w, height - (row + 1) * h, w, h);
          renderer.setScissor(col * w + 1, height - (row + 1) * h + 1, w - 2, h - 2);
          renderer.clear();
          particleEye?.(cell.camera.position);
          renderer.render(scene, cell.camera);
          placed.push({ text: cell.label, left: col * w + 8, top: row * h + 6 });
        });
        setLabels(placed);
      };
      draw();
      let meshes = 0, triangles = 0;
      model.traverse(part => {
        if (!(part instanceof THREE.Mesh)) return;
        meshes++;
        const g = part.geometry as THREE.BufferGeometry;
        const count = (g.getIndex()?.count ?? g.getAttribute('position').count) / 3;
        triangles += part instanceof THREE.InstancedMesh ? count * part.count : count;
      });
      const round = (v: THREE.Vector3) => [v.x, v.y, v.z].map(x => Math.round(x * 100) / 100);
      window.__fighterCheck = { ready: true, model, draw, THREE,
        report: { meshes, triangles: Math.round(triangles), boundsMin: round(box.min), boundsMax: round(box.max) } };
      document.title = 'fighter-ready';
      const resize = () => draw();
      window.addEventListener('resize', resize);
      return () => {
        window.removeEventListener('resize', resize);
        renderer.dispose();
        renderer.domElement.remove();
      };
    } catch (error) {
      const text = error instanceof Error ? `${error.message}\n${error.stack ?? ''}` : String(error);
      window.__fighterCheck = { error: text };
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
