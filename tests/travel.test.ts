import { test } from 'node:test';
import assert from 'node:assert/strict';
import { baseKind, basesFromFeatures, hubsFromFeatures, hubAt, kilometres, militaryStands, nearestHub, ticketPrice, TARIFF } from '../src/game/Travel.ts';

const lisbon: [number, number] = [-9.14517, 38.71923];
const newYork: [number, number] = [-73.98548, 40.75803];

test('price is kilometres times the tariff, flying costs more than train, train more than sailing', () => {
  const km = kilometres(lisbon, newYork);
  assert.ok(km > 5300 && km < 5500, String(km));
  assert.equal(ticketPrice(lisbon, newYork, 'port'), Math.round(km * TARIFF.port));
  assert.ok(ticketPrice(lisbon, newYork, 'station') > ticketPrice(lisbon, newYork, 'port'));
  assert.ok(ticketPrice(lisbon, newYork, 'airport') > ticketPrice(lisbon, newYork, 'station'));
  assert.equal(ticketPrice(lisbon, lisbon, 'port'), 50, 'minimum fare');
});

test('hubs: public airports, ferry terminals and railway stations; private strips, marinas, halts ignored; duplicates merged', () => {
  const point = (lng: number, lat: number, properties: Record<string, unknown>) => ({ geometry: { type: 'Point', coordinates: [lng, lat] }, properties });
  const hubs = hubsFromFeatures(
    [point(-9.1342, 38.7742, { class: 'international', iata: 'LIS' }), point(-9.1343, 38.7743, { class: 'international', iata: 'LIS' }), point(-9.0, 38.6, { class: 'private' })],
    [
      point(-9.1, 38.7, { class: 'ferry_terminal', subclass: 'ferry_terminal' }),
      point(-9.2, 38.69, { class: 'harbor', subclass: 'marina' }),
      point(-9.133, 38.714, { class: 'railway', subclass: 'station' }),
      point(-9.1331, 38.7141, { class: 'railway', subclass: 'station' }),
      point(-9.14, 38.72, { class: 'railway', subclass: 'halt' }),
      point(-9.15, 38.73, { class: 'railway', subclass: 'tram_stop' }),
      point(-9.16, 38.74, { class: 'aerialway', subclass: 'station' }),
    ],
  );
  assert.deepEqual(hubs.map((h) => h.kind).sort(), ['airport', 'port', 'station']);
  assert.equal(hubAt([-9.1345, 38.7744], hubs)?.kind, 'airport');
  assert.equal(hubAt([-9.2, 38.69], hubs), null);
  assert.equal(hubAt([-9.133, 38.714], hubs)?.kind, 'station');
  assert.equal(nearestHub([-9.1, 38.701], hubs)?.hub.kind, 'port');
});

test('jets and tanks stand in groups on the military bases nearby; none at the airports or far away', () => {
  const square = (lng: number, lat: number, m: number, cls = 'military') => {
    const dx = m / (111_320 * Math.cos(lat * Math.PI / 180)), dy = m / 110_540;
    return { geometry: { type: 'Polygon', coordinates: [[[lng, lat], [lng + dx, lat], [lng + dx, lat + dy], [lng, lat + dy], [lng, lat]]] }, properties: { class: cls } };
  };
  const bases = basesFromFeatures([
    square(-9.135, 38.770, 300), // an airbase: 90 000 m²
    square(-9.125, 38.772, 80), // a barracks: 6 400 m²
    square(-9.129, 38.771, 30), // a guard post: too small
    square(-9.131, 38.773, 400, 'residential'),
  ]);
  assert.equal(bases.length, 2);
  const ids = { jet: 'jet', tank: 'tank' };
  const stands = militaryStands([-9.14, 38.77], bases, ids);
  for (const base of bases) {
    const on = stands.filter((s) => s.id.includes(base.id));
    const kind = baseKind(base);
    assert.deepEqual(on.map((s) => s.carId), kind === 'jet' ? ['jet', 'jet'] : ['tank', 'tank', 'tank'], 'one kind per base');
    assert.ok(Math.abs(metersApart(on[0].position, on[1].position) - (kind === 'jet' ? 22 : 12)) < 0.5);
  }
  assert.deepEqual(militaryStands([-9.14, 38.77], bases, ids), stands, 'the same stands every time');
  assert.equal(militaryStands([-9.6, 38.77], bases, ids).length, 0, 'too far from any base');
});

test('jets take the big bases, tanks the small', () => {
  const share = (area: number) => {
    const bases = Array.from({ length: 2000 }, (_, i) => {
      const position: [number, number] = [-9 + (i % 50) * 0.0137, 38 + Math.floor(i / 50) * 0.0113];
      return { id: `base:${position[0].toFixed(4)},${position[1].toFixed(4)}`, position, area };
    });
    return bases.filter((b) => baseKind(b) === 'jet').length / bases.length;
  };
  assert.ok(share(10_000) < 0.03, 'a barracks almost never has jets');
  assert.ok(Math.abs(share(50_000) - 0.5) < 0.05, 'a middling base by even odds');
  assert.ok(share(200_000) > 0.95, 'a big base almost always has jets');
});

const metersApart = (a: [number, number], b: [number, number]) => kilometres(a, b) * 1000;
