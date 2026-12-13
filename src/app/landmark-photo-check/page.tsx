'use client';
import { useEffect, useRef } from 'react';
import { ThreeMap } from '@/world3d/map/ThreeMap';
import { landmarksLayer } from '@/rendering/LandmarksLayer';
import { LANDMARKS } from '@/world3d/landmarks/registry';
import { mapConfig } from '@/config/vehicle.config';

export default function Photo() {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const p = new URLSearchParams(location.search);
    const landmark = LANDMARKS.find((item) => item.id === p.get('id'))!;
    const zoom = Number(p.get('zoom') ?? 17), pitch = Number(p.get('pitch') ?? 60), bearing = Number(p.get('bearing') ?? 135);
    const target = Number(p.get('elevation') ?? 25);
    const east = Number(p.get('east') ?? 0), north = Number(p.get('north') ?? 0);
    const center: [number, number] = [
      landmark.anchor[0] + east / (111_194.9 * Math.cos(landmark.anchor[1] * Math.PI / 180)),
      landmark.anchor[1] + north / 111_194.9,
    ];
    const map = new ThreeMap({ container: host.current!, center, zoom, pitch, bearing, dem: mapConfig.dem.tiles[0], region: landmark.country });
    const layer = landmarksLayer();
    map.addLayer(layer);
    let tiles = 0;
    map.on('tile', () => { tiles++; });
    let ground: number | null = null;
    const step = () => {
      const current = map.groundAt(landmark.anchor, null);
      if (current !== ground) {
        ground = current;
        map.jumpTo({ elevation: target + (ground ?? 0) });
      }
      map.triggerRepaint();
    };
    (window as unknown as { photoState: unknown }).photoState = () => {
      const root = layer.scene.getObjectByName(landmark.id);
      return { ground, tiles, loaded: root?.children.some((child) => child.visible), meshes: root?.children.length, screen: map.project(landmark.anchor) };
    };
    // as the game does (GameEngine: settings.terrain): drawn with relief, or the ground sits at 0 under a model set on groundAt
    map.setRelief(true);
    map.setTimeMode('day');
    map.jumpTo({ elevation: target });
    const timer = setInterval(step, 300);
    return () => { clearInterval(timer); map.remove(); };
  }, []);
  return <div ref={host} style={{ position: 'fixed', inset: 0 }} />;
}
