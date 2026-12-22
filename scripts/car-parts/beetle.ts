import * as THREE from 'three';
import { tinted, type Parts } from './parts.ts';

export function beetleParts(_box: THREE.Box3, middle: boolean): Parts {
  const matte: THREE.BufferGeometry[] = [], bright: THREE.BufferGeometry[] = [];
  const silver = '#ced4dc', seal = '#17171b';
  const segments = middle ? 12 : 24;
  function add(g: THREE.BufferGeometry, color: string, x: number, y: number, z: number) {
    (color === silver ? bright : matte).push(tinted(g.translate(x,y,z),color));
  }
  for (const sign of [-1,1]) {
    const z = 144*sign;
    // One continuous domed lens, split into amber, stop and reverse sections.
    const pod = (rx:number,ry:number,rz:number,x:number,color:string) =>
      add(new THREE.SphereGeometry(1,segments,10).scale(rx,ry,rz).rotateZ(0.35),color,x,159,z);
    pod(23,29,19,887,seal);
    pod(21,27,17,891,silver);
    pod(17,24,15,896,seal);
    for(const [a,b,color] of [[0,0.35,'#ff8500'],[0.35,0.66,'#cc0012'],[0.66,1,'#ffebc1']] as const) {
      add(new THREE.SphereGeometry(1,segments,5,0,Math.PI*2,a*Math.PI,(b-a)*Math.PI)
        .scale(15,22,14).rotateZ(0.30),color,900,161,z);
    }
    function tube(path: number[][], radius: number, color: string) {
      const curve = new THREE.CatmullRomCurve3(path.map(([x,y,w])=>new THREE.Vector3(x,y,w*sign)));
      add(new THREE.TubeGeometry(curve,6,radius,8),color,0,0,0);
    }
    tube([[918,60,46],[903,64,46],[889,81,46],[866,90,46]],6,seal);
    tube([[361,262,177],[361,254,173],[364,243,156]],2.3,silver);
    const turn = (profile: number[][], color: string) =>
      add(new THREE.LatheGeometry(profile.map(([r,d])=>new THREE.Vector2(r,d)),segments)
        .rotateZ(-Math.PI/2),color,992,60,46*sign);
    turn([[7,-76],[7,-1],[6,0],[5,0],[5,-3]],silver);
    turn([[5,-2],[5,-9],[0,-9]],seal);
    const lamp = (profile: number[][], color: string) =>
      add(new THREE.LatheGeometry(profile.map(([r,d])=>new THREE.Vector2(r,d)),segments)
        .rotateZ(Math.PI/2),color,67,156,135*sign);
    lamp([[33,-27],[33,0],[31,3],[27,3],[26,1]],silver);
    lamp([[27,2],[26,3],[0,3]],seal);
    lamp([[25,3],[22,6],[12,8],[0,9]],'#fff4cf');
  }
  function plate(w: number,h: number,x: number,y: number,color: string) {
    add(new THREE.BoxGeometry(6,h,w).rotateZ(0.52),color,x,y,0);
  }
  plate(84,39,942,171,silver);
  plate(80,35,943,171.6,'#161928');
  if (!middle) {
    // CR 15
    ['111100100100111','110101110101101','010110010010111','111100111001111'].forEach((bits,i) => {
      for (let k=0;k<bits.length;k++) if (bits[k]==='1') {
        const h=(2-Math.floor(k/3))*4;
        add(new THREE.BoxGeometry(1.5,4,3.6).rotateZ(0.52),'#f8eaca',
          946-0.497*h,173.3+0.868*h,24-16*i-(k%3-1)*3.6);
      }
    });
  }
  add(new THREE.SphereGeometry(1,segments,8).scale(14,8,45).rotateZ(0.4),silver,925,196,0);
  add(new THREE.BoxGeometry(5,3,47),'#fff4cf',935,192,0);
  add(new THREE.SphereGeometry(5,12,8),silver,952,135,0);
  return { matte, bright };
}

// The bumpers are separate islands in the scan. Offset a chrome skin along
// averaged normals so the original shell still defines the wheel/paint frame.
type Shell = {
  position: number[]; normal: number[]; index: number[];
  pieces(): { low: number[]; high: number[]; triangles: Set<number> }[];
};
export function beetleChrome(body: Shell, windows: THREE.BufferGeometry[], level: string) {
  const chrome: THREE.BufferGeometry[] = [];
  const silver = '#f1f5ff';
  const position = new THREE.Float32BufferAttribute(body.position,3);
  const normal = new THREE.Float32BufferAttribute(body.normal,3);
  for (const {low,high,triangles} of body.pieces()) {
    if (high[1]>151 || low[1]<73 || !(high[0]<70 || low[0]>915)) continue;
    const ids = [...triangles].flatMap(t=>body.index.slice(t*3,t*3+3));
    const sums = new Map<string, THREE.Vector3>();
    const key = (i:number) => body.position.slice(3*i,3*i+3).join();
    for (const i of new Set(ids)) {
      const n = sums.get(key(i)) ?? new THREE.Vector3();
      sums.set(key(i),n.add(new THREE.Vector3().fromBufferAttribute(normal,i)));
    }
    const p = position.clone();
    for (const i of new Set(ids)) {
      const v = new THREE.Vector3().fromBufferAttribute(position,i)
        .addScaledVector(sums.get(key(i))!.normalize(),0.55);
      p.setXYZ(i,v.x,v.y,v.z);
    }
    const mesh = new THREE.BufferGeometry().setAttribute('position',p).setAttribute('normal',normal).setIndex(ids);
    chrome.push(tinted(mesh.toNonIndexed(),silver));
  }
  if (level==='far') return chrome;
  for (const [id,pane] of windows.entries()) {
    // Cancel interior edges, including the seam between mirrored halves.
    const edges = new THREE.EdgesGeometry(pane,180).getAttribute('position');
    // Share each cross-section between adjacent edges, including corners.
    const rings = new Map<string, {centre:THREE.Vector3; tangent:THREE.Vector3; start:number}>();
    const sides = level==='near' ? 8 : 5;
    const indices:number[] = [], vertices:number[] = [];
    function ring(p:THREE.Vector3, direction:THREE.Vector3) {
      const key=p.toArray().join();
      const entry=rings.get(key) ?? {centre:p,tangent:new THREE.Vector3(),start:rings.size*sides};
      entry.tangent.add(direction);
      rings.set(key,entry);
      return entry.start;
    }
    for(let i=0;i<edges.count;i+=2) {
      const a=new THREE.Vector3().fromBufferAttribute(edges,i);
      const b=new THREE.Vector3().fromBufferAttribute(edges,i+1);
      const axis=b.clone().sub(a).normalize();
      const u=ring(a,axis), v=ring(b,axis);
      for(let k=0;k<sides;k++) {
        const next=(k+1)%sides;
        indices.push(u+k,u+next,v+k,v+k,u+next,v+next);
      }
    }
    for(const {centre:p,tangent} of rings.values()) {
      const outward=id===0 ? new THREE.Vector3(-1,0.87,0.0025*p.z)
        : id===1 ? new THREE.Vector3(1,0.86,0.006*p.z)
        : new THREE.Vector3(0,0.2,Math.sign(p.z));
      const across=new THREE.Vector3().crossVectors(tangent,outward).normalize();
      const up=new THREE.Vector3().crossVectors(across,tangent).normalize();
      p.addScaledVector(up,2.1);
      for(let k=0;k<sides;k++) {
        const angle=2*Math.PI*k/sides;
        vertices.push(...p.clone().addScaledVector(up,2.8*Math.cos(angle))
          .addScaledVector(across,2.8*Math.sin(angle)).toArray());
      }
    }
    const bead=new THREE.BufferGeometry().setAttribute('position',new THREE.Float32BufferAttribute(vertices,3)).setIndex(indices);
    bead.computeVertexNormals();
    chrome.push(tinted(bead,silver));
  }
  return chrome;
}
