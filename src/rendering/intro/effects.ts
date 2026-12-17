import * as THREE from 'three';
import { fireNoise, FireBurst } from '../effects/fireFx.ts';
import { WreckFire } from '../effects/WreckFire.ts';
import { groupAt, ease, randomSequence, Scenery, v, type Point } from './geometry.ts';
import { HIT_DELAY } from './timeline.ts';

/** Thin layers of smoke, lit from below, carried sideways as they rise. */
function plumeField(root: THREE.Object3D, sources: Point[], smokeOnly = false) {
  const stride = smokeOnly ? 7 : 10;
  const count = sources.length * stride;
  const plane = new THREE.PlaneGeometry(1, 1);
  const mesh = new THREE.InstancedMesh(plane, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { uNoise: { value: fireNoise() }, uTime: { value: 0 }, uHaze: { value: 0 }, uSmokeOnly: { value: smokeOnly } },
    vertexShader: `
      varying vec2 local;
      varying float age, seed, heat;
      uniform float uTime;
      uniform bool uSmokeOnly;
      void main(){
        float size=instanceMatrix[0].x;
        seed=instanceMatrix[1].y;
        heat=instanceMatrix[2].z;
        age=fract(uTime*.072 + seed);
        // A newly stopped vehicle builds its column from the ground up.
        if(uSmokeOnly && age>uTime*.072) size=0.;
        // A vent follows its parent, but the smoke always rises in world space.
        vec4 mv=modelViewMatrix*instanceMatrix[3];
        vec3 drift=heat<.01 ? vec3(age*age*2.7+.17*sin(seed*33.),age*4.7,.1*cos(seed*42.)) : vec3(0.,.19,0.);
        mv.xyz+=mat3(viewMatrix)*drift*size;
        local=uv-.5;
        mv.xy+=size*(heat<.01 ? vec2(.62+age*2.5) : vec2(.93,heat))*local;
        gl_Position=projectionMatrix*mv;
      }`,
    fragmentShader: `
      varying vec2 local;
      varying float age,seed,heat;
      uniform highp sampler3D uNoise;
      uniform float uTime,uHaze;
      uniform bool uSmokeOnly;
      void main(){
        if(heat>.01) {
          vec2 uv=local+vec2(0.,.21);
          vec3 pos=vec3(uv*vec2(1.7,.8)-vec2(.11,.47)*uTime,seed+.18*uTime);
          vec4 n=texture(uNoise,pos);
          vec4 fine=texture(uNoise,pos*2.31+n.bgr*.27);
          float plume=length(vec2(uv.x-.16*uv.y,uv.y*.75));
          float flame=1.-smoothstep(.05,.46,plume+.56*(.55-n.g)+.24*(.56-fine.a));
          float glow=exp(-plume*6.8);
          float edge=1.-smoothstep(.32,.5,max(abs(local.x),abs(local.y)));
          float base=flame*smoothstep(-.25,-.08,uv.y);
          vec3 color=mix(vec3(1.13,.052,.003),vec3(4.5,1.18,.076),base*base);
          gl_FragColor=vec4(color,(base+.54*glow)*edge*(.5+.52*uHaze));
          return;
        }
        vec3 uvw=vec3(local*.65,seed+.06*uTime);
        vec4 n=texture(uNoise,uvw);
        vec4 b=texture(uNoise,uvw*2.9+.38*n.rga);
        float mass=.68*n.g+.32*b.b;
        float density=1.-smoothstep(.08,.51,length(local)+.43*(.5-mass));
        float a=density*smoothstep(.19,.62,mass)*smoothstep(.0,.09,age)*(1.-smoothstep(.48,1.,age));
        vec3 tone=vec3(.024,.031,.057)*(.48+1.5*b.a);
        if(uSmokeOnly) tone+=vec3(.11,.155,.225)*(.12+b.g)*(1.-age);
        else tone+=vec3(1.74,.184,.011)*exp(-age*12.)*(.46+n.b);
        gl_FragColor=vec4(tone,a*.91*uHaze);
      }`,
  }), count);
  const m = new THREE.Matrix4();
  sources.forEach(([x, y, z], i) => {
    for (let j = 0; j < 7; j++) mesh.setMatrixAt(stride * i + j, m.makeScale(y, 1 + j / 7 + i * .487, 0).setPosition(x, 0, z));
    if (smokeOnly) return;
    for (let j = 0; j < 3; j++) {
      const s = j === 0 ? 1 : .35 + .29 * Math.sin(i * 6.61 + j * 2);
      mesh.setMatrixAt(stride * i + 7 + j, m.makeScale(y * s, i * .41 + j, 1.14 + .5 * Math.sin(i * 2.71))
        .setPosition(x + [0, -.33, .28][j] * y, 0, z + j * .34));
    }
  });
  mesh.frustumCulled = false;
  root.add(mesh);
  return mesh;
}

/** Fires on the far bank stay behind the bridge and freeze on the same beat as the water. */
export function farBankFires(root: THREE.Group) {
  const field = plumeField(root, [
    [-185, 27, -491], [-162, 46, -497], [-145, 22, -487], [-81, 15, -498], [-67, 25, -485],
    [61, 13, -492], [94, 31, -488], [107, 43, -489], [130, 23, -492], [190, 38, -501],
  ]);
  field.material.uniforms.uHaze.value = .92;
  return (time: number) => { field.material.uniforms.uTime.value = time; };
}

export function vehicleSmoke(root: THREE.Group, index: number) {
  const plume = plumeField(root, [[0, 3.1 + .21 * index, 0]], true);
  plume.material.uniforms.uHaze.value = 1.24;
  return (at: THREE.Vector3, age: number) => {
    plume.visible = age > 0;
    plume.position.copy(at);
    plume.material.uniforms.uTime.value = age * (5.7 - .31 * index);
  };
}

/** A single tapered wisp. Only the foot follows the turning plate, up stays vertical. */
export function impactSmoke(mark: THREE.Object3D, origin: THREE.Vector3, span: number, ignites: boolean) {
  const plume = new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { uTime: { value: 0 }, uHaze: { value: 0 }, ember: { value: 0 }, span: { value: span },
      phase: { value: origin.x * 17 + origin.y * 11 } },
    vertexShader: `
      varying vec2 p;
      uniform float span;
      void main(){
        p=uv;
        vec4 mv=modelViewMatrix[3];
        mv.xyz+=mat3(viewMatrix)*vec3(0.,(uv.y*1.74-.06)*span,0.);
        mv.x+=(uv.x-.5)*span*1.2;
        mv.z+=span*(.09+.23*uv.y);
        gl_Position=projectionMatrix*mv;
      }`,
    fragmentShader: `
      varying vec2 p;
      uniform float uTime,uHaze,phase,ember;
      void main(){
        float h=p.y;
        float flow=7.8*h-2.8*uTime+phase;
        float axis=.5+.12*h+.09*sin(flow)*smoothstep(0.,.48,h);
        float width=(.076+.28*h)*(1.+.08*sin(flow*1.6));
        float density=1.-smoothstep(.04,1.,abs(p.x-axis)/width);
        float front=min(1.,.12+uTime*1.02);
        density*=1.-smoothstep(front*.52,front,h);
        density*=1.-smoothstep(.15,1.,h);
        float tip=ember*(.19+.023*sin(17.*uTime+phase));
        float x=p.x-.5-.16*h*sin(23.*h-9.*uTime+phase);
        float flame=ember*(1.-smoothstep(.42,1.,length(vec2(x/(.01+.06*ember),h/(.001+tip)))+.26*h/(.001+tip)));
        flame*=smoothstep(0.,.018,h);
        vec3 fire=mix(vec3(2.7,.16,.008),vec3(4.,1.15,.06),flame*flame);
        gl_FragColor=vec4(mix(vec3(.003,.004,.006),fire,flame),max(density*uHaze*.94,flame));
      }`,
  }));
  plume.frustumCulled = false;
  mark.add(plume);
  plume.name = 'rex-smoke';
  plume.position.copy(origin);
  return (age: number, sinceHit = age) => {
    if (age < 0 || sinceHit >= 1.8) {
      plume.removeFromParent();
      plume.geometry.dispose();
      plume.material.dispose();
      return false;
    }
    plume.material.uniforms.uTime.value = age;
    plume.material.uniforms.uHaze.value = 1 - ease(sinceHit, .8, 1.8);
    plume.material.uniforms.ember.value = ignites ? ease(sinceHit, .07, .23) * (1 - ease(sinceHit, .34, .89)) : 0;
    return true;
  };
}

export function battleAtmosphere(scene: THREE.Scene) {
  const root = groupAt(scene);
  const rnd = randomSequence(777);
  const places: Point[] = [[-43, 13, -65], [71, 16, -106], [-101, 28, -147], [102, 14, -52],
    [-76, 35, -224], [53, 38, -280], [-17, 7, -23], [29, 9, -34], [-32, 13, 57], [57, 14, 33],
    [-32, 15, -123], [-54, 25, -132], [48, 24, -98], [29, 13, -83], [-17, 23, -195],
    [66, 29, -174], [15, 14, -210], [-35, 18, 123], [52, 23, 149], [-46, 34, 313]];
  for (const [x, z] of [[-114, -325], [59, -372], [112, -291]]) {
    for (let i = 0; i < 2; i++) places.push([x + rnd() * 32, 14 + rnd() * 34, z - 53 * rnd()]);
  }
  const plumes = plumeField(root, places);
  const char = new Scenery();
  for (const [x, size, z] of places) {
    const angle = rnd() * 6;
    const span = Math.min(size, 23);
    char.sphere(0x28202a, [x, -.04, z], span * .58, .26, span * .38);
    for (let j = 0; j < 11; j++) {
      const a = angle + j * 2.4, radius = span * (.16 + .34 * rnd());
      const height = span * (.03 + .13 * rnd());
      const p: Point = [x + Math.sin(a) * radius, height * .32, z + Math.cos(a) * radius * .57];
      char.box(j % 3 ? 0x4c3a37 : 0x24212a, p, [span * .21, height, span * .13], [rnd() * .52, a, rnd()]);
    }
  }
  char.build(root, new THREE.MeshLambertMaterial(), false);
  const sparks = new THREE.BufferGeometry();
  const values = new Float32Array(1500 * 3);
  for (let i = 0; i < values.length; i++) values[i] = rnd();
  sparks.setAttribute('position', new THREE.BufferAttribute(values, 3));
  const ash = new THREE.Points(sparks, new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: `
      uniform float uTime;
      varying float a;
      void main(){
        vec3 p=fract(position+vec3(.045,.065,.01)*uTime);
        vec3 rel=(p-.5)*vec3(110.,40.,110.);
        rel.x+=sin(uTime*2.+position.x*11.)*1.1;
        vec4 mv=viewMatrix*vec4(cameraPosition+rel,1.);
        gl_Position=projectionMatrix*mv;
        gl_PointSize=clamp(43./max(1.,-mv.z),.9,4.);
        a=sin(p.y*3.14)*(.4+.6*sin(8.*uTime+position.z*30.))*(1.-smoothstep(34.,54.,length(rel)));
      }`,
    fragmentShader: `varying float a;void main(){gl_FragColor=vec4(3.9,.61,.056,max(0.,a));}`,
  }));
  ash.frustumCulled = false;
  root.add(ash);
  return {
    root,
    update(t: number) {
      WreckFire.tick(t * 1000);
      const haze = .16 + .66 * ease(t, 7.3, 17.4);
      plumes.material.uniforms.uTime.value = ash.material.uniforms.uTime.value = t;
      plumes.material.uniforms.uHaze.value = haze;
    },
  };
}

const MAX_BURSTS = 5;

/** One batch for the incandescent debris of all the active blasts. Sample
 * each arc twice so a fragment's bright head leads its fading streak. */
function fragments(scene: THREE.Scene) {
  const centres = Array.from({ length: MAX_BURSTS }, () => new THREE.Vector4());
  const clocks = Array.from({ length: MAX_BURSTS }, () => new THREE.Vector2());
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([
    -1, 0, 0, 1, 0, 0, -1, 1, 0, 1, 1, 0,
  ], 3));
  geometry.setIndex([0, 1, 2, 2, 1, 3]);
  const material = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
    defines: { BURSTS: MAX_BURSTS, SHARDS: 72 },
    uniforms: { uCentre: { value: centres }, uClock: { value: clocks } },
    vertexShader: `
      uniform vec4 uCentre[BURSTS];
      uniform vec2 uClock[BURSTS];
      varying vec2 local;
      varying float heat;
      vec3 arc(vec3 start, vec3 kick, float age, float dt) {
        vec3 p = start + kick * (1. - exp(-3.9 * age));
        p.y -= 9.2 * dt * dt;
        return p;
      }
      void main() {
        int i = gl_InstanceID / SHARDS;
        float id = float(gl_InstanceID % SHARDS) + .5;
        vec4 seed = fract(sin(id * vec4(17.39, 73.89, 15.18, 19.41)) * 4375.18);
        float r = uCentre[i].w;
        float dt = uClock[i].x, age = dt / uClock[i].y;
        float a = id * 2.39996, y = 1.65 * seed.x - .66;
        vec3 ray = vec3(cos(a),0.,sin(a)) * sqrt(1. - y*y) + vec3(0., y, 0.);
        vec3 kick = ray * r * (1.36 + 2.4 * seed.y * seed.y);
        vec3 start = uCentre[i].xyz + ray * (.21*r);
        vec3 tip = arc(start, kick, age, dt);
        float prev = max(0.,age - .016 - .041 * seed.z);
        vec3 tail = arc(start, kick, prev, prev * uClock[i].y);
        vec3 eye = (viewMatrix * vec4(mix(tail,tip,position.y),1.)).xyz;
        vec2 delta = (mat3(viewMatrix) * (tip-tail)).xy;
        vec2 side = vec2(-delta.y,delta.x) / max(.0001, length(delta));
        eye.xy += side * position.x * (.021 + .012*r) * (.44 + .79*seed.w);
        heat = (1.-smoothstep(.15,.43+.54*seed.z,age)) * (.42+.58*seed.y) * step(.04, tip.y);
        local = position.xy;
        gl_Position = projectionMatrix * vec4(eye,1.);
      }`,
    fragmentShader: `
      varying vec2 local;
      varying float heat;
      void main(){
        float core = (1.-abs(local.x)) * local.y;
        vec3 glow = mix(vec3(2.1,.084,.003),vec3(7.,2.15,.22),core*heat);
        gl_FragColor = vec4(glow, heat*core);
      }`,
  });
  material.forceSinglePass = true;
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = mesh.visible = false;
  mesh.renderOrder = 16;
  scene.add(mesh);
  return {
    clear() { mesh.visible = false; },
    add(i: number, p: THREE.Vector3, radius: number, age: number, duration: number) {
      centres[i].set(p.x, p.y, p.z, radius);
      clocks[i].set(age, duration);
      geometry.instanceCount = (i + 1) * material.defines.SHARDS;
      mesh.visible = true;
    },
  };
}

/** A small fixed pool, reset per frame. Keep the shader light count stable across every cut. */
export class Cues {
  private debris: ReturnType<typeof fragments>;
  private shells: THREE.InstancedMesh;
  private round = new THREE.Object3D();
  private lights: THREE.PointLight[] = [];
  private blasts: FireBurst[] = [];
  private streaks: THREE.Mesh<THREE.CylinderGeometry, THREE.MeshBasicMaterial>[] = [];
  private flashCount = 0;
  private blastCount = 0;
  private streakCount = 0;

  constructor(scene: THREE.Scene) {
    this.debris = fragments(scene);
    // A compact hot solid with a soft amber fringe. All six can be in
    // the air at the freeze, seen from either end as the camera passes.
    this.shells = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 16, 10), new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: `
        varying float facing;
        void main(){
          mat4 mv = modelViewMatrix * instanceMatrix;
          vec3 localEye = (-mv[3].xyz * mat3(mv)) / vec3(dot(mv[0].xyz,mv[0].xyz),
            dot(mv[1].xyz,mv[1].xyz),dot(mv[2].xyz,mv[2].xyz));
          facing = dot(normalize(localEye-position),normal);
          gl_Position = projectionMatrix * mv * vec4(position,1.);
        }`,
      fragmentShader: `
        varying float facing;
        void main(){
          float g=max(0.,facing);
          float core=smoothstep(.854,.976,g);
          gl_FragColor=vec4(vec3(2.6,.46,.026)+vec3(3.2,2.7,1.3)*core,g*g*g*g);
        }`,
    }), 18);
    this.shells.name = 'tank-shells';
    this.shells.frustumCulled = false;
    this.shells.count = 0;
    scene.add(this.shells);
    for (let i = 0; i < 5; i++) {
      const light = new THREE.PointLight(0xff7831, 0, 40);
      this.lights.push(light);
      scene.add(light);
    }
    for (let i = 0; i < MAX_BURSTS; i++) {
      const burst = new FireBurst(7.43 * i, 1, 'amber');
      this.blasts.push(burst);
      scene.add(burst.group);
    }
    const beam = new THREE.CylinderGeometry(1, 1, 1, 6);
    for (let i = 0; i < 48; i++) {
      const part = new THREE.Mesh(beam, new THREE.MeshBasicMaterial({
        transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
      }));
      this.streaks.push(part);
      scene.add(part);
    }
  }

  reset() {
    this.blastCount = this.flashCount = this.streakCount = 0;
    this.shells.count = 0;
    this.debris.clear();
    this.lights.forEach(l => l.intensity = 0);
    this.blasts.forEach(b => b.group.visible = false);
    this.streaks.forEach(b => b.visible = false);
  }

  light(p: THREE.Vector3, color: number, strength: number, reach = 40) {
    const l = this.lights[this.flashCount++];
    if (!l) return;
    l.position.copy(p);
    l.color.setHex(color);
    l.intensity = strength;
    l.distance = reach;
    return l;
  }

  blast(p: THREE.Vector3, age: number, radius: number, duration = 1.14) {
    if (age < 0 || age > duration) return;
    const b = this.blasts[this.blastCount];
    if (!b) return;
    this.debris.add(this.blastCount++, p, radius, age, duration);
    b.group.visible = true;
    b.group.position.copy(p);
    b.set(radius * .58, Math.pow(age / duration, .72), p.y);
    if (age < .64) this.light(p, 0xff5012, 190 * radius * radius * (.64 - age) ** 2, 6 * radius);
  }

  line(from: THREE.Vector3, to: THREE.Vector3, radius: number, color: number, strength = 1) {
    const part = this.streaks[this.streakCount++];
    if (!part || from.distanceToSquared(to) < .001) return;
    part.visible = true;
    part.position.lerpVectors(from, to, .5);
    part.quaternion.setFromUnitVectors(v(0, 1), v().subVectors(to, from).normalize());
    part.scale.set(radius, from.distanceTo(to), radius);
    part.material.color.setHex(color).multiplyScalar(strength);
  }

  shell(from: THREE.Vector3, to: THREE.Vector3, age: number) {
    if (age < 0 || age >= HIT_DELAY) return;
    const round = this.round;
    round.position.lerpVectors(from, to, age / HIT_DELAY);
    round.lookAt(to);
    const size = .39 + .0021 * Math.min(175, from.distanceTo(to));
    round.scale.set(size, size, size * 2.55);
    round.updateMatrix();
    this.shells.setMatrixAt(this.shells.count++, round.matrix);
    this.shells.instanceMatrix.needsUpdate = true;
  }

  bolt(from: THREE.Vector3, to: THREE.Vector3, age: number) {
    if (age < 0 || age > .31) return;
    const head = v().lerpVectors(from, to, Math.min(1, age / HIT_DELAY));
    const tail = v().lerpVectors(from, to, Math.max(0, (age - .1) / HIT_DELAY));
    const size = .05 + .0013 * Math.min(105, from.distanceTo(to));
    this.line(head, tail, size, 0xff392d, 7.1);
    this.line(head, tail, size * 2.45, 0xff0311, 1.65);
    this.line(head, tail, size * 5.2, 0xff0012, .22);
  }

  dispose() { this.blasts.forEach(b => b.dispose()); }
}
