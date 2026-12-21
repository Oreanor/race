import { isVintageTrain } from '@/rendering/TrainsLayer';
import { activeHorn } from '../audio/trafficHorn.ts';
import { bearingTo } from './Bounty.ts';
import { SAUCER_ID, SAUCER_SPEED, TIME_MACHINE_ID } from './Saucer.ts';
import { AMBULANCE_ID, emergencySirenKind, FIRE_TRUCK_ID, isEmergencyResponse, POLICE_IDS } from './tuning.ts';
import type { GameEngine } from './GameEngine.ts';
import { metersBetween, type Position } from './VehicleController.ts';

/** all our track round us goes to the server again this often (ms), new pieces as they come in */
const RAIL_REFRESH_MS = 60_000;

/** What this part reads and drives in the game. */
export type SoundSceneGame = Pick<GameEngine, 'altitude' | 'approachFrom' | 'audio' | 'beaconsOn' | 'board' | 'car' | 'coins' | 'collisions' | 'combatLayer' | 'crime' | 'driving' | 'fuel' | 'ground' | 'isFighter' | 'isMech' | 'jobs' | 'keys' | 'map' | 'mapShown' | 'mode' | 'nitro' | 'paused' | 'players' | 'rails' | 'settings' | 'sharedTraffic' | 'timeMachineThrust' | 'trafficBots' | 'trainLayer' | 'trainTraffic' | 'vehicle' | 'wanted'>;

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
  private railUpload: ReturnType<GameEngine['rails']['segments']> | null = null;
  private railUploadId: string | null = null;
  private railUploadAt = 0;
  /** track the server has had from us (by its ends): sent once, again only after we drove far off (it forgets) */
  private railSent = new Map<string, [Position, Position, boolean]>();
  /** when all of it goes again (a piece lost on the way must not leave a gap in the line for good) */
  private railRefreshAt = 0;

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
    const id = this.game.players.id();
    // online in the car: the server's trains, the same for everybody round; in the menu or alone, our own
    // (the server runs trains only round players who drive)
    const shared = id != null && this.game.driving;
    this.game.combatLayer?.setSharedCraters?.(shared ? this.game.players.sharedHoles : null);
    if (shared) {
      if (id !== this.railUploadId) {
        // a new connection (or back in the car): the server may know none of our track. It takes track only
        // from a player whose place it has, so the first goes a moment after our first report
        this.railUpload = null;
        this.railUploadAt = performance.now() + 1500;
        this.railUploadId = id;
        this.railSent.clear();
        this.railRefreshAt = performance.now() + RAIL_REFRESH_MS;
      }
      this.game.trainTraffic.follow();
      this.sendRails(here, performance.now());
      this.game.trainTraffic.moveRemote(this.game.players.serverNow());
    } else {
      this.railUploadId = null;
      this.game.trainTraffic.local();
      this.game.trainTraffic.update(dt, here, hidden);
    }
    const poses = this.game.trainTraffic.poses();
    // the server's cars keep its spacing: each model is fitted to its car's length
    this.game.trainLayer.setCars(poses, here, this.game.settings.terrain, shared);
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

  /**
   * Our track round us, for the trains the server runs: only what it has not had from us yet. It takes
   * track within RAIL_RANGE (5.2 km) of us and forgets what lies far from every player, so a piece is
   * sent with both ends within 5 km, and forgotten here once one end is 5.5 km off.
   */
  private sendRails(here: [number, number], now: number) {
    if (now < this.railUploadAt) return;
    if (!this.railUpload) {
      if (now >= this.railRefreshAt) {
        this.railRefreshAt = now + RAIL_REFRESH_MS;
        this.railSent.clear();
      }
      for (const [key, [a, b]] of this.railSent) {
        if (Math.max(metersBetween(here, a), metersBetween(here, b)) > 5500) this.railSent.delete(key);
      }
      this.railUpload = this.game.rails.segments(here, 4400);
    }
    const batch = [];
    // Bound a pass even when every segment has already been sent or the
    // terrain has not arrived. Resume at the same iterator on the next pass.
    const until = performance.now() + 2;
    for (let i=0; batch.length < 192; i++) {
      if (i && i % 8 === 0 && performance.now() >= until) break;
      const next = this.railUpload.next();
      if (next.done) {
        this.railUpload = null;
        break;
      }
      const [kind, a, b] = next.value;
      const key = `${kind}:${a[0]},${a[1]},${b[0]},${b[1]}`;
      const sent = this.railSent.get(key);
      if (sent?.[2] || Math.max(metersBetween(here, a), metersBetween(here, b)) > 5000) continue;
      // Upload heights once with the segment. Trains in a different layer can
      // still run below a broken flyover.
      const ha = this.game.map.groundAt(a, null), hb = this.game.map.groundAt(b, ha);
      const ready = ha != null && hb != null;
      if (ready) next.value.push(ha, hb);
      else if (sent) continue; // Retry missing heights without resending the same flat track.
      this.railSent.set(key, [a, b, ready]);
      batch.push(next.value);
    }
    if (batch.length) this.game.players.rails(batch);
    this.railUploadAt = now + (this.railUpload ? 160 : 3000);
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
      (isEmergencyResponse(bot.id) || (this.game.crime.heist || this.game.board?.surviving) && bot.id.startsWith('police-')) && alive(bot.id))
      .map(bot => ({
        id: bot.id, position: bot.position, velocity: velocityOf(bot.controller.speed, bot.controller.heading),
        kind: emergencySirenKind(bot.car.id),
      }));
    police.push(...this.game.sharedTraffic.responseSirens(now));
    const alarm = crime.alarmSource(now);
    if (alarm) police.push(alarm);
    const horns = this.game.sharedTraffic.remoteHorns(now);
    const engines = [
      ...this.game.trafficBots.filter((bot) => !bot.id.startsWith('police') && alive(bot.id)),
      ...this.game.sharedTraffic.drivenBodies().map(body => body.bot),
    ].map(({ id, controller, horn }) => {
      const car = { id, position: controller.position, velocity: velocityOf(controller.speed, controller.heading) };
      const call = activeHorn(horn, now);
      if (call) horns.push({ ...car, ...call });
      return car;
    });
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
      fidget: this.game.vehicle.fidget,
      muteEngine: this.game.isMech() || this.game.car.engine === 0 || hoverJet > 0,
      jet: this.game.isMech() ? this.game.vehicle.boost : hoverJet,
      flame: this.game.combatLayer?.flameIntensity(),
      waterSpraying: this.game.combatLayer?.waterSpraying(now),
      flames: this.game.combatLayer?.flameSources(now),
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
      horns,
      trains,
    });
  }
}
