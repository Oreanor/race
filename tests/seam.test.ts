import assert from 'node:assert/strict';
import test from 'node:test';
import { groundRoadLines } from '../src/world3d/tiles/worldTile.ts';
import type { RoadWay } from '../src/world3d/tiles/roadNetwork.ts';

function way(id: number, x: number, y: number, end = 4096, level = 0): RoadWay {
  return { lines: [[{ x, y }, { x: end, y }]], source: 'secondary:' + id, level, foot: false, bridge: false };
}

for (const end of [4096, 4200]) test('crossing at ' + end + ' uses both arms and a common midpoint', () => {
  const local = new Map([[1, way(7, 4000, 1000, end)], [2, way(8, 4000, 2000, 4050)]]);
  const extra = new Map([[3, way(7, 4300, 1003)], [4, way(8, 4300, 1001)]]);
  const joined = groundRoadLines(local, extra, new Map(), 4096, 4);
  assert.deepEqual(joined.get(1), [[{ x: 4000, y: 1000 }, { x: 4096, y: 1001.5 }, { x: 4300, y: 1003 }]]);
  assert.deepEqual(joined.get(2), local.get(2)!.lines);
  assert.equal(local.get(1)!.lines[0][1].x, end);
});

test('a ground-only plan cannot shorten a buffered turn to the part inside the solver window', () => {
  const road = way(7, -5, 14);
  road.lines = [[{x:-5,y:14}, {x:1,y:-3}, {x:-15,y:-24}].map(p => ({x:p.x,y:2048+p.y}))];
  const plan = new Map([[1, {decks:[], rest:[[{x:0,y:2048},{x:1,y:2045},{x:0,y:2044}]]}]]);
  const joined = groundRoadLines(new Map([[1,road]]), new Map(), plan, 4096, 4);
  assert.deepEqual(joined.get(1), road.lines);
});

test('one continuation cannot attract two approaches, a different level or a distant copy', () => {
  const local = new Map([[1, way(1, 4000, 1000)], [2, way(2, 4000, 1004)]]);
  const extra = new Map([[3, way(3, 4300, 1003)], [4, way(1, 4300, 995)], [5, way(1, 4300, 1000, 4096, 1)]]);
  const joined = groundRoadLines(local, extra, new Map(), 4096, 4);
  assert.deepEqual(joined.get(1), local.get(1)!.lines);
  assert.equal(joined.get(2)![0][1].y, 1003.5);
});
