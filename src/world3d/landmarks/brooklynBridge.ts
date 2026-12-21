import { Float32BufferAttribute } from 'three';
import { BROOKLYN as B } from './brooklynBridgePlan.ts';
import { MeshKit, v3 } from './meshKit.ts';

// Only the suspension structure. Traffic, the elevated walk, the railings
// and the surface heights all come from the existing Brooklyn Bridge roads.
export const BROOKLYN_PALETTE = {
  granite: '#cfb99d', trim: '#f5e1be', recess: '#988573',
  steel: '#758194', cable: '#c4c6cc', lights: '#ffebbd',
};

type Detail = 0 | 1 | 2;
const along = v3(1, 0, 0), across = v3(0, 0, 1);

/** Fill between a pair of pointed arches and the cornice, leaving both tunnels open. */
function portals(k: MeshKit, x: number, detail: Detail) {
  const steps = [12, 8, 4][detail];
  const depth = B.halfDepth;
  for (const portal of [-1, 1]) for (const half of [-1, 1]) {
    const at = (i: number, face: number) => {
      const t = i / steps;
      return v3(x + face * depth, 51 + 17 * (.65 * t + .35 * t * t), portal * 9.55 + half * 6.95 * (1 - t * t));
    };
    for (let i = 0; i < steps; i++) {
      k.material = 'recess';
      k.quad(at(i, -1), at(i, 1), at(i + 1, 1), at(i + 1, -1), v3(0, -1, -half));
      for (const f of [-1, 1]) {
        const a = at(i, f), b = at(i + 1, f);
        k.material = 'granite';
        k.quad(a, b, v3(b.x, 70, b.z), v3(a.x, 70, a.z), v3(f, 0, 0));
        k.material = 'trim';
        k.beam(a, b, 1.05, .72, along);
      }
    }
  }
}

function tower(k: MeshKit, x: number, detail: Detail) {
  const block = (material: keyof typeof BROOKLYN_PALETTE, z: number, y0: number, y1: number, width: number, depth: number = B.halfDepth) => {
    k.material = material;
    k.box(x, z, y0, y1, depth, width);
  };
  block('recess', 0, -4, 12.8, 23.5, 8);
  block('trim', 0, 12.8, 14, 23.5, 8);
  for (const s of [-1, 1]) {
    block('granite', s * B.pierZ, 14, 70, B.halfPier);
    // Narrow legs straddle the elevated pedestrian walk through the median.
    block('granite', s * 2.2, 14, 34, .4);
    block('trim', s * B.pierZ, 80, B.crown, B.halfPier, 6);
    for (const f of [-1, 1]) {
      k.material = 'trim';
      for (const z of [2.6, 16.5]) k.box(x + f * B.halfDepth, s * z, z < 3 ? 34 : 14, 51, .36, .525);
    }
    if (detail < 2) {
      for (let y = 16; y < 70; y += 3) block('recess', s * B.pierZ, y, y + .14, B.halfPier + .04, B.halfDepth + .04);
    }
  }
  block('granite', 0, 34, 70, 2.6);
  portals(k, x, detail);
  block('trim', 0, 70, 71.4, 23.2, 7.3);
  block('granite', 0, 71.4, 78.6, 22.5);
  block('trim', 0, 78.6, 80, 23.2, 7.3);
  block('granite', 0, 80, 83, 3.1, 6);
  if (detail < 2) {
    for (const f of [-1, 1]) for (let i = -6; i <= 6; i++) {
      k.material = 'recess';
      k.box(x + f * B.halfDepth, i * 3.15, 73, 77, .12, 1.05);
    }
  }
}

function suspension(k: MeshKit, z: number, detail: Detail) {
  const [a, b] = B.towers;
  const [start, end] = B.anchors;
  const deck = (x: number) => v3(x, B.road(x), z);
  const runs = [[start, a], [a, b], [b, end]];
  k.material = 'steel';
  k.beam(deck(start), deck(end), 2.3, 1.8, across, [true, true]);
  for (const x of B.anchors) k.box(x === start ? x + 3 : x - 3, z, B.road(x) - 1.2, B.road(x) + 4.1, 3, 1.65);
  for (const [left, right] of runs) {
    const n = Math.round((right - left) / [7.2, 9.5, 16][detail]);
    const point = (t: number) => {
      const x = left + (right - left) * t;
      const u = left === start ? t : right === end ? 1 - t : 2 * t - 1;
      const low = left === a && right === b ? 29 : B.road(left === start ? start : end) + 2;
      return v3(x, low + (B.saddle - low) * u * u, z);
    };
    for (let i = 1; i <= n; i++) {
      const p = point(i / n);
      k.material = 'cable';
      k.beam(point((i - 1) / n), p, 1.15, 1.15, across);
      if (i === n) continue;
      k.material = 'steel';
      k.beam(deck(p.x), p, .26, .26, across);
      k.material = 'lights';
      k.box(p.x, z, p.y + .4, p.y + 1.85, .72, .72);
    }
  }
  // Diagonal stays, most closely spaced at the towers.
  for (const x of B.towers) for (const dir of [-1, 1]) {
    const count = [10, 7, 4][detail];
    for (let i = 1; i <= count; i++) {
      k.material = 'cable';
      k.beam(v3(x, 78, z), deck(x + dir * (12 + 96 * i / count)), .34, .34, across);
    }
  }
}

export function buildBrooklynBridge(detail: Detail) {
  const k = new MeshKit();
  for (const x of B.towers) tower(k, x, detail);
  for (const z of [-B.cableZ, B.cableZ]) suspension(k, z, detail);
  const geometry = k.finish();
  // Use the same night switch and bloom as the street lights.
  const lamps = geometry.get('lights')!;
  const count = lamps.getAttribute('position').count;
  const tint = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) tint.set([1, .84, .56, .85], i * 4);
  lamps.setAttribute('aLamp', new Float32BufferAttribute(tint, 4));
  lamps.setAttribute('iOn', new Float32BufferAttribute(new Float32Array(count).fill(1), 1));
  return geometry;
}
