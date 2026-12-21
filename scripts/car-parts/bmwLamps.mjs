// The E30 carries both lights on a common black backing, which sweeps
// back with the leading edge of the bonnet. Keep the centre grille.
export function bmwLamps(body) {
  const front = [-1,0,0];
  for (const sign of [-1,1]) {
    body.cutVolume(([x])=>83-x,([,y])=>y-81,([,y])=>129-y,
      ([,,z])=>sign*z-70,([,,z])=>166-sign*z);
    const face = z => 25 + 0.225*(z-70);
    const zs = [70,79,92,102,114,124,136,150,159,163,166];
    for (const i of new Set(body.index)) {
      const [x,y,a] = body.at(i), z = sign*a;
      if (x>76 || y<80.98 || y>129.02 || z<69.98 || z>166.02) continue;
      body.position[3*i] = face(z);
    }
    const row = (y,d) => zs.map(z=>[face(z)+d,y,sign*z]);
    body.sheet([row(81,0),row(82,-0.5),row(83,0),row(84,11),row(85,12),
      row(125,12),row(126,11),row(127,0),row(128,-0.5),row(129,0)],front);
    for (const z of [70,166]) {
      const s = z>100 ? -1 : 1;
      body.sheet([[0,0],[1,0],[2,1],[3,12],[3,13]].map(([u,d])=>
        [81,84,126,129].map(y=>[face(z+u*s)+d,y,sign*(z+u*s)])),front);
    }
    for (const centre of [94,141]) {
      const rings = [[19.65,13],[19.65,1.3],[19.3,-0.4],[18.6,-1.05],[17.55,-1.05],
        [17.1,-0.2],[16.8,1.15],[16.25,1.15],[15.9,0.2],[15.55,-0.3],
        [14,-1],[11,-1.8],[7,-2.4],[3.6,-2.8],[0,-2.95]];
      const rows = Array.from({length:41},(_,i)=>{
        const a = i*Math.PI/20;
        return rings.map(([r,d])=>{
          const z = centre+1.068*r*Math.cos(a);
          return [face(centre)+0.13*(z-centre)+d,104.5+1.068*r*Math.sin(a),sign*z];
        });
      });
      body.ribbon(rows,-sign,37);
    }
  }
}
