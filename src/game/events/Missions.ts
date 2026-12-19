import { missionAreas, missionRoadSpot, missionRoadSpotInTiles, nearestOfEachKind } from '../missionPopulation.ts';
import { SHARED_MISSION_ID, type TrafficCar } from '@/net/protocol';
import { type MapFeature } from '../WaterCollisionController.ts';
import { offsetPosition, type Position } from '../VehicleController.ts';
import { latFromMercator, lngFromMercator, mercatorX, mercatorY, tileCorner, tileSpan } from '@/world3d/mercator';
import { createTrafficBot, hornSignal } from '../TrafficBots.ts';
import { stillArriving } from '../traffic/CityPatrol.ts';
import { formatNumber, t } from '@/i18n';
import { metersBetween } from '../meters.ts';
import { DINO_ID, DRAGON_ID, TANK_ID, BATTLE_TANK_ID, WORM_ID } from '../mech/MechSpec.ts';
import { deathWatchMs } from '../deathFall.ts';
import { makeMapLabel, makeOffscreenIndicator, newMarker, paintMissionIndicator, type MapMarker } from '../hud/mapPins.ts';
import { saveBounty } from '../Bounty.ts';
import { BOX_REACH_M, COLLECT_BOXES, COLLECT_REWARD, deliveryReward, DELIVERY_MAX_M, DELIVERY_MIN_M, DELIVERY_REACH_M, randomItem, scatterBoxes, type DeliveryItem, type Errand } from '../Errands.ts';
import type { EventOffer, EventResult, MissionKind } from '../offers.ts';
import { ARENA_FEE, ARENA_PRIZE, BATMOBILE_ID, BUS_ID, RACE_FEE, RACE_PRIZE, randomDriverNames, ERRAND_BEACONS, MISSION_AIR_REACH_M, MISSION_AIR_VERTICAL_M, MISSION_COLORS, MISSION_PICKUP_M } from '../tuning.ts';
import { InvasionFlight, INVASION_PRIZE, INVASION_VIEW_DISTANCE, UFO_BEAM_RADIUS, UFO_HP, UFO_ID, UFO_THROW_LIFT, UFO_THROW_REACH, UFO_WRECK_SECONDS } from './Invasion.ts';
import { DRAGON_AHEAD_IN_AIR, DRAGON_PRIZE, FUTURE_PRIZE, RaiderInvasion, STORY, storyFight, storyReward, storyWave, type GroundEncounter, type StoryFight } from './RaiderInvasion.ts';
import { fieldSlot } from './combatField.ts';
import { Battle, battlePlan, BATTLE_UNITS, isBeast } from './Battle.ts';
import { cars, isWheeledCar, vehicleName } from '@/config/vehicle.config';
import { FIGHTER_ID } from '../Fighter.ts';
import { UnitNames } from './unitNames.ts';
import { SAUCER_ID } from '../Saucer.ts';
import type { MissionBeaconSpec, TargetVehicle } from '@/rendering/vehicleLayer/types';
import type { GameEngine } from '../GameEngine.ts';

/** What this part reads and drives in the game. */
export type MissionsGame = Pick<GameEngine, 'altitude' | 'audio' | 'beginCombatQuiet' | 'futureOpen' | 'storyOpen' | 'storyWins' | 'canFightFires' | 'canHuntBounty' | 'car' | 'carShoots' | 'clearEventBots' | 'coins' | 'combat' | 'combatLayer' | 'crime' | 'driving' | 'eventCooldown' | 'eventIndicatorLayer' | 'eventOffer' | 'fighterAirborne' | 'indicatorLayer' | 'isAmbulance' | 'isBus' | 'isFighter' | 'isHauler' | 'isMech' | 'isTaxi' | 'jobs' | 'lastCompletedAt' | 'map' | 'mapInspecting' | 'mapScale' | 'mode' | 'onEventOffer' | 'onEventResult' | 'pins' | 'playerHp' | 'playerMaxHp' | 'playerMoney' | 'race' | 'rivalCars' | 'say' | 'setMapPinRange' | 'trafficBots' | 'trafficNetwork' | 'ufoBeam' | 'playerHidden' | 'transfer' | 'unlockMissionVehicle' | 'updateOffscreenMarker' | 'vehicle' | 'wanted' | 'webbed'>;

/**
 * Mission starts and offers, combat and errands, and the map pins and arrows that point to them.
 */
export class Missions {
  /** shared missions somebody has taken (ours among them): their pins are not offered */
  private claimed = new Set<string>();
  /** shared missions the server gave us and we have not handed back yet */
  private ownClaims = new Set<string>();
  private claimPending = false;
  private onlineBoard = false;
  constructor(private game: MissionsGame & Pick<GameEngine, 'players' | 'water'>) {}

  invasion: InvasionFlight | null = null;
  private raiderInvasion: RaiderInvasion | null = null;
  get invasionActive() { return this.invasion != null || this.raiderInvasion != null; }
  battle: Battle | null = null;
  private battleSeed = 1;
  private invasionHp = 0;
  private invasionMarker: MapMarker | null = null;
  private invasionTip: Missions['focusIndicator'] = null;
  private rivalMarkers = new Map<string, { pin: MapMarker; tip: NonNullable<Missions['focusIndicator']> }>();
  private arenaWinAt: number | null = null;
  private fightWatchAt: number | null = null;

  /** How long to hold the win so the last enemy's fall and blasts can be watched. */
  private watchMs(ids: readonly string[]) {
    let wait = 2000;
    for (const id of ids) wait = Math.max(wait, deathWatchMs(id));
    return wait;
  }

  /** `n`: the mission's number in its kind, for its label in any language */
  missions: { id: string; kind: MissionKind; label: string; n: number; position: [number, number] }[] = [];

  /** a delivery or box hunt under way */
  errand: Errand | null = null;

  /** a delivery prepared for the offer on screen */
  offeredDelivery: { item: DeliveryItem; goal: Position; reward: number } | null = null;

  errandMarkers = new Map<string, MapMarker>();

  /** one offscreen tip per errand pin (delivery goal or each box) — same look, no “nearest” special case */
  errandIndicators = new Map<string, { element: HTMLElement; arrow: HTMLElement; title: HTMLElement; distance: HTMLElement }>();

  missionSeq: Record<MissionKind, number> = { arena: 0, race: 0, delivery: 0, collect: 0, invasion: 0, ufo: 0, battle: 0, future: 0, dragon: 0 };

  private active: string | null = null;
  /** The mission on offer or under way. Leaving a shared one of ours (done, lost, dropped) hands it back. */
  get activeMissionId() { return this.active; }
  set activeMissionId(id: string | null) {
    const was = this.active;
    this.active = id;
    if (was && was !== id) this.handBack(was, true);
  }

  /** Somebody (we among them) took this mission or job: it is out of the game. */
  isTaken(id: string) { return this.claimed.has(id); }

  /**
   * Take a special car's job: out of the game for everybody, for good. Off line it is simply ours.
   * False when somebody else was quicker (the job is then called off).
   */
  async takeJob(id: string, at: Position) {
    this.claimed.add(id);
    if (this.game.players?.id() == null) return true;
    const ok = await this.game.players.claimMission(id, at);
    // ours for good: nothing to hand back later (a job is never "not started after all")
    if (ok) this.game.players.missionDone(id, true);
    return ok;
  }

  /** Tell the server a mission of ours is over (`hold`: gone for everybody, for good) or was never started. */
  private handBack(id: string, hold: boolean) {
    if (!this.ownClaims.delete(id)) return;
    this.game.players.missionDone(id, hold);
  }

  missionRespawnAt = 0;

  missionPopulationAt = 0;

  missionPopulationKey = '';

  /**
   * Every saucer put on the map: no other is put within UFO_APART of one, and one not yet shot
   * down comes back to its spot when it is in view again (left behind, it was forgotten)
   */
  ufoKept: (Missions['missions'][number] & { done?: boolean })[] = [];

  missionMarkers = new Map<string, MapMarker>();

  focusIndicator: { element: HTMLElement; arrow: HTMLElement; title: HTMLElement; distance: HTMLElement } | null = null;

  missionTypeIndicators = new Map<MissionKind, NonNullable<Missions['focusIndicator']>>();

  /** Map missions the selected vehicle can start. */
  missionKinds(id = this.game.car?.id): MissionKind[] {
    const test = testMissionKind();
    // Either the fighter or the battle tank opens the visitors from the future.
    // The rewards from that fight open the story against the robomonsters.
    // a game that does not say (a test) has the asked-for kind open
    const storyOpen = this.game.storyOpen?.() !== false || test === 'invasion' || test === 'dragon';
    const wins = this.game.storyWins ?? 0;
    // until the story's dragon, the map shows that stage's fight; after it is beaten, the last
    // swarm and the dragon both stay on offer (the dragon about a twelfth as often)
    const story: MissionKind[] = !storyOpen ? []
      : test === 'dragon' ? ['dragon']
      : test === 'invasion' ? ['invasion']
      : wins >= STORY.length ? ['invasion', 'dragon']
      : storyFight(wins) === 'dragon' ? ['dragon']
      : ['invasion'];
    const future = this.game.futureOpen?.() !== false || test === 'future' ? ['future' as const] : [];
    // …and the saucer's invasion is the fighter's from the first: it takes on the UFO in the air
    if (this.game.isFighter(id)) return ['arena', 'ufo', ...future, ...story];
    if (this.game.isMech(id)) return ['arena', ...story];
    // both tanks take the visitors from the future and the robomonsters' story
    if (id === TANK_ID || id === BATTLE_TANK_ID) return [...future, ...story];
    if (id === SAUCER_ID) return [...future];
    // the robomonsters won in the story are for driving about in: no missions of their own
    if (id === DRAGON_ID || id === WORM_ID || id != null && BATTLE_UNITS.has(id)) return [];
    if (id === BUS_ID) return ['race', 'delivery', 'collect'];
    if (id === BATMOBILE_ID) return ['race', 'arena', 'delivery', 'collect', ...future, ...story];
    return this.game.carShoots(id)
      ? ['race', 'arena', 'delivery', 'collect']
      : ['race', 'delivery', 'collect'];
  }

  /** the story's fight a mission starts now (the dragon's has its own kind) */
  private storyStep(): StoryFight {
    const fight = storyFight(this.game.storyWins ?? 0);
    return fight === 'dragon' ? 'swarm3' : fight;
  }

  /** Use the same vehicle requirements during a job as at its starting point. */
  canChangeVehicle(id: string) {
    const game = this.game;
    if (game.crime.heist || game.crime.spoils) return false;
    if (game.jobs.fire.active && !game.canFightFires(id)
      || game.jobs.impoundActive && !game.isHauler(id)
      || game.jobs.taxi.active && !game.isTaxi(id)
      || game.jobs.ambulance.active && !game.isAmbulance(id)
      || game.jobs.busTour.active && !game.isBus(id)) return false;
    if (game.wanted.fight || game.wanted.bounty && game.canHuntBounty()) return game.canHuntBounty(id);

    const kind = this.errand?.kind ?? game.eventOffer
      ?? (game.mode === 'race' ? 'race' : game.mode === 'arena'
        ? this.raiderInvasion?.missionKind ?? (this.invasion ? 'ufo' : this.battle ? 'battle' : 'arena')
        : null);
    return kind == null || this.missionKinds(id).includes(kind);
  }

  /** Refresh availability after a vehicle change, keeping compatible starts. */
  syncArenaAvailability(prev: string, next: string) {
    const before = this.missionKinds(prev), after = this.missionKinds(next);
    if (before.join() === after.join()) return;
    if (this.game.eventOffer && !after.includes(this.game.eventOffer as MissionKind)) {
      this.game.eventOffer = null;
      this.activeMissionId = null;
      this.game.onEventOffer(null);
    }
    for (const mission of this.missions.filter((m) => !after.includes(m.kind))) {
      this.missionMarkers.get(mission.id)?.remove();
      this.missionMarkers.delete(mission.id);
    }
    this.missions = this.missions.filter((m) => after.includes(m.kind));
    this.missionPopulationAt = 0;
    this.missionPopulationKey = '';
  }

  nextMissionLabel(kind: MissionKind) {
    this.missionSeq[kind] += 1;
    return t(`mission.${kind}`, { n: this.missionSeq[kind] });
  }

  syncMissionVisuals(showWorld = this.game.mode === 'roam') {
    // on a mission the others are out of sight (and out of reach) until it is over
    const free = showWorld && !this.onMission();
    const visible = free ? this.missions : [];
    const beacons: MissionBeaconSpec[] = visible.map(mission => ({
      id: mission.id,
      kind: mission.kind === 'arena' || mission.kind === 'race' ? mission.kind : undefined,
      colors: mission.kind === 'battle' ? { pole: '#416eea', glow: '#224bd2', orb: '#dce7ff' }
        : mission.kind === 'invasion' ? { pole: '#26d6ab', glow: '#169983', orb: '#a1f9db' }
        : mission.kind === 'ufo' ? { pole: '#5ec8ff', glow: '#1f86c2', orb: '#d6f1ff' }
        : mission.kind === 'future' ? { pole: '#d487ff', glow: '#813ab5', orb: '#efc3ff' }
        : mission.kind === 'dragon' ? { pole: '#ff5a1f', glow: '#c2410c', orb: '#ffd7a8' }
        : mission.kind === 'delivery' || mission.kind === 'collect' ? ERRAND_BEACONS[mission.kind] : undefined,
      position: mission.position,
      altitude: this.missionAltitude(mission.position),
    }));
    const errand = this.errand;
    if (this.game.mode === 'race' && this.game.race.course && this.game.race.progress) {
      const passed = this.game.race.progress.passed('player');
      this.game.race.course.checkpoints.forEach((position, index) => {
        if (index < passed) return;
        beacons.push({ id: `race-checkpoint-${index}`, position,
          colors: index === passed
            ? { pole: '#e0b12a', glow: '#b88c12', orb: '#ffe56a' }
            : { pole: '#3d8bff', glow: '#2252b5', orb: '#8bbcff' },
        });
      });
    }
    if (errand?.kind === 'delivery') beacons.push({ id: 'errand-goal', position: errand.goal, colors: ERRAND_BEACONS.delivery });
    // collect boxes: map/HUD markers with range only — no giant world pins on every box
    if (showWorld && !this.game.wanted.fight && !errand) {
      if (this.game.canHuntBounty() && this.game.wanted.pending && this.game.wanted.pickup && free) {
        beacons.push({ id: 'bounty-pickup', kind: 'bounty', position: this.game.wanted.pickup });
      } else if (this.game.canHuntBounty() && this.game.wanted.bounty?.spot) {
        beacons.push({ id: 'bounty', kind: 'bounty', position: this.game.wanted.bounty.spot });
      }
      if (this.game.canFightFires() && this.game.jobs.fire.active && this.game.jobs.fire.spot) {
        beacons.push({ id: 'fire', kind: 'fire', position: this.game.jobs.fire.spot });
      } else if (this.game.canFightFires() && this.game.jobs.fire.pickup && free) {
        beacons.push({ id: 'fire-pickup', kind: 'fire', position: this.game.jobs.fire.pickup });
      }
      if (this.game.isHauler() && this.game.jobs.impoundActive) {
        const drop = this.game.jobs.impoundDropPin();
        if (drop) beacons.push({ id: 'impound-drop', kind: 'impound', position: drop });
        else if (this.game.jobs.impoundSpot) beacons.push({ id: 'impound', kind: 'impound', position: this.game.jobs.impoundSpot });
      } else if (this.game.isHauler() && this.game.jobs.impoundPickup && free) {
        beacons.push({ id: 'impound-pickup', kind: 'impound', position: this.game.jobs.impoundPickup });
      }
      if (this.game.isTaxi() && this.game.jobs.taxi.active && this.game.jobs.taxi.goal) {
        beacons.push({ id: 'taxi-goal', kind: 'taxi', position: this.game.jobs.taxi.goal, colors: ERRAND_BEACONS.taxi });
      } else if (this.game.isTaxi() && this.game.jobs.taxi.pickup && free) {
        beacons.push({ id: 'taxi-pickup', kind: 'taxi', position: this.game.jobs.taxi.pickup, colors: ERRAND_BEACONS.taxi });
      }
      if (this.game.isAmbulance() && this.game.jobs.ambulance.active && this.game.jobs.ambulance.goal) {
        beacons.push({ id: 'ambulance-goal', kind: 'ambulance', position: this.game.jobs.ambulance.goal, colors: ERRAND_BEACONS.ambulance });
      } else if (this.game.isAmbulance() && this.game.jobs.ambulance.pickup && free) {
        beacons.push({ id: 'ambulance-pickup', kind: 'ambulance', position: this.game.jobs.ambulance.pickup, colors: ERRAND_BEACONS.ambulance });
      }
      if (this.game.isBus() && this.game.jobs.busTour.active && this.game.jobs.busTour.goal) {
        beacons.push({ id: 'bus-goal', kind: 'bus', position: this.game.jobs.busTour.goal, colors: ERRAND_BEACONS.bus });
      } else if (this.game.isBus() && this.game.jobs.busTour.pickup && free) {
        beacons.push({ id: 'bus-pickup', kind: 'bus', position: this.game.jobs.busTour.pickup, colors: ERRAND_BEACONS.bus });
      }
    }
    if (this.game.driving) {
      for (const pin of this.game.pins.list) {
        beacons.push({
          id: pin.id,
          position: pin.position,
          colors: { pole: pin.color.main, glow: pin.color.glow, orb: pin.color.soft },
        });
      }
    }
    this.game.combatLayer?.setMissionBeacons(beacons);
    this.ensureEventMarkers();
  }

  /**
   * Tab cycle: every job is a mission. World beacons always; role jobs
   * (bounty / fire / impound / taxi / bus) only while seated in that car.
   */
  focusGoals(rolesOnly = false): Array<{
    id: string;
    color: keyof typeof MISSION_COLORS;
    label: string;
    position: [number, number] | null;
    role?: boolean;
  }> {
    const goals: Array<{
      id: string;
      color: keyof typeof MISSION_COLORS;
      label: string;
      position: [number, number] | null;
      role?: boolean;
    }> = [];
    if (!rolesOnly && !this.onMission()) {
      for (const mission of nearestOfEachKind(this.missions, this.game.vehicle.position)) {
        goals.push({
          id: mission.id,
          color: mission.kind,
          label: mission.label,
          position: mission.position,
        });
      }
    }
    if (this.game.wanted.fight || this.errand) return goals;
    // role missions — current car only (garage ownership is not enough)
    if (this.game.canHuntBounty()) {
      if (this.game.wanted.pending && this.game.wanted.pickup && !this.onMission()) {
        goals.push({ id: 'role-bounty', color: 'bounty', label: t('bounty.goal'), position: this.game.wanted.pickup, role: true });
      } else if (this.game.wanted.bounty) {
        goals.push({
          id: 'role-bounty',
          color: 'bounty',
          label: t('bounty.marker', { name: this.game.wanted.bounty.name }),
          position: this.game.wanted.bounty.spot ?? null,
          role: true,
        });
      }
    }
    if (this.game.canFightFires()) {
      if (this.game.jobs.fire.active && this.game.jobs.fire.spot) {
        goals.push({ id: 'role-fire', color: 'fire', label: t('fire.goal'), position: this.game.jobs.fire.spot, role: true });
      } else if (this.game.jobs.fire.pickup && !this.onMission()) {
        goals.push({ id: 'role-fire', color: 'fire', label: t('fire.goal'), position: this.game.jobs.fire.pickup, role: true });
      }
    }
    if (this.game.isHauler()) {
      if (this.game.jobs.impoundActive) {
        const drop = this.game.jobs.impoundDropPin();
        goals.push({
          id: 'role-impound',
          color: 'impound',
          label: drop ? t('impound.drop') : t('impound.goal'),
          position: drop ?? this.game.jobs.impoundSpot,
          role: true,
        });
      } else if (this.game.jobs.impoundPickup && !this.onMission()) {
        goals.push({ id: 'role-impound', color: 'impound', label: t('impound.goal'), position: this.game.jobs.impoundPickup, role: true });
      }
    }
    if (this.game.isTaxi()) {
      if (this.game.jobs.taxi.active && this.game.jobs.taxi.goal) {
        goals.push({ id: 'role-taxi', color: 'taxi', label: t('taxi.drop'), position: this.game.jobs.taxi.goal, role: true });
      } else if (this.game.jobs.taxi.pickup && !this.onMission()) {
        goals.push({ id: 'role-taxi', color: 'taxi', label: t('taxi.goal'), position: this.game.jobs.taxi.pickup, role: true });
      }
    }
    if (this.game.isAmbulance()) {
      if (this.game.jobs.ambulance.active && this.game.jobs.ambulance.goal) {
        goals.push({ id: 'role-ambulance', color: 'ambulance', label: t('ambulance.drop'), position: this.game.jobs.ambulance.goal, role: true });
      } else if (this.game.jobs.ambulance.pickup && !this.onMission()) {
        const label = this.game.jobs.ambulance.site === 'burn' ? t('ambulance.goal.burn') : t('ambulance.goal.crash');
        goals.push({ id: 'role-ambulance', color: 'ambulance', label, position: this.game.jobs.ambulance.pickup, role: true });
      }
    }
    if (this.game.isBus()) {
      if (this.game.jobs.busTour.active && this.game.jobs.busTour.goal) {
        goals.push({
          id: 'role-bus',
          color: 'bus',
          label: this.game.jobs.busTour.place || t('bus.drop'),
          position: this.game.jobs.busTour.goal,
          role: true,
        });
      } else if (this.game.jobs.busTour.pickup && !this.onMission()) {
        goals.push({ id: 'role-bus', color: 'bus', label: t('bus.tour'), position: this.game.jobs.busTour.pickup, role: true });
      }
    }
    return goals;
  }

  placeEventBeacons() {
    this.clearAirCombat();
    for (const marker of this.missionMarkers.values()) marker.remove();
    this.missionMarkers.clear();
    this.missions = [];
    this.missionSeq = { arena: 0, race: 0, delivery: 0, collect: 0, invasion: 0, ufo: 0, battle: 0, future: 0, dragon: 0 };
    this.clearErrand();
    this.activeMissionId = null;
    this.missionRespawnAt = 0;
    this.game.lastCompletedAt = null;
    this.missionPopulationAt = 0;
    this.missionPopulationKey = '';
    this.ufoKept = [];
    this.refillMissions();
    this.syncMissionVisuals(true);
  }

  completeActiveMission() {
    if (this.activeMissionId) {
      const index = this.missions.findIndex(mission => mission.id === this.activeMissionId);
      if (index >= 0) {
        const done = this.missions[index];
        this.game.lastCompletedAt = [...done.position] as [number, number];
        const marker = this.missionMarkers.get(done.id);
        marker?.remove();
        this.missionMarkers.delete(done.id);
        this.missions.splice(index, 1);
        const kept = this.ufoKept.find(m => m.id === done.id);
        if (kept) kept.done = true;
      }
      this.activeMissionId = null;
    }
    this.missionRespawnAt = performance.now() + 30000;
    this.syncMissionVisuals(true);
  }

  /** At the 1 km scale the neighbouring tiles' start labels overlap. */
  private get mapTooWideForStarts() {
    return (this.game.mapScale?.meters ?? 0) >= 1000;
  }

  refillMissions() {
    const now = performance.now();
    if (now < this.missionPopulationAt || this.game.mode !== 'roam' || this.onMission() || this.game.eventOffer || this.game.transfer.pending) return;
    this.missionPopulationAt = now + 1500;
    const here = this.game.vehicle.position as [number, number];
    const westSouth = offsetPosition(here, -1800, -1400), eastNorth = offsetPosition(here, 1800, 1400);
    // Keep nearby starts available without populating the entire city for hidden pins.
    const bounds = (this.game.mapInspecting() && !this.mapTooWideForStarts ? this.game.map.visibleGroundBounds() : null)
      ?? { west: westSouth[0], south: westSouth[1], east: eastNorth[0], north: eastNorth[1] };
    const inside = (p: Position) => p[0] >= bounds.west && p[0] <= bounds.east && p[1] >= bounds.south && p[1] <= bounds.north;
    const tileKeys = this.game.map.world.tileKeys();
    const kinds = this.missionKinds();
    if (this.game.players?.id() != null) this.onlineBoard = true;
    const shared = this.onlineBoard && !testMissionKind();
    const key = `${Object.values(bounds).map(v => v.toFixed(4))}:${tileKeys.join()}:${kinds}:${now < this.missionRespawnAt}:${shared}`;
    if (key === this.missionPopulationKey) return;
    this.missionPopulationKey = key;
    // Read the visible tiles directly. Gameplay's road graph intentionally only
    // ingests the car's neighbourhood, so it cannot populate a panned-away map.
    const roadTiles: { id: string; x: number; y: number; span: number; roads: MapFeature[] }[] = [];
    const west = mercatorX(bounds.west), east = mercatorX(bounds.east), south = mercatorY(bounds.south), north = mercatorY(bounds.north);
    for (const tile of tileKeys) {
      const [z, x, y] = tile.split('/').map(Number);
      const [cornerX, cornerY] = tileCorner({ z, x, y }), span = tileSpan(z);
      if (cornerX > east || cornerX + span < west || cornerY < south || cornerY - span > north) continue;
      roadTiles.push({ id: tile, x: cornerX, y: cornerY, span, roads: this.game.map.world.featuresOf(tile, 'transportation') as MapFeature[] });
    }
    if (shared) {
      const next: Missions['missions'] = [];
      for (const tile of roadTiles) {
        const tileBounds = {
          west: lngFromMercator(tile.x), east: lngFromMercator(tile.x + tile.span),
          south: latFromMercator(tile.y - tile.span), north: latFromMercator(tile.y),
        };
        const cells = missionAreas(tileBounds);
        const cellWidth = (tileBounds.east - tileBounds.west) / 4;
        const cellHeight = (tileBounds.north - tileBounds.south) / 4;
        const [, x, y] = tile.id.split('/').map(Number);
        for (const [slot, area] of cells.entries()) {
          const kind = sharedKind(x, y, slot);
          const id = `m:${kind}:${tile.id}:${slot}`;
          if (!kinds.includes(kind) || this.claimed.has(id)) continue;
          const spot = missionRoadSpot(tile.roads, area.at, area.radius, ([lng, lat]) =>
            Math.abs(lng - area.at[0]) < cellWidth * 0.48 && Math.abs(lat - area.at[1]) < cellHeight * 0.48);
          if (!spot || !inside(spot)) continue;
          const n = slot + 1;
          next.push({ id, kind, n, position: spot, label: t(`mission.${kind}`, { n }) });
        }
      }
      if (next.map(m => m.id).join() !== this.missions.map(m => m.id).join()) {
        this.missions = next;
        this.syncMissionVisuals(true);
      }
      return;
    }
    const eligible = this.missions.filter(m => kinds.includes(m.kind) && !SHARED_MISSION_ID.test(m.id));
    // Reserve existing pins before filling gaps, even if a swap changes a kind's quota.
    const next = eligible.filter(m => inside(m.position));
    // Also keep nearest jobs around the car while inspecting somewhere else.
    const nearCar = nearestOfEachKind(eligible, here).filter(m => metersBetween(m.position, here) < 2500);
    const separated = (p: Position, gap: number) => !next.some(m => metersBetween(m.position, p) < gap);
    const totals = new Map<MissionKind, number>();
    const counts = (kind: MissionKind) => totals.get(kind) ?? 0;
    const available = (p: Position) => {
      const ground = this.game.map.groundAt(p);
      return ground != null && (this.game.map.waterLevelAt(p) == null || this.game.map.isDeckAt(p, ground));
    };
    // each kind its share of the sixteen spots; one kind alone (the mech: arenas) keeps the
    // usual four, not all sixteen. Equal chances, the dragon a twelfth as often as the rest,
    // so one sits on a screen where three used to, a couple of kilometres across; alone, that one.
    const areas = missionAreas(bounds);
    const weightOf = (kind: MissionKind) => kind === 'dragon' ? 1 / 12 : 1;
    const totalWeight = kinds.reduce((sum, kind) => sum + weightOf(kind), 0) || 1;
    const capOf = (kind: MissionKind) => kind === 'ufo' ? 1
      : kinds.length === 1 ? (kind === 'dragon' ? 1 : 4)
      : Math.max(1, Math.round(areas.length * weightOf(kind) / totalWeight));
    // pins already on the map stay, except surplus dragons: the nearest remains, the rest leave
    if (kinds.includes('dragon')) {
      const dragons = next.filter(m => m.kind === 'dragon');
      const cap = capOf('dragon');
      if (dragons.length > cap) {
        const keep = new Set([...dragons].sort((a, b) => metersBetween(a.position, here) - metersBetween(b.position, here)).slice(0, cap));
        for (let i = next.length - 1; i >= 0; i--) if (next[i].kind === 'dragon' && !keep.has(next[i])) next.splice(i, 1);
      }
    }
    // a saucer stays where it was put while it is in view or near the car: else every move of the
    // view planned it afresh in the first free area, and the marker ran off ahead of the player
    const keptUfo = nearCar.find(m => m.kind === 'ufo');
    if (keptUfo && !next.some(m => m.kind === 'ufo')) next.push(keptUfo);
    const occupiedAreas = new Set<number>();
    for (const mission of next) {
      totals.set(mission.kind, counts(mission.kind) + 1);
      if (!inside(mission.position)) continue;
      let closest = 0, distance = Infinity;
      for (const [i, area] of areas.entries()) {
        const d = metersBetween(mission.position, area.at);
        if (d < distance) { distance = d; closest = i; }
      }
      occupiedAreas.add(closest);
    }
    for (const [i, area] of areas.entries()) {
      const kind = kinds.filter(k => {
        const existing = counts(k);
        // A newly available kind can use a separate road in an occupied area.
        if (k === 'ufo' && this.ufoKept.some(m => metersBetween(m.position, area.at) < UFO_APART)) return false;
        return existing < capOf(k) && (existing === 0 || !occupiedAreas.has(i) && next.length < areas.length);
      }).sort((a, b) => counts(a) / weightOf(a) - counts(b) / weightOf(b)
        || ((kinds.indexOf(a) - i + areas.length) % kinds.length) - ((kinds.indexOf(b) - i + areas.length) % kinds.length))[0];
      if (!kind) continue;
      const mx = mercatorX(area.at[0]), my = mercatorY(area.at[1]);
      const reach = area.radius / Math.cos(area.at[1] * Math.PI / 180);
      // Search only intersecting tiles; a zoomed-out city's full road set is
      // much too expensive to scan sixteen times in a simulation frame.
      const roads = roadTiles.filter(tile => tile.x <= mx + reach && tile.x + tile.span >= mx - reach
        && tile.y >= my - reach && tile.y - tile.span <= my + reach).map(tile => tile.roads);
      const spot = missionRoadSpotInTiles(roads, area.at, area.radius, p => inside(p) && separated(p, area.gap)
        && metersBetween(p, here) > 80 && available(p)
        && !(this.game.lastCompletedAt && now < this.missionRespawnAt && metersBetween(p, this.game.lastCompletedAt) < 180));
      if (!spot) continue; // An unloaded area gets another try as its tiles arrive.
      totals.set(kind, counts(kind) + 1);
      const n = this.missionSeq[kind] + 1;
      next.push({ id: `${kind}-${n}`, kind, label: this.nextMissionLabel(kind), n, position: spot });
      if (kind === 'ufo') { this.ufoKept.push(next[next.length - 1]); if (this.ufoKept.length > 64) this.ufoKept.shift(); }
    }
    const saucer = this.ufoKept.find(m => !m.done && inside(m.position));
    if (saucer && kinds.includes('ufo') && !next.some(m => m.kind === 'ufo')) next.push(saucer);
    for (const mission of nearCar) if (!next.some(m => m.id === mission.id)) next.push(mission);
    // ?mission=<kind> (a test): one of that kind on a road a short drive away
    const test = testMissionKind();
    if (test && kinds.includes(test) && !next.some(m => m.kind === test && (test === 'dragon' || metersBetween(m.position, here) < 600))) {
      const roads = roadTiles.map(tile => tile.roads);
      const spot = missionRoadSpotInTiles(roads, here, 400, p => metersBetween(p, here) > 100 && available(p));
      if (spot) {
        const n = this.missionSeq[test] + 1;
        next.push({ id: `${test}-${n}`, kind: test, label: this.nextMissionLabel(test), n, position: spot });
      }
    }
    if (next.map(m => m.id).join() !== this.missions.map(m => m.id).join()) {
      this.missions = next;
      this.syncMissionVisuals(true);
    }
  }

  /** Lose whatever mission we are on (a wreck). True if there was one. */
  failMission() {
    if (this.errand) {
      this.clearErrand();
      this.completeActiveMission();
      this.game.eventCooldown = performance.now() + 8000;
      return true;
    }
    if (this.game.wanted.fight || this.game.wanted.bounty) {
      if (this.game.wanted.fight) this.game.wanted.end(false);
      // the job is off (taken, so gone for good): the next on the board is for us
      this.game.wanted.bounty = null;
      saveBounty(null);
      return true;
    }
    if (this.invasionActive) { this.endInvasion(false); return true; }
    if (this.battle) { this.endBattle(false); return true; }
    if (this.game.mode === 'arena') { this.endArena(false); return true; }
    if (this.game.mode === 'race') { this.game.race.forfeit(); return true; }
    if (this.game.jobs.taxi.active) {
      this.game.jobs.taxi.active = false;
      this.game.jobs.taxi.goal = null;
      this.game.jobs.taxi.meters = 0;
      this.game.jobs.taxi.job = null;
      this.syncMissionVisuals(true);
      return true;
    }
    return false;
  }

  private missionAltitude(position: Position) {
    if (!this.game.isFighter() && this.game.car?.id !== SAUCER_ID) return undefined;
    const ground = this.game.map.groundAt(position, null);
    return ground == null ? undefined : ground + (this.game.isFighter() ? 145 : 75);
  }

  private reachesMission(position: Position) {
    const horizontal = metersBetween(this.game.vehicle.position, position);
    if (this.game.car?.id === SAUCER_ID) {
      const height = this.missionAltitude(position);
      return height != null && Math.hypot(horizontal, height - this.game.altitude) <= MISSION_AIR_REACH_M;
    }
    if (!this.game.isFighter()) return horizontal <= MISSION_PICKUP_M;
    const height = this.missionAltitude(position);
    if (!this.game.fighterAirborne() || height == null) return false;
    // Across the ground the pin stays tight. Vertically a jet cannot hold a 20 m band
    // over a mountain, so the beacon is a tall column.
    return horizontal <= MISSION_AIR_REACH_M && Math.abs(height - this.game.altitude) <= MISSION_AIR_VERTICAL_M;
  }

  acceptEvent() {
    if (this.game.mode !== 'roam' || !this.game.driving || !this.game.eventOffer) return;
    const kind = this.game.eventOffer;
    if (!this.missionKinds().includes(kind)) {
      this.declineEvent();
      return;
    }
    const nearby = this.missions.find(mission => mission.id === this.activeMissionId && mission.kind === kind)
      ?? this.missions.find(mission => mission.kind === kind && this.reachesMission(mission.position))
      ?? this.missions.find(mission => mission.kind === kind)
      ?? null;
    if (this.game.players?.id() != null && !testMissionKind() && (!nearby || !SHARED_MISSION_ID.test(nearby.id))) {
      this.declineEvent();
      this.missionPopulationAt = 0;
      return;
    }
    if (this.game.isFighter() && (!nearby || !this.reachesMission(nearby.position))) { this.declineEvent(); return; }
    if (nearby && SHARED_MISSION_ID.test(nearby.id)) {
      if (this.claimPending || !this.reachesMission(nearby.position)) return;
      if (kind === 'race') {
        this.activeMissionId = nearby.id;
        void this.game.race.prepare();
        return;
      }
      if (kind === 'arena' && this.game.playerMoney < ARENA_FEE) {
        this.game.say(t('event.broke', { fee: formatNumber(ARENA_FEE) }), true);
        return;
      }
      if (kind !== 'delivery' && kind !== 'collect' && !this.game.combatLayer) return;
      void this.claimStart(nearby).then(ok => {
        if (ok && this.game.eventOffer === kind && this.activeMissionId === nearby.id) this.startAcceptedEvent(kind, nearby);
        else if (ok) this.handBack(nearby.id, false);
      });
      return;
    }
    this.startAcceptedEvent(kind, nearby);
  }

  /** Missions others took (`reset`: the server's whole list, after a reconnect: what we kept may be free by now). */
  receiveClaims(ids: string[], reset = false) {
    if (reset) {
      this.claimed = new Set([...ids, ...this.ownClaims]);
      this.missionPopulationKey = '';
      this.missionPopulationAt = 0;
    }
    for (const id of ids) this.claimed.add(id);
    if (this.game.eventOffer && this.activeMissionId && this.claimed.has(this.activeMissionId) && !this.claimPending) this.declineEvent();
    const remaining = this.missions.filter(mission => !this.claimed.has(mission.id) || mission.id === this.activeMissionId);
    if (remaining.length === this.missions.length) return;
    this.missions = remaining;
    this.missionPopulationAt = 0;
    this.syncMissionVisuals();
  }

  /** Missions free again (their rest is over): their pins come back. */
  receiveOpen(ids: string[]) {
    let changed = false;
    for (const id of ids) changed = this.claimed.delete(id) || changed;
    if (!changed) return;
    this.missionPopulationKey = '';
    this.missionPopulationAt = 0;
  }

  claimRaceStart() {
    const mission = this.missions.find(item => item.id === this.activeMissionId);
    return mission && SHARED_MISSION_ID.test(mission.id) ? this.claimStart(mission) : Promise.resolve(true);
  }

  private async claimStart(mission: Missions['missions'][number]) {
    if (this.claimPending) return false;
    this.claimPending = true;
    try {
      const ok = await this.game.players.claimMission(mission.id, mission.position);
      if (ok) {
        this.claimed.add(mission.id);
        this.ownClaims.add(mission.id);
        // dropped while the server answered: give it straight back
        if (this.activeMissionId !== mission.id) {
          this.handBack(mission.id, false);
          return false;
        }
      } else if (this.activeMissionId === mission.id) {
        this.declineEvent();
        this.receiveClaims([]);
      }
      return ok;
    } finally { this.claimPending = false; }
  }

  private startAcceptedEvent(kind: MissionKind, nearby: Missions['missions'][number] | null) {
    if (kind === 'delivery' || kind === 'collect') { this.startErrand(kind, nearby); return; }
    if (kind === 'future' || kind === 'invasion' || kind === 'ufo') {
      if (nearby && this.game.combatLayer && this.reachesMission(nearby.position)) {
        this.startInvasion(nearby.id, kind === 'invasion' ? this.storyStep() : kind);
      } else this.declineEvent();
      return;
    }
    if (kind === 'dragon') {
      if (nearby && this.game.combatLayer && this.reachesMission(nearby.position)) this.startInvasion(nearby.id, 'dragon');
      else this.declineEvent();
      return;
    }
    // everyone chips in to start; the winner takes the prize
    const fee = kind === 'race' ? RACE_FEE : ARENA_FEE;
    if (this.game.playerMoney < fee) {
      this.game.say(t('event.broke', { fee: formatNumber(fee) }), true);
      return;
    }
    if (kind === 'race') { this.activeMissionId = nearby?.id ?? null; void this.game.race.prepare(); return; }
    this.activeMissionId = nearby?.id ?? null;
    this.game.eventOffer = null;
    this.game.onEventOffer(null);
    this.game.playerMoney -= fee;
    this.startArena();
  }

  declineEvent() {
    this.game.race.cancelPreparation();
    this.game.eventOffer = null;
    this.offeredDelivery = null;
    this.activeMissionId = null;
    this.game.eventCooldown = performance.now() + 14000;
    this.game.onEventOffer(null);
  }

  hideEventBeacons() {
    this.syncMissionVisuals(false);
    if (this.focusIndicator) this.focusIndicator.element.style.display = 'none';
  }

  showEventBeacons() {
    this.syncMissionVisuals(true);
  }

  startArena() {
    this.game.beginCombatQuiet();
    this.arenaWinAt = null;
    this.fightWatchAt = null;
    const center = this.game.vehicle.position as [number, number];
    const heading = this.game.vehicle.heading;
    const usedStarts = new Set<string>();
    const driverNames = randomDriverNames(3);
    const seedBase = Math.round(center[0] * 1e5) ^ Math.round(center[1] * 1e5) ^ (performance.now() | 0);
    const rivals = this.game.rivalCars(3);
    this.game.trafficBots = Array.from({ length: 3 }, (_, index) => createTrafficBot(
      `arena-${index}`,
      driverNames[index],
      rivals[index],
      this.game.trafficNetwork,
      center,
      heading + (index - 1) * 0.8,
      usedStarts,
      'hunt',
      seedBase ^ (index * 7919),
      // Mechs start a few blocks away, with room to approach under power.
      this.game.isMech() ? { min: 100, max: 260 } : { min: 280, max: 1800 },
    ));
    for (let i = 0; i < this.game.trafficBots.length; i++) {
      const bot = this.game.trafficBots[i];
      const spot = fieldSlot(center, heading, i, this.game.trafficBots.length);
      bot.position = bot.controller.position = spot;
      bot.heading = bot.controller.heading = heading + Math.PI;
      bot.route = [];
      bot.repathAt = performance.now() + i * 160;
    }
    this.game.mode = 'arena';
    this.game.playerHp = this.game.playerMaxHp;
    this.game.combat.vehicleContactTimes.clear();
    this.hideEventBeacons();
    this.game.combat.ensureTrafficMarkers();
    this.game.combatLayer?.setTargets(this.game.combat.targetVehicles());
    this.game.say(t('arena.start'), true);
  }

  endArena(won: boolean) {
    if (this.game.mode !== 'arena') return;
    this.arenaWinAt = null;
    this.fightWatchAt = null;
    this.game.mode = 'roam';
    this.game.eventCooldown = performance.now() + 8000;
    // losing costs only the entry fee already paid
    if (won) {
      this.game.playerMoney += ARENA_PRIZE;
      this.game.combat.addWin('player');
      this.game.say(t('arena.won'), true);
    } else {
      this.game.say(t('arena.lost'), true);
    }
    this.game.playerHp = this.game.playerMaxHp;
    this.game.clearEventBots();
    this.completeActiveMission();
    this.showEventBeacons();
    this.game.onEventResult({ kind: 'arena', won, cash: won ? ARENA_PRIZE : undefined });
  }

  private invasionTarget(flight: InvasionFlight): TargetVehicle {
    return { id: UFO_ID, driver: t('invasion.ufo'), car: this.game.car, position: [...flight.pose.position] as Position, heading: 0, ufo: flight.pose };
  }

  private startInvasion(id: string, variant: GroundEncounter | 'ufo') {
    const { vehicle, map, altitude } = this.game;
    this.game.beginCombatQuiet();
    this.activeMissionId = id;
    this.game.eventOffer = null;
    this.game.onEventOffer(null);
    this.game.mode = 'arena';
    this.game.playerHp = this.game.playerMaxHp;
    this.hideEventBeacons();
    map.setMinimumViewDistance(INVASION_VIEW_DISTANCE);
    if (variant !== 'ufo') {
      const raid = new RaiderInvasion(variant, vehicle.position, vehicle.heading, map.groundAt(vehicle.position, null) ?? 0,
        this.game.trafficNetwork, this.raiderWorld(), (performance.now() | 0) % 1_000_000,
        // flying, the dragon comes down far ahead: near, a jet would be on it before it lands
        this.game.fighterAirborne() || this.game.car?.id === SAUCER_ID ? DRAGON_AHEAD_IN_AIR : undefined,
        // the story's swarm fights grow one after another
        variant === storyFight(this.game.storyWins ?? 0) ? storyWave(this.game.storyWins ?? 0) : 0);
      this.raiderInvasion = raid;
      this.game.audio?.fightMusic(variant === 'dragon' || variant === 'future' ? variant : 'robomonsters');
      this.game.combatLayer?.setTargets(this.raiderTargets(raid));
      this.game.say(t(`invasion.${variant}.start`), true);
      return;
    }
    const flight = new InvasionFlight(vehicle.position, vehicle.heading, p => map.groundAt(p), map.groundAt(vehicle.position) ?? altitude, Math.random,
      p => map.waterLevelAt(p) == null && Boolean(map.fireFacadesNear(p, 75, 1)));
    this.invasion = flight;
    this.game.combatLayer?.setTargets([this.invasionTarget(flight)]);
    this.invasionHp = this.game.combatLayer?.targetHp(UFO_ID) ?? 0;
    this.invasionMarker = newMarker({
      element: makeMapLabel('invasion-map-marker', t('invasion.ufo'), t('invasion.ufo'), MISSION_COLORS.invasion),
      anchor: 'bottom',
    }).setLngLat(flight.pose.position).setAltitude(flight.pose.altitude + 15).addTo(map);
    this.invasionTip = makeOffscreenIndicator('focus', t('invasion.ufo'));
    paintMissionIndicator(this.invasionTip.element, 'invasion');
    this.game.indicatorLayer().appendChild(this.invasionTip.element);
    this.game.say(t('invasion.start'), true);
  }

  clearAirCombat() {
    this.game.audio?.fightMusic(null);
    this.battle = null;
    this.clearRivalMarkers();
    if (this.invasionActive) this.game.map.setMinimumViewDistance(0);
    this.invasion = null;
    this.raiderInvasion = null;
    this.invasionMarker?.remove();
    this.invasionMarker = null;
    this.invasionTip?.element.remove();
    this.invasionTip = null;
  }

  private clearRivalMarkers() {
    for (const { pin, tip } of this.rivalMarkers.values()) { pin.remove(); tip.element.remove(); }
    this.rivalMarkers.clear();
  }

  private endInvasion(won: boolean) {
    const raid = this.raiderInvasion;
    // the saucer lets go of the car in its beam
    if (!raid) this.game.ufoBeam.drop();
    const kind = raid?.missionKind ?? 'ufo';
    const reward = kind === 'dragon' ? DRAGON_PRIZE : kind === 'future' ? FUTURE_PRIZE : INVASION_PRIZE;
    // a story fight won (the one the story is at): a step on, and what that step gives
    const step = this.game.storyWins;
    const storyWon = won && raid != null && (kind === 'invasion' || kind === 'dragon') && raid.variant === storyFight(step);
    if (storyWon) this.game.storyWins = step + 1;
    const rewards = !won ? [] : storyWon ? storyReward(step) : raid ? raid.rewardCarIds : [SAUCER_ID];
    const unlockedIds = rewards.filter(id => this.game.unlockMissionVehicle(id));
    const unlocked = unlockedIds.length ? unlockedIds.map(id => vehicleName(cars.find(car => car.id === id)!)).join(', ') : undefined;
    this.game.audio?.fightMusic(null);
    this.game.mode = 'roam';
    this.game.eventCooldown = performance.now() + 8000;
    if (won) this.game.playerMoney += reward;
    this.game.playerHp = this.game.playerMaxHp;
    this.game.clearEventBots();
    this.completeActiveMission();
    this.showEventBeacons();
    let text = kind === 'dragon' ? t(won ? (storyWon && step === STORY.length - 1 ? 'story.done' : 'dragon.won') : 'dragon.lost')
      : kind === 'future' ? t(won ? 'future.won' : 'future.lost')
      : raid ? t(won ? 'invasion.raiders.won' : 'invasion.raiders.lost') : t(won ? 'invasion.won' : 'invasion.lost');
    const next = STORY[step + 1];
    if (storyWon && (next === 'worm' || next === 'dino' || next === 'dragon')) text += ` ${t(`story.next.${next}`)}`;
    this.game.say(text, true);
    this.game.onEventResult({ kind, won, cash: won ? reward : undefined, text, unlocked, unlockedIds: unlockedIds.length ? unlockedIds : undefined });
  }

  raiderAttacked(id: string) {
    this.raiderInvasion?.attacked(id, performance.now());
  }

  /** The player's guns are heard `reach` m off: the enemy in earshot knows where they are. */
  raiderNoise(now: number, reach: number) {
    const { vehicle, altitude } = this.game;
    this.raiderInvasion?.noise(now, { id: 'player', position: vehicle.position, altitude: altitude + 1.5, player: true }, reach);
  }

  private raiderWorld() {
    const { map } = this.game;
    return {
      ground: (p: Position, at: number) => map.waterLevelAt(p) != null && !map.isDeckAt(p, at) ? null : map.groundAt(p, at),
      water: (p: Position) => map.waterLevelAt(p) != null,
      ford: (p: Position, at: number, maxDepth: number) => {
        if (map.waterLevelAt(p) == null || map.isDeckAt(p, at)) return null;
        const depth = this.game.water.depthAt(p);
        const level = map.waterLevelAt(p);
        if (depth == null || level == null || depth > maxDepth) return null;
        return level - depth;
      },
      roof: (p: Position) => map.world.roofAt(p[0], p[1], map.exaggeration),
      wall: (from: Position, to: Position, at: number, toAltitude = at) => map.world.raycastBuildings(from, at, to, toAltitude, map.exaggeration),
      breakProps: (from: Position, to: Position, at: number) => { map.knockDown(from, to, at, 5.2, 23); },
    };
  }

  /**
   * What we fight on a mission, for the players round us to see and shoot at with us (they go out
   * with our emergency vehicles; their hits come back to us, and our health bars count them).
   */
  sharedUnits(): TrafficCar[] {
    const { combatLayer, mode, trafficBots, wanted } = this.game;
    const raid = this.raiderInvasion;
    const targets = raid ? this.raiderTargets(raid) : this.battle ? this.battleTargets(this.battle)
      : this.invasion ? [this.invasionTarget(this.invasion)] : null;
    if (targets) return targets.map(unit => {
      const { id, car, position: p, heading: h, fighter, ufo, battle } = unit;
      const city = unit.city ?? (battle && !fighter ? { altitude: battle.altitude, pitch: 0 } : undefined);
      return { id, car: ufo ? SAUCER_ID : car.id, p, h, s: unit.speed ?? 0,
        hp: Math.round(combatLayer?.targetHp(id) ?? (ufo ? UFO_HP : car.maxHp)), city, fighter, team: battle?.team,
        shot: combatLayer?.recentBattleShot?.(id),
        ufo: ufo && { altitude: ufo.altitude, ground: ufo.ground, phase: ufo.phase, shown: ufo.shown, hidden: ufo.hidden, glitch: ufo.glitch } };
    });
    if (mode === 'race' || mode === 'arena' || wanted?.fight) return trafficBots.map(bot => ({
      id: bot.id, car: bot.car.id, p: bot.position, h: bot.heading, s: bot.controller.speed,
      horn: hornSignal(bot, performance.now()),
      hp: Math.round(combatLayer?.targetHp(bot.id) ?? bot.car.maxHp),
      team: mode === 'arena' || wanted?.fight ? 'red' : undefined,
    }));
    return [];
  }

  /** Each fight numbers its own units by kind: Mech 1, Tank 1, Jet 1. */
  private names = new WeakMap<object, UnitNames>();
  private unitNames(fight: object) {
    let names = this.names.get(fight);
    if (!names) this.names.set(fight, names = new UnitNames());
    return names;
  }

  /** a boss by its own name (the dragon, the mech worm); the rest numbered by kind: Spider 3, Worm 1, Mech 2 */
  private raiderName(raid: RaiderInvasion, id: string, carId: string) {
    const boss = raid.units.length === 1 && (raid.variant === 'worm' || raid.variant === 'dino' || raid.variant === 'dragon');
    return boss ? t(`invasion.${raid.variant}.unit`) : this.unitNames(raid).name(id, carId);
  }

  private raiderTargets(raid: RaiderInvasion): TargetVehicle[] {
    return [...raid.units.map(({ bot, patrol }, index): TargetVehicle => ({
      id: bot.id, driver: this.raiderName(raid, bot.id, bot.car.id), car: bot.car,
      position: [...bot.position], heading: bot.heading, speed: bot.controller.speed, city: patrol.pose,
      battle: { team: 'red' as const, altitude: patrol.pose.altitude, aim: null },
    })),
    // the army come to help against the dragon: on our side
    ...raid.army.map(({ bot, patrol }): TargetVehicle => ({
      id: bot.id, driver: this.unitNames(raid).name(bot.id, bot.car.id), car: bot.car,
      position: [...bot.position], heading: bot.heading, speed: bot.controller.speed, city: patrol.pose,
      battle: { team: 'blue' as const, altitude: patrol.pose.altitude, aim: null },
    })),
    // …and its jets overhead
    ...raid.jets.map((jet): TargetVehicle => ({
      id: jet.id, driver: this.unitNames(raid).name(jet.id, FIGHTER_ID), car: cars.find(car => car.id === FIGHTER_ID)!,
      position: [...jet.position], heading: jet.heading, speed: 75,
      fighter: { altitude: jet.altitude, pitch: jet.pitch, roll: jet.roll },
      battle: { team: 'blue' as const, altitude: jet.altitude, aim: null },
    }))];
  }

  private updateRaiderInvasion(raid: RaiderInvasion, dt: number) {
    const { combatLayer, vehicle, altitude, combat, trafficNetwork } = this.game;
    if (!combatLayer) return;
    const now = performance.now();
    const alive = (id: string) => combatLayer.isTargetAlive(id);
    if (!raid.units.some(({ bot }) => alive(bot.id))) {
      raid.endedAt ??= now;
      if (now - raid.endedAt >= this.watchMs(raid.units.map(({ bot }) => bot.car.id))) this.endInvasion(true);
      return;
    }
    const player = { id: 'player', position: vehicle.position, altitude: altitude + (this.game.isMech() ? 3 : this.game.car.id === WORM_ID ? 4 : 1.5), player: true,
      heading: vehicle.heading, speed: vehicle.speed };
    const { actions, armyChanged, shots } = raid.step(dt, now, trafficNetwork, this.raiderWorld(), player, combatLayer.cityCivilianTargets(), alive,
      id => combatLayer.targetHp(id));
    // a unit of the army come or gone: the layer adds (or drops) its model; else they only move
    if (armyChanged) combatLayer.setTargets(this.raiderTargets(raid));
    else combatLayer.updateTargets(this.raiderTargets(raid));
    // the jets' guns, and their rockets as real missiles off the pylons (not a tracer that pops)
    for (const shot of shots) {
      if (shot.kind === 'rocket' && combatLayer.enemyRocket(shot.from, shot.position, shot.altitude, true)) continue;
      combatLayer.battleShot(shot.from, shot.position, shot.altitude, shot.kind, shot.hit);
    }
    for (const { hit, stomp, damage, web } of actions) {
      if (stomp?.length) combatLayer.dinoRunOver(stomp, now);
      if (hit?.player && web) this.game.webbed(now, web);
      else if (hit?.player) combat.projectileHit(damage);
      else if (hit) combatLayer.damageTarget(hit.id, damage, false);
      if (this.raiderInvasion !== raid) return;
    }
  }

  private battleWorld() {
    const { map } = this.game;
    return {
      ground: (p: Position) => {
        const ground = map.groundAt(p, null);
        if (ground == null || map.waterLevelAt(p) != null && !map.isDeckAt(p, ground)) return null;
        const roof = map.world.roofAt(p[0], p[1], map.exaggeration);
        return roof != null && roof > ground + 1.4 ? null : ground;
      },
      airFloor: (p: Position) => {
        const terrain = map.groundAt(p, null) ?? map.waterLevelAt(p);
        const roof = map.world.roofAt(p[0], p[1], map.exaggeration);
        return roof == null ? terrain : Math.max(terrain ?? roof, roof);
      },
      clear: (from: { position: Position; altitude: number }, to: { position: Position; altitude: number }) =>
        !map.world.raycastBuildings(from.position, from.altitude, to.position, to.altitude, map.exaggeration),
    };
  }

  private battleTargets(battle: Battle): TargetVehicle[] {
    return battle.units.map(unit => ({
      id: unit.id, driver: this.unitNames(battle).name(unit.id, unit.carId),
      car: cars.find(car => car.id === unit.carId)!,
      position: [...unit.position], heading: unit.heading, speed: unit.speed,
      fighter: unit.carId === FIGHTER_ID ? { altitude: unit.altitude, pitch: unit.pitch, roll: unit.roll } : undefined,
      battle: { team: unit.team, altitude: unit.altitude, aim: unit.aim },
    }));
  }

  private startBattle(id: string) {
    const { vehicle, playerMaxHp, combatLayer } = this.game;
    this.game.beginCombatQuiet();
    this.arenaWinAt = null;
    this.activeMissionId = id;
    this.game.eventOffer = null;
    this.game.onEventOffer(null);
    this.game.mode = 'arena';
    this.game.playerHp = playerMaxHp;
    this.battleSeed = this.missions.find(mission => mission.id === id)?.n ?? 1;
    this.hideEventBeacons();
    this.spawnBattle({ position: vehicle.position, altitude: this.game.altitude }, vehicle.heading);
  }

  private spawnBattle(player: { position: Position; altitude: number }, heading: number) {
    const { trafficNetwork, combatLayer } = this.game;
    const plan = battlePlan(this.battleSeed, this.game.isFighter(), isBeast(this.game.car?.id));
    const battle = new Battle(player, heading, this.battleWorld(), (position, bearing) => {
      const road = trafficNetwork.nearest(position, new Set(), 0, 170);
      return road ? trafficNetwork.route(road.id, bearing, 17, player.position, performance.now() + 7) : [];
    }, Math.random, plan);
    this.battle = battle;
    this.arenaWinAt = null;
    combatLayer?.setTargets(this.battleTargets(battle));
    this.game.say(t(battle.support ? 'battle.rescue' : 'battle.attack'), true);
  }

  private endBattle(won: boolean) {
    this.game.mode = 'roam';
    this.game.eventCooldown = performance.now() + 8000;
    this.game.playerHp = this.game.playerMaxHp;
    this.game.clearEventBots();
    this.completeActiveMission();
    this.showEventBeacons();
    const prize = this.battle?.prize ?? 0;
    if (won) {
      this.game.playerMoney += prize;
      this.game.combat.addWin('player');
    }
    this.game.say(t(won ? 'battle.won' : 'battle.lost'), true);
    this.game.onEventResult({ kind: 'battle', won, cash: won ? prize : undefined });
  }

  private updateBattle(battle: Battle, dt: number) {
    const { combatLayer, vehicle, combat } = this.game;
    if (!combatLayer) return;
    const alive = (id: string) => combatLayer.isTargetAlive(id);
    if (!battle.units.some(unit => unit.team === 'red' && alive(unit.id))) {
      this.arenaWinAt ??= battle.time + this.watchMs(battle.units.filter(unit => unit.team === 'red').map(unit => unit.carId)) / 1000;
      battle.time += dt;
      if (battle.time >= this.arenaWinAt) this.endBattle(true);
      return;
    }
    const player = { position: vehicle.position, altitude: this.game.altitude + (this.game.isMech() ? 3 : this.game.car.id === SAUCER_ID ? 12.5 : 1.3) };
    const shots = battle.step(dt, player, this.battleWorld(), alive);
    combatLayer.updateTargets(this.battleTargets(battle));
    for (const { from, to, target, kind, hit } of shots) {
      if (!alive(from.id)) continue;
      if (kind === 'rocket' && combatLayer.enemyRocket(from.id, target.position, target.altitude, from.carId === FIGHTER_ID)) {
        // at the player the warhead itself does the damage; at another unit we still count the shot
        if (!to) continue;
      } else combatLayer.battleShot(from.id, target.position, target.altitude, kind, hit);
      if (!hit) continue;
      const damage = kind === 'rocket' ? 200 : kind === 'eyes' ? 120 : kind === 'fireball' ? 85
        : kind === 'flame' ? 70 : kind === 'laser' ? 60 : 30;
      if (to) combatLayer.damageTarget(to.id, damage, false);
      else combat.projectileHit(damage);
      if (this.battle !== battle) return;
    }
  }

  private updateInvasion(flight: InvasionFlight, dt: number) {
    const { map, vehicle, altitude, combatLayer } = this.game;
    if (!combatLayer) return;
    const hp = combatLayer.targetHp(UFO_ID) ?? 0;
    if (!hp) {
      flight.wreckTime += dt;
      if (flight.wreckTime >= UFO_WRECK_SECONDS) this.endInvasion(true);
      return;
    }
    // it goes after the nearest car of the city and takes it up in its beam, as ours does (it
    // used to burn the street under it instead)
    const beam = this.game.ufoBeam;
    let prey: Position | null = null;
    if (!beam.holding) {
      let nearest = Infinity;
      for (const bot of this.game.trafficBots) {
        if (!isWheeledCar(bot.car.id) || !combatLayer.isTargetAlive(bot.id)) continue;
        const d = metersBetween(bot.position as Position, flight.pose.position);
        if (d < nearest) { nearest = d; prey = bot.position as Position; }
      }
    }
    flight.update(dt, p => map.groundAt(p), hp < this.invasionHp, prey, hp / UFO_HP);
    this.invasionHp = hp;
    const pose = flight.pose;
    combatLayer.updateTargets([this.invasionTarget(flight)]);
    beam.update(performance.now(), dt, pose.phase === 'beam');
    if (beam.holding) flight.holdBeam();
    // a car it has half way up, and us near: it throws the car at where we will be when it comes down
    const lifted = beam.lifted;
    if (lifted != null && lifted >= UFO_THROW_LIFT && !(this.game.playerHidden?.() ?? false)
      && metersBetween(vehicle.position, pose.position) < UFO_THROW_REACH && (flight.angry || lifted >= 0.8)) {
      const time = beam.fallTime(altitude);
      const lead = Math.max(-80, Math.min(80, vehicle.speed * time));
      beam.throwAt(offsetPosition(vehicle.position, Math.sin(vehicle.heading) * lead, Math.cos(vehicle.heading) * lead), altitude);
    }
    const hits = flight.updateLightning(dt, vehicle.position, altitude + 3,
      () => {
        const angle = Math.random() * Math.PI * 2;
        const point = offsetPosition(pose.position, Math.cos(angle) * 75, Math.sin(angle) * 75);
        return combatLayer.ufoCityTarget(point) ?? { position: point, altitude: map.groundAt(point) ?? pose.ground };
      },
      (from, to) => {
        const hit = map.raycastBuildings(from.position, from.altitude, to.position, to.altitude, false);
        if (hit) return { position: hit.point, altitude: hit.altitude };
        const ground = map.groundAt(to.position);
        return ground != null && to.altitude <= ground ? { position: to.position, altitude: ground } : null;
      },
      hit => combatLayer.strikeUfo(hit.position, hit.altitude - 5, hit.altitude + 3, 9), this.game.playerHidden?.() ?? false);
    if (hits) this.game.combat.damagePlayer(hits * 180);
  }

  updateEvents(dt = 0) {
    if (!this.game.driving) return;
    if (this.battle) { this.updateBattle(this.battle, dt); return; }
    if (this.raiderInvasion) { this.updateRaiderInvasion(this.raiderInvasion, dt); return; }
    if (this.invasion) { this.updateInvasion(this.invasion, dt); return; }
    if (this.game.crime.heist) { this.game.crime.update(); return; }
    this.game.wanted.update();
    this.game.jobs.updateFire();
    this.game.jobs.updateImpound();
    this.game.jobs.updateTaxi();
    this.game.jobs.updateAmbulance();
    this.game.jobs.updateBus();
    if (this.game.wanted.fight) {
      if (this.game.combat.dying) return;
      if (this.game.playerHp <= 0) { this.fightWatchAt = null; this.game.wanted.end(false); }
      else if (this.game.trafficBots.length && this.game.combatLayer && this.game.combatLayer.aliveTargetCount() === 0) {
        const now = performance.now();
        this.fightWatchAt ??= now + this.watchMs(this.game.trafficBots.map(bot => bot.car.id));
        if (now >= this.fightWatchAt) { this.fightWatchAt = null; this.game.wanted.end(true); }
      } else this.fightWatchAt = null;
      return;
    }
    if (this.game.mode === 'arena') {
      if (this.game.combat.dying) return;
      if (this.game.playerHp <= 0) {
        this.endArena(false);
        return;
      }
      if (this.game.trafficBots.length && this.game.combatLayer && this.game.combatLayer.aliveTargetCount() === 0) {
        const now = performance.now();
        // Leave the last enemy's fall and the blasts on screen before the result.
        this.arenaWinAt ??= now + this.watchMs(this.game.trafficBots.map(bot => bot.car.id));
        if (now >= this.arenaWinAt) this.endArena(true);
      }
      return;
    }
    if (this.game.mode === 'race') { this.game.race.judge(); return; }
    if (this.errand) { this.updateErrand(); return; }
    this.refillMissions();
    // one mission at a time: none offered while another is on
    if (this.onMission() || this.game.eventOffer || performance.now() < this.game.eventCooldown) return;
    // the offer opens only right at the marker, not from the street beside it
    const nearby = this.missions.find(mission =>
      this.reachesMission(mission.position)
      && (mission.kind !== 'arena' || this.game.carShoots()));
    if (!nearby) return;
    const offer = this.offerFor(nearby);
    if (!offer) {
      this.game.eventCooldown = performance.now() + 8000;
      this.game.say(t('delivery.unavailable'), true);
      return;
    }
    this.game.eventOffer = nearby.kind;
    this.activeMissionId = nearby.id;
    this.game.onEventOffer(offer);
  }

  /** On a mission of any kind (arena, race, chase, a hunt, an errand, a fire, an impound): nothing else is offered or shown. */
  onMission() {
    return this.game.mode !== 'roam'
      || Boolean(this.game.crime.heist)
      || this.game.wanted.fight
      || (Boolean(this.game.wanted.bounty) && this.game.canHuntBounty())
      || Boolean(this.errand)
      || this.game.jobs.fire.active
      || this.game.jobs.impoundActive
      || this.game.jobs.taxi.active
      || this.game.jobs.ambulance.active
      || this.game.jobs.busTour.active;
  }

  /** What the marker's dialog says; a delivery picks its address and pay here. Null: no address to go to. */
  offerFor(mission: { kind: MissionKind; position: [number, number]; n?: number }): EventOffer | null {
    if (mission.kind === 'delivery') {
      const seed = (performance.now() | 0) ^ Math.round(mission.position[0] * 1e5);
      const node = this.game.trafficNetwork.randomAway(mission.position, new Set(), DELIVERY_MIN_M, DELIVERY_MAX_M, seed);
      const meters = node ? metersBetween(node.position, mission.position) : 0;
      if (!node || meters < DELIVERY_MIN_M * 0.6 || meters > DELIVERY_MAX_M * 1.3) return null;
      const item = randomItem(seed >> 3);
      const reward = deliveryReward(meters);
      this.offeredDelivery = { item, goal: [...node.position] as Position, reward };
      return { kind: 'delivery', item, km: Math.round(meters / 100) / 10, reward };
    }
    if (mission.kind === 'collect') return { kind: 'collect', boxes: COLLECT_BOXES, reward: COLLECT_REWARD };
    if (mission.kind === 'arena') return { kind: mission.kind, reward: ARENA_PRIZE };
    if (mission.kind === 'invasion') return { kind: 'invasion', reward: INVASION_PRIZE, invasionVariant: this.storyStep() };
    if (mission.kind === 'ufo') return { kind: 'ufo', reward: INVASION_PRIZE };
    if (mission.kind === 'future') return { kind: 'future', reward: FUTURE_PRIZE };
    if (mission.kind === 'dragon') return { kind: 'dragon', reward: DRAGON_PRIZE };
    if (mission.kind === 'race') return { kind: 'race', reward: RACE_PRIZE };
    return { kind: mission.kind };
  }

  /** Took the errand at its marker: the address, or ten boxes about the area. */
  startErrand(kind: 'delivery' | 'collect', mission: { id: string; position: [number, number] } | null) {
    this.activeMissionId = mission?.id ?? null;
    this.game.eventOffer = null;
    this.game.onEventOffer(null);
    if (kind === 'delivery') {
      const offered = this.offeredDelivery;
      this.offeredDelivery = null;
      if (!offered) return;
      this.errand = { kind: 'delivery', ...offered };
      this.game.say(t('delivery.start', { item: t(`item.${offered.item}`) }), true);
    } else {
      const center = mission?.position ?? [...this.game.vehicle.position] as [number, number];
      const seed = Math.round(center[0] * 1e5) ^ Math.round(center[1] * 1e5) ^ (performance.now() | 0);
      const boxes = scatterBoxes(center, seed, (min, max, at) => this.game.trafficNetwork.randomAway(center, new Set(), min, max, at)?.position ?? null);
      this.errand = { kind: 'collect', center, boxes, total: boxes.length, reward: COLLECT_REWARD };
      this.game.say(t('collect.start', { n: boxes.length }), true);
    }
    this.syncMissionVisuals(true);
    this.syncErrandMarkers();
    this.game.combatLayer?.setPickups(this.game.coins.pickupVisuals());
  }

  /** Every frame on an errand: arrived at the address, or drove over a box. */
  updateErrand() {
    const errand = this.errand!;
    const here = this.game.vehicle.position;
    if (errand.kind === 'delivery') {
      if (metersBetween(here, errand.goal) > DELIVERY_REACH_M) return;
      const item = t(`item.${errand.item}`);
      this.finishErrand(errand.reward, t('delivery.done', { reward: formatNumber(errand.reward) }), { kind: 'delivery', won: true, cash: errand.reward, name: item });
      return;
    }
    const got = errand.boxes.filter(box => metersBetween(here, box.position) <= BOX_REACH_M);
    if (!got.length) return;
    errand.boxes = errand.boxes.filter(box => !got.includes(box));
    const n = errand.total - errand.boxes.length;
    if (!errand.boxes.length) {
      this.finishErrand(errand.reward, t('collect.done', { total: errand.total, reward: formatNumber(errand.reward) }), { kind: 'collect', won: true, cash: errand.reward });
      return;
    }
    this.game.say(t('collect.got', { n, total: errand.total }), true);
    this.syncMissionVisuals(true);
    this.syncErrandMarkers();
    this.game.combatLayer?.setPickups(this.game.coins.pickupVisuals());
  }

  finishErrand(reward: number, text: string, result: EventResult) {
    this.game.playerMoney += reward;
    this.game.combat.addWin('player');
    this.clearErrand();
    this.completeActiveMission();
    this.game.eventCooldown = performance.now() + 8000;
    this.game.say(text, true);
    this.game.onEventResult(result);
  }

  /** No errand any more (done, lost, or a new drive): its markers and boxes go. */
  clearErrand() {
    this.errand = null;
    this.offeredDelivery = null;
    this.syncErrandMarkers();
    this.game.combatLayer?.setPickups(this.game.coins.pickupVisuals());
  }

  /** Map labels + matching offscreen tips: the address, or one identical tip per box. */
  syncErrandMarkers() {
    const errand = this.errand;
    const wanted = new Map<string, { position: [number, number]; className: string; text: string; kind: 'delivery' | 'collect'; colors: { main: string; soft: string } }>();
    if (errand?.kind === 'delivery') {
      wanted.set('goal', { position: errand.goal, className: 'delivery-goal-marker', text: t('delivery.goal'), kind: 'delivery', colors: MISSION_COLORS.delivery });
    }
    if (errand?.kind === 'collect') {
      for (const box of errand.boxes) {
        wanted.set(box.id, { position: box.position, className: 'collect-box-marker', text: t('collect.box'), kind: 'collect', colors: MISSION_COLORS.collect });
      }
    }
    for (const [id, marker] of this.errandMarkers) {
      if (wanted.has(id)) continue;
      marker.remove();
      this.errandMarkers.delete(id);
    }
    for (const [id, tip] of this.errandIndicators) {
      if (wanted.has(id)) continue;
      tip.element.remove();
      this.errandIndicators.delete(id);
    }
    if (wanted.size) this.game.indicatorLayer();
    for (const [id, spec] of wanted) {
      if (!this.errandMarkers.has(id)) {
        this.errandMarkers.set(id, newMarker({
          element: makeMapLabel(spec.className, spec.text, spec.text, spec.colors),
          anchor: 'bottom',
        }).setLngLat(spec.position).addTo(this.game.map));
      }
      if (!this.errandIndicators.has(id) && this.game.eventIndicatorLayer) {
        const tip = makeOffscreenIndicator('focus', spec.text);
        paintMissionIndicator(tip.element, spec.kind);
        this.game.indicatorLayer().appendChild(tip.element);
        this.errandIndicators.set(id, tip);
      }
    }
  }

  /** Active errand pins with the same label (delivery address, or every box left). */
  errandPins(): Array<{ id: string; position: [number, number]; label: string; kind: 'delivery' | 'collect' }> {
    const errand = this.errand;
    if (!errand) return [];
    if (errand.kind === 'delivery') return [{ id: 'goal', position: errand.goal, label: t('delivery.goal'), kind: 'delivery' }];
    return errand.boxes.map((box) => ({
      id: box.id,
      position: box.position as [number, number],
      label: t('collect.box'),
      kind: 'collect' as const,
    }));
  }

  private showMissionStarts() {
    return this.game.driving && !this.onMission() && !this.mapTooWideForStarts;
  }

  ensureEventMarkers() {
    this.game.indicatorLayer();
    const pinsShown = this.showMissionStarts();
    const active = new Set(this.missions.map(mission => mission.id));
    for (const [id, marker] of this.missionMarkers) {
      if (active.has(id)) continue;
      marker.remove();
      this.missionMarkers.delete(id);
    }
    for (const mission of this.missions) {
      let marker = this.missionMarkers.get(mission.id);
      if (!marker) {
        const className = `${mission.kind}-map-marker`;
        const colors = MISSION_COLORS[mission.kind];
        marker = newMarker({ element: makeMapLabel(className, mission.label, mission.label, colors), anchor: 'bottom' })
          .setLngLat(mission.position)
          .addTo(this.game.map);
        this.missionMarkers.set(mission.id, marker);
      } else {
        marker.setLngLat(mission.position);
        const el = marker.getElement();
        const label = el?.querySelector('.map-pin-label');
        if (label) label.textContent = mission.label;
        const colors = MISSION_COLORS[mission.kind];
        el?.style.setProperty('--mission-color', colors.main);
        el?.style.setProperty('--mission-soft', colors.soft);
      }
      const el = marker.getElement();
      if (el) el.style.display = pinsShown ? '' : 'none';
    }
    if (!this.focusIndicator) {
      this.focusIndicator = makeOffscreenIndicator('focus', t('marker.target'));
      this.game.indicatorLayer().appendChild(this.focusIndicator.element);
    }
  }

  updateEventMarkers() {
    const onMap = this.game.mapInspecting();
    if (this.raiderInvasion) for (const [index, { bot, patrol }] of this.raiderInvasion.units.entries()) {
      // a dragon is marked once it is down out of its portal and on the ground
      const alive = this.game.combatLayer?.isTargetAlive(bot.id) === true && !stillArriving(patrol.pose);
      const name = this.raiderName(this.raiderInvasion, bot.id, bot.car.id);
      let marker = this.rivalMarkers.get(bot.id);
      if (!marker && alive) {
        const pin = newMarker({ element: makeMapLabel('invasion-map-marker', name, name, MISSION_COLORS.bounty), anchor: 'bottom' })
          .setLngLat(bot.position).addTo(this.game.map);
        const tip = makeOffscreenIndicator('focus', name);
        paintMissionIndicator(tip.element, 'bounty');
        this.game.indicatorLayer().appendChild(tip.element);
        marker = { pin, tip };
        this.rivalMarkers.set(bot.id, marker);
      }
      if (!marker) continue;
      const height = onMap ? undefined : patrol.pose.altitude + (bot.car.id === DRAGON_ID ? 150 : bot.car.id === DINO_ID ? 65 : bot.car.id === WORM_ID ? 14 : 6);
      marker.pin.setLngLat(bot.position).setAltitude(height ?? null);
      marker.pin.getElement().style.display = alive ? '' : 'none';
      this.game.setMapPinRange(marker.pin, bot.position, alive, height);
      this.game.updateOffscreenMarker(marker.tip, bot.position, alive, name, height);
    }
    if (this.battle) for (const unit of this.battle.units) {
      const alive = this.game.combatLayer?.isTargetAlive(unit.id) === true;
      const color = unit.team === 'blue' ? 'battle' : 'bounty';
      const name = this.unitNames(this.battle).name(unit.id, unit.carId);
      let marker = this.rivalMarkers.get(unit.id);
      if (!marker && alive) {
        const pin = newMarker({ element: makeMapLabel('battle-map-marker', name, name, MISSION_COLORS[color]), anchor: 'bottom' })
          .setLngLat(unit.position).addTo(this.game.map);
        const tip = makeOffscreenIndicator('focus', name);
        paintMissionIndicator(tip.element, color);
        this.game.indicatorLayer().appendChild(tip.element);
        marker = { pin, tip };
        this.rivalMarkers.set(unit.id, marker);
      }
      if (!marker) continue;
      const height = onMap ? undefined : unit.altitude + 7;
      marker.pin.setLngLat(unit.position).setAltitude(height ?? null);
      marker.pin.getElement().style.display = alive ? '' : 'none';
      this.game.setMapPinRange(marker.pin, unit.position, alive, height);
      this.game.updateOffscreenMarker(marker.tip, unit.position, alive && unit.team === 'red', name, height);
    }
    if (this.invasion && this.invasionMarker) {
      const pose = this.invasion.pose;
      const altitude = this.game.mapInspecting() ? undefined : pose.altitude + 15;
      // (cloaked: no marker, nor the edge arrow, says where it went)
      const active = !this.invasion.wreckTime && !pose.hidden;
      this.invasionMarker.setLngLat(pose.position).setAltitude(altitude ?? null);
      this.invasionMarker.getElement().style.display = active ? '' : 'none';
      this.game.setMapPinRange(this.invasionMarker, pose.position, active, altitude);
      this.game.updateOffscreenMarker(this.invasionTip, pose.position, active, t('invasion.ufo'), altitude);
    }
    this.game.wanted.syncMarkers();
    this.game.jobs.updateFireMarkers();
    this.game.jobs.updateImpoundMarkers();
    this.game.jobs.updateTaxiMarkers();
    this.game.jobs.updateAmbulanceMarkers();
    this.game.jobs.updateBusTourMarkers();
    const roaming = this.game.driving && this.game.mode === 'roam';
    // the car's own job (a bounty, a fire call…) has its edge pointer; every mission kind has its own below
    const focused = roaming ? this.focusGoals(true).find((goal) => goal.role) ?? null : null;
    // One edge pointer per event type, always to its nearest available start.
    const pinsShown = this.showMissionStarts();
    const nearest = pinsShown ? nearestOfEachKind(this.missions, this.game.vehicle.position) : [];
    const heights = pinsShown && !onMap && (this.game.isFighter() || this.game.car?.id === SAUCER_ID)
      ? new Map(this.missions.map(m => [m, this.missionAltitude(m.position)])) : undefined;
    const kinds = this.missionKinds();
    for (const kind of kinds) {
      const mission = nearest.find(m => m.kind === kind);
      let tip = this.missionTypeIndicators.get(kind);
      if (!tip && mission && this.game.eventIndicatorLayer) {
        tip = makeOffscreenIndicator('focus', mission.label);
        paintMissionIndicator(tip.element, kind);
        this.game.indicatorLayer().appendChild(tip.element);
        this.missionTypeIndicators.set(kind, tip);
      }
      const altitude = mission ? heights?.get(mission) : undefined;
      this.game.updateOffscreenMarker(tip ?? null, mission?.position ?? null, pinsShown, mission?.label, altitude);
    }
    for (const [kind, tip] of this.missionTypeIndicators) if (!kinds.includes(kind)) tip.element.style.display = 'none';
    if (!this.focusIndicator && roaming && focused) {
      this.focusIndicator = makeOffscreenIndicator('focus', t('marker.target'));
      this.game.indicatorLayer();
      this.game.indicatorLayer().appendChild(this.focusIndicator.element);
    }
    if (this.focusIndicator && focused) paintMissionIndicator(this.focusIndicator.element, focused.color);
    this.game.updateOffscreenMarker(
      this.focusIndicator,
      focused?.position ?? null,
      Boolean(roaming && focused?.role && focused.position),
      focused?.label,
    );
    const nextRaceGate = this.game.race.progress?.target('player') ?? this.game.race.goal;
    const raceGateLabel = this.game.race.course && this.game.race.progress && this.game.race.progress.passed('player') < this.game.race.course.checkpoints.length
      ? t('race.checkpoint', { n: this.game.race.progress.passed('player') + 1, total: this.game.race.course.checkpoints.length }) : t('marker.finish');
    this.game.updateOffscreenMarker(this.game.race.goalIndicator, nextRaceGate, this.game.driving && this.game.mode === 'race', raceGateLabel);
    const errandPins = this.errandPins();
    for (const pin of errandPins) {
      const tip = this.errandIndicators.get(pin.id);
      if (tip) paintMissionIndicator(tip.element, pin.kind);
      this.game.updateOffscreenMarker(tip ?? null, pin.position, this.game.driving, pin.label);
    }
    for (const [id, tip] of this.errandIndicators) {
      if (!errandPins.some((pin) => pin.id === id)) tip.element.style.display = 'none';
    }
    this.game.pins.syncPointers();
    for (const pin of this.game.pins.list) {
      this.game.updateOffscreenMarker(pin.indicator, pin.position, this.game.driving, t('marker.pin'));
      this.game.setMapPinRange(pin.marker, pin.position, this.game.driving);
    }
    // map pins carry range while in view; edge HUD only when the goal is off-frame
    const pinRange = this.game.driving && !this.game.mapInspecting();
    // shown state follows the live mode every frame: the pins are laid out in the menu
    // (not driving yet) and nothing re-synced them when the drive began — so in view they were gone
    for (const mission of this.missions) {
      const marker = this.missionMarkers.get(mission.id);
      const altitude = heights?.get(mission);
      if (marker && pinsShown) marker.setAltitude(altitude ?? null);
      const el = marker?.getElement();
      if (el) {
        const display = pinsShown ? '' : 'none';
        if (el.style.display !== display) el.style.display = display;
      }
      if (pinsShown) this.game.setMapPinRange(marker, mission.position, pinRange, altitude);
    }
    this.game.setMapPinRange(this.game.race.goalMarker, this.game.race.goal, pinRange && this.game.mode === 'race' && (this.game.race.progress?.passed('player') ?? 0) >= (this.game.race.course?.checkpoints.length ?? 0));
    if (this.game.race.course) for (const [index, marker] of this.game.race.checkpointMarkers) {
      this.game.setMapPinRange(marker, this.game.race.course.checkpoints[index], pinRange && this.game.mode === 'race');
    }
    this.game.setMapPinRange(this.game.wanted.marker, this.game.wanted.pickup ?? this.game.wanted.bounty?.spot ?? null, pinRange && this.game.canHuntBounty());
    const jobRange = pinRange && !this.game.mapInspecting();
    this.game.jobs.jobPins.fire.range(this.game.vehicle.position, jobRange && this.game.canFightFires());
    this.game.jobs.jobPins.impound.range(this.game.vehicle.position, jobRange && this.game.isHauler());
    this.game.jobs.jobPins.taxi.range(this.game.vehicle.position, jobRange && this.game.isTaxi());
    this.game.jobs.jobPins.ambulance.range(this.game.vehicle.position, jobRange && this.game.isAmbulance());
    this.game.jobs.jobPins.bus.range(this.game.vehicle.position, jobRange && this.game.isBus());
    for (const pin of errandPins) {
      this.game.setMapPinRange(this.errandMarkers.get(pin.id), pin.position, pinRange);
    }
  }
}

/** a saucer over the city is rare: one in this many metres of any other put on the map */
const UFO_APART = 10_000;

const TEST_KINDS: readonly MissionKind[] = ['arena', 'race', 'delivery', 'collect', 'invasion', 'ufo', 'future', 'dragon'];

/** How often each kind comes, against the rest: the dragon a twelfth as often (as the board off line). */
const KIND_WEIGHT = (kind: MissionKind) => kind === 'dragon' ? 1 / 12 : 1;

/**
 * The kind of a cell of the board all players share: the same for everyone, from the tile and
 * the cell alone, every kind as often as its weight says. Whatever kinds a vehicle may start,
 * those keep the same proportions among themselves.
 */
export function sharedKind(x: number, y: number, slot: number): MissionKind {
  let h = Math.imul(x, 0x27d4eb2d) ^ Math.imul(y, 0x165667b1) ^ Math.imul(slot + 1, 0x9e3779b1);
  h = Math.imul(h ^ h >>> 15, 0x85ebca6b);
  h = Math.imul(h ^ h >>> 13, 0xc2b2ae35);
  let pick = ((h ^ h >>> 16) >>> 0) / 2 ** 32 * TEST_KINDS.reduce((sum, kind) => sum + KIND_WEIGHT(kind), 0);
  for (const kind of TEST_KINDS) if ((pick -= KIND_WEIGHT(kind)) < 0) return kind;
  return TEST_KINDS[0];
}

/** ?mission=dragon (or another kind): a test puts one on a road near the car and opens it for any fighting vehicle */
function testMissionKind(): MissionKind | null {
  if (typeof location === 'undefined') return null;
  const kind = new URLSearchParams(location.search).get('mission') as MissionKind | null;
  return kind && TEST_KINDS.includes(kind) ? kind : null;
}
