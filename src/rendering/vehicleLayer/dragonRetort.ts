import { MathUtils } from 'three';
import { DRAGON_BREAK_AT } from '../../game/mech/MechSpec.ts';
import { eastNorth } from '../../game/meters.ts';
import type { Position } from '../../game/VehicleController.ts';
import type { DragonRetort } from '../../game/TractorBeam.ts';
import type { WorldParticles } from '../effects/WorldParticles.ts';
import type { DragonModel } from './dragonModel.ts';
import type { SpiderRig } from './spiderModel.ts';

/** Pose after the normal gait. The middle neck strikes up, or all three breathe at the emitter. */
export function dragonRetort(rig: SpiderRig, attack: DragonRetort, position: Position, heading: number, up: number,
  fx: WorldParticles, here: Position, carAlt: number, now: number, dt: number) {
  const model = rig.model as DragonModel;
  const t = attack.age - DRAGON_BREAK_AT;
  const fire = attack.kind === 'fire';
  const reach = MathUtils.smoothstep(t, -0.54, -0.02) * (1 - MathUtils.smoothstep(t, 0.08, 0.32));
  const gap = MathUtils.smoothstep(t, -0.4, -0.09) * (1 - MathUtils.smoothstep(t, fire ? 0.12 : -0.03, fire ? 0.29 : 0.025));
  const start = eastNorth(here, position), end = eastNorth(here, attack.position);
  for (const head of model.heads) {
    if (!fire) {
      if (head.side) head.base.rotation.x = -reach * 0.34;
      else {
        model.biteUp(t);
        head.setJaw(0.79 * gap);
      }
      continue;
    }
    head.base.rotation.x = -reach * 1.36;
    head.head.rotation.x = MathUtils.lerp(head.head.rotation.x, -0.94, reach);
    head.setJaw(0.54 * gap);
    if (t < -0.03 || t > 0.23) continue;
    const point = (part: typeof head.mouth) => {
      const p = rig.partEnu(part, heading);
      return { e: start.east + p.e, n: start.north + p.n, u: up + p.u };
    };
    fx.altitude = carAlt;
    fx.flameJet(here, point(head.mouth), { e: end.east, n: end.north, u: attack.altitude - carAlt },
      now, dt, 430, 0.65, 24, undefined, point(head.throat));
  }
}
