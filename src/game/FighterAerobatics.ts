const LEVEL = 0;
const VERTICAL = Math.PI / 2;

/** Phase durations in seconds, angles in radians, velocities in m/s. */
const COBRA = {
  level: 0.18,
  pitchUp: 0.7,
  hold: 1.5,
  pitchDown: 0.8,
  recover: 2.5,
  peakPitch: 110 * Math.PI / 180,
  lift: 1.4,
  slowSpeedRatio: 0.1,
  recoverySpeedRatio: 0.3,
};

const BELL = {
  level: 0.2,
  pullUp: 0.72,
  climb: 1.65,
  hover: 0.28,
  tailslide: 0.55,
  tipOver: 0.7,
  dive: 0.6,
  pullOut: 1.25,
  climbSpeed: 45,
  minimumClimbSpeed: 20,
  gravity: 15,
  tipForwardDrift: 5,
  ceilingMargin: 1,
};

export type AerobaticFigure = 'cobra' | 'bell';
type Flight = { pitch: number; forward: number; vertical: number };
type Phase = { duration: number; end: Flight; linearVelocity?: boolean; forwardDrift?: number; liftDrift?: number };

function phase(duration: number, pitch: number, forward: number, vertical = 0): Phase {
  return { duration, end: { pitch, forward, vertical } };
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const smooth = (t: number) => t * t * (3 - 2 * t);
// Antiderivative of smoothstep for integrating velocity across a physics tick.
const integral = (t: number) => t ** 3 * (1 - t / 2);

export class FighterAerobatics {
  private phases: Phase[];
  private index = 0;
  private elapsed = 0;
  private rollAtEntry: number;
  private start: Flight;
  private current: Flight;

  constructor(figure: AerobaticFigure, speed: number, pitch: number, roll: number, climb: number, headroom: number) {
    this.start = this.current = { pitch, forward: speed * Math.cos(pitch), vertical: climb };
    this.rollAtEntry = roll;
    if (figure === 'cobra') {
      const slow = speed * COBRA.slowSpeedRatio;
      const lift = Math.min(COBRA.lift, Math.max(0, headroom - Math.max(0, climb) * COBRA.level / 2));
      this.phases = [
        phase(COBRA.level, LEVEL, speed),
        { ...phase(COBRA.pitchUp, COBRA.peakPitch, slow), liftDrift: lift },
        phase(COBRA.hold, COBRA.peakPitch, slow),
        { ...phase(COBRA.pitchDown, LEVEL, speed * COBRA.recoverySpeedRatio), liftDrift: -lift },
        phase(COBRA.recover, LEVEL, speed),
      ];
    } else {
      // The eased pull-up and climb each average half the vertical entry speed.
      const room = headroom - BELL.ceilingMargin - Math.max(0, climb) * BELL.level / 2;
      const riseSpeed = Math.min(BELL.climbSpeed, Math.max(BELL.minimumClimbSpeed, speed), 2 * room / (BELL.pullUp + BELL.climb));
      const gravity = BELL.gravity * riseSpeed / BELL.climbSpeed;
      const slide = BELL.tailslide;
      const tip = slide + BELL.tipOver;
      const dive = tip + BELL.dive;
      this.phases = [
        phase(BELL.level, LEVEL, speed),
        phase(BELL.pullUp, VERTICAL, 0, riseSpeed),
        phase(BELL.climb, VERTICAL, 0),
        phase(BELL.hover, VERTICAL, 0),
        { ...phase(slide, VERTICAL, 0, -gravity * slide), linearVelocity: true },
        { ...phase(BELL.tipOver, -VERTICAL, 0, -gravity * tip), linearVelocity: true, forwardDrift: BELL.tipForwardDrift },
        { ...phase(BELL.dive, -VERTICAL, 0, -gravity * dive), linearVelocity: true },
        phase(BELL.pullOut, LEVEL, speed),
      ];
    }
  }

  advance(dt: number) {
    let remaining = dt;
    let forward = 0;
    let lift = 0;
    while (remaining > 0 && this.index < this.phases.length) {
      const { duration, end, linearVelocity, forwardDrift = 0, liftDrift = 0 } = this.phases[this.index];
      const span = Math.min(remaining, duration - this.elapsed);
      const from = this.elapsed / duration;
      this.elapsed += span;
      const to = this.elapsed / duration;
      const eased = smooth(to);
      const blend = linearVelocity ? to : eased;
      const area = duration * (linearVelocity ? (to * to - from * from) / 2 : integral(to) - integral(from));
      const drift = eased - smooth(from);
      const driftRate = 6 * to * (1 - to) / duration;
      forward += this.start.forward * span + (end.forward - this.start.forward) * area + forwardDrift * drift;
      lift += this.start.vertical * span + (end.vertical - this.start.vertical) * area + liftDrift * drift;
      this.current = {
        pitch: lerp(this.start.pitch, end.pitch, eased),
        forward: lerp(this.start.forward, end.forward, blend) + forwardDrift * driftRate,
        vertical: lerp(this.start.vertical, end.vertical, blend) + liftDrift * driftRate,
      };
      remaining -= span;
      if (duration - this.elapsed <= 1e-9) {
        this.index++;
        this.elapsed = 0;
        this.start = this.current = end;
      }
    }
    const done = this.index === this.phases.length;
    return {
      forward: forward + this.current.forward * remaining,
      lift: lift + this.current.vertical * remaining,
      pitch: this.current.pitch,
      roll: this.index === 0 ? this.rollAtEntry * (1 - smooth(this.elapsed / this.phases[0].duration)) : 0,
      speed: Math.hypot(this.current.forward, this.current.vertical),
      done,
    };
  }
}
