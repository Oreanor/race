import * as THREE from 'three';
import { COMMON, LAMP_FRAGMENT, LAMP_VERTEX, lampMapUniform } from './shaders/common.ts';
import type { BaseUniforms } from './shaders/uniforms.ts';
import { seasonWeights, snowCover, worldTime } from './simpleLit.ts';
import { groundAnchor } from './materials.ts';
import { coverMap } from './screenMirror.ts';

// Grass, flowers, fallen leaves and pebbles round the eye, on High and Ultra.
//
// The graphics card plants all of it. A small map of the ground from above is drawn now and then
// (what lies there, its colour, its height, the street light on it), and the plants are plain
// instances that read it: each stands in a cell of a grid fixed to the world, and everything about
// it comes from that cell's number. So the same tuft stands in the same place for everyone, nothing
// is planted or kept on the CPU, and the world's own random sequences are not touched.
// It is only a look: no collisions, no shadows cast, nothing sent to other players.

/** What the map says lies at a point (its w). */
const KIND = { none: 0, ground: 1, green: 2, asphalt: 3, walk: 4 } as const;

const MAP_VERTEX = /* glsl */ `
  uniform float uExag;
  uniform vec3 uMapAt;    // the map's middle in the scene (x, z) and half its side
  attribute float aGround;
  attribute vec3 aColor;
  attribute float aEdge;
  varying vec3 vColor;
  varying float vEdge;
  varying float vHeight;
  varying float vKind;
  ${LAMP_VERTEX}
  void main() {
    vColor = aColor;
    vEdge = aEdge;
    vLampUv = position.xz / uTileSpan;
    vec4 world = modelMatrix * vec4(position.x, position.y + aGround * uExag, position.z, 1.0);
    vHeight = world.y;
    vKind = ${KIND.ground}.0;
    #ifdef OVERLAY
      vKind = ${KIND.green}.0;
    #endif
    #ifdef ROAD
      // as the road shader reads its colours (materials.ts)
      vKind = ${KIND.asphalt}.0;
      if (aColor.b == 0.0) { if (aColor.g > 0.9) vKind = ${KIND.walk}.0; }
      else if (aColor.b < 5.5 / 255.0) vKind = ${KIND.none}.0;
      else vKind = aColor.g - max(aColor.r, aColor.b) > 0.04 ? ${KIND.green}.0 : ${KIND.walk}.0;
    #endif
    #ifdef WATER
      vKind = ${KIND.none}.0;
    #endif
    gl_Position = vec4((world.xz - uMapAt.xy) / uMapAt.z, 0.0, 1.0);
  }
`;
const MAP_FRAGMENT = /* glsl */ `
  uniform float uMapLevel;
  uniform sampler2D uLampMap;
  varying vec2 vLampUv;
  varying vec3 vColor;
  varying float vEdge;
  varying float vHeight;
  varying float vKind;
  void main() {
    if (vEdge > 0.5) discard;
    vec3 c = floor(clamp(vColor, 0.0, 1.0) * 255.0 + 0.5);
    gl_FragColor = vec4(c.r + c.g * 256.0 + c.b * 65536.0, texture2D(uLampMap, vLampUv).r, vHeight - uMapLevel, floor(vKind + 0.5));
  }
`;

const PLANT_VERTEX = /* glsl */ `
  ${COMMON}
  uniform vec4 uSeason;
  uniform float uSnow;
  uniform float uTime;
  uniform vec3 uCar;
  uniform vec3 uLampColor;
  uniform float uLampOn;
  uniform sampler2D uMap;
  uniform vec3 uMapAt;
  uniform float uMapLevel;
  uniform int uSide;       // cells along a side of the grid
  uniform ivec2 uBase;     // the first cell's number, folded
  uniform vec2 uStart;     // and its corner in the scene
  uniform float uStep;
  uniform vec4 uRing;      // comes in from x to y metres, goes out from z to w
  uniform float uThick;    // share of the cells planted
  varying vec3 vTone;
  varying vec2 vUv;
  varying vec3 vWorld;
  flat out vec2 vForm;     // what it is, and its seed
  float cellHash(ivec2 c, int k) {
    uvec2 q = uvec2(c & 4095) * uvec2(1597334673u, 3812015801u) + uint(k) * 2798796415u;
    uint n = (q.x ^ q.y) * 1597334673u;
    n ^= n >> 15;
    return float(n & 0xffffffu) / 16777216.0;
  }
  vec4 mapAt(ivec2 at, ivec2 size) { return texelFetch(uMap, clamp(at, ivec2(0), size - 1), 0); }
  void gone() { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); }
  void main() {
    ivec2 ij = ivec2(gl_InstanceID % uSide, gl_InstanceID / uSide);
    ivec2 cell = uBase + ij;
    float h1 = cellHash(cell, 1), h2 = cellHash(cell, 2), h3 = cellHash(cell, 3), h4 = cellHash(cell, 4), h5 = cellHash(cell, 5);
    vec2 at = uStart + (vec2(ij) + 0.05 + 0.9 * vec2(h1, h2)) * uStep;
    vUv = vec2(0.0); vTone = vec3(0.0); vWorld = vec3(0.0); vForm = vec2(0.0);
    float dist = distance(at, uCameraPos.xz);
    float keep = smoothstep(uRing.x, uRing.y, dist) * (1.0 - smoothstep(uRing.z, uRing.w, dist));
    if (keep <= 0.02 || h3 > uThick) { gone(); return; }
    ivec2 size = textureSize(uMap, 0);
    vec2 texel = ((at - uMapAt.xy) / uMapAt.z * 0.5 + 0.5) * vec2(size) - 0.5;
    ivec2 t0 = ivec2(floor(texel));
    vec2 f = texel - vec2(t0);
    vec4 a = mapAt(t0, size), b = mapAt(t0 + ivec2(1, 0), size), c = mapAt(t0 + ivec2(0, 1), size), d = mapAt(t0 + ivec2(1, 1), size);
    vec4 here = f.x < 0.5 ? (f.y < 0.5 ? a : c) : (f.y < 0.5 ? b : d);
    if (here.w < 0.5) { gone(); return; }
    float y = uMapLevel + mix(mix(a.z, b.z, f.x), mix(c.z, d.z, f.x), f.y);
    vec3 ground = vec3(mod(here.x, 256.0), mod(floor(here.x / 256.0), 256.0), floor(here.x / 65536.0)) / 255.0;
    float green = smoothstep(0.02, 0.1, ground.g - max(ground.r, ground.b)) * smoothstep(0.4, 0.55, ground.g);
    if (here.w > 2.5) green = 0.0;
    // nothing grows with one foot on the kerb
    bool verge = max(max(a.w, b.w), max(c.w, d.w)) > 2.5;
    vec2 fixedAt = vec2(cell & 4095) * uStep;
    float patchy = vnoise(fixedAt * 0.21), broad = vnoise(fixedAt * 0.043 + 9.7);
    float snowed = uSeason.w * uSnow;
    vec3 root = vec3(at.x, y, at.y), p = root, n = vec3(0.0, 1.0, 0.0), pigment;
    #if PLANT == 0
      if (green < 0.5 || verge || snowed > 0.4) { gone(); return; }
      // a blade: x across it (-1, 1), y up it (0 … 1), z which one of the tuft
      float up = position.y, turn = position.z * 2.399 + h4 * 6.2832;
      vec2 out2 = vec2(cos(turn), sin(turn));
      // lawns are kept short; where the ground is a darker green (woods, meadows) it grows
      float wild = smoothstep(0.72, 0.6, ground.g);
      float tall = mix(0.13, 0.27, h5) * (0.6 + 1.0 * patchy) * mix(1.0, 1.7, wild) + 0.3 * smoothstep(0.6, 0.8, broad) * (0.4 + 0.6 * wild);
      // here and there a clump stands over the rest
      if (h3 < 0.05) tall *= 2.1;
      // the car presses it down
      float pressed = smoothstep(2.6, 1.1, distance(at, uCar.xz)) * step(abs(uCar.y - y), 2.5);
      tall *= keep * (1.0 - 0.75 * pressed);
      float lean = 0.35 + 0.5 * fract(h4 * 7.0 + position.z * 0.37);
      float gust = 0.55 + 0.45 * sin(uTime * 0.7 + dot(fixedAt, vec2(0.05, 0.031)));
      vec2 wind = vec2(0.9, 0.45) * gust * (0.16 + 0.1 * sin(uTime * 2.3 + h2 * 6.28 + fixedAt.x * 0.4));
      p.xz += out2 * (0.03 + 0.11 * fract(position.z * 0.618 + h1)) * (0.7 + 0.5 * uStep);
      p.xz += (out2 * lean + wind) * tall * up * up;
      p.y += tall * up * (1.0 - 0.18 * up) - 0.015;
      // never thinner than about a pixel, or a lawn far off would crawl
      float wide = max(0.0105, dist * 0.00095) * (1.0 - 0.72 * up);
      p.xz += vec2(-out2.y, out2.x) * position.x * wide;
      pigment = ground * vec3(1.0, 0.97, 0.94) * mix(0.46, 1.3, up) * (0.84 + 0.34 * h3 / max(uThick, 0.01));
      pigment *= mix(vec3(1.0), vec3(1.16, 1.02, 0.72), 0.35 * h5 * up + 0.5 * uSeason.z * patchy);
    #elif PLANT == 1
      float bloom = 0.85 * uSeason.x + uSeason.y + 0.22 * uSeason.z;
      if (green < 0.5 || verge || snowed > 0.1 || h5 > bloom * smoothstep(0.5, 0.72, patchy)) { gone(); return; }
      float tall = mix(0.2, 0.38, h4) * keep;
      vec2 sway = vec2(0.9, 0.45) * 0.05 * sin(uTime * 1.7 + h2 * 6.28);
      vec3 toEye = normalize(uCameraPos - root), side = normalize(vec3(toEye.z, 0.0, -toEye.x) + 1e-5);
      float head = position.z;
      vUv = position.xy;
      if (head > 0.5) {
        float r = (0.036 + 0.03 * h1) * keep + dist * 0.0009;
        p += vec3(sway.x, tall, sway.y) + (side * position.x + normalize(vec3(-toEye.x * 0.4, 1.0, -toEye.z * 0.4)) * position.y) * r;
        float k = fract(broad * 7.0 + 0.25 * h2);
        pigment = k < 0.35 ? vec3(0.97, 0.96, 0.92) : k < 0.55 ? vec3(0.98, 0.83, 0.24) : k < 0.72 ? vec3(0.62, 0.46, 0.86) : k < 0.86 ? vec3(0.93, 0.34, 0.26) : vec3(0.95, 0.6, 0.75);
        vForm = vec2(1.0, h4);
      } else {
        p += vec3(sway.x, tall, sway.y) * (position.y * 0.5 + 0.5) + side * position.x * max(0.003, dist * 0.0006);
        pigment = ground * 0.8;
      }
    #else
      // lying about: leaves, most of them in autumn, and pebbles off the paved ground
      float fallen = 0.05 * uSeason.x + 0.045 * uSeason.y + 0.9 * uSeason.z + 0.2 * uSeason.w;
      fallen *= here.w > 2.5 && here.w < 3.5 ? 0.3 : 1.0;
      // the wind sweeps them into drifts
      bool leaf = h5 < fallen * smoothstep(0.3, 0.66, patchy) && snowed < 0.3;
      bool stone = !leaf && h5 > (green > 0.5 ? 0.972 : 0.985) && here.w < 2.5;
      if (!leaf && !stone) { gone(); return; }
      float turn = h4 * 6.2832, r = (leaf ? mix(0.035, 0.07, h1) : mix(0.02, 0.055, h2)) * keep;
      vec2 q = mat2(cos(turn), sin(turn), -sin(turn), cos(turn)) * position.xy;
      p += vec3(q.x, 0.0, q.y) * r;
      p.y += 0.012 + (leaf ? 0.4 * r * abs(position.x) * h2 : 0.35 * r) + (green > 0.5 ? 0.03 : 0.0);
      vUv = position.xy;
      vForm = vec2(leaf ? 2.0 : 3.0, h4);
      float k = fract(h1 * 5.0 + broad);
      pigment = leaf ? (k < 0.3 ? vec3(0.86, 0.55, 0.16) : k < 0.55 ? vec3(0.74, 0.31, 0.13) : k < 0.8 ? vec3(0.8, 0.67, 0.28) : vec3(0.47, 0.33, 0.2))
        : mix(vec3(0.52, 0.5, 0.47), vec3(0.68, 0.65, 0.6), h1);
      pigment *= leaf ? mix(1.0, 0.72, uSeason.w) : 1.0;
    #endif
    // lit as the ground under it is
    float sunSeen = sunShadow(root + vec3(0.0, 0.05, 0.0), n);
    vec3 light = (uAmbient * 0.9 * shadeSky(sunSeen) + uSunColor * 0.55 * max(uSun.y, 0.0) * cloudSun(root) * sunSeen) / 0.91;
    vec3 tone = toLinear(pigment);
    vTone = moonSurface(tone) * light + tone * (headlight(root, n) + uLampColor * here.y * uLampOn * 1.7);
    vWorld = p;
    gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
  }
`;
const PLANT_FRAGMENT = /* glsl */ `
  ${COMMON}
  varying vec3 vTone;
  varying vec2 vUv;
  varying vec3 vWorld;
  flat in vec2 vForm;
  void main() {
    vec3 color = vTone;
    float r = length(vUv);
    if (vForm.x > 2.5) {
      // a pebble: round-shouldered
      if (r > 0.86 + 0.12 * sin(atan(vUv.y, vUv.x) * 3.0 + vForm.y * 20.0)) discard;
      color *= 1.12 - 0.5 * r * r;
    } else if (vForm.x > 1.5) {
      // a leaf: pointed at both ends, a pale rib
      float across = abs(vUv.x) - 0.62 * (1.0 - vUv.y * vUv.y) * (1.0 + 0.16 * sin(vUv.y * 22.0));
      if (across > 0.0) discard;
      color *= mix(1.25, 0.9, smoothstep(0.0, 0.09, abs(vUv.x))) * (0.9 + 0.2 * step(0.0, vUv.x));
    } else if (vForm.x > 0.5) {
      float petal = 0.62 + 0.36 * abs(cos(atan(vUv.y, vUv.x) * 2.5 + vForm.y * 6.0));
      if (r > petal) discard;
      color = r < 0.27 ? vec3(dot(color, vec3(0.33))) * vec3(1.5, 1.1, 0.25) : color * (0.8 + 0.3 * r);
    }
    gl_FragColor = linearToOutputTexel(vec4(fogged(color, vWorld), 1.0));
  }
`;

/** A tuft: `blades` blades of three triangles. */
function tuft(blades: number) {
  const at: number[] = [], index: number[] = [];
  for (let b = 0; b < blades; b++) {
    const i = at.length / 3;
    at.push(-1, 0, b, 1, 0, b, -1, 0.5, b, 1, 0.5, b, 0, 1, b);
    index.push(i, i + 1, i + 2, i + 2, i + 1, i + 3, i + 2, i + 3, i + 4);
  }
  return instanced(at, index);
}
const flower = () => instanced([-1, -1, 0, 1, -1, 0, 0, 1, 0, -1, -1, 1, 1, -1, 1, 1, 1, 1, -1, 1, 1], [0, 1, 2, 3, 4, 5, 3, 5, 6]);
const litter = () => instanced([-1, -1, 0, 0, -1, 0, 0, 1, 0, -1, 1, 0, 1, -1, 0, 1, 1, 0], [0, 1, 2, 0, 2, 3, 1, 4, 5, 1, 5, 2]);
function instanced(at: number[], index: number[]) {
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(at), 3));
  g.setIndex(index);
  return g;
}

type Bed = { mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>; step: number; reach: number; side: number };
/** A tile's surfaces, as the map draws them: what kind each is, and its street-light map. */
export type CoverSurface = { mesh: THREE.Mesh; kind: 'ground' | 'overlay' | 'water' | 'road'; lamp: THREE.Texture | null };

/** lifts the surfaces' own orders (-4 the land … -0.95 the road paint) to 0 and over */
const MAP_ORDER = 10;
/** the eye may go this far (m) before the map is drawn again round it */
const MARGIN = 14;

export class GroundCover {
  readonly root = new THREE.Group();
  private readonly target: THREE.WebGLRenderTarget;
  private readonly mapAt = { value: new THREE.Vector3(NaN, NaN, 1) };
  private readonly level = { value: 0 };
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.Camera();
  private readonly mapMaterials: Record<CoverSurface['kind'], THREE.ShaderMaterial>;
  private readonly beds: Bed[] = [];
  private drawnRevision = -1;
  private drawnAt = -Infinity;
  private readonly clear = new THREE.Color();

  private readonly uniforms: BaseUniforms;
  readonly radius: number;
  readonly density: number;

  constructor(uniforms: BaseUniforms, radius: number, density: number) {
    this.uniforms = uniforms;
    this.radius = radius;
    this.density = density;
    this.root.name = 'ground cover';
    this.root.visible = false;
    const size = radius > 60 ? 1024 : 512;
    this.target = new THREE.WebGLRenderTarget(size, size, { type: THREE.FloatType, format: THREE.RGBAFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false, generateMipmaps: false });
    this.mapAt.value.z = radius + MARGIN + 2;
    const map = (define?: string) => new THREE.ShaderMaterial({
      uniforms: { uExag: uniforms.uExag, uTileSpan: uniforms.uTileSpan, uMapAt: this.mapAt, uMapLevel: this.level, ...lampMapUniform() },
      vertexShader: MAP_VERTEX, fragmentShader: MAP_FRAGMENT, defines: define ? { [define]: '' } : {},
      depthTest: false, depthWrite: false, side: THREE.DoubleSide, blending: THREE.NoBlending, toneMapped: false,
      defaultAttributeValues: { color: [1, 1, 1], uv: [0, 0], uv1: [0, 0], aEdge: [0] } as never,
    });
    this.mapMaterials = { ground: map(), overlay: map('OVERLAY'), water: map('WATER'), road: map('ROAD') };
    this.scene.matrixWorldAutoUpdate = false;
    const near = Math.min(30, radius * 0.42);
    const step = density >= 1 ? 0.34 : 0.5;
    this.plant(0, tuft(7), step, [-1, 0, near * 0.72, near], 0.95);
    this.plant(0, tuft(5), step * 2.5, [near * 0.72, near, radius * 0.7, radius], 0.95);
    this.plant(1, flower(), step * 1.25, [-1, 0, radius * 0.45, radius * 0.6], 0.8);
    this.plant(2, litter(), step * 0.95, [-1, 0, radius * 0.4, radius * 0.55], 0.9);
  }

  private plant(kind: 0 | 1 | 2, geometry: THREE.InstancedBufferGeometry, step: number, ring: [number, number, number, number], thick: number) {
    const reach = ring[3], side = Math.ceil(reach * 2 / step) + 1;
    geometry.instanceCount = side * side;
    const material = new THREE.ShaderMaterial({
      name: `GroundCover${kind}`,
      uniforms: {
        ...this.uniforms, uSeason: seasonWeights, uSnow: snowCover, uTime: worldTime, uMap: { value: this.target.texture }, uMapAt: this.mapAt, uMapLevel: this.level,
        uSide: { value: side }, uBase: { value: new THREE.Vector2() }, uStart: { value: new THREE.Vector2() }, uStep: { value: step }, uRing: { value: new THREE.Vector4(...ring) }, uThick: { value: thick },
      },
      defines: { PLANT: kind },
      vertexShader: PLANT_VERTEX, fragmentShader: PLANT_FRAGMENT, side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.frustumCulled = false;
    mesh.matrixAutoUpdate = false;
    // after the houses, which hide some of it, and before the ground it hides (opaqueOrder.ts)
    mesh.renderOrder = 0.5;
    this.root.add(mesh);
    this.beds.push({ mesh, step, reach, side });
  }

  /** The scene's metres moved under it: the map no longer fits. */
  invalidate() { this.drawnRevision = -1; }

  /**
   * Place the beds round the eye and, when it has moved on or the tiles changed, draw the map anew.
   * `surfaces` is asked for only then.
   */
  update(renderer: THREE.WebGLRenderer, shown: boolean, revision: number, surfaces: () => CoverSurface[]) {
    this.root.visible = shown;
    if (!shown) return;
    const eye = this.uniforms.uCameraPos.value, now = performance.now(), at = this.mapAt.value;
    const moved = Math.max(Math.abs(eye.x - at.x), Math.abs(eye.z - at.y));
    if (!(moved < MARGIN) || this.drawnRevision !== revision && now - this.drawnAt > 250 || now - this.drawnAt > 2000 || this.drawnRevision < 0) {
      this.drawMap(renderer, surfaces(), eye);
      this.drawnRevision = revision;
      this.drawnAt = now;
    }
    const { x, y, scale } = groundAnchor();
    for (const { mesh, step, reach } of this.beds) {
      const u = mesh.material.uniforms;
      const cx = Math.floor((eye.x * scale + x - reach * scale) / step), cy = Math.floor((eye.z * scale + y - reach * scale) / step);
      u.uBase.value.set(((cx % 4096) + 4096) % 4096, ((cy % 4096) + 4096) % 4096);
      u.uStart.value.set((cx * step - x) / scale, (cy * step - y) / scale);
      u.uStep.value = step / scale;
    }
  }

  private drawMap(renderer: THREE.WebGLRenderer, surfaces: CoverSurface[], eye: THREE.Vector3) {
    this.mapAt.value.set(eye.x, eye.z, this.mapAt.value.z);
    this.level.value = Math.round(eye.y);
    for (const { mesh, kind, lamp } of surfaces) {
      const material = this.mapMaterials[kind];
      const twin = new THREE.Mesh(mesh.geometry, material);
      twin.matrixAutoUpdate = twin.matrixWorldAutoUpdate = false;
      twin.matrixWorld.copy(mesh.matrixWorld);
      twin.frustumCulled = false;
      // painted from the land up, without depth: from 0 on nothing is reordered (opaqueOrder.ts draws the
      // scene's ground, below 0, from the streets down, and here the land would cover them)
      twin.renderOrder = mesh.renderOrder + MAP_ORDER;
      twin.onBeforeRender = () => {
        material.uniforms.uLampMap.value = lamp;
        material.uniformsNeedUpdate = true;
      };
      this.scene.add(twin);
    }
    const bound = renderer.getRenderTarget(), auto = renderer.autoClear, alpha = renderer.getClearAlpha();
    renderer.getClearColor(this.clear);
    renderer.setRenderTarget(this.target);
    renderer.setClearColor(0x000000, 0);
    renderer.clear(true, false, false);
    renderer.autoClear = false;
    renderer.render(this.scene, this.camera);
    renderer.autoClear = auto;
    renderer.setClearColor(this.clear, alpha);
    renderer.setRenderTarget(bound);
    this.scene.clear();
    coverMap.uCoverMap.value = this.target.texture;
    coverMap.uCoverAt.value.copy(this.mapAt.value);
    coverMap.uCoverLevel.value = this.level.value;
  }

  dispose() {
    this.root.removeFromParent();
    coverMap.uCoverMap.value = null;
    this.target.dispose();
    for (const { mesh } of this.beds) { mesh.geometry.dispose(); mesh.material.dispose(); }
    for (const material of Object.values(this.mapMaterials)) material.dispose();
  }
}
