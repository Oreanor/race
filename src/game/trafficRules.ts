import { placeZone } from '../world3d/placeTime.ts';

/** Which side of the road they keep to: +1 the right, -1 the left. */
export type RoadSide = 1 | -1;

// Time zones whose country drives on the left. A zone never spans two sides, and the lookup is
// the one the clock uses already.
const LEFT = new Set(`
Europe/London Europe/Belfast Europe/Dublin Europe/Jersey Europe/Guernsey Europe/Isle_of_Man Europe/Malta
Asia/Nicosia Asia/Famagusta Asia/Tokyo Asia/Kolkata Asia/Calcutta Asia/Karachi Asia/Dhaka Asia/Kathmandu Asia/Katmandu Asia/Thimphu Asia/Colombo
Asia/Bangkok Asia/Kuala_Lumpur Asia/Kuching Asia/Singapore Asia/Jakarta Asia/Pontianak Asia/Makassar Asia/Jayapura Asia/Brunei
Asia/Dili Asia/Hong_Kong Asia/Macau
Indian/Maldives Indian/Mauritius Indian/Mahe Indian/Christmas Indian/Cocos
Pacific/Auckland Pacific/Chatham Pacific/Fiji Pacific/Tongatapu Pacific/Apia Pacific/Port_Moresby Pacific/Bougainville Pacific/Guadalcanal
Pacific/Tarawa Pacific/Enderbury Pacific/Kanton Pacific/Kiritimati Pacific/Nauru Pacific/Funafuti Pacific/Rarotonga Pacific/Niue
Pacific/Fakaofo Pacific/Norfolk Pacific/Pitcairn
Africa/Johannesburg Africa/Maseru Africa/Mbabane Africa/Windhoek Africa/Gaborone Africa/Harare Africa/Lusaka Africa/Blantyre Africa/Maputo
Africa/Dar_es_Salaam Africa/Nairobi Africa/Kampala
Atlantic/St_Helena Atlantic/Stanley Atlantic/Bermuda
America/Jamaica America/Nassau America/Cayman America/Barbados America/Port_of_Spain America/Guyana America/Paramaribo America/Antigua
America/Dominica America/Grenada America/St_Kitts America/St_Lucia America/St_Vincent America/Anguilla America/Montserrat America/Tortola
America/Grand_Turk America/St_Thomas
`.trim().split(/\s+/));

export function roadSideAt(lat: number, lng: number): RoadSide {
  const zone = placeZone(lat, lng);
  return LEFT.has(zone) || zone.startsWith('Australia/') ? -1 : 1;
}

/** How often each is met on the road, 1 for an ordinary one. Supercars are a sight, the film cars a rare joke. */
const SHARE: Record<string, number> = {
  '17': 3, '29': 3, '25': 3, '24': 2, '15': 2, '28': 1.6, '10': 2, '19': 1, '04': 1.2,
  '02': 0.4, '08': 0.4, '26': 0.5, '03': 0.5, '18': 0.3, '20': 0.4, '09': 0.6, '16': 0.6, '21': 0.2,
  '01': 0.15, '05': 0.15, '11': 0.12, '22': 0.15, '23': 0.12, '14': 0.08, '06': 0.04, '07': 0.04,
};

/** One of `cars` for `roll` (0…1), each as often as it is met: the same roll picks the same car for everybody. */
export function commonCar<T extends { id: string }>(cars: readonly T[], roll: number): T {
  let left = roll * cars.reduce((sum, car) => sum + (SHARE[car.id] ?? 1), 0);
  for (const car of cars) if ((left -= SHARE[car.id] ?? 1) < 0) return car;
  return cars[cars.length - 1];
}
