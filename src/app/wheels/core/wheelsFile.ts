// What is kept of an edited car, in public/models/wheels/<model>.json: which triangles of its
// GLB are wheels, which half of its body is the good one, and the wheels to put on instead.
//
// Places are in the model's own frame, in lengths of the model: x along it from its middle
// (the nose is at −x), y up from its lowest point, z across it from the middle of its bounds.
// A car `length` metres long in the game has its wheels at these numbers times `length`.

import type { Cutter, Ring } from './autoCut.ts';
import type { WheelStyle } from '../../../rendering/vehicleLayer/wheel/wheelStyle.ts';

export type Mirror = 'left' | 'right' | 'none';

export type WheelsFile = {
  version: 1;
  /** the GLB's triangle count when this was made: a model replaced since does not fit it */
  triangles: number;
  /** which half of the body is reflected onto the other (the car's own left is +z) */
  mirror: Mirror;
  /** z of the reflecting plane */
  plane: number;
  wheels: {
    axle: number;
    side: 1 | -1;
    /** the wheel's triangles in the GLB, as runs: first, count, first, count… */
    cut: number[];
    /** of those, the runs put there by hand */
    byHand: number[];
    cutter: Cutter;
    /** where the new wheel goes, if not where the old tyre was */
    place: Ring | null;
  }[];
  /** runs of triangles kept on the body by hand */
  bodyByHand: number[];
  style: WheelStyle;
};

export type Frame = { origin: [number, number, number]; length: number };

export function frameOf(min: readonly number[], max: readonly number[]): Frame {
  return { origin: [(min[0] + max[0]) / 2, min[1], (min[2] + max[2]) / 2], length: max[0] - min[0] };
}

const round = (value: number) => Math.round(value * 1e5) / 1e5;

export function ringToFile<T extends Ring>(ring: T, frame: Frame): T {
  return {
    ...ring,
    x: round((ring.x - frame.origin[0]) / frame.length),
    y: round((ring.y - frame.origin[1]) / frame.length),
    face: round((ring.face - frame.origin[2]) / frame.length),
    r: round(ring.r / frame.length),
    width: round(ring.width / frame.length),
  };
}

export function ringFromFile<T extends Ring>(ring: T, frame: Frame): T {
  return {
    ...ring,
    x: ring.x * frame.length + frame.origin[0],
    y: ring.y * frame.length + frame.origin[1],
    face: ring.face * frame.length + frame.origin[2],
    r: ring.r * frame.length,
    width: ring.width * frame.length,
  };
}

/** Runs of the triangles `has` picks: first, count, first, count… */
export function runs(triangles: number, has: (triangle: number) => boolean) {
  const out: number[] = [];
  for (let t = 0; t < triangles; t++) {
    if (!has(t)) continue;
    let end = t + 1;
    while (end < triangles && has(end)) end++;
    out.push(t, end - t);
    t = end;
  }
  return out;
}

export function eachOfRuns(list: readonly number[], visit: (triangle: number) => void) {
  for (let i = 0; i + 1 < list.length; i += 2) for (let t = list[i]; t < list[i] + list[i + 1]; t++) visit(t);
}
