// The clouds over a place now, from Open-Meteo (weather data by Open-Meteo.com, CC BY 4.0). The sky
// shows as many (world3d/map/cloudWeather.ts). One answer for a whole half-degree cell, kept half an
// hour: every player in a city sees the same sky, and the service is asked little.

import type { WeatherReport } from '@/world3d/cloudCover';

const KEEP_MS = 30 * 60000;
/** with no answer: not asked again for this long */
const RETRY_MS = 2 * 60000;
const CACHE_MAX = 2000;
const cache = new Map<string, { until: number; report: Promise<WeatherReport | null> }>();

async function ask(lat: number, lng: number): Promise<WeatherReport | null> {
  const url = new URL('https://api.open-meteo.com/v1/forecast');
  url.searchParams.set('latitude', String(lat));
  url.searchParams.set('longitude', String(lng));
  url.searchParams.set('current', 'cloud_cover_low,cloud_cover_mid,cloud_cover_high');
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(8000), cache: 'no-store' });
    if (!response.ok) return null;
    const { current } = await response.json() as { current?: Record<string, unknown> };
    const [low, mid, high] = [current?.cloud_cover_low, current?.cloud_cover_mid, current?.cloud_cover_high].map(v => typeof v === 'number' ? v : NaN);
    return Number.isFinite(low + mid + high) ? { low, mid, high } : null;
  } catch {
    return null;
  }
}

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const lat = Number(params.get('lat') ?? NaN), lng = Number(params.get('lng') ?? NaN);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return Response.json(null);
  const cell = [Math.round(lat * 2) / 2, Math.round(lng * 2) / 2] as const;
  const key = cell.join();
  const now = Date.now();
  let held = cache.get(key);
  if (!held || held.until < now) {
    cache.delete(key);
    if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!);
    const entry = { until: now + KEEP_MS, report: ask(...cell) };
    void entry.report.then(report => { if (!report) entry.until = Date.now() + RETRY_MS; });
    cache.set(key, held = entry);
  }
  return Response.json(await held.report);
}
