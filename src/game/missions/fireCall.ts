import { facadeMarker, pickBurningCount, pickBurningPanes, type FirePaneSpec } from '@/rendering/BurningHouse';
import { formatNumber, t } from '@/i18n';
import type { Position } from '../VehicleController.ts';
import { FIRE_WINDOW_COIN } from '../tuning.ts';
import type { JobHooks, JobSpot } from '../jobs/jobBoard.ts';

export type FireCallState = {
  /** the call on the board we drive to, or are on */
  job: JobSpot | null;
  pickup: [number, number] | null;
  active: boolean;
  spot: [number, number] | null;
  windowTotal: number;
};

export function createFireCallState(): FireCallState {
  return { job: null, pickup: null, active: false, spot: null, windowTotal: 0 };
}

export type FireCallWorld = JobHooks & {
  position: Position;
  heading: number;
  mode: 'roam' | 'arena' | 'race';
  busy: boolean;
  bountyFight: boolean;
  errand: boolean;
  onMission: boolean;
  fireFacadesNear: (at: [number, number], radius: number, maxPanes?: number) => { panes: { at: Position; altitude: number; oe: number; on: number; hw?: number; hh?: number }[] } | null;
  setFireHouse: (site: { panes: FirePaneSpec[]; available?: number } | null) => void;
  syncMissionVisuals: (show?: boolean) => void;
  say: (text: string, toast?: boolean) => void;
  addMoney: (amount: number) => void;
  onResult: (cash: number, windows: number) => void;
};

/** The house of a call: its windows round the pin, those on fire picked by the call's own seed. */
function burningHouse(job: JobSpot, world: FireCallWorld, radius: number) {
  const facades = world.fireFacadesNear(job.position as [number, number], radius);
  if (!facades?.panes.length) return null;
  const specs: FirePaneSpec[] = facades.panes.map((p) => ({
    at: p.at as [number, number],
    altitude: p.altitude,
    oe: p.oe,
    on: p.on,
    hw: p.hw,
    hh: p.hh,
  }));
  const burning = pickBurningPanes(specs, pickBurningCount(specs.length, job.seed), job.seed ^ 0x9e3779b9);
  return burning.length ? { burning, available: specs.length } : null;
}

/**
 * The nearest call on the board by a house. A truck that only comes near does not start it:
 * it is taken by driving to its pin (`requireArrival`), the truck as the mech.
 */
export function updateFireCall(state: FireCallState, world: FireCallWorld, requireArrival = false) {
  if (state.active || state.pickup) return;
  if (world.mode !== 'roam' || world.bountyFight || world.errand || world.onMission || world.busy) return;
  const job = world.nextJob((candidate) => Boolean(world.fireFacadesNear(candidate.position as [number, number], 70, 1)?.panes.length));
  if (!job) return;
  state.job = job;
  state.pickup = [...job.position] as [number, number];
  if (requireArrival) world.syncMissionVisuals(true);
  else startFireCall(state, world);
}

/** Take a fire call at its marker: the house lights up, and the call is out of the game for everybody. */
export function startFireCall(state: FireCallState, world: FireCallWorld) {
  if (state.active || !state.pickup || !state.job) return;
  const job = state.job;
  const house = burningHouse(job, world, 80);
  if (!house) {
    // the house is not there (tiles still coming): another time
    world.pass(job);
    state.job = null;
    state.pickup = null;
    world.syncMissionVisuals(true);
    return;
  }
  world.take(job, () => {
    state.active = true;
    state.spot = facadeMarker(house.burning, job.position) as [number, number];
    state.pickup = null;
    state.windowTotal = house.burning.length;
    world.setFireHouse({ panes: house.burning, available: house.available });
    world.syncMissionVisuals(true);
    world.say(t('fire.start', { n: state.windowTotal, coin: formatNumber(FIRE_WINDOW_COIN) }), true);
  });
}

export function onFireWindowOut(state: FireCallState, world: FireCallWorld, left: number) {
  if (!state.active) return;
  if (left === 0) {
    completeFireCall(state, world, state.windowTotal);
    return;
  }
  const done = state.windowTotal - left;
  if (done === 1 || done % 10 === 0) {
    world.say(t('fire.window', { done: formatNumber(done), left: formatNumber(left) }), true);
  }
}

export function completeFireCall(state: FireCallState, world: FireCallWorld, windows: number) {
  if (!state.active) return;
  const payout = windows * FIRE_WINDOW_COIN;
  state.active = false;
  state.spot = null;
  state.windowTotal = 0;
  state.job = null;
  world.setFireHouse(null);
  world.addMoney(payout);
  world.syncMissionVisuals(true);
  world.onResult(payout, windows);
}

/** Leave a fire call when swapping off the truck (progress is lost). */
export function suspendFireCall(state: FireCallState, world: FireCallWorld) {
  if (state.active) {
    state.active = false;
    state.spot = null;
    state.windowTotal = 0;
    world.setFireHouse(null);
    world.say(t('fire.aborted'), true);
  }
  state.job = null;
  state.pickup = null;
  world.syncMissionVisuals(true);
}
