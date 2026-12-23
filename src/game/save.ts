import { progressStore } from '../net/profile.ts';
import { POLICE_COPTER_ID, type MechLoadout } from './mech/MechSpec.ts';
import type { PlayerCarry } from './offers.ts';
import { cars, carPrice, FORMER_SHOP_IDS, isShopCar, NISSAN_NOTE_ID, ownedVehicles, STARTING_CASH } from '../config/vehicle.config.ts';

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
  /** Which road level to restore at a bridge. The loaded map supplies the actual height. */
  roadAltitude?: number;
  /** Standing on a building or a monument: how high. Without it a reload put us on the ground inside its walls. */
  roofAltitude?: number;
  /** The jet stood here on its wheels: it goes back to this very place, no street is looked for. */
  jetParked?: boolean;
  heading: number;
  place: { name: string; country: string; coords: [number, number] };
  /** road coin ids already taken — stay gone after reload */
  collected?: string[];
  taken?: string[];
  /** owed to the bank */
  loan?: number;
  /** ids of the cars we own */
  garage?: string[];
  earnedTransport?: string[];
  /** how many of the story's fights against the robomonsters are won */
  story?: number;
};

const STORE = 'cityRider.save';
const RECOVERY = STORE + '.recovery';
let unreadable: string | null = null;
/** the mech's parts, kept on their own (upgrades bought stay fitted) */
const MECH_STORE = 'cityRider.mech';

// Paint can be picked before the first drive, when there is no saved run yet.
const PAINT_STORE = 'cityRider.paint';
let paints: Map<string, string> | undefined;
const paintListeners = new Set<(id: string, color?: string) => void>();

function carPaints() {
  if (paints) return paints;
  paints = new Map();
  try {
    const saved = JSON.parse(progressStore.getItem(PAINT_STORE) ?? '{}');
    for (const [id, color] of Object.entries(saved)) {
      if (typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color)) paints.set(id, color);
    }
  } catch { /* missing, unreadable or private storage */ }
  return paints;
}

export function loadCarPaint(id: string) {
  return carPaints().get(id);
}

export function writeCarPaint(id: string, color?: string) {
  const saved = carPaints();
  if (color) saved.set(id, color);
  else saved.delete(id);
  try {
    if (saved.size) progressStore.setItem(PAINT_STORE, JSON.stringify(Object.fromEntries(saved)));
    else progressStore.removeItem(PAINT_STORE);
  } catch { /* private mode: this session only */ }
  for (const listener of paintListeners) listener(id, color);
}

export function onCarPaint(listener: (id: string, color?: string) => void) {
  paintListeners.add(listener);
  return () => paintListeners.delete(listener);
}

// Cars that wear their makers' stripes; the rest stay in plain paint.
const DECAL_STORE = 'cityRider.decals';
let decalCars: Set<string> | undefined;
const decalListeners = new Set<(id: string, on: boolean) => void>();

function decalSet() {
  if (decalCars) return decalCars;
  decalCars = new Set();
  try {
    const saved = JSON.parse(progressStore.getItem(DECAL_STORE) ?? '[]');
    if (Array.isArray(saved)) for (const id of saved) if (typeof id === 'string') decalCars.add(id);
  } catch { /* missing, unreadable or private storage */ }
  return decalCars;
}

/** The makers' stripes on a car: the save keeps the cars set apart from their default. */
export function loadCarDecals(id: string, byDefault = false) {
  return decalSet().has(id) !== byDefault;
}

export function writeCarDecals(id: string, on: boolean, byDefault = false) {
  const saved = decalSet();
  if (on !== byDefault) saved.add(id);
  else saved.delete(id);
  try {
    if (saved.size) progressStore.setItem(DECAL_STORE, JSON.stringify([...saved]));
    else progressStore.removeItem(DECAL_STORE);
  } catch { /* private mode: this session only */ }
  for (const listener of decalListeners) listener(id, on);
}

// Use a single parsed dictionary for all the cards in the same session.
function dictionary<T>(key: string) {
  let cache: Record<string, T> | undefined;
  function entries() {
    if (!cache) {
      cache = Object.create(null) as Record<string, T>;
      try {
        const saved = JSON.parse(progressStore.getItem(key) ?? '{}');
        if (saved && typeof saved === 'object' && !Array.isArray(saved)) Object.assign(cache, saved);
      } catch { /* missing, unreadable or private storage */ }
    }
    return cache;
  }
  return {
    get: (id: string) => entries()[id],
    set(id: string, value?: T) {
      const data = entries();
      if (value) data[id] = value;
      else delete data[id];
      try {
        if (Object.keys(data).length) progressStore.setItem(key, JSON.stringify(data));
        else progressStore.removeItem(key);
      } catch { /* session only */ }
    },
    reset() { cache = undefined; },
  };
}

const INSIGNIA_STORE = 'cityRider.insignia';
const insignias = dictionary<string>(INSIGNIA_STORE);
const insigniaListeners = new Set<(id: string, key?: string) => void>();

/** The national markings a car (the fighter) wears, if any: their key in insignia.ts. */
export function loadCarInsignia(id: string): string | undefined {
  const value = insignias.get(id);
  return typeof value === 'string' ? value : undefined;
}

export function writeCarInsignia(id: string, key?: string) {
  insignias.set(id, key);
  for (const listener of insigniaListeners) listener(id, key);
}

export function onCarInsignia(listener: (id: string, key?: string) => void) {
  insigniaListeners.add(listener);
  return () => insigniaListeners.delete(listener);
}

// How the player last left each car on its card in the showroom: turned about its upright axis,
// the camera's height over the ground (radians), the zoom, and the frame round it then.
/** Vehicle and scenery turn independently. Cards from before the scenery start at sceneTurn = 0. */
export type CarPose = { turn: number; sceneTurn?: number; elevation: number; zoom: number; view: { x: number; y: number; w: number; h: number }; pan?: { x: number; y: number } };
const POSE_STORE = 'cityRider.pose';
const poses = dictionary<CarPose>(POSE_STORE);
const poseListeners = new Set<(id: string, pose?: CarPose) => void>();

export function onCarPose(listener: (id: string, pose?: CarPose) => void) {
  poseListeners.add(listener);
  return () => poseListeners.delete(listener);
}

export function loadCarPose(id: string): CarPose | undefined {
  const pose = poses.get(id);
  const n = Number.isFinite;
  if (!pose || ![pose.turn, pose.elevation, pose.zoom, pose.view?.x, pose.view?.y, pose.view?.w, pose.view?.h].every(n)) return undefined;
  const copy = structuredClone(pose);
  if (!n(copy.sceneTurn)) delete copy.sceneTurn;
  if (copy.pan && !(n(copy.pan.x) && n(copy.pan.y))) delete copy.pan;
  return copy;
}

export function writeCarPose(id: string, pose?: CarPose) {
  poses.set(id, pose && structuredClone(pose));
  for (const listener of poseListeners) listener(id, pose);
}

export function onCarDecals(listener: (id: string, on: boolean) => void) {
  decalListeners.add(listener);
  return () => decalListeners.delete(listener);
}

// How each car stands on its wheels, in metres from the factory: the body's height over them
// (negative: lower) and how far each wheel sits out (negative: in, under the wing); and the rims
// picked for it, their shape and colour (none: its own), and their size (a share of their own).
export type CarStance = { ride: number; track: number; rim?: string; tint?: string; tyre?: number };
const STANCE_STORE = 'cityRider.stance';
let stances: Map<string, CarStance> | undefined;
const stanceListeners = new Set<(id: string, stance: CarStance) => void>();
const metres = (n: unknown) => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) < 1 ? n : 0;

function carStances() {
  if (stances) return stances;
  stances = new Map();
  try {
    const saved = JSON.parse(progressStore.getItem(STANCE_STORE) ?? '{}');
    for (const [id, stance] of Object.entries(saved)) {
      if (!stance || typeof stance !== 'object') continue;
      const { ride, track, rim, tint } = stance as Record<string, unknown>;
      const kept: CarStance = { ride: metres(ride), track: metres(track) };
      if (typeof rim === 'string') kept.rim = rim;
      if (typeof tint === 'string') kept.tint = tint;
      const { tyre } = stance as Record<string, unknown>;
      if (typeof tyre === 'number' && tyre > 0.5 && tyre < 2) kept.tyre = tyre;
      if (kept.ride || kept.track || kept.rim || kept.tint || kept.tyre) stances.set(id, kept);
    }
  } catch { /* missing, unreadable or private storage */ }
  return stances;
}

export function loadCarStance(id: string): CarStance {
  return carStances().get(id) ?? { ride: 0, track: 0 };
}

export function writeCarStance(id: string, stance: CarStance) {
  const saved = carStances();
  if (stance.ride || stance.track || stance.rim || stance.tint || stance.tyre) saved.set(id, { ...stance });
  else saved.delete(id);
  try {
    if (saved.size) progressStore.setItem(STANCE_STORE, JSON.stringify(Object.fromEntries(saved)));
    else progressStore.removeItem(STANCE_STORE);
  } catch { /* private mode: this session only */ }
  for (const listener of stanceListeners) listener(id, stance);
}

export function onCarStance(listener: (id: string, stance: CarStance) => void) {
  stanceListeners.add(listener);
  return () => stanceListeners.delete(listener);
}

/** Where the save left the car, as PlayerCarry.at takes it. */
export const savedSpot = ({ position, heading, roadAltitude, roofAltitude, jetParked }: GameSave) =>
  ({ position, heading, roadAltitude, roofAltitude, jetParked });

export function savedHealthRatio(save: GameSave) {
  const ratio = save.hpRatio ?? (save.hp ?? 1000) / 1000;
  return Number.isFinite(ratio) ? Math.max(0, Math.min(1, ratio)) : 1;
}

/** One conversion for initial boot, travel to a new map and remounts. */
export function savedCarry(save: GameSave): PlayerCarry {
  return {
    money: save.money, fuel: save.fuel, hpRatio: savedHealthRatio(save), at: savedSpot(save),
    collected: save.collected, taken: save.taken, loan: save.loan ?? 0,
    garage: ownedVehicles(save.garage ?? [save.carId], save.earnedTransport ?? []),
    earnedTransport: save.earnedTransport, story: save.story,
  };
}

/** A car bought in the menu before any city is loaded: the carry with it in the garage, or null. */
export function buyFromCarry(carry: PlayerCarry | null, carId: string): PlayerCarry | null {
  const car = cars.find(entry => entry.id === carId);
  const run = carry ?? { money: STARTING_CASH, fuel: 1, hpRatio: 1 };
  const garage = run.garage ?? [];
  if (!car || !isShopCar(carId) || garage.includes(carId) || carPrice(car) > run.money) return null;
  return { ...run, money: run.money - carPrice(car), garage: [...garage, carId] };
}

/** Local test fleet. The intro and engine must agree on both purchases and earned vehicles. */
export function startingCarry(save: GameSave | null, hostname: string): PlayerCarry | null {
  const carry = save && savedCarry(save);
  if (process.env.NODE_ENV !== 'development' || !['localhost', '127.0.0.1', '[::1]'].includes(hostname)) return carry;
  const earnedTransport = [...new Set([...(carry?.earnedTransport ?? []), POLICE_COPTER_ID])];
  return {
    ...(carry ?? { money: STARTING_CASH, fuel: 1, hpRatio: 1 }),
    garage: ownedVehicles([...(carry?.garage ?? []), NISSAN_NOTE_ID], earnedTransport),
    earnedTransport,
  };
}

export function loadMechLoadout(): Partial<MechLoadout> | null {
  try {
    const raw = progressStore.getItem(MECH_STORE);
    const data = raw ? JSON.parse(raw) as Partial<MechLoadout> : null;
    return data && typeof data === 'object' ? data : null;
  } catch {
    return null;
  }
}

export function writeMechLoadout(loadout: MechLoadout) {
  try {
    progressStore.setItem(MECH_STORE, JSON.stringify(loadout));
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

function validPosition(p: unknown): p is [number, number] {
  return Array.isArray(p) && p.length === 2 && Number.isFinite(p[0]) && Number.isFinite(p[1])
    && Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 85.1;
}

function ids(value: unknown): string[] {
  return Array.isArray(value) ? value.filter(id => typeof id === 'string' && id.length > 0) : [];
}

export function loadSave(): GameSave | null {
  try {
    const raw = progressStore.getItem(STORE);
    // Keep an unreadable record intact until a fresh run actually saves.
    unreadable = raw;
    if (!raw) return null;
    const data = JSON.parse(raw) as GameSave;
    if (!data || !validPosition(data.position)) return null;
    if (!Number.isFinite(data.money) || typeof data.carId !== 'string' || !data.carId.trim()) return null;
    if (data.collected != null && !Array.isArray(data.collected)) return null;
    const [lng, lat] = data.position;
    const place = data.place;
    data.place = {
      name: typeof place?.name === 'string' && place.name.trim() ? place.name : `${lat.toFixed(4)}, ${lng.toFixed(4)}`,
      country: typeof place?.country === 'string' ? place.country : '',
      coords: validPosition(place?.coords) ? place.coords : [lng, lat],
    };
    if (!Number.isFinite(data.heading)) data.heading = 0;
    if (!Number.isFinite(data.roadAltitude)) delete data.roadAltitude;
    if (!Number.isFinite(data.roofAltitude)) delete data.roofAltitude;
    if (data.jetParked !== true) delete data.jetParked;
    data.fuel = Number.isFinite(data.fuel) ? Math.max(0, Math.min(1, data.fuel)) : 1;
    if (!Number.isFinite(data.story)) delete data.story;
    if (!Number.isFinite(data.loan)) delete data.loan;
    if (!Number.isFinite(data.hpRatio)) delete data.hpRatio;
    if (data.collected) data.collected = ids(data.collected);
    if (Array.isArray(data.garage)) data.garage = ids(data.garage);
    else data.garage = [data.carId]; // old saves had no garage, an explicit [] means no purchase yet
    if (data.taken != null) data.taken = [...new Set(ids(data.taken))];
    // (the list was earnedMilitary once, before cars were stolen into it as well)
    const old = (data as { earnedMilitary?: unknown }).earnedMilitary;
    if (Array.isArray(old) || Array.isArray(data.earnedTransport)) {
      data.earnedTransport = [...new Set([...ids(data.earnedTransport), ...ids(old)])];
    }
    delete (data as { earnedMilitary?: unknown }).earnedMilitary;
    if (!Array.isArray(data.earnedTransport)) data.earnedTransport = undefined;
    const restored = keepFormerShopBuys(data);
    unreadable = null;
    return restored;
  } catch {
    return null;
  }
}

/** Start over: forget the run (save + active bounty); preferences keep their own keys. */
export function wipeProgress() {
  paints = decalCars = stances = undefined;
  poses.reset();
  insignias.reset();
  try {
    progressStore.removeItem(STORE);
    progressStore.removeItem(RECOVERY);
    unreadable = null;
    progressStore.removeItem('cityRider.bounty');
    progressStore.removeItem(MECH_STORE);
    for (const key of [PAINT_STORE, DECAL_STORE, STANCE_STORE, POSE_STORE, INSIGNIA_STORE]) progressStore.removeItem(key);
  } catch { /* private mode: nothing stored */ }
}

export function writeSave(save: GameSave) {
  try {
    if (unreadable !== null) {
      if (progressStore.getItem(STORE) === unreadable) progressStore.setItem(RECOVERY, unreadable);
      unreadable = null;
    }
    progressStore.setItem(STORE, JSON.stringify(save));
  } catch { /* private mode: this session only */ }
}
