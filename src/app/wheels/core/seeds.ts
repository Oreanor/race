// Roughly where each model's wheels are: along the car, hub height and radius, as shares of
// the model's length, front axle first. Rough is enough — fitCutters settles each wheel.

import type { Cutter } from './autoCut.ts';
import type { Topology } from './topology.ts';

const axles: Record<string, readonly (readonly [number, number, number])[]> = {
  'audi-quattro-87': [[.241, .089, .084], [.746, .082, .080]],
  batmobile: [[.201, .078, .076], [.798, .072, .070]],
  'bmw-m3-e30': [[.193, .072, .074], [.783, .085, .080]],
  'cadillac-ambulance': [[.153, .081, .076], [.738, .077, .072]],
  'ford-31': [[.123, .087, .083], [.845, .081, .082]],
  'howler': [[.133, .075, .073], [.772, .073, .070]],
  'ferrari-diaboro': [[.303, .077, .074], [.785, .083, .080]],
  'chevy-taxi': [[.187, .095, .088], [.750, .087, .076]],
  'datsun-280zx-turbo': [[.223, .078, .078], [.748, .077, .080]],
  'double-decker': [[.107, .056, .055], [.729, .059, .060]],
  'family-car': [[.217, .088, .078], [.746, .084, .082]],
  'ferrari-f40': [[.229, .080, .078], [.787, .068, .068]],
  'fire-truck-no5': [[.147, .078, .076], [.790, .074, .072]],
  'fleetline-police': [[.180, .080, .078], [.741, .085, .080]],
  'ford-32-tudor': [[.166, .088, .086], [.755, .083, .076]],
  'gallardo-police': [[.252, .071, .076], [.780, .090, .086]],
  'gaz-24-militia': [[.153, .078, .076], [.752, .083, .078]],
  'golf-mk2': [[.240, .083, .074], [.809, .082, .080]],
  gt40: [[.249, .076, .074], [.766, .076, .080]],
  'haval-f7': [[.198, .079, .079], [.778, .079, .079]],
  'lada-niva': [[.203, .091, .092], [.754, .078, .078]],
  laferrari: [[.264, .076, .074], [.805, .079, .076]],
  'mclaren-f1-gtr': [[.213, .077, .073], [.796, .072, .068]],
  'mustang-2018': [[.205, .080, .078], [.762, .078, .076]],
  'mustang-65': [[.173, .085, .080], [.774, .068, .068]],
  'dodge-hellcat': [[.194, .072, .072], [.780, .072, .072]],
  'nissan-note': [[.211, .074, .074], [.846, .074, .074]],
  optimus: [[.140, .072, .070], [.567, .058, .063], [.723, .063, .065]],
  'supra-82': [[.202, .080, .078], [.760, .063, .067]],
  vaz2108: [[.194, .081, .072], [.700, .077, .067]],
  'vw-bug': [[.186, .088, .086], [.750, .066, .068]],
  'vw-passat-b3': [[.209, .082, .080], [.782, .078, .076]],
};

export const DEFAULT_MARGIN = 0.05;
export const DEFAULT_DEPTH = 1.15;

/** The model's wheels, front axle first, the +z side of each axle before its −z side. */
export function guessCutters(model: string, topology: Topology): Cutter[] {
  const { min, max } = topology;
  const length = max[0] - min[0];
  return (axles[model] ?? []).flatMap(([along, hub, radius]) => ([1, -1] as const).map((side): Cutter => ({
    x: min[0] + length * along,
    y: min[1] + length * hub,
    r: length * radius,
    face: side === 1 ? max[2] : min[2],
    width: length * radius * 0.62,
    side,
    margin: DEFAULT_MARGIN,
    depth: DEFAULT_DEPTH,
  })));
}

export function axleCount(model: string) { return axles[model]?.length ?? 0; }
