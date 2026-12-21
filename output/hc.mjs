import {readGlb,readAccessor} from '../scripts/glb.mjs';
import sharp from 'sharp';
let g=readGlb('docs/dodge_hellcat.glb'),p=readAccessor(g,0),ix=readAccessor(g,1),v=Array.from({length:p.length/3},(_,i)=>[p[i*3+2],p[i*3+1],p[i*3]-3517.5].map(x=>x/16.383)),sets=v.map((_,i)=>new Set([i])),edges=new Map,ts=[];
for(let i=0;i<ix.length;i+=3){
let t=Array.from(ix.slice(i,i+3));ts.push(t.map(j=>v[j]));for(let j of t){let a=sets[t[0]],b=sets[j];if(a!==b) for(let k of b){a.add(k);sets[k]=a}}
t.forEach((a,i)=>{let b=t[(i+1)%3];if(!edges.delete(b+','+a))edges.set(a+','+b,[a,b])})
}
console.log('edges',edges.size,'center', [...new Set(v.map(q=>q[2]).filter(x=>Math.abs(x)<2))]);
for(let s of new Set(sets))if(s.size>6) console.log(s.size,...[0,1,2].map(i=>[Math.min(...Array.from(s,j=>v[j][i])),Math.max(...Array.from(s,j=>v[j][i]))].map(Math.round).join(':')))
let svg='<svg width="1000" height="730" xmlns="http://www.w3.org/2000/svg"><rect width="100%" height="100%" fill="white"/>';
for(let [h,d,y] of [[1,2,300],[2,1,510]])for(let t of ts.sort((a,b)=>a.reduce((s,q,i)=>s+q[d]-b[i][d],0))){
let [[a,b,c],[e,f,g],[k,l,m]]=t,u=(f-b)*(m-c)-(g-c)*(l-b),w=(g-c)*(k-a)-(e-a)*(m-c),r=(e-a)*(l-b)-(f-b)*(k-a),col=Math.round(130+100*(w*.8-u*.5+r*.3)/(Math.hypot(u,w,r)||1));svg+='<polygon points="'+t.map(q=>q[0]+','+(y-q[h])).join(' ')+'" fill="rgb('+[col,col,col]+')" stroke="#333" stroke-width=".25"/>'}
for(let i=0;i<1000;i+=50)svg+='<path d="M'+i+' 0v730 M0 '+i+'h1000" stroke="red" opacity=".3"/>';
await sharp(Buffer.from(svg+'</svg>')).png().toFile('output/hc.png')
for(let s of new Set(sets))if(s.size>6){let e=Array.from(edges.values()).filter(([a])=>s.has(a)&&v[a][2]>0);if(e.length)console.log(s.size,e.length,e.slice(0,20).map(([i])=>v[i].map(Math.round).join()).join(' '))}
for(let t of ts)if(t.some(([x,y,z])=>z>0&&((Math.abs(x-952)<1&&Math.abs(y-148.51)<.2)||(Math.abs(x-220.84)<.2&&Math.abs(y-138.74)<.2))))console.log(t.map(p=>p.map(Math.round).join()).join(' '))
for(let t of ts)if(t.some(([x,y,z])=>z<0&&((Math.abs(x-952)<2&&Math.abs(y-148.51)<1)||(Math.abs(x-220.84)<1&&Math.abs(y-138.74)<1))))console.log(sets[v.indexOf(t[0])].size,t.map(p=>p.map(x=>+x.toFixed(1)).join()).join(' '))
