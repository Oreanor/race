'use client';
import { useEffect, useState } from 'react';
import StickerAlbum from '@/components/album/StickerAlbum';
import { cars, compareCards } from '@/config/vehicle.config';

// The garage's sticker album by itself, over a plain backdrop, without the game.
//   ?owned=all | none | 15,26,21 (these ids) · &some=12 every other card, twelve of them (the default: 8)
//   &open=0..5            leaves already turned (0: shut on the cover, 1–4 the spreads, 5 the back)
export default function AlbumCheck() {
  const [query, setQuery] = useState<URLSearchParams>();
  const [shown, setShown] = useState(true);
  useEffect(() => setQuery(new URLSearchParams(window.location.search)), []);
  if (!query) return null;
  const ask = query.get('owned');
  const sorted = [...cars].sort(compareCards).map(car => car.id);
  const owned = ask === 'all' ? sorted : ask === 'none' ? [] : ask ? ask.split(',')
    : sorted.filter((_, i) => i % 2 === 0).concat(sorted.filter((_, i) => i % 2)).slice(0, Number(query.get('some') ?? 8));
  return (
    <main style={{ position: 'relative', height: '100dvh', minHeight: 0, background: '#5d6f66' }}>
      {shown
        ? <StickerAlbum owned={owned} open={Number(query.get('open') ?? 0)} onClose={() => setShown(false)} />
        : <button type="button" style={{ margin: 40, padding: 12 }} onClick={() => setShown(true)}>Open the album</button>}
    </main>
  );
}
