import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SIGN_KINDS, signKind, type PoiFeature } from '../src/game/poi.ts';
import { MESSAGES } from '../src/i18n/messages.ts';
import { latFromMercator, lngFromMercator } from '../src/world3d/mercator.ts';
import { SIGN_COLORS } from '../src/world3d/map/businessSigns.ts';
import { planStreets } from '../src/world3d/tiles/streetscape.ts';
import { SIGN_SURFACE, entrySignFits, fasciaCenter, roofSign, signBottom, signFronts } from '../src/world3d/tiles/frontageSigns.ts';
import { doorSteps, SIGNED_ENTRY, SIGN_HEADROOM, STEP_RISE } from '../src/world3d/tiles/doorSteps.ts';
import { buildWorldTile } from '../src/world3d/tiles/worldTile.ts';
import { unpackHouses } from '../src/world3d/tiles/housePack.ts';

const xy = (x: number, z: number) => [lngFromMercator(x), latFromMercator(-z)];
const poi: PoiFeature = { geometry: { type: 'Point', coordinates: xy(48, 48) }, properties: { class: 'bank' } };
const wall = { fp: 0, ax: 40, az: 50, bx: 60, bz: 50, nx: 0, nz: 1, length: 20,
  facadeLength: 20, top: 12, base: 0, street: true, windows: true };

test('only street businesses have short, localised sign copy in their map colour', () => {
  const css = readFileSync('src/app/globals.css', 'utf8');
  for (const kind of SIGN_KINDS) {
    assert.ok(css.includes(`.map-label-chip.is-${kind}{--chip:${SIGN_COLORS[kind]}}`));
    for (const messages of Object.values(MESSAGES)) assert.match(messages[`sign.${kind}`], /^[A-ZА-ЯЁ ]{3,12}$/u);
  }
  assert.equal(MESSAGES.ru['sign.fuel'], 'АЗС');
  assert.equal(signKind({ class: 'car', subclass: 'car_repair' }), 'repair');
  assert.equal(signKind({ class: 'car', subclass: 'car' }), 'dealer');
  assert.equal(signKind({ class: 'lodging', subclass: 'hotel' }), 'hotel');
  for (const [cls, sub] of [['museum', 'museum'], ['bank', 'atm'], ['fuel', 'charging_station'],
    ['hospital', 'clinic'], ['police', 'police'], ['lodging', 'hostel'], ['parking', 'parking']])
    assert.equal(signKind({ class: cls, subclass: sub }), null);
});

test('a sign belongs to one unobstructed street front of the containing building', () => {
  const candidates = [wall, { ...wall, street: false, az: 48 }, { ...wall, fp: 1 }, { ...wall, az: 64, bz: 64 }];
  const pieces = candidates.map(wall => ({ wall, t0: 0, t1: 1 }));
  const select = (owners: number[], visible: boolean) => signFronts([poi, poi], [0, 0], 100,
    () => owners, pieces, (_x, _z, _nx, _nz, clearView) => !!clearView && visible);
  assert.deepEqual([...select([0], true)], [[wall, 'bank']]);
  assert.equal(select([0], false).size, 0);
  assert.equal(select([], true).size, 0);
  assert.equal(select([0, 1], true).size, 0);
  assert.equal(signFronts([poi], [0, 0], 100, () => [0], [{ wall, t0: .1, t1: 1 }], () => true).size, 0);
  for (const location of [{ level: -1 }, { level: 2 }, { indoor: 'yes' }]) {
    const inside = { ...poi, properties: { ...poi.properties, ...location } };
    assert.equal(signFronts([inside], [0, 0], 100, () => [0], pieces, () => true).size, 0);
  }
});

test('a nearby road behind another house does not make a courtyard eligible', () => {
  const line = { properties: { class: 'residential' }, geometry: { type: 'LineString', coordinates: [xy(10, 65), xy(90, 65)] } };
  const block = { properties: {}, geometry: { type: 'Polygon', coordinates:
    [[xy(39, 54), xy(61, 54), xy(61, 58), xy(39, 58), xy(39, 54)]] } };
  const streets = planStreets([0, 0], 100, 1, { transportation: [line], building: [block] });
  assert.equal(streets.facesStreet(50, 50, 0, 1, true), false);
  assert.equal(streets.facesStreet(75, 50, 0, 1, true), true);
  assert.equal(streets.facesStreet(75, 50, 0, -1, true), false);
});

test('sign and entrance share the middle bay and leave room for the lintel', () => {
  assert.ok(roofSign('hotel', 19) && roofSign('repair', 6) && !roofSign('bank', 19));
  assert.equal(fasciaCenter(4.28, 5), null);
  assert.equal(fasciaCenter(4, 6), 5);
  assert.ok(entrySignFits(2, 2.5, 3.5, 0, 0));
  assert.ok(!entrySignFits(1, 4, 3.5, 0, 0));
  assert.ok(!entrySignFits(3, 3, 2.7, 0, 0));
  assert.ok(!entrySignFits(3, 3, 3.5, 0, .3));
  const rowStep = 1.96 + SIGN_HEADROOM + STEP_RISE;
  assert.ok(entrySignFits(4, 3, rowStep, 0, 0));
  assert.ok(Math.abs(signBottom(.4, 4.2, -.1) - (.4 - .42 + STEP_RISE + 2.5 + .16)) < .001);
  const steps = doorSteps({ rgb: [105, 121, 164], nx: 0, nz: 127, style: [1, .3, 12], cols: 4, colW: 3,
    rowStep, foot0: 0, u0: 0, u1: 4, slope: 0, signed: true });
  assert.ok(steps.some(s => s.col === 2 && s.mask === 27));
});

test('a shop walk reaches a real footway without crossing traffic, another building, water or street furniture', () => {
  const line = (z: number, props = {}) => ({ properties: { class: 'path', subclass: 'footway', ...props },
    geometry: { type: 'LineString', coordinates: [xy(10, z), xy(90, z)] } });
  const block = { properties: {}, geometry: { type: 'Polygon', coordinates:
    [[xy(39, 51), xy(61, 51), xy(61, 52), xy(39, 52), xy(39, 51)]] } };
  const streets = (props = {}) => planStreets([0, 0], 100, 1, { transportation: [line(53)], ...props });
  const walk = (s: ReturnType<typeof planStreets>) => s.entranceWalk(50, 50, 0, 1, 1.8);
  const open = streets();
  const landing = walk(open)!;
  assert.ok(landing.z > 52.56 && landing.z < 53);
  assert.equal(landing.half, .9);
  assert.equal(open.entranceWalk(50, 50, 0, -1, 1.8), null);
  open.reserveLine([49, 51], [51, 51], .2);
  assert.equal(walk(open), null);
  assert.equal(walk(streets({ building: [block] })), null);
  assert.equal(walk(streets({ water: [block] })), null);
  for (const props of [{ brunnel: 'bridge' }, { surface: 'unpaved' }, { subclass: 'steps' }, { level: 1 }])
    assert.equal(walk(streets({ transportation: [line(53, props)] })), null);
  assert.equal(walk(streets({ transportation: [line(58)] })), null);
  assert.equal(walk(streets({ transportation: [line(53), line(51, { class: 'minor', subclass: '' })] })), null);
});

test('a fire apron covers all gates but stops before traffic, obstructions and steep ground', () => {
  const street = { properties: { class: 'minor' },
    geometry: { type: 'LineString', coordinates: [xy(10, 57), xy(90, 57)] } };
  const site = planStreets([0, 0], 100, 1, { transportation: [street] });
  const pad = site.forecourt(50, 50, 0, 1, 18.6, () => 0)!;
  assert.equal(pad.half, 9.3);
  assert.ok(pad.z > 50 && pad.z < 57);
  assert.equal(site.forecourt(50, 50, 0, 1, 4.65, (_, z) => z), null);
  site.reserveLine([49, 51], [51, 51], .2);
  assert.equal(site.forecourt(50, 50, 0, 1, 4.65, () => 0), null);
  const path = { properties: { class: 'path', subclass: 'footway' },
    geometry: { type: 'LineString', coordinates: [xy(10, 49), xy(90, 57)] } };
  const skew = planStreets([0, 0], 100, 1, { transportation: [path] });
  const edge = skew.forecourt(50, 50, 0, 1, 4.65, () => 0)!;
  assert.ok(edge.z >= 52.75 && edge.z <= 53.3);
});

test('Coimbra has signed shop doors and roof signs, all in the near facade batch', () => {
  const bytes = readFileSync('tests/fixtures/coimbra-14-7808-6190.pbf');
  const { buildings } = buildWorldTile(Uint8Array.from(bytes).buffer, { x: 7808, y: 6190, z: 14 },
    { grid: 32, chunks: 4, dem: null, inset: 0, region: 'Portugal' });
  let entrances = 0, roof = 0, boards = 0;
  for (const chunk of buildings.chunks) {
    const c = unpackHouses(chunk);
    for (const q of chunk.wallQuads ?? []) if (c.facade[q * 3 + 2] & SIGNED_ENTRY) entrances++;
    for (let i = 0; i < c.win.length / 4; i++) {
      if (c.win[4 * i] >= 0 || c.win[4 * i + 2] !== SIGN_SURFACE) continue;
      assert.ok(c.winSize[4 * i] > 1.8);
      assert.ok(SIGN_KINDS[c.winSize[4 * i + 1]]);
      if (-c.win[4 * i] & 1) {
        if (c.facade[3 * (i + 4) + 2] > .15) roof++;
        boards++;
      }
      i += 7;
    }
  }
  assert.ok(roof > 0 && boards > roof);
  assert.equal(boards, entrances, 'every sign including a roof sign has a public entrance');
});
