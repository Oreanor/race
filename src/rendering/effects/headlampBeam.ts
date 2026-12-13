import * as THREE from 'three';
import { JUDGMENT_DAY } from '../../world3d/map/judgmentDay.ts';

export function beamGeometry(lens: number, spread: number, length: number, heightSegments = 1) {
  return new THREE.CylinderGeometry(lens, spread, length, 24, heightSegments, true)
    .rotateX(-Math.PI / 2).translate(0, 0, length / 2);
}

export function beamMaterial() {
  const material = new THREE.MeshBasicMaterial({
    color: JUDGMENT_DAY.enabled ? new THREE.Color().setRGB(...JUDGMENT_DAY.lights.color) : 0xffefd8,
    transparent: true, opacity: 0, depthWrite: false,
    blending: THREE.AdditiveBlending, side: THREE.DoubleSide, forceSinglePass: true,
  });
  material.onBeforeCompile = shader => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        varying vec3 vBeamNormal, vBeamEye;
        varying float vBeamDistance;`)
      .replace('#include <project_vertex>', `#include <project_vertex>
        // The map camera folds its view transform into the projection matrix.
        vec4 eye = inverse(projectionMatrix) * vec4(0.0, 0.0, 1.0, 0.0);
        vBeamEye = eye.xyz - eye.w * mvPosition.xyz;
        vBeamNormal = normalMatrix * normal;
        vBeamDistance = 1.0 - uv.y;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vBeamNormal, vBeamEye;
        varying float vBeamDistance;`)
      .replace('#include <alphamap_fragment>', `#include <alphamap_fragment>
        float facing = abs(dot(normalize(vBeamNormal), normalize(vBeamEye)));
        float edge = smoothstep(0.0, 0.7, facing);
        float falloff = 1.0 - smoothstep(0.05, 0.96, vBeamDistance);
        diffuseColor.a *= edge * falloff;`);
  };
  return material;
}

export function beamMesh(geometry: THREE.BufferGeometry, material: THREE.MeshBasicMaterial) {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.renderOrder = 8;
  mesh.visible = false;
  mesh.userData.beacon = true;
  return mesh;
}

export function headlampBeam(segments = 1, lens = 0, spread = 2.6, length = 16) {
  const mesh = beamMesh(beamGeometry(lens, spread, length, segments), beamMaterial());
  mesh.userData.ownMaterial = true;
  return mesh;
}
