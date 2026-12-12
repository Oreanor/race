'use client';

// A stand for the dragon's fire while it is worked on: a fireball in flight (with its trail), one growing
// at the mouth, a burst and a pillar of fire, each in its own cell, over flat ground under a day sky.
//
//   ?cells=ball,charge,burst,pillar   what to draw, one cell each (blast: a burst with a pillar through it, as in the game);
//                                      name:phase holds one (burst 0…1, pillar and blast ms)
//   &cols=2                            cells per row
//   &burst=0.3                         hold the burst at this point (0…1) instead of playing it over and over
//   &pillar=900                        hold the pillar at this age (ms) instead of playing it
//   &charge=1                          how far the balls were grown (0…1)
//   &view=az:el                        the camera round each (degrees); &zoom=1 nearer (>1) or further
//   &sky=#8fb0cc                       the background
//   &freeze=1                          one frame, no loop (for timing a frame from a script)
//
// window.__fireCheck: { ready, draw(), frameMs(n) } — draw() draws a frame; frameMs times n frames with a readPixels each.

import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { fireBall, FireBurst, FirePillarFx, FLASH_GONE, flashTop, PILLAR_GONE } from '@/rendering/effects/fireFx';
import { WorldParticles } from '@/rendering/effects/WorldParticles';
import { FIREBALL_RADIUS, Rockets } from '@/rendering/mech/Rockets';
import { DRAGON_CHARGE_SIZE, DRAGON_FIREBALL_SCALE, DRAGON_PILLAR_HEIGHT, DRAGON_PILLAR_MS, DRAGON_PILLAR_RISE_MS, DRAGON_PILLAR_STAND,
  DRAGON_PILLAR_WIDTH, type ShouldersPart } from '@/game/mech/MechSpec';
import type { Position } from '@/game/VehicleController';

const deg = Math.PI / 180;
const BURST_MS = 1600;

declare global {
  interface Window { __fireCheck?: { ready?: boolean; error?: string; draw?: () => void; frameMs?: (n: number) => number; scene?: THREE.Scene; renderer?: THREE.WebGLRenderer } }
}

export default function FireCheck() {
  const host = useRef<HTMLDivElement>(null);
  const [labels, setLabels] = useState<{ text: string; left: number; top: number }[]>([]);
  const [failure, setFailure] = useState('');

  useEffect(() => {
    const container = host.current!;
    const params = new URLSearchParams(window.location.search);
    const cellNames = (params.get('cells') ?? 'ball,charge,burst,pillar').split(',');
    const cols = Number(params.get('cols') ?? Math.ceil(Math.sqrt(cellNames.length)));
    const charge = Number(params.get('charge') ?? 1);
    const grown = 1 + (DRAGON_CHARGE_SIZE - 1) * charge;
    const [az, el] = (params.get('view') ?? '35:12').split(':').map(Number);
    const zoom = Number(params.get('zoom') ?? 1);
    const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    let frame = 0;
    try {
      renderer.setPixelRatio(Number(params.get('dpr') ?? 1));
      renderer.setClearColor(params.get('sky') ?? '#8fb0cc');
      renderer.autoClear = false;
      container.append(renderer.domElement);
      const scene = new THREE.Scene();
      scene.add(new THREE.HemisphereLight('#e6edf5', '#6d655c', 1.5));
      const ground = new THREE.Mesh(new THREE.PlaneGeometry(30000, 30000).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#8a8f86' }));
      scene.add(ground);
      // a few blocks for scale
      const blockMaterial = new THREE.MeshLambertMaterial({ color: '#b9b2a6' });
      for (let i = 0; i < 40; i++) {
        const h = 12 + (i * 37) % 60;
        const block = new THREE.Mesh(new THREE.BoxGeometry(30, h, 30), blockMaterial);
        block.position.set(-1200 + (i % 10) * 260, h / 2, -400 + Math.floor(i / 10) * 260);
        scene.add(block);
      }
      const sun = new THREE.DirectionalLight('#fff4e2', 2);
      sun.position.set(-0.5, 1, 0.4);
      scene.add(sun);

      const fx = new WorldParticles(scene);
      const origin: Position = [0, 0];
      const cells: { name: string; target: THREE.Vector3; distance: number; update: (now: number, dt: number) => void }[] = [];
      const radius = FIREBALL_RADIUS * DRAGON_FIREBALL_SCALE * grown;

      // (each cell's fire on a layer of its own: a cell sees the ground, the ball in flight and only its own)
      const own = (object: THREE.Object3D, index: number) => { object.traverse(part => part.layers.set(index + 1)); return object; };
      for (const [index, cellName] of cellNames.entries()) {
        // name:phase holds that one at a phase of its own (burst 0…1, pillar ms)
        const [name, phase] = cellName.split(':');
        const x = -900 + index * 600;
        if (name === 'ball') {
          // a grown ball flown from the mouth: its trail behind it
          const rockets = new Rockets(scene);
          const warhead: ShouldersPart = { id: 'dragon-fireball', name: 'Fireball', weapon: 'rockets', tubes: [1, 1], damage: 1, blast: 1, reload: 1 };
          const world = { ground: () => null, wall: () => null, cars: () => [], explode() {} };
          // flown north from over the origin a second at a time, then again (the cell follows it)
          let launched = -Infinity;
          cells.push({ name, target: new THREE.Vector3(0, 300, 0), distance: radius * 9, update(now, dt) {
            if (now - launched > 1000) {
              launched = now;
              rockets.launchFireball([0, 0], 300, { e: 0, n: 1, u: 0 }, now, warhead,
                { scale: DRAGON_FIREBALL_SCALE * grown, range: 980, speed: 520 * 2 });
            }
            rockets.update(dt, now, origin, 0, 0, world, fx);
          } });
        } else if (name === 'charge') {
          const ball = fireBall(FIREBALL_RADIUS, 0.21);
          ball.children[1].scale.setScalar(FIREBALL_RADIUS * 1.4);
          ball.scale.setScalar(DRAGON_FIREBALL_SCALE * grown);
          ball.position.set(x, 120, 1500 + index * 1500);
          scene.add(own(ball, index));
          cells.push({ name, target: ball.position.clone(), distance: radius * 7, update() {} });
        } else if (name === 'burst') {
          const burst = new FireBurst(0.4);
          burst.group.position.set(x, radius * 0.6, index * 1500);
          scene.add(own(burst.group, index));
          const hold = phase ?? params.get('burst');
          let born = 0;
          cells.push({ name: cellName, target: new THREE.Vector3(x, radius * 1.2, index * 1500), distance: radius * 11, update(now) {
            if (now - born > BURST_MS + 600) born = now;
            const t = hold != null ? Number(hold) : Math.min(1, (now - born) / BURST_MS);
            burst.group.visible = t < 1;
            burst.set(radius, t, radius * 0.6);
          } });
        } else if (name === 'pillar') {
          const pillar = new FirePillarFx(0.6);
          pillar.group.position.set(x, 0, index * 1500);
          scene.add(own(pillar.group, index));
          const height = DRAGON_PILLAR_HEIGHT * (0.5 + 0.5 * charge), width = DRAGON_PILLAR_WIDTH * (0.6 + 0.4 * charge);
          const hold = phase ?? params.get('pillar');
          let born = 0;
          cells.push({ name: cellName, target: new THREE.Vector3(x, height * 0.5, index * 1500), distance: height * 2.6, update(now, dt) {
            if (now - born > DRAGON_PILLAR_MS + 500) born = now;
            const age = hold != null ? Number(hold) : now - born;
            const t = age / DRAGON_PILLAR_MS;
            pillar.group.visible = t < 1;
            if (t >= 1) return;
            const rise = Math.min(1, age / DRAGON_PILLAR_RISE_MS);
            const sink = Math.max(0, (t - DRAGON_PILLAR_STAND) / (1 - DRAGON_PILLAR_STAND));
            const h = height * (1 - Math.pow(1 - rise, 2.5));
            pillar.set(h, width, rise, sink, radius * 0.9);
          } });
        } else if (name === 'blast') {
          // a grown ball striking the ground as the game draws it: its burst, the pillar rising through it
          const burst = new FireBurst(0.4, 0), pillar = new FirePillarFx(0.6);
          burst.group.position.set(x, radius * 0.5, index * 1500);
          pillar.group.position.set(x, 0, index * 1500);
          scene.add(own(burst.group, index), own(pillar.group, index));
          const height = DRAGON_PILLAR_HEIGHT * (0.5 + 0.5 * charge), width = DRAGON_PILLAR_WIDTH * (0.6 + 0.4 * charge);
          let born = 0;
          cells.push({ name: cellName, target: new THREE.Vector3(x, height * 0.45, index * 1500), distance: height * 2.6, update(now) {
            if (now - born > DRAGON_PILLAR_MS + 600) born = now;
            const age = phase != null ? Number(phase) : now - born;
            const b = age / BURST_MS;
            burst.group.visible = b < 1;
            burst.set(radius, Math.min(1, b), radius * 0.5);
            // (as the game has it: burning out once the flash has gone up into it)
            const sink = Math.max(0, (age - BURST_MS * FLASH_GONE) / (DRAGON_PILLAR_MS * (1 - DRAGON_PILLAR_STAND)));
            pillar.group.visible = age >= 160 && sink < PILLAR_GONE;
            if (!pillar.group.visible) return;
            const rise = Math.min(1, (age - 160) / DRAGON_PILLAR_RISE_MS);
            const base = radius * 0.5 + flashTop(radius, Math.min(FLASH_GONE, b)) * 0.85;
            pillar.set(height * (1 - Math.pow(1 - rise, 2.5)), width, rise, sink, base);
          } });
        }
      }

      const draw = (now = performance.now(), dt = 1 / 60) => {
        const width = container.clientWidth, height = container.clientHeight;
        renderer.setSize(width, height, false);
        renderer.domElement.style.width = `${width}px`;
        renderer.domElement.style.height = `${height}px`;
        const rows = Math.ceil(cells.length / cols);
        const w = Math.floor(width / cols), h = Math.floor(height / rows);
        for (const cell of cells) cell.update(now, dt);
        renderer.setScissorTest(false);
        renderer.clear();
        renderer.setScissorTest(true);
        const placed: { text: string; left: number; top: number }[] = [];
        cells.forEach((cell, index) => {
          const col = index % cols, row = Math.floor(index / cols);
          renderer.setViewport(col * w, height - (row + 1) * h, w, h);
          renderer.setScissor(col * w + 1, height - (row + 1) * h + 1, w - 2, h - 2);
          renderer.clear();
          const camera = new THREE.PerspectiveCamera(50, w / h, 1, 20000);
          camera.layers.enable(index + 1);
          let target = cell.target;
          if (cell.name === 'ball') {
            let found: THREE.Object3D | undefined;
            for (const o of scene.children) if (!found && o.visible && o.type === 'Group' && o.scale.x > 10 && o.position.y > 250) found = o;
            if (found) target = found.position;
          }
          const distance = cell.distance / zoom;
          camera.position.set(Math.sin(az * deg) * Math.cos(el * deg), Math.sin(el * deg), Math.cos(az * deg) * Math.cos(el * deg))
            .multiplyScalar(distance).add(target);
          camera.lookAt(target);
          fx.update(now, index === 0 ? dt : 0, origin, 0, camera.position);
          renderer.render(scene, camera);
          placed.push({ text: cell.name, left: col * w + 8, top: row * h + 6 });
        });
        if (frame++ === 0) setLabels(placed);
      };
      let last = performance.now();
      const loop = () => {
        const now = performance.now();
        draw(now, Math.min(0.05, (now - last) / 1000));
        last = now;
        if (params.get('freeze') == null) raf = requestAnimationFrame(loop);
      };
      let raf = requestAnimationFrame(loop);
      const gl = renderer.getContext();
      const pixel = new Uint8Array(4);
      window.__fireCheck = { ready: true, scene, renderer, draw: () => draw(), frameMs(n: number) {
        const start = performance.now();
        for (let i = 0; i < n; i++) { draw(performance.now(), 1 / 60); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel); }
        return (performance.now() - start) / n;
      } };
      document.title = 'fire-ready';
      return () => {
        cancelAnimationFrame(raf);
        renderer.dispose();
        renderer.domElement.remove();
      };
    } catch (error) {
      const text = error instanceof Error ? `${error.message}\n${error.stack ?? ''}` : String(error);
      window.__fireCheck = { error: text };
      setFailure(text);
      return () => { renderer.dispose(); renderer.domElement.remove(); };
    }
  }, []);

  return (
    <div ref={host} style={{ position: 'fixed', inset: 0, background: '#8fb0cc', overflow: 'hidden' }}>
      {labels.map(label => (
        <div key={`${label.left}|${label.top}`} style={{ position: 'absolute', left: label.left, top: label.top, zIndex: 2,
          font: '12px/1.2 monospace', color: '#222', background: 'rgba(255,255,255,0.7)', padding: '1px 5px' }}>{label.text}</div>
      ))}
      {failure && <pre style={{ position: 'absolute', inset: 0, zIndex: 3, margin: 0, padding: 16, color: '#a00', background: '#fff', whiteSpace: 'pre-wrap' }}>{failure}</pre>}
    </div>
  );
}
