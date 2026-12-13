'use client';
import { Fragment, useEffect, useState } from 'react';
import type { BenchResult, PerfSnapshot } from '@/world3d/perf/PerfMonitor';

const fmt = (n: number, digits = 1) => (n < 0 ? '—' : n.toFixed(digits));
const big = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(2)} M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)} k` : String(n));

/**
 * The figures come through `subscribe` (twice a second) and are kept here: held by the game's
 * own component they re-rendered the whole interface each time, a freeze the panel then measured.
 */
export default function PerfOverlay({ mode, subscribe, bench, extra, onBench }: {
  mode: string;
  subscribe: (fn: ((perf: PerfSnapshot | null) => void) | null) => void;
  bench: BenchResult | null;
  extra?: [string, string][];
  onBench?: () => void;
}) {
  const [perf, setPerf] = useState<PerfSnapshot | null>(null);
  useEffect(() => {
    subscribe(setPerf);
    return () => subscribe(null);
  }, [subscribe]);
  return (
    <aside className="perf-overlay" aria-label="Производительность">
      <div className="perf-title">{mode}</div>
      <dl>
        <dt>FPS</dt><dd>{perf ? perf.fps : '—'}</dd>
        <dt>Кадр, мс</dt><dd>{perf ? `${fmt(perf.frameMs)} (макс ${fmt(perf.worstMs, 0)})` : '—'}</dd>
        <dt>CPU, мс</dt><dd>{perf ? fmt(perf.cpuMs, 2) : '—'}</dd>
        <dt>GPU, мс</dt><dd>{perf ? fmt(perf.gpuMs, 2) : '—'}</dd>
        {perf?.frames && (<>
          <dt>Кадр p50 / p95 / p99</dt><dd>{fmt(perf.frames.p50)} / {fmt(perf.frames.p95)} / {fmt(perf.frames.p99)}</dd>
          <dt>Дольше 33,3 мс</dt><dd>{perf.frames.over33} из {perf.frames.count}</dd>
        </>)}
        {perf?.scene && (<>
          <dt>Масштаб</dt><dd>{perf.scene.renderScale.toFixed(2)}</dd>
          <dt>Формат · samples</dt><dd>{perf.scene.format ?? '—'} · {perf.scene.samples}</dd>
          <dt>Проходы после сцены</dt><dd>{perf.scene.passes}{perf.scene.bloom ? ' (bloom)' : ''}</dd>
        </>)}
        <dt>Draw calls</dt><dd>{perf ? perf.drawCalls : '—'}</dd>
        <dt>Треугольники</dt><dd>{perf ? big(perf.triangles) : '—'}</dd>
        <dt>Инстансы</dt><dd>{perf ? big(perf.instances) : '—'}</dd>
        {perf?.stages && (<>
          <dt className="perf-note">CPU по этапам: максимумы за окно, не суммировать</dt>
          {Object.entries(perf.stages).map(([name, ms]) => (
            <Fragment key={name}><dt>{name}, макс мс</dt><dd>{fmt(ms, 2)}</dd></Fragment>
          ))}
        </>)}
        {extra?.map(([k, v]) => (<Fragment key={k}><dt>{k}</dt><dd>{v}</dd></Fragment>))}
        {bench && (<>
          <dt>Бенчмарк</dt><dd>{fmt(bench.avgMs, 2)} мс · p95 {fmt(bench.p95Ms, 2)}</dd>
          <dt>Без vsync</dt><dd>≈ {Math.round(bench.potentialFps)} FPS</dd>
        </>)}
      </dl>
      {onBench && <button type="button" className="perf-bench" onClick={onBench}>Бенчмарк (B)</button>}
    </aside>
  );
}
