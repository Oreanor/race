import * as THREE from 'three';
import { mercatorX, mercatorY } from '../mercator.ts';
import { cellHash, cloudCover, smoothNoise, type CloudCover } from '../cloudCover.ts';
import { cloudLife, cloudShape, heapShape, PUFFS, STROKES, wispShape } from './cloudShape.ts';
import { SKY_HALO, SKY_LIGHT, skyUniforms } from './shaders/skyLight.ts';
import type { Lighting } from './lighting.ts';

// The clouds: heaps low down and wisps high above them, each a drawing that slowly changes.
//
// Where they are is worked out from the place and the clock alone (a grid carried by the wind, a cloud
// or none in each cell, one life after another), so every player sees the same sky. What each looks like
// is painted into a picture of its own, a cell of one shared texture, by a shader that goes over its
// puffs and streaks (cloudShape.ts). They change so slowly that a picture lasts for seconds: a frame
// paints one at most, and the sky only shows the pictures. The picture keeps the distance to the
// outline, not the outline itself, so it stays sharp at any size.

type Layer = {
  id: number;
  /** grid step and height over the ground, metres */
  cell: number;
  height: number;
  /** wind, m/s: east, north */
  wind: [number, number];
  /** a life, seconds: the shortest and how much longer some are */
  life: [number, number];
  /** size across, metres */
  size: [number, number];
  /** they come up out of the haze, and melt again before they are overhead, at these distances, m */
  far: [number, number];
  near: [number, number];
  /** at most so many in the picture */
  most: number;
};
// (slower than real clouds: they should drift while you drive, not draw the eye)
const HEAPS: Layer = { id: 0, cell: 7000, height: 3900, wind: [8, 2.4], life: [1500, 900], size: [6500, 6500], far: [23000, 31000], near: [7200, 11500], most: 28 };
const WISPS: Layer = { id: 1, cell: 11500, height: 7600, wind: [12, 1], life: [2100, 1200], size: [9000, 6500], far: [28000, 46000], near: [3000, 7500], most: 12 };

const COLUMNS = 4, ROWS = 10, SLOT_W = 512, SLOT_H = 256;
const SLOTS = COLUMNS * ROWS;
/** how far from the outline the picture knows the distance (a drawing is 2 wide) */
const REACH = 0.06;
/** how wide the outline goes soft, in the drawing's units: heaps, and the wisps on top of that */
export const CLOUD_SOFT = new THREE.Vector2(0.022, 0.014);
/**
 * Over the sun and the moon a cloud lets through only its clear share to this power (heaps, wisps):
 * the sun is forty times as bright as white, and the fifth of it left behind a cloud's tail was
 * still a white disc. The sky round them is put back as it was, so the cloud looks the same against
 * it. Only there: elsewhere a near cloud's soft edge would put the sky over a cloud behind it.
 */
export const CLOUD_THROUGH = new THREE.Vector2(5, 1.6);
/** The share of cells that hold a cloud when there are the most of them: the sun and the blue still show between. */
const MOST: CloudCover = { low: 0.9, high: 0.78 };
/** a picture is good for this long on the clouds' clock, seconds: nothing in it has moved by a pixel */
const STALE = 4;
/** which clouds there are is worked out so often, ms; in between they only drift */
const LOOK_MS = 250;
/** pictures painted in a frame: new clouds (the first look round), and the old ones again */
const NEW_A_FRAME = 10;
const OLD_A_FRAME = 5;

/**
 * The clouds' clock goes with the real one, and by a small part with the sky's when that is turned
 * (T held, a time of day picked): then they run, but never faster than this, so nothing jumps.
 */
const SKY_SHARE = 1 / 60;
const FASTEST = 130;

export class CloudClock {
  private seconds = NaN;
  private rate = 1;
  private last = 0;

  /** `real` and `shown`: the moment now and the one the sky is lit for, ms; `frame`: any steady clock, ms. */
  tick(real: number, shown: number, frame: number) {
    const target = (real + (shown - real) * SKY_SHARE) / 1000;
    const dt = Math.min(0.1, Math.max(0, (frame - this.last) / 1000));
    this.last = frame;
    const behind = target - this.seconds;
    // the first look, or back after the tab slept
    if (!(Math.abs(behind) < 3000)) { this.rate = 1; return this.seconds = target; }
    if (Math.abs(behind) < 0.05 && Math.abs(this.rate) < 3) { this.rate = 1; return this.seconds = target; }
    // up to speed and down again softly
    const wanted = THREE.MathUtils.clamp(1 + behind * 2.2, -FASTEST, FASTEST);
    this.rate += (wanted - this.rate) * (1 - Math.exp(-dt * 7));
    return this.seconds += this.rate * dt;
  }
}

export type Cloud = {
  key: string;
  layer: Layer;
  seed: number;
  age: number;
  /** from the eye, metres (stretched with the map like everything in mercator): east, up, south */
  x: number; y: number; z: number;
  distance: number;
  /** half of its width, metres */
  half: number;
  /** 0 … 1: how much of it is there */
  strength: number;
  /** 0 … 1: how far it has melted for coming close (it is gone before it is overhead) */
  near: number;
};

/** The clouds of a layer round a place (mercator metres) at a moment of their clock. `density`: the share of cells that hold one. */
export function cloudsAround(layer: Layer, x: number, y: number, seconds: number, density: number): Cloud[] {
  const { cell, id, far, near } = layer;
  const ox = layer.wind[0] * seconds, oy = layer.wind[1] * seconds;
  const reach = far[1];
  const out: Cloud[] = [];
  const i0 = Math.floor((x - ox - reach) / cell), i1 = Math.floor((x - ox + reach) / cell);
  const j0 = Math.floor((y - oy - reach) / cell), j1 = Math.floor((y - oy + reach) / cell);
  for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
    // out of reach whatever its place in the cell
    if (Math.hypot((i + 0.5) * cell + ox - x, (j + 0.5) * cell + oy - y) > reach + cell * 0.6) continue;
    const own = (k: number) => cellHash(i, j, k, 31 + id);
    const turn = seconds / (layer.life[0] + layer.life[1] * own(0)) + own(1);
    const life = Math.floor(turn), age = turn - life;
    const seed = Math.floor(cellHash(i, j, life, 57 + id) * 2 ** 31);
    const roll = (k: number) => cellHash(seed, k, 0, 71);
    // (a cell whose number is close to the density has a faint cloud, not a sudden one)
    if (roll(0) > density * 1.65) continue;
    // they keep together: a bank here, an open stretch there, and in an hour or two it is otherwise
    const bank = THREE.MathUtils.clamp(0.5 + (smoothNoise(i / 3.4, j / 3.4, seconds / 9000, 90 + id) - 0.5) * 2, 0, 1);
    const here = density * THREE.MathUtils.lerp(0.35 + 1.3 * bank, 1, density * density);
    const there = THREE.MathUtils.smoothstep(here - roll(0), 0, 0.07);
    if (there <= 0) continue;
    // (the wisps keep their distance: crossed, they would show two winds)
    const loose = id ? 0.4 : 0.76;
    const dx = (i + 0.5 + loose * (roll(1) - 0.5)) * cell + ox - x, dy = (j + 0.5 + loose * (roll(2) - 0.5)) * cell + oy - y;
    const distance = Math.hypot(dx, dy);
    // Coming close it melts as at the end of its life, torn along the wind, and is all but gone before
    // it goes thin: a whole cloud fading there was a huge glass one
    const close = 1 - THREE.MathUtils.smoothstep(distance, near[0], near[1] + 0.8 * (near[1] - near[0]));
    const { grown, melted } = cloudLife(age, close);
    // few clouds are thin and small ones, many are thick and large; and no two alike
    const thick = THREE.MathUtils.clamp((id ? 0.16 : 0.7) + (id ? 0.2 : 0.45) * here + (id ? 0.3 : 0.45) * roll(5), 0, 1);
    const strength = there * thick * THREE.MathUtils.smoothstep(grown, 0, 0.55) * (1 - THREE.MathUtils.smoothstep(melted, 0.55, 1))
      * (1 - THREE.MathUtils.smoothstep(distance, far[0], far[1]));
    if (strength < 0.01) continue;
    out.push({ key: `${id}:${seed}`, layer, seed, age, x: dx, y: layer.height * (0.85 + 0.35 * roll(3)), z: -dy, distance,
      half: (layer.size[0] + layer.size[1] * roll(4)) / 2 * (0.82 + 0.4 * here), strength, near: close });
  }
  return out;
}

/** A cloud seen a moment later: the eye has moved by (−east, −north), the wind has blown. */
function drift(cloud: Cloud, east: number, north: number, seconds: number) {
  cloud.x += east + cloud.layer.wind[0] * seconds;
  cloud.z -= north + cloud.layer.wind[1] * seconds;
  cloud.distance = Math.hypot(cloud.x, cloud.z);
}

const PAINT = /* glsl */ `
  precision highp float;
  varying vec2 vAt;
  uniform vec4 uPuffs[${PUFFS}];
  uniform vec4 uEnds[${STROKES}];
  uniform vec4 uBlades[${STROKES}];
  uniform vec4 uBase;
  uniform vec2 uSeed;
  uniform float uWisp;
  float hash(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y) - 0.5;
  }
  // the distance to a blade: a bent line, widest at blade.z, sharp at both ends. w: how far along
  float strokeAt(vec2 p, vec4 ends, vec4 blade, out float s) {
    float length_ = max(ends.y - ends.x, 0.01);
    s = (p.x - ends.x) / length_;
    float c = clamp(s, 0.0, 1.0);
    float y = ends.z + ends.w * c + blade.x * c * (1.0 - c);
    float slope = (ends.w + blade.x * (1.0 - 2.0 * c)) / length_;
    float k = c < blade.z ? c / blade.z : (1.0 - c) / (1.0 - blade.z);
    float half_ = blade.y * (c < blade.z ? sin(k * 1.5708) : k * sqrt(k) * (1.6 - 0.6 * k));
    float d = (abs(p.y - y) - half_) / sqrt(1.0 + slope * slope) + 0.003;
    float beyond = max(s - 1.0, -s) * length_;
    return beyond > 0.0 ? length(vec2(beyond, max(d, 0.0))) + 0.003 : d;
  }
  float covered(float d) { return smoothstep(0.008, -0.01, d); }
  void main() {
    vec2 p = vAt;
    float melted = uBase.w;
    // a hand's unevenness, and as the cloud melts holes torn along the wind
    p += 0.011 * vec2(noise(p * 7.0 + uSeed), noise(p * 7.0 - uSeed.yx));
    float torn = noise(p * vec2(2.2, 15.0) + uSeed) + 0.5 * noise(p * vec2(5.0, 34.0) - uSeed);
    float d = 1.0, light = 0.0, rim = 0.0, body = 0.0, s;
    if (uWisp < 0.5) {
      float along = (p.x + 1.0) * 0.5;
      float base = uBase.x + uBase.y * along + uBase.z * 4.0 * along * (1.0 - along);
      float up = p.y - base;
      d = strokeAt(p, uEnds[0], uBlades[0], s);
      // the whole body: lilac below, cream toward the top and out along the tail
      light = 0.08 + 0.5 * smoothstep(0.0, 0.34, up) + 0.5 * smoothstep(0.1, 0.8, p.x);
      float whole = light;
      for (int i = 0; i < ${PUFFS}; i++) {
        vec4 puff = uPuffs[i];
        if (puff.z < 0.004) continue;
        vec2 n = (p - puff.xy) / puff.z;
        float l = length(n);
        float edge = (l - 1.0) * puff.z;
        // (melted together a little, so a head's foot leaves no corner in the base line)
        float head = max(edge, -up), k = max(0.03 - abs(d - head), 0.0) / 0.03;
        d = min(d, head) - k * k * 0.0075;
        float in_ = covered(edge);
        // A head hides all that is behind it, arcs and all: seen through one another they were
        // glass balls. It is lit from above, strongest on its crown, and its sides and foot go
        // over into the body, so its arc runs out before it meets the next one.
        float crown = dot(n, vec2(-0.3, 0.954)), solid = in_ * smoothstep(0.0, 0.3, puff.w);
        float own = whole + puff.w * (0.5 * smoothstep(0.2, 1.0, crown) - 0.16 * whole * smoothstep(-0.3, 0.35, crown) * (1.0 - smoothstep(0.35, 0.9, crown)));
        // and a little shade on what is behind it
        light *= 1.0 - 0.22 * puff.w * (1.0 - in_) * exp(-max(edge, 0.0) * 20.0) * smoothstep(0.0, 0.8, crown);
        light = mix(light, own, solid);
        rim = mix(rim, smoothstep(0.7, 1.0, l) * smoothstep(0.3, 0.95, crown) * puff.w, solid);
      }
      // it thins out behind and below, and stays full along the heads
      body = smoothstep(-1.0, -0.45, p.x) * mix(0.3, 1.0, smoothstep(-0.03, 0.15, up)) * mix(1.0, 0.72, smoothstep(0.3, 0.95, p.x));
      for (int i = 1; i < ${STROKES}; i++) {
        if (uBlades[i].y < 0.0008) continue;
        float e = strokeAt(p, uEnds[i], uBlades[i], s);
        float o = covered(e) * (1.0 - covered(d));
        body = mix(body, uBlades[i].w * smoothstep(-0.02, 0.35, s), o);
        light = mix(light, 0.62, o);
        d = min(d, e);
      }
    } else {
      float o = 0.0;
      for (int i = 0; i < ${STROKES}; i++) {
        float e = strokeAt(p, uEnds[i], uBlades[i], s);
        if (uBlades[i].w < 0.0) {
          d = max(d, -e);
          continue;
        }
        // thin where it starts, full toward the tip; its upper side brighter
        o = max(o, smoothstep(0.012, -0.012, e) * uBlades[i].w * smoothstep(-0.02, 0.55, s));
        rim = max(rim, covered(e) * smoothstep(-0.02, 0.0, e) * 0.6);
        d = min(d, e);
      }
      body = o;
      light = 0.72 + 0.28 * smoothstep(-0.1, 0.12, p.y);
    }
    d += torn * 0.01 + melted * (0.004 + 0.07 * max(0.0, torn + 0.2));
    body *= 1.0 - 0.55 * melted * smoothstep(-0.3, 0.3, torn);
    // (nothing may reach the picture's edge: it would be cut off there in a straight line)
    body *= smoothstep(1.0, 0.95, abs(vAt.x)) * smoothstep(0.5, 0.46, abs(vAt.y));
    gl_FragColor = vec4(0.5 - d / ${(REACH * 2).toFixed(3)}, light, rim, body);
  }
`;

/** Paints clouds into their cells of the shared texture. */
class CloudPainter {
  readonly target = new THREE.WebGLRenderTarget(COLUMNS * SLOT_W, ROWS * SLOT_H, { depthBuffer: false, generateMipmaps: false });
  private shape = cloudShape();
  private material = new THREE.ShaderMaterial({
    uniforms: {
      uPuffs: { value: this.shape.puffs }, uEnds: { value: this.shape.ends }, uBlades: { value: this.shape.blades }, uBase: { value: this.shape.base },
      uSeed: { value: new THREE.Vector2() }, uWisp: { value: 0 },
    },
    vertexShader: 'varying vec2 vAt; void main() { vAt = position.xy * vec2(1.0, 0.5); gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: PAINT,
    depthTest: false, depthWrite: false, blending: THREE.NoBlending, toneMapped: false,
  });
  private quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.material);
  private scene = new THREE.Scene();
  private camera = new THREE.Camera();

  constructor() { this.quad.frustumCulled = false; this.scene.add(this.quad); this.target.scissorTest = true; }

  paint(renderer: THREE.WebGLRenderer, clouds: { cloud: Cloud; slot: number }[], seconds: number) {
    if (!clouds.length) return;
    const bound = renderer.getRenderTarget(), autoClear = renderer.autoClear;
    renderer.autoClear = false;
    try {
      for (const { cloud, slot } of clouds) {
        const wisp = cloud.layer === WISPS;
        // (a clock of its own, short enough for the shapes' arithmetic)
        if (wisp) wispShape(this.shape, cloud.seed, seconds, cloud.age, cloud.near);
        else heapShape(this.shape, cloud.seed, seconds, cloud.age, cellHash(cloud.seed, 5, 0, 71), cloud.near);
        this.material.uniforms.uWisp.value = wisp ? 1 : 0;
        this.material.uniforms.uSeed.value.set(cloud.seed % 211, cloud.seed % 173);
        const x = slot % COLUMNS * SLOT_W, y = Math.floor(slot / COLUMNS) * SLOT_H;
        this.target.viewport.set(x, y, SLOT_W, SLOT_H);
        this.target.scissor.set(x, y, SLOT_W, SLOT_H);
        renderer.setRenderTarget(this.target);
        renderer.render(this.scene, this.camera);
      }
    } finally {
      renderer.autoClear = autoClear;
      renderer.setRenderTarget(bound);
    }
  }

  dispose() { this.target.dispose(); this.material.dispose(); this.quad.geometry.dispose(); }
}

function cloudCards(picture: THREE.Texture) {
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  for (const name of ['aMiddle', 'aAcross', 'aUp']) geometry.setAttribute(name, new THREE.InstancedBufferAttribute(new Float32Array(SLOTS * 3), 3).setUsage(THREE.DynamicDrawUsage));
  // slot's column and row, strength, 1 for a wisp
  geometry.setAttribute('aSlot', new THREE.InstancedBufferAttribute(new Float32Array(SLOTS * 4), 4).setUsage(THREE.DynamicDrawUsage));
  geometry.instanceCount = 0;
  const mesh = new THREE.Mesh(geometry, new THREE.ShaderMaterial({
    uniforms: {
      ...skyUniforms,
      uFogColor: { value: new THREE.Color() }, uEye: { value: new THREE.Vector3() }, uPicture: { value: picture }, uSoft: { value: CLOUD_SOFT }, uThrough: { value: CLOUD_THROUGH },
      // (the sky dome's own, set by SkyBodies)
      uSunDir: { value: new THREE.Vector3(0, 1, 0) }, uSunDisc: { value: new THREE.Color() }, uMoonDir: { value: new THREE.Vector3(0, 1, 0) }, uMoon: { value: new THREE.Vector3() },
      uLit: { value: new THREE.Color() }, uShade: { value: new THREE.Color() }, uRim: { value: new THREE.Color() },
      uBehind: { value: new THREE.Color() }, uLightDir: { value: new THREE.Vector3(0, 1, 0) }, uDark: { value: 0 },
    },
    vertexShader: /* glsl */ `
      attribute vec3 aMiddle;
      attribute vec3 aAcross;
      attribute vec3 aUp;
      attribute vec4 aSlot;
      uniform vec3 uEye;
      varying vec3 vRay;
      varying vec2 vUv;
      varying vec2 vKind;
      void main() {
        vRay = aMiddle + position.x * aAcross + position.y * aUp;
        vUv = (aSlot.xy + position.xy * 0.498 + 0.5) / vec2(${COLUMNS}.0, ${ROWS}.0);
        vKind = aSlot.zw;
        gl_Position = projectionMatrix * viewMatrix * vec4(uEye + vRay * 0.1, 1.0);
        // behind everything, and never cut by the far plane
        gl_Position.z = 0.0;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vRay;
      varying vec2 vUv;
      varying vec2 vKind;
      uniform sampler2D uPicture;
      uniform vec2 uSoft;
      uniform vec2 uThrough;
      uniform vec3 uFogColor;
      uniform vec3 uLit;
      uniform vec3 uShade;
      uniform vec3 uRim;
      uniform vec3 uBehind;   // the sun's (moon's) light coming through from behind
      uniform vec3 uLightDir;
      uniform float uDark;    // the night: the underside goes into the sky's own colour
      ${SKY_LIGHT}
      ${SKY_HALO}
      void main() {
        vec4 c = texture2D(uPicture, vUv);
        float d = (0.5 - c.r) * ${(REACH * 2).toFixed(3)};
        float soft = max(fwidth(d), uSoft.x + vKind.y * uSoft.y);
        vec3 ray = normalize(vRay);
        float a = smoothstep(0.5, -0.5, d / soft) * c.a * vKind.x
          // into the haze; the wisps sooner, or they would cross the heaps that stand there
          * smoothstep(0.02 + 0.13 * vKind.y, 0.13 + 0.25 * vKind.y, ray.y);
        // (the heaps are solid: no stars through them)
        a = mix(1.0 - (1.0 - a) * sqrt(1.0 - a), a, vKind.y);
        if (a < 0.003) discard;
        float toward = max(dot(ray, uLightDir), 0.0);
        toward *= toward; toward *= toward;
        // the edge shines where the light is behind it
        float thin = c.b * 0.7 + smoothstep(-0.03, 0.0, d) * 0.5;
        vec3 behind = skyLight(ray);
        vec3 color = mix(uShade, uLit, c.g) + uRim * c.b + uBehind * (toward * thin + toward * toward * toward * 0.35);
        // by night only the moon lights them, from above: their lower edge (the outline, not where
        // one head stands before another) goes into the sky behind
        color = mix(color, behind, uDark * smoothstep(-0.06, 0.0, d) * (1.0 - smoothstep(0.3, 0.75, c.g)));
        // the far ones stand in the same haze as the houses
        color = mix(behind, color, 0.45 + 0.55 * smoothstep(0.05, 0.3, ray.y));
        // the bright things behind it go under sooner than the sky they stand in
        float through = pow(1.0 - a, mix(1.0, mix(uThrough.x, uThrough.y, vKind.y), nearDisc(ray)));
        vec3 sky = behind + skyHalo(ray);
        gl_FragColor = vec4(linearToOutputTexel(vec4(color, 1.0)).rgb * a + linearToOutputTexel(vec4(sky, 1.0)).rgb * (1.0 - a - through), 1.0 - through);
      }
    `,
    // (not `transparent`, as the stars: those are drawn after the land)
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
    depthWrite: false, depthTest: false, side: THREE.DoubleSide,
  }));
  mesh.frustumCulled = false;
  mesh.renderOrder = -18;
  mesh.visible = false;
  return mesh;
}

export type CloudView = {
  renderer: THREE.WebGLRenderer;
  at: readonly [lng: number, lat: number];
  eye: THREE.Vector3;
  /** the middle of the picture, and the cosine of the angle from it to a corner */
  forward: THREE.Vector3;
  corner: number;
  /** 0 … 1 of a layer set by hand; what is left out goes by chance */
  cover?: Partial<CloudCover>;
  /** the moment the sky is lit for, ms */
  shown: number;
};

type Held = { slot: number; painted: number; used: number; near: number };

export class Clouds {
  private painter = new CloudPainter();
  readonly mesh = cloudCards(this.painter.target.texture);
  private clock = new CloudClock();
  private held = new Map<string, Held>();
  private free = Array.from({ length: SLOTS }, (_, i) => SLOTS - 1 - i);
  /** the share of cells that hold a cloud, as shown now */
  density: CloudCover | null = null;
  private frame = 0;
  /** the clouds round the place, as last worked out and moved on since */
  private look = { at: -Infinity, seconds: 0, x: 0, y: 0, wisps: [] as Cloud[], heaps: [] as Cloud[] };
  private last = 0;
  private a = new THREE.Vector3();
  private b = new THREE.Vector3();
  private c = new THREE.Vector3();
  private d = new THREE.Vector3();
  private e = new THREE.Vector3();

  /** one layer alone (the stand) */
  only: 'high' | 'low' | null = null;

  /** 0 … 1: how much of the sun the heaps may take from the ground (their shadows: uClouds) */
  get shade() {
    const low = this.density?.low ?? 0;
    return THREE.MathUtils.smoothstep(low, 0, 0.1) * (0.3 + 0.7 * THREE.MathUtils.smoothstep(low, 0.1, 0.6));
  }

  update(view: CloudView, light: Lighting, now = performance.now(), real = Date.now()) {
    this.frame++;
    const dt = Math.min(0.2, (now - this.last) / 1000);
    this.last = now;
    const seconds = this.clock.tick(real, view.shown, now);
    const x = mercatorX(view.at[0]), y = mercatorY(view.at[1]);
    const cover = cloudCover(x, y, seconds);
    const wanted = { low: (view.cover?.low ?? cover.low) * MOST.low, high: (view.cover?.high ?? cover.high) * MOST.high };
    // another sky (a jump across the world) comes over in some ten seconds, it does not switch
    if (!this.density || this.frame === 1) this.density = wanted;
    else {
      const ease = 1 - Math.exp(-dt / 5);
      this.density.low += (wanted.low - this.density.low) * ease;
      this.density.high += (wanted.high - this.density.high) * ease;
    }
    const look = this.look;
    if (now - look.at > LOOK_MS || Math.abs(seconds - look.seconds) > 1 || Math.hypot(x - look.x, y - look.y) > 400) {
      look.wisps = cloudsAround(WISPS, x, y, seconds, this.only === 'low' ? 0 : this.density.high);
      look.heaps = cloudsAround(HEAPS, x, y, seconds, this.only === 'high' ? 0 : this.density.low);
      look.at = now;
    } else {
      for (const cloud of look.wisps) drift(cloud, look.x - x, look.y - y, seconds - look.seconds);
      for (const cloud of look.heaps) drift(cloud, look.x - x, look.y - y, seconds - look.seconds);
    }
    look.x = x; look.y = y; look.seconds = seconds;
    const shown = [...this.inView(look.wisps, WISPS.most, view), ...this.inView(look.heaps, HEAPS.most, view)];
    this.paint(view.renderer, shown, seconds);
    this.place(shown);
    this.mesh.material.uniforms.uEye.value.copy(view.eye);
    this.colour(light);
  }

  private inView(clouds: Cloud[], most: number, view: CloudView) {
    const half = Math.acos(THREE.MathUtils.clamp(view.corner, -1, 1));
    return clouds
      .filter(cloud => {
        const far = Math.hypot(cloud.distance, cloud.y);
        const angle = Math.acos(THREE.MathUtils.clamp((cloud.x * view.forward.x + cloud.y * view.forward.y + cloud.z * view.forward.z) / far, -1, 1));
        return angle < half + Math.atan(cloud.half * 1.12 / far) + 0.1;
      })
      .sort((p, q) => p.distance - q.distance)
      .slice(0, most)
      // the far ones first: the near ones over them
      .reverse();
  }

  private paint(renderer: THREE.WebGLRenderer, shown: Cloud[], seconds: number) {
    const fresh: { cloud: Cloud; slot: number }[] = [], stale: { cloud: Cloud; held: Held }[] = [];
    for (const cloud of shown) { const held = this.held.get(cloud.key); if (held) held.used = this.frame; }
    for (const cloud of shown) {
      const held = this.held.get(cloud.key);
      // (melting as one flies at it: painted anew in small steps)
      if (held) { if (Math.abs(seconds - held.painted) > STALE || Math.abs(cloud.near - held.near) > 0.02) stale.push({ cloud, held }); continue; }
      if (fresh.length >= NEW_A_FRAME) continue;
      const slot = this.free.pop() ?? this.reclaim();
      if (slot == null) continue;
      this.held.set(cloud.key, { slot, painted: seconds, used: this.frame, near: cloud.near });
      fresh.push({ cloud, slot });
    }
    // the longest waiting first; one is enough unless the clock is running
    stale.sort((p, q) => Math.abs(seconds - q.held.painted) - Math.abs(seconds - p.held.painted));
    const waited = stale.length ? Math.abs(seconds - stale[0].held.painted) : 0;
    stale.length = Math.min(stale.length, waited > STALE * 3 ? OLD_A_FRAME : 1);
    for (const { cloud, held } of stale) { held.painted = seconds; held.near = cloud.near; fresh.push({ cloud, slot: held.slot }); }
    this.painter.paint(renderer, fresh, seconds);
  }

  /** The picture longest out of sight. */
  private reclaim() {
    let oldest: string | null = null, used = this.frame;
    for (const [key, held] of this.held) if (held.used < used) { used = held.used; oldest = key; }
    if (oldest == null) return null;
    const { slot } = this.held.get(oldest)!;
    this.held.delete(oldest);
    return slot;
  }

  private place(shown: Cloud[]) {
    const { aMiddle, aAcross, aUp, aSlot } = this.mesh.geometry.attributes as Record<string, THREE.InstancedBufferAttribute>;
    let n = 0;
    for (const cloud of shown) {
      const held = this.held.get(cloud.key);
      if (!held) continue;
      const middle = this.a.set(cloud.x, cloud.y, cloud.z), across = this.b, up = this.c;
      const turned = cellHash(cloud.seed, 6, 0, 71);
      if (cloud.layer === WISPS) {
        // Drawn out along the one wind up there, so neighbours are parallel. Truly flat in their layer
        // they stood on end like claws when one looks down the wind: here they lie level, and lean only
        // a little the way the wind runs across the picture.
        const far = Math.hypot(cloud.distance, cloud.y), sky = cloud.y / far;
        const [east, north] = cloud.layer.wind, speed = Math.hypot(east, north);
        const side = (east * -cloud.z - north * cloud.x) / (cloud.distance * speed), away = (east * cloud.x - north * cloud.z) / (cloud.distance * speed);
        const lean = -0.2 * side * away * sky + (turned - 0.5) * 0.04;
        const level = this.d.set(-cloud.z, 0, cloud.x).divideScalar(cloud.distance);
        const over = this.e.crossVectors(level, middle).normalize();
        if (over.y < 0) over.negate();
        across.copy(level).multiplyScalar(Math.cos(lean)).addScaledVector(over, Math.sin(lean)).multiplyScalar(cloud.half);
        // (thinner toward the horizon, as a flat thing is)
        up.copy(over).multiplyScalar(Math.cos(lean)).addScaledVector(level, -Math.sin(lean)).multiplyScalar(cloud.half * (0.12 + 0.34 * sky));
      } else {
        // upright, facing us
        across.set(-cloud.z, 0, cloud.x).multiplyScalar(cloud.half / cloud.distance);
        up.crossVectors(across, middle).normalize().multiplyScalar(cloud.half * 0.5);
        if (up.y < 0) up.negate();
        if (turned < 0.5) across.negate();
      }
      aMiddle.setXYZ(n, middle.x, middle.y, middle.z);
      aAcross.setXYZ(n, across.x, across.y, across.z);
      aUp.setXYZ(n, up.x, up.y, up.z);
      aSlot.setXYZW(n, held.slot % COLUMNS, Math.floor(held.slot / COLUMNS), cloud.strength, cloud.layer === WISPS ? 1 : 0);
      n++;
    }
    this.mesh.geometry.instanceCount = n;
    this.mesh.visible = n > 0;
    for (const attribute of [aMiddle, aAcross, aUp, aSlot]) { attribute.clearUpdateRanges(); attribute.addUpdateRange(0, n * attribute.itemSize); attribute.needsUpdate = true; }
  }

  private horizon = new THREE.Color();
  private grey = new THREE.Color();
  /** Lit by the hour: cream and lilac by day, rose and violet with a low sun, slate with a bright edge under the moon. */
  private colour(light: Lighting) {
    const u = this.mesh.material.uniforms;
    u.uFogColor.value.copy(light.sky);
    const horizon = this.horizon.setRGB(light.sky.r ** 2.2, light.sky.g ** 2.2, light.sky.b ** 2.2);
    const { sunAbove: sun, ambient, night } = light;
    const dayLit = 1 - night;
    u.uLit.value.setRGB(sun.r * 0.62 + ambient.r * 0.42, sun.g * 0.6 + ambient.g * 0.42, sun.b * 0.56 + ambient.b * 0.42).multiplyScalar(dayLit)
      .add(this.grey.setRGB(0.07, 0.1, 0.15).multiplyScalar(night * (0.5 + 0.5 * light.moonFraction)));
    u.uShade.value.copy(horizon).lerp(skyUniforms.uSkyZenith.value, 0.22).multiplyScalar(0.97 * dayLit + 1.1 * night)
      .add(this.grey.setRGB(0.075, 0.02, 0.045).multiplyScalar(light.day));
    u.uDark.value = night;
    u.uRim.value.setRGB(0.1, 0.09, 0.07).multiplyScalar(dayLit).add(this.grey.setRGB(0.07, 0.11, 0.17).multiplyScalar(night * (0.35 + 0.65 * light.moonFraction)));
    // the light through them from behind: the sun's, gone by −6° (its warm tint with it), then the
    // moon's, coming up from −7° as the night deepens; they hand over where both are nothing
    const h = light.sunPos.altitude * 180 / Math.PI;
    const down = h < -6.5;
    u.uLightDir.value.copy(down ? light.moonDir : light.sunDir);
    if (down) {
      const moonUp = THREE.MathUtils.smoothstep(light.moonPos.altitude, -0.02, 0.04);
      u.uBehind.value.setRGB(0.16, 0.23, 0.33).multiplyScalar((1 - THREE.MathUtils.smoothstep(h, -11, -7)) * moonUp * light.moonFraction);
    } else u.uBehind.value.copy(sun).multiplyScalar(0.55 * (h < -4 ? 0 : 1)).add(this.grey.setRGB(0.5, 0.2, 0.1).multiplyScalar(light.warm * 0.5));
  }

  /** The GPU was reset: the pictures are gone. */
  forget() {
    for (const { slot } of this.held.values()) this.free.push(slot);
    this.held.clear();
  }

  dispose() { this.painter.dispose(); this.mesh.geometry.dispose(); this.mesh.material.dispose(); }
}
