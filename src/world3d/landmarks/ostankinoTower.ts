import * as THREE from 'three';
import { MeshKit, v3, type V3 } from './meshKit.ts';
import { OSTANKINO, coneRadius, shaftRadius } from './ostankinoProfile.ts';

// 015 ostankino_tower: the Ostankino TV tower, Moscow, at its measured size.
//
// Dimensions and sources: landmarks/ostankinoProfile.
//
// detail 0 (near): every ring and rib; 1: the main rings; 2 (across the city): the shape.

export const OSTANKINO_PALETTE: Record<string, string> = {
  concrete: '#bdb7ab',
  concreteDark: '#a39d92',
  light: '#e2e1dc',
  glass: '#5b6a6c',
  dark: '#3c4144',
  steel: '#a9aba8',
  mastRed: '#c23b2d',
  mastWhite: '#ecebe5',
};

const O = OSTANKINO;

const polar = (r: number, a: number, y: number) => v3(Math.cos(a) * r, y, Math.sin(a) * r);

export function buildOstankinoTower(detail: 0 | 1 | 2): Map<string, THREE.BufferGeometry> {
  const kit = new MeshKit();
  const seg = detail === 0 ? 28 : detail === 1 ? 18 : 10;

  /** a ring round the shaft: a short cylinder of radius r from y0 to y1 */
  const ring = (y0: number, y1: number, r: number, material: string, segments = seg) => {
    kit.material = material;
    kit.lathe([[r, y0], [r, y1]], segments, Math.PI / segments);
  };
  /** stacked bands, alternating two materials */
  const bands = (y0: number, y1: number, r: number, step: number, a: string, b: string) => {
    let k = 0;
    for (let y = y0; y < y1 - 1e-3; y += step, k++) ring(y, Math.min(y1, y + step), r, k % 2 ? b : a);
  };

  // ---- the cone on its ten legs, the arches between them -------------------------------------
  {
    const sectors = O.legs;
    const perSector = detail === 0 ? 10 : detail === 1 ? 6 : 4;
    const columns = sectors * perSector;
    const legHalf = 2.6 / O.coneFoot; // a leg's half width at the foot, radians
    const gapHalf = Math.PI / sectors - legHalf;
    /** where the wall begins at angle a: the ground on a leg, the arch over a gap */
    const foot = (a: number) => {
      const sector = 2 * Math.PI / sectors;
      const off = ((a % sector) + sector) % sector - sector / 2; // 0 at a gap's middle
      const u = Math.abs(off) / gapHalf;
      if (u >= 1) return 0;
      return O.archSpring + (O.archApex - O.archSpring) * Math.pow(1 - u, 0.55);
    };
    // legs at angles k·36°, gaps half way between
    const rows = detail === 2 ? [O.coneTop] : [24, 36, 50, O.coneTop];
    const wall = 0.9;
    for (let c = 0; c < columns; c++) {
      const a0 = (c / columns) * Math.PI * 2, a1 = ((c + 1) / columns) * Math.PI * 2;
      const f0 = foot(a0), f1 = foot(a1);
      const levels = [Math.max(f0, f1) + 0.01, ...rows.filter((y) => y > Math.max(f0, f1) + 0.5)];
      const mid = (a0 + a1) / 2;
      const out = polar(1, mid, 0);
      kit.material = 'concrete';
      // outer face: the bottom edge follows the arch, then rows up to the shaft
      let lo0 = polar(coneRadius(f0), a0, f0), lo1 = polar(coneRadius(f1), a1, f1);
      for (const y of levels) {
        const hi0 = polar(coneRadius(y), a0, y), hi1 = polar(coneRadius(y), a1, y);
        kit.quad(lo0, lo1, hi1, hi0, out);
        lo0 = hi0; lo1 = hi1;
      }
      if (detail === 2) continue;
      // inner face, seen through the arches
      const inn = out.clone().negate();
      let li0 = polar(coneRadius(f0) - wall, a0, f0), li1 = polar(coneRadius(f1) - wall, a1, f1);
      for (const y of levels) {
        const hi0 = polar(coneRadius(y) - wall, a0, y), hi1 = polar(coneRadius(y) - wall, a1, y);
        kit.quad(li0, li1, hi1, hi0, inn);
        li0 = hi0; li1 = hi1;
      }
      // the arch's soffit: the wall's thickness along the opening
      if (f0 > 0 || f1 > 0) {
        kit.material = 'concreteDark';
        const gapMid = (Math.floor(mid / (2 * Math.PI / sectors)) + 0.5) * (2 * Math.PI / sectors);
        const toGap = polar(coneRadius(5), gapMid, 2).sub(polar(coneRadius((f0 + f1) / 2), mid, (f0 + f1) / 2));
        kit.quad(polar(coneRadius(f0), a0, f0), polar(coneRadius(f1), a1, f1), polar(coneRadius(f1) - wall, a1, f1), polar(coneRadius(f0) - wall, a0, f0), toGap);
      }
    }
    // the legs: ribs up the cone, splayed feet at the ground
    for (let k = 0; k < sectors; k++) {
      const a = (k / sectors) * Math.PI * 2;
      const n = polar(1, a, 0);
      kit.material = 'concreteDark';
      if (detail < 2) kit.beam(polar(coneRadius(0) + 0.5, a, 0), polar(coneRadius(O.coneTop) + 0.3, a, O.coneTop), 3.4, 1.4, n);
      kit.material = 'concrete';
      kit.beam(polar(O.coneFoot + 4.5, a, -0.3), polar(coneRadius(12) + 0.4, a, 12), 5.2, 2.6, n, [true, true]);
      // a round window high in each bay
      if (detail === 0) {
        const b = a + Math.PI / sectors;
        const y = 31, r = coneRadius(y) + 0.12;
        const c0 = polar(r, b, y);
        const tangent = polar(1, b + Math.PI / 2, 0);
        const slope = new THREE.Vector3(0, 1, 0).addScaledVector(polar(1, b, 0), -(O.coneFoot - O.shaftLow) / O.coneTop).normalize();
        const rim: V3[] = [];
        for (let i = 0; i < 10; i++) {
          const t = (i / 10) * Math.PI * 2;
          rim.push(c0.clone().addScaledVector(tangent, Math.cos(t) * 2.1).addScaledVector(slope, Math.sin(t) * 2.1));
        }
        kit.material = 'dark';
        kit.fan(rim, polar(1, b, 0));
      }
    }
    // the inner shaft standing inside the cone
    if (detail < 2) { kit.material = 'concreteDark'; kit.lathe([[3.75, 0], [3.75, O.coneTop]], 12); }
  }

  // ---- the shaft ---------------------------------------------------------------------------
  kit.material = 'concrete';
  kit.lathe([[O.shaftLow, O.coneTop], [O.shaftHigh, O.concreteTop]], seg);
  const at = (y: number, extra: number) => shaftRadius(y) + extra;

  // the rings and balconies (heights from the infographic and OSM, depths from the photo)
  if (detail === 0) {
    for (const y of [85, 128, 132, 201, 239, 288, 305]) ring(y, y + 1.6, at(y, 1.1), 'light');
  }
  // 147 m: balcony
  ring(146.5, 147.4, at(147, 3.2), 'light');
  if (detail < 2) ring(147.4, 149.6, at(147, 2.4), 'glass');
  ring(149.6, 150.4, at(147, 3.0), 'light');
  // 243–253 m: the equipment floors
  if (detail < 2) bands(243, 253, 9.6, 1.7, 'light', 'glass');
  else ring(243, 253, 9.6, 'light');
  // 257–273 m: rings, the 269 m balcony
  if (detail === 0) for (const y of [257, 261, 265]) ring(y, y + 1.4, 8.1, 'light');
  ring(269, 273, 8.6, detail < 2 ? 'glass' : 'light');
  ring(268.4, 269.2, 9.0, 'light');
  // 323–363 m: under-cone, restaurant floors, the 337 m deck (23 m across), the upper floors
  kit.material = 'concrete';
  kit.lathe([[at(318, 0), 318], [8.2, 323], [9.6, 325]], seg);
  if (detail < 2) bands(325, 337, 9.6, 2, 'light', 'glass');
  else ring(325, 337, 9.6, 'light');
  ring(337, 337.9, 11.5, 'light');
  ring(337.9, 340.5, 11.0, 'glass');
  ring(340.5, 341.4, 11.5, 'light');
  if (detail < 2) bands(341.4, 360, 9.6, 2.3, 'concrete', 'glass');
  else ring(341.4, 360, 9.6, 'concrete');
  kit.material = 'concrete';
  kit.lathe([[9.6, 360], [8.1, 361], [8.1, 363], [at(364, 0), 364]], seg);
  // the crown at the top of the concrete
  ring(384, 388, 6, 'light');

  // ---- the antenna: steel, platforms, red and white high up -------------------------------------
  const aseg = detail === 0 ? 12 : detail === 1 ? 8 : 6;
  const mast = (y0: number, y1: number, r0: number, r1: number, banded: boolean) => {
    if (!banded || detail === 2) {
      kit.material = banded ? 'mastRed' : 'steel';
      kit.lathe([[r0, y0], [r1, y1]], aseg);
      return;
    }
    const step = 6;
    for (let y = y0, k = 0; y < y1 - 1e-3; y += step, k++) {
      const ya = y, yb = Math.min(y1, y + step);
      kit.material = k % 2 ? 'mastWhite' : 'mastRed';
      kit.lathe([[r0 + (r1 - r0) * (ya - y0) / (y1 - y0), ya], [r0 + (r1 - r0) * (yb - y0) / (y1 - y0), yb]], aseg);
    }
  };
  const platform = (y: number, r: number) => {
    kit.material = 'steel';
    kit.lathe([[r, y], [r, y + 1.2]], aseg);
  };
  mast(388, 421, 2.0, 2.0, false);
  platform(420.5, 3.8);
  mast(421.7, 454, 1.9, 1.75, false);
  platform(454, 3.0);
  mast(455.2, 478, 1.5, 1.4, true);
  platform(478, 2.5);
  mast(479.2, 503, 1.1, 1.0, true);
  platform(503, 1.7);
  mast(504.2, 523, 0.85, 0.85, true);
  platform(523, 1.4);
  kit.material = 'mastRed';
  kit.lathe([[0.65, 524.2], [0.3, O.top - 0.3], [0, O.top]], aseg);

  return kit.finish();
}
