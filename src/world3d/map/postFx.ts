import * as THREE from 'three';
import { JUDGMENT_DAY } from './judgmentDay.ts';
import { HAZE_GLSL, hazeUniforms, placeHaze } from './heatHaze.ts';
import { RichFx, type RichLook } from './richFx.ts';
import type { JetFlame } from '../../rendering/effects/JetFlame.ts';

// The frame is drawn off screen, in linear light and with room above white, then comes
// onto the canvas filmic in one last pass:
//  · ACES tone mapping on the real brightness: what is brighter than white (lamps, lit
//    windows, headlights, the sun's glare, fire) rolls off softly instead of being cut at
//    white before the curve ever saw it, as when the picture was copied off an 8-bit canvas
//  · bloom from that brightness: cut out, blurred at quarter size and laid back over —
//    strong at night, a touch by day (off on low quality)
//  · the sun's flare in the lens, as much of it as there is of the sun's disc in the picture
//  · the colour grade, a faint vignette, a dither against banding.
// The off-screen target is multisampled (the canvas is not), and it is drawn into at the
// resolution the frame budget allows while the canvas keeps its size: a slower frame
// shrinks the drawn part of the target (no canvas reallocation, which hitched).
// Multisampling is the first thing a slow frame gives up (setMultisample): four samples a
// pixel were a quarter of a whole frame over a dense city on a laptop's built-in graphics.
// The frame is then drawn plain and its edges are smoothed in the last pass instead.

// The frame's numbers have 16 bits and end at 65504, and the sun in smooth metal can be brighter than
// that. One pixel without a number is a black blotch once the blur has spread it. Every material of
// three.js hands its colour over here: this much is white already, and `min` lets no broken number by.
const BRIGHTEST = 256;
THREE.ShaderChunk.opaque_fragment = THREE.ShaderChunk.opaque_fragment
  .replace('vec4( outgoingLight,', `vec4( min( outgoingLight, vec3( ${BRIGHTEST}.0 ) ),`);

const VERTEX = /* glsl */ `
varying vec2 vUv;
#ifdef CINEMA_LENS
uniform sampler2D uDepth;
uniform vec2 uDrawn;
uniform vec4 uSun;
varying float vSun;
#elif defined(SUN_FLARE)
uniform sampler2D uFrame;
uniform vec2 uDrawn;
uniform vec4 uFlare;
uniform float uFlareCut;
varying float vFlare;
#endif
void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 0.0, 1.0);
  #if defined(SUN_FLARE) && !defined(CINEMA_LENS)
  // How much of the sun's disc is in the picture: nothing else in it is as bright, so a roof,
  // a branch or a lamp post in front of it takes away just its share. Once a corner of the quad.
  vFlare = 0.0;
  if (uFlare.w > 0.0) {
    vec2 size = vec2(textureSize(uFrame, 0)) * uDrawn;
    vec2 radius = 0.86 * uFlare.z * vec2(size.y / size.x, 1.0);
    for (int i = 0; i < 24; i++) {
      float a = float(i) * 2.399963;
      vec2 at = uFlare.xy + sqrt((float(i) + 0.5) / 24.0) * radius * vec2(cos(a), sin(a));
      if (at.x <= 0.0 || at.y <= 0.0 || at.x >= 1.0 || at.y >= 1.0) continue;
      vFlare += step(uFlareCut, textureLod(uFrame, at * uDrawn, 0.0).r);
    }
    vFlare *= uFlare.w / 24.0;
  }
  #endif
  #ifdef CINEMA_LENS
  // Sample the sun once per corner of the screen quad. Only clear sky
  // contributes, so a roof or a canopy can eclipse part of the disc.
  vSun = 0.;
  if (uSun.z == 0.) {
    vSun = uSun.w;
  } else if (uSun.w > 0.) {
    vec2 size = vec2(textureSize(uDepth, 0));
    vec2 radius = uSun.z * vec2(size.y / size.x, 1.);
    for (int i = 0; i < 24; i++) {
      float a = float(i) * 2.399963;
      vec2 offset = vec2(cos(a), sin(a)) * sqrt((float(i) + .5) / 24.);
      float depth = textureLod(uDepth, (uSun.xy + radius * offset) * uDrawn, 0.).r;
      vSun += step(.999999, depth);
    }
    vSun *= uSun.w / 24.;
  }
  #endif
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
${HAZE_GLSL}
uniform sampler2D uRefract;  // how far to read off (pixels), where the water bends the picture
uniform vec3 uRefractScale;  // a pixel in vUv (x, y); 0 or 1: whether there is any this frame
uniform sampler2D uFrame;
uniform sampler2D uBloom;
#ifdef RICH
uniform sampler2D uOcclusion;
uniform sampler2D uShafts;
uniform vec2 uRichOn;  // occlusion, shafts
#endif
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
uniform float uNight;
// x: contrast added, y: saturation taken, z: film grain (8-bit steps), all at full night
uniform vec3 uNightLook;
uniform vec4 uShadowTone;
uniform vec4 uPoolTone;
uniform float uFrameSeed;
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
#ifdef CINEMA_LENS
uniform vec4 uShutter;
uniform sampler2D uDepth;
uniform vec2 uFocus;
uniform vec4 uSun;
varying float vSun;

float ghost(vec2 d, float radius) {
  float r = length(d) / radius;
  return (1. - smoothstep(.72, 1.1, r)) * (.38 + .62 * smoothstep(.4,.96,r));
}
vec3 sunFlare() {
  vec2 size = vec2(textureSize(uFrame, 0));
  vec2 scale = vec2(size.x / size.y, 1.);
  vec2 p = (vUv - .5) * scale, axis = (uSun.xy - .5) * scale;
  vec2 d = p - axis;
  float r = length(d);
  float veil = .46 * exp(-7.5*r) + 1.48 * exp(-24.*r);
  float streak = exp(-abs(d.y)*225. - abs(d.x)*5.);
  vec3 glow = vec3(1.,.61,.21) * (veil + .85*streak);
  glow += vec3(.11,.046,.014) * ghost(p - .52*axis, .044);
  glow += vec3(.026,.078,.062) * ghost(p + .38*axis, .024);
  glow += vec3(.067,.029,.012) * ghost(p + .74*axis, .084);
  glow += vec3(.01,.041,.058) * ghost(p + .96*axis, .151);
  return glow * vSun;
}

// Perspective depth is affine in 1/z. The focus range is packed on the CPU
// so the per-tap test also works for a sky that leaves depth at its clear value.
float defocus(vec2 uv) {
  return max(0., 1. - (1. - textureLod(uDepth,uv,0.).r) * uFocus.x);
}
vec3 farField(vec2 uv, vec2 spread, vec2 travel, float jitter) {
  // A fixed pattern in screen space avoids shimmer during a hold. Reject
  // sharp foreground taps so horns and antennas don't bleed into the sky.
  vec2 dir = vec2(cos(jitter),sin(jitter));
  vec3 sum = textureLod(uFrame,uv,0.).rgb;
  float weight = 1.;
  for (int i = 0; i < 12; i++) {
    dir = mat2(-.73737,.67549,-.67549,-.73737) * dir;
    float stepTime = (float(i)+.5)/12.;
    vec2 sampleUV = min(uv + dir * spread * sqrt(stepTime) + travel * (stepTime-.5), uLimit);
    float w = smoothstep(0.,.2,defocus(sampleUV));
    sum += w * textureLod(uFrame,sampleUV,0.).rgb;
    weight += w;
  }
  return sum / weight;
}
// Integrate a short pan, forward move and roll within this frame. Fast pixels
// use the same texture budget as the edge filter. No history across edits.
vec3 exposedFrame(vec2 uv) {
  vec2 size = vec2(textureSize(uFrame, 0));
  float aspect = size.x / size.y;
  vec2 p = vUv - 0.5;
  vec2 spin = vec2(-p.y / aspect, p.x * aspect);
  vec2 travel = uShutter.xy + p * uShutter.z + spin * uShutter.w;
  // During a tracking shot lock the subject at the centre, letting the city streak past.
  if (uShutter.z != 0.) travel *= smoothstep(.065, .38, length(p * vec2(1.13, 1.)));
  travel *= uDrawn;
  vec3 result = vec3(0.);
  float jitter = fract(52.9829 * fract(dot(gl_FragCoord.xy, vec2(.06711, .005837)))) - .5;
  float radius = defocus(uv) * uFocus.y * size.y * uDrawn.y;
  if (radius >= .8) {
    result = farField(uv, radius / size, travel, jitter * 6.283185);
  } else if (length(travel * size) < 1.4) {
    result = frameAt(uv);
  } else {
    vec3 sum = textureLod(uFrame, uv, 0.).rgb * 1.5;
    for (int i = 1; i <= 4; i++) {
      vec2 delta = travel * ((float(i) + jitter * .87) / 9.);
      sum += textureLod(uFrame, min(uv + delta, uLimit), 0.).rgb;
      sum += textureLod(uFrame, min(uv - delta, uLimit), 0.).rgb;
    }
    result = sum / 9.5;
  }
  return result;
}
#endif
#if defined(SUN_FLARE) && !defined(CINEMA_LENS)
uniform vec4 uFlare;
uniform vec3 uFlareColor;
varying float vFlare;
// one reflection between the lens' glasses: a faint disc, a little brighter at its rim, its
// colours parted slightly
vec3 ghost(vec2 p, vec2 at, float radius, vec3 tint) {
  float r = length(p - at) / radius;
  vec3 edge = 1.0 - smoothstep(vec3(0.86, 0.9, 0.94), vec3(0.98, 1.02, 1.06), vec3(r));
  return tint * edge * (0.45 + 0.55 * smoothstep(0.3, 1.0, r));
}
vec3 sunFlare() {
  vec2 scale = vec2(float(textureSize(uFrame, 0).x) * uDrawn.x / (float(textureSize(uFrame, 0).y) * uDrawn.y), 1.0);
  vec2 p = (vUv - 0.5) * scale, sun = (uFlare.xy - 0.5) * scale;
  vec2 d = p - sun;
  float r = length(d);
  // six long rays from the iris' blades and a finer set between them, dying out along their length
  float a = atan(d.y, d.x) + 0.21;
  float rays = pow(abs(cos(a * 3.0)), 220.0) * exp(-r * 13.0) + 0.45 * pow(abs(cos(a * 7.0 + 0.6)), 90.0) * exp(-r * 24.0);
  rays *= smoothstep(uFlare.z * 0.7, uFlare.z * 2.0, r);
  vec3 light = uFlareColor * (0.6 * exp(-r * 30.0) + 0.05 * exp(-r * 5.0) + 0.7 * rays);
  light += ghost(p, sun * 0.56, 0.022, vec3(0.10, 0.07, 0.03));
  light += ghost(p, sun * 0.3, 0.048, vec3(0.022, 0.05, 0.032));
  light += ghost(p, sun * -0.18, 0.016, vec3(0.06, 0.10, 0.12));
  light += ghost(p, sun * -0.42, 0.075, vec3(0.034, 0.022, 0.05));
  light += ghost(p, sun * -0.7, 0.034, vec3(0.03, 0.075, 0.085));
  light += ghost(p, sun * -1.12, 0.15, vec3(0.016, 0.032, 0.042));
  // and a rainbow arc round the far end
  float arc = (length(p + sun * 0.55) - 0.31) / 0.018;
  light += 0.014 * exp(-vec3((arc - 1.1) * (arc - 1.1), arc * arc, (arc + 1.1) * (arc + 1.1)));
  return light * vFlare;
}
#endif
vec3 aces(vec3 x) {
  // Narkowicz's fit of the ACES filmic curve
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}
void main() {
  // up to the last drawn texel: the filter must not reach into what was not drawn
  // read a little off where the player's jets heat the air
  vec2 seen = vUv + heatHaze(vUv);
  if (uRefractScale.z > 0.5) seen += texture2D(uRefract, min(vUv * uDrawn, uLimit)).rg * uRefractScale.xy;
  #ifdef CINEMA_LENS
  vec3 lin = look(exposedFrame(min(seen * uDrawn, uLimit))) * uExposure;
  if (vSun > 0.) lin += sunFlare();
  #else
  vec3 lin = look(frameAt(min(seen * uDrawn, uLimit))) * uExposure;
  #ifdef RICH
  if (uRichOn.x > 0.0) {
    // what shines by itself stays as bright in a corner; the shade is a little warmer than black
    float shut = (1.0 - texture2D(uOcclusion, min(seen, vec2(1.0))).r) * uRichOn.x * (1.0 - smoothstep(0.7, 1.8, max(lin.r, max(lin.g, lin.b))));
    lin *= 1.0 - shut * vec3(0.86, 0.9, 0.92);
  }
  if (uRichOn.y > 0.0) lin += texture2D(uShafts, vUv).rgb;
  #endif
  #ifdef SUN_FLARE
  if (vFlare > 0.0) lin += sunFlare();
  #endif
  #endif
  lin += pow(texture2D(uBloom, vUv).rgb, vec3(2.2)) * uBloomStrength;
  vec3 mapped = pow(aces(lin), vec3(1.0 / 2.2));
  float edge = smoothstep(0.55, 1.05, length(vUv - 0.5) * 1.414);
  mapped *= 1.0 - edge * uVignette;
  // the colour grade, step by step as the CSS filter did it (on sRGB values, clamped each
  // step): saturate, contrast, sepia, hue-rotate, brightness
  mapped = clamp(uSaturate * mapped, 0.0, 1.0);
  // Keep the detail below the display contrast curve's black cutoff.
  float nightValue = dot(mapped, vec3(0.299, 0.587, 0.114));
  mapped = clamp((mapped - 0.5) * uContrast + 0.5, 0.0, 1.0);
  mapped = clamp(uSepia * mapped, 0.0, 1.0);
  mapped = clamp(uHue * mapped, 0.0, 1.0);
  mapped = clamp(mapped * uBrightness, 0.0, 1.0);
  // Shadows go cold blue. A flame (red ahead of green) keeps its colour. A lamp or a
  // headlight is taken toward the same blue across the whole pool: only the dim edge used
  // to move, and the bright middle stayed its own colour, so the two met as green.
  if (uNight > 0.0) {
    float l = dot(mapped, vec3(0.299, 0.587, 0.114));
    float fire = smoothstep(0.08, 0.28, mapped.r - mapped.g) * smoothstep(0.18, 0.46, mapped.r - mapped.b);
    float shadow = (1.0 - smoothstep(0.24, 0.84, l)) * (1.0 - fire);
    vec3 graded = mix(mapped, vec3(l), uNightLook.y * (1.0 - fire));
    graded = mix(graded, nightValue * uShadowTone.rgb, uShadowTone.a * shadow);
    float pool = smoothstep(0.28, 0.62, l) * (1.0 - fire);
    vec3 tinted = l * uPoolTone.rgb;
    tinted *= l / max(dot(tinted, vec3(0.299, 0.587, 0.114)), 1e-4);
    graded = mix(graded, tinted, uPoolTone.a * pool);
    graded = (graded - 0.28) * (1.0 + uNightLook.x) + 0.28;
    mapped = clamp(mix(mapped, graded, uNight), 0.0, 1.0);
  }
  // under one step of the 8-bit canvas of noise: smooth skies and fog do not band
  float noise = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  // and at night a faint film grain over it, new every frame, strongest in the middle tones
  float grain = fract(sin(dot(gl_FragCoord.xy + uFrameSeed * vec2(37.1, 91.7), vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
  float midtone = 1.0 - abs(dot(mapped, vec3(0.333)) * 2.0 - 1.0);
  gl_FragColor = vec4(mapped + ((noise - 0.5) + grain * uNightLook.z * uNight * (0.4 + 0.6 * midtone)) / 255.0, 1.0);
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

/** The frame's depth as a texture, with the scene's stencil in it if it has one (the same 32 bits a pixel either way). */
function frameDepth(width: number, height: number, stencil: boolean) {
  const depth = new THREE.DepthTexture(width, height, stencil ? THREE.UnsignedInt248Type : THREE.UnsignedIntType);
  if (stencil) depth.format = THREE.DepthStencilFormat;
  return depth;
}

const TARGET_TYPE: Record<SceneFormat, Pick<THREE.RenderTargetOptions, 'format' | 'type' | 'colorSpace'>> = {
  rgba16f: { format: THREE.RGBAFormat, type: THREE.HalfFloatType },
  r11g11b10: { format: THREE.RGBFormat, type: THREE.UnsignedInt101111Type },
  srgb8: { format: THREE.RGBAFormat, type: THREE.UnsignedByteType, colorSpace: THREE.SRGBColorSpace },
};

type ProbeGl = Pick<WebGL2RenderingContext, 'createTexture' | 'deleteTexture' | 'bindTexture' | 'texImage2D' | 'createFramebuffer'
  | 'deleteFramebuffer' | 'bindFramebuffer' | 'framebufferTexture2D' | 'checkFramebufferStatus' | 'getParameter'
  | 'TEXTURE_2D' | 'TEXTURE_BINDING_2D' | 'FRAMEBUFFER' | 'FRAMEBUFFER_BINDING' | 'COLOR_ATTACHMENT0' | 'FRAMEBUFFER_COMPLETE'
  | 'RGBA16F' | 'RGBA' | 'HALF_FLOAT'>;

/**
 * Whether the glow's half-float targets (plain, not multisampled) can be drawn into. Asked once:
 * the extension has to be there, and a small framebuffer of the format has to be complete. The
 * bindings it touches are put back as they were, so the renderer's own record of them holds.
 * The frame's own format says nothing of this: an 8-bit frame may still have float bloom.
 */
export function canDrawHalfFloat(gl: ProbeGl, extension: boolean): boolean {
  if (!extension) return false;
  let texture: WebGLTexture | null = null, framebuffer: WebGLFramebuffer | null = null;
  let boundTexture: WebGLTexture | null = null, boundFramebuffer: WebGLFramebuffer | null = null;
  try {
    boundTexture = gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture | null;
    boundFramebuffer = gl.getParameter(gl.FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
    texture = gl.createTexture();
    framebuffer = gl.createFramebuffer();
    if (!texture || !framebuffer) return false;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, 4, 4, 0, gl.RGBA, gl.HALF_FLOAT, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    return gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
  } catch {
    return false;
  } finally {
    try {
      gl.bindFramebuffer(gl.FRAMEBUFFER, boundFramebuffer);
      gl.bindTexture(gl.TEXTURE_2D, boundTexture);
      if (framebuffer) gl.deleteFramebuffer(framebuffer);
      if (texture) gl.deleteTexture(texture);
    } catch { /* a lost context: nothing to put back */ }
  }
}

/** frames a target of the other kind is kept after a switch (about ten seconds) */
const SPARE_FRAMES = 400;

export class PostFx {
  /**
   * Bloom as the settings ask for it (the rest of the pass always runs: the frame has to reach
   * the canvas). It is drawn only where the GPU can draw its targets as well (bloomActive).
   */
  bloom = true;
  /** 4 keeps the current quarter-size glow; 2 is half size; 1 draws Ultra's bloom at full size. */
  bloomDivisor = 4;
  /** High and Ultra's own passes (null: none of them made or drawn) */
  private rich: RichFx | null = null;
  private readonly toClip = new THREE.Matrix4();
  private readonly eye = new THREE.Vector3();
  /** whether the glow's half-float targets can be drawn into (null: not asked yet) */
  private bloomDrawable: boolean | null = null;
  /** passes the last finish drew: 4 with bloom, 1 without */
  passes = 0;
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
  /** the water's offsets (refract), drawn against the frame's depth */
  private offsets: THREE.WebGLRenderTarget | null = null;
  /** whether half-float offsets can be drawn here (null: not asked yet) */
  private refractDrawable: boolean | null = null;
  private readonly clearColor = new THREE.Color();
  /** Set before the first frame where the water's rings and wakes bend the picture (refract): the frame then keeps its depth as a texture. */
  water = false;
  private get refractable() { return this.water && this.refractDrawable === true; }
  /** Set where the scene marks what shows in a stencil (the land for its overlays, see materials.ts): the frame then has one. */
  stencil = false;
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
  private readonly haze = hazeUniforms();
  private readonly final = this.material(FINAL, {
    uFrame: { value: null }, uBloom: { value: null }, uDrawn: { value: this.drawn }, uLimit: { value: this.limit },
    uShadowTone: { value: new THREE.Vector4() },
    uPoolTone: { value: new THREE.Vector4() },
    uExposure: { value: 0.92 }, uBloomStrength: { value: 0.3 }, uVignette: { value: 0.06 },
    uSaturate: { value: new THREE.Matrix3() }, uContrast: { value: 1 }, uSepia: { value: new THREE.Matrix3() },
    uHue: { value: new THREE.Matrix3() }, uBrightness: { value: 1 }, uNight: { value: 0 }, uNightLook: { value: new THREE.Vector3() }, uFrameSeed: { value: 0 }, uTexel: { value: new THREE.Vector2() },
    uFlare: { value: new THREE.Vector4() }, uFlareColor: { value: new THREE.Color(1, 1, 1) }, uFlareCut: { value: 4 },
    ...this.haze,
    uRefract: { value: null }, uRefractScale: { value: new THREE.Vector3() },
    uOcclusion: { value: null }, uShafts: { value: null }, uRichOn: { value: new THREE.Vector2() },
  }, { SUN_FLARE: '' });
  /** the same pass with the edges smoothed in it, for a frame drawn without multisampling (the same uniforms) */
  private readonly finalSmooth = this.material(FINAL, this.final.uniforms, { SUN_FLARE: '', EDGE_SMOOTH: '' });

  constructor(lens?: { shutter: THREE.Vector4; focus: THREE.Vector2; sun?: THREE.Vector4 }) {
    if (lens) {
      this.final.defines.CINEMA_LENS = this.finalSmooth.defines.CINEMA_LENS = 1;
      this.final.uniforms.uShutter = { value: lens.shutter };
      this.final.uniforms.uFocus = { value: lens.focus };
      this.final.uniforms.uSun = { value: lens.sun ?? new THREE.Vector4(0, 0, 0, 0) };
      this.final.uniforms.uDepth = { value: null };
    }
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.final);
    this.quad.frustumCulled = false;
    this.scene.add(this.quad);
    this.black.needsUpdate = true;
  }

  /** The format in use (null until the first frame). */
  get format() { return this.chosen?.format ?? null; }
  /** Samples of the frame target in use (0 until the first frame, or drawn plain). */
  get samples() { return this.target?.samples ?? 0; }
  /** Bloom asked for and drawable here. */
  get bloomActive() { return this.bloom && this.bloomDrawable === true; }

  /**
   * Draw what bends the picture (the water's rings and wakes: their twins in `scene`) into the
   * offsets the last pass reads, against the frame's depth. Called each frame between the scene
   * and finish, only when there is something to draw; finish forgets it.
   */
  refract(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera) {
    const frame = this.target;
    if (!frame?.depthTexture || !this.refractable) return;
    let target = this.offsets;
    if (!target || target.width !== frame.width || target.height !== frame.height || target.depthTexture !== frame.depthTexture) {
      this.disposeOffsets();
      target = this.offsets = new THREE.WebGLRenderTarget(frame.width, frame.height, {
        type: THREE.HalfFloatType, depthBuffer: true, stencilBuffer: false, generateMipmaps: false,
        minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter,
      });
      target.texture.name = 'refraction offsets';
      // the frame's own depth, shared: not cleared or written here
      target.depthTexture = frame.depthTexture;
    }
    target.viewport.copy(frame.viewport);
    target.scissor.copy(frame.scissor);
    target.scissorTest = frame.scissorTest;
    const bound = renderer.getRenderTarget(), autoClear = renderer.autoClear;
    renderer.getClearColor(this.clearColor);
    const clearAlpha = renderer.getClearAlpha();
    renderer.setRenderTarget(target);
    renderer.setClearColor(0x000000, 0);
    renderer.clear(true, false, false);
    renderer.autoClear = false;
    renderer.render(scene, camera);
    renderer.autoClear = autoClear;
    renderer.setClearColor(this.clearColor, clearAlpha);
    renderer.setRenderTarget(bound);
    this.final.uniforms.uRefract.value = target.texture;
    (this.final.uniforms.uRefractScale.value as THREE.Vector3).set(1 / (frame.width * this.drawn.x), 1 / (frame.height * this.drawn.y), 1);
  }

  /** Ambient occlusion, the frame kept for reflections, shafts and the wide glow; null: Medium's passes alone. */
  setRich(look: RichLook | null) {
    const was = this.rich?.look;
    if (!look ? !was : was && was.mirror === look.mirror && was.occlusion === look.occlusion && was.shafts === look.shafts && was.glowLevels === look.glowLevels) return;
    this.rich?.dispose();
    this.rich = look ? new RichFx(look) : null;
    this.disposeBloom();
    for (const material of [this.final, this.finalSmooth]) {
      if ('RICH' in material.defines === !!look) continue;
      if (look) material.defines.RICH = '';
      else delete material.defines.RICH;
      material.needsUpdate = true;
    }
  }

  /** Where the scene is seen from this frame, for the passes that need places in it: before finish. */
  setView(toClip: THREE.Matrix4, eye: THREE.Vector3) {
    this.toClip.copy(toClip);
    this.eye.copy(eye);
  }

  /** The last finished frame, small, with distances (null: not kept). */
  get kept() { return this.rich?.look.mirror ? this.rich.picture : null; }

  private disposeOffsets() {
    if (!this.offsets) return;
    // the depth is the frame's: disposing the target must not take it along
    this.offsets.depthTexture = null;
    this.offsets.dispose();
    this.offsets = null;
  }

  private disposeBloom() {
    this.bloomA?.dispose();
    this.bloomB?.dispose();
    this.bloomA = this.bloomB = null;
  }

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

  /**
   * The sun in the picture for the lens flare: its place (0 … 1, from the lower left), its disc's
   * radius (share of the height) and how strongly it flares (0: not in the picture).
   */
  /**
   * The heat haze behind these jets (the player's own; up to four), placed by the scene's
   * world-to-clip matrix after its matrices are updated. An empty list clears it.
   */
  setHaze(jets: readonly JetFlame[], viewProjection: THREE.Matrix4, aspect: number, seconds: number) {
    placeHaze(this.haze, jets, viewProjection, aspect, seconds);
  }

  setSun(x: number, y: number, radius: number, strength: number, color?: THREE.Color) {
    this.final.uniforms.uFlare.value.set(x, y, radius, strength);
    if (color) this.final.uniforms.uFlareColor.value.copy(color);
    if (this.rich) {
      this.rich.sun.set(x, y, this.size.x / Math.max(1, this.size.y), strength * 0.34);
      if (color) this.rich.sunTone.copy(color);
    }
  }

  private material(fragmentShader: string, uniforms: Record<string, THREE.IUniform>, defines: Record<string, string> = {}) {
    return new THREE.ShaderMaterial({ vertexShader: VERTEX, fragmentShader, uniforms, defines, depthTest: false, depthWrite: false, toneMapped: false });
  }

  private ensure(renderer: THREE.WebGLRenderer, width: number, height: number) {
    if (!this.chosen) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      this.chosen = pickSceneFormat(gl, renderer.extensions.has('EXT_color_buffer_float'), this.precise);
    }
    if (this.bloom && this.bloomDrawable === null) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const extension = renderer.extensions.has('EXT_color_buffer_float') || renderer.extensions.has('EXT_color_buffer_half_float');
      this.bloomDrawable = canDrawHalfFloat(gl, extension);
      if (!this.bloomDrawable) console.info('Bloom is off: half-float targets cannot be drawn into here');
    }
    if (this.water && this.refractDrawable === null) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      this.refractDrawable = canDrawHalfFloat(gl, renderer.extensions.has('EXT_color_buffer_float') || renderer.extensions.has('EXT_color_buffer_half_float'));
    }
    const samples = this.multisample ? this.chosen.samples : 0, { stencil } = this;
    const fits = (target: THREE.WebGLRenderTarget | null) =>
      !!target && target.width === width && target.height === height && target.samples === samples && target.stencilBuffer === stencil;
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
          // the lens reads it; the water's twins draw against it (refract)
          depthTexture: this.final.uniforms.uDepth || this.refractable ? frameDepth(width, height, stencil) : null,
          // (only for the scene's own draws: nobody reads it afterwards, and resolving it is slow)
          stencilBuffer: stencil,
          resolveStencilBuffer: false,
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
    if (!this.bloomActive) {
      // off in the settings or not drawable: no memory held for it
      this.disposeBloom();
      return;
    }
    const div = this.bloomDivisor === 1 || this.bloomDivisor === 2 ? this.bloomDivisor : 4;
    const qw = Math.max(1, Math.floor(width / div)), qh = Math.max(1, Math.floor(height / div));
    if (!this.bloomA || this.bloomA.width !== qw || this.bloomA.height !== qh) {
      this.disposeBloom();
      const opts = { depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, type: THREE.HalfFloatType };
      this.bloomA = new THREE.WebGLRenderTarget(qw, qh, opts);
      // the wide glow has its own chain
      if (!this.rich?.look.glowLevels) this.bloomB = new THREE.WebGLRenderTarget(qw, qh, opts);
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
      if (this.bloomA) renderer.initRenderTarget(this.bloomA);
      if (this.bloomB) renderer.initRenderTarget(this.bloomB);
      renderer.initTexture(this.black);
      // each pass against what it draws into: three keys the program on the target
      const passes = this.bloomA && this.bloomB
        ? [[this.bright, this.bloomA], [this.blur, this.bloomB], [this.final, null], [this.finalSmooth, null]] as const
        : [[this.final, null], [this.finalSmooth, null]] as const;
      for (const [material, target] of passes) {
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
  begin(renderer: THREE.WebGLRenderer, scale = 1, output?: THREE.WebGLRenderTarget) {
    if (output) this.size.set(output.width, output.height);
    else renderer.getDrawingBufferSize(this.size);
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

  private readonly richPass = (renderer: THREE.WebGLRenderer, material: THREE.ShaderMaterial, target: THREE.WebGLRenderTarget | null) => this.pass(renderer, material, target);

  private pass(renderer: THREE.WebGLRenderer, material: THREE.ShaderMaterial, target: THREE.WebGLRenderTarget | null) {
    this.passes++;
    this.quad.material = material;
    renderer.setRenderTarget(target);
    renderer.render(this.scene, this.camera);
  }

  /** The drawn frame onto the canvas. `night` 0 … 1: more bloom, contrast and grain after dark (Judgment Day). */
  finish(renderer: THREE.WebGLRenderer, night: number, anamorphic = 0, output: THREE.WebGLRenderTarget | null = null) {
    const frame = this.target, a = this.bloomA, b = this.bloomB;
    this.passes = 0;
    if (!frame) return;
    const autoClear = renderer.autoClear;
    renderer.autoClear = false;
    // the glow only with its targets made (bloom asked for and drawable); the frame goes on regardless
    const wide = this.rich?.look.glowLevels ? this.rich : null;
    const glow = this.bloomActive && a !== null && (b !== null || wide !== null);
    const pass = this.richPass;
    const drawn = this.rich?.draw(renderer, pass, frame, this.drawn, this.limit, this.toClip, this.eye) ?? false;
    this.final.uniforms.uOcclusion.value = this.rich?.occlusionMap ?? null;
    this.final.uniforms.uShafts.value = this.rich?.shaftMap ?? null;
    this.final.uniforms.uRichOn.value.set(drawn && this.rich?.occlusionMap ? 1 : 0, drawn && this.rich?.shaftMap ? 1 : 0);
    if (glow) {
      // bright parts, down to a quarter
      this.bright.uniforms.uFrame.value = frame.texture;
      (this.bright.uniforms.uTexel.value as THREE.Vector2).set(1 / frame.width, 1 / frame.height);
      this.bright.uniforms.uThreshold.value = 0.82 - night * JUDGMENT_DAY.grade.thresholdNight - .073 * anamorphic;
      this.pass(renderer, this.bright, a);
    }
    if (glow && wide) wide.spread(renderer, pass, a);
    else if (glow && b) {
      // blur: across, then down
      this.blur.uniforms.uSource.value = a.texture;
      const glowStep = 4 / (this.bloomDivisor === 1 || this.bloomDivisor === 2 ? this.bloomDivisor : 4);
      (this.blur.uniforms.uStep.value as THREE.Vector2).set(glowStep * (1 + 1.63 * anamorphic) / a.width, 0);
      this.pass(renderer, this.blur, b);
      this.blur.uniforms.uSource.value = b.texture;
      (this.blur.uniforms.uStep.value as THREE.Vector2).set(0, glowStep / a.height);
      this.pass(renderer, this.blur, a);
    }
    // onto the canvas, tone mapped with the glow (and the edges smoothed here if the frame
    // was drawn without multisampling)
    this.final.uniforms.uFrame.value = frame.texture;
    // an 8-bit frame has nothing above white: there the disc is found by being white
    this.final.uniforms.uFlareCut.value = this.chosen?.format === 'srgb8' ? 0.98 : 4;
    if (this.final.uniforms.uDepth) this.final.uniforms.uDepth.value = frame.depthTexture;
    this.final.uniforms.uBloom.value = glow ? a.texture : this.black;
    this.final.uniforms.uBloomStrength.value = glow ? (0.22 + night * JUDGMENT_DAY.grade.bloomNight + .31 * anamorphic) * (wide ? 1.5 : 1) : 0;
    this.final.uniforms.uVignette.value = .06 + .145 * anamorphic;
    const look = JUDGMENT_DAY.grade, on = JUDGMENT_DAY.enabled ? 1 : 0;
    this.final.uniforms.uNight.value = night * on;
    this.final.uniforms.uShadowTone.value.set(...look.shadowTint, look.shadowMix);
    this.final.uniforms.uPoolTone.value.set(...JUDGMENT_DAY.lights.color, look.poolMix);
    (this.final.uniforms.uNightLook.value as THREE.Vector3).set(look.contrast, look.desaturate, look.grain);
    this.final.uniforms.uFrameSeed.value = (this.final.uniforms.uFrameSeed.value + 1) % 97;
    (this.final.uniforms.uTexel.value as THREE.Vector2).set(1 / frame.width, 1 / frame.height);
    this.pass(renderer, frame.samples > 0 ? this.final : this.finalSmooth, output);
    // the offsets are this frame's: the next one draws its own, or has none
    (this.final.uniforms.uRefractScale.value as THREE.Vector3).z = 0;
    renderer.autoClear = autoClear;
  }

  dispose() {
    this.rich?.dispose();
    this.rich = null;
    this.target?.dispose();
    this.spare?.dispose();
    this.target = this.spare = null;
    this.disposeBloom();
    this.disposeOffsets();
    this.black.dispose();
    this.quad.geometry.dispose();
    for (const m of [this.bright, this.blur, this.final, this.finalSmooth]) m.dispose();
  }
}
