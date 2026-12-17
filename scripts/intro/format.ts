import { atPose, BLACK_AT, END, EPIGRAPH_SECONDS } from '../../src/rendering/intro/timeline.ts';

// One clock for the language-neutral picture and stereo mix.
export const FPS = 24;
export const FRAMES = Math.ceil((EPIGRAPH_SECONDS + END) * FPS);
export const FINALE_FIRST = Math.ceil((EPIGRAPH_SECONDS + atPose(53.8)) * FPS);
export const FINALE_FRAMES = Math.ceil((EPIGRAPH_SECONDS + BLACK_AT) * FPS) - FINALE_FIRST;
export const RATE = 48000;
export const SAMPLES = Math.round(FRAMES * RATE / FPS);
export const PORT = 39367;
export const ORIGIN = 'http://localhost:3000';
export const frameSeconds = (n: number) => n / FPS - EPIGRAPH_SECONDS;

/** An explicit language makes a review copy. The game has one master. */
export function exportProfile(tag: string, flag?: string) {
  const lang = flag === '--ru' ? 'ru' : flag === '--en' ? 'en' : flag === '--pt' ? 'pt' : undefined;
  if (!/^[a-zA-Z0-9_-]{1,48}$/.test(tag ?? '') || (flag !== undefined && !lang)) {
    throw Error('Expected a version and optionally --ru, --en or --pt for one review copy');
  }
  return {
    file: 'Omni-Rider-Intro-' + (lang ? lang.toUpperCase() + '-' : '') + tag + '.mp4',
    suffix: lang ? '&lang=' + lang : '',
    title: 'Omni Rider — Intro' + (lang ? ' (' + lang.toUpperCase() + ')' : ''),
    language: lang ? { ru: 'rus', en: 'eng', pt: 'por' }[lang] : 'und',
  };
}
