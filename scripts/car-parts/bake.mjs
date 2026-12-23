// Writes a car's parts that are not its painted body (panes, the Tudor's spare wheel, the
// Diaboro's exhausts, the lettering on Optimus) into its file, as meshes next to the body.
// The game finishes them by the names of their materials (carFinishes.ts).
import fs from 'node:fs';
import * as THREE from 'three';
import { modelLoader } from '../../src/rendering/modelLoader.ts';
import { distantWheels, fitWheels } from '../../src/rendering/vehicleLayer/wheel/carWheels.ts';
import { beetleParts } from './beetle.ts';
import { audiParts } from './audiPipes.ts';
import { mclarenParts } from './mclarenRear.ts';
import { diaboroParts } from './diaboro.ts';
import { f40Parts } from './f40.ts';
import { haulerParts } from './hauler.ts';
import { optimusParts } from './optimusLettering.ts';
import { timeMachineParts } from './timeMachine.ts';
import { tudorParts } from './tudorRear.ts';
import { windowPanes } from './windows.ts';
import { e30Windows } from './e30Windows.mjs';
import { readGlb, writeGlb } from '../glb.mjs';

// (CAR_ROOT: build into another folder, to look at a car while the game's files are being rebuilt)
export const ROOT = process.env.CAR_ROOT ?? 'public/models';
export const LEVELS = { near: '', mid: 'mid/', far: 'lod/' };
const FINISHES = ['glass', 'matte', 'bright', 'glow', 'chrome'];
const fittings = { 'vw-bug': beetleParts, 'ford-32-tudor': tudorParts, 'ferrari-f40': f40Parts, 'ferrari-diaboro': diaboroParts, howler: haulerParts, optimus: optimusParts, 'audi-quattro-87': audiParts, 'mclaren-f1-gtr': mclarenParts };

// three.js looks for its pictures' tools here; without them it only leaves a car's picture out
globalThis.self ??= globalThis;

/** The car as the game measures it: its body with the wheels on, in model space. */
export async function gameBox(file, name, level) {
  const bytes = fs.readFileSync(file);
  const { scene } = await modelLoader().parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '');
  scene.remove(...scene.children.filter(child => FINISHES.includes(child.material?.name)));
  if (level === 'near') await fitWheels(scene, name);
  else {
    const wheels = level === 'mid' ? distantWheels(scene, name, 16, 4) : distantWheels(scene, name);
    if (wheels) scene.add(new THREE.Mesh(wheels));
  }
  return new THREE.Box3().setFromObject(scene);
}

/** Winds a pane so that it faces away from the middle of the car. */
function faceOutwards({ attributes: { position, normal }, index }, box) {
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), mean = new THREE.Vector3(), middle = new THREE.Vector3();
  for (let i = 0; i < position.count; i++) middle.add(a.fromBufferAttribute(position, i).divideScalar(position.count));
  for (let t = 0; t < index.count; t += 3) {
    a.fromBufferAttribute(position, index.getX(t));
    b.fromBufferAttribute(position, index.getX(t + 1)).sub(a);
    c.fromBufferAttribute(position, index.getX(t + 2)).sub(a);
    mean.add(b.cross(c));
  }
  middle.sub(box.getCenter(a));
  const side = Math.abs(mean.z) > Math.abs(mean.x);
  if ((side ? mean.z * middle.z : mean.x * middle.x) >= 0) return;
  for (let t = 0; t < index.count; t += 3) {
    const first = index.getX(t);
    index.setX(t, index.getX(t + 2));
    index.setX(t + 2, first);
  }
  for (let i = 0; i < normal.count; i++) normal.setXYZ(i, -normal.getX(i), -normal.getY(i), -normal.getZ(i));
}

/** panes fitted to this run's bodies (fitGlass.mjs), by name/level; others are drawn from windows.ts */
export const fittedGlass = new Map();

export function partsOf(name, box, level, inset = false) {
  // the time machine's gear makes its outline: even the far model has some of it
  const made = name === 'vaz2108' ? timeMachineParts(level) : level === 'far' ? null : fittings[name]?.(box, level === 'mid', inset);
  const glass = fittedGlass.get(`${name}/${level}`) ?? windowPanes(name, box);
  for (const pane of glass) faceOutwards(pane, box);
  return { glass, matte: made?.matte ?? [], bright: made?.bright ?? [], glow: made?.glow ?? [], spare: made?.spare };
}

/** Leaves only the body in a GLB as readGlb gives it (its unused data goes when it is packed). */
export function dropParts({ json }) {
  const part = node => node.mesh != null && json.meshes[node.mesh].primitives.some(p => FINISHES.includes(json.materials[p.material]?.name));
  const kept = json.nodes.filter(node => !part(node));
  if (kept.length === json.nodes.length) return false;
  const place = new Map(json.nodes.map((node, i) => [i, kept.indexOf(node)]));
  const still = list => list?.map(i => place.get(i)).filter(i => i >= 0);
  for (const scene of json.scenes) scene.nodes = still(scene.nodes);
  for (const node of kept) if (node.children) node.children = still(node.children);
  json.nodes = kept;
  json.meshes = json.meshes.filter(mesh => !mesh.primitives.some(p => FINISHES.includes(json.materials[p.material]?.name)));
  json.materials = json.materials.filter(material => !FINISHES.includes(material.name));
  return true;
}

function joined(geometries, colored) {
  const position = [], normal = [], color = [], index = [];
  for (const geometry of geometries) {
    const base = position.length / 3, { position: p, normal: n, color: c } = geometry.attributes;
    for (let i = 0; i < p.count; i++) {
      position.push(p.getX(i), p.getY(i), p.getZ(i));
      const length = Math.hypot(n.getX(i), n.getY(i), n.getZ(i)) || 1;
      normal.push(n.getX(i) / length, n.getY(i) / length, n.getZ(i) / length);
      if (colored) color.push(c.getX(i), c.getY(i), c.getZ(i));
    }
    const count = geometry.index?.count ?? p.count;
    const a = new THREE.Vector3(), b = new THREE.Vector3(), edge = new THREE.Vector3();
    const at = i => geometry.index?.getX(i) ?? i;
    for (let i = 0; i < count; i += 3) {
      const u = at(i), v = at(i + 1), w = at(i + 2);
      // When a lathe profile ends on its axis both corners of the last
      // quad meet at the pole. Only one triangle has area.
      a.fromBufferAttribute(p, u);
      b.fromBufferAttribute(p, v).sub(a);
      edge.fromBufferAttribute(p, w).sub(a);
      if (b.cross(edge).lengthSq()) index.push(base + u, base + v, base + w);
    }
  }
  return { position, normal, color, index };
}

/** Appends `values` as a tightly kept accessor and returns its number. */
export function pushAccessor(glb, swaps, values, width, Type, scale, source) {
  const { json } = glb;
  // corners start on four bytes
  const stride = Math.ceil(width * Type.BYTES_PER_ELEMENT / 4) * 4, index = source.type === 'SCALAR';
  const step = index ? 1 : stride / Type.BYTES_PER_ELEMENT, count = values.length / width;
  const data = new Type(count * step);
  for (let i = 0; i < count; i++) for (let k = 0; k < width; k++) {
    const value = values[i * width + k];
    data[i * step + k] = Type === Float32Array ? value : Math.round(value * scale);
  }
  const view = json.bufferViews.push({ buffer: 0, byteOffset: 1e9 + json.bufferViews.length, byteLength: 0, ...(index ? {} : { byteStride: stride }) }) - 1;
  swaps.set(view, Buffer.from(data.buffer));
  return json.accessors.push({ bufferView: view, byteOffset: 0, count, ...source }) - 1;
}

const extent = (position, pick) => [0, 1, 2].map(k => {
  let best = position[k];
  for (let i = k; i < position.length; i += 3) best = pick(best, position[i]);
  return Math.fround(best);
});

/** Puts the parts of `name` into its file at `level`. Parts written before are replaced. */
export async function bakeParts(name, level, chrome = [], matte = []) {
  const file = `${ROOT}/${LEVELS[level]}${name}.glb`;
  const glb = readGlb(file), { json } = glb, swaps = new Map();
  // The F7 panes share their edges with the body. Only its builder has the matching cuts.
  if (name === 'haval-f7' && !fittedGlass.has(`${name}/${level}`)) return `${LEVELS[level]}${name}.glb`;
  if (json.asset.extras?.fittedCabin && !fittedGlass.has(`${name}/${level}`)) return `${LEVELS[level]}${name}.glb`;
  // The near E30's upper shell and its glass form a single fitted assembly.
  // Only cut an original scan. Running the parts pass twice must be a no-op.
  const cabin = name === 'bmw-m3-e30' && level === 'near';
  if (cabin && json.asset.extras?.e30Cabin) return `${name}.glb`;
  const box = await gameBox(file, name, level);
  const parts = partsOf(name, box, level, !!json.asset.extras?.tailRecess);
  parts.matte.push(...matte);
  const had = dropParts(glb);
  if (cabin) {
    const { body, glass, seal } = e30Windows(glb, box);
    const shell = json.meshes[0].primitives[0];
    const p = body.attributes.position.array;
    shell.attributes.POSITION = pushAccessor(glb, swaps, p, 3, Float32Array, 1, {
      componentType: 5126, type: 'VEC3', min: extent(p, Math.min), max: extent(p, Math.max),
    });
    shell.attributes.NORMAL = pushAccessor(glb, swaps, body.attributes.normal.array, 3, Int8Array, 127,
      { componentType: 5120, type: 'VEC3', normalized: true });
    shell.indices = pushAccessor(glb, swaps, body.index.array, 1, Uint32Array, 1, { componentType: 5125, type: 'SCALAR' });
    parts.glass = [glass];
    parts.matte.push(seal);
    (json.asset.extras ??= {}).e30Cabin = true;
  }
  let added = false;
  for (const finish of FINISHES) {
    const surfaces = finish === 'chrome' ? chrome : parts[finish];
    if (!surfaces.length) continue;
    const { position, normal, color, index } = joined(surfaces, finish !== 'glass');
    // On a shallow pane 8-bit slopes quantise large areas to a single
    // direction. The resulting highlight shows every triangle in the fan.
    const pane = finish === 'glass' && level === 'near' && json.asset.extras?.refined;
    const attributes = {
      POSITION: pushAccessor(glb, swaps, position, 3, Float32Array, 1, { componentType: 5126, type: 'VEC3', min: extent(position, Math.min), max: extent(position, Math.max) }),
      NORMAL: pane
        ? pushAccessor(glb, swaps, normal, 3, Int16Array, 32767, { componentType: 5122, type: 'VEC3', normalized: true })
        : pushAccessor(glb, swaps, normal, 3, Int8Array, 127, { componentType: 5120, type: 'VEC3', normalized: true }),
    };
    if (color.length) attributes.COLOR_0 = pushAccessor(glb, swaps, color, 3, Uint16Array, 65535, { componentType: 5123, type: 'VEC3', normalized: true });
    const indices = pushAccessor(glb, swaps, index, 1, Uint32Array, 1, { componentType: 5125, type: 'SCALAR' });
    const material = json.materials.push({ name: finish, doubleSided: true, pbrMetallicRoughness: { metallicFactor: 0 } }) - 1;
    const mesh = json.meshes.push({ name: finish, primitives: [{ attributes, indices, material }] }) - 1;
    json.scenes[json.scene ?? 0].nodes.push(json.nodes.push({ name: finish, mesh }) - 1);
    added = true;
  }
  // a spare wheel the game builds (parts.ts SpareWheel)
  const scene = json.scenes[json.scene ?? 0];
  const spareWas = JSON.stringify(scene.extras?.spareWheel ?? null);
  if (parts.spare) scene.extras = { ...scene.extras, spareWheel: parts.spare };
  else if (scene.extras) delete scene.extras.spareWheel;
  if (JSON.stringify(scene.extras?.spareWheel ?? null) !== spareWas) added = true;
  for (const key of ['extensionsUsed', 'extensionsRequired']) if (!(json[key] ??= []).includes('KHR_mesh_quantization')) json[key].push('KHR_mesh_quantization');
  if (added || had) writeGlb(file, glb, swaps);
  return `${LEVELS[level]}${name}.glb`;
}
