'use client';
import { useEffect, useState, type Ref } from 'react';
import { nextLoadingPicture } from '@/config/loadingPictures';
import { BrandWheel } from './BrandWheel';

const SEEN_KEY = 'cityRider.loadingPictures';
let seen: string[] = [];

/**
 * A still over the whole screen while something loads, a different one (at random) each
 * time, with its caption at the bottom. `out` fades it away; `still` leaves the picture alone,
 * as the menu's background.
 */
export function LoadingScreen({ text, out = false, still = false, travel = false, retry, barRef }: { text: string; still?: boolean; retry?: { label: string; run: () => void }; out?: boolean; travel?: boolean; barRef?: Ref<HTMLDivElement> }) {
  // picked after mount: the server render and the first client render must agree
  const [picture, setPicture] = useState<ReturnType<typeof nextLoadingPicture> | null>(null);
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (!seen.length) {
      try { seen = sessionStorage.getItem(SEEN_KEY)?.split('\n') ?? []; } catch { /* private mode */ }
    }
    setPicture(nextLoadingPicture(seen));
  }, []);

  function showPicture() {
    if (!picture) return;
    // A load can be superseded before its image arrives. Count only completed images.
    seen = picture.seen;
    try { sessionStorage.setItem(SEEN_KEY, seen.join('\n')); } catch { /* keep the in-memory list */ }
    setShown(true);
  }
  return (
    <div className={`loading-screen${out ? ' is-out' : ''}${still ? ' is-still' : ''}${travel ? ' is-travel' : ''}`} aria-live="polite">
      {picture != null && (
        <img className={`loading-screen-img${shown ? ' is-shown' : ''}`} src={picture.src} alt=""
          fetchPriority="high" draggable={false} onLoad={showPicture} />
      )}
      {travel && <div className="brand loading-screen-brand"><BrandWheel /> omni rider</div>}
      <div className="loading-screen-caption">
        <span>{text}</span>
        {retry && <button type="button" className="ui-btn" style={{ pointerEvents: 'auto' }}
          onClick={retry.run}>{retry.label}</button>}
        <div ref={barRef} className="loading-screen-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={0} aria-label={text}>
          <i />
        </div>
      </div>
    </div>
  );
}
