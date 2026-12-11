import * as THREE from 'three';
import { seasonWeights, snowCover, worldTime } from './simpleLit.ts';
import {
  AERIAL_DETAIL,
  COMMON,
  LAMP_FRAGMENT,
  LAMP_VERTEX,
  lampMapUniform,
} from './shaders/common.ts';
import { baseUniforms, type BaseUniforms } from './shaders/uniforms.ts';
import { SLEEPER_PITCH, TRACK_HALF } from '../tiles/roadStyle.ts';
import { asset } from '../../config/basePath.ts';
import { ATLAS, ATLAS_GLSL, buildingAtlas } from './buildingAtlas.ts';

export type { BaseUniforms } from './shaders/uniforms.ts';
export { baseUniforms } from './shaders/uniforms.ts';
export { FIRE_SOOT_S, MAX_FIRES, MAX_SHOTS } from './shaders/common.ts';
export { facadeMask, farBuildingMaterial } from './facadeMaterial.ts';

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
/** Put the ground texture on (public/textures/ground-realistic.png, scripts/ground-textures.py); loaded once. */
export function useGroundTexture(anisotropy = 4, onLoad?: () => void) {
  if (!groundTexture) {
    groundTexture = new THREE.TextureLoader().load(asset('/textures/ground-realistic.png'), () => onLoad?.());
    groundTexture.wrapS = groundTexture.wrapT = THREE.RepeatWrapping;
    groundTexture.colorSpace = THREE.NoColorSpace; // data, not colour
    groundTexture.anisotropy = anisotropy;
    groundTexture.premultiplyAlpha = false;
  }
  groundDetail.uDetail.value = groundTexture;
  groundDetail.uDetailOn.value = 1;
}

/** GLSL: the four grains at a world point, -0.5 … 0.5, faded out with distance (no shimmer far off). */
const DETAIL = /* glsl */ `
  uniform sampler2D uDetail;
  uniform float uDetailOn;
  uniform vec2 uDetailShift;
  ${ANCHOR}
  vec4 groundGrain(vec3 world) {
    if (uDetailOn < 0.5) return vec4(0.0);
    float near = 1.0 - smoothstep(140.0, 420.0, distance(world, uCameraPos));
    if (near <= 0.0) return vec4(0.0);
    return (texture2D(uDetail, (world.xz * uDetailScale + uDetailShift) / ${DETAIL_REPEAT.toFixed(1)}) - 0.5) * near;
  }
`;

/** Terrain tile with its ground raster. One material per tile (own texture). */
const GROUND_VERTEX = /* glsl */ `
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
`;

const GROUND_FRAGMENT = /* glsl */ `
  ${COMMON}
  ${LAMP_FRAGMENT}
  ${DETAIL}
  ${AERIAL_DETAIL}
  uniform vec4 uSeason;
  uniform float uSnow;
  varying vec3 vColor;
  varying vec3 vWorld;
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
    float warm = smoothstep(0.05, 0.08, vColor.g - vColor.b) * step(vColor.g, vColor.r + 0.02) * (1.0 - greenish);
    float lum = dot(vColor, vec3(0.2126, 0.7152, 0.0722));
    float sandy = warm * smoothstep(0.7, 0.74, lum);
    float spread = max(vColor.r, max(vColor.g, vColor.b)) - min(vColor.r, min(vColor.g, vColor.b));
    float paved = (1.0 - greenish) * (1.0 - warm) * (1.0 - smoothstep(0.06, 0.1, spread)) * (1.0 - smoothstep(0.92, 0.95, lum));
    float tone = greenish > 0.0 ? 0.90 + 0.2 * vnoise(wa * 0.05) : 1.0;
    float detail = 1.0;
    if (aerial < 1.0) {
      if (greenish > 0.0) tone += (0.08 * vnoise(wa * 0.4) - 0.04) * (1.0 - aerial);
      if (cutFace < 1.0 && greenish + warm + paved > 0.0) {
        vec4 grain = groundGrain(vWorld);
        float wear = paved > 0.0 ? 0.06 * vnoise(wa * 0.07) + 0.03 * vnoise(wa * 0.6) - 0.045 : 0.0;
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
    vec3 albedo = mix(vColor * mix(1.0, tone, greenish) * detail, snow, snowShare);
    // sky light plus sunlight on the slope (hillshade comes from the real sun)
    // The short facets of a cut share some light with the surface above them.
    vec3 sunNormal = mix(n, vec3(0.0, 1.0, 0.0), cutFace * 0.65);
    float sunOn = max(dot(sunNormal, uSun), 0.0);
    float sunSeen = sunOn > 0.0 ? sunShadow(vWorld, n) : 1.0;
    sunOn *= cloudSun(vWorld) * sunSeen;
    vec3 light = uAmbient * 0.9 * shadeSky(sunSeen) + uSunColor * 0.55 * sunOn + (headlight(vWorld, n) + lampLight()) * 0.91;
    gl_FragColor = linearToOutputTexel(vec4(fogged(toLinear(albedo) * light / 0.91, vWorld), 1.0));
  }
`;

/** Terrain: vertex-coloured ground (bank colour next to water). */
export function groundMaterial(u: BaseUniforms) {
  return new THREE.ShaderMaterial({
    uniforms: { ...u, ...lampMapUniform(), uSeason: seasonWeights, uSnow: snowCover, ...groundDetail },
    vertexShader: GROUND_VERTEX, fragmentShader: GROUND_FRAGMENT,
  });
}

/**
 * Land-use polygons lying exactly on the terrain triangles; layer 0..3 are
 * stacked in draw order (landuse < landcover < park < airfield paving).
 */
export function overlayMaterial(u: BaseUniforms, layer: number) {
  return new THREE.ShaderMaterial({
    uniforms: { ...u, ...lampMapUniform(), uSeason: seasonWeights, uSnow: snowCover, ...groundDetail },
    vertexShader: GROUND_VERTEX, fragmentShader: GROUND_FRAGMENT,
    // overlapping land-use polygons lie in the same plane: no depth writes, so they never
    // fight each other; the draw order (renderOrder per layer) decides which is on top
    depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
  });
}

/**
 * Water, drawn the comic way: a light swell, wind waves and ripples as layers of drifting
 * noise (no cos-grid), shown as flat light and dark strokes over the shore→deep colour and
 * the sky; the sun as a path of hard white flecks; broken foam along the banks. The mesh
 * is flat: the waves are all in the shading.
 */
export function waterMaterial(u: BaseUniforms) {
  return new THREE.ShaderMaterial({
    uniforms: { ...u, uTime: worldTime, uWorldShift: groundDetail.uWorldShift, uDetailScale: groundDetail.uDetailScale },
    vertexShader: /* glsl */ `
      uniform float uExag;
      attribute float aGround;
      attribute float aShore;
      attribute vec3 aColor;
      varying float vShore;
      varying float vPool;
      varying vec3 vWorld;
      void main() {
        vShore = aShore;
        vPool = aColor.r * 255.0;
        vec4 world = modelMatrix * vec4(position.x, position.y + aGround * uExag, position.z, 1.0);
        vWorld = world.xyz;
        gl_Position = projectionMatrix * viewMatrix * world;
      }
    `,
    fragmentShader: /* glsl */ `
      ${COMMON}
      uniform float uTime;
      varying float vShore;
      varying float vPool;
      varying vec3 vWorld;
      ${ANCHOR}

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
        vec3 nz = noised(vec2((dot(p, dir) - uTime * speed) / cell.x, dot(p, across) / cell.y));
        w *= steep;
        slope += w * 2.0 * (dir * nz.y + across * nz.z * (cell.x / cell.y));
        height += w * nz.x;
        seen += w * w;
      }

      void main() {
        vec2 p = anchored(vWorld.xz);
        float t = uTime;
        vec3 eyeVec = uCameraPos - vWorld;
        float dist = length(eyeVec);
        vec3 toEye = eyeVec / dist;
        float footX = length(dFdx(p)), footY = length(dFdy(p));
        float foot = sqrt(footX * footY);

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
        // dusk-friendly: lean on ambient, keep a little sun on the surface
        float sunAmt = max(uSun.y, 0.0);
        float sunSeen = sunShadow(vWorld, vec3(0.0, 1.0, 0.0));
        float sunVis = cloudSun(vWorld) * sunSeen;
        vec3 lit = uAmbient * 1.05 * shadeSky(sunSeen) + uSunColor * (0.22 + 0.28 * sunAmt) * sunVis;
        vec3 base = mix(shallow, deep, depth) * body * lit;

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
        if (near > 0.0 && edge > 0.0) {
          float lace = vnoise(p * 0.55 + t * 0.12) * 0.55 + vnoise(p * 1.4 - t * 0.2) * 0.45;
          float foam = edge * smoothstep(0.35, 0.72, lace) * (vPool > 0.5 ? 0.25 : 0.55) * near;
          color = mix(color, toLinear(vec3(0.93, 0.97, 0.98)) * (uAmbient + uSunColor * 0.35), foam);
        }

        gl_FragColor = linearToOutputTexel(vec4(fogged(color, vWorld), 1.0));
      }
    `,
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2,
  });
}

let trackTexture: THREE.DataTexture | null = null;
/**
 * A railway track seen from above, drawn once in code: the pale shoulder, the ballast
 * (a little gravel in it), a sleeper and the two rails (dark foot, bright head) at
 * standard gauge. Across: s 0..1 is -TRACK_HALF..TRACK_HALF m; along: one sleeper pitch.
 */
function trackMap() {
  if (trackTexture) return trackTexture;
  const W = 128, H = 64, data = new Uint8Array(W * H * 4);
  const hex = (c: string) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
  const shoulder = hex('#8b847a'), ballast = hex('#6c665f'), sleeper = hex('#4a3d33'), foot = hex('#34373b'), head = hex('#b4bac0');
  let seed = 9;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const m = Math.abs((i + 0.5) / W * 2 - 1) * TRACK_HALF; // metres from the centre
    const along = (j + 0.5) / H * SLEEPER_PITCH;            // metres into the pitch
    let c = m > 1.2 ? shoulder : ballast;
    let shade = 1 + (rnd() - 0.5) * (m > 1.2 ? 0.08 : 0.22); // gravel
    if (m < 1.17 && along < 0.22) { c = sleeper; shade = 1 + (rnd() - 0.5) * 0.06; }
    const rail = Math.abs(m - 0.72);
    if (rail < 0.06) { c = foot; shade = 1; }
    if (rail < 0.025) { c = head; shade = 1; }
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
  trackTexture.anisotropy = 4;
  trackTexture.colorSpace = THREE.NoColorSpace; // sRGB values, made linear in the shader like vColor
  trackTexture.needsUpdate = true;
  return trackTexture;
}

/**
 * Roads (vertex colours), or with `track` the railway bed: one textured strip instead of
 * a shoulder, a bed, a ribbon a sleeper and four for the rails: a few times fewer triangles.
 */
export function roadMaterial(u: BaseUniforms, track = false) {
  return new THREE.ShaderMaterial({
    uniforms: { ...u, ...lampMapUniform(), ...groundDetail, ...buildingAtlas(), ...(track ? { uTrack: { value: trackMap() } } : {}) },
    defines: track ? { TRACK: 1 } : {},
    vertexShader: /* glsl */ `
      uniform float uExag;
      attribute float aGround;
      attribute vec3 aColor;
      varying vec3 vColor;
      varying vec3 vWorld;
      #ifdef TRACK
        varying vec2 vTrack;
      #endif
      ${LAMP_VERTEX}
      void main() {
        #ifdef TRACK
          vTrack = uv;
        #endif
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
      ${DETAIL}
      ${ATLAS_GLSL}
      varying vec3 vColor;
      varying vec3 vWorld;
      ${AERIAL_DETAIL}
      /**
       * Kerbs, pavements and footpaths in flagstones, and every wall of the road mesh (parapets,
       * deck sides, piers, kerb faces) in concrete, from the building atlases; near only.
       * The mesh has no normals: the slope comes from the screen derivatives.
       */
      float pavedSurface(float asphalt, float green, float lum, float aerial) {
        float near = (1.0 - smoothstep(90.0, 260.0, distance(vWorld, uCameraPos))) * (1.0 - aerial);
        if (uAtlasOn < 0.5 || near <= 0.0) return 1.0;
        vec3 fn = normalize(cross(dFdx(vWorld), dFdy(vWorld)));
        float wall = 1.0 - smoothstep(0.45, 0.7, abs(fn.y));
        vec2 at = anchored(vWorld.xz);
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
      void main() {
        float sunSeen = sunShadow(vWorld, vec3(0.0, 1.0, 0.0));
        vec3 light = (uAmbient * 0.9 * shadeSky(sunSeen) + uSunColor * 0.55 * max(uSun.y, 0.0) * cloudSun(vWorld) * sunSeen) / 0.91 + headlight(vWorld, vec3(0.0, 1.0, 0.0)) + lampLight();
        #ifdef TRACK
          vec3 bed = texture2D(uTrack, vec2(vTrack.x * 0.5 + 0.5, vTrack.y)).rgb;
          gl_FragColor = linearToOutputTexel(vec4(fogged(toLinear(bed) * light, vWorld), 1.0));
          return;
        #endif
        float aerial = aerialDetail(distance(vWorld, uCameraPos), 230.0, 620.0);
        if (aerial > 0.99) {
          gl_FragColor = linearToOutputTexel(vec4(fogged(toLinear(vColor) * 0.98 * light, vWorld), 1.0));
          return;
        }
        // asphalt is worn unevenly: broad lighter and darker stretches, and darker patched spots
        vec2 wa = anchored(vWorld.xz);
        float wear = 0.94 + 0.1 * vnoise(wa * 0.08) + 0.04 * vnoise(wa * 0.9);
        float mend = smoothstep(0.66, 0.74, vnoise(wa * 0.21 + 13.0)) * 0.08;
        // asphalt grain on the carriageway (grey, not light): kerbs, pavements, paint and
        // concrete keep their plain colour
        float spread = max(vColor.r, max(vColor.g, vColor.b)) - min(vColor.r, min(vColor.g, vColor.b));
        float lum = dot(vColor, vec3(0.2126, 0.7152, 0.0722));
        float asphalt = (1.0 - smoothstep(0.05, 0.08, spread)) * (1.0 - smoothstep(0.7, 0.735, lum));
        // and grass on the lawn strips under hedges
        float green = smoothstep(0.02, 0.1, vColor.g - max(vColor.r, vColor.b));
        vec4 grain = groundGrain(vWorld);
        float detail = (1.0 + grain.a * asphalt * 0.7 + grain.r * green * 0.6) * pavedSurface(asphalt, green, lum, aerial);
        gl_FragColor = linearToOutputTexel(vec4(fogged(toLinear(vColor) * mix((wear - mend) * detail, 0.98, aerial) * light, vWorld), 1.0));
      }
    `,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -10,
  });
}

