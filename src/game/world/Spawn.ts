import { roadStart } from '../roadStart.ts';
import { BuildingCollisions } from '../BuildingCollisions.ts';
import { METERS_PER_DEGREE, offsetPosition, type Position } from '../VehicleController.ts';
import { FIGHTER_ID } from '../Fighter.ts';
import { metersBetween } from '../meters.ts';
import { MECH_ID } from '../mech/MechSpec.ts';
import { makePlayerMarker, type MapMarker } from '../hud/mapPins.ts';
import type { GameEngine } from '../GameEngine.ts';
import type { PlayerCarry } from '../offers.ts';

// Allow room for the taller walker's head (8.4 m) and the bridge slab overhead.
const MECH_CLEARANCE = 9.5;

/** The jet's wings pass over guards and cars: the height (m) its taxiing looks for walls at. */
const WING_HEIGHT = 1.4;
/** The jet's empty rectangle (m): the outer lanes' middles off its axis (its wingtips are 6.5 out),
 * and its ends from the jet's middle, its nose 8 ahead and its tail some 7.5 behind. */
const JET_HALF = 6, JET_BEHIND = 12, JET_AHEAD = 20;
/** Free ground ahead it gets where there is any, to gather speed. */
const JET_RUN = 70;
/** ... and how far round the chosen place (m) it looks for a street its wings fit in. */
const JET_REACH = 400;

/** Resolve the road level once at spawn. During play the wheels use their current height. */
export function spawnRoadHeight({ map, car }: Pick<GameEngine, 'map' | 'car'>, at: Position, hint?: number) {
  const mech = car?.id === MECH_ID;
  // Old saves and new pins only have coordinates. A mech can intersect a whole
  // bridge when placed on the road underneath it.
  if (mech && hint == null) return map.groundAt(at, 'top');
  const floor = map.groundAt(at, hint ?? null);
  if (!mech || floor == null) return floor;
  // A saved underpass is fine if the walker fits. The player may have changed
  // vehicles in the menu since the save was made.
  // Query halfway up the clearance interval. A deck inside it is closer to the
  // midpoint than either the floor or any higher, non-obstructing deck.
  const overhead = map.groundAt(at, floor + MECH_CLEARANCE / 2);
  return overhead != null && overhead > floor && overhead - floor < MECH_CLEARANCE ? map.groundAt(at, 'top') : floor;
}

/**
 * Where a saved spot stands: on the roof, pyramid or statue it was left on, else on its road level. Null
 * while the ground there is not loaded.
 */
export function spawnHeight(game: Pick<GameEngine, 'map' | 'car'>, at: Position, saved?: { roadAltitude?: number; roofAltitude?: number } | null) {
  const floor = spawnRoadHeight(game, at, saved?.roadAltitude);
  if (floor == null || saved?.roofAltitude == null) return floor;
  const solids = new BuildingCollisions();
  solids.update(at, game.map.world.buildingsNear(at, 5, game.map.exaggeration));
  const roof = solids.standAt(at, saved.roofAltitude);
  // on steps the body rests on the higher ones around it, a little over the one under its middle
  return roof == null ? floor : Math.max(floor, roof, Math.min(saved.roofAltitude, roof + 1));
}

/** What this part reads and drives in the game. */
export type SpawnGame = Pick<GameEngine, 'accumulator' | 'altitude' | 'bearing' | 'cachedRoads' | 'cachedWater' | 'camera' | 'car' | 'collisionDirty' | 'collisionTime' | 'collisions' | 'driving' | 'map' | 'mapLoaded' | 'mapShown' | 'renderVehicle' | 'setTargetVehicles' | 'settings' | 'vehicle' | 'water'>;

/**
 * Where the car starts: the player's own spot (clicked on the menu map) or a free road near the
 * city's start, clear of houses, water and other cars; and a free road nearby when we need one.
 */
export class Spawn {
  constructor(private game: SpawnGame) {}

  spawnResolved = false;

  spawnWaits = 0;

  spawnMarker: MapMarker | null = null;

  defaultSpawn: { position: [number, number]; heading: number } | null = null;

  customSpawn: NonNullable<PlayerCarry['at']> | null = null;

  onSpawnSet: (position: [number, number] | null) => void = () => {};

  setSpawnFromClick(lngLat: { lng: number; lat: number }) {
    if (!this.game.mapLoaded) return;
    const origin: [number, number] = [lngLat.lng, lngLat.lat];
    const start = this.findFreeRoad(origin, 140)
      ?? roadStart(this.game.map, origin, () => false, 140);
    const position: [number, number] = start ? [...start.position] : origin;
    const heading = start ? start.heading : this.game.vehicle.heading;
    this.customSpawn = { position, heading };
    this.game.vehicle.position = [...position];
    this.game.vehicle.heading = heading;
    this.game.bearing = heading * 180 / Math.PI;
    this.game.renderVehicle.reset(this.game.vehicle);
    this.game.setTargetVehicles(position, heading);
    this.game.collisionDirty = true;
    if (this.game.settings.terrain) {
      const ground = spawnRoadHeight(this.game, position);
      if (ground != null) this.game.altitude = ground;
    }
    this.placeSpawnMarker(position);
    this.onSpawnSet(position);
  }

  /** A free spot on a loaded road near us, for when no fitting place is loaded: no wait. */
  nearbyRoadSpot(): Position | null {
    return this.findFreeRoad(this.game.vehicle.position, 800)?.position ?? null;
  }

  placeSpawnMarker(position: [number, number] | null) {
    if (!position) {
      this.spawnMarker?.remove();
      this.spawnMarker = null;
      return;
    }
    if (!this.spawnMarker) {
      this.spawnMarker = makePlayerMarker(true)
        .setLngLat(position)
        .addTo(this.game.map);
    } else {
      this.spawnMarker.setLngLat(position);
    }
    const element = this.spawnMarker.getElement();
    if (element) element.style.display = this.game.driving ? 'none' : '';
  }

  clearCustomSpawn() {
    this.customSpawn = null;
    if (this.defaultSpawn) {
      this.game.vehicle.position = [...this.defaultSpawn.position];
      this.game.vehicle.heading = this.defaultSpawn.heading;
      this.game.bearing = this.defaultSpawn.heading * 180 / Math.PI;
      this.game.renderVehicle.reset(this.game.vehicle);
      this.game.accumulator = 0;
      this.game.collisionDirty = true;
      this.game.collisionTime = 0;
      this.placeSpawnMarker(this.defaultSpawn.position);
      this.game.setTargetVehicles(this.defaultSpawn.position, this.defaultSpawn.heading);
      if (this.game.mapShown && !this.game.driving) this.game.camera.showIntroMap();
    } else {
      this.placeSpawnMarker(this.game.vehicle.position);
    }
    this.onSpawnSet(null);
  }

  getSpawnPosition(): [number, number] {
    return this.customSpawn ? [this.customSpawn.position[0], this.customSpawn.position[1]] : [this.game.vehicle.position[0], this.game.vehicle.position[1]];
  }

  getSpawnHeading(): number {
    return this.customSpawn ? this.customSpawn.heading : this.game.vehicle.heading;
  }

  /** True when a car pose sits in a building or in water. */
  spawnSpotTaken(position: Position, heading: number) {
    return this.game.collisions.blocked(position, position, heading)
      || this.game.water.resolve(position, position, heading, 1, false).stopped;
  }

  /**
   * The jet's whole rectangle is empty here: the full span of its wings wide, and longer than it at
   * both ends, `ahead` metres from its middle. `props`: no trees, lamps or poles in it either.
   * `height`: what it stands on there, when that is not the street (a roof).
   */
  jetFits(position: Position, heading: number, ahead = JET_AHEAD, props = false, height?: number | null) {
    const { collisions, map } = this.game;
    const level = (height ?? spawnRoadHeight(this.game, position) ?? this.game.altitude) + WING_HEIGHT;
    const sin = Math.sin(heading), cos = Math.cos(heading);
    const at = (along: number, side: number) => offsetPosition(position, sin * along + cos * side, cos * along - sin * side);
    // car-wide lanes side by side, each from behind the tail to past the nose
    const lanes: [Position, Position][] = [];
    for (let side = -JET_HALF; side <= JET_HALF; side += 2) lanes.push([at(-JET_BEHIND, side), at(ahead, side)]);
    // a ray along a lane costs a fraction of sweeping it every 30 cm, and finds most of the walls
    for (const [from, to] of lanes) {
      if (map.raycastBuildings(from, level, to, level) || collisions.blocked(from, from, heading, 1, level)) return false;
    }
    for (const [from, to] of lanes) {
      if (collisions.blocked(from, to, heading, 1, level)) return false;
      // what stops it as it taxis: porches and railings, which are no walls to a car
      if (map.world.raycastGlass(from, level, to, level, map.exaggeration)) return false;
      if (props && map.world.raycastProps(from, level, to, level, map.exaggeration, 1.2)) return false;
    }
    return true;
  }

  /** Which way along the road the jet fits, or null. */
  private jetHeading(position: Position, heading: number, ahead: number, props: boolean) {
    return [heading, heading + Math.PI].find(way => this.jetFits(position, way, ahead, props)) ?? null;
  }

  /**
   * The jet may have come into a place picked for a car (changed in the menu, a save, a swap in the
   * street): with a wing in a wall it could not taxi out. Move it to the nearest street it fits in.
   * `height`: what it stands on now; on an open roof it stays.
   */
  settleJet(height?: number | null) {
    const { vehicle, car } = this.game;
    if (car?.id !== FIGHTER_ID || !this.game.mapLoaded) return false;
    this.loadSpawnCollisions(vehicle.position, 120);
    if (this.jetFits(vehicle.position, vehicle.heading, undefined, undefined, height)) return false;
    const start = this.findFreeRoad(vehicle.position, JET_REACH);
    if (!start || !this.jetFits(start.position, start.heading)) return false;
    vehicle.position = [...start.position];
    vehicle.heading = start.heading;
    this.game.bearing = start.heading * 180 / Math.PI;
    this.game.renderVehicle.reset(vehicle);
    this.game.accumulator = 0;
    this.game.collisionDirty = true;
    return true;
  }

  loadSpawnCollisions(at: Position, radius: number) {
    this.game.collisions.update(at, this.game.map.world.buildingsNear(at, radius, this.game.map.exaggeration));
    this.game.water.collect(at, this.game.cachedWater, this.game.cachedRoads);
  }

  /**
   * Nearest drivable road that is clear of buildings and water.
   * Re-checks with solids centered on the candidate so a far road isn't
   * accepted just because the origin radius missed its walls.
   */
  findFreeRoad(origin: Position, maxDistance = 350) {
    if (this.game.car?.id === FIGHTER_ID) {
      // an empty rectangle with a run ahead, an empty one, then one with only lamps and trees in it
      for (const [ahead, props] of [[JET_RUN, true], [JET_AHEAD, true], [JET_AHEAD, false]] as const) {
        const start = this.freeRoad(origin, Math.max(maxDistance, JET_REACH), { ahead, props });
        if (start) return start;
      }
    }
    return this.freeRoad(origin, maxDistance);
  }

  /** `room`: the place must hold the jet's empty rectangle. */
  private freeRoad(origin: Position, maxDistance: number, room?: { ahead: number; props: boolean }) {
    if (!this.game.mapLoaded) return null;
    const reach = maxDistance + 40 + (room?.ahead ?? 0);
    const jet = (at: Position, heading: number) => room ? this.jetHeading(at, heading, room.ahead, room.props) : heading;
    this.loadSpawnCollisions(origin, reach);
    const denied: Position[] = [];
    const blocked = (position: Position, heading: number) => {
      if (denied.some((spot) => metersBetween(spot, position) < 5)) return true;
      return this.spawnSpotTaken(position, heading) || jet(position, heading) == null;
    };
    for (let attempt = 0; attempt < 10; attempt++) {
      const start = roadStart(this.game.map, origin, blocked, maxDistance, room && 8);
      if (!start) return null;
      this.loadSpawnCollisions(start.position, 120);
      const heading = jet(start.position, start.heading);
      if (heading != null && !this.spawnSpotTaken(start.position, start.heading)) return { ...start, heading };
      denied.push(start.position);
      this.loadSpawnCollisions(origin, reach);
    }
    return null;
  }

  /**
   * The nearest dry ground, no road needed: rings out from `origin` every 15 m (a canyon floor, a
   * wide river with no road near). Clear of houses and water; null if all is wet that far.
   */
  dryLand(origin: Position, maxDistance = 800): { position: Position; heading: number } | null {
    if (!this.game.mapLoaded) return null;
    this.loadSpawnCollisions(origin, maxDistance + 40);
    const cos = Math.max(0.05, Math.cos(origin[1] * Math.PI / 180));
    for (let r = 0; r <= maxDistance; r += 15) {
      const count = r ? Math.max(8, Math.round(r * Math.PI * 2 / 15)) : 1;
      for (let k = 0; k < count; k++) {
        const a = k / count * Math.PI * 2;
        const position: Position = [origin[0] + Math.sin(a) * r / (METERS_PER_DEGREE * cos), origin[1] + Math.cos(a) * r / METERS_PER_DEGREE];
        // facing away from where we came (out of the water)
        for (const heading of [a, a + Math.PI / 2, a - Math.PI / 2]) {
          if (!this.spawnSpotTaken(position, heading)) return { position, heading };
        }
      }
    }
    return null;
  }

  placeDefaultOnRoad(start: { position: Position; heading: number }, retarget: boolean) {
    this.defaultSpawn = { position: [...start.position], heading: start.heading };
    this.game.vehicle.position = [...start.position];
    this.game.vehicle.heading = start.heading;
    this.game.bearing = start.heading * 180 / Math.PI;
    this.spawnResolved = true;
    if (retarget) this.game.setTargetVehicles(start.position, start.heading);
    this.game.renderVehicle.reset(this.game.vehicle);
    this.game.accumulator = 0;
    this.placeSpawnMarker(start.position);
    this.game.collisionDirty = true;
  }

  resolveSpawn() {
    if (this.spawnResolved) return;
    if (this.customSpawn) {
      if (!this.defaultSpawn) {
        this.defaultSpawn = { position: [...this.game.vehicle.position], heading: this.game.vehicle.heading };
      }
      this.game.vehicle.position = [...this.customSpawn.position];
      this.game.vehicle.heading = this.customSpawn.heading;
      this.game.bearing = this.customSpawn.heading * 180 / Math.PI;
      this.spawnResolved = true;
      this.game.setTargetVehicles(this.customSpawn.position, this.customSpawn.heading);
      this.game.renderVehicle.reset(this.game.vehicle);
      this.game.accumulator = 0;
      this.placeSpawnMarker(this.customSpawn.position);
      return;
    }
    const reach = this.spawnWaits > 8 ? 600 : this.spawnWaits > 4 ? 450 : 350;
    const start = this.findFreeRoad(this.game.vehicle.position, reach);
    if (start) {
      this.placeDefaultOnRoad(start, true);
      return;
    }
    this.spawnWaits++;
    // Keep waiting for roads/buildings — do not drop the car onto a plaza or rooftop.
    if (this.spawnWaits > 24) {
      // no road that near (a canyon, a river): any road farther, else dry ground — never in the water
      const anyRoad = this.findFreeRoad(this.game.vehicle.position, 800) ?? this.dryLand(this.game.vehicle.position)
        ?? roadStart(this.game.map, this.game.vehicle.position, () => false, 800);
      if (anyRoad) this.placeDefaultOnRoad(anyRoad, true);
    }
  }

  /** If more buildings landed on the default pin, nudge it onto a clear road. */
  ensureDefaultSpawnClear() {
    if (!this.spawnResolved || this.customSpawn || this.game.driving || this.game.mapShown || !this.defaultSpawn) return;
    this.loadSpawnCollisions(this.defaultSpawn.position, 120);
    if (!this.spawnSpotTaken(this.defaultSpawn.position, this.defaultSpawn.heading)) return;
    const start = this.findFreeRoad(this.defaultSpawn.position, 140)
      ?? this.findFreeRoad(this.game.vehicle.position, 450);
    if (start) this.placeDefaultOnRoad(start, false);
  }
}
