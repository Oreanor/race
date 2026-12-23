import * as THREE from 'three';
import { modelLoader } from './modelLoader.ts';
import { holdStartup } from './startupAssets.ts';
import { railModels, trainPaint, type RailModel as ModelName } from './trainPaint.ts';
import type { MapLayer, ThreeMap } from '@/world3d/map/ThreeMap';
import { mercatorPerMeter, mercatorX01, mercatorY01 } from '@/world3d/map/camera';
import { simpleLit, standaloneUniforms, type SimpleLitUniforms } from '@/world3d/map/simpleLit';
import { MOVING_SHADOW_LAYER, SUN_SHADOW, shadowUniforms, type ShadowUniforms } from '@/world3d/map/sunShadow';
import { SKY_LIGHT, skyUniforms } from '@/world3d/map/shaders/skyLight';
import type { CarPose } from '@/game/Trains';
import type { Position } from '@/game/VehicleController';
import { asset } from '@/config/basePath';

// Trains and trams in our one scene. Rail cars and trams are the GLB models
// (a locomotive with wagons, or a modern / vintage tram), one InstancedMesh
// per model part; until a model loads, cars fall back to instanced boxes.

const MAX = 80;

/** Only the live prefix of the train batch changed. An off-screen frame
 * can skip the upload entirely, so replace any pending range. */
function updateCars(mesh: THREE.InstancedMesh, count: number) {
  mesh.count = count;
  mesh.visible = count > 0;
  if (!count) return;
  // The matrices are relative to the moving camera origin. A stale bound
  // can hide a train after a turn or an LOD swap. Include only live cars.
  mesh.computeBoundingSphere();
  const matrix = mesh.instanceMatrix;
  matrix.clearUpdateRanges();
  matrix.addUpdateRange(0, count * matrix.itemSize);
  matrix.needsUpdate = true;
  const color = mesh.instanceColor;
  if (color) {
    color.clearUpdateRanges();
    color.addUpdateRange(0, count * color.itemSize);
    color.needsUpdate = true;
  }
}
/** every rail car model is scaled to this height (they keep their proportions; lengths differ) */
const RAIL_CAR_HEIGHT = 4.3;
/**
 * Models whose bounds reach above the car body: the modern locomotive's pantographs
 * add about a fifth to its height, so fitted to RAIL_CAR_HEIGHT its body came out lower
 * than the coaches behind it.
 */
const TALLER: Partial<Record<string, number>> = { lead: 1.2 };

/** models drawn facing the other way: turned so their front leads */
const BACKWARDS = new Set<ModelName>(['leadOld']);

type Part = { size: [number, number, number]; at: number; color: string; tint?: boolean };
// box stand-ins: width (m), height (m), length (fraction of the car); `at` = height of the centre
const PARTS: Part[] = [
  { size: [2.5, 0.5, 0.94], at: 0.55, color: '#2d3236' }, // underframe and bogies
  { size: [2.9, 2.4, 1], at: 2.0, color: '#ffffff', tint: true }, // body (per-car colour)
  { size: [2.94, 0.75, 0.9], at: 2.45, color: '#26323b' }, // window band
  { size: [2.6, 0.35, 0.96], at: 3.35, color: '#8f979c' }, // roof
];
const COLORS: Record<string, { lead: string; car: string }> = {
  rail: { lead: '#c8372d', car: '#d9dde0' },
  tram: { lead: '#f2c230', car: '#f2c230' },
};

/** Stable 0..1 from a string. */
function hash(text: string) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return ((h >>> 0) % 10000) / 10000;
}

/**
 * Which model a rail / tram car shows. A consist is either modern or vintage
 * (about one in three). Trains are passenger or freight with a locomotive;
 * trams use the same car model for every unit in the consist.
 */
/** A vintage consist (old locomotive / wagons / tram): about one in three. */
export function isVintageTrain(trainId: string) {
  return ONLY_VINTAGE || hash(`${trainId}:age`) < 0.33;
}

/** Force every consist vintage (false = mix, ~1 in 3 vintage). */
const ONLY_VINTAGE = false;

function modelFor(car: Pick<CarPose, 'trainId' | 'index' | 'kind'>): ModelName {
  const vintage = isVintageTrain(car.trainId);
  if (car.kind === 'tram') return vintage ? 'tramOld' : 'tram';
  const passenger = hash(car.trainId) < 0.5;
  if (car.index === 0) return vintage ? 'leadOld' : 'lead';
  if (vintage) return passenger ? 'passengerOld' : 'cargoOld';
  if (passenger) return 'passenger';
  return hash(`${car.trainId}:${car.index}`) < 0.5 ? 'cargo' : 'tank';
}

/** Apply local paint before lighting and world haze after lighting. */
function hazed(material: THREE.Material, world: SimpleLitUniforms, name: ModelName) {
  const m = material.clone();
  m.onBeforeCompile = (shader) => {
    trainPaint(shader, name);
    Object.assign(shader.uniforms, { uCameraPos: world.uCameraPos, uFogColor: world.uFogColor, uFogNear: world.uFogNear, uFogFar: world.uFogFar }, skyUniforms);
    // In a house's shade as everything else is. Only the still maps: what is drawn for it into the
    // map of what moves is a plain box round it, and it would lie in its own shadow.
    shader.uniforms.uSun = world.uSun;
    for (const name of Object.keys(shadowUniforms()) as (keyof ShadowUniforms)[]) shader.uniforms[name] = world[name];
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vHazeWorld;')
      .replace('#include <project_vertex>', `#include <project_vertex>
        vec4 hazeAt = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          hazeAt = instanceMatrix * hazeAt;
        #endif
        vHazeWorld = (modelMatrix * hazeAt).xyz;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vHazeWorld;\nuniform vec3 uCameraPos;\nuniform vec3 uFogColor;\nuniform float uFogNear;\nuniform float uFogFar;\nuniform vec3 uSun;\n' + SKY_LIGHT + SUN_SHADOW)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        float sunSeen = sunShadowStill(vHazeWorld, normalize(inverseTransformDirection(normal, viewMatrix)));
        reflectedLight.directDiffuse *= sunSeen;
        reflectedLight.directSpecular *= sunSeen;`)
      // in linear light before the colour-space write, as the city's fog (uFogColor is sRGB)
      .replace('#include <tonemapping_fragment>', `float haze = smoothstep(uFogNear, uFogFar, distance(vHazeWorld, uCameraPos));
        gl_FragColor.rgb = mix(gl_FragColor.rgb, skyLight(normalize(vHazeWorld - uCameraPos)), haze);
        #include <tonemapping_fragment>`);
  };
  m.customProgramCacheKey = () => 'rail-paint-hazed';
  return m;
}

type ModelParts = { meshes: THREE.InstancedMesh[]; base: THREE.Matrix4[]; length: number; width: number };

// Full model bounds at RAIL_CAR_HEIGHT, in metres. Train simulation must know the
// spacing before any model loads, even if a consist stays distant for the whole trip.
const LENGTHS: Record<ModelName, number> = {
  lead: 14.833529, passenger: 15.189069, cargo: 12.492800, tank: 11.338629,
  leadOld: 11.287758, passengerOld: 14.793553, cargoOld: 10.026601, tram: 12.204938, tramOld: 6.574606,
};

/**
 * A car farther than this from us (m) is drawn as its stand-in (~12% of the triangles,
 * within a quarter of a metre of the shape); past TRAIN_HIDE it is in the fog and not drawn.
 * Every car of every train was drawn in full (20 000-30 000 triangles), behind us too.
 */
const TRAIN_FAR = 200;
const TRAIN_HIDE = 2000;
/** Farther than this (m) a car's shadow is past the map of what moves. */
const TRAIN_SHADE = 300;

export function trainsLayer(): MapLayer & {
  scene: THREE.Scene;
  placement: THREE.Matrix4;
  fuse: (world?: SimpleLitUniforms) => void;
  setCars: (cars: CarPose[], origin: Position, terrain: boolean, fitLength?: boolean) => void;
  /** a rail car's length as drawn, independent of which detail level is loaded */
  carLength: (trainId: string, index: number, kind: string) => number | null;
  /** Height along the physical car, from original back (0) to front (1). */
  carAltitude: (trainId: string, index: number, along?: number) => number | null;
} {
  let map: ThreeMap | null = null;
  /** Last drawn height of each physical car end, keyed in the original orientation. */
  let heights = new Map<string, number>();
  const scene = new THREE.Scene();
  let uniforms = standaloneUniforms();
  const box = new THREE.BoxGeometry(1, 1, 1);
  const boxes = PARTS.map((part) => {
    const mesh = new THREE.InstancedMesh(box, simpleLit(part.color, uniforms), MAX);
    mesh.count = 0;
    if (part.tint) mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 3), 3);
    scene.add(mesh);
    return mesh;
  });
  // A rail car shades the ground as the box it is: twelve triangles, not its model's twenty thousand.
  const shade = new THREE.InstancedMesh(box, new THREE.MeshBasicMaterial(), MAX);
  shade.count = 0;
  shade.visible = false;
  shade.layers.set(MOVING_SHADOW_LAYER);
  scene.add(shade);
  const models = new Map<ModelName, ModelParts>();
  /** the models' own materials: their face side follows the world's */
  const modelMaterials: THREE.Material[] = [];
  const distant = new Map<ModelName, ModelParts>();
  const requested = new Set<string>();
  const loader = modelLoader();
  let disposed = false;
  let releaseStartup: (() => void) | undefined;
  let warmMaterial: THREE.Material | undefined;

  async function prepareRailPaint() {
    // The vehicle layer attaches the scene lights later in the same load event.
    await Promise.resolve();
    if (disposed || !map) return;
    // All rail GLBs share this instanced program. Model selection is a uniform.
    // Keep its material alive, but leave the models themselves demand-loaded.
    warmMaterial = hazed(new THREE.MeshStandardMaterial(), uniforms, 'lead');
    warmMaterial.side = map.faceSide;
    const sample = new THREE.InstancedMesh(box, warmMaterial, 0);
    try {
      await map.prepareObject(sample);
    } finally {
      sample.dispose();
    }
  }

  /** Each model: its parts as instanced meshes, RAIL_CAR_HEIGHT tall, long side along +z, wheels at y = 0. */
  function loadModel(name: ModelName, far: boolean) {
    const url = `/models/trains/${far ? 'lod/' : ''}${railModels[name]}`;
    if (disposed || requested.has(url)) return;
    requested.add(url);
    loader.loadAsync(asset(url)).then(gltf => {
      if (disposed) return;
      const root = gltf.scene;
      root.updateMatrixWorld(true);
      const bounds = new THREE.Box3().setFromObject(root);
      const size = bounds.getSize(new THREE.Vector3());
      const center = bounds.getCenter(new THREE.Vector3());
      const scale = (RAIL_CAR_HEIGHT * (TALLER[name] ?? 1)) / size.y;
      // long side → +z (the car's forward), centred, standing on y = 0
      const normalise = new THREE.Matrix4()
        .makeRotationY((size.x >= size.z ? -Math.PI / 2 : 0) + (BACKWARDS.has(name) ? Math.PI : 0))
        .multiply(new THREE.Matrix4().makeScale(scale, scale, scale))
        .multiply(new THREE.Matrix4().makeTranslation(-center.x, -bounds.min.y, -center.z));
      const parts: ModelParts = { meshes: [], base: [], length: Math.max(size.x, size.z) * scale,
        width: Math.min(size.x, size.z) * scale };
      root.traverse((node) => {
        const mesh = node as THREE.Mesh;
        if (!mesh.isMesh) return;
        const material = hazed(mesh.material as THREE.Material, uniforms, name);
        // the models are double-sided with an inner skin under the outer one: drawn both
        // ways the two fight over depth in big diagonal patches. One side only (the
        // world's, as the projection may mirror) — the inner skin is culled.
        material.side = map?.faceSide ?? THREE.FrontSide;
        modelMaterials.push(material);
        const instanced = new THREE.InstancedMesh(mesh.geometry, material, MAX);
        instanced.count = 0;
        scene.add(instanced);
        parts.meshes.push(instanced);
        parts.base.push(normalise.clone().multiply(mesh.matrixWorld));
      });
      (far ? distant : models).set(name, parts);
      map?.triggerRepaint();
    }).catch(error => {
      console.warn(`Train model ${url} did not load`, error);
      if (far) loadModel(name, false);
      else loadModel(name, true);
    });
  }

  const place = new THREE.Matrix4();
  const object = new THREE.Object3D();
  object.rotation.order = 'YXZ';
  const local = new THREE.Matrix4();
  const shadeSize = new THREE.Vector3();
  const color = new THREE.Color();
  const counts = new Map<ModelName, number>();
  const farCounts = new Map<ModelName, number>();

  return {
    id: 'trains',
    type: 'custom',
    scene,
    placement: place,
    fuse(world) {
      if (!world) return;
      uniforms = world;
      boxes.forEach((mesh, p) => {
        (mesh.material as THREE.Material).dispose();
        mesh.material = simpleLit(PARTS[p].color, uniforms);
      });
    },
    setCars(cars, origin, terrain, fitLength) {
      const side = map?.faceSide;
      if (side != null) for (const m of modelMaterials) if (m.side !== side) { m.side = side; m.needsUpdate = true; }
      const perMeter = mercatorPerMeter(origin[1]);
      // scene: x east, y up, z south, meters around `origin` → mercator 0..1
      place.set(
        perMeter, 0, 0, mercatorX01(origin[0]),
        0, 0, perMeter, mercatorY01(origin[1]),
        0, perMeter, 0, 0,
        0, 0, 0, 1,
      );
      const toLocal = (p: Position) => [(mercatorX01(p[0]) - mercatorX01(origin[0])) / perMeter, (mercatorY01(p[1]) - mercatorY01(origin[1])) / perMeter];
      // each car end keeps its last height as a hint, like the player's car: on a
      // bridge it stays on the deck, under an overpass it stays on the ground
      const seen = new Map<string, number>();
      let ahead = '';
      let previousTrain = '';
      const ground = (p: Position, key: string) => {
        // a car seen for the first time takes the hint from the car ahead
        const y = terrain ? map?.groundAt(p, heights.get(key) ?? heights.get(ahead) ?? null) ?? 0 : 0;
        seen.set(key, y);
        return y + 0.1;
      };
      counts.clear();
      farCounts.clear();
      let boxCount = 0, shadeCount = 0;
      for (const car of cars) {
        if (car.trainId !== previousTrain) ahead = '';
        previousTrain = car.trainId;
        const [fx, fz] = toLocal(car.front);
        const [bx, bz] = toLocal(car.back);
        const id = car.trainId + ':' + car.index;
        const frontKey = id + (car.reversed ? 'b' : 'f');
        const backKey = id + (car.reversed ? 'f' : 'b');
        const fy = ground(car.front, frontKey);
        ahead = frontKey;
        const by = ground(car.back, backKey);
        ahead = backKey;
        const length = Math.hypot(fx - bx, fz - bz) || 1;
        object.position.set((fx + bx) / 2, (fy + by) / 2, (fz + bz) / 2);
        // The travel ends swap on reversal, the physical nose and roof do not.
        const facing = car.reversed ? -1 : 1;
        object.rotation.set(-Math.atan2((fy - by) * facing, length), Math.atan2((fx - bx) * facing, (fz - bz) * facing), 0);
        if (car.wreck) {
          // off the rails: over on its side about its length, lifted so it lies on that side
          // (it turns about its wheels: half its width would sink into the ground)
          object.rotation.z = car.wreck.roll * facing;
          object.position.y += (car.kind === 'tram' ? 1.3 : 1.5) * Math.abs(Math.sin(car.wreck.roll));
        }
        const distance = Math.hypot(object.position.x, object.position.z);
        if (distance > TRAIN_HIDE) continue;
        const name = modelFor(car);
        // Only fetch stock actually present, with a lead-in before the near switch.
        if (distance > TRAIN_FAR) loadModel(name, true);
        if (distance <= TRAIN_FAR + 150) loadModel(name, false);
        const far = distant.has(name) && (distance > TRAIN_FAR || !models.has(name));
        const model = far ? distant.get(name) : models.get(name);
        object.scale.z = model ? (fitLength ? length : LENGTHS[name]) / model.length : 1;
        object.updateMatrix();
        if (distance < TRAIN_SHADE && shadeCount < MAX) {
          const { width, length: along } = model ?? { width: 2.9, length };
          local.makeTranslation(0, RAIL_CAR_HEIGHT * 0.53, 0).scale(shadeSize.set(width * 0.94, RAIL_CAR_HEIGHT * 0.9, along * 0.97));
          shade.setMatrixAt(shadeCount++, local.premultiply(object.matrix));
        }
        if (model) {
          const tally = far ? farCounts : counts;
          const i = tally.get(name) ?? 0;
          if (i >= MAX) continue;
          tally.set(name, i + 1);
          model.meshes.forEach((mesh, p) => mesh.setMatrixAt(i, local.multiplyMatrices(object.matrix, model.base[p])));
          continue;
        }
        if (boxCount >= MAX) continue;
        const i = boxCount++;
        const palette = COLORS[car.kind] ?? COLORS.rail;
        boxes.forEach((mesh, p) => {
          const part = PARTS[p];
          local.makeTranslation(0, part.at, 0).scale(new THREE.Vector3(part.size[0], part.size[1], part.size[2] * length));
          mesh.setMatrixAt(i, object.matrix.clone().multiply(local));
          if (part.tint) mesh.setColorAt(i, color.set(car.index === 0 ? palette.lead : palette.car).convertSRGBToLinear());
        });
      }
      heights = seen;
      // an empty batch is hidden and not re-sent: ~22 of them (5 KB each) went up every frame
      // with no train near, and three still set up a draw for each
      for (const mesh of boxes) updateCars(mesh, boxCount);
      updateCars(shade, shadeCount);
      if (shadeCount) map?.castMovingShadow(shade);
      for (const [loaded, tally] of [[models, counts], [distant, farCounts]] as const) {
        for (const [name, { meshes }] of loaded) {
          const count = tally.get(name) ?? 0;
          for (const mesh of meshes) updateCars(mesh, count);
        }
      }
    },
    carAltitude(trainId, index, along = 0.5) {
      const f = heights.get(`${trainId}:${index}f`), b = heights.get(`${trainId}:${index}b`);
      if (f == null || b == null) return f ?? b ?? null;
      return b + (f - b) * along;
    },
    carLength(trainId, index, kind) {
      if (kind !== 'rail' && kind !== 'tram') return null;
      return LENGTHS[modelFor({ trainId, index, kind })];
    },
    onAdd(nextMap) {
      map = nextMap;
      releaseStartup = holdStartup(prepareRailPaint());
    },
    onRemove() {
      disposed = true;
      releaseStartup?.();
      warmMaterial?.dispose();
      box.dispose();
      shade.dispose();
      shade.material.dispose();
      for (const mesh of boxes) (mesh.material as THREE.Material).dispose();
      for (const model of [...models.values(), ...distant.values()]) for (const mesh of model.meshes) {
        mesh.dispose();
        mesh.geometry.dispose();
        (mesh.material as THREE.Material).dispose();
      }
    },
  };
}
