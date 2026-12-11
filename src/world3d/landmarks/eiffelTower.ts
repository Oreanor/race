import type * as THREE from 'three';
import { EIFFEL, eiffelInner, eiffelOuter } from './eiffelProfile.ts';
import { MeshKit, v3, type V3 } from './meshKit.ts';

// 001 eiffel_tower: the Eiffel Tower, Paris, at its measured size (landmarks/eiffelProfile).
//
// Four curved legs, each a box of four corner girders braced on all four faces, standing apart
// under the first floor with an arch on each side between them; they lean in through the
// second floor and close into one square shaft at ~185 m, braced up to the top cabin, then
// the lantern, the cupola and the antennas. Real see-through ironwork: girders and X braces,
// no pictures of lattice. Painted in three browns, darkest at the foot, as the tower is.
//
// detail 0 (near): every girder and brace; 1 (a street away and more): every other level,
// outer faces braced only; 2 (across the city): the girders and the floors.

export const EIFFEL_PALETTE: Record<string, string> = {
  ironLow: '#6b5240',
  ironMid: '#775b45',
  ironHigh: '#82654b',
  deck: '#5a4536',
  glass: '#56636d',
  stone: '#b9b0a0',
  mast: '#d6d3cb',
};

const { floor1, floor2, floor3, merge, shaftTop } = EIFFEL;
const outer = eiffelOuter;
const inner = (y: number) => Math.max(0, eiffelInner(y));

/** a girder's width across at height y */
const chordSize = (y: number) => y < floor2 ? 2.3 - 0.95 * y / floor2 : 1.35 - 0.5 * (y - floor2) / (shaftTop - floor2);
/** a brace's */
const braceSize = (y: number) => 0.55 * chordSize(y);
/** the paint at a height */
const iron = (y: number) => y < floor2 ? 'ironLow' : y < merge ? 'ironMid' : 'ironHigh';

const levels = (y0: number, y1: number, panels: number) => Array.from({ length: panels + 1 }, (_, k) => y0 + (y1 - y0) * k / panels);

export function buildEiffelTower(detail: 0 | 1 | 2): Map<string, THREE.BufferGeometry> {
  const kit = new MeshKit();
  const coarse = detail === 2;
  // panels: feet to the first floor, to the second, on to where the legs meet, on to the cabin
  const p = detail === 0 ? [4, 5, 6, 8] : detail === 1 ? [2, 3, 3, 4] : [1, 1, 2, 2];
  const lower = levels(0, floor1, p[0]);
  const middle = levels(floor1, floor2, p[1]).slice(1);
  const upper = levels(floor2, merge, p[2]).slice(1);
  const top = levels(merge, shaftTop, p[3]).slice(1);
  const legLevels = [...lower, ...middle];
  const shaftLevels = [floor2, ...upper];
  const topLevels = [merge, ...top];

  /** a girder's points: the given levels, each panel split in two near (the legs curve) */
  const along = (ys: number[]) => {
    if (detail !== 0) return ys;
    const out: number[] = [];
    ys.forEach((y, k) => { if (k) out.push((ys[k - 1] + y) / 2); out.push(y); });
    return out;
  };
  const girder = (ys: number[], at: (y: number) => V3, caps: [boolean, boolean] = [true, true]) => {
    const points = along(ys).map(at);
    kit.material = iron((ys[0] + ys[ys.length - 1]) / 2);
    kit.chord(points, (i) => chordSize(points[i].y), caps);
  };

  /** a face's bracing between two girders: X in every panel and a strut at every level */
  const brace = (ys: number[], a: (y: number) => V3, b: (y: number) => V3, normal: V3, struts = true, crosses = true) => {
    for (let k = 0; k < ys.length; k++) {
      const y = ys[k];
      kit.material = iron(y);
      const s = braceSize(y);
      if (struts) kit.beam(a(y), b(y), s * 1.15, s * 1.15, normal);
      if (!crosses || k === ys.length - 1) continue;
      const y1 = ys[k + 1], ym = (y + y1) / 2;
      kit.material = iron(ym);
      kit.beam(a(y), b(y1), braceSize(ym), braceSize(ym), normal);
      kit.beam(b(y), a(y1), braceSize(ym), braceSize(ym), normal);
    }
  };

  // ---- the four legs, feet to the second floor ----------------------------------------------
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const A = (y: number) => v3(sx * outer(y), y, sz * outer(y)); // the tower's corner
    const B = (y: number) => v3(sx * inner(y), y, sz * outer(y)); // on the z face, toward the middle
    const C = (y: number) => v3(sx * outer(y), y, sz * inner(y)); // on the x face
    const D = (y: number) => v3(sx * inner(y), y, sz * inner(y)); // the leg's inner corner
    const nz = v3(0, 0, sz), nx = v3(sx, 0, 0);
    // the corner girders go on up the shaft; B and C close in to the faces' middles; D ends at the second floor
    girder(legLevels, A, [true, false]);
    girder(legLevels, B, [true, false]);
    girder(legLevels, C, [true, false]);
    girder(legLevels, D);
    brace(legLevels, A, B, nz);
    brace(legLevels, A, C, nx);
    // the inner faces: struts only far off
    brace(legLevels, B, D, nx.clone().negate(), true, !coarse && detail === 0);
    brace(legLevels, C, D, nz.clone().negate(), true, !coarse && detail === 0);
    if (!coarse) {
      // the stone piers under the four girders
      kit.material = 'stone';
      for (const f of [A, B, C, D]) { const q = f(0); kit.box(q.x, q.z, -0.5, 1.4, 2.1, 2.1, [false, true]); }
    }
    // ---- up the shaft from the second floor: four corners, the inner girders closing in ----
    girder(shaftLevels, A, [false, false]);
    girder(topLevels, A, [false, true]);
    girder(shaftLevels, B, [false, false]);
    girder(shaftLevels, C, [false, false]);
    brace(shaftLevels, A, B, nz, !coarse);
    brace(shaftLevels, A, C, nx, !coarse);
    // ---- the shaft's last stretch: half a face between the corner and the middle girder ----
    const Mz = (y: number) => v3(0, y, sz * outer(y));
    const Mx = (y: number) => v3(sx * outer(y), y, 0);
    brace(topLevels, A, Mz, nz, !coarse);
    brace(topLevels, A, Mx, nx, !coarse);
  }
  // the four face-middle girders above the meeting point
  for (const [sx, sz] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) {
    girder(topLevels, (y) => v3(sx * outer(y), y, sz * outer(y)), [false, true]);
  }

  // ---- the four arches under the first floor ----------------------------------------------
  {
    const spring = 4, rise = 33.5;
    const half = inner(spring);
    const steps = detail === 0 ? 20 : detail === 1 ? 10 : 6;
    const ribs = detail === 0 ? [0, 3.6] : [0];
    for (let side = 0; side < 4; side++) {
      // side 0: +z face, then turned a quarter at a time
      const turn = (x: number, y: number, z: number) => side === 0 ? v3(x, y, z) : side === 1 ? v3(z, y, -x) : side === 2 ? v3(-x, y, -z) : v3(-z, y, x);
      const normal = turn(0, 0, 1);
      const at = (r: number, t: number) => {
        const x = Math.cos(t) * (half + r), y = spring + Math.sin(t) * (rise + r);
        return turn(x, y, outer(y) - 0.4);
      };
      for (const r of ribs) {
        for (let k = 0; k < steps; k++) {
          const t0 = k / steps * Math.PI, t1 = (k + 1) / steps * Math.PI;
          kit.material = 'ironLow';
          kit.beam(at(r, t0), at(r, t1), r ? 1.3 : 1.9, 1.3, normal);
        }
      }
      if (detail === 0) {
        // radial struts between the two ribs, and the spandrel up to the floor's frieze
        for (let k = 1; k < steps; k += 2) {
          const t = k / steps * Math.PI;
          kit.beam(at(0, t), at(3.6, t), 0.6, 0.8, normal);
        }
        const beamY = 46;
        kit.beam(turn(-inner(beamY), beamY, outer(beamY) - 0.4), turn(inner(beamY), beamY, outer(beamY) - 0.4), 1.4, 1.2, normal);
        for (const x of [-27, -19, -10, 0, 10, 19, 27]) {
          const u = x / (half + 3.6);
          const y0 = spring + Math.sqrt(Math.max(0, 1 - u * u)) * (rise + 3.6);
          if (y0 >= beamY - 0.5) continue;
          kit.beam(turn(x, y0, outer(y0) - 0.4), turn(x, beamY, outer(beamY) - 0.4), 0.7, 0.8, normal);
        }
      }
    }
  }

  // ---- the first floor --------------------------------------------------------------------
  {
    const deck = EIFFEL.floor1Side / 2;
    kit.material = 'deck';
    kit.squareRing(49, floor1 - 0.9, deck + 0.25, deck - 0.8); // the frieze
    kit.squareRing(floor1 - 0.9, floor1, deck, coarse ? 0 : 14); // the floor
    if (!coarse) {
      kit.material = 'ironLow';
      kit.squareRing(floor1, floor1 + 0.6, deck + 0.8, deck - 0.6); // the cornice
      if (detail === 0) {
        kit.squareRing(floor1 + 0.6, floor1 + 1.7, deck, deck - 0.25); // the parapet
        kit.squareRing(49.6, 50.6, deck + 0.7, deck - 0.4); // a moulding along the frieze's foot
        // pilasters along the frieze: the rhythm of its arcade
        for (let side = 0; side < 4; side++) {
          for (let k = -7; k <= 7; k++) {
            const t = k * 4.5, n = deck + 0.25;
            const [x, z, hx, hz] = side === 0 ? [t, n, 0.5, 0.35] : side === 1 ? [n, t, 0.35, 0.5] : side === 2 ? [t, -n, 0.5, 0.35] : [-n, t, 0.35, 0.5];
            kit.box(x, z, 50.6, floor1 - 0.9, hx, hz, [false, false]);
          }
        }
      }
      // the glass pavilions along its four sides and their roofs
      for (let side = 0; side < 4; side++) {
        const d = deck - 8;
        const [x, z, hx, hz] = side === 0 ? [0, d, 16, 3.5] : side === 1 ? [d, 0, 3.5, 16] : side === 2 ? [0, -d, 16, 3.5] : [-d, 0, 3.5, 16];
        kit.material = 'glass';
        kit.box(x, z, floor1, floor1 + 5.2, hx, hz, [false, false]);
        kit.material = 'deck';
        kit.box(x, z, floor1 + 5.2, floor1 + 5.8, hx + 0.6, hz + 0.6);
      }
    }
  }

  // ---- the second floor -------------------------------------------------------------------
  {
    const deck = EIFFEL.floor2Side / 2;
    kit.material = 'deck';
    kit.squareRing(110.5, floor2 - 0.8, deck + 0.3, deck - 0.8);
    kit.squareRing(floor2 - 0.8, floor2, deck, coarse ? 0 : 5);
    kit.material = 'glass';
    kit.box(0, 0, floor2, floor2 + 5.4, 13, 13, [false, false]);
    kit.material = 'deck';
    kit.box(0, 0, floor2 + 5.4, floor2 + 6.1, 13.8, 13.8);
    if (!coarse) {
      kit.material = 'ironMid';
      kit.squareRing(floor2, floor2 + 0.55, deck + 0.7, deck - 0.6);
      if (detail === 0) {
        kit.squareRing(floor2 + 0.55, floor2 + 1.6, deck, deck - 0.25);
        kit.squareRing(floor2 + 6.1, floor2 + 7.0, 13.6, 13.4);
      }
    }
  }

  // ---- the belt where the legs have met ------------------------------------------------------
  if (!coarse) {
    kit.material = 'ironMid';
    kit.squareRing(merge - 1.4, merge + 1.4, outer(merge) + 0.7, outer(merge) - 0.7);
  }

  // ---- the top: cabin, third floor, upper cabin, lantern, cupola, antennas ------------------------
  {
    const deck = EIFFEL.floor3Side / 2;
    kit.material = 'glass';
    kit.box(0, 0, shaftTop - 1.5, floor3 - 0.8, 7.2, 7.2, [true, false]);
    kit.box(0, 0, floor3, floor3 + 7.2, 6.4, 6.4, [false, false]);
    kit.material = 'ironHigh';
    kit.squareRing(floor3 - 0.8, floor3, deck, 0);
    if (!coarse) kit.squareRing(floor3, floor3 + 1.2, deck, deck - 0.25);
    kit.box(0, 0, floor3 + 7.2, floor3 + 8.0, 7.3, 7.3);
    const seg = coarse ? 6 : 12;
    const lantern = floor3 + 8;
    kit.lathe([[3.9, lantern], [3.9, lantern + 6.2], [4.6, lantern + 6.2], [4.6, lantern + 6.8], [3.7, lantern + 6.8], [3.4, lantern + 8.6], [2.5, lantern + 10.6], [1.2, lantern + 12], [0.75, lantern + 12.6]], seg, Math.PI / seg);
    kit.lathe([[0.75, lantern + 12.6], [0.85, EIFFEL.ironTop], [0.6, EIFFEL.ironTop + 0.4]], coarse ? 4 : 8);
    kit.material = 'mast';
    kit.lathe([[1.05, EIFFEL.ironTop + 0.4], [0.95, 313], [0.55, 313.6], [0.5, 324], [0.25, 324.4], [0.18, EIFFEL.top], [0, EIFFEL.top + 0.1]], coarse ? 4 : 8);
  }

  return kit.finish();
}
