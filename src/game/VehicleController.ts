import { MECH_JET_SWING } from './tuning.ts';

export type Position = [number, number];
const radius = 6378137;
/** The point `east`, `north` metres off; `out`: a pair to put it in, for what is looked up many times a frame and not kept. */
export function offsetPosition(origin: Position, east: number, north: number, out: Position = [0, 0]): Position {
  out[0] = origin[0]+east/(radius*Math.cos(origin[1]*Math.PI/180))*180/Math.PI;
  out[1] = origin[1]+north/radius*180/Math.PI;
  return out;
}
export type VehicleBody = { position: Position; heading: number; speed: number; length: number; width?: number; /** kg; left out: nobody outweighs anybody */ mass?: number };
/** Long vehicles grow in length, not proportionally in width. */
export function vehicleWidth(length: number) { return Math.min(2.6, Math.max(1.6, length * 0.45)); }

export function vehicleImpact(a: { heading: number; speed: number; slip?: number }, b: { heading: number; speed: number; slip?: number }) {
  const ah = a.heading - (a.slip ?? 0), bh = b.heading - (b.slip ?? 0);
  return Math.hypot(Math.sin(ah) * a.speed - Math.sin(bh) * b.speed, Math.cos(ah) * a.speed - Math.cos(bh) * b.speed);
}

/**
 * Health a knock between two cars takes (out of 1000), from their speeds added up
 * (m/s), growing with the square: a nudge scrapes a little (20 m/s: ~20), a crash
 * hurts (60 m/s: ~150), the worst head-on (~400 km/h together) takes half.
 */
export function bumpDamage(impact: number) {
  return Math.round(Math.min(500, 3 + impact * impact * 0.041));
}

/** A body this many times heavier does not budge, however fast the light one comes. */
const OUTWEIGHS = 3;
export const outweighs = (a: number | undefined, b: number | undefined) => a != null && b != null && a >= b * OUTWEIGHS;

export type BodyOverlap = {
  /** how deep one is in the other (m), along `axis` */
  overlap: number;
  /** unit, from a toward b (m east, north) */
  axis: [number, number];
  /** b's centre from a's (m east, north) */
  delta: [number, number];
};

export function bodyOverlap(a: VehicleBody, b: VehicleBody, scale = 1): BodyOverlap | null {
  const halfLengthA = a.length * scale * 0.5;
  const halfLengthB = b.length * scale * 0.5;
  const halfWidthA = (a.width ?? vehicleWidth(a.length)) * scale * 0.5;
  const halfWidthB = (b.width ?? vehicleWidth(b.length)) * scale * 0.5;
  // The sum of half-extents bounds the distance between overlapping bodies
  // for every orientation, including custom widths.
  const reach = halfLengthA + halfLengthB + halfWidthA + halfWidthB;
  const north = (b.position[1] - a.position[1]) * radius * Math.PI / 180;
  if (Math.abs(north) > reach) return null;
  const latitude = (a.position[1] + b.position[1]) * 0.5 * Math.PI / 180;
  const east = (b.position[0] - a.position[0]) * radius * Math.cos(latitude) * Math.PI / 180;
  if (east * east + north * north > reach * reach) return null;
  const delta: [number, number] = [east, north];
  const forwardA: [number, number] = [Math.sin(a.heading), Math.cos(a.heading)];
  const rightA: [number, number] = [Math.cos(a.heading), -Math.sin(a.heading)];
  const forwardB: [number, number] = [Math.sin(b.heading), Math.cos(b.heading)];
  const rightB: [number, number] = [Math.cos(b.heading), -Math.sin(b.heading)];
  const axes = [forwardA, rightA, forwardB, rightB];
  let minimumOverlap = Infinity;
  let collisionAxis: [number, number] | null = null;

  for (const axis of axes) {
    const projection = Math.abs(delta[0] * axis[0] + delta[1] * axis[1]);
    const extentA = halfLengthA * Math.abs(forwardA[0] * axis[0] + forwardA[1] * axis[1])
      + halfWidthA * Math.abs(rightA[0] * axis[0] + rightA[1] * axis[1]);
    const extentB = halfLengthB * Math.abs(forwardB[0] * axis[0] + forwardB[1] * axis[1])
      + halfWidthB * Math.abs(rightB[0] * axis[0] + rightB[1] * axis[1]);
    const overlap = extentA + extentB - projection;
    if (overlap <= 0) return null;
    if (overlap < minimumOverlap) {
      minimumOverlap = overlap;
      const direction = delta[0] * axis[0] + delta[1] * axis[1] < 0 ? -1 : 1;
      collisionAxis = [axis[0] * direction, axis[1] * direction];
    }
  }

  return collisionAxis && { overlap: minimumOverlap, axis: collisionAxis, delta };
}

/**
 * Who gives way and where to: the slower of two, unless one far outweighs the other; then always
 * the light one. `found`: the overlap, when it was already looked for.
 */
export function resolveVehicleCollision(a: VehicleBody, b: VehicleBody, scale = 1, found = bodyOverlap(a, b, scale)) {
  if (!found) return null;
  const { axis: collisionAxis, delta, overlap: minimumOverlap } = found;
  const speedA = Math.abs(a.speed);
  const speedB = Math.abs(b.speed);
  const impulse = Math.min(1.5, Math.max(0.35, Math.abs(speedA - speedB) * 0.08));
  const heavyA = outweighs(a.mass, b.mass), heavyB = outweighs(b.mass, a.mass);
  // against a heavy one the light one is thrown back by its speed (see recoil), not set a step off
  const separation = minimumOverlap + (heavyA || heavyB ? 0.02 : impulse);
  if (heavyA || !heavyB && speedA > speedB + 0.1) {
    return { slower: 'b' as const, axis: collisionAxis, delta, a: a.position, b: offsetPosition(b.position, collisionAxis[0] * separation, collisionAxis[1] * separation) };
  }
  if (heavyB || speedB > speedA + 0.1) {
    return { slower: 'a' as const, axis: collisionAxis, delta, a: offsetPosition(a.position, -collisionAxis[0] * separation, -collisionAxis[1] * separation), b: b.position };
  }
  return {
    slower: 'both' as const,
    /** unit, from a toward b (m east, north) */
    axis: collisionAxis,
    /** b's centre from a's (m east, north) */
    delta,
    a: offsetPosition(a.position, -collisionAxis[0] * separation * 0.5, -collisionAxis[1] * separation * 0.5),
    b: offsetPosition(b.position, collisionAxis[0] * separation * 0.5, collisionAxis[1] * separation * 0.5),
  };
}

export { metersBetween, METERS_PER_DEGREE } from './meters.ts';

/** handbrake spin: from this speed (m/s) the tail comes round */
const SPIN_MIN_SPEED = 5;
/** Maximum yaw rate and angle for a held handbrake turn. */
const SPIN_YAW_MAX = 2.6;
const SPIN_MAX_ANGLE = 2 * Math.PI;
/** handbrake spin: how much of the yaw goes into the slide (the rest turns the travel direction) */
const SPIN_SLIDE = 0.85;
/** handbrake: share of its force that slows the car going straight (~6.6 m/s², the brake is 12) */
const HANDBRAKE_SCRUB = 0.3;
/** Additional tyre scrub builds from outside the normal steering slip up to a broadside slide. */
const SPIN_SCRUB_START = 0.65;
const SPIN_SCRUB_FULL = 1.6;
const SPIN_SCRUB = 0.65;
/** Keep the body rotating as an established slide loses speed. */
const SPIN_YAW_FLOOR = 1.7;
const SLIP_STOP_SPEED = 0.4;

export class VehicleController {
  position: Position; heading: number; speed=0;   distance=0; throttle=0; slip=0; steer=0;
  /** Engine revs 0..1 (idle ≈ 0.08, redline = 1). */
  revs = 0.08;
  private launch = 0;
  private handbrakeTurn = 0;
  /** last step: Shift + gas at a standstill (the clutch held in, revs building) */
  private clutched = false;
  /** Visual intensity while holding the engine against the brake at a stop. */
  get staging() { return this.clutched ? Math.max(0, (this.revs - 0.15) / 0.8) : 0; }
  /** seconds the engine has been held against the handbrake */
  private clutchTime = 0;
  private fidgetPhase = 0;
  /**
   * Revs held at the top too long against the handbrake: the driver blips the throttle nervously,
   * about 2.5 times a second, and it is time to let go. 0 = the steady held revs, 1 = the top of a blip.
   * Heard as the revs flaring above the held note and falling back; seen as the body jerking on each one.
   */
  fidget = 0;
  private stepFidget(dt: number) {
    const amount = this.clutched ? Math.min(1, Math.max(0, (this.clutchTime - 1.6) / 0.35)) : 0;
    if (amount > 0) this.fidgetPhase += dt * (2.5 + 0.4 * Math.sin(this.fidgetPhase * 2.3));
    else this.fidgetPhase = 0;
    const cycle = this.fidgetPhase % 1;
    // a quick stab up over the first 30 % of a cycle, the revs falling back over the rest
    const flare = cycle < 0.3 ? Math.sin(cycle / 0.3 * Math.PI / 2) : Math.cos((cycle - 0.3) / 0.7 * Math.PI / 2) ** 2;
    this.fidget = amount * flare;
  }
  /** 0..1 while a clutch launch is still pushing the car off (its tyres spin and smoke) */
  get launching() { return Math.min(1, this.launch); }
  interruptClutch() {
    this.clutched = false;
    this.launch = 0;
  }
  /** The winch owns the motion. Don't wind up a launch or count throttle travel as fuel. */
  idleOnCable(dt: number) {
    this.interruptClutch();
    this.brakeHeld = this.braking = false;
    this.handbrakeTurn = this.throttle = this.steer = 0;
    this.revs += (0.08 - this.revs) * (1 - Math.exp(-dt * 7));
  }
  /**
   * The player's brake: S held from moving forward stops the car and holds it there;
   * reverse takes a fresh press at a standstill. Bots keep S as brake-into-reverse.
   */
  stopBeforeReverse = false;
  /** S is held since it was pressed rolling forward: stop, do not reverse */
  private braking = false;
  private brakeHeld = false;
  constructor(position: Position, heading:number) { this.position=[...position]; this.heading=heading*Math.PI/180; }
  /** the mech's back-pack jets: 0 off … 1 full thrust (for the flames and the gait) */
  boost=0;
  /** where the jets point: 0 back (they push it along), 1 down (they lift it) */
  jetUp=0;
  /** Lateral velocity on foot or on jets (m/s, positive to the right). */
  strafe=0;
  /**
   * On foot A/D turn, Shift+A/D sidestep. Space lifts the mech, or with W
   * drives a dash on the ground and a 45° glide in the air. Only Space fires
   * the jets: let go in the air and it slows to a walking pace as it falls.
   */
  walk(dt: number, keys: ReadonlySet<string>, pace: number, turnRate: number,
    jet = 1, thrust = 0, air = false, paceResponse = 0, powered = true) {
    const forward = Number(keys.has('KeyW')) - Number(keys.has('KeyS'));
    const steer = Number(keys.has('KeyD')) - Number(keys.has('KeyA'));
    const freeFall = air && thrust > 0 && !keys.has('Space');
    const jets = thrust > 0 && powered && keys.has('Space');
    this.boost += (Number(jets) - this.boost) * (1 - Math.exp(-dt * (jets ? 14 : 5)));
    if (jets) {
      // For a pure strafe the rig swings the bells sideways from the vertical.
      const pitch = forward <= 0 ? 1 : air ? 1 - Math.PI / (4 * MECH_JET_SWING) : 0;
      this.jetUp += (pitch - this.jetUp) * (1 - Math.exp(-dt * 12));
    }

    const sideways = jets || air || keys.has('ShiftLeft') || keys.has('ShiftRight');
    const walkSpeed = forward < 0 ? -pace * 0.5 : forward * pace;
    const blend = 1 - Math.exp(-dt * (freeFall ? 9 : 6));
    const sideSpeed = sideways ? steer * pace * (jets || air ? 1.8 : 0.65) : 0;
    if (freeFall) {
      this.speed += (walkSpeed - this.speed) * blend;
      if (Math.abs(this.speed) < 0.01) this.speed = 0;
    } else if (jets && forward <= 0) {
      this.speed = Math.sign(this.speed) * Math.max(0, Math.abs(this.speed) - thrust * 0.5 * dt);
    } else if (jets) {
      const push = air ? this.boost * Math.sin((1 - this.jetUp) * MECH_JET_SWING) : 1;
      this.speed = Math.min(pace * jet, Math.max(this.speed, air ? 0 : pace) + push * thrust * dt);
    } else if (this.speed > pace) {
      this.speed = Math.max(forward > 0 ? pace : 0, this.speed - thrust * 1.4 * dt);
    } else {
      this.speed = paceResponse > 0 ? walkSpeed + (this.speed - walkSpeed) * Math.exp(-dt * paceResponse) : walkSpeed;
      if (walkSpeed === 0 && Math.abs(this.speed) < 0.06) this.speed = 0;
    }
    if (!sideways) this.heading += steer * turnRate * (this.speed > pace * 1.2 ? 0.55 : 1) * dt;
    this.strafe += (sideSpeed - this.strafe) * blend;
    if(Math.abs(this.strafe)<0.01) this.strafe=0;
    this.slip=0; this.launch=0; this.clutched=false; this.throttle=0;
    this.revs+=((jets?0.95:this.speed===0 && this.strafe===0?0.08:0.4)-this.revs)*(1-Math.exp(-dt*6));
    this.travelOnFoot(dt);
  }

  /** Keep the dinosaur's walking controls during the leap, including Shift to strafe. */
  leap(dt: number, keys: ReadonlySet<string>, pace: number, takeoff: boolean, remaining: number, turnRate: number) {
    const forward = Number(keys.has('KeyW')) - Number(keys.has('KeyS'));
    const steer = Number(keys.has('KeyD')) - Number(keys.has('KeyA'));
    const sideways = keys.has('ShiftLeft') || keys.has('ShiftRight');
    if (!sideways) this.heading += steer * turnRate * dt;
    const right = sideways ? steer : 0;
    const direction = Math.hypot(forward, right);
    const targetPace = pace / Math.max(1, direction);
    const blend = takeoff ? 1 : 1 - Math.exp(-dt * (direction > 0 ? 3.75 : 11.25));
    this.speed += (forward * targetPace - this.speed) * blend;
    this.strafe += (right * targetPace - this.strafe) * blend;
    // the end of the leap: cover only what is left of it, but keep the pace (off a run it lands running)
    const travel = Math.hypot(this.speed, this.strafe) * dt;
    this.travelOnFoot(travel > remaining ? dt * remaining / travel : dt);
  }

  private travelOnFoot(dt: number) {
    const move = this.speed * dt, side = this.strafe * dt;
    this.distance += Math.hypot(move, side);
    const fe = Math.sin(this.heading), fn = Math.cos(this.heading);
    // forward along the heading, sideways to its right
    this.position = offsetPosition(this.position, fe * move + fn * side, fn * move - fe * side);
  }
  driveTracks(dt: number, keys: ReadonlySet<string>, topSpeed: number, acceleration: number) {
    const drive = Number(keys.has('KeyW')) - Number(keys.has('KeyS'));
    const turn = Number(keys.has('KeyD')) - Number(keys.has('KeyA'));
    const goal = drive * topSpeed * (drive < 0 ? 0.38 : 1);
    const rate = drive && Math.sign(drive) === Math.sign(this.speed || drive) ? acceleration : 10;
    this.speed += Math.max(-rate * dt, Math.min(rate * dt, goal - this.speed));
    this.heading += turn * (1.35 - 0.55 * Math.min(1, Math.abs(this.speed) / topSpeed)) * dt;
    this.slip = this.boost = this.strafe = this.launch = 0;
    this.clutched = false;
    this.throttle = Number(drive !== 0);
    this.revs += ((drive || turn ? 0.34 + 0.55 * Math.abs(this.speed) / topSpeed : 0.15) - this.revs) * (1 - Math.exp(-dt * 5));
    const travel = this.speed * dt;
    this.distance += Math.abs(travel);
    this.position = offsetPosition(this.position, Math.sin(this.heading) * travel, Math.cos(this.heading) * travel);
  }

  /** `clutch`: Shift + gas at a standstill revs the engine for a launch; a car's only (not planes, walkers, beasts) */
  step(dt:number, keys:Set<string>, config:{maxSpeed:number; reverseSpeed:number; acceleration:number; braking:number; drag:number; handbrake:number; wheelbase:number; scale?:number}, clutch=true) {
    const scale=config.scale??1, maxSpeed=config.maxSpeed*scale, reverseSpeed=config.reverseSpeed*scale, acceleration=config.acceleration*scale, braking=config.braking*scale, drag=config.drag*scale, handbrakeForce=config.handbrake*scale;
    const brake=keys.has('KeyS'), gas=keys.has('KeyW') && !brake;
    const brakePressed = brake && !this.brakeHeld;
    this.brakeHeld = brake;
    const handbrake=keys.has('ShiftLeft')||keys.has('ShiftRight');
    // A brake press cancels even the brief extra push after a clutch launch.
    if (brake || handbrake) this.launch = 0;

    const boost=keys.has('Space') && !brake && !handbrake && this.speed>=0;
    // Let excess speed run off over 0.8 s after full boost. Throttle cannot
    // sustain it, while the brakes still slow the car on top of that loss.
    const boostLimit = maxSpeed * 1.5;
    if (!boost && this.speed > maxSpeed) {
      this.speed = Math.max(maxSpeed, Math.min(boostLimit, this.speed) - maxSpeed * 0.625 * dt);
    }
    const limit = boost ? boostLimit : Math.max(maxSpeed, this.speed);
    if(gas && !handbrake) this.speed+=(this.speed<0?braking:acceleration)*dt;
    if(gas && handbrake && this.speed < 1) this.speed=Math.min(this.speed, 0.5);
    if(!brake) this.braking=false;
    else if(this.stopBeforeReverse && (handbrake || keys.has('KeyW') || this.speed>0.1 || (brakePressed && this.speed < -0.1))) this.braking=true;
    if(brake && this.braking) this.speed=(Math.sign(this.speed)*Math.max(0, Math.abs(this.speed)-braking*dt)) || 0;
    else if(brake) this.speed-=(this.speed>0?braking:acceleration)*dt;
    const steerKey=Number(keys.has('KeyD'))-Number(keys.has('KeyA'));
    this.steer=steerKey;
    if (!handbrake || steerKey === 0) this.handbrakeTurn = 0;
    const spinRemaining = SPIN_MAX_ANGLE - steerKey * this.handbrakeTurn;
    const spinLimitReached = spinRemaining <= 0;
    const slipAngle = Math.abs(this.slip);
    const sliding = slipAngle > SPIN_SCRUB_START;
    const spinning = handbrake && steerKey !== 0 && !spinLimitReached && this.speed > SLIP_STOP_SPEED
      && (sliding || this.speed / scale > SPIN_MIN_SPEED);
    // The tyres shed more speed as the car turns across its path, even if Shift is released mid-slide.
    const slideAmount = Math.min(1, Math.max(0, (slipAngle - SPIN_SCRUB_START) / (SPIN_SCRUB_FULL - SPIN_SCRUB_START)));
    const slideScrub = SPIN_SCRUB * (spinLimitReached ? 1 : slideAmount);
    const scrub = (handbrake ? HANDBRAKE_SCRUB : 0) + slideScrub;
    if (scrub > 0) {
      const speed = Math.abs(this.speed) - handbrakeForce * scrub * dt;
      this.speed = speed > 0 ? Math.sign(this.speed) * speed : 0;
    }
    if(handbrake && Math.abs(this.speed) <= 0.1 && !gas) this.speed=0;
    // clutch launch: Shift + gas standing still revs the engine up; let go of Shift with the gas
    // still down and the car leaps off — the harder, the higher the revs were
    const clutching=clutch && gas && handbrake && Math.abs(this.speed)<1;
    if(this.clutched && !clutching && gas && !handbrake && this.speed>=0 && this.revs>0.3){
      this.launch=this.revs;
      // the clutch bites at once: a hard shove, then the tyres keep hauling for ~half a second
      this.speed+=this.revs*acceleration*1.2;
    }
    this.clutched=clutching;
    this.clutchTime=clutching?this.clutchTime+dt:0;
    this.stepFidget(dt);
    if(this.launch>0){
      this.speed+=this.launch*acceleration*5.5*dt;
      this.launch=Math.max(0, this.launch-dt*2.2);
    }
    if(!gas&&!brake&&!handbrake&&this.launch<=0){ const loss=drag*dt; this.speed=Math.sign(this.speed)*Math.max(0,Math.abs(this.speed)-loss); }
    this.speed=Math.max(-reverseSpeed,Math.min(limit,this.speed));
    const drive = Math.min(1, Math.abs(this.speed) / (boost ? boostLimit : maxSpeed));
    const wanted=clutching?0.95:gas&&!handbrake?0.12+drive*0.78+(boost?0.08:0):0.08+drive*0.4;
    this.revs+=(wanted-this.revs)*(1-Math.exp(-dt*7));
    if(this.launch>0.05) this.revs=Math.max(this.revs, this.launch*0.85);
    this.throttle=((gas&&!handbrake)&&this.speed>0.35)||Math.abs(this.slip)>0.35?1:0;

    const steer = spinLimitReached ? 0 : steerKey;
    const pace=this.speed/scale;
    if(spinning){
      // yaw quicker the faster we slide; the travel direction lags (it turns only a little)
      // Wrap the slip angle without changing the travel direction (heading − slip).
      const yawRate = Math.max(sliding ? SPIN_YAW_FLOOR : 0, 1.1 + pace * 0.05);
      const yaw = steer * Math.min(spinRemaining, Math.min(SPIN_YAW_MAX, yawRate) * dt);
      this.handbrakeTurn += yaw;
      this.heading+=yaw;
      this.slip+=yaw*SPIN_SLIDE;
      if(this.slip>Math.PI) this.slip-=Math.PI*2;
      else if(this.slip<-Math.PI) this.slip+=Math.PI*2;
    } else {
      if(Math.abs(this.slip)>Math.PI/2){
        // let go facing backwards: roll on tail-first the way we were sliding
        this.speed=-Math.min(Math.abs(this.speed), reverseSpeed);
        this.slip-=Math.sign(this.slip)*Math.PI;
      }
      const gripBase=steer*this.speed/config.wheelbase*0.38/(1+Math.abs(pace)*0.09);
      const grip=gripBase*(handbrake ? 1.35 : 1);
      this.heading+=grip*dt;
      const wantedSlip=steer*Math.min(handbrake?0.62:0.42, Math.max(0, pace)*(handbrake?0.022:0.014));
      // a big slide (after a spin) settles slower than the everyday drift angle
      const settle=Math.abs(this.slip)>0.7?3:7;
      this.slip+=(wantedSlip-this.slip)*(1-Math.exp(-dt*settle));
    }
    if(Math.abs(this.speed)<SLIP_STOP_SPEED) this.slip=0;
    const travel=this.heading-this.slip;
    const move=this.speed*dt; this.distance+=Math.abs(move); this.position=offsetPosition(this.position,Math.sin(travel)*move,Math.cos(travel)*move);
  }
}
