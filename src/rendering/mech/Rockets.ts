import { intersectUfo, ufoHullDistance } from '@/game/events/Invasion';
import * as THREE from 'three';
import { offsetPosition, type Position } from '@/game/VehicleController';
import type { ShouldersPart } from '@/game/mech/MechSpec';
import { eastNorth } from '../vehicleLayer/geo.ts';
import type { Enu, WorldParticles } from '../effects/WorldParticles.ts';
import { walkerHitRay } from '@/game/WalkerHitbox';
import { cityHaze } from '../cityHaze.ts';

export type RocketWalker = {
  id: string;
  heading: number;
  pitch: number;
  roll?: number;
  trace?: (origin: Enu, direction: Enu, heading: number, min: number, max: number, padding: number) => number | null;
};

type ImpactNormal = [number, number, number];
export type RocketSurface = 'ground' | 'wall' | 'car' | 'air';

/** What a rocket needs to know about the world it flies through. */
export type RocketWorld = {
  ground: (point: Position, hint: number) => number | null;
  /** the first wall (or a train car) on a segment, if any */
  wall: (from: Position, fromAlt: number, to: Position, toAlt: number) => { point: Position; altitude: number; normal?: ImpactNormal } | null;
  /** cars a rocket bursts on when it touches one: where they stand (their ground) */
  cars: () => { position: Position; altitude: number; ufo?: boolean; radius?: number; walker?: RocketWalker }[];
  /** it went off here; `on`: what it hit; `from`: where it flew in from (the frame before) */
  explode: (point: Position, altitude: number, on: RocketSurface, warhead: ShouldersPart, from: { position: Position; altitude: number }, normal?: ImpactNormal) => void;
};

type Vec = { e: number; n: number; u: number };

type Rocket = {
  /** the launch point: the flight is laid out in metres from it */
  origin: Position;
  originAlt: number;
  /** the climb: a cubic curve from the tube (0) over c1, c2 to the top of the arc */
  c1: Vec; c2: Vec; apex: Vec;
  climb: number;
  /** then a straight dive from the apex down `dive` (unit) for `reach` metres, onto the target */
  dive: Vec;
  reach: number;
  /** how far down the dive (m) and how fast (m/s) */
  along: number;
  speed: number;
  topSpeed: number;
  /** `wall`: the sight was on a façade — arriving there is hitting it */
  target: { position: Position; altitude: number; wall?: boolean };
  warhead: ShouldersPart;
  born: number;
  /** where it was last frame (for the trail, the nose, the hit test) */
  position: Position;
  altitude: number;
  mesh: THREE.Group;
  exhaust?: THREE.Mesh;
  fireball?: boolean;
  /** a fireball's radius (m): what it touches, it bursts on */
  radius?: number;
  /** a lobbed fireball: thrown up at `v` (m/s) and falling at `g` (m/s²) onto the sight, instead of the climb and dive */
  lob?: { v: Vec; g: number };
};
/** A lobbed fireball leaves the jaws this steeply (rad above the horizontal): up like a mortar's shell, then down onto the sight. */
const LOB_ANGLE = 1.0;

/**
 * The flight, laid out at launch: straight up out of the tube, a smooth fast arc over the
 * top (it slows into it, the nose tipping over toward the target), then from the apex a
 * straight dive onto the point the sight was on, gaining DIVE_BOOST m/s² to TOP_SPEED.
 */
const DIVE_START = 12;
const TOP_SPEED = 120;
const DIVE_BOOST = 170;
const LIFE_MS = 8000;
/** it never arms in the tube: no hits for the first moment */
const ARM_MS = 120;
/** it bursts on touching a car (m round it) */
const CAR_RADIUS = 2.1;

const bezier = (a: Vec, b: Vec, c: Vec, d: Vec, t: number): Vec => {
  const s = 1 - t, k0 = s * s * s, k1 = 3 * s * s * t, k2 = 3 * s * t * t, k3 = t * t * t;
  return { e: a.e * k0 + b.e * k1 + c.e * k2 + d.e * k3, n: a.n * k0 + b.n * k1 + c.n * k2 + d.n * k3, u: a.u * k0 + b.u * k1 + c.u * k2 + d.u * k3 };
};

function rocketMesh() {
  const group = new THREE.Group();
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.85, 8), cityHaze(new THREE.MeshPhongMaterial({ color: '#c9c6bc', flatShading: true })));
  body.rotation.x = Math.PI / 2;
  group.add(body);
  const nose = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.26, 8), cityHaze(new THREE.MeshPhongMaterial({ color: '#e2261b', emissive: '#5a0a04', shininess: 90, flatShading: true })));
  nose.rotation.x = Math.PI / 2;
  nose.position.z = 0.55;
  group.add(nose);
  const fin = cityHaze(new THREE.MeshPhongMaterial({ color: '#2a2c2e', flatShading: true }));
  for (let i = 0; i < 4; i++) {
    const f = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.26, 0.22), fin);
    f.position.z = -0.32;
    f.rotation.z = (i * Math.PI) / 2;
    f.position.x = Math.sin((i * Math.PI) / 2) * 0.1;
    f.position.y = Math.cos((i * Math.PI) / 2) * 0.1;
    group.add(f);
  }
  const glow = new THREE.Mesh(new THREE.SphereGeometry(0.16, 8, 6), new THREE.MeshBasicMaterial({ color: '#ffb347', transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false }));
  glow.position.z = -0.5;
  glow.scale.set(1, 1, 2.2);
  group.add(glow);
  group.traverse((child) => { child.frustumCulled = false; });
  group.visible = false;
  return group;
}

function aircraftExhaust() {
  const geometry = new THREE.CylinderGeometry(0.13, 0.62, 14, 10, 6, true).rotateX(Math.PI / 2).translate(0, 0, -7.55);
  const uv = geometry.getAttribute('uv');
  const colors = new Float32Array(uv.count * 3);
  for (let i = 0; i < uv.count; i++) {
    const v = uv.getY(i);
    const glow = v * v;
    colors.set([glow, glow * (0.36 + v * 0.44), glow * v * 0.44], i * 3);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const stream = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({
    vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, depthWrite: false,
  }));
  stream.name = 'aircraft-rocket-exhaust';
  stream.frustumCulled = false;
  return stream;
}

export const FIREBALL_RADIUS = 0.48;

/** A fireball's own shape, one unit of scale: a hot core in a glow (children 0 and 1). */
export function fireballMesh() {
  const group = new THREE.Group();
  const sphere = new THREE.SphereGeometry(1, 14, 10);
  const core = new THREE.Mesh(sphere, new THREE.MeshBasicMaterial({ color: new THREE.Color(3.0, 1.14, 0.17) }));
  const glow = new THREE.Mesh(sphere.clone(), new THREE.MeshBasicMaterial({
    color: '#ff600e', opacity: 0.44, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
  }));
  core.scale.setScalar(FIREBALL_RADIUS);
  glow.scale.setScalar(0.73);
  group.add(core, glow);
  return group;
}

/** One of each shape rockets draw (body, exhaust, fireball), only for compiling their shaders ahead. */
export function rocketWarmMeshes() {
  const group = new THREE.Group();
  group.add(rocketMesh(), aircraftExhaust(), fireballMesh());
  return group;
}

/** The mech's rockets in flight. */
export class Rockets {
  private flying: Rocket[] = [];
  /** frames flown, to share the smoke out (each rocket puffs every other frame) */
  private frame = 0;
  private pool: THREE.Group[] = [];
  private firePool: THREE.Group[] = [];
  private scene: THREE.Scene;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
  }

  get count() { return this.flying.length; }

  /**
   * Fire one from `from` (alt in metres) at `target`, out of a tube looking along `dir`;
   * `fan` (−1…1) sets it off to one side so a salvo spreads in the air and meets at the target.
   */
  launch(from: Position, altitude: number, dir: Enu, target: { position: Position; altitude: number; wall?: boolean }, now: number, warhead: ShouldersPart, fan = 0, fromAircraft = false) {
    const mesh = this.pool.pop() ?? rocketMesh();
    if (!mesh.parent) this.scene.add(mesh);
    mesh.visible = true;
    // twice the size they were, the aircraft's half as much again
    mesh.scale.setScalar(fromAircraft ? 3 : 2);
    let exhaust = mesh.getObjectByName('aircraft-rocket-exhaust') as THREE.Mesh | undefined;
    if (fromAircraft && !exhaust) {
      exhaust = aircraftExhaust();
      mesh.add(exhaust);
    }
    if (exhaust) {
      exhaust.visible = fromAircraft;
      exhaust.scale.z = 0.04;
    }
    const to = eastNorth(from, target.position);
    const goal: Vec = { e: to.east, n: to.north, u: target.altitude - altitude };
    const flat = Math.hypot(goal.e, goal.n);
    const fe = flat > 1 ? goal.e / flat : dir.e, fn = flat > 1 ? goal.n / flat : dir.n;
    // a low arc, higher the further it goes; at a wall nearly flat, so it strikes the face
    // (diving from high above it came down on the roof edge, or past the wall)
    const rise = fromAircraft ? 3 : target.wall ? Math.min(8, 2.5 + flat * 0.04) : Math.min(18, 4 + flat * 0.07);
    // the jet's salvo fans out wide off the wings before it closes on the target
    const aside = fan * (fromAircraft ? Math.min(16, 6 + flat * 0.05) : Math.min(5, 1.5 + flat * 0.04));
    const fraction = fromAircraft ? Math.min(0.2, 42 / Math.max(1, flat)) : 0.2;
    const apex: Vec = { e: fe * flat * fraction + fn * aside, n: fn * flat * fraction - fe * aside,
      u: (fromAircraft ? goal.u * fraction : Math.max(0, goal.u)) + rise };
    const toGoal = { e: goal.e - apex.e, n: goal.n - apex.n, u: goal.u - apex.u };
    const reach = Math.hypot(toGoal.e, toGoal.n, toGoal.u) || 1;
    const dive: Vec = { e: toGoal.e / reach, n: toGoal.n / reach, u: toGoal.u / reach };
    // out of the tube nearly straight up; into the apex already pointing down the dive
    const eject = fromAircraft ? Math.min(14, Math.hypot(apex.e, apex.n, apex.u) * 0.37) : 1.5;
    const spread = fromAircraft ? 0.7 : 0.3;
    const c1: Vec = { e: dir.e * eject + fn * aside * spread, n: dir.n * eject - fe * aside * spread, u: fromAircraft ? dir.u * eject : rise * 0.85 };
    const c2: Vec = { e: apex.e - dive.e * rise * 0.45, n: apex.n - dive.n * rise * 0.45, u: apex.u - dive.u * rise * 0.45 };
    this.flying.push({
      origin: [...from] as Position, originAlt: altitude,
      c1, c2, apex, climb: fromAircraft ? 0.20 : 0.55 + rise / 70, dive, reach, along: 0,
      speed: fromAircraft ? 185 : DIVE_START, topSpeed: fromAircraft ? 265 : TOP_SPEED,
      target: { position: [...target.position] as Position, altitude: target.altitude, wall: target.wall },
      born: now, position: [...from] as Position, altitude, mesh, warhead, exhaust: fromAircraft ? exhaust : undefined,
    });
  }

  launchFireball(from: Position, altitude: number, direction: Enu, now: number, warhead: ShouldersPart,
    { scale = 1, range = 145, speed = 95 }: { scale?: number; range?: number; speed?: number } = {}) {
    const mesh = this.firePool.pop() ?? fireballMesh();
    if (!mesh.parent) this.scene.add(mesh);
    mesh.visible = false;
    mesh.scale.setScalar(scale);
    const end = offsetPosition(from, direction.e * range, direction.n * range);
    const zero = { e: 0, n: 0, u: 0 };
    this.flying.push({
      fireball: true, origin: from, originAlt: altitude, c1: zero, c2: zero, apex: zero, climb: 0,
      dive: direction, reach: range, along: 0, speed, topSpeed: speed,
      target: { position: end, altitude: altitude + direction.u * range }, warhead, born: now,
      position: from, altitude, mesh, radius: FIREBALL_RADIUS * scale,
    });
  }

/**
   * A fireball spat up and over onto `goal`: steeply up out of the jaws, over the top of a high
   * parabola and down onto the sight. It lands where the sight was unless it meets something first.
   */
  lobFireball(from: Position, altitude: number, goal: { position: Position; altitude: number }, now: number, warhead: ShouldersPart,
    { scale = 1 }: { scale?: number } = {}) {
    const mesh = this.firePool.pop() ?? fireballMesh();
    if (!mesh.parent) this.scene.add(mesh);
    mesh.visible = false;
    mesh.scale.setScalar(scale);
    const to = eastNorth(from, goal.position);
    const rise = goal.altitude - altitude;
    const flat = Math.hypot(to.east, to.north);
    const time = Math.max(0.75, Math.min(2.1, flat / 90 + 0.35));
    // the fall that, in that time, makes it leave at LOB_ANGLE and still come down on the sight
    const g = Math.max(20, 2 * (Math.tan(LOB_ANGLE) * Math.max(flat, 25) - rise) / (time * time));
    const v = { e: to.east / time, n: to.north / time, u: (rise + g * time * time / 2) / time };
    const zero = { e: 0, n: 0, u: 0 };
    const speed = Math.hypot(v.e, v.n, v.u);
    this.flying.push({
      fireball: true, origin: from, originAlt: altitude, c1: zero, c2: zero, apex: zero, climb: 0,
      dive: { e: v.e / speed, n: v.n / speed, u: v.u / speed }, reach: Infinity, along: 0, speed, topSpeed: speed,
      target: { position: goal.position, altitude: goal.altitude }, warhead, born: now,
      position: from, altitude, mesh, radius: FIREBALL_RADIUS * scale, lob: { v, g },
    });
  }

  /** Fly them all a frame, each down the path laid out when it left the tube. */
  update(dt: number, now: number, here: Position, heading: number, carAlt: number, world: RocketWorld, fx: WorldParticles) {
    if (!this.flying.length) return;
    this.frame++;
    const sin = Math.sin(heading), cos = Math.cos(heading);
    const cars = world.cars();
    const zero: Vec = { e: 0, n: 0, u: 0 };
    for (let i = this.flying.length - 1; i >= 0; i--) {
      const r = this.flying[i];
      const age = (now - r.born) / 1000;
      // up the arc fast, easing into its top; then down the straight dive, faster and faster
      let at: Vec;
      let arrived = false;
      if (r.lob) {
        const { v, g } = r.lob;
        at = { e: v.e * age, n: v.n * age, u: v.u * age - g * age * age / 2 };
      } else if (age < r.climb) {
        const s = age / r.climb;
        // fast off the tube, a quarter of that pace over the top: no stall, no jolt into the dive
        at = bezier(zero, r.c1, r.c2, r.apex, s * (1.6 - 0.6 * s));
      } else {
        r.speed = Math.min(r.topSpeed, r.speed + DIVE_BOOST * dt);
        r.along = Math.min(r.reach, r.along + r.speed * dt);
        arrived = r.along >= r.reach - 1e-3;
        at = { e: r.apex.e + r.dive.e * r.along, n: r.apex.n + r.dive.n * r.along, u: r.apex.u + r.dive.u * r.along };
      }
      const from = r.position, fromAlt = r.altitude;
      const next = offsetPosition(r.origin, at.e, at.n) as Position;
      const nextAlt = r.originAlt + at.u;
      const step = eastNorth(from, next);
      const move = { e: step.east, n: step.north, u: nextAlt - fromAlt };
      const moved = Math.hypot(move.e, move.n, move.u);
      const dir = moved > 1e-4 ? { e: move.e / moved, n: move.n / moved, u: move.u / moved } : r.dive;
      // what it meets on the way: a wall, a car, the ground; else its target, or it runs out
      let burst: { at: Position; altitude: number; on: RocketSurface; normal?: ImpactNormal } | null = null;
      const armed = r.fireball || now - r.born > ARM_MS;
      const wall = armed && moved > 0.01 ? world.wall(from, fromAlt, next, nextAlt) : null;
      let closest = moved;
      if (wall) {
        burst = { at: wall.point, altitude: wall.altitude, on: 'wall', normal: wall.normal };
        const w = eastNorth(from, wall.point);
        closest = Math.min(moved, Math.hypot(w.east, w.north, wall.altitude - fromAlt));
      }
      if (armed) {
        const ground = world.ground(next, nextAlt);
        if (ground != null && nextAlt <= ground) {
          const previousGround = world.ground(from, fromAlt);
          const above = previousGround == null ? 0 : Math.max(0, fromAlt - previousGround);
          const t = above > 0 ? above / (above + ground - nextAlt) : 1;
          if (!burst || moved * t < closest) {
            const point = offsetPosition(from, move.e * t, move.n * t);
            const altitude = fromAlt + move.u * t;
            burst = { at: point, altitude: world.ground(point, altitude) ?? ground, on: 'ground' };
            closest = moved * t;
          }
        }
        for (const car of cars) {
          const off = eastNorth(from, car.position);
          if ((car.walker || car.ufo) && moved > 0.001) {
            const origin = { e: -off.east, n: -off.north, u: fromAlt - car.altitude };
            const padding = r.fireball ? r.radius ?? FIREBALL_RADIUS : 0;
            const walker = car.walker;
            const hit = car.ufo ? ufoHullDistance(origin.e, origin.n, origin.u) === 0 ? 0
              : intersectUfo(origin, dir, zero, padding)
              : walker?.trace ? walker.trace(origin, dir, walker.heading, 0, closest, padding)
                : walker ? walkerHitRay(walker.id, origin, dir, walker.heading, walker.pitch, 0, closest, padding, walker.roll) : null;
            if (hit != null && hit <= closest && (!burst || hit < closest)) {
              burst = { at: offsetPosition(from, dir.e * hit, dir.n * hit), altitude: fromAlt + dir.u * hit, on: 'car' };
              closest = hit;
            }
            continue;
          }
          const centerAlt = car.altitude + (car.ufo || car.radius != null ? 0 : 1);
          const t = r.fireball && moved > 0.001
            ? THREE.MathUtils.clamp((dir.e * off.east + dir.n * off.north + dir.u * (centerAlt - fromAlt)) / moved, 0, 1) : 1;
          const he = off.east - move.e * t, hn = off.north - move.n * t;
          const hitAlt = fromAlt + move.u * t;
          const hit = car.ufo ? ufoHullDistance(he, hn, hitAlt - car.altitude) <= 0
            : car.radius != null ? Math.hypot(he, hn, hitAlt - car.altitude) <= car.radius
            : Math.hypot(he, hn) < CAR_RADIUS + (r.radius ?? 0) * 0.6 && hitAlt > car.altitude - 0.3 - (r.radius ?? 0) && hitAlt < car.altitude + 2.4 + (r.radius ?? 0);
          if (hit && (!burst || moved * t < closest)) {
            burst = { at: t === 1 ? next : offsetPosition(from, move.e * t, move.n * t), altitude: hitAlt, on: 'car' };
            closest = moved * t;
          }
        }
      }
      if (!burst && arrived) {
        const ground = world.ground(r.target.position, r.target.altitude);
        if (r.fireball) {
          r.mesh.visible = false;
          this.firePool.push(r.mesh);
          this.flying.splice(i, 1);
          continue;
        }
        burst = { at: r.target.position, altitude: r.target.altitude, on: r.target.wall ? 'wall' : ground != null && Math.abs(ground - r.target.altitude) < 0.6 ? 'ground' : 'air' };
      }
      if (!burst && now - r.born > LIFE_MS) burst = { at: next, altitude: nextAlt, on: 'air' };
      if (burst) {
        world.explode(burst.at, burst.altitude, burst.on, r.warhead, { position: from, altitude: fromAlt }, burst.normal);
        r.mesh.visible = false;
        (r.fireball ? this.firePool : this.pool).push(r.mesh);
        this.flying.splice(i, 1);
        continue;
      }
      r.position = next;
      r.altitude = nextAlt;
      // the trail: from the tail, every frame
      const o = eastNorth(here, r.position);
      const tailBack = r.exhaust ? 1 : 0.5;
      const tail: Enu = { e: o.east - dir.e * tailBack, n: o.north - dir.n * tailBack, u: r.altitude - carAlt - dir.u * tailBack };
      if (r.exhaust) r.exhaust.scale.z = Math.max(0.04, Math.min(1, age * 6));
      fx.altitude = carAlt;
      if ((r.radius ?? 0) > 2) {
        // a dragon's fireball: a trail of flame as thick as it is
        // (no longer than a hundred metres: a grown one's would hang in the air for seconds and fill the particle pool)
        const back = Math.min(r.radius! * 4.5, 100);
        const center: Enu = { e: o.east, n: o.north, u: r.altitude - carAlt };
        fx.flameJet(here, center, { e: center.e - dir.e * back, n: center.n - dir.n * back, u: center.u - dir.u * back },
          now, dt, 40, 0.6, r.radius! * 0.55);
      } else if (r.exhaust && age < 1.1) {
        // off the jet: a thick white smoke tail for the first second, left hanging where it lit
        fx.rocketTrail(here, tail, dir, now, true, 1 - age / 1.1);
      } else fx.rocketTrail(here, tail, dir, now, !r.fireball && (this.frame + i) % 2 === 0);
      // its model in the layer's frame, nose along the flight
      r.mesh.visible = true;
      r.mesh.position.set(o.north * sin - o.east * cos, r.altitude - carAlt, o.north * cos + o.east * sin);
      const local = new THREE.Vector3(dir.n * sin - dir.e * cos, dir.u, dir.n * cos + dir.e * sin);
      r.mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), local.normalize());
    }
  }

  dispose() {
    for (const r of this.flying) (r.fireball ? this.firePool : this.pool).push(r.mesh);
    this.flying = [];
    for (const mesh of [...this.pool, ...this.firePool]) {
      this.scene.remove(mesh);
      mesh.traverse((child) => {
        if (!(child instanceof THREE.Mesh)) return;
        child.geometry.dispose();
        (child.material as THREE.Material).dispose();
      });
    }
    this.pool = [];
    this.firePool = [];
  }
}
