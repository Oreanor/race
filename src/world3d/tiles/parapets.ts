import type { RoadPoint as Pt } from './roadNetwork.ts';

type Color = [number, number, number];
type Corner = [number, number, number, number];
type End = { p: Pt; inner: Pt; h: number; joined?: boolean };
export type Parapet = { a: End; b: End; face: Color; back: Color; cap: Color };
type Mesh = {
  quad(corners: Corner[], color: Color, facing?: 'up' | 'down'): void;
  triangle(corners: Corner[], color: Color, facing?: 'up' | 'down'): void;
  bridgeSolids: number[];
  parapets: Parapet[];
};
export const PARAPET = 0.75;
export const PARAPET_WIDTH = 0.3;
const BASE = 0.05;

/** Join after clipping: a ramp, a mapped outline and a main deck can
 * contribute different sides of one corner. Both the mesh and the collision
 * ring must terminate on exactly the same section. */
export function buildParapets(mesh: Mesh, scale: number) {
  const tips = new Map<string, { end: End; other: End }[]>();
  const side = (p: Pt, q: Pt, h: number, color: Color) =>
    mesh.quad([[...p, h, BASE], [...q, h, BASE], [...q, h, PARAPET], [...p, h, PARAPET]], color);
  const connect = (a: End, b: End, wall: Parapet) => {
    const key = Math.round(a.p[0] * 1000) + ',' + Math.round(a.p[1] * 1000);
    const list = tips.get(key) ?? [];
    const mate = list.find(({ end }) => !end.joined && Math.abs(end.h - a.h) < 0.45);
    if (!mate) {
      list.push({ end: a, other: b });
      tips.set(key, list);
      return;
    }
    const c = mate.end, d = mate.other;
    a.p = c.p;
    a.h = c.h = Math.max(a.h, c.h);
    a.joined = c.joined = true;
    const [x, z] = a.p;
    if (Math.hypot(a.inner[0] - c.inner[0], a.inner[1] - c.inner[1]) < 0.001) {
      a.inner = c.inner;
      return;
    }
    // Intersect the actual inward offsets. Bound the mitre by available
    // shoulder and segment length so a sharp turnout never makes a spike.
    const ux = b.p[0] - x, uz = b.p[1] - z, vx = d.p[0] - x, vz = d.p[1] - z;
    const det = ux * vz - uz * vx;
    if (Math.abs(det) > 1e-8) {
      const t = ((c.inner[0] - a.inner[0]) * vz - (c.inner[1] - a.inner[1]) * vx) / det;
      const ix = a.inner[0] + ux * t, iz = a.inner[1] + uz * t;
      if (Math.hypot(ix - x, iz - z) <= 0.65 * scale && t < 0.45 &&
        (ix - c.inner[0]) * vx + (iz - c.inner[1]) * vz < 0.45 * (vx * vx + vz * vz)) {
        a.inner = c.inner = [ix, iz];
        return;
      }
    }
    // A bevel closes the very acute corners without lengthening either arm.
    const top = a.h + PARAPET;
    mesh.triangle([[x, z, a.h, PARAPET], [...a.inner, a.h, PARAPET], [...c.inner, a.h, PARAPET]], wall.cap, 'up');
    side(a.inner, c.inner, a.h, wall.back);
    mesh.bridgeSolids.push(x, z, ...a.inner, ...c.inner, x, z, a.h + BASE, top, a.h + BASE, top, 0);
  };
  for (const wall of mesh.parapets) {
    connect(wall.a, wall.b, wall);
    connect(wall.b, wall.a, wall);
  }
  for (const { a, b, face, cap, back } of mesh.parapets) {
    const pt = (v: End, inner: boolean, y: number): Corner => [...(inner ? v.inner : v.p), v.h, y];
    mesh.quad([pt(a, false, BASE), pt(b, false, BASE), pt(b, false, PARAPET), pt(a, false, PARAPET)], face);
    mesh.quad([pt(a, false, PARAPET), pt(b, false, PARAPET), pt(b, true, PARAPET), pt(a, true, PARAPET)], cap, 'up');
    mesh.quad([pt(a, true, PARAPET), pt(b, true, PARAPET), pt(b, true, BASE), pt(a, true, BASE)], back);
    if (!a.joined) side(a.p, a.inner, a.h, face);
    if (!b.joined) side(b.inner, b.p, b.h, face);
    mesh.bridgeSolids.push(...a.p, ...b.p, ...b.inner, ...a.inner, a.h + BASE, a.h + PARAPET, b.h + BASE, b.h + PARAPET, 0);
  }
  mesh.parapets.length = 0;
}
