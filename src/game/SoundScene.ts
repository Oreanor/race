import { isVintageTrain } from '@/rendering/TrainsLayer';
import { bearingTo } from './Bounty.ts';
import { SAUCER_ID, SAUCER_SPEED, TIME_MACHINE_ID } from './Saucer.ts';
import { AMBULANCE_ID, emergencySirenKind, FIRE_TRUCK_ID, isEmergencyResponse, POLICE_IDS } from './tuning.ts';
import type { GameEngine } from './GameEngine.ts';
import type { Position } from './VehicleController.ts';

/** What this part reads and drives in the game. */
export type SoundSceneGame = Pick<GameEngine, 'altitude' | 'approachFrom' | 'audio' | 'beaconsOn' | 'board' | 'car' | 'coins' | 'collisions' | 'combatLayer' | 'crime' | 'driving' | 'fuel' | 'ground' | 'isFighter' | 'isMech' | 'jobs' | 'keys' | 'map' | 'mapShown' | 'mode' | 'nitro' | 'paused' | 'settings' | 'sharedTraffic' | 'timeMachineThrust' | 'trafficBots' | 'trainLayer' | 'trainTraffic' | 'vehicle' | 'wanted'>;

/**
 * The world as heard each frame, and the trains on the real tracks: our engine and tyres,
 * the street, sirens, other cars' engines and the trains rolling by.
 */
export class SoundScene {
  constructor(private game: SoundSceneGame) {}

  /** the invaders' saucer, while it is up (its wreck goes quiet), with its drift for the Doppler */
  private ufoLast: { at: number; position: Position } | null = null;
  private ufoHeard() {
    const flight = this.game.board?.invasion;
    if (!flight || flight.wreckTime) { this.ufoLast = null; return null; }
    const now = performance.now(), position = flight.pose.position;
    const last = this.ufoLast, dt = last ? (now - last.at) / 1000 : 0;
    const velocity: [number, number] = last && dt > 0
      ? [(position[0] - last.position[0]) * 111_319.49 * Math.cos(position[1] * Math.PI / 180) / dt, (position[1] - last.position[1]) * 111_319.49 / dt]
      : [0, 0];
    this.ufoLast = { at: now, position: [...position] as Position };
    return { id: 'ufo', position, velocity };
  }

  /** Locomotive positions last frame, for speed (Doppler, clack rate). */
  trainHeard = new Map<string, { at: number; front: [number, number] }>();

  /** Trains run in the menu and while driving; born and retired out of sight. */
  updateTrains(dt: number) {
    if (!this.game.trainLayer || !this.game.mapShown) return;
    const center = this.game.map.getCenter();
    const here: [number, number] = this.game.driving ? this.game.vehicle.position : [center.lng, center.lat];
    const bearing = this.game.map.getBearing();
    // behind the camera = more than ~110° off where it looks
    const hidden = (p: [number, number]) => {
      const off = Math.abs(((bearingTo(here, p) - bearing + 540) % 360) - 180);
      return off > 110;
    };
    this.game.trainTraffic.update(dt, here, hidden);
    const poses = this.game.trainTraffic.poses();
    this.game.trainLayer.setCars(poses, here, this.game.settings.terrain);
    // derailed cars still burning: their flames (drawn by the vehicle layer)
    const fires = [];
    for (const car of poses) {
      if (!car.wreck || car.wreck.burn <= 0) continue;
      const mid: [number, number] = [(car.front[0] + car.back[0]) / 2, (car.front[1] + car.back[1]) / 2];
      const cos = Math.cos(mid[1] * Math.PI / 180);
      const de = (car.front[0] - car.back[0]) * cos, dn = car.front[1] - car.back[1];
      fires.push({
        id: car.trainId + ':' + car.index, position: mid,
        altitude: this.game.trainLayer.carAltitude(car.trainId, car.index) ?? this.game.map.groundAt(mid) ?? this.game.altitude,
        heading: Math.atan2(de, dn), strength: car.wreck.burn, length: Math.hypot(de, dn) * 111319.49,
      });
    }
    this.game.combatLayer?.setTrainFires(fires);
  }

  /** The scene as heard this frame: our car, the street, sirens, engines and trains around. */
  soundFrame(now: number) {
    const { audio, board, jobs, driving, approachFrom, mode, crime, wanted } = this.game;
    const onErrand = Boolean(board.errand) || jobs.busTour.active || jobs.taxi.active || jobs.impoundActive;
    audio.errandMusic(driving && !approachFrom && mode === 'roam' && !crime.heist && !wanted.fight && onErrand);
    const velocityOf = (speed: number, heading: number): [number, number] => [Math.sin(heading) * speed, Math.cos(heading) * speed];
    if (now - this.game.coins.urbanAt > 2000) {
      this.game.coins.urbanAt = now;
      // houses in the collision reach around us: a crowded street hums, a field is quiet
      this.game.coins.urbanLevel = Math.min(1, this.game.collisions.polygons.length / 400);
    }
    const alive = (id: string) => this.game.combatLayer?.isTargetAlive(id) !== false;
    const police = this.game.trafficBots.filter(bot =>
      (isEmergencyResponse(bot.id) || this.game.crime.heist && bot.id.startsWith('police-')) && alive(bot.id))
      .map(bot => ({
        id: bot.id, position: bot.position, velocity: velocityOf(bot.controller.speed, bot.controller.heading),
        kind: emergencySirenKind(bot.car.id),
      }));
    police.push(...this.game.sharedTraffic.responseSirens(now));
    const engines = [
      ...this.game.trafficBots.filter((bot) => !bot.id.startsWith('police') && alive(bot.id)),
      ...this.game.sharedTraffic.drivenBodies().map((body) => ({ id: body.id, position: body.controller.position, controller: body.controller })),
    ].map((bot) => ({ id: bot.id, position: bot.position as [number, number], velocity: velocityOf(bot.controller.speed, bot.controller.heading) }));
    // Use the same end of the locomotive in both directions for the sound source.
    const trains = [];
    const seen = new Set<string>();
    for (const car of this.game.trainTraffic.poses()) {
      if (car.index !== 0) continue;
      const front = car.reversed ? car.back : car.front;
      seen.add(car.trainId);
      const last = this.trainHeard.get(car.trainId);
      const dt = last ? (now - last.at) / 1000 : 0;
      const velocity: [number, number] = last && dt > 0
        ? [(front[0] - last.front[0]) * 111_319.49 * Math.cos(front[1] * Math.PI / 180) / dt, (front[1] - last.front[1]) * 111_319.49 / dt]
        : [0, 0];
      this.trainHeard.set(car.trainId, { at: now, front });
      trains.push({ id: car.trainId, position: front, velocity, kind: car.kind, vintage: isVintageTrain(car.trainId) });
    }
    for (const id of this.trainHeard.keys()) if (!seen.has(id)) this.trainHeard.delete(id);
    // our own siren while our lights are on
    const ownCar = this.game.car.id;
    const ownSiren = this.game.beaconsOn && (ownCar === AMBULANCE_ID || ownCar === FIRE_TRUCK_ID || POLICE_IDS.has(ownCar))
      ? emergencySirenKind(ownCar) : null;
    const travel = this.game.vehicle.heading - this.game.vehicle.slip;
    const hoverJet = this.game.timeMachineThrust();
    this.game.audio.frame({
      active: this.game.driving && !this.game.paused && !this.game.approachFrom && !this.game.ground.plunge,
      revs: this.game.vehicle.revs,
      muteEngine: this.game.isMech() || this.game.car.engine === 0 || hoverJet > 0,
      jet: this.game.isMech() ? this.game.vehicle.boost : hoverJet,
      flame: this.game.combatLayer?.flameIntensity(),
      saucer: this.game.car.id === SAUCER_ID ? Math.abs(this.game.vehicle.speed) / SAUCER_SPEED : undefined,
      ufo: this.ufoHeard(),
      speed: this.game.vehicle.speed,
      throttle: this.game.keys.has('KeyW'),
      boost: this.game.nitro.active && !this.game.fuel.empty && this.game.car.id !== TIME_MACHINE_ID,
      slip: this.game.vehicle.slip,
      litres: this.game.car.engine,
      position: this.game.vehicle.position as [number, number],
      heading: this.game.vehicle.heading,
      velocity: velocityOf(this.game.vehicle.speed, travel),
      ear: this.game.map.cameraRange(),
      night: this.game.map.nightLevel(),
      urban: this.game.coins.urbanLevel,
      police,
      ownSiren,
      engines,
      trains,
    });
  }
}
