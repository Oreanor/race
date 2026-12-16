import * as THREE from 'three';
import { buildFighterRocket, FIGHTER_ROCKET_TAIL } from '../vehicleLayer/fighterRocketModel.ts';
import { FIGHTER_HARDPOINTS } from '../vehicleLayer/fighterModel.ts';
import { groupAt, ease, v, Scenery, randomSequence } from './geometry.ts';
import { atPose } from './timeline.ts';
import { FLIGHT_RATE as flightRate } from './lens.ts';
import type { Cast } from './cast.ts';
import type { Cues } from './effects.ts';
import type { View } from './invasion.ts';

const flyby = atPose(14.2);
// Fly the complete approach and roll between the two musical accents.
const firstVolley = (atPose(18.8) - flyby) * flightRate;
const hit = (atPose(20.32) - flyby) * flightRate;
const split = hit + .31;
const volleyAt = (side: number) => firstVolley + Math.abs(side) * .17 + side * .06;

function jetPosition(s: number, side: number) {
  const turn = Math.max(0, s - split), away = Math.abs(side);
  const dive = ease(s, .37, 3.74) * (1 - ease(s, 4.2, 6.73));
  const lead = Math.max(0, hit - 1.48 - s);
  const sway = dive * Math.sin(s * 1.48 - .74);
  return v(side * (18 + 24 * turn ** 2) + 10 * sway,
    51 - 6.1 * (s - hit) - 16 * dive + 7 * turn ** 2 + away * 5,
    127 - 102 * (s - hit) + 77 * (lead - 1 + Math.exp(-lead)) + away * (-29 + 4 * side + 10 * turn ** 2));
}

function attitude(s: number, side: number) {
  const dir = jetPosition(s + .01, side).sub(jetPosition(s, side));
  const spin = side === 0 ? ease(s, 2.67, 4.26) : side * ease(s, 3.34 + side * .29, 4.94 + side * .29);
  const breakaway = side * ease(s, split - .25, split + 1.12);
  const bank = Math.sin(s * 1.8 + side) * (.64 - .58 * ease(s, 4.2, 6.9));
  return new THREE.Euler(-Math.atan2(dir.y, Math.hypot(dir.x, dir.z)), Math.atan2(dir.x, dir.z),
    spin * Math.PI * 2 + breakaway - bank, 'YXZ');
}

// Near façades passing the camera convey speed even while we hold on the wing.
function flightPath(parent: THREE.Group) {
  const root = groupAt(parent);
  const city = new Scenery();
  const rnd = randomSequence(757);
  for (const sign of [-1, 1]) for (let i = 0; i < 41; i++) {
    const x = sign * (57 + rnd() * 26), z = 78 + i * 44;
    const h = (i > 8 ? 61 : 34) + rnd() * 72;
    city.box(i % 2 ? 0x85584f : 0x4d5977, [x, h / 2, z], [32, h, 32]);
    city.box(0x877668, [x, h + 2, z], [25, 4, 25]);
    city.box(0x393745, [x - 5, h + 6, z], [9, 6, 9]);
    city.bar(0x3f4356, [x, h, z], [x, h + 16, z], .27);
    for (let y = h - 2; y > 2; y -= 4.7) {
      city.box(0x30486a, [x - sign * 16, y, z], [.25, 3.7, 29]);
      city.box(0x6a5561, [x, y, z + 16], [29, 2.65, .21]);
      city.box(0xce8461, [x, y, z - 16], [28, 2.65, .21]);
    }
    for (let j = -2; j < 3; j++) city.box(0xc8ad89, [x - sign * 16, h / 2, z + j * 6], [.42, h, .55]);
  }
  for (let i = -10; i <= 10; i++) {
    const height = 50 + 135 * rnd();
    city.box(i % 2 ? 0x64546d : 0x65443c, [i * 43, height / 2, 1931], [41, height, 37]);
    city.box(0x543d56, [i * 43, height + 5, 1931], [31, 14, 30]);
  }
  city.build(root, new THREE.MeshLambertMaterial(), false);
}

function trackFlight(s: number, view: View) {
  const jet = jetPosition(s, 0);
  // A fast approach, a whip around the passing wing, then lock to the tail.
  const pan = ease(s, .76, 1.99);
  const radius = 12.5 + 77 * (1 - ease(s, .05, 1.25)) + 6 * pan;
  const angle = .143 + pan * 2.96;
  const chase = ease(s, 1.98, 2.48);
  const offset = v(radius * Math.sin(angle), -.39 + 5.82 * pan, -radius * Math.cos(angle));
  offset.x += chase * (Math.cos(s * 2.05) * 2.8 - 1);
  offset.y += chase * (.71 + Math.sin(s * 3.8) * 1.08);

  // The lens climbs past the formation and travels above the converging trails.
  // Bleed off the forward speed before impact and arc around the dinosaur.
  const follow = ease(s, firstVolley, firstVolley + 1.37);
  const approachTime = THREE.MathUtils.clamp((s - firstVolley) / (hit - firstVolley), 0, 1);
  // Brake into the orbit instead of losing all forward velocity at impact.
  const u = approachTime + approachTime ** 6 * (1 - approachTime);
  const arc = ease(s, hit - .68, hit + 2.92);
  const approach = u + .015 * Math.sin(Math.PI * u);
  const lead = jetPosition(firstVolley, 0);
  const depth = THREE.MathUtils.lerp(lead.z, -105, approach);
  const eye = offset.add(jet).lerp(v(-4 + 24 * u + 20 * arc, 82 - 43 * u - 18 * arc,
    depth + 61 + 8 * Math.sin(Math.PI * u) - 25 * arc), follow);
  const look = v(0, 1, -3 * pan).add(jet).lerp(v(6, 48 - 26 * u + 2 * arc, depth - 39 * (1 - u)), follow);
  const bank = -.19 + .33 * pan + .16 * chase * Math.sin(s * 2.04);
  view(eye, look, 43 + 4 * chase - 6 * follow + 8 * arc,
    THREE.MathUtils.lerp(bank, -.115 + .16 * arc, follow));
}

export function flight(parent: THREE.Group, crew: Cast, fx: Cues, view: View) {
  const root = groupAt(parent);
  // Plumes taper with distance from the nozzle and fade before their geometry ends.
  const exhaust = new THREE.CylinderGeometry(.065, .42, 1, 12, 1, true);
  const glow = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    vertexShader: `varying vec2 p;
      void main(){p=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader: `varying vec2 p;
      void main(){
        float band=.79+.21*cos(p.y*36.);
        // Multisampled edge pixels can interpolate past the tip of the cone.
        float fade=pow(clamp(1.-p.y,0.,1.),1.36);
        gl_FragColor=vec4(mix(vec3(.032,.38,1.74),vec3(.57,1.83,3.8),fade),fade*band);
      }`,
  });
  const tails = Array.from({ length: 6 }, () => {
    const tail = new THREE.Mesh(exhaust, glow);
    tail.rotation.x = -Math.PI * .5;
    root.add(tail);
    return tail;
  });
  flightPath(root);
  const squad = [-1, 0, 1].map(side => {
    const start = volleyAt(side);
    const rounds = FIGHTER_HARDPOINTS.filter(point => !point.wave).map(({ x, y, z }, id) => {
      const mesh = buildFighterRocket();
      root.add(mesh);
      const from = v(x, y, z).applyEuler(attitude(start, side)).add(jetPosition(start, side));
      const to = v(7.5 + side * 2.6 + x * .49, 23 + x * .81 - 2 * side, -106 - 1.8 * id);
      const duration = hit - start + .24 * Math.abs(side) + .13 * side + id * .068;
      return { mesh, from, to, start, duration, impact: id === 0 || (!side && id === 3) };
    });
    return { side, rounds };
  });

  function fly(elapsed: number) {
    const s = elapsed * flightRate;
    for (const { side, rounds } of squad) {
      const rotation = attitude(s, side);
      const waves = Number(s >= volleyAt(side));
      const node = crew.planes[side + 1](jetPosition(s, side), rotation.y, rotation.z, rotation.x, false, waves, true);
      for (const sign of [-1, 1]) {
        const tail = tails[(side + 1) * 2 + (sign > 0 ? 1 : 0)];
        const length = 6.24 + .42 * Math.sin(s * 48 + side + sign);
        tail.scale.y = length;
        tail.position.copy(node.localToWorld(v(sign * .93, 1.4, -7.21 - length * .5)));
        tail.quaternion.copy(node.quaternion);
        tail.rotateX(-Math.PI * .5);
      }
      if (!side) {
        const flare = .45 + .55 * Math.cos(s * 4.7);
        fx.light(node.localToWorld(v(0, 1.47, -8.13)), 0x43cfff, 23 + flare * 13, 5);
        fx.light(node.localToWorld(v(4 * Math.sin(2 * s), 4, 3.2)), 0xffc079, 7 + 18 * flare, 8);
      }
      for (const { mesh, from, to, start, duration, impact } of rounds) {
        const age = s - start;
        mesh.visible = age >= 0 && age < duration;
        if (mesh.visible) {
          const progress = age / duration;
          mesh.position.lerpVectors(from, to, progress);
          mesh.position.y += (side * 3 - 7) * Math.sin(Math.PI * progress);
          mesh.lookAt(to);
          const end = mesh.localToWorld(v(0, 0, FIGHTER_ROCKET_TAIL));
          const trail = end.clone().sub(to).normalize();
          const length = 15 * ease(age, 0, .14);
          const tip = end.clone().addScaledVector(trail, length);
          fx.line(end, tip, .1, 0xff912e, 6);
          fx.line(end, tip, .22, 0xff571b, .65);
          if (age > .08) {
            const smoke = from.clone().sub(tip).clampLength(0, 150).add(tip);
            fx.line(tip, smoke, .18, 0xffdcc6, .51 * (1 - .63 * progress));
          }
        }
        if (impact) {
          fx.blast(to, age - duration, side ? 9 : 12.4);
          crew.scars.hit('air-' + side + '-' + duration, age - duration, from, to, side ? 6.4 : 7.3);
        }
      }
    }
    trackFlight(s, view);
  }
  return { root, fly };
}
