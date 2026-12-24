import { roadStart } from '../roadStart.ts';
import { spawnHeight } from './Spawn.ts';
import { type MapFeature } from '../WaterCollisionController.ts';
import { cameraConfig, zoomForDistance } from '@/config/camera.config';
import { distanceToTile } from '@/world3d/tiles/tilePlan';
import { mercatorX, mercatorY } from '@/world3d/mercator';
import { t } from '@/i18n';
import { METERS_PER_DEGREE } from '../tuning.ts';
import type { GameEngine } from '../GameEngine.ts';
import type { RoadSource } from '../TrafficBots.ts';
import { StartupClock, startupAssetsReady, startupAssetsShare, startupSamplesReady, VEHICLES_WAIT_MS } from '@/rendering/startupAssets';
import { bootProgress, type BootStage } from './bootProgress.ts';

/** tiles this close to the car feed gameplay (the world's feature radius, plus slack) */
const NEAR_TILE_METERS = 2600;

/** Keep the resident layer by reference, in the same order as cachedRoads. */
type RoadTile = RoadSource & { roads: MapFeature[] };

/** What this part reads and drives in the game. */
export type WorldFeedGame = Pick<GameEngine, 'altitude' | 'arriving' | 'bootAt' | 'bootChaseWarmed' | 'cachedLanduse' | 'cachedRoads' | 'cachedWater' | 'camera' | 'car' | 'collectWorldSteps' | 'collisionDirty' | 'collisionTime' | 'distance' | 'driving' | 'featureReadFailures' | 'focusTime' | 'ground' | 'groundHits' | 'map' | 'mapLoaded' | 'mapShown' | 'onLoadProgress' | 'onTerrainStalled' | 'overview' | 'places' | 'preloadStartupModels' | 'rails' | 'ready' | 'say' | 'setTargetVehicles' | 'settings' | 'spawn' | 'syncedAt' | 'tilesIngested' | 'trafficNetwork' | 'vehicle' | 'water'>;

/**
 * The world coming in: new tiles' roads, water, buildings and places taken into the game a
 * little each frame, the first settle before the drive, and the streaming burst at boot.
 */
export class WorldFeed {
  constructor(private game: WorldFeedGame) {}

  settleFrames = 0;
  readonly bootClock = new StartupClock();
  /** Queue the selected car and background previews once. */
  startupModelsAsked = false;

  worldWork: Generator<null, void> | null = null;

  /** tiles whose roads/water/poi are already in the gameplay caches / traffic graph */
  ingestedTiles = new Map<string, RoadTile>();

  /** near-car tiles that arrived since the last ingest pass */
  pendingIngest = new Set<string>();

  /** keep isotropic/fast uploads until this time (ms), then endStreamBurst */
  bootBurstUntil = 0;

  /** loading bar: never moves backward */
  private shownProgress = 0;
  /** hidden full draws under the loader: chase pose, then the overhead map */
  private chaseDrawn = false;
  private turns = 0;
  private mapDrawn = false;
  private assetWaitAt?: number;
  private gpuDrainAt?: number;

  tickStreamBurst(now = performance.now()) {
    if (!this.bootBurstUntil || now < this.bootBurstUntil) return;
    this.bootBurstUntil = 0;
    this.game.map.endStreamBurst();
  }

  /** Tell the loading bar which stage this frame is waiting on. */
  private note(stage: BootStage, fraction = 0) {
    const next = bootProgress(stage, fraction);
    if (next <= this.shownProgress) return;
    this.shownProgress = next;
    this.game.onLoadProgress(next);
  }

  private streetShare() {
    return this.game.map.startupShare(this.game.vehicle.position as [number, number]);
  }

  /**
   * What the landing map shows has been in once. The detail that then comes up round the spot
   * replaces tiles one by one, and each would have held the map for as long again.
   */
  private streetsIn = false;
  private blocksIn = false;
  private stalled = false;
  private terrainRetryAt = -Infinity;

  retryTerrain() {
    if (!this.stalled || this.game.mapShown) return;
    this.stalled = false;
    this.terrainRetryAt = this.bootClock.now();
    this.game.onTerrainStalled(false);
    this.game.map.world.retryStartup();
  }

  settleBoot() {
    if (this.game.mapShown) return;
    if (!this.game.ready) { this.note('engine'); return; }
    if (this.chaseDrawn) {
      if (!this.game.map.bootDrawReady()) return;
      if (this.turns < 5) {
        this.turns++;
        this.game.map.jumpTo({ bearing: this.game.vehicle.heading * 180 / Math.PI + 60 * this.turns });
        return;
      }
      if (!this.mapDrawn) {
        this.game.camera.frameIntroMap();
        this.mapDrawn = true;
        return;
      }
      this.note('ready');
      this.game.camera.revealMap();
      return;
    }
    // An arrival by ticket drives off at once: its vehicles come in beside the streets.
    if (this.game.arriving) this.askVehicles();
    const now = this.bootClock.now();
    const waited = now - this.game.bootAt;
    if (!this.game.spawn.spawnResolved) {
      this.game.say(t('status.placing'));
      this.note('placing');
      if (waited > 12000) {
        // Last resort: any nearby road segment, even if solids are still thin; no road (a canyon,
        // a river): dry ground — never the water, the car would sink there again and again
        const start = this.game.spawn.findFreeRoad(this.game.vehicle.position, 800)
          ?? this.game.spawn.dryLand(this.game.vehicle.position)
          ?? roadStart(this.game.map, this.game.vehicle.position, () => false, 800);
        if (start) this.game.spawn.placeDefaultOnRoad(start, true);
        else {
          this.game.spawn.spawnResolved = true;
          this.game.spawn.defaultSpawn = { position: [...this.game.vehicle.position], heading: this.game.vehicle.heading };
          // the run's purse and garage too: without them the intro offers a car the engine
          // then will not start ("not enough money"), the page left waiting for nothing
          this.game.setTargetVehicles(this.game.spawn.defaultSpawn.position, this.game.spawn.defaultSpawn.heading);
          this.game.spawn.placeSpawnMarker(this.game.spawn.defaultSpawn.position);
        }
      }
      return;
    }
    if (this.game.settings.terrain) {
      const ground = this.game.map.hasGround()
        ? spawnHeight(this.game, this.game.vehicle.position, this.game.spawn.customSpawn) : null;
      const stalled = ground == null && now - Math.max(this.terrainRetryAt, this.game.bootAt) > 45000;
      if (stalled !== this.stalled) {
        this.stalled = stalled;
        this.game.onTerrainStalled(stalled);
      }
      if (ground == null) {
        this.game.groundHits = 0;
        this.game.say(t(stalled ? 'status.terrainFailed' : 'status.terrain'));
        this.note('terrain', 0);
        return;
      } else {
        const stable = this.game.ground.lastGround != null && Math.abs(ground - this.game.ground.lastGround) < 0.35;
        this.game.groundHits = stable ? this.game.groundHits + 1 : 0;
        this.game.ground.lastGround = ground;
        this.game.altitude = ground;
        if (this.game.groundHits < 10 && waited < 10000) {
          this.game.say(t('status.terrain'));
          this.note('terrain', this.game.groundHits / 10);
          return;
        }
      }
    } else {
      this.game.altitude = 0;
    }
    // Warm the tiles around the spawn while the chase view is still hidden.
    if (!this.game.bootChaseWarmed) {
      this.game.map.beginStreamBurst();
      const bearing = this.game.vehicle.heading * 180 / Math.PI;
      const zoom = zoomForDistance(this.game.distance, this.game.vehicle.position[1]);
      this.game.map.jumpTo({
        center: [...this.game.vehicle.position] as [number, number],
        zoom,
        pitch: cameraConfig.pitch,
        bearing,
        elevation: this.game.altitude,
      });
      this.game.bootChaseWarmed = true;
      this.settleFrames = 0;
      this.streetsIn = this.blocksIn = false;
      this.game.say(t('status.streets'));
      this.note('streets', 0);
      return;
    }
    const warmCap = 75000;
    const programsReady = this.game.map.startupProgramsReady();
    const streets = this.streetShare();
    this.streetsIn ||= streets >= 0.999;
    if (!this.streetsIn && waited < warmCap) {
      this.game.say(t('status.streets'));
      this.note('streets', streets);
      return;
    }
    // The landing map needs no vehicle, and linking the shaders of them all takes every core for
    // twenty seconds: begun beside the streets, it left the tile builders one.
    this.askVehicles();
    if (!this.game.syncedAt) {
      this.game.collisionDirty = true;
      this.game.say(t('status.block'));
      if (waited < 14000) { this.note('block'); return; }
    }
    if (!this.blocksIn && (this.game.collisionDirty || this.worldWork)) {
      this.game.say(t('status.blocks'));
      this.note('blocks');
      return;
    }
    this.blocksIn = true;
    if (this.settleFrames < 24) {
      this.settleFrames++;
      this.note('settle', this.settleFrames / 24);
      return;
    }
    if (!programsReady && waited < warmCap) { this.note('programs'); return; }
    // Once the street is ready, shader samples get at most two more seconds under cover.
    // The vehicles do not hold the landing map: they hold the drive (GameEngine.vehiclesReady),
    // so an arrival by ticket, which drives off at once, waits for them here.
    const vehicles = this.game.arriving && !startupAssetsReady(true);
    if (vehicles || !startupSamplesReady()) {
      this.assetWaitAt ??= waited;
      if (waited - this.assetWaitAt < (vehicles ? VEHICLES_WAIT_MS : 2000)) {
        if (vehicles) this.game.say(t('landing.wait', { n: Math.floor(startupAssetsShare() * 100) }));
        this.note('samples');
        return;
      }
    }
    // The street timeout covers missing tiles. Local work already submitted to
    // the driver can still be draining when the selected car is ready.
    // Keep it under the loader, with a bounded escape for a stalled driver.
    if (waited >= warmCap && (!programsReady || this.game.map.startupUploadsPending())) {
      this.gpuDrainAt ??= waited;
      if (waited - this.gpuDrainAt < 30000) { this.note('programs'); return; }
    }
    // Pay the first real scene (shadows, post, deferred uploads) while the
    // loader still covers the canvas. The overhead pose is the frame after.
    this.game.map.finishStartup(true);
    this.chaseDrawn = true;
  }

  private askVehicles() {
    if (this.startupModelsAsked) return;
    this.startupModelsAsked = true;
    this.game.preloadStartupModels();
  }

  readSourceLayer(layer: string) {
    try {
      const features = this.game.map.features(layer) as MapFeature[];
      this.game.featureReadFailures.delete(layer);
      return features;
    } catch (error) {
      if (!this.game.featureReadFailures.has(layer)) {
        this.game.featureReadFailures.add(layer);
        console.error(`Failed to read map source layer "${layer}"`, error);
      }
      return [] as MapFeature[];
    }
  }

  private repaired(key: string) {
    return this.game.map.world.hasRepairedRoads?.(key) ?? false;
  }

  needsIngest(key: string) {
    return this.ingestedTiles.get(key)?.repaired !== this.repaired(key);
  }

  private readRoads(key: string): RoadTile {
    const roads = this.game.map.world.featuresOf(key, 'transportation') as MapFeature[];
    return { key, roads, repaired: this.repaired(key) };
  }

  /** The spawn may seed traffic before the first gameplay snapshot. Keep the same owners. */
  indexSpawnRoads() {
    const { lng, lat } = this.game.map.getCenter();
    for (const key of this.residentKeys([lng, lat])) {
      const tile = this.readRoads(key);
      this.game.trafficNetwork.addFeatures(tile.roads, tile);
    }
  }

  *indexRoads(roads: MapFeature[], source?: RoadSource): Generator<null, void> {
    if (!roads.length && source) this.game.trafficNetwork.addFeatures([], source);
    for (let i = 0; i < roads.length; i += 96) {
      const batch = roads.slice(i, i + 96);
      this.game.rails.addFeatures(batch);
      this.game.trafficNetwork.addFeatures(batch, source, i + 96 >= roads.length);
      yield null;
    }
  }

  /** Pull one resident tile into gameplay caches / traffic / rails / POIs. */
  *absorbTile(key: string): Generator<null, boolean> {
    // features are ready at onTile; GPU waiting queue is unrelated
    const world = this.game.map.world;
    if (!world.hasTile(key) || !this.needsIngest(key)) return false;
    const current = this.ingestedTiles.get(key);
    if (current) {
      // Only a replacement needs an offset in the flat gameplay cache.
      let start = 0;
      for (const tile of this.ingestedTiles.values()) {
        if (tile === current) break;
        start += tile.roads.length;
      }
      const tile = this.readRoads(key);
      this.game.cachedRoads.splice(start, current.roads.length, ...tile.roads);
      this.ingestedTiles.set(key, tile);
      yield* this.indexRoads(tile.roads, tile);
      return true;
    }
    const water = world.featuresOf(key, 'water') as MapFeature[];
    yield null;
    if (!world.hasTile(key)) return false;
    const tile = this.readRoads(key);
    yield null;
    const landuse = world.featuresOf(key, 'landuse') as MapFeature[];
    const poi = world.featuresOf(key, 'poi') as MapFeature[];
    if (!world.hasTile(key)) return false;
    if (water.length) this.game.cachedWater.push(...water);
    this.game.cachedRoads.push(...tile.roads);
    yield* this.indexRoads(tile.roads, tile);
    if (landuse.length) this.game.cachedLanduse.push(...landuse);
    // marked before the stations: they take frames, and the tile must not be queued twice
    this.ingestedTiles.set(key, tile);
    if (poi.length) yield* this.game.places.collectStationsSteps(poi);
    return true;
  }

  /** Includes tiles streamed earlier while the map was looking elsewhere. */
  residentKeys(focus: [number, number]) {
    const keys: string[] = [];
    const mx = mercatorX(focus[0]), my = mercatorY(focus[1]);
    const scale = Math.cos(focus[1] * Math.PI / 180);
    const reach = this.game.map.world.options.featureRadius;
    for (const key of this.game.map.world.tileKeys()) {
      const [z, x, y] = key.split('/').map(Number);
      if (![z, x, y].every(Number.isFinite)) continue;
      if (distanceToTile(mx, my, { z, x, y }, scale) > reach) continue;
      keys.push(key);
    }
    return keys;
  }

  /** Stage all layers from the same resident tile before yielding. */
  *snapshotLayers(focus: [number, number]) {
    const world = this.game.map.world;
    const tiles = new Map<string, RoadTile>();
    const layers = { water: [] as MapFeature[], transportation: [] as MapFeature[],
      landuse: [] as MapFeature[], poi: [] as MapFeature[] };
    for (const key of this.residentKeys(focus)) {
      if (!world.hasTile(key)) continue;
      const tile = this.readRoads(key);
      tiles.set(key, tile);
      for (const road of tile.roads) layers.transportation.push(road);
      for (const layer of ['water', 'landuse', 'poi'] as const) {
        for (const item of world.featuresOf(key, layer)) layers[layer].push(item as MapFeature);
      }
      yield null;
    }
    this.ingestedTiles = tiles;
    // A replacement may have arrived after its tile was read but before the last yield.
    for (const key of tiles.keys()) {
      if (world.hasTile(key) && this.needsIngest(key)) this.pendingIngest.add(key);
      else this.pendingIngest.delete(key);
    }
    return { tiles, ...layers };
  }

  /** Is this tile ("z/x/y") within reach of the gameplay data around the car? */
  nearCar(key: string) {
    const [z, x, y] = key.split('/').map(Number);
    if (![z, x, y].every(Number.isFinite)) return true;
    const [lng, lat] = this.game.vehicle.position;
    return distanceToTile(mercatorX(lng), mercatorY(lat), { z, x, y }, Math.cos(lat * Math.PI / 180)) <= NEAR_TILE_METERS;
  }

  pumpWorld(now: number) {
    const movedLimit = this.game.driving ? 90 : 40;
    const origin = this.game.syncedAt;
    const cos = Math.cos(this.game.vehicle.position[1] * Math.PI / 180);
    const center = this.game.map.getCenter();
    const checkPoint: [number, number] = this.game.driving ? this.game.vehicle.position : [center.lng, center.lat];
    const moved = origin ? Math.hypot((checkPoint[0] - origin[0]) * METERS_PER_DEGREE * cos, (checkPoint[1] - origin[1]) * METERS_PER_DEGREE) : Infinity;
    const needsCoverage = !this.game.water.near(this.game.vehicle.position);
    // Pending tile ingest is cheap — run soon. Full scoop stays rare/slow.
    const pending = this.pendingIngest.size > 0;
    const tileDebounce = pending
      ? (this.game.overview > 0.2 ? 700 : 350)
      : this.game.overview > 0.2 ? 2800
        : this.game.driving ? 1600
          : (this.game.mapShown ? 1800 : 250);
    const refreshTiles = (!this.game.tilesIngested || this.game.collisionDirty || pending) && now - this.game.collisionTime >= tileDebounce;
    const needFocus = needsCoverage || moved >= movedLimit;

    if (!this.worldWork && this.game.mapLoaded) {
      if (refreshTiles) {
        this.game.collisionTime = now;
        this.game.collisionDirty = false;
        this.game.focusTime = now;
        this.worldWork = this.game.collectWorldSteps(true);
      } else if (needFocus && now - this.game.focusTime >= 160) {
        this.game.focusTime = now;
        this.worldWork = this.game.collectWorldSteps(false);
      }
    }

    if (!this.worldWork) return;
    // A late tick will already have several fixed simulation steps to run.
    const late = this.game.driving && this.game.overview < 0.2 && performance.now() - now > 8;
    // Under the loader nothing moves that a longer step could hold up: at 2 ms a frame it stood there five seconds.
    const deadline = performance.now() + (!this.game.mapShown ? 10 : late ? 0.65 : this.game.driving ? 1.4 : 2.2);
    while (this.worldWork && performance.now() < deadline) {
      if (this.worldWork.next().done) this.worldWork = null;
    }
  }
}
