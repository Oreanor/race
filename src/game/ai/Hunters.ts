import { eastNorth, metersBetween, offsetMeters } from '../meters.ts';
import type { Position } from '../VehicleController.ts';
import type { TrafficBot } from '../TrafficBots.ts';
import type { Noise, Sensed } from './Awareness.ts';
import { BotBrain, type BotState } from './BotBrain.ts';
import { Squad } from './Squad.ts';

/**
 * How a driver after the player drives this step. `prey`: where it chases them to (where it takes
 * them to be; null: it is sent somewhere else, to its goal). `direct`: nothing in the way, it may
 * cut straight across to there. `hold`: it is where it wants to be and waits. `fire`: it may shoot.
 * `over`: it has given the chase up (lost them, or run for good) and is ordinary traffic again.
 */
export type HunterDrive = { state: BotState; prey: Position | null; direct: Position | null; hold: boolean; fire: boolean; over: boolean };

type Mind = { brain: BotBrain; bot: TrafficBot; lookAt: number; sent: Position | null; clear: boolean; clearAt: number;
  flank: number; moveAt: number; last: HunterDrive };

/** an armed driver shoots from this far and keeps this far off; an unarmed one closes to ram (m) */
const GUN_REACH = 70;
const GUN_STANDOFF = 42;
const RAM_STANDOFF = 23;
/** it cuts straight across to somewhere in plain sight within this (m) */
const DIRECT = 120;
/** a number 0…1 of a driver's own */
const dice = (seed: number, k: number) => ((Math.sin((seed + k) * 12.9898) * 43758.5453) % 1 + 1) % 1;

/**
 * The drivers who have turned on the player, each with a head of its own: it chases what it sees,
 * goes to where it last saw them and looks about when it loses them (and gives up if they are not
 * there), runs when it has had enough (the timid ones for good), and with others after the same
 * prey takes its turn: two press, the rest go round to the sides.
 */
export class Hunters {
  private minds = new Map<string, Mind>();
  /** hit before it had turned on anybody (or since its last step): what share of its health that was */
  private pending = new Map<string, number>();
  private squad = new Squad({ attackers: 2, call: 260, turnMs: 7000 });
  private gone = new Set<string>();
  private noiseAt = 0;
  private armed: (carId: string) => boolean;

  /** `armed`: does this car shoot (else it rams) */
  constructor(armed: (carId: string) => boolean) { this.armed = armed; }

  /** it has run for good: it is not to be set on the player again */
  ranOff(id: string) { return this.gone.has(id); }

  /** what it was last told to do (undefined: it is not one of these) */
  last(id: string) { return this.minds.get(id)?.last; }

  /** The player hit it: `share` of its health. */
  struck(id: string, share: number) { this.pending.set(id, (this.pending.get(id) ?? 0) + share); }

  /** A noise in the street (a burst counts once): those after the player in earshot know where it came from. */
  hear(now: number, noise: Noise) {
    if (now - this.noiseAt < 250) return;
    this.noiseAt = now;
    for (const { brain, bot } of this.minds.values()) brain.hear(now, bot.position, noise);
  }

  /** The car is gone (knocked out: `dead`, or left behind). */
  forget(id: string, now: number, dead: boolean) {
    const mind = this.minds.get(id);
    if (mind && dead) mind.brain.dies(now);
    this.minds.delete(id);
    this.pending.delete(id);
    this.gone.delete(id);
  }

  /**
   * One driver after the player, this step: a look round now and then (`blocked`: a house between
   * two places), what it makes of it, and how it drives. Sent somewhere other than at its prey, its
   * goal is set (and locked) to there; the chase over, it is put back among the traffic.
   */
  drive(now: number, bot: TrafficBot, player: Sensed, hp: number, blocked: (from: Position, to: Position) => boolean): HunterDrive {
    const seed = bot.routeSeed || 0;
    let mind = this.minds.get(bot.id);
    if (!mind) {
      const armed = this.armed(bot.car.id);
      // drivers differ: some are off at the first scratch, some see it through; a gun makes them bolder
      const courage = (armed ? 0.5 : 0.3) + dice(seed, 1) * 0.4;
      const brain = new BotBrain(bot.id,
        { sight: 220, near: 30, cone: 2.2, hearing: 1, memoryMs: 20000 },
        { courage, reach: armed ? GUN_REACH : 30, standoff: armed ? GUN_STANDOFF : RAM_STANDOFF, searchMs: 12000, searchRadius: 80, stuckMs: 15000,
          playerBias: 0, alone: courage < 0.5 ? 'flee' : 'fight', breaks: 1 },
        seed, this.squad);
      mind = { brain, bot, lookAt: 0, sent: null, clear: false, clearAt: 0, flank: 0, moveAt: 0,
        last: { state: 'combat', prey: null, direct: null, hold: false, fire: false, over: false } };
      this.minds.set(bot.id, mind);
      // it knows who set it off, and where they were
      if (!this.pending.has(bot.id)) this.pending.set(bot.id, 0.05);
    }
    mind.bot = bot;
    const { brain } = mind;
    const share = this.pending.get(bot.id);
    if (share) {
      this.pending.delete(bot.id);
      brain.hurt(now, bot.position, player, share);
    }
    if (now >= mind.lookAt) {
      mind.lookAt = now + 300 + seed % 90;
      brain.look(now, { position: bot.position, heading: bot.heading }, [player], who => blocked(bot.position, who.position));
    }
    const order = brain.think(now, { position: bot.position, heading: bot.heading, hp });
    const target = order.target;
    const fire = order.fire && Boolean(target?.visible);
    // lost them and found nothing where they were, or off for good: traffic again
    if (order.state === 'patrol' || order.fled) {
      if (order.fled) this.gone.add(bot.id);
      else this.pending.delete(bot.id);
      this.minds.delete(bot.id);
      bot.mood = 'explore';
      bot.huntId = null;
      bot.huntRange = Infinity;
      // (one that runs makes off the other way, a good few blocks)
      const k = 600 / Math.max(1, metersBetween(player.position, bot.position));
      bot.goal = order.fled
        ? [bot.position[0] + (bot.position[0] - player.position[0]) * k, bot.position[1] + (bot.position[1] - player.position[1]) * k] : null;
      bot.goalLocked = false;
      bot.route = [];
      bot.routeIndex = 1;
      return mind.last = { state: order.state, prey: null, direct: null, hold: false, fire: false, over: true };
    }
    if (order.state === 'combat' && target) {
      if (mind.sent) { mind.sent = null; bot.goalLocked = false; }
      const prey = target.visible ? player.position : target.position;
      const direct = target.visible && metersBetween(bot.position, prey) < DIRECT ? prey : null;
      return mind.last = { state: order.state, prey, direct, hold: false, fire, over: false };
    }
    // sent somewhere else (round to a flank, to where it lost them, back out of sight, to its mates):
    // by the roads, or straight there when nothing is in the way
    let dest = order.goTo;
    if (!dest) return mind.last = { state: order.state, prey: null, direct: null, hold: true, fire, over: false };
    if (order.state === 'reposition' && target?.visible) {
      // Keep working along this flank while the other cars have the attack.
      if (mind.last.state !== order.state) { mind.flank = 0; mind.moveAt = now + 1100; }
      if (now >= mind.moveAt && mind.last.hold) {
        mind.flank = mind.flank ? 0 : (seed % 2 ? 1 : -1);
        mind.moveAt = now + 2600;
      }
      if (mind.flank) {
        const d = eastNorth(target.position, dest);
        dest = offsetMeters(dest, mind.flank * d.north * 0.48, -mind.flank * d.east * 0.48);
      }
    }
    const range = metersBetween(bot.position, dest);
    if (!mind.sent || mind.last.state !== order.state || metersBetween(mind.sent, dest) > (range < 100 ? 12 : range < 220 ? 35 : 120)) {
      mind.sent = [...dest] as Position;
      bot.route = [];
      bot.routeIndex = 1;
      mind.clearAt = 0;
    }
    bot.goal = mind.sent;
    bot.goalLocked = true;
    if (now >= mind.clearAt) {
      mind.clearAt = now + 400 + seed % 70;
      mind.clear = range < DIRECT && !blocked(bot.position, mind.sent);
    }
    const hold = metersBetween(bot.position, mind.sent) < Math.max(order.stop, 12);
    return mind.last = { state: order.state, prey: null, direct: mind.clear && !hold ? mind.sent : null, hold, fire, over: false };
  }
}
