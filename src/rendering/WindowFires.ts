import type { Position } from '@/game/VehicleController';
import type { FireMarker, FirePaneSpec, HouseFx } from './BurningHouse.ts';
import type { WorldFire } from '@/net/worldDamage';

/**
 * Fires started by rockets or fire jets in a house's windows: the window hit burns —
 * about a minute, then it goes out and leaves a charred opening under its soot. Water puts it out
 * at once. Panes are the façade's own windows (fireFacadesNear: the glass's centre and size),
 * drawn by the façade shader like the fire-call house.
 */

const EARTH = 6378137;

/** how long a window burns (ms), give or take a fifth */
const BURN_MS = 60000;
/** a burnt-out window's soot stays this long (ms) */
const SOOT_MS = 180000;
/** a hit lights a window this close to it (m) */
const HIT_REACH = 5;
/** never more than this many windows known at once (the oldest soot goes first) */
const MAX_PANES = 400;
/** the soot a window lays is all there after this long (ms; the shader's FIRE_SOOT_S) */
const SOOT_GROW_MS = 40000;

type FirePane = FirePaneSpec & {
  house?: string;
  playerStarted?: boolean;
  state: 'idle' | 'lit' | 'out';
  litAt: number;
  /** when its soot began to gather: at its first fire (lit again, it keeps what it had) */
  sootAt: number;
  outAt: number;
  steamUntil: number;
  /** when it went out (soot clock) */
  doneAt: number;
};

export type FireIncident = { house: string; pane: FirePaneSpec; started: number; windows: number; roof?: boolean };

const rand = (a: number, b: number) => a + Math.random() * (b - a);

function metres(a: Position, b: Position) {
  const lat = a[1] * Math.PI / 180;
  return {
    e: (b[0] - a[0]) * Math.PI / 180 * EARTH * Math.cos(lat),
    n: (b[1] - a[1]) * Math.PI / 180 * EARTH,
  };
}

export class WindowFires {
  private panes: FirePane[] = [];
  onChange?: (effect: WorldFire) => void;

  /** windows burning now */
  get burning() { return this.panes.reduce((n, p) => n + (p.state === 'lit' ? 1 : 0), 0); }

  private light(pane: FirePane, now: number, relight = false, player = false, remote?: WorldFire) {
    if (!remote && (pane.state === 'lit' || (pane.state === 'out' && !relight))) return;
    // told again of a window still burning there (a fire-call house goes on): it burns on, it does not catch anew
    if (remote && pane.state === 'lit') {
      pane.outAt = Math.max(pane.outAt, now + remote.duration);
      return;
    }
    // lit again: the soot it had laid stays, and goes on from there
    pane.sootAt = pane.state === 'out' ? now - Math.min(SOOT_GROW_MS, Math.max(0, pane.doneAt - pane.sootAt)) : now;
    pane.state = 'lit';
    pane.litAt = now;
    pane.playerStarted = player;
    const duration = remote?.duration ?? (player ? 90_000 : BURN_MS * rand(0.8, 1.2));
    pane.outAt = now + duration;
    pane.steamUntil = 0;
    if (!remote) this.onChange?.({ kind: 'window-fire', at: pane.at, altitude: pane.altitude, duration });
  }

  /** the known window nearest a point (m), with how far */
  private nearest(at: Position, altitude: number) {
    let best: { pane: FirePane; d: number } | null = null;
    for (const pane of this.panes) {
      const o = metres(at, pane.at);
      const d = Math.hypot(o.e, o.n, pane.altitude - altitude);
      if (!best || d < best.d) best = { pane, d };
    }
    return best;
  }

  /**
   * A hit on a wall at `at` / `altitude`: if a known window is right there it catches;
   * else false (the caller fetches that house's windows and calls ignite).
   */
  hit(at: Position, altitude: number, now: number, relight = false, player = false) {
    const near = this.nearest(at, altitude);
    if (!near || near.d > HIT_REACH) return false;
    this.light(near.pane, now, relight, player);
    return true;
  }

  /** A house's façade windows (from the map), and the hit on it: the window nearest it catches. */
  ignite(windows: FirePaneSpec[], at: Position, altitude: number, now: number, relight = false, house?: string, player = false, remote?: WorldFire) {
    for (const w of windows) {
      // the same window twice (two hits on one house) is one pane
      const known = this.panes.find((p) => Math.abs(p.altitude - w.altitude) < 0.5 && Math.hypot(metres(p.at, w.at).e, metres(p.at, w.at).n) < 0.3);
      if (known) { known.house ??= house; continue; }
      this.panes.push({ ...w, house, at: [...w.at] as Position, state: 'idle', litAt: 0, sootAt: 0, outAt: 0, steamUntil: 0, doneAt: 0 });
    }
    const near = this.nearest(at, altitude);
    if (!near || near.d > HIT_REACH) return false;
    this.light(near.pane, now, relight, player, remote);
    this.trim();
    return true;
  }

  applyRemote(change: WorldFire, windows: FirePaneSpec[], now: number) {
    const start = now - (change.age ?? 0);
    if (!change.duration) {
      const near = this.nearest(change.at, change.altitude);
      if (!near || near.d > HIT_REACH || near.pane.state !== 'lit' || near.pane.litAt > start) return false;
      near.pane.state = 'out';
      near.pane.doneAt = start;
      near.pane.steamUntil = start + 1800;
      return true;
    }
    if (start + change.duration + SOOT_MS < now) return false;
    const known = this.nearest(change.at, change.altitude);
    if (known && known.d <= HIT_REACH && known.pane.state !== 'idle' && known.pane.litAt > start) return false;
    const applied = this.ignite(windows, change.at, change.altitude, start, true, undefined, false, change);
    const pane = this.nearest(change.at, change.altitude)?.pane;
    if (applied && pane && pane.outAt < now) {
      pane.state = 'out';
      pane.doneAt = pane.outAt;
    }
    return applied;
  }

  playerIncidents(): FireIncident[] {
    const incidents = new Map<string, FireIncident>();
    for (const pane of this.panes) {
      if (pane.state !== 'lit' || !pane.house || !pane.playerStarted) continue;
      const incident = incidents.get(pane.house);
      if (!incident) incidents.set(pane.house, { house: pane.house, pane, started: pane.litAt, windows: 1 });
      else {
        incident.windows++;
        incident.started = Math.min(incident.started, pane.litAt);
        if (pane.altitude < incident.pane.altitude) incident.pane = pane;
      }
    }
    return [...incidents.values()];
  }

  /** Burn out, forget old soot. True when what the façades show changed. */
  update(now: number) {
    let changed = false;
    for (const pane of this.panes) {
      if (pane.state !== 'lit') continue;
      if (now >= pane.outAt) {
        pane.state = 'out';
        pane.doneAt = now;
        changed = true;
      }
    }
    // a house no longer burning: its untouched windows and, in time, its soot go
    const before = this.panes.length;
    this.panes = this.panes.filter((p) => p.state === 'lit' || (p.state === 'out' && now - p.doneAt < SOOT_MS)
      || (p.state === 'idle' && this.panes.some((q) => q.state === 'lit' && Math.hypot(metres(q.at, p.at).e, metres(q.at, p.at).n) < 40)));
    return changed || this.panes.length !== before;
  }

  private trim() {
    if (this.panes.length <= MAX_PANES) return;
    // a burnt-out window shows (black, sooty); an idle one is only a candidate: it goes first
    const order = (p: FirePane) => (p.state === 'lit' ? 2 : p.state === 'out' ? 1 : 0);
    this.panes.sort((a, b) => order(b) - order(a) || b.doneAt - a.doneAt);
    this.panes.length = MAX_PANES;
  }

  /**
   * For the façade shader: burning windows and burnt-out ones. It runs their clocks itself
   * (flames catching and dying down, soot gathering), so these change only when a window does.
   */
  markers(): FireMarker[] {
    return this.panes.filter((p) => p.state !== 'idle').map((p) => ({
      at: p.at, altitude: p.altitude, oe: p.oe, on: p.on, hw: p.hw, hh: p.hh,
      lit: p.state === 'lit', litAt: p.litAt, sootAt: p.sootAt, endAt: p.state === 'lit' ? p.outAt : p.doneAt,
    }));
  }

  /**
   * Water at ENU `sample` (from the player): the nearest burning window in reach goes out and
   * steams. Same shape of answer as BurningHouse.douseAt.
   */
  douseAt(here: Position, carAlt: number, sample: { e: number; n: number; u: number }, now: number, reach = 1.35) {
    let best: { pane: FirePane; d: number; e: number; n: number; u: number } | null = null;
    for (const pane of this.panes) {
      if (pane.state === 'idle') continue;
      const o = metres(here, pane.at);
      const pe = o.e + pane.oe * 0.12, pn = o.n + pane.on * 0.12, pu = pane.altitude - carAlt;
      const d = Math.hypot(sample.e - pe, sample.n - pn, sample.u - pu);
      if (d > reach || (best && d >= best.d)) continue;
      if ((sample.e - pe) * pane.oe + (sample.n - pn) * pane.on < -0.35) continue;
      best = { pane, d, e: pe, n: pn, u: pu };
    }
    if (!best) return null;
    const { pane } = best;
    let fresh = false;
    if (pane.state === 'lit') {
      pane.state = 'out';
      pane.doneAt = now;
      pane.steamUntil = now + 1800;
      this.onChange?.({ kind: 'window-fire', at: pane.at, altitude: pane.altitude, duration: 0 });
      fresh = true;
    } else if (pane.steamUntil > now) pane.steamUntil = Math.max(pane.steamUntil, now + 600);
    return { e: best.e, n: best.n, u: best.u, fresh, at: pane.at, altitude: pane.altitude };
  }

  /** A few puffs: black smoke off burning windows, steam off ones just put out. */
  fxEmitters(here: Position, carAlt: number, now: number, out: HouseFx[] = []): HouseFx[] {
    out.length = 0;
    const live = this.panes.filter((p) => p.state === 'lit' || p.steamUntil > now);
    // every burning window smokes every time (sixteen at most: the particle budget): thick and steady
    for (const pane of live.slice(0, 16)) {
      const burning = pane.state === 'lit';
      // not every tick: enough to read as a steady plume, not a wall hiding the flames
      if (burning && Math.random() > 0.45) continue;
      const o = metres(here, pane.at);
      // smoke gathers where the tongues over the opening end, so it does not hide them
      const e = o.e + pane.oe * 0.2, n = o.n + pane.on * 0.2, u = pane.altitude - carAlt + (burning ? (pane.hh ?? 0.7) + 1.5 : 0.1);
      out.push(burning
        ? { e, n, u, oe: pane.oe, on: pane.on, mode: 'smoke', strength: 1 }
        : { e, n, u, oe: pane.oe, on: pane.on, mode: 'steam', strength: Math.max(0.15, (pane.steamUntil - now) / 1800) });
    }
    return out;
  }
}
