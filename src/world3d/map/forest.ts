import * as THREE from 'three';
import { floraExtent } from './propCulling.ts';

// Every plant of the loaded tiles in one draw call.
//
// A tile keeps its plants as before, a small InstancedMesh a kind and a 256 m cell: shots, cars
// and fire change those by slot. But they are never drawn themselves. There were fifty of them in
// a frame on a Manhattan street and over a hundred by a park, each with buffers and uniforms to
// set on the main thread, and that thread is what the frame waits for. Here the plants stand in a
// table (a texture), and each frame names the ones in view, by shape and level of detail, in a
// list (another). The whole list goes to the GPU as a single multi-draw.
//
// The level is each plant's own, by its own distance. Near a change of level both shapes are
// drawn: the next one grows inside the old, then the old one's foliage shrinks away into it.

/** the levels a plant has, nearest first (the first only for trees) */
export const CLOSE = 0, NORMAL = 1, FAR = 2, DISTANT = 3;
const LEVELS = 4;
/** table: plants a row, texels a plant (FOREST_VERTEX reads them) */
const ROW = 256, TEXELS = 6, STRIDE = TEXELS * 4;
/** list: texels a row, four plants each; its first row says where each draw's part begins */
const LIST_WIDTH = 4096;
/** tiles that may be up at once, lite ones being replaced included */
const PLOTS = 512;
/** a tree knocked over or broken lies this much further out than it stood (m) */
const FALLEN_REACH = 25;

/** a tile's plants fade in with it */
type Owner = { fade: number };
/** what plants cover: trunks x and z in the tile's frame, ground heights, a plant's own reach (m) */
type Cover = { x0: number; z0: number; x1: number; z1: number; low: number; high: number; reach: number };
type Plot = Cover & { group: THREE.Object3D; owner: Owner; index: number; groves: Set<Grove> };
/** one of a tile's cells of one kind of plant */
type Grove = Cover & {
  mesh: THREE.InstancedMesh; plot: Plot; kind: number;
  /** its place in the table */
  first: number; size: number; count: number;
  /** the attributes' versions when it was last copied there */
  matrices: number; chars: number; breaks: number;
};

/**
 * A data texture changed a little every frame. The first time three uploads it whole. After that
 * the changed texels go up from here: for a part of a texture three first asks the driver for
 * three of its settings, and each question waits for the GPU process (a third of a millisecond,
 * more than the trees' whole draw).
 */
class Sheet {
  texture: THREE.DataTexture;
  /** changed since the last upload: runs of texels, each within a row */
  private readonly stale: { at: number; count: number }[] = [];
  private held = false;
  readonly data: Float32Array | Uint32Array;
  readonly width: number;

  constructor(data: Float32Array | Uint32Array, width: number) {
    this.data = data;
    this.width = width;
    const whole = data instanceof Uint32Array;
    this.texture = new THREE.DataTexture(data, width, data.length / 4 / width, whole ? THREE.RGBAIntegerFormat : THREE.RGBAFormat, whole ? THREE.UnsignedIntType : THREE.FloatType);
    this.texture.onUpdate = () => { this.held = true; this.stale.length = 0; };
    this.texture.needsUpdate = true;
  }

  change(at: number, count: number) {
    if (!this.held) return; // it goes up whole
    for (const end = at + count; at < end;) {
      const stop = Math.min(end, (Math.floor(at / this.width) + 1) * this.width);
      this.stale.push({ at, count: stop - at });
      at = stop;
    }
  }

  send(renderer: THREE.WebGLRenderer) {
    if (!this.stale.length) return;
    const gl = renderer.getContext() as WebGL2RenderingContext, whole = this.data instanceof Uint32Array;
    const held = (renderer.properties.get(this.texture) as { __webglTexture?: WebGLTexture }).__webglTexture;
    if (!held) return;
    renderer.state.bindTexture(gl.TEXTURE_2D, held);
    // (three sets these before each upload of its own)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    for (const { at, count } of this.stale) {
      gl.texSubImage2D(gl.TEXTURE_2D, 0, at % this.width, Math.floor(at / this.width), count, 1,
        whole ? gl.RGBA_INTEGER : gl.RGBA, whole ? gl.UNSIGNED_INT : gl.FLOAT, this.data, at * 4);
    }
    this.stale.length = 0;
  }

  /** Nothing changed so far is worth sending any more. */
  settle() { this.stale.length = 0; }

  /** The GPU forgot it. */
  forget() {
    this.held = false;
    this.settle();
    this.texture.needsUpdate = true;
  }

  dispose() { this.texture.dispose(); }
}

/** One pass's list: the camera's, or a shadow map's. */
class Picks {
  sheet = new Sheet(new Uint32Array(LIST_WIDTH * 4 * 2), LIST_WIDTH);
  readonly counts: Int32Array;
  readonly starts: Int32Array;
  readonly instances: Int32Array;
  draws = 0;
  constructor(draws: number) {
    this.counts = new Int32Array(draws);
    this.starts = new Int32Array(draws);
    this.instances = new Int32Array(draws);
  }

  /** Room for `plants` in the list. */
  fit(plants: number) {
    const rows = 1 + Math.ceil(plants / (LIST_WIDTH * 4));
    if (this.sheet.data.length >= rows * LIST_WIDTH * 4) return;
    this.sheet.dispose();
    this.sheet = new Sheet(new Uint32Array((rows + 1) * LIST_WIDTH * 4), LIST_WIDTH);
  }

  /** The header and the first `plants` of the list are new (what was not sent yet is out of date). */
  changed(plants: number) {
    this.sheet.settle();
    this.sheet.change(0, this.draws);
    this.sheet.change(LIST_WIDTH, Math.ceil(plants / 4));
  }
}

/** Plants of one shape and level picked so far. */
class Bin {
  slots = new Uint32Array(256);
  count = 0;
  add(slot: number) {
    if (this.count === this.slots.length) this.grow(this.count + 1);
    this.slots[this.count++] = slot;
  }
  run(first: number, count: number) {
    if (this.count + count > this.slots.length) this.grow(this.count + count);
    for (let i = 0, at = this.count; i < count; i++) this.slots[at++] = first + i;
    this.count += count;
  }
  private grow(least: number) {
    const slots = new Uint32Array(Math.max(least, this.slots.length * 2));
    slots.set(this.slots);
    this.slots = slots;
  }
}

/** What the plants' shader needs to find a plant and its level (simpleLit: floraLit). */
export function forestUniforms() {
  return {
    uPlants: { value: null as THREE.Texture | null },
    uPlots: { value: null as THREE.Texture | null },
    uPicks: { value: null as THREE.Texture | null },
    /** the camera over the ground: x, z, its height, and how much sooner detail goes (flying) */
    uViewer: { value: new THREE.Vector4(0, 0, 0, 1) },
    /** metres added to a tree's distance: from high up even the ones right below are plain */
    uAloft: { value: 0 },
    /** [from, to] metres over which a plant goes from each level to the next */
    uToNormal: { value: new THREE.Vector2(-2, -1) },
    uToFar: { value: new THREE.Vector2(1e9, 2e9) },
    uToDistant: { value: new THREE.Vector2(1e9, 2e9) },
  };
}
export type ForestUniforms = ReturnType<typeof forestUniforms>;

/**
 * GLSL (vertex, with FOREST only): the plant's data under the names its attributes have in
 * an instanced draw, and `stage`, the share of full size its foliage has at this level.
 */
export const FOREST_VERTEX = /* glsl */ `
  uniform highp sampler2D uPlants;
  uniform highp sampler2D uPlots;
  uniform highp usampler2D uPicks;
  uniform vec4 uViewer;
  uniform float uAloft;
  uniform vec2 uToNormal;
  uniform vec2 uToFar;
  uniform vec2 uToDistant;
  varying float vTileFade;
  mat4 instanceMatrix;
  mat4 tileMatrix;
  vec3 instanceColor;
  vec3 iBark;
  vec4 iTraits;
  float iGround, iChar, iBreak, stage;

  float passed(vec2 band, float at) { return clamp((at - band.x) / (band.y - band.x), 0.0, 1.0); }

  /** Reads the plant; false when nothing of it shows at this level. */
  bool pickPlant() {
    uvec4 part = texelFetch(uPicks, ivec2(gl_DrawID, 0), 0);
    int at = int(part.x) + gl_InstanceID;
    uvec4 four = texelFetch(uPicks, ivec2((at >> 2) % ${LIST_WIDTH}, 1 + (at >> 2) / ${LIST_WIDTH}), 0);
    int n = at & 3;
    int slot = int(n == 0 ? four.x : n == 1 ? four.y : n == 2 ? four.z : four.w);
    ivec2 cell = ivec2(slot % ${ROW} * ${TEXELS}, slot / ${ROW});
    vec4 x = texelFetch(uPlants, cell, 0), y = texelFetch(uPlants, cell + ivec2(1, 0), 0), z = texelFetch(uPlants, cell + ivec2(2, 0), 0);
    vec4 a = texelFetch(uPlants, cell + ivec2(3, 0), 0), b = texelFetch(uPlants, cell + ivec2(4, 0), 0), c = texelFetch(uPlants, cell + ivec2(5, 0), 0);
    instanceMatrix = mat4(x.x, y.x, z.x, 0.0, x.y, y.y, z.y, 0.0, x.z, y.z, z.z, 0.0, x.w, y.w, z.w, 1.0);
    instanceColor = a.rgb; iGround = a.w;
    iBark = b.rgb; iBreak = b.w;
    int tag = int(c.x);
    iTraits = vec4(float(tag & 3), c.yzw);
    iChar = float((tag >> 2) & 1);
    vec4 plot = texelFetch(uPlots, ivec2(tag >> 3, 0), 0);
    tileMatrix = mat4(plot.z, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, plot.z, 0.0, plot.x, 0.0, plot.y, 1.0);
    vTileFade = plot.w;

    float away = distance(vec2(x.w, z.w) * plot.z + plot.xy, uViewer.xy);
    float truly = length(vec2(away, uViewer.z)) * uViewer.w;
    #ifdef SMALL_FADE
      float seen = truly;
    #else
      float seen = length(vec2(away, uViewer.z * 0.5)) + uAloft;
    #endif
    int level = int(part.y);
    float into = level == ${NORMAL} ? passed(uToNormal, truly) : level == ${FAR} ? passed(uToFar, seen) : level == ${DISTANT} ? passed(uToDistant, seen) : 1.0;
    float out_ = level == ${CLOSE} ? passed(uToNormal, truly) : level == ${NORMAL} ? passed(uToFar, seen) : level == ${FAR} ? passed(uToDistant, seen) : 0.0;
    stage = min(smoothstep(0.0, 0.5, into), 1.0 - smoothstep(0.5, 1.0, out_));
    return stage > 0.0;
  }
`;

const box = new THREE.Box3();

/** 0 outside the frustum, 1 across its edge, 2 all inside. */
export function within(frustum: THREE.Frustum, { min, max }: THREE.Box3) {
  let inside = 2;
  for (const { normal: n, constant } of frustum.planes) {
    const far = n.x * (n.x > 0 ? max.x : min.x) + n.y * (n.y > 0 ? max.y : min.y) + n.z * (n.z > 0 ? max.z : min.z) + constant;
    if (far < 0) return 0;
    const near = n.x * (n.x > 0 ? min.x : max.x) + n.y * (n.y > 0 ? min.y : max.y) + n.z * (n.z > 0 ? min.z : max.z) + constant;
    if (near < 0) inside = 1;
  }
  return inside;
}

/**
 * All the plants of one material. `shapes`: by kind (FLORA_MODELS order), then by level; a kind
 * drawn by another forest has none. Needs WEBGL_multi_draw (see `supported`): three draws the list
 * through the instanced multi-draw of its BatchedMesh, whose own bookkeeping is not used.
 */
export class Forest extends THREE.BatchedMesh {
  static supported(renderer: THREE.WebGLRenderer) {
    return renderer.extensions.has('WEBGL_multi_draw');
  }

  declare _multiDrawCounts: Int32Array;
  declare _multiDrawStarts: Int32Array;
  declare _multiDrawInstances: Int32Array | null;
  declare _multiDrawCount: number;
  /** three looks for this name on a batch, and takes the program anew every frame if it is missing */
  readonly colorTexture = null;

  readonly forest: ForestUniforms;
  private readonly small: boolean;
  /** index ranges in the shared geometry, by kind and level */
  private readonly ranges: { start: number; count: number }[] = [];
  private readonly reaches: number[] = [];
  private readonly groves = new Map<THREE.InstancedMesh, Grove>();
  private readonly plots = new Map<THREE.Object3D, Plot>();
  private readonly plotSheet = new Sheet(new Float32Array(PLOTS * 4), PLOTS);
  private readonly freePlots = Array.from({ length: PLOTS }, (_, i) => PLOTS - 1 - i);
  private table = new Sheet(new Float32Array(ROW * STRIDE * 64), ROW * TEXELS);
  private free: { at: number; size: number }[] = [{ at: 0, size: ROW * 64 }];
  private readonly view: Picks;
  private readonly casting: Picks;
  private readonly bins: Bin[];
  /** how far a small plant is drawn at all (m), and the fog */
  private readonly fade?: { value: THREE.Vector2 };
  private readonly eye: { value: THREE.Vector3 };
  private readonly relief: { value: number };

  constructor(shapes: (THREE.BufferGeometry | undefined)[][], material: THREE.ShaderMaterial, forest: ForestUniforms, fade?: { value: THREE.Vector2 }) {
    super(1, 3, 3, material);
    this.forest = forest;
    this.fade = fade;
    this.small = !!fade;
    this.eye = material.uniforms.uCameraPos;
    this.relief = material.uniforms.uExag;
    this.name = this.small ? 'undergrowth' : 'forest';
    this.geometry.dispose();
    this.geometry = this.join(shapes);
    this.frustumCulled = false;
    this.matrixAutoUpdate = false;
    this.bins = Array.from({ length: shapes.length * LEVELS }, () => new Bin());
    this.view = new Picks(this.bins.length);
    this.casting = new Picks(this.bins.length);
    forest.uPlants.value = this.table.texture;
    forest.uPlots.value = this.plotSheet.texture;
    // until the first frame picks: one plant of nothing, so that warming draws with the real shader
    this.view.starts[0] = this.ranges.find(range => range.count)!.start * this.geometry.index!.array.BYTES_PER_ELEMENT;
    this.view.counts[0] = 3;
    this.view.instances[0] = this.view.draws = 1;
    this.use(this.view);
  }

  /** All the shapes in one set of buffers. */
  private join(shapes: (THREE.BufferGeometry | undefined)[][]) {
    const all = shapes.flatMap(levels => levels.filter(g => !!g));
    const vertices = all.reduce((n, g) => n + g.getAttribute('position').count, 0);
    const index = new Uint32Array(all.reduce((n, g) => n + g.index!.count, 0));
    const geometry = new THREE.BufferGeometry();
    const names = ['position', 'normal', 'aPart', 'aCenter', 'aJoin'];
    for (const name of names) {
      const size = all[0].getAttribute(name).itemSize;
      geometry.setAttribute(name, new THREE.BufferAttribute(new Float32Array(vertices * size), size));
    }
    let vertex = 0, corner = 0;
    shapes.forEach((levels, kind) => {
      let reach = 0;
      for (let level = 0; level < LEVELS; level++) {
        const shape = levels[level];
        this.ranges[kind * LEVELS + level] = { start: corner, count: shape?.index!.count ?? 0 };
        if (!shape) continue;
        for (const name of names) {
          const from = shape.getAttribute(name), to = geometry.getAttribute(name);
          (to.array as Float32Array).set(from.array, vertex * from.itemSize);
        }
        for (let i = 0; i < shape.index!.count; i++) index[corner + i] = shape.index!.getX(i) + vertex;
        corner += shape.index!.count;
        vertex += shape.getAttribute('position').count;
        const extent = floraExtent(shape);
        reach = Math.max(reach, extent.radius + extent.sway);
      }
      this.reaches[kind] = reach;
    });
    geometry.setIndex(new THREE.BufferAttribute(index, 1));
    geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), Infinity);
    return geometry;
  }

  private picks!: Picks;
  /** (called by three before each draw: the list itself is made by choose and cast) */
  override onBeforeRender(renderer: THREE.WebGLRenderer) {
    this.table.send(renderer);
    this.plotSheet.send(renderer);
    this.picks.sheet.send(renderer);
  }
  override onBeforeShadow() {}
  override raycast() {}

  private use(picks: Picks) {
    this.picks = picks;
    this._multiDrawCounts = picks.counts;
    this._multiDrawStarts = picks.starts;
    this._multiDrawInstances = picks.instances;
    this._multiDrawCount = picks.draws;
    this.forest.uPicks.value = picks.sheet.texture;
  }

  /** The GPU forgot its textures: they go up whole, not by the rows changed since. */
  forget() {
    for (const sheet of [this.table, this.plotSheet, this.view.sheet, this.casting.sheet]) sheet.forget();
  }

  /** Plants standing here now (stats, tests). */
  get plants() {
    let n = 0;
    for (const grove of this.groves.values()) n += grove.count;
    return n;
  }

  /** Take over drawing a tile's batch. Its slots stay the caller's to change. */
  plant(mesh: THREE.InstancedMesh, kind: number, group: THREE.Object3D, owner: Owner) {
    let plot = this.plots.get(group);
    if (!plot) {
      const index = this.freePlots.pop();
      if (index === undefined) return false;
      this.plots.set(group, plot = {
        group, owner, index, groves: new Set(),
        x0: Infinity, z0: Infinity, x1: -Infinity, z1: -Infinity, low: Infinity, high: -Infinity, reach: 0,
      });
    }
    // the tile's own matrix: what asks where the batch is (the shadows, a fall) finds it there
    mesh.matrixWorld = group.matrixWorld;
    const grove: Grove = {
      mesh, plot, kind, first: 0, size: 0, count: 0, matrices: -1, chars: -1, breaks: -1,
      x0: 0, z0: 0, x1: 0, z1: 0, low: 0, high: 0, reach: 0,
    };
    plot.groves.add(grove);
    this.groves.set(mesh, grove);
    this.write(grove);
    return true;
  }

  /** A tile is gone, or one batch of it. */
  clearTile(group: THREE.Object3D) {
    const plot = this.plots.get(group);
    if (plot) for (const grove of plot.groves) this.uproot(grove);
  }
  pull(mesh: THREE.InstancedMesh) {
    const grove = this.groves.get(mesh);
    if (grove) this.uproot(grove);
  }
  private uproot(grove: Grove) {
    this.give(grove.first, grove.size);
    this.groves.delete(grove.mesh);
    const { plot } = grove;
    plot.groves.delete(grove);
    if (plot.groves.size) return;
    this.plots.delete(plot.group);
    this.freePlots.push(plot.index);
  }

  private take(size: number): number {
    const i = this.free.findIndex(span => span.size >= size);
    if (i >= 0) {
      const span = this.free[i], at = span.at;
      span.at += size;
      span.size -= size;
      if (!span.size) this.free.splice(i, 1);
      return at;
    }
    const old = this.table, held = old.data.length / STRIDE;
    const data = new Float32Array(Math.max(old.data.length * 2, Math.ceil((held + size) / ROW) * ROW * STRIDE));
    data.set(old.data);
    old.dispose();
    this.table = new Sheet(data, ROW * TEXELS);
    this.forest.uPlants.value = this.table.texture;
    this.give(held, data.length / STRIDE - held);
    return this.take(size);
  }

  private give(at: number, size: number) {
    if (!size) return;
    let i = 0;
    while (i < this.free.length && this.free[i].at < at) i++;
    this.free.splice(i, 0, { at, size });
    const next = this.free[i + 1], before = this.free[i - 1], span = this.free[i];
    if (next && span.at + span.size === next.at) { span.size += next.size; this.free.splice(i + 1, 1); }
    if (before && before.at + before.size === span.at) { before.size += span.size; this.free.splice(i, 1); }
  }

  /** Copy the batch into the table: new, or changed since (a tree fell, broke or burnt). */
  private write(grove: Grove) {
    const { mesh } = grove, { attributes } = mesh.geometry;
    const again = grove.matrices >= 0;
    if (mesh.count > grove.size) {
      this.give(grove.first, grove.size);
      grove.first = this.take(mesh.count);
      grove.size = mesh.count;
    }
    grove.count = mesh.count;
    grove.matrices = mesh.instanceMatrix.version;
    grove.chars = (attributes.iChar as THREE.BufferAttribute).version;
    grove.breaks = (attributes.iBreak as THREE.BufferAttribute).version;
    const m = mesh.instanceMatrix.array, colour = mesh.instanceColor?.array;
    const ground = attributes.iGround.array, bark = attributes.iBark.array, traits = attributes.iTraits.array;
    const chars = attributes.iChar.array, breaks = attributes.iBreak.array;
    const out = this.table.data, scale = grove.plot.group.matrixWorld.elements[0], tag = grove.plot.index * 8;
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity, low = Infinity, high = -Infinity, size = 0;
    for (let i = 0, o = grove.first * STRIDE; i < grove.count; i++, o += STRIDE) {
      const j = i * 16;
      for (let row = 0; row < 3; row++) for (let column = 0; column < 4; column++) out[o + row * 4 + column] = m[j + column * 4 + row];
      out[o + 12] = colour ? colour[i * 3] : 1; out[o + 13] = colour ? colour[i * 3 + 1] : 1; out[o + 14] = colour ? colour[i * 3 + 2] : 1;
      out[o + 15] = ground[i];
      out[o + 16] = bark[i * 3]; out[o + 17] = bark[i * 3 + 1]; out[o + 18] = bark[i * 3 + 2];
      out[o + 19] = breaks[i];
      out[o + 20] = traits[i * 4] + (chars[i] > 0 ? 4 : 0) + tag;
      out[o + 21] = traits[i * 4 + 1]; out[o + 22] = traits[i * 4 + 2]; out[o + 23] = traits[i * 4 + 3];
      const x = m[j + 12], z = m[j + 14];
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z);
      const y = ground[i] + m[j + 13];
      low = Math.min(low, y); high = Math.max(high, y);
      for (let k = j; k < j + 12; k += 4) size = Math.max(size, (m[k] * scale) ** 2 + m[k + 1] ** 2 + (m[k + 2] * scale) ** 2);
    }
    grove.x0 = x0; grove.x1 = x1; grove.z0 = z0; grove.z1 = z1; grove.low = low; grove.high = high;
    grove.reach = this.reaches[grove.kind] * Math.sqrt(size) + 0.5 + (again ? FALLEN_REACH : 0);
    const { plot } = grove;
    plot.x0 = Math.min(plot.x0, x0); plot.x1 = Math.max(plot.x1, x1); plot.z0 = Math.min(plot.z0, z0); plot.z1 = Math.max(plot.z1, z1);
    plot.low = Math.min(plot.low, low); plot.high = Math.max(plot.high, high); plot.reach = Math.max(plot.reach, grove.reach);
    this.table.change(grove.first * TEXELS, grove.count * TEXELS);
  }

  /** Where the tiles stand and how far each has faded in. */
  private placePlots() {
    const { data } = this.plotSheet;
    for (const { group, owner, index } of this.plots.values()) {
      const m = group.matrixWorld.elements, o = index * 4;
      const x = Math.fround(m[12]), z = Math.fround(m[14]), s = Math.fround(m[0]), fade = Math.fround(owner.fade);
      if (data[o] === x && data[o + 1] === z && data[o + 2] === s && data[o + 3] === fade) continue;
      data[o] = x; data[o + 1] = z; data[o + 2] = s; data[o + 3] = fade;
      this.plotSheet.change(index, 1);
    }
  }

  /** The plants this frame draws: in view, each at its level (both, on the way from one to the next). */
  choose(frustum: THREE.Frustum, fogFar: number) {
    this.placePlots();
    this.fill(this.view, frustum, fogFar, false);
    this.use(this.view);
  }

  /** The plants that may shade a shadow map; false for none. Lasts until `castDone`. */
  cast(frustum: THREE.Frustum) {
    this.placePlots();
    this.fill(this.casting, frustum, Infinity, true);
    this.use(this.casting);
    return this.casting.draws > 0;
  }
  castDone() { this.use(this.view); }

  /** Whether any of it may be seen from the eye: 0 none, 1 perhaps, 2 all inside the frustum (none given: it is). */
  private shows(cover: Cover, px: number, pz: number, s: number, relief: number, ex: number, ez: number, ey: number, reach: number, frustum: THREE.Frustum | null) {
    const r = cover.reach, a = cover.low * relief, b = cover.high * relief;
    const { min, max } = box;
    min.x = px + cover.x0 * s; max.x = px + cover.x1 * s; min.z = pz + cover.z0 * s; max.z = pz + cover.z1 * s;
    min.y = Math.min(a, b) - r; max.y = Math.max(a, b) + r;
    const dx = Math.max(min.x - ex, 0, ex - max.x), dy = Math.max(min.y - ey, 0, ey - max.y), dz = Math.max(min.z - ez, 0, ez - max.z);
    if (dx * dx + dy * dy + dz * dz > reach * reach) return 0;
    if (!frustum) return 2;
    min.x -= r; min.z -= r; max.x += r; max.z += r;
    return within(frustum, box);
  }

  private fill(picks: Picks, frustum: THREE.Frustum, fogFar: number, shadow: boolean) {
    const { bins, ranges, small } = this;
    for (const bin of bins) bin.count = 0;
    const { uViewer, uAloft, uToNormal, uToFar, uToDistant } = this.forest;
    const { x: ex, y: ez, z: above, w: sooner } = uViewer.value;
    const half = small ? above : above * 0.5, times = small ? sooner : 1, aloft = small ? 0 : uAloft.value;
    const normalFrom = uToNormal.value.x, normalTo = uToNormal.value.y;
    const farFrom = uToFar.value.x, farTo = uToFar.value.y, distantFrom = uToDistant.value.x, distantTo = uToDistant.value.y;
    const relief = this.relief.value, eyeY = this.eye.value.y;
    const reach = Math.min(fogFar + 80, this.fade ? this.fade.value.y + 1 : Infinity);
    const planes = frustum.planes;
    for (const plot of this.plots.values()) {
      if (!plot.group.visible) continue;
      const m = plot.group.matrixWorld.elements, px = m[12], pz = m[14], s = m[0];
      // most tiles are behind the camera or past the fog with all they have
      const whole = this.shows(plot, px, pz, s, relief, ex, ez, eyeY, reach, frustum);
      if (!whole) continue;
      for (const grove of plot.groves) {
        const r = grove.reach;
        const x0 = px + grove.x0 * s, x1 = px + grove.x1 * s, z0 = pz + grove.z0 * s, z1 = pz + grove.z1 * s;
        const inside = this.shows(grove, px, pz, s, relief, ex, ez, eyeY, reach, whole === 2 ? null : frustum);
        if (!inside) continue;
        // (roots written out, here and for each plant: Math.hypot is a slow call that makes garbage)
        const nearX = Math.max(x0 - ex, 0, ex - x1), nearZ = Math.max(z0 - ez, 0, ez - z1);
        const { mesh } = grove, { attributes } = mesh.geometry;
        if (mesh.instanceMatrix.version !== grove.matrices || mesh.count !== grove.count
          || (attributes.iChar as THREE.BufferAttribute).version !== grove.chars
          || (attributes.iBreak as THREE.BufferAttribute).version !== grove.breaks) this.write(grove);
        const first = grove.kind * LEVELS;
        // the whole batch at one plain level: taken as it stands
        const seen = Math.sqrt(nearX * nearX + nearZ * nearZ + half * half) * times + aloft;
        const lastX = Math.max(ex - x0, x1 - ex), lastZ = Math.max(ez - z0, z1 - ez);
        const last = Math.sqrt(lastX * lastX + lastZ * lastZ + half * half) * times + aloft;
        if (!shadow && seen >= distantTo) { bins[first + DISTANT].run(grove.first, grove.count); continue; }
        if (!shadow && seen >= farTo && last <= distantFrom) { bins[first + FAR].run(grove.first, grove.count); continue; }
        const { data } = this.table;
        for (let i = 0, o = grove.first * STRIDE; i < grove.count; i++, o += STRIDE) {
          const x = px + data[o + 3] * s, z = pz + data[o + 11] * s;
          if (inside < 2) {
            const y = data[o + 15] * relief + data[o + 7];
            let out = false;
            for (let p = 0; p < 6; p++) {
              const { normal: n, constant } = planes[p];
              if (n.x * x + n.y * y + n.z * z + constant < -r) { out = true; break; }
            }
            if (out) continue;
          }
          const away2 = (x - ex) * (x - ex) + (z - ez) * (z - ez);
          const truly = Math.sqrt(away2 + above * above) * sooner;
          const at = small ? truly : Math.sqrt(away2 + half * half) + aloft;
          const slot = grove.first + i;
          if (truly < normalTo && ranges[first].count) bins[first].add(slot);
          if (truly > normalFrom && at < farTo) bins[first + NORMAL].add(slot);
          if (at > farFrom && at < distantTo) bins[first + FAR].add(slot);
          if (at > distantFrom) bins[first + DISTANT].add(slot);
        }
      }
    }
    // near shapes first, so that they hide what stands behind them
    let total = 0;
    for (const bin of bins) total += bin.count;
    picks.fit(total);
    const list = picks.sheet.data;
    const bytes = this.geometry.index!.array.BYTES_PER_ELEMENT;
    let draws = 0, at = 0;
    for (let level = 0; level < LEVELS; level++) for (let i = level; i < bins.length; i += LEVELS) {
      const { count, slots } = bins[i];
      if (!count || !ranges[i].count) continue;
      list.set(count === slots.length ? slots : slots.subarray(0, count), LIST_WIDTH * 4 + at);
      list[draws * 4] = at;
      list[draws * 4 + 1] = level;
      picks.starts[draws] = ranges[i].start * bytes;
      picks.counts[draws] = ranges[i].count;
      picks.instances[draws++] = count;
      at += count;
    }
    picks.draws = draws;
    if (draws) picks.changed(at);
  }

  override dispose() {
    this.geometry.dispose();
    for (const sheet of [this.table, this.plotSheet, this.view.sheet, this.casting.sheet]) sheet.dispose();
    this.groves.clear();
    this.plots.clear();
    return super.dispose();
  }
}
