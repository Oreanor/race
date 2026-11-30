import { FIGHTER_ID } from '../Fighter.ts';
import { SAUCER_ID } from '../Saucer.ts';
import { LIZARD_ID, SPIDER_ID } from '../Spider.ts';
import { DINO_ID, MECH_ID, TANK_ID } from '../mech/MechSpec.ts';
import { eastNorth, metersBetween, offsetMeters } from '../meters.ts';
import type { Position } from '../VehicleController.ts';

export const BATTLE_PRIZE = 16_000;
export const BATTLE_VIEW_DISTANCE = 2300;
export const BATTLE_UNITS = new Set([MECH_ID, TANK_ID, SPIDER_ID, FIGHTER_ID, SAUCER_ID, DINO_ID, LIZARD_ID]);
export type BattleTeam = 'blue' | 'red';
export const BATTLE_PAINT = { blue: '#2869d8', red: '#c52d27', white: '#f1f4fa' };

type Place = { position: Position; altitude: number };
export type AirBattleGate = Place & { heading: number };
export type BattleUnit = Place & {
  id: string; carId: string; team: BattleTeam; heading: number; speed: number;
  pitch: number; roll: number; nextShot: number; nextRocket: number;
  home: { side: number; forward: number }; aim: Place | null;
};
export type BattleShot = { from: BattleUnit; to: BattleUnit | null; target: Place; kind: 'gun' | 'laser' | 'rocket'; hit: boolean };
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
const centerUp = (unit: BattleUnit) => air(unit) ? 1.5 : unit.carId === MECH_ID || unit.carId === TANK_ID ? 3.2 : 2.65;

export function airBattleRoute(start: Place, heading: number, terrain: (p: Position) => number | null,
  rooftop: (p: Position) => number | null): AirBattleGate[] {
  let position = start.position;
  return [530, 750, 820].map((distance, index) => {
    heading += index === 1 ? 0.58 : index === 2 ? -0.82 : 0;
    position = along(position, heading, distance);
    const ground = terrain(position) ?? start.altitude - 140;
    const roof = rooftop(position) ?? ground;
    const altitude = Math.min(ground + 310, Math.max(ground + 125, roof + 34, start.altitude - 25 + index * 15));
    return { position, altitude, heading };
  });
}

export function reachesAirBattleGate(player: Place, gate: AirBattleGate) {
  return Math.hypot(metersBetween(player.position, gate.position), player.altitude - gate.altitude) <= 115;
}

export class Battle {
  readonly units: BattleUnit[] = [];
  readonly support: boolean;
  readonly formation: 'column' | 'wedge';
  time = 0;
  private center: Position;
  private heading: number;
  private road: Position[];
  private roadMeter = 0;

  constructor(origin: Place, heading: number, world: BattleWorld, buildRoad: (p: Position, h: number) => Position[],
    private random = Math.random, private airStage: number | null = null) {
    const operation = airStage != null;
    const proposal = along(origin.position, heading + (random() - 0.5) * (operation ? 0.4 : 0.9), (operation ? 370 : 510) + random() * (operation ? 120 : 210));
    const candidateRoad = !operation && random() < 0.48 ? buildRoad(proposal, bearing(proposal, origin.position)) : [];
    this.road = candidateRoad.length > 2 && metersBetween(candidateRoad[0], origin.position) >= 350 ? candidateRoad : [];
    this.formation = this.road.length ? 'column' : 'wedge';
    this.support = random() < 0.55;
    this.center = this.road[0] ?? this.openNear(proposal, heading, world);
    this.heading = bearing(this.center, origin.position);
    const teams = this.support ? ['red', 'blue'] as const : ['red'] as const;
    for (const team of teams) {
      const isRed = team === 'red';
      const types = isRed
        ? [TANK_ID, MECH_ID, SPIDER_ID, airStage === 1 ? FIGHTER_ID : random() < 0.5 ? MECH_ID : TANK_ID, FIGHTER_ID, FIGHTER_ID]
        : [MECH_ID, TANK_ID, SPIDER_ID, FIGHTER_ID];
      const face = this.heading + (isRed ? 0 : Math.PI);
      const base = isRed ? this.center : along(this.center, this.heading, 112, 27);
      types.forEach((carId, i) => {
        const column = isRed && this.formation === 'column';
        const row = Math.floor((i + 1) / 2);
        const home = operation
          ? { side: [0, -54, 68, -148, 156, 32][i], forward: [0, -34, -57, -78, -124, -236][i] }
          : { side: column ? 0 : (i % 2 ? -1 : 1) * row * 10.5, forward: column ? -i * 11 : -row * 12 };
        const position = this.openNear(along(base, face, home.forward, home.side), face, world);
        const ground = world.airFloor(position) ?? origin.altitude - 4;
        this.units.push({ id: `battle-${team}-${i}`, team, carId, position, home, heading: face, speed: 0,
          altitude: carId === FIGHTER_ID
            ? operation ? Math.max(ground + 48, origin.altitude + (i - 4) * 34) : ground + 51 + (i % 2) * 22
            : world.ground(position) ?? ground,
          pitch: 0, roll: 0, aim: null, nextShot: 1 + random(), nextRocket: 4 + random() * 4 });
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
    return point;
  }

  private roadAt(distance: number) {
    let left = distance;
    for (let i = 1; i < this.road.length; i++) {
      const from = this.road[i - 1], to = this.road[i];
      const run = metersBetween(from, to);
      if (left <= run) return along(from, bearing(from, to), Math.max(left, -60));
      left -= run;
    }
    return this.road.at(-1) ?? this.center;
  }

  step(dt: number, player: Place, world: BattleWorld, alive: (id: string) => boolean): BattleShot[] {
    this.time += dt;
    const current = this.units.filter(unit => alive(unit.id));
    const blue = current.filter(unit => unit.team === 'blue');
    const red = current.filter(unit => unit.team === 'red');
    const advanceToward = blue[0]?.position ?? player.position;
    if (this.road.length && this.time < 12) {
      this.roadMeter += dt * 8.2;
      this.center = this.roadAt(this.roadMeter);
      this.heading = bearing(this.center, this.roadAt(this.roadMeter + 8));
    } else {
      this.heading += wrapped(bearing(this.center, advanceToward) - this.heading) * Math.min(1, dt * 1.8);
      if (metersBetween(this.center, advanceToward) > 98) this.center = along(this.center, this.heading, dt * 5.3);
    }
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
      const target: Place = enemy ? { position: enemy.position, altitude: enemy.altitude + centerUp(enemy) } : player;
      unit.aim = target;
      const distance = metersBetween(unit.position, target.position);
      const desired = bearing(unit.position, target.position);
      if (air(unit)) {
        const lane = this.airStage == null ? 0 : Math.sign(unit.home.side) * 0.26 + unit.home.forward * 0.0007;
        const pass = distance < 110 + Math.abs(unit.home.side) * 0.28 ? 1.45 : 0.23;
        const yaw = Math.max(-1.2, Math.min(1.2, wrapped(desired + pass + lane - unit.heading) * 1.8));
        unit.heading += yaw * dt;
        unit.speed = 48;
        unit.position = along(unit.position, unit.heading, unit.speed * dt);
        const floor = world.airFloor(unit.position) ?? unit.altitude - 45;
        const heightLane = this.airStage == null ? 0 : unit.home.side * 0.14;
        const climb = Math.max(-16, Math.min(23, (Math.max(floor + 39, target.altitude + 21 + heightLane) - unit.altitude) * 0.7));
        unit.altitude += climb * dt;
        unit.pitch += (Math.atan2(climb, unit.speed) - unit.pitch) * Math.min(1, dt * 4);
        unit.roll += (yaw * 0.48 - unit.roll) * Math.min(1, dt * 4);
      } else {
        const onRoad = unit.team === 'red' && this.road.length && this.time < 12;
        const inFormation = unit.team === 'red' && distance > 138;
        const loose = this.airStage != null;
        const goal = onRoad ? this.roadAt(this.roadMeter + unit.home.forward)
          : inFormation ? along(this.center, this.heading, unit.home.forward, unit.home.side)
            : loose ? along(target.position, desired + Math.PI, 65 + Math.abs(unit.home.forward) * 0.3, unit.home.side * 0.55) : target.position;
        const wanted = bearing(unit.position, goal);
        const range = metersBetween(unit.position, goal);
        unit.speed = 0;
        if (range > (onRoad || inFormation ? 2.7 : loose ? 8 : 69)) {
          for (const bend of [0, 0.78, -0.78, 1.57, -1.57]) {
            const h = wanted + bend;
            const speed = unit.carId === MECH_ID ? 7 : 10;
            const next = along(unit.position, h, Math.min(range, speed * dt));
            const floor = world.ground(next);
            if (floor == null || Math.abs(floor - unit.altitude) > 2.6) continue;
            if (!world.clear({ position: unit.position, altitude: unit.altitude + 1.2 }, { position: along(next, h, 1.4), altitude: floor + 1.2 })) continue;
            unit.heading += wrapped(h - unit.heading) * Math.min(1, dt * 5);
            unit.position = next;
            unit.altitude = floor;
            unit.speed = speed;
            break;
          }
        } else unit.heading += wrapped(desired - unit.heading) * Math.min(1, dt * 3);
      }
      if (this.time < unit.nextShot || distance > (air(unit) ? 360 : 182) || air(unit) && Math.cos(desired - unit.heading) < 0.58) continue;
      unit.nextShot = this.time + 0.29 + this.random() * 0.31;
      const firePoint = { position: unit.position, altitude: unit.altitude + centerUp(unit) };
      if (!world.clear(firePoint, target)) continue;
      const rocket = unit.carId !== SPIDER_ID && this.time >= unit.nextRocket;
      if (rocket) unit.nextRocket = this.time + 6.5 + this.random() * 4;
      const chance = enemy ? 0.5 : Math.max(0.16, 0.48 - distance / 700);
      shots.push({ from: unit, to: enemy, target, kind: rocket ? 'rocket' : unit.carId === TANK_ID ? 'laser' : 'gun', hit: this.random() < chance });
    }
    return shots;
  }
}
