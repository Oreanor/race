import { BASE_PATH } from '../config/basePath.ts';
import type { LizardWallGrip } from '../game/Spider.ts';
import type { CityPose } from '../game/traffic/CityPatrol.ts';
import type { HornCall } from '../audio/trafficHorn.ts';
import type { BattleTeam, BattleWeapon } from '../game/events/Battle.ts';
import type { UfoPose } from '../game/events/Invasion.ts';
import type { WormSlam } from '../game/mech/Worm.ts';
import type { FighterPose } from '../rendering/vehicleLayer/types.ts';
import type { WorldChange } from './worldDamage.ts';
import type { CarPose, RailSegment, SharedHole, TrainAction } from '../game/Trains.ts';
// Multiplayer wire format, shared by the server (server/multiplayer.ts) and
// the client (net/NetClient). Clients build the map from the same tiles and
// exchange the players, traffic, mission claims and changes to the world.

/** bump when the messages change: an old tab is told to reload instead of sending junk */
export const NET_VERSION = 9;
/** the relay's port: it serves the game (proxying Next) and the multiplayer socket */
export const NET_PORT = 3001;
/** the multiplayer socket's path on that port */
/** the multiplayer socket, under the game's base path (config/basePath) */
export const NET_PATH = `${BASE_PATH}/mp`;
/** Maximum rates for motion. Unchanged positions still refresh the server's observer timeout. */
export const NET_HZ = 10;
export const NET_IDLE_MS = 1000;
/** chat line length */
export const CHAT_MAX = 160;
/** one bullet's damage to another player (the same as to a bot) */
export const HIT_DAMAGE = 15;
/** farther than this, a hit is not believed (m) */
export const HIT_RANGE = 250;
/** shared traffic: cars one player drives (and parks, and the police after them) for everybody around */
export const TRAFFIC_MAX = 80;
// Cars can be up to 3 km from their driver, and visible to a peer another 3 km away.
// Allow some travel during interpolation. The global list of players is independent.
export const TRAFFIC_PEER_RANGE = 6500;
export const BATTLE_WEAPONS: readonly BattleWeapon[] = ['gun', 'laser', 'rocket', 'flame', 'eyes', 'fireball'];
export type TrafficShot = { seq: number; point: [number, number]; altitude: number; kind: BattleWeapon; hit: boolean };

/** A car of the shared traffic. Its id starts with the driving player's id and a colon. */
export type TrafficCar = { id: string; car: string; p: [number, number]; h: number; s: number; hp: number;
  /** An enemy mech's combat shield, raised by the player running the mission. */
  shield?: boolean;
  /** Road height hint for stacked carriageways. */ y?: number;
  /** Start of a driver's horn sequence. */ horn?: HornCall['kind'];
  /** parked: can be hijacked */ pk?: 1; city?: CityPose; by?: string;
  team?: BattleTeam; fighter?: FighterPose; ufo?: Omit<UfoPose, 'position' | 'lightning'>; shot?: TrafficShot;
};

export type WalkerPose = {
  /** Wheeled car balancing on one side, relative to the road. */
  sideRoll?: number;
  airborne: boolean; crouch: number; jumpSpread?: number; wallGrip?: LizardWallGrip;
  boost?: number; jetUp?: number; strafe?: number;
  /** the mech's shield is up */
  shield?: boolean;
  /** the worm: under the ground (and a count of its dives and surfacings), half way up out of it (and a count of those, a roar each) */
  worm?: WormPose;
};
/** Its strikes: the jaws slammed down (which way) and the body snapping into a C (the count says to which side). Whoever draws it plays each through from its count. */
export type WormPose = { under: boolean; seq: number; peek: number; peekSeq: number; archQ?: number;
  slam?: WormSlam | null; slamSeq?: number; swipeSeq?: number;
  /** counts the times its other end took the lead: `p` and `h` are of that end from then on */
  flipSeq?: number };

export function readWalkerPose(raw: unknown): WalkerPose | undefined {
  if (!raw || typeof raw !== 'object') return;
  const pose = raw as Partial<WalkerPose>;
  const within = (x: unknown, low: number, high: number): x is number => typeof x === 'number' && x >= low && x <= high;
  if (typeof pose.airborne !== 'boolean' || !within(pose.crouch, 0, 1)) return;
  const grip = pose.wallGrip;
  const goodGrip = grip && Array.isArray(grip.edge) && within(grip.edge[0], -180, 180) && within(grip.edge[1], -85.1, 85.1)
    && within(grip.elapsed, 0, 0.5) && within(grip.heading, -Math.PI, Math.PI)
    && within(grip.base, -1000, 20000) && within(grip.top, grip.base, 20000)
    && within(grip.entryAltitude, grip.base - 1, grip.top + 1) && within(grip.hangAltitude, grip.base, grip.top);
  return { airborne: pose.airborne, crouch: pose.crouch,
    sideRoll: within(pose.sideRoll, -1.4, 1.4) ? pose.sideRoll : undefined,
    jumpSpread: within(pose.jumpSpread, 0, 1) ? pose.jumpSpread : undefined,
    wallGrip: !pose.airborne && goodGrip ? { edge: [grip.edge[0], grip.edge[1]], elapsed: grip.elapsed, heading: grip.heading,
      base: grip.base, top: grip.top, entryAltitude: grip.entryAltitude, hangAltitude: grip.hangAltitude } : undefined,
    boost: within(pose.boost, 0, 1) ? pose.boost : undefined, jetUp: within(pose.jetUp, 0, 1) ? pose.jetUp : undefined,
    strafe: within(pose.strafe, -100, 100) ? pose.strafe : undefined,
    shield: pose.shield === true ? true : undefined,
    worm: readWormPose(pose.worm) };
}

function readWormPose(raw: unknown): WormPose | undefined {
  if (!raw || typeof raw !== 'object') return;
  const w = raw as Partial<WormPose>;
  const count = (x: unknown): x is number => Number.isInteger(x) && (x as number) >= 0 && (x as number) < 1e9;
  if (typeof w.under !== 'boolean' || !count(w.seq) || !count(w.peekSeq) || typeof w.peek !== 'number' || !(w.peek >= 0 && w.peek <= 1)) return;
  const arch = w.under && w.peek >= 0.5 && typeof w.archQ === 'number' && w.archQ >= 0 && w.archQ < 250;
  const slam = w.slam && Number.isFinite(w.slam.p) && w.slam.p >= 0 && w.slam.p <= 1 && Number.isFinite(w.slam.bearing) ? { p: w.slam.p, bearing: w.slam.bearing } : undefined;
  return { under: w.under, seq: w.seq, peek: w.peek, peekSeq: w.peekSeq, ...(arch ? { archQ: w.archQ } : {}),
    ...(count(w.slamSeq) ? { slamSeq: w.slamSeq, ...(slam ? { slam } : {}) } : {}),
    ...(count(w.swipeSeq) ? { swipeSeq: w.swipeSeq } : {}),
    ...(count(w.flipSeq) ? { flipSeq: w.flipSeq } : {}) };
}

/** One player as everybody sees them. Position is lng/lat, altitude in meters (as drawn). */
export type NetPlayer = {
  id: string;
  name: string;
  /** car id from config/vehicle.config */
  car: string;
  p: [number, number];
  a: number;
  /** heading (radians, 0 = north, clockwise) and speed (m/s) */
  h: number;
  s: number;
  /** body pitch (nose up +) and roll, radians: the car leans on slopes */
  pt: number;
  rl: number;
  /** busy with a mission: others see the car parked at the mission's marker */
  busy: boolean;
  /** health points, capped by the current car's maxHp */
  hp: number;
  walker?: WalkerPose;
};

export type ClientMessage =
  | { t: 'hello'; v: number; name: string; car: string }
  | { t: 'state'; p: [number, number]; a: number; h: number; s: number; pt: number; rl: number; car: string; busy: boolean; hp: number; walker?: WalkerPose }
  | { t: 'chat'; text: string }
  /** our bullet hit player `id` */
  | { t: 'hit'; id: string; lightning?: boolean }
  /** we were blown up by player `by` */
  | { t: 'down'; by: string }
  /** the traffic we drive, NET_HZ times a second */
  | { t: 'traffic'; cars: TrafficCar[] }
  /** our bullet hit a traffic car (goes to the player driving it) */
  | { t: 'thit'; id: string; dmg: number; lightning?: boolean }
  /** we hijacked a parked traffic car (goes to the player who parked it) */
  | { t: 'take'; id: string }
  /** we would start the shared mission `id` (its pin at `p`): the server says whether it is still free */
  | { t: 'claim-mission'; id: string; attempt?: number; p: [number, number] }
  /** our mission is over (`hold`: won or lost, gone for good) or was never started after all (free again) */
  | { t: 'mission-done'; id: string; hold: boolean }
  /** tracks round us, for the trains the server runs */
  | { t: 'rail'; segments: RailSegment[] }
  /** we pushed, pulled, blew up, set fire to or doused a train car */
  | { t: 'train-action'; id: string; index: number; action: TrainAction; at: [number, number] }
  /** what we did to the world (marks, glass, trees, props, window fires) and the shots and bursts that did it */
  | { t: 'world-damage'; changes: WorldChange[] };

export type ServerMessage =
  | { t: 'welcome'; id: string }
  | { t: 'snap'; at: number; players: NetPlayer[] }
  | { t: 'chat'; id: string; name: string; text: string; at: number }
  /** a bullet of player `from` hit us */
  | { t: 'hit'; from: string; name: string; dmg: number; lightning?: boolean }
  /** player `id` was blown up by player `by` (to everybody) */
  | { t: 'down'; id: string; name: string; by: string; byName: string }
  /** the traffic player `from` drives */
  | { t: 'traffic'; from: string; at: number; cars: TrafficCar[] }
  /** somebody's bullet hit one of our traffic cars */
  | { t: 'thit'; id: string; from: string; dmg: number; lightning?: boolean }
  /** somebody hijacked one of the cars we parked */
  | { t: 'take'; id: string; from: string }
  /** the server will not take us: an outdated page, or no room */
  | { t: 'reject'; reason: 'version' | 'full' }
  /** missions somebody has taken (`reset`: the full list starts here, forget the old one) */
  | { t: 'mission-claimed'; ids: string[]; reset?: true }
  /** missions free again */
  | { t: 'mission-open'; ids: string[] }
  | { t: 'claim-result'; id: string; attempt?: number; ok: boolean; unavailable?: true }
  /** every train car near us, as the server runs them, stamped with the server's clock (ms) */
  | { t: 'trains'; at: number; cars: CarPose[] }
  | { t: 'worm-holes'; holes: SharedHole[] }
  | { t: 'world-damage'; changes: WorldChange[] };

/** A mission's or a special car's job's place on the board all players share (taken ones are gone for good). */
export const SHARED_MISSION_ID = /^m:(arena|race|delivery|collect|invasion|ufo|battle|future|dragon|fire|taxi|ambulance|tour|impound|wanted):\d{1,2}\/\d{1,7}\/\d{1,7}:\d{1,2}$/;

const plain = (raw: unknown, max: number) => String(raw ?? '').replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, max);

/** Names are short and plain: no markup, no control characters. */
export function cleanName(raw: unknown, fallback: string) {
  return plain(raw, 24) || fallback;
}

/** A chat line: plain text, one line, CHAT_MAX characters at most. */
export function cleanChat(raw: unknown) {
  return plain(raw, CHAT_MAX);
}
