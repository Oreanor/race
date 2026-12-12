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
/** Olive drab: mechs, tanks and the fighter, in battle and out of it. */
export const MILITARY_PAINT = '#4f5c2e';
/** The red team's colour on markers, health bars and the HUD. */
export const BEAST_PAINT = '#c42e24';
/** Spiders, lizards and the dinosaur: dark grey hulls with light grey and yellow panels, black joints. */
export const BEAST_BODY_PAINT = '#5b5e63';
export const BEAST_PANEL = '#c3c5c8';
/** Their trim: yellow plates and stripes. Eyes and warheads are red. */
export const BEAST_TRIM = '#f4c21b';
export const TANK_PAINT = MILITARY_PAINT;
export const TANK_SPEED = 150 / 3.6;
/** The tracked model stands about twice as tall as the stock walker. */
export const TANK_SCALE = 2.54;
export const TANK_LENGTH = 6.8 * TANK_SCALE;
export const TANK_WIDTH = 5.44 * TANK_SCALE;
export const TANK_TRACK_HALF = 2.02 * TANK_SCALE;
export const TANK_STEP_HEIGHT = 0.7 * TANK_SCALE;
/** The battle tank: a hull and tracks of its own (battleTankModel), about two cars long, one
 * long cannon with a thick laser and a machine gun on the turret roof. Sold on the lot. */
export const BATTLE_TANK_ID = '38';
export const BATTLE_TANK_PATH = 'mech:battle-tank';
export const BATTLE_TANK_SCALE = 1.42;
export const BATTLE_TANK_SPEED = 150 / 3.6;
/** The roof gun (RMB held). The cannon's laser is BATTLE_TANK_CANNON. */
export const BATTLE_TANK_MG_MS = 75;
export const BATTLE_TANK_MG_DAMAGE = 28;
/** Its searchlight: how much farther than a pair of headlights it reaches, and how much brighter. */
export const SEARCHLIGHT_RANGE = 3;
export const SEARCHLIGHT_POWER = 3.5;
/** …aimed this far down (rad): the beam meets the ground some 35 m out, where its lit spot lies. */
export const SEARCHLIGHT_DIP = 0.14;
/** The beam's half-angle (rad), the same for the cone seen in the air and the light on the ground. */
export const SEARCHLIGHT_HALF_ANGLE = 0.17;
/** What the hull, the ground and the camera need of a tracked vehicle (metres). */
export type Tracked = { scale: number; length: number; width: number; height: number; trackHalf: number; step: number };
const TRACKED: Record<string, Tracked> = {
  [TANK_ID]: { scale: TANK_SCALE, length: TANK_LENGTH, width: TANK_WIDTH, height: 4.2 * TANK_SCALE, trackHalf: TANK_TRACK_HALF, step: TANK_STEP_HEIGHT },
  // its hull is 6.6 model units long and 3.44 across the fenders, the tracks 1.1 off the middle
  [BATTLE_TANK_ID]: { scale: BATTLE_TANK_SCALE, length: 6.6 * BATTLE_TANK_SCALE, width: 3.44 * BATTLE_TANK_SCALE,
    height: 3.1 * BATTLE_TANK_SCALE, trackHalf: 1.1 * BATTLE_TANK_SCALE, step: 0.5 * BATTLE_TANK_SCALE },
};
/** The giant tank or the battle tank: their measures; anything else: null. */
export function trackedOf(id: string): Tracked | null { return TRACKED[id] ?? null; }
export function isTracked(id: string) { return id in TRACKED; }
export const DINO_ID = '35';
export const DINO_PATH = 'mech:dinosaur';
export const DINO_PAINT = BEAST_BODY_PAINT;
export const DINO_GROWTH = 1.4;
export const DINO_SCALE = 50 * DINO_GROWTH / 8.54;
export const DINO_LENGTH = 12.5 * DINO_SCALE;
export const DINO_ROAR_SECONDS = 2.1;
export const DINO_JUMP_HEIGHT = 60 * DINO_GROWTH;
export const DINO_JUMP_RANGE = 100 * DINO_GROWTH;
export const DINO_JUMP_GRAVITY = 125 * DINO_GROWTH;
/**
 * The run-up: W held, its pace grows from a walk to DINO_RUN_MAX over DINO_RUN_S (slowly at first),
 * its strides lengthening; from DINO_BOUND_FROM on, each step is a push off one foot and a bound
 * through the air onto the other, DINO_BOUND_AIR long at the slowest and the fastest (s).
 */
export const DINO_RUN_MAX = 350 / 3.6;
export const DINO_RUN_S = 9;
export const DINO_BOUND_FROM = 110 / 3.6;
export const DINO_BOUND_AIR: readonly [number, number] = [0.32, 0.7];
/** on its foot between two bounds (s): the push */
export const DINO_BOUND_STANCE = 0.11;
export const DINO_JUMP_SPEED = DINO_JUMP_RANGE / (2 * Math.sqrt(2 * DINO_JUMP_HEIGHT / DINO_JUMP_GRAVITY));
/** How high (and how low) a 70 m dinosaur steps without a jump: onto a roof of about five storeys and back down. */
export const DINO_STEP_HEIGHT = 11.5 * DINO_GROWTH;
export const DINO_FLAME_RANGE = 105 * DINO_GROWTH;
export const DINO_FLAME_POWER = 2.8;

/** The three-headed dragon: a quadruped built like the lizard, four times the dinosaur nose to tail. */
export const DRAGON_ID = '37';
export const DRAGON_PATH = 'mech:dragon';
/** How many dinosaurs long it is (one number to tune its size by). */
export const DRAGON_SIZE = 4;
/** Model units in DRAGON_LENGTH: its size in the game (nose to tail the model is now ~37, its necks and tail a joint longer). */
export const DRAGON_MODEL_LENGTH = 34;
export const DRAGON_LENGTH = DRAGON_SIZE * 12.5 * DINO_SCALE;
/** Metres per model unit. */
export const DRAGON_SCALE = DRAGON_LENGTH / DRAGON_MODEL_LENGTH;
/** What it steps onto without slowing down: most houses (its feet find the roofs). */
export const DRAGON_STEP_HEIGHT = 3.3 * DRAGON_SCALE;
/** Its walk; held W, it breaks into a gallop, and past DRAGON_TAKEOFF it is in the air. */
export const DRAGON_SPEED = 55 / 3.6;
/** The run-up from a standstill: its steps quicken and lengthen from a walk into a gallop over
 * DRAGON_RUN_S, and at DRAGON_TAKEOFF it goes up. */
export const DRAGON_RUN_S = 4;
export const DRAGON_TAKEOFF = 600 / 3.6;
/** How far it goes in one stride of all four legs, at the start and at the end of the run-up (model units). */
export const DRAGON_STRIDE = [4, 12];
/** In the air: the slowest it flies (it sinks to land), its cruise, its top speed (m/s). */
export const DRAGON_FLY_MIN = 100 / 3.6;
export const DRAGON_FLY_CRUISE = 350 / 3.6;
export const DRAGON_FLY_MAX = 650 / 3.6;
/** Rearing up on the hind legs and roaring (RMB held this long): how long from rising to back on all fours. */
export const DRAGON_REAR_MS = 2850;
export const DRAGON_REAR_ROAR_MS = DRAGON_REAR_MS * 0.83;
export const DRAGON_REAR_VOLLEY_MS = 250;
/** At this height (0…1), the forefeet return from the swipe pose to their ground positions. */
export const DRAGON_REAR_TOUCHDOWN_HEIGHT = 0.01;
/** Forepaws down after a roar: the ground kick, as a share of the full one. */
export const DRAGON_TOUCHDOWN_KICK = 0.4;
/** A second shock this long after the paws hit, attenuated by 70% from the first. */
export const DRAGON_TOUCHDOWN_ECHO = 0.3;
export const DRAGON_TOUCHDOWN_ECHO_MS = 140;
export const DRAGON_REAR_HOLD_MS = 1000;
/** What RMB held does on the ground (X picks): rear up and roar, or the fire spiral. */
export const DRAGON_SPECIALS = ['rear', 'spiral'] as const;
export type DragonSpecial = typeof DRAGON_SPECIALS[number];
/**
 * The fire spiral: it turns a whole circle on the spot while all three heads spit fireballs, one each
 * every DRAGON_SPIRAL_TICK_MS: three arms of a spiral wave rolling out round it, as in a bullet hell.
 * How long the turn takes, the fireballs' size, speed and reach, and how hard each one hits.
 */
export const DRAGON_SPIRAL_MS = 2600;
export const DRAGON_SPIRAL_TICK_MS = 70;
export const DRAGON_SPIRAL_SCALE = 22;
export const DRAGON_SPIRAL_SPEED = 300;
export const DRAGON_SPIRAL_RANGE = 900;
export const DRAGON_SPIRAL_DAMAGE = 700;
/** the first fireballs go this long after the spiral begins (a breath and a roar) */
export const DRAGON_SPIRAL_LEAD_MS = 180;
/** each head's fireballs dip a little differently (heads left, middle, right): three rings of bursts */
export const DRAGON_SPIRAL_DIP = [-0.2, -0.16, -0.24] as const;
/** the outer heads spit this far off straight ahead (rad): the three arms close up into one dense wave */
export const DRAGON_SPIRAL_SPLAY = 0.45;
/** The city's dragon turns its spiral on you and the army too: how often (ms, a little more), and what a
 * fireball of it takes off whoever it hits or bursts by. */
export const DRAGON_SPIRAL_EVERY_MS = 20000;
export const DRAGON_SPIRAL_HIT = 300;
/**
 * In the air LMB spits fireballs, three at a time, one from each mouth: how big, how fast, how far, no
 * sooner than this after the last three, and how far the outer two go off to either side (rad).
 */
export const DRAGON_FIREBALL_SCALE = 40;
export const DRAGON_FIREBALL_SPEED = 520;
export const DRAGON_FIREBALL_RANGE = 1100;
export const DRAGON_FIREBALL_MS = 200;
/** How far the outer heads (and their fireballs) turn out to either side of the middle one (rad). */
export const DRAGON_FIREBALL_SPREAD = 0.15 + 10 * Math.PI / 180;
/**
 * LMB held, the three are not spat but grown at the mouths, throbbing: over this long, up to this many
 * times the size. Let go, they fly at the sight: full grown, this many times the blow and the blast's
 * reach, that much further before they die out, and this many times as fast.
 */
export const DRAGON_CHARGE_SPEED = 2;
export const DRAGON_CHARGE_MS = 1600;
export const DRAGON_CHARGE_SIZE = 3;
export const DRAGON_CHARGE_DAMAGE = 4;
export const DRAGON_CHARGE_BLAST = 2;
export const DRAGON_CHARGE_RANGE = 2.5;
/**
 * Grown at least this far (0…1), a fireball leaves a pillar of fire where it bursts: it shoots up in
 * RISE_MS, stands whole until the STAND share of its lifetime, then burns away from the top down. It burns
 * what is at its foot this much every PILLAR_TICK_MS. Full grown the pillar is this tall and this wide (m).
 */
export const DRAGON_PILLAR_RISE_MS = 383;
export const DRAGON_PILLAR_STAND = 0.5;
export const DRAGON_PILLAR_FROM = 0.4;
export const DRAGON_PILLAR_MS = 2200;
export const DRAGON_PILLAR_TICK_MS = 250;
export const DRAGON_PILLAR_DAMAGE = 500;
export const DRAGON_PILLAR_HEIGHT = 494;
export const DRAGON_PILLAR_WIDTH = 110;
export const DRAGON_TURN_RATE = 0.55;
/** Its breath: three jets, each as strong as the dinosaur's and as much bigger as the dragon is. */
export const DRAGON_FLAME_RANGE = 5 * DINO_FLAME_RANGE;
/** The outer heads' jets turn this far off the middle one, which is on the sight. */
export const DRAGON_FLAME_SPREAD = 20 * Math.PI / 180;
/** How far a neck lunges past its rest for a bite (m), and what the jaws do to whatever they close on. */
export const DRAGON_BITE_REACH = 5 * DRAGON_SCALE;
export const DRAGON_BITE_RADIUS = 1.6 * DRAGON_SCALE;
export const DRAGON_BITE_DAMAGE = 2500;
export const DRAGON_BITE_MS = 520;
/** The tail strike (an RMB click): it swings a quarter turn about itself and the tail sweeps that
 * side; one at a time, so this is also how often it can strike. */
export const DRAGON_TAIL_MS = 650;
export const DRAGON_TAIL_DAMAGE = 3500;
export const DRAGON_TAIL_REACH = 17 * DRAGON_SCALE;
/** The portal it falls out of: how high over the street, how long the whole arrival takes. */
export const DRAGON_PORTAL_HEIGHT = 450;
/** It starts down this far over the portal (hanging upright, the heads are about this high over its root):
 * everything above the portal is not drawn, so it comes out of the hole rather than appearing whole. */
export const DRAGON_EMERGE = 26 * DRAGON_SCALE;
export const DRAGON_ARRIVAL_MS = 22000;
/**
 * The arrival, ms from the fight's start: only the music for a while; then the portal tears open;
 * it hangs there a moment; the dragon sinks out of it on slow beats of its wings and lands; the
 * portal shuts behind it once it is well clear.
 */
export const DRAGON_ARRIVAL_STEPS = { portal: 5000, open: 7500, fall: 10000, shut: 17500, shut2: 19500, lands: 20000 };

/** The mech worm: fifty metres of armoured rings that crawl flat along the ground, burrow and come up again. */
export const WORM_ID = '39';
export const WORM_PATH = 'mech:worm';
export const WORM_LENGTH = 50;
/** The thickest ring's radius (m): the body is about nine metres high at its middle. */
export const WORM_RADIUS = 4.4;
/** One pace while W is held (m/s); A/D alone it creeps on at this share of it while it turns. */
export const WORM_SPEED = 144 / 3.6;
export const WORM_CREEP = 0.4;
export const WORM_TURN_RATE = 0.5;
/** How deep it runs underground (m to the ring's middle), and over how much of its path it goes down or comes up. */
export const WORM_DEPTH = 11;
export const WORM_RAMP = 20;
/** Rearing up on its tail (S held): how long to rise or settle. */
export const WORM_REAR_S = 0.7;
/** Its fireballs (RMB): how often while held, how big, how fast and how far. */
export const WORM_FIREBALL_MS = 260;
export const WORM_FIREBALL_SCALE = 9;
export const WORM_FIREBALL_SPEED = 340;
export const WORM_FIREBALL_RANGE = 700;
/** What a bite as it bursts out of the ground does to whatever is over the hole. */
export const WORM_BURST_DAMAGE = 2200;
export const WORM_BURST_RADIUS = 9;
/** What its jaws do, slammed down onto the ground from up on its tail. */
export const WORM_SLAM_DAMAGE = 1800;
export const WORM_SLAM_RADIUS = 11;

/**
 * The giants: walkers that step up onto roofs and back down. What the ground, the walls and the
 * camera need to know of each (metres).
 */
export type Giant = { scale: number; step: number; soleRadius: number; reach: number; track: number; length: number;
  speed: number; turnRate: number; jump: boolean };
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
  lift: 0.65, speed: 40 * DINO_STRIDE_SCALE * DINO_GROWTH / 3.6, turnRate: 0.85,
};

export function giantOf(id: string): Giant | null {
  if (id === DINO_ID) return { scale: DINO_SCALE, step: DINO_STEP_HEIGHT, soleRadius: DINO_CHASSIS.footWidth * DINO_SCALE * 0.45,
    reach: DINO_CHASSIS.footLength * DINO_SCALE * 0.5 - DINO_CHASSIS.footWidth * DINO_SCALE * 0.45, track: DINO_CHASSIS.hipWidth * DINO_SCALE * 0.5,
    length: 8.15 * DINO_SCALE, speed: DINO_CHASSIS.speed, turnRate: DINO_CHASSIS.turnRate, jump: true };
  // the dragon's feet stand about a body apart: the ground under the four of them carries it
  if (id === DRAGON_ID) return { scale: DRAGON_SCALE, step: DRAGON_STEP_HEIGHT, soleRadius: 1.1 * DRAGON_SCALE,
    reach: 4.6 * DRAGON_SCALE, track: 3.6 * DRAGON_SCALE, length: 13 * DRAGON_SCALE, speed: DRAGON_SPEED, turnRate: DRAGON_TURN_RATE, jump: false };
  return null;
}

/** The tank's laser pair: its own weapon, firing twice as often as the walker's red lasers. */
export const TANK_LASER: ArmsPart = { id: 'tank-laser', name: 'Tank lasers', weapon: 'laser', barrel: 1.4, fireMs: 180, damage: 60 };
/** The battle tank's cannon: one thick beam out of the long barrel. */
export const BATTLE_TANK_CANNON: ArmsPart = { id: 'tank-cannon', name: 'Laser cannon', weapon: 'laser', barrel: 3.4, fireMs: 320, damage: 140 };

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

/** the stock paint: protective green */
export const DEFAULT_PAINT = MILITARY_PAINT;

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
