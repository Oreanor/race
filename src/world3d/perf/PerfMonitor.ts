// Renderer-agnostic profiler. It wraps the draw entry points of a WebGL2
// context, so MapLibre mode and three-world are measured the same way:
// draw calls and triangles are what actually reached the GPU, regardless of
// which library issued them.

/** Game frame intervals over the last stretch (the ring), milliseconds. */
export type FrameStats = { p50: number; p95: number; p99: number; count: number; over33: number };

/** How the frame is drawn, as the map reports it. */
export type SceneInfo = { renderScale: number; format: string | null; samples: number; passes: number; bloom: boolean };

export type PerfSnapshot = {
  /**
   * Worst CPU cost per stage in the sampling window, milliseconds. Each is its own maximum,
   * possibly of a different frame: they do not add up to a frame.
   */
  stages?: Record<string, number>;
  /** percentiles of the game's frame intervals (stats on only, hidden-tab pauses left out) */
  frames?: FrameStats | null;
  scene?: SceneInfo | null;
  /** frames drawn a second */
  fps: number;
  /** average interval between drawn frames, ms */
  frameMs: number;
  /** worst interval between drawn frames in the window, ms */
  worstMs: number;
  /** JS time spent in the app frame (update + render submit), ms; -1 if unknown */
  cpuMs: number;
  /** GPU time per frame from EXT_disjoint_timer_query_webgl2, ms; -1 if unavailable */
  gpuMs: number;
  drawCalls: number;
  triangles: number;
  instances: number;
};

const TRIANGLES = 0x0004;
const TRIANGLE_STRIP = 0x0005;
const TRIANGLE_FAN = 0x0006;

function trianglesFor(mode: number, count: number, instances: number) {
  if (mode === TRIANGLES) return Math.floor(count / 3) * instances;
  if (mode === TRIANGLE_STRIP || mode === TRIANGLE_FAN) return Math.max(0, count - 2) * instances;
  return 0;
}

type Counters = { calls: number; triangles: number; instances: number };

/** Nearest-rank percentiles of frame intervals; null when there are none. */
export function frameIntervalStats(intervals: ArrayLike<number>): FrameStats | null {
  const n = intervals.length;
  if (!n) return null;
  const sorted = Float64Array.from(intervals).sort();
  const at = (p: number) => sorted[Math.min(n - 1, Math.max(0, Math.ceil(p * n) - 1))];
  let over33 = 0;
  for (let i = 0; i < n; i++) if (sorted[i] > 1000 / 30) over33++;
  return { p50: at(0.5), p95: at(0.95), p99: at(0.99), count: n, over33 };
}

/** The last `capacity` intervals between game frames; a pause (hidden tab) breaks the chain. */
export class FrameRing {
  private readonly values: Float64Array;
  private next = 0;
  private filled = 0;
  private last = 0;

  constructor(capacity = 1800) { this.values = new Float64Array(capacity); }

  /**
   * A game frame began at `now` (ms); `hidden` when the page is not shown.
   * Returns the interval it closed, 0 for the first of a chain.
   */
  frame(now: number, hidden = false) {
    if (hidden) { this.last = 0; return 0; }
    const interval = this.last ? now - this.last : 0;
    if (this.last) {
      this.values[this.next] = interval;
      this.next = (this.next + 1) % this.values.length;
      this.filled = Math.min(this.values.length, this.filled + 1);
    }
    this.last = now;
    return interval;
  }

  /** The chain starts anew: the next frame gives no interval (the tab was hidden or paused). */
  pause() { this.last = 0; }

  get size() { return this.filled; }
  stats() { return frameIntervalStats(this.values.subarray(0, this.filled)); }
}

const INSTRUMENTED = new WeakMap<WebGL2RenderingContext, Counters>();

/** Idempotent: wraps a context once and returns its live counters. */
export function instrument(gl: WebGL2RenderingContext): Counters {
  const existing = INSTRUMENTED.get(gl);
  if (existing) return existing;
  const counters: Counters = { calls: 0, triangles: 0, instances: 0 };
  const g = gl as unknown as Record<string, (...args: number[]) => void>;
  const wrap = (name: string, count: (args: number[]) => [number, number, number]) => {
    const original = g[name];
    if (typeof original !== 'function') return;
    g[name] = function (this: unknown, ...args: number[]) {
      const [mode, n, instances] = count(args);
      counters.calls++;
      counters.instances += instances;
      counters.triangles += trianglesFor(mode, n, instances);
      return original.apply(gl, args);
    };
  };
  wrap('drawArrays', (a) => [a[0], a[2], 1]);
  wrap('drawElements', (a) => [a[0], a[1], 1]);
  wrap('drawRangeElements', (a) => [a[0], a[3], 1]);
  wrap('drawArraysInstanced', (a) => [a[0], a[2], a[3]]);
  wrap('drawElementsInstanced', (a) => [a[0], a[1], a[4]]);
  // a whole list in one call (three's batches, the forest): one draw for the main thread
  const multi = gl.getExtension('WEBGL_multi_draw') as unknown as Record<string, (...args: never[]) => void> | null;
  if (multi) {
    type List = Int32Array;
    const wrapList = (name: string, instanced: boolean) => {
      const original = multi[name] as unknown as (...args: unknown[]) => void;
      if (typeof original !== 'function') return;
      multi[name] = ((...args: unknown[]) => {
        const n = args[1] as List, instances = instanced ? args[6] as List : null, draws = args[instanced ? 8 : 6] as number;
        counters.calls++;
        for (let i = 0; i < draws; i++) {
          counters.instances += instances?.[i] ?? 1;
          counters.triangles += trianglesFor(args[0] as number, n[i], instances?.[i] ?? 1);
        }
        return original.apply(multi, args);
      }) as (...args: never[]) => void;
    };
    // (mode, counts, 0, type, offsets, 0, [instances, 0,] draws)
    wrapList('multiDrawElementsWEBGL', false);
    wrapList('multiDrawElementsInstancedWEBGL', true);
  }
  INSTRUMENTED.set(gl, counters);
  return counters;
}

/** nothing drawn for so long (ms): nobody is going to (the menu covers the map) */
const NOT_DRAWING_MS = 1000;

/**
 * Samples once per animation frame and publishes averages every `windowMs`.
 * Per-frame numbers are window totals divided by the frames drawn in it, so it does not
 * matter in which order rAF callbacks run.
 *
 * Not every animation frame is drawn: the game leaves some out while the graphics card is
 * behind (FramesAhead), and a paused one draws twenty a second. Counted by the page's own
 * frames the panel showed the screen's rate and spread the draw calls over frames without any.
 */
export class PerfMonitor {
  private counters: Counters;
  private raf = 0;
  private last = 0;
  private windowStart = 0;
  /** the page's own frames, and those the map drew (reportFrame) */
  private frames = 0;
  private worst = 0;
  private drawn = 0;
  private drawnWorst = 0;
  private drawnAt = -Infinity;
  private base: Counters = { calls: 0, triangles: 0, instances: 0 };
  private cpuTotal = 0;
  private cpuFrames = 0;
  private stages: Record<string, number> = {};
  private gpuTotal = 0;
  private gpuFrames = 0;
  /** game frame intervals: kept only while the monitor lives (the stats panel is open) */
  private readonly frameRing = new FrameRing();
  private scene: SceneInfo | null = null;
  private readonly onVisibility = () => this.frameRing.pause();
  private timer: { ext: { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number }; queries: WebGLQuery[]; active: WebGLQuery | null } | null = null;
  latest: PerfSnapshot = { fps: 0, frameMs: 0, worstMs: 0, cpuMs: -1, gpuMs: -1, drawCalls: 0, triangles: 0, instances: 0 };

  private gl: WebGL2RenderingContext;
  private onSample?: (s: PerfSnapshot) => void;
  private windowMs: number;

  constructor(gl: WebGL2RenderingContext, onSample?: (s: PerfSnapshot) => void, windowMs = 500) {
    this.gl = gl;
    this.onSample = onSample;
    this.windowMs = windowMs;
    this.counters = instrument(gl);
    const ext = gl.getExtension('EXT_disjoint_timer_query_webgl2') as { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number } | null;
    if (ext) this.timer = { ext, queries: [], active: null };
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', this.onVisibility);
    this.raf = requestAnimationFrame(this.tick);
  }

  /** The game drew a frame (call at its start): it is counted, and its interval goes into the percentiles. */
  reportFrame(now = performance.now()) {
    this.drawn++;
    this.drawnAt = now;
    this.drawnWorst = Math.max(this.drawnWorst, this.frameRing.frame(now, typeof document !== 'undefined' && document.hidden));
  }

  /** How the frame was drawn: its scale, format, samples and post passes. */
  reportScene(scene: SceneInfo) {
    this.scene = scene;
  }

  /** Optional: the app reports its own JS frame cost. */
  reportCpu(ms: number) {
    this.cpuTotal += ms;
    this.cpuFrames++;
  }

  reportStages(stages: Record<string, number>) {
    for (const [name, ms] of Object.entries(stages)) this.stages[name] = Math.max(this.stages[name] ?? 0, ms);
  }

  /** Optional GPU timing around the app's own render call (three-world). */
  beginGpu() {
    const t = this.timer;
    if (!t || t.active) return;
    const query = this.gl.createQuery();
    if (!query) return;
    this.gl.beginQuery(t.ext.TIME_ELAPSED_EXT, query);
    t.active = query;
  }

  endGpu() {
    const t = this.timer;
    if (!t?.active) return;
    this.gl.endQuery(t.ext.TIME_ELAPSED_EXT);
    t.queries.push(t.active);
    t.active = null;
  }

  private pollGpu() {
    const t = this.timer;
    if (!t) return;
    const gl = this.gl;
    const disjoint = gl.getParameter(t.ext.GPU_DISJOINT_EXT);
    while (t.queries.length) {
      const query = t.queries[0];
      if (!gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) break;
      t.queries.shift();
      const ns = gl.getQueryParameter(query, gl.QUERY_RESULT) as number;
      gl.deleteQuery(query);
      if (!disjoint) {
        this.gpuTotal += ns / 1e6;
        this.gpuFrames++;
      }
    }
    if (t.queries.length > 8) for (const q of t.queries.splice(0)) gl.deleteQuery(q);
  }

  resumeAfterBenchmark() {
    this.frameRing.pause();
    this.last = this.frames = this.worst = this.drawn = this.drawnWorst = 0;
    this.cpuTotal = this.cpuFrames = this.gpuTotal = this.gpuFrames = 0;
    this.stages = {};
    this.base = { ...this.counters };
  }

  private tick = (now: number) => {
    this.raf = requestAnimationFrame(this.tick);
    if (this.last) {
      const delta = now - this.last;
      this.worst = Math.max(this.worst, delta);
      this.frames++;
    } else {
      this.windowStart = now;
      this.drawn = this.drawnWorst = 0;
    }
    this.last = now;
    this.pollGpu();
    const span = now - this.windowStart;
    if (span < this.windowMs || !this.frames) return;
    const drawing = now - this.drawnAt < NOT_DRAWING_MS;
    if (drawing && !this.drawn) return; // none yet in this window: a frame that hangs is waited for
    const c = this.counters;
    const frames = drawing ? this.drawn : this.frames;
    this.latest = {
      stages: this.stages,
      frames: this.frameRing.stats(),
      scene: this.scene ? { ...this.scene } : null,
      fps: Math.round(frames * 1000 / span),
      frameMs: span / frames,
      worstMs: drawing ? this.drawnWorst : this.worst,
      cpuMs: this.cpuFrames ? this.cpuTotal / this.cpuFrames : -1,
      gpuMs: this.gpuFrames ? this.gpuTotal / this.gpuFrames : -1,
      drawCalls: Math.round((c.calls - this.base.calls) / frames),
      triangles: Math.round((c.triangles - this.base.triangles) / frames),
      instances: Math.round((c.instances - this.base.instances) / frames),
    };
    this.base = { ...c };
    this.stages = {};
    this.frames = this.drawn = 0;
    this.worst = this.drawnWorst = 0;
    this.cpuTotal = this.cpuFrames = 0;
    this.gpuTotal = this.gpuFrames = 0;
    this.windowStart = now;
    this.onSample?.(this.latest);
  };

  dispose() {
    cancelAnimationFrame(this.raf);
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', this.onVisibility);
    if (this.timer) for (const q of this.timer.queries) this.gl.deleteQuery(q);
  }
}

export type BenchResult = { frames: number; avgMs: number; p95Ms: number; potentialFps: number };

/**
 * Uncapped cost of one frame: render synchronously and wait for the GPU
 * (readPixels forces completion), so vsync does not hide the difference.
 * Same procedure for both renderers.
 */
export function benchmark(gl: WebGL2RenderingContext, renderOnce: () => void, frames = 90): BenchResult {
  const pixel = new Uint8Array(4);
  const times: number[] = [];
  // benchmark draws must not leak into the live per-frame averages
  const counters = instrument(gl);
  const before = { ...counters };
  for (let i = 0; i < frames + 5; i++) {
    const start = performance.now();
    renderOnce();
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
    const ms = performance.now() - start;
    if (i >= 5) times.push(ms);
  }
  Object.assign(counters, before);
  times.sort((a, b) => a - b);
  const avg = times.reduce((a, b) => a + b, 0) / times.length;
  const p95 = times[Math.min(times.length - 1, Math.floor(times.length * 0.95))];
  return { frames, avgMs: avg, p95Ms: p95, potentialFps: 1000 / avg };
}
