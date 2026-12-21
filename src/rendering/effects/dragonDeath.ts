import * as THREE from 'three';
import type { DragonModel } from '../vehicleLayer/dragonModel.ts';
import { modelFloor } from '../vehicleLayer/modelFloor.ts';

const SETTLE = 1.65;
const FAREWELL = SETTLE + 0.69;
const BURST = FAREWELL + 1.26;
const CHARGE = BURST - SETTLE;
const SCATTER = 1.95;
const smooth = THREE.MathUtils.smoothstep;
const up = new THREE.Vector3(0, 1, 0);

export const dragonFallSeconds = (height: number) => height > 0.5 ? Math.min(3.2, Math.sqrt(height / 45)) : 0;

// Soft globes work with the map's folded view/projection as well as a normal camera.
// The same shader draws the white cores and the feathered edges of the light shafts.
function lightMaterial(kind: 'spot' | 'shaft' | 'flash') {
  return new THREE.ShaderMaterial({
    uniforms: { intensity: { value: 1 } },
    transparent: true, depthWrite: false, depthTest: kind !== 'flash', blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide, forceSinglePass: true,
    vertexShader: `
      varying float facing;
      varying vec2 tex;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.);
        vec4 eye = inverse(projectionMatrix) * vec4(0., 0., 1., 0.);
        vec3 viewDir = normalize(eye.xyz - eye.w * mv.xyz) * sign(eye.w);
        ${kind === 'shaft' ? `
          // Keep the soft core visible even when looking along a beam.
          vec3 axis = normalize(modelViewMatrix[1].xyz);
          viewDir -= axis * dot(viewDir, axis);
          viewDir /= max(.35, length(viewDir));
        ` : ''}
        facing = dot(normalize(normalMatrix * normal), viewDir);
        ${kind === 'flash' ? `
          vec4 localEye = inverse(modelViewMatrix) * eye;
          if (length(localEye.xyz) < abs(localEye.w)) facing = 1.;
        ` : ''}
        tex = uv;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      varying float facing;
      varying vec2 tex;
      uniform float intensity;
      void main() {
        float f = max(0., facing);
        float edge = f * f;
        float core = pow(edge, 6.);
        float fade = ${kind === 'shaft' ? '1. - smoothstep(.08, 1., tex.y)' : '1.'};
        vec3 light = vec3(1., .23, .018) * edge + vec3(1., .94, .72) * core;
        ${kind === 'flash' ? `
          float white = smoothstep(.16, .6, edge);
          gl_FragColor = vec4(mix(vec3(1., .62, .2), vec3(1.), white), intensity * smoothstep(0., .5, edge));
        ` : 'gl_FragColor = vec4(light, intensity * fade * edge * edge);'}
        #include <colorspace_fragment>
      }`,
  });
}

// Break at real hinges. Keep the original meshes and materials under the same root,
// so a mission cancelled mid-flight releases everything with the ordinary target.
function breakApart(model: DragonModel, side: number) {
  const { root, hull, rear, heads, tail } = model;
  const joints = [
    ...heads.flatMap(h => [h.head.parent!, h.segments[3], h.base]),
    ...tail.filter((_, i) => i % 2 === 0).reverse(), rear,
    ...hull.children.filter(part => part.name === 'dragon-wing'),
    ...root.children.filter(part => part.name.startsWith('dragon-')),
  ];
  for (const seam of hull.children) if (seam.name === 'dragon-wing-seam') seam.visible = false;
  return joints.map((part, i) => {
    const pivot = new THREE.Group();
    pivot.name = 'dragon-debris';
    root.add(pivot);
    const box = new THREE.Box3().setFromObject(part);
    const origin = root.worldToLocal(box.getCenter(new THREE.Vector3()));
    pivot.position.copy(origin);
    pivot.attach(part);
    const angle = 2.4 * i;
    const velocity = new THREE.Vector3(Math.cos(angle) * 9, 0, Math.sin(angle) * 9);
    velocity.x += (origin.x + 2 * side) * 1.7;
    velocity.z += origin.z * 0.6;
    velocity.y = 7 + (i * 13 % 11);
    const spin = new THREE.Vector3(Math.cos(angle), 0.53, Math.sin(angle)).normalize();
    const landing = velocity.y / 11;
    const speed = 2 + velocity.y * 0.22;
    // Measure the final pose once so each irregular piece rests on its lowest point.
    pivot.quaternion.setFromAxisAngle(spin, landing * speed);
    const floor = modelFloor(pivot, true, root);
    const drop = Number.isFinite(floor) ? floor : 0;
    pivot.traverse(child => {
      if (!(child instanceof THREE.Mesh)) return;
      for (const mat of Array.isArray(child.material) ? child.material : [child.material]) {
        mat.color?.setHex(0x242326);
        mat.emissive?.setHex(0);
        mat.specular?.setHex(0x151515);
      }
    });
    return { pivot, origin, spin, velocity, speed, landing, drop };
  });
}

export class DragonDeath {
  readonly fallSeconds: number;
  private elapsed = 0;
  private pieces?: ReturnType<typeof breakApart>;
  private readonly spots: { mesh: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>; anchor: THREE.Object3D }[] = [];
  private readonly bundles: THREE.Group[] = [];
  private readonly beam = lightMaterial('shaft');
  private readonly flash: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>;
  private readonly scale: number;

  constructor(private readonly model: DragonModel, private readonly height: number, private readonly side: number) {
    this.scale = model.root.scale.y;
    this.fallSeconds = dragonFallSeconds(height);
    const sphere = new THREE.SphereGeometry(1, 24, 16);
    const cone = new THREE.CylinderGeometry(1, 0.045, 1, 24, 1, true).translate(0, 0.5, 0);
    const glow = lightMaterial('spot');
    const lights = new THREE.Group();
    model.root.add(lights);
    // Tail to chest, then out along the three necks. Anchor each glow on the posed joint.
    const anchors = [model.tail[6], model.tail[3], model.rear, model.hull.getObjectByName('dragon-breast')!,
      ...model.heads.map(head => head.segments[3]), ...model.heads.map(head => head.head)];
    for (const anchor of anchors) {
      const spot = new THREE.Mesh(sphere, glow);
      spot.visible = false;
      this.spots.push({ mesh: spot, anchor });
      lights.add(spot);
    }
    this.flash = new THREE.Mesh(sphere, lightMaterial('flash'));
    this.flash.material.blending = THREE.NormalBlending;
    this.flash.renderOrder = 20;
    this.flash.visible = false;
    this.flash.position.set(-2 * side, 3, 0);
    lights.add(this.flash);

    // Two staggered rings of normals on the same dome. Spread the light around
    // the whole chest, independent of how the heads and legs landed.
    const addBundle = (azimuth: number, elevation: number) => {
      const bundle = new THREE.Group();
      lights.add(bundle);
      bundle.name = 'dragon-light-bundle';
      bundle.position.copy(this.flash.position);
      const normal = new THREE.Vector3().setFromSphericalCoords(1,
        THREE.MathUtils.degToRad(90 - elevation), THREE.MathUtils.degToRad(azimuth));
      bundle.quaternion.setFromUnitVectors(up, normal);
      for (let j = -1; j <= 1; j++) {
        const ray = new THREE.Mesh(cone, this.beam);
        ray.visible = false;
        ray.rotation.z = j * 0.065;
        ray.rotation.x = j * j * 0.035;
        ray.position.copy(up).applyQuaternion(ray.quaternion).multiplyScalar(1.6);
        bundle.add(ray);
      }
      this.bundles.push(bundle);
    };
    // Alternate sides as the light builds, then fill the gaps in each ring.
    const lower = [0, 2, 4, 1, 3, 5], upper = [0, 2, 1, 3];
    lower.forEach((slot, i) => {
      addBundle(34 + slot * 60, 13);
      if (i < upper.length) addBundle(75 + upper[i] * 90, 54);
    });
  }

  get done() { return this.elapsed >= this.fallSeconds + BURST + SCATTER; }
  get roarSeconds() { return this.fallSeconds + SETTLE; }

  /** Time relative to paw contact. A grounded dragon starts at contact. */
  step(dt: number) {
    const previous = this.elapsed - this.fallSeconds;
    this.elapsed += dt;
    const t = this.elapsed - this.fallSeconds;
    const fall = this.fallSeconds ? Math.min(1, this.elapsed / this.fallSeconds) : 0;
    const clearance = t < 0 ? this.height * (1 - fall * fall) : 0;
    const { model } = this;
    if (previous < SETTLE) {
      model.collapse(fall, THREE.MathUtils.clamp(t / SETTLE, 0, 1), clearance / this.scale, this.side);
    }
    const charge = t - SETTLE, blast = t - BURST;
    if (charge >= 0 && !this.pieces) {
      this.spots.forEach(({ mesh: spot, anchor }, i) => {
        if (previous < SETTLE) {
          spot.position.copy(model.root.worldToLocal(anchor.getWorldPosition(new THREE.Vector3())));
        }
        const k = smooth(charge - i * 0.09, 0, 0.35);
        spot.visible = k > 0 && blast < 0;
        spot.scale.setScalar(k * (i === 2 || i === 3 ? 5 : 2.7) * (1 + 0.14 * Math.sin(charge * 14 - i)));
      });
      this.bundles.forEach((bundle, i) => {
        const age = charge - i * 0.085;
        const rise = THREE.MathUtils.clamp((age - 0.56) / 0.36, 0, 1);
        const k = 1 - (1 - rise) ** 4;
        bundle.children.forEach((ray, j) => {
          const length = (j === 1 ? 36 : 24) * k;
          const radius = length * (j === 1 ? 0.075 : 0.026);
          ray.visible = k > 0 && blast < 0;
          ray.scale.set(radius, length, radius);
        });
      });
      this.spots[0].mesh.material.uniforms.intensity.value = 0.68 + 0.42 * smooth(charge, 1.25, CHARGE);
      this.beam.uniforms.intensity.value = 0.52 + 0.34 * smooth(charge, 1.35, CHARGE);
    }
    this.flash.visible = blast > -0.3 && blast < 0.36;
    if (this.flash.visible) {
      // The orb gathers slowly, then snaps open on "back" and clears for the debris.
      const grow = THREE.MathUtils.clamp((blast + 0.3) / 0.4, 0, 1);
      const radius = grow < 0.5 ? 0.5 * (2 * grow) ** 4 : 1 - 0.5 * (2 - 2 * grow) ** 4;
      this.flash.scale.setScalar(44 * radius);
      this.flash.material.uniforms.intensity.value = 1 - smooth(blast, 0.02, 0.36);
    }
    const burst = blast >= 0 && !this.pieces;
    if (burst) this.pieces = breakApart(model, this.side);
    for (const { pivot, origin, spin, velocity, speed, landing, drop } of this.pieces ?? []) {
      const flight = Math.min(blast, landing);
      pivot.position.copy(origin).addScaledVector(velocity, flight);
      pivot.position.y -= 11 * flight ** 2 + drop * (flight / landing) ** 2;
      pivot.quaternion.setFromAxisAngle(spin, flight * speed);
    }
    return { clearance, travel: fall * (2 - fall), impact: previous < 0.21 && t >= 0.21,
      farewell: previous < FAREWELL && t >= FAREWELL, burst };
  }
}
