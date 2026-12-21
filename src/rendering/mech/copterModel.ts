import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { HUNTER_HEIGHT, HUNTER_ROCKET_SCALE, HUNTER_ROCKETS, HUNTER_WIDTH, resolveLoadout, TANK_LASER } from '@/game/mech/MechSpec';
import { cityHaze } from '../cityHaze.ts';
import { metalSheen } from '../metalSheen.ts';
import { buildFighterRocket } from '../vehicleLayer/fighterRocketModel.ts';
import { splitSilhouette } from '../vehicleLayer/lizardShadow.ts';
import type { MechModel } from './mechModel.ts';
import { walkerMaterials } from './walkerModel.ts';
import { loadSculptureParts, sculptureParts, walkerSkin, type WalkerParts } from './walkerParts.ts';
import { walkerFinishSwitch } from './nightSteel.ts';

// The Hunter: a generated sculpture cut into its hull and three landing legs (scripts/copter-glb.mjs,
// public/models/mech/copter.glb, metres, nose along +z). Its rotors are built here: in each wing-tip
// ring two three-bladed rotors, one over the other, turning against each other. A rocket hangs under
// each of its four pylons. The laser ports stay on the nose as the flight leans the hull
// (`copter.pose`), spins the rotors and folds the legs.

/** Until the model is read, the points stand where the cut puts them (as it printed them). */
const AT = {
  rotor: new THREE.Vector3(6.745, 3.319, -0.418),
  laser: new THREE.Vector3(0.849, 2.552, 6.961),
  pylonIn: new THREE.Vector3(3.185, 2.16, -0.623),
  pylonOut: new THREE.Vector3(3.535, 2.127, -0.623),
  legNose: new THREE.Vector3(0, 1.505, 3.888),
  legMain: new THREE.Vector3(2.497, 1.698, -1.171),
};
/** The hull leans about this high over the ground (m): about the middle of its body. */
const PIVOT_UP = 3;
/** the rotors: a blade's reach (m), the two rotors' heights off the ring's middle */
const BLADE = 1.85;
const ROTOR_GAP = 0.32;
/** the rockets under the pylons: their size against the jet's, and their middle behind the pylon's */
const ROCKET_SCALE = HUNTER_ROCKET_SCALE;
const ROCKET_BACK = 0.25;

/** For the inexpensive projected shadow. The sculpture packs all these parts in one mesh. */
function hullSection(x: number, y: number, z: number) {
  if (z < -9 && (y > 4 || Math.abs(x) > 0.9)) return x > 0 ? 1 : 2; // fins
  if (Math.abs(x) < 2) return 0; // cabin
  const side = x > 0 ? 0 : 1;
  if (Math.abs(x) < 4.5) return 3 + side; // wing roots
  if (Math.abs(x) < 9.2) return 5 + side; // rotor housings
  return 7 + side; // wingtips
}

/** The ring walls and both fins are cast into the same skin as the cockpit. Cut that skin
 * once at the wing roots and the narrow part of the tail, keeping its material groups.
 * Compact each piece so its bounds and ground contacts contain only its own vertices. */
const wreckSkins = new WeakMap<THREE.BufferGeometry, THREE.BufferGeometry[]>();

function hunterSections(source: THREE.BufferGeometry) {
  const cached = wreckSkins.get(source);
  if (cached) return cached;
  const vertices = source.getAttribute('position'), index = source.getIndex()!;
  const pieces = Array.from({ length: 4 }, () => ({
    geometry: new THREE.BufferGeometry(), indices: [] as number[],
  }));
  for (const { start, count, materialIndex } of source.groups) {
    const offsets = pieces.map(piece => piece.indices.length);
    for (let i = start; i < start + count; i += 3) {
      const a = index.getX(i), b = index.getX(i + 1), c = index.getX(i + 2);
      const x = (vertices.getX(a) + vertices.getX(b) + vertices.getX(c)) / 3;
      const z = (vertices.getZ(a) + vertices.getZ(b) + vertices.getZ(c)) / 3;
      const slot = z < -6.6 ? 3 : x > 4.12 ? 1 : x < -4.12 ? 2 : 0;
      pieces[slot].indices.push(a, b, c);
    }
    pieces.forEach(({ geometry, indices }, i) => {
      const added = indices.length - offsets[i];
      if (added) geometry.addGroup(offsets[i], added, materialIndex);
    });
  }
  const skins = pieces.map(({ geometry, indices }) => {
    for (const [name, attr] of Object.entries(source.attributes)) geometry.setAttribute(name, attr);
    geometry.setIndex(indices);
    return geometry.toNonIndexed();
  });
  wreckSkins.set(source, skins);
  return skins;
}

/** Preserve the rotor assemblies. Their blades can spin down independently of the falling hull. */
export function splitHunter(model: MechModel, releaseTail: boolean) {
  const hull = model.pelvis.getObjectByName('hull');
  if (!model.copter || !(hull instanceof THREE.Mesh)) return [];
  const [body, left, right, tail] = hunterSections(hull.geometry);
  hull.geometry = body;
  const skin = (geometry: THREE.BufferGeometry, name: string) => {
    const panel = new THREE.Mesh(geometry, hull.material);
    panel.name = name;
    panel.userData.shared = true;
    panel.castShadow = true;
    return panel;
  };
  const detached = model.copter.rings.map((ring, i) => {
    const panel = skin(i ? right : left, 'hunter-ring');
    panel.position.copy(ring.position).negate();
    ring.add(panel);
    return { part: ring, side: i ? -1 : 1 };
  });
  const fins = new THREE.Group();
  fins.add(skin(tail, 'hunter-tail'));
  model.pelvis.add(fins);
  if (releaseTail) detached.push({ part: fins, side: 0 });
  return detached;
}

const file = 'copter' as const;
export const copterParts = () => sculptureParts(file);
export const loadCopterParts = (read?: () => Promise<ArrayBuffer>) => loadSculptureParts(file, read);

export type CopterPose = {
  /** nose down (+) and right side down (+), rad */
  pitch: number; roll: number;
  /** the rotors' turn so far (rad): the caller runs it on at their speed */
  spin: number;
  /** the legs: 1 down, 0 folded away */
  legs: number;
};

/** One mesh per rotating stage, with opposite pitch and sweep for the returning stage.
 * Both sit on a single spindle through the middle of the duct. */
function rotorGeometry() {
  const stage = (way: number) => {
    const blade = new THREE.BoxGeometry(BLADE - 0.16, 0.045, 0.38);
    const p = blade.getAttribute('position');
    for (let i = 0; i < p.count; i++) {
      if (p.getX(i) > 0) p.setZ(i, p.getZ(i) * 0.8 + way * 0.07);
    }
    blade.translate((BLADE + 0.16) / 2, 0, 0).rotateX(way * 0.22);
    blade.computeVertexNormals();
    return mergeGeometries([blade, blade.clone().rotateY(2 * Math.PI / 3), blade.clone().rotateY(-2 * Math.PI / 3)]);
  };
  const half = ROTOR_GAP / 2 + 0.1;
  const axle = new THREE.CylinderGeometry(0.28, 0.28, 2 * half, 14, 1, true);
  const cap = new THREE.SphereGeometry(0.28, 14, 5, 0, Math.PI * 2, 0, Math.PI / 2).translate(0, half, 0);
  // Half a blade spacing separates the stages at rest and mirrors them across the hull.
  return { forward: stage(1), reverse: stage(-1).rotateY(Math.PI / 3),
    hub: mergeGeometries([axle, cap, cap.clone().rotateX(Math.PI)]) };
}

/** the air the rotors drive down: how far the column reaches (m) and how wide it opens there */
const WASH_LENGTH = 7.5;
const WASH_RADIUS = 2.2;

/**
 * The column of air under a ring: an open cone of faint streaks running down, lit like the hull
 * (no glow, so at night it is dark air, not light), clear at the rotor's edge and thinning out
 * below. `uniforms.flow` runs the streaks (the rotors' own turn), `strength` their weight.
 */
function downwashMaterial() {
  const uniforms = { flow: { value: 0 }, strength: { value: 0 } };
  const material = new THREE.MeshLambertMaterial({ color: '#dfe6ec', transparent: true, depthWrite: false, side: THREE.DoubleSide });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.washFlow = uniforms.flow;
    shader.uniforms.washStrength = uniforms.strength;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vWash;')
      .replace('#include <uv_vertex>', '#include <uv_vertex>\nvWash = uv;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vWash;\nuniform float washFlow;\nuniform float washStrength;')
      .replace('#include <alphamap_fragment>', `#include <alphamap_fragment>
        {
          float around = vWash.x * 6.2831853;
          // thin streaks round the column, each its own speed, running down
          float lane = sin(around * 17.0 + sin(around * 5.0) * 2.0) * 0.5 + 0.5;
          float fast = 0.8 + 0.4 * sin(around * 7.0 + 1.3);
          float run = fract((1.0 - vWash.y) * 2.6 - washFlow * fast + lane * 0.37);
          float streak = smoothstep(0.0, 0.18, run) * (1.0 - smoothstep(0.35, 0.9, run)) * (0.35 + 0.65 * lane);
          // full just under the rotor, gone at the column's foot
          float along = smoothstep(0.0, 0.75, vWash.y) * (1.0 - smoothstep(0.93, 1.0, vWash.y) * 0.6);
          diffuseColor.a *= washStrength * along * (0.18 + 0.82 * streak);
        }`);
  };
  material.customProgramCacheKey = () => 'copter-downwash';
  // (the haze goes on over the streaks: it chains this hook)
  return { material: cityHaze(material), uniforms };
}

/** The Hunter keeps its sculpture's colours; `paint` only keeps the build's shape. */
export function buildCopter(paint: string, _accent?: string): MechModel {
  const build = { ...resolveLoadout({ paint, arms: 'laser', shoulders: 'rk6' }), arms: TANK_LASER, shoulders: HUNTER_ROCKETS };
  const mats = walkerMaterials();
  const root = new THREE.Group();
  root.name = 'car-model';
  const group = (name: string, parent: THREE.Object3D, at?: THREE.Vector3) => {
    const g = new THREE.Group();
    g.name = name;
    if (at) g.position.copy(at);
    parent.add(g);
    return g;
  };
  // the lean: about a point in the body, the hull under it set back down to the ground
  const tilt = group('copter-tilt', root, new THREE.Vector3(0, PIVOT_UP, 0));
  const pelvis = group('copter-hull', tilt, new THREE.Vector3(0, -PIVOT_UP, 0));
  // the rig turns the "cabin" to the sight: here nothing hangs on it, the guns are fixed in the nose
  const cabin = group('copter-sight', pelvis);
  const sides = [1, -1];
  const arms = sides.map((side) => group(side > 0 ? 'mech-arm-left' : 'mech-arm-right', pelvis, AT.laser.clone().setX(side * AT.laser.x)));
  const mgMuzzles = arms.map((arm) => {
    const muzzle = new THREE.Object3D();
    muzzle.name = 'muzzle-laser';
    arm.add(muzzle);
    return muzzle;
  });

  // the rockets, one under each pylon: [left out, right out, left in, right in], so a salvo goes
  // out from either side in turn
  const rocketMuzzles: THREE.Object3D[] = [];
  const pylons = [AT.pylonOut, AT.pylonIn].flatMap((at) => sides.map((side) => at.clone().setX(side * at.x)));
  const rocket = buildFighterRocket();
  rocket.geometry.computeBoundingBox();
  const radius = rocket.geometry.boundingBox!.max.y * ROCKET_SCALE;
  // a pair's pylons stand closer than two rockets are wide: each rocket slides off its pylon away
  // from its twin just far enough to leave a hand's gap between them, still hanging under it
  const gap = AT.pylonOut.x - AT.pylonIn.x;
  const spread = Math.max(0, radius + 0.03 - gap / 2);
  for (const at of pylons) {
    const tube = group('copter-pylon', pelvis, at);
    const outward = Math.sign(at.x) * (Math.abs(at.x) > (AT.pylonIn.x + AT.pylonOut.x) / 2 ? 1 : -1);
    const warhead = rocket.clone();
    warhead.name = 'copter-rocket';
    warhead.scale.setScalar(ROCKET_SCALE);
    warhead.position.set(outward * spread, -radius * 0.92, -ROCKET_BACK);
    warhead.castShadow = true;
    tube.add(warhead);
    // Rockets places the flying mesh by its origin. Match the hanging mesh at release.
    const muzzle = new THREE.Object3D();
    muzzle.name = 'muzzle-rocket';
    muzzle.position.copy(warhead.position);
    tube.add(muzzle);
    muzzle.userData.warhead = warhead;
    rocketMuzzles.push(muzzle);
  }

  // the rotors: two in each ring, the upper turning one way, the lower the other
  const geometry = rotorGeometry();
  const bladeMat = metalSheen(cityHaze(new THREE.MeshPhongMaterial({ color: '#3b3f45', shininess: 70, specular: new THREE.Color('#8a9098') })), 0.5, 0.3);
  const hubMat = metalSheen(cityHaze(new THREE.MeshPhongMaterial({ color: '#c9ced4', shininess: 160, specular: new THREE.Color('#ffffff') })), 1, 1);
  const rings = sides.map((side) => group(side > 0 ? 'rotor-left' : 'rotor-right', pelvis, AT.rotor.clone().setX(side * AT.rotor.x)));
  const rotors = rings.flatMap((ring, r) => {
    ring.add(new THREE.Mesh(geometry.hub, hubMat));
    return [1, -1].map(level => {
      const way = level * sides[r];
      const rotor = new THREE.Mesh(way > 0 ? geometry.forward : geometry.reverse, bladeMat);
      rotor.name = 'copter-rotor';
      rotor.position.y = level * ROTOR_GAP / 2;
      ring.add(rotor);
      return { rotor, way };
    });
  });
  // the disc the blades blur into when they turn fast: faint, so the blades stay the picture
  const discMat = new THREE.MeshBasicMaterial({ color: '#2a2d31', transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide });
  const discGeometry = new THREE.RingGeometry(0.28, BLADE, 36, 1).rotateX(-Math.PI / 2);
  const discs = rings.map((ring) => {
    const disc = new THREE.Mesh(discGeometry, discMat);
    disc.name = 'copter-rotor-disc';
    disc.userData.noContact = true;
    disc.castShadow = false;
    ring.add(disc);
    return disc;
  });

  // the air driven down under each ring: a column from just under the lower rotor, opening as it falls
  const wash = downwashMaterial();
  const washGeometry = new THREE.CylinderGeometry(BLADE * 0.95, WASH_RADIUS, WASH_LENGTH, 40, 1, true)
    .translate(0, -WASH_LENGTH / 2 - ROTOR_GAP / 2 - 0.08, 0);
  const washes = rings.map((ring) => {
    const column = new THREE.Mesh(washGeometry, wash.material);
    column.name = 'copter-downwash';
    column.userData.noContact = true;
    column.renderOrder = 2;
    column.visible = false;
    ring.add(column);
    return column;
  });

  // the legs: hung where the cut puts them, each folding up into the belly
  const legs = [
    { mount: group('copter-leg-nose', pelvis, AT.legNose), name: 'leg-nose', fold: -1 },
    ...sides.map((side) => ({ mount: group(side > 0 ? 'copter-leg-left' : 'copter-leg-right', pelvis, AT.legMain.clone().setX(side * AT.legMain.x)), name: side > 0 ? 'leg-left' : 'leg-right', fold: 1 })),
  ];

  const model: MechModel = {
    root, build,
    pelvis, legs: [],
    cabin,
    arms, pods: [],
    mgMuzzles,
    rocketMuzzles,
    jets: [],
    beams: [],
    mats,
  };

  let legsDown = 1;
  model.copter = {
    tilt, pivot: PIVOT_UP, rings,
    get legs() { return legsDown; },
    pose: ({ pitch, roll, spin, legs: down }: CopterPose) => {
      tilt.rotation.set(pitch, 0, roll, 'YXZ');
      for (const { rotor, way } of rotors) rotor.rotation.y = spin * way;
      // fast enough, the blades blur into a faint disc as well
      const rate = Math.abs(spin - (model.copter!.lastSpin ?? spin));
      model.copter!.lastSpin = spin;
      discMat.opacity = Math.min(0.22, Math.max(0, rate - 0.15) * 0.5);
      for (const disc of discs) disc.visible = discMat.opacity > 0.01;
      // the air goes down as the rotors bite, its streaks running with them
      wash.uniforms.strength.value = Math.min(0.32, Math.max(0, rate - 0.12) * 0.45);
      wash.uniforms.flow.value = spin * 0.045;
      for (const column of washes) column.visible = wash.uniforms.strength.value > 0.005;
      if (down !== legsDown) {
        legsDown = down;
        // fold back (the nose leg forward) about the top, then draw up into the bay; gone once away
        for (const leg of legs) {
          leg.mount.rotation.x = leg.fold * (1 - down) * Math.PI * 0.5;
          leg.mount.visible = down > 0.02;
        }
      }
    },
  };

  const dress = (parts: WalkerParts) => {
    const skin = walkerSkin(parts);
    const wear = (bone: THREE.Object3D, name: string) => {
      const part = parts.parts.get(name);
      if (!part) throw new Error(`copter model has no ${name}`);
      const mesh = new THREE.Mesh(part.geometry, skin);
      mesh.name = name;
      mesh.userData.shared = true;
      mesh.castShadow = true;
      mesh.frustumCulled = false;
      bone.add(mesh);
      return part.points;
    };
    const at = wear(pelvis, 'hull');
    splitSilhouette(parts.parts.get('hull')!.geometry, hullSection);
    root.userData.shadowPending = false;
    sides.forEach((side, i) => {
      const name = side > 0 ? 'left' : 'right';
      arms[i].position.copy(at[`laser-${name}`]);
      rings[i].position.copy(at[`rotor-${name}`]);
    });
    pylons.forEach((_, k) => {
      const name = `pylon-${k % 2 === 0 ? 'left' : 'right'}-${k < 2 ? 'out' : 'in'}`;
      rocketMuzzles[k].parent!.position.copy(at[name]);
    });
    for (const leg of legs) {
      leg.mount.position.copy(at[`mount-${leg.name}`]);
      wear(leg.mount, leg.name);
    }
    model.setNightSteel = walkerFinishSwitch(root, skin, mats);
    root.traverse((child) => { if (child instanceof THREE.Mesh) child.frustumCulled = false; });
  };
  const parts = copterParts();
  if (parts) dress(parts);
  else {
    root.userData.shadowPending = true;
    void loadCopterParts().then(dress, (error) => console.warn(error));
  }

  root.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    child.frustumCulled = false;
    if (child.name !== 'copter-rotor-disc' && child.name !== 'copter-downwash') child.castShadow = true;
  });
  root.userData.width = HUNTER_WIDTH;
  root.userData.height = HUNTER_HEIGHT;
  return model;
}
