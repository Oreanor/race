import './register-game.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';

const { JOB_KINDS, jobKind, jobSeed, tileJobs } = await import('../src/game/jobs/jobBoard.ts');
const { Jobs } = await import('../src/game/jobs/Jobs.ts');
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

function grid(tile) {
  const [z, x, y] = tile.split('/').map(Number);
  const [cornerX, cornerY] = tileCorner({ z, x, y }), span = tileSpan(z);
  const west = lngFromMercator(cornerX), east = lngFromMercator(cornerX + span);
  const north = latFromMercator(cornerY), south = latFromMercator(cornerY - span);
  // a grid of streets every eighth of the tile, both ways, off the cells' edges
  const roads = [];
  for (let i = 0; i < 8; i++) {
    const lng = west + (east - west) * (i + 0.5) / 8, lat = south + (north - south) * (i + 0.5) / 8;
    roads.push({ properties: { class: 'minor' }, geometry: { type: 'LineString', coordinates: [[lng, south], [lng, north]] } });
    roads.push({ properties: { class: 'minor' }, geometry: { type: 'LineString', coordinates: [[west, lat], [east, lat]] } });
  }
  return { roads, west, east, north, south };
}

test("a tile's jobs lie on its roads in their cells, with ids the server takes", () => {
  const tile = '14/7808/6190';
  const { roads, west, east, north, south } = grid(tile);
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

test('job search can reach the seventh candidate and reuses roads until the tile revision changes', () => {
  const { west, east, north, south } = grid('14/7808/6190');
  const position = [(west + east) / 2, (south + north) / 2];
  const taken = new Set();
  let reads = 0;
  const world = {
    options: { zoom: 14 }, revision: 1, hasTile: () => true,
    featuresOf(key) { reads++; return grid(key).roads; },
  };
  const service = new Jobs({ settings: { skin: 'original' }, map: { world }, vehicle: { position }, board: { isTaken: id => taken.has(id) } });
  const seen = [];
  const match = service.nearestJob('fire', job => seen.push(job) === 7);
  assert.ok(match);
  assert.equal(match, seen[6]);
  const first = reads;
  taken.add(seen[0].id);
  assert.equal(service.nearestJob('fire'), seen[1]);
  taken.clear();
  assert.equal(service.nearestJob('fire'), seen[0]);
  assert.equal(reads, first);
  world.revision++;
  assert.equal(service.nearestJob('fire').id, seen[0].id);
  assert.ok(reads > first);
});

test('empty fire searches reuse one-pane probes until a tile or building style changes', () => {
  const { west, east, north, south } = grid('14/7808/6190');
  const position = [(west + east) / 2, (south + north) / 2];
  const world = { options: { zoom: 14 }, revision: 1, hasTile: () => true, featuresOf: key => grid(key).roads };
  let probes = 0;
  const settings = { skin: 'original' };
  const jobs = new Jobs({
    settings, vehicle: { position }, mode: 'roam', wanted: {}, dialogOpen: () => false, canFightFires: () => true,
    board: { isTaken: () => false, onMission: () => false },
    map: { world, fireFacadesNear(_at, _radius, limit) { assert.equal(limit, 1); probes++; return null; } },
  });
  jobs.updateFire();
  const first = probes;
  assert.ok(first > 0);
  for (let i = 0; i < 60; i++) jobs.updateFire();
  assert.equal(probes, first);
  world.revision++;
  jobs.updateFire();
  settings.skin = 'different';
  jobs.updateFire();
  assert.equal(probes, first * 3);
});
