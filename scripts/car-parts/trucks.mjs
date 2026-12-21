import * as T from 'three';

// A round-cornered opening in a rectangular cab section. The return
// and glass use the same local axes even on the sloping front.
function windowSection(body,geometry,p,out,bounds,opening) {
  const [u0,u1,v0,v1]=bounds, [a,b,c,d]=opening;
  const wall=(l,r,h,k)=>body.sheet([h,k].map(v=>[p(l,v),p(r,v)]),out);
  wall(u0,u1,v0,c);
  wall(u0,u1,d,v1);
  wall(u0,a,c,d);
  wall(b,u1,c,d);
  const corners=[],points=[p((a+b)/2,(c+d)/2,-4)],tri=[];
  for (let k=0;k<4;k++) {
    const right=k===0||k===3, high=k<2, x=right?b:a, y=high?d:c;
    for(let i=0;i<=6;i++){
      const t=(k+i/6)*Math.PI/2, u=x+(right?-6:6)+6*Math.cos(t),v=y+(high?-6:6)+6*Math.sin(t);
      const q=(r,h)=>p(u-r*Math.cos(t),v-r*Math.sin(t),h);
      const seat=q(2.4,-4);
      corners.push([p(x,y),q(0,0),q(0.7,0.6),q(1.7,0.3),q(2.4,-1),seat]);
      points.push(seat);
    }
  }
  // The return turns through 90 degrees. Wind the whole loop together
  // so its vertical faces cannot flip at the corners or along the sill.
  const winding=out[2] ? -out[2] : Math.sign(out[0]*(p(b,c)[2]-p(a,c)[2]));
  const loop=[...corners,corners[0]];
  body.sheet(loop.map(row=>row.slice(0,2)),out);
  body.ribbon(loop.map(row=>row.slice(1)),winding,48);
  for(let i=1;i<points.length;i++)tri.push(0,i,i%(points.length-1)+1);
  const normals=points.map(()=>out);
  return geometry(body,points,body.facing(points,normals,tri),normals);
}

export function optimusCab(body,geometry) {
  const panes=[];
  body.cutVolume(([x])=>41-x,([,y])=>y-305,([,y])=>398-y);
  body.cutVolume(([x])=>35-x,([,y])=>y-108,([,y])=>256-y,([,,z])=>z+54,([,,z])=>54-z);
  const face = (z,y)=>[16-0.073*(y-120),y,z];
  body.sheet([106,257].map(y=>[-55,55].map(z=>face(z,y))),[-1,0,0]);
  for (const sign of [-1,1]) {
    body.cutVolume(([x])=>x-36,([x])=>149-x,([,y])=>y-305,([,y])=>398-y,([,,z])=>sign*z-151);
    body.cutVolume(([x])=>x-28,([x])=>93-x,([,y])=>y-397,([,,z])=>sign*z-165);
    const front=(u,v,h=0)=>[14+0.117*(v-320)+0.00029*u*u-h,v,u*sign];
    const side=(u,v,h=0)=>[u,v,(175.6+h)*sign];
    panes.push(windowSection(body,geometry,front,[-1,0,0],[0,157,303,400],[10,151,316,389]));
    panes.push(windowSection(body,geometry,side,[0,0,sign],[42,102,303,400],[46,98,317,392]));
    panes.push(windowSection(body,geometry,side,[0,0,sign],[102,151,303,400],[107,142,317,392]));
    const corner=v=>{
      const a=front(157,v);
      return [a,[a[0]+1,v,164*sign],[a[0]+4,v,170*sign],[a[0]+9,v,174*sign],side(42,v)];
    };
    body.sheet([303,315,340,371,400].map(corner),[-1,0,sign]);
    const end=[...corner(400),side(53,400),side(68,400),side(90,400),side(125,400),side(151,400)];
    body.sheet([end,end.map(([x,y,z])=>[x+1,y+3,z-1*sign]),
      end.map(([x,y,z])=>[x+5,y+7,z-5*sign]),end.map(([x,y,z])=>[x+11,y+9,z-15*sign])],[-1,1,sign]);
    // A single mirror on two stays, outside the daylight opening.
    for(const y of [318,389]){
      body.rail([[47,y,173*sign],[46,y,184*sign],[45,y+(y>340?-8:8),191*sign],
        [45,y+(y>340?-14:14),191*sign]],[1,0,0],3.7,4,8);
    }
    const mirror=new T.BoxGeometry(8,51,21).translate(45,353,sign*191);
    body.addGeometry(mirror);
    body.addGeometry(new T.BoxGeometry(1.2,46,16.5).translate(49.4,353,sign*191));
  }
  return panes;
}

// All four sides of the cab share the same four pillar edges. Build
// the glass in this coordinate system so it cannot pass over the roof.
export function howlerCab(body,geometry) {
  howlerNose(body);
  body.cutVolume(([x])=>x-187,([x])=>422-x,([,y])=>y-155);
  const width=y=>111-.18*(y-160);
  const front=y=>203+.52*(y-160), rear=y=>416-.16*(y-160);
  const panes=[];
  for (const sign of [-1,1]) {
    const end=sign===1?rear:front;
    const face=(u,v,h=0)=>[end(v)+h*sign,v,u*width(v)/110];
    const side=(u,v,h=0)=>[front(v)+(rear(v)-front(v))*u/200,v,sign*(width(v)+h)];
    panes.push(windowSection(body,geometry,face,[sign,0,0],[-110,110,150,235],
      sign===1?[-83,83,180,228]:[-98,98,170,228]));
    panes.push(windowSection(body,geometry,side,[0,0,sign],[0,200,150,235],[25,175,166,225]));
  }
  const slices=[[242,235,0],[242.5,237,0],[244,240,.12],[247,243,.34],[254,245,.56],
    [278,247,.81],[314,248,1],[354,248,1],[382,247,.9],[396,245,.65],[402,242,.23],
    [404,239,0],[404,235,0]];
  body.sheet(slices.map(([x,y,a])=>Array.from({length:25},(_,i)=>{
    const t=(i-12)/12;
    return [x,y+6*a*(1-t*t),t*width(235)];
  })),[0,1,0]);
  // Seat the rolled edges in the header and close the corner returns.
  body.addGeometry(new T.BoxGeometry(160,2,193).translate(323,235,0));
  for(const s of [-1,1]) body.sheet(slices.map(([x,y])=>
    [[x,234,s*width(235)],[x,y,s*width(235)]]),[0,0,s]);
  return panes;
}

// Smooth the stamped hood along its centre, keeping the scoop, wheel
// openings and the original positions of the headlights.
function howlerNose(body) {
  body.cutVolume(([x])=>90-x,([,y])=>y-34,([,,z])=>z+115,([,,z])=>115-z);
  body.cutVolume(([x])=>45-x,([,y])=>y-34,([,y])=>88-y,([,,z])=>z+127,([,,z])=>127-z);
  const front=[-1,0,0];
  // Sample the original shoulder at the edge of the cut. Let the crown
  // roll down towards the wings as well as over the radiator.
  const across=Array.from({length:41},(_,i)=>(i-20)*5.75);
  const crown=(x,y,rim,z)=>{
    const t=z/115;
    const nose=x-3.3*Math.max(0,(40-x)/36.7)*(1-t*t);
    return [Math.max(0,nose)+.00055*(1-x/90)*z*z,y-(y-rim)*(.39*t*t+.61*t**4),z];
  };
  const sections=[[62,31,31],[60,91,87],[46,96,88],[28,99,89],[13,99,90],
    [6,101,91],[3.5,104,92],[3.3,108,93],[5,112.5,94],[9,117,96],
    [16,124,99],[24,131,102],[33,137,106],[43,142,110],[55,146.5,114],
    [70,149.5,117],[90,151.7,121]];
  const rows=sections.map(([x,y,rim])=>across.map(z=>crown(x,y,rim,z)));
  // Keep the underside facing down as the nose curls over the grille.
  body.ribbon(across.map((_,i)=>rows.map(row=>row[i])),-1,50);
  for (const i of new Set(body.index)){
    const [x,y,z]=body.at(i);
    if(x>90.1||y<92||Math.abs(z)>115.1) continue;
    if(x>=89.9) body.position[3*i+1]=crown(90,151.7,121,z)[1];
    else if(Math.abs(z)>114.9){
      const shoulder=rows.slice(8).map(row=>row.at(-1));
      const j=shoulder.findIndex(p=>p[0]>=x);
      if(j<=0)continue;
      const a=shoulder[j-1],b=shoulder[j];
      body.position[3*i+1]=a[1]+(b[1]-a[1])*(x-a[0])/(b[0]-a[0]);
    }
  }
  for (let y=39;y<=89;y+=6.2) {
    body.bar([37,y,-83],[37,y,83],front,2.4,4);
  }
  for(const s of [-1,1]){
    const shoulder=rows.slice(4).map(row=>row.at(s>0?-1:0));
    body.sheet([shoulder,shoulder.map(([x,y,z])=>[x,y-.45,z+s*1.1]),
      shoulder.map(([x,y,z])=>[x,y-3,z+s*2.7])],[0,1,s]);
    body.sheet([[75,48],[80,29],[84,24],[111,24],[116,23.5],[121,20],[125,17],[128,16],[132,22]].map(([z,x])=>
      [[x+2,31,z*s],[x,56,z*s],[x,80,z*s],[x-3,92,z*s]]),front);
    const lens=[[0,18.1],[4,18.6],[7,20.3],[9,21.8],[10,23],[10.5,23],[11,21],[12.5,21],[13,22],[13.2,27]];
    body.ribbon(Array.from({length:33},(_,i)=>lens.map(([r,x])=>
      [x,62.4+r*Math.sin(i*Math.PI/16),s*(98+r*Math.cos(i*Math.PI/16))])),s,35);
  }
}
