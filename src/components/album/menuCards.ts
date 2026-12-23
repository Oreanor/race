import { loadCar, disposeObject } from '@/rendering/vehicleLayer/carModel.ts';
import type { Car } from '@/config/vehicle.config.ts';
import { inLanes } from './lanes.ts';
import { savedSticker } from './stickerCache.ts';
import { closeStudio, sticker } from './stickerShots.ts';

/** The order cards are wanted in: the chosen one, then its neighbours both ways, outwards. */
export function cardsOutwards<T>(cards: readonly T[], chosen: number): T[] {
  const n = cards.length;
  const at = Math.max(0, chosen);
  const order = new Set<T>();
  for (let step = 0; step <= n >> 1; step++) {
    for (const i of [at + step, at - step]) if (n) order.add(cards[((i % n) + n) % n]);
  }
  return [...order];
}

/**
 * All the menu needs, and nothing of the city: the picture of every card in it, and the model its
 * 3D view opens with. The whole garage, so that leafing through it never waits; the showrooms',
 * the traffic's and the services' vehicles come later, over the landing map.
 */
export async function prepareMenuCards(cards: readonly Car[], chosen: number, owned: (car: Car) => boolean, onShare: (share: number) => void) {
  const queue = cardsOutwards(cards, chosen);
  const total = queue.length;
  let done = 0;
  const prepare = async (car: Car) => {
    try {
      // a missing picture is taken now: it loads the same model
      if (!await savedSticker(car.id, owned(car))) await sticker(car, owned(car));
      disposeObject(await loadCar(car));
    } catch (error) {
      console.warn('Menu card', car.id, error); // the card asks again when it is turned up
    }
    onShare(++done / total);
  };
  await inLanes(queue, prepare);
  closeStudio();
}
