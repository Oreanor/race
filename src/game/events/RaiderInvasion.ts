import { cars } from '../../config/vehicle.config.ts';
import { CityPatrol, cityDamage, type CityThreat, type CityWorld } from '../traffic/CityPatrol.ts';
import { createTrafficBot, type TrafficBot, type TrafficRoadNetwork } from '../TrafficBots.ts';
import { offsetPosition, type Position } from '../VehicleController.ts';
import { metersBetween } from '../meters.ts';
import { BATTLE_TANK_ID, DINO_ID, DRAGON_ID, DRAGON_PORTAL_HEIGHT, MECH_ID, TANK_ID, WORM_ID } from '../mech/MechSpec.ts';
import { LIZARD_ID, SPIDER_ID } from '../Spider.ts';

/** Pay for beating the mechs or the tank of a "future" mission. */
export const FUTURE_PRIZE = 16_000;
/** Pay for breaking up a column of tanks from the air (the first win also gives a battle tank). */
export const TANKS_PRIZE = 12_000;
/** Pay for bringing down the dragon. */
export const DRAGON_PRIZE = 40_000;
const VARIANTS = ['ufo', 'dino', 'spiders', 'lizards', 'worm'] as const;
export type InvasionVariant = typeof VARIANTS[number];
export const invasionVariant = (number: number) => VARIANTS[(Math.max(1, number) - 1) % VARIANTS.length];
export type FutureVariant = 'mechs' | 'tank';
export const futureVariant = (number: number): FutureVariant => number % 2 === 0 ? 'tank' : 'mechs';
export type GroundEncounter = Exclude<InvasionVariant, 'ufo'> | FutureVariant | 'dragon' | 'tanks';
const ENCOUNTERS: Record<GroundEncounter, { carId: string; count: number }> = {
  dino: { carId: DINO_ID, count: 1 },
  spiders: { carId: SPIDER_ID, count: 10 },
  lizards: { carId: LIZARD_ID, count: 10 },
  worm: { carId: WORM_ID, count: 1 },
  mechs: { carId: MECH_ID, count: 3 },
  tank: { carId: TANK_ID, count: 1 },
  dragon: { carId: DRAGON_ID, count: 1 },
  tanks: { carId: BATTLE_TANK_ID, count: 5 },
};

/** How wide a clear patch the dragon needs to land on (m round its middle). */
const DRAGON_CLEARING = 45;

/**
 * The dragon comes down where the player can watch: ahead of the car (the camera looks that way),
 * within a field of view either side, on open ground with nothing built within DRAGON_CLEARING.
 * Failing that, wherever the bot already stands.
 */
function placeInView(bot: TrafficBot, origin: Position, heading: number, altitude: number, world: CityWorld,
  range: { min: number; max: number }) {
  const clear = (p: Position) => world.ground(p, altitude) != null && world.roof(p) == null
    && Array.from({ length: 8 }, (_, k) => k / 8 * Math.PI * 2)
      .every(a => world.roof(offsetPosition(p, Math.sin(a) * DRAGON_CLEARING, Math.cos(a) * DRAGON_CLEARING)) == null);
  for (let attempt = 0; attempt < 40; attempt++) {
    // straight ahead first, then out to either side, nearer and farther
    const side = (attempt % 2 ? 1 : -1) * Math.ceil(attempt / 2) * 0.04;
    const angle = heading + Math.max(-0.4, Math.min(0.4, side));
    const distance = range.min + (range.max - range.min) * ((attempt * 0.37) % 1);
    const p = offsetPosition(origin, Math.sin(angle) * distance, Math.cos(angle) * distance);
    if (!clear(p)) continue;
    bot.position = bot.controller.position = p;
    // facing the player
    bot.heading = bot.controller.heading = angle + Math.PI;
    bot.route = [];
    return;
  }
}

export class RaiderInvasion {
  readonly units;
  endedAt: number | null = null;

  readonly rewardCarId: string;
  readonly missionKind: 'invasion' | 'future' | 'dragon' | 'tanks';

  constructor(readonly variant: GroundEncounter, origin: Position, heading: number, altitude: number,
    network: TrafficRoadNetwork, world: CityWorld, seed: number) {
    const { carId, count } = ENCOUNTERS[variant];
    this.rewardCarId = carId;
    this.missionKind = variant === 'dragon' || variant === 'tanks' ? variant : variant === 'mechs' || variant === 'tank' ? 'future' : 'invasion';
    // the dragon comes down close by: you watch it fall; the tanks roll in from a few blocks off
    const range = variant === 'dragon' ? { min: 380, max: 560 } : this.missionKind === 'future' ? { min: 180, max: 370 }
      : variant === 'tanks' ? { min: 300, max: 600 } : { min: 360, max: 1000 };
    const car = cars.find(entry => entry.id === carId)!;
    const taken = new Set<string>();
    this.units = Array.from({ length: count }, (_, index) => {
      const bot = createTrafficBot(`${this.missionKind}-raider-${index + 1}`, car.name, car, network, origin, heading, taken, 'explore',
        seed + index * 7919, range);
      // (and none past the range: with few roads loaded the pick falls back to anywhere — the swarm stays within a kilometre)
      if (metersBetween(origin, bot.position) < range.min * 0.8 || metersBetween(origin, bot.position) > range.max || world.ground(bot.position, altitude) == null
        || world.roof(bot.position) != null) {
        // Even with few loaded road nodes, keep the wave spread out and off the player's spawn.
        for (let attempt = 0; attempt < 12; attempt++) {
          const angle = heading + (index + attempt * 0.618) * Math.PI * 2 / 10;
          const distance = Math.min(range.max, range.min + index % 4 * 60 + attempt * 16);
          const p = offsetPosition(origin, Math.sin(angle) * distance, Math.cos(angle) * distance);
          bot.position = bot.controller.position = p;
          bot.heading = bot.controller.heading = angle + Math.PI;
          bot.route = [];
          if (world.ground(p, altitude) != null && world.roof(p) == null) break;
        }
      }
      if (variant === 'dragon') placeInView(bot, origin, heading, altitude, world, range);
      const base = world.ground(bot.position, altitude) ?? altitude;
      const drop = variant === 'dragon' ? { start: performance.now(), height: DRAGON_PORTAL_HEIGHT } : undefined;
      return { bot, patrol: new CityPatrol(bot, Math.max(base, world.roof(bot.position) ?? base), true, drop) };
    });
  }

  /** where the dragon comes down */
  get dragonAt() { return this.variant === 'dragon' ? this.units[0]?.bot.position : undefined; }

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
