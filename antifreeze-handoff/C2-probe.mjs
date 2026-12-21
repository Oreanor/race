// Diagnostic only. From the project root run
// node --experimental-strip-types antifreeze-handoff/C2-probe.mjs
import '../tests/register-game.mjs';
import { Scene } from 'three';
const { Rockets } = await import('../src/rendering/mech/Rockets.ts');
const { WorldParticles } = await import('../src/rendering/effects/WorldParticles.ts');
const { offsetPosition } = await import('../src/game/VehicleController.ts');
const { eastNorth } = await import('../src/game/meters.ts');

const here = [-8.4299, 40.2121];
const pos = d => offsetPosition(here, d, 0);
const x = point => eastNorth(here, point).east;

function probe(hz, { truck, wall, aim = false, ball = false, hill = false, jet }) {
  const scene = new Scene(), fx = new WorldParticles(scene), rockets = new Rockets(scene);
  const hits = [], weapon = { id: 'probe', damage: 10, blast: 4 };
  const dir = { e: 1, n: 0, u: 0 }, alt = 1, speed = 200, range = 60;
  if (ball) rockets.launchFireball(here, alt, dir, 0, weapon, { scale: 1, range, speed });
  else rockets.launch(here, alt, dir, { position: pos(range), altitude: alt, wall: aim },
    0, weapon, 0, false, 0, undefined, 0, { start: speed, top: speed, boost: 0, scale: 1 });
  let tick = 0;
  const model = {
    ground: p => hill && x(p) > 23 && x(p) < 27 ? 3 : 0,
    wall: (a, h, b) => wall != null && x(a) < wall && x(b) >= wall ? { point: pos(wall), altitude: h } : null,
    cars: () => truck != null ? [{ position: pos(truck), altitude: 0 }]
      : jet != null ? [{ position: pos(jet), altitude: alt, radius: 4 }] : [],
    explode: (p, y, on) => hits.push({
      on, east: +x(p).toFixed(2), height: +y.toFixed(2), ms: +(tick * 1000 / hz).toFixed(1),
    }),
  };
  try {
    while (rockets.count && tick < 2 * hz) {
      tick++;
      rockets.update(1 / hz, tick * 1000 / hz, here, 0, 0, model, fx);
    }
    return hits;
  } finally {
    rockets.dispose();
    fx.dispose();
  }
}

for (const hz of [20, 30, 60, 120]) {
  console.log(JSON.stringify({
    hz,
    carBeforeWall: probe(hz, { truck: 25, wall: 29 }),
    sphereBeforeWall: probe(hz, { ball: true, jet: 28, wall: 26 }),
    removedWall: probe(hz, { aim: true }),
    hill: probe(hz, { ball: true, hill: true }),
  }));
}
