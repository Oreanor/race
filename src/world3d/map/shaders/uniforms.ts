import * as THREE from 'three';
import { PAINTED_SKINS, SKIN_DATA, type Skin } from '../../buildings/skins.ts';
import { tileSpan } from '../../mercator.ts';

import { LIGHT_GLOW, MAX_FIRES, MAX_SHOTS } from './common.ts';
import { headlightUniforms, type HeadlightUniforms } from './headlights.ts';
import { shadowUniforms, type ShadowUniforms } from '../sunShadow.ts';
import { skyUniforms, type SkyUniforms } from './skyLight.ts';

export type BaseUniforms = {
  uExag: { value: number };
  uCameraPos: { value: THREE.Vector3 };
  uSun: { value: THREE.Vector3 };
  /** sunlight (or moonlight) colour × intensity, linear */
  uSunColor: { value: THREE.Color };
  /** sky light colour × intensity, linear */
  uAmbient: { value: THREE.Color };
  /** 0 day … 1 night: lit windows */
  uNight: { value: number };
  /**
   * How many times brighter than before light sources shine (lit windows, lamp heads): the
   * frame has room above white now, and a source at white only ever looked like a white wall.
   */
  uGlow: { value: number };
  /** the nearest lit street lamps (scene xyz of the head, w = intensity), their count and colour */
  /** street light at night: its colour (by skin), 0..1 how lit (night), the tile size the baked maps cover */
  uLampColor: { value: THREE.Color };
  uLampOn: { value: number };
  uTileSpan: { value: number };
  /** 0 lamps light a cone down (classic heads), 1 all around (glass posts) */
  uLampOmni: { value: number };
  uFogColor: { value: THREE.Color };
  uFogNear: { value: number };
  /** seconds, for things that drift (cloud shadows) */
  uClock: { value: number };
  /** 0 … 1: how much the clouds' shadows show (by day only) */
  uClouds: { value: number };
  uFogFar: { value: number };
  uFlightDetail: { value: number };
  /** Glass recesses fade as the camera rises above the local ground. */
  uPaneDetail: { value: number };
  /** Multiplies the existing window-relief distance. 1 keeps Medium. */
  uMapReach: { value: number };
  /** per-tile ease-in (set just before each mesh draws); 1 = fully present */
  uTileFade: { value: number };
  /** player car in scene space; buildings between it and the camera turn see-through */
  uCar: { value: THREE.Vector3 };
  uXray: { value: number };
  /** recent bullet hits on walls (scene xyz, w = crack seed): the pane they hit shows cracks */
  uShots: { value: THREE.Vector4[] };
  uShotCount: { value: number };
  uShotBounds: { value: THREE.Vector4 };
  /**
   * Burning and burnt-out façade windows: the glass centre (scene xyz); w = the wall's outward
   * bearing (atan2 of its normal's z and x, 0 … 2π), plus 8 while it burns.
   */
  uFires: { value: THREE.Vector4[] };
  /**
   * The same windows: x = the glass's half size (floor(half width × 64) + half height / 8);
   * burning: y = when its soot began, z = when it caught, w = when it burns out (uClock seconds);
   * out: y = how much soot it left (0 … 1), w = when it went out.
   */
  uFireInfo: { value: THREE.Vector4[] };
  uFireCount: { value: number };
  uFireBounds: { value: THREE.Vector4 };
  /** Index in SKINS. The southern preset has a lighter limestone variant in the Levant. */
  uSkin: { value: number };
  uLimestone: { value: boolean };
  /** weighted palettes × 3 banks (modern/futuristic/victorian): rgb (linear) + cumulative weight 0..1 */
  uSkinWall: { value: THREE.Vector4[] };
  uSkinRoof: { value: THREE.Vector4[] };
  /** per bank: secondary, glass, frame, trim, accent, night glow (linear rgb), 4 each → 24 × 3 */
  uSkinColors: { value: THREE.Vector3[] };
  /** per bank: lit share at night, accent chance, feature chance, wall lightness range */
  uSkinOpt: { value: THREE.Vector4[] };
  /** per bank: roof lightness range */
  uSkinRoofRange: { value: THREE.Vector3 };
} & ShadowUniforms & HeadlightUniforms & SkyUniforms;

/** All three banks are live from the first draw. Airports use the futuristic
 * bank even in cities that have never switched away from the original skin. */
function skinUniforms() {
  const weighted = (list: Skin['wall']) => {
    const total = list.reduce((sum, [, w]) => sum + w, 0);
    let acc = 0;
    return Array.from({ length: 5 }, (_, i) => {
      const [hex, w] = list[Math.min(i, list.length - 1)];
      const c = new THREE.Color(hex);
      acc += w;
      return new THREE.Vector4(c.r, c.g, c.b, i < list.length - 1 ? acc / total : 1);
    });
  };
  const colors = (skin: Skin) => {
    const groups = [skin.secondary, skin.glass, skin.frame, skin.trim, skin.accent, skin.glow];
    return groups.flatMap(list => Array.from({ length: 4 }, (_, i) =>
      new THREE.Vector3().setFromColor(new THREE.Color(list[i % list.length]))));
  };
  const banks = PAINTED_SKINS.map(id => SKIN_DATA[id]);
  return {
    uSkinWall: { value: banks.flatMap(s => weighted(s.wall)) },
    uSkinRoof: { value: banks.flatMap(s => weighted(s.roof)) },
    uSkinColors: { value: banks.flatMap(colors) },
    uSkinOpt: { value: banks.map(s => new THREE.Vector4(s.lit, s.accentChance, s.featureChance, s.wallRange)) },
    uSkinRoofRange: { value: new THREE.Vector3().fromArray(banks.map(s => s.roofRange)) },
  };
}

export function baseUniforms(fogColor: string): BaseUniforms {
  return {
    uExag: { value: 0 },
    uCameraPos: { value: new THREE.Vector3() },
    uSun: { value: new THREE.Vector3(0.45, 0.8, 0.3).normalize() },
    uSunColor: { value: new THREE.Color(0.64, 0.62, 0.57) },
    uAmbient: { value: new THREE.Color(0.72, 0.73, 0.75) },
    uNight: { value: 0 },
    uGlow: { value: LIGHT_GLOW },
    ...headlightUniforms(),
    uLampColor: { value: new THREE.Color(1, 0.8, 0.52) },
    uLampOn: { value: 0 },
    uTileSpan: { value: tileSpan(14) },
    uLampOmni: { value: 0 },
    uFogColor: { value: new THREE.Color().setStyle(fogColor, THREE.NoColorSpace) },
    // Fog is fully opaque before the load radius: tiles always arrive unseen.
    uFogNear: { value: 1100 },
    uClock: { value: 0 },
    uClouds: { value: 0 },
    uFogFar: { value: 2000 },
    uFlightDetail: { value: 0 },
    uPaneDetail: { value: 0 },
    uMapReach: { value: 1 },
    uTileFade: { value: 1 },
    uCar: { value: new THREE.Vector3() },
    uXray: { value: 0 },
    uShots: { value: Array.from({ length: MAX_SHOTS }, () => new THREE.Vector4()) },
    uShotCount: { value: 0 },
    uShotBounds: { value: new THREE.Vector4() },
    uFires: { value: Array.from({ length: MAX_FIRES }, () => new THREE.Vector4()) },
    uFireInfo: { value: Array.from({ length: MAX_FIRES }, () => new THREE.Vector4()) },
    uFireCount: { value: 0 },
    uFireBounds: { value: new THREE.Vector4() },
    uSkin: { value: 0 },
    uLimestone: { value: false },
    ...skinUniforms(),
    ...shadowUniforms(),
    ...skyUniforms,
  };
}


/** the facade shader's arrays, as they stand in its uniform block (see facadeArrays) */
export const FACADE_ARRAYS = ['uShots', 'uFires', 'uFireInfo', 'uSkinWall', 'uSkinRoof', 'uSkinColors', 'uSkinOpt'] as const;
const facadeGroups = new WeakMap<BaseUniforms, THREE.UniformsGroup>();
/**
 * The facade shader's arrays (bullet hits, fires, the skins' palettes) as one uniform block.
 * As plain uniforms all 265 vectors were sent again for every tile drawn (each tile sets its
 * own fade, which re-sends the whole material); a block is sent once a frame, and only the
 * vectors that changed. One Uniform a vector, the same vectors the map writes into.
 */
export function facadeArrays(u: BaseUniforms) {
  let group = facadeGroups.get(u);
  if (!group) {
    group = new THREE.UniformsGroup();
    group.setName('FacadeArrays');
    for (const name of FACADE_ARRAYS) group.add((u[name].value as (THREE.Vector3 | THREE.Vector4)[]).map((v) => new THREE.Uniform(v)));
    facadeGroups.set(u, group);
  }
  return group;
}
