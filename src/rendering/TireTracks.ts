import * as THREE from 'three';
import { METERS_PER_DEGREE, offsetPosition, type Position } from '@/game/VehicleController';
import { ribbonEdge, type TrailPoint } from '@/game/trailGeometry';
import { darkDecal } from '@/world3d/map/darkDecal';

/** how far behind the car the tracks reach (m), and the rows of marks kept (one per 0.35 m or more) */
const LENGTH = 56, KEEP = 192;
/** the marks of a row: rear left, rear right, front left, front right; a tank's two belts use the first pair */
const WHEELS = 4;
/** the rows kept, and the one that follows the tyres until the next is laid */
const ROWS = KEEP + 1;
/** every mark is a quad of its own: a cleat, or a tyre's piece of ribbon from the row before to this one */
const CORNERS = 4;
/** the marks are measured from a point on the road; from a nearer one once the car is this far from it (m) */
const ANCHOR_REACH = 256;

/** A tyre's place under the car in the scene frame (x across, z forward), in scene units. */
export type TyreSpot = { x: number; z: number; shoulder?: number };

/** A tank's mark: metres between cleats, how long each cleat is along the run, how wide the belt is,
 * and how far behind the origin the belt leaves the ground. */
export type TreadMark = { pitch: number; shoe: number; width: number; rear?: number };

/** Fades a mark with its distance from the car, and a cleat (`soft`) toward its edges, so that it is
 * a blur rather than a hard bar. `car`: where it is among the marks (x, z), and how far they reach. */
function fadeMark<T extends THREE.Material>(material: T, car: { value: THREE.Vector3 }, soft: { value: number }): T {
  const prior = material.onBeforeCompile;
  const priorKey = material.customProgramCacheKey.bind(material);
  material.onBeforeCompile = function (shader, renderer) {
    prior.call(this, shader, renderer);
    shader.uniforms.uTrackCar = car;
    shader.uniforms.uTrackSoft = soft;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uTrackCar;\nattribute vec2 aCorner;\nvarying vec3 vMark;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vMark = vec3(aCorner, clamp((uTrackCar.z - distance(position.xz, uTrackCar.xy)) / (0.57 * uTrackCar.z), 0.0, 1.0));`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uTrackSoft;\nvarying vec3 vMark;')
      .replace('#include <color_fragment>', `#include <color_fragment>
        float edge = min(min(vMark.x, 1.0 - vMark.x), min(vMark.y, 1.0 - vMark.y));
        diffuseColor.a *= vMark.z * mix(1.0, smoothstep(0.0, 0.32, edge), uTrackSoft);`);
  };
  material.customProgramCacheKey = () => priorKey() + '|track-mark';
  material.needsUpdate = true;
  return material;
}

/**
 * The marks tyres and tank belts leave on the road. They lie still while the scene goes along with
 * the car, so a mark is written once, in metres from a point on the road (the anchor), and the mesh
 * is moved instead: each frame writes only the row under the tyres and the end of the one before it.
 * The rows go round and round the same buffers.
 */
export class TireTracks {
  /** the oldest row kept, the next one to lay (both count on for ever), and the last one drawn:
   * the last one laid, or `next` while the ribbons reach on to the tyres */
  private first = 0;
  private next = 0;
  private tip = -1;
  /** each mark's middle (m east and north of the anchor), the ground there (m over the anchor) and
   * the unbroken run it belongs to (0: the wheel left nothing in this row) */
  private readonly middles = new Float64Array(ROWS * WHEELS * 2);
  private readonly heights = new Float64Array(ROWS * WHEELS);
  private readonly runs = new Int32Array(ROWS * WHEELS);
  private readonly anchor: Position = [0, 0];
  private anchorAltitude = 0;
  private metersPerDegreeEast = 0;
  /** the rows written since the graphics card last took them */
  private changedFrom = Infinity;
  private changedTo = -Infinity;
  private last: Position | null = null;
  private direction: TrailPoint | null = null;
  private stroke = 0;
  private groundedSide = 0;
  /** heading at the last mark, and the smoothed turn (1/m, + to the right) it gives */
  private markHeading = NaN;
  private curve = 0;
  private lastScale = 1;
  /** tyres lay a ribbon; a tank lays a cleat across the belt at each pitch */
  private mode: 'tire' | 'tread' = 'tire';
  /** the pose the marks were last laid out for: a standing car uploads nothing */
  private readonly pose = [NaN, NaN, NaN, NaN, NaN];
  /** where a tyre stands (m east and north of the car), and a ribbon's edge from its middle */
  private readonly spot: TrailPoint = { x: 0, y: 0 };
  private readonly edge: TrailPoint = { x: 0, y: 0 };
  private readonly car = { value: new THREE.Vector3() };
  private readonly soft = { value: 0 };
  // as dark on the road as when it was blended on the sRGB canvas (see darkDecal)
  // Flat strips with the same tint on both faces need no back/front sorting.
  private readonly material = darkDecal(fadeMark(new THREE.MeshBasicMaterial({ color: '#302e2a', transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -12 }), this.car, this.soft));
  private readonly places = new Float32Array(ROWS * WHEELS * CORNERS * 3);
  private readonly positions = new THREE.BufferAttribute(this.places, 3).setUsage(THREE.DynamicDrawUsage);
  private readonly bounds = new THREE.Sphere(new THREE.Vector3(), LENGTH);
  private readonly mesh: THREE.Mesh;

  constructor(scene: THREE.Scene) {
    const marks = ROWS * WHEELS, geo = new THREE.BufferGeometry();
    const corners = Float32Array.from({ length: marks * CORNERS * 2 }, (_, i) => (i >> (i % 2 ? 2 : 1)) & 1);
    // Twice round the buffers: the rows in use are one unbroken stretch of it, wherever they begin.
    const index = Uint16Array.from({ length: marks * 2 * 6 }, (_, i) => Math.floor(i / 6) % marks * CORNERS + [0, 2, 1, 1, 2, 3][i % 6]);
    this.positions.onUpload(() => { this.changedFrom = Infinity; this.changedTo = -Infinity; });
    geo.setAttribute('position', this.positions);
    geo.setAttribute('aCorner', new THREE.BufferAttribute(corners, 2));
    geo.setIndex(new THREE.BufferAttribute(index, 1));
    geo.setDrawRange(0, 0);
    geo.boundingSphere = this.bounds;
    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.visible = false;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
    scene.add(this.mesh);
  }

  /** `ground`: the ground as drawn (the asphalt or the bare terrain), which the marks lie on.
   * `tread`: cleats across each belt. Without it, two tyre ribbons.
   * `tyres`: where the model's own tyres stand (scene frame, rear axle first): each prints under
   * itself. Without them the tyres are guessed from the car's length and `halfTrack`. */
  update(here: Position, heading: number, scale: number, carLength: number, carAltitude: number, ground: (p: Position) => number | null, halfTrack = 0.85, record = true, tread: TreadMark | null = null,
    tyres: TyreSpot[] | null = null, bank = 0, bankX = 0) {
    // The scene follows the active vehicle. Keep moving old marks back to their place even when
    // the new vehicle has no tyres, or they will go along with it.
    let cleared = false;
    if (!record) {
      this.last = this.direction = null;
      this.markHeading = NaN; this.curve = 0;
      if (this.first === this.next) return;
    } else {
      const mode = tread ? 'tread' : 'tire';
      if (this.mode !== mode) {
        this.mode = mode;
        this.first = this.next;
        this.last = this.direction = null;
        cleared = true;
      }
    }
    const groundedSide = Math.abs(bank) > 0.05 ? -Math.sign(bank) : 0;
    if (this.groundedSide !== groundedSide) {
      this.groundedSide = groundedSide;
      this.stroke++;
    }
    const pose = this.pose;
    if (!cleared && pose[0] === here[0] && pose[1] === here[1] && pose[2] === heading && pose[3] === carAltitude && pose[4] === scale) return;
    pose[0] = here[0]; pose[1] = here[1]; pose[2] = heading; pose[3] = carAltitude; pose[4] = scale;
    this.dropAnchor(here, carAltitude);
    const east = this.east(here), north = this.north(here), sin = Math.sin(heading), cos = Math.cos(heading);
    const stepX = this.last ? east - this.east(this.last) : 0, stepY = this.last ? north - this.north(this.last) : 0;
    const distance = Math.sqrt(stepX * stepX + stepY * stepY);
    const spacing = tread ? tread.pitch : 0.35 * scale;
    const own = !tread && tyres?.length === WHEELS ? tyres : null;
    const spot = this.spot;
    /** puts into `spot` where the model's own tyre stands now */
    const toOwnSpot = (tyre: TyreSpot) => {
      // the scene frame turned back to east and north (scenePoint's turn is its own inverse)
      const x = (bankX + (tyre.x + groundedSide * (tyre.shoulder ?? 0)) * Math.cos(bank)) * scale, z = tyre.z * scale;
      spot.x = -x * cos + z * sin;
      spot.y = x * sin + z * cos;
    };
    /** the last row laid before now, and whether its ribbons were drawn on to the tyres */
    const end = this.next - 1, reached = this.tip > end;
    if (record && (!this.last || distance > 6 * scale || scale !== this.lastScale)) { this.stroke++; this.last = [...here]; this.direction = null; this.lastScale = scale; this.markHeading = heading; this.curve = 0; }
    else if (record && this.last && distance >= spacing) {
      const direction = { x: stepX / distance, y: stepY / distance };
      // a tyre ribbon breaks when the car turns hard; cleats are each their own mark
      if (!tread && this.direction && direction.x * this.direction.x + direction.y * this.direction.y < 0.25) this.stroke++;
      this.direction = direction; this.last = [...here];
      const turn = Number.isNaN(this.markHeading) ? 0 : Math.atan2(Math.sin(heading - this.markHeading), Math.cos(heading - this.markHeading)) / distance;
      this.markHeading = heading;
      this.curve += (turn - this.curve) * 0.4;
      // tyres print under both axles; a track prints where its belt is still on the ground.
      const back = (tread?.rear ?? carLength * (tread ? 0.42 : 0.31)) * scale;
      const front = -carLength * 0.31 * scale;
      // The car's centre runs along its heading, but a real rear axle is what rolls straight on:
      // the front tyres swing out of the turn, by the wheelbase on a circle of the rear's radius.
      const radius = Math.max(3 * scale, 1 / Math.max(1e-4, Math.abs(this.curve)));
      const swing = Math.sign(this.curve) * (Math.hypot(radius, back - front) - radius);
      let laid = false;
      this.clearRow(this.next);
      for (let wheel = 0; wheel < (tread ? 2 : WHEELS); wheel++) {
        const side = (wheel % 2 === 0 ? -halfTrack : halfTrack) * scale - (wheel < 2 ? 0 : swing);
        if (groundedSide && groundedSide * (own ? own[wheel].x : -side) < 0) continue;
        const along = wheel < 2 ? back : front;
        if (own) toOwnSpot(own[wheel]);
        else { spot.x = -sin * along + cos * side; spot.y = -cos * along - sin * side; }
        const elevation = ground(offsetPosition(here, spot.x, spot.y));
        // off the ground (a jump) leaves no mark: the track breaks and starts again on landing
        if (elevation == null || carAltitude - elevation > 0.4) { this.stroke++; continue; }
        this.lay(wheel, east + spot.x, north + spot.y, elevation);
        if (tread) this.writeCleat(this.next, wheel, direction, tread);
        laid = true;
      }
      if (laid && ++this.next - this.first > KEEP) this.first++;
    }
    // A ribbon reaches on from its last point to the tyre itself, so it does not stop short of it
    // by up to a spacing. Not past a break (a jump, a hard turn): the next stroke starts there.
    this.tip = this.next - 1;
    if (record && own && this.first < this.next) {
      this.clearRow(this.next);
      for (let wheel = 0; wheel < WHEELS; wheel++) {
        const last = this.mark(this.next - 1, wheel);
        if (this.runs[last] !== this.stroke) continue;
        toOwnSpot(own[wheel]);
        const elevation = ground(offsetPosition(here, spot.x, spot.y));
        if (elevation == null || carAltitude - elevation > 0.4) continue;
        const gap = Math.hypot(east + spot.x - this.middles[last * 2], north + spot.y - this.middles[last * 2 + 1]);
        if (gap > 6 * scale || gap < 0.02 * scale) continue;
        this.lay(wheel, east + spot.x, north + spot.y, elevation);
        this.tip = this.next;
      }
    }
    while (this.first < this.next && this.outOfReach(this.first, east, north, LENGTH * scale)) this.first++;
    // what follows a ribbon's last point, or no longer does, turns its edge there
    if (this.mode === 'tire' && (this.tip > end || reached)) {
      for (let row = Math.max(end, this.first); row <= this.tip; row++) this.writeRibbons(row, 0.13 * scale);
    }
    if (this.changedFrom <= this.changedTo) this.send();
    this.show(east, north, heading, carAltitude, scale);
  }

  private east(p: Position) { return (p[0] - this.anchor[0]) * this.metersPerDegreeEast; }
  private north(p: Position) { return (p[1] - this.anchor[1]) * METERS_PER_DEGREE; }
  /** where a row's mark is in the buffers */
  private mark(row: number, wheel: number) { return row % ROWS * WHEELS + wheel; }

  /** Measure the marks from a point near the car: far from it they would lose their millimetres on the graphics card. */
  private dropAnchor(here: Position, altitude: number) {
    const kept = this.first < this.next;
    const east = this.east(here), north = this.north(here), up = altitude - this.anchorAltitude;
    if (kept && Math.abs(east) < ANCHOR_REACH && Math.abs(north) < ANCHOR_REACH) return;
    this.anchor[0] = here[0]; this.anchor[1] = here[1];
    this.anchorAltitude = altitude;
    this.metersPerDegreeEast = METERS_PER_DEGREE * Math.cos(here[1] * Math.PI / 180);
    if (!kept) return;
    for (let i = 0; i < this.middles.length; i += 2) { this.middles[i] -= east; this.middles[i + 1] -= north; }
    for (let i = 0; i < this.heights.length; i++) this.heights[i] -= up;
    for (let i = 0; i < this.places.length; i += 3) { this.places[i] -= east; this.places[i + 1] -= up; this.places[i + 2] += north; }
    this.changedFrom = this.next - ROWS;
    this.changedTo = this.next;
  }

  private clearRow(row: number) { this.runs.fill(0, this.mark(row, 0), this.mark(row, 0) + WHEELS); }

  /** A wheel's mark in the row now being laid. */
  private lay(wheel: number, east: number, north: number, elevation: number) {
    const mark = this.mark(this.next, wheel);
    this.middles[mark * 2] = east;
    this.middles[mark * 2 + 1] = north;
    this.heights[mark] = elevation - this.anchorAltitude;
    this.runs[mark] = this.stroke;
  }

  /** All the row's marks are farther from the car than the tracks reach: they have faded out. */
  private outOfReach(row: number, east: number, north: number, reach: number) {
    for (let wheel = 0; wheel < WHEELS; wheel++) {
      const mark = this.mark(row, wheel);
      if (!this.runs[mark]) continue;
      const x = this.middles[mark * 2] - east, y = this.middles[mark * 2 + 1] - north;
      if (x * x + y * y <= reach * reach) return false;
    }
    return true;
  }

  /** Whether a wheel's ribbon comes to this row's mark from the row before. */
  private joined(row: number, wheel: number) {
    const run = this.runs[this.mark(row, wheel)];
    return row > this.first && row <= this.tip && run > 0 && run === this.runs[this.mark(row - 1, wheel)];
  }

  /** The pieces of the ribbons between the row before and this one. */
  private writeRibbons(row: number, halfWidth: number) {
    for (let wheel = 0; wheel < WHEELS; wheel++) {
      const corner = this.mark(row, wheel) * CORNERS;
      if (this.joined(row, wheel)) {
        this.writeEdge(corner, row - 1, wheel, halfWidth);
        this.writeEdge(corner + 2, row, wheel, halfWidth);
      } else this.places.fill(0, corner * 3, (corner + CORNERS) * 3); // nothing: a quad of no size
    }
    this.changed(row);
  }

  /** The ribbon's two corners at a row's mark, square to its way past it. */
  private writeEdge(corner: number, row: number, wheel: number, halfWidth: number) {
    const { middles, edge } = this;
    const here = this.mark(row, wheel) * 2, before = this.mark(Math.max(0, row - 1), wheel) * 2, after = this.mark(row + 1, wheel) * 2;
    const comes = this.joined(row, wheel), goes = this.joined(row + 1, wheel);
    const inX = middles[here] - middles[before], inY = middles[here + 1] - middles[before + 1];
    const outX = middles[after] - middles[here], outY = middles[after + 1] - middles[here + 1];
    // at an end of the ribbon there is only one way
    ribbonEdge(comes ? inX : outX, comes ? inY : outY, goes ? outX : inX, goes ? outY : inY, halfWidth, edge);
    this.writePair(corner, middles[here], middles[here + 1], edge.x, edge.y, this.heights[here / 2]);
  }

  private writeCleat(row: number, wheel: number, direction: TrailPoint, tread: TreadMark) {
    const mark = this.mark(row, wheel), corner = mark * CORNERS, x = this.middles[mark * 2], y = this.middles[mark * 2 + 1];
    // a margin past the shoe, faded out, so the bar is soft and still covers the belt
    const along = tread.shoe / 2 * 1.45, half = tread.width / 2 * 1.2;
    const sideX = direction.y * half, sideY = -direction.x * half;
    this.writePair(corner, x - direction.x * along, y - direction.y * along, sideX, sideY, this.heights[mark]);
    this.writePair(corner + 2, x + direction.x * along, y + direction.y * along, sideX, sideY, this.heights[mark]);
    this.changed(row);
  }

  /** Two corners on both sides of a point, a little over the ground. */
  private writePair(corner: number, x: number, y: number, sideX: number, sideY: number, height: number) {
    const { places } = this, i = corner * 3;
    places[i] = x + sideX; places[i + 1] = height + 0.02; places[i + 2] = -y - sideY;
    places[i + 3] = x - sideX; places[i + 4] = height + 0.02; places[i + 5] = -y + sideY;
  }

  private changed(row: number) {
    this.changedFrom = Math.min(this.changedFrom, row);
    this.changedTo = Math.max(this.changedTo, row);
  }

  /** Give the graphics card the changed rows only. A hidden mesh takes nothing: they wait for it. */
  private send() {
    const { positions } = this, rows = this.changedTo - this.changedFrom + 1, size = WHEELS * CORNERS * 3;
    positions.clearUpdateRanges();
    if (rows < ROWS) {
      const from = this.changedFrom % ROWS, straight = Math.min(rows, ROWS - from);
      positions.addUpdateRange(from * size, straight * size);
      if (straight < rows) positions.addUpdateRange(0, (rows - straight) * size);
    }
    positions.needsUpdate = true;
  }

  /** Draw the rows in use, where the road is now in the scene that goes along with the car. */
  private show(east: number, north: number, heading: number, carAltitude: number, scale: number) {
    const { mesh } = this, tread = this.mode === 'tread';
    // a ribbon's first row only begins it
    const start = tread ? this.first : this.first + 1, rows = this.first < this.next ? this.tip - start + 1 : 0;
    mesh.visible = rows > 0;
    mesh.geometry.setDrawRange(start % ROWS * WHEELS * 6, rows * WHEELS * 6);
    const sin = Math.sin(heading), cos = Math.cos(heading), up = carAltitude - this.anchorAltitude;
    mesh.position.set((east * cos - north * sin) / scale, -up / scale, -(north * cos + east * sin) / scale);
    mesh.rotation.y = heading + Math.PI;
    mesh.scale.setScalar(1 / scale);
    // three orders see-through things by the middle of their bounds: the tracks belong to the car's place
    this.bounds.center.set(east, up, -north);
    this.car.value.set(east, -north, LENGTH * scale);
    this.soft.value = tread ? 1 : 0;
    // front and rear tyres share one line when going straight: two lighter marks build up the old darkness
    this.material.opacity = tread ? 0.16 : 0.19;
  }
}
