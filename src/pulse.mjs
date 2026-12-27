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

// Use precisely the same clock in the word and in the emblem.
const heartTime=seconds=>seconds+.019*Math.sin(1.33*seconds);
const heartForce=seconds=>1+.04*Math.sin(1.74*seconds);

// Each component drives one complete elastic solution on the casting.
// An initial contraction recruits the upright, then the transverse sling
// and finally the outer cuff. Slower tissue damps the return stroke.
export class EmblemPulse {
  data=new Float32Array(3);
  sample(seconds,chrome=0) {
    const t=heartTime(seconds),strength=heartForce(seconds)*(1-chrome);
    const fill=Math.sin(1.12*seconds);
    const delayed=(lag,drag)=>strength*((1-drag)*impulse(t-lag)+drag*impulse(t-lag-.051));
    this.data[0]=delayed(.009,.17)*(1+.034*fill);
    this.data[1]=delayed(.063+.004*fill,.27);
    this.data[2]=delayed(.119+.008*fill,.39)*(1-.048*fill);
    return this.data;
  }
}

// Find an attachment on the actual casting along the direction of
// gravity. A light mesh can miss a hairline edge, so keep the closest
// vertex as a fallback. This runs only for model setup and baking.
export function attachment(mesh,x,y,z) {
  const p=new Int16Array(mesh.points.buffer),faces=new Uint32Array(mesh.faces.buffer);
  const motion=new Int16Array(mesh.muscles.buffer);
  const px=x*32,py=y*32,pz=z*32;
  let best=Infinity,ids,weights;
  for(let i=0;i<faces.length;i+=3) {
    const a=faces[i],b=faces[i+1],c=faces[i+2];
    if(mesh.points[16*a+14] || mesh.points[16*a+15])continue;
    const dx=px-p[8*a],dz=pz-p[8*a+2];
    const bx=p[8*b]-p[8*a],cx=p[8*c]-p[8*a];
    if(dx<Math.min(0,bx,cx) || dx>Math.max(0,bx,cx))continue;
    const bz=p[8*b+2]-p[8*a+2],cz=p[8*c+2]-p[8*a+2];
    const det=bx*cz-bz*cx;
    if(!det)continue;
    const u=(dx*cz-dz*cx)/det,v=(dz*bx-dx*bz)/det,w=1-u-v;
    if(u<0 || v<0 || w<0)continue;
    const gap=Math.abs(py-p[8*a+1]*w-p[8*b+1]*u-p[8*c+1]*v);
    if(gap>=best)continue;
    best=gap;ids=[a,b,c];weights=[w,u,v];
  }
  if(best>12*32)for(let i=0;i<p.length/8;i++) {
    if(mesh.points[16*i+14] || mesh.points[16*i+15])continue;
    const gap=Math.hypot(px-p[8*i],py-p[8*i+1],pz-p[8*i+2]);
    if(gap<best){best=gap;ids=[i];weights=[1];}
  }
  if(best>22*32)throw Error('Missing surface contact');
  const modes=new Float32Array(9);
  for(let j=0;j<ids.length;j++)for(let m=0;m<3;m++)for(let k=0;k<3;k++)
    modes[3*m+k]+=weights[j]*motion[18*ids[j]+6*m+k]/512;
  return modes;
}

export function pulseAnchor(modes) {
  return (pose,out,i=0)=>{
    if(!pose)return out.fill(0,i,i+4);
    for(let k=0;k<3;k++)out[i+k]=modes[k]*pose[0]+modes[k+3]*pose[1]+modes[k+6]*pose[2];
    out[i+3]=1;
    return out;
  };
}

// The six attachment delays are those of the original Toyota word.
// Each pair of fibre ends receives the same two beats as the upper cast.
const wordLag=[.234,.191,.145,.157,.201,.244];

// Tempo, onset phase, torsion phase, recruitment. The narrow strokes
// gain a little more travel without shifting the metal boundaries.
const radioTiming=[
  [.89,.28, .36,1.00], [1.07,1.2,1.91,1.05], [.98,2.0,2.46,1.04], [1.14,3.1,4.05,1.08],
  [1.03,4.2,3.10,1.03], [.92,4.9,5.54,1.02], [1.10,4.4,1.63,1.06], [1.01,2.8,.82,1.07],
  [.85,1.8,4.75,1.00], [1.16,.7,2.22,1.09], [.94,.10,5.96,1.01]
];

// Mix three physical poses. One shortens symmetrically. The other two
// curl toward opposite insertions. Continuous transfer between them lets
// the tissue return along a different path without a jerk at zero torque.
function recruit(out,k,force,turn) {
  const lean=Math.sqrt(turn*turn+.0036);
  out[k]=force*(1-lean);
  out[k+1]=force*.5*(lean+turn);
  out[k+2]=force*.5*(lean-turn);
}

function wordWeights(out,t) {
  const clock=heartTime(t),gain=heartForce(t);
  for(let i=0;i<wordLag.length;i++) {
    const roll=1.63*t+.83*i+.42*Math.sin(.89*t-i);
    const lag=.024*Math.cos(.73*t+.81*i);
    for(let end=0;end<2;end++) {
      const offset=end?lag:-lag;
      const force=gain*impulse(clock-wordLag[i]-offset);
      const turn=.52*Math.sin(roll-2*offset)+.18*Math.sin(3.72*t-.91*i);
      recruit(out,8*i+4*end,force,turn);
    }
  }
}

function radioWeights(out,t) {
  // A shared breathing rhythm couples the line. Local phase, shortening
  // speed, force and direction drift continuously, never on a frame tick.
  const fade=pulseEase(Math.min(1,t/.48));
  const rhythm=4.19*t+.31*Math.sin(1.11*t)+.17*Math.sin(1.87*t);
  for(let i=0;i<radioTiming.length;i++) {
    const [rate,phase,axis,gain]=radioTiming[i];
    const slow=.71*t+axis,roll=1.89*t+axis+.54*Math.sin(slow);
    const q=rate*rhythm+phase+.74*Math.sin(slow)+.19*Math.sin(1.37*t-phase);
    const delay=.54*Math.cos(.89*t+phase);
    const drive=.878+.065*Math.sin(slow+.4*phase);
    const asymmetry=.43+.17*Math.sin(.64*t-phase);
    const lag=.53+.13*Math.sin(.77*t+axis);
    const pull=u=>.5-.5*Math.cos(u+asymmetry*(1-Math.cos(u)));
    for(let end=0;end<2;end++) {
      const local=end?delay:-delay;
      const a=q+local;
      // Elastic recoil trails the active fibres. At equal tension the
      // release now follows a different path from the power stroke.
      const active=pull(a),recoil=pull(a-lag);
      const force=fade*gain*(.07+drive*(.84*active+.16*recoil));
      const turn=.90*Math.tanh(1.35*Math.sin(roll+.4*local)+.46*Math.sin(a-.87)+.76*(active-recoil));
      recruit(out,8*i+4*end,force,turn);
    }
  }
}

export class TissuePulse {
  constructor(toyota=false) {
    this.data=new Float32Array((toyota?6:11)*8);
    this.weights=toyota?wordWeights:radioWeights;
  }

  sample(seconds) {
    if(this.time!==seconds) {
      this.time=seconds;
      this.weights(this.data,seconds);
    }
    return this.data;
  }
}
