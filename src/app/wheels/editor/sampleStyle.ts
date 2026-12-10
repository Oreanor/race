// Read a wheel's look off the model: the colours of its disc, lip and centre, how big the rim
// is in the tyre, whether the sidewall has a band — from the texture where the wheel faces out.
// Not the tyre's colour: tyres are black.

import * as THREE from 'three';
import type { WheelStyle } from '../../../rendering/vehicleLayer/wheel/wheelStyle.ts';
import type { CarDoc } from './carDoc.ts';

const pictures = new WeakMap<THREE.Texture, ImageData | null>();

function picture(texture: THREE.Texture) {
  let data = pictures.get(texture);
  if (data !== undefined) return data;
  data = null;
  try {
    const image = texture.image as CanvasImageSource & { width: number; height: number };
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (context) {
      context.drawImage(image, 0, 0);
      data = context.getImageData(0, 0, canvas.width, canvas.height);
    }
  } catch {
    // an image the canvas may not read: no colours from it
  }
  pictures.set(texture, data);
  return data;
}

const hex = (rgb: readonly number[]) => `#${rgb.map(value => Math.round(Math.min(255, Math.max(0, value))).toString(16).padStart(2, '0')).join('')}`;
const light = (rgb: readonly number[]) => (0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]) / 255;
const BINS = 27, REACH = 1.08;

export function sampleStyle(doc: CarDoc, wheel: number): Partial<WheelStyle> | null {
  const { soup, assign, topology } = doc;
  const cutter = doc.cutters[wheel], side = cutter.side;
  type Sample = { at: number; rgb: [number, number, number]; weight: number };
  const samples: Sample[] = [];
  for (let t = 0; t < assign.length; t++) {
    if (assign[t] !== wheel || topology.normal[t * 3 + 2] * side < 0.5) continue;
    const map = (doc.materials[soup.group[t]] as THREE.MeshStandardMaterial).map;
    const data = map && picture(map);
    if (!map || !data) continue;
    let u = 0, v = 0;
    for (let k = 0; k < 3; k++) { u += soup.uv[soup.index[t * 3 + k] * 2] / 3; v += soup.uv[soup.index[t * 3 + k] * 2 + 1] / 3; }
    map.updateMatrix();
    const m = map.matrix.elements;
    const tu = m[0] * u + m[3] * v + m[6], tv = m[1] * u + m[4] * v + m[7];
    const px = Math.min(data.width - 1, Math.floor((tu - Math.floor(tu)) * data.width)), py = Math.min(data.height - 1, Math.floor((tv - Math.floor(tv)) * data.height));
    const at = Math.hypot(topology.centroid[t * 3] - cutter.x, topology.centroid[t * 3 + 1] - cutter.y) / cutter.r;
    if (at > REACH) continue;
    const i = (py * data.width + px) * 4;
    samples.push({ at, rgb: [data.data[i], data.data[i + 1], data.data[i + 2]], weight: topology.area[t] });
  }
  if (samples.length < 40) return null;

  const mean = (from: number, to: number, pick?: (sample: Sample) => boolean) => {
    const sum = [0, 0, 0];
    let weight = 0;
    for (const sample of samples) {
      if (sample.at < from || sample.at >= to || (pick && !pick(sample))) continue;
      for (let k = 0; k < 3; k++) sum[k] += sample.rgb[k] * sample.weight;
      weight += sample.weight;
    }
    return weight > 0 ? sum.map(value => value / weight) : null;
  };
  const rings = Array.from({ length: BINS }, (_, i) => mean(i * REACH / BINS, (i + 1) * REACH / BINS));
  const lightOf = (i: number) => (rings[i] ? light(rings[i]!) : null);
  const tyre = mean(0.86, 0.99);
  if (!tyre) return null;
  const dark = light(tyre);
  const bright = (i: number) => { const value = lightOf(i); return value !== null && value > dark + 0.14; };
  const ringAt = (i: number) => (i + 0.5) * REACH / BINS;

  // inward from the tread: rubber, then the first thing brighter than it — the rim, or a band
  // on the sidewall if rubber shows again inside it
  const out: Partial<WheelStyle> = {};
  let i = Math.floor(0.9 / REACH * BINS);
  while (i >= 0 && !bright(i)) i--;
  const first = i;
  while (i >= 0 && bright(i)) i--;
  const firstEnd = i;
  let rimBin = first;
  out.band = null;
  if (first >= 0 && firstEnd >= 0) {
    let again = firstEnd;
    while (again >= 0 && !bright(again)) again--;
    // a band is narrow, and there is rubber between it and the rim
    if (again >= 0 && firstEnd - again >= 2 && first - firstEnd <= 5 && ringAt(again) > 0.4) {
      const paint = mean(ringAt(firstEnd + 1) - 0.02, ringAt(first) + 0.02);
      if (paint) out.band = { from: Number(ringAt(firstEnd + 1).toFixed(2)) - 0.02, to: Number(ringAt(first).toFixed(2)) + 0.02, color: hex(paint) };
      rimBin = again;
    }
  }
  if (rimBin >= 0) {
    const rim = (rimBin + 1) * REACH / BINS;
    if (rim > 0.45 && rim < 0.86) out.rim = Number(rim.toFixed(2));
  }
  const rim = out.rim ?? 0.66;
  // the rim's own colour: the brighter half of its face, the gaps between spokes are shadow
  const faceMean = mean(rim * 0.3, rim - 0.05);
  if (faceMean) {
    const middle = light(faceMean);
    const metal = mean(rim * 0.3, rim - 0.05, sample => light(sample.rgb) >= middle);
    if (metal) out.metal = hex(metal);
  }
  // a lip of another colour than the face it is round: polished round a painted centre
  const lip = mean(rim - 0.07, rim - 0.005), metal = faceMean && mean(rim * 0.3, rim - 0.12, sample => light(sample.rgb) >= light(faceMean));
  out.lip = lip && metal && Math.hypot(lip[0] - metal[0], lip[1] - metal[1], lip[2] - metal[2]) > 48 ? hex(lip) : null;
  const cap = mean(0, rim * 0.22);
  if (cap) out.cap = hex(cap);
  return out;
}
