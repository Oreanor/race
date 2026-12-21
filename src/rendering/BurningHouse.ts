import { jobRandom } from '../game/jobs/jobBoard.ts';
import type { Position } from '@/game/VehicleController';
import { offsetPosition } from '@/game/VehicleController';

// Fire on existing map façades: no custom house mesh. Each pane is a real wall
// window (lng/lat + altitude + outward normal). Water near a pane puts it out.

const EARTH = 6378137;

export type FirePaneSpec = {
  at: Position;
  altitude: number;
  /** outward horizontal normal (east, north) */
  oe: number;
  on: number;
  /** half width and half height of the glass (m), where the map knows them */
  hw?: number;
  hh?: number;
};

/**
 * A window for the façade shader (ThreeMap.setFirePanes): burning since litAt (until endAt,
 * if it burns out by itself) or out since endAt; its soot gathering since sootAt. Times in ms.
 */
export type FireMarker = FirePaneSpec & { lit: boolean; litAt: number; endAt?: number; sootAt: number };

export type HouseFx = {
  e: number;
  n: number;
  u: number;
  oe: number;
  on: number;
  mode: 'smoke' | 'steam';
  strength: number;
};

type Pane = FirePaneSpec & { out: boolean; steamUntil: number; litAt: number; doneAt: number };

function eastNorth(origin: Position, point: Position) {
  const lat = origin[1] * Math.PI / 180;
  return {
    east: (point[0] - origin[0]) * Math.PI / 180 * EARTH * Math.cos(lat),
    north: (point[1] - origin[1]) * Math.PI / 180 * EARTH,
  };
}

export class BurningHouse {
  placed = false;
  private panes: Pane[] = [];
  /** total panes when this call started (for payout) */
  total = 0;
  /** how many façade windows were candidates when we last picked — for coverage on remesh */
  private available = 0;

  /** Start a fire on these façade windows (existing building). */
  ignite(panes: FirePaneSpec[], available = panes.length, now = performance.now()) {
    // not all in the same breath: each window catches within the first seconds
    this.panes = panes.map((p, i) => ({ ...p, at: [...p.at] as Position, out: false, steamUntil: 0, litAt: now + (i * 797) % 2600, doneAt: 0 }));
    this.total = this.panes.length;
    this.available = Math.max(this.total, available);
    this.placed = this.panes.length > 0;
  }

  /**
   * Skin changed: rebuild on a new window grid, keep roughly the same share of the
   * façade burning and the same share already put out.
   */
  remesh(candidates: FirePaneSpec[], seed: number, now = performance.now()) {
    if (!this.placed || !candidates.length) return;
    const left = this.burningLeft();
    const outFrac = this.total > 0 ? (this.total - left) / this.total : 0;
    const cover = this.available > 0 ? this.total / this.available : 1;
    const newTotal = Math.max(1, Math.min(candidates.length, Math.round(cover * candidates.length)));
    const picked = pickBurningPanes(candidates, newTotal, seed);
    const markOut = Math.min(picked.length, Math.round(outFrac * picked.length));
    // the fire has been going a while: no catching again, the soot there, the embers cold
    this.ignite(picked, candidates.length, now - 120_000);
    for (let i = 0; i < markOut; i++) {
      this.panes[i].out = true;
      this.panes[i].steamUntil = 0;
      this.panes[i].doneAt = now - 60_000;
    }
  }

  clear() {
    this.placed = false;
    this.panes = [];
    this.total = 0;
    this.available = 0;
  }

  burningLeft() {
    let n = 0;
    for (const p of this.panes) if (!p.out) n += 1;
    return n;
  }

  extinguishedCount() {
    return this.total - this.burningLeft();
  }

  /** The panes for the façade shader: burning, or put out (a charred opening under its soot). */
  fireMarkers(): FireMarker[] {
    if (!this.placed) return [];
    return this.panes.map((p) => ({
      at: p.at, altitude: p.altitude, oe: p.oe, on: p.on, hw: p.hw, hh: p.hh,
      lit: !p.out, litAt: p.litAt, sootAt: p.litAt, endAt: p.out ? p.doneAt : undefined,
    }));
  }

  /**
   * Water sample at ENU (relative to the player). Puts out the nearest burning
   * pane within reach; that pane then steams briefly.
   */
  douseAt(
    here: Position,
    carAlt: number,
    sample: { e: number; n: number; u: number },
    now: number,
    reach = 1.35,
  ): { e: number; n: number; u: number; fresh: boolean; at: Position; altitude: number } | null {
    if (!this.placed) return null;
    let best: { pane: Pane; d: number; e: number; n: number; u: number } | null = null;
    for (const pane of this.panes) {
      const o = eastNorth(here, pane.at);
      const pe = o.east + pane.oe * 0.12;
      const pn = o.north + pane.on * 0.12;
      const pu = pane.altitude - carAlt;
      const d = Math.hypot(sample.e - pe, sample.n - pn, sample.u - pu);
      if (d > reach || (best && d >= best.d)) continue;
      // approach from outside: sample should sit on the street side of the pane
      const toward = (sample.e - pe) * pane.oe + (sample.n - pn) * pane.on;
      if (toward < -0.35) continue;
      best = { pane, d, e: pe, n: pn, u: pu };
    }
    if (!best) return null;
    const { pane } = best;
    let fresh = false;
    if (!pane.out) {
      pane.out = true;
      pane.doneAt = now;
      pane.steamUntil = now + 1800;
      fresh = true;
    } else if (pane.steamUntil > now) {
      pane.steamUntil = Math.max(pane.steamUntil, now + 600);
    }
    return {
      e: best.e,
      n: best.n,
      u: best.u,
      fresh,
      at: pane.at,
      altitude: pane.altitude,
    };
  }

  /** Sparse smoke / steam from burning or recently doused panes. */
  fxEmitters(here: Position, carAlt: number, now: number, out: HouseFx[] = []): HouseFx[] {
    out.length = 0;
    if (!this.placed) return out;
    let budget = 5;
    for (let t = 0; t < 10 && budget > 0; t++) {
      const pane = this.panes[(Math.random() * this.panes.length) | 0];
      if (!pane) break;
      const steaming = pane.steamUntil > now;
      const burning = !pane.out;
      if (!burning && !steaming) continue;
      if (burning && Math.random() > 0.75) continue;
      if (steaming && Math.random() > 0.55) continue;
      const o = eastNorth(here, pane.at);
      const e = o.east + pane.oe * 0.2;
      const n = o.north + pane.on * 0.2;
      // smoke gathers where the tongues over the opening end, so it does not hide them
      const u = pane.altitude - carAlt + (burning ? (pane.hh ?? 0.7) + 1.5 : 0.1);
      if (burning) {
        out.push({ e, n, u, oe: pane.oe, on: pane.on, mode: 'smoke', strength: 1 });
      } else {
        const left = (pane.steamUntil - now) / 1800;
        out.push({ e, n, u, oe: pane.oe, on: pane.on, mode: 'steam', strength: Math.max(0.15, left) });
      }
      budget -= 1;
    }
    return out;
  }

  dispose() {
    this.clear();
  }
}

/** Pick how many panes burn: from 1 up to all candidates. */
export function pickBurningCount(available: number, seed: number) {
  if (available <= 1) return available;
  return 1 + Math.floor(jobRandom(seed, 0) * available);
}

/** Shuffle-copy then take the first `n` panes (deterministic from seed). */
export function pickBurningPanes(panes: FirePaneSpec[], n: number, seed: number): FirePaneSpec[] {
  const list = panes.map((p) => ({ ...p, at: [...p.at] as Position }));
  let s = seed >>> 0;
  for (let i = list.length - 1; i > 0; i--) {
    s = (s * 1664525 + 1013904223) >>> 0;
    const j = s % (i + 1);
    const tmp = list[i];
    list[i] = list[j];
    list[j] = tmp;
  }
  return list.slice(0, Math.max(1, Math.min(n, list.length)));
}

/** A pin a few metres out from the façade toward the street. */
export function facadeMarker(panes: FirePaneSpec[], fallback: Position): Position {
  if (!panes.length) return fallback;
  let e = 0, n = 0, oe = 0, on = 0;
  for (const p of panes) {
    e += p.at[0];
    n += p.at[1];
    oe += p.oe;
    on += p.on;
  }
  const mid: Position = [e / panes.length, n / panes.length];
  const len = Math.hypot(oe, on) || 1;
  return offsetPosition(mid, (oe / len) * 8, (on / len) * 8);
}
