import { cars } from '@/config/vehicle.config';
import type { FireIncident } from '@/rendering/WindowFires';
import type { GameEngine } from '../GameEngine.ts';
import { metersBetween } from '../meters.ts';
import { createTrafficBot, type TrafficBot } from '../TrafficBots.ts';
import { AMBULANCE_ID, FIRE_TRUCK_ID, POLICE_IDS, PURSUIT_ESCAPE_M } from '../tuning.ts';
import { offsetPosition, type Position } from '../VehicleController.ts';

type Host = Pick<GameEngine, 'trafficBots' | 'vehicle' | 'trafficNetwork' | 'combatLayer' | 'combat'>;
type Call = { windows: number; approach: number; rerouteAt?: number };
const DISPATCH_DELAY_MS = 25_000;
const SERVICE_LINGER_MS = 12_000;
const INITIAL_POLICE_COUNT = 2;
const REINFORCEMENT_INTERVAL_MS = 40_000;
const PURSUIT_MS = 85_000;
const FIRE_APPROACHES = [0, -26, 26, -48, 48];
const POLICE_CARS = [...POLICE_IDS];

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

  constructor(private host: Host) {}

  isParked(id: string) { return this.parked.has(id); }

  recordPlayerHit(now: number) {
    if (this.policeSent === 0 || now - this.lastDamage >= PURSUIT_MS) return;
    this.recordDamage(now);
  }

  private recordDamage(now: number) {
    this.lastDamage = now;
    if (this.nextReinforcementAt != null) this.additionalDamage = true;
  }

  reset() {
    this.calls.clear();
    this.parked.clear();
    this.fire = this.medical = undefined;
    this.currentHouse = this.serviceIdleSince = this.policeAt = this.nextReinforcementAt = undefined;
    this.nextScan = this.policeSent = 0;
    this.additionalDamage = false;
    this.lastDamage = -Infinity;
  }

  private dispatch(kind: 'fire' | 'medical' | 'police', at: Position, goal?: Position) {
    const serial = ++this.serial;
    const car = cars.find(entry => entry.id === (kind === 'fire' ? FIRE_TRUCK_ID : kind === 'medical' ? AMBULANCE_ID : POLICE_CARS[serial % POLICE_CARS.length]));
    if (!car) return undefined;
    const bot = createTrafficBot(`${kind}-response-${serial}`, car.name, car, this.host.trafficNetwork, at,
      this.host.vehicle.heading, new Set(), kind === 'police' ? 'hunt' : 'explore', serial * 7919, { min: 280, max: 470 });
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
    if (!layer || now < this.nextScan) return;
    this.nextScan = now + 650;
    const incidents = layer.playerFireIncidents()
      .filter(incident => metersBetween(this.host.vehicle.position, incident.pane.at) <= 1600)
      .sort((a, b) => a.started - b.started);
    const retire = new Set<string>();
    let changed = false;

    for (const incident of incidents) {
      let call = this.calls.get(incident.house);
      if (!call) {
        call = { windows: 0, approach: 0 };
        this.calls.set(incident.house, call);
      }
      if (incident.windows > call.windows) {
        this.policeAt ??= incident.started + DISPATCH_DELAY_MS;
        this.recordDamage(now);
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

    const pursuitExpired = now - this.lastDamage >= PURSUIT_MS;
    for (const bot of this.host.trafficBots) {
      if (bot.id.startsWith('police-response-')
        && (pursuitExpired || metersBetween(bot.position, this.host.vehicle.position) > PURSUIT_ESCAPE_M)) retire.add(bot.id);
    }
    if (pursuitExpired) {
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
