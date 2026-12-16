import * as THREE from 'three';
import { ShieldBubble } from '../effects/shieldBubble.ts';
import { fireNoise } from '../effects/fireFx.ts';
import { WreckFire } from '../effects/WreckFire.ts';
import { ease, groupAt, v } from './geometry.ts';
import { airfield } from './locations.ts';
import type { Cast } from './cast.ts';
import { vehicleSmoke, type Cues } from './effects.ts';
import { BURST, exchange, HIT_DELAY, response, TANK_BLASTS, type Frame } from './timeline.ts';
import type { View } from './invasion.ts';

function portal(parent: THREE.Group) {
  const opening = groupAt(parent, 0, 7.6, -45);
  const surface = new THREE.ShaderMaterial({
    uniforms: { uNoise: { value: fireNoise() }, uTime: { value: 0 } },
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: `varying vec2 p;
      void main(){p=uv*2.-1.;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader: `
      varying vec2 p;
      uniform highp sampler3D uNoise;
      uniform float uTime;
      void main(){
        float r=length(p);
        vec2 st=vec2(atan(p.y,p.x)/6.2831853,r);
        vec3 uvw=vec3(st*vec2(2.,1.4)+vec2(-.063,.31)*uTime,.1*uTime);
        vec4 n=texture(uNoise,uvw);
        vec4 b=texture(uNoise,uvw*vec3(3.,2.,1.)+.23*n.rgb);
        float edge=abs(r-.76+.061*(n.r-.5)+.028*(b.g-.5));
        float a=(1.-smoothstep(.76,.99,r));
        float ray=pow(max(0.,b.r*.84+n.g*.48),4.);
        vec3 c=vec3(.025,.43,1.34)*(.16+.96*ray+.88*n.b*n.b+1.12*exp(-edge*21.));
        c+=vec3(.44,1.3,1.8)*4.*exp(-edge*164.);
        float pulse = 1.-smoothstep(32.4,35.6,uTime);
        c+=vec3(1.6,2.4,3.8)*pulse*(1.-smoothstep(.32,.8,r));
        gl_FragColor=vec4(c*a,1.);
      }`,
  });
  opening.add(new THREE.Mesh(new THREE.PlaneGeometry(54, 54), surface));
  // A second, nearer layer of glare hides the entire group at first.
  const veil = new THREE.Mesh(new THREE.PlaneGeometry(43, 43), new THREE.ShaderMaterial({
    uniforms: { uGlow: { value: 0 } },
    transparent: true, depthWrite: false,
    vertexShader: surface.vertexShader,
    fragmentShader: `varying vec2 p;
      uniform float uGlow;
      void main(){
        float falloff=1.-smoothstep(.61,.92,length(p));
        gl_FragColor=vec4(.9,1.9,3.6,uGlow*falloff);
      }`,
  }));
  veil.position.set(0, 7, -28);
  veil.renderOrder = 2;
  parent.add(veil);
  const arcs = groupAt(opening);
  const light = new THREE.MeshBasicMaterial({ color: new THREE.Color(.3, 2.3, 5) });
  for (let i = 0; i < 36; i++) {
    const arc = new THREE.Mesh(new THREE.TorusGeometry(i % 2 ? 18.5 : 21.7, i % 2 ? .11 : .21, 6, 12, .23), light);
    arc.rotation.z = Math.PI * i / 18;
    arcs.add(arc);
  }
  return (t: number, size: number) => {
    opening.visible = size > .01;
    opening.scale.setScalar(size);
    arcs.rotation.z = -.43 * t;
    surface.uniforms.uTime.value = t;
    veil.visible = t > 31.37 && t < 32.78;
    veil.material.uniforms.uGlow.value = ease(t, 31.37, 31.76) * (1 - ease(t, 31.84, 32.78));
  };
}

// The camera winds out from the gate around the tank line. Ease off the
// turn as the first shots cross the runway, keeping the tanks screen left.
function runwayView(view: View, elapsed: number, progress: number) {
  function ramp(start: number, length: number) {
    const t = Math.max(0, elapsed - start);
    return t < length ? t * t / (2 * length) : t - length / 2;
  }
  const brake = ramp(3.83, 1.64);
  const angle = -.25 + elapsed * .147 + .385 * ramp(1.3, 1.25) - .448 * brake;
  const radius = 66 + 6.2 * elapsed - 2 * brake;
  const drift = ease(elapsed, 0, 2.33);
  const rise = ease(elapsed, 2.1, 10.77);
  const reveal = ease(elapsed, 2.35, 3.83);
  const eye = v(radius * Math.sin(angle), 5.3 - 2.1 * drift + 10 * reveal + 23 * rise,
    69 - radius * Math.cos(angle));
  const look = v(0, 7.6 - 1.9 * drift - 2.5 * reveal, -40 + 10 * drift + 57 * reveal + 4 * rise);
  const wide = ease(elapsed, 2.45, 3.32) * (1 - ease(elapsed, 3.74, 4.98));
  const fov = 45 - 3 * drift + (8 - 21 * rise) * reveal + 16 * wide;
  view(eye, look, fov, -.023 + .041 * progress);
}

export function arrival(scene: THREE.Scene, crew: Cast, fx: Cues, view: View) {
  const { root, radar } = airfield(scene);
  const gate = portal(root);
  // Only one guard is up at once. Its phase is keyed to the same clock as
  // the tracer, so a dropped frame cannot leave a shield on the wrong actor.
  const bubble = new ShieldBubble();
  root.add(bubble.mesh);
  const visitors = [crew.walkers[0], crew.walkers[1], crew.heavy[0], crew.walkers[2]];
  const tanks = crew.tanks.slice(0, 4);
  const line = [v(-6, 0, 61), v(-22, 0, 69), v(8, 0, 78), v(21, 0, 71)];
  const stopped = tanks.map((_, i) => response.find(([, , j]) => j === i)![0] + HIT_DELAY);
  const smoke = tanks.map((_, i) => vehicleSmoke(root, i));
  const damage = [
    v(1.53, .16, 1.45), v(1.59, -.71, 2.4), v(.9, .18, -1.14), v(1.84, -.83, -1.72),
  ];
  const fires = damage.map((_, i) => {
    const fire = new WreckFire([3.9, 2.8, 3.1, 2.4][i], 1.68, i * 7.3);
    fire.group.name = 'runway-fire';
    fire.group.visible = false;
    fire.group.scale.set(1.38, [2.26, 1.64, 1.88, 1.42][i], 1.15);
    root.add(fire.group);
    return fire;
  });
  const radii = [7.6, 6, 5.5, 6.5];
  return {
    root,
    dispose() { fires.forEach(fire => fire.dispose()); },
    update({ t, progress, elapsed }: Frame, dt: number) {
      WreckFire.tick(t * 1000);
      radar.rotation.y = t * 1.8;
      const size = ease(t, 30.71, 31.83) * (1 - ease(t, 34.93, 37.47));
      gate(t, size);
      fx.light(v(-31, 7, 45), 0xff350c, 490 * (1 + .1 * Math.sin(t * 11)), 48);
      fx.light(v(15, 11, -9), 0x85cbff, 2300, 48);
      if (size > .01) fx.light(v(0, 8, -43), 0x078aff, size * 4600, 64);
      crew.planes[0](v(-35, 0, -13), .92, 0, 0, true);
      crew.planes[1](v(43, 0, -31), -.85, 0, 0, true);
      crew.planes[2](v(-28, 0, -33), .78, 0, 0, true);

      const time = Math.max(0, t - 31.8);
      const advance = Math.min(1, time / 3.52);
      // Separate the walkers into three lanes. Each finishes a full stride
      // and plants its feet at a different point in the exchange.
      const lead = ease(t, 35.8, 38.22);
      const left = ease(t, 36.02, 37.83);
      const right = ease(t, 36.65, 40.94);
      const roll = ease(t, 35.32, 39.94);
      const row = [
        v(-3 + 2.4 * lead, 0, -38 + advance * 19 + 16 * lead),
        v(-8 - advance * 7 - left * 7, 0, -41 + advance * 26 + 11 * left),
        v(4.5 + advance * 2 + 3 * roll, 0, -39 + advance * 14 + 12 * roll),
        v(10 + advance * 6 + 7 * right, 0, -42 + advance * 11 + 24 * right),
      ];
      const stagger = [0, 1].map(i => {
        const age = t - exchange[i][0] - HIT_DELAY;
        const lean = ease(age, 0, .17) - ease(age, .24, .81);
        row[i].z -= 4.2 * (ease(age, 0, .32) - ease(age, .48, 1.32));
        row[i].x += (i ? -1 : 1) * 1.35 * lean;
        return lean;
      });
      const targets = row.map((p, i) => p.clone().setY([6.7, 5.3, 3.1, 5.5][i]));
      const armor = line.map((p, i) => {
        // A short roll forward, then the tracks coast to a halt on the first hit.
        const end = stopped[i], age = t - end;
        const roll = Math.max(0, Math.min(t, end) - 35.6) + .21 * ease(age, 0, .34);
        const at = p.clone().add(v(0, 1.85, -1.73 * roll));
        const target = targets[i];
        const shot = exchange.find(([at, index]) => index === i && t >= at && t - at < dt);
        const node = tanks[i].pose(dt, at.clone().setY(0), Math.atan2(target.x - at.x, target.z - at.z), 1.29, 0,
          age < 0 ? target : undefined, shot ? t - shot[0] : -1);
        node.rotateX(.067 * (ease(age, 0, .1) - ease(age, .1, .39)));
        const hit = at.clone().add(damage[i]);
        const fire = fires[i];
        const burst = TANK_BLASTS.find(b => b.index === i);
        const since = age - (burst?.delay ?? 0);
        smoke[i](hit, age);
        fire.group.position.copy(hit);
        fire.group.visible = since > 0;
        fire.strength = ease(since, 0, burst ? .22 : .54);
        if (burst && since > 0) {
          // A short hop, then the upper shell sits askew. Keep the rig
          // intact so the same actor can be used again in the next shot.
          const turret = tanks[i].model.cabin;
          const up = Math.min(1, since / burst.flight);
          const arc = 4 * up * (1 - up), shift = ease(since, 0, .99);
          turret.position.set(1.95 * burst.tilt * shift, (i ? 1.19 : 1.76) * arc + .18 * shift, -.57 * shift);
          turret.rotation.z = burst.tilt * (shift + .43 * arc);
          turret.rotation.x = -.22 * shift - .33 * arc;
        }
        return at;
      });
      visitors.forEach((unit, i) => {
        if (t < 31.8) return;
        const lean = stagger[i] ?? 0;
        const yaw = Math.atan2(armor[i].x - row[i].x, armor[i].z - row[i].z);
        // Let the rig measure actual travel, including sideways progress and recoil.
        const node = unit.pose(dt, row[i], yaw, [1.61, 1.24, .73, 1.33][i], 0, armor[i]);
        node.rotateX(-.22 * lean);
        const bank = i === 1 ? .068 * Math.sin(Math.PI * left) : i === 3 ? -.055 * Math.sin(Math.PI * right) : 0;
        node.rotateZ((i ? -.135 : .14) * lean + bank);
      });

      bubble.mesh.visible = false;
      function tracer(from: THREE.Vector3, to: THREE.Vector3, age: number) {
        if (age <= 0 || age > HIT_DELAY + .1) return;
        fx.bolt(from, to, age);
        const centre = ease(age, .014, HIT_DELAY + .07);
        const flash = ease(age, 0, .027) * (1 - ease(age, HIT_DELAY, HIT_DELAY + .1));
        fx.light(from.clone().lerp(to, centre), 0xff0312, 2150 * flash, 23);
      }
      for (const [n, [start, i, j]] of exchange.entries()) {
        const age = t - start;
        if (age < -.1 || age > 1) continue;
        const from = tanks[i].muzzle();
        const to = targets[j].clone();
        const sinceHit = age - HIT_DELAY;
        if (n < 2) {
          to.z += 1.55;
          fx.blast(to, sinceHit, 3.28, .66);
        } else {
          const center = row[j].clone().setY([5.35, 4.18, 2.64, 4.6][j]);
          const strength = ease(age, -.09, .12) * (1 - ease(age, .36, .55));
          const flare = Math.exp(-Math.abs(sinceHit) * 12);
          bubble.present(t * 1000, center, radii[j], strength, 0, .32 + .68 * flare);
          to.subVectors(from, center).setLength(radii[j]).add(center);
          if (sinceHit > 0) fx.light(to, 0x54cdff, 4400 * flare, 21);
        }
        fx.shell(from, to, age);
        fx.blast(from, age, 2.51, .22);
      }
      for (const [start, i, j] of response) {
        const age = t - start;
        if (age < 0 || age > 1) continue;
        const to = armor[j].clone().add(damage[j]);
        for (const [k, offset] of BURST.entries()) {
          const phase = age - offset;
          if (phase < 0 || phase > .39) continue;
          const from = visitors[i].muzzle(k);
          tracer(from, to, phase);
          fx.blast(to, phase - HIT_DELAY, 1.42, .16);
        }
      }
      for (const { index, delay, size } of TANK_BLASTS) {
        const since = t - stopped[index] - delay;
        fx.blast(fires[index].group.position, since, size, .71);
      }
      fires.forEach((fire, i) => {
        if (fire.group.visible) fx.light(fire.group.position.clone().add(v(0, 2.1, 0)),
          0xff5414, (140 + 33 * Math.sin(17 * t + i)) * ease(t - stopped[i], 0, .36), 11);
      });
      runwayView(view, elapsed, progress);
    },
  };
}
