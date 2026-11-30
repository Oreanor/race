const DURATION = 2.25;
const TAU = Math.PI * 2;

/** An irregular voiced growl, shaped by the changing resonances of the open throat. */
export function synthesizeDinoRoar(sampleRate: number) {
  const samples = new Float32Array(Math.ceil(DURATION * sampleRate));
  const earlyEcho = Math.round(0.088 * sampleRate);
  const lateEcho = Math.round(0.181 * sampleRate);
  let seed = 0x85c23d41;
  let flutter = 0, chestPhase = 0, voicePhase = 0, cycle = 0;
  let growlLow = 0, growlBand = 0, throatLow = 0, throatBand = 0, airLow = 0;
  let growlFrequency = 0, throatFrequency = 0, reflected = 0;
  const smooth = (value: number) => {
    const t = Math.min(1, Math.max(0, value));
    return t * t * (3 - 2 * t);
  };
  const flutterRate = 1 - Math.exp(-350 / sampleRate);
  const airRate = 1 - Math.exp(-6400 / sampleRate);
  const echoRate = 1 - Math.exp(-3400 / sampleRate);
  for (let i = 0; i < samples.length; i++) {
    const time = i / sampleRate;
    const open = smooth(time / 0.29) * (1 - smooth((time - 0.58) / 1.31));
    const attack = smooth(time / 0.12);
    const tail = 1 - smooth((time - 0.82) / 1.24);
    const breath = attack * tail * (0.76 + 0.13 * Math.sin(TAU * (5.4 * time - time * time)) + 0.11 * Math.sin(TAU * 9.7 * time));
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    const noise = (seed >>> 0) / 0x80000000 - 1;
    flutter += (noise - flutter) * flutterRate;
    airLow += (noise - airLow) * airRate;
    const voiceHz = 37 + 38 * open + 21 * flutter + 4 * Math.sin(TAU * 3.1 * time);
    voicePhase += voiceHz / sampleRate;
    if (voicePhase >= 1) { voicePhase -= 1; cycle++; }
    chestPhase += (voiceHz * 0.53 + 2.2 * flutter) / sampleRate;
    const glottal = Math.sin(Math.PI * smooth(voicePhase / 0.69));
    const voiced = glottal ** 2 * (cycle % 2 ? 0.51 + 0.2 * flutter : 0.97);
    if (i % 32 === 0) {
      growlFrequency = 2 * Math.sin(Math.PI * (139 + 165 * open) / sampleRate);
      throatFrequency = 2 * Math.sin(Math.PI * (342 + 535 * open) / sampleRate);
    }
    const source = voiced + airLow * (0.35 + 0.75 * open) * (0.25 + voiced);
    growlLow += growlFrequency * growlBand;
    growlBand += growlFrequency * (source - growlLow - 0.47 * growlBand);
    throatLow += throatFrequency * throatBand;
    throatBand += throatFrequency * (source - throatLow - 0.61 * throatBand);
    const chest = 0.30 * Math.sin(TAU * chestPhase) + 0.16 * Math.sin(TAU * (chestPhase * 2 + flutter * 0.10));
    const dry = Math.tanh(breath * (1.35 * growlBand + (0.48 + 0.57 * open) * throatBand + chest + 0.22 * airLow));
    const reflections = 0.22 * (samples[i - earlyEcho] ?? 0) + 0.10 * (samples[i - lateEcho] ?? 0);
    reflected += (reflections - reflected) * echoRate;
    samples[i] = dry + reflected * (1 - smooth((time - 2.07) / 0.18));
  }
  return samples;
}
