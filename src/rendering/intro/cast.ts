import * as THREE from 'three';
import { cars } from '../../config/vehicle.config.ts';
import { offsetPosition } from '../../game/VehicleController.ts';
import { eastNorth } from '../../game/meters.ts';
import { DINO_PAINT, MILITARY_PAINT } from '../../game/mech/MechSpec.ts';
import { buildBattleTank, loadBattleTankParts } from '../mech/battleTankModel.ts';
import { buildDinoMech, buildMech, type MechModel } from '../mech/mechModel.ts';
import { MechRig } from '../mech/MechRig.ts';
import { WalkerSurface } from '../mech/walkerSurface.ts';
import { buildTank } from '../mech/tankModel.ts';
import { loadTankParts, loadWalkerParts } from '../mech/walkerParts.ts';
import { applyBeaconPower, loadCar, loadFarCar } from '../vehicleLayer/carModel.ts';
import { buildDragon } from '../vehicleLayer/dragonModel.ts';
import { buildLizard } from '../vehicleLayer/lizardModel.ts';
import { buildSpider, SpiderRig, type SpiderModel } from '../vehicleLayer/spiderModel.ts';
import { buildWorm, WormRig } from '../vehicleLayer/wormModel.ts';
import { buildFighter, setFighterGear, updateFighterJets, updateFighterRockets } from '../vehicleLayer/fighterModel.ts';
import { groupAt, v } from './geometry.ts';
import { grime, type GrimeLook } from './grime.ts';
import { impactScars } from './impactScars.ts';

function contactShadow(car: THREE.Group, length: number) {
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry((car.userData.width || 2) * 1.49, length * 1.25),
    new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      vertexShader: `varying vec2 p;
        void main(){p=uv*2.-1.;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
      fragmentShader: `varying vec2 p;
        void main(){
          float edge=length(max(abs(p)-vec2(.34,.48),vec2(0.)));
          gl_FragColor=vec4(.003,.004,.013,.78*(1.-smoothstep(.07,.53,edge)));
        }`,
    }));
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = .016;
  car.add(shadow);
}

// The film set has its own low sun. Put its reflection on the alloy and glass
// without a second camera or changing the finish used by the playable vehicle.
function sunset(body: THREE.Group) {
  const light = { value: 0 };
  const fire = { value: false };
  const seen = new Set<THREE.Material>();
  body.traverse(part => {
    if (!(part instanceof THREE.Mesh)) return;
    for (const mat of Array.isArray(part.material) ? part.material : [part.material]) {
      if (!(mat instanceof THREE.MeshPhongMaterial) || seen.has(mat)) continue;
      seen.add(mat);
      if (mat.shininess < 75) continue;
      const before = mat.onBeforeCompile, key = mat.customProgramCacheKey();
      mat.customProgramCacheKey = () => key + '|sunset';
      mat.onBeforeCompile = function (shader, renderer) {
        before.call(this, shader, renderer);
        shader.uniforms.uDusk = light;
        shader.uniforms.uJetFire = fire;
        shader.fragmentShader = 'uniform float uDusk; uniform bool uJetFire;\n' + shader.fragmentShader.replace('#include <opaque_fragment>', `
          vec3 ray = inverseTransformDirection(reflect(-normalize(vViewPosition),normal), viewMatrix);
          float rim = pow(1.-clamp(dot(normal,normalize(vViewPosition)),0.,1.),3.);
          float horizon = exp(-19.*abs(ray.y-.12));
          float sun = max(0.,dot(ray, normalize(vec3(.21,.114,-1.))));
          vec3 duskMetal = mix(vec3(.021,.068,.3),vec3(.27,.56,.92),smoothstep(-.4,.42,ray.y));
          duskMetal += vec3(1.8,.56,.12)*horizon + vec3(3.1,1.42,.51)*pow(sun,90.);
          duskMetal += vec3(18.,12.,6.)*pow(sun,650.);
          outgoingLight += uDusk*(.072+.34*rim)*duskMetal;
          if (uJetFire) {
            vec3 worldN = inverseTransformDirection(normal,viewMatrix);
            vec3 pos = cameraPosition - vViewPosition*mat3(viewMatrix);
            // Reflect the canyon below the horizon. Break up the strip by
            // city block so its highlights travel along the airframe.
            float streetZ = pos.z + ray.z*pos.y/max(.22,-ray.y);
            float block = .54+.26*sin(streetZ*.047)+.17*sin(streetZ*.114+ray.x*4.);
            float lower = smoothstep(.06,.45,-ray.y);
            float line = exp(-14.*abs(ray.y+.29+.065*sin(streetZ*.086)));
            float under = max(0.,-worldN.y);
            float bounce = (.17*under+.09*lower+.62*line)*block;
            float shine = (.05+.43*rim)*lower*block;
            outgoingLight *= 1.-vec3(.04,.31,.52)*min(1.,bounce+shine);
            outgoingLight += vec3(1.07,.116,.009)*bounce + vec3(1.5,.31,.033)*shine;
          }
          #include <opaque_fragment>`);
      };
    }
  });
  return { light, fire };
}

export async function loadCast(withTraffic = true) {
  const car = (id: string) => loadCar(cars.find(c => c.id === id)!);
  // loadFarCar gives each variant its own paint uniforms and shares the geometry.
  const commuters = [
    ['10'], ['24', '#c4ae88'], ['17', '#7d2721'], ['04', '#e7dcbe'], ['15', '#dc291b'],
    ['17', '#294a66'], ['04', '#166065'], ['24', '#46675a'], ['17', '#c4c6bf'], ['04', '#a9431a'],
    ['14', '#91352c'], ['09'],
  ];
  const [engine, police, patrol, traffic] = await Promise.all([
    car('18'), car('09'), car('21'),
    Promise.all((withTraffic ? commuters : []).map(async ([id, paint]) => {
      const spec = cars.find(c => c.id === id)!;
      const car = await loadFarCar(spec).catch(() => null);
      if (paint) car?.traverse(part => {
        if (!(part instanceof THREE.Mesh)) return;
        for (const mat of Array.isArray(part.material) ? part.material : [part.material]) {
          mat.userData.bodyColor = new THREE.Color(paint);
        }
      });
      if (car) contactShadow(car, spec.length);
      return car;
    })),
    loadWalkerParts(), loadTankParts(), loadBattleTankParts(),
  ]);
  contactShadow(engine, 5.5);
  contactShadow(police, 4.9);
  contactShadow(patrol, 4.3);
  return { engine, police, patrol, traffic };
}

const flat = () => 0;
const up = v(0, 1);
const contact = (position: [number, number]) => ({ position, altitude: 0, normal: up });
const place = (p: THREE.Vector3, scale: number) => offsetPosition([0, 0], -p.x / scale, p.z / scale);

/** Place a rig on the stage without changing its own metre scale, local joints or IK. */
export function cast(scene: THREE.Scene, vehicles: Awaited<ReturnType<typeof loadCast>>) {
  const actors: THREE.Group[] = [];
  const surfaces: WalkerSurface[] = [];
  function mount(model: THREE.Group) {
    const node = groupAt(scene);
    node.add(model);
    actors.push(node);
    return (at: THREE.Vector3, yaw = 0, scale = 1) => {
      node.visible = true;
      node.position.copy(at);
      node.rotation.set(0, yaw, 0, 'YXZ');
      node.scale.setScalar(scale);
      return node;
    };
  }
  function biped(model: MechModel) {
    let rig = new MechRig(model);
    const last = v();
    // The amber monsters keep their red eyes. The visitors retain the blue of the portal.
    if (!model.dino && !model.cannon) model.root.traverse(part => {
      if (!(part instanceof THREE.Mesh) || !Array.isArray(part.material)) return;
      const visor = part.material[2];
      if (visor instanceof THREE.MeshBasicMaterial) {
        visor.map = null;
        visor.color.setRGB(.14, 2.1, 3.6);
      }
    });
    const show = mount(model.root);
    const surface = WalkerSurface.create(model.root);
    if (surface) {
      surface.castShadow = surface.receiveShadow = true;
      model.root.parent!.add(surface);
      surfaces.push(surface);
    }
    return {
      model, get rig() { return rig; },
      pose(dt: number, at: THREE.Vector3, yaw: number, size = 1, pace = 0, aim?: THREE.Vector3, shotAge = -1) {
        // A new mark across the cut must not inherit the previous set's heading or footsteps.
        if (at.distanceToSquared(last) > 400) rig = new MechRig(model);
        last.copy(at);
        const node = show(at, yaw, size);
        // The runway and the waterfront share actors. Clear the damaged
        // pose before the rig takes over, including on a replay or a seek.
        if (model.cannon) {
          model.cabin.position.set(0, 0, 0);
          model.cabin.rotation.x = model.cabin.rotation.z = 0;
        }
        // Cross the cue once even when the first rendered frame is late.
        if (model.cannon && shotAge >= 0 && shotAge < dt) rig.kick(0);
        rig.update(dt, place(at, size), -yaw, 0, pace / size, flat, aim ? {
          position: place(aim, size), altitude: aim.y / size,
        } : null);
        for (const beam of model.beams) beam.visible = false;
        return node;
      },
      muzzle(i = 0) { return model.mgMuzzles[i % model.mgMuzzles.length].getWorldPosition(v()); },
    };
  }
  function beast(model: SpiderModel) {
    const rig = new SpiderRig(model);
    const show = mount(model.root);
    return {
      rig,
      pose(dt: number, at: THREE.Vector3, yaw: number, size = 1, target?: THREE.Vector3,
        floor?: (x: number, z: number) => number, pitch = 0) {
        const node = show(at, yaw, size);
        const feet = floor ? (position: [number, number]) => {
          const { east, north } = eastNorth([0, 0], position);
          return { position, altitude: floor(-east * size, north * size) / size, normal: up };
        } : contact;
        rig.update(dt, place(at, size), -yaw, at.y / size, pitch, feet, target ? {
          position: place(target, size), altitude: target.y / size,
        } : null);
        return node;
      },
    };
  }
  const dragon = buildDragon();
  dragon.root.traverse(part => {
    if (!(part instanceof THREE.Mesh) || !(part.material instanceof THREE.MeshBasicMaterial)) return;
    const c = part.material.color;
    if (c.r > 3 && c.g > .7) c.setRGB(1.7, .12, .016);
  });
  const worm = new WormRig(buildWorm());
  worm.ghost = false;
  const showWorm = mount(worm.model.root);
  const planes = [0x93a0ae, 0x7d8d9f, 0x8597ae].map(c => {
    const body = buildFighter('#' + c.toString(16), '#d9ac51');
    const glow = sunset(body);
    // Only the downed jet: dust from the impact and soot round its fire.
    const dirt = grime(body, { dust: 0, splash: 1.7, scale: .9 });
    const gear = body.getObjectByName('fighter-gear')!;
    const show = mount(body);
    return (at: THREE.Vector3, yaw: number, bank = 0, pitch = 0, grounded = false, waves = 0, overFires = false,
      crashed = false) => {
      const node = show(at, yaw);
      node.rotateX(pitch);
      node.rotateZ(bank);
      setFighterGear(gear, grounded ? 1 : 0);
      updateFighterJets(body, grounded ? 0 : .72);
      glow.light.value = grounded ? 0 : 1;
      glow.fire.value = overFires;
      dirt.dust = crashed ? 1.6 : 0;
      dirt.soot(v(0, .99, -1.71), crashed ? 2.9 : 0);
      updateFighterRockets(body, waves, -1);
      return node;
    };
  });
  applyBeaconPower(vehicles.engine, true);
  // Two body styles. The light bars have their own clock, independent of
  // the id assigned to a mesh by the game renderer.
  const { police, patrol } = vehicles;
  const patrols = Array.from({ length: 10 }, (_, i) => {
    const body = i % 2 ? patrol : police;
    const car = i < 2 ? body : body.clone();
    applyBeaconPower(car, false);
    const roof = car.children.find(part => part.userData.halo);
    return { show: mount(car), roof: (roof?.position.y ?? 1.24) + .17 };
  });
  const dino = biped(buildDinoMech(DINO_PAINT));
  // The fight's dust on everyone who fights in the city. The visitors from the
  // portal and the dragon arrive clean.
  const dusty = <T extends { root: THREE.Group }>(model: T, look: GrimeLook) => (grime(model.root, look), model);
  // The T-rex's legs carry it up to the knee.
  dusty(dino.model, { dust: .72, splash: 3.2, scale: .7 });
  dusty(worm.model, { dust: .4, splash: 2.5, scale: .8 });
  return {
    reset() { actors.forEach(a => a.visible = false); },
    dispose() { surfaces.forEach(s => s.release()); },
    dragon, dragonRig: beast(dragon), planes,
    dino, scars: impactScars(dino.model.root),
    lizard: beast(dusty(buildLizard(), { dust: .5, splash: .9, scale: 1.6 })),
    spiders: Array.from({ length: 3 }, () => beast(dusty(buildSpider('#505967'), { dust: .45, splash: 1.3, scale: 1.2 }))),
    walkers: Array.from({ length: 6 }, () => biped(buildMech())),
    tanks: Array.from({ length: 6 }, () => biped(dusty(buildBattleTank(MILITARY_PAINT), { dust: .5, splash: 1.1, scale: .9 }))),
    heavy: Array.from({ length: 2 }, () => biped(dusty(buildTank(MILITARY_PAINT), { dust: .45, splash: 1.1, scale: .9 }))),
    fireTruck: mount(vehicles.engine), backupTruck: mount(vehicles.engine.clone()), patrols,
    worm(dt: number, at: THREE.Vector3, yaw: number, size: number, rear: number) {
      showWorm(at, yaw, size);
      worm.update(dt, place(at, size), -yaw, 0, { rear, open: .9 });
      const p = worm.mouth(-yaw).at;
      return at.clone().addScaledVector(v(-p.e, p.u, p.n), size);
    },
  };
}

export type Cast = ReturnType<typeof cast>;
