import * as THREE from 'three';
import { localSceneRenderers } from '../cityHaze.ts';
import { PostFx } from '../../world3d/map/postFx.ts';
import { barkTextures, leafTextures } from '../../world3d/map/simpleLit.ts';
import { faceHalos } from '../vehicleLayer/carModel.ts';
import { cast, loadCast } from './cast.ts';
import { city, SUMMER_SUN, type Setting } from './city.ts';
import { park } from './park.ts';
import { avenue } from './street.ts';
import { ruins } from './locations.ts';
import { waterfront } from './waterfront.ts';
import { battleAtmosphere, Cues } from './effects.ts';
import { arrival } from './arrival.ts';
import { alliance, type Framing } from './alliance.ts';
import { invasion, type View } from './invasion.ts';
import { focusAt, shutterAt, sunAt } from './lens.ts';
import { disposeScene, ease, v } from './geometry.ts';
import { atPose, FINAL_FRAME, frameAt, SIGNAL_LOSS, SNAP, STILL } from './timeline.ts';

type Pick = { index: number; right: number; depth: number; scale: number };
export type Stage = { pick?: (x: number, y: number) => Pick | undefined; render: (time: number, framing?: Framing) => void; dispose: () => void };

// Only the standalone capture view uses this renderer. Restore the shared
// atlas settings when it closes, including on an aborted proof.
function captureFiltering(scene: THREE.Scene, renderer: THREE.WebGLRenderer) {
  const limit = Math.min(16, renderer.capabilities.getMaxAnisotropy());
  const saved = new Map<THREE.Texture, number>();
  const filter = (map: THREE.Texture | null) => {
    if (!map?.generateMipmaps || map.anisotropy >= limit) return;
    saved.set(map, map.anisotropy);
    map.anisotropy = limit;
  };
  filter(leafTextures().uLeaves.value);
  filter(barkTextures().uBark.value);
  scene.traverse(part => {
    if (!(part instanceof THREE.Mesh)) return;
    for (const mat of Array.isArray(part.material) ? part.material : [part.material]) filter(mat.map);
  });
  return () => { saved.forEach((value, map) => { map.anisotropy = value; }); };
}

/** A self-contained set, so a replay cannot move the player or bind the current city's weather. */
export async function makeStage(canvas: HTMLCanvasElement, signal: AbortSignal, mode: 'live' | 'capture' | 'still' = 'live'): Promise<Stage> {
  const vehicles = await loadCast(mode !== 'still');
  signal.throwIfAborted();
  const renderer = new THREE.WebGLRenderer({ canvas, powerPreference: 'high-performance', antialias: false });
  localSceneRenderers.add(renderer);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(42, 16 / 9, .18, 2300);
  const fx = new Cues(scene);
  const shutter = new THREE.Vector4(0, 0, 0, 0);
  const field = new THREE.Vector2();
  const sun = new THREE.Vector4();
  const post = new PostFx({ shutter, focus: field, sun });
  // The offline renderer can spend up to four samples per pixel on thin
  // silhouettes. Live playback keeps its cheaper edge filter.
  post.setMultisample(mode === 'capture');
  post.setGrade({ saturate: 1.09, contrast: 1.035, sepia: .015, hue: 0, brightness: 1 });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  const focus = v();
  let focusDistance = 0;
  let time = 0, previous = -1, lastFrame = -1;
  let scale = 1, slow = 0;
  let disposed = false;
  const view: View = (eye, look, fov, roll = 0) => {
    camera.position.copy(eye);
    camera.lookAt(look);
    camera.rotateZ(roll);
    camera.fov = fov;
    camera.zoom = Math.min(1, camera.aspect / 1.73);
    camera.updateProjectionMatrix();
    focusDistance = eye.distanceTo(look);
    focus.copy(look).setY(0);
  };
  const cleanups: (() => void)[] = [];
  function dispose() {
    if (disposed) return;
    disposed = true;
    signal.removeEventListener('abort', dispose);
    for (const cleanup of cleanups) cleanup();
    fx.dispose();
    post.dispose();
    disposeScene(scene);
    renderer.dispose();
    localSceneRenderers.delete(renderer);
  }
  signal.addEventListener('abort', dispose, { once: true });
  const yieldToUI = async () => {
    await new Promise(resolve => setTimeout(resolve, 0));
    signal.throwIfAborted();
  };
  try {
    const backdrop = city(scene);
    cleanups.push(backdrop.dispose);
    const green = mode === 'still' ? null : park(scene);
    const street = green && avenue(scene, vehicles.traffic, green.trees);
    await yieldToUI();
    const rubble = mode === 'still' ? null : ruins(scene);
    const shore = waterfront(scene);
    const haze = mode === 'still' ? null : battleAtmosphere(scene);
    const crew = cast(scene, vehicles);
    cleanups.push(crew.dispose);
    await yieldToUI();
    const first = mode === 'still' ? null : invasion(scene, crew, fx, view);
    if (first) cleanups.push(first.dispose);
    const base = mode === 'still' ? null : arrival(scene, crew, fx, view);
    if (base) cleanups.push(base.dispose);
    const second = alliance(scene, crew, fx, view);
    cleanups.push(second.dispose);
    if (mode === 'capture') cleanups.push(captureFiltering(scene, renderer));
    let lastSize = '';
    let edits: Framing | undefined;
    let forward = FINAL_FRAME.forward;
    function render(seconds: number, framing?: Framing) {
      if (disposed) return;
      const frame = frameAt(seconds);
      if (mode === 'still' && frame.chapter !== 5) return;
      time = frame.action;
      const frozen = lastFrame >= SNAP && frame.time >= SNAP;
      const held = lastFrame >= STILL && frame.time >= STILL;
      const gap = time - previous;
      const elapsed = frame.time - lastFrame;
      lastFrame = frame.time;
      const dt = gap > 0 && gap < .21 ? gap : 1 / 30;
      previous = time;
      const w = canvas.clientWidth || canvas.width, h = canvas.clientHeight || canvas.height;
      const size = w + '/' + h;
      if (held && size === lastSize && !framing) return;
      if (size !== lastSize) {
        const dpr = mode === 'capture' ? 1 : Math.min(window.devicePixelRatio || 1, 1.35, 1600 / w, 900 / h);
        renderer.setSize(Math.max(2, Math.round(w * dpr)), Math.max(2, Math.round(h * dpr)), false);
        camera.aspect = w / h;
        lastSize = size;
      }
      const setting: Setting = frame.chapter === 0 ? 'summer' : time < 30.5 ? 'siege' : time < 42.6 ? 'base' : 'night';
      const day = setting === 'summer';
      if (green) green.root.visible = day;
      if (street) street.root.visible = frame.shot === 'street';
      shore.root.visible = frame.chapter === 5;
      if (shore.root.visible) shore.update(frame);
      if (rubble && haze) rubble.visible = haze.root.visible = !day && setting !== 'base' && !shore.root.visible && frame.shot !== 'rescue';
      if (first) first.root.visible = setting === 'siege';
      if (base) base.root.visible = setting === 'base';
      second.rescue.visible = frame.shot === 'rescue';
      second.crowd.visible = frame.chapter === 5;
      if (!frozen) {
        edits = undefined;
        crew.reset();
        fx.reset();
      }
      if (frozen) {
        const layout: Framing = framing ?? FINAL_FRAME;
        if (!edits || forward !== layout.forward || edits.offsets !== layout.offsets || edits.removed !== layout.removed || edits.added !== layout.added) {
          forward = layout.forward;
          edits = layout;
          second.moveFormation(forward, edits);
          renderer.shadowMap.needsUpdate = true;
        }
        second.waterfrontView(frame, frame.time >= STILL ? framing : undefined, layout);
        faceHalos(scene, camera.position, 1, time * 1000);
      } else if (green && street?.root.visible) {
        // Establish the very same lakeside and playground as the next
        // shot. Local +Z ends at the pavement, the lake lies to the west.
        green.root.position.set(-38, .06, -57);
        green.root.rotation.y = Math.PI / 2;
        green.update(frame.elapsed - atPose(3.65));
        green.balloon.visible = false;
        street.update(frame.elapsed);
        const u = frame.u;
        const eye = v(-101 + 2.4 * u, 49 - .7 * u, -15 - 5 * u);
        view(eye, v(-7, 7, -57 - 2 * u), 43);
      } else if (green?.root.visible) {
        green.root.position.set(0, 0, 0);
        green.root.rotation.y = 0;
        green.balloon.visible = true;
        green.update(frame.elapsed);
        // Stand in one spot. Pan and tilt after the balloon, then overshoot
        // to the right at the impact and find the subject again.
        const eye = v(.58, 1.63, 10.6);
        const balloon = green.balloon.position;
        const swivel = ease(time, 6.53, 7.07);
        const settle = swivel - ease(time, 7.08, 7.51);
        const tracking = Math.atan2(balloon.x + .32 - eye.x, eye.z - balloon.z);
        const yaw = tracking * (1 - swivel) + .71 * swivel + .14 * settle;
        const tilt = (balloon.y - eye.y + .12 - .088 * frame.elapsed) / (eye.z - balloon.z);
        const look = v(eye.x + 22 * Math.sin(yaw),
          eye.y + 22 * tilt * (1 - swivel) + 3.25 * swivel - 1.15 * settle, eye.z - 22 * Math.cos(yaw));
        const shake = .13 + .52 * Math.exp(-3.3 * Math.abs(time - 6.58)) + .33 * swivel;
        const hand = (a: number) => shake * (.58 * Math.sin(time * a) + .42 * Math.sin(time * a * 1.49));
        view(eye, look, 42 - 7 * ease(time, 7.19, 8.88), -.087 * settle + .028 * swivel + hand(56) * .009);
        camera.rotateY(hand(44) * .004);
        camera.rotateX(hand(39) * .007);
        const drop = ease(frame.time, SIGNAL_LOSS - .04, SIGNAL_LOSS + .26);
        camera.rotateZ(-.68 * drop);
        camera.rotateX(-.37 * drop);
        if (time > 6.38) {
          crew.dino.pose(dt, v(118 - 8.7 * (time - 6.38), 0, -117 + 5.5 * (time - 6.38)), -1.02, .87, 10.3);
          fx.blast(v(84, 5, -112), time - 7.54, 18, 1.78);
        }
      } else {
        if (haze?.root.visible) haze.update(time);
        if (setting === 'siege') first?.update(frame, dt);
        else if (setting === 'base') base?.update(frame, dt);
        else second.update(frame, dt, camera.position, framing);
        if (haze?.root.visible) {
          const flare = 1 + .14 * Math.sin(time * 13) + .08 * Math.cos(time * 21);
          fx.light(v(-29, 11, -109), 0xff4a08, 16300 * flare, 80);
          fx.light(v(35, 7, -79), 0xff6310, 11900 * (2 - flare), 72);
          fx.light(v(-16, 5, -21), 0xff5311, 4500 * flare, 53);
          fx.light(v(26, 6, -34), 0xff6714, 4600, 60);
        }
        if (time >= 49.4) faceHalos(scene, camera.position, 1, time * 1000);
      }
      // The still editor runs the waterfront choreography once, off screen.
      if (mode === 'still' && !framing && frame.time < STILL) return;
      backdrop.light(setting, time, camera, focus);
      // Slow motion stretches the pose clock. Sample shadows with every
      // rendered pose, then reuse the map for the frozen dolly.
      if (!frozen) renderer.shadowMap.needsUpdate = true;
      if (mode === 'live' && elapsed > 0 && elapsed < .5) {
        slow = Math.max(0, slow + (elapsed > .037 ? 1 : -1));
        if (slow > 7 && scale > .68) { scale = Math.max(.68, scale - .11); slow = 0; }
      }
      post.begin(renderer, frame.time >= STILL ? 1 : scale);
      renderer.render(scene, camera);
      sunAt(frame, camera, SUMMER_SUN, sun);
      const glare = day ? .14 : frame.chapter === 2 ? 1 : setting === 'base' ? .67 : .48;
      shutterAt(frame, shutter);
      focusAt(frame, camera, focusDistance, field);
      post.finish(renderer, ease(time, 13, 30.5), glare);
    }
    if (mode === 'still') return { render, dispose, pick(x, y) {
      const ray = new THREE.Raycaster();
      ray.layers.enableAll();
      ray.setFromCamera(new THREE.Vector2(x, y), camera);
      const owners = new Map<THREE.Object3D, number>();
      second.vehicles().forEach((root, index) => root.traverseVisible(obj => {
        if (obj instanceof THREE.Mesh && !obj.material.transparent) owners.set(obj, index);
      }));
      crew.dragon.heads.forEach(({ head }, i) => head.traverseVisible(obj => {
        if (obj instanceof THREE.Mesh) owners.set(obj, -1 - i);
      }));
      const hit = ray.intersectObjects([...owners.keys()], false)[0];
      if (!hit) return;
      const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0).setY(0).normalize();
      const depth = -hit.point.clone().applyMatrix4(camera.matrixWorldInverse).z;
      return { index: owners.get(hit.object)!, right: right.x, depth: right.z,
        scale: 2 * depth * Math.tan(camera.fov * Math.PI / 360) / canvas.clientHeight };
    } };
    // Warm the programs used by the different casts while the screen is black.
    for (const t of [5, 9, 21.76, 35.96, 40.2, 49.4, 54, 0]) {
      render(atPose(t));
      if (second.crowd.visible) {
        // The volley is still hidden. Compile its trails without triggering the bite.
        post.begin(renderer, scale);
        renderer.compile(second.crowd, camera, scene);
        renderer.setRenderTarget(null);
      }
      await yieldToUI();
    }
    crew.scars.update(-1);
    previous = lastFrame = -1;
    return { render, dispose };
  } catch (error) {
    dispose();
    throw error;
  }
}
