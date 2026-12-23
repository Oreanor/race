/** Where the loading screen is, in the order the boot actually waits. */
export type BootStage =
  | 'engine'
  | 'placing'
  | 'terrain'
  | 'chase'
  | 'streets'
  | 'block'
  | 'blocks'
  | 'settle'
  | 'programs'
  | 'samples'
  | 'ready';

const clamp = (n: number) => Math.max(0, Math.min(1, n));

/**
 * 0…1 for the loading bar. `fraction` fills the stage that takes real time
 * (terrain samples, the street ring, the settle frames). Later stages sit
 * further along, so a timeout that skips ahead does not pull the bar back.
 */
export function bootProgress(stage: BootStage, fraction = 0): number {
  const t = clamp(fraction);
  switch (stage) {
    case 'engine': return 0.04;
    case 'placing': return 0.10;
    case 'terrain': return 0.14 + 0.08 * t;
    case 'chase': return 0.24;
    case 'streets': return 0.26 + 0.58 * t;
    case 'block': return 0.86;
    case 'blocks': return 0.88;
    case 'settle': return 0.90 + 0.03 * t;
    case 'programs': return 0.95;
    case 'samples': return 0.97;
    case 'ready': return 1;
  }
}
