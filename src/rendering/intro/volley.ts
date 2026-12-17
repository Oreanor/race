import * as THREE from 'three';
import { cinematicFlame } from '../effects/fireFx.ts';
import { WorldParticles, type Enu } from '../effects/WorldParticles.ts';
import { rocketFlame } from '../mech/Rockets.ts';
import { FIGHTER_HARDPOINTS } from '../vehicleLayer/fighterModel.ts';
import { buildFighterRocket, buildMechRocket, FIGHTER_ROCKET_TAIL, MECH_ROCKET_TAIL } from '../vehicleLayer/fighterRocketModel.ts';
import { ease, groupAt, randomSequence, Scenery, v } from './geometry.ts';
import { atPose, DRAGON_FIRE, SNAP_POSE } from './timeline.ts';
import type { Cues } from './effects.ts';
import type { Cast } from './cast.ts';

/** The middle jet leaves the mouth this fast (m/s of playback), faster than the lens backs away. */
const JET_SPEED = 70;
/** Once it has caught up, its fireball keeps this far in front of the lens until everything freezes. */
const KEEP_GAP = 15;
/** How fast the fire churns, relative to playback. */
const BOIL = 1.5;
const origin: [number, number] = [0, 0];
const enu = (p: THREE.Vector3): Enu => ({ e: -p.x, n: p.z, u: p.y });

/** Small groups of sparks in three dimensions. The camera can pass between them after time stops. */
function sparks(parent: THREE.Group, seed: number, laser = false) {
  const group = groupAt(parent), particles = new Scenery();
  group.visible = false;
  const rnd = randomSequence(seed + 153);
  const light = laser ? new THREE.Color(5.2, .125, .07) : new THREE.Color(4, .71, .051);
  for (let i = 0; i < 38; i++) {
    const a = i * 2.4, r = .46 + rnd() ** 2 * 4.52;
    const p = v(Math.cos(a) * r, Math.sin(a) * r, (rnd() - .22) * 2 * r);
    particles.bar(light.clone().multiplyScalar(.33 + rnd()), p.toArray(),
      p.multiplyScalar(.72 + rnd() * .23).toArray(), .026 + rnd() * .046);
  }
  particles.sphere(light, [0, 0, .43], .51, .51, 1.16);
  particles.build(group, new THREE.MeshBasicMaterial({ fog: false }), false);
  return group;
}

// Seconds already in flight at the freeze, in formation order. Stagger
// the left and right ranks so their flashes and leading edges don't line up.
const LEADS = [
  .056, .032, .043, .0695, .076, .022,
  .024, .077, .094, .033, .051, .087,
  .063, .019,
];
// The pullback clears the aircraft last. Separate them in depth, altitude
// and bank. Three trails on the left leave more space for the walkers on the right.
const outer = FIGHTER_HARDPOINTS.filter(p => p.wave === 0 && Math.abs(p.x) > 4);
const inner = FIGHTER_HARDPOINTS.find(p => p.wave === 0 && p.x > 0 && p.x < 4)!;
const AIR = [
  { at: v(-42.5, 42.2, 26), bank: -.43, pitch: .19, yaw: 2.58, mounts: [...outer, inner], lead: [.111, .078, .132] },
  { at: v(30.5, 38, 40), bank: .48, pitch: .13, yaw: -2.66, mounts: outer, lead: [.089, .078] },
];

export function volley(parent: THREE.Group, crew: Cast, fx: Cues) {
  const core = new THREE.SphereGeometry(1, 24, 16);
  const mouths = crew.dragon.heads.map(({ throat }, i) => {
    // The hot gas grows inside the jaw. Depth testing keeps the teeth
    // and the steel lip in silhouette as the head turns.
    const heat = new THREE.Mesh(core, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { intensity: { value: 0 } },
      vertexShader: `varying float facing;
        void main(){
          vec4 mv = modelViewMatrix*vec4(position,1.);
          facing = max(0.,dot(normalize(normalMatrix*normal),normalize(-mv.xyz)));
          gl_Position = projectionMatrix*mv;
        }`,
      fragmentShader: `varying float facing;
        uniform float intensity;
        void main(){
          float hot = intensity*facing;
          gl_FragColor = vec4(vec3(5.4,.46,.014)+hot*hot*vec3(3.,3.4,.6),hot*hot);
        }`,
    }));
    heat.name = 'dragon-heat-' + i;
    heat.visible = false;
    throat.add(heat);
    const fire = cinematicFlame(.37 + i * .73);
    fire.name = 'dragon-breath-' + i;
    parent.add(fire);
    return { heat, fire, light: undefined as THREE.PointLight | undefined, ignition: atPose(DRAGON_FIRE[i]) };
  });
  const units = [...crew.walkers, ...crew.tanks, ...crew.heavy];
  const flashes = units.map((unit, i) => sparks(parent, i, crew.heavy.includes(unit)));
  const smokeRoot = groupAt(parent);
  smokeRoot.name = 'waterfront-smoke';
  const smoke = new WorldParticles(smokeRoot);
  const clock = { value: 0 };
  const random = randomSequence(53);
  function makeRocket(air: boolean, small = false) {
    const mesh = air ? buildFighterRocket() : buildMechRocket();
    mesh.visible = false;
    mesh.scale.setScalar(air ? 2.45 : small ? 1.77 : 2.42);
    parent.add(mesh);
    const tail = air ? FIGHTER_ROCKET_TAIL : MECH_ROCKET_TAIL;
    const flame = rocketFlame(air, clock, random());
    mesh.add(flame);
    return { mesh, tail, flame, air, small, start: v(), end: v(), bend: 0, visible: false };
  }
  // Stagger the two interleaved banks in depth and height in the still.
  const cluster = [
    { delay: .006, x: 4, arc: 20 }, { delay: .013, x: -3, arc: 19 },
    { delay: .018, x: -2, arc: 21 }, { delay: 0, x: -8, arc: 17 },
    { delay: .003, x: 1, arc: 16 }, { delay: .016, x: 3, arc: 15 },
    { delay: .011, x: 5, arc: 17 }, { delay: .008, x: 1, arc: 21 },
  ];
  const rockets = [1, 0, 1, cluster.length, 0, 0].map(n => Array.from({ length: n }, () => makeRocket(false, n > 1)));
  const overhead = AIR.map(({ mounts }) => mounts.map(() => makeRocket(true)));
  const trails = [...overhead.flat(), ...rockets.flat()];

  // Replay short pieces of the curve through the game's emitter. Fixed birth
  // times and a per-trail seed make the same clouds survive a camera edit.
  function drawSmoke(eye: THREE.Vector3) {
    smoke.update(clock.value * 1000, 0, origin, 0, eye);
  }
  function laySmoke(t: number) {
    clock.value = t;
    smoke.clearParticles();
    trails.forEach(({ visible, start, end, bend, air, small }, i) => {
      if (!visible) return;
      const rnd = randomSequence(781 + i * 139);
      const length = start.distanceTo(end);
      const pieces = Math.ceil(length / 3);
      const point = v();
      let prior = enu(start), next = 0;
      for (let j = 1; j <= pieces; j++) {
        const s = j / pieces;
        point.lerpVectors(start, end, s);
        point.y += bend * s * (1 - s);
        const at = enu(point);
        const born = t * 1000 - 20 - (1 - s) * length * 9;
        next = smoke.jetRocketSmoke(origin, prior, at, born, s * .55, next, small ? .68 : air ? 1.05 : .82, rnd);
        prior = at;
      }
    });
  }

  function fly(rocket: ReturnType<typeof makeRocket>, from: THREE.Vector3, aim: THREE.Vector3, progress: number,
    arc = 0, trailLength = 1) {
    rocket.mesh.visible = progress > 0;
    rocket.visible = false;
    if (!rocket.mesh.visible) return;
    const p = rocket.mesh.position.lerpVectors(from, aim, progress);
    p.y += 4 * arc * progress * (1 - progress);
    const tangent = aim.clone().sub(from);
    tangent.y += 4 * arc * (1 - 2 * progress);
    rocket.mesh.lookAt(tangent.add(p));
    rocket.end.copy(rocket.mesh.localToWorld(v(0, 0, rocket.tail + .045)));
    rocket.visible = p.distanceToSquared(from) > p.distanceToSquared(rocket.end);
    rocket.flame.scale.z = ease(progress, 0, .08);
    const back = Math.max(0, progress - trailLength);
    rocket.start.lerpVectors(from, aim, back);
    rocket.start.y += 4 * arc * back * (1 - back);
    rocket.bend = 4 * arc * (progress - back) ** 2;
    if (!back) rocket.start.lerp(rocket.end, -.012);
  }

  function airSupport(t: number, aim: THREE.Vector3, forward: number) {
    if (t < 59.3) return;
    AIR.forEach(({ at, bank, pitch, yaw, mounts, lead }, i) => {
      const age = SNAP_POSE - t;
      const turn = i ? ease(-age, -.11, 0) : 0;
      const position = at.clone().add(v(7.5 * turn, 4 * turn, age * 43 - forward));
      const plane = crew.planes[2 * i](position, yaw - .92 * turn, bank + .35 * turn, pitch - .49 * turn, false, 1);
      plane.name = 'waterfront-jet';
      plane.scale.setScalar(i ? 1.1 : 1.33);
      fx.light(position.clone().add(v(i ? -3 : 3, 11, 6)), 0xaaceff, i ? 630 : 1320, 38);
      mounts.forEach(({ x, y, z }, k) => {
        // The right jet has already banked away from its two trails.
        // Keep the smoke at the release pose as the aircraft pulls up.
        const from = i ? v(x, y, z).multiplyScalar(plane.scale.x)
          .applyEuler(new THREE.Euler(pitch, yaw, bank, 'YXZ')).add(at).add(v(0, 0, lead[k] * 43 - forward))
          : plane.localToWorld(v(x, y, z));
        const trail = overhead[i][k];
        fly(trail, from, aim, (t - SNAP_POSE + lead[k]) * 3.4);
        // The oldest smoke has dispersed clear of the departing wing.
        if (turn && trail.visible) trail.start.lerp(trail.end, .085 * turn);
      });
    });
  }

  /** `lens` is where the camera is, held where it was once everything freezes. */
  function breath(t: number, centre: THREE.Vector3, lens: THREE.Vector3, extension: number, follow = false) {
    const seconds = atPose(t);
    mouths.forEach(({ heat, fire, ignition }, i) => {
      // The middle fireball swells quickly as it comes at the lens. The side jets settle into their full length.
      const x = Math.max(0, Math.min(1, (t - DRAGON_FIRE[i]) / (SNAP_POSE - DRAGON_FIRE[i])));
      const growth = i === 1 ? 1 - (1 - x) ** 2 : ease(t, DRAGON_FIRE[i], SNAP_POSE);
      const charge = ease(seconds, ignition - .92, ignition);
      const { mouth, throat, jaw } = crew.dragon.heads[i];
      heat.visible = charge > 0 && growth < .35;
      if (heat.visible) {
        heat.position.z = .38 + .47 * charge;
        heat.scale.set(.36 + .14 * charge, .74 * jaw.rotation.x, .25 + .55 * charge);
        heat.material.uniforms.intensity.value = charge * (1 - ease(growth, 0, .35));
      }
      fire.visible = growth > .01;
      if (!charge) return;
      const from = mouth.getWorldPosition(v());
      const direction = mouth.getWorldDirection(v());
      const source = throat.getWorldPosition(v());
      // Move the existing light from the recessed furnace into the jet.
      const light = source.clone().lerp(from, .24 + .43 * charge + .33 * growth).addScaledVector(direction, .75 * growth);
      if (follow) mouths[i].light?.position.copy(light);
      else mouths[i].light = fx.light(light, 0xff6816, 82 * charge * charge + 36 * growth, 13);
      if (!fire.visible) return;
      // The middle jet runs down the retreating lens, then keeps pace with it. After the
      // freeze it only stretches on towards the front rank and falls behind the camera.
      const reach = i === 1
        ? THREE.MathUtils.lerp(Math.min(JET_SPEED * Math.max(0, seconds - ignition), source.distanceTo(lens) - KEEP_GAP),
          source.distanceTo(from) + from.distanceTo(centre), extension)
        : growth * (source.distanceTo(from) + (i === 0 ? 46 : 50));
      const p = source.addScaledVector(direction, reach);
      fire.position.copy(p);
      fire.lookAt(p.clone().add(direction));
      // The tail stays inside the jaw from the first puff through the freeze.
      const width = (i === 1 ? 5.2 : 4.85) * growth;
      // Boil on the playback clock, not the slow-motion pose, until everything freezes.
      fire.material.uniforms.uTime.value = seconds * BOIL;
      fire.scale.set(width, width, reach / fire.material.uniforms.uTail.value);
      fire.material.uniforms.uTipScale.value = Math.max(1, fire.scale.z / width);
    });
  }

  // This is a single volley. No blast or contact before the cut to the game.
  function shotAge(i: number, t: number) { return t - SNAP_POSE + LEADS[i]; }
  function launch(i: number, age: number, aim: THREE.Vector3) {
    const unit = units[i], flash = flashes[i], salvo = rockets[i];
    if (salvo?.length === 0) { flash.visible = false; return; }
    // At the freeze the leading edge is still on the army's half of
    // the quay. The camera has to pass the flame before seeing the volley.
    const from = salvo ? unit.model.rocketMuzzles[i % 2].getWorldPosition(v()) : unit.muzzle(i);
    salvo?.forEach((rocket, k) => {
      if (salvo.length === 1) return fly(rocket, from, aim, age * 4.98, i ? 17 : 19);
      const { delay, x, arc } = cluster[k];
      const socket = unit.model.rocketMuzzles[k].getWorldPosition(v());
      fly(rocket, socket, aim.clone().setX(aim.x + x), (age - delay) * 4.98, arc, .073);
    });
    flash.visible = age > 0;
    if (!flash.visible) return;
    flash.position.copy(from);
    flash.lookAt(aim);
    const intensity = ease(age, 0, .026) * (1 - .7 * ease(age, .044, .103));
    flash.scale.setScalar(intensity * (1.21 + .26 * Math.sin(i * 3.3)));
    if (unit.model.cannon) {
      fx.shell(from, aim, age);
      if (age < .059) fx.blast(from, age, 2.32, .16);
    } else if (!salvo) {
      fx.bolt(from, aim, age);
      if (age < .044) fx.light(from, 0xff0913, 340 * intensity, 13);
    }
  }
  return { units, shotAge, launch, breath, airSupport, trails, laySmoke, drawSmoke,
    dispose() { smokeRoot.removeFromParent(); smoke.dispose(); },
  };
}
