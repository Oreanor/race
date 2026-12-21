import * as THREE from 'three';
import { METERS_PER_DEGREE, offsetPosition, type Position } from '@/game/VehicleController';
import { ribbonEdges } from '@/game/trailGeometry';
import { darkDecal } from '@/world3d/map/darkDecal';

type Sample = { position: Position; elevation: number; stroke: number; width: number; dirX: number; dirY: number; shoe: number };
/** how far behind the car the tracks reach (m), and the points kept per wheel (one per 0.35 m or more) */
const LENGTH = 56, KEEP = 192;
/** rear left, rear right, front left, front right; a tank's two belts use the first pair */
const WHEELS = 4;
function local(origin: Position, p: Position) { return { x: (p[0] - origin[0]) * METERS_PER_DEGREE * Math.cos(origin[1] * Math.PI / 180), y: (p[1] - origin[1]) * METERS_PER_DEGREE }; }

/** A tyre's place under the car in the scene frame (x across, z forward), in scene units. */
export type TyreSpot = { x: number; z: number; shoulder?: number };

/** A tank's mark: metres between cleats, how long each cleat is along the run, how wide the belt is,
 * and how far behind the origin the belt leaves the ground. */
export type TreadMark = { pitch: number; shoe: number; width: number; rear?: number };

/** Softens a mark toward its edges, so a cleat is a blur rather than a hard bar. Tyre ribbons sit at uv 0.5 and stay even. */
function softMark<T extends THREE.Material>(material: T): T {
  const prior = material.onBeforeCompile;
  const priorKey = material.customProgramCacheKey.bind(material);
  material.onBeforeCompile = function (shader, renderer) {
    prior.call(this, shader, renderer);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 aFade;\nvarying vec2 vFade;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFade = aFade;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vFade;')
      .replace('#include <color_fragment>', `#include <color_fragment>
        float edge = min(min(vFade.x, 1.0 - vFade.x), min(vFade.y, 1.0 - vFade.y));
        diffuseColor.a *= smoothstep(0.0, 0.32, edge);`);
  };
  material.customProgramCacheKey = () => priorKey() + '|soft-mark';
  material.needsUpdate = true;
  return material;
}

export class TireTracks {
  private samples: Sample[][] = Array.from({ length: WHEELS }, () => []);
  private last: Position | null = null;
  private direction: { x: number; y: number } | null = null;
  private stroke = 0;
  private groundedSide = 0;
  /** heading at the last mark, and the smoothed turn (1/m, + to the right) it gives */
  private markHeading = NaN;
  private curve = 0;
  private lastScale = 1;
  /** tyres lay a ribbon; a tank lays a cleat across the belt at each pitch */
  private mode: 'tire' | 'tread' = 'tire';
  /** the pose the marks were last laid out for: a standing car uploads nothing */
  private pose = [NaN, NaN, NaN, NaN, NaN];
  // as dark on the road as when it was blended on the sRGB canvas (see darkDecal)
  // Flat strips with the same tint on both faces need no back/front sorting.
  private material = darkDecal(softMark(new THREE.MeshBasicMaterial({ color: '#302e2a', vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -12 })));
  private meshes = Array.from({ length: WHEELS }, () => {
    const geo = new THREE.BufferGeometry();
    // a tread cleat is its own quad (4 verts); a tyre ribbon uses the first two of each pair
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(KEEP * 4 * 3), 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(KEEP * 4 * 4), 4).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aFade', new THREE.BufferAttribute(new Float32Array(KEEP * 4 * 2).fill(0.5), 2).setUsage(THREE.DynamicDrawUsage));
    geo.setIndex(new THREE.BufferAttribute(new Uint16Array(KEEP * 6), 1));
    geo.setDrawRange(0, 0);
    const mesh = new THREE.Mesh(geo, this.material);
    mesh.visible = false;
    mesh.frustumCulled = false;
    mesh.renderOrder = 1;
    return mesh;
  });
  constructor(scene: THREE.Scene) { for (const mesh of this.meshes) scene.add(mesh); }
  /** `ground`: the ground as drawn (the asphalt or the bare terrain), which the marks lie on.
   * `tread`: cleats across each belt. Without it, two tyre ribbons.
   * `tyres`: where the model's own tyres stand (scene frame, rear axle first): each prints under
   * itself. Without them the tyres are guessed from the car's length and `halfTrack`. */
  update(here: Position, heading: number, scale: number, carLength: number, carAltitude: number, ground: (p: Position) => number | null, halfTrack = 0.85, record = true, tread: TreadMark | null = null,
    tyres: TyreSpot[] | null = null, bank = 0, bankX = 0) {
    // The scene follows the active vehicle. Keep transforming old marks even when
    // the new vehicle has no tyres, or the last mesh pose will move with it.
    let cleared = false;
    if (!record) {
      this.last = this.direction = null;
      this.markHeading = NaN; this.curve = 0;
      if (!this.samples.some(list => list.length)) return;
    } else {
      const mode = tread ? 'tread' : 'tire';
      if (this.mode !== mode) {
        this.mode = mode;
        this.samples = Array.from({ length: WHEELS }, () => []);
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
    const step = this.last ? local(this.last, here) : null;
    const distance = step ? Math.hypot(step.x, step.y) : 0;
    const spacing = tread ? tread.pitch : 0.35 * scale;
    const own = !tread && tyres?.length === WHEELS ? tyres : null;
    /** where the model's tyre `wheel` stands now */
    const ownSpot = (wheel: number) => {
      // the scene frame turned back to east and north (scenePoint's turn is its own inverse)
      const tyre = own![wheel];
      const x = (bankX + (tyre.x + groundedSide * (tyre.shoulder ?? 0)) * Math.cos(bank)) * scale, z = tyre.z * scale;
      return offsetPosition(here, -x * Math.cos(heading) + z * Math.sin(heading), x * Math.sin(heading) + z * Math.cos(heading));
    };
    if (record && (!this.last || distance > 6 * scale || scale !== this.lastScale)) { this.stroke++; this.last = [...here]; this.direction = null; this.lastScale = scale; this.markHeading = heading; this.curve = 0; }
    else if (record && step && distance >= spacing) {
      const direction = { x: step.x / distance, y: step.y / distance };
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
      for (let wheel = 0; wheel < (tread ? 2 : WHEELS); wheel++) {
        const side = (wheel % 2 === 0 ? -halfTrack : halfTrack) * scale - (wheel < 2 ? 0 : swing);
        if (groundedSide && groundedSide * (own ? own[wheel].x : -side) < 0) continue;
        const along = wheel < 2 ? back : front;
        const position = own ? ownSpot(wheel)
          : offsetPosition(here, -Math.sin(heading) * along + Math.cos(heading) * side, -Math.cos(heading) * along - Math.sin(heading) * side);
        const elevation = ground(position);
        // off the ground (a jump) leaves no mark: the track breaks and starts again on landing
        if (elevation == null || carAltitude - elevation > 0.4) { this.stroke++; continue; }
        const list = this.samples[wheel];
        list.push({
          position, elevation, stroke: this.stroke,
          width: tread ? tread.width / 2 : 0.13 * scale,
          dirX: direction.x, dirY: direction.y, shoe: tread ? tread.shoe : 0,
        });
        if (list.length > KEEP) list.shift();
      }
    }
    // A ribbon reaches on from its last point to the tyre itself, so it does not stop short of it
    // by up to a spacing. Not past a break (a jump, a hard turn): the next stroke starts there.
    const tails: (Sample | null)[] = this.samples.map((list, wheel) => {
      const last = list[list.length - 1];
      if (!record || !own || !last || last.stroke !== this.stroke) return null;
      const position = ownSpot(wheel), elevation = ground(position);
      if (elevation == null || carAltitude - elevation > 0.4) return null;
      const gap = local(last.position, position);
      if (Math.hypot(gap.x, gap.y) > 6 * scale || Math.hypot(gap.x, gap.y) < 0.02 * scale) return null;
      return { ...last, position, elevation };
    });
    const treadMode = this.mode === 'tread';
    for (let wheel = 0; wheel < WHEELS; wheel++) {
      const kept = this.samples[wheel];
      while (kept.length && Math.hypot(...Object.values(local(here, kept[0].position))) > LENGTH * scale) kept.shift();
      const tail = !treadMode && kept.length ? tails[wheel] : null;
      const list = tail ? [...kept, tail] : kept;
      const mesh = this.meshes[wheel], geo = mesh.geometry, positions = geo.getAttribute('position') as THREE.BufferAttribute, colors = geo.getAttribute('color') as THREE.BufferAttribute, fade = geo.getAttribute('aFade') as THREE.BufferAttribute, index = geo.index!;
      // no marks: nothing to write or upload
      if (!list.length) { mesh.visible = false; if (geo.drawRange.count) geo.setDrawRange(0, 0); continue; }
      let count = 0;
      const place = (v: number, p: { x: number; y: number }, elevation: number, alpha: number, uv: [number, number] = [0.5, 0.5]) => {
        positions.setXYZ(v, (p.y * Math.sin(heading) - p.x * Math.cos(heading)) / scale, (elevation + 0.02 - carAltitude) / scale, (p.y * Math.cos(heading) + p.x * Math.sin(heading)) / scale);
        colors.setXYZW(v, 1, 1, 1, alpha);
        fade.setXY(v, uv[0], uv[1]);
      };
      if (treadMode) {
        for (let i = 0; i < list.length; i++) {
          const sample = list[i];
          const center = local(here, sample.position);
          const dist = Math.hypot(center.x, center.y);
          const fade = Math.max(0, Math.min(1, (LENGTH * scale - dist) / (LENGTH * 0.57 * scale)));
          // a margin past the shoe, faded out, so the bar is soft and still covers the belt
          const along = sample.shoe / 2 * 1.45, hw = sample.width * 1.2;
          const dx = sample.dirX, dy = sample.dirY, px = -dy, py = dx;
          const corners = [
            { x: center.x - dx * along - px * hw, y: center.y - dy * along - py * hw },
            { x: center.x - dx * along + px * hw, y: center.y - dy * along + py * hw },
            { x: center.x + dx * along - px * hw, y: center.y + dy * along - py * hw },
            { x: center.x + dx * along + px * hw, y: center.y + dy * along + py * hw },
          ];
          const uvs: [number, number][] = [[0, 0], [1, 0], [0, 1], [1, 1]];
          for (let side = 0; side < 4; side++) place(i * 4 + side, corners[side], sample.elevation, 0.16 * fade, uvs[side]);
          const b = i * 4;
          for (const v of [b, b + 2, b + 1, b + 1, b + 2, b + 3]) index.setX(count++, v);
        }
      } else {
        for (let start = 0; start < list.length;) {
          let end = start + 1; while (end < list.length && list[end].stroke === list[start].stroke) end++;
          const centers = list.slice(start, end).map(s => local(here, s.position));
          const edges = ribbonEdges(centers, list[start].width);
          for (let j = 0; j < edges.length; j++) {
            const sample = list[start + j], dist = Math.hypot(centers[j].x, centers[j].y);
            const fade = Math.max(0, Math.min(1, (LENGTH * scale - dist) / (LENGTH * 0.57 * scale)));
            // front and rear tyres share one line when going straight: two lighter marks build up the old darkness
            for (let side = 0; side < 2; side++) place((start + j) * 2 + side, edges[j][side], sample.elevation, 0.19 * fade);
            if (j > 0) { const a = (start + j - 1) * 2, b = a + 2; for (const v of [a, b, a + 1, a + 1, b, b + 1]) index.setX(count++, v); }
          }
          start = end;
        }
      }
      mesh.visible = count > 0;
      geo.setDrawRange(0, count);
      if (!count) continue;
      const vertices = list.length * (treadMode ? 4 : 2);
      positions.clearUpdateRanges();
      colors.clearUpdateRanges();
      fade.clearUpdateRanges();
      index.clearUpdateRanges();
      positions.addUpdateRange(0, vertices * 3);
      colors.addUpdateRange(0, vertices * 4);
      fade.addUpdateRange(0, vertices * 2);
      index.addUpdateRange(0, count);
      positions.needsUpdate = true; colors.needsUpdate = true; fade.needsUpdate = true; index.needsUpdate = true;
    }
  }
}
