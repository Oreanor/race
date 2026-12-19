import { loadCarPaint } from '../../game/save.ts';
import { TONES, toneId, type GaragePaint } from './garagePaint.ts';

/** The tones as saved for `carId`, or their own (`stock`: as built, whatever is saved). */
export function setTones(paint: GaragePaint, carId: string, stock = false) {
  if (!paint.tones) return;
  for (const key of TONES) {
    const tone = paint.tones[key];
    tone.color.set((stock ? undefined : loadCarPaint(toneId(carId, key))) ?? tone.stock);
  }
}
