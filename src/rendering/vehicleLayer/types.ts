import type { FirePaneSpec } from '../BurningHouse.ts';
import type { FireIncident } from '../WindowFires.ts';
import type { MapLayer } from '@/world3d/map/ThreeMap';
import type { Car } from '@/config/vehicle.config';
import type { Position } from '@/game/VehicleController';
import type { WallHit } from '@/game/Spider';
import type { WormArch, WormSlam, WormSwipe } from '@/game/mech/Worm';
import type { GroundBox } from '@/game/vehicleContact';
import type { CarAxles } from '@/game/groundSupport';
import type { MechLoadout, RobotVoice } from '@/game/mech/MechSpec';
import type { DinoFootContact } from '@/game/mech/DinoFootContacts';
import type { TrafficShot, WalkerPose } from '@/net/protocol';
import type { WorldEffect } from '@/net/worldDamage';
import type { SharedHole, TrackHole, TrainAction } from '@/game/Trains';
import type { CityPose, CityThreat, WebSource } from '@/game/traffic/CityPatrol';

import type { UfoPose } from '@/game/events/Invasion';
import type { BattleTeam, BattleWeapon } from '@/game/events/Battle';

export type FighterPose = { altitude: number; pitch: number; roll: number };

export type TargetVehicle = {
  /** Road support selected by the driver on a multi-level interchange. */
  roadAltitude?: number;
  id: string;
  driver: string;
  car: Car;
  position: Position;
  heading: number;
  ufo?: UfoPose;
  fighter?: FighterPose;
  speed?: number;
  boost?: number;
  /** standing parked, nobody in it: lamps and searchlight off, guns at rest */
  parked?: boolean;
  /** Traffic currently hostile to the player. Battle teams and UFOs are handled separately. */
  hostile?: boolean;
  sharedHp?: number;
  sharedShield?: boolean;
  sharedShot?: TrafficShot;
  city?: CityPose;
  battle?: { team: BattleTeam; altitude: number; aim: { position: Position; altitude: number } | null };
  mechLoadout?: MechLoadout;
  /** mission prop already lying as a wreck (ambulance crash, etc.) */
  propWreck?: { overturned?: boolean; burning?: boolean };
  /** shot rock or flip, radians about the car's long axis */
  lean?: number;
};
/** Another player's car (multiplayer): drawn only, never shot or hit here. Altitude in meters as drawn. */
export type RemoteCar = { id: string; car: Car; position: Position; heading: number; altitude: number; pitch: number; roll: number; hp?: number; speed?: number; walker?: WalkerPose };
/** `arriving`: still coming in (a dragon out of its portal, or a visitor inside its shield) */
export type TargetHealth = { id: string; driver: string; color: string; hp: number; maxHp: number; car: Car; position: Position; altitude?: number; team?: BattleTeam;
  arriving?: boolean };
/** Road loot (coins / bank bundles). Showroom pickups add `ball` and `box`. */
export type LootKind = 'coin' | 'cash';
export type PickupKind = LootKind | 'ball' | 'box';
/** `drop`: a coin thrown out of a wreck — it flies from `from` to `position` from time `at`, bouncing */
export type PickupVisual = { id: string; position: Position; color: string; kind?: PickupKind; drop?: { from: Position; at: number; up?: number } };

/** how long a coin from a wreck bounces and rolls before it lies still (ms) */
export const DROP_MS = 1300;

/** `altitude` / `wall` from map.pickScreen — without them guns aim at the ground plane and hit façades low */
/** The worm we ride, for its model: underground or not (and `seq`, a count of its dives and surfacings), up on its tail (0…1), its speed; `emerge`: under, whether it can come up where it is. */
export type WormMotion = { under: boolean; seq: number; /** counts the times its other end took the lead */ flipSeq: number; rear: number; speed: number;
  /** half way up out of the ground (0…1), and a count of the times it came up so (a roar each) */
  peek: number; peekSeq: number;
  /** arching over from half way up into the ground ahead, and a count of those done; slamming a bite down from up on its tail, and a count of those */
  arch: WormArch | null; archSeq: number; slam: WormSlam | null; slamSeq: number;
  /** snapping round into a C flat on the ground, and a count of those */
  swipe: WormSwipe | null; swipeSeq: number;
  /** whether it can crawl out here, and how far ahead of its head (m) */
  emerge: { ok: boolean; ahead: number } | null };
export type AimPoint = { ground: Position; screen: [number, number]; altitude?: number; wall?: boolean; air?: boolean; aircraftId?: string; coin?: { point: Position; altitude: number } };
export type VehicleShotKind = 'gun' | 'cannon' | 'heavyCannon' | 'water' | 'rocket' | 'impact' | 'splash' | 'launch' | 'jetLaunch' | 'bolt' | 'laser' | 'tankLaser' | 'laserEyes' | 'roar' | 'dragonRoar' | 'dragonSpiralRoar' | 'dragonRearRoar' | 'dragonTailRoar' | 'fireballBlast' | 'dragonDeathBlast' | 'dragonRearVolley' | 'wormRoar' | 'fireball' | 'mine' | 'bite' | 'tail';

export type MissionBeaconSpec = {
  id: string;
  position: Position;
  altitude?: number;
  kind?: 'arena' | 'race' | 'bounty' | 'fire' | 'impound' | 'taxi' | 'bus' | 'ambulance';
  colors?: { pole: string; glow: string; orb: string };
};

/** Something standing or lying round us that nobody drives into us by the rules of traffic: a wreck, a live beast, a car or a giant of another player. */
export type GroundObstacle = { id: string; car: Car; position: Position; heading: number; speed: number; altitude: number; boxes: readonly GroundBox[];
  /** dead: a light one is shoved along (pushWreck) */
  wreck: boolean;
  /** another player's traffic: they own it, we only tell them of the knock */
  shared: boolean };

export type VehicleSceneLayer = MapLayer & {
  readonly playerAxles?: CarAxles;
  /** host-drawn mode: the host renders `scene` placed by `placement` (local → mercator) */
  scene: import('three').Scene;
  placement: import('three').Matrix4;
  fuse: () => void;
  /** Resolves once every vehicle is in: `near` (the first `needed` of them, the selected car and the garage, first), then the traffic's middle and far models. */
  warmCars: (near: readonly Car[], far: readonly Car[], needed?: number) => Promise<void>;
  /** 0…1: how much of what warmCars prepares is ready. */
  warmShare: () => number;
  /** headlamp glow, 0 off … 1 full (night) */
  setHeadlights: (night: number, player?: number) => void;
  /** Visual LOD and effect density. Traffic, hits and destruction stay the same. */
  setGraphicsLook?: (carLodScale: number, particleScale: number, debrisScale: number, blast?: 0 | 1 | 2) => void;
  setAim: (aim: AimPoint | null) => void;
  playerFireIncidents: () => FireIncident[];
  sprayFire: (from: Position, incident: FireIncident, now: number) => boolean;
  walkerAim: (from: Position, altitude: number, direction: { e: number; n: number; u: number }, max: number) => number | null;
  coinAim: (from: Position, altitude: number, direction: { e: number; n: number; u: number }, max: number) => number | null;
  /** what the cursor points at as the camera sees it: the first wall on its ray, else the ground */
  aimTarget: () => { position: Position; altitude: number; wall: boolean } | null;
  setFiring: (firing: boolean) => void;
  /** the jet's loop or reversal: no guns, no rockets till it is through */
  setHoldFire: (on: boolean) => void;
  flameIntensity: () => number;
  waterSpraying: (now: number) => boolean;
  flameSources: (now: number) => { position: Position; strength: number }[];
  dinoPrimaryDown: () => void;
  dinoPrimaryUp: () => void;
  flashPlayer: (duration: number) => void;
  /** the mech's shield: a blue bubble round us while on */
  setShield: (on: boolean) => void;
  /** a hit taken on the shield: it flares white */
  shieldHit: () => void;
  /** a hunting target fires at our car: muzzle flash, a tracer, and sparks on us or beside us */
  enemyShot: (fromId: string, hit: boolean, secondHit?: boolean) => boolean;
  /** Launch one hostile rocket toward the predicted point. */
  enemyRocket: (fromId: string, position: Position, altitude: number, salvo?: boolean) => boolean;
  onEnemyRocketHit: (damage: number) => void;
  /** our engine is on fire (a disabled car): smoke and sparks from the hood, call every frame */
  burnPlayer: () => void;
  setCar: (next: Car) => void;
  /** the mech: a salvo from the shoulder pods at the cursor; false while reloading or out of the mech */
  fireRockets: (all?: boolean) => boolean;
  /** the rocket lock box on screen (CSS px), red once `locked`; `seq` counts the locks made (a beep each) */
  rocketLock: () => { x: number; y: number; size: number; locked: boolean; seq: number } | null;
  /** Tab: cycle visible targets in reach, including neutrals. */
  cycleRocketLock: () => void;
  /** the lizard: RMB lays a mine (up to ten), double RMB sets them all off */
  layMine: () => boolean;
  /** The dragon whips its tail to `side` (1 right, -1 left); false while a strike is still going. */
  /** RMB: a tail strike to `side` (on the ground) or down under it (`under`, in the air) */
  dragonTail: (side: number, under?: boolean) => boolean;
  /** the worm went into the ground (false) or came up out of it (true) */
  wormHole: (out: boolean) => void;
  /** double RMB: up on the hind legs, roaring and burning */
  dragonRear: () => boolean;
  /** RMB held with the spiral picked: a whole turn on the spot, all three heads spitting fireballs round it */
  dragonSpiral: () => boolean;
  /** how much the dragon's rear-up shakes the ground now (0…1) */
  dragonShake: () => number;
  detonateMines: () => void;
  dinoSecondaryDown: () => void;
  /** RMB held in the battle tank: its roof machine gun fires while on */
  setRoofGun: (on: boolean) => void;
  dinoSecondaryUp: (cancel?: boolean) => void;
  dinoRoarShake: () => number;
  fireLightning: () => boolean;
  battleShot: (id: string, position: Position, altitude: number, kind: BattleWeapon, hit: boolean) => void;
  recentBattleShot: (id: string) => TrafficShot | undefined;
  /** a rocket went off here */
  onBlast: (point: Position, altitude: number, radius: number) => void;
  onTrainImpact: (point: Position, altitude: number, radius: number, action: TrainAction) => boolean;
  onTrackHoles?: (holes: TrackHole[]) => void;
  setSharedCraters: (holes: SharedHole[] | null) => void;
  /** derailed train cars on fire now (by id; one missing from the list goes out) */
  setTrainFires: (fires: { id: string; position: Position; altitude: number; heading: number; strength: number; length: number }[]) => void;
  /** roof heights (m) where a building carries what stands on it, for the mech's feet */
  setRoofs: (roofAt: (point: Position, ceiling?: number, radius?: number) => number | null,
    wallAt?: (from: Position, to: Position, altitude: number, pose: number) => WallHit | null) => void;
  /** the mech came down off its jets (0…1): its knees give */
  mechLanded: (strength: number) => void;
  /** the mech's parts (an upgrade); undefined: the stock ones */
  setMechLoadout: (loadout: Partial<import('@/game/mech/MechSpec').MechLoadout> | undefined) => void;
  /** a mech's foot came down (for the thud) */
  /** a foot coming down, 0…1; `kick`: a heavy stamp near us, how hard it jolts the view 0…1 (else a step's nudge) */
  onStomp: (strength: number, kick?: number, wet?: boolean) => void;
  /** The dragon's forefeet touch down after rearing. Omit the position for the player. */
  onDragonTouchdown: (at?: Position) => void;
  /** a lizard's foot set down (on a wall; `wet`: slapping the water as it swims) */
  onLizardStep: (onWall: boolean, wet?: boolean) => void;
  /** our police lights on (flashing) or off */
  setBeacons: (on: boolean) => void;
  strikeUfo: (position: Position, bottom: number, top: number, radius: number) => void;
  strikeLightning: (position: Position, altitude: number, player?: boolean) => boolean;
  shock: (id: string) => void;
  isShocked: (id: string, now: number) => boolean;
  immobilized: (id: string, now: number) => boolean;
  tractorTargets: (point: Position, reach: number) => (Pick<TargetVehicle, 'id' | 'position' | 'car' | 'heading'> & { altitude: number })[];
  abductTarget: (id: string) => void;
  ufoCityTarget: (near: Position) => { position: Position; altitude: number } | null;
  setTargets: (vehicles: TargetVehicle[]) => void;
  /** targets beside the missions' (shared traffic, test cars): by id, never counted for a mission */
  setExtraTargets: (vehicles: TargetVehicle[]) => void;
  /**
   * Park a mission prop already as a wreck (no tumble/explosion).
   * `overturned` tips it on the side/roof; `burning` leaves hood fire for a bit.
   */
  plantPropWreck: (id: string, opts?: { overturned?: boolean; burning?: boolean }) => void;
  /** a target's health as its owner says (shared traffic); 0 blows it up */
  setTargetHp: (id: string, hp: number, reward?: boolean) => void;
  targetHp: (id: string) => number | null;
  targetShield: (id: string) => boolean;
  /** the extra targets still standing, for the HUD's health meters */
  extraHealth: () => (TargetHealth & { city?: boolean })[];
  /** our bullet hit a target */
  onTargetHit: (id: string, damage: number, lightning?: boolean) => void;
  /**
   * A shot shoved a car. `push` is the shot's direction, `hit` the impact minus the car's centre
   * (m east, north). The car yaws to the side of centre that was hit and is not rolled over.
   */
  onCarShove: (id: string, push: { e: number; n: number }, hit: { e: number; n: number }, kind: 'shell' | 'rocket' | 'laser' | 'gun' | 'water') => void;
  /** Player fire only. True for a building or road vehicle hit. */
  onPlayerShot: (propertyHit: boolean) => void;
  /** any target blew up (shot, rammed, or reported by its owner) */
  onTargetDestroyed: (id: string, position: Position, reward?: boolean, dragonRoarSeconds?: number) => void;
  /** our bullet hit a vintage train here */
  onTrainCoin: (point: Position, altitude: number) => void;
  /** Family Sedan: collect road coins along this shot (muzzle → impact) */
  onShotCoins: (from: Position, fromAlt: number, to: Position, toAlt: number) => void;
  /** other players, every frame; cars come and go with the list */
  setRemotes: (cars: RemoteCar[]) => void;
  /** true when the hit counts (no damage, e.g. on a player busy on a mission: no red flash) */
  onRemoteHit: (id: string, lightning?: boolean) => boolean;
  /** A player blast. The dragon returns its wreck and roar duration and explodes later in the animation. */
  explodePlayer: (size?: number, source?: Position) => { id: string; roarSeconds: number } | undefined;
  /** our jet shot down and falling: a trail of black smoke and fire off its tail (false: stop it) */
  smokePlayer: (on: boolean) => void;
  /** our jet went into the ground, a roof or a wall (`wall`: its outward normal, east and north) at `speed` m/s: it bursts into pieces of metal and is gone till restorePlayer */
  shatterPlayer: (speed: number, wall?: [number, number]) => void;
  /** whole again (placed somewhere after the wreck): the model back, the trail off; the pieces lie on */
  restorePlayer: () => void;
  /** fell in the river: big splash at the car (`scale` for how big it is; none if not `splash`),
   * then no shadow and bubbles for `ms` while it sinks */
  plungeSplash: (ms: number, scale: number, splash?: boolean, level?: number) => void;
  /** a ring running out over the water round the car: the water's `level` and the body's `width` (m) */
  waterRing: (level: number, width: number) => void;
  updateTargets: (vehicles: TargetVehicle[]) => void;
  flashTarget: (id: string, duration: number) => void;
  damageTarget: (id: string, amount: number, reward?: boolean, source?: Position) => boolean;
  aliveTargetCount: () => number;
  isTargetAlive: (id: string) => boolean;
  /** True while the final animation still needs render frames before the result. */
  playingDeath: (id: string) => boolean;
  tankRunOver: (position: Position, heading: number, speed: number, altitude: number) => boolean;
  dinoRunOver: (feet: DinoFootContact[], now: number, player?: boolean) => void;
  /** wrecks, beasts and other players' vehicles within `reach` m of us, but those `known` to the contacts already */
  obstaclesNear: (position: Position, reach: number, known: (id: string) => boolean) => GroundObstacle[];
  /** a wreck shoved to a new spot */
  pushWreck: (id: string, position: Position) => void;
  tankWreckSupport: (position: Position, altitude: number) => number | null;
  lizardCarSupport: (position: Position, altitude: number) => number | null;
  targetHealth: () => TargetHealth[];
  cityCivilianTargets: () => CityThreat[];
  setPickups: (pickups: PickupVisual[]) => void;
  /** move a pickup already shown (the hauler's cable reels it in) */
  movePickup: (id: string, position: Position) => void;
  /** a pickup just taken: it hops up, spins and falls, then is gone */
  popPickup: (id: string) => void;
  /** each shot of our guns (for its sound); `gunMass`: the firing gun's mass; for 'splash', the size of the blast it would have made on land */
  onShot: (kind: VehicleShotKind, at?: Position, gunMass?: number) => void;
  onRobotContact: (voice: RobotVoice, at: Position) => void;
  onDragonArrival: (at: Position) => void;
  onDragonFarewell: (at: Position) => void;
  onDragonAttack: (at?: Position) => void;
  onWorldEffect: (effect: WorldEffect) => void;
  showRemoteEffect: (effect: WorldEffect) => void;
  setMissionBeacons: (beacons: MissionBeaconSpec[]) => void;
  setRaceFinish: (goal: Position | null) => void;
  /** fire call: ignite these existing-façade panes; null clears */
  setFireHouse: (site: { panes: FirePaneSpec[]; available?: number } | null) => void;
  /** skin swap: move fire onto a new window grid, keeping burn coverage */
  remeshFireHouse: (candidates: FirePaneSpec[], seed: number) => void;
  /** panes still burning (null if no house) */
  fireWindowsLeft: () => number | null;
  /** panes that were lit when the call started / last remeshed (null if no house) */
  fireWindowsTotal: () => number | null;
  /** called when a burning pane is put out for the first time */
  onFireWindowOut: (left: number) => void;
  /** the hauler: a car of ours held at this pose (`up`: m above our car), drawn there and not on its own ground */
  /** our own vehicle drawn this frame (false: the saucer's cloak has it out of sight), and the cloak's interference over it (0…1) */
  setPlayerShown: (shown: boolean, glitch?: number) => void;
  setCarried: (pose: { id: string; position: Position; heading: number; up: number; pitch?: number; roll?: number; struggle?: number; retort?: import('../../game/TractorBeam.ts').DragonRetort } | null) => void;
  /** the car the hauler or the saucer's beam holds now, as setCarried put it (null: none) */
  carriedPose: () => { id: string; position: Position; up: number } | null;
  /** Relative height, or world altitude for a moving train. Slack is spare cable in metres. */
  setCable: (to: { position: Position; wave?: number; slack?: number } & ({ up: number } | { altitude: number }) | null) => void;
  setPlayerWeb: (source: (WebSource & { until: number }) | null) => void;
  /** the J ramp: low edge at `position`, rising along `heading`; null takes it away */
  setRamp: (ramp: { position: Position; heading: number; ground: number; tilt: number; length: number; height: number; width: number } | null) => void;
};
