import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { MapLayer, ThreeMap } from '@/world3d/map/ThreeMap';
import type { Station } from '@/game/poi';
import { mercatorPerMeter, mercatorX01, mercatorY01 } from '@/world3d/map/camera';
import { SHADOW_LAYER } from '@/world3d/map/sunShadow';
import { simpleLit, standaloneUniforms, type SimpleLitUniforms } from '@/world3d/map/simpleLit';

// One instance per colour and forecourt, including both pump islands.
// Local -Z follows traffic. Leave the centre lane clear along its full length.
type Part = { geometry: THREE.BufferGeometry; color: string };
function forecourt() {
  const groups = new Map<string, THREE.BufferGeometry[]>();
  const cream='#fff4d9', green='#147761', sun='#ffbd35', dark='#253b46', steel='#9eadac';
  const box=(c:string,x:number,y:number,z:number,w:number,h:number,d:number)=>{
    if (!groups.has(c)) groups.set(c,[]);
    groups.get(c)!.push(new THREE.BoxGeometry(w,h,d).translate(x,y,z));
  };
  box(cream,0,4.93,0,11.4,.62,8.6);
  box(green,0,5.08,0,11.5,.4,8.7);
  box(sun,0,4.8,0,11.52,.11,8.72);
  for(const s of [-1,1]) {
    const x=3.7*s;
    box(steel,x,-.18,0,1.55,.7,6.6);
    box(green,x,.21,0,1.48,.13,6.5);
    for(const z of [-2.4,2.4]) {
      box(cream,x,2.43,z,.44,4.42,.44);
      box(green,x,.73,z,.54,1.1,.54);
      box(sun,x,1.29,z,.56,.14,.56);
      box(cream,x,4.49,z,1.54,.3,.56);
    }
    for (const z of [-1.05,1.05]) {
      box(green,x,1.14,z,.79,1.76,.78);
      box(cream,x,1.61,z,.88,.84,.83);
      box(dark,x,1.71,z,.91,.39,.85);
      box(sun,x,1.42,z,.92,.11,.86);
      box(dark,x,.97,z+.53,.18,1.27,.13);
      box(dark,x,1.55,z+.44,.18,.13,.26);
    }
  }
  // Pole mounted on the island, not across the pavement.
  box(dark,3.7,6.12,0,.33,1.86,.34);
  box(cream,3.7,7.36,0,2.48,2.05,.44);
  box(green,3.7,7.36,0,2.24,1.84,.48);
  box(sun,3.7,7.36,0,.85,1.17,.54);
  box(dark,3.7,7.55,0,.55,.37,.58);
  box(sun,3.7,6.81,0,1.25,.16,.55);
  const parts: Part[]=[];
  for(const [color,boxes] of groups) {
    parts.push({color,geometry:mergeGeometries(boxes)});
    for(const b of boxes) b.dispose();
  }
  return parts;
}

const MAX = 128;

export function fuelStationsLayer(map0: () => ThreeMap | null = () => null): MapLayer & {
  setStations: (stations: Station[], terrain: boolean) => void;
  /** The same a station at a time (during the drive): what is drawn changes at the end. */
  setStationsSteps: (stations: Station[], terrain: boolean) => Generator<void>;
  scene: THREE.Scene;
  placement: THREE.Matrix4;
  fuse: (world?: SimpleLitUniforms) => void;
} {
  let map: ThreeMap | null = null;
  let renderer: THREE.WebGLRenderer | null = null;
  const scene = new THREE.Scene();
  const camera = new THREE.Camera();
  let fused = false;
  let uniforms = standaloneUniforms();
  const PARTS = forecourt();
  const meshes = PARTS.map((part) => {
    const mesh = new THREE.InstancedMesh(part.geometry, simpleLit(part.color, uniforms, { side: THREE.DoubleSide }), MAX);
    mesh.count = 0;
    mesh.frustumCulled = false;
    // a canopy stands in the sun as the houses do
    mesh.layers.enable(SHADOW_LAYER);
    scene.add(mesh);
    return mesh;
  });
  let originAt: [number, number] | null = null;
  let stations: Station[] = [];
  let useTerrain = false;
  const place = new THREE.Matrix4();
  const object = new THREE.Object3D();

  function* rebuild(stations: Station[], useTerrain: boolean): Generator<void> {
    if (!stations.length) { for (const m of meshes) m.count = 0; return; }
    const origin = stations[0].position;
    const matrices: THREE.Matrix4[] = [];
    const perMeter = mercatorPerMeter(origin[1]);
    const placed: [number,number][]=[];
    for(const station of [...stations].sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0)) {
      if(matrices.length===MAX) break;
      yield;
      const s=station.position, angle=station.roadHeading ?? 0;
      const cos=Math.cos(angle), sin=Math.sin(angle), step=1/111195;
      const lon=step/Math.cos(s[1]*Math.PI/180);
      const point=(x:number,z:number):[number,number]=>[s[0]+(x*cos-z*sin)*lon,s[1]-(x*sin+z*cos)*step];
      // The service trigger stays on the road. Prefer the actual POI side
      // for the canopy, and only straddle a service driveway.
      const original=station.forecourt ?? s;
      const side=(original[0]-s[0])/lon*cos+(original[1]-s[1])/step*sin;
      const offsets=station.serviceRoad ? [0,10,-10] : [11,-11,15,-15];
      offsets.sort((a,b)=>Math.abs(a-side)-Math.abs(b-side));
      const offset=offsets.find(dx=>{
        const centre=point(dx,0);
        if(placed.some(p=>Math.hypot((p[0]-centre[0])/lon,(p[1]-centre[1])/step)<14.5)) return false;
        if((dx!==0 && map?.pavedAt(centre)) || map?.wetAt(centre)) return false;
        const y=map?.groundAt(centre,null) ?? 0;
        for(const x of [dx,dx-5.8,dx+5.8,dx-3.7,dx+3.7]) for(const z of [-4.4,0,4.4]) {
          const p=point(x,z);
          if(Math.abs(x-dx)>3 && Math.abs(x-dx)<4 && map?.pavedAt(p)) return false;
          if(map?.houseAt(p,0) || map?.wetAt(p) || (useTerrain && Math.abs((map?.groundAt(p,null)??y)-y)>.46)) return false;
        }
        return true;
      });
      if(offset===undefined) continue;
      const centre=point(offset,0);
      placed.push(centre);
      const ground=useTerrain ? map?.groundAt(centre,null) ?? 0 : 0;
      object.position.set((mercatorX01(centre[0])-mercatorX01(origin[0]))/perMeter, ground,
        (mercatorY01(centre[1])-mercatorY01(origin[1]))/perMeter);
      object.rotation.set(0,-angle,0);
      object.updateMatrix();
      matrices.push(object.matrix.clone());
    }
    originAt = origin;
    // scene: x east, y up, z south, meters around `origin` → mercator 0..1
    place.set(
      perMeter, 0, 0, mercatorX01(origin[0]),
      0, 0, perMeter, mercatorY01(origin[1]),
      0, perMeter, 0, 0,
      0, 0, 0, 1,
    );
    for(const mesh of meshes) {
      matrices.forEach((matrix, i) => mesh.setMatrixAt(i, matrix));
      mesh.count=matrices.length;
      mesh.instanceMatrix.needsUpdate=true;
    }
  }

  return {
    id: 'fuel-stations',
    type: 'custom',
    scene,
    placement: place,
    fuse(world) {
      fused = true;
      if (world) {
        uniforms = world;
        meshes.forEach((mesh, p) => {
          (mesh.material as THREE.Material).dispose();
          mesh.material = simpleLit(PARTS[p].color, uniforms, { side: THREE.DoubleSide });
        });
      }
    },
    setStations(next, terrain) {
      for (const steps = this.setStationsSteps(next, terrain); !steps.next().done;);
    },
    *setStationsSteps(next, terrain) {
      const same = next.length === stations.length && next.every((s, i) => s.id === stations[i].id) && terrain === useTerrain;
      if (same) return;
      const shown = next.slice(0, MAX);
      yield* rebuild(shown, terrain);
      stations = shown;
      useTerrain = terrain;
      map?.shadowTouched();
      map?.triggerRepaint();
    },
    onAdd(nextMap, gl) {
      map = nextMap ?? map0();
      if (fused) return;
      renderer = new THREE.WebGLRenderer({ canvas: nextMap.getCanvas(), context: gl as WebGL2RenderingContext, antialias: true });
      renderer.autoClear = false;
      renderer.outputColorSpace = THREE.SRGBColorSpace;
    },
    render(_gl, args) {
      if (fused || !renderer || !originAt || !meshes[0].count) return;
      const main = (args as { defaultProjectionData: { mainMatrix: ArrayLike<number> } }).defaultProjectionData.mainMatrix;
      camera.projectionMatrix.fromArray(Array.from(main)).multiply(place);
      renderer.resetState();
      renderer.render(scene, camera);
      renderer.resetState();
    },
    onRemove() {
      for (const mesh of meshes) { mesh.geometry.dispose(); (mesh.material as THREE.Material).dispose(); }
      renderer?.dispose();
    },
  };
}
