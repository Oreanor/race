import * as THREE from 'three';
import type { WorldTileData } from '../tiles/worldTile.ts';
import { tileSpan } from '../mercator.ts';
import { insideFootprint } from './footprintQuery.ts';
import { segmentDistance } from '../tiles/roadNetwork.ts';

// A single 96 m patch for the whole view, including adjoining tiles. Snap its
// centre to whole texels so moving the patch never moves a mark on the ground.
const SIZE = 384, SPAN = 96, STEP = 12;
// At street level the near plane can clip a facade just before the eye enters.
const EYE_MARGIN = 0.3;
const SCALE = SIZE / SPAN;
type Source = { data: WorldTileData; group: { position: { x: number; z: number } } };

export class GroundContact {
  private readonly pixels = new Uint8Array(SIZE * SIZE * 2);
  readonly texture = new THREE.DataTexture(this.pixels, SIZE, SIZE, THREE.RGFormat);
  readonly center = new THREE.Vector3(); // scene x,z and inverse width (zero disables the patch)
  private readonly nearby: Source[] = [];
  private readonly walls: { tile: Source; b: number; hidden: boolean }[] = [];

  constructor() {
    this.texture.magFilter = this.texture.minFilter = THREE.LinearFilter;
    this.texture.needsUpdate = true;
  }

  invalidate() {
    this.center.z = 0;
    this.nearby.length = 0;
    this.walls.length = 0;
  }

  update(eye: { x: number; z: number }, above: number, scale: number, tiles: Iterable<Source>) {
    if (above >= 36) { this.invalidate(); return; }
    const c = this.center;
    let changed = !c.z || Math.max(Math.abs(eye.x - c.x), Math.abs(eye.z - c.y)) >= STEP;
    if (changed) c.set(Math.round(eye.x / STEP) * STEP, Math.round(eye.z / STEP) * STEP, 1 / SPAN);
    // Streaming a far tile must not trigger a new raster and texture upload.
    let count = 0;
    for (const tile of tiles) {
      const x = tile.group.position.x - c.x, z = tile.group.position.z - c.y;
      const span = tileSpan(tile.data.tile.z) * scale, margin = SPAN / 2 + 2;
      if (x > margin || z > margin || x + span < -margin || z + span < -margin) continue;
      if (this.nearby[count] !== tile) changed = true;
      this.nearby[count++] = tile;
    }
    // The chase camera can pass through a house. Its back faces then
    // disappear, so don't leave a dark outline in the middle of the view.
    if (!changed && count === this.nearby.length) {
      if (!this.walls.some(w => w.hidden !== this.enclosesEye(w.tile, w.b, eye, above, scale))) return;
    }
    this.nearby.length = count;
    this.walls.length = 0;
    this.pixels.fill(0);
    for (const tile of this.nearby) {
      const { x, z } = tile.group.position;
      this.drawTile(tile, x - c.x + SPAN / 2, z - c.y + SPAN / 2, scale, eye, above);
    }
    this.texture.needsUpdate = true;
  }

  private enclosesEye(tile: Source, b: number, eye: { x: number; z: number }, above: number, scale: number) {
    const f = tile.data.buildings.footprints;
    if (above > f.heights[b]) return false;
    const x = (eye.x - tile.group.position.x) / scale, z = (eye.z - tile.group.position.z) / scale;
    const i = b * 4, bounds = f.bounds, pad = EYE_MARGIN / scale;
    if (x < bounds[i] - pad || x > bounds[i+2] + pad || z < bounds[i+1] - pad || z > bounds[i+3] + pad) return false;
    if (insideFootprint(f, b, x, z)) return true;
    const p = f.coords;
    for (let r = f.buildingStart[b]; r < f.buildingStart[b+1]; r++) {
      const end = f.ringStart[r+1] * 2;
      for (let a = end - 2, k = f.ringStart[r] * 2; k < end; a = k, k += 2) {
        if (segmentDistance(x, z, [p[a], p[a+1]], [p[k], p[k+1]]) <= pad) return true;
      }
    }
    return false;
  }

  private drawTile(tile: Source, x: number, z: number, scale: number, eye: { x: number; z: number }, above: number) {
    const { data } = tile;
    const left = (-2 - x) / scale, top = (-2 - z) / scale;
    const right = (SPAN + 2 - x) / scale, bottom = (SPAN + 2 - z) / scale;
    const f = data.buildings.footprints;
    const span = tileSpan(data.tile.z);
    for (let b = 0; b < f.heights.length; b++) {
      const i = b * 4;
      if (f.bases[b] > 0.15 || f.bounds[i] > right || f.bounds[i+2] < left ||
          f.bounds[i+1] > bottom || f.bounds[i+3] < top) continue;
      const reach = STEP + EYE_MARGIN;
      if (f.bounds[i] * scale + x <= SPAN / 2 + reach && f.bounds[i+2] * scale + x >= SPAN / 2 - reach &&
          f.bounds[i+1] * scale + z <= SPAN / 2 + reach && f.bounds[i+3] * scale + z >= SPAN / 2 - reach) {
        const hidden = this.enclosesEye(tile, b, eye, above, scale);
        this.walls.push({ tile, b, hidden });
        if (hidden) continue;
      }
      for (let r = f.buildingStart[b]; r < f.buildingStart[b+1]; r++) {
        const end = f.ringStart[r+1] * 2;
        for (let a = end - 2, p = f.ringStart[r] * 2; p < end; a = p, p += 2) {
          const ax = f.coords[a], az = f.coords[a+1], bx = f.coords[p], bz = f.coords[p+1];
          // A clipped ring's closing side isn't a wall across the building.
          if ((ax === bx && (ax === 0 || Math.abs(ax - span) < 0.001)) ||
              (az === bz && (az === 0 || Math.abs(az - span) < 0.001))) continue;
          this.line(x + ax * scale, z + az * scale, x + bx * scale, z + bz * scale, 0);
        }
      }
    }

    // The verge is only read on the ground underneath the pavement. Thus
    // interior triangle edges are hidden by the road itself. Skip bridge decks.
    const s = data.roadSurface, t = s.triangles;
    const ix = Math.max(0, Math.floor((left - s.x0) / s.cell));
    const iz = Math.max(0, Math.floor((top - s.z0) / s.cell));
    const seen = new Set<number>();
    for (let j = iz; j < s.nz && s.z0 + j * s.cell <= bottom; j++) {
      for (let i = ix; i < s.nx && s.x0 + i * s.cell <= right; i++) {
        const cell = j * s.nx + i;
        for (let k = s.offsets[cell]; k < s.offsets[cell+1]; k++) {
          const a = s.entries[k];
          if (a >= s.groundEnd) break;
          if (seen.has(a)) continue;
          seen.add(a);
          for (let p = a, q = a + 6; p < a + 9; q = p, p += 3) {
            this.line(x + t[p] * scale, z + t[p+2] * scale, x + t[q] * scale, z + t[q+2] * scale, 1);
          }
        }
      }
    }

    // The outermost edge of the walk (streetKerbs.profile) meets grade.
    const { colors, positions, index, cells } = data.roadEdges;
    if (!colors) return;
    let start = 0;
    for (let run = 0; run < (cells ? cells.ends.length : 1); run++) {
      const code = cells?.ends[run] ?? 0, end = cells ? code >>> 6 : index.length;
      const box = (code & 63) * 8, bounds = cells?.boxes;
      if (!bounds || (bounds[box] <= right && bounds[box+3] >= left && bounds[box+2] <= bottom && bounds[box+5] >= top)) {
        for (let i = start; i < end; i += 3) {
          for (let a = i + 2, b = i; b < i + 3; a = b++) {
            const p = index[a] * 3, q = index[b] * 3;
            if (colors[p] !== 255 || colors[q] !== 255 || colors[p+2] !== 0 || colors[p+1] < 252) continue;
            this.line(x + positions[p] * scale, z + positions[p+2] * scale,
              x + positions[q] * scale, z + positions[q+2] * scale, 1);
          }
        }
      }
      start = end;
    }
  }

  // Store proximity, taking the maximum so overlapping walls and duplicated
  // tile margins never produce a darker seam. Distances are in scene metres.
  private line(ax: number, az: number, bx: number, bz: number, channel: number) {
    if (Math.min(ax, bx) > SPAN + 2 || Math.max(ax, bx) < -2 ||
        Math.min(az, bz) > SPAN + 2 || Math.max(az, bz) < -2) return;
    // Scan along the longer axis. A diagonal across the patch visits only
    // its narrow strip, never the entire enclosing rectangle.
    const swap = Math.abs(bx - ax) > Math.abs(bz - az);
    const x = (swap ? az : ax) * SCALE - 0.5, y = (swap ? ax : az) * SCALE - 0.5;
    const dx = (swap ? bz - az : bx - ax) * SCALE, dy = (swap ? bx - ax : bz - az) * SCALE;
    if (Math.abs(dy) < 0.0001) return;
    const radius = (channel ? 0.68 : 1.65) * SCALE, falloff = 255 / radius;
    const slope = dx / dy, reach = radius * Math.sqrt(1 + slope * slope);
    const end = Math.min(SIZE - 1, Math.max(y, y + dy) + radius);
    const inverse = 1 / (dx * dx + dy * dy), pixels = this.pixels;
    const stride = swap ? SIZE * 2 : 2;
    for (let j = Math.max(0, Math.ceil(Math.min(y, y + dy) - radius)); j <= end; j++) {
      const v = j - y;
      const mid = x + Math.max(Math.min(dx, 0), Math.min(Math.max(dx, 0), v * slope));
      const first = Math.max(0, Math.ceil(mid - reach)), last = Math.min(SIZE - 1, mid + reach);
      let k = (swap ? j : j * SIZE) * 2 + first * stride + channel;
      for (let i = first; i <= last; i++, k += stride) {
        const u = i - x, t = Math.max(0, Math.min(1, (u * dx + v * dy) * inverse));
        const ex = u - dx * t, ey = v - dy * t;
        const value = 255.5 - Math.sqrt(ex * ex + ey * ey) * falloff;
        if (value > pixels[k]) pixels[k] = value;
      }
    }
  }
}

export function contactUniforms(contact?: GroundContact) {
  return {
    uContact: { value: contact?.texture ?? null },
    uContactArea: { value: contact?.center ?? new THREE.Vector3() },
  };
}

export const CONTACT_GLSL = /* glsl */ `
  uniform vec3 uContactArea;
  uniform sampler2D uContact;
  vec2 groundContact(vec3 world) {
    if (uContactArea.z == 0.0) return vec2(0.0);
    float fade = 1.0 - smoothstep(21.0, 35.0, distance(world, uCameraPos));
    if (fade <= 0.0) return vec2(0.0);
    vec2 uv = (world.xz - uContactArea.xy) * uContactArea.z + 0.5;
    return texture2D(uContact, uv).rg * fade;
  }
  float wallShade(float proximity) {
    return 1.0 - proximity * proximity * (0.32 + 0.37 * proximity);
  }
`;
