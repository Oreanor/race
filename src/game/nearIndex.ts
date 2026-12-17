import { metersBetween, METERS_PER_DEGREE } from './meters.ts';
import type { Position } from './VehicleController.ts';

/** side of a square (degrees; ~55 m to the north) */
const CELL = 0.0005;

/**
 * Places by the square of ground they stand on, to ask whether one is already within a few dozen
 * metres. Each new place used to be measured against every known one: 80 ms in a frame for the
 * two and a half thousand of a big city, again every time a jet had flown a district further.
 */
export class NearIndex {
  private cells = new Map<string, Position[]>();

  constructor(places: Iterable<Position> = []) {
    for (const place of places) this.add(place);
  }

  add(place: Position) {
    const key = Math.floor(place[0] / CELL) + ':' + Math.floor(place[1] / CELL);
    const cell = this.cells.get(key);
    if (cell) cell.push(place); else this.cells.set(key, [place]);
  }

  /** Is one of them closer than `meters`? */
  has(place: Position, meters: number) {
    const north = meters / METERS_PER_DEGREE;
    // a little wider than the circle: the cosine is taken at the far edge, and rounded up
    const east = north / Math.max(0.01, Math.cos((Math.abs(place[1]) + north) * Math.PI / 180)) * 1.001;
    for (let x = Math.floor((place[0] - east) / CELL); x <= Math.floor((place[0] + east) / CELL); x++) {
      for (let y = Math.floor((place[1] - north) / CELL); y <= Math.floor((place[1] + north) / CELL); y++) {
        if (this.cells.get(x + ':' + y)?.some((known) => metersBetween(known, place) < meters)) return true;
      }
    }
    return false;
  }
}
