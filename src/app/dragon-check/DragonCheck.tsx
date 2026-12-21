'use client';

// A stand for looking at the dragon while its model is worked on: posed as in the game, drawn from
// several sides at once.
//
//   ?pose=rear|fly|hover|stand  reared up and held (wings flung up), on the wing, hovering, or on all fours
//   ?pose=fall|collapse&t=2     time from the final hit in flight (180 m) or standing
//   &play                       play the death sequence from t (default 0)
//   &t=3                         seconds of motion run before the picture (the beat's phase moves with it)
//   &views=orbit:az:el[:dist[:x:y:z]],…  (degrees; azimuth 0 looks at its noses, 90 at its right side; model units)
//   &cols=2                      cells per row
//   &flag=name                   sets globalThis.__name before the build (an A/B of a change behind it)
//
// window.__dragonCheck.pose(t) runs the motion to `t` seconds and draws again; .draw() just draws.

import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { buildDragon } from '@/rendering/vehicleLayer/dragonModel';
import { DragonDeath } from '@/rendering/effects/dragonDeath';
import { SpiderRig } from '@/rendering/vehicleLayer/spiderModel';
import { disposeObject } from '@/rendering/vehicleLayer/carModel';

const deg = Math.PI / 180;

declare global {
  interface Window { __dragonCheck?: { ready?: boolean; error?: string; model?: THREE.Object3D; draw?: () => void; pose?: (t: number) => void; THREE?: typeof THREE } }
}

export default function DragonCheck() {
  const host = useRef<HTMLDivElement>(null);
  const [labels, setLabels] = useState<{ text: string; left: number; top: number }[]>([]);
  const [failure, setFailure] = useState('');

  useEffect(() => {
    const container = host.current!;
    const params = new URLSearchParams(window.location.search);
    const views = (params.get('views') ?? 'orbit:180:20,orbit:150:35,orbit:90:5,orbit:0:25').split(',');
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
      const ground = new THREE.Mesh(new THREE.CircleGeometry(40, 64).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#d3d8dd' }));
      ground.position.y = -0.02;
      scene.add(ground);
      for (const flag of params.getAll('flag')) (globalThis as Record<string, unknown>)[`__${flag}`] = true;

      let model = buildDragon();
      let root = model.root;
      scene.add(root);
      const hull = model.hull, hullAt = hull.position.clone(), hullTurn = hull.rotation.clone();
      const kind = params.get('pose') ?? 'rear';
      const dying = kind === 'fall' || kind === 'collapse';
      const play = dying && params.has('play');
      if (dying) {
        ground.material.color.set('#788591');
        ground.scale.setScalar(65);
        const shadow = new THREE.ShadowMaterial({ opacity: 0.32 });
        const receiver = new THREE.Mesh(ground.geometry, shadow);
        receiver.receiveShadow = true;
        ground.add(receiver);
        renderer.shadowMap.enabled = true;
        sun.castShadow = true;
        sun.position.multiplyScalar(800);
        Object.assign(sun.shadow.camera, { left: -450, right: 450, bottom: -450, top: 450, far: 1800 });
        sun.shadow.camera.updateProjectionMatrix();
        sun.shadow.mapSize.set(1024, 1024);
        sun.shadow.bias = -0.001;
      }
      let death: DragonDeath | undefined;
      let elapsed = 0;
      const pose = (seconds: number) => {
        if (dying) {
          if (death && seconds < elapsed) {
            scene.remove(root);
            disposeObject(root);
            model = buildDragon();
            root = model.root;
            scene.add(root);
            if (window.__dragonCheck) window.__dragonCheck.model = root;
            death = undefined;
          }
          if (!death) {
            const air = kind === 'fall';
            const rig = new SpiderRig(model);
            model.fly(air, 0);
            for (let i = 0; i < 120; i++) rig.update(1 / 60, [0, 0], 0, 0, 0, () => null, null,
              { airborne: air, crouch: 0 });
            death = new DragonDeath(model, air ? 180 : 0, Number(params.get('side')) < 0 ? -1 : 1);
            elapsed = 0;
          }
          root.position.y = death.step(seconds - elapsed).clearance;
          elapsed = seconds;
          return;
        }
        model.holdRear(kind === 'rear');
        model.fly(kind === 'fly' || kind === 'hover', 0, kind === 'hover');
        const dt = 1 / 60;
        for (let time = 0; time <= seconds; time += dt) {
          // the walker resets the hull every frame before the model turns it
          hull.position.copy(hullAt);
          hull.rotation.copy(hullTurn);
          model.articulate!({ dt, time, travel: 0, turn: 0, pitch: 0, aim: null, gripping: false });
        }
        ground.visible = kind === 'rear' || kind === 'stand';
      };
      pose(Number(params.get('t') ?? (play ? 0 : 3)));

      const box = new THREE.Box3(), size = new THREE.Vector3(), center = new THREE.Vector3();
      const cells = (aspect: number) => views.map(view => {
        const n = view.split(':').slice(1).map(Number);
        const azimuth = (n[0] ?? 52) * deg, elevation = (n[1] ?? 16) * deg, fov = 26;
        const target = n.length >= 6 ? new THREE.Vector3(n[3], n[4], n[5]) : center.clone();
        const distance = n[2] || size.length() / 2 / Math.sin(fov * deg / 2) / Math.min(1, aspect) * 0.8;
        const camera = new THREE.PerspectiveCamera(fov, aspect, 0.1, 4000);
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
        if (dying) {
          size.set(38, 14, 38).multiplyScalar(root.scale.x);
          center.set(0, 5 * root.scale.x + root.position.y, 0);
        } else {
          box.setFromObject(root);
          box.getSize(size);
          box.getCenter(center);
        }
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
      let frame = 0, previous = performance.now();
      const animate = (now: number) => {
        pose(elapsed + THREE.MathUtils.clamp((now - previous) / 1000, 0, 0.1));
        previous = now;
        draw();
        if (!death?.done) frame = requestAnimationFrame(animate);
      };
      if (play) frame = requestAnimationFrame(animate);
      window.__dragonCheck = { ready: true, model: root, draw, THREE, pose: (t: number) => { pose(t); draw(); } };
      document.title = 'dragon-ready';
      const resize = () => draw();
      window.addEventListener('resize', resize);
      return () => {
        cancelAnimationFrame(frame);
        sun.shadow.dispose();
        window.removeEventListener('resize', resize);
        disposeObject(root);
        disposeObject(ground);
        renderer.dispose();
        renderer.domElement.remove();
      };
    } catch (error) {
      const text = error instanceof Error ? `${error.message}\n${error.stack ?? ''}` : String(error);
      window.__dragonCheck = { error: text };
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
