import * as THREE from 'three';

export type Point = [number, number, number];

/** One depth-tested batch for the glow in the air around practical lights. */
export function lampGlows(root: THREE.Group, lights: [Point, number, number][]) {
  const glow = new THREE.InstancedMesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: `
      varying vec2 uvLight;
      varying vec3 tint;
      void main() {
        vec4 centre = modelViewMatrix * instanceMatrix[3];
        float radius = instanceMatrix[0].x;
        uvLight = position.xy * vec2(3.2, 1.);
        tint = instanceColor * smoothstep(0.,radius*3.,-centre.z);
        centre.xy += radius * uvLight;
        centre.z += min(.6,radius*.14);
        gl_Position = projectionMatrix * centre;
      }`,
    fragmentShader: `
      varying vec2 uvLight;
      varying vec3 tint;
      void main() {
        float r2 = dot(uvLight,uvLight);
        float halo = .26*max(0.,1.-r2)/(1.+22.*r2);
        float streak = .12*max(0.,1.-abs(uvLight.x)*.31)/(1.+1100.*uvLight.y*uvLight.y);
        gl_FragColor = vec4(tint*(halo+streak),1.);
      }`,
  }), lights.length);
  lights.forEach(([[x, y, z], radius, color], i) => {
    glow.setMatrixAt(i, new THREE.Matrix4().makeScale(radius, radius, radius).setPosition(x, y, z));
    glow.setColorAt(i, new THREE.Color(color));
  });
  root.add(glow);
  return glow;
}
export const v = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
export const { smoothstep: ease, lerp: mix } = THREE.MathUtils;

export function randomSequence(seed: number) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

type Instance = { matrix: THREE.Matrix4; color: THREE.Color };

/** Bake each kind of scenery into one draw call, with all dimensions in scene metres. */
export class Scenery {
  private batches = new Map<THREE.BufferGeometry, Instance[]>();
  private cube = new THREE.BoxGeometry();
  private rod = new THREE.CylinderGeometry(1, 1, 1, 9);
  private ball = new THREE.IcosahedronGeometry(1, 1);
  private scratch = new THREE.Object3D();

  add(shape: THREE.BufferGeometry, color: THREE.ColorRepresentation, at: Point, size: Point,
    turn: Point | THREE.Quaternion = [0, 0, 0]) {
    const obj = this.scratch;
    obj.position.set(...at);
    obj.scale.set(...size);
    if (turn instanceof THREE.Quaternion) obj.quaternion.copy(turn);
    else obj.rotation.set(...turn, 'YXZ');
    obj.updateMatrix();
    let batch = this.batches.get(shape);
    if (!batch) this.batches.set(shape, batch = []);
    batch.push({ matrix: obj.matrix.clone(), color: new THREE.Color(color) });
  }

  box(color: THREE.ColorRepresentation, at: Point, size: Point, turn?: Point) {
    this.add(this.cube, color, at, size, turn);
  }

  sphere(color: THREE.ColorRepresentation, at: Point, x: number, y = x, z = x) {
    this.add(this.ball, color, at, [x, y, z]);
  }

  bar(color: THREE.ColorRepresentation, from: Point, to: Point, radius: number) {
    const delta = v(...to).sub(v(...from));
    const centre = v(...from).lerp(v(...to), 0.5);
    this.add(this.rod, color, centre.toArray(), [radius, delta.length(), radius],
      new THREE.Quaternion().setFromUnitVectors(v(0, 1), delta.normalize()));
  }

  build(parent: THREE.Object3D, material: THREE.Material = new THREE.MeshPhongMaterial({ shininess: 12, specular: 0x141414 }), shadows = true) {
    for (const [geometry, batch] of this.batches) {
      const mesh = new THREE.InstancedMesh(geometry, material, batch.length);
      batch.forEach(({ matrix, color }, i) => {
        mesh.setMatrixAt(i, matrix);
        mesh.setColorAt(i, color);
      });
      mesh.castShadow = mesh.receiveShadow = shadows;
      parent.add(mesh);
    }
    this.batches.clear();
  }
}

// Three ordinarily walks even an invisible subtree. Only the actors in this shot need poses.
class StageGroup extends THREE.Group {
  override updateMatrixWorld(force?: boolean) {
    if (this.visible) super.updateMatrixWorld(force);
  }
}

export function groupAt(parent: THREE.Object3D, x = 0, y = 0, z = 0) {
  const group = new StageGroup();
  group.position.set(x, y, z);
  parent.add(group);
  return group;
}

/** All texture atlases on the game models and the volume noise are shared with the live game. */
export function disposeScene(root: THREE.Object3D) {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  root.traverse(part => {
    if (part instanceof THREE.InstancedMesh) part.dispose();
    if (!(part instanceof THREE.Mesh || part instanceof THREE.Line || part instanceof THREE.Points)) return;
    if (part.userData.beaconPhase != null && !part.userData.ownMaterial) return;
    if (!part.userData.shared) geometries.add(part.geometry);
    for (const item of Array.isArray(part.material) ? part.material : [part.material]) materials.add(item);
  });
  geometries.forEach(geometry => geometry.dispose());
  materials.forEach(material => material.dispose());
  root.clear();
}
