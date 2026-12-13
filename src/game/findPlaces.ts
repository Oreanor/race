import type { City } from '../config/vehicle.config.ts';
import { getLang } from '../i18n/index.ts';
import { asset } from '../config/basePath.ts';

const REGION: Record<string, string> = {
  pt: 'Portugal',
  us: 'United States',
  jp: 'Japan',
  fr: 'France',
  gb: 'United Kingdom',
  es: 'Spain',
  it: 'Italy',
};

export type PlaceHit = {
  lat?: string;
  lon?: string;
  name?: string;
  /** what the place is: city, village, road, peak… */
  addresstype?: string;
  type?: string;
  address?: {
    city?: string;
    town?: string;
    village?: string;
    municipality?: string;
    county?: string;
    state?: string;
    region?: string;
    country?: string;
    country_code?: string;
  };
};

type Lang = 'en' | 'pt' | 'ru';
type Kind = 'city' | 'town' | 'village' | 'hamlet' | 'municipality' | 'district' | 'county' | 'region' | 'country' | 'road' | 'peak' | 'island' | 'airport' | 'place';
const KIND_OF: Record<string, Kind> = {
  city: 'city', town: 'town', village: 'village', hamlet: 'hamlet', isolated_dwelling: 'hamlet', locality: 'hamlet',
  municipality: 'municipality', suburb: 'district', quarter: 'district', neighbourhood: 'district', city_district: 'district', district: 'district', borough: 'district',
  county: 'county', state: 'region', region: 'region', province: 'region', state_district: 'region', country: 'country',
  road: 'road', peak: 'peak', island: 'island', islet: 'island', aerodrome: 'airport',
};
const KIND_NAME: Record<Lang, Record<Kind, string>> = {
  en: { city: 'City', town: 'Town', village: 'Village', hamlet: 'Hamlet', municipality: 'Municipality', district: 'District', county: 'County', region: 'Region', country: 'Country', road: 'Street', peak: 'Peak', island: 'Island', airport: 'Airport', place: 'Place' },
  pt: { city: 'Cidade', town: 'Vila', village: 'Aldeia', hamlet: 'Lugar', municipality: 'Município', district: 'Bairro', county: 'Distrito', region: 'Região', country: 'País', road: 'Rua', peak: 'Pico', island: 'Ilha', airport: 'Aeroporto', place: 'Local' },
  ru: { city: 'Город', town: 'Город', village: 'Деревня', hamlet: 'Посёлок', municipality: 'Муниципалитет', district: 'Район', county: 'Округ', region: 'Регион', country: 'Страна', road: 'Улица', peak: 'Вершина', island: 'Остров', airport: 'Аэропорт', place: 'Место' },
};

/** How wide an area is: New York the state wraps New York the city, São Paulo the state wraps the municipality. */
const WIDTH: Partial<Record<Kind, number>> = { municipality: 1, county: 2, region: 3 };

/** Rough distance in km, enough to tell "the same place twice" from "another place". */
function kmApart(a: [number, number], b: [number, number]) {
  const dx = (a[0] - b[0]) * Math.cos(((a[1] + b[1]) / 2) * Math.PI / 180);
  return Math.hypot(dx, a[1] - b[1]) * 111;
}

/**
 * Drops hits that are the same place again with a nuance: the area named
 * after a town found in it, or the same name a few km off. Two towns sharing
 * a name in different states both stay.
 */
function withoutEchoes(rows: PlaceHit[]): PlaceHit[] {
  const nameOf = (row: PlaceHit) => (row.name || row.address?.city || row.address?.town || row.address?.village || row.address?.municipality || '').toLowerCase();
  const kindOf = (row: PlaceHit) => KIND_OF[row.addresstype ?? ''] ?? KIND_OF[row.type ?? ''];
  const at = (row: PlaceHit): [number, number] => [Number(row.lon), Number(row.lat)];
  const wraps = (area: PlaceHit, town: PlaceHit) => {
    const name = nameOf(area);
    const parents = [town.address?.municipality, town.address?.county, town.address?.state, town.address?.region];
    const width = (row: PlaceHit) => WIDTH[kindOf(row) as Kind] ?? 0;
    return area !== town && width(area) > width(town)
      && parents.some(part => part?.toLowerCase() === name)
      && (area.address?.country_code ?? '') === (town.address?.country_code ?? '');
  };
  const kept: PlaceHit[] = [];
  for (const row of rows) {
    const name = nameOf(row);
    if (!name) continue;
    // an area wrapping a town of its own name: the town is what was meant
    if (rows.some(town => nameOf(town) === name && wraps(row, town))) continue;
    if (kept.some(other => nameOf(other) === name && kmApart(at(other), at(row)) < 5)) continue;
    kept.push(row);
  }
  return kept;
}

export function placesFromSearch(rows: PlaceHit[], lang: Lang = 'en'): City[] {
  const places: City[] = [];
  for (const row of withoutEchoes(rows)) {
    const lat = Number(row.lat);
    const lng = Number(row.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    const address = row.address ?? {};
    const name = row.name || address.city || address.town || address.village || address.municipality;
    if (!name) continue;
    const code = (address.country_code || '').toLowerCase();
    const country = REGION[code] || address.country || '';
    // what it is and where: "Village · Lamego, Viseu"
    const kindKey = KIND_OF[row.addresstype ?? ''] ?? KIND_OF[row.type ?? ''];
    const kind = kindKey ? KIND_NAME[lang][kindKey] : '';
    const parents = [address.city, address.town, address.village, address.municipality, address.county, address.state ?? address.region]
      .filter((part): part is string => Boolean(part) && part !== name)
      .filter((part, index, list) => list.indexOf(part) === index);
    if (address.country && !parents.includes(address.country)) parents.push(address.country);
    const area = parents.length ? parents.join(', ') : address.country ?? '';
    const note = kind ? [kind, area].filter(Boolean).join(' · ') : [address.state, address.country].filter(Boolean).join(' · ');
    places.push({ name, country, coords: [lng, lat], heading: 0, road: '', note });
  }
  return places.slice(0, 6);
}

export async function findPlaces(query: string, signal: AbortSignal): Promise<City[]> {
  const response = await fetch(asset(`/api/places?q=${encodeURIComponent(query)}&lang=${getLang()}`), { signal });
  if (!response.ok) throw new Error('search failed');
  const rows = await response.json() as City[];
  return Array.isArray(rows) ? rows.filter(place => place?.name && Array.isArray(place.coords) && place.coords.length === 2) : [];
}
