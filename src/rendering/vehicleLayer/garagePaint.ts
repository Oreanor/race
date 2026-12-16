import type { Color, Object3D } from 'three';

/** Only the finish exposed by the model is editable. Keep the original shade
 * even when a painted preview is cached and selected again. */
export type GaragePaint = { stock: string; color: Color };
const finishes = new WeakMap<Object3D, GaragePaint>();

export function registerPaint(model: Object3D, color: Color) {
  finishes.set(model, { stock: '#' + color.getHexString(), color });
}

export function garagePaint(model: Object3D) {
  return finishes.get(model);
}
