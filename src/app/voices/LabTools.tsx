import { useEffect, useRef, type CSSProperties } from 'react';

const icons = {
  copy: 'M8 8H20V21H8ZM4 16H3V3H15V4',
  play: 'M6 4L20 12 6 20Z', stop: 'M5 5H19V19H5Z',
  prev: 'M5 5V19M19 5L8 12 19 19Z', next: 'M19 5V19M5 5L16 12 5 19Z',
  loop: 'M3 11V9Q3 6 6 6H21L17 2M21 13V15Q21 18 18 18H3L7 22',
  reset: 'M3 4V10H9M3 10A9 9 0 1 1 4 17',
  volume: 'M2 9H6L11 5V19L6 15H2ZM15 9Q18 12 15 15M18 5Q25 12 18 19',
  download: 'M12 3V15M7 10L12 15 17 10M4 15V20H20V15',
  list: 'M3 6H4M3 12H4M3 18H4M9 6H21M9 12H21M9 18H21',
  sliders: 'M3 7H8M12 7H21M3 17H13M17 17H21M8 4V10H12V4ZM13 14V20H17V14Z',
};
export function Icon({ name }: { name: keyof typeof icons }) {
  return <svg width="18" height="18" viewBox="0 0 24 24" fill={['play','stop','prev','next'].includes(name) ? 'currentColor' : 'none'} stroke="currentColor" strokeLinejoin="round" strokeWidth="1.8" aria-hidden><path d={icons[name]} /></svg>;
}

export function download(samples: Float32Array, filename: string, rate: number) {
  const size = samples.length * 2;
  const bytes = new ArrayBuffer(44 + size);
  const view = new DataView(bytes);
  const label = (at: number, s: string) => [...s].forEach((ch, i) => view.setUint8(at + i, ch.charCodeAt(0)));
  label(0, 'RIFF'); label(8, 'WAVEfmt '); label(36, 'data');
  for (const [at, n] of [[4, 36 + size], [16, 16], [24, rate], [28, rate * 2], [40, size]]) view.setUint32(at, n, true);
  for (const [at, n] of [[20, 1], [22, 1], [32, 2], [34, 16]]) view.setUint16(at, n, true);
  samples.forEach((v, i) => view.setInt16(44 + i*2, Math.round(v*32767), true));
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([bytes], {type:'audio/wav'}));
  link.download = filename + '.wav';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 5000);
}

export const num = (i: number) => String(i + 1).padStart(2, '0');
export const fill = (n: number) => ({ '--fill': n + '%' } as CSSProperties);
export function Waveform({ samples }: { samples: Float32Array | null }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (!samples || !canvas.current) return;
    const c = canvas.current;
    const g = c.getContext('2d')!;
    g.clearRect(0, 0, c.width, c.height);
    g.fillStyle = '#ff5938';
    const peak = samples.reduce((m, n) => Math.max(m, Math.abs(n)), .01);
    for (let x = 0; x < c.width; x += 6) {
      let m = 0;
      for (let j = Math.floor(x * samples.length / c.width); j < (x + 6) * samples.length / c.width; j++) m = Math.max(m, Math.abs(samples[j]));
      const h = Math.max(1.5, (m / peak) ** .68 * c.height / 2);
      g.fillRect(x, c.height / 2 - h, 4, h * 2);
    }
  }, [samples]);

  return <canvas ref={canvas} hidden={!samples} width={1440} height={180}/>;
}
