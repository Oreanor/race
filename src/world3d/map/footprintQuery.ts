import type { RoofProfile } from '@/game/buildings/RoofGenerator';
import type { FootprintData } from '../tiles/buildTile.ts';
import { DECK_RECESS, ROOF_STRIDE } from '../tiles/buildTile.ts';
import { roofSkin } from '../buildings/skins.ts';
import { latFromMercator, lngFromMercator } from '../mercator.ts';

/**
 * Point-in-footprint straight in the tile's own frame (x east, z = corner.y − mercator y,
 * the frame the footprints are stored in), every ring at once (even-odd: outer ring less
 * its holes). The hot roof queries ask this many times a frame; converting every ring
 * of every nearby house to lng/lat first cost atan/exp per point and a pile of arrays.
 */
export function insideFootprint(f: Pick<FootprintData, 'coords' | 'ringStart' | 'buildingStart'>, b: number, x: number, z: number) {
  let inside = false;
  for (let ring = f.buildingStart[b]; ring < f.buildingStart[b + 1]; ring++) {
    const start = f.ringStart[ring], end = f.ringStart[ring + 1];
    for (let p = start, q = end - 1; p < end; q = p++) {
      const px = f.coords[p * 2], pz = f.coords[p * 2 + 1];
      const qx = f.coords[q * 2], qz = f.coords[q * 2 + 1];
      if ((pz > z) !== (qz > z) && x < (qx - px) * (z - pz) / (qz - pz) + px) inside = !inside;
    }
  }
  return inside;
}

/** The roof of building `b` with its ridge in lng/lat (RoofPoint.x/z), as the gameplay reads it. */
export function roofProfileOf(f: Pick<FootprintData, 'roofs' | 'pitchMask' | 'walks'>, b: number, cx: number, cy: number, skin = 0, exaggeration = 1): RoofProfile {
  const o = b * ROOF_STRIDE;
  const roofs = f.roofs;
  const half = roofs[o + 6];
  const eaves = roofs[o], peak = roofs[o + 1];
  const walk = f.walks?.get(b);
  if (walk && exaggeration) {
    const surface = new Float64Array(walk.length);
    let lo = Infinity, hi = -Infinity;
    for (let i=0; i<walk.length; i+=3) {
      surface[i] = lngFromMercator(cx + walk[i]);
      surface[i+1] = latFromMercator(cy - walk[i+1]);
      const height = peak + (walk[i+2] - roofs[o+7]) * exaggeration;
      surface[i+2] = height;
      lo = Math.min(lo,height);
      hi = Math.max(hi,height);
    }
    return { eaves: lo, peak: hi, half: 0, ridgeA: null, ridgeB: null, surface };
  }
  if (half > 0 && f.pitchMask && !(f.pitchMask[b] & (1 << roofSkin(skin)))) {
    const deck = eaves - DECK_RECESS;
    return { eaves: deck, peak: deck, half: 0, ridgeA: null, ridgeB: null };
  }
  return half > 0
    ? {
      eaves, peak, half,
      ridgeA: { x: lngFromMercator(cx + roofs[o + 2]), z: latFromMercator(cy - roofs[o + 3]) },
      ridgeB: { x: lngFromMercator(cx + roofs[o + 4]), z: latFromMercator(cy - roofs[o + 5]) },
    }
    : { eaves, peak, half: 0, ridgeA: null, ridgeB: null };
}
