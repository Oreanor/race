import type { Color, Object3D } from 'three';

/** Only the finish exposed by the model is editable. Keep the original shade
 * even when a painted preview is cached and selected again. `decals` is the
 * body shader's uDecals: 1 puts the makers' stripes on, 0 leaves plain paint. */
export type GaragePaint = { stock: string; color: Color; decals: { value: number }; insignia?: Insignia };
/** National markings a model can wear (the fighter's): which is on, and putting one on or none. */
export type Insignia = { key?: string; set(key?: string): void };
const finishes = new WeakMap<Object3D, GaragePaint>();
const switches = new WeakMap<Color, { value: number }>();

/** One switch per paint colour, shared by every body material of a model copy. */
export function decalSwitch(color: Color) {
  let decals = switches.get(color);
  if (!decals) switches.set(color, decals = { value: 0 });
  return decals;
}

export function registerPaint(model: Object3D, color: Color, insignia?: Insignia) {
  finishes.set(model, { stock: '#' + color.getHexString(), color, decals: decalSwitch(color), insignia });
}

export function garagePaint(model: Object3D) {
  return finishes.get(model);
}
