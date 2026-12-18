'use client';

// The water bending the picture under its rings and wakes (rendering/effects/refraction.ts),
// on a checkered stand-in for the water, through the game's last pass (PostFx):
//   ?view=az:el:dist       camera round the middle (degrees, metres)
//   ?off=1                 the same frame without the bending, for an A/B
//   ?age=0…1               how far the rings have run and faded
// The wake is the game's WaterWake behind a body going north at 6 m/s for 2 s.
// window.__rippleCheck.draw() draws again.

import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { offsetPosition, type Position } from '@/game/VehicleController';
import { WaterWake } from '@/rendering/WaterWake';
import { addRefractor, placeRefractors, refractionScene, removeRefractor, ringRefraction } from '@/rendering/effects/refraction';
import { PostFx } from '@/world3d/map/postFx';

declare global {
  interface Window { __rippleCheck?: { ready?: boolean; error?: string; draw?: () => void; THREE?: typeof THREE; post?: PostFx; renderer?: THREE.WebGLRenderer } }
}

function checker() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  for (let i = 0; i < 8; i++) for (let j = 0; j < 8; j++) {
    ctx.fillStyle = (i + j) % 2 ? '#3f6f8f' : '#d8e4ea';
    ctx.fillRect(i * 32, j * 32, 32, 32);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  // a cell of 1 m
  texture.repeat.set(50 / 8, 50 / 8);
  texture.anisotropy = 8;
  return texture;
}

/** Rings as WorldParticles' soft batch lays them: shape 7 a wave off a body, 6 a ripple where water lands. */
function rings(age: number) {
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]), 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  const list = [
    { x: -6, z: 4, width: 2.2, shape: 7 }, { x: 6, z: 4, width: 3.5, shape: 7 }, { x: 0, z: 9, width: 2, shape: 6 },
  ];
  const fade = (1 - age) * (1 - age);
  g.setAttribute('iPos', new THREE.InstancedBufferAttribute(new Float32Array(list.flatMap(r => [r.x, 0.08, r.z])), 3));
  g.setAttribute('iAxis', new THREE.InstancedBufferAttribute(new Float32Array(list.length * 3), 3));
  g.setAttribute('iColor', new THREE.InstancedBufferAttribute(new Float32Array(list.flatMap(r => [1, 1, 1, (r.shape === 7 ? 0.28 : 0.62) * fade])), 4));
  g.setAttribute('iMeta', new THREE.InstancedBufferAttribute(new Float32Array(list.flatMap(r =>
    [r.width * (0.8 + (3.4 - 0.8) * age), r.shape, 0.3])), 3));
  g.instanceCount = list.length;
  // the stand shows only what they bend: the source itself draws nothing
  const mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ visible: false }));
  mesh.frustumCulled = false;
  return mesh;
}

export default function RippleCheck() {
  const host = useRef<HTMLDivElement>(null);
  const [failure, setFailure] = useState('');

  useEffect(() => {
    const container = host.current!;
    const params = new URLSearchParams(window.location.search);
    const renderer = new THREE.WebGLRenderer({ antialias: false, preserveDrawingBuffer: true });
    const cleanup: (() => void)[] = [];
    try {
      renderer.setPixelRatio(1);
      renderer.setClearColor('#cfd9e0');
      container.append(renderer.domElement);
      const scene = new THREE.Scene();
      const water = new THREE.Mesh(new THREE.PlaneGeometry(50, 50).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: checker() }));
      scene.add(water);
      const age = Number(params.get('age') ?? 0.3);
      const ringMesh = rings(age);
      scene.add(ringMesh);
      addRefractor(ringMesh, ringRefraction());
      cleanup.push(() => removeRefractor(ringMesh));
      // a body going north from 10 m south of the middle, 2 s at 6 m/s
      const here: Position = [0, 0];
      const wake = new WaterWake(scene);
      cleanup.push(() => wake.dispose());
      for (let ms = 0; ms <= 2000; ms += 50) {
        const body = offsetPosition(here, 0, -10 + 6 * ms / 1000);
        wake.update(here, 0, 0, 0, 2, 4, 6, ms, undefined, body);
      }
      const [az, el, dist] = (params.get('view') ?? '200:28:22').split(':').map(Number);
      const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 500);
      const post = new PostFx();
      post.water = true;
      post.setGrade({ saturate: 1, contrast: 1, sepia: 0, hue: 0, brightness: 1 });
      const off = params.get('off') === '1';
      const draw = () => {
        const width = container.clientWidth, height = container.clientHeight;
        renderer.setSize(width, height, false);
        renderer.domElement.style.width = `${width}px`;
        renderer.domElement.style.height = `${height}px`;
        camera.aspect = width / height;
        const a = az * Math.PI / 180, e = el * Math.PI / 180;
        camera.position.set(Math.sin(a) * Math.cos(e) * dist, Math.sin(e) * dist, Math.cos(a) * Math.cos(e) * dist);
        camera.lookAt(0, 0, 2);
        camera.updateProjectionMatrix();
        camera.updateMatrixWorld();
        scene.updateMatrixWorld();
        post.begin(renderer);
        renderer.clear();
        renderer.render(scene, camera);
        if (!off && placeRefractors()) post.refract(renderer, refractionScene, camera);
        post.finish(renderer, 0);
      };
      draw();
      window.__rippleCheck = { ready: true, draw, THREE, post, renderer };
      document.title = 'ripple-ready';
      window.addEventListener('resize', draw);
      cleanup.push(() => window.removeEventListener('resize', draw), () => post.dispose());
    } catch (error) {
      const text = error instanceof Error ? `${error.message}\n${error.stack ?? ''}` : String(error);
      window.__rippleCheck = { error: text };
      setFailure(text);
    }
    return () => {
      for (const step of cleanup) step();
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, []);

  return (
    <div style={{ position: 'fixed', inset: 0, background: '#cfd9e0' }}>
      <div ref={host} style={{ position: 'absolute', inset: 0 }} />
      {failure && <pre style={{ position: 'absolute', inset: 16, color: '#a00', whiteSpace: 'pre-wrap' }}>{failure}</pre>}
    </div>
  );
}
