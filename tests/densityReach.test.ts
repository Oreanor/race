import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COVER_MARGIN_M, DENSE_TRIS_KM2, DENSITY_IN_M, DENSITY_OUT_M, DensityReach, OPEN_TRIS_KM2, densityAim, trianglesPerKm2 } from '../src/world3d/map/densityReach.ts';

test('the aim runs from a little further over open land to a little nearer over the densest, never past either', () => {
  assert.equal(densityAim(0), DENSITY_OUT_M);
  assert.equal(densityAim(NaN), DENSITY_OUT_M);
  assert.equal(densityAim(OPEN_TRIS_KM2), DENSITY_OUT_M);
  assert.equal(densityAim(DENSE_TRIS_KM2), -DENSITY_IN_M);
  assert.equal(densityAim(DENSE_TRIS_KM2 * 10), -DENSITY_IN_M);
  let last = Infinity;
  for (let d = OPEN_TRIS_KM2; d <= DENSE_TRIS_KM2; d *= 1.1) {
    const aim = densityAim(d);
    assert.ok(aim <= last && aim <= DENSITY_OUT_M && aim >= -DENSITY_IN_M);
    last = aim;
  }
  // gently: a few hundred metres either way
  assert.ok(DENSITY_OUT_M <= 300 && DENSITY_IN_M <= 300);
});

test('triangles per km² of a tile', () => {
  assert.equal(trianglesPerKm2(200_000, 2000), 50_000);
  assert.equal(trianglesPerKm2(1, 0), 0);
});

test('the offset eases over seconds and does not breathe on small changes', () => {
  const d = new DensityReach();
  d.measure(0, 1);
  assert.equal(d.aim, DENSITY_OUT_M);
  d.step(1);
  assert.ok(d.offset > 0 && d.offset <= 25, `one second out: ${d.offset}`);
  for (let i = 0; i < 200; i++) d.step(0.1);
  assert.equal(d.offset, DENSITY_OUT_M);
  // a slightly denser ring than open does not move the aim
  const aim = d.aim;
  d.measure(OPEN_TRIS_KM2 * 1.15, 1);
  assert.equal(d.aim, aim);
  // a downtown does, and the haze comes in faster than it went out, still over seconds
  d.measure(DENSE_TRIS_KM2, 1);
  assert.equal(d.aim, -DENSITY_IN_M);
  d.step(1);
  assert.ok(d.offset < DENSITY_OUT_M && d.offset > DENSITY_OUT_M - 60, `one second in: ${d.offset}`);
});

test('a ring mostly not loaded leaves the aim where it was', () => {
  const d = new DensityReach();
  d.measure(DENSE_TRIS_KM2, 0.3);
  assert.equal(d.aim, 0);
});

test('the haze moves out only into ground that is ready, and falls back no nearer than with no offset', () => {
  const d = new DensityReach();
  d.measure(0, 1);
  // the ready ground ends COVER_MARGIN_M + 50 m past where the haze stands with no offset
  for (let i = 0; i < 100; i++) d.step(0.1, COVER_MARGIN_M + 50 - d.offset);
  assert.ok(Math.abs(d.offset - 50) < 1e-9, `held at the ground's end: ${d.offset}`);
  // the ground falls short of the haze: back in, but not past zero
  for (let i = 0; i < 100; i++) d.step(0.1, -500);
  assert.equal(d.offset, 0);
  // over a downtown the short ground does not hold the haze out either
  d.measure(DENSE_TRIS_KM2, 1);
  for (let i = 0; i < 100; i++) d.step(0.1, -500);
  assert.equal(d.offset, -DENSITY_IN_M);
});
