import { eastNorth, metersBetween } from '../meters.ts';
import { offsetPosition, type Position } from '../VehicleController.ts';
import type { Contact } from './Awareness.ts';

/**
 * How a squad fights: `attackers` of them press one enemy at a time (the rest work round to its
 * flanks and wait their turn), each for `turnMs` while others wait; word of an enemy reaches
 * those within `call` m of whoever saw it.
 */
export type SquadRules = { attackers: number; call: number; turnMs: number };

/** What a member tells its squad each time it thinks. `fights`: it is in the fight (not running, not rallying). */
export type SquadReport = {
  id: string; position: Position; standoff: number; fights: boolean;
  /** it fires from this far (m): waiting its turn it stands no further off than that */
  reach?: number;
  target: { id: string; position: Position; visible?: boolean } | null;
  /** its target is shooting at it: it presses back before those left alone */
  pressed: boolean;
};
/** What the squad has it do: press its target or work round it, and where to stand for that. */
export type SquadOrder = { attack: boolean; slot: Position | null };

const wrap = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));
/** the plan is made afresh this often (ms): between whiles everybody keeps its place */
const PLAN_MS = 400;
/** one not heard from for this long (ms) is out of the plan */
const SILENT_MS = 3000;
/** those pressing stand this far apart round their enemy, those waiting this far (rad) */
const APART = 0.6;
/** word of an enemy is worth passing on for this long (ms) */
const WORD_MS = 10000;
/** a mate lost weighs on the rest for this long (ms) */
const GRIEF_MS = 15000;

/**
 * A squad: who is in it, what any of them knows of the enemy (told to those in call), which of
 * them press each enemy and where everybody stands round it, and who has fallen.
 */
export class Squad {
  private members = new Map<string, SquadReport & { at: number }>();
  private word = new Map<string, { contact: Contact; from: Position; at: number }>();
  /** each enemy's attackers, and since when each has been at it */
  private turns = new Map<string, Map<string, number>>();
  private orders = new Map<string, SquadOrder>();
  private handingOff = new Set<string>();
  private fallen: number[] = [];
  private plannedAt = -Infinity;
  readonly rules: SquadRules;

  constructor(rules: SquadRules) { this.rules = rules; }

  report(now: number, member: SquadReport) {
    this.members.set(member.id, { ...member, at: now });
  }

  /** A member is out of it for good. */
  lost(id: string, now: number) {
    if (!this.members.delete(id)) return;
    this.fallen.push(now);
    this.plannedAt = -Infinity;
  }

  /** A member sees (or is hit by) somebody: the squad has it from there. */
  tell(now: number, from: Position, contact: Contact) {
    const known = this.word.get(contact.id);
    const at = Math.max(contact.seenAt, contact.heardAt);
    if (known && Math.max(known.contact.seenAt, known.contact.heardAt) >= at) return;
    this.word.set(contact.id, { contact: { ...contact, position: [...contact.position] as Position, visible: false }, from: [...from] as Position, at: now });
  }

  /** The word that reaches a member at `at`: the enemies others in call have seen lately. */
  heard(now: number, at: Position, self?: string) {
    const out: Contact[] = [];
    for (const [id, entry] of this.word) {
      if (now - entry.at > WORD_MS) { this.word.delete(id); continue; }
      if (id !== self && metersBetween(at, entry.from) <= this.rules.call) out.push(entry.contact);
    }
    return out;
  }

  /** how many others of the squad are within `radius` m of this member, who is at `at` */
  matesNear(id: string, at: Position, radius: number) {
    let count = 0;
    for (const other of this.members.values()) if (other.id !== id && metersBetween(at, other.position) <= radius) count++;
    return count;
  }

  /** how many others there are in the squad at all */
  mates(id: string) { return this.members.size - (this.members.has(id) ? 1 : 0); }

  /** where the rest of the squad is, about: the middle of those nearest this member, who is at `at` (to rally on) */
  rally(id: string, at: Position): Position | null {
    const others = [...this.members.values()].filter(other => other.id !== id)
      .sort((a, b) => metersBetween(at, a.position) - metersBetween(at, b.position)).slice(0, 3);
    if (!others.length) return null;
    let east = 0, north = 0;
    for (const other of others) { const d = eastNorth(at, other.position); east += d.east; north += d.north; }
    return offsetPosition(at, east / others.length, north / others.length);
  }

  fallenLately(now: number) {
    this.fallen = this.fallen.filter(at => now - at <= GRIEF_MS);
    return this.fallen.length;
  }

  /** What this member is to do now. */
  order(now: number, id: string): SquadOrder {
    // (one that has just come into the fight is given its place at once: it does not pile in unasked)
    if (now - this.plannedAt >= PLAN_MS || this.handingOff.has(id) ||
      (!this.orders.has(id) && this.members.get(id)?.target && this.members.get(id)?.fights)) this.plan(now, id);
    return this.orders.get(id) ?? { attack: true, slot: null };
  }

  private plan(now: number, caller: string) {
    this.plannedAt = now;
    this.orders.clear();
    this.handingOff.clear();
    const groups = new Map<string, (SquadReport & { at: number })[]>();
    for (const [id, member] of this.members) {
      if (now - member.at > SILENT_MS) { this.members.delete(id); continue; }
      if (!member.target || !member.fights) continue;
      const group = groups.get(member.target.id);
      if (group) group.push(member); else groups.set(member.target.id, [member]);
    }
    for (const id of this.turns.keys()) if (!groups.has(id)) this.turns.delete(id);
    for (const [targetId, group] of groups) {
      const at = (group.find(m => m.target?.visible) ?? group[0]).target!.position;
      const range = (m: SquadReport) => metersBetween(m.position, at);
      const bearing = (m: SquadReport) => { const d = eastNorth(at, m.position); return Math.atan2(d.east, d.north); };
      // whose turn it is: those at it stay at it; places free go to whoever it is shooting at,
      // then to the nearest
      const turns = this.turns.get(targetId) ?? new Map<string, number>();
      this.turns.set(targetId, turns);
      for (const holder of turns.keys()) if (!group.some(m => m.id === holder)) turns.delete(holder);
      const ready = (m: SquadReport) => m.target?.visible !== false && range(m) <= (m.reach ?? Infinity);
      const waiting = group.filter(m => !turns.has(m.id)).sort((a, b) =>
        Number(ready(b)) - Number(ready(a)) || Number(b.pressed) - Number(a.pressed) || range(a) - range(b));
      while (turns.size < this.rules.attackers && waiting.length) turns.set(waiting.shift()!.id, now);
      // …and one that has had its turn steps back for the first of those waiting
      if (waiting.length && turns.size) {
        // A member behind a wall or out of range yields its turn to one already in position.
        const blocked = ready(waiting[0]) && group.find(m => turns.has(m.id) && !ready(m) && now - turns.get(m.id)! > 800);
        const [longest, since] = blocked ? [blocked.id, turns.get(blocked.id)!] : [...turns].sort((a, b) => a[1] - b[1])[0];
        if (blocked || now - since > this.rules.turnMs) {
          // Each brain caches its order between updates. The previous holder must
          // actually step back before anybody else can take its turn.
          if (caller !== longest) this.handingOff.add(longest);
          else {
            turns.delete(longest);
            turns.set(waiting.shift()!.id, now);
            waiting.push(group.find(m => m.id === longest)!);
          }
        }
      }
      // where each stands: round the enemy, nobody in anybody's line. Those pressing come at it
      // from where they are, at their own range; those waiting go out round its flanks and its
      // back, further off: half of them each way, each the way it is already nearer to
      const taken: number[] = [];
      const stand = (m: SquadReport, wanted: number, radius: number) => {
        let angle = wanted;
        search: for (let step = 0; step < 14; step++) {
          for (const side of step ? [1, -1] : [1]) {
            const tried = wanted + side * step * APART * 0.5;
            if (taken.every(other => Math.abs(wrap(other - tried)) >= APART)) { angle = tried; break search; }
          }
        }
        taken.push(angle);
        return offsetPosition(at, Math.sin(angle) * radius, Math.cos(angle) * radius);
      };
      const pressing = group.filter(m => turns.has(m.id)).sort((a, b) => range(a) - range(b));
      let east = 0, north = 0;
      for (const m of pressing) {
        const angle = bearing(m);
        east += Math.sin(angle); north += Math.cos(angle);
        this.orders.set(m.id, { attack: true, slot: stand(m, angle, m.standoff) });
      }
      const front = Math.atan2(east, north);
      const round = waiting.map(m => ({ m, off: wrap(bearing(m) - front) })).sort((a, b) => a.off - b.off);
      const half = round.length === 1 ? (round[0].off >= 0 ? 0 : 1) : Math.ceil(round.length / 2);
      round.forEach(({ m }, i) => {
        // (the one furthest round already goes furthest round)
        const side = i < half ? -1 : 1;
        const nth = side < 0 ? half - 1 - i : i - half;
        const wanted = front + side * Math.min(Math.PI, Math.PI / 2 + nth * APART);
        this.orders.set(m.id, { attack: false, slot: stand(m, wanted, Math.min(Math.max(m.standoff * 1.6, m.standoff + 22), Math.max(m.standoff, (m.reach ?? Infinity) * 0.9))) });
      });
    }
  }
}
