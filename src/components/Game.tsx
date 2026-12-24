'use client';
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { cars, carPrice, cities, compareCards, placeLabel, compareFleet, isShopCar, ownedVehicles, vehicleUnlockHint, stationService, STARTING_CASH, type City } from '@/config/vehicle.config';
import { asset } from '@/config/basePath';
import { SKINS } from '@/world3d/buildings/skins';
import { WebGLUnavailableError } from '@/world3d/map/ThreeMap';
import { NetHud, type NetFeed } from './NetHud';
import ServerStatus from './ServerStatus';
import PlayerProfile from './PlayerProfile';
import { progressStore, flushProfile } from '@/net/profile';
import PhotoAlbum, { usePhotography } from './album/PhotoAlbum';
import StickerAlbum from './album/StickerAlbum';
import NewCarCards from './album/NewCarCards';
import { clearPictures } from './album/stickerCache';
import { closeStudio, sticker } from './album/stickerShots';
import { prepareMenuCards } from './album/menuCards';
import { findPlaces } from '@/game/findPlaces';
import { LocalityWatch } from '@/game/locality';
import { healthColor } from '@/game/health';
import { GameEngine } from '@/game/GameEngine';
import { DEFAULT_QUALITY, QUALITY_VERSION, savedQuality } from '@/game/graphicsQuality';
import { DRIVE_WAIT_MS } from '@/rendering/startupAssets';
import { type BountyOffer, type DealerOffer, type EventOffer, type EventResult, type FuelHud, type HudParticipant, type PlayerCarry, type BankOffer, type RideOffer, type ServiceOffer, type Settings, type Theme, type TravelOffer } from '@/game/offers';
import { EVACUATION_COST } from '@/game/Fuel';
import { buyFromCarry, loadSave, savedHealthRatio, savedCarry, startingCarry, wipeProgress, writeSave, type GameSave } from '@/game/save';
import {
  loadMapLabelFilters,
  MAP_LABEL_KINDS,
  mapLabelMessageKey,
  saveMapLabelFilters,
  type MapLabelFilters,
  type MapLabelKind,
} from '@/game/mapLabels';
import { ARENA_FEE, RACE_FEE } from '@/game/tuning';
import { formatNumber, getLang, LANGS, setLang, t, type Lang, type MessageKey } from '@/i18n';
import { useLang } from '@/i18n/react';

function cheapestCarIndex() {
  let best = 0;
  for (let i = 1; i < introCars.length; i++) if (carPrice(introCars[i]) < carPrice(introCars[best])) best = i;
  return best;
}

/** Intro carousel: cars by price, then fighter, mech, tank, beasts, saucer. */
const introCars = [...cars].sort(compareFleet);

/**
 * What stands on the screen before the drive: the garage's cards getting ready, the menu over the
 * loading picture, the chosen city loading, and its map from above, where the player picks the
 * spot to land at. Nothing of the city is asked for until the menu says go.
 */
type Stage = 'garage' | 'menu' | 'city' | 'landing';

const sameCity = (a: City, b: City) => a.name === b.name && Math.abs(a.coords[0] - b.coords[0]) < 1e-4 && Math.abs(a.coords[1] - b.coords[1]) < 1e-4;

/** The logo's steering wheel: its tilt at rest, how far it turns each way, and how fast it turns. */
const WHEEL_REST = -10;
const WHEEL_LOCK = 540;
const WHEEL_EASE = 'cubic-bezier(.37, 0, .63, 1)';
/** A turn of `degrees` takes a beat plus 0.55° per millisecond, during loading and after a release alike. */
const wheelTurnMs = (degrees: number) => 170 + Math.abs(degrees) / 0.55;

/** Saved mid-drive progress, ignored when the URL pins a test spot. */
/** settings other than theme and language (they keep their own keys) */
const SETTINGS_STORE = 'cityRider.settings';

function bootSave(): GameSave | null {
  if (typeof window === 'undefined') return null;
  if (placeFromAddress()) return null;
  const save = loadSave();
  // a test door: ?garage=all puts every car, mech, beast, plane and tank in the garage of the
  // game there is (once: the address is put back without it)
  const url = new URL(window.location.href);
  if (save && url.searchParams.get('garage') === 'all') {
    url.searchParams.delete('garage');
    window.history.replaceState(window.history.state, '', url);
    const full: GameSave = {
      ...save,
      garage: [...new Set([...(save.garage ?? []), ...cars.filter(car => isShopCar(car.id)).map(car => car.id)])],
      earnedTransport: [...new Set([...(save.earnedTransport ?? []), ...cars.filter(car => !isShopCar(car.id)).map(car => car.id)])],
    };
    writeSave(full);
    return full;
  }
  return save;
}

const LOCALES: Record<Lang, string> = { en: 'en-GB', pt: 'pt-PT', ru: 'ru-RU' };
let clockFormat: { key: string; time: Intl.DateTimeFormat; date: Intl.DateTimeFormat } | null = null;

function formatMapScale(meters: number) {
  const value = meters >= 1000 ? meters / 1000 : meters;
  const rounded = Math.round(value * 100) / 100;
  const digits = Math.abs(rounded - Math.round(rounded)) < 1e-6 ? 0
    : Math.abs(rounded * 10 - Math.round(rounded * 10)) < 1e-6 ? 1 : 2;
  const n = formatNumber(rounded, { maximumFractionDigits: digits, minimumFractionDigits: digits });
  return t(meters >= 1000 ? 'unit.km' : 'unit.m', { n });
}

/** "09:15 · Thu, 5 November" at a place, in the game's language. */
function localClock(at: Date, timeZone: string) {
  const locale = LOCALES[getLang()] ?? 'en-GB';
  const key = locale + '|' + timeZone;
  if (clockFormat?.key !== key) {
    clockFormat = {
      key,
      time: new Intl.DateTimeFormat(locale, { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }),
      date: new Intl.DateTimeFormat(locale, { timeZone, weekday: 'short', day: 'numeric', month: 'long' }),
    };
  }
  return clockFormat.time.format(at) + ' · ' + clockFormat.date.format(at);
}

/** A start place from the address, ?at=lng,lat&heading=deg (for checking a spot quickly). */
function placeFromAddress(): City | null {
  if (typeof location === 'undefined') return null;
  const params = new URLSearchParams(location.search);
  const at = (params.get('at') ?? '').split(',').map(Number);
  if (at.length !== 2 || !at.every(Number.isFinite) || Math.abs(at[0]) > 180 || Math.abs(at[1]) > 85) return null;
  const heading = Number(params.get('heading') ?? 0) || 0;
  const near = cities.reduce((best, c) => Math.hypot(c.coords[0] - at[0], c.coords[1] - at[1]) < Math.hypot(best.coords[0] - at[0], best.coords[1] - at[1]) ? c : best, cities[0]);
  return { ...near, coords: [at[0], at[1]] as [number, number], heading, road: '', note: '' };
}

/** Localised note of a city: built-in cities have translations, search results keep their own. */
function cityNote(city: City) {
  // only the built-in city itself: a search hit named "New York" (the state, say) keeps its own note
  const builtIn = cities.some(c => c.name === city.name && c.coords[0] === city.coords[0] && c.coords[1] === city.coords[1]);
  if (!builtIn) return city.note || t('place.pin');
  return t(`note.${city.name}` as MessageKey);
}
import CarCarousel from './CarCarousel';
import CarShowroom from './CarShowroom';
import { useDragPlaques } from './useDragPlaques';
import FuelGauge from './FuelGauge';
import KeysHelp from './KeysHelp';
import RulesDialog from './RulesDialog';
import IntroMovie, { introSeen } from './IntroMovie';
import TravelDialog from './TravelDialog';
import ServiceDialog from './ServiceDialog';
import BankDialog from './BankDialog';
import DealershipDialog from './DealershipDialog';
import Dialog from './ui/Dialog';
import PerfOverlay from './PerfOverlay';
import { PerfMonitor, benchmark, type BenchResult, type PerfSnapshot } from '@/world3d/perf/PerfMonitor';
import { Price } from './Price';
import { LoadingScreen } from './LoadingScreen';
import { BrandWheel } from './BrandWheel';
import { formatRange, setText } from '@/game/hud/indicators';

type RosterNodes = {
  entry: HTMLDivElement;
  name: HTMLElement;
  meter: HTMLElement;
  fill: HTMLElement;
  distance: HTMLElement;
};

function syncRoster(root: HTMLElement, store: Map<string, RosterNodes>, drivers: HudParticipant[]) {
  const active = new Set(drivers.map(driver => driver.id));
  // drop entries that left the roster (or were orphaned by HMR / remount)
  for (const [id, nodes] of [...store]) {
    if (active.has(id) && nodes.entry.parentElement === root) continue;
    nodes.entry.remove();
    store.delete(id);
  }
  for (const child of [...root.children]) {
    if (![...store.values()].some((nodes) => nodes.entry === child)) child.remove();
  }
  for (const [place, driver] of drivers.entries()) {
    let nodes = store.get(driver.id);
    if (!nodes) {
      const entry = document.createElement('div');
      entry.className = 'roster-entry';
      const heading = document.createElement('div');
      heading.className = 'roster-heading';
      const name = document.createElement('span');
      name.className = 'roster-name';
      name.textContent = driver.name;
      const hpGroup = document.createElement('span');
      hpGroup.className = 'roster-hp-group';
      const meter = document.createElement('span');
      meter.setAttribute('role', 'meter');
      meter.setAttribute('aria-label', t('roster.health', { name: driver.name }));
      meter.setAttribute('aria-valuemin', '0');
      const fill = document.createElement('i');
      meter.appendChild(fill);
      hpGroup.append(meter);
      const distance = document.createElement('span');
      distance.className = 'roster-distance';
      heading.append(name, hpGroup, distance);
      entry.appendChild(heading);
      root.appendChild(entry);
      nodes = { entry, name, meter, fill, distance };
      store.set(driver.id, nodes);
    }
    setText(nodes.name, driver.name);
    const dead = driver.id !== 'player' && driver.hp <= 0;
    nodes.entry.classList.toggle('is-dead', dead);
    nodes.entry.classList.toggle('is-hostile', driver.hostile === true);
    const distance = driver.distance == null ? '' : formatRange(driver.distance);
    setText(nodes.distance, distance);
    nodes.name.style.color = dead ? '#8b9198' : driver.color;
    const health = `roster-health ${dead ? 'dead' : healthColor(driver.hp, driver.maxHp)}`;
    if (nodes.meter.className !== health) nodes.meter.className = health;
    setAttribute(nodes.meter, 'aria-valuemax', String(driver.maxHp));
    setAttribute(nodes.meter, 'aria-valuenow', String(Math.ceil(driver.hp)));
    nodes.fill.style.width = `${Math.max(0, Math.min(100, driver.hp / driver.maxHp * 100))}%`;
    // moved only when out of order: put back in every time, each line was laid out again ten times a second
    if (root.children[place] !== nodes.entry) root.insertBefore(nodes.entry, root.children[place] ?? null);
  }
}

/** An attribute only when it changed: the same value written again still restyles the element. */
function setAttribute(element: Element, name: string, value: string) {
  if (element.getAttribute(name) !== value) element.setAttribute(name, value);
}

/** the garage as saved is a new array every time: keep the old one while nothing changed (no re-render of the whole page) */
const keepGarage = (next: string[]) => (prev: string[]) => (prev.length === next.length && prev.every((id, i) => id === next[i]) ? prev : next);

/**
 * The purse on the HUD. `purse` is the saved figure; between saves the engine sends the live one.
 * `known`: the purse is the player's own (a save, a ticket, a run): until then, or until the
 * engine sends a figure, no number at all — never the starting cash standing in for theirs.
 */
function WalletHud({ purse, known, hidden, subscribe }: { purse: number; known: boolean; hidden: boolean; subscribe: (fn: ((money: number) => void) | null) => void }) {
  const [money, setMoney] = useState(purse);
  const [live, setLive] = useState(false);
  // a new saved figure is taken in the same render (in an effect, one frame would still show the
  // old one: the starting cash flashed up before the purse that had just been read)
  const [seen, setSeen] = useState(purse);
  if (purse !== seen) {
    setSeen(purse);
    setMoney(purse);
  }
  useEffect(() => {
    subscribe((next) => { setMoney(next); setLive(true); });
    return () => subscribe(null);
  }, [subscribe]);
  const shown = known || live;
  return (
    <div className={`wallet-hud${hidden || !shown ? ' is-hidden' : ''}`} role="group" aria-label={shown ? t('roster.coins', { n: formatNumber(money) }) : undefined}>
      {shown && <span aria-hidden="true"><Price value={money} /></span>}
    </div>
  );
}

export default function Game() {
  const lang = useLang();
  const host = useRef<HTMLDivElement>(null);
  const engine = useRef<GameEngine | null>(null);
  // the name other players see: typed in, or a default one, remembered between visits
  const [defaultName] = useState(() => {
    // one number per browser, so the default name stays the same between visits
    let n = '';
    try { n = progressStore.getItem('cityRider.nameNumber') ?? ''; } catch { /* private mode */ }
    if (!/^\d{4}$/.test(n)) {
      n = String(1000 + Math.floor(Math.random() * 9000));
      try { progressStore.setItem('cityRider.nameNumber', n); } catch { /* private mode */ }
    }
    return t('net.defaultName', { n });
  });
  // saved name, else the generated default — what you see is what you play as
  const [playerName, setPlayerName] = useState(() => {
    try {
      const saved = progressStore.getItem('cityRider.name')?.trim();
      if (saved) return saved;
    } catch { /* private mode */ }
    return '';
  });
  const shownName = playerName.trim() || defaultName;
  const nameRef = useRef(shownName);
  nameRef.current = shownName;
  const flightRef = useRef<HTMLDivElement>(null);
  const heightRef = useRef<HTMLElement>(null);
  const climbRef = useRef<HTMLElement>(null);
  const speedRef = useRef<HTMLElement>(null);
  const nitroRef = useRef<HTMLDivElement>(null);
  const placeRef = useRef<HTMLElement>(null);
  const districtRef = useRef<HTMLElement>(null);
  const clockRef = useRef<HTMLElement>(null);
  const compassRef = useRef<HTMLDivElement>(null);
  const scaleBarRef = useRef<HTMLElement>(null);
  const scaleLabelRef = useRef<HTMLElement>(null);
  // compass: the rose turns against the camera so N always points north
  useEffect(() => {
    let frame = 0;
    let shown = '';
    let shownScale = '';
    const tick = () => {
      frame = requestAnimationFrame(tick);
      // (the rose is hidden off the road)
      if (!drivingRef.current) return;
      const map = engine.current?.map;
      if (!map) return;
      const bearing = map.getBearing();
      if (compassRef.current && bearing != null) {
        // written only when it turns: a write a frame restyled the HUD for nothing
        const transform = `rotate(${(-bearing).toFixed(1)}deg)`;
        if (transform !== shown) compassRef.current.style.transform = shown = transform;
      }
      const bar = scaleBarRef.current;
      const labelEl = scaleLabelRef.current;
      if (!bar || !labelEl) return;
      const scale = engine.current?.mapScale;
      if (!scale) return;
      const label = formatMapScale(scale.meters);
      const key = `${scale.widthPx.toFixed(1)}|${label}`;
      if (key === shownScale) return;
      shownScale = key;
      bar.style.width = `${scale.widthPx.toFixed(1)}px`;
      if (labelEl.textContent !== label) labelEl.textContent = label;
    };
    tick();
    return () => cancelAnimationFrame(frame);
  }, []);
  const aimRef = useRef<HTMLDivElement>(null);
  const rosterRef = useRef<HTMLDivElement>(null);
  const rosterStoreRef = useRef(new Map<string, RosterNodes>());
  const drivingRef = useRef(false);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Share one validated snapshot across the initial state and the engine carry.
  const [firstSave] = useState(bootSave);
  const [initialCarry] = useState(() => startingCarry(firstSave, typeof location === 'undefined' ? '' : location.hostname));
  // ?at=lng,lat&heading=deg (testing): start right there instead of the first city
  const [place, setPlace] = useState<City>(() => {
    const pinned = placeFromAddress();
    if (pinned) return pinned;
    const save = firstSave;
    if (save) {
      return {
        name: save.place.name,
        country: save.place.country,
        coords: [...save.position] as [number, number],
        heading: save.heading * 180 / Math.PI,
        road: '',
        note: '',
      };
    }
    return cities[0];
  });
  /** the city the engine is made for: none until the menu says go (`place` is the one chosen there) */
  const [trip, setTrip] = useState<{ place: City } | null>(null);
  const world = trip?.place ?? place;
  /** the player picked a city in the menu since the last drive: go to its middle, not to the saved spot */
  const pickedCity = useRef(false);
  // open on the cheapest car — with STARTING_CASH only beaters are affordable
  const [car, setCar] = useState(() => {
    const save = firstSave;
    if (save && initialCarry?.garage?.includes(save.carId)) {
      const index = introCars.findIndex((entry) => entry.id === save.carId);
      if (index >= 0) return index;
    }
    return cheapestCarIndex();
  });
  const selectedCar = introCars[car];
  const battery = stationService(selectedCar.id) === 'battery';
  const [driving, setDriving] = useState(false);
  const [approaching, setApproaching] = useState(false);
  const [loadingSpawn, setLoadingSpawn] = useState(false);
  const [booted, setBooted] = useState(false);
  const [stage, setStage] = useState<Stage>('garage');
  /** W or M was pressed on the landing map before the streets there and the vehicles were in: how far they are, % */
  const [startShare, setStartShare] = useState<number | null>(null);
  const riseTimer = useRef(0);
  const [terrainStalled, setTerrainStalled] = useState(false);
  const [graphicsIssue, setGraphicsIssue] = useState<'webgl.failed' | 'webgl.lost' | null>(null);
  // counts the loads: each one gets its own loading screen (and its own random still)
  const [loadRound, setLoadRound] = useState(0);
  const loadTrack = useRef<HTMLDivElement>(null);
  const loadProgress = useRef(0);
  const paintLoad = useCallback((n: number) => {
    loadProgress.current = n;
    const track = loadTrack.current;
    if (!track) return;
    const pct = Math.round(n * 100);
    track.setAttribute('aria-valuenow', String(pct));
    const fill = track.firstElementChild as HTMLElement | null;
    if (fill) fill.style.width = `${pct}%`;
  }, []);
  const [travelLoad, setTravelLoad] = useState<'pending' | 'arrived' | null>(null);
  const [darkMap, setDarkMap] = useState(false);
  const loadingWheel = useRef<SVGSVGElement>(null);
  const loadingLogo = useRef<HTMLDivElement>(null);
  const [storyOpen, setStoryOpen] = useState(false);
  const wheelMotion = useRef<Animation | null>(null);
  const logoMotion = useRef<Animation | null>(null);
  /** The logo's wheel in the player's hand: steer is the turn from rest in degrees. */
  const wheelDrag = useRef<{ pointer: number; center: [number, number]; last: number; steer: number } | null>(null);
  /** What the wheel does again once it is let go and back at rest (the loading loop, or nothing). */
  const wheelResume = useRef<() => void>(() => {});
  // the wheel drives while something loads and rests in the menu
  const atRest = stage === 'menu' || stage === 'landing';
  useEffect(() => {
    const wheel = loadingWheel.current;
    const logo = loadingLogo.current;
    const held = wheelDrag.current != null;
    const wheelPose = atRest && wheel && wheelMotion.current && !held ? getComputedStyle(wheel).transform : null;
    const logoPose = atRest && logo && logoMotion.current ? getComputedStyle(logo).transform : null;
    wheelResume.current = () => {};
    if (!held) {
      wheelMotion.current?.cancel();
      wheelMotion.current = null;
    }
    logoMotion.current?.cancel();
    logoMotion.current = null;
    if (storyOpen || driving || !wheel || !logo || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const steeringEase = WHEEL_EASE;
    if (!atRest) {
      const turns = [{ angle: 0, time: 0 }, { angle: 0, time: 550 }];
      let time = 550;
      for (let i = 0; i < 10; i++) {
        const maneuver = Math.random();
        const side = Math.random() < 0.5 ? -1 : 1;
        const strength = Math.random();
        const angle = side * (maneuver < 0.55 ? 38 + 92 * strength : maneuver < 0.86 ? 145 + 105 * strength : 270 + 90 * strength);
        const steps = maneuver < 0.55 ? [angle, angle * 0.78, 0]
          : maneuver < 0.86 ? [angle, angle * 0.42, 0] : [angle, angle * 0.73, -angle * 0.08, 0];
        const start = time;
        for (const next of steps) {
          time += wheelTurnMs(next - turns[turns.length - 1].angle);
          turns.push({ angle: next, time });
        }
        time += 1.3 * (time - start) + 200 + 330 * Math.random();
        turns.push({ angle: 0, time });
      }
      const drive = () => {
        wheelMotion.current = wheel.animate(turns.map(({ angle, time: at }) => ({
          transform: `rotate(${angle + WHEEL_REST}deg)`, offset: at / time, easing: steeringEase,
        })), { duration: time, iterations: Infinity });
      };
      wheelResume.current = drive;
      if (!held) drive();
      logoMotion.current = logo.animate([
        { transform: 'translateY(0)', offset: 0 },
        { transform: 'translateY(0)', offset: 0.30 },
        { transform: 'translateY(-2px)', offset: 0.49 },
        { transform: 'translateY(1px)', offset: 0.68 },
        { transform: 'translateY(0)', offset: 0.89 },
        { transform: 'translateY(0)', offset: 1 },
      ].map(frame => ({ ...frame, easing: steeringEase })), { duration: 3600, iterations: Infinity });
    } else {
      const settle = { duration: 390, easing: 'cubic-bezier(.2, .6, .3, 1)' };
      if (wheelPose && wheelPose !== 'none') {
        const orientation = new DOMMatrixReadOnly(wheelPose);
        const angle = Math.atan2(orientation.b, orientation.a) * 180 / Math.PI;
        const delta = ((angle - WHEEL_REST + 180) % 360 + 360) % 360 - 180;
        wheelMotion.current = wheel.animate([{ transform: `rotate(${delta + WHEEL_REST}deg)` }, { transform: `rotate(${WHEEL_REST}deg)` }], settle);
      }
      if (logoPose && logoPose !== 'none') {
        const y = new DOMMatrixReadOnly(logoPose).m42;
        logoMotion.current = logo.animate([{ transform: `translateY(${y}px)` }, { transform: 'translateY(0)' }], settle);
      }
    }
  }, [atRest, driving, storyOpen]);
  useEffect(() => () => {
    wheelMotion.current?.cancel();
    logoMotion.current?.cancel();
  }, []);
  /** Grab the logo's wheel and turn it round its centre; let go and it comes back at its usual pace. */
  const wheelAngle = (drag: { center: [number, number] }, e: { clientX: number; clientY: number }) =>
    Math.atan2(e.clientY - drag.center[1], e.clientX - drag.center[0]) * 180 / Math.PI;
  const grabWheel = (e: ReactPointerEvent<SVGSVGElement>) => {
    const wheel = e.currentTarget;
    if (e.button !== 0 || wheelDrag.current) return;
    e.preventDefault();
    const pose = getComputedStyle(wheel).transform;
    const matrix = pose && pose !== 'none' ? new DOMMatrixReadOnly(pose) : null;
    const shown = matrix ? Math.atan2(matrix.b, matrix.a) * 180 / Math.PI : WHEEL_REST;
    const steer = ((shown - WHEEL_REST + 180) % 360 + 360) % 360 - 180;
    wheelMotion.current?.cancel();
    wheelMotion.current = null;
    wheel.style.transform = `rotate(${steer + WHEEL_REST}deg)`;
    wheel.style.cursor = 'grabbing';
    wheel.setPointerCapture(e.pointerId);
    const box = wheel.getBoundingClientRect();
    const center: [number, number] = [box.left + box.width / 2, box.top + box.height / 2];
    wheelDrag.current = { pointer: e.pointerId, center, last: wheelAngle({ center }, e), steer };
  };
  const turnWheel = (e: ReactPointerEvent<SVGSVGElement>) => {
    const drag = wheelDrag.current;
    if (!drag || drag.pointer !== e.pointerId) return;
    const angle = wheelAngle(drag, e);
    const step = ((angle - drag.last + 180) % 360 + 360) % 360 - 180;
    drag.last = angle;
    // a real wheel stops after a turn and a half each way
    drag.steer = Math.max(-WHEEL_LOCK, Math.min(WHEEL_LOCK, drag.steer + step));
    e.currentTarget.style.transform = `rotate(${drag.steer + WHEEL_REST}deg)`;
  };
  const releaseWheel = (e: ReactPointerEvent<SVGSVGElement>) => {
    const drag = wheelDrag.current;
    if (!drag || drag.pointer !== e.pointerId) return;
    const wheel = e.currentTarget;
    wheelDrag.current = null;
    wheel.style.transform = '';
    wheel.style.cursor = '';
    if (wheel.hasPointerCapture(e.pointerId)) wheel.releasePointerCapture(e.pointerId);
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) { wheelResume.current(); return; }
    const back = wheel.animate([{ transform: `rotate(${drag.steer + WHEEL_REST}deg)` }, { transform: `rotate(${WHEEL_REST}deg)` }],
      { duration: wheelTurnMs(drag.steer), easing: WHEEL_EASE });
    wheelMotion.current = back;
    back.onfinish = () => {
      if (wheelMotion.current !== back) return;
      wheelMotion.current = null;
      wheelResume.current();
    };
  };
  /** after status fades: logo may rise */
  const [brandRising, setBrandRising] = useState(false);
  /** after logo settles: plaque fades in under the logo */
  const [introIn, setIntroIn] = useState(false);
  /** The menu over the picture: after a load the status fades, the logo rises, then the plaque comes in. */
  const showMenu = useCallback((atOnce = false) => {
    window.clearTimeout(riseTimer.current);
    setStage('menu');
    if (atOnce) {
      setBrandRising(true);
      setIntroIn(true);
      return;
    }
    riseTimer.current = window.setTimeout(() => {
      setBrandRising(true);
      riseTimer.current = window.setTimeout(() => setIntroIn(true), 1000);
    }, 400);
  }, []);
  useEffect(() => () => window.clearTimeout(riseTimer.current), []);
  const [exitConfirm, setExitConfirm] = useState(false);
  const [restartConfirm, setRestartConfirm] = useState(false);
  /** set while starting over, so no pending persist writes the old run back */
  const wipingRef = useRef(false);
  const [search, setSearch] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [found, setFound] = useState<City[]>([]);
  const [looking, setLooking] = useState(false);
  const [searchFailed, setSearchFailed] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [mapLabels, setMapLabels] = useState<MapLabelFilters>(() => loadMapLabelFilters());
  const [mapViewOpen, setMapViewOpen] = useState(false);
  /** a new town or village: the place plaque shows on the road for a few seconds */
  const [placeFlash, setPlaceFlash] = useState(false);
  const placeFlashTimer = useRef(0);
  const [eventOffer, setEventOffer] = useState<EventOffer | null>(null);
  const [eventResult, setEventResult] = useState<EventResult | null>(null);
  const [transfer, setTransfer] = useState<'loading' | 'failed' | null>(null);
  const [status, setStatus] = useState(() => t('loading.garage'));
  const [statusToast, setStatusToast] = useState('');
  const showToast = useCallback((text: string, duration: number) => {
    setStatusToast(text);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => {
      setStatusToast('');
      toastTimerRef.current = null;
    }, duration);
  }, []);
  // performance stats: off by default, switched on in the settings (remembered)
  const [perfOn, setPerfOn] = useState(() => {
    try { return localStorage.getItem('cityRider.stats') === '1' || new URLSearchParams(window.location.search).has('perf'); } catch { return false; }
  });
  const toggleStats = (on: boolean) => {
    setPerfOn(on);
    try { localStorage.setItem('cityRider.stats', on ? '1' : '0'); } catch { /* private mode */ }
  };
  const perfListener = useRef<((perf: PerfSnapshot | null) => void) | null>(null);
  const subscribePerf = useCallback((fn: ((perf: PerfSnapshot | null) => void) | null) => { perfListener.current = fn; }, []);
  // the purse on the HUD: its own component (see WalletHud), so a coin picked up re-renders that alone
  const walletListener = useRef<((money: number) => void) | null>(null);
  const subscribeWallet = useCallback((fn: ((money: number) => void) | null) => { walletListener.current = fn; }, []);
  const [bench, setBench] = useState<BenchResult | null>(null);
  const perfGl = useRef<WebGL2RenderingContext | null>(null);
  const fuelListener = useRef<((fuel: FuelHud) => void) | null>(null);
  const subscribeFuel = useCallback((fn: ((fuel: FuelHud) => void) | null) => { fuelListener.current = fn; }, []);
  const netFeed = useRef<NetFeed | null>(null);
  const subscribeNet = useCallback((feed: NetFeed | null) => { netFeed.current = feed; }, []);
  const sendChat = useCallback((text: string) => engine.current?.chat(text), []);
  const [fuelOut, setFuelOut] = useState(false);
  // E while driving: call the tow truck (stuck somewhere)
  const [towAsk, setTowAsk] = useState(false);
  // K, or the settings entry: the list of keys
  const [keysOpen, setKeysOpen] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  // Settings → Garage: the sticker album of the cars we have
  const { album: photos, openAlbum: openPhotos, close: closePhotos, takePhoto } = usePhotography(showToast);
  const [albumOpen, setAlbumOpen] = useState(false);
  const closeAlbum = useCallback(() => setAlbumOpen(false), []);
  // the opening story: by itself on the very first visit, then from Settings
  useEffect(() => { if (!introSeen()) setStoryOpen(true); }, []);
  const closeKeys = useCallback(() => setKeysOpen(false), []);
  const [travelOffer, setTravelOffer] = useState<TravelOffer | null>(null);
  const [serviceOffer, setServiceOffer] = useState<ServiceOffer | null>(null);
  const [bankOffer, setBankOffer] = useState<BankOffer | null>(null);
  const [dealerOffer, setDealerOffer] = useState<DealerOffer | null>(null);
  const [bountyOffer, setBountyOffer] = useState<BountyOffer | null>(null);
  const [rideOffer, setRideOffer] = useState<RideOffer | null>(null);
  // Ticket / reload / menu exit: purse taken into the next engine (same intro either way)
  const carryRef = useRef<PlayerCarry | null>(initialCarry);
  /** intro city pick / travel ticket — cleanup must not overwrite carry with the old road spot */
  const cityHopRef = useRef(false);
  const arriveRef = useRef(false);
  const returnStart = useRef<string | null>(null);
  const survivalHud = useRef<HTMLDivElement>(null);
  const [purse, setPurse] = useState(() => firstSave?.money ?? STARTING_CASH);
  // the purse is the player's own (a save at boot, or a figure from a run or a ticket since),
  // not the starting cash put there for want of one: only then does the HUD show it
  const [purseKnown, setPurseKnown] = useState(() => firstSave != null);
  const keepPurse = useCallback((money: number) => {
    setPurse(money);
    setPurseKnown(true);
  }, []);
  const [menuHealthRatio, setMenuHealthRatio] = useState(() => {
    const save = firstSave;
    return save ? savedHealthRatio(save) : 1;
  });
  const [garageIds, setGarageIds] = useState<string[]>(initialCarry?.garage ?? []);
  // Capture new rewards even when the menu is closed.
  const previousGarage = useRef(garageIds);
  useEffect(() => {
    const added = cars.filter(car => garageIds.includes(car.id) && !previousGarage.current.includes(car.id));
    previousGarage.current = garageIds;
    if (!added.length) return;
    // In a showroom the preview has usually supplied this frame already. A reward or a
    // retained stolen vehicle can likewise reuse the picture from its result dialog.
    void Promise.allSettled(added.map(car => sticker(car))).then(closeStudio);
  }, [garageIds]);
  // An empty garage still needs the starting showroom even after a change of city.
  // after the first drive it shows our cars only, as they are
  const [fresh, setFresh] = useState(() => !firstSave || garageIds.length === 0);
  useEffect(() => { if (driving) setFresh(false); }, [driving]);
  // (a start's choice: the first three cars of the line-up the starting cash buys)
  const shownCars = useMemo(() => {
    const starters = introCars.filter(entry => isShopCar(entry.id) && carPrice(entry) <= STARTING_CASH).slice(0, 3);
    // shown in the cards' order, by their numbers
    return introCars.filter(entry => garageIds.includes(entry.id) || ((fresh || !garageIds.length) && starters.includes(entry))).sort(compareCards);
  }, [garageIds, fresh]);
  // the menu's plaques drag aside to show the map under them; a double click on one puts them back
  useDragPlaques(introIn && !driving);
  const shownIndex = Math.max(0, shownCars.indexOf(introCars[car]));
  // (a pick that is not on show, say a car that has left the garage, moves to one that is)
  useEffect(() => {
    if (!driving && shownCars.length && !shownCars.includes(introCars[car])) setCar(introCars.indexOf(shownCars[0]));
  }, [car, driving, shownCars]);
  /** Keep money/garage when the engine remounts (city change) or after leaving the road. */
  const stashProgress = useCallback((nextPlace?: City) => {
    const game = engine.current;
    const where = nextPlace ?? world;
    const save = game?.snapshot({ name: world.name, country: world.country, coords: world.coords });
    if (save) {
      const progress: GameSave = nextPlace ? {
        ...save, place: { name: where.name, country: where.country, coords: [...where.coords] },
        position: [...where.coords], heading: where.heading * Math.PI / 180,
        roadAltitude: undefined, roofAltitude: undefined, jetParked: undefined,
      } : save;
      writeSave(progress);
      const carry = savedCarry(progress);
      keepPurse(carry.money);
      setMenuHealthRatio(carry.hpRatio);
      setGarageIds(carry.garage ?? []);
      if (nextPlace) cityHopRef.current = true;
      carryRef.current = carry;
      return;
    }
    const prev = carryRef.current;
    if (!prev) return;
    if (nextPlace) {
      // (with no engine yet there is no old map whose end could write the old spot back)
      cityHopRef.current = game != null;
      carryRef.current = {
        ...prev,
        garage: ownedVehicles(prev.garage ?? [], prev.earnedTransport ?? []),
        at: {
          position: [...where.coords] as [number, number],
          heading: where.heading * Math.PI / 180,
        },
      };
    }
  }, [world, keepPurse]);
  const [settings, setSettings] = useState<Settings>(() => {
    // like language: saved choice, else the browser's light/dark preference
    let theme: Theme = 'light';
    try {
      const saved = localStorage.getItem('cityRider.theme');
      if (saved === 'night' || saved === 'light') theme = saved;
      else if (window.matchMedia('(prefers-color-scheme: dark)').matches) theme = 'night';
    } catch { /* private mode */ }
    const defaults: Settings = {
      terrain: true,
      sensitivity: 1,
      quality: DEFAULT_QUALITY,
      buildingDetail: 'high',
      architecture: 'auto',
      skin: 'original',
      theme,
      volume: 0.5,
    };
    // the rest of the settings: remembered as a whole, each value checked against its default
    try {
      const saved = JSON.parse(localStorage.getItem(SETTINGS_STORE) ?? 'null') as Partial<Record<keyof Settings | 'qualityVersion', unknown>> | null;
      if (saved && typeof saved === 'object') {
        const out = { ...defaults } as Record<string, unknown>;
        for (const key of Object.keys(defaults) as (keyof Settings)[]) {
          const value = saved[key];
          // terrain is always on now — an old saved `false` must not switch it off
          if (key === 'theme' || key === 'terrain' || value == null || typeof value !== typeof defaults[key]) continue;
          if (key === 'skin' && !(SKINS as readonly string[]).includes(value as string)) continue;
          if (key === 'quality') { out.quality = savedQuality(value, saved.qualityVersion); continue; }
          if (key === 'sensitivity' && !(Number.isFinite(value) && (value as number) >= 0.3 && (value as number) <= 2)) continue;
          if (key === 'volume' && !(Number.isFinite(value) && (value as number) >= 0 && (value as number) <= 1)) continue;
          out[key] = value;
        }
        return out as Settings;
      }
    } catch { /* private mode or a broken entry: defaults */ }
    return defaults;
  });

  // The menu's own load: the garage's cards, once. The city waits for the word to go.
  useEffect(() => {
    let gone = false;
    void prepareMenuCards(shownCars, shownIndex, entry => garageIds.includes(entry.id), share => { if (!gone) paintLoad(share); })
      .then(() => { if (!gone) showMenu(); });
    return () => { gone = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Recreate the engine only when the city changes. Car swaps reuse the live map.
  useEffect(() => {
    if (!trip) return;
    const { place } = trip;
    paintLoad(0);
    setGraphicsIssue(null);
    setTerrainStalled(false);
    if (!arriveRef.current) setTravelLoad(null);
    setStatus(t('loading.city'));
    setApproaching(false);
    setBooted(false);
    setDarkMap(false);
    let game: GameEngine | undefined;
    let clockAt = 0;
    let hudMoney: number | undefined;
    let cleanupBootTiming: (() => void) | undefined;
    // the town / village under the car, for the HUD (the chosen city until it answers)
    const locality = new LocalityWatch();
    // the town under the M map's centre, for its title
    const mapLocality = new LocalityWatch();
    /** the last title on the road (the map's own title must not flash the plaque on closing) */
    let roadTitle = '';
    // the purse this engine starts with (a save or a ticket); handed back if it is torn down unused
    const bootCarry = carryRef.current;
    try {
      game = new GameEngine(
        host.current!,
        place,
        selectedCar,
        settings,
        (s, _d, _frames, drivers) => {
          const shown = Math.round(Math.abs(s));
          const hud = survivalHud.current;
          if (hud && game) {
            const run = game.purgatory;
            if (hud.hidden === Boolean(run)) hud.hidden = !run;
            if (run) {
              const label = t('purgatory.hud', { time: run.time, reward: formatNumber(run.reward), kills: run.kills, ruins: game.map.world.destruction?.ruins ?? 0 });
              setText(hud, label);
            }
          }
          if (speedRef.current) {
            setText(speedRef.current, String(shown).padStart(2, '0'));
          }
          if (flightRef.current && game) {
            const flight = game.flightReadout();
            if (flightRef.current.hidden === Boolean(flight)) flightRef.current.hidden = !flight;
            if (flight && heightRef.current && climbRef.current) {
              setText(heightRef.current, t('unit.m', { n: Math.round(flight.height) }));
              const vertical = formatNumber(flight.verticalSpeed, {
                minimumFractionDigits: 1, maximumFractionDigits: 1, signDisplay: 'exceptZero',
              });
              setText(climbRef.current, t('unit.mps', { n: vertical }));
            }
          }
          // the nitro bar under the speedometer
          if (nitroRef.current && game) {
            const nitro = game.nitroState();
            nitroRef.current.style.setProperty('--nitro', nitro.level.toFixed(3));
            nitroRef.current.classList.toggle('is-on', nitro.active);
            nitroRef.current.classList.toggle('is-full', !nitro.active && nitro.level >= 1);
          }
          // local date and time where the car is, a few times a second at most; with T held, every step of the clock
          const now = performance.now();
          if (clockRef.current && game?.map.clockRunning()) {
            const { at, timeZone } = game.map.localTime();
            const text = localClock(at, timeZone);
            setText(clockRef.current, text);
          }
          if ((placeRef.current || clockRef.current) && now - clockAt > 500 && game) {
            clockAt = now;
            const { at, timeZone } = game.map.localTime();
            locality.update(game.vehicle.position);
            const road = locality.title ?? place.name;
            // the M map is titled by the town it shows (its name alone), not by where the car is
            const onMap = game.mapViewOpen();
            if (onMap) {
              const c = game.map.getCenter();
              mapLocality.update([c.lng, c.lat]);
            }
            // zoomed in on one district: "district, town" (nothing is written on the map then)
            const town = mapLocality.name ?? locality.name ?? place.name;
            const part = onMap ? game.places.areaNames.focus : null;
            const shown = onMap ? part && part !== town ? `${part}, ${town}` : town : road;
            const context = onMap ? '' : locality.context ?? place.country;
            // a new place on the road: the plaque comes up for a moment, then fades
            if (roadTitle && roadTitle !== road && drivingRef.current && !onMap) {
              setPlaceFlash(true);
              window.clearTimeout(placeFlashTimer.current);
              placeFlashTimer.current = window.setTimeout(() => setPlaceFlash(false), 2000);
            }
            if (!onMap) roadTitle = road;
            if (placeRef.current) setText(placeRef.current, shown);
            if (districtRef.current) {
              setText(districtRef.current, context);
              if (districtRef.current.hidden === Boolean(context)) districtRef.current.hidden = !context;
            }
            if (clockRef.current) setText(clockRef.current, localClock(at, timeZone));
          }
          if (drivingRef.current && game?.runStarted) {
            const money = Math.floor(game.playerMoney);
            if (money !== hudMoney) {
              hudMoney = money;
              // (the intro's own purse follows with the save, every 2.5 s and on leaving the road)
              walletListener.current?.(money);
            }
            if (rosterRef.current) syncRoster(rosterRef.current, rosterStoreRef.current, drivers);
          }
        },
        (text, toast) => {
          setStatus(text);
          // the engine marks event news (missions, wins, tow truck) as toast-worthy
          if (!drivingRef.current || !toast) return;
          showToast(text, 6000);
        },
        (x, y, visible, firing) => {
          const aim = aimRef.current;
          if (!aim) return;
          aim.style.left = `${x}px`;
          aim.style.top = `${y}px`;
          aim.style.display = visible ? 'block' : 'none';
          aim.classList.toggle('is-firing', Boolean(firing));
          // OS cursor on top of the reticle; hide it while aiming/firing
          host.current?.classList.toggle('is-aiming', visible);
        },
        bootCarry,
      );
      carryRef.current = null;
      const live = game;
      if (returnStart.current) {
        live.board.skipStart(returnStart.current);
        returnStart.current = null;
      }
      live.map.on('webglcontextlost', () => setGraphicsIssue('webgl.lost'));
      live.map.on('webglcontextrestored', () => setGraphicsIssue(null));
      setDarkMap(live.map.isDark());
      live.map.on('darknesschange', event => setDarkMap(event.dark === true));
      live.places.setMapLabelFilters(mapLabels);
      live.onApproach = (active, loading = false) => {
        setApproaching(active);
        setLoadingSpawn(loading);
      };
      live.onLoadProgress = paintLoad;
      if (process.env.NODE_ENV === 'development' && location.hostname === 'localhost' && location.search === '?timeBoot') {
        const trace = document.createElement('pre');
        trace.style.cssText = 'pointer-events:none;position:fixed;inset:auto auto 0 0;z-index:2147483647;font:11px monospace;background:#202020e0;color:white';
        document.body.append(trace);
        const world = live.map.world;
        const start = live.bootAt;
        const lines = ['TIMER engine ' + Math.round(start) + ' end init ' + Math.round(performance.now()) + ' cores=' + navigator.hardwareConcurrency,
          'TIMER t pct built active ready flight fetching meshes build fetch MB'];
        let last = '', tick = 0, hidden = 0;
        const sample = (event = '') => {
          const now = performance.now(), stats = world.stats();
          const info = [Math.round(loadProgress.current*100), stats.loaded, world['load'].join(''), world['ready'].length, stats.inFlight, world['fetching'].size, live.map['gpuWarmQueue'].length, Math.round(stats.avgBuildMs), Math.round(stats.avgFetchMs), Math.round(stats.residentMB)] as const;
          if (!event && now - tick < 1000 && last === [info[1], info[2], info[3], info[4], info[5] > 0, info[0] >= 75].join()) return;
          last = [info[1], info[2], info[3], info[4], info[5] > 0, info[0] >= 75].join();
          tick = now;
          if (!event && document.hidden) return;
          lines.push(['TIMER', Math.round(now), ...info, event].join(' '));
          trace.textContent = lines.slice(0, 2).concat(lines.slice(2).slice(-52)).join('\n');
        };
        const changed = () => {
          if (document.hidden) hidden = performance.now();
          sample(document.hidden ? 'hide' : 'visible ' + Math.round(performance.now()-hidden));
        };
        document.addEventListener('visibilitychange', changed);
        sample('begin');
        const timer = window.setInterval(() => {
          if (document.querySelector('.landing-hint')) {
            sample('landing ' + Math.round(performance.now()-start));
            clearInterval(timer);
            document.removeEventListener('visibilitychange', changed);
          } else sample();
        }, 125);
        cleanupBootTiming = () => { clearInterval(timer); document.removeEventListener('visibilitychange', changed); trace.remove(); };
      }
      live.onTerrainStalled = setTerrainStalled;
      live.arriving = arriveRef.current;
      live.onBoot = (ready) => {
        setBooted(ready);
        if (!ready) return;
        // The city from above, to pick the landing — only a bought ticket auto-drives in.
        if (arriveRef.current) {
          arriveRef.current = false;
          const away = live.setDriving(true, false);
          setDriving(away);
          setApproaching(live.approaching);
          setTravelLoad('arrived');
          if (!away) showMenu(true);
        } else setStage('landing');
      };
      game.travel.onOffer = (offer) => setTravelOffer(offer);
      game.shops.onServiceOffer = (offer) => setServiceOffer(offer);
      game.shops.onBankOffer = (offer) => setBankOffer(offer);
      game.dealer.onOffer = (offer) => {
        if (offer) setGarageIds(keepGarage(offer.owned));
        setDealerOffer(offer);
      };
      game.onCarBought = (bought) => {
        // `car` indexes the price-sorted carousel (introCars), not the config order
        const index = introCars.findIndex((entry) => entry.id === bought.id);
        if (index >= 0) setCar(index);
      };
      game.wanted.onOffer = (offer) => setBountyOffer(offer);
      game.jobs.onRideOffer = (offer) => setRideOffer(offer);
      game.onEventOffer = (offer) => setEventOffer(offer);
      game.setResultListener((result) => {
        if ((result?.unlocked || result?.kind === 'purgatory') && game) {
          const save = game.snapshot(place);
          if (save) {
            setGarageIds(keepGarage(save.garage ?? []));
            writeSave(save);
          }
        }
        setEventResult(result);
      });
      game.onTransfer = setTransfer;
      game.onFuel = (fuel) => fuelListener.current?.(fuel);
      game.onOnline = (players) => netFeed.current?.online(players);
      game.onChat = (line) => netFeed.current?.chat(line);
      game.onNetNotice = (notice) => netFeed.current?.notice(notice);
      game.onFuelOut = (out) => setFuelOut(out);
      game.onMapView = (open) => setMapViewOpen(open);
      engine.current = game;
      game.joinNetwork(nameRef.current);
    } catch (error) {
      if (error instanceof WebGLUnavailableError) setGraphicsIssue('webgl.failed');
      else console.error('Failed to initialize the game engine', error);
      setStatus(t('webgl.failed'));
      // A trip that could not land: off the road with the error, as on any failed start — not a
      // loading screen for ever with the keys and the saves held for an arrival that never comes.
      if (arriveRef.current) {
        arriveRef.current = false;
        setTravelLoad(null);
        setDriving(false);
        setStage('city');
      }
    }
    return () => {
      // StrictMode remount: stash purse + road resume. City hop / ticket already prepared
      // carry for the destination — do not overwrite with the old map (and wipe the purse).
      const hopping = cityHopRef.current;
      cityHopRef.current = false;
      if (game?.runStarted && !hopping && !wipingRef.current) {
        const save = game.snapshot({ name: place.name, country: place.country, coords: place.coords });
        if (save) {
          writeSave(save);
          carryRef.current = savedCarry(save);
        }
      } else if (bootCarry && !carryRef.current) {
        carryRef.current = bootCarry;
      }
      locality.dispose();
      cleanupBootTiming?.();
      mapLocality.dispose();
      game?.dispose();
      engine.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trip]);

  useEffect(() => {
    // On the road the engine can drive a vehicle that isn't in the garage yet.
    if (!driving) engine.current?.setCar(selectedCar);
  }, [driving, selectedCar]);

  // Read instrument bounds when the layout changes, never inside the frame loop.
  useEffect(() => {
    const map = engine.current?.map, viewport = host.current;
    const shell = viewport?.parentElement;
    if (!map || !viewport || !shell || !driving || approaching || mapViewOpen) return;
    const widgets = Array.from(shell.querySelectorAll<HTMLElement>(
      '.speed-hud,.fuel-gauge,.compass,.wallet-hud,.roster-hud,.mission-toast,.survival-hud',
    ));
    const observer = new ResizeObserver(() => {
      const origin = viewport.getBoundingClientRect();
      map.hudBounds = [];
      for (const widget of widgets) {
        const rect = widget.getBoundingClientRect();
        if (rect.width && rect.height) map.hudBounds.push({
          left: rect.left - origin.left, right: rect.right - origin.left,
          top: rect.top - origin.top, bottom: rect.bottom - origin.top,
        });
      }
    });
    observer.observe(viewport);
    for (const widget of widgets) observer.observe(widget);
    return () => { observer.disconnect(); map.hudBounds = []; };
  }, [driving, approaching, mapViewOpen, statusToast, trip, lang]);

  // City search
  useEffect(() => {
    const q = search.trim();
    if (q.length < 2) { setFound([]); setLooking(false); setSearchFailed(false); return; }
    setLooking(true);
    const ctrl = new AbortController();
    const timer = setTimeout(() => {
      setSearchFailed(false);
      findPlaces(q, ctrl.signal)
        .then(list => { if (!ctrl.signal.aborted) setFound(list); })
        .catch(err => {
          if (ctrl.signal.aborted || (err instanceof Error && err.name === 'AbortError')) return;
          setFound([]); setSearchFailed(true);
        })
        .finally(() => { if (!ctrl.signal.aborted) setLooking(false); });
    }, 400);
    return () => { clearTimeout(timer); ctrl.abort(); };
  }, [search]);

  const [visibleSkin, setVisibleSkin] = useState(settings.skin);
  useEffect(() => {
    const game = engine.current;
    if (!game || game.settings.skin === settings.skin) {
      game?.applySettings(settings);
      setVisibleSkin(settings.skin);
      return;
    }

    // Let the browser paint the indicator before switching facade programs.
    // Even in the throttled settings view, wait for a real draw of the new city.
    const drawn = () => {
      game.map.off('render', drawn);
      frame = requestAnimationFrame(() => {
        setVisibleSkin(settings.skin);
        if (drivingRef.current) showToast(t('skin.switched', { name: t(`skin.${settings.skin}`) }), 2500);
      });
    };
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        game.applySettings(settings);
        game.map.on('render', drawn);
      });
    });
    return () => {
      cancelAnimationFrame(frame);
      game.map.off('render', drawn);
    };
  }, [settings, trip, showToast]);
  useEffect(() => engine.current?.places.setMapLabelFilters(mapLabels), [mapLabels]);
  useEffect(() => {
    const game = engine.current;
    if (!game) return;
    // the engine may refuse (the car not affordable after all): back to the intro, where
    // its reason shows, instead of a hidden plaque and a camera waiting for nothing
    if (!game.setDriving(driving) && driving) {
      setDriving(false);
      setApproaching(false);
      showMenu(true);
      return;
    }
    if (!driving) return;
    // and should the fly-in never start or never report its end, do not hang on it
    const timer = window.setTimeout(() => {
      if (engine.current !== game) return;
      if (!game.driving) { setDriving(false); setApproaching(false); showMenu(true); }
      else if (!game.approaching) setApproaching(false);
    }, 4000);
    return () => window.clearTimeout(timer);
  }, [driving, showMenu]);

  // Behind the menu's picture nothing of the city is drawn: the cards have the graphics card alone.
  useEffect(() => {
    if (engine.current) engine.current.covered = stage === 'menu' && !driving;
  }, [stage, driving, trip]);

  /** The menu's word: load the chosen city, or go straight to its map if it still stands behind. */
  const go = useCallback(() => {
    setSettingsOpen(false);
    setSearchOpen(false);
    window.clearTimeout(riseTimer.current);
    setBrandRising(false);
    setIntroIn(false);
    setStartShare(null);
    const game = engine.current;
    if (game?.booted && trip && !graphicsIssue && sameCity(trip.place, place)) {
      pickedCity.current = false;
      game.covered = false;
      game.camera.showIntroMap();
      setStage('landing');
      return;
    }
    if (pickedCity.current) stashProgress(place);
    pickedCity.current = false;
    setStage('city');
    setTrip({ place });
  }, [graphicsIssue, place, stashProgress, trip]);

  /** W or M on the landing map: off, once the streets there and every vehicle are in (they load on while we choose). */
  const land = useCallback(() => {
    const game = engine.current;
    if (!game || stage !== 'landing' || drivingRef.current) return;
    if (!game.driveReady()) {
      setStartShare(left => left ?? Math.floor(game.driveShare() * 100));
      return;
    }
    setStartShare(null);
    setApproaching(true);
    setDriving(true);
  }, [stage]);
  const waitingToLand = startShare != null;
  useEffect(() => {
    if (!waitingToLand) return;
    const since = performance.now();
    const timer = window.setInterval(() => {
      const game = engine.current;
      if (!game) return;
      if (!game.driveReady() && performance.now() - since < DRIVE_WAIT_MS) {
        setStartShare(Math.floor(game.driveShare() * 100));
        return;
      }
      setStartShare(null);
      setApproaching(true);
      setDriving(true);
    }, 150);
    return () => window.clearInterval(timer);
  }, [waitingToLand]);

  /** Esc: from the landing map back to the menu, the city kept; from a load, the load given up. */
  const backToMenu = useCallback(() => {
    setStartShare(null);
    if (stage === 'city') setTrip(null);
    showMenu(true);
  }, [showMenu, stage]);

  const toggleMapLabel = useCallback((kind: MapLabelKind) => {
    setMapLabels((prev) => {
      const next = { ...prev, [kind]: !prev[kind] };
      saveMapLabelFilters(next);
      return next;
    });
  }, []);
  useEffect(() => {
    engine.current?.setPaused((settingsOpen || exitConfirm || Boolean(eventOffer) || Boolean(eventResult) || Boolean(bountyOffer) || Boolean(rideOffer) || fuelOut || Boolean(travelOffer) || Boolean(serviceOffer) || Boolean(dealerOffer) || towAsk || keysOpen || albumOpen || !!photos || Boolean(bankOffer) || Boolean(transfer) || storyOpen || travelLoad === 'pending') && driving);
  }, [settingsOpen, exitConfirm, eventOffer, eventResult, bountyOffer, rideOffer, fuelOut, travelOffer, serviceOffer, dealerOffer, towAsk, keysOpen, albumOpen, photos, bankOffer, transfer, storyOpen, travelLoad, driving]);
  useEffect(() => {
    drivingRef.current = driving;
    if (!driving) {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
      setStatusToast('');
      setEventOffer(null);
      setEventResult(null);
      setTransfer(null);
      setRideOffer(null);
      // The menu plaque previews the selected car with the carried health fraction.
      if (rosterRef.current) {
        syncRoster(rosterRef.current, rosterStoreRef.current, [{
          id: 'player',
          name: shownName,
          color: '',
          hp: selectedCar.maxHp * menuHealthRatio,
          maxHp: selectedCar.maxHp,
          money: purse,
          wins: 0,
          distance: null,
        }]);
      } else {
        engine.current?.joinNetwork(shownName);
      }
    }
  }, [driving, playerName, defaultName, shownName, purse, selectedCar.maxHp, menuHealthRatio]);
  const update = useCallback((patch: Partial<Settings>) => setSettings(s => {
    const next = { ...s, ...patch };
    try {
      if (patch.theme) localStorage.setItem('cityRider.theme', patch.theme);
      const { theme: _theme, ...rest } = next; // the theme keeps its own key
      localStorage.setItem(SETTINGS_STORE, JSON.stringify({ ...rest, qualityVersion: QUALITY_VERSION }));
    } catch { /* private mode */ }
    return next;
  }), []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (arriveRef.current) return;
      if (e.code === 'KeyV' && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey &&
          !(e.target instanceof HTMLElement && (e.target.isContentEditable || e.target.closest('input,textarea,select')))) {
        const game = engine.current;
        if (game?.driving && !game.paused && !game.approaching && !mapViewOpen && !photos && !rulesOpen) {
          e.preventDefault();
          void takePhoto(game.map);
        }
        return;
      }
      if (e.code === 'Escape') {
        if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
          (e.target as HTMLElement).blur();
        }
        e.preventDefault();
        if (!drivingRef.current && (stage === 'city' || stage === 'landing')) backToMenu();
        else if (drivingRef.current || stage === 'menu') setSettingsOpen(open => !open);
        return;
      }
      if (e.code === 'KeyY' && !e.repeat
        && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement || e.target instanceof HTMLTextAreaElement)) {
        // Y: the next architecture style (remembered like the settings choice)
        e.preventDefault();
        update({ skin: SKINS[(SKINS.indexOf(settings.skin) + 1) % SKINS.length] });
        return;
      }
      if (e.code === 'KeyK' && !e.repeat
        && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement || e.target instanceof HTMLTextAreaElement)) {
        e.preventDefault();
        setKeysOpen(true);
        return;
      }
      if (e.code === 'KeyE' && !e.repeat && drivingRef.current
        && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement || e.target instanceof HTMLTextAreaElement)) {
        e.preventDefault();
        // the police after us: no tow (the engine says why)
        if (engine.current?.refuseTow()) return;
        setTowAsk((open) => !open);
        return;
      }
      if (e.code === 'KeyC' && !e.repeat && introIn && shownCars.length && !drivingRef.current
        && !settingsOpen && !keysOpen && !exitConfirm && !e.ctrlKey && !e.metaKey && !e.altKey
        && !(e.target instanceof HTMLElement && (e.target.isContentEditable || e.target.closest('input, select, textarea')))) {
        e.preventDefault();
        const step = e.shiftKey ? -1 : 1;
        setCar(index => {
          const at = Math.max(0, shownCars.indexOf(introCars[index]));
          return introCars.indexOf(shownCars[(at + step + shownCars.length) % shownCars.length]);
        });
        return;
      }
      if (e.code !== 'KeyW' && e.code !== 'KeyM' || e.repeat || drivingRef.current) return;
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement || e.target instanceof HTMLTextAreaElement) return;
      if (stage === 'landing') {
        e.preventDefault();
        land();
      } else if (e.code === 'KeyW' && introIn && !settingsOpen && garageIds.includes(introCars[car].id)) {
        e.preventDefault();
        go();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [stage, introIn, car, garageIds, shownCars, purse, settingsOpen, keysOpen, exitConfirm, settings.skin, update, mapViewOpen, photos, rulesOpen, takePhoto, go, land, backToMenu]);
  useEffect(() => () => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    window.clearTimeout(placeFlashTimer.current);
  }, []);

  // stats panel: wraps the world's GL context only while it is shown
  useEffect(() => {
    if (!perfOn || !booted) return;
    const gl = host.current?.querySelector('canvas')?.getContext('webgl2') ?? null;
    if (!gl) return;
    perfGl.current = gl;
    const monitor = new PerfMonitor(gl, (snapshot) => perfListener.current?.(snapshot));
    const map = engine.current?.map;
    if (map) map.perfMonitor = monitor;
    return () => {
      if (map?.perfMonitor === monitor) map.perfMonitor = null;
      monitor.dispose(); perfGl.current = null; perfListener.current?.(null); setBench(null);
    };
  }, [perfOn, booted, trip]);

  const runBench = () => {
    const gl = perfGl.current;
    const map = engine.current?.map;
    if (!gl || !map) return;
    const monitor = map.perfMonitor;
    map.perfMonitor = null;
    try {
      setBench(benchmark(gl, () => map.redraw()));
    } finally {
      map.perfMonitor = monitor;
      monitor?.resumeAfterBenchmark();
    }
  };
  useEffect(() => {
    if (!perfOn) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'KeyB' && !e.repeat && !(e.target instanceof HTMLInputElement)) runBench();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [perfOn]);

  const closeSettings = () => setSettingsOpen(false);
  const askExit = () => setExitConfirm(true);
  const cancelExit = () => setExitConfirm(false);
  /** Start over: wipe the run (money, garage, position, bounty), keep preferences, reload clean. */
  const confirmRestart = async () => {
    wipingRef.current = true;
    wipeProgress();
    await Promise.all([clearPictures(), flushProfile()]);
    window.location.reload();
  };
  // Rebuild from the pre-mission save just as on arrival in another city. This also
  // discards trains, projectiles, burning windows, props and streamed-out damage.
  const returnFromPurgatory = (drive: boolean) => {
    const run = engine.current?.purgatory;
    if (!run) return;
    run.finish(); // also settle a direct exit to the menu
    const { save, start } = run;
    writeSave(save);
    carryRef.current = savedCarry(save);
    keepPurse(save.money);
    setMenuHealthRatio(carryRef.current.hpRatio);
    cityHopRef.current = true;
    arriveRef.current = drive;
    returnStart.current = start;
    if (drive) {
      setLoadRound(round => round + 1);
      setTravelLoad('pending');
    }
    setCar(introCars.findIndex(car => car.id === save.carId));
    setMapViewOpen(false);
    const back = { ...world, coords: [...save.position] as [number, number], heading: save.heading * 180 / Math.PI };
    setPlace(back);
    // to the menu: the city is built again when we set off
    setTrip(drive ? { place: back } : null);
  };
  const dismissResult = () => {
    setEventResult(null);
    if (engine.current?.purgatory) returnFromPurgatory(true);
    else engine.current?.finishResult();
  };
  const confirmExit = () => {
    // Same intro as a reload: keep money / garage, calm map — do not wipe the run.
    if (engine.current?.purgatory) returnFromPurgatory(false);
    else {
      stashProgress();
      engine.current?.leaveToMenu();
    }
    setExitConfirm(false);
    setSettingsOpen(false);
    setDriving(false);
    showMenu(true);
    setApproaching(false);
    setFuelOut(false);
    setTravelOffer(null);
    setServiceOffer(null);
    setDealerOffer(null);
    setBountyOffer(null);
    setRideOffer(null);
    setBankOffer(null);
    setEventOffer(null);
    setEventResult(null);
  };

  // Persist progress while driving so a refresh returns to the same intro + purse
  useEffect(() => {
    if (!driving) return;
    const persist = () => {
      if (wipingRef.current || arriveRef.current) return;
      const game = engine.current;
      // null while the engine is still booting — keep the old save untouched
      const save = game?.snapshot({ name: world.name, country: world.country, coords: world.coords });
      if (save) {
        writeSave(save);
        keepPurse(save.money);
        if (save.garage) setGarageIds(keepGarage(save.garage));
      }
    };
    persist();
    const id = window.setInterval(persist, 2500);
    const onLeave = (event: Event) => { if (event.type === 'pagehide' || document.hidden) persist(); };
    window.addEventListener('pagehide', onLeave);
    document.addEventListener('visibilitychange', onLeave);
    return () => {
      window.clearInterval(id);
      // off the road: the intro's purse is the one we had at that moment, not the last save's
      const game = engine.current;
      if (game?.runStarted && !wipingRef.current && !arriveRef.current) keepPurse(Math.floor(game.playerMoney));
      window.removeEventListener('pagehide', onLeave);
      document.removeEventListener('visibilitychange', onLeave);
    };
  }, [driving, world, keepPurse]);

  const query = search.trim().toLowerCase();
  const ownsStarter = garageIds.includes(introCars[car].id);
  // the fighter is not won but stolen off an airfield, the service cars off the kerb
  /** Buy a car in the menu at the start of a game: the money and the car kept in the save there is. */
  const buyInGarage = (carId: string) => {
    const game = engine.current;
    if (!game) {
      // no city yet: the purse and the garage are the carry's, which the engine starts from
      const bought = buyFromCarry(carryRef.current, carId);
      if (!bought) return;
      carryRef.current = bought;
      keepPurse(bought.money);
      setGarageIds(bought.garage ?? []);
      return;
    }
    if (game.buyFromGarage(carId) == null) return;
    const save = game.snapshot(world);
    if (!save) return;
    // The preview can still be switching when the click arrives.
    save.carId = carId;
    writeSave(save);
    keepPurse(save.money);
    setGarageIds(save.garage ?? []);
  };
  const chosen = (c: City) => sameCity(c, place);
  const option = (c: City) => (
    <button
      key={c.name + '|' + c.coords[0].toFixed(3) + '|' + c.coords[1].toFixed(3)}
      className={'city-option ' + (chosen(c) ? 'selected' : '')}
      onClick={() => {
        // only chosen here: the city loads when we set off
        pickedCity.current = true;
        setPlace(c);
        setSearch(placeLabel(c).name);
        setSearchOpen(false);
      }}
    >
      <span className="city-option-main">
        <span>{placeLabel(c).name}</span>
        <em>{cityNote(c)}</em>
      </span>
      <small>{placeLabel(c).country}</small>
      {chosen(c) && <b>↗</b>}
    </button>
  );

  const mapLabelMid = Math.ceil(MAP_LABEL_KINDS.length / 2);
  const mapLabelRows = [MAP_LABEL_KINDS.slice(0, mapLabelMid), MAP_LABEL_KINDS.slice(mapLabelMid)];

  const settingsForm = (
    <div className="ui-form">
      <div className="ui-theme-row">
        <span>{t('settings.langTheme')}</span>
        <div className="ui-theme" role="group" aria-label={t('settings.theme')}>
          <select aria-label={t('settings.language')} value={lang} onChange={e => setLang(e.target.value as Lang)}>{LANGS.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}</select>
          <button type="button" className={`ui-theme-btn${settings.theme === 'light' ? ' is-on' : ''}`} aria-pressed={settings.theme === 'light'} aria-label={t('theme.light')} onClick={() => update({ theme: 'light' as Theme })}>
            <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><circle cx="12" cy="12" r="4" fill="currentColor"/><path d="M12 2v2.5M12 19.5V22M4.2 4.2l1.8 1.8M18 18l1.8 1.8M2 12h2.5M19.5 12H22M4.2 19.8 6 18M18 6l1.8-1.8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" fill="none"/></svg>
          </button>
          <button type="button" className={`ui-theme-btn${settings.theme === 'night' ? ' is-on' : ''}`} aria-pressed={settings.theme === 'night'} aria-label={t('theme.night')} onClick={() => update({ theme: 'night' as Theme })}>
            <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M16.5 3.5a8.5 8.5 0 1 0 4 14.2A7 7 0 1 1 16.5 3.5Z" fill="currentColor"/></svg>
          </button>
        </div>
      </div>
      <label>{t('settings.skin')}<select value={settings.skin} onChange={e => update({ skin: e.target.value as Settings['skin'] })}>{SKINS.map(id => <option key={id} value={id}>{t(`skin.${id}`)}</option>)}</select></label>
      <label>{t('settings.quality')}<select value={settings.quality} onChange={e => update({ quality: e.target.value as Settings['quality'] })}><option value="low">{t('quality.low')}</option><option value="medium">{t('quality.medium')}</option><option value="high">{t('quality.high')}</option><option value="ultra">{t('quality.ultra')}</option></select></label>
      <label>{t('settings.sensitivity')}<input type="range" min="0.3" max="2" step="0.1" value={settings.sensitivity} onChange={e => update({ sensitivity: Number(e.target.value) })} /></label>
      <label>{settings.volume > 0 ? t('settings.volume') : t('settings.volumeOff')}<input type="range" min="0" max="1" step="0.05" value={settings.volume} onChange={e => update({ volume: Number(e.target.value) })} /></label>
      <label className="toggle">{t('settings.stats')}<input type="checkbox" checked={perfOn} onChange={e => toggleStats(e.target.checked)} /></label>
      <ServerStatus />
      <div className="ui-form-buttons">
        <button type="button" className="ui-btn is-ghost" onClick={() => { setSettingsOpen(false); setAlbumOpen(true); }}>{t('album.title')}</button>
        <button type="button" className="ui-btn is-ghost" onClick={() => { setSettingsOpen(false); openPhotos(); }}>{t('photo.title')}</button>
        <button type="button" className="ui-btn is-ghost" onClick={() => { setSettingsOpen(false); setKeysOpen(true); }}>{t('keys.open')} · K</button>
        <button type="button" className="ui-btn is-ghost" onClick={() => { setSettingsOpen(false); setRulesOpen(true); }}>{t('rules.open')}</button>
        <button type="button" className="ui-btn is-ghost" onClick={() => { setSettingsOpen(false); setStoryOpen(true); }}>{t('story.open')}</button>
        <button type="button" className="ui-btn is-ghost" onClick={() => setRestartConfirm(true)}>{t('settings.restart')}</button>
      </div>
    </div>
  );

  // who and where to, one line over the menu's card: the name, the purse, the city
  const tripLine = (
    <div className="intro-trip">
      <label className="intro-field">
      <span className="intro-dest-label">{t('intro.driver')}</span>
      <input
        className="ui-input intro-name"
        aria-label={t('net.name')}
        placeholder={defaultName}
        maxLength={24}
        value={playerName}
        onChange={e => {
          const value = e.target.value;
          setPlayerName(value);
          try { progressStore.setItem('cityRider.name', value.trim()); } catch { /* private mode */ }
          engine.current?.joinNetwork(value.trim() || defaultName);
        }}
      />
      </label>
      {/* the purse the showroom buys with: shown even before a save, it is what there is to spend */}
      <div className="intro-purse" role="group" aria-label={t('roster.coins', { n: formatNumber(purse) })}>
        <span aria-hidden="true"><Price value={purse} /></span>
      </div>
      <div className="city-search">
        <label className="search intro-dest">
          <span className="intro-dest-label">{t('intro.destination')}</span>
          <input
            className="ui-input intro-city"
            aria-label={t('intro.destination')}
            placeholder={placeLabel(place).name}
            value={search}
            onFocus={() => setSearchOpen(search.trim().length >= 2)}
            onChange={e => {
              const value = e.target.value;
              setSearch(value);
              setSearchOpen(value.trim().length >= 2);
            }}
          />
        </label>
        {searchOpen && query.length >= 2 && (
          <div className="city-list">
            {found.map(option)}
            {looking && <p className="empty">{t('search.looking')}</p>}
            {!looking && searchFailed && <p className="empty">{t('search.failed')}</p>}
            {!looking && !searchFailed && !found.length && <p className="empty">{t('search.none')}</p>}
          </div>
        )}
      </div>
    </div>
  );
  const goButton = (
    <button
      className="ui-btn drive"
      disabled={!ownsStarter}
      title={ownsStarter ? undefined : t('intro.buyFirst')}
      onClick={go}
    >
      {t('drive')}
    </button>
  );
  const clockShown = booted && driving && !approaching && (mapViewOpen || placeFlash);
  return (
    <main className={`game-shell${driving ? ' is-driving' : ''}`} data-theme={settings.theme}>
      <div ref={host} className="map" />
      {visibleSkin !== settings.skin && !graphicsIssue && (
        <div className={`skin-loading${clockShown ? ' is-under-clock' : ''}`} role="status">
          {t('skin.loading', { name: t(`skin.${settings.skin}`) })}
        </div>
      )}
      <div ref={aimRef} className="aim-reticle" aria-hidden="true"><span /></div>
      {/* in the game and on its map only, not over the intro (hidden, not unmounted: the rose keeps its turn) */}
      <div className="map-compass" style={driving ? undefined : { display: 'none' }}>
        <div className="compass" role="button" tabIndex={-1} title={t('compass.north')} onDoubleClick={() => engine.current?.camera.faceNorth()}>
          <div className="compass-rose" ref={compassRef}>
            <i className="compass-needle" />
            <b className="compass-n">N</b>
          </div>
        </div>
        <div className="map-scale" aria-hidden="true" hidden={!mapViewOpen || approaching}>
          <span className="map-scale-fit" ref={scaleBarRef}>
            <span className="map-scale-row">
              <b>0</b>
              <b ref={scaleLabelRef} />
            </span>
            <i className="map-scale-bar" />
          </span>
        </div>
      </div>
      {/* a new still each time the city loads again (a trip, a reload of the world) */}
      <LoadingScreen key={loadRound} text={graphicsIssue ? t(graphicsIssue) : status || t('loading.city')}
        retry={graphicsIssue ? { label: t('transfer.retry'), run: () => {
          if (!arriveRef.current) { setDriving(false); setStage('city'); }
          setTrip({ place: world });
        } }
          : terrainStalled ? { label: t('transfer.retry'), run: () => engine.current?.feed.retryTerrain() } : undefined}
        out={!graphicsIssue && booted && (driving ? travelLoad !== 'pending' : stage === 'landing')}
        still={!graphicsIssue && !driving && stage === 'menu'} travel={travelLoad != null}
        barRef={(node) => { loadTrack.current = node; if (node && loadProgress.current > 0) {
          const pct = Math.round(loadProgress.current * 100);
          node.setAttribute('aria-valuenow', String(pct));
          const fill = node.firstElementChild as HTMLElement | null;
          if (fill) fill.style.width = `${pct}%`;
        } }} />
      {introIn || driving ? <PlayerProfile driving={driving} /> : null}
      {perfOn && <PerfOverlay mode={t('settings.stats')} subscribe={subscribePerf} bench={bench} onBench={runBench} />}
      {stage === 'landing' && !driving && (
        <div className="map-hint landing-hint" role="status">
          {startShare != null ? <span>{t('landing.wait', { n: startShare })}</span> : <>
            <span>{t('landing.pick')}</span>
            <span>{t('landing.start').split(/\b([WM])\b/).map((part, i) => i % 2 ? <kbd key={i}>{part}</kbd> : part)}</span>
          </>}
          <small>{t('landing.back')}</small>
        </div>
      )}
      {!driving && stage !== 'landing' && (
        <div className={`brand-stage${!brandRising ? ' is-booting' : introIn ? ' is-ready' : ' is-revealing'}${brandRising && darkMap ? ' is-map-dark' : ''}`}>
          <div className="map-loader-bg" aria-hidden={brandRising} />
          {/* on the dev server only: the check stands, a click away from the menu */}
          {process.env.NODE_ENV === 'development' && introIn && <a className="dev-stands-link" href="/stands">Стенды</a>}
          <div className="brand-stage-stack">
            <div ref={loadingLogo} className="brand stage-brand">
              <BrandWheel ref={loadingWheel}
                onPointerDown={grabWheel} onPointerMove={turnWheel} onPointerUp={releaseWheel} onPointerCancel={releaseWheel}
                onDragStart={(e) => e.preventDefault()} /> omni rider
            </div>
            <div className="brand-stage-slot" aria-live="polite">
              <div className={`boot-preload${stage === 'menu' ? ' is-out' : ''}`}>
                <span className="live-dot" />
                <span>{status || t('loading.city')}</span>
              </div>
              {introIn && !albumOpen && !photos && (
                <section className="intro">
                  <div className={`trip-card${settingsOpen ? ' is-settings' : ''}`}>
                    {settingsOpen ? (
                      <>
                        <h2 className="ui-title">{t('settings.title')}</h2>
                        {settingsForm}
                        <div className="ui-actions">
                          <button type="button" className="ui-btn" onClick={closeSettings}>{t('settings.back')}</button>
                        </div>
                      </>
                    ) : (
                      <>
                        {/* at the start of a game the menu sells, and dresses up what it sells;
                            after it, it shows our cars: new ones come from a showroom in town or
                            off the kerb. They are dressed up at a car service, and here too, by
                            exception: the beasts fit in no car service */}
                        {fresh || !garageIds.length ? (
                          <CarShowroom cars={shownCars} index={shownIndex} onIndex={i => setCar(introCars.indexOf(shownCars[i]))}
                            money={purse} owned={garageIds} onBuy={buyInGarage} toolsOpen
                            locked={entry => isShopCar(entry.id) ? null : vehicleUnlockHint(entry.id)}
                            top={tripLine} go={goButton} />
                        ) : (
                          <CarCarousel cars={shownCars} index={shownIndex} onIndex={i => setCar(introCars.indexOf(shownCars[i]))} top={tripLine} toolsOpen>
                            <div className="car-buy">{goButton}</div>
                          </CarCarousel>
                        )}
                      </>
                    )}
                  </div>
                </section>
              )}
            </div>
          </div>
        </div>
      )}
      <header className={driving ? 'game-header is-driving' : 'game-header'} />
      {booted && (
        <div className={`map-label-filters${mapViewOpen && driving && !approaching ? '' : ' is-hidden'}`} role="toolbar" aria-label={t('map.labels')}>
          {mapLabelRows.map((row, rowIndex) => (
            <div key={rowIndex} className="map-label-row">
              {row.map((kind, index) => {
                const on = mapLabels[kind];
                return (
                  <span key={kind} className="map-label-item">
                    {index > 0 && <span className="map-label-sep" aria-hidden>·</span>}
                    <button
                      type="button"
                      className={`map-label-chip is-${kind}${on ? '' : ' is-off'}`}
                      aria-pressed={on}
                      onClick={() => toggleMapLabel(kind)}
                    >
                      {t(mapLabelMessageKey(kind))}
                    </button>
                  </span>
                );
              })}
            </div>
          ))}
        </div>
      )}
      {/* before the clock, which gives way to it (see .survival-hud in globals.css) */}
      {driving && !mapViewOpen && <div className="survival-hud" hidden ref={survivalHud} />}
      {booted && (
        // on the M map, and for a moment on coming to a new place (not on the intro screen)
        <div className={`clock-hud${clockShown ? '' : ' is-hidden'}`} aria-hidden="true">
          <span className="local-place" ref={placeRef} />
          <span className="local-district" ref={districtRef} hidden />
          <span className="local-clock" ref={clockRef} />
        </div>
      )}
      {/* the corner plaques are the road's: in the menu the name and the purse stand on the trip plaque */}
      <div className={`roster-hud${!driving ? ' is-hidden' : ''}`} ref={rosterRef} aria-label={t('hud.racers')} />
      <WalletHud purse={purse} known={purseKnown} hidden={!driving} subscribe={subscribeWallet} />

      {driving && approaching && loadingSpawn && <div role="status" className="mission-toast">{t('status.streets')}</div>}
      {driving && !approaching ? (
        <>
          <FuelGauge subscribe={subscribeFuel} />
          <NetHud subscribe={subscribeNet} send={sendChat} />
          <div className="speed-hud">
            <span className="speed-value" role="group" aria-label={t('hud.speed')}>
              <strong ref={speedRef}>00</strong>
              {t('hud.kmh')}
            </span>
            <div className="altimeter" ref={flightRef} role="group" aria-label={t('hud.altitude')} hidden>
              <b ref={heightRef} />
              <small ref={climbRef} />
            </div>
            <div className="nitro-bar" ref={nitroRef} aria-hidden="true"><i /></div>
          </div>
          {statusToast && <div className="mission-toast" role="status">{statusToast}</div>}
        </>
      ) : null}

      {/* a confirmation takes the settings' place, so the two never show through each other; "no" brings them back */}
      {settingsOpen && driving && !exitConfirm && !restartConfirm && (
        <Dialog
          title={t('settings.title')}
          onBackdrop={closeSettings}
          actions={<>
            <button type="button" className="ui-btn" onClick={closeSettings}>{t('settings.resume')}</button>
            {engine.current?.purgatory && <button type="button" className="ui-btn is-ghost" onClick={() => {
              closeSettings();
              engine.current?.board.endPurgatory();
            }}>{t('purgatory.leave')}</button>}
            <button type="button" className="ui-btn is-ghost" onClick={askExit}>{t('settings.exit')}</button>
          </>}
        >
          {settingsForm}
        </Dialog>
      )}

      {keysOpen && <KeysHelp onClose={closeKeys} />}
      {rulesOpen && <RulesDialog onClose={() => setRulesOpen(false)} />}
      {photos && <PhotoAlbum initial={photos} close={closePhotos} />}
      {albumOpen && <StickerAlbum owned={garageIds} onClose={closeAlbum} />}
      {storyOpen && <IntroMovie volume={settings.volume} loadingLogo={loadingLogo} onClose={() => setStoryOpen(false)} />}

      {exitConfirm && (
        <Dialog
          tone="alert"
          title={t('settings.exit.confirm')}
          onBackdrop={cancelExit}
          actions={<>
            <button type="button" className="ui-btn" autoFocus onClick={cancelExit}>{t('settings.exit.no')}</button>
            <button type="button" className="ui-btn is-ghost" onClick={confirmExit}>{t('settings.exit.yes')}</button>
          </>}
        >
          <p className="ui-text">{t('settings.exit.text')}</p>
        </Dialog>
      )}

      {restartConfirm && (
        <Dialog
          tone="alert"
          title={t('settings.restart.confirm')}
          onBackdrop={() => setRestartConfirm(false)}
          actions={<>
            <button type="button" className="ui-btn" autoFocus onClick={() => setRestartConfirm(false)}>{t('settings.restart.no')}</button>
            <button type="button" className="ui-btn is-ghost" onClick={confirmRestart}>{t('settings.restart.yes')}</button>
          </>}
        >
          <p className="ui-text">{t('settings.restart.text')}</p>
        </Dialog>
      )}

      {/* the short wait for the arrival's ground goes unannounced; only a failure asks */}
      {transfer === 'failed' && driving && (
        <Dialog title={t('transfer.title')} actions={transfer === 'failed' ? <>
          <button type="button" className="ui-btn" autoFocus onClick={() => engine.current?.retryTransfer()}>{t('transfer.retry')}</button>
          <button type="button" className="ui-btn is-ghost" onClick={() => engine.current?.cancelTransfer()}>{t('tow.cancel')}</button>
        </> : undefined}>
          <p className="ui-text" role="status">{t('transfer.failed')}</p>
        </Dialog>
      )}

      {fuelOut && driving && !transfer && (
        <Dialog
          tone="alert"
          title={t(battery ? 'battery.out.title' : 'fuel.out.title')}
          actions={<button type="button" className="ui-btn" autoFocus onClick={() => engine.current?.evacuate()}>{t('fuel.out.button', { cost: EVACUATION_COST })}</button>}
        >
          <p className="ui-text">{t(battery ? 'battery.out.text' : 'fuel.out.text', { cost: EVACUATION_COST })}</p>
        </Dialog>
      )}

      {towAsk && driving && !fuelOut && (
        <Dialog
          title={t('tow.title')}
          actions={<>
            <button type="button" className="ui-btn" autoFocus onClick={() => { engine.current?.evacuate(); setTowAsk(false); }}>{t('fuel.out.button', { cost: EVACUATION_COST })}</button>
            <button type="button" className="ui-btn is-ghost" onClick={() => setTowAsk(false)}>{t('tow.cancel')}</button>
          </>}
        >
          <p className="ui-text">{t(battery ? 'tow.battery' : 'tow.text', { cost: EVACUATION_COST })}</p>
        </Dialog>
      )}

      {serviceOffer && driving && !fuelOut && (
        <ServiceDialog
          offer={serviceOffer}
          onBuy={(units) => (serviceOffer.kind === 'fuel' ? engine.current?.shops.buyFuel(units) : engine.current?.shops.repairCar())}
          onLeave={() => engine.current?.shops.leaveService()}
        />
      )}

      {bankOffer && driving && !fuelOut && (
        <BankDialog
          offer={bankOffer}
          onBorrow={(amount) => engine.current?.shops.borrow(amount)}
          onRepay={() => engine.current?.shops.repayLoan()}
          onLeave={() => engine.current?.shops.leaveBank()}
        />
      )}

      {dealerOffer && driving && !fuelOut && (
        <DealershipDialog
          offer={dealerOffer}
          onBuy={(carId) => engine.current?.dealer.buy(carId)}
          onLeave={() => engine.current?.dealer.leave()}
        />
      )}

      {travelOffer && driving && !fuelOut && (
        <TravelDialog
          offer={travelOffer}
          current={world}
          onStay={() => engine.current?.travel.decline()}
          onBuy={(city) => {
            const kind = travelOffer.kind;
            const carry = engine.current?.travel.buyTicket(city.coords);
            if (!carry) return;
            cityHopRef.current = true;
            carryRef.current = carry;
            keepPurse(carry.money);
            setMenuHealthRatio(carry.hpRatio);
            arriveRef.current = true;
            setLoadRound((round) => round + 1);
            setTravelLoad('pending');
            setStatus(t('loading.city'));
            setTravelOffer(null);
            setApproaching(false);
            setSearch(placeLabel(city).name);
            // land at the airport (or port) nearest to the chosen place
            fetch(asset(`/api/hub?kind=${kind}&lat=${city.coords[1]}&lng=${city.coords[0]}`), { signal: AbortSignal.timeout(12000) })
              .then((response) => response.json() as Promise<[number, number] | null>)
              .catch(() => null)
              .then((hub) => {
                const next = hub ? { ...city, coords: hub } : city;
                setPlace(next);
                setTrip({ place: next });
              });
          }}
        />
      )}

      {bountyOffer && driving && !settingsOpen && (
        <Dialog
          title={t('bounty.title')}
          actions={<>
            <button type="button" className="ui-btn" autoFocus onClick={() => engine.current?.wanted.accept()}>{t('bounty.take')}</button>
            <button type="button" className="ui-btn is-ghost" onClick={() => engine.current?.wanted.decline()}>{t('bounty.later')}</button>
          </>}
        >
          <p className="ui-text">{t('bounty.text', { name: bountyOffer.name, car: bountyOffer.car, place: bountyOffer.place, country: bountyOffer.country, km: formatNumber(bountyOffer.km) })}</p>
          <div className="ui-row ui-wallet is-reward"><span>{t('bounty.reward')}</span><Price value={bountyOffer.reward} /></div>
        </Dialog>
      )}

      {rideOffer && driving && !settingsOpen && (
        <Dialog
          title={t(
            rideOffer.kind === 'bus' ? 'bus.offer.title'
              : rideOffer.kind === 'ambulance' ? 'ambulance.offer.title'
                : 'taxi.offer.title',
          )}
          actions={<>
            <button type="button" className="ui-btn" autoFocus onClick={() => engine.current?.jobs.acceptRide()}>
              {t(
                rideOffer.kind === 'bus' ? 'bus.take'
                  : rideOffer.kind === 'ambulance' ? 'ambulance.take'
                    : 'taxi.take',
              )}
            </button>
            <button type="button" className="ui-btn is-ghost" onClick={() => engine.current?.jobs.declineRide()}>
              {t(
                rideOffer.kind === 'bus' ? 'bus.later'
                  : rideOffer.kind === 'ambulance' ? 'ambulance.later'
                    : 'taxi.later',
              )}
            </button>
          </>}
        >
          <p className="ui-text">
            {rideOffer.kind === 'bus'
              ? t('bus.offer.text', { n: formatNumber(rideOffer.n), place: rideOffer.place, km: formatNumber(rideOffer.km) })
              : rideOffer.kind === 'ambulance'
                ? t(rideOffer.place === 'burn' ? 'ambulance.offer.burn' : 'ambulance.offer.crash', { n: formatNumber(rideOffer.n) })
                : t('taxi.offer.text', { km: formatNumber(rideOffer.km) })}
          </p>
          <div className="ui-row ui-wallet is-reward"><span>{t('bounty.reward')}</span><Price value={rideOffer.reward} /></div>
        </Dialog>
      )}

      {eventOffer && driving && !settingsOpen && !eventResult && (
        <Dialog
          title={t(`event.${eventOffer.kind}`)}
          actions={<>
            <button type="button" className="ui-btn" autoFocus disabled={eventOffer.preparing} onClick={() => engine.current?.board.acceptEvent()}>
              {eventOffer.preparing ? t('race.preparing') : eventOffer.kind === 'delivery' || eventOffer.kind === 'collect' ? t('event.take') : t('event.play')}
            </button>
            <button type="button" className="ui-btn is-ghost" onClick={() => engine.current?.board.declineEvent()}>{t('event.later')}</button>
          </>}
        >
          <p className="ui-text">
            {eventOffer.kind === 'delivery'
              ? t('event.delivery.text', { item: t(`item.${eventOffer.item ?? 'box'}`), km: formatNumber(eventOffer.km ?? 0) })
              : eventOffer.kind === 'collect'
                ? t('event.collect.text', { n: eventOffer.boxes ?? 10 })
                : eventOffer.kind === 'arena'
                  ? t('event.arena.text', { fee: formatNumber(ARENA_FEE) })
                  : eventOffer.kind === 'race'
                    ? t('event.race.text', { fee: formatNumber(RACE_FEE) })
                    : eventOffer.kind === 'invasion' && eventOffer.invasionVariant
                      ? t(`invasion.${eventOffer.invasionVariant}.text`)
                      : t(`event.${eventOffer.kind}.text`)}
          </p>
          {eventOffer.reward != null && (
            <div className="ui-row ui-wallet is-reward"><span>{t(eventOffer.kind === 'purgatory' ? 'purgatory.rate' : 'bounty.reward')}</span><Price value={eventOffer.reward} /></div>
          )}
        </Dialog>
      )}

      {eventResult && driving && !settingsOpen && !transfer && (() => {
        const busParts = eventResult.kind === 'bus' ? (eventResult.name ?? '').split(':') : null;
        const busStop = Boolean(busParts && busParts[0] !== 'tour');
        const cash = eventResult.cash ?? 0;
        const title =
          eventResult.kind === 'arrest' ? t('arrest.title')
            // a stolen car to keep or sell is a trophy; one sold after a chase, the black market
            : eventResult.kind === 'hijack' ? t(eventResult.spoils ? 'hijack.plane.title' : 'hijack.title')
            : eventResult.kind === 'heist' ? t('heist.title')
              : eventResult.kind === 'bounty' ? t('bounty.title')
                : eventResult.kind === 'fire' ? t('event.fire')
                  : eventResult.kind === 'impound' ? t('event.impound')
                    : eventResult.kind === 'taxi' ? t('event.taxi')
                      : eventResult.kind === 'bus' ? t('event.bus')
                        : eventResult.kind === 'ambulance' ? t('event.ambulance')
                          : t(`event.${eventResult.kind}`);
        const fight = ['invasion', 'ufo', 'dragon', 'future'].includes(eventResult.kind);
        // a fight's own words (where the story stands now, what comes next)
        const text = fight && eventResult.text ? eventResult.text
          : eventResult.kind === 'invasion' || eventResult.kind === 'battle' || eventResult.kind === 'dragon'
          ? t(`${eventResult.kind}.${eventResult.won ? 'won' : 'lost'}`)
          : eventResult.kind === 'arrest' ? eventResult.name ?? t('heist.arrested', { fine: formatNumber(cash) }) : busStop
          ? t(busParts![0] === 'alight' ? 'bus.alight' : 'bus.board', {
              n: busParts![1] || String(Math.max(1, Math.round(cash / 10))),
            })
          : eventResult.kind === 'ambulance' && eventResult.won
            ? t('ambulance.won', { n: eventResult.name ?? '1' })
            : eventResult.kind === 'hijack' && eventResult.won
              ? t('hijack.won', { car: eventResult.name ?? '' })
              : eventResult.kind === 'heist' && eventResult.won
                ? t('heist.won')
                : eventResult.kind === 'bounty' && !eventResult.won
                  ? t('bounty.escaped', { name: eventResult.name ?? '' })
                  : eventResult.kind === 'arena' && !eventResult.won
                    ? t('arena.lost')
                    : eventResult.kind === 'race' && !eventResult.won
                      ? (eventResult.name ? t('race.lost', { name: eventResult.name }) : t('race.timeout'))
                      : t('event.success');
        // a stolen car: into the garage (saved at once), or sold
        const keepSpoils = () => {
          const game = engine.current;
          if (game?.crime.keepSpoils()) {
            const save = game.snapshot(world);
            if (save) { setGarageIds(save.garage ?? []); writeSave(save); }
          }
          setEventResult(null);
          game?.finishResult();
        };
        const sellSpoils = () => {
          engine.current?.crime.sellSpoils();
          setEventResult(null);
          engine.current?.finishResult();
        };
        // what came into the garage (or a theft's car not there yet): its card
        const fresh = eventResult.spoils ? (eventResult.spoils.owned ? [] : [eventResult.spoils.carId]) : eventResult.unlockedIds ?? [];
        return (
          <Dialog
            title={title}
            wide={fresh.length > 1}
            tone={eventResult.won ? 'default' : 'alert'}
            onBackdrop={() => { if (eventResult.spoils) (eventResult.spoils.owned ? sellSpoils : keepSpoils)(); else dismissResult(); }}
            actions={eventResult.spoils ? (
              <>
                {!eventResult.spoils.owned && <button type="button" className="ui-btn" autoFocus onClick={keepSpoils}>{t('hijack.keep')}</button>}
                <button type="button" className="ui-btn" autoFocus={eventResult.spoils.owned} onClick={sellSpoils}>{t('hijack.sell')} · <Price value={eventResult.spoils.price} /></button>
              </>
            ) : (
              <button type="button" className="ui-btn" autoFocus onClick={dismissResult}>{t('event.result.ok')}</button>
            )}
          >
            {fresh.length > 0 && <NewCarCards ids={fresh} owned={!eventResult.spoils} />}
            <p className="ui-text">{eventResult.text ?? text}</p>
            {eventResult.unlocked && <p className="ui-text">{t('garage.reward', { car: eventResult.unlocked })}</p>}
            {(eventResult.won || eventResult.kind === 'purgatory') && cash > 0 && (
              <div className="ui-row ui-wallet is-payout"><span>+ <Price value={cash} /></span></div>
            )}
          </Dialog>
        );
      })()}
    </main>
  );
}
