import * as THREE from 'three';
import { moonIllumination, moonPosition, siderealAngle, skyDirection, sunPosition, type SkyPosition } from '../astro.ts';
import { JUDGMENT_DAY } from './judgmentDay.ts';

const JD_MOON = new THREE.Color(JUDGMENT_DAY.moon.color); // linear
const JD_AMBIENT = new THREE.Color(...JUDGMENT_DAY.night.ambient);
const JD_FOG = new THREE.Color().setStyle(JUDGMENT_DAY.night.fog, THREE.NoColorSpace);

// Real light for a place and a moment: sun height drives the colour of the
// sunlight, the ambient sky light and the sky/fog colour; at night the moon
// (by phase and height) takes over and windows light up.

export type TimeMode = 'real' | 'morning' | 'day' | 'evening' | 'night';

export type Lighting = {
  /** direction toward the main light (sun, or moon at night), scene axes */
  dir: THREE.Vector3;
  /**
   * main light colour × intensity on the ground, linear. A low sun fades out of it as its shadows
   * fade (see sunReach): a sun too low for shadows would light every wall, the hidden ones too.
   */
  sun: THREE.Color;
  /** the same light high up, on the clouds: a sun under the houses' line still lights them */
  sunAbove: THREE.Color;
  /** sky light colour × intensity, linear */
  ambient: THREE.Color;
  /** sky and fog colour, sRGB */
  sky: THREE.Color;
  /** 0 by day … 1 at night: window and lamp glow */
  night: number;
  /** 0 … 1: how far into its own day the sun is (the zenith turns blue); see skyHeight */
  day: number;
  sunPos: SkyPosition;
  /** where the moon is: the real one (Judgment Day's moonlight comes from over it when it is low, see moonKeyHeight) */
  moonPos: SkyPosition;
  /** toward the sun and the moon shown, scene axes (not held over the horizon as `dir` is) */
  sunDir: THREE.Vector3;
  moonDir: THREE.Vector3;
  /** from the moon toward the sun: lights its face in today's real phase, the bright side to the sun */
  moonLit: THREE.Vector3;
  /** the starry sky's turn: sidereal time and latitude, radians */
  turn: { sidereal: number; lat: number };
  moonPhase: number;
  moonFraction: number;
  /** overall brightness relative to daylight (for the car's lights) */
  level: number;
  /** 0 … 1: a low sun in the evening (warm grade) and in the morning (cool grade) */
  warm: number;
  cool: number;
};

type Key = { h: number; sun: [number, number, number]; amb: [number, number, number]; sky: string };

// Sun altitude (degrees) → light. Clear daylight separates warm sunlit planes
// from sky-lit shade. Keep the mean sky fill at 0.6 (full day for car lights).
const DAYLIGHT: Key[] = [
  { h: 30, sun: [1.26, 1.17, 1.03], amb: [0.55, 0.58, 0.67], sky: '#a4c4f4' },
  { h: 90, sun: [1.2, 1.15, 1.07], amb: [0.55, 0.58, 0.67], sky: '#92bdf6' },
];

// A low sun is not the same morning and evening. Dawn is cool and clean: a rose-gold sun,
// a lilac-blue sky light, a pale rose haze. Sunset is hot and deep: an orange-red sun low
// over a rose-pink horizon, then violet dusk.
const DAWN: Key[] = [
  { h: -18, sun: [0, 0, 0], amb: [0.1, 0.12, 0.2], sky: '#121827' },
  { h: -10, sun: [0, 0, 0], amb: [0.15, 0.18, 0.3], sky: '#1d2a48' },
  { h: -4, sun: [0, 0, 0], amb: [0.3, 0.32, 0.48], sky: '#5a6a9e' },
  { h: 0, sun: [0.62, 0.38, 0.4], amb: [0.44, 0.44, 0.6], sky: '#d99fb2' },
  { h: 5, sun: [0.86, 0.64, 0.56], amb: [0.5, 0.54, 0.68], sky: '#e6cdd6' },
  { h: 12, sun: [0.92, 0.8, 0.68], amb: [0.54, 0.57, 0.64], sky: '#d6dbe2' },
  ...DAYLIGHT,
];
const DUSK: Key[] = [
  { h: -18, sun: [0, 0, 0], amb: [0.1, 0.11, 0.2], sky: '#141629' },
  { h: -10, sun: [0, 0, 0], amb: [0.16, 0.14, 0.27], sky: '#2a2148' },
  { h: -4, sun: [0, 0, 0], amb: [0.32, 0.24, 0.4], sky: '#5a3a6e' },
  { h: 0, sun: [0.78, 0.3, 0.22], amb: [0.5, 0.33, 0.44], sky: '#d6607a' },
  { h: 3, sun: [0.95, 0.48, 0.34], amb: [0.56, 0.41, 0.48], sky: '#ea8d8e' },
  { h: 8, sun: [0.95, 0.64, 0.48], amb: [0.58, 0.51, 0.54], sky: '#efb6ad' },
  { h: 16, sun: [0.92, 0.78, 0.6], amb: [0.56, 0.56, 0.58], sky: '#dcd8d2' },
  ...DAYLIGHT,
];

/**
 * The colour keys are for a summer day. In winter (and far north) the sun stays low all day:
 * read as it is, noon would wear the dusk's rose haze from morning to night. The sun's height
 * is read against the day's own noon instead, so the middle of any day has a clear blue sky;
 * sunrise and sunset keep their colours (a 0° sun stays 0°). The light's direction stays real.
 */
const NOON_AT_LEAST = 40;

function skyHeight(h: number, date: Date, lat: number, lng: number) {
  if (h <= 0) return h;
  const noon = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), 12) - lng / 15 * 3600000);
  const noonH = sunPosition(noon, lat, lng).altitude * 180 / Math.PI;
  return h * Math.min(4, Math.max(1, NOON_AT_LEAST / Math.max(noonH, 1)));
}

const tmpA = new THREE.Color(), tmpB = new THREE.Color();

function sample(h: number, keys: Key[]) {
  let i = 0;
  while (i < keys.length - 2 && h > keys[i + 1].h) i++;
  const a = keys[i], b = keys[i + 1];
  const t = Math.min(1, Math.max(0, (h - a.h) / (b.h - a.h)));
  const mix = (x: [number, number, number], y: [number, number, number]) => x.map((v, k) => v + (y[k] - v) * t) as [number, number, number];
  // sky colours stay in sRGB: the fog shader converts them itself
  tmpA.setStyle(a.sky, THREE.NoColorSpace); tmpB.setStyle(b.sky, THREE.NoColorSpace);
  const sky = tmpA.clone().lerp(tmpB, t);
  return { sun: mix(a.sun, b.sun), amb: mix(a.amb, b.amb), sky };
}

/**
 * How much of the sun reaches the streets, by its real height (radians): the houses' shadows fade
 * in from 1° to 7° (too long below that for the shadow maps), and the sunlight with them.
 */
export function sunReach(altitude: number) {
  return THREE.MathUtils.smoothstep(altitude * 180 / Math.PI, 1, 7);
}

const KEY_FLOOR = Math.asin(JUDGMENT_DAY.moon.height);
const NO_TURN = new THREE.Quaternion();

/**
 * How high Judgment Day's moonlight comes from: the real moon's height, held softly over a floor
 * while the moon is low. A moon under the ground lights as its mirror over it, on the same side:
 * that moves as fast as the sky, where the bearing of a moon near the nadir would sweep round.
 */
export function moonKeyHeight(altitude: number) {
  const soft = 0.12;
  return Math.min(Math.PI / 2, KEY_FLOOR + soft * Math.log1p(Math.exp((Math.abs(altitude) - KEY_FLOOR) / soft)));
}

/** Where the moon's light comes from, kept at the real angle from the sun when the moon is lifted. */
function moonLight(moon: THREE.Vector3, sun: THREE.Vector3, phase: number) {
  const away = phase * 2 * Math.PI; // 0 new (the sun behind it) … π full (the sun behind us)
  const side = sun.clone().addScaledVector(moon, -sun.dot(moon));
  if (side.lengthSq() < 1e-8) side.set(0, 1, 0).addScaledVector(moon, -moon.y);
  return side.normalize().multiplyScalar(Math.abs(Math.sin(away))).addScaledVector(moon, Math.cos(away)).normalize();
}

export function computeLighting(date: Date, lat: number, lng: number): Lighting {
  const sunPos = sunPosition(date, lat, lng);
  const moonPos = moonPosition(date, lat, lng);
  const { fraction, phase } = moonIllumination(date);
  const h = sunPos.altitude * 180 / Math.PI;
  // morning has the dawn colours, afternoon and evening the sunset ones; the two hand over
  // gently (an hour each side of solar noon and midnight), never in a jump while you play
  const solar = ((date.getUTCHours() * 60 + date.getUTCMinutes() + lng * 4) % 1440 + 1440) % 1440;
  const ramp = (m: number) => Math.min(1, Math.max(0, (m + 60) / 120));
  /** 0 morning … 1 afternoon and evening; ½ right at solar noon and midnight */
  const eveningShare = solar < 360 ? 1 - ramp(solar) : solar < 1080 ? ramp(solar - 720) : 1 - ramp(solar - 1440);
  const hSky = skyHeight(h, date, lat, lng);
  const dawnS = sample(hSky, DAWN), duskS = sample(hSky, DUSK);
  const mixK = (a: [number, number, number], b: [number, number, number]) => a.map((v, i) => v + (b[i] - v) * eveningShare) as [number, number, number];
  const s = { sun: mixK(dawnS.sun, duskS.sun), amb: mixK(dawnS.amb, duskS.amb), sky: dawnS.sky.clone().lerp(duskS.sky, eveningShare) };
  const sun = new THREE.Color(s.sun[0], s.sun[1], s.sun[2]);
  const ambient = new THREE.Color(s.amb[0], s.amb[1], s.amb[2]);
  const sky = s.sky.clone();
  const night = Math.min(1, Math.max(0, (-2 - h) / 8));
  const sunDir = new THREE.Vector3(...skyDirection(sunPos)), moonDir = new THREE.Vector3(...skyDirection(moonPos));
  // light never comes from below the ground
  const sunward = sunDir.clone();
  if (sunward.y < 0.05) { sunward.y = 0.05; sunward.normalize(); }
  /** where the moonlight comes from once the dusk is deep */
  let moonward: THREE.Vector3 | null = null;
  if (JUDGMENT_DAY.enabled) {
    // the night grade comes in with the night itself (it is nothing until the sun is 2° down)
    ambient.lerp(JD_AMBIENT, night);
    sky.lerp(JD_FOG, JUDGMENT_DAY.night.fogShare * night);
  }
  if (h < -4 && JUDGMENT_DAY.enabled) {
    // Judgment Day: a steel-blue moonlight is always the key, the sky's fill weak and cold so the
    // shadows go near black, the haze a cold grey-blue. The moon in the sky is the real one; while
    // it is low or down its light still comes from its side, from over the floor height.
    const m = JUDGMENT_DAY.moon;
    const key = { azimuth: moonPos.azimuth, altitude: moonKeyHeight(moonPos.altitude) };
    const up = Math.min(1, Math.max(0, key.altitude * 180 / Math.PI / 25));
    const moon = Math.max(m.floor, fraction * up) * Math.min(1, (-4 - h) / 6);
    sun.copy(JD_MOON).multiplyScalar(m.strength * moon);
    moonward = new THREE.Vector3(...skyDirection(key));
  } else if (h < -4) {
    // moonlight: cold, as strong as the lit fraction and the moon's height allow
    const up = Math.min(1, Math.max(0, moonPos.altitude * 180 / Math.PI / 25));
    // it comes up gradually as the dusk deepens (sun −4° … −10°), not all at once
    const moon = fraction * up * Math.min(1, (-4 - h) / 6);
    sun.setRGB(0.2 * moon, 0.24 * moon, 0.34 * moon);
    ambient.r += 0.04 * moon; ambient.g += 0.05 * moon; ambient.b += 0.08 * moon;
    sky.lerp(new THREE.Color().setStyle('#2b3a5c', THREE.NoColorSpace), 0.25 * moon * night);
    if (moonPos.altitude > 0) moonward = moonDir.clone();
  }
  const sunAbove = sun.clone();
  if (h >= -4) sun.multiplyScalar(sunReach(sunPos.altitude));
  // the light turns from the set sun to the moon as the moonlight comes up (sun −4° … −10°)
  const dir = sunward.clone();
  if (moonward) dir.applyQuaternion(NO_TURN.clone().slerp(new THREE.Quaternion().setFromUnitVectors(sunward, moonward), Math.min(1, (-4 - h) / 6)));
  if (dir.y < 0.05) { dir.y = 0.05; dir.normalize(); }
  const level = Math.min(1, (ambient.r + ambient.g + ambient.b) / 3 / 0.6); // full day = 1
  // a low sun tints the whole picture: warm late in the day, fresh and cool early
  const low = Math.max(0, Math.min(1, 1 - hSky / 20)) * Math.max(0, Math.min(1, (hSky + 6) / 6));
  const day = THREE.MathUtils.smoothstep(hSky, 2.3, 17);
  return { dir, sun, sunAbove, ambient, sky, night, day, sunPos, moonPos, moonPhase: phase, moonFraction: fraction, level,
    sunDir, moonDir, moonLit: moonLight(moonDir, sunDir, phase), turn: { sidereal: siderealAngle(date, lng), lat: lat * Math.PI / 180 },
    warm: low * eveningShare, cool: low * (1 - eveningShare) };
}

/** Time to show for a mode: the real moment, or a typical one of this day here. */
export function timeFor(mode: TimeMode, now: Date, lat: number, lng: number): Date {
  if (mode === 'real') return now;
  // scan this day (local solar day) in 5-minute steps
  const solarNoon = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 12) - lng / 15 * 3600000;
  const at = (minutes: number) => new Date(solarNoon + minutes * 60000);
  const alt = (minutes: number) => sunPosition(at(minutes), lat, lng).altitude * 180 / Math.PI;
  if (mode === 'day') return at(0);
  if (mode === 'night') return at(12 * 60);
  // low enough to show it: a fresh early morning, the sun just going down
  const target = mode === 'morning' ? 5 : 2.5;
  const step = mode === 'morning' ? -5 : 5;
  // walk from noon toward sunrise (morning) or sunset (evening) until the sun is this low
  for (let m = 0; Math.abs(m) <= 12 * 60; m += step) if (alt(m) <= target) return at(m);
  return at(mode === 'morning' ? -4 * 60 : 4 * 60); // polar day: just pick a hour
}
