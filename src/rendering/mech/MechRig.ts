import * as THREE from 'three';
import { Gait, type GaitBody, type GaitMode } from '@/game/mech/legIK';
import type { FocusLamps } from '@/world3d/map/ThreeMap';
import { offsetPosition, type Position } from '@/game/VehicleController';
import { eastNorth } from '../vehicleLayer/geo.ts';
import type { Enu } from '../effects/WorldParticles.ts';
import { poseLeg, type MechModel } from './mechModel.ts';

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
/** past this far from the frame's anchor (m) the anchor moves up to the mech */
const REANCHOR_M = 1500;
/** a jump further than this in one frame (m) is a teleport: the feet start again under the body */
const TELEPORT_M = 25;

const scratch = new THREE.Vector3();
const scratchQ = new THREE.Quaternion();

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
  private gait: Gait | null = null;
  private anchor: Position | null = null;
  private last: { e: number; n: number } | null = null;
  /** where the cabin faces, as a heading (rad from north): it holds it while the legs turn */
  private cabinHeading: number | null = null;
  private armPitch = 0;
  private armYaw = [0, 0];
  private recoil = [0, 0];
  /** a foot just came down here (world point and the ground's altitude), read once */
  stomp: { position: Position; altitude: number; strength: number; landing?: boolean } | null = null;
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
  /** a salvo is going out (or just went): the pods point up */
  launching = false;
  /** the lamps' height over the body's ground, the cabin's facing: for the world's headlights */
  private lampUp = 5;

  constructor(model: MechModel) {
    this.model = model;
  }

  /** It came down off its jets (`strength` 0…1): the knees give. */
  land(strength: number) { this.squatSpeed = -0; this.squat = 0; this.squatSpeed = 2.2 + 3 * strength; }

  /** the guns' kick: arm 0 left, 1 right */
  kick(arm: number) { this.recoil[arm] = 1; }

  /** how far the cabin still has to turn to face the aim (rad) */
  aimError = 0;

  update(
    dt: number, here: Position, heading: number, carAlt: number, speed: number,
    groundAt: (point: Position, hint: number) => number | null,
    aim: { position: Position; altitude: number } | null,
    jets: { boost: number; up: number; night: number } = { boost: 0, up: 0, night: 0 },
  ) {
    const { model } = this;
    const c = model.build.chassis;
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
    const ground = (e: number, n: number) => groundAt(offsetPosition(anchor, e, n), carAlt) ?? carAlt;
    const body: GaitBody = { e: at.east, n: at.north, heading, ve: Math.sin(heading) * speed, vn: Math.cos(heading) * speed };
    if (!this.gait) this.gait = new Gait(c, body, ground);
    else if (this.last && Math.hypot(body.e - this.last.e, body.n - this.last.n) > TELEPORT_M) this.gait.reset(body, ground);
    this.last = { e: body.e, n: body.n };
    const gait = this.gait;
    // up on the jets (clear of the ground): legs tucked; pushed along by them: feet slide
    const under = groundAt(here, carAlt) ?? carAlt;
    const mode: GaitMode = carAlt - under > 0.8 ? 'air' : jets.boost > 0.15 || Math.abs(speed) > c.speed * 1.25 ? 'skate' : 'walk';
    gait.update(dt, body, ground, mode, carAlt);
    this.stomp = null;
    if (gait.landed != null) {
      const foot = gait.feet[gait.landed];
      const strength = Math.min(1, 0.4 + Math.abs(speed) / 8);
      this.stomp = { position: offsetPosition(anchor, foot.e, foot.n), altitude: foot.u, strength };
      // each footfall: the body sinks into it a touch and comes back up
      this.squatSpeed = Math.max(this.squatSpeed, 0.35 + 0.35 * strength);
    }
    if (this.mode === 'air' && mode !== 'air') this.stomp = { position: [...here] as Position, altitude: under, strength: 1, landing: true };
    // the knees take the landing: down hard, a slight bounce, back up
    this.squatSpeed += (-this.squat * 60 - this.squatSpeed * 9) * dt;
    this.squat = Math.max(0, this.squat + this.squatSpeed * dt);
    this.mode = mode;

    // world (frame) → the layer's local frame around the body
    const sin = Math.sin(heading), cos = Math.cos(heading);
    const local = (e: number, n: number, u: number) => {
      const de = e - body.e, dn = n - body.n;
      return { x: dn * sin - de * cos, y: u - carAlt, z: dn * cos + de * sin };
    };
    const hipY = gait.pelvis - carAlt - this.squat;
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
    model.pelvis.rotation.set(lean, 0, -0.045 * this.sway);
    model.pelvis.position.x = 0.14 * this.sway;
    // the back-pack jets: swung back to push, down to lift; flames as long as the thrust
    for (const jet of model.jets) {
      jet.pivot.rotation.x = (1 - jets.up) * 1.35;
      const on = jets.boost > 0.03;
      jet.flame.visible = jet.core.visible = on;
      if (on) {
        const flicker = 0.85 + Math.random() * 0.3;
        jet.flame.scale.set(0.8 + 0.4 * jets.boost, (1.4 + 2.2 * jets.boost) * flicker, 0.8 + 0.4 * jets.boost);
        jet.core.scale.set(1, (0.9 + 1.2 * jets.boost) * flicker, 1);
      }
    }
    this.lampUp = hipY + 1.4;
    for (const beam of model.beams) {
      beam.visible = jets.night > 0.02;
      (beam.material as THREE.MeshBasicMaterial).opacity = 0.2 * jets.night;
    }
    // the hip joints ride with the pelvis as it shifts, rolls and leans
    model.pelvis.updateMatrix();
    gait.feet.forEach((foot, i) => {
      const side = i === 0 ? 1 : -1;
      const sole = local(foot.e, foot.n, foot.u);
      const hip = new THREE.Vector3(side * c.hipWidth / 2, 0, 0).applyMatrix4(model.pelvis.matrix);
      poseLeg(model.legs[i], c,
        { x: hip.x, y: hip.y, z: hip.z },
        { x: sole.x, y: sole.y + c.ankle, z: sole.z },
        wrap(foot.yaw - heading), foot.pitch, foot.roll);
    });

    // the cabin: toward the aim at its own pace, holding its heading while the legs turn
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

    // arms and pods: up or down to the target, the arms toed in a little to converge on it
    let pitch = 0;
    if (target) {
      const shoulder = new THREE.Vector3().setFromMatrixPosition(inScene(model.cabin, scratchM, model.root.parent));
      const flat = Math.hypot(target.x - shoulder.x, target.z - shoulder.z);
      pitch = Math.max(-0.55, Math.min(0.75, Math.atan2(target.y - shoulder.y, Math.max(1, flat))));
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
      arm.rotation.order = 'YXZ';
      arm.rotation.set(-this.armPitch, this.armYaw[i], 0);
      arm.position.z = -0.14 * this.recoil[i];
    });
    // the pods swing up for a salvo (the rockets go out steeply), else follow the arms a little
    this.podsUp += ((this.launching ? 1 : 0) - this.podsUp) * (1 - Math.exp(-dt * (this.launching ? 10 : 3)));
    for (const pod of model.pods) {
      pod.rotation.order = 'YXZ';
      pod.rotation.set(-(Math.max(0, this.armPitch) * 0.6 + 0.05) * (1 - this.podsUp) - 0.85 * this.podsUp, 0, 0);
    }
  }

  /** The world's headlights from the cabin's lamps: they turn with it, high up, aimed down the road. */
  lamps(): FocusLamps | null {
    if (this.cabinHeading == null) return null;
    return { heading: this.cabinHeading, forward: 2.1, up: this.lampUp, dip: 0.3, spread: 1.6 };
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

  /** Where a muzzle is, as east/north/up metres from the body (up from its ground). */
  muzzleEnu(muzzle: THREE.Object3D, heading: number): Enu {
    const p = scratch.setFromMatrixPosition(inScene(muzzle, scratchM));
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
