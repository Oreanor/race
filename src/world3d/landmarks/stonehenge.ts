import * as THREE from 'three';
import { MeshKit, v3, type V3 } from './meshKit.ts';
import { ringPoint, STONEHENGE, STONEHENGE_LAYOUT, type Lintel, type Stone } from './stonehengeLayout.ts';

// 023 stonehenge: Stonehenge, Wiltshire, as it stands today (landmarks/stonehengeLayout: the
// plan, the sizes, which stones stand, lean, lie or are gone).
//
// Each stone a rough block: a chamfered rectangle in section, a little narrower at the top,
// its corners nudged by a seeded hand so no two are alike, its top rounded (or level where a
// lintel lies on it); faceted like the game's props. The sarsen lintels curve with the ring.
//
// detail 0 (near): every stone, four bands to a stone; 1: every stone but the stumps, two bands;
// 2 (far): the standing sarsens, the trilithons, their lintels and the Heel Stone as plain blocks.

export const STONEHENGE_PALETTE: Record<string, string> = {
  sarsen: '#aaa596',
  sarsenAged: '#9b9584',
  bluestone: '#8a8a86',
  altar: '#8e8a70',
};

function seeded(id: string) {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296 * 2 - 1;
  };
}

/** a chamfered rectangle w × d round the origin (8 corners; 4 with no chamfer) */
function section(w: number, d: number, chamfer: number): [number, number][] {
  const x = w / 2, z = d / 2;
  if (chamfer <= 0) return [[-x, -z], [x, -z], [x, z], [-x, z]];
  const c = Math.min(chamfer, x * 0.6, z * 0.6);
  return [[-x + c, -z], [x - c, -z], [x, -z + c], [x, z - c], [x - c, z], [-x + c, z], [-x, z - c], [-x, -z + c]];
}

const UP = v3(0, 1, 0), DOWN = v3(0, -1, 0);

/** One stone, built upright in its own frame, then set in place by its pose. */
function addStone(kit: MeshKit, s: Stone, detail: 0 | 1 | 2) {
  kit.material = s.material;
  const rand = seeded(s.id);
  const lying = s.pose === 'lie';
  // its own frame: width along x, depth along z, from the foot (y0) to the top (len)
  const len = s.h;
  const y0 = lying ? 0 : -STONEHENGE.footing;
  const thick = Math.min(s.w, s.d);
  const plain = detail === 2;
  const flat = s.flatTop || plain;
  const shoulder = flat ? Math.min(0.08, len * 0.2) : Math.min(thick * 0.28, len * 0.3);
  const fractions = detail === 0 ? [0, 0.4, 0.78, 1] : [0, 1];
  const base = section(s.w, s.d, plain ? 0 : thick * 0.3);
  const taper = s.material === 'bluestone' ? 0.16 : 0.1;
  const jitter = plain ? 0 : 0.1 * thick * s.rough;

  // the pose: where the stone's own frame goes
  const m = new THREE.Matrix4();
  const lift = new THREE.Matrix4().makeTranslation(s.x, s.lift ?? 0, s.z);
  const turn = new THREE.Matrix4().makeRotationY(s.yaw);
  m.multiplyMatrices(lift, turn);
  if (lying) {
    // its length along local x, lying on its broad face, settled a little into the turf
    const roll = new THREE.Matrix4().makeRotationX(rand() * 0.06);
    const down = new THREE.Matrix4().makeTranslation(0, s.w / 2 - 0.12, 0);
    const over = new THREE.Matrix4().makeRotationZ(-Math.PI / 2);
    const centre = new THREE.Matrix4().makeTranslation(0, -len / 2, 0);
    m.multiply(down).multiply(roll).multiply(over).multiply(centre);
  } else if (s.lean) {
    m.multiply(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(s.lean[0], 0, s.lean[1], 'XZY')));
  }
  // a lying stone's section lies sideways: its own x is up, its z across: w thick, d across
  const put = (p: V3) => p.applyMatrix4(m);

  const rings: V3[][] = [];
  const bulge = fractions.map(() => 1 + rand() * 0.05 * s.rough);
  fractions.forEach((f, i) => {
    const y = i === fractions.length - 1 ? len - shoulder : y0 + (len - shoulder - y0) * f;
    const scale = (1 - taper * Math.max(0, y) / len) * bulge[i];
    const shift = [rand() * jitter * 0.6, rand() * jitter * 0.6];
    rings.push(base.map(([x, z]) => put(v3(
      x * scale + shift[0] + rand() * jitter,
      y + (i > 0 && !flat ? rand() * jitter * 0.6 : 0),
      z * scale + shift[1] + rand() * jitter,
    ))));
  });
  for (let i = 0; i < rings.length - 1; i++) kit.loft(rings[i], rings[i + 1]);

  // the top: a level face, or an inset ring and a low dome
  const up = UP.clone().transformDirection(m);
  const topScale = (1 - taper) * (flat ? 0.94 : 0.72);
  const last = rings[rings.length - 1];
  if (plain) {
    kit.fan(last, up);
  } else if (detail === 1) {
    // the shoulder and the dome as one low cone
    const peak = put(v3(0, len + (flat ? 0 : thick * 0.06 * s.rough), 0));
    for (let k = 0; k < last.length; k++) kit.tri(peak, last[k], last[(k + 1) % last.length], up);
  } else {
    const top = base.map(([x, z]) => put(v3(x * topScale + rand() * jitter * 0.5, len + (flat ? 0 : rand() * jitter * 0.3), z * topScale + rand() * jitter * 0.5)));
    kit.loft(last, top);
    const peak = put(v3(rand() * jitter, len + (flat ? 0 : thick * 0.06 * s.rough), rand() * jitter));
    for (let k = 0; k < top.length; k++) kit.tri(peak, top[k], top[(k + 1) % top.length], up);
  }
  // a lying stone shows its foot
  if (lying) kit.fan(rings[0], DOWN.clone().transformDirection(m));
}

/** A lintel: a chamfered section swept along the ring or straight across a trilithon. */
function addLintel(kit: MeshKit, l: Lintel, detail: 0 | 1 | 2) {
  kit.material = 'sarsen';
  const rand = seeded(l.id);
  const h = l.y1 - l.y0;
  const sec = section(l.width, h, detail === 2 ? 0 : 0.14);
  const jitter = detail === 2 ? 0 : 0.035;
  // the path: points along it and the way across (horizontal) at each
  const path: { at: [number, number]; across: [number, number] }[] = [];
  if (l.kind === 'arc') {
    const steps = detail === 0 ? 4 : detail === 1 ? 2 : 1;
    for (let i = 0; i <= steps; i++) {
      const phi = l.a0 + (l.a1 - l.a0) * i / steps;
      path.push({ at: ringPoint(l.r, phi), across: ringPoint(1, phi) });
    }
  } else {
    const ux = Math.cos(l.yaw), uz = -Math.sin(l.yaw);
    for (const s of [-1, 1]) path.push({ at: [l.x + ux * s * l.length / 2, l.z + uz * s * l.length / 2], across: [uz, -ux] });
  }
  const rings = path.map(({ at, across }, i) => {
    const sag = i === 0 || i === path.length - 1 ? 0 : rand() * jitter;
    return sec.map(([u, v]) => v3(
      at[0] + across[0] * u + rand() * jitter,
      l.y0 + h / 2 + v + sag,
      at[1] + across[1] * u + rand() * jitter,
    ));
  });
  for (let i = 0; i < rings.length - 1; i++) kit.loft(rings[i], rings[i + 1], [i === 0, i === rings.length - 2]);
}

export function buildStonehenge(detail: 0 | 1 | 2): Map<string, THREE.BufferGeometry> {
  const kit = new MeshKit();
  for (const s of STONEHENGE_LAYOUT.stones) {
    if (detail === 2 && !s.big) continue;
    if (detail === 1 && s.ghost) continue;
    addStone(kit, s, detail);
  }
  for (const l of STONEHENGE_LAYOUT.lintels) addLintel(kit, l, detail);
  return kit.finish();
}
