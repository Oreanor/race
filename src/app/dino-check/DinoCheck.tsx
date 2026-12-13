'use client';

// A stand for looking at the T-rex mech while its model is worked on: driven by its own rig (MechRig)
// on flat ground, as in the game, and drawn from several sides at once.
//
//   ?walk=12                     walking north at this many m/s (0: standing)
//   &t=3                         seconds of motion run before the picture
//   &roar=1                      roars (and stamps, `stamp=n` times) at the start
//   &night=1                     eyes lit as headlamps
//   &views=orbit:az:el[:dist[:x:y:z]],…  (degrees; azimuth 0 looks at its nose, 90 at its right side; metres)
//   &cols=2                      cells per row
//   &flag=name                   sets globalThis.__name before the build (an A/B of a change behind it)
//
// window.__dinoCheck.pose(t) runs the motion on to `t` seconds and draws again; .draw() just draws.

import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { BEAST_BODY_PAINT } from '@/game/mech/MechSpec';
import { offsetPosition, type Position } from '@/game/VehicleController';
import { buildDinoMech } from '@/rendering/mech/mechModel';
import { MechRig } from '@/rendering/mech/MechRig';

const deg = Math.PI / 180;

declare global {
  interface Window { __dinoCheck?: { ready?: boolean; error?: string; model?: THREE.Object3D; rig?: MechRig; draw?: () => void; pose?: (t: number) => void; THREE?: typeof THREE } }
}

export default function DinoCheck() {
  const host = useRef<HTMLDivElement>(null);
  const [labels, setLabels] = useState<{ text: string; left: number; top: number }[]>([]);
  const [failure, setFailure] = useState('');

  useEffect(() => {
    const container = host.current!;
    const params = new URLSearchParams(window.location.search);
    const views = (params.get('views') ?? 'orbit:90:8,orbit:140:22,orbit:200:18,orbit:35:15').split(',');
    const cols = Number(params.get('cols') ?? Math.ceil(Math.sqrt(views.length)));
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
      const ground = new THREE.Mesh(new THREE.CircleGeometry(400, 64).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#d3d8dd' }));
      ground.position.y = -0.05;
      scene.add(ground);
      for (const flag of params.getAll('flag')) (globalThis as Record<string, unknown>)[`__${flag}`] = true;

      const model = buildDinoMech(BEAST_BODY_PAINT);
      const root = model.root;
      scene.add(root);
      const rig = new MechRig(model);
      const speed = Number(params.get('walk') ?? 0);
      const night = Number(params.get('night') ?? 0);
      const start: Position = [37.6, 55.75];
      let clock = 0, travelled = 0;
      if (params.get('roar')) {
        rig.startDinoRoar();
        const stamps = Number(params.get('stamp') ?? 0);
        if (stamps) rig.stampDino(stamps, 1.6);
      }
      const pose = (seconds: number) => {
        const dt = 1 / 60;
        for (; clock <= seconds; clock += dt) {
          travelled += speed * dt;
          rig.update(dt, offsetPosition(start, 0, travelled), 0, 0, speed, () => 0, null, { boost: 0, up: 0, night });
        }
      };
      pose(Number(params.get('t') ?? 3));

      const box = new THREE.Box3(), size = new THREE.Vector3(), center = new THREE.Vector3();
      const cells = (aspect: number) => views.map(view => {
        const n = view.split(':').slice(1).map(Number);
        const azimuth = (n[0] ?? 52) * deg, elevation = (n[1] ?? 16) * deg, fov = 26;
        const target = n.length >= 6 ? new THREE.Vector3(n[3], n[4], n[5]) : center.clone();
        const distance = n[2] || size.length() / 2 / Math.sin(fov * deg / 2) / Math.min(1, aspect) * 0.8;
        const camera = new THREE.PerspectiveCamera(fov, aspect, 0.5, 8000);
        camera.position.set(Math.sin(azimuth) * Math.cos(elevation), Math.sin(elevation), Math.cos(azimuth) * Math.cos(elevation))
          .multiplyScalar(distance).add(target);
        camera.lookAt(target);
        return { label: view, camera };
      });
      const draw = () => {
        const width = container.clientWidth, height = container.clientHeight;
        renderer.setSize(width, height, false);
        renderer.domElement.style.width = `${width}px`;
        renderer.domElement.style.height = `${height}px`;
        const rows = Math.ceil(views.length / cols);
        const w = Math.floor(width / cols), h = Math.floor(height / rows);
        root.updateWorldMatrix(true, true);
        // what shows (the eyes' beams are there but hidden by day)
        box.makeEmpty();
        root.traverseVisible(part => { if (part instanceof THREE.Mesh) box.expandByObject(part, false); });
        box.getSize(size);
        box.getCenter(center);
        renderer.setScissorTest(false);
        renderer.clear();
        renderer.setScissorTest(true);
        const placed: { text: string; left: number; top: number }[] = [];
        cells(w / h).forEach((cell, index) => {
          const col = index % cols, row = Math.floor(index / cols);
          renderer.setViewport(col * w, height - (row + 1) * h, w, h);
          renderer.setScissor(col * w + 1, height - (row + 1) * h + 1, w - 2, h - 2);
          renderer.clear();
          renderer.render(scene, cell.camera);
          placed.push({ text: cell.label, left: col * w + 8, top: row * h + 6 });
        });
        setLabels(placed);
      };
      draw();
      window.__dinoCheck = { ready: true, model: root, rig, draw, THREE, pose: (t: number) => { pose(t); draw(); } };
      document.title = 'dino-ready';
      const resize = () => draw();
      window.addEventListener('resize', resize);
      return () => {
        window.removeEventListener('resize', resize);
        renderer.dispose();
        renderer.domElement.remove();
      };
    } catch (error) {
      const text = error instanceof Error ? `${error.message}\n${error.stack ?? ''}` : String(error);
      window.__dinoCheck = { error: text };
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
