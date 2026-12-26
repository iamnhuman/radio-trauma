// Rest-space control lattice for the Toyota casting, in the same 2048-unit
// frame as the mesh. Each knot moves in XYZ and changes the depth of the
// section about its own mid-plane. The word and the rim overlap in XY,
// so the word has its own half-height lattice below the emblem's.
export const pulseSize=32;
export const pulseHeight=pulseSize*3/2;
const pitch=2048/pulseSize;
const wordOffset=pulseSize*pulseSize*4;

// Centre Y, radii, contraction along the two axes, downward pull, forward
// bow, radial thickening, and propagation time of the three muscle bands.
// The crossing rolls down as the upright shortens, before the rim reacts.
const bands=[
  [289,144,361,16,32, 0,22,.120,.000],
  [539,489,202,25,10,19,16,.095,.048],
  [285,664,463,23,20, 0, 7,.063,.115]
];

// Tip and socket on the centre plane of each steel spur, measured on the
// casting. A blade can pivot with its socket but should not stretch.
const spurs=[
  [-165,847,  3, -231,759,  3], [245,830, -9, 315,749, -1],
  [-639,674, -8, -658,536, -1], [606,699,-19, 620,583,-16],
  [-758,436,  5, -716,367,  6], [758,460,  2, 719,370, 13],
  [-791,165,-42, -680, 79,-38], [790,169,-41, 677, 89,-30],
  [-508,136,-14, -501, 27,-18], [479,107,-16, 458, -5,-16],
  [-314,-241,-7, -401,-168,-24],[443,-202,-13,503,-124,-18],
  [-229, 58,-12, -199,150, -1], [237, 49,-12, 210,146,  6],
  [-187,603, 31, -171,536, 38], [181,628, 16, 166,546, 27]
];

const letterSpurs=[
  [-833,-152,-38, -746,-321,-41], [-384,-295,-22, -487,-373,-12],
  [-733,-577,-30, -649,-665,-33], [-374,-873,-26, -544,-772, -8],
  [-339,-312,-23, -367,-389, -2], [-334,-743,  9, -360,-674,  3],
  [-299,-284,-21, -191,-397, -5], [  84,-304,-29,  -31,-387,  4],
  [ -45,-812,  2, -123,-663,-23], [ 118,-315,-25,  102,-387,-14],
  [  96,-735, 22,  126,-661,  2], [ 173,-305,-12,  269,-376, 11],
  [ 545,-279,-36,  457,-383,-26], [ 260,-789,-15,  349,-652,-18],
  [ 777,-154,-36,  660,-332,-22], [ 776,-443, -6,  682,-513,-11],
  [ 801,-574,-29,  701,-650,-38], [ 441,-872, -5,  623,-750,-20],
  [ 389,-747,  2,  488,-639, -9]
];

// Project the length error back through the spline weights. The correction
// is distributed over nearby knots, keeping a continuous join with tissue.
function brace([x,y,z,bx,by,bz],part) {
  const distance=Math.hypot(x-bx,y-by,z-bz);
  const weights=new Map();
  for(const [i,w] of stencil(x,y,part))weights.set(i,{i,w,m:w*z});
  for(const [i,w] of stencil(bx,by,part)) {
    const tip=weights.get(i);
    weights.set(i,{i,w:(tip?.w??0)-w,m:(tip?.m??0)-w*bz});
  }
  const taps=[...weights.values()];
  const norm=taps.reduce((sum,t)=>sum+t.w*t.w,0);
  return pose=>{
    let dx=x-bx,dy=y-by,dz=z-bz;
    for(const {i,w,m} of taps) {
      dx+=pose[i]*w;
      dy+=pose[i+1]*w;
      dz+=pose[i+2]*w+pose[i+3]*m;
    }
    const scale=(distance/Math.hypot(dx,dy,dz)-1)/norm;
    for(const {i,w} of taps) {
      pose[i]+=scale*w*dx;
      pose[i+1]+=scale*w*dy;
      pose[i+2]+=scale*w*dz;
    }
  };
}

function buildLattice() {
  const nodes=new Float32Array(pulseSize*pulseSize*5);
  const weights=new Float32Array(pulseSize*pulseSize);
  // Integrate along the ovals once. Arc length weights avoid a pile-up at
  // the narrow ends. Normal expansion saturates outside the fleshy core,
  // so the projecting steel tips ride the band without growing longer.
  for(const [cy,rx,ry,sx,sy,pull,bow,gain,delay] of bands) {
    for(let k=0;k<48;k++) {
      const a=2*Math.PI*k/48, c=Math.cos(a), s=Math.sin(a);
      const length=Math.hypot(ry*c,rx*s), nx=ry*c/length, ny=rx*s/length;
      const cx=rx*c, y0=cy+ry*s;
      for(let j=0;j<pulseSize;j++)for(let i=0;i<pulseSize;i++) {
        const x=(i+.5)*pitch-1024, y=(j+.5)*pitch-1024;
        const u=x-cx, v=y-y0, r2=u*u+v*v;
        if(r2>(6*86)**2)continue;
        const weight=length*Math.exp(-r2/(2*86*86));
        const radius=105*Math.tanh((nx*u+ny*v)/105);
        const depth=gain*Math.exp(-r2/(2*165*165));
        const off=5*(j*pulseSize+i);
        nodes[off]+=weight*(-sx*c+nx*gain*radius+3*s);
        nodes[off+1]+=weight*(-sy*s+ny*gain*radius-pull);
        nodes[off+2]+=weight*(bow+4*c-2*s);
        nodes[off+3]+=weight*depth;
        nodes[off+4]+=weight*delay;
        weights[j*pulseSize+i]+=weight;
      }
    }
  }
  for(let i=0;i<nodes.length;i+=5) {
    const weight=Math.max(1e-10,weights[i/5]);
    for(let k=0;k<5;k++)nodes[i+k]/=weight;
    const x=((i/5)%pulseSize+.5)*pitch-1024;
    const y=(Math.floor(i/5/pulseSize)+.5)*pitch-1024;
    // Match the curved mid-plane baked by tools/toyota.py. The crossing
    // sits forward of the rim, so each thickens about a different depth.
    const v=1023.5-y;
    const mid=-38*(x/840)**2+8*Math.sin(x*.012+v*.008)+31*Math.exp(-((x/208)**2))
      +23*Math.exp(-(((v-660)/121)**2))-12*Math.cos(v*.006);
    nodes[i+2]-=nodes[i+3]*mid;
    nodes[i+4]=.48*nodes[i+4]+.00011*Math.hypot(x,(y-337)*1.28)+.00002*x;
  }
  return nodes;
}

const pulseEase=u=>u*u*(3-2*u);
function impulse(t) {
  if(t<=0)return 0;
  t%=1.04;
  // Fast upstroke, smaller return beat and a long elastic recovery.
  if(t<.154)return pulseEase(t/.154);
  if(t<.269)return 1-.60*pulseEase((t-.154)/.115);
  if(t<.38)return .40+.29*pulseEase((t-.269)/.111);
  if(t<.742)return .69-.74*pulseEase((t-.38)/.362);
  return -.05+.05*pulseEase((t-.742)/.298);
}

// Pivot, delay after the main beat, inward pull, lift, roll and samples
// along the six strokes. The two central letters pick up the beat first.
const letters=[
  [-593,-520,.234, 4.8,6.2, .017, [[-713,-339],[-652,-350],[-588,-362],[-520,-365],[-472,-369],
    [-596,-432],[-584,-503],[-601,-581],[-594,-654],[-561,-728]]],
  [-358,-521,.191, 2.5,7.4,-.016, [[-360,-394],[-294,-428],[-265,-504],[-289,-598],
    [-357,-654],[-426,-604],[-454,-524],[-428,-435]]],
  [-118,-504,.145, 1.7,8.8, .019, [[-194,-402],[-161,-456],[-118,-515],[-70,-452],
    [-27,-395],[-129,-579],[-121,-652]]],
  [ 118,-524,.157,-1.3,7.7,-.018, [[110,-393],[182,-430],[212,-511],[180,-597],
    [118,-647],[51,-597],[25,-515],[53,-437]]],
  [ 365,-513,.201,-3.1,6.6, .015, [[286,-370],[347,-378],[411,-370],[461,-366],
    [365,-442],[354,-511],[358,-581],[351,-646]]],
  [ 596,-514,.244,-4.5,6.3,-.016, [[477,-636],[515,-556],[531,-481],[569,-411],[613,-341],
    [636,-417],[664,-493],[670,-574],[658,-654],[626,-735],[589,-533]]]
];

// Each letter shortens along its strokes and swells across them. Blend
// neighbouring influences on the thin webs instead of cutting the mesh.
function buildLetters() {
  const groups=letters.map(([cx,cy,delay,pull,lift,roll,stroke])=>
    ({cx,cy,delay,pull,lift,roll,stroke,knots:[]}));
  for(let j=0;j<pulseHeight-pulseSize;j++)for(let i=0;i<pulseSize;i++) {
    const x=(i+.5)*pitch-1024,y=(j+.5)*pitch-1024;
    const v=1023.5-y;
    const mid=-38*(x/840)**2+8*Math.sin(.012*x+.008*v)+14*Math.sin(.016*x-.007*v)+9*Math.cos(.021*v);
    const index=wordOffset+4*(j*pulseSize+i);
    const active=[];
    let total=0;
    for(const {cx,cy,stroke,knots} of groups) {
      let weight=0,dx=0,dy=0,depth=0;
      for(const [sx,sy] of stroke) {
        const u=x-sx,r=y-sy,d2=u*u+r*r;
        const w=Math.exp(-d2/(2*53*53));
        const swell=.083/(1+d2/(112*112));
        weight+=w;
        dx+=w*(swell*u-.039*(sx-cx));
        dy+=w*(swell*r-.037*(sy-cy));
        depth+=w*swell;
      }
      if(weight<1e-9)continue;
      const knot={index,weight,x:x-cx,y:y-cy,dx:dx/weight,dy:dy/weight,depth:depth/weight,mid};
      knots.push(knot);
      active.push(knot);
      total+=weight;
    }
    for(const k of active)k.weight/=total;
  }
  return groups;
}

function moveLetters(groups,pose,t,strength) {
  pose.fill(0,wordOffset);
  const fade=1-Math.exp(-3*t);
  for(let i=0;i<groups.length;i++) {
    const {delay,pull,lift,roll,knots}=groups[i];
    const beat=strength*impulse(t-delay);
    const sway=fade*Math.sin(2.13*t-.91*i);
    const rock=fade*Math.sin(1.72*t+.83*i);
    const angle=roll*beat+.010*sway;
    for(const {index,weight,x,y,dx,dy,depth,mid} of knots) {
      pose[index]+=weight*(beat*(dx+pull)-y*angle+1.7*sway);
      pose[index+1]+=weight*(beat*(dy+lift)+x*angle+1.6*rock);
      pose[index+2]+=weight*(beat*(10+roll*x-depth*mid)+rock*(2.6+.012*x));
      pose[index+3]+=weight*beat*depth;
    }
  }
}

export class EmblemPulse {
  nodes=buildLattice();
  groups=buildLetters();
  braces=spurs.map(s=>brace(s,0));
  letterBraces=letterSpurs.map(s=>brace(s,1));
  data=new Float32Array(pulseSize*pulseHeight*4);
  sample(seconds) {
    if(seconds===this.time)return this.data;
    this.time=seconds;
    const t=seconds+.019*Math.sin(1.33*seconds);
    const strength=1+.04*Math.sin(1.74*seconds);
    const {nodes,data}=this;
    for(let i=0,j=0;i<nodes.length;i+=5,j+=4) {
      const a=strength*impulse(t-nodes[i+4]);
      for(let k=0;k<4;k++)data[j+k]=nodes[i+k]*a;
    }
    moveLetters(this.groups,data,t,strength);
    for(const constrain of this.braces)constrain(data);
    // Several nearby blade sockets share knots in the lettering. Let
    // their corrections converge without changing the rim above.
    for(let i=0;i<4;i++)for(const constrain of this.letterBraces)constrain(data);
    return data;
  }
}

// Same quadratic B-spline basis as the vertex shader. Cache the stencil,
// not the moving position, for each attachment, contact and steel tip.
function stencil(x,y,part) {
  function axis(v) {
    const u=(v+1024)/pitch, cell=Math.floor(u), t=u-cell;
    return [cell-1,.5*(1-t)**2,.5+t*(1-t),.5*t*t];
  }
  const a=axis(x), b=axis(y), taps=[];
  for(let j=0;j<3;j++)for(let i=0;i<3;i++) {
    taps.push([part*wordOffset+4*((b[0]+j)*pulseSize+a[0]+i),a[i+1]*b[j+1]]);
  }
  return taps;
}

export function pulseAnchor(x,y,z,part=0) {
  const taps=stencil(x,y,part);
  return (pose,out,i=0)=>{
    if(!pose)return out.fill(0,i,i+4);
    let dx=0,dy=0,dz=0;
    for(const [index,w] of taps) {
      dx+=w*pose[index];
      dy+=w*pose[index+1];
      dz+=w*(pose[index+2]+z*pose[index+3]);
    }
    out[i]=dx;
    out[i+1]=dy;
    out[i+2]=dz;
    out[i+3]=1;
    return out;
  };
}
