'use client';

// A stand with every model's wheel side by side, as the game builds it, to judge what in them is
// worth its triangles.
//
//   ?view=34:18          azimuth and elevation of the camera (degrees; 0:0 looks square at the face)
//   &wire=1              the triangles' edges drawn over the wheel
//   &cols=6              cells per row (by default as many as fit the window)
//   &only=golf-mk2,…     just these models
//
// window.__wheelCheck = { ready, draw() }.

import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { stylePresets } from '@/app/wheels/stylePresets';
import { cars } from '@/config/vehicle.config';
import { wheelGeometry, wheelMaterials } from '@/rendering/vehicleLayer/wheel/wheelModel';
import { defaultWheelStyle } from '@/rendering/vehicleLayer/wheel/wheelStyle';

const deg = Math.PI / 180;
/** the cars' names by their model files: 'ford-31' → 'Ford 31' */
const carNames = new Map(cars.map(car => [car.path.slice(car.path.lastIndexOf('/') + 1, -4), car.name]));
const CELL = 220;

declare global {
  interface Window { __wheelCheck?: { ready?: boolean; error?: string; draw?: () => void } }
}

export default function WheelCheck() {
  const host = useRef<HTMLDivElement>(null);
  const [labels, setLabels] = useState<{ name: string; tris: number; draws: number; left: number; top: number }[]>([]);
  const [failure, setFailure] = useState('');

  useEffect(() => {
    const container = host.current!;
    const params = new URLSearchParams(window.location.search);
    const [azimuth, elevation] = (params.get('view') ?? '34:18').split(':').map(Number);
    const wire = params.get('wire') === '1';
    const only = params.get('only')?.split(',');
    const names = ['default', ...Object.keys(stylePresets)].filter(name => !only || only.includes(name));
    const cols = Number(params.get('cols') ?? Math.max(1, Math.floor(window.innerWidth / CELL)));
    const rows = Math.ceil(names.length / cols);
    const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    window.__wheelCheck = {};
    try {
      renderer.setPixelRatio(1);
      renderer.setSize(cols * CELL, rows * CELL);
      renderer.setClearColor('#eef1f4');
      renderer.autoClear = false;
      renderer.setScissorTest(true);
      container.append(renderer.domElement);
      const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 50);
      const distance = 4.6;
      camera.position.set(
        Math.sin(azimuth * deg) * Math.cos(elevation * deg) * distance,
        Math.sin(elevation * deg) * distance,
        Math.cos(azimuth * deg) * Math.cos(elevation * deg) * distance,
      );
      camera.lookAt(0, 0, 0);
      const edges = new THREE.LineBasicMaterial({ color: '#d0402a', transparent: true, opacity: 0.55 });
      const cells = names.map((name, i) => {
        const style = { ...defaultWheelStyle, ...(name === 'default' ? {} : stylePresets[name]) };
        const geometry = wheelGeometry(style, 0.6);
        const scene = new THREE.Scene();
        scene.add(new THREE.HemisphereLight('#e6edf5', '#6d655c', 1.6));
        const sun = new THREE.DirectionalLight('#fff4e2', 2.4);
        sun.position.set(-0.5, 1, 0.8);
        scene.add(sun);
        scene.add(new THREE.Mesh(geometry, wheelMaterials(style)));
        if (wire) scene.add(new THREE.LineSegments(new THREE.WireframeGeometry(geometry), edges));
        const left = (i % cols) * CELL, top = Math.floor(i / cols) * CELL;
        return { name, scene, left, top, tris: geometry.getAttribute('position').count / 3, draws: geometry.groups.length };
      });
      const draw = () => {
        renderer.setScissor(0, 0, cols * CELL, rows * CELL);
        renderer.setViewport(0, 0, cols * CELL, rows * CELL);
        renderer.clear();
        for (const cell of cells) {
          const y = rows * CELL - cell.top - CELL;
          renderer.setScissor(cell.left, y, CELL, CELL);
          renderer.setViewport(cell.left, y, CELL, CELL);
          renderer.render(cell.scene, camera);
        }
      };
      draw();
      setLabels(cells.map(({ name, tris, draws, left, top }) => ({ name, tris, draws, left, top })));
      window.__wheelCheck = { ready: true, draw };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      window.__wheelCheck = { error: message };
      setFailure(message);
    }
    return () => { renderer.dispose(); renderer.domElement.remove(); };
  }, []);

  return (
    <div style={{ position: 'relative', background: '#eef1f4', minHeight: '100vh', font: '12px system-ui, sans-serif', color: '#1d2329' }}>
      <div ref={host} />
      {labels.map(label => (
        <div key={label.name} style={{ position: 'absolute', left: label.left + 6, top: label.top + 4, width: CELL - 12, pointerEvents: 'none' }}>
          <b>{carNames.get(label.name) ?? label.name}</b>{carNames.has(label.name) && <span style={{ color: '#7a838c' }}> ({label.name})</span>} · {label.tris} △ · {label.draws} draws
        </div>
      ))}
      {failure && <pre style={{ color: '#b00' }}>{failure}</pre>}
    </div>
  );
}
