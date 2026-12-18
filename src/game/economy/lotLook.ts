/** How a showroom shows a car it sells: a body colour of its own and, where the car has
 *  makers' stripes that come off, with them or without. Fixed by the lot and the car, so every
 *  visit and every player sees the same; the shape of the rims and the stripes stay the car's. */
export type LotLook = { color: string; decals: boolean };

/** Colours cars are sold in: plain, a few bright, nothing a garage would not paint. */
const COLORS = [
  '#f2f1ec', '#1b1d20', '#8e959b', '#c9ccce', '#b3261e', '#7a1d23', '#1f4e8c', '#14305a',
  '#2f6b4f', '#1e3b2c', '#e0b23a', '#e86a1c', '#5aa6c9', '#6b4a8c', '#a68a64', '#3d4a52',
];

export function lotLook(lotId: string, carId: string): LotLook {
  let h = 2166136261;
  for (const c of lotId + '|' + carId) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  h >>>= 0;
  return { color: COLORS[h % COLORS.length], decals: ((h >>> 8) & 1) === 1 };
}
