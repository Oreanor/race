import * as THREE from 'three';
import { COMMON } from './shaders/common.ts';
import type { BaseUniforms } from './shaders/uniforms.ts';
import { coverMap } from './screenMirror.ts';
import { seasonWeights } from './simpleLit.ts';

// What stands out of the walls close by, on High and Ultra: window sills and heads, flower boxes,
// air conditioners, downpipes, and the vents and hatches on flat roofs.
//
// The houses themselves are the same on every preset. This hangs on the windows the façade shader
// draws (facadeGlass.ts knows where they are) and is one instanced box with a part number, so a
// whole street of it is a single draw. What a house gets follows from its own place, never from
// the world's random sequences or from the eye: the ring only decides which houses are dressed.
// It is only a look: nothing collides with it, and a damaged house loses it.

export const TRIM = { stone: 0, metal: 1, conditioner: 2, box: 3, plants: 4, pipe: 5, vent: 6 } as const;
type TrimKind = (typeof TRIM)[keyof typeof TRIM];

/** middle x y z, half sizes along the wall, up and out, the wall's normal x z, kind, seed, tone r g b */
export const TRIM_STRIDE = 13;

export type TrimWindow = { x: number; y: number; z: number; nx: number; nz: number; hw: number; hh: number };
/** a wall in metres about the house's middle: its ends, outward normal, foot and top (scene heights) */
export type TrimWall = { ax: number; az: number; bx: number; bz: number; nx: number; nz: number; foot: number; top: number };
export type TrimHouse = {
  /** what tells the house apart (from its place) */
  seed: number;
  skin: 'original' | 'modern' | 'futuristic' | 'victorian';
  walls: TrimWall[];
  windows: TrimWindow[];
  /** the outline in metres about the middle, when the roof is flat; its height */
  roof: { ring: [number, number][]; y: number } | null;
};

/** A number in 0 … 1 for part `k` of a thing with this seed. */
export function trimRoll(seed: number, k: number) {
  let n = Math.imul(seed ^ Math.imul(k + 1, 0x9e3779b1), 0x85ebca6b);
  n = Math.imul(n ^ (n >>> 13), 0xc2b2ae35);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

const STONES: [number, number, number][] = [[0.8, 0.77, 0.7], [0.72, 0.7, 0.66], [0.86, 0.84, 0.79], [0.68, 0.61, 0.53]];
const BOXES: [number, number, number][] = [[0.36, 0.23, 0.15], [0.23, 0.33, 0.3], [0.6, 0.34, 0.24]];

/** Distance from a point to the outline's nearest side, negative outside. */
function insideBy(ring: [number, number][], x: number, z: number) {
  let inside = false, near = Infinity;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, az] = ring[j], [bx, bz] = ring[i];
    if (az > z !== bz > z && x < ax + (z - az) / (bz - az) * (bx - ax)) inside = !inside;
    const dx = bx - ax, dz = bz - az, l = dx * dx + dz * dz;
    const t = l ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l)) : 0;
    near = Math.min(near, Math.hypot(x - ax - dx * t, z - az - dz * t));
  }
  return inside ? near : -near;
}

/** The parts of one house, TRIM_STRIDE numbers each, about its middle (heights are the scene's). */
export function trimHouse(house: TrimHouse): Float32Array {
  const out: number[] = [];
  const add = (kind: TrimKind, x: number, y: number, z: number, w: number, h: number, d: number, nx: number, nz: number, tone: readonly number[], seed: number) =>
    out.push(x, y, z, w, h, d, nx, nz, kind, seed, tone[0], tone[1], tone[2]);
  const { seed, skin } = house;
  const roll = (k: number) => trimRoll(seed, k);
  const classic = skin === 'original' || skin === 'victorian';
  const stone = STONES[Math.floor(roll(1) * STONES.length)];
  const flowered = classic && roll(2) < 0.45, cooled = skin !== 'futuristic' && roll(3) < 0.5;
  const boxTone = BOXES[Math.floor(roll(4) * BOXES.length)];
  const headed = classic && roll(5) < 0.7;
  if (skin !== 'futuristic') for (const [i, w] of house.windows.entries()) {
    // a glazed wall or a shop window has no sill of its own
    if (w.hw > 1.15 || w.hh > 1.5 || w.hw < 0.22 || w.hh < 0.4) continue;
    const foot = nearestFoot(house.walls, w);
    const high = w.y - w.hh - foot;
    // a door's glass, or a window that comes down to the floor
    if (high < 0.6) continue;
    const ex = -w.nz, ez = w.nx, put = (along: number, up: number, off: number) => [w.x + ex * along + w.nx * off, w.y + up, w.z + ez * along + w.nz * off] as const;
    const sill = -w.hh - 0.13, r = trimRoll(seed + Math.round(w.x * 8) * 31 + Math.round(w.z * 8) * 57, Math.round(w.y * 4));
    if (classic) {
      const [x, y, z] = put(0, sill, 0.06);
      add(TRIM.stone, x, y, z, w.hw + 0.17, 0.045, 0.1, w.nx, w.nz, stone, r);
      if (headed) {
        const [hx, hy, hz] = put(0, w.hh + 0.17, 0.045);
        add(TRIM.stone, hx, hy, hz, w.hw + 0.15, 0.06, 0.075, w.nx, w.nz, stone, r);
        const [kx, ky, kz] = put(0, w.hh + 0.255, 0.07);
        add(TRIM.stone, kx, ky, kz, w.hw + 0.21, 0.028, 0.11, w.nx, w.nz, stone, r);
      }
    } else {
      const [x, y, z] = put(0, sill + 0.05, 0.04);
      add(TRIM.metal, x, y, z, w.hw + 0.08, 0.018, 0.07, w.nx, w.nz, [0.42, 0.45, 0.48], r);
    }
    if (flowered && high > 1.4 && high < 16 && r < 0.4) {
      // hung on the front of the sill: the glass stays clear, only leaves reach over it
      const [x, y, z] = put(0, sill - 0.01, 0.19);
      const wide = Math.min(w.hw + 0.05, 0.75);
      add(TRIM.box, x, y, z, wide, 0.085, 0.1, w.nx, w.nz, boxTone, r);
      add(TRIM.plants, x, y + 0.2, z, wide + 0.05, 0.15, 0.14, w.nx, w.nz, [0.3, 0.45, 0.2], r + i % 7);
    } else if (cooled && high > 2.6 && r > (skin === 'modern' ? 0.84 : 0.93)) {
      const [x, y, z] = put(0, sill - 0.38, 0.2);
      add(TRIM.conditioner, x, y, z, 0.4, 0.27, 0.15, w.nx, w.nz, [0.82, 0.83, 0.81], r);
      for (const side of [-0.28, 0.28]) {
        const [bx, by, bz] = put(side, sill - 0.67, 0.17);
        add(TRIM.metal, bx, by, bz, 0.02, 0.02, 0.18, w.nx, w.nz, [0.25, 0.27, 0.29], r);
      }
    }
  }
  // rain pipes near the end of a long wall, clear of its windows
  if (skin !== 'futuristic') for (const [k, wall] of house.walls.entries()) {
    const dx = wall.bx - wall.ax, dz = wall.bz - wall.az, length = Math.hypot(dx, dz), tall = wall.top - wall.foot;
    if (length < 7 || tall < 5 || tall > 45 || trimRoll(seed, 40 + k) > 0.75) continue;
    const at = 0.28, x = wall.ax + dx / length * at, z = wall.az + dz / length * at;
    const clear = house.windows.every(w => w.nx * wall.nx + w.nz * wall.nz < 0.98
      || Math.abs((w.x - x) * wall.nz - (w.z - z) * wall.nx) > w.hw + 0.35 || Math.abs((w.x - x) * wall.nx + (w.z - z) * wall.nz) > 0.5);
    if (!clear) continue;
    const tone = classic ? [0.33, 0.36, 0.34] : [0.5, 0.52, 0.54];
    const top = wall.top - 0.25;
    add(TRIM.pipe, x + wall.nx * 0.09, (top + wall.foot) / 2, z + wall.nz * 0.09, 0.055, (top - wall.foot) / 2, 0.055, wall.nx, wall.nz, tone, roll(41 + k));
    add(TRIM.metal, x + wall.nx * 0.1, top + 0.08, z + wall.nz * 0.1, 0.13, 0.12, 0.1, wall.nx, wall.nz, tone, 0);
  }
  // vents and hatches, well away from the roof's edge
  if (house.roof) {
    const { ring, y } = house.roof;
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const [x, z] of ring) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
    const wall = house.walls.reduce<TrimWall | null>((best, w) => !best || Math.hypot(w.bx - w.ax, w.bz - w.az) > Math.hypot(best.bx - best.ax, best.bz - best.az) ? w : best, null);
    const nx = wall?.nx ?? 0, nz = wall?.nz ?? 1;
    const wanted = Math.min(9, Math.floor((x1 - x0) * (z1 - z0) / 60));
    const put: [number, number][] = [];
    for (let k = 0; k < wanted * 3 && put.length < wanted; k++) {
      const x = x0 + (x1 - x0) * roll(100 + k * 4), z = z0 + (z1 - z0) * roll(101 + k * 4), size = roll(102 + k * 4);
      if (insideBy(ring, x, z) < 1.8 || put.some(p => Math.hypot(p[0] - x, p[1] - z) < 2.2)) continue;
      put.push([x, z]);
      if (size < 0.5) {
        add(TRIM.vent, x, y + 0.36, z, 0.42 + size * 0.5, 0.36, 0.36, nx, nz, [0.62, 0.64, 0.65], size);
      } else {
        add(TRIM.pipe, x, y + 0.4, z, 0.11, 0.4, 0.11, nx, nz, [0.5, 0.5, 0.48], size);
        add(TRIM.metal, x, y + 0.84, z, 0.19, 0.04, 0.19, nx, nz, [0.42, 0.43, 0.43], size);
      }
    }
  }
  return new Float32Array(out);
}

function nearestFoot(walls: TrimWall[], w: TrimWindow) {
  let best = Infinity, foot = -Infinity;
  for (const wall of walls) {
    if (wall.nx * w.nx + wall.nz * w.nz < 0.98) continue;
    const off = Math.abs((w.x - wall.ax) * wall.nx + (w.z - wall.az) * wall.nz);
    if (off < best - 0.05 || off < best + 0.05 && wall.foot > foot) { best = Math.min(best, off); foot = wall.foot; }
  }
  return foot;
}

const VERTEX = /* glsl */ `
  attribute vec3 iAt;
  attribute vec3 iHalf;
  attribute vec2 iOut;
  attribute vec2 iKind;
  attribute vec3 iTone;
  uniform float uReach;
  uniform vec3 uCameraPos;
  varying vec3 vWorld;
  varying vec3 vNormal;
  varying vec3 vAt;     // metres from the part's middle: along the wall, up, out
  flat out vec3 vHalf;
  flat out vec2 vKind;
  flat out vec3 vTone;
  uniform sampler2D uCoverMap;
  uniform vec3 uCoverAt;
  uniform float uCoverLevel;
  flat out float vLamp;   // the street light on the wall here
  void main() {
    vHalf = iHalf; vKind = iKind; vTone = iTone;
    vec3 along = vec3(-iOut.y, 0.0, iOut.x), out3 = vec3(iOut.x, 0.0, iOut.y);
    vec3 middle = iAt;
    // drawn back into the wall at the ring's edge, so nothing pops in
    float near = 1.0 - smoothstep(uReach * 0.8, uReach, distance(middle, uCameraPos));
    vec2 lit = (middle.xz + iOut * 0.7 - uCoverAt.xy) / uCoverAt.z * 0.5 + 0.5;
    vLamp = 0.0;
    if (all(greaterThan(lit, vec2(0.0))) && all(lessThan(lit, vec2(1.0)))) {
      vec4 under = texelFetch(uCoverMap, ivec2(lit * vec2(textureSize(uCoverMap, 0))), 0);
      vLamp = under.y * (1.0 - smoothstep(1.5, 9.0, middle.y - under.z - uCoverLevel)) * step(iKind.x, 5.5);
    }
    vAt = position * iHalf;
    vec3 p = middle - out3 * (iHalf.z * 2.0 + 0.12) * (1.0 - near) * step(iKind.x, 5.5) + along * vAt.x + vec3(0.0, vAt.y, 0.0) + out3 * vAt.z;
    // seen only from in front of its wall, as the wall itself is: from inside a house the wall is
    // not drawn, and its sills hung in the air
    if (iKind.x < 5.5 && iKind.x != 5.0 && dot(uCameraPos - (middle - out3 * iHalf.z), out3) < 0.0) near = 0.0;
    if (iKind.x == 5.0 && iOut != vec2(0.0) && dot(uCameraPos - (middle - out3 * iHalf.z), out3) < -0.05 && uCameraPos.y < middle.y + iHalf.y) near = 0.0;
    if (near <= 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
    vNormal = along * normal.x + vec3(0.0, normal.y, 0.0) + out3 * normal.z;
    vWorld = p;
    gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
  }
`;
const FRAGMENT = /* glsl */ `
  ${COMMON}
  uniform vec4 uSeason;
  varying vec3 vWorld;
  varying vec3 vNormal;
  varying vec3 vAt;
  flat in vec3 vHalf;
  flat in vec2 vKind;
  flat in vec3 vTone;
  flat in float vLamp;
  uniform vec3 uLampColor;
  uniform float uLampOn;
  uniform float uXray;
  uniform vec3 uCar;
  void main() {
    // the walls open where they hide the car (facadeMaterial.ts): what hangs on them goes too
    if (uXray > 0.5) {
      vec3 seg = uCar + vec3(0.0, 1.2, 0.0) - uCameraPos;
      float t = dot(vWorld - uCameraPos, seg) / max(dot(seg, seg), 1e-3);
      if (t > 0.02 && t < 1.0 && length(vWorld - (uCameraPos + seg * t)) < mix(1.2, 3.5, t) * 1.1) discard;
    }
    vec3 n = normalize(vNormal), tone = vTone;
    int kind = int(vKind.x + 0.5);
    float front = step(vHalf.z * 0.98, vAt.z);
    if (kind == ${TRIM.conditioner}) {
      // the round grille with its fan on the front, slots at the side
      if (front > 0.5) {
        vec2 q = vAt.xy - vec2(-0.1, 0.0);
        float r = length(q);
        if (r < 0.21) {
          float blade = sin(atan(q.y, q.x) * 5.0 + r * 9.0 + vKind.y * 30.0);
          tone = mix(vec3(0.1, 0.11, 0.12), vec3(0.24, 0.26, 0.27), smoothstep(-0.2, 0.3, blade));
          tone = mix(tone, vec3(0.6, 0.61, 0.6), smoothstep(0.35, 0.1, abs(fract(r / 0.035) - 0.5)) * 0.55);
        }
        tone *= 1.0 - 0.35 * smoothstep(0.02, 0.0, abs(r - 0.215));
        if (vAt.x > 0.17) tone *= 0.86 + 0.14 * step(0.4, fract(vAt.y / 0.05));
      }
      tone *= 0.93 + 0.1 * vnoise(vAt.xy * 6.0 + vKind.y * 40.0);
    } else if (kind == ${TRIM.plants}) {
      // leaves and blossom with a ragged outline; bare in winter
      vec2 q = vec2(vAt.x + vAt.z, vAt.y + 0.6 * vAt.z) * 17.0 + vKind.y * 13.0;
      float leafy = vnoise(q) * 0.6 + vnoise(q * 2.3 + 5.0) * 0.4;
      float edge = (vAt.y + vHalf.y) / (2.0 * vHalf.y);
      if (leafy < 0.2 + 0.55 * edge * edge + 0.3 * uSeason.w) discard;
      vec2 cell = floor(q * 0.9);
      float pick = hash2(cell + 3.0), inCell = length(fract(q * 0.9) - 0.5);
      tone = mix(vec3(0.17, 0.32, 0.12), vec3(0.42, 0.56, 0.22), leafy) * (0.65 + 0.5 * edge);
      if (pick < 0.42 * (uSeason.x + uSeason.y + 0.4 * uSeason.z) && inCell < 0.36) {
        float k = fract(vKind.y * 7.7);
        tone = k < 0.4 ? vec3(0.88, 0.2, 0.2) : k < 0.65 ? vec3(0.94, 0.55, 0.7) : k < 0.85 ? vec3(0.96, 0.92, 0.86) : vec3(0.62, 0.42, 0.82);
      }
      n = normalize(n + vec3(0.0, 0.7, 0.0));
    } else if (kind == ${TRIM.pipe}) {
      // round: the light turns across it; a collar every couple of metres
      float a = (front > 0.5 ? vAt.x : vAt.z) / vHalf.x;
      if (abs(n.y) < 0.5) tone *= 1.08 - 0.42 * a * a;
      float collar = abs(fract(vWorld.y / 2.2) - 0.5) * 2.2;
      tone *= collar < 0.05 ? 1.25 : 1.0 - 0.25 * smoothstep(0.1, 0.05, collar);
    } else if (kind == ${TRIM.vent}) {
      if (abs(n.y) < 0.5 && abs(vAt.y) < vHalf.y - 0.09) tone *= 0.5 + 0.5 * smoothstep(0.25, 0.55, fract(vAt.y / 0.085));
      tone *= 0.92 + 0.12 * vnoise(vWorld.xz * 3.0);
    } else if (kind == ${TRIM.stone}) {
      tone *= 0.9 + 0.16 * vnoise(vec2(vAt.x, vAt.y + vAt.z) * 9.0 + vKind.y * 50.0);
      // rain runs off the front edge
      tone *= 1.0 - 0.14 * (1.0 - front) * step(n.y, 0.5);
    } else if (kind == ${TRIM.box}) {
      tone *= 0.88 + 0.2 * step(0.1, fract(vAt.x / 0.16)) * (0.8 + 0.4 * vnoise(vec2(vAt.x * 3.0, vAt.y * 40.0)));
    }
    if (n.y < -0.5) tone *= 0.55;
    vec3 albedo = toLinear(tone);
    float d = max(dot(n, uSun), 0.0), seen = d > 0.0 ? sunShadow(vWorld, n) : 1.0;
    // as the walls and roofs they stand on are lit (facadeMaterial.ts)
    vec3 light = n.y > 0.5 ? (uAmbient + uSunColor * d * seen * cloudSun(vWorld)) / 1.05 : (uAmbient * shadeSky(seen) + uSunColor * 0.5 * d * seen * cloudSun(vWorld)) / 0.84;
    vec3 color = moonSurface(albedo) * light + albedo * (headlight(vWorld, n) + uLampColor * vLamp * uLampOn * 1.7 * (n.y < -0.5 ? 0.3 : 1.0));
    gl_FragColor = linearToOutputTexel(vec4(fogged(color, vWorld), 1.0));
  }
`;

/** A house the ring holds: where its middle is, and its parts once they are worked out. */
export type TrimSite = {
  key: string;
  /** the middle in the scene now */
  x: number; z: number;
  distance: number;
  build(): TrimHouse;
};

/** how many dressed houses are remembered after the ring leaves them */
const KEPT = 260;
/** main-thread time a frame may spend dressing houses (ms) */
const BUDGET_MS = 1.2;

export class FacadeTrim {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private readonly buffer: THREE.InstancedInterleavedBuffer;
  private readonly parts = new Map<string, Float32Array>();
  private sites: TrimSite[] = [];
  private waiting: TrimSite[] = [];
  private polledAt = -Infinity;
  private stale = true;
  private look = '';

  readonly reach: number;
  private readonly capacity: number;

  constructor(uniforms: BaseUniforms, reach: number, capacity: number) {
    this.reach = reach;
    this.capacity = capacity;
    const geometry = new THREE.InstancedBufferGeometry();
    const box = new THREE.BoxGeometry(2, 2, 2);
    geometry.setAttribute('position', box.getAttribute('position'));
    geometry.setAttribute('normal', box.getAttribute('normal'));
    // the back lies in the wall
    geometry.setIndex([...box.index!.array].slice(0, 30));
    this.buffer = new THREE.InstancedInterleavedBuffer(new Float32Array(capacity * TRIM_STRIDE), TRIM_STRIDE, 1);
    this.buffer.setUsage(THREE.DynamicDrawUsage);
    for (const [name, size, at] of [['iAt', 3, 0], ['iHalf', 3, 3], ['iOut', 2, 6], ['iKind', 2, 8], ['iTone', 3, 10]] as const) {
      geometry.setAttribute(name, new THREE.InterleavedBufferAttribute(this.buffer, size, at));
    }
    geometry.instanceCount = 0;
    this.mesh = new THREE.Mesh(geometry, new THREE.ShaderMaterial({
      name: 'FacadeTrim',
      uniforms: { ...uniforms, uSeason: seasonWeights, ...coverMap, uReach: { value: reach } },
      vertexShader: VERTEX, fragmentShader: FRAGMENT,
    }));
    this.mesh.name = 'facade trim';
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.visible = false;
    this.mesh.renderOrder = 0.5;
  }

  /** The scene's metres moved, or the houses changed: list them again now. */
  invalidate() { this.polledAt = -Infinity; this.stale = true; }

  /** `look` names what the parts follow (the skin, the terrain's scale): a new one starts over. */
  update(shown: boolean, look: string, sites: () => TrimSite[]) {
    this.mesh.visible = shown;
    if (!shown) return;
    if (look !== this.look) {
      this.look = look;
      this.parts.clear();
      this.invalidate();
    }
    const now = performance.now();
    if (now - this.polledAt > 300) {
      this.polledAt = now;
      const next = sites().sort((a, b) => a.distance - b.distance);
      if (next.length !== this.sites.length || next.some((s, i) => s.key !== this.sites[i].key)) this.stale = true;
      this.sites = next;
      this.waiting = next.filter(s => !this.parts.has(s.key));
    }
    const until = now + BUDGET_MS;
    while (this.waiting.length && performance.now() < until) {
      const site = this.waiting.shift()!;
      this.parts.set(site.key, trimHouse(site.build()));
      this.stale = true;
    }
    if (this.stale) this.gather();
  }

  /** Copy the ring's parts into the buffer, the nearest houses first. */
  private gather() {
    this.stale = false;
    const to = this.buffer.array as Float32Array;
    let n = 0;
    for (const site of this.sites) {
      const from = this.parts.get(site.key);
      if (!from) continue;
      const count = from.length / TRIM_STRIDE;
      if (n + count > this.capacity) break;
      for (let i = 0; i < count; i++) {
        const a = i * TRIM_STRIDE, b = (n + i) * TRIM_STRIDE;
        for (let k = 0; k < TRIM_STRIDE; k++) to[b + k] = from[a + k];
        to[b] += site.x; to[b + 2] += site.z;
      }
      n += count;
    }
    this.buffer.clearUpdateRanges();
    this.buffer.addUpdateRange(0, n * TRIM_STRIDE);
    this.buffer.needsUpdate = true;
    this.mesh.geometry.instanceCount = n;
    if (this.parts.size > KEPT) {
      const held = new Set(this.sites.map(s => s.key));
      for (const key of this.parts.keys()) {
        if (this.parts.size <= KEPT) break;
        if (!held.has(key)) this.parts.delete(key);
      }
    }
  }

  dispose() {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.parts.clear();
  }
}
