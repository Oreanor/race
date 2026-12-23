import { vehicleMaxHp } from '../config/vehicle.config.ts';
import { NET_HZ, NET_IDLE_MS, NET_PATH, NET_PORT, NET_VERSION, type ClientMessage, type NetPlayer, type ServerMessage, type TrafficCar, type WalkerPose } from './protocol.ts';
import type { WorldChange } from './worldDamage.ts';
import type { CarPose, RailSegment, SharedHole, TrainAction } from '../game/Trains.ts';

// Client side of multiplayer, through our relay (server/multiplayer.ts): we
// report motion up to ten times a second, keep the last snapshots of everybody else
// and play them back a little behind real time, so remote cars glide between
// updates. Chat goes the same way. Reconnects on its own; with no relay the
// game plays alone.

export type RemotePlayer = {
  id: string; name: string; car: string;
  position: [number, number]; altitude: number; heading: number; speed: number;
  pitch: number; roll: number; busy: boolean;
  /** health points, capped by the car's maxHp */
  hp: number;
  walker?: WalkerPose;
};
export type ChatLine = { id: string; name: string; text: string; at: number; mine: boolean };
/** what the server told us about the connection itself */
export type NetNotice = 'online' | 'offline' | 'outdated' | 'full';

export interface Net {
  readonly online: boolean;
  /** our car; sent at most NET_HZ times a second */
  report(position: [number, number], altitude: number, heading: number, speed: number, pitch: number, roll: number, car: string, busy: boolean, hp: number, walker?: WalkerPose): void;
  rename(name: string): void;
  say(text: string): void;
  /** everybody else, smoothly placed for this moment */
  players(): RemotePlayer[];
  onChat: (line: ChatLine) => void;
  onNotice: (notice: NetNotice) => void;
  /** our bullet hit player `id` */
  hit(id: string, lightning?: boolean): void;
  /** we were blown up by player `by` */
  down(by: string): void;
  /** a bullet of another player hit us */
  onHit: (from: string, name: string, damage: number, lightning?: boolean) => void;
  /** our id on the server, null while not connected */
  readonly id: string | null;
  /** the traffic we drive, for everybody around */
  traffic(cars: TrafficCar[]): void;
  /** our bullet hit a traffic car somebody else drives */
  trafficHit(id: string, damage: number, lightning?: boolean): void;
  /** we hijacked a car somebody else parked */
  take(id: string): void;
  /** the traffic another player drives */
  onTraffic: (from: string, cars: TrafficCar[]) => void;
  /** a bullet hit a traffic car we drive */
  onTrafficHit: (id: string, from: string, damage: number, lightning?: boolean) => void;
  /** somebody hijacked a car we parked */
  onTake: (id: string) => void;
  /** we would start a shared mission: true once the server says it is ours (false: taken, null: unconfirmed) */
  claimMission(id: string, p: [number, number]): Promise<boolean | null>;
  /** our shared mission is over (`hold`: gone for good) or was never started after all */
  missionDone(id: string, hold: boolean): void;
  /** missions somebody else took (`reset`: the server's whole list starts here) */
  onMissionClaimed: (ids: string[], reset: boolean) => void;
  /** missions free again */
  onMissionOpen: (ids: string[]) => void;
  /** something we did to the world, for everybody round us */
  worldDamage(change: WorldChange): void;
  onWorldDamage: (changes: WorldChange[]) => void;
  /** the tracks round us, for the trains the server runs */
  rails(segments: RailSegment[]): void;
  trainAction(id: string, index: number, action: TrainAction, at: [number, number]): void;
  /** the train cars round us, as the server ran them at `at` (its clock, ms) */
  onTrains: (cars: CarPose[], at: number) => void;
  onHoles?: (holes: SharedHole[]) => void;
  /** the server's clock now (ms), as well as we can tell */
  serverNow(): number;
  /** somebody was blown up by somebody (`mine`: by us) */
  onDown: (event: { id: string; name: string; by: string; byName: string; mine: boolean; me: boolean }) => void;
  close(): void;
}

const KEEP = 12;
/** The relay limits UTF-8 bytes. ASCII snapshots need no second buffer. */
const TRAFFIC_BYTES = 30_000;
const encoder = new TextEncoder();
function exceedsTrafficLimit(text: string) {
  return text.length > TRAFFIC_BYTES || (text.length > TRAFFIC_BYTES / 3 &&
    /[^\x00-\x7f]/.test(text) && encoder.encode(text).byteLength > TRAFFIC_BYTES);
}

export function interpolateWalker(from: WalkerPose | undefined, to: WalkerPose | undefined, t: number): WalkerPose | undefined {
  const pose = t < 0.5 ? from : to;
  if (!pose || !from || !to) return pose;
  const a = from.wallGrip, b = to.wallGrip;
  const sameGrip = a && b && a.edge[0] === b.edge[0] && a.edge[1] === b.edge[1] && b.elapsed >= a.elapsed;
  const mix = (x = 0, y = 0) => x + (y - x) * t;
  return { ...pose, crouch: mix(from.crouch, to.crouch),
    sideRoll: pose.sideRoll === undefined ? undefined : mix(from.sideRoll, to.sideRoll),
    jumpSpread: pose.jumpSpread === undefined ? undefined : mix(from.jumpSpread, to.jumpSpread),
    boost: mix(from.boost, to.boost), jetUp: mix(from.jetUp, to.jetUp), strafe: mix(from.strafe, to.strafe),
    wallGrip: sameGrip ? { ...b, elapsed: mix(a.elapsed, b.elapsed) } : pose.wallGrip,
    worm: pose.worm && from.worm && to.worm ? { ...pose.worm, peek: mix(from.worm.peek, to.worm.peek) } : pose.worm };
}

const lerpAngle = (a: number, b: number, t: number) => {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
};

/** Recent samples per player, played back `delay` ms behind the sender's clock. */
class Playback {
  private history = new Map<string, { at: number; p: NetPlayer }[]>();
  /** sender clock minus ours */
  private skew = 0;
  constructor(private delay: number) {}

  /** One player's sample, stamped by the server (ms). */
  add(at: number, p: NetPlayer) {
    const list = this.history.get(p.id) ?? [];
    if (list.length && list[list.length - 1].at >= at) return; // nothing new
    list.push({ at, p });
    if (list.length > KEEP) list.shift();
    this.history.set(p.id, list);
  }
  clock(at: number) { this.skew = this.skew ? this.skew * 0.9 + (at - Date.now()) * 0.1 : at - Date.now(); }
  /** the sender's clock now (ms) */
  now() { return Date.now() + this.skew; }
  keepOnly(ids: Set<string>) { for (const id of [...this.history.keys()]) if (!ids.has(id)) this.history.delete(id); }
  clear() { this.history.clear(); }

  players(): RemotePlayer[] {
    const t = Date.now() + this.skew - this.delay;
    const out: RemotePlayer[] = [];
    for (const list of this.history.values()) {
      if (!list.length) continue;
      let a = list[0], b = list[list.length - 1];
      for (let i = 0; i + 1 < list.length; i++) if (list[i].at <= t && list[i + 1].at >= t) { a = list[i]; b = list[i + 1]; break; }
      // past the newest sample: hold it (a moment of lag must not fling the car on)
      let k = b.at > a.at ? Math.max(0, Math.min(1, (t - a.at) / (b.at - a.at))) : 1;
      const p = b.p, q = a.p;
      // a worm's other end took the lead: it did not fly there, it is the one end or the other
      if (q.walker?.worm?.flipSeq !== p.walker?.worm?.flipSeq) k = Math.round(k);
      const mix = (x: number | undefined, y: number | undefined) => (x ?? 0) + ((y ?? 0) - (x ?? 0)) * k;
      out.push({
        id: p.id, name: p.name, car: p.car,
        position: [q.p[0] + (p.p[0] - q.p[0]) * k, q.p[1] + (p.p[1] - q.p[1]) * k],
        altitude: mix(q.a, p.a),
        heading: lerpAngle(q.h, p.h, k),
        speed: p.s,
        pitch: mix(q.pt, p.pt),
        roll: mix(q.rl, p.rl),
        busy: p.busy,
        hp: p.hp ?? vehicleMaxHp(p.car),
        walker: interpolateWalker(q.car === p.car ? q.walker : undefined, p.walker, k),
      });
    }
    return out;
  }
}

/**
 * Default relay. Through the relay's own port (or a tunnel to it) the game and
 * the multiplayer share one origin: `/mp` on the same host. Opened straight from
 * the Next dev server (port 3000), it goes to the relay's port on the same host.
 */
export function defaultServerUrl() {
  const env = (process.env.NEXT_PUBLIC_MP_URL ?? '').trim();
  // 'off': a single-player build (e.g. on Vercel, with no relay): no socket, no reconnect notices
  if (env === 'off') return '';
  if (env) return env;
  if (typeof location === 'undefined') return '';
  const ws = location.protocol === 'https:' ? 'wss' : 'ws';
  if (location.port === '3000') return `${ws}://${location.hostname}:${NET_PORT}${NET_PATH}`;
  return `${ws}://${location.host}${NET_PATH}`;
}

export class SocketNet implements Net {
  id: string | null = null;
  private socket: WebSocket | null = null;
  private playback = new Playback(160);
  private lastReport = -Infinity;
  private lastState = '';
  private stateAt = -Infinity;
  private lastTraffic = '';
  private trafficAt = -Infinity;
  private retry = 1000;
  private closed = false;
  /** the server said this page is outdated: no point knocking again */
  private refused = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  onChat: (line: ChatLine) => void = () => {};
  onNotice: (notice: NetNotice) => void = () => {};
  onHit: Net['onHit'] = () => {};
  onTraffic: Net['onTraffic'] = () => {};
  onTrafficHit: Net['onTrafficHit'] = () => {};
  onTake: Net['onTake'] = () => {};
  onMissionClaimed: Net['onMissionClaimed'] = () => {};
  onMissionOpen: Net['onMissionOpen'] = () => {};
  onWorldDamage: Net['onWorldDamage'] = () => {};
  onTrains: Net['onTrains'] = () => {};
  onHoles: Net['onHoles'];
  private nextAttempt = 0;
  private claims = new Map<string, (ok: boolean | null, reply?: number) => void>();
  private worldQueue: WorldChange[] = [];
  onDown: Net['onDown'] = () => {};

  constructor(private url: string, private name: string, private car: string) { this.open(); }

  get online() { return this.socket?.readyState === WebSocket.OPEN && this.id != null; }

  private open() {
    if (this.closed || this.refused) return;
    let socket: WebSocket;
    try { socket = new WebSocket(this.url); } catch { this.later(); return; }
    this.socket = socket;
    socket.onopen = () => {
      this.lastReport = this.stateAt = this.trafficAt = -Infinity;
      this.lastState = this.lastTraffic = '';
      this.send({ t: 'hello', v: NET_VERSION, name: this.name, car: this.car });
    };
    socket.onmessage = (event) => {
      let message: ServerMessage;
      try { message = JSON.parse(String(event.data)); } catch { return; }
      if (message.t === 'welcome') { this.id = message.id; this.retry = 1000; this.onNotice('online'); return; }
      if (message.t === 'reject') {
        if (message.reason === 'version') this.refused = true;
        else this.retry = 30000; // full: try again in a while
        this.onNotice(message.reason === 'version' ? 'outdated' : 'full');
        return;
      }
      if (message.t === 'chat') {
        this.onChat({ id: message.id, name: message.name, text: message.text, at: message.at, mine: message.id === this.id });
        return;
      }
      if (message.t === 'hit') { this.onHit(message.from, message.name, message.dmg, message.lightning); return; }
      if (message.t === 'traffic') { this.onTraffic(message.from, message.cars); return; }
      if (message.t === 'thit') { this.onTrafficHit(message.id, message.from, message.dmg, message.lightning); return; }
      if (message.t === 'take') { this.onTake(message.id); return; }
      if (message.t === 'mission-claimed') { this.onMissionClaimed(message.ids, message.reset === true); return; }
      if (message.t === 'mission-open') { this.onMissionOpen(message.ids); return; }
      if (message.t === 'claim-result') { this.claims.get(message.id)?.(message.unavailable ? null : message.ok, message.attempt); return; }
      if (message.t === 'world-damage') { this.onWorldDamage(message.changes); return; }
      if (message.t === 'trains') { this.onTrains(message.cars, message.at); return; }
      if (message.t === 'worm-holes') { this.onHoles?.(message.holes); return; }
      if (message.t === 'down') {
        this.onDown({ id: message.id, name: message.name, by: message.by, byName: message.byName, mine: message.by === this.id, me: message.id === this.id });
        return;
      }
      if (message.t !== 'snap') return;
      this.playback.clock(message.at);
      const seen = new Set<string>();
      for (const p of message.players) if (p.id !== this.id) { seen.add(p.id); this.playback.add(message.at, p); }
      this.playback.keepOnly(seen);
    };
    socket.onclose = () => {
      const was = this.id != null;
      this.id = null;
      this.playback.clear();
      this.worldQueue = [];
      for (const claim of this.claims.values()) claim(null);
      if (was) this.onNotice('offline');
      this.later();
    };
    socket.onerror = () => socket.close();
  }

  private later() {
    if (this.closed || this.refused) return;
    this.timer = setTimeout(() => this.open(), this.retry);
    this.retry = Math.min(30000, this.retry * 2);
  }

  private send(message: ClientMessage) {
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(message));
  }

  report(position: [number, number], altitude: number, heading: number, speed: number, pitch: number, roll: number, car: string, busy: boolean, hp: number, walker?: WalkerPose) {
    const now = performance.now();
    this.car = car;
    if (this.socket?.readyState !== WebSocket.OPEN || now - this.lastReport < 1000 / NET_HZ) return;
    this.lastReport = now;
    const r = (v: number, k = 1000) => Math.round(v * k) / k; // a smaller message
    const state = JSON.stringify({ t: 'state', p: [r(position[0], 1e7), r(position[1], 1e7)], a: r(altitude, 100), h: r(heading), s: r(speed, 100), pt: r(pitch), rl: r(roll), car, busy, hp: r(hp, 10), walker } satisfies ClientMessage);
    if (state !== this.lastState || now - this.stateAt >= NET_IDLE_MS) {
      this.socket.send(state);
      this.stateAt = now;
      this.lastState = state;
    }
    // The local car can be stationary throughout a burst of world changes.
    if (this.worldQueue.length) this.send({ t: 'world-damage', changes: this.worldQueue.splice(0, 24) });
  }

  rename(name: string) { this.name = name; this.send({ t: 'hello', v: NET_VERSION, name, car: this.car }); }
  say(text: string) { this.send({ t: 'chat', text }); }
  hit(id: string, lightning?: boolean) { this.send({ t: 'hit', id, lightning }); }
  traffic(cars: TrafficCar[]) {
    if (this.socket?.readyState !== WebSocket.OPEN) return;
    // the relay hangs up on a message over its limit (32 KB): a battle's units with all their poses can
    // come near it, so the farthest (they come last) stay home this time rather than the line going down
    let text = JSON.stringify({ t: 'traffic', cars } satisfies ClientMessage);
    while (exceedsTrafficLimit(text) && cars.length) {
      cars = cars.slice(0, Math.floor(cars.length * 0.8));
      text = JSON.stringify({ t: 'traffic', cars } satisfies ClientMessage);
    }
    const now = performance.now();
    // Stay below SharedTraffic's 1.5 s leader timeout, including a missed frame.
    if (text === this.lastTraffic && now - this.trafficAt < 750) return;
    this.socket.send(text);
    this.lastTraffic = text;
    this.trafficAt = now;
  }
  rails(segments: RailSegment[]) { this.send({ t: 'rail', segments }); }
  trainAction(id: string, index: number, action: TrainAction, at: [number, number]) {
    this.send({ t: 'train-action', id, index, action, at });
  }
  trafficHit(id: string, dmg: number, lightning?: boolean) { this.send({ t: 'thit', id, dmg, lightning }); }
  take(id: string) { this.send({ t: 'take', id }); }
  worldDamage(change: WorldChange) {
    if (!this.online) return;
    if (this.worldQueue.length >= 240) this.worldQueue.shift();
    this.worldQueue.push(change);
  }
  claimMission(id: string, p: [number, number]) {
    if (!this.online || this.claims.has(id)) return Promise.resolve(null);
    return new Promise<boolean | null>(resolve => {
      const attempt = ++this.nextAttempt;
      const finish = (ok: boolean | null, reply?: number) => {
        if (reply != null && reply !== attempt) return;
        clearTimeout(timeout);
        this.claims.delete(id);
        resolve(ok);
      };
      const timeout = setTimeout(() => {
        finish(null);
        // a yes that comes too late would hold the mission from everybody for nothing
        this.send({ t: 'mission-done', id, hold: false });
      }, 5000);
      this.claims.set(id, finish);
      this.send({ t: 'claim-mission', id, p, attempt });
    });
  }
  missionDone(id: string, hold: boolean) { this.send({ t: 'mission-done', id, hold }); }
  serverNow() { return this.playback.now(); }
  down(by: string) { this.send({ t: 'down', by }); }
  players() { return this.playback.players(); }

  close() {
    this.closed = true;
    // A deliberate exit while awaiting a reply must not consume the marker.
    for (const id of this.claims.keys()) this.missionDone(id, false);
    if (this.timer) clearTimeout(this.timer);
    this.socket?.close();
  }
}

/** The relay this page talks to, or null to play alone. */
export function createNet(name: string, car: string): Net | null {
  const url = defaultServerUrl();
  return url ? new SocketNet(url, name, car) : null;
}
