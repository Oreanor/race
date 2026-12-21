import { roadStart } from './roadStart.ts';
import { contactOverlap, groundBoxes, isLorry, recoil, tipsTrain } from './vehicleContact.ts';
import { carAxles, leavesSupport, roadCarPose, supportAltitude, type GroundSample } from './groundSupport.ts';
import { offsetPosition, type Position } from './VehicleController.ts';
import { t } from '@/i18n';
import { isVintageTrain } from '@/rendering/TrainsLayer';
import { isWheeledCar, type Car } from '@/config/vehicle.config';
import type { CarPose, TrainAction } from './Trains.ts';
import { GRAVITY, MECH_JET_SWING, METERS_PER_DEGREE, RAMP } from './tuning.ts';
import type { GameEngine } from './GameEngine.ts';
import type { WallClearance } from './BuildingCollisions.ts';
import type { CarSideRide } from './CarSideRide.ts';
import { DINO_BOUND_AIR, DINO_BOUND_FROM, DINO_BOUND_STANCE, DINO_RUN_MAX, DINO_RUN_S, DINO_CHASSIS, DINO_JUMP_GRAVITY, DINO_JUMP_HEIGHT, DINO_JUMP_RANGE, DINO_JUMP_SPEED, drownDepth, fordDepth, giantOf, hullHeight, trackCeiling, trackedOf } from './mech/MechSpec.ts';
import { LIZARD_ID, LIZARD_SWIM, LIZARD_WADE, SPIDER_ID, SPIDER_WADE } from './Spider.ts';

/** What this part reads and drives in the game. */
export type GroundGame = Pick<GameEngine, 'altitude' | 'audio' | 'car' | 'city' | 'collisions' | 'combatLayer' | 'driving' | 'hauler' | 'isMech' | 'map' | 'mechTouchdown' | 'modelPitch' | 'modelRoll' | 'placeCarAt' | 'rampTool' | 'renderVehicle' | 'say' | 'settings' | 'skimWall' | 'spawn' | 'trainLayer' | 'trainTraffic' | 'vehicle' | 'water' | 'wheelSampleTime'>;

/**
 * Our car against the ground: the wheels planted on the terrain (height, pitch, roll), flying
 * off crests and ramps under gravity, bridge decks, falling into the river, and trains as walls.
 */
/** the mech's jets: how hard they lift beyond holding it up (m/s²), how fast it may climb (m/s), how high (m) */
const JET_ACCEL = 18;
const JET_CLIMB = 14;
/** the mech falls this many times harder than gravity alone would pull it */
const MECH_FALL = 1.8;
const DINO_CROUCH_SECONDS = 0.224;
/** How much of the speed the water takes a second, in as deep as it can wade. */
const WADE_DRAG = 1.4;
/** Up out of the water onto a steep bank: how fast the body rises and how fast it goes on meanwhile (m/s). */
const CLIMB_OUT = 6, CLIMB_OUT_SPEED = 2.5;
/** One ring on the water after another (ms). */
const RING_MS = 280;
/** Down on the bed deeper than the sills: this long (s) to drive out before it sinks. */
const UNDER_WATER_S = 10;
/** Under the surface it drives the bed at most this share of its top speed. */
const UNDER_SPEED = 0.5;
/** Falling into water: how fast it takes the fall (1/s) and how much of gravity is left in it. */
const WATER_FALL_DRAG = 3, WATER_GRAVITY = 0.6;

export class Ground {
  constructor(private game: GroundGame) {}

  lastGround: number | null = null;

  wheelTargets = { altitude: 0, pitch: 0, roll: 0, ready: false, road: false };

  /** vertical motion: the car flies off crests and ramps under gravity */
  climb = 0;

  airborne = false;
  private dinoJumpHeld = false;
  private dinoJumpTime: number | null = null;
  private dinoLeaping = false;
  private dinoLeapStartDistance = 0;
  /** Space pressed mid-bound of a run: the jump goes off at the next footfall */
  private dinoJumpQueued = false;
  /** a leap off a run keeps its pace (and goes as much further: the time in the air is the same) */
  private dinoLeapSpeed = DINO_JUMP_SPEED;
  private dinoLeapRange = DINO_JUMP_RANGE;
  private dinoRunningLeap = false;
  get dinoInLeap() { return this.dinoLeaping; }
  get dinoLeapPace() { return this.dinoLeapSpeed; }
  get dinoLeapRemaining() { return Math.max(0, this.dinoLeapRange - (this.game.vehicle.distance - this.dinoLeapStartDistance)); }

  get dinoCrouch() {
    if (this.dinoJumpTime == null) return 0;
    const t = this.dinoJumpTime / DINO_CROUCH_SECONDS;
    const bend = Math.max(0, Math.min(1, t / 0.72, (1 - t) / 0.28));
    return bend * bend * (3 - 2 * bend);
  }

  resetDinoJump() {
    this.dinoJumpHeld = false;
    this.dinoJumpTime = null;
    this.dinoLeaping = false;
    this.dinoJumpQueued = false;
    this.dinoRunningLeap = false;
    this.dinoRunTime = 0;
    this.dinoBounding = false;
    this.dinoStance = 0;
  }

  /** the run-up: how long W has been held running (s), off a foot in a bound, on it for how long (s) */
  private dinoRunTime = 0;
  private dinoBounding = false;
  private dinoStance = 0;
  get dinoInBound() { return this.dinoBounding; }

  /**
   * The dinosaur's pace this tick: a walk, or with W held on, a run-up that keeps lengthening its
   * strides (slowly at first) up to DINO_RUN_MAX. Fast enough, it no longer steps: it pushes off
   * one foot and bounds through the air onto the other, and again, further at a higher pace.
   */
  dinoRun(dt: number, forward: boolean, ready: boolean) {
    const speed = this.game.vehicle.speed;
    // the run-up goes on while it keeps up with it; let go, back up or get stopped and it is over
    if (!forward || !ready || this.plunge || this.dinoLeaping) this.dinoRunTime = 0;
    else if (this.dinoRunTime === 0 && speed < DINO_CHASSIS.speed * 0.85) this.dinoRunTime = 0;
    else {
      const pace = this.dinoPace();
      this.dinoRunTime = speed < pace - 12 ? Math.max(0, this.dinoRunTime - dt * 2) : this.dinoRunTime + dt;
    }
    if (!this.airborne && !this.dinoLeaping) {
      if (this.dinoBounding) this.dinoBounding = false;
      this.dinoStance += dt;
      // (let go of W at a run, it bounds on while it slows: at that pace steps could not keep up)
      if (ready && speed > DINO_BOUND_FROM && this.dinoStance >= DINO_BOUND_STANCE) {
        // push off: the faster, the longer in the air (it covers the ground between footfalls)
        const k = Math.min(1, (speed - DINO_BOUND_FROM) / (DINO_RUN_MAX - DINO_BOUND_FROM));
        const air = DINO_BOUND_AIR[0] + (DINO_BOUND_AIR[1] - DINO_BOUND_AIR[0]) * k;
        this.climb = DINO_JUMP_GRAVITY * air / 2;
        this.airborne = true;
        this.dinoBounding = true;
        this.dinoStance = 0;
      }
    } else this.dinoStance = 0;
    return this.dinoPace();
  }

  private dinoPace() {
    const k = Math.min(1, this.dinoRunTime / DINO_RUN_S);
    return DINO_CHASSIS.speed + (DINO_RUN_MAX - DINO_CHASSIS.speed) * k * k;
  }

  dinoJump(dt: number, held: boolean, ready: boolean) {
    const pressed = held && !this.dinoJumpHeld;
    this.dinoJumpHeld = held;
    if (!ready || this.plunge || this.dinoLeaping) {
      this.dinoJumpTime = null;
      this.dinoJumpQueued = false;
      return false;
    }
    if (this.airborne) {
      // between two footfalls of a run: the jump waits for the next one (off a roof or a ramp it does not)
      if (pressed && this.dinoBounding) this.dinoJumpQueued = true;
      if (!this.dinoBounding) this.dinoJumpQueued = false;
      this.dinoJumpTime = null;
      return false;
    }
    const speed = this.game.vehicle.speed;
    const running = speed > DINO_BOUND_FROM;
    // at a run it springs straight off the stride, no crouch
    if ((pressed || this.dinoJumpQueued) && this.dinoJumpTime == null) this.dinoJumpTime = running ? DINO_CROUCH_SECONDS : 0;
    this.dinoJumpQueued = false;
    if (this.dinoJumpTime == null) return false;
    this.dinoJumpTime += dt;
    if (this.dinoJumpTime >= DINO_CROUCH_SECONDS) {
      this.dinoJumpTime = null;
      this.climb = Math.sqrt(2 * DINO_JUMP_GRAVITY * DINO_JUMP_HEIGHT);
      this.dinoLeapStartDistance = this.game.vehicle.distance;
      this.dinoLeapSpeed = Math.max(DINO_JUMP_SPEED, speed);
      this.dinoLeapRange = DINO_JUMP_RANGE * this.dinoLeapSpeed / DINO_JUMP_SPEED;
      this.dinoRunningLeap = running;
      this.dinoLeaping = true;
      this.dinoBounding = false;
      this.airborne = true;
      return true;
    }
    return false;
  }

  wasOnRamp = false;

  /** fell in the river: splash → sink → respawn on the nearest shore road */
  plunge: { at: number; waterAlt: number; from: number; pitch: number; roll: number; depth: number; ms: number } | null = null;
  /** In water over the sills (s): it drives the bed and has UNDER_WATER_S to get out before it sinks. */
  private underFor = 0;
  /** the last dry land under us (driving or flying over it): out at sea, where we come back up */
  lastDry: Position | null = null;
  private dryAt = 0;

  /**
   * The nearest dry land in the loaded tiles, rings out every 60 m up to 3 km (no water, no
   * houses checked: the caller looks for a road or a free spot there). A ring search of every
   * 15 m out to 800 m took over a second at sea and found nothing.
   */
  coastNear(origin: Position, maxDistance = 3000): Position | null {
    const map = this.game.map;
    const cos = Math.max(0.05, Math.cos(origin[1] * Math.PI / 180));
    for (let r = 60; r <= maxDistance; r += 60) {
      const count = Math.max(8, Math.round(r * Math.PI * 2 / 60));
      for (let k = 0; k < count; k++) {
        const a = k / count * Math.PI * 2;
        const p: Position = [origin[0] + Math.sin(a) * r / (METERS_PER_DEGREE * cos), origin[1] + Math.cos(a) * r / METERS_PER_DEGREE];
        if (map.waterLevelAt(p) == null && map.groundAt(p) != null) return p;
      }
    }
    return null;
  }

  /** The water under a point: its level and how deep it is. Null on land and up on a bridge. */
  waterAt(at: Position): { level: number; depth: number } | null {
    const { map, water, altitude, vehicle } = this.game;
    if (!water.covers(at, this.waterBridgeSupport(altitude, vehicle.heading))) return null;
    const level = map.waterLevelAt(at), depth = water.depthAt(at);
    return level == null || depth == null ? null : { level, depth };
  }

  /** How deep we can stand in water (m): a car to its sills, a lorry over its wheels, a tank to its turret, a walker to its chest. */
  wadeDepth() {
    const car = this.game.car;
    if (car.id === LIZARD_ID) return LIZARD_WADE;
    if (car.id === SPIDER_ID) return SPIDER_WADE;
    return fordDepth(car.id, isLorry(car));
  }

  /** How high the body stands over the feet (m). At the bed, water deeper than this covers it. */
  bodyTop() {
    const car = this.game.car;
    if (car.id === LIZARD_ID) return LIZARD_WADE;
    if (car.id === SPIDER_ID) return SPIDER_WADE;
    return hullHeight(car.id, isLorry(car));
  }

  /** The body has gone under: its top is at or below the surface. Still up in the air, it has not. */
  bodyUnder(water = this.waterAt(this.game.vehicle.position)) {
    if (!water || this.game.altitude > water.level + 0.35) return false;
    return this.game.altitude + this.bodyTop() <= water.level + 0.2;
  }

  /** In the water, not yet under: it drags. */
  dragWade(dt: number, water = this.waterAt(this.game.vehicle.position)) {
    if (!water || this.game.altitude > water.level) return;
    const drag = Math.min(1, (water.level - this.game.altitude) / Math.max(0.3, this.bodyTop()));
    const keep = Math.exp(-dt * WADE_DRAG * drag);
    this.game.vehicle.speed *= keep;
    this.game.vehicle.strafe *= keep;
  }

  private ringAt = -Infinity;
  private wading = false;
  /** hauling itself out of the water up a bank higher than a kerb */
  private climbingOut = false;

  /** A new chassis or a new spawn cannot inherit the last one's time under water. */
  resetWading() {
    this.underFor = 0;
    this.wading = this.climbingOut = false;
    this.ringAt = -Infinity;
  }

  /** A ring runs out over the water from where we are in it, the bigger we are the wider. */
  private ring(now: number, level: number) {
    if (now - this.ringAt < RING_MS) return;
    this.ringAt = now;
    const { car } = this.game;
    this.game.combatLayer?.waterRing(level, trackedOf(car.id)?.width ?? (giantOf(car.id)?.length ?? Math.max(car.length, this.game.isMech() ? 6 : 0)) * 0.6);
  }

  /** The bed under the water at `at` for someone standing there at `altitude`; null on land and on a bridge. */
  bedAt(at: Position, altitude: number, level = this.game.map.waterLevelAt(at)): number | null {
    const { map, water } = this.game;
    if (level == null || map.isDeckAt(at, altitude)) return null;
    const depth = water.depthAt(at);
    return depth == null ? null : level - depth;
  }

  /** Where the lizard at `altitude` swims at `at`: the height it floats at; null where its feet reach the bed (or on land). */
  lizardFloat(at: Position, altitude: number): number | null {
    const level = this.game.map.waterLevelAt(at);
    const bed = this.bedAt(at, altitude, level);
    return level == null || bed == null || level - bed <= LIZARD_SWIM ? null : level - LIZARD_SWIM;
  }

  /** Use actual immersion: a bumper or a track may still be supported by the bank.
   * Resistance stays continuous as water passes the sills, also when backing or strafing. */
  private wade(dt: number, now: number, level: number | null, giant: boolean) {
    const depth = level == null ? 0 : level - this.game.altitude;
    if (level == null || depth <= 0) {
      this.underFor = 0;
      this.wading = false;
      return;
    }
    const { car, vehicle } = this.game;
    const speed = Math.hypot(vehicle.speed, vehicle.strafe);
    if (!this.wading) {
      if (speed > 4 || this.airborne) this.game.audio.splash();
      if (this.airborne || !this.game.isMech() && !giant) this.ring(now, level);
      if (this.airborne && this.climb < -2) {
        this.game.combatLayer?.plungeSplash(0, Math.max(1, Math.sqrt(this.plungeHeight() / 3.2)), true, level);
      }
    }
    this.wading = true;
    const limit = this.wadeDepth();
    this.underFor = !giant && depth > limit ? this.underFor + dt : 0;
    if (this.underFor >= UNDER_WATER_S || giant && depth >= this.bodyTop() - 0.2) {
      this.beginPlunge(level, true);
      return;
    }
    if (this.airborne) return; // the fall has its own drag
    let keep = Math.exp(-dt * WADE_DRAG * Math.min(1, depth / limit));
    const top = car.maxSpeed * UNDER_SPEED;
    if (depth > limit && speed > top) keep = Math.min(keep, Math.max(top / speed, keep * keep));
    vehicle.speed *= keep;
    vehicle.strafe *= keep;
  }

  /** Every half second: if there is dry land under us, remember it (see tickPlunge). */
  noteDry(now: number) {
    if (this.plunge || now - this.dryAt < 500) return;
    this.dryAt = now;
    const at = this.game.vehicle.position;
    if (this.game.map.groundAt(at) != null && this.game.map.waterLevelAt(at) == null && !this.game.water.covers(at, true)) this.lastDry = [...at];
  }

  /**
   * Downward jets (`lift` 0…1) grant lift while the boost lasts.
   */
  jetLift(dt: number, strength: number, jetUp = 1, forward = false) {
    if (strength <= 0.05 || this.plunge || forward && !this.airborne) return;
    const lift = strength * Math.cos((1 - jetUp) * MECH_JET_SWING);
    const push = (GRAVITY + JET_ACCEL) * (forward ? 0.8 : 1) * lift;
    if (!this.airborne && push <= GRAVITY * MECH_FALL) return;
    const brake = forward ? Math.max(0, -this.climb - 4) * lift * 1.8 : 0;
    this.climb = Math.min(JET_CLIMB, this.climb + (push + brake) * dt);
    if (this.climb > 0) this.airborne = true;
  }

  /** Either axle can touch before the centre lands. Limit the tilt relative
   * to the road by the space left along its normal, without changing flight. */
  private clearRoad(ground: number) {
    const { pitch, roll } = this.wheelTargets;
    const dp = this.game.modelPitch - pitch, dr = this.game.modelRoll - roll;
    const clearance = Math.max(0, this.game.altitude - ground) * Math.cos(pitch) * Math.cos(roll);
    const travel = Math.hypot(dp, dr) * this.game.car.length / 2;
    if (travel > clearance) {
      this.game.modelPitch = pitch + dp * (clearance / travel);
      this.game.modelRoll = roll + dr * (clearance / travel);
    }
  }

  plantWheels(dt: number, now = performance.now(), pose: { position: Position; heading: number } = this.game.renderVehicle) {
    const hauler = this.game.hauler;
    if (hauler.hangAltitude != null) {
      this.game.altitude = hauler.hangAltitude;
      this.game.modelPitch = hauler.hangPitch;
      this.game.modelRoll = hauler.hangRoll;
      this.airborne = this.wasOnRamp = this.dinoLeaping = false;
      this.climb = 0;
      this.wheelTargets.ready = false;
      return;
    }
    if (this.plunge) return;
    const tank = trackedOf(this.game.car.id);
    const giant = giantOf(this.game.car.id);
    const centerWater = this.waterAt(pose.position);
    const dino = giant != null;
    const settle = (current: number, target: number) => {
      const gap = target - current;
      const rate = 14 + Math.min(22, Math.abs(gap) * 8);
      return current + gap * (1 - Math.exp(-dt * rate));
    };
    // A moving car needs the surface every frame. Reusing a 48 ms old wheel
    // target turns a continuous incline into a series of vertical steps.
    if (!this.wheelTargets.ready || dino && (this.airborne || Math.abs(this.game.vehicle.strafe) > 0.5)
      || Math.abs(this.game.vehicle.speed) > 0.5 || now - this.game.wheelSampleTime >= 48) {
      this.game.wheelSampleTime = now;
      const heading = pose.heading;
      const forwardEast = Math.sin(heading);
      const forwardNorth = Math.cos(heading);
      const rightEast = Math.cos(heading);
      const rightNorth = -Math.sin(heading);
      // Two overlapping discs cover the heel and toe of each broad sole.
      const soleRadius = giant?.soleRadius ?? 0;
      const axles = this.game.settings.terrain && !centerWater && isWheeledCar(this.game.car.id)
        ? this.game.combatLayer?.playerAxles ?? carAxles(this.game.car.length) : null;
      const reach = giant ? giant.reach : this.game.car.length * 0.38;
      const track = giant ? giant.track : tank ? tank.trackHalf : axles?.track ?? 0.85;
      const nose = axles?.front ?? reach, tail = axles?.rear ?? reach;
      // Five touching patches along each track and under the belly keep even a narrow kerb
      // under the hull between the front and rear wheels.
      const patch = tank ? Math.max(tank.trackWidth / 2, reach / 4) : 0;
      let dinoRoof: number | null = null;
      // terrain and roofs both support the car; clear a building only above its skin
      const sample = (along: number, side: number) => {
        const at = offsetPosition(pose.position, forwardEast * along + rightEast * side, forwardNorth * along + rightNorth * side);
        // pass altitude so overpass seams keep the deck (bare groundAt drops to the road below)
        const drawn = this.game.map.groundAt(at, this.game.altitude);
        // in the water the wheels go down to its bed
        const water = drawn == null ? null : along === 0 && side === 0 ? centerWater : this.waterAt(at);
        const terrain = drawn != null && water ? Math.min(drawn, water.level - water.depth) : drawn;
        // down in the water off a quay: the quay behind us (or beside us as we fall) no longer holds us up
        if (centerWater && !water && terrain != null && terrain > this.game.altitude + 1
          && (this.airborne || along * this.game.vehicle.speed < 0)) return null;
        // a roof carries the car only if it came from above (a jump, a landing): one far above
        // its wheels is a wall it is touching — long cars' bumpers reach past the wall
        // test, and taking that roof as ground used to lift them onto houses like a ramp
        // A projecting bumper can touch the road, but only the tracks lift the hull onto a ledge.
        if (tank && Math.abs(along) > reach) return terrain;
        const limit = tank ? trackCeiling(tank, this.airborne ? null : terrain, this.game.altitude)
          : this.game.altitude + (giant && !this.airborne ? giant.step : 0.6);
        const top = this.game.collisions.supportAt(at, dino || tank ? limit : Infinity, dino && side !== 0 ? soleRadius : patch);
        const roof = top != null && top <= limit ? top : null;
        if (dino && roof != null) dinoRoof = Math.max(dinoRoof ?? -Infinity, roof);
        const wreck = tank ? this.game.combatLayer?.tankWreckSupport(at, this.game.altitude) : null;
        // a parapet or a low retaining wall it steps over: the track rides up over it, all its width
        const guard = tank ? this.game.collisions.wallTopAt(at, limit, patch) : null;
        if (terrain == null && roof == null && wreck == null && guard == null) return null;
        return Math.max(terrain ?? -Infinity, roof ?? -Infinity, wreck ?? -Infinity, guard ?? -Infinity);
      };
      const frontLeft = sample(nose, -track);
      const frontRight = sample(nose, track);
      const rearLeft = sample(-tail, -track);
      const rearRight = sample(-tail, track);
      const center = sample(0, 0);
      const road = axles && roadCarPose(center, axles, frontLeft, frontRight, rearLeft, rearRight);
      const known = [frontLeft, frontRight, rearLeft, rearRight].filter((value): value is number => value != null);
      if (road) {
        const bumper = this.game.car.length * 0.5;
        const altitude = Math.max(road.altitude,
          (sample(bumper, 0) ?? -Infinity) - bumper * road.grade,
          (sample(-bumper, 0) ?? -Infinity) + bumper * road.grade);
        this.wheelTargets = { altitude, pitch: road.pitch, roll: road.roll, ready: true, road: true };
      } else if (known.length || dino && center != null) {
        const pair = (a: number | null, b: number | null) => a != null && b != null ? (a + b) / 2 : a ?? b;
        const frontCenter = tank ? sample(reach, 0) : null;
        const rearCenter = tank ? sample(-reach, 0) : null;
        const front = pair(pair(frontLeft, frontRight), frontCenter);
        const rear = pair(pair(rearLeft, rearRight), rearCenter);
        const left = pair(frontLeft, rearLeft);
        const right = pair(frontRight, rearRight);
        const clamp = (value: number) => Math.max(-0.42, Math.min(0.42, value));
        const pitch = front != null && rear != null ? clamp(Math.atan2(front - rear, nose + tail)) : this.game.modelPitch;
        const roll = left != null && right != null ? clamp(Math.atan2(left - right, track * 2)) : this.game.modelRoll;
        const supports: GroundSample[] = [];
        const add = (along: number, side: number, height: number | null) => {
          if (height != null) supports.push({ along, side, height });
        };
        add(nose, -track, frontLeft);
        add(nose, track, frontRight);
        add(-tail, -track, rearLeft);
        add(-tail, track, rearRight);
        add(reach, 0, frontCenter);
        add(-reach, 0, rearCenter);
        // Include the belly and bumpers when crossing a crest or a sharp bank.
        add(0, 0, center);
        if (tank) {
          for (const side of [-track, 0, track]) {
            if (side !== 0) add(0, side, sample(0, side));
            add(reach / 2, side, sample(reach / 2, side));
            add(-reach / 2, side, sample(-reach / 2, side));
          }
        }
        if (!dino) {
          const bumper = this.game.car.length * 0.5;
          add(bumper, 0, sample(bumper, 0));
          add(-bumper, 0, sample(-bumper, 0));
        }
        this.wheelTargets = {
          // The walker can land on a single sole. Cars lose support when their belly leaves the deck;
          // a tank stands on its tracks (on a steep slope its ends hold it more than a metre over the
          // ground at its middle, and dropping it to there shook it up and down while it stood)
          altitude: dino ? Math.max(dinoRoof ?? -Infinity, center ?? -Infinity, ...known)
            : !tank && !this.climbingOut && center != null && this.game.altitude - center > 1 ? center : supportAltitude(supports, pitch, roll),
          pitch: this.game.settings.terrain ? pitch : 0,
          roll: this.game.settings.terrain ? roll : 0,
          ready: true,
          road: false,
        };
      }
    }
    if (!this.wheelTargets.ready) return;
    const clamp = (value: number) => Math.max(-0.5, Math.min(0.5, value));
    const lift = this.game.driving ? this.game.rampTool.lift(pose.position) : null;
    const ground = this.wheelTargets.altitude + (lift ?? 0);
    const onRoad = this.wheelTargets.road && lift == null;
    const speed = Math.abs(this.game.vehicle.speed);
    this.wade(dt, now, lift == null ? centerWater?.level ?? null : null, !!giant);
    if (this.plunge) return;
    if (this.airborne) {
      // Apply gravity after any jet impulse. The nose follows the flight path.
      const gravity = this.dinoLeaping || this.dinoBounding ? DINO_JUMP_GRAVITY : GRAVITY * (this.game.isMech() ? MECH_FALL : 1);
      const change = gravity * dt;
      if (this.wading) {
        this.climb = this.climb * Math.exp(-dt * WATER_FALL_DRAG) - change * WATER_GRAVITY;
        this.game.vehicle.speed *= Math.exp(-dt * WATER_FALL_DRAG * 0.7);
        this.game.vehicle.strafe *= Math.exp(-dt * WATER_FALL_DRAG * 0.7);
      } else this.climb -= change;
      this.game.altitude += (this.climb + (this.dinoLeaping ? change * 0.5 : 0)) * dt;
      // (a bound only rocks it a little: it runs level, nose a touch up off the push, down to land)
      this.game.modelPitch = settle(this.game.modelPitch, clamp(Math.atan2(this.climb, Math.max(4, speed)) * (this.dinoBounding ? 0.3 : 0.8)));
      this.game.modelRoll = settle(this.game.modelRoll, 0);
      if (onRoad) this.clearRoad(ground);
      if (this.game.altitude <= ground && (!dino || this.climb <= 0)) {
        // touchdown: a thump as hard as the fall (climb is the vertical speed, m/s)
        // (each footfall of a run in bounds is a thud, not a landing from a leap)
        const wet = centerWater != null && ground < centerWater.level;
        if (wet && !this.wading) {
          // A fast fall can cross the entire shallows in one step.
          this.game.altitude = ground;
          this.wade(0, now, centerWater.level, !!giant);
        }
        if (this.game.isMech() || dino) this.game.mechTouchdown(-this.climb, this.dinoBounding, wet);
        else if (!wet && this.climb < -2) this.game.audio.land(-this.climb / 14);
        this.game.altitude = ground;
        this.airborne = false;
        if (this.dinoLeaping) {
          const vehicle = this.game.vehicle;
          // off a run it lands running on; from a standing jump, at a walk
          const top = this.dinoRunningLeap ? this.dinoPace() : DINO_CHASSIS.speed;
          vehicle.speed = Math.max(-DINO_CHASSIS.speed * 0.5, Math.min(top, vehicle.speed));
          vehicle.strafe = 0;
          this.dinoRunningLeap = false;
        }
        this.dinoLeaping = false;
        this.climb = 0;
      }
      return;
    }
    // the dinosaur stepping onto a house and off it again: the body rides up and down with
    // its soles in a moment, not at once (it snapped up a storey and dropped back, and the
    // camera, following it, made the whole street jump)
    if (giant && lift == null && Math.abs(ground - this.game.altitude) <= giant.step + 1) {
      const before = this.game.altitude;
      this.game.altitude += (ground - this.game.altitude) * (1 - Math.exp(-dt * 5));
      this.climb = (this.game.altitude - before) / Math.max(dt, 1e-3);
      this.game.modelPitch = settle(this.game.modelPitch, this.wheelTargets.pitch);
      this.game.modelRoll = settle(this.game.modelRoll, this.wheelTargets.roll);
      this.wasOnRamp = false;
      return;
    }
    // the ground falls away faster than gravity can pull the car down: it flies
    const predicted = this.game.altitude + this.climb * dt - 0.5 * GRAVITY * dt * dt;
    const smallTrackDrop = tank && !this.wasOnRamp && this.game.altitude - ground <= tank.step + 0.35;
    if (lift == null && !smallTrackDrop && leavesSupport(this.game.altitude, ground, this.climb, dt, speed, this.wasOnRamp)) {
      this.airborne = true;
      this.game.altitude = predicted;
      if (onRoad) this.clearRoad(ground);
      this.climb -= GRAVITY * dt;
      if (this.wasOnRamp && this.game.rampTool.ramp) this.game.rampTool.ramp.usedAt = now;
      this.wasOnRamp = false;
      return;
    }
    const before = this.game.altitude;
    const rise = ground - before;
    this.climbingOut = !giant && lift == null && rise > 0.05 && (this.climbingOut || this.wading && rise > 0.6);
    if (this.climbingOut) {
      // (at once it would jump up the whole quay in a frame)
      this.game.altitude += Math.min(rise, CLIMB_OUT * dt);
      this.game.vehicle.speed = Math.max(-CLIMB_OUT_SPEED, Math.min(CLIMB_OUT_SPEED, this.game.vehicle.speed));
      this.game.modelPitch = settle(this.game.modelPitch, this.wheelTargets.pitch);
      this.game.modelRoll = settle(this.game.modelRoll, this.wheelTargets.roll);
      this.climb = 0;
      return;
    }
    if (lift != null) {
      // on the ramp: straight up its slope
      this.game.altitude = ground;
      // up its slope — bigger ramps throw higher
      const ramp = this.game.rampTool.ramp!;
      const kick = Math.sqrt(2 * GRAVITY * Math.max(0.8, ramp.height * 1.4));
      this.climb = Math.min(kick, this.game.vehicle.speed * Math.cos(this.game.vehicle.heading - ramp.heading) * RAMP.grade);
      this.game.modelPitch = settle(this.game.modelPitch, Math.atan2(ramp.height, ramp.length));
    } else {
      // Ease the nose up a step instead of jumping several metres in a single frame.
      const climbingStep = tank && rise > 0.05 && rise <= tank.step + 0.35;
      // Easing downhill leaves the car suspended above a steady grade and
      // eventually trips leavesSupport. Follow the road in the same frame.
      this.game.altitude = onRoad || rise > 0 && !climbingStep ? ground : settle(before, ground);
      // a step in the surface (deck seam, curb) is not a launch: the car only gains as much
      // upward speed as a steep road could give it, else a 5 m seam threw it ~90 m up
      const measured = Math.min((this.game.altitude - before) / Math.max(dt, 1e-3), 1 + speed * 0.3);
      this.climb += (measured - this.climb) * (1 - Math.exp(-dt * 8));
      this.game.modelPitch = onRoad ? this.wheelTargets.pitch : settle(this.game.modelPitch, this.wheelTargets.pitch);
    }
    this.game.modelRoll = onRoad ? this.wheelTargets.roll : settle(this.game.modelRoll, this.wheelTargets.roll);
    this.wasOnRamp = lift != null;
  }

  wallClearance(scale: number, stepAltitude = this.game.altitude, tilted?: { width: number; height: number }): WallClearance {
    const { car, altitude, modelPitch } = this.game;
    const tank = trackedOf(car.id);
    const giant = giantOf(car.id);
    return {
      altitude, stepAltitude, pitch: modelPitch, tracked: !!tank && !this.airborne,
      driveHeight: this.airborne ? undefined : at => this.game.map.groundAt(at, altitude),
      height: tilted?.height ?? tank?.height ?? (giant ? giant.step * 2.3 : this.game.isMech() ? 4.5 : isLorry(car) ? 3.2 * scale : 1.8 * scale),
      // The usual three probes span 2 × (1.1 + 1.2) m. Narrowing their radius
      // must not pull the bumpers in with the sides.
      length: tank?.length ?? (car.length >= 7 ? car.length : tilted ? 4.6 : undefined),
      width: tilted?.width ?? tank?.width,
    };
  }

  /** In a slot a turn or the usual wall slide can put the other bumper
   * through the opposite wall. Keep the last clear heading and let the car
   * drive straight out (in either gear) if the requested pose won't fit. */
  resolveSideRide(ride: CarSideRide, from: Position, oldHeading: number, dt: number) {
    const { vehicle, collisions } = this.game;
    const shape = this.wallClearance(1, this.game.altitude, ride.clearance);
    const move = collisions.resolve(from, vehicle.position, vehicle.heading, 1, shape);
    if (!move.stopped && !move.slid && vehicle.heading === oldHeading) return move;
    if (!move.stopped) {
      // When steering away the rear bumper swings towards the wall. Let it
      // push the car clear if there is space on the other side.
      const clear = collisions.fitLean(move.position, vehicle.heading, shape, vehicle.heading !== oldHeading);
      if (clear === move.position) return move;
      if (clear) {
        vehicle.position = clear;
        return { position: clear, stopped: false, slid: false };
      }
    }
    vehicle.heading = oldHeading;
    vehicle.slip = 0;
    const travel = vehicle.speed * dt;
    const straight = offsetPosition(from, Math.sin(oldHeading) * travel, Math.cos(oldHeading) * travel);
    const retry = collisions.resolve(from, straight, oldHeading, 1, shape);
    if (retry.stopped || retry.slid && collisions.blocked(retry.position, retry.position, oldHeading, 1, shape)) {
      const path = collisions.alongWall(from, oldHeading, travel, shape);
      if (path) {
        vehicle.heading = path.heading;
        vehicle.position = path.position;
        return { position: path.position, stopped: false, slid: false };
      }
      if (retry.stopped) return retry;
      return { position: from, stopped: true, slid: false };
    }
    if (!retry.slid) vehicle.position = retry.position;
    return retry;
  }

  /** Only lower after the drive step, at the heading and position we actually reached. */
  stepSideRide(ride: CarSideRide, keys: ReadonlySet<string>, dt: number) {
    const { vehicle, collisions } = this.game;
    ride.step(dt, keys, canSlide => {
      const shape = this.wallClearance(1, this.game.altitude, ride.clearance);
      const at = collisions.fitLean(vehicle.position, vehicle.heading, shape, canSlide);
      if (!at) return true;
      vehicle.position = at;
      return false;
    });
  }

  /** A jump clears roofs below the car, but its horizontal sweep still hits walls. */
  resolveAirborneWall(from: Position, scale: number) {
    const { collisions, vehicle } = this.game;
    const contact = collisions.resolve(from, vehicle.position, vehicle.heading, scale, this.wallClearance(scale));
    if (contact.stopped || contact.slid) vehicle.position = contact.position;
    if (contact.stopped) vehicle.speed = 0;
    else if (contact.slid) vehicle.speed *= this.game.skimWall(contact.along ?? 1);
  }

  /**
   * True when the car is riding an overpass deck (not the road / river under it).
   * Bridge water exemptions only apply up here — must be true as soon as XY is on
   * the deck ribbon at deck height, or the water edge walls off the on-ramp.
   */
  onBridgeDeck(at: Position, altitude: number) {
    return this.game.map.isDeckAt(at, altitude);
  }

  /** Resolve water against the bumper or wheels that reached it first. */
  waterBridgeSupport(altitude: number, heading: number) {
    const east = Math.sin(heading), north = Math.cos(heading);
    const onDeck = (at: Position) => this.game.map.isDeckAt(at, altitude, true);
    return (at: Position, reach: number) => onDeck(at) || (reach > 0
      && (onDeck(offsetPosition(at, east * reach, north * reach))
        || onDeck(offsetPosition(at, -east * reach, -north * reach))));
  }

  /**
   * How tall what we drive stands (m), to sink all of it: 3.2 m took a car under, but left the
   * 70 m T-rex standing knee-deep in the bay for a second and a half before it was on the shore.
   */
  private plungeHeight() {
    return hullHeight(this.game.car.id, isLorry(this.game.car));
  }

  /** Sink under the surface (all of it, the taller the slower, bubbles coming up), then appear on
   * the nearest dry road and only then hear that we sank. `splashed`: it fell in, the splash was then. */
  beginPlunge(waterAlt: number, splashed = false) {
    if (this.plunge) return;
    if (this.game.hauler?.towed) this.game.hauler.release(null);
    if (!splashed) this.game.audio.splash();
    this.underFor = 0;
    const height = this.plungeHeight();
    const depth = drownDepth(this.game.car.id, isLorry(this.game.car));
    // (from where it is: waded or fallen in, it is under the surface already)
    this.plunge = { at: performance.now(), waterAlt, from: Math.min(waterAlt, this.game.altitude), depth,
      pitch: this.game.modelPitch, roll: this.game.modelRoll,
      ms: Math.min(5000, 3000 + Math.max(0, depth - 3.2) * 50) };
    this.airborne = false;
    this.dinoLeaping = false;
    this.climb = 0;
    this.game.vehicle.speed = 0;
    this.game.vehicle.strafe = 0;
    this.game.vehicle.throttle = 0;
    this.game.combatLayer?.plungeSplash(this.plunge.ms + 100, Math.max(1, Math.sqrt(height / 3.2)), !splashed, waterAlt);
  }

  tickPlunge(now: number) {
    const plunge = this.plunge;
    if (!plunge) return false;
    const age = now - plunge.at;
    // nose down and drop below the surface, slow at first and faster as the water comes in
    const big = plunge.depth > 3.2;
    const k = Math.max(0, Math.min(1, age / plunge.ms));
    const drop = k * k * (3 - 2 * k);
    this.game.altitude = plunge.from + Math.min(0, plunge.waterAlt - plunge.depth - plunge.from) * drop;
    this.ring(now, plunge.waterAlt);
    this.game.modelPitch = plunge.pitch * (1 - drop) - (big ? 0.35 : 0.55) * drop;
    this.game.modelRoll = plunge.roll * (1 - drop) + (big ? 0.3 : 0.22) * Math.sin(drop * Math.PI);
    if (age < plunge.ms + 100) return true;
    this.game.say(t('hint.sank'), true);
    // wide rivers: search farther than a normal wreck drop
    // no road near (a canyon floor): the nearest dry ground — never back into the water, or we sink again and again
    // out in the open sea none of these is near: back where we last had land under us (the
    // spawn if we never had), not on the same spot of sea to sink again and again
    const here = this.game.vehicle.position;
    const road = this.game.spawn.findFreeRoad(here, 280);
    const coast = road ? null : this.coastNear(here);
    const start = road
      ?? (coast && (this.game.spawn.findFreeRoad(coast, 280) ?? this.game.spawn.dryLand(coast, 120) ?? { position: coast }))
      ?? roadStart(this.game.map, here, p => this.game.map.waterLevelAt(p) != null, 800);
    this.game.placeCarAt(start?.position ?? this.lastDry ?? this.game.city.coords);
    this.game.modelPitch = 0;
    this.game.modelRoll = 0;
    return false;
  }

  /** Train cars near `around` as flat capsules in metres east/north of it, with their ground height. */
  trainBoxes(around: [number, number], reach: number) {
    const kx = METERS_PER_DEGREE * Math.cos(around[1] * Math.PI / 180), ky = METERS_PER_DEGREE;
    const out: { ax: number; ay: number; bx: number; by: number; half: number; alt: number; vintage: boolean; trainId: string; index: number; pose: CarPose }[] = [];
    for (const car of this.game.trainTraffic.poses()) {
      const ax = (car.front[0] - around[0]) * kx, ay = (car.front[1] - around[1]) * ky;
      const bx = (car.back[0] - around[0]) * kx, by = (car.back[1] - around[1]) * ky;
      const dx = bx - ax, dy = by - ay;
      const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
      if (Math.hypot(ax + t * dx, ay + t * dy) > reach) continue;
      const alt = this.game.trainLayer?.carAltitude(car.trainId, car.index) ?? this.game.map.groundAt([(car.front[0] + car.back[0]) / 2, (car.front[1] + car.back[1]) / 2]) ?? this.game.altitude;
      out.push({ ax, ay, bx, by, half: car.kind === 'tram' ? 1.3 : 1.6, alt, vintage: isVintageTrain(car.trainId), trainId: car.trainId, index: car.index, pose: car });
    }
    return out;
  }

  /** First train car a shot meets (sampled every 0.5 m), for the gun. */
  trainShot(from: [number, number], fromAlt: number, to: [number, number], toAlt: number) {
    const kx = METERS_PER_DEGREE * Math.cos(from[1] * Math.PI / 180), ky = METERS_PER_DEGREE;
    const ex = (to[0] - from[0]) * kx, ey = (to[1] - from[1]) * ky;
    const length = Math.hypot(ex, ey);
    if (length < 0.05) return null;
    const boxes = this.trainBoxes(from, length + 30);
    if (!boxes.length) return null;
    const steps = Math.ceil(length / 0.5);
    for (let s = 1; s <= steps; s++) {
      const f = s / steps, x = ex * f, y = ey * f, alt = fromAlt + (toAlt - fromAlt) * f;
      for (const box of boxes) {
        const dx = box.bx - box.ax, dy = box.by - box.ay, l2 = dx * dx + dy * dy || 1;
        const t = Math.max(0, Math.min(1, ((x - box.ax) * dx + (y - box.ay) * dy) / l2));
        if (Math.hypot(x - box.ax - dx * t, y - box.ay - dy * t) > box.half) continue;
        if (alt < box.alt - 0.3 || alt > box.alt + 4.2) continue;
        const point = offsetPosition(from, x, y);
        return { point, altitude: alt, vintage: box.vintage, douse: () => this.game.trainTraffic.douse(box.trainId, box.index),
          impact: (action: TrainAction) => this.game.trainTraffic.act(box.trainId, box.index, action, point) };
      }
    }
    return null;
  }

  /** A strike reaches the nearest car of each train at its actual height, including bridges. */
  trainImpact(at: Position, altitude: number, reach: number, action: TrainAction) {
    const closest = new Map<string, { index: number; distance: number }>();
    for (const box of this.trainBoxes(at, reach + 2)) {
      const dx = box.bx - box.ax, dy = box.by - box.ay;
      const t = Math.max(0, Math.min(1, -(box.ax * dx + box.ay * dy) / (dx * dx + dy * dy || 1)));
      const side = Math.max(0, Math.hypot(box.ax + dx * t, box.ay + dy * t) - box.half);
      const vertical = Math.max(0, box.alt - altitude, altitude - box.alt - 4.2);
      const distance = Math.hypot(side, vertical);
      if (distance > reach || distance >= (closest.get(box.trainId)?.distance ?? Infinity)) continue;
      closest.set(box.trainId, { index: box.index, distance });
    }
    let hit = false;
    for (const [id, car] of closest) hit = this.game.trainTraffic.act(id, car.index, action, at) || hit;
    return hit;
  }

  /**
   * Us and a train: something heavy driving into it tips it. Otherwise the train does not give:
   * it shoves us along with it, and the closing speed comes back as how hard it struck (m/s; 0: it did not).
   */
  trainStrike(controller: { position: Position; heading: number; speed: number }, altitude: number, car: Car) {
    if (tipsTrain(car, controller.speed)
      && this.trainImpact(controller.position, altitude + 1, Math.min(8, car.length * 0.42), 'push')) return 0;
    let struck = 0;
    const around = controller.position;
    for (const box of this.trainBoxes(around, car.length / 2 + 4)) {
      if (Math.abs(box.alt - altitude) > 3) continue;
      const east = box.ax - box.bx, north = box.ay - box.by;
      const speed = this.game.trainTraffic.speedOf(box.pose);
      const train = { position: offsetPosition(around, (box.ax + box.bx) / 2, (box.ay + box.by) / 2), heading: Math.atan2(east, north), speed,
        boxes: [{ along: 0, side: 0, length: Math.hypot(east, north), width: box.half * 2 }] };
      const hit = contactOverlap({ ...controller, boxes: groundBoxes(car) }, train);
      if (!hit) continue;
      struck = Math.max(struck, recoil(controller, train, hit.axis));
      const out = hit.overlap + 0.05;
      controller.position = offsetPosition(controller.position, -hit.axis[0] * out, -hit.axis[1] * out);
    }
    return struck;
  }

  /** Heavy vehicles tip a train. Other cars are pushed back along the shortest way out. */
  trainBlock(controller: { position: Position; speed: number }, altitude: number, car?: Car) {
    const at = controller.position as [number, number];
    if (car && tipsTrain(car, controller.speed)
      && this.trainImpact(at, altitude + 1, Math.min(8, car.length * 0.42), 'push')) return false;
    const boxes = this.trainBoxes(at, 40);
    if (!boxes.length) return false;
    let pushed = false;
    let px = 0, py = 0;
    for (const box of boxes) {
      if (Math.abs(box.alt - altitude) > 3) continue;
      const dx = box.bx - box.ax, dy = box.by - box.ay, l2 = dx * dx + dy * dy || 1;
      const t = Math.max(0, Math.min(1, ((px - box.ax) * dx + (py - box.ay) * dy) / l2));
      const cx = box.ax + dx * t, cy = box.ay + dy * t;
      const ox = px - cx, oy = py - cy, dist = Math.hypot(ox, oy);
      const clear = box.half + 1.1;
      if (dist >= clear) continue;
      // out along the shortest way (sideways off the car); dead centre: off to its left
      const nx = dist > 1e-3 ? ox / dist : -dy / Math.sqrt(l2), ny = dist > 1e-3 ? oy / dist : dx / Math.sqrt(l2);
      px = cx + nx * clear;
      py = cy + ny * clear;
      pushed = true;
    }
    if (!pushed) return false;
    controller.position = offsetPosition(at, px, py) as [number, number];
    controller.speed *= -0.2;
    return true;
  }
}
