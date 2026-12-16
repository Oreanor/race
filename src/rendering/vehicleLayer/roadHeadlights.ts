import * as THREE from 'three';
import type { Car } from '@/config/vehicle.config';
import { eyeLampPose } from '../effects/eyeHeadlights.ts';

// Same units as the body paint (thousandths of vehicle length). X from the
// centreline, Y above the tyres' contact plane, then the front surface at
// -X and +X measured along +Z from the car centre for each level of detail.
type Lenses = readonly [x: number, y: number, nearMinus: number, nearPlus: number, farMinus: number, farPlus: number];
const lenses: Record<string, Lenses> = {
  '/models/car.glb': [151, 145, 357, 358, 358, 356], // upper housings, above the fog lights
  '/models/car-2.glb': [103, 149, 416, 416, 416, 416],
  '/models/car-3.glb': [98, 80, 478, 478, 479, 477],
  '/models/supra-82.glb': [106, 131, 474, 474, 472, 474],
  '/models/gt40.glb': [146, 125, 398, 399, 398, 397],
  '/models/batmobile.glb': [115, 59, 486, 486, 482, 483], // amber strips
  '/models/vaz2108.glb': [120, 146, 434, 434, 433, 428],
  '/models/ford-32-tudor.glb': [94, 255, 407, 407, 412, 414],
  '/models/fleetline-police.glb': [146, 181, 433, 433, 434, 440],
  '/models/chevy-taxi.glb': [146, 187, 460, 460, 453, 453],
  '/models/mclaren-f1-gtr.glb': [143, 128, 373, 375, 375, 375],
  '/models/mustang-65.glb': [153, 133, 454, 455, 458, 460],
  '/models/mustang-2018.glb': [161, 132, 403, 402, 398, 402],
  '/models/optimus.glb': [133, 165, 490, 490, 484, 485],
  '/models/vw-bug.glb': [140, 163, 430, 430, 429, 426],
  '/models/gaz-24-militia.glb': [145, 152, 481, 481, 476, 479],
  '/models/family-car.glb': [169, 145, 483, 483, 476, 479],
  '/models/fire-truck-no5.glb': [104, 232, 305, 306, 306, 303],
  '/models/double-decker.glb': [86, 97, 486, 485, 485, 485],
  '/models/cadillac-ambulance.glb': [157, 120, 468, 468, 469, 471],
  '/models/gallardo-police.glb': [169, 165, 370, 370, 372, 371],
  '/models/ferrari-f40.glb': [146, 116, 446, 447, 439, 440],
  '/models/laferrari.glb': [149, 132, 361, 361, 356, 363],
  '/models/lada-niva.glb': [153, 187, 438, 438, 436, 435],
  '/models/golf-mk2.glb': [149, 168, 453, 454, 456, 455],
  '/models/audi-quattro-87.glb': [130, 147, 441, 440, 440, 442], // rectangular headlights
  '/models/datsun-280zx-turbo.glb': [143, 140, 405, 405, 401, 397],
  '/models/bmw-m3-e30.glb': [136, 136, 460, 460, 452, 457],
  '/models/vw-passat-b3.glb': [115, 140, 460, 460, 458, 459],
};

export function placeRoadHeadlights(pair: THREE.Group, body: THREE.Group, car: Car, near = true) {
  const lens = lenses[car.path];
  pair.visible = !!lens;
  if (!lens) return;
  const scale = car.length / 1000;
  pair.position.copy(body.position);
  pair.quaternion.copy(body.quaternion);
  pair.children[0].position.set(-lens[0], lens[1], lens[near ? 2 : 4]).multiplyScalar(scale);
  pair.children[1].position.set( lens[0], lens[1], lens[near ? 3 : 5]).multiplyScalar(scale);
}

// Read the actual cones after this frame's suspension, roll and pitch.
export function roadLampPose(pair: THREE.Group, heading: number) {
  const sin = Math.sin(heading), cos = Math.cos(heading);
  const enu = ({ x, y, z }: THREE.Vector3) => ({ e: z * sin - x * cos, n: z * cos + x * sin, u: y });
  const [a, b] = pair.children;
  const point = new THREE.Vector3();
  const at = (beam: THREE.Object3D) => enu(point.copy(beam.position).applyQuaternion(pair.quaternion).add(pair.position));
  const direction = enu(point.set(0, 0, 1).applyQuaternion(a.quaternion).applyQuaternion(pair.quaternion));
  return eyeLampPose(at(a), at(b), direction);
}
