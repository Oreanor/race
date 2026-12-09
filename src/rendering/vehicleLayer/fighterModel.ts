import * as THREE from 'three';
import { FIGHTER_ROLL_AXIS } from '@/game/Fighter';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { buildJetFlame, updateJetFlame, type JetFlame } from '../effects/JetFlame.ts';
import { fighterAlloy, fighterCanopy } from './fighterMaterial.ts';
import { cityHaze } from '../cityHaze.ts';

type Point = [number, number, number];
const wingOutline = [[0.85, 3], [2.22, 1.45], [5.28, -1.5], [5.28, -2.65], [3.55, -3.59], [1.68, -4.27]];
const tailOutline = [[0.85, -3.8], [3.27, -5.12], [3.25, -6.35], [1.18, -6.5]];
const exhausts = new WeakMap<THREE.Object3D, JetFlame[]>();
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
      const u = (x / 11.4 + 0.5) * canvas.width, v = (z / 16 + 0.5) * canvas.height;
      if (i === 0) ctx.moveTo(u, v);
      else ctx.lineTo(u, v);
    }
    ctx.closePath();
    ctx.fill();
  };
  shape([[0, 7.5], [0.65, 4.8], [1.6, 1], [1.8, -3], [1.18, -7.22], [-1.18, -7.22],
    [-1.8, -3], [-1.6, 1], [-0.65, 4.8]]);
  for (const side of [-1, 1]) {
    shape(wingOutline.map(([x, z]) => [x * side, z]));
    shape(tailOutline.map(([x, z]) => [x * side, z]));
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.anisotropy = 4;
  return texture;
}

export function updateFighterJets(model: THREE.Object3D | undefined, thrust: number) {
  if (!model) return;
  for (const jet of exhausts.get(model) ?? []) updateJetFlame(jet, thrust, 1.55);
}

/**
 * The canopy: one smooth blown bubble over the stations [z, half width, top, sill]. A curve
 * through the stations along the jet, a rounded arch across it, shared corners (one normal a
 * vertex): no facets, the sky slides over it in one piece.
 */
function canopyBubble(stations: [number, number, number, number][]) {
  const ALONG = 6, AROUND = 18;
  const at = (i: number) => stations[Math.max(0, Math.min(stations.length - 1, i))];
  const rings: [number, number, number, number][] = [];
  for (let i = 0; i < stations.length - 1; i++) for (let k = 0; k < ALONG + (i === stations.length - 2 ? 1 : 0); k++) {
    const t = k / ALONG, a = at(i - 1), b = at(i), c = at(i + 1), d = at(i + 2);
    // Catmull-Rom through the stations
    const ring = [0, 1, 2, 3].map((q) => 0.5 * (2 * b[q] + (c[q] - a[q]) * t + (2 * a[q] - 5 * b[q] + 4 * c[q] - d[q]) * t * t + (3 * b[q] - a[q] - 3 * c[q] + d[q]) * t * t * t));
    rings.push([ring[0], Math.max(0.02, ring[1]), ring[2], Math.min(ring[3], ring[2] - 0.02)]);
  }
  const positions: number[] = [], index: number[] = [];
  for (const [z, width, top, sill] of rings) for (let j = 0; j <= AROUND; j++) {
    const angle = j / AROUND * Math.PI;
    positions.push(Math.cos(angle) * width, sill + (top - sill) * Math.pow(Math.sin(angle), 0.82), z);
  }
  const row = AROUND + 1;
  for (let i = 0; i < rings.length - 1; i++) for (let j = 0; j < AROUND; j++) {
    const a = i * row + j, b = a + 1, c = a + row, d = c + 1;
    index.push(a, c, b, b, c, d);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

export function buildFighter(color: string, accent?: string) {
  const root = new THREE.Group();
  const jets: JetFlame[] = [];
  exhausts.set(root, jets);
  root.userData.width = 10.6;
  const skin = fighterAlloy(color, 1, 0.78, 1);
  const trim = fighterAlloy(accent ?? '#626d75', 0.48, 0.6, 0.45);
  const titanium = cityHaze(new THREE.MeshPhongMaterial({ color: '#646669', specular: '#c3b4a3', shininess: 85, side: THREE.DoubleSide }));
  const barrel = cityHaze(new THREE.MeshPhongMaterial({ color: '#313c42', specular: '#838f94', shininess: 62, side: THREE.DoubleSide }));
  const black = cityHaze(new THREE.MeshPhongMaterial({ color: '#20262b', flatShading: true, side: THREE.DoubleSide }));
  const glass = fighterCanopy();
  const stencil = new THREE.MeshBasicMaterial({ color: '#c4cbd0', side: THREE.DoubleSide });
  const panels = new Map<THREE.Material, THREE.BufferGeometry[]>();
  const mesh = (verts: Point[], faces: number[][], material: THREE.Material) => {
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
      // a face looking down (by more than 30 degrees: not the canted fins' flanks) is the underside: painted sky blue
      const down = (out < 0 ? -ny : ny) / (Math.hypot(nx, ny, nz) || 1) < -0.5 ? 1 : 0;
      belly.push(down, down, down);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('aBelly', new THREE.Float32BufferAttribute(belly, 1));
    geometry.computeVertexNormals();
    const group = panels.get(material);
    if (group) group.push(geometry);
    else panels.set(material, [geometry]);
  };
  const hull = (rings: [number, number, number, number][], material: THREE.Material) => {
    const verts = rings.flatMap(([z, width, high, low]): Point[] => [
      [-width, (low + high) / 2, z], [-width * 0.63, high, z], [width * 0.63, high, z],
      [width, (low + high) / 2, z], [width * 0.7, low, z], [-width * 0.7, low, z],
    ]);
    const faces: number[][] = [[5, 4, 3, 2, 1, 0]];
    for (let i = 0; i < rings.length - 1; i++) for (let j = 0; j < 6; j++) {
      const a = i * 6 + j, b = i * 6 + (j + 1) % 6;
      faces.push([a, b, b + 6, a + 6]);
    }
    faces.push(Array.from({ length: 6 }, (_, i) => verts.length - 6 + i));
    mesh(verts, faces, material);
  };
  hull([[-6.4, 1.1, 1.52, 0.82], [-3.1, 1.8, 2.29, 0.9], [0.45, 1.62, 2.42, 0.87],
    [3, 1, 2.38, 1], [5.95, 0.43, 1.81, 1.23], [7.5, 0.045, 1.42, 1.37]], skin);
  hull([[0.3, 0.59, 2.47, 2.20], [1.05, 0.68, 2.66, 2.23], [2.4, 0.73, 2.62, 2.20],
    [3.4, 0.61, 2.56, 2.12], [4.84, 0.33, 2.25, 1.86]], trim);
  root.add(new THREE.Mesh(canopyBubble([[0.42, 0.2, 2.42, 2.3], [0.65, 0.49, 2.60, 2.34], [1.25, 0.62, 2.89, 2.44], [2.3, 0.67, 3.07, 2.52],
    [2.95, 0.64, 3.08, 2.49], [3.61, 0.54, 2.93, 2.39], [4.65, 0.29, 2.43, 2.22], [4.95, 0.06, 2.27, 2.2]]), glass));
  hull([[-4.8, 0.46, 2.12, 1.65], [-2.7, 0.62, 2.47, 2.12], [-0.7, 0.61, 2.58, 2.26],
    [0.75, 0.49, 2.59, 2.31]], skin);

  const plate = (outline: Point[], material: THREE.Material, thickness: number) => {
    const verts = [...outline, ...outline.map(([x, y, z]): Point => [x, y - thickness, z])];
    const side = outline.map((_, i) => i);
    const n = side.length;
    mesh(verts, [side, side.map(i => n * 2 - 1 - i), ...side.map(i => [i, (i + 1) % n, (i + 1) % n + n, i + n])], material);
  };
  const gear = new THREE.Group();
  gear.name = 'fighter-gear';
  root.add(gear);
  const wheel = (x: number, z: number) => {
    const tyre = new THREE.Mesh(new THREE.CylinderGeometry(0.41, 0.41, 0.23, 12), black);
    tyre.position.set(x, 0.41, z);
    tyre.rotation.z = Math.PI / 2;
    const strut = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.075, 0.68, 6), trim);
    strut.position.set(x, 0.78, z);
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.23, 0.23, 0.25, 12), titanium);
    hub.position.copy(tyre.position);
    hub.rotation.copy(tyre.rotation);
    gear.add(strut, tyre, hub);
  };
  wheel(0, 4.1);
  const ribs = new THREE.InstancedMesh(new THREE.BoxGeometry(0.068, 0.038, 0.68), barrel, 20);
  const rib = new THREE.Object3D();
  for (const side of [-1, 1]) {
    const s = (points: Point[]): Point[] => points.map(([x, y, z]) => [x * side, y, z]);
    const wing = (outline: number[][], lift = 0) => s(outline.map(([x, z]) => [x, 1.78 - (x - 0.85) * 0.057 + z * 0.019 + lift, z]));
    plate(wing(wingOutline), skin, 0.22);
    plate(s(tailOutline.map(([x, z]) => [x, 1.58 + x * 0.022, z])), trim, 0.18);
    plate(wing([[2.22, 1.45], [5.28, -1.5], [5.28, -1.66], [2.3, 1.28]], 0.014), titanium, 0.055);
    plate(wing([[2.07, -3.61], [3.46, -3.47], [5.11, -2.57], [4.98, -2.32], [3.42, -3.13], [1.99, -3.25]], 0.018), trim, 0.055);
    plate(wing([[2.23, -0.14], [2.86, -0.12], [3.03, -0.39], [2.44, -0.42]], 0.018), trim, 0.065);
    for (let line = 0; line < 3; line++) {
      const x = 3.75 + line * 0.19, z = -1.64 - line * 0.11;
      plate(wing([[x, z], [x + 0.085, z - 0.04], [x + 0.23, z - 0.48], [x + 0.145, z - 0.44]], 0.016), stencil, 0.005);
    }
    plate(s([[1.32, 1.88, -2.88], [2.13, 4.35, -4.86], [2.49, 4.33, -5.66], [1.72, 1.68, -6.42]]), trim, 0.14);
    plate(s([[2.26, 4.05, -4.83], [2.48, 4.07, -5.44], [2.01, 2.60, -5.8], [1.80, 2.60, -5.40]]), skin, 0.07);

    const mouth = s([[1.08, 1.79, 2.35], [1.93, 1.66, 1.86], [2.05, 1.04, 1.76], [1.24, 1.02, 2.25]]);
    const intake = [...mouth, ...s([[1.28, 1.78, 0.2], [2.02, 1.66, -0.08], [1.91, 1.03, -0.08], [1.2, 1.00, 0.2]])];
    mesh(intake, [[0, 4, 5, 1], [1, 5, 6, 2], [2, 6, 7, 3], [3, 7, 4, 0]], skin);
    mesh(mouth.map(([x, y, z]) => [x, y, z - 0.043]), [[0, 1, 2, 3]], black);
    mesh(s([[1.37, 1.76, 2.19], [1.43, 1.75, 2.16], [1.51, 1.03, 2.1], [1.45, 1.03, 2.13]]), [[0, 1, 2, 3]], barrel);

    wheel(side * 1.21, -1.75);
    const engine = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.60, 0.95, 16, 1, true), titanium);
    engine.position.set(side * 0.7, 1.31, -6.67);
    engine.rotation.x = -Math.PI / 2;
    const nozzle = new THREE.Mesh(new THREE.TorusGeometry(0.45, 0.036, 6, 22), barrel);
    nozzle.position.set(side * 0.7, 1.31, -7.12);
    const throat = new THREE.Mesh(new THREE.CylinderGeometry(0.415, 0.315, 0.46, 16, 1, true), black);
    throat.position.set(side * 0.7, 1.31, -6.9);
    throat.rotation.x = -Math.PI / 2;
    const hot = new THREE.Mesh(new THREE.CircleGeometry(0.31, 16), new THREE.MeshBasicMaterial({ color: '#82412b', side: THREE.DoubleSide }));
    hot.position.set(side * 0.7, 1.31, -6.7);
    const exhaust = new THREE.Group();
    exhaust.position.set(side * 0.7, 1.31, -7.16);
    exhaust.rotation.x = Math.PI / 2;
    const jet = buildJetFlame();
    exhaust.add(jet.flame, jet.core);
    jets.push(jet);
    const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.11, 8, 5), new THREE.MeshBasicMaterial({ color: side < 0 ? '#ff5343' : '#40f5a0' }));
    lamp.position.set(side * 5.29, 1.52, -2.14);
    root.add(engine, nozzle, throat, hot, exhaust, lamp);
    for (let petal = 0; petal < 10; petal++) {
      const angle = petal * Math.PI / 5;
      rib.position.set(side * 0.7 + Math.cos(angle) * 0.50, 1.31 + Math.sin(angle) * 0.50, -6.72);
      rib.rotation.z = angle - Math.PI / 2;
      rib.updateMatrix();
      ribs.setMatrixAt((side < 0 ? 0 : 10) + petal, rib.matrix);
    }
  }
  root.add(ribs);
  for (const [material, geometry] of panels) {
    if (geometry.length === 1) root.add(new THREE.Mesh(geometry[0], material));
    else {
      const merged = mergeGeometries(geometry)!;
      root.add(new THREE.Mesh(merged, material));
      for (const part of geometry) part.dispose();
    }
  }
  return root;
}
