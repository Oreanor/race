import * as THREE from 'three';
import { asset } from '../../config/basePath.ts';

/**
 * The building material atlases (scripts/building-textures.mjs), shared by everything that
 * wants a wall, roof or metal surface: street props, roof clutter, kerbs and parapets.
 * Each channel is one material's light and shade round 0.5; the factor on a tone is
 * mix(1.0, 2.0 * v, strength). Off (uAtlasOn 0) until all three have loaded.
 *
 * Materials (index: atlas channel, metres per tile):
 *   0 brick (a.r, 0.9)   1 plaster (a.g, 2.5)   2 stone (a.b, 2.0)   3 corrugated steel (a.a, 2.4)
 *   4 bitumen (b.r, 4)   5 barrel tiles (b.g, 2.6)   6 concrete panels (b.b, 6)   7 slate (b.a, 2.4)
 *   8 metal panels (c.r, 4.5)
 */
export const ATLAS_TILE_M = [0.9, 2.5, 2.0, 2.4, 4, 2.6, 6, 2.4, 4.5] as const;
export const ATLAS = { brick: 0, plaster: 1, stone: 2, corrugated: 3, bitumen: 4, barrel: 5, concrete: 6, slate: 7, metal: 8 } as const;

export const atlasUniforms = {
  uMatA: { value: null as THREE.Texture | null },
  uMatB: { value: null as THREE.Texture | null },
  uMatC: { value: null as THREE.Texture | null },
  uAtlasOn: { value: 0 },
};

/** Load the three atlases once (no-op on the server); returns the shared uniforms. */
export function buildingAtlas() {
  if (atlasUniforms.uMatA.value || typeof window === 'undefined') return atlasUniforms;
  let left = 3;
  const load = (file: string) => {
    const texture = new THREE.TextureLoader().load(asset(file), () => { if (--left === 0) atlasUniforms.uAtlasOn.value = 1; });
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.colorSpace = THREE.NoColorSpace;
    texture.flipY = false;
    texture.anisotropy = 4;
    return texture;
  };
  atlasUniforms.uMatA.value = load('/textures/building-mat-a.png');
  atlasUniforms.uMatB.value = load('/textures/building-mat-b.png');
  atlasUniforms.uMatC.value = load('/textures/building-mat-c.png');
  return atlasUniforms;
}

/** GLSL: `atlasShade(m, at)` — material m's shade (0..1, 0.5 flat) at `at` in its own tiles. */
export const ATLAS_GLSL = /* glsl */ `
  uniform sampler2D uMatA;
  uniform sampler2D uMatB;
  uniform sampler2D uMatC;
  uniform float uAtlasOn;
  float atlasShade(float m, vec2 uv) {
    vec4 t = m < 3.5 ? texture2D(uMatA, uv) : m < 7.5 ? texture2D(uMatB, uv) : texture2D(uMatC, uv);
    float c = mod(m, 4.0);
    return c < 0.5 ? t.r : c < 1.5 ? t.g : c < 2.5 ? t.b : t.a;
  }
`;
