import type { MechLoadout } from './mech/MechSpec.ts';
import { FORMER_SHOP_IDS } from '../config/vehicle.config.ts';

/** Progress: survives a reload and a return to the intro (money, garage, last spot). */
export type GameSave = {
  money: number;
  /** tank fill 0…1 */
  fuel: number;
  /** Health fraction. Older saves stored points against the former 1000 HP cap. */
  hpRatio?: number;
  hp?: number;
  carId: string;
  position: [number, number];
  heading: number;
  place: { name: string; country: string; coords: [number, number] };
  /** road coin ids already taken — stay gone after reload */
  collected?: string[];
  /** owed to the bank */
  loan?: number;
  /** ids of the cars we own */
  garage?: string[];
  earnedTransport?: string[];
  /** how many of the story's fights against the robomonsters are won */
  story?: number;
};

const STORE = 'cityRider.save';
/** the mech's parts, kept on their own (upgrades bought stay fitted) */
const MECH_STORE = 'cityRider.mech';

export function savedHealthRatio(save: GameSave) {
  const ratio = save.hpRatio ?? (save.hp ?? 1000) / 1000;
  return Number.isFinite(ratio) ? Math.max(0, Math.min(1, ratio)) : 1;
}

export function loadMechLoadout(): Partial<MechLoadout> | null {
  try {
    const raw = localStorage.getItem(MECH_STORE);
    const data = raw ? JSON.parse(raw) as Partial<MechLoadout> : null;
    return data && typeof data === 'object' ? data : null;
  } catch {
    return null;
  }
}

export function writeMechLoadout(loadout: MechLoadout) {
  try {
    localStorage.setItem(MECH_STORE, JSON.stringify(loadout));
  } catch { /* private mode: this session only */ }
}

/**
 * The fighter, the battle tank and the service cars were once bought at a dealership; now they are earned. One
 * bought back then is in the save's garage only: it counts as earned, so it stays ours.
 */
export function keepFormerShopBuys(save: GameSave): GameSave {
  const bought = (save.garage ?? []).filter((id) => FORMER_SHOP_IDS.includes(id));
  if (!bought.length) return save;
  const earned = new Set(save.earnedTransport ?? []);
  if (bought.every((id) => earned.has(id))) return save;
  for (const id of bought) earned.add(id);
  return { ...save, earnedTransport: [...earned] };
}

export function loadSave(): GameSave | null {
  try {
    const raw = localStorage.getItem(STORE);
    if (!raw) return null;
    const data = JSON.parse(raw) as GameSave;
    if (!data || !Array.isArray(data.position) || data.position.length !== 2) return null;
    if (!Number.isFinite(data.money) || !data.carId) return null;
    if (data.collected != null && !Array.isArray(data.collected)) return null;
    // (the list was earnedMilitary once, before cars were stolen into it as well)
    const old = (data as { earnedMilitary?: unknown }).earnedMilitary;
    if (Array.isArray(old)) data.earnedTransport = [...new Set([...(Array.isArray(data.earnedTransport) ? data.earnedTransport : []), ...old])];
    delete (data as { earnedMilitary?: unknown }).earnedMilitary;
    if (!Array.isArray(data.earnedTransport)) data.earnedTransport = undefined;
    return keepFormerShopBuys(data);
  } catch {
    return null;
  }
}

/** Start over: forget the run (save + active bounty); preferences keep their own keys. */
export function wipeProgress() {
  try {
    localStorage.removeItem(STORE);
    localStorage.removeItem('cityRider.bounty');
    localStorage.removeItem(MECH_STORE);
  } catch { /* private mode: nothing stored */ }
}

export function writeSave(save: GameSave) {
  try {
    localStorage.setItem(STORE, JSON.stringify(save));
  } catch { /* private mode: this session only */ }
}
