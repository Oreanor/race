import { cars } from '../../config/vehicle.config.ts';
import { CityPatrol, cityDamage, type CityThreat, type CityWorld } from '../traffic/CityPatrol.ts';
import { createTrafficBot, type TrafficRoadNetwork } from '../TrafficBots.ts';
import { offsetPosition, type Position } from '../VehicleController.ts';
import { metersBetween } from '../meters.ts';
import { DINO_ID, DRAGON_ID, DRAGON_PORTAL_HEIGHT, MECH_ID, TANK_ID } from '../mech/MechSpec.ts';
import { LIZARD_ID, SPIDER_ID } from '../Spider.ts';

/** Pay for beating the mechs or the tank of a "future" mission. */
export const FUTURE_PRIZE = 16_000;
/** Pay for bringing down the dragon. */
export const DRAGON_PRIZE = 40_000;
const VARIANTS = ['ufo', 'dino', 'spiders', 'lizards'] as const;
export type InvasionVariant = typeof VARIANTS[number];
export const invasionVariant = (number: number) => VARIANTS[(Math.max(1, number) - 1) % VARIANTS.length];
export type FutureVariant = 'mechs' | 'tank';
export const futureVariant = (number: number): FutureVariant => number % 2 === 0 ? 'tank' : 'mechs';
export type GroundEncounter = Exclude<InvasionVariant, 'ufo'> | FutureVariant | 'dragon';
const ENCOUNTERS: Record<GroundEncounter, { carId: string; count: number }> = {
  dino: { carId: DINO_ID, count: 1 },
  spiders: { carId: SPIDER_ID, count: 10 },
  lizards: { carId: LIZARD_ID, count: 10 },
  mechs: { carId: MECH_ID, count: 3 },
  tank: { carId: TANK_ID, count: 1 },
  dragon: { carId: DRAGON_ID, count: 1 },
};

export class RaiderInvasion {
  readonly units;
  endedAt: number | null = null;

  readonly rewardCarId: string;
  readonly missionKind: 'invasion' | 'future' | 'dragon';

  constructor(readonly variant: GroundEncounter, origin: Position, heading: number, altitude: number,
    network: TrafficRoadNetwork, world: CityWorld, seed: number) {
    const { carId, count } = ENCOUNTERS[variant];
    this.rewardCarId = carId;
    this.missionKind = variant === 'dragon' ? 'dragon' : variant === 'mechs' || variant === 'tank' ? 'future' : 'invasion';
    // the dragon comes down close by: you watch it fall
    const range = variant === 'dragon' ? { min: 380, max: 560 } : this.missionKind === 'future' ? { min: 180, max: 370 } : { min: 360, max: 850 };
    const car = cars.find(entry => entry.id === carId)!;
    const taken = new Set<string>();
    this.units = Array.from({ length: count }, (_, index) => {
      const bot = createTrafficBot(`${this.missionKind}-raider-${index + 1}`, car.name, car, network, origin, heading, taken, 'explore',
        seed + index * 7919, range);
      if (metersBetween(origin, bot.position) < range.min * 0.8 || world.ground(bot.position, altitude) == null
        || world.roof(bot.position) != null) {
        // Even with few loaded road nodes, keep the wave spread out and off the player's spawn.
        for (let attempt = 0; attempt < 12; attempt++) {
          const angle = heading + (index + attempt * 0.618) * Math.PI * 2 / 10;
          const distance = range.min + index % 4 * 60 + attempt * 16;
          const p = offsetPosition(origin, Math.sin(angle) * distance, Math.cos(angle) * distance);
          bot.position = bot.controller.position = p;
          bot.heading = bot.controller.heading = angle + Math.PI;
          bot.route = [];
          if (world.ground(p, altitude) != null && world.roof(p) == null) break;
        }
      }
      const base = world.ground(bot.position, altitude) ?? altitude;
      const drop = variant === 'dragon' ? { start: performance.now(), height: DRAGON_PORTAL_HEIGHT } : undefined;
      return { bot, patrol: new CityPatrol(bot, Math.max(base, world.roof(bot.position) ?? base), true, drop) };
    });
  }

  attacked(id: string, now: number) {
    this.units.find(unit => unit.bot.id === id)?.patrol.attackedBy('player', now);
  }

  step(dt: number, now: number, network: TrafficRoadNetwork, world: CityWorld, player: CityThreat,
    civilians: readonly CityThreat[], alive: (id: string) => boolean) {
    return this.units.flatMap(({ bot, patrol }) => {
      if (!alive(bot.id)) return [];
      const action = patrol.step(dt, now, network, world, [], id => id === player.id ? player : undefined, civilians);
      return [{ ...action, damage: cityDamage(bot.car.id, patrol.pose.shot?.kind) }];
    });
  }
}
