import * as THREE from 'three';
import type { Lighting } from './lighting.ts';
import { FAINTEST, GALACTIC, MILKY_REACH, milkyWayMap, skyTurn, starField } from './stars.ts';
import { faintestStar } from './cityGlow.ts';
import { Clouds } from './clouds.ts';
import type { CloudCover } from '../cloudCover.ts';
import { MOON_RADIUS, SKY_HALO, SKY_LIGHT, SKY_PLACE, SUN_RADIUS, skyUniforms } from './shaders/skyLight.ts';

export { SUN_RADIUS };

// The sky behind everything: its colour (the one the haze takes too, see shaders/skyLight), the
// sun, the moon and the stars at their real places. Drawn over the whole frame, from each
// pixel's own direction: the sun and the moon are in the same pass, so there is no card with a
// square edge for a glow to be cut off at. The clouds (clouds.ts) go over all of them.
// All of it stands as low as the land ends in the haze (haze.ts, SkyEdge) and is drawn last, at the
// depth where the haze has closed: only where nothing stands before it, and over the land beyond,
// which is nothing but haze and lay as a flat band across the setting sun.

/** The disc's light (linear). Far above white: the last pass finds the sun by it (postFx). */
const SUN_LIGHT = 42;

/** Past the far plane of any camera: a sky with no haze before it stands behind everything. */
const NO_HAZE = 1e9;

const DAY_ZENITH = new THREE.Color('#1f6fd0');
const DUSK_ZENITH = new THREE.Color('#4a5f9c');

function skyDome(milky: THREE.Texture) {
  // (in cells: its depth is a sphere's, not a wall's)
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2, 16, 9), new THREE.ShaderMaterial({
    uniforms: {
      ...skyUniforms,
      uEye: { value: new THREE.Vector3() }, uSkyReach: { value: NO_HAZE },
      uFogColor: { value: new THREE.Color() },
      uRay: { value: new THREE.Vector3() }, uRayX: { value: new THREE.Vector3() }, uRayY: { value: new THREE.Vector3() },
      uSunDir: { value: new THREE.Vector3(0, 1, 0) }, uSunDisc: { value: new THREE.Color() },
      uMoonDir: { value: new THREE.Vector3(0, 1, 0) }, uMoonLit: { value: new THREE.Vector3() }, uMoonPole: { value: new THREE.Vector3() },
      uMoon: { value: new THREE.Vector3() },
      uMilky: { value: milky }, uGalactic: { value: new THREE.Matrix3() }, uMilkyLight: { value: 0 },
    },
    depthWrite: false,
    vertexShader: /* glsl */ `
      ${SKY_PLACE}
      uniform vec3 uRay;
      uniform vec3 uRayX;
      uniform vec3 uRayY;
      varying vec3 vRay;
      void main() {
        vRay = uRay + position.x * uRayX + position.y * uRayY;
        gl_Position = vec4(position.xy, skyDepth(normalize(vRay)), 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vRay;
      uniform vec3 uFogColor;
      uniform vec3 uMoonLit;   // from the moon toward the sun
      uniform vec3 uMoonPole;  // up on the moon: toward the sky's pole
      uniform sampler2D uMilky;
      uniform mat3 uGalactic;
      uniform float uMilkyLight;
      ${SKY_LIGHT}
      ${SKY_HALO}
      float spot(vec2 p, float x, float y, float r) {
        vec2 d = (p - vec2(x, y)) / r;
        return exp(-dot(d, d) * 1.6);
      }
      void main() {
        vec3 ray = skyward(normalize(vRay));
        vec3 color = skyAt(ray);
        if (uMilkyLight > 0.001) {
          vec3 g = uGalactic * ray;
          float b = asin(clamp(g.z, -1.0, 1.0)) / ${MILKY_REACH.toFixed(3)};
          if (abs(b) < 1.0) {
            float m = textureLod(uMilky, vec2(atan(g.y, g.x) / 6.2831853 + 0.5, b * 0.5 + 0.5), 0.0).r;
            color += vec3(0.8, 0.88, 1.06) * (m * m * 0.6 + m * 0.4) * uMilkyLight * smoothstep(0.0, 0.3, ray.y);
          }
        }
        float above = smoothstep(-0.006, 0.0, ray.y);
        color += skyHalo(ray) * above;
        // the sun: a clean disc, and only a narrow light round it, so the sky stays clear
        float d = distance(ray, uSunDir);
        if (uSunDisc.r > 0.0 && d < 0.5) {
          float px = fwidth(d);
          color += uSunDisc * (1.0 - smoothstep(${SUN_RADIUS} - px, ${SUN_RADIUS} + px, d)) * above;
        }
        float m = distance(ray, uMoonDir);
        if (uMoon.x > 0.0 && m < 0.5) {
          vec3 right = normalize(cross(uMoonDir, uMoonPole));
          vec3 up = cross(right, uMoonDir);
          vec2 p = vec2(dot(ray, right), dot(ray, up)) / ${MOON_RADIUS};
          float r = length(p);
          float px = fwidth(r);
          float disc = 1.0 - smoothstep(1.0 - px, 1.0 + px * 0.5, r);
          if (disc > 0.0) {
            vec3 n = p.x * right + p.y * up - sqrt(max(1.0 - r * r, 0.0)) * uMoonDir;
            // lit by the real sun's side: the phase and its tilt come out by themselves
            float lit = smoothstep(-0.03, 0.22, dot(n, uMoonLit));
            // the seas as they lie on the real face (north up, the eastern seas on the right)
            float seas = spot(p, -0.28, 0.5, 0.34) + spot(p, 0.22, 0.42, 0.2) + spot(p, 0.42, 0.13, 0.26) + spot(p, 0.74, 0.27, 0.13)
              + spot(p, -0.62, 0.15, 0.34) + spot(p, -0.2, -0.35, 0.24) + spot(p, -0.5, -0.4, 0.16) + spot(p, 0.63, -0.1, 0.2) + spot(p, 0.42, -0.25, 0.14);
            float face = 1.0 - 0.4 * min(seas, 1.0);
            // Tycho and its rays
            vec2 t = p - vec2(-0.14, -0.68);
            face += 0.22 * exp(-dot(t, t) * 90.0) + 0.07 * pow(abs(cos(atan(t.y, t.x) * 4.5)), 12.0) * exp(-length(t) * 2.2);
            vec3 day = vec3(1.0, 0.97, 0.9) * face;
            // the dark side is exactly the sky behind it
            vec3 body = color + day * lit * mix(0.3, 0.62, uMoon.y);
            color = mix(color, body, disc * uMoon.x * above);
          }
        }
        gl_FragColor = linearToOutputTexel(vec4(color, 1.0));
      }
    `,
  }));
  mesh.frustumCulled = false;
  mesh.renderOrder = -20;
  return mesh;
}

function starPoints() {
  const stars = starField();
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(stars.position, 3));
  geometry.setAttribute('aMagnitude', new THREE.BufferAttribute(stars.magnitude, 1));
  geometry.setAttribute('aTint', new THREE.BufferAttribute(stars.tint, 3));
  const points = new THREE.Points(geometry, new THREE.ShaderMaterial({
    uniforms: {
      uSkyDip: skyUniforms.uSkyDip,
      uTurn: { value: new THREE.Matrix3() }, uFaintest: { value: FAINTEST },
      uNight: { value: 0 }, uPixel: { value: 1 }, uTime: { value: 0 }, uMoonDir: { value: new THREE.Vector3(0, 1, 0) },
    },
    vertexShader: /* glsl */ `
      attribute float aMagnitude;
      attribute vec3 aTint;
      uniform mat3 uTurn;
      ${SKY_PLACE}
      uniform float uFaintest;
      uniform float uNight;
      uniform float uPixel;
      uniform float uTime;
      uniform vec3 uMoonDir;
      varying vec3 vLight;
      void main() {
        vec3 dir = uTurn * position;
        // low down the air is thicker and the towns' light in it stronger
        float limit = uFaintest - 0.28 * (1.0 / max(dir.y + 0.06, 0.07) - 1.0);
        float seen = (1.0 - smoothstep(limit - 1.3, limit + 0.2, aMagnitude)) * uNight * smoothstep(0.0, 0.04, dir.y);
        if (seen < 0.004 || distance(dir, uMoonDir) < ${(MOON_RADIUS * 1.04).toFixed(4)}) {
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          gl_PointSize = 1.0;
          vLight = vec3(0.0);
          return;
        }
        // brighter stars flicker, more so near the horizon
        float beat = sin(uTime * (3.1 + fract(position.x * 91.7) * 4.0) + position.y * 400.0) * sin(uTime * 1.7 + position.z * 300.0);
        float power = 8.0 * pow(10.0, -0.18 * aMagnitude) * seen * (1.0 + beat * 0.3 * (1.0 - 0.6 * dir.y));
        vLight = aTint * power;
        vec3 ray = skyPlace(dir);
        gl_Position = projectionMatrix * viewMatrix * vec4(uEye + ray * 1000.0, 1.0);
        gl_Position.z = skyDepth(ray) * gl_Position.w;
        gl_PointSize = max(2.0, uPixel * clamp(5.6 - 0.8 * aMagnitude, 2.7, 7.0));
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vLight;
      void main() {
        vec2 p = gl_PointCoord * 2.0 - 1.0;
        float a = exp(-dot(p, p) * 2.6) - 0.06;
        if (a <= 0.0) discard;
        gl_FragColor = linearToOutputTexel(vec4(vLight * a, 1.0));
      }
    `,
    // (not `transparent`: those come after everything opaque, and the clouds go over the stars)
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  }));
  points.frustumCulled = false;
  points.renderOrder = -19;
  return points;
}

/** What the sky is drawn for this frame. */
export type SkyView = {
  eye: THREE.Vector3;
  /** the scene camera's clip → scene matrix */
  unproject: THREE.Matrix4;
  /** rows of the picture drawn (the stars' size goes by it) */
  rows: number;
  seconds: number;
  /** the towns' light in the sky, in wild skies (cityGlow) */
  glow: number;
  renderer: THREE.WebGLRenderer;
  /** the place under the eye */
  at: readonly [lng: number, lat: number];
  /** the clouds set by hand, 0 … 1; by chance without it */
  cover?: Partial<CloudCover>;
  /** the moment the sky is lit for, ms */
  shown: number;
  /** the moment now, ms, when it is not the machine's (the stand) */
  real?: number;
  /** how far off the haze closes, m: the sky goes over any land beyond (none given: behind everything) */
  reach?: number;
};

export class SkyBodies {
  readonly group = new THREE.Group();
  private milky = milkyWayMap();
  private dome = skyDome(this.milky);
  private stars = starPoints();
  readonly clouds = new Clouds();
  private glow = -1;
  private turn = new THREE.Matrix3();
  private near = new THREE.Vector3();
  private corner = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];

  constructor() {
    this.group.add(this.dome, this.stars, this.clouds.mesh);
    // (the group's place goes before that of its parts: after everything else that is opaque)
    this.group.renderOrder = 1;
    // the clouds put back the sky they hide, the light round the sun and the moon with it
    const clouds = this.clouds.mesh.material.uniforms, dome = this.dome.material.uniforms, stars = this.stars.material.uniforms;
    for (const name of ['uSunDir', 'uSunDisc', 'uMoonDir', 'uMoon', 'uEye', 'uSkyReach']) clouds[name] = dome[name];
    for (const name of ['uEye', 'uSkyReach']) stars[name] = dome[name];
  }

  /** A photo can reframe the sky without moving the clouds or advancing the light. */
  frame(unproject: THREE.Matrix4, rows: number) {
    const u = this.dome.material.uniforms;
    // a corner's ray, from the near plane to one further out: linear over the screen between them
    // (not from `eye`, which the map keeps on the near plane: too close for a direction)
    const [a, b, c] = this.corner;
    const ray = (out: THREE.Vector3, x: number, y: number) =>
      out.set(x, y, 0.5).applyMatrix4(unproject).sub(this.near.set(x, y, -1).applyMatrix4(unproject));
    ray(a, -1, -1); ray(b, 1, -1); ray(c, -1, 1);
    u.uRayX.value.subVectors(b, a).multiplyScalar(0.5);
    u.uRayY.value.subVectors(c, a).multiplyScalar(0.5);
    u.uRay.value.copy(a).add(u.uRayX.value).add(u.uRayY.value);
    this.stars.material.uniforms.uPixel.value = rows / 900;
  }

  update(view: SkyView, light: Lighting) {
    this.frame(view.unproject, view.rows);
    const [a, b, c] = this.corner;
    const u = this.dome.material.uniforms;
    u.uEye.value.copy(view.eye);
    u.uSkyReach.value = view.reach ?? NO_HAZE;
    u.uFogColor.value.copy(light.sky);
    const horizon = this.horizon.setRGB(light.sky.r ** 2.2, light.sky.g ** 2.2, light.sky.b ** 2.2);
    const h = light.sunPos.altitude * 180 / Math.PI;
    // the towns' light eases over: a tile of them arriving must not switch the stars off
    this.glow = this.glow < 0 ? view.glow : this.glow + (view.glow - this.glow) * 0.03;
    const moonlight = light.night * light.moonFraction * Math.max(0, Math.sin(light.moonPos.altitude));
    const glow = this.glow + 2.2 * moonlight;
    const wild = 1 - THREE.MathUtils.smoothstep(glow, 0.4, 8);
    const low = THREE.MathUtils.smoothstep(h, -6, 1) * (1 - light.day);
    skyUniforms.uSkyZenith.value.copy(horizon).multiplyScalar(0.6 - 0.28 * wild * light.night)
      .lerp(DUSK_ZENITH, 0.6 * low).lerp(DAY_ZENITH, light.day);

    const moonUp = THREE.MathUtils.smoothstep(light.moonPos.altitude, -0.02, 0.04);
    const sunUp = THREE.MathUtils.smoothstep(light.sunPos.altitude, -0.03, 0);
    // a low sun comes through more air: redder and weaker
    const red = THREE.MathUtils.clamp(1 - light.sunPos.altitude / 0.3, 0, 1) ** 2;
    u.uSunDir.value.copy(light.sunDir);
    u.uSunDisc.value.setRGB(1, 0.94 - 0.5 * red, 0.82 - 0.66 * red).multiplyScalar(SUN_LIGHT * (1 - 0.5 * red) * sunUp);
    const day = THREE.MathUtils.smoothstep(h, -9, 0);
    if (day > 0) {
      skyUniforms.uSkySun.value.set(light.sunDir.x, light.sunDir.y, light.sunDir.z, 7 - 2.5 * low);
      skyUniforms.uSkyGlow.value.setRGB(1, 0.86 - 0.4 * low, 0.66 - 0.5 * low).multiplyScalar((0.1 + 0.45 * low) * day);
    } else {
      // the moon's glow comes up as the sun's has gone (−9° … −13°), round a moon that is up
      skyUniforms.uSkySun.value.set(light.moonDir.x, light.moonDir.y, light.moonDir.z, 7);
      skyUniforms.uSkyGlow.value.setRGB(0.012, 0.02, 0.036)
        .multiplyScalar(light.moonFraction * light.night * (1 - THREE.MathUtils.smoothstep(h, -13, -9)) * moonUp);
    }

    u.uMoonDir.value.copy(light.moonDir);
    u.uMoonLit.value.copy(light.moonLit);
    u.uMoonPole.value.set(0, Math.sin(light.turn.lat), -Math.cos(light.turn.lat));
    u.uMoon.value.set(moonUp, light.night, light.night * light.moonFraction * moonUp);

    skyTurn(light.turn.sidereal, light.turn.lat, this.turn);
    const s = this.stars.material.uniforms;
    const dark = THREE.MathUtils.smoothstep(light.night, 0.15, 1);
    this.stars.visible = dark > 0;
    s.uTurn.value.copy(this.turn);
    s.uFaintest.value = faintestStar(glow);
    s.uNight.value = dark;
    s.uTime.value = view.seconds % 3600;
    s.uMoonDir.value.copy(light.moonDir);
    u.uGalactic.value.copy(GALACTIC).multiply(this.inverse.copy(this.turn).transpose());
    u.uMilkyLight.value = 0.15 * dark * (1 - THREE.MathUtils.smoothstep(glow, 0.3, 3.2));

    const forward = this.forward.copy(u.uRay.value).normalize();
    this.clouds.update({ renderer: view.renderer, at: view.at, eye: view.eye, cover: view.cover, shown: view.shown,
      forward, corner: Math.min(forward.dot(a.normalize()), forward.dot(b.normalize()), forward.dot(c.normalize())) }, light, performance.now(), view.real);
  }
  private inverse = new THREE.Matrix3();
  private horizon = new THREE.Color();
  private forward = new THREE.Vector3();

  dispose() {
    for (const object of [this.dome, this.stars]) { object.geometry.dispose(); object.material.dispose(); }
    this.milky.dispose();
    this.clouds.dispose();
  }
}
