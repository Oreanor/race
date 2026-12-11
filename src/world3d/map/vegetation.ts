import * as THREE from 'three';
import type { InstanceSet, VegetationData } from '../tiles/vegetationTile.ts';
import type { BaseUniforms } from './materials.ts';
import { floraLit, simpleLit, type PropSurface } from './simpleLit.ts';
import { ATLAS } from './buildingAtlas.ts';
import { createPieceGeometries } from '@/game/buildings/BuildingGeometry';
import { createCloseTreeModels, createFarFloraModels, createFloraModels } from './floraModels.ts';
import { FLORA_MODELS } from '../tiles/flora.ts';
import { RAIL_CATENARY_HEIGHT, RAIL_CONTACT_HEIGHT, RAIL_MAST_HEIGHT, RAIL_MAST_OFFSET } from '../tiles/roadStyle.ts';
import { instanceGroups } from './instanceGroups.ts';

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
/** batches sorted into their cells in one upload step, before any is shown (see buildSteps) */
const FLORA_SORT_STEP = 12;
const SMALL = new Set(FLORA_MODELS.map((id, i) => (/^(bush|grass|succulent|hedge)/.test(id) ? i : -1)).filter((i) => i >= 0));
import { mergeGeometries, mergeVertices, toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { asset } from '@/config/basePath';
import { MONUMENTS, monumentBaseTop, type Monument } from '../tiles/monuments.ts';
import { FENCE_PARTS, type FencePart } from '../tiles/fenceStyle.ts';
import { createFenceModels } from './fenceModels.ts';

/** where the bronze of a statue shrinks away (m from the camera) */
const STATUE_FADE = [380, 560] as const;

/** One of something for every fence shape. */
function fenceParts<T>(make: (id: FencePart) => T) {
  return Object.fromEntries(FENCE_PARTS.map((id) => [id, make(id)])) as Record<FencePart, T>;
}

/**
 * Small street and roof props shrink away between these distances (m from the camera):
 * by then they are a few pixels (an antenna's bars, a bollard), and there were thousands
 * of them a tile, drawn out to the fog â€” about as many triangles as all the roads. Past
 * the far end a tile's whole batch of that kind is left out.
 */
export const PROP_FADE: Partial<Record<string, readonly [number, number]>> = {
  ac: [150, 230], bollard: [150, 230], bin: [150, 230], vent: [180, 260],
  dish: [200, 300], antenna: [220, 320], dumpster: [220, 320],
  // fences: the panels' bars and boards are under a pixel long before the old plain rails went
  // (380 m), and there is more to a panel now; slim posts go with them, stone piers show longer
  ...fenceParts((id): readonly [number, number] => (id === 'fencePier' ? [260, 380] : id.startsWith('fencePost') ? [190, 280] : [170, 260])),
  chimney: [300, 420], shelter: [400, 550], shelterGlass: [400, 550],
  // tall: the lamps shrink into their heads, so a row of lit heads at night does not sink
  lamp: [650, 900], lampBeam: [350, 500], railMast: [650, 900],
  // the bronze of a statue (its pedestal stays to the fog, a few boxes): a sculpture is tens
  // of thousands of triangles and ten pixels tall by then — from a plane over a city they
  // were a third of every triangle drawn
  ...Object.fromEntries(MONUMENTS.map((_, i) => [`statue${i}`, STATUE_FADE])),
};
/** classic lamp head: where a far lamp shrinks to (lamp metres) */
const LAMP_HEAD = [1.42, 6.86, 0] as const;
/** the glass post's middle */
const NEON_MIDDLE = [0, 1.6, 0] as const;

const pieces = createPieceGeometries();

// Draws the per-tile vegetation planned in the worker: one InstancedMesh per
// tree / shrub shape per tile (all in one material), plus fences, lamps and
// roof props. Ground height and fog in the shader.

type Kind = FencePart | 'chimney' | 'vent' | 'antenna' | 'dish' | 'ac' | 'lamp'
  | 'fountain' | 'fountainWater' | 'shelter' | 'shelterGlass' | 'goal' | 'bin' | 'dumpster' | 'bollard' | 'railMast';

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

/** A kerb bollard: a short post with a cap. */
function bollardGeometry() {
  return shape([
    new THREE.CylinderGeometry(0.09, 0.1, 0.85, 8).translate(0, 0.425, 0),
    new THREE.CylinderGeometry(0.11, 0.11, 0.07, 8).translate(0, 0.87, 0),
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

/** An air conditioner box hung on a wall (its back against the wall at z = âˆ’0.2). */
function acGeometry() {
  return shape([
    new THREE.BoxGeometry(0.85, 0.58, 0.32).translate(0, 0, -0.04),
    new THREE.BoxGeometry(0.06, 0.06, 0.3).translate(-0.3, -0.31, -0.05),
    new THREE.BoxGeometry(0.06, 0.06, 0.3).translate(0.3, -0.31, -0.05),
  ]);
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

/**
 * A sculpted statue cut for the game: stood on the ground at its height, turned to face +Z,
 * its base centred on the spot; the base (every triangle under its top) and the bronze apart,
 * the bronze with its foot at the origin (it stands on the base's top, and tips from there).
 */
function cutStatue(source: THREE.BufferGeometry, m: Monument) {
  const whole = source.index ? source.toNonIndexed() : source.clone();
  for (const name of Object.keys(whole.attributes)) if (name !== 'position') whole.deleteAttribute(name);
  whole.computeBoundingBox();
  const box = whole.boundingBox!;
  const k = m.height / (box.max.y - box.min.y);
  whole.translate(0, -box.min.y, 0).scale(k, k, k).rotateY(m.yaw).translate(0, m.plinth, 0);
  const position = whole.getAttribute('position');
  const top = monumentBaseTop(m);
  const low: number[] = [], high: number[] = [];
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (let i = 0; i < position.count; i += 3) {
    const under = (position.getY(i) + position.getY(i + 1) + position.getY(i + 2)) / 3 < top;
    for (let v = i; v < i + 3; v++) {
      (under ? low : high).push(position.getX(v), position.getY(v), position.getZ(v));
      if (under) { x0 = Math.min(x0, position.getX(v)); x1 = Math.max(x1, position.getX(v)); z0 = Math.min(z0, position.getZ(v)); z1 = Math.max(z1, position.getZ(v)); }
    }
  }
  const cx = Number.isFinite(x0) ? (x0 + x1) / 2 : 0, cz = Number.isFinite(z0) ? (z0 + z1) / 2 : 0;
  // the pedestal under it: a foot, a shaft a little in from the sculpture's own step, a cornice
  // the base's top closed under the bronze's feet (the sculpture is one skin: with the
  // bronze knocked off, the cut stood open)
  {
    let ax0 = Infinity, ax1 = -Infinity, az0 = Infinity, az1 = -Infinity;
    for (let i = 0; i < low.length; i += 3) {
      if (low[i + 1] < top - 0.12) continue;
      ax0 = Math.min(ax0, low[i]); ax1 = Math.max(ax1, low[i]); az0 = Math.min(az0, low[i + 2]); az1 = Math.max(az1, low[i + 2]);
    }
    if (Number.isFinite(ax0)) {
      const mx = (ax0 + ax1) / 2, mz = (az0 + az1) / 2, rx = (ax1 - ax0) / 2 * 0.93, rz = (az1 - az0) / 2 * 0.93, y = top - 0.012;
      for (let k = 0; k < 16; k++) {
        const a0 = k / 16 * Math.PI * 2, a1 = (k + 1) / 16 * Math.PI * 2;
        low.push(mx, y, mz, mx + Math.sin(a0) * rx, y, mz + Math.cos(a0) * rz, mx + Math.sin(a1) * rx, y, mz + Math.cos(a1) * rz);
      }
    }
  }
  const [hw, hl] = m.half;
  const foot = Math.min(0.3, m.plinth * 0.2), cornice = Math.min(0.16, m.plinth * 0.12);
  for (const block of [
    new THREE.BoxGeometry(hw * 2.2, foot, hl * 2.2).translate(cx, foot / 2, cz),
    new THREE.BoxGeometry(hw * 1.8, m.plinth - foot - cornice, hl * 1.8).translate(cx, (m.plinth - cornice + foot) / 2, cz),
    new THREE.BoxGeometry(hw * 2.06, cornice, hl * 2.06).translate(cx, m.plinth - cornice / 2, cz),
  ]) {
    const flat = block.toNonIndexed();
    low.push(...(flat.getAttribute('position').array as Float32Array));
    flat.dispose(); block.dispose();
  }
  const part = (list: number[], drop: number) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(list, 3));
    g.translate(-cx, -drop, -cz);
    // smooth where the sculptor's surface is smooth, creased at its edges
    const out = mergeVertices(toCreasedNormals(g, Math.PI / 5));
    out.computeBoundingSphere();
    return out;
  };
  return { base: part(low, 0), figure: part(high, top) };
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

/** Mark every vertex: 0 metal post, 1 neon / lamp head (shader glow). */
function withGlow(geometry: THREE.BufferGeometry, glow: number) {
  const n = geometry.getAttribute('position').count;
  geometry.setAttribute('aGlow', new THREE.Float32BufferAttribute(new Float32Array(n).fill(glow), 1));
  return geometry;
}

/** Classic street lamp: pole, arm over the road (+X), warm head. Meters. */
function classicLampGeometry() {
  const pole = withGlow(new THREE.CylinderGeometry(0.07, 0.11, 7, 6).translate(0, 3.5, 0), 0);
  const base = withGlow(new THREE.CylinderGeometry(0.16, 0.18, 0.5, 6).translate(0, 0.25, 0), 0);
  const arm = withGlow(new THREE.BoxGeometry(1.5, 0.07, 0.07).translate(0.72, 6.95, 0), 0);
  const head = withGlow(new THREE.BoxGeometry(0.62, 0.16, 0.3).translate(...LAMP_HEAD), 1);
  const merged = mergeGeometries([pole, base, arm, head].map((g) => g.toNonIndexed()), false)!;
  merged.deleteAttribute('uv');
  return mergeVertices(merged);
}

function railMastGeometry() {
  const arm = RAIL_MAST_OFFSET + 0.3;
  return shape([
    new THREE.BoxGeometry(0.18, RAIL_MAST_HEIGHT, 0.18).translate(0, RAIL_MAST_HEIGHT / 2, 0),
    new THREE.BoxGeometry(arm, RAIL_CATENARY_HEIGHT - RAIL_CONTACT_HEIGHT + 0.1, 0.09)
      .translate(arm / 2, (RAIL_CATENARY_HEIGHT + RAIL_CONTACT_HEIGHT) / 2, 0),
  ]);
}

/**
 * Futuristic lamp: a glass post about 3 m tall, glowing blue all over, on a short
 * steel foot; it lights the street all around (no arm, no head).
 */
function neonLampGeometry() {
  const foot = withGlow(new THREE.CylinderGeometry(0.2, 0.24, 0.18, 6).translate(0, 0.09, 0), 0);
  const glass = withGlow(new THREE.CylinderGeometry(0.13, 0.15, 2.9, 6).translate(0, 0.18 + 1.45, 0), 1);
  const cap = withGlow(new THREE.CylinderGeometry(0.17, 0.13, 0.08, 6).translate(0, 3.12, 0), 0);
  const merged = mergeGeometries([foot, glass, cap].map((g) => g.toNonIndexed()), false)!;
  merged.deleteAttribute('uv');
  return mergeVertices(merged);
}

function applyLampShape(mesh: THREE.InstancedMesh, shape: THREE.BufferGeometry) {
  const geometry = mesh.geometry;
  for (const name of ['position', 'normal', 'aGlow']) {
    const attr = shape.getAttribute(name);
    if (attr) geometry.setAttribute(name, attr);
  }
  geometry.setIndex(shape.getIndex());
  geometry.computeBoundingSphere();
  mesh.boundingSphere = null;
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
  const cone = new THREE.ConeGeometry(4.2, 6.85, 20, 1, true).translate(1.42, 6.86 - 3.425, 0);
  const position = cone.getAttribute('position');
  const glow = new Float32Array(position.count);
  for (let i = 0; i < position.count; i++) glow[i] = Math.max(0, position.getY(i) / 6.86); // 1 at the head, 0 on the ground
  cone.setAttribute('aGlow', new THREE.BufferAttribute(glow, 1));
  cone.deleteAttribute('uv');
  cone.deleteAttribute('normal');
  return cone;
}

/**
 * Additive, depth-tested, no depth writes; lit only at night, and not for the glass posts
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

  /**
   * How much sooner the plants lose detail (WorldTiles: flying, every distance counts for more):
   * the small ones shrink away before their batches are hidden at that scale.
   */
  setFloraScale(scale: number) {
    const hide = FLORA_SMALL_HIDE / Math.max(1, scale);
    this.smallFade.value.set(hide * FLORA_SMALL_SHRINK, hide * 0.96);
  }
  /** the soft cone of light under every classic lamp head, shown at night */
  private beam: THREE.BufferGeometry;
  private beamMat: THREE.ShaderMaterial;
  private classicLamp: THREE.BufferGeometry;
  private neonLamp: THREE.BufferGeometry;
  private lampMeshes = new Set<THREE.InstancedMesh>();
  private futuristic = false;
  private beamsLit = false;

  constructor(uniforms: BaseUniforms) {
    this.classicLamp = classicLampGeometry();
    this.neonLamp = neonLampGeometry();
    this.geometries = {
      ...createFenceModels(),
      // same shapes as the old detailed layer's roof props
      chimney: pieces.chimney,
      vent: pieces.vent,
      antenna: antennaGeometry(), dish: dishGeometry(), ac: acGeometry(),
      bin: binGeometry(), dumpster: dumpsterGeometry(), bollard: bollardGeometry(),
      lamp: this.classicLamp,
      railMast: railMastGeometry(),
      fountain: fountainGeometry(), fountainWater: fountainWaterGeometry(), shelter: shelterGeometry(), shelterGlass: shelterGlassGeometry(), goal: goalGeometry(),
    };
    // surfaces from the building atlases (one texture read set near the camera, none far off)
    const lambert = (color: string | number, kind?: Kind, surface?: PropSurface) => simpleLit(color, uniforms, { fade: kind && PROP_FADE[kind], surface });
    const metal = (tile: number, strength: number): PropSurface => ({ m: ATLAS.metal, tile, strength });
    // fences, painted per instance: ironwork with a little shine, boards and laths grainy, stone
    // piers. One material for the shapes that share a surface and a fade.
    const fenceMats = new Map<string, THREE.Material>();
    const fenceMat = (id: FencePart) => {
      const surface = /Spear|Estate|PostIron/.test(id) ? 'iron' : id === 'fencePier' ? 'stone' : 'wood';
      const key = `${surface}:${PROP_FADE[id]}`;
      const made = fenceMats.get(key) ?? (surface === 'iron' ? simpleLit(0xffffff, uniforms, { shiny: true, fade: PROP_FADE[id], surface: metal(1.5, 0.35) })
        : surface === 'stone' ? lambert(0xffffff, id, { m: ATLAS.stone, strength: 0.9 })
          : lambert(0xffffff, id, { m: ATLAS.bitumen, tile: 1.2, strength: 0.4 }));
      fenceMats.set(key, made);
      return made;
    };
    this.materials = {
      ...fenceParts(fenceMat),
      // roof clutter: brick chimneys, ribbed vents, panelled air conditioners and dishes
      chimney: lambert(0xffffff, 'chimney', { m: ATLAS.brick, strength: 0.85 }), vent: lambert(0xffffff, 'vent', { m: ATLAS.corrugated, tile: 1.0, strength: 0.6 }),
      antenna: lambert(0xffffff, 'antenna'), dish: lambert(0xffffff, 'dish', metal(1.5, 0.4)), ac: lambert(0xffffff, 'ac', metal(1.2, 0.7)),
      bin: lambert('#3f5a48', 'bin', metal(1.0, 0.6)), dumpster: lambert('#4d6b52', 'dumpster', { m: ATLAS.corrugated, tile: 1.4, strength: 0.8 }),
      bollard: lambert('#3a3d40', 'bollard', metal(1.5, 0.5)),
      lamp: simpleLit('#9aa1a8', uniforms, { shiny: true, glow: true, fade: PROP_FADE.lamp, surface: metal(3, 0.45) }),
      railMast: lambert('#6d7378', 'railMast', metal(3, 0.45)),
      // pale stone, dark bronze (cast, mottled)

      fountain: lambert('#cfc6b6', undefined, { m: ATLAS.stone, strength: 0.9 }), fountainWater: simpleLit('#4f8fa8', uniforms, { shiny: true }),
      shelter: simpleLit('#59626b', uniforms, { shiny: true, fade: PROP_FADE.shelter, surface: metal(2.5, 0.5) }), shelterGlass: simpleLit('#a9c4d2', uniforms, { shiny: true, fade: PROP_FADE.shelterGlass }),
      goal: lambert('#f2f2ee'),
    };
    (this.materials.lamp as THREE.ShaderMaterial).uniforms.uFadePivot.value.set(...LAMP_HEAD);
    // statues: pale stone under dark bronze (cast, mottled)
    // (each monument's own stone and metal come per instance: tiles/monuments)
    this.statueStone = lambert(0xffffff, undefined, { m: ATLAS.stone, strength: 0.9 });
    this.statueBronze = simpleLit(0xffffff, uniforms, { shiny: true, fade: STATUE_FADE, surface: { m: ATLAS.plaster, tile: 0.8, strength: 0.6 } });
    this.statueShapes = MONUMENTS.map(statueStandIn);
    this.loadStatues();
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
  }

  /** Chimneys and vents of a tile (colours per instance). */
  buildAccents(accents: { chimney: InstanceSet; vent: InstanceSet; antenna?: InstanceSet; dish?: InstanceSet; ac?: InstanceSet }) {
    const out = [...this.instanced('chimney', this.geometries.chimney, this.materials.chimney, accents.chimney), ...this.instanced('vent', this.geometries.vent, this.materials.vent, accents.vent)];
    for (const kind of ['antenna', 'dish', 'ac'] as const) {
      const set = accents[kind];
      if (set) out.push(...this.instanced(kind, this.geometries[kind], this.materials[kind], set));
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
      ['bin', data.bins], ['dumpster', data.dumpsters], ['bollard', data.bollards], ['railMast', data.railMasts]] as [Kind, InstanceSet | undefined][]) {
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
    const closeRange = was === 'close' ? FLORA_CLOSE_EXIT : FLORA_CLOSE;
    // (a batch swapped to its stand-ins comes back a little nearer: no flicker on the line)
    const farRange = small ? FLORA_SMALL_FAR : was === 'far' ? FLORA_FAR : FLORA_FAR_EXIT;
    const distantRange = was === 'distant' ? FLORA_DISTANT : FLORA_DISTANT_EXIT;
    const level = close && truly < closeRange ? 'close' : distance < farRange ? 'normal'
      : small ? (distance >= FLORA_SMALL_HIDE ? 'hidden' : 'far') : distance < distantRange ? 'far' : 'distant';
    if (level === was) return;
    mesh.userData.floraLevel = level;
    mesh.visible = level !== 'hidden';
    if (level === 'hidden' && was === 'far' || level === 'far' && was === 'hidden') return;
    const shape = level === 'close' && close ? close : level === 'normal' ? this.flora[index]
      : level === 'distant' ? this.floraDistant[index] : this.floraFar[index];
    for (const name of ['position', 'normal', 'aPart', 'aShade', 'aCenter']) mesh.geometry.setAttribute(name, shape.getAttribute(name));
    mesh.geometry.setIndex(shape.getIndex());
  }

  /** Swap street lamps to neon tubes (futuristic skin) or back to classic heads. */
  setFuturistic(on: boolean) {
    if (this.futuristic === on) return;
    this.futuristic = on;
    const shape = on ? this.neonLamp : this.classicLamp;
    this.geometries.lamp = shape;
    const mat = this.materials.lamp as THREE.ShaderMaterial;
    mat.uniforms.uColor.value.set(on ? '#7a8894' : '#9aa1a8');
    mat.uniforms.uFadePivot.value.set(...(on ? NEON_MIDDLE : LAMP_HEAD));
    for (const mesh of this.lampMeshes) applyLampShape(mesh, shape);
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
   * bronze of the statues goes by it rather than by the tile: it shrinks to nothing by
   * STATUE_FADE[1] in the shader, but a tile within reach drew every vertex of every figure in
   * it (from a plane, half the frame's triangles for statues no bigger than a dot).
   */
  propDetail(props: Map<string, THREE.InstancedMesh[]>, distance: number, nearest?: (mesh: THREE.InstancedMesh) => number) {
    for (const [name, meshes] of props) {
      const fade = PROP_FADE[name];
      if (!fade) continue;
      const show = distance < fade[1] && (name !== 'lampBeam' || this.beamsLit);
      const figure = nearest && fade === STATUE_FADE;
      for (const mesh of meshes) {
        const shown = show && (!figure || nearest(mesh) < fade[1] + 20);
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
  private disposed = false;

  private statueMeshes(name: string, shape: THREE.BufferGeometry, material: THREE.Material, set: InstanceSet, model: number, part: 'base' | 'figure') {
    const meshes = this.instanced(name, shape, material, set);
    for (const mesh of meshes) {
      mesh.userData.statue = { model, part };
      this.statueLive.add(mesh);
    }
    return meshes;
  }

  /** Fetch the sculptures (in the page only) and hand each to the statues already standing. */
  private loadStatues() {
    if (typeof document === 'undefined') return;
    const loader = new GLTFLoader();
    MONUMENTS.forEach((m, i) => {
      loader.loadAsync(asset(`/models/monuments/${m.file}`)).then((gltf) => {
        if (this.disposed) return;
        gltf.scene.updateMatrixWorld(true);
        let found: THREE.Mesh | null = null;
        gltf.scene.traverse((o) => { if (!found && (o as THREE.Mesh).isMesh) found = o as THREE.Mesh; });
        const mesh = found as THREE.Mesh | null;
        if (!mesh) return;
        // plain float positions in the model's own space, its node's scale and turn applied
        const source = new THREE.BufferGeometry();
        const from = mesh.geometry.getAttribute('position');
        const flat = new Float32Array(from.count * 3);
        const v = new THREE.Vector3();
        for (let k = 0; k < from.count; k++) { v.fromBufferAttribute(from, k).applyMatrix4(mesh.matrixWorld); flat[k * 3] = v.x; flat[k * 3 + 1] = v.y; flat[k * 3 + 2] = v.z; }
        source.setAttribute('position', new THREE.BufferAttribute(flat, 3));
        source.setIndex(mesh.geometry.getIndex());
        const old = this.statueShapes[i];
        const cut = cutStatue(source, m);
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
        mesh.geometry.dispose();
      }).catch((error) => console.warn(`[world] statue ${m.file} failed`, error));
    });
  }

  private instanced(name: string, base: THREE.BufferGeometry, material: THREE.Material, set: InstanceSet): THREE.InstancedMesh[] {
    if (!set.count) return [];
    const geometry = new THREE.BufferGeometry();
    for (const attr of Object.keys(base.attributes)) geometry.setAttribute(attr, base.getAttribute(attr));
    geometry.setIndex(base.getIndex());
    geometry.boundingSphere = base.boundingSphere?.clone() ?? null;
    geometry.setAttribute('iGround', new THREE.InstancedBufferAttribute(set.ground, 1));
    if (set.bark) geometry.setAttribute('iBark', new THREE.InstancedBufferAttribute(set.bark, 3));
    if (set.traits) geometry.setAttribute('iTraits', new THREE.InstancedBufferAttribute(set.traits, 4));
    if (name.startsWith('flora')) geometry.setAttribute('iChar', new THREE.InstancedBufferAttribute(new Float32Array(set.count), 1).setUsage(THREE.DynamicDrawUsage));
    const mesh = new THREE.InstancedMesh(geometry, material, set.count);
    mesh.name = name; // gunfire and cars find a tree or lamp by its mesh name
    mesh.instanceMatrix = new THREE.InstancedBufferAttribute(set.matrices, 16);
    if (set.colors && set.colors.length) mesh.instanceColor = new THREE.InstancedBufferAttribute(set.colors, 3);
    mesh.count = set.count;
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
    for (const mesh of meshes) {
      this.lampMeshes.delete(mesh);
      this.statueLive.delete(mesh);
      const geometry = mesh.geometry;
      // shared shape attributes stay; the per-tile instance attributes go with the geometry
      for (const name of Object.keys(geometry.attributes)) if (!(geometry.getAttribute(name) instanceof THREE.InstancedBufferAttribute)) geometry.deleteAttribute(name);
      geometry.setIndex(null);
      geometry.dispose();
      mesh.dispose();
    }
  }

  setSide(side: THREE.Side) {
    for (const m of Object.values(this.materials)) m.side = side;
    this.floraMat.side = side;
    this.floraSmallMat.side = side;
    this.statueStone.side = side;
    this.statueBronze.side = side;
  }

  dispose() {
    this.classicLamp.dispose();
    this.neonLamp.dispose();
    for (const [kind, g] of Object.entries(this.geometries)) {
      if (kind === 'lamp') continue; // classic/neon already freed
      g.dispose();
    }
    for (const g of this.flora) g.dispose();
    for (const g of this.floraClose) g?.dispose();
    for (const g of [...this.floraFar, ...this.floraDistant]) g.dispose();
    for (const m of new Set(Object.values(this.materials))) m.dispose();
    this.floraMat.dispose();
    this.floraSmallMat.dispose();
    this.disposed = true;
    for (const s of this.statueShapes) { s.base.dispose(); s.figure.dispose(); }
    this.statueStone.dispose(); this.statueBronze.dispose();
    this.statueLive.clear();
    this.beam.dispose();
    this.beamMat.dispose();
    this.lampMeshes.clear();
  }
}
