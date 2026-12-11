import * as THREE from 'three';
import { metalSheen } from '../metalSheen.ts';
import type { MissionBeaconSpec } from './types.ts';

type Vec = [number, number, number];
export const COIN_RADIUS = 0.5;

/**
 * A struck coin, 1 m across, its faces along z: a low rim with a bevel inside, a straight
 * edge, a sunk field of deeper gold, and on both faces a low five-point star cut in facets,
 * each point lit on one side of its ridge. One geometry, its golds in the vertex colours.
 */
function coinGeometry() {
  const position: number[] = [], normal: number[] = [], color: number[] = [];
  /** one triangle facing along `out`; with `smooth` its corners take those normals, else it is flat */
  const face = (tone: THREE.Color, a: Vec, b: Vec, c: Vec, out: Vec, smooth?: [Vec, Vec, Vec]) => {
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const flat: Vec = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const turned = flat[0] * out[0] + flat[1] * out[1] + flat[2] * out[2] < 0;
    const length = (Math.hypot(...flat) || 1) * (turned ? -1 : 1);
    const own: Vec = [flat[0] / length, flat[1] / length, flat[2] / length];
    const corners: [Vec, Vec][] = [[a, smooth?.[0] ?? own], [b, smooth?.[1] ?? own], [c, smooth?.[2] ?? own]];
    if (turned) corners.reverse();
    for (const [at, n] of corners) {
      position.push(...at);
      normal.push(...n);
      color.push(tone.r, tone.g, tone.b);
    }
  };

  const field = new THREE.Color('#eaa81c'), land = new THREE.Color('#ffd84a'), edge = new THREE.Color('#e9a71c');
  const bevelIn = new THREE.Color('#d8971a'), hairline = new THREE.Color('#ffe27a');
  const starLight = new THREE.Color('#ffe068'), starDeep = new THREE.Color('#f4b92a');

  // the body: its outline from the middle of one face, over the low rim and the straight
  // milled edge (only a hairline chamfer at its corners), to the middle of the other
  const FIELD = 0.045, RIM = 0.062, CHAMFER = 0.006, SEGMENTS = 32;
  const outline: [number, number, THREE.Color][] = [
    [0, FIELD, field], [0.36, FIELD, bevelIn], [0.39, RIM, land], [COIN_RADIUS - CHAMFER, RIM, hairline], [COIN_RADIUS, RIM - CHAMFER, edge],
    [COIN_RADIUS, CHAMFER - RIM, hairline], [COIN_RADIUS - CHAMFER, -RIM, land], [0.39, -RIM, bevelIn], [0.36, -FIELD, field], [0, -FIELD, field],
  ];
  for (let i = 0; i + 1 < outline.length; i++) {
    const [r0, z0, tone] = outline[i], [r1, z1] = outline[i + 1];
    // round about the axis, flat along the outline: each band keeps a crisp edge
    const span = Math.hypot(r1 - r0, z1 - z0), nr = -(z1 - z0) / span, nz = (r1 - r0) / span;
    for (let j = 0; j < SEGMENTS; j++) {
      const a0 = j / SEGMENTS * Math.PI * 2, a1 = (j + 1) / SEGMENTS * Math.PI * 2;
      const at = (r: number, z: number, a: number): Vec => [Math.cos(a) * r, Math.sin(a) * r, z];
      const n0: Vec = [Math.cos(a0) * nr, Math.sin(a0) * nr, nz], n1: Vec = [Math.cos(a1) * nr, Math.sin(a1) * nr, nz];
      if (r0 > 0) face(tone, at(r0, z0, a0), at(r1, z1, a0), at(r0, z0, a1), n0, [n0, n0, n1]);
      if (r1 > 0) face(tone, at(r0, z0, a1), at(r1, z1, a0), at(r1, z1, a1), n0, [n1, n0, n1]);
    }
  }

  // the star: a peak in the middle, ridges out to the points, valleys between them
  const PEAK = 0.024;
  for (const side of [1, -1]) {
    const peak: Vec = [0, 0, side * (FIELD + PEAK)];
    const corner = (i: number): Vec => {
      const r = i % 2 ? 0.135 : 0.29, a = Math.PI / 2 + i * Math.PI / 5;
      return [Math.cos(a) * r, Math.sin(a) * r, side * FIELD];
    };
    for (let i = 0; i < 10; i++) face(i % 2 ? starDeep : starLight, peak, corner(i), corner(i + 1), [0, 0, side]);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
  return geometry;
}

/**
 * Every road coin drawn at once: one InstancedMesh, one transform per coin — a single draw
 * call however many coins (in a list: the layer writes each coin's transform to every part).
 */
export function makeCoinInstances(capacity: number) {
  // gold, not plastic: the highlights take the metal's colour and the faces mirror the city
  // round them (metalSheen) instead of a white gloss
  const gold = metalSheen(new THREE.MeshStandardMaterial({ vertexColors: true, emissive: '#8a5a08', emissiveIntensity: 0.4, metalness: 0.6, roughness: 0.38 }), 0.5);
  const parts = [new THREE.InstancedMesh(coinGeometry(), gold, capacity)];
  for (const part of parts) {
    part.frustumCulled = false;
    part.renderOrder = 8;
    part.count = 0;
    part.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  }
  return parts;
}

/** A cardboard box with a strip of tape over the top (the box hunt). */
export function makeBox() {
  const group = new THREE.Group();
  const box = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.7, 0.9), new THREE.MeshLambertMaterial({ color: '#b8742a' }));
  const tape = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.72, 0.92), new THREE.MeshLambertMaterial({ color: '#e8d8a8' }));
  group.add(box, tape);
  return group;
}

/** A bundle of banknotes: a green brick with a paper band round its middle. */
export function makeCash() {
  const group = new THREE.Group();
  const notes = new THREE.Mesh(new THREE.BoxGeometry(1.05, 0.36, 0.55), new THREE.MeshLambertMaterial({ color: '#3f8f4e' }));
  const band = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.38, 0.57), new THREE.MeshLambertMaterial({ color: '#f1ead2' }));
  group.add(notes, band);
  return group;
}

export function colorsForBeacon(beacon: Pick<MissionBeaconSpec, 'kind' | 'colors'>) {
  if (beacon.colors) return beacon.colors;
  if (beacon.kind === 'arena') return { pole: '#2f7dff', glow: '#1a4fb8', orb: '#6eb6ff' };
  if (beacon.kind === 'bounty') return { pole: '#d63a2f', glow: '#8a1c14', orb: '#ff8a7a' };
  if (beacon.kind === 'fire') return { pole: '#e85d04', glow: '#9a3412', orb: '#fb923c' };
  if (beacon.kind === 'impound') return { pole: '#7c3aed', glow: '#5b21b6', orb: '#c4b5fd' };
  if (beacon.kind === 'taxi') return { pole: '#f2c230', glow: '#b8860b', orb: '#ffe56a' };
  if (beacon.kind === 'bus') return { pole: '#e85d2a', glow: '#9a3a12', orb: '#ffb08a' };
  if (beacon.kind === 'ambulance') return { pole: '#e11d48', glow: '#9f1239', orb: '#fb7185' };
  return { pole: '#ff7a1a', glow: '#b84a00', orb: '#ffb86b' };
}

/** One pin and one orb for every beacon, and one pair of materials per colour scheme: a beacon used
 * to make its own (two geometries and two materials), never freed when its mission went. */
let beaconShapes: { pin: THREE.LatheGeometry; orb: THREE.SphereGeometry } | null = null;
const beaconMaterials = new Map<string, { pin: THREE.MeshStandardMaterial; orb: THREE.MeshStandardMaterial }>();

/** Inverted map-pin beacon (caller adds to the scene). Soft / see-through so the street still reads.
 * Its geometry and materials are shared: remove it from the scene, never dispose them. */
export function makeBeacon(pole: string, glow: string, orb: string) {
  const group = new THREE.Group();
  beaconShapes ??= { pin: beaconPin(), orb: new THREE.SphereGeometry(0.55, 16, 12) };
  const key = `${pole}|${glow}|${orb}`;
  let materials = beaconMaterials.get(key);
  if (!materials) {
    materials = {
      pin: new THREE.MeshStandardMaterial({
        color: pole, emissive: glow, emissiveIntensity: 0.35, metalness: 0.12, roughness: 0.4,
        transparent: true, opacity: 0.38, depthWrite: false,
      }),
      orb: new THREE.MeshStandardMaterial({
        color: orb, emissive: pole, emissiveIntensity: 0.55, metalness: 0.05, roughness: 0.28,
        transparent: true, opacity: 0.48, depthWrite: false,
      }),
    };
    beaconMaterials.set(key, materials);
  }
  // culled like anything else (they were drawn every frame wherever they stood, 2 draws each)
  const tip = new THREE.Mesh(beaconShapes.pin, materials.pin);
  tip.renderOrder = 6;
  const core = new THREE.Mesh(beaconShapes.orb, materials.orb);
  core.position.y = 3.35;
  core.renderOrder = 7;
  group.add(tip, core);
  group.visible = false;
  return { group, tip: core };
}

function beaconPin() {
  const profile = [
    new THREE.Vector2(0, 0),
    new THREE.Vector2(0.28, 0.55),
    new THREE.Vector2(0.72, 1.45),
    new THREE.Vector2(1.15, 2.35),
    new THREE.Vector2(1.35, 3.15),
    new THREE.Vector2(1.2, 3.95),
    new THREE.Vector2(0.7, 4.55),
    new THREE.Vector2(0, 4.85),
  ];
  return new THREE.LatheGeometry(profile, 28);
}
