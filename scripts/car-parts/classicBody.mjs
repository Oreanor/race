import * as T from 'three';

export function roadster(body) {
  body.cutVolume(([x])=>x-790,([,y])=>y-48);
  // Transverse sections close up and turn down behind the seat.
  const stations = [[788,234,185,17],[796,234,185,18],[820,232,183,20],[847,227,181,21],
    [873,220,179,22],[897,211,177,23],[916,200,175,23],[936,184,173,23],[953,165,171,24],
    [970,143,169,24],[983,121,167,23],[992,102,165,21],[997,86,160,17],[999,79,156,14],[1000,72,151,10]];
  // Each cross section runs continuously from the deck around the
  // shoulder to the underside. Close the tail once at the last station.
  const rows = stations.map(([x,h,w,r])=>{
    const line = [];
    const lower=45+24*((x-788)/212)**22;
    const radius=Math.min(r,(h-lower)*.46),crown=Math.min(3,(h-lower)*.08);
    for(let i=0;i<13;i++){
      const t=i/12;
      line.push([x,h-crown*t*t,(w-radius)*t]);
    }
    for(let i=1;i<=8;i++){
      const a=i*Math.PI/16;
      line.push([x,h-crown-radius*(1-Math.cos(a)),w-radius+radius*Math.sin(a)]);
    }
    const edge=h-crown-radius;
    const roll=Math.min(7,(edge-lower)*.86);
    line.push([x,lower+roll,w]);
    for(let i=1;i<=7;i++){
      const a=i*Math.PI/14;
      line.push([x,lower+roll*(1-Math.sin(a)),w-roll*(1-Math.cos(a))]);
    }
    line.push([x,lower,0]);
    return line;
  });
  for(const s of [-1,1]){
    const half=rows.map(row=>row.map(([x,y,z])=>[x,y,s*z]));
    body.ribbon(half,s,58);
    const end=half.at(-1), rim=[...end,end[0]];
    const normals=rim.map(()=>[1,0,0]);
    const tris=[];
    for(let i=1;i<end.length-1;i++)tris.push(0,i,i+1);
    body.add(rim,normals,body.facing(rim,normals,tris));
  }
  body.dropPieces(({low,high})=>low[0]>440 && high[0]<499 && low[1]>181 && high[1]<270 &&
    low[2]>0 && high[2]<110);
  const c = new T.Vector3(481,226,54), n = new T.Vector3(0.86,0.51,0).normalize();
  const orient = new T.Quaternion().setFromUnitVectors(new T.Vector3(0,0,1),n);
  const place = g=>body.addGeometry(g.applyQuaternion(orient).translate(...c.toArray()));
  place(new T.TorusGeometry(45,3.8,10,48));
  place(new T.CylinderGeometry(11,10,14,24).rotateX(Math.PI/2));
  place(new T.CylinderGeometry(4.5,5.5,92,16).rotateX(Math.PI/2).translate(0,0,-49));
  for (let k=0;k<3;k++){
    const a=2*Math.PI*k/3;
    place(new T.BoxGeometry(36,4.6,3.1).translate(26,0,0).rotateZ(a));
  }
}

export function fleetline(body) {
  // A continuous rolled swage below the window sill. Leave the handles
  // above the upper shoulder of the door and keep the original spats.
  for (const sign of [-1,1]) {
    const z=(x,y)=>175-0.000052*(x-300)**2-0.00155*(y-86)**2-
      0.00091*Math.max(0,y-131)**2;
    const bulge = (x,y)=>183-0.00025*(x-600)**2-0.00145*(y-83)**2;
    const width = (x,y)=>{
      const door=z(x,y);
      const start = 584+0.0065*(y-76)**2+0.017*Math.max(0,y-102)**2;
      const s=Math.min(1,Math.max(0,(x-start)/30));
      const t=Math.min(1,Math.max(0,(153-y)/19));
      return door+(bulge(x,y)-door)*Math.sqrt(1-(1-s)**2)*t*t*(3-2*t);
    };
    body.cutVolume(([x])=>x-558,([x])=>805-x,([,y])=>y-46,([,y])=>155-y,([,,a])=>sign*a-139);
    const xs=Array.from({length:53},(_,i)=>556+251*i/52);
    const heights=[44,48,57,69,82,92,98,104,110,115,120,125,130,134,137,140,143,146,149,152,155,157];
    body.sheet(xs.map(x=>heights.map(y=>[x,y,sign*width(x,y)])),[0,0,sign]);
    for(const i of new Set(body.index)){
      const [x,y,a]=body.at(i);
      if (x<540||x>824||y<33||y>164||sign*a<137)continue;
      const d=Math.max(558-x,x-805,46-y,y-155,0);
      if (d<0.03 && x>558.1 && x<804.9 && y>46.1 && y<154.9)continue;
      const weight=Math.max(0,1-d/12);
      if (Math.abs(width(x,y)-sign*a)<19)body.position[i*3+2]+=weight*(sign*width(x,y)-a);
    }
    const line=Array.from({length:45},(_,i)=>{
      const x=339+i*9.5, h=181-0.000041*(x-488)**2;
      const a=149-0.00017*(x-504)**2;
      return [[-6,-3],[-1.8,0],[0,0.8],[1.2,0],[3,-4]].map(([dy,d])=>[x,h+dy,sign*(a+d)]);
    });
    body.ribbon(line,-sign,40);
  }
}
