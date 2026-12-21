// One continuous aperture per side, with the sill, roof rail and posts
// measured on the same curved surface. Old dividers are cut away first.
export const sideFrames = {
  'ferrari-diaboro': {
    stations:[[404,166,171],[435,166,186],[474,166,208],[502,166,224],[514,166,230],
      [545,166,232],[589,166,232],[630,167,231],[658,168,228],[680,169,221],
      [704,170,208],[731,171,192],[750,171,179],[755,171,175]],
    depth:(x,y)=>170-0.914*(y-168)-0.0006*(y-168)**2+0.000047*(x-507)**2,
    posts:[],
    cut:[([x,y])=>x-397-1.72*(y-171),([x,y])=>767-x-1.52*(y-174),
      ([,y])=>y-171,([,y])=>233-y,([,,z])=>z-98,([,,z])=>179-z],
  },
  'fleetline-police': {
    stations:[[346,184,190],[359,184,213],[378,184,237],[395,184,250],[407,184,256],
      [427,184,259],[469,184,260],[501,184,260],[532,184,259],[572,184,256],
      [607,184,251],[643,184,244],[673,184,235],[697,184,225],[717,184,213],
      [729,184,201],[735,184,190]],
    depth:(x,y)=>144-0.181*(y-184)-0.00059*(y-184)**2-0.00019*(x-534)**2,
    posts:[[534,514,184,260,18]],
    cut:[([x,y])=>x-340-0.705*(y-190),([x,y])=>742-x-0.85*(y-190),
      ([x,y])=>267-y-0.13*(x-533),([x,y])=>260-y-0.34*(x-617),
      ([,y])=>y-186,([,y])=>265-y,([,,z])=>z-114],
  },
  'cadillac-ambulance': {
    stations:[
      [415,119,184],[459,118,185],[500,117,186],[550,117,187],[610,117,188],
      [655,117,188.5],[686,118,188.7],[716,121,189],[752,127,189],[794,137,188.5],
      [834,149,187.5],[871,161,186],[896,171,184],[909,177,182]],
    depth:(x,y)=>148-0.28*(y-120)-0.00125*(y-120)**2-0.00007*(x-535)**2,
    posts:[[410,416,120,186,5],[506,497,117,188,11],[653,646,117,190,10]],
    cut:[([x,y])=>x-415,([x])=>909-x,([,y])=>y-120,([,y])=>190-y,
      ([x,y])=>y-119-0.19*(x-713),([x,y])=>y-131-0.32*(x-780),([,,z])=>z-110,([,,z])=>160-z],
  },
};

export function sideRail(body,spec,sign,point) {
  const {stations} = spec;
  body.cutVolume(...spec.cut.map(fn=>([x,y,z])=>fn([x,y,sign*z])));
  const rail = stations.map(([x,lo,hi],i)=>{
    const a=stations[Math.max(0,i-1)], b=stations[Math.min(stations.length-1,i+1)];
    const dx=b[0]-a[0], dy=b[2]-a[2], len=Math.hypot(dx,dy);
    const tip=i===0||i===stations.length-1;
    const p=(r,d)=>point(x-r*dy/len,hi+r*dx/len,tip?d*.66:d);
    return [p(-2,-3),p(-2,1.3),p(-1.3,3.8),p(0,5),p(3,5.6),p(7,5.1),
      p(11,2.5),p(14,-1),p(16,-9)];
  });
  const sill=stations.map(([x,y],i)=>{
    const lift=(i===0||i===stations.length-1) ? .55 : 1;
    return [point(x,y+3,-3),point(x,y+3,2),point(x,y+2,3*lift),
      point(x,y,4.4*lift),point(x,y-3,5.5*lift),point(x,y-7,4.5*lift),point(x,y-12,-4)];
  });
  body.sheet(rail,[0,0,sign]);
  body.sheet(sill,[0,0,sign]);
  // Return both mouldings into the jamb, including the short vertical
  // part at the foot of the pillar where the two curves diverge.
  for (const i of [0,stations.length-1]) {
    const [x,y,top]=stations[i], end=i===0?-1:1;
    body.sheet([rail[i],rail[i].map(([u,v,z])=>[u+2*end,v-3,z-9*sign])],[end,0,sign]);
    body.sheet([sill[i],sill[i].map(([u,v,z])=>[u+3*end,v,z-9*sign])],[end,0,sign]);
    body.sheet([y-5,y+2,top-1,top+3].map(h=>[point(x-end,h,1.3),
      point(x+end*4,h,2.4),point(x+end*10,h,-7)]),[0,0,sign]);
  }
  if (spec===sideFrames['cadillac-ambulance']) {
    body.bar([337,118,sign*151],[338,132,sign*182],[1,0,0],3,3,8);
  }
}
