import * as THREE from 'three';
import type { Car } from '@/config/vehicle.config';
import { eyeLampPose } from '../effects/eyeHeadlights.ts';

// Same units as the body paint (thousandths of vehicle length). X from the
// centreline, Y above the tyres' contact plane, then the front surface at
// -X and +X measured along +Z from the car centre for each level of detail.
type Lenses = readonly [x: number, y: number, nearMinus: number, nearPlus: number, farMinus: number, farPlus: number];
const lenses: Record<string, Lenses> = {
  '/models/ferrari-diaboro.glb': [151, 145, 356.7, 356.7, 363.1, 363.1], // upper housings, above the fog lights
  '/models/ford-31.glb': [103, 149, 426, 426, 416, 416],
  '/models/howler.glb': [98, 80, 481.9, 481.7, 481.6, 481.7],
  '/models/supra-82.glb': [109, 118, 477.7, 477.7, 477.6, 477.6],
  '/models/gt40.glb': [150, 119, 411.4, 411.4, 409.8, 410.2],
  '/models/batmobile.glb': [115, 59, 487, 487, 483, 483], // amber strips
  '/models/vaz2108.glb': [131, 155, 452.4, 452.4, 451.7, 451.7],
  '/models/ford-32-tudor.glb': [94, 255, 427.5, 427.5, 414, 414],
  '/models/fleetline-police.glb': [146, 181, 448.1, 448, 448.8, 448.7],
  '/models/chevy-taxi.glb': [146, 187, 466.1, 466.1, 464.9, 464.9],
  '/models/mclaren-f1-gtr.glb': [143, 128, 374.9, 374.9, 376.8, 376.8],
  '/models/mustang-65.glb': [153, 133, 462.6, 462.6, 466.8, 466.7],
  '/models/mustang-2018.glb': [161, 132, 406, 405.9, 402, 402],
  '/models/optimus.glb': [133, 165, 499.7, 499.9, 489.1, 488.9],
  '/models/vw-bug.glb': [135, 156, 441.6, 441.6, 423.5, 423.5],
  '/models/gaz-24-militia.glb': [146, 158.5, 475.3, 474.7, 469.1, 469.2],
  '/models/family-car.glb': [169, 145, 489, 489, 485.2, 485.1],
  '/models/fire-truck-no5.glb': [104, 232, 305, 306, 306, 303],
  '/models/double-decker.glb': [86, 97, 491, 491, 488.4, 489.5],
  '/models/cadillac-ambulance.glb': [157, 120, 472.2, 472.2, 470.3, 470],
  '/models/gallardo-police.glb': [169, 165, 370, 370, 379, 379],
  '/models/ferrari-f40.glb': [146, 116, 446, 446, 440, 440],
  '/models/laferrari.glb': [149, 132, 362, 361, 364, 364],
  '/models/lada-niva.glb': [152, 191, 453.3, 453.3, 453.1, 453.3],
  '/models/golf-mk2.glb': [149, 168, 454, 454, 451.8, 452.6],
  '/models/audi-quattro-87.glb': [130, 147, 432.6, 432.6, 439.9, 439.9], // rectangular headlights
  '/models/datsun-280zx-turbo.glb': [143, 140, 406.5, 406.6, 401.1, 400.9],
  '/models/bmw-m3-e30.glb': [141, 136, 462, 462, 440.1, 440.0],
  '/models/vw-passat-b3.glb': [115, 140, 460, 460, 456.7, 456.7],
  '/models/haval-f7.glb': [143, 206, 445.8, 445.8, 444.4, 444.4],
  '/models/dodge-hellcat.glb': [149, 138, 456, 456, 456, 456],
  '/models/nissan-note.glb': [158, 200, 417.1, 417.1, 413.5, 413.5],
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
