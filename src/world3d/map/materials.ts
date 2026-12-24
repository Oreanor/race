import * as THREE from 'three';
import { SOUTHERN } from '../buildings/skins.ts';
import { seasonWeights, snowCover } from './simpleLit.ts';
import {
  AERIAL_DETAIL,
  COMMON,
  LAMP_FRAGMENT,
  LAMP_VERTEX,
  hex,
  lampMapUniform,
} from './shaders/common.ts';
import type { BaseUniforms } from './shaders/uniforms.ts';
import { ASPHALT, RAIL_HALF_GAUGE, SLEEPER_PITCH, TRACK_HALF, TRACK_REPEAT } from '../tiles/roadStyle.ts';
import { BEACH } from '../tiles/groundVector.ts';
import { asset } from '../../config/basePath.ts';
import { ATLAS, ATLAS_GLSL, buildingAtlas } from './buildingAtlas.ts';
import { SURFACE_REPEAT, surfaceNoise } from './surfaceNoise.ts';
import { mirrorUniforms, wetGlsl } from './screenMirror.ts';
import { CONTACT_GLSL, contactUniforms, type GroundContact } from './groundContact.ts';

export type { BaseUniforms } from './shaders/uniforms.ts';
export { baseUniforms } from './shaders/uniforms.ts';
export { FIRE_SOOT_S, MAX_FIRES, MAX_SHOTS } from './shaders/common.ts';
export { farBuildingMaterial, distantFacadeMaterial, flatFromFirstVertex } from './facadeMaterial.ts';

// Shaders of the base world (ground, roads, water). Facade lives in facadeMaterial.ts.

/** one tiling repeat of the detail map (m) */
const DETAIL_REPEAT = 9;

/**
 * The ground's detail map, shared by the ground, land-use and road shaders: R grass,
 * G sand, B earth, A asphalt — each a grain centred on 0.5. The colour stays the
 * surface's own; only the pattern comes from here. `uDetailShift` keeps the pattern
 * fixed to the world when the scene origin moves (vWorld is around that origin).
 */
export const groundDetail = {
  uDetail: { value: new THREE.DataTexture(new Uint8Array([128, 128, 128, 128]), 1, 1) as THREE.Texture },
  uDetailOn: { value: 0 },
  uDetailShift: { value: new THREE.Vector2() },
  /** fixed pattern metres per scene metre (the scene's metre changes with the origin's latitude) */
  uDetailScale: { value: 1 },
  /** Near/far metres where the ground grain fades. Medium stays 140–420. */
  uDetailFade: { value: new THREE.Vector2(140, 420) },
  /**
   * The origin in fixed pattern metres from a fixed epoch (see setGroundDetailOrigin), for the
   * shaders' noise (grass tone, asphalt wear, water chop): on raw scene positions it jumped at every rebase
   */
  uWorldShift: { value: new THREE.Vector2() },
};
/** metres per mercator unit the pattern is laid out in: the first origin's, kept for the session */
let detailMetersPer01 = 0;
groundDetail.uDetail.value.needsUpdate = true;

/**
 * Where the scene origin sits (mercator 0..1) and the scene's metres per mercator unit (call
 * on every rebase). The pattern is laid out in one fixed scale for the session: the scene's
 * metre follows the origin's latitude, and the origin's position in those metres (tens of
 * thousands of km) moved by tens of metres with every rebase — the grass pattern jumped.
 */
export function setGroundDetailOrigin(x01: number, y01: number, metersPer01: number) {
  if (!detailMetersPer01) detailMetersPer01 = metersPer01;
  const period = DETAIL_REPEAT * 64;
  const fold = (v: number) => ((v % period) + period) % period;
  groundDetail.uDetailShift.value.set(fold(x01 * detailMetersPer01), fold(y01 * detailMetersPer01));
  groundDetail.uDetailScale.value = detailMetersPer01 / metersPer01;
  // The noise's zero (the epoch) stays where it is while the origin moves about it: folding the
  // origin itself every 10 km moved every point's noise coordinate by 10 km whenever a rebase
  // crossed a fold line — the whole ground's pattern (grass tone, asphalt, water) jumped at once.
  // Only a jump far away (a flight, another city) takes a new epoch, so float32 keeps its detail.
  const x = x01 * detailMetersPer01, y = y01 * detailMetersPer01;
  if (Math.abs(x - worldEpoch[0]) > WORLD_REACH || Math.abs(y - worldEpoch[1]) > WORLD_REACH || !worldEpochSet) {
    worldEpoch[0] = Math.floor(x / WORLD_FOLD) * WORLD_FOLD;
    worldEpoch[1] = Math.floor(y / WORLD_FOLD) * WORLD_FOLD;
    worldEpochSet = true;
  }
  groundDetail.uWorldShift.value.set(x - worldEpoch[0], y - worldEpoch[1]);
  anchor.x = x;
  anchor.y = y;
}

const anchor = { x: 0, y: 0, scale: 1 };
/** The scene's origin in the session's fixed metres (whole, not folded), and those metres to one of the scene's. */
export function groundAnchor() {
  anchor.scale = groundDetail.uDetailScale.value;
  return anchor;
}

/** where a new epoch of the world-anchored noise is put (a multiple of this, m) */
const WORLD_FOLD = 10000;
/** how far (m) the origin may move from the epoch before a new one is taken (float32 still keeps cm detail) */
const WORLD_REACH = 60000;
const worldEpoch: [number, number] = [0, 0];
let worldEpochSet = false;

/** GLSL: a world-anchored ground position (east, south metres) for noise, steady across rebases. */
const ANCHOR = /* glsl */ `
  uniform vec2 uWorldShift;
  uniform float uDetailScale;
  vec2 anchored(vec2 xz) { return xz * uDetailScale + uWorldShift; }
`;

let groundTexture: THREE.Texture | null = null;
const groundPatterns: THREE.Texture[] = [];
// Share the neutral 1x1 texel until the four pavement patterns have loaded.
const pavingTexture = { value: groundDetail.uDetail.value };
const yardTexture = { value: groundDetail.uDetail.value };
/** Load the packed ground and sidewalk patterns once, shared across world tiles. */
export function useGroundTexture(anisotropy = 4, onLoad?: () => void) {
  if (!groundTexture) {
    const loader = new THREE.TextureLoader();
    const load = (file: string, ready: (texture: THREE.Texture) => void) => {
      const texture = loader.load(asset(file), ready);
      texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
      texture.colorSpace = THREE.NoColorSpace; // data, not colour
      texture.anisotropy = anisotropy;
      groundPatterns.push(texture);
      texture.premultiplyAlpha = false;
      return texture;
    };
    groundTexture = load('/textures/ground-realistic.webp', () => onLoad?.());
    load('/textures/paving.webp', t => {
      pavingTexture.value = t;
      onLoad?.();
    });
    load('/textures/yards.webp', t => {
      yardTexture.value = t;
      onLoad?.();
    });
  }
  for (const texture of groundPatterns) {
    if (texture.anisotropy === anisotropy) continue;
    texture.anisotropy = anisotropy;
    if (texture.image) texture.needsUpdate = true;
  }
  groundDetail.uDetail.value = groundTexture;
  groundDetail.uDetailOn.value = 1;
}

/** Stretch the existing ground-grain mapping with the quality preset. */
export function setGroundMapping(scale = 1) {
  const reach = Number.isFinite(scale) && scale > 0 ? scale : 1;
  groundDetail.uDetailFade.value.set(140 * reach, 420 * reach);
}

/** GLSL: the four grains at a world point, -0.5 … 0.5, faded out with distance (no shimmer far off). */
const DETAIL = /* glsl */ `
  uniform sampler2D uDetail;
  uniform sampler2D uSurface;
  uniform float uDetailOn;
  uniform vec2 uDetailShift;
  uniform vec2 uDetailFade;
  ${ANCHOR}
  vec4 surfacePattern(vec3 world) {
    return texture2D(uSurface, (world.xz * uDetailScale + uDetailShift) / ${SURFACE_REPEAT.toFixed(1)}) - 0.5;
  }
  vec4 groundGrain(vec3 world) {
    if (uDetailOn < 0.5) return vec4(0.0);
    float near = 1.0 - smoothstep(uDetailFade.x, uDetailFade.y, distance(world, uCameraPos));
    if (near <= 0.0) return vec4(0.0);
    return (texture2D(uDetail, (world.xz * uDetailScale + uDetailShift) / ${DETAIL_REPEAT.toFixed(1)}) - 0.5) * near;
  }
`;

/** Terrain tile with its ground raster. One material per tile (own texture). */
const GROUND_VERTEX = /* glsl */ `
  uniform float uExag;
  attribute float aGround;
  attribute vec3 aColor;
  /** overlays: 0 solid … 1 gone across a soft edge (absent: 0) */
  attribute float aEdge;
  attribute float aYard;
  varying float vYard;
  varying vec3 vColor;
  varying vec3 vWorld;
  varying float vEdge;
  ${LAMP_VERTEX}
  void main() {
    vColor = aColor;
    vEdge = aEdge;
    vYard = aYard;
    vLampUv = position.xz / uTileSpan;
    vec4 world = modelMatrix * vec4(position.x, position.y + aGround * uExag, position.z, 1.0);
    vWorld = world.xyz;
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;

const GROUND_FRAGMENT = /* glsl */ `
  ${COMMON}
  ${CONTACT_GLSL}
  ${LAMP_FRAGMENT}
  ${DETAIL}
  ${AERIAL_DETAIL}
  ${wetGlsl()}
  #ifdef BROKEN_STREETS
    uniform sampler2D uBrokenStreet;
  #endif
  uniform vec4 uSeason;
  uniform float uSnow;
  uniform float uMown;
  uniform sampler2D uYard;
  uniform sampler2D uPaving;
  uniform float uSkin;
  varying float vYard;
  varying vec3 vColor;
  varying vec3 vWorld;
  varying float vEdge;
  void main() {
    vec3 n = normalize(cross(dFdx(vWorld), dFdy(vWorld)));
    if (n.y < 0.0) n = -n;
    float cutFace = 1.0 - smoothstep(0.0, 0.2, n.y);
    // winter snow on grass / woods / parks only — roads and beige city stay clear;
    // uSnow is 0 equatorward of ~42° so mild winters stay green
    float greenish = smoothstep(0.02, 0.1, vColor.g - max(vColor.r, vColor.b))
      * smoothstep(0.4, 0.55, vColor.g);
    float aerial = aerialDetail(distance(vWorld, uCameraPos), 160.0, 430.0);
    vec2 wa = anchored(vWorld.xz);
    float snowShare = uSeason.w * uSnow * greenish;
    vec3 snow = vec3(0.91, 0.935, 0.96) * 0.98;
    if (snowShare > 0.0 && aerial < 1.0) {
      snow *= 1.0 + 0.051 * sin(wa.x * 1.55) * sin(wa.y * 1.7) * (1.0 - aerial);
    }
    // the texture's grain on grass, sand and earth: warm (yellow-brown) ground is sand when light,
    // earth when dark; grey city ground and concrete take the asphalt grain, softer than the road's,
    // and wear in broad lighter and darker stretches (ice and snow-white ground stay plain)
    // Let the grass fade out the sand grain continuously across a mixed bank.
    float warm = smoothstep(0.05, 0.08, vColor.g - vColor.b) * (1.0 - greenish);
    float lum = dot(vColor, vec3(0.2126, 0.7152, 0.0722));
    float sandy = warm * smoothstep(0.7, 0.74, lum);
    float spread = max(vColor.r, max(vColor.g, vColor.b)) - min(vColor.r, min(vColor.g, vColor.b));
    float paved = (1.0 - greenish) * (1.0 - warm) * (1.0 - smoothstep(0.06, 0.1, spread)) * (1.0 - smoothstep(0.92, 0.95, lum));
    vec4 pattern = surfacePattern(vWorld);
    // Broad changes in hue survive the fine grain's fade. Keep the terrain and
    // its drive heights untouched: small undulations affect direct light only.
    float lawn = greenish * (1.0 - cutFace) * (1.0 - snowShare);
    vec3 tint = vec3(1.0) + lawn * (vec3(0.39, 0.21, 0.075) * pattern.r
      + vec3(0.012, -0.035, -0.036) + 0.115 * pattern.a * (1.0 - aerial));
    // Alternate the nap of cut lawns. Leave the base meadow and woods alone.
    float swath = abs(fract(dot(wa, vec2(0.15, -0.2))) - 0.5);
    tint += uMown * lawn * step(0.72, vColor.g) * (smoothstep(0.18, 0.32, swath) - 0.5)
      * 0.042 * (1.0 - smoothstep(50.0, 155.0, distance(vWorld, uCameraPos)));
    float detail = 1.0;
    if (aerial < 1.0) {
      if (vYard > 0.5) {
        // The periods must divide the 576 m origin wrap. Keep a little
        // variation at block scale after the joints fade into the distance.
        bool service = abs(vYard - 2.0) < 0.5;
        bool modern = uSkin == 1.0 || uSkin == 2.0;
        vec2 at = vWorld.xz * uDetailScale + uDetailShift;
        float near = 1.0 - smoothstep(25.0, 105.0, distance(vWorld, uCameraPos));
        float finish;
        if (service) {
          vec2 uv = at / 6.0;
          finish = (texture2D(uYard, uv).g - 0.5) * 0.34;
          // Saw cuts every three metres. Reduce contrast below a pixel.
          vec2 seam = abs(fract(uv * 2.0 + 0.5) - 0.5) * 3.0;
          vec2 pixel = max(fwidth(uv) * 6.0, vec2(0.012));
          vec2 line = (1.0 - smoothstep(vec2(0.0), pixel, seam)) * (0.012 / pixel);
          finish -= 0.24 * max(line.x, line.y);
        } else if (modern || uSkin == 3.0 || vYard > 2.5) {
          // A whole lot uses one pattern. Retain the industrial concrete
          // under every skin; use fan cobbles on traditional civic grounds.
          vec4 tiles = texture2D(uPaving, at / (modern ? 4.0 : 3.0)) - 0.5;
          finish = (modern ? (uSkin == 2.0 ? tiles.b : tiles.r)
            : (uSkin == 3.0 || vYard < 3.5 ? tiles.a : tiles.g)) * 0.46;
          if (modern) tint *= vec3(0.90, 0.95, 1.045);
          else if (uSkin == 3.0) tint *= vec3(0.93, 0.81, 0.78);
        } else {
          finish = (texture2D(uYard, at / 4.5).r - 0.5) * 0.48;
        }
        detail += (finish * near + 0.105 * pattern.r + 0.055 * pattern.a) * (1.0 - aerial);
      } else if (cutFace < 1.0 && greenish + warm + paved > 0.0) {
        vec4 grain = groundGrain(vWorld);
        float wear = 0.075 * pattern.r + 0.045 * pattern.a;
        detail += (grain.r * greenish * (grain.r > 0.0 ? 0.3 : 0.6) + grain.g * sandy * 0.5 + grain.b * (warm - sandy) * 0.55
          + (grain.a * 0.45 + wear) * paved) * (1.0 - aerial);
      }
      if (cutFace > 0.0) {
        // Project the earth grain onto both vertical planes so it has detail down the bank.
        vec2 uv = (vWorld.xz * uDetailScale + uDetailShift) / ${DETAIL_REPEAT.toFixed(1)};
        float y = vWorld.y * uDetailScale / ${DETAIL_REPEAT.toFixed(1)};
        float alongX = n.z * n.z / max(0.0001, dot(n.xz, n.xz));
        float earth = 0.0;
        if (uDetailOn > 0.5) {
          earth = mix(texture2D(uDetail, vec2(uv.y, y)).b, texture2D(uDetail, vec2(uv.x, y)).b, alongX) - 0.5;
        }
        detail = mix(detail, 1.0 + earth * 0.35 * (1.0 - aerial), cutFace);
      }
    }
    vec3 albedo = mix(vColor * tint * detail, snow, snowShare);
    vec2 contact = groundContact(vWorld);
    // Grass thins into soil at a verge; masonry has a much narrower
    // accumulation of dust. Preserve snow, sand, ice and the steep banks.
    float verge = smoothstep(0.08, 0.96, contact.g * (1.0 + 0.7 * pattern.a));
    float soil = lawn * verge;
    albedo = mix(albedo, vec3(0.62, 0.51, 0.35) * detail, soil * 0.78);
    if (vYard > 0.5 || paved > 0.5) albedo *= 1.0 - vec3(0.18, 0.205, 0.225) * verge;
    // sky light plus sunlight on the slope (hillshade comes from the real sun)
    // Soften the small facets along the bank. Its sand is less red than
    // desert sand, and the land-use overlays keep their own lighting.
    float bank = (1.0 - uMown) * warm * (1.0 - smoothstep(0.14, 0.26, vColor.r - vColor.b));
    vec3 sunNormal = mix(n, vec3(0.0, 1.0, 0.0), mix(bank * 0.82, 0.65, cutFace));
    sunNormal.xz += pattern.gb * (0.54 * lawn * (1.0 - aerial));
    float sunOn = max(dot(sunNormal, uSun), 0.0);
    float sunSeen = sunOn > 0.0 ? sunShadow(vWorld, n) : 1.0;
    sunOn *= cloudSun(vWorld) * sunSeen;
    vec3 light = uAmbient * 0.9 * shadeSky(sunSeen) + uSunColor * 0.55 * sunOn;
    vec3 pigment = toLinear(albedo);
    vec3 groundLit = moonSurface(pigment) * light * wallShade(contact.r) / 0.91 + pigment * (headlight(vWorld, n) + lampLight());
    #ifdef BROKEN_STREETS
      // Keep the ground solid under torn asphalt, with a wider scorched fringe.
      float burn = texture2D(uBrokenStreet, vLampUv).r;
      vec3 ash = vec3(0.018, 0.013, 0.011) * light * (0.8 + pattern.r * 0.5);
      groundLit = mix(groundLit, ash, smoothstep(0.01, 0.23, burn));
    #endif
    #ifdef SCREEN_MIRROR
      // paved squares and yards are as wet as the streets; lawns, sand and earth drink it
      groundLit = wetGround(groundLit, vWorld, n, (vYard > 0.5 ? 0.85 : 0.7 * smoothstep(0.6, 1.0, paved)) * (1.0 - snowShare) * smoothstep(0.75, 0.95, n.y), vec4(pattern.gb, pattern.ra) * 0.5);
    #endif
    // Break up straight outlines with both broad and tuft-sized variations.
    // Their influence vanishes at each end, including the bare beach.
    float solid = 1.0 - vEdge;
    solid += (0.54 * pattern.r + 0.48 * pattern.a) * (4.0 * solid * (1.0 - solid));
    gl_FragColor = linearToOutputTexel(vec4(fogged(groundLit, vWorld), smoothstep(0.0, 1.0, solid)));
  }
`;

/** Reset missing attributes to solid, ordinary ground after drawing a city tile. */
const SOLID_GROUND = { color: [1, 1, 1] as [number, number, number], uv: [0, 0] as [number, number], uv1: [0, 0] as [number, number], aEdge: [0], aYard: [0] };

/** The stencil's value where the land itself is what shows. */
const BARE_LAND = 1;

/** Terrain: vertex-coloured ground (bank colour next to water). */
export function groundMaterial(u: BaseUniforms, contact?: GroundContact) {
  return new THREE.ShaderMaterial({
    uniforms: { ...u, ...lampMapUniform(), ...contactUniforms(contact), uSeason: seasonWeights, uSnow: snowCover, uMown: { value: 0 }, uSurface: { value: surfaceNoise() }, uYard: yardTexture, uPaving: pavingTexture, ...groundDetail, ...mirrorUniforms },
    vertexShader: GROUND_VERTEX, fragmentShader: GROUND_FRAGMENT, defaultAttributeValues: SOLID_GROUND,
    stencilWrite: true, stencilRef: BARE_LAND, stencilZPass: THREE.ReplaceStencilOp,
  });
}

/**
 * Land-use polygons lying exactly on the terrain triangles; their layers are
 * stacked in draw order (landuse < landcover < park < airfield paving).
 * Drawn only where the land under them shows: the houses and streets are there before them
 * (opaqueOrder.ts), and by depth alone, pulled forward as they are, the lawns crept two pixels
 * up the walls and over the kerbs. (Without a stencil in the target the test always passes.)
 */
export function overlayMaterial(u: BaseUniforms, contact?: GroundContact) {
  return new THREE.ShaderMaterial({
    uniforms: { ...u, ...lampMapUniform(), ...contactUniforms(contact), uSeason: seasonWeights, uSnow: snowCover, uMown: { value: 1 }, uSurface: { value: surfaceNoise() }, uYard: yardTexture, uPaving: pavingTexture, ...groundDetail, ...mirrorUniforms },
    vertexShader: GROUND_VERTEX, fragmentShader: GROUND_FRAGMENT, defaultAttributeValues: SOLID_GROUND,
    // overlapping land-use polygons lie in the same plane: no depth writes, so they never
    // fight each other; the draw order (renderOrder per layer) decides which is on top
    depthWrite: false,
    stencilWrite: true, stencilFunc: THREE.EqualStencilFunc, stencilRef: BARE_LAND, stencilWriteMask: 0,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
    // soft ground edges blend into what lies under them; kept in the opaque pass (renderOrder)
    // and the canvas's own alpha left as it is
    blending: THREE.CustomBlending, blendEquation: THREE.AddEquation,
    blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
  });
}

/**
 * Water, drawn the comic way: a light swell, wind waves and ripples as layers of drifting
 * noise (no cos-grid), shown as flat light and dark strokes over the shore→deep colour and
 * the sky; the sun as a path of hard white flecks; broken foam along the banks, and the surf
 * rolling in along the sea's shores. The mesh is flat: the waves are all in the shading.
 */
export function waterMaterial(u: BaseUniforms) {
  return new THREE.ShaderMaterial({
    uniforms: { ...u, ...groundDetail, ...lampMapUniform(), ...mirrorUniforms, uSand: { value: hex(BEACH) } },
    vertexShader: /* glsl */ `
      ${LAMP_VERTEX}
      uniform float uExag;
      attribute float aGround;
      attribute float aShore;
      attribute vec3 aColor;
      varying float vShore;
      varying float vPool;
      varying float vSurf;
      varying float vSand;
      varying vec3 vWorld;
      void main() {
        vLampUv = position.xz / uTileSpan;
        vShore = aShore;
        vPool = aColor.r * 255.0;
        vSurf = aColor.g; // the sea: 0.4 (quays, rocks) … 1 (sand); other water 0
        vSand = aColor.b;
        vec4 world = modelMatrix * vec4(position.x, position.y + aGround * uExag, position.z, 1.0);
        vWorld = world.xyz;
        gl_Position = projectionMatrix * viewMatrix * world;
      }
    `,
    fragmentShader: /* glsl */ `
      ${COMMON}
      ${LAMP_FRAGMENT}
      ${DETAIL}
      ${AERIAL_DETAIL}
      ${wetGlsl()}
      uniform vec3 uSand;
      varying float vShore;
      varying float vPool;
      varying float vSurf;
      varying float vSand;
      varying vec3 vWorld;

      vec2 hash22(vec2 p) {
        vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
        p3 += dot(p3, p3.yzx + 33.33);
        return fract((p3.xx + p3.yz) * p3.zy) * 2.0 - 1.0;
      }
      // Gradient noise with its slope from the same four corners: x the value (about -0.5..0.5),
      // yz its gradient. A wave's height and its tilt in one lookup, where differencing the
      // height took four more. Quintic, so the tilt is smooth too (a cubic's creases showed
      // in the glints); value noise is flat at every corner, which set the glints out in a grid.
      vec3 noised(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0), du = 30.0 * f * f * (f * (f - 2.0) + 1.0);
        vec2 ga = hash22(i), gb = hash22(i + vec2(1.0, 0.0)), gc = hash22(i + vec2(0.0, 1.0)), gd = hash22(i + vec2(1.0, 1.0));
        float va = dot(ga, f), vb = dot(gb, f - vec2(1.0, 0.0)), vc = dot(gc, f - vec2(0.0, 1.0)), vd = dot(gd, f - vec2(1.0, 1.0));
        float k = va - vb - vc + vd;
        return vec3(va + u.x * (vb - va) + u.y * (vc - va) + u.x * u.y * k,
          ga + u.x * (gb - ga) + u.y * (gc - ga) + u.x * u.y * (ga - gb - gc + gd) + du * (u.yx * k + vec2(vb, vc) - va));
      }

      /**
       * One layer of waves: noise stretched along the crests (cell: metres across a wave and
       * along it), drifting across them at speed (m/s), steep being its slope (RMS). The
       * layers before it push it about a little, so no two frames of the lattice line up.
       * A layer whose waves are down to a few pixels (foot: a pixel's size on the water, m)
       * is left out: it would only shimmer. seen adds up what is drawn, so the sun's path
       * can stand in for the rest.
       */
      void waves(vec2 p, float foot, vec2 dir, vec2 cell, float speed, float steep, inout vec2 slope, inout float height, inout float seen) {
        float w = 1.0 - smoothstep(cell.x * 0.18, cell.x * 0.55, foot);
        if (w <= 0.0) return;
        vec2 across = vec2(-dir.y, dir.x);
        p += slope * cell.x * 1.5;
        vec3 nz = noised(vec2((dot(p, dir) - uClock * speed) / cell.x, dot(p, across) / cell.y));
        w *= steep;
        slope += w * 2.0 * (dir * nz.y + across * nz.z * (cell.x / cell.y));
        height += w * nz.x;
        seen += w * w;
      }

      void main() {
        vec2 p = anchored(vWorld.xz);
        float t = uClock;
        vec3 eyeVec = uCameraPos - vWorld;
        float dist = length(eyeVec);
        vec3 toEye = eyeVec / dist;
        float footX = length(dFdx(p)), footY = length(dFdy(p));
        float foot = sqrt(footX * footY), shoreW = fwidth(vShore);

        // a light swell, wind waves across it, and two sizes of ripple (a pool has ripples only)
        float calm = vPool > 0.5 ? 0.35 : 1.0;
        vec2 slope = vec2(0.0);
        float height = 0.0, seen = 0.0;
        waves(p, foot, vec2(0.819, 0.574), vec2(9.0, 26.0), 1.3, 0.045 * calm, slope, height, seen);
        waves(p, foot, vec2(0.996, -0.087), vec2(4.2, 10.0), 0.9, 0.075 * calm, slope, height, seen);
        waves(p, foot, vec2(0.469, 0.883), vec2(1.5, 3.0), 0.55, 0.1 * calm, slope, height, seen);
        waves(p, foot, vec2(-0.737, 0.675), vec2(0.6, 0.8), 0.3, 0.06 * calm, slope, height, seen);
        // the slope (variance) of the layers too small to draw here, and the steepness of those drawn
        float lost = max(0.02125 * calm * calm - seen, 0.0);
        float rough = sqrt(seen);

        float depth = smoothstep(0.0, 28.0, vShore);
        // soft mottling in the body of water, a touch lighter on the crests
        float body = 0.92 + 0.1 * vnoise(p * 0.02 + t * 0.01) + 0.5 * height;

        vec3 shallow = toLinear(vPool > 0.5 ? vec3(0.52, 0.84, 0.88) : vec3(0.34, 0.72, 0.76));
        vec3 deep = toLinear(vPool > 0.5 ? vec3(0.22, 0.58, 0.72) : vec3(0.08, 0.28, 0.42));
        // dusk-friendly: lean on ambient, keep a little sun on the surface.
        // houses and trees still shade the water; a car, a tank or a walker on it does not
        float sunAmt = max(uSun.y, 0.0);
        float sunSeen = sunShadowStill(vWorld, vec3(0.0, 1.0, 0.0));
        float sunVis = cloudSun(vWorld) * sunSeen;
        vec3 lit = uAmbient * 1.05 * shadeSky(sunSeen) + uSunColor * (0.22 + 0.28 * sunAmt) * sunVis;
        vec3 base = moonSurface(mix(shallow, deep, depth)) * body * lit;

        // the sky on the level water, smooth; the waves are drawn over it in flat strokes
        float fresnel = pow(1.0 - max(toEye.y, 0.0), 3.2);
        vec3 sky = toLinear(uFogColor) * vec3(0.82, 0.9, 1.02) * (0.55 + 0.45 * uAmbient.g / 0.73);
        vec3 color = mix(base, sky, 0.08 + 0.42 * fresnel);

        // A wave's far side takes the sky (a light stroke), the side facing the eye shows the
        // deep water (a dark one): two flat tones with a clean edge, not a gradient. The tilt is
        // counted in steepnesses, so the strokes cover the same share at any distance.
        vec2 away = -normalize(toEye.xz + vec2(1e-5, 0.0));
        float tilt = dot(slope, away) / max(rough, 0.02);
        float edgeW = clamp(fwidth(tilt), 0.02, 0.6);
        float strokes = smoothstep(0.02, 0.07, rough);
        #ifdef SCREEN_MIRROR
        // the banks, bridges and lights themselves, broken up by the waves
        if (dist < 1500.0) {
          vec3 facet = normalize(vec3(-slope.x * 0.55, 1.0, -slope.y * 0.55));
          vec3 ray = reflect(-toEye, facet);
          ray.y = max(ray.y, 0.02);
          vec4 seen = screenMirror(vWorld + vec3(0.0, 0.05, 0.0), normalize(ray), clamp(0.6 + 22.0 * lost, 0.6, 3.0));
          color = mix(color, seen.rgb * vec3(0.86, 0.93, 0.98), seen.a * (0.14 + 0.66 * fresnel) * (1.0 - smoothstep(900.0, 1500.0, dist)));
        }
        #endif
        color = mix(color, sky, 0.3 * strokes * smoothstep(1.0 - edgeW, 1.0 + edgeW, -tilt));
        color *= 1.0 - 0.16 * strokes * smoothstep(1.15 - edgeW, 1.15 + edgeW, tilt);

        // The sun on the water: a patch glints where its slope is the one that mirrors the sun
        // into the eye, to within the glint's size — hard-edged flecks, brighter than white.
        vec3 halfV = normalize(uSun + toEye);
        float miss = length(slope + halfV.xz / max(halfV.y, 0.05));
        const float GLINT = 0.055;
        float missW = clamp(fwidth(miss), 0.002, GLINT * 0.6);
        float flecks = 1.0 - smoothstep(GLINT - missW, GLINT + missW, miss);
        // Where the ripples are too small to draw their glints would be too: there the path is
        // the share of them that would glint (wider and fainter the more is left out, stronger
        // at a grazing angle), drawn as sparks a few pixels across at any distance.
        float spread = GLINT * GLINT + 2.0 * lost;
        float graze = clamp(0.3 / max(toEye.y, 0.01), 1.0, 3.0);
        float path = min(graze * GLINT * GLINT / spread, 1.0) * exp(-miss * miss / spread);
        float far = smoothstep(0.0, 0.7, 2.0 * lost / spread);
        if (far > 0.0 && path > 0.004) {
          // two sizes of spark, a power of two apart, faded one into the other (never finer
          // than 0.25 m: the noise's coordinates run out of digits)
          float lod = max(log2(max(footX, footY) * 2.5), -2.0);
          float l0 = floor(lod), blend = lod - l0;
          float size = exp2(l0);
          float s = mix(vnoise(p / size + vec2(t * 0.35, t * 0.2)), vnoise(p / (2.0 * size) + vec2(11.3 - t * 0.25, t * 0.3)), blend);
          // a blend of two is flatter than either: stretch it back, or the sparks thin out halfway
          s = (s - 0.5) / sqrt(blend * blend + (1.0 - blend) * (1.0 - blend)) + 0.5;
          float level = 1.0 - sqrt(min(path * 0.8, 1.0)) * 0.83;
          path = mix(path, smoothstep(level, level + 0.05, s), 0.8 * smoothstep(0.004, 0.02, path));
        }
        color += uSunColor * 3.0 * mix(flecks, path, far) * smoothstep(0.0, 0.08, uSun.y) * sunVis;

        // foam: noisy broken lace along the bank — never sin(x)*sin(y)
        float near = 1.0 - smoothstep(60.0, 420.0, dist);
        float edge = 1.0 - smoothstep(0.05, 1.15, vShore);
        float sand = smoothstep(0.1, 0.9, vSand) * (1.0 - smoothstep(7.0, 11.0, vShore));
        // the surf: how far out it starts (a beach 38 m, a quay 7 m), seen from farther than the lace
        float beach = clamp((vSurf - 0.4) / 0.6, 0.0, 1.0);
        float reach = mix(7.0, 38.0, beach);
        float surf = step(0.2, vSurf) * (1.0 - smoothstep(0.7, 1.0, vShore / reach)) * (1.0 - smoothstep(450.0, 1100.0, dist));
        if (surf > 0.0 || near > 0.0 && edge > 0.0 || sand > 0.0) {
          float lace = vnoise(p * 0.55 + t * 0.12) * 0.55 + vnoise(p * 1.4 - t * 0.2) * 0.45;
          float foam = edge * smoothstep(0.35, 0.72, lace) * (vPool > 0.5 ? 0.25 : 0.55) * near;
          float phase = t / 7.0 + 1.5 * vnoise(p * 0.021 + 5.3);
          if (surf > 0.0) {
            // Crests come in every 7 s. They crowd together and slow down as the water gets
            // shallow (the root of the distance), and some stretches of a crest run ahead.
            float ph = 0.62 * sqrt(vShore + 1.0) + phase + 0.2;
            float wave = floor(ph), g = ph - wave; // g: 0.2 on the crest, less before it, more behind
            // each crest has its own strong and weak stretches, with gaps between
            float power = smoothstep(0.22, 0.62, vnoise(p * 0.035 + wave * vec2(7.31, 3.77)));
            power *= surf * mix(0.45, 1.0, beach);
            float breaking = 1.0 - smoothstep(0.25, 0.75, vShore / reach);
            // the dark face before the crest, the hard white crest, the lace it leaves behind
            float gw = clamp(shoreW * 0.31 / sqrt(vShore + 1.0), 0.004, 0.2); // a pixel's share of a wave
            color *= 1.0 - 0.28 * power * smoothstep(0.0, 0.17, g) * (1.0 - smoothstep(0.2 - gw, 0.2 + gw, g));
            float ragged = (lace - 0.5) * 0.16;
            float wide = mix(0.035, 0.13, breaking);
            float crest = smoothstep(0.2 - gw, 0.2 + gw, g) * (1.0 - smoothstep(wide - gw, wide + gw, g - 0.2 + ragged));
            float left = smoothstep(0.2, 0.24, g) * (1.0 - smoothstep(0.3, 1.0, g)) * breaking;
            float trail = left * smoothstep(0.62 - 0.3 * left, 0.7 - 0.2 * left, lace);
            foam = max(foam, power * max(crest * mix(0.45, 0.95, breaking), 0.6 * trail));
          }
          if (sand > 0.0) {
            // The crest reaches the last two metres at phase zero. A quick
            // run up the beach, then a slower return over the wet sand.
            float cycle = fract(phase);
            float run = smoothstep(0.0, 0.32, cycle) * (1.0 - smoothstep(0.32, 1.0, cycle));
            float line = mix(1.95, 0.35, run) + (lace - 0.5) * 0.55 + 0.35 * (vnoise(p * 0.14) - 0.5);
            float wash = vShore - line;
            float wet = smoothstep(0.0, 1.65, vShore);
            float depthM = max(0.0, wash + 3.0 * height);

            // Continue the beach's grain and light into the water. As the
            // water deepens, its ripples distort the bed and red fades first.
            vec3 bed = vWorld;
            bed.xz += slope * min(depthM, 2.0) * 0.32;
            float grain = groundGrain(bed).g * (1.0 - aerialDetail(dist, 160.0, 430.0));
            vec3 pigment = toLinear(uSand * (1.0 + 0.5 * grain));
            vec3 light = uAmbient * 0.9 * shadeSky(sunSeen) + uSunColor * 0.55 * sunAmt * sunVis;
            vec3 bottom = moonSurface(pigment) * light / 0.91 + pigment * (headlight(vWorld, vec3(0, 1, 0)) + lampLight());
            bottom *= mix(vec3(1.0), vec3(0.68, 0.73, 0.78), wet);
            color = mix(color, bottom, sand * exp(-vec3(0.52, 0.23, 0.14) * depthM));

            // A broken fringe follows the water instead of outlining the polygon.
            float fringe = 1.0 - smoothstep(0.04, 0.35 + min(shoreW, 0.4), abs(wash));
            float froth = fringe * smoothstep(0.3, 0.74, lace) * near * (0.45 + 0.5 * run);
            foam = mix(foam, max(foam * smoothstep(0.0, 0.65, wash), froth) * smoothstep(0.0, 0.4, vShore), sand);
          }
          color = mix(color, toLinear(vec3(0.93, 0.97, 0.98)) * (uAmbient * shadeSky(sunSeen) + uSunColor * 0.35 * sunVis), foam);
        }

        gl_FragColor = linearToOutputTexel(vec4(fogged(color, vWorld), 1.0));
      }
    `,
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2,
  });
}

let trackTexture: THREE.DataTexture | null = null;
/**
 * Bake the ballast, three different ties, contact shadows and rusty rail feet once.
 * The steel running surfaces are in the road mesh, above the pavement at crossings.
 */
function trackMap() {
  if (trackTexture) return trackTexture;
  const W = 128, H = 64, data = new Uint8Array(W * H * 4);
  const hex = (c: string) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
  const ballast = hex('#817b72'), wood = hex('#594b41'), plate = hex('#403e39'), foot = hex('#614537');
  let seed = 9;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const across = ((i + 0.5) / W * 2 - 1) * TRACK_HALF, m = Math.abs(across);
    const along = (j + 0.5) / H * TRACK_REPEAT;
    const tie = Math.floor(along / SLEEPER_PITCH);
    const d = along - (tie + 0.5) * SLEEPER_PITCH;
    const end = Math.abs(across - (tie - 1) * 0.022) - 1.25;
    const rail = Math.abs(m - RAIL_HALF_GAUGE);
    let c = ballast;
    // Lighter exposed stones on the shoulders, darker fines near the track centre.
    let shade = 0.84 + Math.max(0, m - 1.04) * 0.46 + (rnd() - 0.5) * 0.38;
    if (end < 0.045 && Math.abs(d) < 0.17) shade *= 0.69;
    if (end < 0 && Math.abs(d) < 0.125) {
      c = wood;
      shade = 0.95 + (tie - 1) * 0.09 + rnd() * 0.09;
      if (d < -0.09) shade += 0.24;
      if (d > 0.09) shade -= 0.26;
      if (rail < 0.165 && Math.abs(d) < 0.095) { c = plate; shade = rail > 0.105 ? 1.4 : 0.9; }
    }
    if (rail < 0.115) shade *= 0.68;
    if (rail < 0.075) { c = foot; shade = rail > 0.045 ? 1.12 : 0.74; }
    const o = (j * W + i) * 4;
    for (let k = 0; k < 3; k++) data[o + k] = Math.max(0, Math.min(255, Math.round(c[k] * shade)));
    data[o + 3] = 255;
  }
  trackTexture = new THREE.DataTexture(data, W, H);
  trackTexture.wrapS = THREE.ClampToEdgeWrapping;
  trackTexture.wrapT = THREE.RepeatWrapping;
  trackTexture.magFilter = THREE.LinearFilter;
  trackTexture.minFilter = THREE.LinearMipmapLinearFilter;
  trackTexture.generateMipmaps = true;
  // Seen along the line the sleepers are the first thing to blur into a brown strip.
  trackTexture.anisotropy = 16;
  trackTexture.colorSpace = THREE.NoColorSpace; // sRGB values, made linear in the shader like vColor
  trackTexture.needsUpdate = true;
  return trackTexture;
}

/**
 * Roads (vertex colours), or with `track` the railway bed: one textured strip instead of
 * a shoulder, a bed, a ribbon a sleeper and four for the rails: a few times fewer triangles.
 */
export function roadMaterial(u: BaseUniforms, track = false, contact?: GroundContact) {
  const asphaltRGB = new THREE.Color().setStyle(ASPHALT, THREE.NoColorSpace).toArray().join(', ');
  return new THREE.ShaderMaterial({
    uniforms: {
      ...u, ...lampMapUniform(), ...contactUniforms(contact), ...groundDetail, ...buildingAtlas(), ...mirrorUniforms,
      ...(track ? { uTrack: { value: trackMap() } } : { uSurface: { value: surfaceNoise() }, uPaving: pavingTexture }),
    },
    defines: track ? { TRACK: 1 } : {},
    vertexShader: /* glsl */ `
      uniform float uSkin;
      uniform float uExag;
      attribute float aGround;
      attribute vec3 aColor;
      varying vec3 vColor;
      varying float vAcross;
      varying float vRoadData;
      varying vec3 vWorld;
      #ifdef TRACK
        varying vec2 vTrack;
      #endif
      ${LAMP_VERTEX}
      void main() {
        #ifdef TRACK
          vTrack = uv;
        #else
        vColor = aColor;
        // The street strips store their transverse coordinate in red.
        // Decode tags per vertex so the fragment sees one interpolant.
        vAcross = -1.0;
        vRoadData = 0.0;
        if (aColor.b == 0.0) {
          bool kerb = aColor.g > 0.9;
          vAcross = aColor.r + (kerb ? 2.0 : 0.0);
          // Paving channel on a sidewalk (-1 for a square), junction distance on asphalt.
          vRoadData = kerb ? aColor.g * 255.0 - 252.0 : aColor.g * (255.0 / 4.0);
          // A courtyard walk carries the step's skin mask in red (G=250).
          if (kerb && abs(vRoadData + 2.0) < 0.5) {
            int skin = uSkin == ${SOUTHERN}.0 ? 0 : int(uSkin + 0.5);
            if ((int(aColor.r * 255.0 + 0.5) & (1 << skin)) == 0) {
              gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
              return;
            }
            vAcross = 2.5;
            vRoadData = 0.0;
          }
          vColor = kerb ? (position.y < 0.0 ? vec3(0.26, 0.25, 0.23) : vec3(0.79, 0.775, 0.74))
            : vec3(${asphaltRGB});
          if (vRoadData < -0.5) vColor = vec3(0.815, 0.765, 0.68);
        } else if (aColor.b < 2.5 / 255.0) {
          vAcross = aColor.b < 1.5 / 255.0 ? -2.0 : -3.0;
        } else if (aColor.b < 5.5 / 255.0) {
          vAcross = -4.0;
        }
        #endif
        vLampUv = position.xz / uTileSpan;
        vec4 world = modelMatrix * vec4(position.x, position.y + aGround * uExag, position.z, 1.0);
        vWorld = world.xyz;
        gl_Position = projectionMatrix * viewMatrix * world;
      }
    `,
    fragmentShader: /* glsl */ `
      ${COMMON}
      ${LAMP_FRAGMENT}
      ${DETAIL}
      ${CONTACT_GLSL}
      ${ATLAS_GLSL}
      varying vec3 vColor;
      varying float vAcross;
      varying float vRoadData;
      uniform sampler2D uPaving;
      #ifdef BROKEN_STREETS
        uniform sampler2D uBrokenStreet;
      #endif
      varying vec3 vWorld;
      ${AERIAL_DETAIL}
      ${wetGlsl()}
      // how much of the water stays on this part of the street, and the stones it lies between
      float roadWet = 0.0;
      vec4 roadGrain = vec4(0.0);
      /**
       * Raised sidewalks have their own paving. Mapped paths and bridge
       * walls keep the stone and concrete from the building atlases.
       * The mesh has no normals: the slope comes from the screen derivatives.
       */
      float pavedSurface(float asphalt, float green, float lum, float aerial) {
        float near = (1.0 - smoothstep(90.0, 260.0, distance(vWorld, uCameraPos))) * (1.0 - aerial);
        if (near <= 0.0) return 1.0;
        vec3 fn = normalize(cross(dFdx(vWorld), dFdy(vWorld)));
        float wall = 1.0 - smoothstep(0.45, 0.7, abs(fn.y));
        vec2 at = anchored(vWorld.xz);
        if (vAcross > 1.5) {
          // 0 at the kerb, 1 at the back of the level walk, 2 at grade.
          float width = (vAcross - 2.0) * 2.0;
          float rim = 1.0 - smoothstep(0.14, 0.16, width);
          float seam = 1.0 - smoothstep(0.0, 0.016, abs(width - 0.155));
          vec2 offset = abs(fract(at) - 0.5);
          float joint = 1.0 - smoothstep(0.0, 0.014, min(offset.x, offset.y));
          float close = 1.0 - smoothstep(8.0, 29.0, distance(vWorld, uCameraPos));
          vec2 pavingAt = vWorld.xz * uDetailScale + uDetailShift;
          vec4 tiles = texture2D(uPaving, pavingAt / 2.0);
          if (vRoadData < -0.5) {
            // One darker course every twelve half-metre tiles, aligned to the joints.
            vec2 d = abs(mod(pavingAt + 2.75, 6.0) - 3.0);
            vec2 aa = clamp(fwidth(pavingAt) * 0.5, 0.002, 0.25);
            vec2 band = 1.0 - smoothstep(0.25 - aa, 0.25 + aa, d);
            float inlay = (band.x + band.y) * (1.0 - smoothstep(28.0, 80.0, distance(vWorld, uCameraPos)));
            return 1.0 + near * ((tiles.r - 0.5) * 0.9 - 0.20 * inlay + 0.18 * surfacePattern(vWorld).r);
          }
          float stone = (vRoadData < 0.5 ? tiles.r : vRoadData < 1.5 ? tiles.g : vRoadData < 2.5 ? tiles.b : tiles.a) - 0.5;
          float top = 0.16 * rim + stone * (1.1 - rim * 0.85) - 0.23 * smoothstep(1.63, 2.0, width);
          return 1.0 + near * (mix(top, -0.21, wall) - close * (0.42 * seam + 0.45 * joint * rim));
        }
        if (uAtlasOn < 0.5) return 1.0;
        float f = 1.0;
        if (wall > 0.01) {
          vec2 h = normalize(fn.xz + vec2(1e-5, 0.0));
          float along = dot(at, vec2(-h.y, h.x));
          float c = atlasShade(${ATLAS.concrete.toFixed(1)}, vec2(along, -vWorld.y * uDetailScale) / 3.0);
          f = mix(f, mix(1.0, 2.0 * c, 0.6 * near), wall);
        }
        // light, not paint (paint is lighter still), not asphalt, not lawn: kerbs and pavements
        float paving = (1.0 - wall) * (1.0 - asphalt) * (1.0 - green) * smoothstep(0.6, 0.66, lum) * (1.0 - smoothstep(0.86, 0.88, lum));
        if (paving > 0.01) f *= mix(1.0, 2.0 * atlasShade(${ATLAS.stone.toFixed(1)}, at / 2.0), 0.55 * near * paving);
        return f;
      }
      #ifdef TRACK
        uniform sampler2D uTrack;
        varying vec2 vTrack;
      #endif
      // Local contact shadows and a flush stone surround, in the existing
      // road batch. The tree and hedge share a bed on layout 5.
      vec3 garden(vec3 data, float dist) {
        vec2 p = (data.rg - 0.5) * vec2(4.7, 2.5);
        float kind = floor(data.b * 255.0 + 0.5);
        bool both = kind > 4.5;
        float trunk = length(p - vec2(both ? 1.25 : 0.0, 0.0));
        float row = length(vec2(max(0.0, abs(p.x + (both ? 0.65 : 0.0)) - 0.78), p.y));
        float root = min(kind == 4.0 ? 5.0 : trunk, kind == 3.0 ? 5.0 : row);
        vec2 edge = vec2(2.35, 1.25) - abs(p);
        float rim = min(edge.x, edge.y);
        float near = 1.0 - smoothstep(25.0, 95.0, dist);
        float grain = groundGrain(vWorld).r;
        vec3 grass = vec3(0.53, 0.71, 0.34) * (1.0 + grain * 0.45);
        vec3 soil = vec3(0.44, 0.35, 0.22) * (1.0 + grain * 0.4);
        vec3 bed = mix(soil, grass, smoothstep(0.18, 0.55, root + 0.24 * grain));
        bed *= 0.63 + 0.37 * smoothstep(0.0, 1.05, root);
        bed *= 0.81 + 0.19 * smoothstep(0.09, 0.21, rim);
        return mix(bed, vec3(0.74, 0.69, 0.58) * (1.0 + 0.22 * grain), near * (1.0 - smoothstep(0.07, 0.1, rim)));
      }
      // Recessed grates and round covers in a rectangular repair, in the
      // existing paint batch. Fade the narrow slots before they shimmer.
      vec3 ironwork(vec2 uv, float dist) {
        vec2 p = abs(uv - 0.5);
        float near = 1.0 - smoothstep(8.0, 28.0, dist);
        float grey;
        if (vAcross < -2.5) {
          float r = length(p);
          grey = r > 0.425 ? 0.535 : r > 0.40 ? 0.275 : r > 0.38 ? 0.55 : r > 0.36 ? 0.25 : 0.40;
          vec2 grip = abs(fract(uv * 13.0) - 0.5);
          grey += near * step(0.30, min(grip.x, grip.y)) * 0.125;
        } else {
          float frame = max(p.x, p.y);
          float slot = smoothstep(0.15, 0.23, abs(fract(uv.x * 10.0) - 0.5));
          grey = frame > 0.47 ? 0.21 : frame > 0.408 ? 0.42 : mix(0.30, 0.12 + slot * 0.29, near);
        }
        return mix(vec3(grey), vec3(${asphaltRGB}), smoothstep(40.0, 85.0, dist));
      }
      vec3 coal = vec3(0.0);
      float charAmount = 0.0;
      vec4 roadPixel(vec3 color) {
        #ifdef SCREEN_MIRROR
          if (roadWet > 0.0) {
            vec3 up = normalize(cross(dFdx(vWorld), dFdy(vWorld)));
            if (up.y < 0.0) up = -up;
            color = wetGround(color, vWorld, up, roadWet * smoothstep(0.75, 0.95, up.y), roadGrain);
          }
        #endif
        return linearToOutputTexel(vec4(fogged(mix(color, coal, charAmount), vWorld), 1.0));
      }
      void main() {
        #ifdef BROKEN_STREETS
          float burn = texture2D(uBrokenStreet, vLampUv).r;
          if (burn > 0.01) {
            // Irregular broken concrete, with a thin hot edge above the exposed river or soil.
            vec2 cell = floor(vLampUv * 1480.0);
            float chip = fract(sin(dot(mod(cell, 197.0), vec2(12.9898, 78.233))) * 43758.5453);
            float edge = burn + (chip - 0.5) * 0.15;
            if (edge >= 0.706) discard;
            coal = vec3(0.033, 0.024, 0.020) * (0.4 + chip);
            coal += vec3(1.0, 0.19, 0.018) * smoothstep(0.57, 0.71, edge) * (0.3 + chip);
            charAmount = smoothstep(0.01, 0.23, burn);
            if (burn >= 0.23) {
              gl_FragColor = roadPixel(coal);
              return;
            }
          }
        #endif
        float sunSeen = sunShadow(vWorld, vec3(0.0, 1.0, 0.0));
        vec3 light = (uAmbient * 0.9 * shadeSky(sunSeen) + uSunColor * 0.55 * max(uSun.y, 0.0) * cloudSun(vWorld) * sunSeen) / 0.91 + headlight(vWorld, vec3(0.0, 1.0, 0.0)) + lampLight();
        #ifdef TRACK
          vec3 bed = texture2D(uTrack, vec2(vTrack.x * 0.5 + 0.5, vTrack.y)).rgb;
          gl_FragColor = roadPixel(toLinear(bed) * light);
          return;
        #endif
        float dist = distance(vWorld, uCameraPos);
        if (vAcross < -1.5) {
          vec3 patchColor = vAcross < -3.5 ? garden(vColor, dist) : ironwork(vColor.rg, dist);
          roadWet = vAcross < -3.5 ? 0.0 : 0.8;
          gl_FragColor = roadPixel(toLinear(patchColor) * light);
          return;
        }
        float aerial = aerialDetail(dist, 230.0, 620.0);
        if (aerial > 0.99) {
          gl_FragColor = roadPixel(toLinear(vColor) * 0.98 * light);
          return;
        }
        if (vAcross > 1.5) {
          float surface = pavedSurface(0.0, 0.0, 0.78, aerial);
          surface *= wallShade(groundContact(vWorld).r);
          roadWet = 0.75;
          gl_FragColor = roadPixel(toLinear(vColor) * mix(surface, 0.98, aerial) * light);
          return;
        }
        // asphalt is worn unevenly: broad lighter and darker stretches, and darker patched spots
        // (on the asphalt only, below: paint, kerbs and paths keep an even tone)
        vec4 pattern = surfacePattern(vWorld);
        float wear = 0.98 + 0.17 * pattern.r + 0.075 * pattern.a;
        float mend = smoothstep(0.20, 0.28, pattern.a) * 0.10;
        // asphalt grain on the carriageway (grey, not light): kerbs, pavements, paint and
        // concrete keep their plain colour
        float spread = max(vColor.r, max(vColor.g, vColor.b)) - min(vColor.r, min(vColor.g, vColor.b));
        float lum = dot(vColor, vec3(0.2126, 0.7152, 0.0722));
        float asphalt = (1.0 - smoothstep(0.05, 0.08, spread)) * (1.0 - smoothstep(0.7, 0.735, lum));
        // and grass on the lawn strips under hedges
        float green = smoothstep(0.02, 0.1, vColor.g - max(vColor.r, vColor.b));
        vec4 grain = groundGrain(vWorld);
        roadWet = 1.0 - green;
        roadGrain = grain;
        float detail = 1.0 + grain.a * asphalt * 0.7 + grain.r * green * 0.6;
        if (vAcross > -0.5 && vAcross < 1.5) {
          // A pair of soft wheel paths per lane. Fade before the two paths
          // resolve to the same pixel, leaving the broad aggregate variation.
          float across = abs(vAcross * 2.0 - 1.0);
          float path = abs(abs(across - 0.5) - 0.245);
          float track = 1.0 - smoothstep(0.015, 0.135, path);
          float verge = smoothstep(0.86, 1.0, across);
          float contact = smoothstep(0.96, 1.0, across);
          // A rounded corner replaces the straight gutter for several
          // metres beyond the crossing street. Fade out before the arc.
          detail *= 1.0 - smoothstep(8.0, 13.0, vRoadData) * (track * (0.135 + 0.11 * pattern.a) + 0.16 * verge + 0.28 * contact)
            * (1.0 - smoothstep(72.0, 205.0, distance(vWorld, uCameraPos)));
        } else {
          detail *= pavedSurface(asphalt, green, lum, aerial);
        }
        // the rest at the neutral tone the far road has, so nothing steps where detail fades out
        float worn = mix(0.98, wear - mend, asphalt);
        gl_FragColor = roadPixel(toLinear(vColor) * mix(worn * detail, 0.98, aerial) * light);
      }
    `,
    polygonOffset: true,
    // Only the constant bias, for the paint. A bias by slope is metres deep on a road seen along
    // it: the edge line showed through the guard in front of it, the sides of supports through
    // the asphalt above them, the track bed over its own railheads.
    polygonOffsetFactor: 0,
    polygonOffsetUnits: -10,
  });
}


/**
 * Stadium stands (tiles/stadium.ts): plain painted concrete. The mesh has no normals: each
 * face is flat and faces the viewer, so the screen derivatives give its slope.
 */
export function standMaterial(u: BaseUniforms) {
  return new THREE.ShaderMaterial({
    uniforms: { ...u, ...lampMapUniform() },
    vertexShader: /* glsl */ `
      uniform float uExag;
      attribute float aGround;
      attribute vec3 aColor;
      varying vec3 vColor;
      varying vec3 vWorld;
      ${LAMP_VERTEX}
      void main() {
        vColor = aColor;
        vLampUv = position.xz / uTileSpan;
        vec4 world = modelMatrix * vec4(position.x, position.y + aGround * uExag, position.z, 1.0);
        vWorld = world.xyz;
        gl_Position = projectionMatrix * viewMatrix * world;
      }
    `,
    fragmentShader: /* glsl */ `
      ${COMMON}
      ${LAMP_FRAGMENT}
      varying vec3 vColor;
      varying vec3 vWorld;
      void main() {
        vec3 n = normalize(cross(dFdx(vWorld), dFdy(vWorld)));
        if (dot(n, uCameraPos - vWorld) < 0.0) n = -n;
        float sunSeen = sunShadow(vWorld, n);
        float sun = max(dot(n, uSun), 0.0) * cloudSun(vWorld) * sunSeen;
        // as the houses: a level face and a wall have their own share of the sky
        vec3 light = mix((uAmbient * shadeSky(sunSeen) + uSunColor * 0.5 * sun) / 0.95,
          (uAmbient * 0.9 * shadeSky(sunSeen) + uSunColor * 0.55 * sun) / 0.91, smoothstep(0.3, 0.8, n.y))
          + headlight(vWorld, n) + lampLight();
        gl_FragColor = linearToOutputTexel(vec4(fogged(toLinear(vColor) * 0.98 * light, vWorld), 1.0));
      }
    `,
  });
}
