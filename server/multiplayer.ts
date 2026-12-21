// The game's front door, one port for everything (easy to tunnel):
//   /mp      multiplayer: everybody in one shared world. Clients report their
//            motion up to 10 times a second. Idle clients keep a slower
//            heartbeat. No accounts: any name will do.
//   anything else is passed through to the Next.js server (dev or prod),
//            websockets included (dev hot reload).
//
//   npm run build && npm start   (or npm run dev)   → Next on :3000
//   npm run server                                  → open http://localhost:3001
//   tunnel port 3001, e.g.  cloudflared tunnel --url http://localhost:3001
//
// Env: MP_HOST (all interfaces), MP_PORT (3001), MP_NEXT_PORT / MP_NEXT_HOST (127.0.0.1:3000), MP_MAX_PLAYERS (100);
// MP_TUNNEL=1 opens a Cloudflare tunnel and tells the public site (server/tunnel.ts).

import { MissionStore } from './MissionStore.ts';
import { WormHoles } from './WormHoles.ts';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import net from 'node:net';
import { WebSocketServer, type WebSocket } from 'ws';
import { startTunnel } from './tunnel.ts';
import { BASE_PATH } from '../src/config/basePath.ts';
import { isWheeledCar, vehicleMaxHp } from '../src/config/vehicle.config.ts';
import { BATTLE_TANK_ID, DINO_ID, DRAGON_ID, HUNTER_ID, MECH_ID, TANK_ID, WORM_ID } from '../src/game/mech/MechSpec.ts';
import { LIZARD_ID, SPIDER_ID } from '../src/game/Spider.ts';
import { FIGHTER_ID } from '../src/game/Fighter.ts';
import { LIGHTNING_DAMAGE, SAUCER_ID } from '../src/game/Saucer.ts';
import { RailNetwork, TrainTraffic, trainContact, type CarPose } from '../src/game/Trains.ts';
import { TrackDecks } from './TrackDecks.ts';
import { lasting, readWorldDamage, WORLD_KEEP_MS, type WorldChange, type WorldDamage, type WorldFire } from '../src/net/worldDamage.ts';
import { BATTLE_WEAPONS, cleanChat, cleanName, readWalkerPose, HIT_DAMAGE, HIT_RANGE, NET_HZ, NET_IDLE_MS, NET_PATH, NET_PORT, NET_VERSION, SHARED_MISSION_ID, TRAFFIC_MAX, TRAFFIC_PEER_RANGE, type ClientMessage, type NetPlayer, type ServerMessage, type TrafficCar } from '../src/net/protocol.ts';

const port = Number(process.env.MP_PORT) || NET_PORT;
const next = { host: process.env.MP_NEXT_HOST || '127.0.0.1', port: Number(process.env.MP_NEXT_PORT) || 3000 };
const MAX_PLAYERS = Number(process.env.MP_MAX_PLAYERS) || 100;
/** Includes the owner prefix and the serial number of a dispatched vehicle. */
const TRAFFIC_ID_MAX = 48;
/** Traffic that may carry a city pose (altitude, wall grip, shots): the walkers, the tanks and the beasts (on a mission too). */
const CITY_CARS = new Set([HUNTER_ID, MECH_ID, SPIDER_ID, TANK_ID, BATTLE_TANK_ID, DINO_ID, LIZARD_ID, DRAGON_ID, WORM_ID]);
/** connections from one address at most (a few tabs, not a flood) */
const MAX_PER_ADDRESS = 8;
/** a page that has not said hello within this long is dropped */
const SILENT_MS = 15_000;
/** messages per second a client may send (10 states + renames + chat, with slack) */
const RATE = 60;
/** bullet hits a client may claim a second (the gun fires 20) */
const HITS_PER_SECOND = 25;
/** past this many in one second it is not a game any more: disconnect */
const FLOOD = 120;
const CHAT_EVERY_MS = 700;
const RENAME_EVERY_MS = 1000;

// ---- multiplayer -------------------------------------------------------------

type Client = {
  socket: WebSocket;
  address: string;
  player: NetPlayer | null;
  heardAt: number;
  alive: boolean;
  /** messages in the current second */
  window: number;
  count: number;
  chatAt: number;
  /** hits claimed this second */
  hitWindow: number;
  hits: number;
  /** a "down" is believed only from a player who was hit lately, by the one who hit them */
  lastHitBy: string;
  lastHitAt: number;
  helloAt: number;
  trafficHits: Map<string, { shooter: string; at: number }>;
  traffic: Map<string, TrafficCar>;
  worldSeen: Set<number>;
  stateAt: number;
  railAt?: number;
  hasTrains?: boolean;
  holesSent?: string;
};

const clients = new Map<string, Client>();
const history = new MissionStore(process.env.MP_DATA_DIR ?? fileURLToPath(new URL('../data', import.meta.url)));
// Only uncommitted starts can still be returned by their owner.
const reservations = new Map<string, string>();
const rails = new RailNetwork();
const trains = new TrainTraffic(rails);
const shafts = new WormHoles();
const decks = TrackDecks.load();
const fittedHoles = new WeakMap<typeof shafts.holes[number],ReturnType<TrackDecks['fit']>>();
function refreshHoles() {
  trains.setTrackHoles(shafts.holes.map(hole => {
    let fitted = fittedHoles.get(hole);
    if (!fitted) fittedHoles.set(hole,fitted=decks.fit(hole));
    return fitted;
  }));
}
let trainsAt = Date.now();
const RAIL_RANGE = 5200;
const worldDamage = new Map<number, { at: number; change: WorldDamage | WorldFire }>();
const WORLD_REPLAY_MAX = 4096;
const WORLD_RADIUS = 2000;
let worldSerial = 0;
/** when a shooter → victim pair was last logged */
const loggedHits = new Map<string, number>();
let nextId = 1;
// A traffic packet includes parked and moving cars as well as a mission's units and their poses.
const players = new WebSocketServer({
  noServer: true, maxPayload: 32_768,
  // Negotiate compression for repetitive fleets, rail segments and snapshots. No shared
  // history between packets. Small server messages bypass zlib entirely.
  perMessageDeflate: {
    serverNoContextTakeover: true, clientNoContextTakeover: true,
    threshold: 768, zlibDeflateOptions: { level: 1 },
  },
});

const finite = (v: unknown, lo: number, hi: number): v is number => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
const point = (p: unknown): p is [number, number] =>
  Array.isArray(p) && p.length === 2 && finite(p[0], -180, 180) && finite(p[1], -85.1, 85.1);

/** Ground distance between two lng/lat points (m). */
function meters(a: [number, number], b: [number, number]) {
  const k = Math.cos((a[1] + b[1]) / 2 * Math.PI / 180);
  return Math.hypot((b[0] - a[0]) * 111320 * k, (b[1] - a[1]) * 111320);
}

function send(socket: WebSocket, message: ServerMessage) {
  if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(message));
}

function sendWorldDamage(client: Client, changes: Iterable<[number, { at: number; change: WorldChange }]>) {
  if (!client.player || client.socket.readyState !== client.socket.OPEN) return;
  const { p } = client.player;
  const batch: WorldChange[] = [];
  const now = Date.now();
  for (const [seq, { at, change }] of changes) {
    if (client.worldSeen.has(seq) || meters(p, change.at) > WORLD_RADIUS) continue;
    if (lasting(change)) client.worldSeen.add(seq);
    batch.push(change.kind === 'window-fire' ? { ...change, age: now - at } : change);
    // a newcomer to a street fought over gets its marks in a few seconds, not a minute
    if (batch.length === 200) break;
  }
  if (batch.length) send(client.socket, { t: 'world-damage', changes: batch });
}

function broadcast(message: ServerMessage) {
  const text = JSON.stringify(message);
  for (const client of clients.values()) if (client.player && client.socket.readyState === client.socket.OPEN) client.socket.send(text);
}

const addressOf = (request: http.IncomingMessage) =>
  String(request.headers['cf-connecting-ip'] ?? request.headers['x-forwarded-for'] ?? request.socket.remoteAddress ?? '').split(',')[0].trim();

players.on('connection', (socket: WebSocket, request: http.IncomingMessage) => {
  const address = addressOf(request);
  if (clients.size >= MAX_PLAYERS || [...clients.values()].filter((c) => c.address === address).length >= MAX_PER_ADDRESS) {
    send(socket, { t: 'reject', reason: 'full' });
    socket.close();
    return;
  }
  const id = `p${nextId++}`;
  const client: Client = { socket, address, player: null, heardAt: Date.now(), alive: true, window: 0, count: 0, chatAt: 0, helloAt: 0, hitWindow: 0, hits: 0, lastHitBy: '', lastHitAt: 0, trafficHits: new Map(), traffic: new Map(), worldSeen: new Set(), stateAt: -Infinity };
  clients.set(id, client);
  send(socket, { t: 'welcome', id });
  console.log(`[mp] ${id} connected from ${address} (${clients.size} online)`);

  socket.on('pong', () => { client.alive = true; });
  socket.on('message', (raw) => {
    const now = Date.now();
    // rate limit: drop past RATE a second, hang up past FLOOD
    const second = Math.floor(now / 1000);
    if (second !== client.window) { client.window = second; client.count = 0; }
    if (++client.count > FLOOD) { console.log(`[mp] ${id} flooding, disconnected`); socket.terminate(); return; }
    if (client.count > RATE) return;
    let message: ClientMessage;
    try { message = JSON.parse(String(raw)); } catch { return; }
    if (!message || typeof message !== 'object') return;
    client.heardAt = now;
    if (message.t === 'hello') {
      if (message.v !== NET_VERSION) { send(socket, { t: 'reject', reason: 'version' }); socket.close(); return; }
      if (client.player && now - client.helloAt < RENAME_EVERY_MS) return;
      client.helloAt = now;
      const name = cleanName(message.name, `Player ${id.slice(1)}`);
      const car = String(message.car ?? '01').slice(0, 8);
      // a second hello is a rename: keep the place
      if (client.player) client.player.name = name;
      else {
        client.player = { id, name, car, p: [0, 0], a: 0, h: 0, s: 0, pt: 0, rl: 0, busy: false, hp: vehicleMaxHp(car) };
        // the whole list, in parts: the first replaces whatever the page kept from an earlier connection
        const claimed = [...history.taken];
        for (let i = 0; i === 0 || i < claimed.length; i += 100) {
          send(socket, { t: 'mission-claimed', ids: claimed.slice(i, i + 100), ...(i === 0 ? { reset: true as const } : {}) });
        }
      }
      console.log(`[mp] ${id} is "${name}"`);
      return;
    }
    if (!client.player) return; // nothing before hello
    if (message.t === 'state') {
      const p = message.p;
      if (!Array.isArray(p) || !finite(p[0], -180, 180) || !finite(p[1], -85.1, 85.1)) return;
      const player = client.player;
      client.stateAt = now;
      player.p = [p[0], p[1]];
      if (finite(message.a, -1000, 20000)) player.a = message.a;
      if (finite(message.h, -100, 100)) player.h = message.h;
      if (finite(message.s, -200, 200)) player.s = message.s;
      player.pt = finite(message.pt, -1.6, 1.6) ? message.pt : 0;
      player.rl = finite(message.rl, -1.6, 1.6) ? message.rl : 0;
      const previousMaxHp = vehicleMaxHp(player.car);
      if (typeof message.car === 'string') player.car = message.car.slice(0, 8);
      player.busy = message.busy === true;
      player.walker = player.busy ? undefined : readWalkerPose(message.walker);
      const maxHp = vehicleMaxHp(player.car);
      player.hp = finite(message.hp, 0, maxHp) ? message.hp : (player.hp / previousMaxHp) * maxHp;
      if (player.car === WORM_ID && player.hp > 0 && player.walker?.worm && !player.walker.airborne) {
        if (shafts.follow(id, now, player.p, player.a, player.h, player.walker.worm)) refreshHoles();
      } else shafts.forget(id);
      return;
    }
    if (message.t === 'rail') {
      if (now - client.stateAt > 2500 || now - (client.railAt ?? -Infinity) < 70 || !Array.isArray(message.segments)) return;
      client.railAt = now;
      for (const segment of message.segments.slice(0, 192)) {
        if (rails.nodes.size >= 300_000) break;
        if (!Array.isArray(segment)) continue;
        const [kind, a, b] = segment;
        if ((kind !== 'rail' && kind !== 'tram') || !point(a) || !point(b) || meters(a, b) > 2500
          || meters(client.player.p, a) > RAIL_RANGE || meters(client.player.p, b) > RAIL_RANGE) continue;
        const [, , , ha, hb] = segment;
        if (finite(ha, -1000, 20000) && finite(hb, -1000, 20000) && Math.abs(ha - hb) < 3 + meters(a, b) * 0.3) {
          rails.addSegment([kind, a, b, ha, hb]);
        } else rails.addSegment([kind, a, b]);
      }
      return;
    }
    if (message.t === 'train-action') {
      const { id: trainId, index, action, at } = message;
      if (typeof trainId !== 'string' || !Number.isInteger(index) || !point(at)
        || !['push', 'pull', 'blast', 'fire', 'douse'].includes(action)) return;
      const reach = action === 'blast' || action === 'fire' ? 2500 : 350;
      if (meters(client.player.p, at) > reach) return;
      const car = trains.poses().find(car => car.trainId === trainId && car.index === index);
      const contactRange = action === 'pull' ? 180 : action === 'blast' ? 155 : 28;
      if (!car || trainContact(car, at).distance > contactRange) return;
      trains.act(trainId, index, action, at);
      return;
    }
    if (message.t === 'claim-mission') {
      const { id: mission, p } = message;
      if (typeof mission !== 'string' || !SHARED_MISSION_ID.test(mission)) return;
      const at = client.player.p;
      const valid = Array.isArray(p) && finite(p[0], -180, 180) && finite(p[1], -85.1, 85.1)
        && (at[0] !== 0 || at[1] !== 0) && meters(at, p) <= 120;
      const ok = valid && history.change(mission, true);
      if (ok) reservations.set(mission, id);
      const attempt = Number.isSafeInteger(message.attempt) ? message.attempt : undefined;
      // An invalid position or a failed write says nothing about who owns the job.
      const unavailable = !ok && !history.taken.has(mission) ? true : undefined;
      send(socket, { t: 'claim-result', id: mission, ok, attempt, unavailable });
      if (ok) for (const [other, c] of clients) {
        if (other !== id && c.player) send(c.socket, { t: 'mission-claimed', ids: [mission] });
      }
      return;
    }
    if (message.t === 'mission-done') {
      const mission = String(message.id);
      if (reservations.get(mission) !== id) return;
      reservations.delete(mission);
      if (message.hold === false && history.change(mission, false)) {
        broadcast({ t: 'mission-open', ids: [mission] });
      }
      return;
    }
    if (message.t === 'world-damage') {
      if (!Array.isArray(message.changes)) return;
      const batch = new Map<number, { at: number; change: WorldChange }>();
      for (const raw of message.changes.slice(0, 24)) {
        const change = readWorldDamage(raw);
        if (!change || meters(client.player.p, change.at) > WORLD_RADIUS) continue;
        if (change.kind === 'trace' && (meters(client.player.p, change.at) > 160 || meters(change.at, change.end) > 3000)) continue;
        if (change.kind === 'blast' && meters(change.from, change.at) > 3000) continue;
        const seq = ++worldSerial;
        const entry = { at: now, change };
        // marks and fires stay for whoever comes by later; a shot's flash and a burst are over at once
        if (lasting(change)) {
          client.worldSeen.add(seq);
          worldDamage.set(seq, { at: now, change });
        }
        batch.set(seq, entry);
      }
      while (worldDamage.size > WORLD_REPLAY_MAX) worldDamage.delete(worldDamage.keys().next().value!);
      if (batch.size) for (const other of clients.values()) if (other !== client) sendWorldDamage(other, batch);
      return;
    }
    if (message.t === 'hit') {
      // the shooter's word, checked: not too often, not too far, not a player on a mission
      const victim = clients.get(String(message.id));
      const shooter = client.player;
      if (!victim?.player || victim === client || victim.player.busy || shooter.busy) return;
      const second = Math.floor(now / 1000);
      if (second !== client.hitWindow) { client.hitWindow = second; client.hits = 0; }
      if (++client.hits > HITS_PER_SECOND) return;
      if (meters(shooter.p, victim.player.p) > HIT_RANGE) return;
      victim.lastHitBy = id;
      victim.lastHitAt = now;
      const lightning = shooter.car === SAUCER_ID && message.lightning === true || undefined;
      send(victim.socket, { t: 'hit', from: id, name: shooter.name, dmg: lightning ? LIGHTNING_DAMAGE : HIT_DAMAGE, lightning });
      // a line in the log now and then: who is shooting whom
      if (now - (loggedHits.get(id + '>' + victim.player.id) ?? 0) > 5000) {
        loggedHits.set(id + '>' + victim.player.id, now);
        console.log(`[mp] ${shooter.name} (${id}) hits ${victim.player.name} (${victim.player.id})`);
      }
      return;
    }
    if (message.t === 'traffic') {
      // a player's traffic, to everybody else: a few cars, sane numbers, ids of their own
      if (!Array.isArray(message.cars)) return;
      const cars: TrafficCar[] = [];
      for (const c of message.cars.slice(0, TRAFFIC_MAX)) {
        if (!c || typeof c.id !== 'string' || !c.id.startsWith(id + ':') || c.id.length > TRAFFIC_ID_MAX) continue;
        if (!Array.isArray(c.p) || !finite(c.p[0], -180, 180) || !finite(c.p[1], -85.1, 85.1)) continue;
        if (meters(c.p, client.player.p) > 3000) continue;
        const car = String(c.car ?? '01').slice(0, 8);
        const hp = Number.isFinite(c.hp) ? Math.max(0, Math.min(c.hp, vehicleMaxHp(car))) : 0;
        const last = client.trafficHits.get(c.id);
        const city = c.city && finite(c.city.altitude, -1000, 20000) && finite(c.city.pitch, -1.6, 1.6)
          && CITY_CARS.has(car) ? { altitude: c.city.altitude, pitch: c.city.pitch } as NonNullable<TrafficCar['city']> : undefined;
        const shot = c.city?.shot;
        const web = c.city?.web;
        const team = c.team === 'red' || c.team === 'blue' ? c.team : undefined;
        const fx = c.shot;
        const battleShot = team && fx && finite(fx.seq, 0, 1e12) && Array.isArray(fx.point)
          && finite(fx.point[0], -180, 180) && finite(fx.point[1], -85.1, 85.1) && meters(c.p, fx.point) < 3000
          && finite(fx.altitude, -1000, 20000) && BATTLE_WEAPONS.includes(fx.kind)
          ? { seq: fx.seq, point: fx.point, altitude: fx.altitude, kind: fx.kind, hit: fx.hit === true } : undefined;
        const jet = c.fighter;
        const fighter = car === FIGHTER_ID && jet && finite(jet.altitude, -1000, 20000)
          && finite(jet.pitch, -Math.PI, Math.PI) && finite(jet.roll, -Math.PI, Math.PI)
          ? { altitude: jet.altitude, pitch: jet.pitch, roll: jet.roll } : undefined;
        const saucer = c.ufo;
        const ufo = car === SAUCER_ID && saucer && finite(saucer.altitude, -1000, 20000)
          && finite(saucer.ground, -1000, saucer.altitude) && ['hover', 'charge', 'beam'].includes(saucer.phase)
          ? { altitude: saucer.altitude, ground: saucer.ground, phase: saucer.phase, shown: saucer.shown !== false,
            hidden: saucer.hidden === true, glitch: finite(saucer.glitch, 0, 1) ? saucer.glitch : 0 } : undefined;
        if (city && c.city?.worm && car === WORM_ID) city.worm = readWalkerPose({ airborne: false, crouch: 0, worm: c.city.worm })?.worm;
        if (city && car === DRAGON_ID) {
          if (finite(c.city?.arrival, 0, 1)) city.arrival = c.city!.arrival;
          if (finite(c.city?.flying?.bank, -Math.PI, Math.PI)) city.flying = { bank: c.city!.flying!.bank };
          const portal = c.city?.portal;
          if (portal && Array.isArray(portal.position) && finite(portal.position[0], -180, 180) && finite(portal.position[1], -85.1, 85.1)
            && finite(portal.altitude, -1000, 20000)) city.portal = { position: portal.position, altitude: portal.altitude };
        }
        if (city && c.city?.grip) city.grip = readWalkerPose({ airborne: false, crouch: 0, wallGrip: c.city.grip })?.wallGrip;
        if (city && car === SPIDER_ID && web && Array.isArray(web.point) && finite(web.point[0], -180, 180) && finite(web.point[1], -85.1, 85.1)
          && finite(web.altitude, -1000, 20000) && meters(c.p, web.point) < 160) {
          city.web = { point: [web.point[0], web.point[1]], altitude: web.altitude };
        }
        if (city && shot && Array.isArray(shot.point) && finite(shot.point[0], -180, 180) && finite(shot.point[1], -85.1, 85.1)
          && finite(shot.altitude, -1000, 20000) && finite(shot.seq, 0, 1e12) && meters(c.p, shot.point) < 450) {
          const victim = last && shot.victim === last.shooter && now - last.at < 9500 ? shot.victim : undefined;
          const kind = shot.kind === 'eyes' && car === DINO_ID || shot.kind === 'web' && car === SPIDER_ID
            || shot.kind === 'bite' && car === DRAGON_ID || (shot.kind === 'ram' || shot.kind === 'roar') && car === DINO_ID
            ? shot.kind : undefined;
          city.shot = { point: [shot.point[0], shot.point[1]], altitude: shot.altitude, seq: shot.seq, victim, kind };
        }
        const by = city && hp === 0 && last && c.by === last.shooter && now - last.at < 12500 ? c.by : undefined;
        cars.push({ id: c.id, car, p: [c.p[0], c.p[1]], h: finite(c.h, -100, 100) ? c.h : 0,
          ...(finite(c.y, -1000, 20000) ? { y: c.y } : {}),
          shield: car === MECH_ID && team === 'red' && hp > 0 && c.pk !== 1 && c.shield === true ? true : undefined,
          horn: (c.horn === 'double' || c.horn === 'insistent') && hp > 0 && c.pk !== 1 && isWheeledCar(car) ? c.horn : undefined,
          s: finite(c.s, -200, 200) ? c.s : 0, hp, ...(c.pk === 1 ? { pk: 1 as const } : {}), city, by, team, fighter, ufo, shot: battleShot });
      }
      const previous = client.traffic;
      client.traffic = new Map(cars.map(car => [car.id, car]));
      for (const car of previous.values()) {
        if (car.city?.worm && !client.traffic.get(car.id)?.city?.worm) shafts.forget(id + '/' + car.id);
      }
      for (const car of client.traffic.values()) {
        if (!car.city?.worm || car.hp <= 0 || car.pk) continue;
        if (shafts.follow(id + '/' + car.id, now, car.p, car.city.altitude, car.h, car.city.worm)) refreshHoles();
      }
      let out: string | undefined;
      for (const [other, c] of clients) {
        if (other === id || !c.player || c.socket.readyState !== c.socket.OPEN || now - c.stateAt >= 6000) continue;
        if (meters(client.player.p, c.player.p) > TRAFFIC_PEER_RANGE) continue;
        out ??= JSON.stringify({ t: 'traffic', from: id, at: now, cars } satisfies ServerMessage);
        c.socket.send(out);
      }
      return;
    }
    if (message.t === 'take') {
      // a hijack: to the player who parked that car, if the thief stands near it
      const carId = String(message.id);
      const owner = clients.get(carId.split(':')[0]);
      if (!owner?.player || owner === client) return;
      const car = owner.traffic.get(carId);
      if (!car || !car.pk || car.hp <= 0 || meters(client.player.p, car.p) > 120) return;
      send(owner.socket, { t: 'take', id: carId, from: id });
      return;
    }
    if (message.t === 'thit') {
      // to the player driving that car, if the shooter could see it
      const carId = String(message.id);
      if (carId.length > TRAFFIC_ID_MAX) return;
      const owner = clients.get(carId.split(':')[0]);
      if (!owner?.player || owner === client) return;
      const second = Math.floor(now / 1000);
      if (second !== client.hitWindow) { client.hitWindow = second; client.hits = 0; }
      if (++client.hits > HITS_PER_SECOND) return;
      const car = owner.traffic.get(carId);
      if (!car || car.hp <= 0 || car.team === 'blue' || car.ufo?.hidden || !finite(message.dmg, 0.1, 10_000)
        || meters(client.player.p, car.p) > 3000) return;
      owner.trafficHits.set(carId, { shooter: id, at: now });
      if (owner.trafficHits.size > 256) owner.trafficHits.delete(owner.trafficHits.keys().next().value!);
      const lightning = client.player.car === SAUCER_ID && message.lightning === true || undefined;
      send(owner.socket, { t: 'thit', id: carId, from: id, dmg: lightning ? LIGHTNING_DAMAGE : message.dmg, lightning });
      return;
    }
    if (message.t === 'down') {
      const by = clients.get(String(message.by));
      if (!by?.player || client.lastHitBy !== by.player.id || now - client.lastHitAt > 5000) return;
      client.lastHitAt = 0;
      broadcast({ t: 'down', id, name: client.player.name, by: by.player.id, byName: by.player.name });
      console.log(`[mp] ${by.player.name} blew up ${client.player.name}`);
      return;
    }
    if (message.t === 'chat') {
      if (now - client.chatAt < CHAT_EVERY_MS) return;
      const text = cleanChat(message.text);
      if (!text) return;
      client.chatAt = now;
      broadcast({ t: 'chat', id, name: client.player.name, text, at: now });
      console.log(`[mp] ${client.player.name}: ${text}`);
    }
  });
  socket.on('close', (code) => {
    shafts.forget(id);
    for (const car of client.traffic.values()) shafts.forget(id + '/' + car.id);
    clients.delete(id);
    // a player gone mid-mission: the mission stays taken, like any other
    for (const [mission, owner] of reservations) if (owner === id) reservations.delete(mission);
    for (const pair of loggedHits.keys()) if (pair.startsWith(id + '>') || pair.endsWith('>' + id)) loggedHits.delete(pair);
    // 1001: tab closed; 1006: connection lost; 1009: message too big
    console.log(`[mp] ${id} left (${clients.size} online)${code === 1000 || code === 1001 ? '' : `, code ${code}`}`);
  });
  socket.on('error', () => socket.close());
});

let lastRoster = '';
let lastSnapshotAt = -Infinity;
setInterval(() => {
  const now = Date.now();
  for (const [id, client] of clients) {
    // a page that never said hello is dropped; a player whose tab is in the background
    // sends nothing (the browser stops drawing) but answers pings: their car stays where it was
    if (!client.player && now - client.heardAt > SILENT_MS) { client.socket.terminate(); clients.delete(id); }
  }
  // only players who have said hello and reported a place
  const list = [...clients.values()].map((c) => c.player).filter((p): p is NetPlayer => !!p && (p.p[0] !== 0 || p.p[1] !== 0));
  // Keep the clock in sync and announce joins/leaves promptly. A lone driver ignores
  // their own pose. With peers present keep the full interpolation rate during motion.
  const solo = clients.size === 1;
  const roster = solo ? list[0]?.id ?? '' : JSON.stringify(list);
  if (clients.size && (roster !== lastRoster || now - lastSnapshotAt >= NET_IDLE_MS)) {
    lastRoster = roster;
    lastSnapshotAt = now;
    const snapshot = JSON.stringify({ t: 'snap', at: now, players: list } satisfies ServerMessage);
    for (const { player, socket } of clients.values()) if (player && socket.readyState === socket.OPEN) socket.send(snapshot);
  }
  const observers = [...clients.values()].flatMap(({ player, stateAt }) => {
    if (!player || now - stateAt > 6000) return [];
    const { p, h } = player;
    const cos = Math.cos(p[1] * Math.PI / 180);
    return [{ position: p, hidden: (at: [number, number]) =>
      Math.sin(h) * (at[0] - p[0]) * cos + Math.cos(h) * (at[1] - p[1]) < 0 }];
  });
  trains.updateAround(Math.min(0.25, (now - trainsAt) / 1000), observers);
  trainsAt = now;
  // stamped like the snapshot: each page plays the trains back on the same clock as the players
  const cars = trains.poses().map(compactCar);
  for (const client of clients.values()) {
    const { player, socket, stateAt } = client;
    if (!player || now - stateAt >= 6000) continue;
    const nearby = cars.filter(car => meters(player.p, car.front) < 2400);
    const holes = shafts.holes.filter(hole => meters(player.p, hole.position) < 2400);
    const signature = holes.map(hole => hole.id).join(',');
    if (client.holesSent !== signature) {
      send(socket, { t: 'worm-holes', holes });
      client.holesSent = signature;
    }
    // Send the transition to empty once, so the last consist disappears immediately.
    if (nearby.length || client.hasTrains) send(socket, { t: 'trains', at: now, cars: nearby });
    client.hasTrains = nearby.length > 0;
  }
}, 1000 / NET_HZ);

/** A train car's pose rounded for the wire (1e-7 degrees: about a centimetre). */
function compactCar(car: CarPose): CarPose {
  const r = (v: number, k: number) => Math.round(v * k) / k;
  const at = (p: [number, number]): [number, number] => [r(p[0], 1e7), r(p[1], 1e7)];
  const { wreck } = car;
  return { trainId: car.trainId, index: car.index, kind: car.kind, reversed: car.reversed, front: at(car.front), back: at(car.back),
    ...(wreck ? { wreck: { roll: r(wreck.roll, 1e3), yaw: r(wreck.yaw, 1e3), burn: r(wreck.burn, 1e3) } } : {}) };
}

setInterval(() => {
  const centers = [...clients.values()].flatMap(({ player, stateAt }) => player && Date.now() - stateAt < 60_000 ? [player.p] : []);
  rails.pruneOutside(centers, RAIL_RANGE + 1500);
}, 20_000);

setInterval(() => {
  const cutoff = Date.now() - WORLD_KEEP_MS;
  for (const [seq, entry] of worldDamage) {
    if (entry.at >= cutoff) break;
    worldDamage.delete(seq);
  }
  for (const client of clients.values()) {
    if (client.worldSeen.size > WORLD_REPLAY_MAX) {
      for (const seq of client.worldSeen) if (!worldDamage.has(seq)) client.worldSeen.delete(seq);
    }
    if (worldDamage.size) sendWorldDamage(client, worldDamage);
  }
}, 1000);

// dead connections (a laptop lid closed, a tunnel dropped) answer no pings
setInterval(() => {
  for (const [id, client] of clients) {
    if (!client.alive) { client.socket.terminate(); clients.delete(id); continue; }
    client.alive = false;
    client.socket.ping();
  }
}, 10_000);

// ---- everything else goes to Next.js -------------------------------------------

const server = http.createServer((req, res) => {
  // the public site checks we are up before sending players here
  if (['/health', `${BASE_PATH}/health`].includes((req.url ?? '').split('?')[0])) {
    res.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': '*', 'cache-control': 'no-store' });
    res.end(JSON.stringify({ ok: true, version: NET_VERSION, players: clients.size }));
    return;
  }
  const upstream = http.request({ host: next.host, port: next.port, method: req.method, path: req.url, headers: req.headers }, (answer) => {
    res.writeHead(answer.statusCode ?? 502, answer.headers);
    answer.pipe(res);
  });
  upstream.on('error', () => {
    if (res.headersSent) { res.destroy(); return; }
    res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' });
    res.end(`The game (Next.js on port ${next.port}) is not running: start it with "npm run dev" or "npm start".`);
  });
  req.pipe(upstream);
});

server.on('upgrade', (req, socket, head) => {
  const path = (req.url ?? '').split('?')[0];
  if (path === NET_PATH) {
    players.handleUpgrade(req, socket, head, (ws) => players.emit('connection', ws, req));
    return;
  }
  // other websockets (Next dev hot reload): pass the raw bytes both ways
  const upstream = net.connect(next.port, next.host, () => {
    const lines = [`${req.method} ${req.url} HTTP/${req.httpVersion}`];
    for (let i = 0; i < req.rawHeaders.length; i += 2) lines.push(`${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}`);
    upstream.write(lines.join('\r\n') + '\r\n\r\n');
    if (head.length) upstream.write(head);
    socket.pipe(upstream).pipe(socket);
  });
  upstream.on('error', () => socket.destroy());
  socket.on('error', () => upstream.destroy());
});

server.listen(port, process.env.MP_HOST, () => {
  console.log(`[mp] game + multiplayer on http://${process.env.MP_HOST || '0.0.0.0'}:${port} (multiplayer at ${NET_PATH}, game from Next on ${next.host}:${next.port})`);
  if (process.env.MP_TUNNEL === '1' || process.argv.includes('--tunnel')) startTunnel(port);
});
