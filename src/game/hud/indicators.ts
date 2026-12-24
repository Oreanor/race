import { formatNumber, getLang, t } from '@/i18n';
import { bearingTo } from '../Bounty.ts';
import { metersBetween, type Position } from '../VehicleController.ts';

// Screen indicators for things in the world (bots, other players, mission goals):
// a pin over the target while it is near and in view, otherwise an arrow on the
// screen edge pointing at it by compass bearing (works far ahead or behind the camera).

export type Indicator = { element: HTMLElement; arrow: HTMLElement; distance: HTMLElement };

/** On-screen pin only when the target is close enough to see; else always an edge arrow. */
export const MARKER_PIN_METERS = 200;

/** Every metre when close, tens from a hundred on: at speed nobody reads the last digit, and each change of it is a text laid out and painted. */
function rangeValue(meters: number) {
  if (meters < 100) return Math.round(meters);
  if (meters < 1000) return Math.round(meters / 10) * 10;
  return meters >= 100000 ? Math.round(meters / 1000) : Math.round(meters / 100) / 10;
}

/** "340 m", "1.2 km", "1 250 km". */
export function formatRange(meters: number) {
  return t(meters >= 1000 ? 'unit.km' : 'unit.m', { n: formatNumber(rangeValue(meters)) });
}

// Keep only the last displayed value per label. Projection, distance and
// visibility are still evaluated on every frame, including language switches.
const ranges = new WeakMap<HTMLElement, { km: boolean; value: number; lang: string; text: string }>();

export function setRangeText(element: HTMLElement, meters: number | null) {
  if (meters == null) { setText(element, ''); return; }
  const km = meters >= 1000;
  const value = rangeValue(meters);
  const lang = getLang();
  let label = ranges.get(element);
  if (!label || label.km !== km || label.value !== value || label.lang !== lang) {
    label = { km, value, lang, text: formatRange(meters) };
    ranges.set(element, label);
  }
  setText(element, label.text);
}

/** What placing needs from the map. */
export type IndicatorView = {
  /** the canvas in CSS pixels, without asking the page for a layout (see ThreeMap.viewSize) */
  viewSize(): { width: number; height: number };
  hudBounds?: readonly Pick<DOMRect, 'top' | 'bottom' | 'left' | 'right'>[];
  project(point: Position, altitude?: number): { x: number; y: number };
  getBearing(): number;
};

/**
 * Text into an element only when it changed, and into the text node it has: a new node (which is
 * what writing textContent makes) counts as a change of the page's structure, and the browser
 * looks again at every rule that depends on that.
 */
export function setText(element: HTMLElement, text: string) {
  const node = element.firstChild;
  if (text && node && node.nodeType === 3 && !node.nextSibling) {
    if ((node as Text).data !== text) (node as Text).data = text;
  } else if (element.textContent !== text) element.textContent = text;
}

/** A named indicator (bot, player): arrow, name, distance. */
export function nameIndicator(className: string, color: string) {
  const element = document.createElement('div');
  element.className = className;
  const arrow = document.createElement('span');
  arrow.className = 'traffic-indicator-arrow';
  const content = document.createElement('span');
  content.className = 'traffic-indicator-content';
  const name = document.createElement('span');
  name.className = 'traffic-indicator-name';
  const distance = document.createElement('span');
  distance.className = 'traffic-indicator-distance';
  content.append(name, distance);
  element.style.setProperty('--traffic-color', color);
  element.append(arrow, content);
  return { element, arrow, name, distance };
}

/**
 * Place `marker` for a target seen from `from`; hidden while the canvas has no size.
 * `onMap`: the map view (camera high above): pin anything in frame, and point
 * off-frame targets by where they project on screen, not by the car's compass.
 */
export function placeIndicator(view: IndicatorView, marker: Indicator, from: Position, target: Position, pinMeters = MARKER_PIN_METERS, onMap = false, altitude?: number, fromAltitude = altitude) {
  const { width, height } = view.viewSize();
  if (!width || !height) {
    setDisplay(marker.element, 'none');
    return;
  }
  const meters = Math.hypot(metersBetween(from, target), altitude == null ? 0 : altitude - (fromAltitude ?? altitude));
  // Map view: the MapLibre plaque is the label — no range text stacked on it.
  setRangeText(marker.distance, onMap ? null : meters);
  marker.element.classList.toggle('is-map', onMap);
  const point = view.project(target, altitude);
  const projected = Number.isFinite(point.x) && Number.isFinite(point.y);
  const sideMargin = Math.min(64, width * 0.1);
  const topMargin = Math.min(96, height * 0.15);
  // clear of the speed / rpm / fuel gauges along the bottom
  const bottomMargin = Math.min(130, height * 0.18);
  const inFrame = projected && point.x >= 0 && point.x <= width && point.y >= 0 && point.y <= height;
  const inSafe = projected
    && point.x >= sideMargin && point.x <= width - sideMargin
    && point.y >= topMargin && point.y <= height - bottomMargin;
  // Mission HUD yields to the map pin as soon as the target is anywhere in the viewport —
  // one marker, never two (the pin keeps itself inside the screen, see ThreeMap.placeMarker)
  // A named car's marker on screen is the name over its health bar (HealthMeters) — the same marker,
  // so in frame the HUD tag goes (a wreck has no bar and keeps its grey tag; the M map has no bars)
  const classes = marker.element.classList;
  const yields = classes.contains('mission-indicator') ? onMap || meters < pinMeters
    : classes.contains('traffic-indicator') && !onMap && !classes.contains('is-dead');
  if (inFrame && yields) {
    classes.toggle('is-onscreen', true);
    classes.toggle('is-edge', false);
    setDisplay(marker.element, 'none');
    return;
  }
  setDisplay(marker.element, 'flex');
  if (inSafe && (onMap || meters < pinMeters)) {
    classes.toggle('is-onscreen', true);
    classes.toggle('is-edge', false);
    moveTo(marker.element, point.x, point.y);
    if (marker.arrow.style.transform) marker.arrow.style.transform = '';
    return;
  }
  const cx = width / 2;
  const cy = height / 2;
  // in front of the camera: straight from the screen centre toward the projected target, so the
  // edge arrow sits where the goal (and its map pin) really is on screen — with a steep chase
  // camera a compass bearing put it far from the pin; behind the camera project() fails → bearing
  const angle = projected && meters < 20000 // far beyond the horizon a projection can flip
    ? Math.atan2(point.x - cx, cy - point.y)
    : (bearingTo(from, target) - view.getBearing()) * Math.PI / 180;
  const dx = Math.sin(angle);
  const dy = -Math.cos(angle);
  const xLimit = Math.max(1, cx - sideMargin);
  const yLimit = Math.max(1, cy - (dy < 0 ? topMargin : bottomMargin));
  const scale = Math.min(dx ? xLimit / Math.abs(dx) : Infinity, dy ? yLimit / Math.abs(dy) : Infinity);
  classes.toggle('is-onscreen', false);
  classes.toggle('is-edge', true);
  const x = cx + dx * scale;
  let y = cy + dy * scale;
  if (!onMap && view.hudBounds?.length) {
    // Reserve room for an arrow and a two-line caption. The pointing angle
    // stays the same when the caption moves clear of the upper or lower HUD.
    let top = 24, bottom = height - 24;
    for (const rect of view.hudBounds) {
      if (x + 76 < rect.left || x - 76 > rect.right) continue;
      if (rect.top + rect.bottom < height) top = Math.max(top, rect.bottom + 28);
      else bottom = Math.min(bottom, rect.top - 28);
    }
    if (top <= bottom) y = Math.max(top, Math.min(bottom, y));
  }
  moveTo(marker.element, x, y);
  const turn = `rotate(${(angle * 180 / Math.PI).toFixed(1)}deg)`;
  if (marker.arrow.style.transform !== turn) marker.arrow.style.transform = turn;
}

function setDisplay(element: HTMLElement, display: string) {
  if (element.style.display !== display) element.style.display = display;
}

/**
 * Put an indicator at a screen point by its `translate` (CSS keeps centring it with its
 * own transform). On its own compositor layer (will-change in the CSS) a move costs no
 * repaint; moved by left / top, every arrow repainted the whole page every frame.
 */
function moveTo(element: HTMLElement, x: number, y: number) {
  const to = `${x.toFixed(1)}px ${y.toFixed(1)}px`;
  if (element.style.translate !== to) element.style.translate = to;
}
