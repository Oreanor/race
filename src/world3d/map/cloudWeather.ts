import { asset } from '../../config/basePath.ts';
import { reportedCover, ruledCover, type CloudCover, type WeatherReport } from '../cloudCover.ts';

// The cloud cover over the player: the place's real weather from /api/weather, and the climate's
// rules until it is known or when there is none (offline, the desktop build).

const FRESH_MS = 30 * 60000;
const RETRY_MS = 2 * 60000;
const KEEP = 60;

async function fetchReport(lat: number, lng: number): Promise<WeatherReport | null> {
  const response = await fetch(asset(`/api/weather?lat=${lat}&lng=${lng}`), { signal: AbortSignal.timeout(10000) });
  return response.ok ? await response.json() as WeatherReport | null : null;
}

export class CloudWeather {
  private cells = new Map<string, { cover: CloudCover | null; until: number }>();
  private disposed = false;
  private load: typeof fetchReport;
  /** `?clouds=0…1`: this much of both, whatever the weather */
  fixed: number | null = null;

  constructor(load: typeof fetchReport = fetchReport) { this.load = load; }

  /** Cheap to ask each frame. */
  at(lat: number, lng: number, now = Date.now()): CloudCover {
    if (this.fixed != null) return { low: this.fixed, high: this.fixed };
    const cellLat = Math.round(lat * 2) / 2, cellLng = Math.round(lng * 2) / 2;
    const key = `${cellLat},${cellLng}`;
    let cell = this.cells.get(key);
    if (!cell || cell.until < now) {
      cell = { cover: cell?.cover ?? null, until: now + RETRY_MS };
      this.cells.delete(key);
      this.cells.set(key, cell);
      for (const old of this.cells.keys()) { if (this.cells.size <= KEEP) break; this.cells.delete(old); }
      void this.ask(cell, cellLat, cellLng, now);
    }
    return cell.cover ?? ruledCover(lat, lng, new Date(now));
  }

  private async ask(cell: { cover: CloudCover | null; until: number }, lat: number, lng: number, now: number) {
    try {
      const report = await this.load(lat, lng);
      if (this.disposed || !report) return;
      cell.cover = reportedCover(report);
      cell.until = now + FRESH_MS;
    } catch { /* offline: the rules hold, asked again in two minutes */ }
  }

  dispose() { this.disposed = true; this.cells.clear(); }
}
