import { cars as carsConfig, placeLabel, vehicleName, type City } from '@/config/vehicle.config';
import type { ThreeMap } from '@/world3d/map/ThreeMap';
import { formatNumber, t } from '@/i18n';
import { BOUNTY_RANGE_KM, loadBounty, makeBounty, saveBounty, type Bounty } from '../Bounty.ts';
import type { BountyOffer, EventResult } from '../offers.ts';
import { kilometres } from '../Travel.ts';
import { createTrafficBot, type TrafficBot, type TrafficRoadNetwork } from '../TrafficBots.ts';
import type { VehicleController } from '../VehicleController.ts';
import { makeMapLabel, makeOffscreenIndicator, newMarker, paintMissionIndicator, type MapMarker } from '../hud/mapPins.ts';
import { metersBetween } from '../meters.ts';
import { MISSION_COLORS, MISSION_PICKUP_M } from '../tuning.ts';
import { jobRandom, type JobHooks, type JobSpot } from '../jobs/jobBoard.ts';
import { offsetPosition, type Position } from '../VehicleController.ts';

type Indicator = { element: HTMLElement; arrow: HTMLElement; title: HTMLElement; distance: HTMLElement };

/** What the hunt for a wanted car needs from the game. */
export interface WantedHost {
  /** we drive a car that takes wanted jobs (police vehicles, the Batmobile) */
  canHuntBounty(): boolean;
  mode: 'roam' | 'arena' | 'race';
  /** some dialog is up */
  dialogOpen(): boolean;
  /** a delivery / boxes errand is on */
  errandOn(): boolean;
  errandOrFire(): boolean;
  /** any job of our car is on (errand, fire, impound, a fare, a tour) */
  jobOn(): boolean;
  readonly driving: boolean;
  readonly vehicle: VehicleController;
  readonly map: ThreeMap;
  readonly city: City;
  readonly missions: { position: [number, number] }[];
  readonly trafficNetwork: TrafficRoadNetwork;
  trafficBots: TrafficBot[];
  /** mission bots came or went: their markers and the shooting layer's targets */
  botsChanged(): void;
  forgetContacts(): void;
  playerHp: number;
  readonly playerMaxHp: number;
  playerMoney: number;
  addWin(id: string): void;
  hideEventBeacons(): void;
  showEventBeacons(): void;
  clearEventBots(): void;
  syncMissionVisuals(showWorld?: boolean): void;
  indicatorLayer(): HTMLElement;
  placeTargetIndicator(marker: Indicator, target: [number, number], pinMeters?: number): void;
  /** the board's wanted jobs; `lost`: somebody took ours before our claim got through */
  wantedJobs(lost: (job: JobSpot) => void): JobHooks;
  /** somebody (we among them) took this job: it is out of the game */
  isTaken(id: string): boolean;
  /** the nearest road to a point on the tiles loaded, or null */
  roadNear(at: Position, radius?: number): Position | null;
  onEventResult(result: EventResult | null): void;
  say(text: string, toast?: boolean): void;
}

/**
 * A wanted car (for the police and the Batmobile): a fixed pin offers the job; take
 * it and the wanted car waits at its spot within 10 km — get close and it comes for us.
 * Wreck it for the reward; lose and it waits there for another go.
 */
export class Wanted {
  /** the job taken (kept across reloads) */
  bounty: Bounty | null = loadBounty();
  /** a job on offer at its pin, not taken yet */
  pending: Bounty | null = null;
  pickup: [number, number] | null = null;
  /** the board's job behind the pin */
  private job: JobSpot | null = null;
  private leftFight: string | null = null;
  private checkedRoads = -1;
  offerShown = false;
  /** fighting the wanted car now */
  fight = false;
  private indicator: Indicator | null = null;
  marker: MapMarker | null = null;
  onOffer: (offer: BountyOffer | null) => void = () => {};

  constructor(private host: WantedHost) {}

  private hooks() {
    return this.host.wantedJobs((job) => {
      if (this.job === job) this.drop();
    });
  }

  /** The wanted on the board nearest us; take the job and hunt within 10 km. Police vehicles and the Batmobile. */
  update() {
    if (!this.host.canHuntBounty()) return;
    const here = this.host.vehicle.position;
    if (this.pending && !this.bounty && this.job && this.host.isTaken(this.job.id)) this.drop();
    if (this.pending && !this.bounty) {
      if (this.host.mode !== 'roam' || this.fight || this.host.errandOrFire()) return;
      if (
        this.pickup
        && !this.offerShown
        && !this.host.dialogOpen()
        && metersBetween(here, this.pickup) <= MISSION_PICKUP_M
      ) {
        this.offerShown = true;
        this.onOffer(this.offerOf(this.pending));
      }
      return;
    }
    if (!this.bounty) {
      const busy = this.host.mode !== 'roam' || this.pending || this.host.dialogOpen() || this.host.jobOn();
      if (busy) return;
      const job = this.hooks().nextJob();
      if (!job) return;
      this.job = job;
      this.pickup = [...job.position] as [number, number];
      // where the wanted car waits: its own way and distance off, 2.5 to 10 km
      const meters = 2500 + jobRandom(job.seed, 0) * (BOUNTY_RANGE_KM * 1000 - 2500);
      const bearing = jobRandom(job.seed, 1) * Math.PI * 2;
      const lair = offsetPosition(job.position, Math.sin(bearing) * meters, Math.cos(bearing) * meters);
      const road = this.host.roadNear(lair);
      const bounty = makeBounty(
        job.position,
        lair,
        { name: this.host.city.name, country: this.host.city.country, coords: this.host.city.coords },
        jobRandom(job.seed, 2),
      );
      bounty.id = `bounty-${job.id}`;
      // its road not loaded yet: pinned on the nearest one once it is
      if (road) bounty.spot = [...road];
      else { delete bounty.spot; bounty.origin = [...job.position]; }
      this.pending = bounty;
      this.offerShown = false;
      this.host.syncMissionVisuals(true);
      return;
    }
    const bounty = this.bounty;
    if (this.fight || this.host.mode !== 'roam') return;
    // An unloaded destination must not snap to the first road by the player.
    if (!bounty.spot && metersBetween(here, bounty.place.coords) <= 2500
        && this.checkedRoads !== this.host.map.world.revision) {
      this.checkedRoads = this.host.map.world.revision;
      // A fully mapped lake or field is different from a missing tile. Work
      // back towards the fixed pickup in 400 m steps until a road is found.
      const target: Position = [...bounty.place.coords];
      let road = this.host.roadNear(target, 400);
      while (!road && bounty.origin && this.host.map.areTilesLoadedAround(target, 400)) {
        const d = metersBetween(target, bounty.origin);
        if (d <= 400) { road = bounty.origin; break; }
        target[0] += (bounty.origin[0] - target[0]) * 400 / d;
        target[1] += (bounty.origin[1] - target[1]) * 400 / d;
        road = this.host.roadNear(target, 400);
      }
      if (road) {
        bounty.spot = [...road];
        delete bounty.origin;
      }
      if (road || target[0] !== bounty.place.coords[0] || target[1] !== bounty.place.coords[1]) {
        bounty.place.coords = target;
        saveBounty(bounty);
        this.host.syncMissionVisuals(true);
      }
    }
    if (!bounty.spot) return;
    if (metersBetween(here, bounty.spot) >= 650) this.leftFight = null;
    else if (this.leftFight !== bounty.id) this.startFight(bounty);
  }

  private offerOf(bounty: Bounty): BountyOffer {
    const car = carsConfig.find(entry => entry.id === bounty.car);
    const target = bounty.place.coords;
    return {
      name: bounty.name,
      car: car ? vehicleName(car) : '',
      place: placeLabel(bounty.place).name,
      country: placeLabel(bounty.place).country,
      km: Math.max(1, Math.round(kilometres(this.host.vehicle.position, target))),
      reward: bounty.reward,
    };
  }

  accept() {
    if (!this.pending || !this.job) return;
    this.hooks().take(this.job, () => this.begin());
  }

  private begin() {
    if (!this.pending) return;
    this.job = null;
    this.bounty = this.pending;
    this.checkedRoads = -1;
    this.pending = null;
    this.pickup = null;
    this.offerShown = false;
    this.marker?.remove();
    this.marker = null;
    saveBounty(this.bounty);
    this.onOffer(null);
    this.host.syncMissionVisuals(true);
    const target = this.bounty.place.coords;
    const km = Math.max(1, Math.round(kilometres(this.host.vehicle.position, target)));
    this.host.say(t('bounty.accepted', { place: placeLabel(this.bounty.place).name, km: formatNumber(km) }), true);
  }

  decline() {
    // it stays on the board for everybody; put to us again once we have driven off
    if (this.job) this.hooks().pass(this.job);
    this.onOffer(null);
    this.drop();
  }

  /** Forget the wanted on offer (passed on, or taken by somebody else). */
  drop() {
    if (this.offerShown) this.onOffer(null);
    this.job = null;
    this.pending = null;
    this.pickup = null;
    this.offerShown = false;
    this.marker?.remove();
    this.marker = null;
    this.host.syncMissionVisuals(true);
  }

  /** The wanted car shows up at its spot and comes for the player. */
  private startFight(bounty: Bounty) {
    const spot = bounty.spot!;
    const car = carsConfig.find((entry) => entry.id === bounty.car) ?? carsConfig.find((entry) => entry.id === '29') ?? carsConfig[0];
    const seed = Math.round(spot[0] * 1e5) ^ Math.round(spot[1] * 1e5);
    this.host.trafficBots = [createTrafficBot('wanted', bounty.name, car, this.host.trafficNetwork, spot, 0, new Set(), 'hunt', seed, { min: 0, max: 160 })];
    this.host.mode = 'arena';
    this.fight = true;
    this.host.playerHp = this.host.playerMaxHp;
    this.host.forgetContacts();
    this.host.hideEventBeacons();
    this.marker?.remove();
    this.marker = null;
    this.host.botsChanged();
    this.host.say(t('bounty.found', { name: bounty.name }), true);
  }

  end(won: boolean) {
    const bounty = this.bounty;
    this.host.mode = 'roam';
    this.fight = false;
    this.host.playerHp = this.host.playerMaxHp;
    this.host.clearEventBots();
    this.host.showEventBeacons();
    if (won && bounty) {
      this.host.playerMoney += bounty.reward;
      this.host.addWin('player');
      this.host.say(t('bounty.won', { name: bounty.name, reward: formatNumber(bounty.reward) }), true);
      this.host.onEventResult({ kind: 'bounty', won: true, cash: bounty.reward, name: bounty.name });
      this.bounty = null;
      saveBounty(null);
    } else {
      this.host.say(t('bounty.escaped', { name: bounty?.name ?? '' }), true);
      this.host.onEventResult({ kind: 'bounty', won: false, name: bounty?.name ?? '' });
      this.leftFight = bounty?.id ?? null;
    }
  }

  /** Map pin for the hunt; HUD arrow only while the fight is on (focus list covers the rest). */
  syncMarkers() {
    const pending = Boolean(this.pending && this.pickup && !this.bounty);
    const bounty = this.fight ? null : (this.bounty ?? this.pending);
    if (!this.host.canHuntBounty() || !bounty || !this.host.driving || this.host.errandOn() || (pending && !this.pickup)) {
      if (!this.fight && this.indicator) this.indicator.element.style.display = 'none';
      if (this.marker) { this.marker.remove(); this.marker = null; }
      if (!this.fight) return;
    }
    const title = this.fight
      ? t('bounty.marker', { name: (this.bounty ?? this.pending)?.name ?? '' })
      : pending
        ? t('bounty.goal')
        : t('bounty.marker', { name: bounty!.name });
    const pin = pending ? this.pickup : bounty && !this.fight ? bounty.spot ?? bounty.place.coords : null;
    if (pin) {
      if (!this.marker) {
        this.marker = newMarker({ element: makeMapLabel('bounty-map-marker', title, title, MISSION_COLORS.bounty), anchor: 'bottom' }).setLngLat(pin).addTo(this.host.map);
      } else {
        this.marker.setLngLat(pin);
        const el = this.marker.getElement();
        const label = el?.querySelector('.map-pin-label');
        if (label) label.textContent = title;
        el?.style.setProperty('--mission-color', MISSION_COLORS.bounty.main);
        el?.style.setProperty('--mission-soft', MISSION_COLORS.bounty.soft);
      }
    } else if (this.marker) {
      this.marker.remove();
      this.marker = null;
    }
    // chase arrow only during the fight — pickup/spot live in the focus cycle
    if (!this.fight) {
      if (this.indicator) this.indicator.element.style.display = 'none';
      return;
    }
    this.host.indicatorLayer();
    if (!this.indicator) {
      this.indicator = makeOffscreenIndicator('focus', '');
      this.indicator.element.classList.replace('mission-focus-indicator', 'bounty-indicator');
      paintMissionIndicator(this.indicator.element, 'bounty');
      this.host.indicatorLayer().appendChild(this.indicator.element);
    }
    const bot = this.host.trafficBots[0];
    const near = bot?.position ?? null;
    const target = near ?? this.bounty?.spot ?? this.bounty?.place.coords ?? null;
    if (!target) {
      this.indicator.element.style.display = 'none';
      return;
    }
    this.indicator.title.textContent = title;
    // the bandit's car carries its name over its health bar: the arrow is only for off screen
    this.host.placeTargetIndicator(this.indicator, target, near ? Number.POSITIVE_INFINITY : 0);
  }
}
