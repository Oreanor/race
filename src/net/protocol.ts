import { BASE_PATH } from '../config/basePath.ts';
import type { LizardWallGrip } from '../game/Spider.ts';
import type { CityPose } from '../game/traffic/CityPatrol.ts';
// Multiplayer wire format, shared by the server (server/multiplayer.ts) and
// the client (net/NetClient). The world itself needs no syncing: every client
// builds it from the same map tiles. Only the players travel over the wire.

/** bump when the messages change: an old tab is told to reload instead of sending junk */
export const NET_VERSION = 5;
/** the relay's port: it serves the game (proxying Next) and the multiplayer socket */
export const NET_PORT = 3001;
/** the multiplayer socket's path on that port */
/** the multiplayer socket, under the game's base path (config/basePath) */
export const NET_PATH = `${BASE_PATH}/mp`;
/** how often a client reports its car, and the server sends everyone a snapshot */
export const NET_HZ = 10;
/** chat line length */
export const CHAT_MAX = 160;
/** one bullet's damage to another player (the same as to a bot) */
export const HIT_DAMAGE = 15;
/** farther than this, a hit is not believed (m) */
export const HIT_RANGE = 250;
/** shared traffic: cars one player drives (and parks, and the police after them) for everybody around */
export const TRAFFIC_MAX = 40;

/** A car of the shared traffic. Its id starts with the driving player's id and a colon. */
export type TrafficCar = { id: string; car: string; p: [number, number]; h: number; s: number; hp: number;
  /** parked: can be hijacked */ pk?: 1; city?: CityPose; by?: string };

export type WalkerPose = {
  airborne: boolean; crouch: number; jumpSpread?: number; wallGrip?: LizardWallGrip;
  boost?: number; jetUp?: number; strafe?: number;
  /** the worm: under the ground (and a count of its dives and surfacings), half way up out of it (and a count of those, a roar each) */
  worm?: WormPose;
};
export type WormPose = { under: boolean; seq: number; peek: number; peekSeq: number };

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
    jumpSpread: within(pose.jumpSpread, 0, 1) ? pose.jumpSpread : undefined,
    wallGrip: !pose.airborne && goodGrip ? { edge: [grip.edge[0], grip.edge[1]], elapsed: grip.elapsed, heading: grip.heading,
      base: grip.base, top: grip.top, entryAltitude: grip.entryAltitude, hangAltitude: grip.hangAltitude } : undefined,
    boost: within(pose.boost, 0, 1) ? pose.boost : undefined, jetUp: within(pose.jetUp, 0, 1) ? pose.jetUp : undefined,
    strafe: within(pose.strafe, -100, 100) ? pose.strafe : undefined,
    worm: readWormPose(pose.worm) };
}

function readWormPose(raw: unknown): WormPose | undefined {
  if (!raw || typeof raw !== 'object') return;
  const w = raw as Partial<WormPose>;
  const count = (x: unknown): x is number => Number.isInteger(x) && (x as number) >= 0 && (x as number) < 1e9;
  if (typeof w.under !== 'boolean' || !count(w.seq) || !count(w.peekSeq) || typeof w.peek !== 'number' || !(w.peek >= 0 && w.peek <= 1)) return;
  return { under: w.under, seq: w.seq, peek: w.peek, peekSeq: w.peekSeq };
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
  | { t: 'hit'; id: string }
  /** we were blown up by player `by` */
  | { t: 'down'; by: string }
  /** the traffic we drive, NET_HZ times a second */
  | { t: 'traffic'; cars: TrafficCar[] }
  /** our bullet hit a traffic car (goes to the player driving it) */
  | { t: 'thit'; id: string }
  /** we hijacked a parked traffic car (goes to the player who parked it) */
  | { t: 'take'; id: string };

export type ServerMessage =
  | { t: 'welcome'; id: string }
  | { t: 'snap'; at: number; players: NetPlayer[] }
  | { t: 'chat'; id: string; name: string; text: string; at: number }
  /** a bullet of player `from` hit us */
  | { t: 'hit'; from: string; name: string; dmg: number }
  /** player `id` was blown up by player `by` (to everybody) */
  | { t: 'down'; id: string; name: string; by: string; byName: string }
  /** the traffic player `from` drives */
  | { t: 'traffic'; from: string; at: number; cars: TrafficCar[] }
  /** somebody's bullet hit one of our traffic cars */
  | { t: 'thit'; id: string; from: string }
  /** somebody hijacked one of the cars we parked */
  | { t: 'take'; id: string; from: string }
  /** the server will not take us: an outdated page, or no room */
  | { t: 'reject'; reason: 'version' | 'full' };

const plain = (raw: unknown, max: number) => String(raw ?? '').replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, max);

/** Names are short and plain: no markup, no control characters. */
export function cleanName(raw: unknown, fallback: string) {
  return plain(raw, 24) || fallback;
}

/** A chat line: plain text, one line, CHAT_MAX characters at most. */
export function cleanChat(raw: unknown) {
  return plain(raw, CHAT_MAX);
}
