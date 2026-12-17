import * as THREE from 'three';
import { WaterStreams } from '../effects/waterStreams.ts';
import { WreckFire } from '../effects/WreckFire.ts';
import { groupAt, ease, lampGlows, mix, Scenery, v } from './geometry.ts';
import { fireStreet } from './locations.ts';
import type { Cast } from './cast.ts';
import type { Cues } from './effects.ts';
import { atPose, DOLLY, DOLLY_TRAVEL, DRAGON_FIRE, DRAGON_REACH, DRAGON_ROAR, FIRST_BREATH, FINAL_FRAME, frameAt, HIT_DELAY, REX_FALL, SNAP, SNAP_POSE, STILL, type Frame } from './timeline.ts';
import { volley } from './volley.ts';
import { DRAGON_Z } from './waterfront.ts';
import type { View } from './invasion.ts';

export type Framing = { forward: number; tilt: number; yaw: number; zoom?: number; removed?: number[]; added?: number[]; offsets?: Record<number, [number, number]> };

export function alliance(scene: THREE.Scene, crew: Cast, fx: Cues, view: View, targetFrame: Framing = FINAL_FRAME) {
  const rescue = groupAt(scene);
  const crowd = groupAt(scene);
  fireStreet(rescue);
  const water = new WaterStreams();
  water.mesh.name = 'rescue-water';
  rescue.add(water.mesh);
  const fires = [[-4, 2], [0, 3], [4, 3]].map(([x, floor], i) => {
    // Fit the roots between glass and sill. WreckFire starts each tongue
    // .25 units above the local origin, then feathers its first few pixels.
    const sill = 2.2 + 4 * floor - 1.42;
    const fire = new WreckFire(.26, 1.49, 37 + i * 6);
    fire.group.name = 'window-fire';
    fire.group.scale.set(1.4, 1.56, 1);
    fire.group.position.set(x, sill - .56, -19.63);
    rescue.add(fire.group);
    return fire;
  });
  const pump = groupAt(rescue, -7, 3.64, -1.2);
  const pipe = new Scenery();
  pipe.bar(0xbd3333, [0, 0, -.12], [0, 0, .76], .15);
  pipe.bar(0x7d889a, [0, 0, .68], [0, 0, .91], .195);
  pipe.sphere(0xa9241e, [0, 0, 0], .32);
  pipe.build(pump);
  const stand = new Scenery();
  stand.bar(0xad2929, [-7, 1.4, -1.2], [-7, 3.62, -1.2], .165);
  stand.build(rescue);
  // The first responders blocked the two approaches. Leave the path of
  // the camera and both ranks clear. Only the light bars continue flashing
  // during the pullback. They hold their last colour with the final still.
  const posts = [
    [-14.7, 166.3, 1.27, 1.22], [11.3, 171.8, -1.39, 1.21],
    [14.2, 167.7, -.92, 1.26], [-11.6, 171.2, .88, 1.21],
    [-10.2, 178.2, .7, 1.14], [10.3, 178.6, -1.6, 1.13],
    [11.7, 175.2, -1.52, 1.13], [-12, 180.3, 1.35, 1.18],
    // The coupe has pulled ahead into the gap, at an angle to the other patrols.
    [-6.5, 177.1, 2.59, 1.1], [2.95, 173.4, -2.47, 1.14],
  ];
  const lens = new THREE.BoxGeometry(.61, .15, .24);
  const pool = new THREE.PlaneGeometry(7.6, 9.2);
  const patrols = crew.patrols.map(({ show, roof }, i) => {
    const node = show(v());
    node.name = 'intro-patrol';
    node.visible = false;
    const lamps = [-1, 1].map(side => {
      const bulb = new THREE.Mesh(lens, new THREE.MeshBasicMaterial());
      bulb.position.set(side * .32, roof, 0);
      node.add(bulb);
      return bulb.material.color;
    });
    const glints = lampGlows(node, [[[-.32, roof, 0], 3.2, 0], [[.32, roof, 0], 3.2, 0]]);
    const tint = new THREE.Color();
    const spill = new THREE.Mesh(pool, new THREE.ShaderMaterial({
      uniforms: { tint: { value: tint } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: `varying vec2 p;
        void main(){p=uv*2.-1.;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
      fragmentShader: `varying vec2 p;uniform vec3 tint;
        void main(){float a=max(0.,1.-dot(p,p));gl_FragColor=vec4(tint,a*a*.053);}`,
    }));
    spill.rotation.x = -Math.PI / 2;
    node.add(spill);
    const [x, z, yaw, size] = posts[i];
    const offset = [0, .37, .52, .61, .31, .12, .68, .47, .24, .81][i];
    return {
      node, show, park(forward: number, [dx, dz] = [0, 0]) { show(v(x + dx, .05, z + dz - forward), yaw, size); },
      flash(time: number) {
        const s = Math.sin((time - STILL + offset + .13) * 7.3);
        lamps[0].setRGB(s > 0 ? 6.4 : .16, .01, .025);
        lamps[1].setRGB(.012, s < 0 ? 1.15 : .04, s < 0 ? 9 : .24);
        glints.setColorAt(0, lamps[0]);
        glints.setColorAt(1, lamps[1]);
        glints.instanceColor!.needsUpdate = true;
        tint.copy(lamps[s > 0 ? 0 : 1]);
      },
    };
  });

  const cordon = [
    [6.8, 5.86, 1.21], [-6.9, 4.06, -1.04],
    [-13.9, -4.8, 1.02], [14.2, -2.4, -.87], [1.73, -11.2, -1.68],
  ];

  // Keep a walker off the runway and out of the street fight so its
  // shoulders are already facing the wall when the rescue shot opens.
  const fireMech = crew.walkers[5];
  const station = v(7, 0, -3.4);
  const flight = .48;
  function extinguish({ u, t }: Frame, dt: number, eye: THREE.Vector3) {
    const look = v(-1 + u * 2.6, 6.38 + .47 * u, -9.4);
    view(v(1.4 - 10 * u, 3.13 + 4.19 * u, 23.2 - 2.6 * u), look, 46);
    crew.fireTruck(v(-7, 0, -1.2), 2.32, 1.47);
    crew.backupTruck(v(-18.65, 0, -10.38), 1.26, 1.37);
    const lower = v(-4 + 1.37 * Math.sin(t * 3.4), 10.1 + .85 * Math.cos(t * 3), -19.41);
    // Keep the two arms on separate windows, with independent sweeps.
    const upperLeft = v(.86 * Math.sin(15 * u - .8), 14.1 + .57 * Math.cos(12 * u), -19.47);
    const upperRight = v(4 + .74 * Math.cos(12 * u), 14.04 + .54 * Math.sin(16 * u + .5), -19.47);
    const upper = upperLeft.clone().lerp(upperRight, .5);
    pump.lookAt(lower);
    const prime = !water.active;
    if (prime) {
      // Settle the arm before filling the ribbons for the first frame.
      for (let i = 0; i < 12; i++) fireMech.pose(1 / 12, station, -2.69, 1.14, 0, upper);
    }
    fireMech.pose(dt, station, -2.69, 1.14, 0, upper);
    const now = t * 1000;
    WreckFire.tick(now);
    const hose = (id: number, from: THREE.Vector3, to: THREE.Vector3) => {
      const delta = to.clone().sub(from).divideScalar(flight);
      for (let j = prime ? 12 : 0; j >= 0; j--) {
        water.emit(id, -from.x, from.z, from.y, -delta.x, delta.z, delta.y + 13 * flight,
          26, flight, now - j * flight * 1000 / 12, id ? 1.06 : .85);
      }
    };
    hose(0, pump.localToWorld(v(0, 0, .89)), lower);
    const left = fireMech.muzzle(0), right = fireMech.muzzle(1);
    hose(1, left.x < right.x ? left : right, upperLeft);
    hose(2, left.x < right.x ? right : left, upperRight);
    water.update(now, 0, 0, 0, 0, 1, eye, 1.5);
    fires.forEach((f, i) => {
      const brightness = 1 - .93 * ease(u, .13 + .17 * i, .64 + .17 * i);
      f.strength = brightness;
      fx.light(f.group.position.clone().add(v(0, 1.9, 2.63)), 0xff6a20, 425 * brightness, 13);
    });
    cordon.forEach(([x, z, turn], i) => {
      patrols[i].show(v(x, .05, z), turn, i > 1 ? 1.08 : 1.17);
      patrols[i].flash(t);
    });
  }

  function counterattack({ progress, t, time, chapter, elapsed }: Frame, dt: number) {
    crew.scars.update(time, chapter);
    // Let the stride break underneath the torso. Integrate the deceleration
    // only once the animal is already falling, through the slide on impact.
    const fall = ease(t, 46.04, REX_FALL);
    const brake = Math.min(1, Math.max(0, (t - 46.64) / 2.14));
    const run = Math.min(t, 48.78) - 42.6 - 2.14 * brake ** 3 * (1 - .5 * brake);
    const centre = v(41 - 10.1 * run, 0, -136 + 17.15 * run);
    const dino = crew.dino;
    const body = dino.pose(dt, centre, -.532 + .23 * fall, .68, 19.9 * (1 - ease(brake, 0, 1)));
    if (fall > 0) {
      if (fall > .13) dino.rig.collapse(ease(fall, .13, 1), -1);
      body.rotation.x = .33 * Math.sin(Math.PI * fall);
      body.rotation.z = 1.49 * fall + .085 * (ease(t, 47.75, 47.99) - ease(t, 47.99, 48.34));
      body.position.y = -dino.rig.wreckFloor();
    }
    const { dino: rex, legs, cabin } = dino.model;
    const marks = [legs[1].thigh, rex!.neck, rex!.head, legs[0].shin, cabin]
      .map(joint => joint.getWorldPosition(v()));
    const spider = v(-13, 0, -34 + 4.1 * Math.min(t - 42.6, 1.98));
    crew.spiders[1].pose(dt, spider, .54, 1.43);
    const crumple = ease(t, 44.44, 45.33);
    if (crumple) crew.spiders[1].rig.collapseBelly(crumple, { roll: -.47, pitch: 0 });
    crew.spiders[2].pose(dt, v(36, 0, -96 + 5.3 * (t - 43)), -.38, 1.73);
    for (let i = 0; i < 5; i++) {
      const from = [v(-8, 0, 1), v(10, 0, -5), v(-26, 0, -6), v(31, 0, -9), v(2, 0, -18)][i];
      const onSpider = i < 2 && t < 44.8;
      const aim = onSpider ? spider.clone().setY(3) : marks[i];
      const ally = [crew.tanks[1], crew.walkers[2], crew.walkers[3], crew.heavy[0], crew.tanks[2]][i];
      from.z -= (t - 43) * (1.7 + .28 * i);
      const age = (t + .21 * i) % (ally.model.cannon ? .93 : .53);
      ally.pose(dt, from, Math.PI + Math.atan2(from.x - aim.x, from.z - aim.z), i === 3 ? .75 : 1.38, 2, aim, fall < .83 ? age : -1);
      if (fall < .83) {
        const muzzle = ally.muzzle(i);
        if (ally.model.cannon) {
          fx.shell(muzzle, aim, age);
          fx.blast(muzzle, age, 2.21, .22);
        } else {
          fx.bolt(muzzle, aim, age);
          if (age < .095) fx.light(muzzle, 0xff0211, 560 * (1 - age / .095), 15);
        }
        if (!onSpider) {
          fx.blast(aim, age - HIT_DELAY, i === 4 ? 5.2 : 3.3, .19);
          const sinceHit = time - atPose(t - age + HIT_DELAY);
          if (sinceHit <= elapsed) crew.scars.hit('street-' + i, sinceHit, muzzle, aim, i === 4 ? 6.2 : 4.85, i === 4);
        }
      }
    }
    fx.blast(spider.clone().setY(3.2), t - 44.39, 5.3);
    fx.blast(marks[4], t - 46.02, 10.5, .82);
    fx.blast(marks[3], t - 46.52, 8.7, .69);
    fx.blast(v(-26, 2, -61), t - REX_FALL, 10.5);
    fx.blast(v(-10, 1, -52), t - 48.12, 6.7);
    const rise = ease(t, 43.18, 48.7);
    const follow = ease(t, 46.06, 48.64);
    // A single ground impact, measured on the sound clock even at low FPS.
    const age = Math.max(0, time - atPose(REX_FALL));
    const kick = Math.exp(-6.5 * age) * (1 - ease(age, .38, .62));
    const jolt = kick * Math.sin(39 * age);
    const sway = kick * Math.sin(24 * age);
    view(v(-6 + 23 * rise + sway * .38, 4.2 + 10 * Math.sin(progress * Math.PI) + 14 * progress + .63 * jolt,
      16 - 17 * rise + 12 * follow),
      v(-6 + 7 * rise - follow * 21 - .61 * sway, 9.6 + 15.4 * rise - 13 * fall - 1.42 * jolt,
        -29 - 46 * rise + 21 * follow), 51 - 4 * rise + 6 * follow, .038 - .071 * rise + .021 * sway);
  }

  const freeze = volley(crowd, crew, fx);
  const hindFeet = crew.dragon.feet.slice(-2);
  const shadows = hindFeet.map(() => {
    const shadow = new THREE.Mesh(new THREE.PlaneGeometry(29, 23), new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      vertexShader: `varying vec2 p;
        void main(){p=uv*2.-1.;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
      fragmentShader: `varying vec2 p;
        void main(){gl_FragColor=vec4(.001,.003,.012,.88*(1.-smoothstep(.19,1.,length(p))));}`,
    }));
    shadow.rotation.x = -Math.PI / 2;
    crowd.add(shadow);
    return shadow;
  });
  // The left walker is close to us. Across the lane the heavy chassis
  // takes the outside, with the walkers staggered further down the quay.
  const ranks = [
    [-26, 124], [-15.2, 126], [-16, 151], [18, 132], [13.6, 122], [27, 125],
    [-15.6, 113], [-10.3, 91], [-23, 104], [3.7, 94], [8.6, 115], [14.2, 102],
    [-24, 136], [22, 139],
  ];
  const eyeHeight = 1.63;
  // The dragon stands in place. Walking balance would shift the whole
  // body sideways when the raised forefeet change support.
  crew.dragon.sway = 0;
  let bite = false;
  const neutral = crew.dragon.heads.map(({ head, base }) => ({
    head: head.quaternion.clone(), base: base.quaternion.clone(),
  }));
  const necks = crew.dragon.heads.map(({ base }) => base.quaternion.clone());
  const exhale = crew.dragon.heads.map(({ head }) => head.quaternion.clone());
  const frontZ = Math.min(...ranks.map(([, z]) => z));
  const snapPull = frameAt(SNAP).pull;
  function directBreath(t: number, forward = 0, pull?: number, offsets?: Framing["offsets"]) {
    const snap = ease(t, 59.09, SNAP_POSE);
    const centre = v(0, 7.5, frontZ - forward);
    if (!snap) return freeze.breath(t, centre, 0);
    // Keep the fire on the lens axis through the near miss. Only as the
    // camera clears it can the middle head follow through to the front rank.
    const follow = pull !== undefined;
    const retreat = DOLLY_TRAVEL * ((pull ?? snapPull) - snapPull);
    const aim = v(0, eyeHeight, -5 + 9.4 * ease(t, 59.533, SNAP_POSE));
    aim.lerp(centre, 1 - (1 - Math.min(1, retreat / 170)) ** 2);
    crew.dragon.heads.forEach(({ head, base, side }, i) => {
      const [yaw, pitch] = offsets?.[-1 - i] ?? [0, 0];
      if (follow) {
        base.quaternion.copy(necks[i]);
        base.rotateY(yaw);
        base.rotateX(pitch);
      }
      head.quaternion.copy(exhale[i]);
      const origin = head.getWorldPosition(v());
      const target = side ? v(side * 72, 9, 93) : aim;
      const direction = target.clone().sub(origin).normalize();
      const before = head.getWorldQuaternion(new THREE.Quaternion());
      const align = new THREE.Quaternion().setFromUnitVectors(v(0, 0, 1).applyQuaternion(before), direction);
      const local = head.parent!.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(align).multiply(before);
      head.quaternion.slerp(local, side ? ease(t, DRAGON_FIRE[i] - .32, DRAGON_FIRE[i] + .078) : snap);
      if (follow) {
        head.rotateY(yaw * .6);
        head.rotateX(pitch * .6);
      }
    });
    freeze.breath(t, centre, ease(retreat, 0, 165), follow);
  }
  function finale({ action: t, shot }: Frame, dt: number, layout: Framing) {
    const elapsed = (t - 53.8) * 2.45;
    const dragon = crew.dragon;
    const rising = t > 56.43;
    dragon.holdRear(ease(t, 56.21, 56.67));
    dragon.breathe(rising || t < 55.8);
    if (shot === 'bite' && !bite) dragon.bite(1);
    bite = shot === 'bite';
    const pos = v(0, 0, DRAGON_Z);
    dragon.heads.forEach(({ head, base }, i) => {
      head.quaternion.copy(neutral[i].head);
      base.quaternion.copy(neutral[i].base);
    });
    const body = crew.dragonRig.pose(dt, pos, 0, .265, v(0, 9, -19));
    const high = ease(t, 56.48, 57.83);
    const lift = ease(t, 56.43, 57.09);
    const snap = ease(t, 59.09, SNAP_POSE);
    // Lean from the rear feet. The middle neck uncoils towards the retreating lens.
    const lean = .226 * ease(t, 59.02, 59.54);
    if (lean) {
      // Rotate about the planted feet, not the origin under the chest. Keep
      // each sole level with the quay even if the rear legs are staggered.
      const pivot = hindFeet[0].getWorldPosition(v()).lerp(hindFeet[1].getWorldPosition(v()), .5).sub(pos);
      const soles = hindFeet.map(foot => foot.getWorldQuaternion(new THREE.Quaternion()));
      body.rotation.x = lean;
      body.position.add(pivot).sub(pivot.applyQuaternion(body.quaternion));
      hindFeet.forEach((foot, i) => {
        const contact = foot.getWorldPosition(v()).setY(0);
        foot.position.copy(foot.parent!.worldToLocal(contact));
        foot.quaternion.copy(foot.parent!.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(soles[i]));
      });
    }
    hindFeet.forEach((foot, i) => {
      foot.getWorldPosition(shadows[i].position).y = .055;
    });
    dragon.heads.forEach(({ head, base, side, setJaw }, i) => {
      neutral[i].head.copy(head.quaternion);
      neutral[i].base.copy(base.quaternion);
      const scan = Math.sin(elapsed * .82 + i * 2.26);
      const glance = ease(elapsed, 1 + .6 * i, 3.2 + .76 * i) * (1 - ease(elapsed, 5 + .55 * i, 7.6 + .51 * i));
      base.rotation.z -= side * (.19 - high * .13);
      base.rotation.y += side * (.18 - high * .105) + scan * .065;
      // Roll both outer necks forward from the shoulders as they exhale.
      const thrust = ease(t, DRAGON_FIRE[i] - .14, SNAP_POSE);
      const reach = i === 1 ? .62 * ease(t, DRAGON_REACH, 59.51) : .28 * snap + (i === 0 ? .17 : .32) * thrust;
      base.rotation.x += high * (i === 0 ? .29 : i === 2 ? .14 * Math.sin(t * 2) : 0)
        + reach - lean;
      head.rotation.y += (.38 * scan - side * (.17 + .53 * glance)) * (1 - high) - side * .25 * lift;
      // Separate breaths: the middle head leads the roar, the others
      // finish scanning, take a breath and answer on different beats.
      const start = DRAGON_FIRE[i];
      const liftAt = [DRAGON_ROAR, 56.43, 56.69][i];
      const roar = ease(t, liftAt, liftAt + .69);
      const ready = ease(t, start - .23, start - .025);
      const rest = .085 + (.15 + .09 * scan) * (1 - ease(t, 54.94 + i * .29, 55.8 + i * .31));
      const gape = [.53, .78, .62][i] - (i === 1 ? .13 : .34) * ease(t, 58.2 + i * .16, 59.13);
      setJaw(rest * (1 - roar) + roar * (gape * (1 - ready) + ready * [.64, .77, .59][i])
        - [ .09, .29, .12 ][i] * ease(t, start + .07, SNAP_POSE));
      head.rotation.x += (.12 + .45 * glance + .09 * Math.cos(elapsed + i)) * (1 - lift)
        + lift * (1.01 + .08 * Math.sin(t * 3 + i)) - snap * (i === 1 ? .67 : .32);
      necks[i].copy(base.quaternion);
      exhale[i].copy(head.quaternion);
    });
    directBreath(t, layout.forward);
    if (shot !== 'circle') placeFormation(t, dt, layout.forward, layout);
  }

  const copies: THREE.Object3D[] = [];
  const vehicles = () => [...freeze.units.map(u => u.model.root.parent!), ...patrols.map(p => p.node), truck, ...copies];
  let truck: THREE.Object3D;
  function placeFormation(t: number, dt: number | null, forward = 0, { offsets = {}, removed = [], added = [] }: Partial<Framing> = {}) {
    const chest = v(0, 30, -68);
    freeze.airSupport(t, chest, forward);
    freeze.units.forEach((unit, i) => {
      const [dx, dz] = offsets[i] ?? [0, 0];
      const x = ranks[i][0] + dx, z = ranks[i][1] + dz - forward;
      const angle = Math.atan2(x, z - chest.z);
      const approach = (SNAP_POSE - t) * 1.65;
      const p = v(x + Math.sin(angle) * approach, 0, z + Math.cos(angle) * approach);
      const age = freeze.shotAge(i, t);
      if (dt === null) {
        // Move the entire mount, including its surface, without stepping the frozen rig.
        const mount = unit.model.root.parent!;
        mount.position.copy(p);
        mount.rotation.y = Math.PI + angle;
      } else {
        unit.pose(dt, p, Math.PI + angle, i < 6 ? 1.71 : i >= 12 ? .97 : 1.25, 1.65, chest, age);
        // A silhouette adjustment for the waterfront only. The rig resets
        // these joints on each pose, and the still editor keeps that pose.
        for (const pod of unit.model.pods) pod.rotation.x -= THREE.MathUtils.degToRad(15);
      }
      if (dt === null) unit.model.root.parent!.visible = !removed.includes(i);
      freeze.launch(i, removed.includes(i) ? -1 : age, chest);
    });
    freeze.laySmoke(t);
    patrols.forEach((car, i) => car.park(forward + 7, offsets[freeze.units.length + i]));
    const [dx, dz] = offsets[freeze.units.length + patrols.length] ?? [0, 0];
    truck = crew.backupTruck(v(9.05 + dx, .02, 185.65 + dz - forward), -2.91, 1.04);
    const roots = vehicles();
    for (const id of removed) if (roots[id]) roots[id].visible = false;
    if (dt !== null) return;
    while (copies.length > added.length) copies.pop()!.removeFromParent();
    added.forEach((source, k) => {
      const id = 25 + k;
      if (copies[k]?.userData.template !== source) {
        copies[k]?.removeFromParent();
        const template = roots[source];
        const copy = template.clone(false);
        // The extra figures use the frozen joints directly. WalkerSurface is
        // a live batching sibling whose constructor requires the original rig.
        for (const child of template.children) {
          if (child instanceof THREE.SkinnedMesh) continue;
          const part = child.clone();
          part.traverse(obj => { if (obj.userData.shared) obj.layers.enable(0); });
          copy.add(part);
        }
        copies[k] = copy;
        copies[k].userData.template = source;
        crowd.add(copies[k]);
      }
      const copy = copies[k];
      copy.visible = !removed.includes(id);
      const [x, dz] = offsets[id] ?? [0, 0];
      const z = 146 + dz - forward;
      copy.position.set(x, roots[source].position.y, z);
      if (source < freeze.units.length) {
        copy.rotation.y = Math.PI + Math.atan2(x, z - chest.z);
        if (!copy.visible) return;
        const unit = freeze.units[source];
        const from = roots[source].worldToLocal(unit.muzzle(source).clone());
        copy.localToWorld(from);
        if (unit.model.cannon) fx.shell(from, chest, .045);
        else fx.bolt(from, chest, .043);
      }
    });
  }

  const pivotZ = frontZ - 12;
  function waterfrontView({ shot, u, time, pull }: Frame, framing?: Framing, destination = targetFrame) {
    if (shot === 'circle') {
      const arc = ease(u, -.16, 1), rear = ease(u, .67, .95);
      const eye = v(-8.8 * (1 - arc), eyeHeight, -15 - 13 * arc);
      const look = v(0, 30.45 + 18.45 * rear + 6 * Math.sin(Math.PI * rear), -49 - 25 * rear);
      // A single jolt on the first loud syllable. Settle before the pullback.
      const age = time - atPose(DRAGON_ROAR);
      const kick = ease(age, .06, .13) * (1 - ease(age, .13, .26))
        - .27 * ease(age, .18, .27) * (1 - ease(age, .27, .39));
      look.y -= .32 * kick;
      view(eye, look, 44 - 2 * arc - 17 * ease(u, .7, 1), .02 - .035 * arc + .0013 * kick);
      return;
    }
    patrols.forEach(car => car.flash(Math.min(time, STILL)));
    if (time >= SNAP) directBreath(SNAP_POSE, framing?.forward ?? destination.forward, pull, framing?.offsets ?? destination.offsets);
    // Begin at eye level and ease into the approved framing after the flash.
    const step = ease(time, atPose(57.5), FIRST_BREATH);
    // Follow the neck through the dip, then settle as the fire takes over.
    const snap = mix(ease(time, DOLLY - .08, FIRST_BREATH + .14),
      ease(time, DOLLY, FIRST_BREATH - .125), .4);
    const eye = v(0, eyeHeight, -28 + DOLLY_TRAVEL * pull);
    const look = v(0, 48.9 - 10.1 * snap - 15.6 * pull - 50 * pull * (1 - pull) ** 5,
      -74 + 23.8 * snap + 50.2 * pull);
    if (!framing && time >= SNAP) {
      const blend = ease(pull, snapPull, 1);
      const orbit = ease(eye.z, pivotZ, 220);
      framing = { forward: destination.forward * blend, tilt: destination.tilt * orbit,
        yaw: destination.yaw * orbit, zoom: mix(1, destination.zoom ?? 1, blend) };
    }
    if (framing) {
      // Orbit the point on the original sightline just beyond the front rank.
      // Both ends of the sightline travel with the convoy.
      const pivot = eye.clone().lerp(look, (eye.z - pivotZ) / (eye.z - look.z));
      const orbit = new THREE.Euler(-THREE.MathUtils.degToRad(framing.tilt), THREE.MathUtils.degToRad(framing.yaw), 0, 'YXZ');
      for (const point of [eye, look]) {
        if (framing.tilt || framing.yaw) point.sub(pivot).applyEuler(orbit).add(pivot);
        point.z -= framing.forward;
      }
    }
    // Linear focal length with distance keeps the dragon shrinking all
    // the way out. A separate late zoom used to reverse its screen motion.
    const half = Math.PI / 360;
    // Let the wings enter the frame on the dip. The lunging heads would
    // otherwise grow on screen even while the operator is running back.
    const wide = 25 - 2 * step + 11 * ease(time, DOLLY - .06, FIRST_BREATH - .04)
      + 10 * ease(time, DOLLY, FIRST_BREATH + 1.15);
    const focal = mix(1 / Math.tan(wide * half), 1 / Math.tan(18.9 * half), pull);
    freeze.drawSmoke(eye);
    view(eye, look, Math.atan(1 / (focal * (framing?.zoom ?? 1))) / half, (-.015 - .021 * step) * (1 - pull));
  }

  return {
    rescue, crowd, waterfrontView, trails: freeze.trails,
    vehicles,
    moveFormation(forward: number, edits?: Framing) {
      fx.reset();
      directBreath(SNAP_POSE, forward);
      placeFormation(SNAP_POSE, null, forward, edits);
    },
    update(f: Frame, dt: number, eye: THREE.Vector3, layout = targetFrame) {
      if (f.shot === 'rescue') extinguish(f, dt, eye);
      else if (f.shot === 'together' || f.shot === 'fall') counterattack(f, dt);
      else { finale(f, dt, layout); waterfrontView(f, undefined, layout); }
    },
    dispose() { freeze.dispose(); fires.forEach(f => f.dispose()); },
  };
}
