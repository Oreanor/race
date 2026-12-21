import { formatNumber, t } from '@/i18n';
import { metersBetween, type Position } from '../VehicleController.ts';
import {
  BUS_GROUP_MAX,
  BUS_GROUP_MIN,
  BUS_PER_PERSON_KM,
  BUS_TOUR_ARRIVE_M,
  BUS_TOUR_MAX_M,
  BUS_TOUR_MIN_M,
  BUS_TOUR_REACH_M,
  busTourReward,
} from '../tuning.ts';
import type { RideOffer } from '../offers.ts';
import { jobRandom, type JobHooks, type JobSpot } from '../jobs/jobBoard.ts';
import type { Landmark, LandmarkKind } from '../poi.ts';

export type BusTourPending = {
  goal: [number, number];
  kind: LandmarkKind;
  place: string;
  passengers: number;
  meters: number;
  reward: number;
};

export type BusTourState = {
  /** the group on the board we drive to, or carry */
  job: JobSpot | null;
  /** pin where the group waits */
  pickup: [number, number] | null;
  /** prepared fare waiting on the NPC modal */
  pending: BusTourPending | null;
  active: boolean;
  goal: [number, number] | null;
  kind: LandmarkKind | null;
  place: string;
  passengers: number;
  /** road distance used for the fare (pickup → drop-off) */
  meters: number;
};

export function createBusTourState(): BusTourState {
  return {
    job: null,
    pickup: null,
    pending: null,
    active: false,
    goal: null,
    kind: null,
    place: '',
    passengers: 0,
    meters: 0,
  };
}

export type BusTourWorld = JobHooks & {
  position: Position;
  heading: number;
  mode: 'roam' | 'arena' | 'race';
  busy: boolean;
  bountyFight: boolean;
  errand: boolean;
  onMission: boolean;
  landmarks: readonly Landmark[];
  syncMissionVisuals: (show?: boolean) => void;
  say: (text: string, toast?: boolean) => void;
  addMoney: (amount: number) => void;
  onOffer: (offer: RideOffer | null) => void;
  onResult: (cash: number, passengers: number, kind: LandmarkKind, place: string) => void;
};

function pickLandmark(from: Position, list: readonly Landmark[], seed: number): Landmark | null {
  const candidates = list
    .map((spot) => ({ spot, d: metersBetween(from, spot.place ?? spot.position) }))
    .filter((item) => item.d >= BUS_TOUR_MIN_M && item.d <= BUS_TOUR_MAX_M)
    .sort((a, b) => a.d - b.d || (a.spot.id < b.spot.id ? -1 : a.spot.id > b.spot.id ? 1 : 0));
  if (!candidates.length) return null;
  const pick = candidates[Math.floor(jobRandom(seed, 1) * Math.min(candidates.length, 8))];
  return pick.spot;
}

function rideOf(pending: BusTourPending): RideOffer {
  const km = Math.round(pending.meters / 100) / 10;
  return {
    kind: 'bus',
    n: pending.passengers,
    place: pending.place,
    km,
    reward: pending.reward,
  };
}

/** The nearest group on the board; board it; while active, check hotel/museum drop-off. */
export function updateBusTour(state: BusTourState, world: BusTourWorld) {
  const here = world.position;
  if (state.active && state.goal) {
    if (metersBetween(here, state.goal) <= BUS_TOUR_REACH_M) completeBusTour(state, world);
    return;
  }
  if (state.pending) return;
  if (state.pickup) {
    if (world.mode === 'roam' && !world.bountyFight && !world.errand && !world.busy
      && metersBetween(here, state.pickup) <= BUS_TOUR_ARRIVE_M) offerBusTour(state, world);
    return;
  }
  if (world.mode !== 'roam' || world.bountyFight || world.errand || world.onMission || world.busy) return;
  if (!world.landmarks.length) return;
  const job = world.nextJob();
  if (!job) return;
  state.job = job;
  state.pickup = [...job.position] as [number, number];
  world.syncMissionVisuals(true);
}

/** Arrive at the group: show the NPC modal; accept starts the tour. */
function offerBusTour(state: BusTourState, world: BusTourWorld) {
  if (!state.pickup || !state.job || state.active || state.pending) return;
  const from = state.pickup;
  const dest = pickLandmark(from, world.landmarks, state.job.seed);
  if (!dest) {
    world.pass(state.job);
    state.job = null;
    state.pickup = null;
    world.syncMissionVisuals(true);
    world.say(t('bus.unavailable'), true);
    return;
  }
  const passengers = BUS_GROUP_MIN + Math.floor(jobRandom(state.job.seed, 0) * (BUS_GROUP_MAX - BUS_GROUP_MIN + 1));
  const meters = metersBetween(from, dest.place ?? dest.position);
  const place = t(`poi.${dest.kind}`);
  state.pending = {
    goal: [...(dest.place ?? dest.position)] as [number, number],
    kind: dest.kind,
    place,
    passengers,
    meters,
    reward: busTourReward(passengers, meters),
  };
  world.onOffer(rideOf(state.pending));
}

export function acceptBusTour(state: BusTourState, world: BusTourWorld) {
  if (!state.pending || state.active) return;
  const pending = state.pending;
  if (!state.job) return;
  world.take(state.job, () => {
    state.job = null;
    state.active = true;
    state.goal = pending.goal;
    state.kind = pending.kind;
    state.place = pending.place;
    state.passengers = pending.passengers;
    state.meters = pending.meters;
    state.pending = null;
    state.pickup = null;
    world.onOffer(null);
    world.syncMissionVisuals(true);
    world.say(t('bus.start', {
      n: formatNumber(pending.passengers),
      kind: pending.place,
      km: formatNumber(Math.round(pending.meters / 100) / 10),
      rate: formatNumber(BUS_PER_PERSON_KM),
      reward: formatNumber(pending.reward),
    }), true);
  });
}

export function declineBusTour(state: BusTourState, world: BusTourWorld) {
  if (!state.pending) return;
  if (state.job) world.pass(state.job);
  state.job = null;
  state.pending = null;
  state.pickup = null;
  world.onOffer(null);
  world.syncMissionVisuals(true);
  world.say(t('bus.declined'), true);
}

function completeBusTour(state: BusTourState, world: BusTourWorld) {
  if (!state.active || !state.goal || !state.kind) return;
  const passengers = state.passengers;
  const place = state.place || t(`poi.${state.kind}`);
  const kind = state.kind;
  const payout = busTourReward(passengers, state.meters);
  state.active = false;
  state.goal = null;
  state.kind = null;
  state.place = '';
  state.passengers = 0;
  state.meters = 0;
  world.addMoney(payout);
  world.syncMissionVisuals(true);
  world.say(t('bus.done', { n: formatNumber(passengers), place, reward: formatNumber(payout) }), true);
  world.onResult(payout, passengers, kind, place);
}

/** Leave a tour when swapping off the bus (progress is lost). */
export function suspendBusTour(state: BusTourState, world: BusTourWorld) {
  if (state.pending) {
    state.pending = null;
    world.onOffer(null);
  }
  if (state.active) {
    state.active = false;
    state.goal = null;
    state.kind = null;
    state.place = '';
    state.passengers = 0;
    state.meters = 0;
    world.say(t('bus.aborted'), true);
  }
  state.job = null;
  state.pickup = null;
  world.syncMissionVisuals(true);
}
