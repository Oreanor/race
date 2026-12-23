import * as THREE from 'three';
import { FOREST_VERTEX, type ForestUniforms } from './forest.ts';
import { asset } from '../../config/basePath.ts';
import { ATLAS_GLSL, ATLAS_TILE_M, buildingAtlas } from './buildingAtlas.ts';
import { LIGHT_GLOW } from './shaders/common.ts';
import { headlightShader, headlightUniforms, type HeadlightUniforms } from './shaders/headlights.ts';
import { SUN_SHADOW, shadowUniforms, type ShadowUniforms } from './sunShadow.ts';
import { SKY_LIGHT, skyUniforms, type SkyUniforms } from './shaders/skyLight.ts';

// Self-lit material for world props (trees, fences, stations, chimneys…).
// It ignores scene lights on purpose: the shared scene also holds the car's
// light rig, which is tuned for the GLB cars and would over-light props.
// Supports instancing, per-instance colour, per-instance ground (DEM × terrain
// exaggeration) and the world fog measured from the camera in scene space.

export type SimpleLitUniforms = {
  uSun: { value: THREE.Vector3 };
  uSunColor: { value: THREE.Color };
  uAmbient: { value: THREE.Color };
  uNight: { value: number };
  /**
   * How many times brighter than before light sources shine (lit windows, lamp heads): the
   * frame has room above white now, and a source at white only ever looked like a white wall.
   */
  uGlow: { value: number };
  uLampColor: { value: THREE.Color };
  /** 0 lamps light a cone down, 1 all around (neon fins) */
  uLampOmni: { value: number };
  uExag: { value: number };
  uCameraPos: { value: THREE.Vector3 };
  uFogColor: { value: THREE.Color };
  uFogNear: { value: number };
  uFogFar: { value: number };
  uTileFade: { value: number };
} & ShadowUniforms & HeadlightUniforms & SkyUniforms;

const SUN = new THREE.Vector3(0.45, 0.8, 0.3).normalize();

/** Seconds, shared by every foliage material; the host advances it each frame. */
export const worldTime = { value: 0 };
/** Season weights (spring, summer, autumn, winter), blended by the host on a change. */
export const seasonWeights = { value: new THREE.Vector4(0, 1, 0, 0) };
/** 0..1 lying snow allowed here (latitude band); host blends it with the season. */
export const snowCover = { value: 0 };

/**
 * Leaf texture for crowns and hedges (public/textures/foliage.webp, scripts/foliage-texture.mjs):
 * one grey channel of light and shade round 0.5; the plant's own colour tints it. Off (0)
 * until it has loaded, so crowns don't go dark for a moment.
 */
const leafUniforms = { uLeaves: { value: null as THREE.Texture | null }, uLeavesOn: { value: 0 } };
function leaves() {
  if (!leafUniforms.uLeaves.value && typeof window !== 'undefined') {
    const texture = new THREE.TextureLoader().load(asset('/textures/foliage.webp'), () => { leafUniforms.uLeavesOn.value = 1; });
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.colorSpace = THREE.NoColorSpace;
    texture.anisotropy = 4;
    leafUniforms.uLeaves.value = texture;
  }
  return leafUniforms;
}

/**
 * Bark for trunks and branches (public/textures/bark.webp, scripts/bark-texture.mjs): a bark per
 * channel (r furrowed, g birch, b palm), light and shade round 0.5; the tree's own bark colour
 * tints it. Off (0) until it has loaded: the shader draws plain furrows of its own till then.
 */
const barkUniforms = { uBark: { value: null as THREE.Texture | null }, uBarkOn: { value: 0 } };
function bark() {
  if (!barkUniforms.uBark.value && typeof window !== 'undefined') {
    const texture = new THREE.TextureLoader().load(asset('/textures/bark.webp'), () => { barkUniforms.uBarkOn.value = 1; });
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.colorSpace = THREE.NoColorSpace;
    texture.anisotropy = 4;
    barkUniforms.uBark.value = texture;
  }
  return barkUniforms;
}

/** GLSL (vertex): the point and normal in the plant's own frame, in metres, for the leaves. */
export const LEAF_VERTEX = /* glsl */ `
  varying vec3 vLeafPos;
  varying vec3 vLeafN;
  void leafFrame(vec3 local, vec3 localNormal, mat4 inst) {
    vec3 scale = vec3(length(inst[0].xyz), length(inst[1].xyz), length(inst[2].xyz));
    // each plant its own patch of the texture
    float h = fract(sin(dot(inst[3].xz, vec2(12.9898, 78.233))) * 43758.5453);
    vLeafPos = local * scale + vec3(h * 17.0, h * 5.0, h * 31.0);
    vLeafN = localNormal;
  }
`;

/**
 * GLSL (fragment): leaf light and shade, projected from three sides in the plant's frame
 * (it stays on the plant: on world positions it slid at every rebase), a tile every 3.2 m,
 * fading out with distance (far leaves would only shimmer); and warmer / cooler patches.
 */
export const LEAF_FRAGMENT = /* glsl */ `
  uniform sampler2D uLeaves;
  uniform float uLeavesOn;
  varying vec3 vLeafPos;
  varying vec3 vLeafN;
  vec3 leafy(vec3 color, float dist) {
    if (dist >= 120.0 || uLeavesOn < 0.5) return color;
    vec3 w = vLeafN * vLeafN;
    w *= w;
    w /= w.x + w.y + w.z + 1e-4;
    vec3 p = vLeafPos / 3.2;
    float leaf = texture2D(uLeaves, p.zy).r * w.x + texture2D(uLeaves, p.xz).r * w.y + texture2D(uLeaves, p.xy).r * w.z;
    // Warm highlights, cool shadows. Let the same leaf pattern drive both tone and tint.
    float ink = (smoothstep(0.22, 0.78, leaf) - 0.5) * (1.0 - smoothstep(35.0, 120.0, dist));
    return color * (1.0 + ink * vec3(0.65, 0.53, 0.38));
  }
`;

export { leaves as leafTextures, bark as barkTextures };

/**
 * A prop's surface from the building atlases (buildingAtlas): metal, brick, stone, concrete…
 * projected from three sides in the prop's own frame (it stays put on the prop at a rebase),
 * fading out with distance, so far props cost no texture reads.
 */
export type PropSurface = {
  /** atlas material (ATLAS) */
  m: number;
  /** metres per tile; defaults to the material's own */
  tile?: number;
  /** how strong its light and shade show (0..1) */
  strength?: number;
};

const SURFACE_VERTEX = /* glsl */ `
  varying vec3 vSurfPos;
  varying vec3 vSurfN;
  void surfaceFrame(vec3 local, vec3 localNormal, mat4 inst) {
    vec3 scale = vec3(length(inst[0].xyz), length(inst[1].xyz), length(inst[2].xyz));
    // each prop its own patch of the texture
    float h = fract(sin(dot(inst[3].xz, vec2(12.9898, 78.233))) * 43758.5453);
    vSurfPos = local * scale + vec3(h * 13.0, h * 7.0, h * 29.0);
    vSurfN = localNormal;
  }
`;

const SURFACE_FRAGMENT = /* glsl */ `
  ${ATLAS_GLSL}
  uniform vec3 uSurf;
  varying vec3 vSurfPos;
  varying vec3 vSurfN;
  vec3 surfaced(vec3 color, float dist) {
    float near = 1.0 - smoothstep(60.0, 160.0, dist);
    if (uAtlasOn < 0.5 || near <= 0.0) return color;
    vec3 w = abs(normalize(vSurfN));
    w = w * w * w * w;
    w /= (w.x + w.y + w.z + 1e-4);
    vec3 p = vSurfPos / uSurf.y;
    // walls read the texture upright (v down the wall), tops lie flat
    float v = atlasShade(uSurf.x, vec2(p.z, -p.y)) * w.x + atlasShade(uSurf.x, p.xz) * w.y + atlasShade(uSurf.x, vec2(p.x, -p.y)) * w.z;
    return color * mix(1.0, 2.0 * v, uSurf.z * near);
  }
`;

/** Uniforms with fog effectively off, for hosts without a world (MapLibre mode). */
export function standaloneUniforms(): SimpleLitUniforms {
  return {
    uExag: { value: 0 },
    uSun: { value: SUN.clone() },
    uSunColor: { value: new THREE.Color(0.64, 0.62, 0.57) },
    uAmbient: { value: new THREE.Color(0.72, 0.73, 0.75) },
    uNight: { value: 0 },
    uGlow: { value: LIGHT_GLOW },
    ...headlightUniforms(),
    uLampColor: { value: new THREE.Color(1, 0.8, 0.52) },
    uLampOmni: { value: 0 },
    uCameraPos: { value: new THREE.Vector3() },
    uFogColor: { value: new THREE.Color(1, 1, 1) },
    uFogNear: { value: 1e9 },
    uFogFar: { value: 2e9 },
    uTileFade: { value: 1 },
    ...shadowUniforms(),
    ...skyUniforms,
  };
}

/**
 * `fade` (instanced only): [from, to] metres from the camera over which each instance shrinks
 * away to nothing; past `to` its triangles are thrown out before they are drawn.
 */
export function simpleLit(color: THREE.ColorRepresentation, uniforms: SimpleLitUniforms, options: { side?: THREE.Side; foliage?: boolean; shiny?: boolean; glow?: boolean; broadleaf?: boolean; branches?: boolean; fade?: readonly [number, number]; surface?: PropSurface; map?: THREE.Texture } = {}) {
  const defines: Record<string, string> = {};
  if (options.broadleaf) defines.BROADLEAF = '';
  if (options.branches) defines.BRANCHES = '';
  if (options.foliage) defines.FOLIAGE = '';
  if (options.shiny) defines.SHINY = '';
  if (options.glow) defines.GLOW_PARTS = '';
  if (options.fade) defines.FADE = '';
  if (options.surface) defines.SURFACE = '';
  if (options.map) defines.PROP_MAP = '';
  const surface = options.surface;
  const map = options.map;
  map?.updateMatrix();
  return new THREE.ShaderMaterial({
    side: options.side ?? THREE.FrontSide,
    defines,
    uniforms: {
      ...uniforms,
      uColor: { value: new THREE.Color(color) }, // linear working colour
      uTime: worldTime,
      uSeason: seasonWeights,
      ...(options.foliage ? leaves() : {}),
      // uSurf: material, metres per tile, strength
      ...(surface ? { ...buildingAtlas(), uSurf: { value: new THREE.Vector3(surface.m, surface.tile ?? ATLAS_TILE_M[surface.m] ?? 2, surface.strength ?? 0.7) } } : {}),
      ...(map ? { uPropMap: { value: map }, uPropUv: { value: map.matrix } } : {}),
      // uFadePivot: the point (instance metres) a far prop shrinks into
      ...(options.fade ? { uFade: { value: new THREE.Vector2(...options.fade) }, uFadePivot: { value: new THREE.Vector3() } } : {}),
    },
    vertexShader: /* glsl */ `
      uniform float uExag;
      uniform float uTime;
      uniform vec4 uSeason;
      attribute float iGround;
      varying float vHash;
      varying vec3 vNormal;
      varying vec3 vWorld;
      varying vec3 vTint;
      #ifdef PROP_MAP
        uniform mat3 uPropUv;
        varying vec2 vPropUv;
      #endif
      #ifdef FOLIAGE
        attribute float aShade;
        varying float vShade;
        ${LEAF_VERTEX}
      #endif
      varying float vLocalY;
      #ifdef SURFACE
        ${SURFACE_VERTEX}
      #endif
      #ifdef GLOW_PARTS
        attribute vec4 aLamp;
        // per lamp: 1 lit, 0 knocked down (dark)
        attribute float iOn;
        varying float vGlow;
      #endif
      #ifdef FADE
        uniform vec2 uFade;
        uniform vec3 uFadePivot;
        uniform vec3 uCameraPos;
      #endif
      void main() {
        vLocalY = position.y;
        #ifdef SURFACE
          #ifdef USE_INSTANCING
            surfaceFrame(position, normal, instanceMatrix);
          #else
            surfaceFrame(position, normal, mat4(1.0));
          #endif
        #endif
        #ifdef GLOW_PARTS
          vGlow = aLamp.a * iOn;
        #endif
        vec3 local = position;
        #if defined(FADE) && defined(USE_INSTANCING)
          {
            // small props shrink away with distance (a few pixels by then) and are dropped past it
            vec4 at = modelMatrix * vec4(instanceMatrix[3].xyz, 1.0);
            at.y += iGround * uExag;
            float keep = 1.0 - smoothstep(uFade.x, uFade.y, distance(at.xyz, uCameraPos));
            if (keep <= 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
            local = uFadePivot + (local - uFadePivot) * keep;
          }
        #endif
        vHash = 0.0;
        #ifdef USE_INSTANCING
          { float _h = dot(instanceMatrix[3].xz, vec2(0.1031, 0.11369)); _h = fract(_h * (_h + 33.33)); vHash = fract(_h); }
        #endif
        #ifdef BROADLEAF
          // winter: the crown shrinks away (each tree a little apart), leaving bare branches
          float leafy = clamp((1.0 - uSeason.w) * 1.6 - vHash * 0.6, 0.0, 1.0);
          local = mix(vec3(0.0, 0.45, 0.0), local, leafy);
        #endif
        #ifdef BRANCHES
          // bare branches only show while there is some winter
          if (uSeason.w < 0.01) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
        #endif
        vec4 p = vec4(local, 1.0);
        vec3 n = normal;
        #ifdef USE_INSTANCING
          p = instanceMatrix * p;
          // inverse-transpose for scaled instances (flat pine crowns are very non-uniform)
          mat3 im = mat3(instanceMatrix);
          n = im * (n / vec3(dot(im[0], im[0]), dot(im[1], im[1]), dot(im[2], im[2])));
        #endif
        #ifdef FOLIAGE
          vShade = aShade;
          #ifdef USE_INSTANCING
            leafFrame(local, normal, instanceMatrix);
          #else
            leafFrame(local, normal, mat4(1.0));
          #endif
          #ifdef USE_INSTANCING
            // gentle wind: the crown top sways, the base stays put; phase from position
            vec2 phase = instanceMatrix[3].xz * 0.37;
            float amp = aShade * aShade * 0.05 * length(instanceMatrix[1].xyz);
            p.x += sin(uTime * 1.25 + phase.x) * amp;
            p.z += cos(uTime * 0.95 + phase.y) * amp * 0.7;
          #endif
        #endif
        #ifdef GLOW_PARTS
          vTint = aLamp.rgb;
        #elif defined(USE_INSTANCING_COLOR)
          vTint = instanceColor;
        #else
          vTint = vec3(1.0);
        #endif
        #ifdef PROP_MAP
          vPropUv = (uPropUv * vec3(uv, 1.0)).xy;
        #endif
        vec4 world = modelMatrix * p;
        world.y += iGround * uExag;
        vWorld = world.xyz;
        vNormal = normalize(mat3(modelMatrix) * n);
        gl_Position = projectionMatrix * viewMatrix * world;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform vec3 uSun;
      uniform vec3 uSunColor;
      uniform vec3 uAmbient;
      uniform float uNight;
      uniform float uGlow;
      // A light source's colour at its glow (uGlow): brighter, and deeper in hue by as much, since
      // the tone curve whitens what is bright channel by channel (a warm window at twice the light
      // would come out near white, not warm)
      vec3 glowing(vec3 tone) { return pow(max(tone, vec3(0.0)), vec3(1.0 + 0.6 * (uGlow - 1.0))) * uGlow; }
      ${headlightShader(55, 18, 0.008)}
      ${SUN_SHADOW}

      
      uniform vec3 uCameraPos;
      uniform vec3 uFogColor;
      ${SKY_LIGHT}
      uniform float uFogNear;
      uniform float uFogFar;
      uniform float uTileFade;
      varying vec3 vNormal;
      varying vec3 vWorld;
      varying vec3 vTint;
      #ifdef PROP_MAP
        uniform sampler2D uPropMap;
        varying vec2 vPropUv;
      #endif
      varying float vHash;
      uniform vec4 uSeason;
      #ifdef FOLIAGE
        varying float vShade;
        ${LEAF_FRAGMENT}
      #endif
      varying float vLocalY;
      #ifdef SURFACE
        ${SURFACE_FRAGMENT}
      #endif
      #ifdef GLOW_PARTS
        varying float vGlow;
        uniform float uLampOmni;
      #endif
      void main() {
        vec3 n = normalize(vNormal);
        vec3 tint = vTint;
        #ifdef PROP_MAP
          tint *= texture2D(uPropMap, vPropUv).rgb;
        #endif
        #ifdef BROADLEAF
          // one colour per tree for the season (linear colours)
          float h = vHash;
          vec3 summer = tint.g < max(tint.r, tint.b) ? vec3(0.078, 0.21, 0.042) : tint;
          vec3 spring = h < 0.45 ? vec3(0.89, 0.39, 0.55) : h < 0.65 ? vec3(0.9, 0.86, 0.79) : vec3(0.27, 0.58, 0.14);
          vec3 autumn = h < 0.3 ? vec3(0.77, 0.45, 0.045) : h < 0.6 ? vec3(0.69, 0.18, 0.024) : h < 0.85 ? vec3(0.48, 0.056, 0.025) : vec3(0.39, 0.37, 0.07);
          tint = spring * uSeason.x + summer * uSeason.y + autumn * (uSeason.z + uSeason.w);
        #endif
        if (!gl_FrontFacing) n = -n;
        #ifdef FOLIAGE
          // soft foliage: wrapped light (no hard terminator), gentle top-to-bottom
          // shading, leaf-clump dapple and a bright rim like light through leaves
          float wrap = dot(n, uSun) * 0.5 + 0.5;
          float sunSeen = sunShadow(vWorld, n);
          vec3 light = uAmbient * (0.8 + 0.11 * n.y) * shadeSky(sunSeen) + uSunColor * 0.68 * wrap * wrap * sunSeen + headlight(vWorld, n);
          vec3 color = uColor * tint * light;
          color *= mix(0.74, 1.08, vShade);
          color = leafy(color, distance(vWorld, uCameraPos));
          vec3 toEye = normalize(uCameraPos - vWorld);
          float rim = pow(1.0 - max(dot(n, toEye), 0.0), 2.0);
          color += uColor * tint * vec3(0.12, 0.15, 0.07) * rim;
        #else
          // read on the shaded side too: a prop in a house's shadow is as dim as the ground there
          float sunSeen = sunShadow(vWorld, n);
          vec3 light = uAmbient * (0.69 + 0.25 * n.y) * shadeSky(sunSeen) + uSunColor * 0.68 * max(dot(n, uSun), 0.0) * sunSeen + headlight(vWorld, n);
          vec3 color = uColor * tint * light;
          #ifdef SURFACE
            color = surfaced(color, distance(vWorld, uCameraPos));
          #endif
        #endif
        #ifdef SHINY
          // a little metal: soft sun highlight plus a cool sky sheen on top
          vec3 eye = normalize(uCameraPos - vWorld);
          float spec = pow(max(dot(n, normalize(uSun + eye)), 0.0), 28.0);
          color += uSunColor * 0.88 * spec + uAmbient * 0.07 * max(n.y, 0.0);
        #endif
        #ifdef GLOW_PARTS
          // The diffuser's daytime tint is also the colour it emits at night.
          float strength = mix(2.2 * uNight, 0.65 + 3.1 * uNight, uLampOmni);
          color += glowing(tint) * strength * vGlow;
          color = mix(color, tint * 0.55, vGlow * uLampOmni * (0.35 + 0.45 * uNight));
        #endif
        float fog = 1.0 - (1.0 - smoothstep(uFogNear, uFogFar, distance(vWorld, uCameraPos))) * uTileFade;
        color = mix(color, skyLight(normalize(vWorld - uCameraPos)), fog);
        gl_FragColor = linearToOutputTexel(vec4(color, 1.0));
      }
    `,
  });
}

/**
 * All trees and shrubs of the catalog (map/floraModels) in one material.
 * Per instance: leaf colour (instanceColor), bark colour (iBark) and traits
 * (iTraits: habit, autumn colour). Deciduous crowns fall away in winter and
 * leave the bare limbs; semi-deciduous ones thin out; evergreens only dull a
 * little; grass turns ochre.
 */
/**
 * `smallFade` (shrubs, grass, hedges): [from, to] metres from the camera over which each plant
 * shrinks into its foot, to nothing: their batches are hidden past that, and no thicket pops in.
 * `forest`: the plants are drawn all at once from a table (forest.ts), not batch by batch.
 */
export function floraLit(uniforms: SimpleLitUniforms, smallFade?: { value: THREE.Vector2 }, forest?: ForestUniforms) {
  return new THREE.ShaderMaterial({
    uniforms: { ...uniforms, uTime: worldTime, uSeason: seasonWeights, uSnow: snowCover, ...leaves(), ...bark(), ...(smallFade ? { uSmallFade: smallFade } : {}), ...forest },
    defines: { ...(smallFade ? { SMALL_FADE: '' } : {}), ...(forest ? { FOREST: '' } : {}) },
    vertexShader: /* glsl */ `
      uniform float uExag;
      #ifdef SMALL_FADE
        uniform vec2 uSmallFade;
        uniform vec3 uCameraPos;
      #endif
      uniform float uTime;
      uniform vec4 uSeason;
      uniform float uSnow;
      #ifdef FOREST
        ${FOREST_VERTEX}
      #else
        attribute float iGround;
        attribute vec3 iBark;
        attribute vec4 iTraits;
        attribute float iChar;
        attribute float iBreak;
        #define tileMatrix modelMatrix
      #endif
      attribute float aPart;
      attribute float aJoin;
      attribute vec4 aCenter;
      varying vec3 vNormal;
      varying vec3 vWorld;
      varying vec3 vColor;
      varying float vLeaf;
      varying float vShade;
      varying float vClip;
      ${LEAF_VERTEX}
      void main() {
        #ifdef FOREST
          if (!pickPlant()) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
        #endif
        // iBreak > 0 keeps the stump (below the cut); < 0 is the piece that comes off
        vClip = (iBreak > 0.001 && aJoin >= iBreak) || (iBreak < -0.001 && aJoin < -iBreak) ? 1.0 : 0.0;
        float hash = dot(instanceMatrix[3].xz, vec2(0.1031, 0.11369)); hash = fract(hash * (hash + 33.33));
        float habit = iTraits.x;
        #ifdef SHADOW_PASS
          if (habit > 2.5) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
        #endif
        vec3 summer = instanceColor;
        vec3 autumn = iTraits.yzw * mix(0.82, 1.15, fract(hash * 7.31));
        vec3 leaf = summer;
        float leafy = 1.0;
        if (habit < 0.5) {
          leaf = summer * (1.0 - 0.15 * uSeason.w);
        } else if (habit < 1.5) {
          // deciduous: fresh green or blossom in spring, autumn colours, bare in winter
          vec3 spring = hash < 0.07 ? vec3(0.89, 0.42, 0.58) : hash < 0.12 ? vec3(0.9, 0.86, 0.8) : summer * vec3(1.15, 1.3, 0.85);
          leaf = spring * uSeason.x + summer * uSeason.y + autumn * (uSeason.z + uSeason.w);
          leafy = clamp((1.0 - uSeason.w) * 1.6 - hash * 0.6, 0.0, 1.0);
        } else if (habit < 2.5) {
          leaf = mix(summer, autumn, 0.6 * (uSeason.z + uSeason.w));
          leafy = 1.0 - 0.45 * uSeason.w;
        } else {
          // grass / undergrowth: ochre in autumn, snow only where the latitude allows it
          leaf = mix(summer, autumn, 0.7 * uSeason.z);
          leaf = mix(leaf, vec3(0.9, 0.925, 0.95), uSeason.w * uSnow);
        }
        float aShade = aCenter.w;
        vLeaf = aPart;
        vShade = aShade;
        // (on bark: which bark. The birch shape is also the alder's and the willow's, whose bark
        // is dark: white paper with black marks only on a pale trunk)
        if (aPart < 0.5 && aShade > 0.5 && aShade < 1.5 && dot(iBark, vec3(0.2126, 0.7152, 0.0722)) < 0.45) vShade = 0.0;
        vColor = aPart > 0.5 ? leaf : mix(iBark, vec3(0.014, 0.010, 0.008), iChar);
        vec3 local = position;
        // each foliage mass shrinks into its own centre (no sliding toward the trunk); at zero it is gone
        #ifdef FOREST
          // (on the way to another level of detail its limbs fold in with it)
          leafy *= stage;
          if (aPart < 0.5) local.xz *= stage;
        #endif
        if (aPart > 0.5) local = mix(aCenter.xyz, local, leafy * (1.0 - iChar));
        #ifdef SMALL_FADE
          vec4 foot = tileMatrix * vec4(instanceMatrix[3].xyz, 1.0);
          foot.y += iGround * uExag;
          float keep = 1.0 - smoothstep(uSmallFade.x, uSmallFade.y, distance(foot.xyz, uCameraPos));
          if (keep <= 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
        #endif
        leafFrame(local, normal, instanceMatrix);
        #ifdef SMALL_FADE
          // A finer leaf pattern on bushes and clipped hedges.
          vLeafPos *= 1.8;
          local *= keep;
        #endif
        vec4 p = instanceMatrix * vec4(local, 1.0);
        mat3 im = mat3(instanceMatrix);
        vec3 n = im * (normal / vec3(dot(im[0], im[0]), dot(im[1], im[1]), dot(im[2], im[2])));
        // gentle wind: crown tops sway, trunks stay put
        float amp = aPart * aShade * aShade * 0.012 * position.y * (1.0 - iChar);
        vec2 phase = instanceMatrix[3].xz * 0.37;
        p.x += sin(uTime * 1.25 + phase.x) * amp;
        p.z += cos(uTime * 0.95 + phase.y) * amp * 0.7;
        vec4 world = tileMatrix * p;
        world.y += iGround * uExag;
        vWorld = world.xyz;
        vNormal = normalize(mat3(tileMatrix) * n);
        gl_Position = projectionMatrix * viewMatrix * world;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uSun;
      uniform vec3 uSunColor;
      uniform vec3 uAmbient;
      ${headlightShader(55, 18, 0.008)}
      ${SUN_SHADOW}
      uniform vec3 uCameraPos;
      uniform vec3 uFogColor;
      ${SKY_LIGHT}
      uniform float uFogNear;
      uniform float uFogFar;
      #ifdef FOREST
        varying float vTileFade;
        #define uTileFade vTileFade
      #else
        uniform float uTileFade;
      #endif
      varying vec3 vNormal;
      varying vec3 vWorld;
      varying vec3 vColor;
      varying float vLeaf;
      varying float vShade;
      varying float vClip;
      ${LEAF_FRAGMENT}

      float barkHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float barkNoise(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(barkHash(i), barkHash(i + vec2(1.0, 0.0)), f.x), mix(barkHash(i + vec2(0.0, 1.0)), barkHash(i + vec2(1.0, 1.0)), f.x), f.y);
      }
      uniform sampler2D uBark;
      uniform float uBarkOn;
      // Bark, in the plant's own frame, near the camera only (a trunk far off is a line): the
      // photographed bark of its kind wrapped round the trunk; until that has loaded, furrows
      // running up the trunk (narrow across it, long along it) with paler plates between them.
      vec3 barky(vec3 color, float dist) {
        float near = 1.0 - smoothstep(60.0, 140.0, dist);
        if (near <= 0.0) return color;
        vec3 w = abs(normalize(vLeafN));
        if (uBarkOn > 0.5) {
          vec3 k = w * w;
          k /= k.x + k.y + k.z;
          // a tile of bark to 1.1 m of trunk (palm: 0.8 m, its leaf bases a hand high)
          vec3 p = vLeafPos / (vShade > 1.5 ? 0.8 : 1.1);
          vec3 t = texture2D(uBark, p.zy).rgb * k.x + texture2D(uBark, p.xz).rgb * k.y + texture2D(uBark, p.xy).rgb * k.z;
          float shade = vShade > 1.5 ? t.b : vShade > 0.5 ? t.g : t.r;
          return color * mix(1.0, 2.0 * shade, near);
        }
        float wx = w.x * w.x, wz = w.z * w.z;
        vec2 grain = vec2(11.0, 1.4);
        float a = barkNoise(vLeafPos.zy * grain) * 0.65 + barkNoise(vLeafPos.zy * grain * 2.7) * 0.35;
        float b = barkNoise(vLeafPos.xy * grain) * 0.65 + barkNoise(vLeafPos.xy * grain * 2.7) * 0.35;
        float ridge = (a * wx + b * wz) / (wx + wz + 1e-4);
        float furrow = smoothstep(0.22, 0.5, ridge);
        return color * mix(1.0, mix(0.5, 1.22, furrow) * (0.9 + 0.2 * ridge), near);
      }
      void main() {
        if (vClip > 0.5) discard;
        vec3 n = normalize(vNormal);
        if (!gl_FrontFacing) n = -n;
        vec3 color;
        if (vLeaf > 0.5) {
          // soft foliage: wrapped light, darker inside and below, leaf dapple, a bright rim
          float wrap = dot(n, uSun) * 0.5 + 0.5;
          float sunSeen = sunShadow(vWorld, n);
          vec3 light = uAmbient * (0.8 + 0.11 * n.y) * shadeSky(sunSeen) + uSunColor * 0.68 * wrap * wrap * sunSeen + headlight(vWorld, n);
          color = vColor * light * mix(0.72, 1.08, vShade);
          color = leafy(color, distance(vWorld, uCameraPos));
          float rim = pow(1.0 - max(dot(n, normalize(uCameraPos - vWorld)), 0.0), 2.0);
          color += vColor * vec3(0.12, 0.15, 0.07) * rim;
        } else {
          // read on the shaded side too: a prop in a house's shadow is as dim as the ground there
          float sunSeen = sunShadow(vWorld, n);
          vec3 light = uAmbient * (0.69 + 0.25 * n.y) * shadeSky(sunSeen) + uSunColor * 0.68 * max(dot(n, uSun), 0.0) * sunSeen + headlight(vWorld, n);
          color = barky(vColor, distance(vWorld, uCameraPos)) * light;
        }
        float fog = 1.0 - (1.0 - smoothstep(uFogNear, uFogFar, distance(vWorld, uCameraPos))) * uTileFade;
        color = mix(color, skyLight(normalize(vWorld - uCameraPos)), fog);
        gl_FragColor = linearToOutputTexel(vec4(color, 1.0));
      }
    `,
  });
}
