import type { Car } from '@/config/vehicle.config';
import { METERS_PER_DEGREE } from './meters.ts';
import { bodyOverlap, offsetPosition, resolveVehicleCollision, vehicleWidth, type Position, type VehicleBody } from './VehicleController.ts';
import { DRAGON_ID, DRAGON_SCALE, giantOf, MECH_ID, trackedOf, WORM_ID, WORM_RADIUS } from './mech/MechSpec.ts';
import { groundVolumes } from './WalkerHitbox.ts';

/**
 * What of a vehicle stands at a car's height: upright boxes in its own frame (m ahead of its
 * middle, m to its right), each turned by `yaw` on top of the heading. `bottom` and `top` are
 * over the ground it stands on.
 */
export type GroundBox = { along: number; side: number; length: number; width: number; yaw?: number; bottom?: number; top?: number };
export type ContactCar = Pick<Car, 'id' | 'length' | 'mass'>;

/** lorries, buses and the like: tall enough and heavy enough to count as one whatever their length (kg) */
const LORRY_KG = 3500;
/** it takes this much to push a train off its rails (kg), and some speed of its own (m/s) */
const TRAIN_TIP_KG = 6000;
const TRAIN_TIP_SPEED = 2;

/** Walks (or crawls) over the ground on parts of its own: it is met where they stand, not as one box. */
export const standsOnFeet = (id: string) => giantOf(id) != null || id === WORM_ID;
export const isLorry = (car: ContactCar) => car.length >= 7 || car.mass >= LORRY_KG;
export const tipsTrain = (car: ContactCar, speed: number) => giantOf(car.id) != null || car.id === WORM_ID
  || car.mass >= TRAIN_TIP_KG && Math.abs(speed) >= TRAIN_TIP_SPEED;

/** How tall it stands over its own ground, for who passes over whom (m). */
export function contactHeight(car: ContactCar) {
  const giant = giantOf(car.id);
  if (giant) return giant.step * 2.3;
  if (car.id === WORM_ID) return WORM_RADIUS * 2;
  return trackedOf(car.id)?.height ?? (car.id === MECH_ID ? 4.5 : isLorry(car) ? 3.2 : 1.8);
}

/** How high a thing on the ground it steps or rolls over without noticing (m). */
export function contactStep(car: ContactCar) {
  // Only the low part of the track rolls over other vehicles, even on a hull that can climb a roof.
  const tank = trackedOf(car.id);
  return giantOf(car.id)?.step ?? (tank ? 0.7 * tank.scale : car.id === MECH_ID ? 1.2 : 0.35);
}

const MECH_WIDTH = 3.6;
const CAR_REACH_UP = 1.8;
const boxesOf = new Map<string, readonly GroundBox[]>();

/** The boxes a vehicle meets others with on the ground; most are one, a jet's wings are their own. */
export function groundBoxes(car: ContactCar): readonly GroundBox[] {
  let boxes = boxesOf.get(car.id);
  if (boxes) return boxes;
  const tracked = trackedOf(car.id);
  const volumes = tracked ? [] : groundVolumes(car.id, CAR_REACH_UP);
  if (volumes.length) boxes = volumes;
  else if (car.id === WORM_ID) boxes = [{ along: 0, side: 0, length: WORM_RADIUS * 1.7, width: WORM_RADIUS * 1.7 }];
  // between its four feet, under the belly
  else if (car.id === DRAGON_ID) boxes = [{ along: 0, side: 0, length: 9.2 * DRAGON_SCALE, width: 7.2 * DRAGON_SCALE }];
  else boxes = [{ along: 0, side: 0, length: tracked?.length ?? car.length,
    width: tracked?.width ?? (car.id === MECH_ID ? MECH_WIDTH : vehicleWidth(car.length)) }];
  boxesOf.set(car.id, boxes);
  return boxes;
}

export type ContactBody = { position: Position; heading: number; speed: number; mass?: number; boxes: readonly GroundBox[] };

const placed = (body: ContactBody, box: GroundBox): VehicleBody => {
  const sin = Math.sin(body.heading), cos = Math.cos(body.heading);
  return {
    position: box.along || box.side ? offsetPosition(body.position, sin * box.along + cos * box.side, cos * box.along - sin * box.side) : body.position,
    heading: body.heading + (box.yaw ?? 0), speed: body.speed, length: box.length, width: box.width, mass: body.mass,
  };
};

/** Where a box of one overlaps a box of the other the most (null: they are apart). */
export function contactOverlap(a: ContactBody, b: ContactBody, meets?: (box: GroundBox) => boolean) {
  let worst: ReturnType<typeof bodyOverlap> = null;
  const own = a.boxes.map(box => placed(a, box));
  for (const box of b.boxes) {
    if (meets && !meets(box)) continue;
    const other = placed(b, box);
    for (const mine of own) {
      const hit = bodyOverlap(mine, other);
      if (hit && (!worst || hit.overlap > worst.overlap)) worst = hit;
    }
  }
  return worst;
}

/** resolveVehicleCollision for bodies of several boxes: the same answer about the two whole vehicles. */
export function resolveContact(a: ContactBody, b: ContactBody) {
  if (a.boxes.length === 1 && b.boxes.length === 1 && !a.boxes[0].along && !b.boxes[0].along && !a.boxes[0].side && !b.boxes[0].side) {
    return resolveVehicleCollision(placed(a, a.boxes[0]), placed(b, b.boxes[0]));
  }
  const hit = contactOverlap(a, b);
  if (!hit) return null;
  const whole = (body: ContactBody): VehicleBody => ({ position: body.position, heading: body.heading, speed: body.speed, mass: body.mass, length: 0 });
  return resolveVehicleCollision(whole(a), whole(b), 1, hit);
}

/** Of what it was thrown back with against something that does not give, this much is bounce. */
const BOUNCE = 0.15;
/**
 * A light body against one that does not budge: what it was closing with goes, and a little comes
 * back. `axis` points from it to the other. A glancing touch takes little, a head-on one all of it.
 */
export function recoil(light: { heading: number; speed: number }, heavy: { heading: number; speed: number }, axis: readonly [number, number]) {
  const ahead = Math.sin(light.heading) * axis[0] + Math.cos(light.heading) * axis[1];
  const closing = ahead * light.speed - (Math.sin(heavy.heading) * axis[0] + Math.cos(heavy.heading) * axis[1]) * heavy.speed;
  if (closing <= 0) return 0;
  light.speed -= closing * ahead * (1 + BOUNCE);
  return closing;
}

/** Cheap test before anything else: within `reach` m of each other. */
export function within(a: Position, b: Position, reach: number) {
  const north = (a[1] - b[1]) * METERS_PER_DEGREE;
  if (Math.abs(north) > reach) return false;
  const east = (a[0] - b[0]) * METERS_PER_DEGREE * Math.cos(a[1] * Math.PI / 180);
  return east * east + north * north <= reach * reach;
}
