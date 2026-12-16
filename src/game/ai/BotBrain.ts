import { metersBetween } from '../meters.ts';
import { offsetPosition, type Position } from '../VehicleController.ts';
import { Awareness, type Contact, type Noise, type Sensed, type Senses } from './Awareness.ts';
import type { Squad } from './Squad.ts';

/**
 * What a bot is about:
 * - `patrol`: its own business, nobody to fight;
 * - `alert`: it heard something, was told of somebody or lost who it was fighting: it goes to
 *   where they were last and looks about there;
 * - `combat`: it presses its target;
 * - `reposition`: others of its squad press that target: it works round to a flank and waits its turn;
 * - `retreat`: its nerve has gone: out of sight, away;
 * - `regroup`: it gathers itself by its mates before it goes back in.
 */
export type BotState = 'patrol' | 'alert' | 'combat' | 'reposition' | 'retreat' | 'regroup';

/**
 * A bot's temper. `courage`: 0 runs at a scratch, 1 never runs. It fires from `reach` m and likes
 * to stand `standoff` m off. It looks about where it lost somebody for `searchMs`, `searchRadius` m round the place; on its way there, `stuckMs` without getting any nearer and it takes it that it is as near as it can get (long for one that goes by the roads: they lead off before they lead there).
 * `playerBias`: how much rather it goes for a player than for anybody else (points, see `pick`).
 * `alone`: with no squad left to fall back on it fights on, or flees for good. It runs at most
 * `breaks` times.
 */
export type Temper = { courage: number; reach: number; standoff: number; searchMs: number; searchRadius: number; stuckMs: number; playerBias: number; alone: 'fight' | 'flee'; breaks: number };

/**
 * What the bot does now: whom it is after (where it last had them, not where they are), where
 * it goes (null: its own way) and how near, whether it may fire, and `fled`: it has run for good.
 */
export type Order = { state: BotState; target: Contact | null; goTo: Position | null; stop: number; fire: boolean; fled: boolean };

/** What a brain asks of the town: somewhere out of a threat's sight, and whether it can stand at a place. */
export type BrainPlaces = {
  cover?: (self: Position, threat: Position) => Position | null;
  open?: (at: Position) => boolean;
};

/** it thinks this often (ms), each bot at its own moment */
const THINK_MS = 130;
/** a target out of sight this long (ms) is lost: it goes to look for it */
const LOST_MS = 2500;
/** its nerve goes under this, and is back over that */
const BREAKS_UNDER = 0.25;
const RALLIES_OVER = 0.4;
/** it runs no longer than this, and gathers itself no longer than that (ms) */
const RETREAT_MS = 9000;
const REGROUP_MS = 5000;
/** looking about: so many places round where it lost them */
const SEARCH_LEGS = 4;
/** it gives up getting to where it wants to look after this long (ms) */
const REACH_MS = 45000;

export class BotBrain {
  readonly awareness: Awareness;
  state: BotState = 'patrol';
  /** its nerve, 0…1 (see `nerve`) */
  morale = 1;
  private since = 0;
  private targetId: string | null = null;
  private thinkAt = 0;
  private last: Order = { state: 'patrol', target: null, goTo: null, stop: 0, fire: false, fled: false };
  /** looking about: round where, since when it got there (0: on its way), the nearest it has got and when */
  private search: { around: Position; arrived: number; best: number; bestAt: number } | null = null;
  private fallback: Position | null = null;
  private broke = 0;
  private fled = false;
  readonly id: string;
  readonly temper: Temper;
  private seed: number;
  private squad: Squad | null;
  private places: BrainPlaces;

  /** `seed`: its own moment to think at; `squad`: those it fights beside; `places`: what it can ask of the town */
  constructor(id: string, senses: Senses, temper: Temper, seed = 0, squad: Squad | null = null, places: BrainPlaces = {}) {
    this.id = id;
    this.temper = temper;
    this.seed = seed;
    this.squad = squad;
    this.places = places;
    this.awareness = new Awareness(senses);
  }

  /** A noise in the street (see Awareness.hear). */
  hear(now: number, at: Position, noise: Noise) {
    if (this.awareness.hear(now, at, noise)) this.thinkAt = 0;
  }

  /** Hit by somebody: `share` of its health gone. The squad has it from here. */
  hurt(now: number, at: Position, by: Sensed, share: number) {
    this.awareness.hurt(now, by, share);
    const contact = this.awareness.contacts.get(by.id);
    if (contact) this.squad?.tell(now, at, contact);
    this.thinkAt = 0;
  }

  /** A look round (see Awareness.look): the host calls it when it can afford the rays. */
  look(now: number, self: { position: Position; heading: number }, candidates: readonly Sensed[], blocked: (who: Sensed) => boolean) {
    const hadSight = this.target?.visible;
    this.awareness.look(now, self, candidates, blocked, this.targetId);
    if (hadSight !== this.target?.visible || (!hadSight && this.awareness.contacts.size)) this.thinkAt = 0;
    for (const contact of this.awareness.contacts.values()) if (contact.visible) this.squad?.tell(now, self.position, contact);
  }

  /** Out of the fight for good: its squad is one fewer. */
  dies(now: number) { this.squad?.lost(this.id, now); }

  get target() { return this.targetId ? this.awareness.contacts.get(this.targetId) ?? null : null; }

  /**
   * Whom it goes for: not just the nearest. Nearer is better, and so is one that is hitting it,
   * one that is nearly done for, one it can see, the one it is on already (it does not hop from
   * one to another), a player; whoever hit it last counts most.
   */
  private pick(now: number, self: Position) {
    const range = Math.max(this.awareness.senses.sight, this.awareness.senses.near) * 1.5;
    const last = this.awareness.lastAttacker(now);
    let best: Contact | null = null, bestScore = -Infinity;
    for (const contact of this.awareness.contacts.values()) {
      const distance = metersBetween(self, contact.position);
      const stale = now - Math.max(contact.seenAt, contact.hurtAt) > LOST_MS;
      const score = 100 * Math.max(0, 1 - distance / range)
        + 60 * Math.min(1, contact.hurt * 5)
        + 25 * (1 - (contact.hp ?? 1))
        + (contact.player ? this.temper.playerBias : 0)
        + (contact.visible ? 20 + (distance <= this.temper.reach ? 20 : 0) : stale ? -90 : 0)
        + (contact.id === this.targetId ? 15 : 0)
        + (contact.id === last?.id ? 45 : 0)
        - (contact.fleeting ? 30 : 0);
      if (score > bestScore) { best = contact; bestScore = score; }
    }
    return best;
  }

  /**
   * Its nerve: its courage, more with mates about it (up to four), less outnumbered, less the
   * worse it is hurt, less while it is being hit, less for mates it has just seen go down.
   */
  private nerve(now: number, self: { position: Position; hp: number }) {
    const t = this.temper;
    if (t.courage >= 1) return 1;
    const mates = this.squad?.matesNear(this.id, self.position, 120) ?? 0;
    let foes = 0;
    for (const contact of this.awareness.contacts.values()) {
      if (now - Math.max(contact.seenAt, contact.heardAt) < 4000 && metersBetween(self.position, contact.position) < t.reach * 1.2) foes++;
    }
    return Math.max(0, Math.min(1, t.courage + 0.1 * Math.min(4, mates) - 0.08 * Math.max(0, Math.min(3, foes - 1 - mates))
      - (1 - self.hp) * 0.6 - Math.min(0.3, this.awareness.hurtLately * 1.5) - 0.12 * Math.min(2, this.squad?.fallenLately(now) ?? 0)));
  }

  private enter(state: BotState, now: number) {
    if (state === this.state) return;
    this.state = state;
    this.since = now;
    if (state !== 'alert') this.search = null;
  }

  /** a place the squad wants it, pulled in toward its target till it can stand there */
  private standable(slot: Position | null, toward: Position) {
    if (!slot || !this.places.open) return slot;
    for (const k of [1, 0.75, 0.5]) {
      const spot: Position = [toward[0] + (slot[0] - toward[0]) * k, toward[1] + (slot[1] - toward[1]) * k];
      if (this.places.open(spot)) return spot;
    }
    return null;
  }

  /**
   * What it does now, with what it knows (looked, heard, told, hit since the last time).
   * `alive`: who of those it knows is still there. Called every step; it thinks a few times a second.
   */
  think(now: number, self: { position: Position; heading: number; hp: number }, alive: (id: string) => boolean = () => true): Order {
    if (now < this.thinkAt) return this.last;
    this.thinkAt = now + THINK_MS + this.seed % 40;
    const { awareness, temper, squad } = this;
    awareness.fade(now, alive, this.targetId);
    for (const word of squad?.heard(now, self.position) ?? []) if (alive(word.id)) awareness.told(now, word);
    // (what only passes by is not gone after: out of sight, out of mind)
    for (const contact of awareness.contacts.values()) {
      if (contact.fleeting && !contact.visible && now - Math.max(contact.seenAt, contact.hurtAt) > LOST_MS) awareness.forget(contact.id);
    }
    const target = this.pick(now, self.position);
    this.targetId = target?.id ?? null;
    this.morale = this.nerve(now, self);
    const lost = target ? !target.visible && now - Math.max(target.seenAt, target.hurtAt) > LOST_MS : true;
    const fighting = this.state === 'combat' || this.state === 'reposition';

    // its nerve goes: away (with mates to fall back on, or one that flees for good)
    const mates = squad?.mates(this.id) ?? 0;
    if (target && (fighting || this.state === 'alert') && this.morale < BREAKS_UNDER && this.broke < temper.breaks
      && (mates > 0 || temper.alone === 'flee')) {
      this.broke++;
      this.fled = mates === 0 && temper.alone === 'flee';
      this.fallback = this.places.cover?.(self.position, target.position) ?? null;
      if (!this.fallback) {
        // nowhere to hide: straight away from it, a good way
        const range = Math.max(1, metersBetween(self.position, target.position));
        const k = Math.max(60, temper.reach * 0.8) / range;
        this.fallback = [self.position[0] + (self.position[0] - target.position[0]) * k, self.position[1] + (self.position[1] - target.position[1]) * k];
      }
      this.enter('retreat', now);
    } else if (this.state === 'retreat') {
      const there = this.fallback != null && metersBetween(self.position, this.fallback) < 8;
      if (!this.fled && (now - this.since > RETREAT_MS || (there && now - this.since > 2000) || !target)) this.enter('regroup', now);
    } else if (this.state === 'regroup') {
      if (now - this.since > REGROUP_MS || (this.morale > RALLIES_OVER && now - this.since > 2000)) this.enter(target ? (lost ? 'alert' : 'combat') : 'patrol', now);
    } else if (!target) {
      this.enter(awareness.noise ? 'alert' : 'patrol', now);
    } else if (lost) {
      this.enter('alert', now);
    } else {
      this.enter('combat', now);
    }

    // looking for somebody: to where they were last, then about there, then it gives them up
    if (this.state === 'alert') {
      const around = target?.position ?? awareness.noise?.position ?? null;
      if (!around) this.enter('patrol', now);
      else {
        if (!this.search || metersBetween(this.search.around, around) > temper.searchRadius) this.search = { around: [...around] as Position, arrived: 0, best: Infinity, bestAt: now };
        const search = this.search;
        // there, or as near as it can get (the place is off its roads, behind a wall)
        const range = metersBetween(self.position, search.around);
        if (range < search.best - 3) { search.best = range; search.bestAt = now; }
        if (!search.arrived && (range < Math.max(12, temper.searchRadius * 0.4) || now - this.since > REACH_MS || now - search.bestAt > temper.stuckMs)) search.arrived = now;
        if (search.arrived && now - search.arrived > temper.searchMs) {
          if (target) awareness.forget(target.id);
          awareness.noise = null;
          this.targetId = null;
          this.enter('patrol', now);
        }
      }
    }

    const now2 = this.targetId ? awareness.contacts.get(this.targetId) ?? null : null;
    const pressed = Boolean(now2 && now2.hurt > 0.02 && now - now2.hurtAt < 4000);
    const inFight = this.state === 'combat' || this.state === 'reposition';
    squad?.report(now, { id: this.id, position: self.position, standoff: temper.standoff, reach: temper.reach, fights: inFight,
      target: now2 ? { id: now2.id, position: now2.position, visible: now2.visible } : null, pressed });
    let goTo: Position | null = null, stop = 0, fire = false;
    if (inFight && now2) {
      const order = squad?.order(now, this.id) ?? { attack: true, slot: null };
      this.state = order.attack ? 'combat' : 'reposition';
      const slot = this.standable(order.slot, now2.position);
      goTo = slot ?? now2.position;
      stop = slot ? 4 : temper.standoff;
      // (working round it, it still shoots back at one that is shooting at it)
      fire = order.attack || pressed;
    } else if (this.state === 'alert' && this.search) {
      const { around, arrived } = this.search;
      if (!arrived) goTo = around;
      else {
        const leg = Math.min(SEARCH_LEGS - 1, Math.floor((now - arrived) / (temper.searchMs / SEARCH_LEGS)));
        const angle = (this.seed + leg) * 2.399;
        const spot = offsetPosition(around, Math.sin(angle) * temper.searchRadius, Math.cos(angle) * temper.searchRadius);
        goTo = !this.places.open || this.places.open(spot) ? spot : around;
      }
      stop = 6;
    } else if (this.state === 'retreat') {
      goTo = this.fallback;
      stop = 4;
    } else if (this.state === 'regroup') {
      goTo = squad?.rally(this.id, self.position) ?? null;
      stop = 18;
      fire = pressed;
    }
    this.last = { state: this.state, target: now2, goTo, stop, fire, fled: this.fled };
    return this.last;
  }
}
