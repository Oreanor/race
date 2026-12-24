import * as THREE from 'three';
import { modelDeadline } from '../startupVehicles.ts';
import { modelLoader } from '../modelLoader.ts';
import type { Car } from '@/config/vehicle.config';
import { asset } from '@/config/basePath';
import { DINO_PATH, DRAGON_PATH, HUNTER_PATH, POLICE_COPTER_PATH, MECH_PATH, TANK_PATH, BATTLE_TANK_PATH, WORM_PATH } from '@/game/mech/MechSpec';
import { buildWorm } from './wormModel.ts';
import { buildDragon } from './dragonModel.ts';
import { buildDinoMech, buildMech } from '../mech/mechModel.ts';
import { buildTank } from '../mech/tankModel.ts';
import { buildPoliceCopter, loadPoliceCopter } from '../mech/policeCopter.ts';
import { buildCopter } from '../mech/copterModel.ts';
import { buildBattleTank } from '../mech/battleTankModel.ts';
import { loadSculptureParts, type Sculpture } from '../mech/walkerParts.ts';
import { FIGHTER_PATH } from '@/game/Fighter';
import { buildFighter } from './fighterModel.ts';
import { LIZARD_PATH, SPIDER_PATH } from '../../game/Spider.ts';
import { buildLizard } from './lizardModel.ts';
import { buildSpider } from './spiderModel.ts';
import { SAUCER_HULL_LIFT, SAUCER_PATH } from '../../game/Saucer.ts';
import { buildUfo } from '../mech/Ufo.ts';
import { cityHaze } from '../cityHaze.ts';
import { metalSheen, type SheenMatte } from '../metalSheen.ts';
import { distantWheels, fitWheels, ownWheelMaterials, scaleWheels, wheeledModel } from './wheel/carWheels.ts';
import { chromeStacks, partFinish, takeFittings } from './carFinishes.ts';
import { bodyPaint, stockBodyColor, type BodyPaint } from './bodyPaint.ts';
import { registerPaint } from './garagePaint.ts';
import { carFinish } from './carGlass.ts';

/** Holds LMB for a water jet instead of bullets. */
export const WATER_TRUCK_ID = '18';

/**
 * Beacon centres in metres, forward from the middle and down from the model's top.
 * The closed cars already have lenses. The open fire engine carries a pair of
 * round lamps above the first rung of each ladder.
 */
const BEACON_FIT: Record<string, { lights: ('red' | 'blue')[]; forward: number; drop: number; railSpacing?: number; spread?: number; middleDrop?: number }> = {
  '09': { lights: ['red'], forward: 0.15, drop: 0.16 },
  // two red lamps on the rack, the blue one on its mast; the top is the aerial's
  '16': { lights: ['red', 'blue', 'red'], forward: 0, drop: 0.387, spread: 0.544, middleDrop: 0.184 },
  [WATER_TRUCK_ID]: { lights: ['blue', 'blue'], forward: -0.58, drop: 0.066, railSpacing: 1.59 },
  '21': { lights: ['blue'], forward: 0, drop: 0.2 },
  '20': { lights: ['red'], forward: -0.7, drop: 0.14 },
};
/** a lit beacon is a light: twice as bright as white, so it rolls off and blooms (HDR frame) */
const BEACON_GLOW = 2;
const beaconMats = {
  red: new THREE.MeshBasicMaterial({ color: new THREE.Color('#ffb6a9').multiplyScalar(BEACON_GLOW), transparent: true }),
  blue: new THREE.MeshBasicMaterial({ color: new THREE.Color('#2f6dff').multiplyScalar(BEACON_GLOW), transparent: true }),
};
const beaconOffMats = {
  red: new THREE.MeshBasicMaterial({ color: '#5a1a16' }),
  blue: new THREE.MeshBasicMaterial({ color: '#1a2a52' }),
};
function haloTexture(red = false) {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  const tint = red ? '255,82,70' : '255,255,255';
  grad.addColorStop(0.12, red ? 'rgba(255,185,173,0.64)' : 'rgba(255,255,255,0.64)');
  grad.addColorStop(0.35, `rgba(${tint},0.18)`);
  grad.addColorStop(0.65, `rgba(${tint},0.035)`);
  grad.addColorStop(1, `rgba(${tint},0)`);
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}
// (light adds up in any order: one pass, not the back and the front of each apart)
const haloMats = {
  red: new THREE.MeshBasicMaterial({ map: haloTexture(true), opacity: 0.48, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true }),
  blue: new THREE.MeshBasicMaterial({ map: haloTexture(), color: '#3d7bff', transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true }),
};
const haloGeometry = new THREE.PlaneGeometry(1, 1);

const haloParent = new THREE.Quaternion(), haloAxes = new THREE.Matrix4(), haloPos = new THREE.Vector3();
const haloX = new THREE.Vector3(), haloY = new THREE.Vector3(), haloZ = new THREE.Vector3(), haloUp = new THREE.Vector3(0, 1, 0);

const haloLists = new WeakMap<THREE.Scene, { at: number; list: THREE.Object3D[] }>();
const haloChain: THREE.Object3D[] = [];

/** Turn every glow card in `scene` to face `eye` (scene-local). */
export function faceHalos(scene: THREE.Scene, eye: THREE.Vector3, night = 0, now = performance.now()) {
  // The glow cards are looked for a few times a second, not every frame (the walk of the whole
  // scene, every part of every car, was a visible share of the frame): a car that has just
  // come in turns its glows a moment later, one that has gone is skipped below.
  let found = haloLists.get(scene);
  if (!found || now - found.at > 400) {
    const list: THREE.Object3D[] = [];
    scene.traverse((part) => { if (part.userData.beaconPhase != null) list.push(part); });
    haloLists.set(scene, found = { at: now, list });
  }
  const chain = haloChain;
  // Cloned meshes lose onBeforeRender. Drive the actual copies here, keeping
  // shared materials constant across draws even when cars flash out of phase.
  haloMats.red.color.set('#fff2ed').multiplyScalar(1.5 + night * 0.7);
  haloMats.blue.color.set('#286cff').multiplyScalar(2 + night * 4);
  for (const halo of found.list) {
    if (!(halo instanceof THREE.Mesh) || halo.userData.powered === false) continue;
    const color = halo.userData.color as 'red' | 'blue';
    const phase = (now + (halo.parent?.id ?? 0) * 137 + halo.userData.beaconPhase) % 960;
    const flash = phase < 125 || (phase >= 215 && phase < 340);
    if (!halo.userData.halo) {
      halo.material = flash ? beaconMats[color] : beaconOffMats[color];
      continue;
    }
    halo.visible = flash;
    if (!flash) continue;
    haloParent.identity();
    chain.length = 0;
    let shown = true, top: THREE.Object3D | null = halo.parent;
    for (; top && top !== scene; top = top.parent) { if (!top.visible) { shown = false; break; } chain.push(top); }
    // hidden with its car, or taken out of the scene since the list was made
    if (!shown || top !== scene) continue;
    chain.reverse();
    for (const o of chain) o.updateMatrix();
    haloPos.copy(halo.position);
    for (let i = chain.length - 1; i >= 0; i--) haloPos.applyMatrix4(chain[i].matrix);
    for (const o of chain) haloParent.multiply(o.quaternion);
    haloZ.subVectors(eye, haloPos).normalize();
    halo.scale.setScalar(1.1 + night * 0.45);
    haloX.crossVectors(haloUp, haloZ);
    if (haloX.lengthSq() < 1e-8) haloX.set(1, 0, 0); else haloX.normalize();
    haloY.crossVectors(haloZ, haloX);
    haloAxes.makeBasis(haloX, haloY, haloZ);
    halo.quaternion.setFromRotationMatrix(haloAxes).premultiply(haloParent.invert());
  }
}

/** Show/hide police glow and swap lamp materials on a car root. */
export function applyBeaconPower(root: THREE.Object3D, on: boolean) {
  root.traverse((child) => {
    if (child.userData.beaconPhase == null) return;
    child.userData.powered = on;
    if (child.userData.halo) child.visible = on;
    else if (child instanceof THREE.Mesh && child.userData.color) {
      const color = child.userData.color as 'red' | 'blue';
      child.material = on ? beaconMats[color] : beaconOffMats[color];
    }
  });
}

export function addBeacons(root: THREE.Group, car: Car, size: THREE.Vector3, scale: number) {
  const fit = BEACON_FIT[car.id];
  if (!fit) return;
  const { lights } = fit;
  const alongX = size.x >= size.z;
  const top = size.y * scale - fit.drop;
  const along = -fit.forward;
  const spread = fit.railSpacing ?? fit.spread ?? Math.min(size.x, size.z) * scale * 0.26;
  const lens = fit.railSpacing ? new THREE.CylinderGeometry(0.078, 0.094, 0.14, 12) : null;
  lights.forEach((color, i) => {
    const phase = lights.length === 2 ? i * 480 : color === 'blue' ? 480 : 0;
    const offset = (i - (lights.length - 1) / 2) * spread;
    const height = offset === 0 && fit.middleDrop !== undefined ? size.y * scale - fit.middleDrop : top;
    const at = new THREE.Vector3(alongX ? along : offset, height, alongX ? offset : along);
    if (lens) {
      const lamp = new THREE.Mesh(lens, beaconMats[color]);
      lamp.position.copy(at);
      lamp.userData.beacon = true;
      lamp.userData.color = color;
      lamp.userData.beaconPhase = phase;
      root.add(lamp);
    }
    const halo = new THREE.Mesh(haloGeometry, haloMats[color]);
    halo.scale.setScalar(1.6);
    halo.userData.halo = true;
    halo.position.copy(at);
    halo.renderOrder = 9;
    halo.userData.beacon = true;
    halo.userData.color = color;
    halo.userData.beaconPhase = phase;
    root.add(halo);
  });
}

export function disposeObject(object: THREE.Object3D) {
  object.traverse((child) => {
    // The dragon's original parts own the materials. The batch owns its packed buffers and textures.
    if (child instanceof THREE.BatchedMesh) { child.dispose(); return; }
    if (!(child instanceof THREE.Mesh || child instanceof THREE.Line)) return;
    // a copy of a cached car model: its own materials go, the shared geometry and textures stay
    const shared = child.userData.shared === true;
    if (!shared) child.geometry.dispose();
    if (child.userData.beacon && !child.userData.ownMaterial) return;
    const materials = Array.isArray(child.material) ? child.material : [child.material];
    for (const material of materials) {
      if (!shared) for (const value of Object.values(material)) {
        if (value instanceof THREE.Texture && value !== material.envMap) value.dispose();
      }
      material.dispose();
    }
  });
}

/** how many samples along a slanted surface (a bonnet, a roof seen from the chase camera): at 1 they blurred */
const PAINT_ANISOTROPY = 8;
/** Use the full pixel footprint at distance. A negative mip bias made thin decals shimmer. */
function applyPaint<T extends THREE.Material>(material: T, matteAtlas: boolean, body?: BodyPaint): T {
  const prior = material.onBeforeCompile;
  material.onBeforeCompile = function (shader, renderer) {
    prior.call(this, shader, renderer);
    const repaint = body?.compile(shader, this.userData.bodyColor) ?? '';
    if (body?.procedural) {
      shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', repaint)
        .replace('#include <alphahash_fragment>', /* glsl */ `
          if (diffuseColor.a < 1.0) {
            #include <alphahash_fragment>
          }`);
      return;
    }
    shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', /* glsl */ `#ifdef USE_MAP
        vec4 paintTexel = texture2D( map, vMapUv );
        ${repaint}
        ${matteAtlas
          ? 'diffuseColor.rgb *= paintTexel.rgb; float paintMatte = clamp((1.0 - paintTexel.a) * 2.0, 0.0, 1.0);'
          : 'diffuseColor *= paintTexel;'}
      #endif`);
  };
  return material;
}

/**
 * A copy of a body material for one car. A clone leaves the shader patches behind (the paint,
 * the city's haze and sun shadow) while keeping the mark that says the haze is on, so
 * it would never get them again: they are handed over.
 */
function ownMaterial(material: THREE.Material, bodyColor?: THREE.Color) {
  const copy = material.clone();
  if (bodyColor) copy.userData.bodyColor = bodyColor;
  copy.onBeforeCompile = material.onBeforeCompile;
  copy.customProgramCacheKey = material.customProgramCacheKey;
  return copy;
}

/**
 * Every car's paint is lacquered: how much of the street and sky shows in it (metalSheen's
 * coat). Tyres and atlas regions marked matte have their own finish.
 */
// (less than the glass: on the evened bodies the sky's reflection spread over whole panels and washed them white)
const LACQUER = 0.5;
/** the models polished harder or left duller than that, by the model's file */
const LACQUER_OF: Record<string, number> = { 'ford-32-tudor.glb': 1, 'batmobile.glb': 0.55, 'howler.glb': 0.4 };

/** bodies of bare metal: how much of their look is the city in them (metalSheen's amount and mirror) */
const METAL_OF: Record<string, [amount: number, mirror: number]> = { 'vaz2108.glb': [0.34, 0.14] };

/**
 * How high a car's tyres reach (m), by its length: 0.62 m on a small car, a metre on a bus or a
 * lorry. Up to there what is near black in the body's picture is rubber and stays matte.
 */
const tyreTop = (length: number) => Math.min(1.05, Math.max(0.62, length * 0.16));

/** Only a render LOD. Direct queries via updateWorldMatrix (bounds, attachments)
 * still work while hidden. Rejoining the scene traversal refreshes all descendants. */
class CarDetailGroup extends THREE.Group {
  override updateMatrixWorld(force?: boolean) {
    if (!this.visible) {
      this.matrixWorldNeedsUpdate = true;
      return;
    }
    super.updateMatrixWorld(force);
  }
}

function glossy(material: THREE.Material, lacquer: number, matte: SheenMatte, body?: BodyPaint, metal: [number, number] = [0, 0]) {
  const source = material as THREE.MeshStandardMaterial;
  if (body?.procedural) source.map = null;
  const matteAtlas = !!source.map && source.userData.matteAtlas === true;
  if (source.map) source.map.anisotropy = PAINT_ANISOTROPY;
  const paint = new THREE.MeshPhongMaterial({
    map: source.map ?? null,
    // Use one program for the same body in the garage, on the road and during fade-in.
    alphaHash: !!body?.procedural,
    color: source.color ?? new THREE.Color('#ffffff'),
    // a tight glint, as lacquer gives: the bodies' normals are evened (scripts/car-normals.mjs),
    // so it no longer breaks up on them; the wide soft one read as plasticine
    ...carFinish,
    // a softer glint than the glass has: a full one went white over the smooth panels
    specular: new THREE.Color('#8a8f96'),
    // as the model has it: every car's file is two-sided, and a crack in its skin left
    // one-sided showed the street through the car instead of the panel's inside
    side: source.side,
  });
  source.map = null;
  source.dispose();
  if (paint.map || body?.procedural) {
    applyPaint(paint, matteAtlas, body);
    // (farCars: of many colours, unlike the glass, the wheels and the trim)
    paint.userData.livery = true;
  }
  metalSheen(cityHaze(paint), ...metal, lacquer, matte);
  if (body) {
    const priorKey = paint.customProgramCacheKey.bind(paint);
    paint.customProgramCacheKey = () => priorKey() + '|' + body.key;
  }
  if (matteAtlas || body?.matte) {
    const prior = paint.onBeforeCompile;
    const priorKey = paint.customProgramCacheKey.bind(paint);
    paint.onBeforeCompile = function (shader, renderer) {
      prior.call(this, shader, renderer);
      // Diffuse finishes keep scene lighting and shadows as lacquer and glints fade.
      shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', body?.matte === 'diffuse' ? /* glsl */ `
        outgoingLight = mix(outgoingLight, reflectedLight.directDiffuse + reflectedLight.indirectDiffuse + totalEmissiveRadiance, paintMatte);
        #include <opaque_fragment>` : /* glsl */ `
        float matteLight = 1.0;
        #if NUM_HEMI_LIGHTS > 0
          matteLight = min(1.0, dot(hemisphereLights[0].skyColor, vec3(0.2126, 0.7152, 0.0722)));
        #endif
        outgoingLight = mix(outgoingLight, diffuseColor.rgb * matteLight, paintMatte);
        #include <opaque_fragment>`);
    };
    paint.customProgramCacheKey = () => priorKey() + '|matte-paint';
    if (body?.matte !== 'diffuse') paint.userData.flatMatte = true;
  }
  return paint;
}

// Short inner shields where the shell opens into the trunk or engine bay.
// Extents from the nose, half-width and height above the road, in car lengths.
const floorShields: Record<string, number[][]> = {
  'vw-passat-b3.glb': [[0.855, 0.961, 0.166, 0.079]],
  'chevy-taxi.glb': [[0.682, 0.84, 0.112, 0.09], [0.09, 0.25, 0.112, 0.086]],
  'audi-quattro-87.glb': [[0.858, 0.951, 0.134, 0.082]],
};

function sealFloor(model: THREE.Object3D, file: string, box: THREE.Box3) {
  const panels = floorShields[file];
  if (!panels) return;
  const length = box.max.x - box.min.x;
  const middle = (box.min.z + box.max.z) / 2;
  for (const [front, rear, half, height] of panels) {
    const panel = new THREE.Mesh(
      new THREE.BoxGeometry((rear - front) * length, 0.01 * length, half * 2 * length),
      cityHaze(new THREE.MeshPhongMaterial({ color: 0x121418, specular: 0x030303 })),
    );
    panel.name = 'underbody';
    panel.position.set(box.min.x + (front + rear) * 0.5 * length, box.min.y + height * length, middle);
    model.add(panel);
  }
}

/** `object`: a car as it stands in the game, in metres, its floor at 0; `length` (m) sizes its tyres. */
function polish(object: THREE.Object3D, length: number, path = '') {
  const file = path.slice(path.lastIndexOf('/') + 1);
  const lacquer = LACQUER_OF[file] ?? LACQUER;
  const coarsePaint = path.includes('/lod/');
  const top = tyreTop(length);
  object.updateMatrixWorld(true);
  object.traverse((child) => {
    // built wheels come with their own finishes
    if (!(child instanceof THREE.Mesh) || child.userData.wheelStyle || child.userData.distantWheels) return;
    // the height of a point of this mesh over the floor: the second row of its place in the car
    const place = child.matrixWorld.elements;
    const matte = { floor: new THREE.Vector4(place[1], place[5], place[9], place[13]), top };
    const current = Array.isArray(child.material) ? child.material : [child.material];
    const body = bodyPaint(file, child.matrixWorld, length, coarsePaint);
    const next = current.map((material) => partFinish(material.name, file) ?? glossy(material, lacquer, matte, body, METAL_OF[file]));
    child.material = Array.isArray(child.material) ? next : next[0];
  });
}

/**
 * A stand-in wearing a car's paint, to compile its shader before the model is in: every painted body
 * has one of its own, and they are the slowest of all to compile. The program goes by the paint and
 * not by the shape. None for a car whose paint is a picture or a common finish.
 */
export function paintSample(path: string) {
  const file = path.slice(path.lastIndexOf('/') + 1);
  const body = bodyPaint(file, new THREE.Matrix4(), 1);
  if (!body?.procedural) return null;
  const paint = glossy(new THREE.MeshStandardMaterial({ side: THREE.DoubleSide }), LACQUER_OF[file] ?? LACQUER,
    { floor: new THREE.Vector4(0, 1, 0, 0), top: 1 }, body, METAL_OF[file]);
  return new THREE.Mesh(new THREE.PlaneGeometry(), paint);
}

/**
 * Every car model is decoded once per page: the GLB fetch is cached by the browser, but
 * GLTFLoader re-parses the file each call, and parked traffic re-asks for a spot as it
 * streams past the car — without this that is a fresh 1 MB parse every few seconds.
 */
const models = new Map<string, Promise<THREE.Group>>();
const failed = new WeakSet<Promise<THREE.Group>>();

/** Only explicit startup retries bypass the normal traffic cooldown. */
export function retryFailedModel(car: Car, level: 'near' | 'mid' | 'far') {
  const path = level === 'near' ? car.path : level === 'mid' ? midPath(car.path) : farPath(car.path);
  const entry = models.get(path);
  if (entry && failed.has(entry)) models.delete(path);
}

/**
 * The far stand-in of a model (public/models/lod: the same car simplified to ~12% of its
 * triangles, a 256 px texture; made with gltf-transform simplify + resize). A car past
 * FAR_AT is a few dozen pixels: its 30 000 triangles were as many as all the roads.
 */
const farPath = (path: string) => path.replace('/models/', '/models/lod/');
/**
 * The middle level (public/models/mid, scripts/car-mid-lod.mjs): the own model at ~22% of its
 * triangles, with the far stand-in's one-draw wheels. Between MID_AT and FAR_AT a car is 30-100 px
 * long: its own model's 20-28 thousand triangles and 8-16 wheel draws were not to be seen there.
 */
const midPath = (path: string) => path.replace('/models/', '/models/mid/');
/** past this (m from the camera) a car shows its far stand-in, and nearer than NEAR_AT the middle model again */
// (at 70 / 60 m the swap could be seen: twice as far it cannot)
const FAR_AT = 140;
const NEAR_AT = 120;
/** past this a car shows its middle model, and nearer than CLOSE_AT its own again */
const MID_AT = 45;
const CLOSE_AT = 38;
/** a model not yet in starts loading this much nearer (m) than it is shown: it takes a moment to come */
const MID_LOAD_AT = FAR_AT + 60;
const NEAR_LOAD_AT = MID_AT + 30;
/** Multiplies the existing car LOD distances. 1 keeps Medium. */
let lodScale = 1;
export function setCarLodScale(scale: number) {
  lodScale = Number.isFinite(scale) && scale > 0 ? scale : 1;
}
/** 0 the car's own model, 1 the middle one, 2 the far stand-in */
type Level = 0 | 1 | 2;
type Detail = {
  /** null: not loaded yet (loadCar's nearLater), until the car comes within NEAR_LOAD_AT */
  near: THREE.Object3D | null;
  /** null: not loaded yet (till MID_LOAD_AT) */
  mid: THREE.Object3D | null;
  far: THREE.Object3D;
  /** the level the distance asks for, and the one shown (the nearest of those loaded) */
  wanted: Level;
  shown: Level;
  /** what the late models are loaded for, and a load under way */
  car?: Car;
  loading?: Promise<void> | null;
  retryAt?: number;
};

/** The level for `distance` (m), with some slack round each swap so that it does not flicker. */
function wantedLevel(was: Level, distance: number): Level {
  if (was === 2 ? distance > NEAR_AT * lodScale : distance > FAR_AT * lodScale) return 2;
  return (was === 0 ? distance > MID_AT * lodScale : distance > CLOSE_AT * lodScale) ? 1 : 0;
}

/** Of the models loaded, the one nearest to the level wanted: rather more detail than less. */
function shownLevel(lod: Detail): Level {
  if (lod.wanted === 2) return 2;
  if (lod.wanted === 1) return lod.mid ? 1 : lod.near ? 0 : 2;
  return lod.near ? 0 : lod.mid ? 1 : 2;
}

/** The model still missing that the car's distance (m) asks to load, if any. */
function missingLevel(lod: Detail, distance: number): Level | null {
  if (!lod.car || lod.loading || performance.now() < (lod.retryAt ?? 0)) return null;
  const near = !lod.near && distance < NEAR_LOAD_AT * lodScale, mid = !lod.mid && distance < MID_LOAD_AT * lodScale;
  // the one wanted now first
  if (mid && lod.wanted !== 0) return 1;
  return near ? 0 : mid ? 1 : null;
}
/** a car's models (see carDetail), by the model copy loadCar returned */
const detail = new WeakMap<THREE.Object3D, Detail>();
/**
 * Told when a car's own model came in late (loadCar's nearLater) and was put in its copy
 * (`root`), hidden: what was done to the copy when it was installed (the haze, a fade still
 * under way, the char of a wreck, the shadow's outline) is to be done to it too.
 */
let nearArrived: ((root: THREE.Object3D, near: THREE.Object3D) => void) | null = null;
export function onNearModel(listener: typeof nearArrived) {
  nearArrived = listener;
  return () => { if (nearArrived === listener) nearArrived = null; };
}

function build(car: Car, path: string, beacons: boolean) {
  let built = models.get(path);
  if (!built && path === MECH_PATH) {
    // built in code, standing still in its stock parts (the showroom, other players)
    const model = buildMech();
    // no lamp beams or jet flames on a mech standing still: hidden, they still counted in its
    // bounds (16 m of beam ahead) and the showroom spun it round a point far in front of it
    for (const beam of model.beams) beam.removeFromParent();
    for (const jet of model.jets) { jet.flame.removeFromParent(); jet.core.removeFromParent(); }
    // Static previews never change arms. Object3D.clone serializes userData to JSON,
    // which would encode the 4K skin for every material on both elbows.
    for (const elbow of model.elbows ?? []) delete elbow.userData.skin;
    const root = new THREE.Group();
    root.add(model.root);
    root.userData.width = model.root.userData.width;
    built = Promise.resolve(root);
    models.set(path, built);
  }
  if (!built) {
    const manager = new THREE.LoadingManager();
    const work = modelLoader(manager).loadAsync(asset(path)).then(async (gltf) => {
      const model = gltf.scene, fittings = takeFittings(model);
      const wheeled = wheeledModel(path);
      if (wheeled) {
        try { await fitWheels(model, wheeled); }
        catch (error) { console.error(`No wheels for ${path}`, error); }
      } else if (path.includes('/lod/') || path.includes('/mid/')) {
        // the middle model's tyres are rounder and their faces shaded as the real ones (10-30 px
        // across, against a few)
        const name = path.slice(path.lastIndexOf('/') + 1, -4);
        const geometry = path.includes('/mid/') ? distantWheels(model, name, 16, 4) : distantWheels(model, name);
        if (geometry) {
          const wheels = new THREE.Mesh(geometry, cityHaze(new THREE.MeshPhongMaterial({ vertexColors: true, specular: 0x080808 })));
          wheels.userData.distantWheels = true;
          model.add(wheels);
        }
      }
      const box = new THREE.Box3().setFromObject(model);
      const size = box.getSize(new THREE.Vector3());
      const center = box.getCenter(new THREE.Vector3());
      const scale = car.length / Math.max(size.x, size.z);
      model.position.set(-center.x, -box.min.y, -center.z);
      chromeStacks(path, fittings, box);
      if (fittings.length) model.add(...fittings);
      const group = new CarDetailGroup();
      group.name = 'car-model';
      // which of the car's models this is: its own, the middle one or the far stand-in (the stands tell them apart by it)
      group.userData.detail = path.includes('/lod/') ? 'far' : path.includes('/mid/') ? 'mid' : 'near';
      group.add(model);
      group.scale.setScalar(scale);
      const root = new THREE.Group();
      root.add(group);
      root.rotation.y = car.yaw;
      polish(root, car.length, path);
      if (group.userData.detail === 'near') sealFloor(model, path.slice(path.lastIndexOf('/') + 1), box);
      scaleWheels(root, scale);
      if (beacons) addBeacons(root, car, size, scale);
      root.userData.roadModel = car.path;
      root.userData.width = Math.min(size.x, size.z) * scale;
      root.userData.height = size.y * scale;
      return root;
    });
    built = modelDeadline(work, () => manager.abort());
    models.set(path, built);
    // Keep concurrent consumers on one request, including a brief cooldown
    // after failure. The next selection can then recover without a page reload.
    const attempt = built;
    void attempt.catch(() => {
      failed.add(attempt);
      setTimeout(() => { if (models.get(path) === attempt) models.delete(path); }, 3000);
    });
  }
  return built;
}

/** A copy with its own materials; the geometry and textures stay shared with the cached model. */
function ownCopy(source: THREE.Group, bodyColor?: THREE.Color) {
  const copy = source.clone(true);
  if (bodyColor) registerPaint(copy, bodyColor);
  const own = (material: THREE.Material) => ownMaterial(material, bodyColor);
  const wheelSets = new Map<string, THREE.Material[]>();
  copy.traverse((child) => {
    if (!(child instanceof THREE.Mesh) || child.userData.beacon) return;
    if (!ownWheelMaterials(child, wheelSets)) child.material = Array.isArray(child.material) ? child.material.map(own) : own(child.material);
    child.userData.shared = true;
  });
  return copy;
}

const SCULPTURES: Partial<Record<string, Sculpture>> = {
  [MECH_PATH]: 'walker', [TANK_PATH]: 'tank', [BATTLE_TANK_PATH]: 'battleTank', [HUNTER_PATH]: 'copter',
};
/** The body a vehicle built in code is dressed in, if it has one in a file. */
export const sculptureOf = (path: string) => SCULPTURES[path];

/**
 * A car model. `withFar`: also its far stand-in, hidden until carDetail switches to it
 * (traffic and other players; our own car and the showroom are always near). Both sit in
 * the one root, so fading in, a hit's flash and the char of a wreck reach either.
 */
export async function loadCar(car: Car, withFar = false, accent?: string, nearLater = false) {
  if (car.path === DINO_PATH) return buildDinoMech(car.color, accent).root;
  if (car.path === DRAGON_PATH) return buildDragon(car.color, accent, { standing: true }).root;
  if (car.path === WORM_PATH) return buildWorm().root;
  if (car.path === FIGHTER_PATH) return buildFighter(car.color, accent);
  if (car.path === SPIDER_PATH) return buildSpider(car.color, accent).root;
  if (car.path === LIZARD_PATH) return buildLizard(car.color, accent).root;
  // Previews are cloned or measured as soon as this resolves. A body attached
  // later to the original rig would be missing from the copy or its bounds.
  const body = sculptureOf(car.path);
  if (body) await loadSculptureParts(body);
  if (car.path === TANK_PATH || car.path === BATTLE_TANK_PATH) {
    const model = car.path === TANK_PATH ? buildTank(car.color, accent) : buildBattleTank(car.color, accent);
    for (const beam of model.beams) beam.visible = false;
    return model.root;
  }
  if (car.path === POLICE_COPTER_PATH) {
    await loadPoliceCopter();
    return buildPoliceCopter(car.color).root;
  }
  // the Hunter standing on its legs, its rotors still
  if (car.path === HUNTER_PATH) {
    const model = buildCopter(car.color, accent);
    for (const beam of model.beams) beam.visible = false;
    model.copter?.pose({ pitch: 0, roll: 0, spin: 0.4, legs: 1 });
    return model.root;
  }
  if (car.path === SAUCER_PATH) {
    const { hull, beam, lightning } = buildUfo(accent ? { primary: car.color, accent } : undefined);
    disposeObject(beam);
    lightning.forEach(disposeObject);
    hull.position.y = SAUCER_HULL_LIFT;
    hull.userData.width = car.length;
    return hull;
  }
  // Traffic: the far stand-in only, the middle model and the car's own when it first comes near
  // (carDetail). Every road model's own (its full paint and detailed wheels) used to be
  // loaded for every car spawned, from a plane too, where none ever comes within 140 m. Not for
  // a car with beacons on its roof: they are on its own model.
  if (nearLater && withFar && car.path !== MECH_PATH && !BEACON_FIT[car.id]) {
    try {
      const copy = ownCopy(await build(car, farPath(car.path), false));
      const far = copy.getObjectByName('car-model');
      if (far) {
        detail.set(copy, { near: null, mid: null, far, wanted: 2, shown: 2, car, loading: null });
        return copy;
      }
    } catch {
      // no stand-in for this model: its own, as for any other car
    }
  }
  // a copy for every car: its own materials (it fades in, flashes when hit, chars when
  // blown up — alone), the geometry and textures shared with the cached model
  // The showroom and player get a live uniform per copy. Traffic keeps its factory livery.
  const stock = !withFar && stockBodyColor(car.path);
  const copy = ownCopy(await build(car, car.path, true), stock ? new THREE.Color(stock) : undefined);
  if (!withFar || car.path === MECH_PATH) return copy;
  // other players and cars with beacons: all their models at once (the haze, the fade and the
  // rest are done to the whole copy when it is put in, so a model coming late would miss them)
  const [far, mid] = await Promise.all([farPath, midPath].map(level => build(car, level(car.path), false)
    .then(model => ownCopy(model).getObjectByName('car-model') ?? null, () => null)));
  const near = copy.getObjectByName('car-model');
  // no stand-in for this model: it stays as it is
  if (!far || !near) return copy;
  for (const model of [far, mid]) if (model) {
    model.visible = false;
    copy.add(model);
  }
  detail.set(copy, { near, mid, far, wanted: 0, shown: 0 });
  return copy;
}

/** A car's far stand-in alone, as traffic shows it first (null: a car built in code, with none). */
export async function loadFarCar(car: Car) {
  if (!car.path.endsWith('.glb')) return null;
  return ownCopy(await build(car, farPath(car.path), false));
}

/**
 * Fetch and set up (parse, wheels, windows) a car's files ahead: its own model and, for traffic,
 * the middle and far ones. Only the shared cache is filled; the copies come later from loadCar etc.
 * A failure is left for those to retry.
 */
export async function fetchCarModels(car: Car, levels: { near?: boolean; lower?: boolean }) {
  if (!car.path.endsWith('.glb') || car.path === MECH_PATH) return;
  const work: Promise<unknown>[] = [];
  if (levels.near) work.push(build(car, car.path, true));
  if (levels.lower) work.push(build(car, midPath(car.path), false), build(car, farPath(car.path), false));
  await Promise.allSettled(work);
}

/** A car's middle model alone, as traffic shows it between MID_AT and FAR_AT (null: none for it). */
export async function loadMidCar(car: Car) {
  if (!car.path.endsWith('.glb') || car.path === MECH_PATH) return null;
  return ownCopy(await build(car, midPath(car.path), false));
}

/** Pick again each frame so moving away or removing a car cancels its request.
 * Keep showing what is in while closer cars get their more detailed models, one load at a time. */
export class NearCarBudget {
  private closest = Infinity;
  private root?: THREE.Object3D;
  private lod?: Detail;
  private level: Level = 0;

  /**
   * Asks for the load of `level` (missingLevel): one a frame is made, the nearest car's of those
   * that need it to be shown as their distance asks, before any loaded ahead.
   */
  want(root: THREE.Object3D, lod: Detail, distance: number, level: Level) {
    const rank = level === lod.wanted ? distance : distance + 1e6;
    if (rank >= this.closest) return;
    this.closest = rank;
    this.root = root;
    this.lod = lod;
    this.level = level;
  }

  flush() {
    const { root, lod } = this;
    this.closest = Infinity;
    this.root = this.lod = undefined;
    if (root && lod?.car && !lod.loading) loadLevel(root, lod, lod.car, this.level);
  }
}

/** The car's own model, its middle one or its far stand-in for the car model(s) in `holder`, by the distance to the camera (m). */
export function carDetail(holder: THREE.Object3D, distance: number, budget?: NearCarBudget) {
  for (const child of holder.children) {
    const lod = detail.get(child);
    if (!lod) continue;
    lod.wanted = wantedLevel(lod.wanted, distance);
    const missing = missingLevel(lod, distance);
    if (missing != null) {
      if (budget) budget.want(child, lod, distance, missing);
      else loadLevel(child, lod, lod.car!, missing);
    }
    const shown = shownLevel(lod);
    if (shown === lod.shown) continue;
    lod.shown = shown;
    if (lod.near) lod.near.visible = shown === 0;
    if (lod.mid) lod.mid.visible = shown === 1;
    lod.far.visible = shown === 2;
  }
}

/** The middle model of the car in `holder` while its own is shown: a tenth of the triangles for a shadow seen from afar. */
export function lighterBody(holder: THREE.Object3D) {
  for (const child of holder.children) {
    const lod = detail.get(child);
    if (!lod) continue;
    if (lod.shown !== 0 || !lod.mid) return null;
    lod.mid.userData.standIn = true;
    return lod.mid;
  }
  return null;
}

/** Whether the car model(s) in `holder` show their own model: further off their built wheels are hidden, and not worth turning. */
export function showsNear(holder: THREE.Object3D) {
  for (const child of holder.children) if ((detail.get(child)?.shown ?? 0) !== 0) return false;
  return true;
}

/** Whether the car model(s) in `holder` show their far stand-in (its lamps sit a little apart from the others'). */
export function showsFar(holder: THREE.Object3D) {
  for (const child of holder.children) if (detail.get(child)?.shown === 2) return true;
  return false;
}

/** The copy of a car model in `holder`, if it shows its far stand-in now; null while it shows a nearer one. */
export function farCopyIn(holder: THREE.Object3D) {
  for (const child of holder.children) {
    const lod = detail.get(child);
    if (lod) return lod.shown === 2 ? child : null;
  }
  return null;
}

/** The far stand-in in such a copy. */
export const farStandIn = (copy: THREE.Object3D) => detail.get(copy)!.far;

/** The car's own model (level 0) or its middle one (1) into its copy, hidden: carDetail shows it on its next call. */
function loadLevel(root: THREE.Object3D, lod: Detail, car: Car, level: Level) {
  const path = level === 0 ? car.path : midPath(car.path);
  lod.loading = build(car, path, level === 0).then((source) => {
    lod.loading = null;
    // gone meanwhile (the car driven off or blown away and let go): no longer in a scene
    let top = root;
    while (top.parent) top = top.parent;
    if (!(top as THREE.Scene).isScene) return;
    const model = ownCopy(source).getObjectByName('car-model');
    if (!model) return;
    model.visible = false;
    root.add(model);
    if (level === 0) lod.near = model;
    else lod.mid = model;
    nearArrived?.(root, model);
  }).catch((error: unknown) => {
    lod.loading = null;
    console.error(`Failed to load ${path}`, error);
    lod.retryAt = performance.now() + 5000; // go on with the models there are and retry only if still close
  });
}

export function fallbackCar(color: string) {
  const root = new THREE.Group();
  const body = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.65, 4.2), cityHaze(new THREE.MeshStandardMaterial({ color })));
  body.position.y = 0.7;
  root.add(body);
  const top = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.65, 2), cityHaze(new THREE.MeshStandardMaterial({ color: '#5a7475' })));
  top.position.set(0, 1.3, -0.2);
  root.add(top);
  for (const x of [-0.9, 0.9]) for (const z of [-1.3, 1.3]) {
    const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.35, 0.25, 16), cityHaze(new THREE.MeshStandardMaterial({ color: '#232b2b', roughness: 0.85, metalness: 0 })));
    wheel.rotation.z = Math.PI / 2;
    wheel.position.set(x, 0.35, z);
    root.add(wheel);
  }
  polish(root, 4.2);
  return root;
}
