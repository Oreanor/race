import { Vector3 } from 'three';

// Sections in front elevation. The lower edge turns nearly 90 degrees
// into the door post. A single fitted plane lifts away from the scuttle
// here, so both rails are measured all the way to the foot of the post.
// z, lower x, upper x and upper height.
const stations = [
  [0,304,465,203.5],[20,305,465,203],[40,308,466,202],
  [60,314,466,201],[80,320,467,198],[90,325,469,195],
  [100,331,470,192],[110,336,472,187],[116,339,469,184],
  [123,344,463,180],[130,348,456,175],[138,353,450,169],
  [145,360,445,163],[151,367,441,158],[157,373,435,153],
  [162,381,429,148],[166,387,422,143],[170,394,416,140],
  [172,399,411,137],
];

export function gtScreen(body, geometry) {
  const columns = [...stations.slice(1).reverse().map(([z,...rest])=>[-z,...rest]),...stations];
  const rows = 12, cols = columns.length;
  const point = (column,t) => {
    const [z,a,b,h] = column, bow = 4*t*(1-t);
    return new Vector3(a+t*(b-a),132.3+t*(h-132.3)+bow*0.055*(h-132.3),z);
  };
  const vertices = [], normals = [], triangles = [], frame = [];
  for (let j=0; j<=rows; j++) for (let i=0; i<cols; i++) {
    const c = columns[i], t = j/rows;
    const around = point(columns[Math.min(cols-1,i+1)],t).sub(point(columns[Math.max(0,i-1)],t));
    const along = point(c,t+0.01).sub(point(c,t-0.01));
    const normal = around.cross(along).normalize();
    const p = point(c,t), k = vertices.length;
    frame.push(p);
    vertices.push(p.clone().addScaledVector(normal,-2.1).toArray());
    normals.push(normal.toArray());
    if (i && j) triangles.push(k-cols-1,k-cols,k,k-cols-1,k,k-1);
  }
  // Walk the perimeter once. Bridge to the existing pillars, roll the
  // lip towards the glass, then turn down behind it on the inside.
  const path = [];
  for (let i=0;i<cols;i++) path.push(i);
  for (let j=1;j<=rows;j++) path.push((j+1)*cols-1);
  for (let i=cols-2;i>=0;i--) path.push(rows*cols+i);
  for (let j=rows-1;j>0;j--) path.push(j*cols);
  const seal = path.map((k,i)=>{
    const n = new Vector3(...normals[k]);
    const edge = frame[path[(i+1)%path.length]].clone().sub(frame[path[(i+path.length-1)%path.length]]);
    const inside = n.clone().cross(edge).normalize();
    return [[-6,-3.5],[-3,0],[0,0.65],[2.5,0.4],[3.3,-0.5],[3.3,-3.5],[-2,-4]]
      .map(([r,d])=>frame[k].clone().addScaledVector(n,d).addScaledVector(inside,r).toArray());
  });
  body.ribbon([...seal,seal[0]],-1,36);
  return geometry(body,vertices,triangles,normals);
}

// Remove the original vent floors, their dangling triangles, and the five
// old bars as a unit. The return and the floor share the same four corners.
export function gtVents(body) {
  const deck = (x,z) => 154.2 - (x-806)*0.125 + 0.009*Math.abs(z);
  const start = 773, end = 896, width = 106;
  // Split each half separately at the centre so the two transverse cut
  // edges follow the same straight lines as the surrounding deck.
  for (const sign of [-1,1]) {
    body.cutVolume(([x])=>x-start,([x])=>end-x,([,y])=>y-118,([,,z])=>sign*z,([,,z])=>width-sign*z);
  }
  for (const i of new Set(body.index)) {
    const [x,y,z] = body.at(i);
    const distance = Math.max(start-x,x-end,Math.abs(z)-width);
    if (y<118 || distance>12) continue;
    const weight = Math.min(1,(12-distance)/11);
    body.position[3*i+1] += weight*(deck(x,z)-y);
    const n = new Vector3(0.125,1,-0.009*Math.sign(z));
    new Vector3().fromArray(body.normal,3*i).lerp(n,weight).normalize().toArray(body.normal,3*i);
  }
  for (const sign of [-1,1]) {
    const p = (x,z,d=0)=>[x,deck(x,z)+d,z*sign];
    const rect = (u,d) => [[799-u,21-u],[886+u,21-u],[886+u,97+u],[799-u,97+u],[799-u,21-u]]
      .map(([x,z])=>p(x,z,d));
    const up = [0,1,0];
    const sheet = (x1,x2,z1,z2) => body.sheet([x1,x2].map(x=>[z1,z2].map(z=>p(x,z))),up);
    sheet(start,797,0,width);
    sheet(888,end,0,width);
    sheet(797,888,0,19);
    sheet(797,888,99,width);
    const lip = [rect(2,0),rect(0.5,-0.3),rect(0,-1),rect(0,-10)];
    for (let k=0;k<4;k++) body.ribbon([k,k+1].map(i=>lip.map(row=>row[i])),sign,42);
    body.sheet([799,886].map(x=>[21,97].map(z=>p(x,z,-10))),up);
    for (let i=0;i<6;i++) {
      const x = 803+i*13.6;
      const section = [[x,-9],[x+0.6,-7.8],[x+9.5,-1.7],[x+10.5,-1.7],[x+10.5,-3],[x,-10]];
      body.ribbon([21,97].map(z=>section.map(([x,d])=>p(x,z,d))),-sign,26);
    }
  }
}
