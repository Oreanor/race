import * as THREE from 'three';
import { eastNorth } from '../../game/meters.ts';
import { offsetPosition, type Position } from '../../game/VehicleController.ts';
import type { Collapse } from '../../world3d/map/destruction.ts';
import type { WorldParticles } from './WorldParticles.ts';
import { GroundFires } from './WreckFire.ts';

const LIMIT = 60;
const FIRE_LIMIT = 40;
const FLAME_SECONDS = 9;
const SMOKE_SECONDS = 11;
type Burn = Pick<Collapse, 'at' | 'floor' | 'width' | 'yaw'> & { site?: Collapse['site'] };
type HotSpot = { slot: number; hit: Burn; age: number; smokeAt: number };
type Panel = {
  origin: Position; base: number; height: number; yaw: number; age: number; fall: number;
  width: number; length: number; thickness: number; speed: number; spin: number; twist: number; shade: number;
  landed: number | null;
};

/** Concrete slabs peel off the wall under gravity. One instanced draw, no rigid
 * bodies, contacts between debris, or permanent objects in the vehicle scene. */
export class FallingPanels {
  private readonly panels: Panel[] = [];
  private readonly pose = new THREE.Object3D();
  private readonly color = new THREE.Color();
  readonly mesh: THREE.InstancedMesh<THREE.BoxGeometry, THREE.MeshLambertMaterial>;
  private readonly spots: HotSpot[] = [];
  private fires?: GroundFires;

  /** The first live ground fire uses the same VAO, uniforms and buffers
   * as the off-screen draw. Keep it out of the scene and the light list. */
  prepareFire() {
    this.fires ??= new GroundFires(FIRE_LIMIT);
    return this.fires.group;
  }

  glow(now: number) {
    this.fires?.glow(now);
  }

  constructor(private scene: THREE.Scene) {
    const geometry = new THREE.BoxGeometry(1, 1, 1, 2, 2);
    const p = geometry.attributes.position;
    for (let i = 0; i < p.count; i++) {
      // Displace shared edges identically on all six faces.
      const x = p.getX(i), y = p.getY(i);
      p.setXY(i, x + 0.1 * y, y + 0.09 * Math.sin(17 * x + 2 * y));
    }
    geometry.computeVertexNormals();
    this.mesh = new THREE.InstancedMesh(geometry, new THREE.MeshLambertMaterial(), LIMIT);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    // Keep the same shader variant from the first warm-up to the last coloured slab.
    this.mesh.setColorAt(0, this.color);
    this.mesh.visible = false;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    scene.add(this.mesh);
  }

  igniteGround(at: Position, floor: number, radius: number) {
    // Refresh a stationary jet without stacking a new fire on every tick.
    const index = this.spots.findIndex(({ hit }) => {
      if (hit.site || Math.abs(hit.floor - floor) > 3) return false;
      const { east, north } = eastNorth(at, hit.at);
      return east * east + north * north < Math.min(12, radius * 0.6) ** 2;
    });
    this.ignite(index < 0 ? { at, floor, width: radius, yaw: Math.random() * Math.PI }
      : this.spots[index].hit, index);
  }

  private ignite(hit: Burn, index: number) {
    // The same building can lose several storeys in quick succession.
    // Move its flames down with the roof and reuse the oldest fires in a crowd.
    const spot = index >= 0 ? this.spots.splice(index, 1)[0]
      : this.spots.length === FIRE_LIMIT ? this.spots.shift() : undefined;
    const group = this.prepareFire();
    if (!group.parent) this.scene.add(group);
    this.spots.push({ slot: spot?.slot ?? this.spots.length, hit, age: 0, smokeAt: 0 });
  }

  shedBatch(hits: readonly Collapse[]) {
    // Reserve a share for each facade in the same frame, even at the cap.
    for (let i = 0; i < hits.length; i++) {
      this.shed(hits[i], Math.ceil((LIMIT - this.panels.length) / (hits.length - i)));
    }
  }

  shed(hit: Collapse, share = LIMIT) {
    const { at, floor, width, yaw, height, full } = hit;
    this.ignite(hit, this.spots.findIndex(s => s.hit.site === hit.site));
    const count = Math.min(full ? 10 : 5, share, LIMIT - this.panels.length);
    const sin = Math.sin(yaw), cos = Math.cos(yaw);
    for (let i = 0; i < count; i++) {
      const along = (Math.random() - 0.5) * width * 0.85;
      const w = Math.min(1.7 + 3.4 * Math.random(), Math.max(1, width * 0.45));
      const length = Math.min(height * 0.65, 2.2 + 3.6 * Math.random());
      const thickness = 0.28 + Math.random() * 0.3;
      // Same impulse, less kick on a heavier slab. At most a few metres per second.
      const speed = Math.min(3.2, (4 + Math.random() * 4) / (1.5 + w * length * thickness));
      const y = Math.max(length * 0.6, height * (0.50 + Math.random() * 0.47));
      this.panels.push({
        origin: offsetPosition(at, along * cos - sin * 0.65, -along * sin - cos * 0.65),
        base: floor, height: y, yaw, age: -Math.random() * 0.24, fall: Math.sqrt(2 * y / 9.81),
        width: w, length, thickness, speed, spin: 0.7 + Math.random() * 0.5,
        twist: (Math.random() - 0.5) * 0.7, shade: 0.18 + Math.random() * 0.5, landed: null,
      });
    }
  }

  update(dt: number, now: number, here: Position, heading: number, altitude: number,
    groundAt: (p: Position) => number | null, fx: WorldParticles, detailed = false) {
    const sin = Math.sin(heading), cos = Math.cos(heading);
    // More detail on the same fires, with the same lifetime and light count.
    let budget = detailed ? 10 : 6;
    const closeRange2 = detailed ? 140 * 140 : 100 * 100;
    let slots = 0;
    for (let i = this.spots.length - 1; i >= 0; i--) {
      const spot = this.spots[i];
      const { slot, hit } = spot;
      if (spot.age >= SMOKE_SECONDS) continue;
      spot.age += dt;
      const { east: e, north: n } = eastNorth(here, hit.at);
      const u = hit.floor - altitude;
      const distance2 = e * e + n * n + u * u;
      const close = hit.site && budget > 0 && distance2 < closeRange2;
      if (close) budget--;
      const boost = close ? 0.18 * Math.min(1, (closeRange2 - distance2) / (closeRange2 * 0.36)) : 0;
      const scale = Math.min(6, Math.max(1.5, hit.width / 4) * (1 + boost));
      const strength = Math.max(0, Math.min(1, (FLAME_SECONDS - spot.age) / 4));
      if (strength > 0) slots = Math.max(slots, slot + 1);
      this.fires!.place(slot, n * sin - e * cos, u, n * cos + e * sin, scale, hit.yaw - heading - Math.PI / 2, strength);
      if (spot.age >= spot.smokeAt && spot.age < SMOKE_SECONDS) {
        spot.smokeAt = spot.age + (close ? (detailed ? 0.08 : 0.11) : 0.14) + 0.13 * spot.age / SMOKE_SECONDS;
        fx.scorchSmoke(here, { e, n, u }, { e: 0.15, n: 0 }, now, (SMOKE_SECONDS - spot.age) * 1000, scale);
      }
    }
    if (this.spots.length) {
      this.fires!.finish(slots);
      // Ordered by last ignition. Retire the entire burst once the newest smoke fades.
      if (this.spots[this.spots.length - 1].age >= SMOKE_SECONDS) this.spots.length = 0;
    }
    let count = 0, dust = 0;
    for (let i = this.panels.length - 1; i >= 0; i--) {
      const p = this.panels[i];
      p.age += dt;
      if (p.age < 0) continue;
      const rest = p.landed == null ? 0 : p.age - p.landed;
      if (rest > 2.5) { this.panels.splice(i, 1); continue; }
      const time = p.landed ?? p.age;
      const travel = p.speed * Math.min(time, 3) + p.length * 0.4 * Math.min(1, time);
      const offset = eastNorth(here, p.origin);
      const e = offset.east - Math.sin(p.yaw) * travel, n = offset.north - Math.cos(p.yaw) * travel;
      const tilt = Math.min(1, p.spin * time / p.fall + rest * 2.4);
      const angle = tilt * Math.PI / 2;
      const lift = (p.length * Math.cos(angle) + p.thickness * Math.sin(angle)) * 0.5;
      let y = p.height - 4.905 * time * time;
      if (p.landed == null && y < 9) {
        const floor = groundAt(offsetPosition(here, e, n)) ?? p.base;
        if (p.base + y <= floor + lift) {
          p.landed = time;
          p.base = floor;
          if (dust++ < 3) fx.footDustCloud(here, { e, n, u: floor - altitude }, 1.25, now, 'paved');
        }
      }
      if (p.landed != null) y = lift + 0.075 * Math.sin(Math.min(1, rest / 0.19) * Math.PI) - Math.max(0, rest - 1.8) * 1.4;
      this.pose.position.set(n * sin - e * cos, p.base + y - altitude, n * cos + e * sin);
      this.pose.rotation.set(-angle, heading - p.yaw + p.twist * tilt, p.twist * (1 - tilt), 'YXZ');
      this.pose.scale.set(p.width, p.length, p.thickness);
      this.pose.updateMatrix();
      this.mesh.setMatrixAt(count, this.pose.matrix);
      this.mesh.setColorAt(count++, this.color.setRGB(p.shade, p.shade * 0.85, p.shade * 0.74));
    }
    this.mesh.count = count;
    this.mesh.visible = count > 0;
    if (count) {
      this.mesh.instanceMatrix.needsUpdate = true;
      this.mesh.instanceColor!.needsUpdate = true;
    }
  }

  dispose() {
    this.fires?.dispose();
    this.fires = undefined;
    this.spots.length = 0;
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.mesh.dispose();
  }
}
