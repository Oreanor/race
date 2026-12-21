import { t } from '../../i18n/index.ts';
import { FIGHTER_ID } from '../Fighter.ts';
import { BATTLE_TANK_ID, DINO_ID, DRAGON_ID, HUNTER_ID, MECH_ID, TANK_ID, WORM_ID } from '../mech/MechSpec.ts';
import { SAUCER_ID } from '../Saucer.ts';
import { LIZARD_ID, SPIDER_ID } from '../Spider.ts';
import { POLICE_IDS } from '../tuning.ts';

/** What a unit is, for its name: a mech, a tank, a jet… */
export function unitKind(carId: string) {
  if (carId === MECH_ID) return 'mech';
  if (carId === TANK_ID || carId === BATTLE_TANK_ID) return 'tank';
  if (carId === FIGHTER_ID) return 'jet';
  if (carId === HUNTER_ID) return 'hunter';
  if (carId === SAUCER_ID) return 'saucer';
  if (carId === SPIDER_ID) return 'spider';
  if (carId === LIZARD_ID) return 'lizard';
  if (carId === DINO_ID) return 'dino';
  if (carId === DRAGON_ID) return 'dragon';
  if (carId === WORM_ID) return 'worm';
  if (POLICE_IDS.has(carId)) return 'police';
  return 'car';
}

/**
 * Names by kind, numbered in the order first seen: Mech 1, Tank 1, Mech 2. A unit keeps
 * its name for life (one that falls does not renumber the rest); a new one gets the next.
 */
export class UnitNames {
  private numbers = new Map<string, { kind: ReturnType<typeof unitKind>; n: number }>();
  private counts = new Map<string, number>();

  name(id: string, carId: string) {
    let number = this.numbers.get(id);
    if (!number) {
      const kind = unitKind(carId);
      const n = (this.counts.get(kind) ?? 0) + 1;
      this.counts.set(kind, n);
      number = { kind, n };
      this.numbers.set(id, number);
    }
    return t(`unit.${number.kind}`, { n: number.n });
  }
}
