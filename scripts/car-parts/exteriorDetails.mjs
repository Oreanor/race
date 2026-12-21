// Axial sections, from the mounting shoulder to the centre of the lens.
// A constant radius with changing x makes a tube with a real internal wall.
const steps=n=>Array.from({length:n+1},(_,i)=>i/n);
const circle=steps(40).map(t=>[Math.cos(t*2*Math.PI),Math.sin(t*2*Math.PI)]);
function lathe(body,y,z,profile,dir=1){
  const ring=([x,r])=>circle.map(([a,b])=>[x,y+r*a,z+r*b]);
  body.ribbon(profile.map(ring),dir,34);
}
function lens(body,x,y,z,r,dir=1,stem=1){
  const section=[[-stem,1],[-.18,1],[-.05,.98],[0,.92],[0,.84],[-.09,.81],
    [-.09,.78],[.01,.70],[.11,.56],[.19,.39],[.24,.2],[.255,0]];
  lathe(body,y,z,section.map(([d,k])=>[x+dir*r*d,r*k]),dir);
}
function bore(body,y,z,r,x,dir){
  body.cutVolume(([u])=>dir*(u-x),...circle.slice(1).map(([a,b])=>
    ([,v,w])=>r-(v-y)*a-(w-z)*b));
}

// The grille ended in mid-air at both corners. Keep the middle mesh
// and turn the two cheeks from its edge back to the wheel opening.
function lowerValance(body){
  const half=105,depth=z=>50+.0012*z*z;
  const rows=[[33,35,185,88],[35,37,185,88],[37,39,186,89],[40,41,188,90],
    [44,43,189,92],[50,46,190,95],[60,47,192,99],[66,47,193,102],
    [69,48,193,104],[72,50,194,106],[74,52,194,107]];
  for(const s of [-1,1]){
    body.cutVolume(([x])=>127-x,([,y])=>y-34.4,([,y])=>70-y,([,,z])=>s*z-half);
    const lines=rows.map(([y,x,outer,back])=>{
      const start=102+3*clamp01((y-39)/27);
      const row=[[depth(half)+2,y,half-1],[depth(half)-4,y,start],
        [x+3,y,start],[x,y,start+1],[x-.4,y,start+3]];
      for(let j=1;j<=16;j++){
        const t=j/16;
        const cove=4*Math.sin(Math.PI*clamp01((y-37)/34))**2*Math.sin(Math.PI*t)**2;
        row.push([x+(back-x)*(.62*t+.38*t*t)+cove,y,start+3+(outer-start-10)*t]);
      }
      row.push([back+5,y,outer-3.5],[back+11,y,outer-.9],[back+17,y,outer],[123,y,outer],[126,y,outer-3],[126,y,111]);
      return row.map(([a,b,c])=>[a,b,s*c]);
    });
    body.ribbon(lines,s,39);
    for(const k of [0,-1]){
      const row=lines.at(k).slice(3);
      body.sheet([row,row.map(([x,y,z])=>[Math.min(126,x+16),y+(k?2:-2),z-s*6])],[0,k?1:-1,0]);
    }
  }
  // Turn the bottom of the mesh into the rolled splitter.
  const across=steps(32).map(t=>210*t-105);
  body.sheet([[32,-23],[35,-18],[38,-8],[40,0],[40.6,0]].map(([y,d])=>
    across.map(z=>[depth(z)+d,y,z])),[-1,1,0]);
}

export function mustangDetails(body){
  lowerValance(body);
  for(const s of [-1,1]){
    // The lip over the light rolls back from the hood towards the lens.
    // Regularise the folded triangles without shifting the projector.
    for(const i of new Set(body.index)){
      const [x,y,a]=body.at(i),z=s*a;
      if(y<122||y>137||z<108||z>155)continue;
      const t=clamp01((y-126)/7),u=(z-108)/47;
      const depth=53+63*u-(1.4+22*u)*t;
      if(Math.abs(x-depth)>10)continue;
      const blend=clamp01(Math.min(y-122,137-y,z-108,155-z)/4);
      body.position[3*i]+=blend*(depth-x);
      const n=[-1,t>0&&t<1?-(1.4+22*u)/7:0,s*(63-22*t)/47];
      if(blend>.65){
        body.normal.splice(3*i,3,...n.map(k=>k/Math.hypot(...n)));
        body.fixed.add(i);
      }
    }
    bore(body,117,s*158,12.7,126,-1);
    lens(body,96,117,s*158,13.3,-1,2.4);
    // Replace both broken trumpets and their shared collapsed surround.
    body.cutVolume(([x])=>x-930,([,y])=>y-24,([,y])=>53-y,([,,z])=>s*z-86,([,,z])=>139-s*z);
    for(const z of [99.25,125.75]){
      const row=(x,r,rect=false)=>circle.map(([a,b])=>{
        const k=rect?Math.min(14.5/Math.abs(a),13.25/Math.abs(b)):r;
        return [x,38.5+a*k,s*(z+b*k)];
      });
      const rim=row(969,0,true);
      body.sheet([row(930,0,true),rim],[1,0,0]);
      body.sheet([rim,row(969,12.7)],[1,0,0]);
      body.sheet([row(969,12.7),row(967,12.3),row(943,12.3)],[1,0,0]);
      lathe(body,38.5,s*z,[[937,11.8],[982,11.8],[984,11.5],[984,10.1],[982,9.7],
        [939,9.7],[936,9.4],[936,.01]]);
    }
  }
}

export function removeSidePipes(body){
  for(const s of [-1,1]){
    body.cutVolume(([x])=>x-594,([x])=>688-x,([,y])=>26-y,([,,z])=>s*z-132);
    const line=x=>[[130,22],[149,22],[165,22],[170,22],[173,25],[174,28]].map(([z,y])=>[x,y,s*z]);
    body.sheet([line(594),line(688)],[0,-1,s]);
  }
}

// Restore the common tangent at the centre of the Supra windscreen.
// The scan folds up by two units within a single triangle on the seam.
export function supraScreen(body){
  for(const i of new Set(body.index)){
    const [x,y,z]=body.at(i);
    if(x<355||x>450||Math.abs(z)>63||y<165)continue;
    const h=156.75+.544*(x-327.37)-.0011*z*z;
    if(Math.abs(y-h)>4)continue;
    const n=[-.544,1,.0022*z];
    body.position[3*i+1]=h;
    body.normal.splice(3*i,3,...n.map(v=>v/Math.hypot(...n)));
    body.fixed.add(i);
  }
}

// Re-form the whole louvred panel in the C pillar. Cuts and stamping
// share the same oblique coordinates and the flutes die into the skin.
export function fastbackVents(body){
  const sill=182,top=x=>232-.324*(x-655);
  const width=(x,y)=>165-.357*(y-181)-.00081*(x-668)**2-.00145*(x-660)*(y-181);
  const edges=[([x])=>x-655,([x])=>769-x,([,y])=>y-sill,([x,y])=>top(x)-y];
  for(const s of [-1,1]){
    body.cutVolume(...edges,([,,z])=>s*z-131);
    for(const i of new Set(body.index)){
      const p=body.at(i),[x,y,z]=p;
      if(s*z<136||s*z>168||y<181||x<653||x>774||y>top(x)+5)continue;
      const blend=clamp01(1+Math.min(...edges.map(f=>f(p)))/4);
      body.position[3*i+2]+=blend*(s*width(x,y)-z);
    }
    const rows=[0,.05,.1,.15,.37,.62,.85,.9,.95,1].map(t=>{
      const line=[];
      const point=(x,d=0)=>{
        const y=sill+t*(top(x)-sill);
        const fade=clamp01(Math.min(t,1-t)/.15)*clamp01((y-sill-1)/3);
        line.push([x,y,s*(width(x,y)+d*fade)]);
      };
      point(655);
      for(let j=0;j<6;j++){
        const x=658+j*16.5+9*t;
        for(const [u,d] of [[0,0],[2,.12],[11,2.1],[12,2],[13,-1.7],[15,0]])point(x+u,d);
      }
      point(769);
      return line;
    });
    body.ribbon(rows,s,38);
  }
}

// Keep the ground edge and splitter outline. Lift the mounting flange
// progressively towards the wheel where the air dam turns up.
export function diaboroSplitter(body){
  for(const {low,high,triangles} of body.pieces()){
    if(low[0]>1 || high[0]>190 || high[1]>29 || high[2]-low[2]<350)continue;
    const vertices=new Set();
    for(const t of triangles)for(let k=0;k<3;k++)vertices.add(body.index[3*t+k]);
    for(const i of vertices){
      const [x,y,z]=body.at(i);
      const outer=clamp01((Math.abs(z)-120)/45);
      const lift=4+outer*(1+6*clamp01((x-82)/94));
      body.position[3*i+1]+=lift*clamp01((y-5)/16);
    }
  }
}

// Recessed headlamps under the sloping front wings. Keep the four
// junctions on the original wing and roll the opening into each bowl.
export function gtLamps(body){
  const skin=(y,z)=>{
    const t=(y-72)/49, u=(z-96)/94;
    const bottom=14+18*u+39*u*u+39*u**4,top=150-89*u+75*u*u;
    return bottom+(top-bottom)*t-(13-3*u+14*u*(1-u))*4*t*(1-t);
  };
  for(const s of [-1,1]){
    const depth=([x,y,z])=>94+1.43*(y-72)+.29*(z*s-96)-x;
    body.cutVolume(depth,([x])=>165-x,([,y])=>y-72,([,y])=>121-y,
      ([,,z])=>s*z-96,([,,z])=>190-s*z);
    const angles=steps(48).map(t=>2*Math.PI*t);
    const boundary=[[],[],[],[]];
    // Include all perimeter vertices. Between them the new edge must
    // follow the actual chords of the adjacent triangles, even on a curve.
    for(const i of new Set(body.index)){
      const [x,y,a]=body.at(i),z=s*a;
      if(x>164.9||depth([x,y,a])<.01||z<95.99||z>190.01||y<71.99||y>121.01)continue;
      if(x>skin(y,z)+7)continue;
      body.position[3*i]=skin(y,z);
      if(Math.abs(y-72)<.01)boundary[0].push(z);
      if(Math.abs(y-121)<.01)boundary[1].push(z);
      if(Math.abs(z-96)<.01)boundary[2].push(y);
      if(Math.abs(z-190)<.01)boundary[3].push(y);
      const angle=Math.atan2((y-96.5)/24.5,(z-143)/47);
      angles.push(angle<0?angle+2*Math.PI:angle);
    }
    for(let i=0;i<4;i++){
      boundary[i].push(...(i<2?[96,190]:[72,121]));
      boundary[i].sort((a,b)=>a-b);
    }
    const seam=(y,z)=>{
      const i=y<72.01?0:y>120.99?1:z<96.01?2:3;
      const points=boundary[i],v=i<2?z:y;
      const j=points.findIndex(q=>q>=v);
      if(j<=0)return skin(y,z);
      const a=points[j-1],b=points[j],at=q=>i<2?skin(y,q):skin(q,z);
      return at(a)+(at(b)-at(a))*(v-a)/(b-a);
    };
    const rows=[...new Set(angles)].sort((a,b)=>a-b).map(angle=>{
      const a=Math.cos(angle),b=Math.sin(angle);
      const edge=(w,h,p,d)=>{
        const k=p?(Math.abs(a)**p+Math.abs(b)**p)**(-1/p):1/Math.max(Math.abs(a),Math.abs(b));
        const z=143+w*k*a, y=96.5+h*k*b;
        return [p?skin(y,z)+d:seam(y,z),y,s*z];
      };
      const row=[edge(47,24.5,0,0),edge(42,22,6,0),edge(40,21,5,.25),edge(39,20.5,5,1.3)];
      for(const [r,d] of [[31,6],[30,5],[29,2.1],[28,1.6],[26.5,1.6],[25.5,3],[24,3],
        [23,1.9],[20,.1],[14,-1.7],[8,-2.5],[3,-2.9],[0,-3]]){
        const z=146+r*a,y=98+r*b/1.7;
        row.push([106+.77*(y-98)+.1*(z-146)+d,y,s*z]);
      }
      return row;
    });
    body.ribbon(rows,-s,38);
    bore(body,44,135*s,16.9,74,-1);
    lens(body,47,44,135*s,17.4,-1,1.65);
  }
}

export function tudorGrille(body){
  body.dropPieces(({low,high})=>low[0]>112&&high[0]<121&&low[1]<55&&high[1]>237);
  // Remove the remains of the folded bars while keeping the headlamp stay.
  body.cutVolume(([x])=>x-104,([x])=>128-x,([,y])=>y-55,([,y])=>248-y,
    ([,,z])=>z+50,([,,z])=>50-z);
  const height=z=>249-.0056*z*z;
  const edge=steps(32).map(t=>100*t-50);
  body.sheet([55,94,163,219,249].map(h=>edge.map(z=>[120,Math.min(h,height(z)),z])),[-1,0,0]);
  for(let i=-7;i<=7;i++){
    const z=i*6.5;
    body.bar([119.7,56,z],[119.7,height(z)-1,z],[-1,0,0],3.1,5,8);
  }
  body.sheet([[120,0],[111,0],[107,1],[108,4],[114,5],[131,6]].map(([x,h])=>edge.map(z=>[x,height(z)+h,z])),[-1,1,0]);
  for(const s of [-1,1])body.bar([118,55,s*50],[118,height(50),s*50],[-1,0,0],5,6,8);
}

export function ambulanceDetails(body){
  // The crest lights and the two pairs in the fins were separate faceted
  // scan fragments. Rebuild them concentrically with the cast bezels.
  body.dropPieces(({low,high})=>low[0]>850&&high[0]<999&&low[1]>103&&high[1]<125);
  for(const s of [-1,1]){
    body.cutVolume(([x])=>x-952,([,y])=>y-206,([,,z])=>s*z-52,([,,z])=>107-s*z);
    lens(body,967,222,s*80,14,1,1.8);
    for(const z of [135,155]){
      lathe(body,114,s*z,[[933,8.5],[969,8.5],[973,8.2],[974,7.8],[974,7],[973,6.6],
        [979,6.45],[986,5.8],[992,4.2],[995,2.2],[996,.01]]);
    }
    for(const [y,z,r,x] of [[56,150,17.4,999],[27,130,13,995]]){
      bore(body,y,s*z,r+1.6,x-27,1);
      lathe(body,y,s*z,[[x-31,r+3],[x-11,r+3],[x-6,r+1.8],[x-5,r*.95],[x-8,r*.85]]);
      lens(body,x-2,y,s*z,r,1,1.8);
    }
  }
  ambulanceFront(body);
  ambulanceCrest(body);
}

// The shallow V bridges the upper grille between the inner headlights.
// Follow the bow of the vertical teeth and seat the back on each one.
function ambulanceCrest(body){
  const grille=z=>26+.00118*z*z;
  const centre=78.5,shield=79.5;
  for(const s of [-1,1]){
    const arm=steps(24).map(t=>{
      const z=98*t,h=centre+t*5.7,w=2.05-1.25*t*t;
      return [[-w,5],[-w,-1.4],[-w*.57,-2.35],[w*.32,-2.8],[w,-1.6],[w,5]].map(([dy,dx])=>
        [grille(z)+dx,h+dy,s*z]);
    });
    body.ribbon(arm,-s,31);
    body.sheet(arm.map(r=>[r[0],r.at(-1)]),[1,0,0]);
    const tip=arm.at(-1);
    body.sheet([tip.slice(0,3),tip.slice(3).reverse()],[0,0,s]);
  }
  // The shield stands proud of both arms. Only its back enters the V.
  const outline=[[0,-5.7],[5,-3.3],[6.4,-1],[7,4.7],[0,4],[-7,4.7],[-6.4,-1],[-5,-3.3],[0,-5.7]];
  const rings=[[1,3],[1,-1.6],[.92,-2.5],[.81,-2.5],[.76,-1.8],[.001,-1.8]];
  for(let i=1;i<outline.length;i++){
    body.sheet(rings.map(([r,d])=>outline.slice(i-1,i+1).map(([z,h])=>{
      return [grille(z*r)-3.6+d,shield+h*r,z*r];
    })),[-1,0,0]);
  }
  const back=outline.map(([z,h])=>[grille(z)-.6,shield+h,z]);
  const cap=back.push([grille(0)-.6,shield,0])-1;
  body.add(back,back.map(()=>[1,0,0]),outline.slice(1).flatMap((_,i)=>[cap,i+1,i]));
}

function ambulanceFront(body){
  body.cutVolume(([x])=>70-x);
  for(const i of new Set(body.index)){
    const [x,y,z]=body.at(i),w=Math.abs(z);
    if(Math.abs(x-70)>.025)continue;
    if(y>115 && w<171){
      const t=(w-105)/66;
      body.position[3*i+1]=w<=105 ? 131-9*(w/105)**2 : 122-3*t+4*Math.sin(Math.PI*t);
    }else if(w>167 && y>65 && y<117)body.position[3*i+2]=Math.sign(z)*175;
  }
  const front=[-1,0,0],zs=steps(36).map(t=>t*2-1);
  // Upper lip, inset grille, lower lip and bumper share the centre bow.
  const row=([x,y,w,bow=10,h=0])=>zs.map(t=>[x+bow*t*t,y-h*t*t,w*t]);
  const band=lines=>body.sheet(lines.map(row),front);
  band([[70,131,105,0,9],[53,129,105,6,8],[36,124,105,10,7],[25,117,105,13,5],
    [21,110,105,13,4],[22,104,105,13,3],[29,99,105,13,2],[36,96,105,13,1],
    [40,92,105,13],[40,36,105,13],[53,28,105,13]]);
  for(let i=-8;i<=8;i++){
    const z=i*12,x=39+.00118*z*z;
    body.bar([x,35,z],[x,93,z],front,3.8,10,8);
  }
  for(const y of [44,55,66,72,88]){
    body.rail(row([34,y,104,12]),front,2.4,4,6);
  }
  band([[40,94,106,13],[27,94,106,13],[25,92,106,13],[26,89,106,13],[40,89,106,13]]);
  band([[57,34,168,10],[23,40,168,12],[13,39,168,12],[9,36,168,12],[8,29,168,12],
    [9,20,168,12],[15,14,166,12],[30,10,162,12],[70,10,160,0]]);
  band([[63,63,172,6],[24,63,172,13],[20,61,172,13],[20,57,172,13],[24,55,172,13],[70,55,172,0]]);
  for(const s of [-1,1]){
    const make=([x,y,w,h])=>steps(14).map(t=>[x,y+(h-y)*t+4*Math.sin(Math.PI*t),s*(105+(w-1)*t)]);
    const wing=[[70,122,67,119],[59,121,67,118],[46,117,67,115],[36,112,67,109],
      [30,107,67,104],[29,103,67,100],[36,99,67,97],[47,97,67,95],
      [47,57,67,57],[70,55,67,55]];
    const hood=[[70,122],[59,121],[46,117],[38,112],[34,106],[35,101],[42,97],[49,95],[53,57],[70,55]];
    const rows=wing.map((v,i)=>{
      const line=make(v);
      const [x,h]=hood[i];
      line[0]=[x,h,s*105];
      return line;
    });
    body.sheet(rows,[-1,1,0]);
    const inner=rows.map(r=>r[0]);
    body.sheet([inner,inner.map(([x,h,z])=>[x+4,h-4,z-4*s])],[0,.5,-s]);
    const cheek=wing.slice(0,-1).map(([x,,,h])=>[x,h]);
    body.sheet(cheek.map(([x,y])=>[[x,y,s*171],[x+2,y-1,s*174],[70,y,s*175]]),[0,0,s]);
    for(const z of [121,155])lens(body,32,82,s*z,16.9,-1,1.1);
    for(const z of [126,156])lens(body,4,28,s*z,14.4,-1,2.6);
    body.sheet([[37,40],[50,41],[70,42]].map(([x,y])=>[[x,y,s*102],[x,y,s*164]]),[0,1,0]);
    body.sheet([[37,40],[37,55]].map(([x,y])=>[[x,y,s*102],[x,y,s*164]]),[-1,0,0]);
    body.sheet([[19,39],[15,34],[13,24],[19,15],[31,11]].map(([x,y])=>[[x+11,y,s*166],[x+21,y,s*169],[70,y,s*169]]),[0,0,s]);
  }
  band([[11,41,33,0],[1,41,33,0],[0,39,33,0],[0,8,33,0],[2,6,33,0],[35,6,33,0]]);
}
// Preserve the Beetle's drooping front wing. Cut into the wheel tub
// as well as the lip so the wall has no scan fragments behind it.
export function beetleWells(body){
  rearBeetleWells(body);
  const angles=steps(54).map(t=>(6+190*t)*Math.PI/180);
  for(const s of [-1,1]){
    const x=183,y=48;
    const point=(a,r,z)=>[x-r*Math.cos(a),y+r*Math.sin(a),s*z];
    body.cutVolume(([,,z])=>s*z-94,([,y])=>y-16,([u,v])=>v-59+.24*(u-68),
      ...angles.map(a=>([u,v])=>113.7+(u-x)*Math.cos(a)-(v-y)*Math.sin(a)));
    body.cutVolume(([,,z])=>s*z-82,([u])=>u-77,([u])=>281-u,([,v])=>63-v,([,,z])=>171-s*z);
    const shape=a=>201+5*Math.cos(a)-3*Math.sin(a)**2
      -19*clamp01(1-(a-angles[0])/.16)**2
      -5*clamp01(1-(angles.at(-1)-a)/.16)**2;
    const rows=angles.map(a=>{
      const w=shape(a);
      return [[106,94],[105,159],[105,w-5],[106,w-1],[108,w],[111,w+.3],[114,w],[118,w-1],[122,w-4]].map(([r,z])=>point(a,r,z));
    });
    for(const i of new Set(body.index)){
      const [u,v,z]=body.at(i),r=Math.hypot(u-x,v-y);
      if(r<112||r>128||s*z<182||v<17||v-59+.24*(u-68)<-1)continue;
      const angle=Math.atan2(v-y,x-u),a=angle<0?angle+2*Math.PI:angle,blend=clamp01((128-r)/11);
      const w=shape(a)-.059*Math.max(0,r-114)**2;
      body.position[3*i+2]+=blend*(s*w-z);
    }
    body.ribbon(rows,-s,37);
    const liner=angles.map(a=>[point(a,106,94),[x-106*Math.cos(a),13,94*s]]);
    body.sheet(liner,[0,0,s]);
    // Turn the two ends of the lip back into the wing.
    for(const k of [0,-1]){
      const row=rows.at(k),end=row.map(([u,v,z],i)=>{
        const t=i/(row.length-1);
        return k===0?[u-2-4*t,v-4,s*(Math.abs(z)-15*t)] : [u+1,v-2,z-s*8*t];
      });
      body.sheet([row,end],[0,-1,s]);
    }
    body.sheet([[point(angles[0],106,94),point(angles[0],106,shape(angles[0])-5)],
      [[77,13,s*94],[77,21,s*111]]],[-1,0,s]);
  }
}

// The rear wing is taller at the crown and ends higher at the bumper.
// Remove the second, pinched arch inside the original lip as well.
function rearBeetleWells(body){
  const angles=steps(54).map(t=>(-9+182*t)*Math.PI/180);
  const width=a=>209.6+1.9*Math.cos(a)-10*clamp01(1-(a-angles[0])/.19)**2
    -9*clamp01(1-(angles.at(-1)-a)/.2)**2;
  for(const s of [-1,1]){
    const point=(a,r,z)=>[784-r*Math.cos(a),47+1.055*r*Math.sin(a),s*z];
    body.cutVolume(([,,z])=>s*z-99,([,y])=>y-12,
      ...angles.map(a=>([x,y])=>116.6+(x-784)*Math.cos(a)-(y-47)*Math.sin(a)/1.055),
      ([x,y])=>y-27-.15*(x-669));
    body.cutVolume(([,,z])=>s*z-99,([,,z])=>169-s*z,([x])=>x-677,([x])=>890-x,([,y])=>65-y);
    for(const i of new Set(body.index)){
      const [x,y,z]=body.at(i),r=Math.hypot(x-784,(y-47)/1.055);
      if(r<115||r>128||s*z<181||y<26+.15*(x-669))continue;
      const a=Math.atan2((y-47)/1.055,784-x);
      const w=width(a)-.033*(r-117)**2;
      const blend=clamp01((128-r)/10);
      body.position[3*i+2]+=blend*(s*w-z);
      const slope=.066*(r-117);
      const n=[-slope*Math.cos(a),slope*Math.sin(a)/1.055,s];
      const normal=n.map((k,j)=>k*blend+(1-blend)*body.normal[3*i+j]);
      body.normal.splice(3*i,3,...normal.map(k=>k/Math.hypot(...normal)));
      body.fixed.add(i);
    }
    const rows=angles.map(a=>{
      const w=width(a);
      return [[110,99],[110,160],[110,w-6],[110.7,w-2],[112,w-.45],[114,w],[117,w],[121,w-.55]]
        .map(([r,z])=>point(a,r,z));
    });
    body.ribbon(rows,-s,38);
    // Follow the step in the floor behind the axle. Fold the inner edge
    // inward so the well meets the floor even from below.
    const floor=x=>8+10*clamp01((703-x)/10)+21*clamp01((x-861)/19);
    const inner=rows.map(([[x,y,z]])=>[x,floor(x),z]);
    body.sheet(rows.map(([p],i)=>[inner[i],p]),[0,0,s]);
    body.sheet([inner,inner.map(([x,y])=>[x,y+2,83*s])],[0,-1,s]);
    for(const k of [0,-1]){
      const row=rows.at(k);
      body.sheet([row,row.map(([x,y,z])=>[x+(k?2:-2),y-(k?4:3),z-8*s])],[0,-1,s]);
    }
  }
}
function clamp01(t){return Math.max(0,Math.min(1,t));}

