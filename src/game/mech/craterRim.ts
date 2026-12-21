export type DeckSample = (east: number, north: number) => number | null;

// Clip to the first gap, even if a second bridge is at the same elevation.
// Both the rendered fan and authoritative rail obstruction use this sampling.
export function clipCraterSpoke(e: number, n: number, height: DeckSample) {
  let y=0, t=0;
  const steps=Math.ceil(Math.hypot(e,n)/0.5);
  for (let step=1; step<=steps; step++) {
    let end=step/steps;
    const sample=height(e*end,n*end);
    if (sample!=null) { y=sample; t=end; continue; }
    for (let j=0; j<5; j++) {
      const mid=(t+end)/2, h=height(e*mid,n*mid);
      if (h==null) end=mid;
      else { y=h; t=mid; }
    }
    break;
  }
  return { t, y };
}

export function deckRise(ground: number, h: number | null, e: number, n: number) {
  return h==null || Math.abs(h-ground)>0.4+0.25*Math.hypot(e,n) ? null : h-ground;
}
