import * as THREE from 'three';
import { ROOF_STRIDE, type FootprintData } from '../tiles/buildTile.ts';
import { insideFootprint } from './footprintQuery.ts';
import { trimRoll } from './facadeTrim.ts';

// High and Ultra, Chaos in the City: the walls of the storeys a house loses come apart into their
// own panels, one window bay by one storey, and rain down all round it.
//
// A panel is a piece of the very wall: the same material and the same vertex data, so it carries
// its own window and paint and needs no shader of its own. Its whole path is worked out when it
// breaks off. It is only a look: nothing collides with it, and the house's new shape is the tile's.

type Run = { chunk: number; start: number; end: number };
export type CrumbleLook = {
  /** panels one break may throw (0: none at all) */
  hit: number;
  /** panels in the air and on the ground at once */
  total: number;
};

/** a slab's corners: the face, the back and four edges */
const VERTS = 24;
const GRAVITY = 9.81;
/** how long a panel lies where it fell, then how long it takes to sink away (s) */
const REST_S = 6;
const SINK_S = 1.6;
const MIN_WIDTH = 0.45, MIN_HEIGHT = 0.7;

type Panel = {
  /** middle at the start: tile x, height about the house's crest, tile z */
  x: number; y: number; z: number;
  /** half sizes along the wall, up, and through it (m) */
  w: number; h: number; d: number;
  /** along the wall and out of it (unit, x z) */
  ax: number; az: number; nx: number; nz: number;
  /** when it comes off the wall (s), how fast it goes out and along, how fast it turns over and round */
  off: number; out: number; slide: number; tumble: number; twist: number;
  /** when it lands (s), and the height it lies at */
  land: number; floor: number;
};
type Batch = { group: THREE.Group; mesh: THREE.Mesh; panels: Panel[]; scale: number; start: number; landed: number; settled: boolean };
type Cell = { at: number; u0: number; u1: number; y0: number; y1: number };

/** which corner (−1/1 along, up, out) each of the 24 vertices is: face, back, foot, top, two sides */
const CORNERS = new Float32Array([
  -1, -1, 1, 1, -1, 1, 1, 1, 1, -1, 1, 1,
  1, -1, -1, -1, -1, -1, -1, 1, -1, 1, 1, -1,
  -1, -1, -1, 1, -1, -1, 1, -1, 1, -1, -1, 1,
  -1, 1, 1, 1, 1, 1, 1, 1, -1, -1, 1, -1,
  1, -1, 1, 1, -1, -1, 1, 1, -1, 1, 1, 1,
  -1, -1, -1, -1, -1, 1, -1, 1, 1, -1, 1, -1,
]);

export class CrumblingWalls {
  private readonly batches = new Set<Batch>();
  private now = 0;
  look: CrumbleLook = { hit: 0, total: 0 };

  private remove(batch: Batch) {
    batch.mesh.removeFromParent();
    batch.mesh.geometry.dispose();
    this.batches.delete(batch);
  }

  forget(group: THREE.Group) {
    for (const batch of this.batches) if (batch.group === group) this.remove(batch);
  }

  /** Room for new panels: those that lie on the ground longest give way first. */
  private room() {
    let used = 0;
    for (const { panels } of this.batches) used += panels.length;
    for (const batch of this.batches) {
      if (used + this.look.hit <= this.look.total) break;
      if (!batch.settled) continue;
      used -= batch.panels.length;
      this.remove(batch);
    }
    return Math.min(this.look.hit, this.look.total - used);
  }

  /** Call before the house's vertices are cut down: the panels are taken from the walls as they stand. */
  shed(group: THREE.Group, f: FootprintData, b: number, cut: number, meshes: THREE.Mesh[], runs: Run[], scale: number, terrain?: (x: number, z: number) => number) {
    if (!this.look.hit || cut >= f.heights[b]) return;
    const room = this.room();
    if (room < 4) return;
    const crest = f.roofs[b * ROOF_STRIDE + 7];
    // the terrain's heights are drawn stretched, the walls are not (facadeMaterial.ts)
    const skin = meshes[runs[0]?.chunk]?.material as THREE.ShaderMaterial | undefined;
    const exaggeration: number = skin?.uniforms?.uExag?.value ?? 1;
    // neighbours that may stand against a wall or under what falls from it
    const near: number[] = [], pad = 14 / scale, own = b * 4;
    for (let i = 0; i < f.heights.length; i++) {
      const o = i * 4;
      if (i !== b && f.heights[i] && f.bounds[o] < f.bounds[own + 2] + pad && f.bounds[o + 2] > f.bounds[own] - pad
        && f.bounds[o + 1] < f.bounds[own + 3] + pad && f.bounds[o + 3] > f.bounds[own + 1] - pad) near.push(i);
    }
    /** the highest roof over a point, about our crest */
    const roofOver = (x: number, z: number) => {
      let top = -Infinity;
      for (const i of near) if (insideFootprint(f, i, x, z)) top = Math.max(top, (f.roofs[i * ROOF_STRIDE + 7] - crest) * exaggeration + f.heights[i]);
      return top;
    };
    const found = runs.map(run => ({ run, cells: this.cells(meshes[run.chunk]?.geometry, run, crest, cut, scale, roofOver) }));
    const all = found.reduce((n, { cells }) => n + cells.length, 0);
    // thinned evenly over all the walls
    const step = Math.max(1, all / room);
    let seen = 0, next = 0;
    for (const { run, cells } of found) {
      const picked = cells.filter(() => {
        if (seen++ < Math.floor(next)) return false;
        next += step;
        return true;
      });
      if (picked.length) this.build(group, meshes[run.chunk], picked, crest, scale, exaggeration, roofOver, terrain);
    }
  }

  /** The wall quads of one house, as window bays by storeys above the cut. */
  private cells(geometry: THREE.BufferGeometry | undefined, { start, end }: Run, crest: number, cut: number, scale: number, roofOver: (x: number, z: number) => number) {
    const cells: Cell[] = [];
    const { position: p, aFacade, aGround, aWin } = geometry?.attributes ?? {};
    if (!p || !aFacade || !aWin || !aGround) return cells;
    for (let i = start; i + 3 < end; i++) {
      const pitch = aWin.getW(i);
      if (aWin.getX(i) < 1 || aWin.getY(i) < 1 || pitch <= 0) continue;
      // a wall as buildTile's quad() lays it down: foot A, foot B, top B, top A
      const xa = p.getX(i), za = p.getZ(i), xb = p.getX(i + 1), zb = p.getZ(i + 1);
      if (xa !== p.getX(i + 3) || za !== p.getZ(i + 3) || xb !== p.getX(i + 2) || zb !== p.getZ(i + 2)) continue;
      const at = i;
      i += 3;
      const length = Math.hypot(xb - xa, zb - za) * scale, ua = aFacade.getX(at), ub = aFacade.getX(at + 1);
      const top = p.getY(at + 3) + aGround.getX(at + 3) - crest;
      const foot = Math.max(cut, p.getY(at) + aGround.getX(at) - crest, p.getY(at + 1) + aGround.getX(at + 1) - crest);
      if (length < MIN_WIDTH || top - foot < MIN_HEIGHT || ua === ub) continue;
      const nx = geometry!.attributes.normal.getX(at), nz = geometry!.attributes.normal.getZ(at);
      const vTop = aFacade.getY(at + 3), lo = Math.min(ua, ub), hi = Math.max(ua, ub);
      for (let col = Math.floor(lo); col < hi - 1e-4; col++) {
        const u0 = Math.max(lo, col), u1 = Math.min(hi, col + 1);
        if ((u1 - u0) / (hi - lo) * length < MIN_WIDTH) continue;
        const t = ((u0 + u1) / 2 - ua) / (ub - ua);
        // a party wall is inside the neighbour up to its roof
        const hidden = roofOver(xa + (xb - xa) * t + nx * 0.8 / scale, za + (zb - za) * t + nz * 0.8 / scale);
        for (let row = Math.ceil(vTop) - 1; ; row--) {
          const y1 = Math.min(top, top - (vTop - row - 1) * pitch), y0 = Math.max(foot, top - (vTop - row) * pitch);
          if (y1 <= foot) break;
          if (y1 - y0 >= MIN_HEIGHT && (y0 + y1) / 2 > hidden) cells.push({ at, u0, u1, y0, y1 });
        }
      }
    }
    return cells;
  }

  private build(group: THREE.Group, source: THREE.Mesh, cells: Cell[], crest: number, scale: number, exaggeration: number,
    roofOver: (x: number, z: number) => number, terrain?: (x: number, z: number) => number) {
    const from = source.geometry.attributes, { position: p, normal, aFacade, aWin } = from;
    const geometry = new THREE.BufferGeometry(), count = cells.length * VERTS;
    for (const [name, attr] of Object.entries(from)) {
      const Kind = attr.array.constructor as new (n: number) => Float32Array;
      geometry.setAttribute(name, new THREE.BufferAttribute(new Kind(count * attr.itemSize), attr.itemSize, attr.normalized));
    }
    (geometry.attributes.position as THREE.BufferAttribute).setUsage(THREE.DynamicDrawUsage);
    const to = geometry.attributes, index: number[] = [], panels: Panel[] = [];
    let landed = 0;
    for (const [k, { at, u0, u1, y0, y1 }] of cells.entries()) {
      const xa = p.getX(at), za = p.getZ(at), dx = p.getX(at + 1) - xa, dz = p.getZ(at + 1) - za;
      const long = Math.hypot(dx, dz), ua = aFacade.getX(at), ub = aFacade.getX(at + 1);
      // the window columns can run either way along the wall
      const [left, right] = ub > ua ? [u0, u1] : [u1, u0];
      const t0 = (left - ua) / (ub - ua), t1 = (right - ua) / (ub - ua), t = (t0 + t1) / 2;
      const nl = Math.hypot(normal.getX(at), normal.getZ(at)) || 1, nx = normal.getX(at) / nl, nz = normal.getZ(at) / nl;
      const seed = Math.imul(Math.round((xa + dx * t) * 8), 73856093) ^ Math.imul(Math.round((za + dz * t) * 8), 19349663) ^ Math.round(y0 * 8);
      const roll = (n: number) => trimRoll(seed, n);
      const w = (t1 - t0) * long * scale / 2, h = (y1 - y0) / 2, d = 0.07 + 0.05 * roll(0);
      // A panel starts with the falling wall, just clear of it, and peels away a moment later.
      const panel: Panel = {
        x: xa + dx * t + nx * (d + 0.04) / scale, y: (y0 + y1) / 2, z: za + dz * t + nz * (d + 0.04) / scale,
        w: w * 0.985, h: h * 0.985, d, ax: dx / long, az: dz / long, nx, nz,
        off: 0.7 * roll(1) * roll(1), out: 0.7 + 3.2 * roll(2) * roll(3), slide: (roll(4) - 0.5) * 1.6,
        tumble: (roll(5) < 0.55 ? 1 : -1) * (0.5 + 2.1 * roll(6)), twist: (roll(7) - 0.5) * 1.7, land: 0, floor: 0,
      };
      // Where it comes down: the street, or a lower roof in its way.
      let floor = Math.min(0, p.getY(at) + from.aGround.getX(at) - crest);
      for (let pass = 0; pass < 2; pass++) {
        panel.land = Math.sqrt(2 * Math.max(0.1, panel.y - floor) / GRAVITY);
        const go = this.travel(panel, panel.land) / scale, side = this.sideways(panel, panel.land) / scale;
        const x = panel.x + nx * go + panel.ax * side, z = panel.z + nz * go + panel.az * side;
        const roof = roofOver(x, z);
        floor = roof > -Infinity && roof < panel.y ? roof : terrain ? (terrain(x, z) - crest) * exaggeration : floor;
      }
      panel.land = Math.sqrt(2 * Math.max(0.1, panel.y - floor) / GRAVITY);
      // those that come down on one another lie at different heights
      panel.floor = floor + d + 0.02 + 0.22 * roll(9);
      landed = Math.max(landed, panel.land);
      panels.push(panel);

      const first = k * VERTS, charred = roll(8) < 0.25;
      for (let v = 0; v < VERTS; v++) {
        const face = v < 4, i = first + v, along = CORNERS[v * 3] < 0 ? t0 : t1, corner = CORNERS[v * 3 + 1];
        for (const name of Object.keys(from)) {
          if (name === 'position') continue;
          const a = from[name], c = to[name], n = a.itemSize;
          // the feet differ from one end of the wall to the other: what is equal stays exact
          for (let j = 0; j < n; j++) c.array[i * n + j] = a.array[at * n + j];
          if (name === 'aWinSize') for (let j = 2; j < n; j++) {
            c.array[i * n + j] += (a.array[(at + 1) * n + j] - a.array[at * n + j]) * along;
          }
        }
        to.aGround.setX(i, crest);
        if (face) {
          to.aFacade.setX(i, CORNERS[v * 3] < 0 ? left : right);
          to.aFacade.setY(i, aFacade.getY(at + 3) - (p.getY(at + 3) + from.aGround.getX(at + 3) - crest - (corner < 0 ? y0 : y1)) / aWin.getW(at));
        } else {
          // the broken side: bare wall without windows, on some panels black from the fire
          to.aWin.setXYZW(i, 0, 0, 0, 0);
          to.aFacade.setXYZ(i, 0.012, 0.02, 0);
          if (charred && to.aStyle && to.aStyle.getX(i) >= 0) to.aStyle.setX(i, -1 - to.aStyle.getX(i));
          if (v < 8) to.normal.setXYZ(i, -nx, 0, -nz);
        }
      }
      // as quad() winds a wall whose outward side is this one
      const facesOut = dz * nx - dx * nz > 0;
      for (let q = first; q < first + VERTS; q += 4) {
        if (facesOut) index.push(q, q + 2, q + 1, q, q + 3, q + 2);
        else index.push(q, q + 1, q + 2, q, q + 2, q + 3);
      }
    }
    geometry.setIndex(index);
    const mesh = new THREE.Mesh(geometry, source.material);
    mesh.name = 'crumbling walls';
    mesh.onBeforeRender = source.onBeforeRender;
    mesh.renderOrder = source.renderOrder;
    mesh.frustumCulled = false;
    group.add(mesh);
    mesh.updateMatrixWorld(true);
    const batch: Batch = { group, mesh, panels, scale, start: this.now, landed, settled: false };
    this.batches.add(batch);
    this.move(batch, 0);
  }

  /** metres gone from the wall, and along it, after `t` seconds */
  private travel(p: Panel, t: number) { return p.out * Math.max(0, t - p.off); }
  private sideways(p: Panel, t: number) { return p.slide * Math.max(0, t - p.off); }

  private move({ mesh, panels, scale }: Batch, age: number) {
    const position = mesh.geometry.attributes.position as THREE.BufferAttribute, out = position.array as Float32Array;
    for (const [k, p] of panels.entries()) {
      const t = Math.min(age, p.land), rest = age - p.land, loose = Math.max(0, t - p.off);
      let tilt = p.tumble * loose;
      let y = p.y - GRAVITY / 2 * t * t;
      // On the ground it tips over onto its face or its back, whichever is nearer.
      const flat = (Math.round(tilt / Math.PI - 0.5) + 0.5) * Math.PI;
      if (rest > 0) {
        const settle = Math.min(1, rest / 0.35);
        tilt += (flat - tilt) * settle * settle;
      }
      // the lowest corner never goes under the ground on the way
      const reach = Math.abs(Math.cos(tilt)) * p.h + Math.abs(Math.sin(tilt)) * p.d;
      y = Math.max(y, p.floor - p.d + reach);
      if (rest > REST_S) y -= (rest - REST_S) / SINK_S * (p.d * 2 + 0.1);
      const yaw = p.twist * loose, cy = Math.cos(yaw), sy = Math.sin(yaw), ct = Math.cos(tilt), st = Math.sin(tilt);
      const ax = p.ax * cy + p.nx * sy, az = p.az * cy + p.nz * sy, nx = p.nx * cy - p.ax * sy, nz = p.nz * cy - p.az * sy;
      const go = this.travel(p, t), side = this.sideways(p, t);
      const mx = p.x + (p.nx * go + p.ax * side) / scale, mz = p.z + (p.nz * go + p.az * side) / scale;
      for (let v = 0, o = k * VERTS * 3; v < VERTS; v++, o += 3) {
        const a = CORNERS[v * 3] * p.w, u = CORNERS[v * 3 + 1] * p.h, d = CORNERS[v * 3 + 2] * p.d;
        const forth = d * ct + u * st;
        out[o] = mx + (ax * a + nx * forth) / scale;
        out[o + 1] = y + u * ct - d * st;
        out[o + 2] = mz + (az * a + nz * forth) / scale;
      }
    }
    position.needsUpdate = true;
  }

  update(now: number) {
    this.now = now;
    for (const batch of this.batches) {
      const age = (now - batch.start) / 1000;
      if (age > batch.landed + REST_S + SINK_S) { this.remove(batch); continue; }
      // all of them lie still: nothing to send
      const still = age > batch.landed + 0.4 && !batch.panels.some(p => age > p.land + REST_S);
      if (still && batch.settled) continue;
      this.move(batch, age);
      if (still) batch.settled = true;
    }
  }

  dispose() {
    for (const batch of this.batches) this.remove(batch);
  }
}
