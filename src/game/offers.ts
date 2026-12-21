import type { ArchitectureSetting, BuildingDetail, Quality } from './buildings/BuildingStyles.ts';
import type { stationService } from '../config/vehicle.config.ts';
import type { DeliveryItem } from './Errands.ts';
import type { HubKind } from './Travel.ts';
import type { EventResultKind, MissionKind, RideKind } from './events/missionKind.ts';
import type { StoryFight } from './events/RaiderInvasion.ts';
import type { SkinId } from '@/world3d/buildings/skins';

export { QUALITY_LEVELS } from './buildings/BuildingStyles.ts';
export type { Quality };
export type { EventResultKind, MissionKind, RaidMissionKind, RideKind } from './events/missionKind.ts';

/** Fuel gauge + purse + nearest travel hub, pushed to the HUD. */
export type FuelHud = {
  level: number;
  tank: number;
  battery: boolean;
  /** engine revs 0..1; null for anything but a car (planes, walkers, beasts, tanks): no tachometer */
  rpm: number | null;
  refuelling: boolean;
  station: number | null;
  money: number;
  hub: { kind: HubKind; distance: number } | null;
};

/** What a player takes along to another city (ticket) or restores on page reload. */
export type PlayerCarry = {
  money: number;
  fuel: number;
  hpRatio: number;
  /** page reload: keep the car where it was */
  at?: { position: [number, number]; heading: number; roadAltitude?: number; roofAltitude?: number; jetParked?: boolean };
  /** road coins already collected (reload only) */
  collected?: string[];
  /** Jobs and missions taken on this profile, including when offline. */
  taken?: string[];
  /** what we owe the bank (one network, one loan at a time) */
  loan?: number;
  /** ids of every car we own (the garage); C swaps between them on the road */
  garage?: string[];
  earnedTransport?: string[];
  /** the story's fights against the robomonsters won so far */
  story?: number;
};

/** At a bank, peacefully: borrow (when nothing is owed) or pay back. */
export type BankOffer = { money: number; debt: number; limit: number; rate: number };

export type TravelOffer = {
  kind: HubKind;
  from: [number, number];
  money: number;
  target?: { name: string; country: string; coords: [number, number] };
};

/** A wanted driver somewhere in the world, offered as a job. */
export type BountyOffer = {
  name: string;
  car: string;
  place: string;
  country: string;
  km: number;
  reward: number;
};

/** Taxi passenger, bus group, or ambulance victims — confirm before the run starts. */
export type RideOffer = {
  kind: RideKind;
  /** bus: group size; ambulance: victims; taxi: 1 */
  n: number;
  /** bus: hotel/museum label; ambulance: 'crash' | 'burn'; taxi: unused */
  place: string;
  km: number;
  reward: number;
};

/** Arena/race finished — UI shows a result dialog. */
/** 'invasion': the story's fights against the robomonsters (the dragon's is 'dragon'); 'ufo': the fighter's saucer */
export type EventResult = {
  kind: EventResultKind;
  won: boolean;
  name?: string;
  cash?: number;
  unlocked?: string;
  /** the vehicles that came into the garage just now: the dialog shows their cards */
  unlockedIds?: string[];
  text?: string;
  /** a stolen car to keep or sell: the dialog asks (see Heist.keepSpoils / sellSpoils) */
  spoils?: { carId: string; price: number; owned: boolean };
};

/** What the marker's dialog offers; a delivery says what, how far and for how much. */
export type EventOffer = {
  kind: MissionKind;
  invasionVariant?: StoryFight;
  preparing?: boolean;
  item?: DeliveryItem;
  km?: number;
  reward?: number;
  boxes?: number;
};

/** Arrived at a fuel station or a car service: what the dialog needs to show. */
export type ServiceOffer =
  | { kind: 'fuel'; service: ReturnType<typeof stationService>; level: number; tank: number; money: number; price: number }
  | { kind: 'repair'; hp: number; maxHp: number; money: number; price: number; /** the car we came in and every one in our garage, dressed up here */ currentId: string; owned: string[] };

/** the showroom: our coins, the car we sit in and every car already in our garage */
export type DealerOffer = { money: number; currentId: string; owned: string[]; /** the lot: what colours it sells its cars in */ lotId: string };

/** Interface look only — not the sun in the world. */
export type Theme = 'light' | 'night';

export type Settings = {
  terrain: boolean;
  sensitivity: number;
  quality: Quality;
  buildingDetail: BuildingDetail;
  architecture: ArchitectureSetting;
  /** architecture skin painted over any city (buildings/skins) */
  skin: SkinId;
  theme: Theme;
  /** sound volume 0 … 1 (0: off) */
  volume: number;
};

export type HudParticipant = {
  id: string;
  name: string;
  color: string;
  hp: number;
  maxHp: number;
  money: number;
  wins: number;
  distance: number | null;
  hostile?: boolean;
};
