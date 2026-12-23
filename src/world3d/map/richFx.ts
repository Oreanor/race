import * as THREE from 'three';
import { MIRROR_SKY } from './screenMirror.ts';

// The passes High and Ultra add between the scene and the last pass (postFx):
//  · the frame at half size with each pixel's distance from the eye, kept for the next frame's
//    reflections (screenMirror) and read by the passes below
//  · ambient occlusion from those distances: corners, the foot of a wall, the ground under a car
//  · the sun's shafts past roofs and crowns
//  · a wide glow: a chain of ever smaller pictures in place of one blur
// Nothing here is made or drawn on Medium and Low.

export type RichLook = {
  /** the frame kept for reflections */
  mirror: boolean;
  /** reads round a pixel for ambient occlusion (0: none) */
  occlusion: 0 | 8 | 16;
  shafts: boolean;
  /** how many times the glow is halved */
  glowLevels: number;
};

const QUAD = /* glsl */ `
varying vec2 vUv;
void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

const KEEP = /* glsl */ `
uniform sampler2D uFrame;
uniform sampler2D uDepth;
uniform vec2 uDrawn;
uniform vec2 uLimit;
uniform vec2 uTexel;
uniform mat4 uFromClip;  // clip → scene metres from the eye
varying vec2 vUv;
void main() {
  vec2 uv = min(vUv * uDrawn, uLimit);
  vec3 c = min(texture2D(uFrame, min(uv + uTexel * vec2(-0.5, -0.5), uLimit)).rgb, 12.0)
         + min(texture2D(uFrame, min(uv + uTexel * vec2(0.5, 0.5), uLimit)).rgb, 12.0);
  float depth = texture2D(uDepth, uv).r;
  float far = ${MIRROR_SKY.toFixed(1)};
  if (depth < 0.9999999) {
    vec4 p = uFromClip * vec4(vUv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
    far = min(length(p.xyz / p.w), far * 0.8);
  }
  gl_FragColor = vec4(max(c * 0.5, 0.0), far);
}`;

/** distances alone, whole floats: half floats step by centimetres, and flat walls came out ribbed */
const FAR = /* glsl */ `
uniform sampler2D uDepth;
uniform vec2 uDrawn;
uniform vec2 uLimit;
uniform mat4 uFromClip;
varying vec2 vUv;
void main() {
  float depth = texture2D(uDepth, min(vUv * uDrawn, uLimit)).r;
  vec4 p = uFromClip * vec4(vUv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
  gl_FragColor = vec4(depth < 0.9999999 ? length(p.xyz / p.w) : 1e6, 0.0, 0.0, 1.0);
}`;

/** the eye's ray through a pixel, not of unit length: linear across the picture */
const RAY = /* glsl */ `
uniform vec3 uRay0;
uniform vec3 uRayX;
uniform vec3 uRayY;
uniform sampler2D uFar;
vec3 placeAt(ivec2 at, ivec2 size) {
  at = clamp(at, ivec2(0), size - 1);
  vec2 uv = (vec2(at) + 0.5) / vec2(size);
  return normalize(uRay0 + uRayX * uv.x + uRayY * uv.y) * texelFetch(uFar, at, 0).r;
}`;

const occlusionFragment = (reads: number) => /* glsl */ `
${RAY}
uniform float uPixels;  // pixels to a metre, a metre from the eye
varying vec2 vUv;
void main() {
  ivec2 size = textureSize(uFar, 0);
  ivec2 here = ivec2(gl_FragCoord.xy);
  float dist = texelFetch(uFar, here, 0).r;
  if (dist > 320.0) { gl_FragColor = vec4(1.0); return; }
  vec3 p = placeAt(here, size);
  // the slope from the nearer neighbour on each side: the farther one may be another thing
  vec3 r = placeAt(here + ivec2(1, 0), size) - p, l = p - placeAt(here - ivec2(1, 0), size);
  vec3 u = placeAt(here + ivec2(0, 1), size) - p, d = p - placeAt(here - ivec2(0, 1), size);
  vec3 dx = dot(r, r) < dot(l, l) ? r : l, dy = dot(u, u) < dot(d, d) ? u : d;
  vec3 n = normalize(cross(dx, dy));
  if (dot(n, p) > 0.0) n = -n;
  // a hand's breadth to a storey: the reach grows with the distance, so far streets keep theirs
  float reach = clamp(dist * 0.045, 0.7, 4.5);
  float pixels = min(reach * uPixels / dist, 0.16 * float(size.y));
  if (pixels < 1.5) { gl_FragColor = vec4(1.0); return; }
  ivec2 cell = here & 3;
  float turn = float((cell.x * 5 + cell.y * 9) & 15) * 0.392699;
  float sum = 0.0;
  for (int i = 0; i < ${reads}; i++) {
    float k = (float(i) + 0.5) / ${reads.toFixed(1)};
    float a = float(i) * 2.399963 + turn;
    vec3 v = placeAt(here + ivec2(vec2(cos(a), sin(a)) * pixels * k), size) - p;
    float vv = dot(v, v), up = dot(v, n);
    float inside = max(1.0 - vv / (reach * reach), 0.0);
    sum += inside * max(up - 0.0012 * dist - 0.02, 0.0) / sqrt(vv + 0.0004);
  }
  float open = clamp(1.0 - 2.3 * sum / ${reads.toFixed(1)}, 0.0, 1.0);
  open = mix(open, 1.0, smoothstep(180.0, 320.0, dist));
  gl_FragColor = vec4(vec3(open), 1.0);
}`;

const OCCLUSION_BLUR = /* glsl */ `
uniform sampler2D uSource;
uniform sampler2D uFar;
varying vec2 vUv;
void main() {
  // the sixteen turns of the pattern averaged out, on this surface only
  ivec2 here = ivec2(gl_FragCoord.xy), size = textureSize(uFar, 0);
  float mine = texelFetch(uFar, here, 0).r;
  float sum = 0.0, weight = 0.0;
  for (int y = -2; y < 2; y++) for (int x = -2; x < 2; x++) {
    ivec2 at = clamp(here + ivec2(x, y), ivec2(0), size - 1);
    float w = 1.0 / (1.0 + 60.0 * abs(texelFetch(uFar, at, 0).r - mine) / max(mine * 0.2, 0.5));
    sum += w * texelFetch(uSource, at, 0).r;
    weight += w;
  }
  gl_FragColor = vec4(vec3(sum / weight), 1.0);
}`;

const SHAFTS = /* glsl */ `
uniform sampler2D uKept;
uniform vec4 uSunAt;    // place in the picture (0 … 1), the picture's shape, strength
uniform vec3 uSunTone;
varying vec2 vUv;
void main() {
  vec2 toSun = uSunAt.xy - vUv;
  float off = length(toSun * vec2(uSunAt.z, 1.0));
  float fall = exp(-off * 2.1);
  if (fall < 0.03) { gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); return; }
  float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  float sum = 0.0, all = 0.0;
  for (int i = 0; i < 28; i++) {
    float t = (float(i) + jitter) / 28.0;
    float w = 1.0 - 0.72 * t;
    vec2 at = vUv + toSun * t * 0.94;
    all += w;
    if (at.x < 0.0 || at.y < 0.0 || at.x > 1.0 || at.y > 1.0) { sum += w * 0.4; continue; }
    sum += w * step(${(MIRROR_SKY * 0.9).toFixed(1)}, textureLod(uKept, at, 0.0).a);
  }
  float lit = sum / all;
  // what is open all the way is only the sky's own glare: the shafts are what is left between things
  gl_FragColor = vec4(uSunTone * uSunAt.w * fall * lit * lit, 1.0);
}`;

const DOWN = /* glsl */ `
uniform sampler2D uSource;
varying vec2 vUv;
void main() {
  // thirteen reads (Jimenez): a small bright thing does not flicker as it crosses the pixels
  vec2 t = 1.0 / vec2(textureSize(uSource, 0));
  vec3 c = texture2D(uSource, vUv).rgb * 0.125;
  c += 0.125 * (texture2D(uSource, vUv + t * vec2(-1.0, -1.0)).rgb + texture2D(uSource, vUv + t * vec2(1.0, -1.0)).rgb
    + texture2D(uSource, vUv + t * vec2(-1.0, 1.0)).rgb + texture2D(uSource, vUv + t * vec2(1.0, 1.0)).rgb);
  c += 0.0625 * (texture2D(uSource, vUv + t * vec2(-2.0, 0.0)).rgb + texture2D(uSource, vUv + t * vec2(2.0, 0.0)).rgb
    + texture2D(uSource, vUv + t * vec2(0.0, -2.0)).rgb + texture2D(uSource, vUv + t * vec2(0.0, 2.0)).rgb);
  c += 0.03125 * (texture2D(uSource, vUv + t * vec2(-2.0, -2.0)).rgb + texture2D(uSource, vUv + t * vec2(2.0, -2.0)).rgb
    + texture2D(uSource, vUv + t * vec2(-2.0, 2.0)).rgb + texture2D(uSource, vUv + t * vec2(2.0, 2.0)).rgb);
  gl_FragColor = vec4(c, 1.0);
}`;

const UP = /* glsl */ `
uniform sampler2D uSource;
uniform float uShare;
varying vec2 vUv;
void main() {
  vec2 t = 1.0 / vec2(textureSize(uSource, 0));
  vec3 c = texture2D(uSource, vUv).rgb * 0.25;
  c += 0.125 * (texture2D(uSource, vUv + vec2(-t.x, 0.0)).rgb + texture2D(uSource, vUv + vec2(t.x, 0.0)).rgb
    + texture2D(uSource, vUv + vec2(0.0, -t.y)).rgb + texture2D(uSource, vUv + vec2(0.0, t.y)).rgb);
  c += 0.0625 * (texture2D(uSource, vUv - t).rgb + texture2D(uSource, vUv + t).rgb
    + texture2D(uSource, vUv + vec2(-t.x, t.y)).rgb + texture2D(uSource, vUv + vec2(t.x, -t.y)).rgb);
  gl_FragColor = vec4(c, uShare);
}`;

type Pass = (renderer: THREE.WebGLRenderer, material: THREE.ShaderMaterial, target: THREE.WebGLRenderTarget | null) => void;

export class RichFx {
  private kept: THREE.WebGLRenderTarget | null = null;
  private rawOcclusion: THREE.WebGLRenderTarget | null = null;
  private occlusion: THREE.WebGLRenderTarget | null = null;
  private shafts: THREE.WebGLRenderTarget | null = null;
  private glow: THREE.WebGLRenderTarget[] = [];
  private readonly rays = { uRay0: { value: new THREE.Vector3() }, uRayX: { value: new THREE.Vector3() }, uRayY: { value: new THREE.Vector3() } };
  private readonly source = { value: null as THREE.Texture | null };
  private readonly keptMap = { value: null as THREE.Texture | null };
  private far: THREE.WebGLRenderTarget | null = null;
  private readonly farMap = { value: null as THREE.Texture | null };
  private readonly keep: THREE.ShaderMaterial;
  private readonly measure: THREE.ShaderMaterial;
  private readonly occlude: THREE.ShaderMaterial | null;
  private readonly occlusionBlur: THREE.ShaderMaterial;
  private readonly shaft: THREE.ShaderMaterial;
  private readonly down: THREE.ShaderMaterial;
  private readonly up: THREE.ShaderMaterial;
  /** the sun in the picture: place, shape, strength (0: no shafts this frame) */
  readonly sun = new THREE.Vector4();
  readonly sunTone = new THREE.Color();

  readonly look: RichLook;

  constructor(look: RichLook) {
    this.look = look;
    const make = (fragmentShader: string, uniforms: Record<string, THREE.IUniform>, more: THREE.ShaderMaterialParameters = {}) =>
      new THREE.ShaderMaterial({ vertexShader: QUAD, fragmentShader, uniforms, depthTest: false, depthWrite: false, toneMapped: false, ...more });
    this.keep = make(KEEP, { uFrame: { value: null }, uDepth: { value: null }, uDrawn: { value: new THREE.Vector2(1, 1) }, uLimit: { value: new THREE.Vector2(1, 1) }, uTexel: { value: new THREE.Vector2() }, uFromClip: { value: new THREE.Matrix4() } });
    this.measure = make(FAR, this.keep.uniforms);
    this.occlude = look.occlusion ? make(occlusionFragment(look.occlusion), { ...this.rays, uFar: this.farMap, uPixels: { value: 1 } }) : null;
    this.occlusionBlur = make(OCCLUSION_BLUR, { uSource: this.source, uFar: this.farMap });
    this.shaft = make(SHAFTS, { uKept: this.keptMap, uSunAt: { value: this.sun }, uSunTone: { value: this.sunTone } });
    this.down = make(DOWN, { uSource: this.source });
    this.up = make(UP, { uSource: this.source, uShare: { value: 0.5 } }, { transparent: true, blending: THREE.NormalBlending });
  }

  /** The frame as kept for the next one's reflections (null until drawn). */
  get picture() { return this.kept?.texture ?? null; }
  get occlusionMap() { return this.look.occlusion ? this.occlusion?.texture ?? null : null; }
  get shaftMap() { return this.look.shafts && this.sun.w > 0 ? this.shafts?.texture ?? null : null; }

  private ensure(width: number, height: number) {
    const w = Math.max(2, width >> 1), h = Math.max(2, height >> 1);
    if (this.kept?.width === w && this.kept.height === h) return;
    this.disposeTargets();
    const plain = { depthBuffer: false, stencilBuffer: false };
    this.kept = new THREE.WebGLRenderTarget(w, h, { ...plain, type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter });
    this.kept.texture.name = 'kept frame';
    if (this.look.occlusion) {
      this.far = new THREE.WebGLRenderTarget(w, h, { ...plain, format: THREE.RedFormat, type: THREE.FloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
      this.rawOcclusion = new THREE.WebGLRenderTarget(w, h, { ...plain, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
      this.occlusion = new THREE.WebGLRenderTarget(w, h, { ...plain, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
    }
    if (this.look.shafts) this.shafts = new THREE.WebGLRenderTarget(Math.max(2, w >> 1), Math.max(2, h >> 1), { ...plain, type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
  }

  /**
   * Keep the frame and work out what the last pass lays over it. `toClip` is the scene's
   * metres → clip space this frame was drawn with, `eye` where it was drawn from.
   */
  draw(renderer: THREE.WebGLRenderer, pass: Pass, frame: THREE.WebGLRenderTarget, drawn: THREE.Vector2, limit: THREE.Vector2, toClip: THREE.Matrix4, eye: THREE.Vector3) {
    if (!frame.depthTexture || !renderer.extensions.has('EXT_color_buffer_float')) return false;
    this.ensure(frame.width, frame.height);
    const kept = this.kept!, keep = this.keep.uniforms;
    // from the eye, not from the scene's origin a few kilometres off: the digits go to the near things
    const fromClip = (keep.uFromClip.value as THREE.Matrix4).makeTranslation(eye.x, eye.y, eye.z).premultiply(toClip).invert();
    const corner = (x: number, y: number) => {
      const p = new THREE.Vector4(x, y, 0, 1).applyMatrix4(fromClip);
      return new THREE.Vector3(p.x, p.y, p.z).divideScalar(p.w);
    };
    const low = corner(-1, -1);
    this.rays.uRay0.value.copy(low);
    this.rays.uRayX.value.copy(corner(1, -1).sub(low));
    this.rays.uRayY.value.copy(corner(-1, 1).sub(low));
    keep.uFrame.value = frame.texture;
    keep.uDepth.value = frame.depthTexture;
    keep.uDrawn.value.copy(drawn);
    keep.uLimit.value.copy(limit);
    keep.uTexel.value.set(1 / frame.width, 1 / frame.height);
    pass(renderer, this.keep, kept);
    this.keptMap.value = kept.texture;
    if (this.occlude) {
      pass(renderer, this.measure, this.far);
      this.farMap.value = this.far!.texture;
      const middle = low.clone().addScaledVector(this.rays.uRayX.value, 0.5).addScaledVector(this.rays.uRayY.value, 0.5);
      this.occlude.uniforms.uPixels.value = kept.height * middle.length() / this.rays.uRayY.value.length();
      pass(renderer, this.occlude, this.rawOcclusion);
      this.source.value = this.rawOcclusion!.texture;
      pass(renderer, this.occlusionBlur, this.occlusion);
    }
    if (this.look.shafts && this.sun.w > 0) pass(renderer, this.shaft, this.shafts);
    return true;
  }

  /** Spread the bright parts in `first` over the picture: down a chain of halves and back up. */
  spread(renderer: THREE.WebGLRenderer, pass: Pass, first: THREE.WebGLRenderTarget) {
    const levels = this.look.glowLevels;
    if (this.glow[0] && (this.glow[0].width !== first.width >> 1 || this.glow[0].height !== first.height >> 1)) this.disposeGlow();
    if (!this.glow.length) {
      let w = first.width >> 1, h = first.height >> 1;
      for (let i = 0; i < levels && w > 3 && h > 3; i++, w >>= 1, h >>= 1) {
        this.glow.push(new THREE.WebGLRenderTarget(w, h, { depthBuffer: false, type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter }));
      }
    }
    let from = first;
    for (const target of this.glow) {
      this.source.value = from.texture;
      pass(renderer, this.down, target);
      from = target;
    }
    for (let i = this.glow.length - 1; i >= 0; i--) {
      this.source.value = this.glow[i].texture;
      // each step up takes more of the wider glow: a tight core and a long soft skirt
      this.up.uniforms.uShare.value = i === 0 ? 0.6 : 0.5;
      pass(renderer, this.up, i === 0 ? first : this.glow[i - 1]);
    }
  }

  private disposeGlow() {
    for (const target of this.glow) target.dispose();
    this.glow = [];
  }

  private disposeTargets() {
    for (const target of [this.kept, this.far, this.rawOcclusion, this.occlusion, this.shafts]) target?.dispose();
    this.kept = this.far = this.rawOcclusion = this.occlusion = this.shafts = null;
  }

  dispose() {
    this.disposeTargets();
    this.disposeGlow();
    for (const m of [this.keep, this.measure, this.occlude, this.occlusionBlur, this.shaft, this.down, this.up]) m?.dispose();
  }
}
