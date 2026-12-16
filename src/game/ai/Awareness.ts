import { eastNorth, metersBetween } from '../meters.ts';
import type { Position } from '../VehicleController.ts';

/**
 * Somebody a bot could notice, as the game has them now. `hp`: health left, 0…1 (not known: 1).
 * `fleeting`: passing by out of its reach (a jet overhead): fought while there, not looked for after.
 */
export type Sensed = { id: string; position: Position; altitude: number; player?: boolean; hp?: number; fleeting?: boolean };

/**
 * A bot's senses: it sees `sight` m inside `cone` rad either side of its nose and `near` m all
 * round (walls hide both, unless `through`: the giants, who look over the houses), hears a noise
 * `hearing` times as far as it carries, and keeps after what it lost for `memoryMs`.
 */
export type Senses = { sight: number; near: number; cone: number; hearing: number; memoryMs: number; through?: boolean };

/**
 * What a bot knows of somebody: where it last saw or heard them (not where they are), when, and
 * what they have taken off it lately (`hurt`, a share of its health, fading).
 */
export type Contact = Sensed & { seenAt: number; heardAt: number; visible: boolean; hurt: number; hurtAt: number };

/** A noise in the street: a shot, a blast. It carries `reach` m; `source`: who made it, if that can be told. */
export type Noise = { position: Position; reach: number; source?: Sensed };

/** what a hit takes off a bot's nerve fades by half in this long (ms) */
const HURT_HALF_MS = 6000;
/** a noise it could not put a name to is worth going to look at for this long (ms): it may be some way off */
const NOISE_MS = 90000;
/** it looks hard at this many of those in range a time (each look is a ray through the houses) */
const LOOKS = 4;

const fresh = (c: Contact) => Math.max(c.seenAt, c.heardAt, c.hurtAt);

/** What one bot knows of the others about it: seen, heard, told of by its squad, shot by. */
export class Awareness {
  readonly contacts = new Map<string, Contact>();
  /** a noise it could not put a name to: somewhere to go and look */
  noise: { position: Position; at: number } | null = null;
  private fadedAt = 0;
  readonly senses: Senses;

  constructor(senses: Senses) { this.senses = senses; }

  private note(now: number, who: Sensed) {
    let contact = this.contacts.get(who.id);
    if (!contact) {
      contact = { ...who, position: [...who.position] as Position, seenAt: -Infinity, heardAt: -Infinity, visible: false, hurt: 0, hurtAt: -Infinity };
      this.contacts.set(who.id, contact);
    }
    return contact;
  }

  private place(contact: Contact, who: Sensed) {
    contact.position = [...who.position] as Position;
    contact.altitude = who.altitude;
    contact.player = who.player;
    contact.fleeting = who.fleeting;
    if (who.hp != null) contact.hp = who.hp;
  }

  /**
   * A look round: those of `candidates` in range and not behind a wall (`blocked`) are seen where
   * they are; the rest it knew of stay where it last had them. The nearest few only (and those it
   * is after already): a look is a ray through the houses.
   */
  look(now: number, self: { position: Position; heading: number }, candidates: readonly Sensed[], blocked: (who: Sensed) => boolean,
    tracking?: string | null) {
    const { sight, near, cone, through } = this.senses;
    const inRange: { who: Sensed; range: number }[] = [];
    for (const who of candidates) {
      const d = eastNorth(self.position, who.position);
      const range = Math.hypot(d.east, d.north);
      if (range > Math.max(sight, near)) continue;
      const off = Math.atan2(d.east, d.north) - self.heading;
      const ahead = Math.abs(Math.atan2(Math.sin(off), Math.cos(off))) <= cone;
      // Keep tracking an opponent during a turn. A wall still breaks contact.
      if (range <= near || ahead || (who.id === tracking && this.contacts.get(who.id)?.visible)) inRange.push({ who, range });
    }
    // (those it knows first, then the nearest; a player in the crowd still gets a look)
    const priority = (who: Sensed) => who.id === tracking ? 2 : who.player ? 1 : 0;
    inRange.sort((a, b) => priority(b.who) - priority(a.who) || a.range - b.range);
    const looks = inRange.slice(0, LOOKS);
    // If the near ones are all behind a wall, spend one ray on the rest in rotation.
    if (!through && inRange.length > LOOKS && looks.every(({ who }) => !this.contacts.get(who.id)?.visible)) {
      looks[LOOKS - 1] = inRange[LOOKS - 1 + Math.floor(now / 300) % (inRange.length - LOOKS + 1)];
    }
    const seen = new Set<string>();
    for (const { who } of looks) {
      if (!through && blocked(who)) continue;
      const contact = this.note(now, who);
      this.place(contact, who);
      contact.seenAt = now;
      contact.visible = true;
      seen.add(who.id);
    }
    for (const contact of this.contacts.values()) if (!seen.has(contact.id)) contact.visible = false;
  }

  /** A noise: in earshot, whoever made it is known to be there; nobody to put to it, it is somewhere to go and look. */
  hear(now: number, at: Position, noise: Noise) {
    if (metersBetween(at, noise.position) > noise.reach * this.senses.hearing) return false;
    if (!noise.source) { this.noise = { position: [...noise.position] as Position, at: now }; return true; }
    const contact = this.note(now, noise.source);
    if (!contact.visible) this.place(contact, { ...noise.source, position: noise.position });
    contact.heardAt = now;
    return true;
  }

  /** Hit: `share` of its health gone, and it knows where that came from (`by`), seen or not. */
  hurt(now: number, by: Sensed, share: number) {
    // (what it took before fades first: the new hit counts whole)
    this.fade(now);
    const contact = this.note(now, by);
    if (!contact.visible) this.place(contact, by);
    contact.hurt += share;
    contact.hurtAt = now;
    contact.heardAt = Math.max(contact.heardAt, now);
  }

  /** Told of somebody by its squad: taken if that is newer than what it has itself. */
  told(now: number, theirs: Contact) {
    const mine = this.contacts.get(theirs.id);
    if (mine && (mine.visible || fresh(mine) >= fresh(theirs))) return;
    const contact = this.note(now, theirs);
    this.place(contact, theirs);
    contact.heardAt = Math.max(contact.heardAt, theirs.seenAt, theirs.heardAt);
  }

  /**
   * Time passes: hits fade, and what it has not seen or heard of for too long (or is gone: `alive`)
   * is forgotten: all but `keep`, the one it is after, whom it gives up only when it has looked for them.
   */
  fade(now: number, alive: (id: string) => boolean = () => true, keep: string | null = null) {
    const k = Math.pow(0.5, Math.max(0, now - this.fadedAt) / HURT_HALF_MS);
    this.fadedAt = now;
    for (const [id, contact] of this.contacts) {
      contact.hurt *= k;
      if (!alive(id) || (id !== keep && !contact.visible && now - fresh(contact) > this.senses.memoryMs)) this.contacts.delete(id);
    }
    if (this.noise && now - this.noise.at > NOISE_MS) this.noise = null;
  }

  /** It gives somebody up (looked where they were and found nothing). */
  forget(id: string) { this.contacts.delete(id); }

  /** what it has had taken off it lately, by everybody (a share of its health) */
  get hurtLately() {
    let sum = 0;
    for (const contact of this.contacts.values()) sum += contact.hurt;
    return sum;
  }

  /** who hit it last, if lately */
  lastAttacker(now: number, within = 8000) {
    let last: Contact | null = null;
    for (const contact of this.contacts.values()) {
      if (now - contact.hurtAt <= within && (!last || contact.hurtAt > last.hurtAt)) last = contact;
    }
    return last;
  }
}
