'use client';

// Every plant shape of the game on one lawn, drawn with the game's own foliage material:
// the place to look at the trees while their shapes are being worked on. Rows, front to
// back: the shape by the car (close), at a street's length (normal), far off (far).
// ?m=tree_round shows one shape; ?season=0..3 picks spring..winter; drag to look around.

import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { createCloseTreeModels, createFarFloraModels, createFloraModels } from '@/world3d/map/floraModels';
import { floraLit, seasonWeights, standaloneUniforms, worldTime } from '@/world3d/map/simpleLit';
import { FLORA_MODELS, VARIANTS } from '@/world3d/tiles/flora';

const triangles = (g: THREE.BufferGeometry) => (g.getIndex()?.count ?? g.getAttribute('position').count) / 3;

export default function FloraViewer() {
  const host = useRef<HTMLDivElement>(null);
  const [note, setNote] = useState('');

  useEffect(() => {
    const container = host.current!;
    const params = new URLSearchParams(window.location.search);
    const only = params.get('m');
    const season = Number(params.get('season') ?? 1);
    seasonWeights.value.set(season === 0 ? 1 : 0, season === 1 ? 1 : 0, season === 2 ? 1 : 0, season === 3 ? 1 : 0);

    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor('#a9c4dc');
    container.append(renderer.domElement);
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 2000);
    const controls = new OrbitControls(camera, renderer.domElement);

    const uniforms = standaloneUniforms();
    const material = floraLit(uniforms);
    // Match the game's small-plant texture scale while keeping all preview rows visible.
    const smallMaterial = floraLit(uniforms, { value: new THREE.Vector2(1900, 2000) });
    const lawn = new THREE.Mesh(new THREE.PlaneGeometry(600, 600).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#6f8f58' }));
    scene.add(lawn);

    const normal = createFloraModels(), close = createCloseTreeModels(), far = createFarFloraModels(normal);
    const shown = FLORA_MODELS.map((id, index) => ({ id, index })).filter(({ id }) => !only || id === only);
    const lines: string[] = [];
    const gap = 14;
    const disposables: { dispose(): void }[] = [material, lawn.geometry, lawn.material as THREE.Material, ...normal, ...far];
    shown.forEach(({ id, index }, column) => {
      // a hedge is clipped out of a shrub species: it has no variant of its own
      const variant = Object.values(VARIANTS).find((v) => v.model === id) ?? { ...VARIANTS.boxwood, w: 1, h: 1 };
      const rows = [close[index] ?? normal[index], normal[index], far[index]];
      lines.push(`${id}: ${rows.map(triangles).join(' / ')}`);
      rows.forEach((base, row) => {
        // three of each, turned and sized a little differently, as a tile plants them
        const count = 3;
        const geometry = new THREE.BufferGeometry();
        for (const name of Object.keys(base.attributes)) geometry.setAttribute(name, base.getAttribute(name));
        geometry.setIndex(base.getIndex());
        geometry.setAttribute('iGround', new THREE.InstancedBufferAttribute(new Float32Array(count), 1));
        const leaf = new THREE.Color(variant.leaf), bark = new THREE.Color(variant.bark), autumn = new THREE.Color(variant.autumn);
        const barks = new Float32Array(count * 3), traits = new Float32Array(count * 4), colors = new Float32Array(count * 3);
        const mesh = new THREE.InstancedMesh(geometry, id.startsWith('tree_') ? material : smallMaterial, count);
        const matrix = new THREE.Matrix4(), turn = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
        for (let i = 0; i < count; i++) {
          const size = 1 + (i - 1) * 0.12, light = 1 + (i - 1) * 0.1;
          const x = (column - (shown.length - 1) / 2) * gap + (i - 1) * (only ? 9 : 0), z = -row * (only ? 16 : 22) - i * (only ? 0 : 6);
          matrix.compose(new THREE.Vector3(x, 0, z), turn.setFromAxisAngle(up, i * 2.1 + column), new THREE.Vector3(variant.w * size, variant.h * size, variant.w * size));
          mesh.setMatrixAt(i, matrix);
          colors.set([leaf.r * light, leaf.g * light, leaf.b * light], i * 3);
          barks.set([bark.r, bark.g, bark.b], i * 3);
          traits.set([variant.habit, autumn.r, autumn.g, autumn.b], i * 4);
        }
        geometry.setAttribute('iBark', new THREE.InstancedBufferAttribute(barks, 3));
        geometry.setAttribute('iTraits', new THREE.InstancedBufferAttribute(traits, 4));
        geometry.setAttribute('iChar', new THREE.InstancedBufferAttribute(new Float32Array(count), 1));
        geometry.setAttribute('iBreak', new THREE.InstancedBufferAttribute(new Float32Array(count), 1));
        mesh.instanceColor = new THREE.InstancedBufferAttribute(colors, 3);
        mesh.frustumCulled = false;
        scene.add(mesh);
        disposables.push(mesh);
      });
    });
    for (const g of close) if (g) disposables.push(g);
    setNote(`треугольников близко / обычно / далеко — ${lines.join(' · ')}`);

    const span = shown.length * gap;
    const distance = Number(params.get('d') ?? (only ? 30 : Math.max(60, span * 0.75)));
    const yaw = Number(params.get('yaw') ?? 0.5), pitch = Number(params.get('pitch') ?? 0.22);
    controls.target.set(0, Number(params.get('y') ?? (only ? 6 : 5)), only ? Number(params.get('z') ?? 0) : -14);
    camera.position.set(controls.target.x + Math.sin(yaw) * Math.cos(pitch) * distance, controls.target.y + Math.sin(pitch) * distance, controls.target.z + Math.cos(yaw) * Math.cos(pitch) * distance);
    controls.update();

    const resize = () => {
      const w = container.clientWidth, h = container.clientHeight;
      renderer.setSize(w, h);
      camera.aspect = w / Math.max(1, h);
      camera.updateProjectionMatrix();
    };
    resize();
    window.addEventListener('resize', resize);
    let raf = 0;
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      worldTime.value = now / 1000;
      controls.update();
      uniforms.uCameraPos.value.copy(camera.position);
      renderer.render(scene, camera);
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', resize);
      controls.dispose();
      smallMaterial.dispose();
      for (const d of disposables) d.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, []);

  return (
    <main style={{ position: 'fixed', inset: 0, background: '#a9c4dc' }}>
      <div ref={host} style={{ position: 'absolute', inset: 0 }} />
      <p style={{ position: 'absolute', left: 12, right: 12, bottom: 8, margin: 0, font: '12px/1.4 system-ui', color: '#1d2a33' }}>{note}</p>
    </main>
  );
}
