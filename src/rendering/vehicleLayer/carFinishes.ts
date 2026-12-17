import * as THREE from 'three';
import { cityHaze } from '../cityHaze.ts';
import { metalSheen } from '../metalSheen.ts';
import { isFitting } from './carFittings.ts';
import { carFinish, glassCoat, glassTint } from './carGlass.ts';

/** The Diaboro's exhausts, in thousandths of its length: where the pipes end, how high and how far out each is. */
export const diaboroPipes = { end: 1026, height: 60, offsets: [64, 93, 122, 151] };
/** The Howler's stacks behind its cab, in thousandths of its length: how far back, how far out, how high their mouths are. */
export const howlerStacks = { x: 433, z: 104, top: 313 };

/** brighter than white paint in the sun: a lit tube blooms in the game's frame */
const GLOW = 1.9;
/** The corners' colours as light of their own, day and night. It goes out with the material's colour (a burnt wreck). */
function glowing(material: THREE.MeshPhongMaterial) {
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <emissivemap_fragment>', /* glsl */ `
      #include <emissivemap_fragment>
      totalEmissiveRadiance += diffuseColor.rgb * ${GLOW.toFixed(2)};
      diffuseColor.rgb = vec3(0.0);`);
  };
  material.customProgramCacheKey = () => 'car-glow';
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
  glow: () => cityHaze(glowing(new THREE.MeshPhongMaterial({ vertexColors: true, specular: 0, side: THREE.DoubleSide }))),
};

/** The game's material for a mesh of a car's file that is not its body, or nothing for the body. */
export const partFinish = (name: string) => finishes[name]?.();

/**
 * Takes the fittings (what is neither body nor glass) out of a car just loaded: they may stand
 * out past the body, whose size the car is scaled by.
 */
export function takeFittings(model: THREE.Object3D) {
  const fittings = model.children.filter(child => child instanceof THREE.Mesh && isFitting(child));
  model.remove(...fittings);
  return fittings;
}
