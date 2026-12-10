import * as THREE from 'three';
import { METERS_PER_DEGREE, offsetPosition, type Position } from '@/game/VehicleController';
import { ribbonEdges } from '@/game/trailGeometry';
import { darkDecal } from '@/world3d/map/darkDecal';

type Sample = { position: Position; elevation: number; stroke: number; width: number };
/** how far behind the car the tracks reach (m), and the points kept per wheel (one per 0.35 m or more) */
const LENGTH=56, KEEP=192;
function local(origin: Position,p: Position){return {x:(p[0]-origin[0])*METERS_PER_DEGREE*Math.cos(origin[1]*Math.PI/180),y:(p[1]-origin[1])*METERS_PER_DEGREE};}
export class TireTracks {
  private samples: Sample[][]=[[],[]];
  private last: Position|null=null;
  private direction: {x:number;y:number}|null=null;
  private stroke=0;
  private lastScale=1;
  /** the pose the marks were last laid out for: a standing car uploads nothing */
  private pose=[NaN,NaN,NaN,NaN,NaN];
  // as dark on the road as when it was blended on the sRGB canvas (see darkDecal)
  private material=darkDecal(new THREE.MeshBasicMaterial({color:'#302e2a',vertexColors:true,transparent:true,depthWrite:false,side:THREE.DoubleSide,polygonOffset:true,polygonOffsetFactor:-6,polygonOffsetUnits:-12}));
  private meshes=[0,1].map(()=>{
    const geo=new THREE.BufferGeometry();
    geo.setAttribute('position',new THREE.BufferAttribute(new Float32Array(KEEP*2*3),3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('color',new THREE.BufferAttribute(new Float32Array(KEEP*2*4),4).setUsage(THREE.DynamicDrawUsage));
    geo.setIndex(new THREE.BufferAttribute(new Uint16Array((KEEP-1)*6),1));geo.setDrawRange(0,0);
    const mesh=new THREE.Mesh(geo,this.material);mesh.frustumCulled=false;mesh.renderOrder=1;return mesh;
  });
  constructor(scene: THREE.Scene){for(const mesh of this.meshes)scene.add(mesh);}
  /** `ground`: the ground as drawn (the asphalt or the bare terrain), which the marks lie on */
  update(here: Position, heading:number, scale:number, carLength:number, carAltitude:number, ground:(p:Position)=>number|null, halfTrack=0.85, record=true) {
    // The scene follows the active vehicle. Keep transforming old marks even when
    // the new vehicle has no tyres, or the last mesh pose will move with it.
    if (!record) {
      this.last = this.direction = null;
      if (!this.samples.some(list => list.length)) return;
    }
    const pose=this.pose;
    if(pose[0]===here[0]&&pose[1]===here[1]&&pose[2]===heading&&pose[3]===carAltitude&&pose[4]===scale)return;
    pose[0]=here[0];pose[1]=here[1];pose[2]=heading;pose[3]=carAltitude;pose[4]=scale;
    const step=this.last?local(this.last,here):null;
    const distance=step?Math.hypot(step.x,step.y):0;
    if(record && (!this.last || distance>6*scale || scale!==this.lastScale)) {this.stroke++;this.last=[...here];this.direction=null;this.lastScale=scale;}
    else if(record && step&&distance>=0.35*scale){
      const direction={x:step.x/distance,y:step.y/distance};
      if(this.direction&&direction.x*this.direction.x+direction.y*this.direction.y<0.25)this.stroke++;
      this.direction=direction;this.last=[...here];
      for(let wheel=0;wheel<2;wheel++){
        const side=(wheel===0?-halfTrack:halfTrack)*scale,back=carLength*0.31*scale;
        const position=offsetPosition(here,-Math.sin(heading)*back+Math.cos(heading)*side,-Math.cos(heading)*back-Math.sin(heading)*side);
        const elevation=ground(position);
        // off the ground (a jump) leaves no mark: the track breaks and starts again on landing
        if(elevation==null||carAltitude-elevation>0.4){this.stroke++;continue;}
        const list=this.samples[wheel];list.push({position,elevation,stroke:this.stroke,width:0.13*scale});
        if(list.length>KEEP)list.shift();
      }
    }
    for(let wheel=0;wheel<2;wheel++){
      const list=this.samples[wheel];
      while(list.length&&Math.hypot(...Object.values(local(here,list[0].position)))>LENGTH*scale)list.shift();
      const mesh=this.meshes[wheel],geo=mesh.geometry,positions=geo.getAttribute('position') as THREE.BufferAttribute,colors=geo.getAttribute('color') as THREE.BufferAttribute,index=geo.index!;
      // no marks: nothing to write or upload
      if(!list.length){if(geo.drawRange.count)geo.setDrawRange(0,0);continue;}
      let count=0;
      for(let start=0;start<list.length;){
        let end=start+1;while(end<list.length&&list[end].stroke===list[start].stroke)end++;
        const centers=list.slice(start,end).map(s=>local(here,s.position));
        const edges=ribbonEdges(centers,list[start].width);
        for(let j=0;j<edges.length;j++){
          const sample=list[start+j],dist=Math.hypot(centers[j].x,centers[j].y);
          const fade=Math.max(0,Math.min(1,(LENGTH*scale-dist)/(LENGTH*0.57*scale)));
          for(let side=0;side<2;side++){
            const p=edges[j][side],v=(start+j)*2+side;
            positions.setXYZ(v,(p.y*Math.sin(heading)-p.x*Math.cos(heading))/scale,(sample.elevation+0.02-carAltitude)/scale,(p.y*Math.cos(heading)+p.x*Math.sin(heading))/scale);
            colors.setXYZW(v,1,1,1,0.27*fade);
          }
          if(j>0){const a=(start+j-1)*2,b=a+2;for(const v of [a,b,a+1,a+1,b,b+1])index.setX(count++,v);}
        }
        start=end;
      }
      geo.setDrawRange(0,count);positions.needsUpdate=true;colors.needsUpdate=true;index.needsUpdate=true;
    }
  }
}
