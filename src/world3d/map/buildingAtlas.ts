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
 *   8 metal panels (c.r, 4.5), balcony ironwork coverage and light (c.gb, 1.2 m repeat)
 */
export const ATLAS_TILE_M = [0.9, 2.5, 2.0, 2.4, 4, 2.6, 6, 2.4, 4.5] as const;
export const ATLAS = { brick: 0, plaster: 1, stone: 2, corrugated: 3, bitumen: 4, barrel: 5, concrete: 6, slate: 7, metal: 8 } as const;

type TextureUniform = { value: THREE.Texture | null };
/** How a set of textures ended: all in, or the files that did not come. */
export type TexturesOutcome = { ok: true } | { ok: false; failed: string[] };
/** Starts loading `url`; calls back once, on load or on error. */
export type TextureLoad = (url: string, onLoad: () => void, onError: () => void) => THREE.Texture;

const threeLoad: TextureLoad = (url, onLoad, onError) => new THREE.TextureLoader().load(url, onLoad, undefined, onError);

const ATLAS_FILES = { uMatA: '/textures/building-mat-a.webp', uMatB: '/textures/building-mat-b.webp', uMatC: '/textures/building-mat-c.webp' } as const;
const OPENINGS_FILE = '/textures/building-openings.webp';

/**
 * The shared building textures and their loading: the three material atlases (uAtlasOn once
 * they are in) and the facades' windows and doors atlas (uTexOn once all four are). The
 * uniforms are handed out at once and filled in place. A texture that fails is let go, said
 * once, and leaves its switch off: walls stay procedural and the game goes on. retry() lets
 * the next load try what failed again; a load under way is never started twice.
 */
export function makeBuildingTextures(load: TextureLoad = threeLoad, enabled = () => typeof window !== 'undefined', warn = console.warn) {
  const atlas = {
    uMatA: { value: null } as TextureUniform,
    uMatB: { value: null } as TextureUniform,
    uMatC: { value: null } as TextureUniform,
    uAtlasOn: { value: 0 },
  };
  const facade = {
    uMatA: atlas.uMatA, uMatB: atlas.uMatB, uMatC: atlas.uMatC,
    uOpenings: { value: null } as TextureUniform, uTexOn: { value: 0 },
  };
  let atlasRun: Promise<TexturesOutcome> | null = null;
  let facadeRun: Promise<TexturesOutcome> | null = null;
  let atlasFailed = false, facadeFailed = false;
  let anisotropy = 4;

  /** One texture into its uniform (kept if already in): null when it loaded, its file when not. */
  const one = (uniform: TextureUniform, file: string, setup: (texture: THREE.Texture) => void) => {
    if (uniform.value) return Promise.resolve(null);
    return new Promise<string | null>((resolve) => {
      let texture: THREE.Texture | null = null, failed = false;
      const letGo = () => {
        if (uniform.value === texture) uniform.value = null;
        texture?.dispose();
      };
      // a loader may answer before it returns (a cached failure): the texture is let go then
      texture = load(asset(file), () => resolve(null), () => {
        failed = true;
        letGo();
        resolve(file);
      });
      if (failed) { letGo(); return; }
      setup(texture);
      uniform.value = texture;
    });
  };
  const outcome = (results: (string | null)[]): TexturesOutcome => {
    const failed = results.filter((file): file is string => !!file);
    return failed.length ? { ok: false, failed } : { ok: true };
  };
  const setupAtlas = (texture: THREE.Texture) => {
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.colorSpace = THREE.NoColorSpace;
    texture.flipY = false;
    texture.anisotropy = anisotropy;
  };
  const setupOpenings = (texture: THREE.Texture) => {
    texture.colorSpace = THREE.NoColorSpace;
    texture.flipY = false;
    texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
    texture.anisotropy = anisotropy;
  };

  const loadAtlas = () => {
    if (!atlasRun && enabled()) {
      atlasRun = Promise.all((Object.keys(ATLAS_FILES) as (keyof typeof ATLAS_FILES)[]).map((key) => one(atlas[key], ATLAS_FILES[key], setupAtlas)))
        .then((results) => {
          const result = outcome(results);
          if (result.ok) atlas.uAtlasOn.value = 1;
          else {
            atlasFailed = true;
            warn(`Building material textures did not load (${result.failed.join(', ')}): surfaces stay procedural`);
          }
          return result;
        });
    }
    return atlas;
  };

  const loadFacade = () => {
    if (!facadeRun && enabled()) {
      loadAtlas();
      facadeRun = Promise.all([one(facade.uOpenings, OPENINGS_FILE, setupOpenings), atlasRun!]).then(([openings, materials]) => {
        if (openings) warn(`Building openings texture did not load (${openings}): facades stay procedural`);
        const result = outcome([openings, ...(materials.ok ? [] : materials.failed)]);
        if (result.ok) facade.uTexOn.value = 1;
        else facadeFailed = true;
        return result;
      });
    }
    return facade;
  };

  return {
    atlas,
    facade,
    setAnisotropy(level: number) {
      if (level === anisotropy) return;
      anisotropy = level;
      for (const { value } of [atlas.uMatA, atlas.uMatB, atlas.uMatC, facade.uOpenings]) {
        if (!value) continue;
        value.anisotropy = level;
        if (value.image) value.needsUpdate = true;
      }
    },
    /** The atlases' uniforms, loading them if they are not yet (synchronous: filled in later). */
    loadAtlas,
    /** The facades' uniforms (the atlases and the openings), loading what is not yet in. */
    loadFacade,
    /** Settles once all four are in or one has failed; never rejects. */
    loaded(): Promise<TexturesOutcome> {
      loadFacade();
      return facadeRun ?? Promise.resolve({ ok: false, failed: [] });
    },
    /** After a failure: the next load tries the failed files again (no-op while loading or once in). */
    retry() {
      if (atlasFailed) { atlasFailed = false; atlasRun = null; }
      if (facadeFailed) { facadeFailed = false; facadeRun = null; }
    },
  };
}

const shared = makeBuildingTextures();
export const setBuildingAnisotropy = shared.setAnisotropy;
export const atlasUniforms = shared.atlas;
/** The facades' textures: the shared atlases and the windows and doors atlas. */
export const buildingTextureUniforms = shared.facade;

/** Load the three atlases once (no-op on the server); returns the shared uniforms. */
export function buildingAtlas() {
  return shared.loadAtlas();
}
/** Load the facades' textures (atlases and openings) once; returns their shared uniforms. */
export function loadBuildingTextures() {
  return shared.loadFacade();
}
/** Settles when the building textures are all in, or one failed. */
export function buildingTexturesLoaded() {
  return shared.loaded();
}
/** A new map: let what failed last time be tried again. */
export function retryBuildingTextures() {
  shared.retry();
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
