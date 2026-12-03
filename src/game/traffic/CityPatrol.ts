import { eastNorth, metersBetween } from '../meters.ts';
import { Spider, LIZARD_ID, SPIDER_ID, SPIDER_WALL_STANDOFF, type LizardWallGrip } from '../Spider.ts';
import { BATTLE_TANK_ID, DINO_CHASSIS, DINO_GROWTH, DINO_ID, DRAGON_ARRIVAL_MS, DRAGON_ID, DRAGON_SCALE, DRAGON_SPEED, DRAGON_STEP_HEIGHT, TANK_ID, trackedOf, WORM_ID, WORM_RADIUS, WORM_SPEED, WORM_TURN_RATE } from '../mech/MechSpec.ts';
import { WORM_PEEK_S } from '../mech/Worm.ts';
import { DinoFootContacts } from '../mech/DinoFootContacts.ts';
import { offsetPosition, type Position } from '../VehicleController.ts';
import { trafficBotKeys, type TrafficBot, type TrafficRoadNetwork } from '../TrafficBots.ts';

export const isCityRaider = (car: string) => car === SPIDER_ID || car === LIZARD_ID || car === DINO_ID || car === DRAGON_ID || car === WORM_ID;
export type CityShot = { point: Position; altitude: number; seq: number; victim?: string; kind?: 'eyes' | 'bite' };
/** `arrival`: how far a dragon is through its drop out of the portal (0…1); `portal`: where the portal hangs. */
export type CityPose = { altitude: number; pitch: number; shot?: CityShot; grip?: LizardWallGrip; web?: Pick<CityShot, 'point' | 'altitude'>;
  arrival?: number; portal?: { position: Position; altitude: number };
  /** a worm's burrowing: under the ground, a count of its dives and surfacings, how far it is up out of a hole (0…1) and a count of those */
  worm?: { under: boolean; seq: number; peek: number; peekSeq: number } };
/** A boss worm: how long it crawls before it bores down, how long it may hunt under the ground, and how long it stays up spitting (ms). */
const WORM_CRAWL_MS = 6500;
const WORM_HUNT_MS = 11000;
const WORM_SPIT_MS = 4600;
/** it comes up half way this close to what it hunts (m) */
const WORM_STRIKE_RANGE = 40;
/** Of a dragon's drop: the portal opens until this share of DRAGON_ARRIVAL_MS, the dragon lands at DRAGON_LANDS. */
export const DRAGON_PORTAL_OPEN = 0.17;
export const DRAGON_LANDS = 0.8;
export type CityThreat = { id: string; position: Position; altitude: number; player?: boolean };
type Wall = { point: Position; altitude: number; normal: readonly [number, number, number] };
export type CityWorld = {
  ground: (p: Position, altitude: number) => number | null;
  roof: (p: Position) => number | null;
  wall: (from: Position, to: Position, altitude: number, toAltitude?: number) => Wall | null;
  breakProps: (from: Position, to: Position, altitude: number) => void;
};
const ahead = (p: Position, angle: number, m: number) => offsetPosition(p, Math.sin(angle) * m, Math.cos(angle) * m);
const unit = (v: number) => Math.max(0, Math.min(1, v));

export class CityPatrol {
  pose: CityPose;
  private spider: Spider | null;
  private feet: DinoFootContacts | null;
  private webPull: { wall: Wall; from: Position; altitude: number; base: number; roof: number; start: number } | null = null;
  private eyeShot = true;
  private climb: { wall: Wall; until: number; base: number; down: boolean; staged: boolean } | null = null;
  private lookAt = 0;
  private fireAt = 0;
  private crushAt = 0;
  private retreatUntil = 0;
  private stalled = 0;
  private routeSightAt = 0;
  private nextWarningAt = 0;
  private clearRoute = false;
  private attacker: { id: string; until: number } | null = null;
  private dragon: boolean;
  /** a mech worm: it crawls the streets at a steady pace and spits fireballs */
  private worm: boolean;
  private arrival: { start: number; ground: number; height: number } | null = null;
  /** the worm: crawling about, hunting under the ground, or up half way out of a hole, spitting */
  private burrow = { mode: 'crawl' as 'crawl' | 'under' | 'peek', until: 0, seq: 0, peek: 0, peekSeq: 0, side: 0 };

  constructor(private bot: TrafficBot, altitude: number, private invasion = false, drop?: { start: number; height: number }) {
    this.pose = { altitude, pitch: 0 };
    this.dragon = bot.car.id === DRAGON_ID;
    this.worm = bot.car.id === WORM_ID;
    if (drop) {
      this.arrival = { start: drop.start, ground: altitude, height: drop.height };
      this.pose = { altitude: altitude + drop.height, pitch: 0, arrival: 0, portal: { position: [...bot.position], altitude: altitude + drop.height } };
    }
    this.spider = bot.car.id === SPIDER_ID || bot.car.id === LIZARD_ID ? new Spider() : null;
    this.feet = bot.car.id === DINO_ID ? new DinoFootContacts() : null;
  }

  attackedBy(id: string, now: number) {
    if (this.attacker?.id !== id || now >= this.attacker.until) {
      this.fireAt = Math.min(this.fireAt, now + 300);
      this.routeSightAt = 0;
    }
    this.attacker = { id, until: now + 8000 };
    if (this.climb && !this.invasion) this.climb.down = true;
  }

  private keysToward(p: Position, stop = 0) {
    const { controller: body } = this.bot;
    const delta = eastNorth(body.position, p);
    const angle = Math.atan2(delta.east, delta.north) - body.heading;
    const error = Math.atan2(Math.sin(angle), Math.cos(angle));
    const keys = new Set<string>();
    if (Math.abs(error) > 0.06) keys.add(error > 0 ? 'KeyD' : 'KeyA');
    if (Math.abs(error) < 0.45 && Math.hypot(delta.east, delta.north) > stop) keys.add('KeyW');
    return keys;
  }

  /**
   * The worm boss: it crawls a while, bores into the ground, makes straight for what it hunts under
   * everything, comes up half way beside it roaring and spits fireballs, then climbs right out and
   * crawls on till it bores down again somewhere near. True while it is not simply crawling.
   */
  private wormBurrows(dt: number, now: number, world: CityWorld, target: CityThreat | undefined) {
    const b = this.burrow;
    const body = this.bot.controller;
    if (!b.until) b.until = now + WORM_CRAWL_MS * 0.6 + this.bot.routeSeed % 3000;
    const free = (p: Position) => world.ground(p, this.pose.altitude) != null && world.roof(p) == null;
    const face = (p: Position, rate: number) => {
      const d = eastNorth(body.position, p);
      const error = Math.atan2(d.east, d.north) - body.heading;
      body.heading += Math.max(-rate * dt, Math.min(rate * dt, Math.atan2(Math.sin(error), Math.cos(error))));
      return Math.hypot(d.east, d.north);
    };
    if (b.mode === 'crawl' && now >= b.until && target && b.peek === 0 && free(body.position)) {
      b.mode = 'under';
      b.seq++;
      b.until = now + WORM_HUNT_MS;
      // it comes up on another side of its prey: across from where it went down, a little to one side
      const from = eastNorth(target.position, body.position);
      b.side = Math.atan2(from.east, from.north) + Math.PI + (this.bot.routeSeed + b.seq) % 2 * 1.4 - 0.7;
    }
    if (b.mode === 'under') {
      const spot = target ? offsetPosition(target.position, Math.sin(b.side) * WORM_STRIKE_RANGE * 0.75, Math.cos(b.side) * WORM_STRIKE_RANGE * 0.75) : null;
      const range = spot ? face(spot, 1.6) : Infinity;
      if ((range < 5 || now >= b.until) && free(body.position)) {
        b.mode = 'peek';
        b.peekSeq++;
        b.until = now + WORM_SPIT_MS;
        this.fireAt = now + 650;
        body.speed = 0;
      } else {
        body.speed = WORM_SPEED * (range < 20 ? 0.35 : 0.6);
        const move = body.speed * dt;
        body.position = offsetPosition(body.position, Math.sin(body.heading) * move, Math.cos(body.heading) * move);
        body.distance += move;
        this.pose.altitude = world.ground(body.position, this.pose.altitude) ?? this.pose.altitude;
      }
    } else if (b.mode === 'peek') {
      body.speed = 0;
      if (target) face(target.position, 0.9);
      // done spitting: out of the hole it climbs and crawls off, to bore down again elsewhere
      if (now >= b.until) {
        b.mode = 'crawl';
        b.seq++;
        b.until = now + WORM_CRAWL_MS + this.bot.routeSeed % 2500;
      }
    }
    b.peek = unit(b.peek + (b.mode === 'peek' ? 1 : -1) * dt / WORM_PEEK_S);
    this.pose.worm = { under: b.mode !== 'crawl', seq: b.seq, peek: b.peek, peekSeq: b.peekSeq };
    return b.mode !== 'crawl';
  }

  private findWall(world: CityWorld, height: number, range: number) {
    const { position, heading } = this.bot.controller;
    for (const turn of [0, -0.55, 0.55, -1.08, 1.08]) {
      const hit = world.wall(position, ahead(position, heading + turn, range), height);
      if (hit && hit.normal[1] === 0) return hit;
    }
    return null;
  }

  step(dt: number, now: number, network: TrafficRoadNetwork, world: CityWorld,
    enemies: readonly CityThreat[], threat: (id: string) => CityThreat | undefined = () => undefined, civilians: readonly CityThreat[] = []) {
    const { bot, spider, feet, dragon, worm } = this;
    const body = bot.controller;
    const before = body.position;
    // out of the portal: it opens, the dragon comes down through it on beating wings, straight down,
    // easing off as it nears the ground, and lands on all fours; nothing else meanwhile
    if (this.arrival) {
      const { start, ground, height } = this.arrival;
      const t = Math.max(0, (now - start) / DRAGON_ARRIVAL_MS);
      const fall = unit((t - DRAGON_PORTAL_OPEN) / (DRAGON_LANDS - DRAGON_PORTAL_OPEN));
      this.pose.altitude = ground + height * (1 - fall * fall * (3 - 2 * fall));
      this.pose.arrival = Math.min(1, t);
      body.speed = 0;
      if (t >= 1) { this.arrival = null; this.pose.portal = undefined; this.fireAt = now + 1200; }
      return {};
    }
    const giant = feet != null || dragon || worm;
    const raider = isCityRaider(bot.car.id);
    const retaliation = this.attacker && now < this.attacker.until ? threat(this.attacker.id) : undefined;
    if (spider?.climbing === false && now >= Math.max(this.lookAt, this.retreatUntil) && !this.climb && !this.webPull) {
      this.lookAt = now + (this.invasion ? 1150 : 1650);
      const webWall = bot.car.id === SPIDER_ID ? this.findWall(world, this.pose.altitude + 7, 76) : null;
      const webRoof = webWall && world.roof(offsetPosition(webWall.point, -webWall.normal[0], -webWall.normal[2]));
      const webBase = webWall && world.ground(offsetPosition(webWall.point, webWall.normal[0], webWall.normal[2]), this.pose.altitude);
      const obstruction = webWall && world.wall(before, webWall.point, this.pose.altitude + 2, webWall.altitude);
      if (webWall && webRoof != null && webBase != null && webRoof > this.pose.altitude + 9 && metersBetween(before, webWall.point) > 5
        && (!obstruction || metersBetween(obstruction.point, webWall.point) < 2)) {
        this.webPull = { wall: webWall, from: [...before], altitude: this.pose.altitude, base: webBase, roof: webRoof, start: now };
      }
      const wall = this.webPull ? null : this.findWall(world, this.pose.altitude + 1.4, 28);
      if (wall) {
        const inside = offsetPosition(wall.point, -wall.normal[0] * 0.85, -wall.normal[2] * 0.85);
        if ((world.roof(inside) ?? -Infinity) >= this.pose.altitude + 11) {
          this.climb = { wall, until: now + 9500, base: this.pose.altitude, down: false, staged: false };
        }
      }
    }
    if (spider && this.webPull) {
      const { wall, from, altitude, base, roof, start } = this.webPull;
      const progress = Math.max(0, Math.min(1, (now - start - 100) / 780));
      const ease = progress * progress * (3 - 2 * progress);
      const stand = offsetPosition(wall.point, wall.normal[0] * SPIDER_WALL_STANDOFF, wall.normal[2] * SPIDER_WALL_STANDOFF);
      const travel = eastNorth(from, stand);
      body.position = offsetPosition(from, travel.east * ease, travel.north * ease);
      body.heading = Math.atan2(-wall.normal[0], -wall.normal[2]);
      body.speed = 0;
      this.pose.altitude = altitude + (wall.altitude - altitude) * ease;
      this.pose.pitch = ease * 0.8;
      this.pose.web = { point: wall.point, altitude: wall.altitude };
      if (progress === 1) {
        this.pose.altitude = spider.attachWeb(body, wall.point, wall.altitude, wall.normal, roof, base) ?? this.pose.altitude;
        this.climb = { wall, base, until: now + 3500, down: false, staged: true };
        this.webPull = null;
        this.pose.web = undefined;
      }
      bot.position = body.position;
      bot.heading = body.heading;
      return {};
    }
    let enemy = retaliation;
    if (!enemy) {
      let distance = dragon ? 420 : this.invasion ? 215 : 160;
      for (const target of enemies) {
        const d = metersBetween(before, target.position);
        if (d < distance) { enemy = target; distance = d; }
      }
    }
    const player = this.invasion ? threat('player') : undefined;
    if (!enemy && player && metersBetween(before, player.position) < (!raider ? 440 : dragon ? 520 : feet || worm ? 230 : 140)) enemy = player;
    // the worm hunts under the ground and comes up out of it; crawling, it goes about like the rest
    const burrowing = worm && this.wormBurrows(dt, now, world, enemy ?? player);
    let keys: Set<string>;
    if (enemy && now >= this.routeSightAt) {
      this.routeSightAt = now + 320;
      const range = metersBetween(before, enemy.position);
      this.clearRoute = range < 130 && !world.wall(before, enemy.position, this.pose.altitude + 0.8);
      if (!this.clearRoute && (!bot.goal || metersBetween(bot.goal, enemy.position) > 30)) {
        bot.goal = enemy.position;
        bot.routeIndex = bot.route.length;
      }
    }
    if (spider && this.climb) {
      const climb = this.climb;
      if (spider.climbing) {
        if (this.pose.altitude >= climb.base + (this.invasion ? 19 : 9) || now > climb.until) climb.down = true;
        keys = new Set([climb.down ? 'KeyS' : 'KeyW']);
      } else if (!climb.down && now < climb.until) {
        const { point, normal } = climb.wall;
        const staging = offsetPosition(point, normal[0] * 6.7, normal[2] * 6.7);
        if (metersBetween(before, staging) < 1.4) climb.staged = true;
        keys = this.keysToward(climb.staged ? offsetPosition(point, -normal[0], -normal[2]) : staging);
      } else {
        this.climb = null;
        this.lookAt = now + 5500;
        this.retreatUntil = now + 950;
        bot.routeIndex = bot.route.length;
        keys = new Set(['KeyS']);
      }
    } else if (spider && now < this.retreatUntil) keys = new Set(['KeyS']);
    else keys = enemy && (dragon || this.clearRoute) && metersBetween(before, enemy.position) < (dragon ? 600 : 115)
      ? this.keysToward(enemy.position, dragon ? 9 * DRAGON_SCALE : worm ? 45 : 19) : trafficBotKeys(bot, network);

    if (spider) {
      const previousAltitude = this.pose.altitude;
      if (bot.car.id === LIZARD_ID && !this.climb && this.stalled > 0.50 && keys.has('KeyW')) keys.add('Space');
      this.pose.altitude = spider.step(dt, body, this.pose.altitude, keys, world, bot.car.id === LIZARD_ID, this.invasion ? 16 : 10);
      this.pose.pitch = spider.pitch;
      this.pose.grip = spider.wallGrip;
      if (!spider.climbing && keys.has('KeyW') && metersBetween(before, body.position) < dt * 0.35
        && Math.abs(this.pose.altitude - previousAltitude) < 0.02) this.stalled += dt;
      else this.stalled = 0;
      if (this.stalled > 0.9) {
        this.climb = null;
        this.retreatUntil = now + 1000;
        this.lookAt = now + 4000;
        bot.routeIndex = bot.route.length;
      }
    } else if (!burrowing) {
      if (trackedOf(bot.car.id)) body.driveTracks(dt, keys, bot.car.id === TANK_ID ? 8 : 10, bot.car.acceleration);
      else if (dragon) body.walk(dt, keys, DRAGON_SPEED, 0.45, 1, 0, false, 1.1);
      else if (worm) body.walk(dt, keys, WORM_SPEED * 0.55, WORM_TURN_RATE, 1, 0, false, 2);
      else body.walk(dt, keys, feet ? DINO_CHASSIS.speed : 5, 1.15, 1, 0, false, 4);
      const wall = metersBetween(before, body.position) > 0.03
        ? world.wall(before, body.position, this.pose.altitude + (dragon ? DRAGON_STEP_HEIGHT : feet || worm ? 3 : 0.8)) : null;
      const ground = world.ground(body.position, this.pose.altitude);
      if (wall || ground == null) {
        body.position = before;
        body.speed = 0;
        bot.routeIndex = bot.route.length;
      } else if (dragon) {
        // it walks over the houses: onto any roof within a step, eased so the body does not jump
        const roof = world.roof(body.position);
        const floor = roof != null && roof - this.pose.altitude < DRAGON_STEP_HEIGHT ? Math.max(ground, roof) : ground;
        this.pose.altitude += (floor - this.pose.altitude) * Math.min(1, dt * 2.5);
      } else this.pose.altitude = ground;
    }
    bot.position = body.position;
    bot.heading = body.heading;

    let stomp: ReturnType<DinoFootContacts['step']> | undefined;
    if (feet && now >= this.crushAt) {
      this.crushAt = now + 65;
      stomp = feet.step(0.065, body.position, body.heading, this.pose.altitude, false, p => world.ground(p, this.pose.altitude));
      if (metersBetween(before, body.position) > 0.03) world.breakProps(before, ahead(body.position, body.heading, 5 * DINO_GROWTH), this.pose.altitude);
    }
    let hit: CityThreat | undefined;
    // the worm spits only above the ground: crawling, or (faster) up half way out of a hole
    const spitting = this.burrow.mode === 'peek' && this.burrow.peek > 0.85;
    if (now >= this.fireAt && !(worm && burrowing && !spitting)) {
      this.fireAt = now + (dragon ? 700 : worm ? spitting ? 420 : 950 : feet ? 490 : this.invasion ? 550 + bot.routeSeed % 180 : 850);
      const muzzle = this.pose.altitude + (dragon ? 9 * DRAGON_SCALE : worm ? spitting ? 20 : WORM_RADIUS : feet ? 26 * DINO_GROWTH : 2.1);
      let civilian: CityThreat | undefined;
      let civilianRange = dragon ? 300 : feet || worm ? 180 : 92;
      if (raider) for (const car of civilians) {
        const distance = metersBetween(body.position, car.position);
        if (distance <= (giant ? 9 : 3) || distance >= civilianRange
          || world.wall(body.position, car.position, muzzle, car.altitude)) continue;
        civilian = car;
        civilianRange = distance;
      }
      const nearbyPlayer = !enemy && raider && now >= this.nextWarningAt ? threat('player') : undefined;
      const priority = enemy ?? (nearbyPlayer && metersBetween(body.position, nearbyPlayer.position) < 37 ? nearbyPlayer : undefined);
      const priorityRange = priority ? metersBetween(body.position, priority.position) : Infinity;
      const reach = dragon ? 330 : feet || worm ? 210 : 130;
      const cover = priority && priorityRange < reach && !dragon ? world.wall(body.position, priority.position, muzzle, priority.altitude) : null;
      const mark = priority && priorityRange < reach && (!cover || metersBetween(cover.point, priority.position) < 2)
        ? priority : civilian;
      if (mark) {
        const eyes = feet && (this.eyeShot || metersBetween(body.position, mark.position) > 140);
        if (feet) this.eyeShot = !this.eyeShot;
        const miss = this.invasion && mark.player && ((Math.floor(now) + bot.routeSeed) % 11 < 4);
        const point = miss ? offsetPosition(mark.position, 5, -4) : mark.position;
        // the dragon bites what its necks reach, and breathes fire at the rest
        const bite = dragon && metersBetween(body.position, mark.position) < 13 * DRAGON_SCALE;
        this.pose.shot = { point, altitude: mark.altitude, seq: Math.floor(now), victim: !miss && mark.player ? mark.id : undefined,
          kind: eyes ? 'eyes' : bite ? 'bite' : undefined };
        if (!miss) hit = mark;
        if (!enemy) this.nextWarningAt = now + 4300;
      } else if (raider) {
        const range = dragon ? 250 : worm ? 90 : feet ? 58 * DINO_GROWTH : 55;
        const facade = this.findWall(world, muzzle, range) ?? this.findWall(world, this.pose.altitude + 1.8, range);
        const point = facade?.point ?? (dragon ? ahead(body.position, body.heading, 18 * DRAGON_SCALE) : feet ? ahead(body.position, body.heading, 26 * DINO_GROWTH) : null);
        if (point) this.pose.shot = { point, altitude: facade?.altitude ?? (world.ground(point, this.pose.altitude) ?? this.pose.altitude) + 0.3, seq: Math.floor(now) };
      }
    }
    return { stomp, hit };
  }
}

export function cityDamage(id: string, kind?: CityShot['kind']) {
  if (kind === 'eyes') return 120;
  if (kind === 'bite') return 900;
  if (id === DRAGON_ID) return 150;
  if (id === WORM_ID) return 110;
  return id === DINO_ID ? 70 : id === TANK_ID ? 75 : id === BATTLE_TANK_ID ? 60 : id === LIZARD_ID ? 44 : id === SPIDER_ID ? 32 : 48;
}
