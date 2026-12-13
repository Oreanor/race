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
  pyramid_khufu: 'pyramid.glb',
  pyramid_khafre: 'pyramid.glb',
  pyramid_menkaure: 'pyramid.glb',
  christ_the_redeemer: 'christ_redeemer.glb',
  the_motherland_calls: 'motherland.glb',
};

/**
 * Statues painted by height as on the reference pictures (docs/Low-Poly …png): each triangle takes the colour its
 * middle picks, in the fitted model (metres over the ground). `footing`: the lowest slab carried this far down
 * into the hill, so a slope shows no gap under it.
 */
type Painted = {
  colours: (world: SimpleLitUniforms) => THREE.Material[];
  pick: (y: number) => number;
  footing: { depth: number; width: number; length: number; sides: number; material: number };
};

const PAINTED: Readonly<Record<string, Painted>> = {
  // Corcovado: a light stone slab, a brown block pedestal, a light cap; the soapstone figure a pale cream
  christ_the_redeemer: {
    colours: (world) => [
      simpleLit('#ddd2bb', world, { surface: { m: ATLAS.stone, tile: 1.6, strength: 0.35 } }),
      simpleLit('#7b5d47', world, { surface: { m: ATLAS.stone, tile: 2.2, strength: 0.6 } }),
      simpleLit('#e3d6b8', world, { surface: { m: ATLAS.concrete, tile: 3, strength: 0.18 } }),
    ],
    // the model's slab rises to 1.71 m, the block to 8.65 m, its cap to 9.65 m
    pick: (y) => y < 1.72 ? 0 : y < 8.64 ? 1 : 2,
    footing: { depth: 8, width: 12.6, length: 12.3, sides: 8, material: 0 },
  },
  // Mamayev Kurgan: concrete all over, the two-step plinth a paler stone, the steel sword a cooler grey
  the_motherland_calls: {
    colours: (world) => [
      simpleLit('#d3c9b0', world, { surface: { m: ATLAS.stone, tile: 2.4, strength: 0.4 } }),
      simpleLit('#c9bc9c', world, { surface: { m: ATLAS.concrete, tile: 4, strength: 0.3 } }),
      simpleLit('#b4aea6', world, { shiny: true, surface: { m: ATLAS.metal, tile: 4, strength: 0.15 } }),
    ],
    // the plinth's top at 3.4 m; over the fist (60.3 m) only the cross-guard and the blade
    pick: (y) => y < 3.42 ? 0 : y > 60.3 ? 2 : 1,
    footing: { depth: 3, width: 24.3, length: 24.7, sides: 4, material: 0 },
  },
};

/** The triangles regrouped by the material `pick` gives each one's middle. */
function paint(geometry: THREE.BufferGeometry, pick: Painted['pick'], count: number) {
  const position = geometry.getAttribute('position');
  const index = geometry.getIndex()!;
  const regions: number[][] = Array.from({ length: count }, () => []);
  for (let i = 0; i < index.count; i += 3) {
    const a = index.getX(i), b = index.getX(i + 1), c = index.getX(i + 2);
    regions[pick((position.getY(a) + position.getY(b) + position.getY(c)) / 3)].push(a, b, c);
  }
  geometry.clearGroups();
  let start = 0;
  for (const [material, indices] of regions.entries()) {
    geometry.addGroup(start, indices.length, material);
    start += indices.length;
  }
  geometry.setIndex(regions.flat());
}

/** The lowest slab's sides carried down into the ground: an open prism, flats to the axes, inside the slab. */
function footing({ depth, width, length, sides }: Painted['footing']) {
  const apothem = Math.cos(Math.PI / sides);
  return new THREE.CylinderGeometry(1, 1, depth, sides, 1, true, Math.PI / sides)
    .scale(width / 2 / apothem, 1, length / 2 / apothem)
    .translate(0, 0.05 - depth / 2, 0);
}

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
    const sink = landmark.sink ?? 0;
    const [visibleWidth, visibleHeight, visibleDepth] = landmark.dimensionsMeters;
    // a sunk taper is grown so its cut at the ground keeps the given size
    const grow = (visibleHeight + sink) / visibleHeight;
    const [width, height, depth] = [visibleWidth * grow, visibleHeight + sink, visibleDepth * grow];
    const liberty = landmark.id === 'statue_of_liberty';
    const sandstone = landmark.id === 'great_sphinx' || landmark.id.startsWith('pyramid_');
    const base = liberty ? 39.5 : -sink;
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
    const painted = PAINTED[landmark.id];
    const palette = painted?.colours(world);
    palette?.forEach((material) => materials.add(material));
    if (painted && palette) add(new THREE.Mesh(footing(painted.footing), palette[painted.footing.material]));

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
      if (painted && palette) {
        paint(geometry, painted.pick, palette.length);
        add(new THREE.Mesh(geometry, palette));
        return;
      }
      // tall facades are seen at a slant: without it their texture smears along the height
      if (original.map) original.map.anisotropy = 8;
      const material = sandstone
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
