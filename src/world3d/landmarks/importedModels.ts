import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { asset } from '../../config/basePath.ts';
import { ATLAS } from '../map/buildingAtlas.ts';
import { simpleLit, type SimpleLitUniforms } from '../map/simpleLit.ts';
import { SHADOW_LAYER } from '../map/sunShadow.ts';
import type { Landmark } from './registry.ts';

const FILES: Readonly<Record<string, string>> = {
  colosseum: 'coliseum.glb',
  statue_of_liberty: 'liberty.glb',
  sagrada_familia: 'sagradafamilia.glb',
  great_sphinx: 'sphynx2.glb',
};

function pedestal(stone: THREE.Material) {
  // The GLB starts at 39.5 m, above the granite shaft. Fort Wood is supplied by the tiles.
  const tiers = [
    [40, 4, 10], [26, 6, 14], [24, 3, 20],
    [16, 3, 23], [13.5, 10, 26], [14.5, 1, 36], [16, 2.5, 37],
  ];
  const blocks = tiers.map(([width, height, base]) =>
    new THREE.BoxGeometry(width, height, width).translate(0, base + height / 2, 0));
  const geometry = mergeGeometries(blocks);
  blocks.forEach((block) => block.dispose());
  return new THREE.Mesh(geometry, stone);
}

function colourLiberty(geometry: THREE.BufferGeometry) {
  const position = geometry.getAttribute('position');
  const index = geometry.getIndex()!;
  const regions: number[][] = [[], [], []];
  for (let i = 0; i < index.count; i += 3) {
    const a = index.getX(i), b = index.getX(i + 1), c = index.getX(i + 2);
    const y = (position.getY(a) + position.getY(b) + position.getY(c)) / 3;
    // The scan includes a low plinth. The only geometry at the top is the flame.
    regions[y < 47 ? 0 : y > 90.5 ? 2 : 1].push(a, b, c);
  }
  geometry.clearGroups();
  let start = 0;
  for (const [material, indices] of regions.entries()) {
    geometry.addGroup(start, indices.length, material);
    start += indices.length;
  }
  geometry.setIndex(regions.flat());
}

export function loadImportedLandmark(landmark: Landmark, world: SimpleLitUniforms) {
  const file = FILES[landmark.id];
  if (!file) return null;

  return new GLTFLoader().loadAsync(asset(`/models/landmarks/${file}`)).then(({ scene }) => {
    scene.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(scene);
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const [width, height, depth] = landmark.dimensionsMeters;
    const liberty = landmark.id === 'statue_of_liberty';
    const sphinx = landmark.id === 'great_sphinx';
    const base = liberty ? 39.5 : 0;
    const scale = liberty ? (height - base) / size.y : 0;
    const fit = new THREE.Matrix4().makeScale(scale || width / size.x, scale || height / size.y, scale || depth / size.z)
      .multiply(new THREE.Matrix4().makeTranslation(-center.x, -box.min.y, -center.z));
    fit.elements[13] += base;

    const group = new THREE.Group();
    group.name = landmark.id;
    const geometries = new Set<THREE.BufferGeometry>();
    const materials = new Set<THREE.Material>();
    const textures = new Set<THREE.Texture>();
    const images = new Set<ImageBitmap>();
    let triangles = 0;
    const add = (mesh: THREE.Mesh) => {
      mesh.layers.enable(SHADOW_LAYER);
      geometries.add(mesh.geometry);
      triangles += (mesh.geometry.getIndex()?.count ?? mesh.geometry.getAttribute('position').count) / 3;
      group.add(mesh);
    };
    const stone = liberty ? simpleLit('#b9a489', world, { surface: { m: ATLAS.stone, strength: 0.42 } }) : null;
    const libertyPalette = stone && [
      stone,
      simpleLit('#6eaa93', world, { surface: { m: ATLAS.metal, tile: 4, strength: 0.2 } }),
      simpleLit('#c99b47', world, { shiny: true }),
    ];
    libertyPalette?.forEach((material) => materials.add(material));
    if (stone) add(pedestal(stone));

    scene.traverse((node) => {
      if (!(node instanceof THREE.Mesh)) return;
      const original = node.material as THREE.MeshStandardMaterial;
      materials.add(original);
      for (const value of Object.values(original)) {
        if (!(value instanceof THREE.Texture)) continue;
        textures.add(value);
        if (typeof ImageBitmap !== 'undefined' && value.image instanceof ImageBitmap) images.add(value.image);
      }

      const geometry = node.geometry as THREE.BufferGeometry;
      geometry.applyMatrix4(fit.clone().multiply(node.matrixWorld));
      if (libertyPalette) {
        colourLiberty(geometry);
        add(new THREE.Mesh(geometry, libertyPalette));
        return;
      }
      const material = sphinx
        ? simpleLit('#c7a375', world, { surface: { m: ATLAS.stone, tile: 3.5, strength: 0.52 } })
        : simpleLit(original.color, world, { map: original.map ?? undefined, side: original.side });
      materials.add(material);
      add(new THREE.Mesh(geometry, material));
    });

    return {
      group,
      triangles,
      dispose() {
        geometries.forEach((geometry) => geometry.dispose());
        materials.forEach((material) => material.dispose());
        textures.forEach((texture) => texture.dispose());
        images.forEach((image) => image.close());
      },
    };
  });
}
