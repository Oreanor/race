import type { PublicUse } from './publicSites.ts';

type V = [number, number, number];
type Draw = (vertices: V[], normal: V, colour: V) => void;
const white: V=[250,245,225], ink: V=[39,54,68], steel: V=[103,124,134], brass: V=[246,184,68];
const sky: V=[101,163,179], glass: V=[55,103,127], cream: V=[236,211,172];
const accents: Record<PublicUse,V> = {
  station:[47,103,100], terminal:[40,101,135], school:[178,82,49], hospital:[23,139,135],
  police:[36,74,130], fire:[184,45,34], workshop:[220,119,38],
};
export const publicColours: Record<PublicUse,[V,V]> = {
  school:[[230,183,117],[157,81,61]], hospital:[[235,237,221],[121,157,154]],
  police:[[188,125,94],ink], fire:[[197,155,122],ink], workshop:[[194,201,193],steel],
  station:[cream,[87,127,120]], terminal:[[195,211,214],steel],
};

/** Dimensions in metres, relative to the outward wall normal. Every opening
 * belongs to a single exposed wall span. The entrance axis is shared by skins. */
export function publicWall(kind: PublicUse, width:number, top:number, high:number, front:boolean,
  draw:Draw, clear:(a:number,b:number,door:boolean)=>boolean, floorAt:(a:number,b:number)=>number|null,
  mask:(bits:number)=>void, fireLevels=0) {
  const height=top-high, accent=accents[kind];
  const transport=kind==='station'||kind==='terminal';
  const garage=kind==='fire'||kind==='workshop';
  const face=(p: [number,number][], depth:number, c:V) =>
    draw(p.map(([x,y])=>[x,y,depth]),[0,0,1],c);
  const plate=(a:number,b:number,l:number,h:number,z:number,c:V)=>{
    if (b>a && h>l) face([[a,l],[b,l],[b,h],[a,h]],z,c);
  };
  const beam=(a:number,b:number,l:number,h:number,z:number,c:V)=>{
    plate(a,b,l,h,z,c);
    for(const s of [-1,1]) {
      const x=s>0?b:a, y=s>0?h:l;
      draw([[x,l,0],[x,l,z],[x,h,z],[x,h,0]],[s,0,0],c);
      draw([[a,y,0],[b,y,0],[b,y,z],[a,y,z]],[0,s,0],c);
    }
  };
  const stroke=(x:number,y:number,u:number,v:number,t:number,d:number,c:V)=>{
    const f=t/(2*Math.hypot(u-x,v-y)), a=(v-y)*f,b=(x-u)*f;
    face([[x+a,y+b],[u+a,v+b],[u-a,v-b],[x-a,y-b]],d,c);
  };
  const disc=(x:number,y:number,r:number,d:number,c:V)=>{
    // The chunk writer accepts triangles and quads.
    for(let i=0;i<16;i++) {
      const p=(j:number):[number,number]=>[x+r*Math.cos(j*Math.PI/8),y+r*Math.sin(j*Math.PI/8)];
      face([[x,y],p(i),p(i+1)],d,c);
    }
  };
  const clock=(x:number,y:number,r:number)=>{
    disc(x,y,r,.206,ink);
    disc(x,y,r*.89,.218,white);
    for(let i=0;i<12;i++){
      const a=i*Math.PI/6, u=r*Math.cos(a), v=r*Math.sin(a);
      stroke(x+.69*u,y+.69*v,x+.81*u,y+.81*v,.064*r,.231,ink);
    }
    stroke(x,y,x-.38*r,y+.26*r,r*.105,.25,ink);
    stroke(x,y,x+.52*r,y+.36*r,r*.083,.25,ink);
  };
  // Pairs of doors, service bays and piers are packed in whole modules.
  const gateWidth=kind==='fire'?4.65:4.15;
  let mid=width/2, half=0, floor=0, gates=0;
  if (front && height>=4) {
    const available=Math.min(width-1, transport?21:garage?gateWidth*4+4:12);
    const maxGates=garage?Math.min(4,Math.floor((available-3.5)/gateWidth)):0;
    for(let count=maxGates;count>=0 && !half;count--) {
      const h=garage?(count*gateWidth+3.5)/2:available/2;
      for(let j=0;j<=Math.min(30,Math.floor((width-2*h-.8)/1.2));j++){
        const x=width/2+(j%2?-(j+1):j)*.6;
        if(x-h<.35 || x+h>width-.35 || !clear(x-h,x+h,true)) continue;
        const span=garage?h:Math.min(h,transport?3:2);
        const y=floorAt(x-span,x+span);
        if(y===null) continue;
        mid=x;half=h;floor=y;gates=count;
        break;
      }
    }
  }
  const left=mid-half, right=mid+half;
  const pane=(a:number,b:number,l:number,h:number,frame:V,c:V)=>{
    plate(a,b,l,h,.035,frame);
    plate(a+.12,b-.12,l+.13,h-.12,.056,c);
    const x=(a+b)/2;
    plate(x-.045,x+.045,l+.08,h-.08,.075,frame);
    if(h-l>1.75) plate(a+.08,b-.08,h-.56,h-.47,.074,frame);
  };
  const lobby=(x:number,w:number)=>{
    plate(x-w-.15,x+w+.15,floor-.45,floor+2.86,.13,ink);
    for (const s of [-1,1]) {
      const a=x+s*w/2;
      plate(a-w*.46,a+w*.46,floor+.14,floor+2.68,.15,glass);
      plate(x+s*.18-.045,x+s*.18+.045,floor+.84,floor+1.47,.17,white);
    }
  };
  const wall=(old:boolean)=>{
    const glazed=transport&&!old;
    const medical=kind==='hospital', precinct=kind==='police';
    const edge=old||precinct?cream:glazed?white:accent;
    plate(0,width,top-.36,top,.09,old?accent:edge);
    plate(0,width,top-.54,top-.36,.07,old?white:ink);
    const pitch=glazed?3.7:old?4.3:kind==='school'?4.25:3.45;
    const bays=Math.min(90,Math.floor((width-.5)/pitch));
    const step=(width-.5)/Math.max(1,bays);
    // Keep the tall engine hall on the ground floor only.
    const upper=height-5.7;
    const fireRows=kind==='fire' && upper>=2.3
      ? Math.min(Math.floor(upper/2.3),Number.isInteger(fireLevels)&&fireLevels>0?fireLevels-1:Math.round(upper/3)) : 0;
    const rows=kind==='fire'?fireRows+1:Math.max(1,Math.min(14,Math.round((height-.58)/(garage?5.6:transport?5:3.5))));
    const rise=fireRows?upper/fireRows:(height-.58)/rows;
    if(rise>=2.2) for(let j=0;j<rows;j++){
      const upperFloor=j<fireRows;
      const y=top-.58-(j+1)*rise, hi=y+rise-(glazed?.11:.43);
      for(let i=0;i<bays;i++) {
        const x=.25+(i+.5)*step, w=step*(glazed||medical?.496:garage?.42:precinct?.275:old?.33:.406);
        if(!upperFloor && half && x+w>left && x-w<right || !clear(x-w,x+w,false)) continue;
        if(glazed) {
          pane(x-w,x+w,y+.12,hi,steel,(j+i)%3?glass:sky);
          plate(x-w,x+w,y+rise*.45,y+rise*.45+.22,.083,ink);
        } else if (medical) {
          const lo=Math.max(y+.85,hi-1.85);
          pane(x-w,x+w,lo,hi,steel,glass);
          plate(x-w,x+w,lo-.23,lo,.095,accent);
        } else {
          const lo=garage && j===rows-1?hi-1.1:Math.max(y+.67,hi-(old?3.65:2.24));
          pane(x-w,x+w,lo,hi,old?white:kind==='school'||precinct?cream:ink,old||precinct?ink:glass);
          if (precinct) plate(x-w-.08,x+w+.08,hi,hi+.17,.093,cream);
          if (!garage) plate(x-w-.04,x+w+.04,lo-.12,lo,.096,old?accent:white);
        }
      }
    }
    if (!half) return;
    const room=top-floor;
    if(transport) {
      const peak=top-.6, sill=floor+3.24;
      plate(left,right,floor-.4,peak,.094,old?accent:ink);
      const n=Math.max(3,Math.floor((half*2-.5)/2.9)), spacing=(half*2-.5)/n;
      for(let i=0;i<n;i++){
        const x=left+.25+(i+.5)*spacing;
        plate(x-spacing*.46,x+spacing*.46,floor+.25,sill-.28,.109,glass);
        if (peak-sill>.5) plate(x-spacing*.46,x+spacing*.46,sill,peak-.1,.108,old?glass:sky);
      }
      if(old && room>6.5){
        const r=Math.min(half-.28,(peak-sill)-.2), y=peak-r-.14;
        for(let i=0;i<20;i++) {
          const p=(j:number,s:number):[number,number]=>[mid+s*Math.cos(j*Math.PI/20),y+s*Math.sin(j*Math.PI/20)];
          face([p(i,r-.3),p(i,r),p(i+1,r),p(i+1,r-.3)],.144,white);
          if(i%4===0) stroke(mid,y,...p(i,r-.26),.12,.151,white);
        }
        for(const x of [mid-r,mid+r]) beam(x-.2,x+.2,floor-.35,y,.21,white);
      }
      lobby(mid,Math.min(2.35,half-.9));
      beam(left,right,floor+2.93,sill-.04,1.14,old?accent:white);
      if(kind==='station' && room>4.5) clock(mid,(peak+sill)/2,Math.min((peak-sill)*.45,1.7));
      if(kind==='terminal' && room>5.5) {
        const y=(peak+sill)/2, r=Math.min(1.7,(peak-sill)*.44);
        // Aircraft pictogram, kept clear of the doors.
        const mark=(a:number,b:number,u:number,v:number,t:number)=>stroke(mid+a*r,y+b*r,mid+u*r,y+v*r,t*r,.18,white);
        mark(0,-.8,0,.98,.18);mark(-.93,-.18,0,.32,.2);mark(.93,-.18,0,.32,.2);mark(-.36,-.84,.36,-.84,.16);
      }
      return;
    }
    if(garage) {
      const cap=Math.min(top-.75,floor+(kind==='fire'?4.48:3.65));
      for(let j=0;j<gates;j++){
        const a=left+j*gateWidth+.21,b=a+gateWidth-.42;
        plate(a,b,floor-.42,cap,.05,ink);
        plate(a+.13,b-.13,floor-.4,cap-.12,.07,kind==='fire'?accent:steel);
        for(let h=floor+.53;h<cap-.18;h+=.53) plate(a+.13,b-.13,h,h+.035,.082,ink);
        for(let i=0;i<4;i++){
          const x=a+.25+i*(b-a-.4)/4;
          plate(x,x+(b-a-.4)/4-.1,floor+1.68,floor+2.25,.095,ink);
        }
      }
      const x=right-1.75;
      lobby(x,1.02);
      beam(left,right,cap,cap+.22,.37,accent);
      const space=(fireRows?high+5.25:top-.56)-cap-.25;
      const y=cap+.25+space/2,r=Math.min(.91,space/2);
      if (r>.27) {
        if(kind==='fire'){
          face([[x-r*.72,y-r*.62],[x+r*.72,y-r*.62],[x+r*.48,y+r*.24],[x-r*.34,y]],.14,accent);
          face([[x-r*.34,y],[x+r*.48,y+r*.24],[x,y+r]],.14,accent);
          face([[x-r*.34,y-r*.64],[x+r*.36,y-r*.64],[x,y+r*.15]],.16,brass);
        } else {
          stroke(x-.65*r,y-.65*r,x+.4*r,y+.4*r,.32*r,.15,ink);
          stroke(x+.09*r,y+.65*r,x+.17*r,y+.16*r,.25*r,.15,ink);
          stroke(x+.65*r,y+.09*r,x+.17*r,y+.16*r,.25*r,.15,ink);
        }
      }
      return;
    }
    const w=Math.min(half-.35,medical?4.7:3.5);
    if (medical) {
      plate(mid-w,mid+w,floor-.4,top-.54,.08,glass);
      for (let i=-2;i<=2;i++) {
        const x=mid+i*w*.4;
        plate(x-w*.184,x+w*.184,floor+.22,top-.7,.095,sky);
      }
      for(let j=1;j<rows;j++){
        const y=top-.58-j*rise;
        if(y>floor+3.25) plate(mid-w,mid+w,y,y+.14,.105,white);
      }
    } else {
      plate(mid-w,mid+w,floor-.4,top-.54,.08,precinct?cream:accent);
      for(const s of [-1,1]) {
        const x=mid+s*(w-.55);
        if(precinct) beam(x-.31,x+.31,floor-.4,top-.54,.34,white);
        else plate(x-.26,x+.26,floor+.22,top-.76,.098,brass);
      }
    }
    lobby(mid,medical?2:1.45);
    beam(mid-w-.22,mid+w+.22,floor+2.92,floor+3.21,1.14,precinct?accent:white);
    if(precinct) plate(mid-w-.22,mid+w+.22,floor+2.94,floor+3.01,1.15,brass);
    const r=Math.min(1.38,(room-4)*.39);
    const y=medical?Math.max(floor+3.32+1.23*r,top-.8-1.23*r):floor+3.32+(room-4)/2;
    if(r<.28) return;
    if(medical){
      disc(mid,y,1.23*r,.125,accent);
      plate(mid-.32*r,mid+.32*r,y-r,y+r,.145,white);
      plate(mid-r,mid+r,y-.32*r,y+.32*r,.155,white);
    } else if (kind==='school') {
      clock(mid,y,r);
    } else {
      disc(mid,y,1.1*r,.12,accent);
      face([[mid-r*.8,y+r*.79],[mid-r*.68,y-r*.36],[mid,y-r],[mid+r*.68,y-r*.36]],.141,brass);
      face([[mid-r*.8,y+r*.79],[mid+r*.68,y-r*.36],[mid+r*.8,y+r*.79]],.141,brass);
      stroke(mid-r*.43,y+.21*r,mid+.43*r,y+.21*r,.18*r,.17,accent);
    }
  };
  if(kind==='station') {
    // Original, Victorian and mixed use the historic concourse.
    mask(0b11001);wall(true);
    mask(0b00110);wall(false);
    mask(31);
  } else wall(false);
}
