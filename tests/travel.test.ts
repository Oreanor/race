import { test } from 'node:test';
import assert from 'node:assert/strict';
import { apronsFromFeatures, hubsFromFeatures, hubAt, kilometres, nearestHub, planeStands, ticketPrice, TARIFF, type Hub } from '../src/game/Travel.ts';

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

test('planes stand on the biggest aprons of a nearby airport, two on each; none at a far one', () => {
  const square = (lng: number, lat: number, m: number, cls = 'apron') => {
    const dx = m / (111_320 * Math.cos(lat * Math.PI / 180)), dy = m / 110_540;
    return { geometry: { type: 'Polygon', coordinates: [[[lng, lat], [lng + dx, lat], [lng + dx, lat + dy], [lng, lat + dy], [lng, lat]]] }, properties: { class: cls } };
  };
  const aprons = apronsFromFeatures([
    square(-9.135, 38.770, 300), square(-9.130, 38.772, 200), square(-9.128, 38.775, 100),
    square(-9.129, 38.771, 20), // a helipad: too small
    square(-9.131, 38.773, 400, 'runway'),
  ]);
  assert.equal(aprons.length, 3);
  const lisbonAirport: Hub = { id: 'airport:lis', kind: 'airport', position: [-9.1342, 38.7742] };
  const far: Hub = { id: 'airport:far', kind: 'airport', position: [-8.0, 38.0] };
  const stands = planeStands([-9.14, 38.77], [lisbonAirport, far], aprons);
  assert.equal(stands.length, 4);
  // on the two biggest aprons, the 100 m one left empty
  const biggest = aprons.filter((a) => a.area > 30_000).map((a) => a.id);
  assert.ok(stands.every((s) => biggest.some((id) => s.id.includes(id))), JSON.stringify(stands));
  assert.ok(Math.abs(metersApart(stands[0].position, stands[1].position) - 22) < 0.5);
  assert.deepEqual(planeStands([-9.14, 38.77], [lisbonAirport], aprons), stands, 'the same stands every time');
  // an airport with no apron in the data: by its label
  assert.equal(planeStands([-8.0, 38.0], [far], aprons).length, 2);
  assert.equal(planeStands([-9.6, 38.77], [lisbonAirport], aprons).length, 0, 'too far from the airport');
});

const metersApart = (a: [number, number], b: [number, number]) => kilometres(a, b) * 1000;
