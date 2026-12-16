import { Nitro } from '../Nitro.ts';

/** Give each enemy its own short defensive turn and leave time to hit it between turns. */
const HOLD_MS = 2000;
const COOLDOWN_MS = 7000;

export class MechShield {
  private readonly nitro = new Nitro();
  private until = 0;
  private nextTry = 0;

  up(now: number) { return now < this.until; }

  tick(now: number, dt: number) {
    if (!this.nitro.shield(dt, this.up(now))) this.until = 0;
    this.nitro.tick(dt, false);
  }

  /** One decision per salvo or burst, even when several rounds arrive in one frame. */
  react(now: number, rocket: boolean) {
    if (now < this.nextTry || this.nitro.level < 0.25) return;
    if (Math.random() < (rocket ? 0.6 : 0.3)) {
      this.until = now + HOLD_MS;
      this.nextTry = this.until + COOLDOWN_MS;
    } else {
      this.nextTry = now + (rocket ? 2500 : 1200);
    }
  }

  absorb(now: number, damage: number, maxHp: number) {
    if (!this.up(now)) this.react(now, false);
    if (!this.up(now)) return false;
    this.nitro.absorb(damage, maxHp);
    return true;
  }
}
