import * as THREE from 'three';

const sphere = new THREE.Sphere();

// Plants in a cell share the same model attributes. Measure each model once,
// including the centres that leaves shrink towards and the maximum wind sway.
const shapes = new WeakMap<THREE.BufferAttribute | THREE.InterleavedBufferAttribute, { radius: number; sway: number }>();
export function floraExtent(geometry: THREE.BufferGeometry) {
  const { position, aCenter, aPart } = geometry.attributes;
  const cached = shapes.get(position);
  if (cached) return cached;
  let r2 = 0, sway = 0;
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i), y = position.getY(i), z = position.getZ(i);
    r2 = Math.max(r2, x*x + y*y + z*z);
    if (aPart.getX(i) > 0.5) {
      const a = aCenter.getX(i), b = aCenter.getY(i), c = aCenter.getZ(i);
      r2 = Math.max(r2, a*a + b*b + c*c);
      // floraLit adds the swing after the instance transform, before modelMatrix.
      sway = Math.max(sway, Math.abs(y) * aPart.getX(i) * aCenter.getW(i) ** 2 * 0.012 * Math.hypot(1, 0.7));
    }
  }
  const extent = { radius: Math.sqrt(r2), sway };
  shapes.set(position, extent);
  return extent;
}

/** Rigid tile props using simpleLit's distance fade, never foliage or moving vehicles. */
export function fadesByInstance(mesh: THREE.InstancedMesh) {
  const material = mesh.material as THREE.ShaderMaterial;
  return material.defines?.FADE !== undefined && material.defines.FOLIAGE === undefined
    && !!material.uniforms?.uFadePivot && !!mesh.geometry.attributes.iGround;
}

/**
 * A tile-wide batch often intersects the camera or shadow map while every prop
 * misses it. Test the same raised origins and cutoff as simpleLit. Never reorder
 * instance slots: gameplay addresses fallen lamps and fence panels by index.
 */
export function propInView(mesh: THREE.InstancedMesh, frustum: THREE.Frustum, shadow = false) {
  return visiblePropCount(mesh, frustum, shadow) > 0;
}

/** Search from the end so the caller can omit an invisible suffix without
 * repacking any instance data or changing the slot numbers used by gameplay. */
export function visiblePropCount(mesh: THREE.InstancedMesh, frustum: THREE.Frustum, shadow: boolean) {
  const { uCameraPos, uExag, uFade, uFadePivot, uSmallFade } = (mesh.material as THREE.ShaderMaterial).uniforms;
  const ground = mesh.geometry.attributes.iGround.array;
  const instances = mesh.instanceMatrix.array;
  const world = mesh.matrixWorld;
  const shape = mesh.geometry.boundingSphere;
  const plant = mesh.userData.floraExtent as ReturnType<typeof floraExtent> | undefined;
  if (!plant && !shape) return mesh.count;
  // The shader interpolates vertices toward the pivot (e.g. the lamp head).
  // Enclose both ends around the origin, including nonuniform instance scale.
  const scale = world.getMaxScaleOnAxis();
  const radius = (plant ? plant.radius : Math.max(shape!.radius + shape!.center.length(), uFadePivot.value.length())) * scale;
  const margin = 1 + (plant?.sway ?? 0) * scale;
  const fade = plant ? uSmallFade : uFade;
  const limit = fade ? (fade.value.y + 1) ** 2 : Infinity;
  const traits = shadow && plant ? mesh.geometry.attributes.iTraits?.array : undefined;
  for (let i = mesh.count - 1; i >= 0; i--) {
    const j = i * 16;
    // Grass and undergrowth do not cast in floraLit's SHADOW_PASS.
    if (traits && traits[4 * i] > 2.5) continue;
    const c = sphere.center.set(instances[j + 12], instances[j + 13], instances[j + 14]).applyMatrix4(world);
    c.y += ground[i] * uExag.value;
    if (fade && c.distanceToSquared(uCameraPos.value) > limit) continue;
    // Frobenius norm also bounds a tilted or sheared transform.
    let scaleSq = 0;
    for (let k = j; k < j + 12; k += 4) {
      scaleSq += instances[k] ** 2 + instances[k + 1] ** 2 + instances[k + 2] ** 2;
    }
    sphere.radius = radius * Math.sqrt(scaleSq) + margin;
    if (frustum.intersectsSphere(sphere)) return i + 1;
  }
  return 0;
}
