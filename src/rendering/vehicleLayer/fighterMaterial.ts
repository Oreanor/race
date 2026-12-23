import * as THREE from 'three';
import { cityHaze } from '../cityHaze.ts';
import { metalSheen } from '../metalSheen.ts';
import { blankMark, MARK_FRAGMENT, MARK_VERTEX, type Mark } from './paintedMark.ts';

const surface = /* glsl */ `
varying vec3 vAirframe;
varying vec3 vAirframeNormal;
varying float vAircraftBelly;
uniform vec3 uAircraftFinish;
uniform vec3 uAircraftBelly;
uniform vec3 uAircraftCamoLight;
uniform vec3 uAircraftCamoDark;
uniform float uAircraftCamo;
uniform vec3 uAircraftPaint;
uniform vec3 uAircraftStock;

// A tone of the livery repainted: the chosen colour as much lighter or darker as the tone was
// than the stock skin; past white it pales instead. The stock colour keeps the tones as drawn.
vec3 aircraftTint(vec3 tone) {
  if (distance(uAircraftPaint, uAircraftStock) < 1e-4) return tone;
  const vec3 luma = vec3(0.2126, 0.7152, 0.0722);
  vec3 v = uAircraftPaint * dot(tone, luma) / max(dot(uAircraftStock, luma), 1e-3);
  float top = max(max(v.r, v.g), v.b);
  return top > 1.0 ? mix(v / top, vec3(1.0), 1.0 - 1.0 / top) : v;
}

float aircraftHash(vec2 p) {
  p = fract(p * vec2(0.1031, 0.11369));
  p += dot(p, p.yx + 19.19);
  return fract((p.x + p.y) * p.x);
}

float aircraftNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(aircraftHash(i), aircraftHash(i + vec2(1, 0)), f.x),
    mix(aircraftHash(i + vec2(0, 1)), aircraftHash(i + vec2(1, 1)), f.x), f.y);
}

float aircraftSeam(float d, float width) {
  return 1.0 - smoothstep(width, width + max(0.002, fwidth(d)), abs(d));
}

float aircraftPaintEdge(vec2 p, vec2 a, vec2 b) {
  vec2 edge = b - a, rel = p - a;
  return (edge.x * rel.y - edge.y * rel.x) / length(edge);
}

float aircraftPaintPatch(vec2 p, vec2 a, vec2 b, vec2 c, vec2 d) {
  float inside = min(min(aircraftPaintEdge(p, a, b), aircraftPaintEdge(p, b, c)),
    min(aircraftPaintEdge(p, c, d), aircraftPaintEdge(p, d, a)));
  return smoothstep(-0.02, 0.02, inside);
}

vec3 aircraftCamo(vec3 base, vec3 point) {
  // Skew the pattern across the span so the patches join over the spine without mirroring.
  float span = abs(point.x);
  float side = smoothstep(-1.85, 1.85, point.x) * 2.0 - 1.0;
  vec2 p = vec2(point.z + side * (0.62 + 0.07 * span),
    span + side * 0.45 * smoothstep(0.0, 3.0, span));
  float nose = smoothstep(5.00, 5.04, point.z - point.x * 0.55);
  float chevron = aircraftPaintPatch(p, vec2(-4.3, -0.15), vec2(3.2, -0.15),
    vec2(0.8, 2.05), vec2(-2.45, 3.65));
  float tail = aircraftPaintPatch(p, vec2(-8.35, -0.15), vec2(-4.45, -0.15),
    vec2(-5.30, 1.30), vec2(-7.3, 4.25));
  float tips = aircraftPaintPatch(p + vec2(-0.25, 0.30) * side, vec2(-4.9, 4.40), vec2(-2.3, 3.48),
    vec2(0.6, 6.10), vec2(-4.1, 8.15));
  float spine = aircraftPaintPatch(p, vec2(-3.55, -0.15), vec2(1.05, -0.15),
    vec2(0.20, 2.80), vec2(-2.20, 2.10));
  float centerCut = aircraftPaintPatch(p, vec2(-4.0, -0.2), vec2(-1.6, -0.2),
    vec2(-3.9, 2.1), vec2(-4.3, 1.5));
  float stabilizers = aircraftPaintPatch(p + vec2(-0.85, 0.20) * side, vec2(-8.5, 2.1), vec2(-5.75, 2.35),
    vec2(-6.9, 4.12), vec2(-8.35, 4.50));
  vec3 light = mix(base, aircraftTint(uAircraftCamoLight), max(nose, max(chevron, tail)));
  return mix(light, aircraftTint(uAircraftCamoDark), max(spine * (1.0 - centerCut), max(tips, stabilizers)));
}

vec3 aircraftPanels(vec3 p, vec3 n) {
  float x = abs(p.x), z = p.z;
  float wing = smoothstep(1.35, 1.8, x) * smoothstep(0.28, 0.72, abs(n.y));
  float zSweep = z + x * 0.88;
  float station = min(abs(z + 4.02), min(abs(z + 2.49), abs(z - 0.61)));
  station = min(station, min(abs(z - 4.13), abs(z - 5.21)));
  float wingChord = min(abs(zSweep - 1.44), min(abs(zSweep - 0.55), abs(z + 4.38)));
  float wingSpan = min(abs(x - 2.78), min(abs(x - 4.57), abs(x - 5.82)));
  float wingSeam = min(wingChord, wingSpan);
  float seam = mix(aircraftSeam(station, 0.012), aircraftSeam(wingSeam, 0.010), wing);
  float alongWing = mix(x, zSweep, step(wingSpan, wingChord));
  float fastenerRun = mix(x + p.y * 0.65, alongWing, wing);
  float bolts = abs(fract(fastenerRun * 3.8 + 0.25) - 0.5) / 3.8;
  float fastener = 1.0 - smoothstep(0.012, 0.024 + fwidth(fastenerRun),
    length(vec2(bolts, mix(station, wingSeam, wing) - 0.068)));
  float panelId = floor((zSweep + 3.4) * 0.85) + floor(x * 0.92) * 3.0;
  return vec3(seam, fastener, aircraftHash(vec2(panelId, 0.31)) - 0.5);
}
`;

/** the underside's paint: sky blue, as a warplane's belly is painted to vanish against the sky */
const BELLY = new THREE.Color('#9dbdd3');
const CAMO_LIGHT = new THREE.Color('#d5e0ed');
const CAMO_DARK = new THREE.Color('#435b6c');

/** The skin's colour as the garage paints it, and as it came: the camouflage tones follow it. `mark`: the national marking on it. */
export type AircraftPaint = { color: THREE.Color; stock: THREE.Color; mark?: Mark };

/**
 * Painted alloy with recessed joints, flush fasteners and staining close to the exhaust; every
 * face turned down (the belly, under the wings and the tailplanes) in sky blue, with a crisp
 * line along the lower flanks. With `paint` the camouflage's light and dark tones are tinted
 * with the skin's colour (the skin's own material takes `paint.color` as its colour).
 */
export function fighterAlloy(color: string, panels: number, wear: number, heat: number, camo = 0, paint?: AircraftPaint) {
  const material = new THREE.MeshPhongMaterial({ color, specular: '#9099a4', shininess: 88, side: THREE.DoubleSide });
  const still = new THREE.Color(color);
  const finish = new THREE.Vector3(panels, wear, heat);
  const mark = paint?.mark ?? blankMark();
  material.onBeforeCompile = shader => {
    shader.uniforms.uAircraftFinish = { value: finish };
    shader.uniforms.uAircraftBelly = { value: BELLY };
    shader.uniforms.uAircraftCamoLight = { value: CAMO_LIGHT };
    shader.uniforms.uAircraftCamoDark = { value: CAMO_DARK };
    shader.uniforms.uAircraftCamo = { value: camo };
    shader.uniforms.uAircraftPaint = { value: paint?.color ?? still };
    shader.uniforms.uAircraftStock = { value: paint?.stock ?? still };
    shader.uniforms.uMark = mark;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aBelly;\nvarying float vAircraftBelly;\nvarying vec3 vAirframe;\nvarying vec3 vAirframeNormal;\n' + MARK_VERTEX.head)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvAirframe = position;\nvAirframeNormal = normal;\nvAircraftBelly = aBelly;\n' + MARK_VERTEX.body);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + surface + MARK_FRAGMENT.head)
      .replace('#include <color_fragment>', /* glsl */ `#include <color_fragment>
        if (uAircraftCamo > 0.0 && vAircraftBelly < 0.5) {
          float upper = smoothstep(1.12, 1.36, vAirframe.y) * (1.0 - smoothstep(2.42, 2.85, vAirframe.y));
          diffuseColor.rgb = mix(diffuseColor.rgb, aircraftCamo(diffuseColor.rgb, vAirframe), upper * uAircraftCamo);
        }
        diffuseColor.rgb = mix(diffuseColor.rgb, uAircraftBelly, step(0.5, vAircraftBelly));
        // painted on before the joints and the wear, which run through it as through the rest of the skin
        ${MARK_FRAGMENT.body}
        vec3 panels = aircraftPanels(vAirframe, normalize(vAirframeNormal));
        float grooves = panels.x * uAircraftFinish.x;
        float bolts = panels.y * uAircraftFinish.x;
        float mottle = aircraftNoise(vAirframe.xz * 2.9 + vAirframe.y * 5.0);
        float streak = aircraftNoise(vec2(vAirframe.x * 24.0 + vAirframe.y * 9.0, vAirframe.z * 2.2));
        float finishWear = smoothstep(0.57, 0.98, mottle * 0.57 + streak * 0.43) * uAircraftFinish.y;
        diffuseColor.rgb *= 1.0 + panels.z * 0.14 * uAircraftFinish.x - grooves * 0.37 - bolts * 0.26;
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 1.4 + vec3(0.026, 0.03, 0.033), finishWear * 0.43);
        float soot = (1.0 - smoothstep(-6.9, -4.25, vAirframe.z))
          * (1.0 - smoothstep(0.47, 1.5, abs(abs(vAirframe.x) - 1.18))) * uAircraftFinish.z;
        diffuseColor.rgb *= mix(vec3(1.0), vec3(0.42, 0.37, 0.35), soot * (0.47 + 0.37 * streak));`)
      .replace('#include <normal_fragment_maps>', /* glsl */ `#include <normal_fragment_maps>
        {
          vec3 sx = normalize(dFdx(-vViewPosition));
          vec3 sy = normalize(dFdy(-vViewPosition));
          vec3 rx = cross(sy, normal);
          vec3 ry = cross(normal, sx);
          float det = dot(sx, rx) * faceDirection;
          float joint = (bolts * 0.25 - grooves) * 0.016;
          vec3 grad = sign(det) * (dFdx(joint) * rx + dFdy(joint) * ry);
          if (abs(det) > 0.001) normal = normalize(abs(det) * normal - grad);
        }`)
      .replace('#include <specularmap_fragment>', '#include <specularmap_fragment>\nspecularStrength *= 1.0 - grooves * 0.72 + finishWear * 0.46;');
  };
  material.customProgramCacheKey = () => 'fighter-alloy-belly-mark';
  return metalSheen(cityHaze(material), 0.58, 0.12, 0.18);
}

export function fighterCanopy() {
  // glass: dark and deep looked into, the sky sliding over it where it turns away from the eye
  // and where it faces up, a small hard sun glint, a paler band along the sill
  const material = new THREE.MeshPhongMaterial({ color: '#0b2530', specular: '#ffffff', shininess: 320, side: THREE.DoubleSide });
  material.onBeforeCompile = shader => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying float vCanopyUp;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvCanopyUp = normal.y;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vCanopyUp;')
      .replace('#include <normal_fragment_maps>', /* glsl */ `#include <normal_fragment_maps>
      float facing = abs(dot(normal, normalize(vViewPosition)));
      float reflection = pow(1.0 - facing, 2.2);
      float sky = smoothstep(-0.2, 0.95, vCanopyUp);
      vec3 mirrored = mix(vec3(0.07, 0.13, 0.19), vec3(0.32, 0.49, 0.62), sky);
      diffuseColor.rgb = mix(diffuseColor.rgb, mirrored, clamp(0.09 + 0.24 * sky * sky + reflection * 0.66, 0.0, 1.0));
      // the sill: the glass seen edge on, paler
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.42, 0.56, 0.62), (1.0 - smoothstep(0.0, 0.22, vCanopyUp)) * 0.3);`);
  };
  material.customProgramCacheKey = () => 'fighter-canopy-glass';
  return cityHaze(material);
}
