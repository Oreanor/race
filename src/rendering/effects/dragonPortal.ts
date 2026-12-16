import * as THREE from 'three';
import { DRAGON_LENGTH } from '../../game/mech/MechSpec.ts';
import { DRAGON_PORTAL_FROM, DRAGON_PORTAL_OPEN, DRAGON_PORTAL_SHUT } from '../../game/traffic/CityPatrol.ts';
import { ARRIVAL_ARCS } from './arrivalArcs.ts';
import { fireNoise } from './fireFx.ts';

const RADIUS = 0.75 * DRAGON_LENGTH;
const HEIGHT_RATIO = 0.75;

// The sky shows through between the outer wisps. Premultiplied blending lets
// the centre obscure the sky and the light at the edge add to it in one pass.
const APERTURE = /* glsl */ `
  uniform highp sampler3D uNoise;
  uniform float uTime, uFlash, uWide, uFade;
  varying vec2 vPoint;

  void main() {
    float r = length(vPoint);
    float turn = atan(vPoint.y, vPoint.x) * 0.15915494;
    // A broad swell bends the current. Stretch the fine ripples along that
    // current, winding them more tightly as they drain towards the centre.
    vec4 swell = texture(uNoise, vec3(turn - 0.05 * uTime, 0.64 * r, 0.08 * uTime));
    float depth = r + (swell.g - 0.5) * 0.21;
    float inward = 1.0 - depth;
    float spiral = turn + inward * (0.32 + 0.52 * inward) - uTime * 0.069;
    vec3 flow = vec3(spiral, depth * 1.12 + uTime * 0.084, uTime * 0.063);
    vec4 tide = texture(uNoise, flow);
    vec4 ripple = texture(uNoise, flow * vec3(2.0, 4.0, 1.0) + 0.18 * tide.xyz);
    // At both edges dissolve fine reflections into the broad swell. This softens
    // the light as well as the opacity without a screen-space blur.
    float detail = smoothstep(0.24, 0.68, r) * (1.0 - smoothstep(0.78, 1.23, r));
    float wave = mix(0.27 + 0.46 * swell.b, 0.56 * tide.r + 0.29 * ripple.g + 0.15 * swell.b, detail);
    float edge = mix(r, depth, 0.6) + 0.22 * (0.5 - wave);
    float fade = 1.0 - smoothstep(0.57 + 0.26 * (swell.g - 0.5), 1.47, r);
    float cover = (1.0 - smoothstep(0.5, 1.44, edge)) * fade;
    float current = smoothstep(0.08, 0.83, mix(r, depth, 0.55)) * fade;
    float crest = smoothstep(0.38, 0.79, wave);
    float glint = 1.0 - smoothstep(0.0, 0.13, abs(tide.b + ripple.r * 0.48 - 0.74));
    vec3 light = vec3(0.003, 0.004, 0.014) * cover;
    light += vec3(0.075, 0.058, 0.41) * current * (0.12 + crest);
    light += vec3(0.09, 0.68, 1.22) * current * crest * (0.28 + mix(0.23, glint, detail));
    float slit = (1.0 - uWide) * (1.0 - smoothstep(0.0, 1.21, r));
    light += vec3(0.52, 1.5, 2.5) * (slit + uFlash * current * (0.36 + wave));
    gl_FragColor = vec4(light, cover * uWide) * uFade;
    #include <colorspace_fragment>
  }
`;

// The two periodic coordinates of a torus give the plasma two independent motions:
// circulating around the aperture and rolling over the lip towards its centre.
const PLASMA = /* glsl */ `
  ${ARRIVAL_ARCS}
  uniform highp sampler3D uNoise;
  uniform float uTime, uFlash, uWide, uFade;
  centroid varying vec2 vUv;
  centroid varying float vFacing;
  void main() {
    if (vFacing <= 0.0) discard;
    vec3 p = vec3(2.0 * vUv.x - vUv.y - 0.24 * uTime, vUv.y + 0.102 * uTime, 0.09 * uTime);
    vec4 roll = texture(uNoise, p);
    vec4 cloud = texture(uNoise, vec3(2.0, 3.0, 1.0) * p + 0.23 * roll.xyz);
    vec4 wisp = texture(uNoise, vec3(3.0, 8.0, 2.0) * p + 0.26 * cloud.xyz);
    float softEdge = smoothstep(0.06, 1.0, vFacing * vFacing);
    float detail = softEdge * softEdge;
    float density = mix(0.5 + 0.32 * (roll.r - 0.5), dot(vec3(roll.r, cloud.g, wisp.b), vec3(0.52, 0.32, 0.16)), detail);
    float heat = smoothstep(0.28, 0.8, density);
    // Let the plasma break up well before the silhouette, leaving no solid outline.
    float smoke = softEdge * smoothstep(0.24, 0.72, density + 0.13 * (vFacing - 0.5));
    float filament = 1.0 - smoothstep(0.0, 0.11, abs(cloud.r + 0.53 * wisp.g - 0.76));
    vec3 light = mix(vec3(0.019, 0.01, 0.075), vec3(0.13, 0.18, 0.78), heat * heat);
    light += vec3(0.22, 1.15, 1.73) * heat * heat * (mix(0.23, filament, detail) + heat * 0.62);
    light += vec3(0.63, 1.0, 1.4) * uFlash * (0.1 + heat);
    // Alternate noise channels on each discharge. Reuse the three plasma samples.
    float beat = uTime * 5.5;
    vec4 field = mod(beat, 2.0) < 1.0 ? roll.gabr : roll.bgar;
    vec3 arcs = arrivalArcs(field, cloud, wisp.ra, fract(beat));
    gl_FragColor = vec4(light * smoke + arcs * detail, 0.65 * smoke) * (uWide * uFade);
    #include <colorspace_fragment>
  }
`;

/**
 * Three selects the local clipping program at draw time, after compile().
 * Keep one program through the whole descent instead. All the dragon's parts
 * share the signed world-space distance to the gate. A positive constant
 * leaves the whole body visible once the portal has closed.
 */
function bindPortalCut(root: THREE.Object3D, plane: THREE.Vector4) {
  const seen = new Set<THREE.Material>();
  root.traverse(part => {
    if (!(part instanceof THREE.Mesh)) return;
    const materials: THREE.Material[] = Array.isArray(part.material) ? part.material : [part.material];
    for (const material of materials) {
      if (seen.has(material)) continue;
      seen.add(material);
      const prior = material.onBeforeCompile;
      const key = material.customProgramCacheKey();
      material.customProgramCacheKey = () => key + '|dragon-portal';
      material.onBeforeCompile = function (shader, renderer) {
        prior.call(this, shader, renderer);
        shader.uniforms.uPortalPlane = { value: plane };
        shader.vertexShader = shader.vertexShader
          .replace('#include <clipping_planes_pars_vertex>', `#include <clipping_planes_pars_vertex>
            uniform vec4 uPortalPlane;
            varying float vPortalDistance;`)
          .replace('#include <clipping_planes_vertex>', `#include <clipping_planes_vertex>
            vPortalDistance = dot(uPortalPlane, modelMatrix * vec4(transformed, 1.0));`);
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <clipping_planes_pars_fragment>', `#include <clipping_planes_pars_fragment>
            varying float vPortalDistance;`)
          .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
            if (vPortalDistance < 0.0) discard;`);
      };
      material.needsUpdate = true;
    }
  });
}

export class DragonPortal extends THREE.Group {
  private readonly cut = new THREE.Vector4(0, 0, 0, 1);
  private readonly plane = new THREE.Plane();
  private readonly uniforms = {
    uNoise: { value: fireNoise() },
    uTime: { value: 0 }, uFlash: { value: 0 }, uWide: { value: 0 }, uFade: { value: 0 },
  };

  constructor(dragon: THREE.Object3D) {
    super();
    bindPortalCut(dragon, this.cut);
    const surface = (geometry: THREE.BufferGeometry, vertexShader: string, fragmentShader: string, order: number) => {
      const mesh = new THREE.Mesh(geometry, new THREE.ShaderMaterial({
        uniforms: this.uniforms, vertexShader, fragmentShader,
        transparent: true, premultipliedAlpha: true, depthWrite: false,
        side: THREE.DoubleSide, forceSinglePass: true,
      }));
      mesh.rotation.x = -Math.PI / 2;
      mesh.renderOrder = order;
      this.add(mesh);
    };
    surface(new THREE.CircleGeometry(1.48, 80), /* glsl */ `
      varying vec2 vPoint;
      void main() {
        vPoint = position.xy;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `, APERTURE, 10);
    surface(new THREE.TorusGeometry(0.81, 0.39, 16, 96), /* glsl */ `
      centroid varying vec2 vUv;
      centroid varying float vFacing;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        // The map folds the view into the projection, which can also mirror the winding.
        vec4 eye = inverse(projectionMatrix) * vec4(0.0, 0.0, 1.0, 0.0);
        vFacing = dot(normalize(normalMatrix * normal), normalize(eye.xyz - eye.w * mv.xyz)) * sign(eye.w);
        vUv = uv;
        gl_Position = projectionMatrix * mv;
      }
    `, PLASMA, 11);
  }

  releaseDragon() {
    this.cut.set(0, 0, 0, 1);
  }

  update(arrival: number, now: number, placement: THREE.Matrix4) {
    // The local disc faces the player at the origin. Transform it with the
    // vehicle scene so that every moving joint is cut by the same plane.
    const n = this.plane.normal.set(0, 1, 0).applyQuaternion(this.quaternion);
    if (n.dot(this.position) > 0) n.negate();
    this.plane.setFromNormalAndCoplanarPoint(n, this.position).applyMatrix4(placement);
    this.cut.set(n.x, n.y, n.z, this.plane.constant);
    const { smoothstep, inverseLerp } = THREE.MathUtils;
    const open = inverseLerp(DRAGON_PORTAL_FROM, DRAGON_PORTAL_OPEN, arrival);
    const close = 1 - smoothstep(arrival, DRAGON_PORTAL_SHUT[0], DRAGON_PORTAL_SHUT[1]);
    // Snap out sideways, then let the short axis catch up and settle after one soft rebound.
    const across = 1.07 * smoothstep(open, 0, 0.36) - 0.07 * smoothstep(open, 0.36, 0.65);
    const wide = smoothstep(open, 0.18, 0.68);
    const settle = smoothstep(open, 0.68, 1);
    const stretch = 1.09 * wide - 0.09 * settle;
    const size = RADIUS * close;
    const height = size * HEIGHT_RATIO * (0.04 + 0.96 * stretch);
    this.scale.set(size * (0.035 + 0.965 * across), 0.72 * height, height);
    this.uniforms.uTime.value = (now * 0.001) % 1000;
    this.uniforms.uWide.value = wide;
    this.uniforms.uFlash.value = smoothstep(open, 0.5, 0.68) * (1 - settle);
    this.uniforms.uFade.value = smoothstep(open, 0, 0.07) * smoothstep(close, 0, 0.15);
  }
}
