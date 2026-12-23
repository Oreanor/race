'use client';

// A stand for looking at the walking mech while its model is worked on: built from a loadout, driven
// by its own rig (MechRig) on flat ground as in the game, and drawn from several sides at once.
//
//   ?chassis=strider&cabin=warden&arms=laser&shoulders=rk9   the loadout (MechSpec's ids)
//   &walk=4                      walking north at this many m/s (0: standing)
//   &t=2                         seconds of motion run before the picture
//   &aim=x:y:z                   a point to aim at (metres from the feet, +z ahead, +x its left)
//   &salvo=1                     the pods swung up as for a salvo
//   &night=1                     lamps lit
//   &judgment=1                  night steel under moon and local fire
//   &jets=1&up=1                 isolate the back jets, thrust and lift from 0 to 1
//   &views=orbit:az:el[:dist[:x:y:z]],…  (degrees; azimuth 0 looks at its front, 90 at its left side; metres)
//   &cols=2                      cells per row
//   &sky=%23eef1f4               the background
//   &body=copter                 the Hunter (metres; &pitch=, &roll= rad, &spin= rad, &legs=0…1)
//   &body=tank                   the tracked tank instead (unscaled, its model units; both: 9 units apart);
//   &body=battle                 the battle tank instead (unscaled, its model units);
//                                &walk drives it north; &insignia=usaf its army's marking (keys in insignia.ts)
//   &raw=/models/mech/x.glb      a GLB put beside it at (raw[0]) metres to its left, scaled to its height;
//   &solo=1                      …and the mech hidden
//   &pieces=1                    …each of its loose pieces painted apart (numbered from the top down)
//   &only=3,4,12                 …only these pieces shown
//
// window.__mechCheck.pose(t) runs the motion on to `t` seconds and draws again; .draw() just draws.

import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { modelLoader } from '../../rendering/modelLoader.ts';
import { asset } from '@/config/basePath';
import { offsetPosition, type Position } from '@/game/VehicleController';
import { buildMech } from '@/rendering/mech/mechModel';
import { buildTank } from '@/rendering/mech/tankModel';
import { buildBattleTank } from '@/rendering/mech/battleTankModel';
import { garagePaint } from '@/rendering/vehicleLayer/garagePaint';
import { buildCopter } from '@/rendering/mech/copterModel';
import { loadSculptureParts } from '@/rendering/mech/walkerParts';
import { MechRig } from '@/rendering/mech/MechRig';
import { nightPanorama } from '@/rendering/mech/nightSteel';
import { glowLights } from '@/rendering/effects/glowLights';
import { JUDGMENT_DAY as preset } from '@/world3d/map/judgmentDay';
import { PostFx } from '@/world3d/map/postFx';

const deg = Math.PI / 180;

declare global {
  interface Window { __mechCheck?: { ready?: boolean; error?: string; model?: THREE.Object3D; rig?: MechRig; draw?: () => void; pose?: (t: number) => void; THREE?: typeof THREE } }
}

export default function MechCheck() {
  const host = useRef<HTMLDivElement>(null);
  const [labels, setLabels] = useState<{ text: string; left: number; top: number }[]>([]);
  const [failure, setFailure] = useState('');

  useEffect(() => {
    let stop: (() => void) | null = null, gone = false;
    // the walker's parts read before it is built, so the first picture has it dressed
    const body = new URLSearchParams(window.location.search).get('body');
    void loadSculptureParts(body === 'copter' ? 'copter' : body === 'tank' ? 'tank' : body === 'battle' ? 'battleTank' : 'walker').then(() => { if (!gone) stop = stand(); }, (error) => setFailure(String(error)));
    return () => { gone = true; stop?.(); };
  }, []);

  function stand() {
    const container = host.current!;
    const params = new URLSearchParams(window.location.search);
    const views = (params.get('views') ?? 'orbit:30:12,orbit:205:12').split(',');
    const cols = Number(params.get('cols') ?? Math.min(views.length, 2));
    const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    try {
      renderer.setPixelRatio(1);
      const env = params.get('judgment') === '1' ? nightPanorama() : null;
      const post = env && views.length === 1 ? new PostFx() : null;
      post?.setGrade({ saturate: 1.02, contrast: 1.09, sepia: 0, hue: 0, brightness: 1 });
      renderer.setClearColor(params.get('sky') ?? (env ? preset.night.fog : '#c9ccd1'));
      renderer.autoClear = false;
      container.append(renderer.domElement);
      const scene = new THREE.Scene();
      const boost = Number(params.get('jets') ?? 0);
      const up = Number(params.get('up') ?? 0);
      const jetLights = [new THREE.PointLight(), new THREE.PointLight()];
      const fill = new THREE.HemisphereLight('#e6edf5', '#6d655c', 1.5);
      scene.add(fill);
      const sun = new THREE.DirectionalLight('#fff4e2', 2.4);
      sun.position.set(-0.55, 1, 0.7);
      scene.add(sun);
      const ground = new THREE.Mesh(new THREE.CircleGeometry(400, 64).rotateX(-Math.PI / 2),
        env ? new THREE.MeshStandardMaterial({ color: '#555555' }) : new THREE.MeshBasicMaterial({ color: '#b9bdc3' }));
      ground.position.y = -0.02;
      if (env) {
        fill.color.setRGB(...preset.night.ambient);
        fill.intensity = 1.6 * preset.night.vehicleFill;
        sun.color.set(preset.moon.color);
        sun.intensity = 2.6 * preset.moon.strength;
        sun.position.set(-1, preset.moon.height, 0.4);
        const fire = new THREE.PointLight(new THREE.Color(...preset.fire.color), preset.fire.candela, preset.fire.range);
        fire.position.set(6, 3, 2);
        if (!params.has('jets')) scene.add(fire);
        scene.add(...jetLights);
      }
      scene.add(ground);

      const loadout = {
        chassis: params.get('chassis') ?? undefined, cabin: params.get('cabin') ?? undefined,
        arms: params.get('arms') ?? undefined, shoulders: params.get('shoulders') ?? undefined,
      };
      const tank = params.get('body') === 'tank';
      const battle = params.get('body') === 'battle';
      const copter = params.get('body') === 'copter';
      const make = () => {
        if (copter) return buildCopter('#4f5c2e');
        if (battle) {
          const built = buildBattleTank('#4f5c2e');
          garagePaint(built.root)?.insignia?.set(params.get('insignia') ?? undefined);
          built.root.scale.setScalar(1);
          return built;
        }
        if (!tank) return buildMech(loadout);
        // the tank at its model's size: the same views frame it as the walker
        const built = buildTank('#4f5c2e');
        built.root.scale.setScalar(1);
        return built;
      };
      const model = make();
      const root = model.root;
      scene.add(root);
      const rig = new MechRig(model);
      const speed = Number(params.get('walk') ?? 0);
      const night = Number(params.get('night') ?? (env ? 1 : 0));
      const aim = params.get('aim')?.split(':').map(Number);
      const start: Position = [37.6, 55.75];
      if (params.get('salvo')) rig.launching = true;
      let clock = 0, travelled = 0;
      const pose = (seconds: number) => {
        const dt = 1 / 60;
        for (; clock <= seconds; clock += dt) {
          travelled += speed * dt;
          const here = offsetPosition(start, 0, travelled);
          // +x is the mech's left: west, as it faces north
          const target = aim ? { position: offsetPosition(here, -aim[0], aim[2]), altitude: aim[1] } : null;
          rig.update(dt, here, 0, 0, speed, () => 0, target, { boost, up, night });
        }
      };
      pose(Number(params.get('t') ?? 2));

      const box = new THREE.Box3(), size = new THREE.Vector3(), center = new THREE.Vector3();
      const cells = (aspect: number) => views.map(view => {
        const n = view.split(':').slice(1).map(Number);
        const azimuth = (n[0] ?? 30) * deg, elevation = (n[1] ?? 12) * deg, fov = 26;
        const target = n.length >= 6 ? new THREE.Vector3(n[3], n[4], n[5]) : center.clone();
        const distance = n[2] || size.length() / 2 / Math.sin(fov * deg / 2) / Math.min(1, aspect) * 0.86;
        const camera = new THREE.PerspectiveCamera(fov, aspect, 0.2, 4000);
        camera.position.set(Math.sin(azimuth) * Math.cos(elevation), Math.sin(elevation), Math.cos(azimuth) * Math.cos(elevation))
          .multiplyScalar(distance).add(target);
        camera.lookAt(target);
        return { label: view, camera };
      });
      const draw = () => {
        model.setNightSteel?.(env);
        // the Hunter: &pitch= &roll= (rad) &spin= (rad) &legs=0…1
        model.copter?.pose({ pitch: Number(params.get('pitch') ?? 0), roll: Number(params.get('roll') ?? 0),
          spin: Number(params.get('spin') ?? 0.4), legs: Number(params.get('legs') ?? 1) });
        if (env) {
          glowLights.begin();
          glowLights.lightJets(model.jets, scene, 1, boost, clock * 1000);
          glowLights.apply(center, jetLights);
        }
        const width = container.clientWidth, height = container.clientHeight;
        renderer.setSize(width, height, false);
        renderer.domElement.style.width = `${width}px`;
        renderer.domElement.style.height = `${height}px`;
        const rows = Math.ceil(views.length / cols);
        const w = Math.floor(width / cols), h = Math.floor(height / rows);
        root.updateWorldMatrix(true, true);
        box.makeEmpty();
        root.traverseVisible(part => { if (part instanceof THREE.Mesh && !part.userData.beacon) box.expandByObject(part, false); });
        box.getSize(size);
        box.getCenter(center);
        renderer.setScissorTest(false);
        post?.begin(renderer);
        renderer.clear();
        if (!post) renderer.setScissorTest(true);
        const placed: { text: string; left: number; top: number }[] = [];
        cells(w / h).forEach((cell, index) => {
          const col = index % cols, row = Math.floor(index / cols);
          renderer.setViewport(col * w, height - (row + 1) * h, w, h);
          renderer.setScissor(col * w + 1, height - (row + 1) * h + 1, w - 2, h - 2);
          renderer.clear();
          renderer.render(scene, cell.camera);
          placed.push({ text: cell.label, left: col * w + 8, top: row * h + 6 });
        });
        post?.finish(renderer, 1);
        setLabels(placed);
      };
      // walkerSkin attaches the decoded atlas in a promise callback.
      queueMicrotask(() => { if (renderer.domElement.isConnected) draw(); });
      const raw = params.get('raw');
      if (raw) modelLoader().loadAsync(asset(raw)).then(({ scene: loaded }) => {
        loaded.updateMatrixWorld(true);
        const at = new THREE.Box3().setFromObject(loaded);
        const fit = 8.2 / (at.max.y - at.min.y);
        loaded.scale.setScalar(fit);
        loaded.position.set(Number(params.get('rawx') ?? 0), -at.min.y * fit, 0);
        if (params.get('pieces')) loaded.traverse((m) => {
          if (!(m instanceof THREE.Mesh)) return;
          const g = m.geometry as THREE.BufferGeometry;
          const p = g.getAttribute('position'), index = g.index!;
          const parent = new Int32Array(p.count).map((_, i) => i);
          const find = (a: number) => { while (parent[a] !== a) { parent[a] = parent[parent[a]]; a = parent[a]; } return a; };
          const join = (a: number, b: number) => { a = find(a); b = find(b); if (a !== b) parent[a] = b; };
          const seen = new Map<string, number>();
          for (let i = 0; i < p.count; i++) { const k = `${p.getX(i)},${p.getY(i)},${p.getZ(i)}`; const j = seen.get(k); if (j == null) seen.set(k, i); else join(i, j); }
          for (let t = 0; t < index.count; t += 3) { join(index.getX(t), index.getX(t + 1)); join(index.getX(t), index.getX(t + 2)); }
          const top = new Map<number, number>();
          for (let i = 0; i < p.count; i++) { const r = find(i); top.set(r, Math.max(top.get(r) ?? -1e9, p.getY(i))); }
          const order = [...top.keys()].sort((a, b) => top.get(b)! - top.get(a)!);
          const colors = new Float32Array(p.count * 3), c = new THREE.Color();
          for (let i = 0; i < p.count; i++) { const k = order.indexOf(find(i)); c.setHSL((k * 0.618) % 1, 0.75, 0.55); colors.set([c.r, c.g, c.b], i * 3); }
          g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
          const only = params.get('only')?.split(',').map(Number);
          if (only) {
            const kept: number[] = [];
            for (let t = 0; t < index.count; t += 3) if (only.includes(order.indexOf(find(index.getX(t))))) kept.push(index.getX(t), index.getX(t + 1), index.getX(t + 2));
            g.setIndex(kept);
          }
          m.material = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
          (window as unknown as { __pieces: unknown }).__pieces = { order, find, top };
        });
        scene.add(loaded);
        if (params.get('solo')) root.visible = false;
        draw();
      });
      window.__mechCheck = { ready: true, model: root, rig, draw, THREE, pose: (t: number) => { pose(t); draw(); } };
      document.title = 'mech-ready';
      const resize = () => draw();
      window.addEventListener('resize', resize);
      return () => {
        window.removeEventListener('resize', resize);
        env?.dispose();
        post?.dispose();
        renderer.dispose();
        renderer.domElement.remove();
      };
    } catch (error) {
      const text = error instanceof Error ? `${error.message}\n${error.stack ?? ''}` : String(error);
      window.__mechCheck = { error: text };
      setFailure(text);
      return () => { renderer.dispose(); renderer.domElement.remove(); };
    }
  }

  return (
    <div ref={host} style={{ position: 'fixed', inset: 0, background: '#c9ccd1', overflow: 'hidden' }}>
      {labels.map(label => (
        <div key={`${label.left}|${label.top}`} style={{ position: 'absolute', left: label.left, top: label.top, zIndex: 2,
          font: '12px/1.2 monospace', color: '#333', background: 'rgba(255,255,255,0.7)', padding: '1px 5px' }}>{label.text}</div>
      ))}
      {failure && <pre style={{ position: 'absolute', inset: 0, zIndex: 3, margin: 0, padding: 16, color: '#a00', background: '#fff', whiteSpace: 'pre-wrap' }}>{failure}</pre>}
    </div>
  );
}
