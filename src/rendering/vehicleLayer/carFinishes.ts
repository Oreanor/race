import * as THREE from 'three';
import { cityHaze } from '../cityHaze.ts';
import { metalSheen } from '../metalSheen.ts';
import { isFitting } from './carFittings.ts';
import { carFinish, glassCoat, glassTint } from './carGlass.ts';
import { mclarenTail } from './mclarenTail.ts';

/** The Diaboro's exhausts, in thousandths of its length: where the pipes end, how high and how far out each is (scripts/car-parts builds them). */
export const diaboroPipes = { end: 1026, height: 60, offsets: [64, 93, 122, 151] };
/** The Audi quattro's two pipes, left of the middle (+z), in thousandths of its length: where they end, how high, how far out, how wide (scripts/car-parts builds them). */
export const audiPipes = { end: 993, height: 93, offsets: [47, 69], radius: 5 };
/** The Howler's stacks behind its cab, in thousandths of its length: how far back, how far out, how high their mouths are. */
export const howlerStacks = { x: 433, z: 104, top: 313 };
/** Optimus's two straight stacks behind its cab, in thousandths of its length: how far back, how far out, where they stand, their mouths, how thick. */
export const optimusStacks = { x: 347, z: 144, base: 340, top: 498, radius: 12.5 };

/**
 * Where a car's exhaust pipes open, measured off its file, in thousandths of its length: x back from the
 * nose, y up from the floor, z out from the middle (each pipe listed once, both sides). `up`: stacks
 * standing up behind the cab, their smoke rises; otherwise it is blown out behind. A car not listed shows
 * no pipe of its own: its smoke comes from under the back corners.
 */
export interface Exhaust { pipes: readonly (readonly [number, number, number])[]; up?: boolean; size?: number }
const mirrored = (x: number, y: number, ...zs: number[]) => zs.flatMap(z => z ? [[x, y, -z], [x, y, z]] as const : [[x, y, 0]] as const);
export const exhausts: Record<string, Exhaust> = {
  'ferrari-diaboro.glb': { pipes: mirrored(diaboroPipes.end, diaboroPipes.height, ...diaboroPipes.offsets) },
  'ferrari-f40.glb': { pipes: mirrored(1006, 75, 0, 25) },
  'laferrari.glb': { pipes: mirrored(990, 47, 23) },
  'dodge-hellcat.glb': { pipes: mirrored(985, 64, 106) },
  'mustang-65.glb': { pipes: mirrored(991, 90, 123) },
  'mustang-2018.glb': { pipes: mirrored(985, 50, 97, 127) },
  'audi-quattro-87.glb': { pipes: audiPipes.offsets.map(z => [audiPipes.end, audiPipes.height, z] as const) },
  'vaz2108.glb': { pipes: mirrored(998, 73, 66, 90) },
  'gallardo-police.glb': { pipes: mirrored(978, 90, 156) },
  'gt40.glb': { pipes: mirrored(971, 83, 20) },
  'supra-82.glb': { pipes: [[983, 60, -103.5]] },
  'gaz-24-militia.glb': { pipes: [[966, 72, 67]] },
  'mclaren-f1-gtr.glb': { pipes: mirrored(mclarenTail.pipes.end, mclarenTail.pipes.height, ...mclarenTail.pipes.offsets) },
  // the jet nozzle in the tail: one wide mouth
  'batmobile.glb': { pipes: mirrored(967, 72, 0), size: 1.8 },
  'howler.glb': { pipes: mirrored(howlerStacks.x, howlerStacks.top, howlerStacks.z), up: true },
  'optimus.glb': { pipes: mirrored(optimusStacks.x, optimusStacks.top, optimusStacks.z), up: true },
};
/** The car's exhaust by its model's path (see `exhausts`). */
export const exhaustOf = (path: string) => exhausts[path.slice(path.lastIndexOf('/') + 1)];

/** brighter than white paint in the sun: a lit tube blooms in the game's frame */
export const GLOW = 1.9;
/** The corners' colours as light of their own, day and night. It goes out with the material's colour (a burnt wreck). */
function glowing(material: THREE.MeshPhongMaterial) {
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <emissivemap_fragment>', /* glsl */ `
      #include <emissivemap_fragment>
      totalEmissiveRadiance += diffuseColor.rgb * ${GLOW.toFixed(2)};
      diffuseColor.rgb = vec3(0.0);`);
  };
  material.customProgramCacheKey = () => 'car-glow';
  material.userData.glow = true;
  return material;
}

/**
 * A car's file holds its body and, as meshes of their own, what is not painted with it. Such a
 * mesh's material says by its name how it is finished. `matte`, `bright` and `glow` carry their colours
 * in the corners (scripts/car-rebuild.mjs writes them).
 */
const finishes: Record<string, () => THREE.Material> = {
  glass: () => metalSheen(cityHaze(new THREE.MeshPhongMaterial({
    ...carFinish, color: glassTint, side: THREE.DoubleSide,
  })), 0, 0, glassCoat),
  matte: () => cityHaze(new THREE.MeshPhongMaterial({
    vertexColors: true, shininess: 28, specular: 0x080808, side: THREE.DoubleSide,
  })),
  bright: () => metalSheen(cityHaze(new THREE.MeshPhongMaterial({
    vertexColors: true, shininess: 85, specular: 0x999999, side: THREE.DoubleSide,
  })), 0.44, 0.22, 0.14),
  chrome: () => metalSheen(cityHaze(new THREE.MeshPhongMaterial({
    name: 'chrome', vertexColors: true, shininess: 150, specular: 0xffffff, side: THREE.DoubleSide,
  })), 1, 1),
  glow: () => cityHaze(glowing(new THREE.MeshPhongMaterial({ vertexColors: true, specular: 0, side: THREE.DoubleSide }))),
};

/** The game's material for a mesh of a car's file that is not its body, or nothing for the body. */
export function partFinish(name: string, file?: string) {
  const material = finishes[name]?.();
  if (name === 'glass' && file === 'dodge-hellcat.glb' && material instanceof THREE.MeshPhongMaterial) {
    material.color.set('#1c3547');
    material.specular.set('#657682');
  }
  return material;
}

/** Optimus has just the stacks in bright. Howler shares that mesh with lamps, tanks and trim. */
export function chromeStacks(path: string, fittings: THREE.Object3D[], box: THREE.Box3) {
  const howler = path.endsWith('/howler.glb');
  if (!howler && !path.endsWith('/optimus.glb')) return;
  const mesh = fittings.find(child => child instanceof THREE.Mesh && child.material.name === 'bright');
  if (!(mesh instanceof THREE.Mesh)) return;
  const chrome = mesh.material.clone();
  chrome.name = 'chrome';
  if (!howler) {
    mesh.material = chrome;
    return;
  }

  // Split once on load, in the same thousandths of body length as hauler.ts.
  const geometry: THREE.BufferGeometry = mesh.geometry;
  const index = geometry.index;
  if (!index) return;
  const position = geometry.getAttribute('position');
  const unit = (box.max.x - box.min.x) / 1000;
  const center = box.getCenter(new THREE.Vector3());
  // Follow connected triangles from the outboard bends back to the engine ports.
  const parent = Uint32Array.from({ length: position.count }, (_, i) => i);
  function root(i: number) {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]];
    return i;
  }
  for (let i = 0; i < index.count; i += 3) {
    const a = root(index.getX(i));
    parent[root(index.getX(i + 1))] = a;
    parent[root(index.getX(i + 2))] = a;
  }
  const exhaust = new Set<number>();
  for (let i = 0; i < position.count; i++) {
    const x = (position.getX(i) - box.min.x) / unit;
    const z = Math.abs(position.getZ(i) - center.z) / unit;
    if (x > howlerStacks.x - 25 && x < 600 && z > 85 && z < 140) exhaust.add(root(i));
  }
  const trim: number[] = [], pipes: number[] = [];
  for (let i = 0; i < index.count; i += 3) {
    const a = index.getX(i);
    (exhaust.has(root(a)) ? pipes : trim).push(a, index.getX(i + 1), index.getX(i + 2));
  }
  geometry.setIndex(trim.concat(pipes));
  geometry.clearGroups();
  geometry.addGroup(0, trim.length, 0);
  geometry.addGroup(trim.length, pipes.length, 1);
  mesh.material = [mesh.material, chrome];
}

/**
 * Takes the fittings (what is neither body nor glass) out of a car just loaded: they may stand
 * out past the body, whose size the car is scaled by.
 */
export function takeFittings(model: THREE.Object3D) {
  const fittings = model.children.filter(child => child instanceof THREE.Mesh && isFitting(child));
  model.remove(...fittings);
  return fittings;
}
