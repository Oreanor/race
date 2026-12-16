export type SirenKind = 'police' | 'fire' | 'ambulance' | 'alarm';

const TAU = 2 * Math.PI;
const profiles = {
  police: { seconds: 3.7, low: 575, high: 1430, rise: 0.62, harmonics: [1, 0.37, 0.29, 0.12, 0.07] },
  fire: { seconds: 5.8, low: 420, high: 1120, rise: 0.39, harmonics: [1, 0.51, 0.33, 0.20, 0.11] },
  ambulance: { seconds: 0.69, low: 690, high: 1540, rise: 0.32, harmonics: [1, 0.46, 0.20, 0.12, 0.06] },
  // a parked car's own alarm: a short yelp, looped
  alarm: { seconds: 0.55, low: 880, high: 1760, rise: 0.34, harmonics: [1, 0.45, 0.2, 0.08, 0.03] },
} satisfies Record<SirenKind, { seconds: number; low: number; high: number; rise: number; harmonics: number[] }>;

/** Render one seamless sweep at audio rate. The profile shapes both the pitch and the horn's harmonics. */
export function synthesizeSiren(kind: SirenKind, sampleRate: number) {
  const { seconds, low, high, rise, harmonics } = profiles[kind];
  const samples = new Float32Array(Math.round(seconds * sampleRate));
  let cycles = 0;
  for (let i = 0; i < samples.length; i++) {
    const position = i / samples.length;
    const ramp = position < rise ? position / rise : (1 - position) / (1 - rise);
    const sweep = 0.5 - 0.5 * Math.cos(Math.PI * ramp);
    const pitch = low * (high / low) ** sweep;
    samples[i] = pitch;
    cycles += pitch / sampleRate;
  }

  // An integer number of cycles keeps the waveform continuous at the loop point.
  const phaseStep = TAU * Math.round(cycles) / (cycles * sampleRate);
  let phase = 0;
  for (let i = 0; i < samples.length; i++) {
    const pitch = samples[i];
    let horn = 0;
    for (let h = 0; h < harmonics.length; h++) {
      horn += harmonics[h] * Math.sin((h + 1) * phase);
    }
    const brightness = (pitch - low) / (high - low);
    const rotor = kind === 'fire' ? 0.96 + 0.04 * Math.sin(TAU * 83 * i / samples.length) : 1;
    samples[i] = 0.44 * Math.tanh(horn) * (0.76 + 0.24 * brightness) * rotor;
    phase += phaseStep * pitch;
  }
  return samples;
}
