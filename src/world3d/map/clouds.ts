import * as THREE from 'three';
import { mercatorX, mercatorY } from '../mercator.ts';
import { cellHash, cloudCover, smoothNoise, type CloudCover } from '../cloudCover.ts';
import { BESIDE, cloudLife, cloudShape, CORE, FOOT, heapShape, PUFFS, STROKES, wispShape } from './cloudShape.ts';
import { SKY_HALO, SKY_LIGHT, SKY_PLACE, skyUniforms } from './shaders/skyLight.ts';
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
export const CLOUD_SOFT = new THREE.Vector2(0.045, -0.009);
/** and half of how wide a heap's three layers go over into one another */
const LAYER_SOFT = 0.024;
/**
 * Over the sun and the moon a cloud lets through only its clear share to this power (heaps, wisps):
 * the sun is forty times as bright as white, and the fifth of it left behind a cloud's tail was
 * still a white disc. The sky round them is put back as it was, so the cloud looks the same against
 * it. Only there: elsewhere a near cloud's soft edge would put the sky over a cloud behind it.
 */
export const CLOUD_THROUGH = new THREE.Vector2(5, 1.6);
/** The share of cells that hold a cloud when there are the most of them: the sun and the blue still show between. */
const MOST: CloudCover = { low: 0.9, high: 0.78 };
/** A card is bent along its length in so many pieces (ten still showed their corners on a wide wisp). */
const BENDS = 24;
/**
 * The wisps all lie along one flow over the dome: ovals round the zenith, drawn out along the wind.
 * Overhead they run with the wind and lower down they lie level, and since such ovals never meet, no
 * two wisps can cross at an angle. (Straight cards did: 60° apart round the horizon, each level at its
 * own middle, they stood at 45° to one another in the picture.) How far the ovals' foci are from the
 * zenith, in the layer's heights: near enough that a wisp has melted before it would turn round one.
 */
const FLOW_FOCUS = 0.6;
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
  uniform float uBlur;    // how far one layer goes over into the next
  uniform vec4 uShare;    // how high the blue and the shade come, of the height of the white; z: 1 for a shade that runs out into the sky; w: 1 for a cloud all in the sun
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
  // the distance to a blade: a bent line, widest at blade.z, sharp at both ends. s: how far along
  // it, over: how high over its middle line, breadth: half of it there
  float strokeAt(vec2 p, vec4 ends, vec4 blade, out float s, out float over, out float breadth) {
    float length_ = max(ends.y - ends.x, 0.01);
    s = (p.x - ends.x) / length_;
    float c = clamp(s, 0.0, 1.0);
    float y = ends.z + ends.w * c + blade.x * c * (1.0 - c);
    float slope = (ends.w + blade.x * (1.0 - 2.0 * c)) / length_;
    float k = c < blade.z ? c / blade.z : (1.0 - c) / (1.0 - blade.z);
    // (level where it is widest on both sides: it must not show a corner there)
    breadth = blade.y * (c < blade.z ? sin(k * 1.5708) : k * k * (3.0 - 2.0 * k));
    over = p.y - y;
    float d = (abs(over) - breadth) / sqrt(1.0 + slope * slope) + 0.003;
    float beyond = max(s - 1.0, -s) * length_;
    return beyond > 0.0 ? length(vec2(beyond, max(d, 0.0))) + 0.003 : d;
  }
  // two shapes run into one, with no corner where they meet
  float melt(float a, float b, float wide) {
    float k = max(wide - abs(a - b), 0.0) / wide;
    return min(a, b) - k * k * wide * 0.25;
  }
  void main() {
    vec2 p = vAt;
    float melted = uBase.w;
    // most of a heap's picture is empty: over its highest head (cloudShape.ts: under four of the
    // body's half widths) and under its foot there is nothing to work out
    if (uWisp < 0.5) {
      float along = (p.x + 1.0) * 0.5, up = p.y - uBase.x - uBase.y * along - uBase.z * 4.0 * along * (1.0 - along);
      if (up > uBlades[0].y * 4.0 + 0.12 || up < -0.15) { gl_FragColor = vec4(0.0); return; }
    }
    // a hand's unevenness, and as the cloud melts holes torn along the wind
    p += 0.011 * vec2(noise(p * 7.0 + uSeed), noise(p * 7.0 - uSeed.yx));
    // (a wisp's blades share one sway; and the heaps are torn in rounder pieces: combed as fine as the
    // wisps, a head was left with a square notch)
    p.y -= uWisp * uBase.y * sin(p.x * 2.6 + uBase.z);
    float torn = noise(p * mix(vec2(3.0, 8.0), vec2(1.7, 22.0), uWisp) + uSeed) + 0.5 * noise(p * mix(vec2(6.0, 17.0), vec2(3.6, 52.0), uWisp) - uSeed);
    float d = 1.0, light = 0.0, rim = 0.0, body = 0.0, s, over, breadth;
    if (uWisp < 0.5) {
      // no head is a true circle, and the flat underside hardly wavers
      p += vec2(0.04, 0.03) * vec2(noise(p * 3.4 - uSeed), noise(p * 3.4 + uSeed.yx));
      float along = (p.x + 1.0) * 0.5;
      float base = uBase.x + uBase.y * along + uBase.z * 4.0 * along * (1.0 - along);
      // (drawn out in tongues along the wind)
      float up = mix(vAt.y, p.y, 0.5) - base + 0.03 * noise(vec2(p.x * 4.3, uSeed.x)) + 0.014 * noise(vec2(p.x * 12.0, uSeed.y));
      float tail = strokeAt(p, uEnds[0], uBlades[0], s, over, breadth);
      // Painted in three flat layers, as a picture book has it: the white is the whole cloud, on it lies
      // the blue and on that the shade (uShare: how high each comes), in the sky's own colour (the card's
      // shader). Each is the same outline let down toward the foot, so what is left of the one under it
      // is a curly rim along the top, never broken. No head is drawn by itself: lit one by one they
      // were a heap of balls.
      float middle = 0.5 * (uEnds[0].x + uEnds[0].y) - 0.05, blue = 1.0, shade = 1.0, foot = 1.0;
      float inBlue = middle + (p.x - middle) / 0.965, inShade = middle + (p.x - middle) / 0.92;
      for (int i = 0; i < ${PUFFS}; i++) {
        vec4 puff = uPuffs[i];
        if (puff.z < 0.004) continue;
        if (i < ${CORE}) {
          // the large heads run into one another
          d = melt(d, length(p - puff.xy) - puff.z, 0.03);
          blue = melt(blue, length(vec2(inBlue - puff.x, up / uShare.x - puff.w)) - puff.z, 0.02);
          shade = melt(shade, length(vec2(inShade - puff.x, up / uShare.y - puff.w)) - puff.z, 0.02);
        } else if (i >= ${PUFFS - FOOT}) {
          // the wide arcs along the underside
          foot = melt(foot, length(p - puff.xy) - puff.z, 0.012);
        } else {
          // the curls keep a fold between, and stay round in every layer; no two rims alike
          // (min: one with its middle under the foot is let down no further, or it came up over the rim)
          float own = fract(float(i) * 0.618 + uSeed.x * 0.37) - 0.5;
          float top = puff.w + puff.z, first = puff.z * (0.88 + 0.16 * own), second = puff.z * (0.84 - 0.3 * own);
          // (those beside the pile are half as high below as above: cut by the foot they had sharp corners)
          bool beside = i < ${CORE + BESIDE} || i >= ${PUFFS - FOOT - BESIDE};
          d = melt(d, length((p - puff.xy) * vec2(1.0, beside && p.y < puff.y ? 2.0 : 1.0)) - puff.z, 0.01);
          blue = melt(blue, length(vec2(p.x - mix(middle, puff.x, 0.965) - 0.02 * own, up - min(puff.w, uShare.x * top + 0.12 * puff.z - first))) - first, 0.006);
          shade = melt(shade, length(vec2(p.x - mix(middle, puff.x, 0.92) + 0.03 * own, up - min(puff.w, uShare.y * top + 0.12 * puff.z - second))) - second, 0.006);
        }
      }
      // (the body between them, and a tail: white above, shade below; not at a pile's sides, where the
      // white goes down to the foot)
      float drawn = uEnds[1].x, side = max(0.03 - s, s - 0.97 - drawn);
      float inside = smoothstep(0.12, 0.3, s) * smoothstep(0.9, 0.6, s);
      blue = min(blue, max(side + 0.01, over - breadth * (mix(0.4, 0.75, inside) - 2.6 * (0.77 - uShare.x))));
      shade = min(shade, max(side + 0.02, over - breadth * (mix(-0.1, 0.3, inside) - 2.6 * (0.46 - uShare.y))));
      // (and all that hangs under the foot is shade, from a little over it, or between two puffs the white
      // came down in slits; at the outer sides of the last puffs only from the foot)
      shade = melt(shade, up - 0.025 + 0.5 * max(0.0, max(uEnds[1].y + 0.07 - p.x, p.x + 0.07 - uEnds[1].z)), 0.03);
      float tailed = drawn * smoothstep(0.6, 0.85, s);
      // the pile is cut level, and under it lies a low wave of wide arcs (of their circles only that much:
      // a low cloud they would cover to its top; and none under a tail). Where
      // there is a tail it goes over into that, or the last head stood on a step
      d = melt(-melt(-d, mix(up, over, tailed), 0.02), max(tail, -up - 0.15 * drawn), 0.02);
      d = melt(d, max(foot + 0.1 * tailed, up - min(0.05, 0.35 * min(p.x - uEnds[1].y, uEnds[1].z - p.x))), 0.02);
      // (one all in the sun is lighter by a layer: what was the blue is its shade, and between that and
      // the white lies a tone of its own)
      float sunny = uShare.w;
      light = mix(1.0, mix(0.53, 0.76, sunny), smoothstep(uBlur, -uBlur, blue));
      // (of the shade, 0.1; with some it goes down into the sky's very colour, 0, and the foot has no edge)
      light = mix(light, mix(0.1 - 0.1 * uShare.z * smoothstep(uBlades[0].y * 2.6 * uShare.y, 0.0, up), 0.52, sunny), smoothstep(uBlur, -uBlur, shade));
      // a pale cloud is of one tone nearly
      light = mix(0.62, light, uBlades[0].w);
      // the bright edge is one, along the top of the white
      rim = uBlades[0].w * smoothstep(-0.035, -0.004, d) * smoothstep(0.0, 0.02, blue) * smoothstep(-0.015, 0.015, up);
      // (solid to the foot: nothing behind it may be seen through)
      body = 1.0;
    } else {
      for (int i = 0; i < ${STROKES}; i++) {
        float e = strokeAt(p, uEnds[i], uBlades[i], s, over, breadth), across = over / max(breadth, 0.004);
        // (a gap is a thin place, not a slit with edges)
        if (uBlades[i].w < 0.0) {
          body *= smoothstep(-0.016, 0.02, e);
          continue;
        }
        // one stroke of a soft brush: thin where it starts, full toward the tip, clear along its
        // upper side and run out below. An even filling made it a strip of paper
        float o = smoothstep(0.014, -0.014, e) * uBlades[i].w * smoothstep(-0.02, 0.6, s) * smoothstep(-1.15, 0.55, across);
        body = max(body, o);
        rim = max(rim, o * smoothstep(-0.2, 0.8, across) * 0.5);
        d = min(d, e);
      }
      // (combed into fibres)
      body *= 0.82 + 0.5 * torn;
      light = 0.82 + 0.18 * smoothstep(-0.1, 0.12, p.y);
    }
    d += torn * 0.01 + melted * (0.004 + 0.07 * max(0.0, torn + 0.2));
    body *= 1.0 - 0.55 * melted * smoothstep(-0.3, 0.3, torn);
    // (nothing may reach the picture's edge: it would be cut off there in a straight line)
    body *= smoothstep(1.0, 0.95, abs(vAt.x)) * smoothstep(0.5, 0.46, abs(vAt.y));
    gl_FragColor = vec4(0.5 - d / ${(REACH * 2).toFixed(3)}, light, rim, body);
  }
`;

/** Paints clouds into their cells of the shared texture. */
/** How high the light stands over the clouds, 0 (at the horizon) … 1: the sun, and by night the moon. */
function lightHeight(light: Lighting) {
  const degrees = 180 / Math.PI, sun = light.sunPos.altitude * degrees, moon = light.moonPos.altitude * degrees;
  // (handed over slowly: every cloud is painted at its own moment, and none may jump)
  return THREE.MathUtils.lerp(THREE.MathUtils.smoothstep(sun, 0, 45), 0.4 + 0.6 * THREE.MathUtils.smoothstep(moon, 0, 45), THREE.MathUtils.smoothstep(-sun, 3, 14));
}

/** About every third heap by day is all in the sun (1), and some are halfway to it. */
const inSun = (cloud: Cloud) => cloud.layer === WISPS ? 0 : THREE.MathUtils.smoothstep(cellHash(cloud.seed, 10, 0, 71), 0.5, 0.8);

class CloudPainter {
  readonly target = new THREE.WebGLRenderTarget(COLUMNS * SLOT_W, ROWS * SLOT_H, { depthBuffer: false, generateMipmaps: false });
  private shape = cloudShape();
  private material = new THREE.ShaderMaterial({
    uniforms: {
      uPuffs: { value: this.shape.puffs }, uEnds: { value: this.shape.ends }, uBlades: { value: this.shape.blades }, uBase: { value: this.shape.base },
      uSeed: { value: new THREE.Vector2() }, uWisp: { value: 0 }, uShare: { value: new THREE.Vector4() }, uBlur: { value: LAYER_SOFT },
    },
    vertexShader: 'varying vec2 vAt; void main() { vAt = position.xy * vec2(1.0, 0.5); gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: PAINT,
    depthTest: false, depthWrite: false, blending: THREE.NoBlending, toneMapped: false,
  });
  private quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.material);
  private scene = new THREE.Scene();
  private camera = new THREE.Camera();

  constructor() { this.quad.frustumCulled = false; this.scene.add(this.quad); this.target.scissorTest = true; }

  /** `high` 0 … 1: how high the light stands (lightHeight); `sun` 0 … 1: how brightly the sun shines on them */
  paint(renderer: THREE.WebGLRenderer, clouds: { cloud: Cloud; slot: number }[], seconds: number, high: number, sun: number) {
    if (!clouds.length) return;
    const bound = renderer.getRenderTarget(), autoClear = renderer.autoClear;
    renderer.autoClear = false;
    try {
      for (const { cloud, slot } of clouds) {
        const wisp = cloud.layer === WISPS;
        // (a clock of its own, short enough for the shapes' arithmetic)
        if (wisp) wispShape(this.shape, cloud.seed, seconds, cloud.age, cloud.near);
        else heapShape(this.shape, cloud.seed, seconds, cloud.age, cellHash(cloud.seed, 5, 0, 71), cloud.near, cloud.strength);
        this.material.uniforms.uWisp.value = wisp ? 1 : 0;
        // From above only the top is lit, and half of the cloud is shade; a low sun comes in from the
        // side and under it: more white and blue, less shade. And no two clouds quite alike
        this.material.uniforms.uShare.value.set(0.67 + 0.1 * high + 0.06 * (cellHash(cloud.seed, 7, 0, 71) - 0.5), 0.26 + 0.2 * high + 0.1 * (cellHash(cloud.seed, 8, 0, 71) - 0.5),
          // (and with some the shade has no foot)
          THREE.MathUtils.smoothstep(cellHash(cloud.seed, 9, 0, 71), 0.5, 0.65),
          sun * inSun(cloud));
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
  const strip = new THREE.PlaneGeometry(2, 2, BENDS, 1);
  geometry.setAttribute('position', strip.attributes.position);
  geometry.setIndex(strip.index);
  for (const name of ['aMiddle', 'aAcross', 'aUp']) geometry.setAttribute(name, new THREE.InstancedBufferAttribute(new Float32Array(SLOTS * 3), 3).setUsage(THREE.DynamicDrawUsage));
  // slot's column and row, strength, 1 for a wisp (its aAcross.x: half its length, aUp.x: half its breadth)
  geometry.setAttribute('aSun', new THREE.InstancedBufferAttribute(new Float32Array(SLOTS), 1).setUsage(THREE.DynamicDrawUsage));
  geometry.setAttribute('aSlot', new THREE.InstancedBufferAttribute(new Float32Array(SLOTS * 4), 4).setUsage(THREE.DynamicDrawUsage));
  geometry.instanceCount = 0;
  const mesh = new THREE.Mesh(geometry, new THREE.ShaderMaterial({
    uniforms: {
      ...skyUniforms,
      uWind: { value: new THREE.Vector2(...WISPS.wind).normalize() },
      uFogColor: { value: new THREE.Color() }, uPicture: { value: picture }, uSoft: { value: CLOUD_SOFT }, uThrough: { value: CLOUD_THROUGH },
      // (the sky dome's own, set by SkyBodies)
      uEye: { value: new THREE.Vector3() }, uSkyReach: { value: 1e9 },
      uSunDir: { value: new THREE.Vector3(0, 1, 0) }, uSunDisc: { value: new THREE.Color() }, uMoonDir: { value: new THREE.Vector3(0, 1, 0) }, uMoon: { value: new THREE.Vector3() },
      uLit: { value: new THREE.Color() }, uRim: { value: new THREE.Color() }, uTint: { value: 0.1 },
      uBehind: { value: new THREE.Color() }, uLightDir: { value: new THREE.Vector3(0, 1, 0) },
    },
    vertexShader: /* glsl */ `
      attribute vec3 aMiddle;
      attribute vec3 aAcross;
      attribute vec3 aUp;
      attribute vec4 aSlot;
      attribute float aSun;   // 1: all in the sun
      ${SKY_PLACE}
      uniform vec2 uWind;     // the way the wisps' wind blows: east, north
      varying vec3 vRay;
      varying vec2 vUv;
      varying vec3 vKind;
      // a point of a wisp: along the oval of the flow that goes through its middle (FLOW_FOCUS)
      vec3 onFlow(vec2 at) {
        vec2 plan = vec2(aMiddle.x * uWind.x - aMiddle.z * uWind.y, -aMiddle.x * uWind.y - aMiddle.z * uWind.x);
        float focus = aMiddle.y * ${FLOW_FOCUS.toFixed(3)};
        float a = 0.5 * (length(plan - vec2(focus, 0.0)) + length(plan + vec2(focus, 0.0)));
        vec2 axes = vec2(a, sqrt(max(a * a - focus * focus, 1.0)));
        float turn = atan(plan.y / axes.y, plan.x / axes.x);
        // (minus: from left to right for the eye)
        turn -= at.x * aAcross.x / length(axes * vec2(sin(turn), cos(turn)));
        vec2 to = axes * vec2(cos(turn), sin(turn)), way = axes * vec2(sin(turn), -cos(turn));
        vec3 ray = vec3(to.x * uWind.x - to.y * uWind.y, aMiddle.y, -to.x * uWind.y - to.y * uWind.x);
        vec3 along = vec3(way.x * uWind.x - way.y * uWind.y, 0.0, -way.x * uWind.y - way.y * uWind.x);
        return ray + at.y * aUp.x * normalize(cross(along, ray));
      }
      void main() {
        vRay = aSlot.w > 0.5 ? onFlow(position.xy) : aMiddle + position.x * aAcross + position.y * aUp;
        vUv = (aSlot.xy + position.xy * 0.498 + 0.5) / vec2(${COLUMNS}.0, ${ROWS}.0);
        vKind = vec3(aSlot.zw, aSun);
        float far = length(vRay);
        vec3 seen = skyPlace(vRay / far);
        gl_Position = projectionMatrix * viewMatrix * vec4(uEye + seen * far * 0.1, 1.0);
        // where the haze has closed, as the sky: never cut by the far plane
        gl_Position.z = skyDepth(seen) * gl_Position.w;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vRay;
      varying vec2 vUv;
      varying vec3 vKind;
      uniform sampler2D uPicture;
      uniform vec2 uSoft;
      uniform vec2 uThrough;
      uniform vec3 uFogColor;
      uniform vec3 uLit;
      uniform vec3 uRim;
      uniform float uTint;    // how much light there is in the shade
      uniform vec3 uBehind;   // the sun's (moon's) light coming through from behind
      uniform vec3 uLightDir;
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
        // the edge shines where the light is behind it (not along the shade: it would be drawn round)
        float thin = c.b * 0.7 + smoothstep(-0.03, 0.0, d) * smoothstep(0.1, 0.5, c.g) * 0.5;
        vec3 behind = skyAt(ray);
        // the shade is the sky's own colour at any hour, only a touch lighter: in the very colour of the
        // sky the cloud was an empty arch
        vec3 color = mix(behind, uLit, c.g < 0.1 ? uTint * c.g * 10.0 : mix(uTint, 1.0, (c.g - 0.1) / 0.9));
        // one all in the sun goes from white to a clear light blue: the cream of the light and the blue of the
        // sky mixed half and half are grey, like steel
        color = mix(color, uLit * mix(vec3(0.42, 0.7, 1.36), vec3(1.15, 1.22, 1.34), clamp((c.g - 0.52) / 0.48, 0.0, 1.0)), vKind.z);
        color += uRim * c.b + uBehind * (toward * thin + toward * toward * toward * 0.35);
        // the far ones stand in the same haze as the houses
        color = mix(behind, color, 0.45 + 0.55 * smoothstep(0.05, 0.3, ray.y));
        // the bright things behind it go under sooner than the sky they stand in
        float through = pow(1.0 - a, mix(1.0, mix(uThrough.x, uThrough.y, vKind.y), nearDisc(ray)));
        vec3 sky = behind + skyHalo(ray);
        gl_FragColor = vec4(linearToOutputTexel(vec4(color, 1.0)).rgb * a + linearToOutputTexel(vec4(sky, 1.0)).rgb * (1.0 - a - through), 1.0 - through);
      }
    `,
    // (not `transparent`, as the stars: smoke, glass and flames in front of the sky are drawn after it)
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
    depthWrite: false, side: THREE.DoubleSide,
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
    // (how brightly the sun shines on them: not at all while it is low)
    const sun = THREE.MathUtils.smoothstep(light.sunPos.altitude * 180 / Math.PI, 4, 20);
    this.paint(view.renderer, shown, seconds, lightHeight(light), sun);
    this.place(shown, sun);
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

  private paint(renderer: THREE.WebGLRenderer, shown: Cloud[], seconds: number, high: number, sun: number) {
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
    this.painter.paint(renderer, fresh, seconds, high, sun);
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

  private place(shown: Cloud[], sun: number) {
    const { aMiddle, aAcross, aUp, aSlot, aSun } = this.mesh.geometry.attributes as Record<string, THREE.InstancedBufferAttribute>;
    let n = 0;
    for (const cloud of shown) {
      const held = this.held.get(cloud.key);
      if (!held) continue;
      const middle = this.a.set(cloud.x, cloud.y, cloud.z), across = this.b, up = this.c;
      const turned = cellHash(cloud.seed, 6, 0, 71);
      if (cloud.layer === WISPS) {
        // Laid along the flow by the card's own shader (onFlow), so neighbours are parallel. Truly
        // straight along the wind they stood on end like claws when one looks down it.
        // (thinner toward the horizon, as a flat thing is)
        const sky = cloud.y / Math.hypot(cloud.distance, cloud.y);
        across.set(cloud.half, 0, 0);
        up.set(cloud.half * (0.12 + 0.34 * sky), 0, 0);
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
      aSun.setX(n, sun * inSun(cloud));
      n++;
    }
    this.mesh.geometry.instanceCount = n;
    this.mesh.visible = n > 0;
    for (const attribute of [aMiddle, aAcross, aUp, aSlot, aSun]) { attribute.clearUpdateRanges(); attribute.addUpdateRange(0, n * attribute.itemSize); attribute.needsUpdate = true; }
  }

  private grey = new THREE.Color();
  /** Lit by the hour: cream and lilac by day, rose and violet with a low sun, slate with a bright edge under the moon. */
  private colour(light: Lighting) {
    const u = this.mesh.material.uniforms;
    u.uFogColor.value.copy(light.sky);
    const { sunAbove: sun, ambient, night } = light;
    const dayLit = 1 - night;
    u.uLit.value.setRGB(sun.r * 0.62 + ambient.r * 0.42, sun.g * 0.6 + ambient.g * 0.42, sun.b * 0.56 + ambient.b * 0.42).multiplyScalar(dayLit)
      .add(this.grey.setRGB(0.07, 0.1, 0.15).multiplyScalar(night * (0.5 + 0.5 * light.moonFraction)));
    // (by night more of the little there is, or a cloud lost its top behind the unseen foot of another)
    u.uTint.value = 0.1 + 0.14 * night;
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
