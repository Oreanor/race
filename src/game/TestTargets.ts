import { cars as carsConfig } from '@/config/vehicle.config';
import { FIGHTER_ID } from './Fighter.ts';
import { SAUCER_ID } from './Saucer.ts';
import { isWallWalker } from './Spider.ts';
import { DINO_ID, DRAGON_ID, MECH_ID, TANK_ID, trackedOf, WORM_ID } from './mech/MechSpec.ts';
import { t } from '@/i18n';
import type { TargetVehicle } from '@/rendering/VehicleLayer';
import { metersBetween, type Position } from './VehicleController.ts';

// Parked cars to shoot at while testing effects: ?testcars=N in the address
// (none otherwise). They stand in rings around the car, only where a car could
// drive to; once every one has burnt out, fresh ones come. ?testgiants puts the
// big ones out too, a little way off: to set the beasts and machines side by side.

/** How many the address asks for. */
export function testCarCount() {
  if (typeof location === 'undefined') return 0;
  const asked = new URLSearchParams(location.search).get('testcars');
  return asked == null ? 0 : Math.max(0, Math.min(20, Number(asked) || 0));
}

/** Whether the address asks for the giants (?testgiants). */
export function testGiants() {
  return typeof location !== 'undefined' && new URLSearchParams(location.search).has('testgiants');
}
/** the giants, two of each, and how far off they stand (m) */
const GIANTS = [DINO_ID, TANK_ID, MECH_ID, DINO_ID, TANK_ID, MECH_ID];
const GIANT_DISTANCE = 170;

const roadTargets = carsConfig.filter(car => car.id !== FIGHTER_ID && car.id !== SAUCER_ID && !isWallWalker(car.id) && !trackedOf(car.id) && car.id !== DINO_ID && car.id !== DRAGON_ID && car.id !== WORM_ID);

export class TestTargets {
  private list: TargetVehicle[] = [];
  private placedAt = 0;
  private serial = 0;

  /** `canPark`: a car could drive from `from` to `at` and stand there (no wall, water or other level);
   * `canStand`: open ground a giant could stand on (no roof, no water). */
  constructor(private canPark: (from: Position, at: Position, heading: number) => boolean,
    private canStand: (at: Position) => boolean = () => true) {}

  update(now: number, active: boolean, car: { position: Position; heading: number }, alive: (id: string) => boolean): TargetVehicle[] {
    const count = testCarCount();
    const giants = testGiants();
    if (!active || !count && !giants) { this.list = []; return this.list; }
    if (this.list.length) {
      if (this.list.some((target) => alive(target.id))) { this.placedAt = now; return this.list; }
      if (now - this.placedAt < 8000) return this.list; // let the wrecks burn out first
    } else if (now - this.placedAt < 1000) return this.list; // a try a second at most
    this.placedAt = now;
    const { position, heading } = car;
    const targets: TargetVehicle[] = [];
    // rings around the car, ahead first
    for (let ring = 0; ring < 4 && targets.length < count; ring++) {
      for (let k = 0; k < 12 && targets.length < count; k++) {
        const angle = heading + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 0.5;
        const distance = 14 + ring * 9;
        const at: Position = [
          position[0] + Math.sin(angle) * distance / (111320 * Math.cos(position[1] * Math.PI / 180)),
          position[1] + Math.cos(angle) * distance / 111320,
        ];
        if (targets.some((o) => metersBetween(o.position, at) < 7) || !this.canPark(position, at, angle)) continue;
        const i = targets.length;
        targets.push({ id: `test-${this.serial++}`, driver: `${t('net.testCar')} ${i + 1}`, car: roadTargets[(i * 3 + 1) % roadTargets.length], position: at, heading: heading + i * 1.3 });
      }
    }
    // the giants in a wide ring further out, ahead first, each on open ground
    for (let k = 0, placed = 0; giants && k < 24 && placed < GIANTS.length; k++) {
      const angle = heading + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 0.42;
      const distance = GIANT_DISTANCE + (k >= 12 ? 90 : 0);
      const at: Position = [
        position[0] + Math.sin(angle) * distance / (111320 * Math.cos(position[1] * Math.PI / 180)),
        position[1] + Math.cos(angle) * distance / 111320,
      ];
      if (targets.some((o) => metersBetween(o.position, at) < 60) || !this.canStand(at)) continue;
      const car = carsConfig.find(entry => entry.id === GIANTS[placed]);
      if (!car) { placed++; continue; }
      targets.push({ id: `test-${this.serial++}`, driver: car.label, car, position: at, heading: angle + Math.PI });
      placed++;
    }
    if (targets.length) this.list = targets; // walled in: try again after we move
    return this.list;
  }
}
