import * as THREE from 'three';
import type { InstanceSet, VegetationData } from '../tiles/vegetationTile.ts';
import type { BaseUniforms } from './materials.ts';
import { floraLit, simpleLit, type PropSurface } from './simpleLit.ts';
import { ATLAS } from './buildingAtlas.ts';
import { createPieceGeometries, ventTexture } from '@/game/buildings/BuildingGeometry';
import { createCloseTreeModels, createFarFloraModels, createFloraModels } from './floraModels.ts';
import { FLORA_MODELS } from '../tiles/flora.ts';
import { COOLER } from '../tiles/facadeRelief.ts';
import { roofSkin, SKINS, type SkinId } from '../buildings/skins.ts';
import type { AccentData } from '../tiles/buildTile.ts';
import { LAMP_HEAD, lampGeometry, railMastGeometry, STREET_PAINT } from './streetModels.ts';
import { instanceGroups } from './instanceGroups.ts';
import { floraExtent } from './propCulling.ts';
import { Forest, forestUniforms } from './forest.ts';

type RoofGroup = { mask: number; bounds: number[]; data: InstanceSet; shown?: boolean; slot: number };
const roofGroups = new WeakMap<THREE.InstancedMesh, RoofGroup[]>();
/** Alternate roof skins and the distance selector repack these matrices into the live mesh. */
export function roofBatches(mesh: THREE.InstancedMesh) {
  return roofGroups.get(mesh);
}

// Keep one draw per roof prop type. Repack only when a cell enters or
// leaves the shader's range, never on a camera turn or a normal frame.
function selectRoofGroups(mesh: THREE.InstancedMesh, groups: RoofGroup[], reach: number, bit: number,
  nearest?: (mesh: THREE.InstancedMesh, bounds?: number[]) => number) {
  let changed = false;
  // (thousands of roof cells at once: by number, for an iterator makes garbage at every step)
  for (let i = 0; i < groups.length; i++) {
    const group = groups[i];
    const shown = !!(group.mask & bit) && (!nearest || nearest(mesh, group.bounds) < reach);
    if (shown !== group.shown) changed = true;
    group.shown = shown;
  }
  if (!changed) return;
  const ground = mesh.geometry.getAttribute('iGround') as THREE.InstancedBufferAttribute;
  let count = 0;
  for (const group of groups) {
    const { shown, data } = group;
    group.slot = shown ? count : -1;
    if (!shown) continue;
    mesh.instanceMatrix.array.set(data.matrices, count * 16);
    ground.array.set(data.ground, count);
    if (data.colors) mesh.instanceColor?.array.set(data.colors, count * 3);
    count += data.count;
  }
  mesh.count = count;
  for (const attr of [mesh.instanceMatrix, ground, mesh.instanceColor]) {
    if (!attr || !count) continue;
    attr.clearUpdateRanges();
    attr.addUpdateRange(0, count * attr.itemSize);
    attr.needsUpdate = true;
  }
}

/** Distance to the nearest point of a batch, in metres. */
const FLORA_CLOSE = 110;
const FLORA_CLOSE_EXIT = 130;
/**
 * Beyond this, trees switch to their far stand-ins (and back nearer than FLORA_FAR; see
 * floraDetail for how the height counts).
 */
export const FLORA_FAR = 600;
const FLORA_FAR_EXIT = 650;
/**
 * and beyond this, to the plainest ones (a post and one lump): the far shapes are the near
 * trees' masses, four times the triangles, and a wood seen from a plane is tens of thousands
 * of trees — out to the fog they were a million and a half triangles over a park
 */
const FLORA_DISTANT = 1000;
const FLORA_DISTANT_EXIT = 1100;
/**
 * A tree's distance counts the camera's height at half (and flying makes no difference to
 * it): the ground is full trees for 500 m and more all round up to 600 m above it.
 */
const FLORA_HEIGHT_WEIGHT = 0.5;
/**
 * Shrubs, grass, succulents and hedges switch much sooner: knee-high, they are a dozen pixels
 * at this distance, and a tile plants them by the thousand (they were drawn in full to 450 m:
 * more triangles than all the tile's trees).
 */
const FLORA_SMALL_FAR = 170;
/**
 * and beyond this, shrubs, grass and succulents are not drawn at all. Each one shrinks into the
 * ground over the last stretch before it (FLORA_SMALL_SHRINK of the way, in the shader): a batch
 * switched on whole put a thicket into a wood at once, in plain sight from a plane
 */
export const FLORA_SMALL_HIDE = 900;
const FLORA_SMALL_SHRINK = 0.62;
/**
 * The same levels where each plant has its own (forest.ts): [from, to] metres over which a tree
 * goes to its street shape, to its far one and to the plain crown, a small plant to its plain one.
 */
const TREE_NORMAL = [120, 160] as const, TREE_FAR = [520, 650] as const, TREE_DISTANT = [900, 1100] as const;
const SMALL_PLAIN = [170, 230] as const;
/**
 * From this high over the ground (m) the trees below start to turn into plain round crowns too,
 * and from the second height on all are: seen from above a tree is a round top and little else.
 * Not on High and Ultra (a lodScale over 1): those are drawn whole.
 */
const ALOFT = [90, 260] as const;
/** batches sorted into their cells in one upload step, before any is shown (see buildSteps) */
const FLORA_SORT_STEP = 12;
const SMALL = new Set(FLORA_MODELS.map((id, i) => (/^(bush|grass|succulent|hedge)/.test(id) ? i : -1)).filter((i) => i >= 0));
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { modelLoader } from '../../rendering/modelLoader.ts';
import { asset } from '@/config/basePath';
import { MONUMENTS, monumentBaseTop, type Monument } from '../tiles/monuments.ts';
import { FENCE_PARTS, type FencePart } from '../tiles/fenceStyle.ts';
import { createFenceModels } from './fenceModels.ts';

/** where the bronze of a statue shrinks away (m from the camera) */
const STATUE_FADE = [380, 560] as const;
/** and its stone base, three pixels by then: a tile draws every monument it has by itself */
const PLINTH_FADE = [800, 1100] as const;

/** One of something for every fence shape. */
function fenceParts<T>(make: (id: FencePart) => T) {
  return Object.fromEntries(FENCE_PARTS.map((id) => [id, make(id)])) as Record<FencePart, T>;
}

/**
 * Small street and roof props shrink away between these distances (m from the camera):
 * by then they are a few pixels (an antenna's bars), and there were thousands
 * of them a tile, drawn out to the fog — about as many triangles as all the roads. Past
 * the far end a tile's whole batch of that kind is left out.
 */
export const PROP_FADE: Partial<Record<string, readonly [number, number]>> = {
  ac: [150, 230], bin: [150, 230], vent: [180, 260],
  dish: [200, 300], antenna: [220, 320], dumpster: [220, 320],
  // fences: the panels' bars and boards are under a pixel long before the old plain rails went
  // (380 m), and there is more to a panel now; slim posts go with them
  ...fenceParts((id): readonly [number, number] => (id.startsWith('fencePost') ? [190, 280] : [170, 260])),
  fenceMilitaryPost: [320, 450], fenceMilitaryPanel: [320, 450],
  chimney: [300, 420], shelter: [400, 550], shelterGlass: [400, 550],
  // tall: the lamps shrink into their heads, so a row of lit heads at night does not sink
  lamp: [650, 900], lampBeam: [350, 500], railMast: [650, 900],
  // the bronze of a statue (its pedestal stays longer, a few boxes): a sculpture is tens
  // of thousands of triangles and ten pixels tall by then — from a plane over a city they
  // were a third of every triangle drawn
  ...Object.fromEntries(MONUMENTS.flatMap((_, i) => [[`statue${i}`, STATUE_FADE], [`statueBase${i}`, PLINTH_FADE]])),
};
/**
 * From the air the clutter of streets and roofs goes at this share of its distances: bins, fences,
 * vents, chimneys and shelters are specks from up there. It eases in with the height (and back on
 * the way down). Lamps, masts and statues keep theirs: a row of lit lamps, a monument read from a
 * plane (a plinth goes soon after its bronze).
 */
const ALOFT_FADE = 0.6;
const KEEPS_ALOFT = /^(lamp|railMast|statue(?!Base))/;
const pieces = createPieceGeometries();

// Draws the per-tile vegetation planned in the worker: one InstancedMesh per
// tree / shrub shape per tile (all in one material), plus fences, lamps and
// roof props. Ground height and fog in the shader.

type Kind = FencePart | 'chimney' | 'vent' | 'antenna' | 'dish' | 'ac' | 'lamp'
  | 'fountain' | 'fountainWater' | 'shelter' | 'shelterGlass' | 'goal' | 'bin' | 'dumpster' | 'railMast';

/**
 * Merge simple pieces into one shape, no uvs: faceted (a normal per face), and indexed so
 * the corners a face's triangles share are shaded once (thousands of instances a tile).
 */
function shape(pieces: THREE.BufferGeometry[]) {
  const merged = mergeGeometries(pieces.map((g) => g.toNonIndexed()), false)!;
  merged.deleteAttribute('uv');
  merged.computeVertexNormals();
  return mergeVertices(merged);
}

/** A street litter bin: a round can with a rim, on the pavement. */
function binGeometry() {
  return shape([
    new THREE.CylinderGeometry(0.26, 0.22, 0.85, 10).translate(0, 0.425, 0),
    new THREE.CylinderGeometry(0.29, 0.29, 0.07, 10).translate(0, 0.86, 0),
  ]);
}

/** A big wheeled waste container with a lid (long side along x). */
function dumpsterGeometry() {
  return shape([
    new THREE.BoxGeometry(1.7, 1.05, 1.1).translate(0, 0.68, 0),
    new THREE.BoxGeometry(1.76, 0.08, 1.2).translate(0, 1.24, -0.02),
    ...[-0.7, 0.7].flatMap((x) => [-0.42, 0.42].map((z) => new THREE.CylinderGeometry(0.08, 0.08, 0.06, 8).rotateZ(Math.PI / 2).translate(x, 0.1, z))),
  ]);
}

/** A rooftop TV mast: a pole with three cross bars of falling length. */
function antennaGeometry() {
  return shape([
    new THREE.BoxGeometry(0.06, 2.4, 0.06).translate(0, 1.2, 0),
    new THREE.BoxGeometry(1.3, 0.04, 0.04).translate(0, 2.25, 0),
    new THREE.BoxGeometry(1.0, 0.04, 0.04).translate(0, 1.95, 0),
    new THREE.BoxGeometry(0.7, 0.04, 0.04).translate(0, 1.65, 0),
  ]);
}

/** A satellite dish on a short post, tilted up toward +z. */
function dishGeometry() {
  const bowl = new THREE.CylinderGeometry(0.42, 0.12, 0.16, 12).rotateX(-1.0).translate(0, 0.62, 0.05);
  return shape([new THREE.BoxGeometry(0.07, 0.55, 0.07).translate(0, 0.27, 0), bowl]);
}

/** The casing shares the roof vent's fan and louvres. Brackets sample plain metal. */
function acGeometry() {
  const depth = 0.32;
  const body = new THREE.BoxGeometry(COOLER.width, COOLER.height, depth).translate(0, 0, depth / 2 - COOLER.offset);
  const brackets = [
    new THREE.BoxGeometry(0.06, 0.06, 0.3).translate(-0.3, -0.31, -0.05),
    new THREE.BoxGeometry(0.06, 0.06, 0.3).translate(0.3, -0.31, -0.05),
  ];
  for (const bracket of brackets) bracket.attributes.uv.array.fill(.48);
  const { uv, normal } = body.attributes;
  for (let i = 0; i < uv.count; i++) {
    if (normal.getZ(i) > .5) uv.setXY(i, (uv.getX(i) * 124 + 2) / 128, (uv.getY(i) * 60 + 66) / 128);
    else if (Math.abs(normal.getX(i)) > .5) uv.setXY(i, (uv.getX(i) * 60 + 2) / 128, (uv.getY(i) * 60 + 2) / 128);
    else uv.setXY(i, .48, .48);
  }
  return mergeGeometries([body, ...brackets])!;
}

/**
 * A statue until its model is in (a moment at the start): a plain stone block its base's size,
 * and nothing on it.
 */
function statueStandIn(m: Monument) {
  return {
    base: shape([new THREE.BoxGeometry(m.half[0] * 2, monumentBaseTop(m), m.half[1] * 2).translate(0, monumentBaseTop(m) / 2, 0)]),
    figure: shape([new THREE.BoxGeometry(0.01, 0.01, 0.01)]),
  };
}

/** A round stone basin (6 m across, 0.7 m rim) with a column and a bowl in the middle. */
function fountainGeometry() {
  // the basin turned from its profile: outer wall, lip, inner wall, floor
  const basin = new THREE.LatheGeometry([
    new THREE.Vector2(3.1, 0), new THREE.Vector2(3.0, 0.7), new THREE.Vector2(2.75, 0.7),
    new THREE.Vector2(2.75, 0.25), new THREE.Vector2(0.01, 0.25),
  ], 24);
  return shape([
    basin,
    new THREE.CylinderGeometry(0.28, 0.4, 1.9, 8).translate(0, 0.95, 0),
    new THREE.CylinderGeometry(1.0, 0.35, 0.3, 12).translate(0, 1.95, 0),
    new THREE.CylinderGeometry(0.15, 0.2, 0.6, 8).translate(0, 2.35, 0),
    new THREE.SphereGeometry(0.22, 8, 6).translate(0, 2.75, 0),
  ]);
}

/** The water in a fountain: the pool and the upper bowl's surface. */
function fountainWaterGeometry() {
  return shape([
    new THREE.CircleGeometry(2.75, 24).rotateX(-Math.PI / 2).translate(0, 0.55, 0),
    new THREE.CircleGeometry(0.92, 12).rotateX(-Math.PI / 2).translate(0, 2.08, 0),
  ]);
}

/** A bus shelter, open toward +Z (the road): posts, roof, back frame, bench, the stop's sign. */
function shelterGeometry() {
  return shape([
    new THREE.BoxGeometry(0.08, 2.45, 0.08).translate(-1.6, 1.22, -0.6),
    new THREE.BoxGeometry(0.08, 2.45, 0.08).translate(1.6, 1.22, -0.6),
    new THREE.BoxGeometry(0.08, 2.45, 0.08).translate(-1.6, 1.22, 0.55),
    new THREE.BoxGeometry(0.08, 2.45, 0.08).translate(1.6, 1.22, 0.55),
    new THREE.BoxGeometry(3.5, 0.1, 1.55).translate(0, 2.5, -0.02),
    new THREE.BoxGeometry(3.2, 0.06, 0.06).translate(0, 0.12, -0.6),
    new THREE.BoxGeometry(2.4, 0.06, 0.38).translate(0, 0.48, -0.42),
    new THREE.BoxGeometry(0.06, 0.45, 0.06).translate(-1.1, 0.24, -0.42),
    new THREE.BoxGeometry(0.06, 0.45, 0.06).translate(1.1, 0.24, -0.42),
    // the sign on its pole, beside the shelter
    new THREE.CylinderGeometry(0.04, 0.04, 2.7, 6).translate(2.2, 1.35, 0.5),
    new THREE.BoxGeometry(0.5, 0.5, 0.05).translate(2.2, 2.55, 0.5),
  ]);
}

/** The shelter's glass: the back and one end. */
function shelterGlassGeometry() {
  return shape([
    new THREE.BoxGeometry(3.12, 2.1, 0.03).translate(0, 1.25, -0.6),
    new THREE.BoxGeometry(0.03, 2.1, 1.1).translate(-1.6, 1.25, -0.03),
  ]);
}

/** A football goal (7.32 Ã— 2.44 m) standing on the goal line, the net sloping back (âˆ’Z). */
function goalGeometry() {
  return shape([
    new THREE.CylinderGeometry(0.06, 0.06, 2.44, 6).translate(-3.66, 1.22, 0),
    new THREE.CylinderGeometry(0.06, 0.06, 2.44, 6).translate(3.66, 1.22, 0),
    new THREE.CylinderGeometry(0.06, 0.06, 7.44, 6).rotateZ(Math.PI / 2).translate(0, 2.44, 0),
    new THREE.CylinderGeometry(0.03, 0.03, 2.6, 4).rotateX(0.95).translate(-3.66, 1.25, -0.95),
    new THREE.CylinderGeometry(0.03, 0.03, 2.6, 4).rotateX(0.95).translate(3.66, 1.25, -0.95),
    new THREE.CylinderGeometry(0.03, 0.03, 7.32, 4).rotateZ(Math.PI / 2).translate(0, 0.03, -1.9),
  ]);
}

function applyLampShape(mesh: THREE.InstancedMesh, shape: THREE.BufferGeometry) {
  const geometry = mesh.geometry;
  for (const name of ['position', 'normal', 'aLamp']) geometry.setAttribute(name, shape.getAttribute(name));
  geometry.setIndex(shape.getIndex());
  if (!shape.boundingSphere) shape.computeBoundingSphere();
  geometry.boundingSphere = shape.boundingSphere!.clone();
  groundBounds(mesh);
}

/** Include the shader's terrain lift without making every small batch 400 m larger. */
function groundBounds(mesh: THREE.InstancedMesh) {
  mesh.computeBoundingSphere();
  const ground = mesh.geometry.getAttribute('iGround');
  let low = 0, high = 0;
  if (ground) for (let i = 0; i < ground.count; i++) {
    const y = ground.getX(i);
    low = Math.min(low, y); high = Math.max(high, y);
  }
  if (mesh.boundingSphere) {
    mesh.boundingSphere.center.y += (low + high) / 2;
    mesh.boundingSphere.radius += (high - low) / 2 + 2; // wind/foliage motion
  }
}

/** A lamp's cone of light, in the lamp's own meters: from the head down to the street. */
function beamGeometry() {
  const [x, y] = LAMP_HEAD;
  const cone = new THREE.ConeGeometry(4.2, y, 20, 1, true).translate(x, y / 2, 0);
  const position = cone.getAttribute('position');
  const glow = new Float32Array(position.count);
  for (let i = 0; i < position.count; i++) glow[i] = Math.max(0, position.getY(i) / y); // 1 at the head, 0 on the ground
  cone.setAttribute('aGlow', new THREE.BufferAttribute(glow, 1));
  cone.deleteAttribute('uv');
  cone.deleteAttribute('normal');
  return cone;
}

/**
 * Additive, depth-tested, no depth writes; lit only at night, and not for the neon fins
 * (the batches are not drawn at all then: see setBeams). Far cones fade out.
 */
function beamMaterial(uniforms: BaseUniforms) {
  const fade = PROP_FADE.lampBeam!;
  return new THREE.ShaderMaterial({
    uniforms: { uExag: uniforms.uExag, uLampOn: uniforms.uLampOn, uLampColor: uniforms.uLampColor, uLampOmni: uniforms.uLampOmni, uCameraPos: uniforms.uCameraPos, uFade: { value: new THREE.Vector2(...fade) } },
    vertexShader: /* glsl */ `
      uniform float uExag;
      uniform vec3 uCameraPos;
      uniform vec2 uFade;
      attribute float iGround;
      attribute float aGlow;
      varying float vGlow;
      void main() {
        vec4 at = modelMatrix * vec4(instanceMatrix[3].xyz, 1.0);
        float keep = 1.0 - smoothstep(uFade.x, uFade.y, distance(at.xyz + vec3(0.0, iGround * uExag, 0.0), uCameraPos));
        if (keep <= 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
        vGlow = aGlow * sqrt(keep);
        vec4 world = modelMatrix * instanceMatrix * vec4(position, 1.0);
        world.y += iGround * uExag;
        gl_Position = projectionMatrix * viewMatrix * world;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uLampOn;
      uniform vec3 uLampColor;
      uniform float uLampOmni;
      varying float vGlow;
      void main() {
        float a = vGlow * vGlow * uLampOn * (1.0 - uLampOmni) * 0.22;
        if (a < 0.002) discard;
        // tuned as canvas colour: to linear light, then out as the scene writes
        gl_FragColor = linearToOutputTexel(sRGBTransferEOTF(vec4(uLampColor * a, 1.0)));
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
}

export class VegetationRenderer {
  private geometries: Record<Kind, THREE.BufferGeometry>;
  private materials: Record<Kind, THREE.Material>;
  private flora: THREE.BufferGeometry[];
  private floraClose: ReturnType<typeof createCloseTreeModels>;
  private floraFar: THREE.BufferGeometry[];
  /** a tree's plainest stand-in, past FLORA_DISTANT */
  private floraDistant: THREE.BufferGeometry[];
  private floraMat: THREE.ShaderMaterial;
  /** shrubs, grass, succulents and hedges: the same, each shrinking away before its batch is hidden */
  private floraSmallMat: THREE.ShaderMaterial;
  /** metres from the camera over which a small plant shrinks to nothing (see setFloraScale) */
  private readonly smallFade = { value: new THREE.Vector2(FLORA_SMALL_HIDE * FLORA_SMALL_SHRINK, FLORA_SMALL_HIDE * 0.96) };
  /** Multiplies existing LOD and prop-fade distances. 1 keeps Medium. */
  private lodScale = 1;
  private floraScale = 1;
  private readonly fades: { uniform: THREE.Vector2; from: number; to: number; clutter: boolean }[] = [];
  /** 0 on the ground, 1 high in the air (WorldTiles.updateFloraDetail) */
  private aloft = 0;
  /** all the trees in one draw, all the small plants in another (none: batch by batch, see plantForests) */
  forests: Forest[] = [];
  private readonly forestUniforms = [forestUniforms(), forestUniforms()];

  /**
   * Draw the plants of every tile together from now on (forest.ts): the browser must have
   * WEBGL_multi_draw. Without it each batch is drawn by itself, at the level floraDetail gives it.
   */
  plantForests() {
    if (this.forests.length) return this.forests;
    const shapes = (small: boolean) => FLORA_MODELS.map((_, i) => (SMALL.has(i) !== small ? []
      : small ? [undefined, this.flora[i], this.floraFar[i]] : [this.floraClose[i], this.flora[i], this.floraFar[i], this.floraDistant[i]]));
    const [trees, undergrowth] = this.forestUniforms;
    const treeMat = floraLit(this.uniforms, undefined, trees), smallMat = floraLit(this.uniforms, this.smallFade, undergrowth);
    treeMat.side = smallMat.side = this.floraMat.side;
    return this.forests = [new Forest(shapes(false), treeMat, trees), new Forest(shapes(true), smallMat, undergrowth, this.smallFade)];
  }

  /** Hand a tile's batch of plants to the forest; false when it is to be drawn by itself. */
  plant(mesh: THREE.InstancedMesh, group: THREE.Object3D, owner: { fade: number }) {
    const kind = mesh.userData.floraIndex as number | undefined;
    if (!this.forests.length || kind === undefined) return false;
    return this.forests[SMALL.has(kind) ? 1 : 0].plant(mesh, kind, group, owner);
  }

  /** A tile is taken out: its plants with it, at once. */
  clearPlants(group: THREE.Object3D) {
    for (const forest of this.forests) forest.clearTile(group);
  }

  /**
   * Where the plants are seen from, every frame: each takes its own level of detail by it.
   * `above`: the camera's height over the ground (m), `scale` as in floraDetail.
   */
  aimForests(eye: THREE.Vector3, above: number, scale: number) {
    if (!this.forests.length) return;
    const [trees, undergrowth] = this.forestUniforms, lod = this.lodScale || 1;
    for (const { uViewer } of this.forestUniforms) uViewer.value.set(eye.x, eye.z, above, scale);
    trees.uToNormal.value.set(...TREE_NORMAL).multiplyScalar(lod);
    trees.uToFar.value.set(...TREE_FAR).multiplyScalar(lod);
    trees.uToDistant.value.set(...TREE_DISTANT).multiplyScalar(lod);
    trees.uAloft.value = lod > 1 ? 0 : TREE_DISTANT[1] * lod * THREE.MathUtils.smoothstep(above, ALOFT[0], ALOFT[1]);
    undergrowth.uToFar.value.set(...SMALL_PLAIN).multiplyScalar(lod);
  }

  /**
   * How much sooner the plants lose detail (WorldTiles: flying, every distance counts for more):
   * the small ones shrink away before their batches are hidden at that scale.
   */
  setFloraScale(scale: number) {
    this.floraScale = scale;
    const hide = FLORA_SMALL_HIDE * (this.lodScale || 1) / Math.max(0.75, scale);
    this.smallFade.value.set(hide * FLORA_SMALL_SHRINK, hide * 0.96);
  }

  /** Draw the same plants and props further, with the existing close and far shapes. */
  setLodScale(scale: number) {
    this.lodScale = Number.isFinite(scale) && scale > 0 ? scale : 1;
    this.setFloraScale(this.floraScale);
    this.placeFades();
  }

  /** How high the camera flies (0..1), every frame: the clutter below shrinks away sooner by it. */
  setAloft(aloft: number) {
    if (aloft === this.aloft) return;
    this.aloft = aloft;
    this.placeFades();
  }

  /** what a kind's fade distances are multiplied by now */
  private fadeScale(clutter: boolean) {
    return (this.lodScale || 1) * (clutter ? 1 - (1 - ALOFT_FADE) * (this.aloft || 0) : 1);
  }
  private placeFades() {
    for (const { uniform, from, to, clutter } of this.fades ?? []) uniform.set(from, to).multiplyScalar(this.fadeScale(clutter));
  }
  /** the soft cone of light under every classic lamp head, shown at night */
  private beam: THREE.BufferGeometry;
  private beamMat: THREE.ShaderMaterial;
  private lampShapes = new Map<SkinId, THREE.BufferGeometry>();
  private lampMeshes = new Set<THREE.InstancedMesh>();
  private beamsLit = false;
  private skinBit = 1;
  private readonly ventMap = ventTexture();

  private readonly uniforms: BaseUniforms;

  constructor(uniforms: BaseUniforms) {
    this.uniforms = uniforms;
    const lamp = lampGeometry('original');
    this.lampShapes.set('original', lamp);
    const paint = STREET_PAINT.original;
    this.geometries = {
      ...createFenceModels(),
      // same shapes as the old detailed layer's roof props
      chimney: pieces.chimney,
      vent: pieces.vent,
      antenna: antennaGeometry(), dish: dishGeometry(), ac: acGeometry(),
      bin: binGeometry(), dumpster: dumpsterGeometry(),
      lamp,
      railMast: railMastGeometry(),
      fountain: fountainGeometry(), fountainWater: fountainWaterGeometry(), shelter: shelterGeometry(), shelterGlass: shelterGlassGeometry(), goal: goalGeometry(),
    };
    // surfaces from the building atlases (one texture read set near the camera, none far off)
    const lambert = (color: string | number, kind?: Kind, surface?: PropSurface) => simpleLit(color, uniforms, { fade: kind && PROP_FADE[kind], surface });
    const metal = (tile: number, strength: number): PropSurface => ({ m: ATLAS.metal, tile, strength });
    // fences, painted per instance: ironwork with a little shine.
    // One material for the shapes that share a fade.
    const fenceMats = new Map<string, THREE.Material>();
    const fenceMat = (id: FencePart) => {
      const key = String(PROP_FADE[id]);
      const made = fenceMats.get(key) ?? simpleLit(0xffffff, uniforms, { shiny: true, fade: PROP_FADE[id], surface: metal(1.5, 0.35) });
      fenceMats.set(key, made);
      return made;
    };
    this.materials = {
      ...fenceParts(fenceMat),
      // roof clutter: brick chimneys, ribbed vents, panelled air conditioners and dishes
      chimney: lambert(0xffffff, 'chimney', { m: ATLAS.brick, strength: 0.85 }),
      vent: simpleLit(0xffffff, uniforms, { fade: PROP_FADE.vent, map: this.ventMap }),
      antenna: lambert(0xffffff, 'antenna'), dish: lambert(0xffffff, 'dish', metal(1.5, 0.4)),
      ac: simpleLit(0xffffff, uniforms, { fade: PROP_FADE.ac, map: this.ventMap }),
      bin: lambert(paint.bin, 'bin', metal(1.0, 0.6)), dumpster: lambert('#4d6b52', 'dumpster', { m: ATLAS.corrugated, tile: 1.4, strength: 0.8 }),
      lamp: simpleLit(0xffffff, uniforms, { shiny: true, glow: true, fade: PROP_FADE.lamp, surface: metal(3, 0.45) }),
      railMast: lambert(paint.railMast, 'railMast', metal(3, 0.45)),
      // pale stone, dark bronze (cast, mottled)

      fountain: lambert('#cfc6b6', undefined, { m: ATLAS.stone, strength: 0.9 }), fountainWater: simpleLit('#4f8fa8', uniforms, { shiny: true }),
      shelter: simpleLit(paint.shelter, uniforms, { shiny: true, fade: PROP_FADE.shelter, surface: metal(2.5, 0.5) }), shelterGlass: simpleLit('#a9c4d2', uniforms, { shiny: true, fade: PROP_FADE.shelterGlass }),
      goal: lambert('#f2f2ee'),
    };
    (this.materials.lamp as THREE.ShaderMaterial).uniforms.uFadePivot.value.set(...LAMP_HEAD);
    // statues: pale stone under dark bronze (cast, mottled)
    // (each monument's own stone and metal come per instance: tiles/monuments)
    this.statueStone = simpleLit(0xffffff, uniforms, { fade: PLINTH_FADE, surface: { m: ATLAS.stone, strength: 0.9 } });
    this.statueBronze = simpleLit(0xffffff, uniforms, { shiny: true, fade: STATUE_FADE, surface: { m: ATLAS.plaster, tile: 0.8, strength: 0.6 } });
    this.statueShapes = MONUMENTS.map(statueStandIn);
    this.flora = createFloraModels();
    this.floraFar = createFarFloraModels(this.flora);
    this.floraDistant = createFarFloraModels(this.flora, false);
    this.floraClose = createCloseTreeModels();
    for (let i = 0; i < this.flora.length; i++) {
      const close = this.floraClose[i]?.boundingSphere;
      if (close) this.flora[i].boundingSphere?.union(close);
    }
    this.floraMat = floraLit(uniforms);
    this.floraSmallMat = floraLit(uniforms, this.smallFade);
    this.beam = beamGeometry();
    this.beamMat = beamMaterial(uniforms);
    this.collectFades();
  }

  private collectFades() {
    const seen = new Set<THREE.Material>();
    const take = (kind: string, material: THREE.Material | undefined) => {
      if (!material || seen.has(material)) return;
      seen.add(material);
      const fade = (material as THREE.ShaderMaterial).uniforms?.uFade?.value as THREE.Vector2 | undefined;
      if (fade) this.fades.push({ uniform: fade, from: fade.x, to: fade.y, clutter: !KEEPS_ALOFT.test(kind) });
    };
    for (const [kind, material] of Object.entries(this.materials)) take(kind, material);
    take('statue', this.statueBronze);
    take('statueBase', this.statueStone);
    take('lampBeam', this.beamMat);
  }

  /** Chimneys and vents of a tile (colours per instance). */
  buildAccents(accents: Partial<AccentData>, metersScale = 1) {
    const out: THREE.InstancedMesh[] = [];
    for (const kind of ['chimney', 'vent', 'antenna', 'dish', 'ac'] as const) {
      const set = accents[kind];
      if (!set?.count) continue;
      if (set.count < 96 && !set.skinMask) {
        out.push(...this.instanced(kind, this.geometries[kind], this.materials[kind], set));
        continue;
      }
      // Roof props are static. Only submit batches that can reach the shader's
      // fade radius. Keep interactive street props in their original slot order.
      const groups = Array.from(instanceGroups(set, metersScale, 256, set.skinMask),
        ({ data, bounds, mask }) => ({ data, bounds, mask, slot: -1 }));
      const [mesh] = this.instanced(kind, this.geometries[kind], this.materials[kind], {
        count: set.count, matrices: set.matrices.slice(), colors: set.colors?.slice(), ground: set.ground.slice(),
      });
      roofGroups.set(mesh, groups);
      // The first upload must follow the same group order as later skin swaps.
      selectRoofGroups(mesh, groups, Infinity, this.skinBit ?? 1);
      out.push(mesh);
    }
    return out;
  }

  /** Meshes for one tile, ready to add to the tile group. Flora meshes are named `flora<shape index>`. */
  build(data: VegetationData): THREE.InstancedMesh[] {
    return [...this.buildSteps(data, 1)].flat();
  }

  /**
   * `part`: 'far' is what is drawn at any distance (trees, fountains, goals, the statues'
   * stone bases), 'near' what is never drawn far off: the small plants (not past
   * FLORA_SMALL_HIDE) and every kind that fades out (PROP_FADE). A tile far from the car gets
   * only its 'far' part until the car comes near (WorldTiles: NEAR_DETAIL_M).
   */
  *buildSteps(data: VegetationData, metersScale: number, part: 'all' | 'far' | 'near' = 'all'): Generator<THREE.InstancedMesh[]> {
    const want = (near: boolean) => part === 'all' || (part === 'near') === near;
    const out: THREE.InstancedMesh[] = [];
    // The plants go up cell by cell, every kind standing in a cell at once. Kind by kind (a batch
    // a step) a wood came up as one species over the whole tile, then the next among them: from
    // a plane, groves kept appearing inside a wood already there, and a wooded tile took hundreds
    // of steps. Sorting them into cells is spread over a few steps (nothing shown yet).
    const cells = new Map<string, THREE.InstancedMesh[]>();
    let sorted = 0;
    for (let i = 0; i < data.flora.length; i++) {
      if (!want(SMALL.has(i))) continue;
      const material = SMALL.has(i) ? this.floraSmallMat : this.floraMat;
      for (const group of instanceGroups(data.flora[i], metersScale)) {
        const meshes = this.instanced(`flora${i}`, this.flora[i], material, group.data);
        for (const mesh of meshes) {
          mesh.userData.floraIndex = i;
          mesh.userData.floraExtent = floraExtent(mesh.geometry);
          mesh.userData.instanceSlots = group.slots;
          mesh.userData.lodBounds = group.bounds;
        }
        const cell = cells.get(group.cell);
        if (cell) cell.push(...meshes); else cells.set(group.cell, meshes);
        if (++sorted % FLORA_SORT_STEP === 0) yield [];
      }
    }
    for (const meshes of cells.values()) yield meshes;
    for (const [kind, set] of [...FENCE_PARTS.map((id, i) => [id, data.fence[i]]), ['lamp', data.lamps],
      ['fountain', data.fountains], ['fountainWater', data.fountainWater], ['shelter', data.shelters], ['shelterGlass', data.shelterGlass], ['goal', data.goals],
      ['bin', data.bins], ['dumpster', data.dumpsters], ['railMast', data.railMasts]] as [Kind, InstanceSet | undefined][]) {
      if (set && want(!!PROP_FADE[kind])) yield this.instanced(kind, this.geometries[kind], this.materials[kind], set);
    }
    // the statues: the stone base and the bronze of each model that stands in this tile
    for (let i = 0; i < MONUMENTS.length; i++) {
      const shapes = this.statueShapes[i];
      const base = data.statueBases?.[i], figure = data.statues?.[i];
      if (base?.count && want(false)) out.push(...this.statueMeshes(`statueBase${i}`, shapes.base, this.statueStone, base, i, 'base'));
      if (figure?.count && want(true)) out.push(...this.statueMeshes(`statue${i}`, shapes.figure, this.statueBronze, figure, i, 'figure'));
    }
    // every lamp's cone of light, on its own copy of the matrices: a lamp knocked down puts it out
    if (want(true)) out.push(...this.instanced('lampBeam', this.beam, this.beamMat, { ...data.lamps, matrices: data.lamps.matrices.slice() }).map((mesh) => { mesh.renderOrder = 6; return mesh; }));
    yield out;
  }

  /**
   * Swap a batch's shape attributes while keeping its instances and draw call. `ground` is
   * the camera's distance to the batch across the ground, `above` its height (m), `scale`
   * how much sooner the small plants and the close trees lose detail (flying). A tree counts
   * the height for less and the flying not at all:
   * from a plane every tree is a few hundred metres off, and by the true distance the wood
   * ahead and under it was all stand-ins, the switch to the full trees coming in just under
   * the nose. The small plants still count it whole (knee-high, nobody sees them from up there).
   */
  floraDetail(mesh: THREE.InstancedMesh, ground: number, above: number, scale: number) {
    const index = mesh.userData.floraIndex as number;
    const small = SMALL.has(index);
    // (the close shapes, five times the triangles, only by the true distance)
    const truly = Math.hypot(ground, above) * scale;
    const distance = small ? truly : Math.hypot(ground, above * FLORA_HEIGHT_WEIGHT);
    const close = this.floraClose[index];
    const was = mesh.userData.floraLevel ?? 'normal';
    const lod = this.lodScale || 1;
    const closeRange = (was === 'close' ? FLORA_CLOSE_EXIT : FLORA_CLOSE) * lod;
    // (a batch swapped to its stand-ins comes back a little nearer: no flicker on the line)
    const farRange = (small ? FLORA_SMALL_FAR : was === 'far' ? FLORA_FAR : FLORA_FAR_EXIT) * lod;
    const distantRange = (was === 'distant' ? FLORA_DISTANT : FLORA_DISTANT_EXIT) * lod;
    const hide = FLORA_SMALL_HIDE * lod;
    const level = close && truly < closeRange ? 'close' : distance < farRange ? 'normal'
      : small ? (distance >= hide ? 'hidden' : 'far') : distance < distantRange ? 'far' : 'distant';
    if (level === was) return;
    mesh.userData.floraLevel = level;
    mesh.visible = level !== 'hidden';
    if (level === 'hidden' && was === 'far' || level === 'far' && was === 'hidden') return;
    const shape = level === 'close' && close ? close : level === 'normal' ? this.flora[index]
      : level === 'distant' ? this.floraDistant[index] : this.floraFar[index];
    for (const name of ['position', 'normal', 'aPart', 'aCenter', 'aJoin']) mesh.geometry.setAttribute(name, shape.getAttribute(name));
    mesh.geometry.setIndex(shape.getIndex());
    mesh.userData.floraExtent = floraExtent(shape);
  }

  /** Keep live instance slots, lighting switches and fallen transforms across a skin change. */
  setStreetSkin(id: SkinId) {
    this.skinBit = 1 << roofSkin(SKINS.indexOf(id));
    let shape = this.lampShapes.get(id);
    if (!shape) {
      shape = lampGeometry(id);
      this.lampShapes.set(id, shape);
    }
    if (this.geometries.lamp === shape) return;
    this.geometries.lamp = shape;
    for (const mesh of this.lampMeshes) applyLampShape(mesh, shape);
    for (const kind of ['bin', 'shelter', 'railMast'] as const) {
      (this.materials[kind] as THREE.ShaderMaterial).uniforms.uColor.value.set(STREET_PAINT[id][kind]);
    }
  }

  /** Lamp cones are drawn only while lit (night, classic heads); off, every one was a wasted cone of discarded pixels. */
  setBeams(on: boolean) {
    this.beamsLit = on;
  }

  get beamsShown() { return this.beamsLit; }

  /**
   * One tile's props by the camera's distance to the tile (m, its nearest point): a kind
   * whose fade (PROP_FADE) is over before the tile begins is not drawn at all, the lamp
   * cones only while lit. The shader shrinks the rest one by one.
   */
  /**
   * `nearest`, when given: how far (m) the camera is from the nearest instance of a batch. The
   * statues go by it rather than by the tile: the bronze shrinks to nothing by
   * STATUE_FADE[1] in the shader, but a tile within reach drew every vertex of every figure in
   * it (from a plane, half the frame's triangles for statues no bigger than a dot).
   */
  propDetail(props: Map<string, THREE.InstancedMesh[]>, distance: number, nearest?: (mesh: THREE.InstancedMesh, bounds?: number[]) => number) {
    for (const [name, meshes] of props) {
      const fade = PROP_FADE[name];
      if (!fade) continue;
      const far = fade[1] * this.fadeScale(!KEEPS_ALOFT.test(name));
      const show = distance < far && (name !== 'lampBeam' || this.beamsLit);
      const figure = nearest && (fade === STATUE_FADE || fade === PLINTH_FADE);
      for (const mesh of meshes) {
        const groups = roofGroups.get(mesh);
        if (show && groups) selectRoofGroups(mesh, groups, far + 20, this.skinBit ?? 1, nearest);
        const shown = show && (!figure || nearest!(mesh) < far + 20) && (!groups || mesh.count > 0);
        if (mesh.visible !== shown) mesh.visible = shown;
      }
    }
  }

  /** pale stone and dark bronze, shared by every statue */
  private statueStone!: THREE.Material;
  private statueBronze!: THREE.Material;
  /** per model (MONUMENTS): a stand-in block until its file is in, then the sculpture cut in two */
  private statueShapes: { base: THREE.BufferGeometry; figure: THREE.BufferGeometry }[] = [];
  /** the statues standing in the loaded tiles: they take their model's shape when it arrives */
  private statueLive = new Set<THREE.InstancedMesh>();
  private statueRequests = new Set<number>();
  private disposed = false;

  private statueMeshes(name: string, shape: THREE.BufferGeometry, material: THREE.Material, set: InstanceSet, model: number, part: 'base' | 'figure') {
    this.loadStatue(model);
    const meshes = this.instanced(name, shape, material, set);
    for (const mesh of meshes) {
      mesh.userData.statue = { model, part };
      this.statueLive.add(mesh);
    }
    return meshes;
  }

  /** A tile with this monument is being installed. Base and figure share a single request. */
  private loadStatue(i: number) {
    if (typeof document === 'undefined' || this.disposed || this.statueRequests.has(i)) return;
    this.statueRequests.add(i);
    const m = MONUMENTS[i];
    modelLoader().loadAsync(asset(`/models/monuments/${m.file}`)).then((gltf) => {
      if (this.disposed) return;
      // The figure's origin is the hinge. Each instance already has the plinth offset.
      const base = gltf.scene.getObjectByName('base'), figure = gltf.scene.getObjectByName('figure');
      if (!(base instanceof THREE.Mesh) || !(figure instanceof THREE.Mesh)) throw Error('Expected base and figure');
      const cut = { base: base.geometry as THREE.BufferGeometry, figure: figure.geometry as THREE.BufferGeometry };
      const old = this.statueShapes[i];
      this.statueShapes[i] = cut;
      for (const live of this.statueLive) {
        const tag = live.userData.statue as { model: number; part: 'base' | 'figure' };
        if (tag.model !== i) continue;
        const shape = cut[tag.part];
        live.geometry.setAttribute('position', shape.getAttribute('position'));
        live.geometry.setAttribute('normal', shape.getAttribute('normal'));
        live.geometry.setIndex(shape.getIndex());
        live.geometry.boundingSphere = shape.boundingSphere!.clone();
        live.boundingSphere = null;
        groundBounds(live);
      }
      old.base.dispose(); old.figure.dispose();
    }).catch(error => {
      this.statueRequests.delete(i);
      console.warn(`[world] statue ${m.file} failed`, error);
    });
  }

  private instanced(name: string, base: THREE.BufferGeometry, material: THREE.Material, set: InstanceSet): THREE.InstancedMesh[] {
    if (!set.count) return [];
    const floraId = name.startsWith('flora') ? Number(name.slice(5)) : -1;
    const spare = Number.isInteger(floraId) && FLORA_MODELS[floraId]?.startsWith('tree') ? 12 : 0;
    const total = set.count + spare;
    const pad = (src: Float32Array | undefined, stride: number) => {
      if (!src) return undefined;
      if (!spare) return src;
      const out = new Float32Array(total * stride);
      out.set(src);
      return out;
    };
    const matrices = pad(set.matrices, 16)!;
    const ground = pad(set.ground, 1)!;
    if (spare) for (let i = set.count; i < total; i++) matrices[i * 16 + 15] = 1;
    const geometry = new THREE.BufferGeometry();
    for (const attr of Object.keys(base.attributes)) geometry.setAttribute(attr, base.getAttribute(attr));
    geometry.setIndex(base.getIndex());
    geometry.boundingSphere = base.boundingSphere?.clone() ?? null;
    geometry.setAttribute('iGround', new THREE.InstancedBufferAttribute(ground, 1));
    if (set.bark) geometry.setAttribute('iBark', new THREE.InstancedBufferAttribute(pad(set.bark, 3)!, 3));
    if (set.traits) geometry.setAttribute('iTraits', new THREE.InstancedBufferAttribute(pad(set.traits, 4)!, 4));
    if (name.startsWith('flora')) {
      geometry.setAttribute('iChar', new THREE.InstancedBufferAttribute(new Float32Array(total), 1).setUsage(THREE.DynamicDrawUsage));
      geometry.setAttribute('iBreak', new THREE.InstancedBufferAttribute(new Float32Array(total), 1).setUsage(THREE.DynamicDrawUsage));
    }
    // The worker already supplied the matrices. Avoid allocating and filling a second set of identities.
    const mesh = new THREE.InstancedMesh(geometry, material, 0);
    mesh.name = name; // gunfire and cars find a tree or lamp by its mesh name
    mesh.instanceMatrix = new THREE.InstancedBufferAttribute(matrices, 16);
    if (set.colors && set.colors.length) mesh.instanceColor = new THREE.InstancedBufferAttribute(pad(set.colors, 3)!, 3);
    mesh.count = set.count;
    if (spare) mesh.userData.crownFree = Array.from({ length: spare }, (_, n) => set.count + n);
    mesh.matrixAutoUpdate = false;
    groundBounds(mesh);
    if (name === 'lamp') {
      this.lampMeshes.add(mesh);
      // lit or knocked down, per lamp (WorldTiles.lampOut)
      geometry.setAttribute('iOn', new THREE.InstancedBufferAttribute(new Float32Array(set.count).fill(1), 1));
    }
    return [mesh];
  }

  /** Free a tile's meshes but keep the shared shapes. */
  release(meshes: THREE.InstancedMesh[]) {
    for (const mesh of meshes) this.releaseMesh(mesh);
  }

  releaseMesh(mesh: THREE.InstancedMesh) {
    this.lampMeshes.delete(mesh);
    this.statueLive.delete(mesh);
    for (const forest of this.forests ?? []) forest.pull(mesh);
    const geometry = mesh.geometry;
    // shared shape attributes stay; the per-tile instance attributes go with the geometry
    for (const name of Object.keys(geometry.attributes)) if (!(geometry.getAttribute(name) instanceof THREE.InstancedBufferAttribute)) geometry.deleteAttribute(name);
    geometry.setIndex(null);
    geometry.dispose();
    mesh.dispose();
  }

  setSide(side: THREE.Side) {
    for (const m of Object.values(this.materials)) m.side = side;
    this.floraMat.side = side;
    this.floraSmallMat.side = side;
    for (const forest of this.forests) (forest.material as THREE.Material).side = side;
    this.statueStone.side = side;
    this.statueBronze.side = side;
  }

  dispose() {
    for (const shape of this.lampShapes.values()) shape.dispose();
    this.lampShapes.clear();
    for (const [kind, g] of Object.entries(this.geometries)) {
      if (kind === 'lamp') continue;
      g.dispose();
    }
    for (const g of this.flora) g.dispose();
    for (const g of this.floraClose) g?.dispose();
    for (const g of [...this.floraFar, ...this.floraDistant]) g.dispose();
    for (const m of new Set(Object.values(this.materials))) m.dispose();
    this.ventMap.dispose();
    this.floraMat.dispose();
    this.floraSmallMat.dispose();
    for (const forest of this.forests) { (forest.material as THREE.Material).dispose(); forest.dispose(); }
    this.disposed = true;
    for (const s of this.statueShapes) { s.base.dispose(); s.figure.dispose(); }
    this.statueStone.dispose(); this.statueBronze.dispose();
    this.statueLive.clear();
    this.beam.dispose();
    this.beamMat.dispose();
    this.lampMeshes.clear();
  }
}
