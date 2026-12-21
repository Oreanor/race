import { ShapeUtils, Vector2 } from 'three';

// The generated nose, including the fragment of the old cab, is wholly
// separate from the rebuilt saloon and wheel housings in busBody.mjs.
// Use the latter's axis. It is six units to the left of the old scan's.
export function busNose(body) {
  body.dropPieces(({high})=>high[0]<181);
  const mid=-6,front=[-1,0,0];
  // The straight lips at the front of the old wheel wells extended
  // below the new wings. Trim them at the rolled underside.
  body.cutVolume(([x])=>61-x,([,y])=>17.1-y);
  const p=(x,y,z)=>[x,y,z+mid];
  const line=(x,y,w)=>[p(x,y,-w),p(x,y,w)];
  // Bonnet swept back into the cab below both windows.
  const cross=[[55,15],[55,90],[54.8,96],[53.4,99],[50,101],[41,102],
    [28,103.3],[15,104.1],[0,104.4]];
  const outline=[...cross,...cross.slice(0,-1).reverse().map(([z,y])=>[-z,y])];
  body.sheet([[5,0],[10,2],[22,4],[38,6],[54,8],[60,8]].map(([x,h])=>
    outline.map(([z,y])=>p(x,y+h*Math.min(1,(y-15)/70),z))),[0,1,0]);
  body.sheet([line(5,11,55),...cross.slice(1,-1).map(([z,y])=>line(5,y,z))],front);
  body.sheet([[p(5,104.1,-15),p(5,104.1,15)],[p(5,104.4,0),p(5,104.4,0)]],front);
  // Raised surround with real return, vertical bars and a recessed core.
  body.cutVolume(([x])=>12-x,([,y])=>y-17,([,y])=>92-y,
    ([,,z])=>z-mid+49,([,,z])=>49-z+mid);
  body.sheet([line(17,11,54),line(17,97,54)],front);
  const bezel=[];
  for(let k=0;k<4;k++)for(let j=0;j<=6;j++){
    const a=(k+j/6)*Math.PI/2;
    const z=(k===0||k===3)?44:-44,y=k<2?86:23;
    bezel.push([[6,12],[2,12],[.2,11],[0,9],[.6,7.5],[1.6,6],[16,6]]
      .map(([x,r])=>p(x,y+r*Math.sin(a),z+r*Math.cos(a))));
  }
  body.sheet([...bezel,bezel[0]],front);
  for(let i=-9;i<=9;i++){
    const z=i*5.2,w=i===0?2.3:.87;
    body.ribbon([16,93].map(y=>[[14,-w],[5,-w],[4,-.54*w],[4,.54*w],[5,w],[14,w]]
      .map(([x,d])=>p(x,y,z+d))),1,44);
  }
  // The wings meet the wheel housing at its actual circular front edge.
  for (const s of [-1,1]) {
    const wing=(x,y,z)=>p(x,y,z*s);
    const profile=[[53,88],[66,87],[83,85.8],[98,84.6],[105,83],[110,80],[113,75],[114,69]];
    const hood=profile.map(([z,h])=>[wing(44,17,z),wing(24,18,z),wing(18,21,z),
      wing(16,26,z),wing(16,h-9,z),wing(17,h-5,z),wing(20,h-2,z),wing(26,h,z),
      wing(44,h+1,z),wing(65,h+1,z),wing(98,80,z)]);
    // The lower roll faces down and the upper roll faces up. Follow
    // the winding around both instead of flipping the lower normals.
    body.ribbon(hood,-s,78);
    const arch=Array.from({length:13},(_,i)=>{
      const t=3.325-i*1.592/12;
      return [107.3+62.1*Math.cos(t),18+62.1*Math.sin(t)];
    });
    const flank=[[44,17],[24,18],[18,21],[16,26],[16,60],[17,64],[20,67],[26,69],
      [44,70],[65,70],[98,80]];
    // Triangulate up to the semicircle, without capping the tyre opening.
    const poly=[...flank,...arch.slice(2,-1).reverse(),[45.3,17]];
    const points=poly.map(([x,y])=>wing(x,y,114));
    const normals=points.map(()=>[0,0,s]);
    const indices=ShapeUtils.triangulateShape(poly.map(([x,y])=>new Vector2(x,y)),[]).flat();
    body.add(points,normals,body.facing(points,normals,indices));
    const profileLamp=[[0,8.5],[6,9],[10,10],[13,11.8],[13.7,12.4],[14.5,11],[16,11],[17,12],[18,15],[18,20]];
    body.ribbon(Array.from({length:33},(_,i)=>profileLamp.map(([r,x])=>
      wing(x,58.7+r*Math.sin(i*Math.PI/16),86+r*Math.cos(i*Math.PI/16)))),s,36);
  }
  body.sheet([[24,0],[5,0],[2,2],[2,10],[4,12],[18,12]].map(([x,y])=>line(x,y,57)),front);
  for(const s of [-1,1])body.sheet([2,25].map(x=>[p(x,0,s*57),p(x,12,s*57)]),[0,0,s]);
  body.sheet([line(20,0,56),line(54,7,56)],[0,-1,0]);
}
