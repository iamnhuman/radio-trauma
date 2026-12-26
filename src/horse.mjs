// Skin the lower sculpture in its own rest space. Lengths and joint centres
// use the same 2048-unit coordinates as the liquid and the packed meshes.
const smoothAcross=(from,to,x)=>{
  const t=Math.max(0,Math.min(1,(x-from)/(to-from)));
  return t*t*(3-2*t);
};

// Upper and lower joint pivots, phase, arc and knee flexion for each of the
// four separate limbs. The two sides overlap in the front projection.
const limbs=[
  [1392,1335,1471,1556, .06,.114,-.169],
  [1231,1423,1217,1568,3.22,.147,-.207],
  [786,1457,746,1580, .94,.159,.226],
  [403,1341,389,1529,4.03,.123,.214]
];

// The two row offsets, their interpolation and total mobility fit in a
// single four-byte attribute. The same weights locate the roots of drips.
function skinWeights(out,i,part,x,y) {
  let a=0,b=0,t=0,mobility=1;
  if(part===14) {
    if(x>=1395) {
      b=3;
      t=smoothAcross(1395,1560,x)*smoothAcross(1410,1230,y);
    } else {
      a=1;
      if(y<1110 && x<1040) {
        b=2;
        t=smoothAcross(1110,846,y)*(1-smoothAcross(935,1040,x));
        // Pin only the tiny join under the lettering so the muzzle and
        // crest remain free to swing as the neck bends into the shoulder.
        const lateral=Math.max(0,Math.abs(x-820)-32);
        mobility=smoothAcross(0,184,Math.hypot(lateral,Math.max(0,y-610)));
      } else {
        t=1-smoothAcross(1540,1220,y)*(1-smoothAcross(1200,1395,x));
      }
    }
  } else if(part<=18) {
    const [,hip,,knee]=limbs[part-15];
    a=(part-15)*2+4;
    b=a+1;
    t=smoothAcross(knee-53,knee+53,y);
    const thighEnd=Math.min(hip+84,knee-53);
    if(y<thighEnd && part!==18) {
      b=a;a=0;
      t=smoothAcross(hip-65,thighEnd,y);
    }
  } else {
    a=b=part<=22?12:13;
  }
  out[i]=a*3;
  out[i+1]=b*3;
  out[i+2]=Math.round(t*255);
  out[i+3]=Math.round(mobility*255);
}

export function horseSkin(mesh) {
  const p=new Int16Array(mesh.points.buffer),skin=new Uint8Array(p.length/2);
  for(let i=0;i<p.length;i+=8) {
    const part=mesh.points[2*i+14];
    if(part>=14)skinWeights(skin,i/2,part,1023.5+p[i]/32,1023.5-p[i+1]/32);
  }
  return skin;
}

// Row-major affine transforms. Children are rotated about their actual
// joints before inheriting the pose of their parent, in all three axes.
export function horsePose(t) {
  const rig=new Float32Array(14*12);
  function bone(id,parent,cx,cy,roll,yaw=0,dx=0,dy=0,dz=0,sx=1,sy=1,sz=1) {
    const x=cx-1023.5,y=1023.5-cy;
    const c=Math.cos(roll),s=Math.sin(roll),u=Math.cos(yaw),v=Math.sin(yaw);
    const matrix=[c*u*sx,-s*sy,c*v*sz,0,
                  s*u*sx,c*sy,s*v*sz,0,
                  -v*sx,0,u*sz,0];
    matrix[3]=x+dx-x*matrix[0]-y*matrix[1];
    matrix[7]=y+dy-x*matrix[4]-y*matrix[5];
    matrix[11]=dz-x*matrix[8];
    if(parent<0)rig.set(matrix,12*id);
    else for(let r=0;r<3;r++) {
      const p=12*parent+4*r;
      for(let j=0;j<4;j++)rig[12*id+4*r+j]=rig[p]*matrix[j]+rig[p+1]*matrix[4+j]+
        rig[p+2]*matrix[8+j]+(j===3?rig[p+3]:0);
    }
  }
  const fade=1-Math.exp(-4*t);
  const phase=1.84*t+.14*Math.sin(.81*t);
  const wave=a=>fade*Math.sin(a);
  const weight=wave(phase), breath=wave(1.53*t+.18*Math.sin(.68*t));
  bone(0,-1,1050,1238,.019*wave(phase-.21),.032*wave(phase+.45),
    9*weight,11*wave(phase+.3)+3*wave(phase*2-.28),8*wave(phase-.65));
  bone(1,0,962,1240,0,0,0,3*breath,0,1+.012*breath,1+.062*breath,1+.086*breath);
  bone(2,0,713,1020,.10*wave(phase-.57)+.033*wave(.79*t),
    .124*wave(1.12*t),2*weight,17*wave(phase-.26),15*wave(1.12*t));
  bone(3,0,1402,1155,.097*wave(phase-.92),.141*wave(1.35*t+.26)+.056*wave(2.7*t));
  for(const [i,[hx,hy,kx,ky,lag,arc,flex]] of limbs.entries()) {
    const id=4+2*i, stride=phase+lag;
    const lift=fade*(.5-.5*Math.cos(stride));
    bone(id,0,hx,hy,arc*wave(stride),.043*wave(stride-.24),0,16*lift);
    bone(id+1,id,kx,ky,flex*lift*lift+.042*wave(stride-.61),.027*wave(stride));
  }
  bone(12,0,550,1610,.045*wave(phase-.85),0,6*wave(phase+.71),8*wave(phase-.51));
  bone(13,0,1050,1660,-.037*wave(phase+.27),0,-5*weight,9*wave(phase+.71));
  return rig;
}

// Sample the same two transforms as the vertex shader at a single anchor.
// A hanging strand translates with the joint but still points downwards.
export function horseAnchor(part,x,y,z) {
  const weights=new Uint8Array(4);
  skinWeights(weights,0,part,x+1023.5,1023.5-y);
  const [a,b,w,m]=weights;
  return (pose,out,i=0)=>{
    if(!pose)return out.fill(0,i,i+4);
    for(let k=0;k<3;k++) {
      const u=4*(a+k),v=4*(b+k);
      const p=x*pose[u]+y*pose[u+1]+z*pose[u+2]+pose[u+3];
      const q=x*pose[v]+y*pose[v+1]+z*pose[v+2]+pose[v+3];
      out[i+k]=(p+(q-p)*(w/255)-(k===0?x:k===1?y:z))*(m/255);
    }
    out[i+3]=1;
    return out;
  };
}
