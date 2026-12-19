import type { Color, Object3D } from 'three';

/** Only the finish exposed by the model is editable. Keep the original shade
 * even when a painted preview is cached and selected again. `decals` is the
 * body shader's uDecals: 1 puts the makers' stripes on, 0 leaves plain paint.
 * `tones`: the beasts' second main colour (underside and panels) and their stripes, each one Color
 * shared by every material of that paint. */
export type GaragePaint = { stock: string; color: Color; decals: { value: number }; insignia?: Insignia; tones?: Tones; fixed?: boolean };
/** National markings a model can wear (the fighter's; `army`: the tank's, its army's not its air force's):
 * which is on, and putting one on or none. */
export type Insignia = { key?: string; set(key?: string): void; army?: boolean };
export type Tone = { stock: string; color: Color };
export type Tones = { under: Tone; stripe: Tone };
export const TONES = ['under', 'stripe'] as const;
export type ToneKey = (typeof TONES)[number];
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

/** A beast's three paints: the hull, the underside and panels, the stripes. */
export function registerBeastPaint(model: Object3D, hull: Color, under: Color, stripe: Color) {
  const tone = (color: Color): Tone => ({ stock: '#' + color.getHexString(), color });
  finishes.set(model, { stock: '#' + hull.getHexString(), color: hull, decals: decalSwitch(hull), tones: { under: tone(under), stripe: tone(stripe) } });
}

/** A model whose colours are its own (the battle tank's, in its sculpture): only its markings change. */
export function registerMarkings(model: Object3D, insignia: Insignia, color: Color) {
  finishes.set(model, { stock: '#' + color.getHexString(), color, decals: decalSwitch(color), insignia, fixed: true });
}

export function garagePaint(model: Object3D) {
  return finishes.get(model);
}

/** Where a tone of `carId` is saved: beside the body's colour, under its own key. */
export const toneId = (carId: string, tone: ToneKey) => `${carId}/${tone}`;
