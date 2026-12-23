import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { BATTLE_TANK_CANNON, BATTLE_TANK_ID, resolveLoadout, trackedOf } from '@/game/mech/MechSpec';
import { cityHaze } from '../cityHaze.ts';
import { registerMarkings, type Insignia } from '../vehicleLayer/garagePaint.ts';
import { blankMark, paintedMark, printMarks, wearMark } from '../vehicleLayer/paintedMark.ts';
import { drawArmyInsignia, isInsignia, type InsigniaKey } from '../vehicleLayer/insignia.ts';
import { headlampBeam } from '../effects/headlampBeam.ts';
import type { MechModel } from './mechModel.ts';
import { walkerMaterials } from './walkerModel.ts';
import { loadSculptureParts, sculptureParts, walkerSkin, type WalkerParts } from './walkerParts.ts';

// The battle tank: a generated sculpture (docs/tank.glb) cut into the parts its rig moves
// (scripts/battle-tank-glb.mjs, public/models/mech/battle-tank.glb): the hull, the turret, the
// cannon and the remote machine gun on the turret roof. Its running gear was left out of the cut
// and is built here after the sculpture's (asset extras.gear): seven road wheels a side, the idler
// ahead, the drive sprocket at the back, and a track of separate shoes round them that runs as the
// tank drives, the wheels turning with it. Model units; the root is scaled to BATTLE_TANK_SCALE.

/** What the cut tells of the running gear, in model units off the ground. */
type Wheel = { y: number; z: number; radius: number };
type GearCut = {
  half: number; width: number; link: number; thickness: number; pitch: number; low: number; high: number;
  road: { y: number; radius: number; width: number; z: number[] };
  sprocket: Wheel; idler: Wheel;
  colours: { wheel: string; tyre: string; hub: string; track: string };
};

/** Until the model is read, the bones stand where the cut puts them (its points, as printed). */
const AT = {
  turret: new THREE.Vector3(0, 1.692, -0.336),
  cannon: new THREE.Vector3(0, 0.374, 1.905),
  muzzle: new THREE.Vector3(0, 0, 4.156),
  roofGun: new THREE.Vector3(-0.428, 1.257, -0.061),
  roofMuzzle: new THREE.Vector3(0.002, 0.163, 1.93),
};

/** How far the barrel runs back into the turret when it fires (model units). */
const CANNON_RECOIL = 0.55;

const file = 'battleTank' as const;
export const battleTankParts = () => sculptureParts(file);
export const loadBattleTankParts = (read?: () => Promise<ArrayBuffer>) => loadSculptureParts(file, read);

const marksOf = new WeakMap<THREE.BufferGeometry, THREE.Matrix4[]>();

/**
 * Where the army's markings go, one on each side of the turret, on the outermost flat stretch of its wall: a
 * grid of heights and lengths finds the wall (antennas and the gun stretch the box well above it), the
 * points facing out within a little of the outermost make the patch, the marking over its middle.
 * Found once: every tank wears the same turret, and the search by rays stopped the game for most of
 * a second for each tank that came into a fight. Now each triangle marks the grid points it covers.
 */
export function turretMarks(geometry: THREE.BufferGeometry): THREE.Matrix4[] {
  const known = marksOf.get(geometry);
  if (known) return known;
  if (!geometry.boundingBox) geometry.computeBoundingBox();
  const box = geometry.boundingBox!;
  const position = geometry.getAttribute('position'), index = geometry.getIndex();
  const count = index?.count ?? position.count;
  const STEPS = 28;
  type Hit = { x: number; normal: THREE.Vector3 };
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  /** calls `hit` for every point (y, z) of a grid that a triangle covers, seen along x */
  const cast = (ys: number[], zs: number[], hit: (at: number, x: number) => void) => {
    const first = (list: number[], value: number) => { let i = 0; while (i < list.length && list[i] < value) i++; return i; };
    for (let i = 0; i < count; i += 3) {
      a.fromBufferAttribute(position, index ? index.getX(i) : i);
      b.fromBufferAttribute(position, index ? index.getX(i + 1) : i + 1);
      c.fromBufferAttribute(position, index ? index.getX(i + 2) : i + 2);
      const area = (b.y - a.y) * (c.z - a.z) - (b.z - a.z) * (c.y - a.y);
      if (Math.abs(area) < 1e-12) continue;
      const top = Math.max(a.y, b.y, c.y), far = Math.max(a.z, b.z, c.z);
      for (let m = first(ys, Math.min(a.y, b.y, c.y)); m < ys.length && ys[m] <= top; m++) {
        for (let n = first(zs, Math.min(a.z, b.z, c.z)); n < zs.length && zs[n] <= far; n++) {
          const y = ys[m] - a.y, z = zs[n] - a.z;
          const u = (y * (c.z - a.z) - z * (c.y - a.y)) / area, v = ((b.y - a.y) * z - (b.z - a.z) * y) / area;
          if (u < 0 || v < 0 || u + v > 1) continue;
          hit(m * zs.length + n, a.x + (b.x - a.x) * u + (c.x - a.x) * v);
        }
      }
    }
  };
  /** what is met first from either side at every point of the grid */
  const outermost = (ys: number[], zs: number[]) => {
    const sides: Map<number, Hit>[] = [new Map(), new Map()];
    cast(ys, zs, (at, x) => {
      for (const [k, side] of [-1, 1].entries()) {
        const best = sides[k].get(at);
        if (best && best.x * side >= x * side) continue;
        const normal = new THREE.Vector3().subVectors(c, b).cross(new THREE.Vector3().subVectors(a, b)).normalize();
        if (normal.x * side < 0) normal.negate();
        sides[k].set(at, { x, normal });
      }
    });
    return sides;
  };
  const steps = (from: number, to: number) => Array.from({ length: STEPS + 1 }, (_, i) => from + (to - from) * i / STEPS);
  const gridY = steps(box.min.y, box.max.y), gridZ = steps(box.min.z, box.max.z);
  const seen = outermost(gridY, gridZ);
  const marks: THREE.Matrix4[] = [];
  for (const [k, side] of [-1, 1].entries()) {
    const hits = [...seen[k]].filter(([, hit]) => Math.abs(hit.normal.x) > 0.75);
    if (!hits.length) continue;
    const out = Math.max(...hits.map(([, hit]) => hit.x * side));
    const wall = hits.filter(([, hit]) => hit.x * side >= out - 0.12);
    const ys = wall.map(([at]) => gridY[Math.floor(at / gridZ.length)]), zs = wall.map(([at]) => gridZ[at % gridZ.length]);
    const midY = (Math.min(...ys) + Math.max(...ys)) / 2, midZ = (Math.min(...zs) + Math.max(...zs)) / 2;
    const size = Math.min(Math.max(...ys) - Math.min(...ys), (Math.max(...zs) - Math.min(...zs)) * 0.5) * 0.85;
    if (size <= 0) continue;
    // on the wall itself, by its nearest point: the middle may fall into the joint between two plates,
    // whose edge looks down (the starboard star lay on it, and was not to be seen)
    const off = (at: number) => Math.hypot(gridY[Math.floor(at / gridZ.length)] - midY, gridZ[at % gridZ.length] - midZ);
    const [, { x, normal }] = wall.reduce((best, hit) => off(hit[0]) < off(best[0]) ? hit : best);
    const top = new THREE.Vector3(0, 1, 0).addScaledVector(normal, -normal.y).normalize();
    const across = new THREE.Vector3().crossVectors(top, normal);
    marks.push(new THREE.Matrix4().makeBasis(across, top, normal).scale(new THREE.Vector3(size, size, 1))
      .setPosition(new THREE.Vector3(x, midY, midZ)));
  }
  marksOf.set(geometry, marks);
  return marks;
}

/** The battle tank, painted `paint` (`accent`: the team's trim in a battle; the sculpture keeps its own colours). */
export function buildBattleTank(paint: string, _accent?: string): MechModel {
  const build = { ...resolveLoadout({ paint, arms: 'laser', shoulders: 'rk6' }), arms: BATTLE_TANK_CANNON };
  const mats = walkerMaterials();
  const mark = blankMark();
  const root = new THREE.Group();
  root.name = 'car-model';
  const group = (name: string, parent: THREE.Object3D, at?: THREE.Vector3) => {
    const g = new THREE.Group();
    g.name = name;
    if (at) g.position.copy(at);
    parent.add(g);
    return g;
  };
  const point = (name: string, parent: THREE.Object3D, at: THREE.Vector3) => {
    const o = new THREE.Object3D();
    o.name = name;
    o.position.copy(at);
    parent.add(o);
    return o;
  };

  // the bones: the body (all of it, rocked by a shot), the hull's turret ring, the turret on it, the
  // cannon and the roof gun on the turret
  const body = group('tank-body', root);
  // The white headlights are fixed to the hull, below the turret.
  const beams = [-1, 1].map(side => {
    const beam = headlampBeam(1, 0.035);
    beam.position.set(side * 0.99, 1.234, 3.18);
    beam.rotation.x = 0.1;
    body.add(beam);
    return beam;
  });
  const pelvis = group('tank-ring', body, AT.turret);
  const cabin = group('tank-turret', pelvis);
  const cannonMount = point('mount-cannon', cabin, AT.cannon);
  const arm = group('mech-arm-left', cannonMount);
  const muzzle = point('muzzle-laser', arm, AT.muzzle);
  const roofGun = group('tank-roof-gun', cabin, AT.roofGun);
  const roofMuzzle = point('muzzle-roof-gun', roofGun, AT.roofMuzzle);

  // the running gear comes with the model; till then the tracks run on nothing
  let run: ((forward: number, yaw: number) => void) | null = null;
  const tracks = { advance: (forward: number, yaw: number) => run?.(forward, yaw) };

  const dress = (parts: WalkerParts) => {
    const skin = walkerSkin(parts, false);
    paintedMark(skin[0], mark);
    const wear = (bone: THREE.Object3D, name: string) => {
      const part = parts.parts.get(name);
      if (!part) throw new Error(`battle tank model has no ${name}`);
      // The army's marking is printed into the turret, on both its faces, once for all tanks. The other
      // parts have the same corners' places, off the picture: a crowd's tanks are merged into one mesh.
      const { geometry } = part;
      if (!geometry.hasAttribute('aMark')) printMarks(geometry, name === 'turret' ? turretMarks(geometry) : [], 0.2);
      const mesh = new THREE.Mesh(geometry, skin);
      mesh.name = name;
      mesh.userData.shared = true;
      mesh.castShadow = true;
      mesh.frustumCulled = false;
      bone.add(mesh);
      return part.points;
    };
    pelvis.position.copy(wear(body, 'hull')['mount-turret']);
    const at = wear(cabin, 'turret');
    cannonMount.position.copy(at['mount-cannon']);
    roofGun.position.copy(at['mount-roof-gun']);
    muzzle.position.copy(wear(arm, 'cannon').muzzle);
    roofMuzzle.position.copy(wear(roofGun, 'roof-gun').muzzle);
    run = runningGear(body, parts.extras.gear as GearCut);
  };
  const insignia: Insignia = {
    key: undefined,
    army: true,
    set(key) {
      const shown = isInsignia(key) ? key : undefined;
      insignia.key = shown;
      wearMark(mark, shown && armyTexture(shown));
    },
  };
  registerMarkings(root, insignia, new THREE.Color(paint));

  const parts = battleTankParts();
  if (parts) dress(parts);
  else void loadBattleTankParts().then(dress, (error) => console.warn(error));

  const size = trackedOf(BATTLE_TANK_ID)!;
  root.scale.setScalar(size.scale);
  root.userData.width = size.width;
  return {
    root, build, pelvis, legs: [],
    cabin,
    arms: [arm], pods: [],
    mgMuzzles: [muzzle],
    rocketMuzzles: [],
    jets: [],
    beams,
    mats,
    tracks,
    roofGun: { mount: roofGun, muzzle: roofMuzzle },
    cannon: { body, travel: CANNON_RECOIL },
  };
}

const armyTextures = new Map<InsigniaKey, THREE.CanvasTexture>();
function armyTexture(key: InsigniaKey) {
  let texture = armyTextures.get(key);
  if (!texture) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 256;
    drawArmyInsignia(canvas.getContext('2d')!, key, 256);
    texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 4;
    armyTextures.set(key, texture);
  }
  return texture;
}

// ---- the running gear ----

/** A geometry painted one colour (vertex colours), for merging with others into one draw. */
function painted(geometry: THREE.BufferGeometry, colour: THREE.Color) {
  const g = geometry.index ? geometry.toNonIndexed() : geometry;
  const count = g.getAttribute('position').count;
  const colours = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) colour.toArray(colours, i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(colours, 3));
  g.deleteAttribute('uv');
  return g;
}

/** A disc on the x axis: `radius`, `width` across, `sides` round, at `x`. */
const disc = (radius: number, width: number, sides: number, x = 0) =>
  new THREE.CylinderGeometry(radius, radius, width, sides).rotateZ(Math.PI / 2).translate(x, 0, 0);

/**
 * A road wheel, as the sculpture's: two rubber tyres either side of the track's guide horns, a
 * dished face on each with a ring of bolts, a hexagonal hub standing out of it.
 */
function roadWheel(radius: number, width: number, c: Record<'wheel' | 'tyre' | 'hub', THREE.Color>) {
  const parts: THREE.BufferGeometry[] = [];
  const tyre = width * 0.42;
  for (const side of [-1, 1]) {
    const x = side * (width / 2 - tyre / 2);
    parts.push(painted(disc(radius, tyre, 20, x), c.tyre));
    parts.push(painted(disc(radius * 0.8, tyre + 0.03, 16, x), c.wheel));
    parts.push(painted(disc(radius * 0.58, tyre + 0.05, 16, x), c.hub));
    parts.push(painted(disc(radius * 0.5, tyre + 0.07, 14, x), c.wheel));
    for (let k = 0; k < 6; k++) {
      const a = k / 6 * Math.PI * 2;
      parts.push(painted(disc(radius * 0.06, tyre + 0.1, 6, x).translate(0, Math.sin(a) * radius * 0.66, Math.cos(a) * radius * 0.66), c.hub));
    }
  }
  // the drum between the two tyres, and the hub
  parts.push(painted(disc(radius * 0.62, width - 2 * tyre + 0.02, 14), c.hub));
  parts.push(painted(disc(radius * 0.26, width + 0.16, 6), c.wheel));
  parts.push(painted(disc(radius * 0.14, width + 0.2, 6), c.hub));
  return mergeGeometries(parts, false)!;
}

/** The drive sprocket: two toothed rings on a dark drum, a hexagonal hub. */
function sprocket(radius: number, width: number, c: Record<'wheel' | 'tyre' | 'hub', THREE.Color>) {
  const parts: THREE.BufferGeometry[] = [];
  const ring = width * 0.3;
  const TEETH = 11;
  for (const side of [-1, 1]) {
    const x = side * (width / 2 - ring / 2);
    parts.push(painted(disc(radius * 0.86, ring, 22, x), c.wheel));
    parts.push(painted(disc(radius * 0.6, ring + 0.04, 16, x), c.hub));
    for (let k = 0; k < TEETH; k++) {
      const a = k / TEETH * Math.PI * 2;
      const tooth = new THREE.BoxGeometry(ring, radius * 0.28, radius * 0.22).rotateX(a)
        .translate(x, Math.cos(a) * radius * 0.88, Math.sin(a) * radius * 0.88);
      parts.push(painted(tooth, c.hub));
    }
  }
  parts.push(painted(disc(radius * 0.55, width, 14), c.tyre));
  parts.push(painted(disc(radius * 0.3, width + 0.12, 6), c.wheel));
  parts.push(painted(disc(radius * 0.16, width + 0.16, 6), c.hub));
  return mergeGeometries(parts, false)!;
}

/** The idler: a plain double wheel, a steel rim on each half, spokes cut into its face. */
function idler(radius: number, width: number, c: Record<'wheel' | 'tyre' | 'hub', THREE.Color>) {
  const parts: THREE.BufferGeometry[] = [];
  const half = width * 0.4;
  for (const side of [-1, 1]) {
    const x = side * (width / 2 - half / 2);
    parts.push(painted(disc(radius, half, 20, x), c.hub));
    parts.push(painted(disc(radius * 0.82, half + 0.03, 16, x), c.wheel));
    for (let k = 0; k < 5; k++) {
      const a = k / 5 * Math.PI * 2;
      parts.push(painted(new THREE.BoxGeometry(half + 0.05, radius * 0.5, radius * 0.16).rotateX(a)
        .translate(x, Math.cos(a) * radius * 0.45, Math.sin(a) * radius * 0.45), c.hub));
    }
  }
  parts.push(painted(disc(radius * 0.5, width - 2 * half + 0.02, 12), c.tyre));
  parts.push(painted(disc(radius * 0.24, width + 0.14, 6), c.wheel));
  return mergeGeometries(parts, false)!;
}

/**
 * A track shoe, as the sculpture's: a thick block with a grouser across its outer (lower) face, a
 * guide horn in the middle of its inner face, and the end connectors that carry the pins to the
 * next shoe along both its edges.
 */
function shoe(g: GearCut, colour: THREE.Color, dark: THREE.Color) {
  const { width, thickness, link, pitch } = g;
  return mergeGeometries([
    painted(new THREE.BoxGeometry(width * 0.86, thickness, link), colour),
    painted(new THREE.BoxGeometry(width * 0.86, thickness * 0.35, link * 0.4).translate(0, -thickness * 0.6, 0), dark),
    painted(new THREE.BoxGeometry(width * 0.16, thickness * 1.2, link * 0.7).translate(0, thickness * 0.9, 0), colour),
    ...[-1, 1].map((side) => painted(new THREE.BoxGeometry(width * 0.08, thickness * 0.6, pitch * 1.02)
      .translate(side * width * 0.46, 0, 0), dark)),
  ], false)!;
}

/**
 * The track's loop, side on: round the road wheels below, the idler ahead and the sprocket behind
 * (each wheel's circle the loop's middle runs on), as a closed polyline from the rear of the
 * bottom run forward — so the shoes along the bottom face down and run back as the tank drives.
 */
function trackLoop(g: GearCut) {
  const circles: [number, number, number][] = [
    ...g.road.z.map((z): [number, number, number] => [z, g.road.y, g.road.y - g.low]),
    [g.idler.z, g.idler.y, g.high - g.idler.y],
    [g.sprocket.z, g.sprocket.y, g.high - g.sprocket.y],
  ];
  const points: [number, number][] = [];
  for (const [z, y, r] of circles) for (let k = 0; k < 48; k++) {
    const a = k / 48 * Math.PI * 2;
    points.push([z + Math.cos(a) * r, y + Math.sin(a) * r]);
  }
  // the convex outline, counter-clockwise from the leftmost (rear) point: along the bottom first
  points.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const turn = (o: number[], a: number[], b: number[]) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: [number, number][] = [], upper: [number, number][] = [];
  for (const q of points) { while (lower.length >= 2 && turn(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop(); lower.push(q); }
  for (const q of [...points].reverse()) { while (upper.length >= 2 && turn(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop(); upper.push(q); }
  const loop = [...lower.slice(0, -1), ...upper.slice(0, -1)];
  const lengths = [0];
  for (let i = 0; i < loop.length; i++) {
    const a = loop[i], b = loop[(i + 1) % loop.length];
    lengths.push(lengths[i] + Math.hypot(b[0] - a[0], b[1] - a[1]));
  }
  const total = lengths[loop.length];
  /** the point `s` along the loop (z, y) and the way it runs there (its angle about x) */
  const at = (s: number, out: { z: number; y: number; angle: number }) => {
    s = ((s % total) + total) % total;
    let lo = 0, hi = loop.length;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (lengths[mid] <= s) lo = mid; else hi = mid; }
    const a = loop[lo], b = loop[(lo + 1) % loop.length];
    const f = (s - lengths[lo]) / (lengths[lo + 1] - lengths[lo] || 1);
    out.z = a[0] + (b[0] - a[0]) * f;
    out.y = a[1] + (b[1] - a[1]) * f;
    out.angle = Math.atan2(a[1] - b[1], b[0] - a[0]);
    return out;
  };
  return { total, at };
}

/**
 * The wheels and the tracks, each kind one instanced draw for both sides. Returns what runs them:
 * `forward` model units driven, `yaw` radians turned (the outer track runs further).
 */
function runningGear(root: THREE.Object3D, g: GearCut) {
  // the colours are the texture's under the sculpture's wheels and links, its shading painted in
  // with them: a touch lighter, as the light shades these
  const colour = (hex: string) => new THREE.Color(hex).multiplyScalar(1.2);
  const c = { wheel: colour(g.colours.wheel), tyre: colour(g.colours.tyre), hub: colour(g.colours.hub) };
  const material = cityHaze(new THREE.MeshPhongMaterial({ vertexColors: true, shininess: 30, specular: new THREE.Color('#3a404a') }));
  const sides = [1, -1];
  const kinds = [
    { geometry: roadWheel(g.road.radius, g.road.width, c), wheels: g.road.z.map((z) => ({ z, y: g.road.y, radius: g.road.radius })) },
    { geometry: sprocket(g.sprocket.radius, g.road.width, c), wheels: [g.sprocket] },
    { geometry: idler(g.idler.radius, g.road.width, c), wheels: [g.idler] },
  ];
  const meshes = kinds.map(({ geometry, wheels }) => {
    const mesh = new THREE.InstancedMesh(geometry, material, wheels.length * 2);
    mesh.name = 'tank-wheels';
    mesh.frustumCulled = false;
    mesh.castShadow = true;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    root.add(mesh);
    return { mesh, wheels, turn: [0, 0] };
  });

  const loop = trackLoop(g);
  const count = Math.round(loop.total / g.pitch);
  const step = loop.total / count;
  const band = new THREE.InstancedMesh(shoe(g, colour(g.colours.track), c.tyre), material, count * 2);
  band.name = 'tank-track';
  band.frustumCulled = false;
  band.castShadow = band.receiveShadow = true;
  band.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  root.add(band);

  const head = new THREE.Object3D();
  const spot = { z: 0, y: 0, angle: 0 };
  const offset = [0, 0];
  const run = (forward: number, yaw: number) => {
    sides.forEach((side, s) => {
      const travel = forward + side * yaw * g.half;
      offset[s] = ((offset[s] - travel) % loop.total + loop.total) % loop.total;
      for (let i = 0; i < count; i++) {
        loop.at(i * step + offset[s], spot);
        head.position.set(side * g.half, spot.y, spot.z);
        head.rotation.set(spot.angle, 0, 0);
        head.updateMatrix();
        band.setMatrixAt(s * count + i, head.matrix);
      }
      for (const kind of meshes) {
        kind.turn[s] += travel / kind.wheels[0].radius;
        kind.wheels.forEach((wheel, i) => {
          head.position.set(side * g.half, wheel.y, wheel.z);
          // the wheels are alike on either face: neither side needs turning round
          head.rotation.set(kind.turn[s], 0, 0);
          head.updateMatrix();
          kind.mesh.setMatrixAt(s * kind.wheels.length + i, head.matrix);
        });
      }
    });
    band.instanceMatrix.needsUpdate = true;
    for (const kind of meshes) kind.mesh.instanceMatrix.needsUpdate = true;
  };
  run(0, 0);
  return run;
}
