/**
 * The mech is put together from five parts, each picked from its own catalogue so one can
 * be swapped for a better one (an upgrade) without touching the rest:
 * - chassis: the pelvis and the two legs (how it walks)
 * - cabin: the cockpit that turns on the chassis after the cursor
 * - arms: a pair, both the same, with the primary weapon (LMB)
 * - shoulders: a pair of pods on the cabin, the secondary weapon (RMB)
 * Sizes are metres, rates rad/s, times ms; damage is out of a car's 1000 health.
 */

/** The mech's id in the car list. */
export const MECH_ID = '30';
/** The car list's `path` for a model built in code, not loaded from a file. */
export const MECH_PATH = 'mech:walker';
export const TANK_ID = '34';
export const TANK_PATH = 'mech:tracked';
export const TANK_PAINT = '#a58a5b';
export const TANK_SPEED = 64 / 3.6;
export const TANK_LENGTH = 8.3;
export const TANK_TRACK_HALF = 2.46;
export const TANK_STEP_HEIGHT = 0.85;
export const DINO_ID = '35';
export const DINO_PATH = 'mech:dinosaur';
export const DINO_PAINT = '#8795a3';
/** Scale the 8.54 m standing model to 50 m. */
export const DINO_SCALE = 50 / 8.54;
export const DINO_LENGTH = 12.5 * DINO_SCALE;
export const DINO_ROAR_SECONDS = 2.1;
export const DINO_JUMP_HEIGHT = 60;
export const DINO_JUMP_RANGE = 100;
export const DINO_JUMP_GRAVITY = 125;
export const DINO_JUMP_SPEED = DINO_JUMP_RANGE / (2 * Math.sqrt(2 * DINO_JUMP_HEIGHT / DINO_JUMP_GRAVITY));
export const DINO_STEP_HEIGHT = 2.4;
export const DINO_FLAME_RANGE = 105;
export const DINO_FLAME_POWER = 2.8;
export const MECH_COLLAPSE_MS = 1100;
export const MECH_ARM_RANGE = 160;
export const MECH_FLAME_RANGE = 40;
export const MECH_ARM_MODES = ['mg', 'laser', 'flame', 'water'] as const;
export const MECH_SINGLE_ROCKET_MS = 300;
export const MECH_SALVO_STEP_MS = 90;

export type MechSlot = 'chassis' | 'cabin' | 'arms' | 'shoulders';

export interface ChassisPart {
  id: string;
  name: string;
  /** hip → knee and knee → ankle */
  thigh: number;
  shin: number;
  /** distance between the two hip joints */
  hipWidth: number;
  /** ankle above the sole */
  ankle: number;
  footLength: number;
  footWidth: number;
  /** how far a foot may lag behind its rest spot before it steps (m) */
  stride: number;
  /** how high a foot lifts mid-step */
  lift: number;
  /** walking pace, m/s: always this, no run-up */
  speed: number;
  /** turn on the spot, rad/s */
  turnRate: number;
  /** Space: the heel jets push it along without stepping, up to `jet` × the walking pace */
  jet: number;
  /** …gaining this much speed a second (m/s²) */
  thrust: number;
}

export interface CabinPart {
  id: string;
  name: string;
  width: number;
  /** how fast the cabin swings to the cursor, rad/s */
  slew: number;
}

/** The arms: one part for the pair, the primary weapon. */
export interface ArmsPart {
  id: string;
  name: string;
  weapon: typeof MECH_ARM_MODES[number];
  /** barrel length out of the forearm */
  barrel: number;
  /** ms between shots of each arm */
  fireMs: number;
  damage: number;
}

export function mechShotInterval(arms: ArmsPart) {
  return arms.weapon === 'mg' ? arms.fireMs / 2 : arms.fireMs;
}

export function nextMechArmMode(weapon: ArmsPart['weapon']) {
  return MECH_ARM_MODES[(MECH_ARM_MODES.indexOf(weapon) + 1) % MECH_ARM_MODES.length];
}

/** The shoulder pods: one part for the pair, the secondary weapon. */
export interface ShouldersPart {
  id: string;
  name: string;
  weapon: 'rockets';
  /** tubes in each pod, rows × columns: a salvo fires them all */
  tubes: [number, number];
  damage: number;
  /** splash radius of a rocket, m */
  blast: number;
  /** after a salvo, until the next one may go (ms) */
  reload: number;
}

export function mechRocketDamage(shoulders: ShouldersPart, distance: number, heightDelta: number) {
  const reach = Math.hypot(distance, Math.max(0, Math.abs(heightDelta) - 1));
  return reach > shoulders.blast ? 0 : Math.round(shoulders.damage * (1 - 0.7 * reach / shoulders.blast));
}

export const CHASSIS: ChassisPart[] = [
  // short, thick legs set wide apart: a walking tank, not a man in armour
  { id: 'strider', name: 'Strider', thigh: 1.75, shin: 1.85, hipWidth: 3.2, ankle: 0.62, footLength: 2.2, footWidth: 1.5, stride: 1.5, lift: 0.8, speed: 16 / 3.6, turnRate: 1.1, jet: 6.4, thrust: 9 },
  { id: 'trekker', name: 'Trekker', thigh: 1.95, shin: 2.05, hipWidth: 3.4, ankle: 0.66, footLength: 2.3, footWidth: 1.55, stride: 1.7, lift: 0.9, speed: 20 / 3.6, turnRate: 1.3, jet: 6.6, thrust: 12 },
];
export const DINO_STRIDE_SCALE = 1.3;
export const DINO_CHASSIS = {
  ...CHASSIS[1], stride: CHASSIS[1].stride * DINO_STRIDE_SCALE,
  lift: 0.55, speed: 40 * DINO_STRIDE_SCALE / 3.6, turnRate: 0.85,
};

export const CABINS: CabinPart[] = [
  { id: 'warden', name: 'Warden', width: 3.6, slew: 2.2 },
  { id: 'bastion', name: 'Bastion', width: 3.8, slew: 2.9 },
];

export const ARMS: ArmsPart[] = [
  { id: 'mg', name: 'Machine guns', weapon: 'mg', barrel: 1.5, fireMs: 70, damage: 30 },
  { id: 'hmg', name: 'Heavy machine guns', weapon: 'mg', barrel: 1.9, fireMs: 85, damage: 52 },
  { id: 'laser', name: 'Red lasers', weapon: 'laser', barrel: 1.4, fireMs: 360, damage: 60 },
  { id: 'flame', name: 'Fire jets', weapon: 'flame', barrel: 1.5, fireMs: 65, damage: 46 },
  { id: 'water', name: 'Water jets', weapon: 'water', barrel: 1.5, fireMs: 28, damage: 0 },
];

export const SHOULDERS: ShouldersPart[] = [
  { id: 'rk6', name: 'Rocket pods ×6', weapon: 'rockets', tubes: [2, 3], damage: 200, blast: 6, reload: 2600 },
  { id: 'rk9', name: 'Rocket pods ×9', weapon: 'rockets', tubes: [3, 3], damage: 200, blast: 7, reload: 2200 },
];

/** The parts, and the one paint all the armour wears (a recolour is just another colour here). */
export interface MechLoadout { chassis: string; cabin: string; arms: string; shoulders: string; paint?: string }

/** the stock paint: a worn olive grey */
export const DEFAULT_PAINT = '#9a9e8c';

export const DEFAULT_LOADOUT: MechLoadout = { chassis: 'strider', cabin: 'warden', arms: 'mg', shoulders: 'rk9', paint: DEFAULT_PAINT };

export interface MechBuild { chassis: ChassisPart; cabin: CabinPart; arms: ArmsPart; shoulders: ShouldersPart; paint: string }

/** a colour as #rrggbb, or the stock paint */
export function paintOf(color: string | undefined) {
  return color && /^#[0-9a-f]{6}$/i.test(color) ? color.toLowerCase() : DEFAULT_PAINT;
}

/** The parts of a loadout; an unknown id (an old save, a removed part) falls back to the stock one. */
export function resolveLoadout(loadout: Partial<MechLoadout> = DEFAULT_LOADOUT): MechBuild {
  const pick = <T extends { id: string }>(list: T[], id: string | undefined, stock: string) =>
    list.find((part) => part.id === id) ?? list.find((part) => part.id === stock)!;
  return {
    chassis: pick(CHASSIS, loadout.chassis, DEFAULT_LOADOUT.chassis),
    cabin: pick(CABINS, loadout.cabin, DEFAULT_LOADOUT.cabin),
    arms: pick(ARMS, loadout.arms, DEFAULT_LOADOUT.arms),
    shoulders: pick(SHOULDERS, loadout.shoulders, DEFAULT_LOADOUT.shoulders),
    paint: paintOf(loadout.paint),
  };
}

/** Hip height over flat ground when standing: knees well bent, a heavy crouched stance (long reach for long steps). */
export function standHeight(chassis: ChassisPart) {
  return (chassis.thigh + chassis.shin) * 0.84 + chassis.ankle;
}
