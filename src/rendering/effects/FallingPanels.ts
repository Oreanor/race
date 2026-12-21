import * as THREE from 'three';
import { eastNorth } from '../../game/meters.ts';
import { offsetPosition, type Position } from '../../game/VehicleController.ts';
import type { Collapse } from '../../world3d/map/destruction.ts';
import type { WorldParticles } from './WorldParticles.ts';

const LIMIT = 60;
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
  constructor(scene: THREE.Scene) {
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
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    scene.add(this.mesh);
  }

  shed({ at, floor, width, yaw, height, full }: Collapse) {
    const count = Math.min(full ? 10 : 5, LIMIT - this.panels.length);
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
    groundAt: (p: Position) => number | null, fx: WorldParticles) {
    const sin = Math.sin(heading), cos = Math.cos(heading);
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
    if (count) {
      this.mesh.instanceMatrix.needsUpdate = true;
      this.mesh.instanceColor!.needsUpdate = true;
    }
  }

  dispose() {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.mesh.dispose();
  }
}
