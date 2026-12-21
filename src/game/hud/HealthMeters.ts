import { t } from '@/i18n';
import { healthColor } from '../health.ts';
import { FIGHTER_ID } from '../Fighter.ts';
import { DINO_GROWTH, DINO_ID, DRAGON_ID, DRAGON_SCALE, HUNTER_ID, POLICE_COPTER_ID, MECH_ID, WORM_ID, WORM_RADIUS, TANK_ID, TANK_SCALE, BATTLE_TANK_ID, BATTLE_TANK_SCALE } from '../mech/MechSpec.ts';
import { SAUCER_HULL_LIFT, SAUCER_ID } from '../Saucer.ts';
import { UFO_HALF_HEIGHT } from '../events/Invasion.ts';
import { LIZARD_ID, SPIDER_ID } from '../Spider.ts';
import { BUS_ID, FIRE_TRUCK_ID } from '../tuning.ts';
import type { Position } from '../VehicleController.ts';

// Health bars hovering over the cars on screen: us, mission bots, other players,
// shared traffic and test cars alike. One list a frame says who has one and where.

/** `color`: the name goes above the bar in this colour (the car's marker colour); none, no name */
type MeterAnchor = { altitude?: number; bodyAltitude?: number };
export type Meter = MeterAnchor & { id: string; name: string; hp: number; maxHp: number; position: Position; color?: string };

const VEHICLE_HEIGHTS: Partial<Record<string, number>> = {
  [MECH_ID]: 8.5,
  [HUNTER_ID]: 6.5,
  [POLICE_COPTER_ID]: 3.8,
  [TANK_ID]: 6.5 * TANK_SCALE,
  // just over the roof gun (its top 3.23 model units up; the antennas reach higher)
  [BATTLE_TANK_ID]: 3.7 * BATTLE_TANK_SCALE,
  [DINO_ID]: 50 * DINO_GROWTH,
  [DRAGON_ID]: 11 * DRAGON_SCALE,
  [WORM_ID]: WORM_RADIUS * 2.6,
  [FIGHTER_ID]: 4.5,
  [SPIDER_ID]: 5.3,
  [LIZARD_ID]: 3.6,
  [SAUCER_ID]: SAUCER_HULL_LIFT + UFO_HALF_HEIGHT,
  [FIRE_TRUCK_ID]: 3.5,
  [BUS_ID]: 4.5,
};

/** Project the top of the hull first, then its body if the top is clipped. */
export function meterAnchor(carId: string, base: number | undefined, invasion = false): MeterAnchor {
  if (base == null) return {};
  const top = invasion ? UFO_HALF_HEIGHT : VEHICLE_HEIGHTS[carId] ?? 2.2;
  const middle = invasion ? 0 : carId === SAUCER_ID ? SAUCER_HULL_LIFT : top * 0.6;
  return { altitude: base + top, bodyAltitude: base + middle };
}

const FILL = { green: '#25e35b', yellow: '#ffe000', red: '#ff3030' } as const;

type MeterNodes = { element: HTMLElement; fill: HTMLElement; label: HTMLElement; shown: boolean; named: boolean; bar: string };

/** Show or hide only on a change: a hide-all-then-show every frame re-laid and repainted the whole HUD. */
function show(element: HTMLElement, on: boolean) {
  const display = on ? 'block' : 'none';
  if (element.style.display !== display) element.style.display = display;
}

export class HealthMeters {
  private layer: HTMLElement | null = null;
  private meters = new Map<string, MeterNodes>();

  constructor(private host: HTMLElement) {}

  /**
   * Show a meter over everybody in `list` that projects inside the view;
   * `refill` updates the bars too (a few times a second is plenty). The bars move by their
   * `translate` on their own compositor layers: moved by left / top, each one repainted the page.
   */
  update(list: Meter[], project: (p: Position, altitude?: number) => { x: number; y: number }, width: number, height: number, refill: boolean) {
    if (!width || !height) { this.hide(); return; }
    this.sync(list);
    for (const meter of this.meters.values()) { meter.shown = false; meter.named = false; }
    for (const entry of list) {
      const meter = this.meters.get(entry.id);
      if (!meter) continue;
      const top = project(entry.position, entry.altitude);
      const above = top.x >= 0 && top.x <= width && top.y >= 11 && top.y <= height;
      const point = above || entry.bodyAltitude == null ? top : project(entry.position, entry.bodyAltitude);
      if (!(point.x >= 0 && point.x <= width && point.y >= 0 && point.y <= height)) continue;
      const barWidth = Math.min(48 * entry.maxHp / 1000, 240, Math.max(1, width - 12));
      const inset = barWidth / 2 + 5;
      const x = Math.max(inset, Math.min(width - inset, point.x));
      const y = Math.max(5, Math.min(height - 5, point.y - (above ? 7 : 0)));
      const widthStyle = `${barWidth}px`;
      if (meter.element.style.width !== widthStyle) meter.element.style.width = widthStyle;
      if (refill || !meter.bar) {
        const color = healthColor(entry.hp, entry.maxHp);
        const bar = `${color} ${entry.hp} ${entry.maxHp}`;
        if (meter.bar !== bar) {
          meter.bar = bar;
          meter.element.className = `overhead-health-meter ${color}`;
          meter.element.setAttribute('aria-valuenow', String(entry.hp));
          meter.element.setAttribute('aria-valuemax', String(entry.maxHp));
          meter.fill.style.width = `${Math.max(0, Math.min(1, entry.hp / entry.maxHp)) * 100}%`;
          meter.fill.style.backgroundColor = FILL[color];
        }
      }
      meter.element.style.translate = `${x.toFixed(1)}px ${y.toFixed(1)}px`;
      meter.shown = true;
      if (entry.color) {
        if (meter.label.textContent !== entry.name) meter.label.textContent = entry.name;
        if (meter.label.style.color !== entry.color) meter.label.style.color = entry.color;
        meter.label.style.translate = `${x.toFixed(1)}px ${(y - 6).toFixed(1)}px`;
        meter.named = true;
      }
    }
    for (const meter of this.meters.values()) { show(meter.element, meter.shown); show(meter.label, meter.named); }
  }

  hide() {
    for (const meter of this.meters.values()) { show(meter.element, false); show(meter.label, false); }
  }

  dispose() {
    this.layer?.remove();
    this.layer = null;
    this.meters.clear();
  }

  /** Meters for newcomers, none for those gone. */
  private sync(list: Meter[]) {
    if (!this.layer) {
      this.layer = document.createElement('div');
      this.layer.className = 'overhead-health-indicators';
      Object.assign(this.layer.style, { position: 'absolute', inset: '0', zIndex: '6', pointerEvents: 'none', overflow: 'hidden' });
      this.host.appendChild(this.layer);
    }
    const active = new Set(list.map((entry) => entry.id));
    for (const [id, meter] of this.meters) {
      if (active.has(id)) continue;
      meter.element.remove();
      meter.label.remove();
      this.meters.delete(id);
    }
    for (const entry of list) {
      if (this.meters.has(entry.id)) continue;
      const element = document.createElement('div');
      element.className = 'overhead-health-meter';
      element.setAttribute('role', 'meter');
      element.setAttribute('aria-label', t('health.label', { name: entry.name }));
      element.setAttribute('aria-valuemin', '0');
      Object.assign(element.style, {
        position: 'absolute', left: '0', top: '0', display: 'none', height: '7px', transform: 'translate(-50%, -50%)', willChange: 'transform', overflow: 'hidden',
        border: '1px solid #f7f7ef', borderRadius: '4px', backgroundColor: '#1a2228d9', boxShadow: '0 1px 5px #000b',
      });
      const fill = document.createElement('span');
      Object.assign(fill.style, { display: 'block', height: '100%', transition: 'width .12s' });
      element.appendChild(fill);
      const label = document.createElement('div');
      label.className = 'overhead-health-name';
      Object.assign(label.style, {
        position: 'absolute', left: '0', top: '0', display: 'none', transform: 'translate(-50%, -100%)', willChange: 'transform', whiteSpace: 'nowrap',
        // drawn like the off-screen tag (.traffic-indicator-name): one marker, on screen and off
        fontSize: '15px', fontWeight: '800', lineHeight: '1.1', textShadow: '0 1px 3px #000, 0 0 6px #000',
      });
      this.layer.appendChild(label);
      this.layer.appendChild(element);
      this.meters.set(entry.id, { element, fill, label, shown: false, named: false, bar: '' });
    }
  }
}
