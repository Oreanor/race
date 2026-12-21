import { formatNumber, t } from '@/i18n';
import { metersBetween, type Position } from '../VehicleController.ts';
import {
  TAXI_ARRIVE_M,
  TAXI_MAX_M,
  TAXI_MIN_M,
  TAXI_PER_KM,
  TAXI_REACH_M,
  taxiFareReward,
} from '../tuning.ts';
import type { RideOffer } from '../offers.ts';
import { jobRandom, type JobHooks, type JobSpot } from '../jobs/jobBoard.ts';

export type TaxiFarePending = {
  goal: [number, number];
  meters: number;
  reward: number;
};

export type TaxiFareState = {
  /** the passenger on the board we drive to, or carry */
  job: JobSpot | null;
  /** pin where the passenger waits */
  pickup: [number, number] | null;
  /** prepared fare waiting on the NPC modal */
  pending: TaxiFarePending | null;
  /** fare under way: drop-off address */
  active: boolean;
  goal: [number, number] | null;
  /** great-circle metres pickup → goal (pay is based on this) */
  meters: number;
};

export function createTaxiFareState(): TaxiFareState {
  return {
    job: null,
    pickup: null,
    pending: null,
    active: false,
    goal: null,
    meters: 0,
  };
}

export type TaxiFareWorld = JobHooks & {
  position: Position;
  heading: number;
  mode: 'roam' | 'arena' | 'race';
  busy: boolean;
  bountyFight: boolean;
  errand: boolean;
  onMission: boolean;
  /** a road spot about `meters` from `from` in the direction `bearing` (rad), or null if none is loaded there */
  pickDropoff: (from: Position, meters: number, bearing: number) => Position | null;
  syncMissionVisuals: (show?: boolean) => void;
  say: (text: string, toast?: boolean) => void;
  addMoney: (amount: number) => void;
  onOffer: (offer: RideOffer | null) => void;
  onResult: (cash: number, km: number) => void;
};

function rideOf(pending: TaxiFarePending): RideOffer {
  return {
    kind: 'taxi',
    n: 1,
    place: '',
    km: Math.round(pending.meters / 100) / 10,
    reward: pending.reward,
  };
}

/** The nearest passenger on the board; arrive at the pin; while active, check drop-off. */
export function updateTaxiFare(state: TaxiFareState, world: TaxiFareWorld) {
  const here = world.position;
  if (state.active && state.goal) {
    if (metersBetween(here, state.goal) <= TAXI_REACH_M) completeTaxiFare(state, world);
    return;
  }
  if (state.pending) return;
  if (state.pickup) {
    if (world.mode === 'roam' && !world.bountyFight && !world.errand && !world.busy
      && metersBetween(here, state.pickup) <= TAXI_ARRIVE_M) offerTaxiFare(state, world);
    return;
  }
  if (world.mode !== 'roam' || world.bountyFight || world.errand || world.onMission || world.busy) return;
  const job = world.nextJob();
  if (!job) return;
  state.job = job;
  state.pickup = [...job.position] as [number, number];
  world.syncMissionVisuals(true);
}

/** Where a passenger goes: their own distance and direction, the nearest road there. */
function dropoffOf(job: JobSpot, world: TaxiFareWorld) {
  for (let n = 0; n < 6; n++) {
    const meters = TAXI_MIN_M + jobRandom(job.seed, n * 2) * (TAXI_MAX_M - TAXI_MIN_M);
    const drop = world.pickDropoff(job.position, meters, jobRandom(job.seed, n * 2 + 1) * Math.PI * 2);
    if (drop && metersBetween(job.position, drop) >= TAXI_MIN_M * 0.55) return drop;
  }
  return null;
}

/** Arrive at the passenger: show the NPC modal; accept starts the fare. */
function offerTaxiFare(state: TaxiFareState, world: TaxiFareWorld) {
  if (!state.pickup || !state.job || state.active || state.pending) return;
  const from = state.pickup;
  const drop = dropoffOf(state.job, world);
  if (!drop) {
    world.pass(state.job);
    state.job = null;
    state.pickup = null;
    world.syncMissionVisuals(true);
    world.say(t('taxi.unavailable'), true);
    return;
  }
  const meters = metersBetween(from, drop);
  state.pending = {
    goal: [...drop] as [number, number],
    meters,
    reward: taxiFareReward(meters),
  };
  world.onOffer(rideOf(state.pending));
}

export function acceptTaxiFare(state: TaxiFareState, world: TaxiFareWorld) {
  if (!state.pending || state.active) return;
  const pending = state.pending;
  if (!state.job) return;
  world.take(state.job, () => {
    state.active = true;
    state.goal = pending.goal;
    state.meters = pending.meters;
    state.pending = null;
    state.pickup = null;
    world.onOffer(null);
    world.syncMissionVisuals(true);
    world.say(t('taxi.start', {
      km: formatNumber(Math.round(pending.meters / 100) / 10),
      rate: formatNumber(TAXI_PER_KM),
      reward: formatNumber(pending.reward),
    }), true);
  });
}

export function declineTaxiFare(state: TaxiFareState, world: TaxiFareWorld) {
  if (!state.pending) return;
  if (state.job) world.pass(state.job);
  state.job = null;
  state.pending = null;
  state.pickup = null;
  world.onOffer(null);
  world.syncMissionVisuals(true);
  world.say(t('taxi.declined'), true);
}

function completeTaxiFare(state: TaxiFareState, world: TaxiFareWorld) {
  if (!state.active || !state.goal) return;
  const meters = state.meters || metersBetween(world.position, state.goal);
  const payout = taxiFareReward(meters);
  const km = Math.round(meters / 100) / 10;
  state.active = false;
  state.goal = null;
  state.meters = 0;
  state.job = null;
  world.addMoney(payout);
  world.syncMissionVisuals(true);
  world.say(t('taxi.done', { reward: formatNumber(payout) }), true);
  world.onResult(payout, km);
}

/** Leave a fare when swapping off the taxi (progress is lost). */
export function suspendTaxiFare(state: TaxiFareState, world: TaxiFareWorld) {
  if (state.pending) {
    state.pending = null;
    world.onOffer(null);
  }
  if (state.active) {
    state.active = false;
    state.goal = null;
    state.meters = 0;
    world.say(t('taxi.aborted'), true);
  }
  state.job = null;
  state.pickup = null;
  world.syncMissionVisuals(true);
}
