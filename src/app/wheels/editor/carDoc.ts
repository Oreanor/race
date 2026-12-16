// One car being edited: its triangles, which of them are wheels, and what is to be done with
// its body and wheels. The auto cut follows the cutters; what is moved by hand stays moved.

import * as THREE from 'three';
import { BODY, cutAll, detectRing, fitCutters, type Cutter, type Ring } from '../core/autoCut.ts';
import { symmetryPlane, type Soup } from '../core/body.ts';
import { guessCutters } from '../core/seeds.ts';
import { buildTopology, patch, weld, type Topology } from '../core/topology.ts';
import { eachOfRuns, frameOf, ringFromFile, ringToFile, runs, type Mirror, type WheelsFile } from '../core/wheelsFile.ts';
import { defaultWheelStyle, type WheelStyle } from '../../../rendering/vehicleLayer/wheel/wheelStyle.ts';
import { stylePresets } from '../stylePresets.ts';

/** `manual` of a triangle nobody has moved */
const AUTO = -2;

export type Tool = 'piece' | 'brush';

type Snapshot = { auto: Int8Array; manual: Int8Array; cutters: Cutter[]; places: (Ring | null)[]; mirror: Mirror; plane: number; style: WheelStyle };

import { readModel } from '../../../rendering/vehicleLayer/wheel/carSoup.ts';

export { readModel };

export class CarDoc {
  readonly name: string;
  readonly soup: Soup;
  readonly topology: Topology;
  readonly materials: THREE.Material[];
  readonly mounts?: Cutter[];
  cutters: Cutter[];
  /** per triangle: the wheel the cutters give it, or BODY */
  auto: Int8Array;
  /** per triangle: where it was put by hand, or AUTO */
  manual: Int8Array;
  /** per triangle: its wheel or BODY, all told */
  assign: Int8Array;
  mirror: Mirror = 'none';
  plane: number;
  /** where each new wheel goes, if not where the old tyre was found */
  places: (Ring | null)[];
  style: WheelStyle;
  dirty = false;
  /** saved before, so there is something to go back to */
  saved = false;
  private undone: Snapshot[] = [];
  private history: Snapshot[] = [];
  private marks: Uint8Array;
  private area = 0;

  constructor(name: string, scene: THREE.Object3D) {
    this.name = name;
    const { soup, topology, materials } = readModel(scene);
    this.soup = soup;
    this.topology = topology;
    this.materials = materials;
    this.marks = new Uint8Array(topology.triangles);
    for (let t = 0; t < topology.triangles; t++) this.area += topology.area[t];
    this.mounts = scene.userData.wheelMounts;
    this.cutters = this.mounts?.map(c => ({ ...c })) ?? fitCutters(topology, guessCutters(name, topology));
    this.auto = this.initialCut();
    this.manual = new Int8Array(topology.triangles).fill(AUTO);
    this.assign = this.auto.slice();
    this.places = this.cutters.map(() => null);
    this.plane = symmetryPlane(topology);
    this.style = { ...defaultWheelStyle, ...stylePresets[name] };
  }

  get wheels() { return this.cutters.length; }

  // Prepared files have already been cut. Do not cut the arches again on open, undo or reload.
  private initialCut() {
    return this.mounts ? new Int8Array(this.topology.triangles).fill(BODY) : cutAll(this.topology, this.cutters);
  }

  /** «1Л»: axle from the nose, the car's own left (+z) or right. */
  label(k: number) { return `${(k >> 1) + 1}${this.cutters[k].side === 1 ? 'Л' : 'П'}`; }

  private resolve() {
    const { assign, auto, manual } = this;
    for (let t = 0; t < assign.length; t++) assign[t] = manual[t] === AUTO ? auto[t] : manual[t];
  }

  private snapshot(): Snapshot {
    return { auto: this.auto, manual: this.manual.slice(), cutters: this.cutters.map(c => ({ ...c })), places: this.places.map(p => p && { ...p }), mirror: this.mirror, plane: this.plane, style: { ...this.style, band: this.style.band && { ...this.style.band } } };
  }

  private restore(shot: Snapshot) {
    this.manual = shot.manual;
    this.cutters = shot.cutters;
    this.places = shot.places;
    this.mirror = shot.mirror;
    this.plane = shot.plane;
    this.style = shot.style;
    this.auto = shot.auto;
    this.resolve();
    this.dirty = true;
  }

  /** Call before a change (once for a drag) so it can be undone. */
  checkpoint() {
    this.history.push(this.snapshot());
    if (this.history.length > 80) this.history.shift();
    this.undone = [];
    this.dirty = true;
  }

  get canUndo() { return this.history.length > 0; }
  get canRedo() { return this.undone.length > 0; }

  undo() {
    const shot = this.history.pop();
    if (!shot) return false;
    this.undone.push(this.snapshot());
    this.restore(shot);
    return true;
  }

  redo() {
    const shot = this.undone.pop();
    if (!shot) return false;
    this.history.push(this.snapshot());
    this.restore(shot);
    return true;
  }

  setCutter(k: number, change: Partial<Cutter>) {
    this.cutters[k] = { ...this.cutters[k], ...change };
    this.auto = cutAll(this.topology, this.cutters);
    this.resolve();
  }

  /** Look for the tyre again near where the cutter is now. */
  refit(k: number) {
    const cutter = this.cutters[k];
    this.setCutter(k, detectRing(this.topology, cutter, cutter.side, 0.4));
  }

  /** Forget everything moved by hand: the cut is what the cutters say. */
  clearManual() {
    this.manual.fill(AUTO);
    this.resolve();
  }

  /** The wheel a body triangle would go to: the nearest. */
  nearestWheel(t: number) {
    const { centroid } = this.topology;
    let best = 0, bestDistance = Infinity;
    this.cutters.forEach((cutter, k) => {
      const d = Math.hypot(centroid[t * 3] - cutter.x, centroid[t * 3 + 1] - cutter.y, centroid[t * 3 + 2] - (cutter.face - cutter.side * cutter.width / 2));
      if (d < bestDistance) { bestDistance = d; best = k; }
    });
    return best;
  }

  /** Where the triangles under a click would go: off the wheel onto the body, or onto the nearest wheel. */
  targetOf(t: number) { return this.assign[t] === BODY ? this.nearestWheel(t) : BODY; }

  /**
   * The triangles a click on `t` takes. A piece: everything joined to it that is on the same
   * side of the cut — but not the body itself, which is no piece. A brush: what is joined to
   * it within `radius` of the place clicked.
   */
  chunk(t: number, tool: Tool, at: readonly [number, number, number], radius: number) {
    const { assign, topology } = this;
    const { centroid, area } = topology;
    const state = assign[t];
    if (tool === 'piece') {
      const found = patch(topology, t, next => assign[next] === state, this.marks);
      if (state !== BODY) return found;
      let sum = 0;
      for (const f of found) sum += area[f];
      return sum > this.area * 0.3 ? null : found;
    }
    const reach = radius * radius;
    return patch(topology, t, (next) => {
      if (assign[next] !== state) return false;
      const dx = centroid[next * 3] - at[0], dy = centroid[next * 3 + 1] - at[1], dz = centroid[next * 3 + 2] - at[2];
      return dx * dx + dy * dy + dz * dz <= reach;
    }, this.marks);
  }

  move(triangles: readonly number[], to: number) {
    for (const t of triangles) { this.manual[t] = to; this.assign[t] = to; }
  }

  count(k: number) {
    let n = 0;
    for (let t = 0; t < this.assign.length; t++) if (this.assign[t] === k) n++;
    return n;
  }

  get byHand() {
    let n = 0;
    for (let t = 0; t < this.manual.length; t++) if (this.manual[t] !== AUTO && this.manual[t] !== this.auto[t]) n++;
    return n;
  }

  /** +1 if the car's left half (+z) is the one kept and reflected, −1 the right, 0 neither. */
  get keptSide(): 1 | -1 | 0 { return this.mirror === 'left' ? 1 : this.mirror === 'right' ? -1 : 0; }

  /** Where wheel `k` goes of itself: where its tyre was found. */
  private own(k: number): Ring {
    const { x, y, r, face, width } = this.places[k] ?? this.cutters[k];
    return { x, y, r, face, width };
  }

  /** Where the new wheel `k` goes. On a reflected body, the wheels of the kept side are reflected too. */
  place(k: number): Ring {
    const kept = this.keptSide;
    if (!kept || this.cutters[k].side === kept) return this.own(k);
    const twin = this.own(k ^ 1);
    return { ...twin, face: 2 * this.plane - twin.face };
  }

  setPlace(k: number, ring: Ring) {
    const kept = this.keptSide;
    if (!kept || this.cutters[k].side === kept) this.places[k] = ring;
    else this.places[k ^ 1] = { ...ring, face: 2 * this.plane - ring.face };
  }

  /** Put the new wheel back where the old tyre was. */
  resetPlace(k: number) {
    const kept = this.keptSide;
    this.places[!kept || this.cutters[k].side === kept ? k : k ^ 1] = null;
  }

  toFile(): WheelsFile {
    const { topology, assign, manual, auto } = this;
    const frame = frameOf(topology.min, topology.max);
    return {
      version: 1,
      triangles: topology.triangles,
      mirror: this.mirror,
      plane: Math.round((this.plane - frame.origin[2]) / frame.length * 1e5) / 1e5,
      wheels: this.cutters.map((cutter, k) => ({
        axle: k >> 1,
        side: cutter.side,
        cut: runs(topology.triangles, t => assign[t] === k),
        byHand: runs(topology.triangles, t => manual[t] === k && auto[t] !== k),
        cutter: ringToFile(cutter, frame),
        place: this.places[k] && ringToFile(this.places[k]!, frame),
      })),
      bodyByHand: runs(topology.triangles, t => manual[t] === BODY && auto[t] !== BODY),
      style: this.style,
    };
  }

  /** Take up a saved edit. False if it was made on another version of the model. */
  load(file: WheelsFile) {
    const { topology } = this;
    if (file.version !== 1 || file.triangles !== topology.triangles || file.wheels.length !== this.cutters.length) return false;
    const frame = frameOf(topology.min, topology.max);
    this.cutters = file.wheels.map(wheel => ringFromFile(wheel.cutter, frame));
    this.places = file.wheels.map(wheel => wheel.place && ringFromFile(wheel.place, frame));
    this.mirror = file.mirror;
    this.plane = file.plane * frame.length + frame.origin[2];
    this.style = { ...defaultWheelStyle, ...file.style };
    this.auto = this.initialCut();
    // the saved cut is the truth: whatever of it the cutters would not give is there by hand
    const saved = new Int8Array(topology.triangles).fill(BODY);
    file.wheels.forEach((wheel, k) => eachOfRuns(wheel.cut, (t) => { saved[t] = k; }));
    this.manual.fill(AUTO);
    for (let t = 0; t < saved.length; t++) if (saved[t] !== this.auto[t]) this.manual[t] = saved[t];
    this.resolve();
    this.history = [];
    this.undone = [];
    this.dirty = false;
    this.saved = true;
    return true;
  }
}
