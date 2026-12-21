import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { SkinId } from '../buildings/skins.ts';
import { LAMP_ARM } from '../tiles/vegetationTile.ts';
import { RAIL_CATENARY_HEIGHT, RAIL_CONTACT_HEIGHT, RAIL_MAST_HEIGHT, RAIL_MAST_OFFSET } from '../tiles/roadStyle.ts';
import { FenceShape } from './fenceModels.ts';

// All lights share the worker's pool centre, the beam apex and the distance fade.
export const LAMP_HEAD = [LAMP_ARM, 6.86, 0] as const;

/** Paint for the adjacent street furniture. Only the shared material changes. */
export const STREET_PAINT: Record<SkinId, { bin: string; shelter: string; railMast: string }> = {
  original:   { bin: '#3f5a48', shelter: '#59626b', railMast: '#6d7378' },
  modern:     { bin: '#56635f', shelter: '#747d80', railMast: '#858e93' },
  futuristic: { bin: '#628897', shelter: '#c4d9e3', railMast: '#99b1c2' },
  victorian:  { bin: '#30463d', shelter: '#354b46', railMast: '#4f5956' },
  mixed:      { bin: '#465b54', shelter: '#536668', railMast: '#667376' },
  southern:   { bin: '#405c57', shelter: '#46716a', railMast: '#716355' },
};

/** Slim triangular stock for brackets, ends buried in the pieces they join. */
function strut(x0: number, y0: number, x1: number, y1: number, radius: number) {
  return new THREE.CylinderGeometry(radius, radius, Math.hypot(x1 - x0, y1 - y0), 3, 1, true)
    .rotateZ(Math.atan2(x0 - x1, y1 - y0)).translate((x0 + x1) / 2, (y0 + y1) / 2, 0);
}

/** The cantilever is open between the messenger and the contact wire. */
export function railMastGeometry() {
  const x = RAIL_MAST_OFFSET, y = RAIL_CATENARY_HEIGHT;
  const upright = new FenceShape().box(-0.09, 0.09, -0.28, RAIL_MAST_HEIGHT, -0.08, 0.08, [0, 2])
    .plate([[x - 0.024, RAIL_CONTACT_HEIGHT], [x + 0.024, RAIL_CONTACT_HEIGHT], [x + 0.024, y], [x - 0.024, y]], 0)
    .done();
  const arms = [strut(0, y, x + 0.18, y, 0.065), strut(0, y - 1.06, x - 0.36, y, 0.052)];
  for (const arm of arms) arm.deleteAttribute('uv');
  return mergeGeometries([upright, ...arms])!;
}

/** One indexed shape per skin. Linear paint and emission share the old four-byte glow slot. */
export function lampGeometry(skin: SkinId) {
  const parts: THREE.BufferGeometry[] = [];
  function add(g: THREE.BufferGeometry, paint: string, lit = false) {
    g.deleteAttribute('uv');
    // Soften the glass edges and share their corners. Keep the hard creases on metal.
    if (lit) {
      g.deleteAttribute('normal');
      g = mergeVertices(g);
      g.computeVertexNormals();
    }
    const color = new THREE.Color(paint);
    const attr = new THREE.Uint8BufferAttribute(new Uint8Array(g.getAttribute('position').count * 4), 4, true);
    for (let i = 0; i < attr.count; i++) attr.setXYZW(i, color.r, color.g, color.b, lit ? 1 : 0);
    g.setAttribute('aLamp', attr);
    parts.push(g);
  }
  const shaft = (bottom: number, top: number, r0: number, r1: number, paint: string) =>
    add(new THREE.CylinderGeometry(r1, r0, top - bottom, 6, 1, true).translate(0, (top + bottom) / 2, 0), paint);
  const slab = (outline: [number, number][], depth: number, open: number[] = []) =>
    new FenceShape().slab(outline, -depth / 2, depth / 2, open).done();
  const x = LAMP_ARM;
  // The shade and diffuser meet at the rim. Keep only the exposed cap on each.
  function shade(top: number, rim: number, bottom: number, y: number, height: number, stretch: number, metal: string, glass: string) {
    const cover = new THREE.CylinderGeometry(top, rim, height, 6);
    const lens = new THREE.CylinderGeometry(rim, bottom, 2 * (y - LAMP_HEAD[1]), 6);
    for (const piece of [cover, lens]) {
      const hidden = piece === cover ? 2 : 1; // CylinderGeometry groups: wall, top, bottom
      const indices = piece.index!.array;
      piece.setIndex(piece.groups.filter(g => g.materialIndex !== hidden)
        .flatMap(g => Array.from(indices.subarray(g.start, g.start + g.count))));
    }
    add(cover.scale(stretch, 1, 1).translate(x, y + height / 2, 0), metal);
    add(lens.scale(stretch, 1, 1).translate(...LAMP_HEAD), glass, true);
  }
  switch (skin) {
    case 'southern':
      shaft(-0.1, 0.62, 0.17, 0.13, '#594739');
      shaft(0.61, 7.19, 0.12, 0.068, '#39605a');
      add(strut(-0.04, 7.14, x + 0.06, 7.14, 0.073), '#39605a');
      add(strut(0, 6.46, 0.68, 7.14, 0.045), '#a37143');
      shade(0.1, 0.39, 0.18, 6.96, 0.19, 1.12, '#a9693e', '#ffdf9a');
      break;
    case 'original':
      // Galvanised swan neck and an oval enamel reflector.
      shaft(-0.1, 0.48, 0.18, 0.12, '#646e72');
      shaft(0.47, 6.58, 0.12, 0.068, '#9ba4a7');
      add(slab([[-0.06, 6.58], [0.05, 6.46], [1.32, 6.97], [1.21, 7.01]], 0.105, [0, 2]), '#899398');
      shade(0.11, 0.2, 0.115, 6.92, 0.14, 1.95, '#586369', '#ffe4b2');
      break;
    case 'modern':
      // Square graphite shaft, upswept arm, flush LED diffuser.
      add(slab([[-0.105, -0.08], [0.105, -0.08], [0.062, 6.73], [-0.062, 6.77]], 0.155, [0]), '#56636b');
      add(slab([[-0.12, -0.1], [0.12, -0.1], [0.12, 0.46], [-0.12, 0.46]], 0.2, [0]), '#374349');
      add(slab([[-0.062, 6.76], [0.06, 6.6], [1.02, 6.9], [0.97, 7.02]], 0.15, [0, 2]), '#53616a');
      add(slab([[0.89, 6.9], [1.88, 6.9], [1.95, 6.98], [0.89, 7.04]], 0.34), '#3a464d');
      add(new FenceShape().box(x - 0.39, x + 0.39, 6.82, 6.905, -0.13, 0.13, [2]).done(), '#f3f5ff', true);
      break;
    case 'futuristic':
      // A split, swept fin with a cyan spine and a luminous leading edge.
      add(slab([[-0.2, -0.1], [0.13, -0.1], [0.06, 1.08], [-0.16, 1.31]], 0.32, [0]), '#536b7d');
      add(slab([[-0.16, 1.2], [0.02, 0.83], [0.42, 6.13], [0.21, 6.46]], 0.21, [0, 2]), '#cee2eb');
      add(slab([[0.02, 0.87], [0.065, 0.94], [0.49, 6.16], [0.41, 6.13]], 0.15, [0, 2]), '#66cce9', true);
      add(slab([[0.21, 6.45], [0.41, 6.07], [1.98, 7.05], [1.54, 7.05]], 0.24), '#e4f2f8');
      add(slab([[0.86, 6.39], [1.05, 6.39], [1.98, 7.05], [1.65, 6.88]], 0.28), '#84f1ff', true);
      break;
    case 'victorian': {
      // Cast iron, braced arm, a four-pane pendant with a pitched copper cap.
      const iron = '#2c3b39';
      shaft(-0.1, 0.83, 0.205, 0.115, iron);
      shaft(0.82, 7.4, 0.118, 0.069, '#384845');
      add(strut(-0.055, 7.35, x + 0.045, 7.35, 0.072), iron);
      add(strut(0, 6.42, 0.92, 7.36, 0.046), iron);
      add(slab([[x - 0.14, 6.59], [x + 0.14, 6.59], [x + 0.225, 7.1], [x - 0.225, 7.1]], 0.34, [0, 2]), '#ffcb81', true);
      add(new FenceShape().box(x - 0.016, x + 0.016, 6.59, 7.1, -0.176, 0.176, [0, 1, 2, 3]).done(), iron);
      add(new THREE.CylinderGeometry(0.134, 0.15, 0.087, 5, 1, true).translate(0, 0.83, 0), '#987745');
      add(new FenceShape().pyramid(x - 0.31, x + 0.31, -0.26, 0.26, 7.1, 7.34)
        .pyramid(x - 0.17, x + 0.17, -0.18, 0.18, 6.59, 6.46).done(), '#51665a');
      break;
    }
    case 'mixed':
      // Contemporary pendant on a traditional bracket, warm spun bronze shade.
      shaft(-0.1, 7.23, 0.135, 0.065, '#48565a');
      add(slab([[-0.06, 7.22], [0.05, 7.05], [x + 0.06, 7.16], [x + 0.06, 7.24]], 0.11), '#48565a');
      add(strut(0, 6.61, 0.77, 7.14, 0.04), '#926d54');
      shade(0.095, 0.33, 0.14, 6.95, 0.23, 1, '#93694e', '#ffdfab');
      break;
  }
  const shape = mergeVertices(mergeGeometries(parts)!);
  // One conservative envelope for every style, including the Victorian bracket.
  // Switching styles never needs to scan the tile's instance matrices again.
  shape.boundingSphere = new THREE.Sphere(new THREE.Vector3(0.55, 3.6, 0), 4.1);
  return shape;
}
