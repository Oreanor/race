import * as THREE from 'three';
import { SIGN_KINDS, type SignKind } from '../../game/poi.ts';
import { onLangChange, t } from '../../i18n/index.ts';

/** Match the map chips. Shading and night illumination come from the facade material. */
export const SIGN_COLORS: Record<SignKind, string> = {
  fuel: '#2f9e6e', repair: '#c2622f', dealer: '#3a6fc2', bank: '#2f7d4a', hotel: '#8a5a9e',
};

/** One texture shared by all tiles and skins. A language change only repaints this canvas. */
export function businessSigns() {
  const canvas = document.createElement('canvas');
  const w = canvas.width = 640, h = 128;
  canvas.height = h * SIGN_KINDS.length;
  const ctx = canvas.getContext('2d', { alpha: false })!;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  const draw = () => {
    SIGN_KINDS.forEach((kind, i) => {
      ctx.save();
      ctx.translate(0, i * h);
      ctx.fillStyle = SIGN_COLORS[kind];
      ctx.fillRect(0, 0, w, h);
      const text = t(`sign.${kind}`);
      const icon = kind === 'fuel' || kind === 'repair';
      ctx.font = 'bold 84px "Segoe UI", Arial, sans-serif';
      ctx.letterSpacing = kind === 'bank' || kind === 'hotel' ? '11px' : '5px';
      ctx.textBaseline = 'alphabetic';
      const m = ctx.measureText(text);
      const width = Math.min(m.width, w - (icon ? 152 : 78));
      ctx.translate((w - width - (icon ? 92 : 0)) * .5, h * .5);
      ctx.fillStyle = ctx.strokeStyle = '#ffffff';
      if (icon) {
        ctx.beginPath();
        if (kind === 'fuel') {
          ctx.moveTo(31, -38);
          ctx.bezierCurveTo(22, -22, 3, -6, 3, 7);
          ctx.bezierCurveTo(3, 44, 59, 44, 59, 7);
          ctx.bezierCurveTo(59, -6, 40, -22, 31, -38);
          ctx.fill();
        } else {
          for (let j = 0; j < 6; j++) ctx.lineTo(32 + 32 * Math.sin(j * Math.PI / 3), 32 * Math.cos(j * Math.PI / 3));
          ctx.closePath();
          ctx.moveTo(43, 0); ctx.arc(32, 0, 11, 0, 2 * Math.PI);
          ctx.fill('evenodd');
        }
        ctx.translate(92, 0);
      }
      ctx.fillText(text, 0, (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) * .5, width);
      ctx.restore();
    });
    texture.needsUpdate = true;
  };
  draw();
  texture.addEventListener('dispose', onLangChange(draw));
  return texture;
}
