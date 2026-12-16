/**
 * Shared SI / display conversions. Speeds in the sim are m/s; HUD and specs use km/h.
 * Type aliases keep call sites honest without branded wrappers (every value is still a number).
 */

export type MetersPerSecond = number;
export type KilometersPerHour = number;
export type Degrees = number;
export type Radians = number;
export type Milliseconds = number;
export type Seconds = number;

/** 1 km/h in m/s (1000 m / 3600 s). */
export const MS_PER_KMH = 1000 / 3600;
/** 1 m/s in km/h. */
export const KMH_PER_MS = 3.6;
export const DEG_TO_RAD = Math.PI / 180;
export const RAD_TO_DEG = 180 / Math.PI;
export const MS_PER_SEC = 1000;
/** Earth g (m/s²). Arcade jumps/hose/debris may use a different figure on purpose. */
export const GRAVITY = 9.81;
/** Cap one animation/sim frame after a hitch (s). */
export const MAX_FRAME_DT = 0.05;
/** 0–100 km/h time shown in the garage and the rules table. */
export const ACCEL_TEST_KMH = 100;

export const kmhToMs = (kmh: KilometersPerHour): MetersPerSecond => kmh * MS_PER_KMH;
export const msToKmh = (mps: MetersPerSecond): KilometersPerHour => mps * KMH_PER_MS;
export const degToRad = (deg: Degrees): Radians => deg * DEG_TO_RAD;
export const radToDeg = (rad: Radians): Degrees => rad * RAD_TO_DEG;
export const msToSec = (ms: Milliseconds): Seconds => ms / MS_PER_SEC;
export const secToMs = (s: Seconds): Milliseconds => s * MS_PER_SEC;
export const frameDt = (nowMs: Milliseconds, lastMs: Milliseconds | 0): Seconds =>
  lastMs ? Math.min(MAX_FRAME_DT, (nowMs - lastMs) / MS_PER_SEC) : 0;
