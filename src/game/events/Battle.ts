import { FIGHTER_ID, FIGHTER_PAINT } from '../Fighter.ts';
import { SAUCER_ID } from '../Saucer.ts';
import { LIZARD_ID, SPIDER_ID } from '../Spider.ts';
import { BEAST_BODY_PAINT, BEAST_PAINT, DINO_GROWTH, DINO_ID, DRAGON_ID, HUNTER_ID, MECH_ID, MILITARY_PAINT, TANK_ID, TANK_SCALE } from '../mech/MechSpec.ts';
import { eastNorth, metersBetween, offsetMeters } from '../meters.ts';
import { seededRandom } from '../../world3d/map/sharedRandom.ts';
import { FIELD_DIAMETER_M, FIELD_EDGE_M, nearestOpen } from './combatField.ts';
import type { Position } from '../VehicleController.ts';

export const BATTLE_PAY_MIN = 25_000;
export const BATTLE_PAY_MAX = 50_000;
const BEASTS = [DINO_ID, SPIDER_ID, LIZARD_ID];
const MILITARY = [MECH_ID, TANK_ID, HUNTER_ID, FIGHTER_ID];
const UNIT_POWER: Record<string, number> = {
  [SPIDER_ID]: 1, [LIZARD_ID]: 1.6, [DINO_ID]: 3.2,
  [MECH_ID]: 1.6, [TANK_ID]: 2.2, [HUNTER_ID]: 2.4, [FIGHTER_ID]: 2,
};

/** Missions that already field a plane get two more, so the air side is part of the fight. */
function morePlanes(ids: string[]) {
  return ids.includes(FIGHTER_ID) ? [...ids, FIGHTER_ID, FIGHTER_ID] : ids;
}

function fillSide(pool: readonly string[], count: number, random: () => number) {
  const shift = Math.floor(random() * pool.length);
  const spun = [...pool.slice(shift), ...pool.slice(0, shift)];
  const out = count >= pool.length ? [...spun] : spun.slice(0, count);
  while (out.length < count) out.push(spun[Math.floor(random() * spun.length)] ?? spun[0]);
  return out;
}

/** The enemy fields four or five. Our side fields two more, so the player sees them in the fight
 * and the monsters are not the larger force. Pay still tracks how much heavier the enemy is.
 * The enemy (red) is the beasts, or, for a player who is a beast (`beast`), the machines. */
export function rollBattleSides(random: () => number, allies: boolean, beast = false) {
  const enemy = 4 + Math.floor(random() * 2);
  const red = morePlanes(fillSide(beast ? MILITARY : BEASTS, enemy, random));
  const blue = allies ? morePlanes(fillSide(beast ? BEASTS : MILITARY, enemy + 2, random)) : [];
  const power = (ids: string[]) => ids.reduce((sum, id) => sum + (UNIT_POWER[id] ?? 1), 0);
  const pressure = Math.max(0, Math.min(1, (power(red) - power(blue) + 8) / 18));
  const prize = Math.round((BATTLE_PAY_MIN + pressure * (BATTLE_PAY_MAX - BATTLE_PAY_MIN)) / 1000) * 1000;
  return { red, blue, prize };
}

/** `beast`: the player is one of the beasts, and fights on their side against the machines.
 * Allies always come, on the ground as well as in the air: the player is not left to the monsters. */
export function battlePlan(seed: number, _air: boolean, beast = false) {
  const random = seededRandom(seed);
  return { allies: true, ...rollBattleSides(random, true, beast) };
}
/** The beasts' side: the creatures, the dragon among them. */
export function isBeast(id: string | undefined) {
  return id === DINO_ID || id === SPIDER_ID || id === LIZARD_ID || id === DRAGON_ID;
}
export const BATTLE_VIEW_DISTANCE = 2300;
export const BATTLE_UNITS = new Set([MECH_ID, TANK_ID, HUNTER_ID, SPIDER_ID, FIGHTER_ID, SAUCER_ID, DINO_ID, LIZARD_ID]);
export type BattleTeam = 'blue' | 'red';
/** team colours for the HUD only (bars, roster, markers): the units themselves keep their own paint */
export const BATTLE_PAINT = { blue: MILITARY_PAINT, red: BEAST_PAINT };

/** The units keep their body paint in battle, with team colors on the markers. */
export function factionPaint(id: string) {
  if (id === FIGHTER_ID) return FIGHTER_PAINT;
  if (id === MECH_ID || id === TANK_ID || id === HUNTER_ID) return MILITARY_PAINT;
  if (id === SPIDER_ID || id === LIZARD_ID || id === DINO_ID) return BEAST_BODY_PAINT;
  return null;
}

type Place = { position: Position; altitude: number };
export type BattleUnit = Place & {
  id: string; carId: string; team: BattleTeam; heading: number; speed: number;
  pitch: number; roll: number; nextShot: number; nextRocket: number;
  home: { side: number; forward: number; up: number }; aim: Place | null;
  /** Stay on one side of an obstacle until the next clear path. */
  sidestep?: number; flankUntil?: number; hidden?: boolean;
};
export type BattleWeapon = 'gun' | 'laser' | 'rocket' | 'flame' | 'eyes' | 'fireball';
export type BattleShot = { from: BattleUnit; to: BattleUnit | null; target: Place; kind: BattleWeapon; hit: boolean };
type BattleWorld = {
  ground(point: Position): number | null;
  airFloor(point: Position): number | null;
  clear(from: Place, to: Place): boolean;
};

const bearing = (from: Position, target: Position) => {
  const { east, north } = eastNorth(from, target);
  return Math.atan2(east, north);
};
const along = (p: Position, heading: number, forward: number, side = 0) =>
  offsetMeters(p, Math.sin(heading) * forward + Math.cos(heading) * side, Math.cos(heading) * forward - Math.sin(heading) * side);
const wrapped = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));
const air = (unit: BattleUnit) => unit.carId === FIGHTER_ID;
/** the Hunter hangs over the fight: this high over the ground or the roofs (m), this fast (m/s), this far off its foe (m) */
const hovers = (unit: BattleUnit) => unit.carId === HUNTER_ID;
const HOVER_UP = 30, HOVER_SPEED = 26, HOVER_HOLD = 150;
const centerUp = (unit: BattleUnit) => air(unit) ? 1.5 : hovers(unit) ? 3 : unit.carId === TANK_ID ? 3.2 * TANK_SCALE
  : unit.carId === DINO_ID ? 30 * DINO_GROWTH : unit.carId === MECH_ID ? 3.2 : 2.65;

/** Square patch of `span` metres (160–300): a group spread out, not a crowd to shoot into. */
function patchSlot(index: number, count: number, span: number) {
  const cols = Math.max(1, Math.ceil(Math.sqrt(count)));
  const rows = Math.ceil(count / cols);
  const col = index % cols;
  const row = Math.floor(index / cols);
  return {
    side: (col - (cols - 1) / 2) * (cols > 1 ? span / (cols - 1) : 0),
    forward: (row - (rows - 1) / 2) * (rows > 1 ? span / (rows - 1) : 0),
  };
}

/** The gap between the front ranks where the two sides stop and trade fire (m). */
const BATTLE_STANDOFF_M = 150;
/** A lone group stops this far from the player (m): the near edge of the field, not on top of you. */
const LONE_HOLD_M = 300;
/** In the fight a ground unit closes only to this range of its enemy (m)… */
const ENGAGE_M = 130;
/** …and fires from up to this far (m). */
const GROUND_RANGE_M = 220;

export class Battle {
  readonly units: BattleUnit[] = [];
  readonly support: boolean;
  readonly prize: number;
  time = 0;
  /** Footprint of each group, metres. The open ground between them is wider. */
  private span: number;
  /** Points from the player toward the far (red) group. */
  private axis: number;
  private redAnchor: Position;
  private blueAnchor: Position | null;

  constructor(origin: Place, heading: number, world: BattleWorld, _buildRoad: (p: Position, h: number) => Position[],
    private random = Math.random,
    planned?: { red: string[]; blue: string[]; prize: number; allies: boolean }) {
    this.support = planned ? planned.allies : random() < 0.55;
    const sides = planned ?? rollBattleSides(random, this.support);
    this.prize = sides.prize;
    // Both sides stand in one disk about a kilometre across, ahead of whoever joined.
    // The near edge of that disk is FIELD_EDGE_M out, so the player is outside the crossfire.
    this.span = sides.blue.length ? 360 : 720;
    this.axis = heading + (random() - 0.5) * 0.2;
    const allyDist = FIELD_EDGE_M + this.span / 2;
    const enemyDist = sides.blue.length ? FIELD_EDGE_M + FIELD_DIAMETER_M - this.span / 2 : allyDist;
    this.blueAnchor = sides.blue.length ? along(origin.position, this.axis, allyDist) : null;
    this.redAnchor = along(origin.position, this.axis, enemyDist);
    const lineups = { red: sides.red, blue: sides.blue } as const;
    for (const team of ['red', 'blue'] as const) {
      const types = lineups[team];
      const anchor = team === 'red' ? this.redAnchor : this.blueAnchor;
      if (!types.length || !anchor) continue;
      const face = this.axis + (team === 'red' ? Math.PI : 0);
      types.forEach((carId, i) => {
        const slot = patchSlot(i, types.length, this.span);
        const home = { ...slot, up: carId === FIGHTER_ID ? 42 + i * 32 : carId === HUNTER_ID ? HOVER_UP + (i % 3) * 6 : 0 };
        const position = this.openNear(along(anchor, this.axis, home.forward, home.side), face, world);
        const ground = world.airFloor(position) ?? origin.altitude - 4;
        this.units.push({ id: `battle-${team}-${i}`, team, carId, position, home, heading: face, speed: 0,
          altitude: carId === FIGHTER_ID || carId === HUNTER_ID ? ground + home.up : world.ground(position) ?? ground,
          pitch: 0, roll: 0, aim: null, nextShot: 1 + this.random(), nextRocket: 4 + this.random() * 4 });
      });
    }
  }

  private openNear(point: Position, heading: number, world: BattleWorld) {
    if (world.ground(point) != null) return point;
    for (const distance of [7, 15, 29, 51, 82]) {
      for (let i = 0; i < 8; i++) {
        const alternate = along(point, heading + i * Math.PI / 4, distance);
        if (world.ground(alternate) != null) return alternate;
      }
    }
    // a wide river or the sea there: onto its bank
    return nearestOpen(point, heading, p => world.ground(p) != null) ?? point;
  }

  /** Where the marching stops: the centres this far apart, the front ranks about BATTLE_STANDOFF_M. */
  private get hold() { return this.span + BATTLE_STANDOFF_M; }

  /** Slide each group toward the other until the front ranks are in range. A lone red group comes at the player. */
  private closeGroups(dt: number, player: Place, blueAlive: boolean, redAlive: boolean) {
    if (this.blueAnchor && blueAlive && redAlive) {
      const dist = metersBetween(this.redAnchor, this.blueAnchor);
      const hold = this.hold;
      if (dist > hold) {
        const step = Math.min(dt * 5, (dist - hold) / 2);
        this.redAnchor = along(this.redAnchor, this.axis + Math.PI, step);
        this.blueAnchor = along(this.blueAnchor, this.axis, step);
      }
      return;
    }
    if (!redAlive) return;
    const dist = metersBetween(this.redAnchor, player.position);
    if (dist > LONE_HOLD_M) {
      const h = bearing(this.redAnchor, player.position);
      this.redAnchor = along(this.redAnchor, h, Math.min(dt * 5, dist - LONE_HOLD_M));
    }
  }

  step(dt: number, player: Place, world: BattleWorld, alive: (id: string) => boolean): BattleShot[] {
    this.time += dt;
    const current = this.units.filter(unit => alive(unit.id));
    const blue = current.filter(unit => unit.team === 'blue');
    const red = current.filter(unit => unit.team === 'red');
    this.closeGroups(dt, player, blue.length > 0, red.length > 0);
    const holdShape = this.blueAnchor && blue.length
      ? metersBetween(this.redAnchor, this.blueAnchor) > this.hold + 5
      : metersBetween(this.redAnchor, player.position) > LONE_HOLD_M + 5;
    const shots: BattleShot[] = [];
    for (const unit of current) {
      const opponents = unit.team === 'blue' ? red : blue;
      let enemy: BattleUnit | null = null;
      let closest = unit.team === 'red' ? metersBetween(unit.position, player.position) * (blue.length ? 1.3 : 1) : Infinity;
      for (const other of opponents) {
        const range = metersBetween(unit.position, other.position) + Math.abs(unit.altitude - other.altitude) * 0.6;
        if (range < closest) { closest = range; enemy = other; }
      }
      if (!enemy && unit.team === 'blue') continue;
      let target: Place = enemy ? { position: enemy.position, altitude: enemy.altitude + centerUp(enemy) } : player;
      unit.aim = target;
      let distance = metersBetween(unit.position, target.position);
      const desired = bearing(unit.position, target.position);
      const anchor = unit.team === 'red' ? this.redAnchor : this.blueAnchor ?? this.redAnchor;
      const slot = along(anchor, this.axis, unit.home.forward, unit.home.side);
      const marching = holdShape && distance > GROUND_RANGE_M;
      if (air(unit)) {
        const goal = marching ? slot : target.position;
        const wanted = distance < 110 ? desired + Math.PI : bearing(unit.position, goal);
        const yaw = Math.max(-1.15, Math.min(1.15, wrapped(wanted - unit.heading) * 1.7));
        unit.heading += yaw * dt;
        const gap = metersBetween(unit.position, goal);
        unit.speed = marching && gap < 36 ? 14 : 46;
        unit.position = along(unit.position, unit.heading, unit.speed * dt);
        const floor = world.airFloor(unit.position) ?? unit.altitude - 45;
        const climb = Math.max(-16, Math.min(22, (Math.max(floor + 34, floor + unit.home.up) - unit.altitude) * 0.7));
        unit.altitude += climb * dt;
        unit.pitch += (Math.atan2(climb, Math.max(unit.speed, 8)) - unit.pitch) * Math.min(1, dt * 4);
        unit.roll += (yaw * 0.45 - unit.roll) * Math.min(1, dt * 4);
      } else if (hovers(unit)) {
        // over the houses straight to its place, then it hangs at its range from the foe, sliding round it
        const goal = marching ? slot : target.position;
        const gap = metersBetween(unit.position, goal);
        const side = unit.sidestep ??= unit.home.side < 0 ? -1 : 1;
        const near = !marching && distance < HOVER_HOLD + 40;
        const wanted = marching ? bearing(unit.position, goal) : near
          ? desired + side * (Math.PI / 2 + Math.max(-0.7, Math.min(0.7, (HOVER_HOLD - distance) / 50))) : desired;
        unit.speed = marching && gap < 6 ? 0 : near ? HOVER_SPEED * 0.3 : HOVER_SPEED;
        // it flies with its nose where it goes, and turns it to the foe once it holds
        const facing = near ? desired : wanted;
        unit.heading += wrapped(facing - unit.heading) * Math.min(1, dt * 1.6);
        unit.position = along(unit.position, wanted, unit.speed * dt);
        const floor = world.airFloor(unit.position) ?? unit.altitude - unit.home.up;
        unit.altitude += (floor + unit.home.up - unit.altitude) * Math.min(1, dt * 0.9);
      } else {
        const goal = marching ? slot : target.position;
        const retreat = distance < 45;
        const holdRange = unit.team === 'red' && !enemy ? 60 : ENGAGE_M;
        const range = metersBetween(unit.position, goal);
        const side = unit.sidestep ??= unit.home.side < 0 ? -1 : 1;
        const circle = !retreat && distance <= holdRange + 12;
        const wanted = retreat ? desired + Math.PI : circle
          ? desired + side * (Math.PI / 2 + Math.max(-0.65, Math.min(0.65, (holdRange - distance) / 35)))
          : bearing(unit.position, goal);
        unit.speed = 0;
        if (!marching || range > 4) {
          // A short probe along the wall prevents alternating left/right on successive frames.
          const bypass = this.time < (unit.flankUntil ?? 0);
          for (const bend of bypass ? [side * 1.6, side * 0.8, 0, -side * 1.6, Math.PI]
            : [0, side * 0.78, -side * 0.78, side * 1.6, -side * 1.6, Math.PI]) {
            const h = wanted + bend;
            const speed = circle && !unit.hidden ? 4 : unit.carId === MECH_ID ? 7 : 10;
            const next = along(unit.position, h, speed * dt);
            const floor = world.ground(next);
            if (floor == null || Math.abs(floor - unit.altitude) > 2.6) continue;
            if (!world.clear({ position: unit.position, altitude: unit.altitude + 1.2 }, { position: along(next, h, 1.4), altitude: floor + 1.2 })) continue;
            if (!bypass && Math.abs(bend) > 1.5) {
              unit.sidestep = Math.sign(bend);
              unit.flankUntil = this.time + 1.15;
            }
            unit.heading += wrapped(h - unit.heading) * Math.min(1, dt * 5);
            unit.position = next;
            unit.altitude = floor;
            unit.speed = speed;
            break;
          }
        } else unit.heading += wrapped(desired - unit.heading) * Math.min(1, dt * 3);
      }
      if (this.time < unit.nextShot || distance > (air(unit) || hovers(unit) ? 360 : GROUND_RANGE_M) || air(unit) && Math.cos(desired - unit.heading) < 0.58) continue;
      unit.nextShot = this.time + 0.29 + this.random() * 0.31;
      const firePoint = { position: unit.position, altitude: unit.altitude + centerUp(unit) };
      unit.hidden = !world.clear(firePoint, target);
      if (unit.hidden) {
        // A nearer opponent behind a house should not monopolise the whole fight.
        const alternate = opponents.find(other => other !== enemy &&
          metersBetween(unit.position, other.position) < (air(unit) ? 360 : GROUND_RANGE_M) &&
          (!air(unit) || Math.cos(bearing(unit.position, other.position) - unit.heading) >= 0.58) &&
          world.clear(firePoint, { position: other.position, altitude: other.altitude + centerUp(other) }));
        if (!alternate) continue;
        enemy = alternate;
        target = unit.aim = { position: enemy.position, altitude: enemy.altitude + centerUp(enemy) };
        distance = metersBetween(unit.position, target.position);
      }
      const rocket = unit.carId !== SPIDER_ID && unit.carId !== LIZARD_ID && this.time >= unit.nextRocket;
      if (rocket) unit.nextRocket = this.time + 6.5 + this.random() * 4;
      const chance = enemy ? 0.5 : Math.max(0.16, 0.48 - distance / 700);
      const kind = rocket ? 'rocket' : unit.carId === DINO_ID ? (distance > 135 || this.random() < 0.55 ? 'eyes' : 'flame')
        : unit.carId === LIZARD_ID ? 'fireball'
        : unit.carId === TANK_ID || unit.carId === MECH_ID || unit.carId === HUNTER_ID || unit.carId === SPIDER_ID ? 'laser' : 'gun';
      shots.push({ from: unit, to: enemy, target, kind, hit: this.random() < chance });
    }
    return shots;
  }
}
