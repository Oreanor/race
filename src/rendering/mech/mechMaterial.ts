import * as THREE from 'three';
import { cityHaze } from '../cityHaze.ts';

/**
 * The mech's armour: a Phong material with a pattern painted in its shader instead of a
 * texture — panel seams, rivets, the odd hatch with its bolts, scuffed edges and grime low
 * down — and the seams pressed in / rivets raised by bending the normal (a bump without
 * a bump map). The pattern runs in the mesh's own space (projected on its three axes), so
 * it rides with each part and needs no UVs.
 */
export type ArmorOptions = {
  /** even plates mirrored left to right (beasts), instead of staggered, split ones */
  symmetric?: boolean;
  /** panels across a metre (bigger: smaller plates) */
  panel?: number;
  /** 0…1: how many plates carry a hatch */
  hatches?: number;
  /** 0…1: scuffs and grime */
  wear?: number;
  /** seams and rivets: 0 none … 1 full */
  detail?: number;
  shininess?: number;
  seed?: number;
};

const SHADER_PARS = /* glsl */ `
varying vec3 vMechPos;
varying vec3 vMechNormal;
varying vec4 vArmor;
uniform float uSeed;
#define uPanel vArmor.x
#define uHatches vArmor.y
#define uWear vArmor.z
#define uDetail vArmor.w

float mechHash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21) + uSeed);
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float mechNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(mechHash(i), mechHash(i + vec2(1, 0)), u.x), mix(mechHash(i + vec2(0, 1)), mechHash(i + vec2(1, 1)), u.x), u.y);
}
// the pattern on one face plane: x = darkening, y = height (seams in, rivets out)
vec2 mechPlate(vec2 uv) {
  // big plates in staggered rows; many are split again, unevenly, across or along, so no
  // two look alike (a grid of equal squares read as brickwork)
  vec2 p = uv * uPanel * vec2(0.7, 1.0);
#ifdef MECH_SYMMETRIC
  // the middle plate straddles the axis: no seam down the centre, as if glued from halves
  p.x += 0.5;
#endif
#ifndef MECH_SYMMETRIC
  float row = floor(p.y);
  p.x += mechHash(vec2(row, 7.0)) * 0.8;
#endif
  vec2 cell = floor(p), f = fract(p);
  float px = (fwidth(p.x) + fwidth(p.y));
  // sub-plates: the cell split once or twice at an off-centre line
  vec2 lo = vec2(0.0), hi = vec2(1.0);
#ifdef MECH_SYMMETRIC
  // even plates in square rows, mirrored left to right: no stagger, no bricks
  float k = 1.0;
#else
  float k = mechHash(cell + 1.7);
#endif
  if (k < 0.45) {
    float cut = 0.3 + 0.4 * mechHash(cell + 4.2);
    if (f.x < cut) hi.x = cut; else lo.x = cut;
    if (k < 0.18) {
      float cut2 = 0.35 + 0.3 * mechHash(cell + 8.9);
      if (f.y < cut2) hi.y = cut2; else lo.y = cut2;
    }
  } else if (k < 0.7) {
    float cut = 0.3 + 0.4 * mechHash(cell + 5.3);
    if (f.y < cut) hi.y = cut; else lo.y = cut;
  }
  vec2 g = (f - lo) / (hi - lo);
  vec2 size = hi - lo;
  // the distance to the plate's edge in cell units (the same seam width on every plate)
  vec2 edge = min(f - lo, hi - f);
  float seam = 1.0 - smoothstep(0.0, 0.012 + px, min(edge.x, edge.y));
  float height = -seam;
  float dark = seam * 0.5;
  vec2 plate = cell + lo * 3.7;
  float h = mechHash(plate + 3.1);
  // each plate its own faint shade, as if made in another batch
  dark += (mechHash(plate + 6.6) - 0.5) * 0.08;
  // rivets only on some plates: a row along the top and bottom, spaced in metres
  if (h > 0.55) {
    float n = max(2.0, floor(size.x * 6.0));
    vec2 rv = vec2((fract(g.x * n) - 0.5) * size.x / n, min(edge.y, 1.0) - 0.05);
    float rivet = 1.0 - smoothstep(0.012, 0.022 + px, length(rv));
    height += rivet * 0.6;
    dark -= rivet * 0.1;
  }
  // a hatch on a few big plates: an inset lid, a groove round it, two bolts
  if (h < uHatches && size.x * size.y > 0.3) {
    vec2 c = abs(g - 0.5);
    float inner = max(c.x * 1.2, c.y) - 0.3;
    float groove = 1.0 - smoothstep(0.0, 0.02 + px * 2.0, abs(inner));
    height -= groove * 0.8;
    dark += groove * 0.45;
    float lid = step(inner, 0.0);
    dark += lid * (mechHash(plate + 9.7) - 0.5) * 0.14;
    vec2 b = vec2((abs(g.x - 0.5) - 0.24) * size.x, (g.y - 0.5) * size.y);
    float bolt = 1.0 - smoothstep(0.015, 0.028 + px, length(b));
    height += bolt * 0.7;
  }
  // a stencilled warning patch now and then
  if (h > 0.95 && size.x > 0.5) {
    vec2 s = (g - vec2(0.28, 0.62)) * vec2(1.0, 2.2);
    float band = step(abs(s.x), 0.14) * step(abs(s.y), 0.18) * step(0.5, fract((s.x + s.y) * 9.0));
    dark += band * 0.3;
  }
  return vec2(dark * uDetail, height * uDetail);
}
vec2 mechPattern(vec3 pos, vec3 n) {
  if (uDetail <= 0.0) return vec2(0.0);
  vec3 a = abs(n);
  vec2 uv = a.x > a.y && a.x > a.z ? pos.zy : (a.y > a.z ? pos.xz : pos.xy);
#ifdef MECH_SYMMETRIC
  // across the body the pattern is measured from the middle out: the two sides mirror
  if (!(a.x > a.y && a.x > a.z)) uv.x = abs(uv.x);
#endif
  return mechPlate(uv);
}
vec3 mechBump(vec3 surfPos, vec3 surfNorm, vec2 dHdxy, float faceDir) {
  vec3 sx = normalize(dFdx(surfPos)), sy = normalize(dFdy(surfPos));
  vec3 r1 = cross(sy, surfNorm), r2 = cross(surfNorm, sx);
  float det = dot(sx, r1) * faceDir;
  vec3 grad = sign(det) * (dHdxy.x * r1 + dHdxy.y * r2);
  return normalize(abs(det) * surfNorm - grad);
}
`;

/** Even plates mirrored left to right (three reads `defines` on every material, its types only on shader ones). */
export function symmetricPlating(material: THREE.Material) {
  const withDefines = material as THREE.Material & { defines?: Record<string, string> };
  withDefines.defines = { ...withDefines.defines, MECH_SYMMETRIC: '' };
  material.needsUpdate = true;
}

let serial = 0;

export function armorMaterial(color: string, options: ArmorOptions = {}) {
  const material = new THREE.MeshPhongMaterial({
    color,
    shininess: options.shininess ?? 34,
    specular: new THREE.Color('#5a5f66'),
  });
  if (options.symmetric) symmetricPlating(material);
  const settings = new THREE.Vector4(options.panel ?? 1.1, options.hatches ?? 0.18, options.wear ?? 0.6, options.detail ?? 1);
  const uniforms = {
    uArmor: { value: settings },
    uSeed: { value: options.seed ?? (serial++ * 0.137) % 1 },
  };
  /** the plate settings, for a mesh glued under another armour material (as aArmor) */
  material.userData.armor = settings;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vMechPos;\nvarying vec3 vMechNormal;\nvarying vec4 vArmor;\nattribute vec4 aArmor;\nuniform vec4 uArmor;')
      // per vertex where the mesh carries them (glued parts), else the material's own
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvMechPos = position;\nvMechNormal = normal;\nvArmor = aArmor.x > 0.0 ? aArmor : uArmor;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + SHADER_PARS)
      .replace('#include <color_fragment>', /* glsl */ `#include <color_fragment>
        vec2 mechP = mechPattern(vMechPos, vMechNormal);
        // grime: darker and browner low down and in blotches; scuffs: bare metal on the edges
        float mechGrime = mechNoise(vMechPos.xz * 1.7 + vMechPos.y * 0.6) * 0.5 + mechNoise(vMechPos.xy * 6.0) * 0.25;
        float mechLow = clamp(0.6 - vMechPos.y * 0.25, 0.0, 1.0);
        diffuseColor.rgb *= 1.0 - mechP.x * 0.8;
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.8, 0.75, 0.68), uWear * clamp(mechGrime * 0.6 + mechLow * 0.3, 0.0, 1.0));
        float mechScuff = smoothstep(0.86, 0.98, mechNoise(vMechPos.xy * 2.6 + vMechPos.z * 1.3)) * uWear;
        // the edges: where the surface turns fast (a rounded edge, a rim) the paint is worn
        // through in patches and the bare metal catches the light
        float mechCurve = clamp(length(fwidth(vMechNormal)) / max(length(fwidth(vMechPos)), 1e-4) * 0.09, 0.0, 1.0);
        float mechEdge = mechCurve * smoothstep(0.25, 0.65, mechNoise(vMechPos.xz * 7.0 + vMechPos.y * 5.0)) * uWear;
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 1.25 + vec3(0.06, 0.06, 0.065), mechEdge * 0.9);
        mechScuff = max(mechScuff, mechEdge * 0.8);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.62, 0.63, 0.62), mechScuff * 0.3);`)
      .replace('#include <normal_fragment_maps>', /* glsl */ `#include <normal_fragment_maps>
        {
          float mechH = mechP.y * 0.012;
          normal = mechBump(-vViewPosition, normal, vec2(dFdx(mechH), dFdy(mechH)), faceDirection);
        }`)
      .replace('#include <specularmap_fragment>', /* glsl */ `#include <specularmap_fragment>
        specularStrength *= 1.0 - clamp(mechP.x * 1.2, 0.0, 0.8) + mechScuff * 0.8;`);
  };
  material.customProgramCacheKey = () => 'mech-armor';
  return cityHaze(material);
}
