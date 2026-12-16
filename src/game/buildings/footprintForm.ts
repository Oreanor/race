import { simplifyRing, type RoofPoint } from './RoofGenerator.ts';

/**
 * Box-like, round and half-round plans can carry windows on short runs.
 * More jagged plans keep their skin but leave narrow returns unglazed.
 */

function area(pts: RoofPoint[]) {
  let s = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    s += a.x * b.z - b.x * a.z;
  }
  return s / 2;
}

function convex(pts: RoofPoint[]) {
  let sign = 0;
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const a = pts[i], b = pts[(i + 1) % n], c = pts[(i + 2) % n];
    const cross = (b.x - a.x) * (c.z - b.z) - (b.z - a.z) * (c.x - b.x);
    if (Math.abs(cross) < 1e-8) continue;
    const s = Math.sign(cross);
    if (!sign) sign = s;
    else if (s !== sign) return false;
  }
  return true;
}

function circular(pts: RoofPoint[]) {
  let cx = 0, cz = 0;
  for (const p of pts) { cx += p.x; cz += p.z; }
  cx /= pts.length; cz /= pts.length;
  const radii = pts.map((p) => Math.hypot(p.x - cx, p.z - cz));
  const mean = radii.reduce((s, r) => s + r, 0) / radii.length;
  if (mean < 1.2) return false;
  const rms = Math.sqrt(radii.reduce((s, r) => s + (r - mean) ** 2, 0) / radii.length);
  return rms / mean < 0.14;
}

function semicircle(pts: RoofPoint[]) {
  if (pts.length < 5 || !convex(pts)) return false;
  let maxL = 0, maxI = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    const l = Math.hypot(b.x - a.x, b.z - a.z);
    if (l > maxL) { maxL = l; maxI = i; }
  }
  const a = pts[maxI], b = pts[(maxI + 1) % pts.length];
  const mx = (a.x + b.x) / 2, mz = (a.z + b.z) / 2, R = maxL / 2;
  if (R < 2.5) return false;
  let onArc = 0;
  for (let i = 0; i < pts.length; i++) {
    if (i === maxI) continue;
    const p = pts[i];
    if (Math.abs(Math.hypot(p.x - mx, p.z - mz) - R) / R < 0.18) onArc++;
  }
  return onArc >= pts.length * 0.55;
}

/** Edges only along the plan's two principal axes, few enough corners for 1–4 boxes. */
function rectilinearBoxes(pts: RoofPoint[]) {
  let maxL = 0, ux = 1, uz = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    const l = Math.hypot(b.x - a.x, b.z - a.z);
    if (l > maxL) { maxL = l; ux = (b.x - a.x) / l; uz = (b.z - a.z) / l; }
  }
  const vx = -uz, vz = ux;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    const dx = b.x - a.x, dz = b.z - a.z;
    const l = Math.hypot(dx, dz) || 1;
    const du = (dx * ux + dz * uz) / l, dv = (dx * vx + dz * vz) / l;
    if (Math.min(Math.abs(du), Math.abs(dv)) > 0.18) return false;
  }
  // rectangle 4, L 6, U/T 8, four boxes ~10–12
  return pts.length <= 12;
}

/** True when old-city / modern window pictures still make sense on this outline. */
export function simpleFootprint(points: RoofPoint[], holes = 0): boolean {
  const ring = simplifyRing(points);
  if (ring.length < 3) return true;
  if (holes > 1) return false;
  if (ring.length <= 4) return convex(ring) && Math.abs(area(ring)) > 1;
  if (circular(ring) || semicircle(ring)) return true;
  // a convex nave, an apse, a chamfered box: still a simple silhouette
  if (convex(ring) && ring.length <= 16) return true;
  return rectilinearBoxes(ring);
}
