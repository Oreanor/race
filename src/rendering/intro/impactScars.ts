import * as THREE from 'three';
import { DecalGeometry } from 'three/examples/jsm/geometries/DecalGeometry.js';
import { v } from './geometry.ts';
import { impactSmoke } from './effects.ts';

/** Project only at contact. Store the clipped patch in the struck plate's
 * frame so it follows the stride, the turning neck and finally the fall. */
/** How much wider than the hole's own patch the char round it reaches. */
const HALO = 2.1;

export function impactScars(root: THREE.Group) {
  const armour: THREE.Mesh[] = [];
  root.traverse(part => {
    if (part instanceof THREE.Mesh && part.material instanceof THREE.MeshPhongMaterial &&
      !part.material.transparent) armour.push(part);
  });
  const ray = new THREE.Raycaster();
  const clock = { value: 0 };
  let chapter = 0;
  const marks = new Map<string, {
    mark: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>, origin: THREE.Vector3,
    smoke?: ReturnType<typeof impactSmoke>, start: number,
  }>();

  function update(t: number, scene = 0) {
    // The pre-roll compiles shots out of order. Never carry damage
    // backwards into the park, or from the preview into the actual film.
    if (t < clock.value) {
      for (const { mark, smoke } of marks.values()) {
        smoke?.(-1);
        mark.removeFromParent();
        mark.geometry.dispose();
        mark.material.dispose();
      }
      marks.clear();
    }
    for (const scar of marks.values()) {
      const struck = scar.mark.material.uniforms.struck;
      // The next scene happens much later. Keep the hole, lose all heat.
      if (chapter !== scene) struck.value = -100;
      if (scar.smoke && !scar.smoke(t - scar.start, t - struck.value)) scar.smoke = undefined;
    }
    chapter = scene;
    clock.value = t;
  }

  function hit(id: string, age: number, from: THREE.Vector3, to: THREE.Vector3, span: number, ignites = false) {
    if (age < 0 || age > .22) return;
    const start = clock.value - age;
    const existing = marks.get(id);
    if (existing) {
      // Reheat a repeat hit once, without stacking decals or restarting the column.
      const struck = existing.mark.material.uniforms.struck;
      if (start - struck.value < .22) return;
      struck.value = start;
      if (!existing.smoke) {
        existing.start = start;
        existing.smoke = impactSmoke(existing.mark, existing.origin, span, ignites);
      }
      existing.smoke(clock.value - existing.start, age);
      return;
    }
    root.updateWorldMatrix(true, true);
    ray.set(from, to.clone().sub(from).normalize());
    const contact = ray.intersectObjects(armour, false)[0];
    if (!contact?.face) return;
    const plate = contact.object as THREE.Mesh;
    const normal = contact.face.normal.clone().transformDirection(plate.matrixWorld);
    const aim = new THREE.Quaternion().setFromUnitVectors(v(0, 0, 1), normal);
    const decal = new DecalGeometry(plate, contact.point, new THREE.Euler().setFromQuaternion(aim),
      v(span * HALO, span * .91 * HALO, span * .7));
    decal.applyMatrix4(plate.matrixWorld.clone().invert());
    const mark = new THREE.Mesh(decal, new THREE.ShaderMaterial({
      uniforms: { now: clock, struck: { value: start }, seed: { value: marks.size * 3.73 } },
      transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2,
      vertexShader: `varying vec2 q;
        void main(){q=uv*2.-1.;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
      fragmentShader: `
        varying vec2 q;
        uniform float now, struck, seed;
        void main(){
          // The hole keeps its size. The wider patch only carries the light char round it.
          vec2 p=q*${HALO.toFixed(2)};
          float a=atan(p.y,p.x)+seed;
          float filaments=sin(17.*a+sin(7.*a))*.53+.47*sin(31.*a);
          float r=length(p)*(1.+.11*cos(a*5.)+.13*filaments);
          float soot=1.-smoothstep(.48,.97,r);
          float torn=1.-smoothstep(.015,.102,abs(r-.345));
          float age=max(0.,now-struck);
          float glow=1.42*exp(-2.1*age);
          float split=smoothstep(.72,.99,filaments)*(1.-smoothstep(.38,.75,r))*smoothstep(.2,.3,r);
          vec3 metal=vec3(.029,.024,.038)*smoothstep(.25,.55,r);
          vec3 heat=vec3(3.35,.49,.038)*(torn*(.69+.38*cos(a*3.))+split)*glow;
          // Small molten beads sit inside the cavity and cool at different rates.
          for(int i=0;i<3;i++){
            float k=float(i);
            float angle=seed+2.35*k;
            float hot=1.-smoothstep(.24+.16*k,1.12+.37*k,age);
            vec2 bead=vec2(cos(angle),sin(angle))*(.165+.046*sin(seed*4.+k));
            bead.y-=.055*(1.-hot);
            float d=length((p-bead)*vec2(1.,.78));
            float core=1.-smoothstep(.012,.036+.04*hot,d);
            heat+=hot*(vec3(3.9,.78,.045)*core+vec3(.82,.049,.004)*exp(-d*14.));
          }
          float inner=soot*(1.-smoothstep(.85,1.,length(p)));
          // Blistered paint, then soot thinning out in tongues.
          float reach=length(p)*(1.+.17*sin(5.*a+1.7*seed)+.1*sin(13.*a-seed)+.06*filaments);
          float scorch=.62*(1.-smoothstep(.6,${HALO.toFixed(2)},reach))*(1.-smoothstep(.8,1.,length(q)));
          vec3 burnt=mix(vec3(.02,.016,.013),vec3(.12,.065,.032),smoothstep(.7,1.7,reach));
          float alpha=inner+scorch*(1.-inner);
          gl_FragColor=vec4(((metal+heat)*inner+burnt*scorch*(1.-inner))/max(alpha,1e-4),alpha);
        }`,
    }));
    mark.name = 'rex-impact';
    plate.add(mark);
    const origin = plate.worldToLocal(contact.point.clone().addScaledVector(normal, span * .06));
    const smoke = impactSmoke(mark, origin, span, ignites);
    smoke(age);
    marks.set(id, { mark, origin, smoke, start });
  }
  return { update, hit };
}
