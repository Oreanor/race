import { eastNorth, metersBetween } from '../meters.ts';
import { Spider, LIZARD_ID, SPIDER_ID, SPIDER_WALL_STANDOFF, type LizardWallGrip } from '../Spider.ts';
import { BATTLE_TANK_ID, DINO_CHASSIS, DINO_GROWTH, DINO_ID, DRAGON_ARRIVAL_MS, DRAGON_ARRIVAL_STEPS, DRAGON_EMERGE, DRAGON_ID, DRAGON_SCALE, DRAGON_SPIRAL_DIP, DRAGON_SPIRAL_EVERY_MS, DRAGON_SPIRAL_LEAD_MS, DRAGON_SPIRAL_MS, DRAGON_SPIRAL_SPLAY, DRAGON_SPIRAL_TICK_MS, DRAGON_SPEED, DRAGON_STEP_HEIGHT, TANK_ID, trackedOf, WORM_ID, WORM_RADIUS, WORM_SPEED, WORM_TURN_RATE } from '../mech/MechSpec.ts';
import { WORM_PEEK_S } from '../mech/Worm.ts';
import { DinoFootContacts } from '../mech/DinoFootContacts.ts';
import { offsetPosition, type Position } from '../VehicleController.ts';
import { trafficBotKeys, type TrafficBot, type TrafficRoadNetwork } from '../TrafficBots.ts';

export const isCityRaider = (car: string) => car === SPIDER_ID || car === LIZARD_ID || car === DINO_ID || car === DRAGON_ID || car === WORM_ID;
export type CityShot = { point: Position; altitude: number; seq: number; victim?: string; kind?: 'eyes' | 'bite' };
/** `arrival`: how far a dragon is through its drop out of the portal (0…1); `portal`: where the portal hangs. */
export type CityPose = { altitude: number; pitch: number; shot?: CityShot; grip?: LizardWallGrip; web?: Pick<CityShot, 'point' | 'altitude'>;
  arrival?: number; portal?: { position: Position; altitude: number };
  /** a dragon turning its fire spiral: a count of them (each new one starts the fireballs over) */
  spiral?: { seq: number };
  /** a dragon on the wing (a hop across town or after the player): how it banks */
  flying?: { bank: number };
  /** a worm's burrowing: under the ground, a count of its dives and surfacings, how far it is up out of a hole (0…1) and a count of those */
  worm?: { under: boolean; seq: number; peek: number; peekSeq: number } };
/** A boss worm: how long it crawls before it bores down, how long it may hunt under the ground, and how long it stays up spitting (ms). */
const WORM_CRAWL_MS = 6500;
const WORM_HUNT_MS = 11000;
const WORM_SPIT_MS = 4600;
/** it comes up half way this close to what it hunts (m) */
const WORM_STRIKE_RANGE = 40;
/** Of a dragon's arrival (shares of DRAGON_ARRIVAL_MS): the portal starts to tear open, is wide open,
 * the dragon starts down, the portal shuts (from, to), the dragon lands. */
export const DRAGON_PORTAL_FROM = DRAGON_ARRIVAL_STEPS.portal / DRAGON_ARRIVAL_MS;
export const DRAGON_PORTAL_OPEN = DRAGON_ARRIVAL_STEPS.open / DRAGON_ARRIVAL_MS;
export const DRAGON_FALL_FROM = DRAGON_ARRIVAL_STEPS.fall / DRAGON_ARRIVAL_MS;
export const DRAGON_PORTAL_SHUT = [DRAGON_ARRIVAL_STEPS.shut / DRAGON_ARRIVAL_MS, DRAGON_ARRIVAL_STEPS.shut2 / DRAGON_ARRIVAL_MS] as const;
export const DRAGON_LANDS = DRAGON_ARRIVAL_STEPS.lands / DRAGON_ARRIVAL_MS;
/** A fireball of a dragon's fire spiral, as the game flies it: from where, which way (unit ENU). */
export type SpiralBall = { position: Position; altitude: number; dir: { e: number; n: number; u: number } };
export type CityThreat = { id: string; position: Position; altitude: number; player?: boolean };
/** A unit sent in on the player's side (the army against the dragon): it goes for its enemies from this far
 * (m), fires from `reach`, closes no nearer than `standoff`, and fires every `fireMs`. */
export type CityAlly = { hunt: number; reach: number; standoff: number; fireMs: number };
type Wall = { point: Position; altitude: number; normal: readonly [number, number, number] };
/**
 * Now and then the dragon takes wing: a hop to somewhere else in town, or after the player when
 * they are near (lands this far short of them). First flight after landing, then every so often (ms);
 * how fast it flies (m/s), how long the climb and the landing each take (s), and the
 * tallest roof it has to clear on the way, plus this much (m).
 */
export const DRAGON_FLY_FIRST_MS = 16000;
export const DRAGON_FLY_EVERY_MS = 30000;
const DRAGON_FLY_SPEED = 38;
const DRAGON_FLY_RISE_S = 3;
const DRAGON_FLY_FOLLOW = { near: 180, far: 900, short: 170 };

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
  hasThreatenedPlayer = false;
  private dragon: boolean;
  /** a mech worm: it crawls the streets at a steady pace and spits fireballs */
  private worm: boolean;
  private arrival: { start: number; ground: number; height: number } | null = null;
  /** the fire spiral: turning now (from which heading, when it began, when its next round goes), and when it may next */
  private spin: { start: number; heading: number; next: number } | null = null;
  private spinAt = Infinity;
  /** just down out of its portal: roaring on the spot till then */
  private roarUntil = 0;
  /** a dragon with nobody to fight goes off across the city: where it is headed, how long it has not got on, how many legs so far */
  private roam: Position | null = null;
  private roamStuck = 0;
  private roamSeq = 0;
  /** it was striding on (not turning on the spot) last step */
  private roamPush = false;
  /** the dragon on the wing: from where to where, when it took off, how long it takes, the ground at
   * both ends and the height it flies at; and when it may next take off */
  private flight: { from: Position; to: Position; start: number; ms: number; ground0: number; ground1: number; top: number } | null = null;
  private flyAt = Infinity;
  /** the worm: crawling about, hunting under the ground, or up half way out of a hole, spitting */
  private burrow = { mode: 'crawl' as 'crawl' | 'under' | 'peek', until: 0, seq: 0, peek: 0, peekSeq: 0, side: 0 };

  constructor(private bot: TrafficBot, altitude: number, private invasion = false, drop?: { start: number; height: number },
    private ally: CityAlly | null = null) {
    this.pose = { altitude, pitch: 0 };
    this.dragon = bot.car.id === DRAGON_ID;
    this.worm = bot.car.id === WORM_ID;
    if (drop) {
      this.arrival = { start: drop.start, ground: altitude, height: drop.height };
      this.pose = { altitude: altitude + drop.height + DRAGON_EMERGE, pitch: 0, arrival: 0, portal: { position: [...bot.position], altitude: altitude + drop.height } };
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

  /**
   * Nobody to fight: it does not stand about. A car in reach of its fire it goes after and burns; else it
   * strides off across the city to somewhere new (burning what it passes), and on from there, turning
   * away whenever it cannot get on.
   */
  private dragonRoams(dt: number, world: CityWorld, civilians: readonly CityThreat[]) {
    const body = this.bot.controller;
    const here = body.position;
    let prey: CityThreat | undefined;
    let nearest = 420;
    for (const car of civilians) {
      const d = metersBetween(here, car.position);
      if (d > 12 * DRAGON_SCALE && d < nearest) { prey = car; nearest = d; }
    }
    if (prey) return this.keysToward(prey.position, 14 * DRAGON_SCALE);
    // not getting on (a wall too high, the edge of what is loaded): somewhere else
    this.roamStuck = this.roamPush && Math.abs(body.speed) < 1 ? this.roamStuck + dt : 0;
    if (!this.roam || metersBetween(here, this.roam) < 80 || this.roamStuck > 3) {
      this.roamStuck = 0;
      this.roam = null;
      for (let attempt = 0; attempt < 8 && !this.roam; attempt++) {
        const k = ++this.roamSeq;
        // a fresh way each leg, mostly onward, now and then right about
        const spread = ((Math.sin((this.bot.routeSeed + k) * 12.9898) * 43758.5453) % 1 + 1) % 1;
        const turn = attempt < 5 ? (spread - 0.5) * 2.6 : Math.PI + (spread - 0.5) * 1.4;
        const distance = 450 + spread * 400;
        const p = ahead(here, body.heading + turn, distance);
        if (world.ground(p, this.pose.altitude) != null) this.roam = p;
      }
      this.roam ??= ahead(here, body.heading + Math.PI, 300);
    }
    const keys = this.keysToward(this.roam, 30);
    this.roamPush = keys.has('KeyW');
    return keys;
  }

  /**
   * Off it goes: after the player when they are near enough to be worth it (it comes down a little
   * short of them), else a hop of 400–700 m somewhere else in town. Too high a roof on the way or
   * nowhere to land: it tries again a little later.
   */
  private takeWing(now: number, world: CityWorld, player: CityThreat | undefined) {
    const body = this.bot.controller;
    const here = body.position;
    const ground0 = this.pose.altitude;
    const seed = (k: number) => ((Math.sin((this.bot.routeSeed + k * 7.31 + this.roamSeq) * 12.9898) * 43758.5453) % 1 + 1) % 1;
    const goals: Position[] = [];
    const toPlayer = player ? metersBetween(here, player.position) : Infinity;
    if (player && toPlayer > DRAGON_FLY_FOLLOW.near && toPlayer < DRAGON_FLY_FOLLOW.far) {
      // down a little short of the player, on the side it comes from (a few tries round about)
      const back = eastNorth(player.position, here);
      const angle = Math.atan2(back.east, back.north);
      for (const turn of [0, 0.5, -0.5, 1, -1]) goals.push(ahead(player.position, angle + turn, DRAGON_FLY_FOLLOW.short));
    }
    for (let k = 0; k < 6; k++) goals.push(ahead(here, body.heading + (seed(k) - 0.5) * 3.4, 400 + seed(k + 11) * 300));
    for (const to of goals) {
      const ground1 = world.ground(to, ground0);
      if (ground1 == null) continue;
      // over everything on the way: the tallest roof under the path, and well clear of it
      let highest = Math.max(ground0, ground1);
      const d = eastNorth(here, to);
      for (let i = 1; i < 12; i++) {
        const p = offsetPosition(here, d.east * i / 12, d.north * i / 12);
        highest = Math.max(highest, world.roof(p) ?? world.ground(p, highest) ?? highest);
      }
      const distance = Math.hypot(d.east, d.north);
      this.flight = { from: [...here], to, start: now, ms: (distance / DRAGON_FLY_SPEED + 2 * DRAGON_FLY_RISE_S) * 1000,
        ground0, ground1, top: highest + 10 * DRAGON_SCALE };
      this.roam = null;
      this.flyAt = Infinity;
      return;
    }
    this.flyAt = now + 5000;
  }

  /** Up on its wings, across, and down: a climb, a level glide well over the roofs, a settling descent. */
  private dragonFlies(now: number, dt: number) {
    const flight = this.flight!;
    const body = this.bot.controller;
    const t = unit((now - flight.start) / flight.ms);
    const rise = DRAGON_FLY_RISE_S * 1000 / flight.ms;
    const smooth = (v: number) => v * v * (3 - 2 * v);
    // it gets going only once it is off the ground, and is over the spot before it settles
    const across = smooth(unit((t - rise * 0.5) / (1 - rise)));
    const d = eastNorth(flight.from, flight.to);
    body.position = offsetPosition(flight.from, d.east * across, d.north * across);
    const ground = flight.ground0 + (flight.ground1 - flight.ground0) * across;
    const up = smooth(unit(t / rise)) * (1 - smooth(unit((t - (1 - rise)) / rise)));
    this.pose.altitude = ground + (flight.top - ground) * up;
    // turns to face where it is going as it lifts off
    const want = Math.atan2(d.east, d.north);
    const turn = Math.atan2(Math.sin(want - body.heading), Math.cos(want - body.heading));
    body.heading += turn * Math.min(1, dt * 1.6);
    body.speed = 0;
    this.pose.pitch = 0;
    this.pose.flying = { bank: Math.max(-0.5, Math.min(0.5, turn * 0.8)) };
    this.bot.position = body.position;
    this.bot.heading = body.heading;
    if (t >= 1) {
      this.flight = null;
      this.pose.flying = undefined;
      this.pose.altitude = flight.ground1;
      this.flyAt = now + DRAGON_FLY_EVERY_MS + this.bot.routeSeed % 10000;
      this.fireAt = now + 1200;
    }
    return {};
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
    // out of the portal: it opens, the dragon sinks out of it upright on slow beats of its wings,
    // straight down, easing off as it nears the ground, and lands on all fours; nothing else meanwhile
    if (this.arrival) {
      const { start, ground, height } = this.arrival;
      const t = Math.max(0, (now - start) / DRAGON_ARRIVAL_MS);
      // a slow start out of the hole, then an even sink, braked to a stop at the ground
      const fall = unit((t - DRAGON_FALL_FROM) / (DRAGON_LANDS - DRAGON_FALL_FROM));
      // from over the portal (hidden above it), out through it and down to the street
      this.pose.altitude = ground + (height + DRAGON_EMERGE) * (1 - fall * fall * (3 - 2 * fall));
      this.pose.arrival = Math.min(1, t);
      body.speed = 0;
      if (t >= 1) {
        this.arrival = null; this.pose.portal = undefined; this.fireAt = now + 3000; this.spinAt = now + 9000; this.roarUntil = now + 1800;
        this.flyAt = now + DRAGON_FLY_FIRST_MS + bot.routeSeed % 6000;
      }
      return {};
    }
    // landed, it stands its ground and roars (reared up) before it goes about the city
    if (now < this.roarUntil) { body.speed = 0; return {}; }
    // the fire spiral: now and then, with something to aim it at, it stops and turns a whole circle on the
    // spot, all three heads spitting fireballs out round it
    if (dragon && !this.spin && now >= this.spinAt) {
      const player = this.invasion ? threat('player') : undefined;
      const near = (player && metersBetween(before, player.position) < 700) || enemies.some(e => metersBetween(before, e.position) < 600);
      if (near) {
        this.spin = { start: now, heading: body.heading, next: now + DRAGON_SPIRAL_LEAD_MS };
        this.pose.spiral = { seq: (this.pose.spiral?.seq ?? 0) + 1 };
        this.spinAt = now + DRAGON_SPIRAL_EVERY_MS + bot.routeSeed % 8000;
      } else this.spinAt = now + 2000;
    }
    // on the wing: nothing else till it is down again
    if (dragon && this.flight) { this.dragonFlies(now, dt); return {}; }
    if (dragon && !this.spin && now >= this.flyAt) this.takeWing(now, world, this.invasion ? threat('player') : undefined);
    if (dragon && this.flight) { this.dragonFlies(now, dt); return {}; }
    if (this.spin) {
      const spin = this.spin;
      const turned = (at: number) => spin.heading + Math.PI * 2 * Math.min(1, (at - spin.start) / DRAGON_SPIRAL_MS);
      body.speed = 0;
      body.heading = bot.heading = turned(now);
      const spiral: SpiralBall[] = [];
      while (spin.next <= now && spin.next < spin.start + DRAGON_SPIRAL_MS) {
        const heading = turned(spin.next);
        spin.next += DRAGON_SPIRAL_TICK_MS;
        // the mouths, about: well out ahead of the chest and high up (the drawn ones throw the same way)
        [-1, 0, 1].forEach((side, i) => {
          const angle = heading - side * DRAGON_SPIRAL_SPLAY, dip = DRAGON_SPIRAL_DIP[i];
          const mouth = offsetPosition(before, Math.sin(heading) * 12 * DRAGON_SCALE + Math.cos(heading) * side * 2 * DRAGON_SCALE,
            Math.cos(heading) * 12 * DRAGON_SCALE - Math.sin(heading) * side * 2 * DRAGON_SCALE);
          spiral.push({ position: mouth, altitude: this.pose.altitude + 8 * DRAGON_SCALE,
            dir: { e: Math.sin(angle) * Math.cos(dip), n: Math.cos(angle) * Math.cos(dip), u: Math.sin(dip) } });
        });
      }
      if (now - spin.start >= DRAGON_SPIRAL_MS) this.spin = null;
      return { spiral };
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
      let distance = this.ally?.hunt ?? (dragon ? 420 : this.invasion ? 215 : 160);
      for (const target of enemies) {
        const d = metersBetween(before, target.position);
        if (d < distance) { enemy = target; distance = d; }
      }
    }
    const player = this.invasion ? threat('player') : undefined;
    if (!enemy && player && metersBetween(before, player.position) < (!raider ? 440 : dragon ? 520 : feet || worm ? 230 : 140)) enemy = player;
    if (raider && enemy?.id === 'player') this.hasThreatenedPlayer = true;
    // the worm hunts under the ground and comes up out of it; crawling, it goes about like the rest
    const burrowing = worm && this.wormBurrows(dt, now, world, enemy ?? player);
    let keys: Set<string>;
    if (enemy && now >= this.routeSightAt) {
      this.routeSightAt = now + 320;
      const range = metersBetween(before, enemy.position);
      this.clearRoute = range < (this.ally?.reach ?? 130) && !world.wall(before, enemy.position, this.pose.altitude + 0.8);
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
    // the dragon steps over the houses: it goes straight for whoever it fights, however far
    else if (dragon && enemy) keys = this.keysToward(enemy.position, 9 * DRAGON_SCALE);
    else if (dragon) keys = this.dragonRoams(dt, world, civilians);
    else keys = enemy && this.clearRoute && metersBetween(before, enemy.position) < (this.ally?.reach ?? 115)
      ? this.keysToward(enemy.position, worm ? 45 : this.ally?.standoff ?? 19) : trafficBotKeys(bot, network);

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
      this.fireAt = now + (this.ally ? this.ally.fireMs + bot.routeSeed % 200 : dragon ? 700 : worm ? spitting ? 420 : 950 : feet ? 490 : this.invasion ? 550 + bot.routeSeed % 180 : 850);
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
      const reach = this.ally?.reach ?? (dragon ? 330 : feet || worm ? 210 : 130);
      const cover = priority && priorityRange < reach && !dragon ? world.wall(body.position, priority.position, muzzle, priority.altitude) : null;
      const mark = priority && priorityRange < reach && (!cover || metersBetween(cover.point, priority.position) < 2)
        ? priority : civilian;
      if (mark) {
        if (raider && mark.id === 'player') this.hasThreatenedPlayer = true;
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
