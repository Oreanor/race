import * as THREE from 'three';
import { seededRandom } from '../../world3d/map/sharedRandom.ts';

// The dragon's fire, drawn as volumes: each is a box the ray marches through, gathering the light of
// soft fire (and the shade of smoke) out of a density built from 3D noise that streams with the flame.
// No surface and no cut-out edge anywhere: the fire thins out to nothing, hot white-yellow deep inside,
// orange, then dark red where it is thin.
// - a fireball: a churning ball, in flight streaming a tail of flame back behind it;
// - its burst: a ball of billows swelling out, cooling as it goes (to smoke, unless a pillar takes over);
// - a pillar of fire: a column pouring up out of the ground into a rolling mushroom head, burning away
//   from the top down into smoke.

// (every side drawn, the one to keep chosen in the shader: the vehicle layer's projection mirrors its frame,
// which turns front faces into back ones)
/** seconds, shared by every fire material (set as each fire is drawn) */
const fireTime = { value: 0 };
const tick = () => { fireTime.value = (performance.now() / 1000) % 3600; };

const lensMatrix = new THREE.Matrix4();
const lensPoint = new THREE.Vector4();
/**
 * Where the camera drawing `mesh` is, in the mesh's own frame: the point its projection sends off to infinity
 * (w = 0), found from the matrices it is drawn with. The rays are marched from it, so it must be the camera itself
 * whatever frame the scene is drawn in: the vehicle layer's own (a projection with no camera position) or the
 * city's, which it is fused into (its scene placed in it). Worked out in doubles: the city's numbers are big.
 */
function eyeIn(mesh: THREE.Object3D, camera: THREE.Camera, out: THREE.Vector3) {
  lensMatrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(mesh.matrixWorld).invert();
  lensPoint.set(0, 0, 1, 0).applyMatrix4(lensMatrix);
  // (an orthographic camera has no such point: the middle of its near plane then)
  if (Math.abs(lensPoint.w) < 1e-12) lensPoint.set(0, 0, -1, 1).applyMatrix4(lensMatrix);
  out.set(lensPoint.x / lensPoint.w, lensPoint.y / lensPoint.w, lensPoint.z / lensPoint.w);
}

/** Before a volume is drawn: the clock, and the eye in its frame (its material may be shared: sent again for each). */
function beforeVolume(this: THREE.Mesh, _renderer: THREE.WebGLRenderer, _scene: THREE.Scene, camera: THREE.Camera) {
  tick();
  const material = this.material as THREE.ShaderMaterial;
  eyeIn(this, camera, material.uniforms.uEyeLocal.value as THREE.Vector3);
  material.uniformsNeedUpdate = true;
}

/** A tiling cube of smooth gradient noise, four independent channels, made once. */
let noiseCube: THREE.Data3DTexture | null = null;
export function fireNoise() {
  if (noiseCube) return noiseCube;
  const N = 64, P = 8, step = P / N;
  const grads = new Float32Array(P * P * P * 4 * 3);
  const random = seededRandom(1234567);
  for (let i = 0; i < grads.length; i += 3) {
    const z = random() * 2 - 1, a = random() * Math.PI * 2, r = Math.sqrt(1 - z * z);
    grads[i] = r * Math.cos(a); grads[i + 1] = r * Math.sin(a); grads[i + 2] = z;
  }
  const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
  const data = new Uint8Array(N * N * N * 4);
  for (let z = 0; z < N; z++) for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const fx = x * step, fy = y * step, fz = z * step;
    const ix = Math.floor(fx), iy = Math.floor(fy), iz = Math.floor(fz);
    const dx = fx - ix, dy = fy - iy, dz = fz - iz;
    const u = fade(dx), v = fade(dy), w = fade(dz);
    const out = (x + N * (y + N * z)) * 4;
    for (let c = 0; c < 4; c++) {
      let sum = 0;
      for (let k = 0; k < 8; k++) {
        const ox = k & 1, oy = (k >> 1) & 1, oz = (k >> 2) & 1;
        const g = ((((ix + ox) % P) + P * (((iy + oy) % P) + P * ((iz + oz) % P))) * 4 + c) * 3;
        const dot = grads[g] * (dx - ox) + grads[g + 1] * (dy - oy) + grads[g + 2] * (dz - oz);
        sum += dot * (ox ? u : 1 - u) * (oy ? v : 1 - v) * (oz ? w : 1 - w);
      }
      data[out + c] = Math.max(0, Math.min(255, Math.round((0.5 + sum * 0.95) * 255)));
    }
  }
  noiseCube = new THREE.Data3DTexture(data, N, N, N);
  noiseCube.format = THREE.RGBAFormat;
  noiseCube.type = THREE.UnsignedByteType;
  noiseCube.minFilter = noiseCube.magFilter = THREE.LinearFilter;
  noiseCube.wrapS = noiseCube.wrapT = noiseCube.wrapR = THREE.RepeatWrapping;
  noiseCube.unpackAlignment = 1;
  noiseCube.needsUpdate = true;
  return noiseCube;
}

const VOLUME_VERTEX = /* glsl */ `
  varying vec3 vLocal;
  void main() {
    vLocal = position;
    gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0);
  }
`;

/** What every volume shares: the noise, the fire's colour, the march through its box. */
const VOLUME_COMMON = /* glsl */ `
  precision highp sampler3D;
  uniform sampler3D uNoise;
  uniform float uTime;
  uniform float uSeed;
  // the camera in the box's own frame
  uniform vec3 uEyeLocal;
  varying vec3 vLocal;
  // one unit is one cell of the noise; four channels of it at once
  vec4 noise4(vec3 p) { return texture(uNoise, p * 0.125); }
  float fbm(vec3 p) {
    return 0.54 * noise4(p).r + 0.29 * noise4(p * 2.03 + vec3(3.1, 1.7, 5.3)).r + 0.17 * noise4(p * 4.07 + vec3(7.4, 2.2, 0.6)).r;
  }
  // a cheaper one, for what is far out at the thin edges
  float fbm2(vec3 p) { return 0.65 * noise4(p).r + 0.35 * noise4(p * 2.03 + vec3(3.1, 1.7, 5.3)).r; }
  #ifdef AMBER_FIRE
  // The cutscene is graded after bloom. Reserve the bright core for the highest temperatures.
  const vec3 SOOT = vec3(0.38, 0.012, 0.002);
  vec3 fireLight(float h) {
    vec3 c = mix(vec3(0.63, 0.019, 0.001), vec3(2.26, 0.182, 0.004), smoothstep(0.16, 0.61, h));
    c = mix(c, vec3(4., 0.69, 0.047), smoothstep(0.64, 1.03, h));
    return mix(c, vec3(5.4, 2.23, 0.62), smoothstep(1.03, 1.52, h));
  }
  #else
  const vec3 SOOT = vec3(1.0, 0.2, 0.015);
  vec3 fireLight(float h) {
    vec3 c = mix(vec3(1.0, 0.22, 0.01), vec3(1.0, 0.6, 0.13), smoothstep(0.15, 0.45, h));
    return mix(c, vec3(1.0, 0.95, 0.82), smoothstep(0.55, 0.9, h));
  }
  #endif
  // where the eye's ray crosses a box (in the box's own frame)
  bool crossBox(vec3 ro, vec3 rd, vec3 lo, vec3 hi, out float t0, out float t1) {
    vec3 inv = 1.0 / rd;
    vec3 a = (lo - ro) * inv, b = (hi - ro) * inv;
    vec3 near = min(a, b), far = max(a, b);
    t0 = max(max(near.x, near.y), near.z);
    t1 = min(min(far.x, far.y), far.z);
    return t1 > max(t0, 0.0);
  }
  // where a ray (any length of direction) crosses an upright cylinder round the axis between two heights
  bool crossCylinder(vec3 o, vec3 d, float radius, float y0, float y1, out float a, out float b) {
    float A = dot(d.xz, d.xz), B = dot(o.xz, d.xz), C = dot(o.xz, o.xz) - radius * radius;
    a = -1e9; b = 1e9;
    if (A > 1e-10) {
      float disc = B * B - A * C;
      if (disc <= 0.0) return false;
      float root = sqrt(disc);
      a = (-B - root) / A; b = (-B + root) / A;
    } else if (C > 0.0) return false;
    if (abs(d.y) > 1e-10) {
      float ya = (y0 - o.y) / d.y, yb = (y1 - o.y) / d.y;
      a = max(a, min(ya, yb)); b = min(b, max(ya, yb));
    } else if (o.y < y0 || o.y > y1) return false;
    return b > a;
  }
  bool crossSphere(vec3 o, vec3 d, vec3 c, float radius, out float a, out float b) {
    vec3 oc = o - c;
    float B = dot(oc, d), C = dot(oc, oc) - radius * radius, disc = B * B - C;
    if (disc <= 0.0) return false;
    float root = sqrt(disc);
    a = -B - root; b = -B + root;
    return true;
  }
  // (white, not a pattern: a regular one shows as a grid on the fire close up)
  float dither() { vec3 p = fract(vec3(gl_FragCoord.xyx) * 0.1031); p += dot(p, p.yzx + 33.33); return fract((p.x + p.y) * p.z); }
`;

/**
 * The march: `VOLUME(p)` gives at a point of the box's frame the light the medium gives off (rgb, linear)
 * and how thick it is (a, per unit of that frame). Front to back, stopping where it has gone opaque.
 */
const VOLUME_MARCH = /* glsl */ `
  uniform float uOpacity;
  #ifdef MOUTH_JET
  uniform mat4 projectionMatrix;
  #endif
  // how many of the units the volume reckons its thickness in one of the box's units is, along each axis
  uniform vec3 uMetres;
  void main() {
    vec3 ro = uEyeLocal, rd = normalize(vLocal - ro);
    float t0, t1;
    if (!crossBox(ro, rd, BOX_LO, BOX_HI, t0, t1)) discard;
    // keep the face the ray comes in by (outside the box) or the one it leaves by (the eye inside it)
    float here = dot(vLocal - ro, rd);
    if (t0 > 0.0 && here > 0.5 * (t0 + t1)) discard;
    float from = max(t0, 0.0);
    #ifdef VOLUME_SPAN
    // only through what may hold any of it: every step where the fire can be
    if (!VOLUME_SPAN(ro, rd, from, t1)) discard;
    #endif
    float stretch = length(rd * uMetres);
    // steps no shorter than the fire's own detail needs (VOLUME_STEP, in the box's units along this ray):
    // a short way through it takes few, the longest STEPS
    int steps = int(clamp(ceil((t1 - from) / (VOLUME_STEP)), 6.0, float(STEPS)));
    float ds = (t1 - from) / float(steps);
    float t = from + ds * dither();
    vec3 light = vec3(0.0);
    float through = 1.0;
    #ifdef MOUTH_JET
    float depthSum = 0.0;
    #endif
    for (int i = 0; i < STEPS; i++) {
      if (i >= steps) break;
      vec4 m = VOLUME(ro + rd * t);
      if (m.a > 0.0005) {
        float a = 1.0 - exp(-m.a * ds * stretch);
        #ifdef MOUTH_JET
        depthSum += through * a * t;
        #endif
        light += through * a * m.rgb;
        through *= 1.0 - a;
        if (through < 0.02) break;
      }
      t += ds;
    }
    float alpha = (1.0 - through) * uOpacity;
    if (alpha < 0.002) discard;
    #ifdef MOUTH_JET
    // Test against the fire inside the volume, not the box in front of it.
    // On the low dolly the near teeth and the chin must hide the root.
    // In a perspective camera clip W is proportional to distance on this ray.
    float centre = depthSum / (1.0 - through);
    gl_FragDepth = gl_FragCoord.z + 0.5 * projectionMatrix[3].z * gl_FragCoord.w * (here / centre - 1.0);
    // Thin, hot gas adds light without dimming the sky behind it. Retain
    // occlusion in the dense core. The accumulated light is premultiplied.
    alpha *= smoothstep(0.18, 0.96, alpha);
    #endif
    gl_FragColor = vec4(light * uOpacity, alpha);
    #include <colorspace_fragment>
  }
`;

function volumeMaterial(body: string, defines: Record<string, string>, uniforms: Record<string, THREE.IUniform>) {
  return new THREE.ShaderMaterial({
    defines,
    uniforms: { uEyeLocal: { value: new THREE.Vector3() }, uTime: fireTime, uNoise: { value: fireNoise() }, uSeed: { value: 0 }, uOpacity: { value: 1 },
      uMetres: { value: new THREE.Vector3(1, 1, 1) }, ...uniforms },
    vertexShader: VOLUME_VERTEX,
    fragmentShader: VOLUME_COMMON + body + VOLUME_MARCH,
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    // the light gathered is already weighed by how much shows
    premultipliedAlpha: true,
  });
}

/**
 * A ball of fire a unit across (its radius 1); with `uTail` its flame streams back down −z
 * (it flies along +z) into a tail this many radii long.
 */
const BALL_VOLUME = /* glsl */ `
  uniform float uTail;
  #ifdef DRAGON_BREATH
  uniform float uTipScale;
  #endif
  // how fast its flame streams along it, down −z (a ball's flight) or, less than 0, up +z (fire fed into a ball)
  uniform float uStream;
  vec4 ballVolume(vec3 p) {
    float t = uTime + uSeed * 17.0;
    float back = clamp(-p.z, 0.0, uTail);
    // the ball drawn out into a cone of flame behind it
    float girth = 1.0 - 0.72 * back / max(uTail, 0.001);
    #ifdef MOUTH_JET
    // Keep the base narrow inside the teeth, including the rounded back
    // of the volume. The billows only widen once they clear the lips.
    girth *= mix(0.47, 1.0, smoothstep(0.0, 0.26, 1.0 - back / uTail));
    #ifdef DRAGON_BREATH
    // Lengthening the stream must not stretch its round leading edge past the cast.
    p.z = min(p.z, 0.) + max(p.z, 0.) * uTipScale;
    // Let the hot knots travel out of the jaw. All displacement is in
    // jet space so the billows stay frozen when the lens moves past.
    float free = smoothstep(.18,.46,1.-back/uTail);
    float wave = (p.z - t*3.1)*5.7;
    float roll = sin(wave + .61*sin(wave*.63+uSeed)) + .43*sin(2.17*wave);
    float flare = free*(1.-smoothstep(-.4,.84,p.z));
    p.xy -= flare*girth*vec2(.16*sin(.7*wave+uSeed),.19*cos(.63*wave+2.));
    girth *= 1. + flare*(.135*roll+.105*sin(wave*1.6));
    #endif
    #endif
    float d = length(vec3(p.xy, p.z + back)) / girth;
    #ifdef DRAGON_BREATH
    if (d > 1.85) return vec4(0.0);
    #else
    if (d > 1.6) return vec4(0.0);
    #endif
    // streaming back past it in flight, churning over and over at the mouth
    vec3 q = p * 0.95 + uSeed * 31.0 + (uTail > 0.0 ? vec3(0.0, 0.0, t * uStream) : vec3(0.0, -t * 1.1, t * 0.4));
    #ifdef DRAGON_BREATH
    q *= vec3(1.74,1.74,2.1);
    #endif
    vec4 w = noise4(q * 0.45 + vec3(t * 0.35, -t * 0.25, 0.0));
    q += (w.gba - 0.5) * 1.3;
    float n = d > 1.15 ? fbm2(q) : fbm(q);
    // (a firm ball: its noise ruffles the surface, not tearing it into rags)
    float body = 1.0 - d + (n - 0.5) * 0.65;
    #ifdef DRAGON_BREATH
    // A continuous white centre, broken amber folds, then a soft halo.
    // Thin out before the boundaries of the marching box.
    float outer = smoothstep(.35,1.17,d);
    body += free*((n-.5)*(.67+.79*outer) + .17*(w.b-w.g) + .071*roll);
    float fringe = 1.-smoothstep(.72,1.82,d);
    float envelope = 1.-smoothstep(1.13,1.56,max(length(p.xy),p.z));
    float core = smoothstep(.39,.92,body+.2*(w.g-.5));
    float folds = smoothstep(-.15,.42,body);
    vec3 power = mix(vec3(2.32,.125,.006),vec3(3.92,.47,.018),folds);
    power = mix(power,vec3(6.6,4.62,2.7),core);
    return vec4(power,envelope*(.174*fringe + 2.71*folds));
    #elif defined(REX_BREATH)
    // One continuous falloff from a white-hot centre through amber to
    // transparent heated air. Reuse the noisy surface for the glow.
    float fringe = smoothstep(-0.43, 0.12, body);
    float flame = smoothstep(-0.02, 0.48, body);
    float core = smoothstep(0.53, 0.94, body + (n - 0.5) * 0.62);
    vec3 power = mix(vec3(2.35, 0.21, 0.008), vec3(3.55, 0.49, 0.023), flame);
    power = mix(power, vec3(5.8, 3.8, 2.05), core);
    return vec4(power, 0.12 * fringe + 2.85 * flame);
    #else
    float thick = smoothstep(0.0, 0.25, body);
    float heat = 0.25 + 1.35 * smoothstep(0.0, 0.85, body) - 0.2 * back / max(uTail, 0.001) + (n - 0.5) * 0.7;
    // dark rags of soot through its outer billows
    float soot = (1.0 - smoothstep(0.32, 0.47, n)) * (1.0 - smoothstep(0.25, 0.75, body)) * 0.8;
    return vec4(mix(fireLight(heat), SOOT, soot), thick * 5.5);
    #endif
  }
  #define VOLUME ballVolume
  bool ballSpan(vec3 ro, vec3 rd, inout float from, inout float to) {
    if (uTail > 0.0) return true;
    float a, b;
    if (!crossSphere(ro, rd, vec3(0.0), 1.6, a, b)) return false;
    from = max(from, a); to = min(to, b);
    return to > from;
  }
  #define VOLUME_SPAN ballSpan
  #define VOLUME_STEP 0.1
`;

/**
 * A burst a unit across at its widest: billows swelling out from the middle with `uAge` (0 → 1),
 * white hot, cooling through orange to dark red and (with `uSmoke`) to smoke as they spread and rise.
 * Below `uFloor` (in the same units) is the ground.
 */
const BURST_VOLUME = /* glsl */ `
  uniform float uAge;
  uniform float uSmoke;
  uniform float uFloor;
  // How far its billows reach (in the box's units) and where their middle is, at age. A burst swells out
  // and rises as it cools; the flash a pillar bursts out of (uSmoke 0) swells white in a blink, holds a third of a second, then, as the
  // pillar rises out of it, shrinks and goes up into it. (flashTop in TS follows these: keep them in step.)
  float burstReach(float age) {
    float swell = 1.0 - pow(1.0 - min(age / 0.1, 1.0), 3.0);
    float flash = (0.3 + 0.62 * swell) * (1.0 - 0.85 * smoothstep(0.32, 0.72, age));
    return mix(flash, 0.36 + 0.56 * (1.0 - pow(1.0 - age, 3.0)), uSmoke);
  }
  vec3 burstMiddle(float age) {
    // (the flash pressed into the ground, half of it showing, till it goes up)
    return vec3(0.0, mix(-0.22 + 0.62 * smoothstep(0.32, 0.72, age), 0.18 * age * age, uSmoke), 0.0);
  }
  vec4 burstVolume(vec3 p) {
    if (p.y < uFloor) return vec4(0.0);
    float age = uAge;
    float t = uTime + uSeed * 13.0;
    float reach = burstReach(age);
    vec3 c = burstMiddle(age);
    // smoke rises as a cone: pinched at the foot, wider and higher up. The flash (uSmoke 0) stays a ball.
    vec3 ps = p - c;
    float coneUp = clamp(ps.y / max(reach, 0.001) * 0.5 + 0.5, 0.0, 1.0);
    ps.xz /= max(mix(1.0, mix(0.46, 1.22, coneUp), uSmoke), 0.25);
    ps.y -= uSmoke * reach * 0.24;
    float d = length(ps) / reach;
    if (d > 1.5) return vec4(0.0);
    // (uSmoke 0: the flash a pillar is to burst out of — rounder, white hot, gone into the pillar)
    float bubble = 1.0 - uSmoke;
    // the billows grow with it: the same lumps further out
    vec3 q = (p - c) / reach * 1.6 + uSeed * 23.0 + vec3(0.0, -t * 0.25, 0.0);
    vec4 w = noise4(q * 0.5 + vec3(0.0, -t * 0.2, t * 0.1));
    q += (w.gba - 0.5) * 1.2;
    float n = d > 1.1 ? fbm2(q) : fbm(q);
    // billowy: the lumps rounded, the clefts between them sharp
    float billow = 1.0 - abs(n * 2.0 - 1.0);
    float body = 1.0 - d + ((billow - 0.55) * (0.55 + 0.4 * age) + (n - 0.5) * 0.5) * (1.0 - 0.55 * bubble);
    // a burst burns out from the middle as it spreads
    body -= smoothstep(0.35, 1.0, age) * (1.0 - smoothstep(0.0, 0.55, d)) * 0.5 * uSmoke;
    float thick = smoothstep(0.0, 0.4, body) * (1.0 - smoothstep(mix(0.62, 0.49, bubble), mix(1.0, 0.79, bubble), age));
    // how hot it burns through its life: a burst cools from the start; the bubble flashes white as it swells
    // (a fast swell), then burns on as fire
    float glow = mix(1.25 - 1.1 * pow(age, 0.7), 1.3 + 0.5 * smoothstep(0.0, 0.05, age) - 0.75 * smoothstep(0.12, 0.45, age) - 0.8 * smoothstep(0.45, 0.95, age), bubble);
    float heat = glow * (0.35 + 0.95 * smoothstep(0.0, 0.9, body)) + (n - 0.5) * mix(0.8, 0.45, bubble);
    float soot = (1.0 - smoothstep(0.3, 0.46, n)) * (1.0 - smoothstep(0.2, 0.7, body)) * 0.75 * (1.0 - bubble * (1.0 - smoothstep(0.2, 0.6, age)));
    vec3 fire = mix(fireLight(heat), SOOT, soot);
    // what has cooled is smoke, lit from the fire below it
    float smoke = uSmoke * (1.0 - smoothstep(0.22, 0.5, heat));
    #ifdef AMBER_FIRE
    vec3 ash = mix(vec3(0.039, 0.029, 0.032), vec3(0.38, 0.053, 0.006), smoothstep(0.09, 0.48, heat));
    vec3 color = mix(fire, ash, smoke);
    #else
    vec3 color = mix(fire, vec3(0.16, 0.15, 0.145) + fireLight(0.45) * 0.06, smoke);
    #endif
    float density = thick * mix(mix(2.4, 0.0, (1.0 - uSmoke) * (1.0 - smoothstep(0.12, 0.4, heat))), 1.45, smoke) * 1.9;
    return vec4(color, density);
  }
  #define VOLUME burstVolume
  bool burstSpan(vec3 ro, vec3 rd, inout float from, inout float to) {
    float a, b;
    if (!crossSphere(ro, rd, burstMiddle(uAge), burstReach(uAge) * 1.5, a, b)) return false;
    from = max(from, a); to = min(to, b);
    if (rd.y < 0.0) to = min(to, (uFloor - ro.y) / rd.y);
    return to > from;
  }
  #define VOLUME_SPAN burstSpan
  #define VOLUME_STEP 0.075
`;

/**
 * A pillar in metres, its foot at the origin: a column `uJet` round pouring up to `uHeight`, a rolling ring
 * `uRing` round (its tube `uTube` thick) with a dome over it, its middle at `uHead`. `uSink` 0 → 1: the
 * column burns out from the ground up, fire to the last; the head turns to smoke patch by patch and drifts up,
 * spreading and thinning till it is gone.
 */
const PILLAR_VOLUME = /* glsl */ `
  uniform vec3 uSize;
  uniform float uHeight;
  uniform float uJet;
  uniform float uRing;
  uniform float uTube;
  uniform float uCap;
  uniform float uSink;
  uniform float uBase;
  uniform float uHead;
  vec4 pillarVolume(vec3 unit) {
    vec3 p = unit * uSize;
    if (p.y < 0.0) return vec4(0.0);
    float t = uTime + uSeed * 11.0;
    float r = length(p.xz);
    float y = p.y;
    float body = -1.0, n = 0.5, heat = 0.0;
    // which it is: the column (0) or the head (1)
    float head = 0.0;
    // the column: spread at the foot, swelling as the fire pours up it
    // (rising out of a flash rather than the ground: narrow where it comes out of it, no spread at its foot)
    float rooted = smoothstep(0.0, uJet * 0.5, uBase);
    float spread = 1.0 + 1.1 * exp(-y / (uJet * 1.1)) * (1.0 - rooted);
    spread *= mix(1.0, 0.45 + 0.55 * smoothstep(uBase - uJet, uBase + uJet * 3.0, y), rooted);
    float girth = uJet * spread * (1.0 + 0.05 * sin(y / uJet * 1.6 - t * 7.0));
    // once it is smoke, a cone: narrow off the ground, wider as it climbs, instead of one thick oval
    girth *= mix(1.0, 0.58 + 0.95 * smoothstep(0.0, max(uHeight, 1.0), y), smoothstep(0.18, 0.62, uSink));
    // the head: a ring rolling outward over itself, a dome on top
    if (uCap > 0.0 && abs(y - uHead) < uTube * 2.4 && r < uRing + uTube * 2.4) {
      vec2 tube = vec2(r - uRing, y - uHead);
      float domeR = length(vec3(p.x, (y - uHead - uTube * 0.25) * uRing / (uTube * 1.45), p.z)) / (uRing * 0.92);
      // (nothing of it here whatever the noise: no need to sample it)
      if (max(2.7 - length(tube) / uTube, 2.5 - domeR) * uCap > 0.8) {
      // the roll: the point turned back round the tube, so the noise on it rolls with the ring
      float a = t * 1.8, ca = cos(a), sa = sin(a);
      vec2 rolled = vec2(ca * tube.x - sa * tube.y, sa * tube.x + ca * tube.y);
      vec2 outward = r > 0.001 ? p.xz / r : vec2(1.0, 0.0);
      vec3 q = vec3(outward * (uRing + rolled.x), rolled.y) / uTube * 1.1 + uSeed * 7.0;
      vec4 w = noise4(q * 0.5 + vec3(t * 0.2, 0.0, -t * 0.15));
      q += (w.gba - 0.5) * 1.6;
      float m = fbm(q);
      float ring = 1.0 - length(tube) / uTube + (m - 0.5) * 1.4;
      float dome = 1.0 - domeR + (m - 0.5) * 1.0;
      float cap = (max(ring, dome) + 1.0) * uCap - 1.0;
      if (cap > body) {
        body = cap; n = m; head = 1.0;
        // hottest where the column pours into it, cooler and darker round its rolling outside
        heat = 0.28 + 0.9 * smoothstep(0.0, 1.0, cap) + 0.25 * (1.0 - smoothstep(0.0, uRing, r)) - 0.25 * smoothstep(0.0, uTube, tube.y);
      }
      }
    }
    // (deep in the head the column is lost in it: not worked out)
    // (nor below where it has burnt out up to)
    float burnt = mix(uBase, uHeight + uTube, smoothstep(0.0, 0.8, uSink));
    if (body < 0.7 && r < girth * 1.7 && y < uHeight + uTube && y > burnt - uJet) {
      vec3 q = vec3(p.x / uJet, y / uJet * 0.6 - t * 2.6, p.z / uJet) * 1.0 + uSeed * 19.0;
      vec4 w = noise4(q * 0.5 + vec3(0.0, -t * 0.6, 0.0));
      q += (w.gba - 0.5) * 1.8;
      float nj = fbm(q);
      float jet = 1.0 - r / girth + (nj - 0.5) * 1.3;
      jet = min(jet, (uHeight + uTube * 0.4 - y) / uJet);
      if (jet > body) { body = jet; n = nj; head = 0.0; heat = 0.3 + 1.0 * smoothstep(0.0, 1.0, jet) - 0.15 * y / max(uHeight, 1.0); }
    }
    if (body < -0.2) return vec4(0.0);
    heat += (n - 0.5) * 0.7;
    float thick = smoothstep(0.0, 0.45, body);
    if (head < 0.5) {
      // the column: out of the middle of the burst, burning out from below; a ragged soft edge where it
      // has gone to, the fire just above it dying down dark red
      float edge = y + (n - 0.5) * uJet * 1.4;
      thick *= smoothstep(burnt, burnt + uJet * mix(1.8, 0.7, rooted), edge);
      heat -= 0.45 * smoothstep(0.0, 0.1, uSink) * (1.0 - smoothstep(burnt, burnt + uJet * 4.5, edge));
    }
    // the head: patch by patch to smoke
    float smoke = head * smoothstep(0.08, 0.55, uSink + (n - 0.5) * 0.45);
    heat *= 1.0 - smoke;
    float soot = (1.0 - smoothstep(0.3, 0.46, n)) * (1.0 - smoothstep(0.15, 0.6, body)) * 0.7;
    // smoke: its billows paler where they bulge out, darker in the clefts; warm where fire still glows in it
    vec3 smokeColor = vec3(0.17, 0.16, 0.155) * (0.8 + 0.9 * n) + fireLight(0.55) * 0.05 * (1.0 - smoke);
    vec3 color = mix(mix(fireLight(heat), SOOT, soot), smokeColor, smoke);
    // smoke thinner than the fire, softer at its edges, thinning as it drifts and all gone by the end.
    // thick enough to hide a scorch stain the same as the ground under it, not so black the stain shows first
    thick = mix(thick, smoothstep(0.0, 1.0, body), smoke);
    float density = thick * mix(2.2, 0.48 * (1.0 - smoothstep(0.45, 0.83, uSink)), smoke);
    return vec4(color, density / uJet * 2.4);
  }
  #define VOLUME pillarVolume
  bool pillarSpan(vec3 ro, vec3 rd, inout float from, inout float to) {
    // (in metres the ray is ro + rd t with the same t)
    vec3 o = ro * uSize, d = rd * uSize;
    float lo = 1e9, hi = -1e9, a, b;
    if (crossCylinder(o, d, uJet * 1.9, 0.0, uHeight + uTube, a, b)) { lo = min(lo, a); hi = max(hi, b); }
    if (crossCylinder(o, d, uJet * 3.8, 0.0, uJet * 3.5, a, b)) { lo = min(lo, a); hi = max(hi, b); }
    if (uCap > 0.0 && crossCylinder(o, d, uRing + uTube * 2.4, uHead - uTube * 2.4, uHead + uTube * 2.4, a, b)) { lo = min(lo, a); hi = max(hi, b); }
    from = max(from, lo); to = min(to, hi);
    return to > from;
  }
  #define VOLUME_SPAN pillarSpan
  // (a quarter of the column's girth, in metres, over how many metres one unit of the box is along the ray)
  #define VOLUME_STEP (uJet * 0.26 / stretch)
`;

// the boxes, each its volume's own frame
const ballBox = new THREE.BoxGeometry(3.2, 3.2, 3.2);
const TAIL = 4.2;
const flightBox = new THREE.BoxGeometry(3.2, 3.2, TAIL + 3.2).translate(0, 0, -TAIL / 2);
// (as far as the billows can reach at their widest: 1.5 × 0.92 of the unit the burst is drawn in)
const burstBox = new THREE.BoxGeometry(2.9, 2.9, 2.9);
const pillarBox = new THREE.BoxGeometry(2, 1, 2).translate(0, 0.5, 0);

function ballMaterial(tail: number, steps: number, stream = 5.5) {
  const half = 1.6;
  return volumeMaterial(BALL_VOLUME, {
    STEPS: String(steps),
    BOX_LO: `vec3(${-half}, ${-half}, ${(-half - tail).toFixed(2)})`, BOX_HI: `vec3(${half}, ${half}, ${half})`,
  }, { uTail: { value: tail }, uStream: { value: stream } });
}

let sharedFlight: THREE.ShaderMaterial | null = null;
let sharedCharge: THREE.ShaderMaterial | null = null;
let sharedFeed: THREE.ShaderMaterial | null = null;

/** Individually clocked flame for a shot that can freeze while its camera still moves. */
export function cinematicFlame(seed: number, feed = false) {
  const material = ballMaterial(TAIL, feed ? 24 : 40, -5.5);
  material.defines.MOUTH_JET = 1;
  if (feed) material.defines.REX_BREATH = 1;
  else {
    material.defines.DRAGON_BREATH = 1;
    material.uniforms.uTipScale = { value: 1 };
  }
  material.uniforms.uTime = { value: 0 };
  material.uniforms.uSeed.value = seed;
  const mesh = new THREE.Mesh(flightBox, material);
  mesh.onBeforeRender = beforeVolume;
  mesh.userData.shared = true;
  return mesh;
}

/**
 * The fire a mouth feeds into the ball growing at it: a short stream of flame, its round end deep in the ball,
 * narrowing back down −z to the jaws, flowing in. One unit of scale is a fireball's radius 1; set it in the
 * ball's group (it rides with it, untouched by any wind), aim its +z from the mouth at the ball.
 */
export function chargeFeed(seed: number) {
  const material = (sharedFeed ??= ballMaterial(TAIL, 24, -5.5));
  const feed = new THREE.Mesh(flightBox, material);
  feed.onBeforeRender = function (renderer, scene, camera) {
    material.uniforms.uSeed.value = seed;
    beforeVolume.call(this as THREE.Mesh, renderer, scene, camera);
  };
  return feed;
}

/**
 * A fireball's shape, one unit of scale: a ball of churning fire `radius` across (child 0; child 1 is an empty
 * place kept for what scales a glow round it). In flight (no `chargeSeed`) its flame streams back behind it down −z;
 * growing at a mouth (`chargeSeed`) it churns in place. Every fireball shares its materials.
 */
export function fireBall(radius: number, chargeSeed?: number, clock?: { value: number }) {
  const group = new THREE.Group();
  const charging = chargeSeed !== undefined;
  const material = clock ? ballMaterial(charging ? 0 : TAIL, charging ? 32 : 40)
    : charging ? (sharedCharge ??= ballMaterial(0, 32)) : (sharedFlight ??= ballMaterial(TAIL, 40));
  if (clock) {
    material.uniforms.uTime = clock;
    material.defines.AMBER_FIRE = 1;
  }
  const core = new THREE.Mesh(charging ? ballBox : flightBox, material);
  core.userData.shared = true;
  // (its fire a little within the radius it is given)
  core.scale.setScalar(radius * 0.85);
  core.onBeforeRender = function (renderer, scene, camera) {
    material.uniforms.uSeed.value = chargeSeed ?? 0.37;
    beforeVolume.call(this as THREE.Mesh, renderer, scene, camera);
  };
  group.add(core, new THREE.Object3D());
  return group;
}

/** How many times a fireball's radius its burst reaches at its widest. */
const BURST_REACH = 2.0;
/**
 * How far through its burning out (sink 0 → 1) a pillar is all gone: the smoke its head turns to thins away
 * by then (see pillarVolume), a quarter sooner than it once did.
 */
export const PILLAR_GONE = 0.83;
/** The share of its life by which the flash a pillar bursts out of has gone up into it (see burstReach). */
export const FLASH_GONE = 0.72;
/** The white flash a pillar bursts out of swells this much bigger than a burst on its own. */
const FLASH_SHARE = 1.62;

/**
 * How far above its middle a white flash (a `FireBurst` with no smoke) of a fireball `radius` round shows its
 * top at `t` (0 → 1) of its life (m): a pillar drawn over it starts there, so that it rises out of the middle of
 * it and not from behind it.
 */
export function flashTop(radius: number, t: number) {
  const scale = radius * BURST_REACH * FLASH_SHARE;
  // (as the shader swells and shrinks it: see burstReach, burstMiddle)
  const swell = 1 - Math.pow(1 - Math.min(t / 0.1, 1), 3);
  const going = THREE.MathUtils.smoothstep(t, 0.32, 0.72);
  return (-0.22 + 0.62 * going + (0.3 + 0.62 * swell) * (1 - 0.85 * going) * 0.9) * scale;
}

/** A fireball's burst: billows of fire swelling out of where it struck, cooling as they spread. */
export class FireBurst {
  readonly group = new THREE.Group();
  private material: THREE.ShaderMaterial;
  private core: THREE.Mesh;

  /** `smoke`: 0 → 1 how far what cools turns to smoke (none where a pillar of fire rises through it) */
  constructor(seed = Math.random(), smoke = 1, palette: 'game' | 'amber' = 'game') {
    this.material = volumeMaterial(BURST_VOLUME, { STEPS: '44', BOX_LO: 'vec3(-1.45)', BOX_HI: 'vec3(1.45)' },
      { uAge: { value: 0 }, uSmoke: { value: smoke }, uFloor: { value: -2 } });
    this.material.uniforms.uSeed.value = seed;
    if (palette === 'amber') {
      this.material.defines.AMBER_FIRE = 1;
      this.material.uniforms.uTime = { value: 0 };
    }
    this.core = new THREE.Mesh(burstBox, this.material);
    this.core.onBeforeRender = beforeVolume;
    // (over the pillar rising out of it: its billows in front of the column's foot)
    this.core.renderOrder = 14;
    this.group.add(this.core);
  }

  /**
   * `radius`: the ball's own (m); `t` 0 → 1 through the burst;
   * `floor`: how far below the group's origin the ground is (m), if it is near.
   */
  set(radius: number, t: number, floor = Infinity) {
    // (the white flash a pillar bursts out of is bigger than a burst on its own)
    const reach = radius * BURST_REACH * (this.material.uniforms.uSmoke.value > 0.5 ? 1 : FLASH_SHARE);
    this.core.scale.setScalar(reach);
    this.material.uniforms.uAge.value = Math.min(1, Math.max(0, t));
    if (this.material.defines.AMBER_FIRE) this.material.uniforms.uTime.value = t;
    this.material.uniforms.uFloor.value = Math.max(-2, -floor / reach);
  }

  dispose() {
    this.group.removeFromParent();
    this.material.dispose();
  }
}

/** A pillar of fire: a column pouring up out of the ground into a rolling mushroom head of fire. */
export class FirePillarFx {
  readonly group = new THREE.Group();
  private volume: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;

  constructor(seed = Math.random()) {
    const material = volumeMaterial(PILLAR_VOLUME, { STEPS: '48', BOX_LO: 'vec3(-1.0, 0.0, -1.0)', BOX_HI: 'vec3(1.0)' }, {
      uSize: { value: new THREE.Vector3(1, 1, 1) }, uHeight: { value: 1 }, uJet: { value: 1 }, uRing: { value: 1 }, uTube: { value: 1 },
      uCap: { value: 1 }, uSink: { value: 0 }, uBase: { value: 0 }, uHead: { value: 1 },
    });
    material.uniforms.uSeed.value = seed;
    this.volume = new THREE.Mesh(pillarBox, material);
    this.volume.onBeforeRender = beforeVolume;
    // (over the burst it rises out of: its foot starts where the flash's top is, see flashTop)
    this.volume.renderOrder = 15;
    this.group.add(this.volume);
  }

  /**
   * `height`: the column now (m); `width` (m); `rise` 0 → 1 as it climbs;
   * `sink` 0 → 1 as it burns out (the column from the ground up, the head to smoke); `base`: how high it starts (m), hidden below that
   * in the burst it rises through.
   */
  set(height: number, width: number, rise: number, sink: number, base = 0) {
    const u = this.volume.material.uniforms;
    const jet = width * 0.25;
    // (turned to smoke, the head drifts up, spreading as it thins)
    const ring = width * 1.15 * (0.44 + 0.36 * rise) * (1 + 0.1 * sink / PILLAR_GONE);
    const lift = width * 0.5 * THREE.MathUtils.smoothstep(sink, 0.1, PILLAR_GONE);
    const tube = ring * 0.5;
    // the head opens as it gets up there
    const cap = THREE.MathUtils.smoothstep(rise, 0.15, 0.7);
    this.volume.visible = height > 1;
    const across = Math.max(jet * 2.3, ring + tube * 2.3);
    const top = height + lift + tube * 2.4;
    this.volume.scale.set(across, top, across);
    (u.uSize.value as THREE.Vector3).set(across, top, across);
    (u.uMetres.value as THREE.Vector3).set(across, top, across);
    u.uHeight.value = height;
    u.uHead.value = height + lift;
    u.uJet.value = jet;
    u.uRing.value = ring * Math.max(0.35, cap);
    u.uTube.value = tube * Math.max(0.35, cap);
    u.uCap.value = cap;
    u.uSink.value = sink;
    u.uBase.value = base;
  }

  dispose() {
    this.group.removeFromParent();
    this.volume.material.dispose();
  }
}
