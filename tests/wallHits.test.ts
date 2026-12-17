import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BuildingCollisions, skimKeep } from '../src/game/BuildingCollisions.ts';

type P = [number, number];
const M = 111319.49;
const at = (east: number, north: number): P => [east / M, north / M];

/** A house 10 m ahead whose near face runs 40 m east to west; closed ring, as the map sends it. */
function house() {
  const walls = new BuildingCollisions();
  walls.update([0, 0], [[[at(-20, 10), at(20, 10), at(20, 30), at(-20, 30), at(-20, 10)]]]);
  return walls;
}

/** Drive with the gas held at `degrees` to the face (90 = square into it), the way the engine does. */
function drive(walls: BuildingCollisions, degrees: number, kmh: number, from: P, steps = 180, gas = 8) {
  const heading = (90 - degrees) * Math.PI / 180;
  let p = from, speed = kmh / 3.6, held = 0, hit: P | null = null;
  for (let i = 0; i < steps; i++) {
    speed += gas / 60;
    if (held > 0) held--;
    const to = at(p[0] * M + Math.sin(heading) * speed / 60, p[1] * M + Math.cos(heading) * speed / 60);
    const wall = walls.resolve(p, to, heading);
    p = wall.position as P;
    if (wall.stopped) speed = 0;
    else if (wall.slid) { speed *= skimKeep(wall.along ?? 1, held > 0); held = 12; }
    if (!hit && (wall.stopped || wall.slid)) hit = p;
  }
  assert.ok(hit, 'it reached the wall');
  return { aside: Math.abs(p[0] - hit![0]) * M, speed, north: p[1] * M };
}

test('a hit within 20 degrees of square stops the car and does not carry it along the wall', () => {
  // 17 m east is 3 m from the corner of a 40 m face: the old rule turned the normal there
  for (const start of [0, 10, 17]) for (const degrees of [90, 85, 80, 75, 100]) {
    const end = drive(house(), degrees, 80, at(start, 0));
    assert.ok(end.aside < 0.3, `${degrees} degrees from ${start} m slid ${end.aside.toFixed(2)} m`);
    assert.ok(end.speed < 1 && end.north < 10, `${degrees} degrees: ${end.speed.toFixed(1)} m/s`);
  }
});

test('a shallow graze keeps the car going, a steeper one loses what went into the wall', () => {
  const graze = drive(house(), 10, 80, at(-60, 0), 220);
  assert.ok(graze.aside > 20 && graze.speed > 10, `${graze.aside.toFixed(1)} m, ${graze.speed.toFixed(1)} m/s`);
  const steep = drive(house(), 60, 80, at(-15, 0), 120);
  assert.ok(steep.aside < 2, `60 degrees still slid ${steep.aside.toFixed(1)} m`);
  assert.ok(skimKeep(Math.cos(Math.PI / 4), false) < 0.71);
  assert.ok(skimKeep(0.99, true) > 0.96);
});

test('a car stopped by a wall backs away from it', () => {
  const walls = house();
  let p = at(0, 0);
  for (let i = 0; i < 60; i++) p = walls.resolve(p, at(0, p[1] * M + 0.4), 0).position as P;
  const pressed = p[1] * M;
  for (let i = 0; i < 20; i++) p = walls.resolve(p, at(0, p[1] * M - 0.1), 0).position as P;
  assert.ok(p[1] * M < pressed - 1.8, `backed ${(pressed - p[1] * M).toFixed(2)} m`);
});

test('the bumper skims round a corner it only clips', () => {
  const walls = house();
  // the car's centre passes 1 m outside the corner, its side is 1.2 m wide
  let p = at(21, 0);
  for (let i = 0; i < 120; i++) p = walls.resolve(p, at(p[0] * M, p[1] * M + 0.3), 0).position as P;
  assert.ok(p[1] * M > 20, `stuck at ${(p[1] * M).toFixed(1)} m`);
});

test('in a courtyard the wall pushes back into the yard', () => {
  const walls = new BuildingCollisions();
  walls.update([0, 0], [[
    [at(-30, -30), at(30, -30), at(30, 30), at(-30, 30), at(-30, -30)],
    [at(-20, -20), at(-20, 20), at(20, 20), at(20, -20), at(-20, -20)],
  ]]);
  const end = drive(walls, 20, 40, at(-10, 14), 120);
  assert.ok(end.north < 20 && end.aside > 4, `${end.north.toFixed(1)} m north, ${end.aside.toFixed(1)} m along`);
});
