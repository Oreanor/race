import { cars } from '../../config/vehicle.config.ts';
import { t } from '@/i18n';
import { metersBetween } from '../meters.ts';
import { DRAGON_SCALE, DRAGON_STEP_HEIGHT } from '../mech/MechSpec.ts';
import { offsetPosition, type Position, type VehicleController } from '../VehicleController.ts';
import type { Destruction } from '../../world3d/map/destruction.ts';
import { createTrafficBot } from '../TrafficBots.ts';
import { POLICE_IDS, SURVIVAL_PAY_PER_MINUTE } from '../tuning.ts';
import type { MissionsGame } from './Missions.ts';
import type { GameSave } from '../save.ts';

/** Only the time prize comes back from the offline city. */
export class PurgatoryRun {
  seconds = 0;
  kills = 0;
  finished = false;
  private lastRam?: { at: Position; bottom: number; flying: boolean };

  constructor(readonly start: string, public save: GameSave) {}

  get reward() { return Math.round(this.seconds * SURVIVAL_PAY_PER_MINUTE / 60); }

  finish() {
    if (this.finished) return;
    this.finished = true;
    const cash = this.reward;
    this.save = { ...this.save, money: this.save.money + cash };
    return cash;
  }

  /** Sweep the chest as the dragon advances. The space under a walking
   * dragon stays open for low houses until an actual paw lands on them. */
  ram(world: Destruction, vehicle: VehicleController, altitude: number, flying: boolean, now: number) {
    if (this.finished || !flying && Math.abs(vehicle.speed) < 0.3) return;
    const forward = Math.sign(vehicle.speed) * 2.8 * DRAGON_SCALE;
    const at = offsetPosition(vehicle.position, Math.sin(vehicle.heading) * forward, Math.cos(vehicle.heading) * forward);
    const bottom = altitude + (flying ? 0 : DRAGON_STEP_HEIGHT * 0.5);
    const last = this.lastRam;
    if (last && last.flying === flying && Math.abs(last.bottom - bottom) < 4 && metersBetween(last.at, at) < 5) return;
    this.lastRam = { at, bottom, flying };
    world.hit({ at, altitude, radius: 3.1 * DRAGON_SCALE, power: 1, arrival: now,
      contact: { kind: flying ? 'flight' : 'ram', bottom, top: altitude + DRAGON_STEP_HEIGHT * 2.3 } });
  }

  get time() {
    const digits = (n: number) => String(Math.floor(n)).padStart(2, '0');
    return digits(this.seconds / 60) + ':' + digits(this.seconds % 60);
  }
}

const patrols = cars.filter(car => POLICE_IDS.has(car.id));

/** The same drivers, road routing and guns as in a bank chase. No arrest or escape condition. */
export class PurgatoryChase {
  private sent = 0;
  private nextDispatch = 0;
  private wrecks = new Map<string, number>();

  update(game: MissionsGame, now: number) {
    const here = game.vehicle.position;
    let changed = false;
    for (let i = game.trafficBots.length - 1; i >= 0; i--) {
      const { id, position } = game.trafficBots[i];
      if (game.combatLayer?.isTargetAlive(id) === false && !this.wrecks.has(id)) this.wrecks.set(id, now);
      if (metersBetween(position, here) < 720 && now - (this.wrecks.get(id) ?? now) < 3200) continue;
      this.wrecks.delete(id);
      game.botDriver.forget(id);
      game.combat.hunterGuns.delete(id);
      game.trafficBots.splice(i, 1);
      changed = true;
    }
    if (game.trafficBots.length >= 3 || now < this.nextDispatch) return changed;
    this.nextDispatch = now + 850;
    const car = patrols[this.sent % patrols.length];
    const bot = createTrafficBot(`police-${++this.sent}`, t('heist.police'), car, game.trafficNetwork,
      here, game.vehicle.heading, new Set(), 'hunt', this.sent * 7919, { min: 130, max: 310 });
    const distance = metersBetween(bot.position, here);
    if (distance < 80 || distance > 450 || game.map.groundAt(bot.position) == null
      || game.map.world.roofAt(...bot.position, game.map.exaggeration) != null) return changed;
    game.trafficBots.push(bot);
    return true;
  }
}
