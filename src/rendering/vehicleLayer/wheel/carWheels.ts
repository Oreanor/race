// A car model in the game with its own wheels off and wheels built in code on: they roll with
// the car and the front ones steer. Where the wheels are is found when the model loads, or
// read from an edit saved by the wheel editor (/wheels) in public/models/wheels.

import * as THREE from 'three';
import { asset } from '../../../config/basePath.ts';
import { BODY, cutAll, fitCutters, type Ring } from '../../../app/wheels/core/autoCut.ts';
import { buildBody, indexedBody } from '../../../app/wheels/core/body.ts';
import { axleCount, guessCutters } from '../../../app/wheels/core/seeds.ts';
import { eachOfRuns, frameOf, ringFromFile, type WheelsFile } from '../../../app/wheels/core/wheelsFile.ts';
import { stylePresets } from '../../../app/wheels/stylePresets.ts';
import { readModel } from './carSoup.ts';
import { wheelFinishKey, wheelGeometry, wheelMaterials } from './wheelModel.ts';
import { defaultWheelStyle, type WheelStyle } from './wheelStyle.ts';

/** on a wheel's turning part: which side of the car, which axle, its radius in metres */
type WheelMark = { side: 1 | -1; axle: number; radius: number };

/** The model's name if its wheels are known: '/models/golf-mk2.glb' → 'golf-mk2'. */
export function wheeledModel(path: string) {
  const name = /^\/models\/([a-z0-9-]+)\.glb$/.exec(path)?.[1];
  return name && axleCount(name) >= 2 ? name : null;
}

let savedList: Promise<Set<string>> | null = null;
/** The edit saved for a model, if there is one. */
async function savedEdit(name: string): Promise<WheelsFile | null> {
  savedList ??= fetch(asset('/models/wheels/index.json'))
    .then(response => response.ok ? response.json() as Promise<string[]> : [])
    .then(list => new Set(list), () => new Set<string>());
  if (!(await savedList).has(name)) return null;
  try {
    const response = await fetch(asset(`/models/wheels/${name}.json`));
    return response.ok ? await response.json() as WheelsFile : null;
  } catch {
    return null;
  }
}

/**
 * Take the wheels off a freshly loaded model and put built ones on. `scene` is the GLTF's
 * scene, not yet moved or scaled; its meshes are replaced by one body mesh and the wheels.
 */
export async function fitWheels(scene: THREE.Object3D, name: string) {
  const file = await savedEdit(name);
  const { soup, topology, materials } = readModel(scene);
  let cutters = fitCutters(topology, guessCutters(name, topology));
  if (!cutters.length) return;
  let assign = cutAll(topology, cutters);
  let places: (Ring | null)[] = cutters.map(() => null);
  let style: WheelStyle = { ...defaultWheelStyle, ...stylePresets[name] };
  let kept: 1 | -1 | 0 = 0, plane = 0;
  // an edit made on this very model: its cut, places and style are the truth
  if (file && file.version === 1 && file.triangles === topology.triangles && file.wheels.length === cutters.length) {
    const frame = frameOf(topology.min, topology.max);
    cutters = file.wheels.map(wheel => ringFromFile(wheel.cutter, frame));
    places = file.wheels.map(wheel => wheel.place && ringFromFile(wheel.place, frame));
    assign = new Int8Array(topology.triangles).fill(BODY);
    file.wheels.forEach((wheel, k) => eachOfRuns(wheel.cut, (t) => { assign[t] = k; }));
    style = { ...defaultWheelStyle, ...file.style };
    kept = file.mirror === 'left' ? 1 : file.mirror === 'right' ? -1 : 0;
    plane = file.plane * frame.length + frame.origin[2];
  }
  // reflected, a body is new corners along the plane: as before, three a triangle. As it is, it
  // keeps the model's shared corners.
  const keep = (t: number) => assign[t] === BODY;
  const built = kept ? buildBody(soup, keep, { plane, side: kept }) : indexedBody(soup, keep);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(built.position, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(built.normal, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(built.uv, 2));
  if (!kept) geometry.setIndex(new THREE.BufferAttribute((built as ReturnType<typeof indexedBody>).index, 1));
  for (const group of built.groups) geometry.addGroup(group.start, group.count, group.group);

  scene.traverse((node) => { if (node instanceof THREE.Mesh) node.geometry.dispose(); });
  scene.clear();
  scene.add(new THREE.Mesh(geometry, materials));

  const own = (k: number): Ring => places[k] ?? cutters[k];
  const wheelMats = wheelMaterials(style);
  // wheels of one size share their triangles: most cars have two sizes at most
  const shapes = new Map<number, THREE.BufferGeometry>();
  cutters.forEach((cutter, k) => {
    // on a reflected body the wheels of the kept side are reflected with it
    const twin = kept && cutter.side !== kept ? own(k ^ 1) : null;
    const ring = twin ? { ...twin, face: 2 * plane - twin.face } : own(k);
    const holder = new THREE.Group(), steer = new THREE.Group(), spin = new THREE.Group();
    holder.position.set(ring.x, ring.y, ring.face - cutter.side * ring.width / 2);
    if (cutter.side === -1) holder.rotation.y = Math.PI;
    const width = Math.round(ring.width / ring.r * 20) / 20;
    let shape = shapes.get(width);
    if (!shape) shapes.set(width, shape = wheelGeometry(style, width));
    const mesh = new THREE.Mesh(shape, wheelMats);
    mesh.scale.setScalar(ring.r);
    mesh.userData.wheelStyle = style;
    steer.name = 'wheel-steer';
    spin.userData.wheel = { side: cutter.side, axle: k >> 1, radius: ring.r } satisfies WheelMark;
    spin.add(mesh);
    steer.add(spin);
    holder.add(steer);
    scene.add(holder);
  });
  // between the first axle and the last, for how far the front wheels turn in a bend
  scene.userData.wheelbase = Math.abs(own(cutters.length - 1).x - own(0).x);
}

/** After the model is scaled to the car's length: the wheels' sizes in metres. */
export function scaleWheels(root: THREE.Object3D, scale: number) {
  root.traverse((node) => {
    const mark = node.userData.wheel as WheelMark | undefined;
    if (mark) mark.radius *= scale;
    if (typeof node.userData.wheelbase === 'number') root.userData.wheelbase = node.userData.wheelbase * scale;
  });
}

/**
 * A copied car's wheels get materials of their own, as its body does (a copy made by `clone`
 * shares them). `cache` is the copy's: its wheels share one set (they are tinted, faded and
 * charred together), where every wheel made its own five.
 */
export function ownWheelMaterials(mesh: THREE.Mesh, cache?: Map<string, THREE.Material[]>) {
  const style = mesh.userData.wheelStyle as WheelStyle | undefined;
  if (!style) return false;
  const key = wheelFinishKey(style);
  let set = cache?.get(key);
  if (!set) {
    set = wheelMaterials(style);
    cache?.set(key, set);
  }
  mesh.material = set;
  return true;
}

type Rolling = {
  /** the model the wheels were looked for in */
  model: THREE.Object3D | undefined;
  wheels: { spin: THREE.Object3D; steer: THREE.Object3D; mark: WheelMark }[];
  wheelbase: number;
  rolled: number;
  steer: number;
  heading: number | null;
};
const rolling = new WeakMap<THREE.Object3D, Rolling>();
const MAX_STEER = 0.6;

/** Look for the wheels in `holder` again on the next rollWheels (a model came into it). */
export function forgetWheels(holder: THREE.Object3D) {
  rolling.delete(holder);
}

/**
 * Turn the wheels of the car model inside `holder` for a frame: they roll as far as the car
 * went, and the front ones point where the car is turning — the angle a car of this wheelbase
 * needs for the bend it is in. `hint` (−1 left … 1 right) is the driver's hand on the wheel,
 * where it is known (our own car): it is shown as it is, standing still too.
 */
export function rollWheels(holder: THREE.Object3D, speed: number, heading: number, dt: number, hint = 0) {
  let state = rolling.get(holder);
  const model = holder.children[0];
  if (!state || state.model !== model) {
    const wheels: Rolling['wheels'] = [];
    let wheelbase = 2.6;
    holder.traverse((node) => {
      const mark = node.userData.wheel as WheelMark | undefined;
      if (mark && node.parent) wheels.push({ spin: node, steer: node.parent, mark });
      if (typeof node.userData.wheelbase === 'number') wheelbase = node.userData.wheelbase;
    });
    rolling.set(holder, state = { model, wheels, wheelbase, rolled: 0, steer: 0, heading: null });
  }
  if (!state.wheels.length || dt <= 0) { state.heading = heading; return; }
  state.rolled += speed * dt;
  let turn = heading - (state.heading ?? heading);
  turn -= Math.round(turn / (2 * Math.PI)) * 2 * Math.PI;
  state.heading = heading;
  // heading grows clockwise; a wheel turned left is a positive angle
  let wanted = 0;
  // a driver's hand shows at once, and less the faster the car goes; a car driven by someone
  // else shows the angle its bend needs
  if (hint) wanted = -hint * 0.52 / (1 + Math.abs(speed) * 0.05);
  else if (Math.abs(speed) > 0.8) wanted = -Math.atan(state.wheelbase * (turn / dt) / speed) * 1.15 || 0;
  wanted = Math.max(-MAX_STEER, Math.min(MAX_STEER, wanted));
  state.steer += (wanted - state.steer) * (1 - Math.exp(-dt * 9));
  for (const wheel of state.wheels) {
    // the wheels of the far side are turned about to face out, so they spin the other way round
    wheel.spin.rotation.z = (state.rolled / wheel.mark.radius % (2 * Math.PI)) * wheel.mark.side;
    wheel.steer.rotation.y = wheel.mark.axle === 0 ? state.steer : 0;
  }
}
