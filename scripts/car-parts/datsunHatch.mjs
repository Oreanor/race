const span=n=>Array.from({length:n+1},(_,i)=>i/n);
const mix=(a,b,t)=>a.map((v,i)=>v+(b[i]-v)*t);

// One longitudinal cubic from the horizontal roof crown to the spoiler
// root, with evenly spaced X controls. Carry its camber to both shoulders.
export function zxProfile(x){
  const t=(x-610)/328,u=1-t;
  return 252*u**3+3*252*u*u*t+3*202*u*t*t+174.5*t**3;
}
export function zxSection(row,glass=false){
  if(row[0]<610)return row;
  const r=row.slice(),dy=zxProfile(r[0])-r[1]-(glass?1.25:0);
  r[1]+=dy;
  r[3]+=dy;
  r[6]+=.65*dy;
  return r;
}

// From the quarter window to the tail, roll the C-pillar directly into
// the wing. Each transverse row starts and ends on the cut perimeter.
function quarter(post,shoulder,s){
  const a=post[7],b=shoulder[3];
  return span(6).map(t=>{
    const p=mix(a,b,t);
    p[2]+=s*1.15*Math.sin(t*Math.PI);
    return p;
  });
}

// The old quarter had a notch below the hatch. Constrain both sets
// of boundary vertices to the same two lines, even between stations.
export function zxEdge(body,edge,bend){
  const first=784,last=938;
  const a=edge(2,first,161),b=edge(2,bend,155),c=edge(2,last,142);
  function width(x){
    return x<bend?a+(b-a)*(x-first)/(bend-first):b+(c-b)*(x-bend)/(last-bend);
  }
  // A folded triangle in the scan doubles back along the cut. Unfold
  // any such reversal before matching the analytic quarter line.
  const key=p=>Math.round(p[0]*1000)*Math.sign(p[2]),links=new Map();
  const onEdge=([x,y,z])=>Math.abs(y-161)<.01 && x>=first && x<=last && Math.abs(z)>135;
  for(let i=0;i<body.index.length;i+=3){
    const row=body.index.slice(i,i+3).map(v=>body.at(v)).filter(onEdge);
    if(row.length!==2)continue;
    for(const [a,b] of [row,row.slice().reverse()]){
      if(!links.has(key(a)))links.set(key(a),new Set());
      links.get(key(a)).add(b[0]);
    }
  }
  for(const i of new Set(body.index)){
    const p=body.at(i);
    if(!onEdge(p)){
      if(p[0]>=first && p[0]<=last && p[1]>154 && p[1]<161 && Math.abs(p[2])>135){
        const n=[.17,.65,Math.sign(p[2])];
        body.normal.splice(3*i,3,...n.map(k=>k/Math.hypot(...n)));
        body.fixed.add(i);
      }
      continue;
    }
    const adjacent=links.get(key(p));
    let x=p[0];
    if(adjacent?.size===2 && (x<Math.min(...adjacent)||x>Math.max(...adjacent))){
      x=(Math.min(...adjacent)+Math.max(...adjacent))/2;
    }
    const s=Math.sign(p[2]),slope=(width(x-1)-width(x+1))*.5;
    body.position.splice(3*i,3,x,161,s*width(x));
    const n=[slope,.7,s];
    body.normal.splice(3*i,3,...n.map(k=>k/Math.hypot(...n)));
    body.fixed.add(i);
  }

  return (j,x,w)=>j===2 && x>=first && x<=last?width(x):edge(j,x,w);
}

export function zxFlank(body,side,post,shoulder,s){
  const column=x=>side.findIndex(row=>Math.abs(row[0][0]-x)<.01);
  const a=column(637),b=column(654),c=column(784);
  const out=[0,.35,s];
  body.sheet(post.map(r=>r.slice(0,8)),[0,1,s]);
  body.sheet(post.slice(0,c+1).map(r=>r.slice(7)),out);
  body.sheet(shoulder.slice(0,c+1),[0,1,s]);
  // One continuous jamb from the glass to the outer face of the post.
  const jamb=i=>side[i].map((p,j)=>{
    const t=j/(side[i].length-1);
    return [p,[p[0],p[1],p[2]+s*(3.2+.6*t)]];
  });
  const ends=[a,b,c].map(i=>{
    const rows=jamb(i);
    body.sheet(rows,[i===b?1:-1,0,0]);
    return rows.map(r=>r[1]);
  });
  body.sheet(ends.slice(0,2),out);
  body.sheet(post.slice(c).map((r,i)=>quarter(r,shoulder[c+i],s)),out);
  const rim=quarter(post[c],shoulder[c],s);
  const join=[...ends[2].reverse(),shoulder[c][2],shoulder[c][3]];
  const terminal=join.map((p,i)=>{
    const t=i/(join.length-1)*(rim.length-1),k=Math.min(Math.floor(t),rim.length-2);
    return mix(rim[k],rim[k+1],t-k);
  });
  body.sheet([join,terminal],[-1,.1,s]);
  return [side.slice(0,a+1),side.slice(b,c+1)];
}

export function zxTail(body,glass,post,shoulder,s,edge){
  const start=[...glass,...post.slice(1,8),...quarter(post,shoulder,s).slice(1)];
  const width=140;
  const top=start.slice(0,28);
  const ts=top.map((p,i)=>i<20?Math.abs(p[2])/147:.797+.203*(i-20)/7);
  const section=(x,h,w=width,drop=0)=>ts.map(t=>[x,h-drop*t*t,s*t*w]);
  const lip=section(938,zxProfile(938),140,1.2);
  const corner=span(6).map(t=>[938,173.3-12.3*t,s*(140+t*(edge(2,938,142)-140))]);
  const end=[...lip,...corner.slice(1)];
  const deck=span(6).map(t=>start.map((p,i)=>{
    const q=mix(p,end[i],t);
    q[1]+=(zxProfile(q[0])-(1-t)*zxProfile(p[0])-t*zxProfile(938))*Math.min(1,(start.length-1-i)/6);
    if(i===start.length-1)q[2]=s*edge(2,q[0],Math.abs(q[2]));
    return q;
  }));
  body.sheet(deck,[0,1,s*.25]);
  // Continue the deck into the turned-up aerofoil. The underside runs
  // all the way back to the original edge above the tail lights.
  const rows=[lip,section(942,174.5,140,1.2),section(946,176.5,140,1),
    section(981,203,140,.4),section(985,207),section(986,207),section(988,205),
    section(988,203),section(959,163,140,1),ts.map(t=>[edge(3,s*width*t,962),161,s*width*t])];
  body.sheet(rows.slice(0,5),[-.6,1,0]);
  body.sheet(rows.slice(4,8),[1,1,0]);
  body.sheet(rows.slice(7),[1,-.4,0]);
  const endFace=rows.map(r=>r.at(-1));
  const outline=[...endFace,[952,161,s*edge(2,952,141)],[945,161,s*edge(2,945,141)],...corner.slice().reverse()];
  const points=[[952,167,s*140],...outline],tri=[];
  for(let i=1;i<outline.length;i++)tri.push(0,i,i+1);
  const normals=points.map(()=>[0,0,s]);
  body.add(points,normals,body.facing(points,normals,tri));

  // Thin tapered stiffeners on the upper side of the spoiler.
  for(const z of [38,104,138]){
    const endplate=z===138;
    const rib=span(16).map(t=>{
      const x=endplate?907+76*t:917+41*t;
      const y=endplate?176.5+27.5*t:179+8*t;
      const base=171+.17*Math.max(0,938-x)+.77*Math.max(0,x-944);
      return [[-1.4,base],[-1.2,y-.7],[-.6,y],[.6,y],[1.2,y-.7],[1.4,base]]
        .map(([d,h])=>[x,h,s*(z+d)]);
    });
    body.ribbon(rib,s,38);
    for(const i of [0,-1])body.sheet([rib.at(i).slice(0,3),rib.at(i).slice(3).reverse()],[i?1:-1,0,0]);
  }
}
