import * as THREE from 'three';
import { tileSpan } from '../../mercator.ts';

import { LIGHT_GLOW, MAX_FIRES, MAX_SHOTS } from './common.ts';
import { shadowUniforms, type ShadowUniforms } from '../sunShadow.ts';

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
  /** player headlights: position and direction in scene space, on (0..1) at night */
  uHeadPos: { value: THREE.Vector3 };
  uHeadDir: { value: THREE.Vector3 };
  /** half the distance between the two lamps, to the right */
  uHeadSide: { value: THREE.Vector3 };
  uHeadOn: { value: number };
  uHeadRangeScale: { value: number };
  /** brightness of the player's lamps (a searchlight is several headlights) */
  uHeadPower: { value: number };
  /** 0: headlights' wide cone; 1: a searchlight's narrow one */
  uHeadNarrow: { value: number };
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
  /** per-tile ease-in (set just before each mesh draws); 1 = fully present */
  uTileFade: { value: number };
  /** player car in scene space; buildings between it and the camera turn see-through */
  uCar: { value: THREE.Vector3 };
  uXray: { value: number };
  /** recent bullet hits on walls (scene xyz, w = crack seed): the pane they hit shows cracks */
  uShots: { value: THREE.Vector4[] };
  uShotCount: { value: number };
  uShotBounds: { value: THREE.Vector4 };
  /** burning façade windows (scene xyz): that pane glows with fire */
  uFires: { value: THREE.Vector4[] };
  uFireCount: { value: number };
  uFireBounds: { value: THREE.Vector4 };
  /** architecture skin (buildings/skins): 0 city, 1 modern, 2 futuristic, 3 victorian, 4 mixed (per building) */
  uSkin: { value: number };
  /** weighted palettes × 3 banks (modern/futuristic/victorian): rgb (linear) + cumulative weight 0..1 */
  uSkinWall: { value: THREE.Vector4[] };
  uSkinRoof: { value: THREE.Vector4[] };
  /** per bank: secondary, glass, frame, trim, accent, night glow (linear rgb), 4 each → 24 × 3 */
  uSkinColors: { value: THREE.Vector3[] };
  /** per bank: lit share at night, accent chance, feature chance, wall lightness range */
  uSkinOpt: { value: THREE.Vector4[] };
  /** per bank: roof lightness range */
  uSkinRoofRange: { value: THREE.Vector3 };
} & ShadowUniforms;


export function baseUniforms(fogColor: string): BaseUniforms {
  return {
    uExag: { value: 0 },
    uCameraPos: { value: new THREE.Vector3() },
    uSun: { value: new THREE.Vector3(0.45, 0.8, 0.3).normalize() },
    uSunColor: { value: new THREE.Color(0.64, 0.62, 0.57) },
    uAmbient: { value: new THREE.Color(0.72, 0.73, 0.75) },
    uNight: { value: 0 },
    uGlow: { value: LIGHT_GLOW },
    uHeadPos: { value: new THREE.Vector3() },
    uHeadDir: { value: new THREE.Vector3(0, 0, -1) },
    uHeadSide: { value: new THREE.Vector3(0.6, 0, 0) },
    uHeadOn: { value: 0 },
    uHeadRangeScale: { value: 1 },
    uHeadPower: { value: 1 },
    uHeadNarrow: { value: 0 },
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
    uTileFade: { value: 1 },
    uCar: { value: new THREE.Vector3() },
    uXray: { value: 0 },
    uShots: { value: Array.from({ length: MAX_SHOTS }, () => new THREE.Vector4()) },
    uShotCount: { value: 0 },
    uShotBounds: { value: new THREE.Vector4() },
    uFires: { value: Array.from({ length: MAX_FIRES }, () => new THREE.Vector4()) },
    uFireCount: { value: 0 },
    uFireBounds: { value: new THREE.Vector4() },
    uSkin: { value: 0 },
    uSkinWall: { value: Array.from({ length: 15 }, () => new THREE.Vector4()) },
    uSkinRoof: { value: Array.from({ length: 15 }, () => new THREE.Vector4()) },
    uSkinColors: { value: Array.from({ length: 72 }, () => new THREE.Vector3()) },
    uSkinOpt: { value: Array.from({ length: 3 }, () => new THREE.Vector4(0.38, 0, 0, 0)) },
    uSkinRoofRange: { value: new THREE.Vector3() },
    ...shadowUniforms(),
  };
}


/** the facade shader's arrays, as they stand in its uniform block (see facadeArrays) */
export const FACADE_ARRAYS = ['uShots', 'uFires', 'uSkinWall', 'uSkinRoof', 'uSkinColors', 'uSkinOpt'] as const;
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
