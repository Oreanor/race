'use client';

// A stand for the sky with its clouds, without the city: the game's own sky, light and last pass over a
// flat ground. Drag to look round; hold T and the clock runs as in the game.
//
//   ?at=lng,lat           the place (its climate makes the clouds unless they are given)
//   &time=day|morning|evening|night|12:30   the moment; the real one without it
//   &clouds=0.4           this much of both layers; &low= &high= each on its own; &heaps=0 no heaps at all
//   &look=az:el           where to look: azimuth from north, height, degrees ("sun": toward the sun or moon)
//   &run=60               the clouds' clock this many times faster; &clock=600 moved on by so many seconds
//   &slots=1              the painted pictures themselves; 0.3: the lowest three tenths of them, larger
//   &freeze=1             no loop (window.__cloudCheck.draw())
//
// window.__cloudCheck: { draw(), frameMs(n), look(az, el), clock(seconds), time(mode), cover(low, high), sky }

import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { SkyBodies } from '@/world3d/map/sky';
import { PostFx } from '@/world3d/map/postFx';
import { computeLighting, timeFor, type TimeMode } from '@/world3d/map/lighting';
import { ruledCover } from '@/world3d/cloudCover';
import { placeClock, placeMoment } from '@/world3d/placeTime';

const deg = Math.PI / 180;
type Stand = {
  draw: () => void; frameMs: (n: number) => number; look: (az: number, el: number) => void; clock: (seconds: number) => void;
  time: (mode: string) => void; cover: (low: number, high: number) => void; sky: SkyBodies; renderer: THREE.WebGLRenderer;
};
declare global { interface Window { __cloudCheck?: Stand } }

export default function CloudCheck() {
  const host = useRef<HTMLDivElement>(null);
  const [label, setLabel] = useState('');

  useEffect(() => {
    const container = host.current!;
    const params = new URLSearchParams(window.location.search);
    const [lng, lat] = (params.get('at') ?? '-73.9745,40.7712').split(',').map(Number);
    const renderer = new THREE.WebGLRenderer({ antialias: false, depth: false, preserveDrawingBuffer: true });
    container.append(renderer.domElement);
    const post = new PostFx(), sky = new SkyBodies();
    const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(50, 1, 1, 60000);
    const ground = new THREE.Mesh(new THREE.CircleGeometry(30000, 64).rotateX(-Math.PI / 2), new THREE.ShaderMaterial({
      uniforms: { uTone: { value: new THREE.Color() } },
      vertexShader: 'void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: 'uniform vec3 uTone; void main() { gl_FragColor = linearToOutputTexel(vec4(uTone, 1.0)); }',
    }));
    scene.add(sky.group, ground);
    if (params.get('heaps') === '0') sky.clouds.only = 'high';
    camera.position.set(0, 6, 0);

    const started = Date.now();
    const run = Number(params.get('run') ?? 1);
    let moved = Number(params.get('clock') ?? 0), held = 0;
    let time = params.get('time') ?? 'real';
    const number = (name: string) => { const v = params.get(name) ?? params.get('clouds'); return v == null ? null : Number(v); };
    let low = number('low'), high = number('high');
    let azimuth = 0, height = 20;
    const now = () => new Date(started + (Date.now() - started) * run + moved * 1000);
    const shownAt = () => {
      const at = now();
      const base = /^\d{1,2}:\d{2}$/.test(time) ? placeMoment(at, lat, lng, ...(time.split(':').map(Number) as [number, number])) : timeFor(time as TimeMode, at, lat, lng);
      return new Date(base.getTime() + held);
    };
    const wanted = params.get('look') ?? '0:20';
    if (wanted === 'sun') {
      const light = computeLighting(shownAt(), lat, lng), to = light.night > 0.5 ? light.moonDir : light.sunDir;
      azimuth = Math.atan2(to.x, -to.z) / deg; height = Math.asin(to.y) / deg - 8;
    } else [azimuth, height] = wanted.split(':').map(Number);

    let frame = 0, last = performance.now(), holding = false;
    const draw = () => {
      const width = container.clientWidth, rows = container.clientHeight;
      renderer.setSize(width, rows);
      camera.aspect = width / rows;
      camera.updateProjectionMatrix();
      const a = azimuth * deg, h = height * deg;
      camera.lookAt(Math.sin(a) * Math.cos(h), 6 + Math.sin(h), -Math.cos(a) * Math.cos(h));
      camera.updateMatrixWorld();
      const tick = performance.now();
      if (holding) held += (tick - last) * 7200;
      last = tick;
      const real = now(), shown = shownAt(), light = computeLighting(shown, lat, lng);
      const ruled = ruledCover(lat, lng, real);
      const cover = { low: low ?? ruled.low, high: high ?? ruled.high };
      ground.material.uniforms.uTone.value.copy(light.ambient).multiplyScalar(0.3).add(new THREE.Color().copy(light.sun).multiplyScalar(0.3 * light.dir.y));
      const unproject = new THREE.Matrix4().multiplyMatrices(camera.matrixWorld, camera.projectionMatrixInverse);
      sky.update({ eye: camera.position, unproject, rows, seconds: tick / 1000, glow: 6, renderer, at: [lng, lat], cover, shown: shown.getTime(), real: real.getTime() }, light);
      post.setGrade({ saturate: 1.2 + 0.12 * light.warm - 0.18 * light.night, contrast: 1.06 + 0.05 * light.warm + 0.03 * light.night, sepia: 0.12 * light.warm, hue: -6 * light.cool, brightness: 1 + 0.03 * light.cool });
      post.begin(renderer, 1);
      renderer.render(scene, camera);
      post.finish(renderer, light.night);
      if (params.has('slots')) { renderer.setRenderTarget(null); renderer.autoClear = false; renderer.render(slots, flat); renderer.autoClear = true; }
      setLabel(`${placeClock(shown, lat, lng)} · кучевые ${cover.low.toFixed(2)} · перистые ${cover.high.toFixed(2)} · в кадре ${sky.clouds.mesh.geometry.instanceCount}`);
    };
    // the painted cells, light and opacity as they are stored
    const slots = new THREE.Scene(), flat = new THREE.Camera();
    const sheet = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
      uniforms: { uPicture: { value: sky.clouds.mesh.material.uniforms.uPicture.value } },
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv * vec2(1.0, SHARE); gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: 'varying vec2 vUv; uniform sampler2D uPicture; void main() { vec4 c = texture2D(uPicture, vUv); float a = smoothstep(0.48, 0.52, c.r) * c.a; gl_FragColor = vec4(mix(vec3(0.2, 0.35, 0.65), mix(vec3(0.5, 0.52, 0.7), vec3(1.0), c.g) + 0.2 * c.b, a), 1.0); }',
      depthTest: false, defines: { SHARE: (Number(params.get('slots')) || 1).toFixed(3) },
    }));
    sheet.frustumCulled = false;
    slots.add(sheet);

    const loop = () => { draw(); frame = requestAnimationFrame(loop); };
    const key = (event: KeyboardEvent) => { if (event.code === 'KeyT') holding = event.type === 'keydown'; };
    let from: [number, number] | null = null;
    const down = (event: PointerEvent) => { from = [event.clientX, event.clientY]; };
    const move = (event: PointerEvent) => {
      if (!from) return;
      azimuth -= (event.clientX - from[0]) * 0.1; height = Math.min(89, Math.max(-20, height + (event.clientY - from[1]) * 0.1));
      from = [event.clientX, event.clientY];
    };
    const up = () => { from = null; };
    window.addEventListener('keydown', key); window.addEventListener('keyup', key);
    container.addEventListener('pointerdown', down); window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
    window.__cloudCheck = {
      draw, sky, renderer,
      frameMs(n) {
        const gl = renderer.getContext(), pixel = new Uint8Array(4), start = performance.now();
        for (let i = 0; i < n; i++) { draw(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel); }
        return (performance.now() - start) / n;
      },
      look(az, el) { azimuth = az; height = el; },
      clock(seconds) { moved = seconds; },
      time(mode) { time = mode; held = 0; },
      cover(l, h) { low = l; high = h; },
    };
    if (params.has('freeze')) draw(); else loop();
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('keydown', key); window.removeEventListener('keyup', key);
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up);
      delete window.__cloudCheck;
      sky.dispose(); post.dispose(); ground.geometry.dispose(); ground.material.dispose(); sheet.geometry.dispose(); sheet.material.dispose();
      renderer.dispose(); renderer.domElement.remove();
    };
  }, []);

  return (
    <main ref={host} style={{ position: 'fixed', inset: 0, overflow: 'hidden', cursor: 'grab' }}>
      <div style={{ position: 'absolute', left: 12, top: 10, font: '13px system-ui, sans-serif', color: '#fff', textShadow: '0 1px 3px #000a', pointerEvents: 'none' }}>{label}</div>
    </main>
  );
}
