// Regenerate all effects with Node 22.18+ and FFmpeg (libmp3lame) from the checked-in recordings.
//   node scripts/sfx-generate.mjs   (set FFMPEG_PATH if ffmpeg is not on PATH)
import { band, clamp, layer, noise, random, rate, render, ring, take, tau, white } from './sfx-render.mjs';
import { packSounds } from './sfx-pack.mjs';
import { synthesizeSiren } from '../src/audio/siren.ts';

// Short, broad impact followed by chassis and tyre resonances.
function thud(at, hz, level, decay) {
  noise(at, hz * 1.6, 0.8, level, 0.002, decay * 0.61);
  noise(at, hz * 5, 1.2, level * 0.37, 0.001, decay * 0.32);
  ring(at, hz, level * 0.68, decay, hz * 0.8);
  ring(at + 0.005, hz * 2.1, level * 0.34, decay * 0.52, -hz * 0.35);
}

function crumple(at, seconds, count, level) {
  for (let i = 0; i < count; i++) {
    const t = random() ** 1.5, strike = at + t * seconds;
    const weight = level * random(0.2, 1) * (1 - 0.7 * t);
    noise(strike, random(550, 4700), 0.9, weight, 0.0006, random(0.002, 0.012));
    ring(strike, random(220, 710), weight * 0.65, random(0.012, 0.042), random(20, 120));
  }
}

for (let i = 1; i <= 2; i++) {
  const metal = i === 1 ? 'stop-crash-1' : 'stop-crash-2';
  const offset = i === 1 ? 0.112 : 0.193;
  render('bump-' + i, 0.36, () => {
    thud(0, random(89, 113), 1, 0.046);
    take(metal, 0.003, offset, 0.16, 0.76, 1, 2400);
    crumple(0.008, 0.045, 4, 0.28);
    thud(random(0.047, 0.074), 144, 0.25, 0.026);
  });
  render('crash-' + i, 0.64, () => {
    thud(0, random(61, 76), 1.1, 0.081);
    take(metal, 0, offset, 0.51, 0.83, 1.82, 5100);
    take('tree-fall', 0.011, random(0.29, 0.36), 0.26, 0.9, 1.15, 3800);
    crumple(0, 0.21, 24, 0.67);
    thud(random(0.056, 0.088), 115, 0.53, 0.057);
    take('pole-hit', 0.145, 0.31, 0.39, 0.72, 0.6, 3200);
  }, { drive: 1.95 });
  render('wreck-' + i, 1.12, () => {
    thud(0, random(43, 58), 1.5, 0.115);
    take(metal, 0, offset, 0.86, 0.7, 2.15, 4400);
    take('tree-fall', 0.01, 0.34, 0.53, random(0.68, 0.87), 1.78, 3900);
    crumple(0.002, 0.37, 56, 1.1);
    thud(random(0.077, 0.12), 76, 1, 0.086);
    take('stop-crash-4', 0.064, 0.056, 0.8, 0.92, 1.8);
    take(i === 1 ? 'window-break-sfx' : 'window-break-crash', 0.088, 0.032, 0.84, 1.04, 0.61);
    for (let n = 0; n < 20; n++) {
      const t = random(0.25, 0.89);
      ring(t, random(1750, 7600), random(0.04, 0.21) * (1 - t), random(0.009, 0.036));
    }
  }, { drive: 2.15, reflections: 0.51 });
}

render('suspension', 0.59, () => {
  // Front and rear axles, then the suspension rebounds.
  thud(0, 65, 1, 0.065);
  thud(0.063, 58, 0.7, 0.074);
  thud(0.201, 88, 0.28, 0.048);
  take('stop-crash-4', 0.018, 0.057, 0.36, 0.62, 0.85, 1650);
  noise(0.025, 1320, 0.85, 0.18, 0.014, 0.059);
  ring(0.14, 415, 0.055, 0.033, 96);
});

render('splash', 1.58, () => {
  thud(0, 49, 1, 0.12);
  take('water-spray', 0, 1.97, 1.46, 0.64, 2.1, 5900, 0.026);
  take('water-spray', 0.124, 0.145, 1.32, 1.17, 1.52, 8400, 0.067);
  noise(0, 320, 0.72, 0.93, 0.047, 0.15);
  noise(0.038, 1630, 0.75, 0.49, 0.082, 0.2);
  for (let i = 0; i < 380; i++) {
    const t = random(0.09, 1.48), f = random(360, 3900);
    ring(t, f, random(0.015, 0.128) * (1.48 - t), random(0.003, 0.015), -f * 0.48);
  }
});

for (const big of [false, true]) {
  render(big ? 'mech-land' : 'stomp', big ? 1.16 : 0.48, () => {
    thud(0, big ? 39 : 52, 1, big ? 0.18 : 0.089);
    take('pole-hit', 0.008, 0.114, big ? 0.74 : 0.29, big ? 0.41 : 0.56, 1.35, 2200);
    take('tree-fall', 0.004, 0.383, 0.27, 1.12, 0.7, 3200);
    thud(0.059, 89, 0.53, 0.068);
    if (big) {
      take('stop-crash-4', 0.029, 0.065, 0.94, 0.48, 1.46, 2900);
      noise(0.12, 2400, 0.82, 0.22, 0.064, 0.18);
    }
  }, { drive: 2 });
}
for (const wall of [false, true]) {
  render(wall ? 'claw' : 'footstep', 0.18, () => {
    thud(0, wall ? 198 : 126, 0.93, 0.027);
    take('tree-fall', 0.001, 0.31, 0.13, 1.42, 0.91, 3800);
    for (const t of [0.008, 0.019, 0.033]) {
      noise(t, wall ? 3960 : 1550, 1.6, 0.56, 0.0006, 0.004);
      if (wall) ring(t, random(1100, 2380), 0.16, 0.009, 350);
    }
  });
}

// Different loads have different exhaust resonances, not just different speeds.
// Four slightly unequal firings per cycle, a return pulse from the pipe, intake and valve noise.
for (const [name, hz, load] of [['idle', 36, 0], ['cruise', 80, 0.45], ['power', 164, 1]]) {
  render('engine-' + name, 1, duration => {
    const intake = band(360 + 610 * load, 0.8), valves = band(2400, 0.75);
    for (let n = 0; n < duration * hz; n++) {
      const at = (n + random(0, 0.085) + 0.045 * Math.sin(tau * n * 9 / hz)) / hz;
      const weight = [1, 0.65, 0.88, 0.49][n % 4] * random(0.81, 1.18);
      const body = 93 + 12 * load;
      ring(at, body, weight, 0.012, 22);
      ring(at + 0.0016, 182 + load * 126, weight * (0.54 + 0.38 * load), 0.007, -27);
      ring(at + 0.0058, body, weight * 0.39, 0.013);
      ring(at, 375 + 128 * load, weight * (0.17 + 0.39 * load), 0.0052);
      noise(at, 570, 0.83, weight * 0.36, 0.0007, 0.0038);
      noise(at + 0.003, 1810, 1.3, weight * 0.1, 0.0003, 0.001);
    }
    layer(0, duration, t => {
      const pulse = tau * hz * t;
      return 0.25 * Math.sin(pulse) + (0.15 + load * 0.28) * Math.sin(pulse * 0.5)
        + intake(white()) * (0.06 + load * 0.26) * (1 + 0.38 * Math.sin(pulse))
        + valves(white()) * (0.02 + load * 0.045);
    });
  }, { overlap: 0.16, reflections: 0.16, drive: 1.3 + load * 0.6 });
}

render('skid', 1.76, duration => {
  // Stick-slip: a wandering pair of rubber resonances breaking through the road noise.
  const scrub = band(1540, 0.8), friction = band(720, 4), flutter = band(27, 0.6);
  let a = 0, b = 0;
  layer(0, duration, t => {
    const jitter = flutter(white());
    const f = 810 + 57 * Math.sin(17 * t) + 28 * Math.sin(61 * t) + 43 * jitter;
    a += tau * f / rate;
    b += tau * (f * 1.24 + 71 * Math.sin(8.7 * t) + 63 * jitter) / rate;
    const squeal = Math.sin(a) + 0.47 * Math.sin(b) + 0.18 * Math.sin(2 * a + 0.7);
    return (0.64 + 0.32 * jitter) * squeal + 0.67 * friction(white()) + 0.49 * scrub(white());
  });
}, { overlap: 0.18 });

render('horn', 0.8, duration => {
  const air = band(1400, 2);
  layer(0, duration, t => {
    let v = 0;
    for (const f of [405, 502.5]) {
      const p = tau * f * t + 0.18 * Math.sin(42 * t);
      v += Math.sin(p) + 0.68 * Math.sin(2 * p - 0.5) + 0.42 * Math.sin(3 * p)
        + 0.21 * Math.sin(5 * p + 1.5) + 0.13 * Math.sin(6 * p);
    }
    return v + 0.087 * air(white());
  });
}, { overlap: 0.14, reflections: 0.69, drive: 1.15 });

render('road', 2.4, duration => {
  const wind = band(148, 0.59), tyre = band(960, 1.4), hiss = band(3450, 0.74), gust = band(6, 0.65);
  layer(0, duration, () => wind(white()) * (1 + 0.15 * gust(white())) + 0.58 * tyre(white()) + 0.22 * hiss(white()));
  take('water-spray', 0, 0.42, duration, 0.68, 0.49, 4000, 0.045);
}, { overlap: 0.26, reflections: 0 });

render('city', 3.8, duration => {
  const rumble = band(128, 0.8), distant = band(550, 0.9);
  layer(0, duration, () => rumble(white()) + 0.35 * distant(white()));
  // Traffic passing a street away.
  for (const at of [0.14, 1.32, 2.51]) {
    const f = random(90, 160), tyres = band(880, 1.1);
    layer(at, 1.68, t => {
      const p = tau * f * (1.06 * t - 0.044 * t * t);
      return Math.sin(t * Math.PI / 1.68) ** 2 * (0.41 * Math.sin(p) + 0.18 * Math.sin(2 * p) + 0.51 * tyres(white()));
    });
  }
}, { overlap: 0.37, reflections: 0 });

render('thruster', 1.66, duration => {
  const plume = band(113, 0.68), turbine = band(2070, 1.6);
  take('flame-jet', 0, 0.02, duration, 0.49, 2.4, 2400);
  layer(0, duration, t => 0.75 * plume(white()) + 0.24 * turbine(white()) + 0.08 * Math.sin(tau * 705 * t));
}, { overlap: 0.29 });

for (const kind of ['police', 'ambulance', 'fire', 'alarm']) {
  const sweep = synthesizeSiren(kind, rate);
  render('siren-' + kind, sweep.length / rate, duration => {
    const horn = band(kind === 'alarm' ? 2340 : 1390, 1.3);
    layer(0, duration, (_, i) => {
      const x = sweep[i % sweep.length];
      return x + 0.18 * horn(x);
    });
  }, { overlap: 0.12, reflections: 0.58, drive: 1.06 });
}

render('rail', 1.54, duration => {
  const wheels = band(191, 1.7), traction = band(765, 5), rail = band(2730, 0.93);
  layer(0, duration, t => {
    const p = tau * 182 * t;
    return 0.31 * Math.sin(p) + 0.14 * Math.sin(2 * p) + 0.12 * Math.sin(4 * p)
      + wheels(white()) + 0.38 * traction(white()) + 0.18 * rail(white());
  });
}, { overlap: 0.21 });
render('clack', 0.19, () => {
  thud(0, 149, 1, 0.03);
  take('pole-hit', 0, 0.117, 0.14, 1.26, 1.47, 5800);
  ring(0.001, 760, 0.31, 0.032);
  ring(0.003, 2320, 0.14, 0.048);
});
render('steam', 0.34, () => {
  noise(0, 610, 0.72, 0.74, 0.013, 0.061);
  noise(0.009, 1860, 1.2, 0.58, 0.017, 0.044);
  take('water-spray', 0, 2.013, 0.3, 0.71, 2, 6600);
  thud(0, 116, 0.56, 0.045);
});
render('whistle', 1.64, () => {
  const breath = band(1310, 0.88);
  layer(0, 1.6, t => {
    const air = clamp(t / 0.136) * clamp((1.57 - t) / 0.47);
    const p = tau * (t - 0.009 * (1 - Math.exp(-22 * t)) + 0.00029 * Math.sin(27 * t) - 0.09 * Math.max(0, t - 1.16) ** 2);
    let pipes = 0;
    for (const f of [332, 416, 498, 566]) pipes += Math.sin(f * p) + 0.21 * Math.sin(2 * f * p);
    return air * (0.63 * breath(white()) + air * pipes);
  });
}, { reflections: 0.82, drive: 1.03 });
render('tram-bell', 1.06, () => {
  noise(0, 2500, 1.7, 0.54, 0.0004, 0.004);
  for (const [hz, level, decay] of [[612, 0.4, 0.16], [1137, 0.86, 0.21], [1141, 0.37, 0.19],
    [1531, 0.21, 0.13], [2698, 0.48, 0.113], [4357, 0.27, 0.062]]) ring(0, hz, level, decay);
}, { reflections: 0.62, drive: 1.03 });

// Short accents for the existing recordings, plus the creature and cockpit cues.
render('rumble', 1.26, () => {
  thud(0, 43, 0.82, 0.19);
  noise(0.01, 67, 1.4, 0.95, 0.048, 0.21);
  take('tree-fall', 0.024, 0.264, 1.18, 0.43, 1.46, 420);
});
render('debris', 1.19, () => {
  take('stop-crash-2', 0.044, 0.31, 1.1, 1.31, 0.51, 4700);
  crumple(0, 0.86, 31, 0.48);
  for (let i = 0; i < 17; i++) {
    const t = random(0, 1.03);
    ring(t, random(590, 4340), 0.25 * (1 - t), random(0.012, 0.056));
  }
});
render('punch', 0.29, () => {
  thud(0, 71, 1, 0.058);
  take('stop-crash-1', 0, 0.111, 0.12, 0.63, 0.6, 800);
});
render('fireball', 0.56, () => {
  thud(0, 65, 1.2, 0.084);
  take('flame-jet', 0, 0.071, 0.49, 1.47, 1.27, 3200, 0.019);
  noise(0, 940, 0.62, 0.74, 0.023, 0.08);
  crumple(0.033, 0.24, 21, 0.29);
});
render('bite', 0.59, () => {
  take('dragon-roar', 0, 0.84, 0.32, 0.82, 0.95, 1040, 0.085);
  thud(0.215, 83, 1.4, 0.052);
  take('stop-crash-2', 0.21, 0.192, 0.32, 0.95, 1.39);
  crumple(0.222, 0.074, 15, 0.58);
});
render('swing', 0.67, () => {
  for (let i = 0; i < 10; i++) {
    noise(i * 0.021, 220 + i * 120, 1.34, 0.6, 0.165 - i * 0.015, 0.125 - i * 0.008);
  }
  thud(0.172, 49, 0.62, 0.086);
});
render('bolt', 0.44, () => {
  take('zap-hiphop-a', 0, 0, 0.24, 0.67, 0.55);
  thud(0, 78, 0.93, 0.079);
  ring(0, 135, 0.39, 0.065, 1250);
  ring(0, 283, 0.34, 0.083, 2430);
  noise(0.01, 1960, 2.1, 0.33, 0.006, 0.063);
}, { reflections: 0.7 });

function pip(at, hz) {
  layer(at, 0.059, t => {
    const p = tau * hz * t;
    return clamp(t / 0.003) * clamp((0.059 - t) / 0.017) * (Math.sin(p) + 0.19 * Math.sin(3 * p));
  });
}
render('lock-on', 0.21, () => { pip(0, 1890); pip(0.093, 1890); }, { drive: 0.63 });
render('deploy', 0.41, () => {
  thud(0, 94, 1, 0.041);
  take('pole-hit', 0, 0.117, 0.165, 1.1, 1.36);
  pip(0.16, 1270);
  pip(0.26, 1690);
});

packSounds();
