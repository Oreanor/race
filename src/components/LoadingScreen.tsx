'use client';
import { useEffect, useState } from 'react';
import { asset } from '@/config/basePath';

/** public/loading/<n>.webp: the boy and his comic, before the story and before the city */
const PICTURES = 6;

/**
 * A still over the whole screen while something loads, a different one (at random) each
 * time, with its caption at the bottom. `out` fades it away.
 */
export function LoadingScreen({ text, out = false }: { text: string; out?: boolean }) {
  // picked after mount: the server render and the first client render must agree
  const [picture, setPicture] = useState<number | null>(null);
  const [shown, setShown] = useState(false);
  useEffect(() => setPicture(Math.floor(Math.random() * PICTURES)), []);
  return (
    <div className={`loading-screen${out ? ' is-out' : ''}`} aria-live="polite">
      {picture != null && (
        <img className={`loading-screen-img${shown ? ' is-shown' : ''}`} src={asset(`/loading/${picture}.webp`)} alt=""
          draggable={false} onLoad={() => setShown(true)} />
      )}
      <div className="loading-screen-caption">
        <span>{text}</span>
      </div>
    </div>
  );
}
