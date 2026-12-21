import { BEAST_BODY_PAINT } from './mech/MechSpec.ts';
import { kmhToMs } from './units.ts';
import { eastNorth, metersBetween } from './meters.ts';
import { offsetPosition, type Position, type VehicleController } from './VehicleController.ts';

export const SPIDER_ID = '32';
export const SPIDER_PATH = 'spider:walker';
export const SPIDER_PAINT = BEAST_BODY_PAINT;
export const SPIDER_SPEED = 11;
export const SPIDER_LENGTH = 14;
/** How far the spider's body sits below its modelled stance: the belly about 1.3 m off the ground. */
export const SPIDER_BODY_DROP = 1.8;
export const SPIDER_WEB_RANGE = 300;
export const LIZARD_ID = '36';
export const LIZARD_PATH = 'spider:lizard';
export const LIZARD_SPEED = kmhToMs(200);
export const LIZARD_SCALE = 0.7;
export const LIZARD_BODY_EXTENSION = 6.04 * 0.25;
/** Chest and pelvis are 0.72 and the tail 0.8 of the first design; with the smaller head, nose to tail ≈ 82% of it. */
export const LIZARD_BODY_LENGTH = 0.72;
export const LIZARD_TAIL_LENGTH = 0.8;
export const LIZARD_LENGTH = (23 + LIZARD_BODY_EXTENSION) * LIZARD_SCALE * 0.82;
/**
 * How high the body stands over its feet (m). Water over that covers the body, and it sinks.
 * The lizard is low: nine tenths of it is under 0.8 m, its back at about 0.95 (1.5 let it walk a
 * canal's bed out of sight, only its shadow on the water).
 */
export const LIZARD_WADE = 1;
/**
 * Where its feet no longer reach the bed with most of the body under, the lizard swims: it floats
 * this far (m) under the surface, low, only the top of its back out (user, 2026-12-18: deeper than
 * 0.7), slowly (a robot, not much of a swimmer), its legs thrashing at the water as on a run:
 * `LIZARD_SWIM_STRIDE` long (model units), round so many times a second.
 */
export const LIZARD_SWIM = 0.85;
export const LIZARD_SWIM_SPEED = LIZARD_SPEED * 0.2;
export const LIZARD_SWIM_STRIDE = 3;
export const LIZARD_SWIM_RATE = { idle: 2.2, going: 3.6 };
export const SPIDER_WADE = 5.4;
const LIZARD_JUMP_HEIGHT = 12;
const LIZARD_JUMP_DURATION = 1.27;
const LIZARD_JUMP_GRAVITY = 8 * LIZARD_JUMP_HEIGHT / LIZARD_JUMP_DURATION ** 2;
const LIZARD_JUMP_LAUNCH = LIZARD_JUMP_GRAVITY * LIZARD_JUMP_DURATION / 2;
const LIZARD_JUMP_SPREAD_HEIGHT = 5;
// Keep the twelve-metre apex, but let the spider push off and come down
// faster than a wall release. At full stride it clears about 27 metres.
const SPIDER_JUMP_DURATION = 1.6;
const SPIDER_JUMP_GRAVITY = 8 * 12 / SPIDER_JUMP_DURATION ** 2;

export const isWallWalker = (id: string) => id === SPIDER_ID || id === LIZARD_ID;

export type WallHit = { point: Position; altitude: number; normal: readonly [number, number, number]; top?: number };
type SpiderWorld = {
  ground: (point: Position, altitude: number) => number | null;
  roof: (point: Position) => number | null;
  wall: (from: Position, to: Position, altitude: number) => WallHit | null;
  carSupport?: (point: Position, altitude: number) => number | null;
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
  grip?: LizardWallGrip & { start: Position; pitch: number };
};
export type LizardWallGrip = { elapsed: number; edge: Position; heading: number; base: number; top: number; entryAltitude: number; hangAltitude: number };
const HALF_PI = Math.PI / 2;
export const LIZARD_GRIP_TIME = 0.44;
export const SPIDER_WALL_STANDOFF = 1.1;
const TURN_DISTANCE = 6;
const CROUCH_TIME = 0.20;
/** How far the body hangs below the root (m), measured from the mesh.
 * Head-up, the tail tip is 10.09 m down and the flat tail sags 0.63 m; head-down, the nose is 4.29 m down.
 * The old blend stood her upright over about 4 m, so backing down a wall left the tail in the street. */
const LIZARD_TAIL_HANG = 10.09;
const LIZARD_TAIL_SAG = 0.63;
const LIZARD_NOSE_HANG = 4.29;
const LIZARD_WALL_REACH = LIZARD_NOSE_HANG + 0.25;
// While the tail is still on the ground the chest cannot stand upright yet.
// Keep the projecting end clear until the torso has rotated onto the wall.
function wallGap(pitch: number, orientation: 1 | -1) {
  const end = orientation > 0 ? LIZARD_WALL_REACH : LIZARD_TAIL_HANG;
  return Math.max(SPIDER_WALL_STANDOFF * LIZARD_SCALE, end * Math.cos(pitch));
}
/** A little air under the lowest point, so the tip meets the ground instead of sinking into it. */
const LIZARD_GROUND_MARGIN = 0.04;

/** How far below the root the body reaches at this pitch (m). Positive pitch hangs the tail, negative the nose. */
export function lizardBodyDrop(pitch: number) {
  const angle = Math.abs(pitch);
  return pitch < 0 ? LIZARD_NOSE_HANG * Math.sin(angle)
    : LIZARD_TAIL_HANG * Math.sin(angle) + LIZARD_TAIL_SAG * Math.cos(angle);
}

/** The steepest pitch at which the end that points down still clears the ground `clearance` metres under the root. */
function lizardHangRoom(orientation: 1 | -1, clearance: number) {
  const fits = (angle: number) => lizardBodyDrop(orientation * angle) <= clearance - LIZARD_GROUND_MARGIN;
  if (!fits(0)) return 0;
  let low = 0, high = HALF_PI;
  for (let i = 0; i < 20; i++) {
    const mid = (low + high) / 2;
    if (fits(mid)) low = mid;
    else high = mid;
  }
  return low;
}

/** `wanted` is the pose the climb is heading for; keep it from planting the tail or the nose in the ground. */
export function lizardWallPitch(orientation: 1 | -1, clearance: number, wanted: number) {
  const magnitude = Math.min(Math.abs(wanted), lizardHangRoom(orientation, clearance));
  return magnitude === 0 ? 0 : Math.sign(wanted) * magnitude;
}
const smooth = (t: number) => { const k = Math.max(0, Math.min(1, t)); return k * k * (3 - 2 * k); };
const along = (point: Position, heading: number, meters: number) =>
  offsetPosition(point, Math.sin(heading) * meters, Math.cos(heading) * meters) as Position;

export class Spider {
  pitch = 0;
  private climb: Climb | null = null;
  private fallSpeed = 0;
  private jumpHeld = false;
  private launch: { left: number; east: number; north: number } | null = null;
  private flight: { east: number; north: number; gravity: number } | null = null;
  private wallRelease = 0;
  private jumpClearance = 0;

  get climbing() { return this.climb != null; }
  get wallGrip(): LizardWallGrip | undefined {
    const grip = this.climb?.grip;
    if (!grip) return;
    const { elapsed, edge, heading, base, top, entryAltitude, hangAltitude } = grip;
    return { elapsed, edge, heading, base, top, entryAltitude, hangAltitude };
  }
  get airborne() { return this.flight !== null || this.fallSpeed !== 0; }
  get crouch() { return this.launch ? smooth((CROUCH_TIME - this.launch.left) / (CROUCH_TIME * 0.76)) : 0; }
  get jumpSpread() { return this.flight ? smooth(this.jumpClearance / LIZARD_JUMP_SPREAD_HEIGHT) : 0; }

  reset() {
    this.climb = null;
    this.pitch = this.fallSpeed = 0;
    this.jumpHeld = false;
    this.launch = this.flight = null;
    this.wallRelease = 0;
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

  /** `afloat`: the lizard is swimming, it has nothing to push off and does not jump (user, 2026-12-18). */
  step(dt: number, body: VehicleController, altitude: number, keys: ReadonlySet<string>, world: SpiderWorld, lizard = false, paceLimit = Infinity, afloat = false) {
    const size = lizard ? LIZARD_SCALE : 1;
    const standoff = SPIDER_WALL_STANDOFF * size;
    const forward = Number(keys.has('KeyW')) - Number(keys.has('KeyS'));
    const lateral = Number(keys.has('KeyD')) - Number(keys.has('KeyA'));
    const strafing = keys.has('ShiftLeft') || keys.has('ShiftRight');
    const turn = strafing ? 0 : lateral;
    const sideInput = strafing ? lateral : 0;
    const sidePace = Math.min(paceLimit, lizard ? 14 : 6);
    const jumping = keys.has('Space') && !this.jumpHeld && !afloat;
    this.jumpHeld = keys.has('Space');
    body.boost = body.slip = body.throttle = 0;
    body.revs += ((forward || lateral ? 0.36 : 0.08) - body.revs) * (1 - Math.exp(-dt * 6));
    const climb = this.climb;
    if (climb) {
      body.strafe = 0;
      if (jumping) {
        this.climb = null;
        const side = lateral * 12;
        const east = Math.sin(climb.heading), north = Math.cos(climb.heading);
        this.flight = { east: -east * 12 + north * side, north: -north * 12 - east * side,
          gravity: lizard ? LIZARD_JUMP_GRAVITY : 19 };
        this.fallSpeed = lizard ? -LIZARD_JUMP_LAUNCH : -7;
        this.wallRelease = lizard ? 0.2 : 0;
        return altitude;
      }
      const headingDelta = climb.heading + (climb.orientation < 0 ? Math.PI : 0) - body.heading;
      body.heading += Math.atan2(Math.sin(headingDelta), Math.cos(headingDelta)) * (1 - Math.exp(-dt * 11));
      if (climb.grip) {
        const grip = climb.grip;
        grip.elapsed = Math.min(LIZARD_GRIP_TIME, grip.elapsed + dt);
        const pull = smooth((grip.elapsed - 0.09) / (LIZARD_GRIP_TIME - 0.09));
        body.speed = 0;
        const hangPitch = HALF_PI * smooth((grip.hangAltitude - grip.base) / Math.min(climb.crestReach, grip.top - grip.base));
        // Rotate as the forelegs reach, then let the hind legs pull the body up.
        const rise = smooth(grip.elapsed / (LIZARD_GRIP_TIME * 0.8));
        const next = grip.entryAltitude + (grip.hangAltitude - grip.entryAltitude) * pull;
        this.pitch = grip.pitch + (hangPitch - grip.pitch) * rise;
        if (lizard) this.pitch = lizardWallPitch(climb.orientation, next - climb.base, this.pitch);
        const hang = along(grip.edge, grip.heading, -wallGap(this.pitch, climb.orientation));
        const travel = eastNorth(grip.start, hang);
        const reach = smooth(grip.elapsed / (LIZARD_GRIP_TIME * 0.4));
        body.position = offsetPosition(grip.start, travel.east * reach, travel.north * reach);
        if (grip.elapsed >= LIZARD_GRIP_TIME) climb.grip = undefined;
        return next;
      }
      if (climb.phase === 'wall') {
        const side = along(climb.edge, climb.heading + HALF_PI, lateral * climb.orientation * 5 * dt);
        if (lateral) {
          const hit = world.wall(along(side, climb.heading, -2), along(side, climb.heading, 2), altitude + 0.4);
          const roof = hit && (hit.top ?? world.roof(along(hit.point, climb.heading, 0.9)));
          if (hit && roof != null && hit.normal[1] === 0 && roof > altitude) {
            body.strafe = lateral * 5;
            climb.edge = hit.point;
            climb.top = roof;
          }
        }
        body.speed = forward * (lizard ? 16 : 7);
        const motion = body.speed * climb.orientation;
        const next = Math.max(climb.base, Math.min(climb.top + 0.12, altitude + motion * dt));
        body.distance += Math.hypot(next - altitude, body.strafe * dt);
        const wanted = climb.orientation * HALF_PI * smooth((next - climb.base) / Math.min(TURN_DISTANCE * size, climb.top - climb.base));
        this.pitch = lizard ? lizardWallPitch(climb.orientation, next - climb.base, wanted) : wanted;
        body.position = along(climb.edge, climb.heading, lizard ? -wallGap(this.pitch, climb.orientation) : -standoff);
        if (motion > 0 && next >= climb.top + 0.12) climb.phase = 'crest';
        if (motion < 0 && next <= climb.base) { this.climb = null; this.pitch = 0; }
        return next;
      }

      body.speed = forward * (lizard ? 13 : 6);
      const motion = body.speed * climb.orientation;
      const before = climb.across;
      climb.across = Math.max(0, Math.min(climb.crestReach, before + motion * dt));
      const progress = climb.across / climb.crestReach;
      const wallPitch = lizard ? lizardWallPitch(climb.orientation, climb.top + 0.12 - climb.base, climb.orientation * HALF_PI) : 0;
      const gap = lizard ? wallGap(wallPitch, climb.orientation) : standoff;
      const inset = lizard ? (climb.crestReach - standoff + gap) * smooth(progress) - gap : climb.across - standoff;
      const next = along(climb.edge, climb.heading, inset);
      const roof = world.roof(next);
      // Short roofs can end before the whole stance has crossed the lip.
      if (motion > 0 && inset > 0.8 * size && (roof == null || roof < climb.top - 2)) {
        climb.across = before;
        this.climb = null;
        this.pitch = 0;
        body.speed = 0;
        return altitude;
      }
      body.position = next;
      body.distance += Math.abs(climb.across - before);
      // Lift the belly over the lip and level out before bringing the hips in.
      const height = Math.max(climb.top + 0.12, roof ?? -Infinity) + (lizard ? 1.15 * Math.sin(Math.PI * progress) ** 2 : 0);
      this.pitch = lizard ? wallPitch * (1 - smooth(progress / 0.8)) : climb.orientation * HALF_PI * (1 - smooth(progress));
      if (motion < 0 && climb.across === 0) climb.phase = 'wall';
      if (motion > 0 && climb.across >= climb.crestReach) this.climb = null;
      return height;
    }

    const floorAt = (point: Position) => {
      const terrain = world.ground(point, altitude);
      const roof = world.roof(point);
      const building = roof != null && roof <= altitude + 1.2 ? Math.max(terrain ?? -Infinity, roof + 0.12) : terrain;
      const car = lizard ? world.carSupport?.(point, altitude) : null;
      return car != null && (!this.flight || car <= altitude + 0.65) ? Math.max(building ?? -Infinity, car) : building;
    };
    const floor = floorAt(body.position);
    if (jumping && !this.flight && !this.fallSpeed && !this.launch && floor != null && Math.abs(altitude - floor) < 0.35) {
      const east = Math.sin(body.heading), north = Math.cos(body.heading);
      if (lizard) {
        this.flight = { east: east * body.speed + north * body.strafe, north: north * body.speed - east * body.strafe,
          gravity: LIZARD_JUMP_GRAVITY };
        this.fallSpeed = -LIZARD_JUMP_LAUNCH;
        this.wallRelease = 0;
      } else {
        const alongJump = forward ? forward * 17 : lateral ? 0 : body.speed * 0.8;
        const sidestep = lateral * 15;
        this.launch = { left: CROUCH_TIME, east: east * alongJump + north * sidestep, north: north * alongJump - east * sidestep };
      }
    }
    if (this.launch) {
      body.speed = body.strafe = 0;
      this.launch.left -= dt;
      if (this.launch.left > 0) return altitude;
      this.flight = { east: this.launch.east, north: this.launch.north, gravity: SPIDER_JUMP_GRAVITY };
      this.launch = null;
      this.fallSpeed = -SPIDER_JUMP_GRAVITY * SPIDER_JUMP_DURATION / 2;
    }
    if (this.flight) {
      this.pitch *= Math.exp(-dt * 7);
      const motion = this.flight;
      if (lizard) {
        this.wallRelease = Math.max(0, this.wallRelease - dt);
        if (this.wallRelease === 0) {
          const steer = turn * 1.85 * dt;
          const { east, north } = motion;
          body.heading += steer;
          motion.east = east * Math.cos(steer) + north * Math.sin(steer);
          motion.north = north * Math.cos(steer) - east * Math.sin(steer);
        }
      }
      if ((!lizard || this.wallRelease === 0) && (sideInput || lizard && forward)) {
        const e = Math.sin(body.heading), n = Math.cos(body.heading);
        const ahead = motion.east * e + motion.north * n;
        const right = motion.east * n - motion.north * e;
        const ease = 1 - Math.exp(-dt * 2.3);
        const speed = lizard && forward ? LIZARD_SPEED * (forward > 0 ? 1 : -0.55) : ahead;
        const side = sideInput ? sideInput * (lizard ? sidePace : 15) : 0;
        motion.east += (e * (speed - ahead) + n * (side - right)) * ease;
        motion.north += (n * (speed - ahead) - e * (side - right)) * ease;
      }
      const speed = Math.hypot(motion.east, motion.north);
      const before = body.position;
      const next = offsetPosition(before, motion.east * dt, motion.north * dt);
      if (speed > 0.01) {
        const reach = lizard ? LIZARD_WALL_REACH : 1.3;
        const probe = offsetPosition(next, motion.east / speed * reach, motion.north / speed * reach);
        const hit = world.wall(before, probe, altitude + 0.8);
        if (hit) {
          const heading = Math.atan2(-hit.normal[0], -hit.normal[2]);
          const approach = -(motion.east * hit.normal[0] + motion.north * hit.normal[2]) / speed;
          if (lizard && this.wallRelease === 0 && hit.normal[1] === 0 && approach > 0.35 && Math.cos(heading - body.heading) > 0.4) {
            const top = hit.top ?? world.roof(along(hit.point, heading, 0.9)) ?? world.roof(along(hit.point, heading, 0.30));
            const base = world.ground(along(hit.point, heading, -1.5), altitude) ?? altitude - TURN_DISTANCE;
            if (top != null && top > Math.max(altitude + 0.3, base + 0.75)) {
              this.grabWall(body, hit.point, heading, altitude, base, top);
              return altitude;
            }
          }
          motion.east = motion.north = 0;
        } else if (floorAt(next) != null) { body.position = next; body.distance += speed * dt; }
      }
      body.speed = lizard ? motion.east * Math.sin(body.heading) + motion.north * Math.cos(body.heading)
        : Math.hypot(motion.east, motion.north);
      body.strafe = lizard ? motion.east * Math.cos(body.heading) - motion.north * Math.sin(body.heading) : 0;
      const acceleration = motion.gravity * dt;
      this.fallSpeed += acceleration;
      const height = altitude - (this.fallSpeed - acceleration * 0.5) * dt;
      const support = floorAt(body.position);
      if (lizard) this.jumpClearance = support == null ? LIZARD_JUMP_SPREAD_HEIGHT : height - support;
      if (support == null || height > support) return height;
      this.fallSpeed = 0;
      this.flight = null;
      return support;
    }
    this.pitch = 0;
    const topSpeed = Math.min(paceLimit, lizard ? LIZARD_SPEED : SPIDER_SPEED);
    body.heading += turn * (lizard ? 2.15 - 0.95 * Math.min(1, Math.abs(body.speed) / LIZARD_SPEED) : 1.35) * dt;
    const lateralSpeed = sideInput * sidePace;
    const targetSpeed = forward * Math.sqrt(topSpeed ** 2 - lateralSpeed ** 2) * (forward < 0 ? 0.55 : 1);
    body.speed += (targetSpeed - body.speed) * (1 - Math.exp(-dt * 7));
    if (Math.abs(body.speed) < 0.03) body.speed = 0;
    body.strafe += (lateralSpeed - body.strafe) * (1 - Math.exp(-dt * 9));
    if (Math.abs(body.strafe) < 0.03) body.strafe = 0;
    const pace = Math.hypot(body.speed, body.strafe);
    const carSupport = world.carSupport;
    if (lizard && pace > 8 && carSupport) {
      const direction = body.heading + Math.atan2(body.strafe, body.speed);
      const carAhead = [0, 1.4, 2.8, 4.2].some(distance => {
        const car = carSupport(along(body.position, direction, distance), altitude);
        return car != null && car >= altitude - 1.6;
      });
      if (carAhead) {
        body.speed *= 8 / pace;
        body.strafe *= 8 / pace;
      }
    }
    let next = along(body.position, body.heading, body.speed * dt);
    if (!this.fallSpeed && Math.abs(body.speed) > 0.4 && this.beginDescent(world, body, altitude, size)) return altitude;
    if (body.speed > 0) {
      const reach = lizard ? LIZARD_WALL_REACH + body.speed * dt : 3.4 * size;
      const probe = along(body.position, body.heading, reach);
      const hit = world.wall(body.position, probe, altitude + 0.6)
        ?? (lizard ? world.wall(body.position, probe, altitude + 0.25) : null);
      if (hit && hit.normal[1] === 0) {
        const distance = metersBetween(hit.point, body.position);
        const step = lizard ? Math.abs(body.speed) * dt : 0;
        const heading = Math.atan2(-hit.normal[0], -hit.normal[2]);
        const facing = Math.cos(heading - body.heading);
        const roof = hit.top ?? world.roof(along(hit.point, heading, 0.9)) ?? (lizard ? world.roof(along(hit.point, heading, 0.30)) : null);
        if (forward > 0 && !this.fallSpeed && floor != null && Math.abs(altitude - floor) < 1.4
            && facing > (lizard ? 0.30 : 0.55) && roof != null && roof > altitude + (lizard ? 0.75 : 2)
            && distance <= Math.max(lizard ? reach : 1.45 * size, step + 0.25)) {
          if (lizard) this.grabWall(body, hit.point, heading, altitude, altitude, roof);
          else this.climb = { edge: hit.point, heading, base: altitude, top: roof, phase: 'wall', across: 0, crestReach: TURN_DISTANCE * size, orientation: 1 };
          this.fallSpeed = 0;
          return altitude;
        }
        if (distance < Math.max(0.7, step + 0.1)) { body.speed = 0; return altitude; }
      }
    }
    if (body.speed < 0 && world.wall(body.position, along(next, body.heading, -0.75), altitude + 0.6)) {
      body.speed = 0;
      return altitude;
    }
    if (lizard) {
      const roof = world.roof(next);
      if (roof != null && roof > altitude + 0.75) {
        // A thin footprint may fall between the raycast's samples. Do not run
        // through it, and recover the edge for a forward climb.
        if (forward > 0 && !this.fallSpeed && floor != null && Math.abs(altitude - floor) < 1.4) {
          let outside = 0, inside = 1;
          for (let i = 0; i < 7; i++) {
            const fraction = (outside + inside) * 0.5;
            const p = along(body.position, body.heading, body.speed * dt * fraction);
            if ((world.roof(p) ?? -Infinity) > altitude + 0.75) inside = fraction;
            else outside = fraction;
          }
          this.grabWall(body, along(body.position, body.heading, body.speed * dt * inside), body.heading, altitude, altitude, roof);
        }
        body.speed = 0;
        return altitude;
      }
    }
    if (body.strafe) {
      const heading = body.heading + Math.sign(body.strafe) * HALF_PI;
      const stride = along(next, heading, Math.abs(body.strafe) * dt);
      const hit = world.wall(next, along(stride, heading, 2.4 * size), altitude + 0.35);
      if (hit || (world.roof(stride) ?? -Infinity) > altitude + 0.75 || floorAt(stride) == null) body.strafe = 0;
      else next = stride;
    }
    const support = floorAt(next);
    if (support == null) { body.speed = body.strafe = 0; return altitude; }
    body.position = next;
    body.distance += Math.hypot(body.speed, body.strafe) * dt;
    if (support >= altitude - 0.6 && !this.fallSpeed) return support;
    this.fallSpeed += 19 * dt;
    const down = altitude - this.fallSpeed * dt;
    if (down > support) return down;
    this.fallSpeed = 0;
    return support;
  }

  private grabWall(body: VehicleController, edge: Position, heading: number, altitude: number, base: number, top: number) {
    this.flight = null;
    this.fallSpeed = body.speed = body.strafe = 0;
    const hangAltitude = Math.min(top, Math.max(altitude + 2, base + 4.2));
    this.climb = { edge, heading, base, top, phase: 'wall', across: 0, crestReach: TURN_DISTANCE * LIZARD_SCALE, orientation: 1,
      grip: { elapsed: 0, edge, heading, base, top, entryAltitude: altitude, hangAltitude, start: body.position, pitch: this.pitch } };
  }

  private beginDescent(world: SpiderWorld, body: VehicleController, altitude: number, size: number) {
    const roof = world.roof(body.position);
    if (roof == null || Math.abs(roof - altitude) > 0.45) return false;
    const ahead = along(body.position, body.heading, Math.sign(body.speed) * 3.2 * size);
    const nextRoof = world.roof(ahead);
    if (nextRoof != null && nextRoof >= roof - 1.8) return false;
    const face = world.wall(ahead, body.position, roof - 0.7) ?? world.wall(ahead, body.position, roof - 1.5);
    if (!face || face.normal[1] !== 0) return false;
    const heading = Math.atan2(-face.normal[0], -face.normal[2]);
    const inward = eastNorth(face.point, body.position);
    const inset = inward.east * Math.sin(heading) + inward.north * Math.cos(heading);
    if (inset < -0.1 || inset > 3.3 * size) return false;
    const orientation = body.speed > 0 ? -1 : 1;
    if (Math.cos(heading - body.heading) * orientation < 0.25) return false;
    const edge = along(body.position, heading, -inset);
    const base = world.ground(along(edge, heading, -1.5), altitude) ?? altitude - 35;
    if (roof - base < 1.8) return false;
    const across = inset + SPIDER_WALL_STANDOFF * size;
    this.climb = { edge, heading, base, top: roof, phase: 'crest', across, crestReach: across, orientation };
    return true;
  }
}
