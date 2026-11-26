import * as THREE from 'three';

// The last step of a frame, over everything drawn (the world and every layer on top):
// the picture is copied into a texture and comes back filmic —
//  · ACES tone mapping on linear colour: deeper shadows, highlights that roll off softly
//  · bloom: what is bright (lamps, lit windows, headlights, the sun's glare) is cut out,
//    blurred at quarter size and laid back over — strong at night, a touch by day
//  · a faint vignette.
// Edges are already smoothed by the canvas MSAA, so no FXAA pass.

const VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

const BRIGHT = /* glsl */ `
uniform sampler2D uFrame;
uniform vec2 uTexel;
uniform float uThreshold;
varying vec2 vUv;
void main() {
  // four taps: a little box filter on the way down to quarter size
  vec3 c = texture2D(uFrame, vUv + uTexel * vec2(-1.0, -1.0)).rgb
         + texture2D(uFrame, vUv + uTexel * vec2( 1.0, -1.0)).rgb
         + texture2D(uFrame, vUv + uTexel * vec2(-1.0,  1.0)).rgb
         + texture2D(uFrame, vUv + uTexel * vec2( 1.0,  1.0)).rgb;
  c *= 0.25;
  float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
  gl_FragColor = vec4(c * smoothstep(uThreshold, uThreshold + 0.2, lum), 1.0);
}`;

const BLUR = /* glsl */ `
uniform sampler2D uSource;
uniform vec2 uStep;
varying vec2 vUv;
void main() {
  // 9-tap Gaussian along one axis
  vec3 c = texture2D(uSource, vUv).rgb * 0.2270270;
  c += (texture2D(uSource, vUv + uStep * 1.3846154).rgb + texture2D(uSource, vUv - uStep * 1.3846154).rgb) * 0.3162162;
  c += (texture2D(uSource, vUv + uStep * 3.2307692).rgb + texture2D(uSource, vUv - uStep * 3.2307692).rgb) * 0.0702703;
  gl_FragColor = vec4(c, 1.0);
}`;

const FINAL = /* glsl */ `
uniform sampler2D uFrame;
uniform sampler2D uBloom;
uniform float uExposure;
uniform float uBloomStrength;
uniform float uVignette;
uniform mat3 uSaturate;
uniform float uContrast;
uniform mat3 uSepia;
uniform mat3 uHue;
uniform float uBrightness;
varying vec2 vUv;
vec3 aces(vec3 x) {
  // Narkowicz's fit of the ACES filmic curve
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}
void main() {
  vec3 c = texture2D(uFrame, vUv).rgb;
  vec3 lin = pow(c, vec3(2.2)) * uExposure;
  lin += pow(texture2D(uBloom, vUv).rgb, vec3(2.2)) * uBloomStrength;
  vec3 mapped = pow(aces(lin), vec3(1.0 / 2.2));
  float edge = smoothstep(0.55, 1.05, length(vUv - 0.5) * 1.414);
  mapped *= 1.0 - edge * uVignette;
  // the colour grade, step by step as the CSS filter did it (on sRGB values, clamped each
  // step): saturate, contrast, sepia, hue-rotate, brightness
  mapped = clamp(uSaturate * mapped, 0.0, 1.0);
  mapped = clamp((mapped - 0.5) * uContrast + 0.5, 0.0, 1.0);
  mapped = clamp(uSepia * mapped, 0.0, 1.0);
  mapped = clamp(uHue * mapped, 0.0, 1.0);
  mapped = clamp(mapped * uBrightness, 0.0, 1.0);
  gl_FragColor = vec4(mapped, 1.0);
}`;

/** A colour grade in CSS filter terms: saturate(), contrast(), sepia(), hue-rotate() (degrees), brightness(). */
export type Grade = { saturate: number; contrast: number; sepia: number; hue: number; brightness: number };

/** The grade as a CSS filter, for when the post pass is off and the compositor does it. */
export function gradeFilter(g: Grade) {
  return `saturate(${g.saturate.toFixed(3)}) contrast(${g.contrast.toFixed(3)}) sepia(${g.sepia.toFixed(3)}) hue-rotate(${g.hue.toFixed(1)}deg) brightness(${g.brightness.toFixed(3)})`;
}

export class PostFx {
  enabled = true;
  private frame: THREE.FramebufferTexture | null = null;
  private bloomA: THREE.WebGLRenderTarget | null = null;
  private bloomB: THREE.WebGLRenderTarget | null = null;
  private readonly size = new THREE.Vector2();
  private readonly origin = new THREE.Vector2();
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly quad: THREE.Mesh;
  private readonly bright = this.material(BRIGHT, { uFrame: { value: null }, uTexel: { value: new THREE.Vector2() }, uThreshold: { value: 0.8 } });
  private readonly blur = this.material(BLUR, { uSource: { value: null }, uStep: { value: new THREE.Vector2() } });
  private readonly final = this.material(FINAL, {
    uFrame: { value: null }, uBloom: { value: null },
    uExposure: { value: 0.92 }, uBloomStrength: { value: 0.3 }, uVignette: { value: 0.06 },
    uSaturate: { value: new THREE.Matrix3() }, uContrast: { value: 1 }, uSepia: { value: new THREE.Matrix3() },
    uHue: { value: new THREE.Matrix3() }, uBrightness: { value: 1 },
  });

  /**
   * The colour grade, done here instead of by a CSS filter on the canvas: the filter made
   * the compositor draw the whole canvas once more every frame. Same matrices and order
   * as the CSS filter functions (Filter Effects spec), on the same sRGB values.
   */
  setGrade(grade: Grade) {
    const u = this.final.uniforms;
    // as the CSS string has them, so both ways match
    const r = (v: number, d = 3) => Number(v.toFixed(d));
    const s = r(grade.saturate), a = 1 - r(grade.sepia), h = r(grade.hue, 1) * Math.PI / 180;
    const cos = Math.cos(h), sin = Math.sin(h);
    (u.uSaturate.value as THREE.Matrix3).set(
      0.213 + 0.787 * s, 0.715 - 0.715 * s, 0.072 - 0.072 * s,
      0.213 - 0.213 * s, 0.715 + 0.285 * s, 0.072 - 0.072 * s,
      0.213 - 0.213 * s, 0.715 - 0.715 * s, 0.072 + 0.928 * s,
    );
    u.uContrast.value = r(grade.contrast);
    (u.uSepia.value as THREE.Matrix3).set(
      0.393 + 0.607 * a, 0.769 - 0.769 * a, 0.189 - 0.189 * a,
      0.349 - 0.349 * a, 0.686 + 0.314 * a, 0.168 - 0.168 * a,
      0.272 - 0.272 * a, 0.534 - 0.534 * a, 0.131 + 0.869 * a,
    );
    (u.uHue.value as THREE.Matrix3).set(
      0.213 + cos * 0.787 - sin * 0.213, 0.715 - cos * 0.715 - sin * 0.715, 0.072 - cos * 0.072 + sin * 0.928,
      0.213 - cos * 0.213 + sin * 0.143, 0.715 + cos * 0.285 + sin * 0.140, 0.072 - cos * 0.072 - sin * 0.283,
      0.213 - cos * 0.213 - sin * 0.787, 0.715 - cos * 0.715 + sin * 0.715, 0.072 + cos * 0.928 + sin * 0.072,
    );
    u.uBrightness.value = r(grade.brightness);
  }

  constructor() {
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.final);
    this.quad.frustumCulled = false;
    this.scene.add(this.quad);
  }

  private material(fragmentShader: string, uniforms: Record<string, THREE.IUniform>) {
    return new THREE.ShaderMaterial({ vertexShader: VERTEX, fragmentShader, uniforms, depthTest: false, depthWrite: false, toneMapped: false });
  }

  private ensure(width: number, height: number) {
    if (this.frame && this.frame.image.width === width && this.frame.image.height === height) return;
    this.frame?.dispose();
    this.bloomA?.dispose();
    this.bloomB?.dispose();
    this.frame = new THREE.FramebufferTexture(width, height);
    this.frame.minFilter = THREE.LinearFilter;
    this.frame.magFilter = THREE.LinearFilter;
    const qw = Math.max(1, Math.floor(width / 4)), qh = Math.max(1, Math.floor(height / 4));
    const opts = { depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, type: THREE.HalfFloatType };
    this.bloomA = new THREE.WebGLRenderTarget(qw, qh, opts);
    this.bloomB = new THREE.WebGLRenderTarget(qw, qh, opts);
  }

  private pass(renderer: THREE.WebGLRenderer, material: THREE.ShaderMaterial, target: THREE.WebGLRenderTarget | null) {
    this.quad.material = material;
    renderer.setRenderTarget(target);
    renderer.render(this.scene, this.camera);
  }

  /** Over what is on the canvas now. `night` 0 … 1: more bloom after dark. */
  render(renderer: THREE.WebGLRenderer, night: number) {
    if (!this.enabled) return;
    renderer.getDrawingBufferSize(this.size);
    const width = Math.floor(this.size.x), height = Math.floor(this.size.y);
    if (width < 2 || height < 2) return;
    this.ensure(width, height);
    const frame = this.frame!, a = this.bloomA!, b = this.bloomB!;
    const autoClear = renderer.autoClear;
    renderer.autoClear = false;
    renderer.setRenderTarget(null);
    renderer.copyFramebufferToTexture(frame, this.origin);
    // bright parts, down to a quarter
    this.bright.uniforms.uFrame.value = frame;
    (this.bright.uniforms.uTexel.value as THREE.Vector2).set(1 / width, 1 / height);
    this.bright.uniforms.uThreshold.value = 0.82 - night * 0.22;
    this.pass(renderer, this.bright, a);
    // blur: across, then down
    this.blur.uniforms.uSource.value = a.texture;
    (this.blur.uniforms.uStep.value as THREE.Vector2).set(1 / a.width, 0);
    this.pass(renderer, this.blur, b);
    this.blur.uniforms.uSource.value = b.texture;
    (this.blur.uniforms.uStep.value as THREE.Vector2).set(0, 1 / a.height);
    this.pass(renderer, this.blur, a);
    // back onto the canvas, tone mapped with the glow
    this.final.uniforms.uFrame.value = frame;
    this.final.uniforms.uBloom.value = a.texture;
    this.final.uniforms.uBloomStrength.value = 0.22 + night * 0.55;
    this.pass(renderer, this.final, null);
    renderer.autoClear = autoClear;
  }

  dispose() {
    this.frame?.dispose();
    this.bloomA?.dispose();
    this.bloomB?.dispose();
    this.quad.geometry.dispose();
    for (const m of [this.bright, this.blur, this.final]) m.dispose();
  }
}
