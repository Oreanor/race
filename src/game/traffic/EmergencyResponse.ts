import { cars, isWheeledCar } from '@/config/vehicle.config';
import { t } from '@/i18n';
import { flightFloor } from './policeFlight.ts';
import type { FireIncident } from '@/rendering/WindowFires';
import type { GameEngine } from '../GameEngine.ts';
import { eastNorth, metersBetween } from '../meters.ts';
import { BATTLE_TANK_ID, MECH_ID, POLICE_COPTER_ID, resolveLoadout, trackedOf, type MechLoadout } from '../mech/MechSpec.ts';
import { isCityRaider } from './CityPatrol.ts';
import { createTrafficBot, type TrafficBot } from '../TrafficBots.ts';
import { AMBULANCE_ID, FIRE_TRUCK_ID, isPatrolCar, POLICE_IDS, PURSUIT_ESCAPE_M } from '../tuning.ts';
import { offsetPosition, type Position } from '../VehicleController.ts';

type Host = Pick<GameEngine, 'trafficBots' | 'vehicle' | 'trafficNetwork' | 'combatLayer' | 'combat'
  | 'car' | 'mechLoadout' | 'driving' | 'playerHp' | 'sharedTraffic' | 'mode' | 'crime' | 'map' | 'altitude' | 'say' | 'places'>;
type Call = { windows: number; approach: number; rerouteAt?: number };
const DISPATCH_DELAY_MS = 25_000;
const SERVICE_LINGER_MS = 12_000;
const INITIAL_POLICE_COUNT = 2;
const REINFORCEMENT_INTERVAL_MS = 40_000;
const PURSUIT_MS = 85_000;
const FIRE_APPROACHES = [0, -26, 26, -48, 48];
const POLICE_CARS = [...POLICE_IDS];
const PATROL_NOTICE_M = 150;
const MECH_WAVE_MS = 3_000;
const MECH_REINFORCEMENT_MS = 15_000;
const MECH_PATROL_LIMIT = 8;
const AIR_PATROLS = 3;
const AIR_WRECKS = 6;
const AIR_HOUSES = 3;

/** Persistent upgrades count, switching the active arm mode or paint does not. */
function mechPatrolCount(loadout: MechLoadout) {
  const { chassis, cabin, shoulders } = resolveLoadout(loadout);
  return 3 + Number(chassis.id === 'trekker') + Number(cabin.id === 'bastion') + Number(shoulders.id === 'rk9');
}

/** One response crew handles the player's fires in order while a patrol follows the player. */
export class EmergencyResponse {
  private calls = new Map<string, Call>();
  private parked = new Set<string>();
  private serial = 0;
  private nextScan = 0;
  private fire?: TrafficBot;
  private medical?: TrafficBot;
  private currentHouse?: string;
  private serviceIdleSince?: number;
  private policeAt?: number;
  private policeSent = 0;
  private nextReinforcementAt?: number;
  private additionalDamage = false;
  private lastDamage = -Infinity;
  private mechWaveAt?: number;
  private mechExtra = 0;
  private wrecks = new Set<string>();
  private patrolsLost = 0;
  private airSent = false;
  private airHeist: Host['crime']['heist'] = null;
  /**
   * A fight in the city (the arena, an invasion, the visitors, the dragon): the
   * shooting is the mission. While it is on, and for the fires it left, none of that calls a patrol.
   */
  private quiet = false;
  private quietFrom = Infinity;
  private pardoned: { from: number; until: number }[] = [];

  constructor(private host: Host) {}

  get combatQuiet() { return this.quiet; }

  beginCombatQuiet(now: number) {
    if (this.quiet) return;
    this.quiet = true;
    this.quietFrom = now;
  }

  endCombatQuiet(now: number) {
    if (!this.quiet) return;
    this.quiet = false;
    this.pardoned.push({ from: this.quietFrom, until: now });
    if (this.pardoned.length > 32) this.pardoned.shift();
  }

  private excused(started: number) {
    if (this.quiet && started >= this.quietFrom) return true;
    return this.pardoned.some(span => started >= span.from && started <= span.until);
  }

  isParked(id: string) { return this.parked.has(id); }

  recordPlayerHit(now: number) {
    if (this.quiet) return;
    // Generic target damage also includes collisions and fighting city monsters.
    // Special vehicles have a separate, player-shot-only signal below.
    const id = this.host.car?.id;
    if (id && (id === MECH_ID || trackedOf(id) || isCityRaider(id))) return;
    if (this.policeSent === 0 || now - this.lastDamage >= PURSUIT_MS) return;
    this.recordDamage(now);
  }

  private responseSize() {
    const id = this.host.car?.id;
    if (!id) return 0;
    if (id === MECH_ID) return mechPatrolCount(this.host.mechLoadout);
    if (trackedOf(id)) return id === BATTLE_TANK_ID ? 6 : 5;
    return isCityRaider(id) ? 4 : 0;
  }

  recordPlayerShot(now: number, propertyHit: boolean) {
    if (this.quiet) return;
    if (!this.host.driving || this.host.playerHp <= 0 || this.host.mode !== 'roam' || this.host.crime.heist) return;
    const id = this.host.car.id;
    if (!isCityRaider(id) && !(propertyHit && (id === MECH_ID || trackedOf(id)))) return;
    this.policeAt ??= now;
    this.recordDamage(now);
  }

  private recordDamage(now: number) {
    this.lastDamage = now;
    if (this.nextReinforcementAt != null) this.additionalDamage = true;
  }

  private clearLosses() {
    this.wrecks.clear();
    this.patrolsLost = 0;
    this.airSent = false;
    this.airHeist = this.host.crime?.heist ?? null;
  }

  // This is the player's lethal hit, before the layer subtracts HP. A remote
  // wreck may take several packets to settle. Count it once, never a collision.
  recordPlayerWreck(id: string, now: number) {
    const { driving, playerHp, mode, crime, trafficBots, sharedTraffic } = this.host;
    if (this.quiet || !driving || playerHp <= 0 || (mode !== 'roam' && !crime.heist)) return;
    const car = trafficBots.find(bot => bot.id === id)?.car ?? sharedTraffic.trafficCar(id);
    if (!car || !isWheeledCar(car.id)) return;
    if (this.airHeist !== (crime.heist ?? null) || (!crime.heist && now - this.lastDamage >= PURSUIT_MS)) this.clearLosses();
    if (this.wrecks.has(id)) return;
    this.wrecks.add(id);
    if (isPatrolCar(car.id)) this.patrolsLost++;
    this.recordDamage(now);
  }

  private sendHelicopter() {
    const { vehicle, trafficBots, map, altitude, places } = this.host;
    const car = cars.find(c => c.id === POLICE_COPTER_ID)!;
    const serial = ++this.serial;
    // Come from a precinct when one is in range. Otherwise use a distant
    // approach over the road network, as for the other response units.
    const bot = createTrafficBot(`police-response-${serial}`, t('vehicle.policeCopter'), car, this.host.trafficNetwork,
      vehicle.position, 0, new Set(), 'hunt', serial * 7919, { min: 350, max: 520, departToward: vehicle.position });
    let nearest = 950;
    for (const site of places.civics.values()) {
      if (site.kind !== 'police') continue;
      const d = metersBetween(site.site, vehicle.position);
      if (d >= 250 && d < nearest) {
        nearest = d;
        bot.position = [...site.site];
      }
    }
    if (metersBetween(bot.position, vehicle.position) < 220)
      bot.position = offsetPosition(vehicle.position, -320, 260);
    const { east, north } = eastNorth(bot.position, vehicle.position);
    bot.controller.position = bot.position;
    bot.controller.heading = bot.heading = Math.atan2(east, north);
    bot.roadAltitude = Math.max(altitude + 54, flightFloor(map, bot.position, 16) + 35);
    trafficBots.push(bot);
    this.airSent = true;
    this.host.say(t('heist.airSupport'), true);
  }

  reset() {
    this.clearLosses();
    this.calls.clear();
    this.parked.clear();
    this.fire = this.medical = undefined;
    this.currentHouse = this.serviceIdleSince = this.policeAt = this.nextReinforcementAt = undefined;
    this.nextScan = this.policeSent = 0;
    this.additionalDamage = false;
    this.lastDamage = -Infinity;
    this.mechWaveAt = undefined;
    this.mechExtra = 0;
  }

  private dispatch(kind: 'fire' | 'medical' | 'police', at: Position, goal?: Position) {
    const serial = ++this.serial;
    const car = cars.find(entry => entry.id === (kind === 'fire' ? FIRE_TRUCK_ID : kind === 'medical' ? AMBULANCE_ID : POLICE_CARS[serial % POLICE_CARS.length]));
    if (!car) return undefined;
    const bot = createTrafficBot(`${kind}-response-${serial}`, car.name, car, this.host.trafficNetwork, at,
      this.host.vehicle.heading, new Set(), kind === 'police' ? 'hunt' : 'explore', serial * 7919,
      { min: 280, max: 470, departToward: goal });
    const distance = metersBetween(bot.position, at);
    if (distance < 160 || distance > 900 || this.host.trafficBots.some(other => metersBetween(other.position, bot.position) < 12)) return undefined;
    if (goal) this.route(bot, goal);
    this.host.trafficBots.push(bot);
    return bot;
  }

  private route(bot: TrafficBot, goal: Position) {
    this.parked.delete(bot.id);
    bot.goal = goal;
    bot.goalLocked = true;
    bot.route = [];
    bot.routeIndex = 1;
    bot.repathAt = 0;
  }

  private goal(incident: FireIncident, setback: number, along = 0) {
    const { at, oe, on } = incident.pane;
    const point = offsetPosition(at, oe * setback + on * along, on * setback - oe * along);
    return this.host.trafficNetwork.nearest(point, new Set(), 0, 60)?.position;
  }

  private parkAt(bot: TrafficBot | undefined, goal: Position | undefined) {
    if (!bot || !goal || !this.host.combatLayer?.isTargetAlive(bot.id)) return false;
    if (!bot.goal || metersBetween(bot.goal, goal) > 9) this.route(bot, goal);
    if (metersBetween(bot.position, goal) > 15) {
      if (this.parked.has(bot.id)) this.route(bot, goal);
      return false;
    }
    bot.controller.speed = 0;
    this.parked.add(bot.id);
    return true;
  }

  update(now: number) {
    const layer = this.host.combatLayer;
    if (!layer) return;
    const heist = this.host.crime?.heist ?? null;
    if (heist !== this.airHeist || (!heist && now - this.lastDamage >= PURSUIT_MS && (this.airSent || this.wrecks.size))) this.clearLosses();
    // Check losses before the heist can end on the last patrol's death.
    const heavyLosses = !this.airSent && (this.patrolsLost >= AIR_PATROLS || this.wrecks.size >= AIR_WRECKS);
    if (!heavyLosses && now < this.nextScan) return;
    this.nextScan = now + 650;
    const incidents = layer.playerFireIncidents()
      .filter(incident => metersBetween(this.host.vehicle.position, incident.pane.at) <= 1600)
      .sort((a, b) => a.started - b.started);
    const retire = new Set<string>();
    let changed = false;
    const fires = incidents.filter(i => !this.excused(i.started) && i.started > now - PURSUIT_MS);
    const spread = fires.length >= AIR_HOUSES && new Set(fires.map(i => i.house)).size >= AIR_HOUSES;
    if (!this.airSent && !this.quiet && this.host.driving && this.host.playerHp > 0 && (heavyLosses || spread)) {
      this.sendHelicopter();
      this.recordDamage(now);
      changed = true;
    }
    if (heist) {
      if (changed) layer.setTargets(this.host.combat.targetVehicles());
      return;
    }

    for (const incident of incidents) {
      let call = this.calls.get(incident.house);
      if (!call) {
        call = { windows: 0, approach: 0 };
        this.calls.set(incident.house, call);
      }
      if (incident.windows > call.windows) {
        if (!this.excused(incident.started)) {
          this.policeAt ??= incident.started + DISPATCH_DELAY_MS;
          this.recordDamage(now);
        }
        call.windows = incident.windows;
      }
    }
    const active = new Set(incidents.map(incident => incident.house));
    for (const house of this.calls.keys()) if (!active.has(house)) this.calls.delete(house);

    const eligible = incidents.filter(incident => now >= incident.started + DISPATCH_DELAY_MS);
    const incident = eligible.find(candidate => candidate.house === this.currentHouse) ?? eligible[0];
    this.currentHouse = incident?.house;
    const call = incident && this.calls.get(incident.house);
    if (incident && call) {
      this.serviceIdleSince = undefined;
      if (call.rerouteAt != null && now >= call.rerouteAt) {
        call.approach = (call.approach + 1) % FIRE_APPROACHES.length;
        call.rerouteAt = undefined;
      }
      const fireGoal = this.goal(incident, 14, FIRE_APPROACHES[call.approach]) ?? this.goal(incident, 14);
      const medicalGoal = this.goal(incident, 24);
      if (!this.fire && fireGoal) { this.fire = this.dispatch('fire', incident.pane.at, fireGoal); changed ||= Boolean(this.fire); }
      if (!this.medical && medicalGoal) { this.medical = this.dispatch('medical', incident.pane.at, medicalGoal); changed ||= Boolean(this.medical); }
      this.parkAt(this.medical, medicalGoal);
      if (this.parkAt(this.fire, fireGoal) && this.fire && call.rerouteAt == null
        && !layer.sprayFire(this.fire.position, incident, now)) {
        call.rerouteAt = now + 2100;
      }
    } else if (this.fire || this.medical) {
      this.serviceIdleSince ??= now;
      if (now - this.serviceIdleSince >= SERVICE_LINGER_MS) {
        for (const bot of [this.fire, this.medical]) if (bot) retire.add(bot.id);
        this.fire = this.medical = undefined;
      }
    }

    const size = this.host.driving && this.host.playerHp > 0 ? this.responseSize() : 0;
    if (size && isCityRaider(this.host.car.id)) {
      // Only a passing patrol reacts to the creature itself. Parked cars have
      // no crew. Calling distant reinforcements requires an actual attack.
      for (const bot of this.host.sharedTraffic.bots()) {
        if (bot.mood !== 'hunt' && isPatrolCar(bot.car.id)
          && metersBetween(bot.position, this.host.vehicle.position) <= PATROL_NOTICE_M) {
          this.host.combat.provoke(bot.id);
        }
      }
    }
    const pursuitExpired = now - this.lastDamage >= PURSUIT_MS;
    if (size && !pursuitExpired) {
      this.mechWaveAt ??= now;
    } else {
      this.mechWaveAt = undefined;
      this.mechExtra = 0;
    }
    let activePolice = 0;
    for (const bot of this.host.trafficBots) {
      if (!bot.id.startsWith('police-response-')) continue;
      if (pursuitExpired || metersBetween(bot.position, this.host.vehicle.position) > PURSUIT_ESCAPE_M) retire.add(bot.id);
      else if (size && bot.car.id !== POLICE_COPTER_ID && layer.isTargetAlive(bot.id)) activePolice++;
    }
    if (this.mechWaveAt != null) {
      // Bring patrols in from the road network in pairs. A lost unit is replaced
      // on a later wave, without letting wrecks build up in the traffic list.
      if (now >= this.mechWaveAt) {
        this.policeAt ??= now;
        this.nextReinforcementAt ??= now + MECH_REINFORCEMENT_MS;
        if (this.additionalDamage && now >= this.nextReinforcementAt) {
          this.mechExtra = Math.min(MECH_PATROL_LIMIT, this.mechExtra + 1);
          this.nextReinforcementAt = now + MECH_REINFORCEMENT_MS;
          this.additionalDamage = false;
        }
        const target = Math.min(MECH_PATROL_LIMIT, size + this.mechExtra);
        for (const bot of this.host.trafficBots) {
          if (bot.id.startsWith('police-response-') && !layer.isTargetAlive(bot.id)) retire.add(bot.id);
        }
        for (let i = 0; i < Math.min(2, target - activePolice); i++) {
          if (this.dispatch('police', this.host.vehicle.position)) { this.policeSent++; changed = true; }
        }
        this.mechWaveAt = now + MECH_WAVE_MS;
      }
    } else if (pursuitExpired) {
      this.policeAt = this.nextReinforcementAt = undefined;
      this.policeSent = 0;
      this.additionalDamage = false;
    } else if (incidents.length === 0 && this.policeSent === 0) {
      this.policeAt = undefined;
    } else if ((incident || this.policeSent > 0) && this.policeAt != null && now >= this.policeAt) {
      for (let i = this.policeSent; i < INITIAL_POLICE_COUNT; i++) {
        if (this.dispatch('police', this.host.vehicle.position)) { this.policeSent++; changed = true; }
      }
      if (this.policeSent >= INITIAL_POLICE_COUNT) this.nextReinforcementAt ??= now + REINFORCEMENT_INTERVAL_MS;
      if (this.additionalDamage && this.nextReinforcementAt != null && now >= this.nextReinforcementAt
        && this.dispatch('police', this.host.vehicle.position)) {
        this.policeSent++;
        this.nextReinforcementAt = now + REINFORCEMENT_INTERVAL_MS;
        this.additionalDamage = false;
        changed = true;
      }
    }
    if (retire.size) {
      this.host.trafficBots = this.host.trafficBots.filter(bot => !retire.has(bot.id));
      for (const id of retire) this.parked.delete(id);
      changed = true;
    }
    if (changed) layer.setTargets(this.host.combat.targetVehicles());
  }
}
