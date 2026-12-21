import { tailFace } from './f40.ts';

// Take the whole scan out between the bumper and the underside of
// the wing. Bend the cut edges around the inset instead of leaving
// the old lamp housings behind the two outer lenses.
export function recessTail(body, curved) {
  if (!curved) tripleOutlet(body);
  else wingSlots(body);
  const [bottom,top,width] = curved ? [114.7,182.7,197] : [98.7,158.7,186];
  const face = z => tailFace(z,curved);
  const x0 = curved ? 945 : 961;
  body.cutVolume(([x])=>x-x0,([,y])=>y-bottom,([,y])=>top-y,([,,z])=>width-z,([,,z])=>width+z);
  const across = Array.from({length:41},(_,k)=>(k-20)/20);
  for (const i of new Set(body.index)) {
    const [x,y,z] = body.at(i);
    if (x<=x0+1 || y<bottom-0.02 || y>top+0.02 || Math.abs(z)>width+0.02) continue;
    body.position[i*3] = face(z);
  }
  const span = (w,y,d) => across.map(t=>[face(t*w)-d,y,t*w]);
  const profile = [[0,0],[1.3,0.3],[2.2,1.3],[2.6,3],[2.6,16]];
  for (const side of [-1,1]) {
    const edge = profile.map(([r,d])=>span(width-r,side>0?top-r:bottom+r,d));
    body.sheet(edge,[1,-side,0]);
    const cheek = profile.map(([r,d])=>{
      const z=side*(width-r), x=face(z)-d;
      return [[x,bottom+r,z],[x,top-r,z]];
    });
    body.sheet(cheek,[1,0,-side]);
  }
}

function wingSlots(body) {
  for (const sign of [-1,1]) {
    const width = (x,y)=>225.3-0.135*(x-900)-0.00106*(x-900)**2-0.043*(y-128);
    body.cutVolume(([x,y])=>x-895-.105*(y-140),([x,y])=>964-x+.105*(y-140),
      ([,y])=>y-112,([,y])=>168-y,([,,z])=>z*sign-197);
    const normal=(x,y)=>{
      const n=[.135+.00212*(x-900),.043,sign];
      return n.map(v=>v/Math.hypot(...n));
    };
    for (const i of new Set(body.index)) {
      const [x,y,z]=body.at(i), u=x-.105*(y-140);
      const distance=Math.max(895-u,u-964,112-y,y-168,0);
      // The vertices at the 197 cut are inside the wing. Moving them
      // out to the skin would pull a triangle across the third opening.
      if(distance>=7 || z*sign<200) continue;
      const t=1-distance/7;
      body.position[3*i+2]+=t*(sign*width(x,y)-z);
      if(body.normal[3*i+2]*sign>.55) {
        const n=normal(x,y).map((v,k)=>v*t+body.normal[3*i+k]*(1-t));
        body.normal.splice(3*i,3,...n.map(v=>v/Math.hypot(...n)));
      }
    }
    const p=(u,y,d)=>{
      const x=u+0.105*(y-140);
      return [x,y,sign*(width(x,y)-d)];
    };
    const edge=[895,903,912,917,926,931,940,945,954,964];
    const strip=(a,b,c,d,offset)=>{
      const points=[p(a,c,offset),p(b,c,offset),p(a,d,offset),p(b,d,offset)];
      const normals=points.map(([x,y])=>normal(x,y));
      body.add(points,normals,body.facing(points,normals,[0,1,2,2,1,3]));
    };
    for (let k=0;k<edge.length-1;k++) {
      const a=edge[k],b=edge[k+1];
      strip(a,b,112,118,0);
      strip(a,b,162,168,0);
      if (k%2===0) strip(a,b,118,162,0);
      else {
        const row = [[a,0],[a+0.65,1],[a+0.65,8],[b-0.7,8],[b,0]];
        body.ribbon([118,162].map(y=>row.map(([u,d])=>p(u,y,d))),sign,36);
        for (const y of [118,162]) body.sheet([a,b].map(u=>[p(u,y,0),p(u,y,8)]),[0,y===118?1:-1,0]);
      }
    }
  }
}

function tripleOutlet(body) {
  const y0 = 75-27.26;
  body.cutVolume(([x])=>x-902,([,y])=>y-32,([,y])=>68-y,([,,z])=>z+45,([,,z])=>45-z);
  const back = (y,z) => Math.min(996,914+(y-32)*4.45+28*Math.min(1,Math.max(0,(45-Math.abs(z))/11)));
  for (const i of new Set(body.index)) {
    const [x,y,z] = body.at(i);
    if (x>904 && y>=31.98 && y<=68.02 && Math.abs(z)<=45.02) body.position[3*i]=back(y,z);
  }
  // Half a capsule from the lower centre through one rounded end to
  // the top centre. The rear wall is behind the full length of the tubes.
  for (const sign of [-1,1]) {
    const path = [[0,-1,0,0,32],[12,-1,0,12,32]];
    for (let i=0;i<=24;i++) {
      const a = i*Math.PI/24;
      const z = i<6 ? 24+3.5*i : i>18 ? 24+3.5*(24-i) : 45;
      path.push([24,-Math.cos(a),Math.sin(a),z,Math.min(68,Math.max(32,32+3*(i-6)))]);
    }
    path.push([12,1,0,12,68],[0,1,0,0,68]);
    const rows = path.map(([c,h,t,z,y])=>{
      const p = (r,x)=>[x,y0+h*r,sign*(c+t*r)];
      const d = 996+4*Math.max(0,-h);
      return [[back(y,z),y,sign*z],p(14.8,d-3),p(14.3,d),p(13.6,d),p(13.2,d-2),p(13.2,956)];
    });
    body.ribbon(rows,sign,36);
  }
}
