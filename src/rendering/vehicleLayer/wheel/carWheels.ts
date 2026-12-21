// The prepared GLBs contain a body and tyre locations only. The detailed wheels turn and
// steer. Distant wheels are a single low-poly mesh shared by copies of the car.

import * as THREE from 'three';
import { massHeight } from '../../../game/CarSideRide.ts';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { asset } from '../../../config/basePath.ts';
import { BODY, cutAll, fitCutters, type Cutter, type Ring } from '../../../app/wheels/core/autoCut.ts';
import { buildBody, indexedBody } from '../../../app/wheels/core/body.ts';
import { axleCount, guessCutters } from '../../../app/wheels/core/seeds.ts';
import { eachOfRuns, frameOf, ringFromFile, type WheelsFile } from '../../../app/wheels/core/wheelsFile.ts';
import { stylePresets } from '../../../app/wheels/stylePresets.ts';
import { readModel } from './carSoup.ts';
import { wheelFinishKey, wheelGeometry, wheelMaterials } from './wheelModel.ts';
import { defaultWheelStyle, type WheelStyle } from './wheelStyle.ts';

/** a spare wheel's place in the file (scripts/car-parts/parts.ts SpareWheel) */
type SpareWheel = { position: number[]; quaternion: number[]; radius: number; width: number };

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
  savedList ??= fetch(asset('/models/wheels/index.json'), { signal: AbortSignal.timeout(10_000) })
    .then(response => response.ok ? response.json() as Promise<string[]> : [])
    .then(list => new Set(list), () => new Set<string>());
  if (!(await savedList).has(name)) return null;
  try {
    const response = await fetch(asset(`/models/wheels/${name}.json`), { signal: AbortSignal.timeout(10_000) });
    return response.ok ? await response.json() as WheelsFile : null;
  } catch {
    return null;
  }
}

/** Keep the GLB geometry intact on the normal path. Only an editor override or a
 * newly imported, unprocessed model needs the editable triangle soup. */
export async function fitWheels(scene: THREE.Object3D, name: string) {
  const file = await savedEdit(name);
  const mounts = scene.userData.wheelMounts as Cutter[] | undefined;
  let style: WheelStyle = { ...defaultWheelStyle, ...stylePresets[name] };
  if (mounts && !file) return attachWheels(scene, mounts, style);
  const { soup, topology, materials } = readModel(scene);
  let cutters = mounts ?? fitCutters(topology, guessCutters(name, topology));
  if (!cutters.length) return;
  let assign = mounts ? new Int8Array(topology.triangles).fill(BODY) : cutAll(topology, cutters);
  let places: (Ring | null)[] = cutters.map(() => null);
  let kept: 1 | -1 | 0 = 0, plane = 0;
  // an edit made on this very model: its cut, places and style are the truth
  if (file && file.version === 1 && file.triangles === topology.triangles && file.wheels.length === cutters.length) {
    const frame = frameOf(topology.min, topology.max);
    cutters = file.wheels.map(wheel => ringFromFile(wheel.cutter, frame));
    places = file.wheels.map(wheel => wheel.place && ringFromFile(wheel.place, frame));
    assign.fill(BODY);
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
  attachWheels(scene, cutters, style, places, kept, plane);
}

function attachWheels(scene: THREE.Object3D, cutters: Cutter[], style: WheelStyle,
  places: (Ring | null)[] = [], kept = 0, plane = 0) {
  const own = (k: number): Ring => places[k] ?? cutters[k];
  const wheelMats = wheelMaterials(style);
  // wheels of one size share their triangles: most cars have two sizes at most
  const shapes = new Map<string, THREE.BufferGeometry>();
  cutters.forEach((cutter, k) => {
    // on a reflected body the wheels of the kept side are reflected with it
    const twin = kept && cutter.side !== kept ? own(k ^ 1) : null;
    const ring = twin ? { ...twin, face: 2 * plane - twin.face } : own(k);
    const holder = new THREE.Group(), steer = new THREE.Group(), spin = new THREE.Group();
    holder.position.set(ring.x, ring.y, ring.face - cutter.side * ring.width / 2);
    if (cutter.side === -1) holder.rotation.y = Math.PI;
    const width = Math.round(ring.width / ring.r * 20) / 20;
    const key = style.kind === 'tractor' && k >= 2 ? 'rear-' + width : String(width);
    let shape = shapes.get(key);
    if (!shape) shapes.set(key, shape = wheelGeometry(style, width, k < 2));
    const mesh = new THREE.Mesh(shape, wheelMats);
    mesh.scale.setScalar(ring.r);
    mesh.userData.wheelStyle = style;
    // what the showroom needs to build this wheel again in another style
    mesh.userData.wheelShape = { width, front: k < 2 };
    steer.name = 'wheel-steer';
    spin.userData.wheel = { side: cutter.side, axle: k >> 1, radius: ring.r } satisfies WheelMark;
    spin.add(mesh);
    steer.add(spin);
    holder.add(steer);
    scene.add(holder);
  });
  // a spare carried on the body (scene extras spareWheel, scripts/car-parts/parts.ts): built as the
  // others are, in their style, so it takes the rims they do; it neither rolls nor steers
  const spare = scene.userData.spareWheel as SpareWheel | undefined;
  if (spare) {
    const width = Math.round(spare.width * 20) / 20;
    let shape = shapes.get(String(width));
    if (!shape) shapes.set(String(width), shape = wheelGeometry(style, width, true));
    const mesh = new THREE.Mesh(shape, wheelMats);
    mesh.name = 'spare-wheel';
    mesh.position.fromArray(spare.position);
    mesh.quaternion.fromArray(spare.quaternion);
    mesh.scale.setScalar(spare.radius);
    mesh.userData.wheelStyle = style;
    mesh.userData.wheelShape = { width, front: true };
    scene.add(mesh);
  }
  // between the first axle and the last, for how far the front wheels turn in a bend
  scene.userData.wheelbase = Math.abs(own(cutters.length - 1).x - own(0).x);
}

/**
 * A wheel's face as it is seen from outside, ring by ring from the axle to the rim: the colour
 * of what is in front along rays at the middle of each ring, averaged round it. The spokes and
 * the dark between them come out as the shade they make together a few pixels across.
 */
const facesSeen = new Map<string, THREE.Color[]>();
function faceRings(style: WheelStyle, front: boolean, rings: number) {
  const key = JSON.stringify(style) + front + rings;
  let found = facesSeen.get(key);
  if (found) return found;
  const geometry = wheelGeometry(style, 0.6, front);
  const p = geometry.getAttribute('position').array, c = geometry.getAttribute('color').array;
  // the first group is the tyre and what is dark behind the disc (wheelSlots); the rest is metal,
  // brighter where it catches the light than its own colour
  const metalFrom = (geometry.groups[0]?.count ?? 0) * 3;
  found = [];
  for (let ring = 0; ring < rings; ring++) {
    const radius = style.rim * (ring + 0.5) / rings, sum = new THREE.Color(0, 0, 0);
    let seen = 0;
    for (let a = 0; a < 24; a++) {
      const t = (a + 0.5) / 24 * Math.PI * 2, x = Math.cos(t) * radius, y = Math.sin(t) * radius;
      let top = -Infinity, hit = -1, u = 0, v = 0;
      for (let i = 0; i < p.length; i += 9) {
        const ax = p[i], ay = p[i + 1], bx = p[i + 3], by = p[i + 4], cx = p[i + 6], cy = p[i + 7];
        const d = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
        if (Math.abs(d) < 1e-12) continue;
        const l1 = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / d, l2 = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / d;
        if (l1 < 0 || l2 < 0 || l1 + l2 > 1) continue;
        const z = l1 * p[i + 2] + l2 * p[i + 5] + (1 - l1 - l2) * p[i + 8];
        if (z > top) { top = z; hit = i; u = l1; v = l2; }
      }
      if (hit < 0) continue;
      const shine = hit >= metalFrom ? 0.85 : 1;
      for (let j = 0; j < 3; j++) {
        const value = (u * c[hit + j] + v * c[hit + 3 + j] + (1 - u - v) * c[hit + 6 + j]) * shine;
        if (j === 0) sum.r += value; else if (j === 1) sum.g += value; else sum.b += value;
      }
      seen++;
    }
    found.push(seen ? sum.multiplyScalar(1 / seen) : new THREE.Color('#161616'));
  }
  facesSeen.set(key, found);
  return found;
}

/** At traffic distance the tyre spans only a few pixels. One draw for all axles,
 * usually 48 triangles per wheel (`sides` 10), with a darker approximation of the model's rim colour.
 * With `rings` (the middle model, 10-30 px across) the face is that many rings, each the shade
 * the real wheel's face has there (faceRings). */
export function distantWheels(scene: THREE.Group, name: string, sides = 10, rings = 0) {
  const mounts = scene.userData.wheelMounts as Cutter[] | undefined;
  if (!mounts?.length) return null;
  const style = { ...defaultWheelStyle, ...stylePresets[name] };
  const rubber = new THREE.Color('#161616'), rim = new THREE.Color(style.metal).multiplyScalar(0.55);
  const parts: THREE.BufferGeometry[] = [];
  function add(shape: THREE.BufferGeometry, color: THREE.Color) {
    shape.deleteAttribute('uv');
    const colors = new THREE.BufferAttribute(new Float32Array(shape.attributes.position.count * 3), 3);
    for (let i = 0; i < colors.count; i++) colors.setXYZ(i, color.r, color.g, color.b);
    shape.setAttribute('color', colors);
    parts.push(shape);
  }
  for (const [k, { x, y, face, side, r, width }] of mounts.entries()) {
    add(new THREE.CylinderGeometry(r, r, width, sides).rotateX(Math.PI / 2)
      .translate(x, y, face - side * width / 2), rubber);
    const disc = r * style.rim, rear = style.kind === 'tractor' && k >= 2;
    const turn = side < 0 ? Math.PI : 0, z = face + side * r * 0.02;
    if (rings) {
      faceRings(style, k < 2, rings).forEach((color, ring) => add((ring
        ? new THREE.RingGeometry(disc * ring / rings, disc * (ring + 1) / rings, sides - 2)
        : new THREE.CircleGeometry(disc / rings, sides - 2)).rotateY(turn).translate(x, y, z), color));
      continue;
    }
    if (rear) add(new THREE.RingGeometry(disc * 0.86, disc, sides - 2).rotateY(turn).translate(x, y, z), rim);
    add(new THREE.CircleGeometry(rear ? disc * style.hub : disc, sides - 2).rotateY(turn).translate(x, y, z), rim);
  }
  return mergeGeometries(parts);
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

const spotScratch = new THREE.Matrix4(), spotInverse = new THREE.Matrix4(), spotPoint = new THREE.Vector3();
/**
 * Where the tyres of the car model in `holder` stand, in the holder's own frame (its tilt left
 * out): the middle of each tyre's tread under its axle, on the first and the last axle. Left and
 * right in the order the wheels were made; none when the model has no wheels of its own.
 */
export function wheelSpots(holder: THREE.Object3D) {
  const spots: { x: number; z: number; axle: number; side: number; shoulder: number }[] = [];
  let last = 0;
  holder.updateMatrixWorld();
  spotInverse.copy(holder.matrixWorld).invert();
  holder.traverse((node) => {
    const mark = node.userData.wheel as WheelMark | undefined;
    // the mount above the steering, so a turned wheel stands where it did
    const mount = mark && node.parent?.parent;
    if (!mark || !mount) return;
    spotPoint.setFromMatrixPosition(spotScratch.multiplyMatrices(spotInverse, mount.matrixWorld));
    // At a steep lean the load is on the outside shoulder, just inside the sidewall.
    const shoulder = (node.children[0]?.userData.wheelShape?.width ?? 0) * mark.radius * 0.46;
    spots.push({ x: spotPoint.x, z: spotPoint.z, axle: mark.axle, side: mark.side, shoulder });
    last = Math.max(last, mark.axle);
  });
  return last ? spots.filter(spot => spot.axle === 0 || spot.axle === last) : [];
}

/** Centre the mass on the driving line and rest the low tyres on
 * their shoulders. Translate in the road frame before adding the bank. */
export function placeSideRide(root: THREE.Object3D, tyres: ReturnType<typeof wheelSpots>, bank: number, width: number, height: number) {
  const s = Math.sin(bank);
  let lift = 0;
  for (const tyre of tyres) lift = Math.max(lift, -tyre.x * s + tyre.shoulder * Math.abs(s));
  root.translateX(s * massHeight(height));
  root.translateY(tyres.length ? lift : Math.abs(s) * width / 2);
  root.rotation.z += bank;
}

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
  return Math.abs(state.steer - wanted) > 0.0001;
}
