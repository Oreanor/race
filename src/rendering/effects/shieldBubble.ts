import * as THREE from 'three';
import { ARRIVAL_ARCS } from './arrivalArcs.ts';
import { fireNoise } from './fireFx.ts';

// The mech's shield: a pale blue see-through bubble round the vehicle,
// brighter at its rim, that flares white where (and whenever) it takes a hit.

const BLUE = new THREE.Color(0x58b8ff);
const WHITE = new THREE.Color(0xffffff);
/** a hit's flare fades over this long (ms) */
const FLARE_MS = 260;
/** the bubble grows out of / shrinks into the vehicle over this long (s) */
const GROW_S = 0.18;

// Short discharges follow the sphere as it grows and melts. Keep some blue even at
// peak brightness so the white cores of the sparks are visible against a daytime sky.
const TELEPORT = /* glsl */ `
  float beat = shieldTime * 5.5;
  vec3 p = vShieldLocal * 0.29 + vec3(0.0, fract(beat) * 0.024, fract(floor(beat) * 0.317));
  vec3 arcs = arrivalArcs(texture(uNoise, p), texture(uNoise, p * 4.0), texture(uNoise, p * 13.0).rg, fract(beat));
  float spark = min(1.0, arcs.b);
  vec3 field = mix(vec3(0.012, 0.08, 0.32), vec3(0.24, 0.87, 1.8), rim);
  field += vec3(0.09, 0.24, 0.45) * shieldFlare * (0.25 + 2.0 * rim);
  diffuseColor.rgb = field * (1.0 - spark) + arcs;
  diffuseColor.a = mix(diffuseColor.a, opacity, spark);
`;

const part = new THREE.Box3();
/**
 * The bubble round `body`: its centre (in `frame`'s space) and radius, from the meshes shown
 * (not the hidden jet flames, beams and the like, nor the lamps' glow); radius 0 if none.
 */
export function fitShield(body: THREE.Object3D, frame: THREE.Object3D, center: THREE.Vector3) {
  frame.updateMatrixWorld(true);
  const box = new THREE.Box3();
  body.traverseVisible(child => {
    if (!(child instanceof THREE.Mesh) || child.userData.beacon) return;
    const geometry = child.geometry as THREE.BufferGeometry;
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    if (geometry.boundingBox) box.union(part.copy(geometry.boundingBox).applyMatrix4(child.matrixWorld));
  });
  if (box.isEmpty()) return 0;
  const size = box.getSize(new THREE.Vector3());
  frame.worldToLocal(box.getCenter(center));
  // round the vehicle with room to spare: a tank's length, a mech's height
  return Math.max(size.x, size.y, size.z) * 0.62;
}

export class ShieldBubble {
  readonly mesh: THREE.Mesh;
  private readonly material: THREE.MeshBasicMaterial;
  private readonly uniforms = { shieldFlare: { value: 0 }, shieldTime: { value: 0 } };
  /** 0…1 how far out the bubble is */
  private grown = 0;
  private flareAt = -Infinity;

  constructor(mode: 'guard' | 'arrival' = 'guard') {
    this.material = new THREE.MeshBasicMaterial({
      color: BLUE.clone(), transparent: true, opacity: 1, depthWrite: false,
      side: THREE.DoubleSide, forceSinglePass: true,
    });
    const uniforms = this.uniforms;
    this.material.customProgramCacheKey = () => 'shield-' + mode;
    this.material.onBeforeCompile = shader => {
      Object.assign(shader.uniforms, uniforms);
      if (mode === 'arrival') shader.uniforms.uNoise = { value: fireNoise() };
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>
          varying vec3 vShieldNormal, vShieldEye, vShieldLocal;`)
        .replace('#include <project_vertex>', `#include <project_vertex>
          // The map camera folds its view transform into the projection matrix.
          vec4 eye = inverse(projectionMatrix) * vec4(0.0, 0.0, 1.0, 0.0);
          vShieldEye = eye.xyz - eye.w * mvPosition.xyz;
          vShieldNormal = normalMatrix * normal;
          vShieldLocal = position;`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
          ${mode === 'arrival' ? 'uniform highp sampler3D uNoise;' + ARRIVAL_ARCS : ''}
          uniform float shieldFlare, shieldTime;
          varying vec3 vShieldNormal, vShieldEye, vShieldLocal;`)
        .replace('#include <alphamap_fragment>', `#include <alphamap_fragment>
          float facing = abs(dot(normalize(vShieldNormal), normalize(vShieldEye)));
          float rim = pow(1.0 - facing, 2.6);
          // slow bands drifting up the bubble, so it reads as a field and not as glass
          float bands = 0.5 + 0.5 * sin(vShieldLocal.y * 9.0 - shieldTime * 2.2 + sin(vShieldLocal.x * 4.0 + shieldTime) * 0.8);
          diffuseColor.a *= clamp(0.07 + 0.05 * bands + rim * 0.75 + shieldFlare * (0.35 + rim * 0.4), 0.0, 0.95);
          ${mode === 'arrival' ? TELEPORT : 'diffuseColor.rgb = mix(diffuseColor.rgb, vec3(1.0), clamp(shieldFlare * 0.9 + rim * 0.25, 0.0, 1.0));'}`);
    };
    // a unit sphere: scaled to the vehicle each frame
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 40, 24), this.material);
    this.mesh.renderOrder = 9;
    this.mesh.visible = false;
    this.mesh.frustumCulled = false;
    this.mesh.userData.beacon = true;
  }

  /** a hit on the bubble: it flares white */
  hit(now = performance.now()) { this.flareAt = now; }

  /**
   * A spawn bubble driven from outside (the visitors from the future): `size` 0…1 how far it has
   * grown or how much is left, `melt` 0…1 as it slumps and sinks, `flash` 0…1 a blue teleport
   * blast (brighter and denser than a combat hit). Does not use the combat grow.
   */
  present(now: number, center: THREE.Vector3, radius: number, size: number, melt = 0, flash = 0) {
    const visible = size > 0.004 && radius > 0;
    this.mesh.visible = visible;
    if (!visible) return;
    this.uniforms.shieldFlare.value = flash * flash;
    // Stagger the strokes across the group arriving together.
    this.uniforms.shieldTime.value = (now / 1000 + this.mesh.id * 0.137) % 1000;
    this.material.opacity = Math.min(1, size * (1 - melt * 0.45) * (0.45 + flash * 0.85));
    const wide = radius * size * (1 + melt * 0.18) * (1 + flash * 0.1);
    this.mesh.scale.set(wide, radius * size * (1 - melt * 0.55) * (1 + flash * 0.06), wide);
    this.mesh.position.copy(center);
    this.mesh.position.y -= radius * melt * 0.28;
  }

  /** Every frame: `up` whether the shield is on, `center` and `radius` (scene units) where it stands. */
  update(now: number, dt: number, up: boolean, center: THREE.Vector3, radius: number) {
    this.grown = Math.max(0, Math.min(1, this.grown + (up ? dt : -dt) / GROW_S));
    const visible = this.grown > 0 && radius > 0;
    this.mesh.visible = visible;
    if (!visible) return;
    const flare = Math.max(0, 1 - (now - this.flareAt) / FLARE_MS);
    this.uniforms.shieldFlare.value = flare * flare;
    this.uniforms.shieldTime.value = (now / 1000) % 1000;
    this.material.color.copy(BLUE).lerp(WHITE, flare * 0.6);
    this.material.opacity = this.grown;
    const ease = this.grown * this.grown * (3 - 2 * this.grown);
    // a hit pushes the bubble out a touch
    this.mesh.scale.setScalar(radius * (0.35 + 0.65 * ease) * (1 + 0.04 * flare));
    this.mesh.position.copy(center);
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.material.dispose();
  }
}
