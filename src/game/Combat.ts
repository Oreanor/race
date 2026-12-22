import { MARKER_PIN_METERS, nameIndicator } from './hud/indicators.ts';
import { isLowRoadCar, isWheeledCar, vehicleMaxHp, vehicleName, type Car } from '@/config/vehicle.config';
import { VehicleController, bumpDamage, outweighs, vehicleImpact, offsetPosition, type Position } from './VehicleController.ts';
import { contactHeight, contactOverlap, contactStep, groundBoxes, recoil, resolveContact } from './vehicleContact.ts';
import { noteShot, shotBlow, shoveFromHit, stepShove, type ShotKind, type Shove } from './carShove.ts';
import { PLAYER_MARKER_COLOR } from './net/NetPlayers.ts';
import { HealthMeters, meterAnchor, type Meter } from './hud/HealthMeters.ts';
import { bumpedPlayer, honk, isHeistPursuer, ROAD_HUNTER_RANGE, type TrafficBot } from './TrafficBots.ts';
import { formatNumber, t } from '@/i18n';
import { METERS_PER_DEGREE, metersBetween } from './meters.ts';
import { DINO_ID, DRAGON_ID, POLICE_COPTER_ID, MECH_ARM_RANGE, MECH_FLAME_RANGE, MECH_ID, MECH_SALVO_STEP_MS, MECH_SINGLE_ROCKET_MS, trackedOf, mechShotInterval, resolveLoadout, robotVoiceFor } from './mech/MechSpec.ts';
import { FIGHTER_ID, type FighterImpact } from './Fighter.ts';
import { UFO_ID } from './events/Invasion.ts';
import { LIZARD_ID } from './Spider.ts';
import type { HudParticipant } from './offers.ts';
import { isCityRaider } from './traffic/CityPatrol.ts';
import { AMBULANCE_ID, FIRE_TRUCK_ID, isEmergencyResponse, isPatrolCar, MISSION_COLORS, PARKED_ATTACK_MS, POLICE_IDS, PURSUIT_ESCAPE_M, TRAFFIC_MARKER_COLORS, WRECK_COSTS } from './tuning.ts';
import type { GameEngine } from './GameEngine.ts';

const MIN_IMPACT_SPEED = 1.5; // m/s of relative motion
/** the least time between two blows from the same thing (ms) */
const CONTACT_MS = 280;
/** A train is not a bumper: this many times the damage a car would do at that speed. */
const TRAIN_BLOW = 5;
/** Deeper in a wreck or a beast than this (m) it came down on us, or we were put there: we may drive out. */
const BURIED = 2.5;
/** …and no step out of one takes us farther than this (m) */
const PUSH_OUT = 0.5;
/** a wreck dragged along scrapes on the road: this much of its weight holds it back (m/s²) */
const SCRAPE = 6;

function driverLabel({ id, driver, car }: { id: string; driver: string; car: Car }) {
  if (id.startsWith('police-')) return t('heist.police');
  return driver === car.name ? vehicleName(car) : driver;
}

/** What this part reads and drives in the game. */
export type CombatGame = Pick<GameEngine, 'altitude' | 'audio' | 'board' | 'car' | 'carShoots' | 'collisions' | 'combatLayer' | 'copterDodging' | 'crime' | 'driving' | 'evadesProjectiles' | 'fighterAirborne' | 'fighterInvulnerable' | 'resetFighterNow' | 'ground' | 'hauler' | 'hitNoticeAt' | 'host' | 'isPropBot' | 'map' | 'mapInspecting' | 'mapLoaded' | 'mechLoadout' | 'mode' | 'nearestRescue' | 'onEventResult' | 'placeCarAt' | 'placeTargetIndicator' | 'playerHp' | 'playerMaxHp' | 'playerMoney' | 'playerName' | 'players' | 'policeHoldFire' | 'queueDrop' | 'renderVehicle' | 'say' | 'sharedTraffic' | 'shieldAbsorbs' | 'showingResult' | 'spawn' | 'targetScratch' | 'testCars' | 'trafficBots' | 'vehicle' | 'wanted' | 'water'>;

/**
 * Cars against cars: who is a target, bumps and rams between them, the hunters' guns, damage
 * and wrecks, who has won what, and the name tags and health bars over the cars.
 */
export class Combat {
  constructor(private game: CombatGame) {}

  vehicleContactTimes = new Map<string, number>();

  /** cars we rammed or shot, sliding and yawing off (see carShove). They stay on their wheels. */
  private shoves = new Map<string, Shove>();

  /** A hose is continuous: one push per car per this long, at two machine-guns. */
  private waterShoveAt = new WeakMap<VehicleController, number>();

  /** Same shove for every shot. The car steps away and yaws to the side that was hit. */
  shotCar(id: string, push: { e: number; n: number }, hit: { e: number; n: number }, kind: ShotKind) {
    const body = this.game.trafficBots.find(entry => entry.id === id)
      ?? (kind === 'water' ? this.game.sharedTraffic.bodies() : this.game.sharedTraffic.parkedBodies()).find(entry => entry.id === id);
    if (!body || !isWheeledCar(body.car.id)) return;
    const { controller, car } = body;
    if (kind === 'water') {
      const now = performance.now();
      if (now - (this.waterShoveAt.get(controller) ?? -Infinity) < 50) return;
      this.waterShoveAt.set(controller, now);
    }
    const blow = shotBlow({
      heading: controller.heading, length: car.length,
      pushE: push.e, pushN: push.n, hitE: hit.e, hitN: hit.n, kind,
    });
    if (blow.flip) controller.speed *= 0.55;
    // the step plays out over the next frames (see stepShove), not as one jump
    this.shoves.set(id, noteShot(this.shoves.get(id), blow));
  }
  private shoveStep = { de: 0, dn: 0, turn: 0 };

  trafficMarkerLayer: HTMLElement | null = null;

  trafficMarkers = new Map<string, { element: HTMLElement; arrow: HTMLElement; name: HTMLElement; distance: HTMLElement }>();

  /** health bars over the cars on screen */
  healthMeters!: HealthMeters;

  wins = new Map<string, number>();

  /** each hunting bot's gun: bursts while it has us in front of it */
  hunterGuns = new Map<string, { burstUntil: number; nextBurst: number; nextShot: number; nextRocket: number }>();
  private playerThreats = new Map<string, number>();

  /** Shared traffic and test cars: targets beside the missions', every frame. */
  syncExtraTargets(dt: number, now: number) {
    const layer = this.game.combatLayer;
    if (!layer) return;
    const tests = this.game.testCars.update(now, this.game.driving, this.game.vehicle, (id) => layer.isTargetAlive(id));
    const extras = [...this.game.sharedTraffic.update(dt, now), ...tests];
    for (const spec of extras) {
      const roll = this.shoves.get(spec.id)?.roll;
      if (roll) spec.lean = roll;
    }
    layer.setExtraTargets(extras);
  }

  targetVehicles() {
    // reuse objects — VehicleLayer only reads id/position/heading each frame
    const out = this.game.targetScratch;
    out.length = this.game.trafficBots.length;
    for (let i = 0; i < this.game.trafficBots.length; i++) {
      const bot = this.game.trafficBots[i];
      const row = out[i] ?? (out[i] = { id: '', driver: '', car: bot.car, position: bot.position, heading: 0 });
      row.id = bot.id;
      row.driver = bot.driver;
      row.car = bot.car;
      row.position = bot.position;
      row.heading = bot.heading;
      row.roadAltitude = bot.roadAltitude;
      row.speed = bot.controller.speed;
      row.boost = bot.controller.boost;
      row.hostile = bot.mood === 'hunt';
      row.lean = this.shoves.get(bot.id)?.roll ?? 0;
      row.mechLoadout = this.game.mode === 'arena' && bot.car.id === MECH_ID ? this.game.mechLoadout : undefined;
    }
    return out;
  }

  resolveVehicleContacts(now: number, includePlayer = true) {
    // Cars on the street keep sliding even when their attacker is flying above them.
    if (!includePlayer && !this.shoves.size) return;
    const { vehicle, combatLayer } = this.game;
    if (includePlayer && trackedOf(this.game.car.id) && !this.game.ground.airborne && !this.game.ground.plunge && Math.abs(vehicle.speed) > 0.5
      && combatLayer?.tankRunOver(vehicle.position, vehicle.heading, vehicle.speed, this.game.altitude)) {
      vehicle.speed *= 0.78;
      this.game.ground.wheelTargets.ready = false;
    }
    // movers vs movers + movers vs parked — never parked×parked (O(n²) waste on kerb props)
    type Body = { id: string; controller: VehicleController; car: Car; ram?: TrafficBot['ram']; bot?: TrafficBot };
    const haulId = this.game.hauler.haul?.id;
    const movers: Body[] = [];
    const playerPresent = includePlayer && haulId !== 'player';
    if (playerPresent) movers.push({ id: 'player', controller: vehicle, car: this.game.car });
    for (const body of this.game.sharedTraffic.drivenBodies()) if (body.id !== haulId) movers.push(body);
    for (const bot of this.game.trafficBots) {
      if (bot.car.id === POLICE_COPTER_ID || bot.id === haulId || (combatLayer && !combatLayer.isTargetAlive(bot.id))) continue;
      movers.push({ id: bot.id, controller: bot.controller, car: bot.car, ram: bot.ram, bot });
    }
    const standing = this.game.sharedTraffic.parkedBodies();
    const parked: Body[] = haulId == null ? standing : standing.filter(p => p.id !== haulId);

    const altitudeOf = (body: Body) => body.id === 'player' ? this.game.altitude
      : body.bot?.roadAltitude ?? this.game.map.groundAt(body.controller.position, null);
    const applyPosition = (participant: Body, next: [number, number]) => {
      const { controller } = participant;
      const alt = altitudeOf(participant) ?? -Infinity;
      if (next === controller.position
        || this.game.collisions.blocked(controller.position, next, controller.heading, 1, alt)) return;
      const water = this.game.water.resolve(controller.position, next, controller.heading, 1, this.game.ground.onBridgeDeck(controller.position, alt));
      if (!water.stopped) controller.position = water.position;
    };

    // the cars we rammed slide on and spin before they come to rest (walls and water still stop them)
    if (this.shoves.size) {
      const bodies = new Map([...movers, ...parked].map((body) => [body.id, body]));
      for (const [id, shove] of this.shoves) {
        const body = bodies.get(id);
        const step = this.shoveStep;
        if (!body || body.id === 'player' || !stepShove(shove, 1 / 60, step)) { this.shoves.delete(id); continue; }
        const { controller } = body;
        const before = controller.position;
        applyPosition(body, offsetPosition(before, step.de, step.dn) as [number, number]);
        if (controller.position === before) { shove.ve *= -0.25; shove.vn *= -0.25; } // hit a wall: bounces off, dead
        controller.heading += step.turn;
        if (Math.hypot(shove.ve, shove.vn) > 0.4) controller.speed *= 0.85; // a ram: its driver is no longer driving
      }
    }

    const finishRam = (ram: Body['ram']) => {
      if (!ram || ram.until <= now) return false;
      ram.until = now;
      return true;
    };
    // Keep the common distance rejection free of per-pair closure state.
    const pair = (a: Body, b: Body) => {
      const reach = (a.car.length + b.car.length) * 0.85;
      if (Math.abs(a.controller.position[1] - b.controller.position[1]) * METERS_PER_DEGREE > reach) return;
      if (metersBetween(a.controller.position, b.controller.position) > reach) return;
      resolveNear(a, b);
    };
    const resolveNear = (a: Body, b: Body) => {
      // Road cars meet the dinosaur's and the dragon's feet in the rig, without pushing its body away first.
      if (a.id === 'player' && (a.car.id === DINO_ID || a.car.id === DRAGON_ID) && isWheeledCar(b.car.id)) return;
      if (a.id === 'player' && a.car.id === LIZARD_ID && isLowRoadCar(b.car)) return;
      const ha = altitudeOf(a), hb = altitudeOf(b);
      if (ha != null && hb != null) {
        const lower = ha < hb ? a : b;
        if (Math.abs(ha - hb) >= contactHeight(lower.car)) return;
      }
      const body = ({ controller, car }: Body) => ({ position: controller.position, heading: controller.heading, speed: controller.speed,
        mass: car.mass, boxes: groundBoxes(car) });
      const collision = resolveContact(body(a), body(b));
      if (!collision) return;
      // Drivers feel the impact before a shove or recoil changes either car's speed.
      if ((a.bot?.horn || b.bot?.horn) && vehicleImpact(a.controller, b.controller) >= MIN_IMPACT_SPEED) {
        if (a.bot) honk(a.bot, now);
        if (b.bot) honk(b.bot, now);
      }
      // we rammed it: it is shoved off along our way and, off-centre or fast, spins
      const drove = Math.abs(a.controller.speed) > Math.abs(b.controller.speed) + 0.1;
      // it far outweighs us, or we it: the light one is thrown back, the heavy one drives on
      const heavyA = outweighs(a.car.mass, b.car.mass), heavyB = outweighs(b.car.mass, a.car.mass);
      const blow = heavyA || heavyB ? vehicleImpact(a.controller, b.controller) : null;
      if (a.id === 'player' && collision.slower === 'b' && drove && !this.shoves.has(b.id)) {
        const shove = shoveFromHit({
          heading: a.controller.heading, speed: a.controller.speed, length: a.car.length, mass: a.car.mass,
          victimHeading: b.controller.heading, victimSpeed: b.controller.speed, victimLength: b.car.length, victimMass: b.car.mass,
          axis: collision.axis, offset: [-collision.delta[0], -collision.delta[1]],
        });
        if (shove) {
          this.shoves.set(b.id, shove);
          // what it took off us
          const share = Math.min(0.45, 0.25 * b.car.mass / Math.max(1, a.car.mass));
          a.controller.speed -= Math.sign(a.controller.speed) * Math.hypot(shove.ve, shove.vn) * share;
        }
      }

      if (heavyB) recoil(a.controller, b.controller, collision.axis);
      else if (heavyA && !this.shoves.has(b.id)) recoil(b.controller, a.controller, [-collision.axis[0], -collision.axis[1]]);
      applyPosition(a, collision.a);
      applyPosition(b, collision.b);
      // a bot driving into us loses its way on (else it pushes on into us for ever) and backs off
      if (a.id === 'player' && b.bot) {
        const toUs = Math.atan2(-collision.delta[0], -collision.delta[1]);
        if (blow == null && Math.cos(toUs - b.controller.heading) * Math.sign(b.controller.speed) > 0.2) b.controller.speed *= -0.2;
        bumpedPlayer(b.bot, metersBetween(a.controller.position, b.controller.position), now);
      }
      if (this.game.crime.heist && ((a.id === 'player' && b.id.startsWith('police')) || (b.id === 'player' && a.id.startsWith('police')))) {
        this.game.crime.heist.caught = true;
      }
      const key = `${a.id}:${b.id}`;
      const ramA = finishRam(a.ram);
      const ramB = finishRam(b.ram);
      // pressed on against something that does not give: one blow, not one every CONTACT_MS
      if (now - (this.vehicleContactTimes.get(key) ?? 0) < CONTACT_MS) {
        if (blow != null) this.vehicleContactTimes.set(key, now);
        return;
      }
      this.vehicleContactTimes.set(key, now);
      // every knock that flashes a car red takes health off it: the slower side takes
      // the knock, a hunting bot ramming at speed hurts whoever it rams, and harder
      const impact = blow ?? vehicleImpact(a.controller, b.controller);
      if (impact < MIN_IMPACT_SPEED) return;
      if (a.id === 'player' || b.id === 'player') this.game.audio.crash(impact / 40);
      const hurt = (victim: Body, attacker: Body, slower: boolean, ram: boolean) => {
        const rammed = impact > 6 && (ram || isHeistPursuer(attacker.id));
        if (!slower && !rammed) return;
        const amount = rammed ? Math.max(bumpDamage(impact), Math.min(55, 12 + impact * 2.2)) : bumpDamage(impact);
        if (victim.id === 'player') this.damagePlayer(amount, 180, undefined, attacker.controller.position);
        else {
          // (a light one that ran into us while we stood has itself to blame)
          const ours = attacker.id === 'player' && (drove || blow == null);
          this.game.combatLayer?.damageTarget(victim.id, amount, ours, attacker.controller.position);
          // we hit them — they leave the route and come after us
          if (ours) this.provoke(victim.id);
        }
      };
      hurt(a, b, collision.slower === 'a' || collision.slower === 'both', ramB);
      hurt(b, a, collision.slower === 'b' || collision.slower === 'both', ramA);
      // a fast crash into a parked car: one time in ten it attacks
      if (a.id === 'player' && !b.bot && impact >= PARKED_ATTACK_MS) this.game.crime.ramParked(b.id);
    };

    for (let i = 0; includePlayer && i < movers.length; i++) {
      for (let j = i + 1; j < movers.length; j++) pair(movers[i], movers[j]);
      for (const curb of parked) pair(movers[i], curb);
    }
    if (playerPresent) this.meetObstacles(now, id => movers.some(body => body.id === id) || parked.some(body => body.id === id));

    for (const { bot } of movers) {
      if (!bot) continue;
      bot.position = [...bot.controller.position];
      bot.heading = bot.controller.heading;
    }
  }

  /**
   * Us against what is not traffic of ours: wrecks, live beasts on their feet, other players' cars.
   * Only we are checked, and only against what is near, so it costs the same however many there are.
   * A wreck we can move is shoved ahead of us; anything else does not give.
   */
  private meetObstacles(now: number, known: (id: string) => boolean) {
    const { vehicle, car, combatLayer } = this.game;
    if (!combatLayer?.obstaclesNear) return;
    const height = contactHeight(car), step = contactStep(car);
    for (const thing of combatLayer.obstaclesNear(vehicle.position, car.length / 2 + 3, known)) {
      // feet come down on road cars in the rig, and the lizard walks over them
      if (isWheeledCar(thing.car.id) && (car.id === DINO_ID || car.id === DRAGON_ID || car.id === LIZARD_ID && isLowRoadCar(thing.car))) continue;
      const us = { position: vehicle.position, heading: vehicle.heading, speed: vehicle.speed, boxes: groundBoxes(car) };
      const lift = thing.altitude - this.game.altitude, tall = contactHeight(thing.car);
      const hit = contactOverlap(us, thing, box => lift + (box.bottom ?? 0) < height && lift + (box.top ?? tall) > step);
      if (!hit || hit.overlap > BURIED) continue;
      const loose = thing.wreck && !outweighs(thing.car.mass, car.mass);
      // a live one far lighter than we are gets out of the way itself
      if (!thing.wreck && outweighs(car.mass, thing.car.mass) && !thing.shared) continue;
      const before = vehicle.speed;
      const fresh = now - (this.vehicleContactTimes.get(`player:${thing.id}`) ?? 0) >= CONTACT_MS;
      let impact: number;
      const shoved = loose ? offsetPosition(thing.position, hit.axis[0] * (hit.overlap + 0.02), hit.axis[1] * (hit.overlap + 0.02)) : null;
      if (shoved && !this.game.collisions.blocked(thing.position, shoved, thing.heading, 1, thing.altitude)) {
        // the two go on together, slower by its share of the weight, and it scrapes
        impact = Math.max(0, recoil({ heading: vehicle.heading, speed: vehicle.speed }, thing, hit.axis));
        const share = thing.car.mass / (thing.car.mass + car.mass);
        const left = Math.abs(before) * (fresh && impact > MIN_IMPACT_SPEED ? 1 - share : 1) - SCRAPE * thing.car.mass / car.mass / 60;
        vehicle.speed = Math.sign(before) * Math.max(0, left);
        combatLayer.pushWreck(thing.id, shoved);
      } else if (thing.shared && outweighs(car.mass, thing.car.mass)) {
        impact = Math.abs(before - thing.speed * Math.cos(thing.heading - vehicle.heading));
      } else {
        impact = recoil(vehicle, thing, hit.axis);
        const out = Math.min(PUSH_OUT, hit.overlap + 0.02);
        const next = offsetPosition(vehicle.position, -hit.axis[0] * out, -hit.axis[1] * out);
        if (!this.game.collisions.blocked(vehicle.position, next, vehicle.heading, 1, this.game.altitude)) vehicle.position = next;
      }
      // (held against it, the touch goes on: the next blow needs a fresh hit)
      this.vehicleContactTimes.set(`player:${thing.id}`, now);
      if (impact < MIN_IMPACT_SPEED || !fresh) continue;
      this.game.audio.crash(impact / 40);
      if (thing.shared) this.game.players.hitTraffic(thing.id, bumpDamage(impact));
      if (!loose && !outweighs(car.mass, thing.car.mass)) this.damagePlayer(bumpDamage(impact), 180);
    }
  }

  /** A train ran into us, or we into it: `impact` is how fast we closed (m/s). */
  struckByTrain(impact: number, now: number) {
    if (impact < MIN_IMPACT_SPEED || now - (this.vehicleContactTimes.get('player:train') ?? 0) < CONTACT_MS) return;
    this.vehicleContactTimes.set('player:train', now);
    this.game.audio.crash(impact / 30);
    this.damagePlayer(bumpDamage(impact) * TRAIN_BLOW, 240);
  }

  private roster = new Map<string, HudParticipant>();

  // Simulation teams are relative to the player. Labels follow the faction.
  private teamColor(hostile: boolean) {
    const beasts = !!this.game.car && isCityRaider(this.game.car.id);
    return beasts === hostile ? '#246beb' : '#dc302b';
  }

  hudParticipants(): HudParticipant[] {
    const now = performance.now();
    const distanceTo = (position: Position) => metersBetween(this.game.vehicle.position, position);
    const targetHealth = new Map((this.game.combatLayer?.targetHealth() ?? []).map(target => [target.id, target]));
    // (a dragon joins the roster once it is down on the ground, not while it comes out of its portal)
    // (the saucer cloaked: off the roster till it is seen again)
    const ufoHidden = this.game.board?.invasion?.pose.hidden === true;
    const combatants = [...targetHealth.values()].filter(target => (target.team || target.id === UFO_ID && !ufoHidden) && target.hp > 0 && !target.arriving)
      .sort((a, b) => Number(a.team === 'red') - Number(b.team === 'red'));
    const specialIds = new Set(combatants.map(target => target.id));
    const threatIds = this.game.sharedTraffic.hudThreatIds(now);
    for (const [id, until] of this.playerThreats) if (now >= until) this.playerThreats.delete(id);
    const participants: HudParticipant[] = [
      {
        id: 'player',
        name: this.game.playerName || t('you'),
        color: this.game.mode === 'arena' || this.game.wanted?.fight ? this.teamColor(false) : '',
        hp: this.game.playerHp,
        maxHp: this.game.playerMaxHp,
        money: Math.floor(this.game.playerMoney),
        wins: this.wins.get('player') ?? 0,
        distance: null,
      },
      ...combatants.map(target => ({ id: target.id, name: driverLabel(target), color: this.teamColor(target.team !== 'blue'),
        hp: target.hp, maxHp: target.maxHp, money: NaN, wins: NaN, distance: distanceTo(target.position), hostile: target.team !== 'blue' })),
      // other players: their health as they report it; money and wins are their own business
      ...this.game.players.others().map((p) => {
        const distance = distanceTo(p.position);
        const hostile = p.hp > 0 && distance <= PURSUIT_ESCAPE_M && this.playerThreats.has(p.id);
        return {
          id: `net:${p.id}`, name: p.name, color: hostile ? this.teamColor(true) : PLAYER_MARKER_COLOR, hp: p.hp,
          maxHp: vehicleMaxHp(p.car), money: NaN, wins: NaN, distance, hostile,
        };
      }),
      ...this.game.trafficBots
        .flatMap((bot, index) => {
          const target = targetHealth.get(bot.id);
          const dead = Boolean(target && target.hp <= 0);
          const police = bot.id.startsWith('police-');
          const hostile = bot.mood === 'hunt' && !dead;
          if (specialIds.has(bot.id) || this.game.isPropBot(bot.id)) return [];
          if (!hostile && (police || isEmergencyResponse(bot.id) || POLICE_IDS.has(bot.car.id)
            || bot.car.id === FIRE_TRUCK_ID || bot.car.id === AMBULANCE_ID || bot.id === 'wanted')) return [];
          return [{
            id: bot.id,
            name: driverLabel(bot),
            color: hostile ? this.teamColor(true) : dead ? '#8b9198' : TRAFFIC_MARKER_COLORS[index % TRAFFIC_MARKER_COLORS.length],
            hp: target?.hp ?? bot.car.maxHp,
            maxHp: target?.maxHp ?? bot.car.maxHp,
            money: police ? NaN : bot.money,
            wins: police ? NaN : this.wins.get(bot.id) ?? 0,
            distance: distanceTo(bot.position),
            hostile,
          }];
        }),
      ...(threatIds.size ? this.game.combatLayer?.extraHealth() ?? [] : []).filter(target => threatIds.has(target.id)).map(target => ({
        id: target.id, name: driverLabel(target), color: this.teamColor(true),
        hp: target.hp, maxHp: target.maxHp, money: NaN, wins: NaN, distance: distanceTo(target.position), hostile: true,
      })),
    ];
    this.roster.clear();
    for (const participant of participants) {
      this.roster.set(participant.id, participant);
    }
    return participants;
  }

  addWin(id: string) {
    this.wins.set(id, (this.wins.get(id) ?? 0) + 1);
  }

  /**
   * Another player's bullet. Only while roaming (a mission is our own fight); at
   * zero we blow up, stop dead and come back with full health. True when it got us.
   */
  hitByPlayer(name: string, damage: number, from?: string, lightning = false): boolean {
    if (!this.game.driving || this.game.mode !== 'roam' || this.game.wanted.fight || this.game.playerHp <= 0 || this.game.evadesProjectiles()) return false;
    if (this.game.shieldAbsorbs(damage)) return false;
    if (lightning) this.game.combatLayer?.shock('player');
    this.game.playerHp = Math.max(0, this.game.playerHp - damage);
    this.game.combatLayer?.flashPlayer(160);
    const now = performance.now();
    if (from) this.playerThreats.set(from, now + 8000);
    if (now - this.game.hitNoticeAt > 3000) { this.game.hitNoticeAt = now; this.game.say(t('pvp.hit', { name })); }
    if (this.game.playerHp > 0) return false;
    this.wreck();
    return true;
  }

  /** Mission props (tow wreck, ambulance pileup) never chase or shoot. */
  findBot(id: string): TrafficBot | undefined {
    if (this.game.isPropBot(id)) return undefined;
    return this.game.trafficBots.find((bot) => bot.id === id)
      ?? this.game.sharedTraffic.bots().find((bot) => bot.id === id);
  }

  /**
   * Shot or rammed: leave the civilian route and hunt the player. Armed cars
   * also open fire via `updateHunterGuns`.
   */
  provoke(id: string) {
    const bot = this.findBot(id);
    // (one that ran from us for good stays away; a patrol clipped in a city fight is not a chase)
    if (!bot || bot.mood === 'hunt' || this.game.sharedTraffic.ranOff(id)) return;
    if (this.game.policeHoldFire?.() && (isPatrolCar(bot.car.id) || bot.id.startsWith('police'))) return;
    bot.mood = 'hunt';
    bot.huntId = 'player';
    bot.huntRange = metersBetween(bot.position, this.game.vehicle.position);
    bot.goal = [...this.game.vehicle.position] as Position;
    bot.route = [];
    bot.routeIndex = 1;
    bot.repathAt = 0;
  }

  /**
   * Drivers aim their cars at us. Arena mechs track us with their cabin and
   * shoot longer bursts from farther out, including while moving sideways.
   */
  updateHunterGuns(now: number) {
    if (this.game.playerHp <= 0 || !this.game.combatLayer || !this.game.driving) return;
    const build = this.game.mode === 'arena' ? resolveLoadout(this.game.mechLoadout) : null;
    const me = this.game.vehicle.position;
    const hunters = [
      ...this.game.trafficBots,
      ...this.game.sharedTraffic.bots(),
    ];
    for (const bot of hunters) {
      if (bot.mood !== 'hunt' || !this.game.carShoots(bot.car.id)) continue;
      if (!this.game.combatLayer.isTargetAlive(bot.id)) continue;
      if (this.game.combatLayer.immobilized?.(bot.id, now)) continue;
      // (a driver that has lost sight of us, or is waiting its turn at us, holds its fire)
      if (!this.game.sharedTraffic.mayFire(bot.id)) continue;
      const mech = bot.car.id === MECH_ID ? build : null;
      const arms = mech?.arms;
      const d = metersBetween(bot.position, me);
      const isJet = this.game.car.id === FIGHTER_ID;
      const copter = bot.car.id === POLICE_COPTER_ID;
      const ground = copter ? bot.roadAltitude : isJet || this.game.board?.surviving || bot.id.startsWith('police-response-') ? this.game.map.groundAt(bot.position) : null;
      const reach = ground == null ? d : Math.hypot(d, this.game.altitude - ground);
      if (reach > (copter ? 170 : arms ? MECH_ARM_RANGE : ROAD_HUNTER_RANGE) || d < (arms ? 8 : 15)) continue;
      if (!arms) {
        const toMe = Math.atan2((me[0] - bot.position[0]) * Math.cos(me[1] * Math.PI / 180), me[1] - bot.position[1]);
        const off = Math.abs(((toMe - bot.heading) % (2 * Math.PI) + 3 * Math.PI) % (2 * Math.PI) - Math.PI);
        if (off > (copter ? 0.5 : 0.7)) continue;
      }
      let gun = this.hunterGuns.get(bot.id);
      if (!gun) {
        gun = { burstUntil: 0, nextBurst: now + (arms ? 180 + Math.random() * 250 : 600 + Math.random() * 900), nextShot: 0, nextRocket: arms ? now + 2600 + Math.random() * 2600 : Infinity };
        this.hunterGuns.set(bot.id, gun);
      }
      if (now >= gun.nextBurst && now >= gun.burstUntil) {
        if (!arms && (ground == null ? this.game.collisions.sightBlocked(bot.position, me)
          : this.game.map.raycastBuildings(bot.position, ground + 1, me, this.game.altitude + 1.5))) { gun.nextBurst = now + 400; continue; }
        gun.burstUntil = now + 800 + Math.random() * 500;
        gun.nextBurst = gun.burstUntil + (arms ? 700 + Math.random() * 500 : 1100 + Math.random() * 1000);
      }
      if (now >= gun.burstUntil || now < gun.nextShot) continue;
      gun.nextShot = now + (arms ? mechShotInterval(arms) + 40 + Math.random() * 60 : 105);
      // A building can come between the helicopter and its target mid-burst.
      if (copter && (ground == null || this.game.map.raycastBuildings(bot.position, ground + 1, me, this.game.altitude + 1))) continue;
      if (mech) {
        const fromAlt = this.game.map.groundAt(bot.position, null);
        const targetHeight = this.game.car.id === MECH_ID ? 4 : 0.9;
        if (fromAlt == null) continue;
        if (this.game.map.raycastBuildings(bot.position, fromAlt + 4.5, me, this.game.altitude + targetHeight)) {
          gun.burstUntil = now;
          gun.nextBurst = now + 350;
          continue;
        }
        if (now >= gun.nextRocket && d >= 40 && d <= 150) {
          const { speed, heading, strafe } = this.game.vehicle;
          const lead = 0.85 + d / 120;
          const sin = Math.sin(heading), cos = Math.cos(heading);
          const spot = offsetPosition(me, (speed * sin + strafe * cos) * lead, (speed * cos - strafe * sin) * lead);
          const landing = this.game.map.groundAt(spot, this.game.altitude) ?? this.game.altitude;
          const shotAlt = this.game.ground.airborne ? this.game.altitude + targetHeight : landing + 0.2;
          const salvo = d >= 65 && Math.random() < 0.2;
          if (this.game.combatLayer.enemyRocket(bot.id, spot, shotAlt, salvo)) {
            const [rows, columns] = mech.shoulders.tubes;
            const cycle = salvo ? mech.shoulders.reload + 2 * rows * columns * MECH_SALVO_STEP_MS : MECH_SINGLE_ROCKET_MS;
            gun.nextRocket = now + cycle + 4000 + Math.random() * 2000;
          }
        }
      }
      if (arms?.weapon === 'flame' && d > MECH_FLAME_RANGE) continue;
      if (arms?.weapon === 'water') {
        if (d <= 60) this.game.combatLayer.enemyShot(bot.id, false);
        continue;
      }
      const wanted = bot.id === 'wanted';
      const police = bot.id.startsWith('police');
      const baseChance = arms ? Math.max(0.22, 0.82 - d / 250) : Math.max(0.12, Math.min(0.85, 0.8 - d / 90));
      const chance = baseChance / (1 + Math.abs(this.game.vehicle.speed) / 30) * (police ? 1.4 : 1);
      const hit = Math.random() < chance;
      const secondHit = arms ? Math.random() < chance : undefined;
      if (this.game.combatLayer.enemyShot(bot.id, hit, secondHit) && (hit || secondHit)) {
        const damage = arms ? arms.damage * (Number(hit) + Number(secondHit ?? false)) : wanted ? 11 : police ? 15 : 6;
        if (arms?.weapon === 'flame' || arms?.weapon === 'laser') this.damagePlayer(damage, 220, undefined, bot.position);
        else this.projectileHit(damage, bot.position);
      }
    }
  }

  /**
   * Health off our car. In a fight (arena, bounty, chase) zero ends it there; anywhere
   * else at zero we blow up, stop dead and come back with full health.
   */
  projectileHit(amount: number, source?: Position) {
    if (!this.game.evadesProjectiles()) this.damagePlayer(amount, 220, undefined, source);
  }

  damagePlayer(amount: number, flash = 220, jetImpact?: FighterImpact, source?: Position, lightning = false) {
    if (!this.game.driving || amount <= 0 || this.game.playerHp <= 0 || this.game.fighterInvulnerable || this.game.copterDodging) return;
    // the shield takes the blow (not a jet's crash into the ground or a wall)
    if (jetImpact == null && this.game.shieldAbsorbs(amount)) return;
    if (lightning) this.game.combatLayer?.shock('player');
    const hp = this.game.playerHp;
    this.game.playerHp = Math.max(0, hp - amount);
    const critical = this.game.playerMaxHp * 0.25;
    if (!this.game.playerHp || (hp > critical && this.game.playerHp <= critical)) {
      const voice = robotVoiceFor(this.game.car.id);
      if (voice) this.game.audio.robotLine(voice, this.game.playerHp ? 'damage' : 'offline');
    }
    this.game.combatLayer?.flashPlayer(flash);
    // a bank job ends in an arrest (updateHeist), with its own place and bill
    if (this.game.playerHp > 0 || this.game.crime.heist) return;
    this.wreck(jetImpact, source);
  }

  /**
   * Our car blew up: the mission we were on is lost, and we come to at the nearest
   * hospital or filling station, whichever is closer, with the bill for it.
   */
  wreck(jetImpact?: FighterImpact, source?: Position) {
    if (this.death) return;
    const dragon = jetImpact == null ? this.game.combatLayer?.explodePlayer(1, source) : undefined;
    // The dragon's blast follows its farewell, after the fall and roar.
    if (dragon) this.game.audio.dragonRoar(null, dragon.roarSeconds);
    else if (jetImpact == null) this.game.audio.explosion(null);
    this.game.hauler.release(null);
    this.game.vehicle.throttle = 0;
    const falling = jetImpact == null && this.game.fighterAirborne();
    if (!falling) this.game.vehicle.speed = 0;
    // a jet shot down falls trailing black smoke and fire
    if (falling) this.game.combatLayer?.smokePlayer(true);
    const now = performance.now();
    // Let the blast (and a jet's fall) play before the bill and the move.
    this.death = { until: now + (falling ? 12000 : 2600), falling, jet: falling || jetImpact != null,
      puffAt: now + 250, crash: null, dragonWreck: dragon?.id };
    if (jetImpact != null) this.deathImpact(jetImpact);
  }

  /** Dying: the controls are dead and nothing more can hurt us. */
  get dying() { return this.death != null; }
  private death: { until: number; falling: boolean; jet: boolean; puffAt: number; crash: Position | null; dragonWreck?: string } | null = null;

  /** A jet hit the ground, a roof or a wall: it bursts into pieces, then the result. */
  deathImpact(impact: FighterImpact = { speed: 0 }) {
    const death = this.death;
    if (!death) return;
    this.game.combatLayer?.explodePlayer(1.3);
    this.game.combatLayer?.shatterPlayer(impact.speed, impact.wall);
    this.game.audio.explosion(null);
    this.game.vehicle.speed = 0;
    death.falling = false;
    death.crash = [...this.game.vehicle.position];
    // long enough to see the pieces fly and come down
    death.until = performance.now() + 3200;
  }

  /** Every frame: now and then a burst of fire off a falling jet, then the rest of the wreck once it has been seen. */
  updateDeath(now: number) {
    const death = this.death;
    if (!death) return;
    if (death.falling && now >= death.puffAt) {
      death.puffAt = now + 420 + Math.random() * 380;
      this.game.combatLayer?.explodePlayer(0.45);
    }
    if (now < death.until || death.dragonWreck && this.game.combatLayer?.playingDeath(death.dragonWreck)) return;
    this.death = null;
    this.finishWreck(death);
  }

  private finishWreck(death: { jet: boolean; crash: Position | null }) {
    if (this.game.board.surviving) { this.game.board.endPurgatory(); return; }
    const failed = this.game.board.failMission();
    this.game.playerHp = this.game.playerMaxHp;
    // a jet shot down stands whole on a road near where it came down (looked for back along its
    // way: its pieces flew on ahead); anything else is towed to a hospital or a filling station
    const drop = death.jet ? null : this.game.nearestRescue();
    const kind = drop?.kind ?? 'here';
    const fine = WRECK_COSTS[kind];
    this.game.playerMoney = Math.max(0, this.game.playerMoney - fine);
    const heading = this.game.vehicle.heading;
    const wreckSpot = drop ? drop.position
      : death.jet ? this.game.spawn.findFreeRoad(offsetPosition(death.crash ?? this.game.vehicle.position, -Math.sin(heading) * 90, -Math.cos(heading) * 90), 800)?.position ?? null
        : this.game.spawn.nearbyRoadSpot();
    this.game.combatLayer?.smokePlayer(false);
    if (this.game.fighterAirborne()) this.game.resetFighterNow();
    this.game.vehicle.speed = 0;
    this.game.vehicle.throttle = 0;
    if (wreckSpot && this.game.mapLoaded) this.game.queueDrop(wreckSpot);
    // nowhere to put it: it is made whole where it is
    else this.game.combatLayer?.restorePlayer();
    const bill = t(`wreck.${kind}`, { fine: formatNumber(fine) });
    const text = failed ? `${t('mission.failed')} · ${bill}` : bill;
    // A mission result is already up. A plain wreck needs its own dialog, or the station opens at once.
    if (this.game.showingResult()) this.game.say(text, true);
    else this.game.onEventResult({ kind: 'wreck', won: false, text });
  }

  /** Everybody with a health meter over the car: us, mission bots, other players, shared traffic and test cars. */
  meterTargets(): Meter[] {
    const layer = this.game.combatLayer;
    const out: Meter[] = [{ id: 'player', name: t('you'), hp: this.game.playerHp, maxHp: this.game.playerMaxHp,
      position: this.game.renderVehicle.position, ...meterAnchor(this.game.car.id, this.game.altitude) }];
    // named cars carry their name above the bar, in their marker's colour
    for (const p of this.game.players.others()) out.push({ id: `net:${p.id}`, name: p.name, hp: p.hp, maxHp: vehicleMaxHp(p.car),
      position: p.position, color: PLAYER_MARKER_COLOR, ...meterAnchor(p.car, p.altitude) });
    const health = new Map((layer?.targetHealth() ?? []).map((h) => [h.id, h]));
    // a car up in the saucer's beam or on the hauler's hook: its meter goes up with it
    const held = layer?.carriedPose() ?? null;
    const at = (id: string, carId: string, position: Position, altitude: number | undefined, invasion = false) => held?.id === id
      ? { position: held.position, ...meterAnchor(carId, this.game.altitude + held.up) }
      : { position, ...meterAnchor(carId, altitude, invasion) };
    for (const h of health.values()) {
      const invasion = h.id === UFO_ID;
      // a dragon gets its bar once it is down out of its portal; a cloaked saucer shows none
      if (h.hp <= 0 || h.arriving || (!invasion && !h.team) || invasion && this.game.board?.invasion?.pose.hidden) continue;
      out.push({ id: h.id, name: driverLabel(h), hp: h.hp, maxHp: h.maxHp,
        color: this.teamColor(h.team !== 'blue'), ...at(h.id, h.car.id, h.position, h.altitude, invasion) });
    }
    this.game.trafficBots.forEach((bot, index) => {
      if (this.game.isPropBot(bot.id)) return;
      if (layer && !layer.isTargetAlive(bot.id)) return;
      const h = health.get(bot.id);
      if (h?.team) return; // already included with its team above
      out.push({ id: bot.id, name: driverLabel(bot), hp: h?.hp ?? bot.car.maxHp, maxHp: h?.maxHp ?? bot.car.maxHp,
        color: bot.id === 'wanted' ? MISSION_COLORS.bounty.main : TRAFFIC_MARKER_COLORS[index % TRAFFIC_MARKER_COLORS.length],
        ...at(bot.id, bot.car.id, bot.position, h?.altitude) });
    });
    for (const e of layer?.extraHealth() ?? []) {
      if (!this.roster.has(e.id) && (this.game.board?.surviving || e.id.includes(':k')) && e.hp >= e.maxHp) continue;
      out.push({ id: e.id, name: driverLabel(e), hp: e.hp, maxHp: e.maxHp,
        color: e.city ? e.color : undefined, ...at(e.id, e.car.id, e.position, e.altitude, e.id === UFO_ID) });
    }
    for (const meter of out) {
      const participant = this.roster.get(meter.id);
      if (!participant) continue;
      meter.name = participant.name;
      meter.color = participant.color;
    }
    return out;
  }

  updateHealthMarkers(refill = true) {
    // M map: no floating HP bars (they read as green stripes over every car / traffic).
    if (!this.game.driving || this.game.mapInspecting()) { this.healthMeters.hide(); return; }
    const { width, height } = this.game.map.viewSize();
    this.healthMeters.update(this.meterTargets(), (p, altitude) => this.game.map.project(p, altitude), width, height, refill);
  }

  private placedMarkers = new Set<string>();

  ensureTrafficMarkers() {
    if (!this.trafficMarkerLayer) {
      this.trafficMarkerLayer = document.createElement('div');
      this.trafficMarkerLayer.className = 'traffic-indicators';
      this.game.host.appendChild(this.trafficMarkerLayer);
    }
    const markerLayer = this.trafficMarkerLayer;
    const active = new Set(
      this.game.trafficBots.filter((bot) => bot.id !== 'wanted' && !this.game.isPropBot(bot.id)).map((bot) => bot.id),
    );
    for (const [id, marker] of this.trafficMarkers) {
      if (active.has(id)) continue;
      marker.element.remove();
      this.trafficMarkers.delete(id);
    }
    this.game.trafficBots.forEach((bot, index) => {
      // bounty bandit: chase arrow is bounty-indicator only (no second name tag)
      if (bot.id === 'wanted' || this.game.isPropBot(bot.id)) return;
      if (this.trafficMarkers.has(bot.id)) return;
      const marker = nameIndicator('traffic-indicator', TRAFFIC_MARKER_COLORS[index % TRAFFIC_MARKER_COLORS.length]);
      marker.name.textContent = driverLabel(bot);
      markerLayer.appendChild(marker.element);
      this.trafficMarkers.set(bot.id, marker);
    });
  }

  updateTrafficMarkers() {
    const hide = (marker: { element: HTMLElement }) => { if (marker.element.style.display !== 'none') marker.element.style.display = 'none'; };
    // Named mission bots (arena / race / …) — on the HUD and on the M map.
    // Wanted uses bounty-indicator; ambient shared traffic stays unmarked.
    if (!this.game.driving || !this.game.trafficBots.length) { this.trafficMarkers.forEach(hide); return; }
    this.ensureTrafficMarkers();
    // (every marker used to be hidden and then shown again each frame: a restyle of them all)
    const placed = this.placedMarkers;
    placed.clear();
    this.game.trafficBots.forEach((bot, index) => {
      if (bot.id === 'wanted' || this.game.isPropBot(bot.id)) return;
      const marker = this.trafficMarkers.get(bot.id);
      if (!marker) return;
      placed.add(bot.id);
      const dead = !(this.game.combatLayer?.isTargetAlive(bot.id) ?? true);
      const color = dead ? '#8b9198' : TRAFFIC_MARKER_COLORS[index % TRAFFIC_MARKER_COLORS.length];
      const label = driverLabel(bot);
      // written only when it changes
      if (marker.element.dataset.paint !== color) {
        marker.element.dataset.paint = color;
        marker.element.style.setProperty('--traffic-color', color);
        marker.element.classList.toggle('is-dead', dead);
      }
      if (marker.name.textContent !== label) marker.name.textContent = label;
      this.game.placeTargetIndicator(marker, bot.position, MARKER_PIN_METERS);
    });
    for (const [id, marker] of this.trafficMarkers) if (!placed.has(id)) hide(marker);
  }
}
