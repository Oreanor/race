import * as THREE from 'three';
import { fadesByInstance, visiblePropCount } from './propCulling.ts';
import { Forest } from './forest.ts';

/**
 * The sun's shadows around the car: one depth map from the sun over a few hundred metres of
 * city (buildings, trees, props), read by the ground, the walls, the props and the cars.
 *
 * Still things and moving ones are kept apart, and read together. The still maps (WIDE, NEAR)
 * are not drawn every frame: only when the car has gone far enough that the map must move, the
 * sun has moved, or something in them changed (a tile came in, a tree fell). They move in whole
 * texels, so a shadow's edge stays put when they do; a frame in between pays only for reading.
 * What moves (our car, the traffic, walkers, jets) is drawn every frame into a map of its own
 * (MOVING) that holds nothing else: a few dozen meshes, never the city's millions of triangles.
 * A point takes the darker of the two answers, so every shadow falls the same way, as long and
 * as dark, wherever it comes from.
 */

/** world meshes that cast the sun's shadow are on this layer too (WorldTiles marks them) */
export const SHADOW_LAYER = 5;
/**
 * Parts of what moves that are drawn into the moving map alone (the camera draws something else in
 * their place). Not SHADOW_LAYER: the still maps would keep a copy of a robot where it stood when
 * they were last drawn, a second shadow it walked away from.
 */
export const MOVING_SHADOW_LAYER = 6;

/** off; one filtered read (hard edge, medium quality); four (soft edge, high quality) */
export type ShadowMode = 'off' | 'hard' | 'soft';

/**
 * Bound while there is no map (shadows off, or not drawn yet), never read then (strength 0).
 * A shadow sampler must always have a comparing depth texture: three's own stand-in for an
 * empty one is never uploaded, and every draw with the sampler failed (a frame of sky).
 */
export const NO_SHADOW_MAP = (() => {
  const texture = new THREE.DepthTexture(1, 1, THREE.UnsignedIntType);
  texture.compareFunction = THREE.LessEqualCompare;
  texture.needsUpdate = true;
  return texture;
})();

export type ShadowUniforms = {
  /** depth from the sun, compared in the sampler (NO_SHADOW_MAP while there is none) */
  uShadowMap: { value: THREE.DepthTexture };
  /** scene metres → map uv (xy) and depth (z), all 0..1 */
  uShadowMatrix: { value: THREE.Matrix4 };
  /** xz middle of the covered ground, then the radii the shadows fade out between (metres) */
  uShadowArea: { value: THREE.Vector4 };
  /** x: strength (0 off), y: a texel in metres, z: depth bias (map units), w: 1 for four reads */
  uShadowParams: { value: THREE.Vector4 };
  /** the same four for the sharp map round the car (NEAR): posts, fences */
  uNearMap: { value: THREE.DepthTexture };
  uNearMatrix: { value: THREE.Matrix4 };
  uNearArea: { value: THREE.Vector4 };
  /** x: 1 while it is drawn and in use, 0 off (the wide map alone); y, z as uShadowParams */
  uNearParams: { value: THREE.Vector4 };
  /** the same four for the moving map (MOVING): all vehicles, including parked cars */
  uMoveMap: { value: THREE.DepthTexture };
  uMoveMatrix: { value: THREE.Matrix4 };
  uMoveArea: { value: THREE.Vector4 };
  /** x: 1 while something is drawn in it, 0 empty (not read); y, z as uShadowParams */
  uMoveParams: { value: THREE.Vector4 };
};

/** One map's own uniforms, under the names SunShadow writes them by. */
type MapUniforms = Pick<ShadowUniforms, 'uShadowMap' | 'uShadowMatrix' | 'uShadowArea' | 'uShadowParams'>;

function nearOf(uniforms: ShadowUniforms): MapUniforms {
  return { uShadowMap: uniforms.uNearMap, uShadowMatrix: uniforms.uNearMatrix, uShadowArea: uniforms.uNearArea, uShadowParams: uniforms.uNearParams };
}

function moveOf(uniforms: ShadowUniforms): MapUniforms {
  return { uShadowMap: uniforms.uMoveMap, uShadowMatrix: uniforms.uMoveMatrix, uShadowArea: uniforms.uMoveArea, uShadowParams: uniforms.uMoveParams };
}

export function shadowUniforms(): ShadowUniforms {
  return {
    uShadowMap: { value: NO_SHADOW_MAP },
    uShadowMatrix: { value: new THREE.Matrix4() },
    uShadowArea: { value: new THREE.Vector4(0, 0, 1, 2) },
    uShadowParams: { value: new THREE.Vector4(0, 0.2, 0, 0) },
    uNearMap: { value: NO_SHADOW_MAP },
    uNearMatrix: { value: new THREE.Matrix4() },
    uNearArea: { value: new THREE.Vector4(0, 0, 1, 2) },
    uNearParams: { value: new THREE.Vector4(0, 0.05, 0, 0) },
    uMoveMap: { value: NO_SHADOW_MAP },
    uMoveMatrix: { value: new THREE.Matrix4() },
    uMoveArea: { value: new THREE.Vector4(0, 0, 1, 2) },
    uMoveParams: { value: new THREE.Vector4(0, 0.07, 0, 0) },
  };
}

/**
 * GLSL: `sunShadow(world, n)`, the share of the sun's light reaching a point (1 lit, 0 in a
 * shadow). `uSun` (toward the sun) must be declared before it. The point is lifted along its
 * normal by a texel or two, more where the surface turns from the sun, so a lit surface does
 * not shadow itself.
 */
export const SUN_SHADOW = /* glsl */ `
uniform sampler2DShadow uShadowMap;
uniform mat4 uShadowMatrix;
uniform vec4 uShadowArea;
uniform vec4 uShadowParams;
// The share of the sky's light left in a cast shadow: what casts it hides part of the sky too.
// The city is lit mostly by the sky: without this a shadow on the ground lost only the sun's
// share, a fifth of the light under a low winter sun, and barely showed.
const float SHADE_SKY = 0.7;
uniform sampler2DShadow uNearMap;
uniform mat4 uNearMatrix;
uniform vec4 uNearArea;
uniform vec4 uNearParams;
uniform sampler2DShadow uMoveMap;
uniform mat4 uMoveMatrix;
uniform vec4 uMoveArea;
uniform vec4 uMoveParams;
float shadeSky(float lit) { return mix(SHADE_SKY, 1.0, lit); }
// One map's answer at a point: x the light let through, y how far the map covers it (0..1).
vec2 shadowRead(sampler2DShadow map, mat4 toMap, vec4 area, vec4 params, vec3 world, vec3 n) {
  float reach = 1.0 - smoothstep(area.z, area.w, distance(world.xz, area.xy));
  if (reach <= 0.0) return vec2(1.0, 0.0);
  float grazing = 1.0 - abs(dot(n, uSun));
  vec3 s = (toMap * vec4(world + n * (params.y * (1.2 + 2.5 * grazing)), 1.0)).xyz;
  vec2 edge = min(s.xy, 1.0 - s.xy);
  reach *= smoothstep(0.0, 0.03, min(edge.x, edge.y));
  if (reach <= 0.0 || s.z >= 1.0) return vec2(1.0, 0.0);
  float z = s.z - params.z;
  float lit;
  if (uShadowParams.w > 1.5) {
    // eight filtered reads: the same soft edge as the four-tap kernel, with a denser rotated grid
    vec2 t = 1.0 / vec2(textureSize(map, 0));
    lit = 0.125 * (
      texture(map, vec3(s.xy + vec2(-0.4, -1.2) * t, z)) +
      texture(map, vec3(s.xy + vec2(1.2, -0.4) * t, z)) +
      texture(map, vec3(s.xy + vec2(0.4, 1.2) * t, z)) +
      texture(map, vec3(s.xy + vec2(-1.2, 0.4) * t, z)) +
      texture(map, vec3(s.xy + vec2(-1.0, -0.2) * t, z)) +
      texture(map, vec3(s.xy + vec2(0.2, -1.0) * t, z)) +
      texture(map, vec3(s.xy + vec2(1.0, 0.2) * t, z)) +
      texture(map, vec3(s.xy + vec2(-0.2, 1.0) * t, z)));
  } else if (uShadowParams.w > 0.5) {
    // four filtered reads on a rotated grid: a soft edge about two texels wide, without the
    // texels' stair steps an axis-aligned square of reads leaves along a slanted edge
    vec2 t = 1.0 / vec2(textureSize(map, 0));
    lit = 0.25 * (
      texture(map, vec3(s.xy + vec2(-0.4, -1.2) * t, z)) +
      texture(map, vec3(s.xy + vec2(1.2, -0.4) * t, z)) +
      texture(map, vec3(s.xy + vec2(0.4, 1.2) * t, z)) +
      texture(map, vec3(s.xy + vec2(-1.2, 0.4) * t, z)));
  } else {
    lit = texture(map, vec3(s.xy, z));
  }
  return vec2(lit, reach);
}
float sunLit(vec3 world, vec3 n, float moving) {
  if (uShadowParams.x < 0.01) return 1.0;
  // the sharp map round the car first (a lamp post, a fence), the wide one past it
  vec2 near = uNearParams.x > 0.01 ? shadowRead(uNearMap, uNearMatrix, uNearArea, uNearParams, world, n) : vec2(1.0, 0.0);
  float lit = near.x;
  if (near.y < 0.999) {
    vec2 wide = shadowRead(uShadowMap, uShadowMatrix, uShadowArea, uShadowParams, world, n);
    lit = mix(mix(1.0, wide.x, wide.y), near.x, near.y);
  }
  // what moves, from its own map: the darker answer wins (a car in a house's shadow is no darker).
  // Water leaves this out: a hull on the water should not paint its own shadow across it.
  if (moving > 0.5 && uMoveParams.x > 0.01) {
    vec2 movers = shadowRead(uMoveMap, uMoveMatrix, uMoveArea, uMoveParams, world, n);
    lit = min(lit, mix(1.0, movers.x, movers.y));
  }
  return mix(1.0, lit, uShadowParams.x);
}
float sunShadow(vec3 world, vec3 n) { return sunLit(world, n, 1.0); }
float sunShadowStill(vec3 world, vec3 n) { return sunLit(world, n, 0.0); }
`;

/** the depth pass's own fragment: nothing to colour, the depth is all it leaves */
const DEPTH_FRAGMENT = /* glsl */ `void main() { gl_FragColor = vec4(1.0); }`;
/** trees: the same clip as the colour pass, so a broken crown does not shadow as a whole tree */
const FLORA_DEPTH_FRAGMENT = /* glsl */ `
  varying float vClip;
  void main() {
    if (vClip > 0.5) discard;
    gl_FragColor = vec4(1.0);
  }
`;

type Program = { isReady: () => boolean };

/** each map's size, how much it covers and how far up the sun its light looks from */
export type MapKind = { size: number; half: number; steps: number; reach: number };
/** the wide one: the city round the car, the houses' and trees' shadows (a texel ~22 cm) */
const WIDE: MapKind = { size: 3072, half: 340, steps: 6, reach: 1200 };
/**
 * The sharp one round the car: a texel ~4.4 cm, enough for a lamp post or a fence's
 * bars, which in the wide map's 22 cm came out as nothing. It covers less, and
 * moves after the car more often (every ~10 m), but is drawn only then.
 */
const NEAR: MapKind = { size: 2048, half: 45, steps: 0, reach: 500 };
/**
 * What moves, 200 m across round the car (a texel ~6.5 cm), drawn every frame there is something
 * in it. Its cost is the casters, not the size: only they are drawn, their solid parts alone.
 */
const MOVING: MapKind = { size: 3072, half: 100, steps: 0, reach: 600 };
/** a moving caster's part smaller than this (m, bounding radius) is left out: no shadow to see */
const SMALL_PART = 0.12;
/**
 * Left to the wide map: statues (whole tiles of them in one batch, half a million triangles for
 * the 90 m square) and the roofs' clutter, which nobody sees sharp from the street. The sharp map
 * drew 1.5 million triangles with them, a third of that without.
 */
const WIDE_ONLY = new Set(['statue', 'statueBase', 'antenna', 'ac', 'vent', 'chimney', 'dish']);
/** the square grows with the height over the ground (m of half side per m up): from a plane the
 * shadows should not start just under its nose. In steps of HALF_STEP (each a redraw), at most
 * the kind's `steps` of them (the wide map: about 1 km; the near one never grows) */
const HALF_PER_HEIGHT = 4;
const HALF_STEP = 1.2;
/** the map moves once the spot it should cover is this share of the half side away */
const MOVE = 0.22;
/** how far ahead of the car (toward where the camera looks) the map is centred, share of the half side */
const AHEAD = 0.3;
/** redraw once the sun has turned by this much (radians, about a quarter of a degree) */
const SUN_TURN = 0.004;
/** at most this often for things changing in the map (ms): a falling tree, streaming tiles */
const CONTENT_EVERY = 300;

/** A moving caster's material that casts: seen (by itself or in a batch of far cars), solid, and drawn into the depth. */
function casts(material: THREE.Material) {
  return (material.visible || material.userData.batched === true) && !material.transparent && material.depthWrite;
}

/** drawn: in a scene still, it and everything it hangs from shown */
function shown(object: THREE.Object3D) {
  let at = object;
  for (; at.parent; at = at.parent) if (!at.visible) return false;
  return at.visible && (at as THREE.Scene).isScene === true;
}

export class SunShadow {
  private target: THREE.WebGLRenderTarget | null = null;
  private readonly camera: THREE.OrthographicCamera;
  private kind: MapKind;
  private readonly role: 'wide' | 'near' | 'moving';
  private taps: 1 | 4 | 8 = 4;
  private tapFlag() { return this.taps === 8 ? 2 : this.taps === 4 ? 1 : 0; }
  /** the covered square's half side now (m), and its step over the kind's own */
  private half: number;
  private step = 0;
  private mode: ShadowMode = 'off';
  private readonly center = new THREE.Vector3();
  private placed = false;
  private readonly sun = new THREE.Vector3();
  private readonly desired = new THREE.Vector3();
  private readonly right = new THREE.Vector3();
  private readonly up = new THREE.Vector3();
  private readonly frustum = new THREE.Frustum();
  private readonly buildingBox = new THREE.Box3();
  private readonly scratch = new THREE.Matrix4();
  /** something in the map changed and it has not been drawn since */
  private changed = false;
  /** drawn with some casters left out while their shaders linked: draw again once they are */
  private waiting: Program[] = [];
  private drawnAt = -Infinity;
  private deferred = false;
  private readonly variants = new WeakMap<THREE.Material, THREE.Material | null>();
  /** per caster: its depth variant and shader, looked up once (thousands of plant batches) */
  private casters = new WeakMap<THREE.Mesh, { material: THREE.Material | THREE.Material[]; variant: THREE.Material | null; program: Program | null }>();
  /** per moving caster: which of its materials cast (a bit each), and what it is drawn with */
  private movers = new WeakMap<THREE.Mesh, { material: THREE.Material | THREE.Material[]; solid: number; variant: THREE.Material | THREE.Material[]; programs: Program[] }>();
  /** a car's paint and the like (not the world's own shaders): depth alone, the same for all */
  private plainDepth: THREE.MeshBasicMaterial | null = null;
  private readonly programs = new Map<string, Program>();
  private readonly compileScene = new THREE.Scene();
  /** how many times the map has been drawn (tests, stats) */
  draws = 0;

  private readonly uniforms: MapUniforms;
  private readonly soft: { value: THREE.Vector4 };

  /**
   * `near`: the sharp map round the car (NEAR), into the uNear* uniforms; `moving`: what moves
   * (MOVING, uMove*, drawn with drawMoving); else the wide one.
   */
  constructor(uniforms: ShadowUniforms, kind: 'wide' | 'near' | 'moving' | boolean = 'wide') {
    if (kind === true) kind = 'near';
    this.role = kind === 'near' || kind === 'moving' ? kind : 'wide';
    this.kind = { ...(this.role === 'near' ? NEAR : this.role === 'moving' ? MOVING : WIDE) };
    this.uniforms = this.role === 'near' ? nearOf(uniforms) : this.role === 'moving' ? moveOf(uniforms) : uniforms;
    this.soft = uniforms.uShadowParams;
    this.half = this.kind.half;
    const { half, reach } = this.kind;
    this.camera = new THREE.OrthographicCamera(-half, half, half, -half, 0, reach * 2);
    // the moving map draws only what it is handed, whatever layer that is on
    if (this.role === 'moving') this.camera.layers.enableAll(); else this.camera.layers.set(SHADOW_LAYER);
    this.camera.matrixAutoUpdate = true;
  }

  get enabled() { return this.mode !== 'off'; }

  /** Size, coverage and filter taps of this map. Medium keeps the built-in defaults. */
  setLook(kind: MapKind, taps: 1 | 4 | 8 = 4) {
    const sizeChanged = kind.size !== this.kind.size || kind.reach !== this.kind.reach;
    this.kind = { ...kind };
    this.taps = taps;
    this.half = this.kind.half;
    this.step = 0;
    this.camera.near = 0;
    this.camera.far = this.kind.reach * 2;
    this.camera.updateProjectionMatrix();
    if (this.mode === 'soft') this.soft.value.w = this.tapFlag();
    if (sizeChanged) {
      this.target?.dispose();
      this.target = null;
      this.placed = false;
      this.uniforms.uShadowMap.value = NO_SHADOW_MAP;
    }
  }

  setMode(mode: ShadowMode) {
    if (mode === this.mode) return;
    this.mode = mode;
    this.soft.value.w = mode === 'soft' ? this.tapFlag() : 0;
    if (mode === 'off') {
      this.live = 0;
      this.uniforms.uShadowParams.value.x = 0;
      this.uniforms.uShadowMap.value = NO_SHADOW_MAP;
      this.target?.dispose();
      this.target = null;
      this.placed = false;
    }
  }

  /** Something in the world changed shape; the map is drawn again if it covers it. */
  touched(object?: THREE.Object3D) {
    if (!this.placed || this.changed) return;
    if (object && !this.covers(object)) return;
    this.changed = true;
  }

  private covers(object: THREE.Object3D) {
    const mesh = object as THREE.Mesh;
    if (mesh.isMesh && mesh.geometry) {
      if (!mesh.geometry.boundingSphere) mesh.geometry.computeBoundingSphere();
      return this.frustum.intersectsObject(mesh);
    }
    let hit = false;
    object.traverse((child) => {
      if (!hit && (child as THREE.Mesh).isMesh && (child as THREE.Mesh).geometry?.boundingSphere) hit = this.frustum.intersectsObject(child);
    });
    return hit;
  }

  private ensureTarget() {
    if (this.target) return this.target;
    const size = this.kind.size;
    const depth = new THREE.DepthTexture(size, size, THREE.UnsignedIntType);
    // compared in the sampler (sampler2DShadow), and filtered: four neighbours' answers blend
    depth.compareFunction = THREE.LessEqualCompare;
    depth.minFilter = THREE.LinearFilter;
    depth.magFilter = THREE.LinearFilter;
    // three needs a colour attachment: the smallest one, never written (colorWrite off)
    this.target = new THREE.WebGLRenderTarget(size, size, {
      format: THREE.RedFormat, type: THREE.UnsignedByteType, depthBuffer: true, stencilBuffer: false,
      depthTexture: depth, generateMipmaps: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter,
    });
    this.uniforms.uShadowMap.value = depth;
    // a few centimetres, in map depth
    this.uniforms.uShadowParams.value.z = 0.06 / (this.kind.reach * 2);
    return this.target;
  }

  /**
   * Per frame. `focus`: the car (scene metres), `ahead`: where the camera looks, flat;
   * `sun`: toward the sun; `strength`: 0 hides the shadows (night, high above the city);
   * `height`: the car's height over the ground (m), the higher the further the shadows reach.
   * Draws the map when it must; returns whether it did.
   */
  update(renderer: THREE.WebGLRenderer, root: THREE.Object3D, focus: THREE.Vector3, ahead: THREE.Vector3, sun: THREE.Vector3, strength: number, now = performance.now(), height = 0, wideDrawn = false) {
    const params = this.uniforms.uShadowParams.value;
    if (this.mode === 'off' || strength < 0.01) { params.x = 0; return false; }
    params.x = strength;
    // the step for this height: a new one only once the height is well past the current step's
    // edge, so hovering round one does not redraw the map back and forth
    const { half: base, steps } = this.kind;
    const want = Math.log((base + Math.max(0, height) * HALF_PER_HEIGHT) / base) / Math.log(HALF_STEP);
    const step = want > this.step + 1.15 || want < this.step - 0.15 ? Math.min(steps, Math.max(0, Math.floor(want))) : this.step;
    const grown = step !== this.step;
    if (grown) {
      this.step = step;
      this.half = base * HALF_STEP ** step;
    }
    const half = this.half;
    this.desired.set(focus.x + ahead.x * AHEAD * half, focus.y, focus.z + ahead.z * AHEAD * half);
    const moved = !this.placed || grown
      || Math.hypot(this.desired.x - this.center.x, this.desired.z - this.center.z) > MOVE * half
      || Math.abs(this.desired.y - this.center.y) > 60;
    const turned = !this.placed || this.sun.angleTo(sun) > SUN_TURN;
    const changed = this.changed && now - this.drawnAt >= CONTENT_EVERY;
    const linked = this.waiting.length > 0 && this.waiting.every(program => program.isReady());
    if (!moved && !turned && !changed && !linked) return false;
    // Streaming often dirties both maps together. Keep the current near map
    // for at most one extra frame, only while its placement is still valid.
    if (this.role === 'near' && wideDrawn && !this.deferred && !moved && !turned) {
      this.deferred = true;
      return false;
    }
    this.deferred = false;
    if (moved) this.center.copy(this.desired);
    if (turned) this.sun.copy(sun).normalize();
    this.aim();
    this.draw(renderer, root);
    this.drawnAt = now;
    return true;
  }

  /** the moving map's strength as last asked for (0: not in use) */
  private live = 0;
  private readonly movingRoots: THREE.Object3D[] = [];
  private readonly hiddenParts: THREE.Object3D[] = [];
  private readonly raisedRoots: THREE.Object3D[] = [];
  private readonly movingMeshes: THREE.Mesh[] = [];
  private readonly originalMaterials: (THREE.Material | THREE.Material[])[] = [];
  private readonly staticMeshes: THREE.Mesh[] = [];
  private readonly staticMaterials: (THREE.Material | THREE.Material[])[] = [];
  private readonly staticCulled: boolean[] = [];
  private readonly trimmed: THREE.InstancedMesh[] = [];
  private readonly originalCounts: number[] = [];

  /**
   * The moving map, per frame: placed as the still ones are (ahead of the car, in whole texels),
   * and drawn with `casters` alone in it, every frame there are any. With none it is not drawn,
   * and not read. Returns whether it drew.
   */
  drawMoving(renderer: THREE.WebGLRenderer, casters: Iterable<THREE.Object3D>, focus: THREE.Vector3, ahead: THREE.Vector3, sun: THREE.Vector3, strength: number, matricesReady = false) {
    const params = this.uniforms.uShadowParams.value;
    this.live = this.mode === 'off' ? 0 : strength;
    if (this.live < 0.01) { params.x = 0; return false; }
    const half = this.half;
    this.desired.set(focus.x + ahead.x * AHEAD * half, focus.y, focus.z + ahead.z * AHEAD * half);
    const moved = !this.placed
      || Math.hypot(this.desired.x - this.center.x, this.desired.z - this.center.z) > MOVE * half
      || Math.abs(this.desired.y - this.center.y) > 60;
    const turned = !this.placed || this.sun.angleTo(sun) > SUN_TURN;
    if (moved) this.center.copy(this.desired);
    if (turned) this.sun.copy(sun).normalize();
    if (moved || turned) this.aim();
    const roots = this.movingRoots;
    // (a stand-in cast for a car's own model is itself hidden, the car is not)
    for (const root of casters) if (root.parent && shown(root.parent) && (root.visible || root.userData.standIn)) roots.push(root);
    if (!roots.length) { params.x = 0; return false; }
    this.drawRoots(renderer, roots, matricesReady);
    params.x = 1;
    return true;
  }

  /** How far down the sun's rays a shadow `lift` metres under its caster lands; null: past what this map sees. */
  shadowDistance(lift: number, sun = this.sun) {
    if (sun.y < 0.03) return null;
    const along = Math.max(0, lift) / sun.y;
    return along > this.kind.reach * 0.8 ? null : along;
  }

  /**
   * How much of the sun's shadow the moving map, as last placed, draws where a body at `point`
   * (scene metres) casts, `lift` metres over its ground (a jet's lands far down the sun's rays):
   * the sun's own strength, less toward the map's edge as the shader fades it there; 0: none.
   */
  castsAt(point: THREE.Vector3, lift: number) {
    if (this.live < 0.01 || !this.placed) return 0;
    const along = this.shadowDistance(lift);
    if (along == null) return 0;
    const area = this.uniforms.uShadowArea.value;
    const away = Math.hypot(point.x - this.sun.x * along - area.x, point.z - this.sun.z * along - area.y);
    return this.live * (1 - THREE.MathUtils.smoothstep(away, area.z, area.w));
  }

  /** Each root's solid parts, as they stand this frame: glass, lamps, sprites and small bits left out. */
  private drawRoots(renderer: THREE.WebGLRenderer, roots: THREE.Object3D[], matricesReady: boolean) {
    const target = this.ensureTarget();
    const previous = renderer.getRenderTarget();
    const autoClear = renderer.autoClear;
    const swapped = this.movingMeshes, materials = this.originalMaterials;
    const hidden = this.hiddenParts, raised = this.raisedRoots;
    const hide = (object: THREE.Object3D) => { object.visible = false; hidden.push(object); };
    try {
      renderer.setRenderTarget(target);
      renderer.clear(false, true, false);
      renderer.autoClear = false;
      for (const root of roots) {
        if (!root.visible) {
          root.updateWorldMatrix(false, true);
          root.visible = true;
          raised.push(root);
        }
        // ThreeMap has already updated the scene. Standalone callers can
        // still pass a freshly posed root: traverseVisible visits parents first.
        root.traverseVisible((object) => {
          if (!matricesReady) object.updateWorldMatrix(object === root, false);
          const mesh = object as THREE.Mesh;
          if (!mesh.isMesh) {
            const drawn = object as THREE.Object3D & { isSprite?: boolean; isPoints?: boolean; isLine?: boolean };
            if (drawn.isSprite || drawn.isPoints || drawn.isLine) hide(object);
            return;
          }
          if (!mesh.layers.test(this.camera.layers)) return;
          const material = mesh.material;
          if (mesh.userData.halo || mesh.userData.beacon) { hide(mesh); return; }
          if (!(mesh as THREE.InstancedMesh).isInstancedMesh && !(mesh instanceof THREE.BatchedMesh)) {
            const geometry = mesh.geometry;
            if (!geometry.boundingSphere) geometry.computeBoundingSphere();
            if (geometry.boundingSphere!.radius * mesh.matrixWorld.getMaxScaleOnAxis() < SMALL_PART) { hide(mesh); return; }
          }
          if (mesh.frustumCulled && !this.frustum.intersectsObject(mesh)) return;
          // A car's body is one mesh of several materials (paint, chrome, glass): drawn whole, in one
          // draw, as the silhouette of old was (its windows shade too); a part with a shader of its
          // own keeps it, and then each part is drawn apart, the see-through ones not. Looked at
          // every frame: a car fading in is see-through for a while, then not.
          let solid = 0;
          if (Array.isArray(material)) {
            for (let i = 0; i < material.length; i++) {
              if (casts(material[i])) solid |= 1 << Math.min(30, i);
            }
          } else if (casts(material)) solid = 1;
          if (!solid) { hide(mesh); return; }
          let entry = this.movers.get(mesh);
          if (!entry || entry.material !== material || entry.solid !== solid) {
            const list = Array.isArray(material) ? material : [material];
            const depth = list.map(part => !casts(part) ? this.none() : part instanceof THREE.ShaderMaterial ? this.variant(part) ?? this.none() : this.plain());
            const whole = depth.every(variant => variant === this.plain() || variant === this.none());
            const variant = whole ? this.plain() : depth;
            const programs = [...new Set(whole ? [variant as THREE.Material] : depth)].filter(v => v !== this.none()).map(v => this.program(renderer, mesh, v));
            entry = { material, solid, variant: Array.isArray(variant) && !Array.isArray(material) ? variant[0] : variant, programs };
            this.movers.set(mesh, entry);
          }
          if (!entry.programs.every(program => program.isReady())) { hide(mesh); return; }
          swapped.push(mesh);
          materials.push(material);
          mesh.material = entry.variant;
        });
      }
      // all in one draw: lent to a scene of their own for it (their parents untouched, their
      // matrices as just worked out), where one render each cost a tenth of a millisecond apiece
      this.batch.children = roots;
      renderer.render(this.batch, this.camera);
      this.draws++;
    } finally {
      roots.length = 0;
      for (let i = swapped.length - 1; i >= 0; i--) swapped[i].material = materials[i];
      for (const object of hidden) object.visible = true;
      for (const root of raised) root.visible = false;
      swapped.length = materials.length = hidden.length = raised.length = 0;
      renderer.autoClear = autoClear;
      renderer.setRenderTarget(previous);
    }
  }

  /** Point the light down the sun's rays at the centre, snapped to whole texels. */
  private aim() {
    const camera = this.camera;
    const d = this.sun;
    // world up, unless the sun is right overhead
    camera.up.set(0, 1, 0);
    if (Math.abs(d.y) > 0.995) camera.up.set(0, 0, -1);
    camera.position.set(0, 0, 0);
    camera.lookAt(-d.x, -d.y, -d.z);
    camera.updateMatrix();
    this.right.setFromMatrixColumn(camera.matrix, 0);
    this.up.setFromMatrixColumn(camera.matrix, 1);
    const half = this.half, texel = (half * 2) / this.kind.size;
    camera.left = -half; camera.right = half; camera.top = half; camera.bottom = -half;
    // the shader's offset along the normal: about a texel
    this.uniforms.uShadowParams.value.y = texel;
    const x = this.center.dot(this.right), y = this.center.dot(this.up);
    const at = this.desired.copy(this.center)
      .addScaledVector(this.right, Math.round(x / texel) * texel - x)
      .addScaledVector(this.up, Math.round(y / texel) * texel - y);
    camera.position.copy(at).addScaledVector(d, this.kind.reach);
    camera.updateMatrixWorld(true);
    camera.updateProjectionMatrix();
    this.scratch.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.scratch);
    // clip space (-1..1) → texture space (0..1)
    this.uniforms.uShadowMatrix.value.set(
      0.5, 0, 0, 0.5,
      0, 0.5, 0, 0.5,
      0, 0, 0.5, 0.5,
      0, 0, 0, 1,
    ).multiply(this.scratch);
    // the shadows fade out well inside the square, wherever the sun stands
    // (the moving map's casters come and go each frame: it is read nearly to its edge)
    if (this.role === 'moving') this.uniforms.uShadowArea.value.set(at.x, at.z, half * 0.85, half * 0.97);
    else this.uniforms.uShadowArea.value.set(at.x, at.z, half * 0.7, half * 0.95);
    this.placed = true;
  }

  /** A flat city block's sphere can extend hundreds of metres above its roof.
   * Test its raised box against the light camera, independently of the player's view. */
  private buildingInView(mesh: THREE.Mesh) {
    const geometry = mesh.geometry;
    const span = geometry.userData.groundSpan;
    if (!span || !geometry.boundingBox || !geometry.attributes.aFacade) return true;
    const relief = (mesh.material as THREE.ShaderMaterial).uniforms?.uExag?.value;
    if (!Number.isFinite(relief)) return true;
    const box = this.buildingBox.copy(geometry.boundingBox);
    box.min.y += Math.min(span[0] * relief, span[1] * relief);
    box.max.y += Math.max(span[0] * relief, span[1] * relief);
    box.applyMatrix4(mesh.matrixWorld).expandByScalar(2);
    return this.frustum.intersectsBox(box);
  }

  private propCount(mesh: THREE.InstancedMesh) {
    if (!mesh.userData.floraExtent && !fadesByInstance(mesh)) return mesh.count;
    return visiblePropCount(mesh, this.frustum, true);
  }

  private draw(renderer: THREE.WebGLRenderer, root: THREE.Object3D) {
    const target = this.ensureTarget();
    const previous = renderer.getRenderTarget();
    const swapped = this.staticMeshes, materials = this.staticMaterials, culled = this.staticCulled;
    const skipped = this.hiddenParts;
    const forests: Forest[] = [];
    let leavesOnly = true;
    const waiting: Program[] = [];
    try {
      renderer.setRenderTarget(target);
      root.traverseVisible((object) => {
        const mesh = object as THREE.Mesh;
        if (!mesh.isMesh || !mesh.visible || !mesh.layers.isEnabled(SHADOW_LAYER)) return;
        // Most casters are outside the map. Reject them before inspecting their names and materials.
        if (mesh.frustumCulled && !this.frustum.intersectsObject(mesh)) return;
        if (mesh instanceof Forest) {
          // it picks which of its plants stand in this map
          const any = mesh.cast(this.frustum);
          forests.push(mesh);
          if (!any) { mesh.visible = false; skipped.push(mesh); return; }
        }
        if (this.role === 'near' && WIDE_ONLY.has(mesh.name.replace(/\d+$/, ''))) {
          mesh.visible = false;
          skipped.push(mesh);
          return;
        }
        const instances = mesh.frustumCulled && mesh instanceof THREE.InstancedMesh ? mesh : null;
        const count = instances ? this.propCount(instances) : undefined;
        if (count === 0 || (mesh.frustumCulled && !instances && !this.buildingInView(mesh))) {
          mesh.visible = false;
          skipped.push(mesh);
          return;
        }
        let entry = this.casters.get(mesh);
        if (!entry || entry.material !== mesh.material) {
          const variant = Array.isArray(mesh.material) ? null : this.variant(mesh.material);
          entry = { material: mesh.material, variant, program: variant && this.program(renderer, mesh, variant) };
          this.casters.set(mesh, entry);
        }
        const { variant, program } = entry;
        if (!variant || !program?.isReady()) {
          if (program) waiting.push(program);
          mesh.visible = false;
          skipped.push(mesh);
          return;
        }
        if (mesh.children.length) leavesOnly = false;
        if (instances && count !== undefined && count < instances.count) {
          this.trimmed.push(instances);
          this.originalCounts.push(instances.count);
          instances.count = count;
        }
        swapped.push(mesh);
        materials.push(mesh.material);
        culled.push(mesh.frustumCulled);
        mesh.material = variant;
      });
      // The scene matrices and the sun frustum are already current. Submit
      // only accepted leaves, without a second walk over every tile and car.
      // Nested casters need the original hierarchy to avoid double draws.
      if (leavesOnly) {
        for (const mesh of swapped) mesh.frustumCulled = false;
        this.batch.children = swapped;
        renderer.render(this.batch, this.camera);
      } else {
        renderer.render(root, this.camera);
      }
      this.draws++;
    } catch (error) {
      // aim() already advanced the map centre. Retry even if the camera
      // stays still after a failed draw.
      this.placed = false;
      throw error;
    } finally {
      for (let i = swapped.length - 1; i >= 0; i--) {
        swapped[i].material = materials[i];
        swapped[i].frustumCulled = culled[i];
      }
      for (const object of skipped) object.visible = true;
      for (const forest of forests) forest.castDone();
      for (let i = 0; i < this.trimmed.length; i++) this.trimmed[i].count = this.originalCounts[i];
      this.trimmed.length = this.originalCounts.length = 0;
      swapped.length = materials.length = culled.length = skipped.length = 0;
      renderer.setRenderTarget(previous);
    }
    this.changed = false;
    this.waiting = waiting;
  }

  /** The same shape as the material draws, with nothing to colour: one per material. */
  private variant(material: THREE.Material) {
    let variant = this.variants.get(material);
    if (variant !== undefined) return variant;
    variant = null;
    if (material instanceof THREE.ShaderMaterial) {
      const depth = new THREE.ShaderMaterial({
        vertexShader: material.vertexShader,
        fragmentShader: material.vertexShader.includes('attribute float iBreak') ? FLORA_DEPTH_FRAGMENT : DEPTH_FRAGMENT,
        uniforms: material.uniforms,
        defines: { ...material.defines, SHADOW_PASS: '' },
        // both faces: walls and open props shadow whichever way they face the sun
        side: THREE.DoubleSide,
        colorWrite: false,
        // pushed back with the slope, so a sunlit face does not shadow itself
        polygonOffset: true, polygonOffsetFactor: 1.5, polygonOffsetUnits: 2,
      });
      depth.glslVersion = material.glslVersion;
      variant = depth;
    } else if (!material.transparent) {
      // a car's own materials: three's standard ones, drawn as they are shaped, nothing coloured
      variant = this.plain();
    }
    this.variants.set(material, variant);
    return variant;
  }

  /** Accepted casters, lent for one draw with their original parents and world matrices. */
  private readonly batch = (() => {
    const scene = new THREE.Scene();
    scene.matrixAutoUpdate = false;
    scene.matrixWorldAutoUpdate = false;
    return scene;
  })();

  /** what a moving caster's see-through part is drawn with in the map: nothing (three skips it) */
  private noDepth: THREE.MeshBasicMaterial | null = null;
  private none() {
    return this.noDepth ??= new THREE.MeshBasicMaterial({ visible: false });
  }

  /** a car's paint and the like: three's own shaders, drawn as they are shaped, nothing coloured */
  private plain() {
    return this.plainDepth ??= new THREE.MeshBasicMaterial({
      colorWrite: false, side: THREE.DoubleSide,
      polygonOffset: true, polygonOffsetFactor: 1.5, polygonOffsetUnits: 2,
    });
  }

  /** The linked shader for a caster as drawn here; asked for (linking in parallel) on first sight. */
  private program(renderer: THREE.WebGLRenderer, mesh: THREE.Mesh, variant: THREE.Material) {
    const instanced = mesh instanceof THREE.InstancedMesh;
    const batched = mesh instanceof THREE.BatchedMesh;
    const key = `${variant.uuid}:${batched ? 3 : instanced ? (mesh.instanceColor ? 2 : 1) : 0}`;
    let program = this.programs.get(key);
    if (program) return program;
    const proxy = batched ? new THREE.BatchedMesh(1, 3, 3, variant)
      : instanced ? new THREE.InstancedMesh(mesh.geometry, variant, 0) : new THREE.Mesh(mesh.geometry, variant);
    if (proxy instanceof THREE.InstancedMesh && mesh instanceof THREE.InstancedMesh) {
      proxy.instanceMatrix = mesh.instanceMatrix;
      proxy.instanceColor = mesh.instanceColor;
    }
    proxy.layers.set(SHADOW_LAYER);
    this.compileScene.add(proxy);
    try {
      renderer.compile(this.compileScene, this.camera);
      const state = renderer.properties.get(variant) as { currentProgram?: Program };
      program = state.currentProgram ?? { isReady: () => true };
    } catch (error) {
      console.warn('Could not prepare a shadow shader', error);
      program = { isReady: () => true };
    } finally {
      this.compileScene.remove(proxy);
      if (proxy instanceof THREE.BatchedMesh) proxy.dispose();
    }
    this.programs.set(key, program);
    return program;
  }

  /**
   * Link the shadow shaders of what `root` holds now, and set the map up, before the first
   * frame (the loading screen waits for the programs returned).
   */
  prepare(renderer: THREE.WebGLRenderer, root: THREE.Object3D) {
    if (this.mode === 'off') return [];
    const target = this.ensureTarget();
    const previous = renderer.getRenderTarget();
    const programs = new Set<Program>();
    try {
      renderer.initRenderTarget(target);
      renderer.setRenderTarget(target);
      root.traverse((object) => {
        const mesh = object as THREE.Mesh;
        if (!mesh.isMesh || Array.isArray(mesh.material) || !mesh.castShadow) return;
        const variant = this.variant(mesh.material);
        if (variant) programs.add(this.program(renderer, mesh, variant));
      });
    } finally {
      renderer.setRenderTarget(previous);
    }
    return [...programs];
  }

  resetContext() {
    this.dispose();
    this.placed = false;
    this.waiting.length = 0;
    this.programs.clear();
    this.casters = new WeakMap();
    this.movers = new WeakMap();
  }

  dispose() {
    this.target?.dispose();
    this.target = null;
    this.uniforms.uShadowParams.value.x = 0;
    this.uniforms.uShadowMap.value = NO_SHADOW_MAP;
  }
}
