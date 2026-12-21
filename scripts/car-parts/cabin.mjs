import { zxEdge, zxFlank, zxTail, zxSection } from './datsunHatch.mjs';
import { cabins } from './cabinSections.mjs';

const mix=(a,b,t)=>a.map((v,i)=>v+(b[i]-v)*t);

const grid=n=>Array.from({length:n+1},(_,i)=>i/n);

const across=grid(40).map(t=>Math.sin((t-.5)*Math.PI));
// The last section of the hatch meets the surviving quarter at these
// measured points, ordered outwards from the centre of the deck.
const quarters={
  'audi-quattro-87':[[0,207],[94,205.5],[136,206],[151,205],[158,198],[163,184],[169,170]],
  'vw-passat-b3':[[0,209],[140,209],[164,208],[170,207],[174,202],[178,190],[181,181]],
  'mustang-2018':[[124,198],[133,191],[143,184],[153,178],[162,171],[174,164]],
};
function projectSection(point,section){
  const [x,y,z]=point,w=Math.abs(z);
  let nearest=Infinity,result;
  for(let i=1;i<section.length;i++){
    const [a,b]=section[i-1],[u,v]=section[i],dx=u-a,dy=v-b;
    const t=Math.max(0,Math.min(1,((w-a)*dx+(y-b)*dy)/(dx*dx+dy*dy)));
    const [target,h]=mix([a,b],[u,v],t),delta=Math.hypot(w-target,y-h);
    if(delta<nearest){
      nearest=delta;
      result=[x,h,Math.sign(z)*target];
    }
  }
  return nearest<12?result:point;
}
const sample=(row,t,wrap=0)=>{
  const [x,y,u,h,w]=row;
  return [x+(u-x)*((1-wrap)*t*t+wrap*t**8),y+(h-y)*t*t,w*t];
};

// Keep the original cut edges of the bonnet and waist as anchors.
// The body and glazing are different materials but share rim vertices.
function trim(body,spec){
  const [start,end,base]=spec.cut;
  const keep=new Set(), fittings=[];
  for(const p of body.pieces()){
    if(p.low[0]>655 && p.high[0]<823 && p.low[1]>180 && p.high[1]>270 && p.high[1]<295 && p.high[2]-p.low[2]<55)continue;
    if(p.triangles.size>2000 || p.low[1]<base && p.high[1]>base+36 && p.high[0]-p.low[0]>160)continue;
    if(p.low[1]>base+2 && p.low[0]>start && p.high[0]<end &&  p.high[1]<spec.roof[0][1] &&
        p.high[2]-p.low[2]<30 && Math.abs(p.low[2])<spec.depth(p.low[0],base)+2 && p.high[1]-p.low[1]>25)continue;
    for(const t of p.triangles)keep.add(t);
  }
  body.filter((a,b,c,t)=>{
    if(!keep.has(t))return true;
    fittings.push(...body.index.slice(t*3,t*3+3));
    return false;
  });
  body.cutVolume(([x])=>x-start,([x])=>end-x,([,y])=>y-base,
    ([,,z])=>spec.limit-Math.abs(z));
  const edges=[[],[],[],[]];
  for(let i=0;i<body.index.length;i+=3)for(let k=0;k<3;k++){
    const a=body.at(body.index[i+k]),b=body.at(body.index[i+(k+1)%3]);
    for(const [j,d] of [start,end,base,base].entries()){
      const axis=j>=2?1:0;
      if(Math.abs(a[axis]-d)<.03&&Math.abs(b[axis]-d)<.03)edges[j].push([a,b]);
    }
  }
  body.index.push(...fittings);
  return (j,t,fallback)=>{
    const axis=j===2?0:2, target=j===2?2:j===3?0:1;
    let best=-Infinity;
    for(const [a,b] of edges[j]){
      if((a[axis]-t)*(b[axis]-t)>0||a[axis]===b[axis])continue;
      const d=mix(a,b,(t-a[axis])/(b[axis]-a[axis]))[target];
      if(d>best&&Math.abs(d-fallback)<28)best=d;
    }
    return isFinite(best)?best:fallback;
  };
}

function pane(body,geometry,rows,flip=false){
  const tri=[],w=rows[0].length;
  for(let j=1;j<rows.length;j++)for(let i=1;i<w;i++){
    const k=j*w+i;
    tri.push(k-w-1,k-w,k,k-w-1,k,k-1);
  }
  return geometry(body,rows.flat(),flip?tri.reverse():tri);
}

export function buildCabin(body,name,geometry){
  const spec=cabins[name];
  if(!spec)return;
  const {front,back,roof,depth,sill,posts,cut}=spec;
  if(name==='audi-quattro-87'){
    body.dropPieces(p=>p.low[0]>740 && p.high[0]<925 && p.low[1]>177 && p.high[1]<200);
  }
  const zx=name==='datsun-280zx-turbo';
  // Remove old pillar and lip fittings, leaving the door mirrors.
  if(zx)body.dropPieces(({low})=>low[0]>590 && low[1]>cut[2]);
  const cutEdge=trim(body,{...spec,limit:spec.limit??350}),panes=[];
  const edge=zx?zxEdge(body,cutEdge,mix(...back,.13)[0]):cutEdge;
  const startOfCab=body.position.length/3;
  const landings=[];
  const section=quarters[name];
  if(section){
    for(const i of new Set(body.index)){
      const p=body.at(i);
      if(Math.abs(p[0]-cut[1])<.03 && p[1]>=cut[2]-.01){
        body.position.splice(3*i,3,...projectSection(p,section));
      }
    }
  }
  const point=(x,y,s,d=0)=>[x,y,s*(depth(x,y)+d)];
  const stations=[];
  function screen(pair,dir){
    const ts=[0,.012,.035,.075,.13,.23,.36,.5,.64,.77,.87,.925,.965,.988,1];
    if(zx && dir>0){
      for(const x of [761,776,781,784,787,793,801,813])ts.push((pair[0][0]-x)/(pair[0][0]-pair[1][0]));
      ts.sort((a,b)=>a-b);
    }
    const rows=ts.map(t=>{
      const r=mix(...pair,t);
      return zx && dir>0 ? zxSection(r,true) : r;
    });
    const shape=rows.map((r,i)=>{
      const d=Math.min(ts[i],1-ts[i])*(pair[1][1]-pair[0][1]);
      const radius=spec.round??7;
      const inset=radius-Math.sqrt(radius**2-Math.max(0,radius-d)**2);
      return across.map(q=>sample(r,q*(1-inset/r[4]),dir<0?spec.wrap:0));
    });
    const rim=shape.map((line,i)=>line.map(([x,y,z],j)=>{
      const w=z/rows[i][4];
      return [x+dir*1.35*(1-w*w),y+1.25,z+1.55*w];
    }));
    panes.push(pane(body,geometry,shape,dir>0));
    for(const j of [0,shape.length-1]){
      body.sheet([shape[j],rim[j]],[dir*(j?1:-1),j?-1:1,0]);
    }
    for(const j of [0,across.length-1]){
      body.sheet([shape.map(r=>r[j]),rim.map(r=>r[j])],[0,0,j?-1:1]);
    }
    return rows.map((r,i)=>({r,line:rim[i]}));
  }
  stations.push(...screen(front,-1));
  const top=(zx?roof.map(row=>zxSection(row)):roof).map(r=>({r,line:across.map(t=>sample(r,t))}));
  const aft=back?screen(back,1).reverse():[];
  body.sheet([stations.at(-1),...top,...aft.slice(0,1)].map(p=>p.line),[0,1,0]);
  stations.push(...top,...aft);
  if(!back){
    const row=stations.at(-1).line;
    body.sheet([row,row.map(([x,y,z])=>[x+3,y-3,z])],[1,1,0]);
  }
  for(const s of [-1,1]){
    const side=stations.map(({r:[,,,,,x,h]})=>{
      const low=spec.belt?.(x)??sill;
      return grid(8).map(t=>point(x,low+(h-low)*t,s));
    });
    if(!zx)panes.push(pane(body,geometry,side,s<0));
    // Roll the outer corner from the screen to the door glass in one
    // continuous strip. The return is part of the post, with no second rail.
    const post=stations.map(({r:[,,,,,x,h],line},i)=>{
      const a=line.at(s>0?-1:0),b=side[i].at(-1);
      const width=Math.abs(x-a[0]), height=Math.max(0,a[1]-h);
      const end=point(x,h,s,3.8);
      const control=[a[0]+(x-a[0])*.25,a[1]+Math.min(1,height/10),
        s*(Math.max(Math.abs(a[2]),Math.abs(end[2]))+Math.min(2.6,height*.13+width*.04))];
      const curve=grid(7).map(t=>{
        const p=mix(mix(a,control,t),mix(control,end,t),t);
        if(name==='vaz2108' && i>=stations.length-3){
          const d=depth(p[0],p[1])+3.8;
          p[2]=s*(d+(Math.abs(a[2])-depth(a[0],a[1])-3.8)*(1-t)**4);
        }
        if(name==='ford-32-tudor' && i>stations.length-16){
          const r=t*Math.PI/2;
          p[0]=x+(a[0]-x)*Math.cos(r);
          p[2]=a[2]+(end[2]-a[2])*Math.sin(r);
        }
        return p;
      });
      return [...curve,point(x,h-.7,s,2.7),b];
    });
    if(!zx)body.sheet(post,[0,1,s]);
    const shoulder=side.map(row=>{
      const [x,y,z]=row[0],w=name==='vaz2108'?198.8:edge(2,x,Math.abs(z)+8);
      return [row[0],point(x,y,s,3.2),[x,y-.8,s*(Math.abs(z)+4.4)],
        [x,cut[2],s*w],[x,cut[2]-2,s*(w-1.6)]];
    });
    if(zx){
      const windows=zxFlank(body,side,post,shoulder,s);
      for(const rows of windows)panes.push(pane(body,geometry,rows,s<0));
    }else body.sheet(shoulder,[0,1,s]);
    for(const [start,end,width] of posts){
      const a=stations.findIndex(({r})=>r[5]>=end);
      const p=stations[a-1].r,q=stations[a].r;
      const height=mix(p,q,(end-p[5])/(q[5]-p[5]))[6];
      body.ribbon(grid(9).map(t=>{
        const x=start+(end-start)*t,y=sill+(height-sill)*t;
        return [[-.5,-.4],[-.5,2.5],[-.42,3.9],[.42,3.9],[.5,2.5],[.5,-.4]].map(([k,d])=>point(x+k*width,y,s,d));
      }),s,25);
    }
    // At a partial roof, carry the pillar down into the surviving quarter.
    if(!back && name!=='cadillac-ambulance'){
      const x=cut[1], end=post.at(-1).slice(0,-2), b=shoulder.at(-1);
      const path=[...end,b[1],b[2],b[3]];
      const join=path.map(([u,h,z],i)=>{
        const t=i/(path.length-1);
        const y=path[0][1]+(cut[2]-path[0][1])*t;
        const w=Math.abs(path[0][2])+(Math.abs(b[3][2])-Math.abs(path[0][2]))*t;
        if(section){
          const u=t*(section.length-1),k=Math.min(Math.floor(u),section.length-2);
          const [a,h]=mix(section[k],section[k+1],u-k);
          return [x,h,s*a];
        }
        return [x,y,s*(name==='vaz2108'?Math.min(198.7,depth(x,y)+3.6):w)];
      });
      join[0]=path[0];
      body.sheet([path,join],[0,.2,s]);
      body.sheet([join,join.map(([u,h,z])=>[u+4,h-1,z-s*5])],[1,.2,s]);
    }
    for(const j of back?[0,1]:[0]){
      const k=j?-1:0;
      const outer=[...stations.at(k).line.slice(s>0?20:0,s>0?41:21)];
      if(s<0)outer.reverse();
      if(j && zx){
        zxTail(body,outer,post.at(k),shoulder.at(k),s,edge);
        continue;
      }
      outer.push(...post.at(k).slice(1,-2),...shoulder.at(k).slice(1,4));
      const [x,y,z]=outer.at(-1),u=cut[j],w=edge(2,u,Math.abs(z));
      const deck=outer.map((p,i)=>{
        if(j && (spec.verticalTail || name==='vw-bug')){
          if(i<=20){
            const a=p[2];
            if(spec.verticalTail)return [edge(3,a,929-5*(a/96)**2),cut[2],a];
            return [852,edge(1,a,253-.0028*a*a),a];
          }
          const t=(i-20)/(outer.length-21);
          const v=spec.verticalTail ? x+(924-x)*Math.cos(Math.min(1,(i-20)/7)*Math.PI/2) : 852-(852-x)*t**1.7;
          const radius=spec.verticalTail ? 163-65*(1-t)**3 : 155-53*(1-t)**2;
          return [v,cut[2],s*edge(2,v,radius)];
        }
        if(j && section){
          // Corresponding samples of the crown and outer turn run down
          // to the sill on both sides of the patch. No fan at the corner.
          const outerKnot=1;
          if(i<=18){
            const a=section[outerKnot][0]*Math.sin(i*Math.PI/44)/Math.sin(18*Math.PI/44);
            const h=edge(j,s*a,section[outerKnot][1]);
            return projectSection([u,h,s*a],section);
          }
          const t=outerKnot+(section.length-1-outerKnot)*(i-18)/(outer.length-19);
          const k=Math.min(section.length-2,Math.floor(t));
          const [a,h]=mix(section[k],section[k+1],t-k);
          return [u,h,s*a];
        }
        if(i>20){
          const t=(i-20)/(outer.length-21),v=u+t*(x-u);
          return [v,cut[2],s*edge(2,v,w+(Math.abs(z)-w)*t)];
        }
        const a=s*w*Math.abs(across[20+i]);
        return [u,i===20?cut[2]:edge(j,a,outer[0][1]-5-7*(a/w)**2),a];
      });
      if(j && section){
        const patch=grid(10).map(t=>outer.map((p,i)=>{
          const q=mix(p,deck[i],t);
          if(i===outer.length-1)q[2]=s*edge(2,q[0],Math.abs(q[2]));
          return q;
        }));
        const first=body.position.length/3+10*deck.length;
        body.sheet(patch,[1,1,s*.3]);
        landings.push({s,first,count:deck.length});
      }else{
        deck[deck.length-1]=outer.at(-1);
        body.sheet([deck,outer],[j?1:-1,1,s*.3]);
      }
      if(!(j && section))body.sheet([deck,deck.map(([a,b,c])=>[a+(j?-1:1),b-4,c*.992])],[j?1:-1,0,s]);
      const corners=[...side.at(k),...post.at(k).slice(-3,-1).reverse(),shoulder.at(k)[1],shoulder.at(k)[0]];
      body.sheet([corners,corners.map(p=>mix([x,sill+1.5,s*(Math.abs(z)-3)],p,.04))],[j?1:-1,0,s]);
    }
  }
  // Match the flank curvature at the base of each rear post. The
  // transverse section rolls out to a flat deck on the saloon.
  if(section && back){
    const audi=name==='audi-quattro-87';
    const start=back[0][5],end=cut[1],floor=cut[2];
    const contour=(x,h)=>{
      const t=Math.max(0,Math.min(1,(x-start)/(end-start)));
      if(audi)return 166+4*t-.45*h-.0015*h*h;
      return 182.5-1.6*t-.242*h-.003*h*h;
    };
    for(let i=0;i<body.position.length/3;i++){
      const [x,y,z]=body.at(i),w=Math.abs(z),h=y-floor;
      if(x<start-.1||x>end+.1||w<114)continue;
      if(i<startOfCab && (h< -12||h>.05 && Math.abs(x-end)>.1))continue;
      if(i>=startOfCab && h< -2.1)continue;
      const near=Math.max(0,Math.min(1,(x-start)/21,(h+12)/10));
      const shoulder=contour(x,Math.max(0,h));
      const fade=Math.max(0,Math.min(1,((audi?36:28)-h)/8,
        (w-(audi?142:158))/11));
      if(Math.abs(w-shoulder)>26 || Math.abs(w-shoulder)>9 && h< -1 && !audi)continue;
      const weight=audi&&h<=4&&w>139?near:near*fade;
      body.position[3*i+2]=Math.sign(z)*(w+weight*(shoulder-w));
      if(weight>0 && body.normal[3*i+2]*Math.sign(z)>.2){
        const n=[contour(x-1,h)-contour(x,h),contour(x,h-1)-contour(x,h),Math.sign(z)];
        const a=mix(body.normal.slice(3*i,3*i+3),n,weight),r=Math.hypot(...a);
        body.normal.splice(3*i,3,...a.map(v=>v/r));
      }
    }
    // Match old cut vertices to the finished perimeter, including
    // corners between consecutive samples of the return.
    for(const {s,first,count} of landings){
      const section=grid(count-1).map(t=>{
        const [,y,z]=body.at(first+Math.round(t*(count-1)));
        return [s*z,y];
      });
      for(const i of new Set(body.index)){
        if(i>=startOfCab)continue;
        const p=body.at(i);
        if(Math.abs(p[0]-end)<.03 && p[1]>=floor-.01 && s*p[2]>0)
          body.position.splice(3*i,3,...projectSection(p,section));
      }
    }
    if(audi)for(const s of [-1,1]){
      // Restore the entire stamped panel around the vent, which
      // straddles the sill cut. Omit the centre from the grid itself.
      body.cutVolume(([x])=>x-785,([x])=>930-x,([,y])=>y-157,([,y])=>196-y,([,,z])=>s*z-139);
      const width=(x,y)=>contour(x,y-170)+.095*Math.max(0,167-y)**2-.132*Math.max(0,x-end);
      const heights=[157,159,162,165,170,174,176,179,183,187,192,196];
      const at=(u,y,d=0)=>{
        const x=u-.76*(y-162);
        return [x,y,s*(width(x,y)+d)];
      };
      const sideRows=heights.map(y=>{
        const offset=.76*(y-162);
        const row=[785+offset,817,839,868,889+offset,905+offset,917+offset,930+offset];
        return row.map(u=>at(u,y));
      });
      // Follow both long edges into the curved quarter.
      for(const i of new Set(body.index)){
        const [x,y,z]=body.at(i);
        if(x<781||x>935||y<154||y>200||s*z<137||Math.abs(s*z-width(x,y))>14)continue;
        const t=Math.max(0,1-Math.max(0,785-x,x-930,157-y,y-196)/4);
        body.position[i*3+2]+=t*(s*width(x,y)-z);
      }
      body.sheet(sideRows.map(r=>r.slice(0,2)),[0,.4,s]);
      body.sheet(sideRows.map(r=>r.slice(2)),[0,.4,s]);
      body.sheet(sideRows.slice(0,3).map(r=>r.slice(1,3)),[0,.4,s]);
      body.sheet(sideRows.slice(6).map(r=>r.slice(1,3)),[0,.4,s]);
      // Keep the reflection continuous across the cut, including where
      // the old triangles and new rows have different vertex spacing.
      for(const i of new Set(body.index)){
        const [x,y,z]=body.at(i);
        const t=1-Math.max(0,785-x,x-930,157-y,y-196)/8;
        if(t<=0||Math.abs(s*z-width(x,y))>3)continue;
        const n=[width(x-1,y)-width(x+1,y),width(x,y-1)-width(x,y+1),2*s];
        const old=body.normal.slice(i*3,i*3+3);
        if(s*old[2]<.13)continue;
        const v=mix(old,n.map(k=>k/Math.hypot(...n)),t);
        body.normal.splice(3*i,3,...v.map(k=>k/Math.hypot(...v)));
        body.fixed.add(i);
      }
      const loop=[[817,162],[839,162],[839,165],[839,170],[839,174],[839,176],
        [817,176],[817,174],[817,170],[817,165],[817,162]];
      const ring=(scale,d)=>loop.map(([u,h])=>at(828+(u-828)*scale,169+(h-169)*scale,d));
      body.sheet([ring(1,0),ring(.95,-1),ring(.86,-18)],[0,0,s]);
      body.sheet([ring(.86,-18),ring(.001,-18)],[0,0,s]);
      for(const y of [181,185,189,193]){
        const line=grid(15).map(t=>{
          const x=790+(y-181)*.7+104*t;
          const tip=t===0||t===1;
          return [x,y,s*(width(x,y)-(tip?2.45:.5))];
        });
        body.rail(line,[0,0,s],2.4,1.9,6);
      }
    }
  }
  return panes;
}
