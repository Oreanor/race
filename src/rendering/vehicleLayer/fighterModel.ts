import * as THREE from 'three';
import { FIGHTER_FIN_TIP_RISE, FIGHTER_FIN_TIP_SETBACK, FIGHTER_ROLL_AXIS, FIGHTER_WIDTH_SCALE, FIGHTER_WING_SETBACK } from '@/game/Fighter';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { buildJetFlame, updateJetFlame, type JetFlame } from '../effects/JetFlame.ts';
import { fighterAlloy, fighterCanopy } from './fighterMaterial.ts';
import { registerPaint, type Insignia } from './garagePaint.ts';
import { blankMark, printMarks, wearMark } from './paintedMark.ts';
import { drawInsignia, isInsignia, type InsigniaKey } from './insignia.ts';
import { buildFighterRocket } from './fighterRocketModel.ts';
import { cityHaze } from '../cityHaze.ts';
import { metalSheen } from '../metalSheen.ts';

type Point = [number, number, number];
type Section = [z: number, x: number, width: number, top: number, bottom: number];
type WingSection = [x: number, leading: number, trailing: number, y: number, depth: number, trailingX?: number];
// The wings droop (anhedral, about 2.4 degrees, as a MiG-29's): the tips sit on the nozzles' axis.
const wingSections = ([
  [1.12, 2.26, -3.76, 1.640, 0.43], [2.02, 1.26, -3.81, 1.602, 0.35],
  [2.98, 0.37, -3.88, 1.562, 0.27], [4.99, -1.02, -4.07, 1.477, 0.21],
  [6.70, -2.22, -4.12, 1.406, 0.14], [7.26, -2.69, -3.55, 1.382, 0.065, 7.00],
] satisfies WingSection[]).map(([x, leading, trailing, y, depth, trailingX]): WingSection =>
  [x, leading - FIGHTER_WING_SETBACK, trailing - FIGHTER_WING_SETBACK, y, depth, trailingX]);
// The tailplanes a little above the nozzles' axis (nozzleY), rooted in the nacelle's flank: the root's trailing
// half leans in a little and passes the engine's ribs and nozzle ring with a clear gap.
const tailSections: WingSection[] = [
  [1.64, -4.62, -7.59, 1.44, 0.30, 1.58], [1.80, -4.76, -7.64, 1.45, 0.25],
  [2.93, -5.77, -7.91, 1.46, 0.19], [3.69, -6.49, -8.13, 1.47, 0.13],
  [3.94, -6.77, -7.89, 1.47, 0.09],
];
const fuselage: Section[] = [
  [-7.48, 0, 0.11, 1.55, 1.30], [-7.13, 0, 0.29, 1.65, 1.20],
  [-5.62, 0, 0.62, 1.83, 1.09], [-3.88, 0, 0.82, 1.96, 1.00],
  [-1.52, 0, 0.77, 2.15, 0.97], [0.61, 0, 0.73, 2.29, 1.01], [2.68, 0, 0.70, 2.31, 1.05],
  [4.13, 0, 0.67, 2.23, 1.09], [5.25, 0, 0.60, 2.10, 1.10], [6.57, 0, 0.41, 1.83, 1.18],
  [7.40, 0, 0.19, 1.55, 1.28], [7.92, 0, 0.025, 1.37, 1.34],
];
// The nacelle from the engine collar to the intake's mouth, drawn by four plain lines (t: 0 at
// the collar, 1 at the mouth): its outer edge opens once from the engine and runs out level into
// the mouth, its inner edge draws away from the fuselage in one straight taper, its top is
// one low arch, its bottom (as a MiG-29's) runs level back from the deep intake's lower lip and
// sweeps up in one arc to the collar. The section's shape,
// round behind and square in front, changes inside these lines (buildRoundedShell), never them.
const NACELLE_REAR = -6.48, NACELLE_MOUTH = 2.92;
function nacelleSection(z: number): Section {
  const t = (z - NACELLE_REAR) / (NACELLE_MOUTH - NACELLE_REAR);
  const outer = 1.57 + 0.24 * (1 - (1 - t) ** 3);
  const inner = 0.51 + 0.16 * t;
  const top = 1.91 - 0.06 * t + 0.2 * 6.75 * t * (1 - t) ** 2;
  const bottom = 0.62 + 0.23 * (1 - t) ** 1.8 * (1 + 0.35 * t);
  return [z, (outer + inner) / 2, (outer - inner) / 2, top, bottom];
}
const nacelle: Section[] = Array.from({ length: 21 }, (_, i) =>
  nacelleSection(THREE.MathUtils.lerp(NACELLE_REAR, NACELLE_MOUTH, i / 20)));
const intakeMouth = nacelle[nacelle.length - 1];
const wingspan = wingSections[wingSections.length - 1][0] * 2;
const intakeExtension = 0.2;
const intakeRake = 0.80;
const nozzleRadius = 0.41;
const nozzleEnd = -7.18;
// Station numbers run from the root to the tip on each wing.
const wingHardpoints = [
  { x: 2.50, y: 0.874, z: -0.48, wingY: 1.574, wave: 0 },
  { x: 3.55, y: 0.793, z: -0.96, wingY: 1.543, wave: 1 },
  { x: 4.60, y: 0.713, z: -1.42, wingY: 1.493, wave: 0 },
  { x: 5.65, y: 0.632, z: -1.87, wingY: 1.452, wave: 1 },
].map(point => ({ ...point, z: point.z - FIGHTER_WING_SETBACK }));
const modelHardpoints = [
  ...wingHardpoints.slice().reverse().map(point => ({ ...point, x: -point.x })),
  ...wingHardpoints,
];
export const FIGHTER_HARDPOINTS = modelHardpoints.map(point => ({ ...point, x: point.x * FIGHTER_WIDTH_SCALE }));
const shadowWidth = wingspan + 0.9;
export const FIGHTER_SHADOW_WIDTH = shadowWidth * FIGHTER_WIDTH_SCALE;
export const FIGHTER_SHADOW_LENGTH = 17.6;
const exhausts = new WeakMap<THREE.Object3D, JetFlame[]>();
const wingRockets = new WeakMap<THREE.Object3D, THREE.Mesh[]>();
const transformedAxis = new THREE.Vector3();

/** Keep the fuselage center where it was when the model rotates. */
export function placeFighterRollPivot(object: THREE.Object3D) {
  transformedAxis.set(0, FIGHTER_ROLL_AXIS, 0).applyQuaternion(object.quaternion);
  object.position.sub(transformedAxis);
  object.position.y += FIGHTER_ROLL_AXIS;
}

export function buildFighterShadow() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 192;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.filter = 'blur(3px)';
  ctx.fillStyle = '#fff';
  const shape = (points: number[][]) => {
    ctx.beginPath();
    for (const [i, [x, z]] of points.entries()) {
      const u = (x / shadowWidth + 0.5) * canvas.width, v = (z / FIGHTER_SHADOW_LENGTH + 0.5) * canvas.height;
      if (i === 0) ctx.moveTo(u, v);
      else ctx.lineTo(u, v);
    }
    ctx.closePath();
    ctx.fill();
  };
  const hullEdge = fuselage.map(([z, , width]) => [width, forebodyForward(z)]);
  shape([...hullEdge, ...hullEdge.slice().reverse().map(([x, z]) => [-x, z])]);
  for (const side of [-1, 1]) {
    for (const sections of [wingSections, tailSections]) {
      shape([...sections.map(([x, leading]) => [x * side, leading]),
        ...sections.slice().reverse().map(([x, , trailing, , , trailingX = x]) => [trailingX * side, trailing])]);
    }
    const [, rearX] = nacelle[0];
    const [intakeZ, intakeX, intakeWidth] = intakeMouth;
    const duct = [
      [nozzleEnd, rearX - nozzleRadius, rearX + nozzleRadius],
      ...nacelle.map(([z, x, width]) => [z, x - width, x + width]),
      [intakeZ + intakeExtension + intakeRake * 0.5, intakeX - intakeWidth * 0.84, intakeX + intakeWidth * 0.84],
    ];
    shape([...duct.map(([z, low]) => [low * side, z]),
      ...duct.slice().reverse().map(([z, , high]) => [high * side, z])]);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.anisotropy = 4;
  return texture;
}

/** How far the undercarriage is out (1 down, 0 stowed): each leg swings forward on its hinge
 *  and rises into the nacelle or the nose, and the stowed gear is not drawn at all. */
export function setFighterGear(gear: THREE.Object3D, down: number) {
  const stowed = 1 - THREE.MathUtils.smoothstep(down, 0, 1);
  for (const leg of gear.children) {
    leg.rotation.x = -stowed * Math.PI / 2;
    leg.position.y = (leg.userData.mount as number) + GEAR_LIFT * stowed;
  }
  gear.visible = down > 0.001;
}
const GEAR_LIFT = 0.45;

export function fighterJets(model: THREE.Object3D | undefined): readonly JetFlame[] {
  return (model && exhausts.get(model)) || [];
}

export function updateFighterJets(model: THREE.Object3D | undefined, thrust: number) {
  if (!model) return;
  for (const jet of exhausts.get(model) ?? []) updateJetFlame(jet, thrust, 1.55);
}

export function updateFighterRockets(model: THREE.Object3D | undefined, spentWaves: number, spentStation: number) {
  if (!model) return;
  wingRockets.get(model)?.forEach((rocket, i) => {
    rocket.visible = FIGHTER_HARDPOINTS[i].wave >= spentWaves && i !== spentStation;
  });
}

function forebodyRise(z: number) {
  return 0.20 * THREE.MathUtils.smoothstep(z, -3.9, 1.4);
}

function forebodyForward(z: number) {
  return z + 0.40 * THREE.MathUtils.smoothstep(z, -3.88, 0.61);
}

function buildRoundedShell(sections: Section[], profile: number[][], intake?: { profile: number[][]; side: number }) {
  const { lerp, smoothstep, smootherstep } = THREE.MathUtils;
  const dimensions = new THREE.CubicInterpolant(
    sections.map(([z]) => z), sections.flatMap(([, x, width, top, bottom]) => [x, width, top, bottom]), 4,
  );
  const startZ = sections[0][0], endZ = sections[sections.length - 1][0];
  const lengthSteps = Math.ceil((endZ - startZ) / (intake ? 0.33 : 0.275));
  const edgeSteps = 3;
  const ringSize = profile.length * edgeSteps;
  const sampleProfile = (outline: number[][]) => {
    const contour = new THREE.CatmullRomCurve3(outline.map(([x, y]) => new THREE.Vector3(x, y, 0)), true);
    return Array.from({ length: ringSize }, (_, col) => {
      const edge = Math.floor(col / edgeSteps), fraction = (col % edgeSteps) / edgeSteps;
      const [x0, y0] = outline[edge], [x1, y1] = outline[(edge + 1) % outline.length];
      const point = contour.getPoint(col / ringSize);
      return { x: point.x, y: point.y, straightX: lerp(x0, x1, fraction), straightY: lerp(y0, y1, fraction) };
    });
  };
  const rounded = sampleProfile(profile);
  const mouth = intake ? sampleProfile(intake.profile) : rounded;
  const side = intake?.side ?? 1;
  const vertices: number[] = [], indices: number[] = [], belly: number[] = [];
  const triangle = (a: number, b: number, c: number, blue: number) => {
    indices.push(a, side > 0 ? b : c, side > 0 ? c : b);
    belly.push(blue, blue, blue);
  };
  for (let row = 0; row <= lengthSteps; row++) {
    const z = lerp(startZ, endZ, row / lengthSteps);
    const rise = intake ? 0 : forebodyRise(z);
    const axial = intake ? z : forebodyForward(z);
    // The intake skin returns to straight edges at the rim and engine collar. The square duct
    // melts into the round nacelle over most of the wing root's chord, eased at both ends; only
    // the corners move, the section's extents follow the nacelle's lines.
    const [center, width, top, bottom] = dimensions.evaluate(z) as number[];
    // the outer corners square up over the wing root; the inner ones, which draw the line where
    // the nacelle meets the fuselage, over the nacelle's whole length, so that line is one long curve
    const outerBox = intake ? smootherstep(z, endZ - 5.9, endZ - 0.9) : 0;
    const innerBox = intake ? smootherstep(z, startZ + 0.6, endZ - 0.9) : 0;
    const rake = intake ? intakeRake * smoothstep(z, endZ - 1.65, endZ) : 0;
    const bevel = intake ? smoothstep(z, startZ, startZ + 0.5) * (1 - smootherstep(z, endZ - 1.6, endZ)) : 1;
    for (let col = 0; col < ringSize; col++) {
      const a = rounded[col], b = mouth[col];
      const box = lerp(innerBox, outerBox, smoothstep(a.straightX, -0.7, 0.7));
      const x = lerp(lerp(a.straightX, a.x, bevel), lerp(b.straightX, b.x, bevel), box);
      const y = lerp(lerp(a.straightY, a.y, bevel), lerp(b.straightY, b.y, bevel), box);
      vertices.push((center + x * width) * side, lerp(bottom, top, y) + rise, axial + rake * (y - 0.5));
      if (row === lengthSteps) continue;
      const p = row * ringSize + col, q = row * ringSize + (col + 1) % ringSize;
      const edge = Math.floor(col / edgeSteps);
      const blue = Number(edge >= 4 && edge <= 8);
      triangle(p, p + ringSize, q, blue);
      triangle(q, p + ringSize, q + ringSize, blue);
    }
  }
  if (!intake) {
    for (const [row, z] of [[0, startZ], [lengthSteps, endZ]]) {
      const [x, , top, bottom] = dimensions.evaluate(z) as number[];
      const center = vertices.length / 3, start = row * ringSize;
      vertices.push(x, (top + bottom) / 2 + forebodyRise(z), forebodyForward(z));
      for (let col = 0; col < ringSize; col++) {
        const a = start + col, b = start + (col + 1) % ringSize;
        if (row === 0) triangle(center, a, b, 0);
        else triangle(center, b, a, 0);
      }
    }
  }
  const indexed = new THREE.BufferGeometry();
  indexed.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  indexed.setIndex(indices);
  indexed.computeVertexNormals();
  // Share the normals across the paint boundary before assigning a color per face.
  const geometry = indexed.toNonIndexed();
  indexed.dispose();
  geometry.setAttribute('aBelly', new THREE.Float32BufferAttribute(belly, 1));
  return geometry;
}

/** Panel ownership survives batching by paint. These are CPU ranges, not additional draw calls. */
type WingRange = { start: number; end: number; side: number };
const wings = new WeakMap<THREE.BufferGeometry, WingRange[]>();

/** The airframe's panels, merged a paint each (by the paint's place in `paints`): one set for every jet. */
let airframeShapes: { geometry: THREE.BufferGeometry; paint: number }[] | null = null;

export function buildFighter(color: string, accent?: string) {
  // Modelled for the first jet only. Each one that flew in had its hull, wings and canopy worked out
  // again point by point, 15-35 ms in the frame it appeared, though only the paint tells them apart.
  const known = airframeShapes;
  const root = new THREE.Group();
  const jets: JetFlame[] = [];
  exhausts.set(root, jets);
  root.userData.width = wingspan * FIGHTER_WIDTH_SCALE;
  const airframe = new THREE.Group();
  airframe.scale.x = FIGHTER_WIDTH_SCALE;
  root.add(airframe);
  root.userData.airframe = airframe;
  // the garage paints the skin; the camouflage's light and dark tones follow it, on every panel
  const paint = { color: new THREE.Color(color), stock: new THREE.Color(color), mark: blankMark() };
  const skin = fighterAlloy(color, 1, 0.78, 1, 1, paint);
  skin.color = paint.color;
  const trim = fighterAlloy(accent ?? '#7c8b99', 0.48, 0.6, 0.45, 0.92, paint);
  const frame = fighterAlloy(accent ?? '#626d75', 0, 0.35, 0);
  // flaps and the tailplanes' trailing edges: a darker grey than the skin, not black (from above
  // a black band read as a gap in the wing)
  const trailingPaint = fighterAlloy('#4d5a65', 0.45, 0.15, 0, 0.24, paint);
  const titanium = metalSheen(cityHaze(new THREE.MeshPhongMaterial({
    color: '#646669', specular: '#c3b4a3', shininess: 85, side: THREE.DoubleSide,
  })), 0.66, 0.20);
  const iron = () => cityHaze(new THREE.MeshPhongMaterial({ color: '#313c42', specular: '#838f94', shininess: 62, side: THREE.DoubleSide }));
  const barrel = iron();
  const black = cityHaze(new THREE.MeshPhongMaterial({ color: '#20262b', flatShading: true, side: THREE.DoubleSide }));
  const glass = fighterCanopy();
  const stencil = new THREE.MeshBasicMaterial({ color: '#c4cbd0', side: THREE.DoubleSide });
  const paints: THREE.Material[] = [skin, trim, frame, trailingPaint, barrel, black, glass, stencil];
  const panels = new Map<THREE.Material, THREE.BufferGeometry[]>();
  let wing = 0;
  const mesh = (verts: Point[], faces: number[][], material: THREE.Material, underside?: boolean) => {
    if (known) return;
    const positions: number[] = [], belly: number[] = [];
    // every face wound to look out of its piece (away from the piece's middle): the outlines
    // above are drawn either way round, and the paint tells the belly from the back by it
    const mid = [0, 1, 2].map((k) => verts.reduce((sum, v) => sum + v[k], 0) / verts.length);
    for (const face of faces) for (let i = 1; i < face.length - 1; i++) {
      const a = verts[face[0]], b = verts[face[i]], c = verts[face[i + 1]];
      const nx = (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]);
      const ny = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
      const nz = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      const out = nx * ((a[0] + b[0] + c[0]) / 3 - mid[0]) + ny * ((a[1] + b[1] + c[1]) / 3 - mid[1]) + nz * ((a[2] + b[2] + c[2]) / 3 - mid[2]);
      if (out < 0) positions.push(...a, ...c, ...b); else positions.push(...a, ...b, ...c);
      const down = Number(underside ?? ((out < 0 ? -ny : ny) / (Math.hypot(nx, ny, nz) || 1) < -0.68));
      belly.push(down, down, down);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('aBelly', new THREE.Float32BufferAttribute(belly, 1));
    geometry.computeVertexNormals();
    if (wing) wings.set(geometry, [{ start: 0, end: positions.length / 3, side: wing }]);
    const group = panels.get(material);
    if (group) group.push(geometry);
    else panels.set(material, [geometry]);
  };
  // The lower bevel starts at the same profile edge along each section, keeping
  // a crisp paint boundary along the chines.
  const hullProfile = [[-0.31, 1], [0.31, 1], [0.78, 0.83], [1, 0.60], [0.96, 0.34],
    [0.57, 0.06], [0.27, 0], [-0.27, 0], [-0.57, 0.06], [-0.96, 0.34], [-1, 0.60], [-0.78, 0.83]];
  const intakeProfile = [[-0.80, 1], [0.80, 1], [0.97, 0.92], [1, 0.74], [0.98, 0.20],
    [0.84, 0.04], [0.66, 0], [-0.66, 0], [-0.84, 0.04], [-0.98, 0.20], [-1, 0.74], [-0.97, 0.92]];
  const hullRing = ([z, x, width, top, bottom]: Section, side = 1, profile = hullProfile): Point[] =>
    profile.map(([u, v]) => [(x + u * width) * side, THREE.MathUtils.lerp(bottom, top, v), z]);
  const forebodyRing = ([z, x, width, top, bottom]: Section, profile = hullProfile): Point[] => {
    const rise = forebodyRise(z);
    return hullRing([forebodyForward(z), x, width, top + rise, bottom + rise], 1, profile);
  };
  const bands = (rings: Point[][], closed = true) => {
    const n = rings[0].length;
    return rings.slice(1).map((_, i) => Array.from({ length: closed ? n : n - 1 }, (_, j) => {
      const a = i * n + j, b = i * n + (j + 1) % n;
      return [a, b, b + n, a + n];
    }));
  };
  const shell = (rings: Point[][], material: THREE.Material, caps: boolean, belly = false) => {
    if (known) return;
    const start = rings[0].map((_, i) => i);
    const upper: number[][] = [], lower: number[][] = [];
    if (caps) upper.push(start, start.map(i => (rings.length - 1) * start.length + i));
    for (const row of bands(rings)) {
      for (const [j, face] of row.entries()) (belly && j >= 4 && j <= 8 ? lower : upper).push(face);
    }
    const vertices = rings.flat();
    mesh(vertices, upper, material, false);
    if (lower.length) mesh(vertices, lower, material, true);
  };
  const skinGeometry = known ? [] : [buildRoundedShell(fuselage, hullProfile)];
  panels.set(skin, skinGeometry);
  // The deck the canopy sits on: in front a squared sill, behind the canopy it sinks into the
  // fuselage under the dorsal fairing, so the fairing's lower edges always rest on it or in the hull.
  shell(([
    [-1.40, 0, 0.44, 2.00, 1.85], [-0.60, 0, 0.48, 2.15, 1.95], [0.30, 0, 0.50, 2.33, 2.05],
    [0.86, 0, 0.52, 2.42, 2.10], [1.44, 0, 0.55, 2.45, 2.10], [2.67, 0, 0.55, 2.43, 2.11],
    [3.42, 0, 0.49, 2.37, 2.08], [4.23, 0, 0.37, 2.25, 2.04], [4.93, 0, 0.21, 2.09, 1.91],
  ] satisfies Section[]).map(section => forebodyRing(section, intakeProfile)), skin, true);

  if (!known) {
    // The canopy and the dorsal fairing behind it are one surface of one section (the arch), its
    // width, crown and sill one smooth line each from the windscreen to the tail: glass in front,
    // painted metal behind, no seam and no bend where the one becomes the other.
    const canopyArch = [[-1, 0], [-0.97, 0.16], [-0.80, 0.67], [-0.42, 0.93], [0, 1],
      [0.42, 0.93], [0.80, 0.67], [0.97, 0.16], [1, 0]];
    const canopyStations = [
      [-6.84, 0.17, 1.75, 1.56], [-4.25, 0.30, 2.09, 1.74], [-2.10, 0.42, 2.30, 1.92],
      [-0.60, 0.47, 2.50, 2.12], [0.30, 0.48, 2.63, 2.30], [0.86, 0.49, 2.76, 2.39],
      [1.25, 0.50, 2.86, 2.42], [1.94, 0.52, 2.94, 2.43], [2.70, 0.51, 2.90, 2.41],
      [2.78, 0.50, 2.89, 2.40], [3.48, 0.45, 2.78, 2.34], [4.29, 0.33, 2.48, 2.22],
      [4.46, 0.28, 2.37, 2.18], [5.02, 0.13, 2.08, 2.01],
    ];
    /** where along it the glass and its frame bows lie: behind FAIRING_END it is the fairing */
    const FAIRING_END = 0.86, REAR_BOW = 1.0, MID_BOW = [2.70, 2.78], FRONT_FRAME = 4.29;
    const canopyDimensions = new THREE.CubicInterpolant(
      canopyStations.map(([z]) => z), canopyStations.flatMap(([, width, top, sill]) => [width, top, sill]), 3,
    );
    const archCurve = new THREE.CatmullRomCurve3(canopyArch.map(([x, y]) => new THREE.Vector3(x, y, 0)));
    const archSubdivisions = 4;
    const arch = archCurve.getPoints((canopyArch.length - 1) * archSubdivisions);
    const breaks = [...new Set([...canopyStations.map(([z]) => z), REAR_BOW])].sort((a, b) => a - b);
    const canopyRows = breaks.flatMap((z, i) => {
      const next = breaks[i + 1];
      if (next === undefined) return [z];
      const segments = Math.ceil((next - z) / (z < FAIRING_END ? 0.3 : 0.14));
      return Array.from({ length: segments }, (_, j) => THREE.MathUtils.lerp(z, next, j / segments));
    });
    const canopy = canopyRows.map((z): Point[] => {
      const [width, top, sill] = canopyDimensions.evaluate(z) as number[];
      const rise = forebodyRise(z);
      const axial = forebodyForward(z);
      return arch.map(({ x, y }) => [x * width, THREE.MathUtils.lerp(sill, top, y) + rise, axial]);
    });
    const glazing: number[] = [], canopyFrame: number[] = [], fairing: number[] = [];
    for (const [i, row] of bands(canopy, false).entries()) {
      const middle = (canopyRows[i] + canopyRows[i + 1]) / 2;
      const metal = middle < FAIRING_END;
      const bow = middle < REAR_BOW || (middle > MID_BOW[0] && middle < MID_BOW[1]) || middle > FRONT_FRAME;
      for (const [j, [a, b, d, c]] of row.entries()) {
        const rail = j < archSubdivisions || j >= row.length - archSubdivisions;
        (metal ? fairing : bow || rail ? canopyFrame : glazing).push(a, c, b, b, c, d);
      }
    }
    const canopyGeometry = new THREE.BufferGeometry();
    canopyGeometry.setAttribute('position', new THREE.Float32BufferAttribute(canopy.flat(2), 3));
    canopyGeometry.setAttribute('aBelly', new THREE.BufferAttribute(new Float32Array(canopy.length * arch.length), 1));
    canopyGeometry.setIndex([...glazing, ...canopyFrame, ...fairing]);
    // one set of normals over glass, frame and fairing: the light runs on across where they meet
    canopyGeometry.computeVertexNormals();
    for (const [material, faces] of [[glass, glazing], [frame, canopyFrame], [skin, fairing]] as const) {
      canopyGeometry.setIndex(faces);
      const part = canopyGeometry.toNonIndexed();
      if (material === skin) skinGeometry.push(part);
      else panels.set(material, [part]);
    }
    // the fairing's end at the tail, closed down to its sill
    const tailArch = canopy[0];
    mesh([...tailArch, [0, tailArch[0][1], tailArch[0][2]]], tailArch.slice(1).map((_, k) => [arch.length, k, k + 1]), skin, false);
    canopyGeometry.dispose();
  }

  const missile = buildFighterRocket();
  const missiles = modelHardpoints.map(({ x, y, z, wingY }, i) => {
    const rocket = i === 0 ? missile : missile.clone();
    rocket.position.set(x, y, z);
    airframe.add(rocket);
    const pylon = [-0.10, 0.10].flatMap((dx): Point[] => [
      [x + dx, wingY, z + 0.24], [x + dx, wingY, z - 0.70],
      [x + dx, y + 0.14, z - 0.54], [x + dx, y + 0.14, z + 0.04],
    ]);
    wing = Math.sign(x);
    mesh(pylon, [[0, 1, 2, 3], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]], frame);
    wing = 0;
    return rocket;
  });
  wingRockets.set(root, missiles);

  const gear = new THREE.Group();
  gear.name = 'fighter-gear';
  airframe.add(gear);
  // a tyre turned from its section: flat sidewalls, rounded shoulders, a flat tread
  const tyreSection = [[0.22, -0.115], [0.34, -0.115], [0.385, -0.1], [0.405, -0.065], [0.41, -0.03],
    [0.41, 0.03], [0.405, 0.065], [0.385, 0.1], [0.34, 0.115], [0.22, 0.115]];
  const tyreGeometry = new THREE.LatheGeometry(tyreSection.map(([r, y]) => new THREE.Vector2(r, y)), 28);
  const rubber = cityHaze(new THREE.MeshPhongMaterial({ color: '#1c2125', specular: '#3b4146', shininess: 16 }));
  // each leg hangs on a hinge at its strut's top (see setFighterGear)
  const wheel = (x: number, z: number, mount: number) => {
    const leg = new THREE.Group();
    leg.position.set(x, mount, z);
    leg.userData.mount = mount;
    const tyre = new THREE.Mesh(tyreGeometry, rubber);
    tyre.position.set(0, 0.41 - mount, 0);
    tyre.rotation.z = Math.PI / 2;
    const strut = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.075, mount - 0.44, 6), trim);
    strut.position.set(0, (0.44 - mount) * 0.5, 0);
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.23, 0.23, 0.25, 20), titanium);
    hub.position.copy(tyre.position);
    hub.rotation.copy(tyre.rotation);
    leg.add(strut, tyre, hub);
    gear.add(leg);
  };
  wheel(0, forebodyForward(4.1), 1.18 + forebodyRise(4.1));
  const nozzleX = nacelle[0][1], nozzleY = 1.38;
  // (a material of their own: one in an instanced mesh and in plain ones is another program at every
  // change between them, two a frame for each jet)
  const ribs = new THREE.InstancedMesh(new THREE.BoxGeometry(0.065, 0.035, 0.59), iron(), 24);
  const rib = new THREE.Object3D();
  for (const side of [-1, 1]) {
    const s = (points: Point[]): Point[] => points.map(([x, y, z]) => [x * side, y, z]);
    const wingPoint = ([x, leading, trailing, y, depth, trailingX = x]: WingSection, chord: number, height: number): Point =>
      [THREE.MathUtils.lerp(x, trailingX, chord) * side, y + depth * height, THREE.MathUtils.lerp(leading, trailing, chord)];
    const airfoil = [[0, 0], [0.09, 0.20], [0.39, 0.58], [0.72, 0.32], [0.75, 0.30],
      [0.94, 0.14], [1, 0], [0.63, -0.32], [0.28, -0.46], [0.07, -0.18]];
    for (const sections of [wingSections, tailSections]) {
      const main = sections === wingSections;
      const rings = sections.map(section => {
        const [, leading, trailing] = section;
        const flap = Math.min(0.42, 0.86 / (leading - trailing));
        return airfoil.map(([chord, height], i) => {
          // Along most of the span the flap follows the trailing edge at a fixed depth.
          const position = main && i >= 3 && i <= 5 ? 1 - flap * (1 - chord) / 0.28 : chord;
          const profileHeight = !main && height < 0 ? height * 0.68 : height;
          return wingPoint(section, position, profileHeight);
        });
      });
      const painted: number[][] = [], edging: number[][] = [], hinges: number[][] = [];
      const trailing: number[][] = [], lower: number[][] = [];
      for (const [i, row] of bands(rings).entries()) {
        for (const [j, face] of row.entries()) {
          const tip = i === rings.length - 2;
          if (j >= 6) lower.push(face);
          else if (j >= 4) trailing.push(face);
          else if (j === 3) hinges.push(face);
          else (tip || j === 0 || !main ? edging : painted).push(face);
        }
      }
      const tip = rings[rings.length - 1].map((_, i) => (rings.length - 1) * airfoil.length + i);
      const vertices = rings.flat();
      wing = main ? side : 0;
      if (painted.length) mesh(vertices, painted, skin, false);
      mesh(vertices, [...edging, tip], trim, false);
      mesh(vertices, hinges, barrel);
      mesh(vertices, trailing, trailingPaint, false);
      mesh(vertices, lower, skin, true);
      wing = 0;
    }
    const finPoints = (profile: number[][], offset: number) => s(profile.map(([y, z]) => {
      // Move the tip and its markings together, blending into the fixed root.
      const tip = Math.max(0, (y - 2.2) / (4.02 - 2.2));
      const raised = y + tip * FIGHTER_FIN_TIP_RISE;
      return [1.37 + (raised - 1.67) * 0.14 + offset, raised, z - tip * FIGHTER_FIN_TIP_SETBACK];
    }));
    // the leading edge cut back more at the tip than at the root: a narrower, more swept fin
    const fin = [[1.87, -3.52], [2.16, -4.13], [4.02, -6.27], [3.96, -7.18],
      [3.79, -7.29], [1.70, -7.18], [1.66, -4.11]];
    const finShoulder = [[1.90, -3.72], [2.20, -4.28], [3.93, -6.31], [3.88, -7.11],
      [3.74, -7.20], [1.77, -7.08], [1.73, -4.16]];
    const finRings = [
      finPoints(finShoulder, -0.075), finPoints(fin, 0), finPoints(finShoulder, 0.075),
    ];
    shell(finRings, trim, true);
    const finPanel = (points: number[][], face = 1) => finPoints(points, face * 0.082);
    const finPaint = [[3.83, -6.32], [3.84, -6.87], [3.66, -6.86], [3.21, -6.32], [3.46, -6.03]];
    mesh(finPanel(finPaint), [[0, 1, 2, 3, 4]], skin);
    mesh(finPanel(finPaint, -1),
      [[0, 1, 2, 3, 4]], skin);
    mesh(finPanel([[3.73, -6.97], [3.72, -7.11], [1.93, -6.99], [1.94, -6.75]]), [[0, 1, 2, 3]], frame);
    mesh(finPanel([[3.87, -6.42], [3.84, -6.94], [3.79, -6.94], [3.82, -6.42]]), [[0, 1, 2, 3]], stencil);

    const intakeRing = (section: Section, rake: number) => hullRing(section, side, intakeProfile).map(
      ([x, y, z], i): Point => [x, y, z + rake * (intakeProfile[i][1] - 0.5)],
    );
    const mouthSection = intakeMouth;
    const [intakeZ, intakeX, intakeWidth, intakeTop, intakeBottom] = mouthSection;
    const shoulder = intakeRing([intakeZ + 0.12, intakeX, intakeWidth * 0.96, intakeTop - 0.025, intakeBottom + 0.025], intakeRake);
    const lip = intakeRing([intakeZ + intakeExtension, intakeX, intakeWidth * 0.84, intakeTop - 0.08, intakeBottom + 0.08], intakeRake);
    const recess = intakeRing([intakeZ - 0.72, intakeX, intakeWidth * 0.71, intakeTop - 0.13, intakeBottom + 0.15], 0);
    if (!known) skinGeometry.push(buildRoundedShell(nacelle, hullProfile, { profile: intakeProfile, side }));
    shell([intakeRing(mouthSection, intakeRake), shoulder, lip], frame, false, true);
    mesh([...lip, ...recess], bands([lip, recess]).flat(), barrel);
    mesh(recess, [recess.map((_, i) => i)], black);

    wheel(side * 1.16, -1.75, nacelleSection(-1.75)[4] + 0.03);
    const engine = new THREE.Mesh(new THREE.CylinderGeometry(nozzleRadius + 0.012, 0.52, 0.93, 32, 1, true), titanium);
    engine.position.set(side * nozzleX, nozzleY, -6.72);
    engine.rotation.x = -Math.PI / 2;
    const nozzle = new THREE.Mesh(new THREE.TorusGeometry(nozzleRadius, 0.028, 7, 32), barrel);
    nozzle.position.set(side * nozzleX, nozzleY, nozzleEnd);
    const throat = new THREE.Mesh(new THREE.CylinderGeometry(0.382, 0.29, 0.48, 32, 1, true), black);
    throat.position.set(side * nozzleX, nozzleY, -6.92);
    throat.rotation.x = -Math.PI / 2;
    const hot = new THREE.Mesh(new THREE.CircleGeometry(0.285, 28), new THREE.MeshBasicMaterial({ color: '#82412b', side: THREE.DoubleSide }));
    hot.position.set(side * nozzleX, nozzleY, -6.68);
    const exhaust = new THREE.Group();
    exhaust.position.set(side * nozzleX, nozzleY, nozzleEnd - 0.02);
    exhaust.rotation.x = Math.PI / 2;
    exhaust.scale.set(0.93, 1, 0.93);
    const jet = buildJetFlame();
    exhaust.add(jet.flame, jet.core);
    jets.push(jet);
    const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.08, 8, 5), new THREE.MeshBasicMaterial({ color: side < 0 ? '#ff5343' : '#40f5a0' }));
    lamp.position.set(...wingPoint(wingSections[wingSections.length - 1], 0.45, 0.16));
    for (const part of [engine, nozzle, throat, hot]) part.userData.nozzle = true;
    airframe.add(engine, nozzle, throat, hot, exhaust, lamp);
    for (let petal = 0; petal < 12; petal++) {
      const angle = petal * Math.PI / 6;
      rib.position.set(side * nozzleX + Math.cos(angle) * 0.478, nozzleY + Math.sin(angle) * 0.478, -6.71);
      rib.rotation.z = angle - Math.PI / 2;
      rib.updateMatrix();
      ribs.setMatrixAt((side < 0 ? 0 : 12) + petal, rib.matrix);
    }
  }
  airframe.add(ribs);
  const shapes = known ?? [...panels].map(([material, parts]) => {
    const paint = paints.indexOf(material);
    if (parts.length === 1) return { geometry: parts[0], paint };
    const geometry = mergeGeometries(parts)!;
    const ranges: WingRange[] = [];
    let start = 0;
    for (const part of parts) {
      const end = start + part.getAttribute('position').count;
      const range = wings.get(part)?.[0];
      if (range) ranges.push({ start, end, side: range.side });
      start = end;
      part.dispose();
    }
    if (ranges.length) wings.set(geometry, ranges);
    return { geometry, paint };
  });
  airframeShapes = shapes;
  for (const { geometry, paint } of shapes) {
    const panel = new THREE.Mesh(geometry, paints[paint]);
    panel.userData.shared = true;
    airframe.add(panel);
  }
  if (!known) printInsignia(root, airframe, [skin, trim]);
  const insignia: Insignia = {
    key: undefined,
    set(key) {
      const shown = isInsignia(key) ? key : undefined;
      insignia.key = shown;
      wearMark(paint.mark, shown && insigniaTexture(shown));
    },
  };
  registerPaint(root, skin.color, insignia);
  fragments ??= breakAirframe(airframe);
  return root;
}

const insigniaTextures = new Map<InsigniaKey, THREE.CanvasTexture>();
/** The four parts a wreck falls into: their shape, and how many of its corners each painted part gave, in order. */
type Fragment = { name: string; position: THREE.BufferAttribute; normal: THREE.BufferAttribute; from: { part: number; corners: number }[] };
/** One set for every jet: they share their shapes. */
let fragments: Fragment[] | null = null;

/** The painted parts a wreck is made of: no animated gear, exhaust, lights or live ordnance. */
function wreckParts(airframe: THREE.Object3D) {
  return airframe.children.filter((part): part is THREE.Mesh<THREE.BufferGeometry, THREE.MeshPhongMaterial> =>
    part instanceof THREE.Mesh && !(part instanceof THREE.InstancedMesh)
    && Boolean(part.geometry.hasAttribute('aBelly') || part.userData.nozzle));
}

/**
 * Both swept wings with their pylons, the glazed nose and the twin-fin engine section, cut from the
 * aircraft's shapes. Worked out once, as the first jet is built: at the crash itself it held the frame.
 */
function breakAirframe(airframe: THREE.Object3D): Fragment[] {
  const bins = ['nose', 'tail', 'wing-left', 'wing-right'].map(name => ({
    name, positions: [] as number[], from: [] as Fragment['from'],
  }));
  const point = new THREE.Vector3(), transform = new THREE.Matrix4();
  airframe.updateMatrix();
  wreckParts(airframe).forEach((part, order) => {
    const geometry = part.geometry;
    part.updateMatrix();
    transform.multiplyMatrices(airframe.matrix, part.matrix);
    const p = geometry.getAttribute('position'), index = geometry.getIndex();
    const ranges = wings.get(geometry);
    for (let i = 0; i < (index?.count ?? p.count); i += 3) {
      const side = ranges?.find(range => i >= range.start && i < range.end)?.side;
      // Break at the fuselage ring just behind the canopy. Keep both triangles of each strip together.
      const tail = part.userData.nozzle || Math.min(p.getZ(i), p.getZ(i + 1), p.getZ(i + 2)) < -2;
      const bin = bins[side ? (side > 0 ? 2 : 3) : tail ? 1 : 0];
      for (let j = i; j < i + 3; j++) {
        point.fromBufferAttribute(p, index ? index.getX(j) : j).applyMatrix4(transform);
        bin.positions.push(point.x, point.y, point.z);
      }
      if (bin.from.at(-1)?.part === order) bin.from.at(-1)!.corners += 3;
      else bin.from.push({ part: order, corners: 3 });
    }
  });
  return bins.filter(bin => bin.positions.length).map(({ name, positions, from }) => {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.computeVertexNormals();
    return { name, from, position: geometry.getAttribute('position') as THREE.BufferAttribute, normal: geometry.getAttribute('normal') as THREE.BufferAttribute };
  });
}

/** The wreck of this aircraft in its four parts, in its paint. */
export function fighterFragments(model: THREE.Object3D) {
  const airframe = model.userData.airframe as THREE.Group | undefined;
  if (!airframe) return [];
  fragments ??= breakAirframe(airframe);
  const paints = wreckParts(airframe).map(part => part.material.color);
  return fragments.map(({ name, position, normal, from }) => {
    const geometry = new THREE.BufferGeometry(), colors = new Float32Array(position.count * 3);
    let at = 0;
    for (const { part, corners } of from) {
      const { r, g, b } = paints[part];
      for (let i = 0; i < corners; i++) { colors[at++] = r; colors[at++] = g; colors[at++] = b; }
    }
    // its own copies: a wreck frees its buffers when it goes
    geometry.setAttribute('position', position.clone());
    geometry.setAttribute('normal', normal.clone());
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const mesh = new THREE.Mesh(geometry, cityHaze(new THREE.MeshPhongMaterial({
      vertexColors: true, side: THREE.DoubleSide, shininess: 12, specular: 0x151515,
    })));
    mesh.name = 'fighter-' + name;
    return mesh;
  });
}

function insigniaTexture(key: InsigniaKey) {
  let texture = insigniaTextures.get(key);
  if (!texture) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 256;
    drawInsignia(canvas.getContext('2d')!, key, 256);
    texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 4;
    insigniaTextures.set(key, texture);
  }
  return texture;
}

/**
 * The national markings' six places, found by casting at the painted skin: on each wing,
 * above and below, out between the second and third pylons; on each fin's outer face, under
 * the painted tip. Each is a small square laid on the surface, its top toward the nose (on the
 * wings) or up (on the fins). Printed into the shapes all jets share; which marking shows, and
 * whether any does, is each jet's own (see paintedMark).
 */
function printInsignia(root: THREE.Group, airframe: THREE.Group, painted: THREE.Material[]) {
  root.updateMatrixWorld(true);
  const targets = airframe.children.filter((child): child is THREE.Mesh =>
    child instanceof THREE.Mesh && painted.includes(child.material as THREE.Material));
  const caster = new THREE.Raycaster();
  const places: THREE.Matrix4[] = [];
  const place = (from: THREE.Vector3, toward: THREE.Vector3, up: THREE.Vector3, size: number) => {
    caster.set(from, toward.clone().normalize());
    const hit = caster.intersectObjects(targets, false)[0];
    if (!hit?.face) return;
    const normal = hit.face.normal.clone().applyMatrix3(new THREE.Matrix3().getNormalMatrix(hit.object.matrixWorld)).normalize();
    if (normal.dot(caster.ray.direction) > 0) normal.negate();
    const top = up.clone().addScaledVector(normal, -up.dot(normal)).normalize();
    const across = new THREE.Vector3().crossVectors(top, normal);
    places.push(new THREE.Matrix4().makeBasis(across, top, normal).scale(new THREE.Vector3(size, size, 1))
      .setPosition(hit.point));
  };
  const forward = new THREE.Vector3(0, 0, 1), upward = new THREE.Vector3(0, 1, 0);
  const down = new THREE.Vector3(0, -1, 0), right = new THREE.Vector3(1, 0, 0);
  for (const side of [-1, 1]) {
    // the wing: between pylons, mid chord
    const wing = new THREE.Vector3(side * 4.08 * FIGHTER_WIDTH_SCALE, 0, -2.22 - FIGHTER_WING_SETBACK);
    place(wing.clone().setY(6), down, forward, 1.1);
    place(wing.clone().setY(-4), upward, forward, 1.1);
    // the fin's outer face, under its painted tip
    const fin = new THREE.Vector3(0, 2.75, -6.05);
    place(fin.clone().setX(side * 9), right.clone().multiplyScalar(-side), upward, 0.75);
  }
  // the shapes are the airframe's, which stands widened in the model
  const inside = airframe.matrixWorld.clone().invert();
  for (const child of airframe.children) {
    if (child instanceof THREE.Mesh && child.geometry.hasAttribute('aBelly')) {
      printMarks(child.geometry, places.map(place => inside.clone().multiply(place)), 0.4);
    }
  }
}
