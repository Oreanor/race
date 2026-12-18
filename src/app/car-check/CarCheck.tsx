'use client';

// A stand for a road car's three models, as the game loads them: its own (nearer than 45 m), the
// middle one (45-140 m) and the far stand-in. A row for each, a column for each view.
//
//   ?model=golf-mk2        the car: its file's name, its name in the game or its id ('howler', 'Ford 31', '03';
//                          default: the first road car)
//   &views=35:15,90:5,150:15,270:30   azimuth and elevation of each column (degrees)
//   &dist=8                how far the camera is (m)
//   &at=60                 each cell drawn as coarse as the car is from that far in the game (about its
//                          pixels to a degree), then blown up
//   &wire=1                the triangles' edges drawn over the models
//   &levels=near,mid,far   which rows
//   &cell=300              each cell's size (px)
//   &decals=1              the makers' stripes on, as the garage's sticker button puts them (near row)
//   &dir=check             the car's files from public/models/check/, mid/check/ and lod/check/ (a build
//                          made with CAR_ROOT, looked at while the game's own files are being rebuilt)
//
// window.__carCheck = { ready, draw() }.

import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { cars } from '@/config/vehicle.config';
import { applyBeaconPower, loadCar } from '@/rendering/vehicleLayer/carModel';
import { garagePaint } from '@/rendering/vehicleLayer/garagePaint';

const deg = Math.PI / 180;
let CELL = 300;
const NAMES: Record<string, string> = { near: 'своя', mid: 'средняя', far: 'дальняя' };

declare global {
  interface Window { __carCheck?: { ready?: boolean; error?: string; draw?: () => void } }
}

type Label = { text: string; left: number; top: number };

/** What the visible meshes under `root` cost: triangles and draws. */
function cost(root: THREE.Object3D) {
  let tris = 0, draws = 0;
  root.traverseVisible((node) => {
    if (!(node instanceof THREE.Mesh)) return;
    const geometry = node.geometry as THREE.BufferGeometry;
    const count = geometry.index ? geometry.index.count : geometry.getAttribute('position').count;
    tris += count / 3;
    draws += Array.isArray(node.material) ? Math.max(1, geometry.groups.length) : 1;
  });
  return { tris: Math.round(tris), draws };
}

export default function CarCheck() {
  const host = useRef<HTMLDivElement>(null);
  const [labels, setLabels] = useState<Label[]>([]);
  const [failure, setFailure] = useState('');

  useEffect(() => {
    const container = host.current!;
    const params = new URLSearchParams(window.location.search);
    const road = cars.filter(car => /^\/models\/[\w-]+\.glb$/.test(car.path));
    const name = params.get('model');
    CELL = Math.max(100, Number(params.get('cell') ?? 300));
    const plain = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, '');
    const listed = name ? road.find(entry => entry.path === `/models/${name}.glb`)
      ?? road.find(entry => entry.id === name || plain(entry.name) === plain(name)) : road[0];
    const dir = params.get('dir');
    const car = listed && dir && /^[\w-]+$/.test(dir) ? { ...listed, path: listed.path.replace('/models/', `/models/${dir}/`) } : listed;
    if (!car) {
      const known = road.map(entry => entry.path.slice(8, -4)).join(', ');
      window.__carCheck = { error: `no car "${name}"` };
      setFailure(`Нет машины «${name}». Есть: ${known}`);
      return;
    }
    const views = (params.get('views') ?? '35:15,90:5,150:15,270:30').split(',').map(view => view.split(':').map(Number));
    const levels = (params.get('levels') ?? 'near,mid,far').split(',');
    const wire = params.get('wire') === '1';
    // plain=1: the bare shape in white, both faces, as a model viewer shows the file (no paint hides the arches)
    const bare = params.get('plain') === '1';
    const decals = params.get('decals') === '1';
    const at = Number(params.get('at') ?? 0);
    // aim=x,y,z: the point the camera looks at, in metres (the car's middle at 0, 0.7, 0 by default)
    const [aimX, aimY, aimZ] = (params.get('aim') ?? '0,0.7,0').split(',').map(Number);
    const distance = Number(params.get('dist') ?? car.length * 1.9);
    // from `at` metres the car covers this many pixels of a cell's width
    const pixels = at ? Math.max(8, Math.round(CELL * distance / at)) : CELL;
    const renderer = new THREE.WebGLRenderer({ antialias: !at, preserveDrawingBuffer: true });
    let disposed = false;
    window.__carCheck = {};
    const scenes: { scene: THREE.Scene; level: string }[] = [];
    try {
      renderer.setPixelRatio(1);
      renderer.setSize(views.length * CELL, levels.length * CELL);
      renderer.setClearColor('#dfe4e8');
      renderer.autoClear = false;
      container.append(renderer.domElement);
      const small = new THREE.WebGLRenderTarget(pixels, pixels, { samples: 0 });
      const blit = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.MeshBasicMaterial({ map: small.texture }));
      small.texture.magFilter = THREE.NearestFilter;
      const blitScene = new THREE.Scene().add(blit), blitCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
      const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 400);
      const edges = new THREE.LineBasicMaterial({ color: '#d0402a', transparent: true, opacity: 0.5 });

      const draw = () => {
        renderer.setScissorTest(false);
        renderer.setRenderTarget(null);
        renderer.clear();
        renderer.setScissorTest(true);
        scenes.forEach(({ scene }, row) => views.forEach(([azimuth, elevation], column) => {
          camera.position.set(
            Math.sin(azimuth * deg) * Math.cos(elevation * deg) * distance + aimX,
            Math.sin(elevation * deg) * distance + aimY,
            Math.cos(azimuth * deg) * Math.cos(elevation * deg) * distance + aimZ,
          );
          camera.lookAt(aimX, aimY, aimZ);
          const left = column * CELL, y = (levels.length - 1 - row) * CELL;
          if (at) {
            renderer.setRenderTarget(small);
            renderer.setScissorTest(false);
            renderer.setClearColor('#dfe4e8');
            renderer.clear();
            renderer.render(scene, camera);
            renderer.setRenderTarget(null);
            renderer.setScissorTest(true);
            renderer.setScissor(left, y, CELL, CELL);
            renderer.setViewport(left, y, CELL, CELL);
            renderer.render(blitScene, blitCamera);
          } else {
            renderer.setScissor(left, y, CELL, CELL);
            renderer.setViewport(left, y, CELL, CELL);
            renderer.render(scene, camera);
          }
        }));
      };

      // the garage's own copy (near only) has the live paint the sticker button switches
      void Promise.all(levels.map(level => loadCar(car, !(decals && level === 'near')))).then((copies) => {
        if (disposed) return;
        const found: Label[] = [];
        copies.forEach((copy, row) => {
          const level = levels[row];
          applyBeaconPower(copy, false);
          const paint = garagePaint(copy);
          if (paint) paint.decals.value = decals ? 1 : 0;
          let shown: THREE.Object3D | undefined;
          for (const part of copy.children) {
            if (part.name !== 'car-model') continue;
            part.visible = part.userData.detail === level;
            if (part.visible) shown = part;
          }
          const scene = new THREE.Scene();
          scene.add(new THREE.HemisphereLight('#e6edf5', '#6d655c', 1.6));
          const sun = new THREE.DirectionalLight('#fff4e2', 2.4);
          sun.position.set(-0.5, 1, 0.6);
          scene.add(sun);
          const ground = new THREE.Mesh(new THREE.CircleGeometry(40, 48).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ color: '#aab1b8' }));
          ground.position.y = -0.01;
          scene.add(ground, copy);
          copy.updateMatrixWorld(true);
          if (bare && shown) {
            // (the wheels and the rest hidden: the arches as the file has them)
            for (const part of copy.children) part.visible = part === shown;
            const white = new THREE.MeshStandardMaterial({ color: '#f2f2f2', roughness: 0.8, side: THREE.DoubleSide });
            shown.traverse((node) => {
              if (node.name === 'wheel-steer' || node.userData.wheelStyle || node.userData.distantWheels) node.visible = false;
              else if (node instanceof THREE.Mesh) node.material = white;
            });
          }
          if (wire && shown) shown.traverseVisible((node) => {
            if (!(node instanceof THREE.Mesh)) return;
            const lines = new THREE.LineSegments(new THREE.WireframeGeometry(node.geometry), edges);
            lines.matrixAutoUpdate = false;
            lines.matrix.copy(node.matrixWorld);
            scene.add(lines);
          });
          scenes.push({ scene, level });
          const { tris, draws } = shown ? cost(shown) : { tris: 0, draws: 0 };
          found.push({ text: shown ? `${NAMES[level] ?? level}: ${tris} △ · ${draws} draws` : `${NAMES[level] ?? level}: нет`, left: 6, top: row * CELL + 4 });
        });
        draw();
        setLabels([{ text: `${car.name} (${car.path.slice(8, -4)})${at ? ` · как с ${at} м` : ''}`, left: views.length * CELL + 12, top: 4 }, ...found]);
        window.__carCheck = { ready: true, draw };
      }).catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        window.__carCheck = { error: message };
        setFailure(message);
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      window.__carCheck = { error: message };
      setFailure(message);
    }
    return () => { disposed = true; renderer.dispose(); renderer.domElement.remove(); };
  }, []);

  return (
    <div style={{ position: 'relative', background: '#dfe4e8', minHeight: '100vh', font: '13px system-ui, sans-serif', color: '#1d2329' }}>
      <div ref={host} />
      {labels.map(label => (
        <div key={label.text} style={{ position: 'absolute', left: label.left, top: label.top, pointerEvents: 'none', fontWeight: 600 }}>{label.text}</div>
      ))}
      {failure && <pre style={{ color: '#b00' }}>{failure}</pre>}
    </div>
  );
}
