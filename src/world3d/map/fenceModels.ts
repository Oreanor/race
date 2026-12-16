import * as THREE from 'three';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { FENCE_FULL_M, FENCE_HALF_M, MILITARY_FENCE_HEIGHT, type FencePart } from '../tiles/fenceStyle.ts';

// The shapes fences are built of (tiles/fenceStyle): three posts and the panels that hang
// between them, one instance a bay. A panel is drawn for a bay one unit long (x from −0.5 to
// 0.5, stretched to the bay by its instance), y and z in metres; +z faces out of the wood.
// Everything is a few flat faces: thin boards and laths are one face seen from both sides
// (drawn twice, so the materials need no double side), bars have three sides.

type XY = [number, number];
type XYZ = [number, number, number];

export class FenceShape {
  private positions: number[] = [];

  private tri(a: XYZ, b: XYZ, c: XYZ) {
    this.positions.push(...a, ...b, ...c);
  }

  /** A flat piece in the plane `z`, seen from both sides. `outline`: convex, anticlockwise from +z. */
  plate(outline: XY[], z: number) {
    for (let i = 1; i + 1 < outline.length; i++) {
      const a: XYZ = [...outline[0], z], b: XYZ = [...outline[i], z], c: XYZ = [...outline[i + 1], z];
      this.tri(a, b, c);
      this.tri(a, c, b);
    }
    return this;
  }

  /**
   * The outline pushed through from z0 to z1: the two faces and the sides along its edges,
   * but for the edges listed in `open` (edge i runs from point i to the next).
   */
  slab(outline: XY[], z0: number, z1: number, open: number[] = []) {
    for (let i = 1; i + 1 < outline.length; i++) {
      this.tri([...outline[0], z1], [...outline[i], z1], [...outline[i + 1], z1]);
      this.tri([...outline[0], z0], [...outline[i + 1], z0], [...outline[i], z0]);
    }
    for (let i = 0; i < outline.length; i++) {
      if (open.includes(i)) continue;
      const p = outline[i], q = outline[(i + 1) % outline.length];
      this.tri([...p, z0], [...q, z0], [...q, z1]);
      this.tri([...p, z0], [...q, z1], [...p, z1]);
    }
    return this;
  }

  /** A box; `open` as in slab, over the edges bottom, right, top, left. */
  box(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, open: number[] = []) {
    return this.slab([[x0, y0], [x1, y0], [x1, y1], [x0, y1]], z0, z1, open);
  }

  /** An upright bar of three sides from y0 to y1, `rx` and `rz` out from its axis; no ends. */
  bar(x: number, y0: number, y1: number, rx: number, rz: number) {
    const ring: XY[] = [0, 1, 2].map((k) => {
      const angle = Math.PI / 2 + k * (Math.PI * 2 / 3);
      return [x + Math.cos(angle) * rx, Math.sin(angle) * rz];
    });
    for (let k = 0; k < 3; k++) {
      const p = ring[k], q = ring[(k + 1) % 3];
      this.tri([q[0], y0, q[1]], [p[0], y0, p[1]], [p[0], y1, p[1]]);
      this.tri([q[0], y0, q[1]], [p[0], y1, p[1]], [q[0], y1, q[1]]);
    }
    return this;
  }

  /** Four slopes from the rectangle at height `y` to a point over (or under) its middle. */
  pyramid(x0: number, x1: number, z0: number, z1: number, y: number, apex: number) {
    const corners: XYZ[] = [[x0, y, z1], [x1, y, z1], [x1, y, z0], [x0, y, z0]];
    const tip: XYZ = [(x0 + x1) / 2, apex, (z0 + z1) / 2];
    for (let k = 0; k < 4; k++) {
      const p = corners[k], q = corners[(k + 1) % 4];
      if (apex > y) this.tri(p, q, tip); else this.tri(q, p, tip);
    }
    return this;
  }

  /** Faceted (a normal a face), the corners a face's triangles share stored once. */
  done() {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geometry.computeVertexNormals();
    const merged = mergeVertices(geometry);
    merged.computeBoundingSphere();
    return merged;
  }
}

/** A slender iron post with a ball on top (metres). */
function ironPost() {
  return new FenceShape()
    .box(-0.03, 0.03, -0.25, 1.36, -0.03, 0.03, [0])
    .pyramid(-0.05, 0.05, -0.05, 0.05, 1.42, 1.485)
    .pyramid(-0.05, 0.05, -0.05, 0.05, 1.42, 1.355)
    .done();
}

/** A square wooden post under a pointed cap. */
function woodPost() {
  return new FenceShape()
    .box(-0.055, 0.055, -0.25, 1.2, -0.055, 0.055, [0, 2])
    .pyramid(-0.07, 0.07, -0.07, 0.07, 1.2, 1.29)
    .done();
}

/** A stone pier: the shaft, a cap stone and its pointed top. */
function pier() {
  return new FenceShape()
    .box(-0.17, 0.17, -0.25, 1.3, -0.17, 0.17, [0, 2])
    .box(-0.22, 0.22, 1.3, 1.38, -0.22, 0.22, [0])
    .pyramid(-0.2, 0.2, -0.2, 0.2, 1.38, 1.5)
    .done();
}

/** a rail the whole bay long: no ends (the posts hide them) */
const rail = (shape: FenceShape, y0: number, y1: number, z0: number, z1: number) => shape.box(-0.5, 0.5, y0, y1, z0, z1, [1, 3]);

/** Wrought iron: `bars` slender bars between two flat rails, tall and short in turn, each with a spearhead. */
function spearPanel(length: number, bars: number) {
  const shape = new FenceShape();
  rail(shape, 0.16, 0.2, -0.012, 0.012);
  rail(shape, 1.08, 1.12, -0.012, 0.012);
  const r = 0.013, head = 0.028 / length;
  for (let i = 0; i < bars; i++) {
    const x = -0.5 + (i + 0.5) / bars;
    const top = i % 2 === 0 ? 1.26 : 1.17;
    shape.bar(x, 0.18, top, r / length, r);
    shape.plate([[x, top - 0.01], [x + head, top + 0.045], [x, top + 0.14], [x - head, top + 0.045]], 0);
  }
  return shape.done();
}

/** Estate railing: four thin flat bars under a round top bar, a flat standard at mid bay. */
function estatePanel(length: number) {
  const shape = new FenceShape();
  for (const y of [0.2, 0.42, 0.64, 0.86]) rail(shape, y - 0.017, y + 0.017, -0.007, 0.007);
  rail(shape, 1.085, 1.125, -0.02, 0.02);
  const half = 0.02 / length;
  shape.box(-half, half, 0, 1.09, 0.008, 0.02, [0, 2]);
  return shape.done();
}

/** Pickets on two rails behind them: pointed boards, their tops dipping toward mid bay. */
function picketPanel(length: number, boards: number) {
  const shape = new FenceShape();
  rail(shape, 0.28, 0.36, -0.04, -0.005);
  rail(shape, 0.78, 0.86, -0.04, -0.005);
  const half = 0.0425 / length;
  for (let i = 0; i < boards; i++) {
    const x = -0.5 + (i + 0.5) / boards;
    const top = 0.97 + 0.21 * (2 * x) ** 2;
    shape.plate([[x - half, 0.08], [x + half, 0.08], [x + half, top - 0.055], [x, top], [x - half, top - 0.055]], 0.02);
  }
  return shape.done();
}

/** Two board rails and a cross of boards between them, one in front of the other. */
function crossPanel() {
  const shape = new FenceShape();
  rail(shape, 0.24, 0.34, -0.016, 0.016);
  rail(shape, 0.96, 1.06, -0.016, 0.016);
  shape.slab([[-0.5, 0.315], [0.5, 0.895], [0.5, 0.985], [-0.5, 0.405]], 0.016, 0.04, [1, 3]);
  shape.slab([[-0.5, 0.895], [0.5, 0.315], [0.5, 0.405], [-0.5, 0.985]], -0.04, -0.016, [1, 3]);
  return shape.done();
}

/** What of a convex outline lies between x = −0.5 and 0.5. */
function clipToBay(outline: XY[]) {
  let points = outline;
  for (const side of [-1, 1]) {
    const inside = (p: XY) => p[0] * side <= 0.5;
    const next: XY[] = [];
    for (let i = 0; i < points.length; i++) {
      const p = points[i], q = points[(i + 1) % points.length];
      if (inside(p)) next.push(p);
      if (inside(p) !== inside(q)) {
        const t = (0.5 * side - p[0]) / (q[0] - p[0]);
        next.push([0.5 * side, p[1] + (q[1] - p[1]) * t]);
      }
    }
    points = next;
  }
  return points;
}

/**
 * Garden trellis: thin laths at 45° both ways in a frame of two rails, `pitches` laths to the
 * bay each way (so the pattern runs on from bay to bay).
 */
function latticePanel(length: number, pitches: number) {
  const shape = new FenceShape();
  const y0 = 0.22, y1 = 1.1;
  rail(shape, 0.16, y0, -0.02, 0.02);
  rail(shape, y1, 1.16, -0.02, 0.02);
  // a lath climbs the frame's height over this much of the bay; half its width along the bay
  const run = (y1 - y0) / length, half = 0.03 / length;
  for (let j = -Math.ceil(run * pitches); j < pitches; j++) {
    const x = -0.5 + j / pitches;
    const lath = clipToBay([[x - half, y0], [x + half, y0], [x + run + half, y1], [x + run - half, y1]]);
    if (lath.length < 3) continue;
    shape.plate(lath, 0.008);
    // and its mirror image, leaning the other way, behind it
    shape.plate(lath.map(([px, py]): XY => [-px, py]).reverse(), -0.008);
  }
  return shape.done();
}

export function createFenceModels(): Record<FencePart, THREE.BufferGeometry> {
  const militaryPanel = new FenceShape();
  rail(militaryPanel, 0.1, 0.17, -0.025, 0.025);
  rail(militaryPanel, 1.48, 1.54, -0.025, 0.025);
  rail(militaryPanel, MILITARY_FENCE_HEIGHT - 0.07, MILITARY_FENCE_HEIGHT, -0.025, 0.025);
  for (let i = 1; i < 12; i++) militaryPanel.bar(i / 12 - 0.5, 0.14, MILITARY_FENCE_HEIGHT, 0.008, 0.025);
  return {
    fencePostIron: ironPost(),
    fencePostWood: woodPost(),
    fencePier: pier(),
    fenceSpear: spearPanel(FENCE_FULL_M, 8),
    fenceSpearHalf: spearPanel(FENCE_HALF_M, 4),
    fenceEstate: estatePanel(FENCE_FULL_M),
    fencePicket: picketPanel(FENCE_FULL_M, 9),
    fencePicketHalf: picketPanel(FENCE_HALF_M, 4),
    fenceCross: crossPanel(),
    fenceLattice: latticePanel(FENCE_FULL_M, 4),
    fenceLatticeHalf: latticePanel(FENCE_HALF_M, 2),
    fenceMilitaryPost: new FenceShape().box(-0.09, 0.09, -0.35, MILITARY_FENCE_HEIGHT, -0.09, 0.09).done(),
    fenceMilitaryPanel: militaryPanel.done(),
  };
}
