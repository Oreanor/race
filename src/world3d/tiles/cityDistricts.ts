import { unitRand } from '../../game/buildings/BuildingStyles.ts';
import { keySeed } from '../map/sharedRandom.ts';
import { mercatorX, mercatorY, type LngLat } from '../mercator.ts';

// Indices in SKINS, also used by the tile index masks and facade shader.
const OLD = 0, MODERN = 1, FUTURE = 2, VICTORIAN = 3;
export type DistrictStyle = typeof OLD | typeof MODERN | typeof FUTURE | typeof VICTORIAN;

function smooth(t: number) {
  t = Math.max(0, Math.min(1, t));
  return t * t * (3 - 2 * t);
}

function cell(x: number, y: number, seed: number) {
  return Math.imul(x, 0x7feb352d) ^ Math.imul(y, 0x846ca68b) ^ seed;
}

// Continuous value noise. The sampling grid never restarts at a vector tile.
function noise(x: number, y: number, seed: number) {
  const i = Math.floor(x), j = Math.floor(y);
  const a = smooth(x - i), b = smooth(y - j);
  const lo = unitRand(cell(i, j, seed)) * (1 - a) + unitRand(cell(i + 1, j, seed)) * a;
  const hi = unitRand(cell(i, j + 1, seed)) * (1 - a) + unitRand(cell(i + 1, j + 1, seed)) * a;
  return lo * (1 - b) + hi * b;
}

function vintage(roll: number, outskirts: number, historic: number): DistrictStyle {
  // A mixture of periods downtown, stone/brick enclaves, then mostly
  // post-war suburbs with occasional whole districts of glass towers.
  const old = (0.39 - 0.32 * outskirts) * (1 - historic) + 0.82 * historic;
  const brick = (0.28 - 0.21 * outskirts) * (1 - historic) + 0.15 * historic;
  const glass = (0.075 + 0.13 * outskirts) * (1 - historic);
  return roll < old ? OLD : roll < old + brick ? VICTORIAN : roll > 1 - glass ? FUTURE : MODERN;
}

/** One per tile job. Coordinates are absolute Mercator metres, independent of
 * camera position, tile load order, zoom and the player's saved spawn. */
export function cityDistricts(center?: LngLat) {
  const originX = center ? mercatorX(center[0]) : 0;
  const originY = center ? mercatorY(center[1]) : 0;
  const scale = center ? Math.cos(center[1] * Math.PI / 180) : 0.75;
  const seed = center ? keySeed(center[0].toFixed(3) + ',' + center[1].toFixed(3)) : 0;
  const turn = unitRand(seed) * Math.PI * 2;
  const sin = Math.sin(turn), cos = Math.cos(turn);
  const radius = 2350 + 950 * unitRand(seed ^ 0x51b2);

  return (east: number, north: number, height: number, house: number) => {
    const dx = (east - originX) * scale, dy = (north - originY) * scale;
    const x = dx * cos - dy * sin, y = dx * sin + dy * cos;
    // Bend the boundaries and the distance gradient independently. Two
    // streets at the same distance need not have the same age or skyline.
    const warpX = noise(x / 350, y / 350, seed ^ 0x91a) - 0.5;
    const warpY = noise(x / 410, y / 410, seed ^ 0x56b) - 0.5;
    const u = x + 250 * warpX, v = y + 250 * warpY;
    const area = cell(Math.floor(u / 390), Math.floor(v / 465), seed);
    const wave = noise(u / 940, v / 940, seed ^ 0x707);
    const distance = Math.sqrt(x * x + y * y);
    const outskirts = center ? smooth((distance - 300) / radius + (wave - 0.5) * 0.52) : 0.45;
    // An eccentric historic quarter leaves the central crossroads eclectic.
    const along = (u - 510) / 405, across = (v - 85) / 315;
    const historic = center ? 1 - smooth((along * along + across * across - 0.45) / 1.05) : 0;
    const dominant = vintage(unitRand(area ^ 0x6acd) * (1 - 0.04 * historic), outskirts, historic);
    const loyalty = 0.29 + 0.61 * outskirts + (0.53 - 0.46 * outskirts) * historic;
    const infill = unitRand(house ^ 0x83a1) >= loyalty;
    let style = infill ? vintage(unitRand(house ^ 0x5ef), outskirts, historic) : dominant;

    // Isolated redevelopment, and taller existing buildings among older houses.
    const tower = smooth((height - 16) / 22);
    if (style === OLD || style === VICTORIAN) {
      if (unitRand(house ^ 0x3f3) < 0.94 * tower || (infill && unitRand(house ^ 0x5fa) < 0.085)) {
        style = unitRand(house ^ 0x132) < 0.23 + tower * 0.31 ? FUTURE : MODERN;
      }
    }
    // Construction comes in waves. Neighbouring lots share a target skyline,
    // with an occasional taller replacement in an otherwise low-rise street.
    let floors = 0;
    if (center && (style === MODERN || style === FUTURE) && height >= 7 && height <= 25) {
      const boom = unitRand(area ^ 0xce65);
      const chance = (0.055 + outskirts * (0.21 + 0.56 * boom)) * (1 - historic);
      if (unitRand(house ^ 0xb45) < chance) {
        const target = 4 + Math.round(boom * 4 + outskirts * 2 + unitRand(house ^ 0x83b) * 2);
        floors = Math.min(7, Math.max(0, target - Math.round(height / 3.2)));
      }
    }
    return { style, floors, historic, outskirts };
  };
}
