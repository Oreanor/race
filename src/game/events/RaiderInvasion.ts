import { cars } from '../../config/vehicle.config.ts';
import { CityPatrol, cityDamage, stillArriving, type CityAlly, type CityThreat, type CityWorld, type SpiralBall, type WebSource } from '../traffic/CityPatrol.ts';
import { createTrafficBot, type TrafficBot, type TrafficRoadNetwork } from '../TrafficBots.ts';
import { offsetPosition, type Position } from '../VehicleController.ts';
import { FIELD_DIAMETER_M, FIELD_EDGE_M, fieldSlot, nearestOpen } from './combatField.ts';
import { eastNorth, metersBetween } from '../meters.ts';
import { BATTLE_TANK_ID, DINO_ID, DRAGON_ID, DRAGON_PORTAL_HEIGHT, DRAGON_SCALE, DRAGON_SPIRAL_HIT, DRAGON_SPIRAL_RANGE, DRAGON_SPIRAL_SPEED, HUNTER_ID, MECH_ID, TANK_ID, WORM_ID } from '../mech/MechSpec.ts';
import { LIZARD_ID, SPIDER_ID } from '../Spider.ts';
import { Squad } from '../ai/Squad.ts';
import type { BattleWeapon } from './Battle.ts';
import type { RaidMissionKind } from './missionKind.ts';

/** Pay for beating the mechs or the tank of a "future" mission. */
export const FUTURE_PRIZE = 16_000;
/** Pay for bringing down the dragon. */
export const DRAGON_PRIZE = 40_000;
/**
 * Each stage has three scattered swarms, then a boss fight. The worms and T-rexes
 * fight in trios before joining the next stage's swarms. The dragon fights alone.
 */
export type StoryFight = 'swarm1' | 'worm' | 'swarm2' | 'dino' | 'swarm3' | 'dragon';
export const STORY: readonly StoryFight[] = ['swarm1', 'swarm1', 'swarm1', 'worm', 'swarm2', 'swarm2', 'swarm2', 'dino',
  'swarm3', 'swarm3', 'swarm3', 'dragon'];
/** the fight the story is at after `won` wins; once it is over, the last stage's swarms and the dragon again, by turns */
export const storyFight = (won: number): StoryFight => won < STORY.length ? STORY[won] : (won - STORY.length) % 4 === 3 ? 'dragon' : 'swarm3';
/**
 * Which of a stage's three swarm fights this is (0, 1, 2): 6, then 9, then 12. Past the end, the
 * last stage's three over again.
 */
export const storyWave = (won: number) => {
  if (won >= STORY.length) return (won - STORY.length) % 4 === 3 ? 0 : (won - STORY.length) % 4;
  let wave = 0;
  while (won - wave - 1 >= 0 && STORY[won - wave - 1] === STORY[won]) wave++;
  return wave;
};
/** A stage's three swarms, against the first: 6, then half as many again (9), then twice the first (12). */
const swarmGrow = (wave: number) => 1 + wave * 0.5;
/** what the story's `won`th win (counted from 0) puts in the garage: the spiders and lizards after the first three, each boss itself */
export const storyReward = (won: number): string[] => won === 2 ? [SPIDER_ID, LIZARD_ID]
  : STORY[won] === 'worm' ? [WORM_ID] : STORY[won] === 'dino' ? [DINO_ID] : STORY[won] === 'dragon' ? [DRAGON_ID] : [];
export type GroundEncounter = StoryFight | 'future' | 'purgatory';
export type StorySwarm = Extract<StoryFight, 'swarm1' | 'swarm2' | 'swarm3'>;
const ENCOUNTERS: Record<GroundEncounter, { carId: string; count: number }[]> = {
  purgatory: [], // the player is the dragon, the entire relief force fights it
  // a stage's three fights: 6, 9, 12 (swarmGrow)
  swarm1: [{ carId: SPIDER_ID, count: 3 }, { carId: LIZARD_ID, count: 3 }],
  worm: [{ carId: WORM_ID, count: 3 }],
  swarm2: [{ carId: SPIDER_ID, count: 3 }, { carId: LIZARD_ID, count: 2 }, { carId: WORM_ID, count: 1 }],
  dino: [{ carId: DINO_ID, count: 3 }],
  swarm3: [{ carId: SPIDER_ID, count: 2 }, { carId: LIZARD_ID, count: 2 }, { carId: WORM_ID, count: 1 }, { carId: DINO_ID, count: 1 }],
  dragon: [{ carId: DRAGON_ID, count: 1 }],
  // the visitors from the future: four mechs and three heavy tanks (each mission its own lineup: futureLineup)
  future: [{ carId: MECH_ID, count: 4 }, { carId: TANK_ID, count: 3 }],
};
/**
 * The visitors from the future come as two of their three kinds, or all three: walkers, heavy tanks,
 * Hunters. Which, the mission's place decides (`key`, the same for every player): seven of them in all.
 */
const FUTURE_LINEUPS: readonly { carId: string; count: number }[][] = [
  [{ carId: MECH_ID, count: 4 }, { carId: TANK_ID, count: 3 }],
  [{ carId: MECH_ID, count: 4 }, { carId: HUNTER_ID, count: 3 }],
  [{ carId: TANK_ID, count: 4 }, { carId: HUNTER_ID, count: 3 }],
  [{ carId: MECH_ID, count: 3 }, { carId: TANK_ID, count: 2 }, { carId: HUNTER_ID, count: 2 }],
];
export const futureLineupIndex = (key: number) => Math.abs(Math.floor(key)) % FUTURE_LINEUPS.length;
export const futureLineup = (key: number) => FUTURE_LINEUPS[futureLineupIndex(key)];
/**
 * A roster grown by `grow`: the whole of it by that much (rounded), shared out among the kinds as they
 * stand, the odd ones to the kinds nearest the next whole one.
 */
export function swarmRoster(base: readonly { carId: string; count: number }[], grow: number) {
  const total = Math.round(base.reduce((sum, entry) => sum + entry.count, 0) * grow);
  const out = base.map(entry => ({ carId: entry.carId, count: Math.floor(entry.count * grow), rest: entry.count * grow % 1 }));
  let left = total - out.reduce((sum, entry) => sum + entry.count, 0);
  for (const entry of [...out].sort((a, b) => b.rest - a.rest)) { if (left <= 0) break; entry.count++; left--; }
  return out.map(({ carId, count }) => ({ carId, count }));
}
const isSwarm = (variant: GroundEncounter): variant is StorySwarm =>
  variant === 'swarm1' || variant === 'swarm2' || variant === 'swarm3';
/** a swarm is spread over the district, no two of them nearer than this (m): not a pack to mow down */
const SWARM_SPREAD = 160;
/** Keep the three giants within sight of one another around the original boss position. */
const BOSS_RADIUS = 90;

/** How wide a clear patch the dragon needs to land on (m round its middle). */
const DRAGON_CLEARING = 45;

/**
 * The dragon comes down where the player can watch: ahead of the car (the camera looks that way),
 * within a field of view either side, on open ground with nothing built within DRAGON_CLEARING.
 * Failing that, the nearest dry land to there: never over the water.
 */
function placeInView(bot: TrafficBot, origin: Position, heading: number, altitude: number, world: CityWorld,
  range: { min: number; max: number }) {
  const around = (p: Position, ok: (p: Position) => boolean) => ok(p) && Array.from({ length: 8 }, (_, k) => k / 8 * Math.PI * 2)
    .every(a => ok(offsetPosition(p, Math.sin(a) * DRAGON_CLEARING, Math.cos(a) * DRAGON_CLEARING)));
  const land = (p: Position) => world.ground(p, altitude) != null;
  const clear = (p: Position) => around(p, at => world.roof(at) == null && land(at));
  const put = (p: Position, facing: number) => {
    bot.position = bot.controller.position = p;
    bot.heading = bot.controller.heading = facing;
    bot.route = [];
  };
  for (let attempt = 0; attempt < 40; attempt++) {
    // straight ahead first, then out to either side, nearer and farther
    const side = (attempt % 2 ? 1 : -1) * Math.ceil(attempt / 2) * 0.04;
    const angle = heading + Math.max(-0.4, Math.min(0.4, side));
    const distance = range.min + (range.max - range.min) * ((attempt * 0.37) % 1);
    const p = offsetPosition(origin, Math.sin(angle) * distance, Math.cos(angle) * distance);
    if (!clear(p)) continue;
    // facing the player
    put(p, angle + Math.PI);
    return;
  }
  // no clear patch: still ahead, nearest first, so the portal stays in the chase view
  for (let distance = range.min; distance <= range.max; distance += 60) {
    const p = offsetPosition(origin, Math.sin(heading) * distance, Math.cos(heading) * distance);
    if (!around(p, land)) continue;
    put(p, heading + Math.PI);
    return;
  }
  // water all the way ahead: the nearest land round there, wherever it is
  const ahead = offsetPosition(origin, Math.sin(heading) * range.min, Math.cos(heading) * range.min);
  const dry = nearestOpen(ahead, heading, p => around(p, land)) ?? nearestOpen(ahead, heading, land);
  if (dry) put(dry, Math.atan2((origin[0] - dry[0]) * Math.cos(origin[1] * Math.PI / 180), origin[1] - dry[1]));
}

/** Where the dragon comes down for a player in the air: a jet covers 400 m in a few seconds, and the
 * portal takes a quarter of a minute to open and let the dragon out: far enough ahead not to fly into it. */
export const DRAGON_AHEAD_IN_AIR = { min: 2800, max: 3600 };

/**
 * Visitors from the future stand as one group, the way one side stands in a battle: a patch on the
 * heading, on the far side of the field, so the whole group is in front and the player flies in.
 */
const FUTURE_SPAN = 360;
const FUTURE_AHEAD = FIELD_EDGE_M + FIELD_DIAMETER_M - FUTURE_SPAN / 2;
/** The group holds until the player has come in this close (m); then the fight, and our side, start. */
const FUTURE_HOLD_M = 440;

/** One place in a square patch, the same layout as a battle's side. */
function groupSlot(index: number, count: number, span: number) {
  const cols = Math.max(1, Math.ceil(Math.sqrt(count)));
  const rows = Math.ceil(count / cols);
  const col = index % cols;
  const row = Math.floor(index / cols);
  return {
    side: (col - (cols - 1) / 2) * (cols > 1 ? span / (cols - 1) : 0),
    forward: (row - (rows - 1) / 2) * (rows > 1 ? span / (rows - 1) : 0),
  };
}

/**
 * Who stands with the player. The military (battle tanks and fighters) fight the visitors from the
 * future (mechs and heavy tanks), and the other way round. Against robomonsters either of those
 * sides may come alone, or both; the monsters never stand with either of them. The dragon is the
 * end of that story: everyone comes.
 */
export type Relief = 'military' | 'robots' | 'both';
export function fightRelief(variant: GroundEncounter): Relief {
  if (variant === 'future' || variant === 'swarm1' || variant === 'worm') return 'military';
  if (variant === 'swarm2' || variant === 'dino') return 'robots';
  return 'both';
}
const MILITARY_GROUND = [BATTLE_TANK_ID, BATTLE_TANK_ID, BATTLE_TANK_ID, BATTLE_TANK_ID, BATTLE_TANK_ID, BATTLE_TANK_ID];
const ROBOT_GROUND = [MECH_ID, TANK_ID, HUNTER_ID, MECH_ID, TANK_ID, HUNTER_ID];
const BOTH_GROUND = [MECH_ID, BATTLE_TANK_ID, TANK_ID, HUNTER_ID, BATTLE_TANK_ID, TANK_ID];
/** the dragon: mechs, heavy tanks and battle tanks, with the jets above them */
const DRAGON_GROUND = [MECH_ID, BATTLE_TANK_ID, TANK_ID, HUNTER_ID, BATTLE_TANK_ID, TANK_ID, MECH_ID, HUNTER_ID];
const PURGATORY_GROUND = [MECH_ID, BATTLE_TANK_ID, TANK_ID, HUNTER_ID, BATTLE_TANK_ID, MECH_ID];
/** the first of them turn up this soon, one this often after another (ms) */
const ARMY_FIRST_MS = 1600;
const ARMY_GAP_MS = 1100;
/** a knocked-out unit is replaced after this long (ms), a little more or less */
const ARMY_REPLACE_MS = 9000;
/** its wreck stays on the street this long (ms) */
const ARMY_WRECK_MS = 14000;
/** they come in from this far off the enemy (m): a block or two out, close enough to be seen joining */
const ARMY_SPAWN = { min: 180, max: 340 };
const ARMY_FIGHT: CityAlly = { hunt: 1400, reach: 300, standoff: 190, fireMs: 650 };
/** what a shot of theirs takes off the dragon: they help; bringing it down is still the player's work */
const ARMY_DAMAGE = 25;
type ArmyUnit = { bot: TrafficBot; patrol: CityPatrol; deadAt: number };
/** A fire spiral's fireball strikes what it passes this close to (m), and bursts on the ground over this much round it. */
const SPIRAL_STRIKE = 14;
const SPIRAL_BLAST = 40;
type FlyingBall = SpiralBall & { travel: number };
/**
 * Six jets on our side against the dragon: they make run after run at it, guns and now and then a
 * rocket, pull through past it and come round again. Half-hearted on purpose: they keep it busy and chip
 * at it, the kill is the player's. Speed (m/s), height over the street (m), how hard they turn (rad/s).
 */
const JETS = 6;
/** …five of them in the other fights, so the air support is part of the battle too */
const JETS_SMALL = 5;
/** Ground reinforcements and jets for a fight. Robots-only help brings no jets: those are military. */
export function reliefForce(variant: GroundEncounter): { ground: readonly string[]; jets: number } {
  if (variant === 'purgatory') return { ground: PURGATORY_GROUND, jets: 2 };
  if (variant === 'dragon') return { ground: DRAGON_GROUND, jets: JETS };
  const side = fightRelief(variant);
  return {
    ground: side === 'military' ? MILITARY_GROUND : side === 'robots' ? ROBOT_GROUND : BOTH_GROUND,
    jets: side === 'robots' ? 0 : JETS_SMALL,
  };
}
const JET_SPEED = 75;
const JET_HEIGHT = 230;
const JET_TURN = 0.8;
/** they open fire inside this (m), lined up on it; and pull through once this close, back round past this */
const JET_RANGE = 650;
const JET_PASS = 220;
const JET_TURNAROUND = 900;
/** gun bursts and rockets: how often (ms), how often a round tells, what it takes off (six of them now, so each hits softer) */
const JET_GUN_MS = 320;
const JET_GUN_HITS = 0.5;
const JET_GUN_DAMAGE = 4;
const JET_ROCKET_MS = 8000;
const JET_ROCKET_DAMAGE = 27;
/** the first pair turn up this long after the army; a lost jet is replaced after this long; its wreck goes after this long (ms) */
const JET_FIRST_MS = 6000;
const JET_REPLACE_MS = 15000;
const JET_WRECK_MS = 10000;
export type ArmyJet = { id: string; position: Position; altitude: number; heading: number; pitch: number; roll: number;
  run: boolean; nextShot: number; nextRocket: number; deadAt: number };
/** a shot of an army jet's, for the layer to draw */
export type ArmyShotKind = Extract<BattleWeapon, 'gun' | 'rocket'>;
export type ArmyShot = { from: string; position: Position; altitude: number; kind: ArmyShotKind; hit: boolean };
const wrap = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));
const nearest = <T extends { position: Position }>(list: readonly T[], to: Position) => {
  let best: T | undefined, distance = Infinity;
  for (const entry of list) {
    const d = metersBetween(entry.position, to);
    if (d < distance) { best = entry; distance = d; }
  }
  return best;
};
/** `web`: a spider's web over the one hit: no damage, they are slowed a while */
type Action = { hit?: CityThreat; from: Position; damage: number; stomp?: ReturnType<CityPatrol['step']>['stomp']; web?: WebSource };

export class RaiderInvasion {
  readonly units;
  readonly army: ArmyUnit[] = [];
  private armyAt: number | null = null;
  private armySerial = 0;
  /** the dragon's fire spiral in flight */
  private spiral: FlyingBall[] = [];
  readonly jets: ArmyJet[] = [];
  private jetsAt: number | null = null;
  private jetSerial = 0;
  endedAt: number | null = null;
  /**
   * The enemy as a pack: whoever of them sees the player (or is shot at) has the others within call
   * come too, three press one target at a time and the rest work round it. The giants go their own way.
   */
  private pack = new Squad({ attackers: 3, call: 450, turnMs: 6000 });
  /** …and our side: sent to where the enemy is, three at one of them at a time */
  private force = new Squad({ attackers: 3, call: 2000, turnMs: 8000 });
  /** the player's last shot heard by the enemy (ms): a burst is one noise, not one a round */
  private noiseAt = 0;
  /** the visitors' group has been reached: they fight, and our side comes in */
  private engaged = false;

  /** what a win puts in the garage (the story's fights: see storyReward) */
  readonly rewardCarIds: string[];
  readonly missionKind: RaidMissionKind;

  constructor(readonly variant: GroundEncounter, origin: Position, heading: number, altitude: number,
    network: TrafficRoadNetwork, world: CityWorld, seed: number, dragonRange?: { min: number; max: number }, wave = 0,
    /** the mission's own number, for the visitors' lineup (futureLineup) */
    lineupKey = 0) {
    const lineup = variant === 'future' ? futureLineup(lineupKey) : ENCOUNTERS[variant];
    // a win puts in the garage one of each kind they came as
    this.rewardCarIds = variant === 'future' ? lineup.map(entry => entry.carId) : [];
    this.missionKind = variant === 'dragon' || variant === 'future' || variant === 'purgatory' ? variant : 'invasion';
    // Everyone else stands in the disk ahead of the player. The visitors are one group on the
    // heading, far enough to fly in to. The dragon comes down close by on the heading, so you see the portal open.
    const range = variant === 'dragon' ? dragonRange ?? { min: 380, max: 560 }
      : { min: FIELD_EDGE_M + 80, max: FIELD_EDGE_M + FIELD_DIAMETER_M - 80 };
    const bossCenter = variant === 'worm' || variant === 'dino' ? fieldSlot(origin, heading, 0, 1) : null;
    const spread = isSwarm(variant) ? SWARM_SPREAD : bossCenter ? BOSS_RADIUS : 30;
    const roster = swarmRoster(lineup, isSwarm(variant) ? swarmGrow(wave) : 1)
      .flatMap(({ carId, count }) => Array.from({ length: count }, () => cars.find(entry => entry.id === carId)!));
    const count = roster.length;
    const taken = new Set<string>();
    const placed: Position[] = [];
    this.units = roster.map((car, index) => {
      const bot = createTrafficBot(`${this.missionKind}-raider-${index + 1}`, car.name, car, network, origin, heading, taken, 'explore',
        seed + index * 7919, range);
      const crowded = (p: Position) => placed.some(other => metersBetween(other, p) < spread);
      let spot: Position;
      if (bossCenter) {
        const angle = heading + Math.PI + index * 2 * Math.PI / count;
        spot = offsetPosition(bossCenter, Math.sin(angle) * BOSS_RADIUS, Math.cos(angle) * BOSS_RADIUS);
      } else if (variant === 'future') {
        const slot = groupSlot(index, count, FUTURE_SPAN);
        spot = offsetPosition(origin,
          Math.sin(heading) * (FUTURE_AHEAD + slot.forward) + Math.cos(heading) * slot.side,
          Math.cos(heading) * (FUTURE_AHEAD + slot.forward) - Math.sin(heading) * slot.side);
      } else spot = fieldSlot(origin, heading, index, count);
      const clear = (p: Position) => world.ground(p, altitude) != null && world.roof(p) == null && !crowded(p)
        && metersBetween(origin, p) >= FIELD_EDGE_M - 30 && metersBetween(origin, p) <= FIELD_EDGE_M + FIELD_DIAMETER_M + 40;
      // in a built-up place the spot itself will do, over the water never: the nearest dry land then
      const land = (p: Position) => world.ground(p, altitude) != null;
      const planted = nearestOpen(spot, heading, clear, 180) ?? (land(spot) ? spot
        : nearestOpen(spot, heading, clear) ?? nearestOpen(spot, heading, p => land(p) && !crowded(p)) ?? spot);
      bot.position = bot.controller.position = planted;
      bot.heading = bot.controller.heading = heading + Math.PI;
      bot.route = [];
      placed.push(bot.position);
      if (variant === 'dragon') placeInView(bot, origin, heading, altitude, world, range);
      const base = world.ground(bot.position, altitude) ?? altitude;
      const drop = variant === 'dragon' ? { start: performance.now(), height: DRAGON_PORTAL_HEIGHT }
        : variant === 'future' ? { start: performance.now() } : undefined;
      const giant = car.id === DRAGON_ID || car.id === DINO_ID || car.id === WORM_ID;
      return { bot, patrol: new CityPatrol(bot, Math.max(base, world.roof(bot.position) ?? base), true, drop, null, giant ? null : this.pack) };
    });
  }

  /** where the dragon comes down */
  get dragonAt() { return this.variant === 'dragon' ? this.units[0]?.bot.position : undefined; }

  attacked(id: string, now: number) {
    this.units.find(unit => unit.bot.id === id)?.patrol.attackedBy('player', now);
  }

  /**
   * The player makes a noise (a shot, a blast) heard `reach` m off: the enemy in earshot knows where
   * they are and comes to look, seen or not.
   */
  noise(now: number, player: CityThreat, reach: number) {
    if (now - this.noiseAt < 250) return;
    this.noiseAt = now;
    for (const { patrol } of this.units) patrol.hears(now, { position: player.position, reach, source: player });
  }

  /** the enemy still fighting (a dragon once it is down out of its portal), as our side sees them */
  private enemies(alive: (id: string) => boolean, left?: (bot: TrafficBot) => number): CityThreat[] {
    return this.units.flatMap(({ bot, patrol }) => alive(bot.id) && (patrol.pose.arrival ?? 1) >= 1
      ? [{ id: bot.id, position: bot.position, heading: bot.heading, speed: bot.controller.speed, hp: left?.(bot),
        altitude: patrol.pose.altitude + (bot.car.id === DRAGON_ID ? 9 * DRAGON_SCALE : 2.5) }] : []);
  }

  /**
   * The army: wrecks cleared away after a while, and (the enemy there and still fighting) a fresh unit
   * whenever there are fewer than ARMY in the fight, sent to the enemy nearest the player. True when the roster changed.
   */
  private muster(now: number, network: TrafficRoadNetwork, world: CityWorld, alive: (id: string) => boolean, player: CityThreat) {
    const survival = this.variant === 'purgatory';
    let changed = false;
    for (let i = this.army.length - 1; i >= 0; i--) {
      const unit = this.army[i];
      if (survival && metersBetween(unit.bot.position, player.position) > 1100) {
        this.army.splice(i, 1);
        changed = true;
        continue;
      }
      if (!unit.deadAt && !alive(unit.bot.id)) {
        unit.deadAt = now;
        unit.patrol.dies(now);
        // the next one is on its way
        if (!survival) this.armyAt = Math.max(this.armyAt ?? 0, now + ARMY_REPLACE_MS * (0.7 + 0.6 * Math.random()));
      }
      if (unit.deadAt && now - unit.deadAt > (survival ? 4800 : ARMY_WRECK_MS)) { this.army.splice(i, 1); changed = true; }
    }
    const focus = survival ? player : nearest(this.enemies(alive), player.position);
    const unit = focus && this.units.find(entry => entry.bot.id === focus.id);
    if (!focus || !survival && !unit) return changed;
    this.armyAt ??= survival ? now : now + ARMY_FIRST_MS;
    const roster = reliefForce(this.variant).ground;
    const fighting = this.army.filter(entry => !entry.deadAt).length;
    if (fighting >= roster.length || now < this.armyAt || survival && this.army.length >= roster.length + 2) return changed;
    this.armyAt = now + (survival ? 650 : ARMY_GAP_MS);
    const carId = roster[this.armySerial % roster.length];
    const car = cars.find(entry => entry.id === carId);
    if (!car) return changed;
    const serial = ++this.armySerial;
    const bot = createTrafficBot(`army-${serial}`, car.name, car, network, focus.position, focus.heading ?? 0, new Set(), 'hunt',
      serial * 7919 + 13, ARMY_SPAWN);
    const distance = metersBetween(bot.position, focus.position);
    const ground = world.ground(bot.position, unit?.patrol.pose.altitude ?? player.altitude);
    // no road far enough off (or none loaded there): try again in a moment
    if (distance < ARMY_SPAWN.min * 0.7 || distance > ARMY_SPAWN.max * 1.5 || ground == null || world.roof(bot.position) != null) {
      this.armyAt = now + 600;
      return changed;
    }
    bot.goal = focus.position;
    bot.goalLocked = true;
    const patrol = new CityPatrol(bot, ground, false, undefined, ARMY_FIGHT, this.force);
    if (survival) patrol.attackedBy(player.id, now, 1);
    this.army.push({ bot, patrol, deadAt: 0 });
    return true;
  }

  /** what the dragon sees of the army (the jets among them), and what the army sees of the dragon */
  private armyThreats(alive: (id: string) => boolean, left: (bot: TrafficBot) => number): CityThreat[] {
    return [...this.army.flatMap(({ bot, patrol, deadAt }) => !deadAt && alive(bot.id)
      ? [{ id: bot.id, position: bot.position, altitude: patrol.pose.altitude + 2.5, heading: bot.heading,
        speed: bot.controller.speed, hp: left(bot) }] : []),
    ...this.jets.flatMap(jet => !jet.deadAt && alive(jet.id) ? [{ id: jet.id, position: jet.position, altitude: jet.altitude,
      heading: jet.heading, speed: JET_SPEED }] : [])];
  }

  /**
   * The jets: wrecks cleared, a fresh one when there are fewer than JETS (the enemy there and fighting),
   * each flown a step at the enemy nearest it, its guns and rockets fired when it is lined up. True if the roster changed.
   */
  private flyJets(dt: number, now: number, world: CityWorld, alive: (id: string) => boolean, enemies: CityThreat[],
    player: CityThreat, actions: Action[], shots: ArmyShot[]) {
    const dragon = nearest(enemies, player.position);
    const survival = this.variant === 'purgatory';
    const jets = reliefForce(this.variant).jets;
    let changed = false;
    for (let i = this.jets.length - 1; i >= 0; i--) {
      const jet = this.jets[i];
      if (survival && metersBetween(jet.position, player.position) > 2100) {
        this.jets.splice(i, 1);
        changed = true;
        continue;
      }
      if (!jet.deadAt && !alive(jet.id)) { jet.deadAt = now; this.jetsAt = Math.max(this.jetsAt ?? 0, now + JET_REPLACE_MS); }
      if (jet.deadAt && now - jet.deadAt > JET_WRECK_MS) { this.jets.splice(i, 1); changed = true; }
    }
    if (dragon) {
      this.jetsAt ??= survival ? now : now + ARMY_FIRST_MS + JET_FIRST_MS;
      if (this.jets.filter(jet => !jet.deadAt).length < jets && now >= this.jetsAt) {
        // in from well off, high, already headed for it
        this.jetsAt = now + 1500;
        const side = this.jetSerial % 2 ? 1 : -1;
        const from = Math.PI * 2 * ((this.jetSerial * 0.37 + 0.1) % 1);
        const distance = survival ? 780 : 1600;
        const position = offsetPosition(dragon.position, Math.sin(from) * distance + side * 60, Math.cos(from) * distance);
        const ground = world.ground(position, dragon.altitude) ?? world.ground(dragon.position, dragon.altitude) ?? 0;
        // each a little higher or lower than the last, so four of them do not fly in one layer
        const layer = (this.jetSerial % 6) - 2.5;
        this.jets.push({ id: `army-jet-${++this.jetSerial}`, position, altitude: ground + JET_HEIGHT + layer * 22,
          heading: from + Math.PI, pitch: 0, roll: 0, run: true, nextShot: now + 1500, nextRocket: now + 4000 + Math.random() * 3000, deadAt: 0 });
        changed = true;
      }
    }
    for (const jet of this.jets) {
      if (jet.deadAt) continue;
      // a run in at the nearest of them; once over it, on through and away; far enough off, round for the next
      const mark = jet.run ? nearest(enemies, jet.position) ?? dragon : dragon;
      const goal = mark?.position ?? jet.position;
      const offset = eastNorth(jet.position, goal);
      const range = Math.hypot(offset.east, offset.north);
      if (jet.run && range < JET_PASS) jet.run = false;
      else if (!jet.run && range > JET_TURNAROUND) jet.run = true;
      const bearing = Math.atan2(offset.east, offset.north);
      const yaw = jet.run && mark ? Math.max(-JET_TURN, Math.min(JET_TURN, wrap(bearing - jet.heading) * 1.4)) : 0;
      jet.heading += yaw * dt;
      jet.roll += (yaw * 0.7 - jet.roll) * Math.min(1, dt * 3);
      jet.position = offsetPosition(jet.position, Math.sin(jet.heading) * JET_SPEED * dt, Math.cos(jet.heading) * JET_SPEED * dt);
      const floor = Math.max(world.ground(jet.position, jet.altitude) ?? jet.altitude - JET_HEIGHT, world.roof(jet.position) ?? -Infinity);
      const height = survival && mark ? Math.max(floor + JET_HEIGHT, mark.altitude + 60) : floor + JET_HEIGHT;
      const climb = Math.max(-15, Math.min(survival ? 75 : 15, (height - jet.altitude) * 0.5));
      jet.altitude += climb * dt;
      jet.pitch += (Math.atan2(climb, JET_SPEED) - jet.pitch) * Math.min(1, dt * 3);
      if (!mark || !jet.run || range > JET_RANGE || Math.cos(bearing - jet.heading) < 0.9) continue;
      const rocket = now >= jet.nextRocket;
      if (!rocket && now < jet.nextShot) continue;
      if (rocket) jet.nextRocket = now + JET_ROCKET_MS * (0.8 + 0.4 * Math.random());
      else jet.nextShot = now + JET_GUN_MS;
      const hit = rocket || Math.random() < JET_GUN_HITS;
      shots.push({ from: jet.id, position: mark.position, altitude: mark.altitude, kind: rocket ? 'rocket' : 'gun', hit });
      if (hit) actions.push({ hit: mark, from: jet.position, damage: (rocket ? JET_ROCKET_DAMAGE : JET_GUN_DAMAGE) * (survival ? 20 : 1) });
    }
    return changed;
  }

  /** `health`: the health a unit has left, in points (not known: null, taken as whole) */
  step(dt: number, now: number, network: TrafficRoadNetwork, world: CityWorld, player: CityThreat,
    civilians: readonly CityThreat[], alive: (id: string) => boolean, health: (id: string) => number | null = () => null,
    immobilized: (id: string) => boolean = () => false) {
    const left = (bot: TrafficBot) => { const hp = health(bot.id); return hp == null ? 1 : hp / Math.max(1, bot.car.maxHp); };
    if (this.variant === 'future' && !this.engaged && this.units.some(({ bot, patrol }) =>
      !stillArriving(patrol.pose) && metersBetween(bot.position, player.position) <= FUTURE_HOLD_M)) this.engaged = true;
    // the visitors stand in their group until the player has flown in; then our side comes too
    const joined = this.variant !== 'future' || this.engaged;
    const armyChanged = joined ? this.muster(now, network, world, alive, player) : false;
    const survival = this.variant === 'purgatory';
    const army = survival ? [] : this.armyThreats(alive, left);
    const threat = (id: string) => id === player.id ? player : army.find(unit => unit.id === id);
    const actions: Action[] = this.units.flatMap(({ bot, patrol }) => {
      if (!alive(bot.id)) { patrol.dies(now); return []; }
      if (immobilized(bot.id)) { bot.controller.speed = 0; return []; }
      if (!joined && !stillArriving(patrol.pose)) {
        bot.controller.speed = 0;
        patrol.idleLook(now);
        return [];
      }
      // they have the army to fight as well as the player and the houses
      const action = patrol.step(dt, now, network, world, army, threat, civilians, left(bot));
      if (action.hit && !action.hit.player) {
        const struck = this.army.find(unit => unit.bot.id === action.hit!.id);
        struck?.patrol.attackedBy(bot.id, now, cityDamage(bot.car.id, patrol.pose.shot?.kind) / Math.max(1, struck.bot.car.maxHp));
      }
      for (const ball of action.spiral ?? []) this.spiral.push({ ...ball, travel: 0 });
      const web = action.hit && patrol.pose.shot?.kind === 'web'
        ? { id: bot.id, position: bot.position, altitude: patrol.pose.altitude } : undefined;
      return [{ hit: action.hit, from: bot.position, stomp: action.stomp, damage: cityDamage(bot.car.id, patrol.pose.shot?.kind), web }];
    });
    actions.push(...this.flySpiral(dt, world, [player, ...army]));
    // the army goes for the enemy nearest each of them (a dragon once it is down out of its portal)
    const enemies = survival ? [player] : this.enemies(alive, left);
    for (const { bot, patrol, deadAt } of this.army) {
      if (deadAt || !alive(bot.id)) continue;
      // (with none of them in its sights yet, it makes for the nearest: after that its fight says where it goes)
      const mark = nearest(enemies, bot.position);
      if (mark && patrol.mind === 'patrol' && (!bot.goal || metersBetween(bot.goal, mark.position) > 40)) bot.goal = mark.position;
      const action = patrol.step(dt, now, network, world, enemies, id => enemies.find(unit => unit.id === id), [], left(bot));
      if (action.hit) {
        actions.push({ hit: action.hit, from: bot.position, stomp: action.stomp, damage: survival ? 170 : ARMY_DAMAGE });
        // it notices who is shooting at it
        if (Math.random() < 0.08) {
          const struck = this.units.find(unit => unit.bot.id === action.hit!.id);
          struck?.patrol.attackedBy(bot.id, now, ARMY_DAMAGE / Math.max(1, struck.bot.car.maxHp));
        }
      }
      // its guns are heard: the enemy in earshot knows where it is
      if (action.noise) {
        const source = { id: bot.id, position: bot.position, altitude: patrol.pose.altitude + 2.5 };
        for (const unit of this.units) if (alive(unit.bot.id)) unit.patrol.hears(now, { position: bot.position, reach: action.noise, source });
      }
    }
    const shots: ArmyShot[] = [];
    const jetsChanged = joined ? this.flyJets(dt, now, world, alive, enemies, player, actions, shots) : false;
    return { actions, armyChanged: armyChanged || jetsChanged, shots };
  }

  /** The spiral's fireballs, a step on: what one passes close to it strikes; on the ground it bursts and burns round it. */
  private flySpiral(dt: number, world: CityWorld, targets: readonly CityThreat[]): Action[] {
    const out: Action[] = [];
    const move = DRAGON_SPIRAL_SPEED * dt;
    this.spiral = this.spiral.filter(ball => {
      ball.position = offsetPosition(ball.position, ball.dir.e * move, ball.dir.n * move);
      ball.altitude += ball.dir.u * move;
      ball.travel += move;
      for (const target of targets) {
        const d = eastNorth(ball.position, target.position);
        if (Math.hypot(d.east, d.north, target.altitude - ball.altitude) > SPIRAL_STRIKE) continue;
        out.push({ hit: target, from: ball.position, damage: DRAGON_SPIRAL_HIT });
        return false;
      }
      const ground = world.ground(ball.position, ball.altitude);
      if (ground != null && ball.altitude <= ground) {
        for (const target of targets) {
          if (metersBetween(ball.position, target.position) <= SPIRAL_BLAST && target.altitude - ground < SPIRAL_BLAST) out.push({ hit: target, from: ball.position, damage: DRAGON_SPIRAL_HIT });
        }
        return false;
      }
      return ball.travel < DRAGON_SPIRAL_RANGE;
    });
    return out;
  }
}
