import * as THREE from 'three';

/**
 * The sun's shadows around the car: one depth map from the sun over a few hundred metres of
 * city (buildings, trees, props), read by the ground, the walls, the props and the cars.
 *
 * The map holds still things only (cars keep their own soft shadow underneath), so it is not
 * drawn every frame: only when the car has gone far enough that the map must move, the sun has
 * moved, or something in it changed (a tile came in, a tree fell). It moves in whole texels, so
 * a shadow's edge stays put when it does. A frame in between pays only for reading it.
 */

/** world meshes that cast the sun's shadow are on this layer too (WorldTiles marks them) */
export const SHADOW_LAYER = 5;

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
};

export function shadowUniforms(): ShadowUniforms {
  return {
    uShadowMap: { value: NO_SHADOW_MAP },
    uShadowMatrix: { value: new THREE.Matrix4() },
    uShadowArea: { value: new THREE.Vector4(0, 0, 1, 2) },
    uShadowParams: { value: new THREE.Vector4(0, 0.2, 0, 0) },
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
float shadeSky(float lit) { return mix(SHADE_SKY, 1.0, lit); }
float sunShadow(vec3 world, vec3 n) {
  if (uShadowParams.x < 0.01) return 1.0;
  float reach = 1.0 - smoothstep(uShadowArea.z, uShadowArea.w, distance(world.xz, uShadowArea.xy));
  if (reach <= 0.0) return 1.0;
  float grazing = 1.0 - abs(dot(n, uSun));
  vec3 s = (uShadowMatrix * vec4(world + n * (uShadowParams.y * (1.2 + 2.5 * grazing)), 1.0)).xyz;
  vec2 edge = min(s.xy, 1.0 - s.xy);
  reach *= smoothstep(0.0, 0.03, min(edge.x, edge.y));
  if (reach <= 0.0 || s.z >= 1.0) return 1.0;
  float z = s.z - uShadowParams.z;
  float lit;
  if (uShadowParams.w > 0.5) {
    // four filtered reads on a rotated grid: a soft edge about two texels wide, without the
    // texels' stair steps an axis-aligned square of reads leaves along a slanted edge
    vec2 t = 1.0 / vec2(textureSize(uShadowMap, 0));
    lit = 0.25 * (
      texture(uShadowMap, vec3(s.xy + vec2(-0.4, -1.2) * t, z)) +
      texture(uShadowMap, vec3(s.xy + vec2(1.2, -0.4) * t, z)) +
      texture(uShadowMap, vec3(s.xy + vec2(0.4, 1.2) * t, z)) +
      texture(uShadowMap, vec3(s.xy + vec2(-1.2, 0.4) * t, z)));
  } else {
    lit = texture(uShadowMap, vec3(s.xy, z));
  }
  return mix(1.0, lit, uShadowParams.x * reach);
}
`;

/** the depth pass's own fragment: nothing to colour, the depth is all it leaves */
const DEPTH_FRAGMENT = /* glsl */ `void main() { gl_FragColor = vec4(1.0); }`;

type Program = { isReady: () => boolean };

const MAP_SIZE = 3072;
/** half the side of the covered square on the ground, metres (a texel is about 22 cm) */
const HALF = 340;
/** the square grows with the height over the ground (m of half side per m up): from a plane the
 * shadows should not start just under its nose. In steps of HALF_STEP (each a redraw), at most
 * HALF_STEPS of them (about 1 km) */
const HALF_PER_HEIGHT = 4;
const HALF_STEP = 1.2;
const HALF_STEPS = 6;
/** the map moves once the spot it should cover is this share of the half side away */
const MOVE = 0.22;
/** how far ahead of the car (toward where the camera looks) the map is centred, share of the half side */
const AHEAD = 0.3;
/** the light looks from this far up the sun's rays; the map's depth runs twice that */
const REACH = 1200;
/** redraw once the sun has turned by this much (radians, about a quarter of a degree) */
const SUN_TURN = 0.004;
/** at most this often for things changing in the map (ms): a falling tree, streaming tiles */
const CONTENT_EVERY = 300;

export class SunShadow {
  private target: THREE.WebGLRenderTarget | null = null;
  private readonly camera = new THREE.OrthographicCamera(-HALF, HALF, HALF, -HALF, 0, REACH * 2);
  /** the covered square's half side now (m), and its step over HALF */
  private half = HALF;
  private step = 0;
  private mode: ShadowMode = 'off';
  private readonly center = new THREE.Vector3();
  private placed = false;
  private readonly sun = new THREE.Vector3();
  private readonly desired = new THREE.Vector3();
  private readonly right = new THREE.Vector3();
  private readonly up = new THREE.Vector3();
  private readonly frustum = new THREE.Frustum();
  private readonly scratch = new THREE.Matrix4();
  /** something in the map changed and it has not been drawn since */
  private changed = false;
  /** drawn with some casters left out while their shaders linked: draw again once they are */
  private waiting: Program[] = [];
  private drawnAt = -Infinity;
  private readonly variants = new WeakMap<THREE.Material, THREE.ShaderMaterial | null>();
  /** per caster: its depth variant and shader, looked up once (thousands of plant batches) */
  private readonly casters = new WeakMap<THREE.Mesh, { material: THREE.Material | THREE.Material[]; variant: THREE.ShaderMaterial | null; program: Program | null }>();
  private readonly programs = new Map<string, Program>();
  private readonly compileScene = new THREE.Scene();
  /** how many times the map has been drawn (tests, stats) */
  draws = 0;

  private readonly uniforms: ShadowUniforms;

  constructor(uniforms: ShadowUniforms) {
    this.uniforms = uniforms;
    this.camera.layers.set(SHADOW_LAYER);
    this.camera.matrixAutoUpdate = true;
  }

  get enabled() { return this.mode !== 'off'; }

  setMode(mode: ShadowMode) {
    if (mode === this.mode) return;
    this.mode = mode;
    this.uniforms.uShadowParams.value.w = mode === 'soft' ? 1 : 0;
    if (mode === 'off') {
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
    const depth = new THREE.DepthTexture(MAP_SIZE, MAP_SIZE, THREE.UnsignedIntType);
    // compared in the sampler (sampler2DShadow), and filtered: four neighbours' answers blend
    depth.compareFunction = THREE.LessEqualCompare;
    depth.minFilter = THREE.LinearFilter;
    depth.magFilter = THREE.LinearFilter;
    // three needs a colour attachment: the smallest one, never written (colorWrite off)
    this.target = new THREE.WebGLRenderTarget(MAP_SIZE, MAP_SIZE, {
      format: THREE.RedFormat, type: THREE.UnsignedByteType, depthBuffer: true, stencilBuffer: false,
      depthTexture: depth, generateMipmaps: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter,
    });
    this.uniforms.uShadowMap.value = depth;
    // a few centimetres, in map depth
    this.uniforms.uShadowParams.value.z = 0.06 / (REACH * 2);
    return this.target;
  }

  /**
   * Per frame. `focus`: the car (scene metres), `ahead`: where the camera looks, flat;
   * `sun`: toward the sun; `strength`: 0 hides the shadows (night, high above the city);
   * `height`: the car's height over the ground (m), the higher the further the shadows reach.
   * Draws the map when it must; returns whether it did.
   */
  update(renderer: THREE.WebGLRenderer, root: THREE.Object3D, focus: THREE.Vector3, ahead: THREE.Vector3, sun: THREE.Vector3, strength: number, now = performance.now(), height = 0) {
    const params = this.uniforms.uShadowParams.value;
    if (this.mode === 'off' || strength < 0.01) { params.x = 0; return false; }
    params.x = strength;
    // the step for this height: a new one only once the height is well past the current step's
    // edge, so hovering round one does not redraw the map back and forth
    const want = Math.log((HALF + Math.max(0, height) * HALF_PER_HEIGHT) / HALF) / Math.log(HALF_STEP);
    const step = want > this.step + 1.15 || want < this.step - 0.15 ? Math.min(HALF_STEPS, Math.max(0, Math.floor(want))) : this.step;
    const grown = step !== this.step;
    if (grown) {
      this.step = step;
      this.half = HALF * HALF_STEP ** step;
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
    if (moved) this.center.copy(this.desired);
    if (turned) this.sun.copy(sun).normalize();
    this.aim();
    this.draw(renderer, root);
    this.drawnAt = now;
    return true;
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
    const half = this.half, texel = (half * 2) / MAP_SIZE;
    camera.left = -half; camera.right = half; camera.top = half; camera.bottom = -half;
    // the shader's offset along the normal: about a texel
    this.uniforms.uShadowParams.value.y = texel;
    const x = this.center.dot(this.right), y = this.center.dot(this.up);
    const at = this.desired.copy(this.center)
      .addScaledVector(this.right, Math.round(x / texel) * texel - x)
      .addScaledVector(this.up, Math.round(y / texel) * texel - y);
    camera.position.copy(at).addScaledVector(d, REACH);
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
    this.uniforms.uShadowArea.value.set(at.x, at.z, half * 0.7, half * 0.95);
    this.placed = true;
  }

  private draw(renderer: THREE.WebGLRenderer, root: THREE.Object3D) {
    const target = this.ensureTarget();
    const previous = renderer.getRenderTarget();
    const swapped: [THREE.Mesh, THREE.Material | THREE.Material[]][] = [];
    const skipped: THREE.Object3D[] = [];
    const waiting: Program[] = [];
    try {
      renderer.setRenderTarget(target);
      root.traverse((object) => {
        const mesh = object as THREE.Mesh;
        if (!mesh.isMesh || !mesh.visible || !mesh.layers.isEnabled(SHADOW_LAYER)) return;
        // outside the map three culls it too (the same frustum): nothing to swap
        if (mesh.frustumCulled && !this.frustum.intersectsObject(mesh)) return;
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
        swapped.push([mesh, mesh.material]);
        mesh.material = variant;
      });
      renderer.render(root, this.camera);
      this.draws++;
    } finally {
      for (const [mesh, material] of swapped) mesh.material = material;
      for (const object of skipped) object.visible = true;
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
      variant = new THREE.ShaderMaterial({
        vertexShader: material.vertexShader,
        fragmentShader: DEPTH_FRAGMENT,
        uniforms: material.uniforms,
        defines: { ...material.defines, SHADOW_PASS: '' },
        // both faces: walls and open props shadow whichever way they face the sun
        side: THREE.DoubleSide,
        colorWrite: false,
        // pushed back with the slope, so a sunlit face does not shadow itself
        polygonOffset: true, polygonOffsetFactor: 1.5, polygonOffsetUnits: 2,
      });
      variant.glslVersion = material.glslVersion;
    }
    this.variants.set(material, variant);
    return variant;
  }

  /** The linked shader for a caster as drawn here; asked for (linking in parallel) on first sight. */
  private program(renderer: THREE.WebGLRenderer, mesh: THREE.Mesh, variant: THREE.ShaderMaterial) {
    const instanced = mesh instanceof THREE.InstancedMesh;
    const key = `${variant.uuid}:${instanced ? (mesh.instanceColor ? 2 : 1) : 0}`;
    let program = this.programs.get(key);
    if (program) return program;
    const proxy = instanced ? new THREE.InstancedMesh(mesh.geometry, variant, 0) : new THREE.Mesh(mesh.geometry, variant);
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

  dispose() {
    this.target?.dispose();
    this.target = null;
    this.uniforms.uShadowParams.value.x = 0;
    this.uniforms.uShadowMap.value = NO_SHADOW_MAP;
  }
}
