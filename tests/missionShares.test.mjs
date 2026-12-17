import './register-game.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';

const { sharedKind } = await import('../src/game/events/Missions.ts');

test('the shared board has the dragon about a twelfth as often as any other kind', () => {
  const counts = new Map();
  for (let x = 4800; x < 4880; x++) for (let y = 6100; y < 6140; y++) for (let slot = 0; slot < 16; slot++) {
    const kind = sharedKind(x, y, slot);
    counts.set(kind, (counts.get(kind) ?? 0) + 1);
  }
  assert.equal(sharedKind(4801, 6102, 3), sharedKind(4801, 6102, 3), 'the same for every player');
  const others = [...counts].filter(([kind]) => kind !== 'dragon').map(([, n]) => n);
  assert.equal(others.length, 7);
  const mean = others.reduce((a, b) => a + b, 0) / others.length;
  for (const n of others) assert.ok(Math.abs(n / mean - 1) < 0.1, `kinds even: ${[...counts]}`);
  const ratio = mean / (counts.get('dragon') ?? 0);
  assert.ok(ratio > 10 && ratio < 14.5, `the dragon 1 to ${ratio.toFixed(1)}: ${[...counts]}`);
});
