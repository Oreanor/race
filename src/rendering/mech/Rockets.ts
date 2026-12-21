import { intersectUfo, ufoHullDistance } from '@/game/events/Invasion';
import * as THREE from 'three';
import { fireBall } from '../effects/fireFx.ts';
import { flicker as fireFlicker, glowLights } from '../effects/glowLights.ts';
import { JUDGMENT_DAY } from '../../world3d/map/judgmentDay.ts';
import { kmhToMs } from '@/game/units';
import { offsetPosition, type Position } from '@/game/VehicleController';
import { HUNTER_ROCKETS, type ShouldersPart } from '@/game/mech/MechSpec';
import { eastNorth } from '../vehicleLayer/geo.ts';
import type { Enu, WorldParticles } from '../effects/WorldParticles.ts';
import { walkerHitRay } from '@/game/WalkerHitbox';
import { buildFighterRocket, buildMechRocket, FIGHTER_ROCKET_TAIL, MECH_ROCKET_TAIL, type MechRocketPaint } from '../vehicleLayer/fighterRocketModel.ts';

export type RocketWalker = {
  id: string;
  heading: number;
  pitch: number;
  roll?: number;
  trace?: (origin: Enu, direction: Enu, heading: number, min: number, max: number, padding: number) => number | null;
};

type ImpactNormal = [number, number, number];
export type RocketSurface = 'ground' | 'wall' | 'car' | 'air';
/** How far the struck body moved after contact, up to the end of this tick. */
export type RocketContact = { body: object; e: number; n: number; u: number };

/** What a rocket needs to know about the world it flies through. */
export type RocketWorld = {
  ground: (point: Position, hint: number) => number | null;
  /** the first wall (or a train car) on a segment, if any */
  wall: (from: Position, fromAlt: number, to: Position, toAlt: number) => { point: Position; altitude: number; normal?: ImpactNormal } | null;
  /** cars a rocket bursts on when it touches one: where they stand (their ground) */
  cars: () => { body?: object; position: Position; altitude: number; ufo?: boolean; radius?: number; walker?: RocketWalker; dodging?: boolean }[];
  /** it went off here; `on`: what it hit; `from`: where it flew in from (the frame before) */
  explode: (point: Position, altitude: number, on: RocketSurface, warhead: ShouldersPart, from: { position: Position; altitude: number; contact?: RocketContact }, normal?: ImpactNormal) => void;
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
  /** One smooth curve from the launcher to the target (T-rex and Hunter). */
  glide?: Glide;
  /** its paint, so it goes back to the right pool */
  paint?: MechRocketPaint;
  /** `wall`: the sight was on a façade — arriving there is hitting it */
  target: { position: Position; altitude: number; wall?: boolean };
  warhead: ShouldersPart;
  born: number;
  /** where it was last frame (for the trail, the nose, the hit test) */
  position: Position;
  altitude: number;
  mesh: THREE.Group;
  exhaust?: THREE.Object3D;
  /** off a jet's pylon (its own model, flame and smoke), not out of a walker's tube */
  aircraft?: boolean;
  smokeOffset?: number;
  launchDirection?: Enu;
  launchBank?: number;
  fireball?: boolean;
  /** a round fireball (the worm's): a ball of churning fire, no flame streaming back behind it */
  round?: boolean;
  /** a fireball's radius (m): what it touches, it bursts on */
  radius?: number;
  /** a lobbed fireball: thrown up at `v` (m/s) and falling at `g` (m/s²) onto the sight, instead of the climb and dive */
  lob?: { v: Vec; g: number };
  /** locked on: where the target is now (null once it is gone); the dive turns after it every frame */
  homing?: () => { position: Position; altitude: number } | null;
  /** a jet rocket's own size (1 when unset) */
  scale?: number;
  /** slid out of the launcher before it lights (its age is below 0 till then) */
  pop?: LaunchPop;
  /** a homing rocket's place down the dive (m from the launch point) */
  cur?: Vec;
  /** straight at the target from where it lit, its nose along `dir` (see LaunchShape); `cur` m from the origin */
  chase?: { dir: Vec; cur: Vec; boost: number };
};
/**
 * A launcher's own flight, in place of the jet's arc and dive (the Batmobile's): no arc, straight from where it lights
 * at the target, from `start` m/s gaining `boost` m/s² to `top`, turning after a moving one.
 */
export type LaunchShape = { start: number; top: number; boost: number; pop?: LaunchPop; /** a jet rocket at this size (its flame and smoke too) */ scale?: number };
/** a chasing rocket's turn after its target (rad/s), and how much faster it may turn each second it flies */
const CHASE_TURN = 2.5, CHASE_TURN_GAIN = 6;
/**
 * Before it lights: slid out `offset` m (ENU) off the launcher over `seconds`, easing into its place, nose along the
 * tube, no flame, no hits, carried along at the launcher's `carry` m/s so it keeps beside it; it lights there.
 */
export type LaunchPop = { offset: Vec; seconds: number; carry: Vec };
/** A lobbed fireball leaves the jaws this steeply (rad above the horizontal, about 20°): a low, flat arc down onto the sight. */
const LOB_ANGLE = 0.35;

/**
 * The flight, laid out at launch: straight up out of the tube, a smooth fast arc over the
 * top (it slows into it, the nose tipping over toward the target), then from the apex a
 * straight dive onto the point the sight was on, gaining DIVE_BOOST m/s² to TOP_SPEED.
 */
const DIVE_START = 12;
const TOP_SPEED = 120;
/** a jet's rocket: these speeds (m/s) hold for a carrier up to AIRCRAFT_CARRIER, a faster one adds the difference.
 * 900 km/h on top of the old cruise, so a rocket does not fall behind the jet that fired it. */
const AIRCRAFT_START = 185 + kmhToMs(900), AIRCRAFT_TOP = 265 + kmhToMs(900), AIRCRAFT_CARRIER = 172, AIRCRAFT_CLIMB = 0.2;
const DIVE_BOOST = 170;
const LIFE_MS = 8000;
/** it never arms in the tube: no hits for the first moment */
const ARM_MS = 120;
/** it bursts on touching a car (m round it) */
const CAR_RADIUS = 2.1;

/** First entry into the car's vertical cylinder, or the aircraft's sphere. */
function bodyEntry(move: Vec, east: number, north: number, up: number, sphere: number | undefined, padding: number) {
  const spherical = sphere != null;
  const radius = spherical ? sphere + padding : CAR_RADIUS + padding * 0.6;
  let enter = 0, exit = 1;
  if (!spherical) {
    const bottom = up - 0.3 - padding, top = up + 2.4 + padding;
    if (Math.abs(move.u) < 1e-8) {
      if (bottom > 0 || top < 0) return null;
    } else {
      enter = Math.max(0, (move.u > 0 ? bottom : top) / move.u);
      exit = Math.min(1, (move.u > 0 ? top : bottom) / move.u);
      if (enter > exit) return null;
    }
  }
  const a = move.e ** 2 + move.n ** 2 + (spherical ? move.u ** 2 : 0);
  const c = east ** 2 + north ** 2 + (spherical ? up ** 2 : 0) - radius ** 2;
  if (a < 1e-12) return c <= 0 ? enter : null;
  const b = move.e * east + move.n * north + (spherical ? move.u * up : 0);
  const disc = b * b - a * c;
  if (disc < -1e-8 * a) return null;
  const root = Math.sqrt(Math.max(0, disc));
  enter = Math.max(enter, (b - root) / a);
  return enter <= Math.min(exit, (b + root) / a) ? enter : null;
}

/** Find a bracket before refining. Interpolating ground heights across a ledge
 * used to put the impact on the flat road metres in front of it. */
function groundEntry(world: RocketWorld, from: Position, altitude: number, move: Vec, end: Position, limit: number) {
  const steps = Math.max(1, Math.min(32, Math.ceil(Math.hypot(move.e, move.n) * limit / 2.5)));
  for (let i = 1; i <= steps; i++) {
    let high = i / steps * limit;
    let point = high === 1 ? end : offsetPosition(from, high * move.e, high * move.n);
    const y = altitude + move.u * high;
    let ground = world.ground(point, y);
    if (ground == null || y > ground) continue;
    let low = (i - 1) / steps * limit;
    for (let n = 0; n < 8; n++) {
      const t = (low + high) / 2;
      const at = offsetPosition(from, move.e * t, move.n * t), alt = altitude + move.u * t;
      const h = world.ground(at, alt);
      if (h == null || alt > h) low = t;
      else { high = t; point = at; ground = h; }
    }
    return { point, altitude: ground, t: high };
  }
  return null;
}

const zeroVec: Vec = { e: 0, n: 0, u: 0 };

const bezier = (a: Vec, b: Vec, c: Vec, d: Vec, t: number, out: Vec = { e: 0, n: 0, u: 0 }): Vec => {
  const s = 1 - t, k0 = s * s * s, k1 = 3 * s * s * t, k2 = 3 * s * t * t, k3 = t * t * t;
  out.e = a.e * k0 + b.e * k1 + c.e * k2 + d.e * k3;
  out.n = a.n * k0 + b.n * k1 + c.n * k2 + d.n * k3;
  out.u = a.u * k0 + b.u * k1 + c.u * k2 + d.u * k3;
  return out;
};

/**
 * A big walker's rocket (the T-rex's) flies one smooth curve: out of the tube straight at GLIDE_START m/s, turning onto
 * the target from the first metre, not sharply, over the top of an arc and down into it, gaining GLIDE_BOOST m/s² to
 * GLIDE_TOP. Locked on, the curve is laid anew from where it is, along where it is going, as the target moves.
 */
type Glide = { p: [Vec, Vec, Vec, Vec]; lengths: number[]; s: number; goal: Vec };
const GLIDE_START = 55;
const GLIDE_TOP = 260;
const GLIDE_BOOST = 260;
const GLIDE_SAMPLES = 32;

/** Leave along the pylon, then bend all the way to the sight. Keep the salvo's
 * lateral spread on the second control point so it cannot kick the nose aside. */
function hunterCurve(dir: Vec, goal: Vec, fan: number, wall: boolean): Glide {
  const reach = Math.hypot(goal.e, goal.n, goal.u);
  const out = Math.min(95, reach * 0.34);
  const side = fan * Math.min(9, reach * 0.07);
  const rise = Math.min(wall ? 3 : 24, reach * (wall ? 0.03 : 0.14));
  const p: Glide['p'] = [
    zeroVec,
    { e: dir.e * out, n: dir.n * out, u: dir.u * out },
    { e: goal.e * 0.66 + dir.n * side, n: goal.n * 0.66 - dir.e * side, u: goal.u * 0.66 + rise },
    { ...goal },
  ];
  return { p, lengths: glideLengths(p), s: 0, goal };
}

/**
 * The curve (m, from the launch point) from `from` setting off along `heading` to `goal`, bowed out by `aside`.
 * It keeps high till it is over the target, clear of the T-rex's own head (its pods
 * sit on its shoulders, 55 m up, under it), then comes down steeply into it; at a wall it comes in flatter, at the face.
 */
export function glideCurve(from: Vec, heading: Vec, goal: Vec, aside: Vec, wall = false): Glide {
  const d = { e: goal.e - from.e, n: goal.n - from.n, u: goal.u - from.u };
  const reach = Math.hypot(d.e, d.n, d.u) || 1, flat = Math.hypot(d.e, d.n) || 1;
  // along the tube (tipped a little up) half the way, so it leaves straight and bends gently onto the target
  const tip = 0.3, k = Math.hypot(heading.e, heading.n, heading.u + tip) || 1;
  const out = THREE.MathUtils.clamp(reach * 0.5, 45, 90);
  const along = { e: heading.e / k * out, n: heading.n / k * out, u: (heading.u + tip) / k * out };
  // and into it off the top of the arc, from above and this side of it
  const back = THREE.MathUtils.clamp(flat * (wall ? 0.3 : 0.1), 3, 50);
  const over = wall ? 0 : THREE.MathUtils.clamp(reach * 0.3, 5, 60);
  const top = wall ? 12 : 25;
  const p: Glide['p'] = [
    { ...from },
    { e: from.e + along.e + aside.e, n: from.n + along.n + aside.n, u: from.u + along.u + aside.u },
    { e: goal.e - d.e / flat * back + aside.e * 0.4, n: goal.n - d.n / flat * back + aside.n * 0.4, u: Math.max(goal.u + over, top) },
    { ...goal },
  ];
  return { p, lengths: glideLengths(p), s: 0, goal: { ...goal } };
}

/** Cumulative metres. Reuse the rocket's table as its target moves. */
function glideLengths(p: Glide['p'], lengths = new Array<number>(GLIDE_SAMPLES + 1)) {
  lengths[0] = 0;
  const q = { ...p[0] };
  for (let i = 1; i <= GLIDE_SAMPLES; i++) {
    const { e, n, u } = q;
    bezier(p[0], p[1], p[2], p[3], i / GLIDE_SAMPLES, q);
    lengths[i] = lengths[i - 1] + Math.hypot(q.e - e, q.n - n, q.u - u);
  }
  return lengths;
}

/** Where on its curve a gliding rocket is so many metres along it (the parameter, then the point). */
export function glideAt(g: Glide, s: number): { t: number; at: Vec } {
  const { lengths } = g;
  let i = 1;
  while (i < GLIDE_SAMPLES && lengths[i] < s) i++;
  const span = lengths[i] - lengths[i - 1];
  const t = (i - 1 + (span > 0 ? THREE.MathUtils.clamp((s - lengths[i - 1]) / span, 0, 1) : 1)) / GLIDE_SAMPLES;
  return { t, at: bezier(g.p[0], g.p[1], g.p[2], g.p[3], t) };
}

/** A walker's rocket (the mech's, the dino's): its own stout model and a smaller motor flame. */
function rocketMesh(paint: MechRocketPaint = 'ours') {
  const group = new THREE.Group();
  group.add(buildMechRocket(paint), motorFlame(MECH_FLAME));
  group.traverse((child) => { child.frustumCulled = false; });
  group.visible = false;
  return group;
}

/** the jets' rocket flames share one clock (set each update): their ripples and flicker run on it */
const plumeTime = { value: 0 };
/** full length of a jet rocket's flame (m), at exhaust scale.z 1 */
/** a motor flame's length (m, at exhaust scale.z 1), its width at the nozzle (m) and where the nozzle is */
type FlameSize = { length: number; nozzle: number; tail: number };
const JET_FLAME: FlameSize = { length: 4.2, nozzle: 0.13, tail: FIGHTER_ROCKET_TAIL };
const MECH_FLAME: FlameSize = { length: 2.5, nozzle: 0.09, tail: MECH_ROCKET_TAIL };

const PLUME_VERTEX = /* glsl */ `
  attribute float aAlong;
  varying float vAlong;
  varying float vFacing;
  void main() {
    vAlong = aAlong;
    vec4 view = modelViewMatrix * vec4(position, 1.0);
    // how squarely the surface faces the eye: the flame's edges thin out to nothing, so the
    // shell reads as a glowing volume, not a cone with a rim
    vec3 n = normalize(normalMatrix * normal);
    vFacing = abs(dot(n, normalize(-view.xyz)));
    gl_Position = projectionMatrix * view;
  }
`;
const PLUME_FRAGMENT = /* glsl */ `
  uniform float uTime;
  uniform float uCore;
  uniform float uSeed;
  varying float vAlong;
  varying float vFacing;
  void main() {
    float x = vAlong;
    // white-hot at the nozzle, through yellow to orange, a dull red at the tip
    vec3 hot = vec3(2.6, 2.3, 1.7), yellow = vec3(1.5, 0.8, 0.2), orange = vec3(1.15, 0.36, 0.06), red = vec3(0.5, 0.08, 0.015);
    vec3 c = x < 0.18 ? mix(hot, yellow, x / 0.18) : x < 0.5 ? mix(yellow, orange, (x - 0.18) / 0.32) : mix(orange, red, (x - 0.5) / 0.5);
    // shock diamonds in the first third: bright knots along the jet
    float diamonds = pow(max(0.0, cos(x * 52.0)), 6.0) * (1.0 - smoothstep(0.05, 0.38, x));
    // ripples running back down the flame, and a flicker of the whole
    float ripple = 0.78 + 0.22 * sin(x * 23.0 - uTime * 61.0 + uSeed * 7.0) * sin(x * 9.0 - uTime * 37.0 + uSeed * 3.0);
    float flicker = 0.88 + 0.12 * sin(uTime * 83.0 + uSeed * 11.0);
    float body = pow(vFacing, uCore > 0.5 ? 0.9 : 1.7) * (1.0 - smoothstep(0.55, 1.0, x)) * smoothstep(0.0, 0.04, x);
    float a = body * (ripple + diamonds * 1.8) * flicker * (uCore > 0.5 ? 0.9 : 0.42);
    gl_FragColor = linearToOutputTexel(vec4((uCore > 0.5 ? mix(hot, c, 0.35) : c) * a, 1.0));
  }
`;

/** a lathe shell along -z from the nozzle: radius r(x) at x = 0…1 of its length */
function plumeShell(length: number, radius: (x: number) => number, core: boolean, seed: number, clock: { value: number }) {
  const steps = 28;
  const profile = Array.from({ length: steps + 1 }, (_, i) => {
    const x = i / steps;
    return new THREE.Vector2(Math.max(0.002, radius(x)), -x * length);
  });
  const geometry = new THREE.LatheGeometry(profile, 14).rotateX(Math.PI / 2);
  const along = new Float32Array(geometry.getAttribute('position').count);
  const positions = geometry.getAttribute('position');
  for (let i = 0; i < along.length; i++) along[i] = -positions.getZ(i) / length;
  geometry.setAttribute('aAlong', new THREE.BufferAttribute(along, 1));
  const material = new THREE.ShaderMaterial({
    vertexShader: PLUME_VERTEX, fragmentShader: PLUME_FRAGMENT,
    uniforms: { uTime: clock, uCore: { value: core ? 1 : 0 }, uSeed: { value: seed } },
    transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  return mesh;
}

/**
 * A rocket's motor flame (scale.z 0…1 of its length): a narrow white-hot core in a tongue of
 * yellow to orange flame that swells just past the nozzle and draws out to a point, shock
 * diamonds near the nozzle, and a glow on the nozzle itself.
 */
function motorFlame({ length, nozzle, tail }: FlameSize, clock = plumeTime, seed = Math.random()) {
  const k = nozzle / 0.13;
  const group = new THREE.Group();
  const sheath = plumeShell(length, x => k * (0.13 + 0.12 * Math.sin(Math.min(1, x / 0.22) * Math.PI / 2) * (1 - x) ** 0.6 - 0.13 * x ** 1.4), false, seed, clock);
  const core = plumeShell(length * 0.3, x => k * 0.06 * (1 - x) ** 0.8, true, seed, clock);
  const glow = new THREE.Mesh(new THREE.SphereGeometry(0.15 * k, 12, 8), new THREE.MeshBasicMaterial({
    color: new THREE.Color(2.4, 1.15, 0.35), transparent: true, opacity: 0.4, blending: THREE.AdditiveBlending, depthWrite: false,
  }));
  glow.scale.set(1, 1, 0.7);
  glow.frustumCulled = false;
  group.add(sheath, core, glow);
  group.position.z = tail;
  group.scale.set(1, 1, 0.12);
  return group;
}

export function rocketFlame(aircraft: boolean, clock: { value: number }, seed: number) {
  return motorFlame(aircraft ? JET_FLAME : MECH_FLAME, clock, seed);
}

function aircraftRocket() {
  const group = new THREE.Group();
  group.add(buildFighterRocket(), motorFlame(JET_FLAME));
  return group;
}

export const FIREBALL_RADIUS = 0.48;

/** A fireball's own shape, one unit of scale: a hot core in a glow (children 0 and 1). */
export function fireballMesh() {
  const group = fireBall(FIREBALL_RADIUS);
  group.children[1].scale.setScalar(0.73);
  return group;
}

/** A round fireball, one unit of scale: a ball of fire churning as it flies, with no tail of flame behind it. */
export function roundFireballMesh() {
  return fireBall(FIREBALL_RADIUS, Math.random() * 10);
}

/** One of each shape rockets draw (body, exhaust, fireball), only for compiling their shaders ahead. */
export function rocketWarmMeshes() {
  const group = new THREE.Group();
  group.add(rocketMesh(), aircraftRocket(), fireballMesh(), roundFireballMesh());
  return group;
}

/** The mech's rockets in flight. */
export class Rockets {
  private flying: Rocket[] = [];
  private lastBodies = new WeakMap<object, { position: Position; altitude: number; frame: number }>();
  /** frames flown, to share the smoke out (each rocket puffs every other frame) */
  private frame = 0;
  /** walkers' rockets put by, by paint */
  private pools = new Map<MechRocketPaint, THREE.Group[]>();
  private aircraftPool: THREE.Group[] = [];
  private firePool: THREE.Group[] = [];
  private roundPool: THREE.Group[] = [];
  private scene: THREE.Scene;

  /** whose walkers' rockets these are: ours or the enemy's paint */
  private paint: MechRocketPaint;

  constructor(scene: THREE.Scene, paint: MechRocketPaint = 'ours') {
    this.scene = scene;
    this.paint = paint;
  }

  get count() { return this.flying.length; }

  /** Warn a walker shortly before impact, including rockets aimed at the ground beside it. */
  incoming(position: Position, altitude: number) {
    return this.flying.some(r => {
      if (r.fireball) return false;
      const d = eastNorth(position, r.position);
      if (Math.hypot(d.east, d.north, r.altitude - altitude) > 45) return false;
      const aim = eastNorth(position, r.target.position);
      return Math.hypot(aim.east, aim.north, r.target.altitude - altitude) <= r.warhead.blast + 5;
    });
  }

  private poolOf(paint: MechRocketPaint) {
    let pool = this.pools.get(paint);
    if (!pool) this.pools.set(paint, pool = []);
    return pool;
  }

  /**
   * Fire one from `from` (alt in metres) at `target`, out of a tube looking along `dir`;
   * `fan` (−1…1) sets it off to one side so a salvo spreads in the air and meets at the target.
   */
  launch(from: Position, altitude: number, dir: Enu, target: { position: Position; altitude: number; wall?: boolean }, now: number, warhead: ShouldersPart, fan = 0, fromAircraft = false, bank = 0,
    homing?: () => { position: Position; altitude: number } | null, carrierSpeed = 0, shape?: LaunchShape) {
    const carried = fromAircraft ? Math.max(0, carrierSpeed - AIRCRAFT_CARRIER) : 0;
    // (a walker's in the paint its tubes have: the T-rex's black)
    const paint = warhead.rocketPaint ?? this.paint;
    const mesh = fromAircraft ? this.aircraftPool.pop() ?? aircraftRocket() : this.poolOf(paint).pop() ?? rocketMesh(paint);
    if (!mesh.parent) this.scene.add(mesh);
    mesh.visible = true;
    // a walker's rocket at its own size (the pool's are shared, so set every time)
    // a jet's at the launcher's size (the Batmobile's smaller)
    // (a jet rocket off a launcher of its own size, the Hunter's pylons, by its warhead)
    mesh.scale.setScalar(fromAircraft ? shape?.scale ?? warhead.rocketScale ?? 1 : warhead.rocketScale ?? 1);
    const exhaust = mesh.children[1];
    if (exhaust) exhaust.scale.z = 0.12;
    // slid out first (the Batmobile's): the flight starts from where it lights
    const pop = shape?.pop;
    const launchFrom = from, launchAlt = altitude;
    if (pop) {
      from = offsetPosition(from, pop.offset.e + pop.carry.e * pop.seconds, pop.offset.n + pop.carry.n * pop.seconds) as Position;
      altitude += pop.offset.u + pop.carry.u * pop.seconds;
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
    const fraction = fromAircraft ? Math.min(0.2, (42 + carried * AIRCRAFT_CLIMB) / Math.max(1, flat)) : 0.2;
    const apex: Vec = { e: fe * flat * fraction + fn * aside, n: fn * flat * fraction - fe * aside,
      u: (fromAircraft ? goal.u * fraction : Math.max(0, goal.u)) + rise };
    const toGoal = { e: goal.e - apex.e, n: goal.n - apex.n, u: goal.u - apex.u };
    const reach = Math.hypot(toGoal.e, toGoal.n, toGoal.u) || 1;
    const dive: Vec = { e: toGoal.e / reach, n: toGoal.n / reach, u: toGoal.u / reach };
    // out of the tube nearly straight up; into the apex already pointing down the dive
    const eject = fromAircraft ? Math.min(14, Math.hypot(apex.e, apex.n, apex.u) * 0.37) : 1.5;
    const spread = fromAircraft ? 0 : 0.3;
    const c1: Vec = { e: dir.e * eject + fn * aside * spread, n: dir.n * eject - fe * aside * spread, u: fromAircraft ? dir.u * eject : rise * 0.85 };
    const c2: Vec = { e: apex.e - dive.e * rise * 0.45, n: apex.n - dive.n * rise * 0.45, u: apex.u - dive.u * rise * 0.45 };
    this.flying.push({
      origin: [...from] as Position, originAlt: altitude,
      c1, c2, apex, climb: fromAircraft ? AIRCRAFT_CLIMB : 0.55 + rise / 70, dive, reach, along: 0,
      speed: fromAircraft ? AIRCRAFT_START + carried : DIVE_START, topSpeed: fromAircraft ? AIRCRAFT_TOP + carried : TOP_SPEED,
      target: { position: [...target.position] as Position, altitude: target.altitude, wall: target.wall },
      born: now + (pop ? pop.seconds * 1000 : 0), position: [...launchFrom] as Position, altitude: launchAlt, pop, scale: fromAircraft ? shape?.scale ?? warhead.rocketScale : undefined, mesh, warhead, exhaust, aircraft: fromAircraft, launchDirection: fromAircraft ? dir : undefined, launchBank: bank, homing,
      paint: fromAircraft ? undefined : paint,
    });
    if (fromAircraft && warhead.id === HUNTER_ROCKETS.id) {
      const r = this.flying[this.flying.length - 1];
      r.glide = hunterCurve(dir, goal, fan, !!target.wall);
      r.speed = 155 + Math.max(0, carrierSpeed);
      r.climb = 0;
    } else if (shape) {
      // its own flight: nose on the target already as it slides out, straight at it once lit
      const r = this.flying[this.flying.length - 1];
      const k = Math.hypot(goal.e, goal.n, goal.u) || 1;
      const aim: Vec = k > 1 ? { e: goal.e / k, n: goal.n / k, u: goal.u / k } : { e: dir.e, n: dir.n, u: dir.u };
      r.chase = { dir: aim, cur: { e: 0, n: 0, u: 0 }, boost: shape.boost };
      r.launchDirection = aim;
      r.speed = shape.start;
      r.topSpeed = shape.top;
      r.climb = 0;
    }
    // a big walker's: one curve from the tube, the salvo spread to either side of it and meeting at the target
    if (!fromAircraft && (warhead.rocketScale ?? 1) > 1) {
      const r = this.flying[this.flying.length - 1];
      const spread = Math.cbrt(warhead.rocketScale ?? 1);
      r.glide = glideCurve(zeroVec, dir, goal, { e: fn * aside * spread, n: -fe * aside * spread, u: 0 }, target.wall);
      r.speed = GLIDE_START;
      r.topSpeed = GLIDE_TOP;
      r.launchDirection = dir;
      r.climb = 0;
    }
  }

  /** where a flown one's mesh is put by for the next */
  private poolFor(r: Rocket) {
    return r.round ? this.roundPool : r.fireball ? this.firePool : r.aircraft ? this.aircraftPool : this.poolOf(r.paint ?? this.paint);
  }

  /** A fireball's mesh: round (no tail) or streaming its flame back. */
  private fireMesh(round: boolean) {
    return round ? this.roundPool.pop() ?? roundFireballMesh() : this.firePool.pop() ?? fireballMesh();
  }

  launchFireball(from: Position, altitude: number, direction: Enu, now: number, warhead: ShouldersPart,
    { scale = 1, range = 145, speed = 95, round = false }: { scale?: number; range?: number; speed?: number; round?: boolean } = {}) {
    const mesh = this.fireMesh(round);
    if (!mesh.parent) this.scene.add(mesh);
    mesh.visible = false;
    mesh.scale.setScalar(scale);
    const end = offsetPosition(from, direction.e * range, direction.n * range);
    const zero = { e: 0, n: 0, u: 0 };
    this.flying.push({
      fireball: true, origin: from, originAlt: altitude, c1: zero, c2: zero, apex: zero, climb: 0,
      dive: direction, reach: range, along: 0, speed, topSpeed: speed,
      target: { position: end, altitude: altitude + direction.u * range }, warhead, born: now,
      position: from, altitude, mesh, radius: FIREBALL_RADIUS * scale, round,
    });
  }

/**
   * A fireball spat onto `goal`: out of the jaws a little upward, over a low flat arc and down
   * onto the sight. It lands where the sight was unless it meets something first.
   */
  lobFireball(from: Position, altitude: number, goal: { position: Position; altitude: number }, now: number, warhead: ShouldersPart,
    { scale = 1, round = false }: { scale?: number; round?: boolean } = {}) {
    const mesh = this.fireMesh(round);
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
      position: from, altitude, mesh, radius: FIREBALL_RADIUS * scale, lob: { v, g }, round,
    });
  }

  /** Fly them all a frame, each down the path laid out when it left the tube. */
  update(dt: number, now: number, here: Position, heading: number, carAlt: number, world: RocketWorld, fx: WorldParticles) {
    if (!this.flying.length) return;
    this.frame++;
    plumeTime.value = (now / 1000) % 1000;
    const sin = Math.sin(heading), cos = Math.cos(heading);
    const cars = world.cars();
    // Sample once for the volley. A new target, missed tick or teleport
    // must not sweep an imaginary path through the scene.
    const shifts = cars.map(car => {
      if (!car.body || car.walker || car.ufo || car.dodging) return;
      const last = this.lastBodies.get(car.body);
      let shift;
      if (last && last.frame === this.frame - 1 && dt > 0) {
        const { east: e, north: n } = eastNorth(last.position, car.position), u = car.altitude - last.altitude;
        const length2 = e * e + n * n + u * u;
        if (length2 > 1e-10 && length2 <= (2 + dt * 350) ** 2) shift = { e, n, u };
      }
      if (last) {
        last.position[0] = car.position[0]; last.position[1] = car.position[1];
        last.altitude = car.altitude; last.frame = this.frame;
      } else this.lastBodies.set(car.body, { position: [...car.position], altitude: car.altitude, frame: this.frame });
      return shift;
    });
    const zero: Vec = { e: 0, n: 0, u: 0 };
    const forward = new THREE.Vector3(0, 0, 1);
    const bank = new THREE.Quaternion();
    for (let i = this.flying.length - 1; i >= 0; i--) {
      const r = this.flying[i];
      const age = (now - r.born) / 1000;
      // up the arc fast, easing into its top; then down the straight dive, faster and faster
      let at: Vec;
      let arrived = false;
      const popping = r.pop != null && age < 0;
      if (popping) {
        // sliding out to its place beside the launcher, keeping up with it, easing in
        const { offset, seconds, carry } = r.pop!;
        const k = 1 - Math.min(1, -age / seconds), left = (1 - k) ** 3;
        at = { e: -offset.e * left + carry.e * age, n: -offset.n * left + carry.n * age, u: -offset.u * left + carry.u * age };
      } else if (r.chase) {
        const c = r.chase;
        if (r.homing) {
          const goal = r.homing();
          if (goal) r.target = { position: [...goal.position] as Position, altitude: goal.altitude };
        }
        const g = eastNorth(r.origin, r.target.position);
        const to: Vec = { e: g.east - c.cur.e, n: g.north - c.cur.n, u: r.target.altitude - r.originAlt - c.cur.u };
        const left = Math.hypot(to.e, to.n, to.u);
        r.speed = Math.min(r.topSpeed, r.speed + c.boost * dt);
        const stride = r.speed * dt;
        if (left > 1e-3) {
          // the nose turns onto where the target is now, no faster than it can (harder the longer it flies)
          const want = { e: to.e / left, n: to.n / left, u: to.u / left };
          const angle = Math.acos(THREE.MathUtils.clamp(c.dir.e * want.e + c.dir.n * want.n + c.dir.u * want.u, -1, 1));
          if (angle > 1e-4) {
            const t = Math.min(1, (CHASE_TURN + age * CHASE_TURN_GAIN) * dt / angle);
            const d = { e: c.dir.e + (want.e - c.dir.e) * t, n: c.dir.n + (want.n - c.dir.n) * t, u: c.dir.u + (want.u - c.dir.u) * t };
            const n = Math.hypot(d.e, d.n, d.u) || 1;
            c.dir = { e: d.e / n, n: d.n / n, u: d.u / n };
          }
        }
        arrived = left <= stride;
        at = arrived ? { e: c.cur.e + to.e, n: c.cur.n + to.n, u: c.cur.u + to.u }
          : { e: c.cur.e + c.dir.e * stride, n: c.cur.n + c.dir.n * stride, u: c.cur.u + c.dir.u * stride };
        c.cur = at;
      } else if (r.glide) {
        const g = r.glide;
        if (r.homing) {
          // locked on: the far end of its curve goes where the target has gone (a little each frame, so it bends, not jumps)
          const goal = r.homing();
          if (goal) r.target = { position: [...goal.position] as Position, altitude: goal.altitude };
          const o = eastNorth(r.origin, r.target.position);
          const shift: Vec = { e: o.east - g.goal.e, n: o.north - g.goal.n, u: r.target.altitude - r.originAlt - g.goal.u };
          if (Math.hypot(shift.e, shift.n, shift.u) > 0.05) {
            for (const p of [g.p[2], g.p[3], g.goal]) { p.e += shift.e; p.n += shift.n; p.u += shift.u; }
            glideLengths(g.p, g.lengths);
          }
        }
        // A player salvo can be launched and drawn during the same frame.
        const step = Math.min(dt, Math.max(0, age));
        r.speed = Math.min(r.topSpeed, r.speed + GLIDE_BOOST * step);
        g.s += r.speed * step;
        arrived = g.s >= g.lengths[GLIDE_SAMPLES];
        at = arrived ? g.p[3] : glideAt(g, g.s).at;
      } else if (r.lob) {
        const { v, g } = r.lob;
        at = { e: v.e * age, n: v.n * age, u: v.u * age - g * age * age / 2 };
      } else if (age < r.climb) {
        const s = age / r.climb;
        // fast off the tube, a quarter of that pace over the top: no stall, no jolt into the dive
        at = bezier(zero, r.c1, r.c2, r.apex, s * (1.6 - 0.6 * s));
      } else if (r.homing) {
        // locked on: from the top of the arc straight at where the target is now, every frame
        const goal = r.homing();
        if (goal) r.target = { position: [...goal.position] as Position, altitude: goal.altitude };
        const g = eastNorth(r.origin, r.target.position);
        const end: Vec = { e: g.east, n: g.north, u: r.target.altitude - r.originAlt };
        const cur = r.cur ?? r.apex;
        const left = Math.hypot(end.e - cur.e, end.n - cur.n, end.u - cur.u);
        r.speed = Math.min(r.topSpeed, r.speed + DIVE_BOOST * dt);
        const stride = r.speed * dt;
        arrived = left <= stride;
        at = arrived ? end : { e: cur.e + (end.e - cur.e) / left * stride, n: cur.n + (end.n - cur.n) / left * stride, u: cur.u + (end.u - cur.u) / left * stride };
        r.cur = at;
      } else {
        r.speed = Math.min(r.topSpeed, r.speed + DIVE_BOOST * dt);
        r.along = Math.min(r.reach, r.along + r.speed * dt);
        arrived = r.along >= r.reach - 1e-3;
        at = { e: r.apex.e + r.dive.e * r.along, n: r.apex.n + r.dive.n * r.along, u: r.apex.u + r.dive.u * r.along };
      }
      const previous = r.position, previousAlt = r.altitude;
      const next = offsetPosition(r.origin, at.e, at.n) as Position;
      const nextAlt = r.originAlt + at.u;
      const step = eastNorth(previous, next);
      // The first armed frame can straddle the safety delay. Test only its armed part.
      const armAt = r.fireball || dt <= 0 ? 0 : THREE.MathUtils.clamp(1 - (now - r.born - ARM_MS) / (dt * 1000), 0, 1);
      const from = armAt ? offsetPosition(previous, step.east * armAt, step.north * armAt) : previous;
      const fromAlt = previousAlt + (nextAlt - previousAlt) * armAt;
      const move = { e: step.east * (1 - armAt), n: step.north * (1 - armAt), u: nextAlt - fromAlt };
      const moved = Math.hypot(move.e, move.n, move.u);
      const distance = Math.hypot(step.east, step.north, nextAlt - previousAlt);
      const dir = popping && r.launchDirection ? r.launchDirection : distance > 1e-4
        ? { e: step.east / distance, n: step.north / distance, u: (nextAlt - previousAlt) / distance } : r.launchDirection ?? r.dive;
      // what it meets on the way: a wall, a car, the ground; else its target, or it runs out
      let burst: { at: Position; altitude: number; on: RocketSurface; normal?: ImpactNormal; contact?: RocketContact } | null = null;
      const armed = r.fireball || now - r.born > ARM_MS;
      let dodged = false;
      const wall = armed && moved > 0.01 ? world.wall(from, fromAlt, next, nextAlt) : null;
      let closest = moved;
      if (wall) {
        burst = { at: wall.point, altitude: wall.altitude, on: 'wall', normal: wall.normal };
        const w = eastNorth(from, wall.point);
        closest = Math.min(moved, Math.hypot(w.east, w.north, wall.altitude - fromAlt));
      }
      if (armed) {
        const ground = groundEntry(world, from, fromAlt, move, next, moved ? closest / moved : 1);
        if (ground && (!burst || moved * ground.t < closest)) {
          burst = { at: ground.point, altitude: ground.altitude, on: 'ground' };
          closest = moved * ground.t;
        }
        for (let j = 0; j < cars.length; j++) {
          const car = cars[j];
          const off = eastNorth(from, car.position);
          if (car.dodging) {
            if (arrived && !r.fireball && !r.target.wall
              && Math.hypot(off.east - move.e, off.north - move.n, car.altitude - nextAlt) < r.warhead.blast + 3) dodged = true;
            continue;
          }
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
          const shift = shifts[j];
          const e = (shift?.e ?? 0) * (1 - armAt), n = (shift?.n ?? 0) * (1 - armAt), u = (shift?.u ?? 0) * (1 - armAt);
          const relative = shift ? { e: move.e - e, n: move.n - n, u: move.u - u } : move;
          const t = bodyEntry(relative, off.east - e, off.north - n, car.altitude - fromAlt - u, car.radius, r.radius ?? 0);
          if (t != null && (!burst || moved * t < closest)) {
            burst = { at: t === 1 ? next : offsetPosition(from, move.e * t, move.n * t), altitude: fromAlt + move.u * t, on: 'car' };
            if (shift && car.body) burst.contact = { body: car.body, e: e * (1 - t), n: n * (1 - t), u: u * (1 - t) };
            closest = moved * t;
          }
        }
      }
      if (!burst && dodged) {
        // The target swung clear. Continue straight past the aim point until terrain or expiry.
        r.glide = r.chase = r.homing = undefined;
        r.apex = at;
        r.dive = dir;
        r.along = 0;
        r.reach = Infinity;
      } else if (!burst && arrived) {
        const ground = world.ground(r.target.position, r.target.altitude);
        if (r.fireball) {
          r.mesh.visible = false;
          this.poolFor(r).push(r.mesh);
          this.flying.splice(i, 1);
          continue;
        }
        // A wall selected at launch can be gone now. Allow for endpoint roundoff,
        // and for a close target reached before the rocket armed.
        const face = r.target.wall && distance > 0.001 ? world.wall(previous, previousAlt,
          offsetPosition(next, dir.e * 0.05, dir.n * 0.05), nextAlt + dir.u * 0.05) : null;
        burst = face ? { at: face.point, altitude: face.altitude, on: 'wall', normal: face.normal }
          : { at: r.target.position, altitude: r.target.altitude, on: ground != null && Math.abs(ground - r.target.altitude) < 0.6 ? 'ground' : 'air' };
      }
      if (!burst && now - r.born > LIFE_MS) burst = { at: next, altitude: nextAlt, on: 'air' };
      if (burst) {
        world.explode(burst.at, burst.altitude, burst.on, r.warhead, { position: from, altitude: fromAlt, contact: burst.contact }, burst.normal);
        r.mesh.visible = false;
        this.poolFor(r).push(r.mesh);
        this.flying.splice(i, 1);
        continue;
      }
      r.position = next;
      r.altitude = nextAlt;
      // the trail: from the tail, every frame
      const o = eastNorth(here, r.position);
      const size = r.aircraft ? r.scale ?? 1 : r.warhead.rocketScale ?? 1;
      const tailBack = r.exhaust ? -(r.aircraft ? FIGHTER_ROCKET_TAIL * size : MECH_ROCKET_TAIL * size) : 0.5;
      const tail: Enu = { e: o.east - dir.e * tailBack, n: o.north - dir.n * tailBack, u: r.altitude - carAlt - dir.u * tailBack };
      if (r.exhaust) {
        // lights in a sixth of a second, then flickers about its full length
        const flicker = 0.86 + 0.28 * Math.random();
        r.exhaust.scale.set(0.94 + 0.12 * Math.random(), 0.94 + 0.12 * Math.random(), Math.max(0.001, Math.min(1, 0.12 + age * 5.5)) * flicker);
      }
      fx.altitude = carAlt;
      if (popping) {
        // not lit yet: no smoke
      } else if ((r.radius ?? 0) > 2) {
        // a dragon's fireball: its flame streams back behind it in its own shape (fireBall), no trail of puffs
      } else if (r.exhaust) {
        const prior = eastNorth(here, previous);
        const previousTail = {
          e: prior.east - dir.e * tailBack, n: prior.north - dir.n * tailBack, u: previousAlt - carAlt - dir.u * tailBack,
        };
        // the flame is the exhaust mesh; behind it only smoke
        r.smokeOffset = fx.jetRocketSmoke(here, previousTail, tail, now, age, r.smokeOffset ?? 0, r.aircraft ? size : 0.6 * Math.sqrt(size));
      } else fx.rocketTrail(here, tail, dir, now, !r.fireball && (this.frame + i) % 2 === 0);
      // its model in the layer's frame, nose along the flight
      r.mesh.visible = true;
      r.mesh.position.set(o.north * sin - o.east * cos, r.altitude - carAlt, o.north * cos + o.east * sin);
      // a fireball lights what it flies past (a rocket's motor, a little)
      const glow = popping ? 0 : r.fireball ? 1.4 * Math.sqrt(size) : r.exhaust ? 0.25 * Math.sqrt(size) : 0;
      if (glow > 0) {
        const p = r.mesh.position;
        glowLights.add(p.x, p.y, p.z, JUDGMENT_DAY.fire.color, glow * fireFlicker(now, i * 0.37), JUDGMENT_DAY.fire.range * (r.fireball ? 1.1 : 0.6) * Math.sqrt(size));
      }
      const local = new THREE.Vector3(dir.n * sin - dir.e * cos, dir.u, dir.n * cos + dir.e * sin);
      r.mesh.quaternion.setFromUnitVectors(forward, local.normalize());
      if (r.launchBank && age < r.climb) {
        r.mesh.quaternion.multiply(bank.setFromAxisAngle(forward, r.launchBank * (1 - age / r.climb)));
      }
    }
    if (!this.flying.length) this.lastBodies = new WeakMap();
  }

  dispose() {
    this.lastBodies = new WeakMap();
    for (const r of this.flying) this.poolFor(r).push(r.mesh);
    this.flying = [];
    for (const mesh of [...[...this.pools.values()].flat(), ...this.aircraftPool, ...this.firePool, ...this.roundPool]) {
      this.scene.remove(mesh);
      mesh.traverse((child) => {
        if (!(child instanceof THREE.Mesh)) return;
        child.geometry.dispose();
        (child.material as THREE.Material).dispose();
      });
    }
    this.pools.clear();
    this.aircraftPool = [];
    this.firePool = [];
    this.roundPool = [];
  }
}
