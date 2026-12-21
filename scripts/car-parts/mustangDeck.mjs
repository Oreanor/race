// Close the opening between the backlight, quarter panels and tail lights.
// Dimensions from the surviving quarter and the underside of the raised wing.
export function mustangDeck(body) {
  body.dropPieces(({low,high}) => low[0] > 898 && high[0] < 995 &&
    low[1] > 165 && low[1] < 190 && high[1] > 205);
  body.cutVolume(([x]) => x-834, ([,y]) => y-120, ([,y]) => 191.5-y,
    ([,,z]) => z+118, ([,,z]) => 118-z);
  body.cutVolume(([x]) => x-920, ([,y]) => y-120, ([,y]) => 164-y,
    ([,,z]) => z+148, ([,,z]) => 148-z);
  const across = Array.from({length: 25}, (_,i) => (i-12)*10);
  // x at centre and edge, then the two heights. Turn down under the
  // leading and trailing edges rather than leaving a zero-thickness shelf.
  const row = ([x,u,y,v]) => across.map(z => {
    const t = (z/120)**2;
    return [x+(u-x)*t, y+(v-y)*t, z];
  });
  const crest = [963,945,181,175], top = [965,946,178,172];
  body.sheet([[831,831,190,183],[834,834,194,187],[844,844,191,185],
    [861,861,185,181],[886,886,181,177],[911,911,180,176],
    [937,932,181,175.5],[959,942,182,175.5],crest,top].map(row),[0,1,0]);
  // The lens band continues past the shut line into the two wings.
  const tail = [
    [top,937,169],[[966,947,173,170],941,166],
    [[966,949,155,155],943,155],[[968,950,142,142],944,142],
    [[970,953,135,135],945,135],[[975,958,125,125],949,125],
    [[977,960,120,120],951,120],[[978,962,118,118],953,117],
  ].map(([profile,outer,y])=>{
    const line = row(profile);
    for (const z of [128,138,150]) {
      const t = (z-120)/30;
      const x = profile[1]*(1-t)+outer*t, h = profile[3]*(1-t)+y*t;
      line.unshift([x,h,-z]);
      line.push([x,h,z]);
    }
    return line;
  });
  body.sheet(tail,[1,0,0]);
  for (const sign of [-1,1]) {
    body.sheet(tail.map(line=>{
      const [x,y] = line.at(-1);
      return [[x,y,150*sign],[x-6,y,152*sign],[x-13,y,152*sign]];
    }),[1,0,sign]);
  }
  // One continuous section for each stand. The foot lands on the deck,
  // the top is embedded in the lower skin of the airfoil.
  const sections = [[171,901,951,10],[177,901,951,10],[180,904,950,9],
    [182,910,947,6],[186,919,947,4.5],[205,935,960,4.5],
    [214,939,968,5],[220,938,975,6.5],[228,938,975,6.5]];
  for (const sign of [-1,1]) {
    const count = 20;
    const points = sections.flatMap(([y,a,b,w]) => Array.from({length:count}, (_,i) => {
      const t = i*Math.PI*2/count;
      return [(a+b)/2 + (b-a)*0.5*Math.cos(t),y,sign*(90+w*Math.sin(t))];
    }));
    const triangles = [];
    for (let j = 1; j < sections.length; j++) for (let i=0; i<count; i++) {
      const a = j*count+i, b = j*count+(i+1)%count;
      triangles.push(a-count,a,b,b,b-count,a-count);
    }
    const normals = points.map((p,i) => {
      const [y,a,b,w] = sections[Math.floor(i/count)];
      const nx = (p[0]-(a+b)/2)*4/(b-a)**2, nz = (p[2]-sign*90)/w**2;
      return [nx, y > 181 && y < 219 ? -nx*0.68 : 0, nz];
    });
    body.add(points,normals,body.facing(points,normals,triangles));
  }
}
