'use client';
import { useEffect, useState, type Ref } from 'react';
import { asset } from '@/config/basePath';
import { BrandWheel } from './BrandWheel';

/** public/loading/<n>.webp: the boy and his comic, before the story and before the city */
const PICTURES = 6;

/**
 * A still over the whole screen while something loads, a different one (at random) each
 * time, with its caption at the bottom. `out` fades it away.
 */
export function LoadingScreen({ text, out = false, travel = false, barRef }: { text: string; out?: boolean; travel?: boolean; barRef?: Ref<HTMLDivElement> }) {
  // picked after mount: the server render and the first client render must agree
  const [picture, setPicture] = useState<number | null>(null);
  const [shown, setShown] = useState(false);
  useEffect(() => setPicture(Math.floor(Math.random() * PICTURES)), []);
  return (
    <div className={`loading-screen${out ? ' is-out' : ''}${travel ? ' is-travel' : ''}`} aria-live="polite">
      {picture != null && (
        <img className={`loading-screen-img${shown ? ' is-shown' : ''}`} src={asset(`/loading/${picture}.webp`)} alt=""
          draggable={false} onLoad={() => setShown(true)} />
      )}
      {travel && <div className="brand loading-screen-brand"><BrandWheel /> omni rider</div>}
      <div className="loading-screen-caption">
        <span>{text}</span>
        <div ref={barRef} className="loading-screen-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={0} aria-label={text}>
          <i />
        </div>
      </div>
    </div>
  );
}
