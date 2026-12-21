// The lid curves down into the rear wall, between the two tall fins.
// Each section is x, height, rollback and drop at the two outside edges.
export function chevyDeck(body) {
  body.cutVolume(([x])=>x-819,([,y])=>y-89,([,y])=>198-y,
    ([,,z])=>z+119,([,,z])=>119-z);
  const sections = [[816,192,0,6],[821,193.5,0,6],[839,194,0,7],[861,193.6,0,8],
    [882,192.4,0,9],[900,190.6,1,9.5],[915,188,2,9.5],[925,185.6,3,9],
    [934,182,4,8],[941,176.8,5,7],[946,170,6,6],[950,160,6.6,4],[954,146,7,3],
    [958,130,7,2],[962,112,7,1],[964,98,7,0],[965,86,7,0]];
  const rows = sections.map(([x,y,d,h])=>Array.from({length:31},(_,i)=>{
    const t=(i-15)/15;
    return [x-d*t*t,y-h*t*t,t*120];
  }));
  body.sheet(rows,[1,1,0]);
  for (const sign of [-1,1]) {
    body.sheet(rows.map(line=>{
      const [x,y]=line.at(-1);
      return [[x,y,120*sign],[x-0.8,y-1,121*sign],[x-8,y-8,121*sign]];
    }),[1,1,sign]);
  }
  // The ends of the pull turn back into the curved lid.
  body.rail([[937,175,-24],[942,175,-24],[945,175.5,-23],[947,176,-20],
    [947.5,176,-15],[948,176,0],[947.5,176,15],[947,176,20],
    [945,175.5,23],[942,175,24],[937,175,24]],[0,1,0],4,4.5,10);
}

// Continuous transition from the crown of the roof to the trunk lid.
// u runs across the glass, v follows the roll of the backlight.
export function chevyBacklight(body,geometry) {
  body.cutVolume(([x])=>x-711,([x])=>820-x,([,y])=>y-185,([,,z])=>121-z,([,,z])=>121+z);
  const keys=[[0,820,193.5,6],[4,815,195,6.6],[10,810,200.5,7.3],
    [24,799,215,8.2],[48,780,240,9.3],[72,760,261.5,10.5],[84,750,271,11.8],
    [93,742,277,13.7],[102,733,281.7,15.1],[111,723,285.2,17.3],[120,711,288.6,18.3]];
  const patch=(u,v,d=0)=>{
    const i=Math.max(1,keys.findIndex(row=>row[0]>=v)),a=keys[i-1],b=keys[i];
    const [,x,h,sag]=a.map((value,k)=>value+(b[k]-value)*(v-a[0])/(b[0]-a[0]));
    const t=(u/121)**2;
    return [x-14*t*Math.sin(v*Math.PI/120)+d*.74,h-sag*t+d*.67,u];
  };
  // Match the old roof and both sail panels to the boundary, leaving
  // the ridges on the outside of the fins alone.
  for(const i of new Set(body.index)){
    const [x,y,z]=body.at(i);
    if(y<184.9||x<710.9||x>820.1||Math.abs(z)>121.1)continue;
    let lo=0,hi=120;
    for(let k=0;k<14;k++){
      const v=(lo+hi)/2;
      if(patch(z,v)[0]>x)lo=v;else hi=v;
    }
    const target=patch(z,(lo+hi)/2)[1];
    if(Math.abs(y-target)<18)body.position[3*i+1]=target;
  }
  const rings=[[],[],[],[],[],[],[],[]],edge=[];
  const point=(u,v,b)=>patch(u*(1-.092*(v-14)/70),v,b);
  for(let k=0;k<4;k++){
    const sx=k===0||k===3?1:-1,sy=k<2?1:-1;
    const n=k%2?14:32;
    for(let j=0;j<7+n;j++){
      const angle=Math.PI/2*(k+Math.min(j,7)/7);
      const dx=Math.cos(angle),dy=Math.sin(angle);
      const t=Math.max(0,j-7)/n;
      const u=94*sx*(k%2?1:1-2*t)+14*dx;
      const v=49.5+21.5*sy*(k%2?1-2*t:1)+14*dy;
      const z=121*sx*(k%2?1:1-2*t);
      const outer=60+60*sy*(k%2?1-2*t:1);
      const p=(r,d)=>point(u+r*dx,v+r*dy,d);
      edge.push([u+dx,v+dy]);
      const row=[p(0,-5),p(0,-1),p(.8,0),p(2,1.1),p(3.2,1),p(4,0),
        patch((p(4,0)[2]+z)/2,(v+4*dy+outer)/2),patch(z,outer)];
      row.forEach((v,i)=>rings[i].push(v));
    }
  }
  body.sheet(rings.map(row=>[...row,row[0]]),[1,1,0]);
  const points=[],normals=[],tri=[],count=edge.length;
  function sample(u,v) {
    points.push(point(u,v,-3.6));
    const [x0,y0]=point(u,v-8,0),[x1,y1]=point(u,v+8,0);
    const [a,b]=point(u-1,v,0),[c,d]=point(u+1,v,0);
    const n=[y1-y0,x0-x1,((x1-x0)*(d-b)-(y1-y0)*(c-a))*.5];
    normals.push(n.map(q=>q/Math.hypot(...n)));
  }
  sample(0,49.5);
  for(let j=1;j<=7;j++){
    const f=j/7;
    edge.forEach(([u,v],k)=>{
      sample(u*f,49.5+(v-49.5)*f);
      const a=1+(j-1)*count+k,b=1+(j-1)*count+(k+1)%count;
      if(j===1)tri.push(0,a,b);else tri.push(a-count,a,b,a-count,b,b-count);
    });
  }
  return geometry(body,points,body.facing(points,normals,tri),normals);
}
