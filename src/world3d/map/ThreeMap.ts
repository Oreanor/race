import { PostFx, type Grade } from './postFx.ts';
import { FacadeTrim } from './facadeTrim.ts';
import { GroundCover } from './groundCover.ts';
import { richWalls, clearMirror, mirrorUniforms, setMirrorSteps } from './screenMirror.ts';
import { refreshSheen } from '../../rendering/metalSheen.ts';
import { opaqueOrder } from './opaqueOrder.ts';
import { PHOTO_WIDTH, PHOTO_HEIGHT } from '../../photos.ts';
import { playerJetHaze } from '../../rendering/effects/JetFlame.ts';
import { placeRefractors, refractionScene } from '../../rendering/effects/refraction.ts';
import { darkDecal } from './darkDecal.ts';
import { buildingTexturesLoaded, retryBuildingTextures, setBuildingAnisotropy } from './buildingAtlas.ts';
import { BASE_REACH, type GraphicsLook } from '../../game/graphicsQuality.ts';
import * as THREE from 'three';
import { MapCamera, latFrom01, lngFrom01, mercatorPerMeter, mercatorX01, mercatorY01 } from './camera.ts';
import { NEAR_DETAIL_M, WorldTiles, defaultWorldOptions, type BuildingHit } from './WorldTiles.ts';
import { WarmBatch, WARM_BATCH_SIZE } from './WarmBatch.ts';
import { FIRE_SOOT_S, baseUniforms, flatFromFirstVertex, setGroundDetailOrigin, setGroundMapping, useGroundTexture, type BaseUniforms } from './materials.ts';
import type { GeoFeature } from '../tiles/worldTile.ts';
import { bootReach, tilesCovering } from '../tiles/tilePlan.ts';
import type { LngLat } from '../mercator.ts';
import { seasonWeights, snowCover, worldTime, type SimpleLitUniforms } from './simpleLit.ts';
import { MAX_GLOWS, MAX_HEADLIGHT_PAIRS } from './shaders/headlights.ts';
import { glowLights } from '../../rendering/effects/glowLights.ts';
import { startupAssetsShare } from '../../rendering/startupAssets.ts';
import { JUDGMENT_DAY } from './judgmentDay.ts';
import { computeLighting, sunReach, timeFor, type Lighting, type TimeMode } from './lighting.ts';
import { placeClock, placeMoment, placeZone } from '../placeTime.ts';
import { seasonAt, snowCoverAt, SEASON_MODES, SEASONS, type Season, type SeasonMode } from '../seasons.ts';
import { SUN_RADIUS, SkyBodies } from './sky.ts';
import { CityGlow, skyGlow } from './cityGlow.ts';
import type { CloudCover } from '../cloudCover.ts';
import { skyDirection } from '../astro.ts';
import { SKINS, type SkinId } from '../buildings/skins.ts';
import { kmhToMs } from '@/game/units';
import { eastNorth, metersBetween, METERS_PER_DEGREE, offsetMeters } from '@/game/meters';
import { PROP_KIND } from '../tiles/propKind.ts';
import { FLY_KMH } from './propFlight.ts';
import { treeSnap } from './treeBreak.ts';
import { wrapDegrees } from '@/game/cameraTransition';
import { FIGHTER_ID } from '@/game/Fighter';
import { walkerHitRay } from '@/game/WalkerHitbox';
import { intersectUfo, UFO_ID, type UfoPose } from '@/game/events/Invasion';
import type { PerfMonitor } from '../perf/PerfMonitor.ts';
import { FlightResolution } from '../perf/FlightResolution.ts';
import { FramesAhead } from '../perf/FramesAhead.ts';
import { COVER_MARGIN_M, DensityReach } from './densityReach.ts';
import { HAZE, HazeEdge, SkyEdge, hazeGone, hazeShape, landView, skyPlace } from './haze.ts';
import { skyUniforms } from './shaders/skyLight.ts';
import { SunShadow, type ShadowMode } from './sunShadow.ts';
import { Forest } from './forest.ts';
import type { WorldDamage } from '@/net/worldDamage';
import { placeSeed, seededRandom } from './sharedRandom.ts';


/** bullet hole decals; the oldest one goes when a new one comes */
const MAX_HOLES = 1024;
/** rocket scorch marks kept at once (the oldest fades out first) */
const MAX_SCORCHES = 160;

/** A round soot stain with a ragged, soft edge: dark in the middle, blotches toward the rim. */
function scorchTexture() {
  if (typeof document === 'undefined') return null;
  const size = 256;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  const mid = size / 2;
  const core = g.createRadialGradient(mid, mid, 0, mid, mid, mid);
  core.addColorStop(0, 'rgba(0,0,0,0.85)');
  core.addColorStop(0.35, 'rgba(0,0,0,0.6)');
  core.addColorStop(0.68, 'rgba(0,0,0,0.19)');
  core.addColorStop(0.9, 'rgba(0,0,0,0.025)');
  core.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = core;
  g.fillRect(0, 0, size, size);
  // blotches and streaks thrown out round it, thinner the further out
  for (let i = 0; i < 70; i++) {
    const a = Math.random() * Math.PI * 2;
    const r = mid * (0.25 + Math.random() * 0.6);
    const x = mid + Math.cos(a) * r, y = mid + Math.sin(a) * r;
    const s = mid * (0.06 + Math.random() * 0.16) * (1.1 - r / mid);
    const blot = g.createRadialGradient(x, y, 0, x, y, s);
    blot.addColorStop(0, `rgba(0,0,0,${0.25 + Math.random() * 0.35})`);
    blot.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = blot;
    g.beginPath();
    g.arc(x, y, s, 0, Math.PI * 2);
    g.fill();
  }
  const texture = new THREE.CanvasTexture(c);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}
/** broken window panes remembered while they stay within the drawn area */
const MAX_PANES = 4096;
/** the share of the vehicles prepared from which a tile begun now would be done after the last of them */
const NEARLY_IN = 0.85;

// A small stand-in for maplibregl.Map, backed by our own Three.js world.
// It implements only what City Rider calls, with the same semantics, so the
// game engine and the existing custom Three.js layers run unchanged on top.
// Everything MapLibre-specific (style restyling, hidden layers, worker copy,
// DEM level switching) simply does not exist here.

type LngLatLike = [number, number] | { lng: number; lat: number };
type Listener = (event: Record<string, unknown>) => void;
/** What a layer's render() gets: the camera's mercator → clip matrix. */
/**
 * A window on fire or burnt out, as the façade shader draws it: the glass's centre, the wall's
 * outward normal (east, north) and the glass's half size (m); times in ms of performance.now().
 */
export type FireWindow = {
  at: [number, number];
  altitude: number;
  oe: number;
  on: number;
  hw?: number;
  hh?: number;
  /** burning (flames) or out (a charred opening under its soot) */
  lit: boolean;
  /** burning: when it caught */
  litAt?: number;
  /** burning: when it will have burnt out (none: until put out); out: when it went out */
  endAt?: number;
  /** when its soot began to gather (a window lit again keeps what it had) */
  sootAt?: number;
};

export type RenderArgs = { defaultProjectionData: { mainMatrix: ArrayLike<number> } };
/** A layer drawn in our world (vehicles, stations …). */
export type MapLayer = CustomLayer;
/** One picture of drawPlain: where in the target it goes, how strong its white light is (1: paint as it is), and what points the camera for it. */
export type PlainView = { x: number; y: number; width: number; height: number; light: number; finish: Record<string, number>; aim: () => void };
type CustomLayer = {
  id: string;
  type: string;
  /** scene layers: drawn inside our one scene instead of with their own renderer */
  scene?: THREE.Scene;
  placement?: THREE.Matrix4;
  fuse?: (world?: SimpleLitUniforms) => void;
  setHeadlights?: (night: number, player: number) => void;
  /** Read after render has posed the vehicle and its lamps for this frame. */
  focusLamps?: () => FocusLamps | FocusLamps[] | null;
  onAdd?: (map: ThreeMap, gl: WebGL2RenderingContext) => void;
  onRemove?: (map: ThreeMap, gl: WebGL2RenderingContext) => void;
  prerender?: (gl: WebGL2RenderingContext, args: RenderArgs) => void;
  render?: (gl: WebGL2RenderingContext, args: RenderArgs) => void;
};

export type ThreeMapOptions = {
  container: HTMLElement;
  center: [number, number];
  /** Stable anchor of the selected city, even on a saved drive. */
  cityCenter?: [number, number];
  zoom: number;
  pitch: number;
  bearing: number;
  starting?: boolean;
  maxPitch?: number;
  /** terrarium DEM url template */
  dem?: string | null;
  /** country of the start city: biases building styles */
  region?: string;
};

const SKY = '#dfe6e6';
const REBASE_METERS = 1500;
/** how much further off the haze stands in full flight than on the road (m) */
const FLIGHT_HAZE_M = 1250;
/** bullet-cracked panes handed to the façade shader: at most this many, the nearest to the car */
const SHOT_DRAW = 48;
/** and only those within this distance of the camera (m) */
const SHOT_DRAW_M = 600;
/** Fires further than this from the eye are left out of the façade shader. */
const FIRE_DRAW_M = 600;

/**
 * The bytes warming a mesh sends up that are its own: its instances, and per-instance data;
 * for a plain mesh its whole geometry. Shared plant and prop shapes went up with the first.
 */
function ownBytes(mesh: THREE.Mesh) {
  if (!(mesh instanceof THREE.InstancedMesh)) {
    let bytes = mesh.geometry.index?.array.byteLength ?? 0;
    for (const attribute of Object.values(mesh.geometry.attributes)) bytes += attribute.array.byteLength;
    return bytes;
  }
  let bytes = mesh.instanceMatrix.array.byteLength + (mesh.instanceColor?.array.byteLength ?? 0);
  for (const attribute of Object.values(mesh.geometry.attributes) as THREE.BufferAttribute[]) {
    if ((attribute as THREE.InstancedBufferAttribute).isInstancedBufferAttribute) bytes += attribute.array.byteLength;
  }
  return bytes;
}

function toLngLat(p: LngLatLike): [number, number] {
  return Array.isArray(p) ? [p[0], p[1]] : [p.lng, p.lat];
}
// (the ground is asked thousands of times a frame: no pair is made for each)
const lngOf = (p: LngLatLike) => Array.isArray(p) ? p[0] : p.lng;
const latOf = (p: LngLatLike) => Array.isArray(p) ? p[1] : p.lat;


export class ThreeMarker {
  private element: HTMLElement;
  private lngLat: [number, number] = [0, 0];
  private map: ThreeMap | null = null;
  /** @internal the ground under it, once a tile there has told us */
  altitude: number | null = null;
  /** @internal set: it stands at this height (m, as drawn), not on the ground */
  fixed: number | null = null;
  /** @internal the transform last written (a pin that has not moved is not written again) */
  transform = '';
  constructor(options: { element?: HTMLElement; anchor?: string } = {}) {
    this.element = options.element ?? document.createElement('div');
    this.element.style.position = 'absolute';
    this.element.style.left = '0';
    this.element.style.top = '0';
    this.element.style.willChange = 'transform';
    // anchor: bottom (the only one the game uses)
    this.element.dataset.anchor = options.anchor ?? 'center';
  }
  setLngLat(p: LngLatLike) { this.lngLat = toLngLat(p); this.altitude = null; this.map?.placeMarker(this); return this; }
  /** Stand at this height (m, as drawn: on a roof, say) instead of on the ground; null: the ground again. */
  setAltitude(altitude: number | null) {
    if (this.fixed !== altitude) { this.fixed = altitude; this.map?.placeMarker(this); }
    return this;
  }
  getLngLat() { return { lng: this.lngLat[0], lat: this.lngLat[1] }; }
  addTo(map: ThreeMap) { this.map = map; map.addMarker(this); return this; }
  remove() { this.map?.removeMarker(this); this.map = null; return this; }
  getElement() { return this.element; }
  /** @internal */ position() { return this.lngLat; }
}

/** how long a change of time of day takes (ms) */
const TIME_ROLL_MS = 1000;
/** T held this long (ms) is a hold, not a tap */
const TIME_HOLD_DELAY_MS = 200;
/** a second tap of T this soon (ms) after the first one's release is a double tap: the next of TIME_PRESETS */
const TIME_DOUBLE_TAP_MS = 350;
/** the times of day a double tap of T steps through, in the day's order */
const TIME_PRESETS = ['morning', 'day', 'evening', 'night'] as const;
/** while T is held the clock runs a whole day in 12 s */
const TIME_HOLD_RATE = 86400 / 12;
/** and the clocks on screen go in steps this long (ms): every zone's offset is a whole number of them */
const TIME_HOLD_STEP = 15 * 60000;
/**
 * The most real time (ms) one frame moves the held clock by: a frame that hangs slows the run down
 * for a moment instead of throwing the clock hours on (6 min a frame, under one step of the clocks).
 */
const TIME_HOLD_FRAME_MS = 50;

/** Centre and half-separation in metres relative to the vehicle, aimed `dip` radians down. */
export type FocusLamps = {
  heading: number; up: number; dip: number;
  offset: { e: number; n: number };
  separation: { e: number; n: number; u: number };
  rangeScale?: number;
  /** brightness against a pair of headlights (a searchlight: several) */
  power?: number;
  /** 0 (headlights) … 1 (a searchlight): how narrow the cone of light */
  narrow?: number;
};

export class WebGLUnavailableError extends Error {}

export class ThreeMap {
  perfMonitor: PerfMonitor | null = null;
  private updateCpuMs = 0;
  reportUpdateCpu(ms: number) { this.updateCpuMs += ms; }
  readonly renderer: THREE.WebGLRenderer;
  readonly camera = new MapCamera();
  readonly world: WorldTiles;
  readonly uniforms: BaseUniforms;
  /** what the mouse may do to the camera: pan + zoom, and right-drag rotate */
  private interactive = { pan: false, rotate: false };
  private container: HTMLElement;
  private canvas: HTMLCanvasElement;
  private markerLayer: HTMLDivElement;
  private spawnMarkerLayer: HTMLDivElement;
  private markers = new Set<ThreeMarker>();
  private scene = new THREE.Scene();
  private sceneCamera = new THREE.Camera();
  private sceneToMercator = new THREE.Matrix4();
  private mercatorToScene = new THREE.Matrix4();
  private fused: CustomLayer[] = [];
  private listeners = new Map<string, Set<Listener>>();
  private layers: CustomLayer[] = [];
  /** relief on: heights × 1; off: a flat world */
  private relief = true;
  private frame = 0;
  private origin = { x01: 0, y01: 0, lat: 0 };
  private resizeObserver: ResizeObserver;
  private cleanups: (() => void)[] = [];
  private maxPitch: number;
  private side: THREE.Side = THREE.FrontSide;
  /** the face side that faces out in the scene as drawn now (the projection may mirror) */
  get faceSide(): THREE.Side { return this.side; }
  private removed = false;
  contextLost = false;
  /** real time, a typical morning / day / evening / night of today here, or wherever holding T left the clock */
  private timeMode: TimeMode | 'held' = 'real';
  /** key T is down: since when, and when the clock was last moved on (0 until it counts as a hold) */
  private timeHold: { down: number; last: number; before: { mode: TimeMode | 'held'; at: number }; back: boolean } | null = null;
  /** the last tap of T: when it was let go, and the sky it found (a double tap steps on from that, not from the real time the tap rolled to) */
  private timeTap: { up: number; before: { mode: TimeMode | 'held'; at: number } } | null = null;
  /** the step of the held clock last said */
  private timeHoldSaid = 0;
  /** when the towns' glow in the night sky was last measured (it needs the houses around) */
  private glowClock = 0;
  /** Alt+T: the place's real season or a chosen one (local to this player) */
  private seasonMode: SeasonMode = 'real';
  private seasonClock = 0;
  /** the season blended toward, asked for at most once a second (the place's local time costs ~0.7 ms) */
  private seasonGoal = { index: -1, at: -Infinity, mode: '' };
  private modeDate: Date | null = null;
  /**
   * A change of time of day rolls the clock forward to it over a few seconds, so the
   * sun travels and the sky, light, fog, windows and lamps follow it (ms timestamps).
   */
  private timeRoll: { from: number; to: number; start: number } | null = null;
  /** fixed wall-clock time from ?time=HH:MM (testing) */
  /** ?time=HH:MM: that time on the clocks of the place on screen */
  private fixedClock: [number, number] | null = null;
  private sky = new SkyBodies();
  /** `?clouds=0…1`: this much of both layers, not by chance */
  private fixedClouds?: CloudCover;
  /** the towns' light in the night sky here: how many stars are left to see */
  private cityGlow = new CityGlow(() => this.triggerRepaint());
  private nightGlow = 6;
  private lighting: Lighting | null = null;
  private lightClock = 0;
  /** bullet holes on walls, roofs and ground; world positions, oldest replaced first */
  private holes: { at: [number, number]; altitude: number; normal: [number, number, number]; size: number }[] = [];
  /** rockets' scorch marks: round soot stains, each turned its own way */
  private scorches: { at: [number, number]; altitude: number; normal: [number, number, number]; size: number; spin: number }[] = [];
  onDamage?: (change: WorldDamage) => void;
  private incomingDamage: { change: Exclude<WorldDamage, { kind: 'surface' }>; expires: number }[] = [];
  private damageRetryAt = 0;
  private scorchMesh: THREE.InstancedMesh;
  /**
   * Bullet hits on walls, kept apart from the hole decals: the pane a hit broke
   * stays broken until it leaves the drawn area (past the fog), not when its hole
   * gives way to newer ones.
   */
  private panes: { at: [number, number]; altitude: number; seed: number; sounded: boolean }[] = [];
  private panesDirty = false;
  private panesAt = 0;
  /** burning / burnt-out façade windows (scene markers via uFires and uFireInfo) */
  private fires: FireWindow[] = [];
  private firesDirty = false;
  private firesOrigin = '';
  /** where the eye stood when the nearest fires were last chosen (more of them than the shader takes) */
  private firesEye = new THREE.Vector3();
  private holeMesh: THREE.InstancedMesh;
  private holesDirty = false;
  private holesOrigin = '';
  /** player car (lng/lat, altitude m) for the see-through buildings in front of it */
  private focusCar: { at: [number, number]; altitude: number; heading: number } | null = null;
  private headlightsEnabled = true;
  private starting: boolean;
  private lastStartupFrame = -Infinity;
  private backgroundTimer?: ReturnType<typeof setTimeout>;
  private resting = false;
  private lastRestFrame = -Infinity;
  private readonly ahead = new FramesAhead();
  private startupPreparation: Generator<void, void> | null = null;
  private facadeLinkStarted = false;
  // A slow program may hold its own variant, never the rest of the city.
  private startupWarmVariants = new WeakMap<THREE.Material | THREE.Material[], Map<number, {
    key: number | string; pending: { isReady: () => boolean }[];
  }>>();
  private gpuWarmQueue: THREE.Mesh[] = [];
  /** when / at what length the warm queue was last put in order (see warmGpu) */
  private gpuWarmSortedAt = 0;
  private gpuWarmSortedLength = -1;
  private gpuWarmMapOrder = false;
  private gpuWarmLayers = new WeakMap<THREE.Mesh, number>();
  private readonly warmBatch = new WarmBatch();
  private gpuWarmScene = new THREE.Scene();
  /**
   * Stand-ins for the scene's lights in the warm scene. A program's cache key holds the number of
   * lights of each kind, so a mesh warmed without them was linked a second time on its first real
   * frame: the facade shader took 7 s to link on D3D, twice.
   */
  private gpuWarmLights: THREE.Light[] = [];
  private gpuWarmLightsKey = '';
  private gpuWarmLightsAt = -Infinity;
  private gpuWarmTarget: THREE.WebGLRenderTarget | null = null;
  /** tone mapping, bloom and a vignette over the finished frame */
  private postFx = Object.assign(new PostFx(), { water: true, stencil: true });
  /** the sun's shadow map around the car (set up with the uniforms) */
  private sunShadow!: SunShadow;
  /** the sharp map round the car: lamp posts, fences, shelters */
  private nearShadow!: SunShadow;
  /** what moves (our car, the traffic, walkers, jets), drawn every frame: see castMovingShadow */
  private movingShadow!: SunShadow;
  /** the bodies handed to it for this frame */
  private readonly movingCasters = new Set<THREE.Object3D>();
  private readonly movingFocus = new THREE.Vector3();
  private readonly casterAt = new THREE.Vector3();
  private readonly shadowFocus = new THREE.Vector3();
  private readonly shadowAhead = new THREE.Vector3();
  /** the colour grade of the moment (time of day), see applyGrade */
  private grade: Grade = { saturate: 1.2, contrast: 1.06, sepia: 0, hue: 0, brightness: 1 };
  private gpuWarmFence: WebGLSync | null = null;
  private gpuWarmSubmitted: THREE.Mesh[] = [];
  /** while the map is hidden: fill a full tile ring and drain GPU uploads faster */
  private streamBurst = true;
  /** intro fly-in / M blend: tiny upload budget so the lerp stays at 60 */
  private streamCalm = false;
  private streamDestination: { at: LngLat; radius: number } | undefined;
  /** reused each frame — avoid Matrix4 alloc in the render path */
  private clipScratch = new THREE.Matrix4();
  /** M-map open / blending: keep screen-rectangle streaming so pitch lerp doesn't dump tiles */
  private screenStream = false;
  /** Destination of consecutive wheel events while its base tiles are prepared. */
  private pendingZoom: {
    center: LngLat; zoom: number; until: number; tiles: ReturnType<typeof tilesCovering>;
    bounds: { west: number; south: number; east: number; north: number };
  } | null = null;
  /** last good top-down ground rect — reused while pitch lerp makes unproject miss */
  private lastScreenBounds: { west: number; south: number; east: number; north: number } | null = null;
  /** current architecture skin — fire window centres follow its façade rhythm */
  private skinId: SkinId = 'original';
  /** the façades' window pictures are in: where the windows are drawn follows them */
  private get facadesReady() { return (this.world.farMat.uniforms.uTexOn?.value ?? 0) > 0.5; }
  loaded = false;

  constructor(options: ThreeMapOptions) {
    this.starting = options.starting ?? false;
    this.container = options.container;
    this.maxPitch = options.maxPitch ?? 85;
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'maplibregl-canvas three-map-canvas';
    this.canvas.style.position = 'absolute';
    this.canvas.style.inset = '0';
    this.canvas.style.width = '100%';
    this.canvas.style.height = '100%';
    this.canvas.style.display = 'block';
    this.canvas.style.touchAction = 'none';
    // A browser can refuse WebGL after a GPU reset. Don't mount anything or
    // subscribe to texture completion until we have a working renderer.
    // PostFx owns the depth and multisample buffers.
    const context = this.canvas.getContext('webgl2', { alpha: true, antialias: false, depth: false, powerPreference: 'high-performance' });
    if (!context || context.isContextLost()) throw new WebGLUnavailableError('WebGL 2 unavailable');
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, context, depth: false });
    this.renderer.setOpaqueSort(opaqueOrder(this.renderer));
    flatFromFirstVertex(context);
    // a light grade over the whole picture (world, sky, cars): richer colour, a touch more
    // contrast. In the post pass; a CSS filter only while that is off (see applyGrade)
    this.applyGrade();
    this.container.appendChild(this.canvas);
    this.markerLayer = document.createElement('div');
    this.markerLayer.className = 'map-marker-layer';
    this.markerLayer.style.cssText = 'position:absolute;inset:0;overflow:hidden;pointer-events:none;z-index:2';
    this.container.appendChild(this.markerLayer);
    this.spawnMarkerLayer = this.markerLayer.cloneNode(false) as HTMLDivElement;
    this.spawnMarkerLayer.className = 'map-spawn-layer';
    this.container.appendChild(this.spawnMarkerLayer);

    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    // reading a program's log waits for its link: on first use of a shader still linking in
    // parallel that stalled the frame for seconds (the facade program, 7 s). Dev keeps the check.
    this.renderer.debug.checkShaderErrors = process.env.NODE_ENV !== 'production';
    // a dragon coming out of its portal is cut off at it (materials without planes are unaffected)
    this.renderer.localClippingEnabled = true;
    this.pixelRatio = Math.min(window.devicePixelRatio || 1, 1.25);
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.setClearColor(new THREE.Color(SKY));
    this.scene.matrixAutoUpdate = false;
    // The scene root is identity. Update its children explicitly once before
    // both the near shadow pass and the camera pass use their world positions.
    this.scene.matrixWorldAutoUpdate = false;
    this.sceneCamera.matrixAutoUpdate = false;
    this.sceneCamera.matrixWorldAutoUpdate = false;

    retryBuildingTextures();
    this.uniforms = baseUniforms(SKY);
    const [lng, lat] = options.cityCenter ?? options.center;
    this.uniforms.uLimestone.value = /^Asia\/(Jerusalem|Gaza|Hebron|Beirut|Amman|Damascus)$/.test(placeZone(lat, lng));
    this.sunShadow = new SunShadow(this.uniforms);
    this.nearShadow = new SunShadow(this.uniforms, 'near');
    this.movingShadow = new SunShadow(this.uniforms, 'moving');
    this.world = new WorldTiles(this.uniforms, { ...defaultWorldOptions, demTemplate: options.dem ?? null, region: options.region ?? '',
      cityCenter: options.cityCenter ?? options.center });
    this.world.onMesh = mesh => {
      // An unprepared visible mesh bypassed the upload queue: the main render
      // uploaded every new tile anyway, outside warmGpu's frame budget.
      this.gpuWarmLayers.set(mesh, mesh.layers.mask);
      mesh.layers.mask = 0;
      this.gpuWarmQueue.push(mesh);
    };
    this.world.onShape = object => this.shadowTouched(object);
    this.world.multiDraw = Forest.supported(this.renderer);
    if (this.world.multiDraw) this.world.plantForests();
    this.world.onTile = (key) => {
      // `tile` ("z/x/y") lets listeners skip tiles far from what they care about
      this.emit('tile', { tile: key });
      this.triggerRepaint();
    };
    this.scene.add(this.world.root);
    this.scene.add(this.sky.group);
    this.holeMesh = new THREE.InstancedMesh(
      new THREE.CircleGeometry(0.075, 12),
      darkDecal(new THREE.MeshBasicMaterial({ color: '#151210', transparent: true, opacity: 0.92, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -8, polygonOffsetUnits: -16, side: THREE.DoubleSide, forceSinglePass: true })),
      MAX_HOLES,
    );
    this.holeMesh.count = 0;
    this.holeMesh.visible = false; // until the first shot: three sets up a draw even for none
    this.holeMesh.frustumCulled = false;
    // under the tyre tracks and the cars' shadows (1): a mark in the ground, not a layer over them
    this.holeMesh.renderOrder = 0.7;
    this.scene.add(this.holeMesh);
    this.scorchMesh = new THREE.InstancedMesh(
      new THREE.PlaneGeometry(1, 1),
      darkDecal(new THREE.MeshBasicMaterial({ map: scorchTexture(), color: '#16120f', transparent: true, opacity: 0.32, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -12, side: THREE.DoubleSide, forceSinglePass: true })),
      MAX_SCORCHES,
    );
    this.scorchMesh.count = 0;
    this.scorchMesh.visible = false;
    this.scorchMesh.frustumCulled = false;
    this.scorchMesh.renderOrder = 0.6;
    this.scene.add(this.scorchMesh);
    const wanted = new URLSearchParams(window.location.search).get('time');
    if (wanted && /^\d{1,2}:\d{2}$/.test(wanted)) {
      const [h, m] = wanted.split(':').map(Number);
      this.fixedClock = [h, m];
    }

    const clouds = new URLSearchParams(window.location.search).get('clouds');
    if (clouds && Number.isFinite(Number(clouds))) {
      const share = Math.min(1, Math.max(0, Number(clouds)));
      this.fixedClouds = { low: share, high: share };
    }

    const s = this.camera.state;
    s.center = [...options.center];
    s.zoom = options.zoom;
    s.pitch = options.pitch;
    s.bearing = options.bearing;
    this.rebase(true);
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(this.container);
    this.resize();
    this.bindInput();
    // A stationary map needs one more frame when the shared atlases arrive.
    void buildingTexturesLoaded().then((result) => { if (result.ok) this.triggerRepaint(); });
    (window as unknown as { __threeMap?: ThreeMap }).__threeMap = this; // debugging / perf scripts
    // MapLibre fires `load` asynchronously once the style is ready; mirror that.
    setTimeout(() => {
      if (this.removed) return;
      this.loaded = true;
      this.emit('styledata', {});
      this.emit('load', {});
      this.triggerRepaint();
    }, 0);
  }

  // ---- events --------------------------------------------------------------
  on(type: string, fn: Listener) {
    let set = this.listeners.get(type);
    if (!set) this.listeners.set(type, (set = new Set()));
    set.add(fn);
    return this;
  }
  off(type: string, fn: Listener) { this.listeners.get(type)?.delete(fn); return this; }
  private emit(type: string, event: Record<string, unknown>) {
    for (const fn of this.listeners.get(type) ?? []) fn({ type, target: this, ...event });
  }

  // ---- layers ---------------------------------------------------------------
  addLayer(layer: CustomLayer) {
    if (layer.type !== 'custom') return this; // basemap styling layers have no meaning here
    if (layer.scene && layer.placement && layer.fuse) {
      // One scene, one renderer: the layer keeps its logic, we draw its objects.
      layer.fuse(this.uniforms);
      layer.scene.matrixAutoUpdate = false;
      this.scene.add(layer.scene);
      this.fused.push(layer);
    }
    this.layers.push(layer);
    layer.onAdd?.(this, this.renderer.getContext() as WebGL2RenderingContext);
    this.triggerRepaint();
    return this;
  }
  getLayer(id: string) { return this.layers.find((l) => l.id === id); }
  removeLayer(id: string) {
    const layer = this.getLayer(id);
    if (!layer) return this;
    this.layers = this.layers.filter((l) => l !== layer);
    if (this.fused.includes(layer)) {
      this.fused = this.fused.filter((l) => l !== layer);
      if (layer.scene) this.scene.remove(layer.scene);
    }
    layer.onRemove?.(this, this.renderer.getContext() as WebGL2RenderingContext);
    return this;
  }

  // ---- ground -------------------------------------------------------------
  /** Relief on (real heights) or off (a flat world at 0). */
  setRelief(on: boolean) {
    this.relief = on;
    this.uniforms.uExag.value = on ? 1 : 0;
    this.world.refitSpheres(this.uniforms.uExag.value);
    this.triggerRepaint();
  }
  /** How tall heights are drawn: 1 with relief, 0 flat. */
  get exaggeration() { return this.relief ? 1 : 0; }
  /** Another number whenever the ground under a point may have changed: a tile came or went, a street was broken, the relief went on or off. */
  get groundRevision() { return 2 * (this.world.revision + this.world.streetBreaks) + this.exaggeration; }
  /**
   * The drive surface under a point (m, as drawn): 0 on a flat world, null where no
   * tile is in yet. Under a bridge the deck or the way below is picked by
   * atAltitude (the player's car when left out, null for ground, 'top' for the highest deck).
   */
  groundAt(p: LngLatLike, atAltitude?: number | 'top' | null): number | null {
    if (!this.relief) return 0;
    return this.world.groundAt(lngOf(p), latOf(p), atAltitude === undefined ? this.focusCar?.altitude : atAltitude ?? undefined);
  }
  /** The ground as drawn (the asphalt or the bare terrain, see WorldTiles.drawnGroundAt): where a mark on it lies. */
  drawnGroundAt(p: LngLatLike, atAltitude?: number | null): number | null {
    if (!this.relief) return 0;
    return this.world.drawnGroundAt(lngOf(p), latOf(p), atAltitude === undefined ? this.focusCar?.altitude : atAltitude ?? undefined);
  }
  /** Riding a bridge deck (for water exemptions), not the road under it. */
  isDeckAt(p: LngLatLike, altitude: number, waterContact = false) {
    return this.world.isDeckAt(lngOf(p), latOf(p), altitude, waterContact);
  }
  waterLevelAt(p: LngLatLike) {
    if (!this.relief) return null;
    return this.world.waterLevelAt(lngOf(p), latOf(p));
  }
  getCenterElevation() { return this.camera.state.elevation; }
  /** What the wheels are on at a point: paved, grass (and earth) or sand. */
  surfaceAt(p: LngLatLike) {
    return this.world.surfaceAt(lngOf(p), latOf(p));
  }

  /** On water: a lake, river, stream or canal (see WorldTiles.wetAt). */
  wetAt(p: LngLatLike) {
    return this.world.wetAt(lngOf(p), latOf(p));
  }

  /** On a paved road or pavement (see WorldTiles.pavedAt). */
  pavedAt(p: LngLatLike) {
    return this.world.pavedAt(lngOf(p), latOf(p));
  }

  /** The house a shop is in (or the nearest within `radius` m): middle, top, footprint radius (m). */
  houseAt(p: LngLatLike, radius = 80) {
    const house = this.world.houseAt(toLngLat(p), radius);
    return house
      ? { middle: house.middle, top: house.top * this.exaggeration, radius: house.radius }
      : null;
  }

  /**
   * Fire call on an existing house by a street pin: street-facing accessible
   * window centres (exaggerated altitudes) ready to ignite.
   */
  fireFacadesNear(street: LngLatLike, radius = 55, maxPanes: number | 'building' = Infinity) {
    return this.world.fireFacadesNear(toLngLat(street), this.exaggeration, radius, this.skinId, maxPanes);
  }

  /**
   * Burning / burnt-out windows for the façade shader (cleared with an empty list). The shader
   * runs each one's clock itself (catching, burning, dying down, soot gathering, embers cooling):
   * send them when one is lit or goes out, not as time passes.
   */
  setFirePanes(panes: FireWindow[]) {
    this.fires = panes.map((p) => ({ ...p, at: [...p.at] as [number, number] }));
    this.firesDirty = true;
    this.firesOrigin = '';
  }

  /** The ground under the view centre has arrived. */
  hasGround() {
    const [lng, lat] = this.camera.state.center;
    return this.world.hasDemAt(lng, lat);
  }
  /** What the mouse may do to the camera (the map view, the intro): pan + wheel zoom, right-drag rotate. */
  setInteractive(on: { pan: boolean; rotate: boolean }) { this.interactive = { ...on }; }
  /** Stream ring used for isotropic boot warm (past fog so looking around stays hot). */
  get loadRadius() { return this.world.options.loadRadius; }

  /** How far the eye reaches now (m): the far edge of the haze. What is seen can be shot. */
  sightRange() { return this.sightFar; }

  /** Everything inside the fog is in: the world can be shown without anything popping in later. */
  areTilesLoaded(radius = this.uniforms.uFogFar.value) {
    return this.world.loadedAround(this.camera.state.center, radius) && !this.gpuWarmQueue.length && !this.gpuWarmFence;
  }

  /** Boot: isotropic ring + faster uploads while the canvas is still hidden / settled. */
  beginStreamBurst() { this.streamBurst = true; this.streamCalm = false; }
  private coveredDraws = false;
  private bootFence: WebGLSync | null = null;
  private bootFenceAt = 0;
  /** Called on the tick following each covered draw. Poll without blocking
   * the browser, and never enqueue a whole panorama behind a busy GPU. */
  bootDrawReady() {
    if (this.contextLost) return false;
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (!this.bootFence) {
      this.bootFence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      if (!this.bootFence) return true;
      this.bootFenceAt = performance.now();
      gl.flush();
    }
    if (gl.clientWaitSync(this.bootFence, 0, 0) === gl.TIMEOUT_EXPIRED &&
        performance.now() - this.bootFenceAt < 3000) return false;
    gl.deleteSync(this.bootFence);
    this.bootFence = null;
    return true;
  }

  finishStartup(coveredDraws = false) {
    this.coveredDraws = coveredDraws;
    this.starting = false;
    this.startupPreparation = null;
    this.triggerRepaint();
  }

  /**
   * Compile an object's shaders and send its textures to the GPU before it is first drawn: what
   * the loading screen can do for the cars and effects that only turn up later (a chase's first
   * patrol, the first wreck on fire). The object need not be in the scene; its materials must stay
   * alive (a disposed material lets three free the program it shares with the later ones).
   */
  async prepareObject(object: THREE.Object3D, signal?: AbortSignal): Promise<void> {
    while (this.contextLost && !this.removed && !signal?.aborted) {
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    }
    if (this.removed || signal?.aborted) return;
    const renderer = this.renderer;
    // Three replaces its property store on restoration. Never poll an old
    // program, even if the context came back between animation frames.
    const properties = renderer.properties;
    const current = () => !this.contextLost && properties === renderer.properties;
    const target = renderer.getRenderTarget();
    // asked for by the first frame that may draw it: for the traffic's first cars, 30 ms in one
    object.traverse((part) => {
      const { geometry } = part as THREE.Mesh;
      if (geometry?.getAttribute('position') && !geometry.boundingSphere) geometry.computeBoundingSphere();
    });
    let materials: Set<THREE.Material>;
    try {
      // the variant the scene draws with: into a render target (linear output)
      renderer.setRenderTarget(this.compileTarget());
      materials = renderer.compile(object, this.sceneCamera, this.scene) as Set<THREE.Material>;
    } catch (error) {
      if (signal) throw error;
      console.warn('Could not prepare shaders ahead', error);
      return;
    } finally {
      renderer.setRenderTarget(target);
    }
    const programs = new Set<{ isReady: () => boolean }>();
    const textures = new Set<THREE.Texture>();
    for (const material of materials) {
      const { currentProgram } = renderer.properties.get(material) as { currentProgram?: { isReady: () => boolean } };
      if (currentProgram) programs.add(currentProgram);
      const values = material instanceof THREE.ShaderMaterial
        ? Object.values(material.uniforms).map(uniform => uniform.value)
        : Object.values(material);
      for (const value of values) if (value instanceof THREE.Texture && value.image && !value.isRenderTargetTexture) textures.add(value);
    }
    while (current() && !this.removed && !signal?.aborted && [...programs].some(p => !p.isReady())) {
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    }
    // a 2048² car skin and its mipmaps a frame (a few ms on a laptop); the far and middle
    // models' small pictures several to a frame, else a fleet of them took a frame each
    let pixels = 0;
    for (const texture of textures) {
      if (this.removed || signal?.aborted) return;
      if (!current()) break;
      const state = renderer.properties.get(texture) as { __version?: number };
      if (state.__version === texture.version) continue;
      const image = texture.image as { width?: number; height?: number };
      const size = (image.width ?? 2048) * (image.height ?? 2048);
      if (pixels && pixels + size > 2048 * 2048) {
        await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
        if (this.removed || signal?.aborted) return;
        if (!current()) break;
        pixels = 0;
      }
      renderer.initTexture(texture);
      pixels += size;
    }
    if (pixels) await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    if (!current()) return this.prepareObject(object, signal);
  }

  /**
   * A render target to compile against: three makes a linear-output variant of a shader for
   * any render target and an sRGB one for the canvas, and the scene only draws off screen.
   */
  private compileTarget() {
    return this.gpuWarmTarget ??= new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false });
  }

  /**
   * The first draw of a skinned surface with many finishes, long before it is seen: its buffers and
   * shaders one finish at a time, a triangle each. Resolves to whether it was all drawn.
   */
  async prepareSkinnedDraw(surface: THREE.SkinnedMesh<THREE.BufferGeometry, THREE.Material[]>) {
    const { geometry } = surface, { start, count } = geometry.drawRange;
    for (const finish of surface.material) {
      const proxy = new THREE.SkinnedMesh(geometry, finish);
      proxy.frustumCulled = false;
      proxy.bindMode = surface.bindMode;
      proxy.bind(surface.skeleton, surface.bindMatrix);
      await this.prepareObject(proxy);
      if (this.removed || this.contextLost) return false;
      this.syncWarmLights();
      const previous = this.renderer.getRenderTarget();
      try {
        this.renderer.setRenderTarget(this.compileTarget());
        geometry.setDrawRange(0, 3);
        this.gpuWarmScene.add(proxy);
        this.renderer.render(this.gpuWarmScene, this.sceneCamera);
      } finally {
        this.gpuWarmScene.remove(proxy);
        geometry.setDrawRange(start, count);
        this.renderer.setRenderTarget(previous);
      }
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    }
    return true;
  }

  /** compile() links programs but leaves geometry uploads for first use.
   * Submit the shared body and wheel buffers under the loading screen. `minVertices` 0: every
   * mesh, a draw of each being the driver's first sight of its shader with those buffers. */
  prepareTrafficBuffers(model: THREE.Object3D, minVertices = 1000) {
    if (this.removed || this.contextLost) return;
    const meshes: THREE.Mesh[] = [];
    model.traverseVisible(child => {
      if (child instanceof THREE.Mesh && child.geometry.attributes.position?.count >= minVertices) meshes.push(child);
    });
    if (!meshes.length) return;
    this.syncWarmLights();
    const previous = this.renderer.getRenderTarget();
    try {
      this.renderer.setRenderTarget(this.compileTarget());
      for (let i = 0; i < meshes.length; i += WARM_BATCH_SIZE) {
        this.warmBatch.render(this.renderer, this.gpuWarmScene, this.sceneCamera, meshes, i, Math.min(i + WARM_BATCH_SIZE, meshes.length));
      }
    } finally {
      this.renderer.setRenderTarget(previous);
    }
  }

  /**
   * What an object is painted, without the sun, shade or haze on it, drawn into `target` a view at a
   * time. It is drawn by the very shaders the scene has for it (prepareObject first), under an even
   * white light, so nothing new is linked. `finish`: values for the materials' own uniforms, by name.
   */
  drawPlain(object: THREE.Object3D, target: THREE.WebGLRenderTarget, camera: THREE.Camera, views: readonly PlainView[]) {
    if (this.removed || this.contextLost) return false;
    const renderer = this.renderer;
    this.syncWarmLights(true);
    const lights = this.gpuWarmLights.map(light => ({ light, intensity: light.intensity, color: light.color.clone(),
      ground: (light as THREE.HemisphereLight).groundColor?.clone() }));
    let even: THREE.Light | undefined;
    for (const { light } of lights) {
      const sky = light as THREE.HemisphereLight;
      light.intensity = 0;
      if (!sky.isHemisphereLight) continue;
      even ??= sky;
      sky.color.setScalar(1);
      sky.groundColor.setScalar(1);
    }
    const uniforms = new Set<Record<string, THREE.IUniform>>();
    object.traverse(part => {
      if (!(part instanceof THREE.Mesh)) return;
      for (const material of Array.isArray(part.material) ? part.material : [part.material]) {
        const own = (renderer.properties.get(material) as { uniforms?: Record<string, THREE.IUniform> }).uniforms;
        if (own) uniforms.add(own);
      }
    });
    const changed = new Map<THREE.IUniform, unknown>();
    const { uCameraPos, uFogNear, uFogFar } = this.uniforms;
    const eye = uCameraPos.value.clone(), fog = [uFogNear.value, uFogFar.value];
    const parent = object.parent, bound = renderer.getRenderTarget(), autoClear = renderer.autoClear;
    try {
      this.gpuWarmScene.add(object);
      renderer.autoClear = false;
      uFogNear.value = 1e6;
      uFogFar.value = 2e6;
      for (const view of views) {
        for (const own of uniforms) for (const [name, value] of Object.entries(view.finish)) {
          if (!own[name]) continue;
          if (!changed.has(own[name])) changed.set(own[name], own[name].value);
          own[name].value = value;
        }
        view.aim();
        if (even) even.intensity = Math.PI * view.light;
        uCameraPos.value.copy(camera.position);
        target.viewport.set(view.x, view.y, view.width, view.height);
        target.scissor.copy(target.viewport);
        target.scissorTest = true;
        renderer.setRenderTarget(target);
        renderer.render(this.gpuWarmScene, camera);
      }
    } finally {
      this.gpuWarmScene.remove(object);
      parent?.add(object);
      for (const [uniform, value] of changed) uniform.value = value;
      for (const { light, intensity, color, ground } of lights) {
        light.intensity = intensity;
        light.color.copy(color);
        if (ground) (light as THREE.HemisphereLight).groundColor.copy(ground);
      }
      uCameraPos.value.copy(eye);
      [uFogNear.value, uFogFar.value] = fog;
      renderer.autoClear = autoClear;
      renderer.setRenderTarget(bound);
    }
    return true;
  }

  /** Empty the whole of `target`: no colour, nothing covered. */
  clearPlain(target: THREE.WebGLRenderTarget) {
    if (this.removed || this.contextLost) return;
    const renderer = this.renderer, bound = renderer.getRenderTarget();
    const color = renderer.getClearColor(new THREE.Color()), alpha = renderer.getClearAlpha();
    target.viewport.set(0, 0, target.width, target.height);
    target.scissorTest = false;
    renderer.setRenderTarget(target);
    renderer.setClearColor(0x000000, 0);
    renderer.clear(true, true, false);
    renderer.setClearColor(color, alpha);
    renderer.setRenderTarget(bound);
  }

  /** The pixels of a half-float `target`, as they lie in it, once the graphics card has them. */
  async readPlain(target: THREE.WebGLRenderTarget) {
    const pixels = new Uint16Array(target.width * target.height * 4);
    await this.renderer.readRenderTargetPixelsAsync(target, 0, 0, target.width, target.height, pixels);
    return pixels;
  }

  /** Submit shader links, then poll on subsequent frames instead of blocking the first draw. */
  private linkPrograms(scene: THREE.Object3D) {
    const renderer = this.renderer;
    if (!renderer.extensions.has('KHR_parallel_shader_compile')) return [];
    try {
      this.syncWarmLights(true);
      const materials = renderer.compile(scene, this.sceneCamera, this.gpuWarmScene);
      return [...materials].flatMap(material => {
        const { currentProgram } = renderer.properties.get(material) as { currentProgram?: { isReady: () => boolean } };
        return currentProgram ? [currentProgram] : [];
      });
    } catch (error) {
      console.warn('Could not prepare map shaders before drawing', error);
      return [];
    }
  }

  /**
   * Submit the shaders an object will draw with, linked in parallel against the scene's own
   * (off-screen) variant: a layer shows the object once these are ready, and the first draw
   * does not stall on a compile. None (no parallel linking): the first draw compiles them.
   */
  prepareShaders(object: THREE.Object3D) {
    const target = this.renderer.getRenderTarget();
    try {
      this.renderer.setRenderTarget(this.compileTarget());
      return this.linkPrograms(object);
    } finally {
      this.renderer.setRenderTarget(target);
    }
  }

  startupUploadsPending() {
    return this.gpuWarmQueue.length > 0 || this.gpuWarmFence != null;
  }

  startupProgramsReady() {
    if (this.contextLost) return false;
    this.startupPreparation ??= this.prepareStartupPrograms();
    return this.startupPreparation.next().done === true;
  }

  private *prepareStartupPrograms() {
    const renderer = this.renderer;
    const textures = new Set<THREE.Texture>();
    const programs = new Set<{ isReady: () => boolean }>();
    const target = renderer.getRenderTarget();
    try {
      renderer.setRenderTarget(this.compileTarget());
      for (const material of renderer.compile(this.scene, this.sceneCamera)) {
        const { currentProgram } = renderer.properties.get(material) as { currentProgram?: { isReady: () => boolean } };
        if (currentProgram) programs.add(currentProgram);
        const values = material instanceof THREE.ShaderMaterial
          ? Object.values(material.uniforms).map(uniform => uniform.value)
          : Object.values(material);
        for (const value of values) {
          if (value instanceof THREE.Texture && value.image && !value.isRenderTargetTexture) textures.add(value);
        }
      }
    } catch (error) {
      console.warn('Could not prepare the first map frame', error);
      return;
    } finally {
      renderer.setRenderTarget(target);
    }
    // the sun's shadow map and the shaders that draw into it
    try {
      for (const program of this.sunShadow.prepare(renderer, this.world.root)) programs.add(program);
      for (const program of this.nearShadow.prepare(renderer, this.world.root)) programs.add(program);
    } catch (error) {
      console.warn('Could not prepare the shadow map', error);
    }
    yield;
    // the off-screen frame and its passes, so the first frame shown does not make them
    try {
      this.postFx.prepare(renderer);
    } catch (error) {
      console.warn('Could not prepare the frame passes', error);
    }
    yield;
    // Linking does not upload textures. Spread the transfers over loader frames.
    for (const texture of textures) {
      const state = renderer.properties.get(texture) as { __version?: number };
      if (state.__version === texture.version) continue;
      renderer.initTexture(texture);
      yield;
    }
    while ([...programs].some(program => !program.isReady())) yield;
  }
  /** Leave burst streaming once the chase cam has settled. */
  endStreamBurst() { this.streamBurst = false; }
  /** Camera blends (intro fly-in, M open/close): starve uploads so the lerp doesn't hitch. */
  setStreamCalm(on: boolean) {
    this.streamCalm = on;
    if (on) this.streamBurst = false;
  }
  /** Drive M-map / overview blend: screen streaming even while pitch is mid-lerp. */
  setScreenStream(on: boolean) {
    this.screenStream = on;
  }
  /** Tiles + GPU uploads done around a point (not only the current camera). */
  areTilesLoadedAround(at: [number, number], radius = this.loadRadius) {
    if (!this.world.loadedAround(at, radius)) return false;
    let warming = false;
    for (const group of this.world.groupsAround(at, radius)) group.traverse(o => {
      if (o instanceof THREE.Mesh && this.meshWarming(o)) warming = true;
    });
    return !warming;
  }

  /**
   * 0…1: how much of the boot disc (look, short flight, map pan) is built and on the GPU.
   * Before a landing map only the part it shows counts: the rest goes on behind it.
   */
  startupShare(at: [number, number]) {
    const full = this.world.bootFullRadius || 1600;
    const lite = Math.max(full, this.world.bootLiteRadius || full);
    const landing = this.world.startFullRadius < full;
    return this.world.loadShare(at, landing ? Math.min(lite, this.world.bootMapRadius) : lite,
      Math.min(full, this.world.startFullRadius), mesh => this.meshWarming(mesh));
  }

  /**
   * 0…1: the streets round a spot in full detail as far as driving keeps them so, at any quality.
   * The rest of what the map shows goes on building behind the haze.
   */
  detailShare(at: [number, number]) {
    const full = NEAR_DETAIL_M;
    return this.world.loadShare(at, full, full, mesh => this.meshWarming(mesh));
  }

  /** The loader can show the city: the boot disc is built and its buffers are on the GPU. */
  bootReady(at: [number, number]) {
    return this.startupShare(at) >= 0.999;
  }

  private meshWarming(mesh: THREE.Mesh) {
    return this.gpuWarmLayers.has(mesh) || this.gpuWarmSubmitted.includes(mesh);
  }

  /** Load a transfer destination while keeping the old camera and car visible. */
  private flightStream: { at: LngLat; radius: number; visualOnly: true; heading?: number } | null = null;
  /** A fast camera turn exposes a new sector of the city and the combat group together. */
  private fastTurn = false;
  get flightTurning() { return this.fastTurn; }
  private flightView = 0;
  private lastViewBearing = NaN;
  private lastViewPitch = NaN;
  /** when the view from the ground last turned (performance.now) */
  private turnedAt = -Infinity;
  private readonly flightResolution = new FlightResolution();
  /** High and Ultra never give up smoothing, resolution or distance unasked (GraphicsLook.whole) */
  private wholeLook = false;
  /** whether this look takes four samples a pixel at its best (GraphicsLook.multisample) */
  private multisampleLook = true;
  private pixelRatio = 1;
  private readonly resizeScratch = new THREE.Vector2();
  /** share of the canvas resolution the scene is drawn at (FlightResolution) */
  private renderScale = 1;
  /** share kept of the distance the haze is pushed out in flight (FlightResolution, eased) */
  private flightHaze = 1;
  /** the haze over the land that is ready, and the sky come down to its edge (haze.ts) */
  private readonly hazeEdge = new HazeEdge();
  private readonly skyEdge = new SkyEdge();
  private edgeClock = 0;
  private edgeLandAt = -Infinity;
  /** the camera sees at least this far, m: as the game asks (setMinimumViewDistance), and past the haze */
  private minFar = 0;
  private hazePlane = 0;
  private busyFrame = false;
  /** Metres beyond the base haze, used for rendering and streaming only. */
  private extraReach = 0;
  /**
   * The far edge of the haze as the settings put it, before a slow frame pulls it in
   * (flightHaze): what can be seen and shot must not depend on the frame rate.
   */
  private sightFar = 1600;
  /**
   * extraReach as drawn now: the quality setting's extra metres go with the haze steps of a slow frame
   * (on the ground too). Low quality's shorter haze is for the street: in flight, where the land below
   * is all there is to see, it fades away (a slow machine still pulls the haze in by flightHaze).
   */
  private reachNow() { return this.extraReach > 0 ? this.extraReach * this.flightHaze : this.extraReach * (1 - this.flightView); }
  private hazeClock = 0;
  /** the haze a little nearer over a dense downtown, a little further over open land (densityReach.ts) */
  readonly densityReach = new DensityReach();
  private densityAt = 0;
  private densityClock = 0;

  setFlightView(amount: number) { this.flightView = amount; }

  setFlightStream(at: LngLat | null, heading?: number) {
    this.flightStream = at ? { at, radius: 1800, visualOnly: true, heading } : null;
  }

  setStreamDestination(at: LngLat | null, radius = this.loadRadius) {
    this.streamDestination = at ? { at: [...at], radius } : undefined;
    this.triggerRepaint();
  }

  /** The entire visible map, also used to distribute activities. */
  visibleGroundBounds() { return this.screenGroundBounds(); }

  /** Ground lng/lat rectangle under the screen corners (top-down map streaming). */
  private screenGroundBounds(): { west: number; south: number; east: number; north: number } | null {
    const s = this.camera.state;
    const elev = s.elevation;
    // A corner's ray that runs near the horizon (M pressed in flight, the view still tilted)
    // meets the ground hundreds of km off, or never: no corner counts further than `reach`
    // from the view centre. Unbounded, the rectangle took in millions of tiles and the
    // page hung listing them.
    const above = Math.max(0, this.camera.cameraAltitude() - elev);
    const reach = Math.max(6000, above * 3);
    const dLat = reach / METERS_PER_DEGREE;
    const dLng = dLat / Math.max(0.05, Math.cos(s.center[1] * Math.PI / 180));
    const clamp = (v: number, mid: number, d: number) => Math.min(mid + d, Math.max(mid - d, v));
    // A map opened from a jet has the jet's height for its own. The ground lies far below that and more
    // of it is on screen: tiles along the edge were taken for hidden and left a strip of sky.
    const middle = this.groundAt(s.center, null);
    let west = Infinity, east = -Infinity, south = Infinity, north = -Infinity, hits = 0, beyond = false;
    for (const [x, y] of [[0, 0], [s.width, 0], [s.width, s.height], [0, s.height]] as [number, number][]) {
      let ll = this.camera.unproject(x, y, elev);
      const ground = ll && (this.groundAt(ll, null) ?? middle);
      if (ground != null && ground < elev) ll = this.camera.unproject(x, y, ground);
      if (!ll || !Number.isFinite(ll[0]) || !Number.isFinite(ll[1])) { beyond = true; continue; }
      hits++;
      west = Math.min(west, clamp(ll[0], s.center[0], dLng));
      east = Math.max(east, clamp(ll[0], s.center[0], dLng));
      south = Math.min(south, clamp(ll[1], s.center[1], dLat));
      north = Math.max(north, clamp(ll[1], s.center[1], dLat));
    }
    if (beyond) {
      // the horizon is on screen: everything within reach may be in view
      west = s.center[0] - dLng; east = s.center[0] + dLng;
      south = s.center[1] - dLat; north = s.center[1] + dLat;
      hits = 4;
    }
    if (hits < 3 || !(east > west) || !(north > south)) return this.lastScreenBounds;
    this.lastScreenBounds = { west, south, east, north };
    return this.lastScreenBounds;
  }

  /** GeoJSON features of a tile layer near the view (all loaded layers, incl. poi…). */
  features(layer: string, focus: LngLat = this.camera.state.center): GeoFeature[] {
    return this.world.features(layer, focus);
  }

  /** Layer names present in loaded tiles: everything we can visualise later. */
  sourceLayers() { return this.world.layerNames(); }

  // ---- camera -------------------------------------------------------------
  jumpTo(options: { center?: LngLatLike; zoom?: number; pitch?: number; bearing?: number; elevation?: number }) {
    const s = this.camera.state;
    this.pendingZoom = null;
    this.lastRestFrame = -Infinity;
    if (options.center) s.center = toLngLat(options.center);
    if (options.zoom != null) s.zoom = options.zoom;
    if (options.pitch != null) s.pitch = Math.min(this.maxPitch, Math.max(0, options.pitch));
    if (options.bearing != null) s.bearing = wrapDegrees(options.bearing);
    if (options.elevation != null) s.elevation = options.elevation;
    this.emit('move', {});
    this.triggerRepaint();
    return this;
  }
  /** how dark it is now: 0 day … 1 night */
  nightLevel() { return this.lighting?.night ?? 0; }
  /** Toward the sun, and how much of its light (and so of every shadow) reaches the streets: 0 by night. */
  shadowSun(): { readonly dir: readonly [number, number, number]; readonly share: number } {
    const sun = this.lighting?.sunPos ?? null;
    // (every car asks, every frame: worked out again only when the sun has moved)
    if (this.shadowLight?.sun !== sun) {
      this.shadowLight = sun ? { sun, dir: skyDirection(sun), share: sunReach(sun.altitude) } : { sun, dir: [0, 1, 0], share: 0 };
    }
    return this.shadowLight!;
  }
  private shadowLight?: { sun: Lighting['sunPos'] | null; dir: [number, number, number]; share: number };
  isDark() { return this.nightLevel() >= 0.45; }
  /** metres from the camera to the point it looks at (the car while driving): where we 'hear' from */
  cameraRange() { this.camera.update(); return this.camera.cameraToCenterDistance / Math.max(1e-9, this.camera.pixelsPerMeter); }
  getCenter() { const [lng, lat] = this.camera.state.center; return { lng, lat }; }
  getZoom() { return this.camera.state.zoom; }
  getPitch() { return this.camera.state.pitch; }
  getBearing() { return this.camera.state.bearing; }
  getCanvas() { return this.canvas; }
  /**
   * The canvas size in CSS pixels, as last laid out. Per-frame HUD code reads this instead
   * of canvas.clientWidth: that read, after the frame's style writes, forced a layout each time.
   */
  viewSize() { return { width: this.camera.state.width, height: this.camera.state.height }; }
  hudBounds: Pick<DOMRect, 'top' | 'bottom' | 'left' | 'right'>[] = [];
  getCanvasContainer() { return this.container; }
  getContainer() { return this.container; }

  /** Screen point of a place on the ground; where no tile is in yet, at the view centre's height (not sea level). */
  project(p: LngLatLike, height?: number) {
    this.camera.update();
    const [lng, lat] = toLngLat(p);
    const altitude = height ?? this.groundAt([lng, lat]) ?? this.camera.state.elevation;
    return this.camera.project(lng, lat, altitude);
  }
  unproject(point: { x: number; y: number } | [number, number]) {
    this.camera.update();
    const [x, y] = Array.isArray(point) ? point : [point.x, point.y];
    let hit = this.camera.unproject(x, y) ?? this.camera.state.center;
    // the plane at the centre's height misses on hills: walk the hit onto the terrain
    for (let i = 0; i < 8; i++) {
      const ground = this.groundAt(hit);
      if (ground == null) break;
      const next = this.camera.unproject(x, y, ground);
      if (!next) break;
      const moved = Math.hypot(next[0] - hit[0], next[1] - hit[1]);
      // damped, so steep views settle instead of bouncing between two slopes
      hit = [hit[0] + (next[0] - hit[0]) * 0.7, hit[1] + (next[1] - hit[1]) * 0.7];
      if (moved < 1e-7) break; // ≈ 1 cm
    }
    return { lng: hit[0], lat: hit[1] };
  }

  setMinimumViewDistance(meters: number) {
    if (this.minFar === meters) return;
    this.minFar = meters;
    this.camera.state.minFarMeters = Math.max(meters, this.hazePlane);
    this.triggerRepaint();
  }

  /** Find the first façade, ground, or airborne target along the cursor's camera ray. */
  pickScreen(x: number, y: number, ufo?: UfoPose, aimDistance?: number,
    aircraft: { id: string; position: [number, number]; heading?: number; pose: { altitude: number; pitch?: number; roll?: number } }[] = [],
    walkers?: (from: LngLat, altitude: number, ray: { e: number; n: number; u: number }, max: number) => number | null,
    coins?: (from: LngLat, altitude: number, ray: { e: number; n: number; u: number }, max: number) => number | null):
    { point: [number, number]; altitude: number; wall: boolean; air?: boolean; aircraftId?: string; coin?: { point: LngLat; altitude: number } } {
    this.camera.update();
    const cam = this.camera;
    const nx = (x / cam.state.width) * 2 - 1;
    const ny = 1 - (y / cam.state.height) * 2;
    const a = new THREE.Vector4(nx, ny, -1, 1).applyMatrix4(cam.invViewProj);
    const b = new THREE.Vector4(nx, ny, 1, 1).applyMatrix4(cam.invViewProj);
    a.divideScalar(a.w);
    b.divideScalar(b.w);
    const from: [number, number] = [lngFrom01(a.x / cam.worldSize), latFrom01(a.y / cam.worldSize)];
    const fromAlt = a.z;
    const cos = Math.cos(from[1] * Math.PI / 180);
    const toLng = lngFrom01(b.x / cam.worldSize);
    const toLat = latFrom01(b.y / cam.worldSize);
    let de = (toLng - from[0]) * METERS_PER_DEGREE * cos;
    let dn = (toLat - from[1]) * METERS_PER_DEGREE;
    let du = b.z - a.z;
    const span = Math.hypot(de, dn, du) || 1;
    let airHit = null;
    let aircraftId: string | undefined;
    const ray = { e: de / span, n: dn / span, u: du / span };
    if (ufo) {
      const center = eastNorth(from, ufo.position);
      airHit = intersectUfo({ e: 0, n: 0, u: fromAlt }, ray,
        { e: center.east, n: center.north, u: ufo.altitude });
      if (airHit != null) aircraftId = UFO_ID;
    }
    for (const plane of aircraft) {
      const d = eastNorth(from, plane.position);
      const hit = walkerHitRay(FIGHTER_ID, { e: -d.east, n: -d.north, u: fromAlt - plane.pose.altitude }, ray,
        plane.heading ?? 0, plane.pose.pitch ?? 0, 0.1, airHit ?? 2400, 0, plane.pose.roll);
      if (hit != null && (airHit == null || hit < airHit)) { airHit = hit; aircraftId = plane.id; }
    }
    const walker = walkers?.(from, fromAlt, ray, Math.min(airHit ?? 2400, aimDistance ?? 1400));
    if (walker != null && (airHit == null || walker < airHit)) { airHit = walker; aircraftId = undefined; }
    const airReach = airHit != null && airHit <= 2400 ? Math.max(0.1, airHit) : null;
    const reach = airReach ?? aimDistance ?? 220;
    const s = reach / span;
    const to: [number, number] = [
      from[0] + (de * s) / (METERS_PER_DEGREE * Math.max(0.05, cos)),
      from[1] + (dn * s) / METERS_PER_DEGREE,
    ];
    const toAlt = fromAlt + du * s;
    // The ground first, then the buildings only up to it: the ray went on under the ground
    // and took a house behind the aim point for a wall, so every shot at the ground near
    // houses flew into the house (fields have none behind, and worked)
    const ground = this.pickGround(from, fromAlt, to, toAlt);
    const stop = ground ? Math.min(1, ground.t + 0.5 / reach) : 1;
    const wall = this.raycastBuildings(from, fromAlt,
      [from[0] + (to[0] - from[0]) * stop, from[1] + (to[1] - from[1]) * stop], fromAlt + (toAlt - fromAlt) * stop, false);
    let pickup: { coin: { point: LngLat; altitude: number } } | undefined;
    if (coins) {
      let limit = (ground?.t ?? 1) * reach;
      if (wall) {
        const d = eastNorth(from, wall.point);
        limit = Math.min(limit, d.east * ray.e + d.north * ray.n + (wall.altitude - fromAlt) * ray.u);
      }
      const t = coins(from, fromAlt, ray, limit);
      if (t != null) pickup = { coin: {
        point: [from[0] + t * ray.e / (METERS_PER_DEGREE * Math.max(0.05, cos)), from[1] + t * ray.n / METERS_PER_DEGREE],
        altitude: fromAlt + t * ray.u,
      } };
    }
    if (wall) return { point: wall.point, altitude: wall.altitude, wall: true, ...pickup };
    if (ground) return { point: ground.point, altitude: ground.altitude, wall: false, ...pickup };
    if (airReach != null || aimDistance != null || du > 0) return { point: to, altitude: toAlt, wall: false, air: true, aircraftId: airReach == null ? undefined : aircraftId, ...pickup };
    const g = this.unproject([x, y]);
    const altitude = this.groundAt([g.lng, g.lat]) ?? cam.state.elevation;
    return { point: [g.lng, g.lat], altitude, wall: false, ...pickup };
  }

  /**
   * Where a ray from → to first meets the ground (t along it, 0..1), walking it in 24 steps.
   * Plane unproject misses / returns null on steep near-car aims (the gun needs to pitch
   * below horizontal to hit the kerb).
   */
  pickGround(from: [number, number], fromAlt: number, to: [number, number], toAlt: number, includeWater = false): { point: [number, number]; altitude: number; t: number } | null {
    const surface = (point: [number, number]) => {
      const ground = this.groundAt(point);
      const water = includeWater ? this.waterLevelAt(point) : null;
      return water == null ? ground : Math.max(ground ?? -Infinity, water);
    };
    let prevAlt = fromAlt;
    let prevG = surface(from);
    for (let i = 1; i <= 24; i++) {
      const t = i / 24;
      const p: [number, number] = [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t];
      const rayAlt = fromAlt + (toAlt - fromAlt) * t;
      const g = surface(p);
      if (g == null) { prevAlt = rayAlt; prevG = g; continue; }
      const above = prevG == null || prevAlt >= prevG - 0.4;
      const below = rayAlt <= g + 0.15;
      if (above && below) {
        // interpolate the crossing for a stable aim height
        const a0 = prevAlt - (prevG ?? g), a1 = rayAlt - g;
        const u = Math.abs(a0 - a1) < 1e-6 ? 1 : Math.max(0, Math.min(1, a0 / (a0 - a1)));
        const hit: [number, number] = [
          (from[0] + (to[0] - from[0]) * ((i - 1) / 24)) * (1 - u) + p[0] * u,
          (from[1] + (to[1] - from[1]) * ((i - 1) / 24)) * (1 - u) + p[1] * u,
        ];
        const alt = surface(hit) ?? g;
        return { point: hit, altitude: alt, t: (i - 1 + u) / 24 };
      }
      prevAlt = rayAlt;
      prevG = g;
    }
    return null;
  }

  /**
   * Key T released (at: the key event's own time): a tap goes back to the local time (a tap of Shift+T
   * does nothing), a hold leaves the clock where it got to.
   */
  private timeKeyUp(at = performance.now()) {
    const hold = this.timeHold;
    this.timeHold = null;
    this.timeTap = null;
    if (hold?.back && !hold.last) return;
    if (hold && !hold.last) {
      this.timeTap = { up: at, before: hold.before };
      this.setTimeMode('real');
    } else if (hold) this.sayHeldTime();
  }

  /** Double tap of T: the next preset after the sky the first tap found (on round the presets if it was one). */
  private nextTimePreset(before: { mode: TimeMode | 'held'; at: number }) {
    const i = TIME_PRESETS.indexOf(before.mode as typeof TIME_PRESETS[number]);
    if (i >= 0) return TIME_PRESETS[(i + 1) % TIME_PRESETS.length];
    // the real or a held clock: the preset that comes soonest after it (a quarter of an hour on, not the one just reached)
    const [lng, lat] = this.camera.state.center;
    let best: typeof TIME_PRESETS[number] = 'day';
    let soonest = Infinity;
    for (const preset of TIME_PRESETS) {
      for (const day of [-1, 0, 1]) {
        const ahead = timeFor(preset, new Date(before.at + day * 86400000), lat, lng).getTime() - before.at;
        if (ahead > 15 * 60000 && ahead < soonest) { soonest = ahead; best = preset; }
      }
    }
    return best;
  }

  /** While T is held the clock runs on from the time shown, TIME_HOLD_RATE times faster than real (frame by frame, see TIME_HOLD_FRAME_MS); Shift+T, back. */
  private advanceHeldTime(now: number) {
    const hold = this.timeHold;
    if (!hold || now - hold.down < TIME_HOLD_DELAY_MS) return;
    if (!hold.last) {
      const [lng, lat] = this.camera.state.center;
      // from where the sky is now, a roll in progress included
      this.modeDate = this.shownTime(lat, lng);
      this.timeRoll = null;
      this.timeMode = 'held';
      hold.last = hold.down + TIME_HOLD_DELAY_MS;
    }
    this.modeDate = new Date(this.modeDate!.getTime() + (hold.back ? -1 : 1) * Math.min(TIME_HOLD_FRAME_MS, now - hold.last) * TIME_HOLD_RATE);
    hold.last = now;
    if (Math.floor(this.modeDate.getTime() / TIME_HOLD_STEP) !== this.timeHoldSaid) this.sayHeldTime();
  }

  /** The clock runs with T held (the clocks on screen then follow it every frame). */
  clockRunning() {
    return !!this.timeHold?.last;
  }

  /** The time shown on the clocks: while T is held, in whole steps of TIME_HOLD_STEP. */
  private clockTime(lat: number, lng: number) {
    const at = this.shownTime(lat, lng);
    return this.timeMode === 'held' ? new Date(Math.floor(at.getTime() / TIME_HOLD_STEP) * TIME_HOLD_STEP) : at;
  }

  /** The held clock in the message line, once a step (off the map it is the only clock in sight). */
  private sayHeldTime() {
    const [lng, lat] = this.camera.state.center;
    const at = this.clockTime(lat, lng);
    this.timeHoldSaid = at.getTime() / TIME_HOLD_STEP;
    this.emit('timemode', { mode: 'held', clock: placeClock(at, lat, lng) });
  }

  /** Lock the sky to a mode (`real` follows the clock). */
  setTimeMode(mode: TimeMode) {
    const [lng, lat] = this.camera.state.center;
    const from = this.shownTime(lat, lng).getTime();
    this.timeMode = mode;
    this.modeDate = mode === 'real' ? null : timeFor(mode, new Date(), lat, lng);
    // where the clock goes (?time= included), said as soon as the roll starts
    this.timeRoll = null;
    const target = this.shownTime(lat, lng);
    // the short way round the clock: back from midday to morning, on from evening to night
    let to = target.getTime();
    while (to - from > 43200000) to -= 86400000;
    while (from - to > 43200000) to += 86400000;
    this.timeRoll = Math.abs(to - from) > 60000 ? { from, to, start: performance.now() } : null;
    this.lightClock = 0;
    this.emit('timemode', { mode: this.timeMode, clock: placeClock(target, lat, lng) });
    this.triggerRepaint();
    return this.timeMode;
  }

  /** Where the player car is; buildings between it and the camera become see-through. Null turns it off. */
  setFocusCar(at: [number, number] | null, altitude = 0, heading = 0) {
    this.focusCar = at ? { at: [...at], altitude, heading } : null;
    if (at) this.landingAt = null;
  }

  /** The spot picked on the map before the drive: its streets come up in full detail meanwhile. */
  landingAt: [number, number] | null = null;

  private placeHeadlights(lamps: FocusLamps | FocusLamps[]) {
    const u = this.uniforms;
    const pairs = Array.isArray(lamps) ? lamps : [lamps];
    u.uHeadCount.value = Math.min(MAX_HEADLIGHT_PAIRS, pairs.length);
    for (let i = 0; i < u.uHeadCount.value; i++) {
      const { offset, up, separation, heading, dip, rangeScale, power, narrow } = pairs[i];
      u.uHeadPos.value[i].set(offset.e, up, -offset.n).add(u.uCar.value);
      u.uHeadSide.value[i].set(separation.e, separation.u, -separation.n);
      const flat = Math.cos(dip);
      u.uHeadDir.value[i].set(Math.sin(heading) * flat, -Math.sin(dip), -Math.cos(heading) * flat);
      u.uHeadShape.value[i].set(rangeScale ?? 1, power ?? 1, narrow ?? 0);
    }
  }

  toggleHeadlights() {
    this.headlightsEnabled = !this.headlightsEnabled;
    this.triggerRepaint();
  }

  /** First building hit along a shot (like CityBuildings.shoot); `mark` leaves a bullet hole, `holeScale` times the usual size. */
  /** `bullets`: machine-gun fire, which goes through a fence and leaves it standing (anything heavier breaks the bay it hits). */
  raycastBuildings(from: [number, number], fromAlt: number, to: [number, number], toAlt: number, mark = false, holeScale = 1, scorch = 0, bullets = false, treeForce?: number): { point: [number, number]; altitude: number; glass?: boolean; normal?: [number, number, number]; building?: BuildingHit } | null {
    const exaggeration = this.exaggeration;
    const hit = this.world.raycastBuildings(from, fromAlt, to, toAlt, exaggeration);
    // a tree in front of the wall breaks on the trunk (a spruce, on a cone); a lamp goes down
    const prop = this.world.raycastProps(from, fromAlt, to, toAlt, exaggeration, 0, false, bullets);
    // bus-shelter glass panes shatter instead of taking a wall hole
    const glass = this.world.raycastGlass(from, fromAlt, to, toAlt, exaggeration);
    const dx = to[0] - from[0], dy = to[1] - from[1];
    const denom = dx * dx + dy * dy;
    const wallT = !hit ? Infinity : denom ? ((hit.point[0] - from[0]) * dx + (hit.point[1] - from[1]) * dy) / denom
      : (hit.altitude - fromAlt) / (toAlt - fromAlt);
    const propT = prop?.t ?? Infinity;
    const glassT = glass?.t ?? Infinity;
    if (glassT < wallT && glassT < propT) {
      if (mark) {
        if (this.world.shatterGlass(glass!)) this.emit('glassbreak', { point: glass!.point });
        this.triggerRepaint();
      }
      return { point: glass!.point, altitude: glass!.altitude, glass: true };
    }
    if (prop && propT < wallT) {
      if (mark) {
        const fell = prop.live.data.vegetation.fell;
        const kind = fell[prop.index];
        const height = fell[prop.index + 4];
        const base = fell[prop.index + 3] * exaggeration;
        const snap = kind === PROP_KIND.tree ? treeSnap(prop.altitude - base, height, fell[prop.index + 6], holeScale, scorch, treeForce) : null;
        if (this.world.topple(prop, performance.now(), 0, true, snap) >= 50) this.emit('topple', { point: prop.point });
        this.triggerRepaint();
      }
      return { point: prop.point, altitude: prop.altitude };
    }
    if (hit && mark) {
      this.addHole(hit.point, hit.altitude, hit.normal, holeScale);
      if (scorch > 0) this.addScorch(hit.point, hit.altitude, hit.normal, scorch);
      const wall = Math.abs(hit.normal[1]) < 0.5;
      this.onDamage?.({ kind: 'surface', at: hit.point, altitude: hit.altitude, normal: hit.normal, hole: holeScale, scorch, wall: wall ? true : undefined });
      if (wall && this.addBrokenPane(hit.point, hit.altitude, hit.normal)) return { ...hit, glass: true };
    }
    return hit;
  }

  /** Check a fast taxiing jet's nose or wing. A tree or pole must not hide a solid obstacle. */
  taxiProbeBlocked(from: LngLat, to: LngLat, altitude: number, heading: number, speed: number,
    knocked: (kind: number, height: number) => void) {
    const exag = this.exaggeration;
    if (this.world.raycastBuildings(from, altitude, to, altitude, exag)
      || this.world.raycastGlass(from, altitude, to, altitude, exag)) return true;
    let prop = this.world.raycastProps(from, altitude, to, altitude, exag);
    while (prop) {
      const { index, key } = prop;
      const fell = prop.live.data.vegetation.fell;
      const kind = fell[index];
      if (kind !== PROP_KIND.tree && kind !== PROP_KIND.lamp && kind !== PROP_KIND.railMast) return true;
      // Push along the ground roll even when a swept-back wing makes contact.
      const dirX = Math.sin(heading), dirZ = -Math.cos(heading);
      const side = Math.sign(prop.dirZ * dirX - prop.dirX * dirZ) || prop.side;
      this.world.topple({ ...prop, dirX, dirZ, side }, performance.now(), speed);
      const next = this.world.raycastProps(from, altitude, to, altitude, exag);
      if (next?.key === key) return true; // a stump that cannot be toppled again
      if (kind === PROP_KIND.tree) this.emit('topple', { point: prop.point });
      knocked(kind, fell[index + 4]);
      this.triggerRepaint();
      prop = next;
    }
    return false;
  }

  /**
   * A car moving from → to at `altitude` knocks over the first tree, lamp,
   * statue, bin, or (above ~100 km/h) bus shelter in its way.
   * `speed` is m/s. Returns km/h to shave off, whether a solid was cleared, the fell kind knocked (null: none) and its height (m).
   */
  /** A blast, a flame or a giant's foot at `point`: the fence bays within `radius` (m) go down, away from it. */
  blastFences(point: [number, number], altitude: number, radius: number) {
    if (this.world.blastFences(point, altitude, point, altitude, radius, this.exaggeration)) this.triggerRepaint();
  }

  knockDown(from: [number, number], to: [number, number], altitude: number, halfWidth = 0.9, speed = 0) {
    const cos = Math.cos(from[1] * Math.PI / 180);
    const de = (to[0] - from[0]) * METERS_PER_DEGREE * cos;
    const dn = (to[1] - from[1]) * METERS_PER_DEGREE;
    const dist = Math.hypot(de, dn);
    const steps = Math.max(1, Math.ceil(dist / 1.25));
    let slowKmh = 0;
    let clearedSolid = false;
    let clearedAt: [number, number] | null = null;
    let knocked: number | null = null;
    let height = 0;
    const shelterMin = kmhToMs(FLY_KMH); // bus stops only fly aside above FLY_KMH
    for (let s = 0; s < steps; s++) {
      const t0 = s / steps, t1 = (s + 1) / steps;
      const a: [number, number] = [from[0] + (to[0] - from[0]) * t0, from[1] + (to[1] - from[1]) * t0];
      const b: [number, number] = [from[0] + (to[0] - from[0]) * t1, from[1] + (to[1] - from[1]) * t1];
      const prop = this.world.raycastProps(a, altitude + 0.6, b, altitude + 0.6, this.exaggeration, halfWidth);
      if (!prop) continue;
      const kind = prop.live.data.vegetation.fell[prop.index];
      // below 100: shelter stays a hard wall (buildingsNear); don't tip it
      if (kind === PROP_KIND.shelter && speed < shelterMin) continue;
      slowKmh = this.world.topple(prop, performance.now(), speed);
      knocked = kind;
      height = prop.live.data.vegetation.fell[prop.index + 4];
      if (slowKmh >= 50) this.emit('topple', { point: prop.point });
      if (kind === PROP_KIND.shelter || kind === PROP_KIND.dumpster) { clearedSolid = true; clearedAt = [prop.point[0], prop.point[1]]; }
      break; // one prop per move step — next physics tick can fell another
    }
    if (slowKmh > 0 || clearedSolid) this.triggerRepaint();
    return { slowKmh, clearedSolid, clearedAt, kind: knocked, height };
  }

  /** Repaint every building in an architecture skin (or the city's own look); instant, nothing reloads. */
  setSkin(id: SkinId) {
    const u = this.uniforms;
    if (this.skinId !== id) this.shadowTouched();
    this.skinId = id;
    this.world.setStreetSkin(id);
    u.uSkin.value = SKINS.indexOf(id);
    this.triggerRepaint();
  }

  /**
   * A bullet mark on the ground at `altitude` (a drive height). It lies on the ground as drawn,
   * tilted with it: at the drive height it hung a hand's width over the grass beside a road.
   */
  markGround(point: [number, number], altitude: number, scale = 1, scorch = 0) {
    const REACH = 0.3; // m either side: the slope under the mark
    const cos = Math.cos(point[1] * Math.PI / 180);
    const at = (east: number, north: number) => {
      const drawn = this.drawnGroundAt([point[0] + east / (METERS_PER_DEGREE * cos), point[1] + north / METERS_PER_DEGREE], altitude);
      // (another storey, or a tile not loaded: the height we were given)
      return drawn != null && Math.abs(drawn - altitude) < 0.6 ? drawn : null;
    };
    const centre = at(0, 0);
    const e0 = at(-REACH, 0), e1 = at(REACH, 0), n0 = at(0, -REACH), n1 = at(0, REACH);
    let on = centre ?? altitude;
    let normal: [number, number, number] = [0, 1, 0];
    if (centre != null && e0 != null && e1 != null && n0 != null && n1 != null) {
      const de = (e1 - e0) / (2 * REACH), dn = (n1 - n0) / (2 * REACH);
      // a kerb under the mark is a step, not a slope (the middle is off the line between
      // the sides): the mark flat, on the higher side
      if (Math.max(Math.abs(centre - (e0 + e1) / 2), Math.abs(centre - (n0 + n1) / 2)) < 0.03) {
        const len = Math.hypot(de, 1, dn);
        normal = [-de / len, 1 / len, -dn / len];
      } else on = Math.max(centre, e0, e1, n0, n1);
    }
    this.addHole(point, on, normal, scale);
    if (scorch > 0) this.addScorch(point, on, normal, scorch);
    this.onDamage?.({ kind: 'surface', at: point, altitude: on, normal, hole: scale, scorch });
  }

  /** A soot stain on a wall, roof or the pavement. */
  markFlameScorch(at: LngLat, altitude: number, normal: [number, number, number], size: number) {
    if (this.scorches.some(s => Math.abs(s.altitude - altitude) < size * 0.24
      && s.normal[0] * normal[0] + s.normal[1] * normal[1] + s.normal[2] * normal[2] > 0.85
      && s.size > size * 0.7
      && Math.abs(s.at[0] - at[0]) < 0.001 && Math.abs(s.at[1] - at[1]) < 0.001
      && metersBetween(at, s.at) < size * 0.24)) return;
    this.addScorch(at, altitude, normal, size);
    this.onDamage?.({ kind: 'surface', at, altitude, normal, scorch: size });
  }

  /** Soot a blast leaves on the ground: a look of this computer's own, not told to the others. */
  markBlastSoot(at: LngLat, altitude: number, size: number) {
    if (this.scorches.some(s => Math.abs(s.altitude - altitude) < 1 && s.normal[1] > 0.85 && s.size > size * 0.6 && metersBetween(at, s.at) < size * 0.4)) return;
    this.addScorch(at, altitude, [0, 1, 0], size);
  }

  receiveDamage(changes: WorldDamage[]) {
    const now = performance.now();
    for (const change of changes) {
      if (change.kind === 'surface') {
        const { at, altitude, normal, hole, scorch, wall } = change;
        if (hole) this.addHole(at, altitude, normal, hole);
        if (scorch) this.addScorch(at, altitude, normal, scorch);
        if (wall) this.addBrokenPane(at, altitude, normal);
      } else {
        this.incomingDamage.push({ change, expires: now + 60_000 });
      }
    }
    if (this.incomingDamage.length > 4096) this.incomingDamage.splice(0, this.incomingDamage.length - 4096);
    this.damageRetryAt = 0;
    this.triggerRepaint();
  }

  updateDamage(now: number) {
    if (!this.incomingDamage.length || now < this.damageRetryAt) return false;
    this.damageRetryAt = now + 250;
    let updated = false;
    this.incomingDamage = this.incomingDamage.filter(({ change, expires }) => {
      if (now >= expires) return false;
      if (!this.world.applyDamage(change, now)) return true;
      updated = true;
      return false;
    });
    if (updated) this.triggerRepaint();
    return updated;
  }

  /** A soot stain `size` m across, on a wall or the ground. */
  private addScorch(at: [number, number], altitude: number, normal: [number, number, number], size: number) {
    // its size and turn from its place: the same stain on every player's screen
    const random = seededRandom(placeSeed(at, altitude) ^ 0x5c0);
    this.scorches.push({ at: [...at], altitude, normal, size: size * (0.85 + random() * 0.3), spin: random() * Math.PI * 2 });
    if (this.scorches.length > MAX_SCORCHES) this.scorches.shift();
    this.holesDirty = true;
    this.triggerRepaint();
  }

  private addHole(at: [number, number], altitude: number, normal: [number, number, number], scale = 1) {
    // its own size, kept for good (from its index it changed on every shot once the oldest went),
    // and from its place, so the hole is as big for every player
    this.holes.push({ at: [...at], altitude, normal, size: (0.8 + seededRandom(placeSeed(at, altitude))() * 0.2) * scale });
    if (this.holes.length > MAX_HOLES) this.holes.shift(); // the oldest hole goes
    this.holesDirty = true;
    this.triggerRepaint();
  }

  /**
   * One shader slot per window: spray on the same pane used to burn the MAX_SHOTS
   * budget so farther glass stayed lit with no cracks while hole decals still showed.
   */
  private addBrokenPane(at: [number, number], altitude: number, normal: [number, number, number]) {
    const glass = this.world.windowAt(at, altitude, normal, this.exaggeration, this.skinId);
    const cos = Math.cos(at[1] * Math.PI / 180);
    const MERGE_M = 1.2;
    const MERGE_UP = 1.0;
    for (let i = 0; i < this.panes.length; i++) {
      const pane = this.panes[i];
      const de = (pane.at[0] - at[0]) * METERS_PER_DEGREE * cos;
      const dn = (pane.at[1] - at[1]) * METERS_PER_DEGREE;
      if (Math.hypot(de, dn) < MERGE_M && Math.abs(pane.altitude - altitude) < MERGE_UP) {
        if (glass) {
          if (!pane.sounded) {
            pane.at = [...at];
            pane.altitude = altitude;
          }
          this.emit('glassbreak', { point: at, cracked: pane.sounded });
          pane.sounded = true;
        }
        // refresh: keep it near the end so prune keeps recently shot glass
        this.panes.splice(i, 1);
        this.panes.push(pane);
        this.panesDirty = true;
        return glass;
      }
    }
    this.panes.push({
      at: [...at],
      altitude,
      seed: Math.abs(Math.sin(at[0] * 12.9898 + at[1] * 78.233) * 43758.5453) % 1,
      sounded: glass,
    });
    if (glass) this.emit('glassbreak', { point: at });
    if (this.panes.length > MAX_PANES) this.panes.shift();
    this.panesDirty = true;
    return glass;
  }

  private placeHoles(perMeter: number) {
    const key = `${this.origin.x01},${this.origin.y01}`;
    if (!this.holesDirty && key === this.holesOrigin) return;
    this.holesDirty = false;
    this.holesOrigin = key;
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), n = new THREE.Vector3();
    const z = new THREE.Vector3(0, 0, 1), one = new THREE.Vector3(1, 1, 1);
    this.holes.forEach((h, i) => {
      // normal is (east, up, north); scene axes are (east, up, south)
      n.set(h.normal[0], h.normal[1], -h.normal[2]).normalize();
      p.set((mercatorX01(h.at[0]) - this.origin.x01) / perMeter, h.altitude, (mercatorY01(h.at[1]) - this.origin.y01) / perMeter).addScaledVector(n, 0.02);
      q.setFromUnitVectors(z, n);
      // a mark in the ground is a small crater, and it is seen at a grazing angle: at the
      // wall size it shrank to a pixel and most shots into the ground seemed to leave none
      const grazing = Math.abs(h.normal[1]) > 0.5 ? 1.8 : 1;
      m.compose(p, q, one.setScalar(h.size * grazing));
      this.holeMesh.setMatrixAt(i, m);
    });
    this.holeMesh.count = this.holes.length;
    this.holeMesh.visible = this.holes.length > 0;
    this.holeMesh.instanceMatrix.needsUpdate = true;
    const spin = new THREE.Quaternion();
    this.scorches.forEach((s, i) => {
      n.set(s.normal[0], s.normal[1], -s.normal[2]).normalize();
      p.set((mercatorX01(s.at[0]) - this.origin.x01) / perMeter, s.altitude, (mercatorY01(s.at[1]) - this.origin.y01) / perMeter).addScaledVector(n, 0.015);
      q.setFromUnitVectors(z, n).multiply(spin.setFromAxisAngle(z, s.spin));
      m.compose(p, q, one.setScalar(s.size));
      this.scorchMesh.setMatrixAt(i, m);
    });
    this.scorchMesh.count = this.scorches.length;
    this.scorchMesh.visible = this.scorches.length > 0;
    this.scorchMesh.instanceMatrix.needsUpdate = true;
  }

  /**
   * Street lamps at night. Their light is baked per tile (every lamp at once, see
   * tiles/vegetationTile lampLight), so here is only how lit (night) and the colour:
   * the night grade's common tint, or the architecture's lamp colour.
   */
  private placeLamps() {
    const u = this.uniforms;
    const night = this.lighting?.night ?? 0;
    const futuristic = this.skinId === 'futuristic';
    u.uLampOn.value = Math.min(1, Math.max(0, (night - 0.05) * 1.5));
    u.uLampOmni.value = futuristic ? 1 : 0;
    // the cones show only from classic heads after dusk; by day they were thousands of
    // cones of pixels drawn just to be discarded
    this.world.setLampBeams(!futuristic && u.uLampOn.value > 0.01);
    if (JUDGMENT_DAY.enabled) u.uLampColor.value.setRGB(...JUDGMENT_DAY.lights.color);
    else if (futuristic) u.uLampColor.value.setRGB(0.35, 0.8, 1.15);
    else if (this.skinId === 'modern') u.uLampColor.value.setRGB(0.92, 0.95, 1);
    else if (this.skinId === 'victorian') u.uLampColor.value.setRGB(1, 0.65, 0.33);
    else u.uLampColor.value.setRGB(1, 0.8, 0.52);
  }

  /** Broken panes: forget those past the drawn area, hand the nearest ones to the facade shader. */
  private placePanes(perMeter: number) {
    const shots = this.uniforms.uShots.value;
    if (!this.panes.length) {
      if (this.uniforms.uShotCount.value !== 0) this.uniforms.uShotCount.value = 0;
      this.panesDirty = false;
      return;
    }
    // origin rebase / new hits / occasional prune — not every camera micro-move
    const now = performance.now();
    const key = `${this.origin.x01},${this.origin.y01}`;
    if (!this.panesDirty && now - this.panesAt < 180 && key === this.holesOrigin) return;
    this.panesDirty = false;
    this.panesAt = now;
    const eye = this.uniforms.uCameraPos.value;
    // Prefer panes by the car: long bursts used to fill the shader budget with
    // farther hits so glass next to you looked whole again (night lights "on fire").
    const prefer = this.focusCar ? this.uniforms.uCar.value : eye;
    const reach = this.uniforms.uFogFar.value;
    const near: { d: number; x: number; y: number; z: number; seed: number }[] = [];
    this.panes = this.panes.filter((pane) => {
      const x = (mercatorX01(pane.at[0]) - this.origin.x01) / perMeter, z = (mercatorY01(pane.at[1]) - this.origin.y01) / perMeter;
      const fromEye = Math.hypot(x - eye.x, z - eye.z);
      if (fromEye > reach) return false; // out of the drawn area: whole again next time
      // kept, but drawn only near the camera: every wall pixel inside the hits' box loops over
      // all the hits handed over, and a long chase's trail of 128 over two km cost the most
      // when the fight was hottest (beyond SHOT_DRAW_M a cracked pane is a pixel or two)
      if (fromEye <= SHOT_DRAW_M) near.push({ d: Math.hypot(x - prefer.x, z - prefer.z), x, y: pane.altitude, z, seed: pane.seed });
      return true;
    });
    const drawn = Math.min(shots.length, SHOT_DRAW);
    if (near.length > drawn) near.sort((a, b) => a.d - b.d);
    const count = Math.min(drawn, near.length);
    for (let i = 0; i < count; i++) shots[i].set(near[i].x, near[i].y, near[i].z, near[i].seed);
    this.uniforms.uShotCount.value = count;
    this.setFacadeEffectBounds(this.uniforms.uShotBounds.value, shots, count);
  }

  /** Burning / burnt-out windows: the nearest ones to the camera → façade shader (uFires, uFireInfo). */
  private placeFires(perMeter: number) {
    const fires = this.uniforms.uFires.value, info = this.uniforms.uFireInfo.value;
    if (!this.fires.length) {
      if (this.uniforms.uFireCount.value !== 0) this.uniforms.uFireCount.value = 0;
      this.firesDirty = false;
      return;
    }
    const key = `${this.origin.x01},${this.origin.y01}`;
    const eye = this.uniforms.uCameraPos.value;
    // the eye moved on: others may now be in reach, or more than the shader takes nearer
    const moved = this.fires.length > 0 && Math.hypot(eye.x - this.firesEye.x, eye.z - this.firesEye.z) > 25;
    if (!this.firesDirty && !moved && key === this.firesOrigin) return;
    this.firesDirty = false;
    this.firesOrigin = key;
    this.firesEye.copy(eye);
    const now = performance.now();
    const near: { d: number; x: number; z: number; pane: FireWindow }[] = [];
    for (const pane of this.fires) {
      const x = (mercatorX01(pane.at[0]) - this.origin.x01) / perMeter, z = (mercatorY01(pane.at[1]) - this.origin.y01) / perMeter;
      const d = Math.hypot(x - eye.x, z - eye.z);
      // a fire far off is not seen, and would stretch the bounds every wall fragment between tests
      if (d < FIRE_DRAW_M) near.push({ d, x, z, pane });
    }
    // burning windows first, then burnt-out ones, each nearest first (rockets leave many of both)
    if (near.length > fires.length) near.sort((a, b) => Number(b.pane.lit) - Number(a.pane.lit) || a.d - b.d);
    const count = Math.min(fires.length, near.length);
    for (let i = 0; i < count; i++) {
      const { x, z, pane } = near[i];
      // scene z runs south: the wall's outward bearing there
      const bearing = (Math.atan2(-pane.on, pane.oe) + Math.PI * 2) % (Math.PI * 2);
      const size = Math.round(Math.min(7.9, Math.max(0.2, pane.hw ?? 0.55)) * 64) + Math.min(0.999, Math.max(0.2, pane.hh ?? 0.75) / 8);
      const litAt = pane.litAt ?? now, sootAt = pane.sootAt ?? litAt;
      if (pane.lit) {
        fires[i].set(x, pane.altitude, z, bearing + 8);
        // no end: far enough ahead never to come (in the shader's 32-bit seconds)
        info[i].set(size, sootAt / 1000, litAt / 1000, (pane.endAt ?? litAt + 1e8) / 1000);
      } else {
        const endAt = pane.endAt ?? now;
        fires[i].set(x, pane.altitude, z, bearing);
        info[i].set(size, Math.max(0, Math.min(1, (endAt - sootAt) / (FIRE_SOOT_S * 1000))), 0, endAt / 1000);
      }
    }
    this.uniforms.uFireCount.value = count;
    if (!count) return;
    // wide enough for the firelight round the widest window
    this.setFacadeEffectBounds(this.uniforms.uFireBounds.value, fires, count, 6);
  }

  private setFacadeEffectBounds(bounds: THREE.Vector4, points: THREE.Vector4[], count: number, pad = 4) {
    if (!count) return;
    let { x: west, z: north } = points[0];
    let east = west, south = north;
    for (let i = 1; i < count; i++) {
      west = Math.min(west, points[i].x); east = Math.max(east, points[i].x);
      north = Math.min(north, points[i].z); south = Math.max(south, points[i].z);
    }
    bounds.set(west - pad, north - pad, east + pad, south + pad);
  }

  /** The ground texture on (grass, sand, earth, asphalt grain). */
  useGroundTexture(requested = 4) {
    const level = Math.max(1, Math.min(requested, this.renderer.capabilities.getMaxAnisotropy()));
    setBuildingAnisotropy(level);
    useGroundTexture(level, () => this.triggerRepaint());
    this.triggerRepaint();
  }

  /** Bloom over the frame (off on low quality); tone mapping and the grade always run. */
  setPostFx(on: boolean) {
    if (this.postFx.bloom === on) return;
    this.postFx.bloom = on;
    this.triggerRepaint();
  }

  /**
   * The frame in half floats (high quality) or in the 32-bit float format, which moves as
   * many bytes as the old 8-bit canvas (a little coarser in smooth gradients).
   */
  setFramePrecision(precise: boolean) {
    this.postFx.setPrecise(precise);
    this.triggerRepaint();
  }

  /** Offset from the base fog distance, shared by the camera and tile planner. */
  setReach(metres: number) {
    this.extraReach = metres;
  }

  /** High and Ultra stretch existing view, LOD, shadows and mapping. Sight range stays on Medium. */
  applyLook(look: GraphicsLook) {
    this.setPixelRatio(look.pixelRatio);
    this.setPostFx(look.bloom);
    this.setFramePrecision(look.precise);
    this.setShadows(look.shadows);
    this.setReach(look.reach);
    this.useGroundTexture(look.anisotropy);
    this.postFx.bloomDivisor = look.bloomDivisor;
    this.applyRich(look.rich);
    this.wholeLook = look.whole;
    this.multisampleLook = look.multisample;
    this.uniforms.uMapReach.value = look.mappingScale;
    setGroundMapping(look.mappingScale);
    this.world.setLook(look);
    const maxShadow = this.renderer.capabilities.maxTextureSize || 4096;
    const fitShadow = (map: GraphicsLook['shadow']['wide']) => ({ ...map, size: Math.min(map.size, maxShadow) });
    this.sunShadow.setLook(fitShadow(look.shadow.wide), look.shadow.taps);
    this.nearShadow.setLook(fitShadow(look.shadow.near), look.shadow.taps);
    this.movingShadow.setLook(fitShadow(look.shadow.moving), look.shadow.taps);
    this.triggerRepaint();
  }

  /**
   * What High and Ultra have over Medium: reflections, occlusion, shafts, the wide glow. Also called
   * before the city loads, so that its programs are linked once, as they will be drawn.
   */
  applyRich(rich: GraphicsLook['rich']) {
    this.worldGlows = Math.min(MAX_GLOWS, rich.worldGlows);
    const mirror = rich.mirrorSteps > 0;
    const plain = !mirror && !rich.occlusion && !rich.shafts && !rich.glowLevels;
    this.postFx.setRich(plain ? null : { mirror, occlusion: rich.occlusion, shafts: rich.shafts, glowLevels: rich.glowLevels });
    const { radius, density } = rich.groundCover;
    if ((this.cover?.radius ?? 0) !== radius) {
      this.cover?.dispose();
      this.cover = radius > 0 && this.renderer.extensions.has('EXT_color_buffer_float') ? new GroundCover(this.uniforms, radius, density) : null;
      if (this.cover) this.scene.add(this.cover.root);
    }
    if ((this.trim?.reach ?? 0) !== rich.trim.reach) {
      this.trim?.dispose();
      this.trim = rich.trim.reach > 0 ? new FacadeTrim(this.uniforms, rich.trim.reach, rich.trim.parts) : null;
      if (this.trim) this.scene.add(this.trim.mesh);
    }
    richWalls.value = rich.mirrorSteps > 0 ? 1 : 0;
    if (setMirrorSteps(rich.mirrorSteps)) refreshSheen();
    this.world.setMirror(mirror);
    this.world.walls.look = rich.crumble;
    // the last frame was the old passes'
    clearMirror();
  }

  /** grass, flowers and leaves round the eye (High and Ultra) */
  private cover: GroundCover | null = null;
  /** sills, flower boxes, pipes and vents on the houses round the eye (High and Ultra) */
  private trim: FacadeTrim | null = null;
  /** The frame just finished is what the next one reflects. */
  private keepForMirror() {
    const kept = this.postFx.kept;
    if (!kept) return;
    mirrorUniforms.uMirrorMap.value = kept;
    mirrorUniforms.uMirrorClip.value.copy(this.sceneCamera.projectionMatrix);
    mirrorUniforms.uMirrorEye.value.copy(this.uniforms.uCameraPos.value);
    mirrorUniforms.uMirrorOn.value = 1;
    // the streets are dry by day but for the hollows; at night a film of damp shines everywhere
    const night = this.lighting?.night ?? 0;
    mirrorUniforms.uWet.value.set(0.62 * night, night);
  }

  /**
   * A static caster changed (a tree fell or a tile arrived). Redraw the maps that cover it.
   */
  shadowTouched(object?: THREE.Object3D) {
    this.sunShadow.touched(object);
    this.nearShadow.touched(object);
  }

  /**
   * A body that moves casts the sun's shadow this frame, as a house or a post does, if the map of
   * what moves covers where it falls (`lift`: its height over the ground, m). Returns how strong it
   * falls there (0..1: the low sun's is weak, by night, out of reach or with shadows off there is
   * none); the rest is for the soft contact under the body. Asked during the layers' update, from
   * where the map stood the frame before. `lighter`: a simpler model of it to cast instead.
   */
  castMovingShadow(root: THREE.Object3D, lift = 0, lighter: THREE.Object3D | null = null) {
    const share = this.movingShadow.castsAt(root.getWorldPosition(this.casterAt), lift);
    if (share > 0) this.movingCasters.add(lighter && root.visible ? lighter : root);
    return share;
  }

  /** The sun's shadow maps are in use (not on Low, where a body near us draws its own). */
  get shadowMaps() { return this.movingShadow.enabled; }

  setShadows(mode: ShadowMode) {
    this.sunShadow.setMode(mode);
    this.nearShadow.setMode(mode);
    this.movingShadow.setMode(mode);
    this.triggerRepaint();
  }

  /** The colour grade, in the post pass (a CSS filter drew the whole canvas once more a frame). */
  private applyGrade() {
    this.postFx.setGrade(this.grade);
    if (this.canvas.style.filter) this.canvas.style.filter = '';
  }

  /**
   * Every settings change (the volume slider too) passes the ratio again: the same ratio
   * leaves the canvas alone, as writing its size, even the same, reallocates its buffer.
   */
  setPixelRatio(ratio: number) {
    if (ratio === this.pixelRatio && ratio === this.renderer.getPixelRatio()) return;
    this.pixelRatio = ratio;
    this.resize();
  }

  // ---- markers ------------------------------------------------------------
  /** @internal */ addMarker(marker: ThreeMarker) {
    this.markers.add(marker);
    const element = marker.getElement();
    const layer = element.classList.contains('spawn-marker') ? this.spawnMarkerLayer : this.markerLayer;
    layer.appendChild(element);
    this.placeMarker(marker);
  }
  /** @internal */ removeMarker(marker: ThreeMarker) { this.markers.delete(marker); marker.getElement().remove(); }
  /** @internal */ placeMarker(marker: ThreeMarker) {
    const el = marker.getElement();
    if (el.style.display === 'none') return;
    const goalPin = el.classList.contains('map-pin');
    const at = marker.position();
    // stands on the ground under it: known once its tile is in (kept after the tile goes);
    // until then (a far goal) it stands at the camera's ground height — a slight guess beats
    // an invisible goal: the player must always see where to drive
    const ground = marker.fixed ?? this.groundAt(at);
    if (ground != null) marker.altitude = ground;
    const altitude = (goalPin ? ground : marker.altitude) ?? this.camera.state.elevation;
    this.camera.update();
    const p = this.camera.project(at[0], at[1], altitude);
    const { width, height } = this.camera.state;
    // behind the camera, or well off the screen (a label is a few hundred pixels at most):
    // hidden, so the compositor does not move dozens of off-screen pins every frame
    // Goal pins and their edge arrows use the same viewport boundary.
    const margin = goalPin ? 0 : 400;
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y) || p.x < -margin || p.x > width + margin || p.y < -margin || p.y > height + margin) {
      if (el.style.visibility !== 'hidden') el.style.visibility = 'hidden';
      return;
    }
    if (el.style.visibility) el.style.visibility = '';
    const shift = el.dataset.anchor === 'bottom' ? 'translate(-50%,-100%)' : 'translate(-50%,-50%)';
    let { x, y } = p;
    // a goal pin whose point is in frame keeps its whole label on screen: the edge arrow
    // has already yielded to it, so a label hanging off the top would leave nothing to see
    if (goalPin) {
      const side = Math.min(70, width / 2);
      x = Math.min(Math.max(x, side), width - side);
      y = Math.max(y, Math.min(62, height));
    }
    const transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px) ${shift}`;
    if (marker.transform !== transform) {
      marker.transform = transform;
      el.style.transform = transform;
    }
  }

  // ---- rendering ----------------------------------------------------------
  triggerRepaint() {
    if (this.frame || this.removed || this.contextLost) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      // the map on its own (under the menu, on a stand) waits for the graphics card as the game does
      if (this.gpuBehind()) this.triggerRepaint();
      else this.render();
    });
  }

  /** Synchronous render, like Map.redraw(); used by the benchmark. */
  redraw() {
    this.lastRestFrame = -Infinity;
    this.render();
    return this;
  }

  /** Re-draw the last posed world without advancing simulation or drawing the HUD.
   * Crop the projection to a centred 16:9 frame, so even ultrawide and 4:3 views
   * stay inside the region the streamer and culling prepared for this camera. */
  async takePhoto(): Promise<Blob> {
    if (this.contextLost || this.removed || !this.lighting) throw new Error('No frame');
    const { renderer, sceneCamera: camera, postFx } = this;
    const width = PHOTO_WIDTH, height = PHOTO_HEIGHT;
    const output = new THREE.WebGLRenderTarget(width, height, { depthBuffer: false });
    const pixels = new Uint8Array(width * height * 4);
    const projection = camera.projectionMatrix.clone();
    const crop = this.canvas.width / this.canvas.height / (width / height);
    const bound = renderer.getRenderTarget(), clear = renderer.autoClear;
    try {
      try {
        camera.projectionMatrix.premultiply(new THREE.Matrix4().makeScale(Math.max(1, crop), Math.max(1, 1 / crop), 1));
        camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
        this.sky.frame(camera.projectionMatrixInverse, height);
        this.updateFlare();
        postFx.setHaze(playerJetHaze.jets, camera.projectionMatrix, width / height, performance.now() / 1000);
        renderer.autoClear = true;
        postFx.begin(renderer, 1, output);
        renderer.render(this.scene, camera);
        if (placeRefractors()) postFx.refract(renderer, refractionScene, camera);
        postFx.setView(camera.projectionMatrix, this.uniforms.uCameraPos.value);
        postFx.finish(renderer, this.lighting.night, 0, output);
        this.keepForMirror();
      } finally {
        // Restore the live view before yielding to the next animation frame.
        renderer.setRenderTarget(bound);
        renderer.autoClear = clear;
        camera.projectionMatrix.copy(projection);
        camera.projectionMatrixInverse.copy(projection).invert();
        this.sky.frame(camera.projectionMatrixInverse, this.canvas.height * this.renderScale);
        this.updateFlare();
      }
      await renderer.readRenderTargetPixelsAsync(output, 0, 0, width, height, pixels);
      if (this.contextLost || this.removed || !pixels[3]) throw new Error('Frame unavailable');
    } finally {
      output.dispose();
    }
    // WebGL reads bottom to top. Flip the rows once, then let the browser encode asynchronously.
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d')!;
    const image = ctx.createImageData(width, height);
    const row = width * 4;
    for (let y = 0; y < height; y++) image.data.set(pixels.subarray(y * row, (y + 1) * row), (height - y - 1) * row);
    ctx.putImageData(image, 0, 0);
    return new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('JPEG')), 'image/jpeg', .95));
  }

  /**
   * Draw now, in the caller's animation frame, and take back a frame already booked.
   * The game calls this at the end of its tick: a triggerRepaint from there found the
   * frame booked by the last tick still waiting, so the world was drawn every other
   * frame (30 Hz under a 60 Hz tick). One draw a frame, in the frame it was asked for.
   */
  renderFrame(updateMs = 0, resting = false) {
    this.busyFrame = updateMs > 12 && !this.screenStream && !this.streamBurst;
    if (this.removed || document.hidden) return;
    if (this.frame) {
      cancelAnimationFrame(this.frame);
      this.frame = 0;
    }
    // a slow stretch gives up multisampling, then draws fewer pixels into the frame; the
    // canvas keeps its size (resizing it reallocated the drawing buffer, a hitch of its own
    // each step)
    const now = performance.now();
    this.resting = resting && !this.starting && !this.coveredDraws && !this.streamCalm && !this.streamDestination;
    const level = this.resting && !this.screenStream && !this.wholeLook
      ? this.flightResolution.hold(now)
      : this.flightResolution.update(now, !this.wholeLook && !this.screenStream && !this.starting && !this.coveredDraws);
    this.renderScale = level.scale;
    this.world.detailBoost = (this.world.lodScale ?? 1) > 1 && level.multisample && level.scale === 1;
    this.postFx.setMultisample(level.multisample && this.multisampleLook);
    // the haze comes in and goes out over a couple of seconds, not in a step
    const dt = this.hazeClock ? Math.min(0.1, (now - this.hazeClock) / 1000) : 0;
    this.hazeClock = now;
    if (!this.screenStream) this.flightHaze += Math.max(-dt * 0.4, Math.min(dt * 0.4, level.haze - this.flightHaze));
    this.render();
  }

  /**
   * Measure the land at the haze's edge about once a second and ease the offset toward its aim;
   * returns the metres to add to the haze. It moves out only into ground that is ready
   * (else the sun sets behind an empty strip), and stays put on the map, on a trip and at the start.
   */
  private updateDensityReach(now: number, mapView: boolean, heading: number, far: number) {
    const density = this.densityReach;
    const dt = this.densityClock ? Math.min(0.1, (now - this.densityClock) / 1000) : 0;
    this.densityClock = now;
    if (this.starting) { density.reset(); return 0; }
    if (mapView || this.streamDestination) return density.offset;
    const eye = this.camera.cameraMercator;
    const at: LngLat = [lngFrom01(eye.x), latFrom01(eye.y)];
    if (now - this.densityAt > 1000) {
      this.densityAt = now;
      const land = this.world.builtUpAround(at, heading, far);
      density.measure(land.perKm2, land.share);
    }
    // the ready ground is looked up only while the haze stands (or heads) out past where it would be
    const drawn = far + density.offset;
    const room = density.aim > density.offset || density.offset > 0
      ? this.world.flightCoverage(at, drawn + COVER_MARGIN_M + 400) - drawn
      : Infinity;
    return density.step(dt, room);
  }

  /**
   * The far edge of the haze: by the settings (`asked`), and on Medium further over land that is ready
   * in the picture. In flight it comes in for land that is not: a late worker or a slow network must
   * not expose the end of the ground.
   */
  private hazeFar(dt: number, asked: number) {
    const { state, cameraMercator: eye } = this.camera, flying = !!this.flightStream && !this.streamDestination;
    const base = asked * HAZE.same;
    // (on a trip the land comes first where it ends: nothing is promised of what lies on the way)
    const further = this.extraReach > 0 && !this.wholeLook && !this.streamDestination;
    const out = further ? this.flightHaze * (HAZE.outFlight * this.flightView + HAZE.outCar * (1 - this.flightView)) : 0;
    const land = out > 0 || flying
      ? this.world.landAhead([lngFrom01(eye.x), latFrom01(eye.y)], base + out + HAZE.inside, landView(state.bearing, state.pitch, state.fov, state.width / state.height))
      : { ready: Infinity, end: Infinity };
    return this.hazeEdge.step(dt, { base, out, ...land, flying });
  }

  /** The height of the land where the haze closes, the way the camera looks: the sky comes down to it. */
  private landAtEdge(far: number) {
    const eye = this.camera.cameraMercator, heading = this.camera.state.bearing * Math.PI / 180;
    const at: [number, number] = [lngFrom01(eye.x), latFrom01(eye.y)];
    let sum = 0, weight = 0;
    for (let i = -4; i <= 4; i++) for (const share of [0.7, 0.95]) {
      const a = heading + i * 0.35, w = Math.cos(i * 0.35) ** 2;
      const ground = this.groundAt(offsetMeters(at, Math.sin(a) * far * share, Math.cos(a) * far * share), null);
      if (ground == null) continue;
      sum += ground * w;
      weight += w;
    }
    return weight ? sum / weight : null;
  }

  private resize() {
    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);
    // the drawing buffer is written once, and only when its size or ratio really changed
    // (three's own setPixelRatio writes it at the old size first)
    const size = this.renderer.getSize(this.resizeScratch);
    if (size.x !== width || size.y !== height || this.renderer.getPixelRatio() !== this.pixelRatio) {
      this.renderer.setDrawingBufferSize(width, height, this.pixelRatio);
    }
    this.lastRestFrame = -Infinity;
    this.camera.state.width = width;
    this.camera.state.height = height;
    this.emit('resize', {});
    this.triggerRepaint();
  }

  /** Keep scene coordinates small: re-centre the floating origin near the camera. */
  private rebase(force = false) {
    const [lng, lat] = this.camera.state.center;
    const x01 = mercatorX01(lng), y01 = mercatorY01(lat);
    const mpm = mercatorPerMeter(this.origin.lat || lat);
    const far = Math.hypot(x01 - this.origin.x01, y01 - this.origin.y01) / mpm > REBASE_METERS;
    if (!force && !far) return;
    this.origin = { x01, y01, lat };
    const perMeter = mercatorPerMeter(lat);
    this.world.setOrigin(x01, y01, 1 / perMeter);
    // the ground texture stays on the world, not on the moving origin
    setGroundDetailOrigin(x01, y01, 1 / perMeter);
    // scene (x east, y up, z south; meters) → mercator 0..1 (z = altitude in mercator units)
    this.sceneToMercator.set(
      perMeter, 0, 0, x01,
      0, 0, perMeter, y01,
      0, perMeter, 0, 0,
      0, 0, 0, 1,
    );
    // the last frame's places, in the metres of the new origin
    this.rebased.copy(this.mercatorToScene).multiply(this.sceneToMercator);
    mirrorUniforms.uMirrorClip.value.multiply(this.rebased);
    this.mercatorToScene.copy(this.sceneToMercator).invert();
    mirrorUniforms.uMirrorEye.value.applyMatrix4(this.rebased.invert());
    this.cover?.invalidate();
    this.trim?.invalidate();
  }
  private rebased = new THREE.Matrix4();

  /**
   * Give the warm scene a light of each kind the scene has (same shadow flags and layers), so a
   * warmed mesh links the program the scene draws it with. The scene is walked at most once a
   * second, and only while there is something to warm.
   */
  private syncWarmLights(force = false) {
    const now = performance.now();
    if (!force && now - this.gpuWarmLightsAt < 1000) return;
    this.gpuWarmLightsAt = now;
    const found: THREE.Light[] = [];
    this.scene.traverseVisible((object) => {
      if ((object as THREE.Light).isLight) found.push(object as THREE.Light);
    });
    const key = found.map(light => `${light.type}:${light.castShadow ? 1 : 0}:${light.layers.mask}`).join(',');
    if (key === this.gpuWarmLightsKey) return;
    this.gpuWarmLightsKey = key;
    for (const light of this.gpuWarmLights) { this.gpuWarmScene.remove(light); light.dispose(); }
    this.gpuWarmLights = found.map((light) => {
      const copy = light.clone(false) as THREE.Light;
      copy.castShadow = light.castShadow;
      copy.layers.mask = light.layers.mask;
      this.gpuWarmScene.add(copy);
      return copy;
    });
  }

  /** Upload hidden geometry in small slices; a first camera turn must not upload a city. */
  private warmGpu() {
    const renderer = this.renderer;
    const gl = renderer.getContext() as WebGL2RenderingContext;
    // The browser can invalidate the context before it dispatches the event.
    if (gl.isContextLost()) return;
    if (this.gpuWarmFence) {
      const status = gl.clientWaitSync(this.gpuWarmFence, 0, 0);
      if (status === gl.TIMEOUT_EXPIRED) return;
      gl.deleteSync(this.gpuWarmFence);
      this.gpuWarmFence = null;
      this.gpuWarmSubmitted.length = 0;
    }
    // The full facade is the slowest program. Submit both regular mesh variants
    // after the vehicle layer installs the scene lights and the camera sets the
    // material side. Submitting sooner links a second, unused unlit variant.
    // No draw or upload here. The real meshes still run the normal readiness check
    // below with their actual geometry, lights and material version.
    if (this.starting && !this.facadeLinkStarted && this.getLayer('vehicle')) {
      this.facadeLinkStarted = true;
      const probe = new THREE.Mesh(undefined, [this.world.farMat, this.world.distantMat]);
      this.prepareShaders(probe);
      probe.geometry.dispose();
    }
    if (this.streamingCalm() || !this.gpuWarmQueue.length) return;
    // A mesh is hidden until it is warmed, so the order is what the player sees first: the
    // ground, water and roads (negative render order) before buildings and plants, and the
    // tiles nearest the car (or where it is being taken) before far ones. First come first
    // served put the ground of the tile ahead behind thousands of plant batches of the tiles
    // already passed — it showed up 5-20 s late, the car drove into black.
    // Re-ordered at most four times a second (on every change of length it re-sorted
    // thousands of meshes each frame while a map's worth of tiles came in: a second's
    // freeze opening the map). New meshes wait at the end until then.
    const nowWarm = performance.now();
    // On the map from above every tile's ground, water and roads go before any building or
    // plant, and nearest the middle of the screen (the player may have panned away from the
    // car). With the chase order (a building counts as 400 m further) the ground of a tile at
    // the edge waited behind the ~130 building and plant meshes of each nearer tile: the
    // middle of the map stood finished while its edges were black for half a minute.
    const mapOrder = this.screenStream;
    if (mapOrder !== this.gpuWarmMapOrder) { this.gpuWarmMapOrder = mapOrder; this.gpuWarmSortedLength = -1; }
    // (and at once when the queue has doubled since: in a long fast flight it only grew)
    const overgrown = this.gpuWarmQueue.length > 2 * Math.max(1000, this.gpuWarmSortedLength);
    // Keep draining the previous order during the snap; sorting thousands
    // of queued props can wait until the camera has caught up.
    if (!this.fastTurn && (this.gpuWarmSortedLength < 0 || overgrown || (nowWarm - this.gpuWarmSortedAt > 250 && this.gpuWarmQueue.length !== this.gpuWarmSortedLength))) {
      const focus = this.streamDestination?.at ?? (mapOrder ? null : this.focusCar?.at) ?? this.camera.state.center;
      const detailLate = mapOrder || this.flightStream ? 1e6 : 400;
      const groupRank = new Map<THREE.Object3D, number>();
      const keyed: { mesh: THREE.Mesh; rank: number }[] = [];
      for (const mesh of this.gpuWarmQueue) {
        let group: THREE.Object3D | null = mesh;
        while (group?.parent && group.parent !== this.world.root) group = group.parent;
        // a tile let go: its meshes stayed queued to the end (and its whole data with them,
        // through their onBeforeRender), re-sorted four times a second and each a slot
        if (group?.parent !== this.world.root) { this.gpuWarmLayers.delete(mesh); continue; }
        let d = groupRank.get(group);
        if (d === undefined) groupRank.set(group, d = Math.min(1e5, this.world.groupDistance(group, focus)));
        // what is hidden now (plants and props past their reach, a tile culled) after all that shows
        keyed.push({ mesh, rank: d + (mesh.renderOrder < 0 ? 0 : detailLate) + (mesh.visible && group.visible ? 0 : 5e4) });
      }
      keyed.sort((a, b) => a.rank - b.rank);
      this.gpuWarmQueue = keyed.map((k) => k.mesh);
      this.gpuWarmSortedLength = this.gpuWarmQueue.length;
      this.gpuWarmSortedAt = nowWarm;
    }
    // into a 1×1 target: the same (linear-output) shader variant as the scene, which draws
    // off screen too
    this.syncWarmLights();
    const target = renderer.getRenderTarget();
    const warmTarget = this.compileTarget();
    // driving: several small uploads a frame (one a frame left a 10 000 mesh backlog)
    // (the open map stands still: twice the uploads a frame there, as for the tile installs)
    const deadline = performance.now() + (this.starting ? 5 : this.streamBurst ? 4 : mapOrder ? 3 : this.fastTurn ? 0.5 : 1.25);
    // slots: a big upload takes one, a small batch of plants or props a quarter (most of the
    // queue is those, and the draw call round them cost more than their bytes); the deadline
    // is what bounds the frame
    const limited = this.busyFrame || this.fastTurn;
    let remaining = this.starting ? 12 : this.streamBurst ? 6 : mapOrder ? 10 : limited ? 1 : 6;
    // The driver can defer the cost of buffer uploads until the scene draw.
    // During travel, don't submit several multi-MiB chunks together.
    // A visible frame must not hand the driver several multi-MiB uploads: it pays
    // them on the scene draw, which was the hitch at the end of the fly-in.
    // The loader is covered, so it may move more per frame; the map, standing
    // still, a little more than a drive.
    const byteBudget = this.starting ? 6 * 1048576 : mapOrder ? 4 * 1048576 : limited ? 524288 : 2 * 1048576;
    let uploaded = 0;
    let consumed = 0;
    const deferred: THREE.Mesh[] = [];
    const checked = new Set<{ isReady: () => boolean }[]>();
    // Bound the look-ahead even with thousands of identical, still linking meshes.
    const limit = Math.min(64, this.gpuWarmQueue.length);
    try {
      renderer.setRenderTarget(warmTarget);
      while (remaining > 0 && consumed < limit && performance.now() < deadline) {
        const queue = this.gpuWarmQueue;
        // Unloaded tiles detach their group. Never resurrect their buffers.
        if (!queue[consumed].parent?.parent) { this.gpuWarmLayers.delete(queue[consumed++]); continue; }
        let end = consumed;
        let waiting = false;
        while (end < limit && end - consumed < WARM_BATCH_SIZE && remaining > 0) {
          const source = queue[end];
          if (!source.parent?.parent) break;
          const bytes = ownBytes(source);
          const large = bytes > 256 * 1024;
          // A single oversized mesh must still be able to advance the queue.
          if ((large && end > consumed) || (uploaded && uploaded + bytes > byteBudget)) break;
          const variant = source instanceof THREE.InstancedMesh ? (source.instanceColor ? 2 : 1) : 0;
          const mat = source.material;
          let known = this.startupWarmVariants.get(mat);
          if (!known) this.startupWarmVariants.set(mat, known = new Map());
          const key = Array.isArray(mat) ? mat.map(m => m.uuid + '/' + m.version + '/' + m.side).join(',') : 3 * mat.version + mat.side;
          let state = known.get(variant);
          if (!state || state.key !== key) {
            const pending = this.linkPrograms(source);
            if (mat === this.world?.farMat || mat === this.world?.perBuildingMat) {
              // Buildings enter the queue with the full material. Prepare the other
              // program against the same geometry before the first distant draw.
              pending.push(...this.linkPrograms(new THREE.Mesh(source.geometry, this.world.distantMat)));
            }
            state = { key, pending };
            known.set(variant, state);
          }
          if (state.pending.length) {
            if (checked.has(state.pending) || !state.pending.every(program => program.isReady())) {
              checked.add(state.pending);
              waiting = true;
              break;
            }
            state.pending = [];
          }
          end++;
          uploaded += bytes;
          remaining -= large ? 1 : 0.25;
          if (large) break;
        }
        if (end === consumed && !waiting) break;
        if (end > consumed) this.warmBatch.render(renderer, this.gpuWarmScene, this.sceneCamera, queue, consumed, end);
        while (consumed < end) {
          const source = queue[consumed++];
          source.layers.mask = this.gpuWarmLayers.get(source) ?? 1;
          this.gpuWarmLayers.delete(source);
          if (source.castShadow) this.shadowTouched(source);
          this.gpuWarmSubmitted.push(source);
        }
        // No layer change or upload budget charged for a pending mesh.
        if (waiting) deferred.push(queue[consumed++]);
      }
    } finally {
      // Rotate blocked entries once, retaining their masks even after finishStartup.
      this.gpuWarmQueue.splice(0, consumed);
      for (const mesh of deferred) this.gpuWarmQueue.push(mesh);
      this.gpuWarmSortedLength -= consumed - deferred.length;
      renderer.setRenderTarget(target);
    }
    if (this.gpuWarmSubmitted.length) {
      this.gpuWarmFence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      if (this.gpuWarmFence) gl.flush(); // poll completion on a later frame
      else this.gpuWarmSubmitted.length = 0;
    }
  }

  private streamingCalm() {
    // A modal may pause the engine mid-blend. Once the map is flat, it must
    // continue filling even if the engine's animation no longer advances.
    return this.streamCalm && !this.streamDestination && !(this.screenStream && this.camera.state.pitch < 1);
  }

  private render() {
    if (this.bootFence || this.contextLost) return;
    if (this.removed || document.hidden) return;
    const cpuStart = performance.now();
    // Gate both animation ticks and async repaints. Pan, zoom and resize invalidate
    // this delay. Simulation, streaming requests and UI keep their own clocks.
    if (this.resting) {
      if (cpuStart - this.lastRestFrame < 49) return;
      this.lastRestFrame = cpuStart;
    } else this.lastRestFrame = -Infinity;
    if (this.starting) {
      if (cpuStart - this.lastStartupFrame < 32) return;
      this.lastStartupFrame = cpuStart;
    }
    this.rebase();
    const cam = this.camera;
    cam.update();
    // stream ahead of travel so the first lap hitches behind the car, not under it.
    // boot burst: isotropic ring + faster uploads until the map is revealed.
    const streamHeading = this.flightStream?.heading ?? this.focusCar?.heading
      ?? (-cam.state.bearing * Math.PI / 180);
    // top-down map: stream the whole screen rectangle so corners don't go black
    // (circular load/unload drops tiles while they are still on screen)
    let above = Math.max(0, cam.cameraAltitude() - cam.state.elevation);
    const mapView = !this.starting && (this.screenStream || (cam.state.pitch < 25 && above > 900));
    // Keep the last complete view on screen while the wider footprint is
    // requested. A failed tile must never lock the camera.
    if (!mapView) this.pendingZoom = null;
    const pending = this.pendingZoom;
    if (pending) {
      if (cpuStart >= pending.until || pending.tiles.every(tile => this.world.baseReady(tile))) {
        this.jumpTo({ center: pending.center, zoom: pending.zoom });
        cam.update();
        above = Math.max(0, cam.cameraAltitude() - cam.state.elevation);
      } else this.triggerRepaint();
    }
    const screen = mapView ? this.screenGroundBounds() : null;
    const focus = this.focusCar;
    const inFlightView = !mapView && this.flightView > 0.03 && focus;
    // Measure camera catch-up before scheduling tile installs and GPU uploads.
    const swing = Math.max(Math.abs(wrapDegrees(cam.state.bearing - this.lastViewBearing)),
      Math.abs(cam.state.pitch - this.lastViewPitch));
    this.lastViewBearing = mapView ? NaN : cam.state.bearing;
    this.lastViewPitch = mapView ? NaN : cam.state.pitch;
    this.fastTurn = !!inFlightView && swing > 2 && !this.streamDestination && !this.streamBurst;
    // From a car the view turns with every bend. Each degree brings cells of the ground in on one side
    // and takes others out on the other, and for either a tile's index was written and sent anew:
    // some 3 MB a frame. While it turns, and a moment after, they come in with room to spare.
    if (swing > 0.1) this.turnedAt = cpuStart;
    const sweeping = inFlightView ? swing > 0.5 : !mapView && cpuStart - this.turnedAt < 400;
    const terrain = inFlightView ? this.groundAt(focus.at, null) : null;
    const flightHeight = terrain != null && focus ? Math.max(0, focus.altitude - terrain) : 0;
    const flightDetail = inFlightView && terrain == null ? this.uniforms.uFlightDetail.value
      : THREE.MathUtils.smoothstep(flightHeight, 45, 185) * THREE.MathUtils.smoothstep(this.flightView, 0.03, 0.60);
    // the tiles load as much less wide as the haze is nearer
    this.world.hazeCut = FLIGHT_HAZE_M * this.flightView * (1 - this.flightHaze);
    this.world.reachMore = this.reachNow();
    this.world.densityMore = this.starting ? 0 : this.densityReach.offset;
    this.world.uploadBacklog = this.gpuWarmQueue.length;
    // Round the landing map every hand builds while the vehicles are being prepared: less is left for the drive.
    // Not to the very end, or as many tiles would still be in work as it begins.
    this.world.allHands = !!this.landingAt && startupAssetsShare() < NEARLY_IN;
    if (this.starting) this.updateBootReach();
    this.world.update(
      cam.state.center,
      streamHeading,
      this.streamBurst && !this.streamingCalm(),
      this.pendingZoom?.bounds ?? screen ?? undefined,
      this.streamingCalm(),
      this.focusCar?.at ?? this.landingAt ?? undefined,
      this.streamDestination ?? this.flightStream ?? undefined,
      flightDetail,
      this.starting || this.coveredDraws,
      this.busyFrame || this.fastTurn,
    );
    if (this.starting) {
      // The DOM loader covers the canvas. Stream and upload assets without drawing
      // vehicles, the city, or post-processing at screen resolution.
      const clip = this.clipScratch.copy(cam.mainMatrix).multiply(this.sceneToMercator);
      const side = clip.determinant() > 0 ? THREE.BackSide : THREE.FrontSide;
      if (side !== this.side) { this.side = side; this.world.setMaterialSide(side); }
      this.sceneCamera.projectionMatrix.copy(clip);
      this.sceneCamera.projectionMatrixInverse.copy(clip).invert();
      this.warmGpu();
      return;
    }
    this.perfMonitor?.reportFrame(cpuStart);
    // the M map draws on demand: while its tiles are still coming (fetching, building or
    // waiting to go up to the GPU) keep frames coming, or they trickle in a couple a second
    if (mapView && this.world.busy()) this.triggerRepaint();
    const streamEnd = performance.now();
    worldTime.value = performance.now() / 1000;
    this.uniforms.uClock.value = worldTime.value;
    this.updateSeason();
    // tiles past the opaque fog are pure fog colour (= sky): skip them entirely.
    // Cap altitude fog growth — Manhattan skylines from height used to pull fog to 3–4 km
    // and fill the GPU with tower overdraw.
    const fogLift = Math.min(450, above * 0.35);
    // In flight the haze stands further off (up to ~3.3 km): the land came out of it in plain
    // layers close under the nose. The tiles load wider for it (WorldTiles: reachExtra).
    // (less far on a machine that cannot draw that much land at 30 frames a second: flightHaze)
    // (further or nearer by the quality setting: extraReach)
    // (a slow frame takes back high quality's extra metres with the same haze steps: reachNow)
    const reach = this.reachNow();
    let fogNear = 900 + fogLift + 760 * this.flightView * this.flightHaze + reach * 0.6;
    let fogFar = 1600 + fogLift * 1.15 + FLIGHT_HAZE_M * this.flightView * this.flightHaze + reach;
    // (a little nearer over a dense downtown, a little further over open land: densityReach)
    const dense = this.updateDensityReach(cpuStart, mapView, streamHeading, fogFar);
    fogNear += dense * 0.6;
    fogFar += dense;
    this.world.hazeFar = fogFar;
    // A longer view on High must not extend lock-on or gun range.
    this.sightFar = 1600 + fogLift * 1.15 + FLIGHT_HAZE_M * this.flightView + BASE_REACH;
    // A late worker or a slow network must not expose the end of the ground.
    // Pull haze in immediately, ease it back out once the base buffers arrive.
    // Leave gameplay sight range unchanged, and never fog out the aircraft.
    const hazeDt = Math.min(0.1, (cpuStart - this.edgeClock) / 1000);
    this.edgeClock = cpuStart;
    if (!mapView) {
      const far = this.hazeFar(hazeDt, fogFar);
      fogNear += (far - fogFar) * 0.6;
      fogFar = far;
    }
    // M-map / top-down: ground sits ~`above` metres from the camera. Chase fog
    // (≤2.1 km) then paints the whole city as solid sky — pink at dusk. Push the
    // haze past the ground so the map underfoot stays readable.
    if (mapView) {
      fogNear = above + 600;
      fogFar = above + 2200;
      this.sightFar = fogFar;
    }
    // the sky comes down to where the land ends in it (the map view looks down on the land and keeps the last)
    if (!mapView) {
      const look = cpuStart - this.edgeLandAt > 300;
      if (look) this.edgeLandAt = cpuStart;
      this.skyEdge.step(hazeDt, fogFar, look ? this.landAtEdge(fogFar) : null);
    }
    skyUniforms.uSkyDip.value = this.skyEdge.dip(cam.cameraAltitude());
    const haze = hazeShape(fogFar, this.skyEdge.land || 0, mapView ? fogNear : undefined);
    this.uniforms.uFogNear.value = haze.near;
    this.uniforms.uFogFar.value = haze.far;
    skyUniforms.uHaze.value.set(haze.lift, haze.most, haze.land, haze.even);
    // The camera sees to the end of the haze: from a car its far plane stood 2.3 km off, and where the
    // haze is further than that the land and its towers were cut off there in clear air.
    const plane = mapView ? 0 : Math.ceil((fogFar + HAZE.plane) / 100) * 100;
    if (plane !== this.hazePlane) {
      this.hazePlane = plane;
      cam.state.minFarMeters = Math.max(this.minFar, plane);
      cam.update();
    }
    if (screen) this.world.cullOutside(screen.west, screen.south, screen.east, screen.north);
    else this.world.cullBeyond(cam.state.center, fogFar + 80);

    const clip = this.clipScratch.copy(cam.mainMatrix).multiply(this.sceneToMercator);
    // The chain mirrors once (mercator y points south). Pick the face side once.
    const side = clip.determinant() > 0 ? THREE.BackSide : THREE.FrontSide;
    if (side !== this.side) { this.side = side; this.world.setMaterialSide(side); }
    this.sceneCamera.projectionMatrix.copy(clip);
    this.sceneCamera.projectionMatrixInverse.copy(clip).invert();
    this.world.updateFallen(performance.now(), clip, this.focusCar?.at ?? cam.state.center);

    const perMeter = mercatorPerMeter(this.origin.lat);
    const eye = cam.cameraMercator;
    this.uniforms.uCameraPos.value.set((eye.x - this.origin.x01) / perMeter, eye.z / perMeter, (eye.y - this.origin.y01) / perMeter);
    this.uniforms.uFlightDetail.value = flightDetail;
    this.uniforms.uPaneDetail.value = this.windowDetail(mapView);
    this.world.updateFloraDetail(this.uniforms.uCameraPos.value, Math.max(above, flightHeight), flightDetail);
    this.placeLamps();
    this.updateLighting(eye, perMeter);
    this.updateFlare();
    this.placeHoles(perMeter);
    this.placePanes(perMeter);
    this.placeFires(perMeter);
    this.uniforms.uXray.value = this.focusCar ? 1 : 0;
    const nightLights = this.focusCar ? Math.min(1, (this.lighting?.night ?? 0) * 1.4) : 0;
    const playerLights = this.headlightsEnabled ? nightLights : 0;
    this.uniforms.uHeadOn.value = playerLights;
    this.uniforms.uHeadCount.value = 0;
    for (const layer of this.fused) layer.setHeadlights?.(nightLights, playerLights);
    if (this.focusCar) {
      const { at, altitude } = this.focusCar;
      this.uniforms.uCar.value.set((mercatorX01(at[0]) - this.origin.x01) / perMeter, altitude, (mercatorY01(at[1]) - this.origin.y01) / perMeter);
    }

    // Cull after positioning effects and the car, so a newly intersected batch
    // immediately gets the full shader. The overhead map keeps the entire screen.
    const buildingFar = mapView ? Infinity : hazeGone(haze);
    // Index changes happen during the main draw, outside warmGpu's budget.
    // Defer optional terrain trims only through the fastest part of a turn.
    const trimBytes = this.fastTurn ? 0 : inFlightView ? 512 * 1024 : Infinity;
    // The plain far facades serve a flight as well as a drive: from up there most houses are far.
    this.world.cullBuildings(clip, this.uniforms.uCameraPos.value, buildingFar, !mapView, sweeping, trimBytes);

    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    const args = { defaultProjectionData: { mainMatrix: cam.mainMatrix.elements, fallbackMatrix: cam.mainMatrix.elements, tileMercatorCoords: [0, 0, 1, 1] }, shaderData: { variantName: 'mercator' } };
    const sceneEnd = performance.now();
    for (const layer of this.layers) {
      if (!layer.prerender) continue;
      try { layer.prerender(gl, args); }
      finally { this.renderer.resetState(); }
    }
    // scene layers update their state and placement first, then everything draws in one pass
    for (const layer of this.fused) {
      layer.render?.(gl, args);
      const lamps = playerLights > 0.02 && layer.focusLamps?.();
      if (lamps) this.placeHeadlights(lamps);
      layer.scene!.matrix.multiplyMatrices(this.mercatorToScene, layer.placement!);
      layer.scene!.matrixWorldNeedsUpdate = true;
    }
    this.placeGlows();
    this.renderer.autoClear = true;
    this.perfMonitor?.beginGpu();
    const layersEnd = performance.now();
    // each stage between its own marks; what falls between them is counted as the rest
    let warmEnd = layersEnd, matricesEnd = layersEnd, shadowEnd = layersEnd, drawStart = layersEnd, drawEnd = layersEnd, postStart = layersEnd, postEnd = layersEnd;
    try {
      this.warmGpu();
      warmEnd = performance.now();
      this.scene.updateMatrixWorld();
      this.postFx.setHaze(playerJetHaze.jets, this.sceneCamera.projectionMatrix, this.renderer.domElement.width / Math.max(1, this.renderer.domElement.height), performance.now() / 1000);
      matricesEnd = performance.now();
      this.updateShadow(above, mapView, flightDetail, perMeter);
      shadowEnd = performance.now();
      if (this.cover) {
        const at: LngLat = [lngFrom01(eye.x), latFrom01(eye.y)];
        // from high up a lawn is a colour, not blades
        const near = !mapView && !this.starting && above < 40;
        this.cover.update(this.renderer, near, this.world.revision, () => this.world.coverSurfaces(at[0], at[1], this.cover!.radius + 16));
      }
      if (this.trim) {
        const at: LngLat = [lngFrom01(eye.x), latFrom01(eye.y)], reach = this.trim.reach;
        this.trim.update(!mapView && !this.starting && above < reach, `${this.skinId} ${this.exaggeration} ${this.facadesReady}`,
          () => this.world.trimSites(at, reach, this.exaggeration, this.skinId));
      }
      drawStart = shadowEnd;
      this.postFx.begin(this.renderer, this.renderScale);
      this.renderer.render(this.scene, this.sceneCamera);
      // the water's rings and wakes bend what is under them
      if (placeRefractors()) this.postFx.refract(this.renderer, refractionScene, this.sceneCamera);
      drawEnd = performance.now();
      postStart = drawEnd;
      this.postFx.setView(this.sceneCamera.projectionMatrix, this.uniforms.uCameraPos.value);
      this.postFx.finish(this.renderer, this.lighting?.night ?? 0);
      this.keepForMirror();
      postEnd = performance.now();
    } finally {
      this.perfMonitor?.endGpu();
    }
    this.drawOverlays(gl, args);
    const markersStart = performance.now();
    for (const marker of this.markers) this.placeMarker(marker);
    const markersEnd = performance.now();
    this.emit('render', {});
    const frameEnd = performance.now();
    const monitor = this.perfMonitor;
    if (monitor) {
      const stages = {
        'perf.stage.game': this.updateCpuMs,
        'perf.stage.stream': streamEnd - cpuStart,
        'perf.stage.scene': sceneEnd - streamEnd,
        'perf.stage.layers': layersEnd - sceneEnd,
        'perf.stage.warm': warmEnd - layersEnd,
        'perf.stage.shadows': shadowEnd - matricesEnd,
        'perf.stage.draw': (matricesEnd - warmEnd) + (drawEnd - drawStart),
        'perf.stage.post': postEnd - postStart,
        'perf.stage.markers': markersEnd - markersStart,
        'perf.stage.render': frameEnd - markersEnd,
      };
      // the GPU query's end, layers drawn on their own, the state reset
      const counted = frameEnd - cpuStart - (stages['perf.stage.stream'] + stages['perf.stage.scene'] + stages['perf.stage.layers'] + stages['perf.stage.warm']
        + stages['perf.stage.shadows'] + stages['perf.stage.draw'] + stages['perf.stage.post'] + stages['perf.stage.markers'] + stages['perf.stage.render']);
      monitor.reportStages({ ...stages, 'perf.stage.other': Math.max(0, counted) });
      monitor.reportScene({
        renderScale: this.renderScale,
        format: this.postFx.format,
        samples: this.postFx.samples,
        passes: this.postFx.passes,
        bloom: this.postFx.bloomActive,
      });
      monitor.reportCpu(frameEnd - cpuStart + this.updateCpuMs);
    }
    this.updateCpuMs = 0;
    this.ahead.add(gl, performance.now());
  }

  /**
   * The game leaves this animation frame out: the graphics card is frames behind. Its time goes
   * into the next one. A repaint waiting meanwhile goes behind the game's next frame: ahead of it,
   * it would take each place that comes free, and the game would stand still under a moving map.
   */
  leaveFrameOut() {
    if (!this.gpuBehind()) return false;
    if (this.frame) {
      cancelAnimationFrame(this.frame);
      this.frame = 0;
      this.triggerRepaint();
    }
    return true;
  }

  /** The graphics card has as many frames waiting as it needs: another would only stand in the queue. */
  private gpuBehind() {
    if (this.starting || this.contextLost) return false;
    return this.ahead.full(this.renderer.getContext() as WebGL2RenderingContext, performance.now());
  }

  /** The graphics card is awake: it does the frames given since then (ms) as fast as they come. */
  gpuKeepsUp(since: number) {
    this.ahead.full(this.renderer.getContext() as WebGL2RenderingContext, performance.now());
    return this.ahead.keepsUp(since);
  }

  /** Only independent layers borrow the GL context after the scene draw. */
  private drawOverlays(gl: WebGL2RenderingContext, args: RenderArgs) {
    if (this.layers.length === this.fused.length) return;
    try {
      for (const layer of this.layers) {
        if (!this.fused.includes(layer)) layer.render?.(gl, args);
      }
    } finally {
      this.renderer.resetState();
    }
  }

  /** Next season: real → spring → summer → autumn → winter → real. */
  cycleSeason() {
    this.seasonMode = SEASON_MODES[(SEASON_MODES.indexOf(this.seasonMode) + 1) % SEASON_MODES.length];
    this.emit('seasonmode', { mode: this.seasonMode, season: this.season() });
    this.triggerRepaint();
    return this.seasonMode;
  }
  /** The season shown: chosen, or the real one at the place on screen. */
  season(): Season {
    if (this.seasonMode !== 'real') return this.seasonMode;
    const [lng, lat] = this.camera.state.center;
    return seasonAt(this.shownTime(lat, lng), lat);
  }
  /** Blend the trees toward the season over about a second. */
  private updateSeason() {
    const now = performance.now();
    const dt = this.seasonClock ? Math.min(0.1, (now - this.seasonClock) / 1000) : 1;
    this.seasonClock = now;
    if (now - this.seasonGoal.at > 1000 || this.seasonGoal.mode !== this.seasonMode) {
      this.seasonGoal = { index: SEASONS.indexOf(this.season()), at: now, mode: this.seasonMode };
    }
    const target = this.seasonGoal.index;
    const w = seasonWeights.value;
    const step = dt / 1.1;
    let moving = false;
    for (let i = 0; i < 4; i++) {
      const goal = i === target ? 1 : 0;
      const value = w.getComponent(i);
      const next = goal > value ? Math.min(goal, value + step) : Math.max(goal, value - step);
      if (next !== value) moving = true;
      w.setComponent(i, next);
    }
    // lying snow follows the place (its climate and how high it lies), same soft blend. Asked once a
    // ~10 km cell: a hill climbed in town must not turn the whole town white
    const [lng, lat] = this.camera.state.center;
    const cell = `${Math.round(lng * 10)}:${Math.round(lat * 10)}`;
    if (this.snowPlace?.cell !== cell) {
      const ground = this.groundAt([lng, lat], null);
      const goal = snowCoverAt(lat, lng, ground ?? 0);
      this.snowPlace = { cell: ground == null ? '' : cell, goal };
    }
    const snowGoal = this.snowPlace.goal;
    const snowNext = snowGoal > snowCover.value
      ? Math.min(snowGoal, snowCover.value + step)
      : Math.max(snowGoal, snowCover.value - step);
    if (snowNext !== snowCover.value) moving = true;
    snowCover.value = snowNext;
    if (moving) this.triggerRepaint();
  }
  /** the snow of the last ~10 km cell asked about */
  private snowPlace: { cell: string; goal: number } | null = null;
  /** the time zone of the last ~10 km cell asked about */
  private clockZone: { cell: string; timeZone: string } | null = null;

  /** The moment the sky shows where the car is (or the view centre), and that place's time zone. */
  localTime(): { at: Date; timeZone: string } {
    const [lng, lat] = this.focusCar?.at ?? this.camera.state.center;
    const cell = `${Math.round(lng * 10)}:${Math.round(lat * 10)}`;
    if (this.clockZone?.cell !== cell) this.clockZone = { cell, timeZone: placeZone(lat, lng) };
    return { at: this.clockTime(lat, lng), timeZone: this.clockZone.timeZone };
  }

  /** The moment the world is lit for: the place's real time unless T or ?time= says otherwise. */
  private shownTime(lat: number, lng: number) {
    if (this.timeRoll) {
      const k = (performance.now() - this.timeRoll.start) / TIME_ROLL_MS;
      if (k < 1) {
        const e = k * k * (3 - 2 * k);
        return new Date(this.timeRoll.from + (this.timeRoll.to - this.timeRoll.from) * e);
      }
      this.timeRoll = null;
    }
    if (this.modeDate) return this.modeDate;
    if (this.fixedClock) return placeMoment(new Date(), lat, lng, ...this.fixedClock);
    return new Date();
  }
  private sunClip = new THREE.Vector4();
  private sunSeen = new THREE.Vector3();
  private sunTint = new THREE.Color();
  /** The sun's lens flare: where the sun is in the picture. What hides it the last pass sees for itself (postFx). */
  private updateFlare() {
    const l = this.lighting;
    const sun = l && skyPlace(l.sunDir, skyUniforms.uSkyDip.value, this.sunSeen);
    const at = sun ? this.sunClip.set(sun.x, sun.y, sun.z, 0).applyMatrix4(this.sceneCamera.projectionMatrix) : null;
    const up = l ? THREE.MathUtils.smoothstep(l.sunPos.altitude, -0.01, 0.02) : 0;
    if (!l || !at || at.w <= 0 || up <= 0) { this.postFx.setSun(0, 0, 0, 0); return; }
    const x = 0.5 + 0.5 * at.x / at.w, y = 0.5 + 0.5 * at.y / at.w;
    const radius = SUN_RADIUS * 0.5 / Math.tan(this.camera.state.fov * Math.PI / 360);
    // it comes up as the sun moves in from the picture's edge, not all at once
    const inside = THREE.MathUtils.smoothstep(Math.min(x, y, 1 - x, 1 - y), -radius, 0.06);
    const low = 1 - l.day;
    this.sunTint.setRGB(1, 0.9 - 0.32 * low, 0.72 - 0.46 * low);
    this.postFx.setSun(x, y, radius, inside * up * (1 - 0.35 * low), this.sunTint);
  }

  /**
   * The sun's shadow map follows the car (or the middle of the view), a little ahead of it where
   * the camera looks. The shadows fade in with the sun over the horizon and out high above the
   * city (a texel of a map this size is too coarse from up there, and the shadows too small).
   */
  private updateShadow(above: number, mapView: boolean, flightDetail: number, perMeter: number) {
    if (!this.sunShadow.enabled) return;
    // as the sunlight on the streets does (see sunReach: no low sun lights what it cannot shadow)
    const strength = mapView || !this.lighting ? 0
      : sunReach(this.lighting.sunPos.altitude) * (1 - THREE.MathUtils.smoothstep(above, 220, 480)) * (1 - flightDetail);
    const focus = this.shadowFocus;
    if (this.focusCar) focus.copy(this.uniforms.uCar.value);
    else {
      const [lng, lat] = this.camera.state.center;
      focus.set((mercatorX01(lng) - this.origin.x01) / perMeter, this.camera.state.elevation, (mercatorY01(lat) - this.origin.y01) / perMeter);
    }
    const ahead = this.shadowAhead.subVectors(focus, this.uniforms.uCameraPos.value).setY(0);
    if (ahead.lengthSq() > 1) ahead.normalize(); else ahead.set(0, 0, 0);
    // the car's height over the ground: the higher, the further the shadows reach
    let height = 0;
    if (this.focusCar && strength >= 0.01) {
      const ground = this.groundAt(this.focusCar.at, null);
      if (ground != null) height = this.focusCar.altitude - ground;
    }
    // (both of the whole scene: a landmark's or a station canopy's shadow stopped with the sharp map)
    const wideDrawn = this.sunShadow.update(this.renderer, this.scene, focus, ahead, this.uniforms.uSun.value, strength, undefined, height);
    // the sharp one on the street only: from 25-60 m up its 90 m square is under the nose and
    // the wide map does.
    const near = strength * (1 - THREE.MathUtils.smoothstep(height, 25, 60));
    this.nearShadow.update(this.renderer, this.scene, focus, ahead, this.uniforms.uSun.value, near, undefined, 0, wideDrawn);
    // what moves, round where our own shadow falls (in flight, down the sun's rays from us)
    const sun = this.uniforms.uSun.value;
    const along = height > 0.5 ? this.movingShadow.shadowDistance(height, sun) : null;
    this.movingFocus.copy(focus);
    if (along != null) this.movingFocus.addScaledVector(sun, -along);
    const startMoving = this.perfMonitor ? performance.now() : 0;
    this.movingShadow.drawMoving(this.renderer, this.movingCasters, this.movingFocus, ahead, sun, strength, true);
    this.perfMonitor?.reportStages({ 'perf.stage.movingShadows': performance.now() - startMoving });
    this.movingCasters.clear();
  }

  // The chase target can be airborne or well uphill from the camera.
  private windowDetail(mapView: boolean) {
    if (mapView) return 0;
    const eye = this.camera.cameraMercator;
    const ground = this.relief ? this.world.groundAt(lngFrom01(eye.x), latFrom01(eye.y)) : 0;
    return ground == null ? 0 : 1 - THREE.MathUtils.smoothstep(this.camera.cameraAltitude() - ground, 15, 35);
  }

  /** Sun or moon light for this place and moment; recomputed twice a second. */
  private updateLighting(eye: THREE.Vector3, perMeter: number) {
    const now = performance.now();
    this.advanceHeldTime(now);
    // while the clock rolls to a new time of day or runs with T held: every frame, and keep drawing
    if (this.timeRoll || this.timeHold) this.triggerRepaint();
    if (!this.lighting || this.timeRoll || this.timeHold || now - this.lightClock > 500) {
      this.lightClock = now;
      const [lng, lat] = this.camera.state.center;
      const date = this.shownTime(lat, lng);
      const wasDark = this.isDark();
      this.lighting = computeLighting(date, lat, lng);
      const l = this.lighting;
      // from dusk on: by day there is nothing to see of it
      // (twice a second at most: with T held the light is worked out every frame)
      if (l.night > 0 && now - this.glowClock > 500) {
        this.glowClock = now;
        const at = this.focusCar?.at ?? this.camera.state.center;
        this.nightGlow = skyGlow(this.world.housesAround(at), this.cityGlow.at(at));
      }
      const dark = this.isDark();
      if (wasDark !== dark) this.emit('darknesschange', { dark });
      const u = this.uniforms;
      u.uSun.value.copy(l.dir);
      u.uSunColor.value.copy(l.sun);
      u.uAmbient.value.copy(l.ambient);
      u.uNight.value = l.night;
      // cloud shadows by day: none at night, full once the sun is 12° up; fewer under a clear sky
      u.uClouds.value = Math.min(1, Math.max(0, l.sunPos.altitude * 180 / Math.PI / 12)) * this.sky.clouds.shade;
      u.uFogColor.value.copy(l.sky);
      this.renderer.setClearColor(new THREE.Color().setRGB(l.sky.r, l.sky.g, l.sky.b, THREE.SRGBColorSpace));
      // colour grade by the time of day: warmer and punchier at sunset, cooler and brighter
      // at dawn, a little greyer at night
      this.grade = {
        saturate: 1.2 + 0.12 * l.warm - 0.18 * l.night,
        contrast: 1.06 + 0.05 * l.warm + 0.03 * l.night,
        sepia: 0.12 * l.warm,
        hue: -6 * l.cool,
        brightness: 1 + 0.03 * l.cool,
      };
      this.applyGrade();
    }
    const at: [number, number] = [lngFrom01(eye.x), latFrom01(eye.y)];
    const eyeScene = new THREE.Vector3((eye.x - this.origin.x01) / perMeter, eye.z / perMeter, (eye.y - this.origin.y01) / perMeter);
    this.sky.update({
      eye: eyeScene, unproject: this.sceneCamera.projectionMatrixInverse,
      rows: this.canvas.height * this.renderScale, seconds: this.uniforms.uClock.value,
      glow: this.nightGlow,
      renderer: this.renderer, at, cover: this.fixedClouds, shown: this.shownTime(at[1], at[0]).getTime(),
      reach: this.uniforms.uFogFar.value,
    }, this.lighting);
    this.lightLayers(this.lighting);
  }

  private glowAt = new THREE.Vector3();
  private worldGlows = Math.min(MAX_GLOWS, JUDGMENT_DAY.fire.worldLights);
  /** Fires and blasts (the car layer's glow pool) onto the ground and walls, in scene metres. */
  private placeGlows() {
    const u = this.uniforms, frame = glowLights.frame;
    u.uGlowCount.value = 0;
    if (!frame || !this.fused.some((layer) => layer.scene === frame)) return;
    const picked = glowLights.pick(glowLights.eye, this.worldGlows);
    const gain = JUDGMENT_DAY.fire.worldGain;
    for (let i = 0; i < picked.length; i++) {
      const g = picked[i];
      this.glowAt.set(g.x, g.y, g.z).applyMatrix4(frame.matrix);
      u.uGlowPos.value[i].set(this.glowAt.x, this.glowAt.y, this.glowAt.z, g.range * 1.4);
      u.uGlowColor.value[i].set(g.r * gain, g.g * gain, g.b * gain);
    }
    u.uGlowCount.value = picked.length;
  }

  /** each layer's lights, looked for again every two seconds (not a walk over every car each frame) */
  private layerLights = new Map<THREE.Scene, { lights: THREE.Light[]; at: number }>();
  private lightRotation = new THREE.Matrix4();
  private lightDir = new THREE.Vector3();
  private lightTint = new THREE.Color();
  private neutralLight = new THREE.Color();

  private neutralizeLight(color: THREE.Color, amount: number) {
    const luminance = 0.2126 * color.r + 0.7152 * color.g + 0.0722 * color.b;
    color.lerp(this.neutralLight.setScalar(luminance), amount);
  }

  /** The car layer's own lights follow the sun: direction, colour and strength. */
  private lightLayers(l: Lighting) {
    const now = performance.now();
    for (const layer of this.fused) {
      const scene = layer.scene!;
      const neutral = layer.id === 'vehicle' && !JUDGMENT_DAY.enabled ? l.night : 0;
      const moon = JUDGMENT_DAY.enabled ? THREE.MathUtils.smoothstep(l.night, 0.25, 1) : 0;
      this.lightRotation.extractRotation(scene.matrix).invert();
      let found = this.layerLights.get(scene);
      if (!found || now - found.at > 2000) {
        const lights: THREE.Light[] = [];
        scene.traverse((object) => { if ((object as THREE.Light).isLight) lights.push(object as THREE.Light); });
        this.layerLights.set(scene, found = { lights, at: now });
      }
      for (const light of found.lights) {
        light.userData.base ??= { intensity: light.intensity, color: light.color.clone() };
        const base = light.userData.base as { intensity: number; color: THREE.Color };
        if ((light as THREE.HemisphereLight).isHemisphereLight) {
          // Day stays as tuned. At night the fill follows the sky, with just enough left to read the body.
          light.intensity = base.intensity * (0.12 + 0.88 * l.level);
          // Judgment Day: a weaker fill still, the moon and the fires give the body its shape
          if (JUDGMENT_DAY.enabled) light.intensity *= 1 + (JUDGMENT_DAY.night.vehicleFill / 0.2 - 1) * l.night;
          this.lightTint.setRGB(l.ambient.r / 0.72, l.ambient.g / 0.73, l.ambient.b / 0.75);
          light.color.copy(base.color).multiply(this.lightTint);
          if (neutral) this.neutralizeLight(light.color, neutral);
          continue;
        }
        if ((light as THREE.DirectionalLight).isDirectionalLight) {
          const dl = light as THREE.DirectionalLight;
          const strength = (l.sun.r + l.sun.g + l.sun.b) / 3 / 0.61;
          dl.intensity = base.intensity * Math.max(0.06, strength);
          const sunR = l.sun.r / 0.64, sunG = l.sun.g / 0.62, sunB = l.sun.b / 0.57;
          dl.color.setRGB(sunR, sunG, sunB).multiplyScalar(1 / Math.max(1, sunR, sunG, sunB));
          if (neutral) this.neutralizeLight(dl.color, neutral);
          if (!dl.target.parent) scene.add(dl.target);
          dl.target.position.set(0, 0, 0);
          // the key light comes from the sun; the rim keeps its offset around it
          this.lightDir.copy(l.dir).applyMatrix4(this.lightRotation).normalize();
          if (dl.userData.rim === undefined) dl.userData.rim = dl.position.x < 0;
          // Keep the moon directional. The opposite side is mostly lit by nearby fires.
          if (moon) {
            const key = base.intensity * Math.max(l.sun.r, l.sun.g, l.sun.b);
            dl.intensity = THREE.MathUtils.lerp(dl.intensity, key * (dl.userData.rim ? JUDGMENT_DAY.night.rim : 1), moon);
            this.lightTint.set(JUDGMENT_DAY.moon.color);
            const peak = Math.max(0.001, this.lightTint.r, this.lightTint.g, this.lightTint.b);
            dl.color.lerp(this.lightTint.multiplyScalar(1 / peak), moon);
          }
          if (dl.userData.rim) this.lightDir.set(-this.lightDir.x, this.lightDir.y, -this.lightDir.z);
          dl.position.copy(this.lightDir).multiplyScalar(40);
        }
      }
    }
  }

  // WebGLSync objects and program handles are invalid across a GPU reset.
  // Three restores its own caches, but it doesn't know about our queues.
  private loseContext() {
    this.contextLost = true;
    this.ahead.forget();
    clearMirror();
    this.bootFence = this.gpuWarmFence = null;
    this.gpuWarmSubmitted.length = 0;
    this.startupPreparation = null;
    this.startupWarmVariants = new WeakMap();
    this.facadeLinkStarted = false;
    this.sky.clouds.forget();
    this.sunShadow.resetContext();
    this.nearShadow.resetContext();
    this.movingShadow.resetContext();
    this.emit('webglcontextlost', {});
  }

  private restoreContext() {
    this.contextLost = false;
    flatFromFirstVertex(this.renderer.getContext() as WebGL2RenderingContext);
    this.renderer.setClearColor(new THREE.Color(SKY));
    this.world.root.traverse(object => { if (object instanceof Forest) object.forget(); });
    if (this.starting) {
      // Re-upload previously completed tiles under the loader. Pending ones
      // already have their original layer mask saved and must stay queued once.
      this.world.root.traverse(object => {
        if (object instanceof THREE.Mesh && !(object instanceof Forest) && !this.gpuWarmLayers.has(object)) this.world.onMesh(object);
      });
      this.gpuWarmSortedLength = -1;
    }
    this.emit('webglcontextrestored', {});
    this.triggerRepaint();
  }

  private updateBootReach() {
    const { width, height, center } = this.camera.state;
    const reach = bootReach(this.extraReach ?? 0, width || 1, height || 1, center?.[1]);
    this.world.bootFullRadius = reach.full;
    this.world.bootLiteRadius = reach.lite;
    this.world.bootMapRadius = reach.map;
  }

  // Hidden tabs may get no animation frames. Keep fetching and building
  // the spawn area without drawing, running gameplay or advancing the camera.
  private loadHiddenCity() {
    if (this.removed || !this.starting || !document.hidden) return;
    this.updateBootReach();
    this.world.update(this.camera.state.center, 0, true, undefined, false,
      this.focusCar?.at, undefined, 0, true);
    if (!this.world.bootHold || this.world.busy()) {
      this.backgroundTimer = setTimeout(() => this.loadHiddenCity(), 1000);
    }
  }

  // ---- input (intro screen navigation; disabled while driving) --------------
  private bindInput() {
    const listen = (target: EventTarget, type: string, fn: EventListener, options?: AddEventListenerOptions) => {
      target.addEventListener(type, fn, options);
      this.cleanups.push(() => target.removeEventListener(type, fn, options));
    };
    listen(document, 'visibilitychange', () => {
      clearTimeout(this.backgroundTimer);
      if (document.hidden) this.loadHiddenCity();
      else this.triggerRepaint();
    });
    this.loadHiddenCity();
    this.cleanups.push(() => clearTimeout(this.backgroundTimer));
    // Three's listeners run first, including its preventDefault() on loss.
    listen(this.canvas, 'webglcontextlost', () => this.loseContext());
    listen(this.canvas, 'webglcontextrestored', () => this.restoreContext());
    let drag: { button: number; x: number; y: number; moved: boolean } | null = null;
    listen(this.canvas, 'pointerdown', ((e: PointerEvent) => {
      drag = { button: e.button, x: e.clientX, y: e.clientY, moved: false };
    }) as EventListener);
    listen(window, 'pointermove', ((e: PointerEvent) => {
      if (!drag) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (Math.hypot(dx, dy) > 3) drag.moved = true;
      if (!drag.moved) return;
      const s = this.camera.state;
      if (drag.button === 0 && this.interactive.pan) {
        const rect = this.canvas.getBoundingClientRect();
        const a = this.unproject([drag.x - rect.left, drag.y - rect.top]);
        const b = this.unproject([e.clientX - rect.left, e.clientY - rect.top]);
        this.jumpTo({ center: [s.center[0] - (b.lng - a.lng), s.center[1] - (b.lat - a.lat)] });
      } else if (drag.button === 2 && this.interactive.rotate) {
        this.jumpTo({ bearing: s.bearing + dx * 0.4, pitch: s.pitch - dy * 0.3 });
      }
      drag.x = e.clientX;
      drag.y = e.clientY;
    }) as EventListener);
    listen(window, 'pointerup', ((e: PointerEvent) => {
      const d = drag;
      drag = null;
      if (!d || d.moved || d.button !== 0 || e.target !== this.canvas) return;
      const rect = this.canvas.getBoundingClientRect();
      const point = { x: e.clientX - rect.left, y: e.clientY - rect.top };
      this.emit('click', { point, lngLat: this.unproject(point), originalEvent: e });
    }) as EventListener);
    listen(this.canvas, 'wheel', ((e: WheelEvent) => {
      if (!this.interactive.pan) return;
      e.preventDefault();
      // pixels; Firefox may send lines. A touchpad pinch arrives as a wheel with ctrlKey and small steps.
      const delta = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1);
      const from = this.pendingZoom?.zoom ?? this.camera.state.zoom;
      const zoom = Math.min(22, Math.max(12, from - delta * (e.ctrlKey ? 0.012 : 0.0022)));
      // zoom toward the point under the cursor, like any map
      const rect = this.canvas.getBoundingClientRect();
      const at = { x: e.clientX - rect.left, y: e.clientY - rect.top };
      const before = this.unproject(at);
      const state = this.camera.state;
      const origin = state.center;
      state.zoom = zoom;
      this.camera.update();
      const after = this.unproject(at);
      const center: LngLat = [origin[0] + before.lng - after.lng, origin[1] + before.lat - after.lat];
      this.jumpTo({ center, zoom });
    }) as EventListener, { passive: false });
    listen(this.canvas, 'contextmenu', (e) => e.preventDefault());
    listen(window, 'keydown', ((e: KeyboardEvent) => {
      if (e.code !== 'KeyT' || e.repeat) return;
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement || e.target instanceof HTMLTextAreaElement) return;
      // Alt+T: the season (Ctrl+T is the browser's new tab, the page never gets it)
      if (e.altKey) {
        e.preventDefault();
        this.timeHold = this.timeTap = null;
        this.cycleSeason();
        return;
      }
      // the keys' own times: a frame that hangs between the taps (the first one starts the sky rolling) does not part them
      if (!e.shiftKey && this.timeTap && e.timeStamp - this.timeTap.up < TIME_DOUBLE_TAP_MS) {
        const { before } = this.timeTap;
        this.timeTap = null;
        this.timeHold = null;
        this.setTimeMode(this.nextTimePreset(before));
      } else {
        // a tap or a hold: told apart on release (timeKeyUp) or by the frame (advanceHeldTime); with Shift
        // a hold runs the clock back
        const [lng, lat] = this.camera.state.center;
        this.timeHold = { down: performance.now(), last: 0, before: { mode: this.timeMode, at: this.shownTime(lat, lng).getTime() }, back: e.shiftKey };
        this.timeTap = null;
        this.triggerRepaint();
      }
    }) as EventListener);
    listen(window, 'keyup', ((e: KeyboardEvent) => {
      if (e.code === 'KeyT') this.timeKeyUp(e.timeStamp);
    }) as EventListener);
    // the key's release is lost with the focus: the clock stops where it is
    listen(window, 'blur', () => { if (this.timeHold?.last) this.timeKeyUp(); else this.timeHold = null; });
  }

  remove() {
    const debug = globalThis as typeof globalThis & { __threeMap?: ThreeMap };
    if (debug.__threeMap === this) delete debug.__threeMap;
    if (this.bootFence) (this.renderer.getContext() as WebGL2RenderingContext).deleteSync(this.bootFence);
    if (this.gpuWarmFence) (this.renderer.getContext() as WebGL2RenderingContext).deleteSync(this.gpuWarmFence);
    this.gpuWarmQueue.length = 0;
    this.gpuWarmSubmitted.length = 0;
    this.gpuWarmTarget?.dispose();
    this.removed = true;
    this.cityGlow.dispose();
    this.postFx.dispose();
    this.cover?.dispose();
    this.cover = null;
    this.trim?.dispose();
    this.trim = null;
    clearMirror();
    this.sunShadow.dispose();
    this.nearShadow.dispose();
    this.movingShadow.dispose();
    cancelAnimationFrame(this.frame);
    for (const fn of this.cleanups) fn();
    this.resizeObserver.disconnect();
    for (const layer of [...this.layers]) this.removeLayer(layer.id);
    for (const marker of [...this.markers]) marker.remove();
    this.world.dispose();
    this.sky.dispose();
    this.renderer.dispose();
    this.canvas.remove();
    this.markerLayer.remove();
    this.spawnMarkerLayer.remove();
  }
}
