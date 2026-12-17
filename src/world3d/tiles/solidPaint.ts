import type { RoadPoint as Pt } from './roadNetwork.ts';

type Color = [number, number, number];
type Corner = [number, number, number, number];
/** One end of a painted run: its centre, the half width across it, the ground and the lift over it. */
export type PaintEnd = { x: number; z: number; across: Pt; h: number; lift: number };
type Tip = PaintEnd & { out: Pt; width: number; used?: boolean };

/** A break this short (m) in a solid line is no junction: nothing can turn through it. */
const BREAK = 3;
const TOUCH = 0.02;

/** Solid lines are cut piece by piece: by each segment, each deck and every road that brushes
 * the stripe. Remember where each piece ends, then close the short breaks between pieces
 * that run on in line. Real openings (a side street, a crossing) are wider and stay. */
export class SolidPaint {
  private tips: Tip[] = [];

  add(a: PaintEnd, b: PaintEnd, width: number) {
    const dx = b.x - a.x, dz = b.z - a.z, len = Math.hypot(dx, dz);
    if (len < 1e-9) return;
    this.tips.push({ ...a, width, out: [-dx / len, -dz / len] }, { ...b, width, out: [dx / len, dz / len] });
  }

  close(scale: number, inside: (x: number, z: number) => boolean, groundAt: (x: number, z: number) => number,
    triangle: (corners: Corner[], color: Color, facing: 'up') => void, color: Color) {
    const cell = BREAK * scale, cells = new Map<string, Tip[]>();
    const pairs: { a: Tip; b: Tip; d: number }[] = [];
    for (const b of this.tips) {
      const cx = Math.floor(b.x / cell), cz = Math.floor(b.z / cell);
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const a of cells.get((cx + i) + ',' + (cz + j)) ?? []) {
        if (a.width !== b.width || Math.abs(a.h + a.lift - b.h - b.lift) > 0.3) continue;
        const dx = b.x - a.x, dz = b.z - a.z, d = Math.hypot(dx, dz);
        if (d > cell) continue;
        if (d > TOUCH * scale) {
          if (a.out[0] * dx + a.out[1] * dz < 0.8 * d || b.out[0] * dx + b.out[1] * dz > -0.8 * d) continue;
        } else if (a.out[0] * b.out[0] + a.out[1] * b.out[1] > -0.5) continue;
        pairs.push({ a, b, d });
      }
      const key = cx + ',' + cz, list = cells.get(key);
      if (list) list.push(b); else cells.set(key, [b]);
    }
    for (const { a, b, d } of pairs.sort((p, q) => p.d - q.d)) {
      if (a.used || b.used) continue;
      a.used = b.used = true;
      if (d <= TOUCH * scale || !inside((a.x + b.x) / 2, (a.z + b.z) / 2)) continue;
      const sign = a.across[0] * b.across[0] + a.across[1] * b.across[1] < 0 ? -1 : 1;
      const steps = Math.ceil(d / (0.5 * scale));
      const point = (t: number, side: number): Corner => {
        const x = a.x + (b.x - a.x) * t + side * (a.across[0] + (sign * b.across[0] - a.across[0]) * t);
        const z = a.z + (b.z - a.z) * t + side * (a.across[1] + (sign * b.across[1] - a.across[1]) * t);
        const h = a.h + (b.h - a.h) * t, lift = a.lift + (b.lift - a.lift) * t;
        // a crease of the ground between the ends must not bury the paint
        const ground = groundAt(x, z);
        return [x, z, ground > h && ground - h < 0.3 ? ground : h, lift];
      };
      for (let n = 0; n < steps; n++) {
        const p = point(n / steps, 1), q = point((n + 1) / steps, 1), r = point((n + 1) / steps, -1), s = point(n / steps, -1);
        triangle([p, q, r], color, 'up');
        triangle([p, r, s], color, 'up');
      }
    }
    this.tips.length = 0;
  }
}
