import * as THREE from 'three';
import { eastNorth, metersBetween } from '../../game/meters.ts';
import { offsetPosition, type Position } from '../../game/VehicleController.ts';
import { solveTwoBone } from '../../game/mech/legIK.ts';
import { LIZARD_GRIP_TIME, SPIDER_BODY_DROP, type LizardWallGrip } from '../../game/Spider.ts';

type Contact = { position: Position; altitude: number; normal: THREE.Vector3; unsupported?: boolean };
type Footing = (position: Position, altitude: number, heading: number, pitch: number) => Contact | null;
type Foot = { planted: Contact; from: Contact; target: Contact; t: number; duration: number };
const UP = new THREE.Vector3(0, 1, 0);
const GUN_LENGTH = 2.65;
const FRONT_GRIP_LANDS = 0.36;
const HIND_GRIP_LANDS = 0.93;
const stance = [
  { hip: [1.38, 3.35, 2.1], foot: [5.8, 0, 5.6], thigh: 3.8, shin: 4.25 },
  { hip: [1.74, 3.5, 0.1], foot: [7, 0, 0.45], thigh: 4.0, shin: 4.65 },
  { hip: [1.74, 3.68, -2.05], foot: [6.15, 0, -5.9], thigh: 3.95, shin: 4.5 },
] as const;

export type SpiderLeg = {
  group: number; side: number; thigh: number; shin: number;
  hip: THREE.Vector3; home: THREE.Vector3; frame?: THREE.Group;
};

export type SpiderMotion = { crouch: number; airborne: boolean; jumpSpread?: number; wallGrip?: LizardWallGrip };

export type SpiderModel = {
  root: THREE.Group; hull: THREE.Group; armor: THREE.MeshStandardMaterial | THREE.MeshPhongMaterial; guns: THREE.Group[];
  legData: SpiderLeg[]; pose: (index: number, foot: THREE.Vector3, normal: THREE.Vector3) => void;
  bodyDrop?: number; gunLength?: number; rocketMuzzles?: THREE.Group[]; swingLimit?: number;
  articulate?: (motion: { dt: number; time: number; travel: number; turn: number; pitch: number; aim: THREE.Vector3 | null }) => void;
};

export function spiderPartMatrix(part: THREE.Object3D, root: THREE.Object3D) {
  const matrix = new THREE.Matrix4();
  for (let object: THREE.Object3D | null = part; object && object !== root; object = object.parent) {
    object.updateMatrix();
    matrix.premultiply(object.matrix);
  }
  return matrix;
}

export function spiderHip(leg: SpiderLeg, hull: THREE.Group, root: THREE.Group) {
  return leg.hip.clone().applyMatrix4(spiderPartMatrix(leg.frame ?? hull, root));
}

export function buildSpider(color: string, accent?: string) {
  const root = new THREE.Group();
  const hull = new THREE.Group();
  hull.position.y = -SPIDER_BODY_DROP;
  root.add(hull);
  root.userData.width = 14;
  const armor = new THREE.MeshStandardMaterial({ color, metalness: 0.48, roughness: 0.42 });
  const panels = accent ? new THREE.MeshStandardMaterial({ color: accent, metalness: 0.35, roughness: 0.47 }) : armor;
  const dark = new THREE.MeshStandardMaterial({ color: '#252a2c', metalness: 0.68, roughness: 0.46 });
  const hardware = new THREE.MeshStandardMaterial({ color: '#545555', metalness: 0.75, roughness: 0.38 });
  const lamps = new THREE.MeshStandardMaterial({ color: '#ff6952', emissive: '#ff2814', emissiveIntensity: 2.2 });
  const marking = new THREE.MeshStandardMaterial({ color: '#f3ebe0', roughness: 0.72 });
  const mesh = (parent: THREE.Group, geometry: THREE.BufferGeometry, material: THREE.Material, x = 0, y = 0, z = 0) => {
    const item = new THREE.Mesh(geometry, material);
    item.position.set(x, y, z);
    item.castShadow = item.receiveShadow = true;
    parent.add(item);
    return item;
  };
  const box = (parent: THREE.Group, material: THREE.Material, size: number[], x: number, y: number, z: number) =>
    mesh(parent, new THREE.BoxGeometry(size[0], size[1], size[2]), material, x, y, z);
  const shell = (radiusTop: number, radiusBottom: number, height: number, x: number, y: number, z: number, material: THREE.Material) => {
    const part = mesh(hull, new THREE.CylinderGeometry(radiusTop, radiusBottom, height, 8, 1, false, Math.PI / 8), material, 0, y, z);
    part.scale.set(x, 1, 1);
    return part;
  };
  shell(3.1, 2.7, 1.3, 0.9, 3.75, -1.7, dark);
  shell(2.8, 3.15, 1.65, 0.9, 5.0, -2.2, armor);
  shell(1.68, 2.83, 0.85, 0.9, 6.22, -2.2, panels);
  box(hull, dark, [1.1, 0.19, 4.0], 0, 6.53, -2.08);
  shell(1.38, 1.95, 0.85, 0.84, 3.9, 2.47, dark).scale.z = 1.38;
  shell(1.12, 1.68, 0.66, 0.9, 4.5, 2.6, panels).scale.z = 1.4;
  box(hull, dark, [0.7, 0.15, 2.95], 0, 4.79, 2.78);
  box(hull, dark, [0.85, 0.36, 0.40], 0, 3.96, 4.55);
  box(hull, lamps, [0.62, 0.11, 0.05], 0, 3.97, 4.78);
  for (const side of [-1, 1]) {
    const cheek = box(hull, armor, [0.43, 0.31, 1.75], side * 1.18, 4.3, 2.9);
    cheek.rotation.y = -side * 0.24;
    const lamp = box(hull, lamps, [0.37, 0.12, 0.55], side * 0.58, 4.13, 4.32);
    lamp.rotation.y = side * 0.27;
    const flank = box(hull, dark, [0.18, 0.52, 2.1], side * 2.52, 4.7, -2);
    flank.rotation.z = -side * 0.21;
    for (let i = 0; i < 4; i++) box(hull, hardware, [0.20, 0.23, 0.21], side * 2.61, 4.70, -2.72 + 0.43 * i);
    const seam = box(hull, dark, [0.14, 0.15, 2.1], side * 1.37, 6.22, -2.2);
    seam.rotation.z = -side * 0.53;
    for (const z of [-3.4, -1.24, 2.5]) {
      mesh(hull, new THREE.CylinderGeometry(0.10, 0.10, 0.08, 6), hardware, side * (z > 0 ? 0.44 : 0.58), z > 0 ? 4.89 : 6.62, z);
    }
    const aerial = mesh(hull, new THREE.CylinderGeometry(0.045, 0.075, 0.94, 6), dark, side * 0.49, 6.98, -2.85 - side * 0.23);
    mesh(hull, new THREE.SphereGeometry(0.081, 6, 4), lamps, aerial.position.x, 7.46, aerial.position.z);
    for (let i = 0; i < 3; i++) {
      const stripe = box(hull, marking, [0.04, 0.14, 0.43], side * 2.35, 5.48, -1.3 - i * 0.19);
      stripe.rotation.z = -side * 0.42;
      stripe.rotation.x = -0.43;
    }
  }
  const guns = [-1, 1].map(side => {
    const gun = new THREE.Group();
    gun.position.set(side * 0.78, 3.65, 3.95);
    hull.add(gun);
    const barrel = (r: number, length: number, z: number, material: THREE.Material) => {
      const segment = mesh(gun, new THREE.CylinderGeometry(r, r * 1.08, length, 9), material, 0, 0, z);
      segment.rotation.x = Math.PI / 2;
    };
    barrel(0.33, 0.92, 0.38, armor);
    barrel(0.21, 2.03, 1.52, hardware);
    barrel(0.28, 0.38, 2.43, dark);
    mesh(gun, new THREE.CircleGeometry(0.15, 9), dark, 0, 0, GUN_LENGTH - 0.024);
    return gun;
  });
  const joint = new THREE.SphereGeometry(0.49, 9, 6);
  const upper = new THREE.CylinderGeometry(0.31, 0.51, 1, 6);
  const lower = new THREE.CylinderGeometry(0.47, 0.26, 1, 6);
  const tip = new THREE.CylinderGeometry(0.15, 0.27, 1, 5);
  const legData = stance.flatMap((spec, row) => [-1, 1].map((side, index) => ({
    group: (row + index) % 2, side, thigh: spec.thigh, shin: spec.shin,
    hip: new THREE.Vector3(side * spec.hip[0], spec.hip[1], spec.hip[2]),
    home: new THREE.Vector3(side * spec.foot[0], spec.foot[1], spec.foot[2]),
    upper: mesh(root, upper, dark), lower: mesh(root, lower, armor), spike: mesh(root, tip, dark),
    hinge: mesh(root, joint, hardware), socket: mesh(root, joint, dark),
  })));
  const segment = (part: THREE.Mesh, from: THREE.Vector3, to: THREE.Vector3) => {
    const axis = new THREE.Vector3().subVectors(to, from);
    part.position.copy(from).lerp(to, 0.5);
    part.scale.y = axis.length();
    part.quaternion.setFromUnitVectors(UP, axis.normalize());
  };
  const pose = (index: number, foot: THREE.Vector3, normal: THREE.Vector3) => {
    const leg = legData[index];
    const contact = foot.clone().addScaledVector(normal, 0.56);
    const hip = leg.hip.clone().applyEuler(hull.rotation).add(hull.position);
    const bend = new THREE.Vector3(leg.side * 0.33, 1, 0).applyEuler(hull.rotation);
    const { knee, ankle } = solveTwoBone(hip, contact, leg.thigh, leg.shin, bend);
    const k = new THREE.Vector3(knee.x, knee.y, knee.z), a = new THREE.Vector3(ankle.x, ankle.y, ankle.z);
    const toe = a.distanceToSquared(contact) < 0.003 ? foot : a.clone().addScaledVector(normal, -0.56);
    segment(leg.upper, hip, k);
    segment(leg.lower, k, a);
    segment(leg.spike, a, toe);
    leg.hinge.position.copy(k);
    leg.socket.position.copy(hip);
  };
  legData.forEach((leg, index) => pose(index, leg.home, UP));
  return { root, hull, armor, guns, legData, pose };
}

export class SpiderRig {
  private feet: Foot[] = [];
  private origin: Position | null = null;
  private originUp = 0;
  private tripod = 0;
  private retry = 0;
  private pitch = 0;
  private crouch = 0;
  private lean = 0;
  private shift = 0;
  private time = 0;
  private heading: number | null = null;
  private lastPose: Contact[] = [];
  private grip: { edge: Position; from: Contact[]; to: Contact[]; time: number } | null = null;
  private wasAirborne = false;
  constructor(readonly model: SpiderModel) {}

  muzzle(index: number, heading: number) {
    return this.partEnu(this.model.guns[index], heading, this.model.gunLength ?? GUN_LENGTH);
  }

  partEnu(joint: THREE.Object3D, heading: number, forward = 0, direction = false) {
    const matrix = spiderPartMatrix(joint, this.model.root);
    const point = direction ? new THREE.Vector3(0, 0, 1).transformDirection(matrix)
      : new THREE.Vector3(0, 0, forward).applyMatrix4(matrix).multiplyScalar(this.model.root.scale.x);
    return {
      e: -Math.cos(heading) * point.x + Math.sin(heading) * point.z,
      n: Math.sin(heading) * point.x + Math.cos(heading) * point.z,
      u: point.y,
    };
  }

  update(dt: number, here: Position, heading: number, altitude: number, pitch: number, ground: Footing,
    aim: { position: Position; altitude: number } | null, motion: SpiderMotion = { crouch: 0, airborne: false }) {
    let footfall: 'ground' | 'wall' | undefined;
    const landed = this.wasAirborne && !motion.airborne;
    this.wasAirborne = motion.airborne;
    this.time += dt;
    const reset = !this.origin || metersBetween(this.origin, here) > 30 || Math.abs(this.originUp - altitude) > 18;
    this.pitch = reset ? pitch : this.pitch + (pitch - this.pitch) * (1 - Math.exp(-dt * 12));
    this.crouch += (motion.crouch - this.crouch) * (1 - Math.exp(-dt * 25));
    const { hull, guns, legData, root } = this.model;
    const size = root.scale.x;
    const stanceRotation = new THREE.Euler(-this.pitch, 0, 0);
    hull.rotation.set(-this.pitch, 0, this.lean);
    const drop = (this.model.bodyDrop ?? SPIDER_BODY_DROP) + this.crouch * 0.95;
    hull.position.set(this.shift, -drop * Math.cos(this.pitch), drop * Math.sin(this.pitch));
    const s = Math.sin(heading), c = Math.cos(heading);
    const toLocal = (position: Position, up: number) => {
      const { east, north } = eastNorth(here, position);
      return new THREE.Vector3(north * s - east * c, up - altitude, east * s + north * c).divideScalar(size);
    };
    const toWorld = (point: THREE.Vector3) => offsetPosition(here, (-c * point.x + s * point.z) * size, (s * point.x + c * point.z) * size);
    const localNormal = (normal: THREE.Vector3) => new THREE.Vector3(normal.z * s - normal.x * c, normal.y, normal.z * c + normal.x * s);
    const travel = this.origin && !reset ? toLocal(this.origin, this.originUp).z * size / -Math.max(dt, 0.01) : 0;
    if (this.model.articulate) {
      const yaw = heading - (this.heading ?? heading);
      this.model.articulate({ dt, time: this.time, travel, turn: reset ? 0 : Math.atan2(Math.sin(yaw), Math.cos(yaw)) / Math.max(dt, 0.01),
        pitch: this.pitch, aim: aim ? toLocal(aim.position, aim.altitude) : null });
    }
    this.heading = heading;
    const hips = legData.map(leg => spiderHip(leg, hull, root));
    const homeAt = (leg: SpiderLeg) => leg.frame ? leg.home.clone().applyMatrix4(spiderPartMatrix(leg.frame, hull)) : leg.home.clone();
    const pose = (i: number, point: THREE.Vector3, normal: THREE.Vector3) => {
      this.model.pose(i, point, normal);
      if (motion.jumpSpread !== undefined) this.lastPose[i] = { position: toWorld(point), altitude: altitude + point.y * size,
        normal: new THREE.Vector3(normal.z * s - normal.x * c, normal.y, normal.z * c + normal.x * s) };
    };
    const fallbackNormal = new THREE.Vector3(-s * Math.sin(this.pitch), Math.cos(this.pitch), -c * Math.sin(this.pitch));
    const find = (i: number, lead: THREE.Vector3) => {
      const leg = legData[i];
      const base = homeAt(leg);
      const home = base.clone().add(lead);
      home.x = leg.side * Math.max(2, leg.side * home.x);
      const probe = (local: THREE.Vector3) => {
        const point = local.clone().applyEuler(stanceRotation);
        const contact = ground(toWorld(point), altitude + point.y * size, heading, this.pitch);
        if (!contact) return null;
        const ankle = toLocal(contact.position, contact.altitude).addScaledVector(localNormal(contact.normal), 0.56);
        return ankle.distanceTo(hips[i]) <= leg.thigh + leg.shin - 0.36 ? contact : null;
      };
      const direct = probe(home);
      if (direct) return direct;
      // If the usual step extends past a roof, keep its direction and find the lip.
      // Try longitudinal offsets first so the toes spread along a narrow roof.
      const inner = new THREE.Vector3(leg.side * 0.24, 0, leg.frame ? base.z : leg.hip.z);
      let best: Contact | null = null;
      let nearest = Infinity;
      for (const turn of [0, 1.7, -1.7, 3.1, -3.1]) {
        const end = home.clone();
        end.z += turn;
        const start = inner.clone();
        start.z += turn * 0.7;
        const edge = probe(end);
        let contact = edge ?? probe(start);
        if (!contact) continue;
        if (!edge) {
          let good = 0, bad = 1;
          for (let step = 0; step < 5; step++) {
            const k = (good + bad) / 2;
            const sampled = probe(start.clone().lerp(end, k));
            if (sampled) { good = k; contact = sampled; } else bad = k;
          }
        }
        const error = toLocal(contact.position, contact.altitude).distanceTo(home.clone().applyEuler(stanceRotation));
        if (error < nearest) { nearest = error; best = contact; }
      }
      return best;
    };
    const zero = new THREE.Vector3();
    const homes = legData.map(leg => homeAt(leg).applyEuler(stanceRotation));
    const wallGrip = motion.wallGrip;
    if (wallGrip) {
      if (this.grip?.edge !== wallGrip.edge) {
        const east = Math.sin(wallGrip.heading), north = Math.cos(wallGrip.heading);
        const normal = new THREE.Vector3(-east, 0, -north);
        const to = legData.map(leg => {
          const front = leg.home.z > 0;
          const height = THREE.MathUtils.clamp(front ? wallGrip.entryAltitude + 3 : wallGrip.hangAltitude - 2.4,
            wallGrip.base + 0.16, wallGrip.top - 0.10);
          for (const width of [1, 0.65, 0.35, 0]) {
            const across = leg.home.x * size * 0.8 * width;
            const at = offsetPosition(wallGrip.edge, -north * across, east * across);
            const contact = ground(at, height, wallGrip.heading, Math.PI / 2);
            if (contact && contact.normal.dot(normal) > 0.5) return contact;
          }
          return { position: wallGrip.edge, altitude: height, normal };
        });
        const from = homes.map((home, i) => this.lastPose[i] ?? { position: toWorld(home), altitude: altitude + home.y * size, normal: UP });
        this.grip = { edge: wallGrip.edge, to, from, time: 0 };
        this.feet = to.map(contact => ({ planted: contact, target: contact, from: contact, t: 1, duration: 0.2 }));
        this.retry = 0;
      }
      const { from, to, time: previousTime } = this.grip;
      const time = wallGrip.elapsed / LIZARD_GRIP_TIME;
      if ([FRONT_GRIP_LANDS, HIND_GRIP_LANDS].some(when => previousTime < when && time >= when)) footfall = 'wall';
      this.grip.time = time;
      for (const [i, leg] of legData.entries()) {
        const front = leg.home.z > 0;
        const mix = THREE.MathUtils.smoothstep(time, front ? 0 : 0.47, front ? FRONT_GRIP_LANDS : HIND_GRIP_LANDS);
        const targetNormal = localNormal(to[i].normal);
        const point = toLocal(from[i].position, from[i].altitude).lerp(toLocal(to[i].position, to[i].altitude), mix);
        point.addScaledVector(targetNormal, 0.48 * Math.sin(Math.PI * mix));
        pose(i, point, localNormal(from[i].normal).lerp(targetNormal, mix).normalize());
      }
    } else {
      this.grip = null;
    }
    if (!wallGrip && !motion.airborne && reset) {
      this.feet = legData.map((leg, i) => {
        const contact = find(i, zero) ?? { position: toWorld(homes[i]), altitude: altitude + homes[i].y * size, normal: fallbackNormal, unsupported: true };
        return { planted: contact, from: contact, target: contact, t: 1, duration: 0.2 };
      });
    }
    const lead = this.origin && !reset
      ? toLocal(this.origin, this.originUp).applyAxisAngle(new THREE.Vector3(1, 0, 0), this.pitch).multiplyScalar(-0.18 * size / Math.max(dt, 0.01))
      : new THREE.Vector3();
    lead.y = 0;
    lead.x = THREE.MathUtils.clamp(lead.x, -1.3, 1.3);
    lead.z = THREE.MathUtils.clamp(lead.z, this.model.articulate ? -3.4 : -1.8, this.model.articulate ? 5.0 : 2.1);
    this.origin = [...here];
    this.originUp = altitude;
    this.retry -= dt;
    const inFlight = this.feet.filter(foot => foot.t < 1).length;
    const swingLimit = this.model.swingLimit ?? 3;
    if (!wallGrip && !motion.airborne && this.retry <= 0 && inFlight < swingLimit) {
      const available = this.feet.map((foot, i) => {
        const leg = legData[i];
        const at = toLocal(foot.planted.position, foot.planted.altitude);
        const reach = at.clone().addScaledVector(localNormal(foot.planted.normal), 0.56).distanceTo(hips[i]);
        const urgent = foot.planted.unsupported || reach >= leg.thigh + leg.shin - 1.05;
        return { foot, i, urgent, lag: at.distanceTo(homes[i]), group: leg.group };
      }).filter(candidate => candidate.foot.t >= 1 && (candidate.urgent || candidate.lag > 1.48))
        .sort((a, b) => Number(b.urgent) - Number(a.urgent) || b.lag - a.lag);
      const group = available.some(entry => entry.group === this.tripod) ? this.tripod : 1 - this.tripod;
      let moved = 0;
      for (const { foot, i, urgent, group: footGroup } of available) {
        if (inFlight + moved >= swingLimit) break;
        if (!urgent && (inFlight || footGroup !== group)) continue;
        const target = find(i, lead) ?? find(i, zero);
        if (!target || !foot.planted.unsupported && Math.hypot(metersBetween(foot.planted.position, target.position), foot.planted.altitude - target.altitude) < 0.34 * size) continue;
        foot.from = foot.planted;
        foot.target = target;
        foot.t = 0;
        const sprint = this.model.articulate ? 1 - 0.26 * THREE.MathUtils.smoothstep(Math.abs(travel), 40, 55) : 1;
        foot.duration = (this.model.articulate ? urgent ? 0.105 : 0.14 : urgent ? 0.135 : 0.19) * size * sprint;
        moved++;
      }
      if (moved) this.tripod = 1 - group;
      this.retry = 0.04 * size;
    }
    if (motion.airborne) {
      this.origin = null;
      const up = new THREE.Vector3(0, 1, 0).applyEuler(hull.rotation);
      legData.forEach((leg, i) => {
        const foot = homeAt(leg);
        if (motion.jumpSpread === undefined) {
          foot.x *= 0.77;
          foot.y += 1.2;
        } else {
          foot.x += leg.side * 0.85 * motion.jumpSpread;
          foot.y += 1.05 * motion.jumpSpread;
          foot.z += Math.sign(leg.home.z) * 0.85 * motion.jumpSpread;
        }
        pose(i, foot.applyEuler(hull.rotation), up);
      });
    }
    let supportSide = 0, supports = 0;
    for (let i = 0; !wallGrip && !motion.airborne && i < this.feet.length; i++) {
      const foot = this.feet[i];
      const leg = legData[i];
      const normal = localNormal(foot.target.normal);
      const wasSwinging = foot.t < 1;
      foot.t = Math.min(1, foot.t + dt / foot.duration);
      if (foot.t >= 1) foot.planted = foot.target;
      const q = foot.t * foot.t * (3 - 2 * foot.t);
      const target = toLocal(foot.target.position, foot.target.altitude);
      const hip = hips[i];
      const folded = homeAt(leg);
      const searching = this.time * 10 + i * 1.3;
      folded.x *= 0.72 + Math.sin(searching) * 0.08;
      folded.y = 0.8 + 0.24 * Math.cos(searching);
      folded.z += Math.sin(searching * 0.8) * 0.62;
      folded.applyEuler(stanceRotation);
      const reached = !foot.target.unsupported && target.clone().addScaledVector(normal, 0.56).distanceTo(hip) < leg.thigh + leg.shin;
      if (!reached) {
        pose(i, folded, UP.clone().applyEuler(stanceRotation));
        continue;
      }
      const previous = toLocal(foot.from.position, foot.from.altitude);
      const wasReached = !foot.from.unsupported && previous.distanceTo(hip) < leg.thigh + leg.shin + 0.5;
      const point = (wasReached ? previous : folded).lerp(target, q);
      point.addScaledVector(normal, 0.93 * Math.sin(Math.PI * foot.t));
      pose(i, point, normal);
      if (foot.t >= 1) {
        if (wasSwinging || landed) footfall = Math.abs(foot.target.normal.y) < 0.5 ? 'wall' : 'ground';
        supportSide += target.x;
        supports++;
      }
    }
    const balance = supports ? supportSide / supports : 0;
    const shift = THREE.MathUtils.clamp(balance * 0.16, -0.52, 0.52);
    const lean = THREE.MathUtils.clamp(-balance * 0.065, -0.23, 0.23);
    const ease = 1 - Math.exp(-dt * 6);
    this.shift += (shift - this.shift) * ease;
    this.lean += (lean - this.lean) * ease;
    for (const gun of guns) {
      const d = aim && toLocal(aim.position, aim.altitude).applyMatrix4(spiderPartMatrix(gun.parent ?? hull, root).invert()).sub(gun.position);
      const yaw = d ? THREE.MathUtils.clamp(Math.atan2(d.x, d.z), -1.35, 1.35) : 0;
      const elevation = d ? THREE.MathUtils.clamp(Math.atan2(d.y, Math.hypot(d.x, d.z)), -1.25, 1.25) : 0;
      const blend = 1 - Math.exp(-dt * 14);
      gun.rotation.order = 'YXZ';
      gun.rotation.y += (yaw - gun.rotation.y) * blend;
      gun.rotation.x += (-elevation - gun.rotation.x) * blend;
    }
    return footfall;
  }
}
