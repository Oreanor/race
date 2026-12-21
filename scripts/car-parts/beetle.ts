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
