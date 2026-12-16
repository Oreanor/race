'use client';
import { Fragment, useEffect, useState } from 'react';
import type { BenchResult, PerfSnapshot } from '@/world3d/perf/PerfMonitor';
import { formatNumber, t, type MessageKey } from '@/i18n';
import { useLang } from '@/i18n/react';

const fmt = (n: number, digits = 1) => (n < 0 ? '—' : n.toFixed(digits));
const big = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(2)} M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)} k` : String(n));

function stageName(key: string) {
  return t(key as MessageKey);
}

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
  useLang();
  const [perf, setPerf] = useState<PerfSnapshot | null>(null);
  useEffect(() => {
    subscribe(setPerf);
    return () => subscribe(null);
  }, [subscribe]);
  return (
    <aside className="perf-overlay" aria-label={t('perf.title')}>
      <div className="perf-title">{mode}</div>
      <dl>
        <dt>FPS</dt><dd>{perf ? perf.fps : '—'}</dd>
        <dt>{t('perf.frameMs')}</dt><dd>{perf ? t('perf.frameMsVal', { avg: fmt(perf.frameMs), max: fmt(perf.worstMs, 0) }) : '—'}</dd>
        <dt>{t('perf.cpu')}</dt><dd>{perf ? fmt(perf.cpuMs, 2) : '—'}</dd>
        <dt>{t('perf.gpu')}</dt><dd>{perf ? fmt(perf.gpuMs, 2) : '—'}</dd>
        {perf?.frames && (<>
          <dt>{t('perf.framePct')}</dt><dd>{fmt(perf.frames.p50)} / {fmt(perf.frames.p95)} / {fmt(perf.frames.p99)}</dd>
          <dt>{t('perf.over33')}</dt><dd>{t('perf.over33Val', { n: formatNumber(perf.frames.over33), total: formatNumber(perf.frames.count) })}</dd>
        </>)}
        {perf?.scene && (<>
          <dt>{t('perf.scale')}</dt><dd>{perf.scene.renderScale.toFixed(2)}</dd>
          <dt>{t('perf.format')}</dt><dd>{perf.scene.format ?? '—'} · {perf.scene.samples}</dd>
          <dt>{t('perf.passes')}</dt><dd>{perf.scene.passes}{perf.scene.bloom ? t('perf.bloom') : ''}</dd>
        </>)}
        <dt>{t('perf.drawCalls')}</dt><dd>{perf ? perf.drawCalls : '—'}</dd>
        <dt>{t('perf.triangles')}</dt><dd>{perf ? big(perf.triangles) : '—'}</dd>
        <dt>{t('perf.instances')}</dt><dd>{perf ? big(perf.instances) : '—'}</dd>
        {perf?.stages && (<>
          <dt className="perf-note">{t('perf.stagesNote')}</dt>
          {Object.entries(perf.stages).map(([name, ms]) => (
            <Fragment key={name}><dt>{stageName(name)}, {t('perf.maxMs')}</dt><dd>{fmt(ms, 2)}</dd></Fragment>
          ))}
        </>)}
        {extra?.map(([k, v]) => (<Fragment key={k}><dt>{k}</dt><dd>{v}</dd></Fragment>))}
        {bench && (<>
          <dt>{t('perf.bench')}</dt><dd>{t('perf.benchVal', { avg: fmt(bench.avgMs, 2), p95: fmt(bench.p95Ms, 2) })}</dd>
          <dt>{t('perf.novsync')}</dt><dd>{t('perf.novsyncVal', { fps: Math.round(bench.potentialFps) })}</dd>
        </>)}
      </dl>
      {onBench && <button type="button" className="perf-bench" onClick={onBench}>{t('perf.benchBtn')}</button>}
    </aside>
  );
}
