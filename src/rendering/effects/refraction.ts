import * as THREE from 'three';

// Water bending the picture under the rings and wakes running over it. Each such mesh has a
// twin sharing its geometry, drawn after the frame into a small target of its own: not colour
// but how far (pixels) the last pass should read the frame off there (postFx). The twin draws
// against the frame's own depth, so a car or a leg in front of a ring stays still.
//
// The ripples are as far apart as the water's own small ripples (materials.ts: its two finest
// layers are 0.6 and 1.5 m), and they push one way only: out from a ring's middle, across a wake.

/** metres between ripples, and how far one pushes the picture (m), at most that many pixels */
const WAVE = 0.9, PUSH = 0.15, MAX_PIXELS = 8;
/** a blast's shock (shape 10): the most it pushes the picture, pixels */
const SHOCK_PIXELS = 26;

/** What the last pass reads the offsets from: the twins, placed where their sources are this frame. */
export const refractionScene = new THREE.Scene();
refractionScene.matrixWorldAutoUpdate = false;

type Link = { source: THREE.Mesh; twin: THREE.Mesh; active?: () => boolean };
const links: Link[] = [];

/** A twin for `source` (same geometry, so the same instances and draw range) drawn with `material`. */
export function addRefractor(source: THREE.Mesh, material: THREE.ShaderMaterial, active?: () => boolean) {
  const twin = new THREE.Mesh(source.geometry, material);
  twin.matrixAutoUpdate = false;
  twin.frustumCulled = false;
  twin.renderOrder = source.renderOrder;
  twin.visible = false;
  refractionScene.add(twin);
  links.push({ source, twin, active });
}

export function removeRefractor(source: THREE.Mesh) {
  const i = links.findIndex(link => link.source === source);
  if (i < 0) return;
  const [{ twin }] = links.splice(i, 1);
  refractionScene.remove(twin);
  (twin.material as THREE.Material).dispose();
}

/** Seen: shown all the way up to a scene (a mesh taken off its scene is not). */
function shown(object: THREE.Object3D) {
  let at: THREE.Object3D | null = object;
  for (; at; at = at.parent) {
    if (!at.visible) return false;
    if (!at.parent) return (at as THREE.Scene).isScene === true;
  }
  return false;
}

/** Put the twins where their sources are, after the frame's matrices are updated; false when none shows. */
export function placeRefractors() {
  let any = false;
  for (const { source, twin, active } of links) {
    twin.visible = (!active || active()) && shown(source);
    if (!twin.visible) continue;
    twin.matrixWorld.copy(source.matrixWorld);
    any = true;
  }
  return any;
}

/** Ripples across `metres` (a distance growing the way they push), weighted by `strength`. */
const PUSH_GLSL = /* glsl */ `
vec2 ripplePush(float metres, float strength) {
  // metres per pixel along the push, and its direction on the screen
  vec2 g = vec2(dFdx(metres), dFdy(metres));
  float perPixel = length(g);
  if (perPixel < 1e-6 || strength <= 0.0) return vec2(0.0);
  float pixels = min(${PUSH.toFixed(3)} / perPixel, ${MAX_PIXELS.toFixed(1)});
  return g / perPixel * sin(metres * ${(2 * Math.PI / WAVE).toFixed(4)}) * strength * pixels;
}
`;

const material = (vertexShader: string, fragmentShader: string) => new THREE.ShaderMaterial({
  vertexShader, fragmentShader,
  transparent: true, depthTest: true, depthWrite: false, side: THREE.DoubleSide,
  // offsets add up where rings cross
  blending: THREE.AdditiveBlending,
});

/** A rounded leading crest and a softer trailing wave, both on the same quad. */
export const SWELL_GLSL = /* glsl */ `
float swellBand(float r) {
  float crest = smoothstep(0.65, 0.81, r) * (1.0 - smoothstep(0.81, 0.91, r));
  float echo = smoothstep(0.4, 0.55, r) * (1.0 - smoothstep(0.55, 0.68, r));
  return crest + echo * 0.34;
}
`;

/**
 * For WorldParticles' batches: the rings on the water (shapes 6, a ripple, and 7, a wave), and the
 * squeezed air of a blast's shock (10), a round shell facing the eye. `eye` in the batch's frame.
 */
export function ringRefraction(eye?: { value: THREE.Vector3 }) {
  const bend = material(/* glsl */ `
    attribute vec3 iPos;
    attribute vec4 iColor;
    attribute vec3 iMeta;     // size, shape, seed
    varying vec2 vUv;
    varying float vSize;
    varying float vShape;
    varying float vStrength;
    uniform vec3 uEye;
    void main() {
      float shape = iMeta.y;
      if (shape > 9.5) {
        vUv = position.xy * 2.0;
        vSize = iMeta.x;
        vShape = shape;
        vStrength = iColor.a;
        vec3 forward = normalize(uEye - iPos);
        vec3 side = normalize(cross(vec3(0.0, 1.0, 0.0), forward));
        gl_Position = projectionMatrix * modelViewMatrix * vec4(iPos + (side * position.x + cross(forward, side) * position.y) * iMeta.x, 1.0);
        return;
      }
      if (shape < 5.5 || shape > 7.5) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
      vUv = position.xy * 2.0;
      vSize = iMeta.x;
      vShape = shape;
      // as the ring fades (its colour's alpha at the start: 0.62 a ripple, 0.28 a wave)
      vStrength = iColor.a / (shape > 6.5 ? 0.28 : 0.62);
      // flat on the water, as the batch lays it
      vec3 p = iPos + vec3(position.x, 0.0, position.y) * iMeta.x;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
    }
  `, /* glsl */ `
    ${PUSH_GLSL}
    ${SWELL_GLSL}
    varying vec2 vUv;
    varying float vSize;
    varying float vShape;
    varying float vStrength;
    void main() {
      float r = length(vUv);
      if (r >= 1.0) discard;
      if (vShape > 9.5) {
        // the shell is thickest along its rim; the hot air inside trembles
        vec2 g = vec2(dFdx(r), dFdy(r));
        float shell = smoothstep(0.62, 0.9, r) * (1.0 - smoothstep(0.93, 1.0, r));
        float push = min(${SHOCK_PIXELS.toFixed(1)}, 0.12 / max(length(g), 1e-5)) * shell * vStrength;
        gl_FragColor = vec4(-g / max(length(g), 1e-6) * push, 0.0, 1.0);
        return;
      }
      // the same band the ring is drawn in
      float band = vShape > 6.5
        ? swellBand(r)
        : smoothstep(0.7, 0.84, r) * (1.0 - smoothstep(0.93, 1.0, r));
      gl_FragColor = vec4(ripplePush(r * vSize * 0.5, band * vStrength), 0.0, 1.0);
    }
  `);
  bend.uniforms.uEye = eye ?? { value: new THREE.Vector3() };
  return bend;
}

/** For WaterWake: across each wave (aAcross, metres from its crest), as strong as the wave shows. */
export function wakeRefraction() {
  return material(/* glsl */ `
    attribute vec4 color;
    attribute float aAcross;
    varying float vAcross;
    varying float vStrength;
    void main() {
      vAcross = aAcross;
      vStrength = color.a / 0.28;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `, /* glsl */ `
    ${PUSH_GLSL}
    varying float vAcross;
    varying float vStrength;
    void main() {
      gl_FragColor = vec4(ripplePush(vAcross, vStrength), 0.0, 1.0);
    }
  `);
}
