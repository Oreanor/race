// Cut out the fused pipes and both crumpled surrounds. Bridge from
// four sound edges of the diffuser to the rounded lip of each recess.
export function gallardoExhaust(body) {
  for (const sign of [-1,1]) {
    const z0 = 156, y0 = 50;
    const upper = z => 76.6-0.166*(z-125);
    body.cutVolume(([x])=>x-922,([,y])=>y-23,([,y,z])=>upper(sign*z)-y,
      ([,,z])=>sign*z-125,([,,z])=>187-sign*z);
    const edge = (y,z) => {
      const t = (z-125)/62, u = (y-23)/(upper(z)-23);
      return (946-6*t)*(1-u)+(983-22*t)*u;
    };
    for (const i of new Set(body.index)) {
      const [x,y,a] = body.at(i), z = a*sign;
      if (x<924 || y<22.98 || y>upper(z)+0.02 || z<124.98 || z>187.02) continue;
      body.position[3*i] = edge(y,z);
    }
    const p = (x,y,z) => [x,y,sign*z];
    const border = [[125,28],[129,28],[134,28],[141,28],[171,28],[178,28],[183,28],[187,28],
      [187,38],[187,58],[187,70],[182,70],[175,70],[137,70],[130,70],[125,70],[125,58],[125,38]];
    const opening = [[135,36.5],[136.5,35],[139,34],[143,33.5],[169,33.5],[173,34],[175.5,35],[177,36.5],
      [178.5,40],[181,58.5],[180.5,62],[178,64.5],[175,65],[137,65],[134,64.5],[131.5,62],[131,58.5],[133.5,40]];
    const ring = opening.map(([z,y],i)=>{
      const [u,h] = border[i], a = z-z0, b = y-y0;
      const v = h===70?upper(u):h===28?23:h;
      const front = 971-0.27*a + 0.18*b;
      return [p(edge(v,u),v,u),p(front,y,z),p(front-1,y-0.04*b,z-0.03*a),
        p(front-3,y-0.07*b,z-0.05*a),p(944,y-0.08*b,z-0.065*a)];
    });
    body.ribbon([...ring,ring[0]],sign,32);
    const floor = ring.map(line=>line.at(-1)), out = floor.map(()=>[1,0,0]);
    const fan = floor.slice(2).flatMap((_,i)=>[0,i+1,i+2]);
    body.add(floor,out,body.facing(floor,out,fan));

    // Rolled metal lip and a deep bore, with the back wall in shadow.
    const profile = [[941,11.8],[972,12.25],[976.5,12.25],[977.7,11.9],
      [978,11.4],[978,10.5],[977.6,10.1],[976.3,9.95],[943,9.95]];
    const rows = Array.from({length:33},(_,i)=>{
      const a = i*Math.PI/16;
      return profile.map(([x,r])=>p(x,y0+r*Math.sin(a),z0+r*Math.cos(a)));
    });
    body.ribbon(rows,sign,45);
  }
}
