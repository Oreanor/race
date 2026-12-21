import type { WorldTiles } from '@/world3d/map/WorldTiles';
import { offsetPosition, type Position } from '../VehicleController.ts';

type SiteMap = Pick<WorldTiles, 'roofAt' | 'roofSupportAt' | 'groundAt' | 'waterLevelAt' | 'pavedAt' | 'mapPropNear'>;
export type PoliceStand = { id: string; position: Position; heading: number; altitude: number };

// The main rotor sweeps 5.8 m from the shaft. Check the tail separately:
// its rotor is nearly eight metres behind the shaft. Heights and the choice
// of stand come from the full tile, independent of the player's relief setting.
const rotor = 6.2;
const flat = () => 0;

export function policeStand(site: Position, world: SiteMap) {
  function fits(at: Position, heading: number, roof: boolean) {
    const height = (p: Position) => roof ? world.roofAt(...p, 1) : world.groundAt(...p);
    const floor = height(at);
    if (floor == null || world.roofSupportAt(at, rotor, 1, flat) > floor + 0.05) return false;
    if (!roof && (world.waterLevelAt(...at) != null || world.pavedAt(...at))) return false;
    const sin = Math.sin(heading), cos = Math.cos(heading);
    const point = (side: number, along: number) => offsetPosition(at, side * cos + along * sin, along * cos - side * sin);
    // Both ends of both skids on a single level. Leave room beside them to board.
    for (const side of [-1.6, 1.6]) for (const end of [-1.7, 2.1]) {
      const foot = point(side, end);
      const h = height(foot);
      if (h == null || Math.abs(h - floor) > (roof ? 0.08 : 0.24)) return false;
      if (!roof && (world.waterLevelAt(...foot) != null || world.pavedAt(...foot))) return false;
    }
    const tail = point(0, -7.5);
    if (world.roofSupportAt(tail, 2, 1, flat) > floor + 0.05
      || (world.groundAt(...tail) ?? Infinity) > floor + 0.38) return false;
    return !world.mapPropNear(at, rotor, floor + 0.15) && !world.mapPropNear(tail, 2, floor + 0.15);
  }

  // First try the station roof. At a small or pitched building, search the
  // adjacent yard in a fixed order, nose towards the station, tail out.
  const centreRoof = world.roofAt(...site, 1) != null;
  for (const radius of centreRoof ? [0, 3, 6] : [3, 6]) for (let i = 0; i < 8; i++) {
    const heading = i * Math.PI / 4;
    const position = offsetPosition(site, -Math.sin(heading) * radius, -Math.cos(heading) * radius);
    if (fits(position, heading, true)) return { position, heading, roof: true };
  }
  for (const radius of centreRoof ? [9, 15, 21, 27, 33] : [0, 9, 15, 21, 27, 33]) for (let i = 0; i < 12; i++) {
    const heading = i * Math.PI / 6;
    const position = offsetPosition(site, -Math.sin(heading) * radius, -Math.cos(heading) * radius);
    if (fits(position, heading, false)) return { position, heading, roof: false };
  }
  return null;
}
