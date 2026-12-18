'use client';
import { useEffect, useState } from 'react';
import { cars } from '@/config/vehicle.config';
import { Card } from './StickerAlbum';
import { closeStudio, sticker } from './stickerShots';

/** the dialog's room for the cards (.ui-dialog less its padding; .is-wide for two and more) */
const ONE = 340;
const ROW = 420;
const GAP = 10;
/** the width the menu's card is laid out at (StickerAlbum.module.css .card) */
const CARD_WIDTH = 560;

/**
 * A vehicle that came into the garage just now, after a mission or a theft: its album card,
 * as the menu draws it, painted, posed and set up the way the garage keeps it.
 */
export default function NewCarCards({ ids }: { ids: readonly string[] }) {
  const shown = ids.map(id => cars.find(car => car.id === id)).filter(car => car != null);
  const [photos, setPhotos] = useState<Record<string, string>>({});
  const key = shown.map(car => car.id).join(',');
  useEffect(() => {
    let live = true;
    (async () => {
      for (const car of shown) {
        try {
          const url = await sticker(car);
          if (live) setPhotos(p => ({ ...p, [car.id]: url }));
        } catch (error) {
          console.warn('No picture for the card of', car.id, error);
        }
      }
      closeStudio();
    })();
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  if (!shown.length) return null;
  const width = shown.length === 1 ? ONE : (ROW - GAP) / 2;
  return (
    <div style={{ display: 'grid', gridTemplateColumns: `repeat(${Math.min(2, shown.length)}, ${width}px)`, gap: GAP, justifyContent: 'center',
      ['--cw' as string]: `${width}px`, ['--z' as string]: String(width / CARD_WIDTH) }}>
      {shown.map(car => <Card key={car.id} car={car} have photo={photos[car.id]} />)}
    </div>
  );
}
