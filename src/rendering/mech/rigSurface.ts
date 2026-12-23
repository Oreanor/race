import * as THREE from 'three';
import { MOVING_SHADOW_LAYER } from '../../world3d/map/sunShadow.ts';

type Part = THREE.Mesh<THREE.BufferGeometry, THREE.Material>;
type Layout = { key: string; geometry: THREE.BufferGeometry; users: number };
const layouts = new Map<string, Layout>();

/** The counts of a model part and a sum over all its bytes: two jets built by the same code read alike. */
const fingerprints = new WeakMap<THREE.BufferGeometry, string>();
function fingerprint(geometry: THREE.BufferGeometry) {
  const known = fingerprints.get(geometry);
  if (known) return known;
  let hash = 0x811c9dc5;
  const mix = ({ buffer, byteOffset, byteLength }: ArrayBufferView) => {
    if (byteOffset % 4 === 0) {
      const words = new Uint32Array(buffer, byteOffset, byteLength >> 2);
      for (let i = 0; i < words.length; i++) hash = Math.imul(hash ^ words[i], 0x01000193) ^ hash >>> 15;
    }
    const rest = byteOffset % 4 ? 0 : byteLength & ~3;
    const tail = new Uint8Array(buffer, byteOffset + rest, byteLength - rest);
    for (let i = 0; i < tail.length; i++) hash = Math.imul(hash ^ tail[i], 0x01000193) ^ hash >>> 15;
  };
  const shape = Object.keys(geometry.attributes).sort().map((name) => {
    const attribute = geometry.attributes[name];
    mix(attribute.array);
    return name + attribute.itemSize + 'x' + attribute.count;
  });
  if (geometry.index) mix(geometry.index.array);
  const print = `${shape.join(',')}/${geometry.index?.count ?? '-'}/${hash >>> 0}`;
  fingerprints.set(geometry, print);
  return print;
}

type Stitch = { parts: Part[]; slots: number[]; mirrored: boolean[]; finishes: THREE.Material[] };
const relative = new THREE.Matrix4(), frameInverse = new THREE.Matrix4();

/** The skinned normal is turned by the bone as it is: right only for a turn, a move and an even scale. */
function evenScale(m: THREE.Matrix4) {
  const e = m.elements;
  const x = Math.hypot(e[0], e[1], e[2]), y = Math.hypot(e[4], e[5], e[6]), z = Math.hypot(e[8], e[9], e[10]);
  if (!(x > 1e-6)) return false;
  const slack = x * 2e-3;
  return Math.abs(x - y) < slack && Math.abs(x - z) < slack
    && Math.abs(e[0] * e[4] + e[1] * e[5] + e[2] * e[6]) < slack * x
    && Math.abs(e[0] * e[8] + e[1] * e[9] + e[2] * e[10]) < slack * x
    && Math.abs(e[4] * e[8] + e[5] * e[9] + e[6] * e[10]) < slack * x;
}

/** Shapes written to since they were first seen here: a wing's skin, a throat. Bent vertex by vertex, they stay apart. */
const firstSeen = new WeakMap<THREE.BufferGeometry, number>(), bending = new WeakSet<THREE.BufferGeometry>();
function bends(geometry: THREE.BufferGeometry) {
  const { version } = geometry.attributes.position as THREE.BufferAttribute;
  if (!firstSeen.has(geometry)) firstSeen.set(geometry, version);
  else if (firstSeen.get(geometry) !== version) bending.add(geometry);
  return bending.has(geometry);
}

/** A solid part with one finish that nothing else treats on its own (glow cards, beams, flames, tracks stay apart). */
function stitchable(object: THREE.Object3D): object is Part {
  const mesh = object as THREE.Mesh;
  if (!mesh.isMesh || (mesh as THREE.SkinnedMesh).isSkinnedMesh || (mesh as THREE.InstancedMesh).isInstancedMesh) return false;
  const { material, geometry, userData } = mesh;
  if (Array.isArray(material) || userData.beacon || userData.halo || mesh.renderOrder || mesh.layers.mask !== 1) return false;
  if (mesh.onBeforeRender !== THREE.Object3D.prototype.onBeforeRender) return false;
  if (material.transparent || material.blending !== THREE.NormalBlending || !material.depthWrite || !material.depthTest) return false;
  if (!geometry.attributes.position || geometry.morphAttributes.position || geometry.drawRange.start || geometry.drawRange.count !== Infinity) return false;
  return Object.values(geometry.attributes).every((a) => (a as THREE.BufferAttribute).usage === THREE.StaticDrawUsage) && !bends(geometry);
}

type Ready = (finish: THREE.Material) => boolean;
const warmed = new Set<string>();
/** What picks a finish's shader, apart from the lights and the haze common to the whole scene. */
function shaderKey(finish: THREE.Material) {
  const { type, side, alphaHash, alphaTest, vertexColors, toneMapped, dithering, premultipliedAlpha } = finish;
  const { flatShading, fog } = finish as THREE.MeshPhongMaterial;
  const maps = Object.entries(finish).filter(([, value]) => value instanceof THREE.Texture).map(([name]) => name);
  return [type, side, alphaHash, alphaTest > 0, vertexColors, toneMapped, dithering, premultipliedAlpha, flatShading, fog, maps, finish.customProgramCacheKey()].join('|');
}
/** Its shader for a stitched surface has been linked and drawn with: no frame will wait for it. */
const isWarm: Ready = (finish) => warmed.has(shaderKey(finish));

/** The parts of `frame` that share a finish with another; null when there is too little to gain. */
function collect(frame: THREE.Object3D, ready: Ready): Stitch | null {
  frame.updateWorldMatrix(true, true);
  frameInverse.copy(frame.matrixWorld).invert();
  const byFinish = new Map<THREE.Material, { part: Part; mirrored: boolean }[]>();
  frame.traverse((object) => {
    if (!stitchable(object)) return;
    relative.multiplyMatrices(frameInverse, object.matrixWorld);
    if (!evenScale(relative)) return;
    const entry = { part: object, mirrored: relative.determinant() < 0 };
    const list = byFinish.get(object.material);
    if (list) list.push(entry); else byFinish.set(object.material, [entry]);
  });
  const parts: Part[] = [], slots: number[] = [], mirrored: boolean[] = [], finishes: THREE.Material[] = [];
  for (const [material, list] of byFinish) {
    // alone in its finish a part is one call either way
    if (list.length < 2 || !ready(material)) continue;
    for (const entry of list) { parts.push(entry.part); slots.push(finishes.length); mirrored.push(entry.mirrored); }
    finishes.push(material);
  }
  return parts.length - finishes.length < 3 || parts.length > 1024 ? null : { parts, slots, mirrored, finishes };
}

/** One buffer for all the parts, ordered by finish; each vertex belongs to its part's bone. */
function acquire({ parts, slots, mirrored, finishes }: Stitch) {
  const key = parts.map((part, i) => `${slots[i]}${mirrored[i] ? 'm' : ''}:${fingerprint(part.geometry)}`).join('|');
  const known = layouts.get(key);
  if (known) { known.users++; return known; }
  let vertices = 0, corners = 0;
  const sizes = new Map<string, number>();
  for (const { geometry } of parts) {
    vertices += geometry.attributes.position.count;
    corners += geometry.index?.count ?? geometry.attributes.position.count;
    for (const [name, attribute] of Object.entries(geometry.attributes)) sizes.set(name, Math.max(sizes.get(name) ?? 0, attribute.itemSize));
  }
  const geometry = new THREE.BufferGeometry();
  const arrays = new Map([...sizes].map(([name, size]) => [name, new Float32Array(vertices * size)]));
  const bones = new Uint16Array(vertices * 4), weights = new Uint8Array(vertices * 4);
  const index = vertices > 65535 ? new Uint32Array(corners) : new Uint16Array(corners);
  const bases: number[] = [];
  let base = 0;
  parts.forEach((part, bone) => {
    const { attributes } = part.geometry;
    const count = attributes.position.count;
    bases.push(base);
    for (const [name, size] of sizes) {
      const source = attributes[name] as THREE.BufferAttribute | undefined, out = arrays.get(name)!;
      if (source && source.itemSize === size && source.array instanceof Float32Array && !(source as unknown as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute) {
        out.set(source.array.subarray(0, count * size), base * size);
        continue;
      }
      // what the part lacks reads as it did unbound: 0, 0, 0, 1
      for (let i = 0; i < count; i++) for (let k = 0; k < size; k++) {
        out[(base + i) * size + k] = source && k < source.itemSize ? source.getComponent(i, k) : k === 3 ? 1 : 0;
      }
    }
    for (let i = base; i < base + count; i++) { bones[i * 4] = bone; weights[i * 4] = 255; }
    base += count;
  });
  let end = 0;
  for (let slot = 0; slot < finishes.length; slot++) {
    const start = end;
    parts.forEach((part, i) => {
      if (slots[i] !== slot) return;
      const source = part.geometry.index, count = source?.count ?? part.geometry.attributes.position.count;
      for (let k = 0; k < count; k++) {
        // a mirrored part's faces are wound the other way: three turned them back for each mesh
        const corner = mirrored[i] && k % 3 ? (k % 3 === 1 ? k + 1 : k - 1) : k;
        index[end++] = bases[i] + (source ? source.getX(corner) : corner);
      }
    });
    geometry.addGroup(start, end - start, slot);
  }
  for (const [name, array] of arrays) geometry.setAttribute(name, new THREE.BufferAttribute(array, sizes.get(name)!));
  geometry.setAttribute('skinIndex', new THREE.BufferAttribute(bones, 4));
  geometry.setAttribute('skinWeight', new THREE.BufferAttribute(weights, 4, true));
  geometry.setIndex(new THREE.BufferAttribute(index, 1));
  const layout = { key, geometry, users: 1 };
  layouts.set(key, layout);
  return layout;
}

/**
 * A fighting machine is made of dozens of small parts: a T-rex was 114 draw calls, a walker 51,
 * a jet 35, each with its own change of material, and a battle of fourteen was two thirds of the
 * frame. This draws the parts that share a finish in one call, each still carried by its own
 * joint. Same shapes, same materials, same pose: the picture does not change, near or far.
 *
 * The parts stay where they are. They drive the pose, the shadows, the aim and the wreck; only
 * the player's camera stops drawing them. `frame` is the node the poses are measured from: it
 * takes any uneven scale of the whole model (the jet's narrowed airframe).
 */
export class RigSurface extends THREE.SkinnedMesh<THREE.BufferGeometry, THREE.Material[]> {
  private readonly frame: THREE.Object3D;
  private readonly parts: Part[];
  private readonly slots: number[];
  private readonly layout: Layout;
  private shown = false;

  /**
   * Only finishes whose shaders are ready (see `warm`): linking the dozen and a half a battle needs
   * froze its first seconds for far longer than the surface ever saves. The rest stay as they are.
   */
  static create(frame: THREE.Object3D, ready: Ready = isWarm) {
    const stitch = collect(frame, ready);
    return stitch && new RigSurface(frame, stitch, acquire(stitch));
  }

  private constructor(frame: THREE.Object3D, { parts, slots, finishes }: Stitch, layout: Layout) {
    super(layout.geometry, finishes);
    this.frame = frame;
    this.parts = parts;
    this.slots = slots;
    this.layout = layout;
    this.visible = false;
    this.bindMode = THREE.DetachedBindMode;
    this.bind(new THREE.Skeleton(parts.map(() => new THREE.Bone())), new THREE.Matrix4());
    // wide enough for a stride or a swung tail: three would skin every vertex on the CPU to find it
    const box = new THREE.Box3(), around = new THREE.Box3();
    frameInverse.copy(frame.matrixWorld).invert();
    for (const part of parts) {
      if (!part.geometry.boundingBox) part.geometry.computeBoundingBox();
      box.union(around.copy(part.geometry.boundingBox!).applyMatrix4(relative.multiplyMatrices(frameInverse, part.matrixWorld)));
    }
    this.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
    this.boundingSphere.radius *= 2;
  }

  /**
   * Ahead of any battle: link and draw with every shader a machine of this kind will want, at the
   * pace `draw` sets. The buffer is kept for the machines to come, the sample itself is not.
   */
  static async warm(sample: THREE.Object3D, draw: (surface: RigSurface) => Promise<boolean>) {
    const surface = RigSurface.create(sample, () => true);
    if (!surface) return [];
    const finishes = surface.material;
    if (await draw(surface)) for (const finish of finishes) warmed.add(shaderKey(finish));
    surface.layout.users++;
    surface.release();
    return finishes;
  }

  /** How many calls it saves. */
  get saved() { return this.parts.length - this.material.length; }

  /** Its shaders are linked: from now on it is drawn instead of the parts. */
  activate() {
    // a wing that has moved since is not to stand still until the next look: that look drops it
    if (this.parts.some((part) => bends(part.geometry))) return;
    this.shown = true;
    for (const part of this.parts) part.layers.set(MOVING_SHADOW_LAYER);
  }

  /** Drawn while the model is: call after the model's own visibility is settled for the frame. */
  follow(modelShown: boolean) {
    this.visible = this.shown && modelShown;
  }

  /** A part was given another finish (the night steel) or taken off: it has to be stitched again. */
  get stale() {
    for (let i = 0; i < this.parts.length; i++) {
      if (this.parts[i].material !== this.material[this.slots[i]] || !this.parts[i].parent) return true;
    }
    return false;
  }

  /** A part turned out to be bent in the game, or enough came after it was put together (a sculpture
   *  that loaded late). Goes over the whole model: for now and then, not for every frame. */
  get behind() { return this.parts.some((part) => bends(part.geometry)) || this.shown && collect(this.frame, isWarm) !== null; }

  private partShown(part: Part) {
    let object: THREE.Object3D | null = part;
    for (; object && object !== this.frame; object = object.parent) if (!object.visible) return false;
    return object !== null;
  }

  override updateMatrixWorld() {
    if (!this.visible) return;
    // poses in model metres: world coordinates are too large for the bone texture's floats
    this.matrixWorld.copy(this.frame.matrixWorld);
    frameInverse.copy(this.matrixWorld).invert();
    const { bones } = this.skeleton;
    for (let i = 0; i < this.parts.length; i++) {
      const part = this.parts[i];
      // a spent rocket, a stowed wheel: no size at all
      if (this.partShown(part)) bones[i].matrixWorld.multiplyMatrices(frameInverse, part.matrixWorld);
      else bones[i].matrixWorld.makeScale(0, 0, 0);
    }
  }

  release() {
    this.removeFromParent();
    if (this.shown) for (const part of this.parts) part.layers.set(0);
    this.shown = false;
    this.skeleton.dispose();
    if (--this.layout.users === 0) {
      this.layout.geometry.dispose();
      layouts.delete(this.layout.key);
    }
  }
}
