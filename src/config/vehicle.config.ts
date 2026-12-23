import { FIGHTER_ID, FIGHTER_MAX_SPEED, FIGHTER_PAINT, FIGHTER_PATH } from '../game/Fighter.ts';
import { LIZARD_ID, LIZARD_LENGTH, LIZARD_PATH, LIZARD_SPEED, SPIDER_ID, SPIDER_LENGTH, SPIDER_PAINT, SPIDER_PATH, SPIDER_SPEED } from '../game/Spider.ts';
import { SAUCER_ID, SAUCER_MASS, SAUCER_PATH, SAUCER_RADIUS, SAUCER_SPEED, TIME_MACHINE_ID, TIME_MACHINE_SPEED } from '../game/Saucer.ts';
import { BATTLE_TANK_ID, BATTLE_TANK_PATH, BATTLE_TANK_SPEED, trackedOf, DINO_CHASSIS, DINO_ID, DINO_LENGTH, DINO_PAINT, DINO_PATH, DRAGON_ID, DRAGON_LENGTH, DRAGON_PATH, DRAGON_FLY_MAX, MECH_ID, MILITARY_PAINT, WORM_ID, WORM_LENGTH, WORM_PATH, WORM_SPEED, TANK_ID, TANK_LENGTH, TANK_PAINT, TANK_PATH, TANK_SPEED, HUNTER_ID, HUNTER_LENGTH, HUNTER_PATH, HUNTER_SPEED, POLICE_COPTER_ID, POLICE_COPTER_PATH, POLICE_COPTER_LENGTH } from '../game/mech/MechSpec.ts';
import { t, type MessageKey } from '../i18n/index.ts';
import { ACCEL_TEST_KMH, kmhToMs, msToKmh } from '../game/units.ts';

export const vehicleConfig = { maxSpeed: 25, reverseSpeed: kmhToMs(25), acceleration: 7, braking: 12, drag: 1.7, handbrake: 22, wheelbase: 2.6 };

/** GLB cars face +X; the sim faces +north. */
const CAR_MODEL_YAW = Math.PI / 2;
export const NISSAN_NOTE_ID = '43';

export function accelSecondsTo100(acceleration: number) {
  return Math.round(kmhToMs(ACCEL_TEST_KMH) / acceleration * 10) / 10;
}

export function displayTopKmh(maxSpeedMps: number) {
  return Math.round(msToKmh(maxSpeedMps));
}

export function isWheeledCar(id: string) {
  return !isRobot(id) && id !== POLICE_COPTER_ID && id !== BATTLE_TANK_ID && id !== FIGHTER_ID && id !== SAUCER_ID;
}

/** The dragon's garage reward and the playable beasts in survival. */
export const STORY_BEAST_IDS: readonly string[] = [SPIDER_ID, LIZARD_ID, WORM_ID, DINO_ID, DRAGON_ID];

/** The visitors from the future and the mechanical beasts have electric drives. */
export function isRobot(id: string) {
  return id === MECH_ID || id === HUNTER_ID || id === TANK_ID || STORY_BEAST_IDS.includes(id);
}

/** Station wording and units. Every vehicle still uses the same reserve and pricing. */
export function stationService(id: string) {
  if (trackedOf(id)) return 'tank';
  if (id === FIGHTER_ID || id === POLICE_COPTER_ID) return 'kerosene';
  return isWheeledCar(id) ? 'fuel' : 'battery';
}

/**
 * Service cars (police, fire truck, ambulance, bus, taxi) and the hauler: never on the lot.
 * They stand parked about town; one stolen with H stays in the garage, like the fighter.
 */
export const SERVICE_IDS: ReadonlySet<string> = new Set(['09', '16', '18', '19', '20', '10', '03']);
/** Stolen at a police station, military base or kerb. */
export function isStealOnly(id: string) {
  return id === POLICE_COPTER_ID || id === FIGHTER_ID || id === BATTLE_TANK_ID || SERVICE_IDS.has(id);
}
/**
 * Sold for coins: the ordinary cars and trucks. The fighter and the battle tank are stolen off a
 * military base, the service cars off the kerb; walkers and beasts are mission rewards.
 */
export function isShopCar(id: string) {
  return isWheeledCar(id) && !SERVICE_IDS.has(id);
}

export function vehicleUnlockHint(id: string) {
  if (id === POLICE_COPTER_ID) return t('garage.stealCopter');
  return t(id === FIGHTER_ID ? 'garage.stealOnly' : SERVICE_IDS.has(id) ? 'garage.stealService' : 'garage.missionOnly');
}

/** Once on the dealership lot: a save that bought one keeps it. */
export const FORMER_SHOP_IDS: readonly string[] = [FIGHTER_ID, BATTLE_TANK_ID, ...SERVICE_IDS];
// acceleration m/s², maxSpeed m/s, mass kg, engine litres (upgradable later); fuel: tank in litres, real-world mixed consumption in litres per km (range ≈ tank / perKm)
/** Shelf order: cheapest → most expensive (see carPrice). */
const carSpecs = [
  { id: '15', name: 'VW Beetle', path: '/models/vw-bug.glb', length: 4.0, yaw: CAR_MODEL_YAW, color: '#e8c547', acceleration: 7.5, maxSpeed: kmhToMs(125), mass: 820, engine: 1.6, fuel: { tank: 40, perKm: 0.09 } },
  { id: '25', name: 'VW Golf Mk2', path: '/models/golf-mk2.glb', length: 4.0, yaw: CAR_MODEL_YAW, color: '#e8c547', acceleration: 9, maxSpeed: kmhToMs(208), mass: 960, engine: 1.8, fuel: { tank: 55, perKm: 0.085 } },
  { id: '26', name: 'Audi Sport quattro S1 E2', path: '/models/audi-quattro-87.glb', length: 4.2, yaw: CAR_MODEL_YAW, color: '#dc143c', acceleration: 19, maxSpeed: kmhToMs(250), mass: 1090, engine: 2.1, fuel: { tank: 60, perKm: 0.2 } },
  { id: '27', name: 'Datsun 280ZX Turbo', path: '/models/datsun-280zx-turbo.glb', length: 4.5, yaw: CAR_MODEL_YAW, color: '#1a3a6b', acceleration: 11, maxSpeed: kmhToMs(270), mass: 1180, engine: 2.8, fuel: { tank: 65, perKm: 0.125 } },
  { id: '02', name: 'Ford 31', path: '/models/ford-31.glb', length: 4.2, yaw: CAR_MODEL_YAW, color: '#a4b9a0', acceleration: 12, maxSpeed: kmhToMs(140), mass: 1050, engine: 3.3, fuel: { tank: 55, perKm: 0.14 } },
  { id: '17', name: 'Family Sedan', path: '/models/family-car.glb', length: 4.9, yaw: CAR_MODEL_YAW, color: '#e89bb5', acceleration: 7.5, maxSpeed: kmhToMs(140), mass: 1500, engine: 3.7, fuel: { tank: 60, perKm: 0.15 } },
  { id: '16', name: 'ГАЗ-24 Милиция', path: '/models/gaz-24-militia.glb', length: 4.73, yaw: CAR_MODEL_YAW, color: '#f2b705', acceleration: 7, maxSpeed: kmhToMs(145), mass: 1420, engine: 2.4, fuel: { tank: 55, perKm: 0.13 } },
  { id: '08', name: 'Ford 32 Tudor', path: '/models/ford-32-tudor.glb', length: 4.1, yaw: CAR_MODEL_YAW, color: '#7a2f2a', acceleration: 8, maxSpeed: kmhToMs(130), mass: 1100, engine: 3.6, fuel: { tank: 53, perKm: 0.18 } },
  { id: '10', name: 'Chevy Taxi', path: '/models/chevy-taxi.glb', length: 4.9, yaw: CAR_MODEL_YAW, color: '#f2c230', acceleration: 9, maxSpeed: kmhToMs(140), mass: 1500, engine: 3.9, fuel: { tank: 65, perKm: 0.16 } },
  { id: TIME_MACHINE_ID, name: 'ВАЗ-2108 Time Machine', path: '/models/vaz2108.glb', length: 4.0, yaw: CAR_MODEL_YAW, color: '#b9bcc0', acceleration: 8.5, maxSpeed: TIME_MACHINE_SPEED, mass: 900, engine: 1.3, fuel: { tank: 43, perKm: 0.075 } },
  { id: '03', name: 'Howler', path: '/models/howler.glb', length: 7.5, yaw: CAR_MODEL_YAW, color: '#c4b7a2', acceleration: 9.5, maxSpeed: kmhToMs(120), mass: 2400, engine: 6.2, fuel: { tank: 70, perKm: 0.3 } },
  { id: '18', name: 'Fire Truck №5', path: '/models/fire-truck-no5.glb', length: 5.5, yaw: CAR_MODEL_YAW, color: '#c62828', acceleration: 5.8, maxSpeed: kmhToMs(100), mass: 12500, engine: 8.8, fuel: { tank: 220, perKm: 0.45 } },
  { id: '20', name: 'Cadillac Ambulance', path: '/models/cadillac-ambulance.glb', length: 5.6, yaw: CAR_MODEL_YAW, color: '#f5f5f0', acceleration: 7.2, maxSpeed: kmhToMs(130), mass: 2800, engine: 5.7, fuel: { tank: 90, perKm: 0.22 } },
  { id: '19', name: 'Double Decker', path: '/models/double-decker.glb', length: 11.0, yaw: CAR_MODEL_YAW, color: '#e8a317', acceleration: 4.5, maxSpeed: kmhToMs(90), mass: 12000, engine: 7.0, fuel: { tank: 200, perKm: 0.45 } },
  { id: '09', name: 'Fleetline Police', path: '/models/fleetline-police.glb', length: 4.9, yaw: CAR_MODEL_YAW, color: '#2c3a52', acceleration: 10, maxSpeed: kmhToMs(150), mass: 1550, engine: 3.5, fuel: { tank: 60, perKm: 0.16 } },
  { id: '21', name: 'Gallardo Police', path: '/models/gallardo-police.glb', length: 4.3, yaw: CAR_MODEL_YAW, color: '#1f6feb', acceleration: 16, maxSpeed: kmhToMs(310), mass: 1500, engine: 5.2, fuel: { tank: 90, perKm: 0.2 } },
  { id: '12', name: 'Mustang 65', path: '/models/mustang-65.glb', length: 4.6, yaw: CAR_MODEL_YAW, color: '#c45c2a', acceleration: 10.5, maxSpeed: kmhToMs(190), mass: 1280, engine: 4.7, fuel: { tank: 60, perKm: 0.17 } },
  { id: '04', name: 'Toyota Supra 82', path: '/models/supra-82.glb', length: 4.6, yaw: CAR_MODEL_YAW, color: '#dc1412', acceleration: 11, maxSpeed: kmhToMs(200), mass: 1300, engine: 2.8, fuel: { tank: 61, perKm: 0.12 } },
  { id: '01', name: 'Ferrari Diaboro', path: '/models/ferrari-diaboro.glb', length: 4.2, yaw: CAR_MODEL_YAW, color: '#f1a453', acceleration: 16, maxSpeed: kmhToMs(349), mass: 1300, engine: 4.7, fuel: { tank: 45, perKm: 0.18 } },
  { id: '14', name: 'Optimus', path: '/models/optimus.glb', length: 5.8, yaw: CAR_MODEL_YAW, color: '#b71c1c', acceleration: 12, maxSpeed: kmhToMs(180), mass: 3800, engine: 14.0, fuel: { tank: 150, perKm: 0.4 } },
  { id: '13', name: 'Mustang GT 2018', path: '/models/mustang-2018.glb', length: 4.8, yaw: CAR_MODEL_YAW, color: '#1a3a6b', acceleration: 13.5, maxSpeed: kmhToMs(250), mass: 1700, engine: 5.0, fuel: { tank: 59, perKm: 0.13 } },
  // the mech: walks at one pace (MechSpec's chassis sets it), built in code from its parts
  { id: MECH_ID, name: 'Walker Mech', path: 'mech:walker', length: 4.2, yaw: 0, color: MILITARY_PAINT, acceleration: 8, maxSpeed: kmhToMs(25), maxHp: 3000, mass: 32000, engine: 20.0, fuel: { tank: 250, perKm: 0.9 } },
  { id: '05', name: 'Ford GT40', path: '/models/gt40.glb', length: 4.1, yaw: CAR_MODEL_YAW, color: '#dc1a0c', acceleration: 15, maxSpeed: kmhToMs(300), mass: 1000, engine: 4.7, fuel: { tank: 70, perKm: 0.25 } },
  { id: '06', name: 'Batmobile', path: '/models/batmobile.glb', length: 5.2, yaw: CAR_MODEL_YAW, color: '#30333a', acceleration: 17, maxSpeed: kmhToMs(320), mass: 2300, engine: 7.0, fuel: { tank: 80, perKm: 0.3 } },
  { id: '11', name: 'McLaren F1 GTR', path: '/models/mclaren-f1-gtr.glb', length: 4.4, yaw: CAR_MODEL_YAW, color: '#e8e4da', acceleration: 16.5, maxSpeed: kmhToMs(330), mass: 1050, engine: 6.1, fuel: { tank: 90, perKm: 0.2 } },
  { id: '22', name: 'Ferrari F40', path: '/models/ferrari-f40.glb', length: 4.8, yaw: CAR_MODEL_YAW, color: '#dc143c', acceleration: 15, maxSpeed: kmhToMs(324), mass: 1250, engine: 2.9, fuel: { tank: 70, perKm: 0.22 } },
  { id: '23', name: 'Ferrari LaFerrari', path: '/models/laferrari.glb', length: 4.7, yaw: CAR_MODEL_YAW, color: '#dc143c', acceleration: 18, maxSpeed: kmhToMs(350), mass: 1565, engine: 6.3, fuel: { tank: 80, perKm: 0.15 } },
  { id: '24', name: 'Lada Niva', path: '/models/lada-niva.glb', length: 3.9, yaw: CAR_MODEL_YAW, color: '#7d9a45', acceleration: 6.5, maxSpeed: kmhToMs(137), mass: 1210, engine: 1.7, fuel: { tank: 43, perKm: 0.11 } },
  { id: '28', name: 'BMW M3 E30', path: '/models/bmw-m3-e30.glb', length: 4.4, yaw: CAR_MODEL_YAW, color: '#dc143c', acceleration: 4.8, maxSpeed: kmhToMs(280), mass: 960, engine: 2.3, fuel: { tank: 60, perKm: 0.1 } },
  { id: '29', name: 'VW Passat B3', path: '/models/vw-passat-b3.glb', length: 4.5, yaw: CAR_MODEL_YAW, color: '#1a3a6b', acceleration: 4.5, maxSpeed: kmhToMs(240), mass: 1050, engine: 2.0, fuel: { tank: 65, perKm: 0.09 } },
  { id: FIGHTER_ID, name: 'Kestrel Fighter', path: FIGHTER_PATH, length: 15, yaw: 0, color: FIGHTER_PAINT, acceleration: 18, maxSpeed: FIGHTER_MAX_SPEED, maxHp: 2500, mass: 13000, engine: 0, fuel: { tank: 1200, perKm: 2.5 } },
  { id: SPIDER_ID, name: 'Spider Walker', path: SPIDER_PATH, length: SPIDER_LENGTH, yaw: 0, color: SPIDER_PAINT, acceleration: 8, maxSpeed: SPIDER_SPEED, maxHp: 2000, mass: 96000, engine: 0, fuel: { tank: 650, perKm: 1.6 } },
  { id: SAUCER_ID, name: 'Flying Saucer', path: SAUCER_PATH, length: SAUCER_RADIUS * 2, yaw: 0, color: '#bccad3', acceleration: 80, maxSpeed: SAUCER_SPEED, maxHp: 10000, mass: SAUCER_MASS, engine: 0, fuel: { tank: 1500, perKm: 2 } },
  { id: TANK_ID, name: 'Tracked Tank', path: TANK_PATH, length: TANK_LENGTH, yaw: 0, color: TANK_PAINT, acceleration: 5.2, maxSpeed: TANK_SPEED, maxHp: 6000, mass: 43000, engine: 19.2, fuel: { tank: 450, perKm: 1.25 } },
  // the machines' gunship: rotors in two rings, lasers on the nose, four rockets under the wings
  { id: POLICE_COPTER_ID, name: 'Police Helicopter', path: POLICE_COPTER_PATH, length: POLICE_COPTER_LENGTH, yaw: 0, color: '#edf2f7', acceleration: 16, maxSpeed: HUNTER_SPEED, maxHp: 1800, mass: 2800, engine: 0, fuel: { tank: 450, perKm: 1.2 } },
  { id: HUNTER_ID, name: 'Hunter', path: HUNTER_PATH, length: HUNTER_LENGTH, yaw: 0, color: '#c7ccd2', acceleration: 16, maxSpeed: HUNTER_SPEED, maxHp: 4000, mass: 14000, engine: 0, fuel: { tank: 1200, perKm: 1.8 } },
  { id: BATTLE_TANK_ID, name: 'Battle Tank', path: BATTLE_TANK_PATH, length: trackedOf(BATTLE_TANK_ID)!.length, yaw: 0, color: MILITARY_PAINT, acceleration: 6, maxSpeed: BATTLE_TANK_SPEED, maxHp: 3500, mass: 30000, engine: 12, fuel: { tank: 300, perKm: 0.9 } },
  { id: DINO_ID, name: 'Tyrexosaur Mech', path: DINO_PATH, length: DINO_LENGTH, yaw: 0, color: DINO_PAINT, acceleration: 5, maxSpeed: DINO_CHASSIS.speed, maxHp: 8000, mass: 48000, engine: 0, fuel: { tank: 500, perKm: 1.25 } },
  { id: DRAGON_ID, name: 'Purgatron', path: DRAGON_PATH, length: DRAGON_LENGTH, yaw: 0, color: DINO_PAINT, acceleration: 4, maxSpeed: DRAGON_FLY_MAX, maxHp: 64000, mass: 400000, engine: 0, fuel: { tank: 2000, perKm: 4 } },
  { id: WORM_ID, name: 'Devorator', path: WORM_PATH, length: WORM_LENGTH, yaw: 0, color: DINO_PAINT, acceleration: 6, maxSpeed: WORM_SPEED, maxHp: 14000, mass: 260000, engine: 0, fuel: { tank: 1400, perKm: 2.4 } },
  { id: LIZARD_ID, name: 'Lizard Mech', path: LIZARD_PATH, length: LIZARD_LENGTH, yaw: 0, color: DINO_PAINT, acceleration: 12, maxSpeed: LIZARD_SPEED, maxHp: 2000, mass: 28000, engine: 0, fuel: { tank: 420, perKm: 0.95 } },
  { id: '41', name: 'Haval F7 2023', path: '/models/haval-f7.glb', length: 4.62, yaw: CAR_MODEL_YAW, color: '#f3f2ef', acceleration: 7.8, maxSpeed: kmhToMs(195), mass: 1720, engine: 2.0, fuel: { tank: 56, perKm: 0.09 } },
  { id: NISSAN_NOTE_ID, name: 'Nissan Note', path: '/models/nissan-note.glb', length: 4.1, yaw: CAR_MODEL_YAW, color: '#c2c8ce', acceleration: 6.8, maxSpeed: kmhToMs(183), mass: 1182, engine: 1.6, fuel: { tank: 46, perKm: 0.066 } },
  { id: '44', name: 'Dodge Challenger SRT Hellcat', path: '/models/dodge-hellcat.glb', length: 5.02, yaw: CAR_MODEL_YAW, color: '#f12c20', acceleration: 15.5, maxSpeed: kmhToMs(320), mass: 2020, engine: 6.2, fuel: { tank: 70, perKm: 0.19 } },
];

type CarSpec = typeof carSpecs[number];
const roadPrices = carSpecs.filter(car => isWheeledCar(car.id)).map(carPrice);
const cheapestRoadPrice = Math.min(...roadPrices);
const roadPriceSpread = Math.max(1, Math.max(...roadPrices) - cheapestRoadPrice);

// Map road prices onto 1000–3000 HP in 100 HP increments.
export const cars = carSpecs.map(car => ({
  ...car,
  maxHp: car.maxHp ?? Math.round((1000 + 2000 * (carPrice(car) - cheapestRoadPrice) / roadPriceSpread) / 100) * 100,
}));

export const cities = [
  { name:'Coimbra', country:'Portugal', coords:[-8.42922,40.20805] as [number,number], heading:145, road:'Avenida Emídio Navarro' },
  { name:'Lisbon', country:'Portugal', coords:[-9.14517,38.71923] as [number,number], heading:330, road:'Avenida da Liberdade' },
  { name:'Porto', country:'Portugal', coords:[-8.61085,41.14826] as [number,number], heading:0, road:'Avenida dos Aliados' },
  { name:'Paris', country:'France', coords:[2.30764,48.86980] as [number,number], heading:295, road:'Avenue des Champs-Élysées' },
  { name:'London', country:'United Kingdom', coords:[-0.12615,51.50080] as [number,number], heading:90, road:'Bridge Street' },
  { name:'New York', country:'United States', coords:[-73.98548,40.75803] as [number,number], heading:29, road:'7th Avenue' },
  { name:'Tokyo', country:'Japan', coords:[139.70060,35.65957] as [number,number], heading:30, road:'Meiji-dori' },
];
export type City = (typeof cities)[number] & { note?: string };

/** A place that carries a built-in city's own name and lies near it: the city itself, its airport or port, a save of it. */
export function builtInCity(place: { name: string; coords?: readonly [number, number] }) {
  return cities.find((c) => c.name === place.name && (!place.coords
    || Math.hypot((c.coords[0] - place.coords[0]) * Math.cos(c.coords[1] * Math.PI / 180), c.coords[1] - place.coords[1]) < 0.5));
}

/** Name and country in the current language: built-in cities have translations, search results come already in it. */
export function placeLabel(place: { name: string; country: string; coords?: readonly [number, number] }) {
  const city = builtInCity(place);
  if (!city) return { name: place.name, country: place.country };
  return { name: t(`city.${city.name}` as MessageKey), country: t(`country.${city.country}` as MessageKey) };
}
export type Car = typeof cars[number];

const vehicleNameKeys: Partial<Record<string, Extract<MessageKey, `vehicle.${string}`>>> = {
  '17': 'vehicle.family',
  '16': 'vehicle.militia',
  '10': 'vehicle.taxi',
  [TIME_MACHINE_ID]: 'vehicle.timeMachine',
  '03': 'vehicle.howler',
  '18': 'vehicle.fireTruck',
  '20': 'vehicle.ambulance',
  '19': 'vehicle.bus',
  '09': 'vehicle.fleetlinePolice',
  '21': 'vehicle.gallardoPolice',
  '06': 'vehicle.batmobile',
  [MECH_ID]: 'vehicle.mech',
  [FIGHTER_ID]: 'vehicle.fighter',
  [SPIDER_ID]: 'vehicle.spider',
  [SAUCER_ID]: 'vehicle.saucer',
  [TANK_ID]: 'vehicle.tank',
  [HUNTER_ID]: 'vehicle.hunter',
  [POLICE_COPTER_ID]: 'vehicle.policeCopter',
  [BATTLE_TANK_ID]: 'vehicle.battleTank',
  [DINO_ID]: 'vehicle.dino',
  [DRAGON_ID]: 'vehicle.dragon',
  [WORM_ID]: 'vehicle.worm',
  [LIZARD_ID]: 'vehicle.lizard',
};

/** Localize descriptive names; keep the catalogue names of branded models. */
export function vehicleName(car: Pick<Car, 'id' | 'name'>) {
  const key = vehicleNameKeys[car.id];
  return key ? t(key) : car.name;
}

export function vehicleMaxHp(id: string) {
  return cars.find(car => car.id === id)?.maxHp ?? cars[0].maxHp;
}

export function isLowRoadCar(car: Car) {
  return isWheeledCar(car.id) && car.length <= 6.4;
}

/** Coins on a fresh start; enough to buy one of the cheapest 3–4 cars. */
export const STARTING_CASH = 5000;

/** Cars by price, then the fighter and the battle tank. Mechs, beasts and the saucer are not for sale. */
const FLEET_AFTER_CARS = [POLICE_COPTER_ID, FIGHTER_ID, BATTLE_TANK_ID, MECH_ID, TANK_ID, HUNTER_ID, SPIDER_ID, LIZARD_ID, DINO_ID, WORM_ID, DRAGON_ID, SAUCER_ID];

export function fleetRank(id: string) {
  if (isWheeledCar(id)) return 0;
  const at = FLEET_AFTER_CARS.indexOf(id);
  return at < 0 ? FLEET_AFTER_CARS.length + 1 : at + 1;
}

/** Cars cheapest first, then fighter, mech, tank, spider, lizard, dinosaur, worm, dragon, saucer. */
export function compareFleet(a: { id: string }, b: { id: string }) {
  const rank = fleetRank(a.id) - fleetRank(b.id);
  if (rank) return rank;
  const left = cars.find(car => car.id === a.id);
  const right = cars.find(car => car.id === b.id);
  if (!left || !right) return 0;
  return carPrice(left) - carPrice(right);
}

// Printed numbers follow the album. Saves, models and photos keep their vehicle IDs.
export const cardSeries = [
  { title: 'album.ordinary', ids: cars.filter(car => isShopCar(car.id)).map(car => car.id) },
  { title: 'album.service', ids: ['09', '16', POLICE_COPTER_ID, '18', '19', '20', '10', '03'] },
  { title: 'album.military', ids: [FIGHTER_ID, BATTLE_TANK_ID] },
  { title: 'album.future', ids: [MECH_ID, TANK_ID, HUNTER_ID] },
  { title: 'album.space', ids: [SPIDER_ID, LIZARD_ID, DINO_ID, WORM_ID, DRAGON_ID, SAUCER_ID] },
] satisfies { title: MessageKey; ids: string[] }[];

const NUMBERS = new Map(cardSeries.flatMap(series => series.ids).map((id, i) => [id, i + 1]));
export const cardNumber = (car: { id: string }) => NUMBERS.get(car.id) ?? 0;
export const compareCards = (a: { id: string }, b: { id: string }) => cardNumber(a) - cardNumber(b);

/** Liveries delivered with their switchable stripes enabled. */
const factoryStripes = new Set(['mustang-65.glb', 'mustang-2018.glb', 'vw-bug.glb', 'haval-f7.glb', 'gt40.glb', 'gaz-24-militia.glb']);
export function decalsByDefault(path: string) {
  return factoryStripes.has(path.slice(path.lastIndexOf('/') + 1));
}

export const dealershipCars = cars.filter(car => isShopCar(car.id)).sort(compareCards);

export function ownedVehicles(saved: readonly string[], earned: readonly string[]) {
  const owned = new Set(saved);
  return cars.filter(car => isShopCar(car.id) ? owned.has(car.id) : earned.includes(car.id)).map(car => car.id);
}

/**
 * Showroom price in coins. Pure nonlinear formula — faster / more powerful cars
 * cost disproportionately more (luxury curve), no hardcoded pins.
 */
export function carPrice(car: CarSpec): number {
  if (car.id === POLICE_COPTER_ID) return 45_000;
  if (car.id === FIGHTER_ID) return 85_000;
  if (car.id === SPIDER_ID) return 95_000;
  if (car.id === SAUCER_ID) return 100_000;
  if (car.id === TANK_ID) return 77_000;
  if (car.id === HUNTER_ID) return 90_000;
  if (car.id === BATTLE_TANK_ID) return 65_000;
  if (car.id === DINO_ID) return 82_000;
  if (car.id === DRAGON_ID) return 150_000;
  if (car.id === WORM_ID) return 120_000;
  if (car.id === LIZARD_ID) return 88_000;
  const kph = msToKmh(car.maxSpeed);
  const raw =
    (kph / 100) ** 3 * 1500 +
    (car.acceleration / 10) ** 3 * 1000 +
    (car.engine / 3) ** 2 * 800 +
    Math.max(0, car.length - 6) * 1300;
  return Math.max(1500, Math.round(raw / 100) * 100);
}

export const mapConfig = {
  dem: {
    tiles: ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'],
    tileSize: 256,
    encoding: 'terrarium' as const,
    maxzoom: 15,
    attribution: 'Terrain © <a href="https://github.com/tilezen/joerd/blob/master/docs/attribution.md">Mapzen</a>, AWS Open Data',
  },
};
