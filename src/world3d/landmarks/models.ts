import * as THREE from 'three';
import { simpleLit, type SimpleLitUniforms } from '../map/simpleLit.ts';
import { SHADOW_LAYER } from '../map/sunShadow.ts';
import { buildEiffelTower, EIFFEL_PALETTE } from './eiffelTower.ts';
import { buildOstankinoTower, OSTANKINO_PALETTE } from './ostankinoTower.ts';

// The landmarks' models by id (registry: where they stand). Each builds its three LODs when
// asked, one at a time (a host spreads them over frames), one mesh per material (a handful of
// draws), all with the props' own material (simpleLit) without variants: one shader program
// for every landmark, the city's light, fog and sun shadows.

type ModelSource = {
  build: (detail: 0 | 1 | 2) => Map<string, THREE.BufferGeometry>;
  palette: Record<string, string>;
};

export const LANDMARK_MODELS: Record<string, ModelSource> = {
  eiffel_tower: { build: buildEiffelTower, palette: EIFFEL_PALETTE },
  ostankino_tower: { build: buildOstankinoTower, palette: OSTANKINO_PALETTE },
};

export type LandmarkModel = {
  /** LOD0, LOD1, LOD2 as they are built (null: not yet) */
  lods: (THREE.Group | null)[];
  /** triangles per LOD built */
  triangles: (number | null)[];
  /** builds one LOD (again: the one it has) */
  build: (detail: 0 | 1 | 2) => THREE.Group;
  dispose: () => void;
};

/** A landmark's model, no LOD built yet; null for an id with no model. */
export function createLandmarkModel(id: string, uniforms: SimpleLitUniforms): LandmarkModel | null {
  const source = LANDMARK_MODELS[id];
  if (!source) return null;
  const materials = new Map<string, THREE.Material>();
  const material = (key: string) => {
    let found = materials.get(key);
    if (!found) materials.set(key, found = simpleLit(source.palette[key] ?? '#ff00ff', uniforms));
    return found;
  };
  const geometries: THREE.BufferGeometry[] = [];
  const model: LandmarkModel = {
    lods: [null, null, null],
    triangles: [null, null, null],
    build(detail) {
      const built = model.lods[detail];
      if (built) return built;
      const group = new THREE.Group();
      group.name = `${id}:lod${detail}`;
      let count = 0;
      for (const [key, geometry] of source.build(detail)) {
        const mesh = new THREE.Mesh(geometry, material(key));
        mesh.name = `${id}:${key}`;
        mesh.matrixAutoUpdate = false;
        // the near and middle models cast the sun's shadow (the far one is past the shadow map)
        if (detail < 2) mesh.layers.enable(SHADOW_LAYER);
        group.add(mesh);
        geometries.push(geometry);
        count += geometry.getAttribute('position').count / 3;
      }
      model.lods[detail] = group;
      model.triangles[detail] = count;
      return group;
    },
    dispose() {
      for (const g of geometries) g.dispose();
      for (const m of materials.values()) m.dispose();
    },
  };
  return model;
}
