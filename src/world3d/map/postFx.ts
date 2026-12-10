import * as THREE from 'three';

// The frame is drawn off screen, in linear light and with room above white, then comes
// onto the canvas filmic in one last pass:
//  · ACES tone mapping on the real brightness: what is brighter than white (lamps, lit
//    windows, headlights, the sun's glare, fire) rolls off softly instead of being cut at
//    white before the curve ever saw it, as when the picture was copied off an 8-bit canvas
//  · bloom from that brightness: cut out, blurred at quarter size and laid back over —
//    strong at night, a touch by day (off on low quality)
//  · the colour grade, a faint vignette, a dither against banding.
// The off-screen target is multisampled (the canvas is not), and it is drawn into at the
// resolution the frame budget allows while the canvas keeps its size: a slower frame
// shrinks the drawn part of the target (no canvas reallocation, which hitched).
// Multisampling is the first thing a slow frame gives up (setMultisample): four samples a
// pixel were a quarter of a whole frame over a dense city on a laptop's built-in graphics.
// The frame is then drawn plain and its edges are smoothed in the last pass instead.

const VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

// The look was tuned on an 8-bit sRGB canvas read back with a 2.2 power: the same curve on
// the encoded value keeps it, and the encoding goes on above 1 for what used to be cut.
const LOOK = /* glsl */ `
vec3 encoded(vec3 c) {
  return mix(1.055 * pow(max(c, vec3(0.0031308)), vec3(1.0 / 2.4)) - 0.055, c * 12.92, vec3(lessThanEqual(c, vec3(0.0031308))));
}
vec3 look(vec3 c) { return pow(encoded(c), vec3(2.2)); }
`;

const BRIGHT = /* glsl */ `
uniform sampler2D uFrame;
uniform vec2 uTexel;
uniform vec2 uDrawn;
uniform vec2 uLimit;
uniform float uThreshold;
varying vec2 vUv;
${LOOK}
vec3 tap(vec2 at) {
  // a lone very bright pixel (a lamp's core far off) would spread as a blot: held at 8
  return encoded(min(texture2D(uFrame, min(at, uLimit)).rgb, vec3(8.0)));
}
void main() {
  // four taps: a little box filter on the way down to quarter size
  vec2 uv = vUv * uDrawn;
  vec3 c = tap(uv + uTexel * vec2(-1.0, -1.0)) + tap(uv + uTexel * vec2(1.0, -1.0))
         + tap(uv + uTexel * vec2(-1.0, 1.0)) + tap(uv + uTexel * vec2(1.0, 1.0));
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
uniform vec2 uDrawn;
uniform vec2 uLimit;
uniform float uExposure;
uniform float uBloomStrength;
uniform float uVignette;
uniform mat3 uSaturate;
uniform float uContrast;
uniform mat3 uSepia;
uniform mat3 uHue;
uniform float uBrightness;
varying vec2 vUv;
${LOOK}
#ifdef EDGE_SMOOTH
uniform vec2 uTexel;
// Edges smoothed after the fact (FXAA, T. Lottes' console form): where the brightness steps,
// the picture is blended along the step. In light pressed under 1 (c / (1 + luma)), so a
// lamp's core does not smear into a blot, and undone after the blend.
vec3 pressed(vec2 at) {
  vec3 c = texture2D(uFrame, min(at, uLimit)).rgb;
  return c / (1.0 + dot(c, vec3(0.299, 0.587, 0.114)));
}
float lumaOf(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
vec3 frameAt(vec2 uv) {
  vec3 m = pressed(uv);
  float lNW = lumaOf(pressed(uv + uTexel * vec2(-1.0, -1.0)));
  float lNE = lumaOf(pressed(uv + uTexel * vec2(1.0, -1.0)));
  float lSW = lumaOf(pressed(uv + uTexel * vec2(-1.0, 1.0)));
  float lSE = lumaOf(pressed(uv + uTexel * vec2(1.0, 1.0)));
  float lM = lumaOf(m);
  float lMin = min(lM, min(min(lNW, lNE), min(lSW, lSE)));
  float lMax = max(lM, max(max(lNW, lNE), max(lSW, lSE)));
  vec3 result = m;
  // flat places (most of a frame) are left as they are, four reads saved; so are faint
  // steps (a wall's texture, a far window's frame): only what would stair-step is blended
  if (lMax - lMin > max(0.04, lMax * 0.125)) {
    vec2 dir = vec2(-((lNW + lNE) - (lSW + lSE)), (lNW + lSW) - (lNE + lSE));
    float reduce = max((lNW + lNE + lSW + lSE) * 0.03125, 0.0078125);
    dir = clamp(dir / (min(abs(dir.x), abs(dir.y)) + reduce), vec2(-8.0), vec2(8.0)) * uTexel;
    vec3 a = 0.5 * (pressed(uv + dir * (1.0 / 3.0 - 0.5)) + pressed(uv + dir * (2.0 / 3.0 - 0.5)));
    vec3 b = a * 0.5 + 0.25 * (pressed(uv - dir * 0.5) + pressed(uv + dir * 0.5));
    float lB = lumaOf(b);
    result = lB < lMin || lB > lMax ? a : b;
  }
  return result / max(1.0 - lumaOf(result), 1e-3);
}
#else
vec3 frameAt(vec2 uv) { return texture2D(uFrame, uv).rgb; }
#endif
vec3 aces(vec3 x) {
  // Narkowicz's fit of the ACES filmic curve
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}
void main() {
  // up to the last drawn texel: the filter must not reach into what was not drawn
  vec3 lin = look(frameAt(min(vUv * uDrawn, uLimit))) * uExposure;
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
  // under one step of the 8-bit canvas of noise: smooth skies and fog do not band
  float noise = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  gl_FragColor = vec4(mapped + (noise - 0.5) / 255.0, 1.0);
}`;

/** A colour grade in CSS filter terms: saturate(), contrast(), sepia(), hue-rotate() (degrees), brightness(). */
export type Grade = { saturate: number; contrast: number; sepia: number; hue: number; brightness: number };

/**
 * What the frame is drawn into, best first as the GPU allows:
 *  · rgba16f — half floats, smooth to the last step (high quality)
 *  · r11g11b10 — floats in the bytes of an 8-bit target: the same memory traffic as before,
 *    a little coarser (medium and low quality, and high where half floats can't be multisampled)
 *  · srgb8 — no room above white, but linear light and no banding: where neither float
 *    format can be drawn into.
 */
export type SceneFormat = 'rgba16f' | 'r11g11b10' | 'srgb8';

type FormatGl = Pick<WebGL2RenderingContext, 'getInternalformatParameter' | 'RENDERBUFFER' | 'SAMPLES' | 'RGBA16F' | 'R11F_G11F_B10F' | 'SRGB8_ALPHA8'>;

/** The format and the samples (up to 4) the frame is drawn with. */
export function pickSceneFormat(gl: FormatGl, floatRenderable: boolean, precise: boolean): { format: SceneFormat; samples: number } {
  const samplesOf = (internal: number) => {
    try {
      const list = gl.getInternalformatParameter(gl.RENDERBUFFER, internal, gl.SAMPLES) as Int32Array | null;
      return list ? Math.min(4, Math.max(0, ...list)) : 0;
    } catch {
      return 0;
    }
  };
  const order: SceneFormat[] = precise ? ['rgba16f', 'r11g11b10'] : ['r11g11b10', 'rgba16f'];
  if (floatRenderable) {
    for (const format of order) {
      const samples = samplesOf(format === 'rgba16f' ? gl.RGBA16F : gl.R11F_G11F_B10F);
      if (samples >= 4) return { format, samples };
    }
    // floats drawn into without multisampling would lose the smoothed edges: rather 8 bits
  }
  return { format: 'srgb8', samples: samplesOf(gl.SRGB8_ALPHA8) };
}

const TARGET_TYPE: Record<SceneFormat, Pick<THREE.RenderTargetOptions, 'format' | 'type' | 'colorSpace'>> = {
  rgba16f: { format: THREE.RGBAFormat, type: THREE.HalfFloatType },
  r11g11b10: { format: THREE.RGBFormat, type: THREE.UnsignedInt101111Type },
  srgb8: { format: THREE.RGBAFormat, type: THREE.UnsignedByteType, colorSpace: THREE.SRGBColorSpace },
};

/** frames a target of the other kind is kept after a switch (about ten seconds) */
const SPARE_FRAMES = 400;

export class PostFx {
  /** bloom on (the rest of the pass always runs: the frame has to reach the canvas) */
  bloom = true;
  private precise = true;
  private chosen: { format: SceneFormat; samples: number } | null = null;
  /** multisampled while the frame budget allows (setMultisample) */
  private multisample = true;
  private target: THREE.WebGLRenderTarget | null = null;
  /**
   * The target of the other kind (multisampled or plain), kept a while after a switch: a
   * frame time on the edge goes back and forth, and making a target anew is a hitch each time.
   */
  private spare: THREE.WebGLRenderTarget | null = null;
  private spareIdle = 0;
  private bloomA: THREE.WebGLRenderTarget | null = null;
  private bloomB: THREE.WebGLRenderTarget | null = null;
  /** share of the target drawn into this frame (dynamic resolution) */
  private readonly drawn = new THREE.Vector2(1, 1);
  /** the middle of the last drawn texel, in the target's texture coordinates */
  private readonly limit = new THREE.Vector2(1, 1);
  private readonly size = new THREE.Vector2();
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly quad: THREE.Mesh;
  private readonly black = new THREE.DataTexture(new Uint8Array(4), 1, 1);
  private readonly bright = this.material(BRIGHT, { uFrame: { value: null }, uTexel: { value: new THREE.Vector2() }, uDrawn: { value: this.drawn }, uLimit: { value: this.limit }, uThreshold: { value: 0.8 } });
  private readonly blur = this.material(BLUR, { uSource: { value: null }, uStep: { value: new THREE.Vector2() } });
  private readonly final = this.material(FINAL, {
    uFrame: { value: null }, uBloom: { value: null }, uDrawn: { value: this.drawn }, uLimit: { value: this.limit },
    uExposure: { value: 0.92 }, uBloomStrength: { value: 0.3 }, uVignette: { value: 0.06 },
    uSaturate: { value: new THREE.Matrix3() }, uContrast: { value: 1 }, uSepia: { value: new THREE.Matrix3() },
    uHue: { value: new THREE.Matrix3() }, uBrightness: { value: 1 }, uTexel: { value: new THREE.Vector2() },
  });
  /** the same pass with the edges smoothed in it, for a frame drawn without multisampling (the same uniforms) */
  private readonly finalSmooth = this.material(FINAL, this.final.uniforms, { EDGE_SMOOTH: '' });

  constructor() {
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.final);
    this.quad.frustumCulled = false;
    this.scene.add(this.quad);
    this.black.needsUpdate = true;
  }

  /** The format in use (null until the first frame). */
  get format() { return this.chosen?.format ?? null; }

  /** Half floats (true) or the 32-bit float format (false); the target is made anew on change. */
  setPrecise(precise: boolean) {
    if (this.precise === precise) return;
    this.precise = precise;
    this.chosen = null;
    this.target?.dispose();
    this.target = null;
    this.spare?.dispose();
    this.spare = null;
  }

  /**
   * Multisampling on, or off for a frame that does not make its time: the frame is then drawn
   * plain (a quarter of the samples to write and no resolve) and the last pass smooths its edges.
   */
  setMultisample(on: boolean) { this.multisample = on; }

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

  private material(fragmentShader: string, uniforms: Record<string, THREE.IUniform>, defines: Record<string, string> = {}) {
    return new THREE.ShaderMaterial({ vertexShader: VERTEX, fragmentShader, uniforms, defines, depthTest: false, depthWrite: false, toneMapped: false });
  }

  private ensure(renderer: THREE.WebGLRenderer, width: number, height: number) {
    if (!this.chosen) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      this.chosen = pickSceneFormat(gl, renderer.extensions.has('EXT_color_buffer_float'), this.precise);
    }
    const samples = this.multisample ? this.chosen.samples : 0;
    const fits = (target: THREE.WebGLRenderTarget | null) =>
      !!target && target.width === width && target.height === height && target.samples === samples;
    if (!fits(this.target)) {
      // the other kind of the same size steps aside for a while; anything else is done with
      const old = this.target && this.target.width === width && this.target.height === height ? this.target : null;
      if (!old) this.target?.dispose();
      if (this.spare && fits(this.spare)) {
        this.target = this.spare;
      } else {
        this.spare?.dispose();
        this.target = new THREE.WebGLRenderTarget(width, height, {
          ...TARGET_TYPE[this.chosen.format],
          samples,
          depthBuffer: true,
          stencilBuffer: false,
          minFilter: THREE.LinearFilter,
          magFilter: THREE.LinearFilter,
          generateMipmaps: false,
        });
        this.target.texture.name = `frame ${this.chosen.format}`;
      }
      this.spare = old;
      this.spareIdle = 0;
    } else if (this.spare && ++this.spareIdle > SPARE_FRAMES) {
      this.spare.dispose();
      this.spare = null;
    }
    const qw = Math.max(1, Math.floor(width / 4)), qh = Math.max(1, Math.floor(height / 4));
    if (!this.bloomA || this.bloomA.width !== qw || this.bloomA.height !== qh) {
      this.bloomA?.dispose();
      this.bloomB?.dispose();
      const opts = { depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, type: THREE.HalfFloatType };
      this.bloomA = new THREE.WebGLRenderTarget(qw, qh, opts);
      this.bloomB = new THREE.WebGLRenderTarget(qw, qh, opts);
    }
  }

  /**
   * Make the targets and compile the passes while the loading screen is up: the first frame
   * shown did all that (tens of MB of buffers, three programs) on top of its own work.
   */
  prepare(renderer: THREE.WebGLRenderer) {
    renderer.getDrawingBufferSize(this.size);
    this.ensure(renderer, Math.max(2, Math.floor(this.size.x)), Math.max(2, Math.floor(this.size.y)));
    const bound = renderer.getRenderTarget();
    try {
      renderer.initRenderTarget(this.target!);
      renderer.initRenderTarget(this.bloomA!);
      renderer.initRenderTarget(this.bloomB!);
      renderer.initTexture(this.black);
      // each pass against what it draws into: three keys the program on the target
      for (const [material, target] of [[this.bright, this.bloomA], [this.blur, this.bloomB], [this.final, null], [this.finalSmooth, null]] as const) {
        this.quad.material = material;
        renderer.setRenderTarget(target);
        renderer.compile(this.scene, this.camera);
      }
    } finally {
      renderer.setRenderTarget(bound);
    }
  }

  /**
   * Bind the off-screen target the frame is drawn into: the canvas' size, its lower-left
   * `scale` share drawn this frame (the rest is not even cleared).
   */
  begin(renderer: THREE.WebGLRenderer, scale = 1) {
    renderer.getDrawingBufferSize(this.size);
    const width = Math.max(2, Math.floor(this.size.x)), height = Math.max(2, Math.floor(this.size.y));
    this.ensure(renderer, width, height);
    const target = this.target!;
    const w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale));
    target.viewport.set(0, 0, w, h);
    target.scissor.set(0, 0, w, h);
    target.scissorTest = w < width || h < height;
    this.drawn.set(w / width, h / height);
    this.limit.set((w - 0.5) / width, (h - 0.5) / height);
    renderer.setRenderTarget(target);
  }

  private pass(renderer: THREE.WebGLRenderer, material: THREE.ShaderMaterial, target: THREE.WebGLRenderTarget | null) {
    this.quad.material = material;
    renderer.setRenderTarget(target);
    renderer.render(this.scene, this.camera);
  }

  /** The drawn frame onto the canvas. `night` 0 … 1: more bloom after dark. */
  finish(renderer: THREE.WebGLRenderer, night: number) {
    const frame = this.target, a = this.bloomA, b = this.bloomB;
    if (!frame || !a || !b) return;
    const autoClear = renderer.autoClear;
    renderer.autoClear = false;
    if (this.bloom) {
      // bright parts, down to a quarter
      this.bright.uniforms.uFrame.value = frame.texture;
      (this.bright.uniforms.uTexel.value as THREE.Vector2).set(1 / frame.width, 1 / frame.height);
      this.bright.uniforms.uThreshold.value = 0.82 - night * 0.22;
      this.pass(renderer, this.bright, a);
      // blur: across, then down
      this.blur.uniforms.uSource.value = a.texture;
      (this.blur.uniforms.uStep.value as THREE.Vector2).set(1 / a.width, 0);
      this.pass(renderer, this.blur, b);
      this.blur.uniforms.uSource.value = b.texture;
      (this.blur.uniforms.uStep.value as THREE.Vector2).set(0, 1 / a.height);
      this.pass(renderer, this.blur, a);
    }
    // onto the canvas, tone mapped with the glow (and the edges smoothed here if the frame
    // was drawn without multisampling)
    this.final.uniforms.uFrame.value = frame.texture;
    this.final.uniforms.uBloom.value = this.bloom ? a.texture : this.black;
    this.final.uniforms.uBloomStrength.value = this.bloom ? 0.22 + night * 0.55 : 0;
    (this.final.uniforms.uTexel.value as THREE.Vector2).set(1 / frame.width, 1 / frame.height);
    this.pass(renderer, frame.samples > 0 ? this.final : this.finalSmooth, null);
    renderer.autoClear = autoClear;
  }

  dispose() {
    this.target?.dispose();
    this.spare?.dispose();
    this.bloomA?.dispose();
    this.bloomB?.dispose();
    this.black.dispose();
    this.quad.geometry.dispose();
    for (const m of [this.bright, this.blur, this.final, this.finalSmooth]) m.dispose();
  }
}
