import * as THREE from 'three';
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

// Faceted armour for the beasts (lizard, dinosaur): flat faces and hard creases instead
// of rounded, bevelled boxes.

/**
 * An armour block with an octagonal section and chamfered ends. `back` and `front` taper
 * the section toward either end; `steps` adds lengthwise rings for later reshaping.
 */
export function facet(w: number, h: number, d: number, chamfer: number, back = 1, front = 1, steps = 1) {
  const edge = Math.min(chamfer * 0.55, d * 0.18, w * 0.2, h * 0.2);
  const x = w / 2 - edge, y = h / 2 - edge;
  const k = Math.min(chamfer, x * 0.6, y * 0.6);
  const shape = new THREE.Shape();
  shape.moveTo(-x + k, -y);
  shape.lineTo(x - k, -y); shape.lineTo(x, -y + k); shape.lineTo(x, y - k); shape.lineTo(x - k, y);
  shape.lineTo(-x + k, y); shape.lineTo(-x, y - k); shape.lineTo(-x, -y + k);
  shape.closePath();
  const depth = Math.max(0.01, d - 2 * edge);
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth, steps, bevelEnabled: edge > 0.005, bevelThickness: edge, bevelSize: edge, bevelSegments: 1, curveSegments: 1,
  });
  geometry.translate(0, 0, -depth / 2);
  if (back !== 1 || front !== 1) {
    const position = geometry.getAttribute('position');
    for (let i = 0; i < position.count; i++) {
      const t = THREE.MathUtils.clamp(position.getZ(i) / d + 0.5, 0, 1);
      const f = back + (front - back) * t;
      position.setXY(i, position.getX(i) * f, position.getY(i) * f);
    }
  }
  return toCreasedNormals(geometry, Math.PI / 7);
}

/** How much of a wedge's size is left at `t` (0 back … 1 front): full up to `hold`, then down to `front`. */
export const wedgeTaper = (t: number, hold: number, front: number) =>
  t <= hold ? 1 : 1 + (front - 1) * Math.min(1, (t - hold) / (1 - hold));

/**
 * A head's block: level on top over the brain case, then sloping down to the nose, its
 * underside level throughout; the sides stay upright through the cheeks before closing in.
 */
export function wedge(w: number, h: number, d: number, chamfer: number,
  frontWidth: number, frontHeight: number, holdWidth: number, holdTop: number) {
  const geometry = facet(w, h, d, chamfer, 1, 1, 20);
  const position = geometry.getAttribute('position');
  for (let i = 0; i < position.count; i++) {
    const t = THREE.MathUtils.clamp(position.getZ(i) / d + 0.5, 0, 1);
    position.setX(i, position.getX(i) * wedgeTaper(t, holdWidth, frontWidth));
    position.setY(i, -h / 2 + (position.getY(i) + h / 2) * wedgeTaper(t, holdTop, frontHeight));
  }
  // the bend between the level crown and the slope stays a crease
  return toCreasedNormals(geometry.deleteAttribute('normal'), 0.18);
}

/** An eight-sided drum along z: the dark joint rings between the plates. */
export const drum = (radius: number, length: number) =>
  toCreasedNormals(new THREE.CylinderGeometry(radius, radius, length, 8).rotateX(Math.PI / 2).rotateZ(Math.PI / 8), Math.PI / 7);

/** An eight-sided drum across x: hips, knees, shoulders. */
export const axleDrum = (radius: number, length: number) =>
  toCreasedNormals(new THREE.CylinderGeometry(radius, radius, length, 8).rotateZ(Math.PI / 2).rotateX(Math.PI / 8), Math.PI / 7);
