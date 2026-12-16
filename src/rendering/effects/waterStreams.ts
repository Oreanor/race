import * as THREE from 'three';

// A hose's water as one ribbon per nozzle, in place of a bead for every drop.
//
// The nozzle's output is kept as a short list of instants ("jets": where the water left, how
// fast, how long it flies before it lands). Each one goes on along its own arc, so the ribbon
// through them lags and whips when the nozzle swings, as a real jet does, and its end comes
// away from the nozzle when the trigger is let go. All the streams are drawn in one call.

/** one instant of a nozzle's output (metres round the particles' anchor; `flight` s till it lands) */
type Jet = { e: number; n: number; u: number; ve: number; vn: number; vu: number; born: number; flight: number };

type Stream = {
  key: unknown;
  /** oldest first */
  jets: Jet[];
  gravity: number;
  widthScale: number;
  /** the first jet's time (the pattern on the water is counted from it) and the water's speed */
  start: number; speed: number;
  /** the time between its last two jets (ms): how long the nozzle is taken to go on running after one */
  gap: number;
  /** frames drawn since its last jet */
  idle: number;
  seed: number;
};

/** a jet later than this after the last one starts a new stream (ms), unless no frame was drawn between them (a hitch, up to this long) */
const BREAK_MS = 170;
const HITCH_MS = 1200;
/** one length of ribbon is this much of the nozzle's time (ms), and a stream has no more than this many */
const STEP_MS = 9;
const MAX_STEPS = 56;
const MAX_POINTS = 1024;
/** a free end (the first water out, the last after the trigger is let go) narrows over this much time (ms) */
const TAPER_MS = 16;
/** half the jet's width at the nozzle and where it lands (m) */
const WIDTH_NOZZLE = 0.1;
const WIDTH_END = 0.45;

const VERTEX = /* glsl */ `
  attribute vec3 aRibbon;   // across (-1 … 1), along the flow (m of water gone by), how far through its flight (0 … 1)
  varying vec3 vRibbon;
  void main() {
    vRibbon = aRibbon;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

// Drawn the way the rest of the game is: flat tones with a line round them. A pale body inside
// a blue outline, white streaks drawn out along the flow; the outline wavers more the farther
// the water has flown, and past the middle the jet tears into strands and drops.
const FRAGMENT = /* glsl */ `
  uniform float uLight;
  varying vec3 vRibbon;
  float hash(vec2 p) {
    p = mod(p, 289.0);
    return fract(sin(p.x * 12.9898 + p.y * 78.233) * 43758.5453);
  }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
  }
  void main() {
    float x = vRibbon.x, y = vRibbon.y, far = vRibbon.z;
    float ax = abs(x);
    float pixel = fwidth(x);
    float wave = noise(vec2(y * 1.15, x > 0.0 ? 3.5 : 40.5));
    float edge = 1.0 - (0.08 + 0.42 * far) * wave;
    float a = 1.0 - smoothstep(edge - pixel, edge + pixel, ax);
    float tear = smoothstep(0.3, 1.0, far) * 0.62;
    float strands = noise(vec2(x * 2.3 + 7.0, y * 0.5));
    float drops = noise(vec2(x * 4.5 + 3.0, y * 1.9));
    float torn = mix(strands, drops, 0.35 + 0.3 * far);
    // a ribbon a few pixels wide stays whole: holes that small only flicker
    float fine = (1.0 - smoothstep(0.2, 0.5, pixel));
    a *= mix(1.0, smoothstep(tear - 0.035, tear + 0.035, torn), fine);
    if (a < 0.02) discard;
    float line = clamp(pixel * 1.5, 0.12, 0.3);
    float rim = smoothstep(edge - line - pixel, edge - line + pixel, ax);
    // the outline round the holes as well
    rim = max(rim, fine * (1.0 - smoothstep(tear + 0.03, tear + 0.1, torn)) * step(0.001, tear));
    float streak = smoothstep(0.5, 0.56, noise(vec2(x * 3.2 + 20.0, y * 0.2))) * fine;
    vec3 rgb = mix(vec3(0.6, 0.85, 1.0), vec3(0.97, 1.0, 1.04), streak);
    // the line is fainter on a jet only a few pixels wide, or it is all line
    rgb = mix(rgb, vec3(0.1, 0.36, 0.78), rim * mix(0.55, 1.0, fine));
    gl_FragColor = linearToOutputTexel(vec4(rgb * uLight, a * 0.94));
  }
`;

export class WaterStreams {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private streams: Stream[] = [];
  private byKey = new Map<unknown, Stream>();
  private position = new Float32Array(MAX_POINTS * 2 * 3);
  private ribbon = new Float32Array(MAX_POINTS * 2 * 3);
  private index = new Uint16Array(MAX_POINTS * 6);
  /** one stream's points as they are worked out: x, y, z, then flow, far, half width, alive */
  private points = new Float32Array((MAX_STEPS + 1) * 7);

  constructor() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.position, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aRibbon', new THREE.BufferAttribute(this.ribbon, 3).setUsage(THREE.DynamicDrawUsage));
    g.setIndex(new THREE.BufferAttribute(this.index, 1).setUsage(THREE.DynamicDrawUsage));
    g.setDrawRange(0, 0);
    const material = new THREE.ShaderMaterial({
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      uniforms: { uLight: { value: 1 } },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.mesh = new THREE.Mesh(g, material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 13;
    this.mesh.visible = false;
  }

  get active() { return this.streams.length > 0; }

  /**
   * The nozzle `key` puts out water at `now`: from a point at a velocity, to fly `flight` s under
   * `gravity`. Returns how much of the nozzle's time this stands for (ms): its sprays are counted by it.
   */
  emit(key: unknown, e: number, n: number, u: number, ve: number, vn: number, vu: number, gravity: number, flight: number, now: number, widthScale = 1) {
    let stream = this.byKey.get(key);
    const last = stream?.jets[stream.jets.length - 1];
    let elapsed = 16;
    // a nozzle that ran in the last frame is still running, however long ago that frame was:
    // after a hitch its water is all there, not starting out from the nozzle again
    const held = stream && last && (now - last.born <= BREAK_MS || (stream.idle <= 1 && now - last.born <= HITCH_MS));
    if (!stream || !last || !held) {
      stream = { key, jets: [], gravity, widthScale, start: now, speed: Math.hypot(ve, vn, vu), gap: 60, idle: 0, seed: Math.random() * 200 };
      this.streams.push(stream);
      this.byKey.set(key, stream);
    } else {
      if (now <= last.born) return 0;
      elapsed = stream.gap = now - last.born;
      stream.idle = 0;
    }
    stream.jets.push({ e, n, u, ve, vn, vu, born: now, flight });
    return elapsed;
  }

  /**
   * Build the ribbons. The particles' anchor is at (`east`, `north`) m from the car and `altitude`
   * is the car's; `sin`/`cos` of its heading turn world metres into the layer's frame; `eye` is the
   * camera there.
   */
  update(now: number, east: number, north: number, altitude: number, sin: number, cos: number, eye: THREE.Vector3, light: number) {
    if (!this.streams.length) { this.mesh.visible = false; return; }
    const { position, ribbon, index, points } = this;
    let vertices = 0, indices = 0;
    this.streams = this.streams.filter(stream => {
      const { jets, gravity } = stream;
      stream.idle++;
      const dead = (jet: Jet) => now - jet.born >= jet.flight * 1000;
      while (jets.length > 1 && dead(jets[0]) && dead(jets[1])) jets.shift();
      const newest = jets[jets.length - 1];
      // the nozzle is taken to run on a little after a jet, till the next one comes: the water
      // stays joined to it between jets, and its end leaves smoothly when no more come
      const head = Math.min(now, newest.born + Math.min(BREAK_MS, Math.max(30, stream.gap * 1.6)));
      if (jets.length === 1 && now - head >= newest.flight * 1000) {
        if (this.byKey.get(stream.key) === stream) this.byKey.delete(stream.key);
        return false;
      }
      const tail = jets[0].born;
      const steps = Math.max(1, Math.min(MAX_STEPS, Math.ceil((head - tail) / STEP_MS)));
      if (vertices + (steps + 1) * 2 > MAX_POINTS * 2) return true;
      const tipFree = !dead(jets[0]), headFree = now - head > 1;
      let j = jets.length - 1;
      for (let k = 0; k <= steps; k++) {
        const at = head + (tail - head) * k / steps;
        while (j > 0 && jets[j].born > at) j--;
        const a = jets[j], b = jets[Math.min(j + 1, jets.length - 1)];
        const w = b.born > a.born ? Math.min(1, Math.max(0, (at - a.born) / (b.born - a.born))) : 0;
        const flight = a.flight + (b.flight - a.flight) * w;
        const age = Math.max(0, (now - at) / 1000);
        const s = Math.min(age, flight);
        const e = a.e + (b.e - a.e) * w + (a.ve + (b.ve - a.ve) * w) * s - east;
        const n = a.n + (b.n - a.n) * w + (a.vn + (b.vn - a.vn) * w) * s - north;
        const u = a.u + (b.u - a.u) * w + (a.vu + (b.vu - a.vu) * w) * s - gravity * s * s / 2 - altitude;
        const far = flight > 0 ? s / flight : 1;
        let half = WIDTH_NOZZLE + (WIDTH_END - WIDTH_NOZZLE) * Math.pow(far, 1.25);
        if (headFree) half *= Math.sqrt(Math.min(1, (head - at) / TAPER_MS + 0.02));
        if (tipFree) half *= Math.sqrt(Math.min(1, (at - tail) / TAPER_MS + 0.02));
        const o = k * 7;
        points[o] = n * sin - e * cos; points[o + 1] = u; points[o + 2] = n * cos + e * sin;
        points[o + 3] = stream.seed + (stream.start - at) / 1000 * stream.speed;
        points[o + 4] = far; points[o + 5] = half; points[o + 6] = age < flight ? 1 : 0;
      }
      const first = vertices;
      for (let k = 0; k <= steps; k++) {
        const o = k * 7, before = Math.max(0, k - 1) * 7, after = Math.min(steps, k + 1) * 7;
        const x = points[o], y = points[o + 1], z = points[o + 2];
        const tx = points[after] - points[before], ty = points[after + 1] - points[before + 1], tz = points[after + 2] - points[before + 2];
        const vx = eye.x - x, vy = eye.y - y, vz = eye.z - z;
        // across the ribbon: square to the flow and to the line of sight
        let sx = ty * vz - tz * vy, sy = tz * vx - tx * vz, sz = tx * vy - ty * vx;
        const sl = Math.hypot(sx, sy, sz);
        if (sl > 1e-6) { sx /= sl; sy /= sl; sz /= sl; } else { sx = 1; sy = 0; sz = 0; }
        // far off it keeps a pixel or two of width rather than break up into dots
        const half = stream.widthScale * Math.max(points[o + 5], Math.hypot(vx, vy, vz) * 0.0016 * Math.min(1, points[o + 5] / (WIDTH_NOZZLE * 0.5)));
        const v = vertices * 3;
        position[v] = x - sx * half; position[v + 1] = y - sy * half; position[v + 2] = z - sz * half;
        position[v + 3] = x + sx * half; position[v + 4] = y + sy * half; position[v + 5] = z + sz * half;
        ribbon[v] = -1; ribbon[v + 1] = points[o + 3]; ribbon[v + 2] = points[o + 4];
        ribbon[v + 3] = 1; ribbon[v + 4] = points[o + 3]; ribbon[v + 5] = points[o + 4];
        vertices += 2;
        // a length is drawn while either end of it is still in the air (the other is where it landed)
        if (k < steps && (points[o + 6] > 0 || points[o + 13] > 0)) {
          const p = first + k * 2;
          index[indices++] = p; index[indices++] = p + 1; index[indices++] = p + 2;
          index[indices++] = p + 1; index[indices++] = p + 3; index[indices++] = p + 2;
        }
      }
      return true;
    });
    const g = this.mesh.geometry;
    for (const [name, count] of [['position', vertices * 3], ['aRibbon', vertices * 3]] as const) {
      const attribute = g.getAttribute(name) as THREE.BufferAttribute;
      attribute.clearUpdateRanges();
      attribute.addUpdateRange(0, count);
      attribute.needsUpdate = true;
    }
    const indexAttribute = g.index!;
    indexAttribute.clearUpdateRanges();
    indexAttribute.addUpdateRange(0, indices);
    indexAttribute.needsUpdate = true;
    g.setDrawRange(0, indices);
    this.mesh.material.uniforms.uLight.value = light;
    this.mesh.visible = indices > 0;
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.streams = [];
    this.byKey.clear();
  }
}
