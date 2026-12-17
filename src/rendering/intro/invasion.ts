import * as THREE from 'three';
import { flight } from './flight.ts';
import { cinematicFlame, fireBall } from '../effects/fireFx.ts';
import { WreckFire } from '../effects/WreckFire.ts';
import { groupAt, ease, v } from './geometry.ts';
import type { Cast } from './cast.ts';
import type { Cues } from './effects.ts';
import type { Frame } from './timeline.ts';
import { playground } from './park.ts';
import { atPose, HIT_DELAY, REX_BREATH, SPIDER_CUT, SPIDER_SHOTS } from './timeline.ts';

export type View = (eye: THREE.Vector3, look: THREE.Vector3, fov: number, roll?: number) => void;

export function invasion(scene: THREE.Scene, crew: Cast, fx: Cues, view: View) {
  const root = groupAt(scene);
  const swings = groupAt(root);
  const swing = playground(swings, true);
  // Two white cores with translucent coronas read separately even head-on.
  const pulse = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: `
      varying vec2 p;
      void main() {
        p = position.xy;
        vec4 centre = modelViewMatrix[3];
        centre.xy += p * length(modelMatrix[0].xyz);
        gl_Position = projectionMatrix * centre;
      }`,
    fragmentShader: `
      varying vec2 p;
      void main() {
        float r = dot(p,p);
        vec3 heat = vec3(7.,4.7,2.4)*exp(-29.*r) + vec3(3.8,.12,.02)*exp(-6.*r);
        gl_FragColor = vec4(heat, 1.-smoothstep(.64,1.,r));
      }`,
  });
  const disc = new THREE.PlaneGeometry(2, 2);
  const pulses = SPIDER_SHOTS.map(pose => {
    const ball = new THREE.Mesh(disc, pulse);
    ball.name = 'spider-pulse';
    ball.visible = false;
    swings.add(ball);
    return { ball, start: atPose(pose) };
  });
  const aircraft = flight(root, crew, fx, view);
  const wormTime = { value: 0 };
  const lob = fireBall(1.92, .49, wormTime);
  lob.name = 'worm-fireball';
  root.add(lob);
  const lobs = [
    { start: 24.62, duration: 1.14, end: v(-21, 1.6, -12), arc: 6.8 },
    { start: 26.06, duration: 1.32, end: v(-9, .8, -31), arc: 9.2 },
    { start: 28.18, duration: 1.06, end: v(-49, .8, -29), arc: 5.3 },
  ];
  const jet = cinematicFlame(.618, true);
  jet.name = 'rex-breath';
  root.add(jet);
  function breathe(t: number, time: number, night: boolean) {
    const { start, hit, end } = REX_BREATH[night ? 1 : 0];
    jet.visible = false;
    if (time <= atPose(start) - .42 || time >= atPose(end) + .43) return;
    const { head, jaw, setJaw } = crew.dino.model.dino!;
    const opening = ease(time, atPose(start) - .35, atPose(start)) * (1 - ease(t, end - .41, end));
    const turn = ease(time, atPose(start) - .42, atPose(start)) * (1 - ease(time, atPose(end), atPose(end) + .43));
    const sweep = ease(t, hit, end);
    const target = night ? v(20 - 13 * sweep, 1.5, -12 + 15 * sweep) : v(-17 - 7 * sweep, 1.4, -34);
    const neutral = head.quaternion.clone();
    head.lookAt(target);
    head.quaternion.slerp(neutral, 1 - turn);
    setJaw(THREE.MathUtils.lerp(jaw.rotation.x, .57, opening));
    if (t <= start || t >= end) return;
    const mouth = crew.dino.muzzle();
    const tip = mouth.clone().lerp(target, ease(t, start, hit));
    // Let the last tongue of fire leave the jaw and travel out to the ground.
    const release = ease(t, end - .47, end);
    const length = tip.distanceTo(mouth) * (1 - release);
    if (length < .06) return;
    const width = (night ? 5.2 : 5.8) * (.93 + .07 * Math.sin(29 * t)) *
      ease(t, start, start + .28) * (1 - release * release);
    // The volume reaches back 4.2 units from its core, plus the round tip.
    jet.visible = true;
    jet.material.uniforms.uTime.value = t;
    jet.scale.set(width, width, length / 5);
    jet.quaternion.copy(head.getWorldQuaternion(new THREE.Quaternion()));
    jet.position.copy(tip).addScaledVector(head.getWorldDirection(v()), -.8 * jet.scale.z);
    fx.light(mouth.clone().lerp(tip, .21), 0xff550d, opening * 5300, 44);
    fx.light(tip, 0xff580d, width * 1820, 44);
  }
  const fires = [[-7, 1, 6], [18, 1, -8], [-21, .5, -12]].map(([x, y, z], i) => {
    const fire = new WreckFire(4.5, 2.23, i * 6.95);
    fire.group.scale.setScalar(1.43);
    fire.group.position.set(x, y, z);
    root.add(fire.group);
    return fire;
  });
  // The cut opens on the aftermath. Only the camera moves past the wreck.
  const wreck = new WreckFire(4.3, 1.36, 20.85);
  wreck.group.name = 'fighter-wreck-fire';
  wreck.group.scale.set(1, 1.58, 1);
  root.add(wreck.group);

  // Sample only the wreck's solid skin. The same footing drives the four
  // ankles and the jointed tail, so neither has to pass through the wing.
  const skin: THREE.Mesh[] = [];
  const down = new THREE.Raycaster(v(), v(0, -1, 0), 0, 10);
  const heights = new Map<number, number>();
  function deck(x: number, z: number) {
    if (Math.abs(x - 7) > 13 || Math.abs(z - 6) > 13) return 0;
    const ix = Math.round(x * 5), iz = Math.round(z * 5), key = ix * 256 + iz;
    const known = heights.get(key);
    if (known !== undefined) return known;
    down.ray.origin.set(ix / 5, 10, iz / 5);
    const height = down.intersectObjects(skin, false)[0]?.point.y ?? 0;
    heights.set(key, height);
    return height;
  }
  function crossWing(fighter: THREE.Group, dt: number, t: number) {
    if (!skin.length) {
      fighter.updateWorldMatrix(true, true);
      fighter.traverseVisible(part => {
        if (part instanceof THREE.Mesh && part.material instanceof THREE.MeshPhongMaterial) skin.push(part);
      });
    }
    const x = -6 + 5.4 * (t - 24), z = -3.9 + 1.6 * (t - 24);
    // Load the forelegs first, then tip forward as the hind feet clear the wing.
    const rise = (s: number) => ease(s, 24.44, 26.14) * (1 - ease(s, 26.72, 28.45));
    const pitch = .32 * (rise(t + .73) - rise(t - .73));
    crew.lizard.pose(dt, v(x, 2.85 * rise(t), z), Math.atan2(5.4, 1.6), 1.16, undefined, deck, pitch);
  }

  return {
    root,
    update({ t, time, progress, elapsed, chapter }: Frame, dt: number) {
      crew.scars.update(time, chapter);
      const invasion = t < 14.2, lost = t >= 23.9;
      const air = !invasion && !lost;
      swings.visible = invasion;
      aircraft.root.visible = air;
      wreck.group.visible = lost;
      fires.forEach((f, i) => {
        const hit = t - (24.64 + i * .71);
        f.group.visible = lost && hit > 0;
        f.strength = ease(hit, 0, .66);
      });
      const centre = invasion ? v(24 - 3.2 * (t - 7), 0, -117 + (t - 7) * 7.6)
        : lost ? v(-18 + 3.6 * (t - 24), 0, -83 + (t - 24) * 6.1) : v(12 - (t - 18), 0, -131 + (t - 18) * 5.3);
      crew.dino.pose(dt, centre, invasion ? -.4 : lost ? .48 : -.24, .69, 7.5, v(0, 3, 10));
      if (lost) {
        // One broad toss on the soundtrack clock. The rig clock runs at
        // double speed here and would whip the head back and forth twice.
        const roar = ease(elapsed, 0, .35) * (1 - ease(elapsed, .74, 1.12));
        const { neck, head, jaw, setJaw } = crew.dino.model.dino!;
        const sweep = .35 * Math.sin((elapsed - .49) * 5.2) * roar;
        neck.rotation.x -= .22 * roar;
        neck.rotation.y += sweep * .45;
        head.rotation.x -= .61 * roar;
        head.rotation.y += sweep * .55;
        setJaw(Math.max(jaw.rotation.x, .83 * roar));
      }
      breathe(t, time, lost);
      if (!invasion) crew.spiders[0].pose(dt, v(-21, 0, -70 + (t - 20) * 5), -.38, 1.36);
      crew.spiders[1].pose(dt, v(-32, 0, -107 + (t - 7) * 3.8), .39, 1.6);
      crew.spiders[2].pose(dt, v(41, 0, -139 + (t - 7) * 5.1), -.29, 1.3);
      if (!lost) crew.lizard.pose(dt, v(-13 + (t - 10) * 1.7, 0, -43 + (t - 10) * 3.7), .43, 2.1);
      // The base stays in the same crater from the flyover through the wreck.
      const mouth = crew.worm(dt, v(-38, 0, -49), .46, .55, ease(t, 7.6, 10.1));
      lob.visible = false;
      wormTime.value = time;
      if (lost) for (const { start, duration, end, arc } of lobs) {
        const age = t - start;
        if (age >= -.19 && age < duration) {
          const u = Math.max(0, age / duration);
          lob.visible = true;
          lob.position.lerpVectors(mouth, end, u);
          lob.position.y += 4 * arc * u * (1 - u);
          lob.scale.setScalar(ease(age, -.19, .035));
          fx.light(lob.position, 0xff520c, 310 * lob.scale.x, 13);
        }
        fx.blast(end, age - duration, 4.1, .6);
      }
      if (invasion) {
        swing(t);
        fx.blast(v(-17, 1, -34), t - REX_BREATH[0].hit, 9.2, 1.85);
        const eye = v(.86 + 3.4 * progress, 1.58 - .36 * progress, 9.1 - 4.13 * progress);
        const turn = ease(progress, .64, .89);
        const spider = v(15 - 17 * progress + 2.16 * turn, 0, -49 + 39 * progress);
        const yaw = -.53 + turn * (.53 + Math.atan2(eye.x - spider.x, eye.z - spider.z));
        const unit = crew.spiders[0];
        unit.pose(dt, spider, yaw, 1.36, turn > .32 ? eye : undefined);
        pulses.forEach(({ ball, start }, i) => {
          const age = time - start;
          ball.visible = age > -.19;
          if (!ball.visible) return;
          const point = unit.rig.muzzle(i, -yaw);
          const from = spider.clone().addScaledVector(v(-point.e, point.u, point.n), 1.36);
          const charge = ease(age, -.19, 0);
          const travel = THREE.MathUtils.clamp(age / (SPIDER_CUT - start - .045), 0, .94);
          ball.scale.setScalar(.79 * charge);
          ball.position.lerpVectors(from, eye, travel);
          ball.position.x += (i ? .52 : -.52) * travel;
          fx.light(from, 0xff1608, 63 * charge * (1 - travel), 6);
          if (age <= 0) return;
          fx.line(from, ball.position, .056, 0xff7150, 6);
          fx.line(from, ball.position, .14, 0xff0711, 1.35);
        });
        const look = v(1.3, 4.1 + 4.35 * progress + Math.sin(Math.PI * progress), -13 - 10 * progress);
        look.lerp(spider.clone().setY(3.25), ease(progress, .6, .97));
        view(eye, look, 46 + 4 * progress, -.021 + .04 * progress);
        return;
      }
      if (air) aircraft.fly(elapsed);
      for (let i = 0; i < 3; i++) {
        const p = [v(-7, 0, 6), v(18, 0, -8), v(-21, 0, -12)][i];
        const target = centre.clone().add(v(0, 21, 8));
        const age = (t - 14.2 + i * .63) % 1.43;
        const hit = t - 24.64 - i * .71;
        const node = crew.tanks[i].pose(dt, p, Math.PI + (i - 1) * .33, 1, 0, target, hit < 0 ? age : -1);
        if (hit < 0) {
          const muzzle = crew.tanks[i].muzzle();
          fx.shell(muzzle, target, age);
          fx.blast(muzzle, age, 1.7, .31);
          if (lost) {
            const sinceHit = time - atPose(t - age + HIT_DELAY);
            if (sinceHit <= elapsed) crew.scars.hit('wreck-' + i, sinceHit, muzzle, target, 4.7, i === 0);
            fx.blast(target, age - HIT_DELAY, 3.6, .31);
          }
        }
        fx.blast(p.clone().setY(2), hit, 6.8);
        node.rotateZ((i === 0 ? -.38 : .14) * ease(hit, 0, .69));
      }
      if (lost) {
        const fighter = crew.planes[0](v(7, -.83, 6), -1.02, -.36, .08, true, 2, false, true);
        crossWing(fighter, dt, t);
        wreck.group.position.copy(fighter.localToWorld(v(0, .99, -1.71)));
        wreck.group.quaternion.copy(fighter.quaternion);
        fx.light(v(-6, 3.4, 6), 0xff5414, 480 * ease(t, 24.64, 25.11));
        fx.light(wreck.group.position.clone().add(v(0, 2.85, 0)), 0xff470e, 520);
        view(v(-3 + 6.4 * progress, 2.43 - 1.29 * progress, 21 - 5 * progress),
          v(1, 13.4 + 2.83 * progress, -38 + 19 * progress), 49 + 3 * progress,
          .032 - .052 * progress);
      }
    },
    dispose() { wreck.dispose(); fires.forEach(f => f.dispose()); },
  };
}
