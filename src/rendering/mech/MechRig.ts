import * as THREE from 'three';
import { Gait, scaleGaitChassis, type GaitBody, type GaitMode } from '@/game/mech/legIK';
import { DINO_ROAR_SECONDS, DINO_RUN_MAX, SEARCHLIGHT_DIP, SEARCHLIGHT_POWER, SEARCHLIGHT_RANGE, standHeight } from '@/game/mech/MechSpec';
import type { FocusLamps } from '@/world3d/map/ThreeMap';
import { offsetPosition, type Position } from '@/game/VehicleController';
import { MECH_JET_SWING } from '@/game/tuning';
import { eastNorth } from '../vehicleLayer/geo.ts';
import { modelFloor } from '../vehicleLayer/modelFloor.ts';
import type { Enu } from '../effects/WorldParticles.ts';
import { boxesAim, rigToEnu } from './bodyAim.ts';
import { updateJetFlame } from '../effects/JetFlame.ts';
import { eyeLampPose } from '../effects/eyeHeadlights.ts';
import { DINO_JAW_REST, poseLeg, type MechModel } from './mechModel.ts';

/** The battle tank's shot: the barrel follows the kick with this time constant (s) and the kick
 * runs out over the next; the body is kicked to this rate (rad/s: some 1.8° at its most) and rocks
 * at this pace (Hz), damped this much. */
const CANNON_SLAM_S = 0.04;
const CANNON_RUN_OUT_S = 0.75;
const CANNON_ROCK = 0.34;
const CANNON_ROCK_HZ = 1.7;
const CANNON_ROCK_DAMPING = 0.3;
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
/** past this far from the frame's anchor (m) the anchor moves up to the mech */
const REANCHOR_M = 1500;
/** a jump further than this in one frame (m) is a teleport: the feet start again under the body */
const TELEPORT_M = 25;
export const DINO_PRONE_PITCH = 0.95;
/** Relative hinge angles as the rump tips forward. The tail sweeps down and flattens at its tip. */
const DINO_PRONE_TAIL = [-1.12, -0.42, -0.33, -0.18, 0.09, 0.28, 0.32];

/** Furthest angle before the next point of support takes the weight. */
function contactAngle(low: number, high: number, touches: (angle: number) => boolean) {
  for (let i = 0; i < 7; i++) {
    const mid = (low + high) / 2;
    if (touches(mid)) high = mid;
    else low = mid;
  }
  return low;
}

const scratch = new THREE.Vector3();
const scratchQ = new THREE.Quaternion();
const wreckPartBounds = new THREE.Box3();
const hitBounds = new WeakMap<THREE.Object3D, THREE.Box3>();
const hitTransform = new THREE.Matrix4();
const hitRay = new THREE.Ray();
const localHitRay = new THREE.Ray();
const hitPoint = new THREE.Vector3();
const localHitPoint = new THREE.Vector3();

function partBounds(part: THREE.Object3D, cabin: boolean) {
  let box = hitBounds.get(part);
  if (box) return box;
  box = new THREE.Box3();
  for (const child of part.children) {
    if (!(child instanceof THREE.Mesh) || child.userData.beacon) continue;
    child.updateMatrix();
    if (!child.geometry.boundingBox) child.geometry.computeBoundingBox();
    if (child.geometry.boundingBox) box.union(wreckPartBounds.copy(child.geometry.boundingBox).applyMatrix4(child.matrix));
  }
  // The roof is below the thin whip antennas. They should not fill the air between the pods.
  if (cabin) box.max.y = Math.min(box.max.y, part.userData.roof ?? 1.95);
  // a part not dressed yet (the walker's model still loading) is measured again next time
  if (!box.isEmpty()) hitBounds.set(part, box);
  return box;
}

function mechLocal(out: THREE.Vector3, vector: Enu, heading: number) {
  const sin = Math.sin(heading), cos = Math.cos(heading);
  return out.set(vector.n * sin - vector.e * cos, vector.u, vector.n * cos + vector.e * sin);
}

/**
 * An object's matrix in the layer's own frame (metres round the body), not the world's:
 * the map hangs the layer's scene under its mercator placement, so getWorldPosition
 * there gives map units far off in the sky.
 */
function inScene(object: THREE.Object3D, out = new THREE.Matrix4(), stop: THREE.Object3D | null = null) {
  out.identity();
  for (let o: THREE.Object3D | null = object; o && o !== stop && !(o as THREE.Scene).isScene; o = o.parent) {
    o.updateMatrix();
    out.premultiply(o.matrix);
  }
  return out;
}
const scratchM = new THREE.Matrix4();

/**
 * Brings the mech's model to life each frame: the feet planted on the ground and
 * stepping (Gait + IK), the cabin swinging after the cursor on its own (the legs keep
 * walking where they go), the arms and pods raised to the target, the guns kicking back.
 */
export class MechRig {
  readonly model: MechModel;
  /** Foot placement and travel in world metres. */
  readonly gaitChassis: MechModel['build']['chassis'];
  private gait: Gait | null = null;
  private anchor: Position | null = null;
  private last: { e: number; n: number } | null = null;
  private motion = { e: 0, n: 0 };
  private motionTime = 0;
  private sampleInterval = 0;
  /** speeding up or slowing down (m/s², from the drive's speed, smoothed), and that speed last frame */
  private accel = 0;
  private lastSpeed: number | null = null;
  /** where the cabin faces, as a heading (rad from north): it holds it while the legs turn */
  private cabinHeading: number | null = null;
  private armPitch = 0;
  private armYaw = [0, 0];
  private recoil = [0, 0];
  /** the battle tank's shot: how far back the kick wants the barrel (1 just fired, easing to 0) */
  private cannonKick = 0;
  /** …and how far back the barrel has got, easing toward the kick so it does not snap */
  private cannonBack = 0;
  /** …and its body's rock away from the shot: pitch (+ nose down) and roll, and how fast each goes */
  private rock = { pitch: 0, roll: 0, pitchRate: 0, rollRate: 0 };
  /** a foot just came down here (world point and the ground's altitude), read once */
  stomp: { position: Position; altitude: number; strength: number; landing?: boolean; stamp?: boolean } | null = null;
  /** the T-rex stamping on the spot (as it roars): stamps still to go, the time to the next, how long each takes, which foot goes next, the time left for them all */
  private stamps: { left: number; next: number; every: number; foot: number; until: number } | null = null;
  /** the foot in the air is a stamp, not a step */
  private stamping = false;
  /** how deep it sinks into its knees after a landing (m), springing back up */
  private squat = 0;
  private squatSpeed = 0;
  /** the weight shifting over the foot that carries it: a spring, so it rocks, never snaps */
  private sway = 0;
  private swaySpeed = 0;
  /** what the legs did last frame: a landing from the air thumps both feet down */
  private mode: GaitMode = 'walk';
  /** the rocket pods swung up for a salvo (0…1) */
  private podsUp = 0;
  /** the battle tank's searchlight on its yoke: turned (+ left) and tilted (+ up) to the sight */
  private lightYaw = 0;
  private lightTilt = -SEARCHLIGHT_DIP;
  /** a salvo is going out (or just went): the pods point up */
  launching = false;
  private collapseStart?: { hips: THREE.Vector3; rotation: THREE.Euler; feet: THREE.Vector3[]; footRotation: THREE.Euler[];
    arms: THREE.Euler[]; elbows?: THREE.Euler[];
    dino?: { waist: THREE.Euler; neck: THREE.Euler; head: THREE.Euler; jaw: number; tail: THREE.Euler[] } };
  private neckDrop?: number;
  private trackPose: { at: Position; heading: number } | null = null;
  private tailHeading: number | null = null;
  private dinoAimYaw = 0;
  private dinoAimPitch = 0;
  private roarTime: number | null = null;
  canBreathe = false;
  get roaring() { return this.roarTime != null; }
  get roarBreathing() { return this.roarTime != null && this.roarTime >= 0.24 && this.roarTime <= 1.8; }
  get roarShake() {
    const t = this.roarTime ?? 0;
    return THREE.MathUtils.smoothstep(t, 0.04, 0.32) * (1 - THREE.MathUtils.smoothstep(t, 1.48, DINO_ROAR_SECONDS));
  }

  /** The T-rex stamps `count` times on the spot, one foot then the other, over `seconds`. */
  stampDino(count: number, seconds: number) {
    if (!this.model.dino || count <= 0) return;
    // (a moment more than that: it may still be pulling up, or have a foot in the air, as it starts)
    this.stamps = { left: count, next: 0, every: seconds / count, foot: this.stamps?.foot ?? 0, until: seconds + 0.6 };
  }

  startDinoRoar() {
    if (!this.model.dino || this.roaring) return false;
    this.roarTime = 0;
    this.canBreathe = false;
    return true;
  }

  constructor(model: MechModel) {
    this.model = model;
    const c = model.build.chassis;
    const size = model.root.scale.x;
    this.gaitChassis = model.tracks ? c : scaleGaitChassis(c, size);
  }

  private *hitParts() {
    const { pelvis, cabin, legs, arms, elbows, pods, jets, dino } = this.model;
    yield pelvis;
    yield cabin;
    yield* arms;
    if (elbows) yield* elbows;
    yield* pods;
    for (const leg of legs) { yield leg.thigh; yield leg.shin; yield leg.foot; }
    for (const jet of jets) yield jet.pivot;
    if (dino) {
      yield dino.neck;
      yield dino.head;
      yield dino.jaw;
      yield* dino.tail;
    }
  }

  /** Every solid part with its box, as it stands or lies now (see groundHull). */
  *hullParts(): Generator<[THREE.Object3D, THREE.Box3]> {
    for (const part of this.hitParts()) yield [part, partBounds(part, !this.model.dino && part === this.model.cabin)];
  }

  /** Nearest intersection with the posed armour, weapons or legs. */
  hitRay = (origin: Enu, direction: Enu, heading: number, min: number, max: number, padding = 0) => {
    if (max < min) return null;
    const size = this.model.root.scale.x;
    const start = min / size, end = max / size, margin = padding / size;
    mechLocal(hitRay.origin, origin, heading).divideScalar(size).addScaledVector(mechLocal(hitRay.direction, direction, heading), start);
    // Reject rays outside the body's full reach before walking the part transforms.
    hitPoint.set(0, 4, 0).sub(hitRay.origin);
    const approach = Math.min(end - start, Math.max(0, hitPoint.dot(hitRay.direction)));
    const radius = this.model.dino ? 9 : 8;
    if (hitPoint.addScaledVector(hitRay.direction, -approach).lengthSq() > (radius + margin) ** 2) return null;
    let first = Infinity;
    for (const part of this.hitParts()) {
      localHitRay.copy(hitRay).applyMatrix4(inScene(part, hitTransform, this.model.root).invert());
      const box = wreckPartBounds.copy(partBounds(part, !this.model.dino && part === this.model.cabin)).expandByScalar(margin);
      if (box.containsPoint(localHitRay.origin)) return min;
      if (localHitRay.intersectBox(box, hitPoint)) first = Math.min(first, hitPoint.distanceTo(localHitRay.origin) + start);
    }
    return first <= end ? first * size : null;
  }

  hitDistance(point: Enu, heading: number) {
    const size = this.model.root.scale.x;
    mechLocal(hitPoint, point, heading).divideScalar(size);
    let nearest = Infinity;
    for (const part of this.hitParts()) {
      localHitPoint.copy(hitPoint).applyMatrix4(inScene(part, hitTransform, this.model.root).invert());
      nearest = Math.min(nearest, partBounds(part, !this.model.dino && part === this.model.cabin).distanceToPoint(localHitPoint));
    }
    return nearest * size;
  }

  /** Where a lock aims (ENU from its spot on the ground): on the posed armour, legs or tail, nearest its middle. */
  aimPoint(heading: number): Enu | null {
    const root = this.model.root, cabin = this.model.dino ? null : this.model.cabin;
    const at = boxesAim(add => {
      for (const part of this.hitParts()) add(partBounds(part, part === cabin), inScene(part, hitTransform, root));
    }, hitPoint);
    return at && rigToEnu(at.multiplyScalar(root.scale.x), heading);
  }

  /** It came down off its jets (`strength` 0…1): the knees give. */
  land(strength: number) {
    this.squat = 0;
    this.squatSpeed = (2.2 + 3 * strength) * (this.model.dino ? 1.28 : 1);
  }

  plantedFeet() {
    const { gait, anchor } = this;
    if (!gait || !anchor || this.mode !== 'walk') return [];
    return gait.feet.filter(foot => foot.swing == null).map(foot => ({
      position: offsetPosition(anchor, foot.e, foot.n), heading: foot.yaw, altitude: foot.u,
      speed: 0, length: this.gaitChassis.footLength, width: this.gaitChassis.footWidth,
    }));
  }

  /** on its jets it glides on its soles instead of stepping */
  get skating() { return this.mode === 'skate'; }

  /** Where each sole is now, in a step or on the ground, and how wide the foot is (m). */
  soles() {
    const { gait, anchor } = this;
    if (!gait || !anchor) return [];
    return gait.feet.map(foot => ({ position: offsetPosition(anchor, foot.e, foot.n), altitude: foot.u, width: this.gaitChassis.footLength }));
  }

  /** the guns' kick: arm 0 left, 1 right */
  kick(arm: number) {
    this.recoil[arm] = 1;
    if (!this.model.cannon) return;
    // the gun's blast pushes the turret back the way it does not fire: the nose rises for a shot
    // ahead, the far side dips for one aside (the turret's turn on the hull: + to the left)
    this.cannonKick = 1;
    const yaw = this.model.cabin.rotation.y;
    this.rock.pitchRate -= CANNON_ROCK * Math.cos(yaw);
    this.rock.rollRate += CANNON_ROCK * Math.sin(yaw);
  }

  copyPose(source: MechRig) {
    if (source.model.copter && this.model.copter) {
      const { tilt, lastSpin, legs } = source.model.copter;
      this.model.copter.pose({ pitch: tilt.rotation.x, roll: tilt.rotation.z, spin: lastSpin ?? 0, legs });
    }
    const parts = [...source.hitParts()];
    [...this.hitParts()].forEach((part, i) => {
      part.position.copy(parts[i].position);
      part.quaternion.copy(parts[i].quaternion);
    });
  }

  /** Recent travel over the ground (m/s, east and north), from the last steps. */
  velocity() {
    return { e: this.motion.e, n: this.motion.n };
  }

  /** The hips drop and the knees fold before the whole chassis tips over. */
  collapse(amount: number, side: number, forward = false, direction = 1, arms = amount) {
    const { dino, root, legs } = this.model;
    if (dino && amount > 0 && this.neckDrop == null) {
      // Sample the final pose once. Stop the chin just above the plane of the feet, so a
      // different snout or lower jaw can neither lift the hips nor hang in the air.
      this.fold(1, side, forward, direction, 1);
      const original = root.quaternion.clone();
      root.rotation.set(forward ? DINO_PRONE_PITCH : 0, 0, forward ? 0 : -side * Math.PI / 2);
      const frame = root.parent ?? undefined;
      const floor = Math.min(...legs.map(leg => modelFloor(leg.foot, true, frame)));
      const axis = forward ? 'x' : 'y';
      const rest = dino.neck.rotation[axis];
      this.neckDrop = contactAngle(0, 0.55, angle => {
        dino.neck.rotation[axis] = rest + (forward ? angle : side * angle);
        return modelFloor(dino.head, true, frame) <= floor + 0.06;
      });
      root.quaternion.copy(original);
    }
    this.fold(amount, side, forward, direction, arms);
  }

  private fold(amount: number, side: number, forward: boolean, direction: number, arms: number) {
    const { pelvis, legs, dino, build: { chassis } } = this.model;
    const start = this.collapseStart ??= {
      hips: pelvis.position.clone(), rotation: pelvis.rotation.clone(),
      feet: legs.map((leg) => leg.foot.position.clone()),
      arms: this.model.arms.map(arm => arm.rotation.clone()),
      elbows: this.model.elbows?.map(elbow => elbow.rotation.clone()),
      footRotation: legs.map((leg) => leg.foot.rotation.clone()),
      dino: dino && {
        waist: this.model.cabin.rotation.clone(), neck: dino.neck.rotation.clone(), head: dino.head.rotation.clone(),
        jaw: dino.jaw.rotation.x, tail: dino.tail.map(link => link.rotation.clone()),
      },
    };
    if (amount <= 0) return;
    // The hands trail the shoulders. Keep a released arm in its initial pose in the debris frame.
    if (!dino) this.model.arms.forEach((arm, i) => {
      if (arm.parent?.parent !== this.model.cabin) return;
      const s = i ? -1 : 1;
      const relax = arms ** (s === side ? 1 : 1.5);
      const from = start.arms[i];
      const outward = s === side ? Math.max(0, direction) ** 2 : 1;
      arm.rotation.set(THREE.MathUtils.lerp(from.x, -0.61 * direction, relax), from.y * (1 - relax), s * 0.18 * outward * relax);
      const elbow = this.model.elbows?.[i], bent = start.elbows?.[i];
      if (elbow && bent) elbow.rotation.set(THREE.MathUtils.lerp(bent.x, -0.8 * direction, relax),
        THREE.MathUtils.lerp(bent.y, s * (0.74 * outward - 0.16), relax), 0);
    });
    const crouch = dino ? 0.68 : 0.49;
    pelvis.position.copy(start.hips).lerp(new THREE.Vector3(side * (dino ? 0.24 : 0.2), standHeight(chassis) * crouch, (dino ? 0.15 : 0.12) * direction), amount);
    // On a flank, roll the rump back a little to let the upper hip swing clear of the belly.
    const lean = dino ? (forward ? 0.15 : -0.59) : 0;
    pelvis.rotation.set(start.rotation.x * (1 - amount) + (dino ? 0.24 : 0.015) * direction * amount, start.rotation.y * (1 - amount), start.rotation.z * (1 - amount) - side * lean * amount);
    pelvis.updateMatrix();
    legs.forEach((leg, i) => {
      const x = (i === 0 ? 1 : -1) * chassis.hipWidth / 2;
      const hip = new THREE.Vector3(x, 0, 0).applyMatrix4(pelvis.matrix);
      const near = Math.sign(x) === side;
      const rotation = start.footRotation[i];
      const yaw = -rotation.y * (1 - amount), pitch = -rotation.x * (1 - amount), roll = rotation.z * (1 - amount);
      if (dino && !forward) {
        // Local x becomes vertical as the body rolls. Bring both ankles to the same
        // height, staggering the feet so the upper leg can drop behind the lower one.
        const drop = amount * amount;
        const rest = near ? new THREE.Vector3(x, chassis.ankle * 2, 0.82) : new THREE.Vector3(-x, -0.45, -1.25);
        const ankle = start.feet[i].clone().lerp(rest, near ? amount : drop);
        const kneeYaw = near ? yaw : yaw + side * 0.5 * drop;
        poseLeg(leg, chassis, hip, ankle, kneeYaw, pitch, roll);
        leg.foot.rotation.y = -yaw + side * 0.08 * drop;
        return;
      }
      const rest = dino
        ? new THREE.Vector3(x * 1.12, chassis.ankle, -0.38)
        : new THREE.Vector3(x * 0.97, chassis.ankle, -Math.abs(direction) * (near ? 0.84 : 0.48));
      const ankle = start.feet[i].clone().lerp(rest, dino || near ? amount : amount ** 1.4);
      poseLeg(leg, chassis, hip, ankle, yaw, pitch, roll);
    });
    if (dino && start.dino) {
      // Release the last aim and tail swing, so neither the snout nor the tail props the body up.
      const { waist, neck, head, jaw, tail } = start.dino;
      const relax = (joint: THREE.Group, from: THREE.Euler, pitch: number, roll = 0) => {
        joint.rotation.set(THREE.MathUtils.lerp(from.x, pitch, amount), from.y * (1 - amount), THREE.MathUtils.lerp(from.z, roll, amount));
      };
      // Fold the claws back alongside the deeper chest. Let the breastplate meet the ground
      // between the feet, with the jaw and the shoulder pods clear of it.
      this.model.arms.forEach((arm, i) => relax(arm, start.arms[i], forward ? 1.05 : -0.27, forward ? (i ? -0.52 : 0.52) : 0));
      relax(this.model.cabin, waist, forward ? -0.15 : 0, forward ? 0 : -side * 0.868);
      relax(dino.neck, neck, forward ? 0.02 : 0);
      // The weight of the head takes up the last bit of slack after the shoulders give.
      const sag = (this.neckDrop ?? 0) * amount ** 2;
      if (forward) dino.neck.rotation.x += sag;
      else dino.neck.rotation.y += side * sag;
      relax(dino.head, head, forward ? -0.94 : 0);
      dino.setJaw(THREE.MathUtils.lerp(jaw, 0.13, amount));
      for (const [i, from] of tail.entries()) {
        const pitch = forward ? DINO_PRONE_TAIL[i] ?? from.x : i === 0 ? dino.tailRestPitch : from.x;
        relax(dino.tail[i], from, pitch);
      }
    }
  }

  /** Find simultaneous contact under the folded legs and the upper body, including any
   * weapons still attached. Sample once, after the knees have finished folding. */
  restTip(axis: THREE.Vector3) {
    const { root, cabin, legs } = this.model;
    const original = root.quaternion.clone();
    const angle = contactAngle(0.75, 1.74, tilt => {
      root.quaternion.copy(original);
      root.rotateOnWorldAxis(axis, tilt);
      let bottom = Infinity;
      for (const leg of legs) {
        bottom = Math.min(bottom, modelFloor(leg.foot, true), modelFloor(leg.shin, true), modelFloor(leg.thigh, true));
      }
      return modelFloor(cabin, true) < bottom;
    });
    root.quaternion.copy(original);
    return angle;
  }

  /** Lowest point of the collapsed frame, excluding the lamp cones and exhaust. */
  wreckFloor(precise = false) {
    return modelFloor(this.model.root, precise || Boolean(this.model.dino));
  }

  /** how far the cabin still has to turn to face the aim (rad) */
  aimError = 0;

  slideDust(boost: number, jetUp = 0) {
    const { gait, anchor, motion } = this;
    if (!gait || !anchor || this.mode !== 'skate' || boost < 0.15 || jetUp > 0.4) return null;
    const speed = Math.hypot(motion.e, motion.n);
    if (speed < 2) return null;
    const direction = { e: motion.e / speed, n: motion.n / speed };
    const { footLength, footWidth } = this.model.build.chassis;
    return {
      feet: gait.feet.map((foot) => {
        const sin = Math.sin(foot.yaw), cos = Math.cos(foot.yaw);
        const along = Math.abs(direction.e * sin + direction.n * cos);
        const across = Math.abs(direction.e * cos - direction.n * sin);
        // Follow the backwards ray from the sole's centre to the exit edge.
        const rear = Math.min(footLength / along, footWidth / across) * 0.5;
        return { position: offsetPosition(anchor, foot.e - rear * direction.e, foot.n - rear * direction.n), altitude: foot.u };
      }),
      direction,
      speed,
      strength: Math.min(1, speed / 14) * boost,
      width: footWidth,
    };
  }

  private struggleTime = 0;

  update(
    dt: number, here: Position, heading: number, carAlt: number, speed: number,
    groundAt: (point: Position, hint: number, radius?: number) => number | null,
    aim: { position: Position; altitude: number } | null,
    jets: { boost: number; up: number; night: number; strafe?: number; breathing?: boolean; crouch?: number; airborne?: boolean; struggle?: number } = { boost: 0, up: 0, night: 0 },
  ) {
    const { model } = this;
    // the Hunter flies: no legs to plant, only its guns to aim (its lean and rotors are the flight's)
    if (model.copter) {
      this.aimWeapons(dt, here, carAlt, heading, aim, jets.night);
      return;
    }
    if (model.tracks) {
      if (this.trackPose) {
        const move = eastNorth(this.trackPose.at, here);
        const yaw = wrap(heading - this.trackPose.heading);
        const mid = heading - yaw / 2;
        const forward = move.east * Math.sin(mid) + move.north * Math.cos(mid);
        if (Math.hypot(move.east, move.north) < TELEPORT_M && (Math.abs(forward) > 0.001 || Math.abs(yaw) > 0.001)) {
          model.tracks.advance(forward / model.root.scale.x, yaw);
        }
      }
      this.trackPose = { at: [...here], heading };
      this.aimWeapons(dt, here, carAlt, heading, aim, jets.night);
      return;
    }
    const c = model.build.chassis;
    const size = model.root.scale.x;
    if (!this.anchor) this.anchor = [...here] as Position;
    let at = eastNorth(this.anchor, here);
    if (Math.hypot(at.east, at.north) > REANCHOR_M) {
      this.anchor = [...here] as Position;
      this.gait?.shift(at.east, at.north);
      if (this.last) { this.last.e -= at.east; this.last.n -= at.north; }
      at = { east: 0, north: 0 };
    }
    const anchor = this.anchor;
    // where the ground is not in yet, the body's own height (never a foot at sea level)
    const soleRadius = model.dino ? this.gaitChassis.footWidth * 0.45 : 0;
    const ground = (e: number, n: number, sole = true) => groundAt(offsetPosition(anchor, e, n), carAlt, sole ? soleRadius : 0) ?? carAlt;
    // Airborne legs follow the body. On the ground, thrust makes the feet slide.
    const under = groundAt(here, carAlt) ?? carAlt;
    const skating = !model.dino && (jets.boost > 0.15 || Math.abs(speed) > c.speed * 1.25);
    const airborne = model.dino ? (jets.airborne ?? carAlt - under > 0.8) : jets.airborne || carAlt - under > 0.8;
    const mode: GaitMode = airborne ? 'air' : skating ? 'skate' : 'walk';
    const de = this.last ? at.east - this.last.e : 0;
    const dn = this.last ? at.north - this.last.n : 0;
    const displacement = Math.hypot(de, dn);
    const teleported = displacement > TELEPORT_M;
    this.motionTime += dt;
    // A collision can move the chassis sideways while the drive speed is zero.
    // Bots can also share the same physics pose across two render frames.
    if (teleported) {
      this.motion = { e: 0, n: 0 };
      this.motionTime = 0;
      this.sampleInterval = 0;
    } else if (displacement > 0.001 && dt > 0) {
      // Some bots move only once every few draws. Dividing the whole jump by
      // one draw, then reading a stop, repeatedly cut the swing short.
      const elapsed = this.last && this.motionTime <= 0.2 ? this.motionTime : dt;
      this.sampleInterval = elapsed;
      this.motion = { e: de / elapsed, n: dn / elapsed };
      this.motionTime = 0;
    } else if (this.motionTime > (Math.abs(speed) > 0.2 ? Math.max(0.05, this.sampleInterval + dt) : 0.05)) {
      this.motion = { e: 0, n: 0 };
      this.sampleInterval = 0;
    }
    this.last = { e: at.east, n: at.north };
    const pace = Math.hypot(this.motion.e, this.motion.n);
    // (a teleport-ish jump is not a pace; the dinosaur's own pace runs up to DINO_RUN_MAX)
    // …nor is the frame that catches up after a stutter: the dinosaur's drive says how fast it
    // goes (read off that frame it ran three times its pace, and the foot in the air leapt
    // 26 m ahead for where that would have taken it). Where the drive says nothing (a body
    // shoved, a bot that does not tell), the frames are all there is.
    const driven = Math.abs(speed) > 1 ? Math.abs(speed) * 1.25 + 8 : Infinity;
    const fastest = model.dino ? Math.min(DINO_RUN_MAX * 1.15, driven) : c.speed * 1.5;
    let scale = (mode === 'walk' || model.dino) && pace > fastest ? fastest / pace : 1;
    const sin = Math.sin(heading), cos = Math.cos(heading);
    if (mode === 'walk' && !model.dino && pace > 0) {
      // One render frame can span two physics ticks. A single high speed sample
      // shortens the whole swing. Use the drive's pace when travel agrees with
      // it, retaining the measured motion for shoves and undriven walkers.
      const side = jets.strafe ?? 0;
      const drive = Math.hypot(speed, side);
      const along = this.motion.e * (speed * sin + side * cos) + this.motion.n * (speed * cos - side * sin);
      if (along > 0.98 * pace * drive && pace > drive * 0.4 && pace < drive * 2.5) scale = drive / pace;
    }
    // how fast it is speeding up or slowing down, from the drive's own speed (the motion read off the frames
    // wobbles too much for that): the feet land where the body will be, setting off or pulling up
    if (this.lastSpeed != null && dt > 0 && !teleported) {
      const raw = (Math.abs(speed) - Math.abs(this.lastSpeed)) / dt;
      this.accel += (Math.max(-200, Math.min(200, raw)) - this.accel) * (1 - Math.exp(-dt * 10));
    } else this.accel = 0;
    this.lastSpeed = speed;
    const body: GaitBody = { e: at.east, n: at.north, heading, ve: this.motion.e * scale, vn: this.motion.n * scale,
      accel: mode === 'walk' && speed >= 0 ? this.accel : 0 };
    if (!this.gait) this.gait = new Gait(this.gaitChassis, body, ground, size);
    else if (teleported || (mode === 'walk' && displacement > this.gaitChassis.stride)) this.gait.reset(body, ground);
    const gait = this.gait;
    // a stamp is due: standing, its own steps wait for it (pulling up still, or off the ground, they go on)
    const stamps = this.stamps;
    if (stamps && (stamps.until -= dt) <= 0) this.stamps = null;
    const standing = mode === 'walk' && pace < 1.5;
    gait.holdSteps = this.stamps != null && standing;
    gait.update(dt, body, ground, mode, carAlt);
    this.stomp = null;
    if (gait.landed != null) {
      const foot = gait.feet[gait.landed];
      const stamp = this.stamping;
      this.stamping = false;
      const strength = stamp ? 1 : Math.min(1, 0.4 + pace / 8);
      this.stomp = { position: offsetPosition(anchor, foot.e, foot.n), altitude: foot.u, strength, stamp };
      // each footfall: the body sinks into it a touch and comes back up
      this.squatSpeed = Math.max(this.squatSpeed, 0.35 + 0.35 * strength);
    }
    if (this.mode === 'air' && mode !== 'air') this.stomp = { position: [...here] as Position, altitude: under, strength: 1, landing: true };
    // stamping on the spot: standing, each foot in turn up and down hard
    if (this.stamps && standing && (stamps!.next -= dt) <= 0 && gait.stamp(stamps!.foot, stamps!.every * 0.8, gait.chassisLift * 0.75)) {
      this.stamping = true;
      stamps!.foot = 1 - stamps!.foot;
      stamps!.next = stamps!.every;
      if (--stamps!.left <= 0) { this.stamps = null; gait.holdSteps = false; }
    }
    // the knees take the landing: down hard, a slight bounce, back up
    this.squatSpeed += (-this.squat * 60 - this.squatSpeed * 9) * dt;
    this.squat = Math.max(0, this.squat + this.squatSpeed * dt);
    this.mode = mode;

    // world (frame) → the layer's local frame around the body
    const local = (e: number, n: number, u: number) => {
      const de = e - body.e, dn = n - body.n;
      return { x: (dn * sin - de * cos) / size, y: (u - carAlt) / size, z: (dn * cos + de * sin) / size };
    };
    const hipY = (gait.pelvis - carAlt) / size - this.squat - 0.9 * (jets.crouch ?? 0);
    model.pelvis.position.set(0, hipY, 0);
    // a little forward lean on the move, and a sway onto the foot that carries the weight
    // the weight goes over the standing foot as the other one swings (most mid-swing),
    // through a slow, a little under-damped spring: the body rocks side to side, heavily
    const swingL = gait.feet[0].swing, swingR = gait.feet[1].swing;
    const over = (swingR != null ? Math.sin(Math.PI * swingR) : 0) - (swingL != null ? Math.sin(Math.PI * swingL) : 0);
    const wantSway = mode === 'walk' ? over * Math.min(1, 0.4 + gait.pace) : 0;
    this.swaySpeed += ((wantSway - this.sway) * 28 - this.swaySpeed * 7.5) * dt;
    this.sway += this.swaySpeed * dt;
    // on the jets it leans into the push
    const lean = mode === 'skate' ? 0.16 * Math.min(1, jets.boost + 0.3) : 0.05 * gait.pace * Math.sign(speed);
    const shift = this.gaitChassis.sway * this.sway / size;
    model.pelvis.rotation.set(lean, 0, -0.045 * shift / 0.14);
    model.pelvis.position.x = shift;
    if (model.jets.length) {
      // The lateral component of the exhaust is sin(roll). Use the full swing for
      // a pure strafe and leave room for the backward blast on a diagonal.
      const side = THREE.MathUtils.clamp((jets.strafe ?? 0) / (c.speed * (airborne ? c.jet : 1.8)), -1, 1);
      const roll = airborne ? Math.asin(side * Math.sin(MECH_JET_SWING)) : side * 0.85;
      const blend = 1 - Math.exp(-dt * (airborne ? 18 : 8));
      for (const jet of model.jets) {
        jet.pivot.rotation.x = (1 - jets.up) * MECH_JET_SWING;
        jet.pivot.rotation.z += (roll - jet.pivot.rotation.z) * blend;
        updateJetFlame(jet, jets.boost);
      }
    }
    // the hip joints ride with the pelvis as it shifts, rolls and leans
    model.pelvis.updateMatrix();
    const struggle = model.dino ? jets.struggle ?? 0 : 0;
    this.struggleTime = struggle ? this.struggleTime + dt : 0;
    gait.feet.forEach((foot, i) => {
      const side = i === 0 ? 1 : -1;
      const sole = local(foot.e, foot.n, foot.u);
      if (struggle) {
        sole.z += side * Math.sin(this.struggleTime * 7) * struggle * c.stride * 0.66;
        sole.y += (1 + side * Math.cos(this.struggleTime * 7)) * struggle * c.lift * 0.33;
      }
      const hip = new THREE.Vector3(side * c.hipWidth / 2, 0, 0).applyMatrix4(model.pelvis.matrix);
      poseLeg(model.legs[i], c,
        { x: hip.x, y: hip.y, z: hip.z },
        { x: sole.x, y: sole.y + c.ankle, z: sole.z },
        wrap(foot.yaw - heading), foot.pitch, foot.roll);
    });

    if (model.dino) {
      const dino = model.dino;
      if (this.roarTime != null) {
        this.roarTime += dt;
        if (this.roarTime >= DINO_ROAR_SECONDS) this.roarTime = null;
      }
      const roarTime = this.roarTime ?? 0;
      const display = THREE.MathUtils.smoothstep(roarTime, 0, 0.28)
        * (1 - THREE.MathUtils.smoothstep(roarTime, 1.58, DINO_ROAR_SECONDS));
      const turn = this.tailHeading == null || teleported ? 0 : wrap(heading - this.tailHeading) / Math.max(0.001, dt);
      this.tailHeading = heading;
      let bend = THREE.MathUtils.clamp(-this.sway * 0.19 + turn * 0.10, -0.27, 0.27)
        + 0.52 * Math.sin(roarTime * 12) * display;
      for (const segment of dino.tail) {
        segment.rotation.y += (bend - segment.rotation.y) * (1 - Math.exp(-dt * 8));
        bend = segment.rotation.y * 0.78;
      }
      const base = dino.tail[0];
      let tailPitch = dino.tailRestPitch;
      if (mode !== 'air') {
        const tip = scratch.setFromMatrixPosition(inScene(dino.tailSkid, scratchM, model.root.parent));
        const at = offsetPosition(here, -tip.x * cos + tip.z * sin, tip.x * sin + tip.z * cos);
        const surface = groundAt(at, carAlt);
        if (surface != null) {
          // The skid is several metres behind the hinge, so small pitch changes take up the height.
          const lever = Math.max(2, base.position.z * size - tip.z);
          tailPitch = base.rotation.x + (surface - carAlt + 0.025 - tip.y) / lever;
        }
      }
      tailPitch = THREE.MathUtils.clamp(tailPitch, dino.tailRestPitch - 0.3, dino.tailRestPitch + 0.3);
      base.rotation.x += (tailPitch - base.rotation.x) * (1 - Math.exp(-dt * 22));
      const off = aim ? eastNorth(here, aim.position) : null;
      const target = off && aim ? new THREE.Vector3(off.north * sin - off.east * cos, aim.altitude - carAlt, off.north * cos + off.east * sin) : null;
      this.aimDino(dt, target, dino, jets.breathing ?? false, display);
      if (struggle) for (const [i, claw] of model.arms.entries()) {
        const beat = this.struggleTime * 11 + i * Math.PI;
        claw.rotation.x -= struggle * (0.7 + 0.74 * Math.sin(beat));
        claw.rotation.z += (i ? -1 : 1) * struggle * (0.34 + 0.3 * Math.cos(beat));
      }
      dino.setHeadlights(jets.night);
    } else this.aimWeapons(dt, here, carAlt, heading, aim, jets.night);
  }

  private aimDino(dt: number, target: THREE.Vector3 | null, dino: NonNullable<MechModel['dino']>, breathing: boolean, display: number) {
    const { model } = this;
    const { neck, head, jaw } = dino;
    const ease = (current: number, wanted: number, rate: number) => current + (wanted - current) * (1 - Math.exp(-dt * rate));
    const yaw = target ? Math.atan2(target.x, target.z) : 0;
    // Keep the same side through small movements around the point directly behind us.
    const nearestYaw = this.dinoAimYaw + wrap(yaw - this.dinoAimYaw);
    const wantedYaw = target && Math.abs(nearestYaw) <= Math.PI + 0.28 ? nearestYaw : yaw;
    const referenceY = (model.pelvis.position.y + (model.cabin.parent?.position.y ?? 0) + neck.position.y + head.position.y) * model.root.scale.y;
    const rise = target ? target.y - referenceY : 0;
    const flat = target ? Math.hypot(target.x, target.z) : 0;
    const pitch = target ? Math.atan2(rise, flat) : 0;
    this.dinoAimYaw = ease(this.dinoAimYaw, wantedYaw, 7);
    this.dinoAimPitch = ease(this.dinoAimPitch, pitch, 7);

    // Filter the direction once so all three joints move together. The head solves
    // the remaining angle from its actual pivot, including the offset of the bent neck.
    const aimYaw = this.dinoAimYaw, aimPitch = this.dinoAimPitch;
    const waist = model.cabin.rotation;
    waist.set(-aimPitch * 0.16, aimYaw * 0.34, 0, 'YXZ');
    neck.rotation.set(-aimPitch * 0.30, aimYaw * 0.32, 0, 'YXZ');
    const span = target ? Math.hypot(flat, rise) : 60;
    const projected = Math.max(3 * model.root.scale.x, span) * Math.cos(aimPitch);
    const nearHead = new THREE.Vector3(
      Math.sin(aimYaw) * projected, referenceY + Math.sin(aimPitch) * span, Math.cos(aimYaw) * projected,
    ).applyMatrix4(inScene(neck, scratchM, model.root.parent).invert()).sub(head.position);
    const headYaw = Math.atan2(nearHead.x, nearHead.z);
    const headPitch = Math.atan2(nearHead.y, Math.hypot(nearHead.x, nearHead.z));
    head.rotation.set(THREE.MathUtils.clamp(-headPitch, -0.80, 1.05), THREE.MathUtils.clamp(headYaw, -1.5, 1.5), 0, 'YXZ');
    this.canBreathe = !this.roaring && target != null;
    let gape = ease(jaw.rotation.x, breathing && this.canBreathe ? 0.42 : DINO_JAW_REST, 12);
    const roarTime = this.roarTime ?? 0;
    if (display > 0) {
      const sweep = Math.sin((roarTime - 0.28) * Math.PI * 2 / 1.08);
      waist.x = THREE.MathUtils.lerp(waist.x, -0.16, display);
      waist.y = THREE.MathUtils.lerp(waist.y, sweep * 0.10, display);
      neck.rotation.x = THREE.MathUtils.lerp(neck.rotation.x, -0.13, display);
      neck.rotation.y = THREE.MathUtils.lerp(neck.rotation.y, sweep * 0.21, display);
      head.rotation.x = THREE.MathUtils.lerp(head.rotation.x, -0.36 + 0.09 * Math.cos(roarTime * 6), display);
      head.rotation.y = THREE.MathUtils.lerp(head.rotation.y, sweep * 0.33, display);
      gape = Math.max(gape, (0.83 + Math.sin(roarTime * 24) * 0.035) * display);
    }
    dino.setJaw(gape);
    for (const [i, claw] of model.arms.entries()) {
      const beat = Math.sin(roarTime * 14 + i * 2.1);
      claw.rotation.set(-0.27 + (-0.69 + beat * 0.53) * display, 0, (i === 0 ? 1 : -1) * (0.23 + beat * 0.15) * display);
    }

  }

  private aimWeapons(dt: number, here: Position, carAlt: number, heading: number,
    aim: { position: Position; altitude: number } | null, night: number) {
    const { model } = this;
    const sin = Math.sin(heading), cos = Math.cos(heading);
    for (const beam of model.beams) {
      beam.visible = night > 0.02;
      (beam.material as THREE.MeshBasicMaterial).opacity = 0.2 * night;
    }
    // The cabin holds its own heading while the chassis turns below it.
    if (this.cabinHeading == null) this.cabinHeading = heading;
    let target: THREE.Vector3 | null = null;
    if (aim) {
      const off = eastNorth(here, aim.position);
      if (Math.hypot(off.east, off.north) > 2) {
        const wanted = Math.atan2(off.east, off.north);
        const turn = wrap(wanted - this.cabinHeading);
        const max = model.build.cabin.slew * dt;
        this.cabinHeading = wrap(this.cabinHeading + Math.max(-max, Math.min(max, turn)));
        this.aimError = Math.abs(turn);
      }
      target = new THREE.Vector3(off.north * sin - off.east * cos, aim.altitude - carAlt, off.north * cos + off.east * sin);
    } else this.aimError = 0;
    model.cabin.rotation.y = -wrap(this.cabinHeading - heading);
    // The Hunter's guns are fixed sockets in the nose. Only its virtual sight slews.
    // A walker's recoil below resets arm.position.z to zero on every frame.
    if (model.copter) {
      model.copter.aim?.(target?.applyMatrix4(inScene(model.pelvis, scratchM, model.root.parent).invert()) ?? null, night);
      return;
    }
    // jets on the turning torso's back stay turned to the chassis: they blow along the way it goes
    for (const jet of model.jets) if (jet.pivot.userData.chassisYaw) jet.pivot.rotation.y = -model.cabin.rotation.y;

    // arms and pods: up or down to the target, the arms toed in a little to converge on it. The
    // walker's arms turn right round at the shoulder: they reach steeply up at what flies.
    let pitch = 0;
    if (target) {
      const shoulder = new THREE.Vector3().setFromMatrixPosition(inScene(model.cabin, scratchM, model.root.parent));
      const flat = Math.hypot(target.x - shoulder.x, target.z - shoulder.z);
      pitch = Math.max(-0.55, Math.min(model.elbows ? 1.3 : 0.75, Math.atan2(target.y - shoulder.y, Math.max(1, flat))));
    }
    this.armPitch += (pitch - this.armPitch) * (1 - Math.exp(-dt * 6));
    model.arms.forEach((arm, i) => {
      let yaw = 0;
      if (target && arm.parent) {
        const inArm = target.clone().applyMatrix4(inScene(arm.parent, scratchM, model.root.parent).invert());
        yaw = Math.max(-0.3, Math.min(0.3, Math.atan2(inArm.x, Math.max(3, inArm.z))));
      }
      this.armYaw[i] += (yaw - this.armYaw[i]) * (1 - Math.exp(-dt * 6));
      this.recoil[i] = Math.max(0, this.recoil[i] - dt * 14);
      const elbow = model.elbows?.[i];
      if (elbow) {
        // the shoulder swings the arm forward and up (round its axle), the elbow lifts the forearm the
        // rest of the way and turns it aside; the gun kicks back along the forearm
        const shoulder = this.armPitch * 0.55;
        arm.rotation.set(-shoulder, 0, 0);
        elbow.rotation.set(-(this.armPitch - shoulder), this.armYaw[i], 0);
        const rest = elbow.userData.rest as THREE.Vector3 | undefined;
        if (rest) elbow.position.set(rest.x, rest.y, rest.z - 0.14 * this.recoil[i]);
        return;
      }
      arm.rotation.order = 'YXZ';
      arm.rotation.set(-this.armPitch, this.armYaw[i], 0);
      if (model.cannon) {
        // the kick wants the barrel full back, then eases off; the barrel follows, so the slam is not a snap
        const run = this.cannonKick;
        const aim = run * run * (3 - 2 * run);
        this.cannonBack += (aim - this.cannonBack) * (1 - Math.exp(-dt / CANNON_SLAM_S));
        arm.position.z = -model.cannon.travel * this.cannonBack;
      } else arm.position.z = -0.14 * this.recoil[i];
    });
    if (model.cannon) {
      this.cannonKick = Math.max(0, this.cannonKick - dt / CANNON_RUN_OUT_S);
      // the body on its suspension: a damped spring each way, a couple of swings and still
      const step = Math.min(dt, 1 / 30);
      const k = (CANNON_ROCK_HZ * Math.PI * 2) ** 2, c = 2 * CANNON_ROCK_DAMPING * CANNON_ROCK_HZ * Math.PI * 2;
      const rock = this.rock;
      rock.pitchRate += (-k * rock.pitch - c * rock.pitchRate) * step;
      rock.rollRate += (-k * rock.roll - c * rock.rollRate) * step;
      rock.pitch += rock.pitchRate * step;
      rock.roll += rock.rollRate * step;
      model.cannon.body.rotation.set(rock.pitch, 0, rock.roll);
    }
    if (model.roofGun) {
      model.roofGun.mount.rotation.order = 'YXZ';
      model.roofGun.mount.rotation.set(-this.armPitch, 0, 0);
    }
    if (model.searchlight) {
      // the searchlight swivels on its yoke to the sight (the turret does the rest of the turning);
      // with nothing to aim at it looks a little down the way the turret faces
      const { mount } = model.searchlight;
      let yaw = 0, tilt = -SEARCHLIGHT_DIP;
      if (target && mount.parent) {
        const at = target.clone().applyMatrix4(inScene(mount.parent, scratchM, model.root.parent).invert()).sub(mount.position);
        yaw = Math.max(-0.45, Math.min(0.45, Math.atan2(at.x, Math.max(0.5, at.z))));
        tilt = Math.max(-0.7, Math.min(0.6, Math.atan2(at.y, Math.max(0.5, Math.hypot(at.x, at.z)))));
      }
      const ease = 1 - Math.exp(-dt * 8);
      this.lightYaw += (yaw - this.lightYaw) * ease;
      this.lightTilt += (tilt - this.lightTilt) * ease;
      mount.rotation.order = 'YXZ';
      mount.rotation.set(-this.lightTilt, this.lightYaw, 0);
    }
    // the pods swing up for a salvo (the rockets go out steeply), else follow the arms a little
    this.podsUp += ((this.launching ? 1 : 0) - this.podsUp) * (1 - Math.exp(-dt * (this.launching ? 10 : 3)));
    for (const pod of model.pods) {
      pod.rotation.order = 'YXZ';
      pod.rotation.set(-(Math.min(0.75, Math.max(0, this.armPitch)) * 0.6 + 0.05) * (1 - this.podsUp) - 0.85 * this.podsUp, 0, 0);
    }
  }

  /** The world shader's lamps follow the eyes or the rotating cabin. */
  lamps(heading: number): FocusLamps | null {
    const { dino, root } = this.model;
    if (dino) {
      const [left, right] = dino.eyeLamps;
      const sin = Math.sin(heading), cos = Math.cos(heading);
      const enu = (p: THREE.Vector3) => ({ e: -p.x * cos + p.z * sin, n: p.x * sin + p.z * cos, u: p.y });
      const at = (eye: THREE.Object3D) => enu(scratch.setFromMatrixPosition(inScene(eye, scratchM, root.parent)));
      const direction = enu(scratch.set(0, 0, 1).transformDirection(inScene(left, scratchM, root.parent)));
      return eyeLampPose(at(left), at(right), direction, 4);
    }
    if (this.cabinHeading == null) return null;
    if (this.model.searchlight) {
      // the battle tank lights the street from its searchlight: one narrow, far-reaching,
      // several-times-brighter beam out of the lens, wherever the turret looks
      const lens = this.muzzleEnu(this.model.searchlight.lens, heading);
      const way = this.muzzleDir(this.model.searchlight.lens, heading);
      return { ...eyeLampPose(lens, lens, way, SEARCHLIGHT_RANGE), power: SEARCHLIGHT_POWER, narrow: 1 };
    }
    const [left, right] = this.model.beams;
    if (!left) return null;
    const a = this.muzzleEnu(left, heading), direction = this.muzzleDir(left, heading);
    if (!right) return eyeLampPose(a, a, direction);
    // The walker's cones fan out symmetrically around the shared shader direction.
    const other = this.muzzleDir(right, heading);
    return eyeLampPose(a, this.muzzleEnu(right, heading), {
      e: direction.e + other.e, n: direction.n + other.n, u: direction.u + other.u,
    });
  }

  /** A jet's exhaust: where its mouth is, and the way the blast goes (east/north/up). */
  jetExhaust(i: number, heading: number): { at: Enu; dir: Enu } {
    const jet = this.model.jets[i];
    const m = inScene(jet.nozzle, scratchM);
    const p = new THREE.Vector3().setFromMatrixPosition(m);
    const d = new THREE.Vector3(0, -1, 0).transformDirection(m);
    const sin = Math.sin(heading), cos = Math.cos(heading);
    return {
      at: { e: -p.x * cos + p.z * sin, n: p.x * sin + p.z * cos, u: p.y },
      dir: { e: -d.x * cos + d.z * sin, n: d.x * sin + d.z * cos, u: d.y },
    };
  }

  /** Convert to east/north/up from the observer's scene origin or from the rig's own body. */
  muzzleEnu(muzzle: THREE.Object3D, heading: number, frame: 'scene' | 'body' = 'scene'): Enu {
    const stop = frame === 'body' ? this.model.root.parent : null;
    const p = scratch.setFromMatrixPosition(inScene(muzzle, scratchM, stop));
    const sin = Math.sin(heading), cos = Math.cos(heading);
    return { e: -p.x * cos + p.z * sin, n: p.x * sin + p.z * cos, u: p.y };
  }

  /** The way a muzzle points, as an east/north/up unit vector. */
  muzzleDir(muzzle: THREE.Object3D, heading: number): Enu {
    inScene(muzzle, scratchM).decompose(scratch, scratchQ, new THREE.Vector3());
    const d = new THREE.Vector3(0, 0, 1).applyQuaternion(scratchQ);
    const sin = Math.sin(heading), cos = Math.cos(heading);
    return { e: -d.x * cos + d.z * sin, n: d.x * sin + d.z * cos, u: d.y };
  }
}
