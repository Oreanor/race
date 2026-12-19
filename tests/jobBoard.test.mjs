import './register-game.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';

const { JOB_KINDS, jobKind, jobSeed, tileJobs } = await import('../src/game/jobs/jobBoard.ts');
const { sharedKind } = await import('../src/game/events/Missions.ts');
const { SHARED_MISSION_ID } = await import('../src/net/protocol.ts');
const { tileCorner, tileSpan, latFromMercator, lngFromMercator } = await import('../src/world3d/mercator.ts');

test('the special cars\' jobs stand on the board the same for everybody, every kind about as often', () => {
  const counts = new Map();
  for (let x = 7800; x < 7830; x++) for (let y = 6180; y < 6200; y++) for (let slot = 0; slot < 16; slot++) {
    const kind = jobKind(x, y, slot);
    counts.set(kind, (counts.get(kind) ?? 0) + 1);
  }
  const total = 30 * 20 * 16;
  for (const kind of JOB_KINDS) assert.ok(Math.abs(counts.get(kind) / total - 1 / JOB_KINDS.length) < 0.03, kind);
  assert.equal(jobKind(7808, 6190, 3), jobKind(7808, 6190, 3));
  assert.equal(jobSeed(7808, 6190, 3), jobSeed(7808, 6190, 3));
  // its own draw, not the missions' over again
  let same = 0;
  for (let slot = 0; slot < 16; slot++) if (jobSeed(7808, 6190, slot) % 8 === ['arena', 'race', 'delivery', 'collect', 'invasion', 'ufo', 'future', 'dragon'].indexOf(sharedKind(7808, 6190, slot))) same++;
  assert.ok(same < 8);
});

test('a tile\'s jobs lie on its roads in their cells, with ids the server takes', () => {
  const tile = '14/7808/6190';
  const [cornerX, cornerY] = tileCorner({ z: 14, x: 7808, y: 6190 }), span = tileSpan(14);
  const west = lngFromMercator(cornerX), east = lngFromMercator(cornerX + span);
  const north = latFromMercator(cornerY), south = latFromMercator(cornerY - span);
  // a grid of streets every eighth of the tile, both ways, off the cells' edges
  const roads = [];
  for (let i = 0; i < 8; i++) {
    const lng = west + (east - west) * (i + 0.5) / 8, lat = south + (north - south) * (i + 0.5) / 8;
    roads.push({ properties: { class: 'minor' }, geometry: { type: 'LineString', coordinates: [[lng, south], [lng, north]] } });
    roads.push({ properties: { class: 'minor' }, geometry: { type: 'LineString', coordinates: [[west, lat], [east, lat]] } });
  }
  const jobs = tileJobs(tile, roads);
  assert.equal(jobs.length, 16);
  assert.equal(tileJobs(tile, roads), jobs, 'worked out once per tile');
  for (const job of jobs) {
    assert.match(job.id, SHARED_MISSION_ID);
    const slot = Number(job.id.split(':')[3]);
    const cellWest = west + (slot % 4) * (east - west) / 4, cellSouth = south + Math.floor(slot / 4) * (north - south) / 4;
    assert.ok(job.position[0] >= cellWest && job.position[0] < cellWest + (east - west) / 8, job.id);
    assert.ok(job.position[1] >= cellSouth && job.position[1] < cellSouth + (north - south) / 8, job.id);
  }
});
