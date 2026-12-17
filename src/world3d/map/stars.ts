import * as THREE from 'three';
import { seededRandom } from './sharedRandom.ts';

// The night sky's stars. The bright ones are real (right ascension in hours, declination in
// degrees, magnitude, colour index B−V), so the constellations are there to be found; the faint
// ones are strewn at the real sky's density, thicker along the Milky Way. The whole sphere turns
// with the place's sidereal time.

const BRIGHT = [
  // Orion
  5.919, 7.41, 0.5, 1.85, 5.242, -8.2, 0.13, -0.03, 5.419, 6.35, 1.64, -0.22, 5.533, -0.3, 2.23, -0.22, 5.604, -1.2, 1.69, -0.18,
  5.679, -1.94, 1.77, -0.21, 5.796, -9.67, 2.06, -0.17, 5.585, 9.93, 3.33, -0.18, 5.588, -5.91, 2.77, -0.24,
  // Canis Major and Minor, Lepus
  6.752, -16.72, -1.46, 0, 6.378, -17.96, 1.98, -0.23, 6.977, -28.97, 1.5, -0.21, 7.14, -26.39, 1.84, 0.68, 7.402, -29.3, 2.45, -0.08,
  7.655, 5.22, 0.34, 0.42, 7.453, 8.29, 2.9, -0.09, 5.545, -17.82, 2.58, 0.21, 5.471, -20.76, 2.84, 0.82,
  // Taurus with the Pleiades
  4.599, 16.51, 0.85, 1.54, 5.438, 28.61, 1.65, -0.13, 5.627, 21.14, 3.0, -0.19, 4.478, 15.87, 3.4, 0.18, 4.33, 15.63, 3.65, 0.99,
  4.477, 19.18, 3.53, 1.01, 4.382, 17.54, 3.76, 0.98, 3.791, 24.11, 2.87, -0.09, 3.819, 24.05, 3.63, -0.09, 3.748, 24.11, 3.7, -0.11,
  3.763, 24.37, 3.87, -0.07, 3.772, 23.95, 4.18, -0.06, 3.753, 24.47, 4.3, -0.11,
  // Gemini, Auriga
  7.577, 31.89, 1.58, 0.03, 7.755, 28.03, 1.14, 1, 6.629, 16.4, 1.93, 0, 6.383, 22.51, 2.88, 1.64, 6.732, 25.13, 2.98, 1.4,
  7.335, 21.98, 3.53, 0.34, 6.248, 22.51, 3.28, 1.6, 7.068, 20.57, 3.79, 0.79, 5.278, 46, 0.08, 0.8, 5.992, 44.95, 1.9, 0.03, 5.995, 37.21, 2.62, -0.08,
  4.95, 33.17, 2.69, 1.53, 5.033, 43.82, 2.99, 0.54,
  // Ursa Major and Minor
  11.062, 61.75, 1.79, 1.07, 11.031, 56.38, 2.37, -0.02, 11.897, 53.69, 2.44, 0, 12.257, 57.03, 3.31, 0.08, 12.9, 55.96, 1.77, -0.02,
  13.399, 54.93, 2.04, 0.02, 13.792, 49.31, 1.86, -0.19, 8.987, 48.04, 3.14, 0.19, 9.548, 51.68, 3.17, 0.46, 10.372, 41.5, 3.05, 1.59, 11.308, 33.09, 3.48, 1.4,
  2.53, 89.26, 1.98, 0.6, 14.845, 74.16, 2.08, 1.47, 15.345, 71.83, 3.05, 0.05, 15.734, 77.79, 4.32, 0.04, 16.766, 82.04, 4.23, 0.89, 17.537, 86.59, 4.36, 0.02,
  // Cassiopeia, Cepheus, Perseus
  0.153, 59.15, 2.27, 0.34, 0.675, 56.54, 2.23, 1.17, 0.945, 60.72, 2.47, -0.15, 1.43, 60.24, 2.68, 0.13, 1.907, 63.67, 3.38, -0.15,
  21.31, 62.59, 2.51, 0.22, 22.828, 66.2, 3.52, 1.05, 23.656, 77.63, 3.21, 1.03, 3.405, 49.86, 1.79, 0.48, 3.136, 40.96, 2.12, -0.05,
  3.08, 53.51, 2.93, 0.7, 3.715, 47.79, 3.01, -0.13, 3.964, 40.01, 2.89, -0.18, 3.902, 31.88, 2.85, 0.12,
  // Andromeda, Pegasus, Aries, Cetus
  0.14, 29.09, 2.06, -0.11, 1.162, 35.62, 2.06, 1.58, 2.065, 42.33, 2.26, 1.37, 23.063, 28.08, 2.42, 1.67, 23.079, 15.21, 2.49, -0.04,
  0.221, 15.18, 2.83, -0.23, 21.736, 9.88, 2.39, 1.53, 22.717, 30.22, 2.94, 0.86, 2.12, 23.46, 2, 1.15, 1.911, 20.81, 2.64, 0.13,
  0.727, -17.99, 2.02, 1.02, 3.038, 4.09, 2.53, 1.64,
  // Cygnus, Lyra, Aquila
  20.69, 45.28, 1.25, 0.09, 20.37, 40.26, 2.2, 0.68, 20.77, 33.97, 2.46, 1.03, 19.75, 45.13, 2.87, -0.03, 19.512, 27.96, 3.08, 1.13,
  18.616, 38.78, 0.03, 0, 18.835, 33.36, 3.45, 0, 18.982, 32.69, 3.24, -0.05, 19.846, 8.87, 0.77, 0.22, 19.771, 10.61, 2.72, 1.52, 19.922, 6.41, 3.71, 0.86,
  19.09, 13.86, 2.99, 0.01, 20.189, -0.82, 3.23, -0.07, 19.425, 3.11, 3.36, 0.32,
  // Leo, Virgo, Boötes, Corona Borealis, Hercules, Corvus, Hydra
  10.14, 11.97, 1.35, -0.11, 11.818, 14.57, 2.14, 0.09, 10.333, 19.84, 2.08, 1.15, 11.235, 20.52, 2.56, 0.12, 9.764, 23.77, 2.98, 0.8, 10.278, 23.42, 3.44, 0.31,
  11.237, 15.43, 3.34, -0.01, 10.122, 16.76, 3.49, -0.03, 13.42, -11.16, 0.97, -0.23, 12.694, -1.45, 2.74, 0.36, 13.036, 10.96, 2.83, 0.94,
  14.261, 19.18, -0.05, 1.23, 14.75, 27.07, 2.37, 0.97, 13.911, 18.4, 2.68, 0.58, 14.535, 38.31, 3.03, 0.19, 15.032, 40.39, 3.5, 0.97, 15.258, 33.31, 3.47, 0.95,
  15.578, 26.71, 2.23, -0.02, 15.464, 29.11, 3.68, 0.28, 15.712, 26.3, 3.84, 0, 16.688, 31.6, 2.81, 0.65, 16.504, 21.49, 2.77, 0.94, 16.715, 38.92, 3.53, 0.92,
  17.005, 30.93, 3.92, -0.01, 12.263, -17.54, 2.59, -0.11, 12.573, -23.4, 2.65, 0.89, 12.498, -16.52, 2.95, -0.05, 12.169, -22.62, 3, 1.33, 9.46, -8.66, 1.98, 1.44,
  // Draco, Ophiuchus
  17.943, 51.49, 2.23, 1.52, 17.507, 52.3, 2.79, 0.98, 16.4, 61.51, 2.74, 0.91, 14.073, 64.38, 3.65, -0.05, 17.582, 12.56, 2.08, 0.15, 17.173, -15.72, 2.43, 0.06,
  // Scorpius, Sagittarius, Libra
  16.49, -26.43, 1.06, 1.83, 16.005, -22.62, 2.32, -0.12, 16.091, -19.81, 2.62, -0.07, 15.981, -26.11, 2.89, -0.19, 16.836, -34.29, 2.29, 1.15,
  17.622, -43, 1.87, 0.4, 17.56, -37.1, 1.63, -0.22, 17.708, -39.03, 2.41, -0.22, 17.512, -37.3, 2.69, -0.22, 16.864, -38.05, 3.08, -0.2, 17.203, -43.24, 3.33, 0.41,
  18.403, -34.38, 1.85, -0.03, 18.921, -26.3, 2.05, -0.22, 19.044, -29.88, 2.6, 0.08, 18.35, -29.83, 2.7, 1.38, 18.466, -25.42, 2.81, 1.04, 18.761, -26.99, 3.17, -0.11,
  19.116, -27.67, 3.32, 1.19, 18.097, -30.42, 2.99, 1, 14.848, -16.04, 2.75, 0.15, 15.283, -9.38, 2.61, -0.11,
  // the south: Crux, Centaurus, Carina, Vela, Puppis, Eridanus, Grus, Pavo, Triangulum Australe, Piscis Austrinus, Capricornus
  12.443, -63.1, 0.77, -0.24, 12.795, -59.69, 1.25, -0.23, 12.519, -57.11, 1.63, 1.59, 12.252, -58.75, 2.8, -0.23, 14.66, -60.83, -0.27, 0.71, 14.064, -60.37, 0.61, -0.23,
  14.111, -36.37, 2.06, 1.01, 12.692, -48.96, 2.17, -0.01, 6.399, -52.7, -0.74, 0.15, 9.22, -69.72, 1.68, 0, 8.375, -59.51, 1.86, 1.28, 9.285, -59.28, 2.25, 0.18,
  8.159, -47.34, 1.78, -0.22, 8.745, -54.71, 1.96, 0.04, 9.133, -43.43, 2.21, 1.66, 8.06, -40, 2.25, -0.26, 1.629, -57.24, 0.46, -0.16, 5.131, -5.09, 2.79, 0.13,
  22.137, -46.96, 1.74, -0.13, 22.711, -46.88, 2.1, 1.6, 20.427, -56.74, 1.94, -0.2, 16.811, -69.03, 1.92, 1.44, 22.961, -29.62, 1.16, 0.09, 21.784, -16.13, 2.87, 0.29,
  21.526, -5.57, 2.91, 0.83, 22.096, -0.32, 2.96, 0.98, 0.438, -42.31, 2.39, 1.09,
];
const FAINT = 9000;
/** the naked eye's limit under a wild sky */
export const FAINTEST = 6.5;

const rad = Math.PI / 180;
const onSphere = (ra: number, dec: number) => [Math.cos(dec) * Math.cos(ra), Math.cos(dec) * Math.sin(ra), Math.sin(dec)] as const;

/** Rows: toward the galaxy's centre, along its plane, its north pole (equatorial axes, J2000). */
export const GALACTIC = (() => {
  const centre = new THREE.Vector3(...onSphere(266.405 * rad, -28.936 * rad));
  const pole = new THREE.Vector3(...onSphere(192.859 * rad, 27.128 * rad));
  const along = new THREE.Vector3().crossVectors(pole, centre).normalize();
  return new THREE.Matrix3().set(centre.x, centre.y, centre.z, along.x, along.y, along.z, pole.x, pole.y, pole.z);
})();

/** Equatorial axes → scene axes (x east, y up, z south) for a sidereal angle and a latitude (radians). */
export function skyTurn(sidereal: number, lat: number, out = new THREE.Matrix3()) {
  const s = Math.sin(sidereal), c = Math.cos(sidereal), sp = Math.sin(lat), cp = Math.cos(lat);
  return out.set(-s, c, 0, cp * c, cp * s, sp, sp * c, sp * s, -cp);
}

/** Directions (equatorial axes), magnitudes and colours of every star; the same on every machine. */
export function starField() {
  const real = BRIGHT.length / 4, count = real + FAINT;
  const position = new Float32Array(count * 3), magnitude = new Float32Array(count), tint = new Float32Array(count * 3);
  const random = seededRandom(1746);
  const back = GALACTIC.clone().transpose();
  const v = new THREE.Vector3();
  const put = (i: number, mag: number, bv: number) => {
    position.set([v.x, v.y, v.z], i * 3);
    magnitude[i] = mag;
    // blue-white through white to orange, a little stronger than the eye has it
    const t = THREE.MathUtils.clamp((bv + 0.2) / 1.9, 0, 1);
    tint.set([0.72 + 0.5 * Math.min(1, t * 1.6), 0.84 + 0.12 * t - 0.2 * Math.max(0, t - 0.5), 1.18 - 0.78 * t], i * 3);
  };
  for (let i = 0; i < real; i++) {
    v.set(...onSphere(BRIGHT[i * 4] * 15 * rad, BRIGHT[i * 4 + 1] * rad));
    put(i, BRIGHT[i * 4 + 2], BRIGHT[i * 4 + 3]);
  }
  for (let i = 0; i < FAINT; i++) {
    const l = random() * Math.PI * 2, flat = random();
    const sin = flat < 0.55 ? (random() + random() + random() - 1.5) * 0.3 : random() * 2 - 1;
    const c = Math.sqrt(1 - sin * sin);
    v.set(Math.cos(l) * c, Math.sin(l) * c, sin).applyMatrix3(back);
    // three times as many stars with every magnitude fainter; the brightest are in the list above
    const rolled = FAINTEST + 2 * Math.log10(Math.max(random(), 1e-4));
    const mag = rolled < 3.8 ? 3.8 + random() : rolled;
    put(real + i, mag, random() * random() * 1.9 - 0.2);
  }
  return { count, position, magnitude, tint };
}

/** The Milky Way: galactic longitude across (centre in the middle), latitude ±MILKY_REACH up. */
export const MILKY_REACH = 0.62;
export function milkyWayMap(width = 768, height = 192) {
  const lattice = new Float32Array(256 * 64);
  const random = seededRandom(77);
  for (let i = 0; i < lattice.length; i++) lattice[i] = random();
  const noise = (x: number, y: number, wrap: number) => {
    const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
    const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
    const at = (i: number, j: number) => lattice[((i % wrap) + wrap) % wrap + (((j % 64) + 64) % 64) * 256];
    return (at(x0, y0) * (1 - sx) + at(x0 + 1, y0) * sx) * (1 - sy) + (at(x0, y0 + 1) * (1 - sx) + at(x0 + 1, y0 + 1) * sx) * sy;
  };
  const fbm = (u: number, b: number, seed: number) => {
    let sum = 0, gain = 0.5;
    for (let wrap = 14; wrap <= 224; wrap *= 2, gain *= 0.62) sum += gain * noise(u * wrap, (b * wrap) / (Math.PI * 2) + seed, wrap);
    return sum / 1.195;
  };
  const data = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const u = x / width, l = (u - 0.5) * Math.PI * 2, b = ((y + 0.5) / height * 2 - 1) * MILKY_REACH;
    const centre = Math.exp(-l * l * 0.9);
    const body = Math.exp(-((b / (0.085 + 0.1 * centre)) ** 2)) * (0.42 + 0.58 * centre);
    const clouds = 0.12 + 1.1 * THREE.MathUtils.smoothstep(fbm(u, b, 3), 0.34, 0.66);
    // the Great Rift: dust along the middle, from the centre to Cygnus
    const rift = Math.exp(-(((b - 0.02 * Math.sin(l * 5)) / 0.045) ** 2)) * (0.45 + 0.55 * Math.exp(-((l - 0.5) ** 2) * 0.7));
    const dust = 1 - 0.85 * rift * THREE.MathUtils.smoothstep(fbm(u, b, 21), 0.3, 0.6);
    data[y * width + x] = Math.round(255 * Math.min(1, body * clouds * dust * THREE.MathUtils.smoothstep(MILKY_REACH - Math.abs(b), 0, 0.2)));
  }
  const texture = new THREE.DataTexture(data, width, height, THREE.RedFormat);
  texture.wrapS = THREE.RepeatWrapping;
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}
