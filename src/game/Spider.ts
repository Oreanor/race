import { eastNorth, metersBetween } from './meters.ts';
import { offsetPosition, type Position, type VehicleController } from './VehicleController.ts';

export const SPIDER_ID = '32';
export const SPIDER_PATH = 'spider:walker';
export const SPIDER_PAINT = '#c73722';
export const SPIDER_SPEED = 11;
export const SPIDER_LENGTH = 14;
export const SPIDER_BODY_DROP = 0.9;
export const SPIDER_WEB_RANGE = 300;

type WallHit = { point: Position; altitude: number; normal: readonly [number, number, number] };
type SpiderWorld = {
  ground: (point: Position, altitude: number) => number | null;
  roof: (point: Position) => number | null;
  wall: (from: Position, to: Position, altitude: number) => WallHit | null;
};
type Climb = {
  edge: Position;
  heading: number;
  base: number;
  top: number;
  phase: 'wall' | 'crest';
  across: number;
  crestReach: number;
  orientation: 1 | -1;
};
const HALF_PI = Math.PI / 2;
export const SPIDER_WALL_STANDOFF = 1.1;
const TURN_DISTANCE = 6;
const CROUCH_TIME = 0.16;
const smooth = (t: number) => { const k = Math.max(0, Math.min(1, t)); return k * k * (3 - 2 * k); };
const along = (point: Position, heading: number, meters: number) =>
  offsetPosition(point, Math.sin(heading) * meters, Math.cos(heading) * meters) as Position;

export class Spider {
  pitch = 0;
  private climb: Climb | null = null;
  private fallSpeed = 0;
  private jumpHeld = false;
  private launch: { left: number; east: number; north: number } | null = null;
  private flight: { east: number; north: number } | null = null;

  get climbing() { return this.climb != null; }
  get airborne() { return this.fallSpeed !== 0; }
  get crouch() { return this.launch ? smooth(1 - this.launch.left / CROUCH_TIME) : 0; }

  reset() {
    this.climb = null;
    this.pitch = this.fallSpeed = 0;
    this.jumpHeld = false;
    this.launch = this.flight = null;
  }

  attachWeb(body: VehicleController, point: Position, altitude: number, normal: WallHit['normal'], roof: number | null, ground: number) {
    this.fallSpeed = 0;
    this.launch = this.flight = null;
    if (normal[1] !== 0 || roof != null && altitude >= roof - 1.5) {
      this.climb = null;
      this.pitch = 0;
      const heading = normal[1] === 0 ? Math.atan2(-normal[0], -normal[2]) : body.heading;
      body.position = normal[1] === 0 ? along(point, heading, 1.2) : point;
      body.speed = 0;
      return (roof ?? altitude) + 0.12;
    }
    if (roof == null || roof <= ground + 1) return null;
    const heading = Math.atan2(-normal[0], -normal[2]);
    body.heading = heading;
    body.speed = 0;
    body.position = along(point, heading, -SPIDER_WALL_STANDOFF);
    this.climb = { edge: point, heading, base: ground, top: roof, phase: 'wall', across: 0, crestReach: TURN_DISTANCE, orientation: 1 };
    this.pitch = HALF_PI * smooth((altitude - ground) / Math.min(TURN_DISTANCE, roof - ground));
    return Math.max(ground, altitude);
  }

  step(dt: number, body: VehicleController, altitude: number, keys: ReadonlySet<string>, world: SpiderWorld) {
    const forward = Number(keys.has('KeyW')) - Number(keys.has('KeyS'));
    const turn = Number(keys.has('KeyD')) - Number(keys.has('KeyA'));
    const jumping = keys.has('Space') && !this.jumpHeld;
    this.jumpHeld = keys.has('Space');
    body.boost = body.slip = body.strafe = body.throttle = 0;
    body.revs += ((forward || turn ? 0.36 : 0.08) - body.revs) * (1 - Math.exp(-dt * 6));
    const climb = this.climb;
    if (climb) {
      if (jumping) {
        this.climb = null;
        const side = turn * 12;
        const east = Math.sin(climb.heading), north = Math.cos(climb.heading);
        this.flight = { east: -east * 12 + north * side, north: -north * 12 - east * side };
        this.fallSpeed = -7;
        return altitude;
      }
      const headingDelta = climb.heading + (climb.orientation < 0 ? Math.PI : 0) - body.heading;
      body.heading += Math.atan2(Math.sin(headingDelta), Math.cos(headingDelta)) * (1 - Math.exp(-dt * 11));
      if (climb.phase === 'wall') {
        const side = along(climb.edge, climb.heading + HALF_PI, turn * climb.orientation * 5 * dt);
        if (turn) {
          const hit = world.wall(along(side, climb.heading, -2), along(side, climb.heading, 2), altitude + 0.4);
          const roof = hit && world.roof(along(hit.point, climb.heading, 0.9));
          if (hit && roof != null && hit.normal[1] === 0 && roof > altitude) {
            climb.edge = hit.point;
            climb.top = roof;
          }
        }
        body.position = along(climb.edge, climb.heading, -SPIDER_WALL_STANDOFF);
        body.speed = forward * 7;
        const motion = body.speed * climb.orientation;
        const next = Math.max(climb.base, Math.min(climb.top + 0.12, altitude + motion * dt));
        body.distance += Math.abs(next - altitude);
        this.pitch = climb.orientation * HALF_PI * smooth((next - climb.base) / Math.min(TURN_DISTANCE, climb.top - climb.base));
        if (motion > 0 && next >= climb.top + 0.12) climb.phase = 'crest';
        if (motion < 0 && next <= climb.base) { this.climb = null; this.pitch = 0; }
        return next;
      }

      body.speed = forward * 6;
      const motion = body.speed * climb.orientation;
      const before = climb.across;
      climb.across = Math.max(0, Math.min(climb.crestReach, before + motion * dt));
      const next = along(climb.edge, climb.heading, climb.across - SPIDER_WALL_STANDOFF);
      const roof = world.roof(next);
      // Short roofs can end before the whole stance has crossed the lip.
      if (motion > 0 && climb.across > SPIDER_WALL_STANDOFF + 0.8 && (roof == null || roof < climb.top - 2)) {
        climb.across = before;
        this.climb = null;
        this.pitch = 0;
        body.speed = 0;
        return altitude;
      }
      body.position = next;
      body.distance += Math.abs(climb.across - before);
      this.pitch = climb.orientation * HALF_PI * (1 - smooth(climb.across / climb.crestReach));
      if (motion < 0 && climb.across === 0) climb.phase = 'wall';
      if (motion > 0 && climb.across >= climb.crestReach) this.climb = null;
      return Math.max(climb.top + 0.12, roof ?? -Infinity);
    }

    const floorAt = (point: Position) => {
      const terrain = world.ground(point, altitude);
      const roof = world.roof(point);
      return roof != null && roof <= altitude + 1.2 ? Math.max(terrain ?? -Infinity, roof + 0.12) : terrain;
    };
    const floor = floorAt(body.position);
    if (jumping && !this.fallSpeed && !this.launch && floor != null && Math.abs(altitude - floor) < 0.35) {
      const east = Math.sin(body.heading), north = Math.cos(body.heading);
      const alongJump = forward ? forward * 17 : turn ? 0 : body.speed * 0.8;
      const sidestep = turn * 15;
      this.launch = { left: CROUCH_TIME, east: east * alongJump + north * sidestep, north: north * alongJump - east * sidestep };
    }
    if (this.launch) {
      body.speed = 0;
      this.launch.left -= dt;
      if (this.launch.left > 0) return altitude;
      this.flight = this.launch;
      this.launch = null;
      this.fallSpeed = -21.6;
    }
    if (this.flight) {
      this.pitch *= Math.exp(-dt * 7);
      const motion = this.flight;
      const speed = Math.hypot(motion.east, motion.north);
      const before = body.position;
      const next = offsetPosition(before, motion.east * dt, motion.north * dt);
      if (speed > 0.01) {
        const probe = offsetPosition(next, motion.east / speed * 1.3, motion.north / speed * 1.3);
        if (world.wall(before, probe, altitude + 0.8)) motion.east = motion.north = 0;
        else if (floorAt(next) != null) { body.position = next; body.distance += speed * dt; }
      }
      body.speed = Math.hypot(motion.east, motion.north);
      this.fallSpeed += 19 * dt;
      const height = altitude - this.fallSpeed * dt;
      const support = floorAt(body.position);
      if (support == null || height > support) return height;
      this.fallSpeed = 0;
      this.flight = null;
      return support;
    }
    this.pitch = 0;
    body.heading += turn * 1.35 * dt;
    const targetSpeed = forward * SPIDER_SPEED * (forward < 0 ? 0.55 : 1);
    body.speed += (targetSpeed - body.speed) * (1 - Math.exp(-dt * 7));
    if (Math.abs(body.speed) < 0.03) body.speed = 0;
    const next = along(body.position, body.heading, body.speed * dt);
    if (!this.fallSpeed && Math.abs(body.speed) > 0.4 && this.beginDescent(world, body, altitude)) return altitude;
    if (body.speed > 0) {
      const probe = along(body.position, body.heading, 3.4);
      const hit = world.wall(body.position, probe, altitude + 0.6);
      if (hit && hit.normal[1] === 0) {
        const heading = Math.atan2(-hit.normal[0], -hit.normal[2]);
        const facing = Math.cos(heading - body.heading);
        const roof = world.roof(along(hit.point, heading, 0.9));
        if (forward > 0 && !this.fallSpeed && floor != null && Math.abs(altitude - floor) < 1.4
            && facing > 0.55 && roof != null && roof > altitude + 2 && metersBetween(hit.point, body.position) <= 1.45) {
          this.climb = { edge: hit.point, heading, base: altitude, top: roof, phase: 'wall', across: 0, crestReach: TURN_DISTANCE, orientation: 1 };
          this.fallSpeed = 0;
          return altitude;
        }
        if (metersBetween(hit.point, body.position) < 0.7) { body.speed = 0; return altitude; }
      }
    }
    if (body.speed < 0 && world.wall(body.position, along(next, body.heading, -0.75), altitude + 0.6)) {
      body.speed = 0;
      return altitude;
    }
    const support = floorAt(next);
    if (support == null) { body.speed = 0; return altitude; }
    body.position = next;
    body.distance += Math.abs(body.speed * dt);
    if (support >= altitude - 0.6 && !this.fallSpeed) return support;
    this.fallSpeed += 19 * dt;
    const down = altitude - this.fallSpeed * dt;
    if (down > support) return down;
    this.fallSpeed = 0;
    return support;
  }

  private beginDescent(world: SpiderWorld, body: VehicleController, altitude: number) {
    const roof = world.roof(body.position);
    if (roof == null || Math.abs(roof - altitude) > 0.45) return false;
    const ahead = along(body.position, body.heading, Math.sign(body.speed) * 3.2);
    const nextRoof = world.roof(ahead);
    if (nextRoof != null && nextRoof >= roof - 1.8) return false;
    const face = world.wall(ahead, body.position, roof - 0.7) ?? world.wall(ahead, body.position, roof - 1.5);
    if (!face || face.normal[1] !== 0) return false;
    const heading = Math.atan2(-face.normal[0], -face.normal[2]);
    const inward = eastNorth(face.point, body.position);
    const inset = inward.east * Math.sin(heading) + inward.north * Math.cos(heading);
    if (inset < -0.1 || inset > 3.3) return false;
    const orientation = body.speed > 0 ? -1 : 1;
    if (Math.cos(heading - body.heading) * orientation < 0.25) return false;
    const edge = along(body.position, heading, -inset);
    const base = world.ground(along(edge, heading, -1.5), altitude) ?? altitude - 35;
    if (roof - base < 1.8) return false;
    const across = inset + SPIDER_WALL_STANDOFF;
    this.climb = { edge, heading, base, top: roof, phase: 'crest', across, crestReach: across, orientation };
    return true;
  }
}
