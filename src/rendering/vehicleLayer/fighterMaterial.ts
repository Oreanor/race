import * as THREE from 'three';
import { cityHaze } from '../cityHaze.ts';

const surface = /* glsl */ `
varying vec3 vAirframe;
varying vec3 vAirframeNormal;
uniform vec3 uAircraftFinish;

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

vec3 aircraftPanels(vec3 p, vec3 n) {
  float x = abs(p.x), z = p.z;
  float wing = smoothstep(1.35, 1.8, x) * smoothstep(0.28, 0.72, abs(n.y));
  float zSweep = z + x * 0.61;
  float station = min(min(abs(z + 4.18), abs(z + 2.28)), min(abs(z - 0.53), abs(z - 3.65)));
  float wingSeam = min(min(abs(zSweep - 1.60), abs(zSweep - 0.15)), min(abs(x - 3.28), abs(x - 4.48)));
  float seam = mix(aircraftSeam(station, 0.014), aircraftSeam(wingSeam, 0.012), wing);
  float bolts = abs(fract(x * 3.1 + 0.25) - 0.5) / 3.1;
  float fastener = (1.0 - smoothstep(0.012, 0.024 + fwidth(x), length(vec2(bolts, station - 0.085)))) * (1.0 - wing);
  float panelId = floor((zSweep + 3.4) * 0.69) + floor(x * 0.92) * 3.0;
  return vec3(seam, fastener, aircraftHash(vec2(panelId, 0.31)) - 0.5);
}
`;

/** Painted alloy with recessed joints, flush fasteners and staining close to the exhaust. */
export function fighterAlloy(color: string, panels: number, wear: number, heat: number) {
  const material = new THREE.MeshPhongMaterial({ color, specular: '#778390', shininess: 57, side: THREE.DoubleSide });
  const finish = new THREE.Vector3(panels, wear, heat);
  material.onBeforeCompile = shader => {
    shader.uniforms.uAircraftFinish = { value: finish };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vAirframe;\nvarying vec3 vAirframeNormal;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvAirframe = position;\nvAirframeNormal = normal;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + surface)
      .replace('#include <color_fragment>', /* glsl */ `#include <color_fragment>
        vec3 panels = aircraftPanels(vAirframe, normalize(vAirframeNormal));
        float grooves = panels.x * uAircraftFinish.x;
        float bolts = panels.y * uAircraftFinish.x;
        float mottle = aircraftNoise(vAirframe.xz * 2.9 + vAirframe.y * 5.0);
        float streak = aircraftNoise(vec2(vAirframe.x * 24.0 + vAirframe.y * 9.0, vAirframe.z * 2.2));
        float finishWear = smoothstep(0.57, 0.98, mottle * 0.57 + streak * 0.43) * uAircraftFinish.y;
        diffuseColor.rgb *= 1.0 + panels.z * 0.18 * uAircraftFinish.x - grooves * 0.56 - bolts * 0.14;
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 1.4 + vec3(0.026, 0.03, 0.033), finishWear * 0.43);
        float soot = (1.0 - smoothstep(-6.9, -4.25, vAirframe.z))
          * (1.0 - smoothstep(0.47, 1.5, abs(abs(vAirframe.x) - 0.72))) * uAircraftFinish.z;
        diffuseColor.rgb *= mix(vec3(1.0), vec3(0.42, 0.37, 0.35), soot * (0.47 + 0.37 * streak));`)
      .replace('#include <normal_fragment_maps>', /* glsl */ `#include <normal_fragment_maps>
        {
          vec3 sx = normalize(dFdx(-vViewPosition));
          vec3 sy = normalize(dFdy(-vViewPosition));
          vec3 rx = cross(sy, normal);
          vec3 ry = cross(normal, sx);
          float det = dot(sx, rx) * faceDirection;
          float joint = (bolts * 0.25 - grooves) * 0.23;
          vec3 grad = sign(det) * (dFdx(joint) * rx + dFdy(joint) * ry);
          if (abs(det) > 0.001) normal = normalize(abs(det) * normal - grad);
        }`)
      .replace('#include <specularmap_fragment>', '#include <specularmap_fragment>\nspecularStrength *= 1.0 - grooves * 0.72 + finishWear * 0.46;');
  };
  material.customProgramCacheKey = () => 'fighter-alloy';
  return cityHaze(material);
}

export function fighterCanopy() {
  const material = new THREE.MeshPhongMaterial({ color: '#193d43', specular: '#b5ddeb', shininess: 134, side: THREE.DoubleSide });
  material.onBeforeCompile = shader => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_maps>', /* glsl */ `#include <normal_fragment_maps>
      float facing = abs(dot(normal, normalize(vViewPosition)));
      float reflection = pow(1.0 - facing, 2.6);
      float sky = smoothstep(-0.1, 0.9, normal.y);
      diffuseColor.rgb = mix(diffuseColor.rgb, mix(vec3(0.06, 0.17, 0.20), vec3(0.20, 0.43, 0.48), sky), 0.22 + reflection * 0.69);`);
  };
  material.customProgramCacheKey = () => 'fighter-canopy';
  return cityHaze(material);
}
