import * as THREE from 'three';

// MapLibre's Mercator camera, reproduced so existing gameplay code (zoom, pitch,
// bearing, jumpTo) and the existing custom Three.js layers keep working as is.
// Port of MercatorTransform._calcMatrices (maplibre-gl 6, no roll, no offset).

/** MapLibre's earth radius; its "meters" in custom layers use this. */
export const MAPLIBRE_EARTH_RADIUS = 6371008.8;
const TILE_SIZE = 512;
const MAX_HORIZON_ANGLE = 89.25;
export const DEFAULT_FOV = 36.87;

export type CameraState = {
  center: [number, number];
  zoom: number;
  pitch: number;
  bearing: number;
  /** ground elevation at the center, meters (already exaggerated) */
  elevation: number;
  width: number;
  height: number;
  fov: number;
  minFarMeters?: number;
};

export function mercatorX01(lng: number) { return (180 + lng) / 360; }
export function mercatorY01(lat: number) {
  return (180 - (180 / Math.PI) * Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360))) / 360;
}
export function lngFrom01(x: number) { return x * 360 - 180; }
export function latFrom01(y: number) { return (360 / Math.PI) * Math.atan(Math.exp(((180 - y * 360) * Math.PI) / 180)) - 90; }
/** Mercator units (0..1 world) per meter at a latitude, MapLibre convention. */
export function mercatorPerMeter(lat: number) {
  return 1 / (2 * Math.PI * MAPLIBRE_EARTH_RADIUS * Math.cos((lat * Math.PI) / 180));
}

/** Frame the hull and the full beam footprint with a margin on every edge. */
export function saucerCamera(lat: number, altitude: number, surface: number, hullRadius: number, impactRadius: number,
  viewport: { width: number; height: number; fov?: number }, distanceScale: number) {
  const pitch = 64;
  const angle = pitch * Math.PI / 180;
  const upper = altitude + 27;
  const lower = Math.min(altitude, surface);
  const elevation = (upper + lower) / 2;
  const tan = Math.tan((viewport.fov ?? DEFAULT_FOV) * Math.PI / 360);
  const height = Math.max(1, viewport.height);
  const aspect = Math.max(1, viewport.width) / height;
  const fit = (radius: number, offset: number) => {
    const near = radius * Math.sin(angle) + offset * Math.cos(angle);
    const vertical = (radius * Math.cos(angle) + Math.abs(offset) * Math.sin(angle)) / (tan * 0.76);
    const horizontal = radius / (tan * aspect * 0.76);
    return near + Math.max(vertical, horizontal);
  };
  const distance = Math.max(265 * distanceScale, fit(hullRadius, upper - elevation), fit(impactRadius, lower - elevation));
  const zoom = Math.log2(height / (2 * tan * distance * TILE_SIZE * mercatorPerMeter(lat)));
  return { zoom, pitch, elevation };
}

export class MapCamera {
  state: CameraState = { center: [0, 0], zoom: 16, pitch: 0, bearing: 0, elevation: 0, width: 1, height: 1, fov: DEFAULT_FOV };
  /** world pixels (x, y at worldSize, z meters) → clip */
  readonly viewProj = new THREE.Matrix4();
  readonly invViewProj = new THREE.Matrix4();
  /** mercator 0..1 (z in mercator units) → clip: MapLibre's custom layer mainMatrix */
  readonly mainMatrix = new THREE.Matrix4();
  /** camera position in mercator 0..1 (z in mercator units) */
  readonly cameraMercator = new THREE.Vector3();
  worldSize = 1;
  pixelsPerMeter = 1;
  cameraToCenterDistance = 1;
  /** the state the matrices were last built for (every marker and projection asks for them) */
  private built = new Float64Array(10).fill(Number.NaN);
  /** temporaries reused: update() runs every frame the camera moves, project() per marker */
  private readonly scratchM = new THREE.Matrix4();
  private readonly scratchT = new THREE.Matrix4();
  private readonly scratchA = new THREE.Vector4();
  private readonly scratchB = new THREE.Vector4();

  update() {
    const s = this.state;
    const b = this.built;
    if (b[0] === s.center[0] && b[1] === s.center[1] && b[2] === s.zoom && b[3] === s.pitch && b[4] === s.bearing
      && b[5] === s.elevation && b[6] === s.width && b[7] === s.height && b[8] === s.fov && b[9] === (s.minFarMeters ?? 0)) return;
    b[0] = s.center[0]; b[1] = s.center[1]; b[2] = s.zoom; b[3] = s.pitch; b[4] = s.bearing;
    b[5] = s.elevation; b[6] = s.width; b[7] = s.height; b[8] = s.fov;
    b[9] = s.minFarMeters ?? 0;
    const fovRad = (s.fov * Math.PI) / 180;
    this.worldSize = TILE_SIZE * 2 ** s.zoom;
    this.pixelsPerMeter = mercatorPerMeter(s.center[1]) * this.worldSize;
    this.cameraToCenterDistance = (0.5 / Math.tan(fovRad / 2)) * s.height;
    const x = mercatorX01(s.center[0]) * this.worldSize;
    const y = mercatorY01(s.center[1]) * this.worldSize;
    const pitchRad = (s.pitch * Math.PI) / 180;
    const horizonPitch = Math.min(s.pitch, MAX_HORIZON_ANGLE);
    const limitedPitch = (horizonPitch * Math.PI) / 180;
    const cameraToSeaLevel = Math.max(this.cameraToCenterDistance / 2, this.cameraToCenterDistance + (s.elevation * this.pixelsPerMeter) / Math.cos(limitedPitch));

    // far plane: same construction as MapLibre (horizon-limited)
    const minElevation = Math.min(s.elevation, this.cameraAltitude() - 100);
    const lowest = minElevation < 0 ? cameraToSeaLevel - (minElevation * this.pixelsPerMeter) / Math.cos(limitedPitch) : cameraToSeaLevel;
    const groundAngle = Math.PI / 2 + limitedPitch;
    const fovAbove = fovRad * 0.5;
    const clamp = (v: number) => Math.min(Math.PI - 0.01, Math.max(0.01, v));
    const topHalf = (Math.sin(fovAbove) * lowest) / Math.sin(clamp(Math.PI - groundAngle - fovAbove));
    const horizon = this.cameraToCenterDistance * Math.min(Math.tan(((90 - horizonPitch) * Math.PI) / 180) * 0.85, Math.tan(((MAX_HORIZON_ANGLE - horizonPitch) * Math.PI) / 180));
    const horizonAngle = Math.atan(horizon / this.cameraToCenterDistance);
    const minToHorizon = ((90 - MAX_HORIZON_ANGLE) * Math.PI) / 180;
    const toHorizon = horizonAngle > minToHorizon ? 2 * horizonAngle * 0.5 : minToHorizon;
    const topHalfHorizon = (Math.sin(toHorizon) * lowest) / Math.sin(clamp(Math.PI - groundAngle - toHorizon));
    const skyRange = 3000 * THREE.MathUtils.smoothstep(s.pitch, 75, 96);
    const farZ = Math.max(Math.max(b[9], skyRange) * this.pixelsPerMeter, (Math.cos(Math.PI / 2 - limitedPitch) * Math.min(topHalf, topHalfHorizon) + lowest) * 1.01);
    // Near plane in *meters*, not raw screen px. `height/N` grows on tall canvases
    // and clips bumper-cam façades → a floating far wall / roof with a gap to the street.
    const nearMeters = 0.75;
    // High up (the map view, a far zoom) nothing is that close: the near plane follows the
    // height, else the depth buffer had no precision left at the ground and roads flickered
    const heightMeters = this.cameraAltitude() - s.elevation;
    const highNear = heightMeters > 150 ? heightMeters * 0.1 * this.pixelsPerMeter : 0;
    const nearZ = Math.max(
      0.8,
      Math.min(this.cameraToCenterDistance * 0.025, nearMeters * this.pixelsPerMeter),
      Math.min(this.cameraToCenterDistance * 0.5, highNear),
    );

    const top = nearZ * Math.tan(fovRad / 2);
    const right = top * (s.width / s.height);
    const m = this.scratchM.makePerspective(-right, right, top, -top, nearZ, farZ);
    const t = this.scratchT;
    m.multiply(t.makeScale(1, -1, 1));
    m.multiply(t.makeTranslation(0, 0, -this.cameraToCenterDistance));
    m.multiply(t.makeRotationX(pitchRad));
    m.multiply(t.makeRotationZ((-s.bearing * Math.PI) / 180));
    m.multiply(t.makeTranslation(-x, -y, 0));
    m.multiply(t.makeScale(1, 1, this.pixelsPerMeter));
    m.multiply(t.makeTranslation(0, 0, -s.elevation));
    this.viewProj.copy(m);
    this.invViewProj.copy(m).invert();
    // custom layer matrix: mercator 0..1 and z in mercator units
    this.mainMatrix.copy(m).multiply(t.makeScale(this.worldSize, this.worldSize, this.worldSize / this.pixelsPerMeter));

    const eye = this.scratchA.set(0, 0, -1, 1).applyMatrix4(this.invViewProj);
    this.cameraMercator.set(eye.x / eye.w / this.worldSize, eye.y / eye.w / this.worldSize, (eye.z / eye.w) * mercatorPerMeter(s.center[1]));
  }

  cameraAltitude() {
    const s = this.state;
    const altitude = (Math.cos(s.pitch * Math.PI / 180) * this.cameraToCenterDistance) / this.pixelsPerMeter;
    return altitude + s.elevation;
  }

  /** lng/lat at `altitude` meters → CSS pixels. Behind the camera gives non-finite values. */
  project(lng: number, lat: number, altitude = 0) {
    const v = this.scratchA.set(mercatorX01(lng) * this.worldSize, mercatorY01(lat) * this.worldSize, altitude, 1).applyMatrix4(this.viewProj);
    if (v.w <= 0) return { x: Number.NaN, y: Number.NaN };
    return { x: (v.x / v.w + 1) * 0.5 * this.state.width, y: (1 - v.y / v.w) * 0.5 * this.state.height };
  }

  /** CSS pixel → lng/lat on the plane at `altitude` meters, or null above the horizon. */
  unproject(px: number, py: number, altitude = this.state.elevation): [number, number] | null {
    const nx = (px / this.state.width) * 2 - 1;
    const ny = 1 - (py / this.state.height) * 2;
    const a = this.scratchA.set(nx, ny, -1, 1).applyMatrix4(this.invViewProj);
    const b = this.scratchB.set(nx, ny, 1, 1).applyMatrix4(this.invViewProj);
    a.divideScalar(a.w);
    b.divideScalar(b.w);
    const dz = b.z - a.z;
    if (Math.abs(dz) < 1e-12) return null;
    const t = (altitude - a.z) / dz;
    if (t < 0) return null;
    const x = a.x + (b.x - a.x) * t;
    const y = a.y + (b.y - a.y) * t;
    return [lngFrom01(x / this.worldSize), latFrom01(y / this.worldSize)];
  }
}
