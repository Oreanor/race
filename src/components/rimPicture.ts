import { wheelGeometry } from '@/rendering/vehicleLayer/wheel/wheelModel';
import type { WheelStyle } from '@/rendering/vehicleLayer/wheel/wheelStyle';

/**
 * A rim as the game builds it, drawn face on into `canvas`: each pixel the nearest of its
 * triangles, in their corners' colour, darker as they turn away from the light. No WebGL: the
 * showroom has one context already, and a picture is a few thousand triangles at most.
 */
export function drawRim(canvas: HTMLCanvasElement, style: WheelStyle) {
  const size = canvas.width, g = canvas.getContext('2d');
  if (!g) return;
  const geometry = wheelGeometry(style, 0.6, true);
  const p = geometry.getAttribute('position').array, n = geometry.getAttribute('normal').array, c = geometry.getAttribute('color').array;
  const image = g.createImageData(size, size), pixels = image.data;
  const depth = new Float32Array(size * size).fill(-Infinity);
  // the rim fills the picture; a band of the tyre is left round it
  const half = size / 2, scale = half * 0.97 / Math.min(1, style.rim + 0.2);
  // light from above left, in front
  const lx = -0.35, ly = 0.45, lz = 0.82;
  for (let i = 0; i < p.length; i += 9) {
    const x0 = half + p[i] * scale, y0 = half - p[i + 1] * scale;
    const x1 = half + p[i + 3] * scale, y1 = half - p[i + 4] * scale;
    const x2 = half + p[i + 6] * scale, y2 = half - p[i + 7] * scale;
    const area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
    if (Math.abs(area) < 1e-9) continue;
    let nx = n[i] + n[i + 3] + n[i + 6], ny = n[i + 1] + n[i + 4] + n[i + 7], nz = n[i + 2] + n[i + 5] + n[i + 8];
    const length = Math.hypot(nx, ny, nz) || 1;
    nx /= length; ny /= length; nz /= length;
    // a face seen from behind is lit as its front would be
    if (nz < 0) { nx = -nx; ny = -ny; nz = -nz; }
    const light = 0.42 + 0.58 * Math.max(0, nx * lx + ny * ly + nz * lz);
    const rgb = [0, 1, 2].map(k => Math.round(255 * Math.min(1, Math.sqrt((c[i + k] + c[i + 3 + k] + c[i + 6 + k]) / 3) * light)));
    const left = Math.max(0, Math.floor(Math.min(x0, x1, x2))), right = Math.min(size - 1, Math.ceil(Math.max(x0, x1, x2)));
    const top = Math.max(0, Math.floor(Math.min(y0, y1, y2))), bottom = Math.min(size - 1, Math.ceil(Math.max(y0, y1, y2)));
    for (let y = top; y <= bottom; y++) for (let x = left; x <= right; x++) {
      const px = x + 0.5, py = y + 0.5;
      const a = ((x1 - px) * (y2 - py) - (x2 - px) * (y1 - py)) / area;
      const b = ((x2 - px) * (y0 - py) - (x0 - px) * (y2 - py)) / area;
      const d = 1 - a - b;
      if (a < 0 || b < 0 || d < 0) continue;
      if ((px - half) ** 2 + (py - half) ** 2 > half * half * 0.94) continue;
      const z = a * p[i + 2] + b * p[i + 5] + d * p[i + 8], at = y * size + x;
      if (z <= depth[at]) continue;
      depth[at] = z;
      pixels.set([rgb[0], rgb[1], rgb[2], 255], at * 4);
    }
  }
  g.putImageData(image, 0, 0);
  geometry.dispose();
}
