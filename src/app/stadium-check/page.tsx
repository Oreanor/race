'use client';

// A stand for the stadiums' stands (world3d/tiles/stadium.ts): the game's own map round a real one, without the game.
// Drag to turn, the wheel to come closer.
//
//   ?at=lng,lat           the place (one of SPOTS without it)
//   &zoom=17 &pitch=55 &bearing=30 &up=10   the view; up: how high over the ground it looks, m
//   &time=day|morning|evening|night
//
// window.__stadiumCheck: { map, view(options) }

import { useEffect, useRef } from 'react';
import { ThreeMap } from '@/world3d/map/ThreeMap';
import type { TimeMode } from '@/world3d/map/lighting';
import { mapConfig } from '@/config/vehicle.config';
import { stationsFromFeatures, type Station } from '@/game/poi';
import { roadStart } from '@/game/roadStart';
import { fuelStationsLayer } from '@/rendering/FuelStationsLayer';

const SPOTS: [string, number, number][] = [
  ['Лужники', 37.5537, 55.7158], ['Локомотив', 37.7414, 55.8036], ['Спартак', 37.4404, 55.8178], ['Лужники, малый', 37.551, 55.7196],
  ['Камп Ноу', 2.1228, 41.3809], ['Алваладе', -9.1607, 38.7612], ['Драгау', -8.5838, 41.1617], ['Коимбра', -8.4075, 40.2036],
  ['Уэмбли', -0.2795, 51.556], ['Янки-стэдиум', -73.9262, 40.8296],
];
type View = { zoom?: number; pitch?: number; bearing?: number; up?: number; center?: [number, number] };
declare global { interface Window { __stadiumCheck?: { map: ThreeMap; view: (view: View) => void; fuel: () => Station[] } } }

export default function StadiumCheck() {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const p = new URLSearchParams(location.search);
    const [lng, lat] = p.get('at')?.split(',').map(Number) ?? SPOTS[1].slice(1) as number[];
    const at = { center: [lng, lat] as [number, number], zoom: Number(p.get('zoom') ?? 17), pitch: Number(p.get('pitch') ?? 55), bearing: Number(p.get('bearing') ?? 30), up: Number(p.get('up') ?? 10) };
    const container = host.current!;
    const map = new ThreeMap({ container, center: at.center, zoom: at.zoom, pitch: at.pitch, bearing: at.bearing, dem: mapConfig.dem.tiles[0], region: '' });
    map.setRelief(true);
    map.setTimeMode((p.get('time') ?? 'day') as TimeMode);
    const view = (next: View = {}) => {
      Object.assign(at, next);
      map.jumpTo({ center: at.center, zoom: at.zoom, pitch: at.pitch, bearing: at.bearing, elevation: at.up + (map.groundAt(at.center, null) ?? 0) });
    };
    const timer = setInterval(() => { view(); map.triggerRepaint(); }, 100);
    const turn = (e: PointerEvent) => {
      if (!(e.buttons & 1)) return;
      view({ bearing: at.bearing + e.movementX * 0.3, pitch: Math.max(0, Math.min(85, at.pitch - e.movementY * 0.2)) });
    };
    const closer = (e: WheelEvent) => view({ zoom: Math.max(14, Math.min(21, at.zoom - e.deltaY * 0.002)) });
    container.addEventListener('pointermove', turn);
    container.addEventListener('wheel', closer, { passive: true });
    let layer: ReturnType<typeof fuelStationsLayer> | undefined;
    const fuel = () => {
      if (!layer) { layer = fuelStationsLayer(); map.addLayer(layer); }
      const stations = stationsFromFeatures(map.features('poi', at.center)).filter(s =>
        Math.abs(s.position[0]-at.center[0])<.009 && Math.abs(s.position[1]-at.center[1])<.007);
      for (const s of stations) {
        const road = roadStart(map,s.position,pos=>!!map.houseAt(pos,0),60);
        if (road) { s.forecourt = s.position; s.position = road.position; s.roadHeading = road.heading; s.serviceRoad = road.serviceRoad; }
      }
      layer.setStations(stations,true);
      return stations;
    };
    window.__stadiumCheck = { map, view, fuel };
    return () => {
      clearInterval(timer);
      container.removeEventListener('pointermove', turn);
      container.removeEventListener('wheel', closer);
      delete window.__stadiumCheck;
      map.remove();
    };
  }, []);
  return <>
    <div ref={host} style={{ position: 'fixed', inset: 0 }} />
    <nav style={{ position: 'fixed', left: 12, top: 12, display: 'flex', flexWrap: 'wrap', gap: 8, font: '13px sans-serif' }}>
      {SPOTS.map(([name, lng, lat]) => <a key={name} href={`?at=${lng},${lat}`} style={{ background: 'rgba(255, 255, 255, 0.8)', color: 'rgb(34, 51, 68)', padding: '3px 8px', borderRadius: 6 }}>{name}</a>)}
    </nav>
  </>;
}
