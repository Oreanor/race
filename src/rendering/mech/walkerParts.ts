import * as THREE from 'three';
import { modelDeadline } from '../startupVehicles.ts';
import { asset } from '../../config/basePath.ts';
import { cityHaze } from '../cityHaze.ts';
import { metalSheen } from '../metalSheen.ts';

// The walker's and the tracked tank's bodies, each cut out of a sculpture (scripts/walker-glb.mjs,
// scripts/tank-glb.mjs) into the parts its rig moves (public/models/mech/walker.glb, tank.glb):
// each part's mesh in its joint's frame and the points on it the rig hangs things from. Each file
// is read once (it is ours: no glTF loader needed) and shared by every walker or tank; the
// materials are each one's own.

export type WalkerPart = {
  /** grouped by kind: 0 paint, 1 chrome, 2 glow (the drawn material is the group's) */
  geometry: THREE.BufferGeometry;
  points: Record<string, THREE.Vector3>;
};

export type WalkerParts = {
  parts: Map<string, WalkerPart>;
  /** the sizes the cut was made to (MechSpec's strider and tank are set to them) */
  extras: Record<string, unknown>;
  /** the file's material is drawn from both faces (some of its triangles face in) */
  doubleSided: boolean;
};

// Match the cuts in scripts/{copter,tank}-glb.mjs. Each revision also invalidates its album photo.
export const COPTER_CUT = 5;
export const TANK_CUT = 2;
const FILES = {
  walker: '/models/mech/walker.glb',
  tank: `/models/mech/tank.glb?v=${TANK_CUT}`,
  battleTank: '/models/mech/battle-tank.glb',
  copter: `/models/mech/copter.glb?v=${COPTER_CUT}`,
} as const;
export type Sculpture = keyof typeof FILES;

const ready: Partial<Record<Sculpture, WalkerParts>> = {};
const loading: Partial<Record<Sculpture, Promise<WalkerParts>>> = {};

/** A body's parts if they are read already. */
export function sculptureParts(body: Sculpture) {
  return ready[body] ?? null;
}

/** Read a body's parts (once): from the site, or from `read` (the tests read the file from disk). */
export function loadSculptureParts(body: Sculpture, read?: () => Promise<ArrayBuffer>) {
  if (loading[body]) return loading[body];
  const controller = new AbortController();
  const work = (read ?? (() => fetch(asset(FILES[body]), { signal: controller.signal }).then((response) => {
    if (!response.ok) throw new Error(`${body} model: ${response.status}`);
    return response.arrayBuffer();
  })))().then(parse);
  loading[body] = modelDeadline(work, () => controller.abort()).then((parts) => {
    return (ready[body] = parts);
  }, (error) => {
    // a failed read or parse may be tried again
    delete loading[body];
    throw error;
  });
  return loading[body];
}

export const walkerParts = () => sculptureParts('walker');
export const loadWalkerParts = (read?: () => Promise<ArrayBuffer>) => loadSculptureParts('walker', read);
export const tankParts = () => sculptureParts('tank');
export const loadTankParts = (read?: () => Promise<ArrayBuffer>) => loadSculptureParts('tank', read);

async function parse(buffer: ArrayBuffer): Promise<WalkerParts> {
  const head = new DataView(buffer);
  const jsonLength = head.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 20, jsonLength)));
  const binStart = 20 + jsonLength + 8;
  const bytes = (view: number) => {
    const { byteOffset = 0, byteLength } = json.bufferViews[view];
    return buffer.slice(binStart + byteOffset, binStart + byteOffset + byteLength);
  };
  const accessor = (i: number) => {
    const { bufferView, componentType } = json.accessors[i];
    const data = bytes(bufferView);
    return componentType === 5126 ? new Float32Array(data) : componentType === 5125 ? new Uint32Array(data) : new Uint16Array(data);
  };
  const parts = new Map<string, WalkerPart>();
  for (const node of json.nodes) {
    if (node.mesh == null) continue;
    const mesh = json.meshes[node.mesh];
    const { attributes, indices } = mesh.primitives[0];
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(accessor(attributes.POSITION), 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(accessor(attributes.NORMAL), 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(accessor(attributes.COLOR_0), 3));
    geometry.setIndex(new THREE.BufferAttribute(accessor(indices), 1));
    for (const [first, count, kind] of mesh.extras.groups as [number, number, number][]) geometry.addGroup(first, count, kind);
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    const points: Record<string, THREE.Vector3> = {};
    for (const child of node.children ?? []) points[json.nodes[child].name] = new THREE.Vector3(...json.nodes[child].translation);
    parts.set(node.name, { geometry, points });
  }
  return { parts, extras: json.asset.extras, doubleSided: json.materials?.[0]?.doubleSided === true };
}

/**
 * A walker's three materials, by kind [paint, chrome, glow]: the sculpture's tones (a fill a
 * triangle, in its vertex colours) lifted, as its picture had the shading painted in and here the
 * light does it. `polished` (the walker, the tracked tank): a clear coat over the paint (the sky
 * and the sun's spot in it), chrome close to a mirror; not (the battle tank): a soft sheen, worn metal.
 */
export function walkerSkin(parts: WalkerParts, polished = true): THREE.Material[] {
  const phong = (extra: THREE.MeshPhongMaterialParameters) => cityHaze(new THREE.MeshPhongMaterial(extra));
  const lift = new THREE.Color(1.71, 1.71, 1.72);
  const skin: THREE.Material[] = polished ? [
    metalSheen(phong({ vertexColors: true, color: lift, shininess: 50, specular: new THREE.Color('#5d5f62') }), 0.4, 0.12),
    metalSheen(phong({ color: '#e8ecf0', shininess: 180, specular: new THREE.Color('#ffffff') }), 1, 1),
  ] : [
    metalSheen(phong({ vertexColors: true, color: lift, shininess: 30, specular: new THREE.Color('#3f4144') }), 0.3, 0.08),
    metalSheen(phong({ color: '#c8ccd0', shininess: 120, specular: new THREE.Color('#b8bcc2') }), 0.8, 0.6),
  ];
  // the eyes: red, lit from inside and brighter than white so the glow takes them
  skin.push(new THREE.MeshBasicMaterial({ color: new THREE.Color(3.4, 0.035, 0.015) }));
  if (parts.doubleSided) for (const material of skin) material.side = THREE.DoubleSide;
  return skin;
}
