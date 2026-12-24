import * as THREE from 'three';
import { UFO_BEAM_RADIUS, UFO_RADIUS, type UfoPhase } from '@/game/events/Invasion';
import { HAZE_SHARE, SKY_LIGHT, skyUniforms } from '@/world3d/map/shaders/skyLight';
import { cityHazeUniforms } from '../cityHaze.ts';
import { registerPaint } from '../vehicleLayer/garagePaint.ts';

export function buildUfoShadow() {
  const size = 96;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const radius = Math.hypot(2 * (x + 0.5) / size - 1, 2 * (y + 0.5) / size - 1);
    const value = Math.round(255 * (1 - THREE.MathUtils.smoothstep(radius, 0.72, 1)));
    data.fill(value, (y * size + x) * 4, (y * size + x + 1) * 4);
  }
  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  texture.magFilter = texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

function glowFalloff() {
  const height = 64;
  const pixels = new Uint8Array(height * 4);
  for (let y = 0; y < height; y++) {
    const center = 1 - Math.abs(2 * y / (height - 1) - 1);
    pixels.fill(Math.round(255 * center ** 2), y * 4, (y + 1) * 4);
  }
  const texture = new THREE.DataTexture(pixels, 1, height);
  texture.magFilter = texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

// The map camera folds its view transform into the projection matrix.
const localView = `
  vec3 directionToEye(mat4 localToClip) {
    vec4 eye = inverse(localToClip) * vec4(0.0, 0.0, 1.0, 0.0);
    return abs(eye.w) > 1e-7 ? eye.xyz / eye.w - position : -eye.xyz;
  }
`;

export function buildUfo(paint?: { primary: string; accent: string }, bolts = 2) {
  const hull = new THREE.Group();
  const fog = cityHazeUniforms();
  // the cloak's interference (0…1): the hull tears into shifted, flaring bands as its field comes on
  const glitch = { value: 0 }, glitchTime = { value: 0 };
  const chrome = (tint: string, reflectance: number) => new THREE.ShaderMaterial({
    toneMapped: false,
    uniforms: {
      tint: { value: new THREE.Color(tint) }, reflectance: { value: reflectance },
      uCameraPos: fog.uCameraPos, uFogColor: fog.uFogColor, uFogNear: fog.uFogNear, uFogFar: fog.uFogFar, ...skyUniforms,
      uGlitch: glitch, uGlitchTime: glitchTime,
    },
    vertexShader: `
      uniform float uGlitch;
      uniform float uGlitchTime;
      varying vec3 surfaceNormal;
      varying vec3 toEye;
      varying vec3 vHazeWorld;
      ${localView}
      float glitchHash(float x) { return fract(sin(x * 91.345) * 47453.5453); }
      void main() {
        mat4 localToClip = projectionMatrix * modelViewMatrix;
        surfaceNormal = normal;
        toEye = directionToEye(localToClip);
        vHazeWorld = (modelMatrix * vec4(position, 1.0)).xyz;
        // bands of the hull jerk sideways, a new pattern some twenty times a second
        vec3 p = position;
        float tick = floor(uGlitchTime * 22.0);
        float band = floor(p.y * 0.55 + glitchHash(tick) * 7.0);
        float shove = glitchHash(band * 1.7 + tick);
        p.x += (shove - 0.5) * 9.0 * uGlitch * step(1.0 - 0.45 * uGlitch, glitchHash(band + tick * 3.1));
        gl_Position = localToClip * vec4(p, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 tint;
      uniform float reflectance;
      uniform vec3 uCameraPos;
      uniform vec3 uFogColor;
      ${SKY_LIGHT}
      ${HAZE_SHARE}
      uniform float uGlitch;
      uniform float uGlitchTime;
      varying vec3 surfaceNormal;
      varying vec3 toEye;
      varying vec3 vHazeWorld;
      float glitchHash(float x) { return fract(sin(x * 91.345) * 47453.5453); }
      void main() {
        vec3 n = normalize(surfaceNormal);
        vec3 v = normalize(toEye);
        vec3 r = reflect(-v, n);

        // An approximate city skyline separates the dark ground from the bright sky.
        float azimuth = atan(r.z, r.x);
        float skyline = 0.48 + 0.12 * r.x + 0.019 * cos(azimuth * 7.0) + 0.008 * cos(azimuth * 19.0);
        float sky = smoothstep(skyline - 0.035, skyline + 0.035, r.y);
        float street = 1.0 - smoothstep(0.018, 0.16, abs(r.y - skyline + 0.22));
        float highlight = 1.0 - smoothstep(0.025, 0.13, abs(r.y - skyline - 0.18));
        float silver = mix(0.09 + 0.14 * street, 0.60 + 0.25 * smoothstep(0.55, 0.95, r.y), sky);
        silver += 0.40 * highlight * (0.48 + 0.52 * smoothstep(-0.75, 0.55, r.z));
        silver += 0.14 * pow(1.0 - clamp(dot(n, v), 0.0, 1.0), 4.0);
        gl_FragColor = vec4(silver * reflectance * tint, 1.0);
        if (uGlitch > 0.0) {
          // screen scanlines: torn rows flare cyan, some drop out, a fine static runs over it
          float tick = floor(uGlitchTime * 22.0);
          float row = floor(gl_FragCoord.y / 3.0);
          float tear = step(1.0 - 0.5 * uGlitch, glitchHash(floor(gl_FragCoord.y / 17.0) + tick * 5.3));
          if (glitchHash(row * 0.37 + tick) < 0.22 * uGlitch * tear) discard;
          float stat = glitchHash(gl_FragCoord.x * 0.13 + row * 7.1 + tick);
          vec3 field = vec3(0.25, 1.1, 1.9) * (0.6 + 0.8 * stat);
          gl_FragColor.rgb = mix(gl_FragColor.rgb, field, uGlitch * (0.25 + 0.65 * tear));
          gl_FragColor.rgb += 0.25 * uGlitch * step(0.5, fract(gl_FragCoord.y * 0.5));
        }
        float hazeAmt = hazeShare(distance(vHazeWorld, uCameraPos), vHazeWorld.y);
        gl_FragColor.rgb = mix(gl_FragColor.rgb, skyLight(normalize(vHazeWorld - uCameraPos)), hazeAmt);
        #include <colorspace_fragment>
      }
    `,
  });
  const metal = chrome(paint?.accent ?? '#fffefd', 1);
  registerPaint(hull, metal.uniforms.tint.value);
  const trim = chrome(paint?.primary ?? '#f3f6f8', 0.86);
  const dark = chrome('#e5ebf0', 0.65);
  const core = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.85, 1.45, 2.4), toneMapped: false });
  const stripe = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.42, 1.17, 2.3), toneMapped: false });
  const spill = new THREE.MeshBasicMaterial({
    color: new THREE.Color(0.05, 0.58, 1.65), alphaMap: glowFalloff(), transparent: true,
    opacity: 0.60, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
  });
  const sweep = (shape: [number, number][], material: THREE.Material, spillWidth = 0) => {
    const curve = new THREE.CatmullRomCurve3(shape.map(([radius, y]) => new THREE.Vector3(radius, y, 0)));
    const profile = curve.getPoints((shape.length - 1) * 7).map(p => new THREE.Vector2(THREE.MathUtils.clamp(p.x, 0, UFO_RADIUS + spillWidth), p.y));
    hull.add(new THREE.Mesh(new THREE.LatheGeometry(profile, 112), material));
  };
  sweep([[0, -12.5], [10.5, -12.5], [13.7, -12.1], [15.1, -11.2]], core);
  sweep([[15.1, -11.2], [18, -10.9], [26, -8.9], [34, -6.5], [44, -3.8], [49.8, -1.5]], dark);
  sweep([[49.8, -1.5], [50, -0.9], [50, 0.45], [49.65, 1.25]], trim);
  sweep([[49.65, 1.25], [48, 2.6], [43, 4.8], [35, 7.1], [25, 9.8], [21, 11.35]], metal);
  sweep([[21, 11.35], [18, 12.7], [13.5, 13.75], [8, 14.25], [0, 14.4]], paint ? metal : trim);
  sweep([[7.7, 14.38], [6.8, 14.48], [0, 14.49]], stripe);
  sweep([[49.7, -1.9], [50.45, -1.55], [50.6, -0.55], [50.18, 0.15]], stripe, 0.65);
  sweep([[48.3, -5.1], [52.2, -3.4], [53, -1.05], [52, 1.5], [48.3, 4.3]], spill, 3.1);
  sweep([[10.2, 14.05], [9.1, 14.50], [7.3, 14.81], [5.5, 15.0], [3, 15.05]], spill);

  // Render the back of the glow volume so the opaque hull masks it against the sky.
  const aura = new THREE.Mesh(new THREE.SphereGeometry(1, 40, 20), new THREE.ShaderMaterial({
    side: THREE.BackSide, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
    uniforms: { strength: { value: 0.92 } },
    vertexShader: `
      varying vec3 shellPosition;
      varying vec3 toEye;
      ${localView}
      void main() {
        mat4 localToClip = projectionMatrix * modelViewMatrix;
        shellPosition = position;
        toEye = directionToEye(localToClip);
        gl_Position = localToClip * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float strength;
      varying vec3 shellPosition;
      varying vec3 toEye;
      void main() {
        float chord = abs(dot(normalize(shellPosition), normalize(toEye)));
        float alpha = chord * chord * chord * chord * strength;
        gl_FragColor = vec4(0.06, 0.65, 1.6, alpha);
        #include <colorspace_fragment>
      }
    `,
  }));
  aura.scale.set(UFO_RADIUS + 16, 26, UFO_RADIUS + 16);
  hull.add(aura);

  // (a material of their own with the stripes' colour: one in an instanced mesh and in plain ones is
  // another program at every change between them)
  const lampLight = Object.assign(stripe.clone(), { color: stripe.color });
  const lamps = new THREE.InstancedMesh(new THREE.BoxGeometry(3.2, 0.76, 0.53), lampLight, 32);
  const lamp = new THREE.Object3D();
  for (let i = 0; i < lamps.count; i++) {
    const angle = (i + 0.5) * Math.PI * 2 / lamps.count;
    lamp.position.set(Math.sin(angle) * 47.1, -1.65, Math.cos(angle) * 47.1);
    lamp.rotation.set(0.26, angle, 0, 'YXZ');
    lamp.updateMatrix();
    lamps.setMatrixAt(i, lamp.matrix);
  }
  hull.add(lamps);

  const beam = new THREE.Group();
  const light = (color: THREE.ColorRepresentation) => new THREE.MeshBasicMaterial({
    color, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, forceSinglePass: true,
  });
  const halo = light(new THREE.Color(0.21, 0.75, 1.85));
  const bright = light(new THREE.Color(1.55, 1.98, 2.7));
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(3.5, UFO_BEAM_RADIUS, 1, 32, 1, true).translate(0, -0.5, 0), halo);
  const inner = new THREE.Mesh(new THREE.CylinderGeometry(2, 12.5, 1, 24, 1, true).translate(0, -0.5, 0), bright);
  const ring = new THREE.Mesh(new THREE.RingGeometry(UFO_BEAM_RADIUS - 0.9, UFO_BEAM_RADIUS, 48).rotateX(-Math.PI / 2), light('#91d9ff'));
  for (const mesh of [shaft, inner, ring]) { mesh.renderOrder = 8; mesh.frustumCulled = false; beam.add(mesh); }
  beam.visible = false;

  const lightning = Array.from({ length: bolts }, () => {
    const ball = new THREE.Group();
    const shell = new THREE.Mesh(new THREE.IcosahedronGeometry(0.5, 2), light('#73c6ff'));
    shell.material.opacity = 0.32;
    const nucleus = new THREE.Mesh(new THREE.IcosahedronGeometry(0.25, 2), new THREE.MeshBasicMaterial({
      color: new THREE.Color(0.72, 1.7, 2.7),
    }));
    ball.add(shell, nucleus);
    const wire = new THREE.LineBasicMaterial({ color: '#cbf6ff', transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
    for (let arc = 0; arc < 3; arc++) {
      const points = Array.from({ length: 26 }, (_, i) => {
        const t = (i % 25) / 25 * Math.PI * 2;
        const radius = 0.45 + 0.075 * Math.sin(i % 25 * 3.9 + arc);
        return new THREE.Vector3(Math.cos(t) * radius, Math.sin(t) * radius, 0.1 * Math.sin(t * 4));
      });
      const bolt = new THREE.Line(new THREE.BufferGeometry().setFromPoints(points), wire);
      bolt.rotation.set(arc * 0.91, arc * 1.27, 0);
      ball.add(bolt);
    }
    ball.visible = false;
    return ball;
  });
  return {
    hull, beam, lightning,
    /** the cloak's interference over the hull now (0: none) */
    setGlitch(amount: number, now: number) {
      glitch.value = amount;
      glitchTime.value = now / 1000;
      aura.visible = amount < 0.5 || Math.sin(now * 0.09) > 0;
    },
    update(now: number, ground: number, phase: UfoPhase, showRing = true, carrying = false) {
      hull.rotation.y = now * 0.00014;
      core.color.setRGB(phase === 'hover' ? 0.6 : 1.6, 1.4 + 0.14 * Math.sin(now * 0.006), 2.6);
      const lightPower = 1 + 0.12 * Math.sin(now * 0.0035);
      stripe.color.setRGB(0.43 * lightPower, 1.17 * lightPower, 2.3 * lightPower);
      spill.opacity = 0.60 * lightPower;
      aura.material.uniforms.strength.value = 0.92 * lightPower;
      beam.visible = phase !== 'hover';
      shaft.visible = inner.visible = phase === 'beam';
      const length = Math.max(1, -ground - 12);
      for (const column of [shaft, inner]) { column.position.y = -12; column.scale.y = length; }
      // Both sides of the additive cone overlap. Keep the captive's limbs visible inside.
      halo.opacity = (0.17 + 0.04 * Math.sin(now * 0.025)) * (carrying ? 0.63 : 1);
      bright.opacity = (0.32 + 0.08 * Math.sin(now * 0.033)) * (carrying ? 0.33 : 1);
      ring.position.y = ground + 0.3;
      ring.visible = showRing;
      ring.material.opacity = phase === 'charge' ? 0.48 + 0.28 * Math.sin(now * 0.011) : 0.85;
    },
  };
}
