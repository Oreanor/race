import * as THREE from 'three';
import { cinematicFlame } from '../effects/fireFx.ts';
import { FIGHTER_HARDPOINTS } from '../vehicleLayer/fighterModel.ts';
import { buildFighterRocket, buildMechRocket, FIGHTER_ROCKET_TAIL, MECH_ROCKET_TAIL } from '../vehicleLayer/fighterRocketModel.ts';
import { ease, groupAt, randomSequence, Scenery, v } from './geometry.ts';
import { DRAGON_FIRE, SNAP_POSE } from './timeline.ts';
import type { Cues } from './effects.ts';
import type { Cast } from './cast.ts';

/** One unbroken tube per trail, including the transition from smoke to hot exhaust.
 * Smoke fades at the old end only once its aircraft has pulled clear. */
function plume(parent: THREE.Group, shape: THREE.CylinderGeometry) {
  const start = v(), end = v();
  const tube = new THREE.Mesh(shape, new THREE.ShaderMaterial({
    uniforms: { start: { value: start }, end: { value: end }, disperse: { value: 0 },
      bend: { value: 0 }, width: { value: 1 } },
    transparent: true, depthWrite: false,
    vertexShader: `
      uniform vec3 start,end;
      uniform float bend,width;
      varying float distanceToTail, facing, ageEnd;
      varying vec3 world;
      void main(){
        float s = uv.y;
        ageEnd = s;
        distanceToTail = (1.-s)*length(end-start);
        vec3 axis = normalize(end-start+vec3(0.,bend*(1.-2.*s),0.));
        vec3 right = normalize(cross(axis,vec3(0.,1.,0.)));
        vec3 radial = position.x*right+position.z*cross(right,axis);
        float r = mix(.26,.64,smoothstep(0.,58.,distanceToTail))+.044*sin(.81*distanceToTail);
        world = mix(start,end,s)+radial*r*width;
        world.y += bend*s*(1.-s);
        facing = dot(radial,normalize(cameraPosition-world));
        gl_Position = projectionMatrix*viewMatrix*vec4(world,1.);
      }`,
    fragmentShader: `
      uniform float disperse,width;
      varying float distanceToTail, facing, ageEnd;
      varying vec3 world;
      void main(){
        float core = smoothstep(.035,.83,abs(facing));
        float hot = 1.-smoothstep(.7,12.*width,distanceToTail);
        vec3 haze = vec3(.52,.76,1.08)*(.81+.09*sin(world.x+world.z*4.)+.36*core);
        vec3 flame = mix(vec3(2.9,.14,.006),vec3(5.,1.02,.08),core);
        float fade = smoothstep(0.,.21,ageEnd+.021*sin(world.x*3.+world.y));
        gl_FragColor = vec4(mix(haze,flame,hot),(.4+.55*core)*mix(1.,fade,disperse));
      }`,
  }));
  tube.frustumCulled = false;
  tube.visible = false;
  parent.add(tube);
  return { tube, start, end };
}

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
  .056, .032, .043, .097, .076, .022,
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
  const mouths = crew.dragon.heads.map((_, i) => {
    const fire = cinematicFlame(.37 + i * .73);
    fire.name = 'dragon-breath-' + i;
    const embers = sparks(parent, i + 72);
    parent.add(fire);
    return { fire, embers };
  });
  const units = [...crew.walkers, ...crew.tanks, ...crew.heavy];
  const flashes = units.map((unit, i) => sparks(parent, i, crew.heavy.includes(unit)));
  const shape = new THREE.CylinderGeometry(1, 1, 1, 12, 24, true);
  function makeRocket(air: boolean, small = false) {
    const mesh = air ? buildFighterRocket() : buildMechRocket();
    mesh.visible = false;
    mesh.scale.setScalar(air ? 2.45 : small ? 1.77 : 2.42);
    parent.add(mesh);
    const tail = air ? FIGHTER_ROCKET_TAIL : MECH_ROCKET_TAIL;
    const smoke = plume(parent, shape);
    smoke.tube.material.uniforms.width.value = air ? 1 : small ? .43 : .75;
    return { mesh, tail, ...smoke };
  }
  const rockets = [1, 0, 1, 8, 0, 0].map(n => Array.from({ length: n }, () => makeRocket(false, n > 1)));
  const overhead = AIR.map(({ mounts }) => mounts.map(() => makeRocket(true)));

  function fly(rocket: ReturnType<typeof makeRocket>, from: THREE.Vector3, aim: THREE.Vector3, progress: number,
    arc = 0, trailLength = 1) {
    rocket.mesh.visible = progress > 0;
    rocket.tube.visible = false;
    if (!rocket.mesh.visible) return;
    const p = rocket.mesh.position.lerpVectors(from, aim, progress);
    p.y += 4 * arc * progress * (1 - progress);
    const tangent = aim.clone().sub(from);
    tangent.y += 4 * arc * (1 - 2 * progress);
    rocket.mesh.lookAt(tangent.add(p));
    rocket.end.copy(rocket.mesh.localToWorld(v(0, 0, rocket.tail + .045)));
    rocket.tube.visible = p.distanceToSquared(from) > p.distanceToSquared(rocket.end);
    const back = Math.max(0, progress - trailLength);
    rocket.start.lerpVectors(from, aim, back);
    rocket.start.y += 4 * arc * back * (1 - back);
    const uniforms = rocket.tube.material.uniforms;
    uniforms.bend.value = 4 * arc * (progress - back) ** 2;
    uniforms.disperse.value = back > 0 ? 1 : 0;
    if (!back) rocket.start.lerp(rocket.end, -.012);
  }

  function airSupport(t: number, aim: THREE.Vector3) {
    if (t < 59.3) return;
    AIR.forEach(({ at, bank, pitch, yaw, mounts, lead }, i) => {
      const age = SNAP_POSE - t;
      const turn = i ? ease(-age, -.11, 0) : 0;
      const position = at.clone().add(v(7.5 * turn, 4 * turn, age * 43));
      const plane = crew.planes[2 * i](position, yaw - .92 * turn, bank + .35 * turn, pitch - .49 * turn, false, 1);
      plane.name = 'waterfront-jet';
      plane.scale.setScalar(i ? 1.1 : 1.33);
      fx.light(position.clone().add(v(i ? -3 : 3, 11, 6)), 0xaaceff, i ? 630 : 1320, 38);
      mounts.forEach(({ x, y, z }, k) => {
        // The right jet has already banked away from its two trails.
        // Keep the smoke at the release pose as the aircraft pulls up.
        const from = i ? v(x, y, z).multiplyScalar(plane.scale.x)
          .applyEuler(new THREE.Euler(pitch, yaw, bank, 'YXZ')).add(at).add(v(0, 0, lead[k] * 43))
          : plane.localToWorld(v(x, y, z));
        const trail = overhead[i][k];
        fly(trail, from, aim, (t - SNAP_POSE + lead[k]) * 3.4);
        // The oldest smoke has dispersed clear of the departing wing.
        trail.tube.material.uniforms.disperse.value = turn;
        if (turn && trail.tube.visible) trail.start.lerp(trail.end, .085 * turn);
      });
    });
  }

  function breath(t: number) {
    mouths.forEach(({ fire, embers }, i) => {
      // The centre jet reaches full length a few frames before time
      // stops. The lens just manages to pull clear of its leading edge.
      const growth = ease(t, DRAGON_FIRE[i], SNAP_POSE - (i === 1 ? .05 : 0));
      embers.visible = growth > .01;
      fire.visible = embers.visible;
      if (!embers.visible) return;
      const { mouth, throat } = crew.dragon.heads[i];
      const from = mouth.getWorldPosition(v());
      const direction = mouth.getWorldDirection(v());
      const source = throat.getWorldPosition(v());
      const reach = growth * (source.distanceTo(from) + [33.8, 49, 37.5][i]);
      const p = source.addScaledVector(direction, reach);
      fire.position.copy(p);
      fire.lookAt(p.clone().add(direction));
      // The tail stays inside the jaw from the first puff through the freeze.
      const width = (i === 1 ? 5.2 : 4.85) * growth;
      fire.material.uniforms.uTime.value = t;
      fire.scale.set(width, width, reach / fire.material.uniforms.uTail.value);
      embers.position.copy(p);
      embers.quaternion.copy(fire.quaternion);
      embers.scale.setScalar(growth * (i === 1 ? 1.19 : 1.57));
      fx.light(from.addScaledVector(direction, .75), 0xff6816, 118 * growth, 13);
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
      // Short wakes leave each small rocket visible along one continuous arc.
      if (salvo.length > 1) fly(rocket, from, aim, (age - k * .012) * 4.98, 6.5, .052);
      else fly(rocket, from, aim, age * 4.98, i ? 4 : 7);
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
  return { units, shotAge, launch, breath, airSupport };
}
