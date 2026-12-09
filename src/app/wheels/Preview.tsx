'use client';

import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import styles from './wheels.module.css';

export default function Preview({ model, fitKey, wheels, label }: {
  model: THREE.Object3D | null;
  fitKey: string;
  wheels?: boolean;
  label: string;
}) {
  const host = useRef<HTMLDivElement>(null);
  const viewer = useRef<{
    show(model: THREE.Object3D | null, fitKey: string): void;
    reset(): void;
    rotate(x: number, y: number): void;
  }>(null);
  const [unavailable, setUnavailable] = useState(false);

  useEffect(() => {
    const container = host.current!;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true });
    } catch {
      setUnavailable(true);
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.setClearColor(wheels ? '#344043' : '#30393d');
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.28;
    container.append(renderer.domElement);
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(33, 1, 0.01, 200);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enablePan = false;
    const keyLight = new THREE.DirectionalLight('#fff1dd', 3.1);
    keyLight.position.set(-5, 8, 7);
    const fillLight = new THREE.DirectionalLight('#b9e8ff', 2);
    fillLight.position.set(6, 3, -6);
    scene.add(new THREE.HemisphereLight('#e5f4ff', '#788285', 2), keyLight, fillLight);

    const grid = new THREE.GridHelper(8, 80, '#627177', '#465256');
    grid.visible = !wheels;
    scene.add(grid);
    let item: THREE.Object3D | null = null;
    let key = '';
    const draw = () => renderer.render(scene, camera);
    const reset = () => {
      if (!item) return;
      const bounds = new THREE.Box3().setFromObject(item, true);
      if (bounds.isEmpty()) return;
      const sphere = bounds.getBoundingSphere(new THREE.Sphere());
      const direction = (wheels ? new THREE.Vector3(.08, .10, 1) : new THREE.Vector3(.71, .35, 1)).normalize();
      const right = new THREE.Vector3(0, 1, 0).cross(direction).normalize();
      const up = direction.clone().cross(right);
      const tan = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
      let distance = 0;
      const corner = new THREE.Vector3();
      for (const x of [bounds.min.x, bounds.max.x]) for (const y of [bounds.min.y, bounds.max.y]) {
        for (const z of [bounds.min.z, bounds.max.z]) {
          corner.set(x, y, z).sub(sphere.center);
          distance = Math.max(distance, corner.dot(direction) + 1.12 * Math.max(
            Math.abs(corner.dot(right)) / (tan * camera.aspect), Math.abs(corner.dot(up)) / tan,
          ));
        }
      }
      controls.target.copy(sphere.center);
      camera.position.copy(sphere.center).addScaledVector(direction, distance);
      controls.minDistance = Math.max(.02, sphere.radius * .32);
      controls.maxDistance = distance * 3;
      grid.position.y = bounds.min.y - .012;
      controls.update();
      draw();
    };
    const resize = () => {
      const { clientWidth, clientHeight } = container;
      if (!clientWidth || !clientHeight) return;
      const nextAspect = clientWidth / clientHeight;
      const refit = Math.abs(camera.aspect - nextAspect) > .25;
      camera.aspect = nextAspect;
      camera.updateProjectionMatrix();
      renderer.setSize(clientWidth, clientHeight);
      if (refit) reset();
      draw();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(container);
    resize();
    controls.addEventListener('change', draw);
    viewer.current = {
      show(next, nextKey) {
        if (item) scene.remove(item);
        item = next;
        if (item) scene.add(item);
        if (nextKey !== key) { key = nextKey; reset(); }
        else draw();
      },
      reset,
      rotate(x, y) {
        if (!item) return;
        const offset = camera.position.clone().sub(controls.target);
        const orbit = new THREE.Spherical().setFromVector3(offset);
        orbit.theta += x;
        orbit.phi += y;
        orbit.makeSafe();
        camera.position.copy(controls.target).add(offset.setFromSpherical(orbit));
        controls.update();
      },
    };
    return () => {
      viewer.current = null;
      observer.disconnect();
      controls.dispose();
      grid.geometry.dispose();
      for (const material of Array.isArray(grid.material) ? grid.material : [grid.material]) material.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, [wheels]);

  useEffect(() => { viewer.current?.show(model, fitKey); }, [model, fitKey]);

  return <div className={styles.preview}>
    <div ref={host} className={styles.canvas} tabIndex={0} aria-label={label} onKeyDown={event => {
      const x = event.key === 'ArrowLeft' ? -.14 : event.key === 'ArrowRight' ? .14 : 0;
      const y = event.key === 'ArrowUp' ? -.14 : event.key === 'ArrowDown' ? .14 : 0;
      if (!x && !y) return;
      event.preventDefault();
      viewer.current?.rotate(x, y);
    }} />
    {unavailable && <p className={styles.notice}>WebGL недоступен в этом браузере.</p>}
    {model && <button className={styles.reset} type="button" onClick={() => viewer.current?.reset()}>Сбросить ракурс</button>}
  </div>;
}
