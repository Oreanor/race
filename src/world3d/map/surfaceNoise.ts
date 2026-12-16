import * as THREE from 'three';

// Fits four times into the ground grain's 576 m origin wrap. Use one filtered
// sample in place of several octaves of value noise on every visible surface.
export const SURFACE_REPEAT = 144;
const SIZE = 256;
let texture: THREE.DataTexture | undefined;

/** R: broad tone, GB: slopes for the lawn's lighting, A: short wear / variation. */
export function surfaceNoise() {
  if (texture) return texture;
  const data = new Uint8Array(SIZE * SIZE * 4);
  let seed = 7501;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed >>> 24;
  };
  // Sample a periodic lattice with smooth interpolation, once at startup.
  const field = (count: number) => {
    const values = Uint8Array.from({ length: count * count }, random);
    const out = new Float32Array(SIZE * SIZE);
    const smooth = (f: number) => f * f * (3 - 2 * f);
    for (let z = 0; z < SIZE; z++) {
      const v = z * count / SIZE, j = Math.floor(v), t = smooth(v - j);
      const a = j * count, b = ((j + 1) % count) * count;
      for (let x = 0; x < SIZE; x++) {
        const u = x * count / SIZE, i = Math.floor(u), k = (i + 1) % count, s = smooth(u - i);
        const left = values[a + i] * (1 - t) + values[b + i] * t;
        const right = values[a + k] * (1 - t) + values[b + k] * t;
        out[z * SIZE + x] = left + (right - left) * s;
      }
    }
    return out;
  };
  const broad = field(9), medium = field(32), small = field(96);
  const slope = (a: number, b: number) => Math.round(127.5 + (medium[b] - medium[a]) * 0.85 + (small[b] - small[a]) * 0.18);
  for (let z = 0; z < SIZE; z++) for (let x = 0; x < SIZE; x++) {
    const i = z * SIZE + x;
    data[i * 4] = Math.round(broad[i] * 0.78 + medium[i] * 0.22);
    data[i * 4 + 1] = slope(z * SIZE + ((x + 1) % SIZE), z * SIZE + ((x + SIZE - 1) % SIZE));
    data[i * 4 + 2] = slope(((z + 1) % SIZE) * SIZE + x, ((z + SIZE - 1) % SIZE) * SIZE + x);
    data[i * 4 + 3] = Math.round(medium[i] * 0.48 + small[i] * 0.52);
  }
  texture = new THREE.DataTexture(data, SIZE, SIZE);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}
